import { ifRates } from '../load';
import { queueStrategy } from './qos';
import { instanceOf, isMst, stpGroups } from '../stp';
import { tunnelText } from './vpn';
import { natGlobal } from '../sim';
import { eigrpDelay } from '../eigrp';
import { hwModel, hwModule, hwOf } from '../hardware';
import type { Device, Iface, Topology } from '../types';
import { getState, ospfCost, type DerivedState, type Route, type StpPortInfo } from '../compute';
import { findIface, hostOf, ifOrder, isHostType, isL3Iface, isSwitchType, shortIfName } from '../devices';
import { ipToInt, maskToPrefix, networkOf, vlanListToString } from '../ip';
import { entryText } from '../acl';
import { farEnds, key } from '../l2';
import { isFiberCable } from '../cables';
import { netTime } from '../time';
import { hms, holdLeft, routeAge, viaAge } from '../ages';

const pad = (s: string | number, n: number) => String(s).padEnd(n);
const lpad = (s: string | number, n: number) => String(s).padStart(n);

export function ifStatusText(st: DerivedState, d: Device, i: Iface): { status: string; proto: string } {
  const s = st.up.get(key(d.id, i.name));
  if (i.shutdown) return { status: 'administratively down', proto: 'down' };
  if (!s) return { status: 'down', proto: 'down' };
  if (s.err) return { status: 'down', proto: 'down' };
  return { status: s.line ? 'up' : 'down', proto: s.proto ? 'up' : 'down' };
}

export function showIpIntBrief(topo: Topology, d: Device): string {
  const st = getState(topo);
  const out = [`${pad('Interface', 23)}${pad('IP-Address', 16)}OK? Method ${pad('Status', 22)}Protocol`];
  for (const i of ifOrder(d)) {
    const s = ifStatusText(st, d, i);
    out.push(`${pad(i.name, 23)}${pad(i.ip || 'unassigned', 16)}${i.ip ? 'YES' : 'YES'} ${pad(i.ip ? (i.dhcpClient ? 'DHCP' : i.negotiated ? 'IPCP' : 'manual') : 'unset', 7)}${pad(s.status, 22)}${s.proto}`);
  }
  return out.join('\n');
}

function hwText(i: Iface) {
  if (i.kind === 'serial') return 'Hardware is HD64570';
  if (i.kind === 'loopback') return 'Hardware is Loopback';
  if (i.kind === 'tunnel') return 'Hardware is Tunnel';
  if (i.kind === 'dialer') return i.name.startsWith('D') ? 'Hardware is Unknown' : 'Hardware is Virtual Template interface';
  if (i.kind === 'modem') return 'Hardware is Async Serial';
  const adr = `address is ${i.mac} (bia ${i.bia ?? i.mac})`;
  if (i.kind === 'vlan') return `Hardware is EtherSVI, ${adr}`;
  if (i.kind === 'portchannel') return `Hardware is EtherChannel, ${adr}`;
  const t = i.bandwidth >= 1000000 ? 'Gigabit Ethernet' : 'Fast Ethernet';
  return `Hardware is ${t}, ${adr}`;
}

const keep = (i: Iface) => (i.keepaliveSec === 0 ? 'Keepalive not set' : `Keepalive set (${i.keepaliveSec ?? 10} sec)`);

export function showInterfaces(topo: Topology, d: Device, only?: string): string {
  const st = getState(topo);
  const list = only ? d.interfaces.filter((i) => i.name === only) : ifOrder(d);
  if (only && !list.length) return '% Invalid input detected (no such interface)';
  const out: string[] = [];
  for (const i of list) {
    const s = ifStatusText(st, d, i);
    const err = st.up.get(key(d.id, i.name))?.err;
    out.push(`${i.name} is ${err ? 'down' : s.status}, line protocol is ${st.span.has(key(d.id, i.name)) ? 'down' : s.proto}${err ? ' (err-disabled)' : st.span.has(key(d.id, i.name)) ? ' (monitoring)' : i.kind === 'tunnel' ? '' : s.proto === 'up' ? ' (connected)' : ' (notconnect)'}`);
    out.push(`  ${hwText(i)}`);
    if (i.description) out.push(`  Description: ${i.description}`);
    if (i.ip) out.push(`  Internet address is ${i.ip}/${maskToPrefix(i.mask!)}`);
    out.push(`  MTU ${i.ifMtu ?? (i.kind === 'tunnel' ? 17916 : 1500)} bytes, BW ${i.bandwidth} Kbit/sec, DLY ${eigrpDelay(i)} usec,`);
    const r = ifRates(topo, d, i.name);
    const load = (bps: number) => Math.min(255, Math.max(1, Math.round((bps / 1000 / Math.max(1, i.bandwidth)) * 255)));
    out.push(`     reliability 255/255, txload ${load(r.out)}/255, rxload ${load(r.in)}/255`);
    if (i.frType) out.push('  Encapsulation FRAME-RELAY');
    else if (i.kind === 'subif') out.push(`  Encapsulation 802.1Q Virtual LAN, Vlan ID  ${i.encapVlan ?? 'not set'}`);
    else if (i.kind === 'serial' && i.encap === 'ppp') out.push(s.proto === 'up' ? `  Encapsulation PPP, LCP Open\n  Open: IPCP, CDPCP, loopback not set\n  ${keep(i)}` : `  Encapsulation PPP, LCP Closed, loopback not set\n  ${keep(i)}`);
    else if (i.kind === 'serial' && i.encap === 'frame-relay') out.push(`  Encapsulation FRAME-RELAY${i.frIetf ? ' IETF' : ''}, loopback not set`, `  ${keep(i)}`, `  LMI enq sent  ${Math.floor((topo.time ?? 0) / 10000)}, LMI stat recvd ${s.proto === 'up' ? Math.floor((topo.time ?? 0) / 10000) : 0}, DTE LMI ${s.proto === 'up' ? 'up' : 'down'}`);
    else if (i.kind === 'dialer' || i.kind === 'modem') out.push(`  Encapsulation ${i.encap === 'ppp' ? 'PPP' : 'HDLC'}, LCP ${s.proto === 'up' ? 'Open' : 'Closed'}, loopback not set`);
    else if (i.kind === 'serial') out.push(`  Encapsulation HDLC, loopback not set, ${keep(i).toLowerCase()}`);
    else if (i.kind === 'tunnel') out.push(...tunnelText(topo, d, i));
    else out.push('  Encapsulation ARPA, loopback not set');
    if (i.kind === 'eth') {
      const p = st.phy.get(key(d.id, i.name));
      const set = (v: string | undefined) => (v && v !== 'auto' ? v : undefined);
      const dup = p ? (p.duplex === 'half' ? 'Half-duplex' : 'Full-duplex') : set(i.duplexSetting) ? `${i.duplexSetting === 'half' ? 'Half' : 'Full'}-duplex` : 'Auto-duplex';
      const sp = p ? `${p.speed}Mb/s` : set(i.speedSetting) ? `${i.speedSetting}Mb/s` : 'Auto-speed';
      out.push(`  ${dup}, ${sp}, media type is ${mediaOf(topo, d, i)}`);
    }
    if (!['tunnel', 'serial', 'dialer', 'modem'].includes(i.kind) && !i.frType) out.push(`  ARP type: ARPA, ARP Timeout ${hms(i.arpTimeout ?? 14400)}`);
    out.push('  Last input 00:00:01, output 00:00:01, output hang never', '  Last clearing of "show interface" counters never');
    out.push(`  Input queue: 0/${i.holdQueue?.in ?? 75}/0/0 (size/max/drops/flushes); Total output drops: ${Math.round(d.runtime.ctr?.[i.name]?.drop ?? 0)}`, `  Queueing strategy: ${queueStrategy(d, i)}`, `  Output queue: ${r.offered > r.out + 1 ? (i.holdQueue?.out ?? 40) : 0}/${i.holdQueue?.out ?? 40} (size/max)`);
    const every = i.loadInterval && i.loadInterval !== 300 ? (i.loadInterval % 60 ? `${i.loadInterval} second` : `${i.loadInterval / 60} minute`) : '5 minute';
    out.push(`  ${every} input rate ${Math.round(r.in)} bits/sec, ${Math.round(r.pin)} packets/sec`, `  ${every} output rate ${Math.round(r.out)} bits/sec, ${Math.round(r.pout)} packets/sec`);
    const n = d.runtime.ctr?.[i.name] ?? { in: 0, out: 0, crc: 0, late: 0, coll: 0, lost: 0 };
    out.push(`     ${Math.round(n.in)} packets input, ${Math.round(n.inB ?? 0)} bytes, 0 no buffer`);
    if (i.kind === 'eth' || i.kind === 'serial') out.push('     0 runts, 0 giants, 0 throttles', `     ${n.crc} input errors, ${n.crc} CRC, 0 frame, 0 overrun, 0 ignored`);
    out.push(`     ${Math.round(n.out)} packets output, ${Math.round(n.outB ?? 0)} bytes, 0 underruns`);
    if (i.kind === 'eth') out.push(`     ${n.late} output errors, ${n.coll} collisions, 0 interface resets`, `     0 babbles, ${n.late} late collision, 0 deferred`);
    if (only) {
      const p = st.phy.get(key(d.id, i.name));
      if (p?.note && !topo.mission) out.push(`! PacketShala hint: ${p.note}`);
      out.push('! PacketShala counts the pings and connections of this simulation only.');
    }
  }
  return out.join('\n');
}

