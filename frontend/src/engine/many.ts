// A ping to many devices: 255.255.255.255, the broadcast address of a network, or a
// multicast group (224.0.0.5: the OSPF routers). Everybody it is meant for answers.
import type { Device, Iface, Packet, SimStep, Topology } from './types';
import type { SimView } from './flow';
import { deviceRoutes, getState, isUp, type DerivedState } from './compute';
import { addrsOf, findIface, isL3Iface, shortIfName } from './devices';
import { broadcastOf, ipToInt, maskToPrefix } from './ip';
import { l2Flood } from './l2';
import { evalAcl } from './acl';
import { newCtx, sendPacket } from './sim';
import { newMsg, pduOf, showFlood, step } from './steps';
import { dbg } from './dbg';

export const isMulticast = (ip: string): boolean => {
  const n = ipToInt(ip) >>> 24;
  return n >= 224 && n < 240;
};
const GROUP: Record<string, string> = { '224.0.0.1': 'all devices', '224.0.0.2': 'all routers', '224.0.0.5': 'all OSPF routers', '224.0.0.6': 'the designated OSPF routers', '224.0.0.9': 'all RIPv2 routers', '224.0.0.10': 'all EIGRP routers', '224.0.0.18': 'all VRRP routers', '224.0.0.102': 'all HSRPv2 routers' };

/** interfaces of the device a broadcast to this address leaves by; empty = it is a normal address */
export function manyOut(topo: Topology, d: Device, dst: string): Iface[] {
  const st = getState(topo);
  const own = d.interfaces.filter((i) => i.ip && i.mask && i.kind !== 'loopback' && i.kind !== 'tunnel' && isL3Iface(d, i) && isUp(st, d.id, i.name));
  if (dst === '255.255.255.255' || isMulticast(dst)) return own;
  return own.filter((i) => addrsOf(i).some((x) => maskToPrefix(x.mask) < 31 && broadcastOf(x.ip, x.mask) === dst));
}

/** is this interface a member of the multicast group? */
function listens(st: DerivedState, d: Device, i: Iface, dst: string): boolean {
  if (!isMulticast(dst) || dst === '224.0.0.1') return true;
  if (!d.ios || !deviceRoutes(d)) return false;
  const at = <T extends { iface: string; passive?: boolean }>(l: T[] | undefined) => l?.find((x) => x.iface === i.name && !x.passive);
  if (dst === '224.0.0.2') return true;
  if (dst === '224.0.0.5') return !!at(st.ospf.get(d.id)?.ifaces);
  if (dst === '224.0.0.6') return ['DR', 'BDR'].includes(at(st.ospf.get(d.id)?.ifaces)?.role ?? '');
  if (dst === '224.0.0.9') return !!at(st.rip?.get(d.id)?.ifaces);
  if (dst === '224.0.0.10') return !!at(st.eigrp?.get(d.id)?.ifaces);
  if (dst === '224.0.0.18') return !!i.vrrp?.length;
  if (dst === '224.0.0.102') return !!i.standby?.length && i.standbyVersion === 2;
  return false;
}

export interface ManyResult {
  replies: { ip: string; name: string; ttl: number }[];
  steps: SimStep[];
  srcIp?: string;
  reason?: string;
}

/** one echo request to everybody, and all answers */
export function pingMany(topo: Topology, srcId: string, dst: string, opts: { source?: string; count?: number } = {}): ManyResult {
  const d = topo.devices[srcId];
  const ctx = newCtx(topo, true);
  ctx.weight = opts.count;
  const out = manyOut(topo, d, dst);
  const replies: ManyResult['replies'] = [];
  const ttl = d.ios ? 255 : 128;
  let srcIp: string | undefined;
  const drops: string[] = [];
  const group = dst === '255.255.255.255' ? 'everybody' : (GROUP[dst] ?? (isMulticast(dst) ? `the group ${dst}` : 'everybody in this network'));
  for (const i of out) {
    const src = opts.source ?? i.ip!;
    srcIp ??= src;
    const p: Packet = { src, dst, proto: 'icmp', icmpType: 'echo', ttl };
    const fl = l2Flood(topo, ctx.st, d.id, i.name, { srcMac: i.mac, kind: 'bcast', learn: true, enforce: true });
    const heard = fl.endpoints
      .map((e) => ({ e, x: topo.devices[e.device], xi: findIface(topo.devices[e.device], e.iface)! }))
      .filter(({ x, xi }) => xi.ip && x.type !== 'internet' && listens(ctx.st, x, xi, dst));
    const ok = heard.filter(({ x, xi }) => {
      if (!x.ios || evalAcl(x.ios.acls, xi.aclIn, p, true).permit) return true;
      drops.push(`${x.name} blocks it with the inbound ACL ${xi.aclIn}`);
      return false;
    });
    drops.push(...fl.drops.map((y) => y.reason));
    ctx.msg = newMsg({ proto: 'ICMP', title: `ICMP Echo Request to ${dst}`, from: d.name, to: group });
    showFlood(ctx, d, fl, { ...pduOf(p), kind: 'info', text: `Ping to ${group}: the frame goes to ${isMulticast(dst) ? 'a multicast' : 'the broadcast'} MAC address out of ${shortIfName(i.name)}`, outIface: i.name, srcIp: src, dstIp: dst, srcMac: i.mac, dstMac: isMulticast(dst) ? `0100.5e${dst.split('.').slice(1).map((n, k) => (k ? Number(n) : Number(n) & 127).toString(16).padStart(2, '0')).join('').replace(/^(..)(....)$/, '$1.$2')}` : 'ffff.ffff.ffff', proto: 'ICMP' }, { takes: ok.map(({ x }) => x.id), word: isMulticast(dst) ? 'multicast' : 'broadcast', ignore: isMulticast(dst) ? 'they are no members of this group' : 'they have no IP address' });
    for (const { x, xi } of ok) {
      step(ctx, x, { kind: 'deliver', text: `${x.name} (${xi.ip}) hears the ping and answers`, srcIp: src, dstIp: dst, proto: 'ICMP' });
      dbg(ctx, x, 'ip icmp', () => `ICMP: echo reply sent, src ${xi.ip}, dst ${src}`);
      const back = sendPacket(ctx, x.id, { src: xi.ip!, dst: src, proto: 'icmp', icmpType: 'echo-reply', ttl: x.ios ? 255 : 128, reply: true }, { noIcmpErrors: true });
      if (back.ok && back.device?.id === d.id) replies.push({ ip: xi.ip!, name: x.name, ttl: back.pkt.ttl });
    }
  }
  replies.sort((a, b) => ipToInt(a.ip) - ipToInt(b.ip));
  return { replies, steps: ctx.steps, srcIp, reason: replies.length ? undefined : out.length ? (drops[0] ?? 'nobody in this network answered') : `${d.name} has no interface that is up and has an IP address` };
}

export function manyView(d: Device, dst: string, r: ManyResult): SimView {
  const n = r.replies.length;
  return { title: `Ping ${dst} from ${d.name}`, steps: r.steps, ok: n > 0, note: n ? `${n} ${n === 1 ? 'device' : 'devices'} answered: ${r.replies.map((x) => x.name).join(', ')}.` : r.reason, test: { type: 'ping', from: d.id, to: dst } };
}
