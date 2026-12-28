import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  ChevronLeft, AlertTriangle, Users, DollarSign, Settings, FileText,
  Trophy, Swords, Crown, List,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { lazyWithRetry } from '../lib/lazyWithRetry';
import { Badge } from '../components/Badge';

type TabKey = 'disputes' | 'challenges' | 'matches' | 'rankings' | 'players' | 'treasury' | 'rank1' | 'settings' | 'audit';

const DisputesTab     = lazyWithRetry(() => import('../components/admin/DisputesTab'));
const ChallengesTab   = lazyWithRetry(() => import('../components/admin/ChallengesTab'));
const MatchesAdminTab = lazyWithRetry(() => import('../components/admin/MatchesAdminTab'));
const RankingsTab     = lazyWithRetry(() => import('../components/admin/RankingsTab'));
const PlayersTab      = lazyWithRetry(() => import('../components/admin/PlayersTab'));
const TreasuryTab     = lazyWithRetry(() => import('../components/admin/TreasuryTab'));
const Rank1Tab        = lazyWithRetry(() => import('../components/admin/Rank1Tab'));
const SettingsTab     = lazyWithRetry(() => import('../components/admin/SettingsTab'));
const AuditTab        = lazyWithRetry(() => import('../components/admin/AuditTab'));

const TabFallback: React.FC = () => (
  <div className="space-y-3" aria-busy="true" aria-live="polite">
    <span className="sr-only">Loading admin section…</span>
    <div className="skeleton h-12 rounded-xl" />
    <div className="skeleton h-28 rounded-xl" />
    <div className="skeleton h-28 rounded-xl" />
  </div>
);

export default function AdminPage() {
  const { profile } = useAuthStore();
  const navigate    = useNavigate();
  const qc          = useQueryClient();
  const [tab, setTab] = useState<TabKey>('disputes');

  if (!profile) return null;
  if (!['admin', 'super_admin'].includes(profile.role)) {
    return <Navigate to="/" replace />;
  }

  const isSuperAdmin = profile.role === 'super_admin';

  return (
    <div className="min-h-screen px-4 pt-4 pb-8">
      <button onClick={() => navigate('/')} className="flex items-center gap-1 text-[#9CA3AF] p-2 -ml-2 mb-4">
        <ChevronLeft size={18} /> Back
      </button>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-2xl">🛡️</span>
        <h1 className="font-[Bebas_Neue] text-5xl text-[#E8E2D6]">Admin</h1>
        <Badge variant="info">{profile.role}</Badge>
      </div>
      <p className="text-[#9CA3AF] text-sm font-[Barlow] mb-6">League management — handle with care.</p>

      {/* Tabs — horizontal scroll */}
      <div className="flex overflow-x-auto gap-1 mb-5 bg-[#1A1A1A] rounded-xl p-1" style={{ scrollbarWidth: 'none' }}>
        {(([
          { key: 'disputes',   Icon: AlertTriangle, label: 'Disputes'   },
          { key: 'challenges', Icon: Swords,        label: 'Challenges' },
          { key: 'matches',    Icon: Trophy,        label: 'Matches'    },
          { key: 'rankings',   Icon: List,          label: 'Rankings'   },
          { key: 'players',    Icon: Users,         label: 'Players'    },
          { key: 'treasury',   Icon: DollarSign,    label: 'Treasury'   },
          { key: 'rank1',      Icon: Crown,         label: 'Rank #1'    },
          { key: 'settings',   Icon: Settings,      label: 'Settings'   },
          { key: 'audit',      Icon: FileText,      label: 'Audit'      },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ]) as { key: TabKey; Icon: React.FC<any>; label: string }[]).map(({ key, Icon, label }) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`flex flex-col items-center py-2 px-3 rounded-lg text-xs font-[Barlow] transition-all whitespace-nowrap shrink-0 ${tab === key ? 'bg-[#C62828] text-white' : 'text-[#9CA3AF]'}`}
          >
            <Icon size={16} className="mb-0.5" />
            {label}
          </button>
        ))}
      </div>

      <React.Suspense fallback={<TabFallback />}>
        {tab === 'disputes'   && <DisputesTab qc={qc} />}
        {tab === 'challenges' && <ChallengesTab qc={qc} />}
        {tab === 'matches'    && <MatchesAdminTab qc={qc} />}
        {tab === 'rankings'   && <RankingsTab qc={qc} />}
        {tab === 'players'    && <PlayersTab qc={qc} />}
        {tab === 'treasury'   && <TreasuryTab isSuperAdmin={isSuperAdmin} />}
        {tab === 'rank1'      && <Rank1Tab isSuperAdmin={isSuperAdmin} />}
        {tab === 'settings'   && <SettingsTab isSuperAdmin={isSuperAdmin} />}
        {tab === 'audit'      && <AuditTab />}
      </React.Suspense>
    </div>
  );
}
