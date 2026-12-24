-- The treasury is a promise, not just a feature.
--
-- README: "visible to every member ... full transparency, always." AGENTS.md
-- canon says the same. In production it was visible to NOBODY: the views the
-- app reads had no grants at all, so every read 401'd for ordinary members and
-- for admins alike, while the UI kept telling players they could see it.
--
-- Nothing in the test suite noticed, because nothing asserted the promise. This
-- does.
--
-- Raises (psql exits non-zero) on any wrong answer. Prints
-- 'TREASURY VISIBILITY: ALL CHECKS PASSED' on success.

DO $$
DECLARE
  failures text[] := '{}';
BEGIN
  -- What the league was promised.
  IF NOT has_table_privilege('authenticated', 'public.treasury_summary', 'SELECT') THEN
    failures := array_append(failures, 'members cannot read treasury_summary');
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.treasury_ledger_effects', 'SELECT') THEN
    failures := array_append(failures, 'members cannot read treasury_ledger_effects');
  END IF;

  -- Transparency is for members, not the open internet.
  IF has_table_privilege('anon', 'public.treasury_summary', 'SELECT')
     OR has_table_privilege('anon', 'public.treasury_ledger_effects', 'SELECT') THEN
    failures := array_append(failures, 'the treasury is readable without logging in');
  END IF;

  -- The views run as the caller. Whether a member then actually sees rows is
  -- checked by reading them as a member, in the block below: asking about
  -- view options alone cannot tell a working treasury from an empty one.
  IF (
    SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname IN ('treasury_summary', 'treasury_ledger_effects')
       AND 'security_invoker=true' = ANY (COALESCE(c.reloptions, '{}'))
  ) <> 2 THEN
    failures := array_append(failures, 'a treasury view is not security_invoker');
  END IF;

  -- Reading is open to members; writing is not.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'treasury_ledger' AND cmd = 'INSERT'
  ) THEN
    failures := array_append(failures, 'treasury_ledger has no INSERT policy restricting writes');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'TREASURY VISIBILITY: % CHECK(S) FAILED\n  - %',
      array_length(failures, 1), array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- The promise itself: an ordinary member, signed in, sees the money.
DO $$
DECLARE
  u_member uuid := '00000000-0000-4000-8000-0000000000c1';
BEGIN
  INSERT INTO auth.users (id, email) VALUES (u_member, 'treasury-member@example.test')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO profiles (id, email, display_name, role)
  VALUES (u_member, 'treasury-member@example.test', 'Treasury Member', 'player')
  ON CONFLICT (id) DO UPDATE SET role = 'player';

  INSERT INTO treasury_ledger (id, entry_type, amount_cents, description, created_by) VALUES
    ('00000000-0000-4000-8000-0000000000c2', 'credit', 1500, 'visibility credit', u_member),
    ('00000000-0000-4000-8000-0000000000c3', 'debit',   400, 'visibility debit',  u_member)
  ON CONFLICT (id) DO NOTHING;
END $$;

SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000000c1"}', false);
SET ROLE authenticated;

DO $$
DECLARE
  n        integer;
  v_effect integer;
  v_sum    record;
  failures text[] := '{}';
BEGIN
  SELECT effect_cents INTO v_effect FROM treasury_ledger_effects
   WHERE id = '00000000-0000-4000-8000-0000000000c3';
  IF v_effect IS DISTINCT FROM -400 THEN
    failures := array_append(failures, 'a member reads a $4 debit as ' || COALESCE(v_effect::text, 'nothing'));
  END IF;

  -- The app asks for exactly one summary row. Production once had one per player.
  SELECT count(*) INTO n FROM treasury_summary;
  IF n <> 1 THEN
    failures := array_append(failures, 'treasury_summary returned ' || n || ' rows, expected exactly 1');
  END IF;

  SELECT * INTO v_sum FROM treasury_summary LIMIT 1;
  IF v_sum.entry_count < 2
     OR v_sum.balance_cents <> v_sum.total_credit_cents - v_sum.total_debit_cents
     OR v_sum.balance_cents <> (SELECT sum(effect_cents) FROM treasury_ledger_effects) THEN
    failures := array_append(failures, 'the summary a member sees does not add up to the ledger');
  END IF;

  -- Seeing is not managing.
  BEGIN
    INSERT INTO treasury_ledger (entry_type, amount_cents, description, created_by)
    VALUES ('credit', 1, 'member write', '00000000-0000-4000-8000-0000000000c1');
    failures := array_append(failures, 'an ordinary member wrote to the treasury');
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'TREASURY VISIBILITY: % MEMBER CHECK(S) FAILED\n  - %',
      array_length(failures, 1), array_to_string(failures, E'\n  - ');
  END IF;
END $$;

RESET ROLE;
SELECT set_config('request.jwt.claims', NULL, false);

DO $$ BEGIN RAISE NOTICE 'TREASURY VISIBILITY: ALL CHECKS PASSED'; END $$;
