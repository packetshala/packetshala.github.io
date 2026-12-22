import type { Acl, AclEntry, Packet } from './types';
import { wildMatch } from './ip';

export const PORT_NAMES: Record<string, number> = {
  ftp: 21,
  'ftp-data': 20,
  ssh: 22,
  telnet: 23,
  smtp: 25,
  domain: 53,
  dns: 53,
  www: 80,
  http: 80,
  pop3: 110,
  ntp: 123,
  snmp: 161,
  bootps: 67,
  bootpc: 68,
  tftp: 69,
  https: 443,
  syslog: 514,
};

export function aclKind(name: string): 'standard' | 'extended' | null {
  if (!/^\d+$/.test(name)) return null;
  const n = Number(name);
  if ((n >= 1 && n <= 99) || (n >= 1300 && n <= 1999)) return 'standard';
  if ((n >= 100 && n <= 199) || (n >= 2000 && n <= 2699)) return 'extended';
  return null;
}

function portMatch(op: string | undefined, ports: number[] | undefined, p: number | undefined): boolean {
  if (!op) return true;
  if (p === undefined) return false;
  const [a, b] = ports || [];
  switch (op) {
    case 'eq':
      return p === a;
    case 'neq':
      return p !== a;
    case 'gt':
      return p > a;
    case 'lt':
      return p < a;
    case 'range':
      return p >= a && p <= b;
  }
  return false;
}

export function entryMatches(acl: Acl, e: AclEntry, pkt: Packet): boolean {
  if (e.remark !== undefined) return false;
  if (!wildMatch(pkt.src, e.src, e.srcWild)) return false;
  if (acl.type === 'standard') return true;
  if (!wildMatch(pkt.dst, e.dst, e.dstWild)) return false;
  if (e.proto !== 'ip') {
    if (e.proto === 'icmp' && pkt.proto !== 'icmp') return false;
    if (e.proto === 'tcp' && pkt.proto !== 'tcp') return false;
    if (e.proto === 'udp' && pkt.proto !== 'udp') return false;
    if (e.proto === 'ospf' && pkt.proto !== 'ospf') return false;
    if (e.proto === 'eigrp' && pkt.proto !== 'eigrp') return false;
    if (!['icmp', 'tcp', 'udp', 'ospf', 'eigrp'].includes(e.proto)) return false;
  }
  if (e.proto === 'icmp' && e.icmpType) {
    if (e.icmpType === 'echo' && pkt.icmpType !== 'echo') return false;
    if (e.icmpType === 'echo-reply' && pkt.icmpType !== 'echo-reply') return false;
    if (e.icmpType === 'unreachable' && pkt.icmpType !== 'unreachable') return false;
    if (e.icmpType === 'time-exceeded' && pkt.icmpType !== 'time-exceeded') return false;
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

function portText(op?: string, ports?: number[]): string {
  if (!op || !ports) return '';
  const name = (p: number) => Object.entries(PORT_NAMES).find(([k, v]) => v === p && !['dns', 'http'].includes(k))?.[0] ?? String(p);
  if (op === 'range') return ` range ${name(ports[0])} ${name(ports[1])}`;
  return ` ${op} ${name(ports[0])}`;
}

/** text of an entry without the action keyword prefix sequence number */
export function entryText(acl: Acl, e: AclEntry): string {
  if (e.remark !== undefined) return `remark ${e.remark}`;
  if (acl.type === 'standard') {
    const src = e.srcWild === '0.0.0.0' ? (acl.numbered ? e.src : `host ${e.src}`) : addrText(e.src, e.srcWild);
    return `${e.action} ${src}${e.log ? ' log' : ''}`;
  }
  let s = `${e.action} ${e.proto} ${addrText(e.src, e.srcWild)}${portText(e.srcPortOp, e.srcPort)} ${addrText(e.dst, e.dstWild)}${portText(e.dstPortOp, e.dstPort)}`;
  if (e.icmpType) s += ` ${e.icmpType}`;
  if (e.established) s += ' established';
  if (e.log) s += ' log';
  return s;
}
