import type { QueryClient, QueryKey } from '@tanstack/react-query';

export const OFFLINE_CACHE_STORAGE_KEY = 'toc.offline.queryCache.v1';
export const OFFLINE_CACHE_VERSION = 1;
export const OFFLINE_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
export const OFFLINE_CACHE_MAX_BYTES = 1_500_000; // ~1.5 MB safety ceiling
const PERSIST_DEBOUNCE_MS = 500;

interface PersistedEntry {
  queryKey: QueryKey;
  data: unknown;
  dataUpdatedAt: number;
}

interface PersistedCachePayload {
  version: number;
  savedAt: number;
  entries: PersistedEntry[];
}

/**
 * Only non-sensitive public read queries belong in localStorage.
 * Private member data (notifications, treasury, admin queues, pending
 * challenges, or member-only activity items) must NEVER be persisted here.
 */
export function isPersistableQueryKey(queryKey: QueryKey): boolean {
  if (!Array.isArray(queryKey) || queryKey.length === 0) return false;
  const head = queryKey[0];
  if (head === 'rankings') return true;
  if (head === 'league-settings') return true;
  if (head === 'active-challenge-player-ids') return true;
  if (head === 'matches' && (queryKey[1] === 'public-preview' || queryKey[1] === 'league')) {
    return true;
  }
  return false;
}

export function hydrateQueryClient(
  queryClient: QueryClient,
  storage: Pick<Storage, 'getItem' | 'removeItem'> | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined,
  now = Date.now(),
): number {
  if (!storage) return 0;
  try {
    const raw = storage.getItem(OFFLINE_CACHE_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Partial<PersistedCachePayload>;
    if (parsed.version !== OFFLINE_CACHE_VERSION || !Array.isArray(parsed.entries)) {
      storage.removeItem(OFFLINE_CACHE_STORAGE_KEY);
      return 0;
    }

    let hydrated = 0;
    for (const entry of parsed.entries) {
      if (!entry || !Array.isArray(entry.queryKey) || !isPersistableQueryKey(entry.queryKey)) {
        continue;
      }
      if (typeof entry.dataUpdatedAt !== 'number' || now - entry.dataUpdatedAt > OFFLINE_CACHE_MAX_AGE_MS) {
        continue;
      }
      if (entry.data === undefined) continue;
      // Only fill empty slots so fresh in-memory data is never overwritten.
      if (queryClient.getQueryData(entry.queryKey) === undefined) {
        queryClient.setQueryData(entry.queryKey, entry.data, {
          updatedAt: entry.dataUpdatedAt,
        });
        hydrated += 1;
      }
    }
    return hydrated;
  } catch {
    // Corrupt JSON or blocked storage (Safari private mode) — fail silently.
    return 0;
  }
}

export function persistQueryClientSnapshot(
  queryClient: QueryClient,
  storage: Pick<Storage, 'setItem'> | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined,
  now = Date.now(),
): boolean {
  if (!storage) return false;
  try {
    const entries: PersistedEntry[] = [];
    for (const query of queryClient.getQueryCache().getAll()) {
      if (query.state.status !== 'success') continue;
      if (query.state.data === undefined) continue;
      if (!isPersistableQueryKey(query.queryKey)) continue;
      if (now - query.state.dataUpdatedAt > OFFLINE_CACHE_MAX_AGE_MS) continue;
      entries.push({
        queryKey: query.queryKey,
        data: query.state.data,
        dataUpdatedAt: query.state.dataUpdatedAt,
      });
    }

    const payload: PersistedCachePayload = {
      version: OFFLINE_CACHE_VERSION,
      savedAt: now,
      entries,
    };
    const serialized = JSON.stringify(payload);
    if (serialized.length > OFFLINE_CACHE_MAX_BYTES) return false;

    storage.setItem(OFFLINE_CACHE_STORAGE_KEY, serialized);
    return true;
  } catch {
    return false;
  }
}

export function attachOfflineQueryPersistence(
  queryClient: QueryClient,
  storage: Pick<Storage, 'setItem'> | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined,
): () => void {
  if (!storage) return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;

  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated') return;
    if (!isPersistableQueryKey(event.query.queryKey)) return;
    if (event.query.state.status !== 'success') return;

    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      persistQueryClientSnapshot(queryClient, storage);
    }, PERSIST_DEBOUNCE_MS);
  });

  return () => {
    if (timer !== null) clearTimeout(timer);
    unsubscribe();
  };
}

export function clearOfflineQueryCache(
  storage: Pick<Storage, 'removeItem'> | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined,
): void {
  if (!storage) return;
  try {
    storage.removeItem(OFFLINE_CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
