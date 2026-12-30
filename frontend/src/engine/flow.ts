// Packet flow: runs a test and turns its steps into what the panel and the canvas show
// (messages, cables, what changed in the headers). No React in here.
import { manyOut, manyView, pingMany } from './many';
import type { Device, SimMsg, SimStep, SimWire, Topology } from './types';
import { getState, isUp } from './compute';
import { getState6, globalsOf } from './compute6';
import { isHostType, isIosDevice } from './devices';
import { appRequest, ping, traceroute, type PingResult, type TraceHop } from './sim';
import { appRequest6, ping6, traceroute6 } from './sim6';
import { dnsResolve, dnsResolve6, httpGet } from './services';
import { isIp, sameSubnet } from './ip';
import { fmt6, isIp6 } from './ip6';
import { appOf, checkOwn, sendOwn, type OwnPacket } from './own';
import { sshStart, telnetOpen } from './talk';
import { neighbourView } from './exchange';
import { netTime } from './time';

export type TestType = 'ping' | 'trace' | 'http' | 'dns' | 'ssh' | 'telnet' | 'own' | 'nbr';
export interface FlowTest {
  type: TestType;
  from: string; // device id
  to: string; // address, device name, DNS name or URL
  own?: OwnPacket; // type "own": the values of the packet
}
/** a test in the list: it is kept in the project and can be run again */
export interface SavedTest {
  id: string;
  test: FlowTest;
  fail?: boolean; // the test must fail (an access list, a guest network)
  every?: number; // seconds: it runs again and again
  last?: { ok: boolean; t: number; note?: string };
}
export interface Scenario {
  id: string;
  name: string;
  note?: string;
  tests: SavedTest[];
}

export interface SimView {
  title: string;
  steps: SimStep[];
  ok: boolean;
  /** one line under the title: the result, or why it failed */
  note?: string;
  /** set when the panel can run the same test again */
  test?: FlowTest;
}

// ---------------------------------------------------------------------------
// results of a test (used by the panel and by the commands of the terminals)
// ---------------------------------------------------------------------------
export function pingView(d: Device, r: Pick<PingResult, 'results' | 'ok' | 'steps' | 'reason' | 'dstIp'>, o: { name?: string; before?: SimStep[] } = {}): SimView {
  const n = r.results.filter((x) => x === '!').length;
  const all = r.results.length;
  const lost = r.ok && all > 1 && r.results[0] === '.' && r.results[1] === '!';
  const note = !r.ok
    ? r.reason
    : lost
      ? `${n} of ${all} answered. The first one is lost while a router asks for a MAC address. The steps show this ARP question and a ping that gets through.`
      : `${n} of ${all} answered${all > 1 ? '. You see the first one, the others take the same way' : ''}.`;
  const isName = !!o.name && !isIp(o.name) && !isIp6(o.name); // not only another way to write the same address
  return { title: `Ping ${isName ? `${o.name} (${r.dstIp})` : r.dstIp} from ${d.name}`, steps: [...(o.before ?? []), ...r.steps], ok: r.ok, note, test: { type: 'ping', from: d.id, to: o.name ?? r.dstIp } };
}

export function traceView(d: Device, to: string, r: { hops: Pick<TraceHop, 'ip'>[]; reached: boolean; steps: SimStep[] }, before: SimStep[] = []): SimView {
  const way = r.hops.map((h) => h.ip ?? '*');
  // the same router twice: the packet runs in a circle
  const loop = !r.reached && way.some((ip, i) => ip !== '*' && way.indexOf(ip) < i - 1);
  const shown = way.length > 6 ? [...way.slice(0, 3), `${way.length - 5} more`, ...way.slice(-2)] : way;
  return { title: `Traceroute to ${to} from ${d.name}`, steps: [...before, ...r.steps], ok: r.reached, note: `${r.reached ? '' : 'Not reached. '}${way.length} ${way.length === 1 ? 'hop' : 'hops'}: ${shown.join(' → ')}. ${loop ? 'The same routers come again and again: this is a routing loop.' : 'A real traceroute sends each probe three times.'}`, test: { type: 'trace', from: d.id, to } };
}

