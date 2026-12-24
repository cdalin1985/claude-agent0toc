/* eslint-disable @typescript-eslint/no-explicit-any */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { sendPush } from '../_shared/sendPush.ts';
import { formatLeagueDateTime } from '../_shared/leagueTime.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function canChallenge(
  myPos: number,
  theirPos: number,
  isFirstChallenge: boolean,
  challengeRange: number,
  firstChallengeRange: number,
): string | null {
  if (myPos === theirPos) return 'You cannot challenge yourself.';
  if (myPos === 1) return null;

  if (myPos <= 10) {
    if (Math.abs(myPos - theirPos) > challengeRange) {
      return `Top-10 players can only challenge within ${challengeRange} spots up or down.`;
    }
    return null;
  }

  if (isFirstChallenge) {
    if (theirPos >= myPos) return 'Your first challenge must be against someone ranked above you.';
    if ((myPos - theirPos) > firstChallengeRange) {
      return `Your first challenge can only be up to ${firstChallengeRange} spots above you.`;
    }
    return null;
  }

  if (theirPos >= myPos) return 'You can only challenge players ranked above you.';
  if ((myPos - theirPos) > challengeRange) {
    return `You can only challenge players up to ${challengeRange} spots above you.`;
  }
  return null;
}

/**
 * Cooldown types that stop a player challenging UP.
 *
 * Not every row in the table does. 'post_decline' is in the CHECK constraint,
 * has never been written, and is deliberately left out rather than swept in by
 * a broader query -- if it is ever revived, whoever revives it should have to
 * decide what it blocks.
 *
 * README, in three places: post_match ("wait 24 hours before challenging up
 * again"), post_wash ("challenging player will sit for 24 hrs"), post_return
 * ("must either defend or wait 7 days before challenging up"). All three are
 * scoped to challenging up, and none of them stops a player defending.
 */
const BLOCKING_COOLDOWNS = ['post_match', 'post_wash', 'post_return'] as const;

/** Player-facing reason, so the 409 says which rule they are sitting out. */
const COOLDOWN_REASON: Record<string, string> = {
  post_match: 'You are in a post-match cooldown',
  post_wash: 'Your last challenge ended in a wash, so you are sitting out',
  post_return: 'You have just returned from inactive, so you are sitting out',
};

/**
 * Whether a challenge consumes one of the challenger's weekly slots.
 *
 * README: "If you can't agree on a time: The challenge is a wash. No penalties
 * for either player." Losing a weekly challenge to a wash is a penalty, so a
 * wash — and a match ruled overdue, which is the same outcome reached by the
 * clock rather than by agreement — does not count. Neither does a challenge that
 * expired unanswered: the challenger did nothing wrong and got no match.
 *
 * A challenge the challenger withdrew before it was accepted DOES count.
 * Otherwise the limit is unenforceable — you could create and withdraw all day.
 */
