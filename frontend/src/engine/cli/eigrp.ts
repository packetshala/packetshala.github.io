// EIGRP CLI: router eigrp <asn>, network, passive-interface, show ip eigrp ...
import type { EigrpProcess, Iface } from '../types';
import type { Args } from './parser';
import type { CliCtx, Handler } from './ios';
import { findIface, shortIfName } from '../devices';
import { getState } from '../compute';
import { maskToPrefix } from '../ip';
import { eigrpDelay, type EigrpDev } from '../eigrp';

type Reg = (modes: string, pattern: string, handler: Handler, opts?: { devs?: string; approx?: boolean }) => void;
const RT = 'router,l3switch,firewall';
const EXEC = 'user,priv';
const str = (a: Args, k: string) => a[k] as string;
const bump = (c: CliCtx) => c.topo.rev++;
const pad = (s: string | number, n: number) => (String(s).length >= n ? String(s) + ' ' : String(s) + ' '.repeat(n - String(s).length));

function proc(c: CliCtx): EigrpProcess {
  const o = c.d.ios!;
  o.eigrp = o.eigrp || [];
  return o.eigrp.find((p) => p.asn === c.s.eigrpAsn) || o.eigrp[0];
}
function ed(c: CliCtx): EigrpDev | undefined {
  return getState(c.topo).eigrp?.get(c.d.id);
}

export function registerEigrp(cmd: Reg) {
  cmd('config', 'router eigrp <num:asn:1-65535>', (c, a) => {
    const o = c.d.ios!;
    o.eigrp = o.eigrp || [];
    const asn = Number(a.asn);
    if (o.eigrp.length && o.eigrp[0].asn !== asn) return void c.out.push(`% PacketShala simulates one EIGRP process per device; "router eigrp ${o.eigrp[0].asn}" already exists (remove it with "no router eigrp ${o.eigrp[0].asn}").`);
    if (!o.eigrp.length) o.eigrp.push({ asn, networks: [], passive: [], autoSummary: false });
    c.s.eigrpAsn = asn;
    c.s.setMode('eigrp');
    bump(c);
  }, { devs: RT });
  cmd('config', 'no router eigrp <num:asn:1-65535>', (c, a) => {
    c.d.ios!.eigrp = (c.d.ios!.eigrp || []).filter((p) => p.asn !== Number(a.asn));
    bump(c);
  }, { devs: RT });

  cmd('eigrp', 'network <ip:ip>', (c, a) => {
    const p = proc(c);
    if (!p.networks.some((n) => n.ip === str(a, 'ip') && !n.wildcard)) p.networks.push({ ip: str(a, 'ip') });
    bump(c);
  });
  cmd('eigrp', 'network <ip:ip> <ip:w>', (c, a) => {
    const p = proc(c);
    if (!p.networks.some((n) => n.ip === str(a, 'ip') && n.wildcard === str(a, 'w'))) p.networks.push({ ip: str(a, 'ip'), wildcard: str(a, 'w') });
    bump(c);
  });
  cmd('eigrp', 'no network <ip:ip>', (c, a) => {
    const p = proc(c);
    p.networks = p.networks.filter((n) => n.ip !== str(a, 'ip'));
    bump(c);
  });
  cmd('eigrp', 'no network <ip:ip> <ip:w>', (c, a) => {
    const p = proc(c);
    p.networks = p.networks.filter((n) => !(n.ip === str(a, 'ip') && n.wildcard === str(a, 'w')));
    bump(c);
  });
  cmd('eigrp', 'eigrp router-id <ip:rid>', (c, a) => {
    proc(c).routerId = str(a, 'rid');
    bump(c);
  });
  cmd('eigrp', 'no eigrp router-id', (c) => {
    proc(c).routerId = undefined;
    bump(c);
  });
  cmd('eigrp', 'passive-interface default', (c) => {
    Object.assign(proc(c), { passiveDefault: true, passive: [] });
    bump(c);
  });
  cmd('eigrp', 'no passive-interface default', (c) => {
    Object.assign(proc(c), { passiveDefault: false, passive: [] });
    bump(c);
  });
  const passive = (c: CliCtx, ifn: string, on: boolean) => {
    const i = findIface(c.d, ifn);
    if (!i) return void c.out.push('% Invalid interface');
    const p = proc(c);
    p.passive = p.passive.filter((x) => x !== i.name);
    if ((on && !p.passiveDefault) || (!on && p.passiveDefault)) p.passive.push(i.name);
    bump(c);
  };
  cmd('eigrp', 'passive-interface <if:if>', (c, a) => passive(c, str(a, 'if'), true));
  cmd('eigrp', 'no passive-interface <if:if>', (c, a) => passive(c, str(a, 'if'), false));
  cmd('eigrp', 'auto-summary', (c) => {
    proc(c).autoSummary = true;
    c.out.push('! PacketShala note: auto-summary is stored in the config but classful summarisation is not simulated (modern IOS default is "no auto-summary").');
    bump(c);
  }, { approx: true });
  cmd('eigrp', 'no auto-summary', (c) => {
    proc(c).autoSummary = false;
    bump(c);
  });
  cmd('eigrp', 'variance <num:v:1-128>', (c, a) => {
    proc(c).variance = Number(a.v);
    bump(c);
  });
  cmd('eigrp', 'no variance', (c) => {
    proc(c).variance = undefined;
    bump(c);
  });

  const IFM = 'if,subif,ifrange';
  const ifs = (c: CliCtx): Iface[] => c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);
  cmd(IFM, 'delay <num:d:1-16777215>', (c, a) => {
    for (const i of ifs(c)) i.delay = Number(a.d);
    bump(c);
  });
  cmd(IFM, 'no delay', (c) => {
    for (const i of ifs(c)) delete i.delay;
    bump(c);
  });

  // ---- show
  cmd(EXEC, 'show ip eigrp neighbors', (c) => {
    const e = ed(c);
    if (!e) return void c.out.push('% EIGRP is not configured on this device');
    c.out.push(`EIGRP-IPv4 Neighbors for AS(${e.asn})`, 'H   Address                 Interface              Hold Uptime   SRTT   RTO  Q  Seq', '                                                   (sec)         (ms)       Cnt Num');
    e.nbrs.forEach((n, i) => c.out.push(`${pad(i, 4)}${pad(n.ip, 24)}${pad(shortIfName(n.iface), 23)}${pad(13, 5)}00:05:12 ${pad(1, 7)}${pad(100, 5)}0  ${3 + i}`));
    for (const p of e.problems) c.out.push(`! ${p}`);
  }, { devs: RT });
  cmd(EXEC, 'show ip eigrp interfaces', (c) => {
    const e = ed(c);
    if (!e) return void c.out.push('% EIGRP is not configured on this device');
    c.out.push(`EIGRP-IPv4 Interfaces for AS(${e.asn})`, '                              Xmit Queue   PeerQ        Mean   Pacing Time   Multicast    Pending', 'Interface              Peers  Un/Reliable  Un/Reliable  SRTT   Un/Reliable   Flow Timer   Routes');
    for (const i of e.ifaces.filter((x) => !x.passive)) c.out.push(`${pad(shortIfName(i.iface), 23)}${pad(e.nbrs.filter((n) => n.iface === i.iface).length, 7)}0/0       0/0          1       0/0            50           0`);
  }, { devs: RT });
  cmd(EXEC, 'show ip eigrp topology', (c) => {
    const e = ed(c);
    if (!e) return void c.out.push('% EIGRP is not configured on this device');
    c.out.push(`EIGRP-IPv4 Topology Table for AS(${e.asn})/ID(${e.rid ?? '0.0.0.0'})`, 'Codes: P - Passive, A - Active, U - Update, Q - Query, R - Reply,', '       r - reply Status, s - sia Status', '');
    for (const t of e.topo) {
      const succ = t.paths.filter((p) => p.successor).length;
      c.out.push(`P ${t.prefix}/${maskToPrefix(t.mask)}, ${succ} successors, FD is ${t.fd}${t.ext && !t.origin ? ', external' : ''}`);
      for (const p of t.paths) c.out.push(t.connected ? `        via Connected, ${p.iface}` : t.origin ? `        via ${t.origin} (${p.metric}/0)${p.iface ? ', ' + p.iface : ''}` : `        via ${p.via} (${p.metric}/${p.rd}), ${p.iface}${p.successor ? '' : '   <- feasible successor'}`);
    }
  }, { devs: RT });
  cmd(EXEC, 'show ip eigrp topology all-links', (c) => c.s.runAsPriv('show ip eigrp topology', c.out), { devs: RT });
}

