import type { CableType, DeviceType, Topology } from '../../engine/types';
import { findIface } from '../../engine/devices';
import { dhcpRenew } from '../../engine/services';
import { ping } from '../../engine/sim';

/** Device entry for a ScenarioSpec placed on a simple grid (col/row in "cells") */
export const at = (id: string, type: DeviceType, col: number, row: number, name?: string) => ({ id, type, x: Math.round(col * 170), y: Math.round(row * 130), ...(name ? { name } : {}) });

export function cable(t: Topology, a: string, ai: string, b: string, bi: string, kind: CableType = 'copper-straight') {
  const da = t.devices[a];
  const db = t.devices[b];
  const ia = findIface(da, ai)!;
  const ib = findIface(db, bi)!;
  t.links.push({ id: `S${t.links.length + 1}-${a}-${b}`, a: { device: a, iface: ia.name }, b: { device: b, iface: ib.name }, cable: kind });
  t.rev++;
}

export function host(t: Topology, id: string, ip: string, mask = '255.255.255.0', gw?: string, dns?: string) {
  const d = t.devices[id];
  d.interfaces[0].ip = ip;
  d.interfaces[0].mask = mask;
  d.host!.dhcp = false;
  d.host!.apipa = false;
  if (gw !== undefined) d.host!.gateway = gw;
  if (dns !== undefined) d.host!.dns = dns;
  t.rev++;
}

export function renew(t: Topology, ...ids: string[]) {
  for (const id of ids) {
    t.devices[id].host!.dhcp = true;
    dhcpRenew(t, id);
  }
  t.rev++;
}

export function pings(t: Topology, pairs: [string, string][]) {
  for (const [a, b] of pairs) ping(t, a, b, 2);
}

/** Standard device header shown before every solution script */
export const ENTER = 'enable\nconfigure terminal\n';
