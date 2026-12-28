import { useState } from 'react';
import { motion } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { Bell, BellOff, Swords, Clock, Trophy } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { usePushNotifications } from '../../hooks/usePushNotifications';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import { ToggleRow } from './ToggleRow';
import type { Player, PlayerPreferences } from '../../types/database';

export type BooleanPreferenceKey = Exclude<keyof PlayerPreferences, 'player_id' | 'updated_at'>;

interface NotificationsPushCardProps {
  player: Player | null;
  prefs: PlayerPreferences | null;
  prefsSupported: boolean | null;
  prefsError: string;
  setPreference: (key: BooleanPreferenceKey, value: boolean) => void;
}

export function NotificationsPushCard({
  player,
  prefs,
  prefsSupported,
  prefsError,
  setPreference,
}: NotificationsPushCardProps) {
  const {
    supported: pushSupported,
    subscribed: pushSubscribed,
    permission: pushPermission,
    loading: pushLoading,
    error: pushError,
    subscribe: pushSubscribe,
    unsubscribe: pushUnsubscribe,
  } = usePushNotifications();
  const [testingPush, setTestingPush] = useState(false);
  const [pushTestResult, setPushTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Reports what actually happened rather than a boolean: not configured, not
  // subscribed, key-pair mismatch, expired subscription, or delivered. A member
  // who taps this and reads "your VAPID keys do not match" can hand an admin
  // something actionable; "it didn't work" cannot be acted on by anyone.
  const runPushTest = async () => {
    setTestingPush(true);
    setPushTestResult(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setPushTestResult({ ok: false, message: 'Your sign-in expired. Sign in again and retry.' });
        return;
      }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/send-test-push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      });
      const body = await res.json().catch(() => ({})) as { ok?: boolean; message?: string; error?: string };
      setPushTestResult({
        ok: Boolean(body.ok),
        message: body.message ?? body.error ?? 'Could not run the test. Try again.',
      });
    } catch {
      setPushTestResult({ ok: false, message: 'Could not reach the league — check your connection and try again.' });
    } finally {
      setTestingPush(false);
    }
  };

  // Whether a match reminder will actually reach this phone.
  //
  // Turning push on does not mean every notification arrives. Challenges and
  // results are sent from edge functions over fetch and always work; the 24h
  // and 1h match reminders originate in pg_cron and need pg_net plus two app
  // settings. Where those are missing the reminder still lands in the app and
  // nothing buzzes -- which reads as push being unreliable rather than as a
  // gap in the league's setup. Saying so is the difference.
  //
  // Members get the capability flag only; the breakdown is admin-only.
  const { data: pushStatus } = useQuery<{ reminders_can_push?: boolean }>({
    queryKey: ['push-delivery-status-member'],
    enabled: pushSupported,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('push_delivery_status');
      if (error) throw error;
      return (data as { reminders_can_push?: boolean } | null) ?? {};
    },
  });
  // Absent or still loading is treated as "fine": a failed status read must not
  // put a warning under a feature that may well be working.
  const remindersCanPush = pushStatus?.reminders_can_push !== false;

  return (
    <>
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 }}>
        <GlassCard className="p-5">
          <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-3">Device Notifications</h2>

          {!pushSupported && (
            <div className="flex items-start gap-3 py-2 text-xs font-[Barlow] text-[#9CA3AF]">
              <BellOff size={18} aria-hidden="true" className="text-[#9CA3AF] shrink-0 mt-0.5" />
              <p>
                Push notifications aren&rsquo;t available in this browser tab. On iPhone, open{' '}
                <span className="text-[#E8E2D6]">toc.monster</span> in Safari, tap{' '}
                <strong className="text-[#E8E2D6]">Share → Add to Home Screen</strong>, and open the installed app to enable phone alerts.
              </p>
            </div>
          )}

          {pushSupported && (
            <div className="flex items-center justify-between py-3">
              <div className="flex items-center gap-3">
                {pushSubscribed ? <Bell size={18} className="text-[#9CA3AF]" /> : <BellOff size={18} className="text-[#9CA3AF]" />}
                <div>
                  <div className="font-[Barlow] font-medium text-[#E8E2D6] text-sm">Push Notifications</div>
                  <div className="text-[#9CA3AF] text-xs font-[Barlow]">
                    {pushPermission === 'denied'
                      ? 'Blocked in browser settings'
                      : pushSubscribed
                        ? (remindersCanPush ? 'Challenges, results & match reminders' : 'Challenges and results')
                        : 'Get notified when action is needed'}
                  </div>
                  {pushSubscribed && !remindersCanPush && (
                    <div className="text-[#F59E0B] text-xs font-[Barlow] mt-1 max-w-[15rem]">
                      Match reminders show in the app but won&rsquo;t buzz your phone yet.
                    </div>
                  )}
                  {pushError && (
                    <div role="alert" className="text-[#EF4444] text-xs font-[Barlow] mt-1 max-w-[15rem]">
                      {pushError}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={pushSubscribed}
                aria-label="Push Notifications"
                onClick={pushSubscribed ? pushUnsubscribe : pushSubscribe}
                disabled={pushLoading || pushPermission === 'denied'}
                className={`w-12 h-6 rounded-full transition-colors relative disabled:opacity-40 ${pushSubscribed ? 'bg-[#C62828]' : 'bg-[#333]'}`}
              >
                <div className={`w-5 h-5 rounded-full bg-white absolute top-0.5 transition-transform ${pushSubscribed ? 'translate-x-6' : 'translate-x-0.5'}`} />
              </button>
            </div>
          )}

          {/* Whether push actually reaches THIS handset is the one link no
              server-side check can prove: sendPush looks for a subscription
              before it ever touches the VAPID keys, so a mismatched key pair
              stays invisible until a real reminder fails to arrive. One tap
              settles it, and names the reason when it does not work. */}
          {pushSupported && pushSubscribed && (
            <div className="py-3 border-t border-white/5">
              <div className="flex items-center justify-between gap-3">
                <div className="text-[#9CA3AF] text-xs font-[Barlow] max-w-[15rem]">
                  Not sure it works? Send yourself one now.
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={testingPush}
                  onClick={runPushTest}
                >
                  Send test
                </Button>
              </div>
              {pushTestResult && (
                <div
                  role="status"
                  className={`text-xs font-[Barlow] mt-2 ${pushTestResult.ok ? 'text-[#10B981]' : 'text-[#F59E0B]'}`}
                >
                  {pushTestResult.message}
                </div>
              )}
            </div>
          )}
        </GlassCard>
      </motion.div>

      {/* Notifications — these are enforced server-side by a trigger on the
          notifications table, so switching one off stops it everywhere, not just
          in this app's UI. */}
      {player && prefsSupported !== false && (
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
          <GlassCard className="p-5">
            <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-1">Notify Me About</h2>
            <p className="text-[#9CA3AF] text-xs font-[Barlow] mb-3">
              Forfeits, disputes and anything affecting your rank or the treasury always come through.
            </p>

            {prefsError && <p className="text-[#EF4444] text-xs font-[Barlow] mb-2">{prefsError}</p>}

            {!prefs ? (
              <div className="space-y-2">
                {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-10 rounded-lg" />)}
              </div>
            ) : (
              <>
                <ToggleRow
                  icon={<Swords size={18} />}
                  title="Challenges"
                  description="New challenges, replies and scheduling"
                  checked={prefs.notify_challenges}
                  onChange={(v) => setPreference('notify_challenges', v)}
                />
                <ToggleRow
                  icon={<Clock size={18} />}
                  title="Match Reminders"
                  description="A nudge before your match starts"
                  checked={prefs.notify_reminders}
                  onChange={(v) => setPreference('notify_reminders', v)}
                />
                <ToggleRow
                  icon={<Trophy size={18} />}
                  title="Results"
                  description="Submitted and confirmed match results"
                  checked={prefs.notify_results}
                  onChange={(v) => setPreference('notify_results', v)}
                />
                {/* "League Activity" was here. Nothing ever sends a push of
                    that type — no edge function emits one, so the preference
                    was read by nobody. A switch that changes nothing whichever
                    way you set it teaches members that this screen is
                    decorative, which makes the switches that DO work harder to
                    trust. The column and its branch in should_notify() are
                    left in place, so putting the row back is a one-line change
                    the day something actually sends activity pushes. */}
                <ToggleRow
                  icon={prefs.push_enabled ? <Bell size={18} /> : <BellOff size={18} />}
                  title="Send to My Phone"
                  description="Master switch for push notifications"
                  checked={prefs.push_enabled}
                  onChange={(v) => setPreference('push_enabled', v)}
                />
              </>
            )}
          </GlassCard>
        </motion.div>
      )}
    </>
  );
}
