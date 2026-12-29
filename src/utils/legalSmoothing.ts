import * as XLSX from 'xlsx';
import type { Category, TimeEntry } from '../types';
import { formatDayShort, formatTimeOfDay, getDayKey } from './time';

export interface LegalSmoothingConfig {
  maxDailyHours: number; // default 10 (ArbZG §3)
  targetDailyHours: number; // default 8 (Regelarbeitszeit)
  minRestHours: number; // default 11 (ArbZG §5)
  allowWeekendWork: boolean; // default false (Mo–Fr; if true, Saturday allowed, Sunday still shifted)
}

export interface SmoothedDayRow {
  dayKey: string;
  isProjected: boolean;
  actualWorkSeconds: number;
  actualPauseSeconds: number;
  smoothedWorkSeconds: number;
  smoothedPauseSeconds: number;
  smoothedStartTime: number | null;
  smoothedEndTime: number | null;
  deltaSeconds: number; // actualWorkSeconds - smoothedWorkSeconds (positive = added to shadow buffer, negative = drawn from buffer)
  bufferAfterSeconds: number;
  adjustments: string[];
  entryCount: number;
}

export interface LegalSmoothingResult {
  config: LegalSmoothingConfig;
  categoryName: string;
  rows: SmoothedDayRow[];
  totalActualWorkSeconds: number;
  totalSmoothedWorkSeconds: number;
  openBufferSeconds: number; // remaining unallocated hours (0 when projection absorbs all)
  unprojectedBufferSeconds: number; // buffer at the end of actual recorded days before future projection
  adjustedDaysCount: number;
}

export function getCategorySmoothingConfig(category?: Category): LegalSmoothingConfig {
  const maxDailyHours =
    typeof category?.legalMaxDailyHours === 'number' &&
    category.legalMaxDailyHours >= 1 &&
    category.legalMaxDailyHours <= 10
      ? category.legalMaxDailyHours
      : 10;
  const rawTarget =
    typeof category?.legalTargetDailyHours === 'number' &&
    category.legalTargetDailyHours >= 1 &&
    category.legalTargetDailyHours <= 10
      ? category.legalTargetDailyHours
      : 8;
  const targetDailyHours = Math.min(rawTarget, maxDailyHours);
  const minRestHours =
    typeof category?.legalMinRestHours === 'number' &&
    category.legalMinRestHours >= 9 &&
    category.legalMinRestHours <= 24
      ? category.legalMinRestHours
      : 11;

  return {
    maxDailyHours,
    targetDailyHours,
    minRestHours,
    allowWeekendWork: Boolean(category?.legalAllowWeekendWork),
  };
}

/** Statutory minimum break in seconds per German ArbZG §4 */
export function getRequiredBreakSeconds(netWorkSeconds: number): number {
  if (netWorkSeconds > 9 * 3600) return 45 * 60;
  if (netWorkSeconds > 6 * 3600) return 30 * 60;
  return 0;
}

