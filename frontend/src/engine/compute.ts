// Derived (operational) network state computed from the configuration model:
// link/interface status, DTP trunk negotiation, EtherChannel bundling,
// per-VLAN spanning tree, OSPF adjacencies + SPF, and routing tables.
// Results are cached per topology revision.
import { isConsoleCable } from './cables';
import type { Device, FhrpGroup, Iface, Link, OspfProcess, SwMode, Topology } from './types';
import { computeRouting } from './routing';
import { syncVtp } from './vtp';
import type { BgpDev } from './bgp';
import type { IkeResult } from './ipsec';
import type { TunnelInfo } from './tunnel';
import { addrsOf, findIface, isHostType, isL3Iface, isSwitchType } from './devices';
import { inPrefix, ipToInt, maskToPrefix, networkOf, parseVlanList } from './ip';
import { carry, farEnds, key, l2Flood, otherEnd } from './l2';
import type { EigrpDev } from './eigrp';
import type { RipDev } from './rip';
import { serialProtoProblem } from './ppp';
import { linkPhy, unpowered, type LinkPhy, type PhyPort } from './phy';
import { stpClock, topologyChange } from './stptime';
import { canWait, markStarted } from './elect';
import { netTime } from './time';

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
  role: 'Root' | 'Desg' | 'Altn' | 'Back';
  state: 'FWD' | 'BLK' | 'LIS' | 'LRN';
  cost: number;
  prio: number;
  num: number;
  edge: boolean;
  inconsistent?: boolean;
  why?: 'PVID_Inc' | 'ROOT_Inc' | 'LOOP_Inc'; // reason of the inconsistent state
}
export interface StpBridge {
  dev: string;
  prio: number;
  mac: string;
  rootCost: number;
  rootPort?: string;
  rootDev: string;
  ports: StpPortInfo[];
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
  bundle: Map<string, string>;
  channels: Map<string, ChannelInfo>;
  vlansActive: Map<string, Set<number>>;
  stp: Map<number, StpVlan>;
  blocked: Set<string>;
  inconsistent: Set<string>;
  routes: Map<string, Route[]>;
  ospf: Map<string, OspfDev>;
  /** summary LSAs per area, external LSAs, NSSA external LSAs per area (only with several areas or external routes) */
  ospfDb?: { sum: Map<number, { prefix: string; mask: string; adv: string; cost: number }[]>; asbr: Map<number, { id: string; adv: string; cost: number }[]>; ext: OspfExtLsa[]; nssa: Map<number, OspfExtLsa[]> };
  bgp?: Map<string, BgpDev>;
  tunnels: Map<string, TunnelInfo>; // key dev|iface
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
  proto: 'hsrp' | 'vrrp';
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
  wan.ip = w.wanIp || undefined;
  wan.mask = w.wanMask || undefined;
  wan.nat = 'outside';
  wan.shutdown = false;
  const ios = d.ios;
  ios.ipRouting = true;
  ios.staticRoutes = w.wanGateway ? [{ prefix: '0.0.0.0', mask: '0.0.0.0', nextHop: w.wanGateway, ad: 1 }] : [];
  ios.dhcpPools = w.dhcpEnabled
    ? [{ name: 'LAN', network: networkOf(w.lanIp, w.lanMask), mask: w.lanMask, defaultRouter: w.lanIp, dns: w.dns || w.lanIp }]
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
  ios.nat = { statics: [], dynamics: [{ acl: 'WRT_NAT', iface: 'Internet', overload: true }], pools: {} };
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
function wirelessLinks(topo: Topology): Link[] {
  const out: Link[] = [];
  const devs = Object.values(topo.devices).sort((a, b) => (a.id < b.id ? -1 : 1));
  const aps = devs.filter((d) => d.type === 'ap' || d.type === 'wrouter');
  for (const c of devs) {
    if (!c.wifi?.ssid) continue;
    const nic = c.interfaces.find((i) => i.kind === 'wireless');
    if (!nic || nic.shutdown) continue;
    for (const ap of aps) {
      const s = ap.ssids?.find((x) => x.ssid === c.wifi!.ssid);
      if (!s) continue;
      if (s.security !== 'open' && (s.password || '') !== (c.wifi.password || '')) continue;
      const radio = ap.type === 'ap' ? 'Radio0' : 'Wireless';
      out.push({ id: `wl-${c.id}-${ap.id}`, a: { device: c.id, iface: nic.name }, b: { device: ap.id, iface: radio }, cable: 'wireless', derived: true });
      break;
    }
  }
  return out;
}

function portCost(bwKbps: number): number {
  if (bwKbps >= 10000000) return 2;
  if (bwKbps >= 1000000) return 4;
  if (bwKbps >= 100000) return 19;
  return 100;
}

export function ospfCost(i: Iface, proc?: OspfProcess): number {
  if (i.ospfCost) return i.ospfCost;
  if (i.kind === 'loopback') return 1;
  const ref = (proc?.refBw || 100) * 1000;
  return Math.max(1, Math.floor(ref / i.bandwidth));
}

function cmpBid(a: { prio: number; mac: string }, b: { prio: number; mac: string }) {
  if (a.prio !== b.prio) return a.prio - b.prio;
  return a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0;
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
  let ifn = t.iface;
  let what: 'line-protocol' | 'ip routing' = 'line-protocol';
  if (t.obj !== undefined) {
    const o = d.ios?.tracks?.find((x) => x.id === t.obj);
    if (!o) return false;
    ifn = o.iface;
    what = o.what;
  }
  const i = ifn ? findIface(d, ifn) : undefined;
  if (!i) return true;
  return !st.up.get(key(d.id, i.name))?.proto || (what === 'ip routing' && !i.ip);
}

/** priority after object tracking */
export function fhrpPriority(d: Device, st: DerivedState, g: FhrpGroup): number {
  let p = g.priority;
  for (const t of g.track || []) if (trackIsDown(d, st, t)) p -= t.dec;
  return Math.max(0, p);
}

export function fhrpMac(proto: 'hsrp' | 'vrrp', group: number, version: 1 | 2): string {
  if (proto === 'vrrp') return `0000.5e00.01${group.toString(16).padStart(2, '0')}`;
  return version === 2 ? `0000.0c9f.f${group.toString(16).padStart(3, '0')}` : `0000.0c07.ac${group.toString(16).padStart(2, '0')}`;
}

type FhrpMem = NonNullable<Device['runtime']['fhrp']>;
/** the router with this address says goodbye (interface shut down, group or address removed), it is not just silent */
function saysGoodbye(topo: Topology, ip: string, proto: 'hsrp' | 'vrrp', group: number): boolean {
  for (const d of Object.values(topo.devices))
    for (const i of d.interfaces) if (i.ip === ip) return !!i.shutdown || !(proto === 'hsrp' ? i.standby : i.vrrp)?.some((g) => g.group === group && g.ip);
  return true;
}

function electFhrp(topo: Topology, st: DerivedState) {
  const memory = new Map<string, FhrpMem>();
  const now = netTime(topo);
  for (const d of Object.values(topo.devices)) {
    for (const i of d.interfaces) {
      if (!(i.standby?.length || i.vrrp?.length) || !i.ip || !st.up.get(key(d.id, i.name))?.proto) continue;
      const fl = l2Flood(topo, st, d.id, i.name, { srcMac: i.mac, kind: 'bcast' });
      const list: HsrpInfo[] = [];
      for (const proto of ['hsrp', 'vrrp'] as const) {
        for (const g of (proto === 'hsrp' ? i.standby : i.vrrp) || []) {
          if (!g.ip) continue;
          // a VRRP router that owns the virtual address always has priority 255
          const own = (ip: string, x: FhrpGroup) => proto === 'vrrp' && ip === x.ip;
          const remembers = (x: Device, ifn: string) => x.runtime.fhrp?.[`${ifn}|${proto}|${g.group}`];
          const me = { dev: d.id, ip: i.ip, base: own(i.ip, g) ? 255 : g.priority, prio: own(i.ip, g) ? 255 : fhrpPriority(d, st, g), pre: g.preempt, mem: remembers(d, i.name) };
          const members = [me];
          for (const e of fl.endpoints) {
            const pd = topo.devices[e.device];
            const pi = findIface(pd, e.iface);
            const pg = (proto === 'hsrp' ? pi?.standby : pi?.vrrp)?.find((x) => x.group === g.group && x.ip === g.ip);
            if (!pi?.ip || !pg || (pg.auth ?? '') !== (g.auth ?? '') || (proto === 'hsrp' && (pi.standbyVersion ?? 1) !== (i.standbyVersion ?? 1))) continue;
            members.push({ dev: pd.id, ip: pi.ip, base: own(pi.ip, pg) ? 255 : pg.priority, prio: own(pi.ip, pg) ? 255 : fhrpPriority(pd, st, pg), pre: pg.preempt, mem: remembers(pd, pi.name) });
          }
          const by = (f: 'prio' | 'base') => [...members].sort((a, b) => b[f] - a[f] || ipToInt(b.ip) - ipToInt(a.ip));
          // The router with the best configured priority became active first. When tracking lowers
          // its priority, another router takes over only if that router may preempt.
          const best = by('prio')[0];
          const first = by('base')[0];
          let active: typeof me | undefined = best !== first && !best.pre ? first : best;
          // The active router stays active until it fails or a better one with "preempt" comes.
          const cur = by('prio').find((m) => m.mem?.s === 'Active');
          let silent: { ip: string; until: number } | undefined;
          if (cur) active = best !== cur && best.pre ? best : cur;
          else {
            const lost = members.find((m) => m.mem?.act)?.mem;
            if (lost) {
              // the others wait for the hold time before the standby router takes over
              const until = lost.until ?? now + (proto === 'hsrp' ? (g.timers?.[1] ?? 10) : 3 * (g.timers?.[0] ?? 1) + (256 - me.prio) / 256) * 1000;
              const next = members.find((m) => m.mem?.s === 'Standby') ?? best;
              if (canWait(topo) && now < until && !saysGoodbye(topo, lost.act!, proto, g.group)) {
                silent = { ip: lost.act!, until };
                active = undefined;
              } else active = best !== next && best.pre ? best : next;
            }
          }
          const rest = by('prio').filter((m) => m !== active);
          const standby = silent ? members.find((m) => m.mem?.s === 'Standby') : rest[0];
          const state = me === active ? 'Active' : me === standby ? 'Standby' : 'Listen';
          list.push({
            group: g.group,
            vip: g.ip,
            priority: me.prio,
            state,
            activeIp: active?.ip ?? silent?.ip,
            standbyIp: standby?.ip,
            vmac: fhrpMac(proto, g.group, i.standbyVersion ?? 1),
            proto,
            base: me.base,
            activePrio: active?.prio,
            standbyPrio: standby?.prio,
            ...(silent ? { silent: silent.until } : {}),
          });
          if (!memory.has(d.id)) memory.set(d.id, {});
          memory.get(d.id)![`${i.name}|${proto}|${g.group}`] = { s: state, act: active?.ip ?? silent?.ip, ...(silent ? { until: silent.until } : {}) };
        }
      }
      st.hsrp.set(key(d.id, i.name), list);
    }
  }
  if (!topo.live) return;
  for (const d of Object.values(topo.devices)) {
    const m = memory.get(d.id);
    if (m) d.runtime.fhrp = m;
    else delete d.runtime.fhrp;
  }
}

// ---------------------------------------------------------------------------
export function computeState(topo: Topology): DerivedState {
  for (const d of Object.values(topo.devices)) if (d.type === 'wrouter') syncWRouter(d);

  const st: DerivedState = {
    rev: topo.rev,
    links: [...topo.links.filter((l) => topo.devices[l.a.device] && topo.devices[l.b.device] && !isConsoleCable(l.cable)), ...wirelessLinks(topo)],
    byEnd: new Map(),
    up: new Map(),
    oper: new Map(),
    l2Ports: new Map(),
    bundle: new Map(),
    channels: new Map(),
    vlansActive: new Map(),
    stp: new Map(),
    blocked: new Set(),
    inconsistent: new Set(),
    routes: new Map(),
    ospf: new Map(),
    tunnels: new Map(),
    ike: new Map(),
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
      if (i.kind === 'eth' || i.kind === 'serial' || i.kind === 'wireless') {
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
          if (line && p && i.kind === 'serial' && p.iface.kind === 'serial') {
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
        st.up.set(key(d.id, i.name), { admin: !i.shutdown, line, proto: line && i.encapVlan !== undefined });
      }
    }
  }

  // ---- switchport operational mode (DTP)
  const adminMode = (d: Device, i: Iface): SwMode => (d.type === 'wrouter' ? 'access' : i.swMode || 'dynamic auto');
  const operMode = (d: Device, i: Iface): 'access' | 'trunk' => {
    const m = adminMode(d, i);
    if (m === 'access' || m === 'trunk') return m;
    const p = peerOf(d.id, i.name);
    if (!p || !isSwitchType(p.dev.type) || !p.iface.switchport) return 'access';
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
    for (const i of d.interfaces) if (i.switchport && i.kind === 'eth') st.oper.set(key(d.id, i.name), mkOper(d, st.bundle.has(key(d.id, i.name)) ? (findIface(d, st.bundle.get(key(d.id, i.name))!) ?? i) : i, i));
  }
  syncVtp(topo, st, peerOf);
  for (const d of Object.values(topo.devices)) {
    if (!isSwitchType(d.type) && d.type !== 'wrouter') continue;
    const ports: string[] = [];
    for (const i of d.interfaces) {
      if (!i.switchport) continue;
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
      st.oper.set(key(d.id, i.name), mkOper(d, i, i));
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
    if (topo.devices[l.a.device].type !== 'hub' || topo.devices[l.b.device].type !== 'hub') continue;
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
      if (d.type === 'wrouter' || d.type === 'ipphone') {
        const line = d.type === 'wrouter' || !!st.up.get(key(d.id, 'Switch'))?.line;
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

/** PortFast works on this port: set on the port, or by "spanning-tree portfast default" on an access port */
export function portfastOn(d: Device, i: Iface | undefined, trunk: boolean): boolean {
  if (!i) return false;
  if (trunk) return !!i.portfastTrunk;
  return !!i.portfast || !!i.portfastTrunk || (!i.noPortfast && !!d.ios?.extraLines.includes('spanning-tree portfast default'));
}
/** BPDU guard of a port: its own setting, or "spanning-tree portfast bpduguard default" on a PortFast port */
export function bpduguardOn(d: Device, i: Iface): boolean {
  if (i.bpduguard) return true;
  return !i.noBpduguard && !!d.ios?.extraLines.includes('spanning-tree portfast bpduguard default') && portfastOn(d, i, i.swMode === 'trunk');
}

function computeStp(topo: Topology, st: DerivedState) {
  const bridges = Object.values(topo.devices).filter((d) => isSwitchType(d.type));
  const clock = stpClock(topo);
  if (!bridges.length) return void clock?.end();
  const allVlans = new Set<number>();
  for (const b of bridges) for (const v of st.vlansActive.get(b.id) || []) allVlans.add(v);
  const baseMac = (d: Device) => d.interfaces.find((i) => i.kind === 'vlan')?.mac || d.interfaces[0].mac;
  const portNum = (d: Device, port: string) => {
    if (port.startsWith('Port-channel')) return 64 + Number(port.replace('Port-channel', ''));
    return d.interfaces.findIndex((i) => i.name === port) + 1;
  };
  const physOf = (d: Device, port: string) => {
    const ch = st.channels.get(key(d.id, port));
    if (ch) return ch.bundled.find((m) => st.up.get(key(d.id, m))?.line);
    return port;
  };
  const costOf = (d: Device, port: string, v: number) => {
    const i = findIface(d, port);
    const own = i?.stpVlan?.[v]?.cost ?? i?.stpCost;
    if (own) return own;
    const ch = st.channels.get(key(d.id, port));
    if (ch) {
      const bw = ch.bundled.reduce((s, m) => s + (findIface(d, m)?.bandwidth || 0), 0);
      return bw >= 2000000 ? 3 : bw >= 200000 ? 12 : 19;
    }
    return portCost(i?.bandwidth || 100000);
  };
  const prioOf = (d: Device, port: string, v: number) => {
    const i = findIface(d, port);
    return i?.stpVlan?.[v]?.prio ?? i?.stpPortPriority ?? 128;
  };
  /** port identifier: priority first, then the number */
  const pidOf = (d: Device, port: string, v: number) => prioOf(d, port, v) * 1000 + portNum(d, port);
  const untaggedVlan = (d: Device, port: string): number | undefined => {
    const o = st.oper.get(key(d.id, port));
    if (!o) return undefined;
    return o.mode === 'access' ? o.access : o.native;
  };

  // PVID / native VLAN inconsistency detection (per link, once)
  const linkPeers = new Map<string, { b: Device; bp: string }[]>(); // switches on the same cable, or behind the same hub
  const cfgOf = (d: Device, port: string) => findIface(d, port);
  for (const d of bridges) {
    for (const port of st.l2Ports.get(d.id) || []) {
      const phys = physOf(d, port);
      if (!phys || !st.up.get(key(d.id, phys))?.line) continue;
      const peers: { b: Device; bp: string }[] = [];
      let p: ReturnType<typeof farEnds>[number] | undefined;
      for (const x of farEnds(topo, st, d.id, phys)) {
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
        st.inconsistent.add(`${d.id}|${port}|${ua}`);
        st.inconsistent.add(`${d.id}|${port}|${ub}`);
        const msg = `%SPANTREE-2-RECV_PVID_ERR / %CDP-4-NATIVE_VLAN_MISMATCH: ${d.name} ${port} (VLAN ${ua}) <-> ${p.dev.name} ${pport} (VLAN ${ub})`;
        if (!st.warnings.includes(msg) && !st.warnings.some((w) => w.includes(`${p.dev.name} ${pport} (VLAN ${ub}) <-> ${d.name}`)))
          st.warnings.push(msg);
      }
    }
  }

  // "spanning-tree guard": ports that are blocked because of the BPDUs they get (or miss)
  const guard = new Map<string, 'ROOT_Inc' | 'LOOP_Inc'>();
  for (const v of [...allVlans].sort((a, b) => a - b)) {
    const inV = bridges.filter((b) => st.vlansActive.get(b.id)?.has(v));
    const info = new Map<string, { prio: number; mac: string; ports: string[] }>();
    for (const b of inV) {
      const prio = (b.ios?.stpPriority[v] ?? 32768) + v;
      const ports = (st.l2Ports.get(b.id) || []).filter((p) => {
        const phys = physOf(b, p);
        return phys && st.up.get(key(b.id, phys))?.line && carry(st, b.id, p, v) !== undefined;
      });
      info.set(b.id, { prio, mac: baseMac(b), ports });
    }
    type Edge = { x: string; px: string; y: string; py: string };
    let edges: Edge[] = [];
    for (const b of inV) {
      for (const p of info.get(b.id)!.ports) {
        for (const lp of linkPeers.get(key(b.id, p)) || []) {
        if (!info.get(lp.b.id)?.ports.includes(lp.bp)) continue;
        if (st.inconsistent.has(`${b.id}|${p}|${v}`)) continue;
        if (carry(st, b.id, p, v) !== carry(st, lp.b.id, lp.bp, v)) continue;
        // BPDU filter: no BPDUs pass this link, so both ends think that no switch is there
        const mine = cfgOf(b, p);
        const theirs = cfgOf(lp.b, lp.bp);
        if (mine?.bpdufilter || theirs?.bpdufilter) {
          if (mine?.stpGuard === 'loop' && !mine.bpdufilter) guard.set(`${b.id}|${p}|${v}`, 'LOOP_Inc');
          continue;
        }
        edges.push({ x: b.id, px: p, y: lp.b.id, py: lp.bp });
        }
      }
    }
    // components + root election
    const rootCost = new Map<string, number>();
    const rootPort = new Map<string, string>();
    const rootOf = new Map<string, string>();
    const sorted = [...inV].sort((a, b) => cmpBid(info.get(a.id)!, info.get(b.id)!));
    const elect = () => {
    rootCost.clear();
    rootPort.clear();
    rootOf.clear();
    for (const r of sorted) {
      if (rootOf.has(r.id)) continue;
      // BFS component
      const comp = [r.id];
      rootOf.set(r.id, r.id);
      for (let i = 0; i < comp.length; i++) {
        for (const e of edges) {
          if (e.x === comp[i] && !rootOf.has(e.y)) {
            rootOf.set(e.y, r.id);
            comp.push(e.y);
          }
        }
      }
      rootCost.set(r.id, 0);
      for (let iter = 0; iter < comp.length + 1; iter++) {
        let changed = false;
        for (const x of comp) {
          if (x === r.id) continue;
          let best: { c: number; bid: { prio: number; mac: string }; pid: number; myPid: number; port: string } | null = null;
          for (const e of edges) {
            if (e.x !== x) continue;
            const yc = rootCost.get(e.y);
            if (yc === undefined) continue;
            const xd = topo.devices[x];
            const cand = {
              c: yc + costOf(xd, e.px, v),
              bid: info.get(e.y)!,
              pid: pidOf(topo.devices[e.y], e.py, v),
              myPid: pidOf(xd, e.px, v),
              port: e.px,
            };
            if (
              !best ||
              cand.c < best.c ||
              (cand.c === best.c && (cmpBid(cand.bid, best.bid) < 0 || (cmpBid(cand.bid, best.bid) === 0 && (cand.pid < best.pid || (cand.pid === best.pid && cand.myPid < best.myPid)))))
            )
              best = cand;
          }
          if (best && (rootCost.get(x) !== best.c || rootPort.get(x) !== best.port)) {
            rootCost.set(x, best.c);
            rootPort.set(x, best.port);
            changed = true;
          }
        }
        if (!changed) break;
      }
    }
    };
    elect();
    // root guard: a port that would get a better BPDU than the own one must stay a designated port
    for (let n = 0; n < inV.length * 2; n++) {
      // the port next to the unwanted root acts first; after that the other ports do not see its BPDUs any more
      const bad = edges.filter((e) => cfgOf(topo.devices[e.x], e.px)?.stpGuard === 'root' && !isDesignated(e)).sort((a, b) => (rootCost.get(a.y) ?? 0) - (rootCost.get(b.y) ?? 0))[0];
      if (!bad) break;
      guard.set(`${bad.x}|${bad.px}|${v}`, 'ROOT_Inc');
      edges = edges.filter((e) => !(e.x === bad.x && e.px === bad.px) && !(e.y === bad.x && e.py === bad.px));
      elect();
    }
    function isDesignated(e: Edge): boolean {
      if (rootPort.get(e.x) === e.px) return false;
      const a = { c: rootCost.get(e.x) ?? 0, bid: info.get(e.x)!, pid: pidOf(topo.devices[e.x], e.px, v) };
      const b = { c: rootCost.get(e.y) ?? 0, bid: info.get(e.y)!, pid: pidOf(topo.devices[e.y], e.py, v) };
      return a.c < b.c || (a.c === b.c && (cmpBid(a.bid, b.bid) < 0 || (cmpBid(a.bid, b.bid) === 0 && a.pid < b.pid)));
    }
    const vlanInfo: StpVlan = { vlan: v, bridges: new Map() };
    for (const b of inV) {
      const bi = info.get(b.id)!;
      const ports: StpPortInfo[] = [];
      for (const p of bi.ports) {
        const ifc = findIface(b, p);
        const mine = edges.filter((x) => x.x === b.id && x.px === p);
        const lost = mine.filter((e) => !isDesignated(e));
        const g = guard.get(`${b.id}|${p}|${v}`);
        if (g) {
          st.blocked.add(`${b.id}|${p}|${v}`);
          ports.push({ port: p, role: 'Desg', state: 'BLK', cost: costOf(b, p, v), prio: prioOf(b, p, v), num: portNum(b, p), edge: false, inconsistent: true, why: g });
          st.warnings.push(g === 'ROOT_Inc' ? `%SPANTREE-2-ROOTGUARD_BLOCK: Root guard blocking port ${b.name} ${p} on VLAN${String(v).padStart(4, '0')}.` : `%SPANTREE-2-LOOPGUARD_BLOCK: Loop guard blocking port ${b.name} ${p} on VLAN${String(v).padStart(4, '0')}.`);
          continue;
        }
        const role: StpPortInfo['role'] = rootPort.get(b.id) === p ? 'Root' : !lost.length ? 'Desg' : lost.every((e) => e.y === b.id) ? 'Back' : 'Altn';
        const fwd = role !== 'Altn' && role !== 'Back';
        const edge = portfastOn(b, ifc, st.oper.get(key(b.id, p))?.mode === 'trunk') && !mine.length;
        let state: StpPortInfo['state'] = fwd ? 'FWD' : 'BLK';
        if (clock) {
          // two rapid switches on one cable agree at once; "uplinkfast" lets the next root port forward at once
          const rapid = b.ios?.stpMode === 'rapid-pvst' && mine.every((e) => topo.devices[e.y].ios?.stpMode === 'rapid-pvst');
          const now = (rapid && mine.length === 1) || (role === 'Root' && !!b.ios?.extraLines.includes('spanning-tree uplinkfast'));
          state = clock.state(`${b.id}|${p}|${v}`, fwd, { edge, now, rapid, delay: (topo.devices[rootOf.get(b.id) ?? b.id].ios?.stpTimers?.[v]?.fwd ?? 15) * 1000 });
        }
        if (state !== 'FWD') st.blocked.add(`${b.id}|${p}|${v}`);
        ports.push({ port: p, role, state, cost: costOf(b, p, v), prio: prioOf(b, p, v), num: portNum(b, p), edge });
      }
      // inconsistent ports (shown as blocked)
      for (const p of st.l2Ports.get(b.id) || []) {
        if (st.inconsistent.has(`${b.id}|${p}|${v}`)) {
          ports.push({ port: p, role: 'Desg', state: 'BLK', cost: costOf(b, p, v), prio: prioOf(b, p, v), num: portNum(b, p), edge: false, inconsistent: true, why: 'PVID_Inc' });
        }
      }
      vlanInfo.bridges.set(b.id, { dev: b.id, prio: bi.prio, mac: bi.mac, rootCost: rootCost.get(b.id) ?? 0, rootPort: rootPort.get(b.id), rootDev: rootOf.get(b.id) || b.id, ports });
    }
    st.stp.set(v, vlanInfo);
  }
  for (const k of clock?.end() ?? []) topologyChange(topo, st, k);
}

// ---------------------------------------------------------------------------
function connectedRoutes(d: Device, st: DerivedState): Route[] {
  const out: Route[] = [];
  for (const i of d.interfaces) {
    if (!i.ip || !i.mask) continue;
    if (!st.up.get(key(d.id, i.name))?.proto) continue;
    if (!isL3Iface(d, i)) continue;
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

export function buildBaseRoutes(d: Device, st: DerivedState, ospf: Route[] | null): Route[] {
  const ios = d.ios;
  const base = connectedRoutes(d, st);
  const pool: Route[] = [...base, ...(ospf || [])];
  const statics: Route[] = [];
  for (const s of ios?.staticRoutes || []) {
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