function mediaOf(topo: Topology, d: Device, i: Iface): string {
  const l = topo.links.find((x) => (x.a.device === d.id && x.a.iface === i.name) || (x.b.device === d.id && x.b.iface === i.name));
  if (l && isFiberCable(l.cable)) return l.cable === 'fiber-mm' ? 'SX' : 'LX';
  return 'RJ45';
}

export function showIfStatus(topo: Topology, d: Device, only?: string): string {
  const st = getState(topo);
  const out = [`${pad('Port', 10)}${pad('Name', 19)}${pad('Status', 13)}${pad('Vlan', 11)}${pad('Duplex', 8)}${pad('Speed', 7)}Type`];
  for (const i of d.interfaces) {
    if (!i.switchport && i.kind !== 'eth') continue;
    if (i.kind === 'vlan' || (only && i.name !== only)) continue;
    const s = st.up.get(key(d.id, i.name));
    let status = i.shutdown ? 'disabled' : s?.err ? 'err-disabled' : s?.line ? (st.span.has(key(d.id, i.name)) ? 'monitoring' : 'connected') : 'notconnect';
    if (st.bundle.has(key(d.id, i.name)) && s?.line) status = 'connected';
    const o = st.oper.get(key(d.id, i.name));
    const vlan = !i.switchport ? 'routed' : o?.mode === 'trunk' ? 'trunk' : String(o?.access ?? i.accessVlan ?? 1);
    const fast = !/^Gig/.test(i.name);
    const p = st.phy.get(key(d.id, i.name));
    const set = (v: string | undefined) => (v && v !== 'auto' ? v : 'auto');
    const dup = p && s?.line ? `${p.aDuplex ? 'a-' : ''}${p.duplex}` : set(i.duplexSetting);
    const sp = p && s?.line ? `${p.aSpeed ? 'a-' : ''}${p.speed}` : set(i.speedSetting);
    const media = mediaOf(topo, d, i);
    out.push(`${pad(shortIfName(i.name), 10)}${pad((i.description || '').slice(0, 18), 19)}${pad(status, 13)}${pad(vlan, 11)}${pad(dup, 8)}${pad(sp, 7)}${media !== 'RJ45' ? `1000Base${media}` : fast ? '10/100BaseTX' : '10/100/1000BaseTX'}`);
  }
  return out.join('\n');
}

export function showSwitchport(topo: Topology, d: Device, ifn: string): string {
  const st = getState(topo);
  const i = findIface(d, ifn);
  if (!i) return '% Invalid interface';
  if (!i.switchport) return `Name: ${shortIfName(i.name)}\nSwitchport: Disabled`;
  const o = st.oper.get(key(d.id, i.name));
  const admin = i.swMode || 'dynamic auto';
  const operText = !st.up.get(key(d.id, i.name))?.line ? 'down' : o?.mode === 'trunk' ? 'trunk' : 'static access';
  return [
    `Name: ${shortIfName(i.name)}`,
    'Switchport: Enabled',
    `Administrative Mode: ${admin === 'access' ? 'static access' : admin}`,
    `Operational Mode: ${operText}`,
    'Administrative Trunking Encapsulation: dot1q',
    `Operational Trunking Encapsulation: ${o?.mode === 'trunk' ? 'dot1q' : 'native'}`,
    `Negotiation of Trunking: ${i.nonegotiate || admin === 'access' ? 'Off' : 'On'}`,
    `Access Mode VLAN: ${i.accessVlan ?? 1} (${d.ios?.vlans[i.accessVlan ?? 1]?.name ?? 'Inactive'})`,
    `Trunking Native Mode VLAN: ${i.nativeVlan ?? 1} (${d.ios?.vlans[i.nativeVlan ?? 1]?.name ?? 'Inactive'})`,
    `Voice VLAN: ${i.voiceVlan ?? 'none'}`,
    `Trunking VLANs Enabled: ${!i.allowedVlans || i.allowedVlans === 'all' ? 'ALL' : i.allowedVlans}`,
    'Pruning VLANs Enabled: 2-1001',
    `Protected: ${!!i.protectedPort}`,
    `Unknown unicast blocked: ${i.blockUnknown?.includes('unicast') ? 'enabled' : 'disabled'}`,
    `Unknown multicast blocked: ${i.blockUnknown?.includes('multicast') ? 'enabled' : 'disabled'}`,
    'Appliance trust: none',
  ].join('\n');
}

