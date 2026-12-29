// A small Ansible for the simulated network. It reads an INI inventory and a YAML
// playbook (the subset used in CCNA study material), opens a simulated SSH session
// from the control node to every device and works through the CLI, so wrong
// addresses, passwords or a missing SSH setup fail the same way they do for real.
import type { Topology } from './types';
import { Session } from './cli/session';
import { cloneTopology, ERR } from './scenario';

export type Y = string | number | boolean | null | Y[] | { [k: string]: Y };
type Map_ = { [k: string]: Y };

// ---------------------------------------------------------------------------
// YAML subset
// ---------------------------------------------------------------------------
export class YamlError extends Error {
  line: number;
  constructor(msg: string, line: number) {
    super(msg);
    this.line = line;
  }
}
interface L {
  n: number; // line number
  ind: number;
  text: string;
}

function scalar(t: string, n: number): Y {
  const s = t.trim();
  if (s === '' || s === '~' || s === 'null') return s === '' ? null : null;
  if (s[0] === '"' || s[0] === "'") {
    const e = s.lastIndexOf(s[0]);
    if (e === 0) throw new YamlError('a quoted text is not closed', n);
    const body = s.slice(1, e);
    return s[0] === '"' ? body.replace(/\\n/g, '\n').replace(/\\"/g, '"') : body.replace(/''/g, "'");
  }
  if (s[0] === '[') {
    if (!s.endsWith(']')) throw new YamlError('a list [ ] is not closed', n);
    return split(s.slice(1, -1)).map((x) => scalar(x, n));
  }
  if (s[0] === '{' && !s.startsWith('{{')) {
    if (!s.endsWith('}')) throw new YamlError('a mapping { } is not closed', n);
    const m: Map_ = {};
    for (const p of split(s.slice(1, -1))) {
      const k = p.indexOf(':');
      if (k < 0) throw new YamlError('expected key: value inside { }', n);
      m[String(scalar(p.slice(0, k), n))] = scalar(p.slice(k + 1), n);
    }
    return m;
  }
  if (s.startsWith('{{')) throw new YamlError('found unhashable key - a value that starts with {{ needs quotes: "{{ name }}"', n);
  if (/^(true|yes|on)$/i.test(s)) return true;
  if (/^(false|no|off)$/i.test(s)) return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}
function split(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = '';
  let depth = 0;
  for (const c of s) {
    if (q) q = c === q ? '' : q;
    else if (c === '"' || c === "'") q = c;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
    if (c === ',' && !q && !depth) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}
/** the text before a comment that starts with " #" outside quotes */
function noComment(t: string): string {
  let q = '';
  for (let k = 0; k < t.length; k++) {
    if (q) q = t[k] === q ? '' : q;
    else if ((t[k] === '"' || t[k] === "'") && /[\s[{:,-]/.test(t[k - 1] ?? ' ')) q = t[k];
    else if (t[k] === '#' && /\s/.test(t[k - 1] ?? ' ')) return t.slice(0, k);
  }
  return t;
}
const KEY = /^((?:"[^"]*"|'[^']*'|[^\s"'#[\]{},:][^:#]*?))\s*:(?:\s+(.*))?$/;

export function parseYaml(text: string): Y {
  const raw = text.replace(/\r/g, '').split('\n');
  const lines: L[] = [];
  raw.forEach((t, k) => {
    if (/^\s*\t/.test(t)) throw new YamlError('found character \'\\t\' that cannot start any token - use spaces, not tabs', k + 1);
    const c = noComment(t).trimEnd();
    if (!c.trim() || /^---/.test(c) || /^\.\.\./.test(c)) return;
    lines.push({ n: k + 1, ind: c.length - c.trimStart().length, text: c.trim() });
  });
  if (!lines.length) return null;
  let p = 0;
  // value that follows "key:" or "- key:"
  const after = (v: string | undefined, n: number, ind: number, inList = false): Y => {
    const block = /^([|>])[-+]?$/.exec(v ?? '');
    if (block) {
      const buf: string[] = [];
      let base = -1;
      let k = n; // raw[n] is the line after "key: |"
      for (; k < raw.length; k++) {
        const t = raw[k];
        if (!t.trim()) {
          buf.push('');
          continue;
        }
        const i = t.length - t.trimStart().length;
        if (i <= ind) break;
        if (base < 0) base = i;
        buf.push(t.slice(Math.min(base, i)));
      }
      while (p < lines.length && lines[p].n <= k) p++;
      while (buf.length && !buf[buf.length - 1]) buf.pop();
      return block[1] === '|' ? buf.join('\n') + '\n' : buf.join(' ') + '\n';
    }
    if (v !== undefined && v !== '') return scalar(v, n);
    const next = lines[p];
    if (!next) return null;
    // "- " items may stand at the same indentation as their key
    if (next.ind > ind || (!inList && next.ind === ind && /^-(\s|$)/.test(next.text))) return node(next.ind);
    return null;
  };
  const node = (ind: number): Y => {
    const first = lines[p];
    if (/^-(\s|$)/.test(first.text)) {
      const list: Y[] = [];
      while (p < lines.length && lines[p].ind === ind && /^-(\s|$)/.test(lines[p].text)) {
        const l = lines[p];
        const rest = l.text.slice(1).trimStart();
        const inner = l.ind + (l.text.length - rest.length);
        if (!rest) {
          p++;
          list.push(lines[p] && lines[p].ind > ind ? node(lines[p].ind) : null);
        } else if (KEY.test(rest) && !/^["'].*["']$/.test(rest)) {
          // a mapping that starts on the "- " line
          lines[p] = { n: l.n, ind: inner, text: rest };
          list.push(map(inner));
        } else {
          p++;
          list.push(after(rest, l.n, ind, true));
        }
      }
      if (p < lines.length && lines[p].ind > ind) throw new YamlError('did not find expected \'-\' indicator', lines[p].n);
      return list;
    }
    if (KEY.test(first.text)) return map(ind);
    p++;
    return scalar(first.text, first.n);
  };
  const map = (ind: number): Map_ => {
    const m: Map_ = {};
    while (p < lines.length && lines[p].ind === ind) {
      const l = lines[p];
      if (/^-(\s|$)/.test(l.text)) break;
      const k = KEY.exec(l.text);
      if (!k) throw new YamlError(/:\S/.test(l.text) ? 'could not find expected \':\' - put a space after the colon' : 'could not find expected \':\'', l.n);
      p++;
      m[String(scalar(k[1], l.n))] = after(k[2], l.n, ind);
    }
    if (p < lines.length && lines[p].ind > ind) throw new YamlError('mapping values are not allowed here - the indentation of this line does not fit', lines[p].n);
    return m;
  };
  const v = node(lines[0].ind);
  if (p < lines.length) throw new YamlError('did not find expected key - the indentation of this line does not fit', lines[p].n);
  return v;
}

// ---------------------------------------------------------------------------
// inventory
// ---------------------------------------------------------------------------
export interface Inventory {
  hosts: Record<string, Record<string, string>>;
  groups: Record<string, string[]>;
}
export function parseInventory(text: string): Inventory {
  const inv: Inventory = { hosts: {}, groups: {} };
  const vars: Record<string, Record<string, string>> = {};
  const kids: Record<string, string[]> = {};
  let sec = 'ungrouped';
  let kind = '';
  const pairs = (s: string) => {
    const o: Record<string, string> = {};
    for (const m of s.matchAll(/([\w.]+)\s*=\s*("[^"]*"|'[^']*'|\S+)/g)) o[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
    return o;
  };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const l = raw.replace(/^\s*[#;].*$/, '').replace(/\s+#.*$/, '').trim();
    if (!l) continue;
    const g = /^\[([^\]:]+)(?::(vars|children))?\]$/.exec(l);
    if (g) {
      [sec, kind] = [g[1], g[2] ?? ''];
      if (!kind) inv.groups[sec] ??= [];
      continue;
    }
    if (kind === 'vars') Object.assign((vars[sec] ??= {}), pairs(l));
    else if (kind === 'children') (kids[sec] ??= []).push(l);
    else {
      const name = l.split(/\s+/)[0];
      inv.hosts[name] = { ...inv.hosts[name], ...pairs(l.slice(name.length)) };
      const list = (inv.groups[sec] ??= []);
      if (!list.includes(name)) list.push(name);
    }
  }
  const members = (g: string, seen: string[] = []): string[] => (seen.includes(g) ? [] : [...new Set([...(inv.groups[g] ?? []), ...(kids[g] ?? []).flatMap((x) => members(x, [...seen, g]))])]);
  for (const g of Object.keys(kids)) inv.groups[g] = members(g);
  inv.groups.all = Object.keys(inv.hosts);
  // group variables are weaker than host variables, "all" is the weakest
  for (const [g, v] of Object.entries(vars).sort((a) => (a[0] === 'all' ? 1 : -1))) for (const h of inv.groups[g] ?? []) inv.hosts[h] = { ...v, ...inv.hosts[h] };
  return inv;
}
export function matchHosts(inv: Inventory, pattern: string): string[] {
  const out: string[] = [];
  for (const p of pattern.split(/[,:]/).map((x) => x.trim()).filter(Boolean)) {
    const list = p === '*' ? inv.groups.all : (inv.groups[p] ?? (inv.hosts[p] ? [p] : p.includes('*') ? inv.groups.all.filter((h) => new RegExp(`^${p.replace(/\*/g, '.*')}$`).test(h)) : []));
    for (const h of list) if (!out.includes(h)) out.push(h);
  }
  return out;
}

// ---------------------------------------------------------------------------
// connection
// ---------------------------------------------------------------------------
class Unreachable extends Error {}
class Failed extends Error {}

class Conn {
  s: Session;
  private vars: Record<string, string>;
  constructor(topo: Topology, from: string, host: string, vars: Record<string, string>) {
    this.vars = vars;
    this.s = new Session(topo, from);
    const [ip, user, pw] = [vars.ansible_host ?? host, vars.ansible_user, vars.ansible_password ?? vars.ansible_ssh_pass];
    if (vars.ansible_connection && !/network_cli$/.test(vars.ansible_connection)) throw new Failed(`PacketShala supports ansible_connection=network_cli, not ${vars.ansible_connection}`);
    if (!vars.ansible_network_os) throw new Failed('Unable to automatically determine host network os. Please manually configure ansible_network_os value for this host');
    if (!/^(cisco\.ios\.)?ios$/.test(vars.ansible_network_os)) throw new Failed(`PacketShala supports ansible_network_os=cisco.ios.ios, not ${vars.ansible_network_os}`);
    if (!user || !pw) throw new Unreachable(`Failed to authenticate: ansible_user and ansible_password are needed for ${host}`);
    const t = this.s.input(`ssh -l ${user} ${ip}`).text;
    if (!this.s.pending.length) throw new Unreachable(`ssh connection failed: ${clean(t) || 'timed out'}`);
    const r = this.s.input(pw).text;
    if (!this.s.remote) throw new Unreachable(`Failed to authenticate: Authentication failed.${hint(r)}`);
    this.s.input('terminal length 0');
  }
  prompt() {
    return this.s.prompt();
  }
  /** log out: the VTY line is free again */
  close() {
    if (this.s.remote) this.s.remote.closed = true;
    this.s.remote = null;
  }
  /** a question of the device (password, confirm) is open */
  busy() {
    return (this.s.remote ?? this.s).pending.length > 0;
  }
  priv() {
    if (/#\s*$/.test(this.prompt())) return;
    if (!/^(yes|true)$/i.test(this.vars.ansible_become ?? '')) throw new Failed('show running-config needs privileged mode: set ansible_become=yes and ansible_become_method=enable (or use a privilege 15 user)');
    this.s.input('enable');
    if (this.busy()) this.s.input(this.vars.ansible_become_password ?? '');
    while (this.busy()) this.s.input('');
    if (!/#\s*$/.test(this.prompt())) throw new Failed('unable to elevate privilege to enable mode, at prompt [None] with error: failed to elevate privilege to enable mode still at prompt - check ansible_become_password');
  }
  cmd(line: string): string {
    const t = this.s.input(line).text;
    if (this.busy()) {
      const q = this.s.prompt();
      while (this.busy()) this.s.input('');
      throw new Failed(`timeout value 30 seconds reached while trying to send command: ${line} (the device asks "${q.trim()}")`);
    }
    return t;
  }
}
const clean = (t: string) =>
  t
    .split('\n')
    .map((x) => x.trim())
    .filter((x) => x && !x.startsWith('Trying'))
    .map((x) => x.replace(/^! PacketShala( hint)?: /, '').replace(/^% /, ''))
    .join('; ');
const hint = (t: string) => {
  const h = /! PacketShala hint: (.*)/.exec(t);
  return h ? ` ${h[1]}` : '';
};

// ---------------------------------------------------------------------------
// running a playbook
// ---------------------------------------------------------------------------
type Result = { state: 'ok' | 'changed' | 'failed' | 'unreachable' | 'skipped'; msg?: string; data?: Map_; show?: string; item?: string };
export interface PlayOptions {
  check?: boolean;
  verbose?: boolean;
  file?: string;
}
const MODULES = ['ios_config', 'ios_command', 'ios_facts', 'ios_vlans', 'ios_hostname', 'ios_ping', 'debug'];
const TASK_KEYS = ['name', 'register', 'when', 'loop', 'with_items', 'ignore_errors', 'vars', 'become', 'tags'];
const base = (k: string) => k.replace(/^(cisco\.ios|ansible\.builtin)\./, '');
const isMap = (v: Y | undefined): v is Map_ => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: Y | undefined): string[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v.map(String) : String(v).replace(/\n$/, '').split('\n'));

/** value of an expression such as item.name, result.stdout[0] or inventory_hostname */
function lookup(expr: string, vars: Map_): Y | undefined {
  const parts = expr.trim().match(/[^.[\]'"]+/g) ?? [];
  let v: Y | undefined = vars;
  for (const p of parts) {
    if (Array.isArray(v)) v = v[Number(p)];
    else if (isMap(v)) v = v[p];
    else return undefined;
  }
  return v;
}
function render(v: Y, vars: Map_): Y {
  if (Array.isArray(v)) return v.map((x) => render(x, vars));
  if (isMap(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, render(x, vars)]));
  if (typeof v !== 'string' || !v.includes('{{')) return v;
  const get = (e: string) => {
    const [name, filter] = e.split('|').map((x) => x.trim());
    const x = lookup(name, vars);
    if (x === undefined) {
      const d = /^default\((.*)\)$/.exec(filter ?? '');
      if (d) return d[1].replace(/^['"]|['"]$/g, '');
      throw new Failed(`The task includes an option with an undefined variable. The error was: '${name}' is undefined`);
    }
    return filter === 'upper' ? String(x).toUpperCase() : filter === 'lower' ? String(x).toLowerCase() : x;
  };
  const whole = /^\{\{([^}]*)\}\}$/.exec(v.trim());
  if (whole) return get(whole[1]);
  return v.replace(/\{\{([^}]*)\}\}/g, (_, e: string) => {
    const x = get(e);
    return typeof x === 'object' ? JSON.stringify(x) : String(x);
  });
}
function truth(expr: Y, vars: Map_): boolean {
  if (typeof expr !== 'string') return Array.isArray(expr) ? expr.every((x) => truth(x, vars)) : !!expr;
  if (/\sand\s/.test(expr)) return expr.split(/\sand\s/).every((x) => truth(x, vars));
  if (/\sor\s/.test(expr)) return expr.split(/\sor\s/).some((x) => truth(x, vars));
  const lit = (t: string): Y | undefined => (/^['"].*['"]$/.test(t.trim()) ? t.trim().slice(1, -1) : /^-?\d+$/.test(t.trim()) ? Number(t) : /^(true|false)$/i.test(t.trim()) ? /true/i.test(t) : lookup(t, vars));
  const m = /^(.+?)\s*(==|!=|\bnot in\b|\bin\b)\s*(.+)$/.exec(expr.trim());
  if (m) {
    const [a, b] = [lit(m[1]), lit(m[3])];
    if (m[2] === '==' || m[2] === '!=') return (String(a) === String(b)) === (m[2] === '==');
    const has = Array.isArray(b) ? b.map(String).includes(String(a)) : String(b ?? '').includes(String(a));
    return has === (m[2] === 'in');
  }
  const not = /^not\s+(.*)$/.exec(expr.trim());
  const v = lit(not ? not[1] : expr);
  if (v === undefined) throw new Failed(`The conditional check '${expr}' failed. The error was: '${expr}' is undefined`);
  return not ? !v : !!v;
}

/** the lines of a running-config that stand under a parent line ("" = global lines) */
function section(rc: string, parents: string[]): string[] {
  const L = rc.split('\n');
  let from = 0;
  let to = L.length;
  let ind = 0;
  for (const p of parents) {
    const k = L.findIndex((x, i) => i >= from && i < to && x === ' '.repeat(ind) + p.trim());
    if (k < 0) return [];
    ind++;
    from = k + 1;
    to = from;
    while (to < L.length && L[to].startsWith(' '.repeat(ind))) to++;
  }
  return L.slice(from, to)
    .filter((x) => x.startsWith(' '.repeat(ind)) && x[ind] !== ' ')
    .map((x) => x.trim());
}

const vlanLines = (v: Map_): string[] => [`vlan ${v.vlan_id}`, ...(v.name ? [` name ${v.name}`] : [])];

function runModule(topo: Topology, from: string, host: string, vars: Record<string, string>, name: string, a: Y, scope: Map_, check: boolean): Result {
  const open: Conn[] = [];
  try {
    return moduleRun(topo, from, host, vars, name, a, scope, check, open);
  } finally {
    for (const c of open) c.close();
  }
}
function moduleRun(topo: Topology, from: string, host: string, vars: Record<string, string>, name: string, a: Y, scope: Map_, check: boolean, open: Conn[]): Result {
  const arg = isMap(a) ? a : {};
  if (name === 'debug') {
    if (arg.var !== undefined) {
      const x = lookup(String(arg.var), scope);
      return { state: 'ok', show: JSON.stringify({ [String(arg.var)]: x ?? 'VARIABLE IS NOT DEFINED!' }, null, 4) };
    }
    return { state: 'ok', show: JSON.stringify({ msg: arg.msg ?? 'Hello world!' }, null, 4) };
  }
  const c = new Conn(topo, from, host, vars);
  open.push(c);
  const send = (lines: string[]) => {
    c.priv();
    c.cmd('configure terminal');
    for (const l of lines) {
      const t = c.cmd(l);
      const bad = t.split('\n').find((x) => ERR.test(x));
      if (bad) throw new Failed(`${l.trim()}: ${t.split('\n').filter((x) => x.trim()).join(' ')}`);
    }
    c.cmd('end');
  };
  const save = () => {
    c.s.input('copy running-config startup-config');
    while (c.busy()) c.s.input('');
  };
  if (name === 'ios_command') {
    const cmds = Array.isArray(arg.commands) ? arg.commands : arg.commands !== undefined ? [arg.commands] : [];
    if (!cmds.length) throw new Failed('missing required arguments: commands');
    const out = cmds.map((x) => {
      const line = isMap(x) ? String(x.command) : String(x);
      if (/^conf/i.test(line)) throw new Failed('ios_command does not support running config mode commands. Please use ios_config instead');
      if (/^(sh|show)\s+(run|start)/i.test(line)) c.priv();
      const t = c.cmd(line);
      if (ERR.test(t)) throw new Failed(`${line}: ${t.trim()}`);
      return t.replace(/\s+$/, '');
    });
    return { state: 'ok', data: { stdout: out, stdout_lines: out.map((x) => x.split('\n')) } };
  }
  if (name === 'ios_ping') {
    const t = c.cmd(`ping ${arg.dest}${arg.count ? ` repeat ${arg.count}` : ''}${arg.source ? ` source ${arg.source}` : ''}`);
    const rate = Number(/Success rate is (\d+)/.exec(t)?.[1] ?? 0);
    const want = arg.state === 'absent' ? rate === 0 : rate > 0;
    if (!want) throw new Failed(arg.state === 'absent' ? 'Ping succeeded unexpectedly' : 'Ping failed unexpectedly');
    return { state: 'ok', data: { packet_loss: `${100 - rate}%` } };
  }
  if (name === 'ios_facts') {
    const v = c.cmd('show version');
    return {
      state: 'ok',
      data: {
        ansible_facts: {
          ansible_net_hostname: /^(\S+) uptime is/m.exec(v)?.[1] ?? c.prompt().replace(/[>#].*$/, ''),
          ansible_net_version: /Version ([^,\s]+)/.exec(v)?.[1] ?? '',
          ansible_net_model: /^cisco (\S+)/im.exec(v)?.[1] ?? '',
          ansible_net_system: 'ios',
        },
      },
    };
  }
  c.priv();
  const rc = c.cmd('show running-config');
  if (name === 'ios_hostname') {
    const want = isMap(arg.config) ? String(arg.config.hostname ?? '') : '';
    if (!want) throw new Failed('missing required arguments: config.hostname');
    if (section(rc, []).includes(`hostname ${want}`)) return { state: 'ok', data: { commands: [] } };
    if (!check) send([`hostname ${want}`]);
    return { state: 'changed', data: { commands: [`hostname ${want}`] } };
  }
  if (name === 'ios_vlans') {
    const cfg = Array.isArray(arg.config) ? arg.config.filter(isMap) : [];
    if (!cfg.length) throw new Failed('value of state is merged but all of the following are missing: config');
    if (arg.state !== undefined && !['merged', 'deleted'].includes(String(arg.state))) throw new Failed(`PacketShala supports state: merged and state: deleted, not ${arg.state}`);
    const now = c.cmd('show vlan brief');
    if (ERR.test(now)) throw new Failed('this device has no VLAN database (use ios_vlans on switches)');
    const have = new Map([...now.matchAll(/^(\d+)\s+(\S+)/gm)].map((m) => [m[1], m[2]]));
    const lines = cfg.flatMap((v) => {
      const id = String(v.vlan_id);
      if (arg.state === 'deleted') return have.has(id) ? [`no vlan ${id}`] : [];
      return have.has(id) && (!v.name || have.get(id) === String(v.name)) ? [] : vlanLines(v);
    });
    if (lines.length && !check) send(lines);
    return { state: lines.length ? 'changed' : 'ok', data: { commands: lines.map((x) => x.trim()) } };
  }
  // ios_config
  const parents = list(arg.parents);
  const lines = arg.lines !== undefined ? list(arg.lines) : list(arg.src);
  if (!lines.length && arg.save_when === undefined) throw new Failed('one of the following is required: lines, src');
  let todo: string[] = [];
  if (arg.src !== undefined && arg.lines === undefined) {
    // a block of configuration text: compare it section by section
    let par = '';
    for (const l of lines) {
      if (!l.trim() || l.trim() === '!') continue;
      if (!/^\s/.test(l)) {
        par = l.trim();
        if (!section(rc, []).includes(par)) todo.push(par);
      } else if (!section(rc, [par]).includes(l.trim())) todo.push(...(todo.includes(par) ? [] : [par]), ` ${l.trim()}`);
    }
  } else {
    const have = section(rc, parents);
    const miss = lines.map((x) => x.trim()).filter((x) => x && !have.includes(x));
    todo = miss.length ? [...parents, ...miss] : [];
  }
  if (todo.length && !check) send(todo);
  const when = String(arg.save_when ?? 'never');
  if (!check && (when === 'always' || (when === 'changed' && todo.length) || (when === 'modified' && c.s.input('show startup-config').text !== c.s.input('show running-config').text))) save();
  return { state: todo.length ? 'changed' : 'ok', data: { commands: todo.map((x) => x.trim()) } };
}

const stars = (t: string) => `${t} `.padEnd(80, '*');

/** ansible-playbook -i <inventory> <playbook> */
export function runPlaybook(topo: Topology, from: string, inventory: string, playbook: string, o: PlayOptions = {}): { text: string; ok: boolean } {
  const L: string[] = [];
  const file = o.file ?? 'site.yml';
  let plays: Y;
  try {
    plays = parseYaml(playbook);
  } catch (e) {
    const n = e instanceof YamlError ? e.line : 1;
    const src = playbook.split('\n');
    return {
      ok: false,
      text: [`ERROR! Syntax Error while loading YAML.`, `  ${(e as Error).message}`, '', `The error appears to be in '${file}': line ${n}.`, '', 'The offending line appears to be:', '', ...(n > 1 ? [src[n - 2]] : []), src[n - 1] ?? '', '^ here'].join('\n'),
    };
  }
  const bad = (m: string) => ({ ok: false, text: `ERROR! ${m}\n\nThe error appears to be in '${file}'.` });
  if (!Array.isArray(plays)) return bad("A playbook must be a list of plays, instead got a <class 'dict'>. Start the play with \"- \"");
  const inv = parseInventory(inventory);
  const total: Record<string, Record<Result['state'], number>> = {};
  const dead = new Set<string>();
  const saved: Record<string, Map_> = {};
  for (const play of plays) {
    if (!isMap(play)) return bad("playbook entries must be either valid plays or 'import_playbook' statements");
    if (play.hosts === undefined) return bad("the field 'hosts' is required but was not set");
    const hosts = matchHosts(inv, list(play.hosts).join(','));
    L.push('', stars(`PLAY [${play.name ?? list(play.hosts).join(',')}]`));
    if (!hosts.length) {
      L.push('skipping: no hosts matched', `[WARNING]: Could not match supplied host pattern, ignoring: ${list(play.hosts).join(',')}`);
      continue;
    }
    for (const h of hosts) total[h] ??= { ok: 0, changed: 0, failed: 0, unreachable: 0, skipped: 0 };
    const tasks = Array.isArray(play.tasks) ? play.tasks : [];
    if (play.gather_facts !== false) tasks.unshift({ name: 'Gathering Facts', 'cisco.ios.ios_facts': {} });
    for (const task of tasks) {
      if (!isMap(task)) return bad('a task must be a mapping such as "- name: ..."');
      const mods = Object.keys(task).filter((k) => !TASK_KEYS.includes(k));
      const mod = mods.find((k) => MODULES.includes(base(k)));
      if (!mod) return bad(mods.length ? `couldn't resolve module/action '${mods[0]}'. PacketShala has: ${MODULES.map((x) => (x === 'debug' ? 'ansible.builtin.debug' : `cisco.ios.${x}`)).join(', ')}` : 'no module/action detected in task.');
      const live = hosts.filter((h) => !dead.has(h));
      if (!live.length) break;
      L.push('', stars(`TASK [${task.name ?? mod}]`));
      for (const h of live) {
        const scope = (): Map_ => ({ ...(isMap(play.vars) ? play.vars : {}), ...inv.hosts[h], ...saved[h], inventory_hostname: h, groups: inv.groups, ...(isMap(task.vars) ? task.vars : {}) });
        const results: Result[] = [];
        try {
          const loop = task.loop ?? task.with_items;
          const items = loop === undefined ? [undefined] : render(loop, scope());
          for (const item of Array.isArray(items) ? items : [items]) {
            const sc = item === undefined ? scope() : { ...scope(), item: item as Y };
            const tag = item === undefined ? undefined : isMap(item as Y) ? JSON.stringify(item) : String(item);
            if (task.when !== undefined && !truth(task.when, sc)) {
              results.push({ state: 'skipped', item: tag });
              continue;
            }
            results.push({ ...runModule(topo, from, h, inv.hosts[h], base(mod), render(task[mod], sc), sc, !!o.check), item: tag });
          }
        } catch (e) {
          if (!(e instanceof Unreachable || e instanceof Failed)) throw e;
          results.push({ state: e instanceof Unreachable ? 'unreachable' : 'failed', msg: e.message });
        }
        for (const r of results) {
          const it = r.item === undefined ? '' : ` => (item=${r.item})`;
          if (r.state === 'unreachable') L.push(`fatal: [${h}]: UNREACHABLE! => {"changed": false, "msg": ${JSON.stringify(r.msg)}, "unreachable": true}`);
          else if (r.state === 'failed') L.push(`fatal: [${h}]: FAILED! => {"changed": false, "msg": ${JSON.stringify(r.msg)}}${task.ignore_errors ? '\n...ignoring' : ''}`);
          else if (r.state === 'skipped') L.push(`skipping: [${h}]${it}`);
          else L.push(`${r.state}: [${h}]${it}${r.show ? ` => ${r.show}` : o.verbose && r.data ? ` => ${JSON.stringify(r.data)}` : ''}`);
        }
        const states = results.map((r) => r.state);
        const end: Result['state'] = (['unreachable', 'failed', 'changed', 'ok', 'skipped'] as const).find((x) => states.includes(x)) ?? 'skipped';
        total[h][end]++;
        if (end === 'changed') total[h].ok++;
        const data: Map_ = { changed: end === 'changed', failed: end === 'failed', ...(results.length === 1 && results[0].item === undefined ? results[0].data : { results: results.map((r) => ({ ...r.data, item: r.item ?? null })) }) };
        if (typeof task.register === 'string') saved[h] = { ...saved[h], [task.register]: data };
        if (isMap(results[0]?.data?.ansible_facts)) saved[h] = { ...saved[h], ...(results[0].data!.ansible_facts as Map_) };
        if (end === 'unreachable' || (end === 'failed' && !task.ignore_errors)) dead.add(h);
      }
    }
  }
  L.push('', stars('PLAY RECAP'));
  for (const [h, t] of Object.entries(total)) L.push(`${h.padEnd(26)} : ok=${String(t.ok).padEnd(4)} changed=${String(t.changed).padEnd(4)} unreachable=${String(t.unreachable).padEnd(4)} failed=${String(t.failed).padEnd(4)} skipped=${String(t.skipped).padEnd(4)}`);
  return { ok: Object.values(total).every((t) => !t.failed && !t.unreachable), text: L.join('\n').trimStart() };
}

/** ansible <pattern> -i <inventory> -m <module> -a "<arguments>" */
export function runAdhoc(topo: Topology, from: string, inventory: string, pattern: string, mod: string, args: string): string {
  const inv = parseInventory(inventory);
  const hosts = matchHosts(inv, pattern);
  if (!hosts.length) return `[WARNING]: Could not match supplied host pattern, ignoring: ${pattern}\n[WARNING]: No hosts matched, nothing to do`;
  if (!MODULES.includes(base(mod))) return `${hosts[0]} | FAILED! => {"msg": "The module ${mod} was not found in configured module paths"}\n! PacketShala has: ${MODULES.join(', ')}`;
  const a: Map_ = {};
  for (const m of args.matchAll(/(\w+)=("[^"]*"|'[^']*'|\S+)/g)) a[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  return hosts
    .map((h) => {
      try {
        const r = runModule(topo, from, h, inv.hosts[h], base(mod), a, { ...inv.hosts[h], inventory_hostname: h }, false);
        const out = r.data?.stdout;
        return `${h} | ${r.state === 'changed' ? 'CHANGED' : 'SUCCESS'} => ${Array.isArray(out) ? `\n${out.join('\n')}` : r.show ?? JSON.stringify(r.data ?? {}, null, 4)}`;
      } catch (e) {
        return `${h} | ${e instanceof Unreachable ? 'UNREACHABLE!' : 'FAILED!'} => {"changed": false, "msg": ${JSON.stringify((e as Error).message)}}`;
      }
    })
    .join('\n');
}

/** try a playbook on a copy, so nothing changes (used by "what would change") */
export const dryRun = (topo: Topology, from: string, inv: string, book: string) => runPlaybook(cloneTopology(topo), from, inv, book, { check: true });

// ---------------------------------------------------------------------------
// starting points for the editor
// ---------------------------------------------------------------------------
/** inventory with every router and switch that has an IP address */
export function makeInventory(topo: Topology, from: string): string {
  const mine = topo.devices[from]?.interfaces.find((i) => i.ip)?.ip;
  const near = (ip: string) => (mine ? mine.split('.').filter((x, k) => ip.split('.')[k] === x).length : 0);
  const row = (types: string[]) =>
    Object.values(topo.devices)
      .filter((d) => types.includes(d.type) && d.ios)
      .map((d) => {
        const ip = d.interfaces.filter((i) => i.ip && !i.shutdown).sort((a, b) => near(b.ip!) - near(a.ip!))[0]?.ip;
        return ip ? `${d.name} ansible_host=${ip}` : `# ${d.name} has no IP address yet`;
      });
  const [r, s] = [row(['router']), row(['switch', 'l3switch'])];
  return `[routers]\n${r.join('\n')}\n\n[switches]\n${s.join('\n')}\n\n[all:vars]\nansible_connection=ansible.netcommon.network_cli\nansible_network_os=cisco.ios.ios\nansible_user=admin\nansible_password=Admin123\nansible_become=yes\nansible_become_method=enable\nansible_become_password=class\n`;
}

export const PLAYBOOKS: { id: string; title: string; text: string }[] = [
  {
    id: 'show',
    title: 'Run a show command on all devices',
    text: `---
- name: Collect information
  hosts: all
  gather_facts: no

  tasks:
    - name: Run show commands
      cisco.ios.ios_command:
        commands:
          - show ip interface brief
      register: result

    - name: Print the output
      ansible.builtin.debug:
        var: result.stdout_lines[0]
`,
  },
  {
    id: 'config',
    title: 'Same settings on all devices',
    text: `---
- name: Same settings on all devices
  hosts: all
  gather_facts: no

  tasks:
    - name: Time server and log server
      cisco.ios.ios_config:
        lines:
          - ntp server 192.168.1.20
          - logging host 192.168.1.20

    - name: Save the configuration when something changed
      cisco.ios.ios_config:
        save_when: modified
`,
  },
  {
    id: 'vlans',
    title: 'VLANs on all switches (loop over a list)',
    text: `---
- name: Office VLANs
  hosts: switches
  gather_facts: no
  vars:
    vlans:
      - { vlan_id: 10, name: SALES }
      - { vlan_id: 20, name: HR }
      - { vlan_id: 30, name: GUEST }

  tasks:
    - name: Create the VLANs
      cisco.ios.ios_vlans:
        config:
          - vlan_id: "{{ item.vlan_id }}"
            name: "{{ item.name }}"
        state: merged
      loop: "{{ vlans }}"
`,
  },
  {
    id: 'iface',
    title: 'Interface description (parents and lines)',
    text: `---
- name: Interface descriptions
  hosts: routers
  gather_facts: no

  tasks:
    - name: Describe the LAN port
      cisco.ios.ios_config:
        parents: interface GigabitEthernet0/0
        lines:
          - description LAN of {{ inventory_hostname }}
`,
  },
];
