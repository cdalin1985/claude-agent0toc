-- Runtime assertions for 20261224090000_canon_rules_lockin_rank1_venue.sql.
--
-- Proves against real Postgres 17:
--   1. Admin-added custom venues are accepted on challenges (challenges_venue_check dropped).
--   2. An active incoming challenge blocks issuing a new outgoing challenge.
--   3. Lock-in shield blocks challenges from below, but allows higher-ranked Top-10/#1
--      players to challenge down.
--   4. Defenders-only lock_in_right: a lower-ranked challenged player winning a downward
--      Top-10 upset does NOT receive lock_in_right.
--   5. Creating a locked_in = true challenge atomically clears players.lock_in_right = false.
--   6. Rank snapshots on challenges & matches keep Top-5 credit for #1 even if that
--      opponent later drops to #6, and count_rank1_top5_matches includes admin-resolved
--      matches with a winner while excluding washed matches (winner_id IS NULL).
--   7. Toggling league_settings.rank1_enforcement_paused immediately resets rankings.rank1_since.
--   8. admin_reorder_rankings sets rank1_since on a new #1 and clears it on the former #1.

BEGIN;

DO $$
DECLARE
  v_admin_id uuid := '00000000-0000-4000-8000-00000000f100';
  p1 uuid := '00000000-0000-4000-8000-00000000f101';
  p2 uuid := '00000000-0000-4000-8000-00000000f102';
  p3 uuid := '00000000-0000-4000-8000-00000000f103';
  p4 uuid := '00000000-0000-4000-8000-00000000f104';
  p5 uuid := '00000000-0000-4000-8000-00000000f105';
  p6 uuid := '00000000-0000-4000-8000-00000000f106';
  c1 uuid := '00000000-0000-4000-8000-00000000f201';
  c2 uuid := '00000000-0000-4000-8000-00000000f202';
  c3 uuid := '00000000-0000-4000-8000-00000000f203';
  c4 uuid := '00000000-0000-4000-8000-00000000f204';
  c5 uuid := '00000000-0000-4000-8000-00000000f205';
  c6 uuid := '00000000-0000-4000-8000-00000000f206';
  m1 uuid := '00000000-0000-4000-8000-00000000f301';
  m2 uuid := '00000000-0000-4000-8000-00000000f302';
  m3 uuid := '00000000-0000-4000-8000-00000000f303';
  m4 uuid := '00000000-0000-4000-8000-00000000f304';
  v_blocked boolean;
  v_right boolean;
  v_count integer;
  v_since timestamptz;
  v_old_r1 uuid;
  v_new_r1 uuid;
  v_order uuid[];
  v_old_r1_since timestamptz;
  v_new_r1_since timestamptz;
  v_base integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.league_settings) THEN
    INSERT INTO public.league_settings DEFAULT VALUES;
  END IF;

  INSERT INTO public.players (id, full_name, is_active) VALUES
    (p1, 'Canon One',   true),
    (p2, 'Canon Two',   true),
    (p3, 'Canon Three', true),
    (p4, 'Canon Four',  true),
    (p5, 'Canon Five',  true),
    (p6, 'Canon Six',   true)
  ON CONFLICT (id) DO NOTHING;

  SELECT COALESCE(max(position), 0) INTO v_base FROM public.rankings;
  INSERT INTO public.rankings (player_id, position) VALUES
    (p1, v_base + 1),
    (p2, v_base + 2),
    (p3, v_base + 3),
    (p4, v_base + 4),
    (p5, v_base + 5),
    (p6, v_base + 6);

  -- 1. Custom venue accepted on challenges
  INSERT INTO public.challenges (id, challenger_id, challenged_id, discipline, race_length, status, venue, expires_at)
  VALUES (c1, p3, p2, '8 Ball', 5, 'scheduled', 'Capital Billiards Lounge', now() + interval '2 days');

  -- 2. Active incoming challenge blocks issuing a new outgoing challenge
  v_blocked := false;
  BEGIN
    INSERT INTO public.challenges (id, challenger_id, challenged_id, discipline, race_length, status, expires_at)
    VALUES (c2, p2, p1, '8 Ball', 5, 'pending', now() + interval '2 days');
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'CANON: player with an active incoming challenge was allowed to issue an outgoing challenge';
  END IF;

  UPDATE public.challenges SET status = 'cancelled', cancel_reason = 'wash' WHERE id = c1;

  -- 3 & 5. Atomic lock_in_right spend + shield blocks below ONLY, allows above
  UPDATE public.players SET lock_in_right = true WHERE id = p3;
  INSERT INTO public.challenges (id, challenger_id, challenged_id, discipline, race_length, status, expires_at, locked_in)
  VALUES (c2, p3, p2, '9 Ball', 5, 'pending', now() + interval '2 days', true);

  SELECT lock_in_right INTO v_right FROM public.players WHERE id = p3;
  IF v_right THEN
    RAISE EXCEPTION 'CANON: creating a locked_in = true challenge did not atomically clear lock_in_right';
  END IF;

  -- Below (p4 > p3) must be blocked by lock-in shield
  v_blocked := false;
  BEGIN
    INSERT INTO public.challenges (id, challenger_id, challenged_id, discipline, race_length, status, expires_at)
    VALUES (c3, p4, p3, '9 Ball', 5, 'pending', now() + interval '2 days');
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'CANON: lock-in shield failed to block challenge from below';
  END IF;

  -- Above (p1 < p3) must be ALLOWED to challenge down despite p3 holding a locked_in challenge
  INSERT INTO public.challenges (id, challenger_id, challenged_id, discipline, race_length, status, expires_at)
  VALUES (c3, p1, p3, '9 Ball', 5, 'pending', now() + interval '2 days');

  -- 4. Defenders-only lock_in_right: lower-ranked challenged (p3) beating higher-ranked challenger (p1)
  --    in a downward challenge is a climb/upset, NOT a defense of a higher rank.
  UPDATE public.players SET lock_in_right = false WHERE id IN (p1, p3);
  INSERT INTO public.matches (id, challenge_id, player1_id, player2_id, discipline, race_length, venue, scheduled_at, status)
  VALUES (m1, c3, p1, p3, '9 Ball', 5, 'Eagles 4040', now(), 'scheduled');
  UPDATE public.matches
     SET status = 'confirmed', winner_id = p3, loser_id = p1, completed_at = now()
   WHERE id = m1;
  UPDATE public.challenges SET status = 'confirmed' WHERE id = c3;
  UPDATE public.challenges SET status = 'cancelled', cancel_reason = 'wash' WHERE id = c2;

  SELECT lock_in_right INTO v_right FROM public.players WHERE id = p3;
  IF v_right THEN
    RAISE EXCEPTION 'CANON: lower-ranked challenged player received lock_in_right for winning a downward upset';
  END IF;

  -- 6. Rank #1 Top-5 snapshot & admin-resolved match counting
  --    Use the actual #1 and #5 on the ladder.
  SELECT player_id INTO v_old_r1 FROM public.rankings WHERE position = 1;
  SELECT player_id INTO p5 FROM public.rankings WHERE position = 5;
  SELECT player_id INTO p6 FROM public.rankings WHERE position = 6;
  IF v_old_r1 IS NULL OR p5 IS NULL OR p6 IS NULL THEN
    RAISE EXCEPTION 'CANON: expected at least 6 ranked players in fixture';
  END IF;

  UPDATE public.rankings SET rank1_since = now() - interval '10 days' WHERE player_id = v_old_r1;

  -- Match A: confirmed match against #5 (snapshotted as rank 5)
  INSERT INTO public.challenges (id, challenger_id, challenged_id, discipline, race_length, status, expires_at)
  VALUES (c4, v_old_r1, p5, '8 Ball', 5, 'confirmed', now() + interval '2 days');
  INSERT INTO public.matches (id, challenge_id, player1_id, player2_id, discipline, race_length, venue, scheduled_at, status, winner_id, loser_id, completed_at)
  VALUES (m2, c4, v_old_r1, p5, '8 Ball', 5, 'Eagles 4040', now(), 'confirmed', v_old_r1, p5, now());

  -- Match B: admin-resolved match with a winner against #5
  INSERT INTO public.challenges (id, challenger_id, challenged_id, discipline, race_length, status, expires_at)
  VALUES (c5, p5, v_old_r1, '8 Ball', 5, 'resolved', now() + interval '2 days');
  INSERT INTO public.matches (id, challenge_id, player1_id, player2_id, discipline, race_length, venue, scheduled_at, status, winner_id, loser_id, completed_at)
  VALUES (m3, c5, p5, v_old_r1, '8 Ball', 5, 'Eagles 4040', now(), 'resolved', v_old_r1, p5, now());

  -- Match C: washed match (resolved with winner_id IS NULL) — must NOT count!
  INSERT INTO public.challenges (id, challenger_id, challenged_id, discipline, race_length, status, cancel_reason, expires_at)
  VALUES (c6, v_old_r1, p5, '8 Ball', 5, 'cancelled', 'wash', now() + interval '2 days');
  INSERT INTO public.matches (id, challenge_id, player1_id, player2_id, discipline, race_length, venue, scheduled_at, status, winner_id, completed_at)
  VALUES (m4, c6, v_old_r1, p5, '8 Ball', 5, 'Eagles 4040', now(), 'resolved', NULL, now());

  -- Now swap #5 and #6 so p5 drops to #6! Snapshotted matches must STILL count!
  UPDATE public.rankings SET position = 9999 WHERE player_id = p5;
  UPDATE public.rankings SET position = 5    WHERE player_id = p6;
  UPDATE public.rankings SET position = 6    WHERE player_id = p5;

  SELECT public.count_rank1_top5_matches(v_old_r1, now() - interval '10 days') INTO v_count;
  IF v_count IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'CANON: expected 2 top-5 matches (confirmed + admin-resolved, surviving drop to #6, excluding wash), got %', v_count;
  END IF;

  -- 7. Toggling rank1_enforcement_paused immediately resets rankings.rank1_since
  UPDATE public.league_settings SET rank1_enforcement_paused = false;
  UPDATE public.rankings SET rank1_since = now() - interval '40 days' WHERE position = 1;
  UPDATE public.league_settings SET rank1_enforcement_paused = true;
  SELECT rank1_since INTO v_since FROM public.rankings WHERE position = 1;
  IF v_since IS NULL OR v_since < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'CANON: toggling rank1_enforcement_paused -> true did not immediately reset rank1_since (got %)', v_since;
  END IF;

  UPDATE public.rankings SET rank1_since = now() - interval '40 days' WHERE position = 1;
  UPDATE public.league_settings SET rank1_enforcement_paused = false;
  SELECT rank1_since INTO v_since FROM public.rankings WHERE position = 1;
  IF v_since IS NULL OR v_since < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'CANON: toggling rank1_enforcement_paused -> false did not immediately reset rank1_since (got %)', v_since;
  END IF;

  -- 8. admin_reorder_rankings sets/clears rank1_since when #1 changes
  INSERT INTO auth.users (id, email) VALUES (v_admin_id, 'canon-admin@toc.invalid')
  ON CONFLICT (id) DO NOTHING;
  UPDATE public.profiles SET role = 'super_admin' WHERE id = v_admin_id;

  SELECT player_id INTO v_old_r1 FROM public.rankings WHERE position = 1;
  SELECT player_id INTO v_new_r1 FROM public.rankings WHERE position = 2;
  UPDATE public.rankings SET rank1_since = now() - interval '15 days' WHERE player_id = v_old_r1;
  UPDATE public.rankings SET rank1_since = NULL WHERE player_id = v_new_r1;

  SELECT array_agg(r.player_id ORDER BY
    CASE
      WHEN r.player_id = v_old_r1 THEN 2
      WHEN r.player_id = v_new_r1 THEN 1
      ELSE r.position
    END
  ) INTO v_order
  FROM public.rankings AS r;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  PERFORM public.admin_reorder_rankings(v_order);

  SELECT rank1_since INTO v_old_r1_since FROM public.rankings WHERE player_id = v_old_r1;
  SELECT rank1_since INTO v_new_r1_since FROM public.rankings WHERE player_id = v_new_r1;

  IF v_old_r1_since IS NOT NULL THEN
    RAISE EXCEPTION 'CANON: admin_reorder_rankings left rank1_since set on former #1 (%)', v_old_r1_since;
  END IF;
  IF v_new_r1_since IS NULL OR v_new_r1_since < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'CANON: admin_reorder_rankings did not set fresh rank1_since on new #1 (%)', v_new_r1_since;
  END IF;

  RAISE NOTICE 'CANON EDGE SECURITY: ALL CHECKS PASSED';
END $$;

ROLLBACK;
