import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { sendPush } from '../_shared/sendPush.ts';
import { MATCH_FEE_CENTS } from '../_shared/fees.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };

type PaymentMethod = 'cash_envelope' | 'paypal' | 'cash_app' | 'venmo';

const PAYMENT_METHODS: PaymentMethod[] = ['cash_envelope', 'paypal', 'cash_app', 'venmo'];
const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash_envelope: 'Cash envelope',
  paypal: 'PayPal',
  cash_app: 'Cash App',
  venmo: 'Venmo',
};

type SubmittedResult = {
  winnerId: string | null;
  player1Score: number | null;
  player2Score: number | null;
};

type CompleteSubmittedResult = {
  winnerId: string;
  player1Score: number;
  player2Score: number;
};

type MatchFeePayer = {
  player_id: string;
  player_name: string;
  payment_method: PaymentMethod;
};

function normalizePayment(value: unknown): PaymentMethod | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return null;
  return PAYMENT_METHODS.includes(value as PaymentMethod) ? (value as PaymentMethod) : null;
}

function getPlayerSubmission(match: Record<string, unknown>, playerNumber: 1 | 2): SubmittedResult {
  return {
    winnerId: match[`player${playerNumber}_submitted_winner_id`] as string | null,
    player1Score: match[`player${playerNumber}_submitted_player1_score`] as number | null,
    player2Score: match[`player${playerNumber}_submitted_player2_score`] as number | null,
  };
}

function isCompleteSubmission(submission: SubmittedResult): submission is CompleteSubmittedResult {
  return Boolean(submission.winnerId)
    && Number.isInteger(submission.player1Score)
    && Number.isInteger(submission.player2Score);
}

function submissionsMatch(player1Submission: SubmittedResult, player2Submission: SubmittedResult): boolean {
  return player1Submission.winnerId === player2Submission.winnerId
    && player1Submission.player1Score === player2Submission.player1Score
    && player1Submission.player2Score === player2Submission.player2Score;
}

function validateFinalScore(
  winnerId: string,
  player1Id: string,
  player2Id: string,
  finalScorePlayer1: number,
  finalScorePlayer2: number,
  raceTarget: number,
): string | null {
  if (!Number.isInteger(finalScorePlayer1) || !Number.isInteger(finalScorePlayer2) || finalScorePlayer1 < 0 || finalScorePlayer2 < 0) {
    return 'Scores must be non-negative whole numbers.';
  }
  if (finalScorePlayer1 > raceTarget || finalScorePlayer2 > raceTarget) {
    return 'Score cannot exceed race length.';
  }
  if (finalScorePlayer1 === finalScorePlayer2) {
    return 'Tie not possible. Select the player who reached the race length.';
  }
  if (![player1Id, player2Id].includes(winnerId)) {
    return 'Winner must be one of the match players.';
  }

  const winnerScore = winnerId === player1Id ? finalScorePlayer1 : finalScorePlayer2;
  const loserScore = winnerId === player1Id ? finalScorePlayer2 : finalScorePlayer1;
  if (winnerScore < raceTarget) return `Winner must reach race length ${raceTarget}.`;
  if (loserScore >= raceTarget) return 'Only the winner can reach the race length.';
  return null;
}

async function recordMatchFeePayments(
  supabase: ReturnType<typeof createClient>,
  matchId: string,
  actorProfileId: string,
  payers: MatchFeePayer[],
): Promise<void> {
  if (payers.length === 0) return;

  const shortMatch = matchId.slice(0, 8);
  const rows = payers.map((payer) => ({
    entry_type: 'credit',
    // The constant, not a literal. metadata.amount_cents already used
    // MATCH_FEE_CENTS, so raising the fee would have moved the metadata and
    // left every ledger row still charging $5 -- a discrepancy inside the same
    // row, in the table the league audits.
    amount_cents: MATCH_FEE_CENTS,
    description: `Match fee · ${payer.player_name} · ${PAYMENT_METHOD_LABELS[payer.payment_method]} · match ${shortMatch}`,
    created_by: actorProfileId,
    source_type: 'match_fee',
    source_id: matchId,
    player_id: payer.player_id,
    metadata: {
      match_id: matchId,
      player_id: payer.player_id,
      player_name: payer.player_name,
      payment_method: payer.payment_method,
      amount_cents: MATCH_FEE_CENTS,
    },
  }));

  for (const row of rows) {
    const { error } = await supabase.from('treasury_ledger').insert(row);
    if (!error) continue;
    // 23505 = unique_violation (idempotent retry); anything else is a real failure.
    if ((error as { code?: string }).code !== '23505') {
      throw error;
    }
  }
}

