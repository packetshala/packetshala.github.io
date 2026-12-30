// The headers of a frame as they stand on the cable: every field with its length and value.
import type { SimStep } from './types';
import { ipToInt } from './ip';

export interface Field {
  label: string;
  bits: number;
  value: string;
  size?: number; // "Data": its real length in bytes (it is drawn shorter)
}
export interface Header {
  title: string;
  fields: Field[]; // drawn in rows of 32 bits
}

const hex = (n: number, digits: number) => `0x${n.toString(16).padStart(digits, '0')}`;
/** a number from a text, always the same for the same packet */
const num = (t: string, mod: number) => [...t].reduce((n, c) => (n * 33 + c.charCodeAt(0)) >>> 0, 5381) % mod;
const PROTO: Record<string, [number, string]> = { icmp: [1, 'ICMP'], tcp: [6, 'TCP'], udp: [17, 'UDP'], gre: [47, 'GRE'], esp: [50, 'ESP'], icmpv6: [58, 'ICMPv6'], ndp: [58, 'ICMPv6'], eigrp: [88, 'EIGRP'], ospf: [89, 'OSPF'], vrrp: [112, 'VRRP'] };
const ICMP: Record<string, number> = { echo: 8, 'echo-reply': 0, unreachable: 3, redirect: 5, 'time-exceeded': 11 };
const ICMP6: Record<string, number> = { echo: 128, 'echo-reply': 129, unreachable: 1, 'time-exceeded': 3, 'router-advertisement': 134 };
const SNAP: Record<string, [string, string]> = { CDP: ['0x2000', 'CDP'], VTP: ['0x2003', 'VTP'], DTP: ['0x2004', 'DTP'], PAgP: ['0x0104', 'PAgP'] };

/** the real checksum of an IPv4 header (RFC 791) */
export function ipChecksum(f: { tos: number; len: number; id: number; frag: number; ttl: number; proto: number; src: string; dst: string }): number {
  const [s, d] = [ipToInt(f.src), ipToInt(f.dst)];
  const w = [0x4500 | f.tos, f.len, f.id, f.frag, (f.ttl << 8) | f.proto, s >>> 16, s & 0xffff, d >>> 16, d & 0xffff];
  let n = w.reduce((a, b) => a + b, 0);
  while (n >> 16) n = (n & 0xffff) + (n >> 16);
  return ~n & 0xffff;
}

