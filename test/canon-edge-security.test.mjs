import { readAdminSources } from './_adminSource.mjs';
// Regression tests for PR 2: Canon Rules, Security & Edge Functions.
//
// Runtime Postgres invariants live in supabase/tests/migrations/22_canon_edge_security_assert.sql;
// these pin the edge-function, UI, and CI wiring that SQL assertions cannot see.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), 'utf8');

const respond = read('supabase/functions/respond-to-challenge/index.ts');
const createChallenge = read('supabase/functions/create-challenge/index.ts');
const confirmMigration = read('supabase/migrations/20261224112000_atomic_match_confirmation.sql');
const submitResult = read('supabase/functions/submit-result/index.ts');
const resolveDispute = read('supabase/functions/resolve-dispute/index.ts');
const rank1Compliance = read('supabase/functions/rank1-compliance/index.ts');
const addPlayer = read('supabase/functions/add-player/index.ts');
const adminPage = readAdminSources();
const deployWorkflow = read('.github/workflows/deploy-edge-functions.yml');
const canonMigration = read('supabase/migrations/20261224090000_canon_rules_lockin_rank1_venue.sql');

// --- 1. respond-to-challenge fixes ------------------------------------------

test('admin actions (reverse_decline and admin_cancel) run before requiring callerPlayer', () => {
  const reverseAt = respond.indexOf("if (action === 'reverse_decline')");
  const adminCancelAt = respond.indexOf("if (action === 'admin_cancel')");
  const callerPlayerAt = respond.indexOf("const { data: callerPlayer }");
  assert.ok(reverseAt !== -1 && adminCancelAt !== -1 && callerPlayerAt !== -1);
  assert.ok(reverseAt < callerPlayerAt, 'reverse_decline must not require callerPlayer');
  assert.ok(adminCancelAt < callerPlayerAt, 'admin_cancel must not require callerPlayer');
});

test('accept_proposal rejects suggestions whose scheduledAt is already in the past', () => {
  const acceptBranch = respond.slice(
    respond.indexOf("action === 'accept_proposal'"),
    respond.indexOf("action === 'decline'"),
  );
  assert.match(acceptBranch, /scheduledAt\.getTime\(\) < Date\.now\(\) - 5 \* 60 \* 1000/);
  assert.match(acceptBranch, /already passed/);
});

test('cancel works on both pending and expired challenges without charging expired ones', () => {
  const cancelBranch = respond.slice(respond.indexOf("action === 'cancel'"));
  assert.match(cancelBranch, /\['pending', 'expired'\]\.includes\(challenge\.status\)/);
  assert.match(cancelBranch, /\.eq\('status', 'expired'\)/);
  assert.match(cancelBranch, /cancel_reason: 'overdue'/);
});

test('wash notification reflects the challenger 24h post_wash cooldown', () => {
  const washBranch = respond.slice(
    respond.indexOf("action === 'wash'"),
    respond.indexOf("action === 'cancel'"),
  );
  assert.match(washBranch, /type: 'challenge_cancelled'/);
  assert.match(washBranch, /wait 24h before challenging up again/);
  assert.doesNotMatch(washBranch, /No penalty for either of you/);
});

// --- 2. Simultaneous challenges & Lock-in shield ----------------------------

test('create-challenge blocks issuing an outgoing challenge while holding an active incoming challenge', () => {
  assert.match(createChallenge, /\.eq\('challenged_id', challenger\.id\)/);
  assert.match(createChallenge, /active incoming challenge/);
  assert.match(canonMigration, /WHERE challenged_id = NEW\.challenger_id/);
});

test('lock-in shield is gated to challenges from below only (challenger_pos > challenged_pos)', () => {
  assert.match(createChallenge, /if \(myPos > theirPos\)/);
  const shieldFn = canonMigration.slice(
    canonMigration.indexOf('FUNCTION public.reject_challenge_against_locked_in()'),
    canonMigration.indexOf('FUNCTION public.spend_lock_in_right()'),
  );
  const posCheckAt = shieldFn.indexOf('v_challenger_pos > v_challenged_pos');
  const lockCheckAt = shieldFn.indexOf('AND locked_in = true');
  assert.ok(posCheckAt !== -1 && lockCheckAt !== -1 && posCheckAt < lockCheckAt,
    'lock-in shield check must happen inside the v_challenger_pos > v_challenged_pos branch');
});

test('defenders-only lock_in_right requires winner_pos < loser_pos', () => {
  const grantFn = canonMigration.slice(
    canonMigration.indexOf('FUNCTION public.grant_lock_in_right()'),
    canonMigration.indexOf('FUNCTION public.reject_challenge_against_locked_in()'),
  );
  assert.match(grantFn, /v_winner_pos < v_loser_pos/);
});

// --- 3. Rank #1 Top-5 obligation & pause ------------------------------------

