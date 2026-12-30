// Labs made by the user: a start network, a finished network and the checks between them.
// The checks are suggested by comparing the two networks, like an activity wizard.
import { instanceOf } from './stp';
import type { Device, Topology } from './types';
import type { Check, CheckResult } from './checks';
import { runChecks } from './checks';
import { getState } from './compute';
import { getState6 } from './compute6';
import { DEVICE_TEMPLATES, isHostType, isSwitchType } from './devices';
import { maskToPrefix } from './ip';
import { fmt6 } from './ip6';
import { key } from './l2';
import { phoneRegs, bootPhones } from './telephony';
import { runningConfig } from './cli/runconfig';
import { isModified } from './cli/ios';
import { cloneTopology } from './scenario';
import { LOCKS, parseResult, type LabResult, type Lock, type OwnCheck, type Rules } from './teacher';
import { CABLE_CHOICES } from './cables';
import { ownPart } from './multi';

export type LabLevel = 'Beginner' | 'Intermediate' | 'Advanced';
export interface OwnLab extends Rules {
  packetshalaLab: 1;
  title: string;
  level: LabLevel;
  objective: string;
  steps: string[];
  hints: string[];
  checks: OwnCheck[];
  start: Topology;
  finish?: Topology;
  solution?: string;
  uid?: string; // stays the same in every copy of the file: results belong to it
  pass?: string; // password of the teacher (salt:hash)
  results?: LabResult[]; // of the students, only on the teacher's computer
}

/** a network without the things that belong to a running session */
export function plainTopo(t: Topology): Topology {
  const c = cloneTopology(ownPart(t));
  delete c.mission;
  delete c.diary; // it would tell the solution
  return c;
}

export const newUid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export function newOwnLab(start: Topology, title = 'My lab'): OwnLab {
  return { packetshalaLab: 1, title, level: 'Beginner', objective: '', steps: [], hints: [], checks: [], start: plainTopo(start), uid: newUid() };
}

const CHECK_KINDS: Record<Check['kind'], string[]> = {
  ping: ['from', 'to'],
  config: ['device', 'regex'],
  iface: ['device', 'iface'],
  hostname: ['device', 'name'],
  vlan: ['device', 'vlan'],
  access: ['device', 'iface', 'vlan'],
  trunk: ['device', 'iface'],
  route: ['device', 'prefix'],
  ospfNbr: ['device', 'count'],
  eigrpNbr: ['device', 'count'],
  ospf6Nbr: ['device', 'count'],
  bgpNbr: ['device', 'count'],
  vpn: ['from', 'to', 'proto'],
  dhcp: ['device'],
  hostip: ['device'],
  dns: ['from', 'name'],
  http: ['from', 'url'],
  ssh: ['from', 'to', 'user', 'password'],
  fhrp: ['device', 'iface', 'group', 'role'],
  record: ['from', 'name', 'type'],
  file: ['device', 'where', 'regex'],
  ip6: ['device', 'prefix'],
  route6: ['device', 'prefix'],
  lease: ['device', 'iface'],
  power: ['device'],
  phone: ['device'],
  call: ['from', 'number'],
  mail: ['from', 'to'],
  cables: [],
  saved: ['device'],
  stpRoot: ['device', 'vlan'],
  channel: ['device', 'po'],
  mac: ['device', 'min'],
  arp: ['device', 'ip'],
  cmd: ['device', 'run', 'regex'],
  enable: ['device', 'password'],
  managed: ['device', 'known'],
  rule: ['device', 'prop', 'val', 'when'],
};

const isTopo = (t: unknown): t is Topology => !!t && typeof t === 'object' && !!(t as Topology).devices && typeof (t as Topology).devices === 'object' && Array.isArray((t as Topology).links);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 2000)) : []).slice(0, 100);

