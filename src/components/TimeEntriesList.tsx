import { useMemo, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Trash2,
  MessageSquareText,
  Mic,
  CloudOff,
  Clock,
  FilterX,
  Coffee,
  Scale,
} from 'lucide-react';
import type { Category, Project, TimeEntry } from '../types';
import {
  exportEntriesToCsv,
  exportEntriesToExcel,
  formatDayHeading,
  formatDurationCompact,
  formatMinutesCompact,
  formatPauseIntervalsSummary,
  formatTimeOfDay,
  getDayKey,
} from '../utils/time';
import { MarkupContent } from '../utils/markup';

interface TimeEntriesListProps {
  entries: TimeEntry[];
  projects: Project[];
  categories: Category[];
  projectsById: Record<string, Project>;
  categoriesById: Record<string, Category>;
  filterProjectId: string;
  filterCategoryId: string;
  onChangeFilterProject: (projectId: string) => void;
  onChangeFilterCategory: (categoryId: string) => void;
  onOpenNoteEditor: (entry: TimeEntry) => void;
  onDeleteEntry: (entryId: string) => Promise<void>;
  onOpenLegalSmoothing?: () => void;
  isBusy: boolean;
}

export function TimeEntriesList({
  entries,
  projects,
  categories,
  projectsById,
  categoriesById,
  filterProjectId,
  filterCategoryId,
  onChangeFilterProject,
  onChangeFilterCategory,
  onOpenNoteEditor,
  onDeleteEntry,
  onOpenLegalSmoothing,
  isBusy,
}: TimeEntriesListProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filteredEntries = useMemo(() => {
    return entries
      .filter((entry) => {
        if (filterProjectId === '__none__') {
          if (entry.projectId) return false;
        } else if (filterProjectId && entry.projectId !== filterProjectId) {
          return false;
        }
        if (filterCategoryId === '__none__') {
          if (entry.categoryId) return false;
        } else if (filterCategoryId && entry.categoryId !== filterCategoryId) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.startTime - a.startTime);
  }, [entries, filterProjectId, filterCategoryId]);

  const groupedByDay = useMemo(() => {
    const map = new Map<string, TimeEntry[]>();
    for (const entry of filteredEntries) {
      const key = getDayKey(entry.startTime);
      const bucket = map.get(key);
      if (bucket) {
        bucket.push(entry);
      } else {
        map.set(key, [entry]);
      }
    }
    return Array.from(map.entries());
  }, [filteredEntries]);

  const filteredTotalSeconds = useMemo(
    () => filteredEntries.reduce((sum, e) => sum + e.durationSeconds, 0),
    [filteredEntries],
  );

  const hasActiveFilter = Boolean(filterProjectId || filterCategoryId);

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      {/* Header & Filter Bar */}
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Gebuchte Zeiten</h2>
          <p className="text-xs text-slate-500">
            {filteredEntries.length}{' '}
            {filteredEntries.length === 1 ? 'Eintrag' : 'Einträge'}
            {hasActiveFilter && ` · Summe: ${formatDurationCompact(filteredTotalSeconds)}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Project filter */}
          <select
            aria-label="Nach Projekt filtern"
            value={filterProjectId}
            onChange={(e) => onChangeFilterProject(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">Alle Projekte</option>
            <option value="__none__">Ohne Projekt</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} {p.status === 'completed' ? '(Abgeschlossen)' : ''}
              </option>
            ))}
          </select>

          {/* Category filter */}
          <select
            aria-label="Nach Kategorie filtern"
            value={filterCategoryId}
            onChange={(e) => onChangeFilterCategory(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">Alle Kategorien</option>
            <option value="__none__">Ohne Kategorie</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                onChangeFilterProject('');
                onChangeFilterCategory('');
              }}
              className="inline-flex h-9 items-center gap-1 rounded-lg bg-slate-100 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-200 hover:text-slate-900"
            >
              <FilterX className="h-3.5 w-3.5" />
              Zurücksetzen
            </button>
          )}

          {onOpenLegalSmoothing && categories.some((c) => c.legalSmoothing) && (
            <button
              type="button"
              onClick={onOpenLegalSmoothing}
              title="Rechtlich geglättete Arbeitszeit & Schattenkonto öffnen"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 text-xs font-medium text-indigo-800 transition hover:bg-indigo-100/70"
            >
              <Scale className="h-3.5 w-3.5 text-indigo-700" />
              ArbZG
            </button>
          )}

          {filteredEntries.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => exportEntriesToCsv(filteredEntries)}
                title="Gefilterte Zeiten als CSV herunterladen"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
              <button
                type="button"
                onClick={() => exportEntriesToExcel(filteredEntries)}
                title="Gefilterte Zeiten als Excel-Datei (.xlsx) herunterladen"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 text-xs font-medium text-emerald-800 transition hover:bg-emerald-100/70"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                Excel
              </button>
            </>
          )}
        </div>
      </div>

      {/* Entries */}
      {groupedByDay.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 px-6 py-12 text-center">
          <Clock className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-3 text-sm font-medium text-slate-700">
            {hasActiveFilter
              ? 'Keine Zeitbuchungen für diesen Filter gefunden'
              : 'Noch keine Zeitbuchungen vorhanden'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {hasActiveFilter
              ? 'Passe den Projekt- oder Kategoriefilter an, um weitere Buchungen zu sehen.'
              : 'Starte oben den Timer – optional mit Projekt und Kategorie.'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {groupedByDay.map(([dayKey, dayEntries]) => {
            const dayTotalSeconds = dayEntries.reduce(
              (sum, e) => sum + e.durationSeconds,
              0,
            );
            return (
              <div key={dayKey} className="flex flex-col gap-2">
                <div className="flex items-center justify-between border-b border-slate-100 pb-1.5 text-xs font-semibold text-slate-500">
                  <span>{formatDayHeading(dayKey)}</span>
                  <span className="font-mono-timer text-slate-700">
                    {formatDurationCompact(dayTotalSeconds)}
                  </span>
                </div>

                <div className="divide-y divide-slate-100">
                  {dayEntries.map((entry) => {
                    const project = entry.projectId ? projectsById[entry.projectId] : undefined;
                    const category = entry.categoryId
                      ? categoriesById[entry.categoryId]
                      : undefined;
                    const projectLabel = project?.name || entry.projectName;
                    const projectColor = project?.color || '#64748b';
                    const categoryColor = category?.color || '#0d9488';

                    return (
                      <div
                        key={entry.id}
                        className="flex flex-col gap-2.5 py-3.5 sm:flex-row sm:items-start sm:justify-between"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {projectLabel ? (
                              <span
                                className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold"
                                style={{
                                  backgroundColor: `${projectColor}15`,
                                  color: projectColor,
                                }}
                              >
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: projectColor }}
                                />
                                {projectLabel}
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                                Ohne Projekt
                              </span>
                            )}

                            {(category?.name || entry.categoryName) && (
                              <span
                                className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium"
                                style={{
                                  backgroundColor: `${categoryColor}15`,
                                  color: categoryColor,
                                }}
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: categoryColor }}
                                />
                                {category?.name || entry.categoryName}
                              </span>
                            )}

                            {project?.status === 'completed' && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                Abgeschlossen
                              </span>
                            )}

                            {entry.hasPendingWrites && (
                              <span
                                title="Lokal gespeichert, wird synchronisiert sobald online"
                                className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700"
                              >
                                <CloudOff className="h-3 w-3" />
                                Lokal gespeichert
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => onOpenNoteEditor(entry)}
                            className="mt-2 block w-full text-left group"
                          >
                            {entry.note ? (
                              <MarkupContent
                                text={entry.note}
                                className="group-hover:text-slate-900"
                              />
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs italic text-slate-400 group-hover:text-indigo-600">
                                <Mic className="h-3.5 w-3.5" />
                                Kommentar eingeben oder diktieren…
                              </span>
                            )}
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-4 sm:justify-end">
                          <div className="text-right">
                            <div className="font-mono-timer text-sm font-semibold text-slate-900">
                              {formatDurationCompact(entry.durationSeconds)}
                            </div>
                            <div className="text-xs text-slate-400">
                              {formatTimeOfDay(entry.startTime)} – {formatTimeOfDay(entry.endTime)}
                            </div>
                            {entry.totalPauseSeconds && entry.totalPauseSeconds > 0 ? (
                              <div
                                title={formatPauseIntervalsSummary(entry.pauses) || undefined}
                                className="mt-0.5 inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800"
                              >
                                <Coffee className="h-3 w-3 shrink-0" />
                                <span>Pause: {formatMinutesCompact(entry.totalPauseSeconds)}</span>
                              </div>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onOpenNoteEditor(entry)}
                              title="Kommentar im Volltextfenster bearbeiten oder diktieren"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600"
                            >
                              <MessageSquareText className="h-4 w-4" />
                            </button>
                            {confirmDeleteId === entry.id ? (
                              <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={async () => {
                                    await onDeleteEntry(entry.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                  Löschen?
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
                                >
                                  Nein
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(entry.id)}
                                title="Buchung löschen"
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
