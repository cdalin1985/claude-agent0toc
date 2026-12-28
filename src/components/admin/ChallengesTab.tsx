import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import { Badge } from '../Badge';
import { QueryError } from '../QueryError';
import { formatDate, formatTimeUntil } from '../../utils/time';
import type { Challenge, Player } from '../../types/database';

type ChallengeRow = Challenge & { match_id: string | null };

// ─── Active Challenges ────────────────────────────────────────────────────────

export default function ChallengesTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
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
