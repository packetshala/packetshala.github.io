// Commands of the newer CCNA topics: HSRP / VRRP with tracking, AAA (RADIUS, TACACS+),
// storm control, RA guard, Power over Ethernet, speed / duplex, cable diagnostics,
// interface counters, router DHCP client, extended ping and traceroute.
import { keep } from './keep';
import type { AaaServer, Device, FhrpGroup, Iface, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx, Handler } from './ios';
import type { Session } from './session';
import { findIface, hostOf, normalizeIfName, shortIfName } from '../devices';
import { getState, trackIsDown } from '../compute';
import { connectorOf, isCopperCable, isFiberCable } from '../cables';
import { linkPhy, opticalPower, poePorts, poeSpec, portMax } from '../phy';
import { isIp, maskToPrefix } from '../ip';
import { key } from '../l2';
import { aaaOf, askServer, parseMethods, serversOf } from '../aaa';
import { dhcpRelease, dhcpRenew } from '../services';
import { logMessage } from '../console';
import { editLine } from './lines';
import { type7Decode, type7Encode } from './runconfig';

type Reg = (modes: string, pattern: string, handler: Handler, opts?: { devs?: string; approx?: boolean }) => void;

const str = (a: Args, k: string) => a[k] as string;
const bump = (c: CliCtx) => c.topo.rev++;
const ios = (c: CliCtx) => c.d.ios!;
const IFM = 'if,subif,ifrange';
const EXEC = 'user,priv';
const RT = 'router,l3switch,firewall';
const SW = 'switch,l3switch';
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const lpad = (s: string | number, n: number) => String(s).padStart(n);

export function ifaces(c: CliCtx): Iface[] {
  return c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);
}
export const plain7 = (enc: string) => {
  try {
    return /^[0-9]{2}([0-9A-F]{2})+$/i.test(enc) ? type7Decode(enc) : enc;
  } catch {
    return enc;
  }
};

/** keep an interface line that has no effect in the simulator, so "show running-config" still has it */
export function storeIfLine(c: CliCtx, line: string, on = true, prefix = line) {
  for (const i of ifaces(c)) {
    i.extra = (i.extra || []).filter((x) => !x.startsWith(prefix));
    if (on) i.extra.push(line);
    if (!i.extra.length) delete i.extra;
  }
}
export function storeLine(c: CliCtx, line: string, on = true, prefix = line) {
  ios(c).extraLines = ios(c).extraLines.filter((x) => !x.startsWith(prefix));
  if (on) ios(c).extraLines.push(line);
}

/** ask questions one after the other (extended ping, copy ...) */
export interface Question {
  k: string;
  q: string;
  def?: string;
  secret?: boolean;
  when?: (a: Record<string, string>) => boolean;
  bad?: (v: string) => string | null; // error text ends the dialogue
}
export function askAll(s: Session, qs: Question[], done: (a: Record<string, string>) => string) {
  const ans: Record<string, string> = {};
  const next = (i: number): string => {
    while (i < qs.length && qs[i].when && !qs[i].when!(ans)) i++;
    if (i >= qs.length) return done(ans);
    const q = qs[i];
    s.ask(q.q, !!q.secret, (v) => {
      const val = v.trim() || (q.def ?? '');
      const bad = q.bad?.(val);
      if (bad) return bad;
      ans[q.k] = val;
      return next(i + 1);
    });
    return '';
  };
  return next(0);
}

// ---------------------------------------------------------------------------
// HSRP / VRRP
// ---------------------------------------------------------------------------
type FhrpProto = 'standby' | 'vrrp';
function group(i: Iface, proto: FhrpProto, n: number): FhrpGroup {
  const list = (i[proto] = i[proto] || []);
  let g = list.find((x) => x.group === n);
  if (!g) list.push((g = { group: n, ip: '', priority: 100, preempt: proto === 'vrrp' }));
  return g;
}
function eachGroup(c: CliCtx, a: Args, proto: FhrpProto, f: (g: FhrpGroup, i: Iface) => void) {
  for (const i of ifaces(c)) f(group(i, proto, Number(a.g ?? 0)), i);
  bump(c);
}

export function fhrpLines(i: Iface): string[] {
  const L: string[] = [];
  if (i.standbyVersion === 2) L.push(' standby version 2');
  for (const [word, list] of [['standby', i.standby], ['vrrp', i.vrrp]] as const) {
    for (const g of list || []) {
      const p = ` ${word} ${g.group}`;
      if (g.ip) L.push(`${p} ip ${g.ip}`);
      if (g.timers) L.push(word === 'standby' ? `${p} timers ${g.timers[0]} ${g.timers[1]}` : `${p} timers advertise ${g.timers[0]}`);
      if (g.priority !== 100) L.push(`${p} priority ${g.priority}`);
      if (word === 'standby' && g.preempt) L.push(`${p} preempt`);
      if (word === 'vrrp' && !g.preempt) L.push(` no vrrp ${g.group} preempt`);
      if (g.auth) L.push(`${p} authentication ${g.auth}`);
      for (const t of g.track || []) L.push(t.obj !== undefined ? `${p} track ${t.obj} decrement ${t.dec}` : `${p} track ${t.iface} ${t.dec}`);
    }
  }
  return L;
}

function trackText(c: { topo: Topology; d: Device }, g: FhrpGroup): string[] {
  const st = getState(c.topo);
  return (g.track || []).map((t) => `    Track ${t.obj !== undefined ? `object ${t.obj}` : `interface ${t.iface}`} state ${trackIsDown(c.d, st, t) ? 'Down' : 'Up'} decrement ${t.dec}`);
}

export function showStandbyFull(topo: Topology, d: Device): string {
  const st = getState(topo);
  const L: string[] = [];
  for (const i of d.interfaces) {
    for (const g of i.standby || []) {
      const h = (st.hsrp.get(key(d.id, i.name)) || []).find((x) => x.proto === 'hsrp' && x.group === g.group);
      const v = i.standbyVersion ?? 1;
      L.push(`${i.name} - Group ${g.group}${v === 2 ? ' (version 2)' : ''}`);
      if (!h) {
        L.push(`  State is Init (${g.ip ? 'interface down' : 'virtual IP address is not set'})`, `  Virtual IP address is ${g.ip || 'unknown'}`, `  Priority ${g.priority} (default 100)`);
        continue;
      }
      L.push(`  State is ${h.state}`);
      L.push(`  Virtual IP address is ${h.vip}`);
      L.push(`  Active virtual MAC address is ${h.vmac}`, `    Local virtual MAC address is ${h.vmac} (v${v} default)`);
      L.push(`  Hello time ${g.timers?.[0] ?? 3} sec, hold time ${g.timers?.[1] ?? 10} sec`);
      if (g.auth) L.push(`  Authentication ${g.auth.startsWith('md5') ? 'MD5, key-string' : `text, string "${g.auth.replace(/^text /, '')}"`}`);
      L.push(`  Preemption ${g.preempt ? 'enabled' : 'disabled'}`);
      L.push(`  Active router is ${h.state === 'Active' ? 'local' : `${h.activeIp}, priority ${h.activePrio}`}`);
      L.push(`  Standby router is ${h.state === 'Standby' ? 'local' : h.standbyIp ? `${h.standbyIp}, priority ${h.standbyPrio}` : 'unknown'}`);
      L.push(`  Priority ${h.priority} (${g.priority === 100 ? 'default 100' : `configured ${g.priority}`})`);
      L.push(...trackText({ topo, d }, g));
      L.push(`  Group name is "hsrp-${shortIfName(i.name)}-${g.group}" (default)`);
    }
  }
  return L.join('\n');
}

const vrrpDown = (prio: number, adv: number) => 3 * adv + (256 - prio) / 256;

