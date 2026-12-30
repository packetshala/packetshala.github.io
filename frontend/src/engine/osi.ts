// The seven layers of a packet at one device: how it comes in, and how it goes out.
import type { Device, SimStep, Topology } from './types';
import { wiresOf } from './flow';
import { getState } from './compute';
import { deviceRoutes } from './compute';
import { findIface, isHostType, isSwitchType, passes, shortIfName } from './devices';

export interface OsiLayer {
  n: 1 | 2 | 3 | 4 | 7;
  head: string[]; // what is written in the header
  what: string[]; // what the device does with it, step by step
}
export interface OsiVisit {
  device: string;
  in?: SimStep; // the frame that comes in
  out?: SimStep; // the frame that goes out
  inLayers: OsiLayer[];
  outLayers: OsiLayer[];
}

const ICMP: Record<string, string> = { echo: 'Echo Request, type 8', 'echo-reply': 'Echo Reply, type 0', unreachable: 'Destination Unreachable, type 3', 'time-exceeded': 'Time Exceeded, type 11' };
const group = (m?: string) => !!m && /^(ffff|3333|0100|0180)/i.test(m);
const L2ONLY = (s: SimStep) => !!s.l2proto;

/** the frame that has brought the packet of step i to its device, and the one that takes it away */
function around(steps: SimStep[], i: number): { in?: number; out?: number } {
  const s = steps[i];
  const at = s.device;
  let a: number | undefined;
  let b: number | undefined;
  // a flood of several switches in one step belongs to the first of them
  for (let k = i - 1; k >= 0; k--) {
    if (steps[k].msg !== s.msg) continue;
    const w = wiresOf(steps[k]);
    if (w.some((x) => x.to === at)) {
      a = k;
      break;
    }
    if (w.some((x) => x.from === at)) break; // this packet started here
  }
  for (let k = i; k < steps.length; k++) {
    if (steps[k].msg !== s.msg) {
      // the receiver answers with a new message
      if (s.kind === 'deliver' && steps[k].device === at && wiresOf(steps[k]).some((x) => x.from === at)) {
        b = k;
        break;
      }
      if (s.kind === 'deliver' && steps[k].device !== at) break;
      continue;
    }
    if (steps[k].device !== at && k > i && wiresOf(steps[k]).length && !wiresOf(steps[k]).some((x) => x.from === at)) break;
    if (wiresOf(steps[k]).some((x) => x.from === at)) {
      b = k;
      break;
    }
  }
  return { in: a, out: b };
}

const l1 = (d: Device, port: string | undefined, way: 'in' | 'out', enc?: string): OsiLayer => ({
  n: 1,
  head: [`Port ${port ? shortIfName(port) : '-'}`],
  what: [way === 'in' ? `${d.name} receives the ${enc === 'wifi' ? 'radio signal' : 'bits'} on ${port ? shortIfName(port) : 'its port'}.` : `${d.name} sends the ${enc === 'wifi' ? 'frame by radio' : 'bits'} out of ${port ? shortIfName(port) : 'its port'}.`],
});

