// Scenario builder: creates a topology from a compact spec and configures
// IOS devices by running real CLI commands through the CLI engine.
import type { CableFault, CableType, DeviceType, FirewallRule, MailClient, PublicHost, ServerServices, Ssid, Topology, WRouterCfg } from './types';
import { createDevice, emptyTopology, findIface, isIosDevice } from './devices';
import { Session } from './cli/session';
import { dhcpRenew } from './services';
import { bootPhones } from './telephony';
import { saveStartup } from './cli/ios';

export interface HostSpec {
  ip?: string;
  mask?: string;
  gw?: string;
  dns?: string;
  dhcp?: boolean;
  ssid?: string;
  wpw?: string;
  /** 'auto' = SLAAC, or a static "2001:db8:1::10/64" */
  ipv6?: string;
  gw6?: string;
  os?: 'windows' | 'linux' | 'macos';
}

export interface ScenarioSpec {
  devices: { id: string; type: DeviceType; name?: string; x: number; y: number; model?: string }[];
  links: [string, string, string, string, CableType?][];
  cables?: Record<string, { len?: number; fault?: CableFault }>; // "R1-SW1": physical details of that cable
  poe?: string[]; // access points / cameras / phones without a power adapter
  config?: Record<string, string>;
  hosts?: Record<string, HostSpec>;
  servers?: Record<string, Partial<{ dhcp: ServerServices['dhcp']; dns: ServerServices['dns']; http: Partial<ServerServices['http']>; tftp: ServerServices['tftp']; ntp: ServerServices['ntp']; syslog: ServerServices['syslog']; ftp: ServerServices['ftp']; ssh: ServerServices['ssh']; aaa: ServerServices['aaa']; mail: ServerServices['mail'] }>>;
  mail?: Record<string, Partial<MailClient>>; // e-mail account of a PC, phone or tablet
  ssids?: Record<string, Ssid[]>;
  apNative?: Record<string, number>;
  wrouter?: Record<string, Partial<WRouterCfg>>;
  firewall?: Record<string, { rules?: FirewallRule[] }>;
  internet?: Record<string, { ifaces?: { name: string; ip: string; mask: string }[]; hosts?: PublicHost[] }>;
  save?: boolean;
  dhcp?: string[];
  notes?: { x: number; y: number; text: string }[];
  /** settings without a field of their own: cloud, wireless controller, VPN client ... */
  prep?: (t: Topology) => void;
}

export const ERR = /^Bad mask|^ERROR:|^%\s*(Invalid|Incomplete|Ambiguous|Bad|Unknown|Inconsistent|Command rejected|Unrecognized)|overlaps with|^Command rejected|Internal simulator error|is not a valid|does not exist on/i;

/** Run a configuration script (global config mode) on a device. Returns error lines. */
export function applyConfig(topo: Topology, deviceId: string, script: string): string[] {
  const s = new Session(topo, deviceId);
  s.mode = 'config';
  s.quiet = true; // no messages about links and neighbours for every line of a script
  const errors: string[] = [];
  for (const raw of script.split('\n')) {
    if (s.pending.at(-1)?.multi) {
      s.input(raw); // a line of a banner
      continue;
    }
    const line = raw.trim();
    if (!line || line.startsWith('!')) continue;
    const r = s.input(line);
    // auto-answer interactive prompts (crypto key, copy) with defaults
    let guard = 0;
    while (s.pending.length && !s.pending.at(-1)!.multi && guard++ < 5) s.input('');
    if (r.text) for (const l of r.text.split('\n')) if (ERR.test(l.trim())) errors.push(`${topo.devices[deviceId].name}: "${line}" -> ${l.trim()}`);
  }
  return errors;
}

export function applyHost(topo: Topology, id: string, h: HostSpec) {
  const d = topo.devices[id];
  const nic = d.interfaces[0];
  if (h.ip) {
    nic.ip = h.ip;
    nic.mask = h.mask || '255.255.255.0';
  }
  if (d.host) {
    if (h.gw !== undefined) d.host.gateway = h.gw || undefined;
    if (h.dns !== undefined) d.host.dns = h.dns || undefined;
    if (h.dhcp !== undefined) d.host.dhcp = h.dhcp;
    if (h.os) d.host.os = h.os;
    if (h.ipv6 === 'auto') d.host.ipv6Mode = 'auto';
    else if (h.ipv6) {
      d.host.ipv6Mode = 'static';
      d.host.ipv6 = h.ipv6;
      if (h.gw6) d.host.ipv6Gateway = h.gw6;
    }
  }
  if (h.ssid !== undefined) {
    d.wifi = { ssid: h.ssid, password: h.wpw };
    if (!h.ip && d.type === 'laptop') {
      const w = d.interfaces.find((i) => i.kind === 'wireless');
      if (w && h.ip) {
        w.ip = h.ip;
        w.mask = h.mask;
      }
    }
  }
  topo.rev++;
}

