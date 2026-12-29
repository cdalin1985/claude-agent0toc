// Runs the real edge-function source against a fake database and a fake push
// service. Source-text assertions cannot show that one dead phone leaves the
// laptop subscribed, or that a failed confirmation announces nothing.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

/** Compiles an edge function, swapping its imports for `stubs`, and returns its exports. */
function load(path, stubs, onServe) {
  const source = readFileSync(join(process.cwd(), 'supabase', 'functions', path), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const module = { exports: {} };
  const requireStub = (name) => {
    const key = Object.keys(stubs).find((k) => name.includes(k));
    assert.ok(key, `unexpected import ${name}`);
    return stubs[key];
  };
  const Deno = {
    env: { get: (name) => `test-${name}` },
    serve: (h) => { if (onServe) onServe(h); },
  };
  const quiet = { info() {}, warn() {}, error() {} };
  new Function('require', 'module', 'exports', 'Deno', 'console', outputText)(requireStub, module, module.exports, Deno, quiet);
  return module.exports;
}

/**
 * A supabase-js stand-in. Every query is recorded in `ops` as
 * { table, action, values, filters }, and `answer(op)` supplies its result.
 */
function fakeSupabase(answer, authUser = { id: 'user-1' }) {
  const ops = [];
  const query = (table) => {
    const op = { table, action: 'select', values: undefined, options: undefined, filters: {} };
    const run = async () => {
      ops.push(op);
      return { data: null, error: null, ...(await answer(op)) };
    };
    const builder = {
      then: (resolve, reject) => run().then(resolve, reject),
      single: () => run(),
      maybeSingle: () => run(),
    };
    for (const action of ['insert', 'update', 'delete', 'upsert']) {
      builder[action] = (values, options) => {
        op.action = action;
        op.values = values;
        op.options = options;
        return builder;
      };
    }
    for (const filter of ['eq', 'neq', 'in', 'ilike', 'is', 'gt', 'gte', 'lt', 'lte']) {
      builder[filter] = (column, value) => { op.filters[column] = value; return builder; };
    }
    builder.select = (columns, options) => {
      op.select = columns;
      op.selectOptions = options;
      return builder;
    };
    for (const noop of ['order', 'limit']) builder[noop] = () => builder;
    return builder;
  };
  return {
    ops,
    from: query,
    rpc: async (fn, args) => {
      const op = { table: `rpc:${fn}`, action: 'rpc', values: args, filters: {} };
      ops.push(op);
      return { data: null, error: null, ...(await answer(op)) };
    },
    auth: {
      getUser: async () => (
        authUser
          ? { data: { user: authUser }, error: null }
          : { data: { user: null }, error: { message: 'Invalid token' } }
      ),
    },
  };
}

const device = (name) => ({ endpoint: `https://push.test/${name}`, subscription: { endpoint: `https://push.test/${name}` } });

/** A web-push stand-in where `failing` maps an endpoint name to a status code. */
function fakeWebPush(failing) {
  const attempted = [];
  return {
    attempted,
    module: {
      __esModule: true,
      default: {
        setVapidDetails() {},
        async sendNotification(subscription) {
          const name = subscription.endpoint.split('/').pop();
          attempted.push(name);
          if (failing[name]) throw Object.assign(new Error('refused'), { statusCode: failing[name] });
        },
      },
    },
  };
}

test('a push reaches every device and prunes only the dead one', async () => {
  for (const gone of [404, 410]) {
    const push = fakeWebPush({ old: gone, flaky: 500 });
    const { sendPush } = load('_shared/sendPush.ts', { 'web-push': push.module });
    const db = fakeSupabase((op) =>
      op.table === 'push_subscriptions' && op.action === 'select'
        ? { data: [device('old'), device('flaky'), device('laptop')] }
        : {});

    await sendPush(db, 'player-1', 'Title', 'Body', '/');

    assert.deepEqual(push.attempted.sort(), ['flaky', 'laptop', 'old']);
    const deletes = db.ops.filter((op) => op.action === 'delete');
    assert.deepEqual(deletes.map((op) => op.filters), [{ player_id: 'player-1', endpoint: 'https://push.test/old' }]);
  }
});

/** Runs send-test-push for a player with these devices and returns [body, deletes]. */
async function runTestPush(devices, failing) {
  let handler;
  const db = fakeSupabase((op) => {
    if (op.table === 'players') return { data: { id: 'player-1', full_name: 'One' } };
    if (op.table === 'push_subscriptions' && op.action === 'select') return { data: devices.map(device) };
    return {};
  });
  load('send-test-push/index.ts', {
    'supabase-js': { createClient: () => db },
    'web-push': fakeWebPush(failing).module,
    'cors': { corsHeadersFor: () => ({ 'Access-Control-Allow-Origin': 'https://toc.monster' }) },
  }, (h) => { handler = h; });
  const res = await handler(new Request('https://x.test', { method: 'POST', headers: { Authorization: 'Bearer t' } }));
  return [await res.json(), db.ops.filter((op) => op.action === 'delete').map((op) => op.filters.endpoint)];
}

test('the self-test reports across devices and prunes only the expired one', async () => {
  const [all] = await runTestPush(['phone', 'laptop'], {});
  assert.equal(all.ok, true);
  assert.match(all.message, /all 2 of your devices/);

  const [some, pruned] = await runTestPush(['phone', 'laptop'], { phone: 410 });
  assert.equal(some.ok, true);
  assert.match(some.message, /1 of your 2 devices/);
  assert.deepEqual(pruned, ['https://push.test/phone']);

  const [none, kept] = await runTestPush(['phone'], { phone: 403 });
  assert.deepEqual([none.ok, none.reason], [false, 'vapid_mismatch']);
  assert.deepEqual(kept, []);
});

// --- submit-result ----------------------------------------------------------

const agreed = { submitted: true, submitted_winner_id: 'p2', submitted_player1_score: 3, submitted_player2_score: 6 };
const bySide = (n, fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [`player${n}_${k}`, v]));
const APPLIED = {
  applied: true, winnerId: 'p2', loserId: 'p1', winnerScore: 6, loserScore: 3,
  rankChange: { winnerOld: 5, winnerNew: 4, loserOld: 4, loserNew: 5 },
};

