import { test, expect, type Page } from '@playwright/test';
import { setupMockSupabase, type MockUserProfile } from './mockSupabase';

const PLAYER_ALICE: MockUserProfile = {
  id: 'u-player-1',
  email: 'alice@toc.test',
  role: 'player',
  username: null,
  display_name: 'Alice Cue',
};

const PLAYER_CHARLIE: MockUserProfile = {
  id: 'u-player-3',
  email: 'charlie@toc.test',
  role: 'player',
  username: null,
  display_name: 'Charlie Rack',
};

const GUEST_USER: MockUserProfile = {
  id: 'u-guest-1',
  email: 'railbird@toc.test',
  role: 'guest',
  username: 'railbird',
  display_name: 'railbird',
};

function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => {
    errors.push(err.message);
  });
  return errors;
}

function relativeLuminanceFromRgb(rgb: string): number {
  const match = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) return -1;
  const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('public ladder browsing works without authentication', async ({ page }) => {
  const errors = trackPageErrors(page);
  await setupMockSupabase(page, null);

  await page.goto('/rankings');
  await expect(page).toHaveURL(/\/rankings$/);
  await expect(page.getByText('Alice Cue')).toBeVisible();
  await expect(page.getByText('Bob Break')).toBeVisible();
  await expect(page.getByText('Charlie Rack')).toBeVisible();

  await page.getByText('Bob Break').click();
  await expect(page).toHaveURL(/\/player\/p2$/);
  await expect(page.getByRole('heading', { name: 'Bob Break' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('guest comment UI gates anonymous visitors and lets signed-in guests post', async ({ page }) => {
  const errors = trackPageErrors(page);

  // Anonymous visitor sees sign-in prompt instead of composer.
  await setupMockSupabase(page, null);
  await page.goto('/activity');
  await expect(page.getByText('Alice Cue def. Bob Break · 7–4')).toBeVisible();
  await page.getByRole('button', { name: /comment/i }).first().click();
  await expect(page.getByText('Great set at Eagles 4040!')).toBeVisible();
  await expect(page.getByText('Sign in as a League Member or Guest to comment.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Sign In/i })).toBeVisible();
  expect(errors).toEqual([]);
});

test('signed-in guest can post a comment on the activity feed', async ({ page }) => {
  const errors = trackPageErrors(page);
  await setupMockSupabase(page, GUEST_USER);

  await page.goto('/activity');
  await expect(page.getByText('Alice Cue def. Bob Break · 7–4')).toBeVisible();
  await page.getByRole('button', { name: /comment/i }).first().click();

  const input = page.getByLabel('Add an activity comment');
  await expect(input).toBeVisible();
  await input.fill('Awesome runout from the rail!');
  await page.getByRole('button', { name: 'Post comment' }).click();

  await expect(page.getByText('Awesome runout from the rail!')).toBeVisible();
  await expect(page.getByText('@railbird')).toBeVisible();
  expect(errors).toEqual([]);
});

test('league member can send a challenge through the challenge flow', async ({ page }) => {
  const errors = trackPageErrors(page);
  const state = await setupMockSupabase(page, PLAYER_CHARLIE);

  await page.goto('/challenge/p2');
  await expect(page.getByRole('heading', { name: 'Send a Challenge' })).toBeVisible();
  await expect(page.getByText('Bob Break')).toBeVisible();

  await page.getByText('9 Ball', { exact: true }).click();
  const raceInput = page.getByLabel('Race length');
  await raceInput.fill('6');

  const sendBtn = page.getByRole('button', { name: /Send Challenge/i });
  await expect(sendBtn).toBeEnabled();
  await sendBtn.click();

  await expect(page.getByRole('heading', { name: 'Challenge Sent!' })).toBeVisible();
  expect(state.createdChallenges).toEqual([
    {
      challenged_player_id: 'p2',
      discipline: '9 Ball',
      race_length: 6,
    },
  ]);
  expect(errors).toEqual([]);
});

test('live scoreboard records optimistic point updates via update-match-score', async ({ page }) => {
  const errors = trackPageErrors(page);
  const state = await setupMockSupabase(page, PLAYER_ALICE);

  await page.goto('/match/m1');
  const addAliceBtn = page.getByRole('button', { name: 'Add point for Alice Cue' });
  await expect(addAliceBtn).toBeVisible();
  await expect(addAliceBtn).toContainText('2');

  await addAliceBtn.click();

  await expect(addAliceBtn).toContainText('3');
  expect(state.scoreUpdates).toHaveLength(1);
  expect(state.scoreUpdates[0]).toMatchObject({
    match_id: 'm1',
    my_score: 3,
    opponent_score: 1,
  });
  expect(errors).toEqual([]);
});

test('light and dark themes switch cleanly with matching surface polarity', async ({ page }) => {
  const errors = trackPageErrors(page);
  const state = await setupMockSupabase(page, PLAYER_ALICE);

  await page.goto('/settings');
  await expect(page.getByText('Appearance & Theme')).toBeVisible();

  // Default league theme is dark (Classic TOC).
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    .toBe('classic');
  const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(relativeLuminanceFromRgb(darkBg)).toBeLessThan(0.2);

  // Switch to Grids (Obys) light theme.
  await page.getByRole('button', { name: /Grids \(Obys\)/i }).click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    .toBe('obys-grids');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.colorScheme))
    .toBe('light');
  const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(relativeLuminanceFromRgb(lightBg)).toBeGreaterThan(0.7);
  await expect
    .poll(() => state.themePrefUpdates.some((u) => u.theme_name === 'obys-grids'))
    .toBe(true);

  // Switch back to dark theme.
  await page.getByRole('button', { name: /^Classic TOC/i }).click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    .toBe('classic');
  expect(errors).toEqual([]);
});
