// Clusters: several devices drawn as one cloud. The network itself does not change.
import { newId } from './devices';
import type { Cluster, Topology } from './types';

const members = (t: Topology, c: Cluster) => c.ids.filter((i) => t.devices[i]);
export const clusterOf = (t: Topology, id: string) => t.clusters?.find((c) => c.ids.includes(id));
/** the node of the canvas that stands for a device: the device, or its closed cluster */
export function shownAs(t: Topology, id: string): string {
  const c = t.clusters?.length ? clusterOf(t, id) : undefined;
  return c && !c.open ? c.id : id;
}
/** frame around the members of an open cluster */
export function clusterBox(t: Topology, c: Cluster) {
  const d = members(t, c).map((i) => t.devices[i]);
  if (!d.length) return { x: c.x, y: c.y, w: 160, h: 120 };
  const x = Math.min(...d.map((k) => k.x)) - 40;
  const y = Math.min(...d.map((k) => k.y)) - 46;
  return { x, y, w: Math.max(...d.map((k) => k.x)) + 140 - x, h: Math.max(...d.map((k) => k.y)) + 130 - y };
}
/** returns the new cluster, or undefined when fewer than two devices are free */
export function makeCluster(t: Topology, ids: string[], name?: string): Cluster | undefined {
  const free = ids.filter((i) => t.devices[i] && !clusterOf(t, i));
  if (free.length < 2) return undefined;
  const l = (t.clusters ??= []);
  let n = l.length + 1;
  while (l.some((c) => c.name === `Cluster${n}`)) n++;
  const c: Cluster = { id: newId(t, 'k'), name: name ?? `Cluster${n}`, x: 0, y: 0, ids: free };
  const b = clusterBox(t, c);
  Object.assign(c, { x: Math.round(b.x + b.w / 2 - 50), y: Math.round(b.y + b.h / 2 - 35) });
  l.push(c);
  return c;
}
/** a closed cluster has been moved: its devices move with it */
export function moveCluster(t: Topology, c: Cluster, x: number, y: number) {
  const dx = Math.round(x - c.x);
  const dy = Math.round(y - c.y);
  for (const i of members(t, c)) {
    t.devices[i].x += dx;
    t.devices[i].y += dy;
  }
  c.x += dx;
  c.y += dy;
}
export function openCluster(t: Topology, c: Cluster, open: boolean) {
  if (!open) {
    // the devices may have been moved while it was open
    const b = clusterBox(t, c);
    c.x = Math.round(b.x + b.w / 2 - 50);
    c.y = Math.round(b.y + b.h / 2 - 35);
  }
  c.open = open || undefined;
}
/** drop devices that are gone, and clusters with fewer than one device */
export function tidyClusters(t: Topology) {
  if (!t.clusters) return;
  for (const c of t.clusters) c.ids = members(t, c);
  t.clusters = t.clusters.filter((c) => c.ids.length);
  if (!t.clusters.length) delete t.clusters;
}
