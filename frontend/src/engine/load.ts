// Traffic that runs all the time (traffic generators, phone calls) and what it does to the lines:
// which interface is full, how the queues share it, what is lost and how long a packet waits.
// Everything is calculated from rates (kbit/s), not packet by packet: that is why a network
// with many flows stays fast, and why the results are the same every time.
import type { Device, Iface, Packet, PolicyClass, PolicyMap, Topology, TrafficFlow } from './types';
import type { DerivedState } from './compute';
import { getState } from './compute';
import { evalAcl } from './acl';
import { sendPacket6 } from './sim6';
import { findIface, shortIfName } from './devices';
import { DEFAULT_CLOCK_RATE } from './cables';
import { key, linksAt } from './l2';
import { newCtx, sendPacket, serviceListening } from './sim';
import { CLASS_DEFAULT, policyOf, qosCount, qosKey, servicePolicy, type PolicerHit } from './qos';
import type { SimCtx } from './steps';
import { voiceIf } from './telephony';
import { channelOf, isAp, radioOf, wifiSpeed } from './wifi';
import { flowEgress, flowIngress } from './netflow';

/** one output port on the way of a flow */
export interface TraceHop {
  dev: string;
  iface: string; // the port with the cable
  pkt: Packet; // as it goes out
  path?: string[]; // classes in the output policy: ["WAN>VOICE"]
  at?: string; // interface with the policy (a sub-interface uses the one of its port)
  police: PolicerHit[]; // policers before this port
  via?: { inIf?: string; nh?: string; inPkt?: Packet; egress?: string }; // a router: where the packet came in
}

export interface ClassLoad {
  offered: number; // kbit/s
  sent: number;
  loss: number; // 0 ... 1
  delay: number; // ms in the queue
  depth: number; // packets that wait
}
export interface PortLoad {
  cap: number;
  offered: number;
  sent: number;
  classes: Map<string, ClassLoad>; // "WAN>VOICE", or "" without a policy
  flows: Set<string>;
  packets: number; // packets per second out
}
export interface FlowLoad {
  ok: boolean;
  why?: string;
  got: number; // kbit/s that arrive
  loss: number;
  delay: number; // ms one way
  jitter: number;
  where?: string; // where the most is lost: "R1 Gi0/1, class class-default"
  hops: TraceHop[];
  pps: number;
  policed: Map<string, { ok: number; ex: number }>; // policer -> kbit/s
  rates: number[]; // kbit/s behind every hop
}
export interface Loads {
  flows: Map<string, FlowLoad>;
  ports: Map<string, PortLoad>; // dev|iface
  policers: Map<string, { ok: number; ex: number }>;
}

/** all flows that run now: the generators that are switched on, and the voice of phone calls (G.711: 80 kbit/s each way) */
export function runningFlows(topo: Topology): TrafficFlow[] {
  const c = lists.get(topo);
  if (c && c.rev === topo.rev && c.traffic === topo.traffic) return c.list;
  const list = findFlows(topo);
  lists.set(topo, { rev: topo.rev, traffic: topo.traffic, list });
  return list;
}
const lists = new WeakMap<Topology, { rev: number; traffic?: TrafficFlow[]; list: TrafficFlow[] }>();
function findFlows(topo: Topology): TrafficFlow[] {
  const out = (topo.traffic ?? []).filter((f) => f.on && topo.devices[f.from]);
  for (const d of Object.values(topo.devices)) {
    const c = d.runtime.call;
    const far = c?.state === 'talking' && !c.audio ? topo.devices[c.with] : undefined;
    const ip = far && voiceIf(far)?.ip;
    if (ip) out.push({ id: `call|${d.id}`, from: d.id, to: ip, name: `Call to ${far.name}`, proto: 'udp', dport: 16384, dscp: 46, kbps: 80, size: 200, on: true });
  }
  return out;
}