/** Read a lab file. Returns null when it is not one. */
export function parseOwnLab(j: unknown): OwnLab | null {
  const x = j as OwnLab;
  if (!x || typeof x !== 'object' || !x.packetshalaLab || !isTopo(x.start)) return null;
  const checks = (Array.isArray(x.checks) ? x.checks : []).filter((c) => {
    const need = c && typeof c === 'object' ? CHECK_KINDS[c.kind] : undefined;
    return !!need && need.every((k) => ['string', 'number'].includes(typeof (c as unknown as Record<string, unknown>)[k])) && String((c as { regex?: string }).regex ?? '').length < 400;
  });
  return {
    packetshalaLab: 1,
    title: text(x.title, 200) || 'Lab',
    level: (['Beginner', 'Intermediate', 'Advanced'] as const).find((l) => l === x.level) ?? 'Beginner',
    objective: text(x.objective, 4000),
    steps: texts(x.steps),
    hints: texts(x.hints),
    checks: checks.slice(0, 300).map((c) => {
      const { pts, ...rest } = c;
      return (typeof pts === 'number' && pts >= 0 && pts <= 100 && pts !== 1 ? { ...rest, pts: Math.round(pts) } : rest) as OwnCheck;
    }),
    start: x.start,
    finish: isTopo(x.finish) ? x.finish : undefined,
    solution: text(x.solution, 60000) || undefined,
    uid: text(x.uid, 60) || undefined,
    ...(typeof x.minutes === 'number' && x.minutes >= 1 && x.minutes <= 600 ? { minutes: Math.round(x.minutes) } : {}),
    ...(x.test === true ? { test: true } : {}),
    ...(x.feedback === 'score' || x.feedback === 'none' ? { feedback: x.feedback } : {}),
    ...(x.ask === true ? { ask: true } : {}),
    ...(Array.isArray(x.locks) && x.locks.length ? { locks: x.locks.filter((k): k is Lock => typeof k === 'string' && Object.hasOwn(LOCKS, k)) } : {}),
    ...(texts(x.closed).length ? { closed: texts(x.closed) } : {}),
    ...(texts(x.vary).length ? { vary: texts(x.vary).filter((n) => /^\d{1,3}(\.\d{1,3}){2}$/.test(n)) } : {}),
    ...(typeof x.pass === 'string' && /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(x.pass) ? { pass: x.pass } : {}),
    ...(Array.isArray(x.results) ? { results: x.results.map(parseResult).filter((r): r is LabResult => !!r) } : {}),
  };
}

/** What the student gets: no finished network and no solution text. */
export const forStudents = (l: OwnLab): OwnLab => ({ ...l, finish: undefined, solution: undefined, results: undefined });

const isConfigured = (d: Device) => !!d.ios;
const rx = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

export interface Suggestion {
  check: Check;
  label: string;
  /** the start network does not pass it yet: the student has to do something */
  todo: boolean;
  group: 'result' | 'config';
}