function l2Head(s: SimStep): string[] {
  if (s.enc === 'frame-relay') return ['Frame Relay frame', 'DLCI instead of MAC addresses'];
  if (s.enc === 'hdlc' || s.enc === 'ppp') return [`${s.enc.toUpperCase()} frame`, 'no MAC addresses'];
  const h = [`${s.l2proto === 'STP' ? '802.3' : s.enc === 'wifi' ? 'Wi-Fi' : 'Ethernet II'} header`, `${s.srcMac ?? '?'} >> ${s.dstMac ?? '?'}`];
  if (s.tag !== undefined) h.push(`802.1Q tag: VLAN ${s.tag}`);
  if (s.l2proto) h.push(s.msg?.title ?? s.l2proto);
  return h;
}
function l3Head(s: SimStep): string[] {
  if (s.l4 === 'arp') return [`ARP ${s.op === 'reply' ? 'reply' : 'request'}`, `${s.srcIp ?? '?'} asks for ${s.dstIp ?? '?'}`.replace('asks for', s.op === 'reply' ? 'answers' : 'asks for')];
  if (!s.srcIp && !s.dstIp) return [];
  const h = [`${s.v6 ? 'IPv6' : 'IP'} header`, `Src ${s.srcIp ?? '?'}, Dst ${s.dstIp ?? '?'}`, `${s.v6 ? 'Hop limit' : 'TTL'} ${s.ttl ?? '-'}${s.dscp ? `, DSCP ${s.dscp}` : ''}`];
  if (s.l4 === 'icmp' || s.l4 === 'icmpv6') h.push(`ICMP ${ICMP[s.icmpType ?? ''] ?? s.icmpType ?? ''}`);
  if (s.l4 === 'ospf' || s.l4 === 'eigrp' || s.l4 === 'vrrp') h.push(s.msg?.title ?? s.l4.toUpperCase());
  return h;
}
const l4Head = (s: SimStep): string[] => (s.l4 === 'tcp' || s.l4 === 'udp' ? [`${s.l4.toUpperCase()} header`, `Src port ${s.sport ?? '-'}, Dst port ${s.dport ?? '-'}`, ...(s.flags ? [`Flags ${s.flags}`] : [])] : []);
const l7Head = (s: SimStep): string[] => (s.app && (s.l4 === 'udp' || (s.l4 === 'tcp' && s.msg?.proto !== 'TCP')) ? [s.msg?.title ?? s.app, ...(s.msg?.note ? [s.msg.note] : [])] : []);

