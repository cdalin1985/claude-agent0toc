import { useState } from 'react';
import { ArrowUp, ArrowDown } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { failureMessage } from '../../lib/humanError';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import { Badge } from '../Badge';
import { QueryError } from '../QueryError';

type RankRow = { id: string; player_id: string; position: number; full_name: string; is_active: boolean };

// ─── Rankings Editor ──────────────────────────────────────────────────────────

export default function RankingsTab({ qc }: { qc: ReturnType<typeof useQueryClient> }) {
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
