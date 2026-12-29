// The time of a network. It is counted in milliseconds and moves only when tick() (live.ts)
// is called: once a second in the app, by "Fast forward", and never in a check or a test.
// Every device has its own clock, which starts on 1 March 1993 like the clock of a
// Cisco router without a battery, until it is set by hand or by NTP.
import type { Device, Topology } from './types';

export const netTime = (t: Topology): number => t.time ?? 0;
export const BOOT_EPOCH = Date.UTC(1993, 2, 1);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = (n: number) => String(n).padStart(2, '0');

/** UTC time of the device clock, in milliseconds since 1970 */
export function clockOf(topo: Topology, d: Device): number {
  const c = d.runtime.clock ?? { v: BOOT_EPOCH, at: d.runtime.boot ?? 0 };
  return c.v + (netTime(topo) - c.at);
}
export function setClock(topo: Topology, d: Device, utc: number, src: 'set' | 'ntp' | 'calendar') {
  d.runtime.clock = { v: utc, at: netTime(topo), src };
}

/** the last or first Sunday ... rule of "clock summer-time ZONE recurring" (US rule, or the given weeks) */
function weekday(year: number, week: string, day: number, month: number, h: number, m: number): number {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  let date = 1 + ((day - first + 7) % 7);
  if (week === 'last') while (date + 7 <= new Date(Date.UTC(year, month + 1, 0)).getUTCDate()) date += 7;
  else date += 7 * ((week === 'first' ? 1 : Number(week)) - 1);
  return Date.UTC(year, month, date, h, m);
}

/** time zone at this moment: name and minutes from UTC */
export function zoneOf(d: Device, utc: number): { name: string; off: number } {
  const z = d.ios?.zone;
  const s = d.ios?.summer;
  const off = z ? (z.h < 0 || Object.is(z.h, -0) ? z.h * 60 - z.m : z.h * 60 + z.m) : 0;
  if (!s) return { name: z?.name ?? 'UTC', off };
  const local = utc + off * 60000;
  const y = new Date(local).getUTCFullYear();
  const from = s.from ? s.from : weekday(y, s.rule?.[0] ?? '2', Number(s.rule?.[1] ?? 0), Number(s.rule?.[2] ?? 2), Number(s.rule?.[3] ?? 2), Number(s.rule?.[4] ?? 0));
  const to = s.to ? s.to : weekday(y, s.rule?.[5] ?? '1', Number(s.rule?.[6] ?? 0), Number(s.rule?.[7] ?? 10), Number(s.rule?.[8] ?? 2), Number(s.rule?.[9] ?? 0)) - 3600000;
  const summer = from < to ? local >= from && local < to : local >= from || local < to;
  return summer ? { name: s.name, off: off + (s.min ?? 60) } : { name: z?.name ?? 'UTC', off };
}

/** "00:05:12.345 UTC Mon Mar 1 1993" */
export function fmtDate(utc: number, zone = { name: 'UTC', off: 0 }, ms = true): string {
  const t = new Date(utc + zone.off * 60000);
  return `${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())}${ms ? '.' + String(t.getUTCMilliseconds()).padStart(3, '0') : ''} ${zone.name} ${DAYS[t.getUTCDay()]} ${MONTHS[t.getUTCMonth()].slice(0, 3)} ${t.getUTCDate()} ${t.getUTCFullYear()}`;
}
/** "Mar 02 1993 12:05 AM": how a lease or a certificate is written */
export function fmtLease(utc: number, zone = { name: 'UTC', off: 0 }): string {
  const t = new Date(utc + zone.off * 60000);
  const h = t.getUTCHours();
  return `${MONTHS[t.getUTCMonth()].slice(0, 3)} ${two(t.getUTCDate())} ${t.getUTCFullYear()} ${two(h % 12 || 12)}:${two(t.getUTCMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
}
/** clock of a device as "show clock" writes it: a star means that nobody has set it */
export function showClock(topo: Topology, d: Device): string {
  const utc = clockOf(topo, d);
  const src = d.runtime.clock?.src;
  return `${src ? '' : '*'}${fmtDate(utc, zoneOf(d, utc))}`;
}

/** number of a month: "jan", "January", 1 */
export function monthNo(s: string): number {
  const k = s.toLowerCase();
  return k.length < 3 ? -1 : MONTHS.findIndex((m) => m.toLowerCase().startsWith(k));
}

/** what stands in front of a log or debug message ("service timestamps") */
export function stampOf(topo: Topology, d: Device, kind: 'log' | 'debug'): string {
  const l = d.ios?.extraLines.find((x) => new RegExp(`^(no )?service timestamps ${kind}\\b`).test(x));
  if (!l || l.startsWith('no ')) return '';
  if (/\buptime\b/.test(l) || !/\bdatetime\b/.test(l)) return `${fmtAge(netTime(topo) - (d.runtime.boot ?? 0))}: `;
  const utc = clockOf(topo, d);
  const zone = /\blocaltime\b/.test(l) ? zoneOf(d, utc) : { name: 'UTC', off: 0 };
  const t = new Date(utc + zone.off * 60000);
  const day = String(t.getUTCDate()).padStart(2);
  return `${d.runtime.clock?.src ? '' : '*'}${MONTHS[t.getUTCMonth()].slice(0, 3)} ${day}${/\byear\b/.test(l) ? ' ' + t.getUTCFullYear() : ''} ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())}${/\bmsec\b/.test(l) ? '.' + String(t.getUTCMilliseconds()).padStart(3, '0') : ''}${/\bshow-timezone\b/.test(l) ? ' ' + zone.name : ''}: `;
}

/** an age as IOS writes it: 00:05:12, 1d02h, 2w3d */
export function fmtAge(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 86400) return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  const d = Math.floor(s / 86400);
  return d < 7 ? `${d}d${two(Math.floor(s / 3600) % 24)}h` : `${Math.floor(d / 7)}w${d % 7}d`;
}
/** time since something happened in the network */
export const since = (topo: Topology, at: number | undefined) => fmtAge(netTime(topo) - (at ?? 0));

/** "2 hours, 5 minutes" */
export function uptimeText(topo: Topology, d: Device): string {
  const m = Math.floor((netTime(topo) - (d.runtime.boot ?? 0)) / 60000);
  const unit = (n: number, w: string) => (n ? [`${n} ${w}${n > 1 ? 's' : ''}`] : []);
  const days = Math.floor(m / 1440);
  return [...unit(Math.floor(days / 7), 'week'), ...unit(days % 7, 'day'), ...unit(Math.floor(m / 60) % 24, 'hour'), `${m % 60} minute${m % 60 === 1 ? '' : 's'}`].join(', ');
}
