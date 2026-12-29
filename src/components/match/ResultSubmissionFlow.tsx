import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle } from 'lucide-react';
import { PoolBall } from '../PoolBall';
import { Button } from '../Button';
import { PaymentSelectionStep } from './PaymentSelectionStep';
import type { Match } from '../../types/database';
import type { PaymentMethod } from '../../lib/paymentMethods';

export type SubmitStep = 'winner' | 'dispute' | 'payment' | null;

export type ResultSubmissionFlowProps = {
  match: Match;
  p1Name: string;
  p2Name: string;
  p1Pos: number;
  p2Pos: number;
  submitStep: SubmitStep;
  onChangeStep: (step: SubmitStep) => void;
  disputing: boolean;
  submitting: boolean;
  submitError: string;
  raceWinnerId: string | null;
  raceWinnerName: string;
  raceSubmissionReason: string;
  submittedWinner: string | null;
  onSelectWinner: (playerId: string) => void;
  claimP1: string;
  claimP2: string;
  onChangeClaimP1: (val: string) => void;
  onChangeClaimP2: (val: string) => void;
  claimProblem: string | null;
  paymentMethod: PaymentMethod | null;
  onSelectPaymentMethod: (method: PaymentMethod) => void;
  onSubmitResult: () => void;
};

export function ResultSubmissionFlow({
  match,
  p1Name,
  p2Name,
  p1Pos,
  p2Pos,
  submitStep,
  onChangeStep,
  disputing,
  submitting,
  submitError,
  raceWinnerId,
  raceWinnerName,
  raceSubmissionReason,
  submittedWinner,
  onSelectWinner,
  claimP1,
  claimP2,
  onChangeClaimP1,
  onChangeClaimP2,
  claimProblem,
  paymentMethod,
  onSelectPaymentMethod,
  onSubmitResult,
}: ResultSubmissionFlowProps) {
  return (
    <AnimatePresence>
      {submitStep && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }}
          onClick={() => { if (!submitting) onChangeStep(null); }}
        >
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 35 }}
            className="glass-card p-6 w-full max-w-sm"
            onClick={(e) => e.stopPropagation()}
          >
            {submitStep === 'winner' && (
              <>
                <h2 className="font-[Bebas_Neue] text-2xl text-[#E8E2D6] mb-2">Who Won?</h2>
                <p className="text-[#9CA3AF] text-sm font-[Barlow] mb-5">
                  Final score: {match.player1_score}–{match.player2_score}
                </p>
                {raceWinnerName && (
                  <div className="text-[#22C55E] text-xs font-[Barlow] p-3 mb-3 bg-[#22C55E]/10 rounded-lg border border-[#22C55E]/20">
                    {raceWinnerName} is auto-selected because they reached the race length.
                  </div>
                )}
                {raceSubmissionReason && (
                  <div className="text-[#F59E0B] text-xs font-[Barlow] p-3 mb-3 bg-[#F59E0B]/10 rounded-lg border border-[#F59E0B]/20">
                    {raceSubmissionReason}
                  </div>
                )}
                <div className="space-y-3 mb-5">
                  {[
                    { id: match.player1_id, name: p1Name, score: match.player1_score, pos: p1Pos },
                    { id: match.player2_id, name: p2Name, score: match.player2_score, pos: p2Pos },
                  ].map((p) => {
                    const isValidWinner = p.id === raceWinnerId;
                    const selected = submittedWinner === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={!isValidWinner}
                        onClick={() => {
                          if (isValidWinner) onSelectWinner(p.id);
                        }}
                        className={[
                          'w-full flex items-center gap-3 p-4 rounded-xl border transition-all',
                          selected
                            ? 'border-[#22C55E] bg-[#22C55E]/10'
                            : 'border-[#333] bg-[#252525]/50',
                          !isValidWinner ? 'opacity-55 cursor-not-allowed' : '',
                        ].join(' ')}
                      >
                        <PoolBall position={p.pos} size={36} />
                        <div className="flex-1 text-left">
                          <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm">{p.name}</div>
                          <div className="text-[#9CA3AF] text-xs font-[Azeret_Mono]">{p.score} games</div>
                          {!isValidWinner && (
                            <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-1">
                              Winner must reach {match.race_length}.
                            </div>
                          )}
                        </div>
                        {selected && <CheckCircle size={20} className="text-[#22C55E]" />}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" fullWidth onClick={() => onChangeStep(null)}>Cancel</Button>
                  <Button
                    variant="primary"
                    fullWidth
                    disabled={submittedWinner !== raceWinnerId}
                    onClick={() => onChangeStep('payment')}
                  >
                    Next →
                  </Button>
                </div>
              </>
            )}

            {submitStep === 'dispute' && (
              <>
                <h2 className="font-[Bebas_Neue] text-2xl text-[#E8E2D6] mb-2">What Was the Score?</h2>
                <p className="text-[#9CA3AF] text-sm font-[Barlow] mb-5">
                  Your opponent recorded {match.player1_score}–{match.player2_score}. Enter the score you have. An admin will see both and decide.
                </p>
                <div className="space-y-3 mb-4">
                  {[
                    { id: match.player1_id, name: p1Name, value: claimP1, set: onChangeClaimP1 },
                    { id: match.player2_id, name: p2Name, value: claimP2, set: onChangeClaimP2 },
                  ].map((p) => (
                    <label key={p.id} className="flex items-center gap-3 text-[#E8E2D6] text-sm font-[Barlow] font-semibold">
                      <span className="flex-1 min-w-0 truncate">{p.name}</span>
                      <input
                        aria-label={`${p.name} score`}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={match.race_length}
                        value={p.value}
                        onChange={(e) => p.set(e.target.value)}
                        className="w-20 px-3 py-2.5 rounded-lg bg-[#252525] border border-[#333] text-center text-base font-[Azeret_Mono] focus:outline-none focus:border-[#C62828]"
                      />
                    </label>
                  ))}
                </div>
                {claimP1 !== '' && claimP2 !== '' && claimProblem && (
                  <p role="alert" className="text-[#F59E0B] text-xs font-[Barlow] mb-4">{claimProblem}</p>
                )}
                <div className="flex gap-2">
                  <Button variant="ghost" fullWidth onClick={() => onChangeStep(null)}>Cancel</Button>
                  <Button variant="primary" fullWidth disabled={!!claimProblem} onClick={() => onChangeStep('payment')}>
                    Next →
                  </Button>
                </div>
              </>
            )}

            {submitStep === 'payment' && (
              <PaymentSelectionStep
                paymentMethod={paymentMethod}
                onSelectPaymentMethod={onSelectPaymentMethod}
                disputing={disputing}
                submitting={submitting}
                submitError={submitError}
                onBack={() => onChangeStep(disputing ? 'dispute' : 'winner')}
                onSubmit={onSubmitResult}
              />
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
