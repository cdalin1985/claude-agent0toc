import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { TrendingUp, AlertTriangle, DollarSign, X, Target, ChevronDown } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { useRankings } from '../hooks/useRankings';
import { useLeagueSettings } from '../hooks/useLeagueSettings';
import { BACKSTOP_POLL_MS } from '../lib/polling';
import { supabase } from '../lib/supabase';
import { PoolBall } from '../components/PoolBall';
import { GlassCard } from '../components/GlassCard';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Skeleton } from '../components/Skeleton';
import { QueryError } from '../components/QueryError';
import { InlineQueryError } from '../components/InlineQueryError';
import { OnboardingTour } from '../components/OnboardingTour';
import { PlayerStatusStrip } from '../components/PlayerStatusStrip';
import type { ActivityFeedItem, Match, Notification, Challenge } from '../types/database';
import { formatDistanceToNow } from '../utils/time';

export default function HomePage() {
  const navigate   = useNavigate();
  const { session, player, profile } = useAuthStore();
  const isGuest = profile?.role === 'guest';
  const isPublicOrGuest = !player && (!session || isGuest);
  const { data: rankingsData, isError: rankingsError, refetch: refetchRankings, isRefetching: rankingsRefetching } = useRankings();
  const rankings = rankingsData ?? [];
  const [welcomeDismissed, setWelcomeDismissed] = useState(
    () => localStorage.getItem('toc-welcome-dismissed') === '1'
  );
  const showWelcome = localStorage.getItem('toc-new-user') === '1' && !welcomeDismissed;

  const dismissWelcome = () => {
    localStorage.removeItem('toc-new-user');
    localStorage.setItem('toc-welcome-dismissed', '1');
    setWelcomeDismissed(true);
  };

  const myRanking = rankings.find((r) => r.player.id === player?.id);

  // Recent league matches preview for public visitors and read-only guests
  const { data: publicMatches = [] } = useQuery<Match[]>({
    queryKey: ['matches', 'public-preview'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('matches')
        .select('*')
        .order('scheduled_at', { ascending: false })
        .limit(5);
      if (error) throw error;
      return data ?? [];
    },
    enabled: isPublicOrGuest,
  });

  // Pending incoming challenges
  const { data: pendingChallenges = [], isError: pendingError, isLoading: pendingLoading, refetch: refetchPending } = useQuery<Challenge[]>({
    queryKey: ['home-pending-challenges', player?.id],
    queryFn: async () => {
      if (!player) return [];
      // Throws rather than returning []. A swallowed error here renders as "no
      // challenges waiting", and the rulebook gives the challenged player 48
      // hours to answer -- so the one thing this card must never do is show an
      // empty state it cannot vouch for.
      const { data, error } = await supabase
        .from('challenges')
        .select('*')
        .eq('challenged_id', player.id)
        .eq('status', 'pending');
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!player,
    // Realtime invalidates ['home-pending-challenges'] on any challenges write.
    refetchInterval: BACKSTOP_POLL_MS,
  });

  // Active matches needing action
  const { data: actionMatches = [], isError: actionError, isLoading: actionLoading, refetch: refetchAction } = useQuery<Match[]>({
    queryKey: ['home-action-matches', player?.id],
    queryFn: async () => {
      if (!player) return [];
      const { data, error } = await supabase
        .from('matches')
        .select('*')
        .or(`player1_id.eq.${player.id},player2_id.eq.${player.id}`)
        .in('status', ['in_progress', 'submitted', 'scheduled']);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!player,
    // Realtime invalidates ['home-action-matches'] on any matches write.
    refetchInterval: BACKSTOP_POLL_MS,
  });

  const { data: notifications = [], isError: notificationsError, refetch: refetchNotifications } = useQuery<Notification[]>({
    queryKey: ['notifications', 'preview', player?.id],
    queryFn: async () => {
      if (!player) return [];
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('player_id', player.id)
        .eq('is_read', false)
        .order('created_at', { ascending: false })
        .limit(3);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!player,
  });

  const { data: feed = [], isError: feedError, refetch: refetchFeed } = useQuery<ActivityFeedItem[]>({
    queryKey: ['activity-feed', 'preview'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_feed')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(6);
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: busyPlayerIds = [], isError: busyError, refetch: refetchBusy } = useQuery<string[]>({
    queryKey: ['active-challenge-player-ids'],
    queryFn: async () => {
      // Throwing matters more here than it looks. This list is what removes
      // already-committed players from the suggestions below, so an error
      // swallowed into [] does not show less -- it shows MORE, and every one of
      // the extras is someone the edge function will refuse to challenge.
      const { data, error } = await supabase
        .from('challenges')
        .select('challenger_id, challenged_id')
        .in('status', ['pending', 'accepted', 'scheduled', 'in_progress']);
      if (error) throw error;
      const ids = new Set<string>();
      for (const c of data ?? []) {
        ids.add(c.challenger_id);
        ids.add(c.challenged_id);
      }
      return [...ids];
    },
    enabled: !!player,
  });

  // #1 compliance
  const isRank1 = myRanking?.ranking.position === 1;
  // Paused in Admin: the penalty will not fire, so don't count down to it.
  const { data: leagueSettings } = useLeagueSettings();
  const rank1Paused = leagueSettings?.rank1_enforcement_paused ?? false;
  const { data: rank1Compliance } = useQuery({
    queryKey: ['rank1-compliance', player?.id, rank1Paused],
    queryFn: async () => {
      if (!player || !isRank1 || rank1Paused) return null;
      // Every read in here throws, and this is the block where it matters most.
      //
      // The rule is "#1 must play a top-5 player twice per 30 days or be moved
      // to #10". Each of these three reads used to discard its error, and every
      // one of them fails the same way: top5 empty -> matchCount 0 -> the card
      // tells the #1 player they have played nobody and are about to be
      // demoted. A dropped read is not evidence of a rule breach, and this is
      // the one screen in the app where saying so confidently has a penalty
      // attached to it. Better to show nothing than to accuse someone.
      const { data: rankRow, error: rankErr } = await supabase
        .from('rankings')
        .select('rank1_since')
        .eq('player_id', player.id)
        .single();
      if (rankErr) throw rankErr;
      if (!rankRow?.rank1_since) return null;
      const rank1Since = new Date(rankRow.rank1_since);
      const daysSince  = (Date.now() - rank1Since.getTime()) / (1000 * 3600 * 24);
      const { data: top5, error: top5Err } = await supabase
        .from('rankings')
        .select('player_id')
        .gte('position', 2)
        .lte('position', 5);
      if (top5Err) throw top5Err;
      const top5Ids = (top5 ?? []).map((r: { player_id: string }) => r.player_id);
      let matchCount = 0;
      if (top5Ids.length > 0) {
        const { count, error: countErr } = await supabase
          .from('matches')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'confirmed')
          .gte('completed_at', rankRow.rank1_since)
          .or(
            `and(player1_id.eq.${player.id},player2_id.in.(${top5Ids.join(',')})),` +
            `and(player2_id.eq.${player.id},player1_id.in.(${top5Ids.join(',')}))`
          );
        if (countErr) throw countErr;
        matchCount = count ?? 0;
      }
      return {
        daysElapsed: Math.floor(daysSince),
        daysRemaining: Math.max(0, Math.floor(30 - daysSince)),
        matchCount,
        compliant: matchCount >= 2,
      };
    },
    enabled: !!player && isRank1,
    // Only the #1 player runs this, and only a confirmed match can change the
    // answer -- which realtime now invalidates ['rank1-compliance'] for.
    refetchInterval: BACKSTOP_POLL_MS,
  });

  const myStats = myRanking?.stats;

  const myPos = myRanking?.ranking.position ?? 99;
  const isFirstChallenge = (myRanking?.stats?.challenges_issued ?? 0) === 0;
  const busySet = new Set(busyPlayerIds);
  // myRanking resolves for an inactive member too, now that the ladder carries
  // them — so check both ends. create-challenge refuses an inactive challenger
  // ("Your account is inactive"), and suggesting an opponent it would reject is
  // worse than suggesting nobody.
  const suggestedOpponent = myRanking?.player.is_active && player
    ? rankings
        .filter((r) => {
          if (!r.player.is_active) return false;
          if (r.player.id === player.id) return false;
          if (busySet.has(r.player.id)) return false;
          const theirPos = r.ranking.position;
          if (myPos === theirPos) return false;
          if (myPos === 1) return true;
          if (myPos <= 10) return Math.abs(myPos - theirPos) <= 5;
          if (isFirstChallenge) return theirPos < myPos && (myPos - theirPos) <= 10;
          return theirPos < myPos && (myPos - theirPos) <= 5;
        })
        .sort((a, b) => a.ranking.position - b.ranking.position)[0]
    : undefined;

  // Without rankings there is nothing to show — surface the failure instead
  // of leaving the user staring at skeletons forever.
  if (rankingsError && rankingsData === undefined) {
    return (
      <div className="min-h-screen px-4 pt-8">
        <QueryError onRetry={() => refetchRankings()} retrying={rankingsRefetching} />
      </div>
    );
  }

  // Public visitors and signed-in guests browse the league read-only here.
  if (isPublicOrGuest) {
    const topFive = rankings.slice(0, 5);
    const nameById = new Map(rankings.map((r) => [r.player.id, r.player.full_name]));

    return (
      <div className="min-h-screen px-4 pt-6 pb-8 space-y-5">
        <h1 className="sr-only">Home</h1>

        <GlassCard className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-[Bebas_Neue] text-3xl tracking-wide text-[#E8E2D6] leading-none">
                {isGuest
                  ? `Welcome, ${profile?.username ? `@${profile.username}` : 'Guest'}`
                  : 'Top of the Capital'}
              </div>
              <p className="text-[#9CA3AF] font-[Barlow] text-sm mt-1.5 leading-relaxed">
                {isGuest
                  ? 'Read-only guest access — browse the ladder, follow matches, and comment on Matches & Activity.'
                  : 'Helena Pool League · Browse live rankings, match results, and league activity.'}
              </p>
            </div>
            {isGuest && <Badge variant="default" className="shrink-0">Guest</Badge>}
          </div>

          {!session && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" size="sm" onClick={() => navigate('/login')}>
                Sign In / Join as Guest
              </Button>
              <Button variant="ghost" size="sm" onClick={() => navigate('/rules')}>
                League Rules
              </Button>
            </div>
          )}
        </GlassCard>

        {/* Top 5 ladder snapshot */}
        <GlassCard className="p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-[Bebas_Neue] text-2xl tracking-wide text-[#E8E2D6]">
              Top of the List
            </h2>
            <button
              type="button"
              onClick={() => navigate('/rankings')}
              className="text-[#EF4444] text-xs font-[Barlow] font-semibold py-1.5 -my-1.5"
            >
              View full list →
            </button>
          </div>
          {rankingsData === undefined ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}
            </div>
          ) : (
            <div className="space-y-1.5">
              {topFive.map((rp) => (
                <button
                  key={rp.player.id}
                  type="button"
                  onClick={() => navigate(`/player/${rp.player.id}`)}
                  className="w-full flex items-center gap-3 p-2.5 rounded-xl bg-[#1A1A1A]/70 border border-white/5 hover:border-white/15 transition-colors text-left"
                >
                  <PoolBall position={rp.ranking.position} size={34} />
                  <div className="flex-1 min-w-0">
                    <div className="font-[Barlow] font-semibold text-sm text-[#E8E2D6] truncate">
                      {rp.player.full_name}
                    </div>
                    {rp.stats && (
                      <div className="text-xs font-[Azeret_Mono] text-[#9CA3AF]">
                        {rp.stats.wins}W – {rp.stats.losses}L
                      </div>
                    )}
                  </div>
                  <span className="font-[Azeret_Mono] text-xs text-[#9CA3AF]">
                    #{rp.ranking.position}
                  </span>
                </button>
              ))}
            </div>
          )}
        </GlassCard>

        {/* Recent & live matches */}
        <GlassCard className="p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-[Bebas_Neue] text-2xl tracking-wide text-[#E8E2D6]">
              Recent Matches
            </h2>
            <button
              type="button"
              onClick={() => navigate('/matches')}
              className="text-[#EF4444] text-xs font-[Barlow] font-semibold py-1.5 -my-1.5"
            >
              View all →
            </button>
          </div>
          {publicMatches.length === 0 ? (
            <p className="text-[#9CA3AF] text-sm font-[Barlow] text-center py-4">
              No recent matches yet.
            </p>
          ) : (
            <div className="space-y-2">
              {publicMatches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => navigate(`/match/${m.id}`)}
                  className="w-full flex items-center justify-between gap-3 p-3 rounded-xl bg-[#1A1A1A]/70 border border-white/5 hover:border-white/15 transition-colors text-left"
                >
                  <div className="min-w-0">
                    <div className="font-[Barlow] font-semibold text-sm text-[#E8E2D6] truncate">
                      {nameById.get(m.player1_id) ?? 'Player 1'} vs {nameById.get(m.player2_id) ?? 'Player 2'}
                    </div>
                    <div className="text-xs font-[Barlow] text-[#9CA3AF] mt-0.5">
                      {m.discipline} · Race to {m.race_length} · {m.venue}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <Badge variant={m.status === 'confirmed' ? 'win' : 'pending'}>
                      {m.status === 'confirmed' || m.status === 'in_progress'
                        ? `${m.player1_score}–${m.player2_score}`
                        : m.status.replace('_', ' ')}
                    </Badge>
                  </div>
                </button>
              ))}
            </div>
          )}
        </GlassCard>

        {/* Recent Activity Feed */}
        <GlassCard className="p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-[Bebas_Neue] text-2xl tracking-wide text-[#E8E2D6]">
              League Journal
            </h2>
            <button
              type="button"
              onClick={() => navigate('/activity')}
              className="text-[#EF4444] text-xs font-[Barlow] font-semibold py-1.5 -my-1.5"
            >
              View all &amp; comment →
            </button>
          </div>
          {feedError ? (
            <InlineQueryError message="Couldn't load recent activity." onRetry={() => refetchFeed()} />
          ) : feed.length === 0 ? (
            <p className="text-[#9CA3AF] text-sm font-[Barlow] text-center py-4">
              No activity yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {feed.map((item) => (
                <div key={item.id} className="pb-2.5 border-b border-white/5 last:border-0 last:pb-0">
                  <div className="text-sm font-[Barlow] text-[#E8E2D6] leading-snug">
                    {item.headline}
                  </div>
                  <div className="text-xs font-[Barlow] text-[#9CA3AF] mt-0.5">
                    {formatDistanceToNow(item.created_at)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>
    );
  }

  if (!player || !myRanking) {
    return (
      <div className="min-h-screen px-4 pt-8 space-y-4">
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
    );
  }

  const winPct = myStats && myStats.matches_played > 0
    ? Math.round((myStats.wins / myStats.matches_played) * 100)
    : 0;

  // Matches needing MY action (submitted by opponent, waiting on me)
  const needsConfirm = actionMatches.filter((m) => {
    if (m.status !== 'submitted') return false;
    const isP1 = m.player1_id === player.id;
    return isP1 ? !m.player1_submitted : !m.player2_submitted;
  });

  const inProgress = actionMatches.filter((m) => m.status === 'in_progress');
  const scheduled  = actionMatches.filter((m) => m.status === 'scheduled');

  const getOpponentName = (m: Match) => {
    const oppId = m.player1_id === player.id ? m.player2_id : m.player1_id;
    return rankings.find((r) => r.player.id === oppId)?.player.full_name ?? 'Opponent';
  };

  const hasActionItems =
    pendingChallenges.length > 0 || needsConfirm.length > 0 || inProgress.length > 0 || scheduled.length > 0;

  // Rendered in one of two places (top slot or the folded section), never both.
  const suggestedCard = suggestedOpponent && (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08, duration: 0.4 }}>
      <GlassCard
        className="p-4 border border-[#C62828]/30"
        hover
        onClick={() => navigate(`/challenge/${suggestedOpponent.player.id}`)}
      >
        <div className="flex items-center gap-3">
          <Target size={20} className="text-[#EF4444] shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">
              Your best move: challenge {suggestedOpponent.player.full_name}
            </div>
            <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">
              #{suggestedOpponent.ranking.position}
              {suggestedOpponent.metrics?.fargo_rating ? ` · FR ${suggestedOpponent.metrics.fargo_rating}` : ''}
              {suggestedOpponent.player.preferred_discipline ? ` · ${suggestedOpponent.player.preferred_discipline}` : ''}
            </div>
          </div>
          <div className="text-[#EF4444] text-xs font-[Barlow] font-semibold shrink-0">Challenge →</div>
        </div>
      </GlassCard>
    </motion.div>
  );

  return (
    <div className="min-h-screen px-4 pt-8 pb-4 space-y-4">
      {/*
        The landing screen had no h1 at all -- its first heading was an h2 for
        "Alerts", most of the way down. Navigating by heading, which is how most
        screen-reader users move around a page, gave no page title to land on.

        Visually hidden rather than drawn, because the screen's identity is
        already carried by the header and the bottom nav; adding visible text
        would be a design change to fix a structural problem. Named to match the
        route title in lib/pageTitles.ts so the tab, the announcement and the
        heading all agree.
      */}
      <h1 className="sr-only">Home</h1>

      <OnboardingTour />

      {/* Welcome card for new users */}
      {showWelcome && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
          <GlassCard className="p-4 border border-[#D4AF37]/30">
            <div className="flex items-start gap-3">
              <span className="text-2xl shrink-0">🎱</span>
              <div className="flex-1">
                <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm mb-1">
                  Welcome to Top of the Capital!
                </div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow] space-y-1">
                  <p>You can challenge any player ranked within <span className="text-[#E8E2D6]">5 spots</span> above you.</p>
                  <p>Win to move up the list. Defend your rank or drop.</p>
                  <p>Head to <span className="text-[#EF4444] font-semibold">The List</span> to find your first opponent.</p>
                  <button onClick={() => navigate('/rules')} className="inline-block py-1.5 text-[#EF4444] underline underline-offset-2">
                    Read the full league rules
                  </button>
                </div>
              </div>
              <button onClick={dismissWelcome} className="text-[#9CA3AF] shrink-0 -mt-0.5">
                <X size={16} />
              </button>
            </div>
          </GlassCard>
        </motion.div>
      )}

      {/* Action banners — pending challenges */}
      {/* A partial failure, not a total one -- a total outage is caught by the
          rankings check above, which takes over the screen. What this covers is
          one of these reads failing while the rest of the page loads fine: the
          cards below are all rendered on `.length > 0`, so a swallowed error
          used to remove them entirely and the screen calmly said there was
          nothing to do. Consolidated into one line because when the signal
          drops in a bar these fail together, and four stacked notices would be
          four ways of saying the same thing. */}
      {(pendingError || actionError || notificationsError || busyError) && (
        <InlineQueryError
          message="Some of this screen didn't load, so it may be missing a challenge or a match that needs you."
          onRetry={() => {
            if (pendingError) refetchPending();
            if (actionError) refetchAction();
            if (notificationsError) refetchNotifications();
            if (busyError) refetchBusy();
          }}
        />
      )}

      {/* What needs doing next comes first: the action items below, in their
          existing priority order. hasActionItems mirrors the render
          conditions of those cards (the scheduled card only shows when there
          is something scheduled). The #1 obligation banner is status, not a
          task, so it does not count. */}
      {pendingChallenges.length > 0 && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
          <GlassCard
            className="p-4 border border-[#C62828]/40"
            hover
            onClick={() => navigate('/challenges')}
          >
            <div className="flex items-center gap-3">
              <span className="text-2xl shrink-0">⚔️</span>
              <div className="flex-1">
                <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">
                  {pendingChallenges.length === 1
                    ? 'You have been challenged!'
                    : `${pendingChallenges.length} challenges waiting for you`}
                </div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">Tap to respond</div>
              </div>
              <span className="bg-[#C62828] text-white text-xs font-bold rounded-full w-6 h-6 flex items-center justify-center font-[Azeret_Mono] shrink-0">
                {pendingChallenges.length}
              </span>
            </div>
          </GlassCard>
        </motion.div>
      )}

      {/* Action banners — confirm result */}
      {needsConfirm.map((m) => (
        <motion.div key={m.id} initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
          <GlassCard
            className="p-4 border border-[#F59E0B]/40"
            hover
            onClick={() => navigate(`/match/${m.id}`)}
          >
            <div className="flex items-center gap-3">
              <span className="text-2xl shrink-0">📋</span>
              <div className="flex-1">
                <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">
                  Confirm result vs {getOpponentName(m)}
                </div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">
                  {getOpponentName(m)} submitted — your confirmation needed
                </div>
              </div>
              <div className="text-[#F59E0B] text-xs font-[Barlow] font-semibold shrink-0">Confirm →</div>
            </div>
          </GlassCard>
        </motion.div>
      ))}

      {/* Action banners — match in progress */}
      {inProgress.map((m) => (
        <motion.div key={m.id} initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
          <GlassCard
            className="p-4 border border-[#22C55E]/30"
            hover
            onClick={() => navigate(`/match/${m.id}`)}
          >
            <div className="flex items-center gap-3">
              <span className="text-2xl shrink-0">🎱</span>
              <div className="flex-1">
                <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">
                  Match in progress vs {getOpponentName(m)}
                </div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">
                  {m.discipline} · Race to {m.race_length} · {m.venue}
                </div>
              </div>
              <div className="font-[Azeret_Mono] font-bold text-lg text-[#22C55E] shrink-0">
                {m.player1_id === player.id ? m.player1_score : m.player2_score}
                <span className="text-[#9CA3AF] mx-0.5">–</span>
                <span className="text-[#E8E2D6]">
                  {m.player1_id === player.id ? m.player2_score : m.player1_score}
                </span>
              </div>
            </div>
          </GlassCard>
        </motion.div>
      ))}

      {/* Upcoming scheduled match (first one) */}
      {scheduled.length > 0 && needsConfirm.length === 0 && inProgress.length === 0 && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
          <GlassCard
            className="p-4 border border-white/10"
            hover
            onClick={() => navigate(`/match/${scheduled[0].id}`)}
          >
            <div className="flex items-center gap-3">
              <span className="text-2xl shrink-0">📅</span>
              <div className="flex-1">
                <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">
                  Upcoming match vs {getOpponentName(scheduled[0])}
                </div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">
                  {scheduled[0].discipline} · {scheduled[0].venue}
                </div>
              </div>
              <div className="text-[#9CA3AF] text-xs font-[Barlow] shrink-0">View →</div>
            </div>
          </GlassCard>
        </motion.div>
      )}

      {/* #1 compliance banner */}
      {isRank1 && rank1Compliance && (
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
          <GlassCard className={`p-4 border ${rank1Compliance.compliant ? 'border-[#22C55E]/30' : rank1Compliance.daysRemaining <= 5 ? 'border-[#EF4444]/40' : 'border-[#F59E0B]/30'}`}>
            <div className="flex items-start gap-3">
              <AlertTriangle size={18} className={rank1Compliance.compliant ? 'text-[#22C55E]' : rank1Compliance.daysRemaining <= 5 ? 'text-[#EF4444]' : 'text-[#F59E0B]'} />
              <div className="flex-1">
                <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">
                  {rank1Compliance.compliant ? '✅ #1 Obligation Met' : `#1 Obligation — ${rank1Compliance.matchCount}/2 top-5 matches`}
                </div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">
                  {rank1Compliance.compliant
                    ? `Window resets in ${rank1Compliance.daysRemaining} days`
                    : `${rank1Compliance.daysRemaining} days left to play top-5 opponents or you drop to #10`}
                </div>
              </div>
            </div>
          </GlassCard>
        </motion.div>
      )}

      {/* Nothing waiting: offer the next move in the same slot instead. The
          "nothing waiting" empty state is held back while those reads are
          loading or failed, so it never claims something it cannot vouch for. */}
      {!hasActionItems && (
        suggestedOpponent ? suggestedCard : !pendingLoading && !actionLoading && !pendingError && !actionError && (
          <GlassCard className="p-4 text-center">
            <p className="text-[#E8E2D6] text-sm font-[Barlow] mb-3">Nothing waiting on you right now.</p>
            <Button variant="primary" onClick={() => navigate('/rankings?challenge=1')}>
              Find someone to challenge
            </Button>
          </GlassCard>
        )
      )}

      {/* Player card */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
        <GlassCard className="p-5 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-32 h-32 bg-[#C62828]/5 rounded-full blur-2xl pointer-events-none" />
          <div className="flex items-center gap-4">
            <PoolBall position={myRanking.ranking.position} size={64} />
            <div className="flex-1 min-w-0">
              <div className="font-[Bebas_Neue] text-3xl text-[#E8E2D6] leading-tight truncate">
                {profile?.display_name ?? player.full_name}
              </div>
              <div className="flex items-center gap-3 mt-1">
                <span className="font-[Azeret_Mono] font-bold text-2xl" style={{ color: '#C62828' }}>
                  #{myRanking.ranking.position}
                </span>
                {myRanking.metrics?.fargo_rating && (
                  <span className="text-[#9CA3AF] font-[Azeret_Mono] text-sm">
                    FR {myRanking.metrics.fargo_rating}
                  </span>
                )}
                {myStats?.best_rank_achieved && myStats.best_rank_achieved < myRanking.ranking.position && (
                  <Badge variant="default">Best #{myStats.best_rank_achieved}</Badge>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-5 gap-2 mt-5 pt-4 border-t border-white/5">
            {[
              { label: 'Wins',      value: myStats?.wins ?? 0,           color: '#22C55E' },
              { label: 'Losses',    value: myStats?.losses ?? 0,         color: '#EF4444' },
              { label: 'Forfeits',  value: myStats?.forfeits ?? 0,       color: '#D4AF37' },
              { label: 'Win %',     value: `${winPct}%`,                 color: '#E8E2D6' },
              { label: 'Streak',    value: myStats?.current_streak ?? 0, color: (myStats?.current_streak ?? 0) > 0 ? '#22C55E' : '#9CA3AF' },
            ].map((s) => (
              <div key={s.label} className="text-center">
                <div className="font-[Azeret_Mono] font-bold text-lg" style={{ color: s.color }}>
                  {s.value}
                </div>
                <div className="text-[#9CA3AF] text-[10px] font-[Barlow] mt-0.5">{s.label}</div>
              </div>
            ))}
          </div>
        </GlassCard>
      </motion.div>

      <PlayerStatusStrip playerId={player.id} lockInRight={myRanking.player.lock_in_right} />

      {/* Everything else is reference, not a next step, so it is folded away
          by default. Native <details> gives keyboard and screen-reader
          expand/collapse for free. The old Challenge / My Matches buttons
          were dropped: they duplicated the bottom bar's tabs. */}
      <details className="glass-card group">
        <summary className="min-h-[44px] px-4 flex items-center justify-between cursor-pointer list-none font-[Bebas_Neue] text-xl tracking-wide text-[#E8E2D6] [&::-webkit-details-marker]:hidden">
          More from the league
          <ChevronDown size={20} aria-hidden="true" className="text-[#9CA3AF] transition-transform group-open:rotate-180 motion-reduce:transition-none" />
        </summary>
        <div className="px-3 pb-3 space-y-4">
          {/* Shown here only when the top slot did not already use it. */}
          {hasActionItems && suggestedOpponent && suggestedCard}

          {/* Notifications preview */}
          {notifications.length > 0 && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15, duration: 0.4 }}>
              <GlassCard className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6]">
                    Alerts <span className="text-[#EF4444]">({notifications.length})</span>
                  </h2>
                  <button onClick={() => navigate('/notifications')} className="py-1.5 -my-1.5 text-[#EF4444] text-xs font-[Barlow]">
                    View all →
                  </button>
                </div>
                <div className="space-y-2">
                  {notifications.map((n) => (
                    <div key={n.id} className="flex items-start gap-2 py-2 border-b border-white/5 last:border-0">
                      <div className="w-2 h-2 rounded-full bg-[#C62828] mt-1.5 shrink-0" />
                      <div>
                        <div className="text-sm font-[Barlow] font-medium text-[#E8E2D6]">{n.title}</div>
                        <div className="text-xs text-[#9CA3AF] font-[Barlow] mt-0.5">{n.body}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </GlassCard>
            </motion.div>
          )}

          {/* Quick links — Treasury + Activity */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.18, duration: 0.4 }}>
            <div className="grid grid-cols-2 gap-3">
              <GlassCard className="p-4" hover onClick={() => navigate('/activity')}>
                <div className="flex items-center gap-2 mb-1">
                  <TrendingUp size={16} className="text-[#9CA3AF]" />
                  <span className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">Activity</span>
                </div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow]">Full league journal</div>
              </GlassCard>
              <GlassCard className="p-4" hover onClick={() => navigate('/treasury')}>
                <div className="flex items-center gap-2 mb-1">
                  <DollarSign size={16} className="text-[#9CA3AF]" />
                  <span className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">Treasury</span>
                </div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow]">League funds</div>
              </GlassCard>
            </div>
          </motion.div>

          {/* Activity feed */}
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2, duration: 0.4 }}>
            <GlassCard className="p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <TrendingUp size={18} className="text-[#9CA3AF]" />
                  <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6]">League Activity</h2>
                </div>
                <button onClick={() => navigate('/activity')} className="py-1.5 -my-1.5 text-[#EF4444] text-xs font-[Barlow]">
                  View all →
                </button>
              </div>
              {feedError ? (
                /* "No activity yet" is a statement about the league, and a failed
                   read is not entitled to make it. */
                <InlineQueryError
                  message="Couldn't load the latest league activity."
                  onRetry={() => refetchFeed()}
                />
              ) : feed.length === 0 ? (
                <p className="text-[#9CA3AF] text-sm font-[Barlow] py-4 text-center">
                  No activity yet. Be the first to challenge someone!
                </p>
              ) : (
                <div className="space-y-3">
                  {feed.map((item) => (
                    <div key={item.id} className="flex gap-2 items-start py-1.5 border-b border-white/5 last:border-0">
                      <div className="text-lg shrink-0">
                        {item.event_type === 'challenge_issued'   ? '⚔️'
                          : item.event_type === 'challenge_accepted' ? '✅'
                          : item.event_type === 'match_confirmed'    ? '🏆'
                          : item.event_type === 'rank_change'        ? '📈'
                          : item.event_type === 'rank1_penalty'      ? '📉'
                          : '🎱'}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-[Barlow] text-[#E8E2D6] leading-snug">{item.headline}</div>
                        <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">
                          {formatDistanceToNow(item.created_at)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </motion.div>
        </div>
      </details>
    </div>
  );
}
