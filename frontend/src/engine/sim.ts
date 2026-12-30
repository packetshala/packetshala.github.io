// Layer-3 packet simulation: routing decisions, ARP, NAT/PAT, ACLs, firewall
// policy, ICMP errors. Used by ping, traceroute and application checks.
import { VPN_IF, vpnClient, vpnTakes } from './vpnclient';
import { asaCheck, asaSelf } from './asa';
import { inspected, ipsCheck, portAcl, zoneCheck } from './security';
import { ttyOf } from './cables';
import { wanNext } from './wan';
import type { Device, Iface, NatEntry, Packet, SimMsg, SimStep, Topology } from './types';
import { getState, l3Ifaces, lpm, deviceRoutes, type DerivedState } from './compute';
import { addrNear, addrsOf, findIface, hasIp, isHostType, shortIfName } from './devices';
import { broadcastOf, inPrefix, ipToInt, intToIp, isIp, isPrivate, maskToPrefix, networkOf, sameSubnet } from './ip';
import { evalAcl } from './acl';
import { backPath, ifMtu, key, l2Flood, learnAlongPath, type L2Hop } from './l2';
import { entryText } from './acl';
import type { Line } from './talk';
import { dbg, dbgIcmp, dbgIcmpError, dbgIp, ipText, logAcl } from './dbg';
import { netTime } from './time';
import { classfulMask } from './rip';
import { countSa, cryptoMatch, mustBeEncrypted, negotiate, negotiateTunnel } from './ipsec';
import { tunnelFor } from './tunnel';
import { natptOwns, toV6 } from './natpt';
import { glbpPick } from './fhrp';
import { policyFor } from './pbr';
import { runPolicy, servicePolicy, sizeOf, trustPath } from './qos';
import { meets } from './load';
import { IOT_PORT } from './thingkinds';
import { listening } from './sniff';
import { FLOW_PORT, flowEgress, flowIngress } from './netflow';
import { sendPacket6 } from './sim6';
import { describeL2, newMsg, packetMsg, protoLabel, showFlood, showPath, sayer, step, tcpTalk, type SimCtx, type Walk, wrongDevice } from './steps';

export { describeL2, pduOf, protoLabel, step, type SimCtx } from './steps';
export { ifMtu } from './l2';

export interface Delivery extends Walk {
  ok: boolean;
  device?: Device; // device that received the packet
  iface?: string;
  pkt: Packet; // packet as finally received
  reason?: string;
  dropAt?: string;
  icmp?: { from: string; type: 'unreachable' | 'time-exceeded'; delivered: boolean };
  frag?: boolean; // dropped because it needs fragmentation and DF is set
  hops: number;
}

export function newCtx(topo: Topology, commit = true): SimCtx {
  return { topo, st: getState(topo), steps: [], commit, arpMiss: false, lastIngress: new Map() };
}

/** count the frame on every interface it passes (show interfaces) and note damaged links */
export function countFrames(ctx: SimCtx, path: L2Hop[], bytes = 118) {
  const bump = (dev: string, port: string, dir: 'in' | 'out') => {
    const d = ctx.topo.devices[dev];
    if (!d) return;
    const p = ctx.st.phy.get(key(dev, port));
    if (p?.lossEvery) ctx.lossEvery = Math.min(ctx.lossEvery ?? 1000, p.lossEvery);
    if (!ctx.commit) return;
    const all = (d.runtime.ctr = d.runtime.ctr || {});
    const c = (all[port] = all[port] || { in: 0, out: 0, crc: 0, late: 0, coll: 0, lost: 0 });
    const n = ctx.weight ?? 1;
    c[dir] += n;
    const b = dir === 'in' ? 'inB' : 'outB';
    c[b] = (c[b] ?? 0) + n * bytes;
    if (!p?.issue) return;
    // the first frame is damaged, then one in lossEvery
    const every = p.lossEvery ?? 4;
    const k = dir === 'in' ? 'pi' : 'po';
    const sum = (c[k] ?? every - 1) + n;
    c[k] = sum % every;
    const bad = Math.floor(sum / every);
    // duplex mismatch: late collisions on the half-duplex side, CRC errors on the full-duplex side; a bad cable damages both directions
    if (p.issue === 'duplex') {
      if (p.duplex === 'half') {
        if (dir === 'out') (c.late += bad), (c.coll += bad);
      } else if (dir === 'in') c.crc += bad;
    } else if (dir === 'in') c.crc += bad;
  };
  for (const h of path) {
    if (h.inPort) bump(h.device, h.inPort, 'in');
    if (h.outPort) bump(h.device, h.outPort, 'out');
  }
}

/** the frame leaves: switches may change its mark, full lines make it wait or lose it; a running flow notes its way */
export function onTheWire(ctx: SimCtx, path: L2Hop[], pkt: Packet, q?: { path: string[]; at: string }): Packet {
  const p = trustPath(ctx, path, pkt);
  if (!ctx.trace) countFrames(ctx, path, sizeOf(p) + 18);
  path.forEach((h, n) => {
    if (!h.outPort) return;
    const hop = { dev: h.device, iface: h.outPort, pkt: n ? p : pkt, ...(n === 0 && q ? { path: q.path, at: q.at } : {}), police: n === 0 ? (ctx.pol ?? []) : [], ...(n === 0 && ctx.via ? { via: ctx.via } : {}) };
    if (n === 0) ctx.pol = [];
    if (ctx.trace) return void ctx.trace.push(hop);
    const m = ctx.quiet ? undefined : meets(ctx.topo, hop);
    if (!m || (m.loss < 0.001 && m.delay < 0.05)) return;
    ctx.loss = 1 - (1 - (ctx.loss ?? 0)) * (1 - m.loss);
    ctx.delay = (ctx.delay ?? 0) + m.delay;
    if (m.loss > 0.005 || m.delay > 5) step(ctx, ctx.topo.devices[h.device], { kind: 'info', text: `The line behind ${shortIfName(h.outPort)} is full: the packet waits about ${Math.round(m.delay)} ms in the queue${m.loss > 0.005 ? `, and ${Math.round(m.loss * 100)} of 100 packets of this kind are lost` : ''}`, outIface: h.outPort, srcIp: pkt.src, dstIp: pkt.dst, status: 'info' });
  });
  return p;
}

/** all IPs owned by a device (up interfaces) */
export function ownedIps(d: Device, st: DerivedState, vrf?: string): string[] {
  const ifs = l3Ifaces(d, st).filter((i) => vrf === undefined || (i.vrf ?? '') === vrf);
  const ips = ifs.flatMap((i) => addrsOf(i).map((x) => x.ip));
  for (const i of ifs) for (const h of st.hsrp.get(key(d.id, i.name)) || []) if (h.state === 'Active' || h.fwd?.some((f) => f.dev === d.id)) ips.push(h.vip);
  if (d.type === 'internet') for (const h of d.publicHosts || []) ips.push(h.ip);
  return ips;
}

export function deviceOwning(topo: Topology, ip: string): Device | undefined {
  const st = getState(topo);
  return Object.values(topo.devices).find((d) => ownedIps(d, st).includes(ip));
}

/** who has this address: the name shown in the packet flow */
function nameOf(ctx: SimCtx, ip: string): string {
  for (const d of Object.values(ctx.topo.devices)) {
    const host = d.type === 'internet' ? d.publicHosts?.find((h) => h.ip === ip) : undefined;
    if (host) return host.name;
    if (ownedIps(d, ctx.st).includes(ip)) return d.name;
  }
  return ip;
}

interface Egress {
  iface: Iface;
  nextHop: string;
}

/** routing decision on a device */
/** the routing table that counts for a packet: of the device, or of a VRF */
const ribOf = (st: DerivedState, d: Device, vrf: string | undefined) => (vrf ? st.vrfRoutes.get(`${d.id}|${vrf}`) : st.routes.get(d.id)) || [];

function routeLookup(ctx: SimCtx, d: Device, dst: string, vrf?: string): Egress | { error: string; icmp?: boolean } {
  const st = ctx.st;
  if (d.runtime.vpn?.ok) {
    const i = findIface(d, VPN_IF);
    if (i?.ip && vpnTakes(ctx.topo, d, dst) && !l3Ifaces(d, st).some((x) => x !== i && sameSubnet(dst, x.ip!, x.mask!))) return { iface: i, nextHop: dst };
  }
  if (d.host?.pppGw && (d.host.pppoe?.on || d.host.dial?.on)) {
    // a PC with a PPP connection sends everything there that is not in its own network
    const p = d.interfaces.find((i) => ((i.kind === 'dialer' && i.name !== VPN_IF) || i.kind === 'modem') && i.ip && !!st.up.get(key(d.id, i.name))?.proto);
    if (p && !l3Ifaces(d, st).some((i) => i !== p && sameSubnet(dst, i.ip!, i.mask!))) return { iface: p, nextHop: d.host.pppGw };
  }
  if (isHostType(d.type) || d.type === 'ap' || d.type === 'wlc' || d.type === 'switch' || (d.type === 'l3switch' && !deviceRoutes(d))) {
    // host behaviour: own subnet or default gateway
    const ifs = l3Ifaces(d, st);
    if (!ifs.length) {
      const any = d.interfaces.find((i) => i.ip && (isHostType(d.type) || i.kind === 'vlan'));
      if (!any) return { error: `${d.name} has no IP address configured` };
      return { error: `${d.name}: interface ${shortIfName(any.name)} is down (check cable / VLAN / shutdown)` };
    }
    for (const i of ifs) if (sameSubnet(dst, i.ip!, i.mask!)) return { iface: i, nextHop: dst };
    const gw = d.host ? d.host.gateway : (d.ios?.defaultGateway ?? d.apGateway);
    if (!gw) return { error: `${d.name} has no default gateway configured, so it cannot reach ${dst} (a different subnet)` };
    const gi = ifs.find((i) => sameSubnet(gw, i.ip!, i.mask!));
    if (!gi) return { error: `${d.name}: default gateway ${gw} is not inside its own subnet (${ifs[0].ip}/${ifs[0].mask}) - check IP/mask/gateway` };
    return { iface: gi, nextHop: gw };
  }
  if (d.type === 'internet') {
    for (const i of l3Ifaces(d, st)) if (sameSubnet(dst, i.ip!, i.mask!)) return { iface: i, nextHop: dst };
    const li = ctx.lastIngress.get(`${d.id}|${dst}`);
    if (li) return { iface: findIface(d, li.iface)!, nextHop: li.prevHop };
    return { error: `Internet: no route to ${dst}`, icmp: true };
  }
  const routes = ribOf(st, d, vrf);
  const r = lpm(routes, dst);
  if (!r && vrf) return { error: `${d.name}: no route to ${dst} in the routing table of the VRF ${vrf} (show ip route vrf ${vrf})`, icmp: true };
  if (!r) {
    // OSPF routers that have just started wait before they elect a designated router
    const w = Object.values(d.runtime.dr ?? {}).find((x) => x.wait !== undefined && x.wait > netTime(ctx.topo))?.wait;
    const soon = w && st.ospf.get(d.id)?.nbrs.length ? `. OSPF still waits for the election of the designated router: ${Math.ceil((w - netTime(ctx.topo)) / 1000)} seconds to go` : '';
    return { error: `${d.name}: no route to ${dst} in the routing table (and no default route)${soon}`, icmp: true };
  }
  if (r.nh[0]?.iface === 'Null0') return { error: `${d.name}: the best route to ${dst} is ${r.prefix}/${maskBits(r.mask)} to Null0, so the packet is thrown away (no more specific route exists)`, icmp: true };
  if (d.ios?.noIpClassless && r.mask === '0.0.0.0') {
    // classful lookup: a known major network with no matching subnet does not use the default route
    const major = networkOf(dst, classfulMask(dst));
    if (routes.some((x) => x.mask !== '0.0.0.0' && networkOf(x.prefix, classfulMask(x.prefix)) === major))
      return { error: `${d.name}: "no ip classless" - ${dst} is in major network ${major}, which has subnets in the routing table but none matches, so the default route is not used`, icmp: true };
  }
  let nh = r.nh[0];
  let depth = 0;
  let nextHop = nh.ip || dst;
  while (!nh.iface && nh.ip && depth++ < 6) {
    const rr = lpm(routes, nh.ip, r);
    if (!rr) return { error: `${d.name}: next-hop ${nh.ip} is not reachable`, icmp: true };
    nextHop = nh.ip;
    nh = { iface: rr.nh[0].iface, ip: rr.nh[0].ip ?? nh.ip };
    if (rr.code !== 'C') nextHop = rr.nh[0].ip || nextHop;
  }
  if (!nh.iface) return { error: `${d.name}: cannot resolve the exit interface for ${dst}`, icmp: true };
  const iface = findIface(d, nh.iface)!;
  if (r.code === 'C' || r.code === 'L') nextHop = dst;
  return { iface, nextHop: r.code === 'C' ? dst : nextHop };
}

