import { useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck, UserPlus, Trash2, X, Mail } from 'lucide-react';
import { ADMIN_EMAIL, type AllowedUser } from '../types';

interface AccessControlModalProps {
  isOpen: boolean;
  onClose: () => void;
  allowedUsers: AllowedUser[];
  onGrantAccess: (email: string, note: string) => Promise<void>;
  onRevokeAccess: (emailId: string) => Promise<void>;
  isBusy: boolean;
}

export function AccessControlModal({
  isOpen,
  onClose,
  allowedUsers,
  onGrantAccess,
  onRevokeAccess,
  isBusy,
}: AccessControlModalProps) {
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');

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
    const normalized = email.trim().toLowerCase();
    if (!normalized) return;
    await onGrantAccess(normalized, note.trim());
    setEmail('');
    setNote('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Google-Nutzer freigeben"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">Zugriff &amp; Freigaben</h2>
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
          <p className="text-xs leading-relaxed text-slate-600">
            Diese App ist nicht öffentlich registrierbar. Nur dein Administratorkonto und die hier
            ausdrücklich freigegebenen Google-E-Mail-Adressen können die App nutzen.
          </p>

          <form
            onSubmit={handleSubmit}
            className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
          >
            <div className="flex flex-col gap-1">
              <label htmlFor="allow-email" className="text-xs font-medium text-slate-700">
                Google-E-Mail-Adresse freigeben *
              </label>
              <input
                id="allow-email"
                type="email"
                required
                maxLength={320}
                placeholder="name@gmail.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="allow-note" className="text-xs font-medium text-slate-700">
                Notiz / Name (optional)
              </label>
              <input
                id="allow-note"
                type="text"
                maxLength={200}
                placeholder="z. B. Max Mustermann"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={isBusy || !email.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Person freigeben
              </button>
            </div>
          </form>

          {/* Admin entry */}
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Freigegebene Konten ({allowedUsers.length + 1})
            </h3>

            <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/40 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <Mail className="h-4 w-4 text-indigo-600" />
                <div>
                  <div className="text-sm font-medium text-slate-900">{ADMIN_EMAIL}</div>
                  <div className="text-[11px] text-indigo-700">Administrator (immer freigegeben)</div>
                </div>
              </div>
            </div>

            {allowedUsers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-500">
                Aktuell sind keine weiteren Google-Nutzer freigegeben.
              </div>
            ) : (
              allowedUsers.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-900">{entry.email}</div>
                    {entry.note && (
                      <div className="truncate text-xs text-slate-500">{entry.note}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onRevokeAccess(entry.id)}
                    title="Freigabe entziehen"
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Entfernen
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
