// Routing protocols for IPv6: OSPFv3, EIGRP for IPv6 and RIPng, and redistribution between
// them. The routes of OSPF and EIGRP come from the same calculation as for IPv4 (spf.ts,
// dual.ts). A network is a text here: "2001:DB8:1::/64".
import { drMemory, electDr, runningNbrs, runningRid } from './elect';
import type { Device, Eigrp6Process, EigrpSeed, Iface, Ospf6Process, Redist, Rip6Process, RouteSource, Topology } from './types';
import { checkAcl6 } from './acl6';
import type { DerivedState, RouteNH } from './compute';
import { findIface, shortIfName } from './devices';
import { eigrpDelay, type EigrpDev } from './eigrp';
import { dualRoutes } from './dual';
import { authProblem } from './keys';
import { areaRoutes, kindText, type AreaKind, type ExtKey } from './spf';
import { ipToInt } from './ip';
import { ifMtu, key, l3Peers } from './l2';
import { fmt6, inPrefix6, parse6, parseCidr6, prefix6 } from './ip6';
import { globalsOf, linkLocalOf, ospf6Proc, upAt, v6Enabled, type Ospf6Dev, type Rip6Dev, type Route6, type State6 } from './compute6';

export const DEF6 = '::/0';
export const eigrp6Proc = (d: Device): Eigrp6Process | undefined => d.ios?.eigrp6?.[0];
export const rip6Proc = (d: Device): Rip6Process | undefined => d.ios?.rip6?.[0];
export const key6 = (addr: bigint, len: number): string => `${fmt6(prefix6(addr, len))}/${len}`;
const inside = (k: string, net: string): boolean => {
  const [a, b] = [parseCidr6(k), parseCidr6(net)];
  return !!a && !!b && a.len >= b.len && inPrefix6(a.addr, b.addr, b.len);
};
const order = (a: string, b: string) => {
  const [x, y] = [parseCidr6(a)!, parseCidr6(b)!];
  return x.addr < y.addr ? -1 : x.addr > y.addr ? 1 : x.len - y.len;
};
const pickRid = (d: Device, st: DerivedState): string | undefined => {
  const max = (l: string[]) => l.sort((a, b) => ipToInt(b) - ipToInt(a))[0];
  const loops = d.interfaces.filter((i) => i.kind === 'loopback' && i.ip && !i.shutdown).map((i) => i.ip!);
  return loops.length ? max(loops) : max(d.interfaces.filter((i) => i.ip && i.kind !== 'tunnel' && upAt(st, d, i)).map((i) => i.ip!));
};
const isPassive = (p: { passive: string[]; passiveDefault?: boolean } | undefined, ifn: string) => (p?.passiveDefault ? !p.passive.includes(ifn) : !!p?.passive.includes(ifn));

export function ospf6Cost(i: Iface, p?: Ospf6Process): number {
  if (i.ospf6Cost) return i.ospf6Cost;
  if (i.kind === 'loopback') return 1;
  return Math.max(1, Math.floor(((p?.refBw ?? 100) * 1000) / Math.max(i.bandwidth, 1)));
}
export const mtu6 = (i: Iface | undefined): number => i?.ipv6Mtu ?? ifMtu(i);

