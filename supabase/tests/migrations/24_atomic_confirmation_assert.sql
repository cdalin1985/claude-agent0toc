-- Runtime assertions for 20261224112000_atomic_match_confirmation.sql.
--
-- The point of confirm_match_result is what happens when it FAILS, so besides
-- the two ordinary outcomes this breaks it at its very last step and requires
-- every table to be exactly as it was.
--
-- Everything runs in one transaction that is rolled back: the ladder is
-- replaced with four known players and other assert files never see it.

BEGIN;

DELETE FROM rankings WHERE position > 0;

INSERT INTO players (id, full_name) VALUES
  ('00000000-0000-4000-8000-0000000024a1', 'Confirm Top'),
  ('00000000-0000-4000-8000-0000000024a2', 'Confirm Second'),
  ('00000000-0000-4000-8000-0000000024a3', 'Confirm Third'),
  ('00000000-0000-4000-8000-0000000024a4', 'Confirm Fourth');
INSERT INTO rankings (player_id, position, rank1_since) VALUES
  ('00000000-0000-4000-8000-0000000024a1', 1, now() - interval '9 days'),
  ('00000000-0000-4000-8000-0000000024a2', 2, NULL),
  ('00000000-0000-4000-8000-0000000024a3', 3, NULL),
  ('00000000-0000-4000-8000-0000000024a4', 4, NULL);

-- A match both players have reported identically, waiting for confirmation.
CREATE FUNCTION pg_temp.submitted_match(p_challenger uuid, p_challenged uuid, p_winner uuid, p1 int, p2 int)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c uuid; m uuid;
BEGIN
  INSERT INTO challenges (challenger_id, challenged_id, discipline, race_length, status, expires_at)
  VALUES (p_challenger, p_challenged, '9 Ball', 6, 'in_progress', now() + interval '1 day') RETURNING id INTO c;
  INSERT INTO matches (challenge_id, player1_id, player2_id, discipline, race_length, venue, scheduled_at, status,
    player1_submitted, player1_submitted_winner_id, player1_submitted_player1_score, player1_submitted_player2_score,
    player2_submitted, player2_submitted_winner_id, player2_submitted_player1_score, player2_submitted_player2_score)
  VALUES (c, p_challenger, p_challenged, '9 Ball', 6, 'Valley Hub', now(), 'submitted',
    true, p_winner, p1, p2, true, p_winner, p1, p2) RETURNING id INTO m;
  RETURN m;
END $$;

-- Everything a confirmation can change, as one comparable value.
CREATE FUNCTION pg_temp.snapshot() RETURNS text LANGUAGE sql AS $$
  SELECT md5(concat(
    (SELECT string_agg(t::text, '|' ORDER BY id) FROM matches t),
    (SELECT string_agg(t::text, '|' ORDER BY id) FROM challenges t),
    (SELECT string_agg(t::text, '|' ORDER BY id) FROM rankings t),
    (SELECT string_agg(t::text, '|' ORDER BY id) FROM player_season_stats t),
    (SELECT string_agg(t::text, '|' ORDER BY id) FROM player_discipline_stats t),
    (SELECT string_agg(t::text, '|' ORDER BY id) FROM player_venue_stats t),
    (SELECT string_agg(t::text, '|' ORDER BY id) FROM cooldowns t),
    (SELECT string_agg(id::text || lock_in_right::text, '|' ORDER BY id) FROM players)
  ));
$$;

DO $$
DECLARE
  top    uuid := '00000000-0000-4000-8000-0000000024a1';
  second uuid := '00000000-0000-4000-8000-0000000024a2';
  third  uuid := '00000000-0000-4000-8000-0000000024a3';
  fourth uuid := '00000000-0000-4000-8000-0000000024a4';
  m      uuid;
  r      jsonb;
  s      record;
  n      integer;
  before text;
  failures text[] := '{}';
