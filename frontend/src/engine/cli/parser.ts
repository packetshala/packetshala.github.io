// Generic Cisco-style command grammar.
// Commands are declared with a small pattern language, e.g.
//   "ip route <ip:net> <ip:mask> <ip:nh> [<num:ad:1-255>]"
//   "ip access-group <word:acl> {in|out}:dir"
// The matcher supports keyword abbreviation (unique prefixes), optional
// tokens, interface names written as one or two words ("g0/0" or
// "gigabitEthernet 0/0"), "?" help and Tab completion.
import { isIp, isValidMac } from '../ip';
import { IFACE_TYPES, matchIfaceType, normalizeIfName } from '../devices';
import { helpText, paramText } from './help';

export type ParamType = 'ip' | 'num' | 'word' | 'if' | 'rest' | 'vlist' | 'mac';

export interface KwTok {
  t: 'kw';
  words: string[];
  name?: string;
  opt?: boolean;
}
export interface ParamTok {
  t: 'p';
  type: ParamType;
  name: string;
  min?: number;
  max?: number;
  opt?: boolean;
}
export type Tok = KwTok | ParamTok;

export interface Args {
  [k: string]: string | Set<string> | undefined;
  kw?: Set<string>;
}

export interface CommandSpec<H> {
  asa?: boolean; // only on a Cisco ASA
  modes: string[];
  toks: Tok[];
  handler: H;
  pattern: string;
  approx?: boolean;
  devs?: string[];
}

export function compilePattern(p: string): Tok[] {
  const out: Tok[] = [];
  for (let raw of p.trim().split(/\s+/)) {
    let opt = false;
    if (raw.startsWith('[') && raw.endsWith(']')) {
      opt = true;
      raw = raw.slice(1, -1);
    }
    if (raw.startsWith('<')) {
      const inner = raw.slice(1, -1).split(':');
      const type = inner[0] as ParamType;
      const name = inner[1] || type;
      const tok: ParamTok = { t: 'p', type, name, opt };
      if (inner[2]) {
        const [a, b] = inner[2].split('-').map(Number);
        tok.min = a;
        tok.max = b;
      }
      out.push(tok);
    } else if (raw.startsWith('{')) {
      const close = raw.indexOf('}');
      const words = raw.slice(1, close).split('|');
      const name = raw.slice(close + 1).replace(/^:/, '') || undefined;
      out.push({ t: 'kw', words, name, opt });
    } else out.push({ t: 'kw', words: raw.toLowerCase().split('|'), opt });
  }
  return out;
}

export interface InputTok {
  text: string;
  start: number;
}

