// OSPF for IPv4: the link state database, neighbours in detail, and the forms with a process and an area.
import type { Device, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { showBorderRouters, showVirtualLinks } from './routing';
import { showOspfInterface } from './ccna2';
import * as S from './show';
import { getState, type OspfDev, type OspfNbr } from '../compute';
import { findIface } from '../devices';
import { ipToInt, maskToPrefix, networkOf } from '../ip';
import { hms, holdLeft, nbrAge } from '../ages';
import { netTime } from '../time';

const RT = 'router,l3switch,firewall';
const EXEC = 'user,priv';
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const str = (a: Args, k: string) => a[k] as string;

type LsaType = 'router' | 'network' | 'summary' | 'asbr-summary' | 'nssa-external' | 'external';
interface Lsa {
  type: LsaType;
  area?: number;
  id: string;
  adv: string;
  age: number;
  seq: string;
  ck: string;
  mask?: string;
  metric?: number;
  mtype?: 1 | 2;
  tag?: number;
  links?: string[][]; // router LSA: lines of every link
  members?: string[]; // network LSA: attached routers
  flags?: string[];
}
const ck = (s: string) => {
  let h = 0x1234;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) & 0xffff;
  return `0x00${h.toString(16).toUpperCase().padStart(4, '0')}`;
};
const isFull = (n: { state: string }) => n.state.startsWith('FULL');

/** the database of one router: the areas it is in, and the external routes */
export function lsdb(topo: Topology, d: Device): Lsa[] {
  const st = getState(topo);
  const me = st.ospf.get(d.id);
  if (!me) return [];
  const out: Lsa[] = [];
  // an LSA is sent again every 30 minutes
  const make = (type: LsaType, id: string, adv: string, more: Partial<Lsa> = {}): Lsa => {
    const age = Math.floor(netTime(topo) / 1000 + (ck(id + adv).split('').reduce((n, c) => n + c.charCodeAt(0), 0) * 13) % 600) % 1800;
    const n = 2 + Math.floor(netTime(topo) / 1800000);
    return { type, id, adv, age, seq: `0x8000${(n + (type === 'router' ? 2 : 0)).toString(16).toUpperCase().padStart(4, '0')}`, ck: ck(type + id + adv), ...more };
  };
  const areas = [...new Set(me.ifaces.map((i) => i.area))].sort((a, b) => a - b);
  const cfg = (x: Device, a: number) => x.ios?.ospf[0]?.areas?.find((y) => y.id === a);
  for (const area of areas) {
    // routers of this area that are reachable over FULL adjacencies
    const seen = new Set([d.id]);
    const queue = [d.id];
    while (queue.length) {
      const x = st.ospf.get(queue.shift()!);
      for (const n of x?.nbrs || []) {
        if (!isFull(n) || x!.ifaces.find((i) => i.iface === n.iface)?.area !== area || seen.has(n.dev)) continue;
        seen.add(n.dev);
        queue.push(n.dev);
      }
    }
    const routers = [...seen].map((id) => ({ id, od: st.ospf.get(id)! })).filter((r) => r.od?.rid).sort((a, b) => ipToInt(a.od.rid!) - ipToInt(b.od.rid!));
    const nets: Lsa[] = [];
    for (const r of routers) {
      const links: string[][] = [];
      const add = (kind: string, a: [string, string], b: [string, string], cost: number) => links.push([`    Link connected to: ${kind}`, `     (Link ID) ${a[0]}: ${a[1]}`, `     (Link Data) ${b[0]}: ${b[1]}`, '      Number of MTID metrics: 0', `       TOS 0 Metrics: ${cost}`]);
      for (const i of r.od.ifaces.filter((x) => x.area === area)) {
        const nb = r.od.nbrs.filter((n) => n.iface === i.iface && isFull(n));
        const stub = () => add('a Stub Network', ['Network/subnet number', i.loopback && !i.serial ? i.ip : networkOf(i.ip, i.mask)], ['Network Mask', i.loopback && !i.serial ? '255.255.255.255' : i.mask], i.cost);
        if (i.serial && nb.length) {
          for (const n of nb) add('another Router (point-to-point)', ['Neighboring Router ID', n.rid], ['Router Interface address', i.ip], i.cost);
          stub();
        } else if (!i.serial && nb.length && i.dr) add('a Transit Network', ['Designated Router address', i.dr], ['Router Interface address', i.ip], i.cost);
        else stub();
        if (!i.serial && !i.loopback && i.role === 'DR' && nb.length) nets.push(make('network', i.ip, r.od.rid!, { area, mask: i.mask, members: [r.od.rid!, ...nb.map((n) => n.rid)] }));
      }
      for (const v of area === 0 ? r.od.vlinks ?? [] : []) if (v.up) add('a Virtual Link', ['Neighboring Router ID', v.rid], ['Router Interface address', v.nh?.[0]?.ip ?? '0.0.0.0'], v.cost ?? 1);
      out.push(make('router', r.od.rid!, r.od.rid!, { area, links, flags: [...(r.od.abr ? ['Area Border Router'] : []), ...(r.od.asbr ? ['AS Boundary Router'] : [])] }));
    }
    out.push(...nets);
    const db = st.ospfDb;
    if (!db) continue;
    for (const x of db.sum.get(area) || []) out.push(make('summary', x.prefix, x.adv, { area, mask: x.mask, metric: x.cost }));
    for (const x of db.asbr.get(area) || []) out.push(make('asbr-summary', x.id, x.adv, { area, mask: '0.0.0.0', metric: x.cost }));
    for (const x of db.nssa.get(area) || []) out.push(make('nssa-external', x.prefix, x.adv, { area, mask: x.mask, metric: x.metric, mtype: x.type, tag: x.tag }));
  }
  if (areas.some((a) => !cfg(d, a)?.type)) for (const x of st.ospfDb?.ext ?? []) out.push(make('external', x.prefix, x.adv, { mask: x.mask, metric: x.metric, mtype: x.type, tag: x.tag }));
  return out;
}

