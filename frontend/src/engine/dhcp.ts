// DHCP for IPv4: the four messages (DORA) over the simulated network, pools of routers and
// servers, relay agents, reserved addresses, conflicts, leases, DHCP snooping.
import type { Device, DhcpPool, Iface, Packet, SimStep, Topology } from './types';
import { getState, isUp } from './compute';
import { addrsOf, findIface, hasIp, hostOf, isHostType, shortIfName } from './devices';
import { broadcastOf, inPrefix, intToIp, ipToInt, isIp, networkOf, sameSubnet } from './ip';
import { backPath, key, l2Flood, type L2Endpoint, type L2Hop } from './l2';
import { appRequest, type AppResult } from './sim';
import { newMsg, pduOf, sameWay, showFlood, showPath, step, type SimCtx } from './steps';
import { debugging, debugLine, logMessage } from './console';
import { record } from './talk';
import { netTime } from './time';
import { option43 } from './wlc';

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
  dnsMore?: string[];
  domain?: string;
  tftp?: string;
  opt43?: string[];
  wins?: string[];
  node?: string;
  secs?: number; // lease time (undefined = without an end)
  manual?: boolean; // reserved address
  poolName: string;
  via: string;
  path: L2Hop[];
}

const count = (d: Device, msg: string) => void ((d.runtime.dhcpStat = d.runtime.dhcpStat ?? {})[msg] = (d.runtime.dhcpStat[msg] ?? 0) + 1);
/** "0100.d0ba.8e74.02": the client identifier of an Ethernet device */
export const clientIdOf = (mac: string) => (`01${mac.replace(/\W/g, '')}`.match(/.{1,4}/g) ?? []).join('.');
/** "debug ip dhcp server packet" and "events" */
const dbgServer = (topo: Topology, d: Device, what: 'packet' | 'events', l: string[]) => debugging(d, `ip dhcp server ${what}`) && l.forEach((x) => debugLine(topo, d, `DHCPD: ${x}`));

function allocate(topo: Topology, server: Device, mac: string, candidates: string[], poolName: string): string | undefined {
  const rt = server.runtime;
  const existing = rt.leases.find((l) => l.mac === mac && l.pool === poolName);
  if (existing) return existing.ip;
  const leased = new Set(rt.leases.map((l) => l.ip));
  const st = getState(topo);
  const owned = new Set<string>();
  for (const d of Object.values(topo.devices)) for (const i of d.interfaces) if (i.ip && (isUp(st, d.id, i.name) || isHostType(d.type)) && !(i.mac === mac)) for (const x of addrsOf(i)) owned.add(x.ip);
  for (const c of candidates) {
    if (leased.has(c) || rt.conflicts?.some((x) => x.ip === c)) continue;
    if (!owned.has(c)) return c;
    // the server pings an address before it offers it; without that the client finds the other device with ARP
    if (!server.ios) continue;
    const mine = server.interfaces.some((i) => hasIp(i, c));
    if (mine) continue;
    const how = server.ios.dhcpPing === 0 ? ('Gratuitous ARP' as const) : ('Ping' as const);
    (rt.conflicts = rt.conflicts ?? []).push({ ip: c, how, t: netTime(topo), pool: poolName });
    if (!server.ios.extraLines.includes('no ip dhcp conflict logging')) logMessage(topo, server, how === 'Ping' ? `%DHCPD-4-PING_CONFLICT: DHCP address conflict:  server pinged ${c}.` : `%DHCPD-4-DECLINE_CONFLICT: DHCP address conflict: client ${clientIdOf(mac)} declined ${c}.`);
  }
  return undefined;
}

