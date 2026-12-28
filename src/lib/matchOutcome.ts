// Two small decisions about how a match ended, kept out of the components so
// they can be tested by calling them.

/**
 * A match that was called off rather than played.
 *
 * Washes and no-shows close the unplayed match by setting it to 'resolved' with
 * no winner. 'resolved' is also what an admin ruling uses, and that one does
 * have a winner, so status alone cannot tell the two apart. Screens that asked
 * only "did I win?" answered no for both players and filed a 0-0 LOSS against
 * each of them for a match nobody played.
 */
export function isCalledOff(match: { status: string; winner_id: string | null }): boolean {
  return match.status === 'resolved' && !match.winner_id;
}

export interface ScoreClaim {
  player1: number;
  player2: number;
}

/**
 * What is wrong with a corrected score, or '' when it can be sent.
 *
 * The bounds are the ones submit-result enforces: exactly one player at the race
 * length and the other below it. On top of that it has to differ from the score
 * on record, because two identical submissions confirm the result instead of
 * disputing it.
 */
export function scoreClaimProblem(
  claim: ScoreClaim,
  raceLength: number,
  recorded: ScoreClaim,
): string {
  const { player1, player2 } = claim;
  if (![player1, player2].every((n) => Number.isInteger(n) && n >= 0)) {
    return 'Enter both scores as whole numbers.';
  }
  if (Math.max(player1, player2) !== raceLength) {
    return `The winner's score has to be ${raceLength}.`;
  }
  if (player1 === player2) {
    return `Only one player can reach ${raceLength}.`;
  }
  if (player1 === recorded.player1 && player2 === recorded.player2) {
    return "That's the score already on record. Go back and confirm it instead.";
  }
  return '';
}
