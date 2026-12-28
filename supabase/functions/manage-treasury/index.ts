import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const TREASURY_ENTRY_TYPES = ['credit', 'debit', 'correction', 'reversal'];

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
    const { data: { user } } = await supabase.auth.getUser(req.headers.get('Authorization')?.replace('Bearer ', ''));
    if (!user) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: cors });

    const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
    if (!profile || profile.role !== 'super_admin') {
      return new Response(JSON.stringify({ error: 'Super admin access required.' }), { status: 403, headers: cors });
    }

    const { entry_type, amount_cents, description, reversed_entry_id } = await req.json();
    if (!TREASURY_ENTRY_TYPES.includes(entry_type)) {
      return new Response(JSON.stringify({ error: 'Invalid treasury entry type.' }), { status: 400, headers: cors });
    }
    if (!Number.isInteger(amount_cents)) {
      return new Response(JSON.stringify({ error: 'amount_cents must be a whole number.' }), { status: 400, headers: cors });
    }
    if (entry_type !== 'correction' && amount_cents <= 0) {
      return new Response(JSON.stringify({ error: 'Credits, debits, and reversals must use a positive amount.' }), { status: 400, headers: cors });
    }
    if (entry_type === 'correction' && amount_cents === 0) {
      return new Response(JSON.stringify({ error: 'Correction amount cannot be zero.' }), { status: 400, headers: cors });
    }
    if (entry_type === 'reversal' && !reversed_entry_id) {
      return new Response(JSON.stringify({ error: 'reversed_entry_id is required for reversal entries.' }), { status: 400, headers: cors });
    }
    if (entry_type !== 'reversal' && reversed_entry_id) {
      return new Response(JSON.stringify({ error: 'Only reversal entries can reference another ledger entry.' }), { status: 400, headers: cors });
    }
    if (typeof description !== 'string' || description.trim().length === 0) {
      return new Response(JSON.stringify({ error: 'description is required.' }), { status: 400, headers: cors });
    }

    if (entry_type === 'reversal') {
      const { data: reversedEntry, error: reversedReadError } = await supabase
        .from('treasury_ledger')
        .select('id')
        .eq('id', reversed_entry_id)
        .single();
      if (reversedReadError || !reversedEntry) {
        return new Response(JSON.stringify({ error: 'Entry to reverse was not found.' }), { status: 404, headers: cors });
      }
    }

    const { data: entryId, error } = await supabase.rpc('record_treasury_entry', {
      p_actor_profile_id: user.id,
      p_entry_type: entry_type,
      p_amount_cents: amount_cents,
      p_description: description.trim(),
      p_reversed_entry_id: reversed_entry_id ?? null,
    });

    if (error) {
      if ((error as { code?: string }).code === 'P0002') {
        return new Response(JSON.stringify({ error: 'Entry to reverse was not found.' }), { status: 404, headers: cors });
      }
      throw error;
    }

    return new Response(JSON.stringify({ entry_id: entryId }), { headers: { ...cors, 'Content-Type': 'application/json' } });
  } catch (e) {
    // Postgres errors carry constraint, column and table names. Log the real
    // one for us; return something a player can act on.
    console.error(`[manage-treasury] unhandled: ${e instanceof Error ? e.message : String(e)}`);
    return new Response(JSON.stringify({ error: 'Something went wrong on our end. Please try again.' }), { status: 500, headers: cors });
  }
});