/**
 * Player 1 submits a 3-6 loss. `other` is player 2's stored submission,
 * `confirm` what the database answers, `before` overrides the row as first read.
 */
async function submit({ other = agreed, confirm = { data: APPLIED }, before = {}, claimed = true, broken } = {}) {
  let handler;
  let reads = 0;
  const pushes = [];
  const row = {
    id: 'match-0001', challenge_id: 'c1', player1_id: 'p1', player2_id: 'p2', race_length: 6,
    discipline: '9 Ball', status: 'in_progress', player1_submitted: false, player1_payment_method: 'venmo',
    ...bySide(2, other),
  };
  const db = fakeSupabase((op) => {
    if (op.table === broken && op.action === 'insert') return { error: { message: 'simulated' } };
    if (op.table === 'rpc:confirm_match_result') return confirm;
    if (op.table === 'players') return { data: { id: op.filters.id ?? 'p1', full_name: `Name ${op.filters.id}` } };
    if (op.table === 'matches' && op.action === 'update') {
      return { data: op.values.status === 'disputed' && !claimed ? [] : [{ id: row.id }] };
    }
    if (op.table === 'matches') {
      reads += 1;
      return { data: reads === 1 ? { ...row, ...before } : { ...row, status: 'submitted', ...bySide(1, agreed) } };
    }
    return {};
  });
  load('submit-result/index.ts', {
    'supabase-js': { createClient: () => db },
    'sendPush': { sendPush: async (_db, playerId) => { pushes.push(playerId); } },
    'fees': { MATCH_FEE_CENTS: 500 },
    'cors': { corsHeadersFor: () => ({ 'Access-Control-Allow-Origin': 'https://toc.monster' }) },
  }, (h) => { handler = h; });
  const res = await handler(new Request('https://x.test', {
    method: 'POST',
    headers: { Authorization: 'Bearer t' },
    body: JSON.stringify({ match_id: row.id, winner_id: 'p2', final_score_player1: 3, final_score_player2: 6 }),
  }));
  const wrote = (table, action = 'insert') => db.ops.filter((op) => op.table === table && op.action === action).flatMap((op) => op.values);
  return { status: res.status, body: await res.json(), db, pushes, wrote };
}

test('a confirmed match notifies, pushes, posts to the feed, checks #1 and records the fee', async () => {
  const r = await submit();
  assert.deepEqual([r.status, r.body], [200, { success: true }]);
  assert.deepEqual(r.wrote('rpc:confirm_match_result', 'rpc'), [{ p_match_id: 'match-0001' }]);
  assert.deepEqual(r.wrote('notifications').map((n) => [n.player_id, n.type, n.body]), [
    ['p2', 'result_confirmed', 'Final: 6–3'], ['p1', 'result_confirmed', 'Final: 6–3'],
  ]);
  assert.deepEqual(r.pushes, ['p2', 'p1']);
  assert.deepEqual(r.wrote('activity_feed').map((a) => a.headline), [
    'Name p2 def. Name p1 · 6–3',
    'Name p2 climbed to #4 (from #5)',
    'Name p1 moved to #5 (from #4)',
    'Name p1 paid the $5 match fee · Venmo',
  ]);
  assert.deepEqual(r.wrote('treasury_ledger').map((t) => [t.player_id, t.amount_cents]), [['p1', 500]]);
  assert.ok(r.db.ops.some((op) => op.table === 'league_settings'), 'the Rank #1 check should run');
});

test('a successful defence posts no ranking movement', async () => {
  const r = await submit({ confirm: { data: { ...APPLIED, rankChange: null } } });
  assert.equal(r.wrote('activity_feed').filter((a) => a.event_type === 'rank_change').length, 0);
});

test('the request that loses the confirmation race repeats nothing', async () => {
  const r = await submit({ confirm: { data: { applied: false, status: 'confirmed' } } });
  assert.deepEqual([r.status, r.body], [200, { success: true }]);
  assert.deepEqual([r.wrote('notifications'), r.wrote('activity_feed'), r.wrote('treasury_ledger'), r.pushes], [[], [], [], []]);
});

test('a failed confirmation announces nothing and leaves the match for a retry', async () => {
  const r = await submit({ confirm: { error: { message: 'deadlock' } } });
  assert.equal(r.status, 500);
  assert.deepEqual([r.wrote('notifications'), r.wrote('activity_feed'), r.wrote('treasury_ledger'), r.pushes], [[], [], [], []]);
  // The only status ever written is 'submitted'; nothing strands it elsewhere.
  assert.deepEqual(r.wrote('matches', 'update').map((u) => u.status), ['submitted']);

  const retry = await submit({ before: { status: 'submitted', ...bySide(1, agreed) } });
  assert.deepEqual([retry.status, retry.body], [200, { success: true }]);
  assert.deepEqual(retry.wrote('matches', 'update'), [], 'a retry must not rewrite a submission');
  assert.equal(retry.wrote('notifications').length, 2);
});

test('a failed notification does not fail a result that already counted', async () => {
  const r = await submit({ broken: 'notifications' });
  assert.equal(r.status, 200);
  assert.equal(r.wrote('treasury_ledger').length, 1);
});

