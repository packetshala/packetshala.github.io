// "Challenge": before a step is shown, a question about it. What will this device do now?
import type { Device, SimStep, Topology } from './types';
import { wiresOf } from './flow';
import { getState } from './compute';
import { findIface, isHostType, isSwitchType, shortIfName } from './devices';
import { maskToPrefix } from './ip';
import { visitAt } from './osi';

export interface Question {
  q: string;
  options: string[];
  answer: number;
  why: string;
}

/** the same order of the options every time for the same question */
function mix(right: string, wrong: (string | undefined)[], seed: string): { options: string[]; answer: number } {
  const all = [right, ...[...new Set(wrong.filter((x): x is string => !!x && x !== right))].slice(0, 3)];
  const n = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const keyed = all.map((x, k) => ({ x, k: (n * (k + 3) * 2654435761) >>> 0 }));
  keyed.sort((a, b) => a.k - b.k);
  const options = keyed.map((y) => y.x);
  return { options, answer: options.indexOf(right) };
}
const make = (q: string, right: string, wrong: (string | undefined)[], why: string): Question | undefined => {
  const m = mix(right, wrong, q);
  return m.options.length < 2 ? undefined : { q, ...m, why };
};

/** a question about step i; undefined: there is nothing good to ask here */
export function questionFor(topo: Topology, steps: SimStep[], i: number): Question | undefined {
  const s = steps[i];
  const d: Device | undefined = s && topo.devices[s.device];
  if (!s || !d) return undefined;
  const st = getState(topo);
  const v = visitAt(topo, steps, i);
  const inn = v?.in;
  const w = wiresOf(s);
  const sw = isSwitchType(d.type);

  // ---- a switch and its ports
  if (s.kind === 'l2' && sw && inn && s.vlan !== undefined && s.l2proto === undefined) {
    const names = [...new Set(topo.links.flatMap((l) => (l.a.device === d.id ? [l.a.iface] : l.b.device === d.id ? [l.b.iface] : [])))].map(shortIfName);
    const from = s.inIface ? shortIfName(s.inIface) : 'the port it came in by';
    if (s.wires || /^ffff/i.test(s.dstMac ?? ''))
      return make(`${d.name} gets a frame for ${s.dstMac} (${/^ffff/i.test(s.dstMac ?? '') ? 'broadcast' : 'a group address'}) on ${from}. Where does it send it?`, `Out of all other ports of VLAN ${s.vlan}`, ['Back to the sender only', 'Nowhere: switches stop broadcasts', `Out of all ports, also ${from}`], 'A switch floods broadcasts, multicasts and unknown addresses inside the VLAN, but never out of the port they came in by.');
    const right = shortIfName(s.outIface ?? '');
    return make(`${d.name} gets a frame for ${s.dstMac} on ${from}. What does it do?`, `It sends it out of ${right} only`, [...names.filter((n) => n !== right && n !== from).slice(0, 1).map((n) => `It sends it out of ${n} only`), 'It floods it out of all other ports', `It changes the MAC addresses and sends it out of ${right}`, 'It looks at the IP address and its routing table'], `The MAC table says that ${s.dstMac} is behind ${right}. A switch does not change the frame.`);
  }
  if (s.kind === 'l2' && d.type === 'hub') return make(`A frame reaches the hub ${d.name}. Who gets it?`, 'Everybody who is connected to the hub', ['Only the receiver', 'Only the devices of the same VLAN', 'Nobody: a hub needs an IP address'], 'A hub works on layer 1: it repeats the signal on all other ports.');

  // ---- a router and its table
  if (s.kind === 'l3' && !isHostType(d.type)) {
    const routes = (st.routes.get(d.id) ?? []).filter((r) => r.code !== 'L' && !r.hidden);
    const m = /matched (\S+) (\S+)\/(\d+)/.exec(s.text);
    const text = (r: { code: string; prefix: string; mask: string; nh: { ip?: string; iface?: string }[] }) => `${r.code.trim()} ${r.prefix}/${maskToPrefix(r.mask)}${r.nh[0]?.ip ? ` via ${r.nh[0].ip}` : `, ${shortIfName(r.nh[0]?.iface ?? '')}`}`;
    const hit = m && routes.find((r) => r.prefix === m[2] && maskToPrefix(r.mask) === Number(m[3]));
    if (hit) return make(`${d.name} has a packet for ${s.dstIp}. Which route does it take?`, text(hit), [...routes.filter((r) => r !== hit).slice(0, 3).map(text), 'None: it throws the packet away'], 'The longest prefix wins: the route that fits the address most exactly.');
  }
  // ---- the first decision of a PC
  if (s.kind === 'l3' && isHostType(d.type)) {
    const gw = d.host?.gateway;
    const local = /local subnet/.test(s.text);
    return make(`${d.name} (${s.srcIp ?? d.interfaces.find((x) => x.ip)?.ip}) wants to reach ${s.dstIp}. To whom does it send the frame?`, local ? `Directly to ${s.dstIp}` : `To its default gateway ${gw}`, [local ? (gw ? `To its default gateway ${gw}` : 'To the switch') : `Directly to ${s.dstIp}`, 'To its DNS server', 'To everybody, as a broadcast'], local ? 'The destination is in the same network (compare both addresses with the mask).' : 'The destination is in another network, so the packet goes to the default gateway.');
  }
  // ---- ARP
  if (s.kind === 'arp' && s.op === 'request') {
    const others = d.interfaces.filter((x) => x.ip).map((x) => x.ip!);
    const to = steps.find((x) => x.msg !== s.msg && x.dstIp && x.device === d.id && x.kind === 'l3')?.dstIp;
    return make(`${d.name} does not know the MAC address of the next hop. For which IP address does it ask with ARP?`, s.dstIp!, [to, ...others, d.host?.dns, '255.255.255.255'], 'ARP asks for the next hop: the receiver itself in the same network, else the gateway or the next router.');
  }
  if (s.kind === 'arp' && s.op === 'reply') return make(`${d.name} answers the ARP question. How does it send the answer?`, `Only to ${s.dstMac}, the one who asked`, ['As a broadcast to everybody', 'To the default gateway', 'With TCP, so that it cannot get lost'], 'The question is a broadcast, the answer is a unicast.');
  // ---- what a router writes into the new frame
  if (s.kind === 'l2' && !sw && w.length && inn && !isHostType(d.type) && s.srcMac && inn.srcMac && s.enc === undefined)
    return make(`${d.name} sends the packet on. Which source MAC address does the new frame have?`, `${s.srcMac} (${shortIfName(s.outIface ?? '')} of ${d.name})`, [`${inn.srcMac} (as before)`, `${s.dstMac} (the next hop)`, 'none'], 'A router builds a new frame for every network. The IP addresses stay the same, the MAC addresses change at every router.');
  if (s.kind === 'l2' && w.length && inn && (s.enc === 'hdlc' || s.enc === 'ppp')) return make(`${d.name} sends the packet over a serial line. Which MAC addresses are in the frame?`, 'None', ['Those of the two serial ports', 'Those of the first sender', 'FFFF.FFFF.FFFF'], 'HDLC and PPP connect exactly two devices, so no MAC addresses and no ARP are needed.');
  // ---- ACL, NAT, firewall
  if (s.kind === 'acl') {
    const no = s.status === 'drop';
    return make(`${s.text.split(' ').slice(0, 5).join(' ')}: does the packet ${s.srcIp} → ${s.dstIp}${s.dport ? `, port ${s.dport},` : ''} get through?`, no ? 'No, the list denies it' : 'Yes, the list permits it', [no ? 'Yes, the list permits it' : 'No, the list denies it'], s.text);
  }
  if (s.kind === 'nat' && inn) return make(`${d.name} translates this packet. Which address changes?`, /inside->outside|source/.test(s.text) ? `The source: ${inn.srcIp} becomes ${s.srcIp}` : `The destination: ${inn.dstIp} becomes ${s.dstIp}`, ['Both addresses', 'Only the MAC addresses', /source/.test(s.text) ? 'The destination' : 'The source'], s.text);
  if (s.kind === 'fw') return make(`The firewall ${d.name} looks at this packet. What happens?`, s.status === 'drop' ? 'It is thrown away' : 'It may pass', [s.status === 'drop' ? 'It may pass' : 'It is thrown away', 'It is sent back to the sender'], s.text);
  // ---- the end
  if (s.kind === 'deliver' && inn) {
    if (s.icmpType === 'echo') return make(`${d.name} gets an ICMP Echo Request for its own address. What does it do?`, 'It answers with an Echo Reply', ['It sends the request on to its gateway', 'It answers with TCP SYN, ACK', 'It asks with ARP who has sent it'], 'A ping is a question: the owner of the address answers it.');
    if (s.flags === 'SYN') return make(`${d.name} gets a TCP SYN for port ${s.dport}, and a program uses this port. What comes next?`, 'SYN, ACK', ['ACK', 'RST, ACK', 'FIN, ACK', 'the data at once'], 'The three-way handshake: SYN, SYN-ACK, ACK.');
    if (s.flags === 'SYN, ACK') return make(`${d.name} gets SYN, ACK. What does it send now?`, 'ACK', ['SYN', 'RST', 'FIN, ACK'], 'The third packet of the handshake opens the connection.');
  }
  if (s.kind === 'drop') {
    const ttl = /TTL exceeded/.test(s.text);
    return make(`The packet does not leave ${d.name}. Why?`, s.text.replace(/^DROPPED: /, ''), [ttl ? 'There is no route to the destination' : 'The TTL is used up', 'An access list denies it', 'The MAC address is not known', 'The cable is broken'].filter((x) => !new RegExp(x.split(' ').slice(-2).join(' '), 'i').test(s.text)), 'This is where troubleshooting starts: read the reason and check this device.');
  }
  return undefined;
}
