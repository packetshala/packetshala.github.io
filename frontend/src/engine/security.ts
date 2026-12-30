// Firewall functions of a router and login at a switch port: zone-based policy firewall, CBAC
// ("ip inspect"), IPS with a few signatures, access lists on layer-2 ports, 802.1X.
import type { Device, Iface, InspectClass, Packet, Topology } from './types';
import type { DerivedState } from './compute';
import { evalAcl, entryText } from './acl';
import { askServer, serversOf } from './aaa';
import { findIface, shortIfName } from './devices';
import { linksAt, otherEnd, type L2Hop } from './l2';
import { logMessage } from './console';
import { NBAR } from './qos';
import { netTime } from './time';

/** the packet that has opened the connection, seen from its answer */
export const opener = (p: Packet): Packet => (p.reply ? { ...p, src: p.dst, dst: p.src, sport: p.dport, dport: p.sport, icmpType: p.proto === 'icmp' ? 'echo' : p.icmpType, reply: undefined } : p);
/** "match protocol": the protocol of a new connection */
export function speaks(name: string, p: Packet): boolean {
  if (name === 'ip') return true;
  if (name === 'tcp' || name === 'udp' || name === 'icmp') return p.proto === name;
  const n = NBAR[name === 'https' ? 'secure-http' : name];
  const l = p.proto === 'tcp' ? n?.tcp : p.proto === 'udp' ? n?.udp : undefined;
  return !!l?.includes(p.dport ?? -1);
}

// ---------------------------------------------------------------------------
// zone-based policy firewall
// ---------------------------------------------------------------------------
export interface Verdict {
  permit: boolean;
  text: string;
  state?: 'inspect' | 'pass' | 'reply';
}
function inClass(d: Device, name: string, p: Packet, depth = 0): boolean {
  if (name === 'class-default') return true;
  const c = d.ios!.icmaps?.find((x) => x.name === name);
  if (!c || depth > 3 || !c.match.length) return false;
  const hit = (m: InspectClass['match'][number]) => (m.by === 'protocol' ? speaks(m.v, p) : m.by === 'class' ? inClass(d, m.v, p, depth + 1) : d.ios!.acls[m.v] !== undefined && evalAcl(d.ios!.acls, m.v, p, false).permit);
  return c.any ? c.match.some(hit) : c.match.every(hit);
}
/** what the policy between two zones does with a new connection */
function pairSays(d: Device, from: string, to: string, p: Packet): { action: 'inspect' | 'pass' | 'drop'; pair?: string; cls?: string; log?: boolean } {
  const z = d.ios!.zonePairs?.find((x) => x.src === from && x.dst === to);
  if (!z) return { action: 'drop' };
  const pm = d.ios!.ipmaps?.find((x) => x.name === z.policy);
  if (!pm) return { action: 'drop', pair: z.name, cls: 'no service-policy' };
  const c = pm.classes.find((x) => inClass(d, x.cls, p));
  return c ? { action: c.action ?? 'drop', pair: z.name, cls: c.cls, log: c.log } : { action: 'drop', pair: z.name, cls: 'class-default' };
}
/** undefined: no interface of the way is in a zone. The router itself is the zone "self" */
export function zoneCheck(topo: Topology, d: Device, inIf: Iface | undefined, outIf: Iface | undefined, pkt: Packet, count: boolean): Verdict | undefined {
  if (!d.ios?.zones?.length) return undefined;
  const from = inIf ? inIf.zsec : 'self';
  const to = outIf ? outIf.zsec : 'self';
  if (from === 'self' || to === 'self') {
    // the router itself may talk to everybody, unless there is a zone pair with "self"
    if (!from || !to || !d.ios.zonePairs?.some((z) => (z.src === from && z.dst === to) || (z.src === to && z.dst === from))) return undefined;
  } else {
    if (!from && !to) return undefined;
    if (!from || !to) return { permit: false, text: `${shortIfName((from ? outIf : inIf)!.name)} is in no zone, but ${shortIfName((from ? inIf : outIf)!.name)} is in the zone ${from ?? to}: such traffic is always dropped ("zone-member security ...")` };
    if (from === to) return { permit: true, text: `both interfaces are in the zone ${from}` };
  }
  if (pkt.reply) {
    const o = pairSays(d, to!, from!, pkt.proto === 'icmp' && pkt.about ? { ...opener(pkt), proto: pkt.about.proto } : opener(pkt));
    if (o.action === 'inspect') return { permit: true, state: 'reply', text: `answer of an inspected connection (zone pair ${o.pair}, class ${o.cls})` };
  }
  const r = pairSays(d, from!, to!, pkt);
  if (count && r.pair) {
    const k = `${r.pair}|${r.cls}`;
    const c = ((d.runtime.zpf ??= {})[k] ??= { hits: 0 });
    c.hits++;
  }
  if (r.action === 'drop') {
    if (r.log && count) logMessage(topo, d, `%FW-6-DROP_PKT: Dropping ${pkt.proto} session ${pkt.src}:${pkt.sport ?? 0} ${pkt.dst}:${pkt.dport ?? 0} on zone-pair ${r.pair} class ${r.cls} due to  DROP action found in policy-map with ip ident 0`);
    return { permit: false, text: r.pair ? `zone pair ${r.pair} (${from} -> ${to}): ${r.cls === 'no service-policy' ? 'it has no "service-policy type inspect"' : `the class ${r.cls} drops it`}` : `there is no zone pair from ${from} to ${to}, so nothing may pass` };
  }
  return { permit: true, state: r.action, text: `zone pair ${r.pair} (${from} -> ${to}), class ${r.cls}: ${r.action === 'inspect' ? 'inspect, the router remembers the connection and lets the answers back' : 'pass, without remembering the connection'}` };
}

