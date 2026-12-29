// Redistribution between routing protocols: which routes of the routing table a
// "redistribute" line takes, with which seed metric, and the filters used for it
// (route-map with ACL, prefix-list or tag).
import type { Device, DistList, EigrpSeed, PrefixListEntry, Redist, RouteSource, Topology } from './types';
import type { DerivedState, Route } from './compute';
import { eigrpDelay } from './eigrp';
import { findIface } from './devices';
import { evalAcl } from './acl';
import { inPrefix, ipToInt, maskToPrefix, networkOf } from './ip';

export interface ExtRoute {
  prefix: string;
  mask: string;
  metric: number;
  type?: 1 | 2; // OSPF external type
  seed?: EigrpSeed; // EIGRP: bandwidth, delay, reliability, load, MTU
  tag?: number;
  from: RouteSource;
}

export const SOURCE_NAME: Record<RouteSource, string> = { static: 'static', connected: 'connected', ospf: 'ospf', eigrp: 'eigrp', rip: 'rip', bgp: 'bgp' };

export function classfulBits(ip: string): number {
  const a = ipToInt(ip) >>> 24;
  return a < 128 ? 8 : a < 192 ? 16 : 24;
}

export function prefixListPermits(list: PrefixListEntry[] | undefined, prefix: string, mask: string): boolean {
  if (!list) return true; // a prefix list that does not exist permits everything
  const len = maskToPrefix(mask);
  for (const e of [...list].sort((a, b) => a.seq - b.seq)) {
    const base = maskToPrefix(e.mask);
    if (len < base || !inPrefix(prefix, networkOf(e.ip, e.mask), e.mask)) continue;
    const lo = e.ge ?? base;
    const hi = e.le ?? (e.ge !== undefined ? 32 : base);
    if (len < lo || len > hi) continue;
    return e.action === 'permit';
  }
  return false;
}

/** "distribute-list ACL in|out [IF]", "distribute-list prefix NAME in|out": may this route pass? */
export function distAllows(d: Device, list: DistList[] | undefined, dir: 'in' | 'out', iface: string | undefined, prefix: string, mask: string): boolean {
  for (const x of list ?? []) {
    if (x.dir !== dir || (x.iface && x.iface !== iface)) continue;
    if (x.prefix) {
      if (!prefixListPermits(d.ios?.prefixLists?.[x.prefix], prefix, mask)) return false;
    } else if (!evalAcl(d.ios!.acls, x.acl, { src: prefix, dst: mask, proto: 'icmp', ttl: 1 }, false).permit) return false;
  }
  return true;
}

export interface MapResult {
  permit: boolean;
  metric?: number;
  tag?: number;
  type?: 1 | 2;
}

/** run a route through a route-map (first matching entry wins, no match = denied) */
export function runRouteMap(d: Device, name: string, r: { prefix: string; mask: string; tag?: number }): MapResult {
  const map = d.ios?.routeMaps?.[name];
  if (!map?.length) return { permit: false };
  for (const e of [...map].sort((a, b) => a.seq - b.seq)) {
    if (e.acls?.length && !e.acls.some((a) => evalAcl(d.ios!.acls, a, { src: r.prefix, dst: r.mask, proto: 'icmp', ttl: 1 }, false).permit)) continue;
    if (e.lists?.length && !e.lists.some((l) => prefixListPermits(d.ios!.prefixLists?.[l], r.prefix, r.mask))) continue;
    if (e.tags?.length && !(r.tag !== undefined && e.tags.includes(r.tag))) continue;
    return { permit: e.action === 'permit', metric: e.setMetric, tag: e.setTag, type: e.setType };
  }
  return { permit: false };
}

/** the routes of the routing table that belong to one source of "redistribute" */
export function routesFrom(st: DerivedState, d: Device, from: RouteSource): Route[] {
  const rib = (st.routes.get(d.id) || []).filter((r) => !r.hidden);
  const conn = (names: string[]) => rib.filter((r) => r.code === 'C' && names.includes(r.nh[0].iface!));
  const real = (r: Route) => r.nh[0]?.iface !== 'Null0';
  switch (from) {
    case 'connected':
      return rib.filter((r) => r.code === 'C');
    case 'static':
      return rib.filter((r) => r.code === 'S' || r.code === 'S*');
    case 'ospf':
      return [...rib.filter((r) => r.code.startsWith('O') && real(r)), ...conn((st.ospf.get(d.id)?.ifaces || []).map((i) => i.iface))];
    case 'eigrp':
      return [...rib.filter((r) => r.code.startsWith('D') && real(r)), ...conn((st.eigrp?.get(d.id)?.ifaces || []).map((i) => i.iface))];
    case 'rip':
      return [...rib.filter((r) => r.code.startsWith('R')), ...conn((st.rip?.get(d.id)?.ifaces || []).map((i) => i.iface))];
    case 'bgp':
      return rib.filter((r) => r.code.startsWith('B') && !r.ibgp);
  }
}

