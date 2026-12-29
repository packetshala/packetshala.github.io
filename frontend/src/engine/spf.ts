// The routes of OSPF, for IPv4 and for IPv6: one SPF calculation per area. Area border routers
// (routers with an interface or a virtual link in area 0) carry summaries between the areas,
// with "area range", stub, totally stubby and NSSA areas. External routes (type 1 / 2) come
// from "redistribute" and "default-information originate".
// A network is a text: "10.0.0.0/255.0.0.0" or "2001:DB8::/64".
import type { OspfArea } from './types';
import type { OspfBorder, OspfVlink, RouteNH } from './compute';
import { ipToInt } from './ip';
import { key } from './l2';

/** an external route */
export interface ExtKey {
  k: string;
  metric: number;
  type?: 1 | 2;
  tag?: number;
}
/** what the calculation reads from a router and writes back */
export interface AreaDev {
  rid?: string;
  ifaces: { iface: string; area: number; cost: number; serial: boolean; dr?: string }[];
  nbrs: { dev: string; iface: string; peerIface: string; ip: string; broken?: boolean }[];
  problems: string[];
  abr?: boolean;
  asbr?: boolean;
  vlinks?: OspfVlink[];
  borders?: OspfBorder[];
}
export interface AreaProc {
  areas?: OspfArea[];
  distance?: { intra?: number; inter?: number; ext?: number };
  maxPaths?: number;
}
export type AreaKind = 'O' | 'IA' | 'E1' | 'E2' | 'N1' | 'N2';
export interface AreaRoute {
  k: string;
  kind: AreaKind;
  ad: number;
  metric: number;
  nh: RouteNH[];
  tag?: number;
}
export interface AreaDb {
  sum: Map<number, { k: string; adv: string; cost: number }[]>;
  asbr: Map<number, { id: string; adv: string; cost: number }[]>;
  ext: ({ adv: string } & ExtKey)[];
  nssa: Map<number, ({ adv: string } & ExtKey)[]>;
}
export interface AreaNet {
  devs: string[]; // routers with a router ID
  od: (id: string) => AreaDev;
  proc: (id: string) => AreaProc;
  name: (id: string) => string;
  /** networks of the OSPF interfaces */
  nets: (id: string) => { area: number; k: string; cost: number }[];
  /** external routes this router originates, and the summaries it makes of them */
  ext: (id: string) => { list: ExtKey[]; discard: string[] };
  hasDefault: (id: string) => boolean;
  connected: Map<string, Set<string>>;
  def: string; // the default route
  inRange: (k: string, r: { ip: string; mask: string }) => boolean;
  rangeKey: (r: { ip: string; mask: string }) => string;
}

interface Edge {
  to: string;
  cost: number;
  nh: RouteNH[];
}
interface Net {
  k: string;
  cost: number;
}
interface Cand {
  cost: number;
  nh: RouteNH[];
  own?: boolean; // the network is connected to the router itself
}
interface Best extends Cand {
  rank: number; // 1 intra-area, 2 inter-area, 3 external type 1, 4 external type 2
  cost2: number;
  kind: AreaKind;
  tag?: number;
}

function mergeNh(a: RouteNH[], b: RouteNH[]): RouteNH[] {
  const out = [...a];
  for (const h of b) if (!out.some((x) => x.ip === h.ip && x.iface === h.iface)) out.push(h);
  return out;
}
const isAsbr = (k: string) => k.startsWith('asbr|');
export const kindText = (a: OspfArea | undefined) => (a?.type === 'nssa' ? 'an NSSA' : a?.type === 'stub' ? 'a stub area' : 'a normal area');

