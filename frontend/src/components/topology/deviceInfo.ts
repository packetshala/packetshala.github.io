// Mouse-over summary of a device, like Packet Tracer's: every port with its
// link state, VLAN, IPv4 / IPv6 address, MAC address and what it is cabled to.
import { getState, type DerivedState } from '../../engine/compute';
import { getState6 } from '../../engine/compute6';
import { fmt6 } from '../../engine/ip6';
import { key } from '../../engine/l2';
import { isConsoleCable } from '../../engine/cables';
import { hwModel } from '../../engine/hardware';
import { isHostType, isIosDevice, shortIfName, template, isMobile } from '../../engine/devices';
import { phoneRegs } from '../../engine/telephony';
import type { Device, Iface, Topology } from '../../engine/types';

export type EndState = 'up' | 'down' | 'blocked' | 'wait' | 'err';
export type LinkText = 'Up' | 'Down' | 'Admin down' | 'Blocked' | 'Listening' | 'Err-disabled';

export interface PortRow {
  port: string; // full name, as Packet Tracer shows it
  link: LinkText;
  vlan: string;
  ip: string;
  ipv6: string;
  mac: string;
  peer: string; // "SW1 Fa0/1", '' when nothing is plugged in
  used: boolean; // cabled or addressed: shown first when space is short
}

export interface DeviceSummary {
  name: string;
  kind: string; // "Router", "L2 Switch" ...
  model: string;
  off: boolean;
  showVlan: boolean;
  showIpv6: boolean;
  rows: PortRow[];
  extra: [string, string][]; // host settings: gateway, DNS ...
}

export const NOT_SET = '<not set>';

/** Link light of one end of a cable (green / red / amber on the canvas). */
export function endState(st: DerivedState, dev: string, iface: string): EndState {
  const s = st.up.get(key(dev, iface));
  if (!s) return 'down';
  if (s.err) return 'err';
  if (!s.proto) return 'down';
  const po = st.bundle.get(key(dev, iface));
  const port = po || iface;
  for (const b of st.inconsistent) if (b.startsWith(`${dev}|${port}|`)) return 'blocked';
  let r: EndState = 'up';
  for (const b of st.blocked)
    if (b.startsWith(`${dev}|${port}|`)) {
      // blocked for good, or on the way to forwarding (listening, learning)
      const p = st.stp.get(Number(b.slice(b.lastIndexOf('|') + 1)))?.bridges.get(dev)?.ports.find((x) => x.port === port);
      if (!p || p.role === 'Altn' || p.role === 'Back' || p.inconsistent) return 'blocked';
      r = 'wait';
    }
  return r;
}

export function maskBits(m: string) {
  return m.split('.').reduce((n, o) => n + (Number(o) >>> 0).toString(2).replace(/0/g, '').length, 0);
}

/** Cisco style MAC, upper case like Packet Tracer: 0060.4737.5D25 */
function ciscoMac(mac: string) {
  const hex = mac.replace(/[^0-9a-f]/gi, '').toUpperCase();
  return hex.length === 12 ? `${hex.slice(0, 4)}.${hex.slice(4, 8)}.${hex.slice(8)}` : mac.toUpperCase();
}

function vlanOf(st: DerivedState, d: Device, i: Iface): string {
  if (i.kind === 'vlan') return String(i.vlanId ?? '');
  if (i.kind === 'subif') return i.encapVlan ? String(i.encapVlan) : '--';
  if (!i.switchport) return '--';
  // operational mode: a "dynamic" port may have become a trunk
  const op = st.oper.get(key(d.id, i.name));
  if (op ? op.mode === 'trunk' : i.swMode === 'trunk') return 'Trunk';
  return String(op?.access ?? i.accessVlan ?? 1);
}

function linkOf(st: DerivedState, d: Device, i: Iface): LinkText {
  if (st.off.has(d.id)) return 'Down';
  if (i.shutdown) return 'Admin down';
  if (i.errDisabled) return 'Err-disabled';
  const s = endState(st, d.id, i.name);
  if (s === 'err') return 'Err-disabled';
  if (s === 'blocked') return 'Blocked';
  if (s === 'wait') return 'Listening';
  return s === 'up' ? 'Up' : 'Down';
}

