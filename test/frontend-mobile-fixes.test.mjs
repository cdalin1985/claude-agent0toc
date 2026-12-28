import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('PoolBall always uses dark ink inside the white number circle and unique SVG IDs', () => {
  const src = read('src/components/PoolBall.tsx');
  assert.match(src, /useId\(/, 'PoolBall must generate unique SVG gradient/clip IDs via useId()');
  assert.match(src, /fill="#1A1A1A"/, 'PoolBall number text must use dark ink over the white circle');
  assert.doesNotMatch(src, /isDark\s*\?\s*'#FFFFFF'/, 'PoolBall must not paint white text on the white number circle');
});

test('clearChunkReloadFlag runs after chunk resolution, not before React mounts routes', () => {
  const main = read('src/main.tsx');
  const lazy = read('src/lib/lazyWithRetry.ts');
  assert.doesNotMatch(main, /clearChunkReloadFlag/, 'main.tsx must not clear the chunk reload guard before lazy routes load');
  assert.match(lazy, /await factory\(\)[\s\S]*clearChunkReloadFlag\(\)/, 'lazyWithRetry must clear the flag only after factory() resolves');
});

test('ErrorBoundary recovery button does not rely on undefined .btn-crimson class', () => {
  const src = read('src/components/ErrorBoundary.tsx');
  assert.doesNotMatch(src, /\bbtn-crimson\b/, 'ErrorBoundary must not reference undefined .btn-crimson');
});

test('date inputs use local calendar date helper instead of UTC toISOString()', () => {
  for (const rel of ['src/pages/ChallengesPage.tsx', 'src/pages/NotificationsPage.tsx']) {
    const src = read(rel);
    assert.doesNotMatch(src, /min=\{new Date\(\)\.toISOString\(\)\.split\('T'\)\[0\]\}/, `${rel} must not use UTC date min`);
    assert.match(src, /min=\{getLocalDateString\(\)\}/, `${rel} must use getLocalDateString() for date min`);
  }
});

test('top fixed chrome respects iOS env(safe-area-inset-top)', () => {
  for (const rel of [
    'src/components/TopHeader.tsx',
    'src/components/OfflineBanner.tsx',
    'src/components/PWAInstallBanner.tsx',
    'src/components/SideMenu.tsx',
    'src/components/Layout.tsx',
  ]) {
    const src = read(rel);
    assert.match(src, /safe-area-inset-top/, `${rel} must account for env(safe-area-inset-top)`);
  }
});

test('RankingsPage honors ?challenge=1 by switching to Can Challenge tab', () => {
  const src = read('src/pages/RankingsPage.tsx');
  assert.match(src, /challengeMode\s*\?\s*'near'\s*:\s*tab/, 'RankingsPage must activate near tab when ?challenge=1');
});

test('ChallengesPage hides wash in RespondModal while pending and uses SPA Link for /rules', () => {
  const src = read('src/pages/ChallengesPage.tsx');
  assert.doesNotMatch(src, /<a\s+href="\/rules"/, 'ChallengesPage must use React Router Link instead of <a href="/rules">');
  assert.match(src, /\{negotiating\s*&&\s*\([\s\S]*We couldn't agree on a time/, 'RespondModal must only offer wash once negotiating');
});

test('PlayerPage hides Head-to-Head on own profile and shows own details', () => {
  const src = read('src/pages/PlayerPage.tsx');
  assert.match(src, /!isSelf\s*&&\s*myPlayer[\s\S]{0,200}<HeadToHeadStrip\b/, 'PlayerPage must not render Head-to-Head against yourself');
  assert.match(src, /canSeeDetails\s*=\s*showDetails\s*\|\|\s*isSelf/, 'PlayerPage must show own details to self');
});

test('ClaimPage offers a Sign out escape hatch', () => {
  const src = read('src/pages/ClaimPage.tsx');
  assert.match(src, /supabase\.auth\.signOut\(\)/, 'ClaimPage must let a trapped user sign out');
});

test('AdminPage uses Navigate component and formatTimeUntil for challenge expiry', () => {
  const src = read('src/pages/AdminPage.tsx');
  const challenges = read('src/components/admin/ChallengesTab.tsx');
  assert.match(src, /return <Navigate to="\/" replace \/>/, 'AdminPage must not call navigate() during render');
  assert.match(challenges, /Expires \{formatTimeUntil\(c\.expires_at\)\}/, 'ChallengesTab must format future expires_at with formatTimeUntil');
});

test('usePushNotifications checks database errors instead of silently ignoring them', () => {
  const src = read('src/hooks/usePushNotifications.ts');
  assert.match(src, /error:\s*dbError/, 'usePushNotifications must inspect Supabase upsert/delete errors');
  assert.match(src, /'Notification' in window/, 'usePushNotifications must check Notification availability');
});

test('8 Ball, 9 Ball, and 10 Ball use official PoolBall icons (yellow-stripe 9, blue-stripe 10)', () => {
  const poolBall = read('src/components/PoolBall.tsx');
  assert.match(poolBall, /9:\s*\{\s*color:\s*'#F5D800',\s*stripe:\s*true\s*\}/);
  assert.match(poolBall, /10:\s*\{\s*color:\s*'#003DA5',\s*stripe:\s*true\s*\}/);

  const challenge = read('src/pages/ChallengePage.tsx');
  assert.match(challenge, /value:\s*'9 Ball',\s*ball:\s*9/);
  assert.match(challenge, /value:\s*'10 Ball',\s*ball:\s*10/);
  assert.match(challenge, /<PoolBall position=\{d\.ball\}/);
  assert.doesNotMatch(challenge, /🔵|🟡/);

  const player = read('src/pages/PlayerPage.tsx');
  assert.match(player, /'9 Ball':\s*9,\s*'10 Ball':\s*10/);
  assert.match(player, /<PoolBall position=\{DISC_BALL\[d\]\}/);
  assert.doesNotMatch(player, /🔵|🟡/);
});

test('SideMenu stacks above BottomNav and clears iOS safe-area-inset-bottom', () => {
  const src = read('src/components/SideMenu.tsx');
  assert.match(src, /z-\[65\]/, 'SideMenu backdrop must sit above fixed BottomNav/TopHeader (z-50)');
  assert.match(src, /z-\[70\]/, 'SideMenu drawer must sit above fixed BottomNav/TopHeader (z-50)');
  assert.match(src, /safe-area-inset-bottom/, 'SideMenu must reserve bottom safe-area clearance so Settings/Sign Out stay fully visible');
});
