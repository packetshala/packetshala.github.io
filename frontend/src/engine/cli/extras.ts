// Commands beyond a single routing protocol: key chains, "ip sla" and "track", time ranges,
// distribute lists, policy based routing, VRF.
import type { Device, DistList, Iface, IosConfig, KeyChain, SlaOp, TimeRange, Topology, TrackObj } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import { word, type Reg } from './routing';
import * as S from './show';
import { getState, trackIsDown } from '../compute';
import { findIface, shortIfName } from '../devices';
import { DSCP, nameOfValue, PREC } from '../acl';
import { isIp, isValidMask, maskToPrefix, networkOf } from '../ip';
import { DAY_NAMES, isActive } from '../timerange';
import { clockOf, fmtDate, monthNo, netTime, zoneOf } from '../time';
import { slaCheck, slaRuns } from '../ipsla';

const RT = 'router,l3switch,firewall';
const EXEC = 'user,priv';
const IFM = 'if,subif,ifrange';
const INVALID = "% Invalid input detected at '^' marker.";
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, w: string) => !!a.kw?.has(w);
const ios = (c: CliCtx): IosConfig => c.d.ios!;
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const ifs = (c: CliCtx): Iface[] => c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);
const none = <T extends object>(o: T | undefined): T | undefined => (o && Object.keys(o).length ? o : undefined);

/** value of "dscp ef" or "precedence critical" */
export function dscpOf(t: string): number | undefined {
  const l = t.toLowerCase();
  return /^\d+$/.test(l) ? (Number(l) <= 63 ? Number(l) : undefined) : DSCP[l];
}
export function precOf(t: string): number | undefined {
  const l = t.toLowerCase();
  if (/^\d+$/.test(l)) return Number(l) <= 7 ? Number(l) : undefined;
  const k = word(l, Object.keys(PREC));
  return k ? PREC[k] : undefined;
}

