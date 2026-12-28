// Promote a Guest account to a League Member (and optionally link an unclaimed
// roster spot in the same step).
//
// Runs on the service role because guard_privilege_columns() blocks direct
// authenticated writes to profiles.role and players.profile_id.

import { createClient } from '@supabase/supabase-js';
import { corsHeadersFor } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req);
  const json = (body: Record<string, unknown>, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const authHeader = req.headers.get('Authorization');
    const token = authHeader?.replace('Bearer ', '');
    if (!token) return json({ error: 'Unauthorized' }, 401);

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return json({ error: 'Unauthorized' }, 401);

    const { data: actorProfile, error: actorError } = await supabase
      .from('profiles')
      .select('id, role')
      .eq('id', user.id)
      .maybeSingle();

    // Fail closed if actor profile cannot be read.
    if (actorError) {
      console.error(`[promote-guest] actor lookup failed: ${actorError.message}`);
      return json({ error: 'Could not verify your account. Please try again.' }, 500);
    }
    if (!actorProfile || !['admin', 'super_admin'].includes(actorProfile.role)) {
      return json({ error: 'Only admins can promote a guest account.' }, 403);
    }

    const body = await req.json().catch(() => ({})) as {
      guest_profile_id?: unknown;
      player_id?: unknown;
    };
    const guestProfileId = typeof body.guest_profile_id === 'string' ? body.guest_profile_id.trim() : '';
    const playerId = typeof body.player_id === 'string' && body.player_id.trim() !== ''
      ? body.player_id.trim()
      : null;

    if (!guestProfileId) {
      return json({ error: 'guest_profile_id required' }, 400);
    }

    const { data: guestProfile, error: guestError } = await supabase
      .from('profiles')
      .select('id, email, username, role')
      .eq('id', guestProfileId)
      .maybeSingle();

    if (guestError) {
      console.error(`[promote-guest] guest lookup failed for ${guestProfileId}: ${guestError.message}`);
      return json({ error: 'Could not load that guest account. Please try again.' }, 500);
    }
    if (!guestProfile) {
      return json({ error: 'Guest account not found.' }, 404);
    }
    if (guestProfile.role !== 'guest') {
      return json({ error: 'That account is already a league member.' }, 409);
    }

    let linkedPlayer: { id: string; full_name: string } | null = null;

    if (playerId) {
      const { data: existingPlayer } = await supabase
        .from('players')
        .select('id')
        .eq('profile_id', guestProfileId)
        .maybeSingle();
      if (existingPlayer) {
        return json({ error: 'That account is already linked to a player profile.' }, 409);
      }

      const { data: targetPlayer, error: targetErr } = await supabase
        .from('players')
        .select('id, full_name, profile_id')
        .eq('id', playerId)
        .maybeSingle();

      if (targetErr) {
        console.error(`[promote-guest] player lookup failed for ${playerId}: ${targetErr.message}`);
        return json({ error: 'Could not load that player profile. Please try again.' }, 500);
      }
      if (!targetPlayer) return json({ error: 'Player not found.' }, 404);
      if (targetPlayer.profile_id) return json({ error: 'That player has already been claimed.' }, 409);

      const { data: claimed, error: claimErr } = await supabase
        .from('players')
        .update({ profile_id: guestProfileId })
        .eq('id', playerId)
        .is('profile_id', null)
        .select('id, full_name')
        .maybeSingle();

      if (claimErr) {
        console.error(`[promote-guest] claim write failed for ${playerId}: ${claimErr.message}`);
        return json({ error: 'Could not link that player profile. Please try again.' }, 500);
      }
      if (!claimed) {
        return json({ error: 'That player was just claimed by someone else. Reload and try again.' }, 409);
      }
      linkedPlayer = claimed;
    }

    const profilePatch: { role: 'player'; display_name?: string } = { role: 'player' };
    if (linkedPlayer) {
      profilePatch.display_name = linkedPlayer.full_name;
    }

    const { data: promoted, error: promoteErr } = await supabase
      .from('profiles')
      .update(profilePatch)
      .eq('id', guestProfileId)
      .eq('role', 'guest')
      .select('id')
      .maybeSingle();

    if (promoteErr || !promoted) {
      console.error(`[promote-guest] profile update failed for ${guestProfileId}: ${promoteErr?.message ?? 'no row updated'}`);
      if (linkedPlayer) {
        await supabase
          .from('players')
          .update({ profile_id: null })
          .eq('id', linkedPlayer.id)
          .eq('profile_id', guestProfileId);
      }
      return json({ error: 'Could not promote that guest account. Please try again.' }, 500);
    }

    // Record the roster email if we linked a player (non-fatal if already present or conflicted).
    const normalizedEmail = (guestProfile.email ?? '').trim().toLowerCase();
    if (linkedPlayer && normalizedEmail) {
      const { error: rosterError } = await supabase
        .from('player_roster_emails')
        .upsert(
          { player_id: linkedPlayer.id, email: normalizedEmail, added_by: user.id },
          { onConflict: 'player_id' },
        );
      if (rosterError) {
        console.error(`[promote-guest] roster email upsert failed for ${linkedPlayer.id}: ${rosterError.message}`);
      }
    }

    // Never fail promotion over the audit trail.
    const { error: auditError } = await supabase.from('audit_events').insert({
      actor_profile_id: user.id,
      action: 'admin_promoted_guest',
      target_type: 'profile',
      target_id: guestProfileId,
      detail: {
        guest_email: normalizedEmail || null,
        guest_username: guestProfile.username ?? null,
        linked_player_id: linkedPlayer?.id ?? null,
        linked_player_name: linkedPlayer?.full_name ?? null,
      },
    });
    if (auditError) {
      console.error(`[promote-guest] audit insert failed for ${guestProfileId}: ${auditError.message}`);
    }

    if (linkedPlayer) {
      const { error: feedError } = await supabase.from('activity_feed').insert({
        event_type: 'player_claimed',
        headline: `${linkedPlayer.full_name} joined as a League Member.`,
        detail: 'Promoted from a Guest account by a league admin.',
        actor_player_id: linkedPlayer.id,
      });
      if (feedError) {
        console.error(`[promote-guest] activity insert failed for ${linkedPlayer.id}: ${feedError.message}`);
      }
    }

    return json({
      success: true,
      promoted_profile_id: guestProfileId,
      linked_player_id: linkedPlayer?.id ?? null,
      message: linkedPlayer
        ? `Promoted ${guestProfile.username ? `@${guestProfile.username}` : normalizedEmail} and linked to ${linkedPlayer.full_name}.`
        : `Promoted ${guestProfile.username ? `@${guestProfile.username}` : normalizedEmail} to League Member. They can now claim their roster spot.`,
    });
  } catch (e) {
    console.error(`[promote-guest] unhandled: ${e instanceof Error ? e.message : String(e)}`);
    return json({ error: 'Something went wrong on our end. Please try again.' }, 500);
  }
});
