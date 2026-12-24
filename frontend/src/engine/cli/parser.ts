// Generic Cisco-style command grammar.
// Commands are declared with a small pattern language, e.g.
//   "ip route <ip:net> <ip:mask> <ip:nh> [<num:ad:1-255>]"
//   "ip access-group <word:acl> {in|out}:dir"
// The matcher supports keyword abbreviation (unique prefixes), optional
// tokens, interface names written as one or two words ("g0/0" or
// "gigabitEthernet 0/0"), "?" help and Tab completion.
import { isIp, isValidMac } from '../ip';
import { IFACE_TYPES, matchIfaceType, normalizeIfName } from '../devices';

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
    } else out.push({ t: 'kw', words: [raw.toLowerCase()], opt });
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
  const best = finals.filter((f) => f.exact === finals[0].exact).sort((a, b) => a.ci - b.ci)[0];
  const args: Args = { ...best.args, kw: new Set(best.kws) };
  return { kind: 'ok', cmd: cmds[best.ci], args };
}

// ---------------------------------------------------------------------------
// help / completion
export const KW_HELP: Record<string, string> = {
  enable: 'Turn on privileged commands',
  disable: 'Turn off privileged commands',
  configure: 'Enter configuration mode',
  terminal: 'Configure from the terminal',
  show: 'Show running system information',
  ping: 'Send echo messages',
  traceroute: 'Trace route to destination',
  exit: 'Exit from current mode',
  end: 'Exit to privileged EXEC mode',
  hostname: 'Set system\'s network name',
  interface: 'Select an interface to configure',
  ip: 'Global IP configuration subcommands',
  no: 'Negate a command or set its defaults',
  vlan: 'VLAN commands',
  router: 'Enable a routing process',
  line: 'Configure a terminal line',
  access: 'Configure access lists',
  'access-list': 'Add an access list entry',
  username: 'Establish User Name Authentication',
  service: 'Modify use of network based services',
  crypto: 'Encryption module',
  banner: 'Define a login banner',
  copy: 'Copy from one file to another',
  write: 'Write running configuration to memory',
  reload: 'Halt and perform a cold restart',
  erase: 'Erase a filesystem',
  clear: 'Reset functions',
  shutdown: 'Shutdown the selected interface',
  description: 'Interface specific description',
  address: 'Set the IP address of an interface',
  switchport: 'Set switching mode characteristics',
  mode: 'Set trunking mode of the interface',
  access_: 'Set access mode characteristics of the interface',
  trunk: 'Set trunking characteristics of the interface',
  'spanning-tree': 'Spanning Tree Subsystem',
  'channel-group': 'Etherchannel/port bundling configuration',
  encapsulation: 'Set encapsulation type for an interface',
  route: 'Establish static routes',
  network: 'Enable routing on an IP network / Network number and mask',
  'router-id': 'router-id for this OSPF process',
  'passive-interface': 'Suppress routing updates on an interface',
  'default-information': 'Control distribution of default information',
  name: 'Ascii name of the VLAN',
  password: 'Set a password',
  login: 'Enable password checking',
  transport: 'Define transport protocols for line',
  'exec-timeout': 'Set the EXEC timeout',
  running: 'Current operating configuration',
  'running-config': 'Current operating configuration',
  'startup-config': 'Contents of startup configuration',
  version: 'System hardware and software status',
  brief: 'Brief summary',
  interfaces: 'Interface status and configuration',
  arp: 'ARP table',
  cdp: 'CDP information',
  lldp: 'LLDP information',
  ospf: 'OSPF information',
  neighbor: 'Neighbor list',
  nat: 'NAT configuration commands',
  dhcp: 'Configure DHCP server and relay parameters',
  'helper-address': 'Specify a destination address for UDP broadcasts',
  'access-group': 'Specify access control for packets',
  'default-router': 'Default routers',
  'dns-server': 'DNS servers',
  option: 'Raw DHCP options (150 = address of the call manager for IP phones)',
  'telephony-service': 'Configure the call manager for IP phones',
  ephone: 'Configure an IP phone',
  'ephone-dn': 'Configure a phone line (directory number)',
  'dial-peer': 'Where calls to other numbers go',
  'max-ephones': 'Maximum number of phones',
  'max-dn': 'Maximum number of phone lines',
  'source-address': 'Address on which phones are accepted',
  'mac-address': 'MAC address of the phone',
  button: 'Connect a button of the phone with a line',
  'cnf-files': 'Configuration files for the phones',
  'destination-pattern': 'Numbers of this dial peer',
  'domain-name': 'Define the default domain name',
  'excluded-address': 'Prevent DHCP from assigning certain addresses',
  pool: 'Configure DHCP address pools',
  secret: 'Assign the privileged level secret / specify the secret for the user',
  'default-gateway': 'Specify default gateway (if not routing IP)',
  routing: 'Enable IP routing',
  ssh: 'Open a secure shell client connection / Configure ssh options',
  telnet: 'Open a telnet connection',
  'mac': 'MAC configuration',
  'port-security': 'Security related command',
  'address-table': 'MAC forwarding table',
  'etherchannel': 'EtherChannel information',
  'access-lists': 'List access lists',
  'translations': 'Translation entries',
  'binding': 'DHCP address bindings',
  'standby': 'HSRP interface configuration commands',
  do: 'To run exec commands in config mode',
  'clock': 'Configure time-of-day clock',
  logging: 'Modify message logging facilities',
  ntp: 'Configure NTP',
  'snmp-server': 'Modify SNMP engine parameters',
  domain: 'IP DNS Resolver',
  'domain-lookup': 'Enable IP Domain Name System hostname translation',
  'name-server': 'Specify address of name server to use',
  host: 'Add an entry to the ip hostname table',
  inside: 'Inside address translation',
  outside: 'Outside address translation',
  source: 'Source address translation',
  static: 'Specify static local->global mapping',
  list: 'Specify access list describing local addresses',
  overload: 'Overload an address translation',
  standard: 'Standard Access List',
  extended: 'Extended Access List',
  'native': 'Set native VLAN when interface is in trunking mode',
  allowed: 'Set allowed VLAN characteristics when interface is in trunking mode',
  portfast: 'Spanning tree portfast options',
  bpduguard: "Don't accept BPDUs on this interface",
  priority: 'Set the bridge / port priority',
  root: 'Configure switch as root',
  cost: 'Change an interface\'s spanning tree port path cost',
  'secondary': 'Configure switch as secondary root',
  primary: 'Configure this switch as primary root for this spanning tree',
  history: 'Display the session command history',
  mode_: 'Spanning tree operating mode',
  snooping: 'DHCP Snooping',
  trust: 'DHCP Snooping trust config',
  inspection: 'Arp Inspection configuration',
  'trunk_': 'Interface trunk information',
  status: 'Interface line status',
  protocols: 'IP routing protocol process parameters and statistics',
  speed: 'Configure speed operation',
  duplex: 'Configure duplex operation',
  bandwidth: 'Set bandwidth informational parameter',
  'clock-rate': 'Configure serial interface clock',
  key: 'Long term key operations',
  generate: 'Generate new keys',
  rsa: 'Generate RSA keys',
  console: 'Primary terminal line',
  tunnel: 'Protocol-over-protocol tunneling',
  destination: 'Destination of tunnel packets',
  protection: 'Enable tunnel protection',
  bgp: 'Border Gateway Protocol (BGP)',
  'remote-as': 'Specify a BGP neighbor',
  'next-hop-self': 'Disable the next hop calculation for this neighbor',
  'update-source': 'Source of routing updates',
  stub: 'Specify a stub area',
  nssa: 'Specify a NSSA area',
  range: 'Summarize routes matching address/mask (border routers only)',
  'virtual-link': 'Define a virtual link and its parameters',
  redistribute: 'Redistribute information from another routing protocol',
  'route-map': 'Create route-map or enter route-map command mode',
  'prefix-list': 'Build a prefix list',
  match: 'Match values from routing table',
  set: 'Set values',
  isakmp: 'Configure ISAKMP policy',
  ipsec: 'Configure IPSEC policy',
  'transform-set': 'Define transform and settings',
  peer: 'Allowed Encryption/Decryption peer',
  vtp: 'Configure global VTP state',
  'traffic-filter': 'Access control list for packets',
  guard: 'Change an interface\'s spanning tree guard mode',
  monitor: 'SPAN information and configuration',
  vty: 'Virtual terminal',
  input: 'Define which protocols to use when connecting to the terminal server',
  local: 'Local password checking',
  maximum: 'Max secure addresses',
  violation: 'Security violation mode',
  sticky: 'Configure dynamic secure addresses as sticky',
  area: 'Set the OSPF area ID',
  permit: 'Specify packets to forward',
  deny: 'Specify packets to reject',
  remark: 'Access list entry comment',
  any: 'Any source/destination host',
  eq: 'Match only packets on a given port number',
  established: 'Match established connections',
  'ip_': 'Any Internet Protocol',
  tcp: 'Transmission Control Protocol',
  udp: 'User Datagram Protocol',
  icmp: 'Internet Control Message Protocol',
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

export function helpFor<H>(cmds: CommandSpec<H>[], line: string): string {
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
  if (restMode) return '  LINE    <cr>';
  if (partial) {
    const p = toks[toks.length - 1].text.toLowerCase();
    const words = new Set<string>();
    for (const s of states) {
      const tok = cmds[s.ci].toks[s.pos];
      if (s.pendingIf || !tok) continue;
      if (tok.t === 'kw') for (const w of tok.words) if (w.startsWith(p)) words.add(w);
      if (tok.t === 'p' && tok.type === 'if') for (const t of IFACE_TYPES) if (t.toLowerCase().startsWith(p)) words.add(t);
    }
    return words.size ? [...words].sort().join('  ') : '% Unrecognized command';
  }
  const lines = new Map<string, string>();
  let cr = false;
  for (const s of states) {
    if (complete(cmds, s)) cr = true;
    const tok = cmds[s.ci].toks[s.pos];
    if (s.pendingIf) {
      lines.set('<0-9>', `${s.pendingIf} interface number`);
      continue;
    }
    if (!tok) continue;
    if (tok.t === 'kw') {
      for (const w of tok.words) lines.set(w, KW_HELP[w] || KW_HELP[w + '_'] || '');
    } else {
      if (tok.type === 'if') {
        for (const t of IFACE_TYPES) lines.set(t, `${t} IEEE 802.3 / logical interface`);
      } else if (tok.type === 'num') lines.set(tok.min !== undefined ? `<${tok.min}-${tok.max}>` : '<number>', tok.name);
      else lines.set(PARAM_HELP[tok.type] || tok.type, tok.name);
    }
  }
  const out = [...lines.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `  ${k.padEnd(20)} ${v}`);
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
