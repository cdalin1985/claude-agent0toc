import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { GlassCard } from '../GlassCard';
import { formatDistanceToNow } from '../../utils/time';
import type { AuditEvent } from '../../types/database';

// ─── Audit ───────────────────────────────────────────────────────────────────

export default function AuditTab() {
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
