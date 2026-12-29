import { useEffect, useMemo, useState } from 'react';
import {
  Scale,
  X,
  Download,
  FileSpreadsheet,
  Info,
  CheckCircle2,
  AlertTriangle,
  CalendarClock,
  Settings2,
} from 'lucide-react';
import type { Category, TimeEntry } from '../types';
import {
  computeLegalSmoothing,
  exportSmoothedToCsv,
  exportSmoothedToExcel,
} from '../utils/legalSmoothing';
import {
  formatDayShort,
  formatDurationCompact,
  formatMinutesCompact,
  formatSignedHours,
  formatTimeOfDay,
} from '../utils/time';

interface LegalSmoothingModalProps {
  isOpen: boolean;
  onClose: () => void;
  categories: Category[];
  entries: TimeEntry[];
  onOpenCategoriesModal: () => void;
}

export function LegalSmoothingModal({
  isOpen,
  onClose,
  categories,
  entries,
  onOpenCategoriesModal,
}: LegalSmoothingModalProps) {
  const smoothingCategories = useMemo(
    () => categories.filter((c) => c.legalSmoothing),
    [categories],
  );

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [projectCarryOver, setProjectCarryOver] = useState(true);

  useEffect(() => {
    if (smoothingCategories.length === 0) {
      setSelectedCategoryId('');
    } else if (!smoothingCategories.some((c) => c.id === selectedCategoryId)) {
      setSelectedCategoryId(smoothingCategories[0].id);
    }
  }, [smoothingCategories, selectedCategoryId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const activeCategory = useMemo(
    () => smoothingCategories.find((c) => c.id === selectedCategoryId),
    [smoothingCategories, selectedCategoryId],
  );

  const categoryEntries = useMemo(() => {
    if (!activeCategory) return [];
    return entries.filter((e) => e.categoryId === activeCategory.id);
  }, [entries, activeCategory]);

  const result = useMemo(
    () => computeLegalSmoothing(categoryEntries, activeCategory, { projectCarryOver }),
    [categoryEntries, activeCategory, projectCarryOver],
  );

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-xs sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="ArbZG-Glättung & Schattenkonto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                ArbZG-Glättung & Schattenkonto
              </h2>
              <p className="text-xs text-slate-500">
                Rechtlich konformer Arbeitszeitnachweis bei Vertrauensarbeitszeit (Originalbuchungen
                bleiben unverändert)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-4 overflow-y-auto p-5">
          {smoothingCategories.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center">
              <Scale className="mx-auto h-9 w-9 text-indigo-400" />
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                Noch keine Kategorie für rechtliche Glättung aktiviert
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-600">
                Aktiviere in den Kategorie-Einstellungen die Option{' '}
                <strong>„Arbeitszeit rechtlich glätten (ArbZG / Schattenkonto)“</strong> (z. B. für
                die Kategorie <em>Arbeitszeit</em>), damit Überstunden über 10 Std./Tag, fehlende
                Pflichtpausen und Ruhezeiten automatisch auf Werktage verteilt werden.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCategoriesModal();
                }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <Settings2 className="h-3.5 w-3.5" />
                Kategorien konfigurieren
              </button>
            </div>
          ) : (
            <>
              {/* Toolbar: Category selector + projection toggle + exports */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="smoothing-category-select"
                      className="text-xs font-medium text-slate-600"
                    >
                      Kategorie:
                    </label>
                    <select
                      id="smoothing-category-select"
                      value={selectedCategoryId}
                      onChange={(e) => setSelectedCategoryId(e.target.value)}
                      className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none"
                    >
                      {smoothingCategories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name} (max. {cat.legalMaxDailyHours ?? 10}h / Regel{' '}
                          {cat.legalTargetDailyHours ?? 8}h)
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={projectCarryOver}
                      onChange={(e) => setProjectCarryOver(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Offenen Übertrag auf folgende Werktage projizieren
                  </label>
                </div>

                {result.rows.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => exportSmoothedToCsv(result)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Download className="h-3.5 w-3.5" />
                      ArbZG-CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => exportSmoothedToExcel(result)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                      ArbZG-Excel
                    </button>
                  </div>
                )}
              </div>

              {/* KPI Summary */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-[11px] font-medium text-slate-500">Ist-Arbeitszeit</p>
                  <p className="font-mono-timer mt-1 text-lg font-bold text-slate-900">
                    {formatDurationCompact(result.totalActualWorkSeconds)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-[11px] font-medium text-slate-500">Geglättet verteilt</p>
                  <p className="font-mono-timer mt-1 text-lg font-bold text-indigo-700">
                    {formatDurationCompact(result.totalSmoothedWorkSeconds)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-[11px] font-medium text-slate-500">
                    Schattenkonto (aktuell)
                  </p>
                  <p
                    className={`font-mono-timer mt-1 text-lg font-bold ${
                      result.unprojectedBufferSeconds > 0 ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatSignedHours(result.unprojectedBufferSeconds / 3600)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-[11px] font-medium text-slate-500">Geglättete Tage</p>
                  <p className="font-mono-timer mt-1 text-lg font-bold text-slate-900">
                    {result.adjustedDaysCount}
                  </p>
                </div>
              </div>

              {/* Rule Info Banner */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-indigo-100 bg-indigo-50/50 px-3.5 py-2.5 text-[11px] text-indigo-900">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Info className="h-3.5 w-3.5 text-indigo-600" />
                  Aktive ArbZG-Regeln:
                </span>
                <span>Max. {result.config.maxDailyHours} Std./Tag (§3)</span>
                <span>Regel {result.config.targetDailyHours} Std./Tag</span>
                <span>Pflichtpause: &gt;6h = 30 Min., &gt;9h = 45 Min. (§4)</span>
                <span>Ruhezeit: {result.config.minRestHours} Std. (§5)</span>
                <span>
                  {result.config.allowWeekendWork ? 'Mo–Sa zulässig' : 'Nur Werktage Mo–Fr'}
                </span>
              </div>

              {/* Table */}
              {result.rows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 px-6 py-10 text-center text-xs text-slate-500">
                  Noch keine Zeitbuchungen in der Kategorie{' '}
                  <strong>{activeCategory?.name}</strong> vorhanden. Starte einen Timer mit dieser
                  Kategorie, um die rechtliche Glättung und das Schattenkonto zu sehen.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="px-3 py-2.5">Datum</th>
                        <th className="px-3 py-2.5 text-right">Ist-Zeit</th>
                        <th className="px-3 py-2.5">ArbZG-Nachweis</th>
                        <th className="px-3 py-2.5 text-right">Pause</th>
                        <th className="px-3 py-2.5 text-right">Delta</th>
                        <th className="px-3 py-2.5 text-right">Schattenkonto</th>
                        <th className="px-3 py-2.5">Anpassungen</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {result.rows.map((row) => (
                        <tr
                          key={row.dayKey}
                          className={
                            row.isProjected
                              ? 'bg-indigo-50/30 text-slate-700'
                              : row.adjustments.length > 0
                                ? 'bg-amber-50/25'
                                : 'bg-white'
                          }
                        >
                          <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-900">
                            <div className="flex items-center gap-1.5">
                              <span>{formatDayShort(row.dayKey)}</span>
                              {row.isProjected && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                  <CalendarClock className="h-2.5 w-2.5" />
                                  Ausgleich
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="font-mono-timer whitespace-nowrap px-3 py-2.5 text-right text-slate-700">
                            {row.actualWorkSeconds > 0
                              ? formatDurationCompact(row.actualWorkSeconds)
                              : '–'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5">
                            {row.smoothedWorkSeconds > 0 ? (
                              <div className="flex flex-col">
                                <span className="font-mono-timer font-semibold text-slate-900">
                                  {formatDurationCompact(row.smoothedWorkSeconds)}
                                </span>
                                {row.smoothedStartTime && row.smoothedEndTime && (
                                  <span className="text-[11px] text-slate-500">
                                    {formatTimeOfDay(row.smoothedStartTime)} –{' '}
                                    {formatTimeOfDay(row.smoothedEndTime)} Uhr
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">0,00 Std. (umgebucht)</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right text-slate-600">
                            {row.smoothedPauseSeconds > 0
                              ? formatMinutesCompact(row.smoothedPauseSeconds)
                              : '–'}
                          </td>
                          <td
                            className={`font-mono-timer whitespace-nowrap px-3 py-2.5 text-right font-medium ${
                              row.deltaSeconds > 0
                                ? 'text-amber-700'
                                : row.deltaSeconds < 0
                                  ? 'text-indigo-700'
                                  : 'text-slate-400'
                            }`}
                          >
                            {row.deltaSeconds !== 0
                              ? formatSignedHours(row.deltaSeconds / 3600)
                              : '0,00'}
                          </td>
                          <td
                            className={`font-mono-timer whitespace-nowrap px-3 py-2.5 text-right font-semibold ${
                              row.bufferAfterSeconds > 0 ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatSignedHours(row.bufferAfterSeconds / 3600)}
                          </td>
                          <td className="px-3 py-2.5">
                            {row.adjustments.length > 0 ? (
                              <ul className="flex flex-col gap-0.5 text-[11px] text-slate-700">
                                {row.adjustments.map((adj, idx) => (
                                  <li key={idx} className="flex items-start gap-1">
                                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-500" />
                                    <span>{adj}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                Konform
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
