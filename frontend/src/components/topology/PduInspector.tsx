import type { DeviceType, SimStep } from '../../engine/types';
import { tagsOf, type Changes, type FlowField } from '../../engine/flow';
import { isHostType, isSwitchType } from '../../engine/devices';
import { cx } from '../ui';

const ICMP4: Record<string, string> = { echo: '8 (Echo Request)', 'echo-reply': '0 (Echo Reply)', unreachable: '3 (Destination Unreachable)', 'time-exceeded': '11 (Time Exceeded)' };
const ICMP6: Record<string, string> = { echo: '128 (Echo Request)', 'echo-reply': '129 (Echo Reply)', unreachable: '1 (Destination Unreachable)', 'time-exceeded': '3 (Time Exceeded)' };
const PROTO_NUM: Record<string, string> = { icmp: '1 (ICMP)', icmpv6: '58 (ICMPv6)', tcp: '6 (TCP)', udp: '17 (UDP)', ospf: '89 (OSPF)', eigrp: '88 (EIGRP)', gre: '47 (GRE)', esp: '50 (ESP, IPsec)', ndp: '58 (ICMPv6)' };
const WELL_KNOWN: Record<number, string> = { 20: 'FTP-data', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 67: 'DHCP server', 68: 'DHCP client', 69: 'TFTP', 80: 'HTTP', 110: 'POP3', 123: 'NTP', 161: 'SNMP', 443: 'HTTPS', 514: 'Syslog', 1720: 'H.323', 2000: 'SCCP' };
const FRAME = { 'frame-relay': 'Frame Relay frame', hdlc: 'HDLC frame (serial line)', ppp: 'PPP frame (serial line)', wifi: 'Wi-Fi frame (802.11)' };

const isGroup = (mac?: string) => !!mac && /^(ffff|3333|0100)/i.test(mac);

/** what the protocols of the devices are for */
const WHY: Record<string, string> = {
  STP: 'Switches find loops with BPDUs. The root bridge sends one every 2 seconds, and every switch sends its own on. When BPDUs stay away for 20 seconds, spanning tree calculates again.',
  CDP: 'CDP tells direct neighbours who you are. It works without IP addresses, so it helps to find out what is connected ("show cdp neighbors"). Switch it off towards strangers: "no cdp enable".',
  LLDP: 'LLDP does the same as CDP, but as a standard for all vendors. On Cisco devices it has to be switched on: "lldp run".',
  DTP: 'With DTP two switch ports agree on a trunk. Attackers can use it too, so give access ports "switchport mode access" and trunks "switchport nonegotiate".',
  VTP: 'VTP copies the VLAN list from a server to the other switches of its domain. The higher revision number wins: an old switch with a high number can delete all VLANs.',
  LACP: 'LACP (IEEE 802.3ad) bundles several cables to one EtherChannel. At least one side must be "active".',
  PAgP: 'PAgP is the EtherChannel protocol of Cisco. At least one side must be "desirable".',
  PPP: 'LCP keeps a PPP link under control. When the echo has no answer several times, the line protocol goes down.',
  HDLC: 'Every 10 seconds both ends of a serial line send a keepalive. Three misses take the line protocol down.',
};

