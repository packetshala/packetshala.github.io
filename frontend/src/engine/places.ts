// The physical view: cities, buildings, rooms and racks, and where each device stands. All sizes are
// metres. When "distances count" is on, the length of every cable (and the way of the radio waves)
// comes from here, so a PC 140 m away from its switch really loses frames.
import type { Device, DeviceType, Link, Place, PlaceKind, Topology } from './types';
import { newId } from './devices';
import { hwModel, hwOf } from './hardware';

export const WORLD = { w: 600_000, h: 360_000 };
export const RACK_U = 42;
const U = 0.0445;
export const SIZE: Record<PlaceKind, { w: number; h: number; name: string; inside: PlaceKind[] }> = {
  city: { w: 20_000, h: 12_000, name: 'City', inside: ['building'] },
  building: { w: 60, h: 40, name: 'Building', inside: ['room', 'rack'] },
  room: { w: 12, h: 8, name: 'Room', inside: ['rack'] },
  rack: { w: 0.8, h: 1, name: 'Rack', inside: [] },
};
/** what can be put into a place (undefined = the world map) */
export const insideOf = (p?: Place): PlaceKind[] => (p ? SIZE[p.kind].inside : ['city']);
export const placeOf = (t: Topology, id?: string): Place | undefined => t.phys?.places.find((p) => p.id === id);
export function chain(t: Topology, id?: string): Place[] {
  const out: Place[] = [];
  for (let p = placeOf(t, id); p && out.length < 9; p = placeOf(t, p.parent)) out.unshift(p);
  return out;
}

const RACKED: DeviceType[] = ['router', 'switch', 'l3switch', 'firewall', 'wlc', 'controller', 'server', 'hub', 'bridge', 'repeater'];
const OUTSIDE: DeviceType[] = ['cloud', 'internet'];
export const outside = (d: Device): boolean => OUTSIDE.includes(d.type) || !!d.tower;
/** height of a device in a rack */
export function unitsOf(d: Device): number {
  const hw = hwOf(d);
  const m = hw && hwModel(hw.model);
  return m && m.slots.length > 2 ? 2 : d.type === 'server' ? 2 : 1;
}
/** the first free place in a rack, counted from the top (1 ... 42) */
export function freeUnit(t: Topology, rack: string, d: Device, want = 1): number | undefined {
  const used = new Set<number>();
  for (const [id, a] of Object.entries(t.phys!.at)) {
    const x = t.devices[id];
    if (a.place === rack && x && id !== d.id) for (let k = 0; k < unitsOf(x); k++) used.add(a.y + k);
  }
  const n = unitsOf(d);
  const ok = (u: number) => u >= 1 && u + n - 1 <= RACK_U && Array.from({ length: n }, (_, k) => u + k).every((k) => !used.has(k));
  for (let k = 0; k < RACK_U; k++) {
    if (ok(want + k)) return want + k;
    if (ok(want - k)) return want - k;
  }
  return undefined;
}

/** the first map: one city, one office, a wiring closet with a rack. Later: new devices get a place. */
export function furnish(t: Topology): boolean {
  let changed = false;
  if (!t.phys || !t.phys.places.length) {
    const mk = (kind: PlaceKind, name: string, x: number, y: number, parent?: string): Place => ({ id: newId(t, 'p'), kind, name, x, y, w: SIZE[kind].w, h: SIZE[kind].h, ...(parent ? { parent } : {}) });
    const city = mk('city', 'Home City', 200_000, 120_000);
    const office = mk('building', 'Office', 8_000, 5_000, city.id);
    const closet = mk('room', 'Wiring Closet', 2, 2, office.id);
    const rack = mk('rack', 'Rack', 3, 3, closet.id);
    t.phys = { places: [city, office, closet, rack], at: {} };
    changed = true;
  }
  const { at, places } = t.phys!;
  for (const id of Object.keys(at)) if (!t.devices[id] || !places.some((p) => p.id === at[id].place)) (changed = true), delete at[id];
  const missing = Object.values(t.devices).filter((d) => !at[d.id]);
  if (!missing.length) return changed;
  const first = (k: PlaceKind) => places.find((p) => p.kind === k);
  const all = Object.values(t.devices);
  const [x0, x1] = [Math.min(...all.map((d) => d.x)), Math.max(...all.map((d) => d.x))];
  const [y0, y1] = [Math.min(...all.map((d) => d.y)), Math.max(...all.map((d) => d.y))];
  const part = (v: number, a: number, b: number) => (b > a ? (v - a) / (b - a) : 0.5);
  for (const d of missing) {
    const [fx, fy] = [part(d.x, x0, x1), part(d.y, y0, y1)];
    const rack = RACKED.includes(d.type) ? first('rack') : undefined;
    const u = rack && freeUnit(t, rack.id, d);
    const p = rack && u ? undefined : outside(d) ? first('city') ?? places[0] : first('building') ?? places[0];
    at[d.id] = rack && u ? { place: rack.id, x: 0, y: u } : { place: p!.id, x: p!.w * (outside(d) ? 0.15 + fx * 0.2 : 0.26 + fx * 0.6), y: p!.h * (outside(d) ? 0.15 + fy * 0.15 : 0.12 + fy * 0.76) };
  }
  return true;
}

