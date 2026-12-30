// Internet of Things: smart things for a home or office, the environment around them (temperature,
// smoke, light ...), the IoT server or home gateway they register at, and its rules
// ("if the smoke detector is on, open the window").
import type { Device, Env, IotRule, ThingVal, Topology } from './types';
import { getState, isUp } from './compute';
import { appRequest } from './sim';
import { dhcpRenew } from './services';
import { netTime } from './time';
import { isIp } from './ip';
import { ENV, IOT_PORT, kindOf, LAMP, mainProp, newEnv, step, type EnvKey } from './thingkinds';

export * from './thingkinds';
export const envOf = (topo: Topology): Env => topo.env ?? newEnv(netTime(topo));

/** set a value by hand, by a rule, from the monitor or from a board; returns a text when it is not possible */
export function setThing(d: Device, prop: string, val: ThingVal, own = false): string | undefined {
  const k = kindOf(d);
  const p = k?.props.find((x) => x.id === prop);
  if (!k || !p) return `${d.name} has no "${prop}"`;
  if (p.read && !own) return `${d.name}: ${p.label} is measured, nobody can set it`;
  const v = d.thing!.v;
  let x: ThingVal = val;
  if (p.type === 'switch') x = val === true || val === 1 || /^(true|on|1|yes)$/i.test(String(val));
  else if (p.type === 'choice') {
    const n = typeof val === 'number' ? val : p.options!.findIndex((o) => o.toLowerCase() === String(val).toLowerCase());
    if (!p.options![n]) return `${d.name}: ${p.label} can be ${p.options!.join(', ')}`;
    x = p.options![n];
  } else if (p.type === 'number') {
    x = Number(val);
    if (!Number.isFinite(x)) return `${d.name}: ${p.label} needs a number`;
    if (p.min !== undefined) x = Math.max(p.min, Math.min(p.max ?? x, x));
  } else x = String(val).slice(0, 64);
  if (k.id === 'door' && ((prop === 'on' && x && v.lock) || (prop === 'lock' && x && v.on))) return prop === 'on' ? `${d.name} is locked` : `${d.name} is open: close it first`;
  v[prop] = x;
  return undefined;
}
/** the short text under a thing on the canvas */
export function brief(d: Device): string {
  const k = kindOf(d);
  if (!k) return '';
  const p = mainProp(k);
  const v = d.thing!.v[p.id];
  if (k.id === 'smoke' && d.thing!.v.alarm) return 'ALARM';
  if (p.type === 'switch') return v ? p.label : ({ Open: 'Closed', Motion: 'No motion', Pressed: 'Released' }[p.label] ?? 'Off');
  return `${v}${p.unit ? ` ${p.unit}` : ''}`;
}
export const lively = (d: Device): boolean => {
  const k = kindOf(d);
  if (!k) return false;
  const v = d.thing!.v;
  return k.id === 'smoke' ? !!v.alarm : typeof v[mainProp(k).id] === 'number' ? k.id === 'servo' || k.id === 'dial' ? Number(v[mainProp(k).id]) > 0 : false : !!v[mainProp(k).id] && v[mainProp(k).id] !== 'Off';
};

