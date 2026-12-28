import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import { Badge } from '../Badge';
import { formatDate } from '../../utils/time';
import type { Match, Player } from '../../types/database';

// ─── Active Matches ───────────────────────────────────────────────────────────

export default function MatchesAdminTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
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
