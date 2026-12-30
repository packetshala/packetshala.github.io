// Derived (operational) network state computed from the configuration model:
// link/interface status, DTP trunk negotiation, EtherChannel bundling,
// per-VLAN spanning tree, OSPF adjacencies + SPF, and routing tables.
// Results are cached per topology revision.
import { syncAsa } from './asa';
import { cloudPorts, computeWan, type WanInfo } from './wan';
import { wirelessLinks } from './wifi';
import { spanPorts } from './sniff';
import { computeStp, portfastOn } from './stp';
import { syncTimeRanges } from './timerange';
import { isConsoleCable } from './cables';
import type { Device, FhrpGroup, Iface, Link, OspfProcess, StaticRoute, SwMode, Topology } from './types';
import { computeRouting } from './routing';
import { syncVtp } from './vtp';
import type { BgpDev } from './bgp';
import type { IkeResult } from './ipsec';
import type { TunnelInfo } from './tunnel';
import { addrsOf, findIface, isHostType, isL3Iface, isSwitchType, passes, switches } from './devices';
import { inPrefix, ipToInt, maskToPrefix, networkOf, parseVlanList } from './ip';
import { carry, farEnds, key, l2Flood, otherEnd } from './l2';
import type { EigrpDev } from './eigrp';
import type { RipDev } from './rip';
import { serialProtoProblem } from './ppp';
import { linkPhy, unpowered, type LinkPhy, type PhyPort } from './phy';
import { stpClock, topologyChange } from './stptime';
import { markStarted } from './elect';
import { netTime } from './time';
import { electFhrp } from './fhrp';

export interface IfStatus {
  admin: boolean;
  line: boolean;
  proto: boolean;
  err?: string;
  why?: string; // reason the link is down (wrong cable type, encapsulation mismatch, PPP authentication ...)
}
export interface PortOper {
  mode: 'access' | 'trunk';
  adminMode: SwMode;
  access: number;
  native: number;
  allowed: Set<number> | null;
  voice?: number; // voice VLAN (switchport voice vlan)
}
export interface ChannelInfo {
  id: number;
  po: string;
  members: string[];
  bundled: string[];
  up: boolean;
  protocol: 'LACP' | 'PAgP' | '-';
  problem?: string;
}
export interface StpPortInfo {
  port: string;
  role: 'Root' | 'Desg' | 'Altn' | 'Back' | 'Mstr';
  state: 'FWD' | 'BLK' | 'LIS' | 'LRN';
  cost: number;
  prio: number;
  num: number;
  edge: boolean;
  inconsistent?: boolean;
  why?: 'PVID_Inc' | 'ROOT_Inc' | 'LOOP_Inc' | 'PVST_Inc'; // reason of the inconsistent state
  bound?: 'PVST' | 'RSTP'; // MST: the switch at the other end is not in the region
}
export interface StpBridge {
  dev: string;
  prio: number;
  mac: string;
  rootCost: number;
  rootPort?: string;
  rootDev: string;
  ports: StpPortInfo[];
  region?: string; // MST0: the regional root
  inner?: number; // MST0: cost inside the region
  hops?: number; // MST: remaining hops
}
export interface StpVlan {
  vlan: number;
  bridges: Map<string, StpBridge>;
}
export interface RouteNH {
  ip?: string;
  iface?: string;
}
export interface Route {
  code: string;
  prefix: string;
  mask: string;
  ad: number;
  metric: number;
  nh: RouteNH[];
  tag?: number; // tag of an external route
  cand?: boolean; // candidate default ("ip default-network")
  hidden?: string; // default route made from this candidate network: used, but not a line of its own
  ibgp?: boolean; // learned from an iBGP neighbour
}
export interface OspfIf {
  iface: string;
  ip: string;
  mask: string;
  area: number;
  cost: number;
  passive: boolean;
  loopback: boolean;
  serial: boolean;
  prio: number;
  hello: number;
  dead: number;
  role: 'DR' | 'BDR' | 'DROTHER' | 'P2P' | 'LOOP' | 'WAIT';
  dr?: string;
  bdr?: string;
  auth?: 0 | 1 | 2; // none, plain text, MD5
}
export interface OspfNbr {
  rid: string;
  prio: number;
  state: string;
  ip: string;
  iface: string;
  dev: string;
  peerIface: string;
  broken?: boolean; // FULL, but the network type does not fit: no routes over this link
  stuck?: boolean; // EXSTART: the MTU of the two ends is different
}
export interface OspfVlink {
  area: number; // transit area
  rid: string; // router ID of the other end
  up: boolean;
  why?: string;
  cost?: number;
  dev?: string;
  nh?: RouteNH[];
}
export interface OspfBorder {
  rid: string;
  cost: number;
  nh: RouteNH[];
  abr: boolean;
  asbr: boolean;
  area: number;
  intra: boolean;
}
export interface OspfExtLsa {
  prefix: string;
  mask: string;
  adv: string;
  metric: number;
  type: 1 | 2;
  tag?: number;
}
export interface OspfDev {
  pid: number;
  rid?: string;
  ifaces: OspfIf[];
  nbrs: OspfNbr[];
  problems: string[];
  adjProblems?: string[];
  abr?: boolean; // area border router
  asbr?: boolean; // originates external routes
  vlinks?: OspfVlink[];
  borders?: OspfBorder[];
}