/** one or two sentences on what happens in this step */
function helpFor(s: SimStep, type?: DeviceType): string {
  if (s.l2proto) return WHY[s.l2proto] ?? '';
  if (s.l4 === 'ospf') return 'Hellos find neighbours and keep them. Area, hello and dead time, mask and authentication must fit on both sides. After 40 seconds without a hello the neighbour is gone.';
  if (s.l4 === 'eigrp') return 'EIGRP says hello every 5 seconds. The AS number and the K values must be the same. After 15 seconds of silence the neighbour is gone.';
  if (s.app === 'RIP') return 'RIP sends its whole table every 30 seconds. Every router adds 1 to the number of hops; 16 means unreachable.';
  if (s.app === 'HSRP' || s.l4 === 'vrrp') return 'The routers of a group watch each other. When the active one is silent for the hold time, the next one takes over the virtual address and its MAC address, and the PCs notice nothing.';
  if (s.icmpType === 'router-advertisement') return 'With router advertisements IPv6 hosts find their gateway and the prefix of the network. With SLAAC they build their own address from it.';
  if (s.kind === 'drop') return 'The packet ends here. The reason is in the text above: this is where troubleshooting starts.';
  if (s.kind === 'deliver') return 'This device owns the destination address: it takes the packet out of the frame and hands it to ICMP, TCP or UDP and to the program.';
  if (s.kind === 'nat') return 'NAT writes a new address into the packet (with PAT also a new port) and remembers it, so that the answer can be translated back.';
  if (s.kind === 'acl') return 'An access list is read from the top: the first line that fits decides. Every list ends with an invisible "deny any".';
  if (s.kind === 'fw') return 'The firewall compares the packet with the rules between its zones. The answers of a permitted connection are let back in.';
  if (s.kind === 'vpn') return 'Tunnel: the whole IP packet becomes the data of a new packet between the two tunnel ends (GRE, IP protocol 47, or IPsec ESP, protocol 50). The routers in between see only the outer addresses.';
  if (s.kind === 'l3')
    return type && isHostType(type)
      ? 'The sender compares its own network with the destination. Same network: send it directly. Another network: send it to the default gateway.'
      : 'The router takes the packet out of the frame, looks for the most exact route (longest prefix), takes 1 off the TTL (hop limit) and builds a new frame for the next hop.';
  if (s.kind === 'arp') return s.op === 'reply' ? 'Only the owner of the address answers, straight to the one who asked. The sender keeps the answer in its ARP table and does not have to ask again.' : 'ARP finds the MAC address of an IPv4 address. The question is a broadcast (FFFF.FFFF.FFFF), so everyone in this network hears it.';
  if (s.kind === 'ndp') return 'IPv6 has no ARP. Neighbor Discovery asks with a Neighbor Solicitation (ICMPv6 type 135, a multicast), and the owner answers with a Neighbor Advertisement (type 136).';
  if (s.app === 'DHCP' && (s.op === 'DISCOVER' || s.op === 'REQUEST') && s.kind === 'info') return 'The client has no address yet: it sends from 0.0.0.0 to everybody (UDP port 68 to 67). The four messages are Discover, Offer, Request, Ack: DORA.';
  if (s.app === 'DHCP' && s.kind === 'info' && s.op) return 'The server (or the relay agent) answers to the MAC address of the client. The client may use the address only after the ACK.';
  if (s.kind === 'l2') {
    if (isGroup(s.dstMac) && type && isSwitchType(type)) return 'A switch sends a broadcast out of every port of the same VLAN, except the one it came in on. A router does not pass it on.';
    if (type && isSwitchType(type)) return 'A switch looks up the destination MAC address in its MAC address table and sends the frame out of that one port. The IP packet inside stays the same.';
    if (type === 'hub') return 'A hub does not read the frame: it repeats the signal out of all other ports. Everyone sees it, and only one device may send at a time.';
    if (type === 'ap') return 'An access point is a bridge between the radio and the cable: same network, other kind of frame.';
    return 'The packet travels in a frame that is only for this one network: from the MAC address of the sending port to the MAC address of the next hop. The IP addresses stay the same all the way (only NAT changes them).';
  }
  return '';
}

type Row = [string, string | number | undefined, FlowField?];

