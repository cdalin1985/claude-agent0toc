import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const OBLIGATION_DAYS = 30;
const REQUIRED_TOP5_MATCHES = 2;

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');

    // Must be called by an admin.
    const { data: { user } } = await supabase.auth.getUser(req.headers.get('Authorization')?.replace('Bearer ', ''));
    if (!user) return json({ error: 'Unauthorized' }, 401);

    const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
    if (!profile || !['admin', 'super_admin'].includes(profile.role)) {
      return json({ error: 'Admin access required.' }, 403);
    }

    const { enforce } = await req.json().catch(() => ({ enforce: false }));

    if (enforce === true && profile.role !== 'super_admin') {
      return json({ error: 'Only a super admin can enforce the Rank #1 obligation.' }, 403);
    }

    const { data: settings } = await supabase
      .from('league_settings')
      .select('rank1_enforcement_paused')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const enforcementPaused = settings?.rank1_enforcement_paused === true;

    const { data: rank1 } = await supabase
      .from('rankings')
      .select('player_id, rank1_since, players(full_name)')
      .eq('position', 1)
      .single();

    if (!rank1) return json({ error: 'No #1 player found.' }, 404);

    const playerName = rank1.players?.full_name ?? 'Rank #1 player';

    if (enforcementPaused) {
      if (enforce) {
        return json({ error: 'Rank #1 enforcement is currently paused. Turn automatic enforcement back on first.' }, 409);
      }
      const rank1Since = rank1.rank1_since ? new Date(rank1.rank1_since) : new Date();
      const daysElapsed = Math.floor((Date.now() - rank1Since.getTime()) / (1000 * 3600 * 24));
      const { data: pausedCount, error: pausedCountErr } = rank1.rank1_since
        ? await supabase.rpc('count_rank1_top5_matches', {
            p_rank1_player_id: rank1.player_id,
            p_since: rank1.rank1_since,
          })
        : { data: 0, error: null };
      if (pausedCountErr) return json({ error: 'Could not check Rank #1 match count.' }, 500);
      return json({
        penalized: false,
        paused: true,
        player: playerName,
        top5_matches: Number(pausedCount ?? 0),
        required_top5_matches: REQUIRED_TOP5_MATCHES,
        days_elapsed: daysElapsed,
        days_remaining: Math.max(0, OBLIGATION_DAYS - daysElapsed),
        target_rank: 10,
        compliant: true,
        message: 'Rank #1 enforcement is currently paused. Nobody will be moved off #1 while paused.',
      });
    }

    if (!rank1.rank1_since) {
      if (enforce) {
        const { error } = await supabase
          .from('rankings')
          .update({ rank1_since: new Date().toISOString() })
          .eq('player_id', rank1.player_id);
        if (error) return json({ error: 'Could not initialize Rank #1 clock.' }, 500);
      }

      return json({
        penalized: false,
        player: playerName,
        top5_matches: 0,
        required_top5_matches: REQUIRED_TOP5_MATCHES,
        days_elapsed: 0,
        days_remaining: OBLIGATION_DAYS,
        compliant: true,
        message: enforce
          ? 'rank1_since was missing, so it was initialized instead of penalizing the #1 player.'
          : 'rank1_since is missing. Use Enforce Now to initialize it safely, or wait for the scheduled automation.',
      });
    }

    const rank1Since = new Date(rank1.rank1_since);
    const now = new Date();
    const daysElapsed = Math.floor((now.getTime() - rank1Since.getTime()) / (1000 * 3600 * 24));
    const daysRemaining = Math.max(0, OBLIGATION_DAYS - daysElapsed);

    const { data: top5Count, error: countError } = await supabase.rpc('count_rank1_top5_matches', {
      p_rank1_player_id: rank1.player_id,
      p_since: rank1.rank1_since,
    });
    if (countError) return json({ error: 'Could not check Rank #1 match count.' }, 500);
    const matchCount = Number(top5Count ?? 0);

    const compliant = matchCount >= REQUIRED_TOP5_MATCHES;
    const overdue = daysElapsed >= OBLIGATION_DAYS;

    if (enforce && overdue && !compliant) {
      const { data: targetRank, error } = await supabase.rpc('apply_rank1_penalty', { p_player_id: rank1.player_id });
      if (error) return json({ error: 'Could not apply Rank #1 penalty.' }, 500);

      if (targetRank) {
        const [auditRes, notifyRes, activityRes] = await Promise.all([
          supabase.from('audit_events').insert({
            actor_profile_id: user.id,
            action: 'rank1_manual_demoted',
            target_type: 'player',
            target_id: rank1.player_id,
            detail: {
              from_position: 1,
              to_position: targetRank,
              top5_matches: matchCount,
              days_elapsed: daysElapsed,
              reason: 'Rank #1 did not complete 2 top-5 matches within 30 days (manual enforcement)',
            },
          }),
          supabase.from('notifications').insert({
            player_id: rank1.player_id,
            type: 'rank1_penalty',
            title: '📉 Rank 1 obligation not met',
            body: `You did not play a top-5 opponent twice in your 30-day window. You have been moved to #${targetRank}.`,
            reference_type: 'ranking',
          }),
          supabase.from('activity_feed').insert({
            event_type: 'rank1_penalty',
            headline: `${playerName} was moved to #${targetRank} for failing the #1 top-5 obligation.`,
            detail: 'Rank #1 obligation enforced manually by super admin.',
            actor_player_id: rank1.player_id,
          }),
        ]);
        if (auditRes.error) console.error(`[rank1-compliance] audit insert failed: ${auditRes.error.message}`);
        if (notifyRes.error) console.error(`[rank1-compliance] notification insert failed: ${notifyRes.error.message}`);
        if (activityRes.error) console.error(`[rank1-compliance] activity_feed insert failed: ${activityRes.error.message}`);
      }

      return json({
        penalized: Boolean(targetRank),
        player: playerName,
        top5_matches: matchCount,
        required_top5_matches: REQUIRED_TOP5_MATCHES,
        days_elapsed: daysElapsed,
        days_remaining: daysRemaining,
        target_rank: targetRank,
        compliant: false,
        message: targetRank
          ? `${playerName} was moved from #1 to #${targetRank} for missing the #1 top-5 obligation.`
          : 'No penalty was applied. The player may no longer be ranked #1 or there may not be enough ranked players.',
      });
    }

    return json({
      penalized: false,
      player: playerName,
      top5_matches: matchCount,
      required_top5_matches: REQUIRED_TOP5_MATCHES,
      days_elapsed: daysElapsed,
      days_remaining: daysRemaining,
      target_rank: 10,
      compliant,
      message: compliant
        ? 'The #1 player has met the top-5 match obligation.'
        : overdue
          ? 'The #1 player is overdue and below the top-5 match requirement. Cron or Enforce Now can apply the penalty.'
          : 'The #1 player is still inside the 30-day obligation window.',
    });
  } catch (e) {
    // Postgres errors carry constraint, column and table names. Log the real
    // one for us; return something a player can act on.
    console.error(`[rank1-compliance] unhandled: ${e instanceof Error ? e.message : String(e)}`);
    return json({ error: 'Something went wrong on our end. Please try again.' }, 500);
  }
});
