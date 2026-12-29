import { motion } from 'framer-motion';
import { Trophy, User } from 'lucide-react';
import { GlassCard } from '../GlassCard';
import { ToggleRow } from './ToggleRow';
import type { PlayerPreferences } from '../../types/database';
import type { BooleanPreferenceKey } from './NotificationsPushCard';

interface PrivacyDisplayCardProps {
  prefs: PlayerPreferences;
  setPreference: (key: BooleanPreferenceKey, value: boolean) => void;
}

export function PrivacyDisplayCard({
  prefs,
  setPreference,
}: PrivacyDisplayCardProps) {
  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}>
      <GlassCard className="p-5">
        <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-1">What Others See</h2>
        <p className="text-[#9CA3AF] text-xs font-[Barlow] mb-3">
          Your name, rank and match history stay on the list either way — that&apos;s the league record.
        </p>
        <ToggleRow
          icon={<Trophy size={18} />}
          title="Detailed Stats"
          description="Your by-discipline and by-venue breakdowns"
          checked={prefs.show_stats_publicly}
          onChange={(v) => setPreference('show_stats_publicly', v)}
        />
        <ToggleRow
          icon={<User size={18} />}
          title="Profile Details"
          description="Nickname, tagline, bio, cue and home venue"
          checked={prefs.show_profile_details}
          onChange={(v) => setPreference('show_profile_details', v)}
        />
      </GlassCard>
    </motion.div>
  );
}