test('submissions that differ go to dispute once, and are never confirmed', async () => {
  const other = { ...agreed, submitted_player1_score: 5 };
  const r = await submit({ other });
  assert.deepEqual(r.body, { success: true, disputed: true });
  assert.equal(r.wrote('notifications').length, 2);
  assert.deepEqual(r.wrote('rpc:confirm_match_result', 'rpc'), []);

  const late = await submit({ other, claimed: false });
  assert.deepEqual([late.body, late.wrote('notifications')], [{ success: true }, []]);
});

// --- claim-player -----------------------------------------------------------

async function runClaimPlayer({
  user = { id: 'guest-1', email: 'Guest@Example.com' },
  callerRole = 'guest',
  playerId = 'p-target',
  targetPlayer = { id: 'p-target', profile_id: null, full_name: 'Alex Cue' },
  existingPlayer = null,
  rosterEmail = 'guest@example.com',
  promoteError = null,
  promoteReturnsRow = true,
} = {}) {
  let handler;
  const db = fakeSupabase((op) => {
    if (op.table === 'profiles' && op.action === 'select') {
      if (op.filters.id === user.id) return { data: { role: callerRole } };
      if (Array.isArray(op.filters.role)) return { data: [{ id: 'admin-1' }] };
    }
    if (op.table === 'players' && op.action === 'select') {
      if (op.filters.profile_id === user.id) return { data: existingPlayer };
      if (op.filters.id === playerId) return { data: targetPlayer };
      if (Array.isArray(op.filters.profile_id)) return { data: [{ id: 'p-admin' }] };
    }
    if (op.table === 'player_roster_emails' && op.action === 'select') {
      return { data: rosterEmail ? { email: rosterEmail } : null };
    }
    if (op.table === 'players' && op.action === 'update') {
      if (op.values?.profile_id === user.id) return { data: { id: playerId } };
      return { data: null };
    }
    if (op.table === 'profiles' && op.action === 'update') {
      if (promoteError) return { data: null, error: { message: promoteError } };
      return { data: promoteReturnsRow ? { id: user.id } : null };
    }
    return {};
  }, user);

  load('claim-player/index.ts', {
    'supabase-js': { createClient: () => db },
    'cors': { corsHeadersFor: () => ({ 'Access-Control-Allow-Origin': 'https://toc.monster' }) },
  }, (h) => { handler = h; });

  const res = await handler(new Request('https://x.test', {
    method: 'POST',
    headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
    body: JSON.stringify({ player_id: playerId }),
  }));
  const opsFor = (table, action) => db.ops.filter((op) => op.table === table && op.action === action);
  return { status: res.status, body: await res.json(), db, opsFor };
}

test('claim-player: guest with matching pinned roster email is promoted and audited', async () => {
  const r = await runClaimPlayer({
    user: { id: 'guest-1', email: '  Alex.Cue@Example.com ' },
    callerRole: 'guest',
    rosterEmail: 'alex.cue@example.com',
  });
  assert.deepEqual([r.status, r.body], [200, { success: true, promoted_from_guest: true }]);

  const playerUpdates = r.opsFor('players', 'update');
  assert.equal(playerUpdates.length, 1);
  assert.deepEqual(playerUpdates[0].values, { profile_id: 'guest-1' });
  assert.deepEqual(playerUpdates[0].filters, { id: 'p-target', profile_id: null });

  const profileUpdates = r.opsFor('profiles', 'update');
  assert.equal(profileUpdates.length, 1);
  assert.deepEqual(profileUpdates[0].values, { role: 'player', display_name: 'Alex Cue' });
  assert.deepEqual(profileUpdates[0].filters, { id: 'guest-1', role: 'guest' });

  const audits = r.opsFor('audit_events', 'insert').map((op) => op.values);
  assert.deepEqual(audits.map((a) => a.action), ['claim_player', 'guest_promoted_to_member']);
  assert.equal(audits[0].detail.promoted_from_guest, true);
  assert.equal(audits[0].detail.matched_roster_email, true);
  assert.equal(audits[1].target_id, 'guest-1');
  assert.equal(audits[1].detail.promotion_source, 'claim_player_roster_match');

  const feed = r.opsFor('activity_feed', 'insert').map((op) => op.values);
  assert.equal(feed.length, 1);
  assert.match(feed[0].detail, /Upgraded from Guest/);

  const notifs = r.opsFor('notifications', 'insert').flatMap((op) => op.values);
  assert.equal(notifs.length, 1);
  assert.equal(notifs[0].title, 'Guest upgraded to member');
});

test('claim-player: guest with unpinned or mismatched email receives 403 and writes nothing', async () => {
  const unpinned = await runClaimPlayer({
    user: { id: 'guest-1', email: 'guest@example.com' },
    callerRole: 'guest',
    rosterEmail: null,
  });
  assert.equal(unpinned.status, 403);
  assert.match(unpinned.body.error, /Guest accounts are read-only/);
  assert.equal(unpinned.opsFor('players', 'update').length, 0);
  assert.equal(unpinned.opsFor('profiles', 'update').length, 0);
  assert.equal(unpinned.opsFor('audit_events', 'insert').length, 0);

  const mismatched = await runClaimPlayer({
    user: { id: 'guest-1', email: 'other@example.com' },
    callerRole: 'guest',
    rosterEmail: 'real.player@example.com',
  });
  assert.equal(mismatched.status, 403);
  assert.match(mismatched.body.error, /not the email TOC has on file/);
  assert.doesNotMatch(mismatched.body.error, /real\.player@example\.com/);
  assert.equal(mismatched.opsFor('players', 'update').length, 0);
  assert.equal(mismatched.opsFor('profiles', 'update').length, 0);
});

