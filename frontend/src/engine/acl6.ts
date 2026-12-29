// IPv6 access lists: "ipv6 access-list NAME" applied with "ipv6 traffic-filter NAME in|out".
// Every list ends with three hidden lines: permit nd-na, permit nd-ns, deny everything else.
import type { Acl6Entry, Device, Packet } from './types';
import { portMatch, portName } from './acl';
import { inPrefix6, parse6, parseCidr6 } from './ip6';

const inNet = (ip: string, net: string): boolean => {
  if (net === 'any') return true;
  const c = parseCidr6(net);
  const n = parse6(ip);
  return !!c && n !== null && inPrefix6(n, c.addr, c.len);
};

const ICMP6: Record<string, string> = { echo: 'echo-request' };
const NUMBER: Record<string, string> = { ospf: '89', eigrp: '88' };

export function entry6Matches(e: Acl6Entry, pkt: Packet): boolean {
  if (e.remark !== undefined) return false;
  if (e.proto !== 'ipv6' && e.proto !== (NUMBER[pkt.proto] ?? pkt.proto)) return false;
  if (!inNet(pkt.src, e.src) || !inNet(pkt.dst, e.dst)) return false;
  if (e.proto === 'icmp' && e.icmpType && e.icmpType !== (ICMP6[pkt.icmpType ?? ''] ?? pkt.icmpType)) return false;
  if (e.proto === 'tcp' || e.proto === 'udp') {
    if (!portMatch(e.srcPortOp, e.srcPort, pkt.sport) || !portMatch(e.dstPortOp, e.dstPort, pkt.dport)) return false;
    if (e.established && !(pkt.proto === 'tcp' && pkt.reply)) return false;
  }
  return true;
}

export function entry6Text(e: Acl6Entry): string {
  if (e.remark !== undefined) return `remark ${e.remark}`;
  const a = (n: string) => (n.endsWith('/128') ? `host ${n.slice(0, -4)}` : n);
  const p = (op?: string, ports?: number[]) => (op ? ` ${op} ${(ports || []).map((x) => portName(x)).join(' ')}` : '');
  return `${e.action} ${e.proto} ${a(e.src)}${p(e.srcPortOp, e.srcPort)} ${a(e.dst)}${p(e.dstPortOp, e.dstPort)}${e.icmpType ? ' ' + e.icmpType : ''}${e.established ? ' established' : ''}${e.log ? ' log' : ''}`;
}

export interface Acl6Result {
  permit: boolean;
  entry?: Acl6Entry;
  text: string;
}
/** undefined = no such list, everything passes (like IOS) */
export function checkAcl6(d: Device, name: string | undefined, pkt: Packet, count: boolean): Acl6Result | undefined {
  const list = name ? d.ios?.acl6?.[name]?.filter((e) => e.remark === undefined) : undefined;
  if (!list?.length) return undefined;
  const e = [...list].sort((a, b) => a.seq - b.seq).find((x) => entry6Matches(x, pkt));
  if (e) {
    if (count) e.hits++;
    return { permit: e.action === 'permit', entry: e, text: `${entry6Text(e)} sequence ${e.seq}` };
  }
  if (pkt.proto === 'icmp' && (pkt.icmpType === 'nd-na' || pkt.icmpType === 'nd-ns')) return { permit: true, text: `hidden line: permit icmp any any ${pkt.icmpType}` };
  return { permit: false, text: 'the hidden "deny ipv6 any any" at the end of every IPv6 ACL' };
}

/** "permit tcp 2001:DB8:1::/64 any eq 80" -> entry */
export function parseAcl6(text: string, seq: number, names: Record<string, number>): Acl6Entry | string {
  const t = text.trim().split(/\s+/);
  let i = 0;
  const low = () => (t[i] || '').toLowerCase();
  const action = low();
  i++;
  if (action !== 'permit' && action !== 'deny') return '% Invalid input: expected "permit" or "deny"';
  const proto = low();
  i++;
  if (!['ipv6', 'tcp', 'udp', 'icmp', 'esp', '89', '88'].includes(proto)) return proto === 'ip' ? '% Invalid input: an IPv6 ACL uses "ipv6" as the protocol, not "ip" (example: deny ipv6 any any)' : `% Invalid protocol "${proto || '(missing)'}" - use ipv6 | tcp | udp | icmp`;
  const e: Acl6Entry = { seq, action, proto, src: 'any', dst: 'any', hits: 0 };
  const addr = (): string | null => {
    if (low() === 'any') {
      i++;
      return 'any';
    }
    if (low() === 'host') {
      i++;
      const n = parse6(t[i++]);
      return n === null ? null : `${t[i - 1].toUpperCase()}/128`;
    }
    const c = t[i]?.includes('/') ? parseCidr6(t[i]) : null;
    if (!c) return null;
    i++;
    return t[i - 1].toUpperCase();
  };
  const port = (): { op?: string; ports?: number[] } | null => {
    const op = low();
    if (!['eq', 'neq', 'gt', 'lt', 'range'].includes(op)) return {};
    i++;
    const ports: number[] = [];
    for (let k = 0; k < (op === 'range' ? 2 : 1); k++) {
      const w = low();
      i++;
      const n = /^\d+$/.test(w) ? Number(w) : names[w];
      if (n === undefined || Number.isNaN(n)) return null;
      ports.push(n);
    }
    return { op, ports };
  };
  const usage = '% Invalid IPv6 address: use any | host 2001:DB8:1::10 | 2001:DB8:1::/64 (an IPv6 ACL has no wildcard mask)';
  const s = addr();
  if (!s) return usage;
  e.src = s;
  const l4 = proto === 'tcp' || proto === 'udp';
  if (l4) {
    const p = port();
    if (!p) return '% Invalid port';
    if (p.op) Object.assign(e, { srcPortOp: p.op, srcPort: p.ports });
  }
  const d = addr();
  if (!d) return usage;
  e.dst = d;
  if (l4) {
    const p = port();
    if (!p) return '% Invalid port';
    if (p.op) Object.assign(e, { dstPortOp: p.op, dstPort: p.ports });
  }
  if (proto === 'icmp' && t[i] && low() !== 'log') {
    const k = ['echo-request', 'echo-reply', 'nd-na', 'nd-ns', 'unreachable', 'time-exceeded', 'packet-too-big', 'router-advertisement', 'router-solicitation'].find((x) => x === low());
    if (!k) return `% Invalid ICMPv6 type "${t[i]}"`;
    e.icmpType = k;
    i++;
  }
  if (low() === 'established') {
    if (proto !== 'tcp') return '% "established" is only valid for tcp';
    e.established = true;
    i++;
  }
  if (low() === 'log') {
    e.log = true;
    i++;
  }
  if (t[i] !== undefined && low() !== 'sequence') return `% Invalid input detected at "${t[i]}"`;
  if (low() === 'sequence' && /^\d+$/.test(t[i + 1] || '')) e.seq = Number(t[i + 1]);
  return e;
}
