// Quality of service on a router: class maps, policy maps with marking and policing, and the
// trust border of a switch. What the queues do on a busy line is calculated in load.ts.
import type { ClassMap, ClassMatch, Device, Iface, Packet, PoliceAct, PolicyClass, PolicyMap, QosCount, Topology } from './types';
import { DSCP, evalAcl, nameOfValue } from './acl';
import { checkAcl6 } from './acl6';
import { findIface, isSwitchType, shortIfName } from './devices';
import { netTime } from './time';
import { farEnds, type L2Hop } from './l2';
import { step, type SimCtx } from './steps';

export const CLASS_DEFAULT = 'class-default';
/** bytes of a packet; small ones have no size of their own */
export const sizeOf = (p: Packet): number => p.size ?? (p.proto === 'icmp' ? 100 : p.app === 'RTP' ? 200 : 60);
/** the 802.1p value of the frame: as set by a router, else the first bits of the DSCP (the default map) */
export const cosOf = (p: Packet): number => p.cos ?? (p.dscp ?? 0) >> 3;

/** the protocols that "match protocol" knows (NBAR): by protocol or port */
export const NBAR: Record<string, { tcp?: number[]; udp?: number[]; what: string }> = {
  arp: { what: 'IP Address Resolution Protocol (ARP)' },
  bgp: { tcp: [179], what: 'Border Gateway Protocol' },
  cdp: { what: 'Cisco Discovery Protocol' },
  dhcp: { udp: [67, 68], what: 'Dynamic Host Configuration' },
  dns: { tcp: [53], udp: [53], what: 'Domain Name Server lookup' },
  eigrp: { what: 'Enhanced Interior Gateway Routing Protocol' },
  ftp: { tcp: [20, 21], what: 'File Transfer Protocol' },
  gre: { what: 'Generic Routing Encapsulation' },
  h323: { tcp: [1720], udp: [1718, 1719], what: 'H323 Protocol' },
  http: { tcp: [80], what: 'World Wide Web traffic' },
  icmp: { what: 'Internet Control Message' },
  ip: { what: 'IP (version 4)' },
  ipsec: { udp: [500, 4500], what: 'IP Security Protocol (ESP/AH)' },
  ipv6: { what: 'IPV6' },
  ntp: { udp: [123], what: 'Network Time Protocol' },
  ospf: { what: 'Open Shortest Path First' },
  pop3: { tcp: [110], what: 'Post Office Protocol' },
  rip: { udp: [520, 521], what: 'Routing Information Protocol' },
  rtp: { what: 'Real Time Protocol' },
  'secure-http': { tcp: [443], what: 'Secure HTTP' },
  skinny: { tcp: [2000], what: 'Skinny Call Control Protocol' },
  smtp: { tcp: [25], what: 'Simple Mail Transfer Protocol' },
  snmp: { udp: [161, 162], what: 'Simple Network Management Protocol' },
  ssh: { tcp: [22], what: 'Secured Shell' },
  syslog: { udp: [514], what: 'System Logging Utility' },
  tcp: { what: 'Transport Control Protocol' },
  telnet: { tcp: [23], what: 'Telnet' },
  tftp: { udp: [69], what: 'Trivial File Transfer Protocol' },
  udp: { what: 'User Datagram Protocol' },
};
const glob = (pattern: string, text: string | undefined) => text !== undefined && new RegExp(`^${pattern.replace(/[.+^${}()[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i').test(text);
export function isProtocol(name: string, p: Packet, http?: ClassMatch['http']): boolean {
  switch (name) {
    case 'ip':
      return !p.v6;
    case 'ipv6':
      return !!p.v6 || p.proto === 'ipv6';
    case 'tcp':
    case 'udp':
    case 'icmp':
    case 'ospf':
    case 'eigrp':
    case 'gre':
      return p.proto === name;
    case 'rtp':
      return p.proto === 'udp' && [p.sport, p.dport].some((x) => x !== undefined && x >= 16384 && x <= 32767);
    default: {
      const n = NBAR[name];
      if (name === 'ipsec' && p.proto === 'esp') return true;
      const l = p.proto === 'tcp' ? n?.tcp : p.proto === 'udp' ? n?.udp : undefined;
      if (!l || ![p.sport, p.dport].some((x) => l.includes(x ?? -1))) return false;
      if (http?.host && !glob(http.host, p.http?.host)) return false;
      if (http?.url && !glob(http.url, p.http?.url) && !glob(`*${http.url}`, p.http?.url)) return false;
      return !http?.mime; // the type of the answer is not known here
    }
  }
}

const matchLine = (d: Device, m: ClassMatch, p: Packet, inIf: Iface | undefined, depth: number): boolean => {
  const dscp = p.dscp ?? 0;
  switch (m.by) {
    case 'any':
      return true;
    case 'acl':
      if (p.v6) return !!checkAcl6(d, m.v, p, false)?.permit;
      return d.ios!.acls[m.v] !== undefined && evalAcl(d.ios!.acls, m.v, p, false).permit;
    case 'class':
      return inClass(d, m.v, p, inIf, depth + 1);
    case 'dscp':
      return (!m.ip || !p.v6) && m.list!.includes(dscp);
    case 'prec':
      return (!m.ip || !p.v6) && m.list!.includes(dscp >> 3);
    case 'cos':
      return m.list!.includes(cosOf(p));
    case 'group':
      return m.list!.includes(p.group ?? -1);
    case 'if':
      return !!inIf && (inIf.name === m.v || inIf.parent === m.v);
    case 'proto':
      return isProtocol(m.v, p, m.http);
    default:
      return false; // MAC addresses: decided with the frame
  }
};
export function inClass(d: Device, name: string, p: Packet, inIf: Iface | undefined, depth = 0): boolean {
  if (name === CLASS_DEFAULT) return true;
  const c = d.ios?.classMaps?.find((x) => x.name === name);
  if (!c?.match.length || depth > 4) return false;
  const hit = (m: ClassMatch) => matchLine(d, m, p, inIf, depth) !== !!m.not;
  return c.any ? c.match.some(hit) : c.match.every(hit);
}
export const policyOf = (d: Device, name: string | undefined): PolicyMap | undefined => d.ios?.policyMaps?.find((x) => x.name === name);
/** the class of a packet in a policy: the first that fits; everything else is class-default */
export function classOf(d: Device, pm: PolicyMap, p: Packet, inIf: Iface | undefined): PolicyClass {
  return pm.classes.find((c) => c.name !== CLASS_DEFAULT && inClass(d, c.name, p, inIf)) ?? pm.classes.find((c) => c.name === CLASS_DEFAULT) ?? { name: CLASS_DEFAULT };
}

/** the policy of an interface; a sub-interface without its own uses the one of its port */
export function servicePolicy(d: Device, i: Iface, dir: 'in' | 'out'): { name: string; at: Iface } | undefined {
  const own = dir === 'in' ? i.qosIn : i.qosOut;
  if (own) return { name: own, at: i };
  const up = i.kind === 'subif' && i.parent ? findIface(d, i.parent) : undefined;
  const n = up && (dir === 'in' ? up.qosIn : up.qosOut);
  return n ? { name: n, at: up } : undefined;
}
export const qosKey = (iface: string, dir: 'in' | 'out', path: string) => `${iface}|${dir}|${path}`;
export function qosCount(d: Device, k: string): QosCount {
  const all = (d.runtime.qos = d.runtime.qos ?? {});
  return (all[k] = all[k] ?? { n: 0, b: 0 });
}

/** one policer that all packets of a class share */
export interface PolicerHit {
  key: string; // dev|iface|dir|path
  cir: number; // kbit/s
  drops: boolean;
}
export interface QosResult {
  pkt: Packet;
  drop?: string;
  path: string[]; // the classes: ["WAN>VOICE"]
  police: PolicerHit[];
}
const actText = (a: PoliceAct) => (a.do === 'transmit' ? 'transmit' : a.do === 'drop' ? 'drop' : a.do === 'dscp' ? `set-dscp-transmit ${nameOfValue(DSCP, a.v!)}` : `set-prec-transmit ${a.v}`);
export { actText as policeActText };

/** the policy of an interface looks at a packet: mark it, count it, throw it away when there are too many */
export function runPolicy(ctx: SimCtx, d: Device, i: Iface, dir: 'in' | 'out', pkt: Packet, inIf: Iface | undefined): QosResult | undefined {
  const sp = d.ios && servicePolicy(d, i, dir);
  let pm = sp && policyOf(d, sp.name);
  if (!sp || !pm) return undefined;
  const res: QosResult = { pkt, path: [], police: [] };
  const w = ctx.weight ?? 1;
  let where = '';
  for (let depth = 0; pm && depth < 3; depth++) {
    const c = classOf(d, pm, res.pkt, inIf);
    where += `${where ? '/' : ''}${pm.name}>${c.name}`;
    res.path.push(`${pm.name}>${c.name}`);
    const k = qosKey(sp.at.name, dir, where);
    const size = sizeOf(res.pkt);
    const n = ctx.commit ? qosCount(d, k) : undefined;
    if (n) {
      n.n += w;
      n.b += w * size;
    }
    const notes: string[] = [];
    const mark = (x: { dscp?: number; prec?: number; cos?: number; group?: number }) => {
      const p = res.pkt;
      const next = { ...p, ...(x.dscp !== undefined ? { dscp: x.dscp } : x.prec !== undefined ? { dscp: x.prec * 8 } : {}), ...(x.cos !== undefined ? { cos: x.cos } : {}), ...(x.group !== undefined ? { group: x.group } : {}) };
      if (next.dscp !== p.dscp && next.dscp !== undefined) notes.push(`the DSCP becomes ${next.dscp}${nameOfValue(DSCP, next.dscp) !== String(next.dscp) ? ` (${nameOfValue(DSCP, next.dscp)})` : ''}`);
      else if (x.cos !== undefined) notes.push(`the CoS becomes ${x.cos}`);
      res.pkt = next;
      if (n) n.mark = (n.mark ?? 0) + w;
    };
    if (c.police) {
      const q = c.police;
      const drops = q.exceed.do === 'drop';
      res.police.push({ key: `${d.id}|${k}`, cir: q.cir / 1000, drops });
      const verdict = ctx.commit && !ctx.trace ? spend(ctx.topo, n!, q.cir, q.bc, q.be, size) : 'ok';
      const act = verdict === 'ok' ? q.conform : verdict === 'ex' ? q.exceed : (q.violate ?? q.exceed);
      if (n && !ctx.trace) {
        n[verdict] = (n[verdict] ?? 0) + w;
        const bk = `${verdict}B` as 'okB';
        n[bk] = (n[bk] ?? 0) + w * size;
      }
      if (act.do === 'drop' && !ctx.trace) {
        step(ctx, d, { kind: 'acl', text: `QoS: policy ${pm.name}, class ${c.name} on ${shortIfName(i.name)}: more than ${rate(q.cir)} (police): the packet is thrown away`, inIface: dir === 'in' ? i.name : undefined, outIface: dir === 'out' ? i.name : undefined, srcIp: pkt.src, dstIp: pkt.dst, status: 'drop' });
        res.drop = `${d.name} ${shortIfName(i.name)}: the policer of class ${c.name} (${rate(q.cir)}) throws packets away, because too many come`;
        ctx.varies = true;
        return res;
      }
      if (act.do === 'dscp') mark({ dscp: act.v });
      if (act.do === 'prec') mark({ prec: act.v });
      if (drops) ctx.varies = true;
    }
    if (c.set) mark(c.set);
    ctx.cur = res.pkt;
    if (!ctx.trace) step(ctx, d, { kind: 'l3', text: `QoS: policy ${pm.name} ${dir === 'in' ? 'for incoming' : 'for outgoing'} packets on ${shortIfName(i.name)}: class ${c.name}${notes.length ? `, ${notes.join(', ')}` : ''}${dir === 'out' ? queueText(c) : ''}`, inIface: dir === 'in' ? i.name : undefined, outIface: dir === 'out' ? i.name : undefined, srcIp: pkt.src, dstIp: pkt.dst });
    pm = c.child ? policyOf(d, c.child) : undefined;
  }
  return res;
}
export const rate = (bps: number) => (bps >= 1_000_000 && bps % 100_000 === 0 ? `${bps / 1_000_000} Mbit/s` : `${Math.round(bps / 1000)} kbit/s`);
const queueText = (c: PolicyClass) => (c.prio ? ', it goes into the priority queue' : c.bw ? ', it has its own queue' : c.shape ? `, sent with at most ${rate(c.shape)}` : '');

/** the token bucket of a policer: it fills with the committed rate, every packet takes its bytes */
function spend(topo: Topology, n: QosCount, cir: number, bc: number, be: number | undefined, size: number): 'ok' | 'ex' | 'vi' {
  const now = netTime(topo);
  const more = n.t === undefined ? bc : ((now - n.t) / 1000) * (cir / 8);
  const tok = (n.tok ?? 0) + more;
  n.tok = Math.min(bc, tok);
  // what does not fit into the first bucket fills the second one
  if (be !== undefined) n.tok2 = n.t === undefined ? be : Math.min(be, (n.tok2 ?? 0) + Math.max(0, tok - bc));
  n.t = now;
  if (n.tok >= size) {
    n.tok -= size;
    return 'ok';
  }
  if (be === undefined) return 'ex';
  if (n.tok2! >= size) {
    n.tok2! -= size;
    return 'ex';
  }
  return 'vi';
}

// ---------------------------------------------------------------------------
// switches: "mls qos" and the trust border
// ---------------------------------------------------------------------------
export const mlsOn = (d: Device): boolean => isSwitchType(d.type) && !!d.ios?.extraLines.includes('mls qos');
/** what an MLS QoS switch does with the mark of a frame that comes in; undefined = nothing */
export function trustOf(ctx: SimCtx, d: Device, port: string, p: Packet): { dscp: number; why: string } | undefined {
  if (!mlsOn(d)) return undefined;
  const i = findIface(d, port);
  if (!i || i.kind === 'portchannel') return undefined;
  const phone = i.mlsTrust === 'phone' && farEnds(ctx.topo, ctx.st, d.id, port).some((x) => x.dev.type === 'ipphone');
  if (i.extra?.includes('mls qos cos override')) return { dscp: (i.mlsCos ?? 0) * 8, why: `gives every frame the CoS ${i.mlsCos ?? 0} ("mls qos cos override")` };
  if (i.mlsTrust === 'dscp') return undefined;
  if (i.mlsTrust === 'cos' || phone) {
    // the mark of the 802.1Q tag counts; frames without a tag get the value of the port
    const o = ctx.st.oper.get(`${d.id}|${port}`);
    const tagged = o?.mode === 'trunk' || (o?.voice !== undefined && p.app === 'RTP');
    const cos = tagged ? cosOf(p) : (i.mlsCos ?? 0);
    return { dscp: cos * 8 + (tagged && cos === (p.dscp ?? 0) >> 3 ? (p.dscp ?? 0) & 7 : 0), why: `trusts the CoS (${cos})` };
  }
  return { dscp: 0, why: 'does not trust this port ("mls qos trust ..." is missing)' };
}
/** a frame crosses switches: some of them change its mark */
export function trustPath(ctx: SimCtx, path: L2Hop[], pkt: Packet): Packet {
  let p = pkt;
  for (const h of path) {
    const d = ctx.topo.devices[h.device];
    if (!h.inPort || !d || !mlsOn(d)) continue;
    const t = trustOf(ctx, d, h.inPort, p);
    if (!t || t.dscp === (p.dscp ?? 0)) continue;
    step(ctx, d, { kind: 'info', text: `QoS: ${d.name} ${t.why} on ${shortIfName(h.inPort)}: the DSCP ${p.dscp ?? 0} becomes ${t.dscp}`, inIface: h.inPort, srcIp: p.src, dstIp: p.dst, status: 'info' });
    p = { ...p, dscp: t.dscp };
    ctx.cur = p;
  }
  return p;
}

/** which class maps and policies fit to nothing: for the hints */
export const emptyClass = (c: ClassMap): boolean => !c.match.length;