/** how much a cable carries in kbit/s */
export function capacity(topo: Topology, st: DerivedState, dev: string, iface: string): number {
  const d = topo.devices[dev];
  const i = findIface(d, iface);
  if (!i) return 1_000_000;
  if (i.kind === 'serial') {
    const l = linksAt(st, dev, iface)[0];
    const far = l && (l.a.device === dev && l.a.iface === iface ? l.b : l.a);
    const other = far && topo.devices[far.device] ? findIface(topo.devices[far.device], far.iface) : undefined;
    const dce = !l?.dce ? undefined : l.dce === dev ? i : other;
    return ((dce?.clockRate ?? i.clockRate ?? other?.clockRate) || DEFAULT_CLOCK_RATE) / 1000;
  }
  if (d.wifi && i.kind === 'wireless') {
    const l = linksAt(st, dev, iface)[0];
    if (l) return wifiSpeed(topo, d, topo.devices[l.b.device]) * 1000;
  }
  if (isAp(d) && iface === radioOf(d)) return (channelOf(d) >= 36 ? 300 : 130) * 1000;
  const p = st.phy.get(key(dev, iface));
  if (p) return p.speed * 1000;
  return i.bandwidth || 100_000;
}

interface Want {
  id: string;
  kbps: number;
  tcp: boolean;
  dscp: number;
  size: number;
  path: string[];
}
interface Share {
  got: number;
  delay: number;
}
const EPS = 1e-6;
/** share a capacity: nobody gets more than he wants, the rest goes to those who want more (by weight) */
function maxMin(cap: number, wants: { kbps: number; w: number }[]): number[] {
  const got = wants.map(() => 0);
  let open = wants.map((_, i) => i).filter((i) => wants[i].kbps > EPS);
  let left = cap;
  while (open.length && left > EPS) {
    const sum = open.reduce((s, i) => s + wants[i].w, 0);
    const full = open.filter((i) => wants[i].kbps - got[i] <= (left * wants[i].w) / sum + EPS);
    if (!full.length) {
      for (const i of open) got[i] += (left * wants[i].w) / sum;
      return got;
    }
    for (const i of full) {
      left -= wants[i].kbps - got[i];
      got[i] = wants[i].kbps;
    }
    open = open.filter((i) => !full.includes(i));
  }
  return got;
}
const sum = (l: { kbps: number }[]) => l.reduce((s, x) => s + x.kbps, 0);
const avgSize = (l: Want[]) => l.reduce((s, x) => s + x.size * x.kbps, 0) / Math.max(EPS, sum(l)) || 500;

interface Queue {
  limit: number; // packets
  fair?: boolean; // a queue for every flow
  red?: boolean; // random early detection
}
/** one queue: first in, first out. TCP slows down, UDP does not: when UDP alone is too much, TCP starves */
function fifo(cap: number, l: Want[], q: Queue): Share[] {
  const need = sum(l);
  const wait = (packets: number) => (packets * avgSize(l) * 8) / Math.max(1, cap);
  if (need <= cap + EPS) {
    const rho = Math.min(0.95, need / Math.max(EPS, cap));
    return l.map((x) => ({ got: x.kbps, delay: (x.size * 8) / Math.max(1, cap) / (1 - rho) }));
  }
  if (q.fair) {
    const got = maxMin(cap, l.map((x) => ({ kbps: x.kbps, w: (x.dscp >> 3) + 1 })));
    // a flow that gets all that it wants waits only for one packet of every other flow
    return l.map((x, i) => ({ got: got[i], delay: got[i] >= x.kbps - EPS ? (l.length * avgSize(l) * 8) / cap : (Math.min(16, q.limit) * x.size * 8) / Math.max(1, got[i]) }));
  }
  const udp = l.filter((x) => !x.tcp);
  const tcp = l.filter((x) => x.tcp);
  const u = sum(udp);
  if (u >= cap) {
    const rest = tcp.length ? cap * 0.02 : 0;
    let share: Map<Want, number>;
    if (q.red) {
      // early drops hit the packets with the higher drop precedence first (AF13 before AF12 before AF11)
      share = new Map();
      let left = cap - rest;
      for (const x of [...udp].sort((a, b) => (b.dscp >> 3) - (a.dscp >> 3) || (a.dscp & 7) - (b.dscp & 7))) {
        const g = Math.min(x.kbps, left);
        share.set(x, g);
        left -= g;
      }
    } else share = new Map(udp.map((x) => [x, (x.kbps * (cap - rest)) / u]));
    return l.map((x) => ({ got: x.tcp ? Math.min(x.kbps, rest / tcp.length) : share.get(x)!, delay: wait(q.limit) }));
  }
  const t = maxMin(cap - u, tcp.map((x) => ({ kbps: x.kbps, w: 1 })));
  return l.map((x) => ({ got: x.tcp ? t[tcp.indexOf(x)] : x.kbps, delay: wait(q.red ? q.limit / 3 : q.limit * 0.8) }));
}