// ---------------------------------------------------------------------------
// CBAC: "ip inspect name FW tcp", "ip inspect FW out"
// ---------------------------------------------------------------------------
export function inspected(d: Device, inIf: Iface | undefined, outIf: Iface | undefined, pkt: Packet): string | undefined {
  if (!pkt.reply || !d.ios?.inspects) return undefined;
  const o = pkt.proto === 'icmp' && pkt.about ? { ...opener(pkt), proto: pkt.about.proto, dport: undefined } : opener(pkt);
  const rule = (n: string | undefined) => (n && d.ios!.inspects![n]?.some((x) => speaks(x, o)) ? n : undefined);
  // the connection went out where the answer comes in, or came in at another interface
  return rule(inIf?.inspectOut) ?? (outIf ? rule(outIf.inspectIn) : d.interfaces.filter((i) => i !== inIf).map((i) => rule(i.inspectIn)).find(Boolean));
}

// ---------------------------------------------------------------------------
// IPS
// ---------------------------------------------------------------------------
export const SIGNATURES: { id: string; name: string; sev: number; category: 'basic' | 'advanced'; hit: (p: Packet) => boolean }[] = [
  { id: '2000 0', name: 'ICMP Echo Reply', sev: 25, category: 'basic', hit: (p) => p.proto === 'icmp' && p.icmpType === 'echo-reply' },
  { id: '2001 0', name: 'ICMP Host Unreachable', sev: 25, category: 'basic', hit: (p) => p.proto === 'icmp' && p.icmpType === 'unreachable' },
  { id: '2004 0', name: 'ICMP Echo Request', sev: 25, category: 'basic', hit: (p) => p.proto === 'icmp' && (p.icmpType ?? 'echo') === 'echo' && !p.reply },
  { id: '2150 0', name: 'Fragmented ICMP Traffic', sev: 25, category: 'basic', hit: (p) => p.proto === 'icmp' && (p.size ?? 0) > 1500 },
  { id: '2151 0', name: 'Large ICMP Traffic', sev: 25, category: 'basic', hit: (p) => p.proto === 'icmp' && (p.size ?? 0) > 1024 },
];
/** is this signature loaded? The categories decide, then the signature itself */
export function sigActive(d: Device, id: string): boolean {
  const i = d.ios!.ips;
  if (!i) return false;
  const s = SIGNATURES.find((x) => x.id === id)!;
  const own = i.sigs?.[id];
  if (own?.enabled === false) return false;
  if (own?.retired !== undefined) return !own.retired;
  const c = i.categories ?? {};
  return !(c[`ios_ips ${s.category}`] ?? c['ios_ips advanced'] ?? c.all ?? false) && own?.enabled === true;
}
export function ipsCheck(topo: Topology, d: Device, i: Iface, dir: 'in' | 'out', pkt: Packet, count: boolean): string | undefined {
  const name = dir === 'in' ? i.ipsIn : i.ipsOut;
  const o = d.ios?.ips;
  if (!name || !o?.names || !(name in o.names)) return undefined;
  const acl = o.names[name];
  if (acl && !evalAcl(d.ios!.acls, acl, pkt, false).permit) return undefined;
  for (const s of SIGNATURES) {
    if (!s.hit(pkt) || !sigActive(d, s.id)) continue;
    const act = o.sigs?.[s.id]?.actions ?? ['produce-alert'];
    if (count) {
      const c = ((d.runtime.ipsHits ??= {})[s.id] ??= 0);
      d.runtime.ipsHits[s.id] = c + 1;
      const [n, sub] = s.id.split(' ');
      if (act.includes('produce-alert')) logMessage(topo, d, `%IPS-4-SIGNATURE: Sig:${n} Subsig:${sub} Sev:${s.sev} ${s.name} [${pkt.src}:${pkt.sport ?? 0} -> ${pkt.dst}:${pkt.dport ?? 0}] VRF:NONE RiskRating:${s.sev}`);
    }
    if (act.some((a) => a.startsWith('deny-'))) return `the IPS signature ${s.id.replace(' ', ':')} (${s.name}) says deny-packet-inline`;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// access lists on switch ports
// ---------------------------------------------------------------------------
export function portAcl(topo: Topology, path: L2Hop[], pkt: Packet, count: boolean): { at: Device; reason: string } | undefined {
  for (const h of path.slice(1)) {
    const d = topo.devices[h.device];
    const i = h.inPort && d?.ios ? findIface(d, h.inPort) : undefined;
    if (!i?.switchport || !i.aclIn) continue;
    const r = evalAcl(d.ios!.acls, i.aclIn, pkt, count);
    if (!r.permit) return { at: d, reason: `${d.name}: the port ACL ${i.aclIn} on ${shortIfName(i.name)} denies the packet (${r.entry ? `"${entryText(d.ios!.acls[i.aclIn], r.entry)}"` : 'implicit "deny any" at the end'})` };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// 802.1X
// ---------------------------------------------------------------------------
export const dot1xOn = (d: Device, i: Iface): boolean => !!i.dot1x?.control && i.dot1x.control !== 'force-authorized' && (i.dot1x.control === 'force-unauthorized' || !!d.ios?.dot1x);
/** may frames pass this port? undefined = yes */
export function dot1xBlocks(d: Device, i: Iface): string | undefined {
  if (!dot1xOn(d, i)) return undefined;
  const r = d.runtime.dot1x?.[i.name];
  if (i.dot1x!.control === 'auto' && r?.ok) return undefined;
  return `${d.name} ${shortIfName(i.name)}: 802.1X, the port is not authorized${i.dot1x!.control === 'force-unauthorized' ? ' (force-unauthorized)' : r?.why ? `: ${r.why}` : ': nobody has logged in'}`;
}
/** called while the time runs, and by the login window of a PC */
export function dot1xTick(topo: Topology, st: DerivedState): boolean {
  let hit = false;
  for (const d of Object.values(topo.devices)) {
    if (!d.ios?.dot1x) {
      if (d.runtime.dot1x) {
        delete d.runtime.dot1x;
        hit = true;
      }
      continue;
    }
    for (const i of d.interfaces) {
      const all = (d.runtime.dot1x ??= {});
      if (i.dot1x?.control !== 'auto') {
        if (all[i.name]) hit = true;
        delete all[i.name];
        continue;
      }
      const l = linksAt(st, d.id, i.name)[0];
      const pc = l && st.up.get(`${d.id}|${i.name}`)?.line ? topo.devices[otherEnd(l, d.id, i.name).device] : undefined;
      const u = pc?.host?.dot1x;
      const k = JSON.stringify([pc?.id, u?.on ? [u.user, u.pw] : null, d.ios.aaa?.dot1x, i.dot1x]);
      const old = all[i.name];
      const now = netTime(topo);
      if (old?.k === k && (old.ok || now - old.at < 60_000)) continue;
      const mac = pc?.interfaces.find((x) => x.kind === 'eth')?.mac;
      let r: { ok: boolean; why?: string; vlan?: number };
      const guest = i.dot1x.guest ? { ok: true, vlan: i.dot1x.guest } : undefined;
      if (!pc) r = { ok: false, why: 'nothing is connected' };
      else if (!u?.on) r = guest ?? { ok: false, why: `${pc.name} does not speak 802.1X (its login is off)` };
      else r = login(topo, d, u.user, u.pw);
      if (!r.ok && u?.on && i.dot1x.authFail) r = { ok: true, vlan: i.dot1x.authFail, why: r.why };
      all[i.name] = { k, at: now, mac, user: u?.on ? u.user : undefined, ...r };
      if (pc && (old?.ok !== r.ok || !old)) logMessage(topo, d, r.ok ? `%AUTHMGR-5-SUCCESS: Authorization succeeded for client (${mac}) on Interface ${shortIfName(i.name)}` : `%DOT1X-5-FAIL: Authentication failed for client (${mac}) on Interface ${shortIfName(i.name)}`);
      topo.rev++;
      hit = true;
    }
  }
  return hit;
}
function login(topo: Topology, d: Device, user: string, pw: string): { ok: boolean; why?: string } {
  const o = d.ios!;
  if (!o.aaaNewModel) return { ok: false, why: `"aaa new-model" is missing on ${d.name}` };
  const m = o.aaa?.dot1x;
  if (!m) return { ok: false, why: `"aaa authentication dot1x default group radius" is missing on ${d.name}` };
  let why = 'no RADIUS server is configured';
  for (const x of m) {
    if (x === 'none') return { ok: true };
    if (x === 'local') {
      const u = o.users.find((y) => y.name === user);
      return u && (u.password ?? '') === pw ? { ok: true } : { ok: false, why: `${d.name} refuses "${user}"` };
    }
    for (const s of serversOf(d, x)) {
      const r = askServer(topo, d, s, user, pw);
      if (r.answer === 'accept') return { ok: true };
      if (r.answer === 'reject') return { ok: false, why: `the RADIUS server refuses "${user}": ${r.why}` };
      why = r.why ?? why;
    }
  }
  return { ok: false, why };
}
