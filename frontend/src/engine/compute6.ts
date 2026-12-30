// IPv6 operational state: interface addresses (manual, EUI-64, link-local,
// SLAAC from router advertisements), IPv6 routing tables (connected, local,
// static, OSPFv3) and OSPFv3 adjacencies. Cached per topology revision.
import type { Device, Iface, Ospf6Process, Packet, Topology } from './types';
import { checkAcl6 } from './acl6';
import { getState, type DerivedState } from './compute';
import { findIface, isHostType, isL3Iface, shortIfName } from './devices';
import type { EigrpDev } from './eigrp';
import type { AreaDb } from './spf';
import type { OspfBorder, OspfVlink } from './compute';
import { computeRouting6 } from './routing6';
import { tunnelSource } from './tunnel';
import { key, l2Flood, l3Peers, type L2Hop } from './l2';
import { eui64, fmt6, inPrefix6, isLinkLocal, LINK_LOCAL_PREFIX, linkLocalFor, maskOf, parse6, parseCidr6, prefix6 } from './ip6';
import { ipToInt } from './ip';

export interface Addr6 {
  addr: bigint;
  len: number;
  type: 'global' | 'link-local';
  origin: 'manual' | 'eui-64' | 'slaac' | 'auto' | 'dhcp';
  gp?: string; // made from this general prefix
}
export interface NH6 {
  ip?: bigint;
  iface?: string;
}
export interface Route6 {
  code: string;
  prefix: bigint;
  len: number;
  ad: number;
  metric: number;
  nh: NH6[];
  tag?: number;
}
export interface Ospf6If {
  iface: string;
  area: number;
  cost: number;
  passive: boolean;
  loopback: boolean;
  serial: boolean;
  prio: number;
  hello: number;
  dead: number;
  ll: bigint;
  role: 'DR' | 'BDR' | 'DROTHER' | 'P2P' | 'LOOP' | 'WAIT';
  dr?: string;
  bdr?: string;
}
export interface Ospf6Nbr {
  rid: string;
  prio: number;
  state: string;
  ll: bigint;
  ip: string; // the link-local address as text
  iface: string;
  dev: string;
  peerIface: string;
  broken?: boolean; // the network type does not fit: no routes over this link
  stuck?: boolean; // EXSTART: the MTU of the two ends is different
}
export interface Ospf6Dev {
  pid: number;
  rid?: string;
  ifaces: Ospf6If[];
  nbrs: Ospf6Nbr[];
  problems: string[];
  adjProblems?: string[];
  abr?: boolean;
  asbr?: boolean;
  vlinks?: OspfVlink[];
  borders?: OspfBorder[];
}
export interface Rip6Dev {
  name: string;
  ifaces: { iface: string; ll: string; offset: number; def?: 'originate' | 'only'; sums: string[] }[];
  nbrs: { ip: string; iface: string; dev: string; peerIface: string }[]; // routers whose updates come in
  db: { k: string; metric: number; connected?: string; via: { ip: string; iface: string }[]; redist?: string }[];
  problems: string[];
  adjProblems?: string[];
  updates?: (iface: string) => { k: string; metric: number }[]; // what it sends every 30 seconds
}
/** "ipv6 general-prefix", or a prefix from a DHCPv6 server (prefix delegation) */
export interface GenPrefix {
  prefix: bigint;
  len: number;
  from: 'manual' | 'dhcp' | '6to4';
  iface?: string; // interface the prefix came in by
}
export interface PrefixLease {
  client: string;
  clientIf: string;
  name: string;
  ll: bigint;
  server: string;
  serverIf: string;
  pool: string;
  prefix: bigint;
  len: number;
}
/** what a host learned with DHCPv6 */
export interface Lease6 {
  host: string;
  iface: string;
  ll: bigint;
  addr?: bigint; // only stateful DHCPv6 ("ipv6 nd managed-config-flag")
  server: string; // device id
  serverIface: string;
  pool: string;
  relay?: string; // device id of the relay agent
  dns: string[];
  domain?: string;
}
export interface State6 {
  rev: number;
  addrs: Map<string, Addr6[]>; // dev|iface
  routes: Map<string, Route6[]>;
  ospf: Map<string, Ospf6Dev>;
  ospfDb?: AreaDb;
  eigrp: Map<string, EigrpDev>;
  rip: Map<string, Rip6Dev>;
  gp: Map<string, GenPrefix>; // dev|name
  pd: PrefixLease[];
  pdFail: Map<string, string>; // dev|iface -> why there is no prefix
  warnings: string[];
  gw: Map<string, { ip: bigint; iface: string; from: 'static' | 'ra'; router?: string }>;
  slaacFail: Map<string, string>; // host -> why SLAAC found nothing
  dhcp: Map<string, Lease6>; // host -> DHCPv6 lease
  dhcpFail: Map<string, string>;
}

