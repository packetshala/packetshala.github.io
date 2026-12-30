// Runs a Python program with Skulpt (MIT licence). One program at a time in one JavaScript world:
// the app gives every program its own worker, the tests call this directly.
import core from 'skulpt/dist/skulpt.min.js?raw';
import lib from 'skulpt/dist/skulpt-stdlib.js?raw';
import { MODULES } from './modules';

export type Pins = Record<string, { d: number; a: number; c: string }>;
export interface PyHost {
  out: (text: string) => void;
  call: (name: string, arg: string) => Promise<string>;
  tell: (name: string, arg: string) => void;
  input: (prompt: string) => Promise<string>;
  now: () => number;
}
/* eslint-disable @typescript-eslint/no-explicit-any */
let Sk: any;
function load(): any {
  if (Sk) return Sk;
  const g = globalThis as any;
  new Function(core).call(g);
  new Function(lib).call(g);
  Sk = g.Sk;
  return Sk;
}
export const setPins = (p: Pins): void => void (load().$pins = p);

/** resolves with undefined, or with the text of the error like Python prints it */
export async function runPython(file: string, files: Record<string, string>, pins: Pins, host: PyHost): Promise<string | undefined> {
  const sk = load();
  sk.$pins = pins;
  sk.$host = host.call;
  sk.$tell = host.tell;
  sk.$now = host.now;
  sk.configure({
    __future__: sk.python3,
    output: host.out,
    read: (path: string) => {
      const own = /^(?:src\/lib\/|\.\/)?([^/]+)$/.exec(path)?.[1];
      if (own && files[own] !== undefined && !(path.startsWith('src/lib/') && MODULES[path])) return files[own];
      if (MODULES[path]) return MODULES[path];
      const x = sk.builtinFiles.files[path];
      // our own "time" replaces the one of Skulpt
      if (x === undefined || path === 'src/lib/time.js') throw new Error(`File not found: '${path}'`);
      return x;
    },
    inputfun: host.input,
    inputfunTakesPrompt: true,
    yieldLimit: 60,
    execLimit: null,
    killableWhile: true,
    killableFor: true,
  });
  sk.sysmodules = new sk.builtin.dict([]);
  try {
    // a loop without sleep() must not stop the messages of the worker
    await sk.misceval.asyncToPromise(() => sk.importMainWithBody(file.replace(/\.py$/, ''), false, files[file], true), {
      'Sk.yield': (s: any) => new Promise((ok, no) => setTimeout(() => { try { ok(s.resume()); } catch (e) { no(e); } }, 0)),
    });
    return undefined;
  } catch (e: any) {
    if (e?.tp$name === 'SystemExit') return undefined;
    const at = e?.traceback?.length ? [...e.traceback].reverse().map((x: any) => `  File "${String(x.filename ?? file).replace(/^(\.\/)?(<stdin>)/, file)}", line ${x.lineno}`).join('\n') : '';
    const text = typeof e?.toString === 'function' ? String(e).replace(/ on line \d+$/, '') : 'error';
    return `${at ? `Traceback (most recent call last):\n${at}\n` : ''}${text}`;
  }
}
