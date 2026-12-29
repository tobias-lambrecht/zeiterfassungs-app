import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  onSnapshot,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Clock,
  LogIn,
  LogOut,
  Wifi,
  WifiOff,
  RefreshCw,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import {
  auth,
  db,
  getStandaloneUrl,
  handleFirestoreError,
  isEmbeddedPreview,
  OperationType,
  signInWithGoogle,
} from './firebase';
import type { Project, RunningTimer, TimeEntry } from './types';
import { formatDurationCompact, isInCurrentWeek, isSameDay } from './utils/time';
import { TimerCard } from './components/TimerCard';
import { ProjectsSidebar } from './components/ProjectsSidebar';
import { TimeEntriesList } from './components/TimeEntriesList';

function timerStorageKey(uid: string): string {
  return `zeitwerk_running_timer_${uid}`;
}

function loadRunningTimer(uid: string): RunningTimer | null {
  try {
    const raw = window.localStorage.getItem(timerStorageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RunningTimer>;
    if (
      typeof parsed.projectId === 'string' &&
      typeof parsed.projectName === 'string' &&
      typeof parsed.startTime === 'number'
    ) {
      return {
        projectId: parsed.projectId,
        projectName: parsed.projectName,
        note: typeof parsed.note === 'string' ? parsed.note : '',
        startTime: parsed.startTime,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveRunningTimer(uid: string, timer: RunningTimer | null): void {
  try {
    if (timer) {
      window.localStorage.setItem(timerStorageKey(uid), JSON.stringify(timer));
    } else {
      window.localStorage.removeItem(timerStorageKey(uid));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedFilterProjectId, setSelectedFilterProjectId] = useState<string | null>(null);
  const [runningTimer, setRunningTimer] = useState<RunningTimer | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showOpenBrowserLink, setShowOpenBrowserLink] = useState(() => isEmbeddedPreview());

  // Online / offline listeners
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Auth + scoped Firestore realtime listeners
  useEffect(() => {
    let unsubProjects: (() => void) | null = null;
    let unsubEntries: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      unsubProjects?.();
      unsubEntries?.();
      unsubProjects = null;
      unsubEntries = null;

      setUser(currentUser);
      setAuthReady(true);

      if (!currentUser) {
        setProjects([]);
        setEntries([]);
        setRunningTimer(null);
        setSelectedProjectId('');
        setSelectedFilterProjectId(null);
        return;
      }

      setRunningTimer(loadRunningTimer(currentUser.uid));

      const projectsQuery = query(
        collection(db, 'projects'),
        where('ownerId', '==', currentUser.uid),
      );
      unsubProjects = onSnapshot(
        projectsQuery,
        { includeMetadataChanges: true },
        (snapshot) => {
          const items: Project[] = snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId),
              name: String(data.name),
              description: typeof data.description === 'string' ? data.description : undefined,
              color: String(data.color || '#4f46e5'),
              status: data.status === 'completed' ? 'completed' : 'active',
              createdAt: Number(data.createdAt || 0),
              updatedAt: Number(data.updatedAt || 0),
              completedAt:
                typeof data.completedAt === 'number' ? data.completedAt : undefined,
              hasPendingWrites: d.metadata.hasPendingWrites,
            };
          });
          items.sort((a, b) => b.createdAt - a.createdAt);
          setProjects(items);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'projects');
          } catch {
            setErrorMessage('Projekte konnten nicht geladen werden. Bitte erneut versuchen.');
          }
        },
      );

      const entriesQuery = query(
        collection(db, 'timeEntries'),
        where('ownerId', '==', currentUser.uid),
      );
      unsubEntries = onSnapshot(
        entriesQuery,
        { includeMetadataChanges: true },
        (snapshot) => {
          const items: TimeEntry[] = snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId),
              projectId: String(data.projectId),
              projectName: String(data.projectName),
              note: typeof data.note === 'string' ? data.note : undefined,
              startTime: Number(data.startTime || 0),
              endTime: Number(data.endTime || 0),
              durationSeconds: Number(data.durationSeconds || 0),
              createdAt: Number(data.createdAt || 0),
              updatedAt: Number(data.updatedAt || 0),
              hasPendingWrites: d.metadata.hasPendingWrites,
            };
          });
          items.sort((a, b) => b.startTime - a.startTime);
          setEntries(items);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'timeEntries');
          } catch {
            setErrorMessage('Zeitbuchungen konnten nicht geladen werden. Bitte erneut versuchen.');
          }
        },
      );
    });

    return () => {
      unsubAuth();
      unsubProjects?.();
      unsubEntries?.();
    };
  }, []);

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects],
  );

  // Keep selectedProjectId valid when active projects change
  useEffect(() => {
    if (activeProjects.length === 0) {
      setSelectedProjectId('');
      return;
    }
    if (!activeProjects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(activeProjects[0].id);
    }
  }, [activeProjects, selectedProjectId]);

  const projectsById = useMemo(() => {
    const map: Record<string, Project> = {};
    for (const p of projects) {
      map[p.id] = p;
    }
    return map;
  }, [projects]);

  const totalsByProject = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const entry of entries) {
      totals[entry.projectId] = (totals[entry.projectId] || 0) + entry.durationSeconds;
    }
    return totals;
  }, [entries]);

  const hasPendingSync = useMemo(
    () =>
      projects.some((p) => p.hasPendingWrites) ||
      entries.some((e) => e.hasPendingWrites),
    [projects, entries],
  );

  const todaySeconds = useMemo(
    () =>
      entries
        .filter((e) => isSameDay(e.startTime))
        .reduce((sum, e) => sum + e.durationSeconds, 0),
    [entries],
  );

  const weekSeconds = useMemo(
    () =>
      entries
        .filter((e) => isInCurrentWeek(e.startTime))
        .reduce((sum, e) => sum + e.durationSeconds, 0),
    [entries],
  );

  const totalSeconds = useMemo(
    () => entries.reduce((sum, e) => sum + e.durationSeconds, 0),
    [entries],
  );

  const ensureSignedIn = useCallback(async (): Promise<User | null> => {
    if (auth.currentUser) return auth.currentUser;
    setErrorMessage(null);
    try {
      const signedIn = await signInWithGoogle();
      return signedIn;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/unauthorized-domain'
      ) {
        setShowOpenBrowserLink(true);
        setErrorMessage(
          'Anmeldung im Popup wurde blockiert oder abgebrochen. Öffne die App bei Bedarf direkt im Browser.',
        );
      } else {
        setErrorMessage('Anmeldung mit Google fehlgeschlagen. Bitte erneut versuchen.');
      }
      return null;
    }
  }, []);

  const handleSignInClick = async () => {
    setIsBusy(true);
    try {
      await ensureSignedIn();
    } finally {
      setIsBusy(false);
    }
  };

  const handleSignOut = async () => {
    setErrorMessage(null);
    await signOut(auth);
  };

  const handleCreateProject = async (input: {
    name: string;
    description: string;
    color: string;
  }) => {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const currentUser = await ensureSignedIn();
      if (!currentUser) return;

      const now = Date.now();
      const payload: Record<string, unknown> = {
        ownerId: currentUser.uid,
        name: input.name.slice(0, 100),
        color: input.color,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };
      if (input.description) {
        payload.description = input.description.slice(0, 500);
      }

      const ref = await addDoc(collection(db, 'projects'), payload);
      setSelectedProjectId(ref.id);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'projects');
      } catch {
        setErrorMessage('Projekt konnte nicht gespeichert werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleStartTimer = async (projectId: string, note: string) => {
    setErrorMessage(null);
    const currentUser = await ensureSignedIn();
    if (!currentUser) return;

    const project = activeProjects.find((p) => p.id === projectId) || activeProjects[0];
    if (!project) {
      setShowCreateForm(true);
      setErrorMessage('Bitte lege zuerst ein aktives Projekt an.');
      return;
    }

    const nextTimer: RunningTimer = {
      projectId: project.id,
      projectName: project.name,
      note,
      startTime: Date.now(),
    };
    setRunningTimer(nextTimer);
    saveRunningTimer(currentUser.uid, nextTimer);
  };

  const handleUpdateRunningNote = (note: string) => {
    if (!runningTimer || !user) return;
    const updated = { ...runningTimer, note };
    setRunningTimer(updated);
    saveRunningTimer(user.uid, updated);
  };

  const handleStopAndBook = async (note: string) => {
    if (!runningTimer) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const currentUser = await ensureSignedIn();
      if (!currentUser) return;

      const endTime = Date.now();
      const durationSeconds = Math.max(1, Math.round((endTime - runningTimer.startTime) / 1000));
      const trimmedNote = note.trim();

      const payload: Record<string, unknown> = {
        ownerId: currentUser.uid,
        projectId: runningTimer.projectId,
        projectName: runningTimer.projectName.slice(0, 100),
        startTime: runningTimer.startTime,
        endTime: Math.max(endTime, runningTimer.startTime),
        durationSeconds,
        createdAt: endTime,
        updatedAt: endTime,
      };
      if (trimmedNote) {
        payload.note = trimmedNote.slice(0, 500);
      }

      // Clear local running timer immediately so UI feels instant even offline
      setRunningTimer(null);
      saveRunningTimer(currentUser.uid, null);

      await addDoc(collection(db, 'timeEntries'), payload);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'timeEntries');
      } catch {
        setErrorMessage('Zeitbuchung konnte nicht gespeichert werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleDiscardTimer = () => {
    if (!user) return;
    setRunningTimer(null);
    saveRunningTimer(user.uid, null);
  };

  const handleCompleteProject = async (project: Project) => {
    if (!user) return;
    if (runningTimer && runningTimer.projectId === project.id) {
      await handleStopAndBook(runningTimer.note);
    }
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'projects', project.id), {
        status: 'completed',
        completedAt: now,
        updatedAt: now,
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `projects/${project.id}`);
      } catch {
        setErrorMessage('Projekt konnte nicht abgeschlossen werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleReopenProject = async (project: Project) => {
    if (!user) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await updateDoc(doc(db, 'projects', project.id), {
        status: 'active',
        completedAt: deleteField(),
        updatedAt: Date.now(),
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `projects/${project.id}`);
      } catch {
        setErrorMessage('Projekt konnte nicht wieder geöffnet werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteProject = async (project: Project) => {
    if (!user) return;
    if (runningTimer && runningTimer.projectId === project.id) {
      handleDiscardTimer();
    }
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await deleteDoc(doc(db, 'projects', project.id));
      if (selectedFilterProjectId === project.id) {
        setSelectedFilterProjectId(null);
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `projects/${project.id}`);
      } catch {
        setErrorMessage('Projekt konnte nicht gelöscht werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleUpdateEntryNote = async (entryId: string, note: string) => {
    if (!user) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await updateDoc(doc(db, 'timeEntries', entryId), {
        note: note ? note.slice(0, 500) : deleteField(),
        updatedAt: Date.now(),
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `timeEntries/${entryId}`);
      } catch {
        setErrorMessage('Notiz konnte nicht aktualisiert werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteEntry = async (entryId: string) => {
    if (!user) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await deleteDoc(doc(db, 'timeEntries', entryId));
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `timeEntries/${entryId}`);
      } catch {
        setErrorMessage('Buchung konnte nicht gelöscht werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-slate-900">Zeitwerk</h1>
              <p className="text-xs text-slate-500">Zeiterfassung für deine Projekte</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Sync / Offline Badge */}
            {!isOnline ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                <WifiOff className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Offline · Lokal aktiv</span>
              </span>
            ) : hasPendingSync ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 text-xs font-medium text-sky-700 ring-1 ring-sky-200">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span className="hidden sm:inline">Synchronisiere…</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                <Wifi className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Synchronisiert</span>
              </span>
            )}

            {/* Auth controls */}
            {authReady && user ? (
              <div className="flex items-center gap-2">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Profilbild'}
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 rounded-full border border-slate-200 object-cover"
                  />
                ) : (
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700">
                    {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <span className="hidden max-w-36 truncate text-xs font-medium text-slate-700 md:inline">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Abmelden"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Abmelden</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={handleSignInClick}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                <LogIn className="h-3.5 w-3.5" />
                Mit Google anmelden
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        {/* Error Banner */}
        {errorMessage && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
            <div className="flex items-center gap-2">
              {showOpenBrowserLink && (
                <a
                  href={getStandaloneUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-800"
                >
                  Im Browser öffnen
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-xs font-medium underline hover:no-underline"
              >
                Schließen
              </button>
            </div>
          </div>
        )}

        {/* Embedded preview helper when signed out */}
        {!user && showOpenBrowserLink && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs text-indigo-900">
            <span>
              Für die Google-Anmeldung kannst du die App auch direkt in einem eigenen Browser-Tab öffnen.
            </span>
            <a
              href={getStandaloneUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
            >
              Im Browser öffnen zum Anmelden
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

        {/* Hero Start-Stop Timer */}
        <TimerCard
          activeProjects={activeProjects}
          runningTimer={runningTimer}
          selectedProjectId={selectedProjectId}
          onSelectProject={setSelectedProjectId}
          onStartTimer={handleStartTimer}
          onStopAndBook={handleStopAndBook}
          onDiscardTimer={handleDiscardTimer}
          onUpdateRunningNote={handleUpdateRunningNote}
          onOpenNewProject={() => setShowCreateForm(true)}
          isOnline={isOnline}
          isAuthenticated={Boolean(user)}
          isBusy={isBusy}
        />

        {/* KPI Summary Row */}
        <section aria-label="Zeitübersicht" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-slate-500">Heute erfasst</p>
            <p className="font-mono-timer mt-1 text-2xl font-bold text-slate-900">
              {formatDurationCompact(todaySeconds)}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-slate-500">Diese Woche</p>
            <p className="font-mono-timer mt-1 text-2xl font-bold text-slate-900">
              {formatDurationCompact(weekSeconds)}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium text-slate-500">Gesamt erfasst</p>
            <p className="font-mono-timer mt-1 text-2xl font-bold text-slate-900">
              {formatDurationCompact(totalSeconds)}
            </p>
          </div>
        </section>

        {/* Main 2-column Workspace */}
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <ProjectsSidebar
              projects={projects}
              totalsByProject={totalsByProject}
              selectedFilterProjectId={selectedFilterProjectId}
              runningProjectId={runningTimer?.projectId || null}
              showCreateForm={showCreateForm}
              onToggleCreateForm={setShowCreateForm}
              onSelectFilterProject={setSelectedFilterProjectId}
              onCreateProject={handleCreateProject}
              onCompleteProject={handleCompleteProject}
              onReopenProject={handleReopenProject}
              onDeleteProject={handleDeleteProject}
              isBusy={isBusy}
            />
          </div>
          <div className="lg:col-span-8">
            <TimeEntriesList
              entries={entries}
              projectsById={projectsById}
              selectedFilterProjectId={selectedFilterProjectId}
              onUpdateEntryNote={handleUpdateEntryNote}
              onDeleteEntry={handleDeleteEntry}
              isBusy={isBusy}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