function candidates(t: Topology, start: Topology): Check[] {
  const st = getState(t);
  const st6 = getState6(t);
  const out: Check[] = [];
  const devs = Object.values(t.devices).filter((d) => start.devices[d.id]);
  const old = (d: Device) => start.devices[d.id];
  for (const d of devs.filter(isConfigured)) {
    const o = old(d);
    const ios = d.ios!;
    if (d.name !== o.name) out.push({ kind: 'hostname', device: d.id, name: d.name });
    for (const i of d.interfaces) {
      const k = key(d.id, i.name);
      const oi = o.interfaces.find((x) => x.name === i.name);
      if (i.lease) out.push({ kind: 'lease', device: d.id, iface: i.name });
      else if (i.ip && (i.ip !== oi?.ip || i.mask !== oi?.mask || i.shutdown !== oi?.shutdown)) out.push({ kind: 'iface', device: d.id, iface: i.name, ip: i.ip, mask: i.mask, ...(st.up.get(k)?.proto ? { up: true } : {}) });
      const op = st.oper.get(k);
      if (op && !/^Port-channel/.test(i.name)) {
        if (i.swMode === 'access' && op.mode === 'access' && op.access !== 1) out.push({ kind: 'access', device: d.id, iface: i.name, vlan: op.access });
        if (op.mode === 'trunk' && !i.channelGroup) out.push({ kind: 'trunk', device: d.id, iface: i.name, ...(op.native !== 1 ? { native: op.native } : {}) });
      }
      const po = /^Port-channel(\d+)$/.exec(i.name);
      if (po) out.push({ kind: 'channel', device: d.id, po: Number(po[1]) });
      for (const g of st.hsrp.get(k) || []) if (g.state === 'Active' || g.state === 'Standby') out.push({ kind: 'fhrp', device: d.id, iface: i.name, group: g.group, role: g.state === 'Active' ? 'active' : 'standby', proto: g.proto });
      for (const a of st6.addrs.get(k) || []) if (a.type === 'global' && !(oi?.ipv6 || []).length && (i.ipv6 || []).length) out.push({ kind: 'config', device: d.id, regex: `^ ipv6 address ${rx(i.ipv6![0])}`, label: `${d.name} ${i.name} has the IPv6 address ${i.ipv6![0]}` });
    }
    for (const [v, x] of Object.entries(ios.vlans)) if (Number(v) !== 1 && Number(v) < 1002) out.push({ kind: 'vlan', device: d.id, vlan: Number(v), ...(/^VLAN\d+$/i.test(x.name) ? {} : { name: x.name }) });
    for (const v of Object.keys(ios.stpPriority)) if (st.stp.get(Number(v))?.bridges.get(d.id)?.rootDev === d.id) out.push({ kind: 'stpRoot', device: d.id, vlan: Number(v) });
    for (const p of Object.keys(ios.stpMode === 'mst' ? (ios.mstPriority ?? {}) : {})) for (const v of [...(st.vlansActive.get(d.id) ?? [])].filter((x) => instanceOf(ios.mst, x) === Number(p)).slice(0, 4)) if (st.stp.get(v)?.bridges.get(d.id)?.rootDev === d.id) out.push({ kind: 'stpRoot', device: d.id, vlan: v });
    const n = st.ospf.get(d.id)?.nbrs.length;
    if (n) out.push({ kind: 'ospfNbr', device: d.id, count: n });
    const e = st.eigrp?.get(d.id)?.nbrs.length;
    if (e) out.push({ kind: 'eigrpNbr', device: d.id, count: e });
    const b = st.bgp?.get(d.id)?.nbrs.filter((x) => x.state === 'Established').length;
    if (b) out.push({ kind: 'bgpNbr', device: d.id, count: b });
    const n6 = st6.ospf.get(d.id)?.nbrs.filter((x) => x.state.startsWith('FULL')).length;
    if (n6) out.push({ kind: 'ospf6Nbr', device: d.id, count: n6 });
    for (const r of (st.routes.get(d.id) || []).filter((r) => /^[SR]/.test(r.code)).slice(0, 12)) out.push({ kind: 'route', device: d.id, prefix: `${r.prefix}/${maskToPrefix(r.mask)}`, code: r.code[0] });
    if (isSaved(d) && !isSaved(o)) out.push({ kind: 'saved', device: d.id });
  }
  // end devices
  const hosts = devs.filter((d) => isHostType(d.type) && d.type !== 'ipphone');
  const ipOf = (d: Device) => d.interfaces.find((i) => i.ip && !i.ip.startsWith('169.254.'))?.ip;
  for (const d of hosts) {
    const ip = ipOf(d);
    const o = old(d);
    if (!ip) continue;
    if (d.host?.dhcp) out.push({ kind: 'dhcp', device: d.id });
    else if (ip !== ipOf(o) || d.host?.gateway !== o.host?.gateway) out.push({ kind: 'hostip', device: d.id, ip, ...(d.host?.gateway ? { gw: d.host.gateway } : {}) });
  }
  const live = hosts.filter(ipOf);
  const from = live.filter((d) => ['pc', 'laptop', 'smartphone', 'tablet'].includes(d.type));
  const pairs: [Device, Device][] = [];
  for (const a of from) for (const b of live) if (a !== b && !pairs.some(([x, y]) => x === b && y === a)) pairs.push([a, b]);
  const oldSt = runPings(start, pairs);
  const newSt = runPings(t, pairs);
  const good = pairs.filter((_, i) => newSt[i]);
  const bad = pairs.filter((_, i) => !newSt[i] && (oldSt[i] || good.length));
  // every device at least once, not every pair of a big network
  const seen = new Map<string, number>();
  for (const [a, b] of good) {
    if (good.length > 12 && (seen.get(b.id) ?? 0) >= 1 && (seen.get(a.id) ?? 0) >= 3) continue;
    seen.set(a.id, (seen.get(a.id) ?? 0) + 1);
    seen.set(b.id, (seen.get(b.id) ?? 0) + 1);
    out.push({ kind: 'ping', from: a.id, to: b.id });
  }
  for (const [a, b] of bad.slice(0, 8)) out.push({ kind: 'ping', from: a.id, to: b.id, expect: false });
  for (const a of from.slice(0, 2))
    for (const b of live) {
      if (a === b) continue;
      const six = b.interfaces.flatMap((i) => (st6.addrs.get(key(b.id, i.name)) || []).filter((x) => x.type === 'global')).map((x) => fmt6(x.addr))[0];
      if (six) out.push({ kind: 'ping', from: a.id, to: six, label: `IPv6 ping succeeds: ${a.name} -> ${b.name} (${six})` });
    }
  // services
  const pc = from[0] ?? live[0];
  for (const s of live.filter((d) => d.services)) {
    const sv = s.services!;
    if (sv.dns.enabled && pc) for (const r of sv.dns.records.filter((r) => r.type === 'A').slice(0, 5)) out.push({ kind: 'dns', from: pc.id, name: r.name, ip: r.value });
    if (sv.http.enabled && pc && s !== pc) {
      const rec = Object.values(t.devices).flatMap((d) => (d.services?.dns.enabled ? d.services.dns.records : [])).find((r) => r.type === 'A' && r.value === ipOf(s));
      out.push({ kind: 'http', from: pc.id, url: `http://${rec?.name ?? ipOf(s)}` });
    }
  }
  // remote login: one PC, every device that has a user
  if (pc)
    for (const d of devs.filter((x) => x.ios?.users.some((u) => u.password) && x.ios.lineVty.login !== 'none')) {
      const u = d.ios!.users.find((x) => x.password)!;
      const ip = d.interfaces.find((i) => i.ip && st.up.get(key(d.id, i.name))?.proto)?.ip;
      if (ip) out.push({ kind: 'ssh', from: pc.id, to: ip, user: u.name, password: u.password! });
    }
  // telephones and e-mail
  const phones = [...phoneRegs(t)].filter(([id, r]) => r.registered && r.number && start.devices[id]);
  for (const [id, r] of phones) out.push({ kind: 'phone', device: id, number: r.number });
  for (const [, r] of phones.slice(1, 5)) out.push({ kind: 'call', from: phones[0][0], number: r.number! });
  const mails = devs.filter((d) => d.mail?.email);
  for (let i = 0; i < Math.min(mails.length, 4); i++) if (mails.length > 1) out.push({ kind: 'mail', from: mails[i].id, to: mails[(i + 1) % mails.length].id });
  return out;
}

