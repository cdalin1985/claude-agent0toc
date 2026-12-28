import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, X, CheckCircle } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuthStore } from '../stores/authStore';
import { PoolBall } from '../components/PoolBall';
import { Button } from '../components/Button';
import { GlassCard } from '../components/GlassCard';
import { QueryError } from '../components/QueryError';
import type { Player, Ranking, PlayerMetrics } from '../types/database';


interface UnclaimedPlayer {
  player: Player;
  ranking: Ranking;
  metrics: PlayerMetrics | null;
}

export default function ClaimPage() {
  const { setPlayer } = useAuthStore();
  const [search, setSearch]           = useState('');
  const [selected, setSelected]       = useState<UnclaimedPlayer | null>(null);
  const [claiming, setClaiming]       = useState(false);
  const [claimError, setClaimError]   = useState('');

  const { data: playersData, isLoading, isError, refetch, isRefetching } = useQuery({
    queryKey: ['unclaimed-players'],
    queryFn: async () => {
      const [playersRes, rankingsRes, metricsRes, claimedRes] = await Promise.all([
        supabase.from('players_public').select('*').is('profile_id', null).eq('is_active', true).order('full_name'),
        supabase.from('rankings').select('*'),
        supabase.from('player_reference_metrics').select('*'),
        // Names already spoken for. The list below shows only unclaimed
        // players, so without this a member whose name somebody else took sees
        // an empty result and is told to ask an admin to ADD them -- advice
        // that is wrong, and alarming, at the worst possible moment.
        supabase.from('players').select('full_name').not('profile_id', 'is', null).eq('is_active', true),
      ]);
      // Distinguish "couldn't load the roster" from "everyone is claimed".
      if (playersRes.error) throw playersRes.error;
      if (rankingsRes.error) throw rankingsRes.error;
      const rankings = (rankingsRes.data ?? []) as Ranking[];
      const metrics  = (metricsRes.data  ?? []) as PlayerMetrics[];
      const claimedNames = ((claimedRes.data ?? []) as { full_name: string }[]).map((r) => r.full_name);
      const unclaimed = ((playersRes.data ?? []) as Player[]).map((p) => ({
        player:  p,
        ranking: rankings.find((r) => r.player_id === p.id)!,
        metrics: metrics.find((m) => m.player_id === p.id) ?? null,
      })).filter((p) => p.ranking);
      return { unclaimed, claimedNames };
    },
  });

  const players = playersData?.unclaimed ?? [];
  const claimedNames = playersData?.claimedNames ?? [];
  const filtered = players.filter((p) =>
    p.player.full_name.toLowerCase().includes(search.toLowerCase())
  );
  // Only meaningful once something has been typed: with an empty box every
  // claimed name "matches" and the roster would look closed.
  const searchMatchesClaimedName =
    search.trim().length > 0 &&
    claimedNames.some((n) => n.toLowerCase().includes(search.trim().toLowerCase()));

  const handleClaim = async () => {
    if (!selected) return;
    setClaiming(true);
    setClaimError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setClaimError('Your sign-in expired. Please sign in again.'); return; }

      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/claim-player`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ player_id: selected.player.id }),
      });
      // A failing function can return a non-JSON body; don't let that throw.
      const json = await res.json().catch(() => ({})) as { success?: boolean; error?: string };
      if (!res.ok || json.error) {
        setClaimError(json.error ?? 'Could not claim that profile. Please try again.');
        return;
      }

      // The claim succeeded. If reading the player back fails we must not leave
      // the store empty — the route guard would bounce them straight back here
      // with no explanation, which reads as "my claim didn't work".
      const { data, error } = await supabase.from('players_public').select('*').eq('id', selected.player.id).maybeSingle();
      if (error || !data) {
        setClaimError(`You're claimed as ${selected.player.full_name}. Pull to refresh or reopen the app to continue.`);
        return;
      }
      setPlayer(data);
      try {
        localStorage.setItem('toc-new-user', '1');
      } catch {
        /* ignore private-mode storage failures */
      }
    } catch {
      setClaimError('Connection problem — your profile was not claimed. Please try again.');
    } finally {
      setClaiming(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
  };

  return (
    <div className="min-h-screen px-4 py-8">
      <div className="max-w-md mx-auto">
        <div className="flex justify-end mb-2">
          <button
            type="button"
            onClick={handleSignOut}
            className="text-xs font-[Barlow] font-medium text-[#9CA3AF] hover:text-[#E8E2D6] px-3 py-2 min-h-[44px] rounded-lg transition-colors"
          >
            Sign out / switch email
          </button>
        </div>

        {/* Header */}
        <div className="text-center mb-8">
          <h1
            className="font-[Bebas_Neue] text-5xl tracking-wide"
            style={{ textShadow: '0 0 30px rgba(198,40,40,0.3)' }}
          >
            Claim Your Spot
          </h1>
          <p className="text-[#9CA3AF] font-[Barlow] text-sm mt-2">
            Find your name in the league roster and claim your profile.
          </p>
          <p className="text-[#9CA3AF] font-[Barlow] text-xs mt-2 max-w-xs mx-auto">
            Names aren&rsquo;t held for anyone &mdash; whoever claims first gets it. If someone
            takes yours by mistake, a league admin can hand it back.
          </p>
        </div>

        {/* Search */}
        <div className="relative mb-4">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF]" />
          <input aria-label="Search your name…"
            type="text"
            placeholder="Search your name…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-11 py-3 rounded-xl bg-[#1A1A1A] border border-[#333] text-[#E8E2D6] font-[Barlow] focus:outline-none focus:border-[#C62828] transition-colors"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearch('')}
              className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <X size={16} className="text-[#9CA3AF]" />
            </button>
          )}
        </div>

        {/* Player list */}
        <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
          {isError && playersData === undefined
            ? <QueryError
                message="Couldn't load the league roster. Check your signal and try again."
                onRetry={() => refetch()}
                retrying={isRefetching}
              />
            : isLoading
            ? Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="glass-card p-4 flex items-center gap-3">
                  <div className="skeleton w-12 h-12 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <div className="skeleton h-4 w-36" />
                    <div className="skeleton h-3 w-20" />
                  </div>
                </div>
              ))
            : filtered.length === 0
            ? (
                <div className="text-center py-12 text-[#9CA3AF] font-[Barlow]">
                  {searchMatchesClaimedName
                    ? `“${search.trim()}” has already been claimed. If that is you, ask a league admin — they can release it back to you.`
                    : players.length === 0
                    ? 'All players have been claimed. Contact the league admin.'
                    : "No players match your search. Don't see your name? Ask a league admin to add you."}
                </div>
              )
            : filtered.map((p, i) => (
                <motion.div
                  key={p.player.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.03, duration: 0.2 }}
                >
                  <GlassCard
                    hover
                    onClick={() => setSelected(p)}
                    className="p-4 flex items-center gap-3"
                  >
                    <PoolBall position={p.ranking?.position ?? 99} size={44} />
                    <div className="flex-1 min-w-0">
                      <div className="font-[Barlow] font-semibold text-[#E8E2D6] truncate">
                        {p.player.full_name}
                      </div>
                      <div className="text-[#9CA3AF] text-xs font-[Azeret_Mono] mt-0.5">
                        #{p.ranking?.position}
                        {p.metrics?.fargo_rating ? ` · Fargo ${p.metrics.fargo_rating}` : ''}
                      </div>
                    </div>
                    <div className="text-[#EF4444] text-xs font-[Barlow] font-medium">Claim →</div>
                  </GlassCard>
                </motion.div>
              ))
          }
        </div>
      </div>

      {/* Confirmation modal */}
      <AnimatePresence>
        {selected && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center p-4"
            style={{ background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)' }}
            onClick={() => { if (!claiming) setSelected(null); }}
          >
            <motion.div
              initial={{ y: 100, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 100, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 400, damping: 35 }}
              className="glass-card p-8 w-full max-w-sm text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <PoolBall position={selected.ranking?.position ?? 1} size={64} className="mx-auto mb-4" />
              <h2 className="font-[Bebas_Neue] text-3xl text-[#E8E2D6] mb-1">
                Are you {selected.player.full_name}?
              </h2>
              <p className="text-[#9CA3AF] text-sm font-[Barlow] mb-6">
                This will link your account to this player profile.
                You can't undo this without contacting the admin.
              </p>
              {claimError && (
                <p className="text-[#EF4444] text-sm mb-4 font-[Barlow]">{claimError}</p>
              )}
              <div className="flex gap-3">
                <Button
                  variant="ghost"
                  fullWidth
                  onClick={() => setSelected(null)}
                  disabled={claiming}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  fullWidth
                  loading={claiming}
                  onClick={handleClaim}
                >
                  <CheckCircle size={16} /> Yes, that's me
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