export function tokenize(line: string): InputTok[] {
  const out: InputTok[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push({ text: m[0], start: m.index });
  return out;
}

interface State {
  ci: number;
  pos: number;
  args: Record<string, string>;
  kws: string[];
  pendingIf?: string;
  exact: number;
}

function expand<H>(cmds: CommandSpec<H>[], states: State[]): State[] {
  const out: State[] = [];
  const seen = new Set<string>();
  const stack = [...states];
  while (stack.length) {
    const s = stack.pop()!;
    const k = `${s.ci}:${s.pos}:${s.pendingIf ?? ''}:${JSON.stringify(s.args)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    const tok = cmds[s.ci].toks[s.pos];
    if (tok && tok.opt && !s.pendingIf) stack.push({ ...s, pos: s.pos + 1 });
  }
  return out;
}

function paramMatches(tok: ParamTok, text: string): boolean {
  switch (tok.type) {
    case 'ip':
      return isIp(text);
    case 'num': {
      if (!/^\d+$/.test(text)) return false;
      const n = Number(text);
      if (tok.min !== undefined && n < tok.min) return false;
      if (tok.max !== undefined && n > tok.max) return false;
      return true;
    }
    case 'word':
      return true;
    case 'vlist':
      return /^\d+([,-]\d+)*$/.test(text);
    case 'mac':
      return isValidMac(text);
    default:
      return false;
  }
}

export type MatchResult<H> =
  | { kind: 'ok'; cmd: CommandSpec<H>; args: Args }
  | { kind: 'invalid'; pos: number }
  | { kind: 'incomplete' }
  | { kind: 'ambiguous'; words: string[] }
  | { kind: 'empty' };

function step<H>(cmds: CommandSpec<H>[], states: State[], toks: InputTok[], i: number, line: string): { next: State[]; ambiguous?: string[]; restDone: State[] } {
  const text = toks[i].text;
  const lower = text.toLowerCase();
  const next: State[] = [];
  const restDone: State[] = [];
  const kwCandidates: { s: State; word: string; tok: KwTok }[] = [];
  for (const s of states) {
    const tok = cmds[s.ci].toks[s.pos];
    if (s.pendingIf) {
      if (/^\d[\d/.]*$/.test(text)) {
        const name = normalizeIfName(s.pendingIf + text);
        const ptok = cmds[s.ci].toks[s.pos] as ParamTok;
        if (name) next.push({ ...s, pendingIf: undefined, pos: s.pos + 1, args: { ...s.args, [ptok.name]: name } });
      }
      continue;
    }
    if (!tok) continue;
    if (tok.t === 'kw') {
      for (const w of tok.words) if (w.startsWith(lower)) kwCandidates.push({ s, word: w, tok });
    } else if (tok.type === 'rest') {
      restDone.push({ ...s, pos: s.pos + 1, args: { ...s.args, [tok.name]: line.slice(toks[i].start).trim() } });
    } else if (tok.type === 'if') {
      const full = normalizeIfName(text);
      if (full && /\d/.test(text)) next.push({ ...s, pos: s.pos + 1, args: { ...s.args, [tok.name]: full } });
      else if (/^[a-zA-Z-]+$/.test(text) && matchIfaceType(text).length >= 1) {
        const types = matchIfaceType(text);
        const exact = types.find((t) => t.toLowerCase() === lower);
        if (types.length === 1 || exact) next.push({ ...s, pendingIf: exact || types[0] });
      }
    } else if (paramMatches(tok, text)) {
      next.push({ ...s, pos: s.pos + 1, args: { ...s.args, [tok.name]: text } });
    }
  }
  if (kwCandidates.length) {
    const exact = kwCandidates.filter((c) => c.word === lower);
    const use = exact.length ? exact : kwCandidates;
    const distinct = [...new Set(use.map((c) => c.word))];
    if (distinct.length > 1 && !exact.length) {
      // "Ambiguous" only if no parameter alternative exists
      if (!next.length && !restDone.length) return { next: [], ambiguous: distinct, restDone: [] };
    } else {
      for (const c of use) {
        const args = { ...c.s.args };
        if (c.tok.name) args[c.tok.name] = c.word;
        next.push({ ...c.s, pos: c.s.pos + 1, args, kws: [...c.s.kws, c.word], exact: c.s.exact + 1 });
      }
    }
  }
  return { next, restDone };
}

function complete<H>(cmds: CommandSpec<H>[], s: State): boolean {
  if (s.pendingIf) return false;
  const toks = cmds[s.ci].toks;
  for (let p = s.pos; p < toks.length; p++) if (!toks[p].opt) return false;
  return true;
}

export function matchLine<H>(cmds: CommandSpec<H>[], line: string): MatchResult<H> {
  const toks = tokenize(line);
  if (!toks.length) return { kind: 'empty' };
  let states = expand(cmds, cmds.map((_, ci) => ({ ci, pos: 0, args: {}, kws: [], exact: 0 })));
  const finals: State[] = [];
  for (let i = 0; i < toks.length; i++) {
    const r = step(cmds, states, toks, i, line);
    if (r.ambiguous) return { kind: 'ambiguous', words: r.ambiguous };
    finals.push(...r.restDone.filter((s) => complete(cmds, s)));
    if (!r.next.length) {
      if (finals.length) break;
      return { kind: 'invalid', pos: toks[i].start };
    }
    states = expand(cmds, r.next);
    if (i === toks.length - 1) finals.push(...states.filter((s) => complete(cmds, s)));
  }
  if (!finals.length) return { kind: 'incomplete' };
  finals.sort((a, b) => b.exact - a.exact || cmds[b.ci].toks.length - cmds[a.ci].toks.length);
  // prefer full-length keyword matches; among equals, first declared
  const best = finals.filter((f) => f.exact === finals[0].exact).sort((a, b) => a.ci - b.ci || a.pos - b.pos)[0]; // "lease 0 12": hours before minutes
  const args: Args = { ...best.args, kw: new Set(best.kws) };
  return { kind: 'ok', cmd: cmds[best.ci], args };
}

// ---------------------------------------------------------------------------
// help / completion
const IF_HELP: Record<string, string> = {
  GigabitEthernet: 'GigabitEthernet IEEE 802.3z',
  FastEthernet: 'FastEthernet IEEE 802.3',
  Ethernet: 'IEEE 802.3',
  Serial: 'Serial',
  Loopback: 'Loopback interface',
  Vlan: 'Catalyst Vlans',
  'Port-channel': 'Ethernet Channel of interfaces',
  Tunnel: 'Tunnel interface',
  Null: 'Null interface',
  Port: 'Ethernet port of the firewall',
};
export const PARAM_HELP: Record<string, string> = {
  ip: 'A.B.C.D',
  num: '<n>',
  word: 'WORD',
  rest: 'LINE',
  vlist: 'WORD',
  mac: 'H.H.H',
  if: 'interface',
};

/** where the help is asked: the mode ("@exec", "@config" ...) and the kinds of interfaces the device has */
export interface HelpAt {
  mode: string;
  ifTypes?: string[];
}
export function helpFor<H>(cmds: CommandSpec<H>[], line: string, at: HelpAt = { mode: '@exec' }): string {
  const types = at.ifTypes ?? IFACE_TYPES;
  const partial = !/\s$/.test(line) && line.length > 0;
  const toks = tokenize(line);
  const consumed = partial ? toks.slice(0, -1) : toks;
  let states = expand(cmds, cmds.map((_, ci) => ({ ci, pos: 0, args: {}, kws: [], exact: 0 })));
  let restMode = false;
  for (let i = 0; i < consumed.length; i++) {
    const r = step(cmds, states, consumed, i, line);
    if (r.restDone.length && !r.next.length) {
      restMode = true;
      break;
    }
    if (r.ambiguous) return `% Ambiguous command: "${line.trim()}"`;
    if (!r.next.length) return `% Unrecognized command`;
    states = expand(cmds, r.next);
  }
  if (restMode) return '  LINE    <cr>\n  <cr>';
  if (partial) {
    const p = toks[toks.length - 1].text.toLowerCase();
    const words = new Set<string>();
    for (const s of states) {
      const tok = cmds[s.ci].toks[s.pos];
      if (s.pendingIf || !tok) continue;
      if (tok.t === 'kw') for (const w of tok.words) if (w.startsWith(p)) words.add(w);
      if (tok.t === 'p' && tok.type === 'if') for (const t of types) if (t.toLowerCase().startsWith(p)) words.add(t);
    }
    return words.size ? [...words].sort().join('  ') : '% Unrecognized command';
  }
  const lines = new Map<string, string>();
  const add = (k: string, v: string | undefined) => {
    if (v || !lines.has(k)) lines.set(k, v ?? '');
  };
  let cr = false;
  for (const s of states) {
    if (complete(cmds, s)) cr = true;
    const tok = cmds[s.ci].toks[s.pos];
    if (s.pendingIf) {
      add('<0-9>', `${s.pendingIf} interface number`);
      continue;
    }
    if (!tok) continue;
    const path = [at.mode, ...s.kws];
    if (tok.t === 'kw') {
      for (const w of tok.words) add(w, helpText(path, w));
    } else {
      const text = paramText(path, tok.name);
      if (tok.type === 'if') for (const t of types) add(t, IF_HELP[t] ?? t);
      else if (tok.type === 'num') add(tok.min !== undefined ? (tok.min === tok.max ? `<${tok.min}-${tok.max}>` : `<${tok.min}-${tok.max}>`) : '<number>', text ?? tok.name);
      else add(PARAM_HELP[tok.type] || tok.type, text ?? tok.name);
    }
  }
  const wide = Math.max(14, ...[...lines.keys()].map((k) => k.length));
  const out = [...lines.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `  ${k.padEnd(wide)}  ${v}`.trimEnd());
  if (cr) out.push('  <cr>');
  return out.join('\n') || '  <cr>';
}

export function completeLine<H>(cmds: CommandSpec<H>[], line: string): string | null {
  if (/\s$/.test(line) || !line) return null;
  const toks = tokenize(line);
  const consumed = toks.slice(0, -1);
  let states = expand(cmds, cmds.map((_, ci) => ({ ci, pos: 0, args: {}, kws: [], exact: 0 })));
  for (let i = 0; i < consumed.length; i++) {
    const r = step(cmds, states, consumed, i, line);
    if (!r.next.length) return null;
    states = expand(cmds, r.next);
  }
  const p = toks[toks.length - 1].text.toLowerCase();
  const words = new Set<string>();
  for (const s of states) {
    const tok = cmds[s.ci].toks[s.pos];
    if (!tok || s.pendingIf) continue;
    if (tok.t === 'kw') for (const w of tok.words) if (w.startsWith(p)) words.add(w);
    if (tok.t === 'p' && tok.type === 'if') {
      const m = /^([a-zA-Z-]+)(.*)$/.exec(toks[toks.length - 1].text);
      if (m) for (const t of IFACE_TYPES) if (t.toLowerCase().startsWith(m[1].toLowerCase())) words.add(t + m[2]);
    }
  }
  if (words.size !== 1) return null;
  const w = [...words][0];
  return line.slice(0, toks[toks.length - 1].start) + w + ' ';
}
