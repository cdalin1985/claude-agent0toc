import React, { useState, useMemo, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Search, X, Swords } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useRankings } from '../hooks/useRankings';
import { useAuthStore } from '../stores/authStore';
import { Avatar } from '../components/Avatar';
import { EKGLine } from '../components/EKGLine';
import { Badge } from '../components/Badge';
import { RankingRowSkeleton } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { QueryError } from '../components/QueryError';
import type { RankedPlayer } from '../types/database';

function canChallenge(myPos: number, theirPos: number, isFirstChallenge: boolean): boolean {
  if (myPos === theirPos) return false;
  if (myPos === 1) return true; // #1 can challenge anyone (top-5 obligation)
  if (myPos <= 10) return Math.abs(myPos - theirPos) <= 5; // top-10: ±5 in either direction
  if (isFirstChallenge) return theirPos < myPos && (myPos - theirPos) <= 10;
  return theirPos < myPos && (myPos - theirPos) <= 5;
}

function RankCard({
  rp,
  myPlayerId,
  eligible,
  index,
}: {
  rp: RankedPlayer;
  myPlayerId: string | null;
  eligible: boolean;
  index: number;
}) {
  const navigate = useNavigate();
  const pos       = rp.ranking.position;
  const isMe      = rp.player.id === myPlayerId;
  const isTop3    = pos <= 3;
  // An inactive member keeps their slot on the list — the number stays theirs
  // while they are out, so the ladder reads 1..N with no holes — but the row is
  // dimmed and carries no Challenge button. create-challenge rejects them with
  // a 409 either way; this just stops the app from offering it.
  const inactive  = !rp.player.is_active;
  const rankChange = rp.ranking.previous_position !== null
    ? rp.ranking.previous_position - pos  // positive = moved up
    : 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.025, duration: 0.3, ease: 'easeOut' }}
    >
      <div
        className={[
          'glass-card p-3 flex items-center gap-3 cursor-pointer',
          'transition-all duration-200',
          isTop3 ? 'gold-shimmer' : '',
          isMe ? 'border-[#C62828]/40' : '',
          inactive ? 'opacity-60' : '',
        ].join(' ')}
        style={isMe ? { borderColor: 'rgba(198,40,40,0.4)', boxShadow: '0 0 16px rgba(198,40,40,0.1)' } : undefined}
        onClick={() => navigate(`/player/${rp.player.id}`)}
      >
        {/* Rank number */}
        <div className="w-8 text-center shrink-0">
          <span
            className="font-[Azeret_Mono] font-bold text-lg"
            style={{
              color: inactive
                ? '#4B5563'
                : pos === 1 ? '#D4AF37' : pos === 2 ? '#9CA3AF' : pos === 3 ? '#CD7F32' : '#6B7280',
            }}
          >
            {pos}
          </span>
        </div>

        {/* Avatar */}
        <Avatar player={rp.player} size={44} />

        {/* Name + info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className={`font-[Barlow] font-semibold text-base truncate ${inactive ? 'text-[#9CA3AF]' : 'text-[#E8E2D6]'}`}>
              {rp.player.full_name}
            </span>
            {isMe && <Badge variant="info" className="shrink-0">You</Badge>}
            {inactive && <Badge variant="default" className="shrink-0 text-[10px]">Inactive</Badge>}
            {!rp.player.profile_id && <Badge variant="default" className="shrink-0 text-[10px]">Unclaimed</Badge>}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-[#9CA3AF] text-xs font-[Azeret_Mono]">
              {rp.metrics?.fargo_rating ?? 'Unrated'}
              {rp.metrics?.fargo_rating ? ' FR' : ''}
            </span>
            {rp.stats && (
              <span
                className="text-[#9CA3AF] text-xs font-[Azeret_Mono]"
                title="Wins · Losses · Forfeits"
              >
                {rp.stats.wins}-{rp.stats.losses}-{rp.stats.forfeits}
              </span>
            )}
            {rankChange !== 0 && (
              <span className={`text-xs font-[Azeret_Mono] ${rankChange > 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                {rankChange > 0 ? `↑${rankChange}` : `↓${Math.abs(rankChange)}`}
              </span>
            )}
          </div>
        </div>

        {/* Challenge button */}
        {eligible && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={(e) => { e.stopPropagation(); navigate(`/challenge/${rp.player.id}`); }}
            className="shrink-0 flex items-center gap-1 px-3 py-2 rounded-lg bg-[#C62828]/20 border border-[#C62828]/40 text-[#EF4444] text-xs font-[Barlow] font-semibold hover:bg-[#C62828]/30 transition-colors min-h-[40px]"
          >
            <Swords size={12} />
            Challenge
          </motion.button>
        )}
      </div>
    </motion.div>
  );
}