/** the layers of the packet at the device of step i */
export function visitAt(topo: Topology, steps: SimStep[], i: number): OsiVisit | undefined {
  const s = steps[i];
  const d = s && topo.devices[s.device];
  if (!s || !d) return undefined;
  const { in: a, out: b } = around(steps, i);
  const [inn, out] = [a === undefined ? undefined : steps[a], b === undefined ? undefined : steps[b]];
  const st = getState(topo);
  const sw = isSwitchType(d.type) || passes(d.type) || d.type === 'ap' || d.type === 'cloud' || d.type === 'ipphone';
  const from = (a ?? -1) + 1;
  const mine = steps.slice(from, (b ?? steps.length - 1) + 1).filter((x) => x.device === d.id && (x.msg === s.msg || x.kind === 'deliver'));
  const say = (...k: SimStep['kind'][]) => mine.filter((x) => k.includes(x.kind)).map((x) => x.text.replace(/^DROPPED: /, 'The packet is thrown away: '));
  const inPort = mine.find((x) => x.inIface)?.inIface ?? (inn && wireEnd(topo, inn, d.id));
  const dropped = mine.find((x) => x.status === 'drop');
  const inLayers: OsiLayer[] = [];
  const outLayers: OsiLayer[] = [];
  // the switch works on the frame only, unless it is the receiver
  const only2 = sw && !mine.some((x) => ['l3', 'deliver', 'nat', 'acl'].includes(x.kind)) && !(deviceRoutes(d) && !isSwitchType(d.type));

  if (inn) {
    inLayers.push(l1(d, inPort, 'in', inn.enc));
    if ((d.type === 'bridge' || !passes(d.type)) && d.type !== 'cloud') {
      const own = d.interfaces.some((x) => x.mac === inn.dstMac);
      const p = inPort ? findIface(d, inPort) : undefined;
      const oper = p && st.oper.get(`${d.id}|${st.bundle.get(`${d.id}|${p.name}`) ?? p.name}`);
      const what: string[] = [];
      if (only2) {
        if (oper) what.push(oper.mode === 'trunk' ? `${shortIfName(inPort!)} is a trunk: the frame belongs to VLAN ${inn.tag ?? oper.native}${inn.tag === undefined ? ' (no tag: the native VLAN)' : ''}.` : `${shortIfName(inPort!)} is an access port of VLAN ${oper.access}.`);
        if (isSwitchType(d.type) && inn.srcMac) what.push(`${d.name} notes the source address ${inn.srcMac} in its MAC table.`);
        what.push(...(dropped ? say('drop') : []));
        if (!dropped && isSwitchType(d.type)) what.push(group(inn.dstMac) ? `${inn.dstMac} is a ${/^ffff/i.test(inn.dstMac!) ? 'broadcast' : 'multicast'} address: the frame goes to all other ports of the VLAN.` : `It looks for the destination address ${inn.dstMac} in its MAC table.`);
      } else {
        what.push(inn.enc === 'hdlc' || inn.enc === 'ppp' ? 'A serial line has only two ends, so the frame is for this device.' : own ? 'The destination MAC address is the one of this port: the device takes the frame.' : group(inn.dstMac) ? `The destination is a ${/^ffff/i.test(inn.dstMac!) ? 'broadcast' : 'multicast'} address: the device reads the frame.` : 'The device takes the frame.');
        if (!L2ONLY(inn)) what.push(`It takes the ${inn.l4 === 'arp' ? 'ARP message' : 'IP packet'} out of the frame and gives it to layer 3.`);
      }
      inLayers.push({ n: 2, head: l2Head(inn), what });
    }
    if (!only2 && !L2ONLY(inn)) {
      const done = mine.some((x) => x.kind === 'deliver');
      const h3 = l3Head(inn);
      if (h3.length) {
        const what = [...say('acl').filter((t) => /^Inbound/.test(t)), ...say('nat').filter((t) => /outside->inside/.test(t))];
        if (inn.l4 === 'arp') what.push(inn.op === 'reply' ? 'The answer goes into the ARP table.' : d.interfaces.some((x) => x.ip === inn.dstIp) ? 'The question is about its own address: it answers.' : 'The question is about another address: it says nothing.');
        else if (done) what.push(`${inn.dstIp} is its own address: the packet has arrived.`);
        else if (dropped && !say('l3').length) what.push(...say('drop'));
        else what.push(`${inn.dstIp} is not its own address: ${deviceRoutes(d) ? 'the router has to send it on' : 'it is not for this device'}.`);
        inLayers.push({ n: 3, head: h3, what });
      }
      const h4 = l4Head(inn);
      if (h4.length && (done || say('deliver').length || (dropped && isHostType(d.type)))) {
        const refused = mine.find((x) => x.kind === 'drop' && /port|service|listening|refused/i.test(x.text));
        inLayers.push({ n: 4, head: h4, what: refused ? [refused.text.replace(/^DROPPED: /, '')] : [inn.l4 === 'tcp' ? tcpText(inn.flags) : `UDP gives the data to the program on port ${inn.dport}.`] });
      }
      const h7 = l7Head(inn);
      if (h7.length && done) inLayers.push({ n: 7, head: h7, what: [`The program (${inn.app}) reads the message.`] });
      if (done && (inn.l4 === 'icmp' || inn.l4 === 'icmpv6')) inLayers[inLayers.length - 1].what.push(inn.icmpType === 'echo' ? 'ICMP answers an Echo Request with an Echo Reply.' : inn.icmpType === 'echo-reply' ? 'ICMP: this is the answer the ping was waiting for.' : 'ICMP tells the program about the error.');
    }
  }
  if (out && !(dropped && b === undefined)) {
    const first = !inn || (s.kind === 'deliver' && out.msg !== s.msg);
    if (!only2 && !L2ONLY(out)) {
      const h7 = l7Head(out);
      if (first && h7.length) outLayers.push({ n: 7, head: h7, what: [`The program (${out.app}) writes the message.`] });
      const h4 = l4Head(out);
      if (first && h4.length) outLayers.push({ n: 4, head: h4, what: [out.l4 === 'tcp' ? tcpOut(out.flags) : `UDP adds the ports ${out.sport} and ${out.dport}. There is no connection and no confirmation.`] });
      const h3 = l3Head(out);
      if (h3.length) {
        const all = steps.slice(from, (b ?? 0) + 1).filter((x) => x.device === d.id && x.msg === out.msg);
        const text = (...k: SimStep['kind'][]) => all.filter((x) => k.includes(x.kind)).map((x) => x.text);
        const what = out.l4 === 'arp' ? [out.op === 'reply' ? 'It answers with its own MAC address, only to the one who asked.' : 'It does not know the MAC address of the next hop, so it asks everybody.'] : [...text('l3'), ...text('nat').filter((t) => !/outside->inside/.test(t)), ...text('acl').filter((t) => !/^Inbound/.test(t)), ...text('fw'), ...text('vpn')];
        if (inn && !first && inn.ttl !== undefined && out.ttl !== undefined && out.ttl < inn.ttl) what.push(`The ${out.v6 ? 'hop limit' : 'TTL'} goes from ${inn.ttl} to ${out.ttl}.`);
        outLayers.push({ n: 3, head: h3, what });
      }
    }
    if ((d.type === 'bridge' || !passes(d.type)) && d.type !== 'cloud') {
      const what: string[] = [];
      if (only2) what.push(out.wires ? `The frame leaves by ${out.wires.length} ports.` : `The MAC table says: ${out.dstMac} is behind ${shortIfName(out.outIface ?? '')}.`);
      else if (out.enc === 'hdlc' || out.enc === 'ppp') what.push(`The packet goes into a ${out.enc.toUpperCase()} frame. It has no MAC addresses, so no ARP is needed.`);
      else if (L2ONLY(out)) what.push(out.text);
      else what.push(`It builds a new frame: source is the MAC address of ${shortIfName(out.outIface ?? 'its port')}, destination is ${group(out.dstMac) ? 'everybody' : 'the MAC address of the next hop (from the ARP table)'}.`);
      if (out.tag !== undefined) what.push(`The port is a trunk, so the frame gets the 802.1Q tag of VLAN ${out.tag}.`);
      else if (only2 && inn?.tag !== undefined) what.push(`The tag of VLAN ${inn.tag} is taken off: this port is an access port or the native VLAN.`);
      outLayers.push({ n: 2, head: l2Head(out), what });
    }
    outLayers.push(l1(d, out.wires ? undefined : out.outIface, 'out', out.enc));
    if (out.wires) outLayers[outLayers.length - 1] = { n: 1, head: [`${out.wires.length} ports`], what: [d.type === 'hub' ? 'A hub repeats the signal on all other ports, without reading the frame.' : `${d.name} sends the frame out of ${out.wires.length} ports.`] };
  }
  inLayers.sort((x, y) => y.n - x.n);
  outLayers.sort((x, y) => y.n - x.n);
  return { device: d.id, in: inn, out, inLayers, outLayers };
}

