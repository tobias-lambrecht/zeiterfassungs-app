export const ADMIN_EMAIL = 'tobias.lambrecht82@googlemail.com';

export type ProjectStatus = 'active' | 'completed';

export interface AllowedUser {
  id: string;
  email: string;
  addedBy: string;
  note?: string;
  createdAt: number;
}

export interface AiUsageRecord {
  id: string;
  ownerId: string;
  userEmail: string;
  model: string;
  feature?: 'polish_note' | 'voice_command' | string;
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  createdAt: number;
}

export interface Project {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  color: string;
  status: ProjectStatus;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  hasPendingWrites?: boolean;
}

export interface PauseInterval {
  startTime: number;
  endTime: number;
  durationSeconds: number;
}

export interface Category {
  id: string;
  ownerId: string;
  name: string;
  color: string;
  trackPauses?: boolean;
  legalSmoothing?: boolean;
  legalMaxDailyHours?: number;
  legalTargetDailyHours?: number;
  legalMinRestHours?: number;
  legalAllowWeekendWork?: boolean;
  createdAt: number;
  updatedAt: number;
  hasPendingWrites?: boolean;
}

export interface TimeEntry {
  id: string;
  ownerId: string;
  projectId?: string;
  projectName?: string;
  categoryId?: string;
  categoryName?: string;
  note?: string;
  startTime: number;
  endTime: number;
  durationSeconds: number;
  pauses?: PauseInterval[];
  totalPauseSeconds?: number;
  createdAt: number;
  updatedAt: number;
  hasPendingWrites?: boolean;
}

export interface RunningTimer {
  id: string;
  projectId?: string;
  projectName?: string;
  categoryId?: string;
  categoryName?: string;
  note: string;
  startTime: number;
  isPaused: boolean;
  pausedAt?: number;
  accumulatedPausedMs: number;
  trackPauses: boolean;
  pauses: PauseInterval[];
}

export const PROJECT_COLORS = [
  { name: 'Indigo', hex: '#4f46e5' },
  { name: 'Smaragd', hex: '#059669' },
  { name: 'Bernstein', hex: '#d97706' },
  { name: 'Koralle', hex: '#e11d48' },
  { name: 'Ozean', hex: '#0284c7' },
  { name: 'Violett', hex: '#7c3aed' },
  { name: 'Türkis', hex: '#0d9488' },
  { name: 'Schiefer', hex: '#475569' },
] as const;

export const DEFAULT_CATEGORY_SUGGESTIONS = [
  { name: 'Entwicklung', color: '#4f46e5' },
  { name: 'Meeting', color: '#d97706' },
  { name: 'Konzeption', color: '#7c3aed' },
  { name: 'Support', color: '#059669' },
  { name: 'Verwaltung', color: '#475569' },
] as const;
