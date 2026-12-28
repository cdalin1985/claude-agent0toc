import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuthStore } from '../stores/authStore';
import { useRankings } from '../hooks/useRankings';
import { GlassCard } from '../components/GlassCard';
import { Badge } from '../components/Badge';
import { EmptyState } from '../components/EmptyState';
import { RankingRowSkeleton } from '../components/Skeleton';
import { QueryError } from '../components/QueryError';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { CalendarPlus } from 'lucide-react';
import { formatDateTime } from '../utils/time';
import { isCalledOff } from '../lib/matchOutcome';
import { downloadMatchIcs } from '../lib/ics';
import type { Match } from '../types/database';

type DiscFilter = 'All' | '8 Ball' | '9 Ball' | '10 Ball';

export default function MatchesPage() {
  const { player } = useAuthStore();
  const { data: rankings = [] } = useRankings();
  const navigate = useNavigate();
  const [tab, setTab]   = useState<'active' | 'history'>('active');
  const [disc, setDisc] = useState<DiscFilter>('All');

  const { data: matchesData, isLoading, isError, refetch, isRefetching } = useQuery<Match[]>({
    queryKey: ['matches', player?.id ?? 'league'],
    queryFn: async () => {
      // Bounded. This is the one query in the app that grew with a member's
      // whole history rather than with the size of the league, so it was the
      // only one with no ceiling at all -- a member five years in would have
      // been fetching every match they had ever played, on every visit, to
      // render a screen that shows the recent ones. 200 is far more than the
      // page can usefully show and still a bound.
      if (player) {
        const { data, error } = await supabase
          .from('matches')
          .select('*')
          .or(`player1_id.eq.${player.id},player2_id.eq.${player.id}`)
          .order('scheduled_at', { ascending: false })
          .limit(200);
        if (error) throw error;
        return data ?? [];
      }

      const { data, error } = await supabase
        .from('matches')
        .select('*')
        .order('scheduled_at', { ascending: false })
        .limit(60);
      if (error) throw error;
      return data ?? [];
    },
  });
  const matches = matchesData ?? [];

  const playerNameById = useMemo(
    () => new Map(rankings.map((r) => [r.player.id, r.player.full_name])),
    [rankings],
  );
  const getPlayerName = (id: string) => playerNameById.get(id) ?? 'Unknown';

  const active  = matches.filter((m) => ['scheduled', 'in_progress', 'submitted', 'disputed'].includes(m.status));
  const history = matches.filter((m) => ['confirmed', 'resolved'].includes(m.status));
  const baseList = tab === 'active' ? active : history;
  const list     = disc === 'All' ? baseList : baseList.filter((m) => m.discipline === disc);

  const statusBadge = (status: string) => {
    if (status === 'scheduled') return 'pending';
    if (status === 'in_progress') return 'info' as never;
    if (status === 'submitted') return 'pending';
    if (status === 'disputed') return 'loss';
    if (status === 'confirmed' || status === 'resolved') return 'win';
    return 'default';
  };

  return (
    <div className="min-h-screen px-4 pt-8 pb-4">
      <h1 className="font-[Bebas_Neue] text-5xl tracking-wide text-[#E8E2D6] mb-5">
        {player ? 'My Matches' : 'League Matches'}
      </h1>

      <div className="flex gap-1 mb-5 bg-[#1A1A1A] rounded-xl p-1">
        {[
          { key: 'active', label: 'Active', count: active.length },
          { key: 'history', label: 'History', count: history.length },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key as 'active' | 'history')}
            className={`flex-1 py-2 rounded-lg text-sm font-[Barlow] font-medium transition-all ${tab === t.key ? 'bg-[#C62828] text-white' : 'text-[#9CA3AF]'}`}
          >
            {t.label} {t.count > 0 && <span className="ml-1 opacity-70">({t.count})</span>}
          </button>
        ))}
      </div>

      {/* Discipline filter — only show on history tab where it's useful */}
      {tab === 'history' && history.length > 0 && (
        <div className="flex gap-1.5 mb-4 overflow-x-auto pb-0.5">
          {(['All', '8 Ball', '9 Ball', '10 Ball'] as DiscFilter[]).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDisc(d)}
              className={[
                'px-3 py-1.5 rounded-full text-xs font-[Barlow] font-medium whitespace-nowrap transition-all shrink-0',
                disc === d ? 'bg-[#C62828] text-white' : 'bg-[#1A1A1A] text-[#9CA3AF] border border-[#333]',
              ].join(' ')}
            >
              {d}
            </button>
          ))}
        </div>
      )}

      {isError && matchesData === undefined ? (
        <QueryError onRetry={() => refetch()} retrying={isRefetching} />
      ) : isLoading ? (
        <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <RankingRowSkeleton key={i} />)}</div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={tab === 'active' ? '🎯' : '📋'}
          title={tab === 'active' ? 'No Active Matches' : 'No Match History'}
          message={
            player
              ? (tab === 'active' ? 'Accept a challenge to schedule a match.' : 'Your completed matches will appear here.')
              : (tab === 'active' ? 'No league matches are scheduled right now.' : 'Completed league matches will appear here.')
          }
          action={player && tab === 'active' ? (
            <Button variant="primary" onClick={() => navigate('/rankings?challenge=1')}>Find Opponents</Button>
          ) : undefined}
        />
      ) : (
        <div className="space-y-3">
          {list.map((m, i) => {
            const calledOff = isCalledOff(m);

            if (!player) {
              const p1Name = getPlayerName(m.player1_id);
              const p2Name = getPlayerName(m.player2_id);
              return (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(i * 0.03, 0.25) }}
                >
                  <GlassCard hover className="p-4" onClick={() => navigate(`/match/${m.id}`)}>
                    <div className="flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-[Barlow] font-semibold text-[#E8E2D6] truncate">
                            {p1Name} vs {p2Name}
                          </span>
                          <Badge variant={calledOff ? 'default' : statusBadge(m.status) as never}>
                            {calledOff ? 'called off' : m.status.replace('_', ' ')}
                          </Badge>
                        </div>
                        <div className="text-[#9CA3AF] text-xs font-[Barlow]">
                          {m.discipline} · Race to {m.race_length} · {m.venue}
                        </div>
                        <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">
                          {formatDateTime(m.scheduled_at)}
                        </div>
                      </div>
                      {m.status === 'scheduled' && m.scheduled_at && (
                        <button
                          type="button"
                          aria-label={`Add ${p1Name} vs ${p2Name} match to calendar`}
                          onClick={(e) => {
                            e.stopPropagation();
                            downloadMatchIcs({
                              id: m.id,
                              player1Name: p1Name,
                              player2Name: p2Name,
                              discipline: m.discipline,
                              raceLength: m.race_length,
                              venue: m.venue,
                              scheduledAt: m.scheduled_at,
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-[Barlow] font-medium bg-[#252525]/80 text-[#E8E2D6] border border-[#333] hover:border-[#C62828]/50 transition-colors shrink-0"
                        >
                          <CalendarPlus size={14} aria-hidden="true" />
                          <span>.ics</span>
                        </button>
                      )}
                      {!calledOff && (m.status === 'confirmed' || m.status === 'resolved' || m.status === 'in_progress') && (
                        <div className="text-right shrink-0">
                          <div className="font-[Azeret_Mono] font-bold text-2xl text-[#E8E2D6]">
                            <span style={{ color: m.winner_id === m.player1_id ? '#22C55E' : '#E8E2D6' }}>
                              {m.player1_score}
                            </span>
                            <span className="text-[#9CA3AF] mx-1">–</span>
                            <span style={{ color: m.winner_id === m.player2_id ? '#22C55E' : '#E8E2D6' }}>
                              {m.player2_score}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </GlassCard>
                </motion.div>
              );
            }

            const opponentId   = m.player1_id === player.id ? m.player2_id : m.player1_id;
            const opponentName = getPlayerName(opponentId);
            const myScore      = m.player1_id === player.id ? m.player1_score : m.player2_score;
            const theirScore   = m.player1_id === player.id ? m.player2_score : m.player1_score;
            const won          = m.winner_id === player.id;

            return (
              <motion.div
                key={m.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(i * 0.03, 0.25) }}
              >
                <GlassCard hover className="p-4" onClick={() => navigate(`/match/${m.id}`)}>
                  <div className="flex items-center gap-3">
                    <Avatar player={{ full_name: opponentName, avatar_url: rankings.find((r) => r.player.id === opponentId)?.player.avatar_url }} size={44} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-[Barlow] font-semibold text-[#E8E2D6] truncate">{opponentName}</span>
                        <Badge variant={calledOff ? 'default' : statusBadge(m.status) as never}>{calledOff ? 'called off' : m.status.replace('_', ' ')}</Badge>
                      </div>
                      <div className="text-[#9CA3AF] text-xs font-[Barlow]">
                        {m.discipline} · Race to {m.race_length} · {m.venue}
                      </div>
                      <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-0.5">
                        {formatDateTime(m.scheduled_at)}
                      </div>
                    </div>
                    {m.status === 'scheduled' && m.scheduled_at && (
                      <button
                        type="button"
                        aria-label={`Add match vs ${opponentName} to calendar`}
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadMatchIcs({
                            id: m.id,
                            player1Name: getPlayerName(m.player1_id),
                            player2Name: getPlayerName(m.player2_id),
                            discipline: m.discipline,
                            raceLength: m.race_length,
                            venue: m.venue,
                            scheduledAt: m.scheduled_at,
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-[Barlow] font-medium bg-[#252525]/80 text-[#E8E2D6] border border-[#333] hover:border-[#C62828]/50 transition-colors shrink-0"
                      >
                        <CalendarPlus size={14} aria-hidden="true" />
                        <span>Add to Calendar</span>
                      </button>
                    )}
                    {!calledOff && (m.status === 'confirmed' || m.status === 'resolved' || m.status === 'in_progress') && (
                      <div className="text-right shrink-0">
                        <div className="font-[Azeret_Mono] font-bold text-2xl">
                          <span
                            style={{
                              color: m.status === 'in_progress'
                                ? '#E8E2D6'
                                : won
                                  ? '#22C55E'
                                  : '#EF4444',
                            }}
                          >
                            {myScore}
                          </span>
                          <span className="text-[#9CA3AF] mx-1">–</span>
                          <span className="text-[#E8E2D6]">{theirScore}</span>
                        </div>
                        {m.status !== 'in_progress' && (
                          <div className={`text-xs font-[Barlow] font-semibold ${won ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
                            {won ? 'WIN' : 'LOSS'}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </GlassCard>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
}
