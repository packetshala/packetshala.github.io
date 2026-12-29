// HSRP for IPv6 and GLBP: commands and outputs.
import type { Device, FhrpGroup, Iface, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { getState, trackIsDown } from '../compute';
import { findIface, shortIfName } from '../devices';
import { glbpWeight } from '../fhrp';
import { fmt6, isLinkLocal, parse6 } from '../ip6';
import { sameSubnet } from '../ip';
import { nbrAge, sinceLast } from '../ages';
import { key } from '../l2';

const RT = 'router,l3switch,firewall';
const EXEC = 'user,priv';
const IFM = 'if,subif,ifrange';
const str = (a: Args, k: string) => a[k] as string;
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const ifs = (c: CliCtx): Iface[] => c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);

function edit(c: CliCtx, proto: 'standby' | 'glbp', n: number, f: (g: FhrpGroup, i: Iface) => string | void) {
  for (const i of ifs(c)) {
    const old = i[proto]?.find((x) => x.group === n);
    const g: FhrpGroup = old ?? { group: n, ip: '', priority: 100, preempt: false };
    const e = f(g, i);
    if (e) return void c.out.push(e);
    if (!old) i[proto] = [...(i[proto] ?? []), g];
  }
  c.topo.rev++;
}

export function registerFhrpMore(cmd: Reg) {
  // ---- HSRP
  for (const g of ['<num:g:0-4095> ', '']) {
    const hs = (pattern: string, f: (x: FhrpGroup, a: Args, i: Iface) => string | void) => cmd(IFM, pattern, (c, a) => edit(c, 'standby', Number(a.g ?? 0), (x, i) => f(x, a, i)), { devs: RT });
    const v2 = (i: Iface) => (i.standbyVersion === 2 ? undefined : '% HSRP for IPv6 needs version 2: enter "standby version 2" first');
    hs(`standby ${g}ipv6 autoconfig`, (x, _a, i) => {
      const e = v2(i);
      if (e) return e;
      x.ip6 = 'auto';
    });
    hs(`standby ${g}ipv6 <word:ll>`, (x, a, i) => {
      const n = parse6(str(a, 'll'));
      if (n === null || !isLinkLocal(n)) return '% The virtual IPv6 address must be a link-local address (FE80::...), or use "autoconfig"';
      const e = v2(i);
      if (e) return e;
      x.ip6 = fmt6(n);
    });
    hs(`no standby ${g}ipv6 [<word:ll>]`, (x) => void delete x.ip6);
    hs(`standby ${g}name <word:n>`, (x, a) => void (x.name = str(a, 'n')));
    hs(`no standby ${g}name [<word:n>]`, (x) => void delete x.name);
  }
  // ---- GLBP
  const gl = (pattern: string, f: (x: FhrpGroup, a: Args, c: CliCtx) => string | void) => cmd(IFM, pattern, (c, a) => edit(c, 'glbp', Number(a.g), (x) => f(x, a, c)), { devs: RT });
  const G = 'glbp <num:g:0-1023>';
  cmd(IFM, `${G} ip <ip:vip>`, (c, a) => edit(c, 'glbp', Number(a.g), (x, i) => {
    if (i.ip && i.mask && !sameSubnet(str(a, 'vip'), i.ip, i.mask)) c.out.push('% Warning: address is not within a subnet on this interface');
    x.ip = str(a, 'vip');
  }), { devs: RT });
  gl(`no ${G} ip [<ip:vip>]`, (x) => void (x.ip = ''));
  gl(`${G} priority <num:p:1-255>`, (x, a) => void (x.priority = Number(a.p)));
  gl(`no ${G} priority [<num:p:1-255>]`, (x) => void (x.priority = 100));
  gl(`${G} preempt`, (x) => void (x.preempt = true));
  gl(`${G} preempt delay minimum <num:s:0-3600>`, (x) => void (x.preempt = true));
  gl(`no ${G} preempt`, (x) => void (x.preempt = false));
  gl(`${G} load-balancing [{round-robin|weighted|host-dependent}:how]`, (x, a) => void (x.balance = (str(a, 'how') as 'weighted') ?? 'round-robin'));
  gl(`no ${G} load-balancing`, (x) => void (x.balance = 'none'));
  gl(`${G} weighting <num:max:1-254> [lower] [<num:lo:1-253>] [upper] [<num:up:1-254>]`, (x, a) => {
    const [max, lo, up] = [Number(a.max), a.lo === undefined ? undefined : Number(a.lo), a.up === undefined ? undefined : Number(a.up)];
    if ((lo ?? 1) >= max) return '% The lower threshold must be below the weighting';
    if (up !== undefined && up < (lo ?? 1)) return '% The upper threshold must not be below the lower one';
    x.weight = { ...x.weight, max, lower: lo, upper: up };
  });
  gl(`no ${G} weighting`, (x) => void (x.weight = x.weight?.track ? { track: x.weight.track } : undefined));
  gl(`${G} weighting track <num:o:1-1000> [decrement] [<num:n:1-255>]`, (x, a, c) => {
    if (!c.d.ios!.tracks?.some((t) => t.id === Number(a.o))) c.out.push(`! PacketShala: create the object with "track ${a.o} interface <name> line-protocol" too`);
    x.weight = { ...x.weight, track: [...(x.weight?.track ?? []).filter((t) => t.obj !== Number(a.o)), { obj: Number(a.o), dec: Number(a.n ?? 10) }] };
  });
  gl(`no ${G} weighting track <num:o:1-1000>`, (x, a) => void (x.weight = { ...x.weight, track: (x.weight?.track ?? []).filter((t) => t.obj !== Number(a.o)) }));
  gl(`${G} authentication text <word:s>`, (x, a) => void (x.auth = `text ${str(a, 's')}`));
  gl(`${G} authentication md5 key-string <word:s>`, (x, a) => void (x.auth = `md5 key-string ${str(a, 's')}`));
  gl(`no ${G} authentication`, (x) => void delete x.auth);
  gl(`${G} timers <num:h:1-60> <num:d:2-180>`, (x, a) => (Number(a.d) <= Number(a.h) ? '% The hold time must be greater than the hello time' : void (x.timers = [Number(a.h), Number(a.d)])));
  gl(`no ${G} timers`, (x) => void delete x.timers);
  gl(`${G} name <word:n>`, (x, a) => void (x.name = str(a, 'n')));
  gl(`no ${G} name`, (x) => void delete x.name);
  cmd(IFM, `no ${G}`, (c, a) => {
    for (const i of ifs(c)) i.glbp = (i.glbp ?? []).filter((x) => x.group !== Number(a.g));
    c.topo.rev++;
  }, { devs: RT });
  cmd(EXEC, 'show glbp', (c) => c.out.push(showGlbp(c.topo, c.d)), { devs: RT });
  cmd(EXEC, 'show glbp brief', (c) => c.out.push(showGlbpBrief(c.topo, c.d)), { devs: RT });
  cmd(EXEC, 'show glbp <if:if> [brief]', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    c.out.push(i ? (a.kw?.has('brief') ? showGlbpBrief(c.topo, c.d, i.name) : showGlbp(c.topo, c.d, i.name)) : '% Invalid interface');
  }, { devs: RT });
}

