// NAT between IPv6 and IPv4 (NAT-PT, "ipv6 nat ..."): an IPv6 packet becomes an IPv4 packet
// and back. An IPv4 host has a second address in the IPv6 world, an IPv6 host one in the
// IPv4 world. Both can be fixed (static), or taken from a pool when the first packet comes.
import type { Device, Iface, NatPtConfig, NatPtEntry, Packet } from './types';
import type { SimCtx } from './steps';
import { checkAcl6 } from './acl6';
import { evalAcl } from './acl';
import { findIface } from './devices';
import { fmt6, inPrefix6, parse6, parseCidr6 } from './ip6';
import { intToIp, ipToInt } from './ip';
import { netTime } from './time';
import { dbg } from './dbg';

export const natptOf = (d: Device): NatPtConfig => (d.ios!.natpt = d.ios!.natpt ?? { v6v4: [], v4v6: [], dyn64: [], dyn46: [], pools4: {}, pools6: {} });
const same6 = (a: string | undefined, b: string | undefined) => !!a && !!b && parse6(a) === parse6(b);
const seen = (d: Device, k: 'hits' | 'miss') => void ((d.runtime.natptStat = d.runtime.natptStat ?? { hits: 0, miss: 0, expired: 0 })[k]++);

/** the IPv4 host behind an IPv6 address */
function v4Behind(d: Device, i: Iface | undefined, v6: string): string | undefined {
  const c = d.ios!.natpt!;
  const s = c.v4v6.find((x) => same6(x.v6, v6));
  if (s) return s.v4;
  const e = d.runtime.natpt?.find((x) => same6(x.v4as6, v6));
  if (e?.v4) return e.v4;
  // "v4-mapped": the last 32 bits of the address are the IPv4 address
  const m = i?.natptPrefix?.mapped ? i.natptPrefix.prefix : undefined;
  const p = m ? parseCidr6(m) : null;
  const n = parse6(v6);
  return p && n !== null && inPrefix6(n, p.addr, p.len) ? intToIp(Number(n & 0xffffffffn)) : undefined;
}
const inNatPrefix = (d: Device, i: Iface | undefined, v6: string): boolean => {
  const n = parse6(v6);
  return [d.ios!.natpt?.prefix, i?.natptPrefix?.prefix].some((x) => {
    const p = x ? parseCidr6(x) : null;
    return !!p && n !== null && inPrefix6(n, p.addr, p.len);
  });
};

/** does an IPv6 packet that came in by this interface go to the IPv4 world? */
export function toV4(ctx: SimCtx, d: Device, i: Iface, pkt: Packet): { pkt: Packet; text: string } | { error: string } | undefined {
  const c = d.ios?.natpt;
  if (!c || !i.natpt) return undefined;
  const dst = v4Behind(d, i, pkt.dst);
  if (!dst) return inNatPrefix(d, i, pkt.dst) ? { error: `${d.name}: NAT-PT has no IPv4 address for ${pkt.dst} ("ipv6 nat v4v6 source IPV4 ${pkt.dst}")` } : undefined;
  const list = (d.runtime.natpt = d.runtime.natpt ?? []);
  const now = netTime(ctx.topo);
  let src = c.v6v4.find((x) => same6(x.v6, pkt.src))?.v4;
  let sport = pkt.sport;
  if (!src) {
    const old = list.find((e) => same6(e.v6, pkt.src) && e.proto === pkt.proto && (e.port6 === undefined || e.port6 === pkt.sport));
    if (old) {
      src = old.v6as4;
      sport = old.port4 ?? sport;
      if (ctx.commit) {
        old.t = now;
        seen(d, 'hits');
      }
    } else {
      for (const r of c.dyn64) {
        if (checkAcl6(d, r.acl, pkt, false)?.permit !== true) continue;
        const p = r.pool ? c.pools4[r.pool] : undefined;
        if (r.iface) src = findIface(d, r.iface)?.ip;
        else if (p) {
          const used = new Set(list.map((e) => e.v6as4));
          const mine = list.find((e) => same6(e.v6, pkt.src))?.v6as4;
          if (mine) src = mine;
          else for (let n = ipToInt(p.start); n <= ipToInt(p.end) && !src; n++) if (r.overload || !used.has(intToIp(n))) src = intToIp(n);
          if (!src) return { error: `${d.name}: the NAT-PT pool ${r.pool} has no free IPv4 address` };
        }
        if (!src) return { error: `${d.name}: NAT-PT rule "list ${r.acl}": ${r.iface ? `${r.iface} has no IPv4 address` : `the pool ${r.pool} does not exist`}` };
        const many = !!r.overload || !!r.iface;
        if (many) while (list.some((e) => e.v6as4 === src && e.port4 === sport && !same6(e.v6, pkt.src))) sport = (sport ?? 1024) + 1;
        if (ctx.commit) {
          list.push({ proto: pkt.proto, v6: pkt.src, v6as4: src, ...(many ? { port6: pkt.sport, port4: sport } : {}), t: now });
          seen(d, 'miss');
        } else (ctx.pt ??= []).push({ proto: pkt.proto, v6: pkt.src, v6as4: src, ...(many ? { port6: pkt.sport, port4: sport } : {}) });
        break;
      }
    }
  }
  if (!src) return { error: `${d.name}: NAT-PT has no IPv4 address for the sender ${pkt.src} ("ipv6 nat v6v4 source ...")` };
  dbg(ctx, d, 'ipv6 nat', () => `IPv6 NAT: IPv6->IPv4: src (${pkt.src}) -> (${src}), dst (${pkt.dst}) -> (${dst})`);
  const icmp = pkt.icmpType === 'packet-too-big' ? 'unreachable' : pkt.icmpType;
  return { pkt: { ...pkt, src, dst, sport, v6: undefined, icmpType: icmp }, text: `NAT-PT: the IPv6 packet becomes an IPv4 packet: ${pkt.src} -> ${src}, ${pkt.dst} -> ${dst}` };
}