export function showVrrp(topo: Topology, d: Device, brief: boolean): string {
  const st = getState(topo);
  const L: string[] = brief ? ['Interface          Grp Pri Time  Own Pre State   Master addr     Group addr'] : [];
  for (const i of d.interfaces) {
    for (const g of i.vrrp || []) {
      const h = (st.hsrp.get(key(d.id, i.name)) || []).find((x) => x.proto === 'vrrp' && x.group === g.group);
      const owner = i.ip === g.ip && !!g.ip;
      const prio = h?.priority ?? (owner ? 255 : g.priority);
      const adv = g.timers?.[0] ?? 1;
      const down = vrrpDown(prio, adv);
      const state = !h ? 'Init' : h.state === 'Active' ? 'Master' : 'Backup';
      if (brief) {
        L.push(`${pad(shortIfName(i.name), 19)}${pad(g.group, 4)}${pad(prio, 4)}${pad(Math.round(down * 1000), 6)}${pad(owner ? ' Y' : '', 4)}${pad(g.preempt ? ' Y' : '', 4)}${pad(state, 8)}${pad(h?.state === 'Active' ? i.ip! : h?.activeIp ?? '0.0.0.0', 16)}${g.ip || '0.0.0.0'}`);
        continue;
      }
      L.push(`${i.name} - Group ${g.group}`, `  State is ${state}`, `  Virtual IP address is ${g.ip || 'not set'}`, `  Virtual MAC address is ${h?.vmac ?? `0000.5e00.01${g.group.toString(16).padStart(2, '0')}`}`);
      L.push(`  Advertisement interval is ${adv.toFixed(3)} sec`, `  Preemption ${g.preempt ? 'enabled' : 'disabled'}`, `  Priority is ${prio}${prio !== g.priority && !owner ? ` (configured ${g.priority})` : ''}`);
      L.push(...trackText({ topo, d }, g));
      if (h) L.push(`  Master Router is ${h.activeIp}${h.state === 'Active' ? ' (local)' : ''}, priority is ${h.activePrio}`, `  Master Advertisement interval is ${adv.toFixed(3)} sec`, `  Master Down interval is ${down.toFixed(3)} sec`);
    }
  }
  return L.join('\n');
}

export function showTrack(topo: Topology, d: Device, only?: number): string {
  const st = getState(topo);
  const L: string[] = [];
  for (const t of d.ios!.tracks || []) {
    if (only !== undefined && t.id !== only) continue;
    const down = trackIsDown(d, st, { obj: t.id });
    L.push(`Track ${t.id}`, `  Interface ${t.iface} ${t.what}`, `  ${t.what === 'ip routing' ? 'IP routing' : 'Line protocol'} is ${down ? 'Down' : 'Up'}`);
    const by: string[] = [];
    for (const i of d.interfaces) {
      for (const g of i.standby || []) if (g.track?.some((x) => x.obj === t.id)) by.push(`    HSRP ${i.name} ${g.group}`);
      for (const g of i.vrrp || []) if (g.track?.some((x) => x.obj === t.id)) by.push(`    VRRP ${i.name} ${g.group}`);
    }
    if (by.length) L.push('  Tracked by:', ...by);
  }
  return L.join('\n');
}

function registerFhrp(cmd: Reg) {
  // group 0 may be left out: "standby ip 10.0.0.1"
  for (const g of ['<num:g:0-4095> ', '']) {
    cmd(IFM, `standby ${g}ip <ip:vip>`, (c, a) => {
      for (const i of ifaces(c)) if (Number(a.g ?? 0) > 255 && i.standbyVersion !== 2) return void c.out.push('% Invalid group number: HSRP version 1 has groups 0-255, use "standby version 2" first');
      eachGroup(c, a, 'standby', (x) => void (x.ip = str(a, 'vip')));
    }, { devs: RT });
    cmd(IFM, `standby ${g}priority <num:p:0-255>`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.priority = Number(a.p))), { devs: RT });
    cmd(IFM, `no standby ${g}priority`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.priority = 100)), { devs: RT });
    cmd(IFM, `standby ${g}preempt`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.preempt = true)), { devs: RT });
    cmd(IFM, `standby ${g}preempt delay minimum <num:s:0-3600>`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.preempt = true)), { devs: RT, approx: true });
    cmd(IFM, `no standby ${g}preempt`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.preempt = false)), { devs: RT });
    cmd(IFM, `standby ${g}timers <num:h:1-254> <num:d:2-255>`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.timers = [Number(a.h), Number(a.d)])), { devs: RT });
    cmd(IFM, `standby ${g}authentication <word:s>`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.auth = `text ${str(a, 's')}`)), { devs: RT });
    cmd(IFM, `standby ${g}authentication text <word:s>`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.auth = `text ${str(a, 's')}`)), { devs: RT });
    cmd(IFM, `standby ${g}authentication md5 key-string <word:s>`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.auth = `md5 key-string ${str(a, 's')}`)), { devs: RT });
    cmd(IFM, `no standby ${g}authentication`, (c, a) => eachGroup(c, a, 'standby', (x) => void delete x.auth), { devs: RT });
    cmd(IFM, `standby ${g}track <if:if> [<num:n:1-255>]`, (c, a) => {
      const n = findIface(c.d, str(a, 'if'));
      if (!n) return void c.out.push('% Invalid interface');
      eachGroup(c, a, 'standby', (x) => void (x.track = [...(x.track || []).filter((t) => t.iface !== n.name), { iface: n.name, dec: Number(a.n ?? 10) }]));
    }, { devs: RT });
    cmd(IFM, `standby ${g}track <num:o:1-1000> [decrement] [<num:n:1-255>]`, (c, a) => {
      if (!ios(c).tracks?.some((t) => t.id === Number(a.o))) c.out.push(`! PacketShala: create the object with "track ${a.o} interface <name> line-protocol" too`);
      eachGroup(c, a, 'standby', (x) => void (x.track = [...(x.track || []).filter((t) => t.obj !== Number(a.o)), { obj: Number(a.o), dec: Number(a.n ?? 10) }]));
    }, { devs: RT });
    cmd(IFM, `no standby ${g}track <word:w>`, (c, a) => eachGroup(c, a, 'standby', (x) => void (x.track = (x.track || []).filter((t) => String(t.obj) !== str(a, 'w') && t.iface !== normalizeIfName(str(a, 'w'))))), { devs: RT });
  }
  cmd(IFM, 'standby version {1|2}:v', (c, a) => {
    for (const i of ifaces(c)) {
      if (str(a, 'v') === '1' && i.standby?.some((g) => g.group > 255)) return void c.out.push('% Cannot change to version 1: a group number above 255 exists');
      i.standbyVersion = Number(str(a, 'v')) as 1 | 2;
    }
    bump(c);
  }, { devs: RT });
  cmd(IFM, 'no standby version', (c) => {
    for (const i of ifaces(c)) delete i.standbyVersion;
    bump(c);
  }, { devs: RT });
  cmd(IFM, 'no standby <num:g:0-4095>', (c, a) => {
    for (const i of ifaces(c)) i.standby = (i.standby || []).filter((x) => x.group !== Number(a.g));
    bump(c);
  }, { devs: RT });
  cmd(EXEC, 'show standby brief', (c) => c.out.push(showStandbyBrief(c.topo, c.d)), { devs: RT });
  cmd(EXEC, 'show standby', (c) => c.out.push(showStandbyFull(c.topo, c.d)), { devs: RT });

  const v = 'vrrp <num:g:1-255>';
  cmd(IFM, `${v} ip <ip:vip>`, (c, a) => eachGroup(c, a, 'vrrp', (x) => void (x.ip = str(a, 'vip'))), { devs: RT });
  cmd(IFM, `${v} priority <num:p:1-254>`, (c, a) => eachGroup(c, a, 'vrrp', (x) => void (x.priority = Number(a.p))), { devs: RT });
  cmd(IFM, `no ${v} priority`, (c, a) => eachGroup(c, a, 'vrrp', (x) => void (x.priority = 100)), { devs: RT });
  cmd(IFM, `${v} preempt`, (c, a) => eachGroup(c, a, 'vrrp', (x) => void (x.preempt = true)), { devs: RT });
  cmd(IFM, `no ${v} preempt`, (c, a) => eachGroup(c, a, 'vrrp', (x) => void (x.preempt = false)), { devs: RT });
  cmd(IFM, `${v} timers advertise <num:n:1-255>`, (c, a) => eachGroup(c, a, 'vrrp', (x) => void (x.timers = [Number(a.n), 0])), { devs: RT });
  cmd(IFM, `${v} authentication <rest:s>`, (c, a) => eachGroup(c, a, 'vrrp', (x) => void (x.auth = str(a, 's'))), { devs: RT });
  cmd(IFM, `${v} track <num:o:1-1000> [decrement] [<num:n:1-255>]`, (c, a) => {
    if (!ios(c).tracks?.some((t) => t.id === Number(a.o))) c.out.push(`! PacketShala: create the object with "track ${a.o} interface <name> line-protocol" too`);
    eachGroup(c, a, 'vrrp', (x) => void (x.track = [...(x.track || []).filter((t) => t.obj !== Number(a.o)), { obj: Number(a.o), dec: Number(a.n ?? 10) }]));
  }, { devs: RT });
  cmd(IFM, `no ${v} track <num:o:1-1000>`, (c, a) => eachGroup(c, a, 'vrrp', (x) => void (x.track = (x.track || []).filter((t) => t.obj !== Number(a.o)))), { devs: RT });
  cmd(IFM, `no ${v}`, (c, a) => {
    for (const i of ifaces(c)) i.vrrp = (i.vrrp || []).filter((x) => x.group !== Number(a.g));
    bump(c);
  }, { devs: RT });
  cmd(EXEC, 'show vrrp', (c) => c.out.push(showVrrp(c.topo, c.d, false)), { devs: RT });
  cmd(EXEC, 'show vrrp brief', (c) => c.out.push(showVrrp(c.topo, c.d, true)), { devs: RT });

  cmd('config', 'track <num:n:1-1000> interface <if:if> {line-protocol|ip}:w [routing]', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    ios(c).tracks = [...(ios(c).tracks || []).filter((t) => t.id !== Number(a.n)), { id: Number(a.n), iface: i.name, what: str(a, 'w') === 'ip' ? 'ip routing' as const : 'line-protocol' as const }].sort((x, y) => x.id - y.id);
    bump(c);
  }, { devs: RT });
  cmd('config', 'no track <num:n:1-1000>', (c, a) => {
    ios(c).tracks = (ios(c).tracks || []).filter((t) => t.id !== Number(a.n));
    bump(c);
  }, { devs: RT });
  cmd(EXEC, 'show track [<num:n:1-1000>]', (c, a) => c.out.push(showTrack(c.topo, c.d, a.n === undefined ? undefined : Number(a.n))), { devs: RT });
}

