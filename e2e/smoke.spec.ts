import { test, expect, type Page } from '@playwright/test';
import { setupMockSupabase, type MockUserProfile } from './mockSupabase';

const PLAYER_ALICE: MockUserProfile = {
  id: 'u-player-1',
  email: 'alice@toc.test',
  role: 'player',
  username: null,
  display_name: 'Alice Cue',
};

const PLAYER_BOB: MockUserProfile = {
  id: 'u-player-2',
  email: 'bob@toc.test',
  role: 'player',
  username: null,
  display_name: 'Bob Break',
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

const ADMIN_USER: MockUserProfile = {
  id: 'u-player-1',
  email: 'alice@toc.test',
  role: 'admin',
  username: null,
  display_name: 'Alice Cue',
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

function contrastRatioFromRgb(fg: string, bg: string): number {
  const l1 = relativeLuminanceFromRgb(fg);
  const l2 = relativeLuminanceFromRgb(bg);
  if (l1 < 0 || l2 < 0) return -1;
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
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

test('HeadToHeadStrip and RankHistorySparkline render on PlayerPage and ChallengePage with obys-grids light contrast', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.addInitScript(() => {
    window.localStorage.setItem('toc.theme.user', 'obys-grids');
  });
  await setupMockSupabase(page, PLAYER_CHARLIE);

  // PlayerPage: H2H strip + RankHistorySparkline SVG
  await page.goto('/player/p2');
  await expect(page.getByRole('heading', { name: 'Bob Break' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'You vs. Bob' })).toBeVisible();
  await expect(page.getByText('#3 vs #2')).toBeVisible();
  await expect(page.getByText('2 matches')).toBeVisible();
  await expect(page.getByText('10 Ball 1–0')).toBeVisible();
  await expect(page.getByText('8 Ball 0–1')).toBeVisible();
  await expect(page.getByRole('link', { name: /Last: W 6–3/i })).toBeVisible();

  // RankHistorySparkline SVG
  await expect(page.getByRole('heading', { name: 'Rank History' })).toBeVisible();
  const sparklineSvg = page.locator('svg[role="img"][aria-label*="Rank trend"]');
  await expect(sparklineSvg).toBeVisible();
  expect(await sparklineSvg.locator('path').count()).toBeGreaterThanOrEqual(2);
  expect(await sparklineSvg.locator('circle').count()).toBeGreaterThanOrEqual(3);
  await expect(page.getByText('Start #4')).toBeVisible();
  await expect(page.getByText('Range #2–#4')).toBeVisible();

  // Verify obys-grids light-theme contrast on H2H win/loss numbers & Rank History badge
  const h2hHeading = page.getByRole('heading', { name: 'You vs. Bob' });
  const h2hColors = await h2hHeading.evaluate((el) => {
    const card = el.closest('.glass-card') as HTMLElement;
    const cardBg = getComputedStyle(card).backgroundColor;
    const winEl = card.querySelector('.text-\\[\\#22C55E\\]') as HTMLElement;
    const lossEl = card.querySelector('.text-\\[\\#EF4444\\]') as HTMLElement;
    return {
      cardBg,
      winColor: getComputedStyle(winEl).color,
      lossColor: getComputedStyle(lossEl).color,
    };
  });
  expect(relativeLuminanceFromRgb(h2hColors.cardBg)).toBeGreaterThan(0.8);
  expect(contrastRatioFromRgb(h2hColors.winColor, h2hColors.cardBg)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatioFromRgb(h2hColors.lossColor, h2hColors.cardBg)).toBeGreaterThanOrEqual(4.5);

  const sparklineBadge = await page.getByRole('heading', { name: 'Rank History' }).evaluate((el) => {
    const card = el.closest('.glass-card') as HTMLElement;
    const cardBg = getComputedStyle(card).backgroundColor;
    const badge = card.querySelector('span[style*="color"]') as HTMLElement;
    return {
      cardBg,
      badgeColor: getComputedStyle(badge).color,
    };
  });
  expect(contrastRatioFromRgb(sparklineBadge.badgeColor, sparklineBadge.cardBg)).toBeGreaterThanOrEqual(4.5);

  // ChallengePage: HeadToHeadStrip also renders for the opponent
  await page.goto('/challenge/p2');
  await expect(page.getByRole('heading', { name: 'Send a Challenge' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'You vs. Bob' })).toBeVisible();
  await expect(page.getByText('2 matches')).toBeVisible();
  expect(errors).toEqual([]);
});

test('locked-in scheduled match exposes Add to Calendar (.ics) export on MatchPage', async ({ page }) => {
  const errors = trackPageErrors(page);
  await setupMockSupabase(page, PLAYER_ALICE);

  // In-progress match must NOT show the .ics button.
  await page.goto('/match/m1');
  await expect(page.getByText('IN PROGRESS')).toBeVisible();
  await expect(page.getByRole('button', { name: /Add to Calendar/i })).toHaveCount(0);

  // Locked-in scheduled match shows the .ics button and downloads a valid VCALENDAR file.
  await page.goto('/match/m-sched-1');
  await expect(page.getByText('SCHEDULED')).toBeVisible();
  const calBtn = page.getByRole('button', { name: /Add to Calendar \(\.ics\)/i });
  await expect(calBtn).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    calBtn.click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^toc-match-9-ball-.*\.ics$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const ics = Buffer.concat(chunks).toString('utf8');
  expect(ics).toContain('BEGIN:VCALENDAR');
  expect(ics).toContain('SUMMARY:TOC Match: Alice Cue vs Bob Break (9 Ball)');
  expect(ics).toContain('LOCATION:Eagles 4040');
  expect(ics).toContain('END:VCALENDAR');
  expect(errors).toEqual([]);
});

test('guest self-service upgrade UI on SettingsPage stays readable in obys-grids and submits claim-player', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.addInitScript(() => {
    window.localStorage.setItem('toc.theme.user', 'obys-grids');
  });
  const state = await setupMockSupabase(page, GUEST_USER);

  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Guest Account' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Upgrade to League Member' })).toBeVisible();
  await expect(page.getByText('railbird@toc.test').first()).toBeVisible();

  // Verify obys-grids light-theme contrast on Guest privacy notice box
  const noticeColors = await page.getByRole('note').evaluate((el) => ({
    fg: getComputedStyle(el).color,
    bg: getComputedStyle(el).backgroundColor,
  }));
  expect(relativeLuminanceFromRgb(noticeColors.bg)).toBeGreaterThan(0.8);
  expect(contrastRatioFromRgb(noticeColors.fg, noticeColors.bg)).toBeGreaterThanOrEqual(4.5);

  const select = page.getByLabel('Your Roster Name');
  await expect(select).toBeVisible();
  const upgradeBtn = page.getByRole('button', { name: /Claim & Upgrade to Member/i });
  await expect(upgradeBtn).toBeDisabled();

  await select.selectOption('p4');
  await expect(upgradeBtn).toBeEnabled();
  await upgradeBtn.click();

  await expect(page).toHaveURL(/\/$/);
  expect(state.claimCalls).toEqual([{ player_id: 'p4' }]);
  expect(errors).toEqual([]);
});