export function registerExtras(cmd: Reg) {
  const face = (pattern: string, f: (i: Iface, a: Args, c: CliCtx) => string | void, devs = RT) =>
    cmd(IFM, pattern, (c, a) => {
      for (const i of ifs(c)) {
        const e = f(i, a, c);
        if (e) {
          c.out.push(e);
          break;
        }
      }
      c.topo.rev++;
    }, { devs });
  const conf = (pattern: string, f: (o: IosConfig, a: Args, c: CliCtx) => string | void) =>
    cmd('config', pattern, (c, a) => {
      const e = f(ios(c), a, c);
      if (e) c.out.push(e);
      c.topo.rev++;
    }, { devs: RT });

  // ------------------------------------------------------------------ key chains
  conf('key chain <word:n>', (o, a, c) => {
    o.keyChains = o.keyChains ?? [];
    if (!o.keyChains.some((k) => k.name === str(a, 'n'))) o.keyChains.push({ name: str(a, 'n'), keys: [] });
    c.s.sub = str(a, 'n');
    c.s.setMode('keychain');
  });
  conf('no key chain <word:n>', (o, a) => void (o.keyChains = (o.keyChains ?? []).filter((k) => k.name !== str(a, 'n'))));
  const chain = (c: CliCtx): KeyChain | undefined => ios(c).keyChains?.find((k) => k.name === c.s.sub.split('|')[0]);
  cmd('keychain,keyid', 'key <num:id:0-2147483647>', (c, a) => {
    const k = chain(c);
    if (!k) return;
    if (!k.keys.some((x) => x.id === Number(a.id))) k.keys.push({ id: Number(a.id) });
    c.s.sub = `${k.name}|${a.id}`;
    c.s.setMode('keyid');
    c.topo.rev++;
  });
  cmd('keychain', 'no key <num:id:0-2147483647>', (c, a) => {
    const k = chain(c);
    if (k) k.keys = k.keys.filter((x) => x.id !== Number(a.id));
    c.topo.rev++;
  });
  const keyOf = (c: CliCtx) => chain(c)?.keys.find((x) => x.id === Number(c.s.sub.split('|')[1]));
  cmd('keyid', 'key-string <rest:s>', (c, a) => {
    const k = keyOf(c);
    if (k) k.key = str(a, 's').replace(/^0 /, '');
    c.topo.rev++;
  });
  cmd('keyid', 'no key-string [<rest:s>]', (c) => {
    delete keyOf(c)?.key;
    c.topo.rev++;
  });
  for (const w of ['accept-lifetime', 'send-lifetime']) {
    cmd('keyid', `${w} <rest:x>`, (c, a) => {
      const k = keyOf(c);
      if (k) k.extra = [...(k.extra ?? []).filter((x) => !x.startsWith(w)), `${w} ${str(a, 'x')}`];
    }, { approx: true });
    cmd('keyid', `no ${w} [<rest:x>]`, (c) => {
      const k = keyOf(c);
      if (k) k.extra = (k.extra ?? []).filter((x) => !x.startsWith(w));
    });
  }
  for (const [v, f] of [['ip', 'eigrpAuth'], ['ipv6', 'eigrp6Auth']] as const) {
    const set = (i: Iface, as: number, x: { md5?: boolean; chain?: string }) => {
      const n = { ...i[f]?.[as], ...x };
      for (const k of Object.keys(n) as (keyof typeof n)[]) if (n[k] === undefined) delete n[k];
      const all: Record<number, typeof n> = { ...i[f], [as]: n };
      if (!Object.keys(n).length) delete all[as];
      i[f] = none(all);
    };
    face(`${v} authentication mode eigrp <num:as:1-65535> md5`, (i, a) => set(i, Number(a.as), { md5: true }));
    face(`no ${v} authentication mode eigrp <num:as:1-65535> [md5]`, (i, a) => set(i, Number(a.as), { md5: undefined }));
    face(`${v} authentication key-chain eigrp <num:as:1-65535> <word:n>`, (i, a) => set(i, Number(a.as), { chain: str(a, 'n') }));
    face(`no ${v} authentication key-chain eigrp <num:as:1-65535> [<word:n>]`, (i, a) => set(i, Number(a.as), { chain: undefined }));
  }
  face('ip rip authentication mode {md5|text}:m', (i, a) => void (i.ripAuth = { ...i.ripAuth, md5: str(a, 'm') === 'md5' || undefined }));
  face('no ip rip authentication mode [{md5|text}]', (i) => {
    delete i.ripAuth?.md5;
    i.ripAuth = none(i.ripAuth);
  });
  face('ip rip authentication key-chain <word:n>', (i, a) => void (i.ripAuth = { ...i.ripAuth, chain: str(a, 'n') }));
  face('no ip rip authentication key-chain [<word:n>]', (i) => {
    delete i.ripAuth?.chain;
    i.ripAuth = none(i.ripAuth);
  });
  cmd(EXEC, 'show key chain [<word:n>]', (c, a) => {
    for (const k of ios(c).keyChains ?? []) {
      if (a.n && k.name !== str(a, 'n')) continue;
      c.out.push(`Key-chain ${k.name}:`);
      for (const x of [...k.keys].sort((p, q) => p.id - q.id)) c.out.push(`    key ${x.id} -- text "${x.key ?? '(unset)'}"`, `        accept lifetime (${x.extra?.find((y) => y.startsWith('accept'))?.slice(16) ?? 'always valid'}) - (always valid) [valid now]`, `        send lifetime (${x.extra?.find((y) => y.startsWith('send'))?.slice(14) ?? 'always valid'}) - (always valid) [valid now]`);
    }
  }, { devs: RT });

  // ------------------------------------------------------------------ distribute lists
  const procs: [string, (c: CliCtx) => { dist?: DistList[] } | undefined][] = [['router', (c) => ios(c).ospf.find((p) => p.pid === c.s.ospfPid) ?? ios(c).ospf[0]], ['eigrp', (c) => ios(c).eigrp?.[0]], ['rip', (c) => ios(c).rip]];
  for (const [mode, of] of procs) {
    const same = (x: DistList, y: DistList) => x.dir === y.dir && x.iface === y.iface;
    const make = (c: CliCtx, a: Args): DistList | string => {
      const i = a.if ? findIface(c.d, str(a, 'if')) : undefined;
      if (a.if && !i) return '% Invalid interface';
      return { ...(a.p ? { prefix: str(a, 'p') } : { acl: str(a, 'acl') }), dir: str(a, 'dir') as 'in', ...(i ? { iface: i.name } : {}) };
    };
    for (const w of ['<word:acl>', 'prefix <word:p>'])
      for (const f of ['', ' <if:if>']) {
        cmd(mode, `distribute-list ${w} {in|out}:dir${f}`, (c, a) => {
          const [p, x] = [of(c), make(c, a)];
          if (!p) return;
          if (typeof x === 'string') return void c.out.push(x);
          if (mode === 'router' && x.dir === 'out') return void c.out.push('% OSPF: "distribute-list ... out" works only for redistributed routes. Use a route-map on "redistribute", or "area N range ... not-advertise"');
          p.dist = [...(p.dist ?? []).filter((y) => !same(x, y)), x];
          c.topo.rev++;
        });
        cmd(mode, `no distribute-list ${w} {in|out}:dir${f}`, (c, a) => {
          const [p, x] = [of(c), make(c, a)];
          if (p && typeof x !== 'string') p.dist = (p.dist ?? []).filter((y) => !same(x, y));
          if (!p?.dist?.length) delete p?.dist;
          c.topo.rev++;
        });
      }
  }

  // ------------------------------------------------------------------ policy based routing
  face('ip policy route-map <word:n>', (i, a, c) => {
    i.policyMap = str(a, 'n');
    if (!ios(c).routeMaps?.[i.policyMap]) c.out.push(`! PacketShala note: the route-map ${i.policyMap} does not exist yet`);
  });
  face('no ip policy route-map [<word:n>]', (i) => void delete i.policyMap);
  conf('ip local policy route-map <word:n>', (o, a) => void (o.localPolicy = str(a, 'n')));
  conf('no ip local policy route-map [<word:n>]', (o) => void delete o.localPolicy);
  cmd(EXEC, 'show ip policy', (c) => {
    c.out.push(`${pad('Interface', 15)}Route map`);
    if (ios(c).localPolicy) c.out.push(`${pad('local', 15)}${ios(c).localPolicy}`);
    for (const i of c.d.interfaces) if (i.policyMap) c.out.push(`${pad(shortIfName(i.name), 15)}${i.policyMap}`);
  }, { devs: RT });

  registerSla(cmd, conf);
  registerTimeRange(cmd, conf);
  registerVrf(cmd, conf, face);
}

type Conf = (pattern: string, f: (o: IosConfig, a: Args, c: CliCtx) => string | void) => void;

