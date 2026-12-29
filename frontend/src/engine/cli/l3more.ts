// More layer 3 commands: EIGRP outputs and settings, router OSPF / RIP / BGP forms, access list
// editing, HSRP forms, AAA lockout and sessions, VTP counters, "vlan-switch", "auto secure".
import { keep } from './keep';
import type { Device, EigrpProcess, OspfProcess, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { askAll, showStandbyFull } from './ccna2';
import { registerOspfShow } from './ospfshow';
import * as S from './show';
import { parseAclEntry } from './aclparse';
import { entryText } from '../acl';
import { aaaOf, parseMethods } from '../aaa';
import { getState } from '../compute';
import { findIface, shortIfName } from '../devices';
import { getState6 } from '../compute6';
import { eigrpHello, type EigrpDev, type EigrpPath, type EigrpTopoEntry } from '../eigrp';
import { hms, holdLeft, nbrAge } from '../ages';
import { isIp, maskToPrefix, networkOf } from '../ip';
import { key } from '../l2';
import { clockOf, fmtDate, netTime, zoneOf } from '../time';
import { vtyList } from './session';
import { logMessage } from '../console';

const RT = 'router,l3switch,firewall';
const L3 = 'router,firewall';
const SW = 'switch,l3switch';
const EXEC = 'user,priv';
const IFM = 'if,subif,ifrange';
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, w: string) => !!a.kw?.has(w);
const ios = (c: CliCtx) => c.d.ios!;
const bump = (c: CliCtx) => c.topo.rev++;
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const lpad = (s: string | number, n: number) => String(s).padStart(n);
const INVALID = "% Invalid input detected at '^' marker.";

export function registerL3More(cmd: Reg) {
  registerOspfShow(cmd);
  registerEigrpMore(cmd);
  registerRouterForms(cmd);
  registerAclEdit(cmd);
  registerAaaMore(cmd);
  registerVtpMore(cmd);
  registerAutoSecure(cmd);

  cmd(EXEC, 'show standby <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    const all = showStandbyFull(c.topo, c.d).split('\n');
    const k = all.findIndex((l) => l.startsWith(`${i.name} - Group`));
    const out: string[] = [];
    for (let n = k; k >= 0 && n < all.length; n++) {
      if (!all[n].startsWith(' ') && !all[n].startsWith(`${i.name} -`)) break;
      out.push(all[n]);
    }
    c.out.push(out.join('\n'));
  }, { devs: RT });
  for (const g of ['<num:g:0-4095> ', '']) {
    const reset = (p: string, f: (x: NonNullable<Device['interfaces'][number]['standby']>[number]) => void) =>
      cmd(IFM, p, (c, a) => {
        for (const n of c.s.ifaces) for (const x of findIface(c.d, n)?.standby ?? []) if (x.group === Number(a.g ?? 0)) f(x);
        bump(c);
      }, { devs: RT });
    reset(`no standby ${g}ip [<ip:x>]`, (x) => void (x.ip = ''));
    reset(`no standby ${g}priority <num:p:0-255>`, (x) => void (x.priority = 100));
    reset(`no standby ${g}timers [<num:h:1-254>] [<num:d:2-255>]`, (x) => void delete x.timers);
    reset(`no standby ${g}authentication <rest:x>`, (x) => void delete x.auth);
  }
  cmd(EXEC, 'ping ip <word:host>', (c, a) => c.s.execute(`ping ${str(a, 'host')}`, c.out));
  cmd(EXEC, 'show ipv6 neighbors <if:if>', (c, a) => {
    const n = findIface(c.d, str(a, 'if'))?.name;
    c.out.push('IPv6 Address                              Age Link-layer Addr State Interface', ...(c.d.runtime.nd ?? []).filter((x) => x.iface === n).map((x) => `${pad(x.ip, 42)}${pad(Math.floor((netTime(c.topo) - (x.t ?? netTime(c.topo))) / 60000), 4)}${pad(x.mac, 16)}REACH ${shortIfName(x.iface)}`));
  });
  // a router without switch ports accepts these commands and has nothing to show
  cmd(EXEC, 'show interfaces {switchport|trunk}', () => {}, { devs: L3 });
  const vlans = (c: CliCtx, only?: string) => {
    const l = Object.entries(ios(c).vlans).filter(([v, x]) => !only || v === only || x.name === only);
    if (only && !l.length) return void c.out.push(`VLAN ${only} not found in current VLAN database`);
    c.out.push(S.showVlanBrief(c.topo, c.d, only ? Number(l[0][0]) : undefined));
  };
  cmd(EXEC, 'show vlan-switch [brief]', (c) => vlans(c), { devs: L3 });
  cmd(EXEC, 'show vlan-switch id <num:v:1-1005>', (c, a) => vlans(c, String(Number(a.v))), { devs: L3 });
  cmd(EXEC, 'show vlan-switch name <word:n>', (c, a) => vlans(c, str(a, 'n')), { devs: L3 });
}