// ---------------------------------------------------------------------------
// OSPFv3: interfaces, router ID, neighbours, designated router
// ---------------------------------------------------------------------------
function ospf6Adjacency(topo: Topology, st: DerivedState, s6: State6) {
  const devs = Object.values(topo.devices).filter((d) => d.ios && (ospf6Proc(d) || d.interfaces.some((i) => i.ospf6)));
  for (const d of devs) {
    const proc = ospf6Proc(d);
    const od: Ospf6Dev = { pid: proc?.pid ?? d.interfaces.find((i) => i.ospf6)!.ospf6!.pid, ifaces: [], nbrs: [], problems: [] };
    s6.ospf.set(d.id, od);
    if (!d.ios!.ipv6Routing) {
      od.problems.push('% OSPFv3: IPv6 routing is not enabled - configure "ipv6 unicast-routing"');
      continue;
    }
    if (proc?.shutdown) {
      od.problems.push(`% OSPFv3 process ${od.pid} is shut down ("no shutdown" under "ipv6 router ospf ${od.pid}")`);
      continue;
    }
    for (const i of d.interfaces) {
      if (!i.ospf6 || !v6Enabled(d, i) || !upAt(st, d, i)) continue;
      const ll = linkLocalOf(s6, d, i.name);
      if (ll === undefined) continue;
      const p2p = i.ospf6Network ? i.ospf6Network === 'point-to-point' : i.kind === 'serial' || i.kind === 'tunnel';
      od.ifaces.push({
        iface: i.name,
        area: i.ospf6.area,
        cost: ospf6Cost(i, proc),
        passive: isPassive(proc, i.name),
        loopback: i.kind === 'loopback',
        serial: p2p,
        prio: i.ospf6Priority ?? 1,
        hello: i.ospf6Hello ?? 10,
        dead: i.ospf6Dead ?? (i.ospf6Hello ? i.ospf6Hello * 4 : 40),
        ll,
        role: i.kind === 'loopback' ? 'LOOP' : p2p ? 'P2P' : 'WAIT',
      });
    }
    od.rid = runningRid(topo, d, 'ospf6Run', od.pid, proc?.routerId, () => pickRid(d, st));
    if (!od.rid) od.problems.push('%OSPFv3-4-NORTRID: OSPFv3 process could not pick a router-id, please configure manually ("router-id x.x.x.x" under "ipv6 router ospf")');
  }
  const rids = new Map<string, string>();
  for (const [id, od] of s6.ospf) {
    if (!od.rid) continue;
    if (rids.has(od.rid)) {
      od.problems.push(`%OSPFv3-4-DUP_RTRID: duplicate router-id ${od.rid} also used by ${topo.devices[rids.get(od.rid)!].name}`);
      s6.ospf.get(rids.get(od.rid)!)!.problems.push(`%OSPFv3-4-DUP_RTRID: duplicate router-id ${od.rid} also used by ${topo.devices[id].name}`);
    }
    rids.set(od.rid, id);
  }
  // neighbours
  const area = (d: Device, a: number) => ospf6Proc(d)?.areas?.find((x) => x.id === a);
  for (const d of devs) {
    const od = s6.ospf.get(d.id)!;
    if (!od.rid) continue;
    for (const oi of od.ifaces) {
      if (oi.passive || oi.loopback) continue;
      const my = findIface(d, oi.iface)!;
      for (const c of l3Peers(topo, st, d.id, my)) {
        const pd = topo.devices[c.device];
        const pod = s6.ospf.get(c.device);
        if (!pod || !pod.rid || c.device === d.id) continue;
        const pi = pod.ifaces.find((x) => x.iface === c.iface);
        if (!pi || pi.passive) continue;
        const pIf = findIface(pd, c.iface)!;
        const bad = (why: string) => void od.problems.push(`${d.name} ${oi.iface} <-> ${pd.name} ${c.iface}: ${why}`);
        if ((my.ospf6!.inst ?? 0) !== (pIf.ospf6!.inst ?? 0)) {
          bad(`the OSPFv3 instance IDs are not the same (${my.ospf6!.inst ?? 0} vs ${pIf.ospf6!.inst ?? 0})`);
          continue;
        }
        if (oi.area !== pi.area) {
          bad(`OSPFv3 area mismatch (area ${oi.area} vs area ${pi.area})`);
          continue;
        }
        if (oi.hello !== pi.hello || oi.dead !== pi.dead) {
          bad(`OSPFv3 hello/dead timer mismatch (${oi.hello}/${oi.dead} vs ${pi.hello}/${pi.dead})`);
          continue;
        }
        const [ka, kb] = [area(d, oi.area), area(pd, oi.area)];
        if ((ka?.type ?? '') !== (kb?.type ?? '')) {
          bad(`area ${oi.area} is ${kindText(ka)} on ${d.name} and ${kindText(kb)} on ${pd.name} - use the same "area ${oi.area} stub" or "area ${oi.area} nssa" on every router of the area`);
          continue;
        }
        if (od.rid === pod.rid) continue;
        const hello = (src: bigint) => ({ src: fmt6(src), dst: 'FF02::5', proto: 'ospf' as const, ttl: 1, v6: true });
        if (checkAcl6(d, my.acl6In, hello(pi.ll), false)?.permit === false || checkAcl6(pd, pIf.acl6In, hello(oi.ll), false)?.permit === false) {
          bad('OSPFv3 hellos blocked by an inbound IPv6 ACL');
          continue;
        }
        const [m1, m2] = [mtu6(my), mtu6(pIf)];
        const stuck = m1 !== m2 && !(m1 < m2 ? my : pIf).ospf6MtuIgnore;
        if (stuck) bad(`MTU mismatch (${m1} vs ${m2} bytes): the neighbours stay in EXSTART - use the same MTU on both ends, or "ipv6 ospf mtu-ignore"`);
        const broken = stuck || oi.serial !== pi.serial;
        if (broken && !stuck) bad('network type mismatch (point-to-point vs broadcast): no routes are learned over this link - use the same "ipv6 ospf network" on both ends');
        od.nbrs.push({ rid: pod.rid, prio: pi.prio, state: '', ll: pi.ll, ip: fmt6(pi.ll), iface: oi.iface, dev: c.device, peerIface: c.iface, broken: broken || undefined, stuck: stuck || undefined });
      }
    }
  }
  // DR / BDR (elected by priority, then router-id)
  const memory = new Map<Device, NonNullable<Device['runtime']['dr6']>>();
  for (const d of devs) {
    const od = s6.ospf.get(d.id)!;
    runningNbrs(topo, d.runtime.ospf6Run, od.nbrs.length);
    if (!od.rid) continue;
    const mem: NonNullable<Device['runtime']['dr6']> = {};
    memory.set(d, mem);
    for (const oi of od.ifaces) {
      if (oi.loopback || oi.passive) continue;
      const nb = od.nbrs.filter((n) => n.iface === oi.iface);
      if (oi.serial) {
        for (const n of nb) n.state = `${n.stuck ? 'EXSTART' : 'FULL'}/  -`;
        continue;
      }
      const old = d.runtime.dr6?.[oi.iface];
      const parts = [{ rid: od.rid!, prio: oi.prio, self: true, mem: old }, ...nb.map((n) => ({ rid: n.rid, prio: n.prio, self: false, mem: topo.devices[n.dev].runtime.dr6?.[n.peerIface] }))];
      const e = electDr(topo, parts);
      mem[oi.iface] = drMemory(topo, old, oi.dead, e);
      if (e === 'wait') {
        for (const n of nb) n.state = '2WAY/DROTHER';
        continue;
      }
      const { dr, bdr } = e;
      oi.dr = dr?.rid;
      oi.bdr = bdr?.rid;
      oi.role = !nb.length ? 'DR' : dr?.self ? 'DR' : bdr?.self ? 'BDR' : 'DROTHER';
      for (const n of nb) {
        const nRole = dr && n.rid === dr.rid ? 'DR' : bdr && n.rid === bdr.rid ? 'BDR' : 'DROTHER';
        const full = !!dr && (oi.role === 'DR' || oi.role === 'BDR' || nRole !== 'DROTHER');
        n.state = `${!full ? '2WAY' : n.stuck ? 'EXSTART' : 'FULL'}/${nRole}`;
      }
    }
  }
  for (const od of s6.ospf.values()) od.adjProblems = [...od.problems];
  if (!topo.live) return;
  for (const d of Object.values(topo.devices)) {
    const m = memory.get(d);
    if (m && Object.keys(m).length) d.runtime.dr6 = m;
    else delete d.runtime.dr6;
    if (!s6.ospf.has(d.id)) delete d.runtime.ospf6Run;
  }
}