test('claim-player: guest role-update DB failure returns 500 and atomically clears players.profile_id', async () => {
  const r = await runClaimPlayer({
    user: { id: 'guest-1', email: 'alex.cue@example.com' },
    callerRole: 'guest',
    rosterEmail: 'alex.cue@example.com',
    promoteError: 'profiles write failed',
  });
  assert.equal(r.status, 500);
  assert.match(r.body.error, /Could not upgrade your guest account/);

  const playerUpdates = r.opsFor('players', 'update');
  assert.equal(playerUpdates.length, 2);
  assert.deepEqual(playerUpdates[0].values, { profile_id: 'guest-1' });
  assert.deepEqual(playerUpdates[1].values, { profile_id: null });
  assert.deepEqual(playerUpdates[1].filters, { id: 'p-target', profile_id: 'guest-1' });
  assert.equal(r.opsFor('audit_events', 'insert').length, 0);
  assert.equal(r.opsFor('activity_feed', 'insert').length, 0);
});

// --- promote-guest ----------------------------------------------------------

async function runPromoteGuest({
  actor = { id: 'admin-1', email: 'admin@example.com' },
  actorRole = 'admin',
  guestProfile = { id: 'guest-1', email: 'Guest@Example.com', username: 'poolfan', role: 'guest' },
  playerId = null,
  targetPlayer = { id: 'p-unclaimed', full_name: 'Jordan Break', profile_id: null },
  existingGuestPlayer = null,
  promoteError = null,
  promoteReturnsRow = true,
} = {}) {
  let handler;
  const db = fakeSupabase((op) => {
    if (op.table === 'profiles' && op.action === 'select') {
      if (op.filters.id === actor.id) return { data: { id: actor.id, role: actorRole } };
      if (op.filters.id === guestProfile.id) return { data: guestProfile };
    }
    if (op.table === 'players' && op.action === 'select') {
      if (op.filters.profile_id === guestProfile.id) return { data: existingGuestPlayer };
      if (op.filters.id === playerId) return { data: targetPlayer };
    }
    if (op.table === 'players' && op.action === 'update') {
      if (op.values?.profile_id === guestProfile.id) {
        return { data: { id: targetPlayer.id, full_name: targetPlayer.full_name } };
      }
      return { data: null };
    }
    if (op.table === 'profiles' && op.action === 'update') {
      if (promoteError) return { data: null, error: { message: promoteError } };
      return { data: promoteReturnsRow ? { id: guestProfile.id } : null };
    }
    return {};
  }, actor);

  load('promote-guest/index.ts', {
    'supabase-js': { createClient: () => db },
    'cors': { corsHeadersFor: () => ({ 'Access-Control-Allow-Origin': 'https://toc.monster' }) },
  }, (h) => { handler = h; });

  const payload = { guest_profile_id: guestProfile.id, ...(playerId ? { player_id: playerId } : {}) };
  const res = await handler(new Request('https://x.test', {
    method: 'POST',
    headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }));
  const opsFor = (table, action) => db.ops.filter((op) => op.table === table && op.action === action);
  return { status: res.status, body: await res.json(), db, opsFor };
}

test('promote-guest: non-admin caller receives 403 and writes nothing', async () => {
  for (const role of ['player', 'guest']) {
    const r = await runPromoteGuest({ actorRole: role });
    assert.equal(r.status, 403);
    assert.match(r.body.error, /Only admins/);
    assert.equal(r.opsFor('profiles', 'update').length, 0);
    assert.equal(r.opsFor('players', 'update').length, 0);
    assert.equal(r.opsFor('audit_events', 'insert').length, 0);
  }
});

test('promote-guest: admin promote-only updates role to player and writes audit event', async () => {
  const r = await runPromoteGuest({ actorRole: 'admin', playerId: null });
  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.equal(r.body.promoted_profile_id, 'guest-1');
  assert.equal(r.body.linked_player_id, null);

  const profileUpdates = r.opsFor('profiles', 'update');
  assert.equal(profileUpdates.length, 1);
  assert.deepEqual(profileUpdates[0].values, { role: 'player' });
  assert.deepEqual(profileUpdates[0].filters, { id: 'guest-1', role: 'guest' });

  assert.equal(r.opsFor('players', 'update').length, 0);
  assert.equal(r.opsFor('player_roster_emails', 'upsert').length, 0);
  assert.equal(r.opsFor('activity_feed', 'insert').length, 0);

  const audits = r.opsFor('audit_events', 'insert').map((op) => op.values);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'admin_promoted_guest');
  assert.equal(audits[0].actor_profile_id, 'admin-1');
  assert.equal(audits[0].target_id, 'guest-1');
  assert.equal(audits[0].detail.linked_player_id, null);
});