export function deviceSummary(topo: Topology, d: Device): DeviceSummary {
  const st = getState(topo);
  const s6 = getState6(topo);
  const peer = new Map<string, string>();
  const consoleRows: PortRow[] = [];
  const name = (id: string) => topo.devices[id]?.name ?? '?';
  for (const l of st.links) {
    if (l.a.device === d.id) peer.set(l.a.iface, `${name(l.b.device)} ${shortIfName(l.b.iface)}`);
    if (l.b.device === d.id) peer.set(l.b.iface, `${name(l.a.device)} ${shortIfName(l.a.iface)}`);
  }
  // console cables are not data links: list them as their own row
  for (const l of topo.links.filter((x) => isConsoleCable(x.cable))) {
    const [me, other] = l.a.device === d.id ? [l.a, l.b] : l.b.device === d.id ? [l.b, l.a] : [null, null];
    if (!me || !other) continue;
    consoleRows.push({ port: me.iface, link: 'Up', vlan: '--', ip: NOT_SET, ipv6: NOT_SET, mac: NOT_SET, peer: `${name(other.device)} ${other.iface}`, used: true });
  }

  const rows: PortRow[] = d.interfaces.map((i) => {
    const v6 = (s6.addrs.get(`${d.id}|${i.name}`) || []).find((a) => a.type === 'global');
    const ip = i.ip ? `${i.ip}/${i.mask ? maskBits(i.mask) : 0}` : NOT_SET;
    const ipv6 = v6 ? `${fmt6(v6.addr)}/${v6.len}` : NOT_SET;
    const hasMac = i.kind !== 'serial' && i.kind !== 'loopback' && i.kind !== 'tunnel' && !!i.mac;
    const p = peer.get(i.name) ?? '';
    return {
      port: i.name,
      link: linkOf(st, d, i),
      vlan: vlanOf(st, d, i),
      ip,
      ipv6,
      mac: hasMac ? ciscoMac(i.mac) : NOT_SET,
      peer: p,
      used: !!p || ip !== NOT_SET || ipv6 !== NOT_SET || i.kind === 'vlan' || i.kind === 'subif' || i.kind === 'loopback' || i.kind === 'portchannel' || i.kind === 'tunnel',
    };
  });
  rows.push(...consoleRows);

  const host = isHostType(d.type);
  const extra: [string, string][] = [];
  if (host && d.host) {
    extra.push(['IPv4 settings', d.host.dhcp ? (d.host.apipa ? 'DHCP (no server answered: APIPA address)' : 'DHCP') : 'Static']);
    extra.push(['Gateway', d.host.gateway || NOT_SET]);
    extra.push(['DNS Server', d.host.dns || NOT_SET]);
    const gw6 = s6.gw.get(d.id);
    if (gw6) extra.push(['IPv6 Gateway', fmt6(gw6.ip)]);
    const dns6 = s6.dhcp.get(d.id)?.dns;
    if (dns6?.length) extra.push(['IPv6 DNS', dns6.join(', ')]);
  }
  if ((d.type === 'laptop' || isMobile(d.type)) && d.wifi?.ssid) extra.push(['Wi-Fi network', d.wifi.ssid]);
  if (d.type === 'ipphone') {
    const r = phoneRegs(topo).get(d.id);
    extra.push(['Number', r?.number ?? NOT_SET], ['Voice VLAN', st.voice.has(d.id) ? String(st.voice.get(d.id)) : NOT_SET], ['Call manager', r?.registered ? `${r.router!.name} (registered)` : (r?.reason ?? NOT_SET)]);
  }

  const anyV6 = rows.some((r) => r.ipv6 !== NOT_SET);
  return {
    name: d.name,
    kind: template(d.type)?.label ?? d.type,
    model: d.hw ? (hwModel(d.hw.model)?.name ?? d.model) : d.model,
    off: st.off.has(d.id),
    // Packet Tracer shows a VLAN column on routers and switches, not on PCs
    showVlan: isIosDevice(d) || d.type === 'ap' || d.type === 'wrouter',
    // and no IPv6 column on a layer-2 switch
    showIpv6: d.type !== 'switch' || anyV6,
    rows,
    extra,
  };
}

/**
 * Rows that fit: all of them when there is room, otherwise the cabled or
 * addressed ports first (kept in port order) and a count of the rest.
 */
export function fitRows(rows: PortRow[], max: number): { shown: PortRow[]; hidden: number } {
  if (rows.length <= max) return { shown: rows, hidden: 0 };
  const keep = new Set<PortRow>();
  for (const r of rows) if (r.used && keep.size < max) keep.add(r);
  for (const r of rows) if (!r.used && keep.size < max) keep.add(r);
  return { shown: rows.filter((r) => keep.has(r)), hidden: rows.length - keep.size };
}
