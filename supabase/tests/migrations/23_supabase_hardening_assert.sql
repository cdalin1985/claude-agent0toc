-- Runtime assertions for 20261224110000 (multi-device push) and
-- 20261224111000 (security hardening).
--
-- Raises (psql exits non-zero) on any wrong answer. Fixed ids, because the
-- replay workflow runs every assert file twice.

DO $$
DECLARE
  i integer;
  u uuid;
BEGIN
  FOR i IN 1..4 LOOP
    u := ('00000000-0000-4000-8000-0000000023a' || i)::uuid;
    INSERT INTO auth.users (id, email) VALUES (u, 'hardening-' || i || '@example.test')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO profiles (id, email, display_name, role)
    VALUES (u, 'hardening-' || i || '@example.test', 'Hardening ' || i,
            (ARRAY['player','player','admin','super_admin'])[i])
    ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
  END LOOP;

  INSERT INTO players (id, full_name, profile_id) VALUES
    ('00000000-0000-4000-8000-0000000023b1', 'Push One', '00000000-0000-4000-8000-0000000023a1'),
    ('00000000-0000-4000-8000-0000000023b2', 'Push Two', '00000000-0000-4000-8000-0000000023a2'),
    ('00000000-0000-4000-8000-0000000023b9', 'Hardening Bystander', NULL)
  ON CONFLICT (id) DO NOTHING;

  DELETE FROM push_subscriptions
   WHERE player_id IN ('00000000-0000-4000-8000-0000000023b1', '00000000-0000-4000-8000-0000000023b2');
END $$;

-- ---------------------------------------------------------------------------
-- 1. Push: several devices per player, each managed on its own
-- ---------------------------------------------------------------------------
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000023a1"}', false);
SET ROLE authenticated;

DO $$
DECLARE
  n integer;
  failures text[] := '{}';
BEGIN
  -- Exactly what the client's upsert sends.
  INSERT INTO push_subscriptions (player_id, subscription) VALUES
    ('00000000-0000-4000-8000-0000000023b1', '{"endpoint":"https://push.test/phone","keys":{"p256dh":"a"}}'),
    ('00000000-0000-4000-8000-0000000023b1', '{"endpoint":"https://push.test/laptop","keys":{"p256dh":"b"}}')
  ON CONFLICT (player_id, endpoint) DO UPDATE SET subscription = EXCLUDED.subscription;
  INSERT INTO push_subscriptions (player_id, subscription) VALUES
    ('00000000-0000-4000-8000-0000000023b1', '{"endpoint":"https://push.test/phone","keys":{"p256dh":"new"}}')
  ON CONFLICT (player_id, endpoint) DO UPDATE SET subscription = EXCLUDED.subscription;

  SELECT count(*) INTO n FROM push_subscriptions;
  IF n <> 2 THEN failures := array_append(failures, 'two devices produced ' || n || ' subscriptions'); END IF;

  SELECT count(*) INTO n FROM push_subscriptions
   WHERE endpoint = 'https://push.test/phone' AND subscription #>> '{keys,p256dh}' = 'new';
  IF n <> 1 THEN failures := array_append(failures, 're-subscribing a device did not refresh its keys'); END IF;

  BEGIN
    INSERT INTO push_subscriptions (player_id, subscription)
    VALUES ('00000000-0000-4000-8000-0000000023b2', '{"endpoint":"https://push.test/theirs"}');
    failures := array_append(failures, 'a member subscribed a device for another player');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'MULTI-DEVICE PUSH FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- A second member turns push on from the first one's phone.
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000023a2"}', false);
INSERT INTO push_subscriptions (player_id, subscription)
VALUES ('00000000-0000-4000-8000-0000000023b2', '{"endpoint":"https://push.test/phone"}');

RESET ROLE;
SELECT set_config('request.jwt.claims', NULL, false);

DO $$
DECLARE
  v_left text;