const cache = new WeakMap<Topology, State6>();
export function getState6(topo: Topology): State6 {
  const c = cache.get(topo);
  if (c && c.rev === topo.rev) return c;
  const s = computeState6(topo);
  cache.set(topo, s);
  return s;
}

/** routers / L3 switches / firewalls forward IPv6 only with "ipv6 unicast-routing" */
export function forwards6(d: Device): boolean {
  return (d.type === 'router' || d.type === 'firewall' || d.type === 'l3switch') && !!d.ios?.ipv6Routing;
}

/** the NIC an end host uses for IPv6 */
export function hostNic6(d: Device): Iface | undefined {
  if (!isHostType(d.type)) return undefined;
  if (!d.host || !d.host.ipv6Mode || d.host.ipv6Mode === 'off') return undefined;
  return (d.wifi?.ssid && d.interfaces.find((i) => i.kind === 'wireless')) || d.interfaces.find((i) => i.kind === 'eth') || d.interfaces[0];
}

export function v6Enabled(d: Device, i: Iface): boolean {
  if (isHostType(d.type)) return hostNic6(d)?.name === i.name;
  if (!d.ios || !isL3Iface(d, i)) return false;
  return !!(i.ipv6?.length || i.ipv6Gp?.length || i.ipv6Enable || i.ipv6Autoconfig || i.ipv6Dhcp || i.dhcp6Pd || i.ospf6 || i.eigrp6 !== undefined || Object.values(i.rip6 ?? {}).some((x) => x.on));
}

/** a stable MAC for interfaces that have none (serial, loopback): IOS uses the first Ethernet MAC */
function macFor(d: Device, i: Iface): string {
  if (i.mac && i.kind !== 'loopback' && i.kind !== 'serial') return i.mac;
  return d.interfaces.find((x) => x.mac && x.kind === 'eth')?.mac || i.mac || '0000.0000.0001';
}

export function upAt(st: DerivedState, d: Device, i: Iface) {
  return !!st.up.get(key(d.id, i.name))?.proto;
}

export function addrsOf(s6: State6, d: Device, ifn: string): Addr6[] {
  return s6.addrs.get(key(d.id, ifn)) || [];
}
export function linkLocalOf(s6: State6, d: Device, ifn: string): bigint | undefined {
  return addrsOf(s6, d, ifn).find((a) => a.type === 'link-local')?.addr;
}
export function globalsOf(s6: State6, d: Device, ifn: string): Addr6[] {
  return addrsOf(s6, d, ifn).filter((a) => a.type === 'global');
}

/** all IPv6 addresses owned by a device on up interfaces */
export function owned6(topo: Topology, d: Device): bigint[] {
  const st = getState(topo);
  const s6 = getState6(topo);
  const out: bigint[] = [];
  for (const i of d.interfaces) if (upAt(st, d, i)) for (const a of addrsOf(s6, d, i.name)) out.push(a.addr);
  return out;
}

/** the link-local address of a router interface, from the configuration alone */
export function llOf(d: Device, i: Iface): string | undefined {
  if (!v6Enabled(d, i)) return undefined;
  const l = (i.ipv6 ?? []).map((x) => parseIfAddr(x, i.mac)).find((x) => x?.type === 'link-local');
  return fmt6(l ? l.addr : linkLocalFor(macFor(d, i)));
}

/** parse one "ipv6 address" config line */
export function parseIfAddr(line: string, mac: string): Addr6 | null {
  const [a, flag] = line.trim().split(/\s+/);
  if (flag?.toLowerCase() === 'link-local') {
    const n = parse6(a);
    return n === null ? null : { addr: n, len: 64, type: 'link-local', origin: 'manual' };
  }
  const c = parseCidr6(a);
  if (!c) return null;
  if (flag?.toLowerCase() === 'eui-64') return { addr: prefix6(c.addr, c.len) | eui64(mac), len: c.len, type: 'global', origin: 'eui-64' };
  return { addr: c.addr, len: c.len, type: isLinkLocal(c.addr) ? 'link-local' : 'global', origin: 'manual' };
}

