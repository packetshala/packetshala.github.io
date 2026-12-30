// The routes of EIGRP, for IPv4 and for IPv6. The tables are calculated like a distance vector
// protocol until they stop changing, which gives the successors (and feasible successors) that
// DUAL would reach. A network is a text: "10.0.0.0/255.0.0.0" or "2001:DB8::/64".
import type { EigrpProcess, EigrpSeed, RouteSource } from './types';
import type { RouteNH } from './compute';
import { eigrpMetric, type EigrpDev, type EigrpTopoEntry } from './eigrp';

export interface DualNet {
  res: Map<string, EigrpDev>;
  proc: (id: string) => Pick<EigrpProcess, 'weights' | 'distance' | 'stub' | 'variance' | 'maxPaths'>;
  /** networks of the EIGRP interfaces */
  own: (id: string) => { k: string; iface: string }[];
  /** redistributed routes */
  ext: (id: string) => { k: string; seed: EigrpSeed; tag?: number; from: RouteSource }[];
  /** the summary that hides a network when it is announced out of an interface */
  sum: (id: string, ifn: string, k: string, isExt?: boolean) => string | undefined;
  /** summaries that this router makes (for the route to Null0), with the networks inside */
  sums: (id: string, known: { k: string; ext?: boolean }[]) => { k: string; inside: string[] }[];
  def: string;
  /** false when the routing table of a device uses a better source for this network (then EIGRP does not announce it) */
  usable?: (dev: string, k: string, ad: number, code: string) => boolean;
  /** "distribute-list": may this network pass? */
  allow?: (id: string, ifn: string, k: string, dir: 'in' | 'out') => boolean;
  /** "no ip split-horizon eigrp" */
  noSplit?: (id: string, ifn: string) => boolean;
  order: (a: string, b: string) => number;
}
export interface DualRoute {
  k: string;
  ext?: boolean;
  ad: number;
  metric: number;
  nh: RouteNH[];
  tag?: number;
}
interface Ent {
  bw: number;
  delay: number;
  metric: number;
  hops: number;
  ext?: boolean;
  tag?: number;
  own?: 'connected' | 'redist' | 'summary';
  src?: string;
  via?: string; // interface to the neighbour that has announced it
}
const better = (a: { ext?: boolean; metric: number }, b: { ext?: boolean; metric: number } | undefined) => !b || (!!a.ext !== !!b.ext ? !a.ext : a.metric < b.metric);
const split = (k: string) => {
  const [prefix, mask] = k.split('/');
  return { prefix, mask };
};

