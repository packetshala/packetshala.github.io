// VTP (VLAN Trunking Protocol): switches of one domain that are connected by trunks use the
// VLAN list with the highest configuration revision. Servers and clients take it over,
// transparent switches only pass it on.
import { debugging, debugLine } from './console';
import type { Device, Iface, Link, Topology } from './types';
import type { DerivedState } from './compute';
import { isSwitchType } from './devices';
import { key } from './l2';

type PeerOf = (dev: string, ifn: string) => { dev: Device; iface: Iface; link: Link } | null;
export const vtpMode = (d: Device): string => (d.ios?.vtpMode ?? 'server').toLowerCase();
export const vtpPassword = (d: Device): string => d.ios?.extraLines.find((l) => l.startsWith('__vtp_password '))?.slice(15) ?? '';
/** only the normal range VLANs 1-1005 are announced */
const announced = (d: Device) => Object.fromEntries(Object.entries(d.ios!.vlans).filter(([v]) => Number(v) < 1006));

/** a VLAN was changed on a switch: a VTP server raises its revision */
export function vtpChanged(d: Device) {
  if (!d.ios?.vtpDomain || vtpMode(d) !== 'server') return;
  d.ios.vtpRev = (d.ios.vtpRev ?? 0) + 1;
}

export function syncVtp(topo: Topology, st: DerivedState, peerOf: PeerOf) {
  const sw = Object.values(topo.devices).filter((d) => isSwitchType(d.type) && d.ios?.vlans && !st.off.has(d.id));
  if (!sw.some((d) => d.ios!.vtpDomain)) return;
  const trunk = (d: Device, i: Iface) => st.up.get(key(d.id, i.name))?.line && st.oper.get(key(d.id, i.name))?.mode === 'trunk';
  const next = new Map<string, Device[]>();
  for (const d of sw) {
    const l: Device[] = [];
    for (const i of d.interfaces) {
      if (!i.switchport || i.kind !== 'eth' || !trunk(d, i)) continue;
      const p = peerOf(d.id, i.name);
      if (p && isSwitchType(p.dev.type) && p.iface.switchport && trunk(p.dev, p.iface) && !l.includes(p.dev)) l.push(p.dev);
    }
    next.set(d.id, l);
  }
  const done = new Set<string>();
  for (const first of sw) {
    if (done.has(first.id)) continue;
    const comp = [first];
    done.add(first.id);
    for (let n = 0; n < comp.length; n++) {
      for (const p of next.get(comp[n].id) || []) {
        if (!done.has(p.id)) {
          done.add(p.id);
          comp.push(p);
        }
      }
    }
    if (comp.length < 2) continue;
    // a switch without a domain name takes the one it hears first
    for (let round = 0; round < comp.length; round++) {
      for (const d of comp) {
        if (d.ios!.vtpDomain || vtpMode(d) === 'transparent') continue;
        const from = (next.get(d.id) || []).find((p) => p.ios!.vtpDomain);
        if (from) d.ios!.vtpDomain = from.ios!.vtpDomain;
      }
    }
    const groups = new Map<string, Device[]>();
    for (const d of comp) {
      if (!d.ios!.vtpDomain || vtpMode(d) === 'transparent') continue;
      const k = `${d.ios!.vtpDomain}|${vtpPassword(d)}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(d);
    }
    for (const g of groups.values()) {
      const top = [...g].sort((a, b) => (b.ios!.vtpRev ?? 0) - (a.ios!.vtpRev ?? 0))[0];
      const rev = top.ios!.vtpRev ?? 0;
      for (const d of g) {
        if (d === top || (d.ios!.vtpRev ?? 0) >= rev) continue;
        const own = Object.fromEntries(Object.entries(d.ios!.vlans).filter(([v]) => Number(v) >= 1006));
        d.ios!.vlans = { ...JSON.parse(JSON.stringify(announced(top))), ...own };
        d.ios!.vtpRev = rev;
        if (debugging(d, 'sw-vlan vtp events')) for (const x of [`VTP LOG RUNTIME: Summary packet received, domain = ${d.ios!.vtpDomain}, rev = ${rev}, followers = 1, length 77, trunk Fa0/1`, 'VTP LOG RUNTIME: Summary packet rev ' + rev + ' greater than domain ' + d.ios!.vtpDomain + ' rev', 'VTP LOG RUNTIME: Subset packet received, domain = ' + d.ios!.vtpDomain + ', rev = ' + rev, 'VTP LOG RUNTIME: Transmit vtp summary, domain ' + d.ios!.vtpDomain + ', rev ' + rev]) debugLine(topo, d, x);
      }
    }
  }
}