test('promote-guest: admin promote + link unclaimed player upserts roster email and rolls back on profile failure', async () => {
  const ok = await runPromoteGuest({ actorRole: 'super_admin', playerId: 'p-unclaimed' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.success, true);
  assert.equal(ok.body.linked_player_id, 'p-unclaimed');

  const playerUpdates = ok.opsFor('players', 'update');
  assert.equal(playerUpdates.length, 1);
  assert.deepEqual(playerUpdates[0].values, { profile_id: 'guest-1' });
  assert.deepEqual(playerUpdates[0].filters, { id: 'p-unclaimed', profile_id: null });

  const profileUpdates = ok.opsFor('profiles', 'update');
  assert.equal(profileUpdates.length, 1);
  assert.deepEqual(profileUpdates[0].values, { role: 'player', display_name: 'Jordan Break' });

  const rosterUpserts = ok.opsFor('player_roster_emails', 'upsert');
  assert.equal(rosterUpserts.length, 1);
  assert.deepEqual(rosterUpserts[0].values, {
    player_id: 'p-unclaimed',
    email: 'guest@example.com',
    added_by: 'admin-1',
  });
  assert.deepEqual(rosterUpserts[0].options, { onConflict: 'player_id' });

  const audits = ok.opsFor('audit_events', 'insert').map((op) => op.values);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'admin_promoted_guest');
  assert.equal(audits[0].detail.linked_player_id, 'p-unclaimed');
  assert.equal(audits[0].detail.linked_player_name, 'Jordan Break');

  const feed = ok.opsFor('activity_feed', 'insert').map((op) => op.values);
  assert.equal(feed.length, 1);
  assert.equal(feed[0].actor_player_id, 'p-unclaimed');

  // Rollback when profile update fails after linking player
  const fail = await runPromoteGuest({
    actorRole: 'admin',
    playerId: 'p-unclaimed',
    promoteError: 'profile write failed',
  });
  assert.equal(fail.status, 500);
  assert.match(fail.body.error, /Could not promote that guest account/);

  const failPlayerUpdates = fail.opsFor('players', 'update');
  assert.equal(failPlayerUpdates.length, 2);
  assert.deepEqual(failPlayerUpdates[0].values, { profile_id: 'guest-1' });
  assert.deepEqual(failPlayerUpdates[1].values, { profile_id: null });
  assert.deepEqual(failPlayerUpdates[1].filters, { id: 'p-unclaimed', profile_id: 'guest-1' });
  assert.equal(fail.opsFor('player_roster_emails', 'upsert').length, 0);
  assert.equal(fail.opsFor('audit_events', 'insert').length, 0);
});

// --- create-challenge -------------------------------------------------------

async function runCreateChallenge({
  myPos = 15,
  theirPos = 10,
  raceLength = 5,
  discipline = '9 Ball',
  priorChallenges = 1,
  recentChallenges = [],
  activeCooldowns = [],
  settings = {
    min_race: 5,
    max_race: null,
    challenge_range: 5,
    first_challenge_range: 10,
    challenge_expiry_days: 2,
    challenge_weekly_limit: 2,
  },
} = {}) {
  let handler;
  const pushes = [];
  const db = fakeSupabase((op) => {
    if (op.table === 'league_settings') return { data: settings };
    if (op.table === 'players' && op.action === 'select') {
      if (op.filters.profile_id === 'user-1') return { data: { id: 'p-me', is_active: true, lock_in_right: false } };
      if (op.filters.id === 'p-me') return { data: { id: 'p-me', full_name: 'Challenger One' } };
      if (op.filters.id === 'p-them') return { data: { id: 'p-them', is_active: true, full_name: 'Defender Two' } };
    }
    if (op.table === 'rankings' && op.action === 'select') {
      if (op.filters.player_id === 'p-me') return { data: { position: myPos } };
      if (op.filters.player_id === 'p-them') return { data: { position: theirPos } };
    }
    if (op.table === 'rpc:expire_stale_challenges') return { data: null };
    if (op.table === 'challenges' && op.action === 'select') {
      if (op.selectOptions?.head) return { count: priorChallenges, data: null };
      if (op.filters.created_at) return { data: recentChallenges };
      return { data: [] };
    }
    if (op.table === 'cooldowns' && op.action === 'select') {
      return { data: activeCooldowns };
    }
    if (op.table === 'challenges' && op.action === 'insert') {
      return { data: { id: 'c-new', ...op.values } };
    }
    if (op.table === 'player_season_stats' && op.action === 'select') {
      return { data: { challenges_issued: 1, challenges_received: 1 } };
    }
    if (op.table === 'player_discipline_stats' && op.action === 'select') {
      return { data: { challenges_issued: 1, challenges_received: 1 } };
    }
    return {};
  });

  load('create-challenge/index.ts', {
    'supabase-js': { createClient: () => db },
    'sendPush': { sendPush: async (_db, playerId) => { pushes.push(playerId); } },
    'leagueTime': { formatLeagueDateTime: (iso) => `DT(${typeof iso === 'string' ? iso.slice(0, 10) : 'date'})` },
    'cors': { corsHeadersFor: () => ({ 'Access-Control-Allow-Origin': 'https://toc.monster' }) },
  }, (h) => { handler = h; });

  const res = await handler(new Request('https://x.test', {
    method: 'POST',
    headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenged_player_id: 'p-them', discipline, race_length: raceLength }),
  }));
  const opsFor = (table, action) => db.ops.filter((op) => op.table === table && op.action === action);
  return { status: res.status, body: await res.json(), db, pushes, opsFor };
}

test('create-challenge: enforces minimum race = 5 and valid disciplines', async () => {
  const tooShort = await runCreateChallenge({ raceLength: 4 });
  assert.equal(tooShort.status, 400);
  assert.match(tooShort.body.error, /at least 5/);
  assert.equal(tooShort.opsFor('challenges', 'insert').length, 0);

  const ok = await runCreateChallenge({ raceLength: 5 });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.challenge_id, 'c-new');
  assert.equal(ok.opsFor('challenges', 'insert').length, 1);
  assert.deepEqual(ok.pushes, ['p-them']);
});

