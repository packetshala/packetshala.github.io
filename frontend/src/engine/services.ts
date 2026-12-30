// Application-layer services: DNS, HTTP, TFTP, NTP and Syslog (DHCP: dhcp.ts).
// All use the packet simulator for reachability.
import { hooks } from './hooks';
import { name, record } from './talk';
import type { Device, DnsType, SimMsg, SimStep, Topology } from './types';
import { isIp } from './ip';
import { hostOf } from './devices';
import { pwOk } from './md5crypt';
import { appRequest, deviceOwning, type AppResult } from './sim';
import { appRequest6 } from './sim6';
import { dns6Of, getState6, globalsOf } from './compute6';
import { fmt6, isIp6, parse6 } from './ip6';
import { debugging, debugLine, logMessage, onSyslog, severityOf, SEVERITY } from './console';
import { clockOf, netTime, setClock, stampOf } from './time';
export { clientIdOf, dhcpRelease, dhcpRenew, type DhcpResult } from './dhcp';

// ---------------------------------------------------------------------------
export interface DnsResult {
  ok: boolean;
  ip?: string;
  server?: string;
  reason?: string;
  steps: SimStep[];
}

/** what a DNS server knows about a name: the A record, following CNAMEs */
export function dnsLookupOnServer(topo: Topology, server: Device, name: string, serverIp: string): string | null {
  void topo;
  void serverIp;
  const a = dnsAnswer(server, name, 'A').find((r) => r.type === 'A');
  return a?.value ?? null;
}

export interface DnsRecord {
  name: string;
  type: DnsType;
  value: string;
}
const cleanName = (s: string) => s.trim().toLowerCase().replace(/\.$/, '');
/** "10.1.168.192.in-addr.arpa" for 192.168.1.10 */
export const arpaName = (ip: string) => `${ip.split('.').reverse().join('.')}.in-addr.arpa`;

/** records a server returns for a question; a CNAME is followed for A and AAAA questions */
export function dnsAnswer(server: Device, name: string, type: DnsType): DnsRecord[] {
  let n = cleanName(name);
  if (type === 'PTR' && isIp(n)) n = arpaName(n);
  if (server.type === 'internet') {
    const hosts = server.publicHosts || [];
    if (type === 'A') return hosts.filter((x) => cleanName(x.name) === n).slice(0, 1).map((h) => ({ name: n, type: 'A' as const, value: h.ip }));
    if (type === 'PTR') return hosts.filter((x) => arpaName(x.ip) === n).slice(0, 1).map((h) => ({ name: n, type: 'PTR' as const, value: h.name }));
    return [];
  }
  const out: DnsRecord[] = [];
  if (server.services?.dns.enabled) {
    const all = server.services.dns.records;
    // a PTR record may be written with the address or with the in-addr.arpa name
    const same = (r: DnsRecord, x: string) => cleanName(r.name) === x || (r.type === 'PTR' && isIp(r.name) && arpaName(r.name) === x);
    let cur = n;
    for (let i = 0; i < 6; i++) {
      const hit = all.filter((r) => r.type === type && same(r, cur));
      if (hit.length) return [...out, ...hit.map((r) => ({ ...r, name: cur }))];
      const cn = type !== 'CNAME' ? all.find((r) => r.type === 'CNAME' && same(r, cur)) : undefined;
      if (!cn) break;
      out.push({ ...cn, name: cur });
      cur = cleanName(cn.value);
    }
  }
  if (server.ios && type === 'A' && server.ios.hosts[n]) return [{ name: n, type: 'A', value: server.ios.hosts[n] }];
  return out;
}