function natInsideToOutside(ctx: SimCtx, d: Device, pkt: Packet, egress: Iface): { pkt: Packet; entry?: NatEntry; error?: string } {
  const ios = d.ios!;
  const rt = d.runtime;
  // static
  const rules = ios.nat.statics.filter((x) => x.proto && x.local === pkt.src && x.proto === pkt.proto && x.lport === pkt.sport);
  if (rules.length) {
    // the same server port may be published twice: the answer leaves through the rule the request came in by
    const out = `${pkt.dst}:${pkt.dport ?? 0}`;
    const fwdRule = rules.find((x) => [...(ctx.pf || []), ...rt.nat].some((e) => !e.static && e.proto === pkt.proto && e.outsideGlobal === out && e.insideGlobal === `${natGlobal(d, x)}:${x.gport}`)) ?? rules[0];
    // answer of a server behind a port forwarding rule
    const gip = natGlobal(d, fwdRule);
    if (gip) return { pkt: { ...pkt, src: gip, sport: fwdRule.gport }, entry: { proto: pkt.proto, insideLocal: `${pkt.src}:${pkt.sport}`, insideGlobal: `${gip}:${fwdRule.gport}`, outsideLocal: `${pkt.dst}:${pkt.dport ?? 0}`, outsideGlobal: `${pkt.dst}:${pkt.dport ?? 0}` } };
  }
  const s = ios.nat.statics.find((x) => !x.proto && x.local === pkt.src);
  if (s) {
    const np = { ...pkt, src: s.global };
    if (ctx.commit && !rt.nat.some((e) => e.static && e.insideLocal === s.local))
      rt.nat.push({ proto: '---', insideLocal: s.local, insideGlobal: s.global, outsideLocal: '---', outsideGlobal: '---', static: true });
    return { pkt: np, entry: { proto: pkt.proto, insideLocal: pkt.src, insideGlobal: s.global, outsideLocal: pkt.dst, outsideGlobal: pkt.dst } };
  }
  // With several "interface ... overload" rules (dual ISP) only the rule for the exit
  // interface applies. (Real IOS uses route-maps with "match interface" for this;
  // PacketShala approximates it by matching the overload interface to the exit interface.)
  const ifaceRules = ios.nat.dynamics.filter((x) => x.iface);
  for (const dyn of ios.nat.dynamics) {
    if (dyn.iface && ifaceRules.length > 1 && dyn.iface !== egress.name) continue;
    const r = evalAcl(ios.acls, dyn.acl, pkt, false);
    if (!r.permit || r.missing) continue;
    // existing translation for this flow
    const lp = `${pkt.src}:${pkt.sport ?? 0}`;
    const existing = [...rt.nat, ...(d.wrouter?.dmz ? (ctx.pf ?? []) : [])].find((e) => !e.static && e.insideLocal === lp && e.proto === pkt.proto && e.outsideGlobal.startsWith(pkt.dst + ':'));
    if (existing) {
      if (ctx.commit) {
        existing.t = netTime(ctx.topo);
        natSeen(d, 'hits', ctx.weight);
      }
      const [gip, gport] = existing.insideGlobal.split(':');
      return { pkt: { ...pkt, src: gip, sport: Number(gport) }, entry: existing };
    }
    const max = ios.natTimeout?.max;
    if (max !== undefined && rt.nat.filter((e) => !e.static).length >= max) return { pkt, error: `${d.name}: the NAT table is full ("ip nat translation max-entries ${max}")` };
    let gip: string | undefined;
    if (dyn.iface) {
      const oi = findIface(d, dyn.iface);
      gip = oi?.ip;
      if (!gip) return { pkt, error: `${d.name}: NAT overload interface ${dyn.iface} has no IP address` };
    } else if (dyn.pool) {
      const pool = ios.nat.pools[dyn.pool];
      if (!pool) return { pkt, error: `${d.name}: NAT pool "${dyn.pool}" is not defined` };
      const used = new Set(rt.nat.filter((e) => !e.static).map((e) => e.insideGlobal.split(':')[0]));
      const mine = rt.nat.find((e) => !e.static && e.insideLocal.split(':')[0] === pkt.src);
      if (mine) gip = mine.insideGlobal.split(':')[0];
      else if (dyn.overload) gip = pool.start;
      else {
        for (let n = ipToInt(pool.start); n <= ipToInt(pool.end); n++) {
          const ip = intToIp(n);
          if (!used.has(ip)) {
            gip = ip;
            break;
          }
        }
      }
      if (!gip) return { pkt, error: `${d.name}: NAT pool "${dyn.pool}" exhausted (no free global address) - use "overload" (PAT) or a larger pool` };
    }
    if (!gip) continue;
    let gport = pkt.sport ?? 0;
    if (dyn.overload || dyn.iface) {
      const taken = rt.nat.some((e) => e.insideGlobal === `${gip}:${gport}` && e.insideLocal !== lp);
      if (taken) gport = ++rt.natPortCounter;
    }
    const entry: NatEntry = { proto: pkt.proto, insideLocal: lp, insideGlobal: `${gip}:${gport}`, outsideLocal: `${pkt.dst}:${pkt.dport ?? pkt.sport ?? 0}`, outsideGlobal: `${pkt.dst}:${pkt.dport ?? pkt.sport ?? 0}` };
    if (ctx.commit) {
      rt.nat.push({ ...entry, t: netTime(ctx.topo), made: netTime(ctx.topo) });
      natSeen(d, 'miss', 1);
      natSeen(d, 'hits', (ctx.weight ?? 1) - 1);
    }
    return { pkt: { ...pkt, src: gip, sport: gport }, entry };
  }
  return { pkt };
}

/** counters of "show ip nat statistics" */
function natSeen(d: Device, k: 'hits' | 'miss', n = 1) {
  (d.runtime.natStat = d.runtime.natStat ?? { hits: 0, miss: 0, expired: 0 })[k] += n;
}
const natCount = new WeakMap<Device, number>();
const natNo = (d: Device) => {
  const n = (natCount.get(d) ?? 0) + 1;
  natCount.set(d, n);
  return n;
};

/** global address of a static NAT rule ("interface ..." uses the address of that interface) */
export function natGlobal(d: Device, s: { global: string; iface?: string }): string | undefined {
  return s.iface ? findIface(d, s.iface)?.ip : s.global;
}

/** a NAT router answers ARP questions for the global addresses of its static rules and pools */
function hasNatAddress(d: Device, ip: string): boolean {
  const nat = d.ios?.nat;
  if (!nat) return false;
  if (nat.statics.some((s) => !s.iface && s.global === ip) || nat.outStatics?.some((s) => s.local === ip)) return true;
  const n = ipToInt(ip);
  return nat.dynamics.some((x) => {
    const p = x.pool ? nat.pools[x.pool] : undefined;
    return !!p && n >= ipToInt(p.start) && n <= ipToInt(p.end);
  });
}

/** "ip nat outside source": a packet from outside gets another source address; undefined = no rule */
function natOutsideSource(ctx: SimCtx, d: Device, pkt: Packet): Packet | { error: string } | undefined {
  const nat = d.ios!.nat;
  const s = nat.outStatics?.find((x) => x.global === pkt.src && (!x.proto || (x.proto === pkt.proto && x.gport === pkt.sport)));
  if (s) {
    if (ctx.commit) natSeen(d, 'hits', ctx.weight);
    return { ...pkt, src: s.local, ...(s.proto ? { sport: s.lport } : {}) };
  }
  for (const r of nat.outDynamics ?? []) {
    const a = evalAcl(d.ios!.acls, r.acl, pkt, false);
    if (!a.permit || a.missing) continue;
    const old = [...d.runtime.nat, ...(ctx.pf ?? [])].find((e) => e.out && e.outsideGlobal === pkt.src);
    if (old) {
      if (ctx.commit) old.t = netTime(ctx.topo);
      return { ...pkt, src: old.outsideLocal };
    }
    const p = nat.pools[r.pool];
    if (!p) return { error: `${d.name}: NAT pool "${r.pool}" is not defined` };
    const used = new Set(d.runtime.nat.map((e) => e.outsideLocal));
    for (let n = ipToInt(p.start); n <= ipToInt(p.end); n++) {
      const ip = intToIp(n);
      if (used.has(ip)) continue;
      const e: NatEntry = { proto: '---', insideGlobal: '---', insideLocal: '---', outsideLocal: ip, outsideGlobal: pkt.src, out: true, t: netTime(ctx.topo), made: netTime(ctx.topo) };
      if (ctx.commit) d.runtime.nat.push(e);
      else (ctx.pf ??= []).push(e);
      if (ctx.commit) natSeen(d, 'miss', 1);
      return { ...pkt, src: ip };
    }
    return { error: `${d.name}: NAT pool "${r.pool}" exhausted (no free outside local address)` };
  }
  return undefined;
}
/** the other direction: the inside hosts use the outside local address */
function natOutsideDest(ctx: SimCtx, d: Device, pkt: Packet): Packet | undefined {
  const s = d.ios!.nat.outStatics?.find((x) => x.local === pkt.dst && (!x.proto || (x.proto === pkt.proto && x.lport === pkt.dport)));
  if (s) return { ...pkt, dst: s.global, ...(s.proto ? { dport: s.gport } : {}) };
  const e = [...d.runtime.nat, ...(ctx.pf ?? [])].find((x) => x.out && x.outsideLocal === pkt.dst);
  if (e && ctx.commit) e.t = netTime(ctx.topo);
  return e ? { ...pkt, dst: e.outsideGlobal } : undefined;
}

