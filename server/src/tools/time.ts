export function currentTime(timezone?: string): string {
  const now = new Date();
  const tz = timezone?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    const pretty = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'short',
    }).format(now);
    return `${pretty} (${tz}). ISO ${now.toISOString()}.`;
  } catch {
    throw new Error(`Unknown timezone "${tz}". Use an IANA name like America/New_York.`);
  }
}