BEGIN
  SELECT string_agg(endpoint, ',' ORDER BY endpoint) INTO v_left
    FROM push_subscriptions WHERE player_id = '00000000-0000-4000-8000-0000000023b1';
  IF v_left IS DISTINCT FROM 'https://push.test/laptop' THEN
    RAISE EXCEPTION 'MULTI-DEVICE PUSH: after the phone changed hands player one still holds [%], expected only the laptop', v_left;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. players: who may add, edit and delete
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  -- sub suffix, may edit/insert, may delete
  c record;
  n integer;
  failures text[] := '{}';
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'players'
       AND cmd IN ('INSERT', 'DELETE') AND roles <> ARRAY['authenticated']::name[]
  ) OR EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'players'
       AND policyname = 'Admins can update players' AND roles <> ARRAY['authenticated']::name[]
  ) THEN
    failures := array_append(failures, 'an admin write policy on players is not scoped TO authenticated');
  END IF;

  FOR c IN SELECT * FROM (VALUES
      ('player',      '00000000-0000-4000-8000-0000000023a1', false, false),
      ('admin',       '00000000-0000-4000-8000-0000000023a3', true,  false),
      ('super_admin', '00000000-0000-4000-8000-0000000023a4', true,  true)
    ) AS t(who, sub, may_write, may_delete)
  LOOP
    PERFORM set_config('request.jwt.claims',
      json_build_object('role', 'authenticated', 'sub', c.sub)::text, true);
    SET LOCAL ROLE authenticated;

    UPDATE players SET nickname = c.who WHERE id = '00000000-0000-4000-8000-0000000023b9';
    GET DIAGNOSTICS n = ROW_COUNT;
    IF (n = 1) <> c.may_write THEN
      failures := array_append(failures, format('%s editing another player touched %s row(s)', c.who, n));
    END IF;

    BEGIN
      INSERT INTO players (id, full_name) VALUES ('00000000-0000-4000-8000-0000000023c1', 'Throwaway');
      IF NOT c.may_write THEN failures := array_append(failures, c.who || ' could add a player'); END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      IF c.may_write THEN failures := array_append(failures, c.who || ' could not add a player'); END IF;
    END;

    RESET ROLE;
    INSERT INTO players (id, full_name) VALUES ('00000000-0000-4000-8000-0000000023c1', 'Throwaway')
    ON CONFLICT (id) DO NOTHING;
    SET LOCAL ROLE authenticated;

    DELETE FROM players WHERE id = '00000000-0000-4000-8000-0000000023c1';
    GET DIAGNOSTICS n = ROW_COUNT;
    IF (n = 1) <> c.may_delete THEN
      failures := array_append(failures, format('%s deleting a player removed %s row(s)', c.who, n));
    END IF;

    RESET ROLE;
    DELETE FROM players WHERE id = '00000000-0000-4000-8000-0000000023c1';
  END LOOP;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'PLAYERS ADMIN POLICIES FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Whole-schema sweeps, so the next omission is caught too
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  offenders text;
  failures  text[] := '{}';
BEGIN
  -- Every foreign key leads an index. A partial index only counts when all it
  -- leaves out is NULLs, which no foreign-key lookup ever asks for.
  SELECT string_agg(c.conrelid::regclass || '.' || c.conname, ', ') INTO offenders
    FROM pg_constraint c
   WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
     AND NOT EXISTS (
       SELECT 1 FROM pg_index i
        WHERE i.indrelid = c.conrelid AND i.indisvalid
          AND (i.indpred IS NULL
               OR pg_get_expr(i.indpred, i.indrelid) ~ '^\(\w+ IS NOT NULL\)$')
          AND (string_to_array(i.indkey::text, ' ')::int2[])[1:cardinality(c.conkey)] @> c.conkey
     );
  IF offenders IS NOT NULL THEN
    failures := array_append(failures, 'foreign key(s) with no index: ' || offenders);
  END IF;

  -- 04_ requires this of SECURITY DEFINER functions. This covers the rest,
  -- leaving out functions that belong to an extension.
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO offenders
    FROM pg_proc p
   WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
     AND NOT EXISTS (SELECT 1 FROM unnest(COALESCE(p.proconfig, '{}')) s WHERE s LIKE 'search_path=%')
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');
  IF offenders IS NOT NULL THEN
    failures := array_append(failures, 'function(s) with no pinned search_path: ' || offenders);
  END IF;

  -- 04_ only looks at public. The one elevated function members may reach in
  -- private is the treasury reader, and nobody signed out may reach any.
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO offenders
    FROM pg_proc p
   WHERE p.pronamespace = 'private'::regnamespace
     AND (has_function_privilege('anon', p.oid, 'EXECUTE')
       OR (has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND p.proname <> 'treasury_ledger_for_members'));
  IF offenders IS NOT NULL OR has_schema_privilege('anon', 'private', 'USAGE') THEN
    failures := array_append(failures, 'the private schema is open too wide: ' || COALESCE(offenders, 'anon has USAGE'));
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'SUPABASE HARDENING FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
  RAISE NOTICE 'SUPABASE HARDENING: ALL CHECKS PASSED';
END $$;
