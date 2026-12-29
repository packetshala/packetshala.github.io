// OSPFv2.
// 1. ospfAdjacency: OSPF interfaces, router IDs, neighbours (area, timers, area type,
//    authentication and network type must fit) and the DR / BDR election.
// 2. ospfRoutes: one SPF calculation per area. Area border routers (routers with an
//    interface or a virtual link in area 0) carry summaries between the areas, with
//    "area range", stub, totally stubby and NSSA areas. External routes (type 1 / 2) come
//    from "redistribute" and "default-information originate".
import type { Device, Iface, OspfArea, OspfProcess, Topology } from './types';
import { deviceRoutes, ospfCost, type DerivedState, type OspfDev, type OspfIf, type OspfVlink, type Route, type RouteNH } from './compute';
import type { ExtRoute } from './redist';
import { findIface, isL3Iface } from './devices';
import { inPrefix, ipToInt, maskToPrefix, networkOf, wildMatch } from './ip';
import { evalAcl } from './acl';
import { ifMtu, key, l3Peers } from './l2';
import { drMemory, electDr, runningNbrs, runningRid } from './elect';

const DEF = '0.0.0.0/0.0.0.0';
const areaOf = (p: OspfProcess, id: number): OspfArea | undefined => p.areas?.find((x) => x.id === id);
const kindText = (a: OspfArea | undefined) => (a?.type === 'nssa' ? 'an NSSA' : a?.type === 'stub' ? 'a stub area' : 'a normal area');

interface Auth {
  type: 0 | 1 | 2;
  key?: string;
  keys?: { id: number; key: string }[];
}
const AUTH_TEXT = ['no authentication', 'plain text authentication', 'MD5 authentication'];

function authOf(p: OspfProcess, i: Iface, area: number): Auth {
  const t = i.ospfAuth ?? areaOf(p, area)?.auth;
  if (!t || t === 'null') return { type: 0 };
  return t === 'simple' ? { type: 1, key: i.ospfKey ?? '' } : { type: 2, keys: i.ospfMd5 ?? [] };
}

function authProblem(a: Auth, b: Auth): string | null {
  if (a.type !== b.type) return `authentication type mismatch (${AUTH_TEXT[a.type]} vs ${AUTH_TEXT[b.type]})`;
  if (a.type === 1 && a.key !== b.key) return 'authentication key mismatch ("ip ospf authentication-key" is not the same on both routers)';
  if (a.type === 2) {
    if (!a.keys!.length && !b.keys!.length) return null;
    if (!a.keys!.some((x) => b.keys!.some((y) => x.id === y.id && x.key === y.key))) return 'MD5 key mismatch ("ip ospf message-digest-key": the key number and the key must be the same on both routers)';
  }
  return null;
}

