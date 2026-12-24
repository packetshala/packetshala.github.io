// IPsec site-to-site VPN: IKE phase 1 (ISAKMP policy + pre-shared key) and phase 2
// (transform set, crypto ACL) must fit on both ends. Used by crypto maps on an interface and
// by "tunnel protection ipsec profile". No real encryption is calculated: the simulation
// shows what is protected, by which method, and why a VPN does not come up.
import type { CryptoConfig, CryptoMapEntry, Device, Iface, IsakmpPolicy, Packet, Topology } from './types';
import type { DerivedState } from './compute';
import { findIface } from './devices';
import { evalAcl } from './acl';
import { inPrefix, networkOf } from './ip';
import { probe } from './probe';
import { key } from './l2';

export const cryptoOf = (d: Device): CryptoConfig | undefined => d.ios?.crypto;
export function cryptoCfg(d: Device): CryptoConfig {
  return (d.ios!.crypto = d.ios!.crypto || { policies: [], keys: [], sets: [], maps: [], profiles: [] });
}

export interface IkeResult {
  ok: boolean;
  phase?: 1 | 2;
  reason?: string;
  peer?: Device;
  peerIf?: Iface;
  policy?: IsakmpPolicy;
  transforms?: string[];
  peerEntry?: CryptoMapEntry;
}

export const policyText = (p: IsakmpPolicy) => `${p.enc}, ${p.hash}, ${p.auth}, group ${p.group}`;

export function keyFor(d: Device, peer: string): string | undefined {
  const l = (cryptoOf(d)?.keys || []).filter((k) => (k.mask ? inPrefix(peer, networkOf(k.ip, k.mask), k.mask) : k.ip === peer));
  return (l.find((k) => !k.mask) ?? l[0])?.key;
}

function ownerOf(topo: Topology, st: DerivedState, ip: string): { d: Device; i: Iface } | undefined {
  for (const d of Object.values(topo.devices))
    for (const i of d.interfaces) if (i.ip === ip && st.up.get(key(d.id, i.name))?.proto) return { d, i };
  return undefined;
}

/** phase 1: both routers need one equal ISAKMP policy, the same pre-shared key and UDP 500 in both directions */
function phase1(topo: Topology, st: DerivedState, a: Device, aIp: string, b: Device, bIp: string): { reason?: string; policy?: IsakmpPolicy } {
  const pa = [...(cryptoOf(a)?.policies || [])].sort((x, y) => x.prio - y.prio);
  const pb = [...(cryptoOf(b)?.policies || [])].sort((x, y) => x.prio - y.prio);
  if (!pa.length) return { reason: `${a.name} has no "crypto isakmp policy"` };
  if (!pb.length) return { reason: `${b.name} has no "crypto isakmp policy"` };
  const same = (x: IsakmpPolicy, y: IsakmpPolicy) => x.enc === y.enc && x.hash === y.hash && x.auth === y.auth && x.group === y.group;
  const policy = pa.find((x) => pb.some((y) => same(x, y)));
  if (!policy) return { reason: `phase 1: no equal ISAKMP policy (${a.name}: ${policyText(pa[0])}; ${b.name}: ${policyText(pb[0])}) - encryption, hash, authentication and group must be the same` };
  if (policy.auth === 'pre-share') {
    const ka = keyFor(a, bIp);
    const kb = keyFor(b, aIp);
    if (ka === undefined) return { reason: `phase 1: ${a.name} has no "crypto isakmp key ... address ${bIp}"` };
    if (kb === undefined) return { reason: `phase 1: ${b.name} has no "crypto isakmp key ... address ${aIp}"` };
    if (ka !== kb) return { reason: 'phase 1: the pre-shared keys are not the same' };
  } else return { reason: `phase 1: "authentication ${policy.auth}" needs certificates, which PacketShala does not simulate - use "authentication pre-share"` };
  const ike = (src: string, dst: string): Packet => ({ src, dst, proto: 'udp', sport: 500, dport: 500, ttl: 255, app: 'ISAKMP' });
  const f = probe(topo, st, a, ike(aIp, bIp));
  if (!f.ok) return { reason: `phase 1: ISAKMP (UDP 500) does not reach the peer: ${f.reason}` };
  const r = probe(topo, st, b, ike(bIp, aIp));
  if (!r.ok) return { reason: `phase 1: the ISAKMP answer (UDP 500) does not come back: ${r.reason}` };
  return { policy };
}

