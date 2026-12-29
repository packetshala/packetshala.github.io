// IPv4 access lists: does an entry fit a packet, and the text of an entry.
import type { Acl, AclEntry, Packet } from './types';
import { wildMatch } from './ip';

/** port numbers of the names that can be typed */
export const PORT_NAMES: Record<string, number> = {
  bgp: 179, chargen: 19, daytime: 13, discard: 9, domain: 53, dns: 53, echo: 7, finger: 79, ftp: 21, 'ftp-data': 20, gopher: 70, hostname: 101, https: 443, ident: 113, irc: 194,
  klogin: 543, kshell: 544, lpd: 515, nntp: 119, pop2: 109, pop3: 110, smtp: 25, ssh: 22, sunrpc: 111, talk: 517, telnet: 23, time: 37, uucp: 540, whois: 43, www: 80, http: 80,
  bootpc: 68, bootps: 67, dnsix: 195, isakmp: 500, 'mobile-ip': 434, nameserver: 42, 'netbios-dgm': 138, 'netbios-ns': 137, 'netbios-ss': 139, 'non500-isakmp': 4500, ntp: 123,
  'pim-auto-rp': 496, rip: 520, snmp: 161, snmptrap: 162, syslog: 514, tacacs: 49, tftp: 69, who: 513, xdmcp: 177,
};
/** names of TCP ports that mean something else for UDP */
const TCP_ONLY: Record<string, number> = { cmd: 514, exec: 512, login: 513 };
/** the name IOS writes into the configuration; SSH and HTTPS stay numbers */
export function portName(p: number, proto = 'tcp'): string {
  if (proto === 'tcp') for (const [k, v] of Object.entries(TCP_ONLY)) if (v === p) return k;
  return Object.entries(PORT_NAMES).find(([k, v]) => v === p && !['dns', 'http', 'ssh', 'https'].includes(k))?.[0] ?? String(p);
}
export const portNo = (s: string | undefined, proto = 'tcp'): number => (s === undefined ? NaN : /^\d+$/.test(s) ? (Number(s) > 65535 ? NaN : Number(s)) : (proto === 'tcp' ? TCP_ONLY[s] : undefined) ?? PORT_NAMES[s] ?? NaN);

export const DSCP: Record<string, number> = { default: 0, cs1: 8, af11: 10, af12: 12, af13: 14, cs2: 16, af21: 18, af22: 20, af23: 22, cs3: 24, af31: 26, af32: 28, af33: 30, cs4: 32, af41: 34, af42: 36, af43: 38, cs5: 40, ef: 46, cs6: 48, cs7: 56 };
export const PREC: Record<string, number> = { routine: 0, priority: 1, immediate: 2, flash: 3, 'flash-override': 4, critical: 5, internet: 6, network: 7 };
export const TOS: Record<string, number> = { normal: 0, 'min-monetary-cost': 1, 'max-reliability': 2, 'max-throughput': 4, 'min-delay': 8 };
export const nameOfValue = (t: Record<string, number>, n: number): string => Object.entries(t).find(([, v]) => v === n)?.[0] ?? String(n);

/** ICMP messages an access list can name: type, and code when it is only one of them */
export const ICMP_TYPES: Record<string, [number, number?]> = {
  'administratively-prohibited': [3, 13], 'alternate-address': [6], 'conversion-error': [31], 'dod-host-prohibited': [3, 10], 'dod-net-prohibited': [3, 9], echo: [8], 'echo-reply': [0],
  'general-parameter-problem': [12, 0], 'host-isolated': [3, 8], 'host-precedence-unreachable': [3, 14], 'host-redirect': [5, 1], 'host-tos-redirect': [5, 3], 'host-tos-unreachable': [3, 12], 'host-unknown': [3, 7], 'host-unreachable': [3, 1],
  'information-reply': [16], 'information-request': [15], 'mask-reply': [18], 'mask-request': [17], 'mobile-redirect': [32], 'net-redirect': [5, 0], 'net-tos-redirect': [5, 2], 'net-tos-unreachable': [3, 11], 'net-unreachable': [3, 0], 'network-unknown': [3, 6],
  'no-room-for-option': [12, 2], 'option-missing': [12, 1], 'packet-too-big': [3, 4], 'parameter-problem': [12], 'port-unreachable': [3, 3], 'precedence-unreachable': [3, 15], 'protocol-unreachable': [3, 2], 'reassembly-timeout': [11, 1], redirect: [5],
  'router-advertisement': [9], 'router-solicitation': [10], 'source-quench': [4], 'source-route-failed': [3, 5], 'time-exceeded': [11], 'timestamp-reply': [14], 'timestamp-request': [13], traceroute: [30], 'ttl-exceeded': [11, 0], unreachable: [3],
};
const TYPE_OF: Record<string, number> = { echo: 8, 'echo-reply': 0, unreachable: 3, 'time-exceeded': 11, redirect: 5 };
/** type and code of an ICMP packet */
export const icmpNo = (p: Packet): [number, number] => [TYPE_OF[p.icmpType ?? 'echo'] ?? 8, p.icode ?? (p.icmpType === 'unreachable' ? 1 : 0)];