const CODE: Record<AreaKind, string> = { O: 'O', IA: 'OI', E1: 'OE1', E2: 'OE2', N1: 'ON1', N2: 'ON2' };
const nh6 = (l: RouteNH[]) => l.map((h) => ({ ...(h.ip ? { ip: parse6(h.ip)! } : {}), ...(h.iface ? { iface: h.iface } : {}) }));
const toRoute = (k: string, code: string, x: { ad: number; metric: number; nh: RouteNH[]; tag?: number }): Route6 => {
  const c = parseCidr6(k)!;
  return { code, prefix: c.addr, len: c.len, ad: x.ad, metric: x.metric, nh: nh6(x.nh), ...(x.tag !== undefined ? { tag: x.tag } : {}) };
};

function ospf6Routes(topo: Topology, s6: State6, ext: Map<string, ExtKey[]>): Map<string, Route6[]> {
  const devs = [...s6.ospf.keys()].filter((id) => s6.ospf.get(id)!.rid);
  const proc = (id: string): Ospf6Process => ospf6Proc(topo.devices[id]) ?? { pid: 1, passive: [] };
  for (const id of devs) s6.ospf.get(id)!.problems = [...(s6.ospf.get(id)!.adjProblems || [])];
  const rib = (id: string) => s6.routes.get(id) || [];
  const r = areaRoutes({
    devs,
    od: (id) => s6.ospf.get(id)!,
    proc,
    name: (id) => topo.devices[id].name,
    nets: (id) => s6.ospf.get(id)!.ifaces.flatMap((oi) => globalsOf(s6, topo.devices[id], oi.iface).map((a) => ({ area: oi.area, k: oi.loopback && !oi.serial ? `${fmt6(a.addr)}/128` : key6(a.addr, a.len), cost: oi.cost }))),
    ext: (id) => {
      const p = proc(id);
      let list = ext.get(id) || [];
      const discard: string[] = [];
      for (const s of p.summaries || []) {
        const net = `${s.ip}/${s.mask}`;
        const hit = list.filter((e) => inside(e.k, net));
        if (!hit.length) continue;
        list = list.filter((e) => !hit.includes(e));
        if (s.notAdvertise) continue;
        list = [...list, { ...hit[0], k: net, metric: Math.min(...hit.map((e) => e.metric)) }];
        discard.push(net);
      }
      if (p.defaultOriginate && (p.defaultAlways || rib(id).some((x) => x.len === 0 && !x.code.startsWith('O')))) list = [...list.filter((e) => e.k !== DEF6), { k: DEF6, metric: p.defaultOriginateMetric ?? 1, type: p.defaultOriginateType ?? 2, tag: p.pid }];
      return { list, discard };
    },
    hasDefault: (id) => rib(id).some((x) => x.len === 0),
    connected: new Map(devs.map((id) => [id, new Set(rib(id).filter((x) => x.code === 'C' || x.code === 'L').map((x) => `${fmt6(x.prefix)}/${x.len}`))])),
    def: DEF6,
    inRange: (k, x) => inside(k, `${x.ip}/${x.mask}`),
    rangeKey: (x) => `${x.ip}/${x.mask}`,
  });
  s6.ospfDb = r.db;
  return new Map([...r.routes].map(([id, l]) => [id, l.map((x) => toRoute(x.k, CODE[x.kind], x))]));
}

