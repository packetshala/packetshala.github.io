// WAN technologies: Frame Relay (PVCs in the provider cloud, LMI, inverse ARP, sub-interfaces),
// PPPoE sessions (Dialer interface or a PC <-> Virtual-Template), dial-up over the phone network,
// and which ports of a WAN cloud belong together.
import type { CloudCfg, Device, Iface, Topology } from './types';
import type { DerivedState } from './compute';
import { findIface, hostOf, isHostType, mkIface, passes } from './devices';
import { inPrefix, intToIp, ipToInt, isIp, networkOf } from './ip';
import { backPath, key, l2Flood, linksAt, otherEnd, type L2Hop } from './l2';
import { pppSecret } from './ppp';

export interface WanPeer {
  device: string;
  iface: string;
  ip?: string; // address of the other end
  path: L2Hop[];
}
export interface Pvc {
  dlci: number;
  owner: string; // interface or sub-interface that uses it
  status: 'ACTIVE' | 'INACTIVE' | 'DELETED';
  why?: string;
  peer?: WanPeer;
  far?: number; // DLCI at the other end
}
export interface FrMap {
  ip: string;
  dlci: number;
  how: 'dynamic' | 'static' | 'point-to-point';
  broadcast: boolean;
}
export interface WanInfo {
  kind: 'fr' | 'ppp';
  peers: WanPeer[]; // neighbours that get broadcasts and multicasts
  all?: WanPeer[]; // every neighbour that has an address mapping (unicast)
  pvcs?: Pvc[];
  maps?: FrMap[];
  p2p?: boolean;
  why?: string; // ppp: why there is no connection
  user?: string;
  pppoe?: boolean;
  phys?: string;
}

// ---------------------------------------------------------------------------
// the provider cloud
// ---------------------------------------------------------------------------
export const cloudOf = (d: Device): CloudCfg => (d.cloud ??= { pvcs: [], phones: {}, lines: [] });
const CLOUD_PORTS = [
  ['Serial', 4, 'serial', 1544],
  ['Modem', 2, 'modem', 8000],
  ['Coaxial', 2, 'coax', 100000],
] as const;
/** clouds of old project files have only Ethernet ports */
export function cloudPorts(topo: Topology, d: Device): void {
  for (const [n, count, kind, bw] of CLOUD_PORTS) for (let k = 0; k < count; k++) if (!d.interfaces.some((i) => i.name === `${n}${k}`)) d.interfaces.push(mkIface(topo, `${n}${k}`, kind, bw));
}
/** ports that get a frame which has come in on a port of a cloud or modem */
export function passOn(d: Device, port: string): string[] {
  if (d.type === 'splitter' && port !== 'Coaxial0') return ['Coaxial0'];
  if (d.type === 'dslmodem' || d.type === 'cablemodem' || passes(d.type)) return d.interfaces.filter((i) => i.name !== port).map((i) => i.name);
  const lines = d.cloud?.lines ?? [];
  if (/^(Modem|Coaxial)/.test(port)) return lines.filter((l) => l.port === port).map((l) => l.eth);
  if (port.startsWith('Serial')) return [];
  const mine = lines.filter((l) => l.eth === port).map((l) => l.port);
  if (mine.length) return mine;
  return d.interfaces.filter((i) => i.name !== port && i.kind === 'eth' && !lines.some((l) => l.eth === i.name)).map((i) => i.name);
}

const isFr = (i: Iface) => i.encap === 'frame-relay';
/** Ethernet port, sub-interface or main interface that owns a DLCI */
function ownerOf(d: Device, main: Iface, dlci: number): Iface {
  return d.interfaces.find((i) => i.kind === 'subif' && i.parent === main.name && i.frDlcis?.includes(dlci)) ?? main;
}

export function computeWan(topo: Topology, st: DerivedState): void {
  frameRelay(topo, st);
  dialled(topo, st);
}

