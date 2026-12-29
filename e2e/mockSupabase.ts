import type { Page, Route } from '@playwright/test';

export const MOCK_SUPABASE_ORIGIN = 'https://e2e-mock.supabase.co';
const AUTH_STORAGE_KEY = 'sb-e2e-mock-auth-token';

export interface MockUserProfile {
  id: string;
  email: string;
  role: 'player' | 'guest' | 'admin' | 'super_admin';
  username: string | null;
  display_name: string | null;
  avatar_url?: string | null;
}

export interface MockState {
  currentUser: MockUserProfile | null;
  comments: Array<Record<string, unknown>>;
  matches: Array<Record<string, unknown>>;
  guests: Array<Record<string, unknown>>;
  rosterEmails: Array<{ player_id: string; email: string }>;
  createdChallenges: Array<Record<string, unknown>>;
  scoreUpdates: Array<Record<string, unknown>>;
  resultSubmissions: Array<Record<string, unknown>>;
  themePrefUpdates: Array<Record<string, unknown>>;
  claimCalls: Array<Record<string, unknown>>;
  promoteGuestCalls: Array<Record<string, unknown>>;
}

const NOW_ISO = new Date().toISOString();

const BASE_PLAYERS = [
  {
    id: 'p1',
    profile_id: 'u-player-1',
    full_name: 'Alice Cue',
    nickname: 'The Viper',
    avatar_url: null,
    is_active: true,
    is_new_member: false,
    has_completed_first_challenge: true,
    phone: null,
    home_venue: 'Eagles 4040',
    preferred_discipline: '9 Ball',
    bio: 'Defending #1 on the capital ladder.',
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  },
  {
    id: 'p2',
    profile_id: 'u-player-2',
    full_name: 'Bob Break',
    nickname: null,
    avatar_url: null,
    is_active: true,
    is_new_member: false,
    has_completed_first_challenge: true,
    phone: null,
    home_venue: 'Valley Hub',
    preferred_discipline: '8 Ball',
    bio: 'Steady shot maker.',
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  },
  {
    id: 'p3',
    profile_id: 'u-player-3',
    full_name: 'Charlie Rack',
    nickname: null,
    avatar_url: null,
    is_active: true,
    is_new_member: false,
    has_completed_first_challenge: true,
    phone: null,
    home_venue: 'Eagles 4040',
    preferred_discipline: '10 Ball',
    bio: null,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  },
  {
    id: 'p4',
    profile_id: null as string | null,
    full_name: 'Dana Unclaimed',
    nickname: null,
    avatar_url: null,
    is_active: true,
    is_new_member: true,
    has_completed_first_challenge: false,
    phone: null,
    home_venue: 'Valley Hub',
    preferred_discipline: '8 Ball',
    bio: null,
    created_at: NOW_ISO,
    updated_at: NOW_ISO,
  },
];

const RANKINGS = [
  { id: 'r1', player_id: 'p1', position: 1, points: 100, previous_position: 1, rank1_since: NOW_ISO, updated_at: NOW_ISO },
  { id: 'r2', player_id: 'p2', position: 2, points: 90, previous_position: 3, rank1_since: null, updated_at: NOW_ISO },
  { id: 'r3', player_id: 'p3', position: 3, points: 80, previous_position: 2, rank1_since: null, updated_at: NOW_ISO },
  { id: 'r4', player_id: 'p4', position: 4, points: 70, previous_position: 4, rank1_since: null, updated_at: NOW_ISO },
];

const METRICS = [
  { id: 'pm1', player_id: 'p1', fargo_rating: 620, fargo_robustness: 400, fargo_updated_at: null, apa_8ball_sl: 7, apa_9ball_sl: 8, updated_at: NOW_ISO },
  { id: 'pm2', player_id: 'p2', fargo_rating: 590, fargo_robustness: 300, fargo_updated_at: null, apa_8ball_sl: 6, apa_9ball_sl: 7, updated_at: NOW_ISO },
  { id: 'pm3', player_id: 'p3', fargo_rating: 560, fargo_robustness: 250, fargo_updated_at: null, apa_8ball_sl: 6, apa_9ball_sl: 6, updated_at: NOW_ISO },
  { id: 'pm4', player_id: 'p4', fargo_rating: 520, fargo_robustness: 100, fargo_updated_at: null, apa_8ball_sl: 5, apa_9ball_sl: 5, updated_at: NOW_ISO },
];