function countsAgainstWeeklyLimit(row: { status: string; cancel_reason: string | null }): boolean {
  if (row.status === 'expired') return false;
  if (row.status === 'cancelled' && (row.cancel_reason === 'wash' || row.cancel_reason === 'overdue')) return false;
  return true;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
    const authHeader = req.headers.get('Authorization');
    const { data: { user }, error: authErr } = await supabase.auth.getUser(authHeader?.replace('Bearer ', ''));
    if (authErr || !user) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: corsHeaders });

    const { challenged_player_id, discipline, race_length } = await req.json();

    const { data: settings } = await supabase
      .from('league_settings')
      .select('min_race, max_race, challenge_range, first_challenge_range, challenge_expiry_days, challenge_weekly_limit')
      .single();

    const minRace = settings?.min_race ?? 5;
    const maxRace = settings?.max_race;
    const challengeRange = settings?.challenge_range ?? 5;
    const firstChallengeRange = settings?.first_challenge_range ?? 10;
    // 2, not 7. The rulebook gives 48 hours to answer; if settings cannot be
    // read, falling back to a week silently grants six extra days.
    const challengeExpiryDays = settings?.challenge_expiry_days ?? 2;
    const weeklyLimit = settings?.challenge_weekly_limit ?? 2;

    const validDisciplines = ['8 Ball', '9 Ball', '10 Ball'];
    if (!validDisciplines.includes(discipline)) return new Response(JSON.stringify({ error: 'Invalid discipline.' }), { status: 400, headers: corsHeaders });
    if (!Number.isInteger(race_length) || race_length < minRace) return new Response(JSON.stringify({ error: `Race length must be at least ${minRace}.` }), { status: 400, headers: corsHeaders });
    if (Number.isInteger(maxRace) && race_length > maxRace) return new Response(JSON.stringify({ error: `Race length cannot exceed ${maxRace}.` }), { status: 400, headers: corsHeaders });

    const { data: challenger } = await supabase.from('players').select('id, is_active, lock_in_right').eq('profile_id', user.id).single();
    if (!challenger) return new Response(JSON.stringify({ error: 'You must claim a player profile first.' }), { status: 400, headers: corsHeaders });
    if (!challenger.is_active) return new Response(JSON.stringify({ error: 'Your account is inactive.' }), { status: 409, headers: corsHeaders });
    if (challenger.id === challenged_player_id) return new Response(JSON.stringify({ error: 'You cannot challenge yourself.' }), { status: 400, headers: corsHeaders });

    const { data: challenged } = await supabase.from('players').select('id, is_active').eq('id', challenged_player_id).single();
    if (!challenged) return new Response(JSON.stringify({ error: 'That player does not exist.' }), { status: 404, headers: corsHeaders });
    if (!challenged.is_active) return new Response(JSON.stringify({ error: 'That player is currently inactive and cannot be challenged.' }), { status: 409, headers: corsHeaders });

    const [challengerRankRes, challengedRankRes] = await Promise.all([
      supabase.from('rankings').select('position').eq('player_id', challenger.id).single(),
      supabase.from('rankings').select('position').eq('player_id', challenged_player_id).single(),
    ]);
    if (!challengerRankRes.data || !challengedRankRes.data) return new Response(JSON.stringify({ error: 'Could not retrieve rankings.' }), { status: 500, headers: corsHeaders });

    const myPos = challengerRankRes.data.position;
    const theirPos = challengedRankRes.data.position;

    await supabase.rpc('expire_stale_challenges');

    const { count: priorChallenges } = await supabase.from('challenges').select('id', { count: 'exact', head: true }).eq('challenger_id', challenger.id);
    const isFirstChallenge = (priorChallenges ?? 0) === 0;

    const eligibilityError = canChallenge(myPos, theirPos, isFirstChallenge, challengeRange, firstChallengeRange);
    if (eligibilityError) return new Response(JSON.stringify({ error: eligibilityError }), { status: 400, headers: corsHeaders });

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
    const { data: recentChallenges, error: weeklyError } = await supabase
      .from('challenges')
      .select('status, cancel_reason')
      .eq('challenger_id', challenger.id)
      .gte('created_at', sevenDaysAgo);
    if (weeklyError) {
      console.error(`[create-challenge] weekly limit check failed for player ${challenger.id}: ${weeklyError.message}`);
      return new Response(JSON.stringify({ error: 'Could not check your weekly challenge count. Please try again.' }), { status: 500, headers: corsHeaders });
    }
    const weeklyCount = (recentChallenges ?? []).filter(countsAgainstWeeklyLimit).length;
    if (weeklyCount >= weeklyLimit) return new Response(JSON.stringify({ error: `You have reached the weekly challenge limit (${weeklyLimit} per 7 days).` }), { status: 409, headers: corsHeaders });

    const activeStatuses = ['pending', 'accepted', 'scheduled', 'in_progress'];
    const [existingOutRes, existingMyInRes, existingInRes] = await Promise.all([
      supabase.from('challenges').select('id').eq('challenger_id', challenger.id).in('status', activeStatuses).limit(1),
      supabase.from('challenges').select('id').eq('challenged_id', challenger.id).in('status', activeStatuses).limit(1),
      supabase.from('challenges').select('id').eq('challenged_id', challenged_player_id).in('status', activeStatuses).limit(1),
    ]);
    if (existingOutRes.error || existingMyInRes.error || existingInRes.error) {
      throw existingOutRes.error ?? existingMyInRes.error ?? existingInRes.error;
    }
    if ((existingOutRes.data ?? []).length > 0) return new Response(JSON.stringify({ error: 'You already have an active outgoing challenge.' }), { status: 409, headers: corsHeaders });
    if ((existingMyInRes.data ?? []).length > 0) return new Response(JSON.stringify({ error: 'You have an active incoming challenge that you must resolve before issuing a new challenge.' }), { status: 409, headers: corsHeaders });
    if ((existingInRes.data ?? []).length > 0) return new Response(JSON.stringify({ error: 'That player already has an active challenge they must resolve first.' }), { status: 409, headers: corsHeaders });

    // "you must include a challenge with your results to lock in a challenge if
    // you do not you are open to challenges from behind until you do so."
    //
    // A defender who locked one in is shielded FROM BELOW (myPos > theirPos)
    // while it is live. Top-10 / #1 players challenging down are not blocked.
    if (myPos > theirPos) {
      const { data: theirLockIn } = await supabase
        .from('challenges')
        .select('id')
        .eq('challenger_id', challenged_player_id)
        .eq('locked_in', true)
        .in('status', activeStatuses)
        .limit(1);
      if ((theirLockIn ?? []).length > 0) {
        return new Response(JSON.stringify({
          error: 'That player defended their spot and locked in a challenge. They cannot be challenged from behind until it is settled.',
        }), { status: 409, headers: corsHeaders });
      }
    }

    const now = new Date().toISOString();
    // Ordered limit rather than maybeSingle: a player can hold two overlapping
    // post_match cooldowns (lose a match, then decline a challenge inside the
    // window), and maybeSingle errors on more than one row. The latest expiry is
    // the one that actually gates them.
    const { data: activeCooldowns, error: cooldownError } = await supabase
      .from('cooldowns')
      .select('expires_at, type')
      .eq('player_id', challenger.id)
      .in('type', BLOCKING_COOLDOWNS)
      .gt('expires_at', now)
      .order('expires_at', { ascending: false })
      .limit(1);
    const myCooldown = activeCooldowns?.[0];
    if (cooldownError) {
      console.error(`[create-challenge] cooldown check failed for player ${challenger.id}: ${cooldownError.message}`);
      return new Response(JSON.stringify({ error: 'Could not check your cooldown status. Please try again.' }), { status: 500, headers: corsHeaders });
    }
    // README scopes the post-match cooldown to challenging UP — "wait 24 hours
    // before challenging up again" — and separately grants top-10 players the
    // right to challenge down 5 spots. Blocking a downward challenge would take
    // away a challenge the rulebook gives you.
    if (myCooldown && theirPos < myPos) {
      const reason = COOLDOWN_REASON[myCooldown.type] ?? 'You are in a cooldown';
      return new Response(JSON.stringify({
        error: `${reason} and cannot challenge up until ${formatLeagueDateTime(myCooldown.expires_at)}. You can still challenge down, and you can still defend.`,
      }), { status: 409, headers: corsHeaders });
    }

    const expiresAt = new Date(Date.now() + challengeExpiryDays * 24 * 3600 * 1000).toISOString();
    // Spending the right earned by defending. The spend_lock_in_right_trigger
    // AFTER INSERT clears players.lock_in_right atomically when this insert
    // commits, so a refused insert never burns the right and a successful
    // insert can never leave lock_in_right stuck true.
    const lockedIn = challenger.lock_in_right === true;

    const { data: challenge, error: insertErr } = await supabase.from('challenges').insert({ challenger_id: challenger.id, challenged_id: challenged_player_id, discipline, race_length, status: 'pending', expires_at: expiresAt, locked_in: lockedIn }).select().single();
    if (insertErr) {
      if (insertErr.code === '23505') {
        const theirs = insertErr.message?.includes('idx_challenges_one_active_per_challenged');
        return new Response(JSON.stringify({
          error: theirs
            ? 'That player already has an active challenge they must resolve first.'
            : 'You already have an active outgoing challenge.',
        }), { status: 409, headers: corsHeaders });
      }
      if (insertErr.code === '23514' && /active incoming challenge/i.test(insertErr.message ?? '')) {
        return new Response(JSON.stringify({
          error: 'You have an active incoming challenge that you must resolve before issuing a new challenge.',
        }), { status: 409, headers: corsHeaders });
      }
      // The lock-in shield, raised by reject_challenge_against_locked_in. Only
      // reachable when the read above lost a race with the other player's
      // insert; the message still has to name the rule rather than read as a
      // server fault.
      if (insertErr.code === '23514' && /locked in a challenge/i.test(insertErr.message ?? '')) {
        return new Response(JSON.stringify({
          error: 'That player defended their spot and locked in a challenge. They cannot be challenged from behind until it is settled.',
        }), { status: 409, headers: corsHeaders });
      }
      throw insertErr;
    }

    const [{ data: challengerStats }, { data: challengedStats }] = await Promise.all([
      supabase.from('player_season_stats').select('challenges_issued').eq('player_id', challenger.id).single(),
      supabase.from('player_season_stats').select('challenges_received').eq('player_id', challenged_player_id).single(),
    ]);
    await Promise.all([
      challengerStats ? supabase.from('player_season_stats').update({ challenges_issued: challengerStats.challenges_issued + 1 }).eq('player_id', challenger.id) : Promise.resolve(),
      challengedStats ? supabase.from('player_season_stats').update({ challenges_received: challengedStats.challenges_received + 1 }).eq('player_id', challenged_player_id) : Promise.resolve(),
    ]);

    await Promise.all([
      supabase.from('player_discipline_stats').upsert({ player_id: challenger.id, discipline }, { onConflict: 'player_id,discipline', ignoreDuplicates: true }),
      supabase.from('player_discipline_stats').upsert({ player_id: challenged_player_id, discipline }, { onConflict: 'player_id,discipline', ignoreDuplicates: true }),
    ]);

    const [dStatsC, dStatsD] = await Promise.all([
      supabase.from('player_discipline_stats').select('challenges_issued').eq('player_id', challenger.id).eq('discipline', discipline).single(),
      supabase.from('player_discipline_stats').select('challenges_received').eq('player_id', challenged_player_id).eq('discipline', discipline).single(),
    ]);
    await Promise.all([
      dStatsC.data ? supabase.from('player_discipline_stats').update({ challenges_issued: dStatsC.data.challenges_issued + 1 }).eq('player_id', challenger.id).eq('discipline', discipline) : Promise.resolve(),
      dStatsD.data ? supabase.from('player_discipline_stats').update({ challenges_received: dStatsD.data.challenges_received + 1 }).eq('player_id', challenged_player_id).eq('discipline', discipline) : Promise.resolve(),
    ]);

    const [{ data: challengerPlayer }, { data: challengedPlayer }] = await Promise.all([
      supabase.from('players').select('full_name').eq('id', challenger.id).single(),
      supabase.from('players').select('full_name').eq('id', challenged_player_id).single(),
    ]);
    await supabase.from('notifications').insert({
      player_id: challenged_player_id,
      type: 'challenge_received',
      title: `${challengerPlayer?.full_name} challenged you!`,
      body: `${discipline} - Race to ${race_length}. You have ${challengeExpiryDays} days to respond.`,
      reference_id: challenge.id,
      reference_type: 'challenge',
    });
    await sendPush(supabase, challenged_player_id, `${challengerPlayer?.full_name} challenged you!`, `${discipline} - Race to ${race_length}. Tap to respond.`, '/challenges', 'challenge_received');

    await supabase.from('activity_feed').insert({
      event_type: 'challenge_issued',
      headline: `${challengerPlayer?.full_name} challenged ${challengedPlayer?.full_name} to ${discipline}!`,
      detail: `Race to ${race_length} · #${myPos} → #${theirPos} · responds within ${challengeExpiryDays} days`,
      actor_player_id: challenger.id,
    });

    return new Response(JSON.stringify({ challenge_id: challenge.id }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (e) {
    // Postgres errors carry constraint, column and table names. Log the real
    // one for us; return something a player can act on.
    console.error(`[create-challenge] unhandled: ${e instanceof Error ? e.message : String(e)}`);
    return new Response(JSON.stringify({ error: 'Something went wrong on our end. Please try again.' }), { status: 500, headers: corsHeaders });
  }
});

