import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { failureMessage } from '../../lib/humanError';
import { useLeagueSettings } from '../../hooks/useLeagueSettings';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import { Badge } from '../Badge';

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

export default function Rank1Tab({ isSuperAdmin }: { isSuperAdmin: boolean }) {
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