// ---------------------------------------------------------------------------
// EIGRP
// ---------------------------------------------------------------------------
function registerEigrpMore(cmd: Reg) {
  const show = (pattern: string, f: (c: CliCtx, a: Args, e: EigrpDev) => string) =>
    cmd(EXEC, `show ip eigrp ${pattern}`, (c, a) => {
      const e = getState(c.topo).eigrp?.get(c.d.id);
      if (!e) return void c.out.push('% EIGRP is not configured on this device');
      if (a.as !== undefined && Number(a.as) !== e.asn) return;
      c.out.push(f(c, a, e));
    }, { devs: RT });
  const only = (c: CliCtx, a: Args) => (a.if ? findIface(c.d, str(a, 'if'))?.name ?? '-' : undefined);
  for (const as of ['', '<num:as:1-65535> ']) {
    for (const f of ['', '<if:if> ']) {
      show(`neighbors ${as}${f}`.trim(), (c, a, e) => neighbors(c, e, only(c, a), false));
      show(`neighbors ${as}${f}detail`, (c, a, e) => neighbors(c, e, only(c, a), true));
      show(`interfaces ${as}${f}`.trim(), (c, a, e) => interfaces(c, e, only(c, a), false));
      show(`interfaces ${as}${f}detail`, (c, a, e) => interfaces(c, e, only(c, a), true));
    }
    show(`topology ${as}`.trim(), (c, _a, e) => topology(c, e, false));
    show(`topology ${as}all-links`, (c, _a, e) => topology(c, e, true));
    show(`topology ${as}{active|zero-successors|pending}`, (c, _a, e) => topology(c, { ...e, topo: [] }, false));
    show(`topology ${as}summary`, (_c, _a, e) => `EIGRP-IPv4 Topology Table for AS(${e.asn})/ID(${e.rid ?? '0.0.0.0'})\nHead serial 1, next serial ${e.topo.length + 1}\n${e.topo.length} routes, 0 pending replies, 0 dummies\nEIGRP-IPv4(${e.asn}) enabled on ${e.ifaces.length} interfaces, neighbors present on ${new Set(e.nbrs.map((n) => n.iface)).size} interfaces`);
    show(`topology ${as}<ip:net>`, (_c, a, e) => entry(e, str(a, 'net')));
    show(`topology ${as}<ip:net> <ip:mask>`, (_c, a, e) => entry(e, str(a, 'net'), str(a, 'mask')));
    show(`topology ${as}<word:p>`, (_c, a, e) => {
      const m = /^([\d.]+)\/(\d+)$/.exec(str(a, 'p'));
      return m && isIp(m[1]) && Number(m[2]) <= 32 ? entry(e, m[1], undefined, Number(m[2])) : INVALID;
    });
    show(`traffic ${as}`.trim(), (c, _a, e) => {
      const up = (netTime(c.topo) - (c.d.runtime.boot ?? 0)) / 1000;
      const sent = e.ifaces.filter((x) => !x.passive).reduce((n, x) => n + Math.floor(up / eigrpHello(c.d, e.asn, x.iface)) + 1, 0);
      const got = e.nbrs.reduce((n, x) => n + Math.floor(up / eigrpHello(c.d, e.asn, x.iface)) + 1, 0);
      const u = e.nbrs.length * 3;
      return [`EIGRP-IPv4 Traffic Statistics for AS(${e.asn})`, `  Hellos sent/received: ${sent}/${got}`, `  Updates sent/received: ${u}/${u}`, '  Queries sent/received: 0/0', '  Replies sent/received: 0/0', `  Acks sent/received: ${u - e.nbrs.length}/${u - e.nbrs.length}`, '  SIA-Queries sent/received: 0/0', '  SIA-Replies sent/received: 0/0', '  Hello Process ID: 101', '  PDM Process ID: 99', '  Socket Queue: 0/10000/1/0 (current/max/highest/drops)', '  Input Queue: 0/2000/1/0 (current/max/highest/drops)'].join('\n');
    });
  }

  // ---- router eigrp
  const proc = (c: CliCtx): EigrpProcess => ios(c).eigrp!.find((p) => p.asn === c.s.eigrpAsn) ?? ios(c).eigrp![0];
  const set = (p: string, f: (x: EigrpProcess, a: Args, c: CliCtx) => string | void) =>
    cmd('eigrp', p, (c, a) => {
      const e = f(proc(c), a, c);
      if (e) c.out.push(e);
      bump(c);
    });
  set('metric weights <num:tos:0-8> <num:k1:0-256> <num:k2:0-256> <num:k3:0-256> <num:k4:0-256> <num:k5:0-256>', (p, a) => {
    const k = ['k1', 'k2', 'k3', 'k4', 'k5'].map((x) => Number(a[x])) as [number, number, number, number, number];
    if (k.join() === '1,0,1,0,0') delete p.weights;
    else p.weights = k;
  });
  set('no metric weights [<rest:x>]', (p) => void delete p.weights);
  set('maximum-paths <num:n:1-32>', (p, a) => void (p.maxPaths = Number(a.n)));
  set('no maximum-paths [<num:n:1-32>]', (p) => void delete p.maxPaths);
  set('eigrp log-neighbor-changes', (p) => void delete p.noLog);
  set('no eigrp log-neighbor-changes', (p) => void (p.noLog = true));
  set('eigrp stub', (p) => void (p.stub = ['connected', 'summary']));
  set('eigrp stub <rest:w>', (p, a) => {
    const list = ['receive-only', 'connected', 'static', 'summary', 'redistributed'];
    const w = str(a, 'w').toLowerCase().split(/\s+/).map((x) => list.find((y) => y.startsWith(x)));
    if (w.some((x) => !x) || (w.includes('receive-only') && w.length > 1)) return INVALID;
    p.stub = list.filter((x) => w.includes(x));
  });
  set('no eigrp stub [<rest:w>]', (p) => void delete p.stub);
}
/** the hold time a neighbour is given: the one it announces itself */
const holdOf = (topo: Topology, n: { dev: string; peerIface: string }, asn: number, v: 4 | 6) => {
  const i = findIface(topo.devices[n.dev], n.peerIface);
  const [hello, hold] = v === 6 ? [i?.eigrp6Hello, i?.eigrp6Hold] : [i?.eigrpHello, i?.eigrpHold];
  return { hold: hold?.[asn] ?? 15, hello: hello?.[asn] ?? 5 };
};
/** length of a prefix: the mask of IPv4, or the number itself */
const bitsOf = (mask: string) => (mask.includes('.') ? maskToPrefix(mask) : Number(mask));