export interface DnsQuery {
  ok: boolean; // the server answered (maybe without a record)
  server?: string;
  serverName?: string;
  records: DnsRecord[];
  reason?: string;
  steps: SimStep[];
}
/** the DNS servers of a device in order: its IPv4 settings, else the ones it learned with DHCPv6 */
export function dnsServersOf(topo: Topology, d: Device): string[] {
  if (d.ios) return d.ios.nameServers;
  if (d.runtime.vpn?.ok && d.runtime.vpn.dns) return [d.runtime.vpn.dns, ...(d.host?.dns ? [d.host.dns] : [])];
  if (d.host) return d.host.dns ? [d.host.dns, ...(d.host.dnsMore ?? [])] : dns6Of(topo, d);
  return d.wrouter?.dns ? [d.wrouter.dns] : [];
}
export const dnsServerOf = (topo: Topology, d: Device): string | undefined => dnsServersOf(topo, d)[0];
/** write into the packet flow what was asked and answered; the server's own question to its forwarder comes before its answer */
function dnsSteps(r: AppResult, name: string, type: DnsType, answer: string, forwarded: SimStep[] = []): SimStep[] {
  if (r.ask) Object.assign(r.ask, { note: `${name} (${type})?`, body: [['Transaction ID', '0x4a5b'], ['Flags', 'Standard query, recursion desired'], ['Question', `${name}, type ${type}, class IN`]] });
  if (r.answer) Object.assign(r.answer, { note: answer || 'no such name', body: [['Transaction ID', '0x4a5b'], ['Flags', answer ? 'Response, no error' : 'Response, no such name (3)'], ['Question', `${name}, type ${type}, class IN`], ...(answer ? answer.split(', ').map((x) => ['Answer', x] as [string, string]) : [])] });
  const k = r.answer ? r.steps.findIndex((s) => s.msg === r.answer) : -1;
  return k < 0 ? [...r.steps, ...forwarded] : [...r.steps.slice(0, k), ...forwarded, ...r.steps.slice(k)];
}
const askDns = (topo: Topology, devId: string, srv: string) => (isIp6(srv) ? appRequest6(topo, devId, srv, 'udp', 53, 'DNS') : appRequest(topo, devId, srv, 'udp', 53, 'DNS'));

/** nslookup / dig: ask one server for one record type */
export function dnsQuery(topo: Topology, devId: string, name: string, type: DnsType, server?: string, depth = 0): DnsQuery {
  const d = topo.devices[devId];
  const srv = server ?? dnsServerOf(topo, d);
  if (!srv) return { ok: false, records: [], reason: 'no DNS server configured', steps: [] };
  const r = askDns(topo, devId, srv);
  if (!r.ok || !r.device) return { ok: false, server: srv, records: [], reason: `DNS request to ${srv} timed out (${r.reason})`, steps: dnsSteps(r, name, type, '') };
  let records = dnsAnswer(r.device, name, type);
  const fwd = r.device.services?.dns.enabled ? r.device.host?.dns : undefined;
  let more: SimStep[] = [];
  if (!records.length && depth < 2 && fwd && fwd !== srv) {
    const q = dnsQuery(topo, r.device.id, name, type, fwd, depth + 1);
    records = q.records;
    more = q.steps;
  }
  const own = r.device.type === 'internet' ? r.device.publicHosts?.find((h) => h.ip === srv)?.name : r.device.services ? dnsAnswer(r.device, srv, 'PTR')[0]?.value : undefined;
  return { ok: true, server: srv, serverName: own, records, steps: dnsSteps(r, name, type, records.map((x) => x.value).join(', '), more) };
}

