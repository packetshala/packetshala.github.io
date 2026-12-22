// Where the labels of a cable go: port names (and ".1") at both ends, the subnet
// beside the middle. Pure geometry, measured along the cable from end A.

const LABEL_H = 15;
const labelW = (text: string) => text.length * 6.3 + 10;
/** half the label's size measured along direction u (so the label's edge, not its centre, is placed) */
const extent = (w: number, u: { x: number; y: number }) => (Math.abs(u.x) * w) / 2 + (Math.abs(u.y) * LABEL_H) / 2;

export function edgeLayout(len: number, exitA: number, exitB: number, textA: string, textB: string, ux: number, uy: number, sideSignA = 1, sideSignB = -1) {
  const u = { x: ux, y: uy };
  const p = { x: -uy, y: ux };
  const wa = labelW(textA);
  const wb = labelW(textB);
  // link lights: just outside each device
  const gap = len - exitA - exitB; // free cable between the two devices
  let dotA = exitA + Math.min(7, Math.max(gap, 0) * 0.3);
  let dotB = exitB + Math.min(7, Math.max(gap, 0) * 0.3);
  if (gap <= 0) dotA = dotB = Math.max(len / 2 - 6, 0); // devices overlap: nowhere better
  // port labels: beyond the light, never past the middle of the cable
  const ea = extent(wa, u);
  const eb = extent(wb, u);
  let la = dotA + 9 + ea;
  let lb = dotB + 9 + eb;
  let sideA = 0;
  let sideB = 0;
  if (la + ea + 4 > len - (lb + eb)) {
    // short cable: no room in line, so put the labels beside the cable, just past each device
    la = exitA + extent(wa, u) + 2;
    lb = exitB + extent(wb, u) + 2;
    const pa = extent(wa, p) + 7;
    const pb = extent(wb, p) + 7;
    const overlapAlong = la + extent(wa, u) > len - lb - extent(wb, u);
    sideA = sideSignA * pa;
    // same side and they would cover each other: stack the second one one row further out
    sideB = sideSignB * (overlapAlong && sideSignA === sideSignB ? pa + extent(wb, p) * 2 + 3 : pb);
  }
  // both port labels as boxes along / across the cable, for placing the subnet label clear of them
  const boxes: LabelBox[] = [
    { along: la, across: sideA, ha: extent(wa, u), hc: extent(wa, p) },
    { along: len - lb, across: sideB, ha: extent(wb, u), hc: extent(wb, p) },
  ];
  return { dotA, dotB, la, lb, sideA, sideB, boxes, inLine: sideA === 0 && sideB === 0 };
}

/** A label seen from the cable: centre and half-size along it and across it (from end A). */
export type LabelBox = { along: number; across: number; ha: number; hc: number };

/**
 * Where the subnet label goes: beside the middle of the cable (above a flat cable,
 * right of a steep one, or the other side when that is closer), clear of the cable,
 * the serial zig-zag and the port labels. Returns its offset from the middle of the
 * cable, or null when the devices are too close for it.
 */
export function midLabelOffset(text: string, len: number, exitA: number, exitB: number, ux: number, uy: number, ports: LabelBox[]) {
  const w = labelW(text);
  const u = { x: ux, y: uy };
  const p = { x: -uy, y: ux };
  const ha = extent(w, u);
  const hc = extent(w, p);
  if (len - exitA - exitB < ha * 1.6) return null; // it would cover the devices
  const mid = len / 2;
  // distance from the cable needed on one side to clear every port label it would overlap
  const need = (sgn: number) => {
    let d = hc + 5;
    for (const b of ports) if (Math.abs(mid - b.along) < ha + b.ha + 2) d = Math.max(d, sgn * b.across + b.hc + hc + 3);
    return d;
  };
  const pref = Math.abs(p.y) > 0.2 ? (p.y > 0 ? -1 : 1) : p.x >= 0 ? 1 : -1;
  const dp = need(pref);
  const doth = need(-pref);
  const sgn = doth + 4 < dp ? -pref : pref;
  const d = sgn === pref ? dp : doth;
  return { dx: p.x * d * sgn, dy: p.y * d * sgn };
}
