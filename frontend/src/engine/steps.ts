// What the packet flow shows: every function that writes a step of a simulation.
// The decisions are made in sim.ts, sim6.ts and services.ts; here they become steps
// with the cable, the direction, the 802.1Q tag and the message they belong to.
import type { Device, NatEntry, NatPtEntry, Packet, SimMsg, SimStep, SimWire, Topology } from './types';
import type { DerivedState } from './compute';
import { findIface, passes, shortIfName } from './devices';
import { linksAt, portUp, type FloodResult, type L2Hop, type SentFrame } from './l2';
import { CLOSE, type Line } from './talk';
import type { TraceHop } from './load';
import type { PolicerHit } from './qos';
import { listening, sniff } from './sniff';
import { flowEgress, flowIngress } from './netflow';

export interface SimCtx {
  /** port forwarding translations used by the request of this simulation */
  pf?: NatEntry[];
  pt?: NatPtEntry[]; // translations between IPv6 and IPv4 of this simulation
  topo: Topology;
  st: DerivedState;
  steps: SimStep[];
  commit: boolean;
  arpMiss: boolean;
  lastIngress: Map<string, { iface: string; prevHop: string }>;
  cur?: Packet; // packet being processed (fills the PDU details of each step)
  weight?: number; // this walk stands for so many equal packets (ping with a repeat count)
  lossEvery?: number; // a link on the way damages frames (duplex mismatch, bad cable): one packet in N is lost
  msg?: SimMsg; // message the next steps belong to
  quiet?: boolean; // nobody looks at the steps (control plane)
  trace?: TraceHop[]; // the way of a running flow: every output port (load.ts)
  pol?: PolicerHit[]; // policers since the last port
  via?: { inIf?: string; nh?: string; inPkt?: Packet; egress?: string }; // the router that sends it now: where the packet came in (NetFlow)
  loss?: number; // full lines on the way: chance that the packet is lost (0 ... 1)
  delay?: number; // ... and the time that it waits there, in ms
  varies?: boolean; // a policer is on the way: the next packet can have another fate
}

/** the steps of one packet: from the first to before the last index, and its message */
export interface Walk {
  msg?: SimMsg;
  range: [number, number];
}

let msgNo = 0;
export const newMsg = (m: Omit<SimMsg, 'id'>): SimMsg => ({ id: ++msgNo, ...m });

export function pduOf(p: Packet | undefined): Partial<SimStep> {
  if (!p) return {};
  return { ttl: p.ttl, sport: p.sport, dport: p.dport, icmpType: p.icmpType, l4: p.proto === 'icmp' && p.v6 ? 'icmpv6' : p.proto, app: p.app, v6: p.v6, flags: p.flags, size: p.size, df: p.df, dscp: p.dscp, inner: p.inner && { what: packetMsg(p.inner, '', '').title, srcIp: p.inner.src, dstIp: p.inner.dst } };
}

export function protoLabel(p: Packet): string {
  if (p.proto === 'icmp') return `${p.v6 ? 'ICMPv6' : 'ICMP'} ${p.icmpType}`;
  if (p.proto === 'ipv6') return 'IPv6 inside IPv4';
  if (p.proto === 'gre' || p.proto === 'esp') return `${p.proto === 'gre' ? 'GRE' : 'ESP'} tunnel packet`;
  if (p.app) return `${p.proto.toUpperCase()} ${p.app}`;
  return `${p.proto.toUpperCase()} ${p.dport ?? ''}`;
}

export function step(ctx: SimCtx, d: Device, s: Partial<SimStep> & { kind: SimStep['kind']; text: string }) {
  if (ctx.quiet) return;
  const pdu = s.l4 ? {} : s.kind === 'arp' ? { l4: 'arp' } : s.kind === 'ndp' ? { l4: 'ndp', v6: true } : pduOf(ctx.cur);
  add(ctx, { device: d.id, deviceName: d.name, status: s.kind === 'drop' ? 'drop' : 'ok', msg: ctx.msg, ...pdu, ...s } as SimStep);
}
/** a step goes into the list; sniffers and SPAN ports see its frame */
function add(ctx: SimCtx, s: SimStep) {
  ctx.steps.push(s);
  if (ctx.commit && s.linkId && listening(ctx.topo)) ctx.steps.push(...sniff(ctx.topo, ctx.st, s));
}