export function dnsView(d: Device, name: string, type: string, q: { ok: boolean; records: { value: string }[]; reason?: string; steps: SimStep[] }): SimView {
  const ok = q.ok && q.records.length > 0;
  return { title: `DNS question ${name} (${type}) from ${d.name}`, steps: q.steps, ok, note: ok ? q.records.map((r) => r.value).join(', ') : q.reason ?? `The server knows no ${type} record for ${name}.`, test: type === 'A' ? { type: 'dns', from: d.id, to: name } : undefined };
}

/** devices that can start a test */
export const canTest = (d: Device) => isHostType(d.type) || isIosDevice(d) || d.type === 'wrouter' || d.type === 'wlc' || (d.type === 'ap' && !!d.interfaces[0].ip);

/** the address to use when a device is chosen as the destination: one in the network of the sender if there is one */
export function addressOf(topo: Topology, d: Device, from?: Device): string | undefined {
  if (d.type === 'internet') return d.publicHosts?.[0]?.ip ?? d.interfaces.find((i) => i.ip)?.ip;
  const st = getState(topo);
  const ifs = d.interfaces.filter((i) => i.ip);
  const up = ifs.filter((i) => isUp(st, d.id, i.name));
  const mine = from?.interfaces.filter((i) => i.ip && i.mask) ?? [];
  const near = up.find((i) => mine.some((m) => sameSubnet(i.ip!, m.ip!, m.mask!)));
  const v4 = (near ?? up[0] ?? ifs[0])?.ip ?? (d.type === 'wrouter' ? d.wrouter?.lanIp : undefined);
  if (v4) return v4;
  const s6 = getState6(topo);
  for (const i of d.interfaces) for (const a of globalsOf(s6, d, i.name)) return fmt6(a.addr);
  return undefined;
}

/** run a test and give back what the packet flow shows */
export function runTest(topo: Topology, t: FlowTest): SimView {
  const d = topo.devices[t.from];
  const to = t.to.trim();
  if (!d) return { title: 'The device of this test does not exist any more', steps: [], ok: false };
  const test: FlowTest = { ...t, to };
  if (t.type === 'nbr') {
    const x = Object.values(topo.devices).find((y) => y.name.toLowerCase() === to.toLowerCase() || y.interfaces.some((i) => i.ip === to));
    if (!x || x === d) return { title: `Neighbours of ${d.name}`, steps: [], ok: false, note: `${to || 'This'} is no other router of this network.`, test };
    return { ...neighbourView(topo, d, x), test };
  }
  if (t.type === 'own') {
    const o = t.own ?? { app: 'ping' };
    const app = appOf(o.app);
    const bad = checkOwn(o);
    const x = isIp(to) ? undefined : Object.values(topo.devices).find((y) => y.name.toLowerCase() === to.toLowerCase());
    const ip = x ? addressOf(topo, x, d) : to;
    const what = `${app.label.split(' (')[0]}${app.port && o.dport && o.dport !== app.port ? ` on port ${o.dport}` : !app.port && o.dport ? ` ${o.dport}` : ''}`;
    const title = `Own packet: ${what} to ${to} from ${d.name}`;
    if (bad || !ip || !isIp(ip)) return { title, steps: [], ok: false, note: bad ?? `${to} is no IPv4 address and no device with one.`, test };
    const r = sendOwn(topo, d.id, ip, o);
    return { title, steps: r.steps, ok: r.ok, note: r.note, test };
  }
  if (t.type === 'dns') {
    const r = dnsResolve(topo, d.id, to);
    const six = r.ok ? undefined : dnsResolve6(topo, d.id, to);
    return { title: `DNS lookup of ${to} from ${d.name}`, steps: r.steps, ok: r.ok || !!six, note: r.ok ? `${to} is ${r.ip}` : six ? `${to} is ${six}` : r.reason, test };
  }
  const plain = /^https?:\/\//i.test(to) ? to.replace(/^https?:\/\//i, '').replace(/[/:].*$/, '') : to;
  const dev = isIp(plain) || isIp6(plain) ? undefined : Object.values(topo.devices).find((x) => x.name.toLowerCase() === plain.toLowerCase());
  const known = dev && addressOf(topo, dev, d);
  if (dev && !known) return { title: `${dev.name} has no IP address`, steps: [], ok: false, note: `Give ${dev.name} an address first, or type an address.`, test };
  if (t.type === 'http') {
    const url = known ? (/^https?:/i.test(to) ? to.replace(plain, known) : `http://${isIp6(known) ? `[${known}]` : known}`) : /^https?:/i.test(to) || isIp6(to) ? to : `http://${to}`;
    const r = httpGet(topo, d.id, url);
    return { title: `Web page ${url.replace(/^http:\/\//, '')} for ${d.name}`, steps: r.steps, ok: r.ok, note: r.ok ? 'The page is loaded.' : r.reason, test };
  }
  let ip = known ?? plain;
  let before: SimStep[] = [];
  if (!isIp(ip) && !isIp6(ip)) {
    const r = dnsResolve(topo, d.id, ip);
    const six = r.ok ? undefined : dnsResolve6(topo, d.id, ip);
    if (!r.ok && !six) return { title: `The name ${ip} is not found`, steps: r.steps, ok: false, note: r.reason, test };
    before = r.steps;
    ip = r.ip ?? six!;
  }
  if (t.type === 'ping' && isIp(ip) && manyOut(topo, d, ip).length) return { ...manyView(d, ip, pingMany(topo, d.id, ip)), test };
  if (t.type === 'ping') return { ...pingView(d, isIp6(ip) ? ping6(topo, d.id, ip, 4) : ping(topo, d.id, ip, 4), { name: plain, before }), test };
  if (t.type === 'trace') return { ...traceView(d, ip, isIp6(ip) ? traceroute6(topo, d.id, ip) : traceroute(topo, d.id, ip), before), test };
  const port = t.type === 'ssh' ? 22 : 23;
  const app = t.type === 'ssh' ? 'SSH' : 'Telnet';
  const r = (isIp6(ip) ? appRequest6 : appRequest)(topo, d.id, ip, 'tcp', port, app);
  const host = r.device?.name ?? ip;
  r.say?.(t.type === 'ssh' ? sshStart(host) : telnetOpen(host).slice(0, 1));
  return { title: `${app} (TCP ${port}) to ${ip} from ${d.name}`, steps: [...before, ...r.steps], ok: r.ok, note: r.ok ? 'The connection is open. The login comes next: use the terminal to see it too.' : r.reason, test };
}