function Layer({ n, title, rows, tone, changes }: { n: string; title: string; rows: Row[]; tone: string; changes: Changes }) {
  const shown = rows.filter(([, v, f]) => (v !== undefined && v !== '') || (f && changes[f]));
  if (!shown.length) return null;
  const say = (f: FlowField, v: string | number | undefined) => (v === undefined || v === '' ? 'none' : f === 'tag' && typeof v === 'number' ? `VLAN ${v}` : v);
  return (
    <div className={cx('rounded border-l-4 bg-panel px-2 py-1', tone)}>
      <div className="text-[11px] font-semibold">
        <span className="mr-1 text-muted">{n}</span>
        {title}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 font-mono text-[11px]">
        {shown.map(([k, v, f]) => {
          const c = f && changes[f];
          return (
            <div key={k} className="contents">
              <dt className="text-muted">{k}</dt>
              <dd className="break-words">
                {c ? (
                  <>
                    <span className="text-muted line-through">{say(f, c.before)}</span> → <b className="text-accent">{say(f, v)}</b>
                  </>
                ) : (
                  v
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

/** the layers of the packet at one step, and what the device changed in them */
export function PduInspector({ s, changes, type, names }: { s: SimStep; changes: Changes; type?: DeviceType; names: (id: string) => string }) {
  const v6 = !!s.v6;
  const l4 = s.l4;
  const isArp = l4 === 'arp';
  const isNdp = l4 === 'ndp';
  const etherType = isArp ? '0x0806 (ARP)' : v6 || isNdp ? '0x86DD (IPv6)' : s.srcIp || s.dstIp ? '0x0800 (IPv4)' : undefined;
  const portName = (p?: number) => (p === undefined ? undefined : `${p}${WELL_KNOWN[p] ? ` (${WELL_KNOWN[p]})` : ''}`);
  // SYN, ACK and RST carry no data of the program yet
  const data = s.app && s.msg?.proto !== 'TCP' && !isArp && !isNdp;
  const serial = s.enc === 'hdlc' || s.enc === 'ppp' || s.enc === 'frame-relay';
  const inSwitch = !!type && isSwitchType(type) && s.vlan !== undefined;
  const help = helpFor(s, type);
  const P = { changes };
  return (
    <div className="space-y-1">
      {data && <Layer {...P} n="L7" title={`Application: ${s.app}`} tone="border-violet-500" rows={[['Message', s.msg?.title], ...(s.msg?.body?.length ? (s.msg.body as Row[]) : ([['Content', s.msg?.note]] as Row[]))]} />}
      {!data && s.msg?.body && !isArp && <Layer {...P} n={s.l2proto ? 'L2' : 'L3'} title={s.msg.title} tone="border-amber-500" rows={s.msg.body as Row[]} />}
      {l4 === 'tcp' && <Layer {...P} n="L4" title="TCP segment" tone="border-amber-500" rows={[['Src port', portName(s.sport), 'sport'], ['Dst port', portName(s.dport), 'dport'], ['Flags', s.flags]]} />}
      {l4 === 'udp' && <Layer {...P} n="L4" title="UDP datagram" tone="border-amber-500" rows={[['Src port', portName(s.sport), 'sport'], ['Dst port', portName(s.dport), 'dport']]} />}
      {(l4 === 'icmp' || l4 === 'icmpv6') && <Layer {...P} n="L3" title={v6 ? 'ICMPv6 message' : 'ICMP message'} tone="border-amber-500" rows={[['Type', s.icmpType ? ((v6 ? ICMP6 : ICMP4)[s.icmpType] ?? s.icmpType) : undefined]]} />}
      {isNdp && <Layer {...P} n="L3" title="ICMPv6 Neighbor Discovery" tone="border-amber-500" rows={[['Type', s.op === 'reply' ? '136 (Neighbor Advertisement)' : '135 (Neighbor Solicitation)']]} />}
      {s.inner && <Layer {...P} n="L3" title={l4 === 'esp' ? 'Inside (encrypted on the way)' : 'Inside the tunnel'} tone="border-lime-600" rows={[['Packet', s.inner.what], ['Src', s.inner.srcIp], ['Dst', s.inner.dstIp]]} />}
      {isArp ? (
        <Layer
          {...P}
          n="L2.5"
          title="ARP"
          tone="border-sky-500"
          rows={[
            ['Operation', s.op === 'reply' ? '2 (Reply)' : '1 (Request)'],
            ['Sender', [s.srcIp, s.srcMac].filter(Boolean).join('  ')],
            ['Target', s.op === 'reply' ? [s.dstIp, s.dstMac].filter(Boolean).join('  ') : `${s.dstIp ?? ''}  MAC unknown`],
          ]}
        />
      ) : (
        (s.srcIp || s.dstIp) && (
          <Layer
            {...P}
            n="L3"
            title={v6 ? 'IPv6 header' : 'IPv4 header'}
            tone="border-sky-500"
            rows={[
              ['Src', s.srcIp, 'srcIp'],
              ['Dst', s.dstIp, 'dstIp'],
              [v6 ? 'Hop limit' : 'TTL', s.ttl, 'ttl'],
              [v6 ? 'Next header' : 'Protocol', l4 ? (PROTO_NUM[l4] ?? l4) : undefined],
              ['DSCP', s.dscp || undefined],
              ['Size', s.size ? `${s.size} bytes${s.df ? ', do not fragment' : ''}` : undefined],
            ]}
          />
        )
      )}
      {serial ? (
        <Layer {...P} n="L2" title={FRAME[s.enc!]} tone="border-emerald-500" rows={[['Address', s.enc === 'frame-relay' ? 'a DLCI instead of MAC addresses' : 'no MAC addresses: only two ends'], ['Protocol', etherType]]} />
      ) : (
        (s.srcMac || s.dstMac) && (
          <Layer
            {...P}
            n="L2"
            title={s.l2proto && s.l2proto !== 'LLDP' && s.l2proto !== 'LACP' ? `IEEE 802.3 frame${s.tag !== undefined ? ' + 802.1Q tag' : ''}` : s.enc ? FRAME[s.enc] : s.tag !== undefined ? 'Ethernet II + 802.1Q tag' : 'Ethernet II frame'}
            tone="border-emerald-500"
            rows={[
              ['Dst MAC', isGroup(s.dstMac) ? `${s.dstMac} (${/^ffff/i.test(s.dstMac!) ? 'broadcast' : 'multicast'})` : s.dstMac, 'dstMac'],
              ['Src MAC', s.srcMac, 'srcMac'],
              ['802.1Q tag', s.wires ? tagsOf(s, names) : s.tag !== undefined ? `VLAN ${s.tag}` : inSwitch && s.linkId ? `none (VLAN ${s.vlan} only inside the switch)` : undefined, 'tag'],
              ['EtherType', s.l2proto ? undefined : etherType],
            ]}
          />
        )
      )}
      {(s.inIface || s.outIface) && <Layer {...P} n="L1" title="Ports" tone="border-zinc-500" rows={[['In', s.inIface], ['Out', s.wires ? `${s.wires.length} cables` : s.outIface]]} />}
      {help && <p className="pt-0.5 text-[11px] leading-snug text-muted">{help}</p>}
    </div>
  );
}