export function neighbors(c: CliCtx, e: EigrpDev, only: string | undefined, detail: boolean, v: 4 | 6 = 4): string {
  const L = [`EIGRP-IPv${v} Neighbors for AS(${e.asn})`, 'H   Address                 Interface              Hold Uptime   SRTT   RTO  Q  Seq', '                                                   (sec)         (ms)       Cnt Num'];
  e.nbrs.forEach((n, k) => {
    if (only && n.iface !== only) return;
    const h = holdOf(c.topo, n, e.asn, v);
    L.push(`${pad(k, 4)}${pad(v === 6 ? 'Link-local address:' : n.ip, 24)}${pad(shortIfName(n.iface), 23)}${lpad(holdLeft(c.topo, c.d, h.hold, h.hello, n.ip), 4)} ${pad(nbrAge(c.topo, c.d, `eigrp|${n.iface}|${n.ip}`), 9)}${lpad(1, 5)}${lpad(100, 6)}  0  ${3 + k}`);
    if (v === 6) L.push(`    ${n.ip}`);
    const o = c.topo.devices[n.dev].ios;
    const stub = (v === 6 ? o?.eigrp6 : o?.eigrp)?.[0]?.stub;
    if (detail) L.push(`   Version 15.0/2.0, Retrans: 0, Retries: 0, Prefixes: ${e.topo.filter((t) => t.paths.some((p) => p.via === n.ip)).length}`, '   Topology-ids from peer - 0', ...(stub ? [`   Stub Peer Advertising (${stub.map((x) => x.toUpperCase()).join(' ')} ) Routes`, '   Suppressing queries'] : []));
  });
  for (const p of e.problems) L.push(`! ${p}`);
  return L.join('\n');
}
export function interfaces(c: CliCtx, e: EigrpDev, only: string | undefined, detail: boolean, v: 4 | 6 = 4): string {
  const L = [`EIGRP-IPv${v} Interfaces for AS(${e.asn})`, '                              Xmit Queue   PeerQ        Mean   Pacing Time   Multicast    Pending', 'Interface              Peers  Un/Reliable  Un/Reliable  SRTT   Un/Reliable   Flow Timer   Routes'];
  for (const i of e.ifaces) {
    if (i.passive || (only && i.iface !== only)) continue;
    const x = findIface(c.d, i.iface)!;
    L.push(`${pad(shortIfName(i.iface), 23)}${lpad(e.nbrs.filter((n) => n.iface === i.iface).length, 3)}${lpad('0/0', 11)}${lpad('0/0', 13)}${lpad(1, 11)}${lpad('0/0', 10)}${lpad(50, 16)}${lpad(0, 12)}`);
    if (detail) L.push(`  Hello-interval is ${(v === 6 ? x.eigrp6Hello : x.eigrpHello)?.[e.asn] ?? 5}, Hold-time is ${(v === 6 ? x.eigrp6Hold : x.eigrpHold)?.[e.asn] ?? 15}`, `  Split-horizon is ${x.noSplitHorizon ? 'disabled' : 'enabled'}`, '  Next xmit serial <none>', '  Packetized sent/expedited: 2/0', '  Authentication mode is not set');
  }
  return L.join('\n');
}
export function topology(c: CliCtx, e: EigrpDev, all: boolean, v: 4 | 6 = 4): string {
  const L = [`EIGRP-IPv${v} Topology Table for AS(${e.asn})/ID(${e.rid ?? '0.0.0.0'})`, 'Codes: P - Passive, A - Active, U - Update, Q - Query, R - Reply,', '       r - reply Status, s - sia Status', ''];
  for (const t of e.topo) {
    const succ = t.paths.filter((p) => p.successor).length;
    L.push(`P ${t.prefix}/${bitsOf(t.mask)}, ${succ} successors, FD is ${t.fd}${t.ext && !t.origin ? ', external' : ''}`);
    for (const p of all ? t.all ?? t.paths : t.paths) L.push(t.connected ? `        via Connected, ${p.iface}` : t.origin ? `        via ${t.origin} (${p.metric}/0)${p.iface ? ', ' + p.iface : ''}` : `        via ${p.via} (${p.metric}/${p.rd}), ${p.iface}${p.successor ? '' : p.feasible ? '   <- feasible successor' : '   <- not feasible: the reported distance is not below the FD'}`);
  }
  return L.join('\n');
}
function entry(e: EigrpDev, ip: string, mask?: string, bits?: number): string {
  const hits = e.topo.filter((t) => (mask ? t.prefix === networkOf(ip, mask) && t.mask === mask : bits !== undefined ? t.prefix === ip && maskToPrefix(t.mask) === bits : networkOf(ip, t.mask) === t.prefix && t.mask !== '0.0.0.0'));
  const t: EigrpTopoEntry | undefined = hits.sort((a, b) => maskToPrefix(b.mask) - maskToPrefix(a.mask))[0];
  if (!t) return `EIGRP-IPv4 Topology Entry for AS(${e.asn})/ID(${e.rid ?? '0.0.0.0'})\n%Entry ${ip}/${mask ? maskToPrefix(mask) : bits ?? 32} not in topology table`;
  return topoEntryText(e, t, 4);
}
export function topoEntryText(e: EigrpDev, t: EigrpTopoEntry, v: 4 | 6): string {
  const L = [`EIGRP-IPv${v} Topology Entry for AS(${e.asn})/ID(${e.rid ?? '0.0.0.0'}) for ${t.prefix}/${bitsOf(t.mask)}`, `  State is Passive, Query origin flag is 1, ${t.paths.filter((p) => p.successor).length} Successor(s), FD is ${t.fd}`, '  Descriptor Blocks:'];
  const vector = (p: EigrpPath) => ['      Vector metric:', `        Minimum bandwidth is ${p.bw ?? 0} Kbit`, `        Total delay is ${p.delay ?? 0} microseconds`, '        Reliability is 255/255', '        Load is 1/255', '        Minimum MTU is 1500', `        Hop count is ${p.hops ?? 0}`];
  for (const p of t.all ?? t.paths) {
    L.push(`  ${t.connected ? '0.0.0.0' : p.via ?? '0.0.0.0'} (${p.iface || 'Null0'}), from ${t.connected ? 'Connected' : t.origin ?? p.via}, Send flag is 0x0`, `      Composite metric is (${p.metric}/${p.rd}), route is ${t.ext ? 'External' : 'Internal'}`, ...vector(p));
    if (!p.successor && !p.feasible) L.push(`! PacketShala: ${p.rd} is not smaller than the FD ${t.fd}, so this way could be a loop: it is no feasible successor`);
  }
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// forms of the other routing processes
// ---------------------------------------------------------------------------
function registerRouterForms(cmd: Reg) {
  const ospf = (p: string, f: (x: OspfProcess, a: Args, c: CliCtx) => void) =>
    cmd('router', p, (c, a) => {
      f(ios(c).ospf.find((x) => x.pid === c.s.ospfPid) ?? ios(c).ospf[0], a, c);
      bump(c);
    });
  ospf('log-adjacency-changes [detail]', (x) => void delete x.noLog);
  ospf('no log-adjacency-changes [detail]', (x) => void (x.noLog = true));
  ospf('no auto-cost [reference-bandwidth] [<num:n:1-4294967>]', (x) => void delete x.refBw);
  ospf('no maximum-paths [<num:n:1-32>]', (x) => void delete x.maxPaths);
  ospf('no distance <num:d:1-255>', (x) => void delete x.distance);
  ospf('no distance ospf [<rest:x>]', (x) => void delete x.distance);
  ospf('no default-information originate <rest:x>', (x) => void (x.defaultOriginate = false));
  ospf('no default-information', (x) => void (x.defaultOriginate = false));
  ospf('no area <word:a> default-cost <num:n:0-16777215>', (x, a) => {
    const y = x.areas?.find((z) => String(z.id) === str(a, 'a'));
    if (y) delete y.defaultCost;
  });
  ospf('no area <word:a> nssa <rest:w>', (x, a) => {
    const y = x.areas?.find((z) => String(z.id) === str(a, 'a'));
    if (!y) return;
    if (/^no-s/i.test(str(a, 'w'))) delete y.noSummary;
    if (/default/i.test(str(a, 'w'))) delete y.nssaDefault;
  });
  ospf('no network <ip:ip> <ip:wild> area <ip:areaip>', (x, a) => void (x.networks = x.networks.filter((n) => !(n.ip === str(a, 'ip') && n.wildcard === str(a, 'wild')))));
  ospf('no router-id <ip:r>', (x) => void delete x.routerId);
  for (const m of ['timers throttle spf', 'timers throttle lsa all', 'timers pacing flood', 'timers lsa arrival']) {
    ospf(`${m} <rest:x>`, (p, a) => keep(p, m, `${m} ${str(a, 'x')}`));
    ospf(`no ${m} [<rest:x>]`, (p) => keep(p, m));
  }

  // ---- BGP
  const bgp = (p: string, line: string | undefined, prefix: string) =>
    cmd('bgp', p, (c, a) => keep(ios(c).bgp!, prefix, line && line.replace(/\$(\w+)/g, (_m, k: string) => String(a[k]))), line ? { approx: true } : {});
  bgp('no bgp log-neighbor-changes', 'no bgp log-neighbor-changes', 'no bgp log-');
  bgp('bgp log-neighbor-changes', undefined, 'no bgp log-');
  bgp('bgp redistribute-internal', 'bgp redistribute-internal', 'bgp redistribute-internal');
  bgp('no bgp redistribute-internal', undefined, 'bgp redistribute-internal');
  bgp('synchronization', 'synchronization', 'synchronization');
  bgp('no synchronization', undefined, 'synchronization');
  bgp('timers bgp <num:k:0-65535> <num:h:0-65535>', 'timers bgp $k $h', 'timers bgp ');
  bgp('no timers bgp [<rest:x>]', undefined, 'timers bgp ');
  bgp('maximum-paths <num:n:1-32>', 'maximum-paths $n', 'maximum-paths ');
  bgp('no maximum-paths [<num:n:1-32>]', undefined, 'maximum-paths ');
  for (const w of ['send-community', 'soft-reconfiguration inbound']) {
    const set = (p: string, on: boolean) =>
      cmd('bgp', p, (c, a) => {
        const n = ios(c).bgp!.neighbors.find((x) => x.ip === str(a, 'ip'));
        if (n) keep(n, w, on ? w : undefined);
        else c.out.push('% Specify remote-as or peer-group commands first');
      }, on ? { approx: true } : {});
    set(`neighbor <ip:ip> ${w}`, true);
    set(`no neighbor <ip:ip> ${w}`, false);
  }
  cmd('priv', 'clear ip bgp <word:who>', (c, a) => clearBgp(c, str(a, 'who')), { devs: RT });
  cmd('priv', 'clear ip bgp <word:who> {soft|in|out}', bump, { devs: RT });
  cmd('bgp', 'no bgp router-id <ip:r>', (c) => {
    delete ios(c).bgp!.routerId;
    bump(c);
  });

  // ---- clear ip ospf process
  cmd('priv', 'clear ip ospf [<num:p:1-65535>] process', (c) => {
    if (!ios(c).ospf.length) return;
    c.s.ask('Reset ALL OSPF processes? [no]: ', false, (v) => {
      if (/^y/i.test(v.trim())) resetOspf(c.s.topo, c.s.d);
      return '';
    });
  }, { devs: RT });
  cmd('priv', 'clear ip ospf [<num:p:1-65535>] counters', () => {}, { devs: RT });
  cmd('priv', 'clear ipv6 ospf [<num:p:1-65535>] process', (c) => {
    if (!getState6(c.topo).ospf.has(c.d.id)) return;
    c.s.ask('Reset ALL OSPFv3 processes? [no]: ', false, (v) => {
      if (/^y/i.test(v.trim())) {
        delete c.s.d.runtime.ospf6Run;
        delete c.s.d.runtime.dr6;
        c.s.topo.rev++;
      }
      return '';
    });
  }, { devs: RT });
  cmd('priv', 'clear ip eigrp [<num:as:1-65535>] neighbors', (c) => {
    const e = getState(c.topo).eigrp?.get(c.d.id);
    for (const n of e?.nbrs ?? []) {
      const p = c.topo.devices[n.dev];
      const mine = getState(c.topo).eigrp?.get(p.id)?.nbrs.find((x) => x.dev === c.d.id && x.iface === n.peerIface);
      for (const [d, ip, i] of [[c.d, n.ip, n.iface], [p, mine?.ip, n.peerIface]] as const) {
        if (!ip) continue;
        logMessage(c.topo, d, `%DUAL-5-NBRCHANGE: EIGRP-IPv4 ${e!.asn}: Neighbor ${ip} (${i}) is down: manually cleared`);
        logMessage(c.topo, d, `%DUAL-5-NBRCHANGE: EIGRP-IPv4 ${e!.asn}: Neighbor ${ip} (${i}) is up: new adjacency`);
        d.runtime.nbrAt = { ...(d.runtime.nbrAt ?? {}), [`eigrp|${i}|${ip}`]: netTime(c.topo) };
      }
    }
  }, { devs: RT });
}

/** the sessions are closed and opened again: with every neighbour ("*"), one address, or an AS */
function clearBgp(c: CliCtx, who: string) {
  const st = getState(c.topo);
  const me = st.bgp?.get(c.d.id);
  if (!me) return void c.out.push('% BGP not active');
  const hit = me.nbrs.filter((n) => who === '*' || n.ip === who || String(n.remoteAs) === who);
  if (!hit.length) return void c.out.push('% BGP: Unknown neighbor or AS');
  for (const n of hit) {
    if (n.state !== 'Established') continue;
    const far = n.dev ? c.topo.devices[n.dev] : undefined;
    for (const [d, ip, why] of [[c.d, n.ip, 'User reset'], [far, n.local, 'Peer closed the session']] as const) {
      if (!d || !ip) continue;
      logMessage(c.topo, d, `%BGP-5-ADJCHANGE: neighbor ${ip} Down ${why}`);
      logMessage(c.topo, d, `%BGP-5-ADJCHANGE: neighbor ${ip} Up`);
      d.runtime.nbrAt = { ...(d.runtime.nbrAt ?? {}), [`bgp|${ip}`]: netTime(c.topo) };
    }
  }
  bump(c);
}

/** the OSPF process starts again: every neighbour goes down and comes back, the router ID and the designated routers are chosen again */
export function resetOspf(topo: Topology, d: Device) {
  const st = getState(topo);
  const od = st.ospf.get(d.id);
  const say = (x: Device, pid: number, rid: string, i: string, what: string) => !x.ios?.ospf[0]?.noLog && logMessage(topo, x, `%OSPF-5-ADJCHG: Process ${pid}, Nbr ${rid} on ${i} from ${what}`);
  const now = netTime(topo);
  for (const n of od?.nbrs ?? []) {
    const p = topo.devices[n.dev];
    const back = st.ospf.get(n.dev);
    say(d, od!.pid, n.rid, n.iface, 'FULL to DOWN, Neighbor Down: Interface down or detached');
    if (back && od!.rid) say(p, back.pid, od!.rid, n.peerIface, 'FULL to DOWN, Neighbor Down: Interface down or detached');
    d.runtime.nbrAt = { ...(d.runtime.nbrAt ?? {}), [`ospf|${n.iface}|${n.rid}`]: now };
    if (od!.rid) p.runtime.nbrAt = { ...(p.runtime.nbrAt ?? {}), [`ospf|${n.peerIface}|${od!.rid}`]: now };
  }
  delete d.runtime.ospfRun;
  delete d.runtime.dr;
  topo.rev++;
  const after = getState(topo).ospf.get(d.id);
  for (const n of after?.nbrs ?? []) {
    if (!n.state.startsWith('FULL')) continue;
    say(d, after!.pid, n.rid, n.iface, 'LOADING to FULL, Loading Done');
    const back = getState(topo).ospf.get(n.dev);
    if (back && after!.rid) say(topo.devices[n.dev], back.pid, after!.rid, n.peerIface, 'LOADING to FULL, Loading Done');
  }
}

// ---------------------------------------------------------------------------
// access lists
// ---------------------------------------------------------------------------
function registerAclEdit(cmd: Reg) {
  const same = (acl: { type: 'standard' | 'extended' }, x: string, y: string) => x === y && !!acl;
  const remove = (c: CliCtx, a: Args) => {
    const acl = ios(c).acls[c.s.acl];
    const kw = [...a.kw!].find((k) => ['permit', 'deny', 'remark'].includes(k))!;
    const text = `${kw} ${str(a, 'r')}`;
    if (kw === 'remark') {
      acl.entries = acl.entries.filter((e) => e.remark !== str(a, 'r'));
      return bump(c);
    }
    const e = parseAclEntry(acl.type, text, 0);
    if ('error' in e) return void c.out.push(e.error);
    const n = acl.entries.length;
    acl.entries = acl.entries.filter((x) => !same(acl, entryText(acl, { ...x, log: undefined, logInput: undefined }), entryText(acl, { ...e, log: undefined, logInput: undefined })));
    if (n === acl.entries.length) c.out.push('%Entry to be deleted does not exist.');
    bump(c);
  };
  for (const w of ['no', 'default']) {
    cmd('stdacl,extacl', `${w} {permit|deny|remark} <rest:r>`, remove);
    cmd('stdacl,extacl', `<num:seq:1-2147483647> ${w} {permit|deny|remark} <rest:r>`, remove);
  }
  cmd('stdacl,extacl', 'default <num:seq:1-2147483647>', (c, a) => {
    const acl = ios(c).acls[c.s.acl];
    acl.entries = acl.entries.filter((e) => e.seq !== Number(a.seq));
    bump(c);
  });
  cmd('config', 'no access-list <num:n:1-2699> <rest:x>', (c, a) => {
    // one line of a numbered list cannot be removed this way: the whole list goes
    delete ios(c).acls[String(Number(a.n))];
    c.out.push(`! PacketShala: like on a real router this deletes the whole access list ${Number(a.n)}. One line is removed in "ip access-list standard|extended ${Number(a.n)}" with "no <sequence number>".`);
    bump(c);
  });
  cmd('config', 'ip access-list resequence <word:n> <num:s:1-2147483647> <num:i:1-2147483647>', (c, a) => {
    const acl = ios(c).acls[str(a, 'n')];
    if (!acl) return void c.out.push('% Access list does not exist');
    acl.entries.forEach((e, k) => void (e.seq = Number(a.s) + k * Number(a.i)));
    bump(c);
  });
  cmd(EXEC, 'show ip access-lists <word:n>', (c, a) => c.out.push(S.showAccessLists(c.d, str(a, 'n'))));
  cmd(EXEC, 'show ip access-lists interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    for (const [n, w] of [[i?.aclIn, 'in'], [i?.aclOut, 'out']] as const) if (n) c.out.push(S.showAccessLists(c.d, n).replace(/\n|$/, ` ${w}\n`).trimEnd());
  });
}

