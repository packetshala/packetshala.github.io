// NetFlow: a router notes who talks to whom ("ip flow ingress|egress"), and sends the finished
// flows to a collector (UDP, version 5 or 9).
import type { Device, Iface, Packet, Topology } from './types';
import { findIface, isHostType, shortIfName } from './devices';
import { appRequest } from './sim';
import { netTime } from './time';
import { name as entitle, record } from './talk';
import { sizeOf } from './qos';

export interface FlowEntry {
  src: string;
  dst: string;
  proto: number;
  sport: number;
  dport: number; // ICMP: type * 256 + code
  tos: number;
  inIf: string;
  outIf: string; // "Null", "Local" or an interface
  eg?: boolean; // counted when it went out
  nh?: string;
  pkts: number;
  bytes: number;
  first: number;
  last: number;
}
export interface FlowStat {
  since?: number; // cleared
  added: number;
  exported: number;
  grams: number;
  failed: number;
  sizes: number[]; // packets by size
  done: Record<string, { flows: number; pkts: number; bytes: number; active: number; idle: number }>; // finished flows by kind
}
/** a flow that has arrived at a collector */
export interface FlowRecord extends FlowEntry {
  t: number;
  dev: string;
  from: string; // address of the router
  version: number;
}
export const FLOW_PORT = 9996;
export const SIZES = [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 480, 512, 544, 576, 1024, 1536, 2048, 2560, 3072, 3584, 4096, 4608];

const PROTO: Record<string, number> = { icmp: 1, tcp: 6, udp: 17, ipv6: 41, gre: 47, esp: 50, eigrp: 88, ospf: 89 };
const ICMP: Record<string, number> = { echo: 8, 'echo-reply': 0, unreachable: 3, redirect: 5, 'time-exceeded': 11 };
const KINDS: [string, number, number[]?][] = [['TCP-Telnet', 6, [23]], ['TCP-FTP', 6, [21]], ['TCP-FTPD', 6, [20]], ['TCP-WWW', 6, [80, 443]], ['TCP-SMTP', 6, [25]], ['TCP-BGP', 6, [179]], ['TCP-other', 6], ['UDP-DNS', 17, [53]], ['UDP-NTP', 17, [123]], ['UDP-TFTP', 17, [69]], ['UDP-other', 17], ['ICMP', 1], ['GRE', 47], ['IP-other', -1]];
export const kindOf = (f: Pick<FlowEntry, 'proto' | 'sport' | 'dport'>): string => KINDS.find(([, p, l]) => p === -1 || (p === f.proto && (!l || l.includes(f.dport) || l.includes(f.sport))))![0];
export const flowStat = (d: Device): FlowStat => (d.runtime.flowStat = d.runtime.flowStat ?? { added: 0, exported: 0, grams: 0, failed: 0, sizes: SIZES.map(() => 0), done: {} });

/** packets of a flow pass the router */
export function countFlow(topo: Topology, d: Device, p: Packet, at: { inIf?: string; outIf: string; nh?: string; eg?: boolean }, n = 1) {
  const now = netTime(topo);
  const all = (d.runtime.flows = d.runtime.flows ?? {});
  const f = { src: p.src, dst: p.dst, proto: PROTO[p.proto] ?? 0, sport: p.proto === 'icmp' ? 0 : (p.sport ?? 0), dport: p.proto === 'icmp' ? (ICMP[p.icmpType ?? 'echo'] ?? 0) * 256 + (p.icode ?? 0) : (p.dport ?? 0), tos: (p.dscp ?? 0) << 2 };
  const k = [f.src, f.dst, f.proto, f.sport, f.dport, f.tos, at.inIf, at.eg ? 1 : 0].join('|');
  const s = flowStat(d);
  if (!all[k]) {
    all[k] = { ...f, inIf: at.inIf ?? '', outIf: at.outIf, ...(at.eg ? { eg: true } : {}), nh: at.nh, pkts: 0, bytes: 0, first: now, last: now };
    s.added++;
  }
  const size = sizeOf(p);
  Object.assign(all[k], { pkts: all[k].pkts + n, bytes: all[k].bytes + n * size, last: now, outIf: at.outIf, nh: at.nh });
  s.sizes[Math.max(0, SIZES.findIndex((x) => size <= x))] += n;
}
/** a packet comes in here and goes on, is thrown away (Null) or is for the router itself (Local) */
export function flowIngress(topo: Topology, d: Device, i: Iface | undefined, p: Packet, outIf: string, nh?: string, n = 1) {
  if (i?.flowIn && !p.v6) countFlow(topo, d, p, { inIf: i.name, outIf, nh }, n);
}
export function flowEgress(topo: Topology, d: Device, i: Iface, p: Packet, inIf: string | undefined, nh?: string, n = 1) {
  if (i.flowOut && inIf && !p.v6) countFlow(topo, d, p, { inIf, outIf: i.name, nh, eg: true }, n);
}

