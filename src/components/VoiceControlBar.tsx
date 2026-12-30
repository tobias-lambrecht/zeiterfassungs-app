import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Sparkles,
  Volume2,
  VolumeX,
  Send,
  HelpCircle,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  X,
  FileText,
  Trash2,
  WifiOff,
} from 'lucide-react';
import type { Category, Project, RunningTimer, TimeEntry } from '../types';
import {
  getSpeechRecognitionCtor,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  speakText,
  stopSpeaking,
  type SpeechRecognitionLike,
} from '../utils/speech';
import {
  parseVoiceCommandLocal,
  type VoiceCommandContext,
  type VoiceCommandIntent,
} from '../utils/voiceCommands';

export interface VoiceExecutionFeedback {
  status: 'success' | 'warning' | 'error';
  message: string;
  spokenMessage?: string;
  transcript: string;
  source: 'local' | 'ai';
  bookedEntry?: TimeEntry;
  needsNoteFollowUp?: boolean;
  pendingDiscardTimers?: RunningTimer[];
}

interface VoiceControlBarProps {
  activeProjects: Project[];
  categories: Category[];
  runningTimers: RunningTimer[];
  isOnline: boolean;
  isAuthenticated: boolean;
  isBusy: boolean;
  externalTriggerCount?: number;
  onParseWithAi: (
    transcript: string,
    context: VoiceCommandContext,
  ) => Promise<VoiceCommandIntent>;
  onExecuteIntent: (intent: VoiceCommandIntent) => Promise<VoiceExecutionFeedback>;
  onSaveFollowUpNote: (entryId: string, note: string) => Promise<void>;
  onOpenNoteEditor: (entry: TimeEntry) => void;
  onConfirmDiscardTimers: (timerIds: string[]) => void;
}

const TTS_STORAGE_KEY = 'zeitwerk_voice_tts_enabled';
const AI_STORAGE_KEY = 'zeitwerk_voice_ai_enabled';

