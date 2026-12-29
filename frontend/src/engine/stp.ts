// Spanning tree: PVST+ and Rapid PVST+ (one tree for every VLAN), and MST (IEEE 802.1s: a tree
// for every instance inside a region, and the common tree CIST that connects the regions).
import type { Device, Iface, MstConfig, Topology } from './types';
import type { DerivedState, StpBridge, StpPortInfo, StpVlan } from './compute';
import { carry, farEnds, key } from './l2';
import { findIface, isSwitchType } from './devices';
import { parseVlanList, vlanListToString } from './ip';
import { MST_KEY, stpClock, topologyChange } from './stptime';

export type Bid = { prio: number; mac: string };
const cmpBid = (a: Bid, b: Bid) => a.prio - b.prio || (a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0);

/** PortFast works on this port: set on the port, or by "spanning-tree portfast default" on an access port */
export function portfastOn(d: Device, i: Iface | undefined, trunk: boolean): boolean {
  if (!i) return false;
  if (trunk) return !!i.portfastTrunk;
  return !!i.portfast || !!i.portfastTrunk || (!i.noPortfast && !!d.ios?.extraLines.includes('spanning-tree portfast default'));
}

// ---------------------------------------------------------------------------
// MST: regions and instances
// ---------------------------------------------------------------------------
export const isMst = (d: Device): boolean => d.ios?.stpMode === 'mst';
const sets = new Map<string, Set<number>>();
const vlanSet = (text: string): Set<number> => {
  if (!sets.has(text)) sets.set(text, parseVlanList(text) ?? new Set());
  return sets.get(text)!;
};
/** the instance that carries a VLAN; every VLAN that is not mapped belongs to instance 0 */
export function instanceOf(c: MstConfig | undefined, vlan: number): number {
  for (const [n, l] of Object.entries(c?.map ?? {})) if (vlanSet(l).has(vlan)) return Number(n);
  return 0;
}
export const instancesOf = (c: MstConfig | undefined): number[] => [0, ...Object.keys(c?.map ?? {}).map(Number)].sort((a, b) => a - b);
/** the VLANs of an instance as text */
export function vlansOf(c: MstConfig | undefined, n: number): string {
  if (n) return c?.map[n] ?? 'none';
  const rest = new Set(Array.from({ length: 4094 }, (_, i) => i + 1));
  for (const l of Object.values(c?.map ?? {})) for (const v of vlanSet(l)) rest.delete(v);
  return vlanListToString(rest);
}
/** switches are in one region only when the name, the revision and the whole table are the same */
export const regionKey = (c: MstConfig | undefined): string => JSON.stringify([c?.name ?? '', c?.rev ?? 0, Object.entries(c?.map ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]))]);
/** the number of the port timers for a VLAN: MST has one timer for an instance */
export const timerOf = (d: Device, vlan: number): number => (isMst(d) ? MST_KEY + instanceOf(d.ios?.mst, vlan) : vlan);

export interface StpGroup {
  id: number; // VLAN or instance
  name: string; // VLAN0010, MST1
  info: StpVlan;
}
/** the trees of a switch, as "show spanning-tree" lists them */
export function stpGroups(st: DerivedState, d: Device): StpGroup[] {
  const mst = isMst(d);
  return [...(mst ? st.mst : st.stp)]
    .filter(([, m]) => m.bridges.has(d.id))
    .sort((a, b) => a[0] - b[0])
    .map(([id, info]) => ({ id, name: mst ? `MST${id}` : `VLAN${String(id).padStart(4, '0')}`, info }));
}

// ---------------------------------------------------------------------------
// the calculation: the best BPDU travels from switch to switch
// ---------------------------------------------------------------------------
/** what a switch knows: the root, the cost outside, the regional root, the cost inside its region */
interface Vec {
  root: string;
  rb: Bid;
  ext: number;
  region: string;
  reg: Bid;
  int: number;
  hops: number;
  from: Bid;
  pid: number;
  my: number;
  port?: string;
}
interface Node {
  id: string;
  bid: Bid;
  fixed?: Vec; // it does not learn here (an MST region seen from a VLAN outside)
}
interface Edge {
  x: string;
  px: string;
  y: string;
  py: string;
  same?: boolean; // both ends are in one MST region
}
const cmpVec = (a: Omit<Vec, 'root' | 'region' | 'hops'>, b: Omit<Vec, 'root' | 'region' | 'hops'>) =>
  cmpBid(a.rb, b.rb) || a.ext - b.ext || cmpBid(a.reg, b.reg) || a.int - b.int || cmpBid(a.from, b.from) || a.pid - b.pid || a.my - b.my;