// ---------------------------------------------------------------------------
// EIGRP for IPv6
// ---------------------------------------------------------------------------
function eigrp6Adjacency(topo: Topology, st: DerivedState, s6: State6) {
  const devs = Object.values(topo.devices).filter((d) => eigrp6Proc(d));
  for (const d of devs) {
    const p = eigrp6Proc(d)!;
    const ed: EigrpDev = { asn: p.asn, ifaces: [], nbrs: [], topo: [], problems: [] };
    s6.eigrp.set(d.id, ed);
    const no = (t: string) => void ed.problems.push(t);
    if (!d.ios!.ipv6Routing) {
      no('% EIGRP for IPv6: IPv6 routing is not enabled - configure "ipv6 unicast-routing"');
      continue;
    }
    if (p.shutdown) {
      no(`% EIGRP for IPv6 is shut down on ${d.name} ("no shutdown" under "ipv6 router eigrp ${p.asn}")`);
      continue;
    }
    ed.rid = p.routerId ?? pickRid(d, st);
    if (!ed.rid) {
      no(`% EIGRP for IPv6 on ${d.name} has no router ID: no interface has an IPv4 address, so enter one ("eigrp router-id 1.1.1.1")`);
      continue;
    }
    for (const i of d.interfaces) {
      if (i.eigrp6 === undefined || !v6Enabled(d, i) || !upAt(st, d, i)) continue;
      if (i.eigrp6 !== p.asn) {
        no(`${d.name} ${shortIfName(i.name)}: "ipv6 eigrp ${i.eigrp6}", but the process is "ipv6 router eigrp ${p.asn}"`);
        continue;
      }
      const ll = linkLocalOf(s6, d, i.name);
      if (ll !== undefined) ed.ifaces.push({ iface: i.name, ip: fmt6(ll), mask: '', passive: isPassive(p, i.name), bw: i.bandwidth || 100000, delay: eigrpDelay(i) });
    }
  }
  const kText = (d: Device) => (eigrp6Proc(d)!.weights ?? [1, 0, 1, 0, 0]).join(' ');
  for (const d of devs) {
    const ed = s6.eigrp.get(d.id)!;
    for (const ei of ed.ifaces) {
      const my = findIface(d, ei.iface)!;
      if (ei.passive || my.kind === 'loopback') continue;
      for (const c of l3Peers(topo, st, d.id, my)) {
        const pd = topo.devices[c.device];
        const ped = s6.eigrp.get(c.device);
        const pei = ped?.ifaces.find((x) => x.iface === c.iface);
        if (!ped || !pei || pei.passive || c.device === d.id) continue;
        const bad = (why: string) => void ed.problems.push(`${d.name} ${ei.iface} <-> ${pd.name} ${c.iface}: ${why}`);
        if (ped.asn !== ed.asn) {
          bad(`AS number mismatch (AS ${ed.asn} vs AS ${ped.asn}) - EIGRP neighbours must use the same AS`);
          continue;
        }
        if (kText(d) !== kText(pd)) {
          bad(`K-value mismatch (${kText(d)} vs ${kText(pd)}) - "metric weights" must be the same on both routers`);
          continue;
        }
        const pIf = findIface(pd, c.iface)!;
        const auth = authProblem(d, my.eigrp6Auth?.[ed.asn], pd, pIf.eigrp6Auth?.[ed.asn], true) ?? authProblem(pd, pIf.eigrp6Auth?.[ed.asn], d, my.eigrp6Auth?.[ed.asn], true);
        if (auth) {
          bad(`EIGRP authentication mismatch: ${auth}`);
          continue;
        }
        const hello = (src: string) => ({ src, dst: 'FF02::A', proto: 'eigrp' as const, ttl: 1, v6: true });
        if (checkAcl6(d, my.acl6In, hello(pei.ip), false)?.permit === false || checkAcl6(pd, pIf.acl6In, hello(ei.ip), false)?.permit === false) {
          bad('EIGRP hellos blocked by an inbound IPv6 ACL');
          continue;
        }
        ed.nbrs.push({ ip: pei.ip, iface: ei.iface, dev: c.device, peerIface: c.iface, rid: ped.rid });
      }
    }
  }
  for (const [id, ed] of s6.eigrp) ed.nbrs = ed.nbrs.filter((n) => s6.eigrp.get(n.dev)?.nbrs.some((m) => m.dev === id && m.iface === n.peerIface));
  for (const ed of s6.eigrp.values()) ed.adjProblems = [...ed.problems];
}