// ---------------------------------------------------------------------------
// Frame Relay
// ---------------------------------------------------------------------------
function frameRelay(topo: Topology, st: DerivedState): void {
  const up = (d: string, i: string) => !!st.up.get(key(d, i))?.line;
  const ports = Object.values(topo.devices).flatMap((d) => (d.type === 'router' ? d.interfaces.filter((i) => i.kind === 'serial' && isFr(i)).map((i) => ({ d, i })) : []));
  if (!ports.length) return;
  const table = new Map<string, Pvc[]>(); // router|serial port
  for (const { d, i } of ports) {
    const s = st.up.get(key(d.id, i.name));
    if (!s?.line) continue;
    const down = (why: string) => void Object.assign(s, { proto: false, why });
    const l = linksAt(st, d.id, i.name)[0];
    const e = l && otherEnd(l, d.id, i.name);
    const c = e && topo.devices[e.device];
    if (!c || c.type !== 'cloud') {
      down(`${d.name} ${i.name} uses Frame Relay, but there is no Frame Relay switch (a WAN cloud) at the other end`);
      continue;
    }
    const cfg = c.cloud;
    const lmi = cfg?.lmi?.[e.iface] ?? 'cisco';
    if (i.frLmi && i.frLmi !== lmi) {
      down(`the LMI type is not the same: ${d.name} uses ${i.frLmi}, the provider ${lmi}`);
      continue;
    }
    const list: Pvc[] = [];
    for (const p of cfg?.pvcs ?? [])
      for (const [me, far] of [[p.a, p.b], [p.b, p.a]] as const) {
        if (me.port !== e.iface || list.some((x) => x.dlci === me.dlci)) continue;
        const v: Pvc = { dlci: me.dlci, owner: ownerOf(d, i, me.dlci).name, status: 'INACTIVE', far: far.dlci };
        const fl = linksAt(st, c.id, far.port)[0];
        const fe = fl && otherEnd(fl, c.id, far.port);
        const pd = fe && topo.devices[fe.device];
        const pi = pd && findIface(pd, fe!.iface);
        if (!pd || !pi) v.why = `nothing is connected to ${c.name} ${far.port}`;
        else if (!isFr(pi) || !up(pd.id, pi.name)) v.why = `${pd.name} ${pi.name} is down or does not use Frame Relay`;
        else if (pi.frLmi && pi.frLmi !== (cfg?.lmi?.[far.port] ?? 'cisco')) v.why = `the line of ${pd.name} is down (LMI type)`;
        else {
          v.status = 'ACTIVE';
          v.peer = { device: pd.id, iface: ownerOf(pd, pi, far.dlci).name, path: [{ device: d.id, outPort: i.name, linkId: l.id }, { device: c.id, inPort: e.iface, outPort: far.port, linkId: fl.id }, { device: pd.id, inPort: pi.name }] };
        }
        list.push(v);
      }
    // DLCIs that the router wants, but the provider does not know
    for (const x of d.interfaces.filter((y) => y === i || y.parent === i.name)) for (const n of [...(x.frDlcis ?? []), ...(x.frMaps ?? []).map((m) => m.dlci)]) if (!list.some((v) => v.dlci === n)) list.push({ dlci: n, owner: x.name, status: 'DELETED', why: `the provider has no PVC with the DLCI ${n} on this line` });
    table.set(key(d.id, i.name), list);
  }
  // the layer-3 interfaces
  const faces: { d: Device; x: Iface; w: WanInfo }[] = [];
  for (const { d, i } of ports) {
    const list = table.get(key(d.id, i.name));
    for (const x of d.interfaces.filter((y) => y === i || (y.kind === 'subif' && y.parent === i.name))) {
      const pvcs = (list ?? []).filter((v) => v.owner === x.name);
      const w: WanInfo = { kind: 'fr', peers: [], all: [], pvcs, maps: [], p2p: x.frType === 'point-to-point' };
      st.wan.set(key(d.id, x.name), w);
      faces.push({ d, x, w });
      if (x === i) continue;
      const line = !x.shutdown && !!list;
      const ok = line && pvcs.some((v) => v.status === 'ACTIVE');
      st.up.set(key(d.id, x.name), { admin: !x.shutdown, line: ok, proto: ok, why: ok || x.shutdown ? undefined : !list ? `${i.name} is down` : (pvcs[0]?.why ?? 'it has no DLCI ("frame-relay interface-dlci ...")') });
    }
  }
  const alive = (dev: string, ifn: string) => !!st.up.get(key(dev, ifn))?.proto;
  for (const { d, x, w } of faces) {
    if (!alive(d.id, x.name)) continue;
    for (const v of w.pvcs!) {
      const pi = v.peer && findIface(topo.devices[v.peer.device], v.peer.iface);
      if (v.peer) v.peer.ip = pi?.ip;
      if (w.p2p) {
        if (pi?.ip) w.maps!.push({ ip: pi.ip, dlci: v.dlci, how: 'point-to-point', broadcast: true });
        continue;
      }
      const fixed = (x.frMaps ?? []).filter((m) => m.dlci === v.dlci);
      for (const m of fixed) w.maps!.push({ ip: m.ip, dlci: v.dlci, how: 'static', broadcast: !!m.broadcast });
      // inverse ARP learns the address of the other end, unless there is a static map for this DLCI
      if (!fixed.length && x.ip && pi?.ip && v.status === 'ACTIVE' && !x.frNoInverse && !pi.frNoInverse && alive(v.peer!.device, pi.name)) w.maps!.push({ ip: pi.ip, dlci: v.dlci, how: 'dynamic', broadcast: true });
    }
  }
  const says = (dev: string, ifn: string, dlci: number, all: boolean) => {
    const w = st.wan.get(key(dev, ifn));
    return !!w && (w.p2p || !!w.maps?.some((m) => m.dlci === dlci && (all || m.broadcast)));
  };
  for (const { d, x, w } of faces)
    for (const v of w.pvcs!) {
      const p = v.peer;
      if (!p || !alive(d.id, x.name) || !alive(p.device, p.iface)) continue;
      if (says(d.id, x.name, v.dlci, false) && says(p.device, p.iface, v.far!, false)) w.peers.push(p);
      if (says(d.id, x.name, v.dlci, true) && says(p.device, p.iface, v.far!, true)) w.all!.push(p);
    }
}

