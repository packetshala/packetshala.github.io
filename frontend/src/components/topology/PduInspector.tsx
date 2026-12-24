import { useState } from 'react';
import type { SimStep } from '../../engine/types';
import { cx } from '../ui';

const ICMP4: Record<string, string> = { echo: '8 (Echo Request)', 'echo-reply': '0 (Echo Reply)', unreachable: '3 (Destination Unreachable)', 'time-exceeded': '11 (Time Exceeded)' };
const ICMP6: Record<string, string> = { echo: '128 (Echo Request)', 'echo-reply': '129 (Echo Reply)', unreachable: '1 (Destination Unreachable)', 'time-exceeded': '3 (Time Exceeded)' };
const PROTO_NUM: Record<string, string> = { icmp: '1 (ICMP)', icmpv6: '58 (ICMPv6)', tcp: '6 (TCP)', udp: '17 (UDP)', ospf: '89 (OSPF)', eigrp: '88 (EIGRP)', gre: '47 (GRE)', esp: '50 (ESP, IPsec)', ndp: '58 (ICMPv6)' };
const WELL_KNOWN: Record<number, string> = { 20: 'FTP-data', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 67: 'DHCP server', 68: 'DHCP client', 69: 'TFTP', 80: 'HTTP', 110: 'POP3', 123: 'NTP', 161: 'SNMP', 443: 'HTTPS', 514: 'Syslog' };

const KIND_HELP: Record<SimStep['kind'], string> = {
  vpn: 'Tunnel. The whole IP packet becomes the data of a new packet between the two tunnel ends (GRE, IP protocol 47, or IPsec ESP, protocol 50). The routers in between see only the outer addresses. The other end removes the outer header and routes the original packet.',
  l2: 'A switch forwards the frame by looking up the destination MAC address in its MAC address table (it learns source MACs as frames arrive). The IP packet inside is not changed.',
  l3: 'Layer 3 decision. A host checks whether the destination is on its own subnet (send directly) or off-link (send to the default gateway). A router (or L3 switch) removes the old Ethernet header, finds the longest-prefix match in its routing table, decrements TTL / hop limit, and builds a new frame for the next hop.',
  arp: 'ARP maps an IPv4 address to a MAC address. The request is a broadcast (FFFF.FFFF.FFFF); only the owner of the IP replies, by unicast.',
  ndp: 'IPv6 has no ARP. Neighbor Discovery (ICMPv6 types 135/136) sends a Neighbor Solicitation to the solicited-node multicast group (FF02::1:FFxx:xxxx); the owner answers with a Neighbor Advertisement.',
  nat: 'NAT rewrites the inside local address to an inside global address (and the port, with PAT/overload). The translation is stored so the reply can be translated back.',
  acl: 'An access list is checked top-down; the first matching line decides permit or deny. Every ACL ends with an invisible "deny any".',
  fw: 'The firewall compares the packet with its zone-based policy rules. Return traffic of a permitted session is allowed back statefully.',
  deliver: 'The destination owns this IP address, so the packet is passed up the stack (de-encapsulation) to ICMP / TCP / UDP and the application.',
  drop: 'The packet was discarded here. The reason is shown above - this is where troubleshooting starts.',
  info: 'Information about this step.',
};

