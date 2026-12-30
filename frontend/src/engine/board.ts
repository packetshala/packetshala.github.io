// The pins of a board (MCU, SBC): what a program writes switches the thing on the other end of the
// IoT cable, what it reads comes from there. Also the sleeping programs: they wake with the network time.
import type { Device, ThingVal, Topology } from './types';
import { getState } from './compute';
import { netTime } from './time';
import { kindOf, mainProp } from './thingkinds';
import { measureThings, setThing } from './things';

export const PINS = ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'A0', 'A1', 'A2', 'A3'];
/** the thing on a pin */
export function onPin(t: Topology, board: Device, pin: string): Device | undefined {
  const l = t.links.find((x) => x.cable === 'iot' && [x.a, x.b].some((e) => e.device === board.id && e.iface === pin));
  const e = l && (l.a.device === board.id ? l.b : l.a);
  const d = e && t.devices[e.device];
  return d?.thing && !getState(t).off.has(d.id) ? d : undefined;
}
export type How = 'digital' | 'analog' | 'custom';
/** returns a text when nothing could be done */
export function writePin(t: Topology, board: Device, pin: string, how: How, value: string | number): string | undefined {
  const b = board.board!;
  if (!PINS.includes(pin)) return `there is no pin ${pin}`;
  if ((b.mode ??= {})[pin] !== 'out') return `${pin} is not an output: pinMode(${pin.startsWith('D') ? pin.slice(1) : pin}, OUT) is missing`;
  (b.out ??= {})[pin] = value;
  const d = onPin(t, board, pin);
  if (!d) return undefined;
  const k = kindOf(d)!;
  const p = mainProp(k);
  if (p.read) return `${d.name} is a sensor: read it, do not write to it`;
  const n = Number(value);
  let v: ThingVal = value;
  if (how === 'digital') v = p.type === 'switch' ? n > 0 : p.type === 'choice' ? (n > 0 ? p.options!.length - 1 : 0) : p.type === 'number' ? (n > 0 ? p.max! : (p.min ?? 0)) : String(value);
  else if (how === 'analog') v = p.type === 'switch' ? n > 127 : p.type === 'choice' ? Math.round((Math.min(255, Math.max(0, n)) / 255) * (p.options!.length - 1)) : p.type === 'number' ? Math.round((p.min ?? 0) + (Math.min(255, Math.max(0, n)) / 255) * ((p.max ?? 255) - (p.min ?? 0))) : String(value);
  else if (p.type === 'choice' && /^\d+$/.test(String(value))) v = n;
  const err = setThing(d, p.id, v);
  measureThings(t);
  return err;
}
/** all pins as a program sees them: digital 0/1, analog 0 ... 1023, custom = the text */
export function readPins(t: Topology, board: Device): Record<string, { d: number; a: number; c: string }> {
  const out: Record<string, { d: number; a: number; c: string }> = {};
  for (const pin of PINS) {
    const x = onPin(t, board, pin);
    const own = board.board?.out?.[pin];
    if (!x) {
      out[pin] = { d: Number(own) > 0 ? 1 : 0, a: Number(own) || 0, c: String(own ?? '') };
      continue;
    }
    const k = kindOf(x)!;
    const v = x.thing!.v[mainProp(k).id];
    const range = ({ thermometer: [-20, 60], dial: [0, 1023], waterlevel: [0, 30], servo: [0, 180] } as Record<string, [number, number]>)[k.id] ?? [0, 100];
    const num = typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) * range[1] : Math.max(0, mainProp(k).options?.indexOf(String(v)) ?? 0) * (range[1] / Math.max(1, (mainProp(k).options?.length ?? 2) - 1));
    out[pin] = { d: k.id === 'smoke' ? Number(!!x.thing!.v.alarm) : num > 0 ? 1 : 0, a: Math.max(0, Math.min(1023, Math.round(((num - range[0]) / (range[1] - range[0])) * 1023))), c: String(v) };
  }
  return out;
}

// ---- sleeping programs
const asleep = new Map<string, { t: Topology; at: number; go: () => void }>();
export function sleepBoard(t: Topology, id: string, ms: number, go: () => void): void {
  asleep.set(id, { t, at: netTime(t) + ms, go });
}
export const forgetSleep = (id: string): void => void asleep.delete(id);
export function boardTick(t: Topology): void {
  for (const [id, x] of [...asleep]) {
    if (x.t !== t || x.at > netTime(t)) continue;
    asleep.delete(id);
    x.go();
  }
}
