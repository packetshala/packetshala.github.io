// The browser version has no server. This file answers the same requests as
// backend/app/main.py and keeps the data in the browser (IndexedDB). The rows look
// exactly like the rows of the SQLite tables, so a backup of the browser version
// can be imported in the Windows app and the other way round.
import { VERSION } from './version';

type Row = Record<string, any>;
type Key = string | number;
export const TABLES = ['projects', 'lab_progress', 'topic_progress', 'trouble_progress', 'quiz_attempts', 'activity', 'events', 'notes', 'settings'] as const;
export type Table = (typeof TABLES)[number];

/** Key column of every table; tables with 'id' number their rows by themselves. */
const KEY: Record<Table, string> = {
  projects: 'id',
  lab_progress: 'lab_id',
  topic_progress: 'topic_id',
  trouble_progress: 'problem_id',
  quiz_attempts: 'id',
  activity: 'day',
  events: 'id',
  notes: 'id',
  settings: 'key',
};
const COLUMNS: Record<Table, string[]> = {
  projects: ['id', 'name', 'kind', 'description', 'data', 'created_at', 'updated_at'],
  lab_progress: ['lab_id', 'status', 'attempts', 'completed_at', 'updated_at'],
  topic_progress: ['topic_id', 'completed', 'bookmarked', 'completed_at', 'updated_at'],
  trouble_progress: ['problem_id', 'solved', 'hints_used', 'attempts', 'solved_at', 'updated_at'],
  quiz_attempts: ['id', 'mode', 'title', 'total', 'correct', 'percent', 'duration_sec', 'details', 'created_at'],
  activity: ['day', 'minutes'],
  events: ['id', 'type', 'ref', 'label', 'created_at'],
  notes: ['id', 'title', 'content', 'kind', 'tags', 'topic_id', 'created_at', 'updated_at'],
  settings: ['key', 'value'],
};
/** Columns that hold JSON text, like in the SQLite file. */
const JSON_COL: Partial<Record<Table, string>> = { projects: 'data', quiz_attempts: 'details', settings: 'value' };

// ---------------------------------------------------------------------------
// where the rows are kept
// ---------------------------------------------------------------------------
export interface Store {
  readonly place: string;
  all(t: Table): Promise<Row[]>;
  get(t: Table, k: Key): Promise<Row | undefined>;
  /** Insert or replace; returns the key (a new number for rows without id). */
  put(t: Table, r: Row): Promise<Key>;
  del(t: Table, k: Key): Promise<void>;
  /** Empty these tables and fill them again, all or nothing. */
  replace(tables: Partial<Record<Table, Row[]>>): Promise<void>;
}

/** Used by the tests, and when the browser does not allow a database (some private windows). */
export class MemoryStore implements Store {
  readonly place = 'memory';
  private t = Object.fromEntries(TABLES.map((x) => [x, new Map<Key, Row>()])) as Record<Table, Map<Key, Row>>;
  private next = Object.fromEntries(TABLES.map((x) => [x, 1])) as Record<Table, number>;
  async all(t: Table) {
    return [...this.t[t].values()].map((r) => ({ ...r }));
  }
  async get(t: Table, k: Key) {
    const r = this.t[t].get(k);
    return r && { ...r };
  }
  async put(t: Table, r: Row) {
    const row = { ...r };
    const kc = KEY[t];
    if (row[kc] === undefined) row[kc] = this.next[t];
    if (typeof row[kc] === 'number') this.next[t] = Math.max(this.next[t], row[kc] + 1);
    this.t[t].set(row[kc], row);
    return row[kc] as Key;
  }
  async del(t: Table, k: Key) {
    this.t[t].delete(k);
  }
  async replace(tables: Partial<Record<Table, Row[]>>) {
    for (const [t, rows] of Object.entries(tables) as [Table, Row[]][]) {
      this.t[t].clear();
      for (const r of rows) await this.put(t, r);
    }
  }
}