// ---------------------------------------------------------------------------
// ip sla, track
// ---------------------------------------------------------------------------
const NUM = '<num:n:1-2147483647>';
function registerSla(cmd: Reg, conf: Conf) {
  const op = (o: IosConfig, id: number) => o.slas?.find((x) => x.id === id);
  conf(`ip sla ${NUM}`, (o, a, c) => {
    const old = op(o, Number(a.n));
    if (old?.run) return '%Entry already running and cannot be modified\n\t(only can delete (no) and start over)\n\t(check to see if the probe has finished exiting)';
    if (!old) o.slas = [...(o.slas ?? []), { id: Number(a.n) }].sort((x, y) => x.id - y.id);
    c.s.sub = String(Number(a.n));
    c.s.setMode('sla');
  });
  conf(`no ip sla ${NUM}`, (o, a, c) => {
    o.slas = (o.slas ?? []).filter((x) => x.id !== Number(a.n));
    if (c.d.runtime.sla) delete c.d.runtime.sla[Number(a.n)];
  });
  const cur = (c: CliCtx): SlaOp | undefined => op(ios(c), Number(c.s.sub));
  const kind = (pattern: string, f: (x: SlaOp, a: Args, c: CliCtx) => string | void) =>
    cmd('sla', pattern, (c, a) => {
      const x = cur(c);
      const e = x && f(x, a, c);
      if (e) return void c.out.push(e);
      c.s.setMode('slaop');
      c.topo.rev++;
    });
  const src = (x: SlaOp, a: Args, c: CliCtx): string | void => {
    if (a.sip) x.srcIp = str(a, 'sip');
    if (a.if) {
      const i = findIface(c.d, str(a, 'if'));
      if (!i) return '% Invalid interface';
      x.srcIf = i.name;
    }
  };
  for (const s of ['', ' source-ip <ip:sip>', ' source-interface <if:if>']) {
    kind(`icmp-echo <ip:dst>${s}`, (x, a, c) => {
      Object.assign(x, { type: 'icmp-echo', dst: str(a, 'dst') });
      return src(x, a, c);
    });
    kind(`tcp-connect <ip:dst> <num:port:1-65535>${s}`, (x, a, c) => {
      Object.assign(x, { type: 'tcp-connect', dst: str(a, 'dst'), port: Number(a.port) });
      return src(x, a, c);
    });
  }
  kind('http get <word:url>', (x, a) => {
    const m = /^https?:\/\/(\d+\.\d+\.\d+\.\d+)(?::(\d+))?/i.exec(str(a, 'url'));
    if (!m) return '% PacketShala: use an address in the URL, for example http://10.1.1.10';
    Object.assign(x, { type: 'http', dst: m[1], port: Number(m[2] ?? 80) });
  });
  kind('dns <word:dst> name-server <ip:srv>', (x, a) => void Object.assign(x, { type: 'dns', dst: str(a, 'dst'), server: str(a, 'srv') }));
  const opt = (pattern: string, f: (x: SlaOp, a: Args) => void) =>
    cmd('slaop', pattern, (c, a) => {
      const x = cur(c);
      if (x) f(x, a);
      c.topo.rev++;
    });
  opt('frequency <num:sec:1-604800>', (x, a) => void (x.freq = Number(a.sec)));
  opt('no frequency', (x) => void delete x.freq);
  opt('timeout <num:ms:0-604800000>', (x, a) => void (x.timeout = Number(a.ms)));
  opt('no timeout', (x) => void delete x.timeout);
  opt('threshold <num:ms:0-60000>', (x, a) => void (x.threshold = Number(a.ms)));
  opt('no threshold', (x) => void delete x.threshold);
  opt('tag <rest:text>', (x, a) => void (x.tag = str(a, 'text')));
  opt('no tag', (x) => void delete x.tag);
  const start = (life: SlaOp['run'] & object) => (o: IosConfig, a: Args, c: CliCtx): string | void => {
    const x = op(o, Number(a.n));
    if (!x?.type) return `%Entry not configured (${x ? 'choose what to test: "icmp-echo A.B.C.D"' : `ip sla ${a.n}`})`;
    x.run = { ...life, ...(a.sec ? { life: Number(a.sec) } : {}), at: netTime(c.topo) };
    if (c.d.runtime.sla) delete c.d.runtime.sla[x.id];
  };
  conf(`ip sla schedule ${NUM} life forever start-time now`, start({ life: 'forever' }));
  conf(`ip sla schedule ${NUM} start-time now life forever`, start({ life: 'forever' }));
  conf(`ip sla schedule ${NUM} start-time now`, start({ life: 3600 }));
  conf(`ip sla schedule ${NUM} life <num:sec:0-2147483647> start-time now`, start({}));
  conf(`ip sla schedule ${NUM} life forever`, start({ life: 'forever', pending: true }));
  conf(`no ip sla schedule ${NUM} [<rest:x>]`, (o, a) => void delete op(o, Number(a.n))?.run);
  conf('ip sla responder', () => {});
  conf('no ip sla responder', () => {});

  // ---- track
  const track = (pattern: string, f: (a: Args, c: CliCtx) => Omit<TrackObj, 'id'> | string) =>
    conf(`track <num:t:1-1000> ${pattern}`, (o, a, c) => {
      const x = f(a, c);
      if (typeof x === 'string') return x;
      const old = o.tracks?.find((t) => t.id === Number(a.t));
      o.tracks = [...(o.tracks ?? []).filter((t) => t.id !== Number(a.t)), { id: Number(a.t), ...x, ...(old?.what === x.what && old.objs ? { objs: old.objs } : {}) }].sort((p, q) => p.id - q.id);
      c.s.sub = String(Number(a.t));
      c.s.setMode('track');
    });
  for (const w of ['', ' reachability', ' state'])
    track(`ip sla ${NUM}${w}`, (a, c) => {
      if (!op(ios(c), Number(a.n))) c.out.push(`! PacketShala note: "ip sla ${a.n}" does not exist yet`);
      return { iface: '', what: w === ' reachability' ? 'reachability' : 'state', sla: Number(a.n) };
    });
  track('ip route <ip:net> <ip:mask> reachability', (a) => (isValidMask(str(a, 'mask')) ? { iface: '', what: 'route', prefix: networkOf(str(a, 'net'), str(a, 'mask')), mask: str(a, 'mask') } : '% Invalid mask'));
  track('list boolean {and|or}:how', (a) => ({ iface: '', what: str(a, 'how') as 'and', objs: [] }));
  const list = (c: CliCtx) => ios(c).tracks?.find((t) => t.id === Number(c.s.sub));
  cmd('track', 'object <num:n:1-1000> [not]', (c, a) => {
    const t = list(c);
    if (!t || (t.what !== 'and' && t.what !== 'or')) return void c.out.push('% Objects belong only into "track N list boolean and|or"');
    t.objs = [...(t.objs ?? []).filter((x) => x.id !== Number(a.n)), { id: Number(a.n), ...(has(a, 'not') ? { not: true } : {}) }];
    c.topo.rev++;
  });
  cmd('track', 'no object <num:n:1-1000>', (c, a) => {
    const t = list(c);
    if (t) t.objs = (t.objs ?? []).filter((x) => x.id !== Number(a.n));
    c.topo.rev++;
  });
  cmd('track', 'delay {up|down} <num:sec:1-180> [{up|down}] [<num:sec2:1-180>]', () => {}, { approx: true });

  // ---- show
  const res = (topo: Topology, d: Device, o: SlaOp) => {
    const st = getState(topo);
    const now = netTime(topo);
    const r = d.runtime.sla?.[o.id];
    if (r) return { ...r, ago: Math.floor((now - r.ran) / 1000) };
    if (!slaRuns(o, now, topo)) return undefined;
    const x = topo.live ? undefined : slaCheck(topo, st, d, o);
    return x && { ok: x.ok, why: x.why, ran: now, n: 1, good: x.ok ? 1 : 0, bad: x.ok ? 0 : 1, rtt: 1, ago: 0 };
  };
  cmd(EXEC, 'show ip sla summary', (c) => {
    c.out.push('IPSLAs Latest Operation Summary', 'Codes: * active, ^ inactive, ~ pending', '', 'ID           Type        Destination       Stats       Return      Last', '                                           (ms)        Code        Run', '-----------------------------------------------------------------------');
    for (const o of ios(c).slas ?? []) {
      const r = res(c.topo, c.d, o);
      const on = slaRuns(o, netTime(c.topo), c.topo);
      c.out.push(`${pad(`${on ? '*' : o.run?.pending || !o.run ? '~' : '^'}${o.id}`, 13)}${pad(o.type ?? '-', 12)}${pad(o.dst ?? '-', 18)}${pad(r?.ok ? 'RTT=1' : '-', 12)}${pad(!r ? 'Unknown' : r.ok ? 'OK' : 'Timeout', 12)}${r ? `${r.ago} seconds ago` : 'never'}`);
    }
  }, { devs: RT });
  const stats = (c: CliCtx, only?: number) => {
    c.out.push('IPSLAs Latest Operation Statistics', '');
    const utc = clockOf(c.topo, c.d);
    for (const o of ios(c).slas ?? []) {
      if (only !== undefined && o.id !== only) continue;
      const r = res(c.topo, c.d, o);
      c.out.push(`IPSLA operation id: ${o.id}`);
      if (!r) {
        c.out.push(`! PacketShala: this probe does not run${o.run ? ' yet' : ` ("ip sla schedule ${o.id} life forever start-time now")`}`, '');
        continue;
      }
      c.out.push(`        Latest RTT: ${r.ok ? '1 milliseconds' : 'NoConnection/Busy/Timeout'}`, `Latest operation start time: ${fmtDate(utc - (netTime(c.topo) - r.ran), zoneOf(c.d, utc), false)}`, `Latest operation return code: ${r.ok ? 'OK' : 'Timeout'}`, `Number of successes: ${r.good}`, `Number of failures: ${r.bad}`, `Operation time to live: ${o.run?.life === 'forever' ? 'Forever' : `${Math.max(0, Math.floor(((o.run?.at ?? 0) + Number(o.run?.life ?? 3600) * 1000 - netTime(c.topo)) / 1000))} sec`}`);
      if (!r.ok && r.why) c.out.push(`! PacketShala: ${r.why}`);
      c.out.push('');
    }
  };
  cmd(EXEC, `show ip sla statistics [${NUM}] [details]`, (c, a) => stats(c, a.n === undefined ? undefined : Number(a.n)), { devs: RT });
  cmd(EXEC, `show ip sla configuration [${NUM}]`, (c, a) => {
    c.out.push('IP SLAs Infrastructure Engine-III');
    for (const o of ios(c).slas ?? []) {
      if (a.n !== undefined && o.id !== Number(a.n)) continue;
      c.out.push(`Entry number: ${o.id}`, 'Owner:', `Tag: ${o.tag ?? ''}`, `Operation timeout (milliseconds): ${o.timeout ?? 5000}`, `Type of operation to perform: ${o.type ?? '(not chosen)'}`, `Target address/Source address: ${o.dst ?? '0.0.0.0'}/${o.srcIp ?? findIface(c.d, o.srcIf ?? '-')?.ip ?? '0.0.0.0'}`, ...(o.port ? [`Target port/Source port: ${o.port}/0`] : []), 'Schedule:', `   Operation frequency (seconds): ${o.freq ?? 60}  (not considered if randomly scheduled)`, `   Next Scheduled Start Time: ${o.run && !o.run.pending ? 'Start Time already passed' : 'Pending trigger'}`, `   Life (seconds): ${o.run?.life === 'forever' ? 'Forever' : (o.run?.life ?? 3600)}`, `   Status of entry (SNMP RowStatus): ${o.run && !o.run.pending ? 'Active' : 'notInService'}`, `Threshold (milliseconds): ${o.threshold ?? 5000}`, '');
    }
  }, { devs: RT });
}

