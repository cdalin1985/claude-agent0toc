import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ChevronLeft, Undo2, CalendarPlus } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuthStore } from '../stores/authStore';
import { useRankings } from '../hooks/useRankings';
import { LIVE_MATCH_POLL_MS } from '../lib/polling';
import { QueryError } from '../components/QueryError';
import { Badge } from '../components/Badge';
import { CommentsSection } from '../components/CommentsSection';
import { TableSideScoreboard } from '../components/match/ScoreboardCard';
import { MatchStatusPanels } from '../components/match/MatchStatusPanels';
import { ResultSubmissionFlow, type SubmitStep } from '../components/match/ResultSubmissionFlow';
import { formatDateTime } from '../utils/time';
import { isCalledOff, scoreClaimProblem } from '../lib/matchOutcome';
import { downloadMatchIcs } from '../lib/ics';
import type { Match } from '../types/database';
import {
  PAYMENT_METHODS,
  isPaymentMethodAvailable,
  type PaymentMethod,
} from '../lib/paymentMethods';

type LastScoreAction = {
  prevPlayer1Score: number;
  prevPlayer2Score: number;
  prevPlayer1Submitted: boolean;
  prevPlayer2Submitted: boolean;
};

export default function MatchPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { player } = useAuthStore();
  const { data: rankings = [] } = useRankings();
  const [submitting, setSubmitting] = useState(false);
  const [submitStep, setSubmitStep] = useState<SubmitStep>(null);
  // Set only while the second player is reporting a different score. The first
  // result is locked by then, so their numbers go in as their own submission and
  // submit-result turns the mismatch into a dispute for an admin.
  const [disputing, setDisputing] = useState(false);
  const [claimP1, setClaimP1] = useState('');
  const [claimP2, setClaimP2] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submittedWinner, setSubmittedWinner] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(null);
  const [lastScoreAction, setLastScoreAction] = useState<LastScoreAction | null>(null);
  const [undoing, setUndoing] = useState(false);

  const { data: match, isLoading, isError, refetch, isRefetching } = useQuery<Match>({
    queryKey: ['match', id],
    queryFn: async () => {
      // id may be either a match UUID (from MatchesPage) or a challenge UUID (from ChallengesPage)
      const { data, error } = await supabase
        .from('matches')
        .select('*')
        .or(`id.eq.${id},challenge_id.eq.${id}`)
        .single();
      if (error) throw error;
      return data;
    },
    enabled: !!id,
    // Both players sit on this screen for the length of a race. Realtime
    // invalidates ['match'] on every matches write, so the score moves as it is
    // entered; this is the backstop, not the mechanism. At 5 seconds it was
    // 720 requests an hour per player watching a single match.
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === 'confirmed' || status === 'resolved') return false;
      return LIVE_MATCH_POLL_MS;
    },
  });

  // Only take over the screen when we have nothing cached — a failed
  // background refetch mid-match keeps showing the last known scoreboard.
  if (isError && !match) {
    return (
      <div className="min-h-screen px-4 pt-4">
        <button onClick={() => navigate(-1)} className="flex items-center gap-1 text-[#9CA3AF] p-2 -ml-2 mb-4">
          <ChevronLeft size={18} /> Back
        </button>
        <QueryError
          message="Couldn't load this match. Check your signal and try again."
          onRetry={() => refetch()}
          retrying={isRefetching}
        />
      </div>
    );
  }

  if (isLoading || !match) {
    return (
      <div className="min-h-screen px-4 pt-4 space-y-4">
        <div className="skeleton h-8 w-24" />
        <div className="skeleton h-64 rounded-xl" />
        <div className="skeleton h-40 rounded-xl" />
      </div>
    );
  }

  const isPlayer1 = match.player1_id === player?.id;
  const isPlayer2 = match.player2_id === player?.id;
  const amInMatch = isPlayer1 || isPlayer2;

  const p1Name = rankings.find((r) => r.player.id === match.player1_id)?.player.full_name ?? 'Player 1';
  const p2Name = rankings.find((r) => r.player.id === match.player2_id)?.player.full_name ?? 'Player 2';
  const p1Pos = rankings.find((r) => r.player.id === match.player1_id)?.ranking.position ?? 1;
  const p2Pos = rankings.find((r) => r.player.id === match.player2_id)?.ranking.position ?? 2;
  const player1ReachedRace = match.player1_score >= match.race_length;
  const player2ReachedRace = match.player2_score >= match.race_length;
  const raceWinnerId = player1ReachedRace !== player2ReachedRace
    ? player1ReachedRace ? match.player1_id : match.player2_id
    : null;
  const raceSubmissionReason = !player1ReachedRace && !player2ReachedRace
    ? `Race to ${match.race_length}: a player must reach ${match.race_length} games before submitting.`
    : !raceWinnerId
    ? 'Only one player can be at the race length. Adjust the score before submitting.'
    : '';
  const canSubmitRaceResult = raceWinnerId !== null && raceSubmissionReason === '';
  const raceWinnerName = raceWinnerId === match.player1_id ? p1Name : raceWinnerId === match.player2_id ? p2Name : '';
  // Empty boxes are "not entered yet", not zero: Number('') is 0.
  const claimProblem = claimP1 === '' || claimP2 === ''
    ? 'Enter both scores.'
    : scoreClaimProblem(
        { player1: Number(claimP1), player2: Number(claimP2) },
        match.race_length,
        { player1: match.player1_score, player2: match.player2_score },
      );

  const callFn = async (path: string, body: object) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Session expired — please log in again.');
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(body),
    });
    let json: { error?: string } & Record<string, unknown>;
    try {
      json = await res.json();
    } catch {
      throw new Error(`Unexpected server response (${res.status})`);
    }
    // Throw rather than return a failure: every caller already wraps this in a
    // try/catch that surfaces e.message, so one check here makes all of them
    // correct — including the score buttons, where a silently failed update
    // would leave the scoreboard showing a point the server never recorded.
    if (!res.ok || json.error) {
      throw new Error(typeof json.error === 'string' ? json.error : `Request failed (${res.status})`);
    }
    return json;
  };

  const sendScore = async (p1Score: number, p2Score: number) => {
    const queryKey = ['match', id];
    await qc.cancelQueries({ queryKey });
    const previousMatch = qc.getQueryData<Match | null>(queryKey);
    qc.setQueryData<Match | null>(queryKey, (current) => (
      current ? { ...current, player1_score: p1Score, player2_score: p2Score } : current
    ));
    try {
      await callFn('update-match-score', {
        match_id: match.id,
        my_score: isPlayer1 ? p1Score : p2Score,
        opponent_score: isPlayer1 ? p2Score : p1Score,
      });
    } catch (err) {
      qc.setQueryData<Match | null>(queryKey, previousMatch);
      throw err;
    } finally {
      qc.invalidateQueries({ queryKey });
    }
  };

  const handleAddPoint = async (winnerId: string) => {
    // `undoing` matters as much as `submitting`. update-match-score writes
    // ABSOLUTE scores with no expected-previous guard, so concurrent writes are
    // last-write-wins: a scorekeeper who taps Undo, sees nothing happen on slow
    // wifi, and taps a player's side to fix it by hand can have the add-point
    // land second and silently re-apply the point the undo removed. The score
    // decides the match, the ranking move and the ledger entry.
    if (!amInMatch || submitting || undoing) return;
    const snapshot: LastScoreAction = {
      prevPlayer1Score: match.player1_score,
      prevPlayer2Score: match.player2_score,
      prevPlayer1Submitted: match.player1_submitted,
      prevPlayer2Submitted: match.player2_submitted,
    };
    const newP1 = winnerId === match.player1_id ? match.player1_score + 1 : match.player1_score;
    const newP2 = winnerId === match.player2_id ? match.player2_score + 1 : match.player2_score;

    setSubmitting(true);
    setSubmitError('');
    try {
      await sendScore(newP1, newP2);
      setLastScoreAction(snapshot);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Score update failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndoLastPoint = async () => {
    if (!lastScoreAction || undoing) return;
    setUndoing(true);
    setSubmitError('');
    try {
      await sendScore(lastScoreAction.prevPlayer1Score, lastScoreAction.prevPlayer2Score);
      setLastScoreAction(null);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Undo failed.');
    } finally {
      setUndoing(false);
    }
  };

  const handleStartMatch = async () => {
    setSubmitting(true);
    setSubmitError('');
    try {
      await callFn('update-match-score', { match_id: match.id, my_score: 0, opponent_score: 0 });
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Failed to start match.');
    } finally {
      setSubmitting(false);
    }
    qc.invalidateQueries({ queryKey: ['match', id] });
  };

  const handleSubmitResult = async () => {
    const claim = { player1: Number(claimP1), player2: Number(claimP2) };
    if (disputing && claimProblem) {
      setSubmitError(claimProblem);
      return;
    }
    const finalScore = disputing ? claim : { player1: match.player1_score, player2: match.player2_score };
    const winnerId = disputing
      ? (claim.player1 > claim.player2 ? match.player1_id : match.player2_id)
      : raceWinnerId;
    if (!winnerId) {
      setSubmitError(raceSubmissionReason || 'Complete the race before submitting.');
      return;
    }
    if (!disputing && submittedWinner !== winnerId) {
      setSubmittedWinner(winnerId);
      setSubmitError(`${raceWinnerName} is the valid winner for this score.`);
      return;
    }
    if (!paymentMethod) return;
    const selectedPayment = PAYMENT_METHODS.find((method) => method.id === paymentMethod);
    if (!selectedPayment || !isPaymentMethodAvailable(selectedPayment)) {
      setSubmitError('Choose cash envelope or a configured digital payment link.');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      const json = await callFn('submit-result', {
        match_id: match.id,
        winner_id: winnerId,
        final_score_player1: finalScore.player1,
        final_score_player2: finalScore.player2,
        payment_method: paymentMethod,
      });
      if (json.error) { setSubmitError(json.error); return; }
      setSubmitStep(null);
      setLastScoreAction(null);
      qc.invalidateQueries({ queryKey: ['match', id] });
      qc.invalidateQueries({ queryKey: ['rankings'] });
      qc.invalidateQueries({ queryKey: ['matches'] });
      qc.invalidateQueries({ queryKey: ['home-action-matches'] });
      qc.invalidateQueries({ queryKey: ['home-pending-challenges'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['activity-feed'] });
      qc.invalidateQueries({ queryKey: ['treasury'] });
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Result submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const calledOff = isCalledOff(match);
  const hasSubmitted = (isPlayer1 && match.player1_submitted) || (isPlayer2 && match.player2_submitted);
  const isWinner = match.winner_id === player?.id;
  // Single scoreboard: whoever taps "Start Match" first becomes the scorekeeper.
  // Before that, either participant may start; once claimed, only the
  // recorded initiator keeps score. Older matches without an initiator stay
  // open to either participant.
  const isScorekeeper = !match.initiated_by_player_id || match.initiated_by_player_id === player?.id;
  const scorekeeperName = match.initiated_by_player_id === match.player1_id ? p1Name
    : match.initiated_by_player_id === match.player2_id ? p2Name : '';
  const canScore = match.status === 'in_progress' && amInMatch && !hasSubmitted && isScorekeeper;
  const showUndo = canScore && lastScoreAction !== null;

  return (
    <div className="min-h-screen px-4 pt-4 pb-8">
      {/*
        No h1 on this screen either -- the first heading was an h2 for "Who
        Won?", part-way down the scoring flow. Visually hidden for the same
        reason as HomePage: the screen already announces itself through the
        header and the route title, and this is a structural gap, not a visual
        one.
      */}
      <h1 className="sr-only">Match</h1>

      <button onClick={() => navigate(-1)} className="flex items-center gap-1 text-[#9CA3AF] p-2 -ml-2 mb-4">
        <ChevronLeft size={18} /> Back
      </button>

      <div className="text-center mb-5">
        <Badge variant={calledOff ? 'default' : match.status === 'confirmed' ? 'win' : match.status === 'disputed' ? 'loss' : 'pending'}>
          {calledOff ? 'CALLED OFF' : match.status.replace('_', ' ').toUpperCase()}
        </Badge>
        <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-2">
          {match.discipline} · Race to {match.race_length}
        </div>
        <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-1">
          {formatDateTime(match.scheduled_at)} @ {match.venue}
        </div>
        {match.status === 'scheduled' && match.scheduled_at && (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={() =>
                downloadMatchIcs({
                  id: match.id,
                  player1Name: p1Name,
                  player2Name: p2Name,
                  discipline: match.discipline,
                  raceLength: match.race_length,
                  venue: match.venue,
                  scheduledAt: match.scheduled_at,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-[Barlow] font-medium bg-[#252525]/80 text-[#E8E2D6] border border-[#333] hover:border-[#C62828]/50 transition-colors"
            >
              <CalendarPlus size={14} aria-hidden="true" />
              Add to Calendar (.ics)
            </button>
          </div>
        )}
      </div>

      <TableSideScoreboard
        match={match}
        p1Name={p1Name}
        p2Name={p2Name}
        p1Pos={p1Pos}
        p2Pos={p2Pos}
        canScore={canScore}
        // One in-flight flag covering every score mutation, so the buttons are
        // not live during an undo.
        submitting={submitting || undoing}
        onAddPoint={handleAddPoint}
      />

      {showUndo && (
        <button
          type="button"
          onClick={handleUndoLastPoint}
          disabled={undoing}
          className="w-full flex items-center justify-center gap-2 py-2.5 mb-5 rounded-xl bg-[#252525]/80 border border-[#333] text-[#E8E2D6] text-sm font-[Barlow] active:scale-[0.98] transition-transform disabled:opacity-50"
        >
          <Undo2 size={16} />
          {undoing ? 'Undoing…' : 'Undo last point'}
        </button>
      )}

      <MatchStatusPanels
        match={match}
        amInMatch={amInMatch}
        isScorekeeper={isScorekeeper}
        scorekeeperName={scorekeeperName}
        hasSubmitted={hasSubmitted}
        isWinner={isWinner}
        calledOff={calledOff}
        p1Name={p1Name}
        p2Name={p2Name}
        submitting={submitting}
        submitError={submitError}
        canSubmitRaceResult={canSubmitRaceResult}
        raceSubmissionReason={raceSubmissionReason}
        onStartMatch={handleStartMatch}
        onOpenSubmitResult={() => {
          if (!canSubmitRaceResult) {
            setSubmitError(raceSubmissionReason);
            return;
          }
          setSubmittedWinner(raceWinnerId);
          setPaymentMethod(null);
          setDisputing(false);
          setSubmitStep('winner');
          setSubmitError('');
        }}
        onOpenDispute={() => {
          setClaimP1('');
          setClaimP2('');
          setPaymentMethod(null);
          setDisputing(true);
          setSubmitStep('dispute');
          setSubmitError('');
        }}
      />

      <CommentsSection
        targetType="match"
        targetId={match.id}
        title="Match Comments"
      />

      <ResultSubmissionFlow
        match={match}
        p1Name={p1Name}
        p2Name={p2Name}
        p1Pos={p1Pos}
        p2Pos={p2Pos}
        submitStep={submitStep}
        onChangeStep={setSubmitStep}
        disputing={disputing}
        submitting={submitting}
        submitError={submitError}
        raceWinnerId={raceWinnerId}
        raceWinnerName={raceWinnerName}
        raceSubmissionReason={raceSubmissionReason}
        submittedWinner={submittedWinner}
        onSelectWinner={setSubmittedWinner}
        claimP1={claimP1}
        claimP2={claimP2}
        onChangeClaimP1={setClaimP1}
        onChangeClaimP2={setClaimP2}
        claimProblem={claimProblem}
        paymentMethod={paymentMethod}
        onSelectPaymentMethod={setPaymentMethod}
        onSubmitResult={handleSubmitResult}
      />
    </div>
  );
}
