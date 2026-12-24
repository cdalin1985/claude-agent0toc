import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Download, X } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/authStore';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const PWAInstallBanner: React.FC = () => {
  const location = useLocation();
  const { session } = useAuthStore();
  const [prompt, setPrompt]       = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem('toc-pwa-dismissed') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstall = async () => {
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === 'accepted') setPrompt(null);
  };

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem('toc-pwa-dismissed', '1');
    } catch {
      /* ignore private-mode storage failures */
    }
  };

  // Asking to install before someone has even signed in is noise on the
  // sign-in screen. The listener above still runs, so the captured event is
  // ready the moment they land in the app.
  const onAuthRoute = ['/login', '/auth/callback', '/claim'].includes(location.pathname);
  const visible = !!session && !onAuthRoute;

  return (
    <AnimatePresence>
      {visible && prompt && !dismissed && (
        <motion.div
          initial={{ y: -56, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -56, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 400, damping: 35 }}
          className="fixed top-0 left-0 right-0 z-[60] px-4 pb-2.5"
          style={{
            background: 'rgba(13,13,13,0.97)',
            backdropFilter: 'blur(12px)',
            borderBottom: '1px solid rgba(198,40,40,0.25)',
            paddingTop: 'calc(0.625rem + env(safe-area-inset-top))',
          }}
        >
          <div className="max-w-sm mx-auto flex items-center gap-3">
            <span className="text-xl shrink-0">🎱</span>
            <div className="flex-1 min-w-0">
              <div className="font-[Barlow] font-semibold text-[#E8E2D6] text-sm leading-tight">
                Add to Home Screen
              </div>
              <div className="text-[#9CA3AF] text-xs font-[Barlow]">
                Install for the best experience
              </div>
            </div>
            <button
              type="button"
              onClick={handleInstall}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C62828] text-white text-xs font-[Barlow] font-semibold shrink-0 active:opacity-80"
            >
              <Download size={12} /> Install
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss install banner"
              className="text-[#9CA3AF] min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0 -mr-1"
            >
              <X size={16} />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