function computeState6(topo: Topology): State6 {
  const st = getState(topo);
  const s6: State6 = { rev: topo.rev, addrs: new Map(), routes: new Map(), ospf: new Map(), eigrp: new Map(), rip: new Map(), gp: new Map(), pd: [], pdFail: new Map(), warnings: [], gw: new Map(), slaacFail: new Map(), dhcp: new Map(), dhcpFail: new Map() };
  const devs = Object.values(topo.devices);

  // 1. manual / EUI-64 / link-local addresses
  for (const d of devs) {
    for (const i of d.interfaces) {
      if (!v6Enabled(d, i)) continue;
      const mac = macFor(d, i);
      const list: Addr6[] = [];
      const v4 = i.kind === 'tunnel' && i.tunMode && i.tunMode !== 'ipsec' ? tunnelSource(d, st, i) : undefined;
      const id = v4 ? BigInt(ipToInt(v4)) | (i.tunMode === 'isatap' ? 0x5efen << 32n : 0n) : undefined;
      if (isHostType(d.type)) {
        if (d.host!.ipv6Mode === 'static' && d.host!.ipv6) {
          const c = parseCidr6(d.host!.ipv6);
          if (c) list.push({ addr: c.addr, len: c.len, type: 'global', origin: 'manual' });
        }
      } else for (const line of i.ipv6 || []) {
        const a = parseIfAddr(line, mac);
        if (a?.origin === 'eui-64' && id !== undefined) a.addr = prefix6(a.addr, 64) | id;
        if (a) list.push(a);
      }
      if (!list.some((a) => a.type === 'link-local')) list.unshift({ addr: id !== undefined ? LINK_LOCAL_PREFIX | id : linkLocalFor(mac), len: 64, type: 'link-local', origin: 'auto' });
      // the active HSRP router also has the virtual address
      for (const h of st.hsrp.get(key(d.id, i.name)) ?? []) if (h.v6 && h.state === 'Active') list.push({ addr: parse6(h.vip)!, len: 64, type: 'link-local', origin: 'auto' });
      s6.addrs.set(key(d.id, i.name), list);
    }
  }

  delegate(topo, st, s6);

  // 2. SLAAC from router advertisements (hosts in auto mode, router "ipv6 address autoconfig")
  const wait: Wait6[] = [];
  const learned = new Map<string, Route6[]>(); // routes from router advertisements
  for (const d of devs) {
    for (const i of d.interfaces) {
      const auto = isHostType(d.type) ? d.host?.ipv6Mode === 'auto' && hostNic6(d)?.name === i.name : !!i.ipv6Autoconfig && v6Enabled(d, i);
      if (!isHostType(d.type) && i.ipv6Dhcp && upAt(st, d, i)) {
        // "ipv6 address dhcp": the address of the server, the network and the way out from the router advertisement
        const w: Wait6 = { d, i, ra: findRouterAdvert(topo, st, s6, d, i) ?? undefined };
        if (!dhcp6(topo, st, s6, w, true)) wait.push(w);
        if (w.ra) learned.set(d.id, [...(learned.get(d.id) ?? []), ...raRoutes(d, i, w.ra, !i.ipv6Autoconfig, !i.ipv6Autoconfig)]);
      }
      if (!auto || !upAt(st, d, i)) {
        if (auto) s6.slaacFail.set(d.id, `${i.name} is down`);
        continue;
      }
      const why: { text?: string } = {};
      const ra = findRouterAdvert(topo, st, s6, d, i, why);
      if (!ra) {
        if (isHostType(d.type)) s6.slaacFail.set(d.id, `no router advertisement received: ${why.text ?? 'no router with "ipv6 unicast-routing" and a /64 IPv6 address on this LAN'}`);
        continue;
      }
      const list = s6.addrs.get(key(d.id, i.name))!;
      if (isHostType(d.type) && (ra.iface.ndManaged || ra.iface.ndOther)) wait.push({ d, i, ra });
      if (!ra.iface.ndNoAuto) for (const p of ra.prefixes) list.push({ addr: p | eui64(macFor(d, i)), len: 64, type: 'global', origin: 'slaac' });
      if (!isHostType(d.type)) learned.set(d.id, [...(learned.get(d.id) ?? []), ...raRoutes(d, i, ra, false)]);
      if (isHostType(d.type)) s6.gw.set(d.id, { ip: ra.ll, iface: i.name, from: 'ra', router: ra.router });
    }
  }
  for (const d of devs) {
    if (!isHostType(d.type) || d.host?.ipv6Mode !== 'static') continue;
    const nic = hostNic6(d);
    const g = parse6(d.host.ipv6Gateway);
    if (nic && g !== null) s6.gw.set(d.id, { ip: g, iface: nic.name, from: 'static' });
  }

  // 3. connected and static routes, then the routing protocols
  const base = (dyn: Map<string, Route6[]>) => {
    for (const d of devs) if (d.ios) s6.routes.set(d.id, baseRoutes(d, st, s6, [...(learned.get(d.id) ?? []), ...(dyn.get(d.id) ?? [])]));
  };
  base(new Map());
  // 4. DHCPv6 after the routes are known: a relay agent needs them to reach the server
  const routers = wait.filter((w) => !isHostType(w.d.type));
  if (routers.length) {
    let dyn0 = new Map<string, Route6[]>();
    computeRouting6(topo, st, s6, (x) => base((dyn0 = x)));
    for (const w of routers) dhcp6(topo, st, s6, w);
    s6.ospf.clear();
    s6.eigrp.clear();
    s6.rip.clear();
    base(new Map());
    void dyn0;
  }
  computeRouting6(topo, st, s6, base);
  for (const w of wait) if (isHostType(w.d.type)) dhcp6(topo, st, s6, w);
  return s6;
}

