// The packet capture of a PC ("Sniffer") and SPAN: a switch copies the frames of some ports or
// VLANs to another port, where a sniffer listens. RSPAN carries the copies through a VLAN of
// their own to another switch.
import type { Device, SimStep, SimWire, Topology } from './types';
import type { DerivedState } from './compute';
import { findIface, isHostType, isSwitchType, shortIfName } from './devices';
import { carry, key, linksAt, otherEnd } from './l2';
import { parseVlanList } from './ip';
import { netTime } from './time';

export interface Captured {
  no: number;
  t: number; // network time
  dir: 'in' | 'out' | 'copy';
  span?: string; // "SW1 session 1"
  step: SimStep; // the frame, as the packet flow shows it
}
const KEEP = 500;
export const canSniff = (d: Device): boolean => d.type === 'sniffer' || isHostType(d.type) && !['printer', 'ipphone', 'camera'].includes(d.type);

/** the devices that listen now */
const box = new WeakMap<Topology, { rev: number; ids: Set<string> }>();
export function sniffers(topo: Topology): Set<string> {
  const c = box.get(topo);
  if (c && c.rev === topo.rev) return c.ids;
  const ids = new Set(Object.values(topo.devices).filter((d) => d.runtime.sniff).map((d) => d.id));
  box.set(topo, { rev: topo.rev, ids });
  return ids;
}

// ---------------------------------------------------------------------------
// SPAN sessions: kept as lines of the configuration
// ---------------------------------------------------------------------------
export interface SpanSession {
  id: number;
  ports: { name: string; dir: 'both' | 'rx' | 'tx' }[];
  vlans?: Set<number>;
  vlanText?: string;
  from?: number; // "source remote vlan"
  to: string[]; // destination ports
  remote?: number; // "destination remote vlan"
  filter?: Set<number>;
  filterText?: string;
}
const cache = new WeakMap<string[], SpanSession[]>();
export function spanSessions(d: Device): SpanSession[] {
  const lines = d.ios?.extraLines;
  if (!lines) return [];
  const c = cache.get(lines);
  if (c) return c;
  const out = new Map<number, SpanSession>();
  for (const l of lines) {
    const m = /^monitor session (\d+) (source|destination|filter) (interface|vlan|remote vlan) (\S+)(?: (both|rx|tx))?/.exec(l);
    if (!m) continue;
    const s = out.get(Number(m[1])) ?? { id: Number(m[1]), ports: [], to: [] };
    out.set(s.id, s);
    const what = `${m[2]} ${m[3]}`;
    if (what === 'source interface') s.ports.push({ name: m[4], dir: (m[5] as 'rx') ?? 'both' });
    else if (what === 'source vlan') (s.vlans = parseVlanList(m[4]) ?? undefined), (s.vlanText = m[4]);
    else if (what === 'source remote vlan') s.from = Number(m[4]);
    else if (what === 'destination interface') s.to.push(m[4]);
    else if (what === 'destination remote vlan') s.remote = Number(m[4]);
    else if (what === 'filter vlan') (s.filter = parseVlanList(m[4]) ?? undefined), (s.filterText = m[4]);
  }
  const list = [...out.values()].sort((a, b) => a.id - b.id);
  cache.set(lines, list);
  return list;
}
/** ports that only send copies: they are not a normal switch port any more */
export const spanPorts = (d: Device): string[] => spanSessions(d).flatMap((s) => (s.ports.length || s.vlans || s.from !== undefined ? s.to : []));

/** the VLAN of a frame on a port */
function vlanAt(st: DerivedState, d: Device, port: string, tag: number | undefined): number | undefined {
  const o = st.oper.get(key(d.id, st.bundle.get(key(d.id, port)) ?? port));
  return !o ? undefined : tag !== undefined ? tag : o.mode === 'access' ? o.access : o.native;
}
/** switches that get the frames of an RSPAN VLAN */
export function rspanReach(topo: Topology, st: DerivedState, from: string, vlan: number): Set<string> {
  const seen = new Set([from]);
  const isRspan = (id: string) => !!topo.devices[id].ios?.vlans[vlan]?.rspan;
  if (!isRspan(from)) return seen;
  for (const id of seen)
    for (const p of st.l2Ports.get(id) ?? []) {
      if (carry(st, id, p, vlan) === undefined || st.blocked.has(`${id}|${p}|${vlan}`)) continue;
      const phys = st.channels.get(key(id, p))?.bundled[0] ?? p;
      for (const l of linksAt(st, id, phys)) {
        const e = otherEnd(l, id, phys);
        const x = topo.devices[e.device];
        const q = st.bundle.get(key(x.id, e.iface)) ?? e.iface;
        if (seen.has(x.id) || !isSwitchType(x.type) || !isRspan(x.id) || carry(st, x.id, q, vlan) === undefined || st.blocked.has(`${x.id}|${q}|${vlan}`)) continue;
        seen.add(x.id);
      }
    }
  return seen;
}

