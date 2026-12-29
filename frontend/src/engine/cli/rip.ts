// RIP CLI: router rip, version, network, passive-interface, auto-summary,
// default-information originate, show ip rip database, show ip protocols (RIP part).
import type { RipProcess } from '../types';
import type { Args } from './parser';
import type { CliCtx, Handler } from './ios';
import { findIface } from '../devices';
import { getState } from '../compute';
import { maskToPrefix } from '../ip';
import { classfulMask, classfulNet, type RipDev } from '../rip';
import { hms, sinceLast } from '../ages';

type Reg = (modes: string, pattern: string, handler: Handler, opts?: { devs?: string; approx?: boolean }) => void;
const RT = 'router,l3switch,firewall';
const EXEC = 'user,priv';
const str = (a: Args, k: string) => a[k] as string;
const bump = (c: CliCtx) => c.topo.rev++;
const pad = (s: string | number, n: number) => (String(s).length >= n ? String(s) + ' ' : String(s) + ' '.repeat(n - String(s).length));

function proc(c: CliCtx): RipProcess {
  const o = c.d.ios!;
  o.rip = o.rip || { networks: [], passive: [] };
  return o.rip;
}
function rd(c: { d: CliCtx['d']; topo: CliCtx['topo'] }): RipDev | undefined {
  return getState(c.topo).rip?.get(c.d.id);
}

const every = (d: CliCtx['d']) => d.ios?.rip?.timers?.[0] ?? 30;

export function registerRip(cmd: Reg) {
  cmd('config', 'router rip', (c) => {
    proc(c);
    c.s.setMode('rip');
    bump(c);
  }, { devs: RT });
  cmd('config', 'no router rip', (c) => {
    delete c.d.ios!.rip;
    bump(c);
  }, { devs: RT });

  cmd('rip', 'version {1|2}:v', (c, a) => {
    proc(c).version = Number(str(a, 'v')) as 1 | 2;
    bump(c);
  });
  cmd('rip', 'no version', (c) => {
    proc(c).version = undefined;
    bump(c);
  });
  cmd('rip', 'network <ip:ip>', (c, a) => {
    const net = classfulNet(str(a, 'ip')); // IOS stores the classful network
    const p = proc(c);
    if (!p.networks.includes(net)) p.networks.push(net);
    bump(c);
  });
  cmd('rip', 'no network <ip:ip>', (c, a) => {
    const p = proc(c);
    p.networks = p.networks.filter((n) => n !== classfulNet(str(a, 'ip')));
    bump(c);
  });
  cmd('rip', 'passive-interface default', (c) => {
    Object.assign(proc(c), { passiveDefault: true, passive: [] });
    bump(c);
  });
  cmd('rip', 'no passive-interface default', (c) => {
    Object.assign(proc(c), { passiveDefault: false, passive: [] });
    bump(c);
  });
  const passive = (c: CliCtx, ifn: string, on: boolean) => {
    const i = findIface(c.d, ifn);
    if (!i) return void c.out.push('% Invalid interface');
    const p = proc(c);
    p.passive = p.passive.filter((x) => x !== i.name);
    if ((on && !p.passiveDefault) || (!on && p.passiveDefault)) p.passive.push(i.name);
    bump(c);
  };
  cmd('rip', 'passive-interface <if:if>', (c, a) => passive(c, str(a, 'if'), true));
  cmd('rip', 'no passive-interface <if:if>', (c, a) => passive(c, str(a, 'if'), false));
  cmd('rip', 'auto-summary', (c) => {
    proc(c).autoSummary = undefined;
    bump(c);
  });
  cmd('rip', 'no auto-summary', (c) => {
    proc(c).autoSummary = false;
    bump(c);
  });
  cmd('rip', 'default-information originate', (c) => {
    proc(c).defaultOriginate = true;
    bump(c);
  });
  cmd('rip', 'no default-information originate', (c) => {
    proc(c).defaultOriginate = false;
    bump(c);
  });
  cmd('rip', 'timers basic <num:u:1-4294967295> <num:i:1-4294967295> <num:h:0-4294967295> <num:f:1-4294967295>', (c, a) => {
    proc(c).timers = [a.u, a.i, a.h, a.f].map(Number) as [number, number, number, number];
  });
  cmd('rip', 'no timers basic', (c) => void delete proc(c).timers);
  cmd('rip', 'maximum-paths <num:n:1-32>', (c, a) => {
    proc(c).maxPaths = Number(a.n);
    bump(c);
  });
  cmd('rip', 'no maximum-paths', (c) => {
    delete proc(c).maxPaths;
    bump(c);
  });
  cmd('rip', 'no version {1|2}', (c) => {
    proc(c).version = undefined;
    bump(c);
  });
  cmd('rip', 'no default-information', (c) => {
    proc(c).defaultOriginate = false;
    bump(c);
  });

  // ---- show
  cmd(EXEC, 'show ip rip database', (c) => {
    const r = rd(c);
    if (!r) return void c.out.push('% RIP is not configured on this device');
    const L: string[] = [];
    let lastMajor = '';
    for (const e of r.db) {
      const major = e.isDefault ? '' : classfulNet(e.prefix);
      if (r.autoSummary && major && major !== lastMajor) {
        if (!(e.prefix === major && e.mask === classfulMask(e.prefix))) L.push(`${major}/${maskToPrefix(classfulMask(major))}    auto-summary`);
        lastMajor = major;
      }
      L.push(`${e.prefix}/${maskToPrefix(e.mask)}${e.connected ? `    directly connected, ${e.connected}` : ''}`);
      if (e.redist) L.push(`    [${e.metric}] via 0.0.0.0, from ${e.redist} (redistributed)`);
      for (const v of e.via) L.push(`    [${e.metric}] via ${v.ip}, ${hms(sinceLast(c.topo, c.d, every(c.d), v.ip))}, ${v.iface}`);
    }
    for (const p of r.problems) L.push(`! ${p}`);
    c.out.push(L.join('\n'));
  }, { devs: RT });
}