const TITLE: Record<LsaType, string> = { router: 'Router Link States', network: 'Net Link States', summary: 'Summary Net Link States', 'asbr-summary': 'Summary ASB Link States', 'nssa-external': 'Type-7 AS External Link States', external: 'Type-5 AS External Link States' };
const LS: Record<LsaType, string> = { router: 'Router Links', network: 'Network Links', summary: 'Summary Links(Network)', 'asbr-summary': 'Summary Links(AS Boundary Router)', 'nssa-external': 'AS External Link', external: 'AS External Link' };
const ORDER = Object.keys(TITLE) as LsaType[];

export function showOspfDatabase(topo: Topology, d: Device, f: { area?: number; type?: LsaType; adv?: string; id?: string } = {}): string {
  const me = getState(topo).ospf.get(d.id);
  if (!me) return '% OSPF is not configured on this device';
  const L = [`            OSPF Router with ID (${me.rid ?? '0.0.0.0'}) (Process ID ${me.pid})`];
  const all = lsdb(topo, d).filter((x) => (f.area === undefined || x.area === f.area) && (!f.type || x.type === f.type) && (!f.adv || x.adv === f.adv) && (!f.id || x.id === f.id));
  const groups = new Map<string, Lsa[]>();
  for (const x of all) groups.set(`${x.area ?? 'x'}|${x.type}`, [...(groups.get(`${x.area ?? 'x'}|${x.type}`) ?? []), x]);
  const rank = (k: string) => (k.startsWith('x|') ? 1e9 : Number(k.split('|')[0])) * 10 + ORDER.indexOf(k.split('|')[1] as LsaType);
  for (const [k, l] of [...groups].sort((a, b) => rank(a[0]) - rank(b[0]))) {
    const type = l[0].type;
    L.push('', `                ${TITLE[type]}${l[0].area === undefined ? '' : ` (Area ${l[0].area})`}`, '');
    if (f.type) {
      for (const x of l) L.push(...lsaText(x), '');
      continue;
    }
    L.push(`Link ID         ADV Router      Age         Seq#       Checksum${type === 'router' ? ' Link count' : type.endsWith('external') ? ' Tag' : ''}`);
    for (const x of l) L.push(`${pad(x.id, 16)}${pad(x.adv, 16)}${pad(x.age, 12)}${x.seq} ${x.ck}${type === 'router' ? ` ${x.links!.length}` : type.endsWith('external') ? ` ${x.tag ?? 0}` : ''}`);
  }
  return L.join('\n');
}
function lsaText(x: Lsa): string[] {
  const L = [`  LS age: ${x.age}`, `  Options: (No TOS-capability, ${x.type === 'nssa-external' ? 'Type 7/5 translation, ' : ''}DC${x.type.endsWith('external') ? ', Upward' : ''})`, `  LS Type: ${LS[x.type]}`, `  Link State ID: ${x.id}${x.type === 'network' ? ' (address of Designated Router)' : x.type === 'summary' ? ' (summary Network Number)' : x.type === 'asbr-summary' ? ' (AS Boundary Router address)' : x.type === 'router' ? '' : ' (External Network Number )'}`, `  Advertising Router: ${x.adv}`, `  LS Seq Number: ${x.seq.slice(2)}`, `  Checksum: ${x.ck.replace('0x00', '0x')}`, `  Length: ${x.type === 'router' ? 24 + x.links!.length * 12 : x.type === 'network' ? 24 + x.members!.length * 4 : x.type.endsWith('external') ? 36 : 28}`];
  if (x.type === 'router') {
    L.push(...x.flags!.map((y) => `  ${y}`), `  Number of Links: ${x.links!.length}`);
    for (const l of x.links!) L.push('', ...l);
    return L;
  }
  L.push(`  Network Mask: /${maskToPrefix(x.mask!)}`);
  if (x.type === 'network') return [...L, ...x.members!.map((m) => `        Attached Router: ${m}`)];
  if (x.type === 'summary' || x.type === 'asbr-summary') return [...L, `        MTID: 0         Metric: ${x.metric}`];
  return [...L, `        Metric Type: ${x.mtype} (${x.mtype === 1 ? 'Comparable directly to link state metric' : 'Larger than any link state path'})`, '        MTID: 0', `        Metric: ${x.metric}`, '        Forward Address: 0.0.0.0', `        External Route Tag: ${x.tag ?? 0}`];
}
function databaseSummary(topo: Topology, d: Device): string {
  const me = getState(topo).ospf.get(d.id);
  if (!me) return '% OSPF is not configured on this device';
  const all = lsdb(topo, d);
  const n = (t: LsaType, a?: number) => all.filter((x) => x.type === t && (a === undefined || x.area === a)).length;
  const L = [`            OSPF Router with ID (${me.rid ?? '0.0.0.0'}) (Process ID ${me.pid})`];
  for (const a of [...new Set(me.ifaces.map((i) => i.area))].sort((x, y) => x - y)) {
    L.push('', `Area ${a} database summary`, '  LSA Type      Count    Delete   Maxage');
    const rows: [string, number][] = [['Router', n('router', a)], ['Network', n('network', a)], ['Summary Net', n('summary', a)], ['Summary ASBR', n('asbr-summary', a)], ['Type-7 Ext', n('nssa-external', a)]];
    for (const [w, c] of rows) L.push(`  ${pad(w, 14)}${pad(c, 9)}0        0`);
    L.push(`  ${pad('Subtotal', 14)}${pad(rows.reduce((s, r) => s + r[1], 0), 9)}0        0`);
  }
  L.push('', `Process ${me.pid} database summary`, '  LSA Type      Count    Delete   Maxage', ...ORDER.map((t) => `  ${pad({ router: 'Router', network: 'Network', summary: 'Summary Net', 'asbr-summary': 'Summary ASBR', 'nssa-external': 'Type-7 Ext', external: 'Type-5 Ext' }[t], 14)}${pad(n(t), 9)}0        0`), `  ${pad('Total', 14)}${pad(all.length, 9)}0        0`);
  return L.join('\n');
}

