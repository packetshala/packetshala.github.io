// Layer-2 forwarding: floods / forwards an Ethernet frame through switches,
// access points, clouds and wireless routers and finds which layer-3 interfaces
// receive it. Honours link state, VLANs, 802.1Q tags, trunks, STP port states,
// port-security and Dynamic ARP Inspection.
import type { Device, Iface, Link, Topology } from './types';
import type { DerivedState } from './compute';
import { findIface, isHostType, passes, shortIfName } from './devices';
import { wildMatch } from './ip';
import { logMessage } from './console';
import { ssidOf } from './wifi';
import { dot1xBlocks } from './security';
import { apsOf, wlcOf } from './wlc';
import { passOn } from './wan';
import { netTime } from './time';
import { timerOf } from './stp';
import { portTimers, secondsLeft } from './stptime';

export interface L2Hop {
  device: string;
  inPort?: string;
  outPort?: string;
  vlan?: number;
  linkId?: string;
  tag?: number | null;
}

export interface L2Endpoint {
  device: string;
  iface: string;
  path: L2Hop[];
}

export interface FloodOpts {
  srcMac: string;
  srcIp?: string;
  kind: 'arp' | 'dhcp' | 'data' | 'ospf' | 'bcast';
  learn?: boolean;
  enforce?: boolean; // apply port-security violations / logging
}

/** one frame on one cable. wave 1 leaves the sender, wave 2 the devices that got wave 1, and so on */
export interface SentFrame {
  linkId: string;
  from: string;
  port: string;
  to: string;
  toPort: string;
  tag: number | null;
  vlan?: number;
  wave: number;
}

export interface FloodResult {
  endpoints: L2Endpoint[];
  drops: { device: string; reason: string; wave: number }[];
  sent: SentFrame[];
}

export const key = (d: string, i: string) => `${d}|${i}`;

export function linksAt(st: DerivedState, dev: string, port: string): Link[] {
  return st.byEnd.get(key(dev, port)) || [];
}

export function otherEnd(l: Link, dev: string, port: string) {
  return l.a.device === dev && l.a.iface === port ? l.b : l.a;
}

/** operational "line up" of a physical port */
export function portUp(st: DerivedState, dev: string, port: string): boolean {
  const s = st.up.get(key(dev, port));
  return !!s && s.line;
}

/** returns undefined if the port does not carry the VLAN, otherwise the 802.1Q tag (null = untagged) */
export function carry(st: DerivedState, dev: string, port: string, vlan: number): number | null | undefined {
  const o = st.oper.get(key(dev, port));
  if (!o) return undefined;
  if (o.mode === 'access') return o.access === vlan ? null : o.voice === vlan ? vlan : undefined; // the voice VLAN is tagged on an access port
  if (o.allowed && !o.allowed.has(vlan)) return undefined;
  const active = st.vlansActive.get(dev);
  if (active && !active.has(vlan)) return undefined;
  return vlan === o.native ? null : vlan;
}

/** the ports at the other end of a cable; hubs and WAN clouds only make the cable longer */
export function farEnds(topo: Topology, st: Pick<DerivedState, 'byEnd' | 'off'>, dev: string, port: string): { dev: Device; iface: Iface; link: Link; direct: boolean; wan: boolean }[] {
  const out: { dev: Device; iface: Iface; link: Link; direct: boolean; wan: boolean }[] = [];
  const seen = new Set<string>();
  const go = (l: Link, d: string, p: string, direct: boolean, wan: boolean) => {
    const e = otherEnd(l, d, p);
    const x = topo.devices[e.device];
    if (!x) return;
    if (!passes(x.type) && x.type !== 'cloud' && x.type !== 'dslmodem' && x.type !== 'cablemodem') {
      const i = findIface(x, e.iface);
      if (i) out.push({ dev: x, iface: i, link: l, direct, wan });
      return;
    }
    if (st.off.has(x.id) || seen.has(x.id)) return;
    seen.add(x.id);
    for (const port of passOn(x, e.iface)) for (const n of st.byEnd.get(key(x.id, port)) || []) go(n, x.id, port, false, wan || !passes(x.type));
  };
  for (const l of st.byEnd.get(key(dev, port)) || []) if (l.cable !== 'wireless') go(l, dev, port, true, false);
  return out;
}