function sourceId(d: Device, from: RouteSource): number | undefined {
  if (from === 'ospf') return d.ios?.ospf[0]?.pid;
  if (from === 'eigrp') return d.ios?.eigrp?.[0]?.asn;
  if (from === 'bgp') return d.ios?.bgp?.asn;
  if (from === 'rip') return d.ios?.rip ? 0 : undefined;
  return 0;
}

export interface SeedDefaults {
  into: 'ospf' | 'eigrp' | 'rip' | 'bgp';
  metric?: number; // "default-metric"
  seed?: EigrpSeed;
}

/** external routes that the "redistribute" lines of one routing process produce, and what is wrong with them */
export function redistributed(topo: Topology, st: DerivedState, d: Device, list: Redist[], o: SeedDefaults): { routes: ExtRoute[]; notes: string[] } {
  void topo;
  const out = new Map<string, ExtRoute>();
  const notes: string[] = [];
  const into = o.into;
  for (const r of list) {
    const label = `redistribute ${r.from}${r.id ? ' ' + r.id : ''}`;
    const id = sourceId(d, r.from);
    if (id === undefined || (r.id !== undefined && r.id !== id)) {
      notes.push(`"${label}" on ${d.name} takes nothing: ${id === undefined ? `${r.from.toUpperCase()} does not run on this router` : `the number is wrong, this router runs ${r.from} ${id}`}`);
      continue;
    }
    if (r.map && !d.ios?.routeMaps?.[r.map]?.length) {
      notes.push(`"${label} route-map ${r.map}" on ${d.name} takes nothing: the route-map ${r.map} does not exist`);
      continue;
    }
    const src = routesFrom(st, d, r.from);
    let classless = 0;
    let noMetric = false;
    // connected networks that the protocol announces itself are not external routes as well
    const own0 = new Set((into === 'bgp' ? [] : (st[into]?.get(d.id)?.ifaces || [])).map((i: { iface: string }) => i.iface));
    for (const x of src) {
      if (r.from === 'connected' && own0.has(x.nh[0]?.iface ?? '')) continue;
      const isDefault = x.mask === '0.0.0.0';
      if (isDefault && (into === 'ospf' || into === 'bgp')) continue; // needs "default-information originate"
      if (into === 'ospf' && !r.subnets && maskToPrefix(x.mask) !== classfulBits(x.prefix)) {
        classless++;
        continue;
      }
      const m: MapResult = r.map ? runRouteMap(d, r.map, x) : { permit: true };
      if (!m.permit) continue;
      const e: ExtRoute = { prefix: x.prefix, mask: x.mask, metric: 0, from: r.from, tag: m.tag ?? r.tag ?? x.tag };
      const own = r.from === 'connected' || r.from === 'static';
      if (into === 'ospf') {
        e.metric = m.metric ?? r.metric ?? o.metric ?? (r.from === 'bgp' ? 1 : 20);
        e.type = m.type ?? r.metricType ?? 2;
      } else if (into === 'rip') {
        const v = m.metric ?? r.metric ?? o.metric ?? (own ? 1 : undefined);
        if (v === undefined) {
          noMetric = true;
          continue;
        }
        if (v > 15) continue;
        e.metric = Math.max(1, v);
      } else if (into === 'eigrp') {
        let seed = r.seed ?? o.seed;
        if (!seed && (own || x.code === 'C')) {
          const i = x.nh[0]?.iface ? findIface(d, x.nh[0].iface) : undefined;
          seed = i ? [i.bandwidth || 100000, Math.max(1, Math.round(eigrpDelay(i) / 10)), 255, 1, 1500] : [1000000, 1, 255, 1, 1500];
          if (!own) seed = undefined;
        }
        if (!seed) {
          noMetric = true;
          continue;
        }
        e.seed = seed;
      } else e.metric = m.metric ?? r.metric ?? o.metric ?? x.metric;
      const k = `${x.prefix}/${x.mask}`;
      if (!out.has(k)) out.set(k, e);
    }
    if (classless) notes.push(`"${label}" on ${d.name} has no "subnets" keyword: OSPF takes only classful networks, ${classless} subnet${classless > 1 ? 's are' : ' is'} left out`);
    if (noMetric) notes.push(`"${label}" on ${d.name} has no metric: ${into.toUpperCase()} treats these routes as unreachable - add "metric ${into === 'rip' ? '2' : '10000 100 255 1 1500'}" or "default-metric"`);
  }
  return { routes: [...out.values()], notes };
}

export function sameExt(a: ExtRoute[] | undefined, b: ExtRoute[]): boolean {
  const t = (l: ExtRoute[]) => l.map((e) => `${e.prefix}/${e.mask}|${e.metric}|${e.type ?? ''}|${e.seed ?? ''}|${e.tag ?? ''}`).sort().join(';');
  return t(a || []) === t(b);
}