test('create-challenge: enforces TOC canon challenge range rules across all rank tiers', async () => {
  // New member (first challenge): up to 10 spots above only
  assert.equal((await runCreateChallenge({ myPos: 15, theirPos: 5, priorChallenges: 0 })).status, 200);
  const firstTooFar = await runCreateChallenge({ myPos: 15, theirPos: 4, priorChallenges: 0 });
  assert.equal(firstTooFar.status, 400);
  assert.match(firstTooFar.body.error, /first challenge.*10 spots/i);
  const firstDown = await runCreateChallenge({ myPos: 15, theirPos: 16, priorChallenges: 0 });
  assert.equal(firstDown.status, 400);
  assert.match(firstDown.body.error, /ranked above you/i);

  // Regular non-top-10: up to 5 spots above only
  assert.equal((await runCreateChallenge({ myPos: 15, theirPos: 10, priorChallenges: 2 })).status, 200);
  const regTooFar = await runCreateChallenge({ myPos: 15, theirPos: 9, priorChallenges: 2 });
  assert.equal(regTooFar.status, 400);
  assert.match(regTooFar.body.error, /5 spots above/i);
  const regDown = await runCreateChallenge({ myPos: 15, theirPos: 16, priorChallenges: 2 });
  assert.equal(regDown.status, 400);
  assert.match(regDown.body.error, /only challenge players ranked above/i);

  // Top-10 (ranks 2-10): up or down 5 spots
  assert.equal((await runCreateChallenge({ myPos: 6, theirPos: 1, priorChallenges: 2 })).status, 200);
  assert.equal((await runCreateChallenge({ myPos: 6, theirPos: 11, priorChallenges: 2 })).status, 200);
  const top10TooFar = await runCreateChallenge({ myPos: 6, theirPos: 12, priorChallenges: 2 });
  assert.equal(top10TooFar.status, 400);
  assert.match(top10TooFar.body.error, /Top-10.*5 spots up or down/i);

  // Rank #1: can challenge anyone
  assert.equal((await runCreateChallenge({ myPos: 1, theirPos: 25, priorChallenges: 5 })).status, 200);
});

test('create-challenge: post-match cooldown gates challenging UP only and allows challenging DOWN', async () => {
  const futureExpiry = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
  const activeCooldowns = [{ type: 'post_match', expires_at: futureExpiry }];

  // Challenging UP (#6 -> #3) is blocked with 409
  const up = await runCreateChallenge({ myPos: 6, theirPos: 3, activeCooldowns });
  assert.equal(up.status, 409);
  assert.match(up.body.error, /post-match cooldown.*cannot challenge up/i);
  assert.match(up.body.error, /still challenge down/i);
  assert.equal(up.opsFor('challenges', 'insert').length, 0);

  // Challenging DOWN (#6 -> #10) is allowed despite active post_match cooldown
  const down = await runCreateChallenge({ myPos: 6, theirPos: 10, activeCooldowns });
  assert.equal(down.status, 200);
  assert.equal(down.body.challenge_id, 'c-new');
  assert.equal(down.opsFor('challenges', 'insert').length, 1);
});

test('create-challenge: weekly limit counts completed and withdrawn challenges, but refunds washes and expirations', async () => {
  // 1 completed + 1 withdrawn = 2 -> hits weekly limit of 2
  const blocked = await runCreateChallenge({
    recentChallenges: [
      { status: 'completed', cancel_reason: null },
      { status: 'cancelled', cancel_reason: 'withdrawn' },
    ],
  });
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /weekly challenge limit \(2 per 7 days\)/);
  assert.equal(blocked.opsFor('challenges', 'insert').length, 0);

  // 1 completed + wash + overdue + expired = only 1 counted -> allowed
  const allowed = await runCreateChallenge({
    recentChallenges: [
      { status: 'completed', cancel_reason: null },
      { status: 'cancelled', cancel_reason: 'wash' },
      { status: 'cancelled', cancel_reason: 'overdue' },
      { status: 'expired', cancel_reason: null },
    ],
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.challenge_id, 'c-new');
});

// --- respond-to-challenge ---------------------------------------------------

async function runRespondToChallenge({
  callerProfileId = 'user-challenged',
  callerPlayer = { id: 'p-challenged', full_name: 'Defender Two' },
  challenge = {
    id: 'c-1',
    challenger_id: 'p-challenger',
    challenged_id: 'p-challenged',
    discipline: '9 Ball',
    race_length: 5,
    status: 'pending',
    expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
  },
  action = 'propose',
  venue = 'Eagles 4040',
  scheduledAt = new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
  responseMessage = undefined,
  liveProposal = null,
  proposalRounds = 0,
  existingMatch = null,
  washCooldownId = 'cd-1',
} = {}) {
  let handler;
  const pushes = [];
  const db = fakeSupabase((op) => {
    if (op.table === 'rpc:expire_stale_challenges') return { data: null };
    if (op.table === 'rpc:apply_wash_cooldown') return { data: washCooldownId };
    if (op.table === 'league_settings') return { data: { venues: ['Eagles 4040', 'Valley Hub'], match_play_days: 10 } };
    if (op.table === 'players' && op.action === 'select') {
      if (op.filters.profile_id === callerProfileId) return { data: callerPlayer };
      if (op.filters.id === 'p-challenger') return { data: { id: 'p-challenger', full_name: 'Challenger One' } };
      if (op.filters.id === 'p-challenged') return { data: { id: 'p-challenged', full_name: 'Defender Two' } };
    }
    if (op.table === 'challenges' && op.action === 'select') return { data: challenge };
    if (op.table === 'challenges' && op.action === 'update') return { data: [{ id: challenge.id }] };
    if (op.table === 'challenge_proposals' && op.action === 'select') {
      if (op.selectOptions?.head) return { count: proposalRounds, data: null };
      return { data: liveProposal };
    }
    if (op.table === 'challenge_proposals' && op.action === 'update') return { data: [{ id: liveProposal?.id ?? 'prop-1' }] };
    if (op.table === 'matches' && op.action === 'select') return { data: existingMatch };
    if (op.table === 'matches' && op.action === 'insert') return { data: { id: 'm-new', ...op.values } };
    if (op.table === 'matches' && op.action === 'update') return { data: [{ id: existingMatch?.id ?? 'm-1' }] };
    return {};
  }, { id: callerProfileId });

  load('respond-to-challenge/index.ts', {
    'supabase-js': { createClient: () => db },
    'sendPush': { sendPush: async (_db, playerId) => { pushes.push(playerId); } },
    'leagueTime': { formatLeagueDateTime: (iso) => `DT(${typeof iso === 'string' ? iso.slice(0, 10) : 'date'})` },
    'cors': { corsHeadersFor: () => ({ 'Access-Control-Allow-Origin': 'https://toc.monster' }) },
  }, (h) => { handler = h; });

  const res = await handler(new Request('https://x.test', {
    method: 'POST',
    headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      challenge_id: challenge.id,
      action,
      venue,
      scheduled_at: scheduledAt,
      response_message: responseMessage,
    }),
  }));
  const opsFor = (table, opAction) => db.ops.filter((op) => op.table === table && op.action === opAction);
  return { status: res.status, body: await res.json(), db, pushes, opsFor };
}

