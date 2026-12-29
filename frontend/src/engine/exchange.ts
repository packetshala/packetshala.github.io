// How two routers become neighbours: the packets of OSPF, EIGRP and BGP, one after the other.
// Shown as a test of its own ("Neighbours"), and in the simulation when a neighbour comes up.
import type { Device, SimStep, Topology } from './types';
import { getState } from './compute';
import { newCtx, sendPacket } from './sim';
import { record, recording, type Body } from './talk';
import { ipToInt, maskToPrefix } from './ip';
import { newMsg, step } from './steps';
import { ifMtu } from './l2';
import { findIface } from './devices';
import type { SimView } from './flow';

interface Msg {
  by: 0 | 1;
  title: string;
  note: string;
  body: Body;
  text?: string; // what the receiver thinks
}

function play(topo: Topology, ends: [{ d: Device; ip: string }, { d: Device; ip: string }], proto: 'OSPF' | 'EIGRP' | 'BGP', list: Msg[]): SimStep[] {
  const ctx = newCtx(topo, false);
  const l4 = proto === 'OSPF' ? ('ospf' as const) : proto === 'EIGRP' ? ('eigrp' as const) : ('tcp' as const);
  for (const m of list) {
    const [a, b] = m.by ? [ends[1], ends[0]] : [ends[0], ends[1]];
    const w = sendPacket(ctx, a.d.id, { src: a.ip, dst: b.ip, proto: l4, ttl: proto === 'BGP' ? 255 : 1, ...(l4 === 'tcp' ? { sport: m.by ? 179 : 50179, dport: m.by ? 50179 : 179, app: 'BGP', flags: m.title.startsWith('TCP') ? m.title.slice(4) : 'PSH, ACK' } : {}) }, { noIcmpErrors: true, title: m.title });
    if (w.msg) Object.assign(w.msg, { proto: m.title.startsWith('TCP') ? 'TCP' : proto, note: m.note, body: m.body });
    const last = ctx.steps[ctx.steps.length - 1];
    if (last?.kind === 'deliver' && m.text) last.text = m.text;
  }
  return ctx.steps;
}

