import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import { formatDate } from '../../utils/time';
import { fetchTreasurySnapshot, formatCents, ledgerSignFor } from '../../lib/treasury';

// ─── Treasury ────────────────────────────────────────────────────────────────

export default function TreasuryTab({ isSuperAdmin }: { isSuperAdmin: boolean }) {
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
