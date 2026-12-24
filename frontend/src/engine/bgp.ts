// BGP version 4 (IPv4 unicast), the basic part: neighbour sessions (eBGP and iBGP),
// "network" and "redistribute", AS path, next hop, the best path decision and the
// rule that routes learned from an iBGP neighbour are not sent to other iBGP neighbours.
import type { BgpNeighbor, BgpProcess, Device, Packet, Topology } from './types';
import { deviceRoutes, lpm, type DerivedState, type Route } from './compute';
import type { ExtRoute } from './redist';
import { findIface } from './devices';
import { ipToInt, networkOf, sameSubnet } from './ip';
import { probe, tableEgress } from './probe';
import { key } from './l2';

export interface BgpPath {
  via: string; // neighbour address, "0.0.0.0" for own routes
  viaDev?: string;
  asPath: number[];
  nh: string;
  origin: 'i' | '?';
  med: number;
  lp: number;
  weight: number;
  ibgp: boolean;
  local?: boolean;
  rrClient?: boolean; // learned from a route reflector client
  rid: string;
  valid: boolean;
  igp: number; // metric to the next hop
  best?: boolean;
}
export interface BgpNbrState {
  ip: string;
  remoteAs?: number;
  ibgp: boolean;
  state: 'Idle' | 'Idle (Admin)' | 'Active' | 'Established';
  why?: string;
  local?: string; // own address of the session
  dev?: string;
  peerRid?: string;
  received: number;
  sent: number;
}
export interface BgpDev {
  asn: number;
  rid?: string;
  nbrs: BgpNbrState[];
  table: Map<string, BgpPath[]>; // prefix/mask -> paths
  problems: string[];
}

export function bgpRouterId(d: Device, st: DerivedState): string | undefined {
  if (d.ios?.bgp?.routerId) return d.ios.bgp.routerId;
  const up = d.interfaces.filter((i) => i.ip && st.up.get(key(d.id, i.name))?.proto);
  const max = (l: string[]) => l.sort((a, b) => ipToInt(b) - ipToInt(a))[0];
  const loops = up.filter((i) => i.kind === 'loopback').map((i) => i.ip!);
  return loops.length ? max(loops) : max(up.map((i) => i.ip!));
}

const connectedTo = (d: Device, st: DerivedState, ip: string) => d.interfaces.some((i) => i.ip && i.mask && st.up.get(key(d.id, i.name))?.proto && sameSubnet(ip, i.ip, i.mask));

/** own address of a session: update-source, or the address of the exit interface */
function localAddress(d: Device, st: DerivedState, n: BgpNeighbor): string | undefined {
  if (n.updateSource) {
    const i = findIface(d, n.updateSource);
    return i?.ip && st.up.get(key(d.id, i.name))?.proto ? i.ip : undefined;
  }
  const e = tableEgress(d, st, n.ip);
  return e ? findIface(d, e.iface)?.ip : undefined;
}

