// The network controller. Southbound it logs in to routers and switches with SSH, like a person
// (so a wrong password or a missing "transport input ssh" really stops it). Northbound it has a
// REST API with a ticket, in the style of Cisco's controllers.
import type { CtlDevice, Device, Topology } from './types';
import { getState } from './compute';
import { hostOf, isHostType, isSwitchType, shortIfName } from './devices';
import { appRequest, ping } from './sim';
import { cdpNeighbors } from './cli/show';
import { serialNo } from './cli/show2';
import { pySsh } from './pyssh';
import { intToIp, ipToInt, isIp } from './ip';
import { hooks } from './hooks';
import { linksAt, otherEnd } from './l2';
import { fmtAge, netTime } from './time';

const MAX = 100;
const ctl = (c: Device) => c.ctl!;

/** log in and send commands; returns the text of each command */
export function viaSsh(t: Topology, c: Device, ip: string, cred: number, lines: string[]): { dev?: string; text: string[]; error?: string } {
  const k = ctl(c).creds.find((x) => x.id === cred);
  if (!k) return { text: [], error: 'the credentials are gone' };
  const o = pySsh(t, c.id, { do: 'open', host: ip, user: k.user, pw: k.pw });
  if (!o.id) return { text: [], error: o.kind === 'auth' ? `${ip} refuses the login "${k.user}"` : `${ip} does not answer with SSH: ${o.error!.replace(/^.*?:22\. /, '')}` };
  const en = lines.length ? pySsh(t, c.id, { do: 'enable', id: o.id, secret: k.enable ?? '' }) : {};
  if (en.error) {
    pySsh(t, c.id, { do: 'close', id: o.id });
    return { dev: o.dev, text: [], error: `${ip}: no privileged mode (user without privilege 15 and wrong enable password)` };
  }
  const text = lines.map((line) => pySsh(t, c.id, { do: 'cmd', id: o.id, line }).text ?? '');
  pySsh(t, c.id, { do: 'close', id: o.id });
  return { dev: o.dev, text };
}

