import { useEffect, useState, type FormEvent } from 'react';
import {
  Plus,
  CheckCircle2,
  RotateCcw,
  FolderOpen,
  Archive,
  Trash2,
  Pencil,
  Check,
  X,
  Clock,
} from 'lucide-react';
import { PROJECT_COLORS, type Project, type ProjectStatus } from '../types';
import { formatDurationCompact } from '../utils/time';

interface ProjectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: Project[];
  totalsByProject: Record<string, number>;
  runningProjectIds: string[];
  onCreateProject: (input: { name: string; description: string; color: string }) => Promise<void>;
  onUpdateProject: (
    projectId: string,
    input: { name: string; description: string; color: string },
  ) => Promise<void>;
  onCompleteProject: (project: Project) => Promise<void>;
  onReopenProject: (project: Project) => Promise<void>;
  onDeleteProject: (project: Project) => Promise<void>;
  isBusy: boolean;
}

export function ProjectsModal({
  isOpen,
  onClose,
  projects,
  totalsByProject,
  runningProjectIds,
  onCreateProject,
  onUpdateProject,
  onCompleteProject,
  onReopenProject,
  onDeleteProject,
  isBusy,
}: ProjectsModalProps) {
  const [tab, setTab] = useState<ProjectStatus>('active');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState<string>(PROJECT_COLORS[0].hex);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editColor, setEditColor] = useState<string>(PROJECT_COLORS[0].hex);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (projects.filter((p) => p.status === 'active').length === 0) {
      setShowCreateForm(true);
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, projects]);

  if (!isOpen) return null;

  const activeProjects = projects.filter((p) => p.status === 'active');
  const completedProjects = projects.filter((p) => p.status === 'completed');
  const visibleProjects = tab === 'active' ? activeProjects : completedProjects;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;
    await onCreateProject({
      name: trimmedName,
      description: description.trim(),
      color,
    });
    setName('');
    setDescription('');
    setColor(PROJECT_COLORS[(projects.length + 1) % PROJECT_COLORS.length].hex);
    setShowCreateForm(false);
    setTab('active');
  };

  const startEdit = (project: Project) => {
    setEditingId(project.id);
    setEditName(project.name);
    setEditDescription(project.description || '');
    setEditColor(project.color);
    setConfirmDeleteId(null);
  };

  const saveEdit = async (e: FormEvent, projectId: string) => {
    e.preventDefault();
    const trimmed = editName.trim();
    if (!trimmed) return;
    await onUpdateProject(projectId, {
      name: trimmed,
      description: editDescription.trim(),
      color: editColor,
    });
    setEditingId(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Projekte verwalten"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">Projekte verwalten</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(!showCreateForm)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
            >
              {showCreateForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {showCreateForm ? 'Abbrechen' : 'Neues Projekt'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Schließen"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-4 overflow-y-auto p-5">
          {showCreateForm && (
            <form
              onSubmit={handleSubmit}
              className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
            >
              <div className="flex flex-col gap-1">
                <label htmlFor="modal-project-name" className="text-xs font-medium text-slate-700">
                  Projektname *
                </label>
                <input
                  id="modal-project-name"
                  type="text"
                  required
                  autoFocus
                  maxLength={100}
                  placeholder="z. B. Website-Relaunch"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="modal-project-desc" className="text-xs font-medium text-slate-700">
                  Beschreibung (optional)
                </label>
                <input
                  id="modal-project-desc"
                  type="text"
                  maxLength={500}
                  placeholder="Kurze Notiz zum Projekt"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-slate-700">Farbe</span>
                <div className="flex flex-wrap gap-2">
                  {PROJECT_COLORS.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      aria-label={swatch.name}
                      onClick={() => setColor(swatch.hex)}
                      className={`h-6 w-6 rounded-full transition-transform ${
                        color === swatch.hex
                          ? 'scale-110 ring-2 ring-slate-900 ring-offset-2'
                          : 'hover:scale-105'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={isBusy || !name.trim()}
                  className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  Projekt anlegen
                </button>
              </div>
            </form>
          )}

          {/* Tabs */}
          <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setTab('active')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                tab === 'active'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Aktiv ({activeProjects.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('completed')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                tab === 'completed'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Archive className="h-3.5 w-3.5" />
              Abgeschlossen ({completedProjects.length})
            </button>
          </div>

          {/* List */}
          <div className="flex flex-col gap-2">
            {visibleProjects.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center">
                <p className="text-sm font-medium text-slate-600">
                  {tab === 'active'
                    ? 'Noch keine aktiven Projekte'
                    : 'Keine abgeschlossenen Projekte'}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  {tab === 'active'
                    ? 'Lege dein erstes Projekt an, um Zeiten darauf zu buchen.'
                    : 'Abgeschlossene Projekte erscheinen hier im Archiv.'}
                </p>
              </div>
            ) : (
              visibleProjects.map((project) => {
                const isRunningHere = runningProjectIds.includes(project.id);
                const totalSecs = totalsByProject[project.id] || 0;
                const isEditing = editingId === project.id;

                if (isEditing) {
                  return (
                    <form
                      key={project.id}
                      onSubmit={(e) => saveEdit(e, project.id)}
                      className="flex flex-col gap-2.5 rounded-xl border border-indigo-300 bg-indigo-50/30 p-3.5"
                    >
                      <input
                        type="text"
                        required
                        autoFocus
                        maxLength={100}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Projektname"
                        className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        maxLength={500}
                        value={editDescription}
                        onChange={(e) => setEditDescription(e.target.value)}
                        placeholder="Beschreibung (optional)"
                        className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1.5">
                          {PROJECT_COLORS.map((swatch) => (
                            <button
                              key={swatch.hex}
                              type="button"
                              aria-label={swatch.name}
                              onClick={() => setEditColor(swatch.hex)}
                              className={`h-5 w-5 rounded-full ${
                                editColor === swatch.hex
                                  ? 'scale-110 ring-2 ring-slate-900 ring-offset-1'
                                  : ''
                              }`}
                              style={{ backgroundColor: swatch.hex }}
                            />
                          ))}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-200/70"
                          >
                            Abbrechen
                          </button>
                          <button
                            type="submit"
                            disabled={isBusy || !editName.trim()}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Speichern
                          </button>
                        </div>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={project.id}
                    className="rounded-xl border border-slate-200 bg-white p-3.5"
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: project.color }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-slate-900">
                            {project.name}
                          </span>
                          {isRunningHere && (
                            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-indigo-600" />
                          )}
                        </div>
                        {project.description && (
                          <p className="mt-0.5 text-xs text-slate-500">{project.description}</p>
                        )}
                        <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                            <Clock className="h-3 w-3 text-slate-400" />
                            {formatDurationCompact(totalSecs)}
                          </span>
                          {project.hasPendingWrites && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                              Lokal
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2">
                      {project.status === 'active' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onCompleteProject(project)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Abschließen
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onReopenProject(project)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-indigo-700 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Wieder öffnen
                        </button>
                      )}

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(project)}
                          title="Projekt bearbeiten"
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>

                        {confirmDeleteId === project.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                await onDeleteProject(project);
                                setConfirmDeleteId(null);
                              }}
                              className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-700"
                            >
                              Löschen?
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                            >
                              Nein
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(project.id)}
                            title="Projekt löschen"
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