function natOutsideToInside(ctx: SimCtx, d: Device, pkt: Packet): Packet | null {
  const ios = d.ios!;
  // an ICMP error has no ports: NAT looks into the packet it is about, and corrects the addresses there too
  const a = pkt.about;
  if (a && a.src === pkt.dst) {
    const f = ios.nat.statics.find((x) => x.proto && x.proto === a.proto && x.gport === a.sport && natGlobal(d, x) === a.src);
    const e = f ? undefined : d.runtime.nat.find((x) => !x.static && x.insideGlobal === `${a.src}:${a.sport ?? 0}` && x.proto === a.proto);
    const [src, sport] = f ? [f.local, f.lport] : e ? e.insideLocal.split(':') : [];
    if (src) return { ...pkt, dst: src, about: { ...a, src, sport: Number(sport) } };
  }
  const f = ios.nat.statics.find((x) => x.proto && x.proto === pkt.proto && x.gport === pkt.dport && natGlobal(d, x) === pkt.dst);
  if (f) {
    const out = `${pkt.src}:${pkt.sport ?? 0}`;
    const entry: NatEntry = { proto: pkt.proto, insideLocal: `${f.local}:${f.lport}`, insideGlobal: `${pkt.dst}:${f.gport}`, outsideLocal: out, outsideGlobal: out };
    (ctx.pf ??= []).push(entry);
    const known = d.runtime.nat.find((e) => e.insideLocal === entry.insideLocal && e.insideGlobal === entry.insideGlobal && e.outsideGlobal === out && e.proto === entry.proto);
    if (ctx.commit && known) known.t = netTime(ctx.topo);
    else if (ctx.commit) d.runtime.nat.push({ ...entry, t: netTime(ctx.topo), made: netTime(ctx.topo) });
    return { ...pkt, dst: f.local, dport: f.lport };
  }
  const s = ios.nat.statics.find((x) => !x.proto && x.global === pkt.dst);
  if (s) return { ...pkt, dst: s.local };
  const e = d.runtime.nat.find((x) => !x.static && x.insideGlobal === `${pkt.dst}:${pkt.dport ?? 0}` && x.proto === pkt.proto);
  if (e) {
    if (ctx.commit) {
      e.t = netTime(ctx.topo);
      natSeen(d, 'hits', ctx.weight);
    }
    const [lip, lport] = e.insideLocal.split(':');
    return { ...pkt, dst: lip, dport: Number(lport) };
  }
  // home router: the DMZ host gets everything that has no other rule
  const dmz = d.wrouter?.dmz;
  if (dmz && !pkt.reply && pkt.dst === findIface(d, 'Internet')?.ip) {
    const out = `${pkt.src}:${pkt.sport ?? 0}`;
    const entry: NatEntry = { proto: pkt.proto, insideLocal: `${dmz}:${pkt.dport ?? 0}`, insideGlobal: `${pkt.dst}:${pkt.dport ?? 0}`, outsideLocal: out, outsideGlobal: out };
    if (ctx.commit) d.runtime.nat.push({ ...entry, t: netTime(ctx.topo), made: netTime(ctx.topo) });
    else (ctx.pf ??= []).push(entry);
    return { ...pkt, dst: dmz };
  }
  return null;
}

export function firewallCheck(d: Device, inIf: Iface | undefined, outIf: Iface, pkt: Packet, real = pkt, vpn = false, count = true): { permit: boolean; text: string } {
  if (d.type !== 'firewall' || !d.firewall) return { permit: true, text: '' };
  const asa = d.ios?.asa;
  if (asa && !d.firewall.rules.length) return inIf ? asaCheck(d, inIf, outIf, pkt, real, vpn, count) : { permit: true, text: 'traffic from the firewall itself' };
  if (pkt.reply) return { permit: true, text: 'stateful inspection: reply to an existing connection permitted' };
  if (pkt.proto === 'icmp' && pkt.icmpType !== 'echo') return { permit: true, text: 'ICMP error permitted' };
  const fz = inIf?.zone || 'self';
  const tz = outIf.zone || 'none';
  for (const r of d.firewall.rules) {
    if (r.fromZone !== 'any' && r.fromZone !== fz) continue;
    if (r.toZone !== 'any' && r.toZone !== tz) continue;
    if (r.src !== 'any' && !cidrMatch(pkt.src, r.src)) continue;
    if (r.dst !== 'any' && !cidrMatch(pkt.dst, r.dst)) continue;
    if (r.proto !== 'any' && r.proto !== pkt.proto) continue;
    if (r.port && pkt.dport !== r.port) continue;
    r.hits++;
    return { permit: r.action === 'permit', text: `firewall rule ${r.id} (${r.fromZone}->${r.toZone} ${r.proto}${r.port ? ' ' + r.port : ''}) ${r.action}` };
  }
  const inLvl = inIf?.securityLevel ?? 0;
  const outLvl = outIf.securityLevel ?? 0;
  if (!inIf) return { permit: true, text: 'traffic from the firewall itself' };
  if (inLvl > outLvl) return { permit: true, text: `default policy: security-level ${inLvl} (${fz}) -> ${outLvl} (${tz}) permitted (higher to lower)` };
  return { permit: false, text: `default policy: security-level ${inLvl} (${fz}) -> ${outLvl} (${tz}) denied (lower/equal to higher needs a rule)` };
}

export function cidrMatch(ip: string, cidr: string): boolean {
  const [n, p] = cidr.split('/');
  if (!isIp(n)) return false;
  const pre = p === undefined ? 32 : Number(p);
  const mask = pre === 0 ? 0 : (0xffffffff << (32 - pre)) >>> 0;
  return ((ipToInt(ip) & mask) >>> 0) === ((ipToInt(n) & mask) >>> 0);
}

/** Resolve the next hop at layer 2 (ARP) and find which L3 interface receives the frame. */
function arpResolve(ctx: SimCtx, d: Device, egress: Iface, nextHop: string): { dev: Device; iface: string; path: L2Hop[] } | { error: string } {
  const outer = ctx.msg;
  try {
    return arpAsk(ctx, d, egress, nextHop);
  } finally {
    ctx.msg = outer;
  }
}

