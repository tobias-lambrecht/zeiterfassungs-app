import type { TimeEntry } from '../types';

export function formatTimerDisplay(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((v) => String(v).padStart(2, '0')).join(':');
}

export function formatDurationCompact(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  if (hours > 0) {
    return `${hours} Std. ${String(minutes).padStart(2, '0')} Min.`;
  }
  if (minutes > 0) {
    return `${minutes} Min. ${String(seconds).padStart(2, '0')} Sek.`;
  }
  return `${seconds} Sek.`;
}

export function formatTimeOfDay(timestampMs: number): string {
  return new Intl.DateTimeFormat('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestampMs));
}

export function getDayKey(timestampMs: number): string {
  const d = new Date(timestampMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDayHeading(dayKey: string): string {
  const todayKey = getDayKey(Date.now());
  const yesterdayKey = getDayKey(Date.now() - 86_400_000);
  if (dayKey === todayKey) return 'Heute';
  if (dayKey === yesterdayKey) return 'Gestern';

  const [y, m, d] = dayKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function isSameDay(timestampMs: number, referenceMs = Date.now()): boolean {
  return getDayKey(timestampMs) === getDayKey(referenceMs);
}

export function isInCurrentWeek(timestampMs: number, referenceMs = Date.now()): boolean {
  const ref = new Date(referenceMs);
  const dayOfWeek = (ref.getDay() + 6) % 7; // Monday = 0
  const startOfWeek = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - dayOfWeek);
  startOfWeek.setHours(0, 0, 0, 0);
  return timestampMs >= startOfWeek.getTime();
}

export function exportEntriesToCsv(entries: TimeEntry[]): void {
  const header = [
    'Datum',
    'Start',
    'Ende',
    'Dauer (Minuten)',
    'Dauer (HH:MM:SS)',
    'Projekt',
    'Kategorie',
    'Kommentar',
  ];
  const escapeCsv = (value: string) => `"${value.replaceAll('"', '""')}"`;

  const rows = entries.map((entry) => {
    const dateStr = new Intl.DateTimeFormat('de-DE').format(new Date(entry.startTime));
    const startStr = formatTimeOfDay(entry.startTime);
    const endStr = formatTimeOfDay(entry.endTime);
    const minutesStr = (entry.durationSeconds / 60).toFixed(2).replace('.', ',');
    const hmsStr = formatTimerDisplay(entry.durationSeconds);
    return [
      escapeCsv(dateStr),
      escapeCsv(startStr),
      escapeCsv(endStr),
      escapeCsv(minutesStr),
      escapeCsv(hmsStr),
      escapeCsv(entry.projectName || 'Ohne Projekt'),
      escapeCsv(entry.categoryName || ''),
      escapeCsv(entry.note || ''),
    ].join(';');
  });

  const csvContent = '\uFEFF' + [header.join(';'), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zeitwerk-export-${getDayKey(Date.now())}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
