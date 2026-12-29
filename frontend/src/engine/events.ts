// Messages that devices print because the network has changed: links, line protocol,
// neighbours of the routing protocols, HSRP, spanning tree, duplicate addresses.
// The calculated state before and after a change is compared; every device prints its part.
import { stpGroups } from './stp';
import type { Device, Iface, Topology } from './types';
import { getState, type DerivedState, type Route } from './compute';
import { getState6, type State6 } from './compute6';
import { findIface, isIosDevice, isSwitchType, shortIfName } from './devices';
import { farEnds, key, l3Peers } from './l2';
import { debugging, debugLine, logMessage } from './console';
import { netTime } from './time';
import { ipToInt, maskToPrefix } from './ip';
import { recordNeighbour } from './exchange';

const last = new WeakMap<Topology, DerivedState>();
const last6 = new WeakMap<Topology, State6>();
const has6 = (topo: Topology) => Object.values(topo.devices).some((d) => d.ios?.ospf6?.length || d.ios?.eigrp6?.length || d.interfaces.some((i) => i.ospf6 || i.eigrp6));

/** remember how the network looks now, if nobody has done it yet */
export function watch(topo: Topology) {
  if (last.has(topo)) return;
  last.set(topo, getState(topo));
  if (has6(topo)) last6.set(topo, getState6(topo));
}
/** the next comparison starts from the state at that moment (a script has changed the network) */
export function forget(topo: Topology) {
  last.delete(topo);
  last6.delete(topo);
}

/** compare with the last state and print what has changed; true = there was something new */
export function announce(topo: Topology): boolean {
  const before = last.get(topo);
  const now = getState(topo);
  if (before === now) return false;
  last.set(topo, now);
  if (!before) return false;
  noteTimes(topo, before, now, last6.get(topo), has6(topo) ? getState6(topo) : undefined);
  for (const d of Object.values(topo.devices)) {
    if (!d.ios || !isIosDevice(d) || now.off.has(d.id)) continue;
    const say = (m: string) => logMessage(topo, d, m);
    links(topo, d, before, now, say);
    neighbours(topo, d, before, now, say);
    if (d.runtime.dbg) debugState(topo, d, before, now);
    if (isSwitchType(d.type)) switching(topo, d, before, now, say);
  }
  duplicates(topo, before, now);
  neighbours6(topo);
  // a port closed by BPDU guard stays closed until "shutdown" and "no shutdown", or the recovery timer
  if (topo.live)
    for (const d of Object.values(topo.devices)) {
      if (!d.ios || !isSwitchType(d.type)) continue;
      for (const i of d.interfaces) if (!i.errDisabled && now.up.get(key(d.id, i.name))?.err) Object.assign(i, { errDisabled: true, errWhy: 'bpduguard', errAt: netTime(topo) });
    }
  return true;
}

