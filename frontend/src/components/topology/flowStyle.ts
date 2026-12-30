// Colours and short names of the packet flow, shared by the panel and the canvas.
import type { DeviceType, Link, SimStep } from '../../engine/types';
import { protoOf, wiresOf } from '../../engine/flow';
import { isHostType, isSwitchType, passes, template } from '../../engine/devices';

/** white text on each of these is easy to read (contrast 4.5 : 1 or more) */
const COLOR: Record<string, string> = {
  ICMP: '#2468d0',
  ICMPv6: '#2468d0',
  ARP: '#b45309',
  NDP: '#b45309',
  DHCP: '#0f766e',
  DHCPv6: '#0f766e',
  DNS: '#7c3aed',
  TCP: '#475569',
  HTTP: '#be185d',
  HTTPS: '#be185d',
  SMTP: '#0e7490',
  POP3: '#0e7490',
  GRE: '#4d7c0f',
  ESP: '#4d7c0f',
  RTP: '#86198f',
  SCCP: '#86198f',
  'H.323': '#86198f',
  // what devices send by themselves
  STP: '#a16207',
  CDP: '#0369a1',
  LLDP: '#0369a1',
  DTP: '#6d28d9',
  VTP: '#6d28d9',
  LACP: '#6d28d9',
  PAgP: '#6d28d9',
  OSPF: '#15803d',
  EIGRP: '#0f766e',
  RIP: '#9f1239',
  RIPng: '#9f1239',
  BGP: '#3730a3',
  HSRP: '#c2410c',
  VRRP: '#c2410c',
  GLBP: '#c2410c',
  PPP: '#57534e',
  HDLC: '#57534e',
  'Frame Relay': '#57534e',
  NTP: '#155e75',
  Syslog: '#4b5563',
  SNMP: '#4b5563',
  RADIUS: '#a21caf',
  'TACACS+': '#a21caf',
  Telnet: '#b91c1c',
  SSH: '#166534',
  SCP: '#166534',
  SFTP: '#166534',
  FTP: '#1d4ed8',
  TFTP: '#1d4ed8',
};
export const protoColor = (p: string): string => COLOR[p] ?? '#475569';
export const stepColor = (s: SimStep | undefined): string => protoColor(protoOf(s));

const ICMP_SHORT: Record<string, string> = { echo: 'request', 'echo-reply': 'reply', unreachable: 'unreachable', 'time-exceeded': 'time exceeded' };

/** the few words an envelope carries on the canvas */
export function shortLabel(s: SimStep): string {
  const p = protoOf(s);
  if (p === 'ARP' || p === 'NDP') return `${p} ${s.op ?? ''}`.trim();
  if ((p === 'ICMP' || p === 'ICMPv6') && s.icmpType) return `${p} ${ICMP_SHORT[s.icmpType] ?? s.icmpType}`;
  return s.msg?.title ?? p;
}

/** what the device does in this step */
export function kindLabel(s: SimStep, type?: DeviceType): string {
  if (s.l2proto) return s.l2proto;
  switch (s.kind) {
    case 'l2':
      if (!type) return 'Frame';
      if (isSwitchType(type)) return 'Switch';
      return type === 'hub' ? 'Hub' : type && passes(type) ? template(type).label : type === 'ap' ? 'Access point' : type === 'cloud' ? 'WAN' : type === 'ipphone' && s.inIface ? 'Phone switch' : 'Frame sent';
    case 'l3':
      return type && isHostType(type) ? 'Same network?' : 'Route lookup';
    case 'arp':
      return s.op === 'reply' ? 'ARP reply' : 'ARP request';
    case 'ndp':
      return s.op === 'reply' ? 'NDP reply' : 'NDP request';
    case 'nat':
      return 'NAT';
    case 'acl':
      return 'ACL';
    case 'fw':
      return 'Firewall';
    case 'vpn':
      return 'VPN tunnel';
    case 'deliver':
      return 'Delivered';
    case 'drop':
      return 'Dropped';
    default:
      return s.op ? `${s.msg?.proto ?? ''} ${s.op}`.trim() : s.msg?.proto ?? 'Info';
  }
}

/** does a step use this cable, and which way? 1 = from end a to end b, -1 = from b to a, 2 = both, 0 = not at all */
export function wayOn(s: SimStep | undefined, l: Link): 0 | 1 | -1 | 2 {
  let r: 0 | 1 | -1 | 2 = 0;
  for (const w of wiresOf(s)) {
    if (w.linkId !== l.id) continue;
    const d = w.from === l.a.device ? 1 : -1;
    r = r === 0 || r === d ? d : 2;
  }
  return r;
}

/** milliseconds a step stays on the screen at speed 1x */
export const stepTime = (s: SimStep | undefined): number => (wiresOf(s).length ? 1600 : 1200);
export const SPEEDS = [0.5, 1, 2, 4] as const;
