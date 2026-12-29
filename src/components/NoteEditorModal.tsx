import { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Sparkles,
  RotateCcw,
  Save,
  X,
  Clock,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type { Category, Project, TimeEntry } from '../types';
import { formatDurationCompact, formatTimeOfDay } from '../utils/time';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

interface NoteEditorModalProps {
  entry: TimeEntry | null;
  project?: Project;
  category?: Category;
  isNewBooking?: boolean;
  isOnline: boolean;
  onSave: (entryId: string, note: string) => Promise<void>;
  onPolishWithAi: (input: {
    text: string;
    projectName?: string;
    categoryName?: string;
  }) => Promise<string>;
  onClose: () => void;
  isBusy: boolean;
}

export function NoteEditorModal({
  entry,
  project,
  category,
  isNewBooking = false,
  isOnline,
  onSave,
  onPolishWithAi,
  onClose,
  isBusy,
}: NoteEditorModalProps) {
  const [text, setText] = useState('');
  const [interimText, setInterimText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isPolishing, setIsPolishing] = useState(false);
  const [previousTextBeforeAi, setPreviousTextBeforeAi] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechSupported = typeof window !== 'undefined' && getSpeechRecognitionCtor() !== null;

  useEffect(() => {
    if (!entry) return;
    setText(entry.note || '');
    setInterimText('');
    setPreviousTextBeforeAi(null);
    setLocalError(null);
    setIsListening(false);
  }, [entry]);

  useEffect(() => {
    if (!entry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopDictation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      recognitionRef.current?.stop();
      recognitionRef.current = null;
    };
  }, [entry, onClose]);

  const stopDictation = () => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore already-stopped errors
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
    setInterimText('');
  };

  const toggleDictation = () => {
    if (isListening) {
      stopDictation();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setLocalError(
        'Spracheingabe wird von diesem Browser leider nicht unterstützt. Nutze Chrome, Edge oder Safari.',
      );
      return;
    }

    setLocalError(null);
    try {
      const recognition = new Ctor();
      recognition.lang = 'de-DE';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = result[0]?.transcript || '';
          if (result.isFinal) {
            finalChunk += transcript;
          } else {
            interimChunk += transcript;
          }
        }
        if (finalChunk.trim()) {
          setText((prev) => {
            const sep = prev.trim() ? ' ' : '';
            return `${prev.trimEnd()}${sep}${finalChunk.trim()}`.slice(0, 4000);
          });
        }
        setInterimText(interimChunk.trim());
      };

      recognition.onerror = (event) => {
        if (event.error === 'not-allowed') {
          setLocalError('Mikrofonzugriff wurde verweigert. Bitte erlaube das Mikrofon im Browser.');
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setLocalError('Spracheingabe unterbrochen. Bitte erneut starten.');
        }
        setIsListening(false);
        setInterimText('');
      };

      recognition.onend = () => {
        setIsListening(false);
        setInterimText('');
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      setLocalError('Spracheingabe konnte nicht gestartet werden.');
      setIsListening(false);
    }
  };

  const handlePolish = async () => {
    stopDictation();
    const trimmed = text.trim();
    if (!trimmed) {
      setLocalError('Bitte gib zuerst einen Kommentar ein oder diktiere ihn.');
      return;
    }
    if (!isOnline) {
      setLocalError(
        'Offline: Die KI-Glättung benötigt eine Internetverbindung. Du kannst deinen Text jetzt lokal speichern und später glätten.',
      );
      return;
    }

    setLocalError(null);
    setIsPolishing(true);
    try {
      const original = text;
      const polished = await onPolishWithAi({
        text: trimmed,
        projectName: project?.name || entry?.projectName,
        categoryName: category?.name || entry?.categoryName,
      });
      setPreviousTextBeforeAi(original);
      setText(polished.slice(0, 4000));
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'KI-Glättung fehlgeschlagen. Bitte später erneut versuchen.',
      );
    } finally {
      setIsPolishing(false);
    }
  };

  const handleSave = async () => {
    if (!entry) return;
    stopDictation();
    await onSave(entry.id, text.trim());
    onClose();
  };

  if (!entry) return null;

  const projectColor = project?.color || '#4f46e5';
  const categoryColor = category?.color || '#0d9488';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-xs sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Kommentar zur Zeitbuchung"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopDictation();
          onClose();
        }
      }}
    >
      <div className="flex h-[86vh] max-h-[760px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Top bar */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              {isNewBooking ? 'Zeit gebucht — Was wurde gemacht?' : 'Tätigkeitsbericht bearbeiten'}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              <span
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-semibold"
                style={{ backgroundColor: `${projectColor}15`, color: projectColor }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: projectColor }}
                />
                {project?.name || entry.projectName}
              </span>

              {(category?.name || entry.categoryName) && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-semibold"
                  style={{ backgroundColor: `${categoryColor}15`, color: categoryColor }}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: categoryColor }}
                  />
                  {category?.name || entry.categoryName}
                </span>
              )}

              <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                {formatDurationCompact(entry.durationSeconds)} ({formatTimeOfDay(entry.startTime)} –{' '}
                {formatTimeOfDay(entry.endTime)})
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopDictation();
              onClose();
            }}
            aria-label="Schließen"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Voice & AI Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleDictation}
              disabled={!speechSupported || isPolishing}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                isListening
                  ? 'bg-rose-600 text-white shadow-xs hover:bg-rose-700'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {isListening ? (
                <>
                  <MicOff className="h-3.5 w-3.5 animate-pulse" />
                  Diktat stoppen
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5 text-indigo-600" />
                  Diktieren
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handlePolish}
              disabled={isPolishing || !text.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPolishing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  KI glättet…
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  Mit KI glätten
                </>
              )}
            </button>

            {previousTextBeforeAi !== null && (
              <button
                type="button"
                onClick={() => {
                  setText(previousTextBeforeAi);
                  setPreviousTextBeforeAi(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/70"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Original wiederherstellen
              </button>
            )}
          </div>

          <span className="text-[11px] text-slate-400">{text.length} / 4000</span>
        </div>

        {/* Alerts */}
        {localError && (
          <div
            role="alert"
            className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{localError}</span>
          </div>
        )}

        {isListening && (
          <div className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2 text-xs text-rose-800">
            <span className="h-2 w-2 animate-ping rounded-full bg-rose-600" />
            <span className="font-medium">Hört zu (Deutsch)…</span>
            {interimText && <span className="truncate italic text-rose-700">{interimText}</span>}
          </div>
        )}

        {/* Full-text editor */}
        <div className="flex flex-1 flex-col p-5">
          <textarea
            autoFocus
            maxLength={4000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Beschreibe oder diktiere, was du in dieser Zeit erledigt hast…"
            className="h-full min-h-[220px] w-full flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50/50 p-4 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-5 py-3.5">
          <button
            type="button"
            onClick={() => {
              stopDictation();
              onClose();
            }}
            className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
          >
            {isNewBooking ? 'Ohne Kommentar schließen' : 'Abbrechen'}
          </button>

          <button
            type="button"
            disabled={isBusy || isPolishing}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            Kommentar speichern
          </button>
        </div>
      </div>
    </div>
  );
}
