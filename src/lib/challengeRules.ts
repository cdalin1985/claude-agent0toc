export interface ChallengeRangeOptions {
  challengeRange?: number;
  firstChallengeRange?: number;
}

export const DEFAULT_CHALLENGE_RANGE = 5;
export const DEFAULT_FIRST_CHALLENGE_RANGE = 10;

/**
 * Pure TOC ladder challenge eligibility check.
 *
 * TOC canon:
 * - Never challenge yourself.
 * - Rank #1 can challenge anyone on the ladder.
 * - Top 10 (#2..#10) can challenge up or down within `challengeRange` (default 5) spots.
 * - Non-top-10 (#11+) on their first challenge can challenge up to `firstChallengeRange` (default 10) spots above only.
 * - Regular non-top-10 (#11+) can challenge up to `challengeRange` (default 5) spots above only.
 */
export function canChallenge(
  myPos: number,
  theirPos: number,
  isFirstChallenge: boolean,
  options: ChallengeRangeOptions = {},
): boolean {
  if (!Number.isInteger(myPos) || !Number.isInteger(theirPos) || myPos < 1 || theirPos < 1) {
    return false;
  }
  if (myPos === theirPos) return false;
  if (myPos === 1) return true;

  const challengeRange = options.challengeRange ?? DEFAULT_CHALLENGE_RANGE;
  const firstChallengeRange = options.firstChallengeRange ?? DEFAULT_FIRST_CHALLENGE_RANGE;

  if (myPos <= 10) return Math.abs(myPos - theirPos) <= challengeRange;
  if (isFirstChallenge) return theirPos < myPos && (myPos - theirPos) <= firstChallengeRange;
  return theirPos < myPos && (myPos - theirPos) <= challengeRange;
}
