import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { QueryClient } from '@tanstack/react-query';

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), 'utf8');

const {
  OFFLINE_CACHE_STORAGE_KEY,
  OFFLINE_CACHE_MAX_AGE_MS,
  isPersistableQueryKey,
  hydrateQueryClient,
  persistQueryClientSnapshot,
  clearOfflineQueryCache,
} = await import('../src/lib/offlineCache.ts');

function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

test('offlineCache persists only public non-sensitive read queries', () => {
  assert.equal(isPersistableQueryKey(['rankings']), true);
  assert.equal(isPersistableQueryKey(['league-settings']), true);
  assert.equal(isPersistableQueryKey(['active-challenge-player-ids']), true);
  assert.equal(isPersistableQueryKey(['matches', 'public-preview']), true);
  assert.equal(isPersistableQueryKey(['matches', 'league']), true);

  for (const privateKey of [
    ['notifications', 'unread-count', 'p1'],
    ['treasury'],
    ['admin-players'],
    ['admin-disputes'],
    ['home-pending-challenges', 'p1'],
    ['activity-feed', 'preview'],
    ['matches', 'player-uuid-123'],
    ['comment-mutes'],
  ]) {
    assert.equal(isPersistableQueryKey(privateKey), false, `private key ${JSON.stringify(privateKey)} must not be persisted`);
  }
});

test('offlineCache round-trips public queries and drops private or expired entries', () => {
  const storage = memoryStorage();
  const now = 1_800_000_000_000;
  const writer = new QueryClient();

  writer.setQueryData(['rankings'], [{ id: 'r1', position: 1 }], { updatedAt: now - 5_000 });
  writer.setQueryData(['league-settings'], { min_race: 5 }, { updatedAt: now - 5_000 });
  writer.setQueryData(['treasury'], { balance_cents: 99999 }, { updatedAt: now - 5_000 });
  writer.setQueryData(['notifications', 'unread-count', 'p1'], 3, { updatedAt: now - 5_000 });

  assert.equal(persistQueryClientSnapshot(writer, storage, now), true);
  assert.ok(storage.getItem(OFFLINE_CACHE_STORAGE_KEY));

  // Hydrate into a fresh client right away — public keys appear, private ones never do.
  const reader = new QueryClient();
  const hydrated = hydrateQueryClient(reader, storage, now);
  assert.equal(hydrated, 2);
  assert.deepEqual(reader.getQueryData(['rankings']), [{ id: 'r1', position: 1 }]);
  assert.deepEqual(reader.getQueryData(['league-settings']), { min_race: 5 });
  assert.equal(reader.getQueryData(['treasury']), undefined);
  assert.equal(reader.getQueryData(['notifications', 'unread-count', 'p1']), undefined);

  // Hydrate after 24h TTL — stale snapshot is ignored.
  const staleReader = new QueryClient();
  assert.equal(hydrateQueryClient(staleReader, storage, now + OFFLINE_CACHE_MAX_AGE_MS + 1000), 0);
  assert.equal(staleReader.getQueryData(['rankings']), undefined);

  // Corrupt JSON does not throw.
  storage.setItem(OFFLINE_CACHE_STORAGE_KEY, '{not-json');
  assert.equal(hydrateQueryClient(staleReader, storage, now), 0);

  clearOfflineQueryCache(storage);
  assert.equal(storage.getItem(OFFLINE_CACHE_STORAGE_KEY), null);
});

test('App.tsx wires offline query hydration and persistence', () => {
  const app = read('src/App.tsx');
  assert.match(app, /hydrateQueryClient\(queryClient\)/);
  assert.match(app, /attachOfflineQueryPersistence\(queryClient\)/);
});

test('Layout.tsx avoids identity refetch and realtime teardown on TOKEN_REFRESHED', () => {
  const layout = read('src/components/Layout.tsx');
  assert.match(layout, /event === 'TOKEN_REFRESHED'/);
  assert.match(layout, /const realtimeUserId = session\?\.user\?\.id \?\? null/);
  assert.match(layout, /\}, \[realtimeUserId, queryClient\]\);/);
  assert.doesNotMatch(layout, /\}, \[session, queryClient\]\);/);
});

test('sw.js uses existing PNG icon and monochrome PNG badge for Web Push notifications', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /const CACHE_VERSION = 'toc-v5'/);
  assert.match(sw, /icon:\s*'\/icon-192\.png'/);
  assert.match(sw, /badge:\s*'\/badge-96\.png'/);
  assert.doesNotMatch(sw, /icon:\s*'\/toc-icon\.svg'/);
  assert.doesNotMatch(sw, /badge:\s*'\/toc-icon\.svg'/);
  assert.equal(existsSync(join(root, 'public/icon-192.png')), true);
  assert.equal(existsSync(join(root, 'public/badge-96.png')), true);
});

test('manage-treasury Edge Function uses atomic record_treasury_entry RPC instead of separate inserts', async () => {
  const src = read('supabase/functions/manage-treasury/index.ts');
  assert.match(src, /rpc\('record_treasury_entry'/);
  assert.doesNotMatch(src, /from\('treasury_ledger'\)\.insert/);
  assert.doesNotMatch(src, /from\('audit_events'\)\.insert/);
  assert.doesNotMatch(src, /from\('activity_feed'\)\.insert/);

  // Behavioral test: execute the handler with a fake Supabase client.
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  let handler;
  const rpcCalls = [];
  const fakeDb = {
    auth: { getUser: async () => ({ data: { user: { id: 'super-1' } } }) },
    from: (table) => ({
      select: () => ({
        eq: () => ({
          single: async () => (table === 'profiles' ? { data: { role: 'super_admin' } } : { data: null }),
        }),
      }),
    }),
    rpc: async (fn, args) => {
      rpcCalls.push({ fn, args });
      return { data: 'entry-uuid-123', error: null };
    },
  };
  const stubs = {
    'http/server': { serve: (h) => { handler = h; } },
    'supabase-js': { createClient: () => fakeDb },
    'cors': { corsHeadersFor: () => ({ 'Access-Control-Allow-Origin': 'https://toc.monster' }) },
  };
  const requireStub = (name) => {
    const key = Object.keys(stubs).find((k) => name.includes(k));
    assert.ok(key, `unexpected import ${name}`);
    return stubs[key];
  };
  const Deno = { env: { get: () => 'test-val' } };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'Deno', 'console', outputText)(
    requireStub, module, module.exports, Deno, { info() {}, warn() {}, error() {} },
  );

  const res = await handler(new Request('https://x.test', {
    method: 'POST',
    headers: { Authorization: 'Bearer tok' },
    body: JSON.stringify({ entry_type: 'credit', amount_cents: 5000, description: '  Bar sponsorship  ' }),
  }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { entry_id: 'entry-uuid-123' });
  assert.deepEqual(rpcCalls, [{
    fn: 'record_treasury_entry',
    args: {
      p_actor_profile_id: 'super-1',
      p_entry_type: 'credit',
      p_amount_cents: 5000,
      p_description: 'Bar sponsorship',
      p_reversed_entry_id: null,
    },
  }]);
});