const setKey = (t: string[]) => [...t].map((x) => x.replace(/^esp-(sha|md5)-hmac$/, 'esp-$1-hmac')).sort().join(' ');
function phase2(a: Device, aSets: string[] | undefined, b: Device, bSets: string[] | undefined): { reason?: string; transforms?: string[] } {
  const get = (d: Device, names: string[] | undefined) => (names || []).map((n) => cryptoOf(d)?.sets.find((s) => s.name === n)).filter((x) => !!x);
  const [sa, sb] = [get(a, aSets), get(b, bSets)];
  if (!sa.length) return { reason: `phase 2: ${a.name} has no transform set (${aSets?.length ? `"${aSets.join(' ')}" does not exist` : '"set transform-set" is missing'})` };
  if (!sb.length) return { reason: `phase 2: ${b.name} has no transform set (${bSets?.length ? `"${bSets.join(' ')}" does not exist` : '"set transform-set" is missing'})` };
  for (const x of sa) if (sb.some((y) => setKey(x.transforms) === setKey(y.transforms) && (x.mode ?? 'tunnel') === (y.mode ?? 'tunnel'))) return { transforms: x.transforms };
  return { reason: `phase 2: the transform sets are different (${a.name}: ${sa[0].transforms.join(' ')}${sa[0].mode ? ', mode ' + sa[0].mode : ''}; ${b.name}: ${sb[0].transforms.join(' ')}${sb[0].mode ? ', mode ' + sb[0].mode : ''})` };
}

export const mapEntries = (d: Device, name: string | undefined) => (cryptoOf(d)?.maps || []).filter((m) => m.name === name).sort((a, b) => a.seq - b.seq);

/** the crypto map entry whose ACL permits this packet (interesting traffic) */
export function cryptoMatch(d: Device, i: Iface, pkt: Packet): CryptoMapEntry | undefined {
  if (!i.cryptoMap || pkt.v6 || pkt.proto === 'esp' || (pkt.proto === 'udp' && pkt.dport === 500)) return undefined;
  return mapEntries(d, i.cryptoMap).find((m) => {
    if (!m.acl) return false;
    const r = evalAcl(d.ios!.acls, m.acl, pkt, false);
    return r.permit && !r.missing;
  });
}
const mirrored = (p: Packet): Packet => ({ ...p, src: p.dst, dst: p.src, sport: p.dport, dport: p.sport });

/** a packet that arrives in clear text although the crypto map says it must be protected */
export function mustBeEncrypted(d: Device, i: Iface, pkt: Packet): CryptoMapEntry | undefined {
  return cryptoMatch(d, i, mirrored(pkt));
}

/** can the tunnel of this crypto map entry be built? */
export function negotiate(topo: Topology, st: DerivedState, d: Device, i: Iface, m: CryptoMapEntry, pkt?: Packet): IkeResult {
  if (!m.peer) return { ok: false, reason: `crypto map ${m.name} ${m.seq} has no "set peer"` };
  if (!m.sets?.length) return { ok: false, reason: `crypto map ${m.name} ${m.seq} has no "set transform-set"` };
  const k = `${d.id}|${i.name}|${m.name}|${m.seq}`;
  let r = st.ike.get(k);
  if (!r) {
    r = build(topo, st, d, i, m);
    st.ike.set(k, r);
  }
  if (r.ok && pkt && r.peerEntry) {
    const back = evalAcl(r.peer!.ios!.acls, r.peerEntry.acl, mirrored(pkt), false);
    if (!back.permit || back.missing) return { ...r, ok: false, phase: 2, reason: `phase 2: the crypto ACLs are not mirror images - ACL ${r.peerEntry.acl} on ${r.peer!.name} does not permit ${pkt.dst} -> ${pkt.src}` };
  }
  return r;
}

