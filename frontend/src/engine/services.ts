// Application-layer services: DHCP (incl. relay + snooping), DNS, HTTP,
// TFTP, NTP and Syslog. All use the packet simulator for reachability.
import type { Device, DnsType, Iface, Packet, SimMsg, SimStep, Topology } from './types';
import { getState, isUp } from './compute';
import { findIface, isHostType, shortIfName } from './devices';
import { inPrefix, intToIp, ipToInt, isIp, networkOf, broadcastOf, sameSubnet } from './ip';
import { backPath, l2Flood, type L2Endpoint, type L2Hop } from './l2';
import { appRequest, deviceOwning, type AppResult } from './sim';
import { newMsg, pduOf, sameWay, showFlood, showPath, step, type SimCtx } from './steps';
import { appRequest6 } from './sim6';
import { dns6Of, getState6, globalsOf } from './compute6';
import { fmt6, isIp6, parse6 } from './ip6';
import { logMessage, onSyslog, severityOf } from './console';
import { clockOf, netTime, setClock, stampOf } from './time';

export interface DhcpResult {
  ok: boolean;
  message: string;
  ip?: string;
  steps: SimStep[];
}

interface Offer {
  server: Device;
  ip: string;
  mask: string;
  gateway?: string;
  dns?: string;
  domain?: string;
  tftp?: string;
  poolName: string;
  via: string;
  path: L2Hop[];
}

function allocate(topo: Topology, server: Device, mac: string, candidates: string[], poolName: string): string | undefined {
  const existing = server.runtime.leases.find((l) => l.mac === mac && l.pool === poolName);
  if (existing) return existing.ip;
  const leased = new Set(server.runtime.leases.map((l) => l.ip));
  const st = getState(topo);
  const owned = new Set<string>();
  for (const d of Object.values(topo.devices))
    for (const i of d.interfaces) if (i.ip && (isUp(st, d.id, i.name) || isHostType(d.type)) && !(i.mac === mac)) owned.add(i.ip);
  return candidates.find((c) => !leased.has(c) && !owned.has(c));
}

function ciscoCandidates(server: Device, network: string, mask: string): string[] {
  const out: string[] = [];
  const ex = server.ios!.dhcpExcluded;
  const start = ipToInt(network) + 1;
  const end = ipToInt(broadcastOf(network, mask)) - 1;
  for (let n = start; n <= end && out.length < 1024; n++) {
    const ip = intToIp(n);
    if (ex.some((e) => n >= ipToInt(e.start) && n <= ipToInt(e.end))) continue;
    out.push(ip);
  }
  return out;
}

function offerFrom(topo: Topology, server: Device, giaddrOrIface: string, mac: string, path: L2Hop[], via: string): Offer | { error: string } {
  // Cisco IOS DHCP server
  if (server.ios && server.ios.dhcpPools.length) {
    const pool = server.ios.dhcpPools.find((p) => p.network && p.mask && inPrefix(giaddrOrIface, p.network, p.mask));
    if (!pool) return { error: `${server.name} has DHCP pools but none matches subnet of ${giaddrOrIface}` };
    const ip = allocate(topo, server, mac, ciscoCandidates(server, pool.network!, pool.mask!), pool.name);
    if (!ip) return { error: `${server.name}: DHCP pool ${pool.name} has no free addresses (check excluded-address ranges)` };
    return { server, ip, mask: pool.mask!, gateway: pool.defaultRouter, dns: pool.dns, domain: pool.domain, tftp: pool.tftp, poolName: pool.name, via, path };
  }
  // server-style DHCP service
  if (server.services?.dhcp.enabled) {
    const nic = server.interfaces.find((i) => i.ip);
    const pools = server.services.dhcp.pools;
    let pool = pools.find((p) => isIp(p.start) && isIp(p.mask) && inPrefix(giaddrOrIface, networkOf(p.start, p.mask), p.mask));
    if (!pool && nic) pool = pools.find((p) => isIp(p.start) && sameSubnet(p.start, nic.ip!, p.mask));
    if (!pool) return { error: `${server.name}: no DHCP pool matches subnet of ${giaddrOrIface}` };
    const cands: string[] = [];
    for (let i = 0; i < pool.max; i++) cands.push(intToIp(ipToInt(pool.start) + i));
    const ip = allocate(topo, server, mac, cands, pool.name);
    if (!ip) return { error: `${server.name}: DHCP pool ${pool.name} is exhausted` };
    return { server, ip, mask: pool.mask, gateway: pool.gateway && pool.gateway !== '0.0.0.0' ? pool.gateway : undefined, dns: pool.dns && pool.dns !== '0.0.0.0' ? pool.dns : undefined, tftp: pool.tftp || undefined, poolName: pool.name, via, path };
  }
  return { error: `${server.name} does not run a DHCP server` };
}