class IdbStore implements Store {
  readonly place = 'browser';
  private db: IDBDatabase;
  constructor(db: IDBDatabase) {
    this.db = db;
  }
  static open(): Promise<IdbStore> {
    return new Promise((ok, bad) => {
      const q = indexedDB.open('packetshala', 1);
      q.onupgradeneeded = () => {
        for (const t of TABLES) q.result.createObjectStore(t, { keyPath: KEY[t], autoIncrement: KEY[t] === 'id' });
      };
      q.onsuccess = () => ok(new IdbStore(q.result));
      q.onerror = () => bad(q.error);
      q.onblocked = () => bad(new Error('blocked'));
    });
  }
  private run<T>(tables: Table | Table[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
    return new Promise((ok, bad) => {
      const tx = this.db.transaction(tables, mode);
      const fail = () => bad(friendly(tx.error));
      tx.onerror = fail;
      tx.onabort = fail;
      const q = fn(tx);
      tx.oncomplete = () => ok(q ? q.result : (undefined as T));
    });
  }
  all(t: Table) {
    return this.run<Row[]>(t, 'readonly', (tx) => tx.objectStore(t).getAll());
  }
  get(t: Table, k: Key) {
    return this.run<Row | undefined>(t, 'readonly', (tx) => tx.objectStore(t).get(k));
  }
  put(t: Table, r: Row) {
    return this.run<IDBValidKey>(t, 'readwrite', (tx) => tx.objectStore(t).put(r)) as Promise<Key>;
  }
  del(t: Table, k: Key) {
    return this.run<undefined>(t, 'readwrite', (tx) => tx.objectStore(t).delete(k));
  }
  replace(tables: Partial<Record<Table, Row[]>>) {
    const names = Object.keys(tables) as Table[];
    if (!names.length) return Promise.resolve();
    return this.run<void>(names, 'readwrite', (tx) => {
      for (const t of names) {
        const s = tx.objectStore(t);
        s.clear();
        for (const r of tables[t]!) s.put(r);
      }
    });
  }
}

function friendly(e: DOMException | null): Error {
  if (e?.name === 'QuotaExceededError') return new Error('The browser has no more room for this site. Delete old projects, or free some space on the disk.');
  return new Error(e?.message || 'The browser could not save the data');
}

let opened: Promise<Store> | null = null;
function store(): Promise<Store> {
  opened ??= (async () => {
    try {
      if (typeof indexedDB === 'undefined') throw new Error('no IndexedDB');
      return await IdbStore.open();
    } catch {
      return new MemoryStore();
    }
  })();
  return opened;
}
/** Tests: start with an empty store. */
export function useStore(s: Store) {
  opened = Promise.resolve(s);
}
/** True when nothing can be kept after the page is closed. */
export async function onlyMemory(): Promise<boolean> {
  return (await store()).place === 'memory';
}

// ---------------------------------------------------------------------------
// the requests
// ---------------------------------------------------------------------------
/** SQLite's datetime('now'): UTC. */
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
/** Python's date.today(): the local day. */
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const desc = (col: string) => (a: Row, b: Row) => (a[col] < b[col] ? 1 : a[col] > b[col] ? -1 : 0);
/** Newest change first; rows of the same second in the order they were made, newest first. */
const newest = (rows: Row[], col: string) => rows.sort((a, b) => desc(col)(a, b) || desc('id')(a, b));

function projectOut(r: Row, withData: boolean): Row {
  const data = JSON.parse(r.data);
  const { id, name, kind, description, created_at, updated_at } = r;
  return { id, name, kind, description, created_at, updated_at, devices: Object.keys(data.devices ?? {}).length, links: (data.links ?? []).length, ...(withData ? { data } : {}) };
}

let askedToKeep = false;
/** Ask the browser not to throw the data away when the disk gets full. */
function keepData() {
  if (askedToKeep) return;
  askedToKeep = true;
  if (typeof navigator !== 'undefined') navigator.storage?.persist?.().catch(() => undefined);
}

const need = (r: Row | undefined, what: string): Row => {
  if (!r) throw new Error(`${what} not found`);
  return r;
};

/** Same answers as the backend. Throws Error(message) like a failed request. */
export async function webReq(method: string, url: string, body: Row = {}): Promise<unknown> {
  const u = new URL(url, 'http://app');
  const p = u.pathname.split('/').slice(2); // without '' and 'api'
  const q = u.searchParams;
  const db = await store();
  const nid = Number(p[1]);
  switch (`${method} ${p[0]}`) {
    case 'GET health':
      return { ok: true, version: VERSION, db: db.place };
    case 'GET app':
      return { version: VERSION, desktop: false, store: false, exe: null, db: db.place };

    case 'GET settings':
      return Object.fromEntries((await db.all('settings')).map((r) => [r.key, JSON.parse(r.value)]));
    case 'PUT settings':
      for (const [key, v] of Object.entries(body)) await db.put('settings', { key, value: JSON.stringify(v) });
      return webReq('GET', '/api/settings');

    // ---- projects
    case 'GET projects': {
      if (p[1]) return projectOut(need(await db.get('projects', nid), 'project'), true);
      const kind = q.get('kind');
      return newest(await db.all('projects'), 'updated_at')
        .filter((r) => !kind || r.kind === kind)
        .map((r) => projectOut(r, false));
    }
    case 'POST projects': {
      keepData();
      if (p[2] === 'duplicate') {
        const r = need(await db.get('projects', nid), 'project');
        const n = { name: `${r.name} (copy)`, kind: r.kind, description: r.description, data: r.data, created_at: now(), updated_at: now() };
        return projectOut({ ...n, id: await db.put('projects', n) }, false);
      }
      if (!String(body.name ?? '').trim()) throw new Error('Give the project a name');
      const n = { name: String(body.name).slice(0, 200), kind: body.kind ?? 'project', description: body.description ?? '', data: JSON.stringify(body.data ?? {}), created_at: now(), updated_at: now() };
      return projectOut({ ...n, id: await db.put('projects', n) }, true);
    }
    case 'PUT projects': {
      const r = need(await db.get('projects', nid), 'project');
      const n = { ...r, name: body.name || r.name, description: body.description ?? r.description, data: body.data != null ? JSON.stringify(body.data) : r.data, updated_at: now() };
      await db.put('projects', n);
      return projectOut(n, true);
    }
    case 'DELETE projects':
      await db.del('projects', nid);
      return { ok: true };

    // ---- progress
    case 'GET progress':
      return { labs: await db.all('lab_progress'), topics: await db.all('topic_progress'), trouble: await db.all('trouble_progress') };
    case 'PUT progress': {
      const k = decodeURIComponent(p[2] ?? '');
      if (p[1] === 'lab') {
        const c = await db.get('lab_progress', k);
        const n = { lab_id: k, status: body.status, attempts: (c?.attempts ?? 0) + 1, completed_at: body.status === 'completed' ? (c?.completed_at ?? now()) : null, updated_at: now() };
        await db.put('lab_progress', n);
        return n;
      }
      if (p[1] === 'topic') {
        const c = await db.get('topic_progress', k);
        const completed = body.completed != null ? Number(body.completed) : (c?.completed ?? 0);
        const n = { topic_id: k, completed, bookmarked: body.bookmarked != null ? Number(body.bookmarked) : (c?.bookmarked ?? 0), completed_at: completed ? (c?.completed_at ?? now()) : null, updated_at: now() };
        await db.put('topic_progress', n);
        return n;
      }
      const c = await db.get('trouble_progress', k);
      const solved = body.solved != null ? Number(body.solved) : (c?.solved ?? 0);
      const n = { problem_id: k, solved, hints_used: Math.max(c?.hints_used ?? 0, body.hints_used ?? 0), attempts: (c?.attempts ?? 0) + (body.attempt ? 1 : 0), solved_at: solved ? (c?.solved_at ?? now()) : null, updated_at: now() };
      await db.put('trouble_progress', n);
      return n;
    }

    // ---- quiz
    case 'POST quiz-attempts': {
      const { mode, title, total, correct, duration_sec = 0, details = [] } = body;
      const n = { mode, title, total, correct, percent: total ? Math.round((1000 * correct) / total) / 10 : 0, duration_sec, details: JSON.stringify(details), created_at: now() };
      return { ...n, id: await db.put('quiz_attempts', n), details };
    }
    case 'GET quiz-attempts':
      return (await db.all('quiz_attempts'))
        .sort(desc('id'))
        .slice(0, Number(q.get('limit') ?? 200))
        .map((r) => ({ ...r, details: JSON.parse(r.details) }));

    // ---- activity and events
    case 'POST activity': {
      const k = day(new Date());
      const n = { day: k, minutes: ((await db.get('activity', k))?.minutes ?? 0) + Math.min(10, Math.max(0, body.minutes ?? 1)) };
      await db.put('activity', n);
      return n;
    }
    case 'GET activity': {
      const rows = await db.all('activity');
      const days = Number(q.get('days') ?? 30);
      const min = new Map(rows.map((r) => [r.day, r.minutes]));
      const series = Array.from({ length: days }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() - (days - 1 - i));
        return { day: day(d), minutes: min.get(day(d)) ?? 0 };
      });
      return { total_minutes: rows.reduce((a, r) => a + r.minutes, 0), series };
    }
    case 'POST events': {
      const key = Number(await db.put('events', { type: body.type, ref: body.ref ?? '', label: body.label ?? '', created_at: now() }));
      if (key > 500) await db.del('events', key - 500); // keep the last 500
      return { ok: true };
    }
    case 'GET events':
      return (await db.all('events')).sort(desc('id')).slice(0, Number(q.get('limit') ?? 20));

