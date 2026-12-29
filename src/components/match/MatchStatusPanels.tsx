import { CheckCircle, Flag } from 'lucide-react';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import { CoachTip } from '../CoachTip';
import type { Match } from '../../types/database';

export type MatchStatusPanelsProps = {
  match: Match;
  amInMatch: boolean;
  isScorekeeper: boolean;
  scorekeeperName: string;
  hasSubmitted: boolean;
  isWinner: boolean;
  calledOff: boolean;
  p1Name: string;
  p2Name: string;
  submitting: boolean;
  submitError: string;
  canSubmitRaceResult: boolean;
  raceSubmissionReason: string;
  onStartMatch: () => void;
  onOpenSubmitResult: () => void;
  onOpenDispute: () => void;
};

export function MatchStatusPanels({
  match,
  amInMatch,
  isScorekeeper,
  scorekeeperName,
  hasSubmitted,
  isWinner,
  calledOff,
  p1Name,
  p2Name,
  submitting,
  submitError,
  canSubmitRaceResult,
  raceSubmissionReason,
  onStartMatch,
  onOpenSubmitResult,
  onOpenDispute,
}: MatchStatusPanelsProps) {
  return (
    <>
      {amInMatch && (
        <div className="space-y-3">
          {submitError && (
            <div className="text-[#EF4444] text-xs font-[Barlow] p-3 bg-[#EF4444]/10 rounded-lg border border-[#EF4444]/20">
              {submitError}
            </div>
          )}
          {match.status === 'in_progress' && !isScorekeeper && scorekeeperName && (
            <div className="text-[#F59E0B] text-xs font-[Barlow] p-3 bg-[#F59E0B]/10 rounded-lg border border-[#F59E0B]/20 flex items-center gap-1">
              {scorekeeperName} is keeping the score for this match.
              <CoachTip id="scorekeeper" size={12} />
            </div>
          )}
          {match.status === 'scheduled' && isScorekeeper && (
            <Button
              variant="primary"
              fullWidth
              size="lg"
              loading={submitting}
              onClick={onStartMatch}
            >
              🎱 Start Match
            </Button>
          )}
          {match.status === 'scheduled' && !isScorekeeper && scorekeeperName && (
            <div className="text-[#9CA3AF] text-xs font-[Barlow] p-3 bg-[#252525]/50 rounded-lg border border-[#333]">
              Waiting for {scorekeeperName} to start the match and keep score.
            </div>
          )}

          {/* Opponent submitted — needs confirmation from this player */}
          {match.status === 'submitted' && !hasSubmitted && (
            <GlassCard className="p-4 mb-1 border border-[#F59E0B]/40">
              <div className="flex items-start gap-3">
                <div className="text-2xl shrink-0">📋</div>
                <div>
                  <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm flex items-center gap-1">
                    Opponent submitted — your confirmation needed
                    <CoachTip id="confirm.result" size={12} />
                  </div>
                  <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-1">
                    Recorded score: {match.player1_score}–{match.player2_score}. Confirm it below, or tell us if it’s wrong.
                  </div>
                </div>
              </div>
            </GlassCard>
          )}

          {(match.status === 'in_progress' || match.status === 'submitted') && !hasSubmitted && (
            <div className="space-y-2">
              <Button
                variant="primary"
                fullWidth
                size="lg"
                disabled={!canSubmitRaceResult}
                onClick={onOpenSubmitResult}
              >
                <Flag size={18} /> {match.status === 'submitted' ? 'Confirm Result' : 'Submit Final Result'}
              </Button>
              {match.status === 'submitted' && (
                <Button
                  variant="secondary"
                  fullWidth
                  onClick={onOpenDispute}
                >
                  That score is wrong
                </Button>
              )}
              {raceSubmissionReason && (
                <div className="text-[#F59E0B] text-xs font-[Barlow] p-3 bg-[#F59E0B]/10 rounded-lg border border-[#F59E0B]/20">
                  {raceSubmissionReason}
                </div>
              )}
            </div>
          )}

          {hasSubmitted && match.status === 'submitted' && (
            <GlassCard className="p-4 text-center">
              <CheckCircle size={32} className="text-[#22C55E] mx-auto mb-2" />
              <div className="font-[Barlow] font-semibold text-[#E8E2D6]">Result submitted!</div>
              <div className="text-[#9CA3AF] text-sm font-[Barlow] mt-1">
                Waiting for your opponent to confirm…
              </div>
            </GlassCard>
          )}

          {(match.status === 'confirmed' || (match.status === 'resolved' && !calledOff)) && (
            <GlassCard className="p-6 text-center">
              <div className="text-5xl mb-3">{isWinner ? '🏆' : '😤'}</div>
              <div className="font-[Bebas_Neue] text-4xl" style={{ color: isWinner ? '#22C55E' : '#EF4444' }}>
                {isWinner ? 'Victory!' : 'Defeat'}
              </div>
              <div className="text-[#9CA3AF] font-[Barlow] text-sm mt-2">
                Final: {match.player1_score}–{match.player2_score}
              </div>
            </GlassCard>
          )}

          {calledOff && (
            <GlassCard className="p-4 text-center">
              <div className="font-[Barlow] font-semibold text-[#E8E2D6]">Match called off</div>
              <div className="text-[#9CA3AF] text-sm font-[Barlow] mt-1">
                It wasn’t played, so it doesn’t count as a win or a loss.
              </div>
            </GlassCard>
          )}

          {match.status === 'disputed' && (
            <GlassCard className="p-4">
              <div className="text-[#EF4444] font-[Barlow] font-semibold mb-1">⚠️ Result Disputed</div>
              <div className="text-[#9CA3AF] text-sm font-[Barlow]">
                The submitted scores don't match. An admin will review and resolve this match.
              </div>
            </GlassCard>
          )}
        </div>
      )}

      {!amInMatch && (match.status === 'confirmed' || (match.status === 'resolved' && !calledOff)) && match.winner_id && (
        <GlassCard className="p-4 text-center">
          <div className="font-[Bebas_Neue] text-2xl text-[#22C55E]">
            Winner: {match.winner_id === match.player1_id ? p1Name : p2Name}
          </div>
          <div className="text-[#9CA3AF] font-[Barlow] text-sm mt-1">
            Final: {match.player1_score}–{match.player2_score}
          </div>
        </GlassCard>
      )}

      {!amInMatch && calledOff && (
        <GlassCard className="p-4 text-center">
          <div className="font-[Barlow] font-semibold text-[#E8E2D6]">Match called off</div>
          <div className="text-[#9CA3AF] text-sm font-[Barlow] mt-1">
            It wasn’t played, so it doesn’t count as a win or a loss.
          </div>
        </GlassCard>
      )}
    </>
  );
}
