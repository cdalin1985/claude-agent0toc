export function formatDistanceToNow(dateString: string): string {
  const date = new Date(dateString);
  const now   = new Date();
  const diff  = now.getTime() - date.getTime();
  const mins  = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days  = Math.floor(diff / 86400000);

  if (mins < 1)   return 'just now';
  if (mins < 60)  return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7)   return `${days}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDateTime(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
}

export function formatDate(dateString: string): string {
  return new Date(dateString).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });
}

/** Local calendar date in YYYY-MM-DD for <input type="date" min={...}> (avoids UTC rollover after 5-6 PM MT). */
export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Human-readable countdown for future timestamps like challenge expires_at. */
export function formatTimeUntil(dateString: string): string {
  const diff = new Date(dateString).getTime() - Date.now();
  if (Number.isNaN(diff) || diff <= 0) return 'expired';
  const mins = Math.ceil(diff / 60000);
  if (mins < 60) return `in ${mins}m`;
  const hours = Math.round(diff / 3600000);
  if (hours < 48) return `in ${hours}h`;
  const days = Math.round(diff / 86400000);
  return `in ${days}d`;
}