/** run a test of the list and remember how it ended */
export function runSaved(topo: Topology, s: SavedTest): SimView {
  const v = runTest(topo, s.test);
  s.last = { ok: v.ok, t: netTime(topo), ...(v.note ? { note: v.note } : {}) };
  return v;
}
/** is the result what was expected? */
export const asWanted = (s: SavedTest): boolean | undefined => (s.last ? s.last.ok !== !!s.fail : undefined);

/** several tests that start in the same moment: steps with the same time happen together */
export function together(views: SimView[], title: string): SimView {
  const steps = views.flatMap((v) => v.steps.map((s, t) => ({ ...s, t })));
  steps.sort((a, b) => a.t - b.t);
  const ok = views.filter((v) => v.ok).length;
  return { title, steps, ok: ok === views.length, note: `${ok} of ${views.length} were successful.` };
}

/** steps that happen in the same moment: the indexes of the first and the last one */
export interface Frame {
  from: number;
  to: number;
}
export function framesOf(steps: SimStep[]): Frame[] {
  const out: Frame[] = [];
  steps.forEach((s, i) => {
    const l = out[out.length - 1];
    if (l && s.t !== undefined && steps[l.from].t === s.t) l.to = i;
    else out.push({ from: i, to: i });
  });
  return out;
}

/** all steps that are on the canvas together with step i */
export function momentOf(steps: SimStep[], i: number): SimStep[] {
  const s = steps[i];
  if (!s) return [];
  if (s.t === undefined) return [s];
  let a = i;
  while (a > 0 && steps[a - 1].t === s.t) a--;
  let b = i;
  while (b < steps.length - 1 && steps[b + 1].t === s.t) b++;
  return steps.slice(a, b + 1);
}

// ---------------------------------------------------------------------------
// what one step means for the canvas and the list
// ---------------------------------------------------------------------------

/** the frames that move in a step */
export function wiresOf(s: SimStep | undefined): SimWire[] {
  if (!s) return [];
  if (s.wires) return s.wires;
  return s.linkId && s.to ? [{ linkId: s.linkId, from: s.device, to: s.to, tag: s.tag }] : [];
}