// Records the $5 match fee for each player who attached a payment method to
// the match, regardless of whether the match is heading to confirmed or
// disputed. Called from both paths so admin dispute resolution doesn't have
// to chase down payment methods after the fact.
async function recordSubmittedMatchFees(
  supabase: ReturnType<typeof createClient>,
  match: Record<string, unknown>,
  actorProfileId: string,
): Promise<void> {
  const matchId = match.id as string;
  const player1Id = match.player1_id as string;
  const player2Id = match.player2_id as string;
  const player1PaymentMethod = normalizePayment(match.player1_payment_method);
  const player2PaymentMethod = normalizePayment(match.player2_payment_method);

  if (!player1PaymentMethod && !player2PaymentMethod) return;

  const [{ data: p1Player }, { data: p2Player }] = await Promise.all([
    supabase.from('players').select('full_name').eq('id', player1Id).single(),
    supabase.from('players').select('full_name').eq('id', player2Id).single(),
  ]);

  const payers: MatchFeePayer[] = [];
  if (player1PaymentMethod) {
    payers.push({
      player_id: player1Id,
      player_name: p1Player?.full_name ?? 'Player 1',
      payment_method: player1PaymentMethod,
    });
  }
  if (player2PaymentMethod) {
    payers.push({
      player_id: player2Id,
      player_name: p2Player?.full_name ?? 'Player 2',
      payment_method: player2PaymentMethod,
    });
  }

  if (payers.length === 0) return;

  await recordMatchFeePayments(supabase, matchId, actorProfileId, payers);

  const { data: existingEntries } = await supabase
    .from('activity_feed')
    .select('actor_player_id')
    .eq('event_type', 'match_fee_recorded')
    .in('actor_player_id', payers.map((payer) => payer.player_id))
    .ilike('detail', `%${matchId.slice(0, 8)}%`);
  const alreadyRecorded = new Set((existingEntries ?? []).map((row: { actor_player_id: string }) => row.actor_player_id));

  const newEntries = payers
    .filter((payer) => !alreadyRecorded.has(payer.player_id))
    .map((payer) => ({
      event_type: 'match_fee_recorded',
      headline: `${payer.player_name} paid the $5 match fee · ${PAYMENT_METHOD_LABELS[payer.payment_method]}`,
      detail: `Match ${matchId.slice(0, 8)} · credited to league treasury`,
      actor_player_id: payer.player_id,
    }));
  if (newEntries.length > 0) {
    await supabase.from('activity_feed').insert(newEntries);
  }
}

type RankChange = { winnerOld: number; winnerNew: number; loserOld: number; loserNew: number };

/** What confirm_match_result returns. `applied: false` means another request already settled the match. */
type ConfirmOutcome =
  | { applied: false; status: string }
  | {
    applied: true;
    winnerId: string;
    loserId: string;
    winnerScore: number;
    loserScore: number;
    /** Null when the higher seed defended and nobody moved. */
    rankChange: RankChange | null;
  };

async function checkRank1Compliance(supabase: ReturnType<typeof createClient>) {
  const { data: settings } = await supabase
    .from('league_settings')
    .select('rank1_enforcement_paused')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (settings?.rank1_enforcement_paused) return;

  const { data: rank1 } = await supabase.from('rankings').select('player_id, rank1_since').eq('position', 1).single();
  if (!rank1 || !rank1.rank1_since) return;

  const rank1Since = new Date(rank1.rank1_since);
  const now = new Date();
  const daysSince = (now.getTime() - rank1Since.getTime()) / (1000 * 3600 * 24);

  const { data: top5Matches, error: top5Error } = await supabase.rpc('count_rank1_top5_matches', {
    p_rank1_player_id: rank1.player_id,
    p_since: rank1.rank1_since,
  });
  if (top5Error) {
    console.error(`[submit-result] rank1 top-5 count failed: ${top5Error.message}`);
    return;
  }

  const matchCount = Number(top5Matches ?? 0);

  if (matchCount < 2 && daysSince >= 30) {
    const { data: rank1Player } = await supabase.from('players').select('id, full_name').eq('id', rank1.player_id).single();
    const { data: targetRank, error: penaltyError } = await supabase.rpc('apply_rank1_penalty', { p_player_id: rank1.player_id });
    if (penaltyError || !targetRank) return;
    if (rank1Player) {
      await supabase.from('notifications').insert({ player_id: rank1Player.id, type: 'rank1_penalty', title: '📉 Rank 1 obligation not met', body: `You did not play a top-5 opponent twice in your 30-day window. You have been moved to #${targetRank}.`, reference_type: 'ranking' });
    }
    await supabase.from('activity_feed').insert({ event_type: 'rank1_penalty', headline: `${rank1Player?.full_name} was moved to #${targetRank} for failing the #1 top-5 obligation.`, actor_player_id: rank1.player_id });
  } else if (matchCount >= 2) {
    await supabase.from('rankings').update({ rank1_since: new Date().toISOString() }).eq('player_id', rank1.player_id);
  }
}

