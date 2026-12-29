// How old something is: routes, neighbours, updates of the routing protocols.
import type { Device, Topology } from './types';
import type { Route } from './compute';
import { fmtAge, netTime } from './time';

const sinceStart = (d: Device) => d.runtime.boot ?? 0;
export const routeAge = (topo: Topology, d: Device, r: { prefix: string; mask: string }): string => fmtAge(netTime(topo) - (d.runtime.routeAt?.[`${r.prefix}/${r.mask}`] ?? sinceStart(d)));
/** k: "ospf|GigabitEthernet0/0|1.1.1.1", "eigrp|IF|ADDRESS", "bgp|ADDRESS", "hsrp|IF|GROUP" */
export const nbrSince = (d: Device, k: string): number => d.runtime.nbrAt?.[k] ?? sinceStart(d);
export const nbrAge = (topo: Topology, d: Device, k: string): string => fmtAge(netTime(topo) - nbrSince(d, k));

/** a number from a text, so that every neighbour has its own rhythm */
const seed = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7);
/** seconds since the last message of something that is sent every N seconds */
export const sinceLast = (topo: Topology, d: Device, every: number, who: string): number => Math.floor((netTime(topo) - sinceStart(d)) / 1000 + (seed(who) % every)) % every;
/** how many of them were sent or received since the network time "from" */
export function beats(topo: Topology, d: Device, every: number, who: string, from: number): number {
  const n = (t: number) => Math.floor((Math.floor((t - sinceStart(d)) / 1000) + (seed(who) % every)) / every);
  return every > 0 ? n(netTime(topo)) - n(from) : 0;
}
/** network time (ms) of the next message after "after" */
export function nextBeat(d: Device, every: number, who: string, after: number): number {
  const off = seed(who) % every;
  const s = Math.floor((after - sinceStart(d)) / 1000) + 1;
  const wait = (every - ((s + off) % every)) % every;
  return sinceStart(d) + (s + wait) * 1000;
}
/** seconds until a neighbour is given up when no further hello comes */
export const holdLeft = (topo: Topology, d: Device, hold: number, every: number, who: string): number => Math.max(0, hold - 1 - sinceLast(topo, d, every, who));
export const hms = (s: number): string => fmtAge(s * 1000);

/** age behind the next hop in "show ip route": RIP counts from the last update, the others from the last change */
export const viaAge = (topo: Topology, d: Device, r: Route, via: string): string => (r.code.startsWith('R') ? hms(sinceLast(topo, d, d.ios?.rip?.timers?.[0] ?? 30, via)) : routeAge(topo, d, r));