export function showIfTrunk(topo: Topology, d: Device, only?: string): string {
  const st = getState(topo);
  const trunks = (st.l2Ports.get(d.id) || []).filter((p) => (!only || p === only) && st.oper.get(key(d.id, p))?.mode === 'trunk' && st.up.get(key(d.id, p))?.line);
  if (!trunks.length) return '';
  const active = st.vlansActive.get(d.id) || new Set<number>();
  const L = [`${pad('Port', 12)}${pad('Mode', 13)}${pad('Encapsulation', 15)}${pad('Status', 14)}Native vlan`];
  for (const p of trunks) {
    const o = st.oper.get(key(d.id, p))!;
    const mode = o.adminMode === 'trunk' ? 'on' : o.adminMode === 'dynamic desirable' ? 'desirable' : 'auto';
    L.push(`${pad(shortIfName(p), 12)}${pad(mode, 13)}${pad('802.1q', 15)}${pad('trunking', 14)}${o.native}`);
  }
  L.push('', `${pad('Port', 12)}Vlans allowed on trunk`);
  for (const p of trunks) {
    const o = st.oper.get(key(d.id, p))!;
    L.push(`${pad(shortIfName(p), 12)}${o.allowed ? vlanListToString(o.allowed) : '1-4094'}`);
  }
  L.push('', `${pad('Port', 12)}Vlans allowed and active in management domain`);
  const allowedActive = (p: string) => {
    const o = st.oper.get(key(d.id, p))!;
    return new Set([...active].filter((v) => !o.allowed || o.allowed.has(v)));
  };
  for (const p of trunks) L.push(`${pad(shortIfName(p), 12)}${vlanListToString(allowedActive(p))}`);
  L.push('', `${pad('Port', 12)}Vlans in spanning tree forwarding state and not pruned`);
  for (const p of trunks) {
    const fwd = new Set([...allowedActive(p)].filter((v) => !st.blocked.has(`${d.id}|${p}|${v}`) && !st.inconsistent.has(`${d.id}|${p}|${v}`)));
    L.push(`${pad(shortIfName(p), 12)}${vlanListToString(fwd)}`);
  }
  return L.join('\n');
}

export function showVlanBrief(topo: Topology, d: Device, only?: number): string {
  if (!d.ios) return '';
  const st = getState(topo);
  const L = [`${pad('VLAN', 5)}${pad('Name', 33)}${pad('Status', 10)}Ports`, '---- -------------------------------- --------- -------------------------------'];
  const vlans = Object.entries(d.ios.vlans).map(([v, i]) => [Number(v), i] as const).sort((a, b) => a[0] - b[0]);
  for (const [v, info] of vlans) {
    if (only !== undefined && v !== only) continue;
    const ports = d.interfaces
      .filter((i) => i.switchport && i.kind !== 'vlan' && st.oper.get(key(d.id, i.name))?.mode === 'access' && ((i.accessVlan ?? 1) === v || i.voiceVlan === v) && !st.bundle.has(key(d.id, i.name)))
      .map((i) => shortIfName(i.name));
    const chunks: string[] = [];
    for (let k = 0; k < ports.length; k += 4) chunks.push(ports.slice(k, k + 4).join(', '));
    L.push(`${pad(v, 5)}${pad(info.name, 33)}${pad(info.shutdown ? 'act/lshut' : 'active', 10)}${chunks[0] || ''}`);
    for (const c of chunks.slice(1)) L.push(`${' '.repeat(48)}${c}`);
  }
  if (only === undefined) L.push(`${pad(1002, 5)}${pad('fddi-default', 33)}act/unsup`, `${pad(1003, 5)}${pad('token-ring-default', 33)}act/unsup`, `${pad(1004, 5)}${pad('fddinet-default', 33)}act/unsup`, `${pad(1005, 5)}${pad('trnet-default', 33)}act/unsup`);
  return L.join('\n');
}

export interface MacFilter {
  type?: 'dynamic' | 'static';
  mac?: string;
  vlan?: number;
  port?: string;
}
export interface MacRow {
  vlan: number;
  mac: string;
  type: 'DYNAMIC' | 'STATIC';
  port: string;
}
/** the MAC table: learned addresses, secure addresses of port security and static entries */
export function macRows(topo: Topology, d: Device, f: MacFilter = {}): MacRow[] {
  const st = getState(topo);
  const rows: MacRow[] = [];
  const put = (r: MacRow) => {
    if (!rows.some((x) => x.mac === r.mac && x.vlan === r.vlan)) rows.push(r);
  };
  for (const s of d.ios?.macStatics ?? []) put({ vlan: s.vlan, mac: s.mac, type: 'STATIC', port: s.port ?? 'Drop' });
  for (const i of d.interfaces) if (i.portSecurity?.enabled && st.up.get(key(d.id, i.name))?.line) for (const m of [...i.portSecurity.macs, ...i.portSecurity.learned]) put({ vlan: i.accessVlan ?? 1, mac: m, type: 'STATIC', port: i.name });
  for (const m of d.runtime.mac) if (st.up.get(key(d.id, m.port))?.line) put({ vlan: m.vlan, mac: m.mac, type: 'DYNAMIC', port: m.port });
  return rows
    .filter((r) => (!f.type || r.type === f.type.toUpperCase()) && (!f.mac || r.mac === f.mac) && (f.vlan === undefined || r.vlan === f.vlan) && (!f.port || r.port === f.port))
    .sort((a, b) => a.vlan - b.vlan || (a.mac < b.mac ? -1 : 1));
}
export function showMacTable(topo: Topology, d: Device, f?: MacFilter): string {
  const L = ['          Mac Address Table', '-------------------------------------------', '', `${pad('Vlan', 8)}${pad('Mac Address', 18)}${pad('Type', 12)}Ports`, `${pad('----', 8)}${pad('-----------', 18)}${pad('--------', 12)}-----`];
  const rows = macRows(topo, d, f);
  for (const m of rows) L.push(`${lpad(m.vlan, 4)}    ${pad(m.mac, 18)}${pad(m.type, 12)}${shortIfName(m.port)}`);
  if (f) L.push(`Total Mac Addresses for this criterion: ${rows.length}`);
  return L.join('\n');
}

function classful(prefix: string): { net: string; bits: number } {
  const f = Number(prefix.split('.')[0]);
  const bits = f < 128 ? 8 : f < 192 ? 16 : 24;
  const mask = bits === 8 ? '255.0.0.0' : bits === 16 ? '255.255.0.0' : '255.255.255.0';
  return { net: networkOf(prefix, mask), bits };
}

function routeLine(topo: Topology, d: Device, r: Route): string[] {
  const code = pad(r.cand && !r.code.includes('*') ? `${r.code[0]}*${r.code.slice(1).trim()}` : r.code, 8);
  const p = `${r.prefix}/${maskToPrefix(r.mask)}`;
  if (r.code === 'C' || r.code === 'L') return [`${code}${p} is directly connected, ${r.nh[0].iface}`];
  const out: string[] = [];
  r.nh.forEach((h, idx) => {
    const lead = idx === 0 ? `${code}${p} [${r.ad}/${r.metric}] ` : `${' '.repeat(8 + p.length)} [${r.ad}/${r.metric}] `;
    if (h.iface === 'Null0' && !r.code.startsWith('S')) out.push(`${code}${p} is a summary, ${routeAge(topo, d, r)}, Null0`);
    else if (r.code.startsWith('B') && h.ip) out.push(`${lead}via ${h.ip}, ${routeAge(topo, d, r)}`);
    else if (h.ip && h.iface && /^[ODR]/.test(r.code)) out.push(`${lead}via ${h.ip}, ${viaAge(topo, d, r, h.ip)}, ${h.iface}`);
    else if (h.ip && h.iface) out.push(`${code}${p} [${r.ad}/0] via ${h.ip}, ${h.iface}`);
    else if (h.ip) out.push(`${lead}via ${h.ip}`);
    else out.push(`${code}${p} is directly connected, ${h.iface}`);
  });
  return out;
}