export function showStandbyBrief(topo: Topology, d: Device): string {
  const st = getState(topo);
  const L = ['                     P indicates configured to preempt.', '                     |', `${pad('Interface', 12)}${pad('Grp', 5)}${pad('Pri', 4)}${pad('P', 2)}${pad('State', 8)}${pad('Active', 16)}${pad('Standby', 16)}Virtual IP`];
  for (const i of d.interfaces) {
    for (const g of i.standby || []) {
      const h = (st.hsrp.get(key(d.id, i.name)) || []).find((x) => x.proto === 'hsrp' && x.group === g.group);
      const active = !h ? 'unknown' : h.state === 'Active' ? 'local' : h.activeIp ?? 'unknown';
      const standby = !h ? 'unknown' : h.state === 'Standby' ? 'local' : h.standbyIp ?? 'unknown';
      L.push(`${pad(shortIfName(i.name), 12)}${pad(g.group, 5)}${pad(h?.priority ?? g.priority, 4)}${pad(g.preempt ? 'P' : '', 2)}${pad(h?.state ?? 'Init', 8)}${pad(active, 16)}${pad(standby, 16)}${g.ip || 'unknown'}`);
    }
  }
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// AAA
// ---------------------------------------------------------------------------
const srvLabel = (k: AaaServer['kind']) => (k === 'radius' ? 'RADIUS' : 'TACACS+');

export function aaaLines(d: Device): { top: string[]; servers: string[] } {
  const o = d.ios!;
  const a = o.aaa;
  const top: string[] = [];
  const servers: string[] = [];
  if (o.aaaNewModel) top.push('aaa new-model');
  if (!a) return { top, servers };
  const pw = (x: string) => (o.servicePwdEnc ? `7 ${type7Encode(x)}` : x);
  if (o.aaaNewModel) {
    for (const g of a.groups) {
      top.push(`aaa group server ${g.kind} ${g.name}`);
      for (const s of g.servers) top.push(a.servers.find((x) => x.name === s && x.kind === g.kind)?.old ? ` server ${s}` : ` server name ${s}`);
      top.push('!');
    }
    for (const [n, m] of Object.entries(a.login)) top.push(`aaa authentication login ${n} ${m.join(' ')}`);
    if (a.enable) top.push(`aaa authentication enable default ${a.enable.join(' ')}`);
    if (a.exec) top.push(`aaa authorization exec default ${a.exec.join(' ')}`);
    if (a.acct) top.push(`aaa accounting exec default start-stop ${a.acct.join(' ')}`);
    for (const [n, m] of Object.entries(a.ppp ?? {})) top.push(`aaa authentication ppp ${n} ${m.join(' ')}`);
    if (a.maxFail) top.push(`aaa local authentication attempts max-fail ${a.maxFail}`);
  }
  if (a.radiusSource) servers.push(`ip radius source-interface ${a.radiusSource}`);
  if (a.tacacsSource) servers.push(`ip tacacs source-interface ${a.tacacsSource}`);
  for (const s of a.servers) {
    const r = s.kind === 'radius';
    if (s.old) {
      servers.push(r ? `radius-server host ${s.ip} auth-port ${s.port ?? 1645} acct-port ${s.acctPort ?? 1646}${s.key ? ` key ${pw(s.key)}` : ''}` : `tacacs-server host ${s.ip}${s.key ? ` key ${pw(s.key)}` : ''}`);
      continue;
    }
    servers.push(`${r ? 'radius' : 'tacacs'} server ${s.name}`);
    if (s.ip) servers.push(r ? ` address ipv4 ${s.ip} auth-port ${s.port ?? 1645} acct-port ${s.acctPort ?? 1646}` : ` address ipv4 ${s.ip}`);
    if (s.key) servers.push(` key ${pw(s.key)}`);
    if (!r && s.port) servers.push(` port ${s.port}`);
    for (const x of s.extra ?? []) servers.push(` ${x}`);
    servers.push('!');
  }
  if (a.radiusKey) servers.push(`radius-server key ${pw(a.radiusKey)}`);
  if (a.tacacsKey) servers.push(`tacacs-server key ${pw(a.tacacsKey)}`);
  return { top, servers };
}

function registerAaa(cmd: Reg) {
  const on = (c: CliCtx) => {
    if (ios(c).aaaNewModel) return true;
    c.out.push("% Invalid input detected: AAA is off, enter \"aaa new-model\" first");
    return false;
  };
  cmd('config', 'aaa new-model', (c) => {
    ios(c).aaaNewModel = true;
    aaaOf(c.d);
    if (!ios(c).users.length) c.out.push('! PacketShala tip: create a local user now ("username admin secret ..."), so that you are not locked out when no AAA server answers.');
  });
  cmd('config', 'no aaa new-model', (c) => {
    ios(c).aaaNewModel = false;
    editLine(ios(c), 'con', [0, 0], (l) => void delete l.aaaList);
    editLine(ios(c), 'vty', [0, 15], (l) => void delete l.aaaList);
  });
  const methods = (c: CliCtx, a: Args): string[] | null => {
    const m = parseMethods(str(a, 'm'));
    if (!m) c.out.push('% Invalid method list. Use up to 4 of: group radius | group tacacs+ | group NAME | local | enable | line | none');
    return m ?? null;
  };
  for (const l of ['default', '<word:l>']) {
    cmd('config', `aaa authentication login ${l} <rest:m>`, (c, a) => {
      const m = on(c) && methods(c, a);
      if (m) aaaOf(c.d).login[l === 'default' ? 'default' : str(a, 'l')] = m;
    });
    cmd('config', `no aaa authentication login ${l}`, (c, a) => void delete aaaOf(c.d).login[l === 'default' ? 'default' : str(a, 'l')]);
    cmd('config', `no aaa authentication login ${l} <rest:m>`, (c, a) => void delete aaaOf(c.d).login[l === 'default' ? 'default' : str(a, 'l')]);
  }
  cmd('config', 'aaa authentication enable default <rest:m>', (c, a) => {
    const m = on(c) && methods(c, a);
    if (m) aaaOf(c.d).enable = m;
  });
  cmd('config', 'no aaa authentication enable default [<rest:m>]', (c) => void delete aaaOf(c.d).enable);
  cmd('config', 'aaa authorization exec default <rest:m>', (c, a) => {
    const m = on(c) && methods(c, a);
    if (m) aaaOf(c.d).exec = m;
  });
  cmd('config', 'no aaa authorization exec default [<rest:m>]', (c) => void delete aaaOf(c.d).exec);
  cmd('config', 'aaa authorization {network|console|commands|config-commands} [<rest:m>]', (c) => void on(c), { approx: true });
  cmd('config', 'aaa accounting exec default start-stop <rest:m>', (c, a) => {
    const m = on(c) && methods(c, a);
    if (m) aaaOf(c.d).acct = m;
  });
  cmd('config', 'no aaa accounting exec default [<rest:m>]', (c) => void delete aaaOf(c.d).acct);
  cmd('config', 'aaa accounting {network|commands|connection|system} <rest:m>', (c) => void on(c), { approx: true });

  // servers: new form
  const server = (c: CliCtx, kind: AaaServer['kind'], name: string, create = true): AaaServer | undefined => {
    const a = aaaOf(c.d);
    let s = a.servers.find((x) => x.kind === kind && x.name === name);
    if (!s && create) a.servers.push((s = { name, kind }));
    return s;
  };
  const cur = (c: CliCtx) => server(c, c.s.mode === 'radius' ? 'radius' : 'tacacs+', c.s.sub)!;
  for (const [word, kind, mode] of [['radius', 'radius', 'radius'], ['tacacs', 'tacacs+', 'tacacs']] as const) {
    cmd('config', `${word} server <word:n>`, (c, a) => {
      server(c, kind, str(a, 'n'));
      c.s.sub = str(a, 'n');
      c.s.setMode(mode);
    });
    cmd('config', `no ${word} server <word:n>`, (c, a) => void (aaaOf(c.d).servers = aaaOf(c.d).servers.filter((x) => !(x.kind === kind && x.name === str(a, 'n')))));
    cmd('config', `${word}-server key <word:k>`, (c, a) => void (aaaOf(c.d)[kind === 'radius' ? 'radiusKey' : 'tacacsKey'] = str(a, 'k')));
    cmd('config', `${word}-server key 7 <word:k>`, (c, a) => void (aaaOf(c.d)[kind === 'radius' ? 'radiusKey' : 'tacacsKey'] = plain7(str(a, 'k'))));
    cmd('config', `no ${word}-server key`, (c) => void delete aaaOf(c.d)[kind === 'radius' ? 'radiusKey' : 'tacacsKey']);
    cmd('config', `ip ${word} source-interface <if:if>`, (c, a) => {
      const i = findIface(c.d, str(a, 'if'));
      if (!i) return void c.out.push('% Invalid interface');
      aaaOf(c.d)[kind === 'radius' ? 'radiusSource' : 'tacacsSource'] = i.name;
    });
    cmd('config', `no ip ${word} source-interface`, (c) => void delete aaaOf(c.d)[kind === 'radius' ? 'radiusSource' : 'tacacsSource']);
    cmd(mode, 'key <word:k>', (c, a) => void (cur(c).key = str(a, 'k')));
    cmd(mode, 'key 0 <word:k>', (c, a) => void (cur(c).key = str(a, 'k')));
    cmd(mode, 'key 7 <word:k>', (c, a) => void (cur(c).key = plain7(str(a, 'k'))));
    cmd(mode, 'no key', (c) => void delete cur(c).key);
    cmd(mode, 'timeout <num:n:1-1000>', (c, a) => keep(cur(c), 'timeout ', `timeout ${a.n}`), { approx: true });
    cmd(mode, 'no timeout [<num:n:1-1000>]', (c) => keep(cur(c), 'timeout '));
    cmd('config', `${word}-server host <ip:ip>`, (c, a) => old(c, kind, str(a, 'ip'), {}));
    cmd('config', `${word}-server host <ip:ip> key <word:k>`, (c, a) => old(c, kind, str(a, 'ip'), { key: str(a, 'k') }));
    cmd('config', `${word}-server host <ip:ip> key 7 <word:k>`, (c, a) => old(c, kind, str(a, 'ip'), { key: plain7(str(a, 'k')) }));
    cmd('config', `no ${word}-server host <ip:ip>`, (c, a) => void (aaaOf(c.d).servers = aaaOf(c.d).servers.filter((x) => !(x.kind === kind && x.old && x.ip === str(a, 'ip')))));
  }
  const old = (c: CliCtx, kind: AaaServer['kind'], ip: string, x: Partial<AaaServer>) => void Object.assign(server(c, kind, ip)!, { ip, old: true }, x);
  cmd('config', 'radius-server host <ip:ip> auth-port <num:p:0-65535> key <word:k>', (c, a) => old(c, 'radius', str(a, 'ip'), { port: Number(a.p), key: str(a, 'k') }));
  cmd('config', 'radius-server host <ip:ip> auth-port <num:p:0-65535> acct-port <num:q:0-65535>', (c, a) => old(c, 'radius', str(a, 'ip'), { port: Number(a.p), acctPort: Number(a.q) }));
  cmd('config', 'radius-server host <ip:ip> auth-port <num:p:0-65535> acct-port <num:q:0-65535> key <word:k>', (c, a) => old(c, 'radius', str(a, 'ip'), { port: Number(a.p), acctPort: Number(a.q), key: str(a, 'k') }));
  cmd('radius', 'address ipv4 <ip:ip>', (c, a) => void Object.assign(cur(c), { ip: str(a, 'ip') }));
  cmd('radius', 'address ipv4 <ip:ip> auth-port <num:p:0-65535> acct-port <num:q:0-65535>', (c, a) => void Object.assign(cur(c), { ip: str(a, 'ip'), port: Number(a.p), acctPort: Number(a.q) }));
  cmd('radius', 'retransmit <num:n:0-100>', (c, a) => keep(cur(c), 'retransmit ', `retransmit ${a.n}`), { approx: true });
  cmd('radius', 'no retransmit [<num:n:0-100>]', (c) => keep(cur(c), 'retransmit '));
  cmd('tacacs', 'address ipv4 <ip:ip>', (c, a) => void Object.assign(cur(c), { ip: str(a, 'ip') }));
  cmd('tacacs', 'port <num:p:1-65535>', (c, a) => void (cur(c).port = Number(a.p)));
  cmd('tacacs', 'single-connection', (c) => keep(cur(c), 'single-connection', 'single-connection'), { approx: true });
  cmd('tacacs', 'no single-connection', (c) => keep(cur(c), 'single-connection'));

  // server groups
  const grp = (c: CliCtx) => aaaOf(c.d).groups.find((g) => g.name === c.s.sub)!;
  cmd('config', 'aaa group server {radius|tacacs+}:k <word:n>', (c, a) => {
    if (!on(c)) return;
    const l = aaaOf(c.d).groups;
    if (!l.some((g) => g.name === str(a, 'n'))) l.push({ name: str(a, 'n'), kind: str(a, 'k') as 'radius', servers: [] });
    c.s.sub = str(a, 'n');
    c.s.setMode('aaagroup');
  });
  cmd('config', 'no aaa group server {radius|tacacs+}:k <word:n>', (c, a) => void (aaaOf(c.d).groups = aaaOf(c.d).groups.filter((g) => g.name !== str(a, 'n'))));
  const add = (c: CliCtx, n: string) => {
    const g = grp(c);
    if (!g.servers.includes(n)) g.servers.push(n);
    if (!aaaOf(c.d).servers.some((s) => s.kind === g.kind && s.name === n)) c.out.push(`! PacketShala: there is no "${g.kind === 'radius' ? 'radius' : 'tacacs'} server ${n}" yet - create it too`);
  };
  cmd('aaagroup', 'server name <word:n>', (c, a) => add(c, str(a, 'n')));
  cmd('aaagroup', 'server <ip:ip>', (c, a) => add(c, str(a, 'ip')));
  cmd('aaagroup', 'no server name <word:n>', (c, a) => void (grp(c).servers = grp(c).servers.filter((x) => x !== str(a, 'n'))));

  // lines
  cmd('line', 'login authentication <word:l>', (c, a) => {
    if (!on(c)) return;
    const n = str(a, 'l');
    editLine(ios(c), c.s.lineKind, c.s.lineRange, (l) => {
      if (n === 'default') delete l.aaaList;
      else l.aaaList = n;
    });
    if (n !== 'default' && !aaaOf(c.d).login[n]) c.out.push(`AAA: Warning, authentication list "${n}" is not defined for LOGIN.`);
  });
  cmd('line', 'no login authentication [<word:l>]', (c) => editLine(ios(c), c.s.lineKind, c.s.lineRange, (l) => void delete l.aaaList));

  cmd('priv', 'show aaa servers', (c) => {
    const a = ios(c).aaa;
    if (!a?.servers.length) return;
    a.servers.forEach((s, k) => {
      const n = c.d.runtime.aaa?.[s.name] ?? { req: 0, ok: 0, no: 0, to: 0 };
      c.out.push(`${srvLabel(s.kind)}: id ${k + 1}, priority ${k + 1}, host ${s.ip ?? 'not set'}, ${s.kind === 'radius' ? `auth-port ${s.port ?? 1645}, acct-port ${s.acctPort ?? 1646}` : `port ${s.port ?? 49}`}`);
      c.out.push(`     Authen: request ${n.req}, timeouts ${n.to}, failover 0`, `             Response: accept ${n.ok}, reject ${n.no}`);
    });
  });
  cmd('priv', 'show aaa method-lists authentication', (c) => {
    const a = ios(c).aaa;
    c.out.push('authen queue=AAA_ML_AUTHEN_LOGIN');
    for (const [n, m] of Object.entries(a?.login || {})) c.out.push(`  name=${n} valid=TRUE :state=ALIVE : ${m.map((x) => x.toUpperCase().replace('GROUP ', 'SERVER_GROUP ')).join(' ')}`);
    if (a?.enable) c.out.push('authen queue=AAA_ML_AUTHEN_ENABLE', `  name=default valid=TRUE :state=ALIVE : ${a.enable.join(' ').toUpperCase()}`);
  });
  cmd('priv', 'test aaa group <word:g> <word:u> <word:p> {legacy|new-code}:t', (c, a) => {
    if (!on(c)) return;
    const g = str(a, 'g');
    const list = serversOf(c.d, `group ${/^tacacs\+?$/i.test(g) ? 'tacacs+' : g}`);
    c.out.push(`Attempting authentication test to server-group ${g} using ${list[0]?.kind ?? 'radius'}`);
    const why: string[] = [];
    for (const s of list) {
      const r = askServer(c.topo, c.d, s, str(a, 'u'), str(a, 'p'));
      if (r.answer === 'accept') return void c.out.push(str(a, 't') === 'legacy' ? 'User was successfully authenticated.' : `User successfully authenticated\n\nUSER ATTRIBUTES\n\nusername             0   "${str(a, 'u')}"`);
      if (r.answer === 'reject') return void c.out.push(str(a, 't') === 'legacy' ? 'User authentication request was rejected by server.' : 'User rejected', `! PacketShala hint: ${r.why}`);
      why.push(r.why!);
    }
    c.out.push('No authoritative response from any server.', `! PacketShala hint: ${why[0] ?? `the group "${g}" has no server`}`);
  });
}

// ---------------------------------------------------------------------------
// layer 2 security and PoE
// ---------------------------------------------------------------------------
export function l2ExtraLines(i: Iface): string[] {
  const L: string[] = [];
  const s = i.stormControl;
  if (s) {
    for (const k of ['broadcast', 'multicast', 'unicast'] as const) if (s[k]) L.push(` storm-control ${k} level ${s[k]}`);
    if (s.shutdown) L.push(' storm-control action shutdown');
    if (s.trap) L.push(' storm-control action trap');
  }
  if (i.raGuard) L.push(i.raGuard === 'default' ? ' ipv6 nd raguard' : ` ipv6 nd raguard attach-policy ${i.raGuard}`);
  if (i.powerInline && i.powerInline !== 'auto') L.push(` power inline ${i.powerInline}`);
  if (i.ipMtu) L.push(` ip mtu ${i.ipMtu}`);
  return L;
}

const isSwPort = (i: Iface) => i.kind === 'eth' || i.kind === 'portchannel';

function registerL2(cmd: Reg) {
  const storm = (c: CliCtx, f: (s: NonNullable<Iface['stormControl']>) => void) => {
    for (const i of ifaces(c)) {
      if (!isSwPort(i)) return void c.out.push('% Command rejected: storm control works on physical ports and port-channels');
      f((i.stormControl = i.stormControl || {}));
      if (!Object.values(i.stormControl).some(Boolean)) delete i.stormControl;
    }
  };
  const T = '{broadcast|multicast|unicast}:t';
  const lvl = (v: string) => (/^\d+(\.\d+)?$/.test(v) && Number(v) <= 100 ? Number(v).toFixed(2) : null);
  cmd(IFM, `storm-control ${T} level <word:a> [<word:b>]`, (c, a) => {
    const [hi, lo] = [lvl(str(a, 'a')), a.b === undefined ? undefined : lvl(str(a, 'b'))];
    if (hi === null || lo === null) return void c.out.push('% Invalid level: use a percentage from 0.00 to 100.00');
    if (lo !== undefined && Number(lo) > Number(hi)) return void c.out.push('% Invalid level: the falling level must not be above the rising level');
    storm(c, (s) => void (s[str(a, 't') as 'broadcast'] = lo === undefined ? hi : `${hi} ${lo}`));
  }, { devs: SW });
  cmd(IFM, `storm-control ${T} level {pps|bps}:u <word:a> [<word:b>]`, (c, a) => storm(c, (s) => void (s[str(a, 't') as 'broadcast'] = `${str(a, 'u')} ${str(a, 'a')}${a.b === undefined ? '' : ` ${str(a, 'b')}`}`)), { devs: SW });
  cmd(IFM, 'storm-control action {shutdown|trap}:t', (c, a) => storm(c, (s) => void (s[str(a, 't') as 'trap'] = true)), { devs: SW });
  cmd(IFM, 'no storm-control action {shutdown|trap}:t', (c, a) => storm(c, (s) => void delete s[str(a, 't') as 'trap']), { devs: SW });
  cmd(IFM, `no storm-control ${T} [level]`, (c, a) => storm(c, (s) => void delete s[str(a, 't') as 'broadcast']), { devs: SW });
  const show = (c: CliCtx, t: 'broadcast' | 'multicast' | 'unicast', only?: string) => {
    const st = getState(c.topo);
    c.out.push('Interface  Filter State   Upper        Lower        Current', '---------  -------------  -----------  -----------  ----------');
    for (const i of c.d.interfaces) {
      const v = i.stormControl?.[t];
      if (!v || (only && i.name !== only)) continue;
      const up = st.up.get(key(c.d.id, i.name))?.line;
      const w = v.split(' ');
      const unit = /^[pb]ps$/.test(w[0]) ? w.shift()! : '%';
      const f = (x: string) => (unit === '%' ? `${x}%` : `${x} ${unit}`);
      c.out.push(`${pad(shortIfName(i.name), 11)}${pad(up ? 'Forwarding' : 'Link Down', 15)}${pad(lpad(f(w[0]), 11), 13)}${pad(lpad(f(w[1] ?? w[0]), 11), 13)}${lpad(unit === '%' ? '0.00%' : `0 ${unit}`, 10)}`);
    }
    c.out.push('! PacketShala: the limits are stored; the simulator has no broadcast storm to stop.');
  };
  cmd(EXEC, 'show storm-control', (c) => show(c, 'broadcast'), { devs: SW });
  cmd(EXEC, `show storm-control ${T}`, (c, a) => show(c, str(a, 't') as 'broadcast'), { devs: SW });
  cmd(EXEC, `show storm-control <if:if> [${T}]`, (c, a) => show(c, (a.t as 'broadcast') ?? 'broadcast', findIface(c.d, str(a, 'if'))?.name), { devs: SW });

  // IPv6 RA guard
  cmd(IFM, 'ipv6 nd raguard', (c) => {
    for (const i of ifaces(c)) i.raGuard = 'default';
    bump(c);
  }, { devs: SW });
  cmd(IFM, 'ipv6 nd raguard attach-policy [<word:p>]', (c, a) => {
    if (a.p && !ios(c).raGuardPolicies?.[str(a, 'p')]) c.out.push(`! PacketShala: policy "${str(a, 'p')}" does not exist yet, create it with "ipv6 nd raguard policy ${str(a, 'p')}"`);
    for (const i of ifaces(c)) i.raGuard = (a.p as string) ?? 'default';
    bump(c);
  }, { devs: SW });
  cmd(IFM, 'no ipv6 nd raguard [attach-policy] [<word:p>]', (c) => {
    for (const i of ifaces(c)) delete i.raGuard;
    bump(c);
  }, { devs: SW });
  const pol = (c: CliCtx) => ios(c).raGuardPolicies![c.s.sub];
  cmd('config', 'ipv6 nd raguard policy <word:p>', (c, a) => {
    const all = (ios(c).raGuardPolicies = ios(c).raGuardPolicies || {});
    all[str(a, 'p')] = all[str(a, 'p')] || { role: 'host' };
    c.s.sub = str(a, 'p');
    c.s.setMode('raguard');
    bump(c);
  }, { devs: SW });
  cmd('config', 'no ipv6 nd raguard policy <word:p>', (c, a) => {
    delete ios(c).raGuardPolicies?.[str(a, 'p')];
    bump(c);
  }, { devs: SW });
  cmd('raguard', 'device-role {host|router|switch|monitor}:r', (c, a) => {
    pol(c).role = str(a, 'r') as 'host';
    bump(c);
  });
  cmd('raguard', 'no device-role [<word:r>]', (c) => {
    pol(c).role = 'host';
    bump(c);
  });
  cmd('raguard', '[no] trusted-port', (c, a) => {
    pol(c).trusted = !a.kw?.has('no') || undefined;
    bump(c);
  });
  cmd(EXEC, 'show ipv6 nd raguard policy [<word:p>]', (c, a) => {
    for (const [n, p] of Object.entries(ios(c).raGuardPolicies || {})) {
      if (a.p && a.p !== n) continue;
      c.out.push(`Policy ${n} configuration:`, `  device-role ${p.role}`, ...(p.trusted ? ['  trusted-port'] : []), `Policy ${n} is applied on the following targets:`, 'Target               Type  Policy               Feature        Target range');
      for (const i of c.d.interfaces) if (i.raGuard === n) c.out.push(`${pad(shortIfName(i.name), 21)}PORT  ${pad(n, 21)}RA guard       vlan all`);
    }
    const d = c.d.interfaces.filter((i) => i.raGuard === 'default');
    if (d.length && !a.p) c.out.push('Policy default configuration:', '  device-role host', `  on: ${d.map((i) => shortIfName(i.name)).join(', ')}`);
  }, { devs: SW });

  // Power over Ethernet
  const noPoe = (c: CliCtx) => {
    if (poeSpec(c.d)) return false;
    c.out.push(`% Invalid input detected: ${c.d.model} has no Power over Ethernet. PacketShala: choose a PoE model in the Physical tab (2960-24PC-L, C9200L-24P, 3650-24PS ...).`);
    return true;
  };
  const poeMsgs = (c: CliCtx, before: Map<string, string>) => {
    for (const p of poePorts(c.topo, c.d)) {
      const b = before.get(p.iface);
      if (b === p.oper) continue;
      const m = p.oper === 'on' ? [`%ILPOWER-7-DETECT: Interface ${shortIfName(p.iface)}: Power Device detected: IEEE PD`, `%ILPOWER-5-POWER_GRANTED: Interface ${shortIfName(p.iface)}: Power granted`] : p.oper === 'power-deny' ? [`%ILPOWER-5-ILPOWER_POWER_DENY: Interface ${shortIfName(p.iface)}: inline power denied. Reason: insufficient power`] : b === 'on' ? [`%ILPOWER-5-IEEE_DISCONNECT: Interface ${shortIfName(p.iface)}: PD removed`] : [];
      if (!c.s.quiet) for (const x of m) logMessage(c.topo, c.d, x);
    }
  };
  const setPoe = (c: CliCtx, v: 'auto' | 'never' | 'static') => {
    if (noPoe(c)) return;
    const before = new Map(poePorts(c.topo, c.d).map((p) => [p.iface, p.oper as string]));
    for (const i of ifaces(c)) {
      if (v === 'auto') delete i.powerInline;
      else i.powerInline = v;
    }
    bump(c);
    poeMsgs(c, before);
  };
  cmd(IFM, 'power inline {auto|never|static}:v', (c, a) => setPoe(c, str(a, 'v') as 'auto'), { devs: SW });
  cmd(IFM, 'power inline {auto|static}:v max <num:n:4000-60000>', (c, a) => setPoe(c, str(a, 'v') as 'auto'), { devs: SW, approx: true });
  cmd(IFM, 'no power inline', (c) => setPoe(c, 'auto'), { devs: SW });
  cmd(EXEC, 'show power inline [<if:if>]', (c, a) => {
    if (noPoe(c)) return;
    const list = poePorts(c.topo, c.d);
    const spec = poeSpec(c.d)!;
    const used = list.reduce((n, p) => n + p.watts, 0);
    const only = a.if ? findIface(c.d, str(a, 'if'))?.name : undefined;
    if (!only) c.out.push('Module   Available     Used     Remaining', '          (Watts)     (Watts)    (Watts)', '------   ---------   --------   ---------', `1        ${lpad(spec.watts.toFixed(1), 9)}   ${lpad(used.toFixed(1), 8)}   ${lpad((spec.watts - used).toFixed(1), 9)}`);
    c.out.push('Interface Admin  Oper       Power   Device              Class Max', '                            (Watts)', '--------- ------ ---------- ------- ------------------- ----- ----');
    for (const p of list) if (!only || p.iface === only) c.out.push(`${pad(shortIfName(p.iface), 10)}${pad(p.admin === 'never' ? 'off' : p.admin, 7)}${pad(p.oper, 11)}${pad(p.watts ? p.watts.toFixed(1) : '0.0', 8)}${pad(p.name, 20)}${pad(p.cls, 6)}${spec.perPort.toFixed(1)}`);
  }, { devs: SW });
}

// ---------------------------------------------------------------------------
// physical layer: speed, duplex, counters, cable tests
// ---------------------------------------------------------------------------
/** the CDP message a switch prints when both ends of a link use a different duplex */
export function duplexWarning(topo: Topology, d: Device, i: Iface): string | undefined {
  const st = getState(topo);
  if (st.phy.get(key(d.id, i.name))?.issue !== 'duplex') return undefined;
  const l = topo.links.find((x) => (x.a.device === d.id && x.a.iface === i.name) || (x.b.device === d.id && x.b.iface === i.name));
  const e = l && (l.a.device === d.id ? l.b : l.a);
  const pd = e && topo.devices[e.device];
  const pi = pd && findIface(pd, e.iface);
  if (!pd?.ios || !pi || !d.ios?.cdpRun || !pd.ios.cdpRun || i.cdp === false || pi.cdp === false) return undefined;
  const half = (x: string) => (x === 'half' ? 'half duplex' : 'not half duplex');
  return `%CDP-4-DUPLEX_MISMATCH: duplex mismatch discovered on ${i.name} (${half(st.phy.get(key(d.id, i.name))!.duplex)}), with ${pd.name} ${pi.name} (${half(st.phy.get(key(pd.id, pi.name))!.duplex)}).`;
}

function registerPhy(cmd: Reg) {
  const setPhy = (c: CliCtx, f: (i: Iface) => string | void) => {
    const st = getState(c.topo);
    const todo = ifaces(c).map((i) => ({ i, s: st.up.get(key(c.d.id, i.name)) }));
    for (const { i } of todo) {
      if (i.kind !== 'eth') return void c.out.push('% Invalid input detected: speed and duplex are for Ethernet ports');
      const e = f(i);
      if (e) return void c.out.push(e);
    }
    bump(c);
    for (const { i, s } of todo) {
      const now = getState(c.topo).up.get(key(c.d.id, i.name));
      if (now?.why && !now.line && s?.line) c.out.push(`! PacketShala hint: ${now.why}`);
      const w = duplexWarning(c.topo, c.d, i);
      if (w && !c.s.quiet) logMessage(c.topo, c.d, w);
    }
  };
  cmd(IFM, 'speed {10|100|1000|auto}:s', (c, a) => setPhy(c, (i) => {
    const v = str(a, 's');
    if (v !== 'auto' && Number(v) > portMax(i)) return `% Speed ${v} is not supported on ${shortIfName(i.name)}`;
    if (v === 'auto') delete i.speedSetting;
    else i.speedSetting = v;
  }));
  cmd(IFM, 'duplex {half|full|auto}:s', (c, a) => setPhy(c, (i) => {
    const v = str(a, 's');
    if (v === 'half' && i.speedSetting === '1000') return '% Half duplex does not work at 1000 Mb/s';
    if (v === 'auto') delete i.duplexSetting;
    else i.duplexSetting = v;
  }));
  cmd(IFM, 'no {speed|duplex}:w', (c, a) => setPhy(c, (i) => void delete i[str(a, 'w') === 'speed' ? 'speedSetting' : 'duplexSetting']));
  cmd(IFM, 'ip mtu <num:n:68-9216>', (c, a) => {
    for (const i of ifaces(c)) i.ipMtu = Number(a.n) === 1500 ? undefined : Number(a.n);
    bump(c);
  }, { devs: RT });
  cmd(IFM, 'no ip mtu', (c) => {
    for (const i of ifaces(c)) delete i.ipMtu;
    bump(c);
  }, { devs: RT });
  cmd('priv', 'clear counters [<if:if>]', (c, a) => {
    const n = a.if ? findIface(c.d, str(a, 'if'))?.name : undefined;
    c.s.ask(`Clear "show interface" counters on ${n ? 'this interface' : 'all interfaces'} [confirm]`, false, (v) => {
      if (/^n/i.test(v.trim())) return '';
      if (n) delete c.d.runtime.ctr?.[n];
      else delete c.d.runtime.ctr;
      return n ? `%CLEAR-5-COUNTERS: Clear counter on interface ${n} by console` : '%CLEAR-5-COUNTERS: Clear counter on all interfaces by console';
    });
  });
  cmd(EXEC, 'show interfaces counters errors', (c) => {
    c.out.push('Port        Align-Err     FCS-Err    Xmit-Err     Rcv-Err   UnderSize  OutDiscards');
    const ports = c.d.interfaces.filter((i) => i.kind === 'eth');
    for (const i of ports) {
      const n = c.d.runtime.ctr?.[i.name];
      c.out.push(`${pad(shortIfName(i.name), 10)}${lpad(0, 11)}${lpad(n?.crc ?? 0, 12)}${lpad(n?.late ?? 0, 12)}${lpad(n?.crc ?? 0, 12)}${lpad(0, 12)}${lpad(0, 13)}`);
    }
    c.out.push('', 'Port      Single-Col  Multi-Col   Late-Col  Excess-Col   Carri-Sen       Runts');
    for (const i of ports) {
      const n = c.d.runtime.ctr?.[i.name];
      c.out.push(`${pad(shortIfName(i.name), 10)}${lpad(n?.coll ?? 0, 10)}${lpad(0, 11)}${lpad(n?.late ?? 0, 11)}${lpad(0, 12)}${lpad(0, 12)}${lpad(0, 12)}`);
    }
  }, { devs: SW });

  // cable diagnostics
  const linkOf = (c: CliCtx, i: Iface) => c.topo.links.find((x) => (x.a.device === c.d.id && x.a.iface === i.name) || (x.b.device === c.d.id && x.b.iface === i.name));
  const tested = new Set<string>();
  cmd('priv', 'test cable-diagnostics tdr interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i || i.kind !== 'eth' || connectorOf(c.d, i.name) === 'SFP') return void c.out.push('% TDR test is not supported on this interface (copper Ethernet ports only)');
    tested.add(key(c.d.id, i.name));
    c.out.push(`TDR test started on interface ${shortIfName(i.name)}`, 'A TDR test can take a few seconds to run on an interface', "Use 'show cable-diagnostics tdr' to read the TDR results.");
  }, { devs: SW });
  cmd('priv', 'show cable-diagnostics tdr interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i || !tested.has(key(c.d.id, i.name))) return void c.out.push(`% TDR test was never issued on ${i ? shortIfName(i.name) : 'this interface'}`);
    const l = linkOf(c, i);
    const len = l?.len ?? 3;
    const bad = !l || !isCopperCable(l.cable) ? 'Open' : l.fault === 'broken' ? 'Open' : l.fault === 'miswired' ? 'Pair swap' : l.fault === 'damaged' ? 'Impedance Mis' : 'Normal';
    c.out.push(`TDR test last run on: ${new Date().toLocaleString()}`, '', 'Interface Speed Local pair Pair length        Remote pair Pair status', '--------- ----- ---------- ------------------ ----------- --------------------');
    const sp = l ? linkPhy(c.topo, l)?.a?.speed ?? 'auto' : 'auto';
    ['A', 'B', 'C', 'D'].forEach((p, k) => {
      const st = bad === 'Open' && l && k > 1 ? 'Normal' : bad;
      const at = !l ? 0 : st === 'Open' ? Math.max(1, Math.round(len * 0.6)) : len;
      c.out.push(`${pad(k ? '' : shortIfName(i.name), 10)}${pad(k ? '' : sp === 'auto' ? 'auto' : `${sp}M`, 6)}Pair ${pad(p, 6)}${pad(`${pad(at, 5)}+/- 1  meters`, 20)}${pad(st === 'Normal' ? `Pair ${p}` : 'N/A', 12)}${st}`);
    });
    if (l?.fault === 'broken') c.out.push(`! PacketShala: "Open" means the wire ends about ${Math.max(1, Math.round(len * 0.6))} m from this port - replace that cable.`);
  }, { devs: SW });
  const optics = (c: CliCtx, only?: string) => {
    const L: string[] = [];
    for (const i of c.d.interfaces) {
      if (i.kind !== 'eth' || (only && i.name !== only)) continue;
      const l = linkOf(c, i);
      if (!l || !isFiberCable(l.cable)) continue;
      const p = opticalPower(l);
      L.push(`${pad(shortIfName(i.name), 12)}${lpad(p.tx.toFixed(1), 8)}${lpad(l.fault === 'broken' ? 'no light' : p.rx.toFixed(1), 12)}${lpad(p.min.toFixed(1), 14)}   ${l.fault === 'broken' || p.rx < p.min ? '-- (too weak)' : p.rx < p.min + 3 ? '-  (low)' : 'ok'}`);
    }
    if (!L.length) return void c.out.push('% No transceiver information: there is no fibre link on this port');
    c.out.push('            Tx Power    Rx Power    Rx lowest     State', 'Port           (dBm)       (dBm)        (dBm)', '----------- --------  ---------- ------------   -------', ...L);
  };
  cmd(EXEC, 'show interfaces transceiver', (c) => optics(c));
  cmd(EXEC, 'show interfaces <if:if> transceiver', (c, a) => optics(c, findIface(c.d, str(a, 'if'))?.name ?? '-'));
}

