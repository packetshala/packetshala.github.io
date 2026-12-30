// IPv6 packet simulation: routing decisions, Neighbor Discovery (NDP),
// hop limit, firewall policy. Used by IPv6 ping and traceroute.
import { listening } from './sniff';
import { runPolicy, servicePolicy } from './qos';
import { dbg } from './dbg';
import { netTime } from './time';
import type { Device, Iface, Packet, SimStep, Topology } from './types';
import { getState, type DerivedState } from './compute';
import { findIface, isHostType, shortIfName } from './devices';
import { backPath, key, l2Flood, learnAlongPath, type L2Hop } from './l2';
import { firewallCheck, newCtx, sendAny, sendPacket, serviceListening, type AppResult, onTheWire } from './sim';
import { toV4 } from './natpt';
import { outerProto, tunnelFor } from './tunnel';
import { intToIp } from './ip';
import { mtu6 } from './routing6';
import { describeL2, newMsg, packetMsg, protoLabel, showFlood, showPath, sayer, step, tcpTalk, type SimCtx, type Walk, wrongDevice } from './steps';
import { checkAcl6 } from './acl6';
import { addrsOf, forwards6, getState6, globalsOf, hostNic6, linkLocalOf, lpm6, upAt, v6Enabled, type State6 } from './compute6';
import { fmt6, inPrefix6, isLinkLocal, mcastMac, parse6, solicitedNode } from './ip6';

export interface Delivery6 extends Walk {
  ok: boolean;
  device?: Device;
  pkt: Packet;
  reason?: string;
  dropAt?: string;
  timeExceededFrom?: string;
  hops: number;
  tooBig?: number; // dropped: larger than the MTU of a link
}

function owns(s6: State6, st: DerivedState, d: Device, ip: bigint): boolean {
  for (const i of d.interfaces) if (upAt(st, d, i) && addrsOf(s6, d, i.name).some((a) => a.addr === ip)) return true;
  return false;
}

/** source address to use towards dst out of an interface */
export function pickSource(s6: State6, d: Device, ifn: string, dst: bigint): bigint | undefined {
  if (isLinkLocal(dst)) return linkLocalOf(s6, d, ifn);
  const g = globalsOf(s6, d, ifn);
  return (g.find((a) => inPrefix6(dst, a.addr, a.len)) || g[0])?.addr ?? linkLocalOf(s6, d, ifn);
}

type Egress = { iface: Iface; nextHop: bigint } | { error: string };

function route6(ctx: SimCtx, s6: State6, d: Device, dst: bigint, src?: bigint): Egress {
  const st = ctx.st;
  if (!forwards6(d) && !isHostType(d.type) && !d.ios) return { error: `${d.name} does not support IPv6 in PacketShala` };
  if (isHostType(d.type) || !forwards6(d)) {
    // host behaviour: on-link prefix, link-local, or default router
    const ifs = isHostType(d.type) ? [hostNic6(d)].filter((x): x is Iface => !!x) : d.interfaces.filter((i) => v6Enabled(d, i));
    const up = ifs.filter((i) => upAt(st, d, i));
    if (!ifs.length) return { error: `${d.name} has no IPv6 configured${isHostType(d.type) ? ' (set IPv6 to Static or Automatic in its Config tab)' : ' (no interface has an IPv6 address)'}` };
    if (!up.length) return { error: `${d.name}: the IPv6 interface is down (check cable / shutdown)` };
    if (isLinkLocal(dst)) {
      const via = src !== undefined ? up.find((i) => addrsOf(s6, d, i.name).some((a) => a.addr === src)) : undefined;
      return { iface: via || up[0], nextHop: dst };
    }
    for (const i of up) for (const a of globalsOf(s6, d, i.name)) if (inPrefix6(dst, a.addr, a.len)) return { iface: i, nextHop: dst };
    if (isHostType(d.type)) {
      const gw = s6.gw.get(d.id);
      if (!gw) {
        const why = d.host?.ipv6Mode === 'auto' ? s6.slaacFail.get(d.id) || 'no router advertisement received' : 'no IPv6 default gateway configured';
        return { error: `${d.name}: ${fmt6(dst)} is not on the local IPv6 prefix and there is no default router (${why})` };
      }
      const gi = findIface(d, gw.iface)!;
      return { iface: gi, nextHop: gw.ip };
    }
    // router without "ipv6 unicast-routing": uses its static routes for its own traffic only
  }
  const routes = s6.routes.get(d.id) || [];
  const r = lpm6(routes, dst);
  if (!r) return { error: `${d.name}: no IPv6 route to ${fmt6(dst)} (check "show ipv6 route")` };
  let nh = r.nh[0];
  let nextHop = nh.ip ?? dst;
  let depth = 0;
  while (!nh.iface && nh.ip !== undefined && depth++ < 6) {
    const rr = lpm6(routes, nh.ip, r);
    if (!rr) return { error: `${d.name}: IPv6 next hop ${fmt6(nh.ip)} is not reachable` };
    nextHop = nh.ip;
    nh = { iface: rr.nh[0].iface, ip: rr.nh[0].ip ?? nh.ip };
    if (rr.code !== 'C') nextHop = rr.nh[0].ip ?? nextHop;
  }
  if (nh.iface === 'Null0') return { error: `${d.name}: the best route to ${fmt6(dst)} is ${fmt6(r.prefix)}/${r.len} to Null0, so the packet is thrown away (no more specific route exists)` };
  if (!nh.iface) return { error: `${d.name}: cannot resolve the exit interface for ${fmt6(dst)}` };
  const iface = findIface(d, nh.iface)!;
  if (r.code === 'C' || r.code === 'L') nextHop = dst;
  return { iface, nextHop };
}