/** table: the routes of a VRF */
export function showIpRoute(topo: Topology, d: Device, filter?: string, only?: (r: Route) => boolean, table?: Route[]): string {
  const st = getState(topo);
  const routes = table ?? st.routes.get(d.id);
  if (!routes) {
    const gw = d.ios?.defaultGateway;
    return `Default gateway is ${gw ?? 'not set'}\n\nHost               Gateway           Last Use    Total Uses  Interface\nICMP redirect cache is empty`;
  }
  const L = [
    'Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP',
    '       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area',
    '       N1 - OSPF NSSA external type 1, N2 - OSPF NSSA external type 2',
    '       E1 - OSPF external type 1, E2 - OSPF external type 2, E - EGP',
    '       i - IS-IS, L1 - IS-IS level-1, L2 - IS-IS level-2, ia - IS-IS inter area',
    '       * - candidate default, U - per-user static route, o - ODR',
    '       P - periodic downloaded static route',
    '',
  ];
  const def = routes.find((r) => r.prefix === '0.0.0.0' && r.mask === '0.0.0.0' && !r.hidden);
  const cand = routes.find((r) => r.hidden); // "ip default-network"
  L.push(def || cand ? `Gateway of last resort is ${(def ?? cand)!.nh[0].ip ?? '0.0.0.0'} to network ${def ? '0.0.0.0' : cand!.hidden}` : 'Gateway of last resort is not set', '');
  let list = routes.filter((r) => !(r.prefix === '0.0.0.0' && r.mask === '0.0.0.0'));
  if (filter === 'connected') list = list.filter((r) => r.code === 'C' || r.code === 'L');
  if (filter === 'static') list = list.filter((r) => r.code.startsWith('S'));
  if (filter === 'ospf') list = list.filter((r) => r.code.startsWith('O'));
  if (filter === 'eigrp') list = list.filter((r) => r.code.startsWith('D'));
  if (filter === 'rip') list = list.filter((r) => r.code.startsWith('R'));
  if (filter === 'bgp') list = list.filter((r) => r.code.startsWith('B'));
  if (filter === 'none') list = [];
  if (only) list = list.filter(only);
  const groups = new Map<string, Route[]>();
  for (const r of list) {
    const c = classful(r.prefix);
    const k = `${c.net}/${c.bits}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  const keys = [...groups.keys()].sort((a, b) => ipToInt(a.split('/')[0]) - ipToInt(b.split('/')[0]));
  for (const k of keys) {
    const rs = groups.get(k)!.sort((a, b) => ipToInt(a.prefix) - ipToInt(b.prefix) || maskToPrefix(a.mask) - maskToPrefix(b.mask));
    const [net, bits] = k.split('/');
    const masks = new Set(rs.map((r) => r.mask));
    const single = rs.length === 1 && maskToPrefix(rs[0].mask) === Number(bits);
    if (!single) {
      if (masks.size > 1) L.push(`     ${net}/${bits} is variably subnetted, ${rs.length} subnets, ${masks.size} masks`);
      else L.push(`     ${net}/${maskToPrefix(rs[0].mask)} is subnetted, ${rs.length} subnets`);
    }
    for (const r of rs) L.push(...routeLine(topo, d, r));
  }
  if (def && !only && (!filter || (filter === 'static' && def.code.startsWith('S')) || (filter === 'ospf' && def.code.startsWith('O')) || (filter === 'eigrp' && def.code.startsWith('D')) || (filter === 'rip' && def.code.startsWith('R')) || (filter === 'bgp' && def.code.startsWith('B')))) L.push(...routeLine(topo, d, def));
  return L.join('\n');
}

export function showArp(topo: Topology, d: Device, only?: (r: { ip: string; mac: string; iface: string }) => boolean): string {
  const st = getState(topo);
  const L = [`${pad('Protocol', 10)}${pad('Address', 17)}${pad('Age (min)', 11)}${pad('Hardware Addr', 16)}${pad('Type', 7)}Interface`];
  const rows: [string, string, string, string][] = [];
  for (const i of d.interfaces) if (i.ip && st.up.get(key(d.id, i.name))?.proto && isL3Iface(d, i)) rows.push([i.ip, '-', i.mac, i.name]);
  for (const i of d.interfaces) if (i.secondary && st.up.get(key(d.id, i.name))?.proto) for (const x of i.secondary) rows.push([x.ip, '-', i.mac, i.name]);
  for (const a of d.ios?.arps ?? []) rows.push([a.ip, '-', a.mac, '']);
  const now = netTime(topo);
  for (const a of d.runtime.arp) if (!rows.some((r) => r[0] === a.ip)) rows.push([a.ip, String(Math.max(0, Math.floor((now - (a.t ?? now)) / 60000))), a.mac, a.iface]);
  rows.sort((a, b) => ipToInt(a[0]) - ipToInt(b[0]));
  for (const r of rows.filter((x) => !only || only({ ip: x[0], mac: x[2], iface: x[3] }))) L.push(`${pad('Internet', 10)}${pad(r[0], 17)}${lpad(r[1], 9)}  ${pad(r[2], 16)}${pad('ARPA', 7)}${r[3]}`.trimEnd());
  return L.join('\n');
}

/** a neighbour that announces itself with CDP or LLDP */
export interface CdpNbr {
  dev: Device;
  local: string;
  remote: string;
  remoteIf: Iface;
}
export function cdpNeighbors(topo: Topology, d: Device, lldp = false): CdpNbr[] | null {
  const st = getState(topo);
  const out: CdpNbr[] = [];
  const speaks = (x: Device) => (lldp ? x.ios?.lldpRun : x.ios?.cdpRun ?? false) || (x.type === 'ap' && !lldp) || (x.type === 'ipphone' && (!lldp || x.hw?.model === 'CP-8841'));
  if (!speaks(d)) return null;
  for (const i of d.interfaces) {
    if (!st.up.get(key(d.id, i.name))?.line || (lldp ? i.noLldpRx || i.kind === 'serial' : i.cdp === false)) continue;
    // a hub repeats CDP frames too: every device behind it is a neighbor
    for (const e of farEnds(topo, st, d.id, i.name)) {
      if (e.wan || !speaks(e.dev) || (lldp ? e.iface.noLldpTx : e.iface.cdp === false) || (e.dev.type === 'ipphone' && e.iface.name === 'PC')) continue;
      out.push({ dev: e.dev, local: i.name, remote: e.iface.name, remoteIf: e.iface });
    }
  }
  return out;
}
export const cdpIf = (n: string) => shortIfName(n).replace(/^Gi/, 'Gig ').replace(/^Fa/, 'Fas ').replace(/^Se/, 'Ser ');
/** IP phones announce themselves with SEP + MAC address and "Port 1" */
export const cdpName = (x: Device) => (x.type === 'ipphone' ? `SEP${x.interfaces[0].mac.replace(/\./g, '').toUpperCase()}` : hostOf(x));
export const cdpPort = (x: Device, n: string) => (x.type === 'ipphone' ? (n === 'PC' ? 'Port 2' : 'Port 1') : n);

/** spanning tree timers of a bridge for one VLAN ("spanning-tree vlan 1 forward-time 10"); MST has one set for all */
export const stpTimer = (d: Device | undefined, v: number) => {
  const t = d?.ios?.stpMode === 'mst' ? d.ios.mstTimers : d?.ios?.stpTimers?.[v];
  return { hello: t?.hello ?? 2, fwd: t?.fwd ?? 15, age: t?.age ?? 20 };
};
export const stpProto = (d: Device): string => ({ pvst: 'ieee', 'rapid-pvst': 'rstp', mst: 'mstp' })[d.ios?.stpMode ?? 'pvst'];
/** the last column: "P2p Edge", "P2p Bound(PVST)", "P2p *ROOT_Inc" */
export const stpType = (d: Device, p: StpPortInfo): string =>
  `${findIface(d, p.port)?.stpLink === 'shared' ? 'Shr' : 'P2p'}${p.edge ? ' Edge' : ''}${p.bound ? ` Bound(${p.bound})` : ''}${p.inconsistent ? ` *${p.why ?? 'PVID_Inc'}` : ''}`;
export const stpPorts = (d: Device, ports: StpPortInfo[]): string[] => [
  `${pad('Interface', 17)}${pad('Role', 5)}${pad('Sts', 4)}${pad('Cost', 10)}${pad('Prio.Nbr', 9)}Type`,
  '---------------- ---- --- --------- -------- --------------------------------',
  ...[...ports].sort((a, c) => a.num - c.num).map((p) => `${pad(shortIfName(p.port), 17)}${pad(p.role, 5)}${pad(p.inconsistent && d.ios?.stpMode === 'mst' ? 'BKN' : p.state, 4)}${pad(p.cost, 10)}${pad(`${p.prio}.${p.num}`, 9)}${stpType(d, p)}`),
];

export function showSpanningTree(topo: Topology, d: Device, vlanFilter?: number): string {
  const st = getState(topo);
  const mst = isMst(d);
  const out: string[] = [];
  for (const { id: v, name, info } of stpGroups(st, d)) {
    // an MST switch answers with the instance of the VLAN
    if (vlanFilter !== undefined && v !== (mst ? instanceOf(d.ios!.mst, vlanFilter) : vlanFilter)) continue;
    const b = info.bridges.get(d.id)!;
    if (!b.ports.length) continue;
    // the root can be a PVST switch outside of the region
    const root = info.bridges.get(b.rootDev) ?? st.stp.get(1)?.bridges.get(b.rootDev) ?? b;
    const isRoot = b.rootDev === d.id;
    out.push(name, `  Spanning tree enabled protocol ${stpProto(d)}`);
    out.push(`  Root ID    Priority    ${root.prio}`, `             Address     ${root.mac}`);
    if (isRoot) out.push('             This bridge is the root');
    else {
      const rp = b.ports.find((p) => p.port === b.rootPort);
      out.push(`             Cost        ${b.rootCost}`, `             Port        ${rp?.num ?? '-'}(${b.rootPort})`);
    }
    const times = (x: Device | undefined) => {
      const n = stpTimer(x, v);
      return `             Hello Time  ${n.hello} sec  Max Age ${n.age} sec  Forward Delay ${n.fwd} sec`;
    };
    out.push(times(topo.devices[b.rootDev]), '');
    out.push(`  Bridge ID  Priority    ${b.prio}  (priority ${b.prio - v} sys-id-ext ${v})`, `             Address     ${b.mac}`, times(d), ...(mst ? [''] : [`             Aging Time  ${d.ios?.macAging ?? 300} sec`, '']));
    out.push(...stpPorts(d, b.ports), '');
  }
  if (!out.length) return vlanFilter !== undefined ? `Spanning tree instance(s) for vlan ${vlanFilter} does not exist.` : 'No spanning tree instance exists.';
  return out.join('\n');
}

export function showEtherchannel(topo: Topology, d: Device): string {
  const st = getState(topo);
  const chans = [...st.channels.values()].filter((c) => findIface(d, c.po) && st.channels.get(key(d.id, c.po)) === c);
  const L = [
    'Flags:  D - down        P - bundled in port-channel',
    '        I - stand-alone s - suspended',
    '        H - Hot-standby (LACP only)',
    '        R - Layer3      S - Layer2',
    '        U - in use      f - failed to allocate aggregator',
    '',
    `Number of channel-groups in use: ${chans.length}`,
    `Number of aggregators:           ${chans.length}`,
    '',
    'Group  Port-channel  Protocol    Ports',
    '------+-------------+-----------+----------------------------------------------',
  ];
  for (const c of chans) {
    const po = findIface(d, c.po)!;
    const flags = `${po.switchport ? 'S' : 'R'}${c.up ? 'U' : 'D'}`;
    const members = c.members
      .map((m) => {
        const up = st.up.get(key(d.id, m))?.line;
        const f = c.bundled.includes(m) ? 'P' : !up ? 'D' : c.protocol === '-' ? 'D' : 'I';
        return `${shortIfName(m)}(${f})`;
      })
      .join(' ');
    L.push(`${pad(c.id, 7)}${pad(`Po${c.id}(${flags})`, 18)}${pad(c.protocol, 8)}${members}`);
    if (c.problem) L.push(`       ! ${c.problem}`);
  }
  return L.join('\n');
}

export function showOspfNeighbor(topo: Topology, d: Device, only?: string): string {
  const st = getState(topo);
  const od = st.ospf.get(d.id);
  if (!od) return '';
  const L = [`${pad('Neighbor ID', 16)}${pad('Pri', 6)}${pad('State', 16)}${pad('Dead Time', 12)}${pad('Address', 16)}Interface`];
  for (const n of od.nbrs) {
    if (only && n.iface !== only) continue;
    const oi = od.ifaces.find((x) => x.iface === n.iface)!;
    L.push(`${pad(n.rid, 16)}${pad(oi.serial ? 0 : n.prio, 6)}${pad(n.state, 16)}${pad(hms(holdLeft(topo, d, oi.dead, oi.hello, n.ip)), 12)}${pad(n.ip, 16)}${n.iface}`);
  }
  (od.vlinks || []).forEach((v, k) => {
    if (v.up && !only) L.push(`${pad(v.rid, 16)}${pad(0, 6)}${pad('FULL/  -', 16)}${pad('   -', 12)}${pad(v.nh?.[0]?.ip ?? '-', 16)}OSPF_VL${k}`);
  });
  return L.join('\n');
}

export function showOspfIntBrief(topo: Topology, d: Device): string {
  const st = getState(topo);
  const od = st.ospf.get(d.id);
  if (!od) return '';
  const L = [`${pad('Interface', 12)}${pad('PID', 6)}${pad('Area', 16)}${pad('IP Address/Mask', 19)}${pad('Cost', 6)}${pad('State', 6)}Nbrs F/C`];
  for (const i of od.ifaces) {
    const n = od.nbrs.filter((x) => x.iface === i.iface);
    const full = n.filter((x) => x.state.startsWith('FULL')).length;
    const state = i.loopback ? 'LOOP' : i.serial ? 'P2P' : i.role === 'DROTHER' ? 'DROTH' : i.role;
    L.push(`${pad(shortIfName(i.iface), 12)}${pad(od.pid, 6)}${pad(i.area, 16)}${pad(`${i.ip}/${maskToPrefix(i.mask)}`, 19)}${pad(i.cost, 6)}${pad(state, 6)}${full}/${n.length}`);
  }
  return L.join('\n');
}

export function showOspf(topo: Topology, d: Device): string {
  const st = getState(topo);
  const od = st.ospf.get(d.id);
  if (!od) return '%OSPF: Router process not running';
  const areas = new Set(od.ifaces.map((i) => i.area));
  const L = [` Routing Process "ospf ${od.pid}" with ID ${od.rid ?? '0.0.0.0'}`, ' Supports only single TOS(TOS0) routes', ...(od.abr || od.asbr ? [` It is an ${[od.abr ? 'area border' : '', od.asbr ? 'autonomous system boundary' : ''].filter(Boolean).join(' and ')} router`] : []), ...redistText(d), ` Number of areas in this router is ${areas.size}. ${areaCount(d, [...areas])}`, ` Reference bandwidth unit is ${d.ios?.ospf[0]?.refBw ?? 100} mbps`];
  for (const a of [...areas].sort((x, y) => x - y)) {
    const cfg = d.ios?.ospf[0]?.areas?.find((x) => x.id === a);
    L.push(`    Area ${a === 0 ? 'BACKBONE(0)' : a}`, `        Number of interfaces in this area is ${od.ifaces.filter((i) => i.area === a).length}`);
    if (cfg?.type) L.push(`        It is a ${cfg.type === 'nssa' ? 'NSSA' : 'stub'} area${cfg.noSummary ? ', no summary LSA in this area' : ''}`);
    if (cfg?.type && od.abr) L.push(`        generates stub default route with cost ${cfg.defaultCost ?? 1}`);
    L.push(`        Area has ${cfg?.auth === 'md5' ? 'message digest authentication' : cfg?.auth === 'simple' ? 'simple password authentication' : 'no authentication'}`);
    if (cfg?.ranges?.length) L.push('        Area ranges are', ...cfg.ranges.map((r) => `           ${r.ip}/${maskToPrefix(r.mask)} ${r.notAdvertise ? 'DoNotAdvertise' : 'Advertise'}`));
  }
  if (od.problems.length) L.push('', ' Simulator notes (adjacency problems detected):', ...od.problems.map((p) => '   - ' + p));
  return L.join('\n');
}

/** "2 normal 1 stub 0 nssa" */
function areaCount(d: Device, areas: number[]): string {
  const t = (a: number) => d.ios?.ospf[0]?.areas?.find((x) => x.id === a)?.type;
  return `${areas.filter((a) => !t(a)).length} normal ${areas.filter((a) => t(a) === 'stub').length} stub ${areas.filter((a) => t(a) === 'nssa').length} nssa`;
}
function redistText(d: Device): string[] {
  const l = d.ios?.ospf[0]?.redist;
  if (!l?.length) return [];
  return [' Redistributing External Routes from,', ...l.map((r) => `    ${r.from}${r.id ? ' ' + r.id : ''}${r.metric !== undefined ? ` with metric mapped to ${r.metric}` : ''}${r.subnets ? ', includes subnets in redistribution' : ''}`)];
}

export function showIpProtocols(topo: Topology, d: Device): string {
  const st = getState(topo);
  const od = st.ospf.get(d.id);
  const proc = d.ios?.ospf[0];
  if (!od || !proc) return '';
  const L = [`Routing Protocol is "ospf ${proc.pid}"`, '  Outgoing update filter list for all interfaces is not set', '  Incoming update filter list for all interfaces is not set', `  Router ID ${od.rid ?? '0.0.0.0'}`];
  const areas = new Set(od.ifaces.map((i) => i.area));
  if (od.abr || od.asbr) L.push(`  It is an ${[od.abr ? 'area border' : '', od.asbr ? 'autonomous system boundary' : ''].filter(Boolean).join(' and ')} router`);
  if (proc.redist?.length) L.push(...redistText(d).map((x) => ' ' + x));
  L.push(`  Number of areas in this router is ${areas.size}. ${areaCount(d, [...areas])}`, `  Maximum path: ${proc.maxPaths ?? 4}`, '  Routing for Networks:');
  for (const n of proc.networks) L.push(`    ${n.ip} ${n.wildcard} area ${n.area}`);
  const passive = od.ifaces.filter((i) => i.passive).map((i) => i.iface);
  if (passive.length) L.push('  Passive Interface(s):', ...passive.map((p) => `    ${p}`));
  L.push('  Routing Information Sources:', `    ${pad('Gateway', 16)}${pad('Distance', 14)}Last Update`);
  for (const n of od.nbrs) L.push(`    ${pad(n.rid, 16)}${pad(proc.distance?.intra ?? 110, 14)}00:00:12`);
  const ds = proc.distance;
  L.push('  Distance: (default is 110)', ...(ds ? [`    External ${ds.ext ?? 110}, inter-area ${ds.inter ?? 110}, intra-area ${ds.intra ?? 110}`] : []));
  return L.join('\n');
}

export function showAccessLists(d: Device, name?: string): string {
  const L: string[] = [];
  for (const acl of Object.values(d.ios?.acls || {})) {
    if (name && acl.name !== name) continue;
    L.push(`${acl.type === 'standard' ? 'Standard' : 'Extended'} IP access list ${acl.name}`);
    for (const e of acl.entries) {
      if (e.remark !== undefined) continue;
      L.push(`    ${e.seq} ${entryText(acl, e)}${e.hits ? ` (${e.hits} match(es))` : ''}`);
    }
  }
  return L.join('\n');
}

/** one dynamic rule in "show ip nat statistics" */
function natMapping(d: Device, x: { acl: string; iface?: string; pool?: string }, n: number): string[] {
  const dyn = d.runtime.nat.filter((e) => !e.static);
  const p = x.pool ? d.ios!.nat.pools[x.pool] : undefined;
  if (!p) return [`[Id: ${n}] access-list ${x.acl} ${x.iface ? `interface ${x.iface}` : `pool ${x.pool}`} refcount ${dyn.length}`];
  const [a, b] = [ipToInt(p.start), ipToInt(p.end)];
  const used = new Set(dyn.map((e) => e.insideGlobal.split(':')[0]).filter((ip) => ipToInt(ip) >= a && ipToInt(ip) <= b));
  const all = b - a + 1;
  return [`[Id: ${n}] access-list ${x.acl} pool ${x.pool} refcount ${dyn.length}`, ` pool ${x.pool}: netmask ${p.mask ?? '255.255.255.0'}`, `        start ${p.start} end ${p.end}`, `        type generic, total addresses ${all}, allocated ${used.size} (${Math.round((used.size / all) * 100)}%), misses 0`];
}

export function showNat(d: Device, stats: boolean): string {
  const rt = d.runtime.nat;
  if (stats) {
    const inside = d.interfaces.filter((i) => i.nat === 'inside').map((i) => i.name);
    const outside = d.interfaces.filter((i) => i.nat === 'outside').map((i) => i.name);
    return [`Total translations: ${rt.length} (${rt.filter((e) => e.static).length} static, ${rt.filter((e) => !e.static).length} dynamic, ${rt.filter((e) => !e.static).length} extended)`, `Outside Interfaces: ${outside.join(', ')}`, `Inside Interfaces: ${inside.join(', ')}`, `Hits: ${d.runtime.natStat?.hits ?? 0}  Misses: ${d.runtime.natStat?.miss ?? 0}`, `Expired translations: ${d.runtime.natStat?.expired ?? 0}`, 'Dynamic mappings:', ...(d.ios?.nat.dynamics.length ? ['-- Inside Source', ...d.ios.nat.dynamics.flatMap((x, k) => natMapping(d, x, k + 1))] : []), ...(d.ios?.nat.outDynamics?.length ? ['-- Outside Source', ...d.ios.nat.outDynamics.flatMap((x, k) => natMapping(d, x, k + 1))] : [])].join('\n');
  }
  const L = [`${pad('Pro', 5)}${pad('Inside global', 22)}${pad('Inside local', 22)}${pad('Outside local', 22)}Outside global`];
  for (const s of d.ios?.nat.statics || []) {
    if (s.proto) {
      const e = { proto: s.proto, insideLocal: `${s.local}:${s.lport}`, insideGlobal: `${natGlobal(d, s) ?? '0.0.0.0'}:${s.gport}`, outsideLocal: '---', outsideGlobal: '---', static: true };
      const old = rt.find((x) => x.static && x.insideLocal === e.insideLocal && x.proto === e.proto);
      if (old) old.insideGlobal = e.insideGlobal;
      else rt.push(e);
    } else if (!rt.some((e) => e.static && e.insideLocal === s.local)) rt.push({ proto: '---', insideLocal: s.local, insideGlobal: s.global, outsideLocal: '---', outsideGlobal: '---', static: true });
  }
  for (const s of d.ios?.nat.outStatics ?? []) L.push(`${pad(s.proto ?? '---', 5)}${pad('---', 22)}${pad('---', 22)}${pad(s.local + (s.proto ? `:${s.lport}` : ''), 22)}${s.global}${s.proto ? `:${s.gport}` : ''}`);
  for (const e of rt) L.push(`${pad(e.proto, 5)}${pad(e.insideGlobal, 22)}${pad(e.insideLocal, 22)}${pad(e.outsideLocal, 22)}${e.outsideGlobal}`);
  return L.join('\n');
}

export function showDhcpPool(d: Device, name?: string): string {
  const L: string[] = [];
  for (const p of (d.ios?.dhcpPools || []).filter((x) => !name || x.name === name)) {
    const total = p.mask ? 2 ** (32 - maskToPrefix(p.mask)) - 2 : 0;
    const leased = d.runtime.leases.filter((l) => l.pool === p.name).length;
    L.push(`Pool ${p.name} :`, ` Utilization mark (high/low)    : 100 / 0`, ` Total addresses                : ${total}`, ` Leased addresses               : ${leased}`, ` Excluded addresses             : ${d.ios!.dhcpExcluded.length ? 'yes' : '0'}`, ` Network                        : ${p.network ?? 'not set'} / ${p.mask ?? ''}`, ` Default router                 : ${p.defaultRouter ?? 'not set'}`, ` DNS server                     : ${p.dns ?? 'not set'}`, '');
  }
  return L.join('\n');
}

export function showDhcpSnooping(d: Device, binding: boolean): string {
  const ios = d.ios!;
  if (binding) {
    const L = [`${pad('MacAddress', 20)}${pad('IpAddress', 17)}${pad('Lease(sec)', 12)}${pad('Type', 15)}${pad('VLAN', 6)}Interface`, '------------------  ---------------  ----------  -------------  ----  --------------------'];
    for (const b of d.runtime.snoopBindings) L.push(`${pad(b.mac.replace(/\./g, '').toUpperCase().match(/../g)!.join(':'), 20)}${pad(b.ip, 17)}${pad(86400, 12)}${pad('dhcp-snooping', 15)}${pad(b.vlan, 6)}${b.port}`);
    L.push(`Total number of bindings: ${d.runtime.snoopBindings.length}`);
    return L.join('\n');
  }
  const L = [`Switch DHCP snooping is ${ios.dhcpSnooping ? 'enabled' : 'disabled'}`, 'DHCP snooping is configured on following VLANs:', ios.dhcpSnoopingVlans.join(',') || 'none', `Insertion of option 82 is ${ios.extraLines.includes('no ip dhcp snooping information option') ? 'disabled' : 'enabled'}`, '', `${pad('Interface', 25)}${pad('Trusted', 12)}Rate limit (pps)`, '------------------------ ------- ----------------'];
  for (const i of d.interfaces) if (i.dhcpSnoopTrust) L.push(`${pad(i.name, 25)}${pad('yes', 12)}unlimited`);
  return L.join('\n');
}

export function showPortSecurity(topo: Topology, d: Device, ifn?: string): string {
  const st = getState(topo);
  if (ifn) {
    const i = findIface(d, ifn);
    if (!i) return '% Invalid interface';
    const ps = i.portSecurity;
    const s = st.up.get(key(d.id, i.name));
    return [
      `Port Security              : ${ps?.enabled ? 'Enabled' : 'Disabled'}`,
      `Port Status                : ${!ps?.enabled ? 'Secure-down' : s?.err ? 'Secure-shutdown' : s?.line ? 'Secure-up' : 'Secure-down'}`,
      `Violation Mode             : ${ps ? ps.violation[0].toUpperCase() + ps.violation.slice(1) : 'Shutdown'}`,
      `Aging Time                 : ${ps?.aging?.time ?? 0} mins`,
      `Aging Type                 : ${ps?.aging?.type === 'inactivity' ? 'Inactivity' : 'Absolute'}`,
      `SecureStatic Address Aging : ${ps?.aging?.static ? 'Enabled' : 'Disabled'}`,
      `Maximum MAC Addresses      : ${ps?.max ?? 1}`,
      `Total MAC Addresses        : ${(ps?.macs.length ?? 0) + (ps?.learned.length ?? 0)}`,
      `Configured MAC Addresses   : ${ps && !ps.sticky ? ps.macs.length : 0}`,
      `Sticky MAC Addresses       : ${ps?.sticky ? ps.macs.length : 0}`,
      `Last Source Address:Vlan   : ${ps?.last || ps?.learned.at(-1) || ps?.macs.at(-1) || '0000.0000.0000'}:${i.accessVlan ?? 1}`,
      `Security Violation Count   : ${ps?.violations ?? 0}`,
    ].join('\n');
  }
  const L = ['Secure Port  MaxSecureAddr  CurrentAddr  SecurityViolation  Security Action', '                (Count)       (Count)          (Count)', '---------------------------------------------------------------------------'];
  for (const i of d.interfaces) {
    const ps = i.portSecurity;
    if (!ps?.enabled) continue;
    L.push(`${lpad(shortIfName(i.name), 12)}${lpad(ps.max, 15)}${lpad(ps.macs.length + ps.learned.length, 13)}${lpad(ps.violations, 19)}${lpad(ps.violation[0].toUpperCase() + ps.violation.slice(1), 17)}`);
  }
  L.push('---------------------------------------------------------------------------');
  return L.join('\n');
}

export function showInventory(d: Device): string {
  const hw = hwOf(d);
  const m = hw && hwModel(hw.model);
  if (!hw || !m) return '% Inventory is not available on this device';
  const sn = (s: string) => 'NLB' + (parseInt(d.interfaces[0]?.mac.replace(/\W/g, '').slice(-6) || '0', 16) + s.length * 97).toString().padStart(8, '0');
  const L = [`NAME: "${m.name}", DESCR: "${m.name} chassis (${m.series}) - PacketShala simulated"`, `PID: ${m.id}, VID: V01, SN: ${sn(m.id)}`, ''];
  for (const s of m.slots) {
    const id = hw.modules[s.id];
    const mod = id && hwModule(id);
    if (!mod) continue;
    L.push(`NAME: "${s.label} (slot ${s.id})", DESCR: "${mod.description}"`, `PID: ${mod.id}, VID: V01, SN: ${sn(s.id + mod.id)}`, '');
  }
  return L.join('\n');
}

export function costOfIf(i: Iface) {
  return ospfCost(i);
}

export { isHostType, isSwitchType };

// ---------------------------------------------------------------------------
// show ip interface [<if>], show interfaces description, show protocols, show spanning-tree summary
// ---------------------------------------------------------------------------
export function showIpInterface(topo: Topology, d: Device, only?: string): string {
  const st = getState(topo);
  const list = (only ? d.interfaces.filter((i) => i.name === only) : ifOrder(d)).filter((i) => !(isSwitchType(d.type) && i.switchport && i.kind !== 'vlan'));
  if (only && !list.length) return '% Invalid input detected (no routed interface with that name)';
  const cef = !d.ios?.extraLines.includes('no ip cef');
  const out: string[] = [];
  for (const i of list) {
    const s = ifStatusText(st, d, i);
    out.push(`${i.name} is ${s.status}, line protocol is ${s.proto}`);
    if (!i.ip || !i.mask) {
      out.push(i.dhcpClient ? '  Internet address will be negotiated using DHCP' : '  Internet protocol processing disabled');
      continue;
    }
    out.push(`  Internet address is ${i.ip}/${maskToPrefix(i.mask)}`, '  Broadcast address is 255.255.255.255', `  Address determined by ${i.dhcpClient ? 'DHCP' : 'setup command'}`, `  MTU is ${i.ipMtu ?? i.ifMtu ?? 1500} bytes`);
    out.push(i.helpers?.length ? `  Helper address${i.helpers.length > 1 ? 'es are' : ' is'} ${i.helpers.join(', ')}` : '  Helper address is not set');
    out.push(`  Directed broadcast forwarding is ${i.directedBroadcast ? 'enabled' : 'disabled'}`);
    for (const x of i.secondary ?? []) out.push(`  Secondary address ${x.ip}/${maskToPrefix(x.mask)}`);
    out.push(`  Outgoing access list is ${i.aclOut ?? 'not set'}`, `  Inbound  access list is ${i.aclIn ?? 'not set'}`);
    out.push(`  Proxy ARP is ${i.noProxyArp ? 'disabled' : 'enabled'}`, '  Local Proxy ARP is disabled', '  Security level is default', `  Split horizon is ${i.noSplitHorizon ? 'disabled' : 'enabled'}`);
    out.push(`  ICMP redirects are ${i.noRedirects ? 'never' : 'always'} sent`, `  ICMP unreachables are ${i.noUnreach ? 'never' : 'always'} sent`, '  ICMP mask replies are never sent');
    if (i.urpf) out.push(`  IP verify source reachable-via ${i.urpf.toUpperCase()}`);
    out.push('  IP fast switching is enabled', `  IP CEF switching is ${cef ? 'enabled' : 'disabled'}`);
    if (i.nat) out.push(`  Network address translation is enabled, interface in domain ${i.nat}`);
  }
  return out.join('\n');
}

export function showIfDescription(topo: Topology, d: Device, only?: string): string {
  const st = getState(topo);
  const L = [`${pad('Interface', 31)}${pad('Status', 15)}${pad('Protocol', 9)}Description`];
  for (const i of ifOrder(d)) {
    if (only && i.name !== only) continue;
    const s = ifStatusText(st, d, i);
    L.push(`${pad(shortIfName(i.name), 31)}${pad(s.status === 'administratively down' ? 'admin down' : s.status, 15)}${pad(s.proto, 9)}${i.description ?? ''}`.trimEnd());
  }
  return L.join('\n');
}

export function showProtocols(topo: Topology, d: Device): string {
  const st = getState(topo);
  const L = ['Global values:', `  Internet Protocol routing is ${d.type === 'switch' || (d.type === 'l3switch' && !d.ios?.ipRouting) ? 'disabled' : 'enabled'}`];
  for (const i of ifOrder(d)) {
    const s = ifStatusText(st, d, i);
    L.push(`${i.name} is ${s.status}, line protocol is ${s.proto}`);
    if (i.ip && i.mask) L.push(`  Internet address is ${i.ip}/${maskToPrefix(i.mask)}`);
  }
  return L.join('\n');
}

export function showStpSummary(topo: Topology, d: Device): string {
  const st = getState(topo);
  const ios = d.ios!;
  const rows: { v: string; blk: number; lis: number; lrn: number; fwd: number }[] = [];
  const rootFor: string[] = [];
  const mst = isMst(d);
  for (const { name, info } of stpGroups(st, d)) {
    const b = info.bridges.get(d.id)!;
    if (b.rootDev === d.id) rootFor.push(name);
    const n = (s: string) => b.ports.filter((p) => p.state === s).length;
    rows.push({ v: name, blk: n('BLK'), lis: n('LIS'), lrn: n('LRN'), fwd: n('FWD') });
  }
  const on = (l: string) => (ios.extraLines.includes(l) ? 'enabled' : 'disabled');
  const on2 = ios.extraLines.includes('spanning-tree pathcost method long');
  const L = [
    `Switch is in ${ios.stpMode} mode${mst ? ' (IEEE Standard)' : ''}`,
    `Root bridge for: ${rootFor.length ? rootFor.join(', ') : 'none'}`,
    'Extended system ID                      is enabled',
    `Portfast Default                        is ${on('spanning-tree portfast default')}`,
    `PortFast BPDU Guard Default             is ${on('spanning-tree portfast bpduguard default')}`,
    'Portfast BPDU Filter Default            is disabled',
    `Loopguard Default                       is ${on('spanning-tree loopguard default')}`,
    'EtherChannel misconfig guard            is enabled',
    `UplinkFast                              is ${on('spanning-tree uplinkfast')}`,
    `BackboneFast                            is ${on('spanning-tree backbonefast')}`,
    `Configured Pathcost method used is ${on2 ? 'long' : 'short'}${mst && !on2 ? ' (Operational value is long)' : ''}`,
    '',
    'Name                   Blocking Listening Learning Forwarding STP Active',
    '---------------------- -------- --------- -------- ---------- ----------',
  ];
  const row = (n: string, r: { blk: number; lis: number; lrn: number; fwd: number }) => `${pad(n, 23)}${lpad(r.blk, 8)}${lpad(r.lis, 10)}${lpad(r.lrn, 9)}${lpad(r.fwd, 11)}${lpad(r.blk + r.lis + r.lrn + r.fwd, 11)}`;
  for (const r of rows) L.push(row(r.v, r));
  L.push('---------------------- -------- --------- -------- ---------- ----------');
  const sum = (k: 'blk' | 'lis' | 'lrn' | 'fwd') => rows.reduce((s, r) => s + r[k], 0);
  L.push(row(`${rows.length} ${mst ? 'mst' : 'vlan'}${rows.length === 1 ? '' : 's'}`, { blk: sum('blk'), lis: sum('lis'), lrn: sum('lrn'), fwd: sum('fwd') }));
  return L.join('\n');
}