function loadBoolPref(key: string, fallback: boolean): boolean {
  try {
    const val = window.localStorage.getItem(key);
    if (val === 'true') return true;
    if (val === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

export function VoiceControlBar({
  activeProjects,
  categories,
  runningTimers,
  isOnline,
  isAuthenticated,
  isBusy,
  externalTriggerCount = 0,
  onParseWithAi,
  onExecuteIntent,
  onSaveFollowUpNote,
  onOpenNoteEditor,
  onConfirmDiscardTimers,
}: VoiceControlBarProps) {
  const [isListening, setIsListening] = useState(false);
  const [listenMode, setListenMode] = useState<'command' | 'note'>('command');
  const [isProcessing, setIsProcessing] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [feedback, setFeedback] = useState<VoiceExecutionFeedback | null>(null);
  const [followUpNoteText, setFollowUpNoteText] = useState('');
  const [showHelp, setShowHelp] = useState(false);

  const [ttsEnabled, setTtsEnabled] = useState(() => loadBoolPref(TTS_STORAGE_KEY, true));
  const [aiEnabled, setAiEnabled] = useState(() => loadBoolPref(AI_STORAGE_KEY, true));

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalBufferRef = useRef('');
  const latestInterimRef = useRef('');
  const listenModeRef = useRef<'command' | 'note'>('command');
  const lastTriggerRef = useRef(externalTriggerCount);

  const speechSupported = isSpeechRecognitionSupported();
  const ttsSupported = isSpeechSynthesisSupported();

  const toggleTts = () => {
    setTtsEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(TTS_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      if (!next) stopSpeaking();
      return next;
    });
  };

  const toggleAi = () => {
    setAiEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AI_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore already-stopped errors
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  const announce = useCallback(
    (text: string) => {
      if (ttsEnabled && ttsSupported && text.trim()) {
        speakText(text, 'de-DE');
      }
    },
    [ttsEnabled, ttsSupported],
  );

  const processTranscript = useCallback(
    async (rawText: string) => {
      const transcript = rawText.trim();
      if (!transcript) return;

      setIsProcessing(true);
      setLiveTranscript('');

      const context: VoiceCommandContext = {
        activeProjects: activeProjects.map((p) => ({ id: p.id, name: p.name })),
        categories: categories.map((c) => ({ id: c.id, name: c.name })),
        runningTimers: runningTimers.map((t) => ({
          id: t.id,
          projectId: t.projectId,
          projectName: t.projectName,
          categoryId: t.categoryId,
          categoryName: t.categoryName,
          isPaused: t.isPaused,
        })),
      };

      try {
        let intent: VoiceCommandIntent | null = null;

        if (aiEnabled && isOnline && isAuthenticated) {
          try {
            intent = await onParseWithAi(transcript, context);
          } catch {
            // Seamless fallback to local parser if AI is unavailable or unconfigured
            intent = null;
          }
        }

        if (!intent) {
          intent = parseVoiceCommandLocal(transcript, context);
        }

        const result = await onExecuteIntent(intent);
        setFeedback(result);
        setFollowUpNoteText(result.bookedEntry?.note || '');
        announce(result.spokenMessage || result.message);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Sprachbefehl konnte nicht ausgeführt werden.';
        setFeedback({
          status: 'error',
          message: msg,
          transcript,
          source: 'local',
        });
        announce(msg);
      } finally {
        setIsProcessing(false);
      }
    },
    [
      activeProjects,
      categories,
      runningTimers,
      aiEnabled,
      isOnline,
      isAuthenticated,
      onParseWithAi,
      onExecuteIntent,
      announce,
    ],
  );

  const handleSaveFollowUp = useCallback(
    async (entry: TimeEntry, noteText: string) => {
      const trimmed = noteText.trim();
      if (!trimmed) return;
      setIsProcessing(true);
      try {
        await onSaveFollowUpNote(entry.id, trimmed);
        const updatedEntry: TimeEntry = { ...entry, note: trimmed };
        setFeedback({
          status: 'success',
          message: `Notiz gespeichert: „${trimmed}“`,
          spokenMessage: 'Notiz wurde gespeichert.',
          transcript: trimmed,
          source: 'local',
          bookedEntry: updatedEntry,
          needsNoteFollowUp: false,
        });
        setFollowUpNoteText('');
        announce('Notiz wurde gespeichert.');
      } catch {
        setFeedback({
          status: 'error',
          message: 'Notiz konnte nicht gespeichert werden.',
          transcript: trimmed,
          source: 'local',
          bookedEntry: entry,
          needsNoteFollowUp: true,
        });
      } finally {
        setIsProcessing(false);
      }
    },
    [onSaveFollowUpNote, announce],
  );

  const startListening = useCallback(
    (mode: 'command' | 'note' = 'command') => {
      if (isListening) {
        stopListening();
        return;
      }

      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setFeedback({
          status: 'error',
          message:
            'Spracherkennung wird von diesem Browser nicht unterstützt. Nutze Chrome, Edge oder Safari – oder tippe den Befehl direkt ein.',
          transcript: '',
          source: 'local',
        });
        return;
      }

      stopSpeaking();
      finalBufferRef.current = '';
      latestInterimRef.current = '';
      listenModeRef.current = mode;
      setListenMode(mode);
      setLiveTranscript('');

      try {
        const recognition = new Ctor();
        recognition.lang = 'de-DE';
        recognition.continuous = false;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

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
            finalBufferRef.current = `${finalBufferRef.current} ${finalChunk}`.trim();
          }
          latestInterimRef.current = interimChunk.trim();
          setLiveTranscript(
            `${finalBufferRef.current} ${latestInterimRef.current}`.trim(),
          );
        };

        recognition.onerror = (event) => {
          setIsListening(false);
          recognitionRef.current = null;
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            setFeedback({
              status: 'error',
              message:
                'Mikrofonzugriff wurde verweigert. Bitte erlaube das Mikrofon in den Browser-Einstellungen.',
              transcript: '',
              source: 'local',
            });
          } else if (event.error === 'no-speech') {
            setFeedback({
              status: 'warning',
              message: 'Keine Sprache erkannt. Bitte sprich direkt nach dem Klick auf das Mikrofon.',
              transcript: '',
              source: 'local',
            });
          } else if (event.error !== 'aborted') {
            setFeedback({
              status: 'error',
              message: `Spracherkennung unterbrochen (${event.error}). Bitte erneut versuchen.`,
              transcript: '',
              source: 'local',
            });
          }
        };

        recognition.onend = () => {
          setIsListening(false);
          recognitionRef.current = null;
          const spoken = (finalBufferRef.current || latestInterimRef.current).trim();
          finalBufferRef.current = '';
          latestInterimRef.current = '';
          if (!spoken) return;

          if (listenModeRef.current === 'note') {
            setFollowUpNoteText((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken));
          } else {
            void processTranscript(spoken);
          }
        };

        recognitionRef.current = recognition;
        recognition.start();
        setIsListening(true);
      } catch {
        setIsListening(false);
        setFeedback({
          status: 'error',
          message: 'Spracherkennung konnte nicht gestartet werden.',
          transcript: '',
          source: 'local',
        });
      }
    },
    [isListening, stopListening, processTranscript],
  );

  // Allow external trigger (e.g. header mic button)
  useEffect(() => {
    if (externalTriggerCount > lastTriggerRef.current) {
      lastTriggerRef.current = externalTriggerCount;
      startListening('command');
    }
  }, [externalTriggerCount, startListening]);

  // Global keyboard shortcut: Alt + V to toggle voice command
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'v') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        startListening('command');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [startListening]);

  // Cleanup recognition on unmount
  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      stopSpeaking();
    };
  }, []);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = manualInput.trim();
    if (!text || isProcessing || isBusy) return;
    setManualInput('');
    await processTranscript(text);
  };

  const sampleProject = activeProjects[0]?.name || 'Projekt XY';
  const sampleCategory = categories[0]?.name || 'Entwicklung';

  const exampleCommands = [
    `Starte die Zeiterfassung auf Projekt ${sampleProject} in Kategorie ${sampleCategory}`,
    'Pausiere die Zeiterfassung',
    'Setze die Zeiterfassung fort',
    'Stoppe die Zeiterfassung, Notiz: Abstimmung abgeschlossen und nächste Schritte geplant',
    'Notiz: Fehleranalyse am Backend durchgeführt',
    'Was läuft gerade?',
  ];

  const isListeningCommand = isListening && listenMode === 'command';
  const isListeningNote = isListening && listenMode === 'note';

  return (
    <section
      aria-label="Sprachsteuerung"
      className={`rounded-2xl border bg-white p-3.5 shadow-sm transition-colors sm:p-4 ${
        isListening
          ? 'border-rose-300 ring-2 ring-rose-100'
          : 'border-slate-200'
      }`}
    >
      {/* Main Command Row */}
      <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
        {/* Primary Mic Button */}
        <button
          type="button"
          disabled={isProcessing || isBusy || !speechSupported}
          onClick={() => startListening('command')}
          title={
            speechSupported
              ? isListeningCommand
                ? 'Zuhören beenden'
                : 'Sprachbefehl sprechen (Alt + V)'
              : 'Spracherkennung in diesem Browser nicht verfügbar'
          }
          aria-label={isListeningCommand ? 'Sprachsteuerung stoppen' : 'Sprachbefehl starten'}
          className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-semibold shadow-xs transition focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
            isListeningCommand
              ? 'bg-rose-600 text-white hover:bg-rose-700 focus:ring-rose-500'
              : 'bg-indigo-600 text-white hover:bg-indigo-700 focus:ring-indigo-500'
          }`}
        >
          {isProcessing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Verarbeite…</span>
            </>
          ) : isListeningCommand ? (
            <>
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-white" />
              </span>
              <MicOff className="h-4 w-4" />
              <span>Hört zu…</span>
            </>
          ) : (
            <>
              <Mic className="h-4 w-4" />
              <span>Sprachbefehl</span>
            </>
          )}
        </button>

        {/* Live transcript display or text command input */}
        {isListeningCommand ? (
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 text-sm text-rose-900">
            <span className="truncate font-medium">
              {liveTranscript || `Sprich jetzt, z. B. „Starte Projekt ${sampleProject} in Kategorie ${sampleCategory}“…`}
            </span>
          </div>
        ) : (
          <form onSubmit={handleManualSubmit} className="flex min-w-0 flex-1 items-center gap-1.5">
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              disabled={isProcessing || isBusy}
              placeholder={`Sprachbefehl sprechen oder tippen (z. B. „Starte ${sampleProject} in ${sampleCategory}“)`}
              aria-label="Sprachbefehl als Text eingeben"
              className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 sm:text-sm"
            />
            {manualInput.trim() && (
              <button
                type="submit"
                disabled={isProcessing || isBusy}
                title="Befehl ausführen"
                aria-label="Befehl ausführen"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </form>
        )}

        {/* Controls: AI Mode, TTS, Help */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleAi}
            title={
              !isOnline
                ? 'Offline: Lokale Spracherkennung aktiv'
                : aiEnabled
                  ? 'KI-Sprachverständnis (Gemini) aktiv – klicken für rein lokalen Modus'
                  : 'Rein lokaler Modus aktiv – klicken für KI-Sprachverständnis (Gemini)'
            }
            className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition ${
              aiEnabled && isOnline
                ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
            }`}
          >
            {!isOnline ? (
              <>
                <WifiOff className="h-3.5 w-3.5 text-amber-600" />
                <span className="hidden md:inline">Lokal</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{aiEnabled ? 'KI' : 'Lokal'}</span>
              </>
            )}
          </button>

          {ttsSupported && (
            <button
              type="button"
              onClick={toggleTts}
              title={ttsEnabled ? 'Sprachausgabe deaktivieren' : 'Sprachausgabe aktivieren'}
              aria-label={ttsEnabled ? 'Sprachausgabe deaktivieren' : 'Sprachausgabe aktivieren'}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border transition ${
                ttsEnabled
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  : 'border-slate-200 bg-white text-slate-400 hover:bg-slate-50 hover:text-slate-600'
              }`}
            >
              {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowHelp((prev) => !prev)}
            title="Sprachbefehle & Beispiele anzeigen"
            aria-label="Sprachbefehle anzeigen"
            aria-expanded={showHelp}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border transition ${
              showHelp
                ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-700'
            }`}
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.status === 'error' ? 'alert' : 'status'}
          className={`mt-3 rounded-xl border p-3 text-xs ${
            feedback.status === 'success'
              ? 'border-emerald-200 bg-emerald-50/80 text-emerald-900'
              : feedback.status === 'warning'
                ? 'border-amber-200 bg-amber-50/80 text-amber-900'
                : 'border-rose-200 bg-rose-50/80 text-rose-900'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2">
              {feedback.status === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              ) : feedback.status === 'warning' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              )}
              <div className="min-w-0 space-y-1">
                <p className="font-semibold leading-snug">{feedback.message}</p>
                {feedback.transcript && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] opacity-80">
                    <span className="italic">„{feedback.transcript}“</span>
                    <span className="rounded bg-white/70 px-1.5 py-0.5 text-[10px] font-medium">
                      {feedback.source === 'ai' ? 'KI' : 'Lokal'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Meldung schließen"
              className="rounded-md p-1 opacity-60 hover:bg-white/60 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Action button to edit booked entry note */}
          {feedback.bookedEntry && !feedback.needsNoteFollowUp && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-emerald-200/70 pt-2">
              <button
                type="button"
                onClick={() => {
                  if (feedback.bookedEntry) {
                    onOpenNoteEditor(feedback.bookedEntry);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 shadow-2xs ring-1 ring-emerald-200 hover:bg-emerald-50"
              >
                <FileText className="h-3.5 w-3.5" />
                Notiz im Editor bearbeiten / KI glätten
              </button>
            </div>
          )}

          {/* Guided Follow-up Note Dictation after Voice Stop */}
          {feedback.bookedEntry && feedback.needsNoteFollowUp && (
            <div className="mt-3 space-y-2 border-t border-emerald-200/70 pt-2.5">
              <p className="text-[11px] font-semibold text-emerald-900">
                Notiz für diese Buchung hinzufügen:
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!speechSupported || isProcessing}
                  onClick={() => startListening('note')}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                    isListeningNote
                      ? 'bg-rose-600 text-white hover:bg-rose-700'
                      : 'bg-indigo-600 text-white hover:bg-indigo-700'
                  } disabled:opacity-50`}
                >
                  {isListeningNote ? (
                    <>
                      <MicOff className="h-3.5 w-3.5 animate-pulse" />
                      <span>Diktat stoppen</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      <span>Notiz diktieren</span>
                    </>
                  )}
                </button>

                <input
                  type="text"
                  value={isListeningNote && liveTranscript ? liveTranscript : followUpNoteText}
                  onChange={(e) => setFollowUpNoteText(e.target.value)}
                  placeholder="Was wurde erledigt?"
                  className="h-9 min-w-[180px] flex-1 rounded-lg border border-emerald-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                />

                <button
                  type="button"
                  disabled={!followUpNoteText.trim() || isProcessing}
                  onClick={() => {
                    if (feedback.bookedEntry) {
                      void handleSaveFollowUp(feedback.bookedEntry, followUpNoteText);
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  Speichern
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (feedback.bookedEntry) {
                      onOpenNoteEditor(feedback.bookedEntry);
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Editor
                </button>
              </div>
            </div>
          )}

          {/* Confirmation for Discard Timer */}
          {feedback.pendingDiscardTimers && feedback.pendingDiscardTimers.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-amber-200/80 pt-2.5">
              <button
                type="button"
                onClick={() => {
                  const ids = feedback.pendingDiscardTimers?.map((t) => t.id) || [];
                  onConfirmDiscardTimers(ids);
                  setFeedback({
                    status: 'success',
                    message:
                      ids.length === 1
                        ? 'Laufender Timer wurde verworfen.'
                        : `${ids.length} laufende Timer wurden verworfen.`,
                    transcript: feedback.transcript,
                    source: feedback.source,
                  });
                  announce(
                    ids.length === 1
                      ? 'Timer wurde verworfen.'
                      : `${ids.length} Timer wurden verworfen.`,
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Ja, verwerfen
              </button>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-50"
              >
                Abbrechen
              </button>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Examples / Help */}
      {showHelp && (
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs text-slate-700">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold text-slate-900">
              Beispiel-Sprachbefehle (klickbar zum Testen · Shortcut: Alt + V)
            </span>
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="text-slate-400 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {exampleCommands.map((cmd) => (
              <button
                key={cmd}
                type="button"
                disabled={isProcessing || isBusy}
                onClick={() => {
                  setShowHelp(false);
                  void processTranscript(cmd);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-[11px] font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700 disabled:opacity-50"
              >
                „{cmd}“
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