/** where does a packet for this next hop go? undefined: the interface is no WAN interface */
export function wanNext(topo: Topology, st: DerivedState, d: Device, egress: Iface, nextHop: string): { dev: Device; iface: string; path: L2Hop[]; note?: string } | { error: string } | undefined {
  const w = st.wan.get(key(d.id, egress.name));
  if (!w) return undefined;
  if (w.kind === 'ppp') {
    const p = w.peers.find((x) => x.ip === nextHop) ?? (w.p2p ? w.peers[0] : undefined);
    if (!p) return w.p2p || egress.kind === 'dialer' ? { error: `${d.name} ${egress.name}: no connection${w.why ? `: ${w.why}` : ''}` } : undefined;
    return { dev: topo.devices[p.device], iface: p.iface, path: p.path };
  }
  const m = w.p2p ? { dlci: w.pvcs![0]?.dlci } : w.maps!.find((x) => x.ip === nextHop);
  if (!m) return { error: `${d.name} ${egress.name}: no Frame Relay map for ${nextHop}, so the router does not know the DLCI ("show frame-relay map"${egress.frNoInverse ? ', inverse ARP is off' : ''}; "frame-relay map ip ${nextHop} DLCI broadcast")` };
  const v = w.pvcs!.find((x) => x.dlci === m.dlci);
  if (!v?.peer || v.status !== 'ACTIVE') return { error: `${d.name} ${egress.name}: the PVC with the DLCI ${m.dlci} is ${v?.status ?? 'DELETED'}${v?.why ? `: ${v.why}` : ''}` };
  return { dev: topo.devices[v.peer.device], iface: v.peer.iface, path: v.peer.path, note: `DLCI ${v.dlci}` };
}