/** size of the largest IP packet of an interface */
export const ifMtu = (i: Iface | undefined) => i?.ipMtu ?? i?.ifMtu ?? (i?.kind !== 'tunnel' ? 1500 : !i.tunMode || i.tunMode === 'gre' || i.tunMode === 'ipsec' ? 1476 : 1480);

const macNum = (m: string) => BigInt('0x' + m.replace(/\W/g, ''));
/** MAC address against an address with a wildcard mask */
export const macMatch = (m: string, a: string, w: string): boolean => ((macNum(m) ^ macNum(a)) & (0xffffffffffffn ^ macNum(w))) === 0n;

function isBridge(d: Device) {
  return d.type === 'switch' || d.type === 'l3switch' || d.type === 'wrouter';
}

export function l2Flood(topo: Topology, st: DerivedState, devId: string, ifName: string, opts: FloodOpts): FloodResult {
  const endpoints: L2Endpoint[] = [];
  const drops: FloodResult['drops'] = [];
  const sent: SentFrame[] = [];
  const startDev = topo.devices[devId];
  const start = startDev && findIface(startDev, ifName);
  if (!startDev || !start) return { endpoints, drops, sent };

  const visitedBridge = new Set<string>();
  const seenEndpoint = new Set<string>([key(devId, start.name)]);
  type Item = { dev: string; port: string; tag: number | null; link: Link; path: L2Hop[] };
  const queue: Item[] = [];

  const emit = (dev: string, port: string, tag: number | null, path: L2Hop[], onlyLink?: Link, excludeLink?: string) => {
    if (!portUp(st, dev, port)) return;
    const links = onlyLink ? [onlyLink] : linksAt(st, dev, port);
    for (const link of links) {
      if (excludeLink && link.id === excludeLink) continue;
      const p = path.slice();
      const last = p[p.length - 1];
      p[p.length - 1] = { ...last, outPort: port, linkId: link.id, tag };
      queue.push({ dev, port, tag, link, path: p });
      const far = otherEnd(link, dev, port);
      sent.push({ linkId: link.id, from: dev, port, to: far.device, toPort: far.iface, tag, vlan: last.vlan, wave: p.length });
    }
  };

  const endpoint = (dev: string, iface: string, path: L2Hop[]) => {
    const k = key(dev, iface);
    if (seenEndpoint.has(k)) return;
    const d = topo.devices[dev];
    const i = findIface(d, iface);
    if (!i) return;
    const s = st.up.get(k);
    if (!s || !s.proto) return;
    seenEndpoint.add(k);
    endpoints.push({ device: dev, iface, path });
  };

  const learn = (d: Device, vlan: number, port: string) => {
    if (!opts.learn || d.type === 'wrouter') return;
    const rt = d.runtime.mac;
    const e = rt.find((m) => m.mac === opts.srcMac && m.vlan === vlan);
    if (e) Object.assign(e, { port, t: netTime(topo) });
    else rt.push({ vlan, mac: opts.srcMac, port, t: netTime(topo) });
  };

  /** the port listens or learns: it will forward soon */
  const waiting = (d: Device, port: string, vlan: number): string | undefined => {
    const m = portTimers(topo)?.get(`${d.id}|${port}|${timerOf(d, vlan)}`);
    if (!m?.wait) return undefined;
    const s = secondsLeft(topo, m);
    return `${d.name} ${shortIfName(port)} does not forward yet: spanning tree is ${m.s === 'LRN' ? 'learning' : m.s === 'LIS' ? 'listening' : 'discarding'} (amber light), ${s} second${s === 1 ? '' : 's'} to go${d.ios?.stpMode !== 'pvst' || port.startsWith('Port') ? '' : '. Wait, use "Fast forward", or set "spanning-tree portfast" on ports of PCs'}`;
  };

  const bridge = (dev: string, vlan: number, inPort: string | null, inLinkId: string | null, path: L2Hop[]) => {
    const bk = `${dev}|${vlan}`;
    if (visitedBridge.has(bk)) return;
    visitedBridge.add(bk);
    const d = topo.devices[dev];
    const active = st.vlansActive.get(dev);
    if (active && !active.has(vlan)) {
      drops.push({ device: dev, reason: `VLAN ${vlan} does not exist (or is shut down) on ${d.name}`, wave: path.length - 1 });
      return;
    }
    // SVIs on this device
    for (const i of d.interfaces) {
      if (i.kind === 'vlan' && i.vlanId === vlan) endpoint(dev, i.name, path.concat([]));
    }
    // egress ports
    const guarded = inPort !== null && !!findIface(d, inPort)?.protectedPort;
    for (const port of st.l2Ports.get(dev) || []) {
      const tag = carry(st, dev, port, vlan);
      if (tag === undefined) continue;
      const pi = findIface(d, port);
      const locked = pi?.dot1x && dot1xBlocks(d, pi);
      if (locked) {
        if (portUp(st, dev, port)) drops.push({ device: dev, reason: locked, wave: path.length - 1 });
        continue;
      }
      // "switchport protected": nothing passes between two protected ports of a switch
      if (guarded && port !== inPort && findIface(d, port)?.protectedPort) {
        const l = linksAt(st, dev, port)[0];
        if (l && portUp(st, dev, port)) drops.push({ device: dev, reason: `${d.name}: ${shortIfName(inPort!)} and ${shortIfName(port)} are protected ports ("switchport protected"), so no frame passes between them`, wave: path.length - 1 });
        continue;
      }
      if (st.blocked.has(`${dev}|${port}|${vlan}`)) {
        const w = waiting(d, port, vlan);
        if (w && portUp(st, dev, st.channels.get(key(dev, port))?.bundled[0] ?? port)) drops.push({ device: dev, reason: w, wave: path.length - 1 });
        continue;
      }
      // tagged voice frames on an access port are only for phones (a PC would not understand them)
      if (tag !== null && st.oper.get(key(dev, port))?.mode === 'access') {
        const l = linksAt(st, dev, port)[0];
        const pd = l && topo.devices[otherEnd(l, dev, port).device];
        if (pd && isHostType(pd.type) && pd.type !== 'ipphone') continue;
      }
      // port-channel: send over first active member
      const ch = st.channels.get(key(dev, port));
      if (ch) {
        if (!ch.up) continue;
        const member = ch.members.find((m) => ch.bundled.includes(m) && portUp(st, dev, m));
        if (!member) continue;
        emit(dev, member, tag, path.map((h, idx) => (idx === path.length - 1 ? { ...h, vlan } : h)));
        continue;
      }
      if (port === inPort) {
        // multi-link port (wireless): forward to the other associations only
        emit(dev, port, tag, path.map((h, idx) => (idx === path.length - 1 ? { ...h, vlan } : h)), undefined, inLinkId || undefined);
        continue;
      }
      emit(dev, port, tag, path.map((h, idx) => (idx === path.length - 1 ? { ...h, vlan } : h)));
    }
  };

  const ingress = (item: Item) => {
    const end = otherEnd(item.link, item.dev, item.port);
    const d = topo.devices[end.device];
    if (!d) return;
    const port = end.iface;
    const path = item.path.concat([{ device: d.id, inPort: port }]);
    const ifc = findIface(d, port);
    if (!ifc) return;
    const drop = (reason: string) => drops.push({ device: d.id, reason, wave: item.path.length });
    if (!portUp(st, d.id, port)) {
      drop(`${d.name} ${shortIfName(port)} is down`);
      return;
    }
    const tag = item.tag;
    if ((isBridge(d) || d.type === 'router' || d.type === 'firewall') && ifc.switchport) {
      const logical = st.bundle.get(key(d.id, port)) || port;
      const o = st.oper.get(key(d.id, logical));
      if (!o) {
        if (st.span.has(key(d.id, port))) drop(`${d.name} ${shortIfName(port)} is a SPAN destination port ("monitor session"): it only sends copies and takes nothing in`);
        return;
      }
      const locked = dot1xBlocks(d, ifc);
      if (locked) return drop(locked);
      let vlan: number;
      if (o.mode === 'access') {
        if (tag !== null && tag !== o.voice) {
          drop(`${d.name} ${shortIfName(port)}: 802.1Q tagged frame (VLAN ${tag}) received on an access port - dropped (is the other side a trunk?)`);
          return;
        }
        vlan = tag ?? o.access;
      } else {
        vlan = tag === null ? o.native : tag;
        if (o.allowed && !o.allowed.has(vlan)) {
          drop(`${d.name} ${shortIfName(port)}: VLAN ${vlan} not allowed on trunk`);
          return;
        }
      }
      if (st.inconsistent.has(`${d.id}|${logical}|${vlan}`)) {
        drop(`${d.name} ${shortIfName(port)}: port blocked by STP (PVID / native VLAN inconsistent) for VLAN ${vlan}`);
        return;
      }
      if (st.blocked.has(`${d.id}|${logical}|${vlan}`)) {
        const w = waiting(d, logical, vlan);
        if (w && portTimers(topo)?.get(`${d.id}|${logical}|${timerOf(d, vlan)}`)?.s === 'LRN') learn(d, vlan, logical);
        drop(w ?? `${d.name} ${shortIfName(port)} is in STP blocking state for VLAN ${vlan}`);
        return;
      }
      // port security
      if (!portSecurityOk(topo, d, ifc, opts)) {
        drop(`${d.name} ${shortIfName(port)}: port-security violation (MAC ${opts.srcMac})`);
        return;
      }
      if (d.ios?.macStatics?.some((m) => !m.port && m.mac === opts.srcMac && m.vlan === vlan)) {
        drop(`${d.name}: the MAC address ${opts.srcMac} is blocked ("mac address-table static ... drop")`);
        return;
      }
      // Dynamic ARP inspection: ARP access list first, then the DHCP snooping and static bindings
      if (opts.kind === 'arp' && d.ios && d.ios.arpInspectionVlans.includes(vlan) && !ifc.arpInspTrust && opts.srcIp) {
        const acl = d.ios.arpAcls?.[d.ios.arpFilter?.[vlan] ?? ''];
        const hit = acl?.find((e) => wildMatch(opts.srcIp!, e.ip, e.wild) && macMatch(opts.srcMac, e.mac, e.macWild));
        const bound = d.runtime.snoopBindings.some((b) => b.mac === opts.srcMac && b.ip === opts.srcIp && b.vlan === vlan) || !!d.ios.srcBindings?.some((b) => b.mac === opts.srcMac && b.ip === opts.srcIp && b.vlan === vlan);
        const ok = hit ? hit.action === 'permit' : bound;
        if (opts.enforce) {
          const n = ((d.runtime.dai = d.runtime.dai ?? {})[vlan] ??= { fwd: 0, drop: 0, dhcpDrop: 0, aclDrop: 0, dhcpOk: 0, aclOk: 0 });
          n[ok ? 'fwd' : 'drop']++;
          n[ok ? (hit ? 'aclOk' : 'dhcpOk') : hit ? 'aclDrop' : 'dhcpDrop']++;
        }
        if (!ok) {
          if (opts.enforce) logMessage(topo, d, `%SW_DAI-4-DHCP_SNOOPING_DENY: 1 Invalid ARPs (Req) on ${shortIfName(port)}, vlan ${vlan}.([${opts.srcMac}/${opts.srcIp}])`);
          drop(`${d.name}: Dynamic ARP Inspection dropped ARP from ${opts.srcIp} on untrusted port ${shortIfName(port)} (no DHCP snooping binding)`);
          return;
        }
      }
      learn(d, vlan, logical);
      path[path.length - 1].vlan = vlan;
      bridge(d.id, vlan, logical, item.link.id, path);
      return;
    }
    switch (d.type) {
      case 'ipphone': {
        // a small switch: untagged frames go between the switch and the PC, the voice VLAN ends in the phone
        const voice = st.voice.get(d.id) ?? null;
        if (tag === voice) endpoint(d.id, 'Voice', path);
        if (tag === null) emit(d.id, port === 'PC' ? 'Switch' : 'PC', null, path);
        return;
      }
      case 'bridge':
      case 'hub':
      case 'repeater':
      case 'sniffer':
      case 'splitter':
      case 'dslmodem':
      case 'cablemodem':
      case 'cloud': {
        const seen = `${d.id}|${d.type === 'cloud' ? passOn(d, port).join() : ''}|${tag}`;
        if (visitedBridge.has(seen)) return; // a loop of hubs: the first copy is enough here
        visitedBridge.add(seen);
        if (d.type === 'bridge') learn(d, 1, port); // it knows on which side a device is
        for (const n of passOn(d, port)) emit(d.id, n, tag, path);
        return;
      }
      case 'ap': {
        const native = d.apNativeVlan ?? 1;
        if (port === 'Radio0') {
          const client = otherEnd(item.link, end.device, port);
          const cd = topo.devices[client.device];
          const ssid = ssidOf(topo, d, cd);
          if (ssid?.tunnel) {
            const w = wlcOf(topo, d)!;
            path[path.length - 1].vlan = ssid.vlan;
            capwap(d.id, w.id, ssid.vlan, path, item.link.id);
            return;
          }
          const vlan = ssid ? ssid.vlan : native;
          path[path.length - 1].vlan = vlan;
          if (vlan === native && findIface(d, 'GigabitEthernet0')?.ip) endpoint(d.id, 'GigabitEthernet0', path);
          emit(d.id, 'GigabitEthernet0', vlan === native ? null : vlan, path);
          apToClients(d, vlan, path, item.link.id);
        } else {
          const vlan = tag === null ? native : tag;
          path[path.length - 1].vlan = vlan;
          if (vlan === native && ifc.ip) endpoint(d.id, port, path);
          apToClients(d, vlan, path, null);
        }
        return;
      }
      case 'wlc':
        wlcBridge(d, tag ?? 0, path, 'lan');
        return;
      case 'wrouter':
        if (port === 'Internet' && tag === null) endpoint(d.id, port, path);
        return;
      case 'switch':
      case 'l3switch':
        // routed port on an L3 switch
        if (tag === null && ifc.ip) endpoint(d.id, port, path);
        else if (tag === null) endpoint(d.id, port, path);
        return;
      case 'router':
      case 'firewall': {
        if (tag === null) {
          const nativeSub = d.interfaces.find((i) => i.parent === port && i.encapNative);
          endpoint(d.id, nativeSub ? nativeSub.name : port, path);
        } else {
          const sub = d.interfaces.find((i) => i.parent === port && i.encapVlan === tag && !i.encapNative);
          if (sub) endpoint(d.id, sub.name, path);
          else drop(`${d.name}: received frame tagged VLAN ${tag} on ${shortIfName(port)} but no sub-interface uses "encapsulation dot1Q ${tag}"`);
        }
        return;
      }
      default:
        if (isHostType(d.type) || d.type === 'internet') {
          if (tag === null) endpoint(d.id, port, path);
          else drop(`${d.name}: received an 802.1Q tagged frame (VLAN ${tag}); end hosts cannot read VLAN tags`);
        }
    }
  };

  /** the controller: frames of the clients leave the tunnel here, in the VLAN of the WLAN (0 = untagged) */
  const wlcBridge = (w: Device, vlan: number, path: L2Hop[], from: 'lan' | 'air' | 'self', fromLink?: string) => {
    const bk = `${w.id}|w${vlan}`;
    if (visitedBridge.has(bk)) return;
    visitedBridge.add(bk);
    path[path.length - 1].vlan = vlan;
    if (from !== 'self') for (const i of w.interfaces) if (i.kind === 'vlan' && (i.vlanId ?? 0) === vlan) endpoint(w.id, i.name, path.slice());
    if (from !== 'lan') {
      const p = w.interfaces.find((i) => i.kind === 'eth' && portUp(st, w.id, i.name));
      if (p) emit(w.id, p.name, vlan || null, path);
    }
    for (const ap of apsOf(topo, w)) if (wlcOf(topo, ap) && linksAt(st, ap.id, 'Radio0').some((l) => l.id !== fromLink && inTunnel(ap, l, vlan))) capwap(w.id, ap.id, vlan, path, fromLink);
  };
  const inTunnel = (ap: Device, l: Link, vlan: number) => {
    const s = ssidOf(topo, ap, topo.devices[otherEnd(l, ap.id, 'Radio0').device]);
    return !!s?.tunnel && s.vlan === vlan;
  };
  /** a frame in the CAPWAP tunnel between an access point and its controller */
  const capwap = (a: string, b: string, vlan: number, path: L2Hop[], fromLink?: string) => {
    const x = topo.devices[a].wlc ? b : a;
    const id = `cap-${x}`;
    const p = path.slice();
    p[p.length - 1] = { ...p[p.length - 1], outPort: 'CAPWAP', linkId: id, tag: null };
    sent.push({ linkId: id, from: a, port: 'CAPWAP', to: b, toPort: 'CAPWAP', tag: null, vlan, wave: p.length });
    p.push({ device: b, inPort: 'CAPWAP', vlan });
    const to = topo.devices[b];
    if (to.wlc) wlcBridge(to, vlan, p, 'air', fromLink);
    else apToClients(to, vlan, p, fromLink ?? null, true);
  };

  const apToClients = (ap: Device, vlan: number, path: L2Hop[], excludeLink: string | null, tunnel = false) => {
    for (const link of linksAt(st, ap.id, 'Radio0')) {
      if (link.id === excludeLink) continue;
      const c = otherEnd(link, ap.id, 'Radio0');
      const cd = topo.devices[c.device];
      const ssid = ssidOf(topo, ap, cd);
      if (!!ssid?.tunnel !== tunnel) continue;
      if ((ssid?.vlan ?? ap.apNativeVlan ?? 1) !== vlan) continue;
      emit(ap.id, 'Radio0', null, path, link);
    }
  };

  // --- start ---
  const startPath: L2Hop[] = [{ device: devId, outPort: start.name }];
  if (startDev.type === 'ipphone' && start.kind === 'vlan') {
    const voice = st.voice.get(devId) ?? null;
    emit(devId, 'Switch', voice, startPath);
    if (voice === null) emit(devId, 'PC', null, startPath);
  } else if (startDev.type === 'wlc' && start.kind === 'vlan') {
    wlcBridge(startDev, start.vlanId ?? 0, startPath, 'self');
  } else if (start.kind === 'vlan') {
    bridge(devId, start.vlanId!, null, null, [{ device: devId, vlan: start.vlanId }]);
  } else if (start.kind === 'subif') {
    const parent = start.parent!;
    emit(devId, parent, start.encapNative ? null : start.encapVlan ?? null, startPath);
  } else if (start.kind === 'loopback') {
    // loopbacks have no layer-2 neighbours
  } else {
    emit(devId, start.name, null, startPath);
  }

  let guard = 0;
  while (queue.length && guard++ < 5000) ingress(queue.shift()!);
  return { endpoints, drops, sent };
}