/** find devices: from one device over CDP, or every address of a range */
export function discover(t: Topology, c: Device, q: { name: string; type: 'CDP' | 'Range'; from: string; to?: string; cred: number }): string | undefined {
  if (!q.name.trim()) return 'The discovery needs a name';
  if (!isIp(q.from) || (q.type === 'Range' && !isIp(q.to ?? ''))) return 'The address is not correct';
  if (!ctl(c).creds.some((x) => x.id === q.cred)) return 'Add CLI credentials first';
  const list: string[] = [];
  if (q.type === 'Range') {
    const [a, b] = [ipToInt(q.from), ipToInt(q.to!)];
    if (b < a || b - a > 253) return 'The range must go up, and have at most 254 addresses';
    for (let i = a; i <= b; i++) list.push(intToIp(i));
  } else list.push(q.from);
  const found: string[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();
  for (let n = 0; n < list.length && found.length < MAX; n++) {
    const ip = list[n];
    // an address without a device is no news in a range
    if (q.type === 'Range' && !ping(t, c.id, ip, 2).ok) continue;
    const r = viaSsh(t, c, ip, q.cred, []);
    if (!r.dev) {
      notes.push(r.error!);
      continue;
    }
    if (seen.has(r.dev)) continue;
    seen.add(r.dev);
    const d = t.devices[r.dev];
    const old = ctl(c).devices.find((x) => x.dev === r.dev);
    if (old) Object.assign(old, { cred: q.cred });
    else ctl(c).devices.push({ id: apiId(ctl(c).next++, d), dev: r.dev, ip, cred: q.cred });
    found.push(hostOf(d));
    if (q.type !== 'CDP') continue;
    const nbrs = cdpNeighbors(t, d);
    if (!nbrs) notes.push(`${hostOf(d)}: CDP is off, so its neighbours stay unknown`);
    for (const x of nbrs ?? []) {
      if (!x.dev.ios || seen.has(x.dev.id)) continue;
      const to = x.remoteIf.ip ?? x.dev.interfaces.find((i) => i.kind === 'vlan' && i.ip)?.ip;
      if (to) list.push(to);
      else notes.push(`${hostOf(x.dev)} (neighbour of ${hostOf(d)}) tells no IP address with CDP`);
    }
  }
  ctl(c).discoveries.push({ id: ctl(c).next++, name: q.name.trim().slice(0, 40), type: q.type, from: q.from, to: q.to, cred: q.cred, status: found.length ? 'Completed' : 'Failed', found, notes: [...new Set(notes)] });
  t.rev++;
  return undefined;
}
const apiId = (n: number, d: Device) => `${(0x5a3c0000 + n).toString(16)}-${d.interfaces[0].mac.replace(/\W/g, '').slice(-4)}-4c1d-9b2e-${d.interfaces[0].mac.replace(/\W/g, '').padStart(12, '0')}`;

export interface Inventory {
  row: CtlDevice;
  d: Device;
  up: boolean;
  why?: string;
}
const cache = new WeakMap<Topology, Map<string, { rev: number; list: Inventory[] }>>();
/** all devices of the controller, and if it reaches them now */
export function inventory(t: Topology, c: Device): Inventory[] {
  let m = cache.get(t);
  if (!m) cache.set(t, (m = new Map()));
  const had = m.get(c.id);
  if (had?.rev === t.rev) return had.list;
  const list = ctl(c)
    .devices.filter((x) => t.devices[x.dev])
    .map((row) => {
      const d = t.devices[row.dev];
      const r = appRequest(t, c.id, row.ip, 'tcp', 22, 'SSH', { commit: false });
      const up = r.ok && r.device === d;
      return { row, d, up, why: up ? undefined : (r.reason ?? 'another device has this address') };
    });
  m.set(c.id, { rev: t.rev, list });
  return list;
}
export const roleOf = (d: Device): string => (d.type === 'router' || d.type === 'firewall' ? 'BORDER ROUTER' : d.type === 'l3switch' ? 'DISTRIBUTION' : 'ACCESS');
const family = (d: Device): string => (isSwitchType(d.type) ? 'Switches and Hubs' : d.type === 'firewall' ? 'Security and VPN' : 'Routers');
export function deviceJson(t: Topology, i: Inventory) {
  const { d, row } = i;
  return {
    id: row.id,
    hostname: hostOf(d),
    type: d.model,
    family: family(d),
    role: roleOf(d),
    platformId: d.model.replace(/^Cisco |^Catalyst /, ''),
    managementIpAddress: row.ip,
    macAddress: d.interfaces[0]?.mac ?? '',
    serialNumber: serialNo(d),
    softwareType: d.type === 'firewall' ? 'ASA' : 'IOS',
    interfaceCount: String(d.interfaces.length),
    upTime: fmtAge(netTime(t) - (d.runtime.boot ?? 0)),
    reachabilityStatus: i.up ? 'Reachable' : 'Unreachable',
    reachabilityFailureReason: i.why ?? '',
    collectionStatus: i.up ? 'Managed' : 'Could Not Synchronize',
  };
}
export function interfacesJson(t: Topology, i: Inventory) {
  const st = getState(t);
  return i.d.interfaces
    .filter((x) => x.kind !== 'pin')
    .map((x) => ({ deviceId: i.row.id, portName: x.name, ipv4Address: x.ip ?? null, ipv4Mask: x.mask ?? null, macAddress: x.mac, adminStatus: x.shutdown ? 'DOWN' : 'UP', status: st.up.get(`${i.d.id}|${x.name}`)?.line ? 'up' : 'down', vlanId: x.switchport && x.swMode !== 'trunk' ? String(x.accessVlan ?? 1) : '0', description: x.description ?? '', speed: String(x.bandwidth) }));
}
/** end devices on the ports of managed switches and routers */
export function hostsJson(t: Topology, c: Device) {
  const st = getState(t);
  const out = [];
  for (const i of inventory(t, c)) {
    if (!i.up) continue;
    for (const p of i.d.interfaces)
      for (const l of linksAt(st, i.d.id, p.name)) {
        const e = otherEnd(l, i.d.id, p.name);
        const h = t.devices[e.device];
        const nic = h?.interfaces.find((x) => x.name === e.iface);
        const l3 = h?.type === 'ipphone' ? h.interfaces.find((x) => x.ip) : nic;
        if (!h || !isHostType(h.type) || h === c || !l3?.ip || !st.up.get(`${h.id}|${e.iface}`)?.line) continue;
        out.push({ id: apiId(9000 + out.length, h), hostName: h.name, hostIp: l3.ip, hostMac: l3.mac, hostType: 'WIRED', vlanId: p.switchport ? String(p.accessVlan ?? 1) : '0', connectedNetworkDeviceId: i.row.id, connectedNetworkDeviceName: hostOf(i.d), connectedNetworkDeviceIpAddress: i.row.ip, connectedInterfaceName: p.name });
      }
  }
  return out;
}
export function topologyJson(t: Topology, c: Device) {
  const st = getState(t);
  const inv = inventory(t, c);
  const hosts = hostsJson(t, c);
  const nodes = [...inv.map((i) => ({ id: i.row.id, label: hostOf(i.d), ip: i.row.ip, deviceType: i.d.model, role: roleOf(i.d), nodeType: 'device' })), ...hosts.map((h) => ({ id: h.id, label: h.hostName, ip: h.hostIp, deviceType: 'wired', role: 'HOST', nodeType: 'host' }))];
  const links = [];
  for (const l of st.links) {
    const [a, b] = [inv.find((i) => i.d.id === l.a.device), inv.find((i) => i.d.id === l.b.device)];
    if (a && b) links.push({ source: a.row.id, startPortName: l.a.iface, target: b.row.id, endPortName: l.b.iface, linkStatus: st.up.get(`${l.a.device}|${l.a.iface}`)?.line ? 'up' : 'down' });
  }
  for (const h of hosts) links.push({ source: h.connectedNetworkDeviceId, startPortName: h.connectedInterfaceName, target: h.id, endPortName: '', linkStatus: 'up' });
  return { nodes, links };
}
export interface Issue {
  priority: 'P1' | 'P2' | 'P3';
  name: string;
  device: string;
  help: string;
}
/** what the controller would tell the administrator */
export function issues(t: Topology, c: Device): Issue[] {
  const st = getState(t);
  const out: Issue[] = [];
  for (const i of inventory(t, c)) {
    const n = hostOf(i.d);
    if (!i.up) {
      out.push({ priority: 'P1', name: `${n} is unreachable`, device: n, help: i.why ?? '' });
      continue;
    }
    for (const x of i.d.interfaces) {
      const s = st.up.get(`${i.d.id}|${x.name}`);
      if (x.errDisabled) out.push({ priority: 'P1', name: `${shortIfName(x.name)} is err-disabled`, device: n, help: `Reason: ${x.errWhy ?? 'unknown'}. Remove the cause, then shutdown and no shutdown.` });
      else if (!x.shutdown && x.ip && s && !s.line && x.kind !== 'vlan') out.push({ priority: 'P2', name: `${shortIfName(x.name)} has an address, but is down`, device: n, help: s.why ?? 'Look at the cable and at the other end.' });
      const phy = st.phy.get(`${i.d.id}|${x.name}`);
      if (phy?.issue) out.push({ priority: 'P2', name: `Errors on ${shortIfName(x.name)}`, device: n, help: phy.note ?? phy.issue });
    }
    if (!i.d.startup) out.push({ priority: 'P3', name: 'Configuration is not saved', device: n, help: 'After a restart it is gone: copy running-config startup-config.' });
  }
  return out.sort((a, b) => (a.priority < b.priority ? -1 : a.priority > b.priority ? 1 : 0));
}
export function health(t: Topology, c: Device) {
  const inv = inventory(t, c);
  const bad = new Set(issues(t, c).filter((x) => x.priority !== 'P3').map((x) => x.device));
  const good = inv.filter((i) => i.up && !bad.has(hostOf(i.d))).length;
  return { healthScore: inv.length ? Math.round((good / inv.length) * 100) : 0, totalDevices: inv.length, reachable: inv.filter((i) => i.up).length, goodDevices: good };
}
/** the way of a packet between two addresses, device by device */
export function pathTrace(t: Topology, c: Device, src: string, dst: string): string | { id: string } {
  const own = (ip: string) => Object.values(t.devices).find((d) => d.interfaces.some((i) => i.ip === ip));
  const [a, b] = [own(src), own(dst)];
  if (!a) return `No known host or device has the address ${src}`;
  if (!isIp(dst)) return 'The destination address is not correct';
  const r = ping(t, a.id, dst, 2, a.ios ? { source: src } : {});
  const path: NonNullable<Device['ctl']>['flows'][0]['path'] = [];
  for (const s of r.steps) {
    if (!/echo request/i.test(s.msg?.title ?? '')) continue;
    const d = t.devices[s.device];
    if (!d) continue;
    let p = path[path.length - 1];
    if (!p || p.name !== hostOf(d)) path.push((p = { name: hostOf(d), type: d.type, ip: s.inIface ? d.interfaces.find((i) => i.name === s.inIface)?.ip : a === d ? src : undefined }));
    if (s.inIface) p.in = shortIfName(s.inIface);
    if (s.outIface) p.out = shortIfName(s.outIface);
  }
  if (r.ok && b && path[path.length - 1]?.name !== hostOf(b)) path.push({ name: hostOf(b), type: b.type, ip: dst });
  const id = `${(0x7f000000 + ctl(c).next++).toString(16)}-0a11-4f0e-8a77-flow`.replace('flow', '000000000001');
  ctl(c).flows.push({ id, src, dst, ok: r.ok, reason: r.ok ? undefined : r.reason, path });
  if (ctl(c).flows.length > 20) ctl(c).flows.shift();
  return { id };
}
/** send configuration lines to devices with SSH, and save them */
export function deploy(t: Topology, c: Device, ids: string[], lines: string[]): { device: string; ok: boolean; output: string }[] {
  const cmds = lines.map((l) => l.trimEnd()).filter((l) => l.trim() && !/^\s*(end|conf(igure)?( t(erminal)?)?)\s*$/i.test(l));
  return ids.map((id) => {
    const row = ctl(c).devices.find((x) => x.id === id);
    const d = row && t.devices[row.dev];
    if (!row || !d) return { device: id, ok: false, output: 'not found' };
    const r = viaSsh(t, c, row.ip, row.cred, ['configure terminal', ...cmds, 'end', 'write memory']);
    if (r.error) return { device: hostOf(d), ok: false, output: r.error };
    const bad = cmds.map((l, k) => ({ l, t: r.text[k + 1] })).filter((x) => /% ?(Invalid|Incomplete|Ambiguous|Unrecognized)|\^/.test(x.t));
    return { device: hostOf(d), ok: !bad.length, output: bad.length ? bad.map((x) => `${x.l.trim()}\n${x.t}`).join('\n') : `${cmds.length} line${cmds.length === 1 ? '' : 's'} sent, configuration saved` };
  });
}

// ---------------------------------------------------------------------------
// REST API
// ---------------------------------------------------------------------------
export interface ApiReq {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string | null;
}
export interface ApiRes {
  status: number;
  reason: string;
  text: string;
}
const tickets = new Map<string, { c: string; until: number }>();
const REASON: Record<number, string> = { 200: 'OK', 201: 'Created', 202: 'Accepted', 400: 'Bad Request', 401: 'Unauthorized', 404: 'Not Found', 405: 'Method Not Allowed' };
const reply = (status: number, data: unknown): ApiRes => ({ status, reason: REASON[status], text: JSON.stringify(data, null, 4) });
const wrap = (x: unknown, status = 200) => reply(status, { response: x, version: '1.0' });
const fail = (status: number, message: string, errorCode = REASON[status].replace(/ /g, '_').toUpperCase()) => wrap({ errorCode, message }, status);
export const TICKET_LIFE = 3600;

/** the documentation page and the tests use this list */
export const ENDPOINTS: { method: string; path: string; what: string; body?: string }[] = [
  { method: 'POST', path: '/api/v1/ticket', what: 'Log in: gives a service ticket for the header X-Auth-Token', body: '{"username": "admin", "password": "Cisco123"}' },
  { method: 'GET', path: '/api/v1/network-device', what: 'All routers and switches' },
  { method: 'GET', path: '/api/v1/network-device/count', what: 'How many' },
  { method: 'GET', path: '/api/v1/network-device/{id}', what: 'One device' },
  { method: 'GET', path: '/api/v1/network-device/ip-address/{ip}', what: 'The device with this address' },
  { method: 'GET', path: '/api/v1/network-device/{id}/config', what: 'Its running configuration (over SSH)' },
  { method: 'POST', path: '/api/v1/network-device/{id}/config', what: 'Send configuration lines to it (over SSH)', body: '{"commands": ["ntp server 10.0.0.5"]}' },
  { method: 'DELETE', path: '/api/v1/network-device/{id}', what: 'Take it out of the inventory' },
  { method: 'GET', path: '/api/v1/interface/network-device/{id}', what: 'Interfaces of a device' },
  { method: 'GET', path: '/api/v1/host', what: 'PCs, servers and phones, and where they are connected' },
  { method: 'GET', path: '/api/v1/host/count', what: 'How many' },
  { method: 'GET', path: '/api/v1/topology/physical-topology', what: 'Nodes and links' },
  { method: 'GET', path: '/api/v1/network-health', what: 'Health in per cent' },
  { method: 'GET', path: '/api/v1/issues', what: 'Problems that the controller sees' },
  { method: 'GET', path: '/api/v1/global-credential/cli', what: 'User names for SSH (without passwords)' },
  { method: 'POST', path: '/api/v1/global-credential/cli', what: 'Add a login for SSH', body: '{"username": "admin", "password": "cisco", "enablePassword": "cisco"}' },
  { method: 'GET', path: '/api/v1/discovery', what: 'All discoveries' },
  { method: 'POST', path: '/api/v1/discovery', what: 'Search for devices: CDP from one address, or a Range', body: '{"name": "Office", "discoveryType": "CDP", "ipAddressList": "192.168.1.1", "credentialId": 1}' },
  { method: 'POST', path: '/api/v1/flow-analysis', what: 'Trace the path between two addresses', body: '{"sourceIP": "192.168.1.11", "destIP": "192.168.2.11"}' },
  { method: 'GET', path: '/api/v1/flow-analysis/{id}', what: 'The result of a path trace' },
];

function login(t: Topology, c: Device, user: unknown, pw: unknown): string | undefined {
  if (user !== ctl(c).admin.user || pw !== ctl(c).admin.pw) return undefined;
  const id = `NC-${ctl(c).next++}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}-nbi`;
  tickets.set(id, { c: c.id, until: netTime(t) + TICKET_LIFE * 1000 });
  return id;
}

hooks.api = (t, c, q) => apiCall(t, c, q);
export function apiCall(t: Topology, c: Device, q: ApiReq): ApiRes {
  const h = Object.fromEntries(Object.entries(q.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const path = q.path.replace(/\?.*$/, '').replace(/\/+$/, '');
  let body: Record<string, unknown> = {};
  if (q.body) {
    try {
      body = JSON.parse(q.body) ?? {};
    } catch {
      if (q.method !== 'GET') return fail(400, 'The body is not JSON');
    }
  }
  // the way of Cisco Catalyst Center: Basic login, then the same resources under /dna/intent
  if (path === '/dna/system/api/v1/auth/token') {
    if (q.method !== 'POST') return fail(405, 'Use POST');
    const m = /^Basic (.*)$/.exec(h.authorization ?? '');
    let [u, p] = (m?.[1] ?? '').split(/:(.*)/s);
    if (m && p === undefined) {
      try {
        [u, p] = atob(m[1]).split(/:(.*)/s);
      } catch {
        /* not base64 */
      }
    }
    const id = login(t, c, u, p);
    return id ? reply(200, { Token: id }) : fail(401, 'Basic Authorization with the user name and password of the controller is needed');
  }
  const m = /^(?:\/api|\/dna\/intent\/api)\/v1\/(.+)$/.exec(path);
  if (!m) return fail(404, `There is no resource ${path}`);
  const parts = m[1].split('/');
  const [a, b, d3] = parts;
  if (a === 'ticket') {
    if (q.method !== 'POST') return fail(405, 'Use POST');
    if (typeof body.username !== 'string' || typeof body.password !== 'string') return fail(400, 'The body needs "username" and "password"');
    const id = login(t, c, body.username, body.password);
    return id ? wrap({ serviceTicket: id, idleTimeout: 900, sessionTimeout: TICKET_LIFE }, 201) : fail(401, 'The user name or password is wrong', 'INVALID_CREDENTIALS');
  }
  const tk = tickets.get(h['x-auth-token'] ?? '');
  if (!tk || tk.c !== c.id || tk.until < netTime(t)) return fail(401, h['x-auth-token'] ? 'The ticket is not valid (any more)' : 'The header X-Auth-Token with a service ticket is missing');
  const inv = inventory(t, c);
  const get = q.method === 'GET';
  const same = (x: string) => m[1] === x;
  if (a === 'network-device') {
    if (same('network-device')) return get ? wrap(inv.map((i) => deviceJson(t, i))) : fail(405, 'Use GET');
    if (same('network-device/count')) return get ? wrap(inv.length) : fail(405, 'Use GET');
    const i = b === 'ip-address' ? inv.find((x) => x.d.interfaces.some((y) => y.ip === d3)) : inv.find((x) => x.row.id === b);
    if (!i) return fail(404, `No device ${b === 'ip-address' ? `with the address ${d3}` : `has the id ${b}`}`);
    if (parts.length === 3 && d3 === 'config') {
      if (get) {
        const r = viaSsh(t, c, i.row.ip, i.row.cred, ['show running-config']);
        return r.error ? fail(400, r.error) : wrap(r.text[0]);
      }
      if (q.method !== 'POST') return fail(405, 'Use GET or POST');
      if (!Array.isArray(body.commands) || !body.commands.length || body.commands.some((x) => typeof x !== 'string')) return fail(400, 'The body needs "commands": a list of texts');
      const r = deploy(t, c, [i.row.id], body.commands as string[])[0];
      t.rev++;
      return wrap(r, r.ok ? 202 : 400);
    }
    if (parts.length > 2 && b !== 'ip-address') return fail(404, `There is no resource ${path}`);
    if (q.method === 'DELETE') {
      ctl(c).devices = ctl(c).devices.filter((x) => x !== i.row);
      t.rev++;
      return wrap({ message: `${hostOf(i.d)} is deleted from the inventory` });
    }
    return get ? wrap(deviceJson(t, i)) : fail(405, 'Use GET or DELETE');
  }
  if (a === 'interface' && b === 'network-device') {
    const i = inv.find((x) => x.row.id === d3);
    return !get ? fail(405, 'Use GET') : i ? wrap(interfacesJson(t, i)) : fail(404, `No device has the id ${d3}`);
  }
  const READ: Record<string, () => unknown> = { host: () => hostsJson(t, c), 'host/count': () => hostsJson(t, c).length, 'topology/physical-topology': () => topologyJson(t, c), 'network-health': () => health(t, c), issues: () => issues(t, c) };
  if (READ[m[1]]) return get ? wrap(READ[m[1]]()) : fail(405, 'Use GET');
  if (same('global-credential/cli')) {
    if (get) return wrap(ctl(c).creds.map((x) => ({ id: x.id, username: x.user, description: x.note ?? '' })));
    if (q.method !== 'POST') return fail(405, 'Use GET or POST');
    if (typeof body.username !== 'string' || typeof body.password !== 'string' || !body.username || !body.password) return fail(400, 'The body needs "username" and "password"');
    const id = ctl(c).next++;
    ctl(c).creds.push({ id, user: body.username, pw: body.password, enable: typeof body.enablePassword === 'string' ? body.enablePassword : undefined, note: typeof body.description === 'string' ? body.description : undefined });
    return wrap({ id }, 201);
  }
  if (same('discovery')) {
    if (get) return wrap(ctl(c).discoveries.map((x) => ({ id: x.id, name: x.name, discoveryType: x.type, ipAddressList: x.to ? `${x.from}-${x.to}` : x.from, discoveryStatus: x.status, deviceCount: x.found.length, devices: x.found, notes: x.notes })));
    if (q.method !== 'POST') return fail(405, 'Use GET or POST');
    const [from, to] = String(body.ipAddressList ?? '').split('-').map((x) => x.trim());
    const err = discover(t, c, { name: String(body.name ?? ''), type: /^range$/i.test(String(body.discoveryType)) ? 'Range' : 'CDP', from, to, cred: Number(body.credentialId ?? ctl(c).creds[0]?.id) });
    const last = ctl(c).discoveries[ctl(c).discoveries.length - 1];
    return err ? fail(400, err) : wrap({ id: last.id, status: last.status, deviceCount: last.found.length }, 202);
  }
  if (a === 'flow-analysis') {
    if (!b) {
      if (get) return wrap(ctl(c).flows.map((f) => ({ id: f.id, sourceIP: f.src, destIP: f.dst, status: f.ok ? 'COMPLETED' : 'FAILED' })));
      if (q.method !== 'POST') return fail(405, 'Use GET or POST');
      const r = pathTrace(t, c, String(body.sourceIP ?? ''), String(body.destIP ?? ''));
      return typeof r === 'string' ? fail(400, r) : wrap({ flowAnalysisId: r.id }, 202);
    }
    const f = ctl(c).flows.find((x) => x.id === b);
    if (!f || !get) return fail(f ? 405 : 404, f ? 'Use GET' : `No path trace has the id ${b}`);
    return wrap({ request: { sourceIP: f.src, destIP: f.dst, status: f.ok ? 'COMPLETED' : 'FAILED', failureReason: f.reason ?? '' }, networkElementsInfo: f.path.map((p) => ({ name: p.name, type: p.type, ip: p.ip ?? null, ingressInterface: p.in ?? null, egressInterface: p.out ?? null })) });
  }
  return fail(404, `There is no resource ${path}`);
}