const infoOf = (topo: Topology, d: Device, i: Iface, g: FhrpGroup) => (getState(topo).hsrp.get(key(d.id, i.name)) ?? []).find((h) => h.proto === 'glbp' && h.group === g.group);

export function showGlbp(topo: Topology, d: Device, only?: string): string {
  const st = getState(topo);
  const L: string[] = [];
  for (const i of d.interfaces) {
    if (only && i.name !== only) continue;
    for (const g of i.glbp ?? []) {
      const h = infoOf(topo, d, i, g);
      const w = glbpWeight(d, st, g);
      L.push(`${i.name} - Group ${g.group}`, `  State is ${h?.state ?? `Init (${g.ip ? 'interface down' : 'virtual IP address is not set'})`}`);
      if (h) L.push(`    last state change ${nbrAge(topo, d, `glbp|${i.name}|${g.group}`)}`);
      const [hello, hold] = g.timers ?? [3, 10];
      const left = (ip: string | undefined) => (hold - 1 - sinceLast(topo, d, hello, `${ip}`)).toFixed(3);
      L.push(`  Virtual IP address is ${g.ip || 'unknown'}`, `  Hello time ${hello} sec, hold time ${hold} sec`, '  Redirect time 600 sec, forwarder timeout 14400 sec');
      if (g.auth) L.push(`  Authentication ${g.auth.startsWith('md5') ? 'MD5, key-string' : g.auth.replace(/^text /, 'text, string "') + '"'}`);
      L.push(`  Preemption ${g.preempt ? 'enabled, min delay 0 sec' : 'disabled'}`);
      if (h) L.push(`  Active is ${h.state === 'Active' ? 'local' : `${h.activeIp}, priority ${h.activePrio} (expires in ${left(h.activeIp)} sec)`}`, `  Standby is ${h.state === 'Standby' ? 'local' : h.standbyIp ? `${h.standbyIp}, priority ${h.standbyPrio} (expires in ${left(h.standbyIp)} sec)` : 'unknown'}`);
      L.push(`  Priority ${h?.priority ?? g.priority} (${g.priority === 100 ? 'default' : 'configured'})`, `  Weighting ${w.now} (${g.weight?.max === undefined ? 'default 100' : `configured ${w.max}`}), thresholds: lower ${w.lower}, upper ${w.upper}`);
      for (const t of g.weight?.track ?? []) L.push(`    Track object ${t.obj} state ${trackIsDown(d, st, { obj: t.obj }) ? 'Down' : 'Up'} decrement ${t.dec}`);
      L.push(`  Load balancing: ${g.balance ?? 'round-robin'}`);
      if (!h) continue;
      L.push('  Group members:', ...(h.members ?? []).map((m) => `    ${m.mac} (${m.ip})${m.dev === d.id ? ' local' : ''}`));
      const f = h.fwd ?? [];
      L.push(`  There ${f.length === 1 ? 'is 1 forwarder' : `are ${f.length} forwarders`} (${f.filter((x) => x.dev === d.id).length} active)`);
      for (const x of f) {
        const mine = x.home === i.mac;
        L.push(`  Forwarder ${x.n}`, `    State is ${x.dev === d.id ? 'Active' : 'Listen'}`, `    MAC address is ${x.mac} (${mine ? 'default' : 'learnt'})`, `    Owner ID is ${x.home}`, `    Redirection ${x.offer ? 'enabled' : 'disabled (the owner is gone for more than 600 seconds)'}`, '    Preemption enabled, min delay 30 sec', `    Active is ${x.dev === d.id ? 'local' : `${x.ip ?? 'unknown'}`}, weighting ${x.weight}`);
      }
    }
  }
  return L.join('\n');
}
export function showGlbpBrief(topo: Topology, d: Device, only?: string): string {
  const L = [`${pad('Interface', 12)}${pad('Grp', 5)}${pad('Fwd', 4)}${pad('Pri', 4)}${pad('State', 9)}${pad('Address', 16)}${pad('Active router', 16)}Standby router`];
  for (const i of d.interfaces) {
    if (only && i.name !== only) continue;
    for (const g of i.glbp ?? []) {
      const h = infoOf(topo, d, i, g);
      const row = (fwd: string | number, pri: string | number, state: string, addr: string, act: string, sb: string) => L.push(`${pad(shortIfName(i.name), 12)}${pad(g.group, 5)}${pad(fwd, 4)}${pad(pri, 4)}${pad(state, 9)}${pad(addr, 16)}${pad(act, 16)}${sb}`);
      row('-', h?.priority ?? g.priority, h?.state ?? 'Init', g.ip || 'unknown', !h ? 'unknown' : h.state === 'Active' ? 'local' : (h.activeIp ?? 'unknown'), !h ? 'unknown' : h.state === 'Standby' ? 'local' : (h.standbyIp ?? 'unknown'));
      for (const f of h?.fwd ?? []) row(f.n, '-', f.dev === d.id ? 'Active' : 'Listen', f.mac, f.dev === d.id ? 'local' : (f.ip ?? 'unknown'), '-');
    }
  }
  return L.join('\n');
}

export function glbpLines(i: Iface): string[] {
  const L: string[] = [];
  for (const g of i.glbp ?? []) {
    const p = ` glbp ${g.group}`;
    if (g.ip) L.push(`${p} ip ${g.ip}`);
    if (g.timers) L.push(`${p} timers ${g.timers.join(' ')}`);
    if (g.priority !== 100) L.push(`${p} priority ${g.priority}`);
    if (g.preempt) L.push(`${p} preempt`);
    if (g.auth) L.push(`${p} authentication ${g.auth}`);
    const w = g.weight;
    if (w?.max !== undefined) L.push(`${p} weighting ${w.max}${w.lower ? ` lower ${w.lower}` : ''}${w.upper ? ` upper ${w.upper}` : ''}`);
    if (g.balance === 'none') L.push(` no glbp ${g.group} load-balancing`);
    else if (g.balance && g.balance !== 'round-robin') L.push(`${p} load-balancing ${g.balance}`);
    for (const t of w?.track ?? []) L.push(`${p} weighting track ${t.obj} decrement ${t.dec}`);
    if (g.name) L.push(`${p} name ${g.name}`);
  }
  return L;
}
