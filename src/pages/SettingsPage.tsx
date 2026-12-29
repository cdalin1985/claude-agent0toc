import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { LogOut, Shield } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { failureMessage } from '../lib/humanError';
import { useAuthStore } from '../stores/authStore';
import { useRankings } from '../hooks/useRankings';
import { GlassCard } from '../components/GlassCard';
import { Button } from '../components/Button';
import { ThemeSettingsCard } from '../components/ThemeSettingsCard';
import { GuestSettingsView } from '../components/settings/GuestSettingsView';
import { ProfileIdentityCard } from '../components/settings/ProfileIdentityCard';
import {
  NotificationsPushCard,
  type BooleanPreferenceKey,
} from '../components/settings/NotificationsPushCard';
import { PrivacyDisplayCard } from '../components/settings/PrivacyDisplayCard';
import type { PlayerPreferences } from '../types/database';
import { isMissingSchemaObject } from '../lib/schemaGaps';

export default function SettingsPage() {
  const navigate = useNavigate();
  const { profile, player, reset } = useAuthStore();
  const { data: rankings = [] } = useRankings();

  const [prefs, setPrefs] = useState<PlayerPreferences | null>(null);
  // null = still loading, false = the table is not there yet, true = usable.
  const [prefsSupported, setPrefsSupported] = useState<boolean | null>(null);
  const [prefsError, setPrefsError] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  const myRanking = rankings.find((r) => r.player.id === player?.id);
  const playerId = player?.id;

  // Preferences are created by a trigger, one row per player, so this only ever
  // reads and updates — never inserts.
  useEffect(() => {
    if (!playerId) return;
    supabase.from('player_preferences').select('*').eq('player_id', playerId).maybeSingle()
      .then(({ data, error }) => {
        if (error) {
          // Hide the section rather than spinning forever on a table that is
          // not there yet.
          setPrefsSupported(!isMissingSchemaObject(error) ? true : false);
          return;
        }
        setPrefsSupported(true);
        if (data) setPrefs(data);
      });
  }, [playerId]);

  /**
   * Writes one toggle immediately. Optimistic so the switch never lags under a
   * thumb, and reverted with an explanation if the write fails — a toggle that
   * silently springs back is the worst version of this.
   */
  const setPreference = async (key: BooleanPreferenceKey, value: boolean) => {
    if (!player || !prefs) return;
    const previous = prefs;
    setPrefs({ ...prefs, [key]: value });
    setPrefsError('');
    const update: Partial<Omit<PlayerPreferences, 'player_id'>> = {
      [key]: value,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase
      .from('player_preferences')
      .update(update)
      .eq('player_id', player.id);
    if (error) {
      setPrefs(previous);
      setPrefsError(failureMessage("Couldn't save that setting", error.message));
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    reset();
    navigate('/login', { replace: true });
  };

  if (profile?.role === 'guest') {
    return (
      <GuestSettingsView
        profile={profile}
        signingOut={signingOut}
        onSignOut={handleSignOut}
      />
    );
  }

  return (
    <div className="min-h-screen px-4 pt-8 pb-4 space-y-4">
      <h1 className="font-[Bebas_Neue] text-5xl tracking-wide text-[#E8E2D6] mb-2">Settings</h1>

      {/* Profile card */}
      {player && myRanking && (
        <ProfileIdentityCard
          profile={profile}
          player={player}
          rankPosition={myRanking.ranking.position}
        />
      )}

      {/* Appearance & Theme */}
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06 }}>
        <ThemeSettingsCard />
      </motion.div>

      {/* Push + notification category preferences */}
      <NotificationsPushCard
        player={player}
        prefs={prefs}
        prefsSupported={prefsSupported}
        prefsError={prefsError}
        setPreference={setPreference}
      />

      {/* Privacy */}
      {player && prefs && (
        <PrivacyDisplayCard prefs={prefs} setPreference={setPreference} />
      )}

      {/* Admin link */}
      {(profile?.role === 'admin' || profile?.role === 'super_admin') && (
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}>
          <GlassCard className="p-5" hover onClick={() => navigate('/admin')}>
            <div className="flex items-center gap-3">
              <Shield size={20} className="text-[#EF4444]" />
              <div>
                <div className="font-[Barlow] font-semibold text-[#E8E2D6]">Admin Dashboard</div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow]">Disputes, treasury, player management</div>
              </div>
              <div className="ml-auto text-[#9CA3AF]">→</div>
            </div>
          </GlassCard>
        </motion.div>
      )}

      {/* League rules */}
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.14 }}>
        <GlassCard className="p-5" hover onClick={() => navigate('/rules')}>
          <div className="flex items-center gap-3">
            <span className="text-xl">📖</span>
            <div>
              <div className="font-[Barlow] font-semibold text-[#E8E2D6]">League Rules</div>
              <div className="text-[#9CA3AF] text-xs font-[Barlow]">Challenges, cooldowns, forfeits, fees — how the list works</div>
            </div>
            <div className="ml-auto text-[#9CA3AF]">→</div>
          </div>
        </GlassCard>
      </motion.div>

      {/* App info */}
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.16 }}>
        <GlassCard className="p-5">
          <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-3">About</h2>
          <div className="space-y-1 text-[#9CA3AF] text-sm font-[Barlow]">
            <div>Top of the Capital — Helena Pool League</div>
            <div className="text-[#9CA3AF] text-xs">Version 1.0.0 · Built with ❤️ in Helena, MT</div>
          </div>
        </GlassCard>
      </motion.div>

      {/* Sign out */}
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
        <Button
          variant="danger"
          fullWidth
          size="lg"
          loading={signingOut}
          onClick={handleSignOut}
        >
          <LogOut size={18} /> Sign Out
        </Button>
      </motion.div>
    </div>
  );
}
