// Which port goes where, and which addresses sit on each cable.
// Every router of a model has the same port names (Gi0/0, Gi0/1 ...), so the
// canvas and the CLI use this to say "R1 Gi0/1 goes to R2 Gi0/1" and to check
// that both ends of a cable are in the same subnet.
import { getState } from './compute';
import { isHostType, isL3Iface, shortIfName } from './devices';
import { ipToInt, maskToPrefix, networkOf } from './ip';
import type { Device, Iface, Link, LinkEnd, Topology } from './types';

export interface EndAddr {
  dev?: Device;
  iface?: Iface;
  ip?: string; // only for a layer-3 port that has an IPv4 address
  mask?: string;
  prefix?: number;
  net?: string; // "10.0.12.0/30"
}

export type LinkProblem = 'same-ip' | 'subnet' | 'mask';

export interface LinkAddr {
  a: EndAddr;
  b: EndAddr;
  network?: string; // both ends in this subnet
  problem?: LinkProblem;
}

function endAddr(topo: Topology, end: LinkEnd): EndAddr {
  const dev = topo.devices[end.device];
  const iface = dev?.interfaces.find((i) => i.name === end.iface);
  if (!dev || !iface?.ip || !iface.mask || !isL3Iface(dev, iface)) return { dev, iface };
  const prefix = maskToPrefix(iface.mask);
  return { dev, iface, ip: iface.ip, mask: iface.mask, prefix, net: `${networkOf(iface.ip, iface.mask)}/${prefix}` };
}

const inside = (ip: string, net: string, mask: string) => ((ipToInt(ip) & ipToInt(mask)) >>> 0) === ((ipToInt(net) & ipToInt(mask)) >>> 0);

/** IPv4 addressing of both ends of a cable and whether they fit together. */
export function linkAddressing(topo: Topology, l: Link): LinkAddr {
  const a = endAddr(topo, l.a);
  const b = endAddr(topo, l.b);
  const out: LinkAddr = { a, b };
  if (!a.ip || !b.ip) return out;
  if (a.ip === b.ip) out.problem = 'same-ip';
  else if (a.prefix === b.prefix) {
    if (a.net === b.net) out.network = a.net;
    else out.problem = 'subnet';
  } else {
    // different masks: they may still reach each other, but it is a mistake (OSPF will not form on it)
    out.problem = inside(b.ip, a.ip, a.mask!) && inside(a.ip, b.ip, b.mask!) ? 'mask' : 'subnet';
  }
  return out;
}

/** One sentence that names both ends, for the warning on the cable. */
export function problemText(x: LinkAddr): string {
  const end = (e: EndAddr) => `${e.dev?.name ?? '?'} ${e.iface ? shortIfName(e.iface.name) : '?'}`;
  if (x.problem === 'same-ip') return `${end(x.a)} and ${end(x.b)} both have ${x.a.ip}. Every port needs its own address.`;
  if (x.problem === 'mask') return `${end(x.a)} uses /${x.a.prefix} but ${end(x.b)} uses /${x.b.prefix}. Both ends of a cable should use the same subnet mask.`;
  if (x.problem === 'subnet') return `${end(x.a)} is in ${x.a.net} but ${end(x.b)} is in ${x.b.net}. Both ends of a cable need addresses from the same subnet.`;
  return '';
}

/** Short label for the warning on the cable. */
export function problemLabel(p: LinkProblem): string {
  return p === 'same-ip' ? 'same IP on both ends' : p === 'mask' ? 'masks differ' : 'different subnets';
}

/** The IP to print at this end of the cable: routers, firewalls, routed switch ports, the Internet cloud. PCs keep theirs under the name. */
export function showsIpOnCable(e: EndAddr): boolean {
  return !!e.ip && !!e.dev && !isHostType(e.dev.type);
}

export interface PortPeer {
  via: string; // the physical port the cable is plugged into (the parent of a sub-interface)
  peer: Device;
  peerPort: string;
  peerIface?: Iface;
  peerAddr?: string; // "10.0.12.2/30"
  peerL2?: string; // "trunk" or "access VLAN 10" when the other end is a switch port
}