test('submit-result and rank1-compliance respect rank1_enforcement_paused and use count_rank1_top5_matches', () => {
  assert.match(submitResult, /rank1_enforcement_paused/);
  assert.match(submitResult, /rpc\('count_rank1_top5_matches'/);
  assert.match(rank1Compliance, /rank1_enforcement_paused/);
  assert.match(rank1Compliance, /rpc\('count_rank1_top5_matches'/);
});

test('rank1-compliance restricts enforce=true to super_admin and logs notifications, activity, and audit', () => {
  assert.match(rank1Compliance, /if \(enforce === true && profile\.role !== 'super_admin'\)/);
  assert.match(rank1Compliance, /status.*403|json\([\s\S]{0,120}, 403\)/);
  assert.match(rank1Compliance, /from\('audit_events'\)\.insert/);
  assert.match(rank1Compliance, /from\('notifications'\)\.insert/);
  assert.match(rank1Compliance, /from\('activity_feed'\)\.insert/);
});

// --- 4. Admin RLS fixes, backwards scores & resubmission spam ---------------

test('AdminPage no longer issues direct client-side challenge updates for cancel or forfeit', () => {
  const challengesTab = adminPage.slice(
    adminPage.indexOf('function ChallengesTab'),
    adminPage.indexOf('function MatchesAdminTab'),
  );
  assert.doesNotMatch(challengesTab, /supabase\.from\('challenges'\)\.update\(/);
});

test('resolve-dispute checks rank read errors, skips duplicate activity on 23505, and reads pre-attached payment methods', () => {
  assert.match(resolveDispute, /if \(winnerRank\.error\) throw winnerRank\.error;/);
  assert.match(resolveDispute, /if \(loserRank\.error\) throw loserRank\.error;/);
  assert.match(resolveDispute, /normalizePayment\(match\.player1_payment_method\)/);
  assert.match(resolveDispute, /normalizePayment\(match\.player2_payment_method\)/);
  assert.match(resolveDispute, /code === '23505'\) continue;/);
});

test('submit-result and resolve-dispute format scores as winnerScore–loserScore', () => {
  assert.match(confirmMigration, /IF v_winner_id = v_match\.player1_id THEN[\s\S]*?v_winner_score := v_p1_score;[\s\S]*?ELSIF[\s\S]*?v_winner_score := v_p2_score;/);
  assert.match(submitResult, /def\. \$\{lp\.data\?\.full_name\} · \$\{winnerScore\}–\$\{loserScore\}/);
  assert.match(resolveDispute, /const winnerScore = winner_id === match\.player1_id \? final_score_player1 : final_score_player2;/);
  assert.match(resolveDispute, /wins \$\{winnerScore\}–\$\{loserScore\}/);
});

test('submit-result rejects repeated submissions from a player who already submitted', () => {
  assert.match(submitResult, /const alreadySubmitted = isP1 \? match\.player1_submitted : match\.player2_submitted;/);
  assert.match(submitResult, /if \(alreadySubmitted\) \{/);
  assert.match(submitResult, /\.eq\(submittedFlagColumn, false\)/);
});

// --- 5. Edge function, DB constraint & CI hygiene ---------------------------

test('static challenges_venue_check is dropped', () => {
  assert.match(canonMigration, /DROP CONSTRAINT IF EXISTS challenges_venue_check/i);
});

test('add-player validates links before invite, upserts roster email on create_and_invite, and allowlists redirectTo origin', () => {
  assert.match(addPlayer, /function resolveInviteRedirectTo\(/);
  assert.doesNotMatch(addPlayer, /const origin = req\.headers\.get\('origin'\) \?\?/);
  const inviteExisting = addPlayer.slice(
    addPlayer.indexOf('if (targetPlayerIdInput)'),
    addPlayer.indexOf('// --- Create-new-player path'),
  );
  assert.ok(
    inviteExisting.indexOf('existingPlayer.profile_id') < inviteExisting.indexOf('sendInviteOrLookupExisting('),
    'invite_existing must check existingPlayer.profile_id before calling sendInviteOrLookupExisting',
  );
  const createPath = addPlayer.slice(addPlayer.indexOf('// --- Create-new-player path'));
  assert.match(createPath, /from\('player_roster_emails'\)\s*\n?\s*\.upsert\(\{/);
  assert.ok(
    createPath.indexOf('findAuthUserByEmail(') < createPath.indexOf('sendInviteOrLookupExisting('),
    'create_and_invite must validate existing claims before sending an invite',
  );
});

test('create-challenge uses verify_jwt=true and post-deploy smoke check covers every deployed function', () => {
  assert.match(deployWorkflow, /^\s*create-challenge:true\s*$/m);
  assert.doesNotMatch(deployWorkflow, /^\s*create-challenge:false\s*$/m);
  assert.match(deployWorkflow, /release-claim:true/);
  assert.match(deployWorkflow, /report-no-show:true/);
  assert.match(deployWorkflow, /DEPLOYED_FUNCTIONS: \$\{\{ steps\.deploy\.outputs\.functions \}\}/);
  assert.match(deployWorkflow, /for name in \$DEPLOYED_FUNCTIONS; do/);
});
