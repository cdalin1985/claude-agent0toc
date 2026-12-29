import { readAdminSources } from './_adminSource.mjs';
import { readMatchSources } from './_matchSource.mjs';
// How a match ended, and how a player says the recorded score is wrong.
//
// Found on 2026-12-22 while writing the four-phone test script: a washed match
// was filed as a 0-0 LOSS against both players, and the match screen told the
// second player to "confirm or dispute" while offering no way to dispute.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const { isCalledOff, scoreClaimProblem } = await import('../src/lib/matchOutcome.ts');
const read = (path) => readFileSync(join(import.meta.dirname, '..', path), 'utf8');

const recorded = { player1: 6, player2: 3 };
const problem = (player1, player2, race = 6) => scoreClaimProblem({ player1, player2 }, race, recorded);

test('a washed match is called off, not lost', () => {
  assert.equal(isCalledOff({ status: 'resolved', winner_id: null }), true);
});

test('an admin ruling has a winner, so it still counts', () => {
  assert.equal(isCalledOff({ status: 'resolved', winner_id: 'someone' }), false);
  assert.equal(isCalledOff({ status: 'confirmed', winner_id: 'someone' }), false);
});

test('a match still being played is not called off', () => {
  for (const status of ['scheduled', 'in_progress', 'submitted', 'disputed']) {
    assert.equal(isCalledOff({ status, winner_id: null }), false, status);
  }
});

test('a different, finished score can be sent', () => {
  assert.equal(problem(3, 6), '');
  assert.equal(problem(6, 4), '');
  assert.equal(problem(0, 6), '');
});

test('the recorded score cannot be sent as a dispute', () => {
  // Two identical submissions confirm the result. Letting this through would
  // confirm the very score the player was trying to contest.
  assert.match(problem(6, 3), /already on record/);
});

test('scores submit-result would refuse are caught before sending', () => {
  assert.match(problem(6, 6), /Only one player/);
  assert.match(problem(5, 3), /has to be 6/);
  assert.match(problem(7, 3), /has to be 6/);
  assert.match(problem(-1, 6), /whole numbers/);
  assert.match(problem(2.5, 6), /whole numbers/);
  assert.match(problem(Number.NaN, 6), /whole numbers/);
});

test('every screen that lists finished matches knows about called-off ones', () => {
  assert.match(read('src/pages/MatchesPage.tsx'), /\{!calledOff && \(m\.status === 'confirmed'/);
  assert.match(readMatchSources(), /Match called off/);
  assert.match(read('src/pages/PlayerPage.tsx'), /\.not\('winner_id', 'is', null\)/);
});

test('the second player can dispute, and the admin sees both scores', () => {
  const match = readMatchSources();
  assert.match(match, /That score is wrong/);
  assert.match(match, /final_score_player1: finalScore\.player1/);
  const admin = readAdminSources();
  for (const column of ['player1_submitted_player1_score', 'player2_submitted_player2_score']) {
    assert.ok(admin.includes(column), `the dispute card does not show ${column}`);
  }
});

test('Admin Rankings names inactive players', () => {
  const admin = readAdminSources();
  const tab = admin.slice(admin.indexOf('function RankingsTab'), admin.indexOf('function PlayersTab'));
  assert.doesNotMatch(tab, /\.eq\('is_active', true\)/);
});

test('the reminder and expiry sweeps run every 15 minutes', () => {
  const sql = read('supabase/migrations/20261222213923_restore_sweeps_pause_rank1_lock_reminder_log.sql');
  for (const job of ['match-reminder-check', 'challenge-expiry-check']) {
    assert.match(sql, new RegExp(`'${job}',\\s*'\\*/15 \\* \\* \\* \\*'`), job);
  }
});
