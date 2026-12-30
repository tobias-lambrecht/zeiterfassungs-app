import { useEffect, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  Trash2,
  Clock,
  WifiOff,
  Tag,
  FolderKanban,
  Plus,
  Coffee,
  Scale,
  FileText,
} from 'lucide-react';
import type { Category, Project, RunningTimer } from '../types';
import {
  formatTimerDisplay,
  formatTimeOfDay,
  getTimerElapsedSeconds,
  getTimerPausedSeconds,
} from '../utils/time';

interface TimerCardProps {
  activeProjects: Project[];
  categories: Category[];
  runningTimers: RunningTimer[];
  selectedProjectId: string;
  selectedCategoryId: string;
  onSelectProject: (projectId: string) => void;
  onSelectCategory: (categoryId: string) => void;
  onStartTimer: (projectId: string, categoryId: string) => Promise<void>;
  onTogglePauseTimer: (timerId: string) => void;
  onStopAndBook: (timerId: string) => Promise<void>;
  onDiscardTimer: (timerId: string) => void;
  onOpenProjectsModal: () => void;
  onOpenCategoriesModal: () => void;
  isOnline: boolean;
  isAuthenticated: boolean;
  isBusy: boolean;
}

export function TimerCard({
  activeProjects,
  categories,
  runningTimers,
  selectedProjectId,
  selectedCategoryId,
  onSelectProject,
  onSelectCategory,
  onStartTimer,
  onTogglePauseTimer,
  onStopAndBook,
  onDiscardTimer,
  onOpenProjectsModal,
  onOpenCategoriesModal,
  isOnline,
  isAuthenticated,
  isBusy,
}: TimerCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmDiscardId, setConfirmDiscardId] = useState<string | null>(null);

  useEffect(() => {
    if (runningTimers.length === 0) {
      setConfirmDiscardId(null);
      return;
    }
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(interval);
  }, [runningTimers.length]);

  useEffect(() => {
    if (runningTimers.length === 0) {
      document.title = 'Zeitwerk — Zeiterfassung';
    } else if (runningTimers.length === 1) {
      const t = runningTimers[0];
      const elapsed = getTimerElapsedSeconds(t, nowMs);
      const label = t.projectName || t.categoryName || 'Ohne Projekt';
      const prefix = t.isPaused ? '⏸ ' : '';
      document.title = `${prefix}${formatTimerDisplay(elapsed)} · ${label} — Zeitwerk`;
    } else {
      const activeCount = runningTimers.filter((t) => !t.isPaused).length;
      const primary = runningTimers[0];
      const elapsed = getTimerElapsedSeconds(primary, nowMs);
      document.title = `${runningTimers.length} Timer (${activeCount} aktiv) · ${formatTimerDisplay(elapsed)} — Zeitwerk`;
    }
    return () => {
      document.title = 'Zeitwerk — Zeiterfassung';
    };
  }, [runningTimers, nowMs]);

  const handleStart = async () => {
    await onStartTimer(selectedProjectId, selectedCategoryId);
  };

  const selectedCategory = categories.find((c) => c.id === selectedCategoryId);

  return (
    <section aria-label="Zeiterfassung" className="flex flex-col gap-4">
      {/* Active Running Timers (always shown above the new-timer form) */}
      {runningTimers.length > 0 && (
        <div
          className={`grid grid-cols-1 gap-3 ${
            runningTimers.length >= 2 ? 'md:grid-cols-2' : ''
          }`}
        >
          {runningTimers.map((timer) => {
            const elapsedSeconds = getTimerElapsedSeconds(timer, nowMs);
            const pausedSeconds = getTimerPausedSeconds(timer, nowMs);
            const project = timer.projectId
              ? activeProjects.find((p) => p.id === timer.projectId)
              : undefined;
            const category = timer.categoryId
              ? categories.find((c) => c.id === timer.categoryId)
              : undefined;
            const effectiveTrackPauses = category ? Boolean(category.trackPauses) : timer.trackPauses;

            return (
              <div
                key={timer.id}
                className={`flex flex-col justify-between gap-4 rounded-2xl border bg-white p-5 shadow-sm transition-colors ${
                  timer.isPaused
                    ? 'border-amber-300 ring-2 ring-amber-100'
                    : 'border-indigo-300 ring-2 ring-indigo-100'
                }`}
              >
                <div className="flex flex-col gap-2">
                  {/* Status row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {timer.isPaused ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
                        <Pause className="h-3 w-3 fill-current" />
                        Pausiert seit {formatTimeOfDay(timer.pausedAt || nowMs)} Uhr
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
                        <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-600" />
                        Läuft seit {formatTimeOfDay(timer.startTime)} Uhr
                      </span>
                    )}

                    <div className="flex flex-wrap items-center gap-1">
                      {effectiveTrackPauses && (
                        <span
                          title="Pausen werden protokolliert und exportiert"
                          className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                        >
                          <Coffee className="h-2.5 w-2.5" />
                          Pausen-Protokoll
                        </span>
                      )}
                      {category?.legalSmoothing && (
                        <span
                          title="ArbZG-Glättung für diese Kategorie aktiv"
                          className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700"
                        >
                          <Scale className="h-2.5 w-2.5" />
                          ArbZG
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Live clock */}
                  <div className="flex flex-wrap items-baseline gap-3">
                    <div
                      className={`font-mono-timer text-4xl font-bold tracking-tight sm:text-5xl ${
                        timer.isPaused ? 'text-amber-700' : 'text-slate-900'
                      }`}
                    >
                      {formatTimerDisplay(elapsedSeconds)}
                    </div>
                    {(pausedSeconds > 0 || timer.isPaused) && (
                      <span className="font-mono-timer inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600">
                        <Coffee className="h-3 w-3 text-amber-600" />
                        Pause: {formatTimerDisplay(pausedSeconds)}
                        {!effectiveTrackPauses && ' (nicht prot.)'}
                      </span>
                    )}
                  </div>

                  {/* Project & Category labels */}
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-700">
                    {timer.projectName ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: project?.color || '#4f46e5' }}
                        />
                        {timer.projectName}
                      </span>
                    ) : (
                      <span className="text-slate-500">Ohne Projekt</span>
                    )}
                    {timer.categoryName && (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: category?.color || '#0d9488' }}
                        />
                        {timer.categoryName}
                      </span>
                    )}
                  </div>

                  {timer.note && (
                    <div className="mt-1 flex items-start gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600 ring-1 ring-slate-200/70">
                      <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500" />
                      <span className="line-clamp-2 break-words">{timer.note}</span>
                    </div>
                  )}
                </div>

                {/* Controls: Pause/Resume, Stop & Book, Discard */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onTogglePauseTimer(timer.id)}
                    aria-label={timer.isPaused ? 'Timer fortsetzen' : 'Timer pausieren'}
                    title={
                      timer.isPaused
                        ? 'Fortsetzen'
                        : effectiveTrackPauses
                          ? 'Pause (wird protokolliert)'
                          : 'Pause (Timer anhalten)'
                    }
                    className={`inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold shadow-xs transition focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 ${
                      timer.isPaused
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700 focus:ring-emerald-500'
                        : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 focus:ring-amber-400'
                    }`}
                  >
                    {timer.isPaused ? (
                      <>
                        <Play className="h-4 w-4 fill-current" />
                        <span>Fortsetzen</span>
                      </>
                    ) : (
                      <>
                        <Pause className="h-4 w-4 fill-current" />
                        <span>Pause</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onStopAndBook(timer.id)}
                    aria-label="Timer stoppen und buchen"
                    title="Stopp & Kommentar erfassen"
                    className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Square className="h-4 w-4 fill-current" />
                    <span>Stopp</span>
                  </button>

                  {confirmDiscardId === timer.id ? (
                    <div className="flex h-11 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmDiscardId(null);
                          onDiscardTimer(timer.id);
                        }}
                        className="rounded-lg bg-rose-600 px-2 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        Verwerfen?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDiscardId(null)}
                        className="rounded-lg px-1.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900"
                      >
                        Nein
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDiscardId(timer.id)}
                      aria-label="Laufenden Timer verwerfen"
                      title="Laufenden Timer verwerfen"
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Start New Timer Card (always available below running timers) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
              <Clock className="h-3.5 w-3.5 text-indigo-600" />
              {runningTimers.length === 0
                ? 'Neue Zeiterfassung starten'
                : `Weitere Zeiterfassung starten (${runningTimers.length} aktiv)`}
            </span>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                <WifiOff className="h-3 w-3" />
                Offline-Modus aktiv
              </span>
            )}
          </div>

          {selectedCategory && (selectedCategory.trackPauses || selectedCategory.legalSmoothing) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedCategory.trackPauses && (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  <Coffee className="h-3 w-3" />
                  Pausen-Protokoll
                </span>
              )}
              {selectedCategory.legalSmoothing && (
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                  <Scale className="h-3 w-3" />
                  ArbZG-Glättung
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          {/* Project selector */}
          <div className="flex flex-1 flex-col gap-1">
            <div className="flex items-center justify-between">
              <label htmlFor="timer-project" className="text-xs font-medium text-slate-600">
                Projekt (optional)
              </label>
              {isAuthenticated && (
                <button
                  type="button"
                  onClick={onOpenProjectsModal}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline"
                >
                  <FolderKanban className="h-3 w-3" />
                  Verwalten
                </button>
              )}
            </div>
            <select
              id="timer-project"
              value={selectedProjectId}
              onChange={(e) => onSelectProject(e.target.value)}
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            >
              <option value="">Ohne Projekt</option>
              {activeProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </div>

          {/* Category selector */}
          <div className="flex flex-1 flex-col gap-1">
            <div className="flex items-center justify-between">
              <label htmlFor="timer-category" className="text-xs font-medium text-slate-600">
                Kategorie (optional)
              </label>
              {isAuthenticated && (
                <button
                  type="button"
                  onClick={onOpenCategoriesModal}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline"
                >
                  <Tag className="h-3 w-3" />
                  Konfigurieren
                </button>
              )}
            </div>
            <select
              id="timer-category"
              value={selectedCategoryId}
              onChange={(e) => onSelectCategory(e.target.value)}
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            >
              <option value="">Ohne Kategorie</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          {/* Start button */}
          <button
            type="button"
            disabled={isBusy}
            onClick={handleStart}
            aria-label={
              runningTimers.length > 0
                ? 'Weitere Zeiterfassung starten'
                : isAuthenticated
                  ? 'Timer starten'
                  : 'Anmelden und Timer starten'
            }
            title={
              runningTimers.length > 0
                ? 'Parallelen Timer starten'
                : isAuthenticated
                  ? 'Timer starten'
                  : 'Anmelden & Timer starten'
            }
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {runningTimers.length > 0 ? (
              <>
                <Plus className="h-4 w-4" />
                <Play className="h-4 w-4 fill-current" />
              </>
            ) : (
              <Play className="h-5 w-5 fill-current" />
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