/** the BPDU that goes out of a port; outside of the region the regional root is the sender */
const offer = (v: Vec, bid: Bid, pid: number, same: boolean | undefined) => ({ rb: v.rb, ext: v.ext, reg: v.reg, int: same ? v.int : 0, from: same ? bid : v.reg, pid, my: 0 });

interface Rules {
  cost: (dev: string, port: string) => number;
  pid: (dev: string, port: string) => number;
}
function solve(nodes: Map<string, Node>, edges: Edge[], r: Rules): Map<string, Vec> {
  const out = new Map<string, Vec>();
  const own = (n: Node): Vec => ({ root: n.id, rb: n.bid, ext: 0, region: n.id, reg: n.bid, int: 0, hops: 0, from: n.bid, pid: 0, my: 0 });
  for (const n of nodes.values()) out.set(n.id, n.fixed ?? own(n));
  const by = new Map<string, Edge[]>();
  for (const e of edges) if (nodes.has(e.x) && nodes.has(e.y)) by.set(e.x, [...(by.get(e.x) ?? []), e]);
  const order = [...nodes.values()].sort((a, b) => cmpBid(a.bid, b.bid)).map((n) => n.id);
  const queue = [...order];
  const waiting = new Set(queue);
  for (let steps = 0; queue.length && steps < 200_000; steps++) {
    const id = queue.shift()!;
    waiting.delete(id);
    const n = nodes.get(id)!;
    const old = out.get(id)!;
    if (n.fixed) continue;
    let best = own(n);
    for (const e of by.get(id) ?? []) {
      const y = out.get(e.y)!;
      const o = offer(y, nodes.get(e.y)!.bid, r.pid(e.y, e.py), e.same);
      const c = r.cost(id, e.px);
      const cand: Vec = { ...o, root: y.root, region: e.same ? y.region : id, reg: e.same ? y.reg : n.bid, ext: e.same ? y.ext : y.ext + c, int: e.same ? y.int + c : 0, hops: e.same ? y.hops + 1 : 0, my: r.pid(id, e.px), port: e.px };
      if (cmpVec(cand, best) < 0) best = cand;
    }
    if (cmpVec(best, old) === 0 && best.port === old.port && best.hops === old.hops) continue;
    out.set(id, best);
    // the neighbours look again
    for (const e of by.get(id) ?? [])
      if (!waiting.has(e.y)) {
        waiting.add(e.y);
        queue.push(e.y);
      }
  }
  return out;
}

interface Tree {
  vec: Map<string, Vec>;
  edges: Edge[];
  at: (dev: string, port: string) => Edge[];
  /** is this end of the cable the designated port? */
  designated: (e: Edge) => boolean;
  guard: Map<string, 'ROOT_Inc'>; // dev|port
}
/** solve, and let "spanning-tree guard root" close the ports that hear a better root */
function tree(nodes: Map<string, Node>, edges: Edge[], r: Rules, rootGuard: (dev: string, port: string) => boolean): Tree {
  const guard: Tree['guard'] = new Map();
  let list = edges.filter((e) => nodes.has(e.x) && nodes.has(e.y));
  let vec = solve(nodes, list, r);
  const designated = (e: Edge): boolean => {
    const [a, b] = [vec.get(e.x)!, vec.get(e.y)!];
    if (a.port === e.px) return false;
    return cmpVec(offer(a, nodes.get(e.x)!.bid, r.pid(e.x, e.px), e.same), offer(b, nodes.get(e.y)!.bid, r.pid(e.y, e.py), e.same)) < 0;
  };
  for (let n = 0; n < nodes.size * 2; n++) {
    // the port next to the unwanted root acts first; after that the other ports do not see its BPDUs any more
    const far = (e: Edge) => vec.get(e.y)!.ext + vec.get(e.y)!.int;
    const bad = list.filter((e) => rootGuard(e.x, e.px) && !designated(e)).sort((a, b) => far(a) - far(b))[0];
    if (!bad) break;
    guard.set(`${bad.x}|${bad.px}`, 'ROOT_Inc');
    list = list.filter((e) => !(e.x === bad.x && e.px === bad.px) && !(e.y === bad.x && e.py === bad.px));
    vec = solve(nodes, list, r);
  }
  const by = new Map<string, Edge[]>();
  for (const e of list) by.set(`${e.x}|${e.px}`, [...(by.get(`${e.x}|${e.px}`) ?? []), e]);
  return { vec, edges: list, at: (d, p) => by.get(`${d}|${p}`) ?? [], designated, guard };
}

