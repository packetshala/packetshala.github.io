// IPv6 operational state: interface addresses (manual, EUI-64, link-local,
// SLAAC from router advertisements), IPv6 routing tables (connected, local,
// static, OSPFv3) and OSPFv3 adjacencies. Cached per topology revision.
import { drMemory, electDr, runningNbrs, runningRid } from './elect';
import type { Device, Iface, Ospf6Process, Packet, Topology } from './types';
import { checkAcl6 } from './acl6';
import { getState, type DerivedState } from './compute';
import { findIface, isHostType, isL3Iface, shortIfName } from './devices';
import { ipToInt } from './ip';
import { key, l2Flood, l3Peers, type L2Hop } from './l2';
import { eui64, fmt6, inPrefix6, isLinkLocal, linkLocalFor, parse6, parseCidr6, prefix6 } from './ip6';

export interface Addr6 {
  addr: bigint;
  len: number;
  type: 'global' | 'link-local';
  origin: 'manual' | 'eui-64' | 'slaac' | 'auto' | 'dhcp';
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
  iface: string;
  dev: string;
  peerIface: string;
}
export interface Ospf6Dev {
  pid: number;
  rid?: string;
  ifaces: Ospf6If[];
  nbrs: Ospf6Nbr[];
  problems: string[];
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
  return !!(i.ipv6?.length || i.ipv6Enable || i.ipv6Autoconfig || i.ospf6);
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
  const s6: State6 = { rev: topo.rev, addrs: new Map(), routes: new Map(), ospf: new Map(), gw: new Map(), slaacFail: new Map(), dhcp: new Map(), dhcpFail: new Map() };
  const devs = Object.values(topo.devices);

  // 1. manual / EUI-64 / link-local addresses
  for (const d of devs) {
    for (const i of d.interfaces) {
      if (!v6Enabled(d, i)) continue;
      const mac = macFor(d, i);
      const list: Addr6[] = [];
      if (isHostType(d.type)) {
        if (d.host!.ipv6Mode === 'static' && d.host!.ipv6) {
          const c = parseCidr6(d.host!.ipv6);
          if (c) list.push({ addr: c.addr, len: c.len, type: 'global', origin: 'manual' });
        }
      } else for (const line of i.ipv6 || []) {
        const a = parseIfAddr(line, mac);
        if (a) list.push(a);
      }
      if (!list.some((a) => a.type === 'link-local')) list.unshift({ addr: linkLocalFor(mac), len: 64, type: 'link-local', origin: 'auto' });
      s6.addrs.set(key(d.id, i.name), list);
    }
  }

  // 2. SLAAC from router advertisements (hosts in auto mode, router "ipv6 address autoconfig")
  const wait: Wait6[] = [];
  for (const d of devs) {
    for (const i of d.interfaces) {
      const auto = isHostType(d.type) ? d.host?.ipv6Mode === 'auto' && hostNic6(d)?.name === i.name : !!i.ipv6Autoconfig && v6Enabled(d, i);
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
      if (isHostType(d.type)) s6.gw.set(d.id, { ip: ra.ll, iface: i.name, from: 'ra', router: ra.router });
    }
  }
  for (const d of devs) {
    if (!isHostType(d.type) || d.host?.ipv6Mode !== 'static') continue;
    const nic = hostNic6(d);
    const g = parse6(d.host.ipv6Gateway);
    if (nic && g !== null) s6.gw.set(d.id, { ip: g, iface: nic.name, from: 'static' });
  }

