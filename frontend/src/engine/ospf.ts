// OSPFv2.
// 1. ospfAdjacency: OSPF interfaces, router IDs, neighbours (area, timers, area type,
//    authentication and network type must fit) and the DR / BDR election.
// 2. ospfRoutes: the calculation of spf.ts for IPv4.
import type { Device, Iface, OspfArea, OspfProcess, Topology } from './types';
import { deviceRoutes, ospfCost, type DerivedState, type OspfDev, type OspfIf, type Route, type RouteNH } from './compute';
import { areaRoutes, kindText, type ExtKey } from './spf';
import { distAllows, type ExtRoute } from './redist';
import { findIface, isL3Iface } from './devices';
import { inPrefix, ipToInt, maskToPrefix, networkOf, wildMatch } from './ip';
import { evalAcl } from './acl';
import { ifMtu, key, l3Peers } from './l2';
import { drMemory, electDr, runningNbrs, runningRid } from './elect';

const DEF = '0.0.0.0/0.0.0.0';
const areaOf = (p: OspfProcess, id: number): OspfArea | undefined => p.areas?.find((x) => x.id === id);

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

/** network type of an OSPF interface */
export const ospfNet = (i: Iface): NonNullable<Iface['ospfNetwork']> => i.ospfNetwork ?? (i.frType === 'point-to-point' ? 'point-to-point' : i.encap === 'frame-relay' || i.frType ? 'non-broadcast' : i.kind === 'serial' || i.kind === 'tunnel' || i.kind === 'dialer' ? 'point-to-point' : 'broadcast');
const slow = (n: string) => n === 'non-broadcast' || n === 'point-to-multipoint';

