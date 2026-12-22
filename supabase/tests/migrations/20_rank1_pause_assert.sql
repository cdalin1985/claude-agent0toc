-- Runtime assertions for the rank #1 pause switch and the reminder log lock.
--
--   A. paused: a #1 who is 40 days overdue keeps their spot
--   B. paused: their 30-day window restarts, so submit-result and Enforce Now
--      (which read rank1_since themselves) cannot penalise them either
--   C. not paused: the same overdue #1 is moved to #10, so the rule still works
--   D. match_reminders_log has row level security on
--
-- Raises (psql exits non-zero) on any wrong answer. Everything is rolled back.

BEGIN;

DO $$
DECLARE
  v_first uuid;
  v_pos   integer;
  v_since timestamptz;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM league_settings) THEN
    INSERT INTO league_settings DEFAULT VALUES;
  END IF;
  IF (SELECT count(*) FROM rankings) < 10 THEN
    RAISE EXCEPTION 'RANK1 PAUSE: fixture needs at least 10 ranked players, found %', (SELECT count(*) FROM rankings);
  END IF;

  SELECT player_id INTO v_first FROM rankings WHERE position = 1;

  -- A and B
  UPDATE league_settings SET rank1_enforcement_paused = true;
  UPDATE rankings SET rank1_since = now() - interval '40 days' WHERE player_id = v_first;
  PERFORM enforce_rank1_obligations();
  SELECT position, rank1_since INTO v_pos, v_since FROM rankings WHERE player_id = v_first;
  IF v_pos <> 1 THEN
    RAISE EXCEPTION 'RANK1 PAUSE: #1 was moved to #% while enforcement was paused', v_pos;
  END IF;
  IF v_since < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'RANK1 PAUSE: the window did not restart while paused (rank1_since %)', v_since;
  END IF;

  -- C
  UPDATE league_settings SET rank1_enforcement_paused = false;
  UPDATE rankings SET rank1_since = now() - interval '40 days' WHERE player_id = v_first;
  PERFORM enforce_rank1_obligations();
  SELECT position INTO v_pos FROM rankings WHERE player_id = v_first;
  IF v_pos <> 10 THEN
    RAISE EXCEPTION 'RANK1 PAUSE: with enforcement on, an overdue #1 should land at #10, got #%', v_pos;
  END IF;

  -- D
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.match_reminders_log'::regclass) THEN
    RAISE EXCEPTION 'RANK1 PAUSE: match_reminders_log has row level security off';
  END IF;

  RAISE NOTICE 'RANK1 PAUSE: ALL CHECKS PASSED';
END $$;

ROLLBACK;
