// SNMP: the agent of a router or switch (a MIB with the real values of the simulated device),
// requests of a management station with versions 1, 2c and 3, and traps.
import type { Device, Iface, SimMsg, SimStep, Topology } from './types';
import { getState } from './compute';
import { findIface, hostOf, isHostType, isSwitchType, shortIfName } from './devices';
import { evalAcl } from './acl';
import { appRequest } from './sim';
import { broadcastOf, ipToInt } from './ip';
import { ifRates } from './load';
import { key } from './l2';
import { netTime } from './time';
import { debugging, debugLine, logMessage, onSyslog } from './console';
import { name as entitle, record } from './talk';
import { shortVersion } from './images';

export type SnmpType = 'INTEGER' | 'STRING' | 'OID' | 'IpAddress' | 'Counter32' | 'Counter64' | 'Gauge32' | 'Timeticks' | 'Hex-STRING';
interface Col {
  oid: string; // without the index
  mod: string; // name of the MIB
  type: SnmpType;
  names?: Record<number, string>; // 1 -> "up"
  rw?: boolean;
  what: string;
}
const UPDOWN = { 1: 'up', 2: 'down', 3: 'testing' };
const TRUE = { 1: 'true', 2: 'false' };
/** the objects that the agent knows; the OIDs are the ones of the standards */
export const OBJECTS: Record<string, Col> = {
  sysDescr: { oid: '1.3.6.1.2.1.1.1', mod: 'SNMPv2-MIB', type: 'STRING', what: 'Hardware and software of the device' },
  sysObjectID: { oid: '1.3.6.1.2.1.1.2', mod: 'SNMPv2-MIB', type: 'OID', what: 'What kind of device it is' },
  sysUpTime: { oid: '1.3.6.1.2.1.1.3', mod: 'DISMAN-EVENT-MIB', type: 'Timeticks', what: 'Time since the start, in 1/100 seconds' },
  sysContact: { oid: '1.3.6.1.2.1.1.4', mod: 'SNMPv2-MIB', type: 'STRING', rw: true, what: 'Who is responsible (snmp-server contact)' },
  sysName: { oid: '1.3.6.1.2.1.1.5', mod: 'SNMPv2-MIB', type: 'STRING', rw: true, what: 'Name of the device (hostname)' },
  sysLocation: { oid: '1.3.6.1.2.1.1.6', mod: 'SNMPv2-MIB', type: 'STRING', rw: true, what: 'Where it stands (snmp-server location)' },
  sysServices: { oid: '1.3.6.1.2.1.1.7', mod: 'SNMPv2-MIB', type: 'INTEGER', what: 'Which layers it works on' },
  ifNumber: { oid: '1.3.6.1.2.1.2.1', mod: 'IF-MIB', type: 'INTEGER', what: 'Number of interfaces' },
  ifIndex: { oid: '1.3.6.1.2.1.2.2.1.1', mod: 'IF-MIB', type: 'INTEGER', what: 'Number of the interface' },
  ifDescr: { oid: '1.3.6.1.2.1.2.2.1.2', mod: 'IF-MIB', type: 'STRING', what: 'Name of the interface' },
  ifType: { oid: '1.3.6.1.2.1.2.2.1.3', mod: 'IF-MIB', type: 'INTEGER', names: { 6: 'ethernetCsmacd', 22: 'propPointToPointSerial', 23: 'ppp', 24: 'softwareLoopback', 53: 'propVirtual', 131: 'tunnel', 135: 'l2vlan', 161: 'ieee8023adLag' }, what: 'Kind of the interface' },
  ifMtu: { oid: '1.3.6.1.2.1.2.2.1.4', mod: 'IF-MIB', type: 'INTEGER', what: 'Biggest packet in bytes' },
  ifSpeed: { oid: '1.3.6.1.2.1.2.2.1.5', mod: 'IF-MIB', type: 'Gauge32', what: 'Bandwidth in bit/s' },
  ifPhysAddress: { oid: '1.3.6.1.2.1.2.2.1.6', mod: 'IF-MIB', type: 'STRING', what: 'MAC address' },
  ifAdminStatus: { oid: '1.3.6.1.2.1.2.2.1.7', mod: 'IF-MIB', type: 'INTEGER', names: UPDOWN, rw: true, what: 'What is configured: 1 = no shutdown, 2 = shutdown' },
  ifOperStatus: { oid: '1.3.6.1.2.1.2.2.1.8', mod: 'IF-MIB', type: 'INTEGER', names: { ...UPDOWN, 7: 'lowerLayerDown' }, what: 'What it really is' },
  ifLastChange: { oid: '1.3.6.1.2.1.2.2.1.9', mod: 'IF-MIB', type: 'Timeticks', what: 'When it went up or down' },
  ifInOctets: { oid: '1.3.6.1.2.1.2.2.1.10', mod: 'IF-MIB', type: 'Counter32', what: 'Bytes that came in' },
  ifInUcastPkts: { oid: '1.3.6.1.2.1.2.2.1.11', mod: 'IF-MIB', type: 'Counter32', what: 'Packets that came in' },
  ifInDiscards: { oid: '1.3.6.1.2.1.2.2.1.13', mod: 'IF-MIB', type: 'Counter32', what: 'Good packets that were thrown away' },
  ifInErrors: { oid: '1.3.6.1.2.1.2.2.1.14', mod: 'IF-MIB', type: 'Counter32', what: 'Damaged packets' },
  ifOutOctets: { oid: '1.3.6.1.2.1.2.2.1.16', mod: 'IF-MIB', type: 'Counter32', what: 'Bytes that went out' },
  ifOutUcastPkts: { oid: '1.3.6.1.2.1.2.2.1.17', mod: 'IF-MIB', type: 'Counter32', what: 'Packets that went out' },
  ifOutDiscards: { oid: '1.3.6.1.2.1.2.2.1.19', mod: 'IF-MIB', type: 'Counter32', what: 'Packets lost because the queue was full' },
  ifOutErrors: { oid: '1.3.6.1.2.1.2.2.1.20', mod: 'IF-MIB', type: 'Counter32', what: 'Packets that could not be sent' },
  ipForwarding: { oid: '1.3.6.1.2.1.4.1', mod: 'IP-MIB', type: 'INTEGER', names: { 1: 'forwarding', 2: 'notForwarding' }, what: 'Does it route?' },
  ipDefaultTTL: { oid: '1.3.6.1.2.1.4.2', mod: 'IP-MIB', type: 'INTEGER', what: 'TTL of its own packets' },
  ipAdEntAddr: { oid: '1.3.6.1.2.1.4.20.1.1', mod: 'IP-MIB', type: 'IpAddress', what: 'IP address' },
  ipAdEntIfIndex: { oid: '1.3.6.1.2.1.4.20.1.2', mod: 'IP-MIB', type: 'INTEGER', what: 'Interface of the address' },
  ipAdEntNetMask: { oid: '1.3.6.1.2.1.4.20.1.3', mod: 'IP-MIB', type: 'IpAddress', what: 'Subnet mask' },
  ipAdEntBcastAddr: { oid: '1.3.6.1.2.1.4.20.1.4', mod: 'IP-MIB', type: 'INTEGER', what: 'Last bit of the broadcast address' },
  ipRouteDest: { oid: '1.3.6.1.2.1.4.21.1.1', mod: 'RFC1213-MIB', type: 'IpAddress', what: 'Network in the routing table' },
  ipRouteIfIndex: { oid: '1.3.6.1.2.1.4.21.1.2', mod: 'RFC1213-MIB', type: 'INTEGER', what: 'Interface of the route' },
  ipRouteMetric1: { oid: '1.3.6.1.2.1.4.21.1.3', mod: 'RFC1213-MIB', type: 'INTEGER', what: 'Metric' },
  ipRouteNextHop: { oid: '1.3.6.1.2.1.4.21.1.7', mod: 'RFC1213-MIB', type: 'IpAddress', what: 'Next router' },
  ipRouteType: { oid: '1.3.6.1.2.1.4.21.1.8', mod: 'RFC1213-MIB', type: 'INTEGER', names: { 3: 'direct', 4: 'indirect' }, what: 'Connected or learned' },
  ipRouteProto: { oid: '1.3.6.1.2.1.4.21.1.9', mod: 'RFC1213-MIB', type: 'INTEGER', names: { 2: 'local', 3: 'netmgmt', 8: 'rip', 11: 'ciscoIgrp', 13: 'ospf', 14: 'bgp' }, what: 'Where the route comes from' },
  ipRouteMask: { oid: '1.3.6.1.2.1.4.21.1.11', mod: 'RFC1213-MIB', type: 'IpAddress', what: 'Mask of the route' },
  ipNetToMediaPhysAddress: { oid: '1.3.6.1.2.1.4.22.1.2', mod: 'IP-MIB', type: 'STRING', what: 'ARP table: MAC address' },
  ipNetToMediaNetAddress: { oid: '1.3.6.1.2.1.4.22.1.3', mod: 'IP-MIB', type: 'IpAddress', what: 'ARP table: IP address' },
  snmpInPkts: { oid: '1.3.6.1.2.1.11.1', mod: 'SNMPv2-MIB', type: 'Counter32', what: 'SNMP packets that came in' },
  snmpInBadCommunityNames: { oid: '1.3.6.1.2.1.11.4', mod: 'SNMPv2-MIB', type: 'Counter32', what: 'Requests with a wrong community' },
  snmpOutTraps: { oid: '1.3.6.1.2.1.11.29', mod: 'SNMPv2-MIB', type: 'Counter32', what: 'Traps that were sent' },
  dot1dBaseBridgeAddress: { oid: '1.3.6.1.2.1.17.1.1', mod: 'BRIDGE-MIB', type: 'STRING', what: 'MAC address of the switch' },
  dot1dTpFdbAddress: { oid: '1.3.6.1.2.1.17.4.3.1.1', mod: 'BRIDGE-MIB', type: 'STRING', what: 'MAC address table (VLAN 1; "community@10" for VLAN 10)' },
  dot1dTpFdbPort: { oid: '1.3.6.1.2.1.17.4.3.1.2', mod: 'BRIDGE-MIB', type: 'INTEGER', what: 'Port of the MAC address' },
  ifName: { oid: '1.3.6.1.2.1.31.1.1.1.1', mod: 'IF-MIB', type: 'STRING', what: 'Short name of the interface' },
  ifHCInOctets: { oid: '1.3.6.1.2.1.31.1.1.1.6', mod: 'IF-MIB', type: 'Counter64', what: 'Bytes that came in (64 bit)' },
  ifHCOutOctets: { oid: '1.3.6.1.2.1.31.1.1.1.10', mod: 'IF-MIB', type: 'Counter64', what: 'Bytes that went out (64 bit)' },
  ifHighSpeed: { oid: '1.3.6.1.2.1.31.1.1.1.15', mod: 'IF-MIB', type: 'Gauge32', what: 'Bandwidth in Mbit/s' },
  ifAlias: { oid: '1.3.6.1.2.1.31.1.1.1.18', mod: 'IF-MIB', type: 'STRING', rw: true, what: 'Description of the interface' },
  avgBusy1: { oid: '1.3.6.1.4.1.9.2.1.57', mod: 'OLD-CISCO-CPU-MIB', type: 'INTEGER', what: 'Load of the processor in the last minute, in percent' },
  avgBusy5: { oid: '1.3.6.1.4.1.9.2.1.58', mod: 'OLD-CISCO-CPU-MIB', type: 'INTEGER', what: 'Load of the processor in the last 5 minutes' },
  locIfInBitsSec: { oid: '1.3.6.1.4.1.9.2.2.1.1.6', mod: 'OLD-CISCO-INTERFACES-MIB', type: 'INTEGER', what: 'Bits per second in' },
  locIfOutBitsSec: { oid: '1.3.6.1.4.1.9.2.2.1.1.8', mod: 'OLD-CISCO-INTERFACES-MIB', type: 'INTEGER', what: 'Bits per second out' },
  cdpCacheDeviceId: { oid: '1.3.6.1.4.1.9.9.23.1.2.1.1.6', mod: 'CISCO-CDP-MIB', type: 'STRING', what: 'CDP neighbour: name' },
  cdpCacheDevicePort: { oid: '1.3.6.1.4.1.9.9.23.1.2.1.1.7', mod: 'CISCO-CDP-MIB', type: 'STRING', what: 'CDP neighbour: port' },
  vtpVlanName: { oid: '1.3.6.1.4.1.9.9.46.1.3.1.1.4', mod: 'CISCO-VTP-MIB', type: 'STRING', what: 'Names of the VLANs' },
};
/** branches of the tree */
export const BRANCHES: Record<string, string> = { iso: '1', 'mib-2': '1.3.6.1.2.1', system: '1.3.6.1.2.1.1', interfaces: '1.3.6.1.2.1.2', ifTable: '1.3.6.1.2.1.2.2', ifEntry: '1.3.6.1.2.1.2.2.1', ip: '1.3.6.1.2.1.4', ipAddrTable: '1.3.6.1.2.1.4.20', ipRouteTable: '1.3.6.1.2.1.4.21', ipNetToMediaTable: '1.3.6.1.2.1.4.22', snmp: '1.3.6.1.2.1.11', dot1dBridge: '1.3.6.1.2.1.17', ifMIB: '1.3.6.1.2.1.31', ifXTable: '1.3.6.1.2.1.31.1.1', enterprises: '1.3.6.1.4.1', cisco: '1.3.6.1.4.1.9', cdpCacheTable: '1.3.6.1.4.1.9.9.23.1.2.1' };