// ---------------------------------------------------------------------------
// PPP over Ethernet, and dial-up
// ---------------------------------------------------------------------------
interface Client {
  d: Device;
  phys: Iface;
  l3: Iface; // Dialer1, the PPP connection of a PC, the Internet port of a home router
  user: string;
  pw: string;
  number?: string; // dial-up
}
function clientsOf(topo: Topology): Client[] {
  const out: Client[] = [];
  for (const d of Object.values(topo.devices)) {
    if (d.type === 'router')
      for (const l3 of d.interfaces) {
        if (l3.kind !== 'dialer' || l3.dialerPool === undefined || l3.encap !== 'ppp') continue;
        const phys = d.interfaces.find((i) => i.kind === 'eth' && i.pppoeClient === l3.dialerPool);
        if (phys) out.push({ d, phys, l3, user: l3.papSent?.user ?? l3.chapHost ?? hostOf(d), pw: l3.papSent?.password ?? l3.chapPass ?? '' });
      }
    if (d.host?.pppoe?.on) {
      const phys = d.interfaces.find((i) => i.kind === 'eth');
      const l3 = d.interfaces.find((i) => i.kind === 'dialer' && i.name !== 'VPN0');
      if (phys && l3) out.push({ d, phys, l3, user: d.host.pppoe.user, pw: d.host.pppoe.pw });
    }
    if (d.host?.dial?.on) {
      const l3 = d.interfaces.find((i) => i.kind === 'modem');
      if (l3) out.push({ d, phys: l3, l3, user: d.host.dial.user, pw: d.host.dial.pw, number: d.host.dial.number });
    }
    if (d.wrouter?.wanMode === 'pppoe') {
      const l3 = findIface(d, 'Internet')!;
      out.push({ d, phys: l3, l3, user: d.wrouter.pppUser ?? '', pw: d.wrouter.pppPw ?? '' });
    }
  }
  return out;
}

/** the interface of the server that ends the connection */
interface Server {
  d: Device;
  l3: Iface;
  path: L2Hop[];
}
function findServer(topo: Topology, st: DerivedState, c: Client): Server | string {
  if (c.number !== undefined) return callNumber(topo, st, c);
  if (!st.up.get(key(c.d.id, c.phys.name))?.line) return `${c.phys.name} has no link`;
  let near = '';
  for (const e of l2Flood(topo, st, c.d.id, c.phys.name, { srcMac: c.phys.mac, kind: 'bcast' }).endpoints) {
    const d = topo.devices[e.device];
    const i = findIface(d, e.iface)!;
    if (d.type === 'internet' && d.isp?.pppoe) return { d, l3: i, path: e.path };
    if (d.type !== 'router' || !i.pppoeServer) continue;
    const g = d.ios?.bba?.[i.pppoeServer];
    const vt = g?.vt === undefined ? undefined : findIface(d, `Virtual-Template${g.vt}`);
    if (!g && i.pppoeServer === 'global') continue; // "pppoe enable" of a client
    if (!vt) near = g ? `the group ${i.pppoeServer} on ${d.name} has no virtual template ("bba-group pppoe ${i.pppoeServer}", "virtual-template 1", "interface Virtual-Template1")` : `${d.name} has no "bba-group pppoe ${i.pppoeServer}"`;
    else if (!vt.ip) near = `Virtual-Template${g!.vt} on ${d.name} has no IP address ("ip address" or "ip unnumbered")`;
    else return { d, l3: vt, path: e.path };
  }
  return near || 'no PPPoE server answers (PADI without PADO): "pppoe enable group NAME" on the router of the provider';
}
function callNumber(topo: Topology, st: DerivedState, c: Client): Server | string {
  const l = linksAt(st, c.d.id, c.phys.name)[0];
  const e = l && otherEnd(l, c.d.id, c.phys.name);
  const cloud = e && topo.devices[e.device];
  if (!cloud || cloud.type !== 'cloud' || !st.up.get(key(c.d.id, c.phys.name))?.line) return 'no dial tone: connect the modem with a phone cable to a WAN cloud';
  const port = Object.entries(cloud.cloud?.phones ?? {}).find(([p, n]) => p !== e.iface && n === c.number)?.[0];
  if (!port) return `the number ${c.number} is not in service (WAN cloud, phone numbers)`;
  const l2 = linksAt(st, cloud.id, port)[0];
  const f = l2 && otherEnd(l2, cloud.id, port);
  const d = f && topo.devices[f.device];
  const i = d && findIface(d, f.iface);
  if (!d || !i || i.shutdown || d.type !== 'router' || !st.up.get(key(d.id, i.name))?.line) return `nobody answers at ${c.number}`;
  if (!i.ip) return `${d.name} ${i.name} answers, but it has no IP address`;
  return { d, l3: i, path: [{ device: c.d.id, outPort: c.phys.name, linkId: l.id }, { device: cloud.id, inPort: e.iface, outPort: port, linkId: l2.id }, { device: d.id, inPort: i.name }] };
}

