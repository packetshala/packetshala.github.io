// Derived (operational) network state computed from the configuration model:
// link/interface status, DTP trunk negotiation, EtherChannel bundling,
// per-VLAN spanning tree, OSPF adjacencies + SPF, and routing tables.
// Results are cached per topology revision.
import { isConsoleCable } from './cables';
import type { Device, FhrpGroup, Iface, Link, OspfProcess, SwMode, Topology } from './types';
import { findIface, isHostType, isL3Iface, isSwitchType } from './devices';
import { inPrefix, ipToInt, maskToPrefix, networkOf, parseVlanList, wildMatch } from './ip';
import { evalAcl } from './acl';
import { carry, key, l2Flood, otherEnd } from './l2';
import { computeEigrp, type EigrpDev } from './eigrp';
import { computeRip, type RipDev } from './rip';
import { serialProtoProblem } from './ppp';
import { linkPhy, unpowered, type LinkPhy, type PhyPort } from './phy';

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
  role: 'Root' | 'Desg' | 'Altn';
  state: 'FWD' | 'BLK';
  cost: number;
  prio: number;
  num: number;
  edge: boolean;
  inconsistent?: boolean;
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
}
export interface OspfNbr {
  rid: string;
  prio: number;
  state: string;
  ip: string;
  iface: string;
  dev: string;
  peerIface: string;
}
export interface OspfDev {
  pid: number;
  rid?: string;
  ifaces: OspfIf[];
  nbrs: OspfNbr[];
  problems: string[];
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
  eigrp?: Map<string, EigrpDev>;
  rip?: Map<string, RipDev>;
  hsrp: Map<string, HsrpInfo[]>; // key dev|iface (HSRP and VRRP groups)
  phy: Map<string, PhyPort>; // key dev|iface: negotiated speed / duplex and cable problems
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

function electFhrp(topo: Topology, st: DerivedState) {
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
          const me = { dev: d.id, ip: i.ip, base: own(i.ip, g) ? 255 : g.priority, prio: own(i.ip, g) ? 255 : fhrpPriority(d, st, g), pre: g.preempt };
          const members = [me];
          for (const e of fl.endpoints) {
            const pd = topo.devices[e.device];
            const pi = findIface(pd, e.iface);
            const pg = (proto === 'hsrp' ? pi?.standby : pi?.vrrp)?.find((x) => x.group === g.group && x.ip === g.ip);
            if (!pi?.ip || !pg || (pg.auth ?? '') !== (g.auth ?? '') || (proto === 'hsrp' && (pi.standbyVersion ?? 1) !== (i.standbyVersion ?? 1))) continue;
            members.push({ dev: pd.id, ip: pi.ip, base: own(pi.ip, pg) ? 255 : pg.priority, prio: own(pi.ip, pg) ? 255 : fhrpPriority(pd, st, pg), pre: pg.preempt });
          }
          const by = (f: 'prio' | 'base') => [...members].sort((a, b) => b[f] - a[f] || ipToInt(b.ip) - ipToInt(a.ip));
          // The router with the best configured priority became active first. When tracking lowers
          // its priority, another router takes over only if that router may preempt.
          const best = by('prio')[0];
          const first = by('base')[0];
          const active = best !== first && !best.pre ? first : best;
          const rest = by('prio').filter((m) => m !== active);
          list.push({
            group: g.group,
            vip: g.ip,
            priority: me.prio,
            state: me === active ? 'Active' : me === rest[0] ? 'Standby' : 'Listen',
            activeIp: active.ip,
            standbyIp: rest[0]?.ip,
            vmac: fhrpMac(proto, g.group, i.standbyVersion ?? 1),
            proto,
            base: me.base,
            activePrio: active.prio,
            standbyPrio: rest[0]?.prio,
          });
        }
      }
      st.hsrp.set(key(d.id, i.name), list);
    }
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
    hsrp: new Map(),
    phy: new Map(),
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
      if (!i.bpduguard || !i.switchport) continue;
      const p = peerOf(d.id, i.name);
      if (p && isSwitchType(p.dev.type) && p.iface.switchport && !p.iface.shutdown) bpduErr.add(key(d.id, i.name));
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
            const sp = serialProtoProblem(d, i, p.dev, p.iface);
            if (sp) {
              proto = false;
              why = sp;
            }
          }
        }
        if (st.off.has(d.id)) {
          line = false;
          if (!d.hw?.off) why = `${d.name} has no power: it waits for PoE from the switch port`;
        }
        st.up.set(key(d.id, i.name), { admin, line, proto: line && proto, err: err ? 'err-disabled' : undefined, why });
      } else if (i.kind === 'loopback') {
        st.up.set(key(d.id, i.name), { admin: !i.shutdown, line: !i.shutdown, proto: !i.shutdown });
      }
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

  // ---- spanning tree (PVST+) per VLAN
  computeStp(topo, st, peerOf);

  // ---- SVI status
  for (const d of Object.values(topo.devices)) {
    for (const i of d.interfaces) {
      if (i.kind !== 'vlan') continue;
      if (d.type === 'wrouter') {
        st.up.set(key(d.id, i.name), { admin: true, line: true, proto: true });
        continue;
      }
      const v = i.vlanId!;
      let proto = false;
      if (!i.shutdown && st.vlansActive.get(d.id)?.has(v)) {
        for (const p of st.l2Ports.get(d.id) || []) {
          const s = st.up.get(key(d.id, p));
          if (!s?.line) continue;
          if (carry(st, d.id, p, v) === undefined) continue;
          if (st.blocked.has(`${d.id}|${p}|${v}`) && false) continue;
          proto = true;
          break;
        }
      }
      st.up.set(key(d.id, i.name), { admin: !i.shutdown, line: proto, proto });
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

  // ---- routing: connected + static (first pass), OSPF, static (second pass)
  for (const d of Object.values(topo.devices)) {
    if (!deviceRoutes(d)) continue;
    st.routes.set(d.id, buildBaseRoutes(d, st, null));
  }
  computeOspf(topo, st, peerOf);
  const eigrpRoutes = computeEigrp(topo, st, peerOf, deviceRoutes);
  const ripRoutes = computeRip(topo, st, peerOf, deviceRoutes);
  for (const d of Object.values(topo.devices)) {
    if (!deviceRoutes(d)) continue;
    const dyn = [...(st.routes.get(d.id) || []).filter((r) => r.code.startsWith('O')), ...(eigrpRoutes.get(d.id) || []), ...(ripRoutes.get(d.id) || [])];
    st.routes.set(d.id, buildBaseRoutes(d, st, dyn));
  }

  // ---- warnings: duplicate IPs
  const seen = new Map<string, string>();
  for (const d of Object.values(topo.devices)) {
    for (const i of d.interfaces) {
      if (!i.ip || !st.up.get(key(d.id, i.name))?.proto) continue;
      if (seen.has(i.ip) && seen.get(i.ip) !== d.id) st.warnings.push(`Duplicate IP address ${i.ip} (${topo.devices[seen.get(i.ip)!]?.name} and ${d.name})`);
      seen.set(i.ip, d.id);
    }
  }
  return st;
}

function computeStp(topo: Topology, st: DerivedState, peerOf: (dev: string, ifn: string) => { dev: Device; iface: Iface; link: Link } | null) {
  const bridges = Object.values(topo.devices).filter((d) => isSwitchType(d.type));
  if (!bridges.length) return;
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
  const costOf = (d: Device, port: string) => {
    const i = findIface(d, port);
    if (i?.stpCost) return i.stpCost;
    const ch = st.channels.get(key(d.id, port));
    if (ch) {
      const bw = ch.bundled.reduce((s, m) => s + (findIface(d, m)?.bandwidth || 0), 0);
      return bw >= 2000000 ? 3 : bw >= 200000 ? 12 : 19;
    }
    return portCost(i?.bandwidth || 100000);
  };
  const untaggedVlan = (d: Device, port: string): number | undefined => {
    const o = st.oper.get(key(d.id, port));
    if (!o) return undefined;
    return o.mode === 'access' ? o.access : o.native;
  };

  // PVID / native VLAN inconsistency detection (per link, once)
  const linkPeers = new Map<string, { a: Device; ap: string; b: Device; bp: string }>();
  for (const d of bridges) {
    for (const port of st.l2Ports.get(d.id) || []) {
      const phys = physOf(d, port);
      if (!phys || !st.up.get(key(d.id, phys))?.line) continue;
      const p = peerOf(d.id, phys);
      if (!p || !isSwitchType(p.dev.type) || !p.iface.switchport) continue;
      const pport = st.bundle.get(key(p.dev.id, p.iface.name)) || p.iface.name;
      linkPeers.set(key(d.id, port), { a: d, ap: port, b: p.dev, bp: pport });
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
    const edges: Edge[] = [];
    for (const b of inV) {
      for (const p of info.get(b.id)!.ports) {
        const lp = linkPeers.get(key(b.id, p));
        if (!lp) continue;
        if (!info.get(lp.b.id)?.ports.includes(lp.bp)) continue;
        if (st.inconsistent.has(`${b.id}|${p}|${v}`)) continue;
        if (carry(st, b.id, p, v) !== carry(st, lp.b.id, lp.bp, v)) continue;
        edges.push({ x: b.id, px: p, y: lp.b.id, py: lp.bp });
      }
    }
    // components + root election
    const rootCost = new Map<string, number>();
    const rootPort = new Map<string, string>();
    const rootOf = new Map<string, string>();
    const sorted = [...inV].sort((a, b) => cmpBid(info.get(a.id)!, info.get(b.id)!));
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
              c: yc + costOf(xd, e.px),
              bid: info.get(e.y)!,
              pid: portNum(topo.devices[e.y], e.py),
              myPid: portNum(xd, e.px),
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
    const vlanInfo: StpVlan = { vlan: v, bridges: new Map() };
    for (const b of inV) {
      const bi = info.get(b.id)!;
      const ports: StpPortInfo[] = [];
      for (const p of bi.ports) {
        const ifc = findIface(b, p);
        const e = edges.find((x) => x.x === b.id && x.px === p);
        let role: StpPortInfo['role'] = 'Desg';
        if (rootPort.get(b.id) === p) role = 'Root';
        else if (e) {
          const mine = { c: rootCost.get(b.id) ?? 0, bid: bi, pid: portNum(b, p) };
          const theirs = { c: rootCost.get(e.y) ?? 0, bid: info.get(e.y)!, pid: portNum(topo.devices[e.y], e.py) };
          const peerIsRootPort = rootPort.get(e.y) === e.py;
          if (!peerIsRootPort) {
            const mineBetter = mine.c < theirs.c || (mine.c === theirs.c && (cmpBid(mine.bid, theirs.bid) < 0 || (cmpBid(mine.bid, theirs.bid) === 0 && mine.pid < theirs.pid)));
            if (!mineBetter) role = 'Altn';
          }
        }
        const state = role === 'Altn' ? 'BLK' : 'FWD';
        if (state === 'BLK') st.blocked.add(`${b.id}|${p}|${v}`);
        ports.push({ port: p, role, state, cost: costOf(b, p), prio: ifc?.stpPortPriority ?? 128, num: portNum(b, p), edge: !!ifc?.portfast && !e });
      }
      // inconsistent ports (shown as blocked)
      for (const p of st.l2Ports.get(b.id) || []) {
        if (st.inconsistent.has(`${b.id}|${p}|${v}`)) {
          ports.push({ port: p, role: 'Desg', state: 'BLK', cost: costOf(b, p), prio: 128, num: portNum(b, p), edge: false, inconsistent: true });
        }
      }
      vlanInfo.bridges.set(b.id, { dev: b.id, prio: bi.prio, mac: bi.mac, rootCost: rootCost.get(b.id) ?? 0, rootPort: rootPort.get(b.id), rootDev: rootOf.get(b.id) || b.id, ports });
    }
    st.stp.set(v, vlanInfo);
  }
}

// ---------------------------------------------------------------------------
function connectedRoutes(d: Device, st: DerivedState): Route[] {
  const out: Route[] = [];
  for (const i of d.interfaces) {
    if (!i.ip || !i.mask) continue;
    if (!st.up.get(key(d.id, i.name))?.proto) continue;
    if (!isL3Iface(d, i)) continue;
    out.push({ code: 'C', prefix: networkOf(i.ip, i.mask), mask: i.mask, ad: 0, metric: 0, nh: [{ iface: i.name }] });
    out.push({ code: 'L', prefix: i.ip, mask: '255.255.255.255', ad: 0, metric: 0, nh: [{ iface: i.name }] });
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

function buildBaseRoutes(d: Device, st: DerivedState, ospf: Route[] | null): Route[] {
  const ios = d.ios;
  const base = connectedRoutes(d, st);
  const pool: Route[] = [...base, ...(ospf || [])];
  const statics: Route[] = [];
  for (const s of ios?.staticRoutes || []) {
    let ok = false;
    const nh: RouteNH = {};
    if (s.iface) {
      ok = !!st.up.get(key(d.id, s.iface))?.proto;
      nh.iface = s.iface;
      if (s.nextHop) nh.ip = s.nextHop;
    } else if (s.nextHop) {
      // recursive resolution (must not resolve through itself or a default)
      const r = lpm(pool, s.nextHop);
      ok = !!r && !(r.prefix === s.prefix && r.mask === s.mask);
      nh.ip = s.nextHop;
    }
    if (!ok) continue;
    const isDefault = s.prefix === '0.0.0.0' && s.mask === '0.0.0.0';
    statics.push({ code: isDefault ? 'S*' : 'S', prefix: networkOf(s.prefix, s.mask), mask: s.mask, ad: s.ad, metric: 0, nh: [nh] });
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
  return out;
}

function computeOspf(topo: Topology, st: DerivedState, peerOf: (dev: string, ifn: string) => { dev: Device; iface: Iface; link: Link } | null) {
  const devs = Object.values(topo.devices).filter((d) => deviceRoutes(d) && d.ios && d.ios.ospf.length);
  for (const d of devs) {
    const proc = d.ios!.ospf[0];
    const od: OspfDev = { pid: proc.pid, ifaces: [], nbrs: [], problems: [] };
    const nets = [...proc.networks].sort((a, b) => ipToInt(a.wildcard) - ipToInt(b.wildcard));
    for (const i of d.interfaces) {
      if (!i.ip || !i.mask || !st.up.get(key(d.id, i.name))?.proto || !isL3Iface(d, i)) continue;
      const n = nets.find((x) => wildMatch(i.ip!, x.ip, x.wildcard));
      if (!n) continue;
      const listed = proc.passive.includes(i.name);
      const passive = proc.passiveDefault ? !listed : listed;
      od.ifaces.push({
        iface: i.name,
        ip: i.ip,
        mask: i.mask,
        area: n.area,
        cost: ospfCost(i, proc),
        passive,
        loopback: i.kind === 'loopback',
        serial: i.kind === 'serial',
        prio: i.ospfPriority ?? 1,
        hello: i.ospfHello ?? 10,
        dead: i.ospfDead ?? (i.ospfHello ? i.ospfHello * 4 : 40),
        role: i.kind === 'loopback' ? 'LOOP' : i.kind === 'serial' ? 'P2P' : 'WAIT',
      });
    }
    // router ID
    if (proc.routerId) od.rid = proc.routerId;
    else {
      const loops = d.interfaces.filter((i) => i.kind === 'loopback' && i.ip && !i.shutdown).map((i) => i.ip!);
      const pickMax = (l: string[]) => l.sort((a, b) => ipToInt(b) - ipToInt(a))[0];
      od.rid = loops.length ? pickMax(loops) : pickMax(d.interfaces.filter((i) => i.ip && st.up.get(key(d.id, i.name))?.proto).map((i) => i.ip!));
    }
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
  const ospfPkt = (src: string) => ({ src, dst: '224.0.0.5', proto: 'ospf' as const, ttl: 1 });
  for (const d of devs) {
    const od = st.ospf.get(d.id)!;
    if (!od.rid) continue;
    for (const oi of od.ifaces) {
      if (oi.passive || oi.loopback) continue;
      const candidates: { dev: Device; iface: string }[] = [];
      if (oi.serial) {
        const p = peerOf(d.id, oi.iface);
        if (p) candidates.push({ dev: p.dev, iface: p.iface.name });
      } else {
        const ifc = findIface(d, oi.iface)!;
        const fl = l2Flood(topo, st, d.id, oi.iface, { srcMac: ifc.mac, kind: 'ospf' });
        for (const e of fl.endpoints) candidates.push({ dev: topo.devices[e.device], iface: e.iface });
      }
      for (const c of candidates) {
        const pod = st.ospf.get(c.dev.id);
        if (!pod || !pod.rid || c.dev.id === d.id) continue;
        const pi = pod.ifaces.find((x) => x.iface === c.iface);
        const pIface = findIface(c.dev, c.iface)!;
        const tag = `${d.name} ${oi.iface} <-> ${c.dev.name} ${c.iface}`;
        if (!pi) continue;
        if (pi.passive) continue;
        if (networkOf(oi.ip, oi.mask) !== networkOf(pi.ip, pi.mask) || oi.mask !== pi.mask) {
          if (!oi.serial) od.problems.push(`${tag}: subnet/mask mismatch (${oi.ip}/${maskToPrefix(oi.mask)} vs ${pi.ip}/${maskToPrefix(pi.mask)})`);
          if (oi.serial && networkOf(oi.ip, oi.mask) !== networkOf(pi.ip, pi.mask)) {
            od.problems.push(`${tag}: subnet mismatch`);
            continue;
          }
          if (!oi.serial) continue;
        }
        if (oi.area !== pi.area) {
          od.problems.push(`${tag}: area mismatch (area ${oi.area} vs area ${pi.area})`);
          continue;
        }
        if (oi.hello !== pi.hello || oi.dead !== pi.dead) {
          od.problems.push(`${tag}: hello/dead timer mismatch (${oi.hello}/${oi.dead} vs ${pi.hello}/${pi.dead})`);
          continue;
        }
        if (od.rid === pod.rid) continue;
        const myIf = findIface(d, oi.iface)!;
        if (!evalAcl(d.ios!.acls, myIf.aclIn, ospfPkt(pi.ip), false).permit || !evalAcl(c.dev.ios!.acls, pIface.aclIn, ospfPkt(oi.ip), false).permit) {
          od.problems.push(`${tag}: OSPF hellos blocked by an inbound ACL`);
          continue;
        }
        od.nbrs.push({ rid: pod.rid, prio: pi.prio, state: '', ip: pi.ip, iface: oi.iface, dev: c.dev.id, peerIface: c.iface });
      }
    }
  }
  // DR/BDR election
  const ridInt = (r: string) => ipToInt(r);
  for (const d of devs) {
    const od = st.ospf.get(d.id)!;
    for (const oi of od.ifaces) {
      if (oi.loopback || oi.passive) continue;
      const nb = od.nbrs.filter((n) => n.iface === oi.iface);
      if (oi.serial) {
        for (const n of nb) n.state = 'FULL/  -';
        continue;
      }
      const parts = [{ rid: od.rid!, prio: oi.prio, ip: oi.ip, self: true }, ...nb.map((n) => ({ rid: n.rid, prio: n.prio, ip: n.ip, self: false }))];
      const elig = parts.filter((p) => p.prio > 0).sort((a, b) => b.prio - a.prio || ridInt(b.rid) - ridInt(a.rid));
      const dr = elig[0];
      const bdr = elig[1];
      oi.dr = dr?.ip;
      oi.bdr = bdr?.ip;
      oi.role = dr?.self ? 'DR' : bdr?.self ? 'BDR' : nb.length ? 'DROTHER' : 'DR';
      if (!nb.length) {
        oi.role = 'DR';
        oi.dr = oi.ip;
      }
      for (const n of nb) {
        const nRole = dr && n.rid === dr.rid ? 'DR' : bdr && n.rid === bdr.rid ? 'BDR' : 'DROTHER';
        const full = oi.role === 'DR' || oi.role === 'BDR' || nRole !== 'DROTHER';
        n.state = `${full ? 'FULL' : '2WAY'}/${nRole}`;
      }
    }
  }

  // SPF
  type Pref = { prefix: string; mask: string; cost: number; area: number; dev: string };
  const prefixes: Pref[] = [];
  const originators: string[] = [];
  for (const d of devs) {
    const od = st.ospf.get(d.id)!;
    if (!od.rid) continue;
    for (const oi of od.ifaces) {
      if (oi.loopback) prefixes.push({ prefix: oi.ip, mask: '255.255.255.255', cost: oi.cost, area: oi.area, dev: d.id });
      else prefixes.push({ prefix: networkOf(oi.ip, oi.mask), mask: oi.mask, cost: oi.cost, area: oi.area, dev: d.id });
    }
    const proc = d.ios!.ospf[0];
    if (proc.defaultOriginate) {
      const base = st.routes.get(d.id) || [];
      if (base.some((r) => r.prefix === '0.0.0.0' && r.mask === '0.0.0.0') || (d.ios!.extraLines.includes('__ospf_default_always'))) originators.push(d.id);
    }
  }
  for (const d of devs) {
    const od = st.ospf.get(d.id)!;
    if (!od.rid) continue;
    const myAreas = new Set(od.ifaces.map((i) => i.area));
    const dist = new Map<string, number>([[d.id, 0]]);
    const first = new Map<string, RouteNH[]>([[d.id, []]]);
    const done = new Set<string>();
    while (true) {
      let u: string | null = null;
      for (const [k, v] of dist) if (!done.has(k) && (u === null || v < dist.get(u)!)) u = k;
      if (u === null) break;
      done.add(u);
      const uod = st.ospf.get(u)!;
      for (const n of uod.nbrs) {
        // adjacency must be seen from both sides
        const back = st.ospf.get(n.dev)?.nbrs.some((x) => x.dev === u && x.peerIface === n.iface);
        if (!back) continue;
        const cost = uod.ifaces.find((x) => x.iface === n.iface)!.cost;
        const nd = dist.get(u)! + cost;
        const hops = u === d.id ? [{ ip: n.ip, iface: n.iface }] : first.get(u)!;
        const cur = dist.get(n.dev);
        if (cur === undefined || nd < cur) {
          dist.set(n.dev, nd);
          first.set(n.dev, hops);
        } else if (nd === cur && !done.has(n.dev)) {
          const merged = [...first.get(n.dev)!];
          for (const h of hops) if (!merged.some((m) => m.ip === h.ip)) merged.push(h);
          first.set(n.dev, merged);
        }
      }
    }
    const connected = new Set((st.routes.get(d.id) || []).filter((r) => r.code === 'C' || r.code === 'L').map((r) => `${r.prefix}/${r.mask}`));
    const best = new Map<string, Route>();
    for (const p of prefixes) {
      if (p.dev === d.id) continue;
      const k = `${p.prefix}/${p.mask}`;
      if (connected.has(k)) continue;
      const dd = dist.get(p.dev);
      if (dd === undefined) continue;
      const metric = dd + p.cost;
      const code = myAreas.has(p.area) ? 'O' : 'O IA';
      const cur = best.get(k);
      if (!cur || metric < cur.metric) best.set(k, { code, prefix: p.prefix, mask: p.mask, ad: 110, metric, nh: [...first.get(p.dev)!] });
      else if (metric === cur.metric) for (const h of first.get(p.dev)!) if (!cur.nh.some((x) => x.ip === h.ip)) cur.nh.push(h);
    }
    if (!originators.includes(d.id)) {
      const reach = originators.filter((o) => dist.has(o)).sort((a, b) => dist.get(a)! - dist.get(b)!);
      if (reach.length) best.set('0.0.0.0/0.0.0.0', { code: 'O*E2', prefix: '0.0.0.0', mask: '0.0.0.0', ad: 110, metric: 1, nh: [...first.get(reach[0])!] });
    }
    st.routes.set(d.id, [...(st.routes.get(d.id) || []), ...best.values()]);
  }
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
