// EIGRP (classic metric): internal routes and external routes (redistribution).
// Neighbours form between EIGRP-enabled, non-passive interfaces in the same
// subnet and the same AS. Routes are computed distance-vector style until the
// tables stop changing, which gives the converged successor (and feasible
// successor) set DUAL would reach. Metric = 256 * (10^7 / min BW kbps + sum delay / 10).
import type { Device, EigrpProcess, Iface, Topology } from './types';
import type { DerivedState, Route } from './compute';
import type { ExtRoute } from './redist';
import { findIface, isL3Iface } from './devices';
import { inPrefix, ipToInt, maskToPrefix, networkOf, wildMatch } from './ip';
import { evalAcl } from './acl';
import { key, l3Peers } from './l2';

export interface EigrpIf {
  iface: string;
  ip: string;
  mask: string;
  passive: boolean;
  bw: number; // kbps
  delay: number; // microseconds
}
export interface EigrpNbr {
  ip: string;
  iface: string;
  dev: string;
  peerIface: string;
  rid?: string;
}
export interface EigrpTopoEntry {
  prefix: string;
  mask: string;
  fd: number;
  paths: { via?: string; iface: string; metric: number; rd: number; successor: boolean; feasible: boolean }[];
  connected?: boolean;
  ext?: boolean; // external route (redistributed)
  origin?: string; // "Redistributed", "Summary"
}
export interface EigrpDev {
  asn: number;
  rid?: string;
  ifaces: EigrpIf[];
  nbrs: EigrpNbr[];
  topo: EigrpTopoEntry[];
  problems: string[];
  adjProblems?: string[];
}

/** default interface delay in microseconds (Cisco defaults) */
export function eigrpDelay(i: Iface): number {
  if (i.delay) return i.delay * 10; // "delay" command is in tens of microseconds
  if (i.kind === 'loopback') return 5000;
  if (i.kind === 'serial') return 20000;
  if (i.kind === 'tunnel') return 50000;
  const bw = i.bandwidth || 100000;
  if (bw >= 1000000) return 10;
  if (bw >= 100000) return 100;
  return 1000;
}

export function eigrpMetric(minBw: number, sumDelay: number): number {
  return 256 * (Math.floor(10000000 / Math.max(1, minBw)) + Math.floor(sumDelay / 10));
}

function classfulMask(ip: string): string {
  const a = ipToInt(ip) >>> 24;
  return a < 128 ? '255.0.0.0' : a < 192 ? '255.255.0.0' : '255.255.255.0';
}
function wildOfMask(m: string) {
  const n = ~ipToInt(m) >>> 0;
  return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
}

export function eigrpMatch(p: EigrpProcess, ip: string): boolean {
  return p.networks.some((n) => wildMatch(ip, n.ip, n.wildcard ?? wildOfMask(classfulMask(n.ip))));
}

export function eigrpProc(d: Device): EigrpProcess | undefined {
  return d.ios?.eigrp?.[0];
}

