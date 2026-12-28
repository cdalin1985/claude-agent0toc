import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import { Badge } from '../Badge';
import { QueryError } from '../QueryError';
import { formatDate } from '../../utils/time';
import type { Match, Player } from '../../types/database';

// ─── Disputes ────────────────────────────────────────────────────────────────

export default function DisputesTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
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