export function ospfAdjacency(topo: Topology, st: DerivedState) {
  st.ospf = new Map();
  const devs = Object.values(topo.devices).filter((d) => deviceRoutes(d) && d.ios && d.ios.ospf.length);
  for (const d of devs) {
    const proc = d.ios!.ospf[0];
    const od: OspfDev = { pid: proc.pid, ifaces: [], nbrs: [], problems: [] };
    const nets = [...proc.networks].sort((a, b) => ipToInt(a.wildcard) - ipToInt(b.wildcard));
    for (const i of d.interfaces) {
      if (!i.ip || !i.mask || !st.up.get(key(d.id, i.name))?.proto || !isL3Iface(d, i)) continue;
      // "ip ospf 1 area 0" on the interface comes before the network lines
      const n = i.ospfIf ?? nets.find((x) => wildMatch(i.ip!, x.ip, x.wildcard));
      if (!n) continue;
      const listed = proc.passive.includes(i.name);
      const passive = proc.passiveDefault ? !listed : listed;
      const p2p = i.ospfNetwork ? i.ospfNetwork === 'point-to-point' : i.kind === 'serial' || i.kind === 'tunnel';
      od.ifaces.push({
        iface: i.name,
        ip: i.ip,
        mask: i.mask,
        area: n.area,
        cost: ospfCost(i, proc),
        passive,
        loopback: i.kind === 'loopback',
        serial: p2p,
        prio: i.ospfPriority ?? 1,
        hello: i.ospfHello ?? 10,
        dead: i.ospfDead ?? (i.ospfHello ? i.ospfHello * 4 : 40),
        role: i.kind === 'loopback' ? 'LOOP' : p2p ? 'P2P' : 'WAIT',
        auth: authOf(proc, i, n.area).type,
      });
    }
    od.rid = runningRid(topo, d, 'ospfRun', proc.pid, proc.routerId, () => {
      const loops = d.interfaces.filter((i) => i.kind === 'loopback' && i.ip && !i.shutdown).map((i) => i.ip!);
      const pickMax = (l: string[]) => l.sort((a, b) => ipToInt(b) - ipToInt(a))[0];
      return loops.length ? pickMax(loops) : pickMax(d.interfaces.filter((i) => i.ip && i.kind !== 'tunnel' && st.up.get(key(d.id, i.name))?.proto).map((i) => i.ip!));
    });
    if (!od.rid) od.problems.push('%OSPF-4-NORTRID: OSPF process cannot pick a router-id (no up interface with an IP address)');
    st.ospf.set(d.id, od);
  }
  // duplicate router IDs
  const rids = new Map<string, string>();
  for (const [id, od] of st.ospf) {
    if (!od.rid) continue;
    if (rids.has(od.rid)) {
      const other = topo.devices[rids.get(od.rid)!];
      od.problems.push(`%OSPF-4-DUP_RTRID: duplicate router-id ${od.rid} also used by ${other.name}`);
      st.ospf.get(other.id)!.problems.push(`%OSPF-4-DUP_RTRID: duplicate router-id ${od.rid} also used by ${topo.devices[id].name}`);
    }
    rids.set(od.rid, id);
  }

  // neighbours
  const hello = (src: string) => ({ src, dst: '224.0.0.5', proto: 'ospf' as const, ttl: 1 });
  for (const d of devs) {
    const od = st.ospf.get(d.id)!;
    if (!od.rid) continue;
    const proc = d.ios!.ospf[0];
    for (const oi of od.ifaces) {
      if (oi.passive || oi.loopback) continue;
      const myIf = findIface(d, oi.iface)!;
      const ptp = myIf.kind === 'serial' || myIf.kind === 'tunnel'; // only two routers on the link
      for (const c of l3Peers(topo, st, d.id, myIf)) {
        const pd = topo.devices[c.device];
        const pod = st.ospf.get(c.device);
        if (!pod || !pod.rid || c.device === d.id) continue;
        const pi = pod.ifaces.find((x) => x.iface === c.iface);
        if (!pi || pi.passive) continue;
        const pIface = findIface(pd, c.iface)!;
        const tag = `${d.name} ${oi.iface} <-> ${pd.name} ${c.iface}`;
        const bad = (why: string) => void od.problems.push(`${tag}: ${why}`);
        const sameNet = networkOf(oi.ip, oi.mask) === networkOf(pi.ip, pi.mask);
        if (!ptp && (!sameNet || oi.mask !== pi.mask)) {
          bad(`subnet/mask mismatch (${oi.ip}/${maskToPrefix(oi.mask)} vs ${pi.ip}/${maskToPrefix(pi.mask)})`);
          continue;
        }
        if (ptp && !sameNet) {
          bad('subnet mismatch');
          continue;
        }
        if (oi.area !== pi.area) {
          bad(`area mismatch (area ${oi.area} vs area ${pi.area})`);
          continue;
        }
        if (oi.hello !== pi.hello || oi.dead !== pi.dead) {
          bad(`hello/dead timer mismatch (${oi.hello}/${oi.dead} vs ${pi.hello}/${pi.dead})`);
          continue;
        }
        const pp = pd.ios!.ospf[0];
        const [ka, kb] = [areaOf(proc, oi.area), areaOf(pp, oi.area)];
        if ((ka?.type ?? '') !== (kb?.type ?? '')) {
          bad(`area ${oi.area} is ${kindText(ka)} on ${d.name} and ${kindText(kb)} on ${pd.name} - use the same "area ${oi.area} stub" or "area ${oi.area} nssa" on every router of the area`);
          continue;
        }
        const au = authProblem(authOf(proc, myIf, oi.area), authOf(pp, pIface, oi.area));
        if (au) {
          bad(au);
          continue;
        }
        if (od.rid === pod.rid) continue;
        if (!evalAcl(d.ios!.acls, myIf.aclIn, hello(pi.ip), false).permit || !evalAcl(pd.ios!.acls, pIface.aclIn, hello(oi.ip), false).permit) {
          bad('OSPF hellos blocked by an inbound ACL');
          continue;
        }
        // the routers compare their MTU when they exchange the database; "ip ospf mtu-ignore" on the side with the smaller one switches it off
        const [m1, m2] = [ifMtu(myIf), ifMtu(pIface)];
        const stuck = m1 !== m2 && !(m1 < m2 ? myIf : pIface).ospfMtuIgnore;
        if (stuck) bad(`MTU mismatch (${m1} vs ${m2} bytes): the neighbours stay in EXSTART - use the same "ip mtu" on both ends, or "ip ospf mtu-ignore"`);
        const broken = stuck || oi.serial !== pi.serial;
        if (broken && !stuck) bad(`network type mismatch (${oi.serial ? 'point-to-point' : 'broadcast'} vs ${pi.serial ? 'point-to-point' : 'broadcast'}): the neighbours reach FULL, but no routes are learned over this link - use the same "ip ospf network" on both ends`);
        od.nbrs.push({ rid: pod.rid, prio: pi.prio, state: '', ip: pi.ip, iface: oi.iface, dev: c.device, peerIface: c.iface, broken: broken || undefined, stuck: stuck || undefined });
      }
    }
  }

  // DR/BDR election
  const memory = new Map<Device, NonNullable<Device['runtime']['dr']>>();
  for (const d of devs) {
    const od = st.ospf.get(d.id)!;
    runningNbrs(topo, d.runtime.ospfRun, od.nbrs.length);
    if (!od.rid) continue;
    const mem: NonNullable<Device['runtime']['dr']> = {};
    memory.set(d, mem);
    for (const oi of od.ifaces) {
      if (oi.loopback || oi.passive) continue;
      const nb = od.nbrs.filter((n) => n.iface === oi.iface);
      if (oi.serial) {
        for (const n of nb) n.state = `${n.stuck ? 'EXSTART' : 'FULL'}/  -`;
        continue;
      }
      const old = d.runtime.dr?.[oi.iface];
      const parts = [{ rid: od.rid!, prio: oi.prio, ip: oi.ip, self: true, mem: old }, ...nb.map((n) => ({ rid: n.rid, prio: n.prio, ip: n.ip, self: false, mem: topo.devices[n.dev].runtime.dr?.[n.peerIface] }))];
      const e = electDr(topo, parts);
      mem[oi.iface] = drMemory(topo, old, oi.dead, e);
      if (e === 'wait') {
        for (const n of nb) n.state = '2WAY/DROTHER';
        continue;
      }
      const { dr, bdr } = e;
      oi.dr = dr?.ip;
      oi.bdr = bdr?.ip;
      oi.role = dr?.self ? 'DR' : bdr?.self ? 'BDR' : nb.length ? 'DROTHER' : 'DR';
      if (!nb.length) {
        oi.role = 'DR';
        oi.dr = oi.ip;
      }
      if (nb.length && !dr) od.problems.push(`${d.name} ${oi.iface}: every router on this network has "ip ospf priority 0", so there is no designated router and nobody becomes FULL`);
      for (const n of nb) {
        const nRole = dr && n.rid === dr.rid ? 'DR' : bdr && n.rid === bdr.rid ? 'BDR' : 'DROTHER';
        const full = !!dr && (oi.role === 'DR' || oi.role === 'BDR' || nRole !== 'DROTHER');
        n.state = `${!full ? '2WAY' : n.stuck ? 'EXSTART' : 'FULL'}/${nRole}`;
      }
    }
  }
  for (const od of st.ospf.values()) od.adjProblems = [...od.problems];
  if (topo.live)
    for (const d of Object.values(topo.devices)) {
      const m = memory.get(d);
      if (m && Object.keys(m).length) d.runtime.dr = m;
      else delete d.runtime.dr;
      if (!st.ospf.has(d.id)) delete d.runtime.ospfRun;
    }
}