/** "ND" routes: the default route, and the network of an address without a prefix length of its own */
function raRoutes(d: Device, i: Iface, ra: RouterAdvert, net: boolean, def = true): Route6[] {
  const out: Route6[] = net ? ra.prefixes.map((p) => ({ code: 'NDp', prefix: p, len: 64, ad: 2, metric: 0, nh: [{ iface: i.name }] })) : [];
  if (def && (i.ipv6AutoDef || !d.ios?.ipv6Routing)) out.push({ code: 'ND', prefix: 0n, len: 0, ad: 2, metric: 0, nh: [{ ip: ra.ll, iface: i.name }] });
  return out;
}

// ---------------------------------------------------------------------------
// general prefixes and prefix delegation (DHCPv6-PD)
// ---------------------------------------------------------------------------
function delegate(topo: Topology, st: DerivedState, s6: State6) {
  const devs = Object.values(topo.devices).filter((d) => d.ios);
  /** addresses whose start is a general prefix: "ipv6 address ISP ::1:0:0:0:1/64" */
  const build = () => {
    for (const d of devs)
      for (const i of d.interfaces) {
        if (!i.ipv6Gp?.length || !v6Enabled(d, i)) continue;
        const list = s6.addrs.get(key(d.id, i.name))!;
        for (const line of i.ipv6Gp) {
          const [name, rest] = line.split(' ');
          const g = s6.gp.get(`${d.id}|${name}`);
          const c = parseCidr6(rest);
          if (!g || !c || list.some((a) => a.gp === line)) continue;
          list.push({ addr: prefix6(g.prefix, g.len) | (c.addr & ~maskOf(g.len)), len: c.len, type: 'global', origin: 'manual', gp: line });
        }
      }
  };
  for (const d of devs)
    for (const [name, p] of Object.entries(d.ios!.genPrefix || {})) {
      const c = parseCidr6(p);
      if (c) s6.gp.set(`${d.id}|${name}`, { prefix: prefix6(c.addr, c.len), len: c.len, from: 'manual' });
      else {
        // "ipv6 general-prefix NAME 6to4 INTERFACE": 2002: and the IPv4 address of the interface
        const ip = findIface(d, p.replace(/^6to4 /, ''))?.ip;
        if (ip) s6.gp.set(`${d.id}|${name}`, { prefix: 0x2002n << 112n | (BigInt(ipToInt(ip)) << 80n), len: 48, from: '6to4' });
      }
    }
  build();
  const clients = devs.flatMap((d) => d.interfaces.filter((i) => i.dhcp6Pd && upAt(st, d, i)).map((i) => ({ d, i })));
  if (!clients.length) return;
  // a router that got a prefix itself can pass parts of it on
  for (let round = 0; round < 4; round++) {
    let got = false;
    for (const { d, i } of clients) {
      const k = key(d.id, i.name);
      if (s6.pd.some((x) => x.client === d.id && x.clientIf === i.name)) continue;
      const fail = (t: string) => void s6.pdFail.set(k, t);
      const ll = linkLocalOf(s6, d, i.name)!;
      const peers = l3Peers(topo, st, d.id, i).map((e) => ({ x: topo.devices[e.device], y: findIface(topo.devices[e.device], e.iface)! })).filter((e) => e.y.dhcp6Server && forwards6(e.x));
      if (!peers.length) {
        fail('no DHCPv6 server answers on this link ("ipv6 dhcp server POOL" on the interface of the other router)');
        continue;
      }
      const { x, y } = peers[0];
      const pool = x.ios!.dhcp6Pools?.find((p) => p.name === y.dhcp6Server);
      const duid = `00030001${(d.interfaces.find((q) => q.mac && q.kind === 'eth')?.mac ?? '').replace(/\./g, '').toUpperCase()}`;
      const fixed = pool?.pd?.find((q) => q.duid.toUpperCase() === duid);
      let c = fixed ? parseCidr6(fixed.prefix) : null;
      if (!c && pool?.pdPool) {
        const lp = x.ios!.prefixPools?.find((q) => q.name === pool.pdPool);
        const all = lp ? parseCidr6(lp.prefix) : null;
        if (!lp || !all) {
          fail(`${x.name}: the pool "${pool.pdPool}" does not exist ("ipv6 local pool ${pool.pdPool} 2001:DB8:1000::/40 48")`);
          continue;
        }
        const size = 1n << BigInt(128 - lp.len);
        const used = new Set(s6.pd.filter((q) => q.server === x.id).map((q) => q.prefix));
        const count = 1n << BigInt(Math.min(20, lp.len - all.len));
        for (let n = 0n; n < count; n++) if (!used.has(prefix6(all.addr, all.len) + n * size)) {
          c = { addr: prefix6(all.addr, all.len) + n * size, len: lp.len };
          break;
        }
        if (!c) {
          fail(`${x.name}: no prefix is left in the pool ${pool.pdPool}`);
          continue;
        }
      }
      if (!c) {
        fail(`${x.name}: the DHCPv6 pool ${y.dhcp6Server} gives no prefixes ("prefix-delegation pool NAME")`);
        continue;
      }
      s6.pdFail.delete(k);
      s6.pd.push({ client: d.id, clientIf: i.name, name: i.dhcp6Pd!, ll, server: x.id, serverIf: y.name, pool: pool!.name, prefix: c.addr, len: c.len });
      s6.gp.set(`${d.id}|${i.dhcp6Pd}`, { prefix: c.addr, len: c.len, from: 'dhcp', iface: i.name });
      got = true;
    }
    if (!got) break;
    build();
  }
}

