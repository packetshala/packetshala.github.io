// Wireless LAN Controller and its lightweight access points: how an access point finds the
// controller (CAPWAP discovery and join), which networks it gets, channels, tunnel VLANs.
import type { Device, Iface, Ssid, Topology, Wlan, WlcCfg } from './types';
import { getState, isUp } from './compute';
import { defaultServices, mkIface } from './devices';
import { appRequest } from './sim';
import { dnsLocal } from './wlcdns';
import { l2Flood } from './l2';
import { logOf, overlaps, signal } from './radio';
import { netTime } from './time';

export const CAPWAP = 5246;
export const MAX_WLANS = 16;

export function defaultWlc(): WlcCfg {
  return { wlans: [], radius: [], aps: {}, macs: [], admin: { user: 'admin', pw: 'Cisco123' } };
}
export function wlcServices() {
  const s = defaultServices();
  for (const k of ['dns', 'ftp', 'tftp', 'ntp', 'syslog', 'dhcp'] as const) s[k].enabled = false;
  s.http.enabled = true;
  s.http.https = true;
  s.dhcp.pools = [];
  return s;
}

/** the VLAN on the cable for an interface of the controller: 0 = untagged */
export const wlcVlan = (w: Device, name: string): number => w.interfaces.find((i) => i.name === name)?.vlanId ?? 0;
export const mgmtOf = (w: Device): Iface => w.interfaces.find((i) => i.name === 'management')!;

/** save an interface of the controller; the dynamic ones are created on demand */
export function setWlcIface(topo: Topology, w: Device, name: string, v: { vlan: number; ip?: string; mask?: string; gw?: string }): string | undefined {
  if (!Number.isInteger(v.vlan) || v.vlan < 0 || v.vlan > 4094) return 'The VLAN must be 0 (untagged) to 4094';
  const other = w.interfaces.find((i) => i.kind === 'vlan' && i.name !== name && (i.vlanId ?? 0) === v.vlan);
  if (other) return `VLAN ${v.vlan} already belongs to the interface "${other.name}"`;
  if (!/^[\w-]{1,32}$/.test(name)) return 'The name needs 1 to 32 letters, digits, - or _';
  const known = w.interfaces.find((x) => x.name === name);
  if (known && known.kind !== 'vlan') return 'This is the name of a port';
  const i = known ?? mkIface(topo, name, 'vlan', 1_000_000);
  if (!known) w.interfaces.push(i);
  Object.assign(i, { vlanId: v.vlan, ip: v.ip || undefined, mask: v.ip ? v.mask : undefined, shutdown: false });
  if (name === 'management') w.apGateway = v.gw || undefined;
  topo.rev++;
  return undefined;
}
export function removeWlcIface(topo: Topology, w: Device, name: string): string | undefined {
  if (name === 'management') return 'The management interface cannot be deleted';
  const used = w.wlc!.wlans.find((x) => x.iface === name);
  if (used) return `The WLAN "${used.profile}" uses this interface`;
  w.interfaces = w.interfaces.filter((i) => i.name !== name);
  topo.rev++;
  return undefined;
}

/** the controller an access point has joined (and that still works) */
export function wlcOf(topo: Topology, ap: Device): Device | undefined {
  const id = ap.lwap ? ap.runtime.capwap?.wlc : undefined;
  const w = id ? topo.devices[id] : undefined;
  return w?.wlc && !w.hw?.off ? w : undefined;
}
export const apsOf = (topo: Topology, w: Device): Device[] => Object.values(topo.devices).filter((d) => d.lwap && d.runtime.capwap?.wlc === w.id);

/** a wireless network that comes from a controller */
export interface WlcSsid extends Ssid {
  wlan: Wlan;
  tunnel: boolean; // the frames of the clients go through the CAPWAP tunnel to the controller
}
export function wlansOf(topo: Topology, ap: Device): WlcSsid[] {
  const w = wlcOf(topo, ap);
  if (!w) return [];
  const c = w.wlc!;
  const mine = c.aps[ap.id];
  return c.wlans
    .filter((x) => x.on && (!mine?.wlans || mine.wlans.includes(x.id)))
    .map((x) => {
      const r = c.radius[x.radius ?? 0];
      return {
        ssid: x.ssid, security: x.security, password: x.password, hidden: x.hidden, wlan: x,
        vlan: mine?.flex && x.local ? (x.localVlan ?? 1) : wlcVlan(w, x.iface),
        tunnel: !(mine?.flex && x.local),
        radius: r && { ip: r.ip, key: r.key, port: r.port },
        macs: x.macFilter ? { mode: 'permit' as const, macs: c.macs.map((m) => m.mac) } : undefined,
      };
    });
}

