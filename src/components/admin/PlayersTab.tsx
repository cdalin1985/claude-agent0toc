import { useMemo, useState } from 'react';
import { UserPlus, ArrowUpCircle } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { failureMessage } from '../../lib/humanError';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import { Badge } from '../Badge';
import { InlineQueryError } from '../InlineQueryError';
import type { Player } from '../../types/database';

interface GuestAccountRow {
  profile_id: string;
  username: string;
  email: string;
  updated_at: string;
}

// ─── Players ─────────────────────────────────────────────────────────────────

export default function PlayersTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
  const { data: players = [] } = useQuery<Player[]>({
    queryKey: ['admin-players'],
    queryFn: async () => {
      const { data, error } = await supabase.from('players_public').select('*').order('full_name');
      if (error) throw error;
      return data ?? [];
    },
  });

  // The sign-in address an admin expects for each player. Lives in its own
  // admin-only table rather than on players, because ClaimPage reads players
  // with select('*') and this must never reach a member's browser.
  const {
    data: rosterEmails = [],
    isError: rosterError,
    refetch: refetchRoster,
  } = useQuery<{ player_id: string; email: string }[]>({
    queryKey: ['admin-roster-emails'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('player_roster_emails')
        .select('player_id, email');
      if (error) throw error;
      return data ?? [];
    },
  });
  const rosterByPlayer = useMemo(
    () => new Map(rosterEmails.map((r) => [r.player_id, r.email])),
    [rosterEmails],
  );
  const rosterPlayerByEmail = useMemo(
    () => new Map(rosterEmails.map((r) => [r.email.trim().toLowerCase(), r.player_id])),
    [rosterEmails],
  );

  const {
    data: guests = [],
    isError: guestsError,
    refetch: refetchGuests,
  } = useQuery<GuestAccountRow[]>({
    queryKey: ['admin-guests'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('guest_profiles')
        .select('profile_id, username, email, updated_at')
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as GuestAccountRow[];
    },
  });

  const unclaimedActivePlayers = useMemo(
    () => players.filter((p) => !p.profile_id && p.is_active),
    [players],
  );

  // Metrics lookup for Fargo ratings
  const playerIds = useMemo(() => players.map((p) => p.id), [players]);
  const { data: metrics = [] } = useQuery<{ player_id: string; fargo_rating: number | null }[]>({
    queryKey: ['admin-player-metrics', playerIds],
    enabled: playerIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('player_reference_metrics')
        .select('player_id, fargo_rating')
        .in('player_id', playerIds);
      if (error) throw error;
      return data ?? [];
    },
  });
  const fargoByPlayer = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const m of metrics) map.set(m.player_id, m.fargo_rating);
    return map;
  }, [metrics]);

  // "All inactive players will be evaluated every 30 days if a player does not
  // engage at 90 days they will be removed at the admins discretion."
  //
  // The discretion already existed — an admin can deactivate or remove anyone.
  // The evaluation did not: nothing said who had crossed 30, 60 or 90 days, so
  // it depended on an admin remembering. Two inactive members is easy to hold in
  // your head; it is the rule most likely to quietly stop happening as the list
  // grows, which is exactly when it starts to matter.
  // Taken once when the page opens, so the day counts stay stable across
  // re-renders; reopening the page refreshes them.
  const [now] = useState(() => Date.now());
  const inactiveReview = useMemo(() => {
    return players
      .filter((p) => !p.is_active)
      .map((p) => {
        const since = p.inactivated_at ? new Date(p.inactivated_at).getTime() : null;
        const days = since === null ? null : Math.floor((now - since) / 86_400_000);
        return { player: p, days };
      })
      // Longest-inactive first: the ones nearest removal are the ones to look at.
      .sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
  }, [players, now]);

  const [emailEditingId, setEmailEditingId] = useState<string | null>(null);
  const [emailDraft, setEmailDraft]         = useState('');
  const [emailError, setEmailError]         = useState('');
  const [emailSaving, setEmailSaving]       = useState(false);

  const saveRosterEmail = async (p: Player) => {
    const email = emailDraft.trim().toLowerCase();
    // The column is CHECK-constrained to lowercase and a plausible shape, so a
    // bad address comes back as a constraint violation nobody can read. Catch
    // the obvious case here and let the constraint be the backstop.
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) {
      setEmailError("That does not look like an email address.");
      return;
    }
    setEmailSaving(true);
    setEmailError('');
    const { error } = await supabase
      .from('player_roster_emails')
      .upsert({ player_id: p.id, email }, { onConflict: 'player_id' });
    setEmailSaving(false);
    if (error) {
      // 23505 is the unique index: one address, one member.
      setEmailError(error.code === '23505'
        ? 'Another player already has that email on file.'
        : failureMessage('Could not save that email', error.message));
      return;
    }
    setEmailEditingId(null);
    setEmailDraft('');
    qc.invalidateQueries({ queryKey: ['admin-roster-emails'] });
  };

  const [releasingId, setReleasingId]           = useState<string | null>(null);
  const [releaseError, setReleaseError]         = useState('');
  const [confirmReleaseId, setConfirmReleaseId] = useState<string | null>(null);

  // The other half of an open claim. claim-player lets any signed-in account
  // take a name nobody has pinned to an address, so the reversal has to be one
  // tap, and it has to live here next to the claim it undoes -- an admin who
  // has just been notified about a wrong claim is already looking at this list.
  const releaseClaim = async (p: Player) => {
    setReleasingId(p.id);
    setReleaseError('');
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      setReleaseError('Session expired — please log in again.');
      setReleasingId(null);
      return;
    }

    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/release-claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ player_id: p.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.error) {
        setReleaseError(json.error ?? 'Could not release that claim.');
        return;
      }
      setConfirmReleaseId(null);
      qc.invalidateQueries({ queryKey: ['admin-players'] });
      qc.invalidateQueries({ queryKey: ['audit-events'] });
    } catch {
      setReleaseError('Network error — please try again.');
    } finally {
      setReleasingId(null);
    }
  };

  const reviewBand = (days: number | null) => {
    if (days === null) return { label: 'No date recorded', variant: 'default' as const };
    if (days >= 90) return { label: `${days}d · review for removal`, variant: 'loss' as const };
    if (days >= 60) return { label: `${days}d · 60-day review`, variant: 'pending' as const };
    if (days >= 30) return { label: `${days}d · 30-day review`, variant: 'pending' as const };
    return { label: `${days}d inactive`, variant: 'default' as const };
  };

  // Filters: All / Claimed / Unclaimed
  const [filter, setFilter] = useState<'all' | 'claimed' | 'unclaimed'>('all');
  const filteredPlayers = useMemo(() => {
    if (filter === 'claimed') return players.filter((p) => p.profile_id);
    if (filter === 'unclaimed') return players.filter((p) => !p.profile_id);
    return players;
  }, [players, filter]);

  const [adding, setAdding]         = useState(false);
  const [newName, setNewName]       = useState('');
  const [newFargo, setNewFargo]     = useState('');
  const [newEmail, setNewEmail]     = useState('');
  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError]     = useState('');
  const [addBanner, setAddBanner]   = useState('');
  const [activeToggling, setActiveToggling] = useState<string | null>(null);
  const [activeError, setActiveError] = useState('');
  const [invitingId, setInvitingId]   = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [inviteBanner, setInviteBanner] = useState('');

  const toggleActive = async (p: Player) => {
    setActiveToggling(p.id);
    setActiveError('');
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      setActiveError('Session expired — please log in again.');
      setActiveToggling(null);
      return;
    }

    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/set-player-active`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ player_id: p.id, is_active: !p.is_active }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.error) {
        setActiveError(json.error ?? 'Could not update player status.');
        return;
      }
      qc.invalidateQueries({ queryKey: ['admin-players'] });
      qc.invalidateQueries({ queryKey: ['audit-events'] });
    } catch {
      setActiveError('Network error — please try again.');
    } finally {
      setActiveToggling(null);
    }
  };

  const handleAddPlayer = async () => {
    if (!newName.trim()) return;
    setAddLoading(true);
    setAddError('');
    setAddBanner('');
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setAddError('Session expired — please log in again.'); setAddLoading(false); return; }

    const payload: { full_name: string; fargo_rating?: number; email?: string } = { full_name: newName.trim() };
    const trimmedFargo = newFargo.trim();
    if (trimmedFargo !== '') {
      if (!/^\d+$/.test(trimmedFargo)) {
        setAddError('Fargo rating must be a non-negative whole number.');
        setAddLoading(false);
        return;
      }
      const numeric = Number(trimmedFargo);
      if (!Number.isSafeInteger(numeric) || numeric < 0) {
        setAddError('Fargo rating must be a non-negative whole number.');
        setAddLoading(false);
        return;
      }
      payload.fargo_rating = numeric;
    }
    const trimmedEmail = newEmail.trim();
    if (trimmedEmail !== '') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setAddError('Email must be a valid address.');
        setAddLoading(false);
        return;
      }
      payload.email = trimmedEmail;
    }

    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/add-player`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({})) as { error?: string; message?: string; ranking_position?: number };
      if (!res.ok || json.error) { setAddError(json.error ?? 'Could not add player.'); return; }
      setAddBanner(json.message ?? `Added ${newName.trim()} at #${json.ranking_position}.`);
      setNewName('');
      setNewFargo('');
      setNewEmail('');
      setAdding(false);
      qc.invalidateQueries({ queryKey: ['admin-players'] });
      qc.invalidateQueries({ queryKey: ['admin-player-metrics'] });
      qc.invalidateQueries({ queryKey: ['rankings'] });
      qc.invalidateQueries({ queryKey: ['audit-events'] });
      qc.invalidateQueries({ queryKey: ['activity-feed-full'] });
    } catch {
      setAddError('Connection problem — player was not added. Try again.');
    } finally {
      setAddLoading(false);
    }
  };

  const handleInvite = async (player: Player) => {
    const trimmedEmail = inviteEmail.trim();
    if (!trimmedEmail) { setInviteError('Email is required.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setInviteError('Email must be a valid address.');
      return;
    }
    setInviteLoading(true);
    setInviteError('');
    setInviteBanner('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setInviteError('Session expired — please log in again.'); return; }

      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/add-player`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ player_id: player.id, email: trimmedEmail }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string; message?: string };
      if (!res.ok || json.error) {
        setInviteError(json.error ?? 'Could not send invite.');
        return;
      }
      setInviteBanner(json.message ?? `Invite sent to ${trimmedEmail}.`);
      setInvitingId(null);
      setInviteEmail('');
      qc.invalidateQueries({ queryKey: ['admin-players'] });
      qc.invalidateQueries({ queryKey: ['audit-events'] });
      qc.invalidateQueries({ queryKey: ['activity-feed-full'] });
    } catch {
      setInviteError('Connection problem — invite was not sent. Try again.');
    } finally {
      setInviteLoading(false);
    }
  };


  const [promotingGuestId, setPromotingGuestId] = useState<string | null>(null);
  const [guestLinkMap, setGuestLinkMap] = useState<Record<string, string>>({});
  const [promoteError, setPromoteError] = useState('');
  const [promoteBanner, setPromoteBanner] = useState('');

  const handlePromoteGuest = async (guest: GuestAccountRow) => {
    setPromotingGuestId(guest.profile_id);
    setPromoteError('');
    setPromoteBanner('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setPromoteError('Session expired — please log in again.');
        return;
      }

      const defaultLinked = rosterPlayerByEmail.get(guest.email.trim().toLowerCase()) ?? '';
      const selectedPlayerId =
        guestLinkMap[guest.profile_id] !== undefined
          ? guestLinkMap[guest.profile_id]
          : defaultLinked;

      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/promote-guest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          guest_profile_id: guest.profile_id,
          player_id: selectedPlayerId || null,
        }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string; message?: string };
      if (!res.ok || json.error) {
        setPromoteError(json.error ?? 'Could not promote that guest account.');
        return;
      }
      setPromoteBanner(json.message ?? `Promoted @${guest.username} to League Member.`);
      qc.invalidateQueries({ queryKey: ['admin-guests'] });
      qc.invalidateQueries({ queryKey: ['admin-players'] });
      qc.invalidateQueries({ queryKey: ['admin-roster-emails'] });
      qc.invalidateQueries({ queryKey: ['rankings'] });
      qc.invalidateQueries({ queryKey: ['audit-events'] });
      qc.invalidateQueries({ queryKey: ['activity-feed-full'] });
    } catch {
      setPromoteError('Connection problem — guest account was not promoted. Try again.');
    } finally {
      setPromotingGuestId(null);
    }
  };


  return (
    <div className="space-y-3">
      {adding ? (
        <GlassCard className="p-4">
          <h2 className="font-[Bebas_Neue] text-lg text-[#E8E2D6] mb-3">Add New Player</h2>
          <input aria-label="Full name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Full name" autoFocus
            onKeyDown={(e) => e.key === 'Enter' && handleAddPlayer()}
            className="w-full px-3 py-2.5 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828] mb-2" />
          <input aria-label="Fargo rating (optional)" type="number" min={0} step={1} inputMode="numeric" value={newFargo} onChange={(e) => setNewFargo(e.target.value)} placeholder="Fargo rating (optional)"
            onKeyDown={(e) => e.key === 'Enter' && handleAddPlayer()}
            className="w-full px-3 py-2.5 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828] mb-2" />
          <input aria-label="Email (optional — sends invite)" type="email" inputMode="email" autoComplete="off" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="Email (optional — sends invite)"
            onKeyDown={(e) => e.key === 'Enter' && handleAddPlayer()}
            className="w-full px-3 py-2.5 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828] mb-1" />
          <p className="text-[#9CA3AF] text-xs font-[Barlow] mb-3">
            Leave blank to add as unclaimed. With email, an invite is sent immediately.
          </p>
          {addError && <p className="text-[#EF4444] text-xs font-[Barlow] mb-2">{addError}</p>}
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => { setAdding(false); setNewName(''); setNewFargo(''); setNewEmail(''); setAddError(''); }}>Cancel</Button>
            <Button variant="primary" size="sm" loading={addLoading} disabled={!newName.trim()} onClick={handleAddPlayer}>
              {newEmail.trim() !== '' ? 'Add & Invite' : 'Add Player'}
            </Button>
          </div>
        </GlassCard>
      ) : (
        <Button variant="secondary" fullWidth onClick={() => setAdding(true)}>
          <UserPlus size={16} /> Add New Player
        </Button>
      )}

      {addBanner && <p className="text-[#22C55E] text-xs font-[Barlow]">{addBanner}</p>}
      {inviteBanner && <p className="text-[#22C55E] text-xs font-[Barlow]">{inviteBanner}</p>}
      {promoteBanner && <p className="text-[#22C55E] text-xs font-[Barlow]">{promoteBanner}</p>}
      {activeError && <p className="text-[#EF4444] text-xs font-[Barlow]">{activeError}</p>}
      {promoteError && <p className="text-[#EF4444] text-xs font-[Barlow]">{promoteError}</p>}

      {(guests.length > 0 || guestsError) && (
        <GlassCard className="p-4">
          <div className="flex items-center justify-between gap-2 mb-1">
            <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6]">Guest Accounts</h2>
            {guests.length > 0 && (
              <Badge variant="default" className="text-[10px]">
                {guests.length} {guests.length === 1 ? 'guest' : 'guests'}
              </Badge>
            )}
          </div>
          <p className="text-[#9CA3AF] text-xs font-[Barlow] mb-3">
            Promote a read-only Guest to League Member, optionally linking them directly to an unclaimed roster spot.
          </p>
          {guestsError ? (
            <InlineQueryError
              message="Couldn't load guest accounts."
              onRetry={() => refetchGuests()}
            />
          ) : (
            <div className="space-y-3">
              {guests.map((g) => {
                const defaultLinked = rosterPlayerByEmail.get(g.email.trim().toLowerCase()) ?? '';
                const selectedPlayerId =
                  guestLinkMap[g.profile_id] !== undefined
                    ? guestLinkMap[g.profile_id]
                    : defaultLinked;
                const isPromoting = promotingGuestId === g.profile_id;
                return (
                  <div
                    key={g.profile_id}
                    className="p-3 rounded-xl bg-[#252525]/60 border border-white/10 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-[Barlow] font-semibold text-sm text-[#E8E2D6] truncate">
                          @{g.username}
                        </div>
                        <div className="font-[Barlow] text-xs text-[#9CA3AF] truncate">
                          {g.email}
                        </div>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={isPromoting}
                        onClick={() => handlePromoteGuest(g)}
                      >
                        <ArrowUpCircle size={14} aria-hidden="true" />
                        Promote to Member
                      </Button>
                    </div>
                    <select
                      aria-label={`Roster profile to link for @${g.username}`}
                      value={selectedPlayerId}
                      onChange={(e) =>
                        setGuestLinkMap((prev) => ({ ...prev, [g.profile_id]: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-[#1A1A1A] border border-[#333] text-[#E8E2D6] font-[Barlow] text-xs focus:outline-none focus:border-[#C62828]"
                    >
                      <option value="">Promote only (let them claim later)</option>
                      {unclaimedActivePlayers.map((up) => (
                        <option key={up.id} value={up.id}>
                          Link to {up.full_name}
                          {defaultLinked === up.id ? ' (email matches roster)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      )}

      {inactiveReview.length > 0 && (
        <GlassCard className="p-4">
          <div className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-1">Inactive Review</div>
          <p className="text-[#9CA3AF] text-xs font-[Barlow] mb-3">
            Reviewed every 30 days. Past 90 days a player may be removed at your discretion.
            Everyone here keeps their spot on the list and drops 2 places per 30 days.
          </p>
          <div className="space-y-2">
            {inactiveReview.map(({ player: p, days }) => {
              const band = reviewBand(days);
              return (
                <div key={p.id} className="flex items-center gap-2 justify-between">
                  <span className="font-[Barlow] text-sm text-[#E8E2D6] truncate">{p.full_name}</span>
                  <Badge variant={band.variant} className="shrink-0 text-[10px]">{band.label}</Badge>
                </div>
              );
            })}
          </div>
        </GlassCard>
      )}

      {/* Filter buttons */}
      <div className="flex gap-2">
        {(['all', 'claimed', 'unclaimed'] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`flex-1 py-2 rounded-lg text-xs font-[Barlow] font-medium transition-all ${filter === f ? 'bg-[#C62828] text-white' : 'bg-[#252525] text-[#9CA3AF] border border-[#333]'}`}>
            {f === 'all' ? 'All' : f === 'claimed' ? 'Claimed' : 'Unclaimed'}
          </button>
        ))}
      </div>

      <p className="text-[#9CA3AF] text-xs font-[Barlow]">{filteredPlayers.length} {filter === 'all' ? 'total' : filter} players</p>
      {/* Without this, a failed roster read renders as "no sign-up email"
          against every player -- a confident false statement that would have
          an admin re-entering addresses they had already saved. Same defect
          the Home screen had; not repeating it here. */}
      {rosterError && (
        <InlineQueryError
          message="Couldn't load the sign-up emails, so the roster status below may be wrong."
          onRetry={() => refetchRoster()}
        />
      )}
      {filteredPlayers.map((p) => {
        const fr = fargoByPlayer.get(p.id);
        const isInviting = invitingId === p.id;
        return (
          <GlassCard key={p.id} className="p-3">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className={`font-[Barlow] font-semibold text-sm truncate ${p.is_active ? 'text-[#E8E2D6]' : 'text-[#9CA3AF] line-through'}`}>
                  {p.full_name}
                  {typeof fr === 'number' && (
                    <span className="ml-2 text-[#9CA3AF] font-normal">FR {fr}</span>
                  )}
                </div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow]">
                  {p.profile_id ? 'Claimed' : 'Unclaimed'}
                  {/* Which of the two claim rules this name is under, because
                      they are not the same risk. Pinned to an address means
                      only that address can take it. Open means any signed-in
                      account can, and an admin hears about it from the alert
                      afterwards rather than from the gate beforehand. */}
                  {!p.profile_id && (
                    rosterByPlayer.has(p.id)
                      ? <span className="ml-2 text-[#22C55E]">· locked to {rosterByPlayer.get(p.id)}</span>
                      : <span className="ml-2 text-[#F59E0B]">· open to anyone signed in</span>
                  )}
                </div>
              </div>
              {!p.profile_id && !isInviting && emailEditingId !== p.id && (
                <button
                  onClick={() => {
                    setEmailEditingId(p.id);
                    setEmailDraft(rosterByPlayer.get(p.id) ?? '');
                    setEmailError('');
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-[Barlow] font-medium transition-colors bg-[#C9A227]/20 text-[#C9A227] border border-[#C9A227]/30">
                  {rosterByPlayer.has(p.id) ? 'Change email' : 'Set email'}
                </button>
              )}
              {!p.profile_id && !isInviting && emailEditingId !== p.id && (
                <button
                  onClick={() => { setInvitingId(p.id); setInviteEmail(''); setInviteError(''); setInviteBanner(''); }}
                  className="px-3 py-1.5 rounded-lg text-xs font-[Barlow] font-medium transition-colors bg-[#3B82F6]/20 text-[#3B82F6] border border-[#3B82F6]/30">
                  Invite
                </button>
              )}
              {p.profile_id && confirmReleaseId !== p.id && (
                <button
                  onClick={() => { setConfirmReleaseId(p.id); setReleaseError(''); }}
                  className="px-3 py-1.5 rounded-lg text-xs font-[Barlow] font-medium transition-colors bg-[#F59E0B]/20 text-[#F59E0B] border border-[#F59E0B]/30">
                  Release claim
                </button>
              )}
              <button onClick={() => toggleActive(p)} disabled={activeToggling === p.id}
                className={`px-3 py-1.5 rounded-lg text-xs font-[Barlow] font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${p.is_active ? 'bg-[#EF4444]/20 text-[#EF4444] border border-[#EF4444]/30' : 'bg-[#22C55E]/20 text-[#22C55E] border border-[#22C55E]/30'}`}>
                {activeToggling === p.id ? 'Saving…' : p.is_active ? 'Deactivate' : 'Activate'}
              </button>
            </div>
            {emailEditingId === p.id && (
              <div className="mt-3 space-y-2">
                <p className="text-[#9CA3AF] text-xs font-[Barlow]">
                  The address {p.full_name} signs in with. Set one and only that address can
                  claim this profile. Leave it blank and anyone signed in can — you get an
                  alert and can release it.
                </p>
                <input aria-label={`Roster sign-up email for ${p.full_name}`}
                  type="email"
                  inputMode="email"
                  autoFocus
                  value={emailDraft}
                  onChange={(e) => { setEmailDraft(e.target.value); setEmailError(''); }}
                  onKeyDown={(e) => e.key === 'Enter' && saveRosterEmail(p)}
                  placeholder={`Sign-up email for ${p.full_name}`}
                  className="w-full px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828]"
                />
                {emailError && <p className="text-[#EF4444] text-xs font-[Barlow]">{emailError}</p>}
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => { setEmailEditingId(null); setEmailDraft(''); setEmailError(''); }}>Cancel</Button>
                  <Button variant="primary" size="sm" loading={emailSaving} disabled={!emailDraft.trim()} onClick={() => saveRosterEmail(p)}>Save email</Button>
                </div>
              </div>
            )}
            {confirmReleaseId === p.id && (
              <div className="mt-3 space-y-2">
                <p className="text-[#9CA3AF] text-xs font-[Barlow]">
                  Unlink the account that claimed {p.full_name}. The name goes back on the
                  unclaimed list and their list position and history stay exactly as they are.
                  Set a sign-up email first if only one address should be able to take it next time.
                </p>
                {releaseError && <p className="text-[#EF4444] text-xs font-[Barlow]">{releaseError}</p>}
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => { setConfirmReleaseId(null); setReleaseError(''); }}>Cancel</Button>
                  <Button variant="primary" size="sm" loading={releasingId === p.id} onClick={() => releaseClaim(p)}>Release claim</Button>
                </div>
              </div>
            )}
            {isInviting && (
              <div className="mt-3 space-y-2">
                <input aria-label="Email address for the invitation"
                  type="email"
                  inputMode="email"
                  autoFocus
                  value={inviteEmail}
                  onChange={(e) => { setInviteEmail(e.target.value); setInviteError(''); }}
                  onKeyDown={(e) => e.key === 'Enter' && handleInvite(p)}
                  placeholder={`Email for ${p.full_name}`}
                  className="w-full px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828]"
                />
                {inviteError && <p className="text-[#EF4444] text-xs font-[Barlow]">{inviteError}</p>}
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => { setInvitingId(null); setInviteEmail(''); setInviteError(''); }}>Cancel</Button>
                  <Button variant="primary" size="sm" loading={inviteLoading} disabled={!inviteEmail.trim()} onClick={() => handleInvite(p)}>Send Invite</Button>
                </div>
              </div>
            )}
          </GlassCard>
        );
      })}
    </div>
  );
}