export function dualRoutes(net: DualNet): Map<string, DualRoute[]> {
  const { res } = net;
  const out = new Map<string, DualRoute[]>();
  const tables = new Map<string, Map<string, Ent>>();
  const kOf = (id: string) => net.proc(id).weights;
  const distOf = (id: string) => net.proc(id).distance ?? [90, 170];
  for (const [id, ed] of res) {
    const w = kOf(id);
    ed.topo = [];
    const t = new Map<string, Ent>();
    for (const { k, iface } of net.own(id)) {
      const ei = ed.ifaces.find((x) => x.iface === iface)!;
      const e: Ent = { bw: ei.bw, delay: ei.delay, metric: eigrpMetric(ei.bw, ei.delay, w), hops: 0, own: 'connected' };
      if (better(e, t.get(k))) t.set(k, e);
    }
    for (const x of net.ext(id)) {
      const [bw, dly] = x.seed;
      const e: Ent = { bw, delay: dly * 10, metric: eigrpMetric(bw, dly * 10, w), hops: 0, ext: true, tag: x.tag, own: 'redist', src: x.from };
      if (better(e, t.get(x.k))) t.set(x.k, e);
    }
    tables.set(id, t);
  }
  /** what a router announces out of one interface (a summary hides the networks it covers) */
  const announce = (from: string, ifn: string): Map<string, Ent> => {
    const ds = distOf(from);
    const m = new Map<string, Ent>();
    // "eigrp stub": only its own networks, never a way through this router
    const stub = net.proc(from).stub;
    for (const [k, e] of tables.get(from)!) {
      if (stub && (!e.own || (e.own === 'connected' && !stub.includes('connected')) || (e.own === 'redist' && !stub.includes('redistributed') && !(e.src === 'static' && stub.includes('static'))))) continue;
      if (e.via === ifn && !net.noSplit?.(from, ifn)) continue; // split horizon
      if (!e.own && net.usable && !net.usable(from, k, e.ext ? ds[1] : ds[0], 'D')) continue;
      const sk = net.sum(from, ifn, k, e.ext);
      if (!sk) {
        if (better(e, m.get(k)) && (!net.allow || net.allow(from, ifn, k, 'out'))) m.set(k, e);
        continue;
      }
      const v: Ent = { ...e, ext: false, own: undefined };
      if (better(v, m.get(sk)) && (!net.allow || net.allow(from, ifn, sk, 'out'))) m.set(sk, v);
    }
    return m;
  };
  const takes = (id: string, ifn: string, k: string) => !net.allow || net.allow(id, ifn, k, 'in');
  for (let it = 0; it < 60; it++) {
    let changed = false;
    for (const [id, ed] of res) {
      const t = tables.get(id)!;
      const w = kOf(id);
      for (const n of ed.nbrs) {
        const ei = ed.ifaces.find((x) => x.iface === n.iface)!;
        for (const [k, pe] of announce(n.dev, n.peerIface)) {
          const ex = t.get(k);
          if (ex?.own === 'connected' || !takes(id, n.iface, k)) continue;
          const bw = Math.min(pe.bw, ei.bw);
          const delay = pe.delay + ei.delay;
          const e: Ent = { bw, delay, metric: eigrpMetric(bw, delay, w), hops: pe.hops + 1, ext: pe.ext, tag: pe.tag, via: n.iface };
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
    const p = net.proc(id);
    const ds = distOf(id);
    const heard = ed.nbrs.map((n) => ({ n, ei: ed.ifaces.find((x) => x.iface === n.iface)!, m: announce(n.dev, n.peerIface) }));
    const routes: DualRoute[] = [];
    const own = net.own(id);
    for (const [k, best] of t) {
      if (best.own === 'connected') {
        ed.topo.push({ ...split(k), fd: best.metric, connected: true, paths: [{ iface: own.find((x) => x.k === k)!.iface, metric: best.metric, rd: 0, successor: true, feasible: true, bw: best.bw, delay: best.delay, hops: 0 }] });
        continue;
      }
      if (best.own === 'redist') {
        ed.topo.push({ ...split(k), fd: best.metric, ext: true, origin: 'Redistributed', paths: [{ iface: '', metric: best.metric, rd: 0, successor: true, feasible: true, bw: best.bw, delay: best.delay, hops: 0 }] });
        continue;
      }
      const paths: EigrpTopoEntry['paths'] = [];
      for (const { n, ei, m: adv } of heard) {
        const pe = adv.get(k);
        if (!pe || !!pe.ext !== !!best.ext || !takes(id, n.iface, k)) continue;
        const v = { bw: Math.min(pe.bw, ei.bw), delay: pe.delay + ei.delay, hops: pe.hops + 1 };
        paths.push({ via: n.ip, iface: n.iface, metric: eigrpMetric(v.bw, v.delay, kOf(id)), rd: pe.metric, successor: false, feasible: false, ...v });
      }
      const fd = best.metric;
      const v = Math.max(1, p.variance ?? 1);
      for (const x of paths) {
        x.feasible = x.rd < fd;
        x.successor = x.metric === fd || (x.feasible && x.metric <= fd * v && v > 1);
      }
      paths.sort((a, b) => a.metric - b.metric);
      ed.topo.push({ ...split(k), fd, ext: best.ext || undefined, paths: paths.filter((x) => x.successor || x.feasible), all: paths });
      const succ = paths.filter((x) => x.successor);
      if (succ.length) routes.push({ k, ext: best.ext || undefined, ad: best.ext ? ds[1] : ds[0], metric: fd, nh: succ.slice(0, p.maxPaths ?? 4).map((x) => ({ ip: x.via, iface: x.iface })), ...(best.tag !== undefined ? { tag: best.tag } : {}) });
    }
    // a summary creates a discard route to Null0 on the router that makes it
    for (const s of net.sums(id, [...t].map(([k, e]) => ({ k, ext: e.ext })))) {
      if (!s.inside.length || routes.some((r) => r.k === s.k && r.nh[0].iface === 'Null0')) continue;
      const fd = Math.min(...s.inside.map((k) => t.get(k)!.metric));
      routes.push({ k: s.k, ad: 5, metric: fd, nh: [{ iface: 'Null0' }] });
      ed.topo.push({ ...split(s.k), fd, origin: 'Summary', paths: [{ iface: 'Null0', metric: fd, rd: 0, successor: true, feasible: true }] });
    }
    ed.topo.sort((a, b) => net.order(`${a.prefix}/${a.mask}`, `${b.prefix}/${b.mask}`));
    out.set(id, routes);
  }
  return out;
}