/** the cache: a flow is finished when nothing came for some seconds, or when it is very old */
export function flowTick(topo: Topology) {
  const now = netTime(topo);
  for (const d of Object.values(topo.devices)) {
    const all = d.runtime.flows;
    if (!all || !d.ios) continue;
    const c = d.ios.flow ?? {};
    const done: FlowEntry[] = [];
    for (const [k, f] of Object.entries(all)) {
      const idle = now - f.last >= (c.inactive ?? 15) * 1000;
      if (!idle && now - f.first < (c.active ?? 30) * 60_000) continue;
      done.push(f);
      delete all[k];
    }
    if (done.length) finish(topo, d, done);
  }
}
export function finish(topo: Topology, d: Device, done: FlowEntry[]) {
  const now = netTime(topo);
  const s = flowStat(d);
  for (const f of done) {
    const x = (s.done[kindOf(f)] = s.done[kindOf(f)] ?? { flows: 0, pkts: 0, bytes: 0, active: 0, idle: 0 });
    x.flows++;
    x.pkts += f.pkts;
    x.bytes += f.bytes;
    x.active += (f.last - f.first) / 1000;
    x.idle += (now - f.last) / 1000;
  }
  const c = d.ios!.flow;
  if (!c?.dests?.length) return;
  const v = c.version ?? 1;
  s.exported += done.length;
  for (let i = 0; i < done.length; i += 30) {
    const part = done.slice(i, i + 30);
    s.grams++;
    for (const h of c.dests) {
      const r = appRequest(topo, d.id, h.ip, 'udp', h.port, 'NetFlow', { commit: false, source: c.source });
      entitle(r.ask, `NetFlow export, version ${v}`, { note: `${part.length} flow${part.length === 1 ? '' : 's'}`, body: [['Version', v], ['Count', part.length], ['System uptime', Math.floor((now - (d.runtime.boot ?? 0)) / 1000)], ...part.slice(0, 4).map((f, n) => [`Flow ${n + 1}`, `${f.src} -> ${f.dst}, protocol ${f.proto}, port ${f.dport}, ${Math.round(f.pkts)} packets, ${Math.round(f.bytes)} bytes`] as [string, string])] });
      if (r.answer) r.steps.splice(r.steps.findIndex((x) => x.msg === r.answer));
      record(r.steps);
      const far = r.ok ? r.device : undefined;
      if (!far || !isHostType(far.type)) {
        if (!r.ok) s.failed++;
        continue;
      }
      const l = (far.runtime.netflow = far.runtime.netflow ?? []);
      l.push(...part.map((f) => ({ ...f, t: now, dev: d.name, from: r.srcSeen ?? '', version: v })));
      if (l.length > 1000) l.splice(0, l.length - 1000);
    }
  }
}
/** the talkers with the most data */
export function topTalkers(d: Device): FlowEntry[] {
  const by = d.ios?.flow?.top?.sort ?? 'bytes';
  return Object.values(d.runtime.flows ?? {}).sort((a, b) => (by === 'packets' ? b.pkts - a.pkts : b.bytes - a.bytes));
}
export const flowIfName = (d: Device, n: string) => (n === 'Null' || n === 'Local' ? n : shortIfName(findIface(d, n)?.name ?? n));
