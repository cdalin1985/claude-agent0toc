-- Atomic treasury mutation RPC (Slice 2A).
--
-- Previously, the manage-treasury Edge Function performed three separate HTTP
-- inserts in sequence: treasury_ledger -> audit_events -> activity_feed. A
-- transient failure after the first write committed a financial entry with no
-- audit record and risked duplicate retries.
--
-- Moving all three writes into one SECURITY DEFINER transaction guarantees
-- all-or-nothing integrity: either the ledger entry, audit record, and public
-- feed notice all land together, or none of them do.

CREATE OR REPLACE FUNCTION public.record_treasury_entry(
  p_actor_profile_id  uuid,
  p_entry_type        text,
  p_amount_cents      integer,
  p_description       text,
  p_reversed_entry_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role        text;
  v_description text;
  v_entry_id    uuid;
  v_event_type  text;
  v_dollars     text;
  v_verb        text;
BEGIN
  IF p_actor_profile_id IS NULL THEN
    RAISE EXCEPTION 'Super admin actor is required.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT role INTO v_role
    FROM public.profiles
   WHERE id = p_actor_profile_id;

  IF v_role IS DISTINCT FROM 'super_admin' THEN
    RAISE EXCEPTION 'Super admin access required.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_entry_type IS NULL OR p_entry_type NOT IN ('credit', 'debit', 'correction', 'reversal') THEN
    RAISE EXCEPTION 'Invalid treasury entry type.' USING ERRCODE = 'check_violation';
  END IF;

  IF p_amount_cents IS NULL THEN
    RAISE EXCEPTION 'amount_cents must be a whole number.' USING ERRCODE = 'check_violation';
  END IF;

  IF p_entry_type <> 'correction' AND p_amount_cents <= 0 THEN
    RAISE EXCEPTION 'Credits, debits, and reversals must use a positive amount.' USING ERRCODE = 'check_violation';
  END IF;

  IF p_entry_type = 'correction' AND p_amount_cents = 0 THEN
    RAISE EXCEPTION 'Correction amount cannot be zero.' USING ERRCODE = 'check_violation';
  END IF;

  IF p_entry_type = 'reversal' AND p_reversed_entry_id IS NULL THEN
    RAISE EXCEPTION 'reversed_entry_id is required for reversal entries.' USING ERRCODE = 'check_violation';
  END IF;

  IF p_entry_type <> 'reversal' AND p_reversed_entry_id IS NOT NULL THEN
    RAISE EXCEPTION 'Only reversal entries can reference another ledger entry.' USING ERRCODE = 'check_violation';
  END IF;

  v_description := btrim(COALESCE(p_description, ''));
  IF char_length(v_description) = 0 THEN
    RAISE EXCEPTION 'description is required.' USING ERRCODE = 'check_violation';
  END IF;

  IF p_entry_type = 'reversal' THEN
    IF NOT EXISTS (SELECT 1 FROM public.treasury_ledger WHERE id = p_reversed_entry_id) THEN
      RAISE EXCEPTION 'Entry to reverse was not found.' USING ERRCODE = 'no_data_found';
    END IF;
  END IF;

  INSERT INTO public.treasury_ledger (
    entry_type,
    amount_cents,
    description,
    created_by,
    reversed_entry_id
  )
  VALUES (
    p_entry_type,
    p_amount_cents,
    v_description,
    p_actor_profile_id,
    p_reversed_entry_id
  )
  RETURNING id INTO v_entry_id;

  INSERT INTO public.audit_events (
    actor_profile_id,
    action,
    target_type,
    target_id,
    detail
  )
  VALUES (
    p_actor_profile_id,
    'treasury_entry',
    'treasury_ledger',
    v_entry_id,
    jsonb_build_object(
      'entry_type', p_entry_type,
      'amount_cents', p_amount_cents,
      'description', v_description
    )
  );

  v_event_type := CASE p_entry_type
    WHEN 'reversal'   THEN 'treasury_entry_reversed'
    WHEN 'correction' THEN 'treasury_entry_corrected'
    WHEN 'debit'      THEN 'treasury_entry_debit'
    ELSE                   'treasury_entry_credit'
  END;

  v_dollars := '$' || to_char(abs(p_amount_cents)::numeric / 100.0, 'FM999999990.00');

  v_verb := CASE p_entry_type
    WHEN 'credit'     THEN 'added ' || v_dollars || ' credit'
    WHEN 'debit'      THEN 'recorded ' || v_dollars || ' debit'
    WHEN 'correction' THEN 'posted a ' || v_dollars || ' correction'
    ELSE                   'reversed an entry (' || v_dollars || ')'
  END;

  INSERT INTO public.activity_feed (
    event_type,
    headline,
    detail
  )
  VALUES (
    v_event_type,
    'Admin ' || v_verb || ' to league treasury · ' || v_description,
    CASE
      WHEN p_reversed_entry_id IS NOT NULL
        THEN 'Reverses entry ' || left(p_reversed_entry_id::text, 8)
      ELSE NULL
    END
  );

  RETURN v_entry_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_treasury_entry(uuid, text, integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_treasury_entry(uuid, text, integer, text, uuid) TO service_role;

COMMENT ON FUNCTION public.record_treasury_entry(uuid, text, integer, text, uuid) IS
  'Atomically records a treasury_ledger row, matching audit_events row, and activity_feed notice in one transaction. Callable by service_role only (via manage-treasury Edge Function).';
