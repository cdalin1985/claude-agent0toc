import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Swords } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { GlassCard } from './GlassCard';
import { formatDate } from '../utils/time';
import { summarizeHeadToHead } from '../lib/headToHead';
import type { Match } from '../types/database';

interface HeadToHeadStripProps {
  myPlayerId: string;
  opponentId: string;
  opponentName: string;
  myRank?: number | null;
  opponentRank?: number | null;
  compact?: boolean;
  className?: string;
}

export const HeadToHeadStrip: React.FC<HeadToHeadStripProps> = ({
  myPlayerId,
  opponentId,
  opponentName,
  myRank,
  opponentRank,
  compact = false,
  className = '',
}) => {
  const { data: h2hMatches = [], isLoading, isError } = useQuery<Match[]>({
    queryKey: ['h2h-matches', myPlayerId, opponentId],
    enabled: Boolean(myPlayerId && opponentId && myPlayerId !== opponentId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('matches')
        .select('*')
        .or(
          `and(player1_id.eq.${myPlayerId},player2_id.eq.${opponentId}),and(player1_id.eq.${opponentId},player2_id.eq.${myPlayerId})`,
        )
        .in('status', ['confirmed', 'resolved'])
        .not('winner_id', 'is', null)
        .order('completed_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  const summary = useMemo(
    () => summarizeHeadToHead(h2hMatches, myPlayerId, opponentId),
    [h2hMatches, myPlayerId, opponentId],
  );

  if (myPlayerId === opponentId || isError) return null;

  const opponentFirst = opponentName.split(' ')[0] || opponentName;

  return (
    <GlassCard className={`${compact ? 'p-3.5' : 'p-4'} ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Swords size={14} className="text-[#EF4444] shrink-0" aria-hidden="true" />
          <h2 className="font-[Bebas_Neue] text-lg tracking-wide text-[#E8E2D6] truncate">
            You vs. {opponentFirst}
          </h2>
        </div>
        {myRank != null && opponentRank != null && (
          <span className="font-[Azeret_Mono] text-[11px] text-[#9CA3AF] shrink-0">
            #{myRank} vs #{opponentRank}
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="skeleton h-10 rounded-lg" />
      ) : summary.total === 0 ? (
        <p className="text-xs font-[Barlow] text-[#9CA3AF]">
          First meeting on the ladder — no completed matches between you and {opponentName} yet.
        </p>
      ) : (
        <div className="space-y-2.5">
          {/* Scoreboard row */}
          <div className="flex items-center justify-between gap-4">
            <div className="text-left">
              <div className="font-[Azeret_Mono] text-2xl font-bold text-[#22C55E] leading-none">
                {summary.myWins}
              </div>
              <div className="text-[11px] font-[Barlow] text-[#9CA3AF] mt-0.5">You</div>
            </div>

            <div className="flex-1 flex flex-col items-center gap-1">
              <div className="text-[11px] font-[Azeret_Mono] text-[#9CA3AF]">
                {summary.total} {summary.total === 1 ? 'match' : 'matches'}
              </div>
              {/* Split win-share bar */}
              <div
                className="w-full h-2 rounded-full overflow-hidden flex bg-[#252525]"
                role="img"
                aria-label={`Head-to-head record: ${summary.myWins} wins for you, ${summary.opponentWins} wins for ${opponentName}`}
              >
                <div
                  className="h-full bg-[#22C55E] transition-all duration-300"
                  style={{ width: `${summary.myWinPct}%` }}
                />
                <div
                  className="h-full bg-[#EF4444] transition-all duration-300"
                  style={{ width: `${100 - summary.myWinPct}%` }}
                />
              </div>
            </div>

            <div className="text-right">
              <div className="font-[Azeret_Mono] text-2xl font-bold text-[#EF4444] leading-none">
                {summary.opponentWins}
              </div>
              <div className="text-[11px] font-[Barlow] text-[#9CA3AF] mt-0.5 truncate max-w-[80px]">
                {opponentFirst}
              </div>
            </div>
          </div>

          {/* Per-discipline micro-pills + last meeting link */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/5">
            <div className="flex flex-wrap gap-1.5">
              {summary.byDiscipline.map((d) => (
                <span
                  key={d.discipline}
                  className="px-2 py-0.5 rounded-full text-[11px] font-[Azeret_Mono] bg-[#252525]/80 text-[#E8E2D6] border border-white/10"
                >
                  {d.discipline} {d.myWins}–{d.opponentWins}
                </span>
              ))}
            </div>
            {summary.lastMeeting && (
              <Link
                to={`/match/${summary.lastMeeting.matchId}`}
                className="text-[11px] font-[Barlow] text-[#9CA3AF] hover:text-[var(--toc-theme-text)] hover:underline"
              >
                Last: {summary.lastMeeting.won ? 'W' : 'L'} {summary.lastMeeting.myScore}–{summary.lastMeeting.opponentScore} ({formatDate(summary.lastMeeting.date)})
              </Link>
            )}
          </div>
        </div>
      )}
    </GlassCard>
  );
};
