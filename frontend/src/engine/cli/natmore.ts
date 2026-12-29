// NAT commands: "ip nat outside source", and NAT between IPv6 and IPv4 ("ipv6 nat").
import type { Device, IosConfig, NatPtConfig } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { findIface } from '../devices';
import { natptOf } from '../natpt';
import { fmt6, parse6, parseCidr6, prefix6 } from '../ip6';
import { ipToInt } from '../ip';

const RT = 'router,l3switch,firewall';
const EXEC = 'user,priv';
const IFM = 'if,subif,ifrange';
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, w: string) => !!a.kw?.has(w);
const pad = (s: string | number, n: number) => String(s).padEnd(n);

export function registerNatMore(cmd: Reg) {
  const conf = (pattern: string, f: (o: IosConfig, a: Args, c: CliCtx) => string | void) =>
    cmd('config', pattern, (c, a) => {
      const e = f(c.d.ios!, a, c);
      if (e) c.out.push(e);
      c.topo.rev++;
    }, { devs: RT });
  // ---- outside source
  const o = 'ip nat outside source';
  conf(`${o} static <ip:og> <ip:ol> [add-route]`, (x, a) => {
    x.nat.outStatics = [...(x.nat.outStatics ?? []).filter((s) => s.proto || s.global !== str(a, 'og')), { global: str(a, 'og'), local: str(a, 'ol'), ...(has(a, 'add-route') ? { route: true } : {}) }];
  });
  conf(`no ${o} static <ip:og> <ip:ol> [add-route]`, (x, a) => void (x.nat.outStatics = (x.nat.outStatics ?? []).filter((s) => s.proto || s.global !== str(a, 'og') || s.local !== str(a, 'ol'))));
  const same = (s: { proto?: string; global: string; gport?: number }, a: Args) => s.proto === str(a, 'proto') && s.global === str(a, 'og') && s.gport === Number(a.gp);
  conf(`${o} static {tcp|udp}:proto <ip:og> <num:gp:1-65535> <ip:ol> <num:lp:1-65535>`, (x, a) => {
    x.nat.outStatics = [...(x.nat.outStatics ?? []).filter((s) => !same(s, a)), { global: str(a, 'og'), local: str(a, 'ol'), proto: str(a, 'proto') as 'tcp', gport: Number(a.gp), lport: Number(a.lp) }];
  });
  conf(`no ${o} static {tcp|udp}:proto <ip:og> <num:gp:1-65535> <ip:ol> <num:lp:1-65535>`, (x, a) => void (x.nat.outStatics = (x.nat.outStatics ?? []).filter((s) => !same(s, a))));
  conf(`${o} list <word:acl> pool <word:pool> [add-route]`, (x, a) => {
    x.nat.outDynamics = [...(x.nat.outDynamics ?? []).filter((s) => s.acl !== str(a, 'acl')), { acl: str(a, 'acl'), pool: str(a, 'pool') }];
    if (!x.nat.pools[str(a, 'pool')]) return `%Pool ${str(a, 'pool')} not found (define it with "ip nat pool")`;
  });
  conf(`no ${o} list <word:acl> [<rest:x>]`, (x, a, c) => {
    x.nat.outDynamics = (x.nat.outDynamics ?? []).filter((s) => s.acl !== str(a, 'acl'));
    c.d.runtime.nat = c.d.runtime.nat.filter((e) => !e.out);
  });
  // without "overload" IOS uses it anyway: there is only one address
  conf('ip nat inside source list <word:acl> interface <if:if>', (x, a, c) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return '% Invalid interface';
    x.nat.dynamics = [...x.nat.dynamics.filter((y) => y.acl !== str(a, 'acl')), { acl: str(a, 'acl'), iface: i.name, overload: true }];
  });

  // ---- NAT-PT
  const pt = (pattern: string, f: (n: NatPtConfig, a: Args, c: CliCtx) => string | void) =>
    conf(pattern, (x, a, c) => {
      const e = f(natptOf(c.d), a, c);
      const n = x.natpt!;
      if (!n.prefix && !n.v6v4.length && !n.v4v6.length && !n.dyn64.length && !n.dyn46.length && !Object.keys(n.pools4).length && !Object.keys(n.pools6).length) delete x.natpt;
      return e;
    });
  const BAD = '% Invalid IPv6 address';
  pt('ipv6 nat prefix <word:p>', (n, a) => {
    const c = parseCidr6(str(a, 'p'));
    if (!c || c.len !== 96) return '% The NAT-PT prefix must have a length of /96, for example 2001:DB8:0:1::/96';
    n.prefix = `${fmt6(prefix6(c.addr, 96))}/96`;
  });
  pt('no ipv6 nat prefix [<word:p>]', (n) => void delete n.prefix);
  pt('ipv6 nat v6v4 source <word:six> <ip:four>', (n, a) => {
    const v6 = parse6(str(a, 'six'));
    if (v6 === null) return BAD;
    n.v6v4 = [...n.v6v4.filter((x) => x.v6 !== fmt6(v6)), { v6: fmt6(v6), v4: str(a, 'four') }];
  });
  pt('no ipv6 nat v6v4 source <word:six> <ip:four>', (n, a) => void (n.v6v4 = n.v6v4.filter((x) => parse6(x.v6) !== parse6(str(a, 'six')))));
  pt('ipv6 nat v4v6 source <ip:four> <word:six>', (n, a) => {
    const v6 = parse6(str(a, 'six'));
    if (v6 === null) return BAD;
    n.v4v6 = [...n.v4v6.filter((x) => x.v4 !== str(a, 'four')), { v4: str(a, 'four'), v6: fmt6(v6) }];
  });
  pt('no ipv6 nat v4v6 source <ip:four> <word:six>', (n, a) => void (n.v4v6 = n.v4v6.filter((x) => x.v4 !== str(a, 'four'))));
  const dyn = (n: NatPtConfig, acl: string, r?: NatPtConfig['dyn64'][number]) => void (n.dyn64 = [...n.dyn64.filter((x) => x.acl !== acl), ...(r ? [r] : [])]);
  pt('ipv6 nat v6v4 source list <word:acl> pool <word:pool> [overload]', (n, a) => dyn(n, str(a, 'acl'), { acl: str(a, 'acl'), pool: str(a, 'pool'), ...(has(a, 'overload') ? { overload: true } : {}) }));
  pt('ipv6 nat v6v4 source list <word:acl> interface <if:if> [overload]', (n, a, c) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return '% Invalid interface';
    dyn(n, str(a, 'acl'), { acl: str(a, 'acl'), iface: i.name, overload: true });
  });
  pt('no ipv6 nat v6v4 source list <word:acl> [<rest:x>]', (n, a) => dyn(n, str(a, 'acl')));
  pt('ipv6 nat v6v4 pool <word:n> <ip:s> <ip:e> prefix-length <num:len:1-32>', (n, a) => {
    if (ipToInt(str(a, 'e')) < ipToInt(str(a, 's'))) return '% End address less than start address';
    n.pools4[str(a, 'n')] = { start: str(a, 's'), end: str(a, 'e'), len: Number(a.len) };
  });
  pt('no ipv6 nat v6v4 pool <word:n> [<rest:x>]', (n, a) => void delete n.pools4[str(a, 'n')]);
  pt('ipv6 nat v4v6 source list <word:acl> pool <word:pool>', (n, a) => void (n.dyn46 = [...n.dyn46.filter((x) => x.acl !== str(a, 'acl')), { acl: str(a, 'acl'), pool: str(a, 'pool') }]));
  pt('no ipv6 nat v4v6 source list <word:acl> [<rest:x>]', (n, a) => void (n.dyn46 = n.dyn46.filter((x) => x.acl !== str(a, 'acl'))));
  pt('ipv6 nat v4v6 pool <word:n> <word:s> <word:e> prefix-length <num:len:1-128>', (n, a) => {
    const [s, e] = [parse6(str(a, 's')), parse6(str(a, 'e'))];
    if (s === null || e === null) return BAD;
    if (e < s) return '% End address less than start address';
    n.pools6[str(a, 'n')] = { start: fmt6(s), end: fmt6(e), len: Number(a.len) };
  });
  pt('no ipv6 nat v4v6 pool <word:n> [<rest:x>]', (n, a) => void delete n.pools6[str(a, 'n')]);
  const face = (pattern: string, f: (i: Device['interfaces'][number], a: Args) => string | void) =>
    cmd(IFM, pattern, (c, a) => {
      for (const n of c.s.ifaces) {
        const i = findIface(c.d, n);
        const e = i && f(i, a);
        if (e) return void c.out.push(e);
      }
      c.topo.rev++;
    }, { devs: RT });
  face('ipv6 nat', (i) => void (i.natpt = true));
  face('no ipv6 nat', (i) => {
    delete i.natpt;
    delete i.natptPrefix;
  });
  face('ipv6 nat prefix <word:p> [v4-mapped] [<word:acl>]', (i, a) => {
    const c = parseCidr6(str(a, 'p'));
    if (!c || c.len !== 96) return '% The NAT-PT prefix must have a length of /96, for example 2001:DB8:0:1::/96';
    i.natpt = true;
    i.natptPrefix = { prefix: `${fmt6(prefix6(c.addr, 96))}/96`, ...(has(a, 'v4-mapped') ? { mapped: true } : {}), ...(a.acl ? { acl: str(a, 'acl') } : {}) };
  });
  face('no ipv6 nat prefix [<word:p>] [v4-mapped] [<word:acl>]', (i) => void delete i.natptPrefix);

  cmd(EXEC, 'show ipv6 nat translations', (c) => {
    const L = ['Prot  IPv4 source              IPv6 source', '      IPv4 destination         IPv6 destination'];
    const n = c.d.ios!.natpt;
    const row = (p: string, a = '---', b = '---', x = '---', y = '---') => L.push(`${pad(p, 6)}${pad(a, 25)}${b}`, `      ${pad(x, 25)}${y}`);
    for (const s of n?.v4v6 ?? []) row('---', undefined, undefined, s.v4, s.v6);
    for (const s of n?.v6v4 ?? []) row('---', s.v4, s.v6);
    for (const e of c.d.runtime.natpt ?? []) {
      const p = (port?: number) => (port === undefined ? '' : `,${port}`);
      if (e.v6) row(e.proto === 'icmp' ? 'icmp' : e.proto, `${e.v6as4}${p(e.port4)}`, `${e.v6}${p(e.port6)}`);
      else row('---', undefined, undefined, e.v4, e.v4as6);
    }
    c.out.push(L.join('\n'));
  }, { devs: RT });
  cmd(EXEC, 'show ipv6 nat statistics', (c) => {
    const n = c.d.ios!.natpt;
    const [s, dyn] = [(n?.v4v6.length ?? 0) + (n?.v6v4.length ?? 0), c.d.runtime.natpt?.length ?? 0];
    const st = c.d.runtime.natptStat;
    c.out.push(`Total active translations: ${s + dyn} (${s} static, ${dyn} dynamic; ${(c.d.runtime.natpt ?? []).filter((e) => e.port4 !== undefined).length} extended)`, 'NAT-PT interfaces:', `  ${c.d.interfaces.filter((i) => i.natpt).map((i) => i.name).join(', ')}`, `Hits: ${st?.hits ?? 0}  Misses: ${st?.miss ?? 0}`, `Expired translations: ${st?.expired ?? 0}`);
  }, { devs: RT });
  cmd('priv', 'clear ipv6 nat translation {*}', (c) => void delete c.d.runtime.natpt, { devs: RT });
}