export function ospfAdjacency(topo: Topology, st: DerivedState) {
  st.ospf = new Map();
  const devs = Object.values(topo.devices).filter((d) => deviceRoutes(d) && d.ios && d.ios.ospf.length);
  for (const d of devs) {
    const proc = d.ios!.ospf[0];
    const od: OspfDev = { pid: proc.pid, ifaces: [], nbrs: [], problems: [] };
    const nets = [...proc.networks].sort((a, b) => ipToInt(a.wildcard) - ipToInt(b.wildcard));
    for (const i of d.interfaces) {
      if (!i.ip || !i.mask || i.vrf || !st.up.get(key(d.id, i.name))?.proto || !isL3Iface(d, i)) continue;
      // "ip ospf 1 area 0" on the interface comes before the network lines
      const n = i.ospfIf ?? nets.find((x) => wildMatch(i.ip!, x.ip, x.wildcard));
      if (!n) continue;
      const listed = proc.passive.includes(i.name);
      const passive = proc.passiveDefault ? !listed : listed;
      const net = ospfNet(i);
      const p2p = net.startsWith('point-to-');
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
        hello: i.ospfHello ?? (slow(net) ? 30 : 10),
        dead: i.ospfDead ?? (i.ospfHello ? i.ospfHello * 4 : slow(net) ? 120 : 40),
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
      const nbma = ospfNet(myIf) === 'non-broadcast';
      const wan = st.wan.get(key(d.id, oi.iface));
      for (const c of nbma && wan?.all ? wan.all : l3Peers(topo, st, d.id, myIf)) {
        const pd = topo.devices[c.device];
        const pod = st.ospf.get(c.device);
        if (!pod || !pod.rid || c.device === d.id) continue;
        const pi = pod.ifaces.find((x) => x.iface === c.iface);
        if (!pi || pi.passive) continue;
        const pIface = findIface(pd, c.iface)!;
        // non-broadcast: one of the two must know the other by "neighbor A.B.C.D"
        if (nbma && !proc.nbma?.includes(pi.ip) && !pd.ios!.ospf[0].nbma?.includes(oi.ip)) {
          od.problems.push(`${d.name} ${oi.iface}: the network type is NON_BROADCAST, so OSPF sends no hellos to a group. Write "neighbor ${pi.ip}" under "router ospf", or use another "ip ospf network" type`);
          continue;
        }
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
// routes (the calculation is in spf.ts)
// ---------------------------------------------------------------------------
const inRange = (k: string, r: { ip: string; mask: string }) => {
  const [p, m] = k.split('/');
  return maskToPrefix(m) >= maskToPrefix(r.mask) && inPrefix(p, networkOf(r.ip, r.mask), r.mask);
};
const rangeKey = (r: { ip: string; mask: string }) => `${networkOf(r.ip, r.mask)}/${r.mask}`;

/** external routes a router originates: summary-address applied, default route added */
function externals(d: Device, list: ExtRoute[], rib: Route[]): { list: ExtKey[]; discard: string[] } {
  const p = d.ios!.ospf[0];
  let out: ExtKey[] = list.map((e) => ({ k: `${e.prefix}/${e.mask}`, metric: e.metric, type: e.type, tag: e.tag }));
  const discard: string[] = [];
  for (const s of p.summaries || []) {
    const inside = out.filter((e) => inRange(e.k, s));
    if (!inside.length) continue;
    out = out.filter((e) => !inside.includes(e));
    if (s.notAdvertise) continue;
    out = [...out, { ...inside[0], k: rangeKey(s), metric: Math.min(...inside.map((e) => e.metric)), type: inside.some((e) => e.type !== 1) ? 2 : 1 }];
    discard.push(rangeKey(s));
  }
  if (p.defaultOriginate) {
    const has = rib.some((r) => r.mask === '0.0.0.0' && !r.hidden && !r.code.startsWith('O'));
    if (has || d.ios!.extraLines.includes('__ospf_default_always')) out = [...out.filter((e) => e.k !== DEF), { k: DEF, metric: p.defaultOriginateMetric ?? 1, type: p.defaultOriginateType ?? 2 }];
  }
  return { list: out, discard };
}

export function ospfRoutes(topo: Topology, st: DerivedState, ext: Map<string, ExtRoute[]>, connected: Map<string, Set<string>>): Map<string, Route[]> {
  const devs = [...st.ospf.keys()].filter((id) => st.ospf.get(id)!.rid);
  const proc = (id: string) => topo.devices[id].ios!.ospf[0];
  for (const id of devs) st.ospf.get(id)!.problems = [...(st.ospf.get(id)!.adjProblems || [])];
  const r = areaRoutes({
    devs,
    od: (id) => st.ospf.get(id)!,
    proc,
    name: (id) => topo.devices[id].name,
    nets: (id) =>
      st.ospf.get(id)!.ifaces.flatMap((oi) => {
        const own = { area: oi.area, k: oi.loopback && !oi.serial ? `${oi.ip}/255.255.255.255` : `${networkOf(oi.ip, oi.mask)}/${oi.mask}`, cost: oi.cost };
        // a secondary address is announced when a network line covers it (or OSPF is configured on the interface)
        const cfgIf = findIface(topo.devices[id], oi.iface);
        return [own, ...(cfgIf?.secondary ?? []).filter((x) => cfgIf!.ospfIf || proc(id).networks.some((w) => wildMatch(x.ip, w.ip, w.wildcard) && w.area === oi.area)).map((x) => ({ area: oi.area, k: `${networkOf(x.ip, x.mask)}/${x.mask}`, cost: oi.cost }))];
      }),
    ext: (id) => externals(topo.devices[id], ext.get(id) || [], st.routes.get(id) || []),
    hasDefault: (id) => (st.routes.get(id) || []).some((x) => x.mask === '0.0.0.0'),
    connected,
    def: DEF,
    inRange,
    rangeKey,
  });
  const split = (k: string) => {
    const [prefix, mask] = k.split('/');
    return { prefix, mask };
  };
  const out = new Map<string, Route[]>();
  // "distribute-list ... in" keeps a route out of the routing table; the database stays the same on all routers
  const takes = (id: string, k: string, nh: RouteNH[]) => {
    const dl = proc(id).dist;
    if (!dl?.length) return true;
    const { prefix, mask } = split(k);
    return nh.some((h) => distAllows(topo.devices[id], dl, 'in', h.iface, prefix, mask));
  };
  for (const [id, l] of r.routes) out.set(id, l.filter((x) => takes(id, x.k, x.nh)).map(({ k, kind, ...x }) => ({ code: kind === 'O' ? 'O' : `O${k === DEF ? '*' : ' '}${kind}`, ...split(k), ...x })));
  const line = ({ k, adv, metric, type, tag }: { k: string; adv: string } & ExtKey) => ({ ...split(k), adv, metric, type: (type ?? 2) as 1 | 2, tag });
  st.ospfDb = r.db && { sum: new Map([...r.db.sum].map(([a, l]) => [a, l.map(({ k, ...x }) => ({ ...split(k), ...x }))])), asbr: r.db.asbr, ext: r.db.ext.map(line), nssa: new Map([...r.db.nssa].map(([a, l]) => [a, l.map(line)])) };
  return out;
}

export type { OspfIf };