const DOWN = { reachability: 'Reachability', state: 'State', route: 'Reachability', and: 'State', or: 'State', 'line-protocol': 'Line protocol', 'ip routing': 'IP routing' };
/** what an object looks at: "ip sla 1 reachability" */
export const trackWhat = (t: TrackObj): string => (t.sla !== undefined ? `ip sla ${t.sla} ${t.what}` : t.what === 'route' ? `ip route ${t.prefix} ${t.mask} reachability` : t.what === 'and' || t.what === 'or' ? `list boolean ${t.what}` : `interface ${t.iface} ${t.what}`);

export function showTrack(topo: Topology, d: Device, only?: number, brief = false): string {
  const st = getState(topo);
  const L: string[] = brief ? ['Track   Object                         Parameter        Value Last Change'] : [];
  for (const t of d.ios!.tracks || []) {
    if (only !== undefined && t.id !== only) continue;
    const down = trackIsDown(d, st, { obj: t.id });
    if (brief) {
      L.push(`${pad(t.id, 8)}${pad(t.sla !== undefined ? `ip sla ${t.sla}` : t.what === 'route' ? `ip route ${t.prefix}/${maskToPrefix(t.mask!)}` : t.objs ? 'list' : `interface ${t.iface}`, 31)}${pad(t.objs ? 'boolean' : t.what === 'route' ? 'reachability' : t.what, 17)}${pad(down ? 'Down' : 'Up', 6)}00:00:00`);
      continue;
    }
    L.push(`Track ${t.id}`);
    if (t.sla !== undefined) L.push(`  IP SLA ${t.sla} ${t.what}`);
    else if (t.what === 'route') L.push(`  IP route ${t.prefix} ${t.mask} reachability`);
    else if (t.objs) L.push(`  List boolean ${t.what}`);
    else L.push(`  Interface ${t.iface} ${t.what}`);
    L.push(`  ${DOWN[t.what]} is ${down ? 'Down' : 'Up'}`);
    for (const o of t.objs ?? []) L.push(`    object ${o.id}${o.not ? ' not' : ''} ${trackIsDown(d, st, { obj: o.id }) ? 'Down' : 'Up'}`);
    if (t.sla !== undefined) L.push(`  Latest operation return code: ${down ? 'Timeout' : 'OK'}`, ...(down ? [] : ['  Latest RTT (millisecs) 1']));
    const by: string[] = [];
    for (const i of d.interfaces)
      for (const [w, l] of [['HSRP', i.standby], ['VRRP', i.vrrp], ['GLBP', i.glbp]] as const) for (const g of l ?? []) if ((w === 'GLBP' ? g.weight?.track : g.track)?.some((x) => x.obj === t.id)) by.push(`    ${w} ${i.name} ${g.group}`);
    for (const r of d.ios!.staticRoutes) if (r.track === t.id) by.push('    Static IP Routing 0');
    for (const [n, m] of Object.entries(d.ios!.routeMaps ?? {})) if (m.some((e) => e.verify?.some((v) => v.track === t.id))) by.push(`    Route Map ${n}`);
    if (by.length) L.push('  Tracked by:', ...new Set(by));
  }
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// time-range
// ---------------------------------------------------------------------------
const hhmm = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
const minutes = (t: string | undefined): number | undefined => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? '');
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : t === '24:00' ? 1440 : undefined;
};
function registerTimeRange(cmd: Reg, conf: Conf) {
  conf('time-range <word:n>', (o, a, c) => {
    o.timeRanges = o.timeRanges ?? {};
    o.timeRanges[str(a, 'n')] = o.timeRanges[str(a, 'n')] ?? { periodic: [] };
    c.s.sub = str(a, 'n');
    c.s.setMode('timerange');
  });
  conf('no time-range <word:n>', (o, a) => {
    if (o.timeRanges) delete o.timeRanges[str(a, 'n')];
    o.timeRanges = none(o.timeRanges);
  });
  const edit = (pattern: string, f: (r: TimeRange, a: Args) => string | void) =>
    cmd('timerange', pattern, (c, a) => {
      const r = ios(c).timeRanges?.[c.s.sub];
      const e = r && f(r, a);
      if (e) c.out.push(e);
      c.topo.rev++;
    });
  /** "weekdays 8:00 to 17:00", "monday 8:00 to friday 17:00" */
  const periodic = (text: string): TimeRange['periodic'][number] | string => {
    const t = text.toLowerCase().trim().split(/\s+/);
    const names = DAY_NAMES.map((d) => d.toLowerCase());
    const days: number[] = [];
    const words: string[] = [];
    while (t.length && minutes(t[0]) === undefined) {
      const w = word(t.shift(), [...names, 'daily', 'weekdays', 'weekend']);
      if (!w) return INVALID;
      words.push(w);
      days.push(...(w === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : w === 'weekdays' ? [1, 2, 3, 4, 5] : w === 'weekend' ? [0, 6] : [names.indexOf(w)]));
    }
    const from = minutes(t.shift());
    if (!days.length || from === undefined || !word(t.shift(), ['to'])) return '% Incomplete command. Example: periodic weekdays 8:00 to 17:00';
    const day2 = t.length > 1 ? word(t.shift(), names) : undefined;
    const to = minutes(t.shift());
    if (to === undefined || t.length) return INVALID;
    if (day2 && days.length > 1) return INVALID;
    if (!day2 && to < from) return '% The end time is before the start time. For a range over midnight use two lines, or "periodic monday 22:00 to tuesday 6:00"';
    const nice = words.map((w) => DAY_NAMES.find((d) => d.toLowerCase() === w) ?? w).join(' ');
    return { days, from, to, text: `${nice} ${hhmm(from)} to ${day2 ? `${DAY_NAMES[names.indexOf(day2)]} ` : ''}${hhmm(to)}`, ...(day2 ? { toDay: names.indexOf(day2) } : {}) };
  };
  edit('periodic <rest:x>', (r, a) => {
    const p = periodic(str(a, 'x'));
    if (typeof p === 'string') return p;
    if (!r.periodic.some((q) => q.text === p.text)) r.periodic.push(p);
  });
  edit('no periodic <rest:x>', (r, a) => {
    const p = periodic(str(a, 'x'));
    if (typeof p !== 'string') r.periodic = r.periodic.filter((q) => q.text !== p.text);
  });
  edit('absolute <rest:x>', (r, a) => {
    const t = str(a, 'x').split(/\s+/);
    const n: Partial<TimeRange> = {};
    while (t.length) {
      const k = word(t.shift(), ['start', 'end']);
      const [time, day, mon, year] = t.splice(0, 4);
      const m = minutes(time);
      const mo = monthNo(mon ?? '');
      if (!k || m === undefined || !(Number(day) >= 1 && Number(day) <= 31) || mo < 0 || !(Number(year) >= 1993 && Number(year) <= 2035)) return '% Invalid input. Example: absolute start 8:00 1 June 2026 end 17:00 30 June 2026';
      const v = Date.UTC(Number(year), mo, Number(day), 0, m);
      const text = `${hhmm(m)} ${String(day).padStart(2, '0')} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][mo]} ${year}`;
      Object.assign(n, k === 'start' ? { start: v, startText: text } : { end: v, endText: text });
    }
    delete r.start;
    delete r.end;
    delete r.startText;
    delete r.endText;
    Object.assign(r, n);
  });
  edit('no absolute [<rest:x>]', (r) => {
    delete r.start;
    delete r.end;
    delete r.startText;
    delete r.endText;
  });
  cmd(EXEC, 'show time-range [<word:n>]', (c, a) => {
    for (const [n, r] of Object.entries(ios(c).timeRanges ?? {})) {
      if (a.n && n !== str(a, 'n')) continue;
      c.out.push(`time-range entry: ${n} (${isActive(c.topo, c.d, r) ? 'active' : 'inactive'})`);
      if (r.startText || r.endText) c.out.push(`   absolute${r.startText ? ` start ${r.startText}` : ''}${r.endText ? ` end ${r.endText}` : ''}`);
      for (const p of r.periodic) c.out.push(`   periodic ${p.text}`);
      for (const acl of Object.values(ios(c).acls)) for (const e of acl.entries) if (e.timeRange === n) c.out.push('   used in: IP ACL entry');
    }
  }, { devs: RT });
}

