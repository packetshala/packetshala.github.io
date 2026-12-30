// Remote access VPN: the VPN client of a PC and the server side (Cisco Easy VPN on a router, or a
// "remote-access" tunnel group on an ASA). The packets travel inside UDP 4500 (NAT traversal), so
// it also works from behind a home router.
import type { Device, Iface, Topology } from './types';
import { authenticate } from './aaa';
import { evalAcl } from './acl';
import { mkIface } from './devices';
import { intToIp, ipToInt, isIp } from './ip';
import { newCtx, sendPacket } from './sim';
import { netTime } from './time';
import { logMessage } from './console';

export const VPN_IF = 'VPN0';
interface Plan {
  key?: string;
  pool?: { start: string; end: string };
  split?: string; // access list with the networks behind the tunnel
  dns?: string;
}
/** what the server knows about a group; text = why it refuses */
function groupOn(d: Device, at: Iface, name: string): Plan | string {
  const o = d.ios!;
  const c = o.crypto;
  if (!c?.policies.length) return `${d.name} has no "crypto ${o.asa ? 'ikev1' : 'isakmp'} policy"`;
  const pool = (n: string | undefined) => (n === undefined ? undefined : o.ipPools?.find((p) => p.name === n));
  const m = c.maps.find((x) => x.name === at.cryptoMap && x.dyn);
  if (!at.cryptoMap) return `${d.name} has no crypto map on ${at.name}`;
  if (!m) return `the crypto map ${at.cryptoMap} on ${d.name} has no entry for remote clients ("crypto map ${at.cryptoMap} 10 ipsec-isakmp dynamic NAME")`;
  const dyn = c.dyn?.find((x) => x.name === m.dyn);
  if (!dyn?.sets?.length) return `the dynamic map ${m.dyn} on ${d.name} has no transform set`;
  if (o.asa) {
    const t = o.asa.tunnels.find((x) => x.name === name && x.type === 'remote-access');
    if (!t) return `${d.name} has no "tunnel-group ${name} type remote-access"`;
    if (!o.asa.ike?.includes(at.zone ?? '')) return `"crypto ikev1 enable ${at.zone}" is missing on ${d.name}`;
    const gp = o.asa.policies.find((p) => p.name === t.policy);
    const attr = (k: string) => gp?.attrs.find((x) => x.startsWith(k))?.split(' ').slice(1);
    return { key: t.key, pool: pool(t.pool), split: attr('split-tunnel-policy')?.[0] === 'tunnelspecified' ? attr('split-tunnel-network-list')?.[1] : undefined, dns: attr('dns-server')?.[1] };
  }
  const g = c.groups?.find((x) => x.name === name);
  if (!g) return `${d.name} has no "crypto isakmp client configuration group ${name}"`;
  const extra = c.mapOpts?.[at.cryptoMap];
  if (!extra?.author) return `"crypto map ${at.cryptoMap} isakmp authorization list ..." is missing on ${d.name}`;
  if (!extra.respond) return `"crypto map ${at.cryptoMap} client configuration address respond" is missing on ${d.name}`;
  return { key: g.key, pool: pool(g.pool), split: g.acl, dns: g.dns };
}

