// Messages that devices print because the network has changed: links, line protocol,
// neighbours of the routing protocols, HSRP, spanning tree, duplicate addresses.
// The calculated state before and after a change is compared; every device prints its part.
import type { Device, Iface, Topology } from './types';
import { getState, type DerivedState } from './compute';
import { findIface, isIosDevice, isSwitchType, shortIfName } from './devices';
import { farEnds, key, l3Peers } from './l2';
import { logMessage } from './console';

const last = new WeakMap<Topology, DerivedState>();

/** remember how the network looks now, if nobody has done it yet */
export function watch(topo: Topology) {
  if (!last.has(topo)) last.set(topo, getState(topo));
}
/** the next comparison starts from the state at that moment (a script has changed the network) */
export function forget(topo: Topology) {
  last.delete(topo);
}

/** compare with the last state and print what has changed; true = there was something new */
export function announce(topo: Topology): boolean {
  const before = last.get(topo);
  const now = getState(topo);
  if (before === now) return false;
  last.set(topo, now);
  if (!before) return false;
  for (const d of Object.values(topo.devices)) {
    if (!d.ios || !isIosDevice(d) || now.off.has(d.id)) continue;
    const say = (m: string) => logMessage(topo, d, m);
    links(topo, d, before, now, say);
    neighbours(topo, d, before, now, say);
    if (isSwitchType(d.type)) switching(topo, d, before, now, say);
  }
  duplicates(topo, before, now);
  return true;
}

type Say = (m: string) => void;
const NONE = { admin: true, line: false, proto: false, err: undefined };

function links(topo: Topology, d: Device, before: DerivedState, now: DerivedState, say: Say) {
  for (const i of d.interfaces) {
    const k = key(d.id, i.name);
    const a = now.up.get(k) ?? NONE;
    const b = before.up.get(k) ?? (i.shutdown ? { ...NONE, admin: false } : NONE);
    const word = i.kind === 'vlan' || i.kind === 'subif' || i.kind === 'loopback' || i.kind === 'portchannel' ? '5-CHANGED' : '3-UPDOWN';
    const proto = (up: boolean) => say(`%LINEPROTO-5-UPDOWN: Line protocol on Interface ${i.name}, changed state to ${up ? 'up' : 'down'}`);
    if (a.err && !b.err) {
      const s = shortIfName(i.name);
      if (!i.errDisabled) {
        say(`%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port ${s} with BPDU Guard enabled. Disabling port.`);
        say(`%PM-4-ERR_DISABLE: bpduguard error detected on ${s}, putting ${s} in err-disable state`);
      }
      if (b.proto) proto(false);
      if (b.line) say(`%LINK-3-UPDOWN: Interface ${i.name}, changed state to down`);
      continue;
    }
    if (!a.admin) {
      if (!b.admin) continue;
      say(`%LINK-5-CHANGED: Interface ${i.name}, changed state to administratively down`);
      if (b.proto) proto(false);
      continue;
    }
    if (i.kind === 'tunnel') {
      if (a.proto !== b.proto) proto(a.proto);
      continue;
    }
    if (a.line && !b.line) say(`%LINK-${word}: Interface ${i.name}, changed state to up`);
    if (a.proto !== b.proto) proto(a.proto);
    if (!a.line && (b.line || !b.admin)) say(`%LINK-${b.line ? '3-UPDOWN' : '5-CHANGED'}: Interface ${i.name}, changed state to down`);
  }
  void topo;
}

const down = (d: Device, now: DerivedState, ifn: string) => {
  const i = findIface(d, ifn);
  return !i || !now.up.get(key(d.id, i.name))?.proto;
};