const broadcastNum = (i: Iface) => ipToInt(broadcastOf(i.ip!, i.mask!));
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
    const more = (p: DhcpPool) => ({
      gateway: p.defaultRouter,
      dns: p.dns,
      dnsMore: p.dnsMore,
      domain: p.domain,
      tftp: p.tftp,
      opt43: p.options?.map((o) => /^(?:option )?43 (?:hex|ip) (.+)$/i.exec(o)?.[1]).filter((x): x is string => !!x).flatMap(option43),
      wins: p.netbios,
      node: p.nodeType,
      secs: p.leaseForever ? undefined : p.leaseTime ? p.leaseTime[0] * 86400 + p.leaseTime[1] * 3600 + p.leaseTime[2] * 60 : (p.lease ?? 1) * 86400,
    });
    // a pool with "host" belongs to one client
    const id = clientIdOf(mac);
    const own = server.ios.dhcpPools.find((p) => p.host && (p.clientId === id || p.hw === mac) && inPrefix(giaddrOrIface, networkOf(p.host.ip, p.host.mask), p.host.mask));
    if (own) {
      const net = server.ios.dhcpPools.find((p) => p.network && p.mask && inPrefix(own.host!.ip, p.network, p.mask));
      const m = more(own);
      return { server, ip: own.host!.ip, mask: own.host!.mask, ...(net ? { gateway: net.defaultRouter, dns: net.dns, dnsMore: net.dnsMore, domain: net.domain } : {}), ...Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)), secs: undefined, manual: true, poolName: own.name, via, path };
    }
    const pool = server.ios.dhcpPools.find((p) => p.network && p.mask && inPrefix(giaddrOrIface, p.network, p.mask));
    if (!pool) return { error: `${server.name} has DHCP pools but none matches subnet of ${giaddrOrIface}` };
    // an address reserved for another client is not given away
    const fixed = new Set(server.ios.dhcpPools.filter((p) => p.host).map((p) => p.host!.ip));
    const ip = allocate(topo, server, mac, ciscoCandidates(server, pool.network!, pool.mask!).filter((x) => !fixed.has(x)), pool.name);
    if (!ip) return { error: `${server.name}: DHCP pool ${pool.name} has no free addresses (check excluded-address ranges)` };
    return { server, ip, mask: pool.mask!, ...more(pool), poolName: pool.name, via, path };
  }
  // the provider gives one address of the line to its customer
  if (server.type === 'internet') {
    const i = server.interfaces.find((x) => x.ip === giaddrOrIface);
    if (!i?.mask) return { error: `${server.name} has no address on this line` };
    const ip = allocate(topo, server, mac, Array.from({ length: Math.min(256, broadcastNum(i) - ipToInt(networkOf(i.ip!, i.mask)) - 1) }, (_, k) => intToIp(ipToInt(networkOf(i.ip!, i.mask!)) + k + 1)).filter((x) => x !== i.ip), i.name);
    return ip ? { server, ip, mask: i.mask, gateway: i.ip, dns: server.publicHosts?.find((h) => h.services.includes('dns'))?.ip, secs: 86400, poolName: i.name, via, path } : { error: `${server.name}: no free address on this line` };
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

/** a snooping switch writes option 82 into the request; an IOS server or relay refuses that when no relay agent has signed it */
function option82(topo: Topology, path: L2Hop[]): Device | undefined {
  return path.map((h) => ({ h, d: topo.devices[h.device] })).find(({ h, d }) => d?.ios?.dhcpSnooping && h.vlan !== undefined && d.ios.dhcpSnoopingVlans.includes(h.vlan) && !d.ios.extraLines.includes('no ip dhcp snooping information option') && !findIface(d, h.inPort ?? '')?.dhcpSnoopTrust)?.d;
}

const serves = (p: DhcpPool, ip: string) => (p.network ? inPrefix(ip, p.network, p.mask!) : !!p.host && inPrefix(ip, networkOf(p.host.ip, p.host.mask), p.host.mask));
const isServer = (ed: Device, ei: Iface) => !!((ed.type === 'internet' && ei.ip) || (ed.services?.dhcp.enabled && ei.ip) || (ed.ios && !ed.ios.noDhcpService && ei.ip && ed.ios.dhcpPools.some((p) => serves(p, ei.ip!))));
const isRelay = (ed: Device, ei: Iface) => !!(ed.ios && !ed.ios.noDhcpService && !ed.ios.noForwardUdp?.includes(67) && ei.helpers && ei.helpers.length && ei.ip);
/** the network card a host uses for DHCP */
export const clientNic = (topo: Topology, d: Device): Iface | undefined => (d.type === 'ipphone' ? d.interfaces.find((i) => i.kind === 'vlan') : d.interfaces.find((i) => i.kind === 'eth' && isUp(getState(topo), d.id, i.name)) || d.interfaces.find((i) => isUp(getState(topo), d.id, i.name)) || d.interfaces[0]);

export function dhcpRenew(topo: Topology, devId: string, ifName?: string): DhcpResult {
  const d = topo.devices[devId];
  const nic = ifName ? findIface(d, ifName) : clientNic(topo, d);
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
    if (d.type === 'ap') {
      nic.ip = nic.mask = d.apGateway = undefined;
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
  const takes = fl.endpoints.filter((e) => [isServer, isRelay].some((is) => is(topo.devices[e.device], findIface(topo.devices[e.device], e.iface)!))).map((e) => e.device);
  /** DISCOVER and REQUEST: the client has no address yet, so it asks everybody */
  const ask = (op: 'DISCOVER' | 'REQUEST', text: string, note?: string) => {
    ctx.msg = newMsg({ proto: 'DHCP', title: `DHCP ${op}`, from: d.name, to: 'everybody', note, body: [['Operation', 'BOOTREQUEST (1)'], ['Client IP', '0.0.0.0'], ['Your IP', '0.0.0.0'], ['Client MAC', nic.mac], ['Option 53', op === 'DISCOVER' ? 'Discover (1)' : 'Request (3)'], ...(note ? [['Option 50', `I want ${note}`] as [string, string]] : []), ['Option 55', 'please send: mask, router, DNS, domain name']] });
    const p: Packet = { src: '0.0.0.0', dst: '255.255.255.255', proto: 'udp', sport: 68, dport: 67, ttl: isHostType(d.type) ? 128 : 255, app: 'DHCP' };
    showFlood(ctx, d, fl, { ...pduOf(p), kind: 'info', op, text, outIface: nic.name, srcIp: p.src, dstIp: p.dst, srcMac: nic.mac, dstMac: 'ffff.ffff.ffff', proto: 'DHCP' }, { takes, word: 'broadcast', ignore: 'they are no DHCP server' });
  };
  /** OFFER and ACK: from the server (or the relay agent) on this network to the MAC address of the client */
  const give = (op: 'OFFER' | 'ACK', e: L2Endpoint, o: Offer, text: string, stopAt?: Device) => {
    const by = topo.devices[e.device];
    const bi = findIface(by, e.iface)!;
    ctx.msg = newMsg({ proto: 'DHCP', title: `DHCP ${op}`, from: by.name, to: d.name, note: o.ip, body: [['Operation', 'BOOTREPLY (2)'], ['Your IP', o.ip], ['Server IP', o.server.interfaces.find((x) => x.ip)?.ip ?? '-'], ['Relay IP', by === o.server ? '0.0.0.0' : (bi.ip ?? '-')], ['Client MAC', nic.mac], ['Option 53', op === 'OFFER' ? 'Offer (2)' : 'ACK (5)'], ['Option 1', `Subnet mask ${o.mask}`], ...(o.gateway ? [['Option 3', `Router ${o.gateway}`] as [string, string]] : []), ...(o.dns ? [['Option 6', `DNS ${[o.dns, ...(o.dnsMore ?? [])].join(', ')}`] as [string, string]] : []), ...(o.domain ? [['Option 15', `Domain ${o.domain}`] as [string, string]] : []), ...(o.tftp ? [['Option 150', `TFTP server ${o.tftp}`] as [string, string]] : []), ['Option 51', o.secs === undefined ? 'Lease without an end' : `Lease ${o.secs} seconds`]] });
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
    const sw = ed.ios && !ed.ios.extraLines.includes('ip dhcp relay information trust-all') && (isServer(ed, ei) || isRelay(ed, ei)) ? option82(topo, e.path) : undefined;
    if (sw) {
      const why = `${ed.name} drops the DHCPDISCOVER: ${sw.name} (DHCP snooping) has put option 82 into it, but the relay address is 0.0.0.0. On ${sw.name}: "no ip dhcp snooping information option"`;
      step(ctx, ed, { kind: 'drop', l4: 'udp', app: 'DHCP', op: 'DISCOVER', text: `DROPPED: ${why}`, proto: 'DHCP' });
      errors.push(why);
      continue;
    }
    // direct server on the segment
    if (isServer(ed, ei)) {
      count(ed, 'DHCPDISCOVER');
      dbgServer(topo, ed, 'packet', [`DHCPDISCOVER received from client ${clientIdOf(nic.mac)} on interface ${ei.name}.`]);
      const o = offerFrom(topo, ed, ei.ip!, nic.mac, e.path, 'direct');
      if ('error' in o) {
        errors.push(o.error);
        continue;
      }
      count(ed, 'DHCPOFFER');
      dbgServer(topo, ed, 'packet', [`Sending DHCPOFFER to client ${clientIdOf(nic.mac)} (${o.ip}).`, `broadcasting BOOTREPLY to client ${nic.mac}.`]);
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
        count(r.device, 'DHCPDISCOVER');
        dbgServer(topo, ed, 'packet', [`setting giaddr to ${ei.ip}.`, `BOOTREQUEST from ${clientIdOf(nic.mac)} forwarded to ${h}.`]);
        dbgServer(topo, r.device, 'packet', [`DHCPDISCOVER received from client ${clientIdOf(nic.mac)} through relay ${ei.ip}.`]);
        const o = offerFrom(topo, r.device, ei.ip!, nic.mac, e.path, `relay ${ed.name}`);
        if ('error' in o) {
          errors.push(o.error);
          continue;
        }
        count(r.device, 'DHCPOFFER');
        dbgServer(topo, r.device, 'packet', [`Sending DHCPOFFER to client ${clientIdOf(nic.mac)} (${o.ip}).`, `unicasting BOOTREPLY for client ${nic.mac} to relay ${ei.ip}.`]);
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
  const now = netTime(topo);
  const end = offer.secs === undefined ? undefined : now + offer.secs * 1000;
  const from = offer.server.interfaces.find((i) => i.ip && sameSubnet(i.ip, offer!.ip, i.mask!))?.ip ?? offer.server.interfaces.find((i) => i.ip)?.ip ?? offer.server.name;
  if (d.host) {
    d.host.gateway = offer.gateway;
    d.host.dns = offer.dns;
    d.host.dnsMore = offer.dnsMore?.length ? offer.dnsMore : undefined;
    d.host.lease = { server: from, from: now, end, domain: offer.domain, wins: offer.wins, node: offer.node };
    if (d.type === 'ipphone' || offer.tftp) d.host.tftp = offer.tftp;
    d.host.apipa = false;
  } else if (d.lwap) {
    d.apGateway = offer.gateway;
    Object.assign(d.lwap, { opt43: offer.opt43, dns: offer.dns, domain: offer.domain });
    nic.lease = { server: from, gateway: offer.gateway, dns: offer.dns, domain: offer.domain, end, secs: offer.secs };
  } else if (d.ios) {
    nic.lease = { server: from, gateway: offer.gateway, dns: offer.dns, domain: offer.domain, end, secs: offer.secs };
  }
  const srv = offer.server;
  count(srv, 'DHCPREQUEST');
  count(srv, 'DHCPACK');
  dbgServer(topo, srv, 'packet', [`DHCPREQUEST received from client ${clientIdOf(nic.mac)}.`, `Sending DHCPACK to client ${clientIdOf(nic.mac)} (${offer.ip}).`]);
  if (!srv.runtime.leases.some((l) => l.mac === nic.mac && l.pool === offer!.poolName)) dbgServer(topo, srv, 'events', [`assigned IP address ${offer.ip} to client ${clientIdOf(nic.mac)}.`]);
  offer.server.runtime.leases = offer.server.runtime.leases.filter((l) => l.mac !== nic.mac || l.pool !== offer!.poolName);
  offer.server.runtime.leases.push({ ip: offer.ip, mac: nic.mac, pool: offer.poolName, clientId: d.name, ...(end !== undefined ? { end } : {}), ...(offer.manual ? { manual: true } : {}) });
  // snooping bindings on every snooping switch on the path
  for (const h of offer.path) {
    const sw = topo.devices[h.device];
    if (sw?.ios?.dhcpSnooping && h.vlan !== undefined && sw.ios.dhcpSnoopingVlans.includes(h.vlan) && h.inPort) {
      sw.runtime.snoopBindings = sw.runtime.snoopBindings.filter((b) => b.mac !== nic.mac);
      sw.runtime.snoopBindings.push({ mac: nic.mac, ip: offer.ip, vlan: h.vlan, port: h.inPort, ...(end !== undefined ? { end } : {}) });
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
    for (const s of Object.values(topo.devices)) {
      const old = s.runtime.leases.filter((l) => l.mac === nic.mac);
      if (!old.length) continue;
      s.runtime.leases = s.runtime.leases.filter((l) => l.mac !== nic.mac);
      count(s, 'DHCPRELEASE');
      for (const l of old) dbgServer(topo, s, 'events', [`returned ${l.ip} to address pool ${l.pool}.`]);
    }
    nic.ip = undefined;
    nic.mask = undefined;
  }
  if (d.host) {
    d.host.gateway = undefined;
    delete d.host.lease;
    delete d.host.dnsMore;
  }
  topo.rev++;
}

/** ask for an address; returns a hint when it failed, undefined when the interface is down */
export function dhcpClientRequest(topo: Topology, d: Device, i: Iface): string | undefined {
  const st = getState(topo).up.get(key(d.id, i.name));
  if (!st?.line) return undefined;
  const r = dhcpRenew(topo, d.id, i.name);
  if (!r.ok) return `! PacketShala hint: ${shortIfName(i.name)} got no address from DHCP: ${r.message.replace(/^DHCP request failed: /, '')}`;
  logMessage(topo, d, `%DHCP-6-ADDRESS_ASSIGN: Interface ${i.name} assigned DHCP address ${i.ip}, mask ${i.mask}, hostname ${hostOf(d)}`);
  return '';
}

// ---------------------------------------------------------------------------
// clients while the time runs
// ---------------------------------------------------------------------------
/** an automatic question; the list of the whole network shows its packets */
function asks(topo: Topology, d: Device): boolean {
  const r = dhcpRenew(topo, d.id);
  record(r.steps);
  return r.ok;
}
interface Try {
  at: number; // network time of the next question
  n: number; // questions without an answer
  link: string; // cable that was connected the last time
  again?: boolean; // the cable was plugged in again: is the address still right?
  renew?: number; // half of the lease is over
}
const tries = new WeakMap<Topology, Map<string, Try>>();
/** seconds between the questions of a client that gets no answer; after that every five minutes, like Windows */
const PAUSE = [4, 8, 16, 32];

/**
 * Clients ask by themselves: after the link has come up, while they have no address, and to
 * renew a lease when half of it is over. At most two clients ask in one step, so a big
 * network stays fast. true = an address has changed
 */
export function dhcpTick(topo: Topology): boolean {
  const now = netTime(topo);
  let st = getState(topo);
  let all = tries.get(topo);
  if (!all) tries.set(topo, (all = new Map()));
  let work = 2;
  let hit = false;
  const devs = Object.values(topo.devices);
  const anyone = devs.some((d) => d.type === 'internet' || d.services?.dhcp.enabled || !!d.ios?.dhcpPools.length);
  for (const d of devs) {
    const nics = d.lwap?.dhcp ? [d.interfaces[0]] : d.ios ? d.interfaces.filter((i) => i.dhcpClient && !i.shutdown) : d.host?.dhcp && d.type !== 'ipphone' ? [clientNic(topo, d)] : [];
    for (const nic of nics) {
      if (!nic) continue;
      const k = `${d.id}|${nic.name}`;
      const link = isUp(st, d.id, nic.name) ? (st.byEnd.get(k) ?? []).map((l) => l.id).join() || 'up' : '';
      let t = all.get(k);
      if (!t) all.set(k, (t = { at: now + 1000, n: 0, link }));
      else if (t.link !== link) Object.assign(t, { link, at: now + 1000, n: 0, again: !!nic.ip });
      if (!link) continue;
      const has = !!nic.ip && !d.host?.apipa;
      const lease = d.ios || d.lwap ? nic.lease : d.host?.lease;
      if (has && !t.again) {
        if (lease?.end === undefined) continue;
        t.renew ??= lease.end - ((d.host?.lease ? lease.end - d.host.lease.from : (nic.lease?.secs ?? 86400) * 1000) / 2);
        if (now < t.renew) continue;
        const left = lease.end - now;
        if (left > 0 && (work < 1 || !appRequest(topo, d.id, lease.server, 'udp', 67, 'DHCP', { commit: false }).ok)) {
          t.renew = now + Math.max(60000, left / 2);
          continue;
        }
      } else {
        if (now < t.at) continue;
        const near = anyone && l2Flood(topo, st, d.id, nic.name, { srcMac: nic.mac, kind: 'dhcp' }).endpoints.some((e) => [isServer, isRelay].some((is) => is(topo.devices[e.device], findIface(topo.devices[e.device], e.iface)!)));
        if (!near || work < 1) {
          t.at = now + (near ? 1000 : (PAUSE[t.n] ?? 300) * 1000);
          if (!near) t.n++;
          if (t.n > PAUSE.length) t.again = false;
          continue;
        }
      }
      work--;
      const ok = d.ios ? dhcpClientRequest(topo, d, nic) === '' : asks(topo, d);
      Object.assign(t, { again: false, renew: undefined, n: ok ? 0 : t.n + 1, at: now + (PAUSE[t.n] ?? 300) * 1000 });
      st = getState(topo);
      hit = true;
    }
  }
  return hit;
}