const kbpsOf = (s: { kbps?: number; percent?: number } | undefined, of: number) => (s?.kbps !== undefined ? s.kbps : s?.percent !== undefined ? (of * s.percent) / 100 : 0);

/** the queues of a policy share a line */
function byPolicy(d: Device, pm: PolicyMap, cap: number, bw: number, l: Want[], depth: number, note: (cls: string, w: Want[], s: Share[]) => void): Share[] {
  const at = (x: Want) => x.path[depth]?.slice(pm.name.length + 1) ?? CLASS_DEFAULT;
  const names = [...new Set([...pm.classes.map((c) => c.name), CLASS_DEFAULT])];
  const cls = names.map((n) => ({ n, c: pm.classes.find((c) => c.name === n) ?? ({ name: n } as PolicyClass), l: l.filter((x) => at(x) === n) }));
  const out = new Map<Want, Share>();
  const full = sum(l) > cap + EPS;
  let left = cap;
  // the priority queue is served first; on a full line it gets no more than its rate
  const reserved = cls.filter((x) => x.c.prio).reduce((s, x) => s + kbpsOf(x.c.prio, bw), 0);
  for (const x of cls.filter((y) => y.c.prio)) {
    const r = kbpsOf(x.c.prio, bw);
    const give = Math.min(sum(x.l), full ? r : cap, left);
    const s = fifo(Math.max(give, EPS), x.l, { limit: x.c.limit ?? 64 }).map((y) => ({ got: y.got, delay: (2 * 1500 * 8) / Math.max(1, cap) }));
    left -= give;
    x.l.forEach((w, i) => out.set(w, s[i]));
    note(`${pm.name}>${x.n}`, x.l, s);
  }
  // the others share what is left: first what they are promised, then by the same proportion
  const rest = cls.filter((x) => !x.c.prio);
  const promised = rest.map((x) => (x.c.bw?.remaining !== undefined ? ((bw - reserved) * x.c.bw.remaining) / 100 : kbpsOf(x.c.bw, bw)));
  const free = Math.max(bw * 0.01, bw - reserved - promised.reduce((a, b) => a + b, 0));
  const weight = rest.map((x, i) => promised[i] || (x.n === CLASS_DEFAULT ? free : bw * 0.01));
  const got = maxMin(left, rest.map((x, i) => ({ kbps: Math.min(sum(x.l), x.c.shape ? x.c.shape / 1000 : Infinity), w: weight[i] })));
  rest.forEach((x, i) => {
    const child = x.c.child ? policyOf(d, x.c.child) : undefined;
    const c = Math.max(got[i], EPS);
    const enough = sum(x.l) <= got[i] + EPS;
    const s = child ? byPolicy(d, child, enough ? c * 1.0001 : c, x.c.shape ? x.c.shape / 1000 : c, x.l, depth + 1, note) : enough ? x.l.map((w) => ({ got: w.kbps, delay: ((full ? 3 * 1500 : w.size) * 8) / Math.max(1, cap) })) : fifo(c, x.l, { limit: x.c.limit ?? 64, fair: x.c.fair, red: !!x.c.wred });
    x.l.forEach((w, k) => out.set(w, s[k]));
    note(`${pm.name}>${x.n}`, x.l, s);
  });
  return l.map((x) => out.get(x)!);
}