const rk = (r: Route) => `${r.prefix}/${r.mask}`;
/** since when a route is in the table, a neighbour is up and an interface has its state ("show ip route", "show ip eigrp neighbors") */
function noteTimes(topo: Topology, before: DerivedState, now: DerivedState, before6: State6 | undefined, now6: State6 | undefined) {
  const t = netTime(topo);
  for (const d of Object.values(topo.devices)) {
    if (!d.ios) continue;
    const put = (box: 'routeAt' | 'nbrAt', a: Map<string, string>, b: Map<string, string>) => {
      const m = { ...(d.runtime[box] ?? {}) };
      for (const [k, v] of b) if (a.get(k) !== v) m[k] = t;
      for (const k of Object.keys(m)) if (!b.has(k)) delete m[k];
      if (Object.keys(m).length) d.runtime[box] = m;
      else delete d.runtime[box];
    };
    const routes = (st: DerivedState) => new Map((st.routes.get(d.id) ?? []).filter((r) => r.code !== 'C' && r.code !== 'L').map((r) => [rk(r), `${r.code}|${r.metric}|${r.nh.map((h) => h.ip ?? h.iface).join()}`] as const));
    put('routeAt', routes(before), routes(now));
    const nbrs = (st: DerivedState, s6: State6 | undefined) => {
      const m = new Map<string, string>();
      for (const n of s6?.ospf.get(d.id)?.nbrs ?? []) m.set(`ospf6|${n.iface}|${n.rid}`, n.state.split('/')[0]);
      for (const n of s6?.eigrp.get(d.id)?.nbrs ?? []) m.set(`eigrp|${n.iface}|${n.ip}`, 'up');
      for (const n of st.ospf.get(d.id)?.nbrs ?? []) m.set(`ospf|${n.iface}|${n.rid}`, n.state.split('/')[0]);
      for (const n of st.eigrp?.get(d.id)?.nbrs ?? []) m.set(`eigrp|${n.iface}|${n.ip}`, 'up');
      for (const n of st.bgp?.get(d.id)?.nbrs ?? []) m.set(`bgp|${n.ip}`, n.state);
      for (const i of d.interfaces) for (const h of st.hsrp.get(key(d.id, i.name)) ?? []) m.set(`${h.proto}|${i.name}|${h.group}${h.v6 ? '|6' : ''}`, h.state);
      return m;
    };
    put('nbrAt', nbrs(before, before6), nbrs(now, now6));
    for (const i of d.interfaces) if (!!before.up.get(key(d.id, i.name))?.proto !== !!now.up.get(key(d.id, i.name))?.proto) i.since = t;
  }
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
      if (!i.errDisabled || i.errWhy === 'bpduguard') {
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
    for (const n of o2) {
      if (!full(n.state) || o1.some((x) => x.iface === n.iface && x.rid === n.rid && full(x.state))) continue;
      recordNeighbour(topo, d, topo.devices[n.dev], 'OSPF');
      say(`%OSPF-5-ADJCHG: Process ${pid}, Nbr ${n.rid} on ${n.iface} from LOADING to FULL, Loading Done`);
    }
  }
  // EIGRP
  const e1 = before.eigrp?.get(d.id);
  const e2 = now.eigrp?.get(d.id);
  const same = (a: { iface: string; ip: string }, b: { iface: string; ip: string }) => a.iface === b.iface && a.ip === b.ip;
  for (const n of e1?.nbrs ?? []) if (!e2?.nbrs.some((x) => same(x, n))) say(`%DUAL-5-NBRCHANGE: EIGRP-IPv4 ${e1!.asn}: Neighbor ${n.ip} (${n.iface}) is down: ${down(d, now, n.iface) ? 'interface down' : e2 ? 'holding time expired' : 'manually cleared'}`);
  for (const n of e2?.nbrs ?? []) if (!e1?.nbrs.some((x) => same(x, n))) recordNeighbour(topo, d, topo.devices[n.dev], 'EIGRP');
  for (const n of e2?.nbrs ?? []) if (!e1?.nbrs.some((x) => same(x, n))) say(`%DUAL-5-NBRCHANGE: EIGRP-IPv4 ${e2!.asn}: Neighbor ${n.ip} (${n.iface}) is up: new adjacency`);
  // BGP
  const g1 = before.bgp?.get(d.id)?.nbrs ?? [];
  const g2 = now.bgp?.get(d.id)?.nbrs ?? [];
  const est = (l: { ip: string; state: string }[], ip: string) => l.some((x) => x.ip === ip && x.state === 'Established');
  for (const n of g1) if (n.state === 'Established' && !est(g2, n.ip)) say(`%BGP-5-ADJCHANGE: neighbor ${n.ip} Down ${g2.some((x) => x.ip === n.ip) ? 'Peer closed the session' : 'Neighbor deleted'}`);
  for (const n of g2) if (n.state === 'Established' && !est(g1, n.ip) && n.dev) recordNeighbour(topo, d, topo.devices[n.dev], 'BGP');
  for (const n of g2) if (n.state === 'Established' && !est(g1, n.ip)) say(`%BGP-5-ADJCHANGE: neighbor ${n.ip} Up`);
  // HSRP, VRRP
  for (const i of d.interfaces) {
    if (!i.standby?.length && !i.vrrp?.length && !i.glbp?.length) continue;
    const h1 = before.hsrp.get(key(d.id, i.name)) ?? [];
    for (const h of now.hsrp.get(key(d.id, i.name)) ?? []) {
      const o = h1.find((x) => x.group === h.group && x.proto === h.proto && x.v6 === h.v6);
      if (h.proto === 'glbp') {
        if (o?.state !== h.state) say(`%GLBP-6-STATECHANGE: ${i.name} Grp ${h.group} state ${o?.state ?? 'Speak'} -> ${h.state}`);
        for (const f of h.fwd ?? []) {
          const [a, b] = [o?.fwd?.find((x) => x.n === f.n)?.dev === d.id, f.dev === d.id];
          if (a !== b) say(`%GLBP-6-FWDSTATECHANGE: ${i.name} Grp ${h.group} Fwd ${f.n} state ${a ? 'Active' : 'Listen'} -> ${b ? 'Active' : 'Listen'}`);
        }
        continue;
      }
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

/** OSPFv3 and EIGRP neighbours of IPv6 */
function neighbours6(topo: Topology) {
  const before = last6.get(topo);
  if (!before && !has6(topo)) return;
  const now = getState6(topo);
  last6.set(topo, now);
  const full = (s: string) => s.startsWith('FULL');
  for (const d of Object.values(topo.devices)) {
    if (!d.ios) continue;
    const [e1, e2] = [before?.eigrp.get(d.id), now.eigrp.get(d.id)];
    if (!d.ios.eigrp6?.[0]?.noLog) {
      const has = (l: { iface: string; ip: string }[] | undefined, n: { iface: string; ip: string }) => l?.some((x) => x.iface === n.iface && x.ip === n.ip);
      const line = (as: number, n: { iface: string; ip: string }, what: string) => logMessage(topo, d, `%DUAL-5-NBRCHANGE: EIGRP-IPv6 ${as}: Neighbor ${n.ip} (${n.iface}) is ${what}`);
      for (const n of e1?.nbrs ?? []) if (!has(e2?.nbrs, n)) line(e1!.asn, n, `down: ${!getState(topo).up.get(key(d.id, n.iface))?.proto ? 'interface down' : e2 ? 'holding time expired' : 'manually cleared'}`);
      for (const n of e2?.nbrs ?? []) if (!has(e1?.nbrs, n)) line(e2!.asn, n, 'up: new adjacency');
    }
    const [a, b] = [before?.ospf.get(d.id), now.ospf.get(d.id)];
    if (d.ios.ospf6?.[0]?.noLog || !(a?.nbrs.length || b?.nbrs.length)) continue;
    const say = (rid: string, i: string, what: string) => logMessage(topo, d, `%OSPFv3-5-ADJCHG: Process ${b?.pid ?? a?.pid}, Nbr ${rid} on ${i} from ${what}`);
    const same = (x: { iface: string; rid: string }, y: { iface: string; rid: string }) => x.iface === y.iface && x.rid === y.rid;
    for (const n of a?.nbrs ?? []) if (full(n.state) && !b?.nbrs.some((x) => same(x, n) && full(x.state))) say(n.rid, n.iface, `FULL to DOWN, Neighbor Down: ${getState(topo).up.get(key(d.id, n.iface))?.proto ? 'Dead timer expired' : 'Interface down or detached'}`);
    for (const n of b?.nbrs ?? []) {
      if (!full(n.state) || a?.nbrs.some((x) => same(x, n) && full(x.state))) continue;
      const f = (t: string) => `OSPFv3-${b!.pid}-IPv6 ADJ   ${shortIfName(n.iface)}: ${t}`;
      for (const what of ['ipv6 ospf adj', 'ipv6 ospf events']) if (debugging(d, what)) for (const l of [`2 Way Communication to ${n.rid}, state 2WAY`, `NBR Negotiation Done. We are the ${ipToInt(b!.rid!) > ipToInt(n.rid) ? 'MASTER' : 'SLAVE'}`, `Exchange Done with ${n.rid}`, `Synchronized with ${n.rid}, state FULL`]) debugLine(topo, d, f(l));
      say(n.rid, n.iface, 'LOADING to FULL, Loading Done');
    }
  }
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

/** the CDP message a switch prints when both ends of a link use a different duplex */
export function duplexWarning(topo: Topology, d: Device, i: Iface): string | undefined {
  const st = getState(topo);
  if (st.phy.get(key(d.id, i.name))?.issue !== 'duplex') return undefined;
  const l = topo.links.find((x) => (x.a.device === d.id && x.a.iface === i.name) || (x.b.device === d.id && x.b.iface === i.name));
  const e = l && (l.a.device === d.id ? l.b : l.a);
  const pd = e && topo.devices[e.device];
  const pi = pd && findIface(pd, e.iface);
  if (!pd?.ios || !pi || !d.ios?.cdpRun || !pd.ios.cdpRun || i.cdp === false || pi.cdp === false) return undefined;
  const half = (x: string) => (x === 'half' ? 'half duplex' : 'not half duplex');
  return `%CDP-4-DUPLEX_MISMATCH: duplex mismatch discovered on ${i.name} (${half(st.phy.get(key(d.id, i.name))!.duplex)}), with ${pd.name} ${pi.name} (${half(st.phy.get(key(pd.id, pi.name))!.duplex)}).`;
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
    for (const g of stpGroups(st, d)) for (const p of g.info.bridges.get(d.id)!.ports) if (p.why === 'ROOT_Inc' || p.why === 'LOOP_Inc') out.set(`${p.port}|${g.name}`, p.why);
    return out;
  };
  const [g1, g2] = [guard(before), guard(now)];
  for (const [k, w] of g2) if (!g1.has(k)) say(`%SPANTREE-2-${w === 'ROOT_Inc' ? 'ROOTGUARD' : 'LOOPGUARD'}_BLOCK: ${w === 'ROOT_Inc' ? 'Root' : 'Loop'} guard blocking port ${k.split('|')[0]} on ${k.split('|')[1]}.`);
  for (const [k, w] of g1) if (!g2.has(k)) say(`%SPANTREE-2-${w === 'ROOT_Inc' ? 'ROOTGUARD' : 'LOOPGUARD'}_UNBLOCK: ${w === 'ROOT_Inc' ? 'Root' : 'Loop'} guard unblocking port ${k.split('|')[0]} on ${k.split('|')[1]}.`);
  // PVST simulation of an MST switch
  const sim = (st: DerivedState) => st.warnings.filter((w) => w.startsWith(`%SPANTREE-2-PVSTSIM_FAIL: ${d.name}: `)).map((w) => w.replace(`${d.name}: `, ''));
  const old = sim(before);
  for (const w of sim(now)) if (!old.includes(w)) say(w);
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

// ---------------------------------------------------------------------------
// debug output of the control plane: what a change of the network makes the protocols do
// ---------------------------------------------------------------------------
const SRC: Record<string, string> = { S: 'static', O: 'ospf', D: 'eigrp', R: 'rip', B: 'bgp', C: 'connected', L: 'connected' };
function debugState(topo: Topology, d: Device, before: DerivedState, now: DerivedState) {
  const say = (what: string, l: string[]) => debugging(d, what) && l.forEach((x) => debugLine(topo, d, x));
  const pre = (r: Route) => `${r.prefix}/${maskToPrefix(r.mask)}`;
  const via = (r: Route) => r.nh[0]?.ip ?? '0.0.0.0';
  if (debugging(d, 'ip routing')) {
    const [a, b] = [before.routes.get(d.id) ?? [], now.routes.get(d.id) ?? []];
    const same = (x: Route, y: Route) => rk(x) === rk(y) && x.code === y.code && x.metric === y.metric && x.nh.map((h) => h.ip ?? h.iface).join() === y.nh.map((h) => h.ip ?? h.iface).join();
    const src = (r: Route) => SRC[r.code[0]] ?? 'unknown';
    for (const r of a) if (!r.hidden && r.code !== 'L' && !b.some((x) => same(x, r))) say('ip routing', [`RT: del ${pre(r)} via ${via(r)}, ${src(r)} metric [${r.ad}/${r.metric}]`, ...(b.some((x) => rk(x) === rk(r)) ? [] : [`RT: delete subnet route to ${pre(r)}`])]);
    for (const r of b) if (!r.hidden && r.code !== 'L' && !a.some((x) => same(x, r))) say('ip routing', [`RT: updating ${src(r)} ${pre(r)} (0x0):`, `    via ${r.nh.map((h) => [h.ip, h.iface].filter(Boolean).join(' ')).join(', ')}`, `RT: add ${pre(r)} via ${via(r)}, ${src(r)} metric [${r.ad}/${r.metric}]`]);
  }
  const [o1, o2] = [before.ospf.get(d.id), now.ospf.get(d.id)];
  const pid = o2?.pid ?? o1?.pid ?? 1;
  const adj = (l: string[]) => {
    say('ip ospf adj', l);
    if (!debugging(d, 'ip ospf adj')) say('ip ospf events', l);
  };
  for (const n of o2?.nbrs ?? []) {
    const old = o1?.nbrs.find((x) => x.iface === n.iface && x.rid === n.rid);
    if (old?.state === n.state) continue;
    const i = shortIfName(n.iface);
    const oi = o2!.ifaces.find((x) => x.iface === n.iface);
    if (!old) adj([`OSPF-${pid} ADJ   ${i}: 2 Way Communication to ${n.rid}, state 2WAY`]);
    if (n.state.startsWith('FULL') && !old?.state.startsWith('FULL')) {
      if (!oi?.serial) adj([`OSPF-${pid} ADJ   ${i}: DR/BDR election`, `OSPF-${pid} ADJ   ${i}: Elect BDR ${oi?.bdr ?? '0.0.0.0'}`, `OSPF-${pid} ADJ   ${i}: Elect DR ${oi?.dr ?? '0.0.0.0'}`]);
      adj([`OSPF-${pid} ADJ   ${i}: Nbr ${n.rid}: Prepare dbase exchange`, `OSPF-${pid} ADJ   ${i}: Send DBD to ${n.rid} seq 0x1A2B opt 0x52 flag 0x7 len 32`, `OSPF-${pid} ADJ   ${i}: Rcv DBD from ${n.rid} seq 0x1A2B opt 0x52 flag 0x2 len 92  mtu 1500 state EXSTART`, `OSPF-${pid} ADJ   ${i}: NBR Negotiation Done. We are the ${ipNum(o2?.rid) > ipNum(n.rid) ? 'MASTER' : 'SLAVE'}`, `OSPF-${pid} ADJ   ${i}: Exchange Done with ${n.rid}`, `OSPF-${pid} ADJ   ${i}: Synchronized with ${n.rid}, state FULL`]);
    } else if (n.stuck) adj([`OSPF-${pid} ADJ   ${i}: Nbr ${n.rid} has larger interface MTU`]);
  }
  for (const n of o1?.nbrs ?? []) if (!o2?.nbrs.some((x) => x.iface === n.iface && x.rid === n.rid)) adj([`OSPF-${pid} ADJ   ${shortIfName(n.iface)}: Neighbor change event`, `OSPF-${pid} ADJ   ${shortIfName(n.iface)}: ${n.rid} address ${n.ip} is dead, state DOWN`]);
  const [e1, e2] = [before.eigrp?.get(d.id), now.eigrp?.get(d.id)];
  const asn = e2?.asn ?? e1?.asn ?? 1;
  for (const n of e2?.nbrs ?? [])
    if (!e1?.nbrs.some((x) => x.iface === n.iface && x.ip === n.ip)) {
      const i = shortIfName(n.iface);
      say('eigrp packets', [`EIGRP: Received HELLO on ${i} nbr ${n.ip}`, `  AS ${asn}, Flags 0x0, Seq 0/0 interfaceQ 0/0`, `EIGRP: Enqueueing UPDATE on ${i} nbr ${n.ip} iidbQ un/rely 0/1 peerQ un/rely 0/0`, `EIGRP: Sending UPDATE on ${i} nbr ${n.ip}`, `  AS ${asn}, Flags 0x1, Seq 1/0 interfaceQ 0/0 iidbQ un/rely 0/0 peerQ un/rely 0/1`, `EIGRP: Received ACK on ${i} nbr ${n.ip}`]);
    }
  if (debugging(d, 'eigrp fsm')) {
    for (const t of e2?.topo ?? []) {
      const old = e1?.topo.find((x) => x.prefix === t.prefix && x.mask === t.mask);
      const s = (x: typeof t | undefined) => x?.paths.filter((p) => p.successor).map((p) => p.via ?? 'connected').join();
      if (s(old) !== s(t)) say('eigrp fsm', [`DUAL: rcvupdate: ${t.prefix}/${maskToPrefix(t.mask)} via ${t.paths[0]?.via ?? 'Connected'} metric ${t.fd}/${t.paths[0]?.rd ?? 0}`, `DUAL: Find FS for dest ${t.prefix}/${maskToPrefix(t.mask)}. FD is ${old?.fd ?? 4294967295}, RD is ${old?.fd ?? 4294967295}`, `DUAL: RT installed ${t.prefix}/${maskToPrefix(t.mask)} via ${t.paths[0]?.via ?? 'Connected'}`]);
    }
    for (const t of e1?.topo ?? []) if (!e2?.topo.some((x) => x.prefix === t.prefix && x.mask === t.mask)) say('eigrp fsm', [`DUAL: Dest ${t.prefix}/${maskToPrefix(t.mask)} entering active state.`, `DUAL: Removing dest ${t.prefix}/${maskToPrefix(t.mask)}, nexthop ${t.paths[0]?.via ?? 'Connected'}`, `DUAL: No routes.  Flushing dest ${t.prefix}/${maskToPrefix(t.mask)}`]);
  }
  for (const i of d.interfaces) {
    const s = shortIfName(i.name);
    for (const h of now.hsrp.get(key(d.id, i.name)) ?? []) {
      if (h.proto !== 'hsrp') continue;
      const old = before.hsrp.get(key(d.id, i.name))?.find((x) => x.group === h.group && x.proto === 'hsrp');
      if (old?.state === h.state) continue;
      const l = [`HSRP: ${s} Grp ${h.group} ${old?.state ?? 'Listen'} -> ${h.state}`];
      if (h.state === 'Active') l.unshift(`HSRP: ${s} Grp ${h.group} Active router is local${old?.activeIp && old.activeIp !== i.ip ? `, was ${old.activeIp}` : ''}`);
      if (h.state === 'Standby') l.unshift(`HSRP: ${s} Grp ${h.group} Standby router is local`);
      say('standby', l);
    }
    if (i.encap === 'ppp') pppDebug(topo, d, i, before, now, say);
  }
  if (isSwitchType(d.type) && debugging(d, 'spanning-tree events'))
    for (const { id, name: w, info } of stpGroups(now, d)) {
      const a = (w.startsWith('MST') ? before.mst : before.stp).get(id)?.bridges.get(d.id);
      const b = info.bridges.get(d.id)!;
      if (a && a.rootDev !== b.rootDev && b.rootDev === d.id) say('spanning-tree events', [`STP: ${w} we are the spanning tree root`]);
      else if (a && (a.rootDev !== b.rootDev || a.rootPort !== b.rootPort) && b.rootPort) say('spanning-tree events', [`STP: ${w} new root port ${shortIfName(b.rootPort)}, cost ${b.rootCost}`]);
      for (const p of b.ports) {
        const q = a?.ports.find((x) => x.port === p.port);
        if (q?.state === p.state) continue;
        const word = { FWD: 'forwarding', BLK: 'blocking', LIS: 'listening', LRN: 'learning' }[p.state];
        say('spanning-tree events', [`STP: ${w} ${shortIfName(p.port)} -> ${word}`]);
      }
    }
}
const ipNum = (ip: string | undefined) => (ip ?? '0').split('.').reduce((n, x) => n * 256 + Number(x), 0);

function pppDebug(topo: Topology, d: Device, i: Iface, before: DerivedState, now: DerivedState, say: (what: string, l: string[]) => unknown) {
  const [a, b] = [before.up.get(key(d.id, i.name)), now.up.get(key(d.id, i.name))];
  if (!b?.line || (a?.line && a.proto === b.proto)) return;
  const e = l3Peers(topo, now, d.id, i)[0];
  const peer = e && topo.devices[e.device];
  const pi = peer && findIface(peer, e.iface);
  if (!peer || !pi) return;
  const s = shortIfName(i.name);
  say('ppp negotiation', [`${s} PPP: Using default call direction`, `${s} PPP: Treating connection as a dedicated line`, `${s} LCP: O CONFREQ [Closed] id 1 len 10`, `${s} LCP: I CONFACK [Closed] id 1 len 10`, `${s} LCP: State is Open`, `${s} PPP: Phase is ${i.pppAuth?.length ? 'AUTHENTICATING, by this end' : 'FORWARDING, Attempting Forward'}`]);
  const m = i.pppAuth?.[0];
  const [me, he] = [d.name, peer.name];
  if (m === 'chap') {
    const l = [`${s} PPP: Authorization required`, `${s} CHAP: O CHALLENGE id 1 len 23 from "${me}"`];
    if (pi.pppAuth?.[0] === 'chap') l.push(`${s} CHAP: I CHALLENGE id 1 len 23 from "${he}"`, `${s} CHAP: O RESPONSE id 1 len 23 from "${me}"`);
    l.push(`${s} CHAP: I RESPONSE id 1 len 23 from "${he}"`);
    if (b.proto) l.push(`${s} CHAP: O SUCCESS id 1 len 4`, ...(pi.pppAuth?.[0] === 'chap' ? [`${s} CHAP: I SUCCESS id 1 len 4`] : []));
    else l.push(d.ios?.users.some((u) => u.name === he) ? `${s} CHAP: O FAILURE id 1 len 25 msg is "Authentication failed"` : `${s} CHAP: Unable to authenticate for peer`);
    say('ppp authentication', l);
  } else if (m === 'pap') say('ppp authentication', [`${s} PPP: Authorization required`, `${s} PAP: I AUTH-REQ id 1 len 18 from "${pi.papSent?.user ?? he}"`, `${s} PAP: Authenticating peer ${pi.papSent?.user ?? he}`, b.proto ? `${s} PAP: O AUTH-ACK id 1 len 5` : `${s} PAP: O AUTH-NAK id 1 len 26 msg is "Authentication failed"`]);
  if (b.proto) say('ppp negotiation', [`${s} IPCP: O CONFREQ [Closed] id 1 len 10`, `${s} IPCP:    Address ${i.ip ?? '0.0.0.0'}`, `${s} IPCP: I CONFACK [REQsent] id 1 len 10`, `${s} IPCP: State is Open`, `${s} IPCP: Install route to ${pi.ip ?? '0.0.0.0'}`]);
}