export function buildScenario(spec: ScenarioSpec, opts: { strict?: boolean } = {}): { topo: Topology; errors: string[] } {
  const topo = emptyTopology();
  const errors: string[] = [];
  for (const dv of spec.devices) {
    const d = createDevice(topo, dv.type, { id: dv.id, name: dv.name || dv.id, x: dv.x, y: dv.y, ...(dv.model ? { model: dv.model } : {}) });
    topo.devices[d.id] = d;
  }
  spec.links.forEach(([a, ai, b, bi, cable], idx) => {
    const da = topo.devices[a];
    const db = topo.devices[b];
    if (!da || !db) return void errors.push(`link ${idx}: unknown device ${!da ? a : b}`);
    const ia = findIface(da, ai);
    const ib = findIface(db, bi);
    if (!ia || !ib) return void errors.push(`link ${idx}: unknown interface ${!ia ? `${a} ${ai}` : `${b} ${bi}`}`);
    topo.links.push({ id: `L${idx + 1}`, a: { device: a, iface: ia.name }, b: { device: b, iface: ib.name }, cable: cable || (ia.kind === 'serial' ? 'serial' : 'copper-straight') });
  });
  for (const [id, s] of Object.entries(spec.ssids || {})) topo.devices[id].ssids = s;
  for (const [id, v] of Object.entries(spec.apNative || {})) topo.devices[id].apNativeVlan = v;
  for (const [id, w] of Object.entries(spec.wrouter || {})) Object.assign(topo.devices[id].wrouter!, w);
  for (const [id, f] of Object.entries(spec.firewall || {})) if (f.rules) topo.devices[id].firewall!.rules = f.rules;
  for (const [id, n] of Object.entries(spec.internet || {})) {
    const d = topo.devices[id];
    for (const i of n.ifaces || []) Object.assign(findIface(d, i.name)!, { ip: i.ip, mask: i.mask });
    if (n.hosts) d.publicHosts = n.hosts;
  }
  for (const [id, s] of Object.entries(spec.servers || {})) {
    const sv = topo.devices[id].services!;
    if (s.dhcp) sv.dhcp = s.dhcp;
    if (s.dns) sv.dns = s.dns;
    if (s.http) Object.assign(sv.http, s.http);
    if (s.tftp) sv.tftp = s.tftp;
    if (s.ntp) sv.ntp = s.ntp;
    if (s.syslog) sv.syslog = s.syslog;
    if (s.ftp) sv.ftp = s.ftp;
    if (s.ssh) sv.ssh = s.ssh;
    if (s.aaa) sv.aaa = s.aaa;
    if (s.mail) sv.mail = s.mail;
  }
  for (const [id, m] of Object.entries(spec.mail || {})) topo.devices[id].mail = { name: '', email: '', incoming: '', outgoing: '', user: '', password: '', inbox: [], sent: [], ...m };
  // physical details of a cable: "R1-SW1": { len, fault }
  for (const [k, p] of Object.entries(spec.cables || {})) {
    const l = topo.links.find((x) => [`${x.a.device}-${x.b.device}`, `${x.b.device}-${x.a.device}`].includes(k));
    if (l) Object.assign(l, p);
    else errors.push(`cable ${k}: no such link`);
  }
  for (const id of spec.poe || []) topo.devices[id].poePowered = true;
  topo.rev++;
  for (const [id, h] of Object.entries(spec.hosts || {})) applyHost(topo, id, h);
  for (const [id, script] of Object.entries(spec.config || {})) {
    if (!topo.devices[id] || !isIosDevice(topo.devices[id])) {
      errors.push(`config for unknown/non-IOS device ${id}`);
      continue;
    }
    errors.push(...applyConfig(topo, id, script));
  }
  spec.prep?.(topo);
  if (spec.save) for (const d of Object.values(topo.devices)) if (d.ios && isIosDevice(d)) saveStartup(d);
  for (const id of spec.dhcp || []) dhcpRenew(topo, id);
  bootPhones(topo);
  topo.notes = (spec.notes || []).map((n, i) => ({ id: `n${i}`, ...n }));
  topo.rev++;
  if (opts.strict && errors.length) throw new Error(errors.join('\n'));
  return { topo, errors };
}

export function cloneTopology(t: Topology): Topology {
  return JSON.parse(JSON.stringify(t));
}