export function dnsResolve(topo: Topology, devId: string, name: string, depth = 0): DnsResult {
  if (isIp(name)) return { ok: true, ip: name, steps: [] };
  const me = topo.devices[devId];
  const l = dnsServersOf(topo, me);
  // a PC remembers an answer for some time ("ipconfig /displaydns", "ipconfig /flushdns")
  if (me.host && !me.services && topo.live) {
    const k = cleanName(name);
    const c = me.runtime.dnsCache?.find((x) => x.name === k && x.server === l[0] && x.until > netTime(topo));
    if (c) return { ok: true, ip: c.ip, server: l[0], steps: [] };
    const r = askServers(topo, devId, name, depth, l);
    if (r.ok && r.ip && l[0]) me.runtime.dnsCache = [...(me.runtime.dnsCache ?? []).filter((x) => x.name !== k && x.until > netTime(topo)).slice(-49), { name: k, ip: r.ip, server: l[0], until: netTime(topo) + DNS_TTL * 1000 }];
    return r;
  }
  return askServers(topo, devId, name, depth, l);
}
/** seconds that a PC or a DNS server remembers an answer */
export const DNS_TTL = 300;
function askServers(topo: Topology, devId: string, name: string, depth: number, l: string[]): DnsResult {
  const me = topo.devices[devId];
  // a router adds its domain ("ip domain-name", "ip domain-list") to a name without one
  if (me.ios?.domainLookup && !name.includes('.') && !me.ios.hosts[name.toLowerCase()] && l.length) {
    const doms = me.ios.extraLines.filter((x) => x.startsWith('ip domain-list ')).map((x) => x.slice(15));
    for (const dom of doms.length ? doms : me.ios.domainName ? [me.ios.domainName] : []) {
      const r = resolveAt(topo, devId, `${name}.${dom}`, depth, l[0]);
      if (r.ok) return r;
    }
  }
  // the next server is asked only when the one before does not answer at all
  let r = resolveAt(topo, devId, name, depth, l[0]);
  for (const s of l.slice(1)) {
    if (r.ok || !/timed out/.test(r.reason ?? '')) break;
    const n = resolveAt(topo, devId, name, depth, s);
    r = { ...n, steps: [...r.steps, ...n.steps] };
  }
  return r;
}
function resolveAt(topo: Topology, devId: string, name: string, depth: number, dnsServer: string | undefined): DnsResult {
  const d = topo.devices[devId];
  if (d.ios) {
    const st = d.ios.hosts[name.toLowerCase()];
    if (st) return { ok: true, ip: st, steps: [] };
    if (!d.ios.domainLookup) return { ok: false, reason: `% Unrecognized host or address (ip domain-lookup is disabled)`, steps: [] };
  }
  if (!dnsServer) return { ok: false, reason: 'no DNS server configured', steps: [] };
  const r = askDns(topo, devId, dnsServer);
  if (!r.ok || !r.device) return { ok: false, server: dnsServer, reason: `DNS request to ${dnsServer} timed out (${r.reason})`, steps: dnsSteps(r, name, 'A', '') };
  const ip = dnsLookupOnServer(topo, r.device, name, dnsServer);
  if (ip && d.ios) (d.runtime.names = d.runtime.names ?? {})[name.toLowerCase()] = ip;
  let more: SimStep[] = [];
  // DNS servers forward unknown names to their own DNS server (forwarder), like a real resolver
  if (!ip && depth < 2 && r.device.services?.dns.enabled && r.device.host?.dns && r.device.host.dns !== dnsServer) {
    const srv = r.device;
    const k = cleanName(name);
    const c = topo.live ? srv.runtime.dnsCache?.find((x) => x.name === k && x.until > netTime(topo)) : undefined;
    if (c) return { ok: true, ip: c.ip, server: dnsServer, steps: dnsSteps(r, name, 'A', c.ip) };
    const f = dnsResolve(topo, r.device.id, name, depth + 1);
    if (f.ok && f.ip && topo.live) srv.runtime.dnsCache = [...(srv.runtime.dnsCache ?? []).filter((x) => x.name !== k).slice(-49), { name: k, ip: f.ip, server: srv.host!.dns!, until: netTime(topo) + DNS_TTL * 1000 }];
    if (f.ok) return { ok: true, ip: f.ip, server: dnsServer, steps: dnsSteps(r, name, 'A', f.ip!, f.steps) };
    more = f.steps;
  }
  if (!ip) return { ok: false, server: dnsServer, reason: `Non-existent domain: ${r.device.name} (${dnsServer}) has no record for "${name}"`, steps: dnsSteps(r, name, 'A', '', more) };
  return { ok: true, ip, server: dnsServer, steps: dnsSteps(r, name, 'A', ip) };
}

/** the IPv6 address of a name (AAAA record) */
export function dnsResolve6(topo: Topology, devId: string, name: string): string | undefined {
  return dnsQuery(topo, devId, name, 'AAAA').records.find((r) => r.type === 'AAAA')?.value;
}
const hasIp6 = (topo: Topology, devId: string) => topo.devices[devId].interfaces.some((i) => globalsOf(getState6(topo), topo.devices[devId], i.name).length > 0);

// ---------------------------------------------------------------------------
export interface HttpResult {
  ok: boolean;
  body?: string;
  reason?: string;
  steps: SimStep[];
  ip?: string;
  auth?: boolean; // the page asks for a login
  missing?: boolean; // 404
  page?: string; // file on the server
  server?: string; // the controller that has answered (for its REST API)
  router?: string; // settings page of this home router or controller
}