interface RouterAdvert {
  prefixes: bigint[];
  ll: bigint;
  router: string;
  dev: Device;
  iface: Iface;
}
interface Wait6 {
  d: Device;
  i: Iface;
  ra?: RouterAdvert;
}

const owns6 = (st: DerivedState, s6: State6, d: Device, ip: bigint) => d.interfaces.some((i) => upAt(st, d, i) && addrsOf(s6, d, i.name).some((a) => a.addr === ip));

/** follow the IPv6 routes of the routers from one device to an address */
export function path6(topo: Topology, st: DerivedState, s6: State6, from: Device, dst: bigint): { dev: Device; inIf?: Iface; outIf?: Iface } | { error: string } {
  let d = from;
  let inIf: Iface | undefined;
  let outIf: Iface | undefined;
  for (let n = 0; n < 20; n++) {
    if (owns6(st, s6, d, dst)) return { dev: d, inIf, outIf };
    if (!forwards6(d)) return { error: `${d.name} does not route IPv6` };
    const routes = s6.routes.get(d.id) || [];
    let r = lpm6(routes, dst);
    let nh = r?.nh[0];
    let hop = r && r.code !== 'C' && nh?.ip !== undefined ? nh.ip : dst;
    for (let k = 0; k < 5 && r && nh && !nh.iface && nh.ip !== undefined; k++) {
      r = lpm6(routes, nh.ip, r);
      nh = r?.nh[0];
      if (r && r.code !== 'C' && nh?.ip !== undefined) hop = nh.ip;
    }
    const e = nh?.iface ? findIface(d, nh.iface) : undefined;
    if (!e || !upAt(st, d, e)) return { error: `${d.name} has no IPv6 route to ${fmt6(dst)}` };
    outIf ??= e;
    const p = l3Peers(topo, st, d.id, e).find((x) => {
      const xd = topo.devices[x.device];
      return addrsOf(s6, xd, x.iface).some((a) => a.addr === hop);
    });
    if (!p) return { error: `${d.name}: no device answers for ${fmt6(hop)} on ${shortIfName(e.name)}` };
    d = topo.devices[p.device];
    inIf = findIface(d, p.iface);
  }
  return { error: 'IPv6 routing loop' };
}