/** 802.1Q tags of a broadcast that leaves on several cables, in words */
export function tagsOf(s: SimStep, name: (id: string) => string): string | undefined {
  const w = s.wires ?? [];
  const tagged = w.filter((x) => x.tag !== undefined);
  if (!tagged.length) return undefined;
  const vlans = [...new Set(tagged.map((x) => x.tag))].map((v) => `VLAN ${v} to ${tagged.filter((x) => x.tag === v).map((x) => name(x.to)).join(', ')}`);
  const plain = w.filter((x) => x.tag === undefined).map((x) => name(x.to));
  return `${vlans.join('; ')}${plain.length ? `; no tag to ${plain.join(', ')}` : ''}`;
}

/** steps of the same message that follow each other; a message comes back after an ARP question in the middle */
export interface StepGroup {
  msg?: SimMsg;
  from: number;
  to: number; // last index
  again: boolean;
}
export function groupsOf(steps: SimStep[]): StepGroup[] {
  const out: StepGroup[] = [];
  const seen = new Set<SimMsg | undefined>();
  steps.forEach((s, i) => {
    const last = out[out.length - 1];
    if (last && last.msg === s.msg) {
      last.to = i;
      return;
    }
    out.push({ msg: s.msg, from: i, to: i, again: seen.has(s.msg) });
    seen.add(s.msg);
  });
  return out;
}

/** protocol of a step: decides the colour of the envelope and the filter */
export const protoOf = (s: SimStep | undefined): string => s?.msg?.proto ?? (s?.kind === 'arp' ? 'ARP' : s?.app ?? s?.l4?.toUpperCase() ?? 'IP');

const PACKET = ['srcIp', 'dstIp', 'ttl', 'sport', 'dport'] as const;
const FIELDS = ['srcMac', 'dstMac', 'tag', 'enc', ...PACKET] as const;
export type FlowField = (typeof FIELDS)[number];
export type Changes = Partial<Record<FlowField, { before?: string | number }>>;

/**
 * What the device changed: the frame that leaves in this step compared with the frame of the same
 * message on the cable before (new MAC addresses and TTL - 1 at a router, the tag at a switch, NAT).
 * A step inside a device (route lookup, NAT) shows what it changes in the packet itself.
 */
export function changesAt(steps: SimStep[], i: number): Changes {
  const s = steps[i];
  const out: Changes = {};
  if (!s || s.kind === 'arp' || s.kind === 'ndp') return out;
  if (!wiresOf(s).length) {
    let k = i - 1;
    while (k >= 0 && steps[k].msg !== s.msg) k--;
    const p = steps[k];
    if (p && p.op === s.op) for (const f of PACKET) if (p[f] !== undefined && s[f] !== undefined && p[f] !== s[f]) out[f] = { before: p[f] };
    return out;
  }
  for (let k = i - 1; k >= 0; k--) {
    const p = steps[k];
    if (p.msg !== s.msg || !wiresOf(p).length) continue;
    // an answer inside the same message (ARP reply) starts anew
    if (p.op !== s.op) return out;
    for (const f of FIELDS) if (p[f] !== s[f]) out[f] = { before: p[f] };
    // a broadcast on many cables has its own tag on each of them
    if (s.wires || p.wires) delete out.tag;
    // a serial line or a new frame type has other addresses: the type says enough
    return out;
  }
  return out;
}

/** the devices a packet touches, in the order it reaches them (for the view of the canvas) */
export function devicesOf(steps: SimStep[]): string[] {
  const out = new Set<string>();
  for (const s of steps) {
    out.add(s.device);
    for (const w of wiresOf(s)) out.add(w.to);
  }
  return [...out];
}

/** where the packet is when a step ends */
export type Mark = 'here' | 'done' | 'drop' | 'ignore';
export function marksOf(steps: SimStep[], i: number): Map<string, { mark: Mark; why?: string }> {
  const s = steps[i];
  const out = new Map<string, { mark: Mark; why?: string }>();
  if (!s) return out;
  for (const o of s.others ?? []) out.set(o.device, { mark: o.bad ? 'drop' : 'ignore', why: o.why });
  const wires = wiresOf(s);
  for (const w of wires.length ? wires.map((x) => x.from) : [s.device]) if (!out.has(w)) out.set(w, { mark: 'here' });
  if (s.status === 'drop') out.set(s.device, { mark: 'drop', why: s.text });
  else if (s.kind === 'deliver') out.set(s.device, { mark: 'done' });
  return out;
}
