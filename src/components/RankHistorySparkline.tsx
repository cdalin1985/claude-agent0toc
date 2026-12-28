import React, { useId, useMemo } from 'react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { GlassCard } from './GlassCard';
import {
  buildRankHistoryPoints,
  computeSparklineGeometry,
} from '../lib/rankHistory';
import type { Match } from '../types/database';

interface RankHistorySparklineProps {
  playerId: string;
  matches: Match[];
  currentPosition: number;
  previousPosition?: number | null;
  bestRankAchieved?: number | null;
  updatedAt?: string | null;
  className?: string;
}

const VIEW_W = 280;
const VIEW_H = 72;

export const RankHistorySparkline: React.FC<RankHistorySparklineProps> = ({
  playerId,
  matches,
  currentPosition,
  previousPosition = null,
  bestRankAchieved = null,
  updatedAt = null,
  className = '',
}) => {
  const gradId = useId();

  const points = useMemo(
    () =>
      buildRankHistoryPoints({
        playerId,
        matches,
        currentPosition,
        previousPosition,
        updatedAt,
      }),
    [playerId, matches, currentPosition, previousPosition, updatedAt],
  );

  const geometry = useMemo(
    () => computeSparklineGeometry(points, VIEW_W, VIEW_H, 12, 12),
    [points],
  );

  const strokeColor =
    geometry.netChange > 0
      ? '#22C55E'
      : geometry.netChange < 0
        ? '#EF4444'
        : '#D4AF37';

  const peakRank =
    bestRankAchieved != null
      ? Math.min(bestRankAchieved, geometry.minRank)
      : geometry.minRank;

  const ariaSummary =
    points.length >= 2
      ? `Rank trend from #${points[0].position} to #${points[points.length - 1].position} across ${points.length} checkpoints (peak #${peakRank}).`
      : `Current rank #${currentPosition}.`;

  return (
    <GlassCard className={`p-4 ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6]">Rank History</h2>
          {points.length >= 2 && (
            <span
              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-[Azeret_Mono] font-semibold"
              style={{
                backgroundColor:
                  geometry.netChange > 0
                    ? 'rgba(34,197,94,0.14)'
                    : geometry.netChange < 0
                      ? 'rgba(239,68,68,0.14)'
                      : 'rgba(212,175,55,0.14)',
                color: strokeColor,
              }}
            >
              {geometry.netChange > 0 ? (
                <>
                  <TrendingUp size={12} aria-hidden="true" />+{geometry.netChange}
                </>
              ) : geometry.netChange < 0 ? (
                <>
                  <TrendingDown size={12} aria-hidden="true" />
                  {geometry.netChange}
                </>
              ) : (
                <>
                  <Minus size={12} aria-hidden="true" />
                  Steady
                </>
              )}
            </span>
          )}
        </div>
        <div className="font-[Azeret_Mono] text-xs text-[#9CA3AF]">
          Now <span className="text-[#E8E2D6] font-bold">#{currentPosition}</span>
          {peakRank < currentPosition && (
            <span className="ml-2">Peak #{peakRank}</span>
          )}
        </div>
      </div>

      {points.length < 2 ? (
        <p className="text-xs font-[Barlow] text-[#9CA3AF]">
          Currently #{currentPosition}. Completed ladder matches will chart rank movement here.
        </p>
      ) : (
        <div className="space-y-1.5">
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="w-full h-[76px] overflow-visible"
            role="img"
            aria-label={ariaSummary}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
                <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {geometry.areaPath && (
              <path d={geometry.areaPath} fill={`url(#${gradId})`} />
            )}

            <path
              d={geometry.linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth={2.25}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {geometry.coords.map((pt, idx) => {
              const isLast = idx === geometry.coords.length - 1;
              return (
                <circle
                  key={`${pt.position}-${idx}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={isLast ? 4 : 2.5}
                  fill={isLast ? strokeColor : '#1A1A1A'}
                  stroke={strokeColor}
                  strokeWidth={isLast ? 2 : 1.75}
                >
                  <title>{`#${pt.position} (${pt.label})`}</title>
                </circle>
              );
            })}
          </svg>

          <div className="flex items-center justify-between text-[11px] font-[Azeret_Mono] text-[#9CA3AF]">
            <span>Start #{points[0].position}</span>
            <span>
              Range #{geometry.minRank}–#{geometry.maxRank}
            </span>
            <span>Now #{points[points.length - 1].position}</span>
          </div>
        </div>
      )}
    </GlassCard>
  );
};
