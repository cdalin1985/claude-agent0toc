import React from 'react';
import { motion } from 'framer-motion';
import { List, SignIn } from '@phosphor-icons/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { pageNameFor } from '../lib/pageTitles';
import { useAuthStore } from '../stores/authStore';

interface TopHeaderProps {
  onMenuToggle: () => void;
  isMenuOpen: boolean;
}

export function TopHeader({ onMenuToggle, isMenuOpen }: TopHeaderProps) {
  // The subtitle used to read "Rankings" on every page; name the current one.
  const pageName = pageNameFor(useLocation().pathname);
  const navigate = useNavigate();
  const { session, profile } = useAuthStore();
  const isGuest = profile?.role === 'guest';

  return (
    <motion.header
      className="fixed top-0 left-0 right-0 z-50 border-b"
      style={{
        backgroundColor: 'var(--color-bg-surface)',
        borderColor: 'var(--color-border-default)',
        paddingTop: 'env(safe-area-inset-top)',
      }}
      initial={{ y: -64 }}
      animate={{ y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <div className="flex items-center justify-between h-16 px-4">
        {/* Logo/Branding */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-lg font-bold hover:opacity-80 transition-opacity"
            style={{ color: 'var(--color-accent-primary)' }}
          >
            TOC
          </button>
          {pageName && (
            <div className="text-xs truncate" style={{ color: 'var(--color-text-secondary)' }}>{pageName}</div>
          )}
          {isGuest && (
            <span className="text-[10px] font-[Barlow] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/10 text-[#E8E2D6] border border-white/15 shrink-0">
              Guest
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {!session && (
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg text-xs font-[Barlow] font-semibold transition-colors hover:opacity-90"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--color-accent-primary) 18%, transparent)',
                color: 'var(--color-text-primary)',
                border: '1px solid color-mix(in srgb, var(--color-accent-primary) 40%, transparent)',
              }}
            >
              <SignIn size={15} weight="bold" aria-hidden="true" />
              Sign In
            </button>
          )}

          {/* Menu Toggle */}
          <motion.button
            type="button"
            aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={isMenuOpen}
            onClick={onMenuToggle}
            className="p-2 rounded-lg transition-colors hover:opacity-80 min-w-[44px] min-h-[44px] flex items-center justify-center"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
          >
            <motion.div
              animate={{ rotate: isMenuOpen ? 90 : 0 }}
              transition={{ duration: 0.2 }}
            >
              <List size={24} weight="bold" style={{ color: 'var(--color-text-secondary)' }} />
            </motion.div>
          </motion.button>
        </div>
      </div>
    </motion.header>
  );
}
