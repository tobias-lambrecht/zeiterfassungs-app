import { useMemo, useState } from 'react';
import { Download, Trash2, Pencil, Check, X, CloudOff, Clock } from 'lucide-react';
import type { Project, TimeEntry } from '../types';
import {
  exportEntriesToCsv,
  formatDayHeading,
  formatDurationCompact,
  formatTimeOfDay,
  getDayKey,
} from '../utils/time';

interface TimeEntriesListProps {
  entries: TimeEntry[];
  projectsById: Record<string, Project>;
  selectedFilterProjectId: string | null;
  onUpdateEntryNote: (entryId: string, note: string) => Promise<void>;
  onDeleteEntry: (entryId: string) => Promise<void>;
  isBusy: boolean;
}

export function TimeEntriesList({
  entries,
  projectsById,
  selectedFilterProjectId,
  onUpdateEntryNote,
  onDeleteEntry,
  isBusy,
}: TimeEntriesListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNote, setEditNote] = useState('');

  const filteredEntries = useMemo(() => {
    const list = selectedFilterProjectId
      ? entries.filter((e) => e.projectId === selectedFilterProjectId)
      : entries;
    return [...list].sort((a, b) => b.startTime - a.startTime);
  }, [entries, selectedFilterProjectId]);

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

  const selectedProjectName = selectedFilterProjectId
    ? projectsById[selectedFilterProjectId]?.name
    : null;

  const startEdit = (entry: TimeEntry) => {
    setEditingId(entry.id);
    setEditNote(entry.note || '');
  };

  const saveEdit = async (entryId: string) => {
    await onUpdateEntryNote(entryId, editNote.trim());
    setEditingId(null);
  };

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Gebuchte Zeiten
            {selectedProjectName ? ` · ${selectedProjectName}` : ''}
          </h2>
          <p className="text-xs text-slate-500">
            {filteredEntries.length}{' '}
            {filteredEntries.length === 1 ? 'Eintrag' : 'Einträge'}
          </p>
        </div>

        {filteredEntries.length > 0 && (
          <button
            type="button"
            onClick={() => exportEntriesToCsv(filteredEntries)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            CSV exportieren
          </button>
        )}
      </div>

      {groupedByDay.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 px-6 py-12 text-center">
          <Clock className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-3 text-sm font-medium text-slate-700">
            Noch keine Zeitbuchungen vorhanden
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Wähle oben ein Projekt und starte den Timer, um deine erste Buchung zu erfassen.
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
                    const project = projectsById[entry.projectId];
                    const color = project?.color || '#64748b';
                    const isEditing = editingId === entry.id;

                    return (
                      <div
                        key={entry.id}
                        className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold"
                              style={{
                                backgroundColor: `${color}15`,
                                color,
                              }}
                            >
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: color }}
                              />
                              {project?.name || entry.projectName}
                            </span>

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

                          {isEditing ? (
                            <div className="mt-2 flex items-center gap-1.5">
                              <input
                                type="text"
                                maxLength={500}
                                value={editNote}
                                onChange={(e) => setEditNote(e.target.value)}
                                placeholder="Tätigkeit beschreiben..."
                                className="h-8 flex-1 rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => saveEdit(entry.id)}
                                className="rounded-lg bg-indigo-600 p-1.5 text-white hover:bg-indigo-700"
                                title="Speichern"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                                title="Abbrechen"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <p className="mt-1 text-sm text-slate-700">
                              {entry.note ? (
                                entry.note
                              ) : (
                                <span className="italic text-slate-400">Ohne Notiz</span>
                              )}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-4 sm:justify-end">
                          <div className="text-right">
                            <div className="font-mono-timer text-sm font-semibold text-slate-900">
                              {formatDurationCompact(entry.durationSeconds)}
                            </div>
                            <div className="text-xs text-slate-400">
                              {formatTimeOfDay(entry.startTime)} – {formatTimeOfDay(entry.endTime)}
                            </div>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(entry)}
                              title="Notiz bearbeiten"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => onDeleteEntry(entry.id)}
                              title="Buchung löschen"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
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