BEGIN
  -- 1. An upset: #3 challenges #1 and wins 6-4.
  m := pg_temp.submitted_match(third, top, third, 6, 4);
  r := confirm_match_result(m);

  IF r IS DISTINCT FROM jsonb_build_object('applied', true, 'winnerId', third, 'loserId', top,
       'winnerScore', 6, 'loserScore', 4,
       'rankChange', jsonb_build_object('winnerOld', 3, 'winnerNew', 1, 'loserOld', 1, 'loserNew', 2)) THEN
    failures := array_append(failures, 'upset returned ' || r::text);
  END IF;
  IF (SELECT array_agg(player_id ORDER BY position) FROM rankings) <> ARRAY[third, top, second, fourth] THEN
    failures := array_append(failures, 'the ladder is wrong after an upset');
  END IF;
  IF (SELECT rank1_since FROM rankings WHERE player_id = third) IS DISTINCT FROM now()
     OR (SELECT rank1_since FROM rankings WHERE player_id = top) IS NOT NULL THEN
    failures := array_append(failures, 'rank1_since did not move with the #1 spot');
  END IF;
  SELECT x.status, x.winner_id, x.loser_id, x.player1_score, x.player2_score, x.completed_at, c.status AS challenge_status
    INTO s FROM matches x JOIN challenges c ON c.id = x.challenge_id WHERE x.id = m;
  IF (s.status, s.winner_id, s.loser_id, s.player1_score, s.player2_score, s.challenge_status)
       IS DISTINCT FROM ('confirmed', third, top, 6, 4, 'confirmed') OR s.completed_at IS NULL THEN
    failures := array_append(failures, 'match/challenge rows after an upset: ' || s::text);
  END IF;
  IF (SELECT count(*) FROM cooldowns WHERE player_id IN (third, top) AND type = 'post_match') <> 2 THEN
    failures := array_append(failures, 'an upset must put both the climber and the loser on cooldown');
  END IF;

  SELECT * INTO s FROM player_season_stats WHERE player_id = third;
  IF (s.wins, s.losses, s.matches_played, s.current_streak, s.best_streak, s.challenger_wins, s.defender_wins, s.best_rank_achieved)
       IS DISTINCT FROM (1, 0, 1, 1, 1, 1, 0, 1) THEN
    failures := array_append(failures, 'winner season stats: ' || s::text);
  END IF;
  SELECT * INTO s FROM player_season_stats WHERE player_id = top;
  IF (s.wins, s.losses, s.matches_played, s.current_streak) IS DISTINCT FROM (0, 1, 1, 0) THEN
    failures := array_append(failures, 'loser season stats: ' || s::text);
  END IF;
  SELECT count(*) INTO n FROM (
    SELECT player_id, wins, losses, matches_played, total_race_length, challenger_wins FROM player_discipline_stats WHERE discipline = '9 Ball'
    UNION ALL
    SELECT player_id, wins, losses, matches_played, total_race_length, challenger_wins FROM player_venue_stats WHERE venue = 'Valley Hub'
  ) t WHERE (player_id = third AND (wins, losses, matches_played, total_race_length, challenger_wins) = (1, 0, 1, 6, 1))
         OR (player_id = top   AND (wins, losses, matches_played, total_race_length, challenger_wins) = (0, 1, 1, 6, 0));
  IF n <> 4 THEN
    failures := array_append(failures, 'discipline/venue stats: ' || n || ' of 4 rows are right');
  END IF;

  -- 2. Confirming it again changes nothing: this is the second of two
  --    simultaneous submissions arriving late.
  before := pg_temp.snapshot();
  r := confirm_match_result(m);
  IF r IS DISTINCT FROM '{"applied": false, "status": "confirmed"}'::jsonb OR pg_temp.snapshot() <> before THEN
    failures := array_append(failures, 'a repeat confirmation was not a no-op: ' || r::text);
  END IF;

  -- 3. A defence: #4 challenges #3 and loses 2-6. Nobody moves, only the loser
  --    waits, and the defender earns the lock-in.
  m := pg_temp.submitted_match(fourth, second, second, 2, 6);
  r := confirm_match_result(m);
  IF r -> 'rankChange' IS DISTINCT FROM 'null'::jsonb OR r ->> 'winnerScore' <> '6' OR r ->> 'loserScore' <> '2' THEN
    failures := array_append(failures, 'defence returned ' || r::text);
  END IF;
  IF (SELECT array_agg(player_id ORDER BY position) FROM rankings) <> ARRAY[third, top, second, fourth] THEN
    failures := array_append(failures, 'a successful defence moved the ladder');
  END IF;
  IF EXISTS (SELECT 1 FROM cooldowns WHERE player_id = second)
     OR NOT EXISTS (SELECT 1 FROM cooldowns WHERE player_id = fourth) THEN
    failures := array_append(failures, 'a defence must cool down the loser and not the defender');
  END IF;
  IF (SELECT (defender_wins, challenger_wins, best_rank_achieved) FROM player_season_stats WHERE player_id = second)
       IS DISTINCT FROM (1, 0, 3) THEN
    failures := array_append(failures, 'defender season stats are wrong');
  END IF;
  IF NOT (SELECT lock_in_right FROM players WHERE id = second) THEN
    failures := array_append(failures, 'the defender did not earn lock_in_right');
  END IF;

  -- 4. Streaks: a second straight win extends, and a loss resets current but
  --    keeps best.
  PERFORM confirm_match_result(pg_temp.submitted_match(top, third, third, 1, 6));
  SELECT * INTO s FROM player_season_stats WHERE player_id = third;
  IF (s.current_streak, s.best_streak) IS DISTINCT FROM (2, 2) THEN
    failures := array_append(failures, 'two straight wins gave a streak of ' || s.current_streak || '/' || s.best_streak);
  END IF;
  PERFORM confirm_match_result(pg_temp.submitted_match(top, third, top, 6, 0));
  SELECT * INTO s FROM player_season_stats WHERE player_id = third;
  IF (s.current_streak, s.best_streak) IS DISTINCT FROM (0, 2) THEN
    failures := array_append(failures, 'a loss gave a streak of ' || s.current_streak || '/' || s.best_streak || ', expected 0/2');
  END IF;

  -- 5. Submissions that disagree, and impossible scores, are refused.
  m := pg_temp.submitted_match(second, top, second, 6, 3);
  UPDATE matches SET player2_submitted_player2_score = 5 WHERE id = m;
  before := pg_temp.snapshot();
  BEGIN
    PERFORM confirm_match_result(m);
    failures := array_append(failures, 'confirmed a match whose two submissions disagree');
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE matches SET player1_submitted_player1_score = 4, player2_submitted_player1_score = 4,
                     player2_submitted_player2_score = 3 WHERE id = m;
  BEGIN
    PERFORM confirm_match_result(m);
    failures := array_append(failures, 'confirmed a race to 6 won with 4');
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE matches SET player1_submitted_player1_score = 6, player2_submitted_player1_score = 6 WHERE id = m;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'ATOMIC CONFIRMATION FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- 6. The reason this exists. Break the last write -- cooldowns -- and require
--    that the match, challenge, ladder and all three stats tables are untouched
--    and the match is still waiting for a retry, which then succeeds.
CREATE FUNCTION pg_temp.boom() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'simulated failure'; END $$;
CREATE TRIGGER boom BEFORE INSERT ON cooldowns FOR EACH ROW EXECUTE FUNCTION pg_temp.boom();

DO $$
DECLARE
  m      uuid;
  before text := pg_temp.snapshot();
BEGIN
  SELECT id INTO STRICT m FROM matches
   WHERE status = 'submitted' AND player1_id = '00000000-0000-4000-8000-0000000024a2';
  BEGIN
    PERFORM confirm_match_result(m);
    RAISE EXCEPTION 'ATOMIC CONFIRMATION: the simulated failure did not surface';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'simulated failure' THEN RAISE; END IF;
  END;
  IF pg_temp.snapshot() <> before THEN
    RAISE EXCEPTION 'ATOMIC CONFIRMATION: a failed confirmation left changes behind';
  END IF;

  DROP TRIGGER boom ON cooldowns;
  IF (confirm_match_result(m) ->> 'applied') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'ATOMIC CONFIRMATION: the retry after a rollback did not go through';
  END IF;
END $$;

ROLLBACK;

DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public.confirm_match_result(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.confirm_match_result(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.confirm_match_result(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ATOMIC CONFIRMATION: confirm_match_result must be service_role only';
  END IF;
  RAISE NOTICE 'ATOMIC CONFIRMATION: ALL CHECKS PASSED';
END $$;
