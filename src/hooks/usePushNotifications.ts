import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { useAuthStore } from '../stores/authStore';
import type { Json } from '../types/database';

const VAPID_PUBLIC_KEY: string | undefined = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim() || undefined;

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  return new Uint8Array([...rawData].map((c) => c.charCodeAt(0))).buffer;
}

function arrayBuffersEqual(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const viewA = new Uint8Array(a);
  const viewB = new Uint8Array(b);
  for (let i = 0; i < viewA.length; i += 1) {
    if (viewA[i] !== viewB[i]) return false;
  }
  return true;
}

export function usePushNotifications() {
  const { player } = useAuthStore();
  // Read once on first render: these browser capabilities do not change while
  // the page is open, so there is no reason to set them from an effect.
  const [supported] = useState(
    () =>
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window &&
      !!VAPID_PUBLIC_KEY,
  );
  const [subscribed, setSubscribed] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>(
    () => ('Notification' in window ? Notification.permission : 'default'),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supported || !player || !VAPID_PUBLIC_KEY) return;
    let active = true;
    const desiredKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
    navigator.serviceWorker.ready
      .then(async (reg) => {
        const existing = await reg.pushManager.getSubscription();
        if (!existing) {
          if (active) setSubscribed(false);
          return;
        }
        // If the server rotated VAPID keys, an older browser subscription will
        // be rejected with 403 BadJwtToken until re-subscribed under the current key.
        const existingKey = existing.options?.applicationServerKey;
        if (existingKey && !arrayBuffersEqual(existingKey, desiredKey)) {
          if (active) setSubscribed(false);
          return;
        }
        // The browser holding a subscription does not mean the server sends to
        // it: another member may have signed in on this device, or the row may
        // have been pruned. Only a row for this player and this device counts.
        const { data, error: lookupError } = await supabase
          .from('push_subscriptions')
          .select('id')
          .eq('player_id', player.id)
          .eq('endpoint', existing.endpoint)
          .maybeSingle();
        // If the lookup itself fails, trust the browser rather than show "off".
        if (active) setSubscribed(lookupError ? true : !!data);
      })
      .catch(() => {
        /* ignore unsupported SW ready rejection */
      });
    return () => {
      active = false;
    };
  }, [supported, player]);

  const subscribe = async () => {
    if (!player || !supported || !VAPID_PUBLIC_KEY) return;
    setLoading(true);
    setError('');
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== 'granted') return;

      const reg = await navigator.serviceWorker.ready;
      const desiredKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        const existingKey = existing.options?.applicationServerKey;
        if (existingKey && !arrayBuffersEqual(existingKey, desiredKey)) {
          await existing.unsubscribe().catch(() => {});
          await supabase
            .from('push_subscriptions')
            .delete()
            .eq('player_id', player.id)
            .eq('endpoint', existing.endpoint);
        }
      }
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: desiredKey,
      });

      const { error: dbError } = await supabase.from('push_subscriptions').upsert(
        { player_id: player.id, subscription: sub.toJSON() as unknown as Json },
        { onConflict: 'player_id,endpoint' }
      );
      if (dbError) {
        await sub.unsubscribe().catch(() => {});
        setError('Could not save your push subscription. Please try again.');
        return;
      }
      setSubscribed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not enable push notifications.');
    } finally {
      setLoading(false);
    }
  };

  const unsubscribe = async () => {
    if (!player) return;
    setLoading(true);
    setError('');
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await sub.unsubscribe();
        // This device only: the player's other devices keep their pushes.
        const { error: dbError } = await supabase
          .from('push_subscriptions')
          .delete()
          .eq('player_id', player.id)
          .eq('endpoint', sub.endpoint);
        if (dbError) {
          setError('Turned off on this device, but could not clear server record. Try again.');
          return;
        }
      }
      setSubscribed(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not turn off push notifications.');
    } finally {
      setLoading(false);
    }
  };

  return { supported, subscribed, permission, loading, error, subscribe, unsubscribe };
}