/** Where the cable of this port goes; null when nothing is plugged in or the interface is logical. */
export function portPeer(topo: Topology, devId: string, ifName: string): PortPeer | null {
  const d = topo.devices[devId];
  const i = d?.interfaces.find((x) => x.name === ifName);
  if (!d || !i) return null;
  const via = i.kind === 'subif' && i.parent ? i.parent : i.name;
  const st = getState(topo);
  const l = st.links.find((x) => (x.a.device === devId && x.a.iface === via) || (x.b.device === devId && x.b.iface === via));
  if (!l) return null;
  const other = l.a.device === devId && l.a.iface === via ? l.b : l.a;
  const peer = topo.devices[other.device];
  if (!peer) return null;
  const pi = peer.interfaces.find((x) => x.name === other.iface);
  const out: PortPeer = { via, peer, peerPort: other.iface, peerIface: pi };
  if (pi?.ip && pi.mask && isL3Iface(peer, pi)) out.peerAddr = `${pi.ip}/${maskToPrefix(pi.mask)}`;
  else if (pi?.switchport) {
    // what the port really does now (a "dynamic" port may have become a trunk)
    const op = st.oper.get(`${peer.id}|${pi.name}`);
    const trunk = op ? op.mode === 'trunk' : pi.swMode === 'trunk';
    out.peerL2 = trunk ? 'trunk' : `access VLAN ${op?.access ?? pi.accessVlan ?? 1}`;
  }
  return out;
}

/**
 * The host part of an address as Cisco diagrams write it next to a port, to be
 * read with the subnet on the cable: 10.0.12.1/30 -> ".1", 172.16.0.1/16 -> ".0.1".
 */
export function hostPart(ip: string, prefix: number): string {
  const k = Math.min(3, Math.floor(prefix / 8));
  return k <= 0 ? ip : `.${ip.split('.').slice(k).join('.')}`;
}

/** "10.0.12.1/30" for a port with an address, '' otherwise. */
export function addrOf(i: Iface | undefined): string {
  return i?.ip && i.mask ? `${i.ip}/${maskToPrefix(i.mask)}` : '';
}

export interface GuideItem {
  port: string; // short name, "Gi0/1"
  kind: 'cable' | 'none' | 'logical';
  via?: string; // sub-interface: the physical port it rides on
  peer?: string; // "R2 Gi0/1"
  peerAddr?: string;
  peerL2?: string;
  addr?: string; // this port's own address
  desc?: string; // "description" of the port
  logical?: string; // what a logical interface is
}

function guideItem(topo: Topology, d: Device, i: Iface): GuideItem {
  const base = { port: shortIfName(i.name), addr: addrOf(i) || undefined, desc: i.description || undefined };
  if (i.kind === 'loopback') return { ...base, kind: 'logical', logical: 'loopback interface (no cable)' };
  if (i.kind === 'vlan') return { ...base, kind: 'logical', logical: `VLAN ${i.vlanId ?? '?'} interface (SVI, no cable)` };
  if (i.kind === 'portchannel') return { ...base, kind: 'logical', logical: 'EtherChannel (its member ports have the cables)' };
  if (i.kind === 'tunnel') return { ...base, kind: 'logical', logical: `tunnel (no cable)${i.tunDest ? `, to ${i.tunDest}` : ''}` };
  const p = portPeer(topo, d.id, i.name);
  if (!p) return { ...base, kind: 'none', via: i.kind === 'subif' && i.parent ? shortIfName(i.parent) : undefined };
  return {
    ...base,
    kind: 'cable',
    via: i.kind === 'subif' ? shortIfName(p.via) : undefined,
    peer: `${p.peer.name} ${shortIfName(p.peerPort)}`,
    peerAddr: p.peerAddr,
    peerL2: p.peerL2,
  };
}

/**
 * What the CLI port guide shows: the interface(s) being configured right now
 * (interface mode), and every port that has a cable.
 */
export function cliGuide(topo: Topology, devId: string, mode: string, ifaces: string[]): { current: GuideItem[]; cabled: GuideItem[] } {
  const d = topo.devices[devId];
  if (!d) return { current: [], cabled: [] };
  const inIf = mode === 'if' || mode === 'subif' || mode === 'ifrange';
  const current = inIf ? ifaces.map((n) => d.interfaces.find((i) => i.name === n)).filter((i): i is Iface => !!i).map((i) => guideItem(topo, d, i)) : [];
  const cabled = d.interfaces
    .filter((i) => i.kind === 'eth' || i.kind === 'serial')
    .map((i) => guideItem(topo, d, i))
    .filter((g) => g.kind === 'cable');
  return { current, cabled };
}