type Neighbor = { dev: Device; iface: string; path: L2Hop[]; mac: string } | { error: string };

/** Neighbor Discovery: NS to the solicited-node group, NA back. Returns who receives the frame. */
function ndResolve(ctx: SimCtx, s6: State6, d: Device, egress: Iface, nextHop: bigint, src: bigint | undefined): Neighbor {
  const outer = ctx.msg;
  try {
    return ndAsk(ctx, s6, d, egress, nextHop, src);
  } finally {
    ctx.msg = outer;
  }
}

function ndAsk(ctx: SimCtx, s6: State6, d: Device, egress: Iface, nextHop: bigint, src: bigint | undefined): Neighbor {
  const { topo, st } = ctx;
  if (egress.kind === 'serial') {
    const l = (st.byEnd.get(key(d.id, egress.name)) || [])[0];
    if (!l) return { error: `${d.name} ${shortIfName(egress.name)}: no cable connected` };
    const e = l.a.device === d.id ? l.b : l.a;
    const pd = topo.devices[e.device];
    if (!owns(s6, st, pd, nextHop) && !forwards6(pd)) return { error: `${pd.name} does not own ${fmt6(nextHop)}` };
    return { dev: pd, iface: e.iface, path: [{ device: d.id, outPort: egress.name, linkId: l.id }, { device: pd.id, inPort: e.iface }], mac: '' };
  }
  // a packet that is only passed on: the solicitation comes from the address of the exit interface (RFC 4861, 7.2.2)
  const own = s6.addrs.get(key(d.id, egress.name)) || [];
  if (src !== undefined && own.length && !own.some((a) => a.addr === src)) src = (own.find((a) => a.type === 'link-local') ?? own[0]).addr;
  const nhs = fmt6(nextHop);
  // "ipv6 neighbor ADDRESS IF MAC": the router does not ask
  const fixed = d.ios?.nd6?.find((a) => a.ip === nhs && a.iface === egress.name);
  const cached = fixed ?? (d.runtime.nd || []).find((a) => a.ip === nhs && a.iface === egress.name);
  const fl = l2Flood(topo, st, d.id, egress.name, { srcMac: egress.mac, kind: 'data', learn: ctx.commit });
  if (fixed) {
    const own = fl.endpoints.find((e) => findIface(topo.devices[e.device], e.iface)?.mac === fixed.mac);
    if (!own) return { error: `${d.name}: the static neighbour entry says that ${nhs} is at ${fixed.mac}, but no device on ${shortIfName(egress.name)} has this MAC address` };
    return { dev: topo.devices[own.device], iface: own.iface, path: own.path, mac: fixed.mac };
  }
  const target = fl.endpoints.find((e) => {
    const td = topo.devices[e.device];
    return (s6.addrs.get(key(td.id, e.iface)) || []).some((a) => a.addr === nextHop) && upAt(st, td, findIface(td, e.iface)!);
  });
  const sn = solicitedNode(nextHop);
  if (!cached || !target) {
    if (!ctx.quiet) {
      ctx.msg = newMsg({ proto: 'NDP', title: `NDP: who has ${nhs}?`, from: d.name, to: target ? topo.devices[target.device].name : 'nobody answers' });
      const ask = { kind: 'ndp' as const, l4: 'ndp', op: 'request', v6: true, text: `NDP Neighbor Solicitation: who has ${nhs}? (ICMPv6 type 135 to solicited-node group ${fmt6(sn)} out ${shortIfName(egress.name)})`, outIface: egress.name, srcIp: src !== undefined ? fmt6(src) : undefined, dstIp: fmt6(sn), srcMac: egress.mac, dstMac: mcastMac(sn), proto: 'ICMPv6 NS', icmpType: 'neighbor-solicitation' };
      showFlood(ctx, d, fl, ask, { takes: target ? [target.device] : [], word: 'multicast', ignore: 'their network card does not listen to this group' });
    }
    if (!target) {
      const why = fl.drops.length ? ` Frame dropped: ${fl.drops[0].reason}.` : '';
      return { error: `${d.name}: Neighbor Discovery for ${nhs} failed - no device answered on ${shortIfName(egress.name)}.${why}` };
    }
  }
  const td = topo.devices[target.device];
  const ti0 = findIface(td, target.iface)!;
  const vip = (st.hsrp.get(key(td.id, target.iface)) ?? []).find((h) => h.v6 && h.vip === nhs && h.state === 'Active');
  const ti = vip ? { ...ti0, mac: vip.vmac } : ti0;
  const ns = checkAcl6(td, ti.acl6In, { src: src !== undefined ? fmt6(src) : '::', dst: fmt6(sn), proto: 'icmp', icmpType: 'nd-ns', ttl: 255, v6: true }, false);
  const na = checkAcl6(d, egress.acl6In, { src: nhs, dst: src !== undefined ? fmt6(src) : '::', proto: 'icmp', icmpType: 'nd-na', ttl: 255, v6: true }, false);
  if ((ns && !ns.permit) || (na && !na.permit)) {
    const [w, i, r] = ns && !ns.permit ? [td, ti, ns] : [d, egress, na!];
    return { error: `${w.name}: the IPv6 ACL ${i.acl6In} on ${shortIfName(i.name)} also blocks Neighbor Discovery (${r.text}) - put "permit icmp any any nd-na" and "permit icmp any any nd-ns" before that line` };
  }
  if (!cached)
    showPath(ctx, backPath(st, target.path), { l4: 'ndp', op: 'reply', v6: true, srcIp: nhs, dstIp: src !== undefined ? fmt6(src) : undefined, srcMac: ti.mac, dstMac: egress.mac, proto: 'ICMPv6 NA', icmpType: 'neighbor-advertisement' }, { first: { kind: 'ndp', text: `NDP Neighbor Advertisement: ${nhs} is at ${ti.mac} (ICMPv6 type 136)` }, why: 'it knows this MAC address from the question' });
  if (ctx.commit) {
    d.runtime.nd = d.runtime.nd || [];
    const ent = d.runtime.nd.find((a) => a.ip === nhs);
    const t = netTime(topo);
    if (ent) Object.assign(ent, { mac: ti.mac, iface: egress.name, ...(cached ? {} : { t }) });
    else d.runtime.nd.push({ ip: nhs, mac: ti.mac, iface: egress.name, t });
    if (!cached) {
      dbg(ctx, d, 'ipv6 nd', () => [`ICMPv6-ND: DELETE -> INCMP: ${nhs}`, `ICMPv6-ND: Sending NS for ${nhs} on ${egress.name}`, `ICMPv6-ND: Received NA for ${nhs} on ${egress.name} from ${nhs}`, `ICMPv6-ND: Neighbour ${nhs} on ${egress.name} : LLA ${ti.mac}`, `ICMPv6-ND: INCMP -> REACH: ${nhs}`]);
      dbg(ctx, td, 'ipv6 nd', () => [`ICMPv6-ND: Received NS for ${nhs} on ${ti.name} from ${src !== undefined ? fmt6(src) : '::'}`, `ICMPv6-ND: Sending NA for ${nhs} on ${ti.name}`]);
    }
    if (src !== undefined) {
      td.runtime.nd = td.runtime.nd || [];
      const ss = fmt6(src);
      if (!td.runtime.nd.some((a) => a.ip === ss)) td.runtime.nd.push({ ip: ss, mac: egress.mac, iface: ti.name, t });
    }
    learnAlongPath(topo, st, target.path, ti.mac);
  }
  return { dev: td, iface: target.iface, path: target.path, mac: ti.mac };
}