test('respond-to-challenge: proposal and counter-proposal keep match unscheduled until accept_proposal', async () => {
  const slot1 = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
  const slot2 = new Date(Date.now() + 72 * 3600 * 1000).toISOString();

  // 1. Challenged player proposes first -> challenge moves to 'accepted', NO match created yet
  const firstProp = await runRespondToChallenge({
    action: 'propose',
    venue: 'Eagles 4040',
    scheduledAt: slot1,
    proposalRounds: 0,
  });
  assert.deepEqual([firstProp.status, firstProp.body], [200, { success: true }]);
  assert.equal(firstProp.opsFor('challenge_proposals', 'insert').length, 1);
  assert.equal(firstProp.opsFor('challenges', 'update')[0].values.status, 'accepted');
  assert.equal(firstProp.opsFor('matches', 'insert').length, 0, 'proposing must not schedule a match');

  // 2. Proposer cannot counter or accept their own live proposal
  const liveFromChallenged = { id: 'prop-1', proposed_by_player_id: 'p-challenged', venue: 'Eagles 4040', scheduled_at: slot1 };
  const selfCounter = await runRespondToChallenge({
    challenge: { id: 'c-1', challenger_id: 'p-challenger', challenged_id: 'p-challenged', discipline: '9 Ball', race_length: 5, status: 'accepted', expires_at: slot2 },
    action: 'propose',
    liveProposal: liveFromChallenged,
    proposalRounds: 1,
  });
  assert.equal(selfCounter.status, 409);
  assert.match(selfCounter.body.error, /already proposed/i);

  const selfAccept = await runRespondToChallenge({
    challenge: { id: 'c-1', challenger_id: 'p-challenger', challenged_id: 'p-challenged', discipline: '9 Ball', race_length: 5, status: 'accepted', expires_at: slot2 },
    action: 'accept_proposal',
    liveProposal: liveFromChallenged,
  });
  assert.equal(selfAccept.status, 409);
  assert.match(selfAccept.body.error, /own suggestion/i);

  // 3. Challenger counters -> supersedes prior proposal, inserts new proposal, still NO match created
  const counter = await runRespondToChallenge({
    callerProfileId: 'user-challenger',
    callerPlayer: { id: 'p-challenger', full_name: 'Challenger One' },
    challenge: { id: 'c-1', challenger_id: 'p-challenger', challenged_id: 'p-challenged', discipline: '9 Ball', race_length: 5, status: 'accepted', expires_at: slot2 },
    action: 'propose',
    venue: 'Valley Hub',
    scheduledAt: slot2,
    liveProposal: liveFromChallenged,
    proposalRounds: 1,
  });
  assert.deepEqual([counter.status, counter.body], [200, { success: true }]);
  assert.equal(counter.opsFor('challenge_proposals', 'update')[0].values.status, 'superseded');
  assert.equal(counter.opsFor('challenge_proposals', 'insert')[0].values.venue, 'Valley Hub');
  assert.equal(counter.opsFor('matches', 'insert').length, 0, 'counter-proposal must not schedule a match');

  // 4. Challenged player accepts challenger's counter -> match is scheduled and created
  const liveFromChallenger = { id: 'prop-2', proposed_by_player_id: 'p-challenger', venue: 'Valley Hub', scheduled_at: slot2 };
  const accepted = await runRespondToChallenge({
    challenge: { id: 'c-1', challenger_id: 'p-challenger', challenged_id: 'p-challenged', discipline: '9 Ball', race_length: 5, status: 'accepted', expires_at: slot2 },
    action: 'accept_proposal',
    liveProposal: liveFromChallenger,
  });
  assert.deepEqual([accepted.status, accepted.body], [200, { success: true }]);
  assert.equal(accepted.opsFor('challenge_proposals', 'update')[0].values.status, 'accepted');
  const challengeUpdate = accepted.opsFor('challenges', 'update')[0].values;
  assert.equal(challengeUpdate.status, 'scheduled');
  assert.equal(challengeUpdate.venue, 'Valley Hub');
  assert.ok(challengeUpdate.match_deadline);
  const matchInserts = accepted.opsFor('matches', 'insert');
  assert.equal(matchInserts.length, 1);
  assert.equal(matchInserts[0].values.status, 'scheduled');
  assert.equal(matchInserts[0].values.venue, 'Valley Hub');
  assert.equal(accepted.opsFor('notifications', 'insert')[0].values.length, 2);
});

