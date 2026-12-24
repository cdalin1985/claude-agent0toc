-- Security hardening for the live project: treasury views, players admin
-- policies, foreign-key indexes and unpinned search_paths.

-- ---------------------------------------------------------------------------
-- 1. Legacy roster backup
-- ---------------------------------------------------------------------------
-- Covers a database where the backup was made as a public table. In production
-- roster_backup_20260821 is a SCHEMA, which this deliberately does not touch:
-- dropping it is irreversible and is a separate decision.
DROP TABLE IF EXISTS public.roster_backup_20260821;

-- ---------------------------------------------------------------------------
-- 2. Treasury views run as the caller
-- ---------------------------------------------------------------------------
-- Canon: every member sees the treasury, only super_admin manages it, and the
-- raw treasury_ledger table stays admin-read.
--
-- Those views used to see past the table's admin-only RLS by running as their
-- owner. Flipping them to security_invoker on its own would show members an
-- empty treasury. So the one elevated step -- reading ledger rows -- moves into
-- a single named function in a schema the API does not expose, and the views
-- become ordinary invoker views over it. Who can read what is unchanged.
--
-- The views are dropped and recreated, not replaced, because production's had
-- drifted from this repo: treasury_summary was one row per player and
-- treasury_ledger_effects had no effect_cents. The app reads a single summary
-- row and effect_cents, so the Treasury page could not work there. These are
-- the definitions from 20260517213621.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

COMMENT ON SCHEMA private IS
  'Helpers that need elevated rights. Never add this to the API''s exposed schemas.';

DROP VIEW IF EXISTS public.treasury_summary;
DROP VIEW IF EXISTS public.treasury_ledger_effects;

CREATE OR REPLACE FUNCTION private.treasury_ledger_for_members()
RETURNS SETOF public.treasury_ledger
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT * FROM public.treasury_ledger;
$$;

REVOKE ALL ON FUNCTION private.treasury_ledger_for_members() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.treasury_ledger_for_members() FROM anon;
GRANT EXECUTE ON FUNCTION private.treasury_ledger_for_members() TO authenticated, service_role;

COMMENT ON FUNCTION private.treasury_ledger_for_members() IS
  'Read-only ledger rows for the member-facing treasury views. The only path past the admin-only RLS on treasury_ledger.';

CREATE VIEW public.treasury_ledger_effects
WITH (security_invoker = true) AS
SELECT
  ledger.id,
  ledger.entry_type,
  ledger.amount_cents,
  ledger.description,
  ledger.created_by,
  ledger.reversed_entry_id,
  ledger.source_type,
  ledger.source_id,
  ledger.player_id,
  ledger.metadata,
  ledger.created_at,
  CASE
    WHEN ledger.entry_type = 'credit' THEN ledger.amount_cents
    WHEN ledger.entry_type = 'debit' THEN -ledger.amount_cents
    WHEN ledger.entry_type = 'correction' THEN ledger.amount_cents
    WHEN ledger.entry_type = 'reversal' AND ledger.reversed_entry_id IS NOT NULL THEN
      -COALESCE(
        CASE
          WHEN reversed.entry_type = 'credit' THEN reversed.amount_cents
          WHEN reversed.entry_type = 'debit' THEN -reversed.amount_cents
          WHEN reversed.entry_type = 'correction' THEN reversed.amount_cents
          ELSE 0
        END,
        0
      )
    ELSE 0
  END AS effect_cents
FROM private.treasury_ledger_for_members() ledger
LEFT JOIN private.treasury_ledger_for_members() reversed
  ON reversed.id = ledger.reversed_entry_id;

CREATE VIEW public.treasury_summary
WITH (security_invoker = true) AS
SELECT
  COALESCE(SUM(GREATEST(effect_cents, 0)), 0)::bigint AS total_credit_cents,
  COALESCE(SUM(ABS(LEAST(effect_cents, 0))), 0)::bigint AS total_debit_cents,
  COALESCE(SUM(effect_cents), 0)::bigint AS balance_cents,
  COUNT(*)::bigint AS entry_count,
  MAX(created_at) AS last_entry_at
FROM public.treasury_ledger_effects;

-- A recreated view picks up default privileges, so state the grants in full.
REVOKE ALL ON public.treasury_ledger_effects FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.treasury_summary        FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.treasury_ledger_effects TO authenticated, service_role;
GRANT SELECT ON public.treasury_summary        TO authenticated, service_role;

COMMENT ON VIEW public.treasury_ledger_effects IS
  'Full treasury ledger as every signed-in member sees it, with the signed effect of each entry. security_invoker; rows come from private.treasury_ledger_for_members(), because treasury_ledger itself is admin-read.';
COMMENT ON VIEW public.treasury_summary IS
  'League-wide treasury totals, always exactly one row. Readable by every signed-in member.';

-- ---------------------------------------------------------------------------
-- 3. players: admin write policies
-- ---------------------------------------------------------------------------
-- These applied to every role and checked role = 'admin' exactly, which locked
-- out super_admin -- the more senior role -- while letting any admin delete a
-- player along with their history.
--
-- Add and edit: admin or super_admin, the same gate add-player uses.
-- Delete: super_admin only. Nothing in the app deletes a player directly;
-- admins deactivate them.
DROP POLICY IF EXISTS "Admins can insert players" ON public.players;
CREATE POLICY "Admins can insert players" ON public.players
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = (SELECT auth.uid()) AND role IN ('admin', 'super_admin')
  ));

DROP POLICY IF EXISTS "Admins can update players" ON public.players;
CREATE POLICY "Admins can update players" ON public.players
  FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = (SELECT auth.uid()) AND role IN ('admin', 'super_admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = (SELECT auth.uid()) AND role IN ('admin', 'super_admin')
  ));

DROP POLICY IF EXISTS "Admins can delete players" ON public.players;
DROP POLICY IF EXISTS "Super admins can delete players" ON public.players;
CREATE POLICY "Super admins can delete players" ON public.players
  FOR DELETE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = (SELECT auth.uid()) AND role = 'super_admin'
  ));

-- ---------------------------------------------------------------------------
-- 4. Foreign keys with no covering index
-- ---------------------------------------------------------------------------
-- The five production was missing. 23_supabase_hardening_assert.sql checks every
-- foreign key in public, so the next one is caught when it is added.
CREATE INDEX IF NOT EXISTS idx_challenge_forfeiture_events_challenger_cooldown_id
  ON public.challenge_forfeiture_events (challenger_cooldown_id);
CREATE INDEX IF NOT EXISTS idx_challenge_proposals_proposed_by_player_id
  ON public.challenge_proposals (proposed_by_player_id);
CREATE INDEX IF NOT EXISTS idx_match_reminders_log_player_id
  ON public.match_reminders_log (player_id);
CREATE INDEX IF NOT EXISTS idx_player_roster_emails_added_by
  ON public.player_roster_emails (added_by);
CREATE INDEX IF NOT EXISTS idx_treasury_ledger_reversed_entry_id
  ON public.treasury_ledger (reversed_entry_id);

-- ---------------------------------------------------------------------------
-- 5. Functions with a caller-controlled search_path
-- ---------------------------------------------------------------------------
ALTER FUNCTION public.notification_category(text)  SET search_path = public;
ALTER FUNCTION public.touch_player_roster_email()  SET search_path = public;
