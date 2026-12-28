import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { readSettingsSources } from './_settingsSource.mjs';

const root = process.cwd();
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const { summarizeHeadToHead } = await import('../src/lib/headToHead.ts');
const { buildRankHistoryPoints, computeSparklineGeometry } = await import('../src/lib/rankHistory.ts');
const { buildMatchIcs, escapeIcsText, formatIcsUtcDate, matchIcsFilename } = await import('../src/lib/ics.ts');

test('summarizeHeadToHead computes wins, losses, discipline splits, and latest meeting accurately', () => {
  const matches = [
    {
      id: 'm1',
      player1_id: 'p1',
      player2_id: 'p2',
      player1_score: 7,
      player2_score: 4,
      winner_id: 'p1',
      loser_id: 'p2',
      discipline: '8 Ball',
      status: 'confirmed',
      completed_at: '2026-11-10T02:00:00Z',
      scheduled_at: '2026-11-10T01:00:00Z',
    },
    {
      id: 'm2',
      player1_id: 'p2',
      player2_id: 'p1',
      player1_score: 7,
      player2_score: 5,
      winner_id: 'p2',
      loser_id: 'p1',
      discipline: '9 Ball',
      status: 'resolved',
      completed_at: '2026-12-01T02:00:00Z',
      scheduled_at: '2026-12-01T01:00:00Z',
    },
    {
      id: 'm3',
      player1_id: 'p1',
      player2_id: 'p2',
      player1_score: 0,
      player2_score: 0,
      winner_id: null,
      loser_id: null,
      discipline: '8 Ball',
      status: 'resolved', // washed / unplayed — must be ignored
      completed_at: '2026-12-05T02:00:00Z',
      scheduled_at: '2026-12-05T01:00:00Z',
    },
    {
      id: 'm4',
      player1_id: 'p1',
      player2_id: 'p3', // different opponent — must be ignored
      player1_score: 7,
      player2_score: 2,
      winner_id: 'p1',
      loser_id: 'p3',
      discipline: '8 Ball',
      status: 'confirmed',
      completed_at: '2026-12-08T02:00:00Z',
      scheduled_at: '2026-12-08T01:00:00Z',
    },
  ];

  const summary = summarizeHeadToHead(matches, 'p1', 'p2');
  assert.equal(summary.total, 2);
  assert.equal(summary.myWins, 1);
  assert.equal(summary.opponentWins, 1);
  assert.equal(summary.myWinPct, 50);
  assert.deepEqual(summary.byDiscipline, [
    { discipline: '8 Ball', myWins: 1, opponentWins: 0 },
    { discipline: '9 Ball', myWins: 0, opponentWins: 1 },
  ]);
  assert.deepEqual(summary.lastMeeting, {
    matchId: 'm2',
    discipline: '9 Ball',
    myScore: 5,
    opponentScore: 7,
    won: false,
    date: '2026-12-01T02:00:00Z',
  });
});

test('HeadToHeadStrip is mounted on both PlayerPage and ChallengePage', () => {
  const playerPage = read('src/pages/PlayerPage.tsx');
  const challengePage = read('src/pages/ChallengePage.tsx');
  assert.match(playerPage, /<HeadToHeadStrip\b/);
  assert.match(challengePage, /<HeadToHeadStrip\b/);
});

test('buildRankHistoryPoints and computeSparklineGeometry plot lower rank numbers higher on the Y-axis', () => {
  const matches = [
    {
      player1_id: 'p1',
      player2_id: 'p2',
      player1_rank_at_match: 10,
      player2_rank_at_match: 6,
      completed_at: '2026-10-01T02:00:00Z',
      scheduled_at: '2026-10-01T01:00:00Z',
      discipline: '8 Ball',
      winner_id: 'p1',
    },
    {
      player1_id: 'p3',
      player2_id: 'p1',
      player1_rank_at_match: 4,
      player2_rank_at_match: 6,
      completed_at: '2026-11-01T02:00:00Z',
      scheduled_at: '2026-11-01T01:00:00Z',
      discipline: '9 Ball',
      winner_id: 'p1',
    },
  ];

  const points = buildRankHistoryPoints({
    playerId: 'p1',
    matches,
    currentPosition: 3,
    previousPosition: 6,
    updatedAt: '2026-12-01T00:00:00Z',
  });

  assert.deepEqual(
    points.map((p) => p.position),
    [10, 6, 3],
  );

  const geo = computeSparklineGeometry(points, 280, 72, 10, 10);
  assert.equal(geo.minRank, 3);
  assert.equal(geo.maxRank, 10);
  assert.equal(geo.netChange, 7); // climbed 7 spots (#10 -> #3)
  assert.ok(
    geo.coords[2].y < geo.coords[0].y,
    'better rank (#3) must sit higher (smaller SVG y) than worse rank (#10)',
  );
  assert.match(geo.linePath, /^M /);
  assert.match(geo.areaPath, /Z$/);

  const playerPage = read('src/pages/PlayerPage.tsx');
  assert.match(playerPage, /<RankHistorySparkline\b/);
});