test('respond-to-challenge: wash refunds weekly slot without penalty while withdrawal consumes weekly slot', async () => {
  const future = new Date(Date.now() + 48 * 3600 * 1000).toISOString();

  // Pending challenge cannot be washed (must accept/propose, decline, or challenger cancel)
  const pendingWash = await runRespondToChallenge({
    action: 'wash',
    challenge: { id: 'c-1', challenger_id: 'p-challenger', challenged_id: 'p-challenged', discipline: '9 Ball', race_length: 5, status: 'pending', expires_at: future },
  });
  assert.equal(pendingWash.status, 409);
  assert.match(pendingWash.body.error, /pending challenge cannot be washed/i);

  // Wash on accepted challenge writes cancel_reason: 'wash' (refunded in create-challenge) and applies challenger wash cooldown
  const washed = await runRespondToChallenge({
    action: 'wash',
    challenge: { id: 'c-1', challenger_id: 'p-challenger', challenged_id: 'p-challenged', discipline: '9 Ball', race_length: 5, status: 'accepted', expires_at: future },
  });
  assert.deepEqual([washed.status, washed.body], [200, { success: true }]);
  const washUpdate = washed.opsFor('challenges', 'update')[0].values;
  assert.deepEqual(washUpdate, { status: 'cancelled', cancel_reason: 'wash' });
  assert.deepEqual(washed.opsFor('rpc:apply_wash_cooldown', 'rpc')[0].values, { p_challenger_id: 'p-challenger' });

  // Challenger withdrawing their own pending challenge writes cancel_reason: 'withdrawn' (consumes weekly slot)
  const withdrawn = await runRespondToChallenge({
    callerProfileId: 'user-challenger',
    callerPlayer: { id: 'p-challenger', full_name: 'Challenger One' },
    action: 'cancel',
    challenge: { id: 'c-1', challenger_id: 'p-challenger', challenged_id: 'p-challenged', discipline: '9 Ball', race_length: 5, status: 'pending', expires_at: future },
  });
  assert.deepEqual([withdrawn.status, withdrawn.body], [200, { success: true }]);
  const withdrawUpdate = withdrawn.opsFor('challenges', 'update')[0].values;
  assert.deepEqual(withdrawUpdate, { status: 'cancelled', cancel_reason: 'withdrawn' });
  assert.equal(withdrawn.opsFor('rpc:apply_wash_cooldown', 'rpc').length, 0);

  // Cross-check canon consistency with create-challenge: wash does not count, withdrawn does
  const withWash = await runCreateChallenge({
    recentChallenges: [{ status: 'completed', cancel_reason: null }, washUpdate],
  });
  assert.equal(withWash.status, 200, 'a washed challenge must not consume a weekly slot');

  const withWithdrawal = await runCreateChallenge({
    recentChallenges: [{ status: 'completed', cancel_reason: null }, withdrawUpdate],
  });
  assert.equal(withWithdrawal.status, 409, 'a withdrawn challenge must consume a weekly slot');
});

// --- manage-treasury --------------------------------------------------------

async function runManageTreasury({
  actorRole = 'super_admin',
  payload = { entry_type: 'credit', amount_cents: 2500, description: '  Match fee deposit  ' },
  reversedEntry = { id: 'entry-old' },
  rpcResult = { data: 'entry-new', error: null },
} = {}) {
  let handler;
  const db = fakeSupabase((op) => {
    if (op.table === 'profiles' && op.action === 'select') return { data: { role: actorRole } };
    if (op.table === 'treasury_ledger' && op.action === 'select') return { data: reversedEntry };
    if (op.table === 'rpc:record_treasury_entry') return rpcResult;
    return {};
  }, { id: 'actor-1' });

  load('manage-treasury/index.ts', {
    'supabase-js': { createClient: () => db },
    'cors': { corsHeadersFor: () => ({ 'Access-Control-Allow-Origin': 'https://toc.monster' }) },
  }, (h) => { handler = h; });

  const res = await handler(new Request('https://x.test', {
    method: 'POST',
    headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }));
  const opsFor = (table, opAction) => db.ops.filter((op) => op.table === table && op.action === opAction);
  return { status: res.status, body: await res.json(), db, opsFor };
}

test('manage-treasury: rejects non-super_admin roles (including admin) with 403 and touches nothing', async () => {
  for (const role of ['guest', 'player', 'admin']) {
    const r = await runManageTreasury({ actorRole: role });
    assert.equal(r.status, 403, `role ${role} must be forbidden from managing treasury`);
    assert.match(r.body.error, /Super admin access required/);
    assert.equal(r.opsFor('rpc:record_treasury_entry', 'rpc').length, 0);
    assert.equal(r.opsFor('treasury_ledger', 'select').length, 0);
  }
});

test('manage-treasury: super_admin invokes atomic record_treasury_entry RPC cleanly', async () => {
  const credit = await runManageTreasury({
    actorRole: 'super_admin',
    payload: { entry_type: 'credit', amount_cents: 2500, description: '  League dues  ' },
  });
  assert.deepEqual([credit.status, credit.body], [200, { entry_id: 'entry-new' }]);
  const rpcs = credit.opsFor('rpc:record_treasury_entry', 'rpc');
  assert.equal(rpcs.length, 1);
  assert.deepEqual(rpcs[0].values, {
    p_actor_profile_id: 'actor-1',
    p_entry_type: 'credit',
    p_amount_cents: 2500,
    p_description: 'League dues',
    p_reversed_entry_id: null,
  });

  // Reversal validates target ledger entry exists before calling atomic RPC
  const reversal = await runManageTreasury({
    actorRole: 'super_admin',
    payload: { entry_type: 'reversal', amount_cents: 500, description: 'Duplicate fee', reversed_entry_id: 'entry-old' },
  });
  assert.deepEqual([reversal.status, reversal.body], [200, { entry_id: 'entry-new' }]);
  assert.equal(reversal.opsFor('treasury_ledger', 'select').length, 1);
  assert.equal(reversal.opsFor('rpc:record_treasury_entry', 'rpc')[0].values.p_reversed_entry_id, 'entry-old');

  // Validation rejects non-positive credit without hitting RPC
  const invalid = await runManageTreasury({
    actorRole: 'super_admin',
    payload: { entry_type: 'credit', amount_cents: 0, description: 'Zero' },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.opsFor('rpc:record_treasury_entry', 'rpc').length, 0);
});