/** EIGRP interfaces and neighbours */
export function eigrpAdjacency(topo: Topology, st: DerivedState, routerOk: (d: Device) => boolean) {
  const res = new Map<string, EigrpDev>();
  st.eigrp = res;
  const devs = Object.values(topo.devices).filter((d) => routerOk(d) && eigrpProc(d));
  for (const d of devs) {
    const p = eigrpProc(d)!;
    const ed: EigrpDev = { asn: p.asn, ifaces: [], nbrs: [], topo: [], problems: [] };
    for (const i of d.interfaces) {
      if (!i.ip || !i.mask || !st.up.get(key(d.id, i.name))?.proto || !isL3Iface(d, i)) continue;
      if (!eigrpMatch(p, i.ip)) continue;
      const listed = p.passive.includes(i.name);
      ed.ifaces.push({ iface: i.name, ip: i.ip, mask: i.mask, passive: p.passiveDefault ? !listed : listed, bw: i.bandwidth || 100000, delay: eigrpDelay(i) });
    }
    if (p.routerId) ed.rid = p.routerId;
    else {
      const pick = (l: string[]) => l.sort((a, b) => ipToInt(b) - ipToInt(a))[0];
      const loops = d.interfaces.filter((i) => i.kind === 'loopback' && i.ip && !i.shutdown).map((i) => i.ip!);
      ed.rid = loops.length ? pick(loops) : pick(d.interfaces.filter((i) => i.ip && i.kind !== 'tunnel' && st.up.get(key(d.id, i.name))?.proto).map((i) => i.ip!));
    }
    res.set(d.id, ed);
  }

  // neighbours
  const helloPkt = (src: string) => ({ src, dst: '224.0.0.10', proto: 'eigrp' as const, ttl: 1 });
  for (const d of devs) {
    const ed = res.get(d.id)!;
    for (const ei of ed.ifaces) {
      const self = findIface(d, ei.iface)!;
      if (ei.passive || self.kind === 'loopback') continue;
      for (const c of l3Peers(topo, st, d.id, self).map((e) => ({ dev: topo.devices[e.device], iface: e.iface }))) {
        if (c.dev.id === d.id) continue;
        const ped = res.get(c.dev.id);
        const pIf = findIface(c.dev, c.iface);
        const tag = `${d.name} ${ei.iface} <-> ${c.dev.name} ${c.iface}`;
        if (!ped) continue;
        const pei = ped.ifaces.find((x) => x.iface === c.iface);
        if (!pei) continue;
        if (pei.passive) continue;
        if (ped.asn !== ed.asn) {
          ed.problems.push(`${tag}: AS number mismatch (AS ${ed.asn} vs AS ${ped.asn}) - EIGRP neighbours must use the same AS`);
          continue;
        }
        if (networkOf(ei.ip, ei.mask) !== networkOf(pei.ip, ei.mask)) {
          ed.problems.push(`%DUAL-6-NBRINFO: ${tag}: neighbor ${pei.ip} is not on common subnet`);
          continue;
        }
        const myIf = findIface(d, ei.iface)!;
        if (!evalAcl(d.ios!.acls, myIf.aclIn, helloPkt(pei.ip), false).permit || !evalAcl(c.dev.ios!.acls, pIf?.aclIn, helloPkt(ei.ip), false).permit) {
          ed.problems.push(`${tag}: EIGRP hellos blocked by an inbound ACL`);
          continue;
        }
        ed.nbrs.push({ ip: pei.ip, iface: ei.iface, dev: c.dev.id, peerIface: c.iface, rid: ped.rid });
      }
    }
  }
  // only keep two-way adjacencies
  for (const [id, ed] of res) ed.nbrs = ed.nbrs.filter((n) => res.get(n.dev)?.nbrs.some((m) => m.dev === id && m.iface === n.peerIface));

  for (const ed of res.values()) ed.adjProblems = [...ed.problems];
}

/**
 * Distance vector calculation. ext: routes redistributed into EIGRP per device.
 * usable: false when the routing table of a device uses a better source for this network
 * (then EIGRP does not announce it to its neighbours).
 */
