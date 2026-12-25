// Helpers for the control plane: send a packet through the routing tables that are being
// calculated (without counters, translations or ARP entries), and find the exit interface.
import type { Device, Packet, Topology } from './types';
import { lpm, type DerivedState } from './compute';
import { sendPacket, type Delivery } from './sim';

export function probe(topo: Topology, st: DerivedState, d: Device, pkt: Packet): Delivery {
  return sendPacket({ topo, st, steps: [], commit: false, arpMiss: false, lastIngress: new Map(), quiet: true }, d.id, pkt, { noIcmpErrors: true });
}

/** exit interface and next hop for a destination (recursive lookup in the routing table) */
export function tableEgress(d: Device, st: DerivedState, dst: string): { iface: string; via?: string } | undefined {
  const routes = st.routes.get(d.id) || [];
  let r = lpm(routes, dst);
  for (let depth = 0; r && depth < 8; depth++) {
    const nh = r.nh[0];
    if (nh?.iface) return { iface: nh.iface, via: nh.ip };
    if (!nh?.ip) return undefined;
    r = lpm(routes, nh.ip, r);
  }
  return undefined;
}