export function eigrpProtocolsText(c: { d: CliCtx['d']; topo: CliCtx['topo'] }): string[] {
  const p = c.d.ios?.eigrp?.[0];
  const e = getState(c.topo).eigrp?.get(c.d.id);
  if (!p || !e) return [];
  const L = [`Routing Protocol is "eigrp ${p.asn}"`, '  Outgoing update filter list for all interfaces is not set', '  Incoming update filter list for all interfaces is not set', '  Default networks flagged in outgoing updates', '  Default networks accepted from incoming updates', `  EIGRP-IPv4 Protocol for AS(${p.asn})`, '    Metric weight K1=1, K2=0, K3=1, K4=0, K5=0', `    Router-ID: ${e.rid ?? '0.0.0.0'}`, `  Maximum path: 4`, `  Maximum hopcount 100`, `  Redistributing: ${[`eigrp ${p.asn}`, ...(p.redist || []).map((x) => `${x.from}${x.id ? ' ' + x.id : ''}`)].join(', ')}`, `  Maximum metric variance ${p.variance ?? 1}`, '', `  ${p.autoSummary ? 'Automatic Summarization: enabled' : 'Automatic Summarization: disabled'}`, '  Routing for Networks:'];
  for (const n of p.networks) L.push(`    ${n.ip}${n.wildcard ? '/' + maskToPrefix(n.wildcard.split('.').map((x) => 255 - Number(x)).join('.')) : ''}`);
  const pas = e.ifaces.filter((i) => i.passive);
  if (pas.length) L.push('  Passive Interface(s):', ...pas.map((i) => `    ${i.iface}`));
  L.push('  Routing Information Sources:', '    Gateway         Distance      Last Update');
  for (const n of e.nbrs) L.push(`    ${pad(n.ip, 16)}${pad(p.distance?.[0] ?? 90, 14)}00:00:12`);
  const ds = p.distance ?? [90, 170];
  L.push(`  Distance: internal ${ds[0]} external ${ds[1]}`, ...e.problems.filter((x) => x.includes('redistribute')).map((x) => `! ${x}`));
  return L;
}

export { eigrpDelay };