const ICMP_TITLE: Record<string, string> = { echo: 'echo request', 'echo-reply': 'echo reply', unreachable: 'destination unreachable', 'time-exceeded': 'time exceeded', 'packet-too-big': 'packet too big' };

/** the name of a packet in the list: "ICMP echo request", "TCP SYN", "DNS answer" */
export function packetMsg(p: Packet, from: string, to: string): SimMsg {
  if (p.proto === 'icmp') {
    const proto = p.v6 ? 'ICMPv6' : 'ICMP';
    return newMsg({ proto, title: `${proto} ${ICMP_TITLE[p.icmpType ?? 'echo'] ?? p.icmpType}`, from, to });
  }
  if (p.proto === 'gre' || p.proto === 'esp' || p.proto === 'ipv6') {
    const proto = p.proto === 'ipv6' ? '6in4' : p.proto.toUpperCase();
    return newMsg({ proto, title: `${proto} tunnel packet`, from, to, note: p.inner ? `the ${packetMsg(p.inner, '', '').title} is inside` : undefined });
  }
  if (p.proto === 'tcp' && p.flags) return newMsg({ proto: 'TCP', title: `TCP ${p.flags}`, from, to, note: `port ${p.reply ? p.sport : p.dport}${p.app && !p.app.startsWith('TCP') ? ` (${p.app})` : ''}` });
  const proto = p.app ?? p.proto.toUpperCase();
  return newMsg({ proto, title: `${proto} ${proto === 'RTP' ? 'voice' : p.reply ? 'answer' : 'request'}`, from, to });
}

