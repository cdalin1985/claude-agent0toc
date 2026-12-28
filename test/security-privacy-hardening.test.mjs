import { listAdminFiles } from './_adminSource.mjs';
import { listSettingsFiles } from './_settingsSource.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), 'utf8');

const { isAllowedOrigin, corsHeadersFor } = await import('../supabase/functions/_shared/cors.ts');

test('shared CORS helper allows TOC production, Vercel preview, and localhost origins only', () => {
  for (const allowed of [
    'https://toc.monster',
    'https://www.toc.monster',
    'https://toc-app.vercel.app',
    'https://toc-app-git-feat-test.vercel.app',
    'http://localhost:5173',
    'http://127.0.0.1:4173',
  ]) {
    assert.equal(isAllowedOrigin(allowed), true, `expected ${allowed} to be allowed`);
    const headers = corsHeadersFor(new Request('https://example.test', { headers: { Origin: allowed } }));
    assert.equal(headers['Access-Control-Allow-Origin'], allowed);
    assert.equal(headers['Vary'], 'Origin');
  }

  for (const blocked of [
    'https://evil.example',
    'https://toc.monster.evil.example',
    'https://toc-app.evil.example',
    'http://toc.monster',
    'null',
    '',
  ]) {
    assert.equal(isAllowedOrigin(blocked), false, `expected ${blocked} to be rejected`);
    const headers = corsHeadersFor(new Request('https://example.test', { headers: blocked ? { Origin: blocked } : {} }));
    assert.equal(headers['Access-Control-Allow-Origin'], 'https://toc.monster');
    assert.equal(headers['Vary'], 'Origin');
  }
});

test('every Edge Function uses _shared/cors.ts and none ships wildcard CORS (*)', () => {
  const fnDir = join(root, 'supabase', 'functions');
  const entries = readdirSync(fnDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'));

  assert.ok(entries.length >= 16, 'expected at least 16 edge functions');

  for (const entry of entries) {
    const src = read(join('supabase', 'functions', entry.name, 'index.ts'));
    assert.doesNotMatch(
      src,
      /['"]Access-Control-Allow-Origin['"]\s*:\s*['"]\*['"]/,
      `${entry.name} still defines wildcard Access-Control-Allow-Origin: *`,
    );
    assert.match(
      src,
      /from '\.\.\/_shared\/cors\.ts'/,
      `${entry.name} does not import ../_shared/cors.ts`,
    );
    assert.match(
      src,
      /corsHeadersFor\(req\)/,
      `${entry.name} does not compute per-request headers with corsHeadersFor(req)`,
    );
  }
});

test('ActivityPage hides the Treasury filter from anon and guest visitors and caps batch comments', () => {
  const src = read('src/pages/ActivityPage.tsx');
  assert.match(src, /canViewTreasury/);
  assert.match(src, /f\.key !== 'treasury'/);
  assert.match(src, /\.in\('target_id',\s*feedIds\)[\s\S]*?\.limit\(200\)/);
});

test('CommentsSection bounds comment reads and includes admin mute/unmute controls', () => {
  const src = read('src/components/CommentsSection.tsx');
  assert.match(src, /\.limit\(limit\)/);
  assert.match(src, /Load more comments/);
  assert.match(src, /from\('comment_mutes'\)/);
  assert.match(src, /Mute \$\{comment\.author_name\} from commenting/);
});

test('client code never runs select("*") against public.players directly (uses players_public)', () => {
  const srcFiles = [
    'src/components/Layout.tsx',
    'src/pages/ClaimPage.tsx',
    ...listSettingsFiles(),
    ...listAdminFiles(),
    'src/hooks/useRankings.ts',
  ];
  for (const file of srcFiles) {
    const src = read(file);
    assert.doesNotMatch(
      src,
      /from\('players'\)\s*\.select\('\*'\)/,
      `${file} still calls .from('players').select('*') instead of players_public`,
    );
  }
});
