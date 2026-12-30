// What a device prints by itself: log messages (%LINK-3-UPDOWN ...) and debug output.
// A message goes to the log buffer, to the console and to VTY lines with "terminal monitor",
// and to the syslog servers, each with its own lowest severity. The terminals read the
// feed of their device; it belongs to the device object, so a copy of a network
// (a check of a lab) does not write into the terminals.
import type { Device, Topology } from './types';
import { stampOf } from './time';

export const SEVERITY = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'];

export interface FeedLine {
  text: string;
  sev: number;
  dbg?: boolean;
  to?: 'all' | 'con' | number; // a message of another user ("send"): for this line only
}
interface Feed {
  first: number; // number of the oldest line that is kept
  lines: FeedLine[];
}
const feeds = new WeakMap<Device, Feed>();
const feedOf = (d: Device): Feed => {
  let f = feeds.get(d);
  if (!f) feeds.set(d, (f = { first: 0, lines: [] }));
  return f;
};
export const feedEnd = (d: Device): number => {
  const f = feeds.get(d);
  return f ? f.first + f.lines.length : 0;
};
export function feedFrom(d: Device, n: number): FeedLine[] {
  const f = feeds.get(d);
  return f ? f.lines.slice(Math.max(0, n - f.first)) : [];
}

/** "%LINK-3-UPDOWN: ..." -> 3 */
export const severityOf = (text: string): number => Number(/^%[\w]+(?:-[\w]+)*?-([0-7])-/.exec(text)?.[1] ?? 6);
/** level number of a name or a digit; undefined = not a level */
export function levelNo(s: string): number | undefined {
  if (/^[0-7]$/.test(s)) return Number(s);
  const k = SEVERITY.findIndex((x) => x.startsWith(s.toLowerCase()));
  return k < 0 || s.length < 2 ? undefined : k;
}

type Sender = (topo: Topology, d: Device, text: string) => void;
const senders: Sender[] = [];
/** services.ts sends the messages to the syslog servers (it needs the packet simulator) */
export const onSyslog = (f: Sender) => void senders.push(f);

export function logMessage(topo: Topology, d: Device, text: string, sev = severityOf(text)) {
  const o = d.ios;
  const cfg = o?.log ?? {};
  if (cfg.off && sev > 0) {
    // "no logging on": only the console still gets the messages
    put(d, { text: stampOf(topo, d, 'log') + text, sev });
    return;
  }
  const seq = o?.extraLines.includes('service sequence-numbers') ? `${String((d.runtime.logNo = (d.runtime.logNo ?? 0) + 1)).padStart(6, '0')}: ` : '';
  const line = `${seq}${stampOf(topo, d, 'log')}${text}`;
  put(d, { text: line, sev });
  if (cfg.buffer !== false && sev <= (cfg.buffer ?? 7)) keep(d, line);
  for (const f of senders) f(topo, d, text);
}

export function debugLine(topo: Topology, d: Device, text: string) {
  const line = stampOf(topo, d, 'debug') + text;
  put(d, { text: line, sev: 7, dbg: true });
  const cfg = d.ios?.log ?? {};
  if (!cfg.off && cfg.buffer !== false && (cfg.buffer ?? 7) >= 7) keep(d, line);
}

/** "send": a text for one line or for all lines of the device */
export const message = (d: Device, text: string, to: FeedLine['to']) => put(d, { text, sev: 0, to });

function keep(d: Device, line: string) {
  const l = d.runtime.log;
  l.push(line);
  // the size of the buffer is counted in bytes, and never more than 400 lines
  const max = d.ios?.log?.size ?? 8192;
  let n = l.reduce((s, x) => s + x.length + 1, 0);
  while (l.length > 1 && (n > max || l.length > 400)) n -= l.shift()!.length + 1;
}
let count = 0;
/** number of all lines so far: has anybody written something? */
export const feedCount = (): number => count;
function put(d: Device, l: FeedLine) {
  count++;
  const f = feedOf(d);
  f.lines.push(l);
  if (f.lines.length > 600) {
    f.first += f.lines.length - 500;
    f.lines.splice(0, f.lines.length - 500);
  }
}

/** does the console (or a VTY line with "terminal monitor") show this line? vty = number of the VTY line */
export function shownOn(d: Device, l: FeedLine, vty: number | undefined, monitor: boolean): boolean {
  if (l.to !== undefined) return l.to === 'all' || l.to === (vty ?? 'con');
  if (vty !== undefined && !monitor) return false;
  const cfg = d.ios?.log ?? {};
  const max = vty !== undefined ? cfg.monitor : cfg.console;
  return max !== false && l.sev <= (max ?? 7);
}

/** debug flags: "ip icmp", "ip packet", "ip rip" ... */
export const debugging = (d: Device, what: string): boolean => !!d.runtime.dbg?.includes(what);