test('buildMatchIcs produces a valid RFC 5545 VCALENDAR with CRLF endings, escaped text, and 1-hour VALARM', () => {
  assert.equal(formatIcsUtcDate('2026-12-30T02:30:00.000Z'), '20261230T023000Z');
  assert.equal(escapeIcsText('A, B; C\\D\nNext'), 'A\\, B\\; C\\\\D\\nNext');

  const ics = buildMatchIcs(
    {
      id: 'match-42',
      player1Name: 'Alice Cue',
      player2Name: 'Bob Break',
      discipline: '9 Ball',
      raceLength: 7,
      venue: 'Eagles 4040',
      scheduledAt: '2026-12-30T02:00:00.000Z',
    },
    new Date('2026-12-28T12:00:00.000Z'),
  );

  assert.ok(ics.includes('\r\n'), 'RFC 5545 requires CRLF line endings');
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.match(ics, /UID:match-match-42@toc\.monster\r\n/);
  assert.match(ics, /DTSTART:20261230T020000Z\r\n/);
  assert.match(ics, /DTEND:20261230T033000Z\r\n/);
  assert.match(ics, /SUMMARY:TOC Match: Alice Cue vs Bob Break \(9 Ball\)\r\n/);
  assert.match(ics, /LOCATION:Eagles 4040\r\n/);
  assert.match(ics, /TRIGGER:-PT60M\r\n/);

  assert.equal(
    matchIcsFilename({ discipline: '9 Ball', scheduledAt: '2026-12-30T02:00:00.000Z' }),
    'toc-match-9-ball-2026-12-30.ics',
  );

  for (const page of [
    'src/pages/MatchPage.tsx',
    'src/pages/ChallengesPage.tsx',
    'src/pages/MatchesPage.tsx',
  ]) {
    const src = read(page);
    assert.match(src, /downloadMatchIcs/, `${page} should offer .ics download on scheduled matches`);
    assert.match(src, /status === 'scheduled'/, `${page} should gate .ics download to locked-in scheduled matches`);
  }
});

test('Guest to League Member upgrade preserves roster verification, rollback safety, audit trail, and admin promotion UI', () => {
  const claimFn = read('supabase/functions/claim-player/index.ts');
  assert.match(claimFn, /const isGuest = callerProfile\?\.role === 'guest'/);
  assert.match(claimFn, /if \(isGuest && !isPinned\)/);
  assert.match(claimFn, /update\(\{ role: 'player', display_name: targetPlayer\.full_name \}\)/);
  assert.match(claimFn, /promoted_from_guest: isGuest/);
  assert.match(claimFn, /action: 'guest_promoted_to_member'/);

  const promoteFn = read('supabase/functions/promote-guest/index.ts');
  assert.match(promoteFn, /Deno\.serve\(/);
  assert.match(promoteFn, /corsHeadersFor\(req\)/);
  assert.match(promoteFn, /\['admin', 'super_admin'\]\.includes\(actorProfile\.role\)/);
  assert.match(promoteFn, /action: 'admin_promoted_guest'/);

  const playersTab = read('src/components/admin/PlayersTab.tsx');
  assert.match(playersTab, /from\('guest_profiles'\)/);
  assert.match(playersTab, /functions\/v1\/promote-guest/);
  assert.match(playersTab, /Promote to Member/);

  const settingsPage = readSettingsSources(root);
  assert.match(settingsPage, /Upgrade to League Member/);
  assert.match(settingsPage, /functions\/v1\/claim-player/);
});
