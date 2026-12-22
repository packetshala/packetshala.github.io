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
import type { Device, Iface, Link, RipProcess, Topology } from './types';
import type { DerivedState, Route } from './compute';
import { findIface, isL3Iface } from './devices';
import { ipToInt, networkOf } from './ip';
import { evalAcl } from './acl';
import { key, l2Flood } from './l2';

export interface RipIf {
  iface: string;
  ip: string;
  mask: string;
  passive: boolean;
  send: 1 | 2;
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
}
export interface RipDev {
  version?: 1 | 2;
  autoSummary: boolean;
  ifaces: RipIf[];
  sources: RipSource[]; // neighbours whose updates are accepted
  db: RipDbEntry[];
  problems: string[];
}

export function classfulMask(ip: string): string {
  const a = ipToInt(ip) >>> 24;
  return a < 128 ? '255.0.0.0' : a < 192 ? '255.255.0.0' : '255.255.255.0';
}
export const classfulNet = (ip: string) => networkOf(ip, classfulMask(ip));

export function ripProc(d: Device): RipProcess | undefined {
  return d.ios?.rip;
}

type PeerOf = (dev: string, ifn: string) => { dev: Device; iface: Iface; link: Link } | null;
type Ent = { metric: number; nhs: { ip: string; iface: string }[]; connected?: string; isDefault?: boolean };

export function computeRip(topo: Topology, st: DerivedState & { rip?: Map<string, RipDev> }, peerOf: PeerOf, routerOk: (d: Device) => boolean): Map<string, Route[]> {
  const out = new Map<string, Route[]>();
  const res = new Map<string, RipDev>();
  st.rip = res;
  const devs = Object.values(topo.devices).filter((d) => routerOk(d) && ripProc(d));
  for (const d of devs) {
    const p = ripProc(d)!;
    const rd: RipDev = { version: p.version, autoSummary: p.autoSummary !== false, ifaces: [], sources: [], db: [], problems: [] };
    const send: 1 | 2 = p.version ?? 1;
    const recv: (1 | 2)[] = p.version ? [p.version] : [1, 2];
    for (const i of d.interfaces) {
      if (!i.ip || !i.mask || !st.up.get(key(d.id, i.name))?.proto || !isL3Iface(d, i)) continue;
      if (!p.networks.includes(classfulNet(i.ip))) continue;
      const listed = p.passive.includes(i.name);
      rd.ifaces.push({ iface: i.name, ip: i.ip, mask: i.mask, passive: p.passiveDefault ? !listed : listed, send, recv });
    }
    res.set(d.id, rd);
  }

  // who hears whose updates: (sender, interface) -> (receiver, interface)
  type Edge = { from: string; fromIf: RipIf; to: string; toIf: RipIf };
  const edges: Edge[] = [];
  for (const d of devs) {
    const rd = res.get(d.id)!;
    for (const ri of rd.ifaces) {
      const me = findIface(d, ri.iface)!;
      if (ri.passive || me.kind === 'loopback') continue;
      const cands: { dev: Device; iface: string }[] = [];
      if (me.kind === 'serial') {
        const pr = peerOf(d.id, ri.iface);
        if (pr) cands.push({ dev: pr.dev, iface: pr.iface.name });
      } else {
        const fl = l2Flood(topo, st, d.id, ri.iface, { srcMac: me.mac, kind: 'bcast' });
        for (const e of fl.endpoints) cands.push({ dev: topo.devices[e.device], iface: e.iface });
      }
      for (const c of cands) {
        if (c.dev.id === d.id) continue;
        const prd = res.get(c.dev.id);
        const pri = prd?.ifaces.find((x) => x.iface === c.iface);
        if (!prd || !pri) continue;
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
        edges.push({ from: d.id, fromIf: ri, to: c.dev.id, toIf: pri });
        if (!prd.sources.some((s) => s.ip === ri.ip)) prd.sources.push({ ip: ri.ip, iface: c.iface, dev: d.id });
      }
    }
  }

  // own entries: connected subnets of RIP interfaces (+ default when originated)
  const tables = new Map<string, Map<string, Ent>>();
  const subnetted = new Map<string, Set<string>>(); // major networks a router has its own subnets of
  for (const d of devs) {
    const rd = res.get(d.id)!;
    const t = new Map<string, Ent>();
    for (const ri of rd.ifaces) t.set(`${networkOf(ri.ip, ri.mask)}/${ri.mask}`, { metric: 0, nhs: [], connected: ri.iface });
    if (ripProc(d)!.defaultOriginate) t.set('0.0.0.0/0.0.0.0', { metric: 0, nhs: [], isDefault: true });
    tables.set(d.id, t);
    subnetted.set(d.id, new Set(d.interfaces.filter((i) => i.ip && i.mask && i.mask !== classfulMask(i.ip) && st.up.get(key(d.id, i.name))?.proto).map((i) => classfulNet(i.ip!))));
  }

  // what a sender puts in one update out of one interface: key -> metric
  const advertise = (from: string, fi: RipIf): Map<string, number> => {
    const adv = new Map<string, number>();
    const rd = res.get(from)!;
    const majorOut = classfulNet(fi.ip);
    for (const [k, e] of tables.get(from)!) {
      if (e.nhs.some((n) => n.iface === fi.iface)) continue; // split horizon
      if (e.connected === fi.iface) continue; // the subnet of the link itself is known on the other side
      const [prefix, mask] = k.split('/');
      let ak = k;
      if (!e.isDefault) {
        const major = classfulNet(prefix);
        if (major !== majorOut && (fi.send === 1 || rd.autoSummary)) ak = `${major}/${classfulMask(prefix)}`;
        else if (fi.send === 1 && mask !== fi.mask) continue; // RIPv1 carries no mask
      }
      const m = e.metric;
      if (!adv.has(ak) || m < adv.get(ak)!) adv.set(ak, m);
    }
    return adv;
  };

  for (let it = 0; it < 64; it++) {
    let changed = false;
    for (const e of edges) {
      const adv = advertise(e.from, e.fromIf);
      const t = tables.get(e.to)!;
      for (const [k, m0] of adv) {
        const metric = m0 + 1;
        if (metric > 15) continue;
        const [prefix, mask] = k.split('/');
        const isDefault = k === '0.0.0.0/0.0.0.0';
        // a classful summary of a major network this router has its own subnets of is ignored
        if (!isDefault && mask === classfulMask(prefix) && subnetted.get(e.to)!.has(prefix)) continue;
        const ex = t.get(k);
        if (ex?.connected || (ex?.isDefault && ex.metric === 0)) continue;
        const nh = { ip: e.fromIf.ip, iface: e.toIf.iface };
        if (!ex || metric < ex.metric) {
          t.set(k, { metric, nhs: [nh], isDefault });
          changed = true;
        } else if (metric === ex.metric && !ex.nhs.some((n) => n.ip === nh.ip) && ex.nhs.length < 4) {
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
      rd.db.push({ prefix, mask, metric: e.metric, connected: e.connected, via: e.nhs, isDefault: e.isDefault });
      if (e.connected || !e.nhs.length) continue;
      routes.push({ code: e.isDefault ? 'R*' : 'R', prefix, mask, ad: 120, metric: e.metric, nh: e.nhs.map((n) => ({ ip: n.ip, iface: n.iface })) });
    }
    rd.db.sort((a, b) => ipToInt(a.prefix) - ipToInt(b.prefix) || ipToInt(a.mask) - ipToInt(b.mask));
    out.set(d.id, routes);
  }
  return out;
}
