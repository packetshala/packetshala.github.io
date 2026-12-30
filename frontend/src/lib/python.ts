// The running Python programs: one worker for each device. The program lives here, the network in the store.
import { create } from 'zustand';
import { readPins, sleepBoard, forgetSleep, writePin, type How } from '../engine/board';
import { closeSsh, pySsh } from '../engine/pyssh';
import { webRequest } from '../engine/webapi';
import { clockOf } from '../engine/time';
import { pcFiles } from '../engine/cli/files';
import { getState } from '../engine/compute';
import type { Topology } from '../engine/types';
import { useSim } from './store';

interface Run {
  w: Worker;
  topo: Topology;
  ssh: number[];
  pins: string;
}
const runs = new Map<string, Run>();
export interface Console {
  text: string;
  running: boolean;
  ask?: { id: number; prompt: string };
}
const LIMIT = 40_000;
export const useConsole = create<{ by: Record<string, Console> }>(() => ({ by: {} }));
const upd = (id: string, f: (c: Console) => Partial<Console>) =>
  useConsole.setState((s) => {
    const c = s.by[id] ?? { text: '', running: false };
    return { by: { ...s.by, [id]: { ...c, ...f(c) } } };
  });
let buffer: Record<string, string> = {};
let timer: ReturnType<typeof setTimeout> | undefined;
/** the text of a fast loop comes in parts of 80 ms */
function print(id: string, text: string) {
  buffer[id] = ((buffer[id] ?? '') + text).slice(-LIMIT);
  timer ??= setTimeout(flush, 80);
}
function flush() {
  timer = undefined;
  const b = buffer;
  buffer = {};
  for (const [id, t] of Object.entries(b)) upd(id, (c) => ({ text: (c.text + t).slice(-LIMIT) }));
}
export const clearConsole = (id: string): void => upd(id, () => ({ text: '' }));

export function stopPython(id: string, note?: string): void {
  const r = runs.get(id);
  if (!r) return;
  r.w.terminate();
  runs.delete(id);
  forgetSleep(id);
  closeSsh(r.ssh);
  if (note) print(id, note);
  flush();
  upd(id, () => ({ running: false, ask: undefined }));
  const d = r.topo.devices[id];
  if (d?.board) delete d.board.run;
}

export function runPythonOn(id: string, file: string): void {
  stopPython(id);
  const topo = useSim.getState().topo;
  const dev = topo.devices[id];
  if (!dev) return;
  const files = Object.fromEntries(pcFiles(dev).map((f) => [f.name, f.content]));
  if (files[file] === undefined) return print(id, `python: can't open file '${file}'\n`);
  const w = new Worker(new URL('../py/worker.ts', import.meta.url), { type: 'module' });
  const run: Run = { w, topo, ssh: [], pins: '' };
  runs.set(id, run);
  upd(id, () => ({ running: true, ask: undefined }));
  if (dev.board) Object.assign(dev.board, { run: file, out: {}, mode: {} });
  const pins = () => (dev.board ? readPins(topo, dev) : undefined);
  const reply = (n: number, data: unknown) => runs.get(id) === run && w.postMessage({ t: 'reply', id: n, data: typeof data === 'string' ? data : JSON.stringify(data), pins: pins(), now: clockOf(topo, dev) });
  const told = new Set<string>();
  w.onerror = (e) => stopPython(id, `${e.message || 'The program could not start.'}\n`);
  w.onmessage = (e: MessageEvent) => {
    if (runs.get(id) !== run) return;
    const m = e.data as { t: string; id: number; name: string; arg: string; text: string; err?: string };
    if (m.t === 'out') return print(id, m.text);
    if (m.t === 'end') return stopPython(id, m.err ? `${m.err}\n` : undefined);
    const sim = useSim.getState();
    if (m.t === 'tell') {
      const a = JSON.parse(m.arg);
      if (!dev.board) return print(id, 'gpio works only on a board (MCU or SBC)\n');
      if (m.name === 'mode') (dev.board.mode ??= {})[a[0]] = a[1] ? 'out' : 'in';
      else {
        const why = writePin(topo, dev, a[0], a[1] as How, a[2]);
        if (why && !told.has(why)) (told.add(why), print(id, `(${why})\n`));
        sim.set({ version: sim.version + 1 });
      }
      return;
    }
    if (m.name === 'sleep') {
      const ms = Number(m.arg);
      // short sleeps in real time, long ones with the clock of the network (Fast forward works)
      if (ms < 1000) return void setTimeout(() => reply(m.id, ''), ms);
      return sleepBoard(topo, id, ms, () => reply(m.id, ''));
    }
    if (m.name === 'input') return upd(id, () => (flush(), { ask: { id: m.id, prompt: m.arg } }));
    if (m.name === 'ctime') return reply(m.id, new Date(m.arg ? Number(m.arg) * 1000 : clockOf(topo, dev)).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) (\S+) GMT$/, '$1 $3 $2 $5 $4'));
    if (m.name === 'strftime') {
      const t = new Date(clockOf(topo, dev)).toISOString();
      const v: Record<string, string> = { Y: t.slice(0, 4), m: t.slice(5, 7), d: t.slice(8, 10), H: t.slice(11, 13), M: t.slice(14, 16), S: t.slice(17, 19) };
      return reply(m.id, m.arg.replace(/%(\w)/g, (x, c) => v[c] ?? x));
    }
    if (m.name === 'ssh') {
      let r: ReturnType<typeof pySsh> = {};
      sim.mutate((t) => (r = pySsh(t, id, JSON.parse(m.arg))));
      if (r.id) run.ssh.push(r.id);
      return reply(m.id, r);
    }
    if (m.name === 'http') {
      let r = { error: 'no answer' } as ReturnType<typeof webRequest>;
      sim.mutate((t) => (r = webRequest(t, id, JSON.parse(m.arg))));
      return reply(m.id, 'error' in r ? { error: r.error } : { status: r.status, reason: r.reason, text: r.text, headers: r.headers });
    }
    reply(m.id, '');
  };
  w.postMessage({ t: 'run', file, files, pins: pins() ?? {}, now: clockOf(topo, dev) });
}
export function answerInput(id: string, text: string): void {
  const c = useConsole.getState().by[id];
  const r = runs.get(id);
  if (!c?.ask || !r) return;
  print(id, `${c.ask.prompt}${text}\n`);
  r.w.postMessage({ t: 'reply', id: c.ask.id, data: text });
  upd(id, () => ({ ask: undefined }));
}

// programs follow the network: pins, power, deleted devices, another project
useSim.subscribe((s, old) => {
  if (s.version === old.version && s.topo === old.topo) return;
  for (const [id, r] of [...runs]) {
    const d = s.topo.devices[id];
    if (s.topo !== r.topo || !d) stopPython(id, '\n(stopped)\n');
    else if (getState(s.topo).off.has(id)) stopPython(id, '\n(the device was switched off)\n');
    else if (d.board) {
      const pins = readPins(s.topo, d);
      const key = JSON.stringify(pins);
      if (key !== r.pins) (r.pins = key), r.w.postMessage({ t: 'pins', pins });
    }
  }
  // a board starts its program by itself after loading a project
  if (s.topo !== old.topo) for (const d of Object.values(s.topo.devices)) if (d.board?.run && !d.remote) setTimeout(() => !runs.has(d.id) && useSim.getState().topo.devices[d.id]?.board?.run && runPythonOn(d.id, d.board!.run!), 0);
});