function arpAsk(ctx: SimCtx, d: Device, egress: Iface, nextHop: string): { dev: Device; iface: string; path: L2Hop[] } | { error: string } {
  const { topo, st } = ctx;
  // Frame Relay, PPP: the interface knows its other ends
  const w = wanNext(topo, st, d, egress, nextHop);
  if (w) return w;
  // serial point-to-point: no ARP, frame goes to the other end
  if (egress.kind === 'serial') {
    const ls = st.byEnd.get(key(d.id, egress.name)) || [];
    if (!ls.length) return { error: `${d.name} ${shortIfName(egress.name)}: no cable connected` };
    const l = ls[0];
    const e = l.a.device === d.id ? l.b : l.a;
    const pd = topo.devices[e.device];
    return { dev: pd, iface: e.iface, path: [{ device: d.id, outPort: egress.name, linkId: l.id }, { device: pd.id, inPort: e.iface }] };
  }
  let cached = d.runtime.arp.find((a) => a.ip === nextHop && a.iface === egress.name);
  const myIp = addrNear(egress, nextHop)?.ip ?? egress.ip;
  const fl = l2Flood(topo, st, d.id, egress.name, { srcMac: egress.mac, srcIp: myIp, kind: 'arp', learn: ctx.commit, enforce: ctx.commit });
  let target = fl.endpoints.find((e) => {
    const td = topo.devices[e.device];
    const ti = findIface(td, e.iface);
    if (hasIp(ti, nextHop)) return true;
    return (st.hsrp.get(key(td.id, e.iface)) || []).some((h) => h.state === 'Active' && h.vip === nextHop);
  });
  // GLBP: the active router answers with the virtual MAC address of one of the routers
  const lb = fl.endpoints.flatMap((e) => (st.hsrp.get(key(e.device, e.iface)) || []).filter((h) => h.proto === 'glbp' && h.vip === nextHop).map((h) => ({ e, h })));
  const known = cached && lb[0]?.h.fwd?.find((f) => f.mac === cached!.mac && f.dev);
  if (lb.length && !known) cached = undefined;
  const avg = lb.find((x) => x.h.state === 'Active');
  const turn = known || (avg && glbpPick(avg.h, topo.devices[avg.e.device], avg.e.iface, egress.mac, ctx.commit));
  const answers = target;
  if (turn) target = fl.endpoints.find((e) => e.device === turn.dev) ?? target;
  let proxy = '';
  let noProxy = ''; // router that could answer, but has "no ip proxy-arp"
  // "arp A.B.C.D H.H.H arpa": the router does not ask, it uses this MAC address
  const fixed = d.ios?.arps?.find((a) => a.ip === nextHop);
  if (!target) {
    target = fl.endpoints.find((e) => {
      const ti = findIface(topo.devices[e.device], e.iface);
      return !!ti && addrsOf(ti).some((x) => sameSubnet(nextHop, x.ip, x.mask)) && (hasNatAddress(topo.devices[e.device], nextHop) || natptOwns(topo.devices[e.device], nextHop));
    });
    if (target) proxy = ' (its NAT address)';
  }
  if (!target) {
    // proxy ARP (enabled by default on Cisco routers)
    target = fl.endpoints.find((e) => {
      const td = topo.devices[e.device];
      if (!deviceRoutes(td) || td.type === 'wrouter') return false;
      const ti = findIface(td, e.iface)!;
      if (!ti.ip || addrsOf(ti).some((x) => sameSubnet(nextHop, x.ip, x.mask))) return false;
      if (ti.noProxyArp) {
        noProxy = td.name;
        return false;
      }
      const r = lpm(ctx.st.routes.get(td.id) || [], nextHop);
      return !!r && r.nh[0].iface !== ti.name && !r.code.includes('*');
    });
    if (target) proxy = ' (proxy ARP)';
  }
  if (fixed) {
    const own = fl.endpoints.find((e) => findIface(topo.devices[e.device], e.iface)?.mac === fixed.mac);
    if (!own) return { error: `${d.name}: the static ARP entry says that ${nextHop} is at ${fixed.mac}, but no device on ${shortIfName(egress.name)} has this MAC address` };
    target = own;
  }
  if ((!cached || !target) && !fixed) {
    dbg(ctx, d, 'arp', () => `IP ARP: creating incomplete entry for IP address: ${nextHop} interface ${egress.name}\nIP ARP: sent req src ${myIp ?? '0.0.0.0'} ${egress.mac},\n                 dst ${nextHop} 0000.0000.0000 ${egress.name}`);
    if (!ctx.quiet) {
      ctx.msg = newMsg({ proto: 'ARP', title: `ARP: who has ${nextHop}?`, from: d.name, to: target ? topo.devices[target.device].name : 'nobody answers' });
      const ask = { kind: 'arp' as const, l4: 'arp', op: 'request', text: `ARP request: who has ${nextHop}? Tell ${myIp ?? '?'} (broadcast out ${shortIfName(egress.name)})`, outIface: egress.name, srcIp: myIp, dstIp: nextHop, srcMac: egress.mac, dstMac: 'ffff.ffff.ffff', proto: 'ARP' };
      showFlood(ctx, d, fl, ask, { takes: target ? [target.device] : [], word: 'broadcast', ignore: 'not their IP address' });
    }
    if (!target) {
      // a virtual address whose active router has just gone silent
      const hs = fl.endpoints.flatMap((e) => st.hsrp.get(key(e.device, e.iface)) ?? []).find((h) => h.vip === nextHop && h.silent);
      if (hs) return { error: `${d.name}: nobody answers for the virtual address ${nextHop} at the moment. The active ${hs.proto.toUpperCase()} router is silent; the standby router takes over in ${Math.max(1, Math.ceil((hs.silent! - netTime(topo)) / 1000))} seconds (hold time)` };
      const why = `${fl.drops.length ? ` Frame dropped: ${fl.drops[0].reason}.` : ''}${noProxy ? ` ${noProxy} knows the way but has "no ip proxy-arp", so it does not answer for other networks.` : ''}`;
      return { error: `${d.name}: ARP for ${nextHop} failed - no device answered on ${shortIfName(egress.name)}.${why}` };
    }
    if (deviceRoutes(d) || d.type === 'internet') ctx.arpMiss = true;
  }
  if (!target) return { error: `${d.name}: ARP for ${nextHop} failed` };
  const td = topo.devices[target.device];
  const ti0 = findIface(td, target.iface)!;
  const hs = (st.hsrp.get(key(td.id, target.iface)) || []).find((h) => h.vip === nextHop && h.state === 'Active');
  const ti = turn ? { ...ti0, mac: turn.mac } : hs ? { ...ti0, mac: hs.vmac } : ti0;
  // a static MAC entry that points to the wrong port (or "drop") swallows the frame
  for (const h of target.path) {
    const sw = topo.devices[h.device];
    const s = h.vlan === undefined || !h.outPort ? undefined : sw?.ios?.macStatics?.find((m) => m.mac === ti.mac && m.vlan === h.vlan);
    if (!s) continue;
    const out = st.bundle.get(key(sw.id, h.outPort!)) ?? h.outPort!;
    if (!s.port) return { error: `${sw.name} throws frames for ${ti.mac} away ("mac address-table static ${s.mac} vlan ${s.vlan} drop")` };
    if (s.port !== out) return { error: `${sw.name} has a static MAC entry that sends frames for ${ti.mac} out of ${shortIfName(s.port)}, but ${td.name} is on ${shortIfName(out)}` };
  }
  if (!cached && !fixed)
    showPath(ctx, backPath(st, (turn && answers ? answers : target).path), { l4: 'arp', op: 'reply', srcIp: nextHop, dstIp: myIp, srcMac: ti.mac, dstMac: egress.mac, proto: 'ARP' }, { first: { kind: 'arp', text: `ARP reply${proxy}: ${nextHop} is at ${ti.mac}${turn && answers ? ` (GLBP: ${topo.devices[answers.device].name} gives the clients to its routers in turn, this one goes to ${td.name})` : ''}` }, why: 'it knows this MAC address from the request' });
  if (ctx.commit) {
    const t = netTime(topo);
    if (!fixed) {
      const ent = d.runtime.arp.find((a) => a.ip === nextHop);
      if (ent) Object.assign(ent, { mac: ti.mac, iface: egress.name, ...(cached ? {} : { t }) });
      else d.runtime.arp.push({ ip: nextHop, mac: ti.mac, iface: egress.name, t });
    }
    if (!cached) {
      dbg(ctx, td, 'arp', () => `IP ARP: rcvd req src ${myIp ?? '0.0.0.0'} ${egress.mac}, dst ${nextHop} ${ti.name}\nIP ARP: creating entry for IP address: ${myIp}, hw: ${egress.mac}\nIP ARP: sent rep src ${nextHop} ${ti.mac},\n                 dst ${myIp ?? '0.0.0.0'} ${egress.mac} ${ti.name}`);
      dbg(ctx, d, 'arp', () => `IP ARP: rcvd rep src ${nextHop} ${ti.mac}, dst ${myIp ?? '0.0.0.0'} ${egress.name}`);
    }
    // the device that is asked learns the address of the one that asks
    if (myIp && !fixed) {
      const back = td.runtime.arp.find((a) => a.ip === myIp);
      if (!back) td.runtime.arp.push({ ip: myIp, mac: egress.mac, iface: ti.name, t });
      else if (!cached) Object.assign(back, { mac: egress.mac, iface: ti.name, t });
    }
    learnAlongPath(topo, st, target.path, ti.mac);
  }
  return { dev: td, iface: target.iface, path: target.path };
}

/**
 * Send a packet originating on device `devId`. Simulates hop by hop until the
 * packet is delivered to the device owning pkt.dst, or dropped.
 */
export function sendPacket(ctx: SimCtx, devId: string, pkt: Packet, opts: SendOpts = {}): Delivery {
  const outer = ctx.msg;
  const first = ctx.steps.length;
  if (!ctx.quiet) {
    const d = ctx.topo.devices[devId];
    ctx.msg = packetMsg(pkt, d.type === 'internet' && pkt.src ? nameOf(ctx, pkt.src) : d.name, nameOf(ctx, pkt.dst));
    if (opts.title) ctx.msg.title = opts.title;
  }
  const msg = ctx.msg;
  const r = walk(ctx, devId, pkt, opts);
  ctx.msg = outer;
  return { ...r, msg, range: [first, ctx.steps.length] };
}

interface SendOpts {
  sourceIface?: string;
  noIcmpErrors?: boolean;
  depth?: number;
  title?: string; // name of the message in the packet flow
}

