// Two computers, one network: the devices of the other user are here as copies ("remote"), so every
// protocol works across the cable between the two networks. Each side changes only its own devices;
// what a Telnet session changes on a copy is sent back to the owner.
import { clusterBox } from './clusters';
import { emptyRuntime } from './devices';
import type { Cluster, Device, Link, Topology } from './types';

const R = 'r:';
const KEY = 'k:remote';
const isR = (id: string) => id.startsWith(R);
export const isRemote = (t: Topology, id: string) => !!t.devices[id]?.remote;
const crosses = (l: Link) => isR(l.a.device) !== isR(l.b.device);

/** the network without the copies of the other user */
export function ownPart(t: Topology): Topology {
  if (!Object.values(t.devices).some((d) => d.remote)) return t;
  const cl = t.clusters?.filter((c) => !c.remote);
  return { ...t, devices: Object.fromEntries(Object.entries(t.devices).filter(([, d]) => !d.remote)), links: t.links.filter((l) => !isR(l.a.device) && !isR(l.b.device)), clusters: cl?.length ? cl : undefined };
}
/** after undo: put the copies of the other user back */
export function withRemote(t: Topology, now: Topology): Topology {
  const rem = Object.entries(now.devices).filter(([, d]) => d.remote);
  if (!rem.length) return t;
  for (const [k, d] of rem) t.devices[k] = d;
  t.links.push(...now.links.filter((l) => (isR(l.a.device) || isR(l.b.device)) && t.devices[l.a.device] && t.devices[l.b.device]));
  const c = now.clusters?.find((x) => x.remote);
  if (c) t.clusters = [...(t.clusters ?? []), c];
  return t;
}

/** what the other side has to know about a device: everything but its place, icon and tables */
export function deviceText(d: Device): string {
  const { id: _i, x: _x, y: _y, runtime, remote: _r, icon: _c, ...rest } = d;
  return JSON.stringify({ ...rest, leases: runtime.leases });
}
type Sent = Omit<Device, 'id' | 'x' | 'y' | 'runtime'> & { leases: Device['runtime']['leases'] };
export interface NetMsg {
  t: 'net';
  name: string;
  devs: Record<string, { x: number; y: number; d: string }>;
  links: Link[];
}
export function netMsg(t: Topology, name: string): NetMsg {
  const o = ownPart(t);
  return { t: 'net', name, devs: Object.fromEntries(Object.values(o.devices).map((d) => [d.id, { x: Math.round(d.x), y: Math.round(d.y), d: deviceText(d) }])), links: o.links };
}
export interface CrossMsg {
  t: 'cross';
  /** a = the end of the sender, b = the end of the receiver */
  links: { a: Link['a']; b: Link['b']; cable: Link['cable']; dce?: 'a' | 'b'; len?: number }[];
}
export function crossMsg(t: Topology): CrossMsg {
  return {
    t: 'cross',
    links: t.links.filter(crosses).map((l) => {
      const [mine, other] = isR(l.a.device) ? [l.b, l.a] : [l.a, l.b];
      return { a: { ...mine }, b: { device: other.device.slice(R.length), iface: other.iface }, cable: l.cable, ...(l.dce ? { dce: l.dce === mine.device ? ('a' as const) : ('b' as const) } : {}), ...(l.len ? { len: l.len } : {}) };
    }),
  };
}
export interface EditMsg {
  t: 'edit';
  id: string;
  d: string;
}
const fill = (d: Device, text: string) => {
  const { leases, ...rest } = JSON.parse(text) as Sent;
  if (!Array.isArray(rest.interfaces) || typeof rest.type !== 'string' || typeof rest.name !== 'string') throw new Error('bad device');
  const keep = { id: d.id, x: d.x, y: d.y, runtime: d.runtime, remote: d.remote, icon: d.icon };
  for (const k of Object.keys(d)) delete (d as unknown as Record<string, unknown>)[k];
  Object.assign(d, rest, keep);
  if (!d.remote) delete d.remote;
  if (!d.icon) delete d.icon;
  d.runtime.leases = Array.isArray(leases) ? leases : [];
};

