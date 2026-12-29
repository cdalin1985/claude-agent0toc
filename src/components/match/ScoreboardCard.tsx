import { motion } from 'framer-motion';
import { PoolBall } from '../PoolBall';
import { GlassCard } from '../GlassCard';
import type { Match } from '../../types/database';

function ScoreDisplay({ value, color }: { value: number; color: string }) {
  return (
    <motion.div
      key={value}
      initial={{ scale: 1.3, opacity: 0.5 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 600, damping: 25 }}
      className="font-[Azeret_Mono] font-bold leading-none"
      style={{ fontSize: '88px', color }}
    >
      {value}
    </motion.div>
  );
}

type ScoreboardSideProps = {
  playerId: string;
  name: string;
  pos: number;
  score: number;
  isWinnerSide: boolean;
  isLoserSide: boolean;
  canScore: boolean;
  raceComplete: boolean;
  disabled: boolean;
  onAddPoint: (playerId: string) => void;
};

function ScoreboardSide({
  playerId,
  name,
  pos,
  score,
  isWinnerSide,
  isLoserSide,
  canScore,
  raceComplete,
  disabled,
  onAddPoint,
}: ScoreboardSideProps) {
  const color = isWinnerSide ? '#22C55E' : isLoserSide ? '#EF4444' : '#E8E2D6';
  const firstName = name.split(' ')[0];

  return (
    <button
      type="button"
      aria-label={`Add point for ${name}`}
      onClick={() => onAddPoint(playerId)}
      disabled={disabled}
      className={[
        'group flex-1 flex flex-col items-center justify-between gap-3 rounded-2xl py-5 px-3 min-h-[180px]',
        'border transition-all duration-150',
        'select-none',
        disabled
          ? 'border-[#2a2a2a] bg-[#1a1a1a]/40 cursor-default'
          : 'border-[#333] bg-[#1f1f1f]/80 hover:border-[#22C55E]/40 hover:bg-[#22C55E]/5 active:scale-[0.98] active:bg-[#22C55E]/15 cursor-pointer',
      ].join(' ')}
    >
      <div className="flex flex-col items-center gap-1.5">
        <PoolBall position={pos} size={44} />
        <div className="font-[Barlow] font-semibold text-sm text-[#E8E2D6] text-center max-w-[110px] leading-tight">
          {firstName}
        </div>
      </div>
      <ScoreDisplay value={score} color={color} />
      {canScore && !raceComplete && (
        <div className="text-[10px] font-[Barlow] uppercase tracking-wider text-[#22C55E]/70 group-active:text-[#22C55E]">
          Tap to add point
        </div>
      )}
      {raceComplete && isWinnerSide && (
        <div className="text-[10px] font-[Barlow] uppercase tracking-wider text-[#22C55E]">
          Race won
        </div>
      )}
    </button>
  );
}

export type TableSideScoreboardProps = {
  match: Match;
  p1Name: string;
  p2Name: string;
  p1Pos: number;
  p2Pos: number;
  canScore: boolean;
  submitting: boolean;
  onAddPoint: (playerId: string) => void;
};

export function TableSideScoreboard({
  match,
  p1Name,
  p2Name,
  p1Pos,
  p2Pos,
  canScore,
  submitting,
  onAddPoint,
}: TableSideScoreboardProps) {
  const raceComplete = match.player1_score >= match.race_length || match.player2_score >= match.race_length;
  const totalGames = match.player1_score + match.player2_score;
  const progressPct = Math.min(100, (Math.max(match.player1_score, match.player2_score) / match.race_length) * 100);
  const disabled = !canScore || submitting || raceComplete;

  return (
    <GlassCard className="p-4 mb-5">
      <div className="flex items-stretch gap-3">
        <ScoreboardSide
          playerId={match.player1_id}
          name={p1Name}
          pos={p1Pos}
          score={match.player1_score}
          isWinnerSide={match.winner_id === match.player1_id}
          isLoserSide={match.winner_id != null && match.winner_id !== match.player1_id}
          canScore={canScore}
          raceComplete={raceComplete}
          disabled={disabled}
          onAddPoint={onAddPoint}
        />
        <div className="flex items-center font-[Bebas_Neue] text-2xl text-[#9CA3AF] px-1">VS</div>
        <ScoreboardSide
          playerId={match.player2_id}
          name={p2Name}
          pos={p2Pos}
          score={match.player2_score}
          isWinnerSide={match.winner_id === match.player2_id}
          isLoserSide={match.winner_id != null && match.winner_id !== match.player2_id}
          canScore={canScore}
          raceComplete={raceComplete}
          disabled={disabled}
          onAddPoint={onAddPoint}
        />
      </div>

      <div className="mt-5">
        <div className="flex justify-between text-xs text-[#9CA3AF] font-[Barlow] mb-1">
          <span>Race to {match.race_length}</span>
          <span>{totalGames} games played</span>
        </div>
        <div className="h-1.5 bg-[#333] rounded-full overflow-hidden">
          <div
            className="h-full bg-[#C62828] rounded-full transition-all duration-500"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    </GlassCard>
  );
}
