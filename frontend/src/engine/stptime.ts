// The time that spanning tree needs. A port that shall forward listens first and then learns,
// each for the forward delay of the root bridge (15 seconds): the amber light. PortFast, a
// proposal between two rapid switches, and a blocked port are decided at once.
// The timers belong to the network object: a copy (the check of a lab), an opened project
// and an undo start with a converged tree.
import type { Device, Topology } from './types';
import type { DerivedState, StpPortInfo } from './compute';
import { isSwitchType } from './devices';
import { farEnds, key } from './l2';
import { netTime } from './time';
import { instanceOf } from './stp';

export interface PortTimer {
  s: StpPortInfo['state'];
  t: number; // network time since when the port is in this state
  wait?: number; // on the way to forwarding: ms in this state
  edge?: boolean;
}
export type PortTimers = Map<string, PortTimer>; // key dev|port|vlan

/** the timers of MST belong to an instance, not to a VLAN: number of the instance + this */
export const MST_KEY = 5000;

const mem = new WeakMap<Topology, PortTimers>();
export const portTimers = (topo: Topology): PortTimers | undefined => mem.get(topo);

export interface StpClock {
  state: (k: string, fwd: boolean, o: { edge: boolean; now: boolean; rapid: boolean; delay: number }) => StpPortInfo['state'];
  /** all ports are done: ports that have started or stopped to forward without a wait (a topology change) */
  end: () => string[];
}

/** undefined: the time stands still, every port has its final state at once */
export function stpClock(topo: Topology): StpClock | undefined {
  if (!topo.live) {
    mem.delete(topo);
    return undefined;
  }
  const old = mem.get(topo);
  const all: PortTimers = new Map();
  const t = netTime(topo);
  const changes: string[] = [];
  return {
    state(k, fwd, o) {
      const m = old?.get(k);
      let n: PortTimer;
      if (!fwd) n = m?.s === 'BLK' && !m.wait ? m : { s: 'BLK', t };
      else if (m?.s === 'FWD') n = m;
      else if (!old || topo.quick || o.edge || o.now) {
        n = { s: 'FWD', t };
        if (old && !o.edge) changes.push(k);
      } else n = m?.wait ? m : { s: o.rapid ? 'BLK' : 'LIS', t, wait: o.delay };
      n.edge = o.edge;
      if (!fwd && m?.s === 'FWD' && !m.edge && !o.rapid) changes.push(k);
      all.set(k, n);
      return n.s;
    },
    end() {
      for (const [k, m] of old ?? []) if (!all.has(k) && m.s === 'FWD' && !m.edge) changes.push(k);
      mem.set(topo, all);
      return changes;
    },
  };
}

/** a device starts again: its ports begin with listening */
export function stpForget(topo: Topology, dev?: string) {
  const m = mem.get(topo);
  for (const k of [...(m?.keys() ?? [])]) if (!dev || k.startsWith(`${dev}|`)) m!.delete(k);
}

/** seconds until the port forwards */
export function secondsLeft(topo: Topology, m: PortTimer): number {
  if (!m.wait) return 0;
  const states = m.s === 'LRN' ? 1 : 2;
  return Math.max(1, Math.ceil((states * m.wait - (netTime(topo) - m.t)) / 1000));
}

/** the time goes on: ports whose wait is over get their next state; true = something has changed */
export function stpTick(topo: Topology, st: DerivedState): boolean {
  const now = netTime(topo);
  let hit = false;
  for (const [k, m] of mem.get(topo) ?? []) {
    if (!m.wait || now - m.t < m.wait) continue;
    hit = true;
    m.t += m.wait;
    if (m.s !== 'LRN') m.s = 'LRN';
    else {
      m.s = 'FWD';
      delete m.wait;
      if (!m.edge) topologyChange(topo, st, k);
    }
  }
  if (hit) topo.rev++;
  return hit;
}

/** the switches of a VLAN hear about a topology change: they count it and forget old MAC addresses faster */
export function topologyChange(topo: Topology, st: DerivedState, k: string) {
  const [dev, port, vlan] = k.split('|');
  const v = Number(vlan);
  const mst = v >= MST_KEY;
  const all = (mst ? st.mst.get(v - MST_KEY) : st.stp.get(v))?.bridges;
  const me = all?.get(dev);
  const now = netTime(topo);
  const note = (d: Device, p?: string) => {
    if (!d.ios) return;
    const old = d.runtime.tcn?.[v];
    (d.runtime.tcn = d.runtime.tcn ?? {})[v] = { n: (old?.n ?? 0) + 1, t: now, port: p };
    const age = (d.ios.macAging ?? 300) * 1000;
    // the addresses of this VLAN live only for one more forward delay (15 seconds)
    for (const m of d.runtime.mac) if ((mst ? instanceOf(d.ios.mst, m.vlan) === v - MST_KEY : m.vlan === v) && age) m.t = Math.min(m.t ?? now, now - age + 15000);
  };
  if (!all || !me) return;
  note(topo.devices[dev], port);
  // the message goes up to the root, and the root tells all the others
  let from: string | undefined;
  let cur = dev;
  for (let n = 0; n < all.size && cur !== me.rootDev; n++) {
    const up = all.get(cur)?.rootPort;
    if (!up) break;
    const phys = st.channels.get(key(cur, up))?.bundled[0] ?? up;
    const e = farEnds(topo, st, cur, phys).find((x) => isSwitchType(x.dev.type));
    if (!e) break;
    cur = e.dev.id;
    from = st.bundle.get(key(cur, e.iface.name)) ?? e.iface.name;
  }
  for (const [id, b] of all) if (id !== dev && b.rootDev === me.rootDev) note(topo.devices[id], id === me.rootDev ? from : b.rootPort);
}