export function headersOf(s: SimStep): Header[] {
  const out: Header[] = [];
  const serial = s.enc === 'hdlc' || s.enc === 'ppp';
  const arp = s.l4 === 'arp';
  const id = num(`${s.msg?.id ?? 0}`, 65536);
  const upper = s.l4 === 'tcp' ? 20 : s.l4 === 'udp' || s.l4 === 'icmp' ? 8 : 0;
  const total = s.size ?? (s.l4 === 'icmp' ? 128 : 20 + upper + Math.max(8, JSON.stringify(s.msg?.body ?? '').length >> 1));
  /** what the frame carries, in bytes; Ethernet fills short data up to 46 */
  const load = arp ? 28 : total + (s.v6 ? 20 : 0);
  const type = arp ? '0x0806 (ARP)' : s.v6 ? '0x86dd (IPv6)' : '0x0800 (IPv4)';

  // ---- layer 2
  if (s.enc === 'frame-relay') {
    const dlci = Number(/DLCI (\d+)/.exec(s.text)?.[1] ?? 0);
    out.push({ title: 'Frame Relay frame (Cisco)', fields: [{ label: 'Flag', bits: 8, value: '01111110' }, { label: 'DLCI', bits: 10, value: dlci ? String(dlci) : 'the number of the circuit' }, { label: 'C/R', bits: 1, value: '0' }, { label: 'EA', bits: 2, value: '01' }, { label: 'FECN', bits: 1, value: '0' }, { label: 'BECN', bits: 1, value: '0' }, { label: 'DE', bits: 1, value: '0' }, { label: 'EtherType', bits: 16, value: type }, { label: 'Data', bits: 32, value: s.msg?.title ?? '', size: load }, { label: 'FCS', bits: 16, value: 'CRC-16' }] });
  } else if (serial) {
    const p = s.enc === 'ppp';
    out.push({ title: p ? 'PPP frame' : 'HDLC frame (Cisco)', fields: [{ label: 'Flag', bits: 8, value: '01111110' }, { label: 'Address', bits: 8, value: p ? '0xff' : '0x0f' }, { label: 'Control', bits: 8, value: p ? '0x03' : '0x00' }, { label: 'Protocol', bits: 16, value: s.l2proto ? (p ? '0xc021 (LCP)' : '0x8035 (SLARP)') : p ? (s.v6 ? '0x0057 (IPv6)' : '0x0021 (IPv4)') : type }, { label: 'Data', bits: 32, value: s.msg?.title ?? '', size: s.l2proto ? 14 : load }, { label: 'FCS', bits: 16, value: 'CRC-16' }, { label: 'Flag', bits: 8, value: '01111110' }] });
  } else if (s.srcMac || s.dstMac) {
    const f: Field[] = [{ label: 'Destination MAC', bits: 48, value: s.dstMac ?? '-' }, { label: 'Source MAC', bits: 48, value: s.srcMac ?? '-' }];
    if (s.tag !== undefined) f.push({ label: '802.1Q', bits: 16, value: '0x8100' }, { label: 'Priority', bits: 3, value: String(s.app === 'RTP' ? 5 : 0) }, { label: 'DEI', bits: 1, value: '0' }, { label: 'VLAN ID', bits: 12, value: String(s.tag) });
    const l2 = s.l2proto;
    const len = 46 + (s.msg?.body?.length ?? 0) * 8;
    if (l2 === 'LLDP') f.push({ label: 'Type', bits: 16, value: '0x88cc (LLDP)' });
    else if (l2 === 'LACP') f.push({ label: 'Type', bits: 16, value: '0x8809 (slow protocols)' });
    else if (l2 === 'STP' && s.dstMac?.startsWith('0180')) f.push({ label: 'Length', bits: 16, value: '38' }, { label: 'DSAP', bits: 8, value: '0x42' }, { label: 'SSAP', bits: 8, value: '0x42' }, { label: 'Control', bits: 8, value: '0x03' });
    else if (l2) f.push({ label: 'Length', bits: 16, value: String(len) }, { label: 'LLC', bits: 24, value: '0xaaaa03 (SNAP)' }, { label: 'OUI', bits: 24, value: '0x00000c (Cisco)' }, { label: 'PID', bits: 16, value: l2 === 'STP' ? '0x010b (PVST+)' : SNAP[l2]?.join(', ') ?? '-' });
    else f.push({ label: 'Type', bits: 16, value: type });
    const size = l2 === 'LLDP' || l2 === 'LACP' ? Math.max(46, len) : l2 === 'STP' && s.dstMac?.startsWith('0180') ? 35 : l2 ? len - 8 : s.enc === 'wifi' ? load : Math.max(46, load);
    f.push({ label: 'Data', bits: 32, value: s.msg?.title ?? '', size }, { label: 'FCS', bits: 32, value: 'CRC-32' });
    out.push({ title: s.enc === 'wifi' ? 'Wi-Fi frame (short form)' : l2 && l2 !== 'LLDP' && l2 !== 'LACP' ? 'IEEE 802.3 frame' : `Ethernet II frame${s.tag !== undefined ? ' with 802.1Q tag' : ''}`, fields: f });
  }
  // ---- ARP
  if (arp) {
    out.push({
      title: 'ARP',
      fields: [
        { label: 'Hardware type', bits: 16, value: '1 (Ethernet)' },
        { label: 'Protocol type', bits: 16, value: '0x0800 (IPv4)' },
        { label: 'HLEN', bits: 8, value: '6' },
        { label: 'PLEN', bits: 8, value: '4' },
        { label: 'Operation', bits: 16, value: s.op === 'reply' ? '2 (reply)' : '1 (request)' },
        { label: 'Sender MAC', bits: 48, value: s.srcMac ?? '-' },
        { label: 'Sender IP', bits: 32, value: s.srcIp ?? '-' },
        { label: 'Target MAC', bits: 48, value: s.op === 'reply' ? (s.dstMac ?? '-') : '0000.0000.0000 (unknown)' },
        { label: 'Target IP', bits: 32, value: s.dstIp ?? '-' },
      ],
    });
    return out;
  }
  // ---- layer 3
  if (s.v6 && (s.srcIp || s.dstIp))
    out.push({
      title: 'IPv6 header',
      fields: [
        { label: 'Version', bits: 4, value: '6' },
        { label: 'Traffic class', bits: 8, value: hex((s.dscp ?? 0) << 2, 2) },
        { label: 'Flow label', bits: 20, value: '0x00000' },
        { label: 'Payload length', bits: 16, value: String(total - 20) },
        { label: 'Next header', bits: 8, value: s.l4 && PROTO[s.l4] ? `${PROTO[s.l4][0]} (${PROTO[s.l4][1]})` : '59' },
        { label: 'Hop limit', bits: 8, value: String(s.ttl ?? 64) },
        { label: 'Source address', bits: 128, value: s.srcIp ?? '::' },
        { label: 'Destination address', bits: 128, value: s.dstIp ?? '-' },
      ],
    });
  else if (s.srcIp || s.dstIp) {
    const p = PROTO[s.l4 ?? ''] ?? [0, s.l4 ?? ''];
    const tos = (s.dscp ?? (s.l4 === 'ospf' || s.l4 === 'eigrp' ? 48 : 0)) << 2;
    const frag = s.df ? 0x4000 : 0;
    const [src, dst, ttl] = [s.srcIp || '0.0.0.0', s.dstIp || '0.0.0.0', s.ttl ?? 255];
    out.push({
      title: 'IPv4 header',
      fields: [
        { label: 'Version', bits: 4, value: '4' },
        { label: 'IHL', bits: 4, value: '5' },
        { label: 'DSCP', bits: 6, value: String(tos >> 2) },
        { label: 'ECN', bits: 2, value: '0' },
        { label: 'Total length', bits: 16, value: String(total) },
        { label: 'Identification', bits: 16, value: hex(id, 4) },
        { label: 'Flags', bits: 3, value: s.df ? 'DF' : '000' },
        { label: 'Fragment offset', bits: 13, value: '0' },
        { label: 'TTL', bits: 8, value: String(ttl) },
        { label: 'Protocol', bits: 8, value: `${p[0]} (${p[1]})` },
        { label: 'Header checksum', bits: 16, value: hex(ipChecksum({ tos, len: total, id, frag, ttl, proto: p[0], src, dst }), 4) },
        { label: 'Source address', bits: 32, value: src },
        { label: 'Destination address', bits: 32, value: dst },
      ],
    });
  }
  // ---- layer 4
  const sum = 'over the data too';
  if (s.l4 === 'icmp' || s.l4 === 'icmpv6' || s.l4 === 'ndp') {
    const v6 = s.l4 !== 'icmp';
    const t = s.l4 === 'ndp' ? (s.op === 'reply' ? 136 : 135) : ((v6 ? ICMP6 : ICMP)[s.icmpType ?? ''] ?? 0);
    const echo = s.icmpType === 'echo' || s.icmpType === 'echo-reply';
    out.push({ title: v6 ? 'ICMPv6 message' : 'ICMP message', fields: [{ label: 'Type', bits: 8, value: String(t) }, { label: 'Code', bits: 8, value: '0' }, { label: 'Checksum', bits: 16, value: sum }, ...(echo ? [{ label: 'Identifier', bits: 16, value: String(s.sport ?? 1) }, { label: 'Sequence number', bits: 16, value: '1' }, { label: 'Data', bits: 32, value: 'abcdefghijklmnop...' }] : s.l4 === 'ndp' ? [{ label: 'Target address', bits: 128, value: (s.op === 'reply' ? s.srcIp : s.dstIp) ?? '-' }] : [{ label: 'Unused', bits: 32, value: '0' }, { label: 'Data', bits: 32, value: 'the first bytes of the lost packet' }])] });
  }
  if (s.l4 === 'tcp') {
    const f = s.flags ?? '';
    const bit = (x: string) => (f.includes(x) ? x : '-');
    out.push({
      title: 'TCP header',
      fields: [
        { label: 'Source port', bits: 16, value: String(s.sport ?? 0) },
        { label: 'Destination port', bits: 16, value: String(s.dport ?? 0) },
        { label: 'Sequence number', bits: 32, value: f.includes('SYN') ? '0 (relative)' : '1 (relative)' },
        { label: 'Acknowledgment number', bits: 32, value: f === 'SYN' ? '0 (not used yet)' : '1 (relative)' },
        { label: 'Offset', bits: 4, value: '5' },
        { label: 'Reserved', bits: 4, value: '0' },
        { label: 'Flags', bits: 8, value: ['PSH', 'ACK', 'RST', 'SYN', 'FIN'].map(bit).filter((x) => x !== '-').join(' ') || '0' },
        { label: 'Window', bits: 16, value: '65535' },
        { label: 'Checksum', bits: 16, value: sum },
        { label: 'Urgent pointer', bits: 16, value: '0' },
      ],
    });
  }
  if (s.l4 === 'udp') out.push({ title: 'UDP header', fields: [{ label: 'Source port', bits: 16, value: String(s.sport ?? 0) }, { label: 'Destination port', bits: 16, value: String(s.dport ?? 0) }, { label: 'Length', bits: 16, value: String(total - 20) }, { label: 'Checksum', bits: 16, value: sum }] });
  return out;
}

/** split the fields into rows of 32 bits; a long field takes several rows */
export function rowsOf(h: Header): { label: string; value: string; from: number; width: number; more?: boolean }[][] {
  const rows: { label: string; value: string; from: number; width: number; more?: boolean }[][] = [[]];
  let at = 0;
  for (const f of h.fields) {
    let left = f.bits;
    let first = true;
    // an address of 48 bits starts in a row of its own when it would be cut into small pieces
    while (left > 0) {
      const w = Math.min(left, 32 - at);
      rows[rows.length - 1].push({ label: f.label, value: f.value, from: at, width: w, ...(first ? {} : { more: true }) });
      left -= w;
      at += w;
      first = false;
      if (at === 32) {
        at = 0;
        if (left > 0 || f !== h.fields[h.fields.length - 1]) rows.push([]);
      }
    }
  }
  return rows.filter((r) => r.length);
}
