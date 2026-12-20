const BARE_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

/**
 * Formats an ISO timestamp or bare YYYY-MM-DD date into a compact localized date (e.g. "Dec 20").
 * Bare YYYY-MM-DD strings are parsed as local calendar dates to prevent UTC midnight day-shifts.
 */
export function formatShortDate(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  const bareMatch = trimmed.match(BARE_DATE_RE);
  const d = bareMatch
    ? new Date(Number(bareMatch[1]), Number(bareMatch[2]) - 1, Number(bareMatch[3]))
    : new Date(trimmed);

  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function getInitials(name: string, fallback = 'W'): string {
  return (
    (name || fallback)
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || fallback
  );
}
