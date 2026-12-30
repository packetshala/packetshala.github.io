// Wi-Fi: which client is connected to which access point, and why not. Security (open, WEP, WPA,
// WPA2, with a password or with RADIUS), hidden names, MAC filters, coverage, channels.
import type { Device, Iface, Link, Ssid, Topology } from './types';
import { askServer } from './aaa';
import { mkIface } from './devices';
import { defaultHw } from './hardware';
import { netTime } from './time';
import { channelOf, metres, overlaps, signal } from './radio';
import { wlansOf, wlcOf, type WlcSsid } from './wlc';

export { channelOf, dbm, metres, overlaps, signal } from './radio';

export const SECURITY: Record<Ssid['security'], string> = { open: 'Open', wep: 'WEP', 'wpa-psk': 'WPA Personal', 'wpa2-psk': 'WPA2 Personal', 'wpa-ent': 'WPA Enterprise', 'wpa2-ent': 'WPA2 Enterprise' };
export const isEnt = (s: Pick<Ssid, 'security'>): boolean => s.security.endsWith('-ent');
export const CHANNELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 36, 40, 44, 48, 149, 153, 157, 161];
export const isAp = (d: Device): boolean => d.type === 'ap' || (d.type === 'wrouter' && !d.tower);
/** 4G card of a router, phone or tablet */
export const simOf = (d: Device): Iface | undefined => d.interfaces.find((i) => i.name.startsWith('Cellular'));
export const radioOf = (d: Device): string => (d.type === 'ap' ? 'Radio0' : 'Wireless');
export const nicOf = (d: Device): Iface | undefined => d.interfaces.find((i) => i.kind === 'wireless');
/** a key that the standard does not allow: nobody can connect */
export function keyProblem(s: Pick<Ssid, 'security' | 'password'>): string | undefined {
  const k = s.password ?? '';
  if (s.security === 'wep' && !/^([0-9a-f]{10}|[0-9a-f]{26})$/i.test(k)) return 'a WEP key has 10 or 26 hexadecimal digits';
  if (s.security.endsWith('-psk') && (k.length < 8 || k.length > 63)) return 'the password must have 8 to 63 characters';
  return undefined;
}
/** the networks this access point sends: its own ones, or the ones of its controller */
export const usableSsids = (topo: Topology, ap: Device): (Ssid & Partial<WlcSsid>)[] => (ap.lwap ? wlansOf(topo, ap) : (ap.ssids ?? []).filter((s) => !s.off));
/** the network of a client that is connected to this access point */
export const ssidOf = (topo: Topology, ap: Device, c: Device | undefined): (Ssid & Partial<WlcSsid>) | undefined => usableSsids(topo, ap).find((s) => s.ssid === c?.wifi?.ssid);
/** the RADIUS login belongs to this access point, name and password; anything else needs a new login */
const eapKey = (ap: Device, s: Ssid, c: Device) => JSON.stringify([ap.id, s.ssid, s.security, c.wifi?.user ?? '', c.wifi?.password ?? '']);