// ---------------------------------------------------------------------------
// AAA: PPP lists, lockout, sessions
// ---------------------------------------------------------------------------
function registerAaaMore(cmd: Reg) {
  const on = (c: CliCtx) => ios(c).aaaNewModel || !c.out.push('% Invalid input detected: AAA is off, enter "aaa new-model" first');
  cmd('config', 'aaa authentication ppp <word:l> <rest:m>', (c, a) => {
    if (!on(c)) return;
    const m = parseMethods(str(a, 'm').replace(/\bif-needed\s+/i, ''));
    if (!m) return void c.out.push('% Invalid method list. Use up to 4 of: group radius | group tacacs+ | group NAME | local | none');
    (aaaOf(c.d).ppp = aaaOf(c.d).ppp ?? {})[str(a, 'l')] = m;
    bump(c);
  }, { devs: L3 });
  cmd('config', 'no aaa authentication ppp <word:l> [<rest:m>]', (c, a) => {
    delete aaaOf(c.d).ppp?.[str(a, 'l')];
    bump(c);
  }, { devs: L3 });
  cmd('config', 'aaa local authentication attempts max-fail <num:n:1-65535>', (c, a) => void (on(c) && (aaaOf(c.d).maxFail = Number(a.n))));
  cmd('config', 'no aaa local authentication attempts max-fail [<num:n:1-65535>]', (c) => void delete aaaOf(c.d).maxFail);
  cmd('priv', 'show aaa local user lockout', (c) => {
    c.out.push('', '               Local-user          Lock time');
    for (const [u, x] of Object.entries(c.d.runtime.lock ?? {})) if (x.at !== undefined) c.out.push(`               ${pad(u, 20)}${fmtDate(clockOf(c.topo, c.d) - (netTime(c.topo) - x.at), zoneOf(c.d, clockOf(c.topo, c.d)), false)}`);
  });
  const free = (c: CliCtx, u?: string, only?: 'fails') => {
    const l = c.d.runtime.lock ?? {};
    for (const [n, x] of Object.entries(l)) {
      if (u && n !== u) continue;
      if (only && x.at !== undefined) continue;
      delete l[n];
      if (x.at !== undefined) logMessage(c.topo, c.d, `%AAA-5-USER_UNLOCKED: User ${n} unlocked by ${c.s.user || 'console'} on ${c.s.vty ? `vty${c.s.vtyNo}` : 'console'}`);
    }
  };
  cmd('priv', 'clear aaa local user lockout all', (c) => free(c));
  cmd('priv', 'clear aaa local user lockout username <word:u>', (c, a) => free(c, str(a, 'u')));
  cmd('priv', 'clear aaa local user fail-attempts all', (c) => free(c, undefined, 'fails'));
  cmd('priv', 'clear aaa local user fail-attempts username <word:u>', (c, a) => free(c, str(a, 'u'), 'fails'));
  cmd('priv', 'show aaa sessions', (c) => {
    const l = [c.s, ...vtyList(c.topo, c.d.id).filter((x) => x !== c.s)];
    c.out.push(`Total sessions since last reload: ${l.length}`);
    l.forEach((x, k) => c.out.push(`Session Id: ${k + 1}`, `   Unique Id: ${k + 1}`, `   User Name: ${x.user || '*not available*'}`, `   IP Address: ${x.from || '0.0.0.0'}`, '   Idle Time: 0', '   CT Call Handle: 0'));
  });
  const users = (c: CliCtx, only?: number) => {
    const l = [c.s, ...vtyList(c.topo, c.d.id).filter((x) => x !== c.s)];
    l.forEach((x, k) => {
      if (only !== undefined && only !== k + 1) return;
      c.out.push('--------------------------------------------------', `Unique id ${k + 1} is currently in use.`, 'Accounting:', '  log=0x18001', '  Events recorded :', '    CALL START', '    INTERIM START', '    INTERIM STOP', '  update method(s) :', '    NONE', '  update interval = 0', 'Authen:', `  service=LOGIN type=ASCII method=${ios(c).aaa?.login.default?.[0]?.toUpperCase() ?? 'LOCAL'}`, 'General:', `  Unique Id = ${String(k + 1).padStart(8, '0')}`, `  Session Id = ${String(k + 1).padStart(8, '0')}`, `  User Name = ${x.user || '(none)'}`);
    });
  };
  cmd('priv', 'show aaa user all', (c) => users(c));
  cmd('priv', 'show aaa user <num:n:1-4294967295>', (c, a) => users(c, Number(a.n)));
  cmd('config', 'tacacs-server host <ip:ip> single-connection [key] [<word:k>]', (c, a) => c.s.runAsConfig(`tacacs-server host ${str(a, 'ip')}${a.k ? ` key ${str(a, 'k')}` : ''}`, c.out));
  cmd('config', 'no tacacs-server host <ip:ip> <rest:x>', (c, a) => c.s.runAsConfig(`no tacacs-server host ${str(a, 'ip')}`, c.out));
  cmd('config', 'no radius-server host <ip:ip> <rest:x>', (c, a) => c.s.runAsConfig(`no radius-server host ${str(a, 'ip')}`, c.out));
  cmd('config', 'no {radius-server|tacacs-server}:w key <rest:x>', (c, a) => c.s.runAsConfig(`no ${str(a, 'w')} key`, c.out));
  cmd('config', 'radius-server host <ip:ip> auth-port <num:p:0-65535>', (c, a) => c.s.runAsConfig(`radius-server host ${str(a, 'ip')} auth-port ${a.p} acct-port 1646`, c.out));
  cmd('config', 'radius-server host <ip:ip> auth-port <num:p:0-65535> acct-port <num:q:0-65535> key {0|7}:t <word:k>', (c, a) => {
    c.s.runAsConfig(`radius-server host ${str(a, 'ip')} key ${str(a, 't') === '7' ? '7 ' : ''}${str(a, 'k')}`, c.out);
    c.s.runAsConfig(`radius-server host ${str(a, 'ip')} auth-port ${a.p} acct-port ${a.q}`, c.out);
  });
  cmd('config', 'radius-server host <ip:ip> auth-port <num:p:0-65535> key {0|7}:t <word:k>', (c, a) => {
    c.s.runAsConfig(`radius-server host ${str(a, 'ip')} key ${str(a, 't') === '7' ? '7 ' : ''}${str(a, 'k')}`, c.out);
    c.s.runAsConfig(`radius-server host ${str(a, 'ip')} auth-port ${a.p} acct-port 1646`, c.out);
  });
}

