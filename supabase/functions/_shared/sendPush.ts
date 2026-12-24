import webpush from 'npm:web-push@3.6.7';

type PushRow = { endpoint: string; subscription: webpush.PushSubscription };
type QueryError = { message: string } | null;

type PrefsRow = { push_enabled?: boolean } | null;

type SupabaseLike = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => PromiseLike<{ data: PushRow[] | null; error: QueryError }> & {
        maybeSingle: () => Promise<{ data: PrefsRow; error: QueryError }>;
      };
    };
    delete: () => {
      eq: (column: string, value: string) => {
        eq: (column: string, value: string) => PromiseLike<{ error: QueryError }>;
      };
    };
  };
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: QueryError }>;
};

/**
 * Whether this player wants this push.
 *
 * Two gates: push_enabled is the master switch, and the per-category preference
 * is asked via player_accepts_notification — the SAME function the notifications
 * insert trigger uses, so a muted category cannot be silent in the app and still
 * buzz the phone.
 *
 * Every failure path returns true. Silence must never be the consequence of a
 * lookup problem; the worst case of getting this wrong is one unwanted push,
 * against the alternative of a player missing a challenge entirely.
 */
async function playerWantsPush(
  supabase: SupabaseLike,
  playerId: string,
  notificationType?: string,
): Promise<boolean> {
  const { data: prefs, error: prefsError } = await supabase
    .from('player_preferences')
    .select('push_enabled')
    .eq('player_id', playerId)
    .maybeSingle();

  if (prefsError) {
    console.error(`[push] could not read preferences for player ${playerId}, sending anyway: ${prefsError.message}`);
    return true;
  }
  if (prefs && prefs.push_enabled === false) {
    console.info(`[push] player ${playerId} has push switched off — skipped.`);
    return false;
  }

  if (!notificationType) return true;

  const { data: accepts, error: acceptsError } = await supabase
    .rpc('player_accepts_notification', { p_player_id: playerId, p_type: notificationType });
  if (acceptsError) {
    console.error(`[push] preference check failed for player ${playerId}, sending anyway: ${acceptsError.message}`);
    return true;
  }
  if (accepts === false) {
    console.info(`[push] player ${playerId} has ${notificationType} muted — skipped.`);
    return false;
  }
  return true;
}

/**
 * Resolves VAPID credentials, or null (having logged why) when they are unusable.
 *
 * VAPID_SUBJECT is accepted as a bare email or as an already-prefixed
 * mailto:/https: value. Blindly prepending "mailto:" produced "mailto:undefined"
 * when the variable was unset, which web-push rejects — and because the caller
 * swallowed everything, that looked identical to a successful send.
 */
function normalizeVapidSubject(raw: string): string {
  const trimmed = raw.trim();
  if (/^(mailto:|https?:)/i.test(trimmed)) return trimmed;
  return trimmed.includes('@') ? `mailto:${trimmed}` : `https://${trimmed}`;
}

function vapidDetails(): { subject: string; publicKey: string; privateKey: string } | null {
  const rawSubject = (Deno.env.get('VAPID_SUBJECT') ?? '').trim();
  const publicKey = (Deno.env.get('VAPID_PUBLIC_KEY') ?? '').trim();
  const privateKey = (Deno.env.get('VAPID_PRIVATE_KEY') ?? '').trim();

  const missing = [
    rawSubject ? null : 'VAPID_SUBJECT',
    publicKey ? null : 'VAPID_PUBLIC_KEY',
    privateKey ? null : 'VAPID_PRIVATE_KEY',
  ].filter((name): name is string => name !== null);

  if (missing.length > 0) {
    console.error(`[push] NOT CONFIGURED — missing ${missing.join(', ')}. No notification was sent.`);
    return null;
  }

  const subject = normalizeVapidSubject(rawSubject);
  return { subject, publicKey, privateKey };
}

/**
 * Best-effort push delivery, to every device the player has subscribed.
 *
 * Push must never break the operation that triggered it, so this still never
 * throws. But every exit path now logs: a silent failure is indistinguishable
 * from a successful delivery, which is how this could run misconfigured
 * indefinitely while appearing to work.
 */
export async function sendPush(
  supabase: SupabaseLike,
  playerId: string,
  title: string,
  body: string,
  url: string,
  notificationType?: string,
): Promise<void> {
  try {
    if (!(await playerWantsPush(supabase, playerId, notificationType))) return;

    const { data: rows, error } = await supabase
      .from('push_subscriptions')
      .select('endpoint, subscription')
      .eq('player_id', playerId);

    if (error) {
      console.error(`[push] could not read subscriptions for player ${playerId}: ${error.message}`);
      return;
    }
    if (!rows?.length) {
      console.info(`[push] player ${playerId} has no push subscription — skipped.`);
      return;
    }

    const vapid = vapidDetails();
    if (!vapid) return;

    webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
    const payload = JSON.stringify({ title, body, url });
    // deliverToDevice handles its own failures, so one dead phone cannot stop
    // the player's other devices from being reached.
    await Promise.all(rows.map((row) => deliverToDevice(supabase, playerId, row, payload, title)));
  } catch (e) {
    console.error(`[push] delivery failed for player ${playerId}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Sends to one device, removing that device alone if its browser is gone. */
async function deliverToDevice(
  supabase: SupabaseLike,
  playerId: string,
  row: PushRow,
  payload: string,
  title: string,
): Promise<void> {
  try {
    await webpush.sendNotification(row.subscription, payload);
    console.info(`[push] delivered to player ${playerId}: ${title}`);
  } catch (e) {
    const err = e as { statusCode?: number; body?: string; message?: string };

    // 404/410 mean the browser has discarded this subscription. Retaining it
    // guarantees a failure on every future send, so drop it -- by endpoint, so
    // the player's other devices stay subscribed.
    if (err.statusCode === 404 || err.statusCode === 410) {
      console.warn(`[push] a subscription for player ${playerId} is gone (${err.statusCode}) — removing it.`);
      const { error: deleteError } = await supabase
        .from('push_subscriptions')
        .delete()
        .eq('player_id', playerId)
        .eq('endpoint', row.endpoint);
      if (deleteError) console.error(`[push] failed to remove dead subscription for ${playerId}: ${deleteError.message}`);
      return;
    }

    console.error(
      `[push] delivery failed for player ${playerId} (status ${err.statusCode ?? 'none'}): ${err.body ?? err.message ?? String(e)}`,
    );
  }
}