function runPings(topo: Topology, pairs: [Device, Device][]): boolean[] {
  return runChecks(
    topo,
    pairs.map(([a, b]) => ({ kind: 'ping', from: a.id, to: b.id })),
  ).map((r) => r.pass);
}

const SKIP = /^(!|Building|Current|version |end$|hostname |service timestamps|no aaa|boot-|crypto pki|certificate)/;

/** the lines of b that a does not have, with their section line in front */
export function configDiff(a: string, b: string): string[] {
  const blocks = (s: string) => {
    const m = new Map<string, string[]>();
    let head = '';
    for (const l of s.split('\n').map((x) => x.trimEnd())) {
      if (!l || SKIP.test(l)) continue;
      if (/^\s/.test(l)) m.get(head)?.push(l);
      else if (!m.has((head = l))) m.set(l, []);
    }
    return m;
  };
  const x = blocks(a);
  const y = blocks(b);
  const out: string[] = [];
  for (const [h, ls] of x) {
    if (!y.has(h)) out.push(/^no /.test(h) ? h.slice(3) : `no ${h}`);
    else if (!ls.length) continue;
  }
  for (const [h, ls] of y) {
    const was = x.get(h);
    const add = ls.filter((l) => !was?.includes(l));
    const gone = (was ?? []).filter((l) => !ls.includes(l) && !ls.some((n) => n.trim().split(' ')[0] === l.trim().split(' ')[0]));
    if (!was) out.push(h, ...ls);
    else if (add.length || gone.length) out.push(h, ...gone.map((l) => (l.trim().startsWith('no ') ? ` ${l.trim().slice(3)}` : ` no ${l.trim()}`)), ...add);
  }
  return out;
}

