// Privilege levels and CLI views: which commands may be used.
//   privilege exec level 5 show running-config     username bob privilege 5 ...
//   parser view HELPDESK / commands exec include show version
// A rule counts for a command when its words are the first words of the command.
import type { Device, ParserView, PrivRule } from '../types';
import type { Cmd, Mode } from './ios';

const KEY: Partial<Record<Mode, string>> = { user: 'exec', priv: 'exec', config: 'configure', if: 'interface', subif: 'interface', ifrange: 'interface', line: 'line', router: 'router', router6: 'router', eigrp6: 'router', rip6: 'router', eigrp: 'router', rip: 'router', bgp: 'router' };
export const modeKey = (m: Mode): string => KEY[m] ?? 'configure';
const FREE = new Set(['exit', 'logout', 'quit', 'enable', 'disable', 'help', 'end']);
/** these words alone say too little: "privilege exec level 5 show" opens only commands without a level of their own */
const WIDE = new Set(['show', 'debug', 'clear', 'copy', 'no', 'ip', 'configure', 'crypto', 'aaa']);

type Word = string[] | null; // null = a value the user types
const words = new WeakMap<Cmd, Word[]>();
function wordsOf(c: Cmd): Word[] {
  let w = words.get(c);
  if (!w) {
    w = c.toks.map((t) => (t.t === 'kw' ? t.words : null));
    if (w[0]?.[0] === 'no') w = w.slice(1);
    words.set(c, w);
  }
  return w;
}

/** do the words of a rule fit the beginning of a command? */
function fits(c: Cmd, text: string, all?: boolean): boolean {
  const r = text.toLowerCase().split(/\s+/).filter((x) => x && x !== 'no');
  const w = wordsOf(c);
  if (!r.length || r.length > w.length) return false;
  if (!r.every((x, i) => (w[i] ? w[i]!.some((y) => y.startsWith(x)) : true))) return false;
  return all || r.length > 1 || !WIDE.has(r[0]) || w.length === 1;
}

/** level a command needs in this mode */
export function levelOf(d: Device, c: Cmd, mode: Mode): number {
  const k = modeKey(mode);
  const first = wordsOf(c)[0]?.[0] ?? '';
  if (FREE.has(first)) return 0;
  let best: PrivRule | undefined;
  for (const r of d.ios?.privRules ?? []) if (r.mode === k && fits(c, r.cmd, r.all) && (!best || r.cmd.length >= best.cmd.length)) best = r;
  if (best) return best.level;
  return k === 'exec' && c.modes.includes('user') ? 1 : 15;
}

/** may this command be used in the view? */
export function inView(v: ParserView, all: ParserView[], c: Cmd, mode: Mode): boolean {
  const k = modeKey(mode);
  const first = wordsOf(c)[0]?.[0] ?? '';
  if (FREE.has(first) || (first === 'show' && c.pattern.startsWith('show parser view'))) return true;
  const list = [v, ...v.cmds.filter((x) => x.mode === 'view').map((x) => all.find((y) => y.name === x.cmd)).filter((x): x is ParserView => !!x)];
  let ok = false;
  for (const w of list)
    for (const r of w.cmds) {
      if (r.mode !== k || !fits(c, r.cmd, true)) continue;
      // without "all" only the command itself, not the longer ones
      const own = wordsOf(c).filter(Boolean).length === r.cmd.split(/\s+/).filter(Boolean).length;
      if (r.all || own) ok = r.how !== 'exclude';
    }
  return ok;
}

export function privLines(d: Device['ios']): string[] {
  return (d?.privRules ?? []).map((r) => `privilege ${r.mode}${r.all ? ' all' : ''} level ${r.level} ${r.cmd}`);
}
