// One Python program in its own thread: an endless loop cannot stop the app, and Stop ends it at once.
import { runPython, setPins, type Pins } from './run';

let n = 0;
let offset = 0;
const open = new Map<number, (x: string) => void>();
const say = (m: unknown) => (self as unknown as Worker).postMessage(m);
const ask = (name: string, arg: string) =>
  new Promise<string>((ok) => {
    open.set(++n, ok);
    say({ t: 'call', id: n, name, arg });
  });
self.onmessage = (e: MessageEvent) => {
  const m = e.data as { t: string; id?: number; data?: string; pins?: Pins; file?: string; files?: Record<string, string>; now?: number };
  if (m.now !== undefined) offset = m.now - Date.now();
  if (m.pins) setPins(m.pins);
  if (m.t === 'reply') {
    open.get(m.id!)?.(m.data ?? '');
    open.delete(m.id!);
  } else if (m.t === 'run')
    void runPython(m.file!, m.files!, m.pins ?? {}, { out: (text) => say({ t: 'out', text }), call: ask, tell: (name, arg) => say({ t: 'tell', name, arg }), input: (p) => ask('input', p), now: () => (Date.now() + offset) / 1000 }).then((err) => say({ t: 'end', err }));
};