export default function RankingsPage() {
  const { data, isLoading, isError, refetch, isRefetching } = useRankings();
  const rankings = useMemo(() => data ?? [], [data]);
  const { player } = useAuthStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const challengeMode         = searchParams.get('challenge') === '1';
  const [search, setSearch]   = useState('');
  const [tab, setTab]         = useState<'all' | 'near'>('all');
  const activeTab: 'all' | 'near' = challengeMode ? 'near' : tab;

  const handleSelectTab = (next: 'all' | 'near') => {
    setTab(next);
    if (challengeMode && next === 'all') {
      const updated = new URLSearchParams(searchParams);
      updated.delete('challenge');
      setSearchParams(updated, { replace: true });
    }
  };

  const myRanking = rankings.find((r) => r.player.id === player?.id);
  const myPosition = myRanking?.ranking.position ?? null;
  const isFirstChallenge = (myRanking?.stats?.challenges_issued ?? 0) === 0;
  // Inactive members are on the list now, so the viewer may be one of them.
  // create-challenge turns them away with "Your account is inactive" — don't
  // offer a button that is going to come back 409.
  const meActive = myRanking?.player.is_active ?? false;
  const inactiveCount = rankings.filter((r) => !r.player.is_active).length;

  // One definition of "I can challenge this row", shared by the row's button
  // and the Can Challenge tab, so the two can't disagree about who's eligible.
  const canIChallenge = useCallback(
    (rp: RankedPlayer) =>
      meActive &&
      rp.player.is_active &&
      myPosition !== null &&
      rp.player.id !== player?.id &&
      canChallenge(myPosition, rp.ranking.position, isFirstChallenge),
    [meActive, myPosition, isFirstChallenge, player?.id],
  );

  const filtered = useMemo(() => {
    let list = rankings;
    if (search) list = list.filter((r) => r.player.full_name.toLowerCase().includes(search.toLowerCase()));
    if (activeTab === 'near') list = list.filter(canIChallenge);
    return list;
  }, [rankings, search, activeTab, canIChallenge]);

  return (
    <div className="min-h-screen px-4 pt-8 pb-4">
      {/* Header */}
      <div className="text-center mb-6">
        <h1
          className="font-[Bebas_Neue] text-6xl tracking-wide"
          style={{ textShadow: '0 0 30px rgba(198,40,40,0.25)' }}
        >
          The List
        </h1>
        <EKGLine className="mx-auto mt-1" />
        <p className="text-[#9CA3AF] text-xs font-[Barlow] mt-2">
          {rankings.length} players{inactiveCount > 0 ? ` · ${inactiveCount} inactive` : ''} · One unified list
        </p>
      </div>

      {/* Search */}
      <div className="relative mb-3">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF]" />
        <input aria-label="Search players…"
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search players…"
          className="w-full pl-9 pr-11 py-2.5 rounded-xl bg-[#1A1A1A] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828] transition-colors"
        />
        {search && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setSearch('')}
            className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center"
          >
            <X size={14} className="text-[#9CA3AF]" />
          </button>
        )}
      </div>

      {/* Tabs */}
      {player && (
        <div className="flex gap-2 mb-4">
          {(['all', 'near'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => handleSelectTab(t)}
              className={[
                'px-4 py-2 rounded-full text-sm font-[Barlow] font-medium transition-all',
                activeTab === t
                  ? 'bg-[#C62828] text-white'
                  : 'bg-[#1A1A1A] text-[#9CA3AF] border border-[#333]',
              ].join(' ')}
            >
              {t === 'all' ? 'All Players' : 'Can Challenge'}
            </button>
          ))}
        </div>
      )}

      {/* List */}
      <div className="space-y-2">
        {isError && data === undefined
          ? <QueryError onRetry={() => refetch()} retrying={isRefetching} />
          : isLoading
          ? Array.from({ length: 10 }).map((_, i) => <RankingRowSkeleton key={i} />)
          : filtered.length === 0
          ? <EmptyState
              title="No Players Found"
              message={search ? `No one matches "${search}"` : 'The table is empty. Check back soon!'}
              icon="🎱"
            />
          : filtered.map((rp, i) => (
              <RankCard
                key={rp.player.id}
                rp={rp}
                myPlayerId={player?.id ?? null}
                eligible={canIChallenge(rp)}
                index={i}
              />
            ))
        }
      </div>
    </div>
  );
}
