import React, { useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  ChevronLeft, AlertTriangle, Users, DollarSign, Settings, FileText,
  Trophy, UserPlus, Swords, ArrowUp, ArrowDown, Crown, List,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { failureMessage } from '../lib/humanError';
import { useLeagueSettings } from '../hooks/useLeagueSettings';
import { useAuthStore } from '../stores/authStore';
import { GlassCard } from '../components/GlassCard';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { QueryError } from '../components/QueryError';
import { InlineQueryError } from '../components/InlineQueryError';
import { formatDistanceToNow, formatDate, formatTimeUntil } from '../utils/time';
import type { Match, Player, AuditEvent, LeagueSettings, Challenge } from '../types/database';
import { fetchTreasurySnapshot, formatCents, ledgerSignFor } from '../lib/treasury';

type TabKey = 'disputes' | 'challenges' | 'matches' | 'rankings' | 'players' | 'treasury' | 'rank1' | 'settings' | 'audit';
type ChallengeRow = Challenge & { match_id: string | null };
type RankRow = { id: string; player_id: string; position: number; full_name: string; is_active: boolean };

export default function AdminPage() {
  const { profile } = useAuthStore();
  const navigate    = useNavigate();
  const qc          = useQueryClient();
  const [tab, setTab] = useState<TabKey>('disputes');

  if (!profile) return null;
  if (!['admin', 'super_admin'].includes(profile.role)) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="min-h-screen px-4 pt-4 pb-8">
      <button onClick={() => navigate('/')} className="flex items-center gap-1 text-[#9CA3AF] p-2 -ml-2 mb-4">
        <ChevronLeft size={18} /> Back
      </button>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-2xl">🛡️</span>
        <h1 className="font-[Bebas_Neue] text-5xl text-[#E8E2D6]">Admin</h1>
        <Badge variant="info">{profile?.role}</Badge>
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

      {tab === 'disputes'   && <DisputesTab qc={qc} />}
      {tab === 'challenges' && <ChallengesTab qc={qc} />}
      {tab === 'matches'    && <MatchesAdminTab qc={qc} />}
      {tab === 'rankings'   && <RankingsTab qc={qc} />}
      {tab === 'players'    && <PlayersTab qc={qc} />}
      {tab === 'treasury'   && <TreasuryTab isSuperAdmin={profile?.role === 'super_admin'} />}
      {tab === 'rank1'      && <Rank1Tab isSuperAdmin={profile?.role === 'super_admin'} />}
      {tab === 'settings'   && <SettingsTab isSuperAdmin={profile?.role === 'super_admin'} />}
      {tab === 'audit'      && <AuditTab />}
    </div>
  );
}

// ─── Disputes ────────────────────────────────────────────────────────────────

function DisputesTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
  const {
    data: disputes = [],
    isError: disputesError,
    refetch: refetchDisputes,
    isFetching: disputesFetching,
  } = useQuery<Match[]>({
    queryKey: ['admin-disputes'],
    queryFn: async () => {
      const { data, error } = await supabase.from('matches').select('*').eq('status', 'disputed');
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: players = [] } = useQuery<Pick<Player, 'id' | 'full_name'>[]>({
    queryKey: ['players-lookup'],
    queryFn: async () => {
      const { data, error } = await supabase.from('players').select('id, full_name');
      if (error) throw error;
      return data ?? [];
    },
  });

  const getName = (id: string) => players.find((p) => p.id === id)?.full_name ?? id.slice(0, 8) + '…';

  const [resolving, setResolving] = useState<string | null>(null);
  const [winnerId, setWinnerId]   = useState('');
  const [p1Score, setP1Score]     = useState('');
  const [p2Score, setP2Score]     = useState('');
  const [notes, setNotes]         = useState('');
  const [loading, setLoading]     = useState(false);
  const [resolveError, setResolveError] = useState('');

  const handleResolve = async (matchId: string) => {
    const s1 = parseInt(p1Score, 10);
    const s2 = parseInt(p2Score, 10);
    if (!winnerId || isNaN(s1) || isNaN(s2) || s1 < 0 || s2 < 0) return;
    setLoading(true);
    setResolveError('');
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      setLoading(false);
      setResolveError('Your sign-in expired. Please sign in again.');
      return;
    }
    // This used to sit outside any try, and discarded the response entirely.
    // A rejected fetch meant setLoading(false) never ran -- the Resolve button
    // spun forever and the modal was stuck -- and a 403/500 closed the modal as
    // though it had worked while the dispute stayed open. Resolving a dispute
    // sets a winner and moves rankings, so "looked like it worked" is the one
    // outcome that must not be possible.
    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/resolve-dispute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ match_id: matchId, winner_id: winnerId, final_score_player1: s1, final_score_player2: s2, notes }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok || json.error) {
        setResolveError(json.error ?? `Could not resolve that dispute (HTTP ${res.status}).`);
        return;
      }
      setResolving(null);
      qc.invalidateQueries({ queryKey: ['admin-disputes'] });
      qc.invalidateQueries({ queryKey: ['rankings'] });
    } catch {
      setResolveError('Network error — the dispute was not resolved. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // An empty list must never be shown as "all clear" unless the read succeeded.
  // Before the queryFns threw, a failed load produced exactly this green tick
  // while disputed matches -- which move rankings and the treasury -- sat
  // unresolved and invisible to the admin.
  if (disputesError) {
    return <QueryError title="Couldn’t load disputes" onRetry={() => refetchDisputes()} retrying={disputesFetching} />;
  }

  if (disputes.length === 0) {
    return (
      <div className="text-center py-12">
        <div className="text-4xl mb-3">✅</div>
        <div className="font-[Bebas_Neue] text-2xl text-[#E8E2D6]">No Disputed Matches</div>
        <div className="text-[#9CA3AF] text-sm font-[Barlow] mt-1">All matches are resolved.</div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {disputes.map((m) => (
        <GlassCard key={m.id} className="p-4">
          <div className="flex items-center justify-between mb-2">
            <Badge variant="loss">DISPUTED</Badge>
            <span className="text-[#9CA3AF] text-xs font-[Barlow]">{formatDate(m.created_at)}</span>
          </div>
          <div className="text-[#E8E2D6] font-[Barlow] text-sm font-semibold mb-0.5">
            {getName(m.player1_id)} vs {getName(m.player2_id)}
          </div>
          {/* Both claims, not just the scoreboard. The scoreboard is whatever the
              scorekeeper left on it, which is one side of the argument. */}
          {[
            { id: m.player1_id, p1: m.player1_submitted_player1_score, p2: m.player1_submitted_player2_score },
            { id: m.player2_id, p1: m.player2_submitted_player1_score, p2: m.player2_submitted_player2_score },
          ].map((claim) => (
            <div key={claim.id} className="text-[#E8E2D6] font-[Barlow] text-sm mb-1">
              {getName(claim.id)} says {claim.p1 === null || claim.p2 === null ? 'nothing yet' : `${claim.p1}–${claim.p2}`}
            </div>
          ))}
          <div className="text-[#9CA3AF] text-xs font-[Barlow] mb-3">{m.discipline} · Race to {m.race_length} · {m.venue}</div>
          {resolving === m.id ? (
            <div className="space-y-3">
              <div>
                <p className="text-[#9CA3AF] text-xs font-[Barlow] mb-2">Select winner:</p>
                <div className="grid grid-cols-2 gap-2">
                  {[{ id: m.player1_id, name: getName(m.player1_id) }, { id: m.player2_id, name: getName(m.player2_id) }].map((p) => (
                    <button key={p.id} onClick={() => setWinnerId(p.id)}
                      className={`py-3 px-2 rounded-xl border text-sm font-[Barlow] font-medium transition-all ${winnerId === p.id ? 'border-[#22C55E] bg-[#22C55E]/10 text-[#22C55E]' : 'border-[#333] bg-[#252525]/50 text-[#E8E2D6]'}`}>
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input aria-label="P1 score" type="number" placeholder="P1 score" value={p1Score} onChange={(e) => setP1Score(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] text-xs font-[Barlow] focus:outline-none focus:border-[#C62828]" />
                <input aria-label="P2 score" type="number" placeholder="P2 score" value={p2Score} onChange={(e) => setP2Score(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] text-xs font-[Barlow] focus:outline-none focus:border-[#C62828]" />
              </div>
              <textarea aria-label="Admin notes…" placeholder="Admin notes…" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
                className="w-full px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] text-xs font-[Barlow] focus:outline-none focus:border-[#C62828] resize-none" />
              {resolveError && (
                <p className="text-[#EF4444] text-xs font-[Barlow]">{resolveError}</p>
              )}
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setResolving(null)}>Cancel</Button>
                <Button variant="primary" size="sm" loading={loading} disabled={!winnerId} onClick={() => handleResolve(m.id)}>Resolve</Button>
              </div>
            </div>
          ) : (
            <Button variant="danger" size="sm" onClick={() => { setResolving(m.id); setWinnerId(''); setP1Score(''); setP2Score(''); setNotes(''); }}>
              Resolve Dispute
            </Button>
          )}
        </GlassCard>
      ))}
    </div>
  );
}

// ─── Active Challenges ────────────────────────────────────────────────────────

function ChallengesTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
  const {
    data: challenges = [],
    isError: challengesError,
    refetch: refetchChallenges,
    isFetching: challengesFetching,
  } = useQuery<ChallengeRow[]>({
    queryKey: ['admin-active-challenges'],
    queryFn: async () => {
      const { data: chals, error } = await supabase
        .from('challenges')
        .select('*')
        .in('status', ['pending', 'accepted', 'scheduled', 'in_progress', 'forfeited'])
        .order('created_at', { ascending: false });
      if (error) throw error;
      if (!chals?.length) return [];
      const { data: matches, error: matchesError } = await supabase
        .from('matches')
        .select('id, challenge_id')
        .in('challenge_id', chals.map((c) => c.id));
      if (matchesError) throw matchesError;
      return chals.map((c) => ({
        ...c,
        match_id: matches?.find((m) => m.challenge_id === c.id)?.id ?? null,
      }));
    },
  });

  const { data: forfeitEvents = [] } = useQuery<{ challenge_id: string }[]>({
    queryKey: ['admin-active-forfeiture-events'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('challenge_forfeiture_events')
        .select('challenge_id')
        .is('reversed_at', null);
      if (error) throw error;
      return data ?? [];
    },
  });
  const activeForfeitChallengeIds = new Set(forfeitEvents.map((e) => e.challenge_id));

  const { data: players = [] } = useQuery<Pick<Player, 'id' | 'full_name'>[]>({
    queryKey: ['players-lookup'],
    queryFn: async () => {
      const { data, error } = await supabase.from('players').select('id, full_name');
      if (error) throw error;
      return data ?? [];
    },
  });

  const getName = (id: string) => players.find((p) => p.id === id)?.full_name ?? id.slice(0, 8) + '…';

  const [actioning, setActioning]   = useState<string | null>(null);
  const [actionType, setActionType] = useState<'cancel' | 'forfeit' | 'reverse_decline' | 'no_show' | null>(null);
  const [winnerId, setWinnerId]     = useState('');
  const [noShowId, setNoShowId]     = useState('');
  const [loading, setLoading]       = useState(false);
  const [actionError, setActionError] = useState('');

  const resetAction = () => { setActioning(null); setActionType(null); setWinnerId(''); setNoShowId(''); setActionError(''); };

  // "A no show w/o letting your opponent know will drop you to the challengers
  // original spot. Both players will swap spots in the standings."
  //
  // Admin-only on purpose: this is the one ranking move that is an accusation
  // about somebody else, so letting a player file it would be a way to demote a
  // rival by claiming they did not turn up.
  const handleNoShow = async (c: ChallengeRow) => {
    if (!noShowId) return;
    setLoading(true);
    setActionError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setActionError('Session expired — please log in again.'); return; }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/report-no-show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ challenge_id: c.id, no_show_player_id: noShowId }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      // res.ok matters as much as json.error: a gateway 401 carries no `error`
      // key, and testing json.error alone would close the panel as though a rank
      // swap had happened.
      if (!res.ok || json.error) {
        setActionError(json.error ?? 'Could not record that no-show.');
        return;
      }
      qc.invalidateQueries({ queryKey: ['admin-active-challenges'] });
      qc.invalidateQueries({ queryKey: ['rankings'] });
      qc.invalidateQueries({ queryKey: ['challenges'] });
      qc.invalidateQueries({ queryKey: ['activity-feed-full'] });
      resetAction();
    } catch {
      setActionError('Connection problem — the no-show was not recorded. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleReverseDecline = async (c: ChallengeRow) => {
    setLoading(true);
    setActionError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setActionError('Session expired — please log in again.'); return; }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/respond-to-challenge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ challenge_id: c.id, action: 'reverse_decline' }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok || json.error) {
        setActionError(json.error ?? 'Could not reverse this decline.');
        return;
      }
      qc.invalidateQueries({ queryKey: ['admin-active-challenges'] });
      qc.invalidateQueries({ queryKey: ['admin-active-forfeiture-events'] });
      qc.invalidateQueries({ queryKey: ['rankings'] });
      qc.invalidateQueries({ queryKey: ['challenges'] });
      qc.invalidateQueries({ queryKey: ['activity-feed-full'] });
      resetAction();
    } catch {
      setActionError('Connection problem — could not reverse this decline. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async (c: ChallengeRow) => {
    setLoading(true);
    setActionError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setActionError('Session expired — please log in again.'); return; }
      // Routed through the service-role edge function so RLS does not silently
      // turn the cancel into a 0-row no-op, any linked scheduled match is
      // closed, and audit_events + activity_feed are recorded.
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/respond-to-challenge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ challenge_id: c.id, action: 'admin_cancel' }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok || json.error) {
        setActionError(json.error ?? 'Could not cancel that challenge.');
        return;
      }
      qc.invalidateQueries({ queryKey: ['admin-active-challenges'] });
      qc.invalidateQueries({ queryKey: ['admin-active-matches'] });
      qc.invalidateQueries({ queryKey: ['challenges'] });
      qc.invalidateQueries({ queryKey: ['matches'] });
      qc.invalidateQueries({ queryKey: ['activity-feed-full'] });
      qc.invalidateQueries({ queryKey: ['audit-events'] });
      resetAction();
    } catch {
      setActionError('Connection problem — could not cancel that challenge. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleForfeit = async (c: ChallengeRow) => {
    if (!winnerId || !c.match_id) return;
    setLoading(true);
    setActionError('');
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setLoading(false); resetAction(); return; }
    const challengerWon = winnerId === c.challenger_id;
    // A forfeit moves ladder positions. resolve-dispute marks both the match
    // (resolved) and the linked challenge (forfeited) under the service role.
    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/resolve-dispute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          match_id: c.match_id,
          winner_id: winnerId,
          final_score_player1: challengerWon ? c.race_length : 0,
          final_score_player2: challengerWon ? 0 : c.race_length,
          notes: 'Admin forfeit',
          force_complete: true,
          is_forfeit: true,
        }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok || json.error) {
        setActionError(json.error ?? 'Could not record that forfeit. Nothing was changed.');
        return;
      }
    } catch {
      setActionError('Connection problem — the forfeit was not recorded. Try again.');
      return;
    } finally {
      setLoading(false);
    }
    qc.invalidateQueries({ queryKey: ['admin-active-challenges'] });
    qc.invalidateQueries({ queryKey: ['admin-active-matches'] });
    qc.invalidateQueries({ queryKey: ['rankings'] });
    qc.invalidateQueries({ queryKey: ['challenges'] });
    qc.invalidateQueries({ queryKey: ['matches'] });
    qc.invalidateQueries({ queryKey: ['audit-events'] });
    resetAction();
  };

  const STATUS_BADGE: Record<string, string> = {
    pending: 'pending', accepted: 'win', scheduled: 'info', in_progress: 'loss', forfeited: 'loss',
  };

  if (challengesError) {
    return <QueryError title="Couldn’t load challenges" onRetry={() => refetchChallenges()} retrying={challengesFetching} />;
  }

  // A decline stays listed while it can still be reversed. A forfeit an admin
  // forced is finished: it has no forfeiture event, and offering Cancel and
  // Force Forfeit on it again could only do damage.
  const actionable = challenges.filter((c) => c.status !== 'forfeited' || activeForfeitChallengeIds.has(c.id));

  if (actionable.length === 0) {
    return (
      <div className="text-center py-12">
        <div className="text-4xl mb-3">✅</div>
        <div className="font-[Bebas_Neue] text-2xl text-[#E8E2D6]">No Active Challenges</div>
        <div className="text-[#9CA3AF] text-sm font-[Barlow] mt-1">Nothing pending action.</div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {actionable.map((c) => (
        <GlassCard key={c.id} className="p-4">
          <div className="flex items-center justify-between mb-2">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <Badge variant={STATUS_BADGE[c.status] as any}>{c.status.replace('_', ' ').toUpperCase()}</Badge>
            <span className="text-[#9CA3AF] text-xs font-[Barlow]">{formatDate(c.created_at)}</span>
          </div>
          <div className="font-[Barlow] font-semibold text-sm text-[#E8E2D6] mb-0.5">
            {getName(c.challenger_id)} → {getName(c.challenged_id)}
          </div>
          <div className="text-[#9CA3AF] text-xs font-[Barlow] mb-3">
            {c.discipline} · Race to {c.race_length} · Expires {formatTimeUntil(c.expires_at)}
          </div>

          {(() => {
            const declineForfeit = c.status === 'forfeited' && activeForfeitChallengeIds.has(c.id);

            if (actioning === c.id) {
              if (actionType === 'reverse_decline') {
                return (
                  <div className="space-y-3">
                    <p className="text-[#9CA3AF] text-xs font-[Barlow]">
                      Reverse the decline. The challenge returns to pending only if the rankings, stats,
                      cooldown, and challenge row have not been touched since the forfeit.
                    </p>
                    {actionError && <p className="text-[#EF4444] text-xs font-[Barlow]">{actionError}</p>}
                    <div className="flex gap-2">
                      <Button variant="ghost" size="sm" onClick={resetAction}>Back</Button>
                      <Button variant="primary" size="sm" loading={loading} onClick={() => handleReverseDecline(c)}>
                        Reverse Decline
                      </Button>
                    </div>
                  </div>
                );
              }
              if (actionType === 'no_show') {
                return (
                  <div className="space-y-3">
                    <p className="text-[#9CA3AF] text-xs font-[Barlow]">
                      Who failed to show without telling their opponent? They swap spots with the
                      other player. If they are already ranked below their opponent, nothing moves —
                      the rule can only ever drop a no-show.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {[{ id: c.challenger_id, name: getName(c.challenger_id) }, { id: c.challenged_id, name: getName(c.challenged_id) }].map((p) => (
                        <button key={p.id} onClick={() => setNoShowId(p.id)}
                          className={`py-2 rounded-xl border text-sm font-[Barlow] transition-all min-h-[44px] ${noShowId === p.id ? 'border-[#EF4444] bg-[#EF4444]/10 text-[#EF4444]' : 'border-[#333] bg-[#252525]/50 text-[#E8E2D6]'}`}>
                          {p.name}
                        </button>
                      ))}
                    </div>
                    {actionError && <p className="text-[#EF4444] text-xs font-[Barlow]">{actionError}</p>}
                    <div className="flex gap-2">
                      <Button variant="ghost" size="sm" onClick={resetAction}>Back</Button>
                      <Button variant="danger" size="sm" loading={loading} disabled={!noShowId} onClick={() => handleNoShow(c)}>
                        Record No-Show
                      </Button>
                    </div>
                  </div>
                );
              }
              return (
                <div className="space-y-3">
                  {actionType === 'forfeit' && (
                    c.match_id ? (
                      <>
                        <p className="text-[#9CA3AF] text-xs font-[Barlow]">Select winner:</p>
                        <div className="grid grid-cols-2 gap-2">
                          {[{ id: c.challenger_id, name: getName(c.challenger_id) }, { id: c.challenged_id, name: getName(c.challenged_id) }].map((p) => (
                            <button key={p.id} onClick={() => setWinnerId(p.id)}
                              className={`py-2 rounded-xl border text-sm font-[Barlow] transition-all ${winnerId === p.id ? 'border-[#22C55E] bg-[#22C55E]/10 text-[#22C55E]' : 'border-[#333] bg-[#252525]/50 text-[#E8E2D6]'}`}>
                              {p.name}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <p className="text-[#F59E0B] text-xs font-[Barlow]">No match started — this will cancel the challenge only.</p>
                    )
                  )}
                  {actionError && <p className="text-[#EF4444] text-xs font-[Barlow]">{actionError}</p>}
                  <div className="flex gap-2">
                    <Button variant="ghost" size="sm" onClick={resetAction}>Back</Button>
                    <Button
                      variant="danger" size="sm" loading={loading}
                      disabled={actionType === 'forfeit' && !!c.match_id && !winnerId}
                      onClick={() => actionType === 'cancel' ? handleCancel(c) : (c.match_id ? handleForfeit(c) : handleCancel(c))}
                    >
                      Confirm
                    </Button>
                  </div>
                </div>
              );
            }

            if (declineForfeit) {
              return (
                <div className="flex gap-2">
                  <Button
                    variant="secondary" size="sm"
                    onClick={() => { setActioning(c.id); setActionType('reverse_decline'); setActionError(''); }}
                  >
                    Reverse Decline
                  </Button>
                </div>
              );
            }

            return (
              <div className="flex gap-2 flex-wrap">
                <Button variant="ghost" size="sm" onClick={() => { setActioning(c.id); setActionType('cancel'); setActionError(''); }}>Cancel</Button>
                {/* A no-show only makes sense once a time was arranged to miss —
                    report-no-show rejects anything still pending, so the button
                    is not offered for one. */}
                {['accepted', 'scheduled'].includes(c.status) && (
                  <Button variant="secondary" size="sm" onClick={() => { setActioning(c.id); setActionType('no_show'); setNoShowId(''); setActionError(''); }}>
                    No-Show
                  </Button>
                )}
                <Button variant="danger" size="sm" onClick={() => { setActioning(c.id); setActionType('forfeit'); setWinnerId(''); setActionError(''); }}>
                  {c.match_id ? 'Force Forfeit' : 'Force Cancel'}
                </Button>
              </div>
            );
          })()}
        </GlassCard>
      ))}
    </div>
  );
}

// ─── Active Matches ───────────────────────────────────────────────────────────

function MatchesAdminTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
  const { data: matches = [] } = useQuery<Match[]>({
    queryKey: ['admin-active-matches'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('matches')
        .select('*')
        // Nothing writes 'confirming' any more, but a match an older version left
        // there must stay visible, or only direct SQL could recover it.
        .in('status', ['scheduled', 'in_progress', 'submitted', 'confirming'])
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: players = [] } = useQuery<Pick<Player, 'id' | 'full_name'>[]>({
    queryKey: ['players-lookup'],
    queryFn: async () => {
      const { data, error } = await supabase.from('players').select('id, full_name');
      if (error) throw error;
      return data ?? [];
    },
  });

  const getName = (id: string) => players.find((p) => p.id === id)?.full_name ?? id.slice(0, 8) + '…';

  const [resolving, setResolving] = useState<string | null>(null);
  const [winnerId, setWinnerId]   = useState('');
  const [p1Score, setP1Score]     = useState('');
  const [p2Score, setP2Score]     = useState('');
  const [notes, setNotes]         = useState('');
  const [loading, setLoading]     = useState(false);
  const [error, setError]         = useState('');

  const handleForceComplete = async (matchId: string) => {
    if (!winnerId) return;
    setLoading(true);
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setError('Session expired — please log in again.'); return; }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/resolve-dispute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ match_id: matchId, winner_id: winnerId, final_score_player1: parseInt(p1Score, 10), final_score_player2: parseInt(p2Score, 10), notes, force_complete: true }),
      });
      const json = await res.json().catch(() => ({}));
      // The server rejects incomplete scores, so surface that instead of closing
      // the dialog on a resolution that never happened.
      if (!res.ok || json.error) { setError(json.error ?? `Could not force complete (HTTP ${res.status}).`); return; }
      setResolving(null);
      qc.invalidateQueries({ queryKey: ['admin-active-matches'] });
      qc.invalidateQueries({ queryKey: ['rankings'] });
    } catch {
      setError('Network error — the match was not resolved. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const STATUS_BADGE: Record<string, string> = { scheduled: 'info', in_progress: 'loss', submitted: 'pending', confirming: 'loss' };

  if (matches.length === 0) {
    return (
      <div className="text-center py-12">
        <div className="text-4xl mb-3">✅</div>
        <div className="font-[Bebas_Neue] text-2xl text-[#E8E2D6]">No Active Matches</div>
        <div className="text-[#9CA3AF] text-sm font-[Barlow] mt-1">Nothing pending action.</div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {matches.map((m) => (
        <GlassCard key={m.id} className="p-4">
          <div className="flex items-center justify-between mb-2">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <Badge variant={STATUS_BADGE[m.status] as any}>{m.status.replace('_', ' ').toUpperCase()}</Badge>
            <span className="text-[#9CA3AF] text-xs font-[Barlow]">{formatDate(m.created_at)}</span>
          </div>
          <div className="font-[Barlow] font-semibold text-sm text-[#E8E2D6] mb-0.5">
            {getName(m.player1_id)} vs {getName(m.player2_id)}
          </div>
          <div className="text-[#9CA3AF] text-xs font-[Barlow] mb-1">Score: {m.player1_score}–{m.player2_score}</div>
          <div className="text-[#9CA3AF] text-xs font-[Barlow] mb-2">{m.discipline} · Race to {m.race_length} · {m.venue}</div>
          {m.player1_submitted && <div className="text-[#F59E0B] text-xs font-[Barlow]">⚠ {getName(m.player1_id)} submitted</div>}
          {m.player2_submitted && <div className="text-[#F59E0B] text-xs font-[Barlow] mb-2">⚠ {getName(m.player2_id)} submitted</div>}

          {resolving === m.id ? (
            <div className="space-y-3 mt-2">
              <div>
                <p className="text-[#9CA3AF] text-xs font-[Barlow] mb-2">Select winner:</p>
                <div className="grid grid-cols-2 gap-2">
                  {[{ id: m.player1_id, name: getName(m.player1_id) }, { id: m.player2_id, name: getName(m.player2_id) }].map((p) => (
                    <button key={p.id} onClick={() => setWinnerId(p.id)}
                      className={`py-3 px-2 rounded-xl border text-sm font-[Barlow] font-medium transition-all ${winnerId === p.id ? 'border-[#22C55E] bg-[#22C55E]/10 text-[#22C55E]' : 'border-[#333] bg-[#252525]/50 text-[#E8E2D6]'}`}>
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input aria-label={`${getName(m.player1_id)} score`} type="number" placeholder={`${getName(m.player1_id)} score`} value={p1Score} onChange={(e) => setP1Score(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] text-xs font-[Barlow] focus:outline-none focus:border-[#C62828]" />
                <input aria-label={`${getName(m.player2_id)} score`} type="number" placeholder={`${getName(m.player2_id)} score`} value={p2Score} onChange={(e) => setP2Score(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] text-xs font-[Barlow] focus:outline-none focus:border-[#C62828]" />
              </div>
              <textarea aria-label="Admin notes…" placeholder="Admin notes…" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
                className="w-full px-3 py-2 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] text-xs font-[Barlow] focus:outline-none focus:border-[#C62828] resize-none" />
              {error && <p className="text-[#EF4444] text-xs font-[Barlow]">{error}</p>}
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setResolving(null)}>Cancel</Button>
                <Button variant="primary" size="sm" loading={loading} disabled={!winnerId} onClick={() => handleForceComplete(m.id)}>
                  Force Complete
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="danger" size="sm" onClick={() => { setResolving(m.id); setWinnerId(''); setP1Score(''); setP2Score(''); setNotes(''); setError(''); }}>
              Force Complete
            </Button>
          )}
        </GlassCard>
      ))}
    </div>
  );
}

// ─── Rankings Editor ──────────────────────────────────────────────────────────

function RankingsTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
  const {
    data: rawRankings = [],
    isError: rankingsError,
    refetch: refetchRankings,
    isFetching: rankingsFetching,
  } = useQuery<RankRow[]>({
    queryKey: ['admin-rankings'],
    queryFn: async () => {
      const [{ data: ranks, error: ranksError }, { data: pls, error: plsError }] = await Promise.all([
        supabase.from('rankings').select('id, player_id, position').order('position'),
        // Everybody, active or not. An inactive member keeps their spot, so
        // leaving them out labelled a real player "Unknown" on the one screen
        // that rewrites the whole order.
        supabase.from('players').select('id, full_name, is_active'),
      ]);
      // The rank order is the ladder. Rendering a partial or empty one as if it
      // were real invites an admin to "fix" it and save a corrupted order.
      if (ranksError) throw ranksError;
      if (plsError) throw plsError;
      return (ranks ?? []).map((r) => {
        const p = (pls ?? []).find((pl) => pl.id === r.player_id);
        return { ...r, full_name: p?.full_name ?? 'Unknown', is_active: p?.is_active ?? true };
      });
    },
  });

  const [order, setOrder]   = useState<RankRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved]   = useState(false);
  const [saveError, setSaveError] = useState('');
  const displayedOrder = order.length > 0 ? order : rawRankings;

  // Never offer an editable ladder built from a failed read: saving it would
  // write that wrong order back over the real one.
  if (rankingsError) {
    return <QueryError title="Couldn’t load the list" onRetry={() => refetchRankings()} retrying={rankingsFetching} />;
  }

  const moveUp = (idx: number) => {
    if (idx === 0) return;
    setOrder((prev) => {
      const next = [...(prev.length > 0 ? prev : rawRankings)];
      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
      return next;
    });
  };

  const moveDown = (idx: number) => {
    if (idx === displayedOrder.length - 1) return;
    setOrder((prev) => {
      const next = [...(prev.length > 0 ? prev : rawRankings)];
      [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
      return next;
    });
  };

  const isDirty = displayedOrder.some((r, i) => {
    const original = rawRankings.find((raw) => raw.player_id === r.player_id);
    return original?.position !== i + 1;
  });

  const handleSave = async () => {
    setSaving(true);
    setSaved(false);
    setSaveError('');

    try {
      const { error } = await supabase.rpc('admin_reorder_rankings', {
        p_player_ids: displayedOrder.map((r) => r.player_id),
      });

      if (error) {
        setSaveError(failureMessage('Could not save ranking order', error.message));
        return;
      }

      // Wait for the authoritative rows before dropping the staged order. If
      // this refetch fails, TanStack keeps the query stale and retries later;
      // the database transaction has still succeeded and realtime will also
      // invalidate the member-facing ladder.
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['rankings'] }),
        qc.invalidateQueries({ queryKey: ['admin-rankings'] }),
        qc.invalidateQueries({ queryKey: ['audit-events'] }),
      ]);
      setOrder([]);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      setSaveError('Network error — the ranking order was not saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  if (displayedOrder.length === 0) {
    return <div className="text-center py-12 text-[#9CA3AF] font-[Barlow]">Loading rankings…</div>;
  }

  return (
    <div className="space-y-3">
      <GlassCard className="p-3">
        <p className="text-[#9CA3AF] text-xs font-[Barlow]">
          Use arrows to reorder players. Changes are staged until you tap Save.
        </p>
      </GlassCard>

      <div className="space-y-1">
        {displayedOrder.map((r, i) => {
          const original = rawRankings.find((raw) => raw.player_id === r.player_id);
          const changed = original?.position !== i + 1;
          return (
            <GlassCard key={r.player_id} className={`p-3 flex items-center gap-3 ${changed ? 'border border-[#F59E0B]/30' : ''}`}>
              <span className="font-[Azeret_Mono] font-bold text-lg text-[#EF4444] w-7 text-center shrink-0">
                {i + 1}
              </span>
              <span className="font-[Barlow] font-semibold text-sm text-[#E8E2D6] flex-1 truncate">
                {r.full_name}
              </span>
              {!r.is_active && <Badge variant="default">Inactive</Badge>}
              {changed && (
                <span className="text-[#F59E0B] text-xs font-[Azeret_Mono] shrink-0">
                  was {original?.position}
                </span>
              )}
              <div className="flex flex-col gap-0.5 shrink-0">
                <button onClick={() => moveUp(i)} disabled={i === 0}
                  className="p-1 rounded text-[#9CA3AF] hover:text-[#E8E2D6] disabled:opacity-20 transition-colors">
                  <ArrowUp size={14} />
                </button>
                <button onClick={() => moveDown(i)} disabled={i === displayedOrder.length - 1}
                  className="p-1 rounded text-[#9CA3AF] hover:text-[#E8E2D6] disabled:opacity-20 transition-colors">
                  <ArrowDown size={14} />
                </button>
              </div>
            </GlassCard>
          );
        })}
      </div>

      {saveError && (
        <p role="alert" className="text-[#EF4444] text-xs font-[Barlow] px-1">
          {saveError}
        </p>
      )}

      <div className="flex gap-2 pt-2">
        <Button variant="ghost" fullWidth disabled={!isDirty} onClick={() => setOrder(rawRankings)}>
          Reset
        </Button>
        <Button variant="primary" fullWidth loading={saving} disabled={!isDirty} onClick={handleSave}>
          {saved ? '✓ Saved' : 'Save Order'}
        </Button>
      </div>
    </div>
  );
}

// ─── Players ─────────────────────────────────────────────────────────────────

function PlayersTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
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
      {activeError && <p className="text-[#EF4444] text-xs font-[Barlow]">{activeError}</p>}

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

// ─── Treasury ────────────────────────────────────────────────────────────────

function TreasuryTab({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const qc = useQueryClient();
  const [entryType, setEntryType] = useState<'credit' | 'debit'>('credit');
  const [amount, setAmount]       = useState('');
  const [desc, setDesc]           = useState('');
  const [loading, setLoading]     = useState(false);
  const [error, setError]         = useState('');

  const { data } = useQuery({
    queryKey: ['treasury'],
    queryFn: () => fetchTreasurySnapshot(),
  });

  const summary = data?.summary;
  const entries = data?.entries ?? [];
  const balance = summary?.balance_cents ?? 0;

  const handleAdd = async () => {
    if (!amount || !desc) return;
    const parsed = parseFloat(amount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError('Amount must be greater than $0.00.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setError('Session expired — please log in again.'); return; }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/manage-treasury`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ entry_type: entryType, amount_cents: Math.round(parsed * 100), description: desc }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok || json.error) {
        setError(json.error ?? 'Could not save treasury entry.');
        return;
      }
      setAmount('');
      setDesc('');
      qc.invalidateQueries({ queryKey: ['treasury'] });
      qc.invalidateQueries({ queryKey: ['audit-events'] });
    } catch {
      setError('Connection problem — entry was not saved. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <GlassCard className="p-5 text-center">
        <div className="text-[#9CA3AF] text-sm font-[Barlow] mb-1">Current Balance</div>
        <div className="font-[Azeret_Mono] font-bold text-5xl" style={{ color: balance >= 0 ? '#22C55E' : '#EF4444' }}>
          {balance < 0 ? `-${formatCents(Math.abs(balance))}` : formatCents(balance)}
        </div>
        {balance < 0 && <div className="text-[#EF4444] text-xs font-[Barlow] mt-1">In deficit</div>}
        <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-2">
          {formatCents(summary?.total_credit_cents ?? 0)} in · {formatCents(summary?.total_debit_cents ?? 0)} out · {summary?.entry_count ?? 0} entries
        </div>
      </GlassCard>

      {!isSuperAdmin && (
        <p className="text-[#9CA3AF] text-xs font-[Barlow] text-center">Only a super admin can add entries.</p>
      )}

      {isSuperAdmin && <GlassCard className="p-4">
        <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-3">Add Entry</h2>
        <div className="space-y-3">
          <div className="flex gap-2">
            {(['credit', 'debit'] as const).map((t) => (
              <button key={t} onClick={() => setEntryType(t)}
                className={`flex-1 py-2 rounded-lg text-sm font-[Barlow] font-medium transition-all ${entryType === t ? (t === 'credit' ? 'bg-[#22C55E]/20 text-[#22C55E] border border-[#22C55E]/40' : 'bg-[#EF4444]/20 text-[#EF4444] border border-[#EF4444]/40') : 'bg-[#252525] text-[#9CA3AF] border border-[#333]'}`}>
                {t === 'credit' ? '+ Credit' : '- Debit'}
              </button>
            ))}
          </div>
          <input aria-label="Amount ($)" type="number" step="0.01" placeholder="Amount ($)" value={amount} onChange={(e) => setAmount(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828]" />
          <input aria-label="Description" placeholder="Description" value={desc} onChange={(e) => setDesc(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Barlow] text-sm focus:outline-none focus:border-[#C62828]" />
          {error && <p className="text-[#EF4444] text-xs font-[Barlow]">{error}</p>}
          <Button variant="primary" fullWidth loading={loading} onClick={handleAdd} disabled={!amount || !desc}>Add Entry</Button>
        </div>
      </GlassCard>}

      <div className="space-y-2">
        {entries.map((entry) => {
          const sign = ledgerSignFor(entry.effect_cents);
          const color = entry.effect_cents > 0
            ? '#22C55E'
            : entry.effect_cents < 0
              ? '#EF4444'
              : '#9CA3AF';
          return (
            <GlassCard key={entry.id} className="p-3 flex items-center justify-between">
              <div className="min-w-0">
                <div className="font-[Barlow] text-sm text-[#E8E2D6] truncate">{entry.description}</div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow]">{formatDate(entry.created_at)}</div>
              </div>
              <div className="font-[Azeret_Mono] font-bold shrink-0" style={{ color }}>
                {sign}{formatCents(Math.abs(entry.effect_cents))}
              </div>
            </GlassCard>
          );
        })}
      </div>
    </div>
  );
}

// ─── Rank #1 Compliance ──────────────────────────────────────────────────────

type Rank1Status = {
  penalized?: boolean;
  player?: string;
  top5_matches?: number;
  required_top5_matches?: number;
  days_elapsed?: number;
  days_remaining?: number;
  target_rank?: number;
  compliant?: boolean;
  message?: string;
  error?: string;
};

function Rank1Tab({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const [status, setStatus] = useState<Rank1Status | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmEnforce, setConfirmEnforce] = useState(false);
  const qc = useQueryClient();
  const { data: settings } = useLeagueSettings();
  const paused = settings?.rank1_enforcement_paused ?? false;
  const [savingPause, setSavingPause] = useState(false);
  const [pauseError, setPauseError]   = useState('');

  const setPaused = async (next: boolean) => {
    if (!settings) return;
    setSavingPause(true);
    setPauseError('');
    // RLS lets only a super admin write settings, and it refuses by matching no
    // rows rather than by raising an error. Asking for the row back is what tells
    // a refusal from a save.
    const { data, error } = await supabase.from('league_settings')
      .update({ rank1_enforcement_paused: next }).eq('id', settings.id).select('id');
    setSavingPause(false);
    if (error || !data?.length) {
      setPauseError(error ? failureMessage('Could not change that', error.message) : 'Only a super admin can change this.');
      return;
    }
    qc.invalidateQueries({ queryKey: ['league-settings'] });
  };

  const callFn = async (enforce: boolean) => {
    setLoading(true);
    setConfirmEnforce(false);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setStatus({ error: 'Session expired — please log in again.' });
        return;
      }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/rank1-compliance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ enforce }),
      });
      const json = await res.json().catch(() => ({})) as Rank1Status;
      if (!res.ok && !json.error) {
        setStatus({ error: 'Could not check Rank #1 status. Please try again.' });
        return;
      }
      setStatus(json);
      if (enforce && !json.error) {
        qc.invalidateQueries({ queryKey: ['rankings'] });
        qc.invalidateQueries({ queryKey: ['audit-events'] });
      }
    } catch {
      setStatus({ error: 'Network error — please try again.' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <GlassCard className="p-5">
        <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-1">Rank #1 Obligation</h2>
        <p className="text-[#9CA3AF] text-xs font-[Barlow] mb-4">
          The #1 player must play 2 top-5 opponents within 30 days of reaching #1 or be moved to #10.
        </p>
        {confirmEnforce ? (
          <div className="p-3 rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/5 space-y-2.5">
            <p className="text-xs font-[Barlow] text-[#E8E2D6]">
              If #1 is out of compliance, this immediately moves them down to #10. Continue?
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" fullWidth disabled={loading} onClick={() => setConfirmEnforce(false)}>
                Cancel
              </Button>
              <Button variant="danger" size="sm" fullWidth loading={loading} onClick={() => callFn(true)}>
                Confirm Enforce
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button variant="secondary" fullWidth loading={loading} onClick={() => callFn(false)}>Check Status</Button>
            {isSuperAdmin && (
              <Button variant="danger" fullWidth disabled={loading} onClick={() => setConfirmEnforce(true)}>Enforce Now</Button>
            )}
          </div>
        )}
        {settings && (
          <div className="mt-4 pt-4 border-t border-[#333]">
            <p className="text-[#E8E2D6] text-sm font-[Barlow] font-semibold">
              {paused ? 'The automatic drop is paused' : 'The automatic drop is on'}
            </p>
            <p className="text-[#9CA3AF] text-xs font-[Barlow] mt-1 mb-3">
              {paused
                ? 'Nobody is moved off #1 for missing matches. Turning it back on gives #1 a fresh 30 days.'
                : 'It only counts matches recorded in the app. Pause it while results are kept somewhere else.'}
            </p>
            {pauseError && <p role="alert" className="text-[#EF4444] text-xs font-[Barlow] mb-3">{pauseError}</p>}
            {isSuperAdmin && (
              <Button variant="secondary" fullWidth loading={savingPause} onClick={() => setPaused(!paused)}>
                {paused ? 'Turn It Back On' : 'Pause It'}
              </Button>
            )}
          </div>
        )}
      </GlassCard>

      {status && (
        <GlassCard className="p-5">
          {status.error ? (
            <p className="text-[#EF4444] text-sm font-[Barlow]">{status.error}</p>
          ) : status.penalized ? (
            <>
              <div className="text-3xl mb-2">📉</div>
              <div className="font-[Bebas_Neue] text-xl text-[#EF4444] mb-1">Penalty Applied</div>
              <p className="text-[#9CA3AF] text-sm font-[Barlow]">
                {status.player} was moved to #{status.target_rank ?? 10} — only {status.top5_matches}/{status.required_top5_matches ?? 2} top-5 matches in {status.days_elapsed} days.
              </p>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between mb-4">
                <span className="font-[Barlow] font-semibold text-[#E8E2D6]">{status.player}</span>
                <Badge variant={status.compliant ? 'win' : 'pending'}>{status.compliant ? 'Compliant' : 'At Risk'}</Badge>
              </div>
              {status.message && (
                <p className="text-[#9CA3AF] text-sm font-[Barlow] mb-4">{status.message}</p>
              )}
              {status.days_elapsed !== undefined && (
                <div className="grid grid-cols-3 gap-3">
                  <div className="text-center">
                    <div className="font-[Azeret_Mono] font-bold text-2xl text-[#E8E2D6]">{status.top5_matches}/{status.required_top5_matches ?? 2}</div>
                    <div className="text-[#9CA3AF] text-xs font-[Barlow]">Top-5 matches</div>
                  </div>
                  <div className="text-center">
                    <div className="font-[Azeret_Mono] font-bold text-2xl text-[#E8E2D6]">{status.days_elapsed}</div>
                    <div className="text-[#9CA3AF] text-xs font-[Barlow]">Days elapsed</div>
                  </div>
                  <div className="text-center">
                    <div className="font-[Azeret_Mono] font-bold text-2xl" style={{ color: (status.days_remaining ?? 30) <= 2 ? '#EF4444' : '#E8E2D6' }}>
                      {status.days_remaining}
                    </div>
                    <div className="text-[#9CA3AF] text-xs font-[Barlow]">Days left</div>
                  </div>
                </div>
              )}
            </>
          )}
        </GlassCard>
      )}
    </div>
  );
}

// ─── League Settings ─────────────────────────────────────────────────────────


type SettingsFormState = {
  min_race: number | '';
  challenge_range: number | '';
  cooldown_hours: number | '';
  challenge_expiry_days: number | '';
  challenge_response_hours: number | '';
  match_play_days: number | '';
  challenge_weekly_limit: number | '';
  first_challenge_range: number | '';
};

const RULE_FIELDS: Array<{ key: keyof SettingsFormState; label: string; unit: string; min?: number }> = [
  { key: 'min_race', label: 'Min race length', unit: 'games' },
  { key: 'challenge_range', label: 'Challenge range', unit: 'spots (normal)' },
  { key: 'first_challenge_range', label: 'First challenge range', unit: 'spots (first ever)' },
  { key: 'challenge_weekly_limit', label: 'Weekly challenge limit', unit: 'challenges per 7 days' },
  { key: 'match_play_days', label: 'Match play window', unit: 'days after acceptance' },
  { key: 'cooldown_hours', label: 'Post-match cooldown', unit: 'hours before challenging up' },
  // This IS the response window -- the rulebook's 48 hours, in days. It is the
  // value create-challenge sets expires_at from.
  //
  // challenge_response_hours used to sit above it, labelled "Challenge response
  // window / hours to accept/decline", and nothing anywhere read it. An admin
  // could set it to 24, watch it save, and change nothing about the league. A
  // control that reports success and does nothing is the same defect as a save
  // button that always says "Saved"; it is removed rather than relabelled.
  { key: 'challenge_expiry_days', label: 'Challenge response window', unit: 'days to accept/decline' },
];

type SettingsFieldProps = {
  label: string;
  unit: string;
  value: number | '';
  onChange: (value: number | '') => void;
  // Every rule setting has a sensible floor of 1 except the reminder lead,
  // where 0 is how an admin turns reminders off.
  min?: number;
  disabled?: boolean;
};

function SettingsField({ label, unit, value, onChange, min = 1, disabled = false }: SettingsFieldProps) {
  return (
    <div className="flex items-center justify-between py-3 border-b border-white/5 last:border-0">
      <div>
        <div className="font-[Barlow] text-sm text-[#E8E2D6]">{label}</div>
        <div className="text-[#9CA3AF] text-xs font-[Barlow]">{unit}</div>
      </div>
      <input aria-label={label}
        type="number"
        min={min}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const raw = event.target.value;
          onChange(raw === '' ? '' : Number(raw));
        }}
        className="w-20 px-3 py-1.5 rounded-lg bg-[#252525] border border-[#333] text-[#E8E2D6] font-[Azeret_Mono] text-sm text-center focus:outline-none focus:border-[#C62828] disabled:opacity-60"
      />
    </div>
  );
}

// Whether a match reminder can actually reach a phone.
//
// check_match_reminders() always writes the in-app notification and only
// ATTEMPTS the push. send_reminder_push() returns 0 unless pg_net is installed
// and both app settings are present, and the cron job reports success either
// way -- so a project with none of them has a green cron history and has never
// delivered a push.
//
// That becomes actively confusing the moment VAPID keys are configured: the
// Settings toggle appears, members switch push on, they get challenge
// notifications (edge functions use fetch and need none of this) and no match
// reminders. This says so out loud instead.
function PushDeliveryStatus() {
  const { data, isLoading, isError } = useQuery<{
    pg_net_installed: boolean;
    supabase_url_set: boolean;
    service_key_set: boolean;
    reminders_can_push: boolean;
  }>({
    queryKey: ['push-delivery-status'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('push_delivery_status');
      if (error) throw error;
      return data as {
        pg_net_installed: boolean;
        supabase_url_set: boolean;
        service_key_set: boolean;
        reminders_can_push: boolean;
      };
    },
    staleTime: 60_000,
  });

  if (isLoading || isError || !data) return null;

  const rows: { label: string; ok: boolean }[] = [
    { label: 'pg_net extension', ok: data.pg_net_installed },
    { label: 'app.supabase_url', ok: data.supabase_url_set },
    { label: 'app.supabase_service_role_key', ok: data.service_key_set },
  ];

  return (
    <GlassCard className="p-4">
      <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-1">Match Reminder Push</h2>
      {data.reminders_can_push ? (
        <p className="text-[#22C55E] text-sm font-[Barlow]">
          Configured — reminders are delivered to members&rsquo; phones.
        </p>
      ) : (
        <>
          <p className="text-[#F59E0B] text-sm font-[Barlow] mb-2">
            Not configured. Members still see match reminders when they open the app, but nothing
            is pushed to their phone. Challenge and result notifications are unaffected.
          </p>
          <ul className="space-y-1 mb-2">
            {rows.map((r) => (
              <li key={r.label} className="text-xs font-[Azeret_Mono] flex items-center gap-2">
                <span className={r.ok ? 'text-[#22C55E]' : 'text-[#EF4444]'}>{r.ok ? '✓' : '✗'}</span>
                <span className="text-[#9CA3AF]">{r.label}</span>
              </li>
            ))}
          </ul>
          <p className="text-[#9CA3AF] text-xs font-[Barlow]">
            See SETUP.md for how to set these. Only booleans are read here — the service role key
            itself is never sent to the browser.
          </p>
        </>
      )}
    </GlassCard>
  );
}

function SettingsTab({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const qc = useQueryClient();
  const { data: settings } = useQuery<LeagueSettings>({
    queryKey: ['league-settings'],
    queryFn: async () => {
      const { data, error } = await supabase.from('league_settings').select('*').single();
      if (error) throw error;
      return data!;
    },
  });

  const [edits, setEdits] = useState<Partial<SettingsFormState>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');

  if (!settings) return <div className="text-center py-12 text-[#9CA3AF] font-[Barlow]">Loading settings…</div>;

  const form: SettingsFormState = {
    min_race: edits.min_race ?? settings.min_race,
    challenge_range: edits.challenge_range ?? settings.challenge_range,
    cooldown_hours: edits.cooldown_hours ?? settings.cooldown_hours,
    challenge_expiry_days: edits.challenge_expiry_days ?? settings.challenge_expiry_days,
    challenge_response_hours: edits.challenge_response_hours ?? settings.challenge_response_hours,
    match_play_days: edits.match_play_days ?? settings.match_play_days,
    challenge_weekly_limit: edits.challenge_weekly_limit ?? settings.challenge_weekly_limit,
    first_challenge_range: edits.first_challenge_range ?? settings.first_challenge_range,
  };

  const set = (key: keyof SettingsFormState, val: number | '') => {
    setEdits((current) => ({ ...current, [key]: val }));
    setSaved(false);
  };

  const hasBlankField = Object.values(form).some((value) => value === '');
  const isDirty = Object.entries(form).some(([key, value]) => (
    value !== settings[key as keyof SettingsFormState]
  ));

  const handleSave = async () => {
    if (!isDirty || hasBlankField) return;
    if (!window.confirm('Save these league rule changes?')) return;
    setSaving(true);
    setSaveError('');
    // Asking for the row back is the only way to see a refusal: RLS lets only a
    // super admin write settings, and it refuses by matching no rows rather than
    // by raising an error, which this used to report as "Saved".
    const payload = {
      min_race: Number(form.min_race),
      challenge_range: Number(form.challenge_range),
      cooldown_hours: Number(form.cooldown_hours),
      challenge_expiry_days: Number(form.challenge_expiry_days),
      challenge_response_hours: Number(form.challenge_response_hours),
      match_play_days: Number(form.match_play_days),
      challenge_weekly_limit: Number(form.challenge_weekly_limit),
      first_challenge_range: Number(form.first_challenge_range),
    };
    const { data, error } = await supabase.from('league_settings')
      .update(payload).eq('id', settings.id).select('id');
    setSaving(false);
    if (error) {
      // These values drive every rule check in the app. Reporting success on a
      // failed write would leave the admin believing the league runs on numbers
      // it does not.
      setSaveError(failureMessage("Could not save", error.message));
      return;
    }
    if (!data?.length) {
      setSaveError('Not saved. Only a super admin can change league rules.');
      return;
    }
    setEdits({});
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
    qc.invalidateQueries({ queryKey: ['league-settings'] });
    qc.invalidateQueries({ queryKey: ['admin-league-settings'] });
  };

  return (
    <div className="space-y-4">
      <PushDeliveryStatus />
      <GlassCard className="p-4">
        <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-1">League Rules</h2>
        {RULE_FIELDS.map((field) => (
          <SettingsField
            key={field.key}
            label={field.label}
            value={form[field.key]}
            onChange={(value) => set(field.key, value)}
            unit={field.unit}
            min={field.min}
            disabled={!isSuperAdmin}
          />
        ))}
      </GlassCard>
      {hasBlankField && (
        <p className="text-[#EF4444] text-xs font-[Barlow] px-1">Fill in every setting before saving.</p>
      )}
      {saveError && (
        <p className="text-[#EF4444] text-xs font-[Barlow] px-1">{saveError}</p>
      )}
      {isSuperAdmin ? (
        <Button variant="primary" fullWidth loading={saving} disabled={!isDirty || hasBlankField} onClick={handleSave}>
          {saved ? '✓ Saved' : 'Save Settings'}
        </Button>
      ) : (
        <p className="text-[#9CA3AF] text-xs font-[Barlow] text-center">Only a super admin can change league rules.</p>
      )}
    </div>
  );
}

// ─── Audit ───────────────────────────────────────────────────────────────────

function AuditTab() {
  const { data: events = [] } = useQuery<AuditEvent[]>({
    queryKey: ['audit-events'],
    queryFn: async () => {
      const { data, error } = await supabase.from('audit_events').select('*').order('created_at', { ascending: false }).limit(30);
      if (error) throw error;
      return data ?? [];
    },
  });

  if (events.length === 0) return <div className="text-center py-12 text-[#9CA3AF] font-[Barlow]">No audit events yet.</div>;

  return (
    <div className="space-y-2">
      {events.map((e) => (
        <GlassCard key={e.id} className="p-3">
          <div className="flex items-center justify-between mb-1">
            <span className="font-[Barlow] font-semibold text-sm text-[#E8E2D6]">{e.action}</span>
            <span className="text-[#9CA3AF] text-xs font-[Barlow]">{formatDistanceToNow(e.created_at)}</span>
          </div>
          {e.target_type && (
            <div className="text-[#9CA3AF] text-xs font-[Barlow]">{e.target_type}: {e.target_id?.slice(0, 8)}…</div>
          )}
        </GlassCard>
      ))}
    </div>
  );
}
