// Radio basics without other modules: distance, signal, channels.
import type { Device, Topology } from './types';

/** pixels of the canvas for one metre */
export const PX = 5;
export const metres = (a: Device, b: Device): number => (a.pos && b.pos ? Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) : Math.hypot(a.x - b.x, a.y - b.y) / PX);
export const channelOf = (ap: Device): number => ap.radio?.channel ?? 6;
/** 0 ... 100 percent; 0 = out of range. Without a limit a radio reaches everything, but weaker */
export function signal(ap: Device, c: Device): number {
  const m = metres(ap, c);
  const r = ap.radio?.range;
  if (r !== undefined) return m > r ? 0 : Math.round(100 - 85 * (m / r));
  return Math.max(20, Math.round(100 - m / 5));
}
export const dbm = (s: number): number => Math.round(-30 - (100 - s) * 0.6);
/** channels of 2.4 GHz overlap when they are less than 5 apart; the ones of 5 GHz do not */
export const overlaps = (a: number, b: number): boolean => a === b || (a < 14 && b < 14 && Math.abs(a - b) < 5);
export function logOf(w: Device, topo: Topology, text: string): void {
  const s = Math.floor((topo.time ?? 0) / 1000);
  w.runtime.wlcLog = [...(w.runtime.wlcLog ?? []).slice(-99), `${String(Math.floor(s / 60)).padStart(3)}:${String(s % 60).padStart(2, '0')} ${text}`];
}