export function vpnConnect(topo: Topology, d: Device): string | undefined {
  const v = d.host!.vpn!;
  const old = d.runtime.vpn;
  d.runtime.vpn = undefined;
  if (old) topo.rev++;
  const no = (why: string) => {
    d.runtime.vpn = { ok: false, why, at: netTime(topo) };
    d.interfaces = d.interfaces.filter((i) => i.name !== VPN_IF);
    topo.rev++;
    return why;
  };
  if (!isIp(v.server)) return no('the address of the VPN server is missing');
  const r = sendPacket(newCtx(topo, true), d.id, { src: '', dst: v.server, proto: 'udp', sport: 4500, dport: 4500, ttl: 128, app: 'ISAKMP' });
  if (!r.ok || !r.device) return no(`the VPN server does not answer: ${r.reason}`);
  const s = r.device;
  const at = s.interfaces.find((i) => i.ip === r.pkt.dst);
  if (!s.ios || !at) return no(`${s.name} is no VPN server`);
  const g = groupOn(s, at, v.group);
  if (typeof g === 'string') return no(g);
  if ((g.key ?? '') !== v.key) return no(`the group password of "${v.group}" is wrong`);
  const list = s.ios.asa ? 'LOCAL' : s.ios.crypto!.mapOpts?.[at.cryptoMap!]?.authen;
  if (list !== undefined) {
    if (s.ios.asa || !s.ios.aaaNewModel) {
      const u = s.ios.users.find((x) => x.name === v.user);
      if (!u || (u.password ?? '') !== v.pw) return no(`${s.name} refuses the user "${v.user}"`);
    } else {
      const m = s.ios.aaa?.login[list];
      if (!m) return no(`${s.name} has no "aaa authentication login ${list} ..."`);
      const a = authenticate(topo, s, 'vty', v.user, v.pw, 0, { methods: m, level: 15 });
      if (!a.ok) return no(`${s.name} refuses the user "${v.user}"${a.hints.length ? `: ${a.hints.at(-1)}` : ''}`);
    }
  }
  if (!g.pool) return no(`${s.name} has no address pool for this group ("ip local pool ...")`);
  const used = new Set(Object.values(topo.devices).filter((x) => x !== d && x.runtime.vpn?.ok && x.runtime.vpn.server === s.id).map((x) => x.runtime.vpn!.ip));
  let ip: string | undefined;
  for (let n = ipToInt(g.pool.start); n <= ipToInt(g.pool.end) && !ip; n++) if (!used.has(intToIp(n))) ip = intToIp(n);
  if (!ip) return no(`the address pool of ${s.name} is empty`);
  let i = d.interfaces.find((x) => x.name === VPN_IF);
  if (!i) d.interfaces.push((i = mkIface(topo, VPN_IF, 'dialer', 100_000)));
  Object.assign(i, { ip, mask: '255.255.255.255' });
  d.runtime.vpn = { ok: true, ip, server: s.id, gw: at.ip!, iface: at.name, pub: r.pkt.src, port: r.pkt.sport ?? 4500, split: g.split, dns: g.dns, at: netTime(topo) };
  logMessage(topo, s, s.ios.asa ? `%ASA-5-713120: Group = ${v.group}, Username = ${v.user}, IP = ${r.pkt.src}, PHASE 2 COMPLETED` : `%CRYPTO-5-SESSION_STATUS: Crypto tunnel is UP  .  Peer ${r.pkt.src}:${r.pkt.sport ?? 4500}       Id: ${v.group}`);
  topo.rev++;
  return undefined;
}
export function vpnDrop(topo: Topology, d: Device): void {
  d.interfaces = d.interfaces.filter((i) => i.name !== VPN_IF);
  d.runtime.vpn = undefined;
  topo.rev++;
}
/** does this PC send the packet into the tunnel? */
export function vpnTakes(topo: Topology, d: Device, dst: string): boolean {
  const v = d.runtime.vpn;
  if (!v?.ok || dst === v.gw) return false;
  if (!v.split) return true;
  const s = topo.devices[v.server!];
  const acl = s?.ios?.acls[v.split];
  if (!acl) return true;
  // the list names the office networks: as source on a router, as address of a standard list on an ASA
  const p = { proto: 'tcp' as const, ttl: 1 };
  return s.ios!.asa ? evalAcl(s.ios!.acls, v.split, { ...p, src: v.ip!, dst }, false).permit || evalAcl(s.ios!.acls, v.split, { ...p, src: dst, dst: v.ip! }, false).permit : evalAcl(s.ios!.acls, v.split, { ...p, src: dst, dst: v.ip! }, false).permit;
}
/** the client that has this address of the pool */
export const vpnClient = (topo: Topology, server: Device, ip: string): Device | undefined => Object.values(topo.devices).find((d) => d.runtime.vpn?.ok && d.runtime.vpn.server === server.id && d.runtime.vpn.ip === ip);
/** while the time runs: is the server still there? */
export function vpnTick(topo: Topology): void {
  const now = netTime(topo);
  for (const d of Object.values(topo.devices)) {
    if (!d.host?.vpn?.on) continue;
    const v = d.runtime.vpn;
    if (v && now - v.at < 20_000) continue;
    vpnConnect(topo, d);
  }
}