  // 3. connected + static routes, then OSPFv3
  for (const d of devs) if (d.ios) s6.routes.set(d.id, baseRoutes(d, st, s6, []));
  computeOspf6(topo, st, s6);
  for (const d of devs) {
    if (!d.ios) continue;
    const o = s6.ospf.get(d.id);
    s6.routes.set(d.id, baseRoutes(d, st, s6, o ? ospfRoutes.get(d.id) || [] : []));
  }
  ospfRoutes.clear();
  // 4. DHCPv6 after the routes are known: a relay agent needs them to reach the server
  for (const w of wait) dhcp6(topo, st, s6, w);
  return s6;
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
  ra: RouterAdvert;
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
function dhcp6(topo: Topology, st: DerivedState, s6: State6, w: Wait6) {
  const { d, i, ra } = w;
  const ll = linkLocalOf(s6, d, i.name)!;
  const stateful = !!ra.iface.ndManaged;
  const fail = (t: string) => void s6.dhcpFail.set(d.id, t);
  const ask: Packet = { src: fmt6(ll), dst: 'FF02::1:2', proto: 'udp', sport: 546, dport: 547, ttl: 1, v6: true };
  let server: Device | undefined;
  let sif: Iface | undefined;
  let relay: Device | undefined;
  for (const e of l2Flood(topo, st, d.id, i.name, { srcMac: i.mac, kind: 'bcast' }).endpoints) {
    const rd = topo.devices[e.device];
    const ri = rd && findIface(rd, e.iface);
    if (!ri || !upAt(st, rd, ri) || !(ri.dhcp6Server || ri.dhcp6Relay) || !forwards6(rd)) continue;
    const acl = checkAcl6(rd, ri.acl6In, ask, false);
    if (acl && !acl.permit) {
      fail(`${rd.name}: the IPv6 ACL ${ri.acl6In} on ${shortIfName(ri.name)} drops the DHCPv6 request (UDP 547): ${acl.text}`);
      continue;
    }
    if (ri.dhcp6Server) {
      [server, sif] = [rd, ri];
      break;
    }
    const dst = parse6(ri.dhcp6Relay)!;
    const go = path6(topo, st, s6, rd, dst);
    if ('error' in go) {
      fail(`DHCPv6 relay ${rd.name} cannot reach the server ${ri.dhcp6Relay}: ${go.error}`);
      continue;
    }
    const inIf = go.inIf ?? go.dev.interfaces.find((x) => addrsOf(s6, go.dev, x.name).some((a) => a.addr === dst));
    if (!inIf?.dhcp6Server) {
      fail(`${go.dev.name} received the relayed request on ${inIf ? shortIfName(inIf.name) : 'an interface'} but "ipv6 dhcp server" is not configured there`);
      continue;
    }
    const me = (go.outIf && globalsOf(s6, rd, go.outIf.name)[0]) || globalsOf(s6, rd, ri.name)[0];
    const back = me ? path6(topo, st, s6, go.dev, me.addr) : { error: `${rd.name} has no global IPv6 address towards the server` };
    if ('error' in back) {
      fail(`the DHCPv6 reply does not come back to the relay ${rd.name}: ${back.error}`);
      continue;
    }
    [server, sif, relay] = [go.dev, inIf, rd];
    break;
  }
  if (!server || !sif) {
    if (!s6.dhcpFail.has(d.id)) fail(`${ra.router} sets the ${stateful ? 'managed (M)' : 'other (O)'} flag, but no DHCPv6 server answers on this LAN ("ipv6 dhcp server POOL" or "ipv6 dhcp relay destination" on the interface)`);
    return;
  }
  s6.dhcpFail.delete(d.id);
  const pool = server.ios?.dhcp6Pools?.find((p) => p.name === sif.dhcp6Server);
  if (!pool) return fail(`${server.name}: the DHCPv6 pool "${sif.dhcp6Server}" does not exist`);
  const lease: Lease6 = { host: d.id, iface: i.name, ll, server: server.id, serverIface: sif.name, pool: pool.name, relay: relay?.id, dns: pool.dns || [], domain: pool.domain };
  if (stateful) {
    const c = pool.prefix ? parseCidr6(pool.prefix) : null;
    if (!c) return fail(`${server.name}: the DHCPv6 pool ${pool.name} has no "address prefix", so it can only give DNS information (stateless)`);
    if (!ra.prefixes.some((p) => inPrefix6(p, c.addr, c.len))) return fail(`${server.name}: the prefix ${pool.prefix} of pool ${pool.name} does not belong to this LAN (${ra.prefixes.map((p) => `${fmt6(p)}/64`).join(', ')})`);
    const net = ra.prefixes.find((p) => inPrefix6(p, c.addr, c.len))!;
    lease.addr = net | leaseId(i.mac, pool.name);
    s6.addrs.get(key(d.id, i.name))!.push({ addr: lease.addr, len: 64, type: 'global', origin: 'dhcp' });
  }
  s6.dhcp.set(d.id, lease);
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
    if (!ri || !upAt(st, rd, ri)) continue;
    const g = (s6.addrs.get(key(rd.id, ri.name)) || []).filter((a) => a.type === 'global' && a.len === 64 && a.origin !== 'slaac');
    const ll = linkLocalOf(s6, rd, ri.name);
    if (!g.length || ll === undefined) continue;
    const guard = raGuardBlocks(topo, e.path);
    if (guard) {
      why.text = guard;
      continue;
    }
    return { prefixes: [...new Set(g.map((a) => prefix6(a.addr, 64)))], ll, router: rd.name, dev: rd, iface: ri };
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
      if (!conn.some((r) => r.code === 'C' && r.prefix === p && r.len === a.len)) conn.push({ code: 'C', prefix: p, len: a.len, ad: 0, metric: 0, nh: [{ iface: i.name }] });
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
      ok = !!i && upAt(st, d, i);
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

// ---------------------------------------------------------------------------
// OSPFv3
// ---------------------------------------------------------------------------
const ospfRoutes = new Map<string, Route6[]>();

export function ospf6Cost(i: Iface): number {
  if (i.ospf6Cost) return i.ospf6Cost;
  if (i.kind === 'loopback') return 1;
  return Math.max(1, Math.floor(100000 / Math.max(i.bandwidth, 1)));
}

export function ospf6Proc(d: Device): Ospf6Process | undefined {
  return d.ios?.ospf6?.[0];
}

function computeOspf6(topo: Topology, st: DerivedState, s6: State6) {
  const devs = Object.values(topo.devices).filter((d) => d.ios && (ospf6Proc(d) || d.interfaces.some((i) => i.ospf6)));
  for (const d of devs) {
    const proc = ospf6Proc(d);
    const od: Ospf6Dev = { pid: proc?.pid ?? d.interfaces.find((i) => i.ospf6)!.ospf6!.pid, ifaces: [], nbrs: [], problems: [] };
    s6.ospf.set(d.id, od);
    if (!d.ios!.ipv6Routing) {
      od.problems.push('% OSPFv3: IPv6 routing is not enabled - configure "ipv6 unicast-routing"');
      continue;
    }
    for (const i of d.interfaces) {
      if (!i.ospf6 || !v6Enabled(d, i) || !upAt(st, d, i)) continue;
      const ll = linkLocalOf(s6, d, i.name);
      if (ll === undefined) continue;
      const listed = proc?.passive.includes(i.name);
      const passive = proc?.passiveDefault ? !listed : !!listed;
      od.ifaces.push({
        iface: i.name,
        area: i.ospf6.area,
        cost: ospf6Cost(i),
        passive,
        loopback: i.kind === 'loopback',
        serial: i.kind === 'serial',
        prio: i.ospf6Priority ?? 1,
        hello: i.ospf6Hello ?? 10,
        dead: i.ospf6Dead ?? (i.ospf6Hello ? i.ospf6Hello * 4 : 40),
        ll,
        role: i.kind === 'loopback' ? 'LOOP' : i.kind === 'serial' ? 'P2P' : 'WAIT',
      });
    }
    od.rid = runningRid(topo, d, 'ospf6Run', od.pid, proc?.routerId, () => {
      const pickMax = (l: string[]) => l.sort((a, b) => ipToInt(b) - ipToInt(a))[0];
      const loops = d.interfaces.filter((i) => i.kind === 'loopback' && i.ip && !i.shutdown).map((i) => i.ip!);
      return loops.length ? pickMax(loops) : pickMax(d.interfaces.filter((i) => i.ip && upAt(st, d, i)).map((i) => i.ip!));
    });
    if (!od.rid) od.problems.push('%OSPFv3-4-NORTRID: OSPFv3 process could not pick a router-id, please configure manually ("router-id x.x.x.x" under "ipv6 router ospf")');
  }
  const rids = new Map<string, string>();
  for (const [id, od] of s6.ospf) {
    if (!od.rid) continue;
    if (rids.has(od.rid)) {
      od.problems.push(`%OSPFv3-4-DUP_RTRID: duplicate router-id ${od.rid} also used by ${topo.devices[rids.get(od.rid)!].name}`);
      s6.ospf.get(rids.get(od.rid)!)!.problems.push(`%OSPFv3-4-DUP_RTRID: duplicate router-id ${od.rid} also used by ${topo.devices[id].name}`);
    }
    rids.set(od.rid, id);
  }
  // neighbours
  for (const d of devs) {
    const od = s6.ospf.get(d.id)!;
    if (!od.rid) continue;
    for (const oi of od.ifaces) {
      if (oi.passive || oi.loopback) continue;
      const ifc = findIface(d, oi.iface)!;
      const cands: { dev: Device; iface: string }[] = [];
      if (oi.serial) {
        for (const l of st.byEnd.get(key(d.id, oi.iface)) || []) {
          const e = l.a.device === d.id && l.a.iface === oi.iface ? l.b : l.a;
          if (topo.devices[e.device]) cands.push({ dev: topo.devices[e.device], iface: e.iface });
        }
      } else for (const e of l2Flood(topo, st, d.id, oi.iface, { srcMac: ifc.mac, kind: 'ospf' }).endpoints) cands.push({ dev: topo.devices[e.device], iface: e.iface });
      for (const c of cands) {
        const pod = s6.ospf.get(c.dev.id);
        if (!pod || !pod.rid || c.dev.id === d.id) continue;
        const pi = pod.ifaces.find((x) => x.iface === c.iface);
        if (!pi || pi.passive) continue;
        const tag = `${d.name} ${oi.iface} <-> ${c.dev.name} ${c.iface}`;
        if (oi.area !== pi.area) {
          od.problems.push(`${tag}: OSPFv3 area mismatch (area ${oi.area} vs area ${pi.area})`);
          continue;
        }
        if (oi.hello !== pi.hello || oi.dead !== pi.dead) {
          od.problems.push(`${tag}: OSPFv3 hello/dead timer mismatch (${oi.hello}/${oi.dead} vs ${pi.hello}/${pi.dead})`);
          continue;
        }
        if (od.rid === pod.rid) continue;
        od.nbrs.push({ rid: pod.rid, prio: pi.prio, state: '', ll: pi.ll, iface: oi.iface, dev: c.dev.id, peerIface: c.iface });
      }
    }
  }
  // DR / BDR (elected by priority, then router-id)
  const memory = new Map<Device, NonNullable<Device['runtime']['dr6']>>();
  for (const d of devs) {
    const od = s6.ospf.get(d.id)!;
    runningNbrs(topo, d.runtime.ospf6Run, od.nbrs.length);
    if (!od.rid) continue;
    const mem: NonNullable<Device['runtime']['dr6']> = {};
    memory.set(d, mem);
    for (const oi of od.ifaces) {
      if (oi.loopback || oi.passive) continue;
      const nb = od.nbrs.filter((n) => n.iface === oi.iface);
      if (oi.serial) {
        for (const n of nb) n.state = 'FULL/  -';
        continue;
      }
      const old = d.runtime.dr6?.[oi.iface];
      const parts = [{ rid: od.rid!, prio: oi.prio, self: true, mem: old }, ...nb.map((n) => ({ rid: n.rid, prio: n.prio, self: false, mem: topo.devices[n.dev].runtime.dr6?.[n.peerIface] }))];
      const e = electDr(topo, parts);
      mem[oi.iface] = drMemory(topo, old, oi.dead, e);
      if (e === 'wait') {
        for (const n of nb) n.state = '2WAY/DROTHER';
        continue;
      }
      const { dr, bdr } = e;
      oi.dr = dr?.rid;
      oi.bdr = bdr?.rid;
      oi.role = !nb.length ? 'DR' : dr?.self ? 'DR' : bdr?.self ? 'BDR' : 'DROTHER';
      for (const n of nb) {
        const nRole = dr && n.rid === dr.rid ? 'DR' : bdr && n.rid === bdr.rid ? 'BDR' : 'DROTHER';
        const full = oi.role === 'DR' || oi.role === 'BDR' || nRole !== 'DROTHER';
        n.state = `${full ? 'FULL' : '2WAY'}/${nRole}`;
      }
    }
  }
  if (topo.live)
    for (const d of Object.values(topo.devices)) {
      const m = memory.get(d);
      if (m && Object.keys(m).length) d.runtime.dr6 = m;
      else delete d.runtime.dr6;
      if (!s6.ospf.has(d.id)) delete d.runtime.ospf6Run;
    }
  // SPF
  type Pref = { prefix: bigint; len: number; cost: number; area: number; dev: string };
  const prefixes: Pref[] = [];
  const originators: string[] = [];
  for (const d of devs) {
    const od = s6.ospf.get(d.id)!;
    if (!od.rid) continue;
    for (const oi of od.ifaces)
      for (const a of globalsOf(s6, d, oi.iface)) {
        if (oi.loopback) prefixes.push({ prefix: a.addr, len: 128, cost: oi.cost, area: oi.area, dev: d.id });
        else prefixes.push({ prefix: prefix6(a.addr, a.len), len: a.len, cost: oi.cost, area: oi.area, dev: d.id });
      }
    const proc = ospf6Proc(d);
    if (proc?.defaultOriginate && (proc.defaultAlways || (s6.routes.get(d.id) || []).some((r) => r.len === 0))) originators.push(d.id);
  }
  for (const d of devs) {
    const od = s6.ospf.get(d.id)!;
    if (!od.rid) continue;
    const areas = new Set(od.ifaces.map((i) => i.area));
    const dist = new Map<string, number>([[d.id, 0]]);
    const first = new Map<string, NH6[]>([[d.id, []]]);
    const done = new Set<string>();
    for (;;) {
      let u: string | null = null;
      for (const [k, v] of dist) if (!done.has(k) && (u === null || v < dist.get(u)!)) u = k;
      if (u === null) break;
      done.add(u);
      const uod = s6.ospf.get(u)!;
      for (const n of uod.nbrs) {
        if (!s6.ospf.get(n.dev)?.nbrs.some((x) => x.dev === u && x.peerIface === n.iface)) continue;
        const ui = uod.ifaces.find((x) => x.iface === n.iface)!;
        if (!ui.serial && !ui.dr) continue; // no designated router yet: nobody is FULL
        const nd = dist.get(u)! + ui.cost;
        const hops = u === d.id ? [{ ip: n.ll, iface: n.iface }] : first.get(u)!;
        const cur = dist.get(n.dev);
        if (cur === undefined || nd < cur) {
          dist.set(n.dev, nd);
          first.set(n.dev, hops);
        } else if (nd === cur && !done.has(n.dev)) {
          const merged = [...first.get(n.dev)!];
          for (const h of hops) if (!merged.some((m) => m.ip === h.ip && m.iface === h.iface)) merged.push(h);
          first.set(n.dev, merged);
        }
      }
    }
    const connected = new Set((s6.routes.get(d.id) || []).filter((r) => r.code === 'C' || r.code === 'L').map((r) => `${r.prefix}/${r.len}`));
    const best = new Map<string, Route6>();
    for (const p of prefixes) {
      if (p.dev === d.id) continue;
      const k = `${p.prefix}/${p.len}`;
      if (connected.has(k)) continue;
      const dd = dist.get(p.dev);
      if (dd === undefined) continue;
      const metric = dd + p.cost;
      const cur = best.get(k);
      if (!cur || metric < cur.metric) best.set(k, { code: areas.has(p.area) ? 'O' : 'OI', prefix: p.prefix, len: p.len, ad: 110, metric, nh: [...first.get(p.dev)!] });
      else if (metric === cur.metric) for (const h of first.get(p.dev)!) if (!cur.nh.some((x) => x.ip === h.ip)) cur.nh.push(h);
    }
    if (!originators.includes(d.id)) {
      const reach = originators.filter((o) => dist.has(o)).sort((a, b) => dist.get(a)! - dist.get(b)!);
      if (reach.length) best.set('0/0', { code: 'OE2', prefix: 0n, len: 0, ad: 110, metric: 1, nh: [...first.get(reach[0])!] });
    }
    ospfRoutes.set(d.id, [...best.values()]);
  }
}

export function routeText6(r: Route6): string {
  return `${fmt6(r.prefix)}/${r.len}`;
}