// ---------------------------------------------------------------------------
// router as a DHCP client
// ---------------------------------------------------------------------------
/** ask for an address; returns a hint when it failed, undefined when the interface is down */
export function dhcpClientRequest(topo: Topology, d: Device, i: Iface): string | undefined {
  const st = getState(topo).up.get(key(d.id, i.name));
  if (!st?.line) return undefined;
  const r = dhcpRenew(topo, d.id, i.name);
  if (!r.ok) return `! PacketShala hint: ${shortIfName(i.name)} got no address from DHCP: ${r.message.replace(/^DHCP request failed: /, '')}`;
  logMessage(topo, d, `%DHCP-6-ADDRESS_ASSIGN: Interface ${i.name} assigned DHCP address ${i.ip}, mask ${i.mask}, hostname ${hostOf(d)}`);
  return '';
}

function registerDhcpClient(cmd: Reg) {
  cmd(IFM, 'ip address dhcp', (c) => {
    for (const i of ifaces(c)) {
      if (i.switchport && i.kind !== 'vlan') return void c.out.push('% Invalid input detected: this is a layer 2 port, configure the address on "interface vlan X"');
      i.dhcpClient = true;
      i.ip = undefined;
      i.mask = undefined;
      delete i.lease;
      bump(c);
      const m = dhcpClientRequest(c.topo, c.d, i);
      if (m === undefined) c.out.push(`! PacketShala: the request is sent when ${shortIfName(i.name)} comes up`);
      else if (m) c.out.push(m);
    }
  });
  cmd('priv', 'renew dhcp <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i?.dhcpClient) return void c.out.push('Interface does not have a DHCP originated address');
    const m = dhcpClientRequest(c.topo, c.d, i);
    if (m !== '') c.out.push(m ?? '% Interface is down');
  });
  cmd('priv', 'release dhcp <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i?.dhcpClient || !i.ip) return void c.out.push('Interface does not have a DHCP originated address');
    dhcpRelease(c.topo, c.d.id, i.name);
  });
  cmd(EXEC, 'show dhcp lease', (c) => {
    for (const i of c.d.interfaces) {
      if (!i.dhcpClient || !i.ip) continue;
      c.out.push(`Temp IP addr: ${i.ip}  for peer on Interface: ${i.name}`, `Temp  sub net mask: ${i.mask}`, `   DHCP Lease server: ${i.lease?.server ?? '-'}, state: 5 Bound`);
      if (i.lease?.gateway) c.out.push(`   Temp default-gateway addr: ${i.lease.gateway}`);
      if (i.lease?.dns) c.out.push(`   DNS server: ${i.lease.dns}`);
    }
  });
  cmd(EXEC, 'show dhcp server', (c) => {
    for (const i of c.d.interfaces) if (i.dhcpClient && i.lease) c.out.push(`   DHCP server: ANY (255.255.255.255)`, `    Last answer from: ${i.lease.server} on ${i.name}`);
  });
}