// ---------------------------------------------------------------------------
// VTP
// ---------------------------------------------------------------------------
function registerVtpMore(cmd: Reg) {
  cmd(EXEC, 'show vtp counters', (c) => {
    const st = getState(c.topo);
    const trunks = c.d.interfaces.filter((i) => st.oper.get(key(c.d.id, i.name))?.mode === 'trunk' && st.up.get(key(c.d.id, i.name))?.line && i.kind === 'eth');
    const from = c.d.runtime.vtpClear ?? c.d.runtime.boot ?? 0;
    const n = Math.floor((netTime(c.topo) - from) / 300000) * trunks.length;
    const rev = ios(c).vtpRev ?? 0;
    const [rx, tx] = ios(c).vtpDomain && trunks.length ? [n + rev, n + rev] : [0, 0];
    c.out.push('', 'VTP statistics:', `Summary advertisements received    : ${rx}`, `Subset advertisements received     : ${rx ? rev : 0}`, `Request advertisements received    : ${rx ? 1 : 0}`, `Summary advertisements transmitted : ${tx}`, `Subset advertisements transmitted  : ${tx ? rev : 0}`, `Request advertisements transmitted : ${tx ? 1 : 0}`, 'Number of config revision errors   : 0', 'Number of config digest errors     : 0', 'Number of V1 summary errors        : 0', '', '', 'VTP pruning statistics:', '', 'Trunk            Join Transmitted Join Received    Summary advts received from', '                                                   non-pruning-capable device', '---------------- ---------------- ---------------- ---------------------------', ...trunks.map((i) => `${pad(shortIfName(i.name), 17)}${pad(0, 17)}${pad(0, 17)}0`));
  }, { devs: SW });
  cmd('priv', 'clear vtp counters', (c) => void (c.d.runtime.vtpClear = netTime(c.topo)), { devs: SW });
  // a router keeps the VTP settings too; it has no trunk ports that could carry them
  cmd(EXEC, 'show vtp status', (c) => c.out.push('VTP Version                     : 2', 'Configuration Revision          : 0', 'Maximum VLANs supported locally : 36', `Number of existing VLANs        : ${Object.keys(ios(c).vlans).length + 4}`, 'VTP Operating Mode              : Server', `VTP Domain Name                 : ${ios(c).vtpDomain ?? ''}`, 'VTP Pruning Mode                : Disabled', 'VTP V2 Mode                     : Disabled', 'VTP Traps Generation            : Disabled'), { devs: L3 });
}