export interface Heard {
  ap: Device;
  s: Ssid;
  signal: number;
  why?: string; // why the client cannot connect
  login?: boolean; // only the RADIUS login is missing
}
/** the networks around a client: the strongest first */
export function scan(topo: Topology, c: Device): Heard[] {
  const out: Heard[] = [];
  for (const ap of Object.values(topo.devices)) {
    if (!isAp(ap) || ap.hw?.off) continue;
    const sig = signal(ap, c);
    if (sig) for (const s of usableSsids(topo, ap)) out.push({ ap, s, signal: sig });
  }
  return out.sort((a, b) => b.signal - a.signal || (a.ap.id < b.ap.id ? -1 : 1));
}
/** may this client use the network it has chosen? */
export function tryJoin(c: Device, h: Heard): Heard {
  const { ap, s } = h;
  const f = s.macs ?? ap.radio?.filter;
  const mac = nicOf(c)?.mac.toLowerCase() ?? '';
  const listed = !!f?.macs.includes(mac);
  if (f && (f.mode === 'deny') === listed) return { ...h, why: `the MAC filter of ${ap.name} ${f.mode === 'deny' ? 'blocks' : 'does not list'} ${mac}` };
  const bad = keyProblem(s);
  if (bad) return { ...h, why: `${ap.name}: ${bad}` };
  if (isEnt(s)) {
    const e = c.runtime.eap;
    if (e?.k !== eapKey(ap, s, c)) return { ...h, login: true, why: 'the login with RADIUS has not started yet' };
    return e.ok ? h : { ...h, login: true, why: e.why ?? 'the RADIUS server refuses the user' };
  }
  if (s.security !== 'open' && (s.password ?? '') !== (c.wifi?.password ?? '')) return { ...h, why: `the ${s.security === 'wep' ? 'WEP key' : 'password'} is wrong` };
  return h;
}
/** where a client is, or the reason why it is nowhere */
export function wifiState(topo: Topology, c: Device): { on?: Heard; why?: string } {
  if (!c.wifi?.ssid) return { why: 'no network is chosen' };
  const nic = nicOf(c);
  if (!nic || nic.shutdown) return { why: 'the Wi-Fi card is off' };
  const same = scan(topo, c).filter((h) => h.s.ssid === c.wifi!.ssid);
  if (!same.length) {
    const far = Object.values(topo.devices).find((d) => isAp(d) && usableSsids(topo, d).some((s) => s.ssid === c.wifi!.ssid));
    return { why: far ? `${far.name} is too far away or switched off (${Math.round(metres(far, c))} m)` : `no access point sends the name "${c.wifi.ssid}" (capital letters count)` };
  }
  const all = same.map((h) => tryJoin(c, h));
  const on = all.find((h) => !h.why);
  return on ? { on } : { why: all[0].why };
}
export function wirelessLinks(topo: Topology): Link[] {
  const out: Link[] = [];
  for (const c of Object.values(topo.devices).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!c.wifi?.ssid) continue;
    const { on } = wifiState(topo, c);
    if (on) out.push({ id: `wl-${c.id}-${on.ap.id}`, a: { device: c.id, iface: nicOf(c)!.name }, b: { device: on.ap.id, iface: radioOf(on.ap) }, cable: 'wireless', derived: true });
  }
  const towers = Object.values(topo.devices).filter((d) => d.tower && !d.hw?.off);
  if (towers.length)
    for (const c of Object.values(topo.devices)) {
      const sim = simOf(c);
      if (!sim || sim.shutdown) continue;
      const best = towers.map((t) => ({ t, s: signal(t, c) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)[0];
      if (best) out.push({ id: `cell-${c.id}-${best.t.id}`, a: { device: c.id, iface: sim.name }, b: { device: best.t.id, iface: 'Wireless' }, cable: 'wireless', derived: true });
    }
  return out;
}
/** mobile data of a phone or tablet */
export function setMobileData(topo: Topology, d: Device, on: boolean): void {
  d.interfaces = d.interfaces.filter((i) => !i.name.startsWith('Cellular'));
  if (on) d.interfaces.push(mkIface(topo, 'Cellular0', 'wireless', 50000));
  if (on && d.host) d.host.dhcp = true;
  topo.rev++;
}

/** other access points that this client hears on the same or an overlapping channel */
export function disturbers(topo: Topology, c: Device, ap: Device): Device[] {
  return Object.values(topo.devices).filter((d) => d !== ap && isAp(d) && !d.hw?.off && usableSsids(topo, d).length > 0 && signal(d, c) > 0 && overlaps(channelOf(d), channelOf(ap)));
}
/** Mbit/s of a radio link: a weak signal and busy channels make it slow */
export function wifiSpeed(topo: Topology, c: Device, ap: Device): number {
  const s = signal(ap, c);
  const best = channelOf(ap) >= 36 ? 300 : 130;
  const step = s >= 75 ? 1 : s >= 55 ? 0.6 : s >= 35 ? 0.3 : 0.1;
  return Math.max(1, Math.round((best * step) / (1 + disturbers(topo, c, ap).length)));
}

/**
 * WPA Enterprise: the access point asks the RADIUS server for the user. Called when somebody
 * presses Connect, and while the time runs; true = a client has got in or was refused.
 */
export function wifiLogin(topo: Topology, only?: string): boolean {
  let hit = false;
  for (const c of Object.values(topo.devices)) {
    if (!c.wifi?.ssid || (only && c.id !== only)) continue;
    const { on } = wifiState(topo, c);
    if (on) continue;
    for (const h of scan(topo, c)) {
      if (h.s.ssid !== c.wifi.ssid || !isEnt(h.s)) continue;
      const t = tryJoin(c, h);
      if (!t.login) continue;
      const k = eapKey(h.ap, h.s, c);
      const old = c.runtime.eap;
      const now = netTime(topo);
      if (!only && old?.k === k && now - old.t < 30_000) break;
      const r = radiusLogin(topo, h.ap, h.s, c.wifi.user ?? '', c.wifi.password ?? '');
      c.runtime.eap = { k, ok: r.ok, why: r.why, t: now };
      topo.rev++;
      hit = true;
      break;
    }
  }
  return hit;
}
function radiusLogin(topo: Topology, ap: Device, s: Ssid, user: string, pw: string): { ok: boolean; why?: string } {
  const r = s.radius;
  if (!r?.ip) return { ok: false, why: `${(wlcOf(topo, ap) ?? ap).name} has no RADIUS server for "${s.ssid}"` };
  if (!user) return { ok: false, why: 'a user name is needed (WPA Enterprise)' };
  const from = wlcOf(topo, ap) ?? ap; // with a controller, the controller asks
  if (from.type === 'ap' && !ap.interfaces.some((i) => i.ip)) return { ok: false, why: `${ap.name} needs an IP address of its own to reach the RADIUS server` };
  const a = askServer(topo, from, { kind: 'radius', name: r.ip, ip: r.ip, key: r.key, port: r.port ?? 1812 }, user, pw);
  return a.answer === 'accept' ? { ok: true } : { ok: false, why: a.answer === 'reject' ? `the RADIUS server refuses "${user}": ${a.why}` : a.why };
}

/** a Wi-Fi card for a PC, server or printer */
export function addWifiCard(topo: Topology, d: Device): string | undefined {
  if (nicOf(d)) return 'There is already a Wi-Fi card';
  d.interfaces.push(mkIface(topo, 'Wireless0', 'wireless', 54000));
  d.wifi = {};
  (d.hw = d.hw ?? defaultHw(d.type)).wifi = true;
  topo.rev++;
  return undefined;
}
export function removeWifiCard(topo: Topology, d: Device): string | undefined {
  d.interfaces = d.interfaces.filter((i) => i.kind !== 'wireless');
  delete d.wifi;
  delete d.hw?.wifi;
  topo.rev++;
  return undefined;
}
