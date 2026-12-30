// What a teacher needs around an own lab: points, own addresses for every student, results, a password.
import { runChecks, type Check, type CheckResult } from './checks';
import { ipToInt, maskToPrefix } from './ip';
import type { OwnLab } from './ownlab';
import type { Topology } from './types';

export type OwnCheck = Check & { pts?: number };
/** what a student cannot do */
export const LOCKS = {
  devices: 'Add, copy or delete devices',
  cables: 'Add or remove cables',
  physical: 'Change modules, models or the power (Physical tab)',
  gui: 'Set up routers, switches and firewalls in windows (only the command line is open)',
  flow: 'Use Packet flow',
  ai: 'Ask the AI assistant',
} as const;
export type Lock = keyof typeof LOCKS;
export interface Rules {
  minutes?: number; // time limit
  test?: boolean; // one submission, no solution
  feedback?: 'score' | 'none'; // what "Check my work" and the end tell; undefined = every check
  ask?: boolean; // name and roll number at the start
  locks?: Lock[];
  closed?: string[]; // devices whose window does not open
  vary?: string[]; // "192.168.10": every student gets another third number
}
export const points = (c: OwnCheck) => c.pts ?? 1;
export interface Score {
  score: number;
  max: number;
}
export function scoreOf(checks: OwnCheck[], res: CheckResult[]): Score {
  return { score: checks.reduce((n, c, i) => n + (res[i]?.pass ? points(c) : 0), 0), max: checks.reduce((n, c) => n + points(c), 0) };
}

// ---------------------------------------------------------------------------
// own addresses for every student
// ---------------------------------------------------------------------------
/** all networks of the lab with a mask of /24 or longer, as "192.168.10" */
export function varyNets(l: Pick<OwnLab, 'start' | 'finish'>): string[] {
  const long = new Set<string>();
  const wide: [number, number][] = [];
  for (const t of [l.start, l.finish])
    for (const d of Object.values(t?.devices ?? {}))
      for (const i of [...d.interfaces, ...(d.wrouter ? [{ ip: d.wrouter.lanIp, mask: d.wrouter.lanMask }] : [])]) {
        if (!i.ip || !i.mask || i.ip.startsWith('169.254.')) continue;
        const p = maskToPrefix(i.mask);
        if (p >= 24) long.add(i.ip.split('.').slice(0, 3).join('.'));
        else if (p > 16) wide.push([ipToInt(i.ip), p]);
      }
  return [...long].filter((n) => !wide.some(([ip, p]) => ip >>> (32 - p) === ipToInt(`${n}.0`) >>> (32 - p))).sort((a, b) => ipToInt(`${a}.0`) - ipToInt(`${b}.0`));
}
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  return (h ^ (h >>> 13)) >>> 0;
};
/** the same student always gets the same addresses */
export const seedOf = (name: string, roll: string) => `${name} ${roll}`.toLowerCase().replace(/\s+/g, ' ').trim();
export function varyMap(l: OwnLab, seed: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!l.vary?.length || !seed) return out;
  const used = new Set(varyNets(l));
  for (const n of l.vary) {
    const [a, b] = n.split('.');
    let x = 1 + (hash(`${seed}|${n}`) % 250);
    while (used.has(`${a}.${b}.${x}`)) x = (x % 250) + 1;
    used.add(`${a}.${b}.${x}`);
    out[n] = `${a}.${b}.${x}`;
  }
  return out;
}
/** the lab with the addresses of one student: in the network, the text and the checks */
export function varyLab(l: OwnLab, seed: string): OwnLab {
  const map = varyMap(l, seed);
  if (!Object.keys(map).length) return l;
  let s = JSON.stringify(l);
  // all at once, so a new address is not changed again; the dots of a search pattern have a backslash in front
  const alt = Object.keys(map).map((n) => n.split('.').join('\\\\*\\.')).join('|');
  s = s.replace(new RegExp(`(?<![\\d.])(?:${alt})(?=\\\\*\\.\\d)`, 'g'), (m) => {
    const to = map[m.replace(/\\/g, '')];
    return m.replace(/\d+$/, to.split('.')[2]);
  });
  return { ...(JSON.parse(s) as OwnLab), vary: l.vary, uid: l.uid };
}

// ---------------------------------------------------------------------------
// results
// ---------------------------------------------------------------------------
export interface LabResult {
  packetshalaResult: 1;
  uid: string; // of the lab
  title: string;
  name: string;
  roll: string;
  start: number;
  end: number;
  hints: number;
  late?: boolean; // the time was up
  score: number;
  max: number;
  checks: { label: string; pass: boolean; pts: number }[];
  net: Topology;
}
export function parseResult(j: unknown): LabResult | null {
  const r = j as LabResult;
  if (!r || typeof r !== 'object' || r.packetshalaResult !== 1 || typeof r.uid !== 'string' || !r.net?.devices || !Array.isArray(r.net.links)) return null;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  const s = (x: unknown, m: number) => (typeof x === 'string' ? x.slice(0, m) : '');
  return {
    packetshalaResult: 1,
    uid: r.uid.slice(0, 60),
    title: s(r.title, 200),
    name: s(r.name, 80),
    roll: s(r.roll, 40),
    start: n(r.start),
    end: n(r.end),
    hints: n(r.hints),
    late: r.late === true || undefined,
    score: n(r.score),
    max: n(r.max),
    checks: (Array.isArray(r.checks) ? r.checks : []).slice(0, 300).map((c) => ({ label: s(c?.label, 500), pass: c?.pass === true, pts: n(c?.pts) })),
    net: r.net,
  };
}
export interface Graded extends Score {
  checks: { label: string; pass: boolean; detail?: string; pts: number }[];
  /** the file says something else than the network inside it */
  differs: boolean;
}
/** The teacher's computer checks the network of the student again, with the teacher's own checks. */
export function gradeResult(l: OwnLab, r: LabResult): Graded {
  const own = varyLab(l, seedOf(r.name, r.roll));
  const res = runChecks(r.net, own.checks);
  const s = scoreOf(own.checks, res);
  return { ...s, checks: res.map((x, i) => ({ ...x, pts: points(own.checks[i]) })), differs: s.score !== r.score || s.max !== r.max };
}
const cell = (v: string | number) => {
  // a name that starts with = + - @ would be a formula in Excel
  const s = String(v).replace(/^([=+\-@\t])/, "'$1");
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function resultsCsv(rows: { r: LabResult; g: Graded }[]): string {
  const head = ['Name', 'Roll number', 'Points', 'Of', 'Percent', 'Minutes', 'Hints', 'Submitted', 'Remark'];
  return [head, ...rows.map(({ r, g }) => [r.name, r.roll, g.score, g.max, g.max ? Math.round((g.score / g.max) * 100) : 0, Math.round((r.end - r.start) / 6000) / 10, r.hints, new Date(r.end).toISOString().slice(0, 16).replace('T', ' '), [r.late ? 'time was up' : '', g.differs ? `the file said ${r.score}` : ''].filter(Boolean).join('; ')])].map((l) => l.map(cell).join(',')).join('\r\n');
}

// ---------------------------------------------------------------------------
// password of the teacher
// ---------------------------------------------------------------------------
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function derive(pw: string, salt: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 150_000 }, k, 256));
}
export async function hidePassword(pw: string): Promise<string> {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return `${salt}:${await derive(pw, salt)}`;
}
export async function rightPassword(pw: string, stored: string): Promise<boolean> {
  const [salt, h] = stored.split(':');
  return (await derive(pw, salt)) === h;
}