const STATS = [
  { id: 'ps1', player_id: 'p1', wins: 12, losses: 3, current_streak: 4, best_streak: 6, updated_at: NOW_ISO },
  { id: 'ps2', player_id: 'p2', wins: 9, losses: 5, current_streak: 2, best_streak: 4, updated_at: NOW_ISO },
  { id: 'ps3', player_id: 'p3', wins: 7, losses: 6, current_streak: -1, best_streak: 3, updated_at: NOW_ISO },
  { id: 'ps4', player_id: 'p4', wins: 0, losses: 0, current_streak: 0, best_streak: 0, updated_at: NOW_ISO },
];

const LEAGUE_SETTINGS = {
  id: 'ls-1',
  challenge_range: 5,
  first_challenge_range: 10,
  min_race: 5,
  max_race: null,
  challenge_expiry_days: 2,
  max_challenges_per_week: 3,
  cooldown_hours: 24,
  rank1_enforcement_paused: false,
  theme_name: 'classic',
  venue_options: ['Eagles 4040', 'Valley Hub'],
  updated_at: NOW_ISO,
};

const ACTIVITY_FEED = [
  {
    id: 'act-1',
    event_type: 'match_confirmed',
    headline: 'Alice Cue def. Bob Break · 7–4',
    detail: '9 Ball · Eagles 4040',
    actor_player_id: 'p1',
    created_at: NOW_ISO,
  },
];

function makeFakeJwt(userId: string, email: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email,
      aud: 'authenticated',
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 86_400,
    }),
  ).toString('base64url');
  return `${header}.${payload}.e2e-signature`;
}

function expectsSingleObject(route: Route): boolean {
  const accept = route.request().headers()['accept'] ?? '';
  return accept.includes('application/vnd.pgrst.object+json');
}

function fulfillJson(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    headers: {
      'access-control-allow-origin': '*',
    },
    body: JSON.stringify(body),
  });
}

function extractEqFilter(url: URL, column: string): string | null {
  const raw = url.searchParams.get(column);
  if (!raw || !raw.startsWith('eq.')) return null;
  return raw.slice(3);
}

/**
 * Sets up deterministic HTTP mocks for Supabase REST, Auth, and Edge Functions,
 * plus optional pre-seeded localStorage session for authenticated personas.
 */