export interface DerivedState {
  rev: number;
  links: Link[];
  byEnd: Map<string, Link[]>;
  up: Map<string, IfStatus>;
  oper: Map<string, PortOper>;
  l2Ports: Map<string, string[]>;
  span: Set<string>; // dev|port: destination ports of "monitor session"
  bundle: Map<string, string>;
  channels: Map<string, ChannelInfo>;
  vlansActive: Map<string, Set<number>>;
  stp: Map<number, StpVlan>;
  mst: Map<number, StpVlan>; // instances of the switches in the mode MST
  blocked: Set<string>;
  inconsistent: Set<string>;
  routes: Map<string, Route[]>;
  ospf: Map<string, OspfDev>;
  /** summary LSAs per area, external LSAs, NSSA external LSAs per area (only with several areas or external routes) */
  ospfDb?: { sum: Map<number, { prefix: string; mask: string; adv: string; cost: number }[]>; asbr: Map<number, { id: string; adv: string; cost: number }[]>; ext: OspfExtLsa[]; nssa: Map<number, OspfExtLsa[]> };
  bgp?: Map<string, BgpDev>;
  tunnels: Map<string, TunnelInfo>; // key dev|iface
  wan: Map<string, WanInfo>; // Frame Relay and PPP interfaces: dev|iface
  vrfRoutes: Map<string, Route[]>; // dev|VRF
  sla: Map<string, boolean>; // dev|N: results of "ip sla" in a network without time
  ike: Map<string, IkeResult>; // result of the IPsec negotiation per crypto map entry
  segs: Map<string, { device: string; iface: string }[]>; // layer-3 neighbours of an interface (cache)
  eigrp?: Map<string, EigrpDev>;
  rip?: Map<string, RipDev>;
  hsrp: Map<string, HsrpInfo[]>; // key dev|iface (HSRP and VRRP groups)
  phy: Map<string, PhyPort>; // key dev|iface: negotiated speed / duplex and cable problems
  voice: Map<string, number>; // IP phone -> voice VLAN it learned from the switch (CDP / LLDP)
  off: Set<string>; // devices without power
  warnings: string[];
}
export interface HsrpInfo {
  group: number;
  vip: string;
  priority: number;
  state: 'Active' | 'Standby' | 'Listen' | 'Init'; // VRRP master = Active, VRRP backup = Standby / Listen
  proto: 'hsrp' | 'vrrp' | 'glbp';
  v6?: boolean; // HSRP for IPv6
  /** GLBP: the virtual MAC addresses, and the device that forwards for each of them (home = MAC address of the first owner) */
  fwd?: { n: number; mac: string; home: string; dev: string; ip?: string; weight: number; offer: boolean }[];
  members?: { mac: string; ip: string; dev: string }[];
  base: number; // configured priority, before tracking lowers it
  activePrio?: number;
  standbyPrio?: number;
  activeIp?: string;
  standbyIp?: string;
  vmac: string;
  silent?: number; // the active router does not answer any more: at this network time the next one takes over
}

const cache = new WeakMap<Topology, DerivedState>();

export function invalidate(topo: Topology) {
  topo.rev++;
}

export function getState(topo: Topology): DerivedState {
  const c = cache.get(topo);
  if (c && c.rev === topo.rev) return c;
  const st = computeState(topo);
  cache.set(topo, st);
  return st;
}

