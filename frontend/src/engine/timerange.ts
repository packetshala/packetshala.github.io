// "time-range": access list entries that count only at certain times of the device clock.
import type { Device, TimeRange, Topology } from './types';
import { clockOf, zoneOf } from './time';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function isActive(topo: Topology, d: Device, r: TimeRange | undefined): boolean {
  if (!r) return true; // a time range that does not exist does not limit anything
  const utc = clockOf(topo, d);
  const local = utc + zoneOf(d, utc).off * 60000;
  if (r.start !== undefined && local < r.start) return false;
  if (r.end !== undefined && local > r.end) return false;
  if (!r.periodic.length) return r.start !== undefined || r.end !== undefined;
  const t = new Date(local);
  const [day, min] = [t.getUTCDay(), t.getUTCHours() * 60 + t.getUTCMinutes()];
  return r.periodic.some((p) => {
    if (p.toDay === undefined) return p.days.includes(day) && min >= p.from && min <= p.to;
    // "monday 8:00 to friday 17:00": one long time in the week
    const [a, b, n] = [p.days[0] * 1440 + p.from, p.toDay * 1440 + p.to, day * 1440 + min];
    return a <= b ? n >= a && n <= b : n >= a || n <= b;
  });
}

/** switch the entries on and off; true = something has changed */
export function syncTimeRanges(topo: Topology): boolean {
  let hit = false;
  for (const d of Object.values(topo.devices)) {
    if (!d.ios) continue;
    for (const acl of Object.values(d.ios.acls))
      for (const e of acl.entries) {
        if (!e.timeRange && !e.off) continue;
        const off = !!e.timeRange && !isActive(topo, d, d.ios.timeRanges?.[e.timeRange]);
        if (off === !!e.off) continue;
        hit = true;
        if (off) e.off = true;
        else delete e.off;
      }
  }
  return hit;
}