function Layer({ n, title, rows, tone }: { n: string; title: string; rows: [string, string | number | undefined][]; tone: string }) {
  const shown = rows.filter(([, v]) => v !== undefined && v !== '');
  if (!shown.length) return null;
  return (
    <div className={cx('rounded border-l-4 bg-panel px-2 py-1', tone)}>
      <div className="text-[11px] font-semibold">
        <span className="mr-1 text-muted">{n}</span>
        {title}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 font-mono text-[11px]">
        {shown.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="break-all">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** OSI-layer breakdown of the PDU at one simulation step (like a simulation-mode packet inspector) */
export function PduInspector({ s }: { s: SimStep }) {
  const [open, setOpen] = useState(true);
  const v6 = !!s.v6;
  const l4 = s.l4 ?? (s.proto?.toLowerCase().includes('icmp') ? (v6 ? 'icmpv6' : 'icmp') : undefined);
  const isArp = l4 === 'arp' || s.kind === 'arp';
  const isNdp = l4 === 'ndp' || s.kind === 'ndp';
  const etherType = isArp ? '0x0806 (ARP)' : v6 || isNdp ? '0x86DD (IPv6)' : s.srcIp || s.dstIp ? '0x0800 (IPv4)' : undefined;
  const portName = (p?: number) => (p === undefined ? undefined : `${p}${WELL_KNOWN[p] ? ` (${WELL_KNOWN[p]})` : ''}`);
  const app = s.app ?? (s.dport && WELL_KNOWN[s.dport]) ?? (s.sport && WELL_KNOWN[s.sport]) ?? undefined;

  return (
    <div className="mt-2">
      <button className="cursor-pointer text-[11px] font-semibold text-accent" onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} PDU details (OSI layers)
      </button>
      {open && (
        <div className="mt-1 space-y-1">
          {app && !isArp && !isNdp && <Layer n="L7" title="Application" tone="border-violet-500" rows={[['Protocol', app]]} />}
          {!isArp && !isNdp && (l4 === 'tcp' || l4 === 'udp') && (
            <Layer n="L4" title={l4 === 'tcp' ? 'TCP segment' : 'UDP datagram'} tone="border-amber-500" rows={[['Src port', portName(s.sport)], ['Dst port', portName(s.dport)], ...(l4 === 'tcp' ? ([['Note', 'connection-oriented (3-way handshake, sequence numbers, ACKs)']] as [string, string][]) : ([['Note', 'connectionless, no handshake']] as [string, string][]))]} />
          )}
          {!isArp && !isNdp && (l4 === 'icmp' || l4 === 'icmpv6') && (
            <Layer n="L3" title={v6 ? 'ICMPv6 message' : 'ICMP message'} tone="border-amber-500" rows={[['Type', s.icmpType ? (v6 ? ICMP6 : ICMP4)[s.icmpType] ?? s.icmpType : undefined]]} />
          )}
          {isNdp && <Layer n="L3" title="ICMPv6 Neighbor Discovery" tone="border-amber-500" rows={[['Type', '135 Neighbor Solicitation / 136 Neighbor Advertisement'], ['Purpose', 'resolve an IPv6 address to a MAC (replaces ARP)']]} />}
          {isArp ? (
            <Layer n="L2.5" title="ARP" tone="border-sky-500" rows={[['Operation', s.dstMac?.toLowerCase() === 'ffff.ffff.ffff' ? '1 (Request)' : 'Request / Reply'], ['Sender IP', s.srcIp], ['Target IP', s.dstIp]]} />
          ) : (
            (s.srcIp || s.dstIp) && (
              <Layer
                n="L3"
                title={v6 ? 'IPv6 header' : 'IPv4 header'}
                tone="border-sky-500"
                rows={[
                  ['Src', s.srcIp],
                  ['Dst', s.dstIp],
                  [v6 ? 'Hop limit' : 'TTL', s.ttl],
                  [v6 ? 'Next header' : 'Protocol', l4 ? PROTO_NUM[l4] ?? l4 : undefined],
                  ...(v6 ? ([['Version', '6 (40-byte fixed header, no checksum)']] as [string, string][]) : ([['Version', '4']] as [string, string][])),
                ]}
              />
            )
          )}
          {(s.srcMac || s.dstMac) && (
            <Layer
              n="L2"
              title={s.vlan !== undefined ? 'Ethernet II + 802.1Q tag' : 'Ethernet II frame'}
              tone="border-emerald-500"
              rows={[
                ['Dst MAC', s.dstMac],
                ['Src MAC', s.srcMac],
                ['802.1Q VLAN', s.vlan],
                ['EtherType', etherType],
              ]}
            />
          )}
          {(s.inIface || s.outIface) && (
            <Layer n="L1" title="Physical" tone="border-zinc-500" rows={[['In port', s.inIface], ['Out port', s.outIface]]} />
          )}
          <p className="text-[11px] leading-snug text-muted">{KIND_HELP[s.kind]}</p>
        </div>
      )}
    </div>
  );
}