// ---------------------------------------------------------------------------
// discovery and join
// ---------------------------------------------------------------------------
/** "f104.c0a8.0a05": the controller addresses in DHCP option 43 */
export function option43(hex: string): string[] {
  if (/^\d+(\.\d+){3}$/.test(hex)) return [hex];
  const h = hex.replace(/[^0-9a-f]/gi, '').toLowerCase();
  if (!h.startsWith('f1')) return [];
  const n = parseInt(h.slice(2, 4), 16);
  const b = (h.slice(4, 4 + n * 2).match(/../g) ?? []).map((x) => parseInt(x, 16));
  const out: string[] = [];
  for (let i = 0; i + 3 < b.length; i += 4) out.push(b.slice(i, i + 4).join('.'));
  return out;
}

/** all controller addresses this access point can find, and how */
export function discover(topo: Topology, ap: Device): { ip: string; how: string }[] {
  const out: { ip: string; how: string }[] = [];
  const add = (ip: string | undefined, how: string) => ip && !out.some((x) => x.ip === ip) && out.push({ ip, how });
  add(ap.lwap?.primary, 'typed in on the access point');
  const st = getState(topo);
  const g = ap.interfaces.find((i) => i.name === 'GigabitEthernet0')!;
  if (!g.ip) return out;
  for (const e of l2Flood(topo, st, ap.id, g.name, { srcMac: g.mac, srcIp: g.ip, kind: 'bcast' }).endpoints) {
    const d = topo.devices[e.device];
    if (d.wlc && e.iface === 'management') add(mgmtOf(d).ip, 'broadcast in its own network');
  }
  for (const ip of ap.lwap?.opt43 ?? []) add(ip, 'DHCP option 43');
  if (ap.lwap?.dns) add(dnsLocal(topo, ap, ap.lwap.dns, `CISCO-CAPWAP-CONTROLLER${ap.lwap.domain ? `.${ap.lwap.domain}` : ''}`), 'the DNS name CISCO-CAPWAP-CONTROLLER');
  return out;
}

/** try to join a controller. undefined = joined, else the reason */
export function joinWlc(topo: Topology, ap: Device): string | undefined {
  const g = ap.interfaces.find((i) => i.name === 'GigabitEthernet0')!;
  const rt = (ap.runtime.capwap ??= {});
  const old = rt.wlc;
  const fail = (why: string) => {
    if (old && topo.devices[old]?.wlc) logOf(topo.devices[old], topo, `AP ${ap.name} disassociated: ${why}`);
    if (old || rt.why !== why) topo.rev++;
    delete rt.wlc;
    rt.why = why;
    return why;
  };
  if (!isUp(getState(topo), ap.id, g.name)) return fail('the cable or the power is missing');
  if (!g.ip) return fail('it has no IP address yet (DHCP, or a static one)');
  const found = discover(topo, ap);
  if (!found.length) return fail('it finds no controller: no controller in its own network, no DHCP option 43, no DNS name and no typed address');
  const why: string[] = [];
  for (const f of found) {
    const r = appRequest(topo, ap.id, f.ip, 'udp', CAPWAP, 'CAPWAP', { commit: false });
    if (!r.ok || !r.device?.wlc) {
      why.push(`${f.ip} (${f.how}): ${r.ok ? 'this is not a controller' : r.reason}`);
      continue;
    }
    const w = r.device;
    if (old !== w.id) {
      Object.assign(rt, { wlc: w.id, how: f.how, since: netTime(topo) });
      delete rt.why;
      w.wlc!.aps[ap.id] ??= {};
      logOf(w, topo, `AP ${ap.name} (${g.ip}) joined with CAPWAP, found by ${f.how}`);
      topo.rev++;
    }
    return undefined;
  }
  return fail(why.join('; '));
}

/** automatic channels (RRM): neighbours get 1, 6 and 11 */
function autoChannels(topo: Topology): boolean {
  let hit = false;
  const all = Object.values(topo.devices).filter((d) => d.type === 'ap' || d.type === 'wrouter');
  const done = all.filter((d) => !d.lwap || !wlcOf(topo, d) || wlcOf(topo, d)!.wlc!.aps[d.id]?.channel);
  for (const ap of all.filter((d) => !done.includes(d))) {
    const load = (c: number) => done.reduce((n, d) => n + (overlaps(d.radio?.channel ?? 6, c) ? signal(d, ap) : 0), 0);
    const best = [1, 6, 11].reduce((a, b) => (load(b) < load(a) ? b : a));
    if (ap.radio?.channel !== best) {
      (ap.radio ??= {}).channel = best;
      hit = true;
    }
    done.push(ap);
  }
  return hit;
}

const seen = new WeakMap<Topology, { rev: number; at: number }>();
/** called while the time runs: after every change of the network, and every 30 seconds */
export function wlcTick(topo: Topology, now = false): void {
  const aps = Object.values(topo.devices).filter((d) => d.lwap);
  if (!aps.length) return;
  const t = netTime(topo);
  const s = seen.get(topo);
  if (!now && s && s.rev === topo.rev && t - s.at < 30_000) return;
  for (const ap of aps) joinWlc(topo, ap);
  if (autoChannels(topo)) topo.rev++;
  seen.set(topo, { rev: topo.rev, at: t });
}