/** the port of the receiver of a frame */
function wireEnd(topo: Topology, s: SimStep, dev: string): string | undefined {
  const w = wiresOf(s).find((x) => x.to === dev);
  const l = w && topo.links.find((x) => x.id === w.linkId);
  return l ? (l.a.device === dev ? l.a.iface : l.b.iface) : undefined;
}
function tcpText(flags?: string): string {
  if (flags === 'SYN') return 'TCP: somebody wants to open a connection. The port is open, so TCP prepares it.';
  if (flags === 'SYN, ACK') return 'TCP: the other side accepts the connection.';
  if (flags?.includes('FIN')) return 'TCP: the other side wants to close the connection.';
  if (flags?.includes('RST')) return 'TCP: the other side refuses the connection.';
  if (flags === 'ACK') return 'TCP: the other side has got everything.';
  return 'TCP puts the data in the right order and gives it to the program.';
}
function tcpOut(flags?: string): string {
  if (flags === 'SYN') return 'TCP opens the connection: SYN is the first of three packets.';
  if (flags === 'SYN, ACK') return 'TCP accepts the connection and answers with SYN and ACK.';
  if (flags?.includes('FIN')) return 'TCP closes its half of the connection.';
  if (flags?.includes('RST')) return 'TCP refuses the connection: no program uses this port.';
  if (flags === 'ACK') return 'TCP confirms what it has got.';
  return 'TCP numbers the data, so that the other side can put it in order and confirm it.';
}
