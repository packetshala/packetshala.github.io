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
import { dualRoutes } from './dual';
import { authProblem } from './keys';
import { distAllows } from './redist';

const DEF = '0.0.0.0/0.0.0.0';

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
export interface EigrpPath {
  via?: string;
  iface: string;
  metric: number;
  rd: number;
  successor: boolean;
  feasible: boolean;
  bw?: number; // smallest bandwidth of the way (kbps)
  delay?: number; // sum of the delays (microseconds)
  hops?: number;
}
export interface EigrpTopoEntry {
  prefix: string;
  mask: string;
  fd: number;
  paths: EigrpPath[];
  all?: EigrpPath[]; // also the paths that are not feasible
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

/** seconds between two hellos of an interface */
export const eigrpHello = (d: Device, asn: number, ifn: string): number => findIface(d, ifn)?.eigrpHello?.[asn] ?? 5;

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

/** classic composite metric; k = K1..K5 (default 1 0 1 0 0), with load 1/255 and reliability 255/255 */
export function eigrpMetric(minBw: number, sumDelay: number, k?: EigrpProcess['weights']): number {
  const bw = Math.floor(10000000 / Math.max(1, minBw));
  const dly = Math.floor(sumDelay / 10);
  if (!k) return 256 * (bw + dly);
  const [k1, k2, k3, k4, k5] = k;
  const m = k1 * bw + Math.floor((k2 * bw) / 255) + k3 * dly;
  return Math.max(1, Math.floor(256 * (k5 ? (m * k5) / (255 + k4) : m)));
}
const kText = (p: EigrpProcess) => (p.weights ?? [1, 0, 1, 0, 0]).join(' ');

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
      if (!i.ip || !i.mask || i.vrf || !st.up.get(key(d.id, i.name))?.proto || !isL3Iface(d, i)) continue;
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
        if (kText(eigrpProc(d)!) !== kText(eigrpProc(c.dev)!)) {
          ed.problems.push(`${tag}: K-value mismatch (${kText(eigrpProc(d)!)} vs ${kText(eigrpProc(c.dev)!)}) - "metric weights" must be the same on both routers`);
          continue;
        }
        const bad = authProblem(d, self.eigrpAuth?.[ed.asn], c.dev, pIf?.eigrpAuth?.[ed.asn], true) ?? authProblem(c.dev, pIf?.eigrpAuth?.[ed.asn], d, self.eigrpAuth?.[ed.asn], true);
        if (bad) {
          ed.problems.push(`${tag}: EIGRP authentication mismatch: ${bad}`);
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
 * The routes of all EIGRP routers (calculated in dual.ts). ext: routes redistributed into EIGRP
 * per device. usable: false when the routing table of a device uses a better source for this
 * network (then EIGRP does not announce it to its neighbours).
 */
export function eigrpRoutes(topo: Topology, st: DerivedState, ext: Map<string, ExtRoute[]>, usable?: (dev: string, k: string, ad: number, code: string) => boolean): Map<string, Route[]> {
  const res = st.eigrp!;
  for (const ed of res.values()) ed.problems = [...(ed.adjProblems || [])];
  const proc = (id: string) => eigrpProc(topo.devices[id])!;
  const majorOf = (ip: string) => networkOf(ip, classfulMask(ip));
  /** "auto-summary": subnets of a major network the router itself is in leave into another major network as one classful route */
  const autoSum = (id: string, ifn: string, k: string, isExt?: boolean): string | undefined => {
    const [p, mask] = k.split('/');
    const ed = res.get(id)!;
    const own = ed.ifaces.find((x) => x.iface === ifn);
    if (isExt || !own || !proc(id).autoSummary || mask === '0.0.0.0') return undefined;
    const m = classfulMask(p);
    const major = networkOf(p, m);
    if (maskToPrefix(mask) <= maskToPrefix(m) || major === majorOf(own.ip) || !ed.ifaces.some((x) => majorOf(x.ip) === major)) return undefined;
    return `${major}/${m}`;
  };
  const covers = (s: string, k: string) => {
    const [[sp, sm], [p, mask]] = [s.split('/'), k.split('/')];
    return maskToPrefix(mask) > maskToPrefix(sm) && inPrefix(p, sp, sm);
  };
  const manual = (id: string, ifn: string) => (findIface(topo.devices[id], ifn)?.eigrpSummary || []).filter((s) => s.asn === res.get(id)!.asn).map((s) => `${networkOf(s.ip, s.mask)}/${s.mask}`);
  const r = dualRoutes({
    res,
    proc,
    own: (id) => {
      const d = topo.devices[id];
      return res.get(id)!.ifaces.flatMap((ei) => [{ k: `${networkOf(ei.ip, ei.mask)}/${ei.mask}`, iface: ei.iface }, ...(findIface(d, ei.iface)?.secondary ?? []).filter((x) => eigrpMatch(proc(id), x.ip)).map((x) => ({ k: `${networkOf(x.ip, x.mask)}/${x.mask}`, iface: ei.iface }))]);
    },
    ext: (id) => (ext.get(id) || []).map((x) => ({ k: `${x.prefix}/${x.mask}`, seed: x.seed!, tag: x.tag, from: x.from })),
    sum: (id, ifn, k, isExt) => manual(id, ifn).find((s) => covers(s, k)) ?? autoSum(id, ifn, k, isExt),
    sums: (id, known) => [...new Set(res.get(id)!.ifaces.flatMap((ei) => [...manual(id, ei.iface), ...known.flatMap((x) => autoSum(id, ei.iface, x.k, x.ext) ?? [])]))].map((k) => ({ k, inside: known.filter((x) => covers(k, x.k)).map((x) => x.k) })),
    def: DEF,
    usable,
    allow: [...res.keys()].some((id) => proc(id).dist?.length)
      ? (id, ifn, k, dir) => {
          const [p, m] = k.split('/');
          return distAllows(topo.devices[id], proc(id).dist, dir, ifn, p, m);
        }
      : undefined,
    noSplit: (id, ifn) => !!findIface(topo.devices[id], ifn)?.noSplitHorizon,
    order: (a, b) => ipToInt(a.split('/')[0]) - ipToInt(b.split('/')[0]),
  });
  const out = new Map<string, Route[]>();
  for (const [id, l] of r)
    out.set(
      id,
      l.map(({ k, ext: isExt, ...x }) => {
        const [prefix, mask] = k.split('/');
        const def = k === DEF;
        return { code: isExt ? (def ? 'D*EX' : 'D EX') : def ? 'D*' : 'D', prefix, mask, ...x };
      }),
    );
  return out;
}