/** the old queues: "priority-list" (four queues, the high one always first) and "queue-list" (every queue in turn) */
function byList(d: Device, i: Iface, cap: number, l: Want[], pkts: Map<string, Packet>, note: (cls: string, w: Want[], s: Share[]) => void): Share[] | undefined {
  const prio = i.prioGroup !== undefined ? d.ios?.prioLists?.[i.prioGroup] : undefined;
  const cust = i.custList !== undefined ? d.ios?.queueLists?.[i.custList] : undefined;
  const list = prio ?? cust;
  if (!list) return undefined;
  const q = new Map<number, Want[]>();
  for (const w of l) {
    const n = queueOf(d, list, pkts.get(w.id)!, prio ? 2 : 1);
    q.set(n, [...(q.get(n) ?? []), w]);
  }
  const out = new Map<Want, Share>();
  const nos = [...q.keys()].sort((a, b) => a - b);
  const give = prio
    ? (() => {
        let left = cap;
        return nos.map((n) => {
          const g = Math.min(left, sum(q.get(n)!));
          left -= g;
          return g;
        });
      })()
    : maxMin(cap, nos.map((n) => ({ kbps: sum(q.get(n)!), w: n === 0 ? 1e9 : (list.bytes?.[n] ?? 1500) })));
  nos.forEach((n, k) => {
    const s = fifo(Math.max(give[k], EPS), q.get(n)!, { limit: list.limits?.[n] ?? (prio ? [20, 40, 60, 80][n] : 20) });
    q.get(n)!.forEach((w, j) => out.set(w, s[j]));
    note(String(n), q.get(n)!, s);
  });
  return l.map((x) => out.get(x)!);
}
/** the queue of a packet in a "priority-list" or "queue-list" */
export function queueOf(d: Device, list: NonNullable<NonNullable<Device['ios']>['prioLists']>[number], p: Packet, dflt: number): number {
  for (const r of list.rules) {
    if (!r.proto) continue;
    if ((r.proto === 'ipv6') !== !!p.v6) continue;
    if (r.tcp !== undefined && !(p.proto === 'tcp' && (p.dport === r.tcp || p.sport === r.tcp))) continue;
    if (r.udp !== undefined && !(p.proto === 'udp' && (p.dport === r.udp || p.sport === r.udp))) continue;
    if (r.list !== undefined && !inAcl(d, String(r.list), p)) continue;
    return r.q;
  }
  return list.rules.find((r) => !r.proto)?.q ?? dflt;
}
const inAcl = (d: Device, name: string, p: Packet) => !!d.ios?.acls[name] && evalAcl(d.ios.acls, name, p, false).permit;

const cache = new WeakMap<Topology, { rev: number; calls: string; loads: Loads }>();
const busy = new WeakSet<Topology>();

/** the load of all lines; empty when nothing runs */
export function loadsOf(topo: Topology): Loads {
  const none: Loads = { flows: new Map(), ports: new Map(), policers: new Map() };
  if (busy.has(topo)) return none; // the way of the flows is just being looked for
  const list = runningFlows(topo);
  if (!list.length) return none;
  const calls = list.map((f) => `${f.id}${f.kbps}${f.dscp}`).join();
  const c = cache.get(topo);
  if (c && c.rev === topo.rev && c.calls === calls) return c.loads;
  busy.add(topo);
  try {
    const loads = calculate(topo, getState(topo), list);
    cache.set(topo, { rev: topo.rev, calls, loads });
    return loads;
  } finally {
    busy.delete(topo);
  }
}

