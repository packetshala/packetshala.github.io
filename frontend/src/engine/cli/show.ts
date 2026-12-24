import { tunnelText } from './vpn';
import { natGlobal } from '../sim';
import { eigrpDelay } from '../eigrp';
import { hwModel, hwModule, hwOf } from '../hardware';
import type { Device, Iface, Topology } from '../types';
import { getState, ospfCost, type DerivedState, type Route } from '../compute';
import { findIface, isHostType, isL3Iface, isSwitchType, shortIfName, template } from '../devices';
import { ipToInt, maskToPrefix, networkOf, vlanListToString } from '../ip';
import { entryText } from '../acl';
import { farEnds, key } from '../l2';
import { ntpStatus } from '../services';
import { isFiberCable } from '../cables';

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
  for (const i of d.interfaces) {
    const s = ifStatusText(st, d, i);
    out.push(`${pad(i.name, 23)}${pad(i.ip || 'unassigned', 16)}${i.ip ? 'YES' : 'YES'} ${pad(i.ip ? (i.dhcpClient ? 'DHCP' : 'manual') : 'unset', 7)}${pad(s.status, 22)}${s.proto}`);
  }
  return out.join('\n');
}

function hwText(i: Iface) {
  if (i.kind === 'serial') return 'Hardware is HD64570';
  if (i.kind === 'loopback') return 'Hardware is Loopback';
  if (i.kind === 'tunnel') return 'Hardware is Tunnel';
  if (i.kind === 'vlan') return `Hardware is EtherSVI, address is ${i.mac} (bia ${i.mac})`;
  if (i.kind === 'portchannel') return `Hardware is EtherChannel, address is ${i.mac} (bia ${i.mac})`;
  const t = i.bandwidth >= 1000000 ? 'Gigabit Ethernet' : 'Fast Ethernet';
  return `Hardware is ${t}, address is ${i.mac} (bia ${i.mac})`;
}