test('admin PlayersTab Guest Accounts card promotes and links an unclaimed player with readable obys-grids contrast', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.addInitScript(() => {
    window.localStorage.setItem('toc.theme.user', 'obys-grids');
  });
  const state = await setupMockSupabase(page, ADMIN_USER);

  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible();
  await page.getByRole('button', { name: 'Players', exact: true }).click();

  const guestsHeading = page.getByRole('heading', { name: 'Guest Accounts' });
  await expect(guestsHeading).toBeVisible();
  await expect(page.getByText('@railbird')).toBeVisible();
  await expect(page.getByText('railbird@toc.test')).toBeVisible();

  // Verify obys-grids light-theme contrast on Guest Accounts card row and dropdown
  const guestCardColors = await guestsHeading.evaluate((el) => {
    const card = el.closest('.glass-card') as HTMLElement;
    const row = card.querySelector('.rounded-xl') as HTMLElement;
    const select = card.querySelector('select') as HTMLElement;
    const usernameEl = row.querySelector('.font-semibold') as HTMLElement;
    const emailEl = row.querySelector('.text-\\[\\#9CA3AF\\]') as HTMLElement;
    return {
      cardBg: getComputedStyle(card).backgroundColor,
      rowBg: getComputedStyle(row).backgroundColor,
      usernameColor: getComputedStyle(usernameEl).color,
      emailColor: getComputedStyle(emailEl).color,
      selectBg: getComputedStyle(select).backgroundColor,
      selectColor: getComputedStyle(select).color,
    };
  });
  expect(relativeLuminanceFromRgb(guestCardColors.cardBg)).toBeGreaterThan(0.8);
  expect(relativeLuminanceFromRgb(guestCardColors.rowBg)).toBeGreaterThan(0.8);
  expect(contrastRatioFromRgb(guestCardColors.usernameColor, guestCardColors.rowBg)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatioFromRgb(guestCardColors.emailColor, guestCardColors.rowBg)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatioFromRgb(guestCardColors.selectColor, guestCardColors.selectBg)).toBeGreaterThanOrEqual(4.5);

  // Select an unclaimed player and promote + link
  const linkSelect = page.getByLabel('Roster profile to link for @railbird');
  await linkSelect.selectOption('p4');
  await page.getByRole('button', { name: /Promote to Member/i }).click();

  await expect(page.getByText(/Promoted @railbird to League Member and linked to Dana Unclaimed/i)).toBeVisible();
  await expect(guestsHeading).toHaveCount(0);
  expect(state.promoteGuestCalls).toEqual([{ guest_profile_id: 'u-guest-1', player_id: 'p4' }]);
  expect(errors).toEqual([]);
});

