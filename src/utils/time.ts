import * as XLSX from 'xlsx';
import type { PauseInterval, RunningTimer, TimeEntry } from '../types';

export function formatTimerDisplay(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((v) => String(v).padStart(2, '0')).join(':');
}

export function formatDurationCompact(totalSeconds: number): string {
  const hours = Math.max(0, totalSeconds) / 3600;
  return `${hours.toFixed(2).replace('.', ',')} Std.`;
}

export function formatDurationHoursNumber(totalSeconds: number): string {
  const hours = Math.max(0, totalSeconds) / 3600;
  return hours.toFixed(2).replace('.', ',');
}

export function formatSignedHours(hours: number): string {
  const sign = hours > 0.004 ? '+' : hours < -0.004 ? '-' : '';
  return `${sign}${Math.abs(hours).toFixed(2).replace('.', ',')} Std.`;
}

export function formatMinutesCompact(totalSeconds: number): string {
  const mins = Math.max(0, Math.round(totalSeconds / 60));
  if (mins === 0 && totalSeconds > 0) return '< 1 Min.';
  return `${mins} Min.`;
}

export function formatTimeOfDay(timestampMs: number): string {
  return new Intl.DateTimeFormat('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestampMs));
}

export function formatPauseIntervalsSummary(pauses?: PauseInterval[]): string {
  if (!pauses || pauses.length === 0) return '';
  return pauses
    .map(
      (p) =>
        `${formatTimeOfDay(p.startTime)}–${formatTimeOfDay(p.endTime)} (${formatMinutesCompact(p.durationSeconds)})`,
    )
    .join(', ');
}

export function getTimerElapsedSeconds(timer: RunningTimer, nowMs: number): number {
  const effectiveNow = timer.isPaused && timer.pausedAt ? timer.pausedAt : nowMs;
  const activeMs = Math.max(0, effectiveNow - timer.startTime - timer.accumulatedPausedMs);
  return Math.floor(activeMs / 1000);
}

export function getTimerPausedSeconds(timer: RunningTimer, nowMs: number): number {
  const ongoingPauseMs =
    timer.isPaused && timer.pausedAt ? Math.max(0, nowMs - timer.pausedAt) : 0;
  return Math.floor((timer.accumulatedPausedMs + ongoingPauseMs) / 1000);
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

export function formatDayShort(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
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
    'Dauer (Std.)',
    'Pause (Std.)',
    'Pausenzeiten',
    'Projekt',
    'Kategorie',
    'Kommentar',
  ];
  const escapeCsv = (value: string) => `"${value.replaceAll('"', '""')}"`;

  const rows = entries.map((entry) => {
    const dateStr = new Intl.DateTimeFormat('de-DE').format(new Date(entry.startTime));
    const startStr = formatTimeOfDay(entry.startTime);
    const endStr = formatTimeOfDay(entry.endTime);
    const hoursStr = (entry.durationSeconds / 3600).toFixed(2).replace('.', ',');
    const pauseSeconds = entry.totalPauseSeconds || 0;
    const pauseHoursStr = pauseSeconds > 0 ? (pauseSeconds / 3600).toFixed(2).replace('.', ',') : '0,00';
    const pauseDetails = formatPauseIntervalsSummary(entry.pauses);
    return [
      escapeCsv(dateStr),
      escapeCsv(startStr),
      escapeCsv(endStr),
      escapeCsv(hoursStr),
      escapeCsv(pauseHoursStr),
      escapeCsv(pauseDetails),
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

export function exportEntriesToExcel(entries: TimeEntry[]): void {
  const rows = entries.map((entry) => {
    const pauseSeconds = entry.totalPauseSeconds || 0;
    return {
      Datum: new Intl.DateTimeFormat('de-DE').format(new Date(entry.startTime)),
      Start: formatTimeOfDay(entry.startTime),
      Ende: formatTimeOfDay(entry.endTime),
      'Dauer (Std.)': Number((entry.durationSeconds / 3600).toFixed(2)),
      'Pause (Std.)': Number((pauseSeconds / 3600).toFixed(2)),
      Pausenzeiten: formatPauseIntervalsSummary(entry.pauses),
      Projekt: entry.projectName || 'Ohne Projekt',
      Kategorie: entry.categoryName || '',
      Kommentar: entry.note || '',
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 12 },
    { wch: 8 },
    { wch: 8 },
    { wch: 13 },
    { wch: 13 },
    { wch: 28 },
    { wch: 24 },
    { wch: 18 },
    { wch: 48 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Gebuchte Zeiten');
  XLSX.writeFile(workbook, `zeitwerk-export-${getDayKey(Date.now())}.xlsx`);
}