/** where a switch sends copies of a frame that passes one of its ports */
function copies(topo: Topology, st: DerivedState, sw: Device, port: string, dir: 'rx' | 'tx', tag: number | undefined, own: boolean): { sw: Device; port: string; session: number }[] {
  const out: { sw: Device; port: string; session: number }[] = [];
  const name = st.bundle.get(key(sw.id, port)) ?? port;
  const vlan = vlanAt(st, sw, port, tag);
  for (const s of spanSessions(sw)) {
    const byPort = s.ports.some((p) => (p.name === port || p.name === name) && (p.dir === 'both' || p.dir === dir));
    // a VLAN: every frame once, when it comes in, or when the switch itself sends it
    const byVlan = !!s.vlans && vlan !== undefined && s.vlans.has(vlan) && (dir === 'rx' || own);
    if (!byPort && !byVlan) continue;
    if (s.filter && (vlan === undefined || !s.filter.has(vlan))) continue;
    for (const p of s.to) out.push({ sw, port: p, session: s.id });
    if (s.remote !== undefined)
      for (const id of rspanReach(topo, st, sw.id, s.remote)) {
        const far = topo.devices[id];
        for (const r of spanSessions(far)) if (r.from === s.remote) for (const p of r.to) out.push({ sw: far, port: p, session: r.id });
      }
  }
  return out;
}

const wiresOf = (s: SimStep): SimWire[] => s.wires ?? (s.linkId && s.to ? [{ linkId: s.linkId, from: s.device, to: s.to, tag: s.tag }] : []);
let count = 0;
function keep(d: Device, x: Omit<Captured, 'no'>) {
  const l = (d.runtime.cap = d.runtime.cap ?? []);
  l.push({ no: ++count, ...x });
  if (l.length > KEEP) l.splice(0, l.length - KEEP);
}

/**
 * A frame crosses one or more cables. Sniffers at the ends of the cable see it; switches with a
 * SPAN session send copies. Returns a step for every copy that reaches a device.
 */
export function sniff(topo: Topology, st: DerivedState, s: SimStep, t = netTime(topo)): SimStep[] {
  const ears = sniffers(topo);
  const steps: SimStep[] = [];
  for (const w of wiresOf(s)) {
    const l = st.links.find((x) => x.id === w.linkId);
    if (!l) continue;
    const [from, to] = [topo.devices[w.from], topo.devices[w.to]];
    const outPort = l.a.device === w.from ? l.a.iface : l.b.iface;
    const inPort = l.a.device === w.from ? l.b.iface : l.a.iface;
    const frame: SimStep = { ...s, device: w.from, deviceName: from?.name ?? '', linkId: w.linkId, to: w.to, tag: w.tag, wires: undefined, others: undefined };
    if (ears.has(w.from) && from.type !== 'sniffer') keep(from, { t, dir: 'out', step: frame });
    if (ears.has(w.to)) keep(to, { t, dir: 'in', step: frame });
    for (const [sw, port, dir] of [[from, outPort, 'tx'], [to, inPort, 'rx']] as const) {
      if (!sw?.ios || !isSwitchType(sw.type)) continue;
      for (const c of copies(topo, st, sw, port, dir, w.tag, dir === 'tx' && s.device === sw.id && s.inIface === undefined)) {
        const link = linksAt(st, c.sw.id, c.port)[0];
        const e = link && otherEnd(link, c.sw.id, c.port);
        const ear = e && topo.devices[e.device];
        if (!ear) continue;
        if (ears.has(ear.id)) keep(ear, { t, dir: 'copy', span: `${c.sw.name} session ${c.session}`, step: frame });
        steps.push({ ...frame, kind: 'info', status: 'info', device: c.sw.id, deviceName: c.sw.name, linkId: link.id, to: ear.id, inIface: undefined, outIface: c.port, text: `SPAN: ${c.sw.name} sends a copy of this frame out of ${shortIfName(c.port)} to ${ear.name} (monitor session ${c.session})${c.sw !== sw ? `, it came from ${sw.name} through the RSPAN VLAN` : ''}` });
      }
    }
  }
  return steps;
}
/** is anybody interested in frames? */
export const listening = (topo: Topology): boolean => sniffers(topo).size > 0 || spanning(topo);
const spans = new WeakMap<Topology, { rev: number; on: boolean }>();
function spanning(topo: Topology): boolean {
  const c = spans.get(topo);
  if (c && c.rev === topo.rev) return c.on;
  const on = Object.values(topo.devices).some((d) => isSwitchType(d.type) && spanPorts(d).length > 0);
  spans.set(topo, { rev: topo.rev, on });
  return on;
}

/** why does a sniffer see nothing? */
export function sniffHint(topo: Topology, st: DerivedState, d: Device): string | undefined {
  if (d.type === 'sniffer') {
    const down = d.interfaces.filter((x) => !st.up.get(key(d.id, x.name))?.line);
    return down.length ? `Put the sniffer into a cable: one port to each side. ${down.map((x) => shortIfName(x.name)).join(' and ')} ${down.length > 1 ? 'have' : 'has'} no link yet.` : undefined;
  }
  const i = d.interfaces.find((x) => st.up.get(key(d.id, x.name))?.line);
  if (!i) return `${d.name} has no cable, or the port is down.`;
  const l = linksAt(st, d.id, i.name)[0];
  const e = l && otherEnd(l, d.id, i.name);
  const sw = e && topo.devices[e.device];
  if (!sw || !isSwitchType(sw.type)) return undefined;
  if (spanPorts(sw).includes(e.iface)) return `${sw.name} ${shortIfName(e.iface)} is a SPAN destination port: ${d.name} sees the copies, but it has no connection of its own.`;
  return `A switch sends a frame only to the port where the receiver is. So ${d.name} sees its own packets and broadcasts, not the talk of the others. For that ${sw.name} needs SPAN: "monitor session 1 source interface ..." and "monitor session 1 destination interface ${findIface(sw, e.iface)?.name ?? e.iface}".`;
}
