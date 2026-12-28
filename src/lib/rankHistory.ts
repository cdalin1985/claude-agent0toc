import type { Match } from '../types/database';

export interface RankHistoryPoint {
  position: number;
  date: string | null;
  label: string;
}

type MatchRankLike = Pick<
  Match,
  | 'player1_id'
  | 'player2_id'
  | 'player1_rank_at_match'
  | 'player2_rank_at_match'
  | 'completed_at'
  | 'scheduled_at'
  | 'discipline'
  | 'winner_id'
>;

export interface BuildRankHistoryInput {
  playerId: string;
  matches: MatchRankLike[];
  currentPosition: number;
  previousPosition?: number | null;
  updatedAt?: string | null;
  maxPoints?: number;
}

/**
 * Builds an oldest-to-newest series of ladder positions for a player from
 * match-time rank snapshots plus their current (and previous) ranking row.
 */
export function buildRankHistoryPoints({
  playerId,
  matches,
  currentPosition,
  previousPosition = null,
  updatedAt = null,
  maxPoints = 16,
}: BuildRankHistoryInput): RankHistoryPoint[] {
  const chronological = [...matches]
    .filter((m) => m.player1_id === playerId || m.player2_id === playerId)
    .sort((a, b) => {
      const ta = new Date(a.completed_at ?? a.scheduled_at).getTime();
      const tb = new Date(b.completed_at ?? b.scheduled_at).getTime();
      return ta - tb;
    });

  const points: RankHistoryPoint[] = [];

  for (const m of chronological) {
    const rank =
      m.player1_id === playerId ? m.player1_rank_at_match : m.player2_rank_at_match;
    if (typeof rank === 'number' && Number.isFinite(rank) && rank >= 1) {
      points.push({
        position: rank,
        date: m.completed_at ?? m.scheduled_at ?? null,
        label: m.discipline,
      });
    }
  }

  // Fallback when match snapshots aren't populated yet, using rankings.previous_position.
  if (
    points.length === 0 &&
    typeof previousPosition === 'number' &&
    Number.isFinite(previousPosition) &&
    previousPosition >= 1 &&
    previousPosition !== currentPosition
  ) {
    points.push({
      position: previousPosition,
      date: null,
      label: 'Previous',
    });
  }

  // Always end on the live current ladder position.
  points.push({
    position: currentPosition,
    date: updatedAt,
    label: 'Now',
  });

  if (points.length > maxPoints) {
    return points.slice(points.length - maxPoints);
  }
  return points;
}

export interface SparklinePointCoord {
  x: number;
  y: number;
  position: number;
  label: string;
  date: string | null;
}

export interface SparklineGeometry {
  coords: SparklinePointCoord[];
  linePath: string;
  areaPath: string;
  minRank: number; // Best (lowest number, plotted at top)
  maxRank: number; // Lowest on ladder (highest number, plotted at bottom)
  netChange: number; // Positive means climbed up (e.g. #8 -> #3 = +5)
}

/**
 * Maps rank positions to SVG coordinates where lower rank numbers (#1) sit
 * higher on the Y-axis, matching ladder intuition.
 */
export function computeSparklineGeometry(
  points: RankHistoryPoint[],
  width = 280,
  height = 72,
  padX = 10,
  padY = 10,
): SparklineGeometry {
  if (points.length === 0) {
    return {
      coords: [],
      linePath: '',
      areaPath: '',
      minRank: 1,
      maxRank: 1,
      netChange: 0,
    };
  }

  const ranks = points.map((p) => p.position);
  const minRank = Math.min(...ranks);
  const maxRank = Math.max(...ranks);
  const span = Math.max(1, maxRank - minRank);
  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padY * 2);

  const coords: SparklinePointCoord[] = points.map((p, idx) => {
    const x =
      points.length === 1
        ? width / 2
        : padX + (idx / (points.length - 1)) * innerW;
    // Lower position number (#1) -> near padY (top); higher position -> near height - padY (bottom).
    const normalized = maxRank === minRank ? 0.5 : (p.position - minRank) / span;
    const y = padY + normalized * innerH;
    return {
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      position: p.position,
      label: p.label,
      date: p.date,
    };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`)
    .join(' ');
  const first = coords[0];
  const last = coords[coords.length - 1];
  const baselineY = Number((height - padY).toFixed(2));
  const areaPath =
    coords.length >= 2
      ? `${linePath} L ${last.x} ${baselineY} L ${first.x} ${baselineY} Z`
      : '';

  const netChange = points[0].position - points[points.length - 1].position;

  return { coords, linePath, areaPath, minRank, maxRank, netChange };
}