// VLANs are not part of the running-config of a switch (they live in vlan.dat)
const configOf = (d: Device) => {
  if (!d.ios) return '';
  const vlans = isSwitchType(d.type) ? Object.entries(d.ios.vlans).filter(([v]) => Number(v) > 1 && (Number(v) < 1002 || Number(v) > 1005)) : [];
  return [...vlans.flatMap(([v, x]) => [`vlan ${v}`, ` name ${x.name}`]), runningConfig(d)].join('\n');
};
const isSaved = (d: Device) => !!d.startup && !isModified(d);

export function suggestChecks(start: Topology, finish: Topology): Suggestion[] {
  const f = cloneTopology(finish);
  bootPhones(f);
  const cs = candidates(f, start);
  const lines: Check[] = [];
  for (const d of Object.values(f.devices)) {
    const o = start.devices[d.id];
    if (!d.ios || !o?.ios) continue;
    const have = new Set(configOf(o).split('\n').map((l) => l.trim()));
    for (const l of configOf(d).split('\n').map((x) => x.trim())) {
      if (!l || have.has(l) || SKIP.test(l) || /^(interface|router|line|ip dhcp pool|vlan) /.test(l) || lines.length >= 80) continue;
      // passwords are shown encrypted with a different salt
      const plain = l.replace(/((?:secret|password|key)(?: \d)?) \S+$/, '$1');
      lines.push({ kind: 'config', device: d.id, regex: plain === l ? `^\\s*${rx(l)}\\s*$` : `^\\s*${rx(plain)} `, label: `${d.name}: ${plain}` });
    }
  }
  const all = [...cs.map((check) => ({ check, group: 'result' as const })), ...lines.map((check) => ({ check, group: 'config' as const }))];
  const inFinish = runChecks(f, all.map((x) => x.check));
  const inStart = runChecks(start, all.map((x) => x.check));
  return all.map((x, i) => ({ ...x, label: inFinish[i].label, todo: !inStart[i].pass })).filter((_, i) => inFinish[i].pass);
}