// ---------------------------------------------------------------------------
// auto secure
// ---------------------------------------------------------------------------
function registerAutoSecure(cmd: Reg) {
  cmd('priv', 'auto secure [{management|forwarding|no-interact|full}:w]', (c, a) => {
    const quick = str(a, 'w') === 'no-interact';
    c.out.push('                --- AutoSecure Configuration ---', '', '*** AutoSecure configuration enhances the security of', 'the router, but it will not make it absolutely resistant', 'to all security attacks ***', '', 'AutoSecure will modify the configuration of your device.', 'All configuration changes will be shown. For a detailed', 'explanation of how the configuration changes enhance security', 'and any possible side effects, please refer to Cisco.com for', 'Autosecure documentation.', 'At any prompt you may enter \'?\' for help.', 'Use ctrl-c to abort this session at any prompt.', '');
    const run = (x: Record<string, string>): string => {
      const o = c.s.d.ios!;
      const lines = ['no service finger', 'no service pad', 'no service udp-small-servers', 'no service tcp-small-servers', 'service password-encryption', 'service tcp-keepalives-in', 'service tcp-keepalives-out', 'no cdp run', 'no ip bootp server', 'no ip http server', 'no ip source-route', 'no ip gratuitous-arps'];
      if (x.banner) lines.push(`banner motd #${x.banner}#`);
      lines.push('security passwords min-length 6');
      if (x.secret) lines.push(`enable secret ${x.secret}`);
      if (x.pw) lines.push(`enable password ${x.pw}`);
      if (x.user) lines.push(`username ${x.user} password ${x.upw}`);
      lines.push('aaa new-model', 'aaa authentication login local_auth local', 'line con 0', ' login authentication local_auth', ' exec-timeout 5 0', ' transport output telnet', 'line aux 0', ' exec-timeout 10 0', 'line vty 0 4', ' login authentication local_auth', ...(x.host ? [' transport input ssh'] : [' transport input telnet']));
      if (x.block) lines.push(`login block-for ${x.block} attempts ${x.max} within ${x.within}`);
      if (x.host) lines.push(`hostname ${x.host}`, `ip domain-name ${x.domain}`, 'crypto key generate rsa general-keys modulus 1024', 'ip ssh time-out 60', 'ip ssh authentication-retries 2');
      for (const i of c.s.d.interfaces) if (i.kind === 'eth') lines.push(`interface ${i.name}`, ' no ip redirects', ' no ip proxy-arp', ' no ip unreachables', ' no ip directed-broadcast');
      if (x.outside) lines.push(`interface ${x.outside}`, ' ip verify unicast source reachable-via rx');
      const apply = () => {
        const out: string[] = [];
        for (const l of lines) c.s.runAsConfig(l.trim(), out);
        c.s.setMode('priv');
        const bad = out.filter((l) => /^%(?!.*(SSH-5|Generating|SYS-))/.test(l));
        return ['', 'Applying the config generated to running-config', 'The name for the keys will be: ' + (x.host ? `${x.host}.${x.domain}` : '(none)'), ...bad].join('\n');
      };
      const text = ['', 'This is the configuration generated:', '', ...lines, 'end', ''].join('\n');
      if (quick) return text + apply();
      askAll(c.s, [{ k: 'ok', q: '\nApply this configuration to running-config? [yes]: ', def: 'yes' }], (y) => (/^y/i.test(y.ok) ? apply() : 'Configuration not applied'));
      return text;
    };
    if (quick) return void c.out.push(run({}));
    const inet = (x: Record<string, string>) => /^y/i.test(x.net ?? '');
    askAll(c.s, [
      { k: 'net', q: 'Gathering information about the router for AutoSecure\n\nIs this router connected to internet? [no]: ', def: 'no' },
      { k: 'n', q: 'Enter the number of interfaces facing the internet [1]: ', def: '1', when: inet },
      { k: 'outside', q: `${S.showIpIntBrief(c.topo, c.d)}\nEnter the interface name that is facing the internet: `, when: inet, bad: (v) => (findIface(c.d, v) ? null : '% Invalid interface name') },
      { k: 'banner', q: 'Here is a sample Security Banner to be shown at every access to device. Modify it to suit your enterprise requirements.\n\nEnter the security banner (one line): ' },
      { k: 'secret', q: 'Enable secret is either not configured or is the same as enable password\nEnter the new enable secret: ', secret: true, bad: (v) => (v.length >= 6 ? null : '% Password too short - must be at least 6 characters') },
      { k: 'pw', q: 'Enter the new enable password: ', secret: true, bad: (v) => (v.length >= 6 ? null : '% Password too short - must be at least 6 characters') },
      { k: 'user', q: 'Configuration of local user database\nEnter the username: ', bad: (v) => (v ? null : '% Username is needed') },
      { k: 'upw', q: 'Enter the password: ', secret: true, bad: (v) => (v.length >= 6 ? null : '% Password too short - must be at least 6 characters') },
      { k: 'block', q: 'Configuring aaa local authentication\nSecuring device against Login Attacks\nConfigure the following parameters\n\nBlocking Period when Login Attack detected (seconds): ', def: '60', bad: (v) => (/^\d+$/.test(v) ? null : '% Invalid number') },
      { k: 'max', q: 'Maximum Login failures with the device: ', def: '3', bad: (v) => (/^\d+$/.test(v) ? null : '% Invalid number') },
      { k: 'within', q: 'Maximum time period for crossing the failed login attempts (seconds): ', def: '30', bad: (v) => (/^\d+$/.test(v) ? null : '% Invalid number') },
      { k: 'ssh', q: 'Configure SSH server? [yes]: ', def: 'yes' },
      { k: 'host', q: 'Enter the hostname: ', when: (x) => /^y/i.test(x.ssh) },
      { k: 'domain', q: 'Enter the domain-name: ', when: (x) => /^y/i.test(x.ssh), def: 'example.com' },
    ], run);
  }, { devs: 'router' });
}
