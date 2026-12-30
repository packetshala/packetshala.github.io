// RIP (version 1 and 2), converged state.
// - "network" statements are classful: every interface in that major network runs RIP
//   and its connected subnet is advertised.
// - Updates go out of non-passive RIP interfaces (passive interfaces still receive).
// - Version control as IOS: no "version" = send v1, receive v1 and v2; "version 1|2" =
//   send and receive only that version.
// - The receiver ignores updates whose source is not in the subnet of its interface.
// - Metric = hop count, 16 = unreachable; up to 4 equal-cost paths; split horizon.
// - Summarisation: RIPv1 always, RIPv2 with auto-summary (the IOS default) advertise the
//   classful network when the update crosses a major network boundary. RIPv1 inside the
//   same major network only sends subnets with the same mask as the outgoing interface.
// - A router ignores a classful summary of a major network it has its own subnets in.
import type { Device, RipProcess, Topology } from './types';
import type { DerivedState, Route } from './compute';
import type { ExtRoute } from './redist';
import { findIface, isL3Iface } from './devices';
import { ipToInt, networkOf } from './ip';
import { evalAcl } from './acl';
import { key, l3Peers } from './l2';
import { authProblem } from './keys';
import { distAllows } from './redist';

export interface RipIf {
  iface: string;
  ip: string;
  mask: string;
  passive: boolean;
  send: 1 | 2; // version of the updates
  sends?: (1 | 2)[]; // "ip rip send version 1 2"
  recv: (1 | 2)[];
}
export interface RipSource {
  ip: string; // neighbour address the updates come from
  iface: string; // local interface
  dev: string;
}
export interface RipDbEntry {
  prefix: string;
  mask: string;
  metric: number; // 0 = directly connected
  connected?: string; // interface name when directly connected
  via: { ip: string; iface: string }[];
  isDefault?: boolean;
  redist?: string; // redistributed from this source
}
export interface RipEdge {
  from: string;
  fromIf: RipIf;
  to: string;
  toIf: RipIf;
}
export interface RipDev {
  version?: 1 | 2;
  autoSummary: boolean;
  ifaces: RipIf[];
  sources: RipSource[]; // neighbours whose updates are accepted
  db: RipDbEntry[];
  problems: string[];
  adjProblems?: string[];
  edges: RipEdge[]; // updates this router sends: interface -> neighbour
  updates?: () => RipUpdate[]; // what it sends every 30 seconds
}
export interface RipUpdate {
  iface: string;
  version: 1 | 2;
  to: string[]; // interfaces that take it (dev|iface)
  list: { prefix: string; mask: string; metric: number; tag?: number }[];
}

export function classfulMask(ip: string): string {
  const a = ipToInt(ip) >>> 24;
  return a < 128 ? '255.0.0.0' : a < 192 ? '255.255.0.0' : '255.255.255.0';
}
export const classfulNet = (ip: string) => networkOf(ip, classfulMask(ip));

export function ripProc(d: Device): RipProcess | undefined {
  return d.ios?.rip;
}

type Ent = { metric: number; nhs: { ip: string; iface: string }[]; connected?: string; isDefault?: boolean; own?: boolean; redist?: string; tag?: number };

