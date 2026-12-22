// EIGRP (classic metric, internal routes only).
// Neighbours form between EIGRP-enabled, non-passive interfaces in the same
// subnet and the same AS. Routes are computed distance-vector style until the
// tables stop changing, which gives the converged successor (and feasible
// successor) set DUAL would reach. Metric = 256 * (10^7 / min BW kbps + sum delay / 10).
import type { Device, EigrpProcess, Iface, Link, Topology } from './types';
import type { DerivedState, Route } from './compute';
import { findIface, isL3Iface } from './devices';
import { ipToInt, networkOf, wildMatch } from './ip';
import { evalAcl } from './acl';
import { key, l2Flood } from './l2';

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
}
export interface EigrpDev {
  asn: number;
  rid?: string;
  ifaces: EigrpIf[];
  nbrs: EigrpNbr[];
  topo: EigrpTopoEntry[];
  problems: string[];
}

/** default interface delay in microseconds (Cisco defaults) */
export function eigrpDelay(i: Iface): number {
  if (i.delay) return i.delay * 10; // "delay" command is in tens of microseconds
  if (i.kind === 'loopback') return 5000;
  if (i.kind === 'serial') return 20000;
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

type PeerOf = (dev: string, ifn: string) => { dev: Device; iface: Iface; link: Link } | null;

export function computeEigrp(topo: Topology, st: DerivedState & { eigrp?: Map<string, EigrpDev> }, peerOf: PeerOf, routerOk: (d: Device) => boolean): Map<string, Route[]> {
  const out = new Map<string, Route[]>();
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
      ed.rid = loops.length ? pick(loops) : pick(d.interfaces.filter((i) => i.ip && st.up.get(key(d.id, i.name))?.proto).map((i) => i.ip!));
    }
    res.set(d.id, ed);
  }

  // neighbours
  const helloPkt = (src: string) => ({ src, dst: '224.0.0.10', proto: 'eigrp' as const, ttl: 1 });
  for (const d of devs) {
    const ed = res.get(d.id)!;
    for (const ei of ed.ifaces) {
      if (ei.passive || findIface(d, ei.iface)?.kind === 'loopback') continue;
      const cands: { dev: Device; iface: string }[] = [];
      if (findIface(d, ei.iface)?.kind === 'serial') {
        const pr = peerOf(d.id, ei.iface);
        if (pr) cands.push({ dev: pr.dev, iface: pr.iface.name });
      } else {
        const fl = l2Flood(topo, st, d.id, ei.iface, { srcMac: findIface(d, ei.iface)!.mac, kind: 'ospf' });
        for (const e of fl.endpoints) cands.push({ dev: topo.devices[e.device], iface: e.iface });
      }
      for (const c of cands) {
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

  // distance vector: table[dev][prefix/mask] = {bw, delay}
  type Ent = { bw: number; delay: number; metric: number };
  const tables = new Map<string, Map<string, Ent>>();
  for (const [id, ed] of res) {
    const t = new Map<string, Ent>();
    for (const ei of ed.ifaces) {
      const k = `${networkOf(ei.ip, ei.mask)}/${ei.mask}`;
      const e = { bw: ei.bw, delay: ei.delay, metric: eigrpMetric(ei.bw, ei.delay) };
      const ex = t.get(k);
      if (!ex || e.metric < ex.metric) t.set(k, e);
    }
    tables.set(id, t);
  }
  const connected = new Map<string, Set<string>>();
  for (const [id, t] of tables) connected.set(id, new Set(t.keys()));
  for (let it = 0; it < 60; it++) {
    let changed = false;
    for (const [id, ed] of res) {
      const t = tables.get(id)!;
      const d = topo.devices[id];
      for (const n of ed.nbrs) {
        const myIf = findIface(d, n.iface)!;
        const ei = ed.ifaces.find((x) => x.iface === n.iface)!;
        for (const [k, pe] of tables.get(n.dev)!) {
          if (connected.get(id)!.has(k)) continue;
          const bw = Math.min(pe.bw, myIf.bandwidth || ei.bw);
          const delay = pe.delay + ei.delay;
          const m = eigrpMetric(bw, delay);
          const ex = t.get(k);
          if (!ex || m < ex.metric) {
            t.set(k, { bw, delay, metric: m });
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
    const routes: Route[] = [];
    for (const [k, best] of t) {
      const [prefix, mask] = k.split('/');
      if (connected.get(id)!.has(k)) {
        const ei = ed.ifaces.find((x) => `${networkOf(x.ip, x.mask)}/${x.mask}` === k)!;
        ed.topo.push({ prefix, mask, fd: best.metric, connected: true, paths: [{ iface: ei.iface, metric: best.metric, rd: 0, successor: true, feasible: true }] });
        continue;
      }
      const paths: EigrpTopoEntry['paths'] = [];
      for (const n of ed.nbrs) {
        const pe = tables.get(n.dev)!.get(k);
        if (!pe) continue;
        const ei = ed.ifaces.find((x) => x.iface === n.iface)!;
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
      ed.topo.push({ prefix, mask, fd, paths: paths.filter((x) => x.successor || x.feasible) });
      const succ = paths.filter((x) => x.successor);
      if (succ.length) routes.push({ code: 'D', prefix, mask, ad: 90, metric: fd, nh: succ.slice(0, 4).map((x) => ({ ip: x.via, iface: x.iface })) });
    }
    ed.topo.sort((a, b) => ipToInt(a.prefix) - ipToInt(b.prefix));
    out.set(id, routes);
  }
  return out;
}