/** the same way in the other direction (the answer to a broadcast is sent straight back) */
export function backPath(st: DerivedState, path: L2Hop[]): L2Hop[] {
  const out: L2Hop[] = [];
  for (let i = path.length - 1; i >= 0; i--) {
    const h = path[i];
    const before = path[i - 1]; // the cable between this device and the one before it
    let tag = before?.tag;
    if (before && h.inPort && h.vlan !== undefined) {
      const t = carry(st, h.device, st.bundle.get(key(h.device, h.inPort)) || h.inPort, h.vlan);
      if (t !== undefined) tag = t;
    }
    out.push({ device: h.device, inPort: h.outPort, outPort: h.inPort, vlan: h.vlan, linkId: before?.linkId, tag });
  }
  return out;
}

function portSecurityOk(topo: Topology, d: Device, ifc: Iface, opts: FloodOpts): boolean {
  const ps = ifc.portSecurity;
  if (!ps || !ps.enabled) return true;
  const mac = opts.srcMac;
  if (ps.macs.includes(mac) || ps.learned.includes(mac)) {
    if (opts.enforce && ps.aging?.type === 'inactivity') (ps.at = ps.at ?? {})[mac] = netTime(topo);
    return true;
  }
  if (ps.macs.length + ps.learned.length < ps.max) {
    if (opts.enforce) {
      if (ps.sticky) ps.macs.push(mac);
      else ps.learned.push(mac);
      (ps.at = ps.at ?? {})[mac] = netTime(topo);
    }
    return true;
  }
  if (opts.enforce) {
    ps.violations++;
    if (ps.violation === 'shutdown') {
      Object.assign(ifc, { errDisabled: true, errWhy: 'psecure-violation', errAt: netTime(topo) });
      topo.rev++;
      logMessage(topo, d, `%PORT_SECURITY-2-PSECURE_VIOLATION: Security violation occurred, caused by MAC address ${mac} on port ${ifc.name}.`);
      logMessage(topo, d, `%PM-4-ERR_DISABLE: psecure-violation error detected on ${shortIfName(ifc.name)}, putting ${shortIfName(ifc.name)} in err-disable state`);
    } else if (ps.violation === 'restrict') {
      logMessage(topo, d, `%PORT_SECURITY-2-PSECURE_VIOLATION: Security violation occurred, caused by MAC address ${mac} on port ${ifc.name}.`);
    }
  }
  return false;
}

