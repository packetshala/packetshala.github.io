// Parses the text of an ACL entry, e.g.
//   permit 192.168.1.0 0.0.0.255
//   deny tcp any host 10.1.1.10 eq 80 log
import type { AclEntry } from '../types';
import { isIp } from '../ip';
import { PORT_NAMES } from '../acl';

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
    const num = (s: string | undefined) => (s === undefined ? NaN : /^\d+$/.test(s) ? Number(s) : PORT_NAMES[s] ?? NaN);
    const a = num(t[i++]);
    if (isNaN(a)) return err(`% Invalid port after "${op}"`);
    if (op === 'range') {
      const b = num(t[i++]);
      if (isNaN(b)) return err('% Invalid port range');
      return { op, ports: [a, b] };
    }
    return { op, ports: [a] };
  };

  if (type === 'standard') {
    const s = addr(true);
    if ('error' in s) return s;
    e.src = s.a;
    e.srcWild = s.w;
  } else {
    const p = t[i++];
    if (!p) return err('% Incomplete command (protocol expected: ip | tcp | udp | icmp | ospf)');
    if (!['ip', 'tcp', 'udp', 'icmp', 'ospf', 'eigrp', 'gre', 'esp'].includes(p) && !/^\d+$/.test(p)) return err(`% Invalid protocol "${p}"`);
    e.proto = p;
    const s = addr(false);
    if ('error' in s) return s;
    e.src = s.a;
    e.srcWild = s.w;
    if (p === 'tcp' || p === 'udp') {
      const sp = port();
      if ('error' in sp) return sp;
      e.srcPortOp = sp.op;
      e.srcPort = sp.ports;
    }
    const d = addr(false);
    if ('error' in d) return d;
    e.dst = d.a;
    e.dstWild = d.w;
    if (p === 'tcp' || p === 'udp') {
      const dp = port();
      if ('error' in dp) return dp;
      e.dstPortOp = dp.op;
      e.dstPort = dp.ports;
    }
    if (p === 'icmp' && ['echo', 'echo-reply', 'unreachable', 'time-exceeded'].includes(t[i])) e.icmpType = t[i++];
    if (t[i] === 'established') {
      if (p !== 'tcp') return err('% "established" is only valid for tcp');
      e.established = true;
      i++;
    }
  }
  if (t[i] === 'log') {
    e.log = true;
    i++;
  }
  if (i < t.length) return err(`% Invalid input detected at "${t[i]}"`);
  return e;
}
