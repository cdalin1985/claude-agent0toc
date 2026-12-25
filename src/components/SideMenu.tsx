import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  House,
  Trophy,
  Sword,
  Flame,
  Bell,
  User,
  Gear,
  DoorOpen,
  SignIn,
  ArrowRight,
  X,
  CurrencyDollar,
  ClockCounterClockwise,
  BookOpen,
  ShieldCheck,
} from '@phosphor-icons/react';
import { useAuthStore } from '../stores/authStore';
import { useModalDialog } from '../hooks/useModalDialog';
import { supabase } from '../lib/supabase';

interface SideMenuProps {
  isOpen: boolean;
  onClose: () => void;
  unreadCount?: number;
}

interface MenuItem {
  path: string;
  label: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon: React.FC<any>;
  badge?: boolean;
}

// A stand-in, not a route. There is no /profile in App.tsx: the menu pointed at
// it anyway, so "Profile" and the profile card both fell through to the `*`
// catch-all and silently redirected Home. Two dead links in the primary
// navigation. The real destination depends on who is signed in, so it is
// resolved per render by resolvePath() below.
const PROFILE = '#profile';

const memberMenuItems: MenuItem[] = [
  { path: '/', label: 'Home', icon: House },
  { path: '/rankings', label: 'Rankings', icon: Trophy },
  { path: '/challenges', label: 'Challenges', icon: Sword },
  { path: '/matches', label: 'Matches', icon: Flame },
  { path: '/notifications', label: 'Alerts', icon: Bell, badge: true },
  { path: '/treasury', label: 'Treasury', icon: CurrencyDollar },
  { path: '/activity', label: 'League Journal', icon: ClockCounterClockwise },
  { path: '/rules', label: 'League Rules', icon: BookOpen },
  { path: PROFILE, label: 'Profile', icon: User },
];

const browseMenuItems: MenuItem[] = [
  { path: '/', label: 'Home', icon: House },
  { path: '/rankings', label: 'Rankings', icon: Trophy },
  { path: '/matches', label: 'Matches', icon: Flame },
  { path: '/activity', label: 'League Journal', icon: ClockCounterClockwise },
  { path: '/rules', label: 'League Rules', icon: BookOpen },
];