/** The solution as text: what is different between the two networks. */
export function solutionText(start: Topology, finish: Topology): string {
  const out: string[] = [];
  const nm = (t: Topology, id: string) => t.devices[id]?.name ?? id;
  const link = (t: Topology, l: Topology['links'][number]) => `${nm(t, l.a.device)} ${l.a.iface} - ${nm(t, l.b.device)} ${l.b.iface}`;
  const id = (l: Topology['links'][number]) => [`${l.a.device}|${l.a.iface}`, `${l.b.device}|${l.b.iface}`].sort().join(' ') + l.cable;
  const was = new Set(start.links.map(id));
  const now = new Set(finish.links.map(id));
  const cables = [...finish.links.filter((l) => !was.has(id(l))).map((l) => `- connect ${link(finish, l)} (${CABLE_CHOICES.find((c) => c.id === l.cable)?.label.toLowerCase() ?? l.cable})`), ...start.links.filter((l) => !now.has(id(l))).map((l) => `- remove the cable ${link(start, l)}`)];
  if (cables.length) out.push(`**Cables**\n${cables.join('\n')}`);
  for (const d of Object.values(finish.devices)) {
    const o = start.devices[d.id];
    if (!o) {
      out.push(`**${d.name}**\n- new device: ${DEVICE_TEMPLATES.find((x) => x.type === d.type)?.label ?? d.type}`);
      continue;
    }
    const what: string[] = [];
    if (d.ios) {
      const diff = configDiff(configOf(o), configOf(d));
      if (d.name !== o.name) diff.unshift(`hostname ${d.name}`);
      if (isSaved(d) && !(isSaved(o) && !diff.length)) diff.push('end', 'copy running-config startup-config');
      if (diff.length) what.push('```\n' + diff.join('\n') + '\n```');
    } else if (d.host) {
      const i = d.interfaces.find((x) => x.ip);
      const oi = o.interfaces.find((x) => x.name === i?.name);
      if (d.host.dhcp && !o.host?.dhcp) what.push('- IP settings: DHCP');
      else if (!d.host.dhcp && i && (i.ip !== oi?.ip || i.mask !== oi?.mask || d.host.gateway !== o.host?.gateway || d.host.dns !== o.host?.dns)) what.push(`- IP ${i.ip} ${i.mask}${d.host.gateway ? `, gateway ${d.host.gateway}` : ''}${d.host.dns ? `, DNS ${d.host.dns}` : ''}`);
      if (d.host.ipv6 !== o.host?.ipv6 && d.host.ipv6) what.push(`- IPv6 ${d.host.ipv6}${d.host.ipv6Gateway ? `, gateway ${d.host.ipv6Gateway}` : ''}`);
      if (JSON.stringify(d.mail && { ...d.mail, inbox: 0, sent: 0 }) !== JSON.stringify(o.mail && { ...o.mail, inbox: 0, sent: 0 }) && d.mail) what.push(`- Email account: ${d.mail.email}, incoming ${d.mail.incoming}, outgoing ${d.mail.outgoing}, user ${d.mail.user}`);
      for (const k of Object.keys(d.services ?? {}) as (keyof NonNullable<Device['services']>)[]) if (JSON.stringify(d.services![k]) !== JSON.stringify(o.services?.[k])) what.push(`- Services: ${k.toUpperCase()}`);
    }
    if (what.length) out.push(`**${d.name}**\n${what.join('\n')}`);
  }
  return out.join('\n\n');
}

export interface LabTest {
  start: CheckResult[];
  finish: CheckResult[] | null;
  problems: string[];
}

/** Does the lab work: the start must not pass, the finished network must pass everything. */
export function testOwnLab(l: OwnLab): LabTest {
  const closed = (l.closed ?? []).filter((d) => !l.start.devices[d]);
  const start = runChecks(l.start, l.checks);
  const finish = l.finish ? runChecks(l.finish, l.checks) : null;
  const problems: string[] = closed.length ? ['A closed device is not in the start network any more: look at the rules.'] : [];
  if (!Object.keys(l.start.devices).length) problems.push('The start network is empty.');
  if (!l.title.trim()) problems.push('The lab has no title.');
  if (!l.steps.length && !l.objective.trim()) problems.push('Write what the student has to do (objective or steps).');
  if (!l.checks.length) problems.push('There are no checks yet, so nothing can be graded.');
  else if (start.every((r) => r.pass)) problems.push('The start network already passes all checks: the student would have nothing to do.');
  if (!finish) problems.push('There is no finished network, so nobody has tested that the lab can be solved.');
  else {
    const bad = finish.filter((r) => !r.pass);
    if (bad.length) problems.push(`The finished network does not pass ${bad.length} check${bad.length > 1 ? 's' : ''}: ${bad.slice(0, 3).map((r) => r.label).join('; ')}${bad.length > 3 ? ' …' : ''}`);
    const extra = Object.values(l.finish!.devices).filter((d) => !l.start.devices[d.id]);
    if (extra.length) problems.push(`Only in the finished network: ${extra.map((d) => d.name).join(', ')}. Checks cannot use a device that the student adds, so put it into the start network.`);
  }
  return { start, finish, problems };
}