// ---------------------------------------------------------------------------
export function syncWRouter(d: Device) {
  if (d.type !== 'wrouter' || !d.wrouter || !d.ios) return;
  const w = d.wrouter;
  const lan = d.interfaces.find((i) => i.name === 'LAN')!;
  const wan = d.interfaces.find((i) => i.name === 'Internet')!;
  lan.ip = w.lanIp;
  lan.mask = w.lanMask;
  lan.nat = 'inside';
  lan.shutdown = false;
  if (w.wanMode === 'pppoe') {
    delete wan.dhcpClient;
    delete wan.lease;
  } else if (w.wanMode === 'dhcp') wan.dhcpClient = true;
  else {
    delete wan.dhcpClient;
    delete wan.lease;
    wan.ip = w.wanIp || undefined;
    wan.mask = w.wanMask || undefined;
  }
  const gw = w.wanMode === 'dhcp' ? wan.lease?.gateway : w.wanGateway;
  wan.nat = 'outside';
  wan.shutdown = false;
  const ios = d.ios;
  ios.ipRouting = true;
  ios.staticRoutes = w.wanMode === 'pppoe' ? [{ prefix: '0.0.0.0', mask: '0.0.0.0', iface: 'Internet', ad: 1 }] : gw ? [{ prefix: '0.0.0.0', mask: '0.0.0.0', nextHop: gw, ad: 1 }] : [];
  ios.dhcpPools = w.dhcpEnabled
    ? [{ name: 'LAN', network: networkOf(w.lanIp, w.lanMask), mask: w.lanMask, defaultRouter: w.lanIp, dns: w.dns || wan.lease?.dns || w.lanIp }]
    : [];
  // restrict leases to the configured start address .. start+max
  const startN = ipToInt(w.dhcpStart);
  const netN = ipToInt(networkOf(w.lanIp, w.lanMask));
  ios.dhcpExcluded = [{ start: networkOf(w.lanIp, w.lanMask), end: intToIpSafe(startN - 1, netN) }];
  const lastN = startN + Math.max(1, w.dhcpMax) - 1;
  ios.dhcpExcluded.push({ start: intToIpSafe(lastN + 1, netN), end: intToIpSafe(netN + 2 ** (32 - maskToPrefix(w.lanMask)) - 1, netN) });
  ios.acls = {
    WRT_NAT: {
      name: 'WRT_NAT',
      type: 'standard',
      numbered: false,
      entries: [
        {
          seq: 10,
          action: 'permit',
          proto: 'ip',
          src: networkOf(w.lanIp, w.lanMask),
          srcWild: intToIpLocal(~ipToInt(w.lanMask) >>> 0),
          dst: '0.0.0.0',
          dstWild: '255.255.255.255',
          hits: 0,
        },
      ],
    },
  };
  const statics = (w.forwards ?? []).filter((f) => f.on).flatMap((f) => (f.proto === 'both' ? (['tcp', 'udp'] as const) : [f.proto]).map((proto) => ({ local: f.ip, global: '', proto, lport: f.port, gport: f.ext, iface: 'Internet' })));
  ios.nat = { statics, dynamics: [{ acl: 'WRT_NAT', iface: 'Internet', overload: true }], pools: {} };
  for (const p of d.interfaces) if (p.switchport) p.accessVlan = 1;
}
function intToIpLocal(n: number) {
  n = n >>> 0;
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}
function intToIpSafe(n: number, min: number) {
  return intToIpLocal(Math.max(n, min));
}

// ---------------------------------------------------------------------------
export function ospfCost(i: Iface, proc?: OspfProcess): number {
  if (i.ospfCost) return i.ospfCost;
  if (i.kind === 'loopback') return 1;
  const ref = (proc?.refBw || 100) * 1000;
  return Math.max(1, Math.floor(ref / i.bandwidth));
}

export function deviceRoutes(d: Device): boolean {
  if (d.type === 'router' || d.type === 'firewall' || d.type === 'wrouter') return true;
  if (d.type === 'l3switch') return !!d.ios?.ipRouting;
  return false;
}

// ---------------------------------------------------------------------------
// First hop redundancy: HSRP and VRRP
// ---------------------------------------------------------------------------
/** is the object / interface followed by "track" down? */
export function trackIsDown(d: Device, st: DerivedState, t: { obj?: number; iface?: string }): boolean {
  if (t.obj !== undefined) return objectIsDown(d, st, t.obj, 0);
  const i = t.iface ? findIface(d, t.iface) : undefined;
  return !i || !st.up.get(key(d.id, i.name))?.proto;
}
function objectIsDown(d: Device, st: DerivedState, id: number, depth: number): boolean {
  const o = d.ios?.tracks?.find((x) => x.id === id);
  if (!o || depth > 5) return false;
  const i = o.iface ? findIface(d, o.iface) : undefined;
  const part = (x: { id: number; not?: boolean }) => objectIsDown(d, st, x.id, depth + 1) !== !!x.not;
  switch (o.what) {
    // "ip sla": the last answer of the probe; a probe that has never run is down
    case 'reachability':
    case 'state':
      return (st.sla.has(`${d.id}|${o.sla}`) ? st.sla.get(`${d.id}|${o.sla}`) : d.runtime.sla?.[o.sla!]?.ok) !== true;
    case 'route':
      return !(st.routes.get(d.id) || []).some((r) => r.prefix === o.prefix && r.mask === o.mask && r.code !== 'L');
    case 'and':
      return (o.objs ?? []).some(part);
    case 'or':
      return (o.objs ?? []).every(part);
    default:
      return !i || !st.up.get(key(d.id, i.name))?.proto || (o.what === 'ip routing' && !i.ip);
  }
}

