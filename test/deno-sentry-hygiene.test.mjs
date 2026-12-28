import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('supabase/functions/deno.json pins @supabase/supabase-js to an exact version', () => {
  const denoConfig = JSON.parse(read('supabase/functions/deno.json'));
  const supaSpec = denoConfig?.imports?.['@supabase/supabase-js'];
  assert.equal(typeof supaSpec, 'string', 'deno.json must map @supabase/supabase-js');
  assert.match(supaSpec, /^npm:@supabase\/supabase-js@\d+\.\d+\.\d+$/, 'supabase-js must be pinned to an exact semver version');
});

test('all Edge Functions use built-in Deno.serve and mapped @supabase/supabase-js (no deno.land/std or unpinned esm.sh)', () => {
  const fnDirs = readdirSync(join(root, 'supabase/functions'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .map((d) => d.name)
    .sort();

  assert.equal(fnDirs.length, 16, `expected 16 Edge Functions, found ${fnDirs.length}`);

  for (const name of fnDirs) {
    const src = read(`supabase/functions/${name}/index.ts`);
    assert.doesNotMatch(src, /deno\.land\/std/, `${name} must not import from deno.land/std`);
    assert.doesNotMatch(src, /esm\.sh\/@supabase\/supabase-js/, `${name} must import @supabase/supabase-js via deno.json`);
    assert.match(src, /Deno\.serve\(/, `${name} must use built-in Deno.serve()`);
    assert.match(src, /from '@supabase\/supabase-js'/, `${name} must import from '@supabase/supabase-js'`);
  }
});

test('Sentry client keeps sendDefaultPii: false, sets release, and only attaches anonymized user id + role tag', () => {
  const sentrySrc = read('src/lib/sentry.ts');
  assert.match(sentrySrc, /sendDefaultPii:\s*false/);
  assert.match(sentrySrc, /release:\s*resolveSentryRelease\(\)/);
  assert.match(sentrySrc, /Sentry\.setUser\(\{\s*id:\s*user\.id\s*\}\)/);
  assert.match(sentrySrc, /Sentry\.setTag\('user_role'/);
  assert.doesNotMatch(sentrySrc, /setUser\([^)]*email/);
  assert.doesNotMatch(sentrySrc, /setUser\([^)]*username/);
  assert.doesNotMatch(sentrySrc, /setUser\([^)]*ip_address/);

  const layoutSrc = read('src/components/Layout.tsx');
  assert.match(layoutSrc, /setSentryUserContext/);
});

test('vite.config.ts gates @sentry/vite-plugin source maps on SENTRY_AUTH_TOKEN and deletes uploaded maps', () => {
  const viteSrc = read('vite.config.ts');
  assert.match(viteSrc, /from '@sentry\/vite-plugin'/);
  assert.match(viteSrc, /process\.env\.SENTRY_AUTH_TOKEN/);
  assert.match(viteSrc, /sourcemap:\s*uploadSentrySourceMaps \? 'hidden' : false/);
  assert.match(viteSrc, /delete:\s*true/);
});

test('CI workflow runs deno check on Edge Functions and Playwright E2E smoke tests', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /deno check --config supabase\/functions\/deno\.json/);
  assert.match(ci, /npm run test:e2e/);
});