interface Send6Opts {
  sourceIface?: string;
  title?: string; // name of the message in the packet flow
}

export function sendPacket6(ctx: SimCtx, devId: string, pkt0: Packet, opts: Send6Opts = {}): Delivery6 {
  const { topo } = ctx;
  const outer = ctx.msg;
  const first = ctx.steps.length;
  const s6 = getState6(topo);
  if (!ctx.quiet) {
    const dst = parse6(pkt0.dst)!;
    ctx.msg = packetMsg({ ...pkt0, v6: true }, topo.devices[devId].name, Object.values(topo.devices).find((d) => owns(s6, ctx.st, d, dst))?.name ?? pkt0.dst);
    if (opts.title) ctx.msg.title = opts.title;
  }
  const msg = ctx.msg;
  const r = walk6(ctx, s6, devId, pkt0, opts);
  ctx.msg = outer;
  return { ...r, msg, range: [first, ctx.steps.length] };
}

function walk6(ctx: SimCtx, s6: State6, devId: string, pkt0: Packet, opts: Send6Opts): Omit<Delivery6, 'range'> {
  const { topo } = ctx;
  let d = topo.devices[devId];
  let pkt: Packet = { ...pkt0, v6: true };
  ctx.cur = pkt;
  let inIf: Iface | undefined;
  let hops = 0;
  const dst = parse6(pkt.dst)!;
  const fail = (reason: string): Omit<Delivery6, 'range'> => {
    step(ctx, d, { kind: 'drop', text: `DROPPED: ${reason}`, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
    return { ok: false, pkt, reason, dropAt: d.id, hops };
  };
  const visits = new Map<string, number>();
  const again = () => {
    const n = (visits.get(d.id) ?? 0) + 1;
    visits.set(d.id, n);
    return n <= 20;
  };
  while (hops++ < 255 && again()) {
    const st = ctx.st;
    if (inIf) {
      if (inIf.acl6In) {
        const a = checkAcl6(d, inIf.acl6In, pkt, ctx.commit);
        if (a) {
          step(ctx, d, { kind: 'acl', text: `Inbound IPv6 ACL ${inIf.acl6In} on ${shortIfName(inIf.name)} ${a.permit ? 'permits' : 'DENIES the packet'} (${a.text})`, inIface: inIf.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: a.permit ? 'ok' : 'drop' });
          if (!a.permit) return fail(`blocked by the inbound IPv6 ACL ${inIf.acl6In} on ${d.name} ${shortIfName(inIf.name)} (${a.text})`);
        }
      }
      const qi = d.ios ? runPolicy(ctx, d, inIf, 'in', pkt, inIf) : undefined;
      if (qi?.drop) return fail(qi.drop);
      if (qi) {
        pkt = qi.pkt;
        ctx.pol?.push(...qi.police);
      }
      const four = toV4(ctx, d, inIf, pkt);
      if (four && 'error' in four) return fail(four.error);
      if (four) {
        step(ctx, d, { kind: 'nat', text: four.text, inIface: inIf.name, srcIp: four.pkt.src, dstIp: four.pkt.dst, proto: protoLabel(four.pkt) });
        const r = sendPacket(ctx, d.id, { ...four.pkt, ttl: pkt.ttl - 1 }, { noIcmpErrors: true });
        return { ok: r.ok, device: r.device, pkt: r.pkt, reason: r.reason, dropAt: r.dropAt, hops };
      }
      if (owns(s6, st, d, dst)) {
        const got = pkt;
        if (got.proto === 'icmp') dbg(ctx, d, 'ipv6 icmp', () => (got.icmpType === 'echo' ? [`ICMPv6: Received echo request, Src=${got.src}, Dst=${got.dst}`, `ICMPv6: Sent echo reply, Src=${got.dst}, Dst=${got.src}`] : got.icmpType === 'echo-reply' ? `ICMPv6: Received echo reply, Src=${got.src}, Dst=${got.dst}` : `ICMPv6: Received ${got.icmpType} from ${got.src}`));
        step(ctx, d, { kind: 'deliver', text: `IPv6 packet delivered to ${d.name} (${pkt.dst})`, inIface: inIf.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
        return { ok: true, device: d, pkt, hops };
      }
      if (!forwards6(d)) return fail(d.ios ? `${d.name} received an IPv6 packet for ${pkt.dst} but does not route IPv6 - "ipv6 unicast-routing" is not enabled` : `${d.name} received a packet for ${pkt.dst} which is not its address, and it does not route`);
      if (isLinkLocal(dst)) return fail(`link-local destination ${pkt.dst} is never routed off its link`);
      pkt = { ...pkt, ttl: pkt.ttl - 1 };
      ctx.cur = pkt;
      if (pkt.ttl <= 0) {
        step(ctx, d, { kind: 'drop', text: `DROPPED: hop limit exceeded at ${d.name}: every router takes 1 off, and now it is 0`, inIface: inIf.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: 'drop' });
        const from = pickSource(s6, d, inIf.name, parse6(pkt.src)!);
        const res = { ok: false, pkt, reason: 'hop-limit', dropAt: d.id, hops };
        if (from === undefined || (pkt.proto === 'icmp' && pkt.icmpType !== 'echo' && pkt.icmpType !== 'echo-reply')) return res;
        // the router tells the sender; the sender sees this hop only when the message arrives
        const back = d.id === devId ? undefined : sendPacket6(ctx, d.id, { src: fmt6(from), dst: pkt.src, proto: 'icmp', icmpType: 'time-exceeded', ttl: 64, v6: true, reply: true });
        return { ...res, timeExceededFrom: !back || (back.ok && back.device?.id === devId) ? fmt6(from) : undefined };
      }
    } else if (owns(s6, ctx.st, d, dst)) {
      step(ctx, d, { kind: 'deliver', text: `${pkt.dst} is a local IPv6 address of ${d.name}`, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
      return { ok: true, device: d, pkt, hops };
    }
    const src0 = parse6(pkt.src) ?? undefined;
    const eg = route6(ctx, s6, d, dst, src0);
    if ('error' in eg) return fail(eg.error);
    const egress = eg.iface;
    if (!upAt(ctx.st, d, egress)) return fail(`${d.name}: exit interface ${shortIfName(egress.name)} is down`);
    if (!pkt.src) {
      const si = opts.sourceIface ? findIface(d, opts.sourceIface) : undefined;
      const s = si ? pickSource(s6, d, si.name, dst) : pickSource(s6, d, egress.name, dst);
      if (s === undefined) return fail(`${d.name} has no IPv6 source address on ${shortIfName(egress.name)}`);
      pkt = { ...pkt, src: fmt6(s) };
      ctx.cur = pkt;
    }
    if (forwards6(d)) {
      const r = lpm6(s6.routes.get(d.id) || [], dst);
      if (r) step(ctx, d, { kind: 'l3', text: `IPv6 route lookup for ${pkt.dst}: matched ${r.code} ${fmt6(r.prefix)}/${r.len} -> ${eg.nextHop === dst ? 'directly connected' : 'via ' + fmt6(eg.nextHop)}, exit ${shortIfName(egress.name)}`, inIface: inIf?.name, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
      if (d.type === 'firewall') {
        const fw = firewallCheck(d, inIf, egress, pkt);
        if (fw.text) {
          step(ctx, d, { kind: 'fw', text: `Firewall: ${fw.text}`, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: fw.permit ? 'ok' : 'drop' });
          if (!fw.permit) return fail(`blocked by firewall ${d.name}: ${fw.text}`);
        }
      }
    } else if (!inIf) {
      step(ctx, d, { kind: 'l3', text: eg.nextHop === dst ? `${pkt.dst} is on-link - deliver directly` : `${pkt.dst} is off-link - send to the default router ${fmt6(eg.nextHop)}`, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
    }
    if (inIf && egress.acl6Out) {
      const a = checkAcl6(d, egress.acl6Out, pkt, ctx.commit);
      if (a) {
        step(ctx, d, { kind: 'acl', text: `Outbound IPv6 ACL ${egress.acl6Out} on ${shortIfName(egress.name)} ${a.permit ? 'permits' : 'DENIES the packet'} (${a.text})`, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt), status: a.permit ? 'ok' : 'drop' });
        if (!a.permit) return fail(`blocked by the outbound IPv6 ACL ${egress.acl6Out} on ${d.name} ${shortIfName(egress.name)} (${a.text})`);
      }
    }
    // no router cuts an IPv6 packet into pieces: it tells the sender the MTU
    // ... only the sender does: by the MTU of its interface, or by what it has learned about the way
    const mtu = Math.min(mtu6(egress), inIf ? Infinity : (d.runtime.pmtu?.[pkt.dst]?.mtu ?? Infinity));
    if (pkt.size && pkt.size > mtu && !inIf) {
      step(ctx, d, { kind: 'info', status: 'info', text: `${d.name} cuts the ${pkt.size} bytes into ${Math.ceil(pkt.size / mtu)} fragments, because the MTU of the way is ${mtu} bytes. In IPv6 only the sender may do this`, outIface: egress.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
      pkt = { ...pkt, size: mtu };
      ctx.cur = pkt;
    }
    if (pkt.size && pkt.size > mtu6(egress)) {
      const r = fail(`${d.name}: the packet is ${pkt.size} bytes, the IPv6 MTU of ${shortIfName(egress.name)} is ${mtu6(egress)} bytes. IPv6 routers do not fragment, they send "Packet too big" to the sender`);
      const from = inIf && pickSource(s6, d, inIf.name, parse6(pkt.src)!);
      if (from !== undefined) {
        const back = sendPacket6(ctx, d.id, { src: fmt6(from), dst: pkt.src, proto: 'icmp', icmpType: 'packet-too-big', ttl: 64, v6: true, reply: true });
        const s = topo.devices[devId];
        if (ctx.commit && back.ok && back.device === s) s.runtime.pmtu = { ...s.runtime.pmtu, [pkt.dst]: { mtu: mtu6(egress), t: netTime(topo) } };
      }
      return { ...r, tooBig: mtu6(egress) };
    }
    const qo = d.ios && forwards6(d) ? runPolicy(ctx, d, egress, 'out', pkt, inIf) : undefined;
    if (qo?.drop) return fail(qo.drop);
    if (qo) {
      pkt = qo.pkt;
      ctx.cur = pkt;
      ctx.pol?.push(...qo.police);
    }
    if (egress.kind === 'tunnel') {
      const v = tunnel6(ctx, d, egress, pkt, [eg.nextHop, dst]);
      ctx.cur = pkt;
      if ('error' in v) return fail(v.error);
      d = v.dev;
      inIf = v.iface;
      continue;
    }
    const nh = ndResolve(ctx, s6, d, egress, eg.nextHop, parse6(pkt.src) ?? undefined);
    if ('error' in nh) return fail(nh.error);
    describeL2(ctx, nh.path, pkt, egress.mac, nh.mac);
    pkt = onTheWire(ctx, nh.path, pkt, qo && { path: qo.path, at: servicePolicy(d, egress, 'out')!.at.name });
    ctx.cur = pkt;
    d = nh.dev;
    inIf = findIface(d, nh.iface);
  }
  return fail('hop limit exceeded (routing loop?)');
}

/** an IPv6 packet inside an IPv4 packet: GRE, "ipv6ip" (protocol 41), 6to4, ISATAP */
function tunnel6(ctx: SimCtx, d: Device, egress: Iface, pkt: Packet, to: bigint[]): { dev: Device; iface: Iface } | { error: string } {
  const name = shortIfName(egress.name);
  const t = ctx.st.tunnels.get(key(d.id, egress.name));
  if (!t?.src) return { error: `${d.name}: ${name} has no tunnel source` };
  const mode = egress.tunMode ?? 'gre';
  let dst = t.dst;
  if (mode === '6to4') {
    const a = to.find((x) => x >> 112n === 0x2002n);
    if (a === undefined) return { error: `${d.name} ${name}: a 6to4 tunnel needs an address that starts with 2002: (it carries the IPv4 address of the other router)` };
    dst = intToIp(Number((a >> 80n) & 0xffffffffn));
  } else if (mode === 'isatap') {
    const a = to.find((x) => ((x >> 32n) & 0xfdffffffn) === 0x5efen);
    if (a === undefined) return { error: `${d.name} ${name}: an ISATAP tunnel needs an address that ends with 0:5EFE and the IPv4 address of the other end` };
    dst = intToIp(Number(a & 0xffffffffn));
  }
  if (!dst) return { error: `${d.name}: ${name} has no tunnel destination` };
  if (t.ike && !t.ike.ok) return { error: `${d.name} ${name}: ${t.ike.reason}` };
  const proto = outerProto(egress);
  step(ctx, d, { kind: 'vpn', text: `${name}: the IPv6 packet is put into an IPv4 packet (${proto === 'gre' ? 'GRE' : proto === 'esp' ? 'encrypted, ESP' : 'protocol 41'}) with the addresses ${t.src} -> ${dst}`, outIface: egress.name, srcIp: t.src, dstIp: dst, proto: proto === 'ipv6' ? 'IPv6 in IPv4' : proto.toUpperCase() });
  const r = sendPacket(ctx, d.id, { src: t.src, dst, proto, ttl: 255, inner: pkt, key: egress.tunKey, size: pkt.size && pkt.size + (proto === 'gre' ? 24 : 20), reply: pkt.reply }, { noIcmpErrors: true, depth: 1 });
  if (!r.ok) return { error: `the tunnel packet did not reach ${dst}: ${r.reason}` };
  const f = tunnelFor(r.device!, ctx.st, r.pkt.src, r.pkt.dst, egress.tunKey, mode);
  if (!f.iface) return { error: `${r.device!.name} throws the tunnel packet away: ${f.why}` };
  step(ctx, r.device!, { kind: 'vpn', text: `${r.device!.name} ${shortIfName(f.iface.name)}: the IPv4 header is removed; the IPv6 packet ${pkt.src} -> ${pkt.dst} goes on`, inIface: f.iface.name, srcIp: pkt.src, dstIp: pkt.dst, proto: protoLabel(pkt) });
  return { dev: r.device!, iface: f.iface };
}
export interface Ping6Result {
  results: string[];
  ok: boolean;
  steps: SimStep[];
  reason?: string;
  srcIp?: string;
  dstIp: string;
  delay?: number; // ms in full queues
  full?: number;
}

let echoId = 1;
function echo6(topo: Topology, srcId: string, dst: string, opts: { source?: string; ttl?: number; commit?: boolean; title?: string; size?: number; weight?: number } = {}) {
  const ctx = newCtx(topo, opts.commit ?? true);
  ctx.weight = opts.weight;
  const src = topo.devices[srcId];
  const s6 = getState6(topo);
  let srcIp = '';
  if (opts.source) {
    const p = parse6(opts.source);
    if (p !== null) srcIp = fmt6(p);
    else {
      const si = findIface(src, opts.source);
      const a = si && pickSource(s6, src, si.name, parse6(dst)!);
      if (a !== undefined && a !== null) srcIp = fmt6(a);
    }
  }
  const hl = opts.ttl ?? (isHostType(src.type) ? 128 : 64);
  const id = (echoId = (echoId % 60000) + 1);
  const fwd = sendPacket6(ctx, srcId, { src: srcIp, dst, proto: 'icmp', icmpType: 'echo', ttl: hl, v6: true, sport: id, dport: id, size: opts.size }, { title: opts.title });
  if (!fwd.ok) return { ctx, fwd, back: null as Delivery6 | null };
  const t = fwd.device!;
  const back = sendAny(ctx, t.id, { src: fwd.pkt.dst, dst: fwd.pkt.src, proto: 'icmp', icmpType: 'echo-reply', ttl: isHostType(t.type) ? 128 : 64, v6: fwd.pkt.v6, sport: fwd.pkt.dport, dport: fwd.pkt.sport, reply: true, size: opts.size }) as Delivery6;
  if (back.ok && back.device && back.device.id !== srcId) wrongDevice(ctx, back.device, src, back, back.pkt.dst);
  return { ctx, fwd, back };
}

/** one TCP or UDP request over IPv6 (web page, DNS, SSH, Telnet) and its answer */
export function appRequest6(topo: Topology, srcId: string, dst: string, proto: 'tcp' | 'udp', dport: number, app: string, opts: { commit?: boolean } = {}): AppResult {
  const ctx = newCtx(topo, opts.commit ?? true);
  const to = fmt6(parse6(dst)!);
  const tcp = proto === 'tcp';
  const fwd = sendPacket6(ctx, srcId, { src: '', dst: to, proto, sport: 49152 + Math.floor(Math.random() * 1000), dport, ttl: 128, app, v6: true, flags: tcp ? 'SYN' : undefined });
  if (!fwd.ok) return { ok: false, reason: fwd.reason, steps: ctx.steps, ask: fwd.msg };
  const target = fwd.device!;
  const l = serviceListening(target, proto, dport, to);
  const answer: Packet = { src: fwd.pkt.dst, dst: fwd.pkt.src, proto, sport: fwd.pkt.dport, dport: fwd.pkt.sport, ttl: 128, app, v6: fwd.pkt.v6, reply: true };
  if (!l.ok) {
    step(ctx, target, { kind: 'drop', text: l.reason!, status: 'drop', srcIp: fwd.pkt.src, dstIp: fwd.pkt.dst, proto: protoLabel(fwd.pkt), msg: fwd.msg });
    if (tcp) sendAny(ctx, target.id, { ...answer, flags: 'RST, ACK' });
    else sendAny(ctx, target.id, { src: answer.src, dst: answer.dst, proto: 'icmp', icmpType: 'unreachable', ttl: 64, v6: answer.v6, reply: true }, 'ICMPv6 port unreachable');
    return { ok: false, reason: l.reason, device: target, steps: ctx.steps, ask: fwd.msg };
  }
  const back = sendAny(ctx, target.id, { ...answer, flags: tcp ? 'SYN, ACK' : undefined }) as Delivery6;
  if (back.ok && back.device && back.device.id !== srcId) wrongDevice(ctx, back.device, topo.devices[srcId], back, back.pkt.dst);
  if (!back.ok || back.device?.id !== srcId) return { ok: false, reason: `request reached ${target.name} but the reply was lost: ${back.reason || 'delivered to wrong device'}`, device: target, steps: ctx.steps, ask: fwd.msg };
  return { ok: true, device: target, steps: ctx.steps, srcSeen: fwd.pkt.src, say: sayer(ctx, fwd, back, app, tcp), ...(tcp ? tcpTalk(ctx, fwd, back, app) : { ask: fwd.msg, answer: back.msg }) };
}

export function ping6(topo: Topology, srcId: string, dst: string, count = 5, opts: { source?: string; size?: number } = {}): Ping6Result {
  const d6 = parse6(dst);
  if (d6 === null) return { results: [], ok: false, steps: [], reason: `invalid IPv6 address ${dst}`, dstIp: dst };
  const dn = fmt6(d6);
  const results: string[] = [];
  const steps: SimStep[] = [];
  let reason: string | undefined;
  let srcIp: string | undefined;
  let stable: string | undefined;
  let big = 0; // so many packets were needed to learn the MTU of the way
  let varies = listening(topo);
  let full = 0;
  let delay: number | undefined;
  let sum = 0.5;
  for (let i = 0; i < count; i++) {
    if (stable === undefined) {
      // from the second echo on nothing changes any more: one walk stands for all the others
      const { ctx, fwd, back } = echo6(topo, srcId, dn, i > big && !varies ? { ...opts, weight: count - i } : opts);
      srcIp = srcIp || fwd.pkt.src;
      if (i <= big) steps.push(...ctx.steps);
      // "Packet too big" tells the sender the MTU of the way: from then on it cuts the packets itself
      if ((fwd.tooBig || back?.tooBig) && i === big && big < Math.min(4, count - 1)) {
        results.push(fwd.tooBig ? 'B' : '.');
        big++;
        continue;
      }
      const ok = fwd.ok && !!back?.ok && back.device?.id === srcId;
      reason = ok ? undefined : !fwd.ok ? fwd.reason : `request reached ${fwd.device?.name} but the reply was lost: ${back?.reason ?? 'delivered elsewhere'}`;
      let x = ok ? '!' : fwd.tooBig ? 'B' : '.';
      // the first echo is usually lost while NDP resolves the next hop (like ARP on IPv4)
      if (ok && i === 0 && count > 1 && ctx.steps.some((s) => s.kind === 'ndp') && !isHostType(topo.devices[srcId].type)) x = '.';
      varies ||= !!ctx.varies;
      full = ctx.loss ?? full;
      delay = ctx.delay ?? delay;
      if (i > big && (!varies || i > 1000)) stable = x;
      results.push(x);
    } else results.push(stable);
    if (full && results[i] === '!' && (sum += full) >= 1) {
      sum -= 1;
      results[i] = '.';
    }
  }
  return { results, ok: results.includes('!'), steps, reason: results.includes('!') ? undefined : reason, srcIp, dstIp: dn, delay, full: full || undefined };
}

export function traceroute6(topo: Topology, srcId: string, dst: string, maxHops = 30): { hops: { ttl: number; ip?: string; name?: string }[]; reached: boolean; steps: SimStep[] } {
  const hops: { ttl: number; ip?: string; name?: string }[] = [];
  const steps: SimStep[] = [];
  const d6 = parse6(dst);
  if (d6 === null) return { hops, reached: false, steps };
  for (let t = 1; t <= maxHops; t++) {
    const { ctx, fwd, back } = echo6(topo, srcId, fmt6(d6), { ttl: t, title: `Probe with hop limit ${t}` });
    for (const s of ctx.steps) steps.push(s);
    if (fwd.ok) {
      const ok = !!back?.ok && back.device?.id === srcId;
      hops.push({ ttl: t, ip: ok ? fmt6(d6) : undefined, name: fwd.device?.name });
      return { hops, reached: ok, steps };
    }
    if (fwd.reason === 'hop-limit') {
      hops.push({ ttl: t, ip: fwd.timeExceededFrom, name: fwd.dropAt ? topo.devices[fwd.dropAt]?.name : undefined });
      continue;
    }
    hops.push({ ttl: t });
    break;
  }
  return { hops, reached: false, steps };
}

export { getState };
