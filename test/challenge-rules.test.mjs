import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { canChallenge } from '../src/lib/challengeRules.ts';

const root = process.cwd();
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('nobody can challenge themselves or invalid positions', () => {
  assert.equal(canChallenge(1, 1, false), false);
  assert.equal(canChallenge(12, 12, true), false);
  assert.equal(canChallenge(0, 1, false), false);
  assert.equal(canChallenge(5, 0, false), false);
  assert.equal(canChallenge(-2, 1, false), false);
  assert.equal(canChallenge(3.5, 2, false), false);
});

test('Rank #1 can challenge anyone else on the ladder', () => {
  assert.equal(canChallenge(1, 2, false), true);
  assert.equal(canChallenge(1, 6, false), true);
  assert.equal(canChallenge(1, 66, false), true);
  assert.equal(canChallenge(1, 66, true), true);
});

test('Top 10 (#2..#10) can challenge up or down within 5 spots', () => {
  // #6 can hit #1..#5 above and #7..#11 below, but not #12.
  assert.equal(canChallenge(6, 1, false), true);
  assert.equal(canChallenge(6, 11, false), true);
  assert.equal(canChallenge(6, 12, false), false);

  // #10 can hit #5..#9 above and #11..#15 below, not #4 or #16.
  assert.equal(canChallenge(10, 5, false), true);
  assert.equal(canChallenge(10, 4, false), false);
  assert.equal(canChallenge(10, 15, false), true);
  assert.equal(canChallenge(10, 16, false), false);

  // #2 can hit #1 above and #3..#7 below, not #8.
  assert.equal(canChallenge(2, 1, false), true);
  assert.equal(canChallenge(2, 7, false), true);
  assert.equal(canChallenge(2, 8, false), false);
});

test('regular non-top-10 (#11+) can only challenge up to 5 spots above', () => {
  assert.equal(canChallenge(11, 6, false), true);
  assert.equal(canChallenge(11, 5, false), false);
  assert.equal(canChallenge(11, 12, false), false);

  assert.equal(canChallenge(25, 20, false), true);
  assert.equal(canChallenge(25, 19, false), false);
  assert.equal(canChallenge(25, 26, false), false);
});

test('new member first challenge (#11+) can challenge up to 10 spots above only', () => {
  assert.equal(canChallenge(25, 15, true), true);
  assert.equal(canChallenge(25, 14, true), false);
  assert.equal(canChallenge(25, 26, true), false);

  assert.equal(canChallenge(11, 1, true), true);
  assert.equal(canChallenge(11, 12, true), false);
});

test('custom range options override defaults cleanly', () => {
  assert.equal(canChallenge(20, 17, false, { challengeRange: 3 }), true);
  assert.equal(canChallenge(20, 16, false, { challengeRange: 3 }), false);
  assert.equal(canChallenge(20, 12, true, { firstChallengeRange: 8 }), true);
  assert.equal(canChallenge(20, 11, true, { firstChallengeRange: 8 }), false);
});

test('RankingsPage and PlayerPage both use shared challengeRules without duplicating canChallenge', () => {
  for (const file of ['src/pages/RankingsPage.tsx', 'src/pages/PlayerPage.tsx']) {
    const src = read(file);
    assert.match(src, /from '\.\.\/lib\/challengeRules'/);
    assert.doesNotMatch(src, /function canChallenge\(/);
  }
});