test('MatchPage submits a completed race result through winner and payment steps', async ({ page }) => {
  const errors = trackPageErrors(page);

  // 1. Player 1 (Alice) submits a completed 7-4 race
  const aliceState = await setupMockSupabase(page, PLAYER_ALICE);
  await page.goto('/match/m-finish-1');
  await expect(page.getByText('IN PROGRESS')).toBeVisible();

  await page.getByRole('button', { name: /Submit Final Result/i }).click();
  await expect(page.getByRole('heading', { name: 'Who Won?' })).toBeVisible();
  await expect(page.getByText(/Alice Cue is auto-selected/i)).toBeVisible();

  await page.getByRole('button', { name: /Next →/i }).click();
  await expect(page.getByRole('heading', { name: /Match Fee/i })).toBeVisible();

  const submitBtn = page.getByRole('button', { name: 'Submit Result' });
  await expect(submitBtn).toBeDisabled();
  await page.getByRole('button', { name: /^Cash envelope/i }).click();
  await expect(submitBtn).toBeEnabled();
  await submitBtn.click();

  await expect(page.getByText('Result submitted!')).toBeVisible();
  await expect(page.getByText(/Waiting for your opponent to confirm/i)).toBeVisible();
  expect(aliceState.resultSubmissions).toEqual([
    {
      match_id: 'm-finish-1',
      winner_id: 'p1',
      final_score_player1: 7,
      final_score_player2: 4,
      payment_method: 'cash_envelope',
    },
  ]);
  expect(errors).toEqual([]);
});

test('MatchPage lets opponent confirm or dispute a submitted score', async ({ page }) => {
  const errors = trackPageErrors(page);
  const bobState = await setupMockSupabase(page, PLAYER_BOB);

  // 1. Confirm an opponent's submitted 5-3 score
  await page.goto('/match/m-confirm-1');
  await expect(page.getByText(/Opponent submitted — your confirmation needed/i)).toBeVisible();
  await expect(page.getByText(/Recorded score: 5–3/i)).toBeVisible();

  await page.getByRole('button', { name: /Confirm Result/i }).click();
  await expect(page.getByRole('heading', { name: 'Who Won?' })).toBeVisible();
  await page.getByRole('button', { name: /Next →/i }).click();
  await page.getByRole('button', { name: /^Cash envelope/i }).click();
  await page.getByRole('button', { name: 'Submit Result' }).click();

  await expect(page.getByText('CONFIRMED')).toBeVisible();
  await expect(page.getByText('Defeat')).toBeVisible();
  await expect(page.getByText('Final: 5–3')).toBeVisible();

  // 2. Dispute a wrong submitted score (5-2 recorded, Bob claims 3-5)
  await page.goto('/match/m-dispute-1');
  await expect(page.getByText(/Opponent submitted — your confirmation needed/i)).toBeVisible();
  await page.getByRole('button', { name: /That score is wrong/i }).click();
  await expect(page.getByRole('heading', { name: 'What Was the Score?' })).toBeVisible();

  const aliceInput = page.getByLabel('Alice Cue score');
  const bobInput = page.getByLabel('Bob Break score');
  const nextBtn = page.getByRole('button', { name: /Next →/i });

  // Matching opponent's recorded score is rejected by client validation
  await aliceInput.fill('5');
  await bobInput.fill('2');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(nextBtn).toBeDisabled();

  // Entering a valid differing race-to-5 score advances to payment and submits dispute
  await aliceInput.fill('3');
  await bobInput.fill('5');
  await expect(nextBtn).toBeEnabled();
  await nextBtn.click();

  await page.getByRole('button', { name: /^Cash envelope/i }).click();
  await page.getByRole('button', { name: /Send to an Admin/i }).click();

  await expect(page.getByText('DISPUTED', { exact: true })).toBeVisible();
  await expect(page.getByText(/Result Disputed/i)).toBeVisible();
  expect(bobState.resultSubmissions).toEqual([
    {
      match_id: 'm-confirm-1',
      winner_id: 'p1',
      final_score_player1: 5,
      final_score_player2: 3,
      payment_method: 'cash_envelope',
    },
    {
      match_id: 'm-dispute-1',
      winner_id: 'p2',
      final_score_player1: 3,
      final_score_player2: 5,
      payment_method: 'cash_envelope',
    },
  ]);
  expect(errors).toEqual([]);
});