/** absolute position in metres */
export function absOf(t: Topology, devId: string): { x: number; y: number; z: number } | undefined {
  const a = t.phys?.at[devId];
  if (!a) return undefined;
  const c = chain(t, a.place);
  if (!c.length) return undefined;
  const rack = c[c.length - 1].kind === 'rack';
  const o = c.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y }), { x: 0, y: 0 });
  return rack ? { ...o, z: (RACK_U - a.y) * U } : { x: o.x + a.x, y: o.y + a.y, z: 1 };
}
/** a cable goes along the walls, not straight through the room, and needs a metre to spare */
export function cableMetres(t: Topology, l: Link): number | undefined {
  const [a, b] = [absOf(t, l.a.device), absOf(t, l.b.device)];
  if (!a || !b) return undefined;
  return Math.max(1, Math.round(Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) + 1));
}
/** cables of a provider do not end after 100 m: it has its own equipment on the way */
export const providerLine = (t: Topology, l: Link): boolean => [l.a, l.b].some((e) => ['cloud', 'internet'].includes(t.devices[e.device]?.type));

/** "distances count": write the lengths into the cables. Returns true when something has changed. */
export function measure(t: Topology): boolean {
  if (!t.phys) return false;
  let changed = false;
  if (t.phys.count) {
    changed = furnish(t);
    for (const l of t.links) {
      const m = providerLine(t, l) ? undefined : cableMetres(t, l);
      if (l.len !== m) (l.len = m), (changed = true);
    }
  }
  for (const d of Object.values(t.devices)) {
    const p = t.phys.count ? absOf(t, d.id) : undefined;
    if (d.pos?.x === p?.x && d.pos?.y === p?.y) continue;
    changed = true;
    if (p) d.pos = { x: p.x, y: p.y };
    else delete d.pos;
  }
  if (changed) t.rev++;
  return changed;
}
export function setCount(t: Topology, on: boolean): void {
  furnish(t);
  if (on) t.phys!.count = true;
  else {
    delete t.phys!.count;
    for (const l of t.links) delete l.len;
  }
  t.rev++;
  measure(t);
}

export function addPlace(t: Topology, kind: PlaceKind, parent?: string): Place | string {
  furnish(t);
  const list = t.phys!.places;
  if (list.length >= 200) return 'That is enough: 200 places.';
  const up = placeOf(t, parent);
  const box = up ?? WORLD;
  const s = SIZE[kind];
  const same = list.filter((p) => p.parent === parent && p.kind === kind).length;
  let n = 1 + list.filter((p) => p.kind === kind).length;
  while (list.some((p) => p.name === `${s.name} ${n}`)) n++;
  const w = Math.min(s.w, box.w * 0.9);
  const h = Math.min(s.h, box.h * 0.9);
  const step = Math.max(w, box.w / 12) * 1.15;
  const cols = Math.max(1, Math.floor((box.w * 0.9) / step));
  const p: Place = { id: newId(t, 'p'), kind, name: `${s.name} ${n}`, x: Math.min(box.w - w, box.w * 0.05 + (same % cols) * step), y: Math.min(box.h - h, box.h * 0.6 + Math.floor(same / cols) * Math.max(h, box.h / 10)), w, h, ...(parent ? { parent } : {}) };
  list.push(p);
  return p;
}
/** a place and everything in it; its devices go one level up */
export function removePlace(t: Topology, id: string): string | undefined {
  const p = placeOf(t, id);
  if (!p) return undefined;
  const gone = new Set([id]);
  for (const q of t.phys!.places) if (chain(t, q.id).some((c) => gone.has(c.id))) gone.add(q.id);
  const to = placeOf(t, p.parent) ?? t.phys!.places.find((q) => !gone.has(q.id));
  if (!to) return 'This is the only city. The devices need a place to stand.';
  for (const [d, a] of Object.entries(t.phys!.at)) if (gone.has(a.place)) putDevice(t, d, to.id);
  t.phys!.places = t.phys!.places.filter((q) => !gone.has(q.id));
  t.rev++;
  return undefined;
}
/** put a device into a place: into the middle, or at a point (rack: y is the unit) */
export function putDevice(t: Topology, devId: string, place: string, x?: number, y?: number): string | undefined {
  const p = placeOf(t, place);
  const d = t.devices[devId];
  if (!p || !d) return 'not found';
  if (p.kind === 'rack') {
    const u = freeUnit(t, place, d, Math.max(1, Math.min(RACK_U, Math.round(y ?? 1))));
    if (!u) return `${p.name} is full.`;
    t.phys!.at[devId] = { place, x: 0, y: u };
  } else {
    const n = Object.values(t.phys!.at).filter((a) => a.place === place).length;
    t.phys!.at[devId] = { place, x: Math.max(0, Math.min(p.w, x ?? p.w * (0.3 + ((n * 0.13) % 0.5)))), y: Math.max(0, Math.min(p.h, y ?? p.h * (0.5 + ((n * 0.07) % 0.3)))) };
  }
  t.rev++;
  return undefined;
}
/** can this place go into that one? */
export function canGoInto(t: Topology, p: Place, to?: Place): boolean {
  return insideOf(to).includes(p.kind) && !chain(t, to?.id).some((c) => c.id === p.id);
}
/** the box or device that stands for a device on the map of a place; undefined = somewhere else */
export function shownIn(t: Topology, devId: string, here?: string): { place?: Place; device?: boolean } | undefined {
  const a = t.phys?.at[devId];
  if (!a) return undefined;
  if (a.place === here) return { device: true };
  const c = chain(t, a.place);
  const k = here ? c.findIndex((p) => p.id === here) : -1;
  return here && k < 0 ? undefined : { place: c[k + 1] };
}
export const nice = (m: number): string => (m >= 10_000 ? `${Math.round(m / 1000)} km` : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
