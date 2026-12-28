export interface MatchCalendarEvent {
  id: string;
  player1Name: string;
  player2Name: string;
  discipline: string;
  raceLength: number;
  venue: string;
  scheduledAt: string;
  durationMinutes?: number;
  url?: string;
}

/**
 * Escapes RFC 5545 TEXT values: backslash, semicolon, comma, and newlines.
 */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Formats a Date (or ISO string) as an RFC 5545 UTC timestamp: YYYYMMDDTHHMMSSZ.
 */
export function formatIcsUtcDate(input: Date | string): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid match scheduled_at timestamp: ${String(input)}`);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  );
}

/**
 * Builds an RFC 5545 iCalendar (.ics) payload for a locked-in scheduled match.
 */
export function buildMatchIcs(
  event: MatchCalendarEvent,
  now: Date = new Date(),
): string {
  const start = new Date(event.scheduledAt);
  if (Number.isNaN(start.getTime())) {
    throw new Error(`Invalid match scheduled_at timestamp: ${event.scheduledAt}`);
  }
  const durationMs = Math.max(15, event.durationMinutes ?? 90) * 60_000;
  const end = new Date(start.getTime() + durationMs);

  const matchUrl = event.url ?? `https://toc.monster/match/${event.id}`;
  const summary = `TOC Match: ${event.player1Name} vs ${event.player2Name} (${event.discipline})`;
  const description = [
    `Top of the Capital Ladder Match`,
    `${event.player1Name} vs ${event.player2Name}`,
    `${event.discipline} · Race to ${event.raceLength}`,
    `Venue: ${event.venue}`,
    `Match fee: $5 per player`,
    `Details: ${matchUrl}`,
  ].join('\n');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TOC.Monster//Top of the Capital//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:match-${event.id}@toc.monster`,
    `DTSTAMP:${formatIcsUtcDate(now)}`,
    `DTSTART:${formatIcsUtcDate(start)}`,
    `DTEND:${formatIcsUtcDate(end)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `LOCATION:${escapeIcsText(event.venue)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `URL:${matchUrl}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT60M',
    `DESCRIPTION:${escapeIcsText(`TOC match starts in 1 hour at ${event.venue}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}

export function matchIcsFilename(event: Pick<MatchCalendarEvent, 'discipline' | 'scheduledAt'>): string {
  const slug = event.discipline.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const d = new Date(event.scheduledAt);
  const datePart = Number.isNaN(d.getTime())
    ? 'match'
    : `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  return `toc-match-${slug || 'ladder'}-${datePart}.ics`;
}

export function downloadMatchIcs(event: MatchCalendarEvent): void {
  const ics = buildMatchIcs(event);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = matchIcsFilename(event);
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    URL.revokeObjectURL(url);
  }
}