/** the page of a router or switch with "ip http server": it asks for the enable password or a local user */
function devicePage(d: Device, login: { user: string; pw: string } | undefined, page: string): { body: string; auth?: boolean } {
  const o = d.ios!;
  const how = o.extraLines.find((x) => x.startsWith('ip http authentication '))?.split(' ')[3] ?? 'enable';
  const u = login && o.users.find((x) => x.name === login.user);
  const secret = o.enableSecret ?? o.enablePassword;
  const ok = how === 'enable' ? !!login && (secret ? pwOk(secret, login.pw) : false) : !!u && u.privilege >= 15 && pwOk(u.password, login!.pw);
  if (!ok) return { auth: true, body: `<h2>401 Unauthorized</h2><p>${d.name} asks for a login ("ip http authentication ${how}").</p><p>${how === 'enable' ? `Any user name and the enable password${secret ? '' : ' (this device has none yet: "enable secret ...")'}` : 'A local user with privilege 15'}: <code>http://USER:PASSWORD@ADDRESS/</code></p>` };
  const row = (a: string, b: string) => `<tr><td style="padding:2px 12px 2px 0">${a}</td><td>${b}</td></tr>`;
  const ports = d.interfaces.map((i) => row(i.name, i.ip ?? 'unassigned')).join('');
  return { body: `<h2>${hostOf(d)}</h2><p>PacketShala web page of ${d.model} (${page})</p><table>${row('Host name', hostOf(d))}${row('Model', d.model)}${row('MAC address', d.interfaces[0]?.mac ?? '-')}</table><h3>Interfaces</h3><table>${ports}</table><p>Real devices offer more here. In PacketShala the settings are made in the CLI.</p>` };
}

