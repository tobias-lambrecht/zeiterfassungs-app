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
  setDoc,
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
  FolderKanban,
  Tag,
  ShieldCheck,
  Coins,
  Lock,
  Scale,
  Mic,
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
import {
  ADMIN_EMAIL,
  PROJECT_COLORS,
  type AiUsageRecord,
  type AllowedUser,
  type Category,
  type PauseInterval,
  type Project,
  type RunningTimer,
  type TimeEntry,
} from './types';
import {
  formatDurationCompact,
  formatDurationHoursNumber,
  getTimerElapsedSeconds,
  isInCurrentWeek,
  isSameDay,
} from './utils/time';
import { computeLegalSmoothing } from './utils/legalSmoothing';
import { TimerCard } from './components/TimerCard';
import { TimeEntriesList } from './components/TimeEntriesList';
import { ProjectsModal } from './components/ProjectsModal';
import { CategoriesModal, type CategoryInput } from './components/CategoriesModal';
import { AccessControlModal } from './components/AccessControlModal';
import { AiUsageModal } from './components/AiUsageModal';
import { NoteEditorModal } from './components/NoteEditorModal';
import { LegalSmoothingModal } from './components/LegalSmoothingModal';
import {
  VoiceControlBar,
  type VoiceExecutionFeedback,
} from './components/VoiceControlBar';
import type { VoiceCommandContext, VoiceCommandIntent } from './utils/voiceCommands';

function timersStorageKey(uid: string): string {
  return `zeitwerk_running_timers_${uid}`;
}

function legacyTimerStorageKey(uid: string): string {
  return `zeitwerk_running_timer_${uid}`;
}

function createTimerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `timer_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeRunningTimer(raw: Partial<RunningTimer>): RunningTimer | null {
  if (typeof raw.startTime !== 'number' || !Number.isFinite(raw.startTime)) {
    return null;
  }
  const pauses: PauseInterval[] = Array.isArray(raw.pauses)
    ? raw.pauses
        .filter(
          (p): p is PauseInterval =>
            typeof p?.startTime === 'number' &&
            typeof p?.endTime === 'number' &&
            typeof p?.durationSeconds === 'number',
        )
        .slice(0, 100)
    : [];
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : createTimerId(),
    projectId: typeof raw.projectId === 'string' ? raw.projectId : undefined,
    projectName: typeof raw.projectName === 'string' ? raw.projectName : undefined,
    categoryId: typeof raw.categoryId === 'string' ? raw.categoryId : undefined,
    categoryName: typeof raw.categoryName === 'string' ? raw.categoryName : undefined,
    note: typeof raw.note === 'string' ? raw.note : '',
    startTime: raw.startTime,
    isPaused: Boolean(raw.isPaused),
    pausedAt: typeof raw.pausedAt === 'number' ? raw.pausedAt : undefined,
    accumulatedPausedMs:
      typeof raw.accumulatedPausedMs === 'number' && raw.accumulatedPausedMs >= 0
        ? raw.accumulatedPausedMs
        : 0,
    trackPauses: Boolean(raw.trackPauses),
    pauses,
  };
}

function loadRunningTimers(uid: string): RunningTimer[] {
  try {
    const rawList = window.localStorage.getItem(timersStorageKey(uid));
    if (rawList) {
      const parsed = JSON.parse(rawList) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => normalizeRunningTimer(item as Partial<RunningTimer>))
          .filter((t): t is RunningTimer => t !== null);
      }
    }
    // Migrate legacy single running timer if present
    const legacyRaw = window.localStorage.getItem(legacyTimerStorageKey(uid));
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as Partial<RunningTimer>;
      const migrated = normalizeRunningTimer(parsed);
      window.localStorage.removeItem(legacyTimerStorageKey(uid));
      if (migrated) {
        saveRunningTimers(uid, [migrated]);
        return [migrated];
      }
    }
    return [];
  } catch {
    return [];
  }
}

function saveRunningTimers(uid: string, timers: RunningTimer[]): void {
  try {
    if (timers.length > 0) {
      window.localStorage.setItem(timersStorageKey(uid), JSON.stringify(timers));
    } else {
      window.localStorage.removeItem(timersStorageKey(uid));
    }
  } catch {
    // Ignore storage quota errors
  }
}

type AccessStatus = 'unknown' | 'checking' | 'approved' | 'denied';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('unknown');

  const [projects, setProjects] = useState<Project[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [allowedUsers, setAllowedUsers] = useState<AllowedUser[]>([]);
  const [aiUsageRecords, setAiUsageRecords] = useState<AiUsageRecord[]>([]);

  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [filterProjectId, setFilterProjectId] = useState('');
  const [filterCategoryId, setFilterCategoryId] = useState('');

  const [runningTimers, setRunningTimers] = useState<RunningTimer[]>([]);

  // Header modals & full-text note editor modal
  const [isProjectsOpen, setIsProjectsOpen] = useState(false);
  const [isCategoriesOpen, setIsCategoriesOpen] = useState(false);
  const [isLegalSmoothingOpen, setIsLegalSmoothingOpen] = useState(false);
  const [isAccessOpen, setIsAccessOpen] = useState(false);
  const [isAiUsageOpen, setIsAiUsageOpen] = useState(false);
  const [editingNoteEntry, setEditingNoteEntry] = useState<TimeEntry | null>(null);
  const [editingNoteIsNew, setEditingNoteIsNew] = useState(false);
  const [voiceTriggerCount, setVoiceTriggerCount] = useState(0);

  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showOpenBrowserLink, setShowOpenBrowserLink] = useState(() => isEmbeddedPreview());

  const isAdmin = Boolean(
    user?.email && user.emailVerified && user.email.toLowerCase() === ADMIN_EMAIL,
  );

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

  // Auth + Access allowlist check
  useEffect(() => {
    let unsubAllowCheck: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      unsubAllowCheck?.();
      unsubAllowCheck = null;

      setUser(currentUser);
      setAuthReady(true);

      if (!currentUser) {
        setAccessStatus('unknown');
        setProjects([]);
        setCategories([]);
        setEntries([]);
        setAllowedUsers([]);
        setAiUsageRecords([]);
        setRunningTimers([]);
        setSelectedProjectId('');
        setSelectedCategoryId('');
        setFilterProjectId('');
        setFilterCategoryId('');
        setEditingNoteEntry(null);
        return;
      }

      const normalizedEmail = (currentUser.email || '').trim().toLowerCase();
      if (currentUser.emailVerified && normalizedEmail === ADMIN_EMAIL) {
        setAccessStatus('approved');
        return;
      }

      if (!currentUser.emailVerified || !normalizedEmail) {
        setAccessStatus('denied');
        return;
      }

      setAccessStatus('checking');
      unsubAllowCheck = onSnapshot(
        doc(db, 'allowedUsers', normalizedEmail),
        (snap) => {
          setAccessStatus(snap.exists() ? 'approved' : 'denied');
        },
        () => {
          setAccessStatus('denied');
        },
      );
    });

    return () => {
      unsubAuth();
      unsubAllowCheck?.();
    };
  }, []);

  // Scoped Firestore listeners ONLY once approved
  useEffect(() => {
    if (!user || accessStatus !== 'approved') {
      return;
    }

    setRunningTimers(loadRunningTimers(user.uid));

    const unsubProjects = onSnapshot(
      query(collection(db, 'projects'), where('ownerId', '==', user.uid)),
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
            completedAt: typeof data.completedAt === 'number' ? data.completedAt : undefined,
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
          setErrorMessage('Projekte konnten nicht geladen werden.');
        }
      },
    );

    const unsubCategories = onSnapshot(
      query(collection(db, 'categories'), where('ownerId', '==', user.uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        const items: Category[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId),
            name: String(data.name),
            color: String(data.color || '#0d9488'),
            trackPauses: typeof data.trackPauses === 'boolean' ? data.trackPauses : false,
            legalSmoothing: typeof data.legalSmoothing === 'boolean' ? data.legalSmoothing : false,
            legalMaxDailyHours:
              typeof data.legalMaxDailyHours === 'number' ? data.legalMaxDailyHours : undefined,
            legalTargetDailyHours:
              typeof data.legalTargetDailyHours === 'number'
                ? data.legalTargetDailyHours
                : undefined,
            legalMinRestHours:
              typeof data.legalMinRestHours === 'number' ? data.legalMinRestHours : undefined,
            legalAllowWeekendWork:
              typeof data.legalAllowWeekendWork === 'boolean'
                ? data.legalAllowWeekendWork
                : false,
            createdAt: Number(data.createdAt || 0),
            updatedAt: Number(data.updatedAt || 0),
            hasPendingWrites: d.metadata.hasPendingWrites,
          };
        });
        items.sort((a, b) => a.name.localeCompare(b.name, 'de'));
        setCategories(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'categories');
        } catch {
          setErrorMessage('Kategorien konnten nicht geladen werden.');
        }
      },
    );

    const unsubEntries = onSnapshot(
      query(collection(db, 'timeEntries'), where('ownerId', '==', user.uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        const items: TimeEntry[] = snapshot.docs.map((d) => {
          const data = d.data();
          const pauses: PauseInterval[] | undefined = Array.isArray(data.pauses)
            ? data.pauses
                .filter(
                  (p: unknown): p is PauseInterval =>
                    typeof (p as PauseInterval)?.startTime === 'number' &&
                    typeof (p as PauseInterval)?.endTime === 'number' &&
                    typeof (p as PauseInterval)?.durationSeconds === 'number',
                )
                .slice(0, 100)
            : undefined;
          return {
            id: d.id,
            ownerId: String(data.ownerId),
            projectId: typeof data.projectId === 'string' ? data.projectId : undefined,
            projectName: typeof data.projectName === 'string' ? data.projectName : undefined,
            categoryId: typeof data.categoryId === 'string' ? data.categoryId : undefined,
            categoryName: typeof data.categoryName === 'string' ? data.categoryName : undefined,
            note: typeof data.note === 'string' ? data.note : undefined,
            startTime: Number(data.startTime || 0),
            endTime: Number(data.endTime || 0),
            durationSeconds: Number(data.durationSeconds || 0),
            pauses: pauses && pauses.length > 0 ? pauses : undefined,
            totalPauseSeconds:
              typeof data.totalPauseSeconds === 'number' && data.totalPauseSeconds > 0
                ? data.totalPauseSeconds
                : undefined,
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
          setErrorMessage('Zeitbuchungen konnten nicht geladen werden.');
        }
      },
    );

    let unsubAllowedUsers: (() => void) | null = null;
    if (isAdmin) {
      unsubAllowedUsers = onSnapshot(
        collection(db, 'allowedUsers'),
        (snapshot) => {
          const items: AllowedUser[] = snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              email: String(data.email || d.id),
              addedBy: String(data.addedBy || ''),
              note: typeof data.note === 'string' ? data.note : undefined,
              createdAt: Number(data.createdAt || 0),
            };
          });
          items.sort((a, b) => b.createdAt - a.createdAt);
          setAllowedUsers(items);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'allowedUsers');
          } catch {
            setErrorMessage('Freigabeliste konnte nicht geladen werden.');
          }
        },
      );
    }

    const aiUsageQuery = isAdmin
      ? collection(db, 'aiUsage')
      : query(collection(db, 'aiUsage'), where('ownerId', '==', user.uid));

    const unsubAiUsage = onSnapshot(
      aiUsageQuery,
      (snapshot) => {
        const items: AiUsageRecord[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || ''),
            userEmail: String(data.userEmail || ''),
            model: String(data.model || ''),
            feature: typeof data.feature === 'string' ? data.feature : undefined,
            promptTokens: Number(data.promptTokens || 0),
            candidateTokens: Number(data.candidateTokens || 0),
            totalTokens: Number(data.totalTokens || 0),
            estimatedCostUsd: Number(data.estimatedCostUsd || 0),
            createdAt: Number(data.createdAt || 0),
          };
        });
        items.sort((a, b) => b.createdAt - a.createdAt);
        setAiUsageRecords(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'aiUsage');
        } catch {
          // Non-fatal: keep main time tracking functional
        }
      },
    );

    return () => {
      unsubProjects();
      unsubCategories();
      unsubEntries();
      unsubAllowedUsers?.();
      unsubAiUsage();
    };
  }, [user, accessStatus, isAdmin]);

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects],
  );

  useEffect(() => {
    if (selectedProjectId && !activeProjects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId('');
    }
  }, [activeProjects, selectedProjectId]);

  useEffect(() => {
    if (selectedCategoryId && !categories.some((c) => c.id === selectedCategoryId)) {
      setSelectedCategoryId('');
    }
  }, [categories, selectedCategoryId]);

  const projectsById = useMemo(() => {
    const map: Record<string, Project> = {};
    for (const p of projects) map[p.id] = p;
    return map;
  }, [projects]);

  const categoriesById = useMemo(() => {
    const map: Record<string, Category> = {};
    for (const c of categories) map[c.id] = c;
    return map;
  }, [categories]);

  const totalsByProject = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const entry of entries) {
      if (entry.projectId) {
        totals[entry.projectId] = (totals[entry.projectId] || 0) + entry.durationSeconds;
      }
    }
    return totals;
  }, [entries]);

  const hasPendingSync = useMemo(
    () =>
      projects.some((p) => p.hasPendingWrites) ||
      categories.some((c) => c.hasPendingWrites) ||
      entries.some((e) => e.hasPendingWrites),
    [projects, categories, entries],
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
      return await signInWithGoogle();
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

  // --- Projects CRUD ---
  const handleCreateProject = async (input: {
    name: string;
    description: string;
    color: string;
  }): Promise<{ id: string; name: string } | null> => {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const currentUser = await ensureSignedIn();
      if (!currentUser) return null;

      const trimmedName = input.name.trim().slice(0, 100);
      const now = Date.now();
      const payload: Record<string, unknown> = {
        ownerId: currentUser.uid,
        name: trimmedName,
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
      return { id: ref.id, name: trimmedName };
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'projects');
      } catch {
        setErrorMessage('Projekt konnte nicht gespeichert werden.');
      }
      return null;
    } finally {
      setIsBusy(false);
    }
  };

  const handleUpdateProject = async (
    projectId: string,
    input: { name: string; description: string; color: string },
  ) => {
    if (!user) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const trimmedName = input.name.trim().slice(0, 100);
      const trimmedDesc = input.description.trim().slice(0, 500);
      await updateDoc(doc(db, 'projects', projectId), {
        name: trimmedName,
        description: trimmedDesc ? trimmedDesc : deleteField(),
        color: input.color,
        updatedAt: Date.now(),
      });
      setRunningTimers((prev) => {
        const next = prev.map((t) =>
          t.projectId === projectId ? { ...t, projectName: trimmedName } : t,
        );
        saveRunningTimers(user.uid, next);
        return next;
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `projects/${projectId}`);
      } catch {
        setErrorMessage('Projekt konnte nicht aktualisiert werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleCompleteProject = async (project: Project) => {
    if (!user) return;
    const matchingTimers = runningTimers.filter((t) => t.projectId === project.id);
    for (const t of matchingTimers) {
      await handleStopAndBook(t.id);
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
    const matchingTimers = runningTimers.filter((t) => t.projectId === project.id);
    for (const t of matchingTimers) {
      handleDiscardTimer(t.id);
    }
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await deleteDoc(doc(db, 'projects', project.id));
      if (filterProjectId === project.id) setFilterProjectId('');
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

  // --- Categories CRUD ---
  const handleCreateCategory = async (
    input: CategoryInput,
  ): Promise<{ id: string; name: string } | null> => {
    const currentUser = await ensureSignedIn();
    if (!currentUser) return null;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const trimmedName = input.name.trim().slice(0, 80);
      const now = Date.now();
      const payload: Record<string, unknown> = {
        ownerId: currentUser.uid,
        name: trimmedName,
        color: input.color,
        trackPauses: Boolean(input.trackPauses),
        legalSmoothing: Boolean(input.legalSmoothing),
        legalMaxDailyHours: input.legalMaxDailyHours,
        legalTargetDailyHours: input.legalTargetDailyHours,
        legalMinRestHours: input.legalMinRestHours,
        legalAllowWeekendWork: Boolean(input.legalAllowWeekendWork),
        createdAt: now,
        updatedAt: now,
      };
      const ref = await addDoc(collection(db, 'categories'), payload);
      if (!selectedCategoryId) setSelectedCategoryId(ref.id);
      return { id: ref.id, name: trimmedName };
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'categories');
      } catch {
        setErrorMessage('Kategorie konnte nicht gespeichert werden.');
      }
      return null;
    } finally {
      setIsBusy(false);
    }
  };

  const handleUpdateCategory = async (categoryId: string, input: CategoryInput) => {
    if (!user) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const trimmedName = input.name.trim().slice(0, 80);
      await updateDoc(doc(db, 'categories', categoryId), {
        name: trimmedName,
        color: input.color,
        trackPauses: Boolean(input.trackPauses),
        legalSmoothing: Boolean(input.legalSmoothing),
        legalMaxDailyHours: input.legalMaxDailyHours,
        legalTargetDailyHours: input.legalTargetDailyHours,
        legalMinRestHours: input.legalMinRestHours,
        legalAllowWeekendWork: Boolean(input.legalAllowWeekendWork),
        updatedAt: Date.now(),
      });
      setRunningTimers((prev) => {
        const next = prev.map((t) =>
          t.categoryId === categoryId
            ? { ...t, categoryName: trimmedName, trackPauses: Boolean(input.trackPauses) }
            : t,
        );
        saveRunningTimers(user.uid, next);
        return next;
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `categories/${categoryId}`);
      } catch {
        setErrorMessage('Kategorie konnte nicht aktualisiert werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteCategory = async (category: Category) => {
    if (!user) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await deleteDoc(doc(db, 'categories', category.id));
      if (filterCategoryId === category.id) setFilterCategoryId('');
      if (selectedCategoryId === category.id) setSelectedCategoryId('');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `categories/${category.id}`);
      } catch {
        setErrorMessage('Kategorie konnte nicht gelöscht werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  // --- Allowlist (Admin only) ---
  const handleGrantAccess = async (email: string, note: string) => {
    if (!user || !isAdmin) return;
    const normalized = email.trim().toLowerCase();
    if (!normalized) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const payload: Record<string, unknown> = {
        email: normalized,
        addedBy: ADMIN_EMAIL,
        createdAt: Date.now(),
      };
      if (note) payload.note = note.slice(0, 200);
      await setDoc(doc(db, 'allowedUsers', normalized), payload);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `allowedUsers/${normalized}`);
      } catch {
        setErrorMessage('Freigabe konnte nicht gespeichert werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleRevokeAccess = async (emailId: string) => {
    if (!user || !isAdmin) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await deleteDoc(doc(db, 'allowedUsers', emailId));
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `allowedUsers/${emailId}`);
      } catch {
        setErrorMessage('Freigabe konnte nicht entfernt werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  // --- Timers (unlimited parallel timers + Pause/Resume) ---
  const handleStartTimer = async (
    projectId: string,
    categoryId: string,
    initialNote = '',
    overrides?: { projectName?: string; categoryName?: string },
  ): Promise<RunningTimer | null> => {
    setErrorMessage(null);
    const currentUser = await ensureSignedIn();
    if (!currentUser) return null;

    const project = projectId ? activeProjects.find((p) => p.id === projectId) : undefined;
    const category = categoryId ? categoriesById[categoryId] : undefined;

    const nextTimer: RunningTimer = {
      id: createTimerId(),
      projectId: project?.id || (projectId || undefined),
      projectName: project?.name || overrides?.projectName,
      categoryId: category?.id || (categoryId || undefined),
      categoryName: category?.name || overrides?.categoryName,
      note: initialNote.trim().slice(0, 4000),
      startTime: Date.now(),
      isPaused: false,
      accumulatedPausedMs: 0,
      trackPauses: Boolean(category?.trackPauses),
      pauses: [],
    };
    setRunningTimers((prev) => {
      const next = [nextTimer, ...prev];
      saveRunningTimers(currentUser.uid, next);
      return next;
    });
    return nextTimer;
  };

  const handleSetTimerNote = (timerId: string, note: string, append = false) => {
    if (!user) return;
    const trimmed = note.trim();
    if (!trimmed) return;
    setRunningTimers((prev) => {
      const next = prev.map((t) => {
        if (t.id !== timerId) return t;
        const combined =
          append && t.note.trim() ? `${t.note.trim()}\n${trimmed}` : trimmed;
        return { ...t, note: combined.slice(0, 4000) };
      });
      saveRunningTimers(user.uid, next);
      return next;
    });
  };

  const handleTogglePauseTimer = (timerId: string) => {
    if (!user) return;
    const now = Date.now();
    setRunningTimers((prev) => {
      const next = prev.map((t) => {
        if (t.id !== timerId) return t;
        const liveCat = t.categoryId ? categoriesById[t.categoryId] : undefined;
        const shouldTrackPauses = liveCat ? Boolean(liveCat.trackPauses) : t.trackPauses;

        if (!t.isPaused) {
          // Pause timer
          return {
            ...t,
            isPaused: true,
            pausedAt: now,
            trackPauses: shouldTrackPauses,
          };
        }

        // Resume timer
        const pauseStart = t.pausedAt ?? now;
        const pauseMs = Math.max(0, now - pauseStart);
        const pauseSec = Math.max(1, Math.round(pauseMs / 1000));
        const nextPauses =
          shouldTrackPauses && t.pauses.length < 100
            ? [
                ...t.pauses,
                {
                  startTime: pauseStart,
                  endTime: Math.max(now, pauseStart),
                  durationSeconds: pauseSec,
                },
              ]
            : t.pauses;

        return {
          ...t,
          isPaused: false,
          pausedAt: undefined,
          accumulatedPausedMs: t.accumulatedPausedMs + pauseMs,
          trackPauses: shouldTrackPauses,
          pauses: nextPauses,
        };
      });
      saveRunningTimers(user.uid, next);
      return next;
    });
  };

  const handleStopAndBook = async (
    timerId: string,
    options?: { note?: string; skipNoteModal?: boolean },
  ): Promise<TimeEntry | null> => {
    const targetTimer = runningTimers.find((t) => t.id === timerId);
    if (!targetTimer) return null;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const currentUser = await ensureSignedIn();
      if (!currentUser) return null;

      const endTime = Date.now();
      const liveCat = targetTimer.categoryId ? categoriesById[targetTimer.categoryId] : undefined;
      const shouldTrackPauses = liveCat ? Boolean(liveCat.trackPauses) : targetTimer.trackPauses;

      let totalPausedMs = targetTimer.accumulatedPausedMs;
      let finalPauses: PauseInterval[] = [...targetTimer.pauses];

      if (targetTimer.isPaused && targetTimer.pausedAt) {
        const ongoingPauseMs = Math.max(0, endTime - targetTimer.pausedAt);
        totalPausedMs += ongoingPauseMs;
        if (shouldTrackPauses && finalPauses.length < 100 && ongoingPauseMs >= 1000) {
          finalPauses.push({
            startTime: targetTimer.pausedAt,
            endTime: Math.max(endTime, targetTimer.pausedAt),
            durationSeconds: Math.max(1, Math.round(ongoingPauseMs / 1000)),
          });
        }
      }

      if (!shouldTrackPauses) {
        finalPauses = [];
      }

      const activeMs = Math.max(0, endTime - targetTimer.startTime - totalPausedMs);
      const durationSeconds = Math.max(1, Math.round(activeMs / 1000));
      const totalPauseSeconds =
        shouldTrackPauses && finalPauses.length > 0
          ? finalPauses.reduce((sum, p) => sum + p.durationSeconds, 0)
          : 0;

      const existingNote = (targetTimer.note || '').trim();
      const incomingNote = (options?.note || '').trim();
      let finalNote = existingNote;
      if (incomingNote) {
        finalNote =
          existingNote && !incomingNote.includes(existingNote)
            ? `${existingNote}\n${incomingNote}`
            : incomingNote;
      }
      finalNote = finalNote.slice(0, 4000);

      const payload: Record<string, unknown> = {
        ownerId: currentUser.uid,
        startTime: targetTimer.startTime,
        endTime: Math.max(endTime, targetTimer.startTime),
        durationSeconds,
        createdAt: endTime,
        updatedAt: endTime,
      };
      if (targetTimer.projectId && targetTimer.projectName) {
        payload.projectId = targetTimer.projectId;
        payload.projectName = targetTimer.projectName.slice(0, 100);
      }
      if (targetTimer.categoryId && targetTimer.categoryName) {
        payload.categoryId = targetTimer.categoryId;
        payload.categoryName = targetTimer.categoryName.slice(0, 80);
      }
      if (finalNote) {
        payload.note = finalNote;
      }
      if (shouldTrackPauses && finalPauses.length > 0) {
        payload.pauses = finalPauses;
        payload.totalPauseSeconds = totalPauseSeconds;
      }

      setRunningTimers((prev) => {
        const next = prev.filter((t) => t.id !== timerId);
        saveRunningTimers(currentUser.uid, next);
        return next;
      });

      const newRef = await addDoc(collection(db, 'timeEntries'), payload);

      const createdEntry: TimeEntry = {
        id: newRef.id,
        ownerId: currentUser.uid,
        projectId: targetTimer.projectId,
        projectName: targetTimer.projectName,
        categoryId: targetTimer.categoryId,
        categoryName: targetTimer.categoryName,
        note: finalNote || undefined,
        startTime: targetTimer.startTime,
        endTime: Math.max(endTime, targetTimer.startTime),
        durationSeconds,
        pauses: shouldTrackPauses && finalPauses.length > 0 ? finalPauses : undefined,
        totalPauseSeconds: totalPauseSeconds > 0 ? totalPauseSeconds : undefined,
        createdAt: endTime,
        updatedAt: endTime,
      };

      if (!options?.skipNoteModal) {
        // Immediately open the full-text / voice comment modal for this booked entry
        setEditingNoteEntry(createdEntry);
        setEditingNoteIsNew(true);
      }

      return createdEntry;
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'timeEntries');
      } catch {
        setErrorMessage('Zeitbuchung konnte nicht gespeichert werden.');
      }
      return null;
    } finally {
      setIsBusy(false);
    }
  };

  const handleDiscardTimer = (timerId: string) => {
    if (!user) return;
    setRunningTimers((prev) => {
      const next = prev.filter((t) => t.id !== timerId);
      saveRunningTimers(user.uid, next);
      return next;
    });
  };

  // --- Notes & AI smoothing ---
  const handleUpdateEntryNote = async (entryId: string, note: string) => {
    if (!user) return;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await updateDoc(doc(db, 'timeEntries', entryId), {
        note: note ? note.slice(0, 4000) : deleteField(),
        updatedAt: Date.now(),
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `timeEntries/${entryId}`);
      } catch {
        setErrorMessage('Kommentar konnte nicht gespeichert werden.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handlePolishWithAi = async (input: {
    text: string;
    projectName?: string;
    categoryName?: string;
  }): Promise<string> => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Bitte melde dich zuerst an.');
    }
    const idToken = await currentUser.getIdToken();
    const res = await fetch('/api/polish-note', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      polishedText?: string;
      error?: string;
    };
    if (!res.ok || !data.polishedText) {
      throw new Error(data.error || 'KI-Glättung fehlgeschlagen.');
    }
    return data.polishedText;
  };

  // --- Voice Command Parsing (Gemini) & Execution ---
  const handleParseVoiceCommandWithAi = async (
    transcript: string,
    context: VoiceCommandContext,
  ): Promise<VoiceCommandIntent> => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Bitte melde dich zuerst an.');
    }
    const idToken = await currentUser.getIdToken();
    const res = await fetch('/api/voice-command', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        transcript,
        projects: context.activeProjects,
        categories: context.categories,
        runningTimers: context.runningTimers,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      intent?: VoiceCommandIntent;
      error?: string;
    };
    if (!res.ok || !data.intent) {
      throw new Error(data.error || 'KI-Sprachverständnis fehlgeschlagen.');
    }
    return data.intent;
  };

  const describeTimerLabel = (timer: RunningTimer): string => {
    const parts = [
      timer.projectName ? `Projekt ${timer.projectName}` : 'Ohne Projekt',
      timer.categoryName ? `Kategorie ${timer.categoryName}` : '',
    ].filter(Boolean);
    return parts.join(' · ');
  };

  const polishVoiceNoteIfPossible = async (
    rawNote: string,
    projectName?: string,
    categoryName?: string,
  ): Promise<{ text: string; polished: boolean }> => {
    const trimmed = rawNote.trim();
    if (!trimmed) return { text: '', polished: false };
    if (!isOnline || !auth.currentUser) {
      return { text: trimmed, polished: false };
    }
    try {
      const polished = await handlePolishWithAi({
        text: trimmed,
        projectName,
        categoryName,
      });
      return { text: polished.trim() || trimmed, polished: true };
    } catch {
      return { text: trimmed, polished: false };
    }
  };

  const handleExecuteVoiceIntent = async (
    intent: VoiceCommandIntent,
  ): Promise<VoiceExecutionFeedback> => {
    const base = {
      transcript: intent.rawTranscript,
      source: intent.source,
    };

    switch (intent.action) {
      case 'create': {
        const createdSteps: string[] = [];
        let resolvedProjectId = intent.projectId || '';
        let resolvedProjectName = intent.projectName || '';
        let resolvedCategoryId = intent.categoryId || '';
        let resolvedCategoryName = intent.categoryName || '';

        if (intent.createCategoryName) {
          const existingCat = categories.find(
            (c) => c.name.trim().toLowerCase() === intent.createCategoryName!.trim().toLowerCase(),
          );
          if (existingCat) {
            resolvedCategoryId = existingCat.id;
            resolvedCategoryName = existingCat.name;
            createdSteps.push(`Kategorie „${existingCat.name}“ (bereits vorhanden)`);
          } else {
            const color = PROJECT_COLORS[(categories.length + 1) % PROJECT_COLORS.length].hex;
            const createdCat = await handleCreateCategory({
              name: intent.createCategoryName,
              color,
              trackPauses: false,
              legalSmoothing: false,
              legalMaxDailyHours: 10,
              legalTargetDailyHours: 8,
              legalMinRestHours: 11,
              legalAllowWeekendWork: false,
            });
            if (!createdCat) {
              return {
                ...base,
                status: 'error',
                message: `Kategorie „${intent.createCategoryName}“ konnte nicht angelegt werden.`,
              };
            }
            resolvedCategoryId = createdCat.id;
            resolvedCategoryName = createdCat.name;
            setSelectedCategoryId(createdCat.id);
            createdSteps.push(`Kategorie „${createdCat.name}“ angelegt`);
          }
        }

        if (intent.createProjectName) {
          const existingProj = activeProjects.find(
            (p) => p.name.trim().toLowerCase() === intent.createProjectName!.trim().toLowerCase(),
          );
          if (existingProj) {
            resolvedProjectId = existingProj.id;
            resolvedProjectName = existingProj.name;
            createdSteps.push(`Projekt „${existingProj.name}“ (bereits vorhanden)`);
          } else {
            const color = PROJECT_COLORS[projects.length % PROJECT_COLORS.length].hex;
            const createdProj = await handleCreateProject({
              name: intent.createProjectName,
              description: '',
              color,
            });
            if (!createdProj) {
              return {
                ...base,
                status: 'error',
                message: `Projekt „${intent.createProjectName}“ konnte nicht angelegt werden.`,
              };
            }
            resolvedProjectId = createdProj.id;
            resolvedProjectName = createdProj.name;
            setSelectedProjectId(createdProj.id);
            createdSteps.push(`Projekt „${createdProj.name}“ angelegt`);
          }
        }

        if (createdSteps.length === 0 && !intent.startTimerAfterCreate) {
          return {
            ...base,
            status: 'warning',
            message:
              'Kein Projekt- oder Kategoriename erkannt. Sage z. B. „Lege Projekt Kundenportal an“ oder „Lege Kategorie Beratung und Projekt Kundenportal an und starte die Zeiterfassung“.',
          };
        }

        if (intent.startTimerAfterCreate) {
          if (resolvedProjectId) setSelectedProjectId(resolvedProjectId);
          if (resolvedCategoryId) setSelectedCategoryId(resolvedCategoryId);

          const polishedNote = intent.note
            ? await polishVoiceNoteIfPossible(
                intent.note,
                resolvedProjectName || undefined,
                resolvedCategoryName || undefined,
              )
            : { text: '', polished: false };

          const started = await handleStartTimer(
            resolvedProjectId,
            resolvedCategoryId,
            polishedNote.text,
            {
              projectName: resolvedProjectName || undefined,
              categoryName: resolvedCategoryName || undefined,
            },
          );
          if (!started) {
            return {
              ...base,
              status: 'error',
              message: `${createdSteps.join(' · ')} – aber die Zeiterfassung konnte nicht gestartet werden.`,
            };
          }

          const label = describeTimerLabel(started);
          const noteSuffix = started.note
            ? ` · Notiz${polishedNote.polished ? ' (KI-geglättet)' : ''}: „${started.note}“`
            : '';
          const summary =
            createdSteps.length > 0
              ? `${createdSteps.join(' & ')} und Zeiterfassung gestartet: ${label}${noteSuffix}`
              : `Zeiterfassung gestartet: ${label}${noteSuffix}`;
          return {
            ...base,
            status: 'success',
            message: summary,
            spokenMessage: `${createdSteps.join(' und ')} und Zeiterfassung gestartet für ${label}.`,
          };
        }

        const msg = `${createdSteps.join(' & ')}.`;
        return {
          ...base,
          status: 'success',
          message: msg,
          spokenMessage: msg,
        };
      }

      case 'start': {
        if (intent.unmatchedProjectQuery || intent.unmatchedCategoryQuery) {
          const missing: string[] = [];
          if (intent.unmatchedProjectQuery) {
            missing.push(`Projekt „${intent.unmatchedProjectQuery}“`);
          }
          if (intent.unmatchedCategoryQuery) {
            missing.push(`Kategorie „${intent.unmatchedCategoryQuery}“`);
          }
          const msg = `${missing.join(' und ')} wurde nicht gefunden. Sage z. B. „Lege ${missing.join(' und ')} an und starte die Zeiterfassung“.`;
          return { ...base, status: 'warning', message: msg };
        }

        const hasExplicitTarget = Boolean(intent.projectId || intent.categoryId);
        const targetProjectId = hasExplicitTarget
          ? intent.projectId || ''
          : selectedProjectId;
        const targetCategoryId = hasExplicitTarget
          ? intent.categoryId || ''
          : selectedCategoryId;

        if (intent.projectId) setSelectedProjectId(intent.projectId);
        if (intent.categoryId) setSelectedCategoryId(intent.categoryId);

        const targetProjectName =
          intent.projectName ||
          (targetProjectId ? activeProjects.find((p) => p.id === targetProjectId)?.name : undefined);
        const targetCategoryName =
          intent.categoryName ||
          (targetCategoryId ? categoriesById[targetCategoryId]?.name : undefined);

        const polishedNote = intent.note
          ? await polishVoiceNoteIfPossible(intent.note, targetProjectName, targetCategoryName)
          : { text: '', polished: false };

        const started = await handleStartTimer(
          targetProjectId,
          targetCategoryId,
          polishedNote.text,
        );
        if (!started) {
          return {
            ...base,
            status: 'error',
            message: 'Bitte melde dich zuerst an, um eine Zeiterfassung zu starten.',
          };
        }

        const label = describeTimerLabel(started);
        const noteSuffix = started.note
          ? ` · Notiz${polishedNote.polished ? ' (KI-geglättet)' : ''}: „${started.note}“`
          : '';
        return {
          ...base,
          status: 'success',
          message: `Zeiterfassung gestartet: ${label}${noteSuffix}`,
          spokenMessage: `Zeiterfassung gestartet für ${label}.`,
        };
      }

      case 'pause': {
        const activeTimers = runningTimers.filter((t) => !t.isPaused);
        if (activeTimers.length === 0) {
          return {
            ...base,
            status: 'warning',
            message:
              runningTimers.length > 0
                ? 'Alle laufenden Zeiterfassungen sind bereits pausiert.'
                : 'Es läuft aktuell keine Zeiterfassung zum Pausieren.',
          };
        }

        if (intent.applyToAll) {
          for (const t of activeTimers) {
            handleTogglePauseTimer(t.id);
          }
          return {
            ...base,
            status: 'success',
            message:
              activeTimers.length === 1
                ? `Zeiterfassung pausiert: ${describeTimerLabel(activeTimers[0])}`
                : `${activeTimers.length} laufende Zeiterfassungen pausiert.`,
            spokenMessage:
              activeTimers.length === 1
                ? 'Zeiterfassung pausiert.'
                : `${activeTimers.length} Zeiterfassungen pausiert.`,
          };
        }

        const target =
          (intent.timerId && activeTimers.find((t) => t.id === intent.timerId)) ||
          activeTimers[0];
        handleTogglePauseTimer(target.id);
        const label = describeTimerLabel(target);
        return {
          ...base,
          status: 'success',
          message: `Zeiterfassung pausiert: ${label}`,
          spokenMessage: `Zeiterfassung pausiert für ${label}.`,
        };
      }

      case 'resume': {
        const pausedTimers = runningTimers.filter((t) => t.isPaused);
        if (pausedTimers.length === 0) {
          return {
            ...base,
            status: 'warning',
            message: 'Es ist aktuell keine Zeiterfassung pausiert.',
          };
        }

        if (intent.applyToAll) {
          for (const t of pausedTimers) {
            handleTogglePauseTimer(t.id);
          }
          return {
            ...base,
            status: 'success',
            message:
              pausedTimers.length === 1
                ? `Zeiterfassung fortgesetzt: ${describeTimerLabel(pausedTimers[0])}`
                : `${pausedTimers.length} pausierte Zeiterfassungen fortgesetzt.`,
            spokenMessage:
              pausedTimers.length === 1
                ? 'Zeiterfassung fortgesetzt.'
                : `${pausedTimers.length} Zeiterfassungen fortgesetzt.`,
          };
        }

        const target =
          (intent.timerId && pausedTimers.find((t) => t.id === intent.timerId)) ||
          pausedTimers[0];
        handleTogglePauseTimer(target.id);
        const label = describeTimerLabel(target);
        return {
          ...base,
          status: 'success',
          message: `Zeiterfassung fortgesetzt: ${label}`,
          spokenMessage: `Zeiterfassung fortgesetzt für ${label}.`,
        };
      }

      case 'stop': {
        if (runningTimers.length === 0) {
          return {
            ...base,
            status: 'warning',
            message: 'Es läuft aktuell keine Zeiterfassung zum Stoppen.',
          };
        }

        if (intent.applyToAll && runningTimers.length > 1) {
          let lastBooked: TimeEntry | null = null;
          let count = 0;
          const polishedBatchNote = intent.note
            ? await polishVoiceNoteIfPossible(intent.note)
            : { text: '', polished: false };

          for (const t of runningTimers) {
            const booked = await handleStopAndBook(t.id, {
              note: polishedBatchNote.text || undefined,
              skipNoteModal: true,
            });
            if (booked) {
              lastBooked = booked;
              count += 1;
            }
          }
          if (lastBooked && !lastBooked.note) {
            setEditingNoteEntry(lastBooked);
            setEditingNoteIsNew(true);
          }
          return {
            ...base,
            status: 'success',
            message: `${count} Zeiterfassungen gestoppt und gebucht.${
              polishedBatchNote.text
                ? ` Notiz${polishedBatchNote.polished ? ' (KI-geglättet)' : ''}: „${polishedBatchNote.text}“`
                : ''
            }`,
            spokenMessage: `${count} Zeiterfassungen gestoppt und gebucht.`,
            bookedEntry: lastBooked || undefined,
          };
        }

        const target =
          (intent.timerId && runningTimers.find((t) => t.id === intent.timerId)) ||
          runningTimers[0];

        const polishedStopNote = intent.note
          ? await polishVoiceNoteIfPossible(intent.note, target.projectName, target.categoryName)
          : { text: '', polished: false };

        const hasFinalNote = Boolean(polishedStopNote.text || target.note.trim());

        // If a note was provided (or already attached to the timer), save it directly.
        // If no note exists yet, open the exact same NoteEditorModal as manual Stop.
        const booked = await handleStopAndBook(target.id, {
          note: polishedStopNote.text || undefined,
          skipNoteModal: hasFinalNote,
        });
        if (!booked) {
          return {
            ...base,
            status: 'error',
            message: 'Die Zeiterfassung konnte nicht gestoppt und gespeichert werden.',
          };
        }

        const label = describeTimerLabel(target);
        const duration = formatDurationCompact(booked.durationSeconds);
        if (booked.note) {
          return {
            ...base,
            status: 'success',
            message: `Gestoppt & gebucht (${duration}): ${label} · Notiz${polishedStopNote.polished ? ' (KI-geglättet)' : ''}: „${booked.note}“`,
            spokenMessage: `Zeiterfassung für ${label} gestoppt und mit geglätteter Notiz gespeichert.`,
            bookedEntry: booked,
          };
        }

        return {
          ...base,
          status: 'success',
          message: `Gestoppt & gebucht (${duration}): ${label}. Das Notizfenster wurde geöffnet.`,
          spokenMessage: `Zeiterfassung für ${label} gestoppt und gebucht.`,
          bookedEntry: booked,
        };
      }

      case 'add_note': {
        const noteText = (intent.note || '').trim();
        if (!noteText) {
          return {
            ...base,
            status: 'warning',
            message: 'Es wurde kein Notiztext erkannt. Sage z. B. „Notiz: Gespräch mit Kunde“.',
          };
        }

        if (runningTimers.length > 0) {
          const target =
            (intent.timerId && runningTimers.find((t) => t.id === intent.timerId)) ||
            runningTimers[0];
          const polished = await polishVoiceNoteIfPossible(
            noteText,
            target.projectName,
            target.categoryName,
          );
          handleSetTimerNote(target.id, polished.text, Boolean(intent.appendNote));
          const label = describeTimerLabel(target);
          return {
            ...base,
            status: 'success',
            message: `Notiz${polished.polished ? ' (KI-geglättet)' : ''} am laufenden Timer (${label}) gespeichert: „${polished.text}“`,
            spokenMessage: 'Notiz am laufenden Timer gespeichert.',
          };
        }

        if (entries.length > 0) {
          const latest = entries[0];
          const polished = await polishVoiceNoteIfPossible(
            noteText,
            latest.projectName,
            latest.categoryName,
          );
          const nextNote =
            intent.appendNote && latest.note?.trim()
              ? `${latest.note.trim()}\n${polished.text}`
              : polished.text;
          await handleUpdateEntryNote(latest.id, nextNote);
          const updatedEntry: TimeEntry = { ...latest, note: nextNote };
          return {
            ...base,
            status: 'success',
            message: `Notiz${polished.polished ? ' (KI-geglättet)' : ''} zur letzten Buchung gespeichert: „${polished.text}“`,
            spokenMessage: 'Notiz zur letzten Buchung gespeichert.',
            bookedEntry: updatedEntry,
          };
        }

        return {
          ...base,
          status: 'warning',
          message: 'Kein laufender Timer und keine Buchung vorhanden, um eine Notiz zu speichern.',
        };
      }

      case 'discard': {
        if (runningTimers.length === 0) {
          return {
            ...base,
            status: 'warning',
            message: 'Es läuft aktuell keine Zeiterfassung zum Verwerfen.',
          };
        }

        const targets = intent.applyToAll
          ? runningTimers
          : [
              (intent.timerId && runningTimers.find((t) => t.id === intent.timerId)) ||
                runningTimers[0],
            ];

        const label =
          targets.length === 1
            ? describeTimerLabel(targets[0])
            : `${targets.length} laufende Timer`;
        return {
          ...base,
          status: 'warning',
          message: `Soll wirklich verworfen werden (ohne Buchung): ${label}?`,
          spokenMessage: `Bitte bestätige das Verwerfen für ${label}.`,
          pendingDiscardTimers: targets,
        };
      }

      case 'status': {
        const now = Date.now();
        const todayFormatted = formatDurationCompact(todaySeconds);
        if (runningTimers.length === 0) {
          return {
            ...base,
            status: 'success',
            message: `Aktuell läuft kein Timer. Heute gebucht: ${todayFormatted}.`,
            spokenMessage: `Aktuell läuft kein Timer. Heute wurden ${todayFormatted} gebucht.`,
          };
        }

        const details = runningTimers
          .map((t) => {
            const elapsed = formatDurationCompact(getTimerElapsedSeconds(t, now));
            const state = t.isPaused ? 'pausiert' : 'läuft';
            return `${describeTimerLabel(t)} (${state}, ${elapsed})`;
          })
          .join('; ');

        return {
          ...base,
          status: 'success',
          message: `Aktiv (${runningTimers.length}): ${details}. Heute gebucht: ${todayFormatted}.`,
          spokenMessage: `${runningTimers.length === 1 ? 'Ein Timer ist aktiv' : `${runningTimers.length} Timer sind aktiv`}: ${details}. Heute gebucht: ${todayFormatted}.`,
        };
      }

      default:
        return {
          ...base,
          status: 'warning',
          message:
            intent.explanation ||
            'Befehl nicht eindeutig erkannt. Sage z. B. „Starte Projekt XY in Kategorie Z“, „Lege Kategorie Z und Projekt XY an und starte die Zeiterfassung“ oder „Stoppe die Zeiterfassung, Notiz: …“.',
        };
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

  const isApproved = accessStatus === 'approved';

  const runningProjectIds = useMemo(
    () =>
      runningTimers
        .map((t) => t.projectId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    [runningTimers],
  );

  const openShadowBufferSeconds = useMemo(() => {
    let total = 0;
    for (const cat of categories) {
      if (!cat.legalSmoothing) continue;
      const catEntries = entries.filter((e) => e.categoryId === cat.id);
      if (catEntries.length === 0) continue;
      const res = computeLegalSmoothing(catEntries, cat, { projectCarryOver: false });
      total += res.unprojectedBufferSeconds;
    }
    return total;
  }, [categories, entries]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        {/* Row 1: Brand + Sync + Auth */}
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-slate-900">Zeitwerk</h1>
              <p className="hidden text-xs text-slate-500 sm:block">
                Zeiterfassung für deine Projekte
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Sync / Offline Badge */}
            {!isOnline ? (
              <span
                title="Offline · Lokal aktiv"
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200"
              >
                <WifiOff className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Offline</span>
              </span>
            ) : hasPendingSync ? (
              <span
                title="Synchronisiere…"
                className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 ring-1 ring-sky-200"
              >
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span className="hidden sm:inline">Sync…</span>
              </span>
            ) : (
              <span
                title="Synchronisiert"
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200"
              >
                <Wifi className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Online</span>
              </span>
            )}

            {/* Auth controls */}
            {authReady && user ? (
              <div className="flex items-center gap-1.5 pl-0.5">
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
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Abmelden"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  <LogOut className="h-3.5 w-3.5" />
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

        {/* Row 2: Mobile-friendly Menu Icons Bar */}
        {isApproved && (
          <div className="border-t border-slate-100 bg-slate-50/70">
            <nav
              aria-label="Verwaltungsmenü"
              className="mx-auto flex max-w-5xl flex-wrap items-center gap-1.5 px-4 py-2 sm:gap-2 sm:px-6"
            >
              <button
                type="button"
                onClick={() => setIsProjectsOpen(true)}
                title="Projekte verwalten"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700"
              >
                <FolderKanban className="h-3.5 w-3.5 text-indigo-600" />
                <span>Projekte</span>
              </button>

              <button
                type="button"
                onClick={() => setIsCategoriesOpen(true)}
                title="Kategorien konfigurieren"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700"
              >
                <Tag className="h-3.5 w-3.5 text-indigo-600" />
                <span>Kategorien</span>
              </button>

              <button
                type="button"
                onClick={() => setIsLegalSmoothingOpen(true)}
                title="ArbZG-Glättung & Schattenkonto anzeigen"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700"
              >
                <Scale className="h-3.5 w-3.5 text-indigo-600" />
                <span>ArbZG-Glättung</span>
                {openShadowBufferSeconds > 0 && (
                  <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                    +{(openShadowBufferSeconds / 3600).toFixed(1).replace('.', ',')}h
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setIsAiUsageOpen(true)}
                title="KI-Kosten & Verbrauch anzeigen"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700"
              >
                <Coins className="h-3.5 w-3.5 text-indigo-600" />
                <span>KI-Kosten</span>
              </button>

              <button
                type="button"
                onClick={() => setVoiceTriggerCount((c) => c + 1)}
                title="Sprachsteuerung starten (Alt + V)"
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-100"
              >
                <Mic className="h-3.5 w-3.5 text-indigo-600" />
                <span>Sprache</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setIsAccessOpen(true)}
                  title="Google-Nutzer freigeben"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" />
                  <span>Freigaben</span>
                </button>
              )}
            </nav>
          </div>
        )}
      </header>

      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6">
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
              Für die Google-Anmeldung kannst du die App auch direkt in einem eigenen Browser-Tab
              öffnen.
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

        {/* Access Denied Gate for non-approved signed-in users */}
        {user && accessStatus === 'checking' ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <RefreshCw className="mx-auto h-7 w-7 animate-spin text-indigo-600" />
            <p className="mt-3 text-sm font-medium text-slate-700">Prüfe Zugriffsberechtigung…</p>
          </div>
        ) : user && accessStatus === 'denied' ? (
          <section className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
              <Lock className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-slate-900">
              Zugriff noch nicht freigegeben
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Du bist angemeldet als <span className="font-semibold text-slate-900">{user.email}</span>.
              Diese App ist privat – bitte wende dich an den Administrator, um dein Google-Konto
              freizuschalten.
            </p>
            <button
              type="button"
              onClick={handleSignOut}
              className="mt-6 inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" />
              Abmelden / Konto wechseln
            </button>
          </section>
        ) : (
          <>
            {/* Voice Control Bar */}
            <VoiceControlBar
              activeProjects={activeProjects}
              categories={categories}
              runningTimers={runningTimers}
              isOnline={isOnline}
              isAuthenticated={Boolean(user && isApproved)}
              isBusy={isBusy}
              externalTriggerCount={voiceTriggerCount}
              onParseWithAi={handleParseVoiceCommandWithAi}
              onExecuteIntent={handleExecuteVoiceIntent}
              onOpenNoteEditor={(entry) => {
                setEditingNoteEntry(entry);
                setEditingNoteIsNew(false);
              }}
              onConfirmDiscardTimers={(timerIds) => {
                for (const id of timerIds) {
                  handleDiscardTimer(id);
                }
              }}
            />

            {/* Hero Start-Stop Timers (unlimited parallel) */}
            <TimerCard
              activeProjects={activeProjects}
              categories={categories}
              runningTimers={runningTimers}
              selectedProjectId={selectedProjectId}
              selectedCategoryId={selectedCategoryId}
              onSelectProject={setSelectedProjectId}
              onSelectCategory={setSelectedCategoryId}
              onStartTimer={async (projectId, categoryId) => {
                await handleStartTimer(projectId, categoryId);
              }}
              onTogglePauseTimer={handleTogglePauseTimer}
              onStopAndBook={async (timerId) => {
                await handleStopAndBook(timerId);
              }}
              onDiscardTimer={handleDiscardTimer}
              onOpenProjectsModal={() => setIsProjectsOpen(true)}
              onOpenCategoriesModal={() => setIsCategoriesOpen(true)}
              isOnline={isOnline}
              isAuthenticated={Boolean(user && isApproved)}
              isBusy={isBusy}
            />

            {/* KPI Summary Row */}
            <section aria-label="Zeitübersicht" className="grid grid-cols-3 gap-2.5 sm:gap-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs sm:p-4">
                <p className="truncate text-[11px] font-medium text-slate-500 sm:text-xs">Heute</p>
                <p className="font-mono-timer mt-1 truncate text-base font-bold text-slate-900 sm:text-2xl">
                  {formatDurationHoursNumber(todaySeconds)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs sm:p-4">
                <p className="truncate text-[11px] font-medium text-slate-500 sm:text-xs">
                  Diese Woche
                </p>
                <p className="font-mono-timer mt-1 truncate text-base font-bold text-slate-900 sm:text-2xl">
                  {formatDurationHoursNumber(weekSeconds)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs sm:p-4">
                <p className="truncate text-[11px] font-medium text-slate-500 sm:text-xs">Gesamt</p>
                <p className="font-mono-timer mt-1 truncate text-base font-bold text-slate-900 sm:text-2xl">
                  {formatDurationHoursNumber(totalSeconds)}
                </p>
              </div>
            </section>

            {/* Full-width Filterable Time Entries */}
            <TimeEntriesList
              entries={entries}
              projects={projects}
              categories={categories}
              projectsById={projectsById}
              categoriesById={categoriesById}
              filterProjectId={filterProjectId}
              filterCategoryId={filterCategoryId}
              onChangeFilterProject={setFilterProjectId}
              onChangeFilterCategory={setFilterCategoryId}
              onOpenNoteEditor={(entry) => {
                setEditingNoteEntry(entry);
                setEditingNoteIsNew(false);
              }}
              onDeleteEntry={handleDeleteEntry}
              onOpenLegalSmoothing={() => setIsLegalSmoothingOpen(true)}
              isBusy={isBusy}
            />
          </>
        )}
      </main>

      {/* Modals */}
      <ProjectsModal
        isOpen={isProjectsOpen}
        onClose={() => setIsProjectsOpen(false)}
        projects={projects}
        totalsByProject={totalsByProject}
        runningProjectIds={runningProjectIds}
        onCreateProject={async (input) => {
          await handleCreateProject(input);
        }}
        onUpdateProject={handleUpdateProject}
        onCompleteProject={handleCompleteProject}
        onReopenProject={handleReopenProject}
        onDeleteProject={handleDeleteProject}
        isBusy={isBusy}
      />

      <CategoriesModal
        isOpen={isCategoriesOpen}
        onClose={() => setIsCategoriesOpen(false)}
        categories={categories}
        onCreateCategory={async (input) => {
          await handleCreateCategory(input);
        }}
        onUpdateCategory={handleUpdateCategory}
        onDeleteCategory={handleDeleteCategory}
        isBusy={isBusy}
      />

      <LegalSmoothingModal
        isOpen={isLegalSmoothingOpen}
        onClose={() => setIsLegalSmoothingOpen(false)}
        categories={categories}
        entries={entries}
        onOpenCategoriesModal={() => setIsCategoriesOpen(true)}
      />

      {isAdmin && (
        <AccessControlModal
          isOpen={isAccessOpen}
          onClose={() => setIsAccessOpen(false)}
          allowedUsers={allowedUsers}
          onGrantAccess={handleGrantAccess}
          onRevokeAccess={handleRevokeAccess}
          isBusy={isBusy}
        />
      )}

      <AiUsageModal
        isOpen={isAiUsageOpen}
        onClose={() => setIsAiUsageOpen(false)}
        records={aiUsageRecords}
        isAdmin={isAdmin}
      />

      <NoteEditorModal
        entry={editingNoteEntry}
        project={
          editingNoteEntry?.projectId ? projectsById[editingNoteEntry.projectId] : undefined
        }
        category={
          editingNoteEntry?.categoryId
            ? categoriesById[editingNoteEntry.categoryId]
            : undefined
        }
        isNewBooking={editingNoteIsNew}
        isOnline={isOnline}
        onSave={handleUpdateEntryNote}
        onPolishWithAi={handlePolishWithAi}
        onClose={() => {
          setEditingNoteEntry(null);
          setEditingNoteIsNew(false);
        }}
        isBusy={isBusy}
      />
    </div>
  );
}