/** protocol numbers that have a name */
export const PROTO_NO: Record<string, number> = { ahp: 51, eigrp: 88, esp: 50, gre: 47, icmp: 1, igmp: 2, ipinip: 4, nos: 94, ospf: 89, pcp: 108, pim: 103, tcp: 6, udp: 17 };

export function aclKind(name: string): 'standard' | 'extended' | null {
  if (!/^\d+$/.test(name)) return null;
  const n = Number(name);
  if ((n >= 1 && n <= 99) || (n >= 1300 && n <= 1999)) return 'standard';
  if ((n >= 100 && n <= 199) || (n >= 2000 && n <= 2699)) return 'extended';
  return null;
}

export function portMatch(op: string | undefined, ports: number[] | undefined, p: number | undefined): boolean {
  if (!op) return true;
  if (p === undefined) return false;
  const [a, b] = ports || [];
  switch (op) {
    case 'eq':
      return !!ports?.includes(p);
    case 'neq':
      return p !== a;
    case 'gt':
      return p > a;
    case 'lt':
      return p < a;
    case 'range':
      return p >= Math.min(a, b) && p <= Math.max(a, b);
  }
  return false;
}

export function entryMatches(acl: Acl, e: AclEntry, pkt: Packet): boolean {
  if (e.remark !== undefined || e.off) return false;
  if (!wildMatch(pkt.src, e.src, e.srcWild)) return false;
  if (acl.type === 'standard') return true;
  if (!wildMatch(pkt.dst, e.dst, e.dstWild)) return false;
  if (e.proto !== 'ip' && e.proto !== pkt.proto && !(e.proto === '41' && pkt.proto === 'ipv6')) return false;
  if (e.fragments) return false; // no packet of the simulation is a later fragment
  const d = pkt.dscp ?? 0;
  if (e.dscp !== undefined && e.dscp !== d) return false;
  if (e.prec !== undefined && e.prec !== d >> 3) return false;
  if (e.tos !== undefined && e.tos !== ((d << 2) & 0x1e) >> 1) return false;
  if (e.proto === 'icmp' && e.icmpType) {
    const [type, code] = icmpNo(pkt);
    const [t, c] = ICMP_TYPES[e.icmpType] ?? [Number(e.icmpType), e.icmpCode];
    if (type !== t || (c !== undefined && code !== c)) return false;
  }
  if (e.proto === 'tcp' || e.proto === 'udp') {
    if (!portMatch(e.srcPortOp, e.srcPort, pkt.sport)) return false;
    if (!portMatch(e.dstPortOp, e.dstPort, pkt.dport)) return false;
    if (e.established && !(pkt.proto === 'tcp' && pkt.reply)) return false;
  }
  return true;
}

export interface AclResult {
  permit: boolean;
  entry?: AclEntry;
  implicit?: boolean;
  missing?: boolean;
}

/** Evaluate an ACL. A missing (undefined) ACL permits everything, exactly like IOS. */
export function evalAcl(acls: Record<string, Acl>, name: string | undefined, pkt: Packet, count = true): AclResult {
  if (!name) return { permit: true };
  const acl = acls[name];
  if (!acl) return { permit: true, missing: true };
  const real = acl.entries.filter((e) => e.remark === undefined);
  if (!real.length) return { permit: true, missing: true };
  for (const e of real) {
    if (entryMatches(acl, e, pkt)) {
      if (count) e.hits++;
      return { permit: e.action === 'permit', entry: e };
    }
  }
  return { permit: false, implicit: true };
}

function addrText(a: string, w: string): string {
  if (w === '0.0.0.0') return `host ${a}`;
  if (w === '255.255.255.255') return 'any';
  return `${a} ${w}`;
}

function portText(proto: string, op?: string, ports?: number[]): string {
  if (!op || !ports) return '';
  return ` ${op} ${ports.map((p) => portName(p, proto)).join(' ')}`;
}

/** text of an entry without the sequence number */
export function entryText(acl: Acl, e: AclEntry): string {
  if (e.remark !== undefined) return `remark ${e.remark}`;
  if (acl.type === 'standard') {
    const src = e.srcWild === '0.0.0.0' ? (acl.numbered ? e.src : `host ${e.src}`) : addrText(e.src, e.srcWild);
    return `${e.action} ${src}${e.log ? ' log' : ''}`;
  }
  let s = `${e.action} ${e.proto} ${addrText(e.src, e.srcWild)}${portText(e.proto, e.srcPortOp, e.srcPort)} ${addrText(e.dst, e.dstWild)}${portText(e.proto, e.dstPortOp, e.dstPort)}`;
  if (e.icmpType) s += ` ${e.icmpType}${e.icmpCode !== undefined ? ' ' + e.icmpCode : ''}`;
  if (e.established) s += ' established';
  if (e.dscp !== undefined) s += ` dscp ${nameOfValue(DSCP, e.dscp)}`;
  if (e.prec !== undefined) s += ` precedence ${nameOfValue(PREC, e.prec)}`;
  if (e.tos !== undefined) s += ` tos ${nameOfValue(TOS, e.tos)}`;
  if (e.fragments) s += ' fragments';
  if (e.timeRange) s += ` time-range ${e.timeRange}`;
  if (e.logInput) s += ' log-input';
  else if (e.log) s += ' log';
  return s;
}