/** DHCP snooping: offers coming back towards the client must enter snooping switches on trusted ports */
function snoopingBlocks(topo: Topology, path: L2Hop[]): { reason: string; at: Device } | null {
  // the offer meets the switch next to the server first
  for (const h of path.slice().reverse()) {
    const d = topo.devices[h.device];
    if (!d?.ios?.dhcpSnooping || h.vlan === undefined || !h.outPort) continue;
    if (!d.ios.dhcpSnoopingVlans.includes(h.vlan)) continue;
    const port = findIface(d, h.outPort);
    if (port && !port.dhcpSnoopTrust) return { at: d, reason: `${d.name}: DHCP snooping dropped the DHCPOFFER received on untrusted port ${shortIfName(h.outPort)} (VLAN ${h.vlan})` };
  }
  return null;
}

export function dhcpRenew(topo: Topology, devId: string, ifName?: string): DhcpResult {
  const d = topo.devices[devId];
  const nic = ifName ? findIface(d, ifName) : d.type === 'ipphone' ? d.interfaces.find((i) => i.kind === 'vlan') : d.interfaces.find((i) => i.kind === 'eth' && isUp(getState(topo), d.id, i.name)) || d.interfaces.find((i) => isUp(getState(topo), d.id, i.name)) || d.interfaces[0];
  const steps: SimStep[] = [];
  if (!nic) return { ok: false, message: 'No network interface', steps };
  const st = getState(topo);
  const ctx: SimCtx = { topo, st, steps, commit: true, arpMiss: false, lastIngress: new Map() };
  const say = (dev: Device, text: string, status: SimStep['status'] = 'ok') => step(ctx, dev, { kind: 'info', text, status, proto: 'DHCP', l4: 'udp', app: 'DHCP', sport: 68, dport: 67 });
  const apipa = (why: string): DhcpResult => {
    if (d.ios) {
      // a router keeps "no address" - APIPA is a host feature
      nic.ip = undefined;
      nic.mask = undefined;
      delete nic.lease;
      topo.rev++;
      say(d, `DHCP failed: ${why}`, 'drop');
      return { ok: false, message: `DHCP request failed: ${why}`, steps };
    }
    if (d.type === 'ipphone') {
      // a phone shows "Configuring IP" and asks again
      nic.ip = nic.mask = d.host!.gateway = d.host!.tftp = undefined;
      topo.rev++;
      say(d, `DHCP failed: ${why}`, 'drop');
      return { ok: false, message: `DHCP request failed: ${why}`, steps };
    }
    nic.ip = `169.254.${(parseInt(nic.mac.slice(-4, -2), 16) % 254) + 1}.${(parseInt(nic.mac.slice(-2), 16) % 254) + 1}`;
    nic.mask = '255.255.0.0';
    if (d.host) {
      d.host.gateway = undefined;
      d.host.apipa = true;
    }
    topo.rev++;
    say(d, `DHCP failed: ${why}. Using APIPA address ${nic.ip}`, 'drop');
    return { ok: false, message: `DHCP request failed: ${why}\nAPIPA is being used: ${nic.ip}`, ip: nic.ip, steps };
  };
  if (!isUp(st, d.id, nic.name)) return apipa(`${shortIfName(nic.name)} is not connected / link is down`);
  // clear old address before discovering
  nic.ip = undefined;
  nic.mask = undefined;
  topo.rev++;
  const st2 = getState(topo);
  ctx.st = st2;
  const fl = l2Flood(topo, st2, d.id, nic.name, { srcMac: nic.mac, kind: 'dhcp', learn: true, enforce: true });
  const isServer = (ed: Device, ei: Iface) => !!((ed.services?.dhcp.enabled && ei.ip) || (ed.ios && ed.ios.dhcpPools.length && ei.ip && ed.ios.dhcpPools.some((p) => p.network && inPrefix(ei.ip!, p.network, p.mask!))));
  const isRelay = (ed: Device, ei: Iface) => !!(ed.ios && ei.helpers && ei.helpers.length && ei.ip);
  const takes = fl.endpoints.filter((e) => [isServer, isRelay].some((is) => is(topo.devices[e.device], findIface(topo.devices[e.device], e.iface)!))).map((e) => e.device);
  /** DISCOVER and REQUEST: the client has no address yet, so it asks everybody */
  const ask = (op: 'DISCOVER' | 'REQUEST', text: string, note?: string) => {
    ctx.msg = newMsg({ proto: 'DHCP', title: `DHCP ${op}`, from: d.name, to: 'everybody', note });
    const p: Packet = { src: '0.0.0.0', dst: '255.255.255.255', proto: 'udp', sport: 68, dport: 67, ttl: isHostType(d.type) ? 128 : 255, app: 'DHCP' };
    showFlood(ctx, d, fl, { ...pduOf(p), kind: 'info', op, text, outIface: nic.name, srcIp: p.src, dstIp: p.dst, srcMac: nic.mac, dstMac: 'ffff.ffff.ffff', proto: 'DHCP' }, { takes, word: 'broadcast', ignore: 'they are no DHCP server' });
  };
  /** OFFER and ACK: from the server (or the relay agent) on this network to the MAC address of the client */
  const give = (op: 'OFFER' | 'ACK', e: L2Endpoint, o: Offer, text: string, stopAt?: Device) => {
    const by = topo.devices[e.device];
    const bi = findIface(by, e.iface)!;
    ctx.msg = newMsg({ proto: 'DHCP', title: `DHCP ${op}`, from: by.name, to: d.name, note: o.ip });
    const p: Packet = { src: bi.ip ?? '', dst: o.ip, proto: 'udp', sport: 67, dport: 68, ttl: 128, app: 'DHCP' };
    const way = backPath(st2, e.path);
    showPath(ctx, stopAt ? way.slice(0, way.findIndex((h) => h.device === stopAt.id) + 1) : way, { ...pduOf(p), op, srcIp: p.src, dstIp: p.dst, srcMac: bi.mac, dstMac: nic.mac, proto: 'DHCP' }, { first: { kind: 'info', text } });
  };
  /** the offer of a server, or what stops it */
  const accept = (e: L2Endpoint, o: Offer): boolean => {
    const block = snoopingBlocks(topo, e.path);
    const terms = `${o.ip} ${o.mask}, gateway ${o.gateway ?? '-'}, DNS ${o.dns ?? '-'}`;
    give('OFFER', e, o, `DHCPOFFER from ${o.server.name} (${o.via}, pool ${o.poolName}): ${terms}`, block?.at);
    if (!block) {
      step(ctx, d, { kind: 'deliver', l4: 'udp', app: 'DHCP', op: 'OFFER', text: `${d.name} gets the offer of ${o.ip}`, proto: 'DHCP' });
      return true;
    }
    step(ctx, block.at, { kind: 'drop', l4: 'udp', app: 'DHCP', op: 'OFFER', text: `DROPPED: ${block.reason}`, proto: 'DHCP' });
    errors.push(block.reason);
    return false;
  };
  ask('DISCOVER', `DHCPDISCOVER broadcast from ${nic.mac} (src 0.0.0.0 -> 255.255.255.255): is there a DHCP server?`);
  const errors: string[] = fl.drops.map((x) => x.reason);
  let offer: Offer | null = null;
  let giver: L2Endpoint | null = null;
  let relayed: { r: AppResult; from: number } | null = null;
  for (const e of fl.endpoints) {
    const ed = topo.devices[e.device];
    const ei = findIface(ed, e.iface)!;
    // direct server on the segment
    if (isServer(ed, ei)) {
      const o = offerFrom(topo, ed, ei.ip!, nic.mac, e.path, 'direct');
      if ('error' in o) {
        errors.push(o.error);
        continue;
      }
      if (!accept(e, o)) continue;
      offer = o;
      giver = e;
      break;
    }
    // relay agent
    if (isRelay(ed, ei)) {
      say(ed, `DHCP relay on ${shortIfName(ei.name)}: forwarding request as unicast to ${ei.helpers!.join(', ')} (giaddr ${ei.ip})`);
      for (const h of ei.helpers!) {
        const r = appRequest(topo, ed.id, h, 'udp', 67, 'DHCP', { source: ei.ip });
        const from = steps.length;
        steps.push(...r.steps);
        if (r.ask) r.ask.title = 'DHCP DISCOVER, relayed';
        if (r.answer) r.answer.title = 'DHCP OFFER to the relay';
        for (const s of r.steps) if (s.app === 'DHCP') s.op = s.msg === r.answer ? 'OFFER' : 'DISCOVER';
        if (!r.ok || !r.device) {
          errors.push(`relay ${ed.name} could not reach DHCP server ${h}: ${r.reason}`);
          continue;
        }
        const o = offerFrom(topo, r.device, ei.ip!, nic.mac, e.path, `relay ${ed.name}`);
        if ('error' in o) {
          errors.push(o.error);
          continue;
        }
        if (!accept(e, o)) continue;
        offer = o;
        giver = e;
        relayed = { r, from };
        break;
      }
      if (offer) break;
    }
  }
  if (!offer || !giver) return apipa(errors.length ? errors[0] : 'no DHCP server answered on this network (no server, or no "ip helper-address" on the gateway)');
  // the second half of DORA takes the same way as the first
  ask('REQUEST', `DHCPREQUEST broadcast: ${d.name} takes ${offer.ip} (every server hears it, so the others keep their address)`, offer.ip);
  if (relayed?.r.ask && relayed.r.answer) {
    const { r, from } = relayed;
    const k = from + r.steps.findIndex((s) => s.msg === r.answer);
    const [relay, srv] = [r.ask!.from, r.ask!.to];
    sameWay(ctx, { msg: r.ask, range: [from, k] }, newMsg({ proto: 'DHCP', title: 'DHCP REQUEST, relayed', from: relay, to: srv }), { op: 'REQUEST' }, `${srv} writes down the lease: ${offer.ip} belongs to ${nic.mac}`);
    sameWay(ctx, { msg: r.answer, range: [k, from + r.steps.length] }, newMsg({ proto: 'DHCP', title: 'DHCP ACK to the relay', from: srv, to: relay }), { op: 'ACK' }, `${relay} gets the ACK for ${d.name}`);
  }
  give('ACK', giver, offer, `DHCPACK: ${offer.ip} ${offer.mask}, gateway ${offer.gateway ?? '-'}, DNS ${offer.dns ?? '-'} (from ${offer.server.name})`);
  step(ctx, d, { kind: 'deliver', l4: 'udp', app: 'DHCP', op: 'ACK', text: `${d.name} now uses ${offer.ip}`, proto: 'DHCP', srcIp: undefined, dstIp: offer.ip });
  nic.ip = offer.ip;
  nic.mask = offer.mask;
  if (d.host) {
    d.host.gateway = offer.gateway;
    d.host.dns = offer.dns;
    if (d.type === 'ipphone') d.host.tftp = offer.tftp;
    d.host.apipa = false;
  } else if (d.ios) {
    nic.lease = { server: offer.server.interfaces.find((i) => i.ip)?.ip ?? offer.server.name, gateway: offer.gateway, dns: offer.dns, domain: offer.domain };
  }
  offer.server.runtime.leases = offer.server.runtime.leases.filter((l) => l.mac !== nic.mac || l.pool !== offer!.poolName);
  offer.server.runtime.leases.push({ ip: offer.ip, mac: nic.mac, pool: offer.poolName, clientId: d.name });
  // snooping bindings on every snooping switch on the path
  for (const h of offer.path) {
    const sw = topo.devices[h.device];
    if (sw?.ios?.dhcpSnooping && h.vlan !== undefined && sw.ios.dhcpSnoopingVlans.includes(h.vlan) && h.inPort) {
      sw.runtime.snoopBindings = sw.runtime.snoopBindings.filter((b) => b.mac !== nic.mac);
      sw.runtime.snoopBindings.push({ mac: nic.mac, ip: offer.ip, vlan: h.vlan, port: h.inPort });
    }
  }
  topo.rev++;
  return { ok: true, message: `DHCP request successful.\nIP ${offer.ip}  mask ${offer.mask}  gateway ${offer.gateway ?? '-'}  DNS ${offer.dns ?? '-'}  (from ${offer.server.name})`, ip: offer.ip, steps };
}