/** state of every neighbour, with the reason when it is not Established */
export function bgpSessions(topo: Topology, st: DerivedState): Map<string, BgpDev> {
  const res = new Map<string, BgpDev>();
  const devs = Object.values(topo.devices).filter((d) => deviceRoutes(d) && d.ios?.bgp);
  for (const d of devs) {
    const p = d.ios!.bgp!;
    res.set(d.id, { asn: p.asn, rid: bgpRouterId(d, st), nbrs: [], table: new Map(), problems: [] });
  }
  const owner = (ip: string) => devs.find((x) => x.interfaces.some((i) => i.ip === ip && st.up.get(key(x.id, i.name))?.proto));
  for (const d of devs) {
    const p = d.ios!.bgp!;
    const bd = res.get(d.id)!;
    for (const n of p.neighbors) {
      const s: BgpNbrState = { ip: n.ip, remoteAs: n.remoteAs, ibgp: n.remoteAs === p.asn, state: 'Idle', received: 0, sent: 0 };
      bd.nbrs.push(s);
      const no = (state: BgpNbrState['state'], why: string) => {
        s.state = state;
        s.why = why;
        if (state !== 'Idle (Admin)') bd.problems.push(`${d.name}: BGP neighbor ${n.ip} is ${state}: ${why}`);
      };
      if (n.remoteAs === undefined) {
        no('Idle', `"neighbor ${n.ip} remote-as AS-NUMBER" is missing`);
        continue;
      }
      if (n.shutdown) {
        no('Idle (Admin)', 'the neighbor is shut down');
        continue;
      }
      if (!bd.rid) {
        no('Idle', 'the router has no router ID (no up interface with an IP address)');
        continue;
      }
      const r = lpm(st.routes.get(d.id) || [], n.ip);
      if (!r) {
        no('Idle', `no route to ${n.ip} in the routing table`);
        continue;
      }
      if (!s.ibgp && !n.multihop && !connectedTo(d, st, n.ip)) {
        no('Idle', `${n.ip} is not directly connected. eBGP neighbors must be on a common link; between loopbacks use "neighbor ${n.ip} ebgp-multihop 2"`);
        continue;
      }
      const local = localAddress(d, st, n);
      if (!local) {
        no('Idle', n.updateSource ? `the update-source ${n.updateSource} is down or has no IP address` : `no source address towards ${n.ip}`);
        continue;
      }
      s.local = local;
      const pd = owner(n.ip);
      if (!pd) {
        no('Active', `no BGP router with the address ${n.ip} answers`);
        continue;
      }
      if (pd.id === d.id) {
        no('Idle', `${n.ip} is an address of this router itself`);
        continue;
      }
      const pp = pd.ios!.bgp!;
      const back = pp.neighbors.find((x) => x.ip === local);
      if (n.remoteAs !== pp.asn) {
        no('Active', `wrong AS number: ${pd.name} is in AS ${pp.asn}, but "remote-as ${n.remoteAs}" is configured here`);
        continue;
      }
      if (!back) {
        no('Active', `${pd.name} has no "neighbor ${local}": this router opens the session from ${local}${n.updateSource || !pp.neighbors.some((x) => connectedSame(d, x.ip)) ? '' : ` - check "update-source"`}`);
        continue;
      }
      if (back.remoteAs !== p.asn) {
        no('Active', `${pd.name} expects AS ${back.remoteAs ?? '-'} for ${local}, but this router is in AS ${p.asn}`);
        continue;
      }
      if (back.shutdown) {
        no('Active', `the neighbor is shut down on ${pd.name}`);
        continue;
      }
      if ((n.password ?? '') !== (back.password ?? '')) {
        no('Active', '%TCP-6-BADAUTH: the MD5 password is not the same on both routers');
        continue;
      }
      if (bgpRouterId(pd, st) === bd.rid) {
        no('Idle', `both routers have the same BGP router ID ${bd.rid}`);
        continue;
      }
      const backLocal = localAddress(pd, st, back);
      if (backLocal !== n.ip && lpm(st.routes.get(pd.id) || [], local) === undefined) {
        no('Active', `${pd.name} has no route back to ${local}`);
        continue;
      }
      // at least one side needs a real route (a session is not opened over the default route)
      const rb = lpm(st.routes.get(pd.id) || [], local);
      if (r.mask === '0.0.0.0' && (!rb || rb.mask === '0.0.0.0')) {
        no('Idle', 'both routers reach each other only over a default route; BGP does not open a session over it');
        continue;
      }
      // TCP port 179: one of the two sides must be able to open the connection
      const ttl = (x: BgpNeighbor, ibgp: boolean) => (ibgp ? 255 : (x.multihop ?? 1));
      const seg = (src: string, dst: string, t: number, reply: boolean): Packet => ({ src, dst, proto: 'tcp', ttl: t, sport: reply ? 179 : 41000, dport: reply ? 41000 : 179, reply, app: 'BGP' });
      const ta = ttl(n, s.ibgp);
      const tb = ttl(back, s.ibgp);
      const a1 = probe(topo, st, d, seg(local, n.ip, ta, false));
      const a2 = a1.ok ? probe(topo, st, pd, seg(n.ip, local, tb, true)) : a1;
      if (!a2.ok) {
        const b1 = probe(topo, st, pd, seg(n.ip, local, tb, false));
        const b2 = b1.ok ? probe(topo, st, d, seg(local, n.ip, ta, true)) : b1;
        if (!b2.ok) {
          no('Active', `the TCP connection to port 179 does not come up: ${a2.reason === 'ttl-exceeded' ? 'too many hops for "ebgp-multihop"' : a2.reason}`);
          continue;
        }
      }
      s.state = 'Established';
      s.dev = pd.id;
      s.peerRid = bgpRouterId(pd, st);
    }
  }
  return res;
}
/** is ip an address of device d? */
const connectedSame = (d: Device, ip: string) => d.interfaces.some((i) => i.ip === ip);