export function natMoreLines(x: IosConfig): string[] {
  const L: string[] = [];
  for (const s of x.nat.outStatics ?? []) L.push(`ip nat outside source static ${s.proto ? `${s.proto} ${s.global} ${s.gport} ${s.local} ${s.lport}` : `${s.global} ${s.local}${s.route ? ' add-route' : ''}`}`);
  for (const s of x.nat.outDynamics ?? []) L.push(`ip nat outside source list ${s.acl} pool ${s.pool}`);
  const n = x.natpt;
  if (!n) return L;
  for (const s of n.v4v6) L.push(`ipv6 nat v4v6 source ${s.v4} ${s.v6}`);
  for (const s of n.dyn46) L.push(`ipv6 nat v4v6 source list ${s.acl} pool ${s.pool}`);
  for (const [k, p] of Object.entries(n.pools6)) L.push(`ipv6 nat v4v6 pool ${k} ${p.start} ${p.end} prefix-length ${p.len}`);
  for (const s of n.v6v4) L.push(`ipv6 nat v6v4 source ${s.v6} ${s.v4}`);
  for (const s of n.dyn64) L.push(`ipv6 nat v6v4 source list ${s.acl} ${s.iface ? `interface ${s.iface}` : `pool ${s.pool}`}${s.overload ? ' overload' : ''}`);
  for (const [k, p] of Object.entries(n.pools4)) L.push(`ipv6 nat v6v4 pool ${k} ${p.start} ${p.end} prefix-length ${p.len}`);
  return L;
}
