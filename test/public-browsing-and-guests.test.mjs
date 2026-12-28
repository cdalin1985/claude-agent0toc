import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { readSettingsSources } from './_settingsSource.mjs';

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), 'utf8');

const {
  GUEST_PRIVACY_NOTICE,
  validateGuestUsername,
  isDuplicateUsernameError,
} = await import('../src/lib/guestUsername.ts');

test('guest username validator matches the database constraint', () => {
  assert.equal(validateGuestUsername('RailBird406'), null);
  assert.equal(validateGuestUsername('Cue Stick_9'), null);
  assert.equal(validateGuestUsername('AB'), null);

  assert.notEqual(validateGuestUsername('A'), null, '1-char username should be rejected');
  assert.notEqual(validateGuestUsername('   '), null, 'blank username should be rejected');
  assert.notEqual(validateGuestUsername('A'.repeat(25)), null, '25-char username should be rejected');
  assert.notEqual(validateGuestUsername('_leading'), null, 'leading punctuation should be rejected');
  assert.notEqual(validateGuestUsername('bad@handle'), null, 'disallowed symbol should be rejected');
});

test('duplicate username error detection catches Postgres 23505 and index names', () => {
  assert.equal(isDuplicateUsernameError({ code: '23505' }), true);
  assert.equal(
    isDuplicateUsernameError({ message: 'duplicate key value violates unique constraint "idx_profiles_username_lower_unique"' }),
    true,
  );
  assert.equal(isDuplicateUsernameError({ code: '42501', message: 'permission denied' }), false);
  assert.equal(isDuplicateUsernameError(null), false);
});

test('LoginPage offers League Member vs Guest OTP with upfront email-visibility notice and public browse', () => {
  const login = read('src/pages/LoginPage.tsx');
  assert.match(login, /League Member/);
  assert.match(login, /Guest/);
  assert.match(login, /account_type:\s*'guest'/);
  assert.match(login, /guest_username/);
  assert.match(login, /GUEST_PRIVACY_NOTICE/);
  assert.match(GUEST_PRIVACY_NOTICE, /read-only/i);
  assert.match(GUEST_PRIVACY_NOTICE, /username.*public/i);
  assert.match(GUEST_PRIVACY_NOTICE, /full email.*signed-in league members and admins/i);
  assert.match(login, /Browse the league without signing in/);
});

test('claim-player edge function refuses guest accounts', () => {
  const fn = read('supabase/functions/claim-player/index.ts');
  assert.match(fn, /callerProfile\?\.role === 'guest'/);
  assert.match(fn, /status:\s*403/);
});

test('CommentsSection shows guest email only to members/admins and lets authors or admins delete', () => {
  const src = read('src/components/CommentsSection.tsx');
  assert.match(src, /from\('comments_with_author'\)/);
  assert.match(src, /isMemberOrAdmin/);
  assert.match(src, /comment\.guest_email/);
  assert.match(src, /profile\.id === comment\.author_profile_id \|\| isAdmin/);
  assert.match(src, /from\('comments'\)\s*\.delete\(\)/s);
});

test('MatchPage and ActivityPage both mount CommentsSection', () => {
  const matchPage = read('src/pages/MatchPage.tsx');
  const activityPage = read('src/pages/ActivityPage.tsx');
  assert.match(matchPage, /<CommentsSection[\s\S]*targetType="match"/);
  assert.match(activityPage, /<CommentsSection[\s\S]*targetType="activity"/);
  // ActivityPage batch-loads comments with .in('target_id', feedIds) instead of N+1 queries.
  assert.match(activityPage, /\.in\('target_id',\s*feedIds\)/);
});

test('Layout gates the Challenge FAB to claimed members and listens for comments realtime', () => {
  const layout = read('src/components/Layout.tsx');
  assert.match(layout, /const showFAB = isMember && showNav/);
  assert.match(layout, /table:\s*'comments'/);
  assert.match(layout, /invalidate\('comments'\)/);
});

test('SettingsPage includes a dedicated read-only Guest Account view', () => {
  const settings = readSettingsSources(root);
  assert.match(settings, /if \(profile\?\.role === 'guest'\)/);
  assert.match(settings, /GUEST_PRIVACY_NOTICE/);
  assert.match(settings, /settings-guest-username/);
});