const ORIGIN = { i: 0, '?': 1 };

function better(a: BgpPath, b: BgpPath): boolean {
  if (a.valid !== b.valid) return a.valid;
  if (a.weight !== b.weight) return a.weight > b.weight;
  if (a.lp !== b.lp) return a.lp > b.lp;
  if (!!a.local !== !!b.local) return !!a.local;
  if (a.asPath.length !== b.asPath.length) return a.asPath.length < b.asPath.length;
  if (a.origin !== b.origin) return ORIGIN[a.origin] < ORIGIN[b.origin];
  if (a.asPath[0] === b.asPath[0] && a.med !== b.med) return a.med < b.med;
  if (a.ibgp !== b.ibgp) return !a.ibgp;
  if (a.igp !== b.igp) return a.igp < b.igp;
  if (a.rid !== b.rid) return ipToInt(a.rid || '0.0.0.0') < ipToInt(b.rid || '0.0.0.0');
  return ipToInt(a.via) < ipToInt(b.via);
}

/** exchange the routes until nothing changes; the result is the BGP part of every routing table */
export function bgpRoutes(topo: Topology, st: DerivedState, ext: Map<string, ExtRoute[]>): Map<string, Route[]> {
  const out = new Map<string, Route[]>();
  const res = bgpSessions(topo, st);
  st.bgp = res;
  if (!res.size) return out;
  const proc = (id: string): BgpProcess => topo.devices[id].ios!.bgp!;
  // own routes
  const own = new Map<string, Map<string, BgpPath>>();
  for (const [id, bd] of res) {
    const p = proc(id);
    const rib = (st.routes.get(id) || []).filter((r) => !r.code.startsWith('B'));
    const m = new Map<string, BgpPath>();
    const mine = (nh: string, med: number, origin: 'i' | '?'): BgpPath => ({ via: '0.0.0.0', asPath: [], nh, origin, med, lp: p.localPref ?? 100, weight: 32768, ibgp: false, local: true, rid: bd.rid ?? '0.0.0.0', valid: true, igp: 0 });
    for (const n of p.networks) {
      const net = networkOf(n.ip, n.mask);
      const r = rib.find((x) => x.prefix === net && x.mask === n.mask && x.code !== 'L');
      if (!r) {
        const near = rib.find((x) => x.code !== 'L' && x.prefix === net);
        bd.problems.push(`${topo.devices[id].name}: BGP "network ${n.ip} mask ${n.mask}" is not advertised: the routing table has no route with exactly this prefix and mask${near ? ` (it has ${near.prefix} ${near.mask})` : ''}`);
        continue;
      }
      m.set(`${net}/${n.mask}`, mine(r.nh[0]?.ip ?? '0.0.0.0', r.metric, 'i'));
    }
    for (const e of ext.get(id) || []) {
      const k = `${e.prefix}/${e.mask}`;
      if (!m.has(k)) {
        const r = rib.find((x) => x.prefix === e.prefix && x.mask === e.mask && x.code !== 'L');
        m.set(k, mine(r?.nh[0]?.ip ?? '0.0.0.0', e.metric, '?'));
      }
    }
    own.set(id, m);
  }
  let best = new Map<string, Map<string, BgpPath>>();
  for (const [id, m] of own) best.set(id, new Map(m));
  const reach = new Map<string, number | null>();
  const nextHop = (id: string, nh: string): number | null => {
    const k = `${id}|${nh}`;
    const old = reach.get(k);
    if (old !== undefined) return old;
    const r = lpm((st.routes.get(id) || []).filter((x) => !x.code.startsWith('B')), nh);
    const v = r ? r.metric : null;
    reach.set(k, v);
    return v;
  };
  const advertise = (from: string, to: string, fs: BgpNbrState, fn: BgpNeighbor): Map<string, BgpPath> => {
    const p = proc(from);
    const bd = res.get(from)!;
    const m = new Map<string, BgpPath>();
    for (const [k, b] of best.get(from)!) {
      if (!b.valid || b.viaDev === to) continue;
      if (fs.ibgp && b.ibgp && !b.rrClient && !fn.rrClient) continue; // iBGP split horizon
      const nh = !fs.ibgp || b.local || fn.nextHopSelf ? (b.local && fs.ibgp && b.nh !== '0.0.0.0' && !fn.nextHopSelf ? b.nh : fs.local!) : b.nh;
      m.set(k, { ...b, asPath: fs.ibgp ? b.asPath : [p.asn, ...b.asPath], nh, med: fs.ibgp || b.local ? b.med : 0, local: undefined, weight: 0, viaDev: from, via: '', rid: bd.rid ?? '0.0.0.0' });
    }
    const hasDefault = p.defaultInfo && (st.routes.get(from) || []).some((r) => r.mask === '0.0.0.0' && !r.code.startsWith('B'));
    if (fn.defaultOriginate || hasDefault) m.set('0.0.0.0/0.0.0.0', { via: '', viaDev: from, asPath: fs.ibgp ? [] : [p.asn], nh: fs.local!, origin: 'i', med: 0, lp: 100, weight: 0, ibgp: false, rid: bd.rid ?? '0.0.0.0', valid: true, igp: 0 });
    return m;
  };
  let tables = new Map<string, Map<string, BgpPath[]>>();
  for (let round = 0; round < 40; round++) {
    tables = new Map();
    for (const [id, bd] of res) {
      const p = proc(id);
      const t = new Map<string, BgpPath[]>();
      for (const [k, x] of own.get(id)!) t.set(k, [{ ...x }]);
      for (const s of bd.nbrs) {
        if (s.state !== 'Established') continue;
        const cfg = p.neighbors.find((n) => n.ip === s.ip)!;
        const peer = res.get(s.dev!)!;
        const ps = peer.nbrs.find((n) => n.ip === s.local && n.state === 'Established');
        if (!ps) continue;
        const pn = proc(s.dev!).neighbors.find((n) => n.ip === ps.ip)!;
        const adv = advertise(s.dev!, id, ps, pn);
        s.received = 0;
        for (const [k, a] of adv) {
          if (a.asPath.includes(p.asn)) continue; // loop: the own AS is already in the path
          const igp = nextHop(id, a.nh);
          s.received++;
          if (!t.has(k)) t.set(k, []);
          t.get(k)!.push({ ...a, via: s.ip, ibgp: s.ibgp, rrClient: cfg.rrClient, lp: s.ibgp ? a.lp : (p.localPref ?? 100), weight: cfg.weight ?? 0, valid: igp !== null, igp: igp ?? 0 });
        }
        ps.sent = adv.size;
      }
      tables.set(id, t);
    }
    const next = new Map<string, Map<string, BgpPath>>();
    for (const [id, t] of tables) {
      const m = new Map<string, BgpPath>();
      for (const [k, list] of t) {
        let b = list[0];
        for (const x of list) if (x !== b && better(x, b)) b = x;
        if (b.valid) m.set(k, b);
      }
      next.set(id, m);
    }
    const sig = (m: Map<string, Map<string, BgpPath>>) => [...m].map(([id, t]) => id + [...t].map(([k, b]) => `${k}>${b.via}>${b.nh}>${b.asPath.join('-')}>${b.med}>${b.lp}`).sort().join(';')).join('#');
    const same = sig(next) === sig(best);
    best = next;
    if (same) break;
  }
  for (const [id, bd] of res) {
    const routes: Route[] = [];
    for (const [k, list] of tables.get(id)!) {
      const b = best.get(id)!.get(k);
      const rows = list.map((x) => ({ ...x, best: !!b && x.via === b.via }));
      rows.sort((x, y) => Number(y.best) - Number(x.best));
      bd.table.set(k, rows);
      for (const x of rows) if (!x.valid) bd.problems.push(`${topo.devices[id].name}: BGP route ${k.split('/')[0]} from ${x.via} is not used: its next hop ${x.nh} is not reachable - use "neighbor ... next-hop-self" on the iBGP neighbor, or announce that network in the IGP`);
      if (!b || b.local) continue;
      const [prefix, mask] = k.split('/');
      routes.push({ code: mask === '0.0.0.0' ? 'B*' : 'B', prefix, mask, ad: b.ibgp ? 200 : 20, metric: b.med, nh: [{ ip: b.nh }], ...(b.ibgp ? { ibgp: true } : {}) });
    }
    out.set(id, routes);
  }
  return out;
}
