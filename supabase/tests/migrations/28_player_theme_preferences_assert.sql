-- Runtime assertions for 20261228070000_player_theme_preferences.sql.
--
-- Verifies:
--   1. Column-level UPDATE grants exist for authenticated (not anon) on
--      theme_name and custom_theme_colors.
--   2. A player can update their own theme_name and custom_theme_colors under
--      RLS, and cannot update another player's row.
--   3. Invalid theme names, non-object JSONB, and >4KB payloads are rejected.
--
-- Fixed UUIDs + ON CONFLICT so replay runs cleanly twice.

DO $$
DECLARE
  u1       uuid := '00000000-0000-4000-8000-0000000028a1';
  u2       uuid := '00000000-0000-4000-8000-0000000028a2';
  p1       uuid := '00000000-0000-4000-8000-0000000028b1';
  p2       uuid := '00000000-0000-4000-8000-0000000028b2';
  v_theme  text;
  v_colors jsonb;
  v_rows   integer;
  failures text[] := '{}';
BEGIN
  -- 1. Privilege checks.
  IF NOT has_column_privilege('authenticated', 'public.player_preferences', 'theme_name', 'UPDATE')
     OR NOT has_column_privilege('authenticated', 'public.player_preferences', 'custom_theme_colors', 'UPDATE') THEN
    failures := array_append(failures, 'authenticated lacks UPDATE privilege on theme_name or custom_theme_colors');
  END IF;

  IF has_column_privilege('anon', 'public.player_preferences', 'theme_name', 'UPDATE')
     OR has_column_privilege('anon', 'public.player_preferences', 'custom_theme_colors', 'UPDATE') THEN
    failures := array_append(failures, 'anon must not have UPDATE privilege on theme preferences');
  END IF;

  -- Seed two players (trigger creates player_preferences rows).
  INSERT INTO auth.users (id, email) VALUES
    (u1, 'theme28a@example.test'),
    (u2, 'theme28b@example.test')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, email, display_name, role) VALUES
    (u1, 'theme28a@example.test', 'Theme 28 A', 'player'),
    (u2, 'theme28b@example.test', 'Theme 28 B', 'player')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.players (id, profile_id, full_name, is_active) VALUES
    (p1, u1, 'Theme 28 A', true),
    (p2, u2, 'Theme 28 B', true)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.player_preferences (player_id) VALUES (p1), (p2)
  ON CONFLICT (player_id) DO NOTHING;

  -- Reset before asserting defaults/updates.
  UPDATE public.player_preferences
     SET theme_name = NULL, custom_theme_colors = '{}'::jsonb
   WHERE player_id IN (p1, p2);

  -- 2. Act as u1 under RLS: can update own row, cannot update p2.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u1::text, true);
  SET LOCAL ROLE authenticated;

  UPDATE public.player_preferences
     SET theme_name = 'obys-grids',
         custom_theme_colors = '{"obys-grids":{"accent":"#111111"}}'::jsonb
   WHERE player_id = p1;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    failures := array_append(failures, format('player could not update own theme preferences (rows=%s)', v_rows));
  END IF;

  UPDATE public.player_preferences
     SET theme_name = 'lando-track'
   WHERE player_id = p2;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    failures := array_append(failures, format('player updated another player''s theme preferences (rows=%s)', v_rows));
  END IF;

  -- 3. Invalid theme_name rejected by CHECK constraint.
  BEGIN
    UPDATE public.player_preferences SET theme_name = 'not-a-theme' WHERE player_id = p1;
    failures := array_append(failures, 'invalid theme_name was accepted');
  EXCEPTION WHEN check_violation THEN
    -- expected
  END;

  -- 4. Non-object JSONB rejected by CHECK constraint.
  BEGIN
    UPDATE public.player_preferences SET custom_theme_colors = '[]'::jsonb WHERE player_id = p1;
    failures := array_append(failures, 'array custom_theme_colors was accepted');
  EXCEPTION WHEN check_violation THEN
    -- expected
  END;

  -- 5. Oversized JSONB rejected by CHECK constraint.
  BEGIN
    UPDATE public.player_preferences
       SET custom_theme_colors = jsonb_build_object('blob', repeat('x', 5000))
     WHERE player_id = p1;
    failures := array_append(failures, 'oversized custom_theme_colors was accepted');
  EXCEPTION WHEN check_violation THEN
    -- expected
  END;

  RESET ROLE;

  SELECT theme_name, custom_theme_colors INTO v_theme, v_colors
    FROM public.player_preferences WHERE player_id = p1;

  IF v_theme IS DISTINCT FROM 'obys-grids' OR v_colors ->> 'obys-grids' IS NULL THEN
    failures := array_append(failures, format('persisted values did not match expected: theme=%s colors=%s', v_theme, v_colors));
  END IF;

  IF array_length(failures, 1) > 0 THEN
    RAISE EXCEPTION E'28_player_theme_preferences_assert FAILED:\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;
