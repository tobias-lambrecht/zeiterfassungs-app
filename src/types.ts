export type ProjectStatus = 'active' | 'completed';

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

export interface TimeEntry {
  id: string;
  ownerId: string;
  projectId: string;
  projectName: string;
  note?: string;
  startTime: number;
  endTime: number;
  durationSeconds: number;
  createdAt: number;
  updatedAt: number;
  hasPendingWrites?: boolean;
}

export interface RunningTimer {
  projectId: string;
  projectName: string;
  note: string;
  startTime: number;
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
