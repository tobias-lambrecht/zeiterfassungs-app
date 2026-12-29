import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Tag, Trash2, Pencil, Check, X } from 'lucide-react';
import {
  DEFAULT_CATEGORY_SUGGESTIONS,
  PROJECT_COLORS,
  type Category,
} from '../types';

interface CategoriesModalProps {
  isOpen: boolean;
  onClose: () => void;
  categories: Category[];
  onCreateCategory: (input: { name: string; color: string }) => Promise<void>;
  onUpdateCategory: (
    categoryId: string,
    input: { name: string; color: string },
  ) => Promise<void>;
  onDeleteCategory: (category: Category) => Promise<void>;
  isBusy: boolean;
}

export function CategoriesModal({
  isOpen,
  onClose,
  categories,
  onCreateCategory,
  onUpdateCategory,
  onDeleteCategory,
  isBusy,
}: CategoriesModalProps) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(PROJECT_COLORS[1].hex);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState<string>(PROJECT_COLORS[1].hex);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    await onCreateCategory({ name: trimmed, color });
    setName('');
    setColor(PROJECT_COLORS[(categories.length + 2) % PROJECT_COLORS.length].hex);
  };

  const startEdit = (cat: Category) => {
    setEditingId(cat.id);
    setEditName(cat.name);
    setEditColor(cat.color);
    setConfirmDeleteId(null);
  };

  const saveEdit = async (e: FormEvent, categoryId: string) => {
    e.preventDefault();
    const trimmed = editName.trim();
    if (!trimmed) return;
    await onUpdateCategory(categoryId, { name: trimmed, color: editColor });
    setEditingId(null);
  };

  const existingNamesLower = new Set(categories.map((c) => c.name.toLowerCase()));
  const availableSuggestions = DEFAULT_CATEGORY_SUGGESTIONS.filter(
    (s) => !existingNamesLower.has(s.name.toLowerCase()),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Kategorien konfigurieren"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Tag className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">Kategorien konfigurieren</h2>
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
          <form
            onSubmit={handleSubmit}
            className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
          >
            <div className="flex flex-col gap-1">
              <label htmlFor="new-category-name" className="text-xs font-medium text-slate-700">
                Neue Kategorie *
              </label>
              <input
                id="new-category-name"
                type="text"
                required
                maxLength={80}
                placeholder="z. B. Entwicklung, Meeting, Beratung"
                value={name}
                onChange={(e) => setName(e.target.value)}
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

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={isBusy || !name.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Kategorie anlegen
              </button>
            </div>
          </form>

          {/* Quick suggestions */}
          {availableSuggestions.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-slate-500">Schnell hinzufügen:</span>
              <div className="flex flex-wrap gap-1.5">
                {availableSuggestions.map((suggestion) => (
                  <button
                    key={suggestion.name}
                    type="button"
                    disabled={isBusy}
                    onClick={() => onCreateCategory(suggestion)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 disabled:opacity-50"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: suggestion.color }}
                    />
                    + {suggestion.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* List */}
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Deine Kategorien ({categories.length})
            </h3>
            {categories.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
                Noch keine Kategorien angelegt. Wähle einen Vorschlag oben oder erstelle eine eigene Kategorie.
              </div>
            ) : (
              categories.map((cat) => {
                if (editingId === cat.id) {
                  return (
                    <form
                      key={cat.id}
                      onSubmit={(e) => saveEdit(e, cat.id)}
                      className="flex flex-col gap-2.5 rounded-xl border border-indigo-300 bg-indigo-50/30 p-3"
                    >
                      <input
                        type="text"
                        required
                        autoFocus
                        maxLength={80}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Kategoriename"
                        className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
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
                    key={cat.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="text-sm font-medium text-slate-900">{cat.name}</span>
                      {cat.hasPendingWrites && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                          Lokal
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => startEdit(cat)}
                        title="Kategorie bearbeiten"
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>

                      {confirmDeleteId === cat.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              await onDeleteCategory(cat);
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
                          onClick={() => setConfirmDeleteId(cat.id)}
                          title="Kategorie löschen"
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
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
