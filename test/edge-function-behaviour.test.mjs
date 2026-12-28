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
function fakeSupabase(answer) {
  const ops = [];
  const query = (table) => {
    const op = { table, action: 'select', values: undefined, filters: {} };
    const run = async () => {
      ops.push(op);
      return { data: null, error: null, ...(await answer(op)) };
    };
    const builder = {
      then: (resolve, reject) => run().then(resolve, reject),
      single: () => run(),
      maybeSingle: () => run(),
    };
    for (const action of ['insert', 'update', 'delete']) {
      builder[action] = (values) => { op.action = action; op.values = values; return builder; };
    }
    for (const filter of ['eq', 'in', 'ilike']) {
      builder[filter] = (column, value) => { op.filters[column] = value; return builder; };
    }
    for (const noop of ['select', 'order', 'limit']) builder[noop] = () => builder;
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
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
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
