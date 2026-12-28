-- PR 2: Canon Rules, Security & Edge Functions database updates.
--
-- 1. Drop the static challenges_venue_check constraint so admin-added venues
--    in league_settings.venues do not 500 when accept_proposal updates challenges.
-- 2. Snapshot player rankings onto challenges and matches at creation time so
--    Rank #1's 2-per-30-day Top-5 obligation credits opponents who were Top-5
--    when played (even if they later drop to #6) and includes admin-resolved
--    matches with a winner alongside confirmed matches.
-- 3. Immediately reset rankings.rank1_since = now() whenever
--    league_settings.rank1_enforcement_paused is toggled, and keep
--    rankings.rank1_since accurate inside admin_reorder_rankings when #1 moves.
-- 4. Tighten simultaneous challenge and lock-in rules:
--    - An active incoming challenge blocks issuing a new outgoing challenge.
--    - The lock-in shield only blocks challenges from below (challenger_pos > challenged_pos),
--      so Top-10 / #1 players can still challenge down.
--    - Only a higher-ranked defender (winner_pos < loser_pos) earns lock_in_right,
--      not a lower-ranked challenged player winning a downward Top-10 upset.
--    - Spend lock_in_right = false atomically via an AFTER INSERT trigger when
--      a locked_in = true challenge is created.

-- ---------------------------------------------------------------------------
-- 1. Drop static venue CHECK on challenges
-- ---------------------------------------------------------------------------
-- Venues are admin-editable via league_settings.venues; respond-to-challenge
-- validates against league_settings.venues. Leaving the legacy static CHECK
-- from 20260321032528 caused accept_proposal to 500 on any new venue.
ALTER TABLE public.challenges
  DROP CONSTRAINT IF EXISTS challenges_venue_check;

-- ---------------------------------------------------------------------------
-- 2. Rank snapshots on challenges & matches + Rank #1 Top-5 counting
-- ---------------------------------------------------------------------------
ALTER TABLE public.challenges
  ADD COLUMN IF NOT EXISTS challenger_rank_at_creation INTEGER,
  ADD COLUMN IF NOT EXISTS challenged_rank_at_creation INTEGER;

COMMENT ON COLUMN public.challenges.challenger_rank_at_creation IS
  'Ladder position of challenger_id when the challenge was created, snapshotted by snapshot_challenge_ranks_trigger.';
COMMENT ON COLUMN public.challenges.challenged_rank_at_creation IS
  'Ladder position of challenged_id when the challenge was created, snapshotted by snapshot_challenge_ranks_trigger.';

ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS player1_rank_at_match INTEGER,
  ADD COLUMN IF NOT EXISTS player2_rank_at_match INTEGER;

COMMENT ON COLUMN public.matches.player1_rank_at_match IS
  'Ladder position of player1_id at challenge/match time, snapshotted by snapshot_match_ranks_trigger so Rank #1 Top-5 credit survives later ladder movement.';
COMMENT ON COLUMN public.matches.player2_rank_at_match IS
  'Ladder position of player2_id at challenge/match time, snapshotted by snapshot_match_ranks_trigger so Rank #1 Top-5 credit survives later ladder movement.';

CREATE OR REPLACE FUNCTION public.snapshot_challenge_ranks()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.challenger_rank_at_creation IS NULL THEN
    SELECT position INTO NEW.challenger_rank_at_creation
      FROM public.rankings
     WHERE player_id = NEW.challenger_id;
  END IF;

  IF NEW.challenged_rank_at_creation IS NULL THEN
    SELECT position INTO NEW.challenged_rank_at_creation
      FROM public.rankings
     WHERE player_id = NEW.challenged_id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.snapshot_challenge_ranks() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.snapshot_challenge_ranks() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.snapshot_challenge_ranks() TO service_role;

DROP TRIGGER IF EXISTS snapshot_challenge_ranks_trigger ON public.challenges;
CREATE TRIGGER snapshot_challenge_ranks_trigger
  BEFORE INSERT ON public.challenges
  FOR EACH ROW EXECUTE FUNCTION public.snapshot_challenge_ranks();

CREATE OR REPLACE FUNCTION public.snapshot_match_ranks()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chal record;
BEGIN
  IF NEW.player1_rank_at_match IS NULL OR NEW.player2_rank_at_match IS NULL THEN
    SELECT challenger_id, challenged_id, challenger_rank_at_creation, challenged_rank_at_creation
      INTO v_chal
      FROM public.challenges
     WHERE id = NEW.challenge_id;

    IF NEW.player1_rank_at_match IS NULL THEN
      IF v_chal.challenger_id = NEW.player1_id AND v_chal.challenger_rank_at_creation IS NOT NULL THEN
        NEW.player1_rank_at_match := v_chal.challenger_rank_at_creation;
      ELSIF v_chal.challenged_id = NEW.player1_id AND v_chal.challenged_rank_at_creation IS NOT NULL THEN
        NEW.player1_rank_at_match := v_chal.challenged_rank_at_creation;
      ELSE
        SELECT position INTO NEW.player1_rank_at_match
          FROM public.rankings
         WHERE player_id = NEW.player1_id;
      END IF;
    END IF;

    IF NEW.player2_rank_at_match IS NULL THEN
      IF v_chal.challenged_id = NEW.player2_id AND v_chal.challenged_rank_at_creation IS NOT NULL THEN
        NEW.player2_rank_at_match := v_chal.challenged_rank_at_creation;
      ELSIF v_chal.challenger_id = NEW.player2_id AND v_chal.challenger_rank_at_creation IS NOT NULL THEN
        NEW.player2_rank_at_match := v_chal.challenger_rank_at_creation;
      ELSE
        SELECT position INTO NEW.player2_rank_at_match
          FROM public.rankings
         WHERE player_id = NEW.player2_id;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.snapshot_match_ranks() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.snapshot_match_ranks() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.snapshot_match_ranks() TO service_role;

DROP TRIGGER IF EXISTS snapshot_match_ranks_trigger ON public.matches;
CREATE TRIGGER snapshot_match_ranks_trigger
  BEFORE INSERT ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.snapshot_match_ranks();

-- Single source of truth for counting Rank #1's Top-5 obligation matches.
-- Includes both 'confirmed' matches and admin-'resolved' matches that produced
-- a real winner (winner_id IS NOT NULL — washed/called-off matches have
-- winner_id IS NULL and do not count). Uses the opponent's snapshotted rank at
-- challenge/match time when present, falling back to live Top-5 for legacy
-- rows recorded before snapshots existed.
CREATE OR REPLACE FUNCTION public.count_rank1_top5_matches(
  p_rank1_player_id uuid,
  p_since timestamptz
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_top5_player_ids uuid[];
  v_count integer := 0;
BEGIN
  IF p_rank1_player_id IS NULL OR p_since IS NULL THEN
    RETURN 0;
  END IF;

  SELECT coalesce(array_agg(player_id), ARRAY[]::uuid[])
    INTO v_top5_player_ids
    FROM public.rankings
   WHERE position BETWEEN 2 AND 5;

  SELECT count(*)::integer
    INTO v_count
    FROM public.matches m
   WHERE (m.status = 'confirmed' OR (m.status = 'resolved' AND m.winner_id IS NOT NULL))
     AND m.completed_at >= p_since
     AND (
       (
         m.player1_id = p_rank1_player_id
         AND (
           m.player2_rank_at_match BETWEEN 2 AND 5
           OR (m.player2_rank_at_match IS NULL AND m.player2_id = ANY(v_top5_player_ids))
         )
       )
       OR (
         m.player2_id = p_rank1_player_id
         AND (
           m.player1_rank_at_match BETWEEN 2 AND 5
           OR (m.player1_rank_at_match IS NULL AND m.player1_id = ANY(v_top5_player_ids))
         )
       )
     );

  RETURN coalesce(v_count, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.count_rank1_top5_matches(uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.count_rank1_top5_matches(uuid, timestamptz) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_rank1_top5_matches(uuid, timestamptz) TO service_role;

COMMENT ON FUNCTION public.count_rank1_top5_matches(uuid, timestamptz) IS
  'Counts completed (confirmed or admin-resolved with winner) matches by Rank #1 against Top-5 opponents since p_since, using snapshotted match ranks with legacy fallback.';

CREATE OR REPLACE FUNCTION public.enforce_rank1_obligations()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_rank1 record;
  v_rank1_name text;
  v_top5_match_count integer := 0;
  v_days_elapsed integer;
  v_target_rank integer;
  v_paused boolean;
BEGIN
  SELECT
    r.player_id,
    r.position,
    r.rank1_since,
    p.full_name
  INTO v_rank1
  FROM public.rankings r
  JOIN public.players p ON p.id = r.player_id
  WHERE r.position = 1
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT rank1_enforcement_paused
  INTO v_paused
  FROM public.league_settings
  ORDER BY updated_at DESC, id
  LIMIT 1;

  IF COALESCE(v_paused, false) THEN
    UPDATE public.rankings
    SET rank1_since = now()
    WHERE player_id = v_rank1.player_id;
    RETURN;
  END IF;

  v_rank1_name := coalesce(v_rank1.full_name, 'Rank #1 player');

  IF v_rank1.rank1_since IS NULL THEN
    UPDATE public.rankings
    SET rank1_since = now(),
        updated_at = now()
    WHERE player_id = v_rank1.player_id;

    INSERT INTO public.audit_events(action, target_type, target_id, detail)
    VALUES (
      'rank1_since_initialized',
      'player',
      v_rank1.player_id,
      jsonb_build_object('reason', 'rank1_since was null during automated enforcement')
    );

    RETURN;
  END IF;

  v_days_elapsed := floor(extract(epoch FROM (now() - v_rank1.rank1_since)) / 86400)::integer;
  v_top5_match_count := public.count_rank1_top5_matches(v_rank1.player_id, v_rank1.rank1_since);

  IF v_top5_match_count >= 2 THEN
    UPDATE public.rankings
    SET rank1_since = now(),
        updated_at = now()
    WHERE player_id = v_rank1.player_id;
    RETURN;
  END IF;

  IF v_days_elapsed < 30 THEN
    RETURN;
  END IF;

  SELECT public.apply_rank1_penalty(v_rank1.player_id)
  INTO v_target_rank;

  IF v_target_rank IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.audit_events(action, target_type, target_id, detail)
  VALUES (
    'rank1_auto_demoted',
    'player',
    v_rank1.player_id,
    jsonb_build_object(
      'from_position', 1,
      'to_position', v_target_rank,
      'top5_matches', v_top5_match_count,
      'days_elapsed', v_days_elapsed,
      'reason', 'Rank #1 did not complete 2 top-5 matches within 30 days',
      'ran_at', now()
    )
  );

  INSERT INTO public.notifications(player_id, type, title, body, reference_type)
  VALUES (
    v_rank1.player_id,
    'rank1_penalty',
    'Rank 1 obligation not met',
    'You did not play a top-5 opponent twice in your 30-day window. You have been moved to #' || v_target_rank || '.',
    'ranking'
  );

  INSERT INTO public.activity_feed(event_type, headline, detail, actor_player_id)
  VALUES (
    'rank1_penalty',
    v_rank1_name || ' was moved to #' || v_target_rank || ' for failing the #1 top-5 obligation.',
    'Rank #1 obligation enforced automatically by cron.',
    v_rank1.player_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_rank1_obligations() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_rank1_obligations() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_rank1_obligations() TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Immediately reset rank1_since when rank1_enforcement_paused is toggled
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reset_rank1_since_on_pause_toggle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.rank1_enforcement_paused IS DISTINCT FROM OLD.rank1_enforcement_paused THEN
    UPDATE public.rankings
       SET rank1_since = now(),
           updated_at = now()
     WHERE position = 1;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_rank1_since_on_pause_toggle() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reset_rank1_since_on_pause_toggle() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_rank1_since_on_pause_toggle() TO service_role;

DROP TRIGGER IF EXISTS reset_rank1_since_on_pause_toggle_trigger ON public.league_settings;
CREATE TRIGGER reset_rank1_since_on_pause_toggle_trigger
  AFTER UPDATE OF rank1_enforcement_paused ON public.league_settings
  FOR EACH ROW EXECUTE FUNCTION public.reset_rank1_since_on_pause_toggle();

COMMENT ON FUNCTION public.reset_rank1_since_on_pause_toggle() IS
  'Immediately resets rankings.rank1_since for the #1 player whenever rank1_enforcement_paused is toggled so pausing/resuming grants a fresh 30-day window without waiting for the 12h cron.';

-- ---------------------------------------------------------------------------
-- 4. Keep rankings.rank1_since accurate in admin_reorder_rankings
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_reorder_rankings(p_player_ids uuid[])
RETURNS TABLE (
  player_id uuid,
  ranking_position integer,
  previous_position integer
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_player_count integer;
  v_max_position integer;
  v_prev_rank1_player_id uuid;
BEGIN
  IF v_actor_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = v_actor_id
      AND p.role IN ('admin', 'super_admin')
  ) THEN
    RAISE EXCEPTION 'Only league administrators can reorder rankings'
      USING ERRCODE = '42501';
  END IF;

  IF p_player_ids IS NULL OR cardinality(p_player_ids) = 0 THEN
    RAISE EXCEPTION 'A complete ranking order is required'
      USING ERRCODE = '22023';
  END IF;

  LOCK TABLE public.rankings IN SHARE ROW EXCLUSIVE MODE;

  SELECT count(*), max(r.position)
  INTO v_player_count, v_max_position
  FROM public.rankings AS r;

  IF cardinality(p_player_ids) <> v_player_count THEN
    RAISE EXCEPTION 'Ranking order contains % players; expected %',
      cardinality(p_player_ids), v_player_count
      USING ERRCODE = '22023';
  END IF;

  IF (
    SELECT count(DISTINCT requested.player_id)
    FROM unnest(p_player_ids) AS requested(player_id)
  ) <> v_player_count THEN
    RAISE EXCEPTION 'Ranking order contains duplicate players'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_player_ids) AS requested(player_id)
    LEFT JOIN public.rankings AS r ON r.player_id = requested.player_id
    WHERE r.player_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Ranking order contains a player who is not on the ladder'
      USING ERRCODE = '22023';
  END IF;

  SELECT r.player_id
  INTO v_prev_rank1_player_id
  FROM public.rankings AS r
  WHERE r.position = 1;

  UPDATE public.rankings
  SET previous_position = position,
      position = position + v_max_position,
      updated_at = now();

  UPDATE public.rankings AS r
  SET position = requested.position::integer,
      rank1_since = CASE
        WHEN requested.position::integer = 1 THEN
          CASE
            WHEN r.player_id IS NOT DISTINCT FROM v_prev_rank1_player_id THEN COALESCE(r.rank1_since, now())
            ELSE now()
          END
        ELSE NULL
      END,
      updated_at = now()
  FROM unnest(p_player_ids) WITH ORDINALITY AS requested(player_id, position)
  WHERE r.player_id = requested.player_id;

  INSERT INTO public.audit_events (
    actor_profile_id,
    action,
    target_type,
    detail
  ) VALUES (
    v_actor_id,
    'admin_rankings_reordered',
    'rankings',
    jsonb_build_object('player_ids', to_jsonb(p_player_ids))
  );

  RETURN QUERY
  SELECT r.player_id, r.position AS ranking_position, r.previous_position
  FROM public.rankings AS r
  ORDER BY r.position;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_reorder_rankings(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_reorder_rankings(uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_reorder_rankings(uuid[]) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Simultaneous challenge, lock-in shield & defenders-only lock_in_right
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.grant_lock_in_right()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_challenged_id uuid;
  v_loser_id      uuid;
  v_winner_pos    integer;
  v_loser_pos     integer;
BEGIN
  IF NEW.status NOT IN ('confirmed', 'resolved') THEN
    RETURN NULL;
  END IF;
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NULL;
  END IF;
  IF NEW.winner_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT challenged_id INTO v_challenged_id
    FROM public.challenges WHERE id = NEW.challenge_id;

  v_loser_id := COALESCE(
    NEW.loser_id,
    CASE WHEN NEW.winner_id = NEW.player1_id THEN NEW.player2_id ELSE NEW.player1_id END
  );

  v_winner_pos := COALESCE(
    CASE
      WHEN NEW.winner_id = NEW.player1_id THEN NEW.player1_rank_at_match
      WHEN NEW.winner_id = NEW.player2_id THEN NEW.player2_rank_at_match
      ELSE NULL
    END,
    (SELECT position FROM public.rankings WHERE player_id = NEW.winner_id)
  );

  v_loser_pos := COALESCE(
    CASE
      WHEN v_loser_id = NEW.player1_id THEN NEW.player1_rank_at_match
      WHEN v_loser_id = NEW.player2_id THEN NEW.player2_rank_at_match
      ELSE NULL
    END,
    (SELECT position FROM public.rankings WHERE player_id = v_loser_id)
  );

  -- Defending means winning as the challenged player from a HIGHER rank
  -- (smaller position number). A lower-ranked challenged player winning a
  -- downward Top-10 upset climbed rather than defended and does not earn
  -- lock_in_right.
  IF v_challenged_id IS NOT NULL
     AND NEW.winner_id = v_challenged_id
     AND v_winner_pos IS NOT NULL
     AND v_loser_pos IS NOT NULL
     AND v_winner_pos < v_loser_pos THEN
    UPDATE public.players SET lock_in_right = true WHERE id = NEW.winner_id;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.grant_lock_in_right() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.grant_lock_in_right() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_lock_in_right() TO service_role;

CREATE OR REPLACE FUNCTION public.reject_challenge_against_locked_in()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_locked          uuid;
  v_challenger_pos  integer;
  v_challenged_pos  integer;
BEGIN
  IF NEW.status NOT IN ('pending', 'accepted', 'scheduled', 'in_progress') THEN
    RETURN NEW;
  END IF;

  -- 1 active challenge total: a player with an active incoming challenge must
  -- resolve it before issuing a new outgoing challenge.
  IF EXISTS (
    SELECT 1
      FROM public.challenges
     WHERE challenged_id = NEW.challenger_id
       AND status IN ('pending', 'accepted', 'scheduled', 'in_progress')
  ) THEN
    RAISE EXCEPTION 'Player % already has an active incoming challenge and must resolve it before issuing a new challenge', NEW.challenger_id
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT position INTO v_challenger_pos FROM public.rankings WHERE player_id = NEW.challenger_id;
  SELECT position INTO v_challenged_pos FROM public.rankings WHERE player_id = NEW.challenged_id;

  -- Both the lock-in shield and lapsing an unused lock_in_right apply ONLY to
  -- challenges FROM BEHIND (larger position number = further down the ladder).
  -- Top-10 / #1 players challenging DOWN must not be blocked by a shield from
  -- below, and must not lapse the defender's right.
  IF v_challenger_pos IS NOT NULL
     AND v_challenged_pos IS NOT NULL
     AND v_challenger_pos > v_challenged_pos THEN
    SELECT id INTO v_locked
      FROM public.challenges
     WHERE challenger_id = NEW.challenged_id
       AND locked_in = true
       AND status IN ('pending', 'accepted', 'scheduled', 'in_progress')
     LIMIT 1;

    IF v_locked IS NOT NULL THEN
      RAISE EXCEPTION 'Player % has locked in a challenge and cannot be challenged from behind until it is settled', NEW.challenged_id
        USING ERRCODE = 'check_violation';
    END IF;

    UPDATE public.players
       SET lock_in_right = false
     WHERE id = NEW.challenged_id AND lock_in_right = true;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_challenge_against_locked_in() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reject_challenge_against_locked_in() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_challenge_against_locked_in() TO service_role;

-- Atomically spend lock_in_right when a locked_in challenge insert succeeds.
-- Runs AFTER INSERT so a rejected insert (range/unique/shield check) never
-- burns the right, and a successful insert cannot leave lock_in_right stuck true.
CREATE OR REPLACE FUNCTION public.spend_lock_in_right()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.locked_in = true THEN
    UPDATE public.players
       SET lock_in_right = false
     WHERE id = NEW.challenger_id
       AND lock_in_right = true;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.spend_lock_in_right() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.spend_lock_in_right() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.spend_lock_in_right() TO service_role;

DROP TRIGGER IF EXISTS spend_lock_in_right_trigger ON public.challenges;
CREATE TRIGGER spend_lock_in_right_trigger
  AFTER INSERT ON public.challenges
  FOR EACH ROW EXECUTE FUNCTION public.spend_lock_in_right();

COMMENT ON FUNCTION public.spend_lock_in_right() IS
  'Atomically clears players.lock_in_right when a locked_in = true challenge is created.';