export function showInterfaces(topo: Topology, d: Device, only?: string): string {
  const st = getState(topo);
  const list = only ? d.interfaces.filter((i) => i.name === only) : d.interfaces;
  if (only && !list.length) return '% Invalid input detected (no such interface)';
  const out: string[] = [];
  for (const i of list) {
    const s = ifStatusText(st, d, i);
    const err = st.up.get(key(d.id, i.name))?.err;
    out.push(`${i.name} is ${err ? 'down' : s.status}, line protocol is ${s.proto}${err ? ' (err-disabled)' : i.kind === 'tunnel' ? '' : s.proto === 'up' ? ' (connected)' : ' (notconnect)'}`);
    out.push(`  ${hwText(i)}`);
    if (i.description) out.push(`  Description: ${i.description}`);
    if (i.ip) out.push(`  Internet address is ${i.ip}/${maskToPrefix(i.mask!)}`);
    out.push(`  MTU ${i.kind === 'tunnel' ? 17916 : 1500} bytes, BW ${i.bandwidth} Kbit/sec, DLY ${eigrpDelay(i)} usec,`);
    out.push('     reliability 255/255, txload 1/255, rxload 1/255');
    if (i.kind === 'subif') out.push(`  Encapsulation 802.1Q Virtual LAN, Vlan ID  ${i.encapVlan ?? 'not set'}`);
    else if (i.kind === 'serial' && i.encap === 'ppp') out.push(s.proto === 'up' ? '  Encapsulation PPP, LCP Open\n  Open: IPCP, CDPCP, loopback not set\n  Keepalive set (10 sec)' : '  Encapsulation PPP, LCP Closed, loopback not set\n  Keepalive set (10 sec)');
    else if (i.kind === 'serial') out.push('  Encapsulation HDLC, loopback not set, keepalive set (10 sec)');
    else if (i.kind === 'tunnel') out.push(...tunnelText(topo, d, i));
    else out.push('  Encapsulation ARPA, loopback not set');
    if (i.kind === 'eth') {
      const p = st.phy.get(key(d.id, i.name));
      const set = (v: string | undefined) => (v && v !== 'auto' ? v : undefined);
      const dup = p ? (p.duplex === 'half' ? 'Half-duplex' : 'Full-duplex') : set(i.duplexSetting) ? `${i.duplexSetting === 'half' ? 'Half' : 'Full'}-duplex` : 'Auto-duplex';
      const sp = p ? `${p.speed}Mb/s` : set(i.speedSetting) ? `${i.speedSetting}Mb/s` : 'Auto-speed';
      out.push(`  ${dup}, ${sp}, media type is ${mediaOf(topo, d, i)}`);
    }
    if (i.kind !== 'tunnel') out.push('  ARP type: ARPA, ARP Timeout 04:00:00');
    out.push('  Last input 00:00:01, output 00:00:01, output hang never');
    out.push('  5 minute input rate 0 bits/sec, 0 packets/sec');
    const n = d.runtime.ctr?.[i.name] ?? { in: 0, out: 0, crc: 0, late: 0, coll: 0, lost: 0 };
    out.push(`     ${n.in} packets input`);
    if (i.kind === 'eth' || i.kind === 'serial') out.push('     0 runts, 0 giants, 0 throttles', `     ${n.crc} input errors, ${n.crc} CRC, 0 frame, 0 overrun, 0 ignored`);
    out.push(`     ${n.out} packets output`);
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

export function showIfStatus(topo: Topology, d: Device): string {
  const st = getState(topo);
  const out = [`${pad('Port', 10)}${pad('Name', 19)}${pad('Status', 13)}${pad('Vlan', 11)}${pad('Duplex', 8)}${pad('Speed', 7)}Type`];
  for (const i of d.interfaces) {
    if (!i.switchport && i.kind !== 'eth') continue;
    if (i.kind === 'vlan') continue;
    const s = st.up.get(key(d.id, i.name));
    let status = i.shutdown ? 'disabled' : s?.err ? 'err-disabled' : s?.line ? 'connected' : 'notconnect';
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
    'Protected: false',
  ].join('\n');
}

export function showIfTrunk(topo: Topology, d: Device): string {
  const st = getState(topo);
  const trunks = (st.l2Ports.get(d.id) || []).filter((p) => st.oper.get(key(d.id, p))?.mode === 'trunk' && st.up.get(key(d.id, p))?.line);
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

export function showVlanBrief(topo: Topology, d: Device): string {
  if (!d.ios) return '';
  const st = getState(topo);
  const L = [`${pad('VLAN', 5)}${pad('Name', 33)}${pad('Status', 10)}Ports`, '---- -------------------------------- --------- -------------------------------'];
  const vlans = Object.entries(d.ios.vlans).map(([v, i]) => [Number(v), i] as const).sort((a, b) => a[0] - b[0]);
  for (const [v, info] of vlans) {
    const ports = d.interfaces
      .filter((i) => i.switchport && i.kind !== 'vlan' && st.oper.get(key(d.id, i.name))?.mode === 'access' && ((i.accessVlan ?? 1) === v || i.voiceVlan === v) && !st.bundle.has(key(d.id, i.name)))
      .map((i) => shortIfName(i.name));
    const chunks: string[] = [];
    for (let k = 0; k < ports.length; k += 4) chunks.push(ports.slice(k, k + 4).join(', '));
    L.push(`${pad(v, 5)}${pad(info.name, 33)}${pad(info.shutdown ? 'act/lshut' : 'active', 10)}${chunks[0] || ''}`);
    for (const c of chunks.slice(1)) L.push(`${' '.repeat(48)}${c}`);
  }
  L.push(`${pad(1002, 5)}${pad('fddi-default', 33)}act/unsup`, `${pad(1003, 5)}${pad('token-ring-default', 33)}act/unsup`, `${pad(1004, 5)}${pad('fddinet-default', 33)}act/unsup`, `${pad(1005, 5)}${pad('trnet-default', 33)}act/unsup`);
  return L.join('\n');
}

export function showMacTable(topo: Topology, d: Device): string {
  const st = getState(topo);
  const L = ['          Mac Address Table', '-------------------------------------------', '', `${pad('Vlan', 8)}${pad('Mac Address', 18)}${pad('Type', 12)}Ports`, `${pad('----', 8)}${pad('-----------', 18)}${pad('--------', 12)}-----`];
  const rows = [...d.runtime.mac].filter((m) => st.up.get(key(d.id, m.port))?.line).sort((a, b) => a.vlan - b.vlan || (a.mac < b.mac ? -1 : 1));
  for (const i of d.interfaces) for (const m of i.portSecurity?.macs || []) if (!rows.some((r) => r.mac === m)) rows.push({ vlan: i.accessVlan ?? 1, mac: m, port: i.name });
  for (const m of rows) L.push(`${lpad(m.vlan, 4)}    ${pad(m.mac, 18)}${pad('DYNAMIC', 12)}${shortIfName(m.port)}`);
  return L.join('\n');
}

function classful(prefix: string): { net: string; bits: number } {
  const f = Number(prefix.split('.')[0]);
  const bits = f < 128 ? 8 : f < 192 ? 16 : 24;
  const mask = bits === 8 ? '255.0.0.0' : bits === 16 ? '255.255.0.0' : '255.255.255.0';
  return { net: networkOf(prefix, mask), bits };
}

function routeLine(r: Route): string[] {
  const code = pad(r.code === 'O IA' ? 'O IA' : r.code, 8);
  const p = `${r.prefix}/${maskToPrefix(r.mask)}`;
  if (r.code === 'C' || r.code === 'L') return [`${code}${p} is directly connected, ${r.nh[0].iface}`];
  const out: string[] = [];
  r.nh.forEach((h, idx) => {
    const lead = idx === 0 ? `${code}${p} [${r.ad}/${r.metric}] ` : `${' '.repeat(8 + p.length)} [${r.ad}/${r.metric}] `;
    if (h.iface === 'Null0' && !r.code.startsWith('S')) out.push(`${code}${p} is a summary, 00:00:12, Null0`);
    else if (r.code.startsWith('B') && h.ip) out.push(`${lead}via ${h.ip}, 00:18:42`);
    else if (h.ip && h.iface && /^[ODR]/.test(r.code)) out.push(`${lead}via ${h.ip}, 00:00:12, ${h.iface}`);
    else if (h.ip && h.iface) out.push(`${code}${p} [${r.ad}/0] via ${h.ip}, ${h.iface}`);
    else if (h.ip) out.push(`${lead}via ${h.ip}`);
    else out.push(`${code}${p} is directly connected, ${h.iface}`);
  });
  return out;
}

export function showIpRoute(topo: Topology, d: Device, filter?: string): string {
  const st = getState(topo);
  const routes = st.routes.get(d.id);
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
  const def = routes.find((r) => r.prefix === '0.0.0.0' && r.mask === '0.0.0.0');
  L.push(def ? `Gateway of last resort is ${def.nh[0].ip ?? '0.0.0.0'} to network 0.0.0.0` : 'Gateway of last resort is not set', '');
  let list = routes.filter((r) => !(r.prefix === '0.0.0.0' && r.mask === '0.0.0.0'));
  if (filter === 'connected') list = list.filter((r) => r.code === 'C' || r.code === 'L');
  if (filter === 'static') list = list.filter((r) => r.code.startsWith('S'));
  if (filter === 'ospf') list = list.filter((r) => r.code.startsWith('O'));
  if (filter === 'eigrp') list = list.filter((r) => r.code.startsWith('D'));
  if (filter === 'rip') list = list.filter((r) => r.code.startsWith('R'));
  if (filter === 'bgp') list = list.filter((r) => r.code.startsWith('B'));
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
    for (const r of rs) L.push(...routeLine(r));
  }
  if (def && (!filter || (filter === 'static' && def.code.startsWith('S')) || (filter === 'ospf' && def.code.startsWith('O')) || (filter === 'eigrp' && def.code.startsWith('D')) || (filter === 'rip' && def.code.startsWith('R')) || (filter === 'bgp' && def.code.startsWith('B')))) L.push(...routeLine(def).map((l) => l.replace('0.0.0.0/0', '0.0.0.0/0')));
  return L.join('\n');
}

export function showArp(topo: Topology, d: Device): string {
  const st = getState(topo);
  const L = [`${pad('Protocol', 10)}${pad('Address', 17)}${pad('Age (min)', 11)}${pad('Hardware Addr', 16)}${pad('Type', 7)}Interface`];
  const rows: [string, string, string, string][] = [];
  for (const i of d.interfaces) if (i.ip && st.up.get(key(d.id, i.name))?.proto && isL3Iface(d, i)) rows.push([i.ip, '-', i.mac, i.name]);
  for (const a of d.runtime.arp) if (!rows.some((r) => r[0] === a.ip)) rows.push([a.ip, '0', a.mac, a.iface]);
  rows.sort((a, b) => ipToInt(a[0]) - ipToInt(b[0]));
  for (const r of rows) L.push(`${pad('Internet', 10)}${pad(r[0], 17)}${lpad(r[1], 9)}  ${pad(r[2], 16)}${pad('ARPA', 7)}${r[3]}`);
  return L.join('\n');
}

export function cdpNeighbors(topo: Topology, d: Device, lldp = false) {
  const st = getState(topo);
  const out: { dev: Device; local: string; remote: string; remoteIf: Iface }[] = [];
  const speaks = (x: Device) => (lldp ? x.ios?.lldpRun : x.ios?.cdpRun ?? false) || (x.type === 'ap' && !lldp) || (x.type === 'ipphone' && (!lldp || x.hw?.model === 'CP-8841'));
  if (!speaks(d)) return null;
  for (const i of d.interfaces) {
    if (!st.up.get(key(d.id, i.name))?.line || i.cdp === false) continue;
    // a hub repeats CDP frames too: every device behind it is a neighbor
    for (const e of farEnds(topo, st, d.id, i.name)) {
      if (e.wan || !speaks(e.dev) || e.iface.cdp === false || (e.dev.type === 'ipphone' && e.iface.name === 'PC')) continue;
      out.push({ dev: e.dev, local: i.name, remote: e.iface.name, remoteIf: e.iface });
    }
  }
  return out;
}

function capCode(x: Device) {
  return x.type === 'router' || x.type === 'firewall' ? 'R' : x.type === 'l3switch' ? 'R S' : x.type === 'ap' ? 'T' : x.type === 'ipphone' ? 'H P' : 'S';
}
function cdpIf(n: string) {
  return shortIfName(n).replace(/^Gi/, 'Gig ').replace(/^Fa/, 'Fas ').replace(/^Se/, 'Ser ');
}

/** IP phones announce themselves with SEP + MAC address and "Port 1" */
const cdpName = (x: Device) => (x.type === 'ipphone' ? `SEP${x.interfaces[0].mac.replace(/\./g, '').toUpperCase()}` : x.name);
const cdpPort = (x: Device, n: string) => (x.type === 'ipphone' ? (n === 'PC' ? 'Port 2' : 'Port 1') : n);

export function showCdp(topo: Topology, d: Device, detail: boolean, lldp = false): string {
  const st = getState(topo);
  const n = cdpNeighbors(topo, d, lldp);
  if (!n) return lldp ? '% LLDP is not enabled' : '% CDP is not enabled';
  if (detail) {
    return n
      .map((x) => {
        const ip = x.dev.interfaces.find((i) => i.ip && i.name === x.remote)?.ip || x.dev.interfaces.find((i) => i.ip)?.ip;
        return [
          '-------------------------',
          `Device ID: ${cdpName(x.dev)}`,
          'Entry address(es):',
          ip ? `  IP address: ${ip}` : '',
          `Platform: ${x.dev.model},  Capabilities: ${x.dev.type === 'router' ? 'Router' : x.dev.type === 'ipphone' ? 'Host Phone' : 'Switch'}`,
          `Interface: ${x.local},  Port ID (outgoing port): ${cdpPort(x.dev, x.remote)}`,
          'Holdtime: 171 sec',
          '',
          'Version :',
          'PacketShala simulated IOS-style software',
          '',
          x.dev.type === 'ipphone' ? (st.voice.has(x.dev.id) ? `Voice VLAN: ${st.voice.get(x.dev.id)}` : '') : `Native VLAN: ${x.remoteIf.nativeVlan ?? 1}`,
          'Duplex: full',
        ]
          .filter((l) => l !== '')
          .join('\n');
      })
      .join('\n\n');
  }
  if (lldp) {
    const L = ['Capability codes:', '    (R) Router, (B) Bridge, (T) Telephone, (C) DOCSIS Cable Device', '    (W) WLAN Access Point, (P) Repeater, (S) Station, (O) Other', '', `${pad('Device ID', 21)}${pad('Local Intf', 15)}${pad('Hold-time', 11)}${pad('Capability', 15)}Port ID`];
    for (const x of n) L.push(`${pad(cdpName(x.dev), 21)}${pad(shortIfName(x.local), 15)}${pad(120, 11)}${pad(x.dev.type === 'router' ? 'R' : x.dev.type === 'ipphone' ? 'B,T' : 'B', 15)}${shortIfName(cdpPort(x.dev, x.remote))}`);
    L.push('', `Total entries displayed: ${n.length}`);
    return L.join('\n');
  }
  const L = ['Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge', '                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone', `${pad('Device ID', 13)}${pad('Local Intrfce', 16)}${pad('Holdtme', 11)}${pad('Capability', 13)}${pad('Platform', 12)}Port ID`];
  for (const x of n) L.push(`${pad(cdpName(x.dev), x.dev.type === 'ipphone' ? 17 : 13)}${pad(cdpIf(x.local), x.dev.type === 'ipphone' ? 12 : 16)}${pad(165, 11)}${pad(capCode(x.dev), 13)}${pad(x.dev.type === 'router' ? 'ISR4300' : x.dev.type === 'l3switch' ? '3650' : x.dev.type === 'ap' ? 'AIR-AP' : x.dev.type === 'ipphone' ? 'IP Phone' : '2960', 12)}${cdpIf(cdpPort(x.dev, x.remote))}`);
  return L.join('\n');
}

export function showSpanningTree(topo: Topology, d: Device, vlanFilter?: number): string {
  const st = getState(topo);
  const out: string[] = [];
  for (const [v, info] of [...st.stp.entries()].sort((a, b) => a[0] - b[0])) {
    if (vlanFilter !== undefined && v !== vlanFilter) continue;
    const b = info.bridges.get(d.id);
    if (!b || !b.ports.length) continue;
    const root = info.bridges.get(b.rootDev)!;
    const isRoot = b.rootDev === d.id;
    out.push(`VLAN${String(v).padStart(4, '0')}`, `  Spanning tree enabled protocol ${d.ios?.stpMode === 'rapid-pvst' ? 'rstp' : 'ieee'}`);
    out.push(`  Root ID    Priority    ${root.prio}`, `             Address     ${root.mac}`);
    if (isRoot) out.push('             This bridge is the root');
    else {
      const rp = b.ports.find((p) => p.role === 'Root');
      out.push(`             Cost        ${b.rootCost}`, `             Port        ${rp?.num ?? '-'}(${b.rootPort})`);
    }
    out.push('             Hello Time  2 sec  Max Age 20 sec  Forward Delay 15 sec', '');
    out.push(`  Bridge ID  Priority    ${b.prio}  (priority ${b.prio - v} sys-id-ext ${v})`, `             Address     ${b.mac}`, '             Hello Time  2 sec  Max Age 20 sec  Forward Delay 15 sec', '             Aging Time  20', '');
    out.push(`${pad('Interface', 17)}${pad('Role', 5)}${pad('Sts', 4)}${pad('Cost', 10)}${pad('Prio.Nbr', 9)}Type`, '---------------- ---- --- --------- -------- --------------------------------');
    for (const p of [...b.ports].sort((a, c) => a.num - c.num)) {
      out.push(`${pad(shortIfName(p.port), 17)}${pad(p.role, 5)}${pad(p.state, 4)}${pad(p.cost, 10)}${pad(`${p.prio}.${p.num}`, 9)}${p.inconsistent ? `P2p *${p.why ?? 'PVID_Inc'}` : p.edge ? 'P2p Edge' : 'P2p'}`);
    }
    out.push('');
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

export function showOspfNeighbor(topo: Topology, d: Device): string {
  const st = getState(topo);
  const od = st.ospf.get(d.id);
  if (!od) return '';
  const L = [`${pad('Neighbor ID', 16)}${pad('Pri', 6)}${pad('State', 16)}${pad('Dead Time', 12)}${pad('Address', 16)}Interface`];
  for (const n of od.nbrs) L.push(`${pad(n.rid, 16)}${pad(n.prio, 6)}${pad(n.state, 16)}${pad('00:00:3' + (n.rid.length % 10), 12)}${pad(n.ip, 16)}${n.iface}`);
  (od.vlinks || []).forEach((v, k) => {
    if (v.up) L.push(`${pad(v.rid, 16)}${pad(0, 6)}${pad('FULL/  -', 16)}${pad('   -', 12)}${pad(v.nh?.[0]?.ip ?? '-', 16)}OSPF_VL${k}`);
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

export function showNat(d: Device, stats: boolean): string {
  const rt = d.runtime.nat;
  if (stats) {
    const inside = d.interfaces.filter((i) => i.nat === 'inside').map((i) => i.name);
    const outside = d.interfaces.filter((i) => i.nat === 'outside').map((i) => i.name);
    return [`Total translations: ${rt.length} (${rt.filter((e) => e.static).length} static, ${rt.filter((e) => !e.static).length} dynamic, ${rt.filter((e) => !e.static).length} extended)`, `Outside Interfaces: ${outside.join(', ')}`, `Inside Interfaces: ${inside.join(', ')}`, `Hits: ${rt.length * 5}  Misses: 0`].join('\n');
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
  for (const e of rt) L.push(`${pad(e.proto, 5)}${pad(e.insideGlobal, 22)}${pad(e.insideLocal, 22)}${pad(e.outsideLocal, 22)}${e.outsideGlobal}`);
  return L.join('\n');
}

export function showDhcpBinding(d: Device): string {
  const L = ['IP address       Client-ID/              Lease expiration        Type', '                 Hardware address'];
  for (const l of d.runtime.leases) L.push(`${pad(l.ip, 17)}${pad(l.mac, 24)}${pad('--', 24)}Automatic`);
  return L.join('\n');
}

export function showDhcpPool(d: Device): string {
  const L: string[] = [];
  for (const p of d.ios?.dhcpPools || []) {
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
    for (const b of d.runtime.snoopBindings) L.push(`${pad(b.mac, 20)}${pad(b.ip, 17)}${pad(86400, 12)}${pad('dhcp-snooping', 15)}${pad(b.vlan, 6)}${b.port}`);
    L.push(`Total number of bindings: ${d.runtime.snoopBindings.length}`);
    return L.join('\n');
  }
  const L = [`Switch DHCP snooping is ${ios.dhcpSnooping ? 'enabled' : 'disabled'}`, 'DHCP snooping is configured on following VLANs:', ios.dhcpSnoopingVlans.join(',') || 'none', 'Insertion of option 82 is enabled', '', `${pad('Interface', 25)}${pad('Trusted', 12)}Rate limit (pps)`, '------------------------ ------- ----------------'];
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
      'Aging Time                 : 0 mins',
      'Aging Type                 : Absolute',
      'SecureStatic Address Aging : Disabled',
      `Maximum MAC Addresses      : ${ps?.max ?? 1}`,
      `Total MAC Addresses        : ${(ps?.macs.length ?? 0) + (ps?.learned.length ?? 0)}`,
      `Configured MAC Addresses   : ${ps && !ps.sticky ? ps.macs.length : 0}`,
      `Sticky MAC Addresses       : ${ps?.sticky ? ps.macs.length : 0}`,
      `Last Source Address:Vlan   : ${(ps?.learned.at(-1) || ps?.macs.at(-1) || '0000.0000.0000')}:${i.accessVlan ?? 1}`,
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

export function showVersion(d: Device, uptimeMin: number): string {
  const t = template(d.type);
  const counts = new Map<string, number>();
  for (const i of d.interfaces) {
    if (i.kind === 'eth') {
      const k = i.bandwidth >= 1000000 ? 'Gigabit Ethernet' : 'FastEthernet';
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    if (i.kind === 'serial') counts.set('Serial', (counts.get('Serial') || 0) + 1);
  }
  return [
    'PacketShala IOS-style Software, Version 1.0 (logical simulation - NOT Cisco IOS)',
    'This device is simulated by PacketShala. Output formats follow Cisco IOS for practice.',
    '',
    `ROM: PacketShala Bootstrap`,
    `${d.name} uptime is ${Math.floor(uptimeMin / 60)} hours, ${uptimeMin % 60} minutes`,
    'System returned to ROM by power-on',
    'System image file is "packetshala:sim-universalk9.bin"',
    '',
    `${d.model} processor with 524288K bytes of memory.`,
    ...[...counts.entries()].map(([k, v]) => `${v} ${k} interface${v > 1 ? 's' : ''}`),
    '',
    `Base ethernet MAC Address : ${d.interfaces[0].mac}`,
    'Configuration register is 0x2102',
  ].join('\n');
}

export function showNtp(topo: Topology, d: Device, assoc: boolean): string {
  const r = ntpStatus(topo, d.id);
  if (assoc) {
    const L = ['address         ref clock       st   when     poll    reach  delay          offset            disp'];
    for (const s of d.ios?.ntpServers || []) L.push(`${r.synced && r.server === s ? '*~' : ' ~'}${pad(s, 16)}${pad(r.synced ? '127.127.1.1' : '.INIT.', 16)}${pad(r.synced ? 1 : 16, 5)}${pad(12, 9)}${pad(64, 8)}${pad(r.synced ? 377 : 0, 7)}0.00           0.00              0.12`);
    L.push(' * sys.peer, # selected, + candidate, - outlyer, x falseticker, ~ configured');
    return L.join('\n');
  }
  if (r.synced) return `Clock is synchronized, stratum 2, reference is ${r.server}\nnominal freq is 250.0000 Hz, actual freq is 249.9990 Hz, precision is 2**24`;
  return `Clock is unsynchronized, stratum 16, no reference clock${r.reason ? `\n(simulator: ${r.reason})` : ''}`;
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
  const list = (only ? d.interfaces.filter((i) => i.name === only) : d.interfaces).filter((i) => !(isSwitchType(d.type) && i.switchport && i.kind !== 'vlan'));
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
    out.push(`  Internet address is ${i.ip}/${maskToPrefix(i.mask)}`, '  Broadcast address is 255.255.255.255', `  Address determined by ${i.dhcpClient ? 'DHCP' : 'setup command'}`, `  MTU is ${i.ipMtu ?? 1500} bytes`);
    out.push(i.helpers?.length ? `  Helper address${i.helpers.length > 1 ? 'es are' : ' is'} ${i.helpers.join(', ')}` : '  Helper address is not set');
    out.push('  Directed broadcast forwarding is disabled');
    out.push(`  Outgoing access list is ${i.aclOut ?? 'not set'}`, `  Inbound  access list is ${i.aclIn ?? 'not set'}`);
    out.push('  Proxy ARP is enabled', '  Local Proxy ARP is disabled', '  Security level is default', '  Split horizon is enabled');
    out.push('  ICMP redirects are always sent', '  ICMP unreachables are always sent', '  ICMP mask replies are never sent');
    out.push('  IP fast switching is enabled', `  IP CEF switching is ${cef ? 'enabled' : 'disabled'}`);
    if (i.nat) out.push(`  Network address translation is enabled, interface in domain ${i.nat}`);
  }
  return out.join('\n');
}

export function showIfDescription(topo: Topology, d: Device): string {
  const st = getState(topo);
  const L = [`${pad('Interface', 31)}${pad('Status', 15)}${pad('Protocol', 9)}Description`];
  for (const i of d.interfaces) {
    const s = ifStatusText(st, d, i);
    L.push(`${pad(shortIfName(i.name), 31)}${pad(s.status === 'administratively down' ? 'admin down' : s.status, 15)}${pad(s.proto, 9)}${i.description ?? ''}`.trimEnd());
  }
  return L.join('\n');
}

export function showProtocols(topo: Topology, d: Device): string {
  const st = getState(topo);
  const L = ['Global values:', `  Internet Protocol routing is ${d.type === 'switch' || (d.type === 'l3switch' && !d.ios?.ipRouting) ? 'disabled' : 'enabled'}`];
  for (const i of d.interfaces) {
    const s = ifStatusText(st, d, i);
    L.push(`${i.name} is ${s.status}, line protocol is ${s.proto}`);
    if (i.ip && i.mask) L.push(`  Internet address is ${i.ip}/${maskToPrefix(i.mask)}`);
  }
  return L.join('\n');
}

export function showStpSummary(topo: Topology, d: Device): string {
  const st = getState(topo);
  const ios = d.ios!;
  const rows: { v: number; blk: number; fwd: number }[] = [];
  const rootFor: number[] = [];
  for (const [v, sv] of [...st.stp].sort((a, b) => a[0] - b[0])) {
    const b = sv.bridges.get(d.id);
    if (!b) continue;
    if (b.rootDev === d.id) rootFor.push(v);
    rows.push({ v, blk: b.ports.filter((p) => p.state === 'BLK').length, fwd: b.ports.filter((p) => p.state === 'FWD').length });
  }
  const vl = (v: number) => `VLAN${String(v).padStart(4, '0')}`;
  const L = [
    `Switch is in ${ios.stpMode} mode`,
    `Root bridge for: ${rootFor.length ? rootFor.map(vl).join(', ') : 'none'}`,
    'Extended system ID                      is enabled',
    `Portfast Default                        is ${ios.extraLines.includes('spanning-tree portfast default') ? 'enabled' : 'disabled'}`,
    `PortFast BPDU Guard Default             is ${ios.extraLines.includes('spanning-tree portfast bpduguard default') ? 'enabled' : 'disabled'}`,
    'Portfast BPDU Filter Default            is disabled',
    'Loopguard Default                       is disabled',
    'EtherChannel misconfig guard            is enabled',
    'UplinkFast                              is disabled',
    'BackboneFast                            is disabled',
    'Pathcost method used                    is short',
    '',
    'Name                   Blocking Listening Learning Forwarding STP Active',
    '---------------------- -------- --------- -------- ---------- ----------',
  ];
  const row = (n: string, b: number, f: number) => `${pad(n, 23)}${String(b).padStart(8)}${'0'.padStart(10)}${'0'.padStart(9)}${String(f).padStart(11)}${String(b + f).padStart(11)}`;
  for (const r of rows) L.push(row(vl(r.v), r.blk, r.fwd));
  L.push('---------------------- -------- --------- -------- ---------- ----------');
  L.push(row(`${rows.length} vlan${rows.length === 1 ? '' : 's'}`, rows.reduce((s, r) => s + r.blk, 0), rows.reduce((s, r) => s + r.fwd, 0)));
  return L.join('\n');
}

export function showOspfDatabase(topo: Topology, d: Device): string {
  const st = getState(topo);
  const me = st.ospf.get(d.id);
  if (!me) return '% OSPF is not configured on this device';
  const full = (n: { state: string }) => n.state.startsWith('FULL');
  const ck = (s: string) => {
    let h = 0x1234;
    for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) & 0xffff;
    return `0x00${h.toString(16).toUpperCase().padStart(4, '0')}`;
  };
  const L = [`            OSPF Router with ID (${me.rid ?? '0.0.0.0'}) (Process ID ${me.pid})`];
  const areas = [...new Set(me.ifaces.map((i) => i.area))].sort((a, b) => a - b);
  for (const area of areas) {
    // routers of this area that are reachable over FULL adjacencies
    const seen = new Set([d.id]);
    const queue = [d.id];
    while (queue.length) {
      const x = st.ospf.get(queue.shift()!);
      for (const n of x?.nbrs || []) {
        if (!full(n) || x!.ifaces.find((i) => i.iface === n.iface)?.area !== area || seen.has(n.dev)) continue;
        seen.add(n.dev);
        queue.push(n.dev);
      }
    }
    const routers = [...seen].map((id) => ({ id, od: st.ospf.get(id)! })).filter((r) => r.od?.rid).sort((a, b) => ipToInt(a.od.rid!) - ipToInt(b.od.rid!));
    L.push('', `                Router Link States (Area ${area})`, '', 'Link ID         ADV Router      Age         Seq#       Checksum Link count');
    const nets: string[] = [];
    for (const r of routers) {
      let links = 0;
      for (const i of r.od.ifaces.filter((x) => x.area === area)) {
        const adj = r.od.nbrs.some((n) => n.iface === i.iface && full(n));
        links += i.serial && adj ? 2 : 1;
        if (!i.serial && !i.loopback && i.role === 'DR' && adj) nets.push(`${pad(i.ip, 16)}${pad(r.od.rid!, 16)}${pad(412, 12)}0x80000002 ${ck(i.ip)}`);
      }
      L.push(`${pad(r.od.rid!, 16)}${pad(r.od.rid!, 16)}${pad(412, 12)}0x80000004 ${ck(r.od.rid!)} ${links}`);
    }
    if (nets.length) L.push('', `                Net Link States (Area ${area})`, '', 'Link ID         ADV Router      Age         Seq#       Checksum', ...nets);
  }
  const db = st.ospfDb;
  if (db) {
    const row = (id: string, adv: string, extra = '') => `${pad(id, 16)}${pad(adv, 16)}${pad(388, 12)}0x80000001 ${ck(id + adv)}${extra}`;
    const head = 'Link ID         ADV Router      Age         Seq#       Checksum';
    for (const area of areas) {
      const s = db.sum.get(area) || [];
      if (s.length) L.push('', `                Summary Net Link States (Area ${area})`, '', head, ...s.map((x) => row(x.prefix, x.adv)));
      const b = db.asbr.get(area) || [];
      if (b.length) L.push('', `                Summary ASB Link States (Area ${area})`, '', head, ...b.map((x) => row(x.id, x.adv)));
      const n = db.nssa.get(area) || [];
      if (n.length) L.push('', `                Type-7 AS External Link States (Area ${area})`, '', head + ' Tag', ...n.map((x) => row(x.prefix, x.adv, ` ${x.tag ?? 0}`)));
    }
    const normal = areas.some((a) => !d.ios?.ospf[0]?.areas?.find((x) => x.id === a)?.type);
    if (db.ext.length && normal) L.push('', '                Type-5 AS External Link States', '', head + ' Tag', ...db.ext.map((x) => row(x.prefix, x.adv, ` ${x.tag ?? 0}`)));
  }
  return L.join('\n');
}