// ---------------------------------------------------------------------------
// extended ping / traceroute
// ---------------------------------------------------------------------------
export interface PingOpts {
  count: number;
  size?: number;
  df?: boolean;
  timeout?: number;
  source?: string;
}
type PingFn = (c: CliCtx, host: string, o: PingOpts) => void;
type TraceFn = (c: CliCtx, host: string, o?: { source?: string; minTtl?: number; maxTtl?: number }) => void;

const badNum = (lo: number, hi: number, what: string) => (v: string) => (/^\d+$/.test(v) && Number(v) >= lo && Number(v) <= hi ? null : `% Bad ${what}`);
const run = (c: CliCtx, f: (x: CliCtx) => void): string => {
  const out: string[] = [];
  f({ ...c, topo: c.s.topo, d: c.s.d, out });
  return out.join('\n');
};

function registerTools(cmd: Reg, ping: PingFn, trace: TraceFn) {
  cmd(EXEC, 'ping', (c) => {
    const priv = c.s.mode === 'priv';
    askAll(c.s, [
      { k: 'proto', q: 'Protocol [ip]: ', def: 'ip', bad: (v) => (/^(ip|ipv6)$/i.test(v) ? null : '% Unknown protocol - use ip or ipv6') },
      { k: 'host', q: 'Target IP address: ', bad: (v) => (v ? null : '% Bad IP address') },
      { k: 'n', q: 'Repeat count [5]: ', def: '5', bad: badNum(1, 100000, 'repeat count') },
      { k: 'size', q: 'Datagram size [100]: ', def: '100', bad: badNum(36, 18024, 'size') },
      { k: 't', q: 'Timeout in seconds [2]: ', def: '2', bad: badNum(0, 3600, 'timeout') },
      { k: 'ext', q: 'Extended commands [n]: ', def: 'n', when: () => priv },
      { k: 'src', q: 'Source address or interface: ', when: (a) => /^y/i.test(a.ext ?? '') },
      { k: 'tos', q: 'Type of service [0]: ', def: '0', when: (a) => /^y/i.test(a.ext ?? '') },
      { k: 'df', q: 'Set DF bit in IP header? [no]: ', def: 'no', when: (a) => /^y/i.test(a.ext ?? '') },
      { k: 'val', q: 'Validate reply data? [no]: ', def: 'no', when: (a) => /^y/i.test(a.ext ?? '') },
      { k: 'pat', q: 'Data pattern [0xABCD]: ', def: '0xABCD', when: (a) => /^y/i.test(a.ext ?? '') },
      { k: 'opt', q: 'Loose, Strict, Record, Timestamp, Verbose[none]: ', def: 'none', when: (a) => /^y/i.test(a.ext ?? '') },
      { k: 'sweep', q: 'Sweep range of sizes [n]: ', def: 'n', when: () => priv },
    ], (a) => run(c, (x) => ping(x, a.host, { count: Math.min(Number(a.n), 1000), size: Number(a.size), timeout: Number(a.t), source: a.src || undefined, df: /^y/i.test(a.df ?? '') })));
  });
  cmd(EXEC, 'ping <word:host> <rest:o>', (c, a) => {
    const w = str(a, 'o').trim().split(/\s+/);
    const o: PingOpts = { count: 5 };
    const is = (x: string, full: string, min: number) => full.startsWith(x.toLowerCase()) && x.length >= min;
    for (let k = 0; k < w.length; k++) {
      const num = () => (/^\d+$/.test(w[k + 1] ?? '') ? Number(w[++k]) : NaN);
      if (is(w[k], 'repeat', 1)) o.count = Math.min(num(), 1000);
      else if (is(w[k], 'size', 2)) o.size = num();
      else if (is(w[k], 'timeout', 1)) o.timeout = num();
      else if (is(w[k], 'df-bit', 2)) o.df = true;
      else if (is(w[k], 'source', 2)) {
        o.source = w[++k];
        // "source gi 0/0" written as two words
        if (o.source && /^[a-z-]+$/i.test(o.source) && /^\d/.test(w[k + 1] ?? '')) o.source += w[++k];
        if (!o.source) return void c.out.push('% Incomplete command.');
      } else return void c.out.push("% Invalid input detected at '^' marker.", `! PacketShala: "${w[k]}" is not a ping option (repeat, size, source, timeout, df-bit)`);
      if (Number.isNaN(o.count) || Number.isNaN(o.size ?? 0) || Number.isNaN(o.timeout ?? 0)) return void c.out.push('% Incomplete command.');
    }
    if (o.size !== undefined && (o.size < 36 || o.size > 18024)) return void c.out.push('% Invalid size: 36-18024 bytes');
    ping(c, str(a, 'host'), o);
  });
  cmd(EXEC, 'traceroute', (c) => {
    askAll(c.s, [
      { k: 'proto', q: 'Protocol [ip]: ', def: 'ip', bad: (v) => (/^(ip|ipv6)$/i.test(v) ? null : '% Unknown protocol - use ip or ipv6') },
      { k: 'host', q: 'Target IP address: ', bad: (v) => (v ? null : '% Bad IP address') },
      { k: 'src', q: 'Source address: ' },
      { k: 'num', q: 'Numeric display [n]: ', def: 'n' },
      { k: 't', q: 'Timeout in seconds [3]: ', def: '3', bad: badNum(0, 3600, 'timeout') },
      { k: 'p', q: 'Probe count [3]: ', def: '3', bad: badNum(1, 65535, 'probe count') },
      { k: 'min', q: 'Minimum Time to Live [1]: ', def: '1', bad: badNum(1, 255, 'TTL') },
      { k: 'max', q: 'Maximum Time to Live [30]: ', def: '30', bad: badNum(1, 255, 'TTL') },
      { k: 'port', q: 'Port Number [33434]: ', def: '33434', bad: badNum(1, 65535, 'port') },
      { k: 'opt', q: 'Loose, Strict, Record, Timestamp, Verbose[none]: ', def: 'none' },
    ], (a) => run(c, (x) => trace(x, a.host, { source: a.src || undefined, minTtl: Number(a.min), maxTtl: Number(a.max) })));
  });
  cmd(EXEC, 'traceroute <word:host> source <word:src>', (c, a) => trace(c, str(a, 'host'), { source: str(a, 'src') }));
}