type Usable = (dev: string, k: string, ad: number, code: string) => boolean;
interface Ext6 extends ExtKey {
  seed?: EigrpSeed;
  from: RouteSource;
}

function eigrp6Routes(topo: Topology, s6: State6, ext: Map<string, Ext6[]>, usable: Usable): Map<string, Route6[]> {
  const res = s6.eigrp;
  for (const ed of res.values()) ed.problems = [...(ed.adjProblems || [])];
  const proc = (id: string) => eigrp6Proc(topo.devices[id])!;
  const sums = (id: string, ifn: string) => (findIface(topo.devices[id], ifn)?.eigrp6Summary || []).filter((s) => s.asn === res.get(id)!.asn).map((s) => s.prefix);
  const covers = (s: string, k: string) => s !== k && inside(k, s);
  const r = dualRoutes({
    res,
    proc,
    own: (id) => res.get(id)!.ifaces.flatMap((ei) => globalsOf(s6, topo.devices[id], ei.iface).map((a) => ({ k: key6(a.addr, a.len), iface: ei.iface }))),
    ext: (id) => (ext.get(id) || []).map((x) => ({ k: x.k, seed: x.seed!, tag: x.tag, from: x.from })),
    sum: (id, ifn, k) => sums(id, ifn).find((s) => covers(s, k)),
    sums: (id, known) => [...new Set(res.get(id)!.ifaces.flatMap((ei) => sums(id, ei.iface)))].map((k) => ({ k, inside: known.filter((x) => covers(k, x.k)).map((x) => x.k) })),
    def: DEF6,
    usable,
    order,
  });
  return new Map([...r].map(([id, l]) => [id, l.map((x) => toRoute(x.k, x.ext ? 'EX' : 'D', x))]));
}