/** RIP interfaces, and who hears whose updates */
export function ripAdjacency(topo: Topology, st: DerivedState, routerOk: (d: Device) => boolean) {
  const res = new Map<string, RipDev>();
  st.rip = res;
  const devs = Object.values(topo.devices).filter((d) => routerOk(d) && ripProc(d));
  for (const d of devs) {
    const p = ripProc(d)!;
    const rd: RipDev = { version: p.version, autoSummary: p.autoSummary !== false, ifaces: [], sources: [], db: [], problems: [], edges: [] };
    const send: 1 | 2 = p.version ?? 1;
    const recv: (1 | 2)[] = p.version ? [p.version] : [1, 2];
    for (const i of d.interfaces) {
      if (!i.ip || !i.mask || i.vrf || !st.up.get(key(d.id, i.name))?.proto || !isL3Iface(d, i)) continue;
      if (!p.networks.includes(classfulNet(i.ip))) continue;
      const listed = p.passive.includes(i.name);
      const own = i.ripSend;
      rd.ifaces.push({ iface: i.name, ip: i.ip, mask: i.mask, passive: p.passiveDefault ? !listed : listed, send: own ? own[own.length - 1] : send, sends: own, recv: i.ripRecv ?? recv });
    }
    res.set(d.id, rd);
  }

  for (const d of devs) {
    const rd = res.get(d.id)!;
    for (const ri0 of rd.ifaces) {
      const me = findIface(d, ri0.iface)!;
      if (ri0.passive || me.kind === 'loopback') continue;
      for (const c of l3Peers(topo, st, d.id, me).map((e) => ({ dev: topo.devices[e.device], iface: e.iface }))) {
        if (c.dev.id === d.id) continue;
        const prd = res.get(c.dev.id);
        const pri = prd?.ifaces.find((x) => x.iface === c.iface);
        if (!prd || !pri) continue;
        // two versions are sent: the neighbour takes the better one it accepts
        const ver = [...(ri0.sends ?? [ri0.send])].sort((a, b) => b - a).find((v) => pri.recv.includes(v)) ?? ri0.send;
        const ri = { ...ri0, send: ver };
        const tag = `${d.name} ${ri.iface} -> ${c.dev.name} ${c.iface}`;
        if (!pri.recv.includes(ri.send)) {
          prd.problems.push(`${tag}: ignored RIPv${ri.send} update from ${ri.ip} (${c.dev.name} receives only version ${pri.recv.join(' and ')}) - use the same "version" on both routers`);
          continue;
        }
        if (networkOf(ri.ip, pri.mask) !== networkOf(pri.ip, pri.mask)) {
          prd.problems.push(`${tag}: RIP: ignored update from ${ri.ip}, not on the subnet of ${c.iface} (${pri.ip} ${pri.mask})`);
          continue;
        }
        const pkt = { src: ri.ip, dst: ri.send === 2 ? '224.0.0.9' : '255.255.255.255', proto: 'udp' as const, sport: 520, dport: 520, ttl: 1 };
        const pIf = findIface(c.dev, c.iface);
        if (!evalAcl(c.dev.ios!.acls, pIf?.aclIn, pkt, false).permit) {
          prd.problems.push(`${tag}: RIP updates from ${ri.ip} blocked by inbound ACL ${pIf?.aclIn}`);
          continue;
        }
        const auth = ri.send === 2 ? authProblem(d, me.ripAuth, c.dev, pIf?.ripAuth, false) : undefined;
        if (auth) {
          prd.problems.push(`${tag}: RIP: ignored v2 packet from ${ri.ip} (invalid authentication): ${auth}`);
          continue;
        }
        rd.edges.push({ from: d.id, fromIf: ri, to: c.dev.id, toIf: pri });
        if (!prd.sources.some((s) => s.ip === ri.ip)) prd.sources.push({ ip: ri.ip, iface: c.iface, dev: d.id });
      }
    }
  }

  for (const rd of res.values()) rd.adjProblems = [...rd.problems];
}