function neighborDetail(topo: Topology, d: Device, od: OspfDev, list: OspfNbr[]): string {
  const L: string[] = [];
  for (const n of list) {
    const oi = od.ifaces.find((x) => x.iface === n.iface)!;
    const st = n.state.split('/')[0];
    L.push(` Neighbor ${n.rid}, interface address ${n.ip}`, `    In the area ${oi.area} via interface ${n.iface}`, `    Neighbor priority is ${oi.serial ? 0 : n.prio}, State is ${st}, ${st === 'FULL' ? 6 : st === '2WAY' ? 2 : 3} state changes`, `    DR is ${oi.serial ? '0.0.0.0' : oi.dr ?? '0.0.0.0'} BDR is ${oi.serial ? '0.0.0.0' : oi.bdr ?? '0.0.0.0'}`, '    Options is 0x12 in Hello (E-bit, L-bit)', '    Options is 0x52 in DBD (E-bit, L-bit, O-bit)', '    LLS Options is 0x1 (LR)', `    Dead timer due in ${hms(holdLeft(topo, d, oi.dead, oi.hello, n.ip))}`, `    Neighbor is up for ${nbrAge(topo, d, `ospf|${n.iface}|${n.rid}`)}`, `    Index 1/1, retransmission queue length 0, number of retransmission 0`, '    First 0x0(0)/0x0(0) Next 0x0(0)/0x0(0)', '    Last retransmission scan length is 0, maximum is 0', '    Last retransmission scan time is 0 msec, maximum is 0 msec');
  }
  return L.join('\n');
}

