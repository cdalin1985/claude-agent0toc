import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { failureMessage } from '../../lib/humanError';
import { useAuthStore } from '../../stores/authStore';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import type { Profile } from '../../types/database';
import {
  GUEST_PRIVACY_NOTICE,
  validateGuestUsername,
  isDuplicateUsernameError,
} from '../../lib/guestUsername';

interface GuestSettingsViewProps {
  profile: Profile;
  signingOut: boolean;
  onSignOut: () => void;
}

export function GuestSettingsView({
  profile,
  signingOut,
  onSignOut,
}: GuestSettingsViewProps) {
  const navigate = useNavigate();
  const { setProfile, setPlayer } = useAuthStore();

  const [guestUsernameDraft, setGuestUsernameDraft] = useState<string | null>(null);
  const guestUsername = guestUsernameDraft ?? profile.username ?? '';
  const [guestUsernameSaving, setGuestUsernameSaving] = useState(false);
  const [guestUsernameError, setGuestUsernameError] = useState('');
  const [guestUsernameSaved, setGuestUsernameSaved] = useState(false);

  const [guestClaimPlayerId, setGuestClaimPlayerId] = useState('');
  const [guestClaiming, setGuestClaiming] = useState(false);
  const [guestClaimError, setGuestClaimError] = useState('');

  const { data: unclaimedForGuest = [] } = useQuery<{ id: string; full_name: string }[]>({
    queryKey: ['guest-upgrade-unclaimed'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('players_public')
        .select('id, full_name')
        .is('profile_id', null)
        .eq('is_active', true)
        .order('full_name');
      if (error) throw error;
      return (data ?? []) as { id: string; full_name: string }[];
    },
  });

  const handleSaveGuestUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validateGuestUsername(guestUsername);
    if (problem) {
      setGuestUsernameError(problem);
      return;
    }
    const trimmed = guestUsername.trim();
    setGuestUsernameSaving(true);
    setGuestUsernameError('');
    setGuestUsernameSaved(false);
    const { data, error } = await supabase
      .from('profiles')
      .update({ username: trimmed, display_name: trimmed })
      .eq('id', profile.id)
      .select('*')
      .maybeSingle();
    setGuestUsernameSaving(false);
    if (error) {
      setGuestUsernameError(
        isDuplicateUsernameError(error)
          ? 'That username is already taken. Try another one.'
          : failureMessage("Couldn't save your guest username", error.message),
      );
      return;
    }
    if (data) {
      setProfile(data);
      setGuestUsernameDraft(null);
    }
    setGuestUsernameSaved(true);
    setTimeout(() => setGuestUsernameSaved(false), 2500);
  };

  const handleGuestUpgrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestClaimPlayerId) return;
    setGuestClaiming(true);
    setGuestClaimError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setGuestClaimError('Your sign-in expired. Please sign in again.');
        return;
      }

      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/claim-player`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ player_id: guestClaimPlayerId }),
      });
      const json = await res.json().catch(() => ({})) as { success?: boolean; error?: string };
      if (!res.ok || json.error) {
        setGuestClaimError(json.error ?? 'Could not upgrade your account. Please try again.');
        return;
      }

      const [profileRes, playerRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', profile.id).maybeSingle(),
        supabase.from('players_public').select('*').eq('id', guestClaimPlayerId).maybeSingle(),
      ]);
      if (profileRes.data) setProfile(profileRes.data);
      if (playerRes.data) setPlayer(playerRes.data);
      navigate('/', { replace: true });
    } catch {
      setGuestClaimError('Connection problem — please try again.');
    } finally {
      setGuestClaiming(false);
    }
  };

  return (
    <div className="min-h-screen px-4 pt-8 pb-4 space-y-4">
      <h1 className="font-[Bebas_Neue] text-5xl tracking-wide text-[#E8E2D6] mb-2">Settings</h1>

      <GlassCard className="p-5 space-y-4">
        <div>
          <h2 className="font-[Bebas_Neue] text-2xl tracking-wide text-[#E8E2D6]">Guest Account</h2>
          <p className="text-[#9CA3AF] text-sm font-[Barlow] mt-1">{profile.email}</p>
        </div>

        <div
          role="note"
          className="p-3 rounded-lg bg-[#1A1A1A] border border-white/10 text-xs font-[Barlow] text-[#D4D4D8] leading-relaxed"
        >
          {GUEST_PRIVACY_NOTICE}
        </div>

        <form onSubmit={handleSaveGuestUsername} className="space-y-3">
          <div>
            <label
              htmlFor="settings-guest-username"
              className="block text-[#9CA3AF] text-xs font-[Barlow] uppercase tracking-wider mb-1.5"
            >
              Public Guest Username
            </label>
            <input
              id="settings-guest-username"
              type="text"
              maxLength={24}
              value={guestUsername}
              onChange={(e) => {
                setGuestUsernameDraft(e.target.value);
                setGuestUsernameError('');
                setGuestUsernameSaved(false);
              }}
              placeholder="e.g. RailBird406"
              className="w-full px-3 py-2.5 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828]"
            />
          </div>

          {guestUsernameError && (
            <p role="alert" className="text-[#EF4444] text-xs font-[Barlow]">
              {guestUsernameError}
            </p>
          )}
          {guestUsernameSaved && (
            <p className="text-[#22C55E] text-xs font-[Barlow]">
              Guest username saved.
            </p>
          )}

          <Button
            type="submit"
            variant="primary"
            fullWidth
            loading={guestUsernameSaving}
            disabled={!guestUsername.trim()}
          >
            Save Username
          </Button>
        </form>
      </GlassCard>

      <GlassCard className="p-5 space-y-3">
        <div>
          <h2 className="font-[Bebas_Neue] text-2xl tracking-wide text-[#E8E2D6]">
            Upgrade to League Member
          </h2>
          <p className="text-[#9CA3AF] text-xs font-[Barlow] mt-1 leading-relaxed">
            Joined the league? Select your name below. If an admin has pinned{' '}
            <span className="text-[#E8E2D6]">{profile.email}</span> to your roster spot,
            your Guest account will automatically upgrade to a full League Member.
          </p>
        </div>
        <form onSubmit={handleGuestUpgrade} className="space-y-3">
          <div>
            <label
              htmlFor="settings-guest-claim-player"
              className="block text-[#9CA3AF] text-xs font-[Barlow] uppercase tracking-wider mb-1.5"
            >
              Your Roster Name
            </label>
            <select
              id="settings-guest-claim-player"
              value={guestClaimPlayerId}
              onChange={(e) => {
                setGuestClaimPlayerId(e.target.value);
                setGuestClaimError('');
              }}
              className="w-full px-3 py-2.5 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828]"
            >
              <option value="">Select your name on the roster…</option>
              {unclaimedForGuest.map((up) => (
                <option key={up.id} value={up.id}>
                  {up.full_name}
                </option>
              ))}
            </select>
          </div>
          {guestClaimError && (
            <p role="alert" className="text-[#EF4444] text-xs font-[Barlow]">
              {guestClaimError}
            </p>
          )}
          <Button
            type="submit"
            variant="secondary"
            fullWidth
            loading={guestClaiming}
            disabled={!guestClaimPlayerId}
          >
            Claim &amp; Upgrade to Member
          </Button>
        </form>
      </GlassCard>

      <Button
        variant="ghost"
        fullWidth
        loading={signingOut}
        onClick={onSignOut}
      >
        <LogOut size={16} /> Sign Out
      </Button>
    </div>
  );
}