/** the packets with which two OSPF routers reach FULL, with the names of the states */
function ospf(topo: Topology, a: Device, b: Device): { steps: SimStep[]; ok: boolean; note: string } | undefined {
  const st = getState(topo);
  const [oa, ob] = [st.ospf.get(a.id), st.ospf.get(b.id)];
  if (!oa?.rid || !ob?.rid) return undefined;
  const n = oa.nbrs.find((x) => x.dev === b.id);
  const back = ob.nbrs.find((x) => x.dev === a.id && x.peerIface === n?.iface);
  if (!n || !back) return undefined;
  const ia = oa.ifaces.find((x) => x.iface === n.iface)!;
  const ib = ob.ifaces.find((x) => x.iface === n.peerIface)!;
  const lsas = (o: typeof oa) => o.ifaces.length;
  const hello = (o: typeof oa, i: typeof ia, seen: string): Body => [['Type', 'Hello (1)'], ['Router ID', o.rid!], ['Area', i.area], ['Hello / dead', `${i.hello} / ${i.dead}`], ['Neighbours', seen]];
  // the one with the higher router ID leads the exchange
  const lead: 0 | 1 = ipToInt(oa.rid) > ipToInt(ob.rid) ? 0 : 1;
  const [L, F] = lead ? [ob, oa] : [oa, ob];
  const other: 0 | 1 = lead ? 0 : 1;
  const mtu = ifMtu(findIface(a, n.iface));
  const full = n.state.startsWith('FULL');
  const l: Msg[] = [
    { by: 0, title: 'OSPF hello', note: 'I am here, I see nobody', body: hello(oa, ia, 'none'), text: `${b.name}: a new router, ${oa.rid}. State INIT` },
    { by: 1, title: 'OSPF hello', note: `I see ${oa.rid}`, body: hello(ob, ib, oa.rid), text: `${a.name} finds its own router ID in the hello. State 2WAY${ia.serial ? '' : ': now DR and BDR are elected'}` },
  ];
  if (!full && !n.stuck) return { steps: play(topo, [{ d: a, ip: ia.ip }, { d: b, ip: ib.ip }], 'OSPF', l), ok: true, note: `${a.name} and ${b.name} stay in 2WAY: both are neither DR nor BDR, so they do not exchange their databases.` };
  l.push(
    { by: other, title: 'OSPF database description', note: 'I am the master', body: [['Type', 'DB Description (2)'], ['MTU', mtu], ['Flags', 'I, M, MS'], ['Sequence', 1001]], text: `State EXSTART: the higher router ID (${L.rid}) will be the master` },
    { by: lead, title: 'OSPF database description', note: `no, I am: ${L.rid} is higher`, body: [['Type', 'DB Description (2)'], ['MTU', ifMtu(findIface(b, n.peerIface))], ['Flags', 'I, M, MS'], ['Sequence', 2001]], text: n.stuck ? 'The MTU of the other side does not fit: the routers stay in EXSTART' : 'State EXCHANGE: now they tell which LSAs they have' },
  );
  if (n.stuck) return { steps: play(topo, [{ d: a, ip: ia.ip }, { d: b, ip: ib.ip }], 'OSPF', l), ok: false, note: 'The MTU of the two interfaces is not the same: the routers never leave EXSTART. Use the same "ip mtu", or "ip ospf mtu-ignore".' };
  l.push(
    { by: other, title: 'OSPF database description', note: `list of ${lsas(F)} LSAs`, body: [['Type', 'DB Description (2)'], ['Flags', 'slave'], ['LSA headers', lsas(F)], ['Sequence', 2001]] },
    { by: lead, title: 'OSPF database description', note: `list of ${lsas(L)} LSAs`, body: [['Type', 'DB Description (2)'], ['Flags', 'MS'], ['LSA headers', lsas(L)], ['Sequence', 2002]], text: 'State LOADING: what is missing is asked for' },
    { by: other, title: 'OSPF link state request', note: 'please send these LSAs', body: [['Type', 'LS Request (3)'], ['LSA', `Router LSA of ${L.rid}`]] },
    { by: lead, title: 'OSPF link state update', note: 'here they are', body: [['Type', 'LS Update (4)'], ['LSA', `Router LSA of ${L.rid}`], ...L.ifaces.slice(0, 6).map((x) => ['Link', `${x.ip}/${maskToPrefix(x.mask)}, cost ${x.cost}`] as [string, string])] },
    { by: other, title: 'OSPF link state acknowledgment', note: 'got them', body: [['Type', 'LS Ack (5)']] },
    { by: lead, title: 'OSPF link state request', note: 'and I need yours', body: [['Type', 'LS Request (3)'], ['LSA', `Router LSA of ${F.rid}`]] },
    { by: other, title: 'OSPF link state update', note: 'here they are', body: [['Type', 'LS Update (4)'], ['LSA', `Router LSA of ${F.rid}`], ...F.ifaces.slice(0, 6).map((x) => ['Link', `${x.ip}/${maskToPrefix(x.mask)}, cost ${x.cost}`] as [string, string])] },
    { by: lead, title: 'OSPF link state acknowledgment', note: 'got them', body: [['Type', 'LS Ack (5)']], text: 'State FULL: both have the same database, now SPF calculates the routes' },
  );
  return { steps: play(topo, [{ d: a, ip: ia.ip }, { d: b, ip: ib.ip }], 'OSPF', l), ok: true, note: `INIT, 2WAY, EXSTART, EXCHANGE, LOADING, FULL. ${L.rid} was the master of the exchange.` };
}

function eigrp(topo: Topology, a: Device, b: Device): { steps: SimStep[]; ok: boolean; note: string } | undefined {
  const st = getState(topo);
  const [ea, eb] = [st.eigrp?.get(a.id), st.eigrp?.get(b.id)];
  const n = ea?.nbrs.find((x) => x.dev === b.id);
  if (!ea || !eb || !n) return undefined;
  const ip = ea.ifaces.find((x) => x.iface === n.iface)!.ip;
  const routes = (e: typeof ea): Body => e.topo.filter((t) => t.connected).slice(0, 8).map((t) => ['Route', `${t.prefix}/${maskToPrefix(t.mask)}`]);
  const l: Msg[] = [
    { by: 0, title: 'EIGRP hello', note: `AS ${ea.asn}`, body: [['Opcode', 'Hello (5)'], ['AS', ea.asn]], text: `The AS number and the K values fit: ${a.name} is a new neighbour` },
    { by: 1, title: 'EIGRP update, init', note: 'I am new too, send me all', body: [['Opcode', 'Update (1)'], ['Flags', 'Init'], ['Sequence', 1]] },
    { by: 0, title: 'EIGRP acknowledgment', note: 'sequence 1', body: [['Opcode', 'Hello (5), as acknowledgment'], ['Acknowledges', 1]] },
    { by: 0, title: 'EIGRP update', note: 'my routes', body: [['Opcode', 'Update (1)'], ['Sequence', 1], ...routes(ea)] },
    { by: 1, title: 'EIGRP acknowledgment', note: 'sequence 1', body: [['Opcode', 'Hello (5), as acknowledgment'], ['Acknowledges', 1]] },
    { by: 1, title: 'EIGRP update', note: 'my routes', body: [['Opcode', 'Update (1)'], ['Sequence', 2], ...routes(eb)] },
    { by: 0, title: 'EIGRP acknowledgment', note: 'sequence 2', body: [['Opcode', 'Hello (5), as acknowledgment'], ['Acknowledges', 2]], text: 'Both know all routes. From now on only hellos, and updates when something changes' },
  ];
  return { steps: play(topo, [{ d: a, ip }, { d: b, ip: n.ip }], 'EIGRP', l), ok: true, note: 'EIGRP sends its routes only once, and later only changes. Every update is acknowledged (RTP).' };
}