export function areaRoutes(net: AreaNet): { routes: Map<string, AreaRoute[]>; db?: AreaDb } {
  const { devs, od: odOf, def: DEF, inRange } = net;
  const out = new Map<string, AreaRoute[]>();
  const cfg = (id: string, a: number) => net.proc(id).areas?.find((x) => x.id === a);
  const nameOf = net.name;
  const all = new Set(devs);
  for (const id of devs) {
    const od = odOf(id);
    od.abr = od.asbr = undefined;
    od.vlinks = undefined;
    od.borders = undefined;
  }

  // ---- links and networks of every area
  const areas = new Map<string, Set<number>>();
  const graph = new Map<number, Map<string, Edge[]>>();
  const nets = new Map<string, Net[]>(); // area|device
  const addEdge = (area: number, from: string, e: Edge) => {
    if (!graph.has(area)) graph.set(area, new Map());
    const g = graph.get(area)!;
    if (!g.has(from)) g.set(from, []);
    g.get(from)!.push(e);
  };
  const addNet = (area: number, dev: string, n: Net) => {
    const k = `${area}|${dev}`;
    if (!nets.has(k)) nets.set(k, []);
    nets.get(k)!.push(n);
  };
  const ifArea = new Map<string, number>();
  for (const id of devs) {
    const od = odOf(id);
    const byName = new Map(od.ifaces.map((x) => [x.iface, x]));
    areas.set(id, new Set(od.ifaces.map((i) => i.area)));
    for (const oi of od.ifaces) ifArea.set(key(id, oi.iface), oi.area);
    for (const n of net.nets(id)) addNet(n.area, id, { k: n.k, cost: n.cost });
    for (const n of od.nbrs) {
      const oi = byName.get(n.iface)!;
      if (n.broken || (!oi.serial && !oi.dr)) continue;
      if (!all.has(n.dev) || !odOf(n.dev).nbrs.some((x) => x.dev === id && x.peerIface === n.iface && x.iface === n.peerIface)) continue; // seen from both sides
      addEdge(oi.area, id, { to: n.dev, cost: oi.cost, nh: [{ ip: n.ip, iface: n.iface }] });
    }
  }

  const spfMemo = new Map<string, { dist: Map<string, number>; first: Map<string, RouteNH[]> }>();
  const spf = (area: number, root: string) => {
    const mk = `${area}|${root}`;
    const old = spfMemo.get(mk);
    if (old) return old;
    const g = graph.get(area);
    const dist = new Map<string, number>([[root, 0]]);
    const first = new Map<string, RouteNH[]>([[root, []]]);
    const done = new Set<string>();
    const open = new Set<string>([root]);
    while (open.size) {
      let u = '';
      let du = Infinity;
      for (const k of open) {
        const v = dist.get(k)!;
        if (v < du) {
          du = v;
          u = k;
        }
      }
      open.delete(u);
      done.add(u);
      for (const e of g?.get(u) || []) {
        if (done.has(e.to)) continue;
        const nd = du + e.cost;
        const hops = u === root ? e.nh : first.get(u)!;
        const cur = dist.get(e.to);
        if (cur === undefined || nd < cur) {
          dist.set(e.to, nd);
          first.set(e.to, hops);
          open.add(e.to);
        } else if (nd === cur) first.set(e.to, mergeNh(first.get(e.to)!, hops));
      }
    }
    const r = { dist, first };
    spfMemo.set(mk, r);
    return r;
  };

  // ---- virtual links: a link of area 0 through another (transit) area
  const vlinks = (id: string) => (net.proc(id).areas || []).flatMap((a) => (a.vlinks || []).map((v) => ({ ...v, area: a.id })));
  for (const id of devs) {
    const list = vlinks(id);
    if (!list.length) continue;
    const od = odOf(id);
    od.vlinks = list.map((v): OspfVlink => {
      const no = (why: string): OspfVlink => {
        od.problems.push(`virtual link to ${v.rid} through area ${v.area} is down: ${why}`);
        return { area: v.area, rid: v.rid, up: false, why };
      };
      if (v.area === 0) return no('area 0 cannot be the transit area');
      if (cfg(id, v.area)?.type) return no(`area ${v.area} is ${kindText(cfg(id, v.area))}; the transit area must be a normal area`);
      if (!areas.get(id)!.has(v.area)) return no(`this router has no interface in area ${v.area}`);
      if (v.rid === od.rid) return no('that is the router ID of this router - enter the router ID of the other end');
      const peer = devs.find((x) => odOf(x).rid === v.rid);
      if (!peer) return no(`no router has the router ID ${v.rid} (enter the router ID of the neighbour, not an interface address)`);
      const back = vlinks(peer).find((x) => x.area === v.area && x.rid === od.rid);
      if (!back) return no(`${nameOf(peer)} has no "area ${v.area} virtual-link ${od.rid}"`);
      const s = spf(v.area, id);
      const cost = s.dist.get(peer);
      if (cost === undefined) return no(`${nameOf(peer)} (${v.rid}) is not reachable inside area ${v.area}`);
      if ((v.auth ?? cfg(id, 0)?.auth ?? '') !== (back.auth ?? cfg(peer, 0)?.auth ?? '') || (v.key ?? '') !== (back.key ?? '')) return no('the authentication of area 0 (or of the virtual link) is not the same on both ends');
      return { area: v.area, rid: v.rid, up: true, cost, dev: peer, nh: s.first.get(peer)! };
    });
  }
  for (const id of devs)
    for (const v of odOf(id).vlinks || []) {
      if (!v.up || !v.dev || !odOf(v.dev).vlinks?.some((x) => x.up && x.dev === id)) continue;
      addEdge(0, id, { to: v.dev, cost: v.cost!, nh: v.nh! });
      areas.get(id)!.add(0);
    }

  // ---- area border routers and external routes
  const abr = new Set(devs.filter((id) => areas.get(id)!.has(0) && areas.get(id)!.size > 1));
  const ext5 = new Map<string, ExtKey[]>();
  const ext7 = new Map<number, Map<string, ExtKey[]>>();
  const discard = new Map<string, string[]>();
  for (const id of devs) {
    const od = odOf(id);
    if (abr.has(id)) od.abr = true;
    else if (areas.get(id)!.size > 1) {
      const l = [...areas.get(id)!].sort((a, b) => a - b);
      od.problems.push(`areas ${l.join(' and ')} meet on ${nameOf(id)}, but it has no interface in the backbone (area 0), so it is not an area border router and carries no routes between these areas - connect it to area 0 or use a virtual link ("area N virtual-link ROUTER-ID")`);
    }
    const x = net.ext(id);
    if (x.discard.length) discard.set(id, x.discard);
    const normal = [...areas.get(id)!].some((a) => !cfg(id, a)?.type);
    if (x.list.length) {
      od.asbr = true;
      if (normal) ext5.set(id, x.list);
      const nssa = [...areas.get(id)!].filter((a) => cfg(id, a)?.type === 'nssa');
      for (const a of nssa) {
        if (!ext7.has(a)) ext7.set(a, new Map());
        ext7.get(a)!.set(id, x.list.filter((e) => e.k !== DEF));
      }
      if (!normal && !nssa.length) od.problems.push(`${nameOf(id)} redistributes routes, but all its areas are stub areas: external routes are not sent into a stub area - use "area N nssa" instead`);
    }
    for (const a of areas.get(id)!) {
      const c = cfg(id, a);
      if (c?.type === 'nssa' && c.nssaDefault && !c.noSummary && (abr.has(id) || net.hasDefault(id))) {
        if (!ext7.has(a)) ext7.set(a, new Map());
        ext7.get(a)!.set(id, [...(ext7.get(a)!.get(id) || []), { k: DEF, metric: 1, type: 2 }]);
      }
    }
  }
  // NSSA: the border router with the highest router ID translates type 7 into type 5
  for (const [a, m] of ext7) {
    const tr = [...abr].filter((id) => areas.get(id)!.has(a) && cfg(id, a)?.type === 'nssa').sort((x, y) => ipToInt(odOf(y).rid!) - ipToInt(odOf(x).rid!))[0];
    if (!tr) continue;
    const s = spf(a, tr);
    const add: ExtKey[] = [];
    for (const [o, list] of m) {
      const dd = s.dist.get(o);
      if (o === tr || dd === undefined) continue;
      for (const e of list) if (e.k !== DEF && !(ext5.get(tr) || []).some((x) => x.k === e.k)) add.push({ ...e, metric: e.type === 1 ? e.metric + dd : e.metric });
    }
    if (!add.length) continue;
    ext5.set(tr, [...(ext5.get(tr) || []), ...add]);
    odOf(tr).asbr = true;
  }
  for (const id of ext5.keys()) for (const a of areas.get(id)!) if (!cfg(id, a)?.type) addNet(a, id, { k: `asbr|${id}`, cost: 0 });

  // ---- networks inside one area, seen from one router
  const intraMemo = new Map<string, Map<string, Cand>>();
  const intra = (id: string, area: number): Map<string, Cand> => {
    const mk = `${area}|${id}`;
    const old = intraMemo.get(mk);
    if (old) return old;
    const s = spf(area, id);
    const m = new Map<string, Cand>();
    for (const [r, dd] of s.dist) {
      const nh = s.first.get(r)!;
      const own = r === id;
      for (const n of nets.get(`${area}|${r}`) || []) {
        const cost = dd + n.cost;
        const cur = m.get(n.k);
        if (!cur || cost < cur.cost) m.set(n.k, { cost, nh, own });
        else if (cost === cur.cost && !cur.own && !own) cur.nh = mergeNh(cur.nh, nh);
      }
    }
    intraMemo.set(mk, m);
    return m;
  };
  // ---- networks of one area as an ABR announces them to the other areas
  const expMemo = new Map<string, Map<string, Cand>>();
  const exported = (x: string, area: number): Map<string, Cand> => {
    const mk = `${area}|${x}`;
    const old = expMemo.get(mk);
    if (old) return old;
    const c = cfg(x, area);
    const m = new Map<string, Cand>();
    for (const [k, v] of intra(x, area)) {
      if (isAsbr(k)) {
        if (!c?.type) m.set(k, v);
        continue;
      }
      const r = c?.ranges?.find((y) => inRange(k, y));
      if (!r) {
        m.set(k, v);
        continue;
      }
      if (r.notAdvertise) continue;
      const rk = net.rangeKey(r);
      const cost = r.cost ?? v.cost;
      const cur = m.get(rk);
      if (!cur || cost < cur.cost) m.set(rk, { cost, nh: [] });
    }
    expMemo.set(mk, m);
    return m;
  };
  const put = (m: Map<string, Cand>, k: string, cost: number, nh: RouteNH[]) => {
    const cur = m.get(k);
    if (!cur || cost < cur.cost) m.set(k, { cost, nh });
    else if (cost === cur.cost) cur.nh = mergeNh(cur.nh, nh);
  };
  // ---- networks of other areas, learned over the backbone
  const interMemo = new Map<string, Map<string, Cand>>();
  const inter0 = (y: string): Map<string, Cand> => {
    const old = interMemo.get(y);
    if (old) return old;
    const m = new Map<string, Cand>();
    interMemo.set(y, m);
    const s = spf(0, y);
    for (const [x, dd] of s.dist) {
      if (x === y || !abr.has(x)) continue;
      for (const a of areas.get(x)!) if (a !== 0) for (const [k, c] of exported(x, a)) put(m, k, dd + c.cost, s.first.get(x)!);
    }
    return m;
  };
  // ---- what an ABR announces into a non-backbone area
  const intoMemo = new Map<string, Map<string, Cand>>();
  const intoArea = (x: string, b: number): Map<string, Cand> => {
    const mk = `${b}|${x}`;
    const old = intoMemo.get(mk);
    if (old) return old;
    const c = cfg(x, b);
    const m = new Map<string, Cand>();
    intoMemo.set(mk, m);
    if (c?.type === 'stub' || (c?.type === 'nssa' && c.noSummary)) m.set(DEF, { cost: c.defaultCost ?? 1, nh: [] });
    if (c?.type && c.noSummary) return m;
    const own = intra(x, b);
    const viaB = (v: Cand) => v.nh.some((h) => h.iface && ifArea.get(key(x, h.iface)) === b);
    const known = new Set<string>();
    for (const a of areas.get(x)!) {
      if (a === b) continue;
      for (const k of intra(x, a).keys()) known.add(k);
      for (const [k, v] of exported(x, a)) if (!(isAsbr(k) && c?.type) && !own.has(k) && !viaB(v)) put(m, k, v.cost, []);
    }
    for (const [k, v] of inter0(x)) if (!known.has(k) && !own.has(k) && !(isAsbr(k) && c?.type) && !viaB(v)) put(m, k, v.cost, []);
    return m;
  };

  // ---- routing table entries
  for (const y of devs) {
    const od = odOf(y);
    const best = new Map<string, Best>();
    const offer = (k: string, b: Best) => {
      const cur = best.get(k);
      const better = !cur || b.rank < cur.rank || (b.rank === cur.rank && (b.cost < cur.cost || (b.cost === cur.cost && b.cost2 < cur.cost2)));
      if (better) best.set(k, b);
      else if (cur && b.rank === cur.rank && b.cost === cur.cost && b.cost2 === cur.cost2 && !cur.own) cur.nh = mergeNh(cur.nh, b.nh);
    };
    const mine = areas.get(y)!;
    for (const a of mine) for (const [k, c] of intra(y, a)) offer(k, { ...c, rank: 1, cost2: 0, kind: 'O' });
    if (mine.has(0)) {
      for (const [k, c] of inter0(y)) offer(k, { ...c, rank: 2, cost2: 0, kind: 'IA' });
    } else {
      for (const b of mine) {
        const s = spf(b, y);
        for (const [x, dd] of s.dist) {
          if (x === y || !abr.has(x)) continue;
          for (const [k, c] of intoArea(x, b)) offer(k, { cost: dd + c.cost, nh: s.first.get(x)!, rank: 2, cost2: 0, kind: 'IA' });
        }
      }
    }
    const originatesDefault = (ext5.get(y) || []).some((e) => e.k === DEF);
    const extRoute = (e: ExtKey, path: Cand, letter: 'E' | 'N') => {
      if (e.k === DEF && originatesDefault) return;
      const t = e.type ?? 2;
      offer(e.k, { rank: t === 1 ? 3 : 4, cost: t === 1 ? path.cost + e.metric : e.metric, cost2: t === 1 ? 0 : path.cost, nh: path.nh, kind: `${letter}${t}`, tag: e.tag });
    };
    if ([...mine].some((a) => !cfg(y, a)?.type)) {
      for (const [a, list] of ext5) {
        const p = a === y ? undefined : best.get(`asbr|${a}`);
        if (p) for (const e of list) extRoute(e, p, 'E');
      }
    }
    for (const a of mine) {
      if (cfg(y, a)?.type !== 'nssa') continue;
      const s = spf(a, y);
      for (const [o, list] of ext7.get(a) || []) {
        const dd = o === y ? undefined : s.dist.get(o);
        if (dd === undefined) continue;
        for (const e of list) if (!(e.k === DEF && abr.has(y))) extRoute(e, { cost: dd, nh: s.first.get(o)! }, 'N');
      }
    }
    const conn = net.connected.get(y) || new Set<string>();
    const dist = net.proc(y).distance;
    const adOf = (rank: number) => (rank === 1 ? dist?.intra : rank === 2 ? dist?.inter : dist?.ext) ?? 110;
    const max = net.proc(y).maxPaths ?? 4;
    const routes: AreaRoute[] = [];
    for (const [k, b] of best) {
      if (isAsbr(k) || b.own || conn.has(k) || !b.nh.length) continue;
      routes.push({ kind: b.kind, k, ad: adOf(b.rank), metric: b.cost, nh: b.nh.slice(0, max), ...(b.tag !== undefined ? { tag: b.tag } : {}) });
    }
    // discard route to Null0 for each summary this router creates (prevents routing loops)
    if (abr.has(y)) {
      for (const a of mine) for (const r of cfg(y, a)?.ranges || []) {
        const inside = [...intra(y, a)].filter(([k]) => !isAsbr(k) && inRange(k, r));
        if (inside.length && !r.notAdvertise) routes.push({ kind: 'O', k: net.rangeKey(r), ad: 110, metric: Math.min(...inside.map(([, c]) => c.cost)), nh: [{ iface: 'Null0' }] });
      }
    }
    for (const k of discard.get(y) || []) routes.push({ kind: 'O', k, ad: 254, metric: 20, nh: [{ iface: 'Null0' }] });
    out.set(y, routes);

    // ABRs and ASBRs this router knows ("show ip ospf border-routers")
    if (abr.size || ext5.size || ext7.size) {
      od.borders = [];
      const asbrs = new Set([...ext5.keys(), ...[...ext7.values()].flatMap((m) => [...m.keys()])]);
      for (const a of mine) {
        const s = spf(a, y);
        for (const [x, cost] of s.dist) if (x !== y && (abr.has(x) || asbrs.has(x))) od.borders.push({ rid: odOf(x).rid!, cost, nh: s.first.get(x)!, abr: abr.has(x), asbr: asbrs.has(x), area: a, intra: true });
      }
      for (const a of ext5.keys()) {
        const p = best.get(`asbr|${a}`);
        if (p && p.rank === 2) od.borders.push({ rid: odOf(a).rid!, cost: p.cost, nh: p.nh, abr: abr.has(a), asbr: true, area: [...mine][0], intra: false });
      }
    }
  }

  // ---- link state database: summaries (type 3 / 4) and external LSAs (type 5 / 7)
  if (!abr.size && !ext5.size && !ext7.size) return { routes: out };
  const db: AreaDb = { sum: new Map(), asbr: new Map(), ext: [], nssa: new Map() };
  const ridOf = (id: string) => odOf(id).rid!;
  const addSum = (area: number, x: string, m: Map<string, Cand>) => {
    for (const [k, c] of m) {
      if (isAsbr(k)) {
        const o = k.slice(5);
        if (o === x) continue;
        if (!db.asbr.has(area)) db.asbr.set(area, []);
        db.asbr.get(area)!.push({ id: ridOf(o), adv: ridOf(x), cost: c.cost });
      } else {
        if (!db.sum.has(area)) db.sum.set(area, []);
        db.sum.get(area)!.push({ k, adv: ridOf(x), cost: c.cost });
      }
    }
  };
  for (const x of abr) for (const a of areas.get(x)!) {
    if (a === 0) {
      const m = new Map<string, Cand>();
      for (const b of areas.get(x)!) if (b !== 0) for (const [k, c] of exported(x, b)) put(m, k, c.cost, []);
      addSum(0, x, m);
    } else addSum(a, x, intoArea(x, a));
  }
  for (const [id, list] of ext5) for (const e of list) db.ext.push({ ...e, adv: ridOf(id) });
  for (const [a, m] of ext7) db.nssa.set(a, [...m].flatMap(([id, list]) => list.map((e) => ({ ...e, adv: ridOf(id) }))));
  return { routes: out, db };
}
