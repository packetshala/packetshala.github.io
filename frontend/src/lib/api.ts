// Thin wrapper around the FastAPI backend. If the backend is not reachable
// (e.g. frontend opened with "npm run dev" only), calls fail gracefully and the
// UI shows a banner; the simulator itself keeps working in the browser.
// The browser version (WEB) has no backend: webdb.ts and webai.ts answer instead.
import { WEB } from './version';
import { webReq } from './webdb';
import { webAiChat, webAiConfig, webAiStatus, webAiTest, webGeminiModels } from './webai';

export interface ProjectMeta {
  id: number;
  name: string;
  kind: string;
  description: string;
  created_at: string;
  updated_at: string;
  devices: number;
  links: number;
  data?: unknown;
}
export interface LabProg {
  lab_id: string;
  status: 'not_started' | 'in_progress' | 'completed';
  attempts: number;
  completed_at: string | null;
}
export interface TopicProg {
  topic_id: string;
  completed: number;
  bookmarked: number;
  completed_at: string | null;
}
export interface TroubleProg {
  problem_id: string;
  solved: number;
  hints_used: number;
  attempts: number;
  solved_at: string | null;
}
export interface QuizAttempt {
  id: number;
  mode: string;
  title: string;
  total: number;
  correct: number;
  percent: number;
  duration_sec: number;
  details: { q: string; topic: string; module: string; ok: boolean }[];
  created_at: string;
}
export interface Note {
  id: number;
  title: string;
  content: string;
  kind: string;
  tags: string;
  topic_id: string;
  created_at: string;
  updated_at: string;
}
export interface EventRow {
  id: number;
  type: string;
  ref: string;
  label: string;
  created_at: string;
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  if (WEB) return webReq(method, url, body as Record<string, unknown>) as Promise<T>;
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    try {
      const j = await r.json();
      if (j.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return r.json() as Promise<T>;
}

export const api = {
  health: () => req<{ ok: boolean; version: string; db: string }>('GET', '/api/health'),
  settings: () => req<Record<string, unknown>>('GET', '/api/settings'),
  saveSettings: (s: Record<string, unknown>) => req<Record<string, unknown>>('PUT', '/api/settings', s),
  projects: (kind?: string) => req<ProjectMeta[]>('GET', `/api/projects${kind ? `?kind=${kind}` : ''}`),
  project: (id: number) => req<ProjectMeta>('GET', `/api/projects/${id}`),
  createProject: (p: { name: string; kind?: string; description?: string; data: unknown }) => req<ProjectMeta>('POST', '/api/projects', p),
  updateProject: (id: number, p: { name?: string; description?: string; data?: unknown }) => req<ProjectMeta>('PUT', `/api/projects/${id}`, p),
  duplicateProject: (id: number) => req<ProjectMeta>('POST', `/api/projects/${id}/duplicate`),
  deleteProject: (id: number) => req<{ ok: boolean }>('DELETE', `/api/projects/${id}`),
  progress: () => req<{ labs: LabProg[]; topics: TopicProg[]; trouble: TroubleProg[] }>('GET', '/api/progress'),
  setLab: (id: string, status: LabProg['status']) => req<LabProg>('PUT', `/api/progress/lab/${id}`, { status }),
  setTopic: (id: string, s: { completed?: boolean; bookmarked?: boolean }) => req<TopicProg>('PUT', `/api/progress/topic/${id}`, s),
  setTrouble: (id: string, s: { solved?: boolean; hints_used?: number; attempt?: boolean }) => req<TroubleProg>('PUT', `/api/progress/trouble/${id}`, s),
  addAttempt: (a: Omit<QuizAttempt, 'id' | 'percent' | 'created_at'>) => req<QuizAttempt>('POST', '/api/quiz-attempts', a),
  attempts: () => req<QuizAttempt[]>('GET', '/api/quiz-attempts'),
  heartbeat: (minutes = 1) => req<unknown>('POST', '/api/activity/heartbeat', { minutes }),
  activity: (days = 30) => req<{ total_minutes: number; series: { day: string; minutes: number }[] }>('GET', `/api/activity?days=${days}`),
  event: (type: string, ref: string, label: string) => req<unknown>('POST', '/api/events', { type, ref, label }).catch(() => undefined),
  events: (limit = 20) => req<EventRow[]>('GET', `/api/events?limit=${limit}`),
  notes: (q = '', kind = '') => req<Note[]>('GET', `/api/notes?q=${encodeURIComponent(q)}&kind=${kind}`),
  createNote: (n: Partial<Note>) => req<Note>('POST', '/api/notes', n),
  updateNote: (id: number, n: Partial<Note>) => req<Note>('PUT', `/api/notes/${id}`, n),
  deleteNote: (id: number) => req<unknown>('DELETE', `/api/notes/${id}`),
  backup: () => req<unknown>('GET', '/api/backup'),
  importBackup: (b: unknown) => req<{ ok: boolean; imported: Record<string, number> }>('POST', '/api/backup/import', b),
  reset: (scope: 'progress' | 'all') => req<unknown>('POST', '/api/reset', { scope }),
  appInfo: () => req<{ version: string; desktop: boolean; store: boolean; exe: string | null; db: string }>('GET', '/api/app/info'),
  uploadUpdate: async (f: File) => {
    const r = await fetch('/api/app/update', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.detail || `${r.status} ${r.statusText}`);
    return j as { ok: boolean; current: string; new: string; newer: boolean };
  },
  applyUpdate: () => req<{ ok: boolean }>('POST', '/api/app/update/apply'),
  checkUpdate: () => req<UpdateCheck>('GET', '/api/app/update/check'),
  downloadUpdate: () => req<UpdateStatus>('POST', '/api/app/update/download'),
  updateStatus: () => req<UpdateStatus>('GET', '/api/app/update/status'),
  aiStatus: async () => (WEB ? webAiStatus() : req<AiStatus>('GET', '/api/ai/status')),
  aiConfig: async (c: { provider?: 'claude' | 'gemini'; api_key?: string; model?: string; effort?: string; gemini_key?: string; gemini_model?: string }) => (WEB ? webAiConfig(c) : req<AiStatus>('PUT', '/api/ai/config', c)),
  aiGeminiModels: async () => (WEB ? webGeminiModels() : req<{ models: { id: string; label: string }[]; auto: string | null }>('GET', '/api/ai/gemini/models')),
  aiTest: async () => (WEB ? webAiTest() : req<{ ok: boolean; model: string }>('POST', '/api/ai/test', {})),
};

export function download(filename: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export interface UpdateCheck {
  current: string;
  newer: boolean;
  desktop: boolean;
  repo: string;
  latest: { version: string; name: string; notes: string; page: string; published: string; asset: { url: string; size: number; name: string } | null };
}
export interface UpdateStatus {
  state: 'idle' | 'downloading' | 'checking' | 'ready' | 'error';
  done: number;
  total: number;
  error: string | null;
  result: { ok: boolean; current: string; new: string; newer: boolean } | null;
}

export interface AiStatus {
  provider: 'claude' | 'gemini';
  configured: boolean;
  gemini_key: string | null;
  gemini_model: string;
  active_label: string;
  key: string | null;
  source: 'saved' | 'environment' | null;
  model: string;
  effort: 'low' | 'medium' | 'high';
  models: { id: string; label: string }[];
  sdk: string;
}
export interface AiChatMsg {
  role: 'user' | 'assistant';
  content: string;
  context?: string;
}
export type AiEvent =
  | { t: string }
  | { done: true; stop: string | null; model: string; fallback: boolean; usage: { input: number; output: number; cache_read: number; cache_write: number } }
  | { error: string };

/** Ask the assistant; calls onEvent for every streamed piece. Throws Error(message) when the request fails before streaming. */
export async function aiChat(messages: AiChatMsg[], onEvent: (e: AiEvent) => void, signal?: AbortSignal): Promise<void> {
  if (WEB) return webAiChat(messages, onEvent, signal);
  const r = await fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages }), signal });
  if (!r.ok || !r.body) {
    let msg = `${r.status} ${r.statusText}`;
    try {
      const j = await r.json();
      if (j.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line) as AiEvent);
    }
    if (done) break;
  }
  if (buf.trim()) onEvent(JSON.parse(buf) as AiEvent);
}
