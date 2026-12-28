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
  createdChallenges: Array<Record<string, unknown>>;
  scoreUpdates: Array<Record<string, unknown>>;
  themePrefUpdates: Array<Record<string, unknown>>;
}

const NOW_ISO = new Date().toISOString();

const PLAYERS = [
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
];

const RANKINGS = [
  { id: 'r1', player_id: 'p1', position: 1, points: 100, previous_position: 1, rank1_since: NOW_ISO, updated_at: NOW_ISO },
  { id: 'r2', player_id: 'p2', position: 2, points: 90, previous_position: 3, rank1_since: null, updated_at: NOW_ISO },
  { id: 'r3', player_id: 'p3', position: 3, points: 80, previous_position: 2, rank1_since: null, updated_at: NOW_ISO },
];

const METRICS = [
  { id: 'pm1', player_id: 'p1', fargo_rating: 620, fargo_robustness: 400, fargo_updated_at: null, apa_8ball_sl: 7, apa_9ball_sl: 8, updated_at: NOW_ISO },
  { id: 'pm2', player_id: 'p2', fargo_rating: 590, fargo_robustness: 300, fargo_updated_at: null, apa_8ball_sl: 6, apa_9ball_sl: 7, updated_at: NOW_ISO },
  { id: 'pm3', player_id: 'p3', fargo_rating: 560, fargo_robustness: 250, fargo_updated_at: null, apa_8ball_sl: 6, apa_9ball_sl: 6, updated_at: NOW_ISO },
];

const STATS = [
  { id: 'ps1', player_id: 'p1', wins: 12, losses: 3, current_streak: 4, best_streak: 6, updated_at: NOW_ISO },
  { id: 'ps2', player_id: 'p2', wins: 9, losses: 5, current_streak: 2, best_streak: 4, updated_at: NOW_ISO },
  { id: 'ps3', player_id: 'p3', wins: 7, losses: 6, current_streak: -1, best_streak: 3, updated_at: NOW_ISO },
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
  const state: MockState = {
    currentUser: user,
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
        status: 'in_progress',
        player1_score: 2,
        player2_score: 1,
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
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
    ],
    createdChallenges: [],
    scoreUpdates: [],
    themePrefUpdates: [],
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

    if (path === '/functions/v1/update-match-score' && method === 'POST') {
      const payload = req.postDataJSON() as {
        match_id: string;
        my_score: number;
        opponent_score: number;
      };
      state.scoreUpdates.push(payload);
      const match = state.matches.find((m) => m.id === payload.match_id);
      if (match) {
        const callerPlayer = PLAYERS.find((p) => p.profile_id === state.currentUser?.id);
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
        const profileId = extractEqFilter(url, 'profile_id');
        const idFilter = extractEqFilter(url, 'id');
        let rows = PLAYERS;
        if (profileId) rows = rows.filter((p) => p.profile_id === profileId);
        if (idFilter) rows = rows.filter((p) => p.id === idFilter);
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
        let rows = state.matches;
        if (idFilter) {
          rows = rows.filter((m) => m.id === idFilter);
        } else if (orParam.includes('id.eq.')) {
          const matchId = orParam.match(/id\.eq\.([^,)]+)/)?.[1];
          if (matchId) rows = rows.filter((m) => m.id === matchId || m.challenge_id === matchId);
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

      // Default empty response for auxiliary tables (notifications, challenges, cooldowns, etc.)
      return fulfillJson(route, single ? null : []);
    }

    return fulfillJson(route, {});
  });

  return state;
}