export function registerOspfShow(cmd: Reg) {
  // "show ip ospf 1 0 database": the process and the area may be left out
  for (const pre of ['', '<num:pid:1-65535> ', '<num:pid:1-65535> <num:area:0-4294967295> ', '<num:pid:1-65535> <ip:areaip> ']) {
    const show = (tail: string, f: (c: CliCtx, a: Args, area?: number) => string) =>
      cmd(EXEC, `show ip ospf ${pre}${tail}`.trim(), (c, a) => {
        const od = getState(c.topo).ospf.get(c.d.id);
        if (a.pid !== undefined && od?.pid !== Number(a.pid)) return void c.out.push(`%OSPF: No router process ${a.pid}`);
        const area = a.area !== undefined ? Number(a.area) : a.areaip ? ipToInt(str(a, 'areaip')) : undefined;
        if (area !== undefined && !od?.ifaces.some((i) => i.area === area)) return void c.out.push(`%OSPF: Area ${area} is not configured on this router`);
        c.out.push(f(c, a, area));
      }, { devs: RT });
    if (!pre.includes('area')) show('', (c) => S.showOspf(c.topo, c.d));
    show('database', (c, _a, area) => showOspfDatabase(c.topo, c.d, { area }));
    const types = '{router|network|summary|asbr-summary|external|nssa-external}:t';
    show(`database ${types}`, (c, a, area) => showOspfDatabase(c.topo, c.d, { area, type: str(a, 't') as LsaType }));
    show(`database ${types} <ip:id>`, (c, a, area) => showOspfDatabase(c.topo, c.d, { area, type: str(a, 't') as LsaType, id: str(a, 'id') }));
    show(`database ${types} adv-router <ip:adv>`, (c, a, area) => showOspfDatabase(c.topo, c.d, { area, type: str(a, 't') as LsaType, adv: str(a, 'adv') }));
    show(`database ${types} self-originate`, (c, a, area) => showOspfDatabase(c.topo, c.d, { area, type: str(a, 't') as LsaType, adv: getState(c.topo).ospf.get(c.d.id)?.rid }));
    show('database adv-router <ip:adv>', (c, a, area) => showOspfDatabase(c.topo, c.d, { area, adv: str(a, 'adv') }));
    show('database self-originate', (c, _a, area) => showOspfDatabase(c.topo, c.d, { area, adv: getState(c.topo).ospf.get(c.d.id)?.rid }));
    show('database database-summary', (c) => databaseSummary(c.topo, c.d));
    show('interface', (c) => showOspfInterface(c.topo, c.d));
    show('interface brief', (c) => S.showOspfIntBrief(c.topo, c.d));
    show('interface <if:if>', (c, a) => showOspfInterface(c.topo, c.d, findIface(c.d, str(a, 'if'))?.name ?? '-') || '%OSPF: OSPF not enabled on this interface');
    const nbr = (c: CliCtx, a: Args, detail: boolean) => {
      const od = getState(c.topo).ospf.get(c.d.id);
      if (!od) return '';
      const only = a.if ? findIface(c.d, str(a, 'if'))?.name ?? '-' : undefined;
      if (!detail) return S.showOspfNeighbor(c.topo, c.d, only);
      return neighborDetail(c.topo, c.d, od, od.nbrs.filter((n) => (!only || n.iface === only) && (!a.rid || n.rid === a.rid)));
    };
    show('neighbor', (c, a) => nbr(c, a, false));
    show('neighbor detail', (c, a) => nbr(c, a, true));
    show('neighbor <if:if>', (c, a) => nbr(c, a, false));
    show('neighbor <if:if> detail', (c, a) => nbr(c, a, true));
    show('neighbor <ip:rid> [detail]', (c, a) => nbr(c, a, true));
    show('virtual-links', (c) => showVirtualLinks(c.topo, c.d));
    if (!pre.includes('area')) show('border-routers', (c) => showBorderRouters(c.topo, c.d));
  }
  cmd(EXEC, 'show ip ospf traffic', (c) => {
    const od = getState(c.topo).ospf.get(c.d.id);
    if (!od) return;
    const up = (netTime(c.topo) - (c.d.runtime.boot ?? 0)) / 1000;
    const hello = od.ifaces.filter((i) => !i.passive && !i.loopback).reduce((n, i) => n + Math.floor(up / i.hello) + 1, 0);
    const got = od.nbrs.reduce((n, x) => n + Math.floor(up / (od.ifaces.find((i) => i.iface === x.iface)?.hello ?? 10)) + 1, 0);
    c.out.push('OSPF statistics:', `  Last clearing of OSPF traffic counters never`, `  Rcvd: ${got + od.nbrs.length * 7} total, 0 checksum errors`, `        ${got} hello, ${od.nbrs.length * 3} database desc, ${od.nbrs.length} link state req`, `        ${od.nbrs.length * 2} link state updates, ${od.nbrs.length} link state acks`, `  Sent: ${hello + od.nbrs.length * 7} total`, `        ${hello} hello, ${od.nbrs.length * 3} database desc, ${od.nbrs.length} link state req`, `        ${od.nbrs.length * 2} link state updates, ${od.nbrs.length} link state acks`);
  }, { devs: RT });
}