export interface MibObject {
  oid: string;
  label: string; // "ifDescr.1"
  type: SnmpType;
  value: string | number;
  names?: Record<number, string>;
  set?: (v: string) => void; // writable
}
const nums = (oid: string) => oid.split('.').map(Number);
export function cmpOid(a: string, b: string): number {
  const [x, y] = [nums(a), nums(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}
const under = (oid: string, root: string) => oid === root || oid.startsWith(root + '.');
/** "sysName.0", "SNMPv2-MIB::sysName.0", ".1.3.6.1.2.1.1.5.0", "system" -> numbers; undefined = unknown name */
export function parseOid(text: string): string | undefined {
  const t = text.trim().replace(/^.*::/, '').replace(/^\./, '');
  if (/^\d+(\.\d+)*$/.test(t)) return t;
  if (t === 'sysUpTimeInstance') return `${OBJECTS.sysUpTime.oid}.0`;
  const m = /^([a-zA-Z][\w-]*)((?:\.\d+)*)$/.exec(t);
  const k = m && Object.keys({ ...OBJECTS, ...BRANCHES }).find((x) => x.toLowerCase() === m[1].toLowerCase());
  return k ? (OBJECTS[k]?.oid ?? BRANCHES[k]) + m![2] : undefined;
}
/** the name of an OID, as the net-snmp tools write it */
export function oidName(oid: string): string {
  for (const [n, c] of Object.entries(OBJECTS)) if (under(oid, c.oid)) return n === 'sysUpTime' && oid === `${c.oid}.0` ? 'DISMAN-EVENT-MIB::sysUpTimeInstance' : `${c.mod}::${n}${oid.slice(c.oid.length)}`;
  const branch = Object.entries(BRANCHES).find(([, x]) => x === oid)?.[0];
  if (branch) return `SNMPv2-SMI::${branch}`;
  return `SNMPv2-SMI::${under(oid, '1.3.6.1.2.1') ? `mib-2${oid.slice(11)}` : under(oid, '1.3.6.1.4.1') ? `enterprises${oid.slice(11)}` : oid}`;
}
const ticks = (n: number): string => {
  const s = Math.floor(n / 100);
  const [d, h, m] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  const p = (x: number) => String(x).padStart(2, '0');
  return `(${n}) ${d ? `${d} day${d > 1 ? 's' : ''}, ` : ''}${h}:${p(m)}:${p(s % 60)}.${p(n % 100)}`;
};
export const valueText = (o: { type: SnmpType; value: string | number; names?: Record<number, string> }): string => (o.type === 'Timeticks' ? ticks(Number(o.value)) : o.names?.[Number(o.value)] ? `${o.names[Number(o.value)]}(${o.value})` : String(o.value));

/** the number of an interface: the order in which the device has them */
export const ifIndexOf = (d: Device, ifn: string): number => d.interfaces.findIndex((i) => i.name === ifn) + 1;
const hexMac = (m: string) => (m.replace(/\W/g, '').match(/../g) ?? []).map((x) => x.replace(/^0/, '')).join(':');

/** all objects of a device in the order of their OIDs */
export function mibOf(topo: Topology, d: Device, vlan = 1): MibObject[] {
  const st = getState(topo);
  const o = d.ios!;
  const now = netTime(topo);
  const L: MibObject[] = [];
  const put = (n: string, index: string | number, value: string | number, set?: (v: string) => void) => {
    const c = OBJECTS[n];
    L.push({ oid: `${c.oid}.${index}`, label: `${n}.${index}`, type: c.type, value, names: c.names, ...(set ? { set } : {}) });
  };
  const up = Math.floor((now - (d.runtime.boot ?? 0)) / 10);
  put('sysDescr', 0, `PacketShala IOS-style software (simulated, not Cisco IOS), Version ${shortVersion(d)}`);
  put('sysObjectID', 0, `SNMPv2-SMI::enterprises.9.1.${isSwitchType(d.type) ? 716 : 1208}`);
  put('sysUpTime', 0, up);
  const snmp = () => (d.ios!.snmp = d.ios!.snmp ?? {});
  put('sysContact', 0, o.snmp?.contact ?? '', (v) => void (snmp().contact = v));
  put('sysName', 0, `${hostOf(d)}${o.domainName ? `.${o.domainName}` : ''}`, (v) => {
    d.hostname = v.split('.')[0];
    if (d.name !== d.hostname && !Object.values(topo.devices).some((x) => x !== d && x.name === d.hostname)) d.name = d.hostname;
  });
  put('sysLocation', 0, o.snmp?.location ?? '', (v) => void (snmp().location = v));
  put('sysServices', 0, isSwitchType(d.type) ? 6 : 78);
  const ifs = d.interfaces;
  put('ifNumber', 0, ifs.length);
  const stat = (i: Iface) => d.runtime.ctr?.[i.name];
  const c32 = (n: number | undefined) => Math.round(n ?? 0) % 4294967296;
  ifs.forEach((i, k) => {
    const n = k + 1;
    const s = st.up.get(key(d.id, i.name));
    const c = stat(i);
    const bps = i.kind === 'eth' ? (st.phy.get(key(d.id, i.name))?.speed ?? i.bandwidth / 1000) * 1_000_000 : i.bandwidth * 1000;
    put('ifIndex', n, n);
    put('ifDescr', n, i.name);
    put('ifType', n, i.kind === 'serial' ? (i.encap === 'ppp' ? 23 : 22) : i.kind === 'loopback' ? 24 : i.kind === 'tunnel' ? 131 : i.kind === 'subif' ? 135 : i.kind === 'vlan' ? 53 : i.kind === 'portchannel' ? 161 : 6);
    put('ifMtu', n, i.ifMtu ?? 1500);
    put('ifSpeed', n, Math.min(4294967295, bps));
    put('ifPhysAddress', n, i.kind === 'serial' || i.kind === 'loopback' || i.kind === 'tunnel' ? '' : hexMac(i.mac));
    put('ifAdminStatus', n, i.shutdown ? 2 : 1, (v) => {
      i.shutdown = Number(v) === 2;
      if (!i.shutdown) i.errDisabled = false;
    });
    put('ifOperStatus', n, s?.proto && s.line ? 1 : 2);
    put('ifLastChange', n, Math.max(0, Math.floor(((i.since ?? 0) - (d.runtime.boot ?? 0)) / 10)));
    put('ifInOctets', n, c32(c?.inB));
    put('ifInUcastPkts', n, c32(c?.in));
    put('ifInDiscards', n, 0);
    put('ifInErrors', n, c32(c?.crc));
    put('ifOutOctets', n, c32(c?.outB));
    put('ifOutUcastPkts', n, c32(c?.out));
    put('ifOutDiscards', n, c32(c?.drop));
    put('ifOutErrors', n, c32(c?.late));
    put('ifName', n, shortIfName(i.name));
    put('ifHCInOctets', n, Math.round(c?.inB ?? 0));
    put('ifHCOutOctets', n, Math.round(c?.outB ?? 0));
    put('ifHighSpeed', n, Math.round(bps / 1_000_000));
    put('ifAlias', n, i.description ?? '', (v) => void (i.description = v || undefined));
    if (s?.line) {
      const r = ifRates(topo, d, i.name);
      put('locIfInBitsSec', n, Math.round(r.in));
      put('locIfOutBitsSec', n, Math.round(r.out));
    }
  });
  const routes = st.routes.get(d.id);
  put('ipForwarding', 0, routes ? 1 : 2);
  put('ipDefaultTTL', 0, 255);
  for (const i of ifs)
    if (i.ip && i.mask && !i.vrf) {
      put('ipAdEntAddr', i.ip, i.ip);
      put('ipAdEntIfIndex', i.ip, ifIndexOf(d, i.name));
      put('ipAdEntNetMask', i.ip, i.mask);
      put('ipAdEntBcastAddr', i.ip, (ipToInt(broadcastOf(i.ip, i.mask)) & 1) as number);
    }
  const seen = new Set<string>();
  for (const r of routes ?? []) {
    if (r.code === 'L' || seen.has(r.prefix)) continue;
    seen.add(r.prefix);
    const h = r.nh[0] ?? {};
    const ifn = h.iface ?? (h.ip ? ifs.find((i) => i.ip && i.mask && (ipToInt(i.ip) & ipToInt(i.mask)) === (ipToInt(h.ip!) & ipToInt(i.mask)))?.name : undefined);
    const direct = r.code === 'C';
    put('ipRouteDest', r.prefix, r.prefix);
    put('ipRouteIfIndex', r.prefix, ifn ? ifIndexOf(d, ifn) : 0);
    put('ipRouteMetric1', r.prefix, r.metric);
    put('ipRouteNextHop', r.prefix, h.ip ?? (ifn ? findIface(d, ifn)?.ip : undefined) ?? '0.0.0.0');
    put('ipRouteType', r.prefix, direct ? 3 : 4);
    put('ipRouteProto', r.prefix, direct ? 2 : r.code.startsWith('S') ? 3 : r.code.startsWith('O') ? 13 : r.code.startsWith('D') ? 11 : r.code.startsWith('R') ? 8 : r.code.startsWith('B') ? 14 : 2);
    put('ipRouteMask', r.prefix, r.mask);
  }
  for (const a of d.runtime.arp) {
    const n = `${ifIndexOf(d, a.iface)}.${a.ip}`;
    put('ipNetToMediaPhysAddress', n, hexMac(a.mac));
    put('ipNetToMediaNetAddress', n, a.ip);
  }
  const s = d.runtime.snmp;
  put('snmpInPkts', 0, s?.in ?? 0);
  put('snmpInBadCommunityNames', 0, s?.bad ?? 0);
  put('snmpOutTraps', 0, s?.trap ?? 0);
  if (isSwitchType(d.type)) {
    put('dot1dBaseBridgeAddress', 0, hexMac(ifs.find((i) => i.kind === 'vlan')?.mac ?? ifs[0].mac));
    for (const m of d.runtime.mac.filter((x) => x.vlan === vlan)) {
      const n = (m.mac.replace(/\W/g, '').match(/../g) ?? []).map((x) => parseInt(x, 16)).join('.');
      put('dot1dTpFdbAddress', n, hexMac(m.mac));
      put('dot1dTpFdbPort', n, ifIndexOf(d, m.port));
    }
    for (const [v, x] of Object.entries(o.vlans)) put('vtpVlanName', `1.${v}`, x.name);
  }
  put('avgBusy1', 0, 1);
  put('avgBusy5', 0, 1);
  if (o.cdpRun !== false)
    for (const l of st.links) {
      const [me, far] = l.a.device === d.id ? [l.a, l.b] : l.b.device === d.id ? [l.b, l.a] : [];
      const x = far && topo.devices[far.device];
      if (!me || !far || !x?.ios || !x.ios.cdpRun || !st.up.get(key(d.id, me.iface))?.line) continue;
      const n = `${ifIndexOf(d, me.iface)}.${ifIndexOf(x, far.iface)}`;
      put('cdpCacheDeviceId', n, hostOf(x));
      put('cdpCacheDevicePort', n, far.iface);
    }
  return L.sort((a, b) => cmpOid(a.oid, b.oid));
}

// ---------------------------------------------------------------------------
// requests
// ---------------------------------------------------------------------------
export interface SnmpAsk {
  version: '1' | '2c' | '3';
  community?: string;
  user?: string;
  level?: 'noAuthNoPriv' | 'authNoPriv' | 'authPriv';
  auth?: string; // MD5, SHA
  authKey?: string;
  priv?: string; // DES, AES
  privKey?: string;
}
export type SnmpOp = 'get' | 'next' | 'bulk' | 'set' | 'walk';
export interface VarBind {
  oid: string;
  obj?: MibObject;
  err?: 'noSuchObject' | 'noSuchInstance' | 'endOfMibView';
}
export interface SnmpReply {
  ok: boolean;
  vars: VarBind[];
  steps: SimStep[];
  error?: string; // text of the tool: "Timeout: No Response from 10.1.1.1"
  why?: string; // hint of PacketShala
  status?: string; // error in the answer: noSuchName, noAccess, notWritable, wrongType
}
const stats = (d: Device) => (d.runtime.snmp = d.runtime.snmp ?? { in: 0, bad: 0, get: 0, set: 0, out: 0, trap: 0 });
/** is a branch part of a view? the longest entry that fits decides; without views everything can be read */
function inView(d: Device, view: string | undefined, oid: string): boolean {
  if (view === undefined || view === 'v1default') return true;
  const hits = (d.ios!.snmp?.views ?? []).filter((v) => v.name === view && under(oid, parseOid(v.oid === 'internet' ? '1.3.6.1' : v.oid) ?? '0')).sort((a, b) => nums(parseOid(b.oid) ?? '0').length - nums(parseOid(a.oid) ?? '0').length);
  return hits[0]?.how === 'included';
}
interface Rights {
  read?: string; // view
  write: boolean;
  writeView?: string;
  vlan?: number;
}
/** who asks, and what may he do? a text = no answer, or an error of version 3 */
function rights(topo: Topology, d: Device, ask: SnmpAsk, src: string): Rights | { silent?: string; error?: string } {
  const o = d.ios!;
  const listed = (acl: string | undefined) => !acl || !o.acls[acl] || evalAcl(o.acls, acl, { src, dst: '0.0.0.0', proto: 'udp', ttl: 1 }).permit;
  if (ask.version !== '3') {
    const [name, vlan] = (ask.community ?? '').split('@');
    const c = o.snmpCommunities.find((x) => x.name === name);
    if (!c) {
      stats(d).bad++;
      sendTrap(topo, d, 'snmp authentication', 'SNMPv2-MIB::authenticationFailure', [['authAddr', 'IpAddress', src]]);
      return { silent: o.snmpCommunities.length ? `${d.name} does not know the community "${name}" and gives no answer` : `${d.name} has no community ("snmp-server community NAME ro")` };
    }
    if (!listed(c.acl)) return { silent: `the access list ${c.acl} of the community does not permit ${src}` };
    return { read: c.view, write: c.mode === 'RW', vlan: vlan ? Number(vlan) : undefined };
  }
  const u = o.snmp?.users?.find((x) => x.name === ask.user);
  if (!u) return { error: 'Unknown user name', silent: `${d.name} has no user "${ask.user}" ("snmp-server user ${ask.user} GROUP v3 ...")` };
  const g = o.snmp?.groups?.find((x) => x.name === u.group);
  const rank = { noAuthNoPriv: 0, authNoPriv: 1, authPriv: 2 }[ask.level ?? 'noAuthNoPriv'];
  if (rank >= 1) {
    if (!u.auth) return { error: 'Unsupported security level', silent: `the user ${u.name} has no authentication password` };
    if (u.auth.toUpperCase() !== (ask.auth ?? 'MD5').toUpperCase() || u.authKey !== ask.authKey) return { error: 'Authentication failure (incorrect password, community or key)', silent: `the ${u.authKey !== ask.authKey ? 'password' : 'method (MD5 or SHA)'} for the authentication is wrong` };
  }
  if (rank === 2) {
    if (!u.priv) return { error: 'Unsupported security level', silent: `the user ${u.name} has no encryption password` };
    const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^AES$/, 'AES128');
    if (norm(u.priv) !== norm(ask.priv ?? 'DES') || u.privKey !== ask.privKey) return { error: 'Decryption error', silent: 'the password or the method for the encryption is wrong' };
  }
  if (!g) return { error: 'authorizationError (access denied to that object)', silent: `the group ${u.group} does not exist` };
  if (rank < { noauth: 0, auth: 1, priv: 2 }[g.level]) return { error: 'authorizationError (access denied to that object)', silent: `the group ${g.name} asks for the level ${g.level === 'priv' ? 'authPriv' : 'authNoPriv'}` };
  if (!listed(g.acl)) return { silent: `the access list ${g.acl} of the group does not permit ${src}` };
  return { read: g.read, write: !!g.write, writeView: g.write };
}

const PDU: Record<SnmpOp, string> = { get: 'GetRequest', next: 'GetNextRequest', bulk: 'GetBulkRequest', set: 'SetRequest', walk: 'GetNextRequest' };
/** a management station asks an agent */
export function snmpRequest(topo: Topology, from: string, to: string, op: SnmpOp, ask: SnmpAsk, oids: string[], values: { type: string; value: string }[] = [], max = 2000): SnmpReply {
  const steps: SimStep[] = [];
  const src = topo.devices[from];
  let asked = 0;
  const reqId = () => 1000 + asked;
  const secret = ask.version === '3' && ask.level === 'authPriv';
  /** one question and its answer as packets */
  const exchange = (pdu: string, question: [string, string][], answer: (d: Device, srcIp: string) => { vars: [string, string][]; status?: string; silent?: string; report?: string }): { d?: Device; reason?: string } => {
    asked++;
    const show = asked <= 3; // the packets of a long walk are all alike
    const r = appRequest(topo, from, to, 'udp', 161, 'SNMP', { commit: show });
    const d = r.ok ? r.device : undefined;
    const head = (): [string, string | number][] => [['Version', { 1: 'version-1 (0)', '2c': 'v2c (1)', 3: 'snmpv3 (3)' }[ask.version]], ...(ask.version === '3' ? ([['User', ask.user ?? ''], ['Security', ask.level ?? 'noAuthNoPriv']] as [string, string][]) : ([['Community', `${ask.community} (everybody can read it)`]] as [string, string][]))];
    const vars = (l: [string, string][]): [string, string][] => (secret ? [['Data', 'encrypted']] : l);
    entitle(r.ask, `SNMP ${pdu}`, { note: secret ? 'encrypted' : question[0]?.[0], body: [...head(), ['PDU', secret ? 'encrypted' : pdu], ['Request ID', reqId()], ...vars(question)] });
    if (!d?.ios) {
      if (show) steps.push(...r.steps);
      return { reason: r.ok ? `${r.device?.name} has no SNMP agent` : r.reason };
    }
    const s = stats(d);
    s.in++;
    const a = answer(d, r.srcSeen ?? src.interfaces.find((i) => i.ip)?.ip ?? '');
    if (debugging(d, 'snmp packets')) debugLine(topo, d, `SNMP: Packet received via UDP from ${r.srcSeen ?? '?'} on ${shortIfName(d.interfaces.find((i) => i.ip === to)?.name ?? d.interfaces[0].name)}`);
    if (a.silent) {
      // nothing comes back
      if (r.answer) r.steps.splice(r.steps.findIndex((x) => x.msg === r.answer));
      if (show) steps.push(...r.steps);
      return { d, reason: a.silent };
    }
    s.out++;
    if (debugging(d, 'snmp packets')) debugLine(topo, d, `SNMP: Response, reqid ${reqId()}, errstat ${a.status ? 1 : 0}, erridx ${a.status ? 1 : 0}`);
    if (r.answer) entitle(r.answer, a.report ? 'SNMP Report' : 'SNMP GetResponse', { note: a.report ?? a.status ?? (secret ? 'encrypted' : a.vars[0]?.join(' = ')), body: [...head(), ['PDU', a.report ? 'Report' : secret ? 'encrypted' : 'GetResponse'], ['Request ID', reqId()], ['Error', a.status ?? a.report ?? 'noError (0)'], ...vars(a.vars)] });
    if (show) steps.push(...r.steps);
    return { d };
  };
  const text = (o: MibObject): [string, string] => [oidName(o.oid), valueText(o)];
  const fail = (error: string, why?: string, extra: Partial<SnmpReply> = {}): SnmpReply => ({ ok: false, vars: [], steps, error, why, ...extra });
  let bad: SnmpReply | undefined;
  /** the rights of this station, or the end of the request */
  const enter = (d: Device, srcIp: string): Rights | undefined => {
    if (!d.ios!.snmpCommunities.length && !d.ios!.snmp?.users?.length) {
      bad = fail(`Timeout: No Response from ${to}`, `${d.name}: no SNMP agent runs ("snmp-server community NAME ro" starts it)`);
      return undefined;
    }
    const r = rights(topo, d, ask, srcIp);
    if ('write' in r) return r;
    bad = r.error ? fail(r.error, r.silent) : fail(`Timeout: No Response from ${to}`, r.silent);
    return undefined;
  };
  const refuse = () => ({ vars: [] as [string, string][], ...(bad!.error!.startsWith('Timeout') ? { silent: bad!.why! } : { report: bad!.error! }) });
  const lost = (reason: string | undefined) => bad ?? fail(`Timeout: No Response from ${to}`, reason);

  if (op === 'walk') {
    const root = oids[0];
    const vars: VarBind[] = [];
    let at = root;
    let table: MibObject[] | undefined;
    let view: string | undefined;
    for (let end = false; !end && vars.length < max; ) {
      const x = exchange(ask.version === '1' || op !== 'walk' ? PDU.next : PDU.next, [[oidName(at), '']], (d, ip) => {
        const r = enter(d, ip);
        if (!r) return refuse();
        table = table ?? mibOf(topo, d, r.vlan);
        view = r.read;
        const next = table.find((o) => cmpOid(o.oid, at) > 0 && inView(d, view, o.oid));
        stats(d).get++;
        if (!next || !under(next.oid, root)) end = true;
        if (next && !end) {
          vars.push({ oid: next.oid, obj: next });
          at = next.oid;
        }
        return next ? { vars: [text(next)] } : { vars: [], status: ask.version === '1' ? 'noSuchName (2)' : 'endOfMibView' };
      });
      if (bad || x.reason) return lost(x.reason);
      // the rest of a long table comes the same way
      if (asked === 3 && x.d) {
        const d = x.d;
        const more = table!.filter((o) => cmpOid(o.oid, at) > 0 && under(o.oid, root) && inView(d, view, o.oid)).slice(0, max - vars.length);
        vars.push(...more.map((o) => ({ oid: o.oid, obj: o })));
        const s = stats(d);
        s.in += more.length;
        s.out += more.length;
        s.get += more.length;
        if (more.length) steps.push({ device: from, deviceName: src.name, kind: 'info', status: 'info', text: `${more.length} more questions and answers of the same kind bring the rest of the table` });
        end = true;
      }
    }
    if (!vars.length) {
      // a single object: snmpwalk asks for it directly
      const g = snmpRequest(topo, from, to, 'get', ask, [root]);
      if (g.ok && g.vars[0]?.obj) return { ...g, steps: [...steps, ...g.steps] };
      return { ok: true, vars: [{ oid: root, err: 'noSuchObject' }], steps };
    }
    return { ok: true, vars, steps };
  }

  let reply: SnmpReply | undefined;
  const x = exchange(PDU[op], oids.map((o, i) => [oidName(o), op === 'set' ? values[i]?.value ?? '' : '']), (d, ip) => {
    const r = enter(d, ip);
    if (!r) return refuse();
    const table = mibOf(topo, d, r.vlan);
    const s = stats(d);
    const vars: VarBind[] = [];
    if (op === 'set') {
      for (const [i, oid] of oids.entries()) {
        const o = table.find((y) => y.oid === oid);
        const v = values[i];
        const no = (status: string, why: string) => {
          reply = fail(`Error in packet.\nReason: ${status}\nFailed object: ${oidName(oid)}\n`, why, { status });
          return { vars: [] as [string, string][], status };
        };
        if (!r.write || (r.writeView && !inView(d, r.writeView, oid))) return no(ask.version === '1' ? 'noSuchName' : 'noAccess', ask.version === '3' ? 'the group of this user has no write view for it ("snmp-server group ... write VIEW")' : 'this community may only read ("snmp-server community NAME rw" may write)');
        if (!o) return no('noCreation (That table does not support row creation or that object can not ever be created)', 'there is no such object');
        if (!o.set) return no(ask.version === '1' ? 'noSuchName' : 'notWritable (That object does not support modification)', 'this object can only be read');
        if (o.type === 'INTEGER' ? !/^\d+$/.test(v.value) : v.type === 'i') return no('wrongType (The set datatype does not match the data type the agent expects)', o.type === 'INTEGER' ? 'it needs a number (type i)' : 'it needs a text (type s)');
        if (o.names && ![1, 2].includes(Number(v.value))) return no('wrongValue (The set value is illegal or unsupported in some way)', '1 = up, 2 = down');
      }
      const list: MibObject[] = [];
      for (const [i, oid] of oids.entries()) {
        const o = table.find((y) => y.oid === oid)!;
        o.set!(values[i].value);
        s.set++;
        list.push({ ...o, value: o.type === 'INTEGER' ? Number(values[i].value) : values[i].value });
      }
      topo.rev++;
      logMessage(topo, d, `%SYS-5-CONFIG_I: Configured from ${ip} by snmp`);
      reply = { ok: true, vars: list.map((o) => ({ oid: o.oid, obj: o })), steps };
      return { vars: list.map(text) };
    }
    const see = table.filter((o) => inView(d, r.read, o.oid));
    for (const oid of oids) {
      s.get++;
      if (op === 'get') {
        const o = see.find((y) => y.oid === oid);
        vars.push(o ? { oid, obj: o } : { oid, err: Object.values(OBJECTS).some((c) => under(oid, c.oid) && oid !== c.oid) ? 'noSuchInstance' : 'noSuchObject' });
      } else {
        const more = see.filter((y) => cmpOid(y.oid, oid) > 0).slice(0, op === 'bulk' ? 10 : 1);
        vars.push(...(more.length ? more.map((o) => ({ oid: o.oid, obj: o })) : [{ oid, err: 'endOfMibView' as const }]));
      }
    }
    const miss = vars.find((v) => v.err);
    if (miss && ask.version === '1') {
      reply = fail(`Error in packet\nReason: (noSuchName) There is no such variable name in this MIB.\nFailed object: ${oidName(miss.oid)}\n`, /\.0$|\.\d+$/.test(miss.oid) ? undefined : 'a single value needs its number at the end, for example sysName.0', { status: 'noSuchName' });
      return { vars: [], status: 'noSuchName (2)' };
    }
    reply = { ok: true, vars, steps };
    return { vars: vars.map((v) => (v.obj ? text(v.obj) : [oidName(v.oid), v.err!])) };
  });
  if (bad || x.reason) return lost(x.reason);
  return reply!;
}

// ---------------------------------------------------------------------------
// traps
// ---------------------------------------------------------------------------
export interface TrapEntry {
  t: number; // network time
  from: string; // address of the sender
  dev: string; // name of the device
  name: string; // "IF-MIB::linkDown"
  version: string;
  community: string;
  inform?: boolean;
  vars: string[];
}
/** kinds of "snmp-server enable traps": without a word all are on */
const wanted = (d: Device, kind: string) => (d.ios!.snmp?.traps ?? []).some((t) => t === '' || t === kind || kind.startsWith(`${t} `) || (t.startsWith(`${kind.split(' ')[0]} `) && kind.split(' ').slice(1).every((w) => t.toLowerCase().includes(w))));
let deep = 0;
export function sendTrap(topo: Topology, d: Device, kind: string, name: string, vars: [string, string, string | number][]) {
  const hosts = d.ios?.snmp?.hosts ?? [];
  if (!hosts.length || !wanted(d, kind) || deep > 2) return;
  deep++;
  try {
    for (const h of hosts) {
      const r = appRequest(topo, d.id, h.ip, 'udp', 162, 'SNMP trap', { commit: false, source: d.ios!.snmp!.source });
      const lines = [`DISMAN-EVENT-MIB::sysUpTimeInstance = Timeticks: ${ticks(Math.floor((netTime(topo) - (d.runtime.boot ?? 0)) / 10))}`, `SNMPv2-MIB::snmpTrapOID.0 = OID: ${name}`, ...vars.map(([n, t, v]) => `${n} = ${t}: ${v}`)];
      const inform = h.kind === 'informs';
      entitle(r.ask, inform ? 'SNMP Inform' : 'SNMP Trap', { note: name.replace(/^.*::/, ''), body: [['Version', h.version], ['Community', h.community], ['PDU', inform ? 'InformRequest' : h.version === '1' ? 'Trap' : 'SNMPv2-Trap'], ...lines.map((l) => l.split(' = ') as [string, string])] });
      // a trap gets no answer, an inform is confirmed
      if (r.answer && !inform) r.steps.splice(r.steps.findIndex((x) => x.msg === r.answer));
      else entitle(r.answer, 'SNMP GetResponse', { note: 'the inform has arrived' });
      record(r.steps);
      stats(d).trap++;
      if (debugging(d, 'snmp packets')) debugLine(topo, d, `SNMP: V${h.version === '1' ? '1' : '2'} Trap, type ${name.replace(/^.*::/, '')}, sent to ${h.ip}`);
      const far = r.ok ? r.device : undefined;
      if (!far || !isHostType(far.type)) continue;
      const l = (far.runtime.traps = far.runtime.traps ?? []);
      l.push({ t: netTime(topo), from: r.srcSeen ?? '', dev: d.name, name, version: h.version.split(' ')[0], community: h.community, ...(inform ? { inform: true } : {}), vars: lines });
      if (l.length > 200) l.splice(0, l.length - 200);
    }
  } finally {
    deep--;
  }
}
/** many log messages have a trap that says the same */
onSyslog((topo, d, msg) => {
  if (!d.ios?.snmp?.hosts?.length || !d.ios.snmp.traps?.length) return;
  let m = /^%LINK-\d-(?:UPDOWN|CHANGED): Interface (\S+), changed state to (administratively down|up|down)/.exec(msg);
  if (m) {
    const i = findIface(d, m[1]);
    if (!i || i.extra?.includes('no snmp trap link-status')) return;
    const n = ifIndexOf(d, i.name);
    const up = m[2] === 'up';
    sendTrap(topo, d, `snmp ${up ? 'linkup' : 'linkdown'}`, `IF-MIB::${up ? 'linkUp' : 'linkDown'}`, [[`IF-MIB::ifIndex.${n}`, 'INTEGER', n], [`IF-MIB::ifDescr.${n}`, 'STRING', i.name], [`IF-MIB::ifAdminStatus.${n}`, 'INTEGER', i.shutdown ? 'down(2)' : 'up(1)'], [`IF-MIB::ifOperStatus.${n}`, 'INTEGER', up ? 'up(1)' : 'down(2)']]);
    return;
  }
  if (/^%SYS-5-CONFIG_I/.test(msg)) return sendTrap(topo, d, 'config', 'CISCO-CONFIG-MAN-MIB::ciscoConfigManEvent', [['CISCO-CONFIG-MAN-MIB::ccmHistoryEventCommandSource.1', 'INTEGER', /by snmp/.test(msg) ? 'snmp(2)' : 'commandLine(1)']]);
  if (/^%SYS-5-RESTART/.test(msg)) return sendTrap(topo, d, 'snmp coldstart', 'SNMPv2-MIB::coldStart', []);
  if (/^%SNMP-5-WARMSTART/.test(msg)) return sendTrap(topo, d, 'snmp warmstart', 'SNMPv2-MIB::warmStart', []);
  if ((m = /^%OSPF-5-ADJCHG: Process \d+, Nbr (\S+) on (\S+) from \S+ to (\w+)/.exec(msg))) return sendTrap(topo, d, 'ospf', 'OSPF-TRAP-MIB::ospfNbrStateChange', [['OSPF-MIB::ospfNbrRtrId', 'IpAddress', m[1]], ['OSPF-MIB::ospfNbrState', 'INTEGER', m[3] === 'FULL' ? 'full(8)' : 'down(1)']]);
  if ((m = /^%BGP-5-ADJCHANGE: neighbor (\S+) (Up|Down)/i.exec(msg))) return sendTrap(topo, d, 'bgp', m[2].toLowerCase() === 'up' ? 'BGP4-MIB::bgpEstablished' : 'BGP4-MIB::bgpBackwardTransition', [['BGP4-MIB::bgpPeerRemoteAddr', 'IpAddress', m[1]]]);
  if ((m = /^%HSRP-\d-STATECHANGE: (\S+) Grp (\d+) state (\w+) -> (\w+)/.exec(msg))) return sendTrap(topo, d, 'hsrp', 'CISCO-HSRP-MIB::cHsrpStateChange', [['CISCO-HSRP-MIB::cHsrpGrpStandbyState', 'INTEGER', m[4].toLowerCase()]]);
  if ((m = /^%DUAL-5-NBRCHANGE:.*Neighbor (\S+) \((\S+)\) is (up|down)/.exec(msg))) return sendTrap(topo, d, 'eigrp', m[3] === 'up' ? 'CISCO-EIGRP-MIB::cEigrpNbrUpEvent' : 'CISCO-EIGRP-MIB::cEigrpNbrDownEvent', [['CISCO-EIGRP-MIB::cEigrpPeerAddr', 'IpAddress', m[1]]]);
  if ((m = /^%PORT_SECURITY-2-PSECURE_VIOLATION: .*MAC address (\S+) on port (\S+?)\.?$/.exec(msg))) return sendTrap(topo, d, 'port-security', 'CISCO-PORT-SECURITY-MIB::cpsSecureMacAddrViolation', [['CISCO-PORT-SECURITY-MIB::cpsIfSecureLastMacAddress', 'STRING', m[1]], ['IF-MIB::ifName', 'STRING', m[2]]]);
  if (wanted(d, 'syslog') && !(d.ios.snmp.traps ?? []).includes('')) sendTrap(topo, d, 'syslog', 'CISCO-SYSLOG-MIB::clogMessageGenerated', [['CISCO-SYSLOG-MIB::clogHistMsgText', 'STRING', msg]]);
});

export type { SimMsg };
