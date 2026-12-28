import React, { useEffect, useRef, useState } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuthStore } from '../stores/authStore';
import { useUIStore } from '../stores/uiStore';
import { AmbientBackground } from './AmbientBackground';
import { TopHeader } from './TopHeader';
import { SideMenu } from './SideMenu';
import { FloatingActionButton } from './FloatingActionButton';
import { BottomNav } from './BottomNav';
import { RouteAnnouncer } from './RouteAnnouncer';
import { LoadingScreen } from './LoadingScreen';
import { OfflineBanner } from './OfflineBanner';
import { PWAInstallBanner } from './PWAInstallBanner';
import { AdminThemeSwitcher } from './admin/AdminThemeSwitcher';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { routeForIdentity } from '../lib/routeForIdentity';
import { BACKSTOP_POLL_MS } from '../lib/polling';
import { setSentryUserContext } from '../lib/sentry';

// How long to let a burst of realtime messages settle before refetching. One
// ladder move arrives as ~22 separate postgres_changes messages (see the
// subscription below); this turns that into one refetch. Long enough to cover
// the burst, short enough that a member watching the list still sees it move
// as it happens.
const REALTIME_COALESCE_MS = 400;

// Screens that show bottom nav. '/challenge/' (sending one) is listed apart
// from '/challenges' because startsWith('/challenges') does not match it, and
// the Challenges tab is meant to stay lit while a challenge is being sent.
const NAV_ROUTES = ['/', '/rankings', '/matches', '/activity', '/notifications', '/settings', '/challenges', '/challenge/'];
const showsNav = (path: string) =>
  NAV_ROUTES.some((r) => (r === '/' ? path === '/' : path.startsWith(r)));

// Shown when we are signed in but could not find out who that is, and have no
// earlier answer to fall back on. The alternative this replaces was routing to
// the Claim screen, which told a claimed member to pick a name that was not
// there. Saying "we could not reach the league" is both true and actionable;
// "claim your profile" was neither.
const IdentityUnavailable: React.FC<{ onRetry: () => void; retrying: boolean }> = ({ onRetry, retrying }) => (
  <div className="min-h-[70svh] flex flex-col items-center justify-center px-6 text-center">
    <AlertCircle size={40} className="text-[#EF4444] mb-4" />
    <h1 className="font-[Bebas_Neue] text-3xl tracking-wide text-[#E8E2D6]">
      Couldn't load your profile
    </h1>
    <p className="text-[#A1A1AA] font-[Barlow] text-base mt-3 max-w-sm leading-relaxed">
      You're signed in — the app just couldn't reach the league to look you up.
      That's almost always a brief network problem, not anything wrong with your
      account. Your spot on the list is untouched.
    </p>
    <button
      type="button"
      onClick={onRetry}
      disabled={retrying}
      className="mt-6 inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#C62828] text-[#E8E2D6] font-[Barlow] font-semibold hover:bg-[#B71C1C] transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
    >
      <RefreshCw size={16} className={retrying ? 'animate-spin' : undefined} />
      {retrying ? 'Trying again…' : 'Try again'}
    </button>
    <button
      type="button"
      onClick={() => supabase.auth.signOut()}
      className="mt-4 text-[#9CA3AF] hover:text-[#E8E2D6] text-sm font-[Barlow] underline underline-offset-2 transition-colors"
    >
      Sign out
    </button>
  </div>
);