/** Moves a submitted match to disputed. False when another request already settled it. */
async function claimAsDisputed(supabase: ReturnType<typeof createClient>, matchId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('matches')
    .update({ status: 'disputed' })
    .eq('id', matchId)
    .eq('status', 'submitted')
    .select('id');
  if (error) throw error;
  return Boolean(data?.length);
}

/**
 * Tells everyone about a match that is already confirmed.
 *
 * Runs after the result is committed, so nothing here may fail the request: the
 * player would be told to try again for a result that already counted. Each step
 * logs its own failure and the rest still run.
 */
async function announceConfirmedResult(
  supabase: ReturnType<typeof createClient>,
  matchId: string,
  { winnerId, loserId, winnerScore, loserScore, rankChange }: Extract<ConfirmOutcome, { applied: true }>,
): Promise<void> {
  const step = async (name: string, run: () => PromiseLike<{ error: { message: string } | null } | void>) => {
    try {
      const result = await run();
      if (result?.error) throw new Error(result.error.message);
    } catch (e) {
      console.error(`[submit-result] match ${matchId} is confirmed, but ${name} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const [wp, lp] = await Promise.all([
    supabase.from('players').select('full_name').eq('id', winnerId).single(),
    supabase.from('players').select('full_name').eq('id', loserId).single(),
  ]);

  await step('notifying the players', () => supabase.from('notifications').insert([
    { player_id: winnerId, type: 'result_confirmed', title: '🏆 Match confirmed — Victory!', body: `Final: ${winnerScore}–${loserScore}`, reference_id: matchId, reference_type: 'match' },
    { player_id: loserId, type: 'result_confirmed', title: '📊 Match confirmed', body: `Final: ${winnerScore}–${loserScore}`, reference_id: matchId, reference_type: 'match' },
  ]));
  await Promise.all([
    sendPush(supabase, winnerId, '🏆 Match confirmed — Victory!', `Final: ${winnerScore}–${loserScore}`, `/match/${matchId}`, 'result_confirmed'),
    sendPush(supabase, loserId, '📊 Match confirmed', `Final: ${winnerScore}–${loserScore}`, `/match/${matchId}`, 'result_confirmed'),
  ]);
  await step('the activity feed entry', () => supabase.from('activity_feed').insert({ event_type: 'match_confirmed', headline: `${wp.data?.full_name} def. ${lp.data?.full_name} · ${winnerScore}–${loserScore}`, actor_player_id: winnerId }));

  // Report any ranking movement to the League Journal.
  if (rankChange) {
    await step('the ranking feed entries', () => supabase.from('activity_feed').insert([
      {
        event_type: 'rank_change',
        headline: `${wp.data?.full_name} climbed to #${rankChange.winnerNew} (from #${rankChange.winnerOld})`,
        detail: 'Moved up after a match win',
        actor_player_id: winnerId,
      },
      {
        event_type: 'rank_change',
        headline: `${lp.data?.full_name} moved to #${rankChange.loserNew} (from #${rankChange.loserOld})`,
        detail: 'Adjusted after a match loss',
        actor_player_id: loserId,
      },
    ]));
  }

  await step('the Rank #1 obligation check', () => checkRank1Compliance(supabase));
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
    const { data: { user } } = await supabase.auth.getUser(req.headers.get('Authorization')?.replace('Bearer ', ''));
    if (!user) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: cors });

    const { match_id, winner_id, final_score_player1, final_score_player2, payment_method } = await req.json();
    const normalizedPayment = normalizePayment(payment_method);
    if (payment_method != null && payment_method !== '' && normalizedPayment === null) return new Response(JSON.stringify({ error: 'Invalid payment method.' }), { status: 400, headers: cors });

    const { data: match } = await supabase.from('matches').select('*').eq('id', match_id).single();
    if (!match) return new Response(JSON.stringify({ error: 'Match not found.' }), { status: 404, headers: cors });
    if (!['in_progress', 'scheduled', 'submitted'].includes(match.status)) return new Response(JSON.stringify({ error: 'Match is not in progress.' }), { status: 409, headers: cors });

    const raceTarget = match.race_length;
    const scoreError = validateFinalScore(winner_id, match.player1_id, match.player2_id, final_score_player1, final_score_player2, raceTarget);
    if (scoreError) return new Response(JSON.stringify({ error: scoreError }), { status: 400, headers: cors });

    const { data: caller } = await supabase.from('players').select('id').eq('profile_id', user.id).single();
    if (!caller) return new Response(JSON.stringify({ error: 'Player not found.' }), { status: 404, headers: cors });
    const isP1 = match.player1_id === caller.id;
    const isP2 = match.player2_id === caller.id;
    if (!isP1 && !isP2) return new Response(JSON.stringify({ error: 'Not a participant.' }), { status: 403, headers: cors });

    const alreadySubmitted = isP1 ? match.player1_submitted : match.player2_submitted;
    // Both results are in but the match is still 'submitted': the confirmation
    // rolled back last time. Let either player's retry finish the job.
    const awaitingConfirmation = match.status === 'submitted' && match.player1_submitted && match.player2_submitted;
    if (alreadySubmitted) {
      if (!awaitingConfirmation) return new Response(JSON.stringify({
        error: 'You have already submitted your result. Waiting on your opponent to submit theirs.',
      }), { status: 409, headers: cors });
    }

    if (!awaitingConfirmation) {
      const submissionUpdates: Record<string, unknown> = { status: 'submitted' };
      const submittedAt = new Date().toISOString();
      const submittedFlagColumn = isP1 ? 'player1_submitted' : 'player2_submitted';
      if (isP1) {
        submissionUpdates.player1_submitted = true;
        submissionUpdates.player1_submitted_winner_id = winner_id;
        submissionUpdates.player1_submitted_player1_score = final_score_player1;
        submissionUpdates.player1_submitted_player2_score = final_score_player2;
        submissionUpdates.player1_submitted_at = submittedAt;
        if (normalizedPayment) submissionUpdates.player1_payment_method = normalizedPayment;
      } else {
        submissionUpdates.player2_submitted = true;
        submissionUpdates.player2_submitted_winner_id = winner_id;
        submissionUpdates.player2_submitted_player1_score = final_score_player1;
        submissionUpdates.player2_submitted_player2_score = final_score_player2;
        submissionUpdates.player2_submitted_at = submittedAt;
        if (normalizedPayment) submissionUpdates.player2_payment_method = normalizedPayment;
      }

      const { data: submittedRows, error: submissionError } = await supabase
        .from('matches')
        .update(submissionUpdates)
        .eq('id', match_id)
        .eq(submittedFlagColumn, false)
        .in('status', ['scheduled', 'in_progress', 'submitted'])
        .select('id');
      if (submissionError) throw submissionError;
      if (!submittedRows?.length) {
        return new Response(JSON.stringify({
          error: 'You have already submitted your result. Waiting on your opponent to submit theirs.',
        }), { status: 409, headers: cors });
      }
    }

    const { data: updated } = await supabase.from('matches').select('*').eq('id', match_id).single();
    if (!updated) return new Response(JSON.stringify({ error: 'Update failed.' }), { status: 500, headers: cors });

    if (updated.player1_submitted && updated.player2_submitted) {
      // Both players can land here at once. Whichever request settles the match
      // does the follow-up; the other has nothing left to do.
      const alreadySettled = () => new Response(JSON.stringify({ success: true }), { headers: { ...cors, 'Content-Type': 'application/json' } });
      const player1Submission = getPlayerSubmission(updated, 1);
      const player2Submission = getPlayerSubmission(updated, 2);

      if (!isCompleteSubmission(player1Submission) || !isCompleteSubmission(player2Submission)) {
        if (!(await claimAsDisputed(supabase, match_id))) return alreadySettled();
        await recordSubmittedMatchFees(supabase, updated, user.id);
        return new Response(JSON.stringify({ success: true, disputed: true }), { headers: { ...cors, 'Content-Type': 'application/json' } });
      }

      if (!submissionsMatch(player1Submission, player2Submission)) {
        if (!(await claimAsDisputed(supabase, match_id))) return alreadySettled();

        const [{ data: p1Player }, { data: p2Player }] = await Promise.all([
          supabase.from('players').select('full_name').eq('id', updated.player1_id).single(),
          supabase.from('players').select('full_name').eq('id', updated.player2_id).single(),
        ]);
        await supabase.from('notifications').insert([
          { player_id: updated.player1_id, type: 'result_disputed', title: 'Match result needs review', body: `Your submitted result did not match ${p2Player?.full_name ?? 'your opponent'}'s submission. An admin will review it.`, reference_id: match_id, reference_type: 'match' },
          { player_id: updated.player2_id, type: 'result_disputed', title: 'Match result needs review', body: `Your submitted result did not match ${p1Player?.full_name ?? 'your opponent'}'s submission. An admin will review it.`, reference_id: match_id, reference_type: 'match' },
        ]);
        await supabase.from('activity_feed').insert({
          event_type: 'match_disputed',
          headline: `${p1Player?.full_name ?? 'Player 1'} and ${p2Player?.full_name ?? 'Player 2'} submitted different match results.`,
          detail: `${updated.discipline} match ${match_id.slice(0, 8)} needs admin review.`,
        });

        await recordSubmittedMatchFees(supabase, updated, user.id);
        return new Response(JSON.stringify({ success: true, disputed: true }), { headers: { ...cors, 'Content-Type': 'application/json' } });
      }

      const finalWinnerId = player1Submission.winnerId;
      const finalPlayer1Score = player1Submission.player1Score;
      const finalPlayer2Score = player1Submission.player2Score;
      const finalScoreError = validateFinalScore(finalWinnerId, updated.player1_id, updated.player2_id, finalPlayer1Score, finalPlayer2Score, updated.race_length);
      if (finalScoreError) {
        if (!(await claimAsDisputed(supabase, match_id))) return alreadySettled();
        await recordSubmittedMatchFees(supabase, updated, user.id);
        return new Response(JSON.stringify({ success: true, disputed: true, error: finalScoreError }), { headers: { ...cors, 'Content-Type': 'application/json' } });
      }

      // One transaction in Postgres: match, challenge, ladder, stats and
      // cooldowns all land, or none do and the match stays 'submitted' for a retry.
      const { data: outcome, error: confirmError } = await supabase.rpc('confirm_match_result', { p_match_id: match_id });
      if (confirmError) throw confirmError;
      const confirmed = outcome as ConfirmOutcome;
      if (!confirmed.applied) return alreadySettled();

      await announceConfirmedResult(supabase, match_id, confirmed);

      const { data: finalMatch } = await supabase.from('matches').select('*').eq('id', match_id).single();
      if (finalMatch) {
        await recordSubmittedMatchFees(supabase, finalMatch, user.id);
      }
    } else {
      const otherId = isP1 ? match.player2_id : match.player1_id;
      const { data: callerPlayer } = await supabase.from('players').select('full_name').eq('id', caller.id).single();
      await supabase.from('notifications').insert({ player_id: otherId, type: 'result_submitted', title: '📊 Opponent submitted result', body: `${callerPlayer?.full_name} submitted the match result. Please submit yours to confirm.`, reference_id: match_id, reference_type: 'match' });
      await sendPush(supabase, otherId, '📊 Opponent submitted result', `${callerPlayer?.full_name} submitted. Tap to confirm.`, `/match/${match_id}`, 'result_submitted');
    }

    return new Response(JSON.stringify({ success: true }), { headers: { ...cors, 'Content-Type': 'application/json' } });
  } catch (e) {
    // Postgres errors carry constraint, column and table names. Log the real
    // one for us; return something a player can act on.
    console.error(`[submit-result] unhandled: ${e instanceof Error ? e.message : JSON.stringify(e)}`);
    return new Response(JSON.stringify({ error: 'Something went wrong on our end. Please try again.' }), { status: 500, headers: cors });
  }
});