// ---------------------------------------------------------------------------
// RIPng
// ---------------------------------------------------------------------------
function rip6Adjacency(topo: Topology, st: DerivedState, s6: State6) {
  const on = (i: Iface, p: Rip6Process) => !!i.rip6?.[p.name]?.on;
  const devs = Object.values(topo.devices).filter((d) => d.ios && (rip6Proc(d) || d.interfaces.some((i) => Object.values(i.rip6 ?? {}).some((x) => x.on))));
  for (const d of devs) {
    const p = rip6Proc(d);
    const rd: Rip6Dev = { name: p?.name ?? '', ifaces: [], nbrs: [], db: [], problems: [] };
    s6.rip.set(d.id, rd);
    if (!d.ios!.ipv6Routing) {
      rd.problems.push('% RIPng: IPv6 routing is not enabled - configure "ipv6 unicast-routing"');
      continue;
    }
    if (!p) continue;
    for (const i of d.interfaces) {
      if (!on(i, p) || !v6Enabled(d, i) || !upAt(st, d, i)) continue;
      const ll = linkLocalOf(s6, d, i.name);
      if (ll !== undefined) rd.ifaces.push({ iface: i.name, ll: fmt6(ll), offset: i.rip6![p.name].offset ?? 1, def: i.rip6![p.name].def, sums: i.rip6![p.name].sums ?? [] });
    }
  }
  for (const d of devs) {
    const rd = s6.rip.get(d.id)!;
    for (const ri of rd.ifaces) {
      const my = findIface(d, ri.iface)!;
      if (my.kind === 'loopback') continue;
      for (const c of l3Peers(topo, st, d.id, my)) {
        const pd = topo.devices[c.device];
        const pri = s6.rip.get(c.device)?.ifaces.find((x) => x.iface === c.iface);
        if (!pri || c.device === d.id) continue;
        // the updates of the neighbour come in here
        if (checkAcl6(d, my.acl6In, { src: pri.ll, dst: 'FF02::9', proto: 'udp', sport: 521, dport: 521, ttl: 255, v6: true }, false)?.permit === false) {
          rd.problems.push(`${d.name} ${shortIfName(my.name)}: the RIPng updates of ${pd.name} are blocked by the inbound IPv6 ACL ${my.acl6In}`);
          continue;
        }
        rd.nbrs.push({ ip: pri.ll, iface: ri.iface, dev: c.device, peerIface: c.iface });
      }
    }
  }
  for (const rd of s6.rip.values()) rd.adjProblems = [...rd.problems];
}