function bgp(topo: Topology, a: Device, b: Device): { steps: SimStep[]; ok: boolean; note: string } | undefined {
  const st = getState(topo);
  const [ga, gb] = [st.bgp?.get(a.id), st.bgp?.get(b.id)];
  const n = ga?.nbrs.find((x) => x.dev === b.id && x.state === 'Established');
  if (!ga || !gb || !n?.local) return undefined;
  const nets = (d: Device): Body => (d.ios?.bgp?.networks ?? []).slice(0, 8).map((x) => ['Prefix', `${x.ip}/${maskToPrefix(x.mask)}`]);
  const open = (g: typeof ga): Body => [['Type', 'OPEN (1)'], ['Version', 4], ['My AS', g.asn], ['Hold time', 180], ['BGP identifier', g.rid ?? '-']];
  const l: Msg[] = [
    { by: 0, title: 'TCP SYN', note: 'port 179', body: [] },
    { by: 1, title: 'TCP SYN, ACK', note: 'port 179', body: [] },
    { by: 0, title: 'TCP ACK', note: 'the connection is open', body: [], text: 'State OpenSent comes next' },
    { by: 0, title: 'BGP open', note: `AS ${ga.asn}`, body: open(ga), text: `${b.name}: AS ${ga.asn} is the one I have configured. State OpenConfirm` },
    { by: 1, title: 'BGP open', note: `AS ${gb.asn}`, body: open(gb) },
    { by: 0, title: 'BGP keepalive', note: 'agreed', body: [['Type', 'KEEPALIVE (4)']] },
    { by: 1, title: 'BGP keepalive', note: 'agreed', body: [['Type', 'KEEPALIVE (4)']], text: 'State Established' },
    { by: 0, title: 'BGP update', note: 'my networks', body: [['Type', 'UPDATE (2)'], ['AS path', ga.asn], ['Next hop', n.local], ...nets(a)] },
    { by: 1, title: 'BGP update', note: 'my networks', body: [['Type', 'UPDATE (2)'], ['AS path', gb.asn], ['Next hop', n.ip], ...nets(b)] },
  ];
  return { steps: play(topo, [{ d: a, ip: n.local }, { d: b, ip: n.ip }], 'BGP', l), ok: true, note: 'Idle, Connect, OpenSent, OpenConfirm, Established. BGP needs no hellos: it uses a TCP connection to port 179.' };
}

/** test "Neighbours": how the two routers found each other, or why they do not */
export function neighbourView(topo: Topology, a: Device, b: Device): SimView {
  const st = getState(topo);
  for (const [p, f] of [['OSPF', ospf], ['EIGRP', eigrp], ['BGP', bgp]] as const) {
    const r = f(topo, a, b);
    if (r) return { title: `${p}: ${a.name} and ${b.name} become neighbours`, ...r };
  }
  const why = [...(st.ospf.get(a.id)?.problems ?? []), ...(st.eigrp?.get(a.id)?.problems ?? []), ...(st.ospf.get(b.id)?.problems ?? []), ...(st.eigrp?.get(b.id)?.problems ?? [])].find((x) => x.includes(a.name) && x.includes(b.name)) ?? st.bgp?.get(a.id)?.nbrs.find((x) => x.dev === b.id)?.why;
  const ctx = newCtx(topo, false);
  ctx.msg = newMsg({ proto: 'OSPF', title: 'No neighbours', from: a.name, to: b.name });
  step(ctx, a, { kind: 'drop', status: 'drop', text: why ?? `${a.name} and ${b.name} have no routing protocol in common, or no direct link` });
  return { title: `${a.name} and ${b.name} are no neighbours`, steps: ctx.steps, ok: false, note: why ?? 'Configure OSPF, EIGRP or BGP on both routers first.' };
}

/** a neighbour has just come up: the simulation lists the packets of it (once for each pair) */
export function recordNeighbour(topo: Topology, d: Device, peer: Device | undefined, proto: 'OSPF' | 'EIGRP' | 'BGP') {
  if (!recording() || !peer || d.id > peer.id) return;
  const r = (proto === 'OSPF' ? ospf : proto === 'EIGRP' ? eigrp : bgp)(topo, d, peer);
  if (r) record(r.steps);
}
