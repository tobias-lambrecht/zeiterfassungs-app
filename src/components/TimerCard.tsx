import { useEffect, useState } from 'react';
import { Play, Square, Trash2, Clock, WifiOff, Tag, FolderKanban } from 'lucide-react';
import type { Category, Project, RunningTimer } from '../types';
import { formatTimerDisplay, formatTimeOfDay } from '../utils/time';

interface TimerCardProps {
  activeProjects: Project[];
  categories: Category[];
  runningTimer: RunningTimer | null;
  selectedProjectId: string;
  selectedCategoryId: string;
  onSelectProject: (projectId: string) => void;
  onSelectCategory: (categoryId: string) => void;
  onStartTimer: (projectId: string, categoryId: string) => Promise<void>;
  onStopAndBook: () => Promise<void>;
  onDiscardTimer: () => void;
  onOpenProjectsModal: () => void;
  onOpenCategoriesModal: () => void;
  isOnline: boolean;
  isAuthenticated: boolean;
  isBusy: boolean;
}

export function TimerCard({
  activeProjects,
  categories,
  runningTimer,
  selectedProjectId,
  selectedCategoryId,
  onSelectProject,
  onSelectCategory,
  onStartTimer,
  onStopAndBook,
  onDiscardTimer,
  onOpenProjectsModal,
  onOpenCategoriesModal,
  isOnline,
  isAuthenticated,
  isBusy,
}: TimerCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    setConfirmDiscard(false);
    if (!runningTimer) return;
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(interval);
  }, [runningTimer]);

  const elapsedSeconds = runningTimer
    ? Math.max(0, Math.floor((nowMs - runningTimer.startTime) / 1000))
    : 0;

  useEffect(() => {
    if (runningTimer) {
      const label = runningTimer.projectName || runningTimer.categoryName || 'Ohne Projekt';
      document.title = `${formatTimerDisplay(elapsedSeconds)} · ${label} — Zeitwerk`;
    } else {
      document.title = 'Zeitwerk — Zeiterfassung';
    }
    return () => {
      document.title = 'Zeitwerk — Zeiterfassung';
    };
  }, [runningTimer, elapsedSeconds]);

  const activeProjectForTimer = runningTimer?.projectId
    ? activeProjects.find((p) => p.id === runningTimer.projectId)
    : activeProjects.find((p) => p.id === selectedProjectId);

  const activeCategoryForTimer = runningTimer?.categoryId
    ? categories.find((c) => c.id === runningTimer.categoryId)
    : categories.find((c) => c.id === selectedCategoryId);

  const handleStart = async () => {
    await onStartTimer(selectedProjectId, selectedCategoryId);
  };

  return (
    <section
      aria-label="Start-Stopp-Timer"
      className={`rounded-2xl border bg-white p-6 shadow-sm transition-colors ${
        runningTimer ? 'border-indigo-300 ring-2 ring-indigo-100' : 'border-slate-200'
      }`}
    >
      <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Status & Live Clock */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {runningTimer ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
                <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-600" />
                Läuft seit {formatTimeOfDay(runningTimer.startTime)} Uhr
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                <Clock className="h-3.5 w-3.5" />
                Bereit zur Erfassung
              </span>
            )}

            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                <WifiOff className="h-3 w-3" />
                Offline-Modus aktiv
              </span>
            )}
          </div>

          <div
            className={`font-mono-timer text-5xl font-bold tracking-tight sm:text-6xl ${
              runningTimer ? 'text-slate-900' : 'text-slate-400'
            }`}
          >
            {formatTimerDisplay(elapsedSeconds)}
          </div>

          {runningTimer && (
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-700">
              {runningTimer.projectName ? (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: activeProjectForTimer?.color || '#4f46e5' }}
                  />
                  {runningTimer.projectName}
                </span>
              ) : (
                <span className="text-slate-500">Ohne Projekt</span>
              )}
              {runningTimer.categoryName && (
                <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: activeCategoryForTimer?.color || '#0d9488' }}
                  />
                  {runningTimer.categoryName}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: Project (optional) + Category (optional) + Start/Stop */}
        <div className="flex flex-1 flex-col gap-3 lg:max-w-xl">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Project selector */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label htmlFor="timer-project" className="text-xs font-medium text-slate-600">
                  Projekt (optional)
                </label>
                {!runningTimer && isAuthenticated && (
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
              {runningTimer ? (
                <div className="flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-800">
                  {runningTimer.projectName ? (
                    <>
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: activeProjectForTimer?.color || '#4f46e5' }}
                      />
                      <span className="truncate">{runningTimer.projectName}</span>
                    </>
                  ) : (
                    <span className="text-slate-400">Ohne Projekt</span>
                  )}
                </div>
              ) : (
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
              )}
            </div>

            {/* Category selector */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label htmlFor="timer-category" className="text-xs font-medium text-slate-600">
                  Kategorie (optional)
                </label>
                {!runningTimer && isAuthenticated && (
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
              {runningTimer ? (
                <div className="flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-800">
                  {runningTimer.categoryName ? (
                    <>
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: activeCategoryForTimer?.color || '#0d9488' }}
                      />
                      <span className="truncate">{runningTimer.categoryName}</span>
                    </>
                  ) : (
                    <span className="text-slate-400">Ohne Kategorie</span>
                  )}
                </div>
              ) : (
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
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-1">
            {!runningTimer ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={handleStart}
                aria-label={isAuthenticated ? 'Timer starten' : 'Anmelden und Timer starten'}
                title={isAuthenticated ? 'Timer starten' : 'Anmelden & Timer starten'}
                className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-indigo-600 px-5 text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-5 w-5 fill-current" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onStopAndBook}
                  aria-label="Timer stoppen und buchen"
                  title="Stopp & Kommentar erfassen"
                  className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-rose-600 px-5 text-white shadow-sm transition hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Square className="h-5 w-5 fill-current" />
                </button>
                {confirmDiscard ? (
                  <div className="flex h-11 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-2.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setConfirmDiscard(false);
                        onDiscardTimer();
                      }}
                      className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      Verwerfen?
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDiscard(false)}
                      className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900"
                    >
                      Nein
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmDiscard(true)}
                    aria-label="Laufenden Timer verwerfen"
                    title="Laufenden Timer verwerfen"
                    className="inline-flex h-11 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                  >
                    <Trash2 className="h-5 w-5" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
