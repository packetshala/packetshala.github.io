// Tunnel interfaces (GRE, or IPsec with "tunnel mode ipsec ipv4"): when the line protocol is
// up, which tunnel is the other end, and recursive routing.
import type { Device, Iface, Packet, Topology } from './types';
import { deviceRoutes, type DerivedState } from './compute';
import { findIface } from './devices';
import { isIp, sameSubnet } from './ip';
import { negotiateTunnel, type IkeResult } from './ipsec';
import { probe, tableEgress } from './probe';
import { key } from './l2';

export interface TunnelInfo {
  up: boolean;
  src?: string;
  dst?: string;
  why?: string; // reason why the line protocol is down
  peer?: { device: string; iface: string }; // the other end, when packets pass in both directions
  problem?: string; // line protocol up, but the other end does not fit
  recursive?: boolean;
  ike?: IkeResult;
}

export const tunnelIfaces = (d: Device): Iface[] => (deviceRoutes(d) ? d.interfaces.filter((i) => i.kind === 'tunnel') : []);
const modeOf = (i: Iface) => i.tunMode ?? 'gre';
/** 6to4 and ISATAP: the IPv4 address of the other end is a part of the IPv6 address */
export const isAuto = (i: Iface) => i.tunMode === '6to4' || i.tunMode === 'isatap';
/** protocol of the outer packet */
export const outerProto = (i: Iface): 'gre' | 'esp' | 'ipv6' => (modeOf(i) === 'ipsec' || i.tunProtect ? 'esp' : modeOf(i) === 'gre' ? 'gre' : 'ipv6');

export function tunnelSource(d: Device, st: DerivedState, i: Iface): string | undefined {
  if (!i.tunSource) return undefined;
  if (isIp(i.tunSource)) return d.interfaces.some((x) => x.ip === i.tunSource && st.up.get(key(d.id, x.name))?.proto) ? i.tunSource : undefined;
  const s = findIface(d, i.tunSource);
  return s?.ip && st.up.get(key(d.id, s.name))?.proto ? s.ip : undefined;
}

/** the tunnel interface on device d that takes a GRE packet src -> dst */
export function tunnelFor(d: Device, st: DerivedState, src: string, dst: string, k: number | undefined, mode: string): { iface?: Iface; why?: string } {
  const all = tunnelIfaces(d).filter((i) => !i.shutdown);
  if (!all.length) return { why: `${d.name} has no tunnel interface` };
  const m = all.filter((i) => tunnelSource(d, st, i) === dst && (isAuto(i) || i.tunDest === src));
  if (!m.length) return { why: `${d.name} has no tunnel with "tunnel source" ${dst} and "tunnel destination ${src}"` };
  const same = m.filter((i) => modeOf(i) === mode);
  if (!same.length) return { why: `the tunnel mode is not the same on both ends (${mode} / ${modeOf(m[0])})` };
  const ok = same.find((i) => i.tunKey === k);
  return ok ? { iface: ok } : { why: `the tunnel key is not the same on both ends (${k ?? 'none'} / ${same[0].tunKey ?? 'none'})` };
}

/** calculate the state of all tunnels from the routing tables; returns true when something changed */
export function resolveTunnels(topo: Topology, st: DerivedState): boolean {
  let changed = false;
  st.ike.clear();
  const before = st.tunnels;
  const next = new Map<string, TunnelInfo>();
  for (const d of Object.values(topo.devices)) {
    for (const i of tunnelIfaces(d)) {
      const k = key(d.id, i.name);
      const t: TunnelInfo = { up: false, src: tunnelSource(d, st, i), dst: i.tunDest, recursive: before.get(k)?.recursive };
      next.set(k, t);
      if (i.shutdown) t.why = 'administratively down';
      else if (st.off.has(d.id)) t.why = `${d.name} has no power`;
      else if (!i.tunSource) t.why = '"tunnel source" is missing';
      else if (!i.tunDest && !isAuto(i)) t.why = '"tunnel destination" is missing';
      else if (!t.src) t.why = `the tunnel source ${i.tunSource} is down or has no IP address`;
      else if (!i.tunDest) t.up = true;
      else {
        const eg = tableEgress(d, st, i.tunDest);
        if (!eg) t.why = `no route to the tunnel destination ${i.tunDest}`;
        else if (eg.iface === i.name) t.recursive = true;
        else t.up = true;
      }
      if (t.recursive) {
        t.up = false;
        t.why = `recursive routing: the best route to the tunnel destination ${i.tunDest} goes through the tunnel itself`;
      }
    }
  }
  // the other end
  for (const [k, t] of next) {
    if (!t.up || !t.dst) continue;
    const [dev, ifn] = k.split('|');
    const d = topo.devices[dev];
    const i = findIface(d, ifn)!;
    const gre = (src: string, dst: string, reply: boolean): Packet => ({ src, dst, proto: outerProto(i), ttl: 255, key: i.tunKey, reply: reply || undefined });
    const fwd = probe(topo, st, d, gre(t.src!, t.dst!, false));
    if (!fwd.ok) t.problem = `the tunnel packets do not reach ${t.dst}: ${fwd.reason}`;
    else {
      const pd = fwd.device!;
      const f = tunnelFor(pd, st, t.src!, fwd.pkt.dst, i.tunKey, modeOf(i));
      if (!f.iface) t.problem = f.why;
      else {
        const pk = key(pd.id, f.iface.name);
        const back = probe(topo, st, pd, gre(fwd.pkt.dst, t.src!, true));
        if (!next.get(pk)?.up) t.problem = `${f.iface.name} on ${pd.name} is down (${next.get(pk)?.why ?? 'unknown reason'})`;
        else if (!back.ok) t.problem = `the packets of the other end do not come back: ${back.reason}`;
        else {
          t.ike = negotiateTunnel(topo, st, { d, i, ip: t.src! }, { d: pd, i: f.iface, ip: t.dst! });
          if (!t.ike.ok) t.problem = `IPsec: ${t.ike.reason}`;
          else {
            t.peer = { device: pd.id, iface: f.iface.name };
            if (i.ip && f.iface.ip && !sameSubnet(i.ip, f.iface.ip, i.mask!)) t.problem = `the tunnel addresses ${i.ip} and ${f.iface.ip} are not in the same subnet`;
          }
        }
      }
    }
  }
  for (const [k, t] of next) {
    const [dev, ifn] = k.split('|');
    const i = findIface(topo.devices[dev], ifn)!;
    // keepalives need an answer; an IPsec tunnel is up only when the SA exists
    if (t.up && !t.peer && (i.tunKeepalive || modeOf(i) === 'ipsec')) {
      t.up = false;
      t.why = `${i.tunKeepalive ? 'no answer to the keepalives' : 'no IPsec SA'}: ${t.problem}`;
    }
    const o = before.get(k);
    if (o?.up !== t.up || o?.peer?.device !== t.peer?.device || o?.peer?.iface !== t.peer?.iface) changed = true;
  }
  for (const t of next.values()) if (t.peer && !next.get(key(t.peer.device, t.peer.iface))?.up) t.peer = undefined;
  st.tunnels = next;
  for (const [k, t] of next) {
    const [dev, ifn] = k.split('|');
    st.up.set(k, { admin: !findIface(topo.devices[dev], ifn)!.shutdown, line: !findIface(topo.devices[dev], ifn)!.shutdown, proto: t.up, why: t.up ? undefined : t.why });
  }
  return changed;
}
