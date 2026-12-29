// Elections that are remembered while the time runs.
// OSPF: a router that comes later with a better priority does not become the designated
// router, only "clear ip ospf process" or a failure starts a new election; two routers that
// start together wait for the wait timer (40 seconds). The router ID stays the same until
// the process starts again.
import type { Device, DrMemory, OspfRun, Topology } from './types';
import { ipToInt } from './ip';
import { netTime } from './time';

const started = new WeakSet<Topology>();
/** the network was calculated once while the time runs: from now on new things have to wait */
export const markStarted = (topo: Topology) => void (topo.live ? started.add(topo) : started.delete(topo));
export const canWait = (topo: Topology): boolean => !!topo.live && !topo.quick && started.has(topo);

export interface Voter {
  rid: string;
  prio: number;
  self: boolean;
  mem?: DrMemory;
}

/** "wait": everybody still waits for the wait timer */
export function electDr<V extends Voter>(topo: Topology, parts: V[]): { dr?: V; bdr?: V } | 'wait' {
  const now = netTime(topo);
  const waits = (p: V) => (p.mem ? p.mem.wait !== undefined && p.mem.wait > now && !topo.quick : canWait(topo));
  const elig = parts.filter((p) => p.prio > 0).sort((a, b) => b.prio - a.prio || ipToInt(b.rid) - ipToInt(a.rid));
  const says = (p: V, what: 'dr' | 'bdr') => !waits(p) && p.mem?.[what] === p.rid;
  const drs = elig.filter((p) => says(p, 'dr'));
  const bdrs = elig.filter((p) => says(p, 'bdr') && !drs.includes(p));
  if (!drs.length && !bdrs.length && parts.every(waits)) return 'wait';
  const dr = drs[0] ?? bdrs[0] ?? elig[0];
  return { dr, bdr: bdrs.find((p) => p !== dr) ?? elig.find((p) => p !== dr) };
}

/** what the interface remembers after this election */
export const drMemory = (topo: Topology, old: DrMemory | undefined, dead: number, r: { dr?: Voter; bdr?: Voter } | 'wait'): DrMemory =>
  r === 'wait' ? { wait: old?.wait ?? netTime(topo) + dead * 1000 } : { ...(r.dr ? { dr: r.dr.rid } : {}), ...(r.bdr ? { bdr: r.bdr.rid } : {}) };

/** the router ID of a running process: a new one is used only after a restart, or while the process has no neighbours */
export function runningRid(topo: Topology, d: Device, box: 'ospfRun' | 'ospf6Run', pid: number, set: string | undefined, auto: () => string | undefined): string | undefined {
  const run = d.runtime[box]?.pid === pid ? d.runtime[box] : undefined;
  let rid = run?.rid;
  if (!rid || (!run!.active && (set ? set !== rid : run!.set))) rid = set ?? auto();
  if (topo.live) {
    if (rid) d.runtime[box] = { pid, rid, set: rid === set, active: !!run?.active };
    else delete d.runtime[box];
  }
  return rid;
}
/** remember whether the process has neighbours */
export const runningNbrs = (topo: Topology, run: OspfRun | undefined, n: number) => void (topo.live && run && (run.active = n > 0));