const shortCost = (bw: number) => (bw >= 10_000_000 ? 2 : bw >= 1_000_000 ? 4 : bw >= 100_000 ? 19 : 100);
const longCost = (bw: number) => Math.max(1, Math.round(20_000_000_000 / bw));

export function computeStp(topo: Topology, st: DerivedState) {
  const bridges = Object.values(topo.devices).filter((d) => isSwitchType(d.type));
  const clock = stpClock(topo);
  if (!bridges.length) return void clock?.end();
  const allVlans = new Set<number>();
  for (const b of bridges) for (const v of st.vlansActive.get(b.id) || []) allVlans.add(v);
  const baseMac = (d: Device) => d.interfaces.find((i) => i.kind === 'vlan')?.mac || d.interfaces[0].mac;
  const dev = (id: string) => topo.devices[id];
  const portNum = (d: Device, port: string) => (port.startsWith('Port-channel') ? 64 + Number(port.replace('Port-channel', '')) : d.interfaces.findIndex((i) => i.name === port) + 1);
  const physOf = (d: Device, port: string) => {
    const ch = st.channels.get(key(d.id, port));
    if (ch) return ch.bundled.find((m) => st.up.get(key(d.id, m))?.line);
    return port;
  };
  const speedOf = (d: Device, port: string) => {
    const ch = st.channels.get(key(d.id, port));
    return ch ? { bw: ch.bundled.reduce((s, m) => s + (findIface(d, m)?.bandwidth || 0), 0), ch: true } : { bw: findIface(d, port)?.bandwidth || 100000, ch: false };
  };
  const costOf = (d: Device, port: string, v: number) => {
    const i = findIface(d, port);
    const own = i?.stpVlan?.[v]?.cost ?? i?.stpCost;
    if (own) return own;
    const { bw, ch } = speedOf(d, port);
    if (d.ios?.extraLines.includes('spanning-tree pathcost method long')) return longCost(bw);
    return ch ? (bw >= 2000000 ? 3 : bw >= 200000 ? 12 : 19) : shortCost(bw);
  };
  const prioOf = (d: Device, port: string, v: number) => {
    const i = findIface(d, port);
    return i?.stpVlan?.[v]?.prio ?? i?.stpPortPriority ?? 128;
  };
  const mstCost = (d: Device, port: string, n: number) => {
    const i = findIface(d, port);
    return i?.stpMst?.[n]?.cost ?? (n === 0 ? i?.stpCost : undefined) ?? longCost(speedOf(d, port).bw || 100000);
  };
  const mstPrio = (d: Device, port: string, n: number) => findIface(d, port)?.stpMst?.[n]?.prio ?? findIface(d, port)?.stpPortPriority ?? 128;
  const untaggedVlan = (d: Device, port: string): number | undefined => {
    const o = st.oper.get(key(d.id, port));
    if (!o) return undefined;
    return o.mode === 'access' ? o.access : o.native;
  };
  const lineUp = (d: Device, port: string) => {
    const phys = physOf(d, port);
    return !!phys && !!st.up.get(key(d.id, phys))?.line;
  };

  // PVID / native VLAN inconsistency detection (per link, once)
  const linkPeers = new Map<string, { b: Device; bp: string }[]>(); // switches on the same cable, or behind the same hub
  for (const d of bridges) {
    for (const port of st.l2Ports.get(d.id) || []) {
      if (!lineUp(d, port)) continue;
      const peers: { b: Device; bp: string }[] = [];
      let p: ReturnType<typeof farEnds>[number] | undefined;
      for (const x of farEnds(topo, st, d.id, physOf(d, port)!)) {
        if (!isSwitchType(x.dev.type) || !x.iface.switchport || !st.up.get(key(x.dev.id, x.iface.name))?.line) continue;
        peers.push({ b: x.dev, bp: st.bundle.get(key(x.dev.id, x.iface.name)) || x.iface.name });
        if (x.direct) p = x;
      }
      linkPeers.set(key(d.id, port), peers);
      if (!p) continue;
      const pport = peers[0].bp;
      const ua = untaggedVlan(d, port);
      const ub = untaggedVlan(p.dev, pport);
      if (ua !== undefined && ub !== undefined && ua !== ub) {
        // the BPDUs of MST do not name a VLAN: only CDP sees the difference
        const mst = isMst(d) && isMst(p.dev);
        if (!mst) {
          st.inconsistent.add(`${d.id}|${port}|${ua}`);
          st.inconsistent.add(`${d.id}|${port}|${ub}`);
        }
        const msg = `${mst ? '' : '%SPANTREE-2-RECV_PVID_ERR / '}%CDP-4-NATIVE_VLAN_MISMATCH: ${d.name} ${port} (VLAN ${ua}) <-> ${p.dev.name} ${pport} (VLAN ${ub})`;
        if (!st.warnings.includes(msg) && !st.warnings.some((w) => w.includes(`${p.dev.name} ${pport} (VLAN ${ub}) <-> ${d.name}`))) st.warnings.push(msg);
      }
    }
  }

  // "spanning-tree guard": ports that are blocked because of the BPDUs they get (or miss)
  const rootGuard = (d: string, p: string) => findIface(dev(d), p)?.stpGuard === 'root';
  /** BPDU filter: no BPDUs pass this link, so both ends think that no switch is there */
  const filtered = (b: Device, p: string, x: Device, xp: string) => !!findIface(b, p)?.bpdufilter || !!findIface(x, xp)?.bpdufilter;
  const loopGuard = (b: Device, p: string) => findIface(b, p)?.stpGuard === 'loop' && !findIface(b, p)?.bpdufilter;
  const guardText = (g: 'ROOT_Inc' | 'LOOP_Inc', b: Device, p: string, where: string) =>
    st.warnings.push(g === 'ROOT_Inc' ? `%SPANTREE-2-ROOTGUARD_BLOCK: Root guard blocking port ${b.name} ${p} on ${where}.` : `%SPANTREE-2-LOOPGUARD_BLOCK: Loop guard blocking port ${b.name} ${p} on ${where}.`);
  const rapidOf = (d: Device) => d.ios?.stpMode === 'rapid-pvst' || isMst(d);
  const roleOf = (t: Tree, b: Device, p: string): StpPortInfo['role'] => {
    if (t.vec.get(b.id)?.port === p) return 'Root';
    const lost = t.at(b.id, p).filter((e) => !t.designated(e));
    return !lost.length ? 'Desg' : lost.every((e) => e.y === b.id) ? 'Back' : 'Altn';
  };
  /** the state of a port that shall forward or not, with the time that it needs */
  const stateOf = (t: Tree, b: Device, p: string, role: StpPortInfo['role'], timer: number, fwdTime: (root: Device) => number | undefined): { state: StpPortInfo['state']; edge: boolean } => {
    const fwd = role !== 'Altn' && role !== 'Back';
    const mine = t.at(b.id, p);
    const edge = portfastOn(b, findIface(b, p), st.oper.get(key(b.id, p))?.mode === 'trunk') && !mine.length;
    if (!clock) return { state: fwd ? 'FWD' : 'BLK', edge };
    // two rapid switches on one cable agree at once; "uplinkfast" lets the next root port forward at once
    const rapid = rapidOf(b) && mine.every((e) => rapidOf(dev(e.y)));
    const now = (rapid && mine.length === 1) || (role === 'Root' && !!b.ios?.extraLines.includes('spanning-tree uplinkfast'));
    const root = dev(t.vec.get(b.id)?.root ?? b.id);
    return { state: clock.state(`${b.id}|${p}|${timer}`, fwd, { edge, now, rapid, delay: (fwdTime(root) ?? 15) * 1000 }), edge };
  };

  // ---------------------------------------------------------------- MST
  const mst = bridges.filter(isMst);
  const cist = mst.length ? computeCist() : undefined;

  // ---------------------------------------------------------------- one tree for every VLAN
  for (const v of [...allVlans].sort((a, b) => a - b)) {
    const inV = bridges.filter((b) => st.vlansActive.get(b.id)?.has(v));
    const t = vlanTree(v, inV, cist);
    const info: StpVlan = { vlan: v, bridges: new Map() };
    for (const b of inV) {
      if (isMst(b)) {
        // the ports of this VLAN do what their instance says
        const m = st.mst.get(instanceOf(b.ios?.mst, v))?.bridges.get(b.id);
        if (!m) continue;
        const ports = m.ports.filter((p) => carry(st, b.id, p.port, v) !== undefined);
        for (const p of ports) if (p.state !== 'FWD') st.blocked.add(`${b.id}|${p.port}|${v}`);
        info.bridges.set(b.id, { ...m, ports });
        continue;
      }
      const vec = t.vec.get(b.id)!;
      const ports: StpPortInfo[] = [];
      for (const p of t.ports.get(b.id)!) {
        const base = { port: p, cost: costOf(b, p, v), prio: prioOf(b, p, v), num: portNum(b, p) };
        const g = t.guard.get(`${b.id}|${p}`) ?? t.loop.get(`${b.id}|${p}`);
        if (g) {
          st.blocked.add(`${b.id}|${p}|${v}`);
          ports.push({ ...base, role: 'Desg', state: 'BLK', edge: false, inconsistent: true, why: g });
          guardText(g, b, p, `VLAN${String(v).padStart(4, '0')}`);
          continue;
        }
        const role = roleOf(t, b, p);
        const s = stateOf(t, b, p, role, v, (r) => (isMst(r) ? r.ios?.mstTimers?.fwd : r.ios?.stpTimers?.[v]?.fwd));
        if (s.state !== 'FWD') st.blocked.add(`${b.id}|${p}|${v}`);
        ports.push({ ...base, role, ...s });
      }
      // inconsistent ports (shown as blocked)
      for (const p of st.l2Ports.get(b.id) || [])
        if (st.inconsistent.has(`${b.id}|${p}|${v}`)) ports.push({ port: p, role: 'Desg', state: 'BLK', cost: costOf(b, p, v), prio: prioOf(b, p, v), num: portNum(b, p), edge: false, inconsistent: true, why: 'PVID_Inc' });
      info.bridges.set(b.id, { dev: b.id, prio: bidOf(b, v).prio, mac: baseMac(b), rootCost: vec.ext, rootPort: vec.port, rootDev: vec.root, ports });
    }
    st.stp.set(v, info);
  }
  for (const k of clock?.end() ?? []) topologyChange(topo, st, k);
  return;

  function bidOf(b: Device, v: number): Bid {
    return { prio: (b.ios?.stpPriority[v] ?? 32768) + v, mac: baseMac(b) };
  }

  /** the tree of one VLAN over the PVST switches; an MST region sends the same root into every VLAN */
  function vlanTree(v: number, inV: Device[], c: Cist | undefined): Tree & { ports: Map<string, string[]>; loop: Map<string, 'LOOP_Inc'>; border: (Edge & { sends: boolean })[] } {
    const ports = new Map(inV.map((b) => [b.id, (st.l2Ports.get(b.id) || []).filter((p) => lineUp(b, p) && carry(st, b.id, p, v) !== undefined)]));
    const loop = new Map<string, 'LOOP_Inc'>();
    const edges: Edge[] = [];
    const border: (Edge & { sends: boolean })[] = [];
    // a region sends BPDUs only out of the ports that are designated in the common tree
    const sends = (b: Device, p: string) => !isMst(b) || (c!.tree.vec.get(b.id)!.port !== p && c!.tree.at(b.id, p).every((e) => c!.tree.designated(e)));
    const nodes = new Map<string, Node>();
    for (const b of inV) {
      const vec = c?.tree.vec.get(b.id);
      if (isMst(b)) nodes.set(b.id, { id: b.id, bid: vec!.reg, fixed: vec });
      else nodes.set(b.id, { id: b.id, bid: bidOf(b, v) });
    }
    for (const b of inV)
      for (const p of ports.get(b.id)!)
        for (const lp of linkPeers.get(key(b.id, p)) || []) {
          if (isMst(b) && isMst(lp.b)) continue;
          if (!ports.get(lp.b.id)?.includes(lp.bp)) continue;
          if (st.inconsistent.has(`${b.id}|${p}|${v}`)) continue;
          if (carry(st, b.id, p, v) !== carry(st, lp.b.id, lp.bp, v)) continue;
          if (c?.broken.has(`${b.id}|${p}`) || c?.broken.has(`${lp.b.id}|${lp.bp}`)) continue;
          if (filtered(b, p, lp.b, lp.bp)) {
            if (loopGuard(b, p)) loop.set(`${b.id}|${p}`, 'LOOP_Inc');
            continue;
          }
          const e = { x: b.id, px: p, y: lp.b.id, py: lp.bp };
          if (isMst(b)) border.push({ ...e, sends: sends(b, p) });
          if (sends(b, p) && sends(lp.b, lp.bp)) edges.push(e);
        }
    const rules: Rules = {
      cost: (d, p) => costOf(dev(d), p, v),
      pid: (d, p) => (isMst(dev(d)) ? mstPrio(dev(d), p, 0) : prioOf(dev(d), p, v)) * 1000 + portNum(dev(d), p),
    };
    return { ...tree(nodes, edges, rules, (d, p) => !isMst(dev(d)) && rootGuard(d, p)), ports, loop, border };
  }

  /** instance 0 (the common tree of all switches), then the instances inside every region */
  function computeCist(): Cist {
    const region = new Map(mst.map((b) => [b.id, regionKey(b.ios?.mst)]));
    const up = new Map(bridges.map((b) => [b.id, (st.l2Ports.get(b.id) || []).filter((p) => lineUp(b, p))]));
    const nodes = new Map<string, Node>();
    // a PVST switch takes part with the tree of VLAN 1
    for (const b of bridges) nodes.set(b.id, { id: b.id, bid: isMst(b) ? { prio: b.ios?.mstPriority?.[0] ?? 32768, mac: baseMac(b) } : bidOf(b, 1) });
    const loop = new Map<string, 'LOOP_Inc'>();
    const all: Edge[] = [];
    for (const b of bridges)
      for (const p of up.get(b.id)!)
        for (const lp of linkPeers.get(key(b.id, p)) || []) {
          if (!up.get(lp.b.id)?.includes(lp.bp)) continue;
          const mine = isMst(b) || isMst(lp.b);
          if (!mine && (carry(st, b.id, p, 1) === undefined || carry(st, b.id, p, 1) !== carry(st, lp.b.id, lp.bp, 1) || st.inconsistent.has(`${b.id}|${p}|1`))) continue;
          if (filtered(b, p, lp.b, lp.bp)) {
            if (isMst(b) && loopGuard(b, p)) loop.set(`${b.id}|${p}`, 'LOOP_Inc');
            continue;
          }
          all.push({ x: b.id, px: p, y: lp.b.id, py: lp.bp, same: isMst(b) && isMst(lp.b) && region.get(b.id) === region.get(lp.b.id) });
        }
    const rules = (n: number): Rules => ({
      cost: (d, p) => (isMst(dev(d)) ? mstCost(dev(d), p, n) : costOf(dev(d), p, 1)),
      pid: (d, p) => (isMst(dev(d)) ? mstPrio(dev(d), p, n) : prioOf(dev(d), p, 1)) * 1000 + portNum(dev(d), p),
    });
    const broken: Cist['broken'] = new Map();
    let t: Tree;
    // PVST simulation: what a PVST switch says about its VLANs must fit to the common tree
    for (let round = 0; ; round++) {
      t = tree(nodes, all.filter((e) => !broken.has(`${e.x}|${e.px}`) && !broken.has(`${e.y}|${e.py}`)), rules(0), (d, p) => isMst(dev(d)) && rootGuard(d, p));
      const c: Cist = { tree: t, broken };
      const before = broken.size;
      if (round < 20 && t.edges.some((e) => isMst(dev(e.x)) && !isMst(dev(e.y))))
        for (const v of [...allVlans].filter((x) => x !== 1)) {
          const inV = bridges.filter((b) => st.vlansActive.get(b.id)?.has(v));
          if (!inV.some(isMst) || inV.every(isMst)) continue;
          const own = new Map(inV.filter((b) => !isMst(b)).map((b) => [b.id, b]));
          const vt = vlanTree(v, inV, c);
          for (const e of vt.border) {
            const theirs = vt.vec.get(e.y)!;
            const root = t.vec.get(e.x)!;
            const claim = `claiming root ${theirs.rb.prio}:${theirs.rb.mac}`;
            // a root outside of the region must be better for every VLAN than the root of VLAN 1
            if (e.sends && own.has(theirs.root) && cmpBid(theirs.rb, root.rb) < 0) broken.set(`${e.x}|${e.px}`, { v, text: `Blocking designated port ${e.px}: Inconsistent superior PVST BPDU received on VLAN ${v}, ${claim}` });
            else if (!e.sends && cmpBid(theirs.rb, root.rb) > 0) broken.set(`${e.x}|${e.px}`, { v, text: `Blocking root port ${e.px}: Inconsistent inferior PVST BPDU received on VLAN ${v}, ${claim}` });
          }
        }
      if (broken.size === before) break;
    }
    for (const [k, x] of broken) st.warnings.push(`%SPANTREE-2-PVSTSIM_FAIL: ${dev(k.split('|')[0]).name}: ${x.text}`);

    const max = new Set(mst.flatMap((b) => instancesOf(b.ios?.mst)));
    for (const n of [...max].sort((a, b) => a - b)) {
      const inN = mst.filter((b) => n === 0 || b.ios?.mst?.map[n]);
      const prio = (b: Device) => (b.ios?.mstPriority?.[n] ?? 32768) + n;
      const inner = n === 0 ? t : tree(new Map(inN.map((b) => [b.id, { id: b.id, bid: { prio: prio(b), mac: baseMac(b) } }])), all.filter((e) => e.same).map((e) => ({ ...e, same: false })), rules(n), rootGuard);
      const info: StpVlan = { vlan: n, bridges: new Map() };
      for (const b of inN) {
        const [vec, c0] = [inner.vec.get(b.id)!, t.vec.get(b.id)!];
        const ports: StpPortInfo[] = [];
        for (const p of up.get(b.id)!) {
          const o = st.oper.get(key(b.id, p));
          // an access port is part of the instance of its VLAN only
          if (n && o?.mode === 'access' && instanceOf(b.ios?.mst, o.access!) !== n) continue;
          const peers = (linkPeers.get(key(b.id, p)) ?? []).filter((x) => !isMst(x.b) || region.get(x.b.id) !== region.get(b.id));
          const base = { port: p, cost: mstCost(b, p, n), prio: mstPrio(b, p, n), num: portNum(b, p), ...(peers.length ? { bound: peers.some((x) => !isMst(x.b)) ? ('PVST' as const) : ('RSTP' as const) } : {}) };
          // root guard at the border counts for all instances, inside for every instance alone
          const g = (n === 0 || peers.length ? t : inner).guard.get(`${b.id}|${p}`) ?? loop.get(`${b.id}|${p}`);
          if (g || broken.has(`${b.id}|${p}`)) {
            ports.push({ ...base, role: 'Desg', state: 'BLK', edge: false, inconsistent: true, why: g ?? 'PVST_Inc' });
            if (g) guardText(g, b, p, `MST${n}`);
            continue;
          }
          // at the border of the region the instances follow instance 0
          const outer = !!peers.length;
          const r0 = outer ? roleOf(t, b, p) : undefined;
          const role = !outer ? roleOf(inner, b, p) : n && r0 === 'Root' ? 'Mstr' : r0!;
          ports.push({ ...base, role, ...stateOf(outer ? t : inner, b, p, role, MST_KEY + n, (r) => (isMst(r) ? r.ios?.mstTimers?.fwd : r.ios?.stpTimers?.[1]?.fwd)) });
        }
        const x: StpBridge = { dev: b.id, prio: prio(b), mac: baseMac(b), rootCost: vec.ext, rootPort: vec.port, rootDev: vec.root, ports };
        if (n === 0) Object.assign(x, { region: c0.region, inner: c0.int, hops: (dev(c0.region).ios?.mstTimers?.hops ?? 20) - c0.hops });
        else x.hops = (dev(vec.root).ios?.mstTimers?.hops ?? 20) - hopsTo(inner, b.id);
        info.bridges.set(b.id, x);
      }
      st.mst.set(n, info);
    }
    return { tree: t, broken };
  }
}
interface Cist {
  tree: Tree;
  broken: Map<string, { v: number; text: string }>; // dev|port of an MST switch
}
/** how many switches away is the root of an instance? */
function hopsTo(t: Tree, id: string): number {
  let n = 0;
  for (let at = id; n < 40; n++) {
    const p = t.vec.get(at)?.port;
    const e = p ? t.at(at, p)[0] : undefined;
    if (!e) return n;
    at = e.y;
  }
  return n;
}