const some = (names: string[], max = 4): string =>
  names.length > max ? `${names.slice(0, max - 1).join(', ')} and ${names.length - max + 1} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '';

/** frame type of the cable a port is connected to (undefined = Ethernet) */
function encOf(ctx: SimCtx, d: Device, port: string | undefined, linkId: string | undefined): SimStep['enc'] {
  const i = port ? findIface(d, port) : undefined;
  if (!i) return undefined;
  if (i.kind === 'serial') return d.type === 'cloud' ? 'frame-relay' : (i.encap ?? 'hdlc');
  if (i.kind === 'modem' && d.type !== 'cloud' && d.type !== 'dslmodem') return 'ppp';
  return linksAt(ctx.st, d.id, i.name).some((l) => l.id === linkId && l.cable === 'wireless') ? 'wifi' : undefined;
}

/** a hub sends the frame out of every other port: who else sees it */
function hubCopies(ctx: SimCtx, d: Device, h: L2Hop): { linkId: string; device: Device }[] {
  const out: { linkId: string; device: Device }[] = [];
  for (const l of ctx.topo.links) {
    const mine = l.a.device === d.id ? l.a : l.b.device === d.id ? l.b : undefined;
    if (!mine || mine.iface === h.inPort || mine.iface === h.outPort || !portUp(ctx.st, d.id, mine.iface)) continue;
    const far = ctx.topo.devices[(mine === l.a ? l.b : l.a).device];
    if (far) out.push({ linkId: l.id, device: far });
  }
  return out;
}

const PASS_TEXT: Partial<Record<Device['type'], string>> = {
  repeater: 'Repeater makes the signal fresh and sends it on',
  bridge: 'Bridge looks at the MAC address and passes the frame to the other side',
  sniffer: 'Sniffer writes the frame down and passes it on, nobody notices',
  splitter: 'Splitter passes the signal of the TV cable on',
};
const tagNote = (before: number | null | undefined, now: number | null | undefined) => (now ? ` (802.1Q tag ${now}${before ? '' : ' added'})` : before ? ` (802.1Q tag ${before} removed)` : '');

/** a frame for one receiver on its way over the switches: one step for each cable */
const dlciOf = (d: Device, port?: string, far?: string) => d.cloud?.pvcs.flatMap((p) => [[p.a, p.b], [p.b, p.a]]).find(([x, y]) => x.port === port && y.port === far)?.[0].dlci ?? '?';
export function showPath(ctx: SimCtx, path: L2Hop[], frame: Partial<SimStep>, o: { first?: { kind: SimStep['kind']; text: string }; why?: string } = {}) {
  if (ctx.quiet) return;
  for (let i = 0; i < path.length - 1; i++) {
    const h = path[i];
    const d = ctx.topo.devices[h.device];
    const next = ctx.topo.devices[path[i + 1].device];
    if (!d || !next || (i === 0 && !h.linkId)) continue;
    const copies = passes(d.type) ? hubCopies(ctx, d, h) : [];
    const enc = encOf(ctx, d, h.outPort, h.linkId);
    const s: Partial<SimStep> & { kind: SimStep['kind']; text: string } = { kind: 'l2', text: '' };
    const inOut = `${shortIfName(h.inPort || '')} -> ${shortIfName(h.outPort || '')}`;
    if (i === 0) Object.assign(s, o.first ?? { text: `Frame sent out ${shortIfName(h.outPort || '')} to ${next.name}${h.tag ? `, tagged VLAN ${h.tag}` : ''}` });
    else if (d.type === 'hub') s.text = `Hub repeats the frame out of ALL other ports${copies.length ? ` (${copies.map((c) => c.device.name).join(', ')} can see it too)` : ''}: ${h.inPort} -> ${h.outPort}`;
    else if (passes(d.type)) s.text = `${PASS_TEXT[d.type]}: ${h.inPort} -> ${h.outPort}`;
    else if (d.type === 'ipphone') s.text = `IP phone passes the frame of the ${h.inPort === 'PC' ? 'PC to the switch' : 'switch to the PC'} (untagged): ${h.inPort} -> ${h.outPort}`;
    else if (h.outPort === 'CAPWAP') s.text = d.wlc ? `Controller sends the frame through the CAPWAP tunnel (UDP 5247) to ${next.name}` : `Access point packs the frame into the CAPWAP tunnel (UDP 5247) to the controller ${next.name}`;
    else if (h.inPort === 'CAPWAP') s.text = d.wlc ? `Controller takes the frame out of the tunnel and sends it to the network ${h.tag ? `with the tag of VLAN ${h.tag}` : 'untagged'}: ${inOut}` : `Access point takes the frame out of the tunnel and sends it by radio to ${next.name}`;
    else if (d.type === 'cloud') s.text = h.inPort?.startsWith('Serial') ? `Frame Relay switch of the provider: DLCI ${dlciOf(d, h.inPort, h.outPort)} -> ${dlciOf(d, h.outPort, h.inPort)}, ${inOut}` : `WAN cloud passes the frame on: ${inOut}`;
    else if (d.type === 'dslmodem' || d.type === 'cablemodem') s.text = `Modem turns the ${h.inPort === 'Ethernet0' ? 'Ethernet frame into signals for the line' : 'signals of the line into an Ethernet frame'}: ${inOut}`;
    else s.text = `${d.type === 'ap' ? 'Access point bridges the frame' : 'Switch forwards the frame'} in VLAN ${h.vlan ?? '-'}: ${inOut}${tagNote(path[i - 1].tag, h.tag)}${o.why && d.type !== 'ap' ? ` - ${o.why}` : ''}`;
    if (copies.length) {
      s.wires = [{ linkId: h.linkId!, from: d.id, to: next.id }, ...copies.map((c) => ({ linkId: c.linkId, from: d.id, to: c.device.id }))];
      s.others = copies.filter((c) => c.device.type !== 'switch' && c.device.type !== 'l3switch').map((c) => ({ device: c.device.id, why: 'the frame is not for its MAC address' }));
    }
    add(ctx, {
      ...frame,
      device: d.id,
      deviceName: d.name,
      status: 'ok',
      msg: ctx.msg,
      inIface: h.inPort,
      outIface: h.outPort,
      linkId: h.linkId,
      to: next.id,
      tag: h.tag ?? undefined,
      vlan: h.vlan,
      enc,
      ...(enc === 'hdlc' || enc === 'ppp' || enc === 'frame-relay' ? { srcMac: undefined, dstMac: undefined } : {}),
      ...s,
    } as SimStep);
  }
}

/** the answer arrived, but at another device that has the same address */
export function wrongDevice(ctx: SimCtx, got: Device, asked: Device, w: Walk, ip: string) {
  step(ctx, got, { kind: 'drop', text: `DROPPED: ${got.name} also has the address ${ip}, but it did not ask for anything. ${asked.name} waits for this answer in vain`, msg: w.msg, srcIp: undefined, dstIp: ip });
}

export function describeL2(ctx: SimCtx, path: L2Hop[], pkt: Packet, srcMac: string, dstMac: string) {
  showPath(ctx, path, { ...pduOf(pkt), srcIp: pkt.src, dstIp: pkt.dst, srcMac, dstMac, proto: protoLabel(pkt) });
}

/**
 * A broadcast (ARP request, DHCP DISCOVER) or multicast (Neighbor Solicitation): the first step is
 * the sender, then one step for each round of switches that pass it on to all their other ports.
 * takes: the devices it is meant for (none = nobody answers).
 */
export function showFlood(ctx: SimCtx, d: Device, fl: FloodResult, head: Partial<SimStep> & { kind: SimStep['kind']; text: string }, o: { takes: string[]; word: string; ignore: string }) {
  if (ctx.quiet) return;
  const { topo } = ctx;
  const nm = (id: string) => topo.devices[id]?.name ?? '?';
  const waves = fl.sent.reduce((n, f) => Math.max(n, f.wave), 1);
  for (let w = 1; w <= waves; w++) {
    const out = fl.sent.filter((f) => f.wave === w);
    const passOn = new Set(fl.sent.filter((f) => f.wave === w + 1).map((f) => f.from));
    const others = new Map<string, { device: string; why: string; bad?: boolean }>();
    for (const e of fl.endpoints) if (e.path.length === w + 1 && !o.takes.includes(e.device) && !passOn.has(e.device)) others.set(e.device, { device: e.device, why: o.ignore });
    for (const x of fl.drops) if (x.wave === w) others.set(x.device, { device: x.device, why: x.reason, bad: !o.takes.length });
    const all = [...others.values()];
    const deaf = all.filter((x) => x.why === o.ignore).map((x) => nm(x.device));
    const thrown = all.filter((x) => x.why !== o.ignore);
    const tail = `${deaf.length ? `. ${some(deaf)} ${deaf.length > 1 ? 'ignore' : 'ignores'} it: ${deaf.length > 1 ? o.ignore : o.ignore.replace('their', 'its')}` : ''}${thrown.length ? `. Not accepted: ${thrown.slice(0, 2).map((x) => x.why).join('; ')}` : ''}`;
    const wires: SimWire[] = out.map((f) => ({ linkId: f.linkId, from: f.from, to: f.to, tag: f.tag ?? undefined }));
    const one = out.length === 1 ? out[0] : undefined;
    const cable: Partial<SimStep> = {
      linkId: out[0]?.linkId,
      to: out[0]?.to,
      wires: wires.length > 1 ? wires : undefined,
      tag: one?.tag ?? undefined,
      vlan: out[0]?.vlan,
      others: all.length ? all : undefined,
    };
    if (w === 1) {
      const from = out[0] ? topo.devices[out[0].from] : undefined;
      step(ctx, d, { ...head, ...cable, text: head.text + tail, enc: from && encOf(ctx, from, out[0].port, out[0].linkId) });
      continue;
    }
    const ids = [...new Set(out.map((f) => f.from))];
    const how = (id: string): string => {
      const x = topo.devices[id];
      const mine = out.filter((f) => f.from === id);
      const names = [...new Set(mine.map((f) => shortIfName(f.port) + (f.tag ? ` (tag ${f.tag})` : '')))];
      const ports = names.length > 8 ? `${names.slice(0, 7).join(', ')} and ${names.length - 7} more` : names.join(', ');
      if (ids.length > 1) return `${x.name} out of ${ports}`;
      if (x.type === 'hub') return `Hub repeats the ${o.word} out of ALL other ports: ${ports}`;
      if (passes(x.type)) return `${PASS_TEXT[x.type]}: ${ports}`;
      if (x.type === 'ipphone') return `IP phone passes the ${o.word} on: ${ports}`;
      if (x.type === 'cloud') return `WAN cloud passes the ${o.word} on: ${ports}`;
      if (x.type === 'wlc') return `Controller passes the ${o.word} on inside the VLAN of this WLAN: ${ports}`;
      if (x.type === 'ap') return `Access point sends the ${o.word} on: ${ports}`;
      const inc: SentFrame | undefined = fl.sent.find((f) => f.wave === w - 1 && f.to === id);
      const vlan = mine[0].vlan !== undefined ? ` of VLAN ${mine[0].vlan}` : '';
      return `Switch ${inc && ctx.commit ? `notes the sender's MAC address on ${shortIfName(inc.toPort)} and ` : ''}floods the ${o.word} out of all other ports${vlan}: ${ports}`;
    };
    const text = ids.length > 1 ? `${some(ids.map(nm))} flood the ${o.word} too: ${ids.map(how).join('; ')}` : how(ids[0]);
    const x = topo.devices[ids[0]];
    const { kind: _k, text: _t, outIface: _o, ...pdu } = head;
    const inc = fl.sent.find((f) => f.wave === w - 1 && f.to === ids[0]);
    add(ctx, {
      status: 'ok',
      msg: ctx.msg,
      ...(head.l4 ? {} : { l4: head.kind === 'arp' ? 'arp' : 'ndp', v6: head.kind === 'ndp' || undefined }),
      ...pdu,
      ...cable,
      kind: 'l2',
      text: text + tail,
      device: x.id,
      deviceName: some(ids.map(nm), 3),
      inIface: ids.length === 1 ? inc?.toPort : undefined,
      outIface: one?.port,
      enc: undefined,
    } as SimStep);
  }
}

/** a packet goes the way of an earlier one: the counters of the interfaces and of NetFlow grow too */
function countAgain(ctx: SimCtx, old: SimStep[], bytes: number) {
  if (!ctx.commit) return;
  const { topo } = ctx;
  const port = (id: string, ifn: string | undefined, k: 'in' | 'out') => {
    const c = ifn ? topo.devices[id]?.runtime.ctr?.[ifn] : undefined;
    if (!c) return;
    c[k]++;
    c[`${k}B`] = (c[`${k}B`] ?? 0) + bytes + 18;
  };
  for (const s of old) {
    if (s.l4 === 'arp' || s.l4 === 'ndp') continue;
    const d = topo.devices[s.device];
    if (s.kind === 'l2' && s.linkId && s.to && s.outIface) {
      port(s.device, s.outIface, 'out');
      const l = ctx.st.links.find((x) => x.id === s.linkId);
      if (l) port(s.to, l.a.device === s.to ? l.a.iface : l.b.iface, 'in');
    }
    if (s.kind !== 'l3' || !d?.ios || !s.inIface || !s.outIface || !s.srcIp || !s.dstIp || (s.l4 !== 'tcp' && s.l4 !== 'udp')) continue;
    const p: Packet = { src: s.srcIp, dst: s.dstIp, proto: s.l4, sport: s.sport, dport: s.dport, dscp: s.dscp, ttl: s.ttl ?? 64, size: bytes, v6: s.v6 };
    const eg = findIface(d, s.outIface);
    flowIngress(topo, d, findIface(d, s.inIface), p, s.outIface);
    if (eg && !eg.nat) flowEgress(topo, d, eg, p, s.inIface);
  }
}

/**
 * The next packet of a connection takes the same way as an earlier one: its cables (with NAT and
 * tunnels on the way) are listed again under a new message, then the receiver.
 */
export function sameWay(ctx: SimCtx, w: Walk, msg: SimMsg, patch: Partial<SimStep>, done: string) {
  const old = ctx.steps.slice(w.range[0], w.range[1]);
  countAgain(ctx, old, !patch.flags || patch.flags.includes('PSH') ? 52 + (/200 OK|the file/.test(msg.title) ? 1000 : 150 + JSON.stringify(msg.body ?? '').length) : 52);
  for (const s of old) {
    if (s.l4 === 'arp' || s.l4 === 'ndp' || !(s.linkId || s.kind === 'nat' || s.kind === 'vpn')) continue;
    if (s.kind === 'info' && s.text.startsWith('SPAN: ')) continue; // the copy is made again
    add(ctx, { ...s, ...(s.msg === w.msg ? patch : {}), msg });
  }
  const end = old.reverse().find((s) => s.kind === 'deliver' && s.msg === w.msg);
  if (end) ctx.steps.push({ ...end, ...patch, msg, text: done });
}

/** what the two sides say to each other once a TCP connection is open (other programs: see talk.ts) */
const TALK: Record<string, [string, string]> = {
  HTTP: ['HTTP GET', 'HTTP 200 OK'],
  HTTPS: ['HTTPS request (encrypted)', 'HTTPS answer (encrypted)'],
  SCCP: ['SCCP message', 'SCCP answer'],
  'H.323': ['H.323 call setup', 'H.323 answer'],
};

/** after SYN and SYN, ACK: the third packet of the handshake, and the question and answer of the program */
export function tcpTalk(ctx: SimCtx, there: Walk, back: Walk, app: string): { ask?: SimMsg; answer?: SimMsg } {
  const moved = ctx.steps.slice(there.range[0], there.range[1]).some((s) => s.linkId);
  if (ctx.quiet || !there.msg || !back.msg || !moved) return {};
  const [a, b] = [there.msg.from, there.msg.to];
  sameWay(ctx, there, newMsg({ proto: 'TCP', title: 'TCP ACK', from: a, to: b, note: 'the connection is open' }), { flags: 'ACK' }, `${b} gets the ACK: SYN, SYN-ACK, ACK are done, the TCP connection is open`);
  const talk = TALK[app];
  if (!talk) return {};
  const ask = newMsg({ proto: app, title: talk[0], from: a, to: b });
  sameWay(ctx, there, ask, { flags: 'PSH, ACK' }, `${b} gets it: ${talk[0]}`);
  const answer = newMsg({ proto: app, title: talk[1], from: b, to: a });
  sameWay(ctx, back, answer, { flags: 'PSH, ACK' }, `${a} gets it: ${talk[1]}`);
  if (app.startsWith('HTTP')) sayer(ctx, there, back, app, true)(CLOSE);
  return { ask, answer };
}

/** more messages in the same connection, on the same way as the first two packets */
export const sayer =
  (ctx: SimCtx, there: Walk, back: Walk, app: string, tcp: boolean) =>
  (lines: Line[]): void => {
    const moved = ctx.steps.slice(there.range[0], there.range[1]).some((s) => s.linkId);
    if (ctx.quiet || !there.msg || !back.msg || !moved) return;
    const [a, b] = [there.msg.from, there.msg.to];
    for (const l of lines) {
      const mine = l.by === 'c';
      const msg = newMsg({ proto: l.proto ?? app, title: l.title, from: mine ? a : b, to: mine ? b : a, note: l.note, body: l.body });
      sameWay(ctx, mine ? there : back, msg, tcp ? { flags: l.flags ?? 'PSH, ACK' } : {}, l.done ?? `${mine ? b : a} gets it: ${l.title}`);
    }
  };