// ---------------------------------------------------------------------------
// the environment
// ---------------------------------------------------------------------------
const things = (t: Topology) => Object.values(t.devices).filter((d) => d.thing);
/** light in the room: daylight and lamps */
export function roomLight(t: Topology): number {
  const off = getState(t).off;
  return Math.min(100, envOf(t).light + things(t).reduce((s, d) => s + (d.thing!.kind === 'lamp' && !off.has(d.id) ? step(d.thing!.v.level, LAMP) * 20 : 0), 0));
}
/** the room changes; returns true when a thing measures something new */
export function envTick(t: Topology, dt: number): boolean {
  const list = things(t);
  if (!list.length && !t.env) return false;
  const e = (t.env ??= newEnv(netTime(t)));
  const off = getState(t).off;
  const s = dt / 1000;
  const lim = (k: EnvKey, v: number) => {
    const x = ENV.find((y) => y.id === k)!;
    return Math.max(x.min, Math.min(x.max, v));
  };
  const open = list.filter((d) => !off.has(d.id) && kindOf(d)?.opening?.(d.thing!.v)).length;
  for (const d of list) {
    if (off.has(d.id)) continue;
    const f = kindOf(d)?.effect?.(d.thing!.v, e) ?? {};
    for (const [k, v] of Object.entries(f)) e[k as EnvKey] = lim(k as EnvKey, e[k as EnvKey] + v! * s);
  }
  // the room goes back to the weather outside, much faster with something open
  const back = 1 - Math.exp(-s * (open ? 0.02 * open : 0.0005));
  e.temp += (e.out.temp - e.temp) * back;
  e.humidity += (e.out.humidity - e.humidity) * back;
  e.smoke = lim('smoke', e.smoke - s * (0.1 + open * 2.5));
  e.water = lim('water', e.water - s * 0.01);
  // enough water puts a fire out
  if (list.some((d) => d.thing!.kind === 'sprinkler' && d.thing!.v.on && !off.has(d.id)) && e.water > 0.5) for (const d of list) if (d.thing!.kind === 'fire') d.thing!.v.on = false;
  return measureThings(t);
}
export function measureThings(t: Topology): boolean {
  let hit = false;
  const e = envOf(t);
  const off = getState(t).off;
  for (const d of things(t)) {
    if (off.has(d.id)) continue;
    const th = d.thing!;
    const now: Record<string, ThingVal> = th.kind === 'lightsensor' ? { light: Math.round(roomLight(t)) } : (kindOf(d)?.sense?.(e, th.v) ?? {});
    if (th.until !== undefined && th.until <= netTime(t)) {
      delete th.until;
      now.on = false;
    }
    for (const [k, v] of Object.entries(now)) if (th.v[k] !== v) (th.v[k] = v), (hit = true);
  }
  return hit;
}
/** Alt + click on the canvas: the next state */
export function pokeThing(t: Topology, d: Device): void {
  const k = kindOf(d)!;
  const p = mainProp(k);
  const v = d.thing!.v[p.id];
  if (p.read) return void ((k.id === 'motion' || k.id === 'button') && touchThing(t, d, k.id === 'motion' ? 5 : 2));
  if (p.type === 'switch') setThing(d, p.id, !v);
  else if (p.type === 'choice') setThing(d, p.id, (p.options!.indexOf(String(v)) + 1) % p.options!.length);
  measureThings(t);
}
/** somebody walks by the motion detector, or presses the button */
export function touchThing(t: Topology, d: Device, seconds: number): void {
  d.thing!.v.on = true;
  d.thing!.until = netTime(t) + seconds * 1000;
}

// ---------------------------------------------------------------------------
// registration at a home gateway or an IoT server
// ---------------------------------------------------------------------------
export interface ThingReg {
  ok: boolean;
  why?: string;
  server?: Device;
  user?: string;
}
const cache = new WeakMap<Topology, { rev: number; map: Map<string, ThingReg> }>();
export function thingRegs(t: Topology): Map<string, ThingReg> {
  const c = cache.get(t);
  if (c && c.rev === t.rev) return c.map;
  const map = new Map<string, ThingReg>();
  for (const d of things(t)) if (!kindOf(d)?.part) map.set(d.id, register(t, d));
  for (const d of Object.values(t.devices)) if (d.board && d.board.net) map.set(d.id, register(t, d));
  cache.set(t, { rev: t.rev, map });
  return map;
}
function register(t: Topology, d: Device): ThingReg {
  const st = getState(t);
  const no = (why: string): ThingReg => ({ ok: false, why });
  if (st.off.has(d.id)) return no(`${d.name} is off`);
  const nic = d.interfaces.find((i) => i.ip && isUp(st, d.id, i.name));
  if (!nic) return no(d.interfaces.some((i) => (i.kind === 'eth' || i.kind === 'wireless') && isUp(st, d.id, i.name)) ? 'no IP address from DHCP' : 'no network: neither a cable nor Wi-Fi');
  const r = d.iotReg ?? { to: 'gateway' };
  const ip = r.to === 'gateway' ? d.host?.gateway : r.ip;
  if (!ip || !isIp(ip)) return no(r.to === 'gateway' ? 'no home gateway: the thing has no default gateway' : 'the address of the IoT server is missing');
  const a = appRequest(t, d.id, ip, 'tcp', IOT_PORT, 'MQTT', { commit: false });
  if (!a.ok || !a.device) return no(`${ip} does not answer: ${a.reason}`);
  const srv = a.device.iot;
  if (!srv?.on) return no(`${a.device.name} is no home gateway and no IoT server`);
  const u = r.to === 'gateway' ? srv.users[0] : srv.users.find((x) => x.name === r.user && x.pw === r.pw);
  if (!u) return no(`${a.device.name} refuses the user "${r.user ?? ''}"`);
  return { ok: true, server: a.device, user: u.name };
}
/** the things a user sees in the monitor */
export const thingsAt = (t: Topology, server: Device, user?: string): Device[] => [...thingRegs(t)].filter(([, r]) => r.ok && r.server === server && (!user || r.user === user)).map(([id]) => t.devices[id]);

