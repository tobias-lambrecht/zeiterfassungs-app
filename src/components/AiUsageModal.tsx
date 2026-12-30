import { useEffect, useMemo } from 'react';
import { Coins, Sparkles, X, ExternalLink } from 'lucide-react';
import type { AiUsageRecord } from '../types';

interface AiUsageModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: AiUsageRecord[];
  isAdmin: boolean;
}

const USD_TO_EUR_ESTIMATE = 0.92;

function formatCurrency(amount: number, currency: 'EUR' | 'USD'): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  if (amount === 0) return `0,00 ${symbol}`;
  if (amount < 0.01) {
    return `${amount.toFixed(4).replace('.', ',')} ${symbol}`;
  }
  return `${amount.toFixed(2).replace('.', ',')} ${symbol}`;
}

function formatNumber(n: number): string {
  return new Intl.NumberFormat('de-DE').format(Math.round(n));
}

function formatDateTime(ts: number): string {
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

export function AiUsageModal({ isOpen, onClose, records, isAdmin }: AiUsageModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const stats = useMemo(() => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    let totalCalls = 0;
    let totalPromptTokens = 0;
    let totalCandidateTokens = 0;
    let totalTokens = 0;
    let totalCostUsd = 0;

    let monthCalls = 0;
    let monthTokens = 0;
    let monthCostUsd = 0;

    for (const r of records) {
      totalCalls += 1;
      totalPromptTokens += r.promptTokens;
      totalCandidateTokens += r.candidateTokens;
      totalTokens += r.totalTokens;
      totalCostUsd += r.estimatedCostUsd;

      if (r.createdAt >= startOfMonth) {
        monthCalls += 1;
        monthTokens += r.totalTokens;
        monthCostUsd += r.estimatedCostUsd;
      }
    }

    return {
      totalCalls,
      totalPromptTokens,
      totalCandidateTokens,
      totalTokens,
      totalCostUsd,
      totalCostEur: totalCostUsd * USD_TO_EUR_ESTIMATE,
      monthCalls,
      monthTokens,
      monthCostUsd,
      monthCostEur: monthCostUsd * USD_TO_EUR_ESTIMATE,
    };
  }, [records]);

  if (!isOpen) return null;

  const recentRecords = records.slice(0, 20);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="KI-Kostenübersicht"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Coins className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">KI-Kosten &amp; Verbrauch</h2>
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
          {/* Summary cards */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
              <p className="text-xs font-medium text-indigo-700">Diesen Monat</p>
              <p className="font-mono-timer mt-1 text-xl font-bold text-slate-900">
                {formatCurrency(stats.monthCostEur, 'EUR')}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                ≈ {formatCurrency(stats.monthCostUsd, 'USD')} · {stats.monthCalls}{' '}
                {stats.monthCalls === 1 ? 'Aufruf' : 'Aufrufe'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-xs font-medium text-slate-600">Gesamt erfasst</p>
              <p className="font-mono-timer mt-1 text-xl font-bold text-slate-900">
                {formatCurrency(stats.totalCostEur, 'EUR')}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                ≈ {formatCurrency(stats.totalCostUsd, 'USD')} · {stats.totalCalls}{' '}
                {stats.totalCalls === 1 ? 'Aufruf' : 'Aufrufe'}
              </p>
            </div>
          </div>

          {/* Token breakdown */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Token-Verbrauch (gesamt)</span>
              <span className="font-mono-timer">{formatNumber(stats.totalTokens)} Tokens</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-500">
              <div className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                Eingabe:{' '}
                <span className="font-mono-timer font-medium text-slate-800">
                  {formatNumber(stats.totalPromptTokens)}
                </span>
              </div>
              <div className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                Ausgabe:{' '}
                <span className="font-mono-timer font-medium text-slate-800">
                  {formatNumber(stats.totalCandidateTokens)}
                </span>
              </div>
            </div>
            <p className="mt-2.5 text-[11px] leading-relaxed text-slate-400">
              Richtwert auf Basis der gemessenen Tokens für Gemini 3.5 Flash-Lite (0,30 $ / 1 Mio.
              Eingabe-Tokens, 2,50 $ / 1 Mio. Ausgabe-Tokens inkl. Thinking-Tokens). Die genaue
              Abrechnung findest du im{' '}
              <a
                href="https://aistudio.google.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 font-medium text-indigo-600 hover:underline"
              >
                Google AI Studio
                <ExternalLink className="h-3 w-3" />
              </a>
              .
            </p>
          </div>

          {/* Recent calls */}
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Letzte KI-Aufrufe ({recentRecords.length})
            </h3>
            {recentRecords.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center">
                <Sparkles className="mx-auto h-6 w-6 text-slate-300" />
                <p className="mt-2 text-xs font-medium text-slate-600">
                  Noch keine KI-Aufrufe protokolliert
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Sobald du Sprachbefehle mit KI nutzt oder Kommentare glättest, erscheinen hier
                  Tokens und Kosten.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {recentRecords.map((rec) => (
                  <div
                    key={rec.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-800">
                        <span>{formatDateTime(rec.createdAt)}</span>
                        <span>·</span>
                        <span className="font-mono-timer text-slate-600">
                          {formatNumber(rec.totalTokens)} Tokens
                        </span>
                        {rec.feature === 'voice_command' ? (
                          <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                            Sprachbefehl
                          </span>
                        ) : (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            KI-Glättung
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {rec.model}
                        {isAdmin && rec.userEmail ? ` · ${rec.userEmail}` : ''}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono-timer font-semibold text-slate-800">
                      {formatCurrency(rec.estimatedCostUsd * USD_TO_EUR_ESTIMATE, 'EUR')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