export const Layout: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const {
    session, profile, player, identityStatus, isLoading,
    setSession, setProfile, setPlayer, setIdentityStatus, setIsLoading, reset,
  } = useAuthStore();
  const { isOffline, setIsOffline } = useUIStore();
  const [appReady, setAppReady] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const lastFetchedUserIdRef = useRef<string | null>(null);

  // This read decides who the app thinks you are, so it has to distinguish
  // "you have no player row" from "we could not find out".
  //
  // It previously used .single() and threw both answers away:
  //
  //   if (playerRes.data) setPlayer(playerRes.data as any);
  //
  // so one dropped request left `player` null, and the guard below read that as
  // "unclaimed" and redirected a member who had claimed their profile weeks ago
  // to the Claim screen. Their name is not on that list — they already took it —
  // so there was nothing to tap. The app had simply forgotten them, and the only
  // way out was a reload that happened to succeed.
  //
  // .maybeSingle() is what makes the distinction possible: it returns
  // { data: null, error: null } for no rows, and reserves `error` for actual
  // failures. players.profile_id is UNIQUE (20260321032528_toc_schema.sql:20),
  // so the multiple-rows case maybeSingle() errors on cannot arise here.
  const fetchProfileAndPlayer = async (userId: string) => {
    const [profileRes, playerRes] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
      supabase.from('players_public').select('*').eq('profile_id', userId).maybeSingle(),
    ]);

    // Either failing means we do not know who this is. Both reads go to the same
    // database over the same connection, so in practice they fail together; and
    // continuing without `profile` would silently drop an admin's role and show
    // them a member's app, which is its own quiet lie.
    const failure = playerRes.error ?? profileRes.error;
    if (failure) {
      console.error(`[auth] identity read failed for ${userId}: ${failure.message}`);
      setIdentityStatus('failed');
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setProfile((profileRes.data ?? null) as any);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setPlayer((playerRes.data ?? null) as any);
    lastFetchedUserIdRef.current = userId;
    setIdentityStatus('resolved');
  };

  // Bootstrap auth state
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      try {
        const { data: { session } } = await Promise.race([
          supabase.auth.getSession(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('auth timeout')), 8000)
          ),
        ]);
        if (cancelled) return;
        setSession(session);
        if (session) {
          await fetchProfileAndPlayer(session.user.id).catch(() => setIdentityStatus('failed'));
        }
      } catch {
        // Network error or timeout — unblock the app and let route guards redirect
      } finally {
        if (!cancelled) {
          setIsLoading(false);
          setAppReady(true);
        }
      }
    };

    init();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (nextSession) {
        // Routine hourly JWT refreshes emit TOKEN_REFRESHED with a new session
        // object for the exact same user; don't churn profile/player reads.
        if (event === 'TOKEN_REFRESHED' && lastFetchedUserIdRef.current === nextSession.user.id) {
          return;
        }
        fetchProfileAndPlayer(nextSession.user.id).catch(() => setIdentityStatus('failed'));
      } else {
        lastFetchedUserIdRef.current = null;
        reset();
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep Sentry scope tagged with only the anonymized user UUID and role.
  useEffect(() => {
    if (session?.user?.id) {
      setSentryUserContext({ id: session.user.id, role: profile?.role ?? null });
    } else {
      setSentryUserContext(null);
    }
  }, [session?.user?.id, profile?.role]);

  const retryIdentity = async () => {
    if (!session || retrying) return;
    setRetrying(true);
    setIdentityStatus('unknown');
    await fetchProfileAndPlayer(session.user.id).catch(() => setIdentityStatus('failed'));
    setRetrying(false);
  };

  const isGuest = profile?.role === 'guest';

  // Route guards. The decision itself lives in routeForIdentity so it can be
  // tested directly; this effect only applies it.
  useEffect(() => {
    if (isLoading) return;
    const destination = routeForIdentity({
      path: location.pathname,
      hasSession: !!session,
      hasPlayer: !!player,
      isGuest,
      identityStatus,
    });
    if (destination) navigate(destination, { replace: true });
  }, [session, player, isGuest, identityStatus, isLoading, location.pathname, navigate]);

  // Realtime subscriptions
  //
  // Two things were wrong here, and they compounded.
  //
  // One: a single ladder move is not a single event. cascade_ranking_after_win
  // parks every row between the two players at position + 1000, moves the
  // winner, then brings the block back -- so a win costs roughly
  // 2 x (spots climbed) + 2 row UPDATEs on `rankings`, each its own WAL record
  // and so its own postgres_changes message. A 10-spot first challenge is ~22
  // messages. Every one of them invalidated ['rankings'], and that query
  // refetches four whole tables. Every connected member paid for all of it,
  // at once, per win. With the league at 66 players and four matches on record
  // it is invisible; it is not the kind of thing to discover at 100.
  //
  // Two: the keys were aimed slightly wrong. The Home screen's own cards read
  // from ['home-pending-challenges'] and ['home-action-matches'], which do not
  // prefix-match ['challenges'] or ['matches'], so realtime never refreshed
  // them -- their 30-second polls were doing the entire job. (MatchPage and
  // NotificationsPage already listed those keys by hand when they mutated,
  // which is how the mismatch stayed hidden.)
  //
  // So: collect the keys a burst touches, invalidate each once when it settles,
  // and name every key that actually depends on the table. The polls that were
  // covering for this are now backstops rather than the mechanism, and their
  // intervals have been raised to match.
  //
  // Keyed on user ID rather than the raw `session` object so routine hourly
  // TOKEN_REFRESHED events do not tear down and re-subscribe the live socket.
  const realtimeUserId = session?.user?.id ?? null;

  useEffect(() => {
    const pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      const keys = [...pending];
      pending.clear();
      for (const key of keys) queryClient.invalidateQueries({ queryKey: [key] });
    };

    // Trailing edge, deliberately. A burst arrives over tens of milliseconds
    // and the last message is the one that leaves the ladder in its final
    // shape, so refetching once after it settles is both cheaper and more
    // correct than refetching on the first and catching a half-applied move.
    const invalidate = (...keys: string[]) => {
      for (const key of keys) pending.add(key);
      if (timer === null) timer = setTimeout(flush, REALTIME_COALESCE_MS);
    };

    const channel = supabase.channel('toc-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rankings' }, () => {
        invalidate('rankings');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'challenges' }, () => {
        invalidate('challenges', 'home-pending-challenges', 'active-challenge-player-ids', 'player-status');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'challenge_proposals' }, () => {
        invalidate('challenge-proposals', 'challenges', 'home-pending-challenges');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches' }, () => {
        invalidate('matches', 'home-action-matches', 'match', 'rank1-compliance', 'player-status');
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, () => {
        invalidate('notifications');
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'activity_feed' }, () => {
        invalidate('activity-feed', 'activity-feed-full');
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'comments' }, () => {
        invalidate('comments');
      })
      .subscribe();

    return () => {
      if (timer !== null) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [realtimeUserId, queryClient]);

  // Offline detection
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); };
  }, [setIsOffline]);

  // Unread notification count
  const { data: unreadCount = 0 } = useQuery({
    queryKey: ['notifications', 'unread-count', player?.id],
    queryFn: async () => {
      if (!player) return 0;
      const { count } = await supabase
        .from('notifications')
        .select('*', { count: 'exact', head: true })
        .eq('player_id', player.id)
        .eq('is_read', false);
      return count ?? 0;
    },
    enabled: !!player,
    // ['notifications'] prefix-matches this key, so the realtime INSERT handler
    // above already refreshes the badge the moment a notification lands.
    refetchInterval: BACKSTOP_POLL_MS,
  });

  // Only take over the screen when there is nothing to fall back on. If an
  // earlier read already told us who this is, a later failure changes nothing
  // about their identity — carrying on with what we have beats blocking them.
  const identityUnavailable = !!session && identityStatus === 'failed' && !player && !isGuest;

  const isMember = !!session && !!player && !isGuest;
  const showNav = showsNav(location.pathname) && (isMember || isGuest || !session);
  // Exact match only: startsWith('/') was true on every route, so the FAB
  // showed everywhere. A trailing slash is tolerated ('/rankings/').
  const fabPath = location.pathname.length > 1 ? location.pathname.replace(/\/$/, '') : location.pathname;
  const showFAB = isMember && showNav && ['/', '/rankings', '/matches'].includes(fabPath);

  return (
    <div className="relative min-h-screen bg-[var(--toc-theme-bg,#0D0D0D)] overflow-hidden">
      {/*
        WCAG 2.4.1. The header, the menu button and the whole bottom nav sit
        ahead of the content in tab order, on every single route, so reaching
        the ladder by keyboard meant tabbing past all of it every time.

        Hidden until focused, which is the point: the first Tab on any page
        offers the shortcut, and it stays out of the way for everyone else.
        z-[100] because the sticky header would otherwise cover it, and a skip
        link you cannot see is no better than no skip link.
      */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-[#1A1A1A] focus:px-4 focus:py-2.5 focus:font-[Barlow] focus:text-sm focus:text-[#E8E2D6] focus:shadow-lg"
      >
        Skip to main content
      </a>

      <RouteAnnouncer />

      <LoadingScreen visible={!appReady} />
      <PWAInstallBanner />
      <AmbientBackground />
      <OfflineBanner show={isOffline} />

      {showNav && <TopHeader onMenuToggle={() => setIsMenuOpen(!isMenuOpen)} isMenuOpen={isMenuOpen} />}
      {showNav && <SideMenu isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} unreadCount={unreadCount} />}

      {/* Main content area */}
      <main
        id="main-content"
        // Focusable only as a skip-link target: -1 keeps it out of the tab
        // order but lets focus actually land here, so the next Tab continues
        // inside the content instead of resuming at the top of the page.
        tabIndex={-1}
        className="relative z-10 focus:outline-none"
        style={{
          // Clears the taller bottom bar plus the iPhone home-indicator area.
          paddingBottom: showNav ? 'calc(72px + max(env(safe-area-inset-bottom), 8px))' : 0,
          paddingTop: showNav
            ? 'calc(80px + env(safe-area-inset-top))'
            : isOffline
              ? 'calc(36px + env(safe-area-inset-top))'
              : 'env(safe-area-inset-top)',
          minHeight: '100svh',
        }}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className="min-h-full"
          >
            <AdminThemeSwitcher />
            {identityUnavailable
              ? <IdentityUnavailable onRetry={retryIdentity} retrying={retrying} />
              : <Outlet />}
          </motion.div>
        </AnimatePresence>
      </main>

      {showNav && <BottomNav unreadCount={unreadCount} isMember={isMember} />}
      <AnimatePresence>{showFAB && <FloatingActionButton show={showFAB} />}</AnimatePresence>
    </div>
  );
};
