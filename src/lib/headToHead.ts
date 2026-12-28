import type { Match } from '../types/database';

export interface DisciplineH2H {
  discipline: string;
  myWins: number;
  opponentWins: number;
}

export interface HeadToHeadSummary {
  total: number;
  myWins: number;
  opponentWins: number;
  myWinPct: number;
  byDiscipline: DisciplineH2H[];
  lastMeeting: {
    matchId: string;
    discipline: string;
    myScore: number;
    opponentScore: number;
    won: boolean;
    date: string;
  } | null;
}

type MatchLike = Pick<
  Match,
  | 'id'
  | 'player1_id'
  | 'player2_id'
  | 'player1_score'
  | 'player2_score'
  | 'winner_id'
  | 'loser_id'
  | 'discipline'
  | 'status'
  | 'completed_at'
  | 'scheduled_at'
>;

const DISCIPLINE_ORDER = ['8 Ball', '9 Ball', '10 Ball'];

/**
 * Computes a complete head-to-head summary between `myPlayerId` and
 * `opponentId` from completed matches (`winner_id != null`).
 */
export function summarizeHeadToHead(
  matches: MatchLike[],
  myPlayerId: string,
  opponentId: string,
): HeadToHeadSummary {
  const between = matches
    .filter(
      (m) =>
        m.winner_id !== null &&
        (m.status === 'confirmed' || m.status === 'resolved') &&
        ((m.player1_id === myPlayerId && m.player2_id === opponentId) ||
          (m.player1_id === opponentId && m.player2_id === myPlayerId)),
    )
    .sort((a, b) => {
      const ta = new Date(a.completed_at ?? a.scheduled_at).getTime();
      const tb = new Date(b.completed_at ?? b.scheduled_at).getTime();
      return tb - ta;
    });

  let myWins = 0;
  let opponentWins = 0;
  const discMap = new Map<string, DisciplineH2H>();

  for (const m of between) {
    const won = m.winner_id === myPlayerId;
    if (won) myWins += 1;
    else if (m.winner_id === opponentId) opponentWins += 1;

    const entry = discMap.get(m.discipline) ?? {
      discipline: m.discipline,
      myWins: 0,
      opponentWins: 0,
    };
    if (won) entry.myWins += 1;
    else if (m.winner_id === opponentId) entry.opponentWins += 1;
    discMap.set(m.discipline, entry);
  }

  const total = myWins + opponentWins;
  const myWinPct = total > 0 ? Math.round((myWins / total) * 100) : 50;

  const byDiscipline = [...discMap.values()].sort((a, b) => {
    const ia = DISCIPLINE_ORDER.indexOf(a.discipline);
    const ib = DISCIPLINE_ORDER.indexOf(b.discipline);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.discipline.localeCompare(b.discipline);
  });

  const latest = between[0] ?? null;
  const lastMeeting = latest
    ? {
        matchId: latest.id,
        discipline: latest.discipline,
        myScore: latest.player1_id === myPlayerId ? latest.player1_score : latest.player2_score,
        opponentScore: latest.player1_id === myPlayerId ? latest.player2_score : latest.player1_score,
        won: latest.winner_id === myPlayerId,
        date: latest.completed_at ?? latest.scheduled_at,
      }
    : null;

  return {
    total,
    myWins,
    opponentWins,
    myWinPct,
    byDiscipline,
    lastMeeting,
  };
}