/**
 * The layer-3 interfaces on the other side of an interface (routing protocol neighbours):
 * the far end of a serial line or tunnel, or everybody in the same broadcast domain.
 */
export function l3Peers(topo: Topology, st: DerivedState, dev: string, i: Iface): { device: string; iface: string }[] {
  const k = key(dev, i.name);
  if (i.kind === 'tunnel') {
    const p = st.tunnels.get(k)?.peer;
    return p ? [p] : [];
  }
  const w = st.wan.get(k);
  if (w) return w.peers;
  const old = st.segs.get(k);
  if (old) return old;
  let r: { device: string; iface: string }[];
  if (i.kind === 'serial') {
    const l = linksAt(st, dev, i.name)[0];
    const e = l && otherEnd(l, dev, i.name);
    r = e && topo.devices[e.device] ? [{ device: e.device, iface: e.iface }] : [];
  } else r = l2Flood(topo, st, dev, i.name, { srcMac: i.mac, kind: 'ospf' }).endpoints.map((e) => ({ device: e.device, iface: e.iface }));
  st.segs.set(k, r);
  return r;
}

/** learn a MAC along a unicast path (reply direction) */
export function learnAlongPath(topo: Topology, st: DerivedState, path: L2Hop[], mac: string) {
  for (const h of path) {
    const d = topo.devices[h.device];
    if (!d || !(d.type === 'switch' || d.type === 'l3switch') || !h.outPort || h.vlan === undefined) continue;
    const logical = st.bundle.get(key(d.id, h.outPort)) || h.outPort;
    const e = d.runtime.mac.find((m) => m.mac === mac && m.vlan === h.vlan);
    if (e) Object.assign(e, { port: logical, t: netTime(topo) });
    else d.runtime.mac.push({ vlan: h.vlan, mac, port: logical, t: netTime(topo) });
  }
}