const booted = new WeakMap<Topology, number>();
/** things ask for an address when they get a connection, without being told */
export function bootThings(t: Topology): void {
  if (booted.get(t) === t.rev) return;
  for (const d of Object.values(t.devices)) {
    if ((!d.thing && !d.board) || !d.host?.dhcp) continue;
    const st = getState(t);
    const up = d.interfaces.find((i) => (i.kind === 'eth' || i.kind === 'wireless') && isUp(st, d.id, i.name));
    const has = d.interfaces.find((i) => i.ip);
    if (up && (!has || has !== up)) {
      if (has) has.ip = has.mask = undefined;
      dhcpRenew(t, d.id);
    } else if (!up && has) {
      has.ip = has.mask = undefined;
      d.host.gateway = undefined;
      t.rev++;
    }
  }
  booted.set(t, t.rev);
}

// ---------------------------------------------------------------------------
// rules
// ---------------------------------------------------------------------------
export const OPS = ['=', '!=', '>', '>=', '<', '<='] as const;
const same = (v: ThingVal | undefined): string => (v === true ? 'true' : v === false ? 'false' : String(v ?? '').toLowerCase());
export function test(v: ThingVal | undefined, op: string, want: ThingVal): boolean {
  if (v === undefined) return false;
  if (op === '=') return same(v) === same(want);
  if (op === '!=') return same(v) !== same(want);
  const [a, b] = [Number(v), Number(want)];
  return op === '>' ? a > b : op === '>=' ? a >= b : op === '<' ? a < b : a <= b;
}
export function holds(t: Topology, r: IotRule, reach: Set<string>): boolean {
  if (!r.on || !r.if.length) return false;
  const ok = r.if.map((c) => reach.has(c.dev) && test(t.devices[c.dev]?.thing?.v[c.prop], c.op, c.val));
  return r.any ? ok.some(Boolean) : ok.every(Boolean);
}
/** the servers look at their rules; only registered things count */
export function rulesTick(t: Topology): boolean {
  let hit = false;
  const off = getState(t).off;
  for (const s of Object.values(t.devices)) {
    if (!s.iot?.on || !s.iot.rules.length || off.has(s.id)) continue;
    const reach = new Set(thingsAt(t, s).map((d) => d.id));
    for (const r of s.iot.rules) {
      const now = holds(t, r, reach);
      if (now !== !!r.active) (r.active = now || undefined), (hit = true);
      if (!now) continue;
      for (const a of r.then) {
        const d = t.devices[a.dev];
        if (!d || !reach.has(a.dev)) continue;
        const before = d.thing!.v[a.prop];
        setThing(d, a.prop, a.val);
        if (d.thing!.v[a.prop] !== before) hit = true;
      }
    }
  }
  return hit;
}
/** once a second: the room, then the rules */
export function iotTick(t: Topology, dt: number): boolean {
  const a = envTick(t, dt);
  const b = rulesTick(t);
  if (b) measureThings(t);
  return a || b;
}