export function SideMenu({ isOpen, onClose, unreadCount = 0 }: SideMenuProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { session, profile, player } = useAuthStore();
  const isGuest = profile?.role === 'guest';
  const isMember = !!session && !!player && !isGuest;
  const isAdmin = profile?.role === 'admin' || profile?.role === 'super_admin';

  const visibleItems: MenuItem[] = !isMember
    ? browseMenuItems
    : isAdmin
      ? [...memberMenuItems, { path: '/admin', label: 'Admin Dashboard', icon: ShieldCheck }]
      : memberMenuItems;

  // Their own player page, the same destination RankingsPage uses for everyone
  // else. A member who has not claimed a profile has no player row and so no
  // page; Settings is the nearest thing that always exists, and is where
  // account matters live (the Settings entry at the foot of this menu).
  const profilePath = player ? `/player/${player.id}` : '/settings';
  const resolvePath = (path: string) => (path === PROFILE ? profilePath : path);

  // Escape closes it, Tab is trapped inside it while it is open, and focus is
  // handed back to the menu button on close. None of that happened before: the
  // first Tab after opening moved through links hidden behind the overlay, and
  // there was no keyboard way to dismiss it at all.
  const dialogRef = useModalDialog(isOpen, onClose);

  const handleNavigate = (path: string) => {
    navigate(path);
    onClose();
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate('/');
    onClose();
  };

  const displayName = isGuest
    ? (profile?.username ? `@${profile.username}` : profile?.email ?? 'Guest')
    : (profile?.display_name || profile?.email || 'Member');
  const roleLabel = isGuest
    ? 'Guest (Read-Only)'
    : (profile ? profile.role.replace(/_/g, ' ') : '');

  return (
    <>
      {/* Backdrop */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            className="fixed inset-0 bg-black/50 z-[65]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
        )}
      </AnimatePresence>

      {/* Drawer */}
      <AnimatePresence>
        {isOpen && (
          <motion.nav
            ref={dialogRef as React.Ref<HTMLElement>}
            role="dialog"
            aria-modal="true"
            aria-label="Main menu"
            // Focusable as the trap's fallback landing spot when the menu has
            // no focusable children yet; never in the tab order itself.
            tabIndex={-1}
            className="fixed left-0 top-0 h-[100dvh] border-r z-[70] flex flex-col cursor-grab focus:outline-none"
            style={{
              width: 'min(256px, 75vw)',
              backgroundColor: 'var(--color-bg-surface)',
              borderColor: 'var(--color-border-default)',
              paddingTop: 'env(safe-area-inset-top)',
              paddingBottom: 'max(env(safe-area-inset-bottom), 12px)',
            }}
            initial={{ x: 'min(-256px, -75vw)' }}
            animate={{ x: 0 }}
            exit={{ x: 'min(-256px, -75vw)' }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            drag="x"
            dragElastic={0.2}
            dragConstraints={{ left: -100, right: 0 }}
            onDragEnd={(event, info) => {
              if (info.velocity.x < -500 || info.offset.x < -50) {
                onClose();
              }
            }}
          >
            {/* Header */}
            <div className="h-16 shrink-0 border-b flex items-center justify-between pl-6 pr-2" style={{ borderColor: 'var(--color-border-default)' }}>
              <div className="text-lg font-bold" style={{ color: 'var(--color-accent-primary)' }}>TOC.Monster</div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close menu"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:opacity-80 transition-opacity"
                style={{ color: 'var(--color-text-secondary)' }}
              >
                <X size={20} weight="bold" />
              </button>
            </div>

            {/* Profile Section */}
            {profile ? (
              <motion.button
                type="button"
                className="shrink-0 w-full text-left px-4 py-4 border-b cursor-pointer transition-opacity hover:opacity-80"
                onClick={() => handleNavigate(profilePath)}
                style={{ borderColor: 'var(--color-border-default)' }}
                whileTap={{ scale: 0.98 }}
              >
                <div className="flex items-center gap-3">
                  {/* Avatar */}
                  <div
                    className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold shrink-0"
                    style={{
                      backgroundColor: 'var(--color-accent-primary)',
                      color: 'var(--toc-theme-on-accent, #ffffff)',
                    }}
                  >
                    {(isGuest ? profile.username || profile.email : profile.display_name || profile.email)?.[0]?.toUpperCase() || 'U'}
                  </div>
                  {/* Profile Info */}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold truncate" style={{ color: 'var(--color-text-primary)' }}>
                      {displayName}
                    </div>
                    <div className="text-xs capitalize truncate" style={{ color: 'var(--color-text-secondary)' }}>
                      {roleLabel}
                    </div>
                  </div>
                  {/* Arrow */}
                  <ArrowRight size={16} aria-hidden="true" style={{ color: 'var(--color-text-tertiary)' }} />
                </div>
              </motion.button>
            ) : (
              <div className="shrink-0 px-4 py-3 border-b" style={{ borderColor: 'var(--color-border-default)' }}>
                <div className="text-xs font-semibold" style={{ color: 'var(--color-text-primary)' }}>
                  Public Preview
                </div>
                <div className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>
                  Browsing read-only. Sign in as a member or guest to comment.
                </div>
              </div>
            )}

            {/* Navigation Items */}
            <div className="flex-1 overflow-y-auto py-3 px-2">
              {visibleItems.map((item, index) => {
                const Icon = item.icon;
                const isActive = location.pathname === resolvePath(item.path);

                return (
                  <motion.button
                    key={item.path}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => handleNavigate(resolvePath(item.path))}
                    className="w-full flex items-center justify-between px-4 py-2.5 rounded-lg mb-1 transition-colors relative border-l-3 hover:opacity-80"
                    style={{
                      backgroundColor: isActive ? 'color-mix(in srgb, var(--color-accent-primary) 14%, transparent)' : 'transparent',
                      color: isActive ? 'var(--color-accent-primary)' : 'var(--color-text-secondary)',
                      borderLeftColor: isActive ? 'var(--color-accent-primary)' : 'transparent',
                    }}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: index * 0.03, duration: 0.25 }}
                    whileHover={{ x: 4 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <div className="flex items-center gap-3 relative">
                      <div className="relative">
                        <Icon size={20} weight="bold" aria-hidden="true" />
                        {item.badge && unreadCount > 0 && (
                          <AnimatePresence>
                            <motion.span
                              key={unreadCount}
                              initial={{ scale: 0 }}
                              animate={{ scale: 1 }}
                              exit={{ scale: 0 }}
                              transition={{ type: 'spring', stiffness: 500, damping: 20 }}
                              className="absolute -top-1.5 -right-2 bg-[#C62828] text-white text-[10px] font-bold rounded-full min-w-[18px] h-[18px] flex items-center justify-center px-0.5"
                            >
                              {unreadCount > 9 ? '9+' : unreadCount}
                            </motion.span>
                          </AnimatePresence>
                        )}
                      </div>
                      <span className="text-sm font-medium">{item.label}</span>
                    </div>
                    {isActive && <ArrowRight size={16} aria-hidden="true" />}
                  </motion.button>
                );
              })}
            </div>

            {/* Footer Section */}
            <div className="shrink-0 border-t px-2 py-3 space-y-1" style={{ borderColor: 'var(--color-border-default)' }}>
              {session ? (
                <>
                  <motion.button
                    type="button"
                    onClick={() => handleNavigate('/settings')}
                    className="w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors hover:opacity-80"
                    style={{ color: 'var(--color-text-secondary)' }}
                    whileHover={{ x: 4 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <Gear size={20} weight="bold" aria-hidden="true" />
                    <span className="text-sm font-medium">{isGuest ? 'Guest Account' : 'Settings'}</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    onClick={handleSignOut}
                    className="w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors hover:opacity-80"
                    style={{ color: 'var(--color-text-secondary)' }}
                    whileHover={{ x: 4 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <DoorOpen size={20} weight="bold" aria-hidden="true" />
                    <span className="text-sm font-medium">Sign Out</span>
                  </motion.button>
                </>
              ) : (
                <motion.button
                  type="button"
                  onClick={() => handleNavigate('/login')}
                  className="w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-colors hover:opacity-80"
                  style={{ color: 'var(--color-accent-primary)' }}
                  whileHover={{ x: 4 }}
                  whileTap={{ scale: 0.98 }}
                >
                  <SignIn size={20} weight="bold" aria-hidden="true" />
                  <span className="text-sm font-semibold">Sign In / Guest Access</span>
                </motion.button>
              )}
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </>
  );
}
