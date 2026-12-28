import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { failureMessage } from '../../lib/humanError';
import { GlassCard } from '../GlassCard';
import { Button } from '../Button';
import type { LeagueSettings } from '../../types/database';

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

export default function SettingsTab({ isSuperAdmin }: { isSuperAdmin: boolean }) {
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
