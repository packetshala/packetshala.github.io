// Parses the text of an ACL entry, e.g.
//   permit 192.168.1.0 0.0.0.255
//   deny tcp any host 10.1.1.10 eq 80 log
import type { AclEntry } from '../types';
import { isIp } from '../ip';
import { DSCP, ICMP_TYPES, portNo, PREC, PROTO_NO, TOS } from '../acl';

export function parseAclEntry(type: 'standard' | 'extended', text: string, seq: number): AclEntry | { error: string } {
  const t = text.trim().split(/\s+/).map((x) => x.toLowerCase());
  let i = 0;
  const err = (m: string) => ({ error: m });
  const action = t[i++];
  if (action !== 'permit' && action !== 'deny') return err(`% Invalid input: expected "permit" or "deny" (got "${action ?? ''}")`);
  const e: AclEntry = { seq, action, proto: 'ip', src: '0.0.0.0', srcWild: '255.255.255.255', dst: '0.0.0.0', dstWild: '255.255.255.255', hits: 0 };

  const addr = (forStd: boolean): { a: string; w: string } | { error: string } => {
    const x = t[i];
    if (x === undefined) return err('% Incomplete command (address expected: any | host A.B.C.D | A.B.C.D wildcard)');
    if (x === 'any') {
      i++;
      return { a: '0.0.0.0', w: '255.255.255.255' };
    }
    if (x === 'host') {
      i++;
      if (!isIp(t[i])) return err('% Invalid input: "host" must be followed by an IP address');
      return { a: t[i++], w: '0.0.0.0' };
    }
    if (isIp(x)) {
      i++;
      if (isIp(t[i])) return { a: x, w: t[i++] };
      if (forStd) return { a: x, w: '0.0.0.0' };
      return err(`% Incomplete address: "${x}" must be followed by a wildcard mask (or use "host ${x}")`);
    }
    return err(`% Invalid input "${x}": expected any | host A.B.C.D | A.B.C.D wildcard`);
  };
  const port = (): { op?: string; ports?: number[] } | { error: string } => {
    const op = t[i];
    if (!['eq', 'neq', 'gt', 'lt', 'range'].includes(op)) return {};
    i++;
    const a = portNo(t[i++], e.proto);
    if (isNaN(a)) return err(`% Invalid port after "${op}"`);
    if (op === 'range') {
      const b = portNo(t[i++], e.proto);
      if (isNaN(b)) return err('% Invalid port range');
      return { op, ports: [a, b] };
    }
    // "eq 80 443 8080": up to ten ports
    const ports = [a];
    while (op === 'eq' && ports.length < 10 && t[i] !== undefined && !isNaN(portNo(t[i], e.proto)) && !isIp(t[i])) ports.push(portNo(t[i++], e.proto));
    return { op, ports };
  };

  if (type === 'standard') {
    const s = addr(true);
    if ('error' in s) return s;
    e.src = s.a;
    e.srcWild = s.w;
  } else {
    let p = t[i++];
    if (!p) return err('% Incomplete command (protocol expected: ip | tcp | udp | icmp | ospf)');
    if (/^\d+$/.test(p)) p = Object.entries(PROTO_NO).find(([, n]) => n === Number(p))?.[0] ?? p;
    if (p !== 'ip' && !(p in PROTO_NO) && !(/^\d+$/.test(p) && Number(p) < 256)) return err(`% Invalid protocol "${p}"`);
    e.proto = p;
    const s = addr(false);
    if ('error' in s) return s;
    e.src = s.a;
    e.srcWild = s.w;
    const ports = p === 'tcp' || p === 'udp';
    if (ports) {
      const sp = port();
      if ('error' in sp) return sp;
      e.srcPortOp = sp.op;
      e.srcPort = sp.ports;
    }
    const d = addr(false);
    if ('error' in d) return d;
    e.dst = d.a;
    e.dstWild = d.w;
    if (ports) {
      const dp = port();
      if ('error' in dp) return dp;
      e.dstPortOp = dp.op;
      e.dstPort = dp.ports;
    }
    if (p === 'icmp' && t[i] !== undefined) {
      if (/^\d+$/.test(t[i]) && Number(t[i]) < 256) {
        e.icmpType = t[i++];
        if (/^\d+$/.test(t[i] ?? '')) e.icmpCode = Number(t[i++]);
      } else if (t[i] in ICMP_TYPES) e.icmpType = t[i++];
    }
    /** a value by name or by number */
    const value = (names: Record<string, number>, max: number): number | undefined => {
      const x = t[i++];
      if (x === undefined) return undefined;
      return /^\d+$/.test(x) ? (Number(x) <= max ? Number(x) : undefined) : names[x];
    };
    for (;;) {
      const w = t[i];
      if (w === 'established') {
        if (p !== 'tcp') return err('% "established" is only valid for tcp');
        e.established = true;
        i++;
      } else if (w === 'dscp' || w === 'precedence' || w === 'tos') {
        i++;
        const v = w === 'dscp' ? value(DSCP, 63) : w === 'precedence' ? value(PREC, 7) : value(TOS, 15);
        if (v === undefined) return err(`% Invalid ${w} value`);
        e[w === 'precedence' ? 'prec' : w] = v;
      } else if (w === 'fragments') {
        e.fragments = true;
        i++;
      } else if (w === 'time-range') {
        i++;
        if (!t[i]) return err('% Incomplete command (name of the time range expected)');
        e.timeRange = text.trim().split(/\s+/)[i++];
      } else break;
    }
  }
  if (t[i] === 'log' || (type === 'extended' && t[i] === 'log-input')) {
    e.log = true;
    if (t[i] === 'log-input') e.logInput = true;
    i++;
  }
  if (i < t.length) return err(`% Invalid input detected at "${t[i]}"`);
  return e;
}