function walk(ctx: SimCtx, devId: string, pkt0: Packet, opts: SendOpts): Omit<Delivery, 'range'> {
  const { topo } = ctx;
  let d = topo.devices[devId];
  let pkt = { ...pkt0 };
  ctx.cur = pkt;
  let inIf: Iface | undefined;
  let hops = 0;
  let fromVpn = false; // just taken out of an IPsec packet
  let beforeNat: Packet | undefined; // this router has just translated the source: errors go to the real sender
  const depth = opts.depth ?? 0;
  const originDev = devId;
  const vrf = () => (inIf ? inIf.vrf : pkt0.vrf);
  let flow: Packet | undefined; // the packet as it came in, for NetFlow
  const fail = (reason: string, icmpType?: 'unreachable' | 'time-exceeded', code?: number): Omit<Delivery, 'range'> => {
    if (flow && ctx.commit) flowIngress(topo, d, inIf, flow, 'Null', undefined, ctx.weight);
    flow = undefined;
    step(ctx, d, { kind: 'drop', text: `DROPPED: ${reason}`, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
    const res: Omit<Delivery, 'range'> = { ok: false, pkt, reason, dropAt: d.id, hops };
    if (icmpType === 'unreachable' && inIf?.noUnreach) return res; // "no ip unreachables"
    if (icmpType && !opts.noIcmpErrors && d.id !== originDev && !(pkt.proto === 'icmp' && pkt.icmpType !== 'echo' && pkt.icmpType !== 'echo-reply')) {
      const about = beforeNat ?? pkt;
      const back = routeLookup(ctx, d, about.src, vrf());
      const srcIp = 'iface' in back ? back.iface.ip : inIf?.ip;
      if (srcIp) {
        dbgIcmpError(ctx, d, about, icmpType, about.src, code);
        const sub = sendPacket(ctx, d.id, { src: srcIp, dst: about.src, proto: 'icmp', icmpType: icmpType, icode: code, ttl: 255, reply: true, vrf: vrf(), about: { proto: about.proto, src: about.src, sport: about.sport } }, { noIcmpErrors: true });
        res.icmp = { from: srcIp, type: icmpType, delivered: sub.ok && sub.device?.id === originDev };
      }
    }
    return res;
  };

  // a loop shows itself by coming back to the same router again and again; a long way with many routers is fine
  const visits = new Map<string, number>();
  const again = () => {
    const n = (visits.get(d.id) ?? 0) + 1;
    visits.set(d.id, n);
    return n <= 20;
  };
  while (hops++ < 255 && again()) {
    const st = ctx.st;
    if (inIf) {
      // ---------------- received on inIf ----------------
      const mine = ownedIps(d, st, inIf.vrf ?? '');
      const isRouter = deviceRoutes(d);
      flow = isRouter && d.ios ? pkt : undefined;
      if (isRouter && d.ios) {
        const plain: Iface = inIf;
        const must = fromVpn ? undefined : mustBeEncrypted(d, plain, pkt);
        if (must) return fail(`%CRYPTO-4-RECVD_PKT_NOT_IPSEC: ${d.name} drops the packet: it matches crypto map ${must.name} ${must.seq}, but it arrived without encryption on ${shortIfName(plain.name)}`);
        const acl = evalAcl(d.ios.acls, fromVpn ? undefined : inIf.aclIn, pkt, ctx.commit);
        if (inIf.aclIn && !acl.missing && !fromVpn) {
          const txt = acl.entry ? `"${entryText(d.ios.acls[inIf.aclIn], acl.entry)}"` : 'implicit "deny any" at the end';
          logAcl(ctx, d, inIf.aclIn, acl.entry, pkt, inIf);
          const seen = acl.permit ? undefined : inspected(d, inIf, undefined, pkt);
          if (!acl.permit && !seen) {
            dbgIp(ctx, d, pkt, () => ipText.denied(pkt, inIf));
            step(ctx, d, { kind: 'acl', text: `Inbound ACL ${inIf.aclIn} on ${shortIfName(inIf.name)} DENIES the packet (${txt})`, inIface: inIf.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: 'drop' });
            return fail(`blocked by inbound ACL ${inIf.aclIn} on ${d.name} ${shortIfName(inIf.name)} (${txt})`, 'unreachable', 13);
          }
          step(ctx, d, { kind: seen ? 'fw' : 'acl', text: seen ? `Firewall (ip inspect ${seen}): answer of a connection from inside, so it may pass the ACL ${inIf.aclIn}` : `Inbound ACL ${inIf.aclIn} on ${shortIfName(inIf.name)} permits (${txt})`, inIface: inIf.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
        }
        const bad = inIf.ipsIn ? ipsCheck(topo, d, inIf, 'in', pkt, ctx.commit) : undefined;
        if (bad) {
          step(ctx, d, { kind: 'fw', text: `IPS: ${bad}`, inIface: inIf.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: 'drop' });
          return fail(`${d.name}: ${bad}`);
        }
        // "ip verify unicast source reachable-via": is the way back to the sender the same interface (rx), or is there a way at all (any)?
        if (inIf.urpf && !fromVpn) {
          const rib = ribOf(ctx.st, d, inIf.vrf);
          const back = lpm(rib, pkt.src);
          const via = back?.nh.some((h) => h.iface === inIf!.name || (!h.iface && h.ip && lpm(rib, h.ip, back)?.nh.some((x) => x.iface === inIf!.name)));
          if (!back || back.mask === '0.0.0.0' ? inIf.urpf === 'any' || !via : inIf.urpf === 'rx' && !via) return fail(`${d.name}: unicast reverse path forwarding drops the packet: the source ${pkt.src} is not reachable ${inIf.urpf === 'rx' ? `through ${shortIfName(inIf.name)}` : 'at all'} (a false source address?)`);
        }
        const qi = runPolicy(ctx, d, inIf, 'in', pkt, inIf);
        if (qi?.drop) return fail(qi.drop);
        if (qi) {
          pkt = qi.pkt;
          ctx.pol?.push(...qi.police);
        }
        if (inIf.nat === 'outside') {
          const np = natOutsideToInside(ctx, d, pkt);
          if (np) {
            const old = pkt;
            dbg(ctx, d, 'ip nat', () => `NAT*: s=${old.src}, d=${old.dst}->${np.dst} [${natNo(d)}]`);
            step(ctx, d, { kind: 'nat', text: `NAT (outside->inside): destination ${pkt.dst}${pkt.dport ? ':' + pkt.dport : ''} translated to ${np.dst}${np.dport ? ':' + np.dport : ''}`, inIface: inIf.name, srcIp: np.src, dstIp: np.dst, dport: np.dport, proto: protoLabel(pkt) });
            pkt = np;
            ctx.cur = pkt;
          }
          const os = d.ios.nat.outStatics?.length || d.ios.nat.outDynamics?.length ? natOutsideSource(ctx, d, pkt) : undefined;
          if (os && 'error' in os) return fail(os.error);
          if (os) {
            const old = pkt;
            dbg(ctx, d, 'ip nat', () => `NAT*: s=${old.src}->${os.src}, d=${old.dst} [${natNo(d)}]`);
            step(ctx, d, { kind: 'nat', text: `NAT (outside->inside): source ${pkt.src} translated to ${os.src} (ip nat outside source)`, inIface: inIf.name, srcIp: os.src, dstIp: os.dst, sport: os.sport, proto: protoLabel(pkt) });
            pkt = os;
            ctx.cur = pkt;
          }
        }
        // NAT between IPv4 and IPv6
        const six = toV6(ctx, d, inIf, pkt);
        if (six && 'error' in six) return fail(six.error);
        if (six) {
          step(ctx, d, { kind: 'nat', text: six.text, inIface: inIf.name, srcIp: six.pkt.src, dstIp: six.pkt.dst, proto: protoLabel(six.pkt) });
          return sendPacket6(ctx, d.id, { ...six.pkt, ttl: pkt.ttl - 1 }) as Omit<Delivery, 'range'>;
        }
      }
      if (d.type === 'internet') {
        if (isPrivate(pkt.src)) {
          return fail(`the Internet drops packets with a private (RFC 1918) source address ${pkt.src}. Private addresses are not routable on the public Internet - configure NAT/PAT on your edge router`);
        }
      }
      if (mine.includes(pkt.dst)) {
        const at = inIf;
        const self = d.ios?.asa && !fromVpn && inIf.zone ? asaSelf(d, inIf, pkt) : undefined;
        if (self) return fail(`${d.name}: ${self}`);
        const z = isRouter && !fromVpn ? zoneCheck(topo, d, inIf, undefined, pkt, ctx.commit) : undefined;
        if (z && !z.permit) return fail(`${d.name}: zone-based firewall: ${z.text}`);
        if (flow && ctx.commit) flowIngress(topo, d, at, flow, 'Local', undefined, ctx.weight);
        dbgIp(ctx, d, pkt, () => ipText.rcvd(pkt, at));
        dbgIcmp(ctx, d, pkt);
        step(ctx, d, { kind: 'deliver', text: `Packet delivered to ${d.name} (${pkt.dst})`, inIface: inIf.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
        return { ok: true, device: d, iface: inIf.name, pkt, hops };
      }
      if (!isRouter && d.type !== 'internet') {
        return fail(`${d.name} received a packet for ${pkt.dst} which is not its address, and it does not route`);
      }
      if (d.type === 'internet' && isPrivate(pkt.dst)) return fail(`destination ${pkt.dst} is a private address - not routable on the Internet`);
      pkt = { ...pkt, ttl: pkt.ttl - 1 };
      ctx.cur = pkt;
      if (pkt.ttl <= 0) {
        const res = fail(`TTL exceeded at ${d.name}: every router takes 1 off, and now it is 0`, 'time-exceeded');
        res.reason = `ttl-exceeded`;
        // in a routing loop the packet can expire at the sender itself: that answer never has to travel
        res.icmp = res.icmp || { from: inIf.ip || '', type: 'time-exceeded', delivered: d.id === originDev };
        res.icmp.from = inIf.ip || res.icmp.from;
        return res;
      }
    } else {
      // originating device
      const mine = ownedIps(d, ctx.st, vrf() ?? '');
      const loop = pkt.dst.startsWith('127.') && isHostType(d.type); // localhost of a PC
      if (mine.includes(pkt.dst) || loop) {
        if (!pkt.src) pkt.src = pkt.dst; // a device that talks to itself
        ctx.cur = pkt;
        step(ctx, d, { kind: 'deliver', text: `${pkt.dst} is a local address of ${d.name}`, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
        return { ok: true, device: d, pkt, hops };
      }
    }

    // ---------------- routing decision ----------------
    // policy based routing: the route-map decides before the routing table
    const map = !d.ios || !deviceRoutes(d) ? undefined : inIf ? inIf.policyMap : d.ios.localPolicy;
    const pol = map ? policyFor(d, ctx.st, map, pkt, ctx.commit) : undefined;
    if (pol) {
      if (pol.dscp !== undefined) pkt = { ...pkt, dscp: pol.dscp };
      ctx.cur = pkt;
      const p = pkt;
      dbg(ctx, d, 'ip policy', () => [`IP: s=${p.src || pol.iface?.ip} (${inIf?.name ?? 'local'}), d=${p.dst}, len ${p.size ?? 100}, FIB policy match`, `IP: s=${p.src || pol.iface?.ip} (${inIf?.name ?? 'local'}), d=${p.dst}${pol.iface ? ` (${pol.iface.name}), g=${pol.nextHop}, len ${p.size ?? 100}, FIB policy routed` : `, len ${p.size ?? 100}, FIB policy rejected - normal forwarding`}`]);
      step(ctx, d, { kind: 'l3', text: pol.text, inIface: inIf?.name, outIface: pol.iface?.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
      if (pol.entry.setIface === 'Null0' && !pol.iface) return fail(`${d.name}: the route-map ${map} sends this packet to Null0`, 'unreachable');
    }
    const eg = pol?.iface ? { iface: pol.iface, nextHop: pol.nextHop! } : routeLookup(ctx, d, pkt.dst, vrf());
    if ('error' in eg) {
      dbgIp(ctx, d, pkt, () => ipText.unroutable(pkt, inIf));
      return fail(eg.error, (eg as { icmp?: boolean }).icmp ? 'unreachable' : undefined);
    }
    const egress = eg.iface;
    if (!ctx.st.up.get(key(d.id, egress.name))?.proto) return fail(`${d.name}: exit interface ${shortIfName(egress.name)} is down`, 'unreachable');
    if (!pkt.src) pkt.src = (opts.sourceIface && findIface(d, opts.sourceIface)?.ip) || egress.ip || '';
    ctx.cur = pkt;
    if (!pkt.src) return fail(`${d.name} has no source IP address on ${shortIfName(egress.name)}`);
    // the broadcast address of a network behind a router
    const far = inIf ? addrsOf(egress).find((x) => maskToPrefix(x.mask) < 31 && broadcastOf(x.ip, x.mask) === pkt.dst) : undefined;
    if (far && !egress.directedBroadcast) return fail(`${pkt.dst} is the broadcast address of ${networkOf(far.ip, far.mask)}/${maskToPrefix(far.mask)}. ${d.name} does not send broadcasts into another network ("no ip directed-broadcast" is the default)`);
    if (pkt.size && pkt.df && pkt.size > ifMtu(egress)) {
      const r = fail(`${d.name}: the packet is ${pkt.size} bytes, the MTU of ${shortIfName(egress.name)} is ${ifMtu(egress)} bytes and the DF bit forbids fragmentation`, 'unreachable', 4);
      return { ...r, frag: true };
    }
    const isRouter = deviceRoutes(d);
    if (isRouter && !pol?.iface) {
      const r = lpm(ribOf(ctx.st, d, vrf()), pkt.dst);
      if (r) step(ctx, d, { kind: 'l3', text: `Route lookup for ${pkt.dst}${vrf() ? ` in the VRF ${vrf()}` : ''}: matched ${r.code} ${r.prefix}/${maskBits(r.mask)} -> ${eg.nextHop === pkt.dst ? 'directly connected' : 'via ' + eg.nextHop}, exit ${shortIfName(egress.name)}`, inIface: inIf?.name, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
    } else if (!inIf && !isRouter) {
      step(ctx, d, { kind: 'l3', text: eg.nextHop === pkt.dst ? `${pkt.dst} is in the local subnet - deliver directly` : `${pkt.dst} is in another subnet - send to default gateway ${eg.nextHop}`, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
    }

    if (isRouter && d.ios) {
      // NAT inside -> outside (only for transit traffic)
      if (inIf && inIf.nat === 'inside' && egress.nat === 'outside') {
        const n = natInsideToOutside(ctx, d, pkt, egress);
        if (n.error) return fail(n.error);
        if (n.pkt.src !== pkt.src || n.pkt.sport !== pkt.sport)
          step(ctx, d, { kind: 'nat', text: `NAT (inside->outside): source ${pkt.src}${pkt.sport ? ':' + pkt.sport : ''} translated to ${n.pkt.src}${n.pkt.sport ? ':' + n.pkt.sport : ''}`, outIface: egress.name, srcIp: n.pkt.src, dstIp: pkt.dst, sport: n.pkt.sport, proto: protoLabel(pkt) });
        else step(ctx, d, { kind: 'nat', text: `No NAT rule matched source ${pkt.src} - forwarded untranslated`, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: 'info' });
        const old = pkt;
        if (n.pkt.src !== pkt.src) dbg(ctx, d, 'ip nat', () => `NAT: s=${old.src}->${n.pkt.src}, d=${old.dst} [${natNo(d)}]`);
        if (n.pkt.src !== pkt.src) beforeNat = pkt;
        pkt = n.pkt;
        ctx.cur = pkt;
        const od = natOutsideDest(ctx, d, pkt);
        if (od) {
          step(ctx, d, { kind: 'nat', text: `NAT (inside->outside): destination ${pkt.dst} translated to ${od.dst} (ip nat outside source)`, outIface: egress.name, srcIp: od.src, dstIp: od.dst, dport: od.dport, proto: protoLabel(pkt) });
          if (eg.nextHop === pkt.dst) eg.nextHop = od.dst;
          pkt = od;
          ctx.cur = pkt;
        }
      }
      if (inIf) {
        const acl = evalAcl(d.ios.acls, egress.aclOut, pkt, ctx.commit);
        if (egress.aclOut && !acl.missing) {
          const txt = acl.entry ? `"${entryText(d.ios.acls[egress.aclOut], acl.entry)}"` : 'implicit "deny any" at the end';
          logAcl(ctx, d, egress.aclOut, acl.entry, pkt, inIf);
          const seen = acl.permit ? undefined : inspected(d, inIf, egress, pkt);
          if (!acl.permit && !seen) {
            dbgIp(ctx, d, pkt, () => ipText.denied(pkt, inIf));
            step(ctx, d, { kind: 'acl', text: `Outbound ACL ${egress.aclOut} on ${shortIfName(egress.name)} DENIES the packet (${txt})`, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: 'drop' });
            return fail(`blocked by outbound ACL ${egress.aclOut} on ${d.name} ${shortIfName(egress.name)} (${txt})`, 'unreachable', 13);
          }
          step(ctx, d, { kind: 'acl', text: `Outbound ACL ${egress.aclOut} on ${shortIfName(egress.name)} permits (${txt})`, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
        }
      }
      const z = d.ios.zones?.length ? zoneCheck(topo, d, inIf, egress, pkt, ctx.commit) : undefined;
      if (z) {
        step(ctx, d, { kind: 'fw', text: `Zone-based firewall: ${z.text}`, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: z.permit ? 'ok' : 'drop' });
        if (!z.permit) return fail(`${d.name}: zone-based firewall: ${z.text}`);
      }
      const out = egress.ipsOut ? ipsCheck(topo, d, egress, 'out', pkt, ctx.commit) : undefined;
      if (out) return fail(`${d.name}: ${out}`);
      const fw = firewallCheck(d, inIf, egress, pkt, beforeNat ?? pkt, fromVpn, ctx.commit);
      if (fw.text) {
        if (!fw.permit) {
          step(ctx, d, { kind: 'fw', text: `Firewall: ${fw.text}`, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: 'drop' });
          return fail(`blocked by firewall ${d.name}: ${fw.text}`);
        }
        step(ctx, d, { kind: 'fw', text: `Firewall: ${fw.text}`, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
      }
    }

    const site = d.wrouter?.blocked && inIf?.name === 'LAN' && pkt.http?.host ? d.wrouter.blocked.find((b) => pkt.http!.host!.toLowerCase().includes(b.toLowerCase())) : undefined;
    if (site) return fail(`${d.name} blocks the website ${pkt.http!.host} (rule "${site}")`);
    const qo = isRouter && d.ios ? runPolicy(ctx, d, egress, 'out', pkt, inIf) : undefined;
    if (qo?.drop) return fail(qo.drop);
    if (qo) {
      pkt = qo.pkt;
      ctx.cur = pkt;
      ctx.pol?.push(...qo.police);
    }
    if (pkt.group !== undefined) pkt = { ...pkt, group: undefined };
    if (isRouter && d.ios && ctx.commit) {
      if (flow) flowIngress(topo, d, inIf, flow, egress.name, eg.nextHop, ctx.weight);
      flowEgress(topo, d, egress, pkt, inIf?.name, eg.nextHop, ctx.weight);
    }
    ctx.via = isRouter && d.ios && ctx.trace ? { inIf: inIf?.name, nh: eg.nextHop, inPkt: flow, egress: egress.name } : undefined;
    flow = undefined;
    fromVpn = false;
    const natted = beforeNat;
    beforeNat = undefined;
    // ---------------- tunnel interface and IPsec: the packet travels inside a new packet ----------------
    if (egress.name === VPN_IF && d.host) {
      const s = topo.devices[d.runtime.vpn!.server!];
      const v = d.runtime.vpn!;
      step(ctx, d, { kind: 'vpn', text: `VPN client: the packet is encrypted and put into a UDP packet to ${v.gw} (port 4500)`, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: 'ESP' });
      const r = sendPacket(ctx, d.id, { src: '', dst: v.gw!, proto: 'udp', sport: 4500, dport: 4500, ttl: 128, inner: pkt, reply: pkt.reply, app: 'IPsec' }, { noIcmpErrors: true, depth: depth + 1 });
      ctx.cur = pkt;
      if (!r.ok || r.device !== s) return fail(`the VPN server ${v.gw} is not reachable any more: ${r.reason ?? 'another device answers'}`);
      if (ctx.commit) Object.assign(v, { pub: r.pkt.src, port: r.pkt.sport ?? 4500 });
      step(ctx, s, { kind: 'vpn', text: `${s.name} decrypts the packet of the VPN client; ${pkt.src} -> ${pkt.dst} goes on`, inIface: v.iface, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
      d = s;
      inIf = findIface(s, v.iface!);
      fromVpn = true;
      continue;
    }
    if (isRouter && d.ios && (egress.kind === 'tunnel' || egress.cryptoMap)) {
      const v = throughTunnel(ctx, d, egress, pkt, depth);
      ctx.cur = pkt;
      if (v && 'error' in v) return fail(v.error);
      if (v) {
        d = v.dev;
        inIf = v.iface;
        fromVpn = v.ipsec;
        continue;
      }
    }

    dbgIp(ctx, d, pkt, () => (inIf ? ipText.forward(pkt, inIf, egress, eg.nextHop) : ipText.sending(pkt, egress)));
    // the packet leaves by the interface it came in: the sender could have used the next hop directly
    if (isRouter && inIf && inIf === egress && egress.kind !== 'serial' && !egress.noRedirects && addrsOf(egress).some((x) => sameSubnet(pkt.src, x.ip, x.mask))) {
      const o = pkt;
      step(ctx, d, { kind: 'info', text: `ICMP redirect to ${o.src}: for ${o.dst} the router ${eg.nextHop} on the same network is the shorter way`, srcIp: egress.ip, dstIp: o.src, proto: 'ICMP redirect', status: 'info' });
      dbg(ctx, d, 'ip icmp', () => `ICMP: redirect sent to ${o.src} for dest ${o.dst}, use gw ${eg.nextHop}`);
    }

    // ---------------- layer 2 ----------------
    const nh = arpResolve(ctx, d, egress, eg.nextHop);
    if ('error' in nh) {
      beforeNat = natted;
      return fail(nh.error, isRouter ? 'unreachable' : undefined);
    }
    const dstMac = findIface(nh.dev, nh.iface)!.mac;
    const pa = portAcl(topo, nh.path, pkt, ctx.commit);
    if (pa) {
      const cut = nh.path.findIndex((h) => h.device === pa.at.id);
      describeL2(ctx, nh.path.slice(0, cut + 1), pkt, egress.mac, dstMac);
      d = pa.at;
      return fail(pa.reason);
    }
    describeL2(ctx, nh.path, pkt, egress.mac, dstMac);
    pkt = onTheWire(ctx, nh.path, pkt, qo && { path: qo.path, at: servicePolicy(d, egress, 'out')!.at.name });
    ctx.cur = pkt;
    d = nh.dev;
    inIf = findIface(d, nh.iface);
    // the Internet remembers where each source came from (return routing)
    if (d.type === 'internet') {
      ctx.lastIngress.set(`${d.id}|${pkt.src}`, { iface: nh.iface, prevHop: egress.ip || '' });
    }
  }
  return fail('hop limit exceeded (routing loop?)');
}

const size = (p: Packet, more: number) => (p.size ? p.size + more : undefined);

/** send a packet through a tunnel interface or a crypto map; undefined: it is not protected and goes out normally */
function throughTunnel(ctx: SimCtx, d: Device, egress: Iface, pkt: Packet, depth: number): { dev: Device; iface: Iface; ipsec: boolean } | { error: string } | undefined {
  const { topo, st } = ctx;
  if (depth > 3) return { error: `${d.name}: too many tunnels inside each other` };
  if (egress.kind === 'tunnel') {
    const t = st.tunnels.get(key(d.id, egress.name));
    if (!t?.src || !t.dst) return { error: `${d.name}: ${egress.name} has no tunnel source or destination` };
    const mode = egress.tunMode ?? 'gre';
    const secure = !!egress.tunProtect || mode === 'ipsec';
    if (t.ike && !t.ike.ok) {
      step(ctx, d, { kind: 'vpn', text: `${shortIfName(egress.name)}: IPsec does not come up: ${t.ike.reason}`, outIface: egress.name, srcIp: t.src, dstIp: t.dst, proto: 'ISAKMP', status: 'drop' });
      return { error: `${d.name} ${shortIfName(egress.name)}: ${t.ike.reason}` };
    }
    step(ctx, d, { kind: 'vpn', text: `${shortIfName(egress.name)}: the packet is put into a new ${mode === 'gre' ? 'GRE ' : ''}packet with the outer addresses ${t.src} -> ${t.dst}${egress.tunKey !== undefined ? `, key ${egress.tunKey}` : ''}${secure ? ` and encrypted (IPsec${t.ike?.transforms ? ': ' + t.ike.transforms.join(', ') : ''})` : ''}`, outIface: egress.name, srcIp: t.src, dstIp: t.dst, proto: secure ? 'ESP' : 'GRE' });
    const r = sendPacket(ctx, d.id, { src: t.src, dst: t.dst, proto: secure ? 'esp' : 'gre', ttl: 255, inner: pkt, key: egress.tunKey, size: size(pkt, 24), reply: pkt.reply }, { noIcmpErrors: true, depth: depth + 1 });
    if (!r.ok) return { error: `the tunnel packet did not reach ${t.dst}: ${r.reason}` };
    const far = r.device!;
    const f = tunnelFor(far, st, r.pkt.src, r.pkt.dst, egress.tunKey, mode);
    if (!f.iface || !far.ios) return { error: `${far.name} throws the tunnel packet away: ${f.why}` };
    if (secure || f.iface.tunProtect) {
      const ike = negotiateTunnel(topo, st, { d, i: egress, ip: t.src }, { d: far, i: f.iface, ip: t.dst });
      if (!ike.ok) return { error: `${far.name} ${shortIfName(f.iface.name)}: ${ike.reason}` };
      if (ctx.commit) {
        const flow = { iface: egress.name, map: `${egress.name}-head-0`, id: mode === 'gre' ? 'gre' : 'ip' };
        countSa(d, { ...flow, peer: t.dst, local: t.src, srcNet: t.src, dstNet: t.dst }, 'sent', ctx.weight ?? 1, { topo, ike });
        countSa(far, { ...flow, iface: f.iface.name, map: `${f.iface.name}-head-0`, peer: t.src, local: t.dst, srcNet: t.dst, dstNet: t.src }, 'recv', ctx.weight ?? 1, { topo, ike });
      }
    }
    step(ctx, far, { kind: 'vpn', text: `${far.name} ${shortIfName(f.iface.name)}: the outer header is removed${secure ? ' and the packet is decrypted' : ''}; the original packet ${pkt.src} -> ${pkt.dst} goes on`, inIface: f.iface.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
    return { dev: far, iface: f.iface, ipsec: false };
  }
  const pc = vpnClient(topo, d, pkt.dst);
  if (pc) {
    const v = pc.runtime.vpn!;
    step(ctx, d, { kind: 'vpn', text: `${pkt.dst} is the VPN client ${pc.name}: the packet is encrypted and sent in a UDP packet to ${v.pub}:${v.port}`, outIface: egress.name, srcIp: egress.ip, dstIp: v.pub, proto: 'ESP' });
    const r = sendPacket(ctx, d.id, { src: egress.ip!, dst: v.pub!, proto: 'udp', sport: 4500, dport: v.port, ttl: 255, inner: pkt, reply: true, app: 'IPsec' }, { noIcmpErrors: true, depth: depth + 1 });
    if (!r.ok || r.device !== pc) return { error: `the VPN client ${pc.name} is not reachable: ${r.reason ?? 'another device has got the packet'}` };
    step(ctx, pc, { kind: 'vpn', text: `VPN client of ${pc.name}: decrypts the packet`, inIface: VPN_IF, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
    return { dev: pc, iface: findIface(pc, VPN_IF)!, ipsec: true };
  }
  const m = cryptoMatch(d, egress, pkt);
  if (!m) return undefined;
  const n = negotiate(topo, st, d, egress, m, pkt);
  const what = `crypto map ${m.name} ${m.seq} on ${shortIfName(egress.name)}`;
  if (!n.ok) {
    step(ctx, d, { kind: 'vpn', text: `The packet matches ACL ${m.acl} (${what}) and must be encrypted, but the VPN does not come up: ${n.reason}`, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: 'ISAKMP', status: 'drop' });
    return { error: `${d.name}: the IPsec VPN to ${m.peer ?? '(no peer)'} does not come up: ${n.reason}` };
  }
  step(ctx, d, { kind: 'vpn', text: `The packet matches ACL ${m.acl} (${what}): it is encrypted (${n.transforms!.join(', ')}) and sent as an ESP packet ${egress.ip} -> ${m.peer}`, outIface: egress.name, srcIp: egress.ip, dstIp: m.peer, proto: 'ESP' });
  const r = sendPacket(ctx, d.id, { src: egress.ip!, dst: m.peer!, proto: 'esp', ttl: 255, inner: pkt, size: size(pkt, 56), reply: pkt.reply }, { noIcmpErrors: true, depth: depth + 1 });
  if (!r.ok) return { error: `the encrypted packet (ESP) did not reach the VPN peer ${m.peer}: ${r.reason}` };
  const far = n.peer!;
  if (ctx.commit) {
    const nets = (x: Device, acl: string | undefined, p: Packet) => {
      const e = evalAcl(x.ios!.acls, acl, p, false).entry;
      const net = (ip: string | undefined, w: string | undefined) => (ip ? `${ip}/${w ? intToIp(~ipToInt(w) >>> 0) : '255.255.255.255'}` : '0.0.0.0/0.0.0.0');
      return { srcNet: net(e?.src, e?.srcWild), dstNet: net(e?.dst, e?.dstWild) };
    };
    countSa(d, { iface: egress.name, map: m.name, id: String(m.seq), peer: m.peer!, local: egress.ip!, ...nets(d, m.acl, pkt) }, 'sent', ctx.weight ?? 1, { topo, ike: n });
    const back = { ...pkt, src: pkt.dst, dst: pkt.src, sport: pkt.dport, dport: pkt.sport };
    countSa(far, { iface: n.peerIf!.name, map: n.peerEntry!.name, id: String(n.peerEntry!.seq), peer: egress.ip!, local: m.peer!, ...nets(far, n.peerEntry!.acl, back) }, 'recv', ctx.weight ?? 1, { topo, ike: n });
  }
  step(ctx, far, { kind: 'vpn', text: `${far.name} checks and decrypts the ESP packet; the original packet ${pkt.src} -> ${pkt.dst} goes on`, inIface: n.peerIf!.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
  return { dev: far, iface: n.peerIf!, ipsec: true };
}

function maskBits(m: string) {
  let n = ipToInt(m);
  let c = 0;
  while (n & 0x80000000) {
    c++;
    n = (n << 1) >>> 0;
  }
  return c;
}

// ---------------------------------------------------------------------------
// High level operations
// ---------------------------------------------------------------------------
/** the answer goes back in the world in which the packet has arrived (after NAT-PT an IPv6 host may answer an IPv4 host) */
export function sendAny(ctx: SimCtx, devId: string, pkt: Packet, title?: string): Delivery {
  return pkt.v6 ? (sendPacket6(ctx, devId, pkt, { title }) as Delivery) : sendPacket(ctx, devId, pkt, { noIcmpErrors: !!title, title });
}

export interface PingResult {
  results: string[]; // '!', '.', 'U', 'M' (needs fragmentation, DF set)
  replyFrom?: string;
  ttl?: number;
  steps: SimStep[];
  reason?: string;
  ok: boolean;
  dstIp: string;
  srcIp?: string;
  unreachableFrom?: string;
  lossy?: boolean; // packets are lost on a damaged link
  delay?: number; // ms that the packet and its answer wait in full queues
  full?: number; // full lines: part of the packets that is lost (0 ... 1)
}

let icmpId = 1;

export interface EchoOpts {
  source?: string;
  ttl?: number;
  commit?: boolean;
  size?: number;
  df?: boolean;
  weight?: number;
  title?: string;
  vrf?: string;
}

const vrfAt = (d: Device, ifn: string | undefined) => (ifn ? findIface(d, ifn)?.vrf : undefined);

export function echoOnce(topo: Topology, srcId: string, dst: string, opts: EchoOpts = {}) {
  const ctx = newCtx(topo, opts.commit ?? true);
  ctx.weight = opts.weight;
  const src = topo.devices[srcId];
  let srcIp = '';
  if (opts.source) {
    const si = isIp(opts.source) ? src.interfaces.find((i) => i.ip === opts.source) : findIface(src, opts.source);
    srcIp = si?.ip || '';
  }
  const id = (icmpId = (icmpId % 60000) + 1);
  const fwd = sendPacket(ctx, srcId, { src: srcIp, dst, proto: 'icmp', icmpType: 'echo', ttl: opts.ttl ?? (isHostType(src.type) ? 128 : 255), sport: id, dport: id, size: opts.size, df: opts.df, vrf: opts.vrf }, { sourceIface: opts.source, title: opts.title });
  if (!fwd.ok) return { ctx, fwd, back: null as Delivery | null };
  const target = fwd.device!;
  if (target.type === 'internet') {
    const h = (target.publicHosts || []).find((x) => x.ip === fwd.pkt.dst);
    if (h && !h.services.includes('icmp')) return { ctx, fwd: { ...fwd, ok: false, reason: `${h.name} does not answer ping` }, back: null };
  }
  const replyTtl = isHostType(target.type) ? 128 : 255;
  const back = sendAny(ctx, target.id, { src: fwd.pkt.dst, dst: fwd.pkt.src, v6: fwd.pkt.v6, vrf: vrfAt(target, fwd.iface), proto: 'icmp', icmpType: 'echo-reply', ttl: replyTtl, sport: fwd.pkt.dport, dport: fwd.pkt.sport, reply: true, size: opts.size, df: opts.df });
  if (back.ok && back.device && back.device.id !== srcId) wrongDevice(ctx, back.device, src, back, back.pkt.dst);
  return { ctx, fwd, back };
}

export function ping(topo: Topology, srcId: string, dst: string, count = 5, opts: { source?: string; size?: number; df?: boolean; vrf?: string } = {}): PingResult {
  const results: string[] = [];
  let steps: SimStep[] = [];
  let reason: string | undefined;
  let replyFrom: string | undefined;
  let ttl: number | undefined;
  let srcIp: string | undefined;
  let unreachableFrom: string | undefined;
  let stable: string | null = null;
  let lossEvery: number | undefined;
  let varies = listening(topo); // somebody looks at every single packet
  let full = 0;
  let delay: number | undefined;
  let sum = 0.5; // full lines: the losses are spread evenly
  const dropped = () => {
    sum += full;
    if (sum < 1) return false;
    sum -= 1;
    return true;
  };
  for (let i = 0; i < count; i++) {
    // a damaged link loses one packet in N
    const lost = (lossEvery !== undefined && (i + 2) % lossEvery === 0) || (full > 0 && dropped());
    if (stable !== null) {
      results.push(stable === '!' && lost ? '.' : stable);
      continue;
    }
    // from the second echo on nothing changes any more: one walk stands for all the others
    const { ctx, fwd, back } = echoOnce(topo, srcId, dst, i === 1 && !varies ? { ...opts, weight: count - 1 } : opts);
    srcIp = srcIp || fwd.pkt.src;
    let r: string;
    if (fwd.ok && back && back.ok && back.device?.id === srcId) {
      r = '!';
      replyFrom = dst;
      ttl = back.pkt.ttl;
      if (i === 0 && ctx.arpMiss) r = '.';
    } else {
      const del = fwd.ok ? back! : fwd;
      if (del.icmp && del.icmp.delivered) {
        r = del.frag ? 'M' : 'U';
        unreachableFrom = del.icmp.from;
      } else r = '.';
      reason = del.reason || 'unknown';
      if (fwd.ok && back && !back.ok) reason = `request reached ${fwd.device?.name} but the reply was lost: ${back.reason}`;
      if (fwd.ok && back && back.ok && back.device?.id !== srcId) reason = `reply was delivered to ${back.device?.name} instead of the source`;
    }
    if (i === 0) steps = ctx.steps;
    if (ctx.lossEvery) lossEvery = ctx.lossEvery;
    if (ctx.varies) varies = true;
    if (ctx.loss) full = ctx.loss;
    if (ctx.delay) delay = ctx.delay;
    // a policer looks at every packet; without one the next packets have the same fate
    if (i >= 1 && (!varies || i > 1000)) stable = r;
    results.push(r === '!' && lost ? '.' : r);
  }
  const ok = results.includes('!');
  if (ok) reason = undefined;
  return { results, replyFrom, ttl, steps, reason, ok, dstIp: dst, srcIp, unreachableFrom, lossy: ok && lossEvery !== undefined, delay, full: full || undefined };
}

/** the times of the answers in ms: on a full line they are long, and every one is different */
export function echoTimes(r: { results: string[]; delay?: number }): number[] {
  const d = r.delay ?? 0;
  return r.results.map((_, k) => (d < 1 ? 0 : Math.max(1, Math.round(d * [1, 0.72, 1.24, 0.9, 1.12, 0.81, 1.05][k % 7]))));
}
/** "0/1/4": what IOS writes behind "round-trip min/avg/max" */
export function minAvgMax(r: { results: string[]; delay?: number }, normal: string): string {
  const t = echoTimes(r).filter((_, k) => r.results[k] === '!');
  if ((r.delay ?? 0) < 1 || !t.length) return normal;
  return `${Math.min(...t)}/${Math.round(t.reduce((a, b) => a + b, 0) / t.length)}/${Math.max(...t)}`;
}
/** why some answers are missing or late */
export const fullLineHint = (r: { full?: number; delay?: number }): string | undefined =>
  r.full && r.full > 0.005 ? `! PacketShala hint: a line on the way is full, so ${Math.round(r.full * 100)} of 100 packets are lost. Look at "show interfaces" (output rate, Total output drops) or "show policy-map interface".` : (r.delay ?? 0) > 20 ? '! PacketShala hint: a line on the way is full: the packets wait in the queue.' : undefined;

export interface TraceHop {
  ttl: number;
  ip?: string;
  name?: string;
  done?: boolean;
}

/** maxHops: 30 is the default maximum TTL of traceroute on Cisco routers (and of tracert on Windows) */
export function traceroute(topo: Topology, srcId: string, dst: string, maxHops = 30, opts: { source?: string; minTtl?: number; vrf?: string } = {}): { hops: TraceHop[]; reached: boolean; steps: SimStep[] } {
  const hops: TraceHop[] = [];
  const steps: SimStep[] = [];
  for (let t = opts.minTtl ?? 1; t <= maxHops; t++) {
    const { ctx, fwd, back } = echoOnce(topo, srcId, dst, { ttl: t, source: opts.source, vrf: opts.vrf, title: `Probe with TTL ${t}` });
    for (const s of ctx.steps) steps.push(s);
    if (fwd.ok) {
      const ok = back && back.ok && back.device?.id === srcId;
      hops.push({ ttl: t, ip: ok ? dst : undefined, name: fwd.device?.name, done: true });
      return { hops, reached: !!ok, steps };
    }
    if (fwd.reason === 'ttl-exceeded' && fwd.icmp) {
      const dev = fwd.dropAt ? topo.devices[fwd.dropAt] : undefined;
      hops.push({ ttl: t, ip: fwd.icmp.delivered ? fwd.icmp.from : undefined, name: dev?.name });
      continue;
    }
    hops.push({ ttl: t, ip: fwd.icmp?.delivered ? fwd.icmp.from : undefined });
    if (t >= 4 && hops.slice(-3).every((h) => !h.ip)) break;
    if (fwd.icmp?.delivered) break;
  }
  return { hops, reached: false, steps };
}

export interface AppResult {
  ok: boolean;
  srcSeen?: string;
  reason?: string;
  device?: Device;
  steps: SimStep[];
  ask?: SimMsg; // the message with the question of the program
  answer?: SimMsg; // and with its answer
  say?: (lines: Line[]) => void; // more messages in this connection
}

export function appRequest(topo: Topology, srcId: string, dst: string, proto: 'tcp' | 'udp', dport: number, app: string, opts: { source?: string; commit?: boolean; http?: Packet['http'] } = {}): AppResult {
  const ctx = newCtx(topo, opts.commit ?? true);
  const src = topo.devices[srcId];
  let srcIp = '';
  if (opts.source) srcIp = (isIp(opts.source) ? opts.source : findIface(src, opts.source)?.ip) || '';
  const sport = 49152 + Math.floor(Math.random() * 1000);
  const tcp = proto === 'tcp';
  const fwd = sendPacket(ctx, srcId, { src: srcIp, dst, proto, sport, dport, ttl: 128, app, http: opts.http, flags: tcp ? 'SYN' : undefined });
  if (!fwd.ok) return { ok: false, reason: fwd.reason, steps: ctx.steps, ask: fwd.msg };
  const target = fwd.device!;
  const listening = serviceListening(target, proto, fwd.pkt.dport ?? dport, fwd.pkt.dst); // port forwarding may have changed the port
  const answer: Packet = { src: fwd.pkt.dst, dst: fwd.pkt.src, proto, sport: fwd.pkt.dport, dport: fwd.pkt.sport, ttl: 128, app, reply: true, v6: fwd.pkt.v6, vrf: vrfAt(target, fwd.iface) };
  if (!listening.ok) {
    step(ctx, target, { kind: 'drop', text: listening.reason!, status: 'drop', srcIp: fwd.pkt.src, dstIp: fwd.pkt.dst, proto: protoLabel(fwd.pkt), msg: fwd.msg });
    if (tcp) sendAny(ctx, target.id, { ...answer, flags: 'RST, ACK' });
    else {
      // nothing listens on a UDP port: ICMP port unreachable (only shown: it opens no translations)
      ctx.commit = false;
      sendAny(ctx, target.id, { src: answer.src, dst: answer.dst, v6: answer.v6, proto: 'icmp', icmpType: 'unreachable', icode: 3, ttl: 128, reply: true }, 'ICMP port unreachable');
    }
    return { ok: false, reason: listening.reason, device: target, steps: ctx.steps, ask: fwd.msg };
  }
  const back = sendAny(ctx, target.id, { ...answer, flags: tcp ? 'SYN, ACK' : undefined });
  if (back.ok && back.device && back.device.id !== srcId) wrongDevice(ctx, back.device, src, back, back.pkt.dst);
  if (!back.ok || back.device?.id !== srcId) return { ok: false, reason: `request reached ${target.name} but the reply was lost: ${back.reason || 'delivered to wrong device'}`, device: target, steps: ctx.steps, ask: fwd.msg };
  return { ok: true, device: target, steps: ctx.steps, srcSeen: fwd.pkt.src, say: sayer(ctx, fwd, back, app, tcp), ...(tcp ? tcpTalk(ctx, fwd, back, app) : { ask: fwd.msg, answer: back.msg }) };
}

export function serviceListening(d: Device, proto: string, port: number, ip: string): { ok: boolean; reason?: string } {
  const no = (r: string) => ({ ok: false, reason: r });
  if (d.type === 'internet') {
    const h = (d.publicHosts || []).find((x) => x.ip === ip);
    if (!h) return no(`${ip}: connection refused`);
    if (port === 53 && h.services.includes('dns')) return { ok: true };
    if ((port === 80 || port === 443) && h.services.includes('http')) return { ok: true };
    return no(`${h.name} (${ip}) does not offer service on ${proto}/${port}`);
  }
  if (d.ctl && proto === 'tcp' && (port === 80 || port === 443)) return { ok: true };
  if (d.host?.soft?.on && (port >= 16384 || port === 2000)) return { ok: true }; // phone program
  if (port === 162 && proto === 'udp' && isHostType(d.type)) return { ok: true }; // SNMP traps: every PC can show them
  if (proto === 'udp' && isHostType(d.type) && d.host && port === (d.host.flowPort ?? FLOW_PORT)) return { ok: true }; // NetFlow collector
  if (d.wlc && proto === 'udp' && (port === 5246 || port === 5247)) return ip === d.interfaces.find((i) => i.name === 'management')?.ip ? { ok: true } : no(`${d.name}: only the management address answers access points`);
  if (proto === 'tcp' && port === IOT_PORT && (d.wrouter || d.type === 'server')) return d.iot?.on ? { ok: true } : no(`${d.name}: no IoT service runs here`);
  if (d.wrouter && proto === 'tcp' && (port === 80 || port === 443)) return ip === d.wrouter.lanIp || d.wrouter.remote ? { ok: true } : no(`${d.name}: the settings page is only for the LAN (Remote Management is off)`);
  if (d.services) {
    const s = d.services;
    const map: Record<number, boolean> = { 53: s.dns.enabled, 80: s.http.enabled, 443: s.http.enabled && s.http.https, 21: s.ftp.enabled, 69: s.tftp.enabled, 123: s.ntp.enabled, 514: s.syslog.enabled, 67: s.dhcp.enabled, 22: !!s.ssh?.enabled, 49: !!s.aaa?.enabled, 1645: !!s.aaa?.enabled, 1812: !!s.aaa?.enabled, 25: !!s.mail?.enabled, 110: !!s.mail?.enabled };
    if (map[port]) return { ok: true };
    return no(`${d.name}: no service listening on ${proto.toUpperCase()} port ${port} (service disabled)`);
  }
  if (d.ios) {
    if (port === 22 || port === 23) {
      const v = d.ios.lineVty;
      if (v.transport === 'none') return no(`${d.name}: VTY lines do not accept remote connections (transport input none)`);
      if (port === 22 && v.transport === 'telnet') return no(`${d.name}: connection refused - VTY lines accept only Telnet (transport input telnet)`);
      if (port === 23 && v.transport === 'ssh') return no(`${d.name}: connection refused - VTY lines accept only SSH (transport input ssh)`);
      if (port === 22 && !d.ios.rsaBits) return no(`${d.name}: connection refused - SSH is not enabled (no RSA keys; use "crypto key generate rsa")`);
      return { ok: true };
    }
    if (proto === 'tcp' && ttyOf(d).some((x) => x.no === port - 2000)) return { ok: true }; // terminal server
    if (port === 67 && d.ios.dhcpPools.length) return { ok: true };
    if (d.ios.tel?.on && (port === 69 || port === (d.ios.tel.port ?? 2000) || port === 1720)) return { ok: true }; // call manager for IP phones
    if (port === 53 && d.ios.extraLines.includes('ip dns server')) return { ok: true };
    if (port === 123 && (d.ios.ntp?.master || d.ios.ntpServers.length)) return { ok: true };
    if (port === 161) return d.ios.snmpCommunities.length || d.ios.snmp?.users?.length ? { ok: true } : no(`${d.name}: no SNMP agent runs ("snmp-server community NAME ro" starts it)`);
    if ((port === 80 && d.ios.http) || (port === 443 && d.ios.https)) return { ok: true };
    return no(`${d.name}: connection refused on port ${port}`);
  }
  if (d.type === 'ipphone' && (port >= 16384 || port === 2000)) return { ok: true }; // voice (RTP) and its call manager
  return no(`${d.name}: connection refused`);
}

export function networkForIp(ip: string, mask: string) {
  return networkOf(ip, mask);
}
export { inPrefix };
