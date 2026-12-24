-- Confirm a match in one transaction.
--
-- submit-result used to do this as a dozen separate requests: mark the match
-- confirmed, mark the challenge, move the ladder, then three sets of stats, then
-- cooldowns. A failure part-way left a match that said "confirmed" but had moved
-- nobody, or one stranded in 'confirming' that neither player could touch.
-- Here it all commits or none of it does.
--
-- Takes only the match id. The result is read from the two submissions already
-- on the row, so a caller cannot confirm a score the players did not both send.
--
-- Returns {"applied": false, "status": ...} when the match is no longer waiting
-- for confirmation -- the normal outcome when both players submit at once and
-- the other request got here first. Raises, changing nothing, on anything else.
CREATE OR REPLACE FUNCTION public.confirm_match_result(p_match_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match                public.matches%ROWTYPE;
  v_winner_id            uuid;
  v_loser_id             uuid;
  v_p1_score             integer;
  v_p2_score             integer;
  v_winner_score         integer;
  v_loser_score          integer;
  v_winner_is_challenger boolean;
  v_winner_old           integer;
  v_loser_old            integer;
  v_winner_new           integer;
  v_loser_new            integer;
  v_climbed              boolean;
BEGIN
  -- Serialises two simultaneous confirmations of the same match.
  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Match % not found', p_match_id USING ERRCODE = 'no_data_found';
  END IF;

  IF v_match.status <> 'submitted' THEN
    RETURN jsonb_build_object('applied', false, 'status', v_match.status);
  END IF;

  v_winner_id := v_match.player1_submitted_winner_id;
  v_p1_score  := v_match.player1_submitted_player1_score;
  v_p2_score  := v_match.player1_submitted_player2_score;

  IF NOT (v_match.player1_submitted AND v_match.player2_submitted)
     OR v_winner_id IS NULL OR v_p1_score IS NULL OR v_p2_score IS NULL
     OR v_winner_id IS DISTINCT FROM v_match.player2_submitted_winner_id
     OR v_p1_score  IS DISTINCT FROM v_match.player2_submitted_player1_score
     OR v_p2_score  IS DISTINCT FROM v_match.player2_submitted_player2_score THEN
    RAISE EXCEPTION 'Match % does not have two matching submissions', p_match_id
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_winner_id = v_match.player1_id THEN
    v_loser_id     := v_match.player2_id;
    v_winner_score := v_p1_score;
    v_loser_score  := v_p2_score;
  ELSIF v_winner_id = v_match.player2_id THEN
    v_loser_id     := v_match.player1_id;
    v_winner_score := v_p2_score;
    v_loser_score  := v_p1_score;
  ELSE
    RAISE EXCEPTION 'Winner of match % is not one of its players', p_match_id
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_winner_score <> v_match.race_length
     OR v_loser_score < 0
     OR v_loser_score >= v_match.race_length THEN
    RAISE EXCEPTION 'Score %-% is not a finished race to %',
      v_winner_score, v_loser_score, v_match.race_length
      USING ERRCODE = 'check_violation';
  END IF;

  -- player1 is always the challenger: respond-to-challenge creates matches that way.
  v_winner_is_challenger := (v_winner_id = v_match.player1_id);

  -- Same lock the cascade takes, but taken before the positions are read, so
  -- another match finishing now cannot change who counts as the lower seed.
  LOCK TABLE public.rankings IN SHARE ROW EXCLUSIVE MODE;

  SELECT position INTO v_winner_old FROM public.rankings WHERE player_id = v_winner_id;
  SELECT position INTO v_loser_old  FROM public.rankings WHERE player_id = v_loser_id;
  IF v_winner_old IS NULL OR v_loser_old IS NULL THEN
    RAISE EXCEPTION 'Match % has a player who is not on the ladder', p_match_id
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Before the cascade: grant_lock_in_right fires on this update and falls back
  -- to live positions, which must still be the ones the match was played at.
  UPDATE public.matches
     SET status = 'confirmed',
         winner_id = v_winner_id,
         loser_id = v_loser_id,
         player1_score = v_p1_score,
         player2_score = v_p2_score,
         completed_at = now()
   WHERE id = p_match_id;

  UPDATE public.challenges SET status = 'confirmed' WHERE id = v_match.challenge_id;

  -- Position 1 is the top, so a winner with the HIGHER number was the lower
  -- seed and takes the loser's spot. A successful defence moves nobody.
  -- The cascade also hands over rank1_since when #1 changes hands.
  v_climbed := v_winner_old > v_loser_old;
  IF v_climbed THEN
    PERFORM public.cascade_ranking_after_win(v_winner_id, v_loser_id);
  END IF;
  SELECT position INTO v_winner_new FROM public.rankings WHERE player_id = v_winner_id;
  SELECT position INTO v_loser_new  FROM public.rankings WHERE player_id = v_loser_id;

  -- In every UPDATE below the right-hand side reads the row's OLD values, so
  -- GREATEST(best, current + 1) compares against the streak being set.
  -- A negative streak restarts at 1.
  INSERT INTO public.player_season_stats (player_id)
  VALUES (v_winner_id), (v_loser_id)
  ON CONFLICT (player_id) DO NOTHING;

  UPDATE public.player_season_stats
     SET wins               = wins + 1,
         matches_played     = matches_played + 1,
         current_streak     = GREATEST(current_streak, 0) + 1,
         best_streak        = GREATEST(best_streak, GREATEST(current_streak, 0) + 1),
         challenger_wins    = challenger_wins + CASE WHEN v_winner_is_challenger THEN 1 ELSE 0 END,
         defender_wins      = defender_wins   + CASE WHEN v_winner_is_challenger THEN 0 ELSE 1 END,
         best_rank_achieved = LEAST(best_rank_achieved, v_winner_new),
         updated_at         = now()
   WHERE player_id = v_winner_id;

  UPDATE public.player_season_stats
     SET losses         = losses + 1,
         matches_played = matches_played + 1,
         current_streak = 0,
         updated_at     = now()
   WHERE player_id = v_loser_id;

  INSERT INTO public.player_discipline_stats (player_id, discipline)
  VALUES (v_winner_id, v_match.discipline), (v_loser_id, v_match.discipline)
  ON CONFLICT (player_id, discipline) DO NOTHING;

  UPDATE public.player_discipline_stats
     SET wins              = wins + 1,
         matches_played    = matches_played + 1,
         current_streak    = GREATEST(current_streak, 0) + 1,
         best_streak       = GREATEST(best_streak, GREATEST(current_streak, 0) + 1),
         challenger_wins   = challenger_wins + CASE WHEN v_winner_is_challenger THEN 1 ELSE 0 END,
         defender_wins     = defender_wins   + CASE WHEN v_winner_is_challenger THEN 0 ELSE 1 END,
         total_race_length = total_race_length + v_match.race_length,
         updated_at        = now()
   WHERE player_id = v_winner_id AND discipline = v_match.discipline;

  UPDATE public.player_discipline_stats
     SET losses            = losses + 1,
         matches_played    = matches_played + 1,
         current_streak    = 0,
         total_race_length = total_race_length + v_match.race_length,
         updated_at        = now()
   WHERE player_id = v_loser_id AND discipline = v_match.discipline;

  -- Venue was nullable on older rows; skip rather than fail the whole match.
  IF v_match.venue IS NOT NULL THEN
    INSERT INTO public.player_venue_stats (player_id, venue)
    VALUES (v_winner_id, v_match.venue), (v_loser_id, v_match.venue)
    ON CONFLICT (player_id, venue) DO NOTHING;

    UPDATE public.player_venue_stats
       SET wins              = wins + 1,
           matches_played    = matches_played + 1,
           current_streak    = GREATEST(current_streak, 0) + 1,
           best_streak       = GREATEST(best_streak, GREATEST(current_streak, 0) + 1),
           challenger_wins   = challenger_wins + CASE WHEN v_winner_is_challenger THEN 1 ELSE 0 END,
           defender_wins     = defender_wins   + CASE WHEN v_winner_is_challenger THEN 0 ELSE 1 END,
           total_race_length = total_race_length + v_match.race_length,
           updated_at        = now()
     WHERE player_id = v_winner_id AND venue = v_match.venue;

    UPDATE public.player_venue_stats
       SET losses            = losses + 1,
           matches_played    = matches_played + 1,
           current_streak    = 0,
           total_race_length = total_race_length + v_match.race_length,
           updated_at        = now()
     WHERE player_id = v_loser_id AND venue = v_match.venue;
  END IF;

  -- README: the loser always waits; a winner who climbed waits too; a
  -- successful defender may challenge up immediately.
  PERFORM public.apply_post_match_cooldowns(
    v_loser_id,
    CASE WHEN v_climbed THEN v_winner_id END
  );

  RETURN jsonb_build_object(
    'applied', true,
    'winnerId', v_winner_id,
    'loserId', v_loser_id,
    'winnerScore', v_winner_score,
    'loserScore', v_loser_score,
    -- NULL on a defence: nothing moved.
    'rankChange', CASE WHEN v_climbed THEN jsonb_build_object(
      'winnerOld', v_winner_old, 'winnerNew', v_winner_new,
      'loserOld',  v_loser_old,  'loserNew',  v_loser_new
    ) END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_match_result(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.confirm_match_result(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_match_result(uuid) TO service_role;

COMMENT ON FUNCTION public.confirm_match_result(uuid) IS
  'Confirms a match both players agree on: match, challenge, ladder, season/discipline/venue stats and cooldowns, all or nothing. Called by submit-result, which then sends notifications and records fees.';