    // ---- notes
    case 'GET notes': {
      const s = (q.get('q') ?? '').toLowerCase();
      const kind = q.get('kind');
      return newest(await db.all('notes'), 'updated_at').filter((r) => (!kind || r.kind === kind) && (!s || [r.title, r.content, r.tags].some((x) => String(x).toLowerCase().includes(s))));
    }
    case 'POST notes':
    case 'PUT notes': {
      keepData();
      if (!String(body.title ?? '').trim()) throw new Error('Give the note a title');
      const f = { title: String(body.title).slice(0, 300), content: body.content ?? '', kind: body.kind ?? 'note', tags: body.tags ?? '', topic_id: body.topic_id ?? '' };
      if (method === 'PUT') {
        const n = { ...need(await db.get('notes', nid), 'note'), ...f, updated_at: now() };
        await db.put('notes', n);
        return n;
      }
      const n = { ...f, created_at: now(), updated_at: now() };
      return { ...n, id: await db.put('notes', n) };
    }
    case 'DELETE notes':
      await db.del('notes', nid);
      return { ok: true };

    // ---- backup and reset
    case 'GET backup': {
      const tables: Row = {};
      for (const t of TABLES) tables[t] = await db.all(t);
      return { app: 'PacketShala', version: VERSION, exported: day(new Date()), tables };
    }
    case 'POST backup': {
      const tables = readBackup(body);
      await db.replace(tables);
      return { ok: true, imported: Object.fromEntries(Object.entries(tables).map(([t, r]) => [t, r!.length])) };
    }
    case 'POST reset': {
      const names: Table[] = body.scope === 'all' ? [...TABLES] : ['lab_progress', 'topic_progress', 'trouble_progress', 'quiz_attempts', 'activity', 'events'];
      await db.replace(Object.fromEntries(names.map((t) => [t, []])));
      return { ok: true, cleared: names };
    }
  }
  throw new Error(`Not available in the browser version (${method} ${u.pathname})`);
}

/** Checks everything before anything is replaced, so a bad file cannot destroy the data. */
function readBackup(b: Row): Partial<Record<Table, Row[]>> {
  if (!b || !['PacketShala', 'NetLab'].includes(b.app) || !b.tables || typeof b.tables !== 'object') throw new Error('This file is not a PacketShala backup');
  const out: Partial<Record<Table, Row[]>> = {};
  for (const t of TABLES) {
    const rows = b.tables[t];
    if (rows == null) continue;
    if (!Array.isArray(rows)) throw new Error(`The backup is damaged (${t})`);
    out[t] = rows.map((r: Row) => {
      const n = Object.fromEntries(Object.entries(r ?? {}).filter(([k]) => COLUMNS[t].includes(k)));
      const kc = KEY[t];
      if (kc === 'id' ? !Number.isInteger(n.id) : typeof n[kc] !== 'string') throw new Error(`The backup is damaged (${t})`);
      const j = JSON_COL[t];
      if (j) {
        try {
          JSON.parse(n[j]);
        } catch {
          throw new Error(`The backup is damaged (${t})`);
        }
      }
      return n;
    });
  }
  return out;
}
