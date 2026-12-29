// Regression coverage for PR 4: Player UX, realtime proposals, optimistic
// scoreboard, SideMenu/Settings/Rules cleanup, Neon Billiards theme tokens,
// a11y/scrollbars, and typed Supabase client.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { readSettingsSources } from './_settingsSource.mjs';

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), 'utf8');

test('Supabase client is typed with Database', () => {
  const client = read('src/lib/supabase.ts');
  assert.match(client, /import type \{ Database \} from '\.\.\/types\/database'/);
  assert.match(client, /createClient<Database>\(/);
});

test('PlayerStatusStrip tracks weekly limit, active cooldowns, and lock-in and renders on Home and Challenges', () => {
  const strip = read('src/components/PlayerStatusStrip.tsx');
  assert.match(strip, /post_match.*post_wash.*post_return/);
  assert.match(strip, /countsAgainstWeeklyLimit/);
  assert.match(strip, /locked_in/);
  assert.match(strip, /Weekly challenges:/);

  const home = read('src/pages/HomePage.tsx');
  const challenges = read('src/pages/ChallengesPage.tsx');
  assert.match(home, /<PlayerStatusStrip\b/);
  assert.match(challenges, /<PlayerStatusStrip\b/);
});

test('PlayerPage match history shows opponent names and clickable player & match links', () => {
  const player = read('src/pages/PlayerPage.tsx');
  assert.match(player, /to=\{`\/player\/\$\{opponentId\}`\}/);
  assert.match(player, /to=\{`\/match\/\$\{m\.id\}`\}/);
  assert.match(player, /\{opponentName\}/);
});

test('Layout subscribes to challenge_proposals realtime changes via coalesced invalidation', () => {
  const layout = read('src/components/Layout.tsx');
  assert.match(layout, /table: 'challenge_proposals'/);
  assert.match(layout, /invalidate\('challenge-proposals', 'challenges', 'home-pending-challenges'\)/);
});

test('MatchPage updates scoreboard optimistically and rolls back on failure', () => {
  const match = read('src/pages/MatchPage.tsx');
  assert.match(match, /const previousMatch = qc\.getQueryData<Match \| null>\(queryKey\)/);
  assert.match(match, /qc\.setQueryData<Match \| null>\(queryKey, \(current\) =>/);
  assert.match(match, /qc\.setQueryData<Match \| null>\(queryKey, previousMatch\)/);
});

test('SideMenu includes Treasury, Activity, Rules, Admin links and accessible navigation semantics', () => {
  const menu = read('src/components/SideMenu.tsx');
  for (const path of ['/treasury', '/activity', '/rules', '/admin']) {
    assert.match(menu, new RegExp(`path: '${path}'`), `SideMenu missing link to ${path}`);
  }
  assert.match(menu, /profile\.role\.replace\(\/_\/g, ' '\)/);
  assert.match(menu, /aria-current=\{isActive \? 'page' : undefined\}/);
});

test('dead Sound Effects toggle and old Facebook callout copy are removed', () => {
  const settings = readSettingsSources(root);
  const uiStore = read('src/stores/uiStore.ts');
  const rules = read('src/pages/RulesPage.tsx');

  assert.doesNotMatch(settings, /Sound Effects|soundEnabled|setSoundEnabled/);
  assert.doesNotMatch(uiStore, /soundEnabled|setSoundEnabled/);
  assert.doesNotMatch(rules, /Facebook/i);
  assert.match(settings, /prefs\.push_enabled \? <Bell size=\{18\} \/> : <BellOff size=\{18\} \/>/);
});

test('Neon Billiards wires --color-* variables, BottomNav has a11y landmarks, and scrollbars are modernized', () => {
  const themes = read('src/theme/themes.css');
  const indexCss = read('src/index.css');
  const bottomNav = read('src/components/BottomNav.tsx');

  assert.match(themes, /:root\[data-theme='neon-billiards'\][\s\S]*--color-bg-surface:/);
  assert.match(themes, /:root\[data-theme='neon-billiards'\][\s\S]*--color-accent-primary:/);
  assert.match(themes, /--toc-nav-bg:/);
  assert.match(themes, /--toc-scrollbar-thumb:/);

  assert.match(indexCss, /scrollbar-width:\s*thin/);
  assert.match(indexCss, /scrollbar-color:\s*var\(--toc-scrollbar-thumb/);

  assert.match(bottomNav, /aria-label="Primary navigation"/);
  assert.match(bottomNav, /aria-current=\{active \? 'page' : undefined\}/);
});
