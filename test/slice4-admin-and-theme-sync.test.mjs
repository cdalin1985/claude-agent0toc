import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('AdminPage is split into a slim lazy-loaded shell with 9 tab modules under src/components/admin/', () => {
  const adminPage = read('src/pages/AdminPage.tsx');
  const lines = adminPage.split(/\r?\n/).length;
  assert.ok(lines < 150, `expected slim AdminPage.tsx (<150 lines), got ${lines}`);

  const expectedTabs = [
    'DisputesTab',
    'ChallengesTab',
    'MatchesAdminTab',
    'RankingsTab',
    'PlayersTab',
    'TreasuryTab',
    'Rank1Tab',
    'SettingsTab',
    'AuditTab',
  ];

  for (const tab of expectedTabs) {
    assert.equal(existsSync(join(root, `src/components/admin/${tab}.tsx`)), true, `missing ${tab}.tsx`);
    assert.match(adminPage, new RegExp(`lazyWithRetry\\(\\(\\) => import\\('\\.\\.\\/components\\/admin\\/${tab}'\\)\\)`));
  }
});

test('light-theme dark flashes are eliminated in RouteFallback, LoadingScreen, AmbientBackground, and pre-paint bootstrap', () => {
  const app = read('src/App.tsx');
  assert.doesNotMatch(app, /bg-\[#0D0D0D\]/, 'RouteFallback must use theme background var instead of hardcoded #0D0D0D');
  assert.match(app, /bg-\[var\(--toc-theme-bg/);

  const loading = read('src/components/LoadingScreen.tsx');
  assert.doesNotMatch(loading, /bg-\[#0D0D0D\]/, 'LoadingScreen must use theme background var');
  assert.match(loading, /bg-\[var\(--toc-theme-bg/);

  const html = read('index.html');
  assert.match(html, /<script src="\/theme-init\.js"><\/script>/, 'index.html must load CSP-safe pre-paint theme-init.js');
  assert.equal(existsSync(join(root, 'public/theme-init.js')), true);

  const css = read('src/theme/themes.css');
  assert.match(css, /html\[data-theme='obys-grids'\] \.toc-ambient-bg/);
  assert.match(css, /html\[data-theme='obys-grids'\] \.skeleton/);
});

test('ThemeProvider syncs theme_name and custom_theme_colors to Supabase player_preferences', () => {
  const provider = read('src/theme/ThemeProvider.tsx');
  assert.match(provider, /from\('player_preferences'\)/);
  assert.match(provider, /theme_name/);
  assert.match(provider, /custom_theme_colors/);

  const migration = read('supabase/migrations/20261228070000_player_theme_preferences.sql');
  assert.match(migration, /ADD COLUMN IF NOT EXISTS theme_name TEXT/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS custom_theme_colors JSONB/i);
  assert.match(migration, /GRANT UPDATE \(theme_name, custom_theme_colors\)/i);
});
