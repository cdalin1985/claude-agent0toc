// The browser half of multi-device push. Delivery is covered by
// edge-function-behaviour.test.mjs and the table by 23_supabase_hardening_assert.sql.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const hook = readFileSync(join(process.cwd(), 'src/hooks/usePushNotifications.ts'), 'utf8');

test('subscribing adds this device instead of replacing the last one', () => {
  assert.match(hook, /onConflict: 'player_id,endpoint'/);
  assert.doesNotMatch(hook, /onConflict: 'player_id'/);
});

test('unsubscribing removes this device only', () => {
  assert.match(hook, /\.delete\(\)\s*\.eq\('player_id', player\.id\)\s*\.eq\('endpoint', sub\.endpoint\)/);
});

test('replaces a stale browser subscription when the VAPID public key changes', () => {
  assert.match(hook, /existing\.options\?\.applicationServerKey/);
  assert.match(hook, /!arrayBuffersEqual\(existingKey, desiredKey\)/);
  assert.match(hook, /existing\.unsubscribe\(\)/);
});