// ---------------------------------------------------------------------------
export function computeState(topo: Topology): DerivedState {
  for (const d of Object.values(topo.devices)) if (d.type === 'wrouter') syncWRouter(d);
    else if (d.type === 'firewall') syncAsa(d);
    else if (d.type === 'cloud' && !d.interfaces.some((i) => i.kind === 'serial')) cloudPorts(topo, d);
  syncTimeRanges(topo);

  const st: DerivedState = {
    rev: topo.rev,
    links: [...topo.links.filter((l) => topo.devices[l.a.device] && topo.devices[l.b.device] && !isConsoleCable(l.cable)), ...wirelessLinks(topo)],
    byEnd: new Map(),
    up: new Map(),
    oper: new Map(),
    l2Ports: new Map(),
    span: new Set(),
    bundle: new Map(),
    channels: new Map(),
    vlansActive: new Map(),
    stp: new Map(),
    mst: new Map(),
    blocked: new Set(),
    inconsistent: new Set(),
    routes: new Map(),
    ospf: new Map(),
    tunnels: new Map(),
    ike: new Map(),
    sla: new Map(),
    wan: new Map(),
    vrfRoutes: new Map(),
    segs: new Map(),
    hsrp: new Map(),
    phy: new Map(),
    voice: new Map(),
    off: unpowered(topo),
    warnings: [],
  };
  for (const l of st.links) {
    for (const e of [l.a, l.b]) {
      const k = key(e.device, e.iface);
      if (!st.byEnd.has(k)) st.byEnd.set(k, []);
      st.byEnd.get(k)!.push(l);
    }
  }
  const peerOf = (dev: string, ifn: string) => {
    const ls = st.byEnd.get(key(dev, ifn));
    if (!ls || !ls.length) return null;
    const e = otherEnd(ls[0], dev, ifn);
    const d = topo.devices[e.device];
    const i = d && findIface(d, e.iface);
    return d && i ? { dev: d, iface: i, link: ls[0] } : null;
  };

  // ---- BPDU guard: a portfast+bpduguard port facing another switch goes err-disabled
  const bpduErr = new Set<string>();
  for (const d of Object.values(topo.devices)) {
    if (!isSwitchType(d.type)) continue;
    for (const i of d.interfaces) {
      if (!i.switchport || i.bpdufilter || !bpduguardOn(d, i)) continue;
      if (farEnds(topo, st, d.id, i.name).some((p) => isSwitchType(p.dev.type) && p.iface.switchport && !p.iface.shutdown && !p.iface.bpdufilter)) bpduErr.add(key(d.id, i.name));
    }
  }
  const errOf = (d: Device, i: Iface) => i.errDisabled || bpduErr.has(key(d.id, i.name));

  // ---- speed / duplex negotiation and cable problems
  const phys = new Map<string, LinkPhy>();
  for (const l of st.links) {
    if (l.cable === 'wireless') continue;
    const r = linkPhy(topo, l);
    if (r) phys.set(l.id, r);
  }

  // ---- physical / loopback / sub-interface status
  for (const d of Object.values(topo.devices)) {
    for (const i of d.interfaces) {
      if (i.kind === 'eth' || i.kind === 'serial' || i.kind === 'wireless' || i.kind === 'modem' || i.kind === 'coax' || i.kind === 'pin') {
        const admin = !i.shutdown;
        const err = errOf(d, i);
        let line = false;
        let proto = true;
        let why: string | undefined;
        if ((d.type === 'ap' && i.name === 'Radio0') || (d.type === 'wrouter' && i.name === 'Wireless')) line = admin;
        else {
          const p = peerOf(d.id, i.name);
          line = admin && !err && !!p && !p.iface.shutdown && !errOf(p.dev, p.iface) && !st.off.has(p.dev.id);
          const ph = p && phys.get(p.link.id);
          if (ph?.down) {
            line = false;
            why = ph.down;
          } else if (ph && line) st.phy.set(key(d.id, i.name), (p.link.a.device === d.id && p.link.a.iface === i.name ? ph.a : ph.b)!);
          // Serial: the DCE end clocks the line. Without "clock rate" it uses the default
          // DEFAULT_CLOCK_RATE (2000000 bps), as Packet Tracer and IOS 12.4 / 15 ISR routers do,
          // so a missing clock rate does not keep the line protocol down.
          // HDLC / PPP must match and PPP authentication must pass.
          if (line && p && i.kind === 'serial' && p.dev.type === 'cloud' && i.encap !== 'frame-relay') {
            proto = false;
            why = `the line to the provider uses Frame Relay: "encapsulation frame-relay" is missing on ${d.name} ${i.name}`;
          } else if (line && p && i.kind === 'serial' && p.iface.kind === 'serial' && p.dev.type !== 'cloud' && d.type !== 'cloud') {
            const sp = serialProtoProblem(topo, d, i, p.dev, p.iface);
            if (sp) {
              proto = false;
              why = sp;
            }
          }
        }
        // an Ethernet port with "no keepalive" does not test the cable: it is up without one
        if (i.kind === 'eth' && i.keepaliveSec === 0 && !i.switchport && admin && !err) line = true;
        if (st.off.has(d.id)) {
          line = false;
          if (d.runtime.startsAt !== undefined && !d.runtime.rom) why = `${d.name} is starting: its ports come up in ${Math.max(1, Math.ceil((d.runtime.startsAt - netTime(topo)) / 1000))} seconds`;
          else if (d.runtime.rom) why = `${d.name} has not started: it waits in ${isSwitchType(d.type) ? 'its boot loader (switch:)' : 'ROMMON'}`;
          else if (!d.hw?.off) why = `${d.name} has no power: it waits for PoE from the switch port`;
        }
        st.up.set(key(d.id, i.name), { admin, line, proto: line && proto, err: err ? 'err-disabled' : undefined, why });
      } else if (i.kind === 'loopback') {
        st.up.set(key(d.id, i.name), { admin: !i.shutdown, line: !i.shutdown, proto: !i.shutdown });
      } else if (i.kind === 'tunnel') st.up.set(key(d.id, i.name), { admin: !i.shutdown, line: !i.shutdown, proto: false }); // see tunnel.ts
    }
    for (const i of d.interfaces) {
      if (i.kind === 'subif') {
        const p = st.up.get(key(d.id, i.parent!));
        const line = !i.shutdown && !!p?.line;
        st.up.set(key(d.id, i.name), { admin: !i.shutdown, line, proto: line && i.encapVlan !== undefined, ...(i.frType ? { line: false, proto: false } : {}) });
      }
    }
  }

  // ---- switchport operational mode (DTP)
  const adminMode = (d: Device, i: Iface): SwMode => (d.type === 'wrouter' ? 'access' : i.swMode || 'dynamic auto');
  const operMode = (d: Device, i: Iface): 'access' | 'trunk' => {
    const m = adminMode(d, i);
    if (m === 'access' || m === 'trunk') return m;
    const p = peerOf(d.id, i.name);
    if (!p || !switches(p.dev) || !p.iface.switchport) return 'access';
    let piface = p.iface;
    const pg = piface.channelGroup;
    if (pg) {
      const po = findIface(p.dev, `Port-channel${pg.id}`);
      if (po) piface = po;
    }
    const pm = adminMode(p.dev, piface);
    if (m === 'dynamic desirable') return (pm === 'trunk' && !piface.nonegotiate) || pm === 'dynamic desirable' || pm === 'dynamic auto' ? 'trunk' : 'access';
    return (pm === 'trunk' && !piface.nonegotiate) || pm === 'dynamic desirable' ? 'trunk' : 'access';
  };
  const mkOper = (d: Device, cfg: Iface, phys: Iface): PortOper => ({
    mode: operModeFor(d, cfg, phys),
    adminMode: adminMode(d, cfg),
    access: cfg.accessVlan ?? 1,
    native: cfg.nativeVlan ?? 1,
    allowed: parseVlanList(cfg.allowedVlans),
    voice: cfg.voiceVlan,
  });
  const operModeFor = (d: Device, cfg: Iface, phys: Iface) => {
    const m = adminMode(d, cfg);
    if (m === 'access' || m === 'trunk') return m;
    return operMode(d, phys);
  };

  // ---- EtherChannel
  for (const d of Object.values(topo.devices)) {
    if (!isSwitchType(d.type) && d.type !== 'router') continue;
    const groups = new Map<number, Iface[]>();
    for (const i of d.interfaces) {
      if (i.channelGroup) {
        if (!groups.has(i.channelGroup.id)) groups.set(i.channelGroup.id, []);
        groups.get(i.channelGroup.id)!.push(i);
      }
    }
    for (const [id, members] of groups) {
      const po = `Port-channel${id}`;
      const info: ChannelInfo = { id, po, members: members.map((m) => m.name), bundled: [], up: false, protocol: '-' };
      const mode = members[0].channelGroup!.mode;
      info.protocol = mode === 'active' || mode === 'passive' ? 'LACP' : mode === 'on' ? '-' : 'PAgP';
      const peerDevs = new Map<string, number>();
      for (const m of members) {
        const p = peerOf(d.id, m.name);
        if (p) peerDevs.set(p.dev.id, (peerDevs.get(p.dev.id) || 0) + 1);
      }
      const mainPeer = [...peerDevs.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      for (const m of members) {
        const s = st.up.get(key(d.id, m.name));
        const p = peerOf(d.id, m.name);
        if (!s?.line || !p) continue;
        if (p.dev.id !== mainPeer) {
          info.problem = `${m.name} connects to a different device than the other members`;
          continue;
        }
        const pm = p.iface.channelGroup?.mode;
        const my = m.channelGroup!.mode;
        const ok =
          (my === 'on' && pm === 'on') ||
          (my === 'active' && (pm === 'active' || pm === 'passive')) ||
          (my === 'passive' && pm === 'active') ||
          (my === 'desirable' && (pm === 'desirable' || pm === 'auto')) ||
          (my === 'auto' && pm === 'desirable');
        if (ok) info.bundled.push(m.name);
        else info.problem = `channel modes not compatible (${my} <-> ${pm ?? 'no channel-group'})`;
      }
      info.up = info.bundled.length > 0;
      st.channels.set(key(d.id, po), info);
      for (const b of info.bundled) st.bundle.set(key(d.id, b), po);
      const poIf = findIface(d, po);
      st.up.set(key(d.id, po), { admin: !(poIf?.shutdown), line: info.up && !poIf?.shutdown, proto: info.up && !poIf?.shutdown });
    }
  }

  // ---- layer-2 ports + operational modes
  for (const d of Object.values(topo.devices)) {
    if (!isSwitchType(d.type)) continue;
    // a SPAN destination port only sends copies: it belongs to no VLAN and runs no spanning tree
    for (const p of spanPorts(d)) st.span.add(key(d.id, p));
    for (const i of d.interfaces) if (i.switchport && i.kind === 'eth' && !st.span.has(key(d.id, i.name))) st.oper.set(key(d.id, i.name), mkOper(d, st.bundle.has(key(d.id, i.name)) ? (findIface(d, st.bundle.get(key(d.id, i.name))!) ?? i) : i, i));
  }
  syncVtp(topo, st, peerOf);
  for (const d of Object.values(topo.devices)) {
    if (!switches(d) && d.type !== 'wrouter') continue;
    const ports: string[] = [];
    for (const i of d.interfaces) {
      if (!i.switchport || st.span.has(key(d.id, i.name))) continue;
      if (i.kind === 'portchannel') {
        const ch = st.channels.get(key(d.id, i.name));
        const first = ch?.bundled[0];
        const phys = first ? findIface(d, first)! : i;
        st.oper.set(key(d.id, i.name), mkOper(d, i, phys));
        ports.push(i.name);
        continue;
      }
      if (st.bundle.has(key(d.id, i.name))) {
        const po = findIface(d, st.bundle.get(key(d.id, i.name))!);
        if (po) st.oper.set(key(d.id, i.name), mkOper(d, po, i));
        continue;
      }
      const op = mkOper(d, i, i);
      // 802.1X: guest VLAN, or the VLAN after a failed login
      const gv = i.dot1x?.control === 'auto' && d.ios?.dot1x ? d.runtime.dot1x?.[i.name] : undefined;
      if (gv?.ok && gv.vlan && op.mode === 'access') op.access = gv.vlan;
      st.oper.set(key(d.id, i.name), op);
      ports.push(i.name);
    }
    st.l2Ports.set(d.id, ports);
    if (d.type === 'wrouter') st.vlansActive.set(d.id, new Set([1]));
    else {
      const s = new Set<number>();
      for (const [v, info] of Object.entries(d.ios?.vlans || {})) if (!info.shutdown) s.add(Number(v));
      st.vlansActive.set(d.id, s);
    }
  }

  // ---- IP phones learn the voice VLAN from the switch with CDP or LLDP
  for (const d of Object.values(topo.devices)) {
    if (d.type !== 'ipphone') continue;
    const p = farEnds(topo, st, d.id, 'Switch').find((x) => isSwitchType(x.dev.type));
    const v = p && st.oper.get(key(p.dev.id, p.iface.name))?.voice;
    if (v && p.dev.ios && ((p.dev.ios.cdpRun && p.iface.cdp !== false) || p.dev.ios.lldpRun)) st.voice.set(d.id, v);
  }

  // ---- hubs cannot stop loops
  const root = new Map<string, string>();
  const top = (x: string): string => (root.has(x) ? top(root.get(x)!) : x);
  for (const l of st.links) {
    if (!passes(topo.devices[l.a.device].type) || !passes(topo.devices[l.b.device].type)) continue;
    const [a, b] = [top(l.a.device), top(l.b.device)];
    if (a === b) st.warnings.push(`Loop between hubs (${topo.devices[l.a.device].name} - ${topo.devices[l.b.device].name}): broadcast frames would circle for ever. Hubs have no spanning tree; remove a cable.`);
    else root.set(a, b);
  }

  // ---- spanning tree (PVST+) per VLAN
  computeStp(topo, st);

  // ---- SVI status
  for (const d of Object.values(topo.devices)) {
    for (const i of d.interfaces) {
      if (i.kind !== 'vlan') continue;
      if (d.type === 'wrouter' || d.type === 'ipphone' || d.type === 'wlc') {
        const line = d.type === 'wrouter' || (d.type === 'wlc' && d.interfaces.some((x) => x.kind === 'eth' && st.up.get(key(d.id, x.name))?.line)) || !!st.up.get(key(d.id, 'Switch'))?.line;
        st.up.set(key(d.id, i.name), { admin: true, line, proto: line });
        continue;
      }
      const v = i.vlanId!;
      let proto = false;
      if (!i.shutdown && st.vlansActive.get(d.id)?.has(v)) {
        for (const p of st.l2Ports.get(d.id) || []) {
          const s = st.up.get(key(d.id, p));
          if (!s?.line) continue;
          if (carry(st, d.id, p, v) === undefined) continue;
          if (st.blocked.has(`${d.id}|${p}|${v}`)) continue; // at least one port must forward
          proto = true;
          break;
        }
      }
      // an SVI is "up" when its VLAN exists; its line protocol needs a forwarding port
      st.up.set(key(d.id, i.name), { admin: !i.shutdown, line: !i.shutdown && !!st.vlansActive.get(d.id)?.has(v), proto });
    }
    // routed port-channels
    for (const i of d.interfaces) {
      if (i.kind === 'portchannel' && !st.up.has(key(d.id, i.name))) st.up.set(key(d.id, i.name), { admin: !i.shutdown, line: false, proto: false });
    }
  }

  // ---- Frame Relay, PPPoE, dial-up
  computeWan(topo, st);

  // ---- powered-off devices: every interface is down
  for (const d of Object.values(topo.devices)) {
    if (!st.off.has(d.id)) continue;
    for (const i of d.interfaces) {
      const k = key(d.id, i.name);
      st.up.set(k, { admin: !i.shutdown, line: false, proto: false, why: st.up.get(k)?.why });
    }
  }

  // ---- HSRP / VRRP (first hop redundancy) election
  electFhrp(topo, st);

  // ---- routing protocols, redistribution and tunnels
  computeRouting(topo, st);
  for (const d of Object.values(topo.devices)) if (deviceRoutes(d)) for (const v of d.ios?.vrfs ?? []) st.vrfRoutes.set(`${d.id}|${v.name}`, buildBaseRoutes(d, st, null, v.name));

  // ---- warnings: duplicate IPs
  const seen = new Map<string, string>();
  for (const d of Object.values(topo.devices)) {
    for (const i of d.interfaces) {
      if (!i.ip || !st.up.get(key(d.id, i.name))?.proto) continue;
      for (const { ip } of addrsOf(i)) {
        if (seen.has(ip) && seen.get(ip) !== d.id) st.warnings.push(`Duplicate IP address ${ip} (${topo.devices[seen.get(ip)!]?.name} and ${d.name})`);
        seen.set(ip, d.id);
      }
    }
  }
  markStarted(topo);
  return st;
}

/** BPDU guard of a port: its own setting, or "spanning-tree portfast bpduguard default" on a PortFast port */
export function bpduguardOn(d: Device, i: Iface): boolean {
  if (i.bpduguard) return true;
  return !i.noBpduguard && !!d.ios?.extraLines.includes('spanning-tree portfast bpduguard default') && portfastOn(d, i, i.swMode === 'trunk');
}

// ---------------------------------------------------------------------------
function connectedRoutes(d: Device, st: DerivedState, vrf?: string): Route[] {
  const out: Route[] = [];
  for (const i of d.interfaces) {
    if (!i.ip || !i.mask || i.vrf !== vrf) continue;
    if (!st.up.get(key(d.id, i.name))?.proto) continue;
    if (!isL3Iface(d, i)) continue;
    // PPP: the address of the other end is a connected route
    const w = st.wan.get(key(d.id, i.name));
    if (w?.kind === 'ppp') for (const p of w.peers) if (p.ip && p.ip !== i.ip) out.push({ code: 'C', prefix: p.ip, mask: '255.255.255.255', ad: 0, metric: 0, nh: [{ iface: i.name }] });
    if (i.unnumbered) continue;
    for (const x of addrsOf(i)) {
      out.push({ code: 'C', prefix: networkOf(x.ip, x.mask), mask: x.mask, ad: 0, metric: 0, nh: [{ iface: i.name }] });
      out.push({ code: 'L', prefix: x.ip, mask: '255.255.255.255', ad: 0, metric: 0, nh: [{ iface: i.name }] });
    }
  }
  return out;
}

export function lpm(routes: Route[], ip: string, exclude?: Route): Route | undefined {
  let best: Route | undefined;
  let bestP = -1;
  for (const r of routes) {
    if (r === exclude) continue;
    if (!inPrefix(ip, r.prefix, r.mask)) continue;
    const p = maskToPrefix(r.mask);
    if (p > bestP || (p === bestP && best && r.ad < best.ad)) {
      best = r;
      bestP = p;
    }
  }
  return best;
}

/** connected and static routes, and the routes of the routing protocols; vrf: the table of a VRF */
export function buildBaseRoutes(d: Device, st: DerivedState, ospf: Route[] | null, vrf?: string): Route[] {
  const ios = d.ios;
  const base = connectedRoutes(d, st, vrf);
  const pool: Route[] = [...base, ...(ospf || [])];
  const statics: Route[] = [];
  // "ip nat outside source static ... add-route": the way to the outside local address
  const natRoutes: StaticRoute[] = (ios?.nat.outStatics ?? []).filter((x) => x.route).map((x) => ({ prefix: x.local, mask: '255.255.255.255', nextHop: x.global, ad: 1 }));
  for (const s of [...(ios?.staticRoutes || []), ...natRoutes]) {
    if (s.vrf !== vrf) continue;
    let ok = false;
    const nh: RouteNH = {};
    // "track N": the route is used only while the tracked object is up
    if (s.track !== undefined && trackIsDown(d, st, { obj: s.track })) continue;
    if (s.iface) {
      ok = s.iface === 'Null0' || !!st.up.get(key(d.id, s.iface))?.proto;
      nh.iface = s.iface;
      if (s.nextHop) nh.ip = s.nextHop;
    } else if (s.nextHop) {
      // recursive resolution (must not resolve through itself or a default)
      const r = lpm(pool, s.nextHop);
      ok = !!r && !(r.prefix === s.prefix && r.mask === s.mask);
      nh.ip = s.nextHop;
    }
    if (!ok && !s.permanent) continue; // "permanent" keeps the route in the table
    const isDefault = s.prefix === '0.0.0.0' && s.mask === '0.0.0.0';
    statics.push({ code: isDefault ? 'S*' : 'S', prefix: networkOf(s.prefix, s.mask), mask: s.mask, ad: s.ad, metric: 0, nh: [nh], ...(s.tag !== undefined ? { tag: s.tag } : {}) });
  }
  // "ip address dhcp": the gateway of the lease becomes a default route with distance 254
  for (const i of d.interfaces) {
    const gw = i.dhcpClient && i.ip ? i.lease?.gateway : undefined;
    if (gw && st.up.get(key(d.id, i.name))?.proto) statics.push({ code: 'S*', prefix: '0.0.0.0', mask: '0.0.0.0', ad: 254, metric: 0, nh: [{ ip: gw }] });
  }
  // select best AD per prefix
  const all = [...base, ...statics, ...(ospf || [])];
  const byPrefix = new Map<string, Route[]>();
  for (const r of all) {
    const k = `${r.prefix}/${r.mask}`;
    if (!byPrefix.has(k)) byPrefix.set(k, []);
    byPrefix.get(k)!.push(r);
  }
  const out: Route[] = [];
  for (const list of byPrefix.values()) {
    const conn = list.filter((r) => r.code === 'C' || r.code === 'L');
    if (conn.length) {
      out.push(...conn);
      continue;
    }
    const minAd = Math.min(...list.map((r) => r.ad));
    const winners = list.filter((r) => r.ad === minAd);
    if (winners.length === 1) out.push(winners[0]);
    else {
      const w = { ...winners[0], nh: winners.flatMap((r) => r.nh) };
      out.push(w);
    }
  }
  // "ip default-network N": the way to this network is also the way to all unknown ones
  if (!out.some((r) => r.mask === '0.0.0.0')) {
    for (const n of ios?.defaultNetworks ?? []) {
      const r = out.find((x) => x.prefix === n && x.code !== 'C' && x.code !== 'L');
      if (!r) continue;
      r.cand = true;
      if (!out.some((x) => x.hidden)) out.push({ ...r, prefix: '0.0.0.0', mask: '0.0.0.0', cand: undefined, hidden: n });
    }
  }
  return out;
}

export function isUp(st: DerivedState, dev: string, ifn: string) {
  return !!st.up.get(key(dev, ifn))?.proto;
}

export function l3Ifaces(d: Device, st: DerivedState): Iface[] {
  return d.interfaces.filter((i) => i.ip && isL3Iface(d, i) && isUp(st, d.id, i.name));
}

export function hostIface(d: Device): Iface | undefined {
  if (!isHostType(d.type)) return undefined;
  return d.interfaces.find((i) => i.ip && !i.shutdown) || d.interfaces[0];
}
