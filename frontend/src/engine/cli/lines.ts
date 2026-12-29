// Settings of the lines: console, AUX and the VTY lines 0-15, which can be configured
// in groups ("line vty 0 4", "line vty 5 15").
import type { Device, IosConfig, LineCfg } from '../types';
import { isSwitchType } from '../devices';

export type LineKind = 'con' | 'vty' | 'aux';
const AUX: LineCfg = { login: 'none', transport: 'none' };

export function lineOf(o: IosConfig, kind: LineKind, no = 0): LineCfg {
  if (kind === 'con') return o.lineCon;
  if (kind === 'aux') return o.lineAux ?? AUX;
  return o.vtyAlt?.find((x) => no >= x.a && no <= x.b)?.cfg ?? o.lineVty;
}
/** highest VTY line of a device: a switch has 16 lines, a router 5 until more are configured */
export const vtyMax = (d: Device): number => d.ios?.vtyMax ?? (isSwitchType(d.type) ? 15 : 4);

const same = (a: LineCfg, b: LineCfg) => JSON.stringify(a) === JSON.stringify(b);

/** change a line, or the VTY lines a to b */
export function editLine(o: IosConfig, kind: LineKind, [a, b]: [number, number], f: (l: LineCfg) => void) {
  if (kind === 'con') return f(o.lineCon);
  if (kind === 'aux') return f((o.lineAux = o.lineAux ?? { ...AUX }));
  const next = Array.from({ length: 16 }, (_, n) => {
    const l = JSON.parse(JSON.stringify(lineOf(o, 'vty', n))) as LineCfg;
    if (n >= a && n <= b) f(l);
    return l;
  });
  o.lineVty = next[0];
  const alt: NonNullable<IosConfig['vtyAlt']> = [];
  next.forEach((l, n) => {
    if (same(l, next[0])) return;
    const last = alt[alt.length - 1];
    if (last && last.b === n - 1 && same(last.cfg, l)) last.b = n;
    else alt.push({ a: n, b: n, cfg: l });
  });
  if (alt.length) o.vtyAlt = alt;
  else delete o.vtyAlt;
}

/** groups of VTY lines as the running-config writes them: always split after line 4 */
export function vtyRuns(d: Device, o: IosConfig = d.ios!): { a: number; b: number; cfg: LineCfg }[] {
  const out: { a: number; b: number; cfg: LineCfg }[] = [];
  const max = o.vtyMax ?? (isSwitchType(d.type) ? 15 : 4);
  for (let n = 0; n <= max; n++) {
    const cfg = lineOf(o, 'vty', n);
    const last = out[out.length - 1];
    if (last && n !== 5 && same(last.cfg, cfg)) last.b = n;
    else out.push({ a: n, b: n, cfg });
  }
  return out;
}