// ---------------------------------------------------------------------------
// VRF
// ---------------------------------------------------------------------------
function registerVrf(cmd: Reg, conf: Conf, face: (pattern: string, f: (i: Iface, a: Args, c: CliCtx) => string | void) => void) {
  const open = (o: IosConfig, c: CliCtx, name: string, old: boolean) => {
    o.vrfs = o.vrfs ?? [];
    if (!o.vrfs.some((v) => v.name === name)) o.vrfs.push({ name, ...(old ? { old: true } : {}) });
    c.s.sub = name;
    c.s.setMode('vrf');
  };
  const drop = (o: IosConfig, c: CliCtx, name: string) => {
    if (!o.vrfs?.some((v) => v.name === name)) return void c.out.push(`% VRF ${name} not found`);
    o.vrfs = o.vrfs.filter((v) => v.name !== name);
    if (!o.vrfs.length) delete o.vrfs;
    o.staticRoutes = o.staticRoutes.filter((r) => r.vrf !== name);
    for (const i of c.d.interfaces)
      if (i.vrf === name) {
        delete i.vrf;
        i.ip = i.mask = undefined;
      }
    c.out.push('% IPv4 addresses from all interfaces in VRF ' + name + ' have been removed');
  };
  conf('ip vrf <word:n>', (o, a, c) => open(o, c, str(a, 'n'), true));
  conf('vrf definition <word:n>', (o, a, c) => open(o, c, str(a, 'n'), false));
  conf('no ip vrf <word:n>', (o, a, c) => drop(o, c, str(a, 'n')));
  conf('no vrf definition <word:n>', (o, a, c) => drop(o, c, str(a, 'n')));
  const cur = (c: CliCtx) => ios(c).vrfs?.find((v) => v.name === c.s.sub);
  cmd('vrf', 'rd <word:rd>', (c, a) => {
    const v = cur(c);
    if (!/^(\d+|\d+\.\d+\.\d+\.\d+):\d+$/.test(str(a, 'rd'))) return void c.out.push('% Invalid route distinguisher: use AS:NN or A.B.C.D:NN, for example 65000:1');
    if (v) v.rd = str(a, 'rd');
  });
  cmd('vrf', 'description <rest:text>', (c, a) => void (cur(c) && (cur(c)!.desc = str(a, 'text'))));
  cmd('vrf', 'no description', (c) => void delete cur(c)?.desc);
  cmd('vrf', 'route-target {import|export|both}:how <word:rt>', (c, a) => {
    const v = cur(c);
    if (v) v.extra = [...(v.extra ?? []).filter((x) => x !== `route-target ${str(a, 'how')} ${str(a, 'rt')}`), `route-target ${str(a, 'how')} ${str(a, 'rt')}`];
  }, { approx: true });
  cmd('vrf', 'address-family {ipv4|ipv6} [unicast]', () => {});
  cmd('vrf', 'exit-address-family', () => {});
  const join = (i: Iface, a: Args, c: CliCtx): string | void => {
    const n = str(a, 'n');
    if (!ios(c).vrfs?.some((v) => v.name === n)) return `% VRF ${n} not configured.`;
    if (i.vrf === n) return;
    i.vrf = n;
    if (i.ip) c.out.push(`% Interface ${i.name} IPv4 disabled and address(es) removed due to enabling VRF ${n}`);
    i.ip = i.mask = undefined;
    delete i.secondary;
  };
  const leave = (i: Iface, _a: Args, c: CliCtx) => {
    if (i.vrf && i.ip) c.out.push(`% Interface ${i.name} IPv4 disabled and address(es) removed due to disabling VRF ${i.vrf}`);
    if (i.vrf) i.ip = i.mask = undefined;
    delete i.vrf;
  };
  face('ip vrf forwarding <word:n>', join);
  face('vrf forwarding <word:n>', join);
  face('no ip vrf forwarding [<word:n>]', leave);
  face('no vrf forwarding [<word:n>]', leave);
  conf('ip route vrf <word:n> <ip:net> <ip:mask> <rest:x>', (o, a, c) => {
    const [n, net, mask] = [str(a, 'n'), str(a, 'net'), str(a, 'mask')];
    if (!o.vrfs?.some((v) => v.name === n)) return `% VRF ${n} not configured.`;
    if (!isValidMask(mask) || networkOf(net, mask) !== net) return '%Inconsistent address and mask';
    const t = str(a, 'x').split(/\s+/);
    const i = isIp(t[0]) ? undefined : (findIface(c.d, t[0]) ?? (t[1] ? findIface(c.d, t[0] + t[1]) : undefined));
    if (!isIp(t[0]) && !i) return '% Invalid next hop: use the address of the next router, or an interface of this VRF';
    if (i && i.vrf !== n) return `% ${i.name} is not in the VRF ${n}`;
    const nh = t.find(isIp);
    const ad = Number(t[t.length - 1]);
    o.staticRoutes = [...o.staticRoutes.filter((r) => !(r.vrf === n && r.prefix === net && r.mask === mask && r.nextHop === nh)), { prefix: net, mask, ...(nh ? { nextHop: nh } : {}), ...(i ? { iface: i.name } : {}), ad: Number.isInteger(ad) && ad > 0 && ad < 256 ? ad : 1, vrf: n }];
  });
  conf('no ip route vrf <word:n> <ip:net> <ip:mask> [<rest:x>]', (o, a) => {
    const nh = str(a, 'x')?.split(/\s+/).find(isIp);
    o.staticRoutes = o.staticRoutes.filter((r) => !(r.vrf === str(a, 'n') && r.prefix === str(a, 'net') && r.mask === str(a, 'mask') && (!nh || r.nextHop === nh)));
  });
  // ---- show
  const members = (d: Device, n: string) => d.interfaces.filter((i) => i.vrf === n);
  const table = (c: CliCtx) => {
    c.out.push(`  ${pad('Name', 33)}${pad('Default RD', 22)}Interfaces`);
    for (const v of ios(c).vrfs ?? []) {
      const l = members(c.d, v.name).map((i) => shortIfName(i.name));
      c.out.push(`  ${pad(v.name, 33)}${pad(v.rd ?? '<not set>', 22)}${l[0] ?? ''}`, ...l.slice(1).map((x) => ' '.repeat(57) + x));
    }
  };
  cmd(EXEC, 'show ip vrf', table, { devs: RT });
  cmd(EXEC, 'show vrf', table, { devs: RT });
  cmd(EXEC, 'show ip vrf interfaces', (c) => {
    const st = getState(c.topo);
    c.out.push(`${pad('Interface', 23)}${pad('IP-Address', 16)}${pad('VRF', 40)}Protocol`);
    for (const i of c.d.interfaces) if (i.vrf) c.out.push(`${pad(shortIfName(i.name), 23)}${pad(i.ip ?? 'unassigned', 16)}${pad(i.vrf, 40)}${st.up.get(`${c.d.id}|${i.name}`)?.proto ? 'up' : 'down'}`);
  }, { devs: RT });
  cmd(EXEC, 'show ip route vrf <word:n>', (c, a) => {
    const n = str(a, 'n');
    const r = getState(c.topo).vrfRoutes.get(`${c.d.id}|${n}`);
    if (!r) return void c.out.push(`% IP routing table ${n} does not exist`);
    c.out.push('', `Routing Table: ${n}`, S.showIpRoute(c.topo, c.d, undefined, undefined, r));
  }, { devs: RT });
  cmd(EXEC, 'show ip arp vrf <word:n>', (c, a) => {
    const l = members(c.d, str(a, 'n')).map((i) => i.name);
    c.out.push(S.showArp(c.topo, c.d, (r) => l.includes(r.iface)));
  }, { devs: RT });
}