/** a source given as an address or an interface name; undefined = not valid */
export function pingSource(d: Device, src: string): string | undefined {
  if (isIp(src)) return d.interfaces.some((i) => i.ip === src) ? src : undefined;
  const n = normalizeIfName(src);
  return n ? findIface(d, n)?.name : undefined;
}

// ---------------------------------------------------------------------------
// show ip ospf interface (full text)
// ---------------------------------------------------------------------------
export function showOspfInterface(topo: Topology, d: Device, only?: string): string {
  const st = getState(topo);
  const od = st.ospf.get(d.id);
  const L: string[] = [];
  for (const x of od?.ifaces || []) {
    if (only && x.iface !== only) continue;
    const s = st.up.get(key(d.id, x.iface));
    const nbrs = od!.nbrs.filter((n) => n.iface === x.iface);
    const full = nbrs.filter((n) => n.state.startsWith('FULL'));
    const ridOf = (ip?: string) => (ip === x.ip ? od!.rid : nbrs.find((n) => n.ip === ip)?.rid);
    L.push(`${x.iface} is ${s?.line ? 'up' : 'down'}, line protocol is ${s?.proto ? 'up' : 'down'}`);
    L.push(`  Internet Address ${x.ip}/${maskToPrefix(x.mask)}, Area ${x.area}`);
    L.push(`  Process ID ${od!.pid}, Router ID ${od!.rid}, Network Type ${x.loopback && !x.serial ? 'LOOPBACK' : x.serial ? 'POINT_TO_POINT' : 'BROADCAST'}, Cost: ${x.cost}`);
    if (x.loopback) {
      L.push('  Loopback interface is treated as a stub Host');
      continue;
    }
    if (x.serial) L.push('  Transmit Delay is 1 sec, State POINT_TO_POINT');
    else {
      L.push(`  Transmit Delay is 1 sec, State ${x.role === 'WAIT' ? 'WAITING' : x.role}, Priority ${x.prio}`);
      L.push(x.dr ? `  Designated Router (ID) ${ridOf(x.dr) ?? x.dr}, Interface address ${x.dr}` : '  No designated router on this network');
      L.push(x.bdr ? `  Backup Designated router (ID) ${ridOf(x.bdr) ?? x.bdr}, Interface address ${x.bdr}` : '  No backup designated router on this network');
    }
    L.push(`  Timer intervals configured, Hello ${x.hello}, Dead ${x.dead}, Wait ${x.dead}, Retransmit 5`);
    if (x.passive) L.push('    No Hellos (Passive interface)');
    L.push(`  Neighbor Count is ${nbrs.length}, Adjacent neighbor count is ${full.length}`);
    if (x.auth) L.push(x.auth === 1 ? '  Simple password authentication enabled' : `  Cryptographic authentication enabled\n    Youngest key id is ${findIface(d, x.iface)?.ospfMd5?.at(-1)?.id ?? 0}`);
    for (const n of full) L.push(`    Adjacent with neighbor ${n.rid}${n.ip === x.dr ? '  (Designated Router)' : n.ip === x.bdr ? '  (Backup Designated Router)' : ''}`);
  }
  return L.join('\n');
}

export function registerCcna2(cmd: Reg, h: { ping: PingFn; trace: TraceFn }) {
  registerFhrp(cmd);
  registerAaa(cmd);
  registerL2(cmd);
  registerPhy(cmd);
  registerDhcpClient(cmd);
  registerTools(cmd, h.ping, h.trace);
}
