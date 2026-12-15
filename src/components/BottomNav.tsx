import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { House, Medal, Sword, Trophy, Bell } from '@phosphor-icons/react';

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

export const BottomNav: React.FC<{ unreadCount: number }> = ({ unreadCount }) => {
  const location = useLocation();
  const navigate = useNavigate();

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
      className="fixed bottom-0 left-0 right-0 z-50 flex items-end justify-around px-2"
      style={{
        background: 'rgba(10,8,8,0.94)',
        backdropFilter: 'blur(28px)',
        WebkitBackdropFilter: 'blur(28px)',
        borderTop: '1px solid rgba(255,255,255,0.07)',
        paddingBottom: 'max(env(safe-area-inset-bottom), 8px)',
        paddingTop: '8px',
      }}
    >
      {NAV_ITEMS.map((item) => {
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
        const weight: PhosphorWeight = active ? 'fill' : 'regular';

        return (
          <motion.button
            key={item.label}
            onClick={() => navigate(item.path)}
            whileTap={{ scale: 0.88 }}
            className="flex flex-col items-center justify-center gap-0.5 px-3 py-1 min-w-[44px] min-h-[44px] relative"
            aria-label={item.label}
          >
            {/* Active background pill */}
            {active && (
              <motion.div
                layoutId="nav-active-bg"
                className="absolute inset-0 rounded-xl"
                style={{ background: 'rgba(198,40,40,0.1)' }}
                transition={{ type: 'spring', stiffness: 380, damping: 30 }}
              />
            )}

            <div className="relative">
              <motion.div
                animate={active ? { scale: [1, 1.18, 1] } : { scale: 1 }}
                transition={{ duration: 0.3, ease: 'easeOut' }}
              >
                <Icon
                  size={22}
                  weight={weight}
                  style={{ color: active ? '#EF5350' : '#9CA3AF' }}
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
                    className="absolute -top-1.5 -right-2 bg-[#C62828] text-white text-[10px] font-bold rounded-full min-w-[18px] h-[18px] flex items-center justify-center px-0.5 font-[Azeret_Mono]"
                  >
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </motion.span>
                </AnimatePresence>
              )}
            </div>

            <span
              className="font-[Bebas_Neue] tracking-widest uppercase leading-none"
              style={{ fontSize: '11px', color: active ? '#EF5350' : '#9CA3AF' }}
            >
              {item.label}
            </span>

            {/* Active dot */}
            {active && (
              <motion.div
                layoutId="nav-dot"
                className="absolute -bottom-0.5 w-1 h-1 rounded-full bg-[#C62828]"
                transition={{ type: 'spring', stiffness: 400, damping: 35 }}
              />
            )}
          </motion.button>
        );
      })}
    </nav>
  );
};