// ---------------------------------------------------------------------------
// running-config
// ---------------------------------------------------------------------------
export function ifaceExtraLines(i: Iface): string[] {
  const L: string[] = [];
  if (i.policyMap) L.push(` ip policy route-map ${i.policyMap}`);
  for (const [v, f] of [['ip', i.eigrpAuth], ['ipv6', i.eigrp6Auth]] as const)
    for (const [as, x] of Object.entries(f ?? {})) {
      if (x.md5) L.push(` ${v} authentication mode eigrp ${as} md5`);
      if (x.chain) L.push(` ${v} authentication key-chain eigrp ${as} ${x.chain}`);
    }
  if (i.ripAuth?.md5) L.push(' ip rip authentication mode md5');
  if (i.ripAuth?.chain) L.push(` ip rip authentication key-chain ${i.ripAuth.chain}`);
  return L;
}
export const distLines = (l: DistList[] | undefined): string[] => (l ?? []).map((x) => ` distribute-list ${x.prefix ? `prefix ${x.prefix}` : x.acl} ${x.dir}${x.iface ? ` ${x.iface}` : ''}`);
/** before the interfaces */
export function vrfLines(o: IosConfig): string[] {
  return (o.vrfs ?? []).flatMap((v) => [v.old ? `ip vrf ${v.name}` : `vrf definition ${v.name}`, ...(v.rd ? [` rd ${v.rd}`] : []), ...(v.desc ? [` description ${v.desc}`] : []), ...(v.extra ?? []).map((x) => ` ${x}`), ...(v.old ? [] : [' address-family ipv4', ' exit-address-family']), '!']);
}
export function extraLines(o: IosConfig): string[] {
  const L: string[] = [];
  for (const k of o.keyChains ?? []) {
    L.push(`key chain ${k.name}`);
    for (const x of k.keys) L.push(` key ${x.id}`, ...(x.key ? [`  key-string ${x.key}`] : []), ...(x.extra ?? []).map((y) => `  ${y}`));
    L.push('!');
  }
  for (const x of o.slas ?? []) {
    L.push(`ip sla ${x.id}`);
    const src = x.srcIp ? ` source-ip ${x.srcIp}` : x.srcIf ? ` source-interface ${x.srcIf}` : '';
    if (x.type === 'icmp-echo') L.push(` icmp-echo ${x.dst}${src}`);
    if (x.type === 'tcp-connect') L.push(` tcp-connect ${x.dst} ${x.port}${src}`);
    if (x.type === 'http') L.push(` http get http://${x.dst}${x.port && x.port !== 80 ? `:${x.port}` : ''}`);
    if (x.type === 'dns') L.push(` dns ${x.dst} name-server ${x.server}`);
    if (x.timeout !== undefined) L.push(`  timeout ${x.timeout}`);
    if (x.threshold !== undefined) L.push(`  threshold ${x.threshold}`);
    if (x.freq !== undefined) L.push(`  frequency ${x.freq}`);
    if (x.tag) L.push(`  tag ${x.tag}`);
    if (x.run) L.push(`ip sla schedule ${x.id} ${x.run.life === 'forever' ? 'life forever ' : x.run.life !== 3600 ? `life ${x.run.life} ` : ''}${x.run.pending ? '' : 'start-time now'}`.trimEnd());
  }
  for (const [n, r] of Object.entries(o.timeRanges ?? {})) {
    L.push(`time-range ${n}`);
    if (r.startText || r.endText) L.push(` absolute${r.startText ? ` start ${r.startText}` : ''}${r.endText ? ` end ${r.endText}` : ''}`);
    for (const p of r.periodic) L.push(` periodic ${p.text}`);
    L.push('!');
  }
  if (o.localPolicy) L.push(`ip local policy route-map ${o.localPolicy}`);
  return L;
}
export function trackLines(o: IosConfig): string[] {
  return (o.tracks ?? []).flatMap((t) => [`track ${t.id} ${trackWhat(t)}`, ...(t.objs ?? []).map((x) => ` object ${x.id}${x.not ? ' not' : ''}`)]);
}
export { DSCP, nameOfValue, PREC };