/** the interface part of an address given by the server: it looks random but is always the same for one host */
function leaseId(mac: string, pool: string): bigint {
  let h = 0xcbf29ce484222325n;
  for (const ch of `${mac}|${pool}`) h = ((h ^ BigInt(ch.charCodeAt(0))) * 0x100000001b3n) & 0xffffffffffffffffn;
  return h;
}

/** DHCPv6: stateful (M flag) gives an address and DNS, stateless (O flag) only DNS */
function dhcp6(topo: Topology, st: DerivedState, s6: State6, w: Wait6, direct = false): boolean {
  const { d, i, ra } = w;
  const ll = linkLocalOf(s6, d, i.name)!;
  const host = isHostType(d.type);
  const stateful = !host || !!ra!.iface.ndManaged;
  const fail = (t: string): false => {
    s6.dhcpFail.set(d.id, t);
    return false;
  };
  let local: Iface | undefined; // interface of the server or relay agent on this link
  const ask: Packet = { src: fmt6(ll), dst: 'FF02::1:2', proto: 'udp', sport: 546, dport: 547, ttl: 1, v6: true };
  let server: Device | undefined;
  let sif: Iface | undefined;
  let relay: Device | undefined;
  for (const e of l3Peers(topo, st, d.id, i)) {
    const rd = topo.devices[e.device];
    const ri = rd && findIface(rd, e.iface);
    if (rd && ri && host && rd.services?.dhcp6?.enabled && upAt(st, rd, ri)) {
      [server, sif, local] = [rd, ri, ri];
      break;
    }
    if (!ri || !upAt(st, rd, ri) || !(ri.dhcp6Server || ri.dhcp6Relay) || !forwards6(rd)) continue;
    const acl = checkAcl6(rd, ri.acl6In, ask, false);
    if (acl && !acl.permit) {
      fail(`${rd.name}: the IPv6 ACL ${ri.acl6In} on ${shortIfName(ri.name)} drops the DHCPv6 request (UDP 547): ${acl.text}`);
      continue;
    }
    local = ri;
    if (ri.dhcp6Server) {
      [server, sif] = [rd, ri];
      break;
    }
    if (direct) continue;
    const dst = parse6(ri.dhcp6Relay)!;
    const go = path6(topo, st, s6, rd, dst);
    if ('error' in go) {
      fail(`DHCPv6 relay ${rd.name} cannot reach the server ${ri.dhcp6Relay}: ${go.error}`);
      continue;
    }
    const inIf = go.inIf ?? go.dev.interfaces.find((x) => addrsOf(s6, go.dev, x.name).some((a) => a.addr === dst));
    if (!inIf?.dhcp6Server && !go.dev.services?.dhcp6?.enabled) {
      fail(`${go.dev.name} received the relayed request on ${inIf ? shortIfName(inIf.name) : 'an interface'} but "ipv6 dhcp server" is not configured there`);
      continue;
    }
    const me = (go.outIf && globalsOf(s6, rd, go.outIf.name)[0]) || globalsOf(s6, rd, ri.name)[0];
    const back = me ? path6(topo, st, s6, go.dev, me.addr) : { error: `${rd.name} has no global IPv6 address towards the server` };
    if ('error' in back) {
      fail(`the DHCPv6 reply does not come back to the relay ${rd.name}: ${back.error}`);
      continue;
    }
    [server, sif, relay] = [go.dev, inIf ?? hostNic6(go.dev), rd];
    break;
  }
  if (!server || !sif) {
    if (!s6.dhcpFail.has(d.id)) fail(`${host ? `${ra!.router} sets the ${stateful ? 'managed (M)' : 'other (O)'} flag, but no` : 'no'} DHCPv6 server answers on this LAN ("ipv6 dhcp server POOL" or "ipv6 dhcp relay destination" on the interface)`);
    return false;
  }
  s6.dhcpFail.delete(d.id);
  const own = server.services?.dhcp6?.pools;
  const pool = own
    ? (own.find((p) => {
        const c = p.prefix ? parseCidr6(p.prefix) : null;
        return !!c && !!ra?.prefixes.some((n) => inPrefix6(n, c.addr, c.len));
      }) ?? own[0])
    : server.ios?.dhcp6Pools?.find((p) => p.name === sif.dhcp6Server);
  if (!pool) return fail(own ? `${server.name}: the DHCPv6 service has no pool` : `${server.name}: the DHCPv6 pool "${sif.dhcp6Server}" does not exist`);
  const lease: Lease6 = { host: d.id, iface: i.name, ll, server: server.id, serverIface: sif.name, pool: pool.name, relay: relay?.id, dns: pool.dns || [], domain: pool.domain };
  if (stateful) {
    const c = pool.prefix ? parseCidr6(pool.prefix) : null;
    if (!c) return fail(`${server.name}: the DHCPv6 pool ${pool.name} has no "address prefix", so it can only give DNS information (stateless)`);
    // the networks of this link: from the router advertisement, or from the interface that has answered
    const nets = ra?.prefixes ?? globalsOf(s6, relay ?? server, local!.name).map((a) => prefix6(a.addr, 64));
    const net = nets.find((p) => inPrefix6(p, c.addr, c.len));
    if (net === undefined) return fail(`${server.name}: the prefix ${pool.prefix} of pool ${pool.name} does not belong to this LAN (${nets.map((p) => `${fmt6(p)}/64`).join(', ')})`);
    lease.addr = net | leaseId(macFor(d, i), pool.name);
    // a router gets the address alone (/128); the network comes from the router advertisement
    s6.addrs.get(key(d.id, i.name))!.push({ addr: lease.addr, len: host ? 64 : 128, type: 'global', origin: 'dhcp' });
  }
  s6.dhcp.set(host ? d.id : key(d.id, i.name), lease);
  return true;
}

