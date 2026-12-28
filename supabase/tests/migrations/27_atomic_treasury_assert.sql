-- Runtime assertions for 20261228050000_atomic_treasury_entry.sql.
--
-- Verifies:
--   1. Only service_role (never anon or authenticated) may execute
--      public.record_treasury_entry.
--   2. Non-super_admin actors are rejected.
--   3. Valid credit, debit, correction, and reversal entries atomically create
--      matching rows in treasury_ledger, audit_events, and activity_feed.
--   4. Invalid amounts or missing reversal targets fail cleanly with 0 writes.
--   5. A downstream failure inside the same transaction rolls back ALL three
--      writes (proving true all-or-nothing atomicity).
--
-- Fixed UUIDs + ON CONFLICT so replay runs cleanly twice.

DO $$
DECLARE
  u_admin    uuid := '00000000-0000-4000-8000-0000000027a1';
  u_sadmin   uuid := '00000000-0000-4000-8000-0000000027a2';
  v_credit   uuid;
  v_debit    uuid;
  v_corr     uuid;
  v_rev      uuid;
  v_headline text;
  v_detail   text;
  v_audit_n  integer;
  v_ledger_n integer;
  v_before_l integer;
  v_before_a integer;
  failures   text[] := '{}';
BEGIN
  -- 1. Privilege check: service_role only.
  IF has_function_privilege('anon', 'public.record_treasury_entry(uuid, text, integer, text, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.record_treasury_entry(uuid, text, integer, text, uuid)', 'EXECUTE') THEN
    failures := array_append(failures, 'record_treasury_entry is callable by anon or authenticated');
  END IF;

  IF NOT has_function_privilege('service_role', 'public.record_treasury_entry(uuid, text, integer, text, uuid)', 'EXECUTE') THEN
    failures := array_append(failures, 'service_role cannot execute record_treasury_entry');
  END IF;

  -- Seed actors.
  INSERT INTO auth.users (id, email) VALUES
    (u_admin,  'admin27@example.test'),
    (u_sadmin, 'sadmin27@example.test')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, email, display_name, role) VALUES
    (u_admin,  'admin27@example.test',  'Admin 27',  'admin'),
    (u_sadmin, 'sadmin27@example.test', 'SAdmin 27', 'super_admin')
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;

  -- Clean up any rows from a previous replay pass.
  DELETE FROM public.activity_feed
   WHERE headline LIKE '%Atomic treasury test 27%';
  DELETE FROM public.audit_events
   WHERE actor_profile_id = u_sadmin AND action = 'treasury_entry'
     AND detail ->> 'description' LIKE 'Atomic treasury test 27%';
  DELETE FROM public.treasury_ledger
   WHERE created_by = u_sadmin AND description LIKE 'Atomic treasury test 27%';

  -- 2. Non-super_admin is rejected.
  BEGIN
    PERFORM public.record_treasury_entry(u_admin, 'credit', 500, 'Atomic treasury test 27 forbidden', NULL);
    failures := array_append(failures, 'ordinary admin was allowed to execute record_treasury_entry');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- 3. Valid credit writes ledger + audit + activity feed atomically.
  v_credit := public.record_treasury_entry(u_sadmin, 'credit', 2550, '  Atomic treasury test 27 credit  ', NULL);
  IF v_credit IS NULL THEN
    failures := array_append(failures, 'credit did not return an entry id');
  END IF;

  SELECT count(*) INTO v_audit_n
    FROM public.audit_events
   WHERE action = 'treasury_entry' AND target_type = 'treasury_ledger' AND target_id = v_credit;
  IF v_audit_n <> 1 THEN
    failures := array_append(failures, 'credit did not write matching audit_events row');
  END IF;

  SELECT headline INTO v_headline
    FROM public.activity_feed
   WHERE event_type = 'treasury_entry_credit'
     AND headline = 'Admin added $25.50 credit to league treasury · Atomic treasury test 27 credit'
   LIMIT 1;
  IF v_headline IS NULL THEN
    failures := array_append(failures, 'credit did not write expected activity_feed headline');
  END IF;

  -- Debit & negative correction both succeed.
  v_debit := public.record_treasury_entry(u_sadmin, 'debit', 1000, 'Atomic treasury test 27 debit', NULL);
  v_corr  := public.record_treasury_entry(u_sadmin, 'correction', -250, 'Atomic treasury test 27 corr', NULL);
  IF v_debit IS NULL OR v_corr IS NULL THEN
    failures := array_append(failures, 'debit or negative correction returned NULL');
  END IF;

  -- Reversal referencing existing credit succeeds and stamps detail.
  v_rev := public.record_treasury_entry(u_sadmin, 'reversal', 2550, 'Atomic treasury test 27 rev', v_credit);
  SELECT detail INTO v_detail
    FROM public.activity_feed
   WHERE event_type = 'treasury_entry_reversed'
     AND headline LIKE '%Atomic treasury test 27 rev%'
   LIMIT 1;
  IF v_detail IS DISTINCT FROM 'Reverses entry ' || left(v_credit::text, 8) THEN
    failures := array_append(failures, 'reversal activity_feed detail mismatch: ' || COALESCE(v_detail, 'NULL'));
  END IF;

  -- 4. Validation errors leave 0 rows behind.
  SELECT count(*) INTO v_before_l FROM public.treasury_ledger WHERE created_by = u_sadmin;
  SELECT count(*) INTO v_before_a FROM public.audit_events WHERE actor_profile_id = u_sadmin;

  BEGIN
    PERFORM public.record_treasury_entry(u_sadmin, 'reversal', 500, 'Atomic treasury test 27 missing', '00000000-0000-4000-8000-000000009999');
    failures := array_append(failures, 'reversal with missing target succeeded');
  EXCEPTION WHEN no_data_found THEN NULL;
  END;

  BEGIN
    PERFORM public.record_treasury_entry(u_sadmin, 'credit', 0, 'Atomic treasury test 27 zero', NULL);
    failures := array_append(failures, 'zero-amount credit succeeded');
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  SELECT count(*) INTO v_ledger_n FROM public.treasury_ledger WHERE created_by = u_sadmin;
  SELECT count(*) INTO v_audit_n  FROM public.audit_events WHERE actor_profile_id = u_sadmin;
  IF v_ledger_n <> v_before_l OR v_audit_n <> v_before_a THEN
    failures := array_append(failures, 'failed validation call left partial rows behind');
  END IF;

  -- 5. Atomicity proof: force a failure on activity_feed insert via a temp
  --    constraint and verify BOTH treasury_ledger and audit_events roll back.
  ALTER TABLE public.activity_feed
    ADD CONSTRAINT tmp_block_atomicity_test_27 CHECK (headline NOT LIKE '%FORCE_ROLLBACK_27%');

  BEGIN
    PERFORM public.record_treasury_entry(u_sadmin, 'credit', 999, 'Atomic treasury test 27 FORCE_ROLLBACK_27', NULL);
    failures := array_append(failures, 'expected forced activity_feed constraint failure did not raise');
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  ALTER TABLE public.activity_feed DROP CONSTRAINT tmp_block_atomicity_test_27;

  SELECT count(*) INTO v_ledger_n FROM public.treasury_ledger WHERE description LIKE '%FORCE_ROLLBACK_27%';
  SELECT count(*) INTO v_audit_n
    FROM public.audit_events
   WHERE actor_profile_id = u_sadmin AND detail ->> 'description' LIKE '%FORCE_ROLLBACK_27%';
  IF v_ledger_n <> 0 OR v_audit_n <> 0 THEN
    failures := array_append(failures,
      format('atomicity violated: ledger=%s audit=%s survived after activity_feed failure', v_ledger_n, v_audit_n));
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'ATOMIC TREASURY CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

DO $$ BEGIN RAISE NOTICE 'ATOMIC TREASURY: ALL CHECKS PASSED'; END $$;