function login(topo: Topology, s: Server, c: Client): string | undefined {
  if (s.d.type === 'internet') {
    const u = s.d.isp!.pppoe!;
    return u.user === c.user && u.pw === c.pw ? undefined : 'the provider refuses the user name or the password';
  }
  const m = s.l3.pppAuth?.[0];
  if (!m) return undefined;
  if (m === 'pap' && c.d.type === 'router' && !c.l3.papSent) return `${s.d.name} wants PAP: "ppp pap sent-username NAME password PASSWORD" is missing on ${c.l3.name}`;
  if (m === 'chap' && c.d.type === 'router' && c.l3.chapPass === undefined) {
    const u = c.d.ios?.users.find((x) => x.name === hostOf(s.d));
    if (!u) return `${s.d.name} wants CHAP: "ppp chap password ..." is missing on ${c.l3.name}`;
    c = { ...c, pw: u.password ?? '' };
  }
  const want = pppSecret(topo, s.d, s.l3, c.user);
  if (want === null) return undefined;
  return want && (want.pw ?? '') === c.pw ? undefined : `${s.d.name} refuses the login: no user "${c.user}" with this password`;
}

function dialled(topo: Topology, st: DerivedState): void {
  // "ip unnumbered": the address of another interface
  for (const d of Object.values(topo.devices))
    for (const i of d.interfaces) {
      if (i.kind !== 'dialer') continue;
      if (i.unnumbered) {
        const o = findIface(d, i.unnumbered);
        Object.assign(i, { ip: o?.ip, mask: o?.ip ? '255.255.255.255' : undefined });
      }
      const vpn = i.name === 'VPN0' && !!d.runtime.vpn?.ok;
      st.up.set(key(d.id, i.name), { admin: !i.shutdown, line: vpn, proto: vpn });
    }
  const used = new Map<string, Set<string>>();
  for (const c of clientsOf(topo)) {
    const k = key(c.d.id, c.l3.name);
    const auto = c.l3.kind !== 'dialer' || c.l3.negotiated || c.d.type !== 'router';
    const w: WanInfo = { kind: 'ppp', peers: [], p2p: true, user: c.user, phys: c.phys.name, pppoe: c.number === undefined };
    st.wan.set(k, w);
    const s = c.l3.shutdown || c.phys.shutdown ? 'administratively down' : findServer(topo, st, c);
    const no = (why: string) => {
      w.why = why;
      if (auto) c.l3.ip = c.l3.mask = undefined;
      const u = st.up.get(k);
      st.up.set(k, { admin: !c.l3.shutdown, line: c.l3 === c.phys ? !!u?.line : false, proto: false, why });
    };
    if (typeof s === 'string') {
      no(s);
      continue;
    }
    const bad = login(topo, s, c);
    if (bad) {
      no(bad);
      continue;
    }
    if (auto) {
      const ip = addressFor(topo, s, used);
      if (!ip) {
        no(`${s.d.name} has no address for the client ("peer default ip address pool NAME" and "ip local pool NAME FIRST LAST")`);
        continue;
      }
      Object.assign(c.l3, { ip, mask: '255.255.255.255' });
    }
    if (!c.l3.ip) {
      no(`${c.l3.name} has no address ("ip address negotiated")`);
      continue;
    }
    w.peers.push({ device: s.d.id, iface: s.l3.name, ip: s.l3.ip, path: s.path });
    st.up.set(k, { admin: true, line: true, proto: true });
    const sk = key(s.d.id, s.l3.name);
    const sw = st.wan.get(sk) ?? { kind: 'ppp' as const, peers: [], pppoe: c.number === undefined };
    sw.peers.push({ device: c.d.id, iface: c.l3.name, ip: c.l3.ip, path: backPath(st, s.path) });
    st.wan.set(sk, sw);
    if (s.l3.kind === 'dialer') st.up.set(sk, { admin: true, line: true, proto: true });
    if (isHostType(c.d.type) && c.d.host) c.d.host.pppGw = s.l3.ip;
  }
}