/** DNS servers a host learned over IPv6 */
export const dns6Of = (topo: Topology, d: Device): string[] => getState6(topo).dhcp.get(d.id)?.dns || [];

/** IPv6 RA guard: a router advertisement that enters a switch on a "device-role host" port is dropped */
function raGuardBlocks(topo: Topology, path: L2Hop[]): string | null {
  for (const h of path) {
    const sw = topo.devices[h.device];
    const port = sw && h.outPort ? findIface(sw, h.outPort) : undefined;
    if (!port?.raGuard) continue;
    const p = port.raGuard === 'default' ? undefined : sw.ios?.raGuardPolicies?.[port.raGuard];
    if (p && (p.trusted || p.role !== 'host')) continue;
    return `${sw.name}: IPv6 RA guard dropped the router advertisement that came in on ${shortIfName(port.name)} (device-role host)`;
  }
  return null;
}

function findRouterAdvert(topo: Topology, st: DerivedState, s6: State6, d: Device, i: Iface, why: { text?: string } = {}): RouterAdvert | null {
  if (i.kind === 'serial' || i.kind === 'loopback') return null;
  const fl = l2Flood(topo, st, d.id, i.name, { srcMac: i.mac, kind: 'bcast' });
  for (const e of fl.endpoints) {
    const rd = topo.devices[e.device];
    if (!rd || !forwards6(rd)) continue;
    const ri = findIface(rd, e.iface);
    if (!ri || !upAt(st, rd, ri) || ri.ndSuppress) continue;
    const g = (s6.addrs.get(key(rd.id, ri.name)) || []).filter((a) => a.type === 'global' && a.len === 64 && a.origin !== 'slaac');
    const ll = linkLocalOf(s6, rd, ri.name);
    if (!g.length || ll === undefined) continue;
    // with HSRP only the active router announces itself, with the virtual address
    const hs = (st.hsrp.get(key(rd.id, ri.name)) ?? []).filter((h) => h.v6);
    if (hs.length && !hs.some((h) => h.state === 'Active')) continue;
    const guard = raGuardBlocks(topo, e.path);
    if (guard) {
      why.text = guard;
      continue;
    }
    const vip = hs.find((h) => h.state === 'Active')?.vip;
    return { prefixes: [...new Set(g.map((a) => prefix6(a.addr, 64)))], ll: vip ? parse6(vip)! : ll, router: rd.name, dev: rd, iface: ri };
  }
  return null;
}