/** a page of a web server with its pictures; every other name is "404 Not Found" */
export function sitePage(d: Device, path: string): { body: string; missing?: boolean; page?: string } {
  const h = d.services?.http;
  if (!h) return { body: '<p>OK</p>' };
  const want = decodeURIComponent(path.replace(/[?#].*$/, '')).replace(/^\/+/, '').toLowerCase() || 'index.html';
  const f = want === 'index.html' ? { name: 'index.html', content: h.page } : h.files?.find((x) => x.name.toLowerCase() === want);
  if (!f) return { missing: true, page: want, body: `<h2>404 Not Found</h2><p>${d.name} has no page with this name.</p>` };
  if (isPicture(f.name)) return { page: want, body: `<img alt="" src="${f.content}">` };
  const body = f.content.replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["']?)([^"'\s>]+)\2/gi, (all, a: string, _q, src: string) => {
    const pic = h.files?.find((x) => x.name.toLowerCase() === src.replace(/^\.?\//, '').toLowerCase());
    return pic && isPicture(pic.name) ? `${a}"${pic.content}"` : all;
  });
  return { page: want, body };
}
export const isPicture = (n: string): boolean => /\.(png|jpe?g|gif|webp)$/i.test(n);

export function httpGet(topo: Topology, devId: string, url: string): HttpResult {
  const cred = /^((?:https?:\/\/)?)([^/:@]+):([^/@]*)@/i.exec(url.trim());
  const login = cred ? { user: decodeURIComponent(cred[2]), pw: decodeURIComponent(cred[3]) } : undefined;
  if (cred) url = url.trim().replace(cred[0], cred[1]);
  const u = isIp6(url.trim()) ? `[${url.trim()}]` : url.trim();
  const m = /^(https?):\/\/(\[[^\]]+\]|[^/:]+)(?::(\d+))?/i.exec(u) || /^()(\[[^\]]+\]|[^/:]+)(?::(\d+))?/.exec(u);
  if (!m) return { ok: false, reason: 'Invalid URL', steps: [] };
  const https = (m[1] || '').toLowerCase() === 'https';
  const host = m[2].replace(/^\[|\]$/g, '');
  const port = m[3] ? Number(m[3]) : https ? 443 : 80;
  const page = /^(?:https?:\/\/)?(?:\[[^\]]+\]|[^/]+)(\/\S*)?/i.exec(u)?.[1] ?? '/';
  const named = (r: { ask?: SimMsg; answer?: SimMsg; device?: Device }) => {
    if (r.ask && !https) Object.assign(r.ask, { note: page, body: [['Request', `GET ${page} HTTP/1.1`], ['Host', host], ['User-Agent', 'PacketShala Browser']] });
    const gone = r.device?.services && sitePage(r.device, page).missing;
    if (r.answer && !https) r.answer.body = [['Status', gone ? 'HTTP/1.1 404 Not Found' : 'HTTP/1.1 200 OK'], ['Content-Type', 'text/html']];
  };
  const lit = isIp6(host);
  const dns: DnsResult = lit ? { ok: true, ip: host, steps: [] } : dnsResolve(topo, devId, host);
  const six = lit ? host : dns.ok ? undefined : dnsResolve6(topo, devId, host);
  if (six) {
    const r = isIp6(host) || hasIp6(topo, devId) ? appRequest6(topo, devId, six, 'tcp', port, https ? 'HTTPS' : 'HTTP') : { ok: false, reason: 'the name has only an IPv6 address and this device has no IPv6', steps: [], device: undefined };
    named(r);
    const ip = fmt6(parse6(six)!);
    if (!r.ok || !r.device) return { ok: false, reason: `Request timeout / connection failed: ${r.reason}`, steps: r.steps, ip };
    return { ok: true, ...sitePage(r.device, page), steps: r.steps, ip };
  }
  if (!dns.ok) return { ok: false, reason: `Cannot resolve ${host}: ${dns.reason}`, steps: dns.steps };
  const r = appRequest(topo, devId, dns.ip!, 'tcp', port, https ? 'HTTPS' : 'HTTP', { http: { host, ...(https ? {} : { url: page }) } });
  named(r);
  const steps = [...dns.steps, ...r.steps];
  if (!r.ok || !r.device) return { ok: false, reason: `Request timeout / connection failed: ${r.reason}`, steps, ip: dns.ip };
  if (r.device.type === 'internet') {
    const h = (r.device.publicHosts || []).find((x) => x.ip === dns.ip);
    return { ok: true, body: `<h1>${h?.name ?? dns.ip}</h1><p>Simulated public website on the Internet. If you can see this page, your DNS, routing and NAT are working.</p>`, steps, ip: dns.ip };
  }
  if (r.device.ctl && /^\/(api|dna)\//.test(page)) {
    const a = hooks.api!(topo, r.device, { method: 'GET', path: page });
    return { ok: true, server: r.device.id, body: `<p>${a.status} ${a.reason}</p><pre>${a.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`, steps, ip: dns.ip };
  }
  if (r.device.ctl) return { ok: true, server: r.device.id, router: r.device.id, body: `<h2>${r.device.name}</h2><p>Network controller. Open it in the Web Browser tab of a PC.</p>`, steps, ip: dns.ip };
  if (r.device.wrouter || r.device.wlc) return { ok: true, body: `<h2>${r.device.name}</h2><p>Settings page of the ${r.device.wlc ? 'wireless controller' : 'home router'}. Open it in the Web Browser tab of a PC.</p>`, router: r.device.id, steps, ip: dns.ip };
  if (r.device.ios && !r.device.services) return { ok: true, ...devicePage(r.device, login, page), steps, ip: dns.ip };
  return { ok: true, ...sitePage(r.device, page), steps, ip: dns.ip };
}

export interface NtpPeer {
  ip: string;
  ok: boolean;
  stratum: number;
  ref: string;
  time?: number; // clock of that server (UTC)
  reason?: string;
}
export interface NtpState {
  synced: boolean;
  server?: string;
  stratum: number;
  ref?: string;
  time?: number;
  reason?: string;
  peers: NtpPeer[];
}

/** does a device get its time from an NTP server? A synchronised router is a server for others too. */
export function ntpStatus(topo: Topology, devId: string, depth = 0): NtpState {
  const d = topo.devices[devId];
  const cfg = d.ios?.ntp ?? {};
  const peers: NtpPeer[] = [];
  for (const ip of d.ios?.ntpServers || []) {
    const bad = (reason: string): NtpPeer => ({ ip, ok: false, stratum: 16, ref: '.INIT.', reason });
    const r = appRequest(topo, devId, ip, 'udp', 123, 'NTP', { commit: false, source: cfg.source });
    if (!r.ok || !r.device) {
      peers.push(bad(r.reason ?? 'no answer'));
      continue;
    }
    const s = r.device;
    const kid = cfg.serverKeys?.[ip];
    if (kid !== undefined) {
      const mine = cfg.keys?.find((k) => k.id === kid);
      const theirs = s.services ? (s.services.ntp.key ? { id: s.services.ntp.key.id, key: s.services.ntp.key.pw } : undefined) : s.ios?.ntp?.keys?.find((k) => k.id === kid);
      const why = !mine ? `"ntp authentication-key ${kid} md5 ..." is missing` : cfg.auth && !cfg.trusted?.includes(kid) ? `"ntp trusted-key ${kid}" is missing` : !theirs || theirs.id !== kid ? `${s.name} does not know the key ${kid}` : theirs.key !== mine.key ? `the key ${kid} is not the same on ${s.name}` : '';
      if (why) {
        peers.push(bad(`NTP authentication: ${why}`));
        continue;
      }
    }
    if (s.services) {
      peers.push({ ip, ok: true, stratum: 1, ref: '127.127.1.1', time: Date.now() + (s.services.ntp.offset ?? 0) });
      continue;
    }
    // another router: a master, or one that is synchronised itself
    const up = depth < 6 ? ntpStatus(topo, s.id, depth + 1) : undefined;
    if (!up?.synced) peers.push(bad(`${s.name} is not synchronised itself (stratum 16)`));
    else peers.push({ ip, ok: true, stratum: up.stratum, ref: up.server ?? '127.127.1.1', time: up.time });
  }
  const best = peers.filter((p) => p.ok).sort((a, b) => Number(b.ip === cfg.prefer) - Number(a.ip === cfg.prefer) || a.stratum - b.stratum)[0];
  if (best) return { synced: true, server: best.ip, stratum: best.stratum + 1, ref: best.ip, time: best.time, peers };
  if (cfg.master) return { synced: true, stratum: cfg.master, ref: '127.127.1.1', time: clockOf(topo, d), peers };
  return { synced: false, stratum: 16, server: peers[0]?.ip, reason: peers[0]?.reason ?? 'no NTP server configured', peers };
}

/** the two packets of one NTP question */
export function ntpSteps(topo: Topology, d: Device, ip: string): SimStep[] {
  const r = appRequest(topo, d.id, ip, 'udp', 123, 'NTP', { commit: false, source: d.ios?.ntp?.source });
  const at = (utc: number) => new Date(utc).toISOString().slice(11, 23);
  const me = ntpStatus(topo, d.id);
  const p = me.peers.find((x) => x.ip === ip);
  name(r.ask, 'NTP request', { note: 'what time is it?', body: [['Version', 4], ['Mode', 'client (3)'], ['Stratum', me.stratum], ['Transmit time', at(clockOf(topo, d))]] });
  if (p?.ok) name(r.answer, 'NTP answer', { note: `${at(p.time!)} UTC`, body: [['Version', 4], ['Mode', 'server (4)'], ['Stratum', p.stratum], ['Reference', p.ref], ['Receive time', at(p.time!)], ['Transmit time', at(p.time!)]] });
  else if (r.answer) name(r.answer, 'NTP answer', { note: 'not synchronised itself', body: [['Mode', 'server (4)'], ['Stratum', 16]] });
  return r.steps;
}

/** take over the time of the NTP server */
export function ntpSync(topo: Topology, d: Device): NtpState | undefined {
  if (!d.ios?.ntpServers.length) return undefined;
  const s = ntpStatus(topo, d.id);
  if (debugging(d, 'ntp packets')) for (const p of s.peers) {
    debugLine(topo, d, `NTP message sent to ${p.ip}, from interface 'NULL' (0.0.0.0).`);
    if (p.ok) debugLine(topo, d, `NTP message received from ${p.ip} on interface 'NULL' (0.0.0.0). stratum ${p.stratum}, refid ${p.ref}`);
  }
  if (s.synced && s.server && s.time !== undefined) {
    setClock(topo, d, s.time, 'ntp');
    if (d.ios.ntp?.calendar) d.runtime.cal = { v: s.time, at: netTime(topo) };
  }
  return s;
}

/** a device writes a log message (kept for the callers that only know the id) */
export function sendSyslog(topo: Topology, devId: string, msg: string) {
  logMessage(topo, topo.devices[devId], msg);
}
/** ... and the syslog servers get it, when it is important enough ("logging trap", default informational) */
onSyslog((topo, d, msg) => {
  const o = d.ios;
  if (!o?.loggingHosts.length || o.log?.trap === false || severityOf(msg) > (o.log?.trap ?? 6)) return;
  for (const h of o.loggingHosts) {
    const r = appRequest(topo, d.id, h, 'udp', 514, 'Syslog', { commit: false, source: o.log?.source });
    // one packet, no answer
    name(r.ask, 'Syslog message', { note: msg.split(':')[0], body: [['Facility', o.log?.facility ?? 'local7'], ['Severity', `${severityOf(msg)} (${SEVERITY[severityOf(msg)]})`], ['Text', msg]] });
    if (r.answer) r.steps.splice(r.steps.findIndex((x) => x.msg === r.answer));
    record(r.steps);
    const logs = r.ok ? r.device?.services?.syslog.logs : undefined;
    if (!logs) continue;
    logs.push(`${new Date().toLocaleTimeString()} ${d.name}: ${stampOf(topo, d, 'log')}${msg}`);
    if (logs.length > 500) logs.splice(0, logs.length - 500);
  }
});

export { deviceOwning };