export function ripProtocolsText(c: { d: CliCtx['d']; topo: CliCtx['topo'] }): string {
  const p = c.d.ios?.rip;
  const r = rd(c);
  if (!p || !r) return '';
  const sendV = p.version ?? 1;
  const recvV = p.version ? String(p.version) : '1 2';
  const t = p.timers ?? [30, 180, 180, 240];
  const L = [
    'Routing Protocol is "rip"',
    '  Outgoing update filter list for all interfaces is not set',
    '  Incoming update filter list for all interfaces is not set',
    `  Sending updates every ${t[0]} seconds, next due in ${t[0] - sinceLast(c.topo, c.d, t[0], c.d.id)} seconds`,
    `  Invalid after ${t[1]} seconds, hold down ${t[2]}, flushed after ${t[3]}`,
    `  Redistributing: ${['rip', ...(p.redist || []).map((x) => `${x.from}${x.id ? ' ' + x.id : ''}`)].join(', ')}`,
    `  Default version control: send version ${sendV}, receive ${p.version ? `version ${p.version}` : 'any version'}`,
    '    Interface             Send  Recv  Triggered RIP  Key-chain',
  ];
  for (const i of r.ifaces.filter((x) => !x.passive)) L.push(`    ${pad(i.iface, 22)}${pad(i.sends?.join(' ') ?? sendV, 6)}${i.recv.join(' ') || recvV}`);
  L.push(`  Automatic network summarization is ${r.autoSummary ? 'in effect' : 'not in effect'}`, `  Maximum path: ${p.maxPaths ?? 4}`, '  Routing for Networks:');
  for (const n of p.networks) L.push(`    ${n}`);
  const pas = r.ifaces.filter((x) => x.passive);
  if (pas.length) L.push('  Passive Interface(s):', ...pas.map((x) => `    ${x.iface}`));
  L.push('  Routing Information Sources:', '    Gateway         Distance      Last Update');
  for (const s of r.sources) L.push(`    ${pad(s.ip, 16)}${pad(p.distance ?? 120, 14)}${hms(sinceLast(c.topo, c.d, t[0], s.ip))}`);
  L.push(`  Distance: ${p.distance ? `${p.distance} ` : ''}(default is 120)`, ...r.problems.filter((x) => x.includes('redistribute')).map((x) => `! ${x}`));
  return L.join('\n');
}