export function lpm6(routes: Route6[], ip: bigint, exclude?: Route6): Route6 | undefined {
  let best: Route6 | undefined;
  for (const r of routes) {
    if (r === exclude || r.code === 'L' && r.len === 8 && r.nh[0]?.iface === 'Null0') continue;
    if (!inPrefix6(ip, r.prefix, r.len)) continue;
    if (!best || r.len > best.len || (r.len === best.len && r.ad < best.ad)) best = r;
  }
  return best;
}

function baseRoutes(d: Device, st: DerivedState, s6: State6, dyn: Route6[]): Route6[] {
  const conn: Route6[] = [];
  for (const i of d.interfaces) {
    if (!upAt(st, d, i)) continue;
    for (const a of globalsOf(s6, d, i.name)) {
      const p = prefix6(a.addr, a.len);
      if (a.len < 128 && !conn.some((r) => r.code === 'C' && r.prefix === p && r.len === a.len)) conn.push({ code: 'C', prefix: p, len: a.len, ad: 0, metric: 0, nh: [{ iface: i.name }] });
      conn.push({ code: 'L', prefix: a.addr, len: 128, ad: 0, metric: 0, nh: [{ iface: i.name }] });
    }
  }
  const pool = [...conn, ...dyn];
  const statics: Route6[] = [];
  for (const s of d.ios?.ipv6Routes || []) {
    const p = parse6(s.prefix);
    if (p === null) continue;
    const nh: NH6 = {};
    let ok = false;
    const nhip = parse6(s.nextHop);
    if (s.iface) {
      const i = findIface(d, s.iface);
      ok = s.iface === 'Null0' || (!!i && upAt(st, d, i));
      nh.iface = s.iface;
      if (nhip !== null) nh.ip = nhip;
    } else if (nhip !== null && !isLinkLocal(nhip)) {
      const r = lpm6(pool, nhip);
      ok = !!r && !(r.prefix === prefix6(p, s.len) && r.len === s.len);
      nh.ip = nhip;
    }
    if (!ok) continue;
    statics.push({ code: 'S', prefix: prefix6(p, s.len), len: s.len, ad: s.ad, metric: 0, nh: [nh] });
  }
  // the router that gives a prefix away knows the way to it
  for (const x of s6.pd) if (x.server === d.id) statics.push({ code: 'S', prefix: x.prefix, len: x.len, ad: 1, metric: 0, nh: [{ ip: x.ll, iface: x.serverIf }] });
  const byPrefix = new Map<string, Route6[]>();
  for (const r of [...conn, ...statics, ...dyn]) {
    const k = `${r.prefix}/${r.len}`;
    if (!byPrefix.has(k)) byPrefix.set(k, []);
    byPrefix.get(k)!.push(r);
  }
  const out: Route6[] = [];
  for (const list of byPrefix.values()) {
    const c = list.filter((r) => r.code === 'C' || r.code === 'L');
    if (c.length) {
      out.push(...c);
      continue;
    }
    const minAd = Math.min(...list.map((r) => r.ad));
    const w = list.filter((r) => r.ad === minAd);
    out.push(w.length === 1 ? w[0] : { ...w[0], nh: w.flatMap((r) => r.nh) });
  }
  out.push({ code: 'L', prefix: parse6('ff00::')!, len: 8, ad: 0, metric: 0, nh: [{ iface: 'Null0' }] });
  return out;
}

export function ospf6Proc(d: Device): Ospf6Process | undefined {
  return d.ios?.ospf6?.[0];
}

export function routeText6(r: Route6): string {
  return `${fmt6(r.prefix)}/${r.len}`;
}