/** converged RIP tables. ext: redistributed routes per device; usable: see eigrpRoutes */
export function ripRoutes(topo: Topology, st: DerivedState, ext: Map<string, ExtRoute[]>, usable?: (dev: string, k: string, ad: number, code: string) => boolean): Map<string, Route[]> {
  const out = new Map<string, Route[]>();
  const res = st.rip!;
  const devs = [...res.keys()].map((id) => topo.devices[id]);
  const edges = [...res.values()].flatMap((r) => r.edges);
  // own entries: connected subnets of RIP interfaces (+ default when originated, + redistributed routes)
  const tables = new Map<string, Map<string, Ent>>();
  const subnetted = new Map<string, Set<string>>(); // major networks a router has its own subnets of
  for (const d of devs) {
    const rd = res.get(d.id)!;
    rd.problems = [...(rd.adjProblems || [])];
    rd.db = [];
    const t = new Map<string, Ent>();
    for (const ri of rd.ifaces) {
      t.set(`${networkOf(ri.ip, ri.mask)}/${ri.mask}`, { metric: 0, nhs: [], connected: ri.iface, own: true });
      for (const x of findIface(d, ri.iface)?.secondary ?? []) if (ripProc(d)!.networks.includes(classfulNet(x.ip))) t.set(`${networkOf(x.ip, x.mask)}/${x.mask}`, { metric: 0, nhs: [], connected: ri.iface, own: true });
    }
    // the seed metric is what the neighbour sees
    for (const x of ext.get(d.id) || []) {
      const k = `${x.prefix}/${x.mask}`;
      if (!t.has(k)) t.set(k, { metric: x.metric - 1, nhs: [], own: true, redist: x.from, isDefault: x.mask === '0.0.0.0' || undefined, tag: x.tag });
    }
    if (ripProc(d)!.defaultOriginate) t.set('0.0.0.0/0.0.0.0', { metric: 0, nhs: [], isDefault: true, own: true });
    tables.set(d.id, t);
    subnetted.set(d.id, new Set(d.interfaces.filter((i) => i.ip && i.mask && i.mask !== classfulMask(i.ip) && st.up.get(key(d.id, i.name))?.proto).map((i) => classfulNet(i.ip!))));
  }

  // what a sender puts in one update out of one interface: key -> metric
  const advertise = (from: string, fi: RipIf): Map<string, { m: number; tag?: number }> => {
    const adv = new Map<string, { m: number; tag?: number }>();
    const ad = ripProc(topo.devices[from])!.distance ?? 120;
    const rd = res.get(from)!;
    const majorOut = classfulNet(fi.ip);
    // off with "no ip split-horizon", and on the main interface of a Frame Relay line
    const face = findIface(topo.devices[from], fi.iface);
    const split = !(face?.noSplitHorizon || (face?.kind === 'serial' && face.encap === 'frame-relay'));
    for (const [k, e] of tables.get(from)!) {
      if (split && e.nhs.some((n) => n.iface === fi.iface)) continue; // split horizon
      if (split && e.connected === fi.iface) continue; // the subnet of the link itself is known on the other side
      if (!e.own && usable && !usable(from, k, ad, 'R')) continue;
      const [prefix, mask] = k.split('/');
      let ak = k;
      if (!e.isDefault) {
        const major = classfulNet(prefix);
        if (major !== majorOut && (fi.send === 1 || rd.autoSummary)) ak = `${major}/${classfulMask(prefix)}`;
        else if (fi.send === 1 && mask !== fi.mask) continue; // RIPv1 carries no mask
      }
      const dl = ripProc(topo.devices[from])!.dist;
      if (dl?.length && !distAllows(topo.devices[from], dl, 'out', fi.iface, ak.split('/')[0], ak.split('/')[1])) continue;
      const m = e.metric;
      if (!adv.has(ak) || m < adv.get(ak)!.m) adv.set(ak, { m, tag: e.tag });
    }
    return adv;
  };

  for (let it = 0; it < 64; it++) {
    let changed = false;
    for (const e of edges) {
      const adv = advertise(e.from, e.fromIf);
      const t = tables.get(e.to)!;
      for (const [k, { m: m0, tag }] of adv) {
        const metric = m0 + 1;
        if (metric > 15) continue;
        const [prefix, mask] = k.split('/');
        const isDefault = k === '0.0.0.0/0.0.0.0';
        // a classful summary of a major network this router has its own subnets of is ignored
        if (!isDefault && mask === classfulMask(prefix) && subnetted.get(e.to)!.has(prefix)) continue;
        const ex = t.get(k);
        if (ex?.own) continue;
        const dl = ripProc(topo.devices[e.to])!.dist;
        if (dl?.length && !distAllows(topo.devices[e.to], dl, 'in', e.toIf.iface, prefix, mask)) continue;
        const nh = { ip: e.fromIf.ip, iface: e.toIf.iface };
        if (!ex || metric < ex.metric) {
          t.set(k, { metric, nhs: [nh], isDefault, tag });
          changed = true;
        } else if (metric === ex.metric && !ex.nhs.some((n) => n.ip === nh.ip) && ex.nhs.length < (ripProc(topo.devices[e.to])!.maxPaths ?? 4)) {
          ex.nhs.push(nh);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  for (const d of devs) {
    const rd = res.get(d.id)!;
    const routes: Route[] = [];
    for (const [k, e] of tables.get(d.id)!) {
      const [prefix, mask] = k.split('/');
      rd.db.push({ prefix, mask, metric: e.redist ? e.metric + 1 : e.metric, connected: e.connected, via: e.nhs, isDefault: e.isDefault, redist: e.redist });
      if (e.connected || !e.nhs.length) continue;
      routes.push({ code: e.isDefault ? 'R*' : 'R', prefix, mask, ad: ripProc(d)!.distance ?? 120, metric: e.metric, ...(e.tag !== undefined ? { tag: e.tag } : {}), nh: e.nhs.map((n) => ({ ip: n.ip, iface: n.iface })) });
    }
    rd.updates = () =>
      rd.ifaces
        .filter((fi) => !fi.passive && findIface(d, fi.iface)?.kind !== 'loopback')
        .flatMap((fi) =>
          (fi.sends ?? [fi.send]).map((v) => ({
            iface: fi.iface,
            version: v,
            to: edges.filter((e) => e.from === d.id && e.fromIf.iface === fi.iface && e.fromIf.send === v).map((e) => key(e.to, e.toIf.iface)),
            list: [...advertise(d.id, { ...fi, send: v })].map(([k, x]) => ({ prefix: k.split('/')[0], mask: k.split('/')[1], metric: x.m + 1, ...(x.tag !== undefined ? { tag: x.tag } : {}) })),
          })),
        );
    rd.db.sort((a, b) => ipToInt(a.prefix) - ipToInt(b.prefix) || ipToInt(a.mask) - ipToInt(b.mask));
    out.set(d.id, routes);
  }
  return out;
}