function neighbours(topo: Topology, d: Device, before: DerivedState, now: DerivedState, say: Say) {
  // OSPF
  const o1 = before.ospf.get(d.id)?.nbrs ?? [];
  const o2 = now.ospf.get(d.id)?.nbrs ?? [];
  const p = d.ios!.ospf[0];
  if ((o1.length || o2.length) && !p?.noLog) {
    const pid = p?.pid ?? before.ospf.get(d.id)?.pid ?? 1;
    const full = (s: string) => s.startsWith('FULL');
    for (const n of o1) {
      if (!full(n.state)) continue;
      const m = o2.find((x) => x.iface === n.iface && x.rid === n.rid);
      if (m && full(m.state)) continue;
      const why = !d.ios!.ospf.length ? undefined : down(d, now, n.iface) ? 'Interface down or detached' : m ? undefined : 'Dead timer expired';
      say(`%OSPF-5-ADJCHG: Process ${pid}, Nbr ${n.rid} on ${n.iface} from FULL to ${m ? '2WAY' : 'DOWN'}, Neighbor Down: ${why ?? 'Adjacency forced to reset'}`);
    }
    for (const n of o2) if (full(n.state) && !o1.some((x) => x.iface === n.iface && x.rid === n.rid && full(x.state))) say(`%OSPF-5-ADJCHG: Process ${pid}, Nbr ${n.rid} on ${n.iface} from LOADING to FULL, Loading Done`);
  }
  // EIGRP
  const e1 = before.eigrp?.get(d.id);
  const e2 = now.eigrp?.get(d.id);
  const same = (a: { iface: string; ip: string }, b: { iface: string; ip: string }) => a.iface === b.iface && a.ip === b.ip;
  for (const n of e1?.nbrs ?? []) if (!e2?.nbrs.some((x) => same(x, n))) say(`%DUAL-5-NBRCHANGE: EIGRP-IPv4 ${e1!.asn}: Neighbor ${n.ip} (${n.iface}) is down: ${down(d, now, n.iface) ? 'interface down' : e2 ? 'holding time expired' : 'manually cleared'}`);
  for (const n of e2?.nbrs ?? []) if (!e1?.nbrs.some((x) => same(x, n))) say(`%DUAL-5-NBRCHANGE: EIGRP-IPv4 ${e2!.asn}: Neighbor ${n.ip} (${n.iface}) is up: new adjacency`);
  // BGP
  const g1 = before.bgp?.get(d.id)?.nbrs ?? [];
  const g2 = now.bgp?.get(d.id)?.nbrs ?? [];
  const est = (l: { ip: string; state: string }[], ip: string) => l.some((x) => x.ip === ip && x.state === 'Established');
  for (const n of g1) if (n.state === 'Established' && !est(g2, n.ip)) say(`%BGP-5-ADJCHANGE: neighbor ${n.ip} Down ${g2.some((x) => x.ip === n.ip) ? 'Peer closed the session' : 'Neighbor deleted'}`);
  for (const n of g2) if (n.state === 'Established' && !est(g1, n.ip)) say(`%BGP-5-ADJCHANGE: neighbor ${n.ip} Up`);
  // HSRP, VRRP
  for (const i of d.interfaces) {
    if (!i.standby?.length && !i.vrrp?.length) continue;
    const h1 = before.hsrp.get(key(d.id, i.name)) ?? [];
    for (const h of now.hsrp.get(key(d.id, i.name)) ?? []) {
      const o = h1.find((x) => x.group === h.group && x.proto === h.proto);
      if (o?.state === h.state) continue;
      if (h.proto === 'vrrp') {
        const w = (s: string) => (s === 'Active' ? 'Master' : 'Backup');
        if (!o || w(o.state) !== w(h.state)) say(`%VRRP-6-STATECHANGE: ${shortIfName(i.name)} Grp ${h.group} state ${o ? w(o.state) : 'Init'} -> ${w(h.state)}`);
      } else say(`%HSRP-5-STATECHANGE: ${i.name} Grp ${h.group} state ${o?.state ?? (h.state === 'Active' ? 'Standby' : 'Speak')} -> ${h.state}`);
    }
    for (const o of h1) if (o.proto === 'hsrp' && down(d, now, i.name) && i.standby?.some((g) => g.group === o.group)) say(`%HSRP-5-STATECHANGE: ${i.name} Grp ${o.group} state ${o.state} -> Init`);
  }
  void topo;
}

/** CDP and spanning tree see different native (or access) VLANs at both ends of a cable */
export function nativeMismatch(topo: Topology, st: DerivedState, d: Device, port: string): { mine: number; theirs: number; peer: Device; peerPort: string } | undefined {
  const vlan = (x: string, p: string) => {
    const o = st.oper.get(key(x, p));
    return o && (o.mode === 'access' ? o.access : o.native);
  };
  const phys = st.channels.get(key(d.id, port))?.bundled[0] ?? port;
  const e = farEnds(topo, st, d.id, phys).find((x) => x.direct && isSwitchType(x.dev.type));
  if (!e) return undefined;
  const peerPort = st.bundle.get(key(e.dev.id, e.iface.name)) ?? e.iface.name;
  const [mine, theirs] = [vlan(d.id, port), vlan(e.dev.id, peerPort)];
  return mine !== undefined && theirs !== undefined && mine !== theirs ? { mine, theirs, peer: e.dev, peerPort } : undefined;
}
export function mismatchText(topo: Topology, st: DerivedState, d: Device, port: string): string | undefined {
  const m = nativeMismatch(topo, st, d, port);
  const i: Iface | undefined = findIface(d, port);
  if (!m || !d.ios?.cdpRun || !m.peer.ios?.cdpRun || i?.cdp === false || findIface(m.peer, m.peerPort)?.cdp === false) return undefined;
  return `%CDP-4-NATIVE_VLAN_MISMATCH: Native VLAN mismatch discovered on ${port} (${m.mine}), with ${m.peer.name} ${m.peerPort} (${m.theirs}).`;
}