export function dhcpRelease(topo: Topology, devId: string, ifName?: string) {
  const d = topo.devices[devId];
  for (const nic of d.interfaces) {
    if (!nic.ip || (ifName && nic.name !== ifName)) continue;
    delete nic.lease;
    for (const s of Object.values(topo.devices)) s.runtime.leases = s.runtime.leases.filter((l) => l.mac !== nic.mac);
    nic.ip = undefined;
    nic.mask = undefined;
  }
  if (d.host) d.host.gateway = undefined;
  topo.rev++;
}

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
/** the DNS server a device uses: its IPv4 setting, else the one it learned with DHCPv6 */
export function dnsServerOf(topo: Topology, d: Device): string | undefined {
  if (d.ios) return d.ios.nameServers[0];
  if (d.host) return d.host.dns || dns6Of(topo, d)[0];
  return d.wrouter?.dns;
}
/** write into the packet flow what was asked and answered; the server's own question to its forwarder comes before its answer */
function dnsSteps(r: AppResult, name: string, type: DnsType, answer: string, forwarded: SimStep[] = []): SimStep[] {
  if (r.ask) r.ask.note = `${name} (${type})?`;
  if (r.answer) r.answer.note = answer || 'no such name';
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
  const d = topo.devices[devId];
  if (d.ios) {
    const st = d.ios.hosts[name.toLowerCase()];
    if (st) return { ok: true, ip: st, steps: [] };
    if (!d.ios.domainLookup) return { ok: false, reason: `% Unrecognized host or address (ip domain-lookup is disabled)`, steps: [] };
  }
  const dnsServer = dnsServerOf(topo, d);
  if (!dnsServer) return { ok: false, reason: 'no DNS server configured', steps: [] };
  const r = askDns(topo, devId, dnsServer);
  if (!r.ok || !r.device) return { ok: false, server: dnsServer, reason: `DNS request to ${dnsServer} timed out (${r.reason})`, steps: dnsSteps(r, name, 'A', '') };
  const ip = dnsLookupOnServer(topo, r.device, name, dnsServer);
  if (ip && d.ios) (d.runtime.names = d.runtime.names ?? {})[name.toLowerCase()] = ip;
  let more: SimStep[] = [];
  // DNS servers forward unknown names to their own DNS server (forwarder), like a real resolver
  if (!ip && depth < 2 && r.device.services?.dns.enabled && r.device.host?.dns && r.device.host.dns !== dnsServer) {
    const f = dnsResolve(topo, r.device.id, name, depth + 1);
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
}

export function httpGet(topo: Topology, devId: string, url: string): HttpResult {
  const u = isIp6(url.trim()) ? `[${url.trim()}]` : url.trim();
  const m = /^(https?):\/\/(\[[^\]]+\]|[^/:]+)(?::(\d+))?/i.exec(u) || /^()(\[[^\]]+\]|[^/:]+)(?::(\d+))?/.exec(u);
  if (!m) return { ok: false, reason: 'Invalid URL', steps: [] };
  const https = (m[1] || '').toLowerCase() === 'https';
  const host = m[2].replace(/^\[|\]$/g, '');
  const port = m[3] ? Number(m[3]) : https ? 443 : 80;
  const page = /^(?:https?:\/\/)?(?:\[[^\]]+\]|[^/]+)(\/\S*)?/i.exec(u)?.[1] ?? '/';
  const named = (r: { ask?: SimMsg }) => {
    if (r.ask && !https) r.ask.note = page;
  };
  const lit = isIp6(host);
  const dns: DnsResult = lit ? { ok: true, ip: host, steps: [] } : dnsResolve(topo, devId, host);
  const six = lit ? host : dns.ok ? undefined : dnsResolve6(topo, devId, host);
  if (six) {
    const r = isIp6(host) || hasIp6(topo, devId) ? appRequest6(topo, devId, six, 'tcp', port, https ? 'HTTPS' : 'HTTP') : { ok: false, reason: 'the name has only an IPv6 address and this device has no IPv6', steps: [], device: undefined };
    named(r);
    const ip = fmt6(parse6(six)!);
    if (!r.ok || !r.device) return { ok: false, reason: `Request timeout / connection failed: ${r.reason}`, steps: r.steps, ip };
    return { ok: true, body: r.device.services?.http.page ?? '<p>OK</p>', steps: r.steps, ip };
  }
  if (!dns.ok) return { ok: false, reason: `Cannot resolve ${host}: ${dns.reason}`, steps: dns.steps };
  const r = appRequest(topo, devId, dns.ip!, 'tcp', port, https ? 'HTTPS' : 'HTTP');
  named(r);
  const steps = [...dns.steps, ...r.steps];
  if (!r.ok || !r.device) return { ok: false, reason: `Request timeout / connection failed: ${r.reason}`, steps, ip: dns.ip };
  if (r.device.type === 'internet') {
    const h = (r.device.publicHosts || []).find((x) => x.ip === dns.ip);
    return { ok: true, body: `<h1>${h?.name ?? dns.ip}</h1><p>Simulated public website on the Internet. If you can see this page, your DNS, routing and NAT are working.</p>`, steps, ip: dns.ip };
  }
  return { ok: true, body: r.device.services?.http.page ?? '<p>OK</p>', steps, ip: dns.ip };
}

export function tftpPut(topo: Topology, devId: string, serverIp: string, file: string, content: string): { ok: boolean; reason?: string } {
  const r = appRequest(topo, devId, serverIp, 'udp', 69, 'TFTP');
  if (!r.ok || !r.device?.services) return { ok: false, reason: r.reason || 'not a TFTP server' };
  const files = r.device.services.tftp.files;
  const ex = files.find((f) => f.name === file);
  if (ex) ex.content = content;
  else files.push({ name: file, content });
  return { ok: true };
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

/** take over the time of the NTP server */
export function ntpSync(topo: Topology, d: Device): NtpState | undefined {
  if (!d.ios?.ntpServers.length) return undefined;
  const s = ntpStatus(topo, d.id);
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
    const logs = r.ok ? r.device?.services?.syslog.logs : undefined;
    if (!logs) continue;
    logs.push(`${new Date().toLocaleTimeString()} ${d.name}: ${stampOf(topo, d, 'log')}${msg}`);
    if (logs.length > 500) logs.splice(0, logs.length - 500);
  }
});

export { deviceOwning };