/** is this IPv4 address one of those that NAT-PT uses? The router answers ARP for them */
export function natptOwns(d: Device, ip: string): boolean {
  const c = d.ios?.natpt;
  if (!c) return false;
  const n = ipToInt(ip);
  return c.v6v4.some((x) => x.v4 === ip) || c.dyn64.some((r) => r.pool && c.pools4[r.pool] && n >= ipToInt(c.pools4[r.pool].start) && n <= ipToInt(c.pools4[r.pool].end));
}

/** does an IPv4 packet that came in by this interface go to the IPv6 world? */
export function toV6(ctx: SimCtx, d: Device, i: Iface, pkt: Packet): { pkt: Packet; text: string } | { error: string } | undefined {
  const c = d.ios?.natpt;
  if (!c || !i.natpt) return undefined;
  const list = [...(d.runtime.natpt ?? []), ...(ctx.pt ?? [])];
  const s = c.v6v4.find((x) => x.v4 === pkt.dst);
  const e: NatPtEntry | undefined = s ? undefined : list.find((x) => x.v6as4 === pkt.dst && x.proto === pkt.proto && (x.port4 === undefined || x.port4 === pkt.dport));
  const dst = s?.v6 ?? e?.v6;
  if (!dst) return natptOwns(d, pkt.dst) ? { error: `${d.name}: NAT-PT has no IPv6 host for ${pkt.dst} at the moment (only a static rule lets the IPv4 side begin)` } : undefined;
  // the address of the IPv4 host in the IPv6 world
  let src = c.v4v6.find((x) => x.v4 === pkt.src)?.v6 ?? list.find((x) => x.v4 === pkt.src)?.v4as6;
  if (!src)
    for (const r of c.dyn46) {
      const a = evalAcl(d.ios!.acls, r.acl, pkt, false);
      const p = c.pools6[r.pool];
      if (!a.permit || a.missing || !p) continue;
      const used = new Set(list.map((x) => x.v4as6));
      for (let n = parse6(p.start)!; n <= parse6(p.end)! && !src; n++) if (!used.has(fmt6(n))) src = fmt6(n);
      if (src && ctx.commit) (d.runtime.natpt = d.runtime.natpt ?? []).push({ proto: '---', v6: '', v6as4: '', v4: pkt.src, v4as6: src, t: netTime(ctx.topo) });
      break;
    }
  if (!src) {
    const m = d.interfaces.find((x) => x.natptPrefix?.mapped)?.natptPrefix?.prefix;
    const p = m ? parseCidr6(m) : null;
    if (p) src = fmt6(p.addr | BigInt(ipToInt(pkt.src)));
  }
  if (!src) return { error: `${d.name}: NAT-PT has no IPv6 address for the sender ${pkt.src} ("ipv6 nat v4v6 source ${pkt.src} IPV6")` };
  if (ctx.commit) {
    const live = d.runtime.natpt?.find((x) => x === e);
    if (live) live.t = netTime(ctx.topo);
    seen(d, 'hits');
  }
  dbg(ctx, d, 'ipv6 nat', () => `IPv6 NAT: IPv4->IPv6: src (${pkt.src}) -> (${src}), dst (${pkt.dst}) -> (${dst})`);
  return { pkt: { ...pkt, src, dst, dport: e?.port6 ?? pkt.dport, v6: true }, text: `NAT-PT: the IPv4 packet becomes an IPv6 packet: ${pkt.src} -> ${src}, ${pkt.dst} -> ${dst}` };
}
