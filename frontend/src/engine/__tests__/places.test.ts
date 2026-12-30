import { expect, it } from 'vitest';
import { createDevice, emptyTopology } from '../devices';
import { autoConnection, makeLink } from '../cables';
import { addPlace, absOf, cableMetres, canGoInto, chain, furnish, measure, placeOf, putDevice, removePlace, setCount, shownIn } from '../places';
import { metres } from '../radio';
import { ping } from '../sim';
import type { DeviceType, Place, Topology } from '../types';

const add = (t: Topology, ty: DeviceType, name: string, ip?: string, x = 0) => {
  t.devices[name] = createDevice(t, ty, { id: name, name, x, y: 0 });
  if (ip) Object.assign(t.devices[name].interfaces[0], { ip, mask: '255.255.255.0' });
};
const wire = (t: Topology, a: string, b: string) => {
  const c = autoConnection(t, a, b);
  if ('error' in c) throw new Error(c.error);
  t.links.push(makeLink(`l${t.links.length}`, a, c.ai, b, c.bi, c.cable, t));
  t.rev++;
};
const net = () => {
  const t = emptyTopology();
  add(t, 'switch', 'SW', undefined, 100);
  add(t, 'pc', 'A', '10.0.0.1');
  add(t, 'pc', 'B', '10.0.0.2', 300);
  wire(t, 'A', 'SW');
  wire(t, 'B', 'SW');
  return t;
};
const at = (t: Topology, k: string) => t.phys!.places.find((p) => p.kind === k)!;

it('everything gets a place: switches in the rack, PCs in the office', () => {
  const t = net();
  expect(furnish(t)).toBe(true);
  expect(furnish(t)).toBe(false);
  expect(chain(t, t.phys!.at.SW.place).map((p) => p.kind)).toEqual(['city', 'building', 'room', 'rack']);
  expect(t.phys!.at.A.place).toBe(at(t, 'building').id);
  expect(shownIn(t, 'SW', at(t, 'building').id)?.place?.kind).toBe('room');
  expect(shownIn(t, 'SW', at(t, 'rack').id)?.device).toBe(true);
  expect(absOf(t, 'A')).toBeDefined();
  delete t.devices.B;
  t.links.pop();
  expect(furnish(t)).toBe(true);
  expect(t.phys!.at.B).toBeUndefined();
});
it('distances count: too far away means no link, a room nearer and it works', () => {
  const t = net();
  setCount(t, true);
  expect(ping(t, 'A', '10.0.0.2').ok).toBe(true);
  expect(t.links.every((l) => (l.len ?? 0) > 0 && l.len! <= 100)).toBe(true);
  const b2 = addPlace(t, 'building', at(t, 'city').id) as Place;
  Object.assign(b2, { x: at(t, 'building').x + 300, y: at(t, 'building').y });
  putDevice(t, 'B', b2.id);
  measure(t);
  expect(t.links[1].len).toBe(cableMetres(t, t.links[1]));
  expect(t.links[1].len).toBeGreaterThan(200);
  expect(ping(t, 'A', '10.0.0.2').ok).toBe(false);
  expect(metres(t.devices.A, t.devices.B)).toBeGreaterThan(200);
  setCount(t, false);
  expect(t.links[1].len).toBeUndefined();
  expect(t.devices.A.pos).toBeUndefined();
  expect(ping(t, 'A', '10.0.0.2').ok).toBe(true);
});
it('racks have 42 units and get full; deleting a place keeps its devices', () => {
  const t = emptyTopology();
  for (let i = 0; i < 50; i++) add(t, 'switch', `S${i}`);
  furnish(t);
  const rack = at(t, 'rack');
  const inRack = Object.values(t.phys!.at).filter((a) => a.place === rack.id);
  expect(inRack.length).toBe(42);
  expect(new Set(inRack.map((a) => a.y)).size).toBe(42);
  const other = Object.keys(t.phys!.at).find((d) => t.phys!.at[d].place !== rack.id)!;
  expect(putDevice(t, other, rack.id)).toMatch(/full/);
  const closet = at(t, 'room');
  expect(removePlace(t, closet.id)).toBeUndefined();
  expect(placeOf(t, rack.id)).toBeUndefined();
  expect(Object.values(t.phys!.at).every((a) => placeOf(t, a.place))).toBe(true);
  expect(removePlace(t, at(t, 'city').id)).toMatch(/only city/);
});
it('what fits into what', () => {
  const t = emptyTopology();
  furnish(t);
  expect(canGoInto(t, at(t, 'rack'), at(t, 'building'))).toBe(true);
  expect(canGoInto(t, at(t, 'building'), at(t, 'room'))).toBe(false);
  expect(canGoInto(t, at(t, 'city'), undefined)).toBe(true);
});