// ---------------------------------------------------------------------------
// SPF and routes
// ---------------------------------------------------------------------------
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
  code: string;
  tag?: number;
}

function mergeNh(a: RouteNH[], b: RouteNH[]): RouteNH[] {
  const out = [...a];
  for (const h of b) if (!out.some((x) => x.ip === h.ip && x.iface === h.iface)) out.push(h);
  return out;
}
const isAsbr = (k: string) => k.startsWith('asbr|');
const inRange = (k: string, r: { ip: string; mask: string }) => {
  const [p, m] = k.split('/');
  return maskToPrefix(m) >= maskToPrefix(r.mask) && inPrefix(p, networkOf(r.ip, r.mask), r.mask);
};

/** external routes a router originates: summary-address applied, default route added */
function externals(d: Device, list: ExtRoute[], rib: Route[]): { list: ExtRoute[]; discard: string[] } {
  const p = d.ios!.ospf[0];
  let out = list;
  const discard: string[] = [];
  for (const s of p.summaries || []) {
    const k = `${networkOf(s.ip, s.mask)}/${s.mask}`;
    const inside = out.filter((e) => inRange(`${e.prefix}/${e.mask}`, s));
    if (!inside.length) continue;
    out = out.filter((e) => !inside.includes(e));
    if (s.notAdvertise) continue;
    out = [...out, { ...inside[0], prefix: networkOf(s.ip, s.mask), mask: s.mask, metric: Math.min(...inside.map((e) => e.metric)), type: inside.some((e) => e.type !== 1) ? 2 : 1 }];
    discard.push(k);
  }
  if (p.defaultOriginate) {
    const has = rib.some((r) => r.mask === '0.0.0.0' && !r.hidden && !r.code.startsWith('O'));
    if (has || d.ios!.extraLines.includes('__ospf_default_always')) out = [...out.filter((e) => e.mask !== '0.0.0.0'), { prefix: '0.0.0.0', mask: '0.0.0.0', metric: p.defaultOriginateMetric ?? 1, type: p.defaultOriginateType ?? 2, from: 'static' }];
  }
  return { list: out, discard };
}