function build(topo: Topology, st: DerivedState, d: Device, i: Iface, m: CryptoMapEntry): IkeResult {
  const o = ownerOf(topo, st, m.peer!);
  if (!o || o.d.id === d.id || !o.d.ios) return { ok: false, phase: 1, reason: `phase 1: the peer ${m.peer} does not answer (no router has this address on an interface that is up)` };
  const mine = i.ip!;
  const pe = mapEntries(o.d, o.i.cryptoMap);
  if (!pe.length) return { ok: false, phase: 1, reason: `phase 1: ${o.d.name} has no crypto map on ${o.i.name}`, peer: o.d };
  const peerEntry = pe.find((x) => x.peer === mine);
  if (!peerEntry) return { ok: false, phase: 1, reason: `phase 1: the crypto map on ${o.d.name} has no "set peer ${mine}"`, peer: o.d };
  const p1 = phase1(topo, st, d, mine, o.d, m.peer!);
  if (p1.reason) return { ok: false, phase: 1, reason: p1.reason, peer: o.d };
  const p2 = phase2(d, m.sets, o.d, peerEntry.sets);
  if (p2.reason) return { ok: false, phase: 2, reason: p2.reason, peer: o.d, policy: p1.policy };
  if ((m.pfs ?? '') !== (peerEntry.pfs ?? '')) return { ok: false, phase: 2, reason: `phase 2: "set pfs" is not the same on both ends (${m.pfs ?? 'none'} / ${peerEntry.pfs ?? 'none'})`, peer: o.d, policy: p1.policy };
  return { ok: true, peer: o.d, peerIf: o.i, policy: p1.policy, transforms: p2.transforms, peerEntry };
}

/** IPsec protection of a tunnel interface */
export function negotiateTunnel(topo: Topology, st: DerivedState, a: { d: Device; i: Iface; ip: string }, b: { d: Device; i: Iface; ip: string }): IkeResult {
  if (!a.i.tunProtect && !b.i.tunProtect) return { ok: true };
  if (!a.i.tunProtect || !b.i.tunProtect) return { ok: false, reason: `only ${a.i.tunProtect ? a.d.name : b.d.name} has "tunnel protection ipsec profile"; both ends need it`, peer: b.d };
  const p1 = phase1(topo, st, a.d, a.ip, b.d, b.ip);
  if (p1.reason) return { ok: false, phase: 1, reason: p1.reason, peer: b.d };
  const prof = (d: Device, n: string) => cryptoOf(d)?.profiles.find((p) => p.name === n);
  const [pa, pb] = [prof(a.d, a.i.tunProtect), prof(b.d, b.i.tunProtect)];
  if (!pa || !pb) return { ok: false, phase: 2, reason: `the IPsec profile "${!pa ? a.i.tunProtect : b.i.tunProtect}" does not exist on ${!pa ? a.d.name : b.d.name}`, peer: b.d };
  const p2 = phase2(a.d, pa.sets, b.d, pb.sets);
  if (p2.reason) return { ok: false, phase: 2, reason: p2.reason, peer: b.d, policy: p1.policy };
  return { ok: true, peer: b.d, peerIf: b.i, policy: p1.policy, transforms: p2.transforms };
}

/** count protected packets for "show crypto ipsec sa" */
export function countSa(d: Device, e: { peer: string; local: string; iface: string; map: string; id: string; srcNet: string; dstNet: string }, dir: 'sent' | 'recv', n: number) {
  const list = (d.runtime.sa = d.runtime.sa || []);
  let s = list.find((x) => x.peer === e.peer && x.iface === e.iface && x.id === e.id && x.srcNet === e.srcNet && x.dstNet === e.dstNet);
  if (!s) {
    s = { ...e, sent: 0, recv: 0 };
    list.push(s);
  }
  s[dir] += n;
}

export const cryptoIfaces = (d: Device) => d.interfaces.filter((i) => i.cryptoMap || i.tunProtect);
export const ifaceByName = (d: Device, n: string) => findIface(d, n);