export function eigrpRoutes(topo: Topology, st: DerivedState, ext: Map<string, ExtRoute[]>, usable?: (dev: string, k: string, ad: number, code: string) => boolean): Map<string, Route[]> {
  const out = new Map<string, Route[]>();
  const res = st.eigrp!;
  type Ent = { bw: number; delay: number; metric: number; ext?: boolean; tag?: number; own?: 'connected' | 'redist' | 'summary' };
  const better = (a: { ext?: boolean; metric: number }, b: { ext?: boolean; metric: number } | undefined) => !b || (!!a.ext !== !!b.ext ? !a.ext : a.metric < b.metric);
  const tables = new Map<string, Map<string, Ent>>();
  for (const [id, ed] of res) {
    ed.problems = [...(ed.adjProblems || [])];
    ed.topo = [];
    const t = new Map<string, Ent>();
    for (const ei of ed.ifaces) {
      const k = `${networkOf(ei.ip, ei.mask)}/${ei.mask}`;
      const e: Ent = { bw: ei.bw, delay: ei.delay, metric: eigrpMetric(ei.bw, ei.delay), own: 'connected' };
      if (better(e, t.get(k))) t.set(k, e);
    }
    for (const x of ext.get(id) || []) {
      const k = `${x.prefix}/${x.mask}`;
      const [bw, dly] = x.seed!;
      const e: Ent = { bw, delay: dly * 10, metric: eigrpMetric(bw, dly * 10), ext: true, tag: x.tag, own: 'redist' };
      if (better(e, t.get(k))) t.set(k, e);
    }
    tables.set(id, t);
  }
  const distOf = (id: string) => eigrpProc(topo.devices[id])!.distance ?? [90, 170];
  /** what a router announces out of one interface ("ip summary-address eigrp" hides the subnets it covers) */
  const announce = (from: string, ifn: string): Map<string, Ent> => {
    const d = topo.devices[from];
    const asn = res.get(from)!.asn;
    const sums = (findIface(d, ifn)?.eigrpSummary || []).filter((s) => s.asn === asn);
    const ds = distOf(from);
    const m = new Map<string, Ent>();
    for (const [k, e] of tables.get(from)!) {
      if (!e.own && usable && !usable(from, k, e.ext ? ds[1] : ds[0], 'D')) continue;
      const [p, mask] = k.split('/');
      const s = sums.find((x) => maskToPrefix(mask) > maskToPrefix(x.mask) && inPrefix(p, networkOf(x.ip, x.mask), x.mask));
      if (!s) {
        if (better(e, m.get(k))) m.set(k, e);
        continue;
      }
      const sk = `${networkOf(s.ip, s.mask)}/${s.mask}`;
      const v: Ent = { ...e, ext: false, own: undefined };
      if (better(v, m.get(sk))) m.set(sk, v);
    }
    return m;
  };
  for (let it = 0; it < 60; it++) {
    let changed = false;
    for (const [id, ed] of res) {
      const t = tables.get(id)!;
      for (const n of ed.nbrs) {
        const ei = ed.ifaces.find((x) => x.iface === n.iface)!;
        for (const [k, pe] of announce(n.dev, n.peerIface)) {
          const ex = t.get(k);
          if (ex?.own === 'connected') continue;
          const bw = Math.min(pe.bw, ei.bw);
          const delay = pe.delay + ei.delay;
          const e: Ent = { bw, delay, metric: eigrpMetric(bw, delay), ext: pe.ext, tag: pe.tag };
          if (better(e, ex)) {
            t.set(k, e);
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }

  // topology table + successors
  for (const [id, ed] of res) {
    const t = tables.get(id)!;
    const p = eigrpProc(topo.devices[id])!;
    const ds = distOf(id);
    const heard = ed.nbrs.map((n) => ({ n, ei: ed.ifaces.find((x) => x.iface === n.iface)!, m: announce(n.dev, n.peerIface) }));
    const routes: Route[] = [];
    for (const [k, best] of t) {
      const [prefix, mask] = k.split('/');
      if (best.own === 'connected') {
        const ei = ed.ifaces.find((x) => `${networkOf(x.ip, x.mask)}/${x.mask}` === k)!;
        ed.topo.push({ prefix, mask, fd: best.metric, connected: true, paths: [{ iface: ei.iface, metric: best.metric, rd: 0, successor: true, feasible: true }] });
        continue;
      }
      if (best.own === 'redist') {
        ed.topo.push({ prefix, mask, fd: best.metric, ext: true, origin: 'Redistributed', paths: [{ iface: '', metric: best.metric, rd: 0, successor: true, feasible: true }] });
        continue;
      }
      const paths: EigrpTopoEntry['paths'] = [];
      for (const { n, ei, m: adv } of heard) {
        const pe = adv.get(k);
        if (!pe || !!pe.ext !== !!best.ext) continue;
        const m = eigrpMetric(Math.min(pe.bw, ei.bw), pe.delay + ei.delay);
        paths.push({ via: n.ip, iface: n.iface, metric: m, rd: pe.metric, successor: false, feasible: false });
      }
      const fd = best.metric;
      const v = Math.max(1, p.variance ?? 1);
      for (const x of paths) {
        x.feasible = x.rd < fd;
        x.successor = x.metric === fd || (x.feasible && x.metric <= fd * v && v > 1);
      }
      paths.sort((a, b) => a.metric - b.metric);
      ed.topo.push({ prefix, mask, fd, ext: best.ext || undefined, paths: paths.filter((x) => x.successor || x.feasible) });
      const succ = paths.filter((x) => x.successor);
      const def = mask === '0.0.0.0';
      if (succ.length) routes.push({ code: best.ext ? (def ? 'D*EX' : 'D EX') : def ? 'D*' : 'D', prefix, mask, ad: best.ext ? ds[1] : ds[0], metric: fd, nh: succ.slice(0, 4).map((x) => ({ ip: x.via, iface: x.iface })), ...(best.tag !== undefined ? { tag: best.tag } : {}) });
    }
    // a summary creates a discard route to Null0 on the router that makes it
    for (const ei of ed.ifaces) {
      for (const s of findIface(topo.devices[id], ei.iface)?.eigrpSummary || []) {
        const net = networkOf(s.ip, s.mask);
        const inside = [...t].filter(([k]) => maskToPrefix(k.split('/')[1]) > maskToPrefix(s.mask) && inPrefix(k.split('/')[0], net, s.mask));
        if (s.asn !== ed.asn || !inside.length || routes.some((r) => r.prefix === net && r.mask === s.mask && r.nh[0].iface === 'Null0')) continue;
        const fd = Math.min(...inside.map(([, e]) => e.metric));
        routes.push({ code: 'D', prefix: net, mask: s.mask, ad: 5, metric: fd, nh: [{ iface: 'Null0' }] });
        ed.topo.push({ prefix: net, mask: s.mask, fd, origin: 'Summary', paths: [{ iface: 'Null0', metric: fd, rd: 0, successor: true, feasible: true }] });
      }
    }
    ed.topo.sort((a, b) => ipToInt(a.prefix) - ipToInt(b.prefix));
    out.set(id, routes);
  }
  return out;
}