function calculate(topo: Topology, st: DerivedState, list: TrafficFlow[]): Loads {
  const res: Loads = { flows: new Map(), ports: new Map(), policers: new Map() };
  interface Run {
    f: TrafficFlow;
    size: number;
    hops: TraceHop[];
    stations: string[]; // policers and ports, in this order
    pass: Map<string, number>; // UDP: the part that comes through
    share: Map<string, number>; // TCP: what is possible here
    delay: Map<string, number>;
    out: FlowLoad;
  }
  const runs: Run[] = [];
  for (const f of list) {
    const size = f.size ?? (f.proto === 'tcp' ? 1500 : 500);
    const ctx: SimCtx = newCtx(topo, false);
    ctx.quiet = true;
    ctx.trace = [];
    ctx.pol = [];
    const v6 = f.to.includes(':');
    const pkt: Packet = { src: '', dst: f.to, v6: v6 || undefined, proto: f.proto, sport: 49200, dport: f.dport, ttl: 128, dscp: f.dscp, size, app: f.id.startsWith('call|') || (f.proto === 'udp' && f.dscp === 46) ? 'RTP' : undefined };
    const r = v6 ? sendPacket6(ctx, f.from, pkt) : sendPacket(ctx, f.from, pkt, { noIcmpErrors: true });
    const listens = r.ok && f.proto === 'tcp' ? serviceListening(r.device!, 'tcp', r.pkt.dport!, r.pkt.dst) : undefined;
    const ok = r.ok && (!listens || listens.ok || r.device!.type === 'pc');
    const out: FlowLoad = { ok, why: r.ok ? (ok ? undefined : listens?.reason) : r.reason, got: 0, loss: 0, delay: 0, jitter: 0, hops: ctx.trace, pps: (f.kbps * 1000) / 8 / size, policed: new Map(), rates: [] };
    res.flows.set(f.id, out);
    // UDP is sent also when it does not arrive; TCP without a connection sends nothing
    if (!r.ok && f.proto === 'tcp') continue;
    if (!ok && f.proto === 'tcp') continue;
    const stations: string[] = [];
    for (const h of ctx.trace) stations.push(...h.police.map((p) => `P${p.key}`), `Q${h.dev}|${h.iface}`);
    runs.push({ f, size, hops: ctx.trace, stations, pass: new Map(), share: new Map(), delay: new Map(), out });
  }
  const all = [...new Set(runs.flatMap((r) => r.stations))];
  const policer = new Map<string, PolicerHit>(runs.flatMap((r) => r.hops.flatMap((h) => h.police.map((p) => [`P${p.key}`, p] as const))));
  /** what a flow brings to a station */
  const demand = (r: Run, s: string): number => {
    if (r.f.proto === 'tcp') return r.stations.reduce((m, x) => (x === s ? m : Math.min(m, r.share.get(x) ?? Infinity)), r.f.kbps);
    let v = r.f.kbps;
    for (const x of r.stations) {
      if (x === s) break;
      v *= r.pass.get(x) ?? 1;
    }
    return v;
  };
  for (let round = 0; round < 12; round++) {
    let moved = 0;
    for (const s of all) {
      const here = runs.filter((r) => r.stations.includes(s));
      const want = here.map((r) => demand(r, s));
      let got: Share[];
      if (s[0] === 'P') {
        const p = policer.get(s)!;
        const need = want.reduce((a, b) => a + b, 0);
        const part = !p.drops || need <= p.cir ? 1 : p.cir / need;
        got = want.map((w) => ({ got: w * part, delay: 0 }));
        res.policers.set(p.key, { ok: Math.min(need, p.cir), ex: Math.max(0, need - p.cir) });
        here.forEach((r, i) => r.out.policed.set(p.key, { ok: want[i] * (need > p.cir ? p.cir / need : 1), ex: want[i] * (need > p.cir ? 1 - p.cir / need : 0) }));
      } else got = atPort(topo, st, s.slice(1), here.map((r, i) => ({ r, kbps: want[i] })), res);
      here.forEach((r, i) => {
        const part = want[i] > EPS ? got[i].got / want[i] : 1;
        const old = r.f.proto === 'tcp' ? r.share.get(s) : r.pass.get(s);
        const now = r.f.proto === 'tcp' ? (got[i].got >= want[i] - EPS ? Infinity : got[i].got) : part;
        moved += Math.abs((Number.isFinite(old ?? 1) ? (old ?? 1) : 1e9) - (Number.isFinite(now) ? now : 1e9));
        if (r.f.proto === 'tcp') r.share.set(s, now);
        else r.pass.set(s, now);
        r.delay.set(s, got[i].delay);
      });
    }
    if (moved < 0.001) break;
  }
  for (const r of runs) {
    const o = r.out;
    let v = r.f.proto === 'tcp' ? Math.min(r.f.kbps, ...r.stations.map((s) => r.share.get(s) ?? Infinity)) : r.f.kbps;
    const start = v;
    let most = 0;
    for (const s of r.stations) {
      const before = v;
      if (r.f.proto === 'udp') v *= r.pass.get(s) ?? 1;
      const d = r.delay.get(s) ?? 0;
      o.delay += d;
      o.jitter += d > 5 ? d * 0.3 : d * 0.1;
      const slow = r.f.proto === 'tcp' && Number.isFinite(r.share.get(s) ?? Infinity);
      if (before - v > most + EPS || (slow && !o.where)) {
        most = before - v;
        o.where = placeOf(topo, s, r.hops);
      }
      if (s[0] === 'Q') o.rates.push(v);
    }
    o.got = o.ok ? v : 0;
    o.loss = r.f.proto === 'udp' ? (o.ok ? 1 - v / Math.max(EPS, start) : 1) : 0;
    o.pps = (start * 1000) / 8 / r.size;
  }
  return res;

  function placeOf(t: Topology, s: string, hops: TraceHop[]): string {
    const [dev, ifn, , path] = s.slice(1).split('|');
    if (s[0] === 'P') return `${t.devices[dev].name} ${shortIfName(ifn)}, policer of class ${path.split('>').pop()}`;
    const h = hops.find((x) => x.dev === dev && x.iface === ifn);
    return `${t.devices[dev].name} ${shortIfName(ifn)}${h?.path ? `, class ${h.path[h.path.length - 1].split('>').pop()}` : ''}`;
  }
  /** the output queue of one port */
  function atPort(t: Topology, s: DerivedState, k: string, l: { r: Run; kbps: number }[], out: Loads): Share[] {
    const [dev, ifn] = k.split('|');
    const d = t.devices[dev];
    const cap = capacity(t, s, dev, ifn);
    const hop = (r: Run) => r.hops.find((h) => h.dev === dev && h.iface === ifn)!;
    const wants: Want[] = l.map((x) => ({ id: x.r.f.id, kbps: x.kbps, tcp: x.r.f.proto === 'tcp', dscp: hop(x.r).pkt.dscp ?? 0, size: x.r.size, path: hop(x.r).path ?? [] }));
    const port: PortLoad = { cap, offered: sum(wants), sent: 0, classes: new Map(), flows: new Set(wants.map((w) => w.id)), packets: 0 };
    const note = (cls: string, w: Want[], sh: Share[]) => {
      const offered = sum(w);
      const sent = sh.reduce((a, b) => a + b.got, 0);
      const udp = w.map((x, i) => ({ x, g: sh[i].got })).filter((y) => !y.x.tcp);
      const uo = udp.reduce((a, b) => a + b.x.kbps, 0);
      const delay = w.length ? Math.max(...sh.map((y) => y.delay)) : 0;
      port.classes.set(cls, { offered, sent, loss: uo > EPS ? 1 - udp.reduce((a, b) => a + b.g, 0) / uo : offered > sent + EPS ? 0.01 : 0, delay, depth: offered > sent + EPS ? Math.round((delay * Math.max(sent, 1)) / 8 / avgSize(w)) : 0 });
    };
    const i = findIface(d, ifn)!;
    const h = l[0] && hop(l[0].r);
    const at = h?.at ? findIface(d, h.at) : undefined;
    const pm = d.ios && at ? policyOf(d, servicePolicy(d, at, 'out')?.name) : undefined;
    let sh: Share[] | undefined;
    if (pm) sh = byPolicy(d, pm, cap, i.kind === 'serial' ? Math.min(cap, i.bandwidth || cap) : cap, wants, 0, note);
    else if (d.ios) sh = byList(d, i, cap, wants, new Map(l.map((x) => [x.r.f.id, hop(x.r).pkt])), note);
    if (!sh) {
      sh = fifo(cap, wants, { limit: i.holdQueue?.out ?? 40, fair: !!i.fairQueue });
      note('', wants, sh);
    }
    port.sent = sh.reduce((a, b) => a + b.got, 0);
    port.packets = sh.reduce((a, b, n) => a + (b.got * 1000) / 8 / wants[n].size, 0);
    out.ports.set(k, port);
    return sh;
  }
}