function switching(topo: Topology, d: Device, before: DerivedState, now: DerivedState, say: Say) {
  const vl = (v: string) => `VLAN${v.padStart(4, '0')}`;
  const seen = new Set<string>();
  for (const k of now.inconsistent) {
    const [dev, port] = k.split('|');
    if (dev !== d.id || before.inconsistent.has(k) || seen.has(port)) continue;
    seen.add(port);
    const m = nativeMismatch(topo, now, d, port);
    if (!m) continue;
    const cdp = mismatchText(topo, now, d, port);
    if (cdp) say(cdp);
    say(`%SPANTREE-2-RECV_PVID_ERR: Received BPDU with inconsistent peer vlan id ${m.theirs} on ${port} ${vl(String(m.mine))}.`);
    say(`%SPANTREE-2-BLOCK_PVID_LOCAL: Blocking ${port} on ${vl(String(m.mine))}. Inconsistent local vlan.`);
  }
  for (const k of before.inconsistent) {
    const [dev, port, v] = k.split('|');
    if (dev === d.id && !now.inconsistent.has(k) && now.up.get(key(d.id, port))?.line && !seen.has(port)) {
      seen.add(port);
      say(`%SPANTREE-2-UNBLOCK_CONSIST_PORT: Unblocking ${port} on ${vl(v)}. Port consistency restored.`);
    }
  }
  const guard = (st: DerivedState) => {
    const out = new Map<string, string>();
    for (const [v, m] of st.stp) for (const p of m.bridges.get(d.id)?.ports ?? []) if (p.why === 'ROOT_Inc' || p.why === 'LOOP_Inc') out.set(`${p.port}|${v}`, p.why);
    return out;
  };
  const [g1, g2] = [guard(before), guard(now)];
  for (const [k, w] of g2) if (!g1.has(k)) say(`%SPANTREE-2-${w === 'ROOT_Inc' ? 'ROOTGUARD' : 'LOOPGUARD'}_BLOCK: ${w === 'ROOT_Inc' ? 'Root' : 'Loop'} guard blocking port ${k.split('|')[0]} on ${vl(k.split('|')[1])}.`);
  for (const [k, w] of g1) if (!g2.has(k)) say(`%SPANTREE-2-${w === 'ROOT_Inc' ? 'ROOTGUARD' : 'LOOPGUARD'}_UNBLOCK: ${w === 'ROOT_Inc' ? 'Root' : 'Loop'} guard unblocking port ${k.split('|')[0]} on ${vl(k.split('|')[1])}.`);
  // EtherChannel members
  for (const i of d.interfaces) {
    if (!i.channelGroup) continue;
    const k = key(d.id, i.name);
    const [a, b] = [before.bundle.get(k), now.bundle.get(k)];
    if (b && !a) say(`%EC-5-BUNDLE: Interface ${shortIfName(i.name)} joined port-channel ${shortIfName(b)}`);
    else if (a && !b) say(`%EC-5-UNBUNDLE: Interface ${shortIfName(i.name)} left the port-channel ${shortIfName(a)}`);
  }
}

/** two devices with the same address in one network: both complain */
function duplicates(topo: Topology, before: DerivedState, now: DerivedState) {
  if (!now.warnings.some((w) => w.startsWith('Duplicate IP') && !before.warnings.includes(w))) return;
  for (const w of now.warnings) {
    const m = /^Duplicate IP address (\S+)/.exec(w);
    if (!m || before.warnings.includes(w)) continue;
    const own = Object.values(topo.devices).flatMap((d) => d.interfaces.filter((i) => i.ip === m[1] && now.up.get(key(d.id, i.name))?.proto).map((i) => ({ d, i })));
    for (const x of own) {
      if (!x.d.ios) continue;
      const peers = l3Peers(topo, now, x.d.id, x.i);
      const o = own.find((y) => y !== x && peers.some((p) => p.device === y.d.id && p.iface === y.i.name));
      if (o) logMessage(topo, x.d, `%IP-4-DUPADDR: Duplicate address ${m[1]} on ${x.i.name}, sourced by ${o.i.mac}`);
    }
  }
}