export async function setupMockSupabase(
  page: Page,
  user: MockUserProfile | null = null,
): Promise<MockState> {
  const players = BASE_PLAYERS.map((p) => ({ ...p }));
  const state: MockState = {
    currentUser: user ? { ...user } : null,
    comments: [
      {
        id: 'cmt-seed-1',
        target_type: 'activity',
        target_id: 'act-1',
        author_profile_id: 'u-player-1',
        author_player_id: 'p1',
        author_name: 'Alice Cue',
        author_role: 'player',
        guest_email: null,
        body: 'Great set at Eagles 4040!',
        created_at: NOW_ISO,
      },
    ],
    matches: [
      {
        id: 'm1',
        challenge_id: 'c1',
        player1_id: 'p1',
        player2_id: 'p2',
        discipline: '9 Ball',
        race_length: 7,
        venue: 'Eagles 4040',
        scheduled_at: NOW_ISO,
        completed_at: null,
        status: 'in_progress',
        player1_score: 2,
        player2_score: 1,
        player1_rank_at_match: 1,
        player2_rank_at_match: 2,
        player1_submitted: false,
        player2_submitted: false,
        player1_submitted_winner_id: null,
        player2_submitted_winner_id: null,
        player1_submitted_player1_score: null,
        player1_submitted_player2_score: null,
        player2_submitted_player1_score: null,
        player2_submitted_player2_score: null,
        player1_payment_method: null,
        player2_payment_method: null,
        winner_id: null,
        loser_id: null,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      {
        id: 'm-sched-1',
        challenge_id: 'c-sched-1',
        player1_id: 'p1',
        player2_id: 'p2',
        discipline: '9 Ball',
        race_length: 7,
        venue: 'Eagles 4040',
        scheduled_at: '2026-12-30T02:00:00.000Z',
        completed_at: null,
        status: 'scheduled',
        player1_score: 0,
        player2_score: 0,
        player1_rank_at_match: 1,
        player2_rank_at_match: 2,
        player1_submitted: false,
        player2_submitted: false,
        player1_submitted_winner_id: null,
        player2_submitted_winner_id: null,
        player1_submitted_player1_score: null,
        player1_submitted_player2_score: null,
        player2_submitted_player1_score: null,
        player2_submitted_player2_score: null,
        player1_payment_method: null,
        player2_payment_method: null,
        winner_id: null,
        loser_id: null,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      {
        id: 'm-hist-1',
        challenge_id: 'c-hist-1',
        player1_id: 'p1',
        player2_id: 'p2',
        discipline: '9 Ball',
        race_length: 7,
        venue: 'Eagles 4040',
        scheduled_at: '2026-11-15T01:00:00.000Z',
        completed_at: '2026-11-15T02:00:00.000Z',
        status: 'confirmed',
        player1_score: 7,
        player2_score: 4,
        player1_rank_at_match: 2,
        player2_rank_at_match: 4,
        player1_submitted: true,
        player2_submitted: true,
        player1_submitted_winner_id: 'p1',
        player2_submitted_winner_id: 'p1',
        player1_submitted_player1_score: 7,
        player1_submitted_player2_score: 4,
        player2_submitted_player1_score: 7,
        player2_submitted_player2_score: 4,
        player1_payment_method: null,
        player2_payment_method: 'venmo',
        winner_id: 'p1',
        loser_id: 'p2',
        created_at: '2026-11-15T01:00:00.000Z',
        updated_at: '2026-11-15T02:00:00.000Z',
      },
      {
        id: 'm-hist-2',
        challenge_id: 'c-hist-2',
        player1_id: 'p2',
        player2_id: 'p3',
        discipline: '8 Ball',
        race_length: 7,
        venue: 'Valley Hub',
        scheduled_at: '2026-11-28T01:00:00.000Z',
        completed_at: '2026-11-28T02:00:00.000Z',
        status: 'confirmed',
        player1_score: 7,
        player2_score: 5,
        player1_rank_at_match: 3,
        player2_rank_at_match: 2,
        player1_submitted: true,
        player2_submitted: true,
        player1_submitted_winner_id: 'p2',
        player2_submitted_winner_id: 'p2',
        player1_submitted_player1_score: 7,
        player1_submitted_player2_score: 5,
        player2_submitted_player1_score: 7,
        player2_submitted_player2_score: 5,
        player1_payment_method: null,
        player2_payment_method: 'cash_app',
        winner_id: 'p2',
        loser_id: 'p3',
        created_at: '2026-11-28T01:00:00.000Z',
        updated_at: '2026-11-28T02:00:00.000Z',
      },
      {
        id: 'm-hist-3',
        challenge_id: 'c-hist-3',
        player1_id: 'p3',
        player2_id: 'p2',
        discipline: '10 Ball',
        race_length: 6,
        venue: 'Eagles 4040',
        scheduled_at: '2026-12-10T01:00:00.000Z',
        completed_at: '2026-12-10T02:00:00.000Z',
        status: 'confirmed',
        player1_score: 6,
        player2_score: 3,
        player1_rank_at_match: 3,
        player2_rank_at_match: 2,
        player1_submitted: true,
        player2_submitted: true,
        player1_submitted_winner_id: 'p3',
        player2_submitted_winner_id: 'p3',
        player1_submitted_player1_score: 6,
        player1_submitted_player2_score: 3,
        player2_submitted_player1_score: 6,
        player2_submitted_player2_score: 3,
        player1_payment_method: null,
        player2_payment_method: 'venmo',
        winner_id: 'p3',
        loser_id: 'p2',
        created_at: '2026-12-10T01:00:00.000Z',
        updated_at: '2026-12-10T02:00:00.000Z',
      },
      {
        id: 'm-finish-1',
        challenge_id: 'c-finish-1',
        player1_id: 'p1',
        player2_id: 'p2',
        discipline: '9 Ball',
        race_length: 7,
        venue: 'Eagles 4040',
        scheduled_at: NOW_ISO,
        completed_at: null,
        status: 'in_progress',
        player1_score: 7,
        player2_score: 4,
        player1_rank_at_match: 1,
        player2_rank_at_match: 2,
        player1_submitted: false,
        player2_submitted: false,
        player1_submitted_winner_id: null,
        player2_submitted_winner_id: null,
        player1_submitted_player1_score: null,
        player1_submitted_player2_score: null,
        player2_submitted_player1_score: null,
        player2_submitted_player2_score: null,
        player1_payment_method: null,
        player2_payment_method: null,
        winner_id: null,
        loser_id: null,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      {
        id: 'm-confirm-1',
        challenge_id: 'c-confirm-1',
        player1_id: 'p1',
        player2_id: 'p2',
        discipline: '8 Ball',
        race_length: 5,
        venue: 'Valley Hub',
        scheduled_at: NOW_ISO,
        completed_at: null,
        status: 'submitted',
        player1_score: 5,
        player2_score: 3,
        player1_rank_at_match: 1,
        player2_rank_at_match: 2,
        player1_submitted: true,
        player2_submitted: false,
        player1_submitted_winner_id: 'p1',
        player2_submitted_winner_id: null,
        player1_submitted_player1_score: 5,
        player1_submitted_player2_score: 3,
        player2_submitted_player1_score: null,
        player2_submitted_player2_score: null,
        player1_payment_method: 'cash_envelope',
        player2_payment_method: null,
        winner_id: null,
        loser_id: null,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      {
        id: 'm-dispute-1',
        challenge_id: 'c-dispute-1',
        player1_id: 'p1',
        player2_id: 'p2',
        discipline: '10 Ball',
        race_length: 5,
        venue: 'Eagles 4040',
        scheduled_at: NOW_ISO,
        completed_at: null,
        status: 'submitted',
        player1_score: 5,
        player2_score: 2,
        player1_rank_at_match: 1,
        player2_rank_at_match: 2,
        player1_submitted: true,
        player2_submitted: false,
        player1_submitted_winner_id: 'p1',
        player2_submitted_winner_id: null,
        player1_submitted_player1_score: 5,
        player1_submitted_player2_score: 2,
        player2_submitted_player1_score: null,
        player2_submitted_player2_score: null,
        player1_payment_method: 'cash_envelope',
        player2_payment_method: null,
        winner_id: null,
        loser_id: null,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
    ],
    guests: [
      {
        profile_id: 'u-guest-1',
        username: 'railbird',
        email: 'railbird@toc.test',
        updated_at: NOW_ISO,
      },
    ],
    rosterEmails: [],
    createdChallenges: [],
    scoreUpdates: [],
    resultSubmissions: [],
    themePrefUpdates: [],
    claimCalls: [],
    promoteGuestCalls: [],
  };

  if (user) {
    const expiresAt = Math.floor(Date.now() / 1000) + 86_400;
    const sessionPayload = {
      access_token: makeFakeJwt(user.id, user.email),
      refresh_token: 'e2e-refresh-token',
      token_type: 'bearer',
      expires_in: 86_400,
      expires_at: expiresAt,
      user: {
        id: user.id,
        aud: 'authenticated',
        role: 'authenticated',
        email: user.email,
        app_metadata: { provider: 'email' },
        user_metadata: {},
        created_at: NOW_ISO,
      },
    };
    await page.addInitScript(
      ({ key, value }) => {
        window.localStorage.setItem(key, JSON.stringify(value));
      },
      { key: AUTH_STORAGE_KEY, value: sessionPayload },
    );
  }

  // Silence Realtime WebSocket connections cleanly without hitting the network.
  await page.routeWebSocket(`${MOCK_SUPABASE_ORIGIN.replace('https://', 'wss://')}/**`, (ws) => {
    ws.onMessage(() => {});
  });

  await page.route(`${MOCK_SUPABASE_ORIGIN}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method().toUpperCase();
    const path = url.pathname;

    if (method === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    }

    // Auth endpoints
    if (path.startsWith('/auth/v1/')) {
      if (path.endsWith('/user') && state.currentUser) {
        return fulfillJson(route, {
          id: state.currentUser.id,
          email: state.currentUser.email,
          aud: 'authenticated',
          role: 'authenticated',
        });
      }
      return fulfillJson(route, {});
    }

    // Edge Functions
    if (path === '/functions/v1/create-challenge' && method === 'POST') {
      const payload = req.postDataJSON() as Record<string, unknown>;
      state.createdChallenges.push(payload);
      return fulfillJson(route, { challenge_id: 'ch-e2e-1' });
    }

    if (path === '/functions/v1/claim-player' && method === 'POST') {
      const payload = req.postDataJSON() as { player_id?: string };
      state.claimCalls.push(payload);
      const target = players.find((p) => p.id === payload.player_id);
      if (!target || target.profile_id) {
        return fulfillJson(route, { error: 'This player has already been claimed.' }, 409);
      }
      const wasGuest = state.currentUser?.role === 'guest';
      if (state.currentUser) {
        target.profile_id = state.currentUser.id;
        state.currentUser.role = 'player';
        state.currentUser.display_name = target.full_name;
      }
      return fulfillJson(route, { success: true, promoted_from_guest: wasGuest });
    }

    if (path === '/functions/v1/update-match-score' && method === 'POST') {
      const payload = req.postDataJSON() as {
        match_id: string;
        my_score: number;
        opponent_score: number;
      };
      state.scoreUpdates.push(payload);
      const match = state.matches.find((m) => m.id === payload.match_id);
      if (match) {
        const callerPlayer = players.find((p) => p.profile_id === state.currentUser?.id);
        if (callerPlayer?.id === match.player2_id) {
          match.player2_score = payload.my_score;
          match.player1_score = payload.opponent_score;
        } else {
          match.player1_score = payload.my_score;
          match.player2_score = payload.opponent_score;
        }
      }
      return fulfillJson(route, { success: true, match });
    }

    if (path === '/functions/v1/promote-guest' && method === 'POST') {
      const payload = req.postDataJSON() as { guest_profile_id: string; player_id?: string | null };
      state.promoteGuestCalls.push(payload);
      const idx = state.guests.findIndex((g) => g.profile_id === payload.guest_profile_id);
      const guest = idx >= 0 ? state.guests[idx] : null;
      if (idx >= 0) state.guests.splice(idx, 1);

      let linkedName: string | null = null;
      if (payload.player_id) {
        const target = players.find((p) => p.id === payload.player_id);
        if (target && !target.profile_id) {
          target.profile_id = payload.guest_profile_id;
          linkedName = target.full_name;
          if (guest && typeof guest.email === 'string') {
            state.rosterEmails.push({ player_id: target.id, email: guest.email });
          }
        }
      }
      const username = guest && typeof guest.username === 'string' ? guest.username : 'guest';
      const message = linkedName
        ? `Promoted @${username} to League Member and linked to ${linkedName}.`
        : `Promoted @${username} to League Member.`;
      return fulfillJson(route, {
        success: true,
        message,
        promoted_profile_id: payload.guest_profile_id,
        linked_player_id: payload.player_id ?? null,
      });
    }

    if (path === '/functions/v1/submit-result' && method === 'POST') {
      const payload = req.postDataJSON() as {
        match_id: string;
        winner_id: string;
        final_score_player1: number;
        final_score_player2: number;
        payment_method: string;
      };
      state.resultSubmissions.push(payload);
      const match = state.matches.find((m) => m.id === payload.match_id);
      if (match) {
        const callerPlayer = players.find((p) => p.profile_id === state.currentUser?.id);
        const isP1 = callerPlayer?.id === match.player1_id;
        if (isP1) {
          match.player1_submitted = true;
          match.player1_submitted_winner_id = payload.winner_id;
          match.player1_submitted_player1_score = payload.final_score_player1;
          match.player1_submitted_player2_score = payload.final_score_player2;
          match.player1_payment_method = payload.payment_method;
        } else {
          match.player2_submitted = true;
          match.player2_submitted_winner_id = payload.winner_id;
          match.player2_submitted_player1_score = payload.final_score_player1;
          match.player2_submitted_player2_score = payload.final_score_player2;
          match.player2_payment_method = payload.payment_method;
        }

        if (match.player1_submitted && match.player2_submitted) {
          const agrees =
            match.player1_submitted_winner_id === match.player2_submitted_winner_id &&
            match.player1_submitted_player1_score === match.player2_submitted_player1_score &&
            match.player1_submitted_player2_score === match.player2_submitted_player2_score;
          if (agrees) {
            match.status = 'confirmed';
            match.winner_id = payload.winner_id;
            match.loser_id = payload.winner_id === match.player1_id ? match.player2_id : match.player1_id;
            match.player1_score = payload.final_score_player1;
            match.player2_score = payload.final_score_player2;
            match.completed_at = new Date().toISOString();
            return fulfillJson(route, { success: true });
          }
          match.status = 'disputed';
          return fulfillJson(route, { success: true, disputed: true });
        }

        match.status = 'submitted';
        match.player1_score = payload.final_score_player1;
        match.player2_score = payload.final_score_player2;
      }
      return fulfillJson(route, { success: true });
    }

    // PostgREST endpoints
    if (path.startsWith('/rest/v1/')) {
      const table = path.replace('/rest/v1/', '');
      const single = expectsSingleObject(route);

      if (table === 'league_settings') {
        return fulfillJson(route, single ? LEAGUE_SETTINGS : [LEAGUE_SETTINGS]);
      }

      if (table === 'profiles') {
        const profile = state.currentUser
          ? {
              id: state.currentUser.id,
              email: state.currentUser.email,
              role: state.currentUser.role,
              username: state.currentUser.username,
              display_name: state.currentUser.display_name,
              avatar_url: state.currentUser.avatar_url ?? null,
              created_at: NOW_ISO,
              updated_at: NOW_ISO,
            }
          : null;
        return fulfillJson(route, single ? profile : profile ? [profile] : []);
      }

      if (table === 'players_public' || table === 'players') {
        const profileIdRaw = url.searchParams.get('profile_id');
        const profileId = extractEqFilter(url, 'profile_id');
        const idFilter = extractEqFilter(url, 'id');
        const activeFilter = extractEqFilter(url, 'is_active');
        let rows = players;
        if (profileIdRaw === 'is.null') {
          rows = rows.filter((p) => p.profile_id === null);
        } else if (profileId) {
          rows = rows.filter((p) => p.profile_id === profileId);
        }
        if (idFilter) rows = rows.filter((p) => p.id === idFilter);
        if (activeFilter === 'true') rows = rows.filter((p) => p.is_active);
        return fulfillJson(route, single ? (rows[0] ?? null) : rows);
      }

      if (table === 'rankings') {
        return fulfillJson(route, single ? (RANKINGS[0] ?? null) : RANKINGS);
      }

      if (table === 'player_reference_metrics') {
        return fulfillJson(route, single ? (METRICS[0] ?? null) : METRICS);
      }

      if (table === 'player_season_stats') {
        return fulfillJson(route, single ? (STATS[0] ?? null) : STATS);
      }

      if (table === 'activity_feed') {
        return fulfillJson(route, single ? (ACTIVITY_FEED[0] ?? null) : ACTIVITY_FEED);
      }

      if (table === 'comments_with_author') {
        const targetId = extractEqFilter(url, 'target_id');
        const rows = targetId
          ? state.comments.filter((c) => c.target_id === targetId)
          : state.comments;
        return fulfillJson(route, single ? (rows[0] ?? null) : rows);
      }

      if (table === 'comments' && method === 'POST') {
        const payload = req.postDataJSON() as Record<string, unknown>;
        const created = {
          id: `cmt-e2e-${state.comments.length + 1}`,
          guest_email: null,
          created_at: new Date().toISOString(),
          ...payload,
        };
        state.comments.push(created);
        return fulfillJson(route, single ? created : [created], 201);
      }

      if (table === 'matches') {
        const orParam = url.searchParams.get('or') ?? '';
        const idFilter = extractEqFilter(url, 'id');
        const statusParam = url.searchParams.get('status') ?? '';
        const winnerParam = url.searchParams.get('winner_id') ?? '';
        let rows = [...state.matches];

        if (idFilter) {
          rows = rows.filter((m) => m.id === idFilter);
        } else if (/(?:^|[(,])id\.eq\./.test(orParam)) {
          const matchId = orParam.match(/(?:^|[(,])id\.eq\.([^,)]+)/)?.[1];
          if (matchId) rows = rows.filter((m) => m.id === matchId || m.challenge_id === matchId);
        } else if (orParam.includes('and(player1_id.eq.')) {
          const pairMatch = orParam.match(/and\(player1_id\.eq\.([^,]+),player2_id\.eq\.([^)]+)\)/);
          if (pairMatch) {
            const [, a, b] = pairMatch;
            rows = rows.filter(
              (m) =>
                (m.player1_id === a && m.player2_id === b) ||
                (m.player1_id === b && m.player2_id === a),
            );
          }
        } else if (orParam.includes('player1_id.eq.') && orParam.includes('player2_id.eq.')) {
          const pid = orParam.match(/player1_id\.eq\.([^,)]+)/)?.[1];
          if (pid) rows = rows.filter((m) => m.player1_id === pid || m.player2_id === pid);
        }

        if (statusParam.startsWith('in.(')) {
          const allowed = statusParam
            .slice(4, -1)
            .split(',')
            .map((s) => s.trim().replace(/^"|"$/g, ''));
          rows = rows.filter((m) => allowed.includes(String(m.status)));
        }
        if (winnerParam === 'not.is.null') {
          rows = rows.filter((m) => m.winner_id != null);
        }

        // Order descending by completed_at when requested so latest meeting is first.
        if ((url.searchParams.get('order') ?? '').includes('completed_at.desc')) {
          rows.sort((a, b) =>
            String(b.completed_at ?? '').localeCompare(String(a.completed_at ?? '')),
          );
        }

        return fulfillJson(route, single ? (rows[0] ?? null) : rows);
      }

      if (table === 'player_preferences') {
        if (method === 'PATCH') {
          const payload = req.postDataJSON() as Record<string, unknown>;
          state.themePrefUpdates.push(payload);
          return fulfillJson(route, single ? payload : [payload]);
        }
        const emptyPrefs = {
          player_id: extractEqFilter(url, 'player_id') ?? 'p1',
          notify_challenges: true,
          notify_reminders: true,
          notify_results: true,
          notify_activity: true,
          push_enabled: true,
          show_stats_publicly: true,
          show_profile_details: true,
          theme_name: null,
          custom_theme_colors: {},
          updated_at: NOW_ISO,
        };
        return fulfillJson(route, single ? emptyPrefs : [emptyPrefs]);
      }

      if (table === 'guest_profiles') {
        return fulfillJson(route, single ? (state.guests[0] ?? null) : state.guests);
      }

      if (table === 'player_roster_emails') {
        return fulfillJson(route, single ? (state.rosterEmails[0] ?? null) : state.rosterEmails);
      }

      // Default empty response for auxiliary tables (notifications, challenges, cooldowns, etc.)
      return fulfillJson(route, single ? null : []);
    }

    return fulfillJson(route, {});
  });

  return state;
}