/** what a single packet (a ping) meets at a port: the chance to be lost, and the time in the queue */
export function meets(topo: Topology, hop: Pick<TraceHop, 'dev' | 'iface' | 'path' | 'pkt'>): { loss: number; delay: number } | undefined {
  const p = loadsOf(topo).ports.get(`${hop.dev}|${hop.iface}`);
  if (!p) return undefined;
  const cls = hop.path?.length ? p.classes.get(hop.path[hop.path.length - 1]) : undefined;
  if (cls) return cls;
  if (hop.path?.length) return { loss: 0, delay: 0 };
  const d = topo.devices[hop.dev];
  const i = findIface(d, hop.iface);
  const list = i?.prioGroup !== undefined ? d.ios?.prioLists?.[i.prioGroup] : i?.custList !== undefined ? d.ios?.queueLists?.[i.custList] : undefined;
  if (list) return p.classes.get(String(queueOf(d, list, hop.pkt, i?.prioGroup !== undefined ? 2 : 1))) ?? { loss: 0, delay: 0 };
  const c = p.classes.get('');
  return c && i?.fairQueue ? { loss: 0, delay: Math.min(c.delay, (p.flows.size * 1500 * 8) / p.cap) } : c;
}

/** the time goes on: the counters of the interfaces and classes grow with the traffic */
export function trafficTick(topo: Topology, ms: number) {
  if (!runningFlows(topo).length) return;
  const { flows } = loadsOf(topo);
  const sec = ms / 1000;
  for (const f of runningFlows(topo)) {
    const r = flows.get(f.id);
    if (!r?.hops.length) continue;
    const size = f.size ?? (f.proto === 'tcp' ? 1500 : 500);
    const pk = (kbps: number) => (kbps * 1000 * sec) / 8 / size;
    let v = f.proto === 'tcp' ? r.got : f.kbps;
    r.hops.forEach((h, n) => {
      const d = topo.devices[h.dev];
      for (const p of h.police) {
        const x = r.policed.get(p.key);
        if (!x) continue;
        const [, ifn, dir, path] = p.key.split('|');
        const c = qosCount(d, `${ifn}|${dir}|${path}`);
        c.ok = (c.ok ?? 0) + pk(x.ok);
        c.okB = (c.okB ?? 0) + pk(x.ok) * size;
        c.ex = (c.ex ?? 0) + pk(x.ex);
        c.exB = (c.exB ?? 0) + pk(x.ex) * size;
        if (dir === 'in') {
          c.n += pk(x.ok + x.ex);
          c.b += pk(x.ok + x.ex) * size;
        }
        if (p.drops) v -= x.ex;
      }
      const sent = f.proto === 'tcp' ? r.got : (r.rates[n] ?? v);
      if (h.via) {
        const p0 = h.via.inPkt ?? h.pkt;
        flowIngress(topo, d, h.via.inIf ? findIface(d, h.via.inIf) : undefined, p0, h.via.egress ?? h.iface, h.via.nh, pk(v));
        const eg = findIface(d, h.via.egress ?? h.iface);
        if (eg) flowEgress(topo, d, eg, h.pkt, h.via.inIf, h.via.nh, pk(sent));
      }
      const lost = Math.max(0, v - sent);
      if (h.path && h.at) {
        let where = '';
        for (const p of h.path) {
          where += (where ? '/' : '') + p;
          const c = qosCount(d, qosKey(h.at, 'out', where));
          c.n += pk(v);
          c.b += pk(v) * size;
          c.drop = (c.drop ?? 0) + pk(lost);
          const pc = policyOf(d, p.split('>')[0])?.classes.find((x) => x.name === p.split('>')[1]);
          if (pc?.set) c.mark = (c.mark ?? 0) + pk(v);
        }
      }
      if (d.runtime) {
        const all = (d.runtime.ctr = d.runtime.ctr ?? {});
        const c = (all[h.iface] = all[h.iface] ?? { in: 0, out: 0, crc: 0, late: 0, coll: 0, lost: 0 });
        c.out += pk(sent);
        c.outB = (c.outB ?? 0) + pk(sent) * (size + 18);
        c.drop = (c.drop ?? 0) + pk(lost);
      }
      const next = nextPort(topo, h);
      if (next) {
        const all = (next.d.runtime.ctr = next.d.runtime.ctr ?? {});
        const c = (all[next.port] = all[next.port] ?? { in: 0, out: 0, crc: 0, late: 0, coll: 0, lost: 0 });
        c.in += pk(sent);
        c.inB = (c.inB ?? 0) + pk(sent) * (size + 18);
      }
      v = sent;
    });
  }
}
function nextPort(topo: Topology, h: TraceHop): { d: Device; port: string } | undefined {
  const l = linksAt(getState(topo), h.dev, h.iface)[0];
  if (!l) return undefined;
  const e = l.a.device === h.dev && l.a.iface === h.iface ? l.b : l.a;
  const d = topo.devices[e.device];
  return d && { d, port: e.iface };
}
/** bits and packets per second of an interface, for "show interfaces" */
export function ifRates(topo: Topology, d: Device, ifn: string): { in: number; out: number; pin: number; pout: number; cap: number; offered: number } {
  const { ports } = loadsOf(topo);
  const mine = ports.get(`${d.id}|${ifn}`);
  const l = linksAt(getState(topo), d.id, ifn)[0];
  const e = l && (l.a.device === d.id && l.a.iface === ifn ? l.b : l.a);
  const far = e && ports.get(`${e.device}|${e.iface}`);
  return { in: (far?.sent ?? 0) * 1000, out: (mine?.sent ?? 0) * 1000, pin: far?.packets ?? 0, pout: mine?.packets ?? 0, cap: mine?.cap ?? far?.cap ?? 0, offered: (mine?.offered ?? 0) * 1000 };
}
