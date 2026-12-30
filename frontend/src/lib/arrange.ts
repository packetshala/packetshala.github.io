// Putting devices in line: guides while dragging, and the "Arrange" menu.
export interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
}
const ICON = 54;
const NEAR = 7;
export interface Snap {
  x: number;
  y: number;
  /** canvas position of the vertical and the horizontal guide */
  gx?: number;
  gy?: number;
}
/** the place of a dragged device: next to the middle of another device it jumps into line */
export function snapTo(me: Box, others: Box[]): Snap {
  const cx = me.x + me.w / 2;
  const cy = me.y + ICON / 2;
  const r: Snap = { x: me.x, y: me.y };
  let bx = NEAR;
  let by = NEAR;
  for (const o of others) {
    const ox = o.x + o.w / 2;
    const oy = o.y + ICON / 2;
    if (Math.abs(ox - cx) < bx) {
      bx = Math.abs(ox - cx);
      r.gx = ox;
      r.x = ox - me.w / 2;
    }
    if (Math.abs(oy - cy) < by) {
      by = Math.abs(oy - cy);
      r.gy = oy;
      r.y = oy - ICON / 2;
    }
  }
  return r;
}
export type Arrange = 'row' | 'column' | 'grid';
/** new places of the selected devices */
export function arrange(how: Arrange, l: Box[]): { id: string; x: number; y: number }[] {
  if (l.length < 2) return [];
  const mid = (b: Box) => b.x + b.w / 2;
  if (how === 'grid') {
    const n = Math.ceil(Math.sqrt(l.length));
    const x0 = Math.min(...l.map(mid));
    const y0 = Math.min(...l.map((b) => b.y));
    const s = [...l].sort((a, b) => Math.round((a.y - b.y) / 60) || mid(a) - mid(b));
    return s.map((b, k) => ({ id: b.id, x: Math.round(x0 + (k % n) * 170 - b.w / 2), y: Math.round(y0 + Math.floor(k / n) * 150) }));
  }
  const row = how === 'row';
  const pos = (b: Box) => (row ? mid(b) : b.y);
  const s = [...l].sort((a, b) => pos(a) - pos(b));
  const least = (s.length - 1) * (row ? 130 : 120);
  const from = pos(s[0]);
  const span = Math.max(least, pos(s.at(-1)!) - from);
  const level = Math.round(l.reduce((n, b) => n + (row ? b.y : mid(b)), 0) / l.length);
  return s.map((b, k) => {
    const p = from + (span * k) / (s.length - 1);
    return row ? { id: b.id, x: Math.round(p - b.w / 2), y: level } : { id: b.id, x: Math.round(level - b.w / 2), y: Math.round(p) };
  });
}