function parseDayKeyToLocalDate(dayKey: string): Date {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

function addDaysToKey(dayKey: string, deltaDays: number): string {
  const d = parseDayKeyToLocalDate(dayKey);
  d.setDate(d.getDate() + deltaDays);
  return getDayKey(d.getTime());
}

function isAllowedWorkday(dayKey: string, allowSaturday: boolean): boolean {
  const dow = parseDayKeyToLocalDate(dayKey).getDay(); // 0 = Sun, 6 = Sat
  if (dow === 0) return false;
  if (dow === 6 && !allowSaturday) return false;
  return true;
}

function buildDayTimestamp(dayKey: string, hour: number, minute = 0): number {
  const d = parseDayKeyToLocalDate(dayKey);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

export function computeLegalSmoothing(
  entries: TimeEntry[],
  category: Category | undefined,
  options: { projectCarryOver?: boolean } = {},
): LegalSmoothingResult {
  const { projectCarryOver = true } = options;
  const config = getCategorySmoothingConfig(category);
  const maxDailySec = Math.round(config.maxDailyHours * 3600);
  const targetDailySec = Math.round(config.targetDailyHours * 3600);
  const minRestMs = config.minRestHours * 3600 * 1000;

  // Group entries by calendar day
  interface DayBucket {
    workSeconds: number;
    pauseSeconds: number;
    earliestStart: number;
    entryCount: number;
  }

  const buckets = new Map<string, DayBucket>();
  for (const entry of entries) {
    const key = getDayKey(entry.startTime);
    const existing = buckets.get(key);
    if (existing) {
      existing.workSeconds += entry.durationSeconds;
      existing.pauseSeconds += entry.totalPauseSeconds || 0;
      existing.earliestStart = Math.min(existing.earliestStart, entry.startTime);
      existing.entryCount += 1;
    } else {
      buckets.set(key, {
        workSeconds: entry.durationSeconds,
        pauseSeconds: entry.totalPauseSeconds || 0,
        earliestStart: entry.startTime,
        entryCount: 1,
      });
    }
  }

  const sortedDayKeys = Array.from(buckets.keys()).sort();
  if (sortedDayKeys.length === 0) {
    return {
      config,
      categoryName: category?.name || 'Arbeitszeit',
      rows: [],
      totalActualWorkSeconds: 0,
      totalSmoothedWorkSeconds: 0,
      openBufferSeconds: 0,
      unprojectedBufferSeconds: 0,
      adjustedDaysCount: 0,
    };
  }

  const firstKey = sortedDayKeys[0];
  const lastKey = sortedDayKeys[sortedDayKeys.length - 1];

  const rows: SmoothedDayRow[] = [];
  let bufferSeconds = 0;
  let prevSmoothedEndMs: number | null = null;
  let currentKey = firstKey;

  // Walk every calendar day from first recorded day to last recorded day
  while (currentKey <= lastKey) {
    const bucket = buckets.get(currentKey);
    const actualWorkSec = bucket?.workSeconds || 0;
    const actualPauseSec = bucket?.pauseSeconds || 0;
    const workdayAllowed = isAllowedWorkday(currentKey, config.allowWeekendWork);

    // Skip empty days if there's no carry-over to distribute
    if (!bucket && (bufferSeconds <= 0 || !workdayAllowed)) {
      currentKey = addDaysToKey(currentKey, 1);
      continue;
    }

    const adjustments: string[] = [];
    let smoothedWorkSec = 0;

    if (!workdayAllowed) {
      // Sunday (or Saturday when weekend work disabled): move all actual work into shadow buffer
      if (actualWorkSec > 0) {
        bufferSeconds += actualWorkSec;
        const dow = parseDayKeyToLocalDate(currentKey).getDay();
        adjustments.push(
          dow === 0
            ? `Sonntagsarbeit (§9 ArbZG) ins Schattenkonto verschoben (+${(actualWorkSec / 3600).toFixed(2).replace('.', ',')} Std.)`
            : `Samstagsarbeit ins Schattenkonto verschoben (+${(actualWorkSec / 3600).toFixed(2).replace('.', ',')} Std.)`,
        );
      }
      rows.push({
        dayKey: currentKey,
        isProjected: false,
        actualWorkSeconds: actualWorkSec,
        actualPauseSeconds: actualPauseSec,
        smoothedWorkSeconds: 0,
        smoothedPauseSeconds: 0,
        smoothedStartTime: null,
        smoothedEndTime: null,
        deltaSeconds: actualWorkSec,
        bufferAfterSeconds: bufferSeconds,
        adjustments,
        entryCount: bucket?.entryCount || 0,
      });
      currentKey = addDaysToKey(currentKey, 1);
      continue;
    }

    // Allowed workday
    if (actualWorkSec > maxDailySec) {
      smoothedWorkSec = maxDailySec;
      const overflow = actualWorkSec - maxDailySec;
      bufferSeconds += overflow;
      adjustments.push(
        `Tageslimit ${config.maxDailyHours} Std. (§3 ArbZG): +${(overflow / 3600).toFixed(2).replace('.', ',')} Std. ins Schattenkonto`,
      );
    } else {
      smoothedWorkSec = actualWorkSec;
      // Draw from shadow buffer if available
      if (bufferSeconds > 0) {
        // Fill up to targetDailySec first; if actualWorkSec was 0, still fill up to targetDailySec (or maxDailySec if target == max)
        const fillCap = actualWorkSec > 0 ? Math.max(targetDailySec, actualWorkSec) : targetDailySec;
        const availableCapacity = Math.max(0, Math.min(maxDailySec, fillCap) - smoothedWorkSec);
        const drawn = Math.min(bufferSeconds, availableCapacity);
        if (drawn > 0) {
          smoothedWorkSec += drawn;
          bufferSeconds -= drawn;
          adjustments.push(
            `Übertrag aus Schattenkonto verbucht (-${(drawn / 3600).toFixed(2).replace('.', ',')} Std.)`,
          );
        }
      }
    }

    const requiredPauseSec = getRequiredBreakSeconds(smoothedWorkSec);
    const smoothedPauseSec = Math.max(actualPauseSec, requiredPauseSec);
    if (requiredPauseSec > actualPauseSec) {
      const addedMins = Math.round((requiredPauseSec - actualPauseSec) / 60);
      adjustments.push(
        `Pflichtpause §4 ArbZG ergänzt (+${addedMins} Min. → ${Math.round(smoothedPauseSec / 60)} Min.)`,
      );
    }

    let smoothedStart: number | null = null;
    let smoothedEnd: number | null = null;
    if (smoothedWorkSec > 0) {
      // Default to earliest actual start or 08:00 for carry-over-only days
      let proposedStart = bucket ? bucket.earliestStart : buildDayTimestamp(currentKey, 8, 0);
      // Enforce minimum rest period (ArbZG §5, default 11h)
      if (prevSmoothedEndMs !== null && proposedStart - prevSmoothedEndMs < minRestMs) {
        proposedStart = prevSmoothedEndMs + minRestMs;
        adjustments.push(
          `Ruhezeit ${config.minRestHours} Std. (§5 ArbZG) eingehalten → Start ${formatTimeOfDay(proposedStart)}`,
        );
      }
      smoothedStart = proposedStart;
      smoothedEnd = proposedStart + (smoothedWorkSec + smoothedPauseSec) * 1000;
      prevSmoothedEndMs = smoothedEnd;
    }

    rows.push({
      dayKey: currentKey,
      isProjected: false,
      actualWorkSeconds: actualWorkSec,
      actualPauseSeconds: actualPauseSec,
      smoothedWorkSeconds: smoothedWorkSec,
      smoothedPauseSeconds: smoothedPauseSec,
      smoothedStartTime: smoothedStart,
      smoothedEndTime: smoothedEnd,
      deltaSeconds: actualWorkSec - smoothedWorkSec,
      bufferAfterSeconds: bufferSeconds,
      adjustments,
      entryCount: bucket?.entryCount || 0,
    });

    currentKey = addDaysToKey(currentKey, 1);
  }

  const unprojectedBufferSeconds = bufferSeconds;

  // Optional projection of remaining carry-over buffer onto upcoming free workdays
  if (projectCarryOver && bufferSeconds > 0) {
    let safetyDays = 0;
    while (bufferSeconds > 0 && safetyDays < 90) {
      safetyDays += 1;
      if (!isAllowedWorkday(currentKey, config.allowWeekendWork)) {
        currentKey = addDaysToKey(currentKey, 1);
        continue;
      }

      const drawn = Math.min(bufferSeconds, targetDailySec);
      bufferSeconds -= drawn;
      const requiredPauseSec = getRequiredBreakSeconds(drawn);
      const adjustments = [
        `Geplanter Ausgleich aus Schattenkonto (-${(drawn / 3600).toFixed(2).replace('.', ',')} Std.)`,
      ];
      if (requiredPauseSec > 0) {
        adjustments.push(`Pflichtpause §4 ArbZG: ${Math.round(requiredPauseSec / 60)} Min.`);
      }

      let proposedStart = buildDayTimestamp(currentKey, 8, 0);
      if (prevSmoothedEndMs !== null && proposedStart - prevSmoothedEndMs < minRestMs) {
        proposedStart = prevSmoothedEndMs + minRestMs;
      }
      const smoothedEnd = proposedStart + (drawn + requiredPauseSec) * 1000;
      prevSmoothedEndMs = smoothedEnd;

      rows.push({
        dayKey: currentKey,
        isProjected: true,
        actualWorkSeconds: 0,
        actualPauseSeconds: 0,
        smoothedWorkSeconds: drawn,
        smoothedPauseSeconds: requiredPauseSec,
        smoothedStartTime: proposedStart,
        smoothedEndTime: smoothedEnd,
        deltaSeconds: -drawn,
        bufferAfterSeconds: bufferSeconds,
        adjustments,
        entryCount: 0,
      });

      currentKey = addDaysToKey(currentKey, 1);
    }
  }

  const totalActualWorkSeconds = rows.reduce((sum, r) => sum + r.actualWorkSeconds, 0);
  const totalSmoothedWorkSeconds = rows.reduce((sum, r) => sum + r.smoothedWorkSeconds, 0);
  const adjustedDaysCount = rows.filter((r) => r.adjustments.length > 0).length;

  return {
    config,
    categoryName: category?.name || 'Arbeitszeit',
    rows,
    totalActualWorkSeconds,
    totalSmoothedWorkSeconds,
    openBufferSeconds: bufferSeconds,
    unprojectedBufferSeconds,
    adjustedDaysCount,
  };
}

export function exportSmoothedToCsv(result: LegalSmoothingResult): void {
  const header = [
    'Datum',
    'Start',
    'Ende',
    'Pause (Min.)',
    'Arbeitszeit Netto (Std.)',
    'Kategorie',
    'Status',
  ];
  const escapeCsv = (value: string) => `"${value.replaceAll('"', '""')}"`;

  const rows = result.rows
    .filter((r) => r.smoothedWorkSeconds > 0)
    .map((row) => [
      escapeCsv(formatDayShort(row.dayKey)),
      escapeCsv(row.smoothedStartTime ? formatTimeOfDay(row.smoothedStartTime) : ''),
      escapeCsv(row.smoothedEndTime ? formatTimeOfDay(row.smoothedEndTime) : ''),
      escapeCsv(String(Math.round(row.smoothedPauseSeconds / 60))),
      escapeCsv((row.smoothedWorkSeconds / 3600).toFixed(2).replace('.', ',')),
      escapeCsv(result.categoryName),
      escapeCsv(row.isProjected ? 'Ausgleichstag (Übertrag)' : 'Regulär'),
    ].join(';'));

  const csvContent = '\uFEFF' + [header.join(';'), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zeitwerk-arbzg-nachweis-${getDayKey(Date.now())}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportSmoothedToExcel(result: LegalSmoothingResult): void {
  const officialRows = result.rows
    .filter((r) => r.smoothedWorkSeconds > 0)
    .map((row) => ({
      Datum: formatDayShort(row.dayKey),
      Start: row.smoothedStartTime ? formatTimeOfDay(row.smoothedStartTime) : '',
      Ende: row.smoothedEndTime ? formatTimeOfDay(row.smoothedEndTime) : '',
      'Pause (Min.)': Math.round(row.smoothedPauseSeconds / 60),
      'Arbeitszeit Netto (Std.)': Number((row.smoothedWorkSeconds / 3600).toFixed(2)),
      Kategorie: result.categoryName,
      Status: row.isProjected ? 'Ausgleichstag (Übertrag)' : 'Regulär',
    }));

  const shadowRows = result.rows.map((row) => ({
    Datum: formatDayShort(row.dayKey),
    'Ist-Zeit (Std.)': Number((row.actualWorkSeconds / 3600).toFixed(2)),
    'Ist-Pause (Min.)': Math.round(row.actualPauseSeconds / 60),
    'Geglättet (Std.)': Number((row.smoothedWorkSeconds / 3600).toFixed(2)),
    'ArbZG-Pause (Min.)': Math.round(row.smoothedPauseSeconds / 60),
    'Delta Schattenkonto (Std.)': Number((row.deltaSeconds / 3600).toFixed(2)),
    'Kontostand (Std.)': Number((row.bufferAfterSeconds / 3600).toFixed(2)),
    Hinweise: row.adjustments.join(' | '),
  }));

  const workbook = XLSX.utils.book_new();

  const officialSheet = XLSX.utils.json_to_sheet(officialRows);
  officialSheet['!cols'] = [
    { wch: 16 },
    { wch: 8 },
    { wch: 8 },
    { wch: 13 },
    { wch: 22 },
    { wch: 18 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(workbook, officialSheet, 'ArbZG-Nachweis');

  const shadowSheet = XLSX.utils.json_to_sheet(shadowRows);
  shadowSheet['!cols'] = [
    { wch: 16 },
    { wch: 15 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 24 },
    { wch: 18 },
    { wch: 52 },
  ];
  XLSX.utils.book_append_sheet(workbook, shadowSheet, 'Schattenkonto');

  XLSX.writeFile(workbook, `zeitwerk-arbzg-nachweis-${getDayKey(Date.now())}.xlsx`);
}
