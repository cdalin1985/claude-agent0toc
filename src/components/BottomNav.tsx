import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { House, Medal, Sword, Trophy, Bell, ClockCounterClockwise } from '@phosphor-icons/react';

type PhosphorWeight = 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone';

interface NavItem {
  label: string;
  path: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Icon: React.FC<any>;
  // Extra path prefixes that also light this tab up.
  also?: string[];
}

// Five tabs for the five places a member goes most. Menu and Profile were
// dropped: the header's menu button already opens the side menu, which lists
// Profile and Settings, so they were duplicates taking a sixth of the bar.
const NAV_ITEMS: NavItem[] = [
  { label: 'Home',       path: '/',              Icon: House },
  { label: 'Rankings',   path: '/rankings',      Icon: Medal },
  // Sword matches the FAB and the side menu's Challenges entry. Sending a
  // challenge happens on /challenge/:id, which is part of the same job, so it
  // keeps this tab lit -- a plain startsWith('/challenges') would miss it.
  { label: 'Challenges', path: '/challenges',    Icon: Sword, also: ['/challenge/'] },
  { label: 'Matches',    path: '/matches',       Icon: Trophy },
  { label: 'Alerts',     path: '/notifications', Icon: Bell },
];

// Four read-only tabs for public visitors and read-only guest accounts.
const PUBLIC_NAV_ITEMS: NavItem[] = [
  { label: 'Home',     path: '/',         Icon: House },
  { label: 'Rankings', path: '/rankings', Icon: Medal, also: ['/player/'] },
  { label: 'Matches',  path: '/matches',  Icon: Trophy, also: ['/match/'] },
  { label: 'Activity', path: '/activity', Icon: ClockCounterClockwise },
];

export const BottomNav: React.FC<{ unreadCount: number; isMember?: boolean }> = ({
  unreadCount,
  isMember = true,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const items = isMember ? NAV_ITEMS : PUBLIC_NAV_ITEMS;

  // Exact match or a segment-bounded prefix ('/' would otherwise prefix every
  // route), plus any extra prefixes the tab declares.
  const isActive = (item: NavItem) => {
    const p = location.pathname;
    if (item.path === '/') return p === '/';
    if (p === item.path || p.startsWith(`${item.path}/`)) return true;
    return (item.also ?? []).some((prefix) => p.startsWith(prefix));
  };

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-50 flex items-end justify-around px-2"
      style={{
        background: 'var(--toc-nav-bg, rgba(10,8,8,0.94))',
        backdropFilter: 'blur(28px)',
        WebkitBackdropFilter: 'blur(28px)',
        borderTop: '1px solid var(--toc-theme-border, rgba(255,255,255,0.07))',
        paddingBottom: 'max(env(safe-area-inset-bottom), 8px)',
        paddingTop: '6px',
      }}
    >
      {items.map((item) => {
        const active = isActive(item);
        const { Icon } = item;
        // This is why the app carries two icon libraries, and why Phosphor
        // cannot be dropped in favour of the lucide-react used by the other 19
        // files.
        //
        // Phosphor has weight variants; lucide is stroke-only with no fill. The
        // active tab is filled and the rest are outlined, so the current screen
        // is distinguishable by SHAPE. Swap in lucide and every tab renders
        // identically, leaving colour (#EF5350 against #9CA3AF) as the only
        // indicator -- information carried by colour alone, which is WCAG 1.4.1.
        //
        // One more trap for anyone attempting the migration anyway: Phosphor's
        // `List` is the hamburger icon. Lucide's `List` is a bulleted list. The
        // equivalent is `Menu`, and a name-for-name rename silently changes the
        // header icon.
        // Active tab: solid icon on a red raised tile. Others: duotone on a
        // dark tile. Shape and colour both change, so it never relies on colour
        // alone.
        const weight: PhosphorWeight = active ? 'fill' : 'duotone';

        return (
          <motion.button
            key={item.label}
            type="button"
            onClick={() => navigate(item.path)}
            whileTap={{ scale: 0.9 }}
            className="flex flex-col items-center justify-center gap-0.5 px-2 py-0.5 min-w-[44px] min-h-[44px] relative"
            aria-label={item.label}
            aria-current={active ? 'page' : undefined}
          >
            {/* Raised tile: every tab sits on one, so the five icons share the
                same 32px box and line up on the same centre. */}
            <div
              className="relative flex items-center justify-center w-8 h-8 rounded-[10px]"
              style={{
                background: 'linear-gradient(180deg, #36363C 0%, #1B1B1F 100%)',
                border: '1px solid rgba(255,255,255,0.07)',
                boxShadow:
                  'inset 0 1px 0 rgba(255,255,255,0.12), inset 0 -1px 0 rgba(0,0,0,0.55), 0 2px 4px rgba(0,0,0,0.6)',
              }}
            >
              {/* Active tile for the current screen, sliding between tabs */}
              {active && (
                <motion.div
                  layoutId="nav-active-tile"
                  className="absolute inset-0 rounded-[10px]"
                  style={{
                    background: 'var(--toc-nav-active-bg, linear-gradient(180deg, #EF5350 0%, #C62828 55%, #8E1B1B 100%))',
                    boxShadow:
                      'var(--toc-nav-active-shadow, inset 0 1px 0 rgba(255,255,255,0.35), inset 0 -2px 3px rgba(0,0,0,0.35), 0 3px 8px rgba(198,40,40,0.45))',
                  }}
                  transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                />
              )}

              {/* Gloss on the top half of the tile */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-1/2 rounded-t-[10px]"
                style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.16), rgba(255,255,255,0))' }}
              />

              <motion.div
                className="relative flex items-center justify-center"
                animate={active ? { scale: [1, 1.15, 1] } : { scale: 1 }}
                transition={{ duration: 0.3, ease: 'easeOut' }}
              >
                <Icon
                  size={19}
                  weight={weight}
                  aria-hidden="true"
                  style={{
                    color: active ? 'var(--toc-theme-on-accent, #FFFFFF)' : '#B4BAC4',
                    filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.6))',
                    display: 'block',
                  }}
                />
              </motion.div>

              {/* Notification badge */}
              {item.label === 'Alerts' && unreadCount > 0 && (
                <AnimatePresence>
                  <motion.span
                    key={unreadCount}
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    exit={{ scale: 0 }}
                    transition={{ type: 'spring', stiffness: 500, damping: 20 }}
                    className="absolute -top-2 -right-2 bg-[#C62828] text-white text-[10px] font-bold rounded-full min-w-[18px] h-[18px] flex items-center justify-center px-0.5 font-[Azeret_Mono]"
                    style={{ boxShadow: '0 0 0 2px var(--toc-nav-bg, rgba(10,8,8,0.94))' }}
                  >
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </motion.span>
                </AnimatePresence>
              )}
            </div>

            <span
              className="font-[Bebas_Neue] tracking-widest uppercase leading-none"
              style={{ fontSize: '11px', color: active ? 'var(--toc-theme-accent-2, #EF5350)' : 'var(--color-text-secondary, #9CA3AF)' }}
            >
              {item.label}
            </span>
          </motion.button>
        );
      })}
    </nav>
  );
};