export function ospfRoutes(topo: Topology, st: DerivedState, ext: Map<string, ExtRoute[]>, connected: Map<string, Set<string>>): Map<string, Route[]> {
  const out = new Map<string, Route[]>();
  const devs = [...st.ospf.keys()].filter((id) => st.ospf.get(id)!.rid);
  const proc = (id: string) => topo.devices[id].ios!.ospf[0];
  const cfg = (id: string, a: number) => areaOf(proc(id), a);
  const nameOf = (id: string) => topo.devices[id].name;
  for (const id of devs) {
    const od = st.ospf.get(id)!;
    od.problems = [...(od.adjProblems || [])];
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
    const od = st.ospf.get(id)!;
    const byName = new Map(od.ifaces.map((x) => [x.iface, x]));
    areas.set(id, new Set(od.ifaces.map((i) => i.area)));
    for (const oi of od.ifaces) {
      ifArea.set(key(id, oi.iface), oi.area);
      if (oi.loopback && !oi.serial) addNet(oi.area, id, { k: `${oi.ip}/255.255.255.255`, cost: oi.cost });
      else addNet(oi.area, id, { k: `${networkOf(oi.ip, oi.mask)}/${oi.mask}`, cost: oi.cost });
      // a secondary address is announced when a network line covers it (or OSPF is configured on the interface)
      const cfgIf = findIface(topo.devices[id], oi.iface);
      for (const x of cfgIf?.secondary ?? []) if (cfgIf!.ospfIf || proc(id).networks.some((w) => wildMatch(x.ip, w.ip, w.wildcard) && w.area === oi.area)) addNet(oi.area, id, { k: `${networkOf(x.ip, x.mask)}/${x.mask}`, cost: oi.cost });
    }
    for (const n of od.nbrs) {
      const oi = byName.get(n.iface)!;
      if (n.broken || (!oi.serial && !oi.dr)) continue;
      if (!st.ospf.get(n.dev)?.nbrs.some((x) => x.dev === id && x.peerIface === n.iface && x.iface === n.peerIface)) continue; // seen from both sides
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
  const vlinks = (id: string) => (proc(id).areas || []).flatMap((a) => (a.vlinks || []).map((v) => ({ ...v, area: a.id })));
  for (const id of devs) {
    const list = vlinks(id);
    if (!list.length) continue;
    const od = st.ospf.get(id)!;
    od.vlinks = list.map((v): OspfVlink => {
      const no = (why: string): OspfVlink => {
        od.problems.push(`virtual link to ${v.rid} through area ${v.area} is down: ${why}`);
        return { area: v.area, rid: v.rid, up: false, why };
      };
      if (v.area === 0) return no('area 0 cannot be the transit area');
      if (cfg(id, v.area)?.type) return no(`area ${v.area} is ${kindText(cfg(id, v.area))}; the transit area must be a normal area`);
      if (!areas.get(id)!.has(v.area)) return no(`this router has no interface in area ${v.area}`);
      if (v.rid === od.rid) return no('that is the router ID of this router - enter the router ID of the other end');
      const peer = devs.find((x) => st.ospf.get(x)!.rid === v.rid);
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
    for (const v of st.ospf.get(id)!.vlinks || []) {
      if (!v.up || !v.dev || !st.ospf.get(v.dev)!.vlinks?.some((x) => x.up && x.dev === id)) continue;
      addEdge(0, id, { to: v.dev, cost: v.cost!, nh: v.nh! });
      areas.get(id)!.add(0);
    }

  // ---- area border routers and external routes
  const abr = new Set(devs.filter((id) => areas.get(id)!.has(0) && areas.get(id)!.size > 1));
  const ext5 = new Map<string, ExtRoute[]>();
  const ext7 = new Map<number, Map<string, ExtRoute[]>>();
  const discard = new Map<string, string[]>();
  for (const id of devs) {
    const od = st.ospf.get(id)!;
    if (abr.has(id)) od.abr = true;
    else if (areas.get(id)!.size > 1) {
      const l = [...areas.get(id)!].sort((a, b) => a - b);
      od.problems.push(`areas ${l.join(' and ')} meet on ${nameOf(id)}, but it has no interface in the backbone (area 0), so it is not an area border router and carries no routes between these areas - connect it to area 0 or use a virtual link ("area N virtual-link ROUTER-ID")`);
    }
    const x = externals(topo.devices[id], ext.get(id) || [], st.routes.get(id) || []);
    if (x.discard.length) discard.set(id, x.discard);
    const normal = [...areas.get(id)!].some((a) => !cfg(id, a)?.type);
    if (x.list.length) {
      od.asbr = true;
      if (normal) ext5.set(id, x.list);
      const nssa = [...areas.get(id)!].filter((a) => cfg(id, a)?.type === 'nssa');
      for (const a of nssa) {
        if (!ext7.has(a)) ext7.set(a, new Map());
        ext7.get(a)!.set(id, x.list.filter((e) => e.mask !== '0.0.0.0'));
      }
      if (!normal && !nssa.length) od.problems.push(`${nameOf(id)} redistributes routes, but all its areas are stub areas: external routes are not sent into a stub area - use "area N nssa" instead`);
    }
    for (const a of areas.get(id)!) {
      const c = cfg(id, a);
      if (c?.type === 'nssa' && c.nssaDefault && !c.noSummary && (abr.has(id) || (st.routes.get(id) || []).some((r) => r.mask === '0.0.0.0'))) {
        if (!ext7.has(a)) ext7.set(a, new Map());
        ext7.get(a)!.set(id, [...(ext7.get(a)!.get(id) || []), { prefix: '0.0.0.0', mask: '0.0.0.0', metric: 1, type: 2, from: 'static' }]);
      }
    }
  }
  // NSSA: the border router with the highest router ID translates type 7 into type 5
  for (const [a, m] of ext7) {
    const tr = [...abr].filter((id) => areas.get(id)!.has(a) && cfg(id, a)?.type === 'nssa').sort((x, y) => ipToInt(st.ospf.get(y)!.rid!) - ipToInt(st.ospf.get(x)!.rid!))[0];
    if (!tr) continue;
    const s = spf(a, tr);
    const add: ExtRoute[] = [];
    for (const [o, list] of m) {
      const dd = s.dist.get(o);
      if (o === tr || dd === undefined) continue;
      for (const e of list) if (e.mask !== '0.0.0.0' && !(ext5.get(tr) || []).some((x) => x.prefix === e.prefix && x.mask === e.mask)) add.push({ ...e, metric: e.type === 1 ? e.metric + dd : e.metric });
    }
    if (!add.length) continue;
    ext5.set(tr, [...(ext5.get(tr) || []), ...add]);
    st.ospf.get(tr)!.asbr = true;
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
      const rk = `${networkOf(r.ip, r.mask)}/${r.mask}`;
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
    const od = st.ospf.get(y)!;
    const d = topo.devices[y];
    const best = new Map<string, Best>();
    const offer = (k: string, b: Best) => {
      const cur = best.get(k);
      const better = !cur || b.rank < cur.rank || (b.rank === cur.rank && (b.cost < cur.cost || (b.cost === cur.cost && b.cost2 < cur.cost2)));
      if (better) best.set(k, b);
      else if (cur && b.rank === cur.rank && b.cost === cur.cost && b.cost2 === cur.cost2 && !cur.own) cur.nh = mergeNh(cur.nh, b.nh);
    };
    const mine = areas.get(y)!;
    for (const a of mine) for (const [k, c] of intra(y, a)) offer(k, { ...c, rank: 1, cost2: 0, code: 'O' });
    const ia = (k: string) => (k === DEF ? 'O*IA' : 'O IA');
    if (mine.has(0)) {
      for (const [k, c] of inter0(y)) offer(k, { ...c, rank: 2, cost2: 0, code: ia(k) });
    } else {
      for (const b of mine) {
        const s = spf(b, y);
        for (const [x, dd] of s.dist) {
          if (x === y || !abr.has(x)) continue;
          for (const [k, c] of intoArea(x, b)) offer(k, { cost: dd + c.cost, nh: s.first.get(x)!, rank: 2, cost2: 0, code: ia(k) });
        }
      }
    }
    const originatesDefault = (ext5.get(y) || []).some((e) => e.mask === '0.0.0.0');
    const extRoute = (e: ExtRoute, path: Cand, letter: 'E' | 'N') => {
      const k = `${e.prefix}/${e.mask}`;
      if (k === DEF && originatesDefault) return;
      const t = e.type ?? 2;
      offer(k, { rank: t === 1 ? 3 : 4, cost: t === 1 ? path.cost + e.metric : e.metric, cost2: t === 1 ? 0 : path.cost, nh: path.nh, code: `O${k === DEF ? '*' : ' '}${letter}${t}`, tag: e.tag });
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
        for (const e of list) if (!(e.mask === '0.0.0.0' && abr.has(y))) extRoute(e, { cost: dd, nh: s.first.get(o)! }, 'N');
      }
    }
    const conn = connected.get(y) || new Set<string>();
    const dist = proc(y).distance;
    const adOf = (rank: number) => (rank === 1 ? dist?.intra : rank === 2 ? dist?.inter : dist?.ext) ?? 110;
    const max = proc(y).maxPaths ?? 4;
    const routes: Route[] = [];
    for (const [k, b] of best) {
      if (isAsbr(k) || b.own || conn.has(k) || !b.nh.length) continue;
      const [prefix, mask] = k.split('/');
      routes.push({ code: b.code, prefix, mask, ad: adOf(b.rank), metric: b.cost, nh: b.nh.slice(0, max), ...(b.tag !== undefined ? { tag: b.tag } : {}) });
    }
    // discard route to Null0 for each summary this router creates (prevents routing loops)
    if (abr.has(y)) {
      for (const a of mine) for (const r of cfg(y, a)?.ranges || []) {
        const inside = [...intra(y, a)].filter(([k]) => !isAsbr(k) && inRange(k, r));
        if (inside.length && !r.notAdvertise) routes.push({ code: 'O', prefix: networkOf(r.ip, r.mask), mask: r.mask, ad: 110, metric: Math.min(...inside.map(([, c]) => c.cost)), nh: [{ iface: 'Null0' }] });
      }
    }
    for (const k of discard.get(y) || []) routes.push({ code: 'O', prefix: k.split('/')[0], mask: k.split('/')[1], ad: 254, metric: 20, nh: [{ iface: 'Null0' }] });
    out.set(y, routes);

    // ABRs and ASBRs this router knows ("show ip ospf border-routers")
    if (abr.size || ext5.size || ext7.size) {
      od.borders = [];
      const asbrs = new Set([...ext5.keys(), ...[...ext7.values()].flatMap((m) => [...m.keys()])]);
      for (const a of mine) {
        const s = spf(a, y);
        for (const [x, cost] of s.dist) if (x !== y && (abr.has(x) || asbrs.has(x))) od.borders.push({ rid: st.ospf.get(x)!.rid!, cost, nh: s.first.get(x)!, abr: abr.has(x), asbr: asbrs.has(x), area: a, intra: true });
      }
      for (const a of ext5.keys()) {
        const p = best.get(`asbr|${a}`);
        if (p && p.rank === 2) od.borders.push({ rid: st.ospf.get(a)!.rid!, cost: p.cost, nh: p.nh, abr: abr.has(a), asbr: true, area: [...mine][0], intra: false });
      }
    }
    void d;
  }

  // ---- link state database: summaries (type 3 / 4) and external LSAs (type 5 / 7)
  st.ospfDb = undefined;
  if (abr.size || ext5.size || ext7.size) {
    const db: NonNullable<DerivedState['ospfDb']> = { sum: new Map(), asbr: new Map(), ext: [], nssa: new Map() };
    const ridOf = (id: string) => st.ospf.get(id)!.rid!;
    const addSum = (area: number, x: string, m: Map<string, Cand>) => {
      for (const [k, c] of m) {
        if (isAsbr(k)) {
          const o = k.slice(5);
          if (o === x) continue;
          if (!db.asbr.has(area)) db.asbr.set(area, []);
          db.asbr.get(area)!.push({ id: ridOf(o), adv: ridOf(x), cost: c.cost });
        } else {
          if (!db.sum.has(area)) db.sum.set(area, []);
          const [prefix, mask] = k.split('/');
          db.sum.get(area)!.push({ prefix, mask, adv: ridOf(x), cost: c.cost });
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
    const line = (id: string, e: ExtRoute) => ({ prefix: e.prefix, mask: e.mask, adv: ridOf(id), metric: e.metric, type: (e.type ?? 2) as 1 | 2, tag: e.tag });
    for (const [id, list] of ext5) for (const e of list) db.ext.push(line(id, e));
    for (const [a, m] of ext7) db.nssa.set(a, [...m].flatMap(([id, list]) => list.map((e) => line(id, e))));
    st.ospfDb = db;
  }
  return out;
}

export type { OspfIf };