function addressFor(topo: Topology, s: Server, used: Map<string, Set<string>>): string | undefined {
  const mine = used.get(s.d.id) ?? new Set<string>();
  used.set(s.d.id, mine);
  const take = (from: number, to: number) => {
    for (let n = from; n <= to; n++) {
      const ip = intToIp(n);
      if (mine.has(ip) || s.d.interfaces.some((i) => i.ip === ip)) continue;
      mine.add(ip);
      return ip;
    }
    return undefined;
  };
  if (s.d.type === 'internet') {
    const net = ipToInt(networkOf(s.l3.ip!, s.l3.mask!));
    return take(net + 1, net + Math.max(1, (~ipToInt(s.l3.mask!) >>> 0) - 1));
  }
  const p = s.l3.peerPool;
  if (!p) return undefined;
  if (isIp(p)) return take(ipToInt(p), ipToInt(p));
  const pool = s.d.ios?.ipPools?.find((x) => x.name === p);
  return pool ? take(ipToInt(pool.start), ipToInt(pool.end)) : undefined;
}

/** networks that both ends of a mapping use, for texts */
export const sameNet = (a: Iface, ip: string) => !!a.ip && !!a.mask && inPrefix(ip, networkOf(a.ip, a.mask), a.mask);

/** a TV has a picture when its coaxial cable leads to a WAN cloud (also through a splitter) */
export function tvSignal(topo: Topology, st: DerivedState, d: Device): { ok: boolean; why?: string } {
  let at = d;
  let port = 'Coaxial0';
  for (let n = 0; n < 8; n++) {
    if (!st.up.get(key(at.id, port))?.line) return { ok: false, why: `${at.name} ${port}: no coaxial cable, or the other end is off.` };
    const l = linksAt(st, at.id, port)[0];
    const e = l && otherEnd(l, at.id, port);
    if (!e) break;
    at = topo.devices[e.device];
    if (at.type === 'cloud') return { ok: true };
    if (at.type !== 'splitter') return { ok: false, why: `The cable ends at ${at.name}, which has no TV signal. It must reach a coaxial port of the WAN cloud.` };
    if (e.iface === 'Coaxial0') return { ok: false, why: `${at.name}: the cable of the provider goes into Coaxial0 (In), TV and modem into Coaxial1 and Coaxial2.` };
    port = 'Coaxial0';
  }
  return { ok: false, why: 'The cable goes in a circle.' };
}