/** the network of the other user has changed; seen = the texts of the copies as they were received */
export function takeNet(t: Topology, m: NetMsg, seen: Map<string, string>) {
  const ids = Object.keys(m.devs);
  const want = new Set(ids.map((i) => R + i));
  for (const id of Object.keys(t.devices)) if (isR(id) && !want.has(id)) {
    delete t.devices[id];
    seen.delete(id);
  }
  // first time: beside the own network
  const c0 = t.clusters?.find((c) => c.remote);
  const own = Object.values(t.devices).filter((d) => !d.remote);
  const minX = Math.min(...ids.map((i) => m.devs[i].x));
  const minY = Math.min(...ids.map((i) => m.devs[i].y));
  const dx = c0?.shift?.x ?? (own.length ? Math.max(...own.map((d) => d.x)) + 260 : 0) - (ids.length ? minX : 0);
  const dy = c0?.shift?.y ?? (own.length ? Math.min(...own.map((d) => d.y)) : 0) - (ids.length ? minY : 0);
  for (const i of ids) {
    const id = R + i;
    if (seen.get(id) === m.devs[i].d && t.devices[id]) continue;
    const old = t.devices[id];
    const d = old ?? ({ id, x: m.devs[i].x + dx, y: m.devs[i].y + dy, runtime: emptyRuntime(), remote: m.name } as unknown as Device);
    fill(d, m.devs[i].d);
    d.remote = m.name;
    t.devices[id] = d;
    seen.set(id, deviceText(d));
  }
  t.links = [
    ...t.links.filter((l) => !(isR(l.a.device) && isR(l.b.device)) && t.devices[l.a.device] && t.devices[l.b.device]),
    ...m.links.map((l) => ({ ...l, id: R + l.id, a: { device: R + l.a.device, iface: l.a.iface }, b: { device: R + l.b.device, iface: l.b.iface }, ...(l.dce ? { dce: R + l.dce } : {}) })).filter((l) => t.devices[l.a.device] && t.devices[l.b.device]),
  ];
  if (!ids.length) {
    t.clusters = t.clusters?.filter((c) => !c.remote);
    if (!t.clusters?.length) delete t.clusters;
  } else if (c0) Object.assign(c0, { ids: ids.map((i) => R + i), name: m.name });
  else {
    const c: Cluster = { id: KEY, name: m.name, x: 0, y: 0, ids: ids.map((i) => R + i), remote: true, shift: { x: dx, y: dy } };
    const b = clusterBox(t, c);
    c.x = Math.round(b.x);
    c.y = Math.round(b.y + b.h / 2 - 35);
    (t.clusters ??= []).push(c);
  }
  t.rev++;
}
export function takeCross(t: Topology, m: CrossMsg) {
  t.links = [
    ...t.links.filter((l) => !crosses(l)),
    ...m.links
      .map((l): Link => ({ id: `x:${l.b.device}|${l.b.iface}`, a: { ...l.b }, b: { device: R + l.a.device, iface: l.a.iface }, cable: l.cable, ...(l.dce ? { dce: l.dce === 'a' ? R + l.a.device : l.b.device } : {}), ...(l.len ? { len: l.len } : {}) }))
      .filter((l) => t.devices[l.a.device] && !t.devices[l.a.device].remote && t.devices[l.b.device]),
  ];
  t.rev++;
}
/** a Telnet session of the other user has changed an own device */
export function takeEdit(t: Topology, m: EditMsg) {
  const d = t.devices[m.id];
  if (!d || d.remote) return;
  fill(d, m.d);
  t.rev++;
}
/** copies that a session on this computer has changed */
export function editsOf(t: Topology, seen: Map<string, string>): EditMsg[] {
  const out: EditMsg[] = [];
  for (const [id, old] of seen) {
    const d = t.devices[id];
    if (!d) continue;
    const s = deviceText(d);
    if (s === old) continue;
    seen.set(id, s);
    out.push({ t: 'edit', id: id.slice(R.length), d: s });
  }
  return out;
}
export function dropRemote(t: Topology) {
  Object.assign(t, ownPart(t));
  if (!t.clusters) delete t.clusters;
  t.rev++;
}
