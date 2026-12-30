// A DNS question of a device that is no PC (an access point looks for its controller).
import type { Device, Topology } from './types';
import { appRequest } from './sim';

export function dnsLocal(topo: Topology, d: Device, server: string, name: string): string | undefined {
  const r = appRequest(topo, d.id, server, 'udp', 53, 'DNS', { commit: false });
  if (!r.ok || !r.device) return undefined;
  const n = name.toLowerCase();
  return r.device.services?.dns.records.find((x) => x.type === 'A' && (x.name.toLowerCase() === n || x.name.toLowerCase() === n.split('.')[0]))?.value;
}