type Ent = { metric: number; nhs: { ip: string; iface: string }[]; connected?: string; own?: boolean; redist?: string; tag?: number };
function rip6Routes(topo: Topology, s6: State6, ext: Map<string, Ext6[]>, usable: Usable): Map<string, Route6[]> {
  const tables = new Map<string, Map<string, Ent>>();
  for (const [id, rd] of s6.rip) {
    rd.problems = [...(rd.adjProblems || [])];
    rd.db = [];
    const t = new Map<string, Ent>();
    for (const ri of rd.ifaces) for (const a of globalsOf(s6, topo.devices[id], ri.iface)) t.set(key6(a.addr, a.len), { metric: 1, nhs: [], connected: ri.iface, own: true });
    for (const x of ext.get(id) || []) if (!t.has(x.k)) t.set(x.k, { metric: x.metric, nhs: [], own: true, redist: x.from, tag: x.tag });
    tables.set(id, t);
  }
  const proc = (id: string) => rip6Proc(topo.devices[id])!;
  /** what a router sends out of an interface */
  const updates = (id: string, ifn: string): Map<string, { m: number; tag?: number }> => {
    const out = new Map<string, { m: number; tag?: number }>();
    const rd = s6.rip.get(id)!;
    const ri = rd.ifaces.find((x) => x.iface === ifn)!;
    const p = proc(id);
    if (ri.def !== 'only')
      for (const [k, e] of tables.get(id)!) {
        if (!p.noSplit && (e.connected === ifn || e.nhs.some((n) => n.iface === ifn))) continue; // split horizon
        if (!e.own && !usable(id, k, p.distance ?? 120, 'R')) continue;
        if (ri.def && k === DEF6) continue;
        const s = ri.sums.find((x) => x !== k && inside(k, x));
        const ak = s ?? k;
        if (!out.has(ak) || e.metric < out.get(ak)!.m) out.set(ak, { m: e.metric, tag: e.tag });
      }
    if (ri.def) out.set(DEF6, { m: 1 });
    return out;
  };
  for (let it = 0; it < 64; it++) {
    let changed = false;
    for (const [id, rd] of s6.rip) {
      const t = tables.get(id)!;
      for (const n of rd.nbrs) {
        const offset = rd.ifaces.find((x) => x.iface === n.iface)!.offset;
        for (const [k, { m, tag }] of updates(n.dev, n.peerIface)) {
          const metric = m + offset;
          if (metric > 15) continue;
          const ex = t.get(k);
          if (ex?.own) continue;
          const nh = { ip: n.ip, iface: n.iface };
          if (!ex || metric < ex.metric) t.set(k, { metric, nhs: [nh], tag });
          else if (metric === ex.metric && !ex.nhs.some((x) => x.ip === nh.ip && x.iface === nh.iface) && ex.nhs.length < (proc(id).maxPaths ?? 16)) ex.nhs.push(nh);
          else continue;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const out = new Map<string, Route6[]>();
  for (const [id, rd] of s6.rip) {
    const l: Route6[] = [];
    for (const [k, e] of [...tables.get(id)!].sort((a, b) => order(a[0], b[0]))) {
      rd.db.push({ k, metric: e.metric, connected: e.connected, via: e.nhs, redist: e.redist });
      if (e.nhs.length) l.push(toRoute(k, 'R', { ad: proc(id).distance ?? 120, metric: e.metric, nh: e.nhs, tag: e.tag }));
    }
    rd.updates = (ifn) => [...updates(id, ifn)].map(([k, x]) => ({ k, metric: x.m }));
    out.set(id, l);
  }
  return out;
}

// ---------------------------------------------------------------------------
// redistribution
// ---------------------------------------------------------------------------
type Into = 'ospf' | 'eigrp' | 'rip';
function redistributed6(st: DerivedState, s6: State6, d: Device, list: Redist[], into: Into): { routes: Ext6[]; notes: string[] } {
  const out = new Map<string, Ext6>();
  const notes: string[] = [];
  const rib = s6.routes.get(d.id) || [];
  const o = d.ios!;
  const ifsOf = (p: RouteSource): string[] => (p === 'ospf' ? s6.ospf : p === 'eigrp' ? s6.eigrp : s6.rip).get(d.id)?.ifaces.map((i: { iface: string }) => i.iface) ?? [];
  const mine = new Set(ifsOf(into));
  const seedDef = eigrp6Proc(d)?.defaultMetric;
  const dm = into === 'ospf' ? ospf6Proc(d)?.defaultMetric : into === 'rip' ? rip6Proc(d)?.defaultMetric : undefined;
  void st;
  for (const r of list) {
    const label = `redistribute ${r.from}${r.id ? ' ' + r.id : ''}${r.name ? ' ' + r.name : ''}`;
    const has = r.from === 'ospf' ? s6.ospf.get(d.id)?.pid : r.from === 'eigrp' ? eigrp6Proc(d)?.asn : r.from === 'rip' ? rip6Proc(d)?.name : r.from === 'bgp' ? undefined : 0;
    if (has === undefined || (r.id !== undefined && r.id !== has) || (r.name !== undefined && r.name !== has)) {
      notes.push(`"${label}" on ${d.name} takes nothing: ${r.from === 'bgp' ? 'BGP carries only IPv4 routes in PacketShala' : has === undefined ? `${r.from.toUpperCase()} for IPv6 does not run on this router` : `this router runs ${r.from} ${has}`}`);
      continue;
    }
    const letter = { ospf: 'O', eigrp: 'D', rip: 'R', bgp: 'B', static: 'S', connected: 'C' }[r.from];
    const src = rib.filter((x) => x.len > 0 || r.from !== 'connected').filter((x) => (x.code[0] === letter || (r.from === 'eigrp' && x.code === 'EX')) && x.nh[0]?.iface !== 'Null0');
    // unlike IPv4: the networks of the interfaces themselves come only with "include-connected"
    const own = r.from === 'ospf' || r.from === 'eigrp' || r.from === 'rip' ? rib.filter((x) => x.code === 'C' && ifsOf(r.from).includes(x.nh[0]?.iface ?? '')) : [];
    if (r.own) src.push(...own);
    else if (own.some((x) => !mine.has(x.nh[0]?.iface ?? ''))) notes.push(`"${label}" on ${d.name} leaves out the networks of its own interfaces (${own.map((x) => key6(x.prefix, x.len)).join(', ')}): in IPv6 they come only with "include-connected"`);
    let noMetric = false;
    for (const x of src) {
      if (x.code === 'C' && mine.has(x.nh[0]?.iface ?? '')) continue; // announced by the protocol itself
      if (x.len === 0 && into === 'ospf') continue;
      const e: Ext6 = { k: `${fmt6(x.prefix)}/${x.len}`, metric: 0, from: r.from, tag: r.tag ?? x.tag };
      const local = r.from === 'connected' || r.from === 'static';
      if (into === 'ospf') {
        e.metric = r.metric ?? dm ?? 20;
        e.type = r.metricType ?? 2;
      } else if (into === 'rip') {
        const m = r.metric ?? dm ?? (local || x.code === 'C' ? 1 : x.metric);
        if (m > 15) {
          noMetric = true;
          continue;
        }
        e.metric = Math.max(1, m);
      } else {
        let seed = r.seed ?? seedDef;
        if (!seed && (local || x.code === 'C')) {
          const i = x.nh[0]?.iface ? findIface(d, x.nh[0].iface) : undefined;
          seed = i ? [i.bandwidth || 100000, Math.max(1, Math.round(eigrpDelay(i) / 10)), 255, 1, 1500] : [1000000, 1, 255, 1, 1500];
        }
        if (!seed) {
          noMetric = true;
          continue;
        }
        e.seed = seed;
      }
      if (!out.has(e.k)) out.set(e.k, e);
    }
    if (noMetric) notes.push(`"${label}" on ${d.name}: ${into === 'rip' ? 'the metric is higher than 15, so RIPng treats these routes as unreachable - add "metric 2"' : 'EIGRP needs a metric for these routes - add "metric 10000 100 255 1 1500" or "default-metric"'}`);
  }
  void o;
  return { routes: [...out.values()], notes };
}

/** all dynamic IPv6 routes; put() writes them into the routing tables */
export function computeRouting6(topo: Topology, st: DerivedState, s6: State6, put: (dyn: Map<string, Route6[]>) => void) {
  ospf6Adjacency(topo, st, s6);
  eigrp6Adjacency(topo, st, s6);
  rip6Adjacency(topo, st, s6);
  if (!s6.ospf.size && !s6.eigrp.size && !s6.rip.size) return;
  const ext: Record<Into, Map<string, Ext6[]>> = { ospf: new Map(), eigrp: new Map(), rip: new Map() };
  const now: Record<Into, Map<string, Route6[]>> = { ospf: new Map(), eigrp: new Map(), rip: new Map() };
  const write = () => {
    const all = new Map<string, Route6[]>();
    for (const m of Object.values(now)) for (const [id, l] of m) all.set(id, [...(all.get(id) ?? []), ...l]);
    put(all);
  };
  const usable: Usable = (dev, k, ad, code) => {
    const c = parseCidr6(k)!;
    return !(s6.routes.get(dev) || []).some((r) => r.prefix === c.addr && r.len === c.len && r.code[0] !== code && r.code !== 'EX' && r.code !== 'L' && r.ad < ad);
  };
  const calc = () => {
    if (s6.eigrp.size) now.eigrp = eigrp6Routes(topo, s6, ext.eigrp, usable);
    if (s6.rip.size) now.rip = rip6Routes(topo, s6, ext.rip, usable);
    if (s6.eigrp.size || s6.rip.size) write();
    if (s6.ospf.size) {
      now.ospf = ospf6Routes(topo, s6, ext.ospf);
      write();
    }
  };
  calc();
  const devs = Object.values(topo.devices);
  const lists = (d: Device) => ({ ospf: ospf6Proc(d)?.redist, eigrp: eigrp6Proc(d)?.redist, rip: rip6Proc(d)?.redist });
  const sources = devs.filter((d) => Object.values(lists(d)).some((l) => l?.length));
  if (!sources.length && !devs.some((d) => [ospf6Proc(d), eigrp6Proc(d), rip6Proc(d)].filter(Boolean).length > 1)) return;
  const notes = new Map<string, string[]>();
  const text = (l: Ext6[] | undefined) => (l || []).map((e) => `${e.k}|${e.metric}|${e.type ?? ''}|${e.seed ?? ''}|${e.tag ?? ''}`).sort().join(';');
  const sign = () => devs.map((d) => (s6.routes.get(d.id) || []).map((r) => `${r.code}${r.prefix}/${r.len}>${r.metric}>${r.nh.map((h) => `${h.ip ?? ''}%${h.iface ?? ''}`)}`).join(',')).join('|');
  let settled = false;
  for (let round = 0; round < 14 && !settled; round++) {
    settled = true;
    for (const d of sources) {
      const l = lists(d);
      for (const p of ['eigrp', 'rip', 'ospf'] as const) {
        if (!l[p]?.length || (p === 'ospf' ? s6.ospf : p === 'eigrp' ? s6.eigrp : s6.rip).get(d.id) === undefined) continue;
        const r = redistributed6(st, s6, d, l[p], p);
        notes.set(`${p}|${d.id}`, r.notes);
        if (text(ext[p].get(d.id)) === text(r.routes)) continue;
        ext[p].set(d.id, r.routes);
        settled = false;
        calc();
      }
    }
    const before = sign();
    calc();
    if (sign() !== before) settled = false;
  }
  if (!settled) s6.warnings.push('Route feedback: IPv6 routes are redistributed in both directions at more than one router and the routing tables do not settle.');
  for (const [k, l] of notes) {
    const [p, id] = k.split('|');
    (p === 'ospf' ? s6.ospf : p === 'eigrp' ? s6.eigrp : s6.rip).get(id)?.problems.push(...l);
  }
}
