// Policy based routing: "ip policy route-map NAME" on the interface where packets come in.
// The route-map looks at the packet (access list, length) and gives it another next hop.
import type { Device, Iface, Packet, RouteMapEntry } from './types';
import { lpm, trackIsDown, type DerivedState } from './compute';
import { evalAcl } from './acl';
import { addrsOf, findIface, shortIfName } from './devices';
import { sameSubnet } from './ip';
import { key } from './l2';

export interface Policy {
  iface?: Iface;
  nextHop?: string;
  dscp?: number;
  text: string;
  entry: RouteMapEntry;
}

/** the interface to a next hop that is directly connected */
function wayTo(d: Device, st: DerivedState, ip: string): Iface | undefined {
  return d.interfaces.find((i) => st.up.get(key(d.id, i.name))?.proto && addrsOf(i).some((x) => sameSubnet(x.ip, ip, x.mask)));
}

/** undefined: no entry fits, or it says "deny": the packet follows the routing table */
export function policyFor(d: Device, st: DerivedState, name: string, pkt: Packet, count: boolean): Policy | undefined {
  const map = d.ios?.routeMaps?.[name];
  if (!map?.length) return undefined;
  for (const e of [...map].sort((a, b) => a.seq - b.seq)) {
    if (e.acls?.length && !e.acls.some((a) => {
      const r = evalAcl(d.ios!.acls, a, pkt, count);
      return r.permit && !r.missing;
    })) continue;
    if (e.lists?.length || e.tags?.length) continue; // these compare routes, not packets
    const size = pkt.size ?? 100;
    if (e.length && (size < e.length[0] || size > e.length[1])) continue;
    if (e.action === 'deny') return undefined;
    if (count) e.hits = { packets: (e.hits?.packets ?? 0) + 1, bytes: (e.hits?.bytes ?? 0) + size };
    const label = `route-map ${name}, permit, sequence ${e.seq}`;
    const out = (p: Partial<Policy>, t: string): Policy => ({ ...p, dscp: e.setDscp, entry: e, text: `Policy routing: ${label}: ${t}` });
    for (const v of [...(e.verify ?? [])].sort((a, b) => a.seq - b.seq)) {
      const i = wayTo(d, st, v.ip);
      if (i && !trackIsDown(d, st, { obj: v.track })) return out({ iface: i, nextHop: v.ip }, `next hop ${v.ip} (track ${v.track} is up)`);
    }
    for (const ip of e.nextHops ?? []) {
      const i = wayTo(d, st, ip);
      if (i) return out({ iface: i, nextHop: ip }, `next hop ${ip}`);
    }
    if (e.setIface) {
      const i = findIface(d, e.setIface);
      if (e.setIface === 'Null0') return out({}, 'to Null0');
      if (i && st.up.get(key(d.id, i.name))?.proto) return out({ iface: i, nextHop: pkt.dst }, `out of ${shortIfName(i.name)}`);
    }
    const r = lpm(st.routes.get(d.id) || [], pkt.dst);
    if (e.defNextHops?.length && (!r || r.mask === '0.0.0.0'))
      for (const ip of e.defNextHops) {
        const i = wayTo(d, st, ip);
        if (i) return out({ iface: i, nextHop: ip }, `no own route, so the default next hop ${ip}`);
      }
    return out({}, e.nextHops?.length || e.verify?.length || e.setIface ? 'the next hop cannot be used, so the routing table decides' : 'the routing table decides');
  }
  return undefined;
}
