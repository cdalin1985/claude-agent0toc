-- Runtime assertions for the minimum race of five.
--
--   A. a race to 5 can be sent, and can become a match
--   B. a race to 4 is refused by both tables
--   C. there is still no maximum
--
-- Both tables are checked because production carried a CHECK on matches that no
-- migration recorded: a race the challenge allowed could still fail once it was
-- accepted.
--
-- Raises (psql exits non-zero) on any wrong answer. Everything is rolled back.

BEGIN;

DO $$
DECLARE
  p_one    uuid;
  p_two    uuid;
  v_id     uuid;
  v_race   integer;
  v_blocked boolean;
BEGIN
  SELECT player_id INTO p_one FROM rankings ORDER BY position LIMIT 1;
  SELECT player_id INTO p_two FROM rankings ORDER BY position OFFSET 1 LIMIT 1;
  IF p_one IS NULL OR p_two IS NULL THEN
    RAISE EXCEPTION 'RACE MINIMUM: fixture needs two ranked players';
  END IF;

  -- A and C
  FOREACH v_race IN ARRAY ARRAY[5, 25] LOOP
    INSERT INTO challenges (challenger_id, challenged_id, discipline, race_length, status, expires_at)
    VALUES (p_one, p_two, '8 Ball', v_race, 'cancelled', now() + interval '2 days')
    RETURNING id INTO v_id;
    INSERT INTO matches (challenge_id, player1_id, player2_id, discipline, race_length, venue, scheduled_at, status)
    VALUES (v_id, p_one, p_two, '8 Ball', v_race, 'Valley Hub', now() + interval '1 day', 'scheduled');
  END LOOP;

  -- B, challenges
  v_blocked := false;
  BEGIN
    INSERT INTO challenges (challenger_id, challenged_id, discipline, race_length, status, expires_at)
    VALUES (p_one, p_two, '8 Ball', 4, 'cancelled', now() + interval '2 days');
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'RACE MINIMUM: a challenge with a race to 4 was accepted';
  END IF;

  -- B, matches
  v_blocked := false;
  BEGIN
    INSERT INTO matches (challenge_id, player1_id, player2_id, discipline, race_length, venue, scheduled_at, status)
    VALUES (v_id, p_one, p_two, '8 Ball', 4, 'Valley Hub', now() + interval '1 day', 'scheduled');
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'RACE MINIMUM: a match with a race to 4 was accepted';
  END IF;

  RAISE NOTICE 'RACE MINIMUM: ALL CHECKS PASSED';
END $$;

ROLLBACK;
