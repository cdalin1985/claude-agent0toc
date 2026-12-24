import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Clock, Lock, Swords } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useLeagueSettings } from '../hooks/useLeagueSettings';
import { formatTimeUntil } from '../utils/time';

const BLOCKING_COOLDOWNS = ['post_match', 'post_wash', 'post_return'] as const;
const ACTIVE_CHALLENGE_STATUSES = ['pending', 'accepted', 'scheduled', 'in_progress'] as const;

const COOLDOWN_LABELS: Record<string, string> = {
  post_match: 'Post-match cooldown',
  post_wash: 'Wash cooldown',
  post_return: 'Return cooldown',
};

function countsAgainstWeeklyLimit(row: { status: string; cancel_reason: string | null }): boolean {
  if (row.status === 'expired') return false;
  if (row.status === 'cancelled' && (row.cancel_reason === 'wash' || row.cancel_reason === 'overdue')) {
    return false;
  }
  return true;
}

interface PlayerStatusStripProps {
  playerId: string;
  lockInRight?: boolean;
  className?: string;
}

export const PlayerStatusStrip: React.FC<PlayerStatusStripProps> = ({
  playerId,
  lockInRight = false,
  className = '',
}) => {
  const { data: settings } = useLeagueSettings();
  const weeklyLimit = settings?.challenge_weekly_limit ?? 2;

  const { data } = useQuery({
    queryKey: ['player-status', playerId],
    queryFn: async () => {
      const nowIso = new Date().toISOString();
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();

      const [cooldownRes, recentRes, lockedRes] = await Promise.all([
        supabase
          .from('cooldowns')
          .select('type, expires_at')
          .eq('player_id', playerId)
          .in('type', [...BLOCKING_COOLDOWNS])
          .gt('expires_at', nowIso)
          .order('expires_at', { ascending: false })
          .limit(1),
        supabase
          .from('challenges')
          .select('status, cancel_reason')
          .eq('challenger_id', playerId)
          .gte('created_at', sevenDaysAgo),
        supabase
          .from('challenges')
          .select('id')
          .eq('challenger_id', playerId)
          .eq('locked_in', true)
          .in('status', [...ACTIVE_CHALLENGE_STATUSES])
          .limit(1),
      ]);

      const activeCooldown = cooldownRes.data?.[0] ?? null;
      const weeklyUsed = (recentRes.data ?? []).filter(countsAgainstWeeklyLimit).length;
      const hasActiveLockIn = (lockedRes.data ?? []).length > 0;

      return { activeCooldown, weeklyUsed, hasActiveLockIn };
    },
    enabled: !!playerId,
    staleTime: 30_000,
  });

  if (!data) return null;

  const { activeCooldown, weeklyUsed, hasActiveLockIn } = data;
  const atWeeklyLimit = weeklyUsed >= weeklyLimit;

  return (
    <section
      aria-label="Challenge eligibility status"
      className={`flex flex-wrap items-center gap-2 ${className}`.trim()}
    >
      {/* Weekly challenge quota */}
      <div
        className={[
          'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-[Barlow] font-medium border',
          atWeeklyLimit
            ? 'bg-[#F59E0B]/12 border-[#F59E0B]/35 text-[#F59E0B]'
            : 'bg-[#1A1A1A]/85 border-white/10 text-[#C9C3B8]',
        ].join(' ')}
      >
        <Swords size={13} aria-hidden="true" className={atWeeklyLimit ? 'text-[#F59E0B]' : 'text-[#9CA3AF]'} />
        <span>
          Weekly challenges:{' '}
          <strong className="font-[Azeret_Mono] text-[#E8E2D6]">{weeklyUsed}/{weeklyLimit}</strong>
          {atWeeklyLimit ? ' (limit reached)' : ''}
        </span>
      </div>

      {/* Active cooldown (gates challenging up only) */}
      {activeCooldown && (
        <div
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-[Barlow] font-medium border bg-[#F59E0B]/12 border-[#F59E0B]/35 text-[#F59E0B]"
          title="Cooldown blocks challenging up only — you can still defend and challenge down."
        >
          <Clock size={13} aria-hidden="true" />
          <span>
            {COOLDOWN_LABELS[activeCooldown.type] ?? 'Cooldown'} · ends {formatTimeUntil(activeCooldown.expires_at)}
            {' · '}
            <span className="text-[#E8E2D6]/85">up paused</span>
          </span>
        </div>
      )}

      {/* Lock-in shield status */}
      {hasActiveLockIn ? (
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-[Barlow] font-medium border bg-[#22C55E]/12 border-[#22C55E]/35 text-[#22C55E]">
          <Lock size={13} aria-hidden="true" />
          <span>Locked in · shielded from below</span>
        </div>
      ) : lockInRight ? (
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-[Barlow] font-medium border bg-[#60A5FA]/12 border-[#60A5FA]/35 text-[#60A5FA]">
          <Lock size={13} aria-hidden="true" />
          <span>Lock-in ready · next challenge shields you</span>
        </div>
      ) : null}
    </section>
  );
};
