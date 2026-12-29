// IPv6 routing commands: RIPng, EIGRP for IPv6, the OSPFv3 features beyond one area, general
// prefixes and prefix delegation, static neighbours and names.
import type { Device, Eigrp6Process, EigrpSeed, Iface, IosConfig, OspfArea, Ospf6Process, Redist, Rip6Process, RouteSource, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import { word, type Reg } from './routing';
import { interfaces, neighbors, topoEntryText, topology } from './l3more';
import { findIface, shortIfName } from '../devices';
import { getState } from '../compute';
import { getState6, globalsOf, linkLocalOf, ospf6Proc, type Ospf6Nbr } from '../compute6';
import { eigrp6Proc, ospf6Cost, rip6Proc } from '../routing6';
import { eigrpHello } from '../eigrp';
import { ipToInt, isIp } from '../ip';
import { fmt6, isLinkLocal, parse6, parseCidr6, prefix6 } from '../ip6';
import { hms, holdLeft, nbrAge, sinceLast } from '../ages';
import { netTime } from '../time';
import { key } from '../l2';

const RT = 'router,l3switch,firewall';
const EXEC = 'user,priv';
const IFM = 'if,subif,ifrange';
const INVALID = "% Invalid input detected at '^' marker.";
const NOT_ON = '% IPv6 routing not enabled';
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, w: string) => !!a.kw?.has(w);
const bump = (c: CliCtx) => c.topo.rev++;
const ios = (c: CliCtx): IosConfig => c.d.ios!;
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const ifs = (c: CliCtx): Iface[] => c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);
/** "2001:db8:1::5/48" -> "2001:DB8:1::/48" */
const norm = (t: string): string | null => {
  const c = parseCidr6(t);
  return c ? `${fmt6(prefix6(c.addr, c.len))}/${c.len}` : null;
};
const BAD_PREFIX = '% Invalid IPv6 prefix - use the form 2001:DB8::/32';
const none = <T extends object>(o: T | undefined): T | undefined => (o && Object.keys(o).length ? o : undefined);

// ---------------------------------------------------------------------------
// redistribute
// ---------------------------------------------------------------------------
function parseRedist6(into: 'ospf' | 'eigrp' | 'rip', from: RouteSource, text: string): Redist | string {
  const t = text.split(/\s+/).filter(Boolean);
  const r: Redist = { from };
  if (from === 'ospf' || from === 'eigrp' || from === 'bgp') {
    if (!/^\d+$/.test(t[0] ?? '')) return `% Incomplete command: "redistribute ${from}" needs the ${from === 'ospf' ? 'process ID' : 'AS number'}.`;
    r.id = Number(t.shift());
  } else if (from === 'rip') {
    if (!t.length) return '% Incomplete command: "redistribute rip" needs the name of the RIPng process.';
    r.name = t.shift();
  }
  while (t.length) {
    const w = t.shift()!;
    const k = word(w, ['metric', 'metric-type', 'subnets', 'tag', 'route-map', 'match', 'internal', 'external', 'nssa-external', 'include-connected', 'transparent']);
    if (k === 'metric') {
      if (into === 'eigrp') {
        const n = t.splice(0, 5).map(Number);
        if (n.length < 5 || n.some((x) => !Number.isFinite(x))) return '% Incomplete command: EIGRP needs five values: metric BANDWIDTH(kbps) DELAY(tens of microseconds) RELIABILITY LOAD MTU, for example "metric 10000 100 255 1 1500".';
        r.seed = n as EigrpSeed;
      } else {
        const n = t.shift();
        if (into === 'rip' && word(n, ['transparent'])) continue;
        if (!/^\d+$/.test(n ?? '')) return INVALID;
        r.metric = Number(n);
        if (into === 'rip' && r.metric > 16) return '% Invalid metric: RIPng counts hops, 1 to 15 (16 is unreachable).';
      }
    } else if (k === 'metric-type') {
      const n = t.shift();
      if (n !== '1' && n !== '2') return INVALID;
      r.metricType = Number(n) as 1 | 2;
    } else if (k === 'include-connected') r.own = true;
    else if (k === 'tag') {
      const n = t.shift();
      if (!/^\d+$/.test(n ?? '')) return INVALID;
      r.tag = Number(n);
    } else if (k === 'route-map') return '% PacketShala uses route-maps only for the IPv4 routing protocols.';
    else if (k || (/^[12]$/.test(w) && from === 'ospf')) continue;
    else return INVALID;
  }
  return r;
}
export function redist6Line(r: Redist): string {
  return ` redistribute ${r.from}${r.id !== undefined ? ' ' + r.id : ''}${r.name ? ' ' + r.name : ''}${r.seed ? ` metric ${r.seed.join(' ')}` : ''}${r.metric !== undefined ? ` metric ${r.metric}` : ''}${r.metricType ? ` metric-type ${r.metricType}` : ''}${r.tag !== undefined ? ` tag ${r.tag}` : ''}${r.own ? ' include-connected' : ''}`;
}

export function registerIpv6Routing(cmd: Reg) {
  const face = (pattern: string, f: (i: Iface, a: Args, c: CliCtx) => string | void) =>
    cmd(IFM, pattern, (c, a) => {
      for (const i of ifs(c)) {
        const e = f(i, a, c);
        if (e) {
          c.out.push(e);
          break;
        }
      }
      bump(c);
    }, { devs: RT });
  const conf = (pattern: string, f: (o: IosConfig, a: Args, c: CliCtx) => string | void) =>
    cmd('config', pattern, (c, a) => {
      const e = f(ios(c), a, c);
      if (e) c.out.push(e);
      bump(c);
    }, { devs: RT });
  const proc = {
    ospf: (c: CliCtx): Ospf6Process => ospf6Proc(c.d)!,
    eigrp: (c: CliCtx): Eigrp6Process => eigrp6Proc(c.d)!,
    rip: (c: CliCtx): Rip6Process => rip6Proc(c.d)!,
  };
  const inProc = <K extends keyof typeof proc>(kind: K, mode: string, pattern: string, f: (p: ReturnType<(typeof proc)[K]>, a: Args, c: CliCtx) => string | void) =>
    cmd(mode, pattern, (c, a) => {
      const p = proc[kind](c) as ReturnType<(typeof proc)[K]> | undefined;
      const e = p && f(p, a, c);
      if (e) c.out.push(e);
      bump(c);
    });

  // ---- redistribute, default-metric, passive-interface: the same in all three
  for (const [mode, kind] of [['router6', 'ospf'], ['eigrp6', 'eigrp'], ['rip6', 'rip']] as const) {
    const src = '{connected|static|ospf|eigrp|rip|bgp}:from';
    const set = (p: { redist?: Redist[] }, a: Args): string | void => {
      const from = str(a, 'from') as RouteSource;
      const r = parseRedist6(kind, from, str(a, 'opts') ?? '');
      if (typeof r === 'string') return r;
      if (from === kind) return `% PacketShala runs one ${from} process for IPv6 per device, so there is nothing to redistribute from ${from} into itself.`;
      p.redist = [...(p.redist || []).filter((x) => x.from !== from), r];
    };
    const clear = (p: { redist?: Redist[] }, a: Args) => void (p.redist = (p.redist || []).filter((x) => x.from !== str(a, 'from')));
    inProc(kind, mode, `redistribute ${src}`, set);
    inProc(kind, mode, `redistribute ${src} <rest:opts>`, set);
    inProc(kind, mode, `no redistribute ${src}`, clear);
    inProc(kind, mode, `no redistribute ${src} <rest:opts>`, clear);
  }

  // ------------------------------------------------------------------ RIPng
  const ripOf = (o: IosConfig, name: string): Rip6Process | string => {
    o.rip6 = o.rip6 ?? [];
    if (o.rip6.length && o.rip6[0].name !== name) return `% PacketShala runs one RIPng process per device; "${o.rip6[0].name}" already exists (remove it with "no ipv6 router rip ${o.rip6[0].name}").`;
    if (!o.rip6.length) o.rip6.push({ name });
    return o.rip6[0];
  };
  conf('ipv6 router rip <word:n>', (o, a, c) => {
    if (!o.ipv6Routing) return NOT_ON;
    const p = ripOf(o, str(a, 'n'));
    if (typeof p === 'string') return p;
    c.s.setMode('rip6');
  });
  conf('no ipv6 router rip <word:n>', (o, a, c) => {
    o.rip6 = (o.rip6 ?? []).filter((p) => p.name !== str(a, 'n'));
    for (const i of c.d.interfaces) if (i.rip6) {
      delete i.rip6[str(a, 'n')];
      i.rip6 = none(i.rip6);
    }
  });
  const rip = (pattern: string, f: (p: Rip6Process, a: Args) => string | void) => inProc('rip', 'rip6', pattern, f);
  rip('distance <num:d:1-254>', (p, a) => void (p.distance = Number(a.d)));
  rip('no distance [<num:d:1-254>]', (p) => void delete p.distance);
  rip('maximum-paths <num:n:1-64>', (p, a) => void (p.maxPaths = Number(a.n)));
  rip('no maximum-paths [<num:n:1-64>]', (p) => void delete p.maxPaths);
  rip('split-horizon', (p) => void delete p.noSplit);
  rip('no split-horizon', (p) => void (p.noSplit = true));
  rip('poison-reverse', (p) => void (p.poison = true));
  rip('no poison-reverse', (p) => void delete p.poison);
  rip('redistribute metric {transparent}', () => {});
  rip('redistribute metric <num:m:1-16>', (p, a) => void (p.defaultMetric = Number(a.m)));
  rip('no redistribute metric [<word:m>]', (p) => void delete p.defaultMetric);
  const ripIf = (pattern: string, f: (x: NonNullable<Iface['rip6']>[string], a: Args) => string | void) =>
    face(pattern, (i, a, c) => {
      if (!ios(c).ipv6Routing) return NOT_ON;
      const n = str(a, 'n');
      const p = ripOf(ios(c), n);
      if (typeof p === 'string') return p;
      i.rip6 = i.rip6 ?? {};
      const e = f((i.rip6[n] = i.rip6[n] ?? {}), a);
      if (!Object.keys(i.rip6[n]).length) delete i.rip6[n];
      i.rip6 = none(i.rip6);
      return e;
    });
  ripIf('ipv6 rip <word:n> enable', (x) => void (x.on = true));
  ripIf('no ipv6 rip <word:n> enable', (x) => void delete x.on);
  ripIf('ipv6 rip <word:n> default-information {originate|only}:k [metric] [<num:m:1-15>]', (x, a) => void (x.def = str(a, 'k') as 'originate'));
  ripIf('no ipv6 rip <word:n> default-information [{originate|only}:k]', (x) => void delete x.def);
  ripIf('ipv6 rip <word:n> metric-offset <num:m:1-16>', (x, a) => void (x.offset = Number(a.m)));
  ripIf('no ipv6 rip <word:n> metric-offset', (x) => void delete x.offset);
  ripIf('ipv6 rip <word:n> summary-address <word:p>', (x, a) => {
    const p = norm(str(a, 'p'));
    if (!p) return BAD_PREFIX;
    x.sums = [...(x.sums ?? []).filter((y) => y !== p), p];
  });
  ripIf('no ipv6 rip <word:n> summary-address <word:p>', (x, a) => void (x.sums = (x.sums ?? []).filter((y) => y !== norm(str(a, 'p')))));
  face('no ipv6 rip <word:n>', (i, a) => {
    if (i.rip6) delete i.rip6[str(a, 'n')];
    i.rip6 = none(i.rip6);
  });

  // ------------------------------------------------------------------ EIGRP
  conf('ipv6 router eigrp <num:asn:1-65535>', (o, a, c) => {
    if (!o.ipv6Routing) return NOT_ON;
    o.eigrp6 = o.eigrp6 ?? [];
    const asn = Number(a.asn);
    if (o.eigrp6.length && o.eigrp6[0].asn !== asn) return `% PacketShala runs one EIGRP process for IPv6 per device; "ipv6 router eigrp ${o.eigrp6[0].asn}" already exists.`;
    if (!o.eigrp6.length) o.eigrp6.push({ asn, passive: [] });
    c.s.setMode('eigrp6');
  });
  conf('no ipv6 router eigrp <num:asn:1-65535>', (o, a, c) => {
    o.eigrp6 = (o.eigrp6 ?? []).filter((p) => p.asn !== Number(a.asn));
    for (const i of c.d.interfaces) if (i.eigrp6 === Number(a.asn)) delete i.eigrp6;
  });
  const eigrp = (pattern: string, f: (p: Eigrp6Process, a: Args, c: CliCtx) => string | void) => inProc('eigrp', 'eigrp6', pattern, f);
  for (const w of ['', 'eigrp ']) {
    eigrp(`${w}router-id <ip:rid>`, (p, a) => void (p.routerId = str(a, 'rid')));
    eigrp(`no ${w}router-id [<ip:rid>]`, (p) => void delete p.routerId);
  }
  eigrp('shutdown', (p) => void (p.shutdown = true));
  eigrp('no shutdown', (p) => void delete p.shutdown);
  eigrp('metric weights <num:tos:0-8> <num:k1:0-255> <num:k2:0-255> <num:k3:0-255> <num:k4:0-255> <num:k5:0-255>', (p, a) => {
    const k = ['k1', 'k2', 'k3', 'k4', 'k5'].map((x) => Number(a[x])) as [number, number, number, number, number];
    if (k.join() === '1,0,1,0,0') delete p.weights;
    else p.weights = k;
  });
  eigrp('no metric weights [<rest:x>]', (p) => void delete p.weights);
  eigrp('variance <num:v:1-128>', (p, a) => void (p.variance = Number(a.v)));
  eigrp('no variance [<num:v:1-128>]', (p) => void delete p.variance);
  eigrp('maximum-paths <num:n:1-32>', (p, a) => void (p.maxPaths = Number(a.n)));
  eigrp('no maximum-paths [<num:n:1-32>]', (p) => void delete p.maxPaths);
  eigrp('distance eigrp <num:internal:1-255> <num:external:1-255>', (p, a) => void (p.distance = [Number(a.internal), Number(a.external)]));
  eigrp('no distance eigrp [<rest:x>]', (p) => void delete p.distance);
  eigrp('default-metric <num:bandwidth:1-4294967295> <num:delay:0-4294967295> <num:reliability:0-255> <num:load:1-255> <num:mtu:1-65535>', (p, a) => void (p.defaultMetric = [a.bandwidth, a.delay, a.reliability, a.load, a.mtu].map(Number) as EigrpSeed));
  eigrp('no default-metric [<rest:x>]', (p) => void delete p.defaultMetric);
  eigrp('eigrp stub', (p) => void (p.stub = ['connected', 'summary']));
  eigrp('eigrp stub <rest:w>', (p, a) => {
    const list = ['receive-only', 'connected', 'static', 'summary', 'redistributed'];
    const w = str(a, 'w').split(/\s+/).map((x) => word(x, list));
    if (w.some((x) => !x) || (w.includes('receive-only') && w.length > 1)) return INVALID;
    p.stub = list.filter((x) => w.includes(x));
  });
  eigrp('no eigrp stub [<rest:w>]', (p) => void delete p.stub);
  for (const w of ['', 'eigrp ']) {
    eigrp(`${w}log-neighbor-changes`, (p) => void delete p.noLog);
    eigrp(`no ${w}log-neighbor-changes`, (p) => void (p.noLog = true));
  }
  eigrp('passive-interface default', (p) => void Object.assign(p, { passiveDefault: true, passive: [] }));
  eigrp('no passive-interface default', (p) => void Object.assign(p, { passiveDefault: undefined, passive: [] }));
  for (const no of [false, true])
    eigrp(`${no ? 'no ' : ''}passive-interface <if:if>`, (p, a, c) => {
      const i = findIface(c.d, str(a, 'if'));
      if (!i) return '% Invalid interface';
      p.passive = p.passive.filter((x) => x !== i.name);
      if (no === !!p.passiveDefault) p.passive.push(i.name);
    });
  face('ipv6 eigrp <num:as:1-65535>', (i, a, c) => {
    if (!ios(c).ipv6Routing) return NOT_ON;
    const o = ios(c);
    o.eigrp6 = o.eigrp6 ?? [];
    if (!o.eigrp6.length) o.eigrp6.push({ asn: Number(a.as), passive: [] });
    i.eigrp6 = Number(a.as);
  });
  face('no ipv6 eigrp [<num:as:1-65535>]', (i) => void delete i.eigrp6);
  for (const [w, f] of [['hello-interval', 'eigrp6Hello'], ['hold-time', 'eigrp6Hold']] as const) {
    face(`ipv6 ${w} eigrp <num:as:1-65535> <num:sec:1-65535>`, (i, a) => void (i[f] = { ...i[f], [Number(a.as)]: Number(a.sec) }));
    face(`no ipv6 ${w} eigrp <num:as:1-65535> [<num:sec:1-65535>]`, (i, a) => {
      if (i[f]) delete i[f]![Number(a.as)];
      i[f] = none(i[f]);
    });
  }
  face('ipv6 summary-address eigrp <num:as:1-65535> <word:p> [<num:ad:1-255>]', (i, a) => {
    const p = norm(str(a, 'p'));
    if (!p) return BAD_PREFIX;
    i.eigrp6Summary = [...(i.eigrp6Summary ?? []).filter((x) => !(x.asn === Number(a.as) && x.prefix === p)), { asn: Number(a.as), prefix: p, ...(a.ad ? { ad: Number(a.ad) } : {}) }];
  });
  face('no ipv6 summary-address eigrp <num:as:1-65535> <word:p> [<num:ad:1-255>]', (i, a) => void (i.eigrp6Summary = (i.eigrp6Summary ?? []).filter((x) => !(x.asn === Number(a.as) && x.prefix === norm(str(a, 'p'))))));

  // ------------------------------------------------------------------ OSPFv3
  const ospf = (pattern: string, f: (p: Ospf6Process, a: Args, c: CliCtx) => string | void) => inProc('ospf', 'router6', pattern, f);
  const area = (pattern: string, f: (x: OspfArea, a: Args) => string | void) =>
    ospf(pattern, (p, a) => {
      const t = str(a, 'a');
      const id = /^\d+$/.test(t) ? Number(t) : isIp(t) ? ipToInt(t) : null;
      if (id === null) return INVALID;
      p.areas = p.areas ?? [];
      let x = p.areas.find((y) => y.id === id);
      if (!x) p.areas.push((x = { id }));
      const e = f(x, a);
      p.areas = p.areas.filter((y) => y.type || y.defaultCost !== undefined || y.ranges?.length || y.vlinks?.length);
      if (!p.areas.length) delete p.areas;
      return e;
    });
  area('area <word:a> stub [no-summary]', (x, a) => {
    if (x.id === 0) return '% OSPFv3: Backbone can not be configured as stub area';
    if (x.type === 'nssa') return '% OSPFv3: Area cannot be a stub as it has been configured as NSSA';
    x.type = 'stub';
    x.noSummary = has(a, 'no-summary') || undefined;
  });
  area('no area <word:a> stub [no-summary]', (x, a) => {
    if (has(a, 'no-summary')) x.noSummary = undefined;
    else if (x.type === 'stub') x.type = x.noSummary = x.defaultCost = undefined;
  });
  const nssa = (x: OspfArea, a: Args): string | void => {
    if (x.id === 0) return '% OSPFv3: Backbone can not be configured as NSSA area';
    if (x.type === 'stub') return '% OSPFv3: Area cannot be NSSA as it has been configured as a stub area';
    x.type = 'nssa';
    for (const t of (str(a, 'opts') ?? '').split(/\s+/).filter(Boolean)) {
      const k = word(t, ['no-summary', 'default-information-originate', 'no-redistribution']);
      if (k === 'no-summary') x.noSummary = true;
      else if (k === 'default-information-originate') x.nssaDefault = true;
      else if (!k) return INVALID;
    }
  };
  area('area <word:a> nssa', nssa);
  area('area <word:a> nssa <rest:opts>', nssa);
  area('no area <word:a> nssa [no-summary]', (x, a) => {
    if (has(a, 'no-summary')) x.noSummary = undefined;
    else if (x.type === 'nssa') x.type = x.noSummary = x.nssaDefault = x.defaultCost = undefined;
  });
  area('area <word:a> default-cost <num:cost:0-16777215>', (x, a) => void (x.defaultCost = Number(a.cost)));
  area('no area <word:a> default-cost [<num:cost:0-16777215>]', (x) => void (x.defaultCost = undefined));
  const range = (x: OspfArea, a: Args, more: { notAdvertise?: boolean; cost?: number } = {}): string | void => {
    const p = norm(str(a, 'p'));
    if (!p) return BAD_PREFIX;
    const [ip, mask] = p.split('/');
    x.ranges = [...(x.ranges ?? []).filter((r) => !(r.ip === ip && r.mask === mask)), { ip, mask, ...more }];
  };
  area('area <word:a> range <word:p> [advertise]', (x, a) => range(x, a));
  area('area <word:a> range <word:p> not-advertise', (x, a) => range(x, a, { notAdvertise: true }));
  area('area <word:a> range <word:p> cost <num:cost:0-16777215>', (x, a) => range(x, a, { cost: Number(a.cost) }));
  area('no area <word:a> range <word:p>', (x, a) => void (x.ranges = (x.ranges ?? []).filter((r) => `${r.ip}/${r.mask}` !== norm(str(a, 'p')))));
  area('area <word:a> virtual-link <ip:rid>', (x, a) => {
    if (x.id === 0) return '% OSPFv3: Virtual link through the backbone area is not possible';
    if (!x.vlinks?.some((v) => v.rid === str(a, 'rid'))) x.vlinks = [...(x.vlinks ?? []), { rid: str(a, 'rid') }];
  });
  area('no area <word:a> virtual-link <ip:rid>', (x, a) => void (x.vlinks = (x.vlinks ?? []).filter((v) => v.rid !== str(a, 'rid'))));
  ospf('summary-prefix <word:p> [not-advertise]', (p, a) => {
    const n = norm(str(a, 'p'));
    if (!n) return BAD_PREFIX;
    const [ip, mask] = n.split('/');
    p.summaries = [...(p.summaries ?? []).filter((s) => !(s.ip === ip && s.mask === mask)), { ip, mask, ...(has(a, 'not-advertise') ? { notAdvertise: true } : {}) }];
  });
  ospf('no summary-prefix <word:p>', (p, a) => void (p.summaries = (p.summaries ?? []).filter((s) => `${s.ip}/${s.mask}` !== norm(str(a, 'p')))));
  for (const w of ['default-metric', 'redistribute metric']) {
    ospf(`${w} <num:m:0-16777214>`, (p, a) => void (p.defaultMetric = Number(a.m)));
    ospf(`no ${w} [<num:m:0-16777214>]`, (p) => void delete p.defaultMetric);
  }
  ospf('distance <num:d:1-254>', (p, a) => void (p.distance = { intra: Number(a.d), inter: Number(a.d), ext: Number(a.d) }));
  ospf('distance ospf <rest:opts>', (p, a) => {
    const t = str(a, 'opts').split(/\s+/);
    const d: NonNullable<Ospf6Process['distance']> = { ...p.distance };
    while (t.length) {
      const k = word(t.shift(), ['external', 'inter-area', 'intra-area']);
      const n = Number(t.shift());
      if (!k || !(n >= 1 && n <= 254)) return INVALID;
      d[k === 'external' ? 'ext' : k === 'inter-area' ? 'inter' : 'intra'] = n;
    }
    p.distance = d;
  });
  ospf('no distance [<rest:x>]', (p) => void delete p.distance);
  ospf('maximum-paths <num:n:1-64>', (p, a) => void (p.maxPaths = Number(a.n)));
  ospf('no maximum-paths [<num:n:1-64>]', (p) => void delete p.maxPaths);
  ospf('auto-cost reference-bandwidth <num:mbps:1-4294967>', (p, a) => {
    p.refBw = Number(a.mbps);
    return '% OSPFv3: Reference bandwidth is changed.\n        Please ensure reference bandwidth is consistent across all routers.';
  });
  ospf('no auto-cost [reference-bandwidth] [<num:mbps:1-4294967>]', (p) => void delete p.refBw);
  ospf('log-adjacency-changes [detail]', (p, a) => {
    delete p.noLog;
    p.logDetail = has(a, 'detail') || undefined;
  });
  ospf('no log-adjacency-changes [detail]', (p) => void (p.noLog = true));
  ospf('shutdown', (p) => void (p.shutdown = true));
  ospf('no shutdown', (p) => void delete p.shutdown);
  ospf('default-information originate <rest:opts>', (p, a) => {
    const t = str(a, 'opts').split(/\s+/);
    const x: Partial<Ospf6Process> = { defaultOriginate: true, defaultAlways: false, defaultOriginateMetric: undefined, defaultOriginateType: undefined };
    while (t.length) {
      const k = word(t.shift(), ['always', 'metric', 'metric-type']);
      const n = k && k !== 'always' ? Number(t.shift()) : 0;
      if (!k || !Number.isFinite(n)) return INVALID;
      if (k === 'always') x.defaultAlways = true;
      else if (k === 'metric') x.defaultOriginateMetric = n;
      else x.defaultOriginateType = n === 1 ? 1 : 2;
    }
    Object.assign(p, x);
  });
  const join = (i: Iface, a: Args, c: CliCtx): string | void => {
    const o = ios(c);
    if (!o.ipv6Routing) return NOT_ON;
    o.ospf6 = o.ospf6 ?? [];
    if (!o.ospf6.length) o.ospf6.push({ pid: Number(a.pid), passive: [] });
    i.ospf6 = { pid: o.ospf6[0].pid, area: a.area !== undefined ? Number(a.area) : ipToInt(str(a, 'areaip')), ...(Number(a.inst) ? { inst: Number(a.inst) } : {}) };
  };
  for (const x of ['<num:area:0-4294967295>', '<ip:areaip>']) {
    if (x.startsWith('<ip')) {
      face(`ipv6 ospf <num:pid:1-65535> area ${x}`, join);
      face(`no ipv6 ospf <num:pid:1-65535> area ${x}`, (i) => void delete i.ospf6);
    }
    face(`ipv6 ospf <num:pid:1-65535> area ${x} instance <num:inst:0-255>`, join);
    face(`no ipv6 ospf <num:pid:1-65535> area ${x} instance <num:inst:0-255>`, (i) => void delete i.ospf6);
  }
  face('ipv6 ospf network {broadcast|point-to-point}:t', (i, a) => void (i.ospf6Network = str(a, 't') as 'broadcast'));
  face('no ipv6 ospf network [{broadcast|point-to-point}]', (i) => void delete i.ospf6Network);
  face('ipv6 ospf mtu-ignore', (i) => void (i.ospf6MtuIgnore = true));
  face('no ipv6 ospf mtu-ignore', (i) => void delete i.ospf6MtuIgnore);
  for (const [w, f] of [['cost', 'ospf6Cost'], ['priority', 'ospf6Priority'], ['hello-interval', 'ospf6Hello'], ['dead-interval', 'ospf6Dead']] as const) face(`no ipv6 ospf ${w} <num:n:0-65535>`, (i) => void delete i[f]);

  // ------------------------------------------------------------------ prefixes, names, neighbours
  conf('ipv6 general-prefix <word:n> <word:p>', (o, a) => {
    const p = norm(str(a, 'p'));
    if (!p) return BAD_PREFIX;
    (o.genPrefix = o.genPrefix ?? {})[str(a, 'n')] = p;
  });
  conf('ipv6 general-prefix <word:n> 6to4 <if:if>', (o, a, c) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return '% Invalid interface';
    (o.genPrefix = o.genPrefix ?? {})[str(a, 'n')] = `6to4 ${i.name}`;
  });
  conf('no ipv6 general-prefix <word:n> [<rest:p>]', (o, a) => {
    if (o.genPrefix) delete o.genPrefix[str(a, 'n')];
    o.genPrefix = none(o.genPrefix);
  });
  conf('ipv6 local pool <word:n> <word:p> <num:len:1-128>', (o, a) => {
    const p = norm(str(a, 'p'));
    if (!p) return BAD_PREFIX;
    if (Number(a.len) < Number(p.split('/')[1])) return `% The prefixes of the pool (/${a.len}) must be longer than the pool itself (${p})`;
    o.prefixPools = [...(o.prefixPools ?? []).filter((x) => x.name !== str(a, 'n')), { name: str(a, 'n'), prefix: p, len: Number(a.len) }];
  });
  conf('no ipv6 local pool <word:n> [<rest:p>]', (o, a) => void (o.prefixPools = (o.prefixPools ?? []).filter((x) => x.name !== str(a, 'n'))));
  conf('ipv6 host <word:n> <rest:x>', (o, a) => {
    const t = str(a, 'x').split(/\s+/);
    if (/^\d+$/.test(t[0])) t.shift(); // Telnet port
    const l = t.map(parse6);
    if (!l.length || l.some((x) => x === null)) return '% Invalid IPv6 address';
    (o.hosts6 = o.hosts6 ?? {})[str(a, 'n').toLowerCase()] = l.map((x) => fmt6(x!));
  });
  conf('no ipv6 host <word:n> [<rest:x>]', (o, a) => {
    if (o.hosts6) delete o.hosts6[str(a, 'n').toLowerCase()];
    o.hosts6 = none(o.hosts6);
  });
  conf('ipv6 neighbor <word:ip> <if:if> <mac:mac>', (o, a, c) => {
    const [n, i] = [parse6(str(a, 'ip')), findIface(c.d, str(a, 'if'))];
    if (n === null) return '% Invalid IPv6 address';
    if (!i) return '% Invalid interface';
    o.nd6 = [...(o.nd6 ?? []).filter((x) => x.ip !== fmt6(n)), { ip: fmt6(n), iface: i.name, mac: str(a, 'mac') }];
    c.d.runtime.nd = (c.d.runtime.nd ?? []).filter((x) => x.ip !== fmt6(n));
  });
  conf('no ipv6 neighbor <word:ip> <if:if> [<mac:mac>]', (o, a) => void (o.nd6 = (o.nd6 ?? []).filter((x) => parse6(x.ip) !== parse6(str(a, 'ip')))));
  // "ipv6 address ISP ::1:0:0:0:1/64": the start comes from the general prefix
  const gp = (a: Args): string | null => {
    const x = parseCidr6(str(a, 'rest'));
    return x ? `${str(a, 'gp')} ${fmt6(x.addr)}/${x.len}` : null;
  };
  face('ipv6 address <word:gp> <word:rest>', (i, a) => {
    const l = gp(a);
    if (!l || str(a, 'gp').includes(':')) return '% Invalid IPv6 address - use 2001:DB8:1::1/64, or the name of a general prefix and the rest: ISP ::1:0:0:0:1/64';
    i.ipv6Gp = [...(i.ipv6Gp ?? []).filter((x) => x !== l), l];
  });
  face('no ipv6 address <word:gp> <word:rest>', (i, a) => void (i.ipv6Gp = (i.ipv6Gp ?? []).filter((x) => x !== gp(a))));
  face('no ipv6 address <word:a> {eui-64|link-local}', (i, a) => {
    const n = parse6(str(a, 'a').split('/')[0]);
    i.ipv6 = (i.ipv6 ?? []).filter((x) => parse6(x.split(/[/ ]/)[0]) !== n);
  });
  face('ipv6 address dhcp [rapid-commit]', (i) => void (i.ipv6Dhcp = true));
  face('no ipv6 address dhcp [rapid-commit]', (i) => void delete i.ipv6Dhcp);
  face('ipv6 address autoconfig default', (i) => void Object.assign(i, { ipv6Autoconfig: true, ipv6AutoDef: true }));
  face('no ipv6 address autoconfig default', (i) => {
    i.ipv6Autoconfig = false;
    delete i.ipv6AutoDef;
  });
  face('ipv6 dhcp client pd <word:n> [rapid-commit]', (i, a) => void (i.dhcp6Pd = str(a, 'n')));
  face('no ipv6 dhcp client pd [<word:n>]', (i) => void delete i.dhcp6Pd);
  face('ipv6 mtu <num:m:1280-10000>', (i, a) => void (i.ipv6Mtu = Number(a.m)));
  face('no ipv6 mtu [<num:m:1280-10000>]', (i) => void delete i.ipv6Mtu);
  face('ipv6 nd ra suppress [all]', (i) => void (i.ndSuppress = true));
  face('no ipv6 nd ra suppress [all]', (i) => void delete i.ndSuppress);
  const pool = (pattern: string, f: (p: NonNullable<IosConfig['dhcp6Pools']>[number], a: Args) => string | void) =>
    cmd('dhcp6', pattern, (c, a) => {
      const p = ios(c).dhcp6Pools?.find((x) => x.name === c.s.sub);
      const e = p && f(p, a);
      if (e) c.out.push(e);
      bump(c);
    });
  const life = '[lifetime] [<rest:life>]';
  pool(`prefix-delegation pool <word:n> ${life}`, (p, a) => void (p.pdPool = str(a, 'n')));
  pool(`no prefix-delegation pool <word:n> ${life}`, (p) => void delete p.pdPool);
  pool('prefix-delegation <word:p> <word:duid> [<rest:life>]', (p, a) => {
    const n = norm(str(a, 'p'));
    if (!n) return BAD_PREFIX;
    p.pd = [...(p.pd ?? []).filter((x) => x.duid !== str(a, 'duid')), { prefix: n, duid: str(a, 'duid') }];
  });
  pool('no prefix-delegation <word:p> <word:duid> [<rest:life>]', (p, a) => void (p.pd = (p.pd ?? []).filter((x) => x.duid !== str(a, 'duid'))));

  registerShow(cmd);
}

// ---------------------------------------------------------------------------
// show
// ---------------------------------------------------------------------------
function registerShow(cmd: Reg) {
  const show = (pattern: string, f: (c: CliCtx, a: Args) => string | void) => cmd(EXEC, `show ipv6 ${pattern}`, (c, a) => {
    const t = f(c, a);
    if (t) c.out.push(t);
  }, { devs: RT });
  // ---- RIPng
  const ripOf = (c: CliCtx, a: Args) => {
    const r = getState6(c.topo).rip.get(c.d.id);
    return r && (a.n === undefined || str(a, 'n') === r.name) ? r : undefined;
  };
  const ripAll = (c: CliCtx, a: Args): string | void => {
    const r = ripOf(c, a);
    const p = rip6Proc(c.d);
    if (!r || !p) return;
    const n = Math.floor((netTime(c.topo) - (c.d.runtime.boot ?? 0)) / 30000);
    const L = [`RIP process "${p.name}", port 521, multicast-group FF02::9, pid 250`, `     Administrative distance is ${p.distance ?? 120}. Maximum paths is ${p.maxPaths ?? 16}`, '     Updates every 30 seconds, expire after 180', '     Holddown lasts 0 seconds, garbage collect after 120', `     Split horizon is ${p.noSplit ? 'off' : 'on'}; poison reverse is ${p.poison ? 'on' : 'off'}`, `     Default routes are ${r.ifaces.some((i) => i.def) ? 'generated' : 'not generated'}`, `     Periodic updates ${n}, trigger updates ${r.db.length}`, '  Interfaces:', ...r.ifaces.map((i) => `    ${i.iface}`), '  Redistribution:', ...redistText(p.redist)];
    return [...L, ...r.problems.map((x) => `! ${x}`)].join('\n');
  };
  const ripDb = (c: CliCtx, a: Args): string | void => {
    const r = ripOf(c, a);
    if (!r) return;
    const rib = getState6(c.topo).routes.get(c.d.id) ?? [];
    const L = [`RIP process "${r.name}", local RIB`];
    for (const e of r.db) {
      const used = rib.some((x) => x.code === 'R' && `${fmt6(x.prefix)}/${x.len}` === e.k);
      L.push(` ${e.k}, metric ${e.metric}${used ? ', installed' : ''}`);
      if (e.connected) L.push(`     ${e.connected}`);
      else if (e.redist) L.push(`     redistributed from ${e.redist}`);
      for (const v of e.via) L.push(`     ${v.iface}/${v.ip}, expires in ${180 - sinceLast(c.topo, c.d, 30, v.ip)} secs`);
    }
    return [...L, ...r.problems.map((x) => `! ${x}`)].join('\n');
  };
  show('rip', ripAll);
  show('rip <word:n>', ripAll);
  show('rip database', ripDb);
  show('rip <word:n> database', ripDb);
  const hops = (c: CliCtx, a: Args): string | void => {
    const r = ripOf(c, a);
    if (r) return [`RIP process "${r.name}", Next Hops`, ...r.nbrs.map((n) => `  ${n.ip}/${n.iface} [${r.db.filter((e) => e.via.some((v) => v.ip === n.ip)).length} paths]`)].join('\n');
  };
  show('rip next-hops', hops);
  show('rip <word:n> next-hops', hops);

  // ---- EIGRP
  const e6 = (pattern: string, f: (c: CliCtx, a: Args, e: NonNullable<ReturnType<typeof eigrpOf>>) => string | void) =>
    show(`eigrp ${pattern}`, (c, a) => {
      const e = eigrpOf(c);
      if (!e) return '% EIGRP for IPv6 is not configured on this device';
      if (a.as === undefined || Number(a.as) === e.asn) return f(c, a, e);
    });
  const eigrpOf = (c: CliCtx) => getState6(c.topo).eigrp.get(c.d.id);
  const only = (c: CliCtx, a: Args) => (a.if ? findIface(c.d, str(a, 'if'))?.name ?? '-' : undefined);
  for (const as of ['', '<num:as:1-65535> ']) {
    for (const f of ['', '<if:if> '])
      for (const det of ['', 'detail']) {
        e6(`neighbors ${as}${f}${det}`.trim(), (c, a, e) => neighbors(c, e, only(c, a), !!det, 6));
        e6(`interfaces ${as}${f}${det}`.trim(), (c, a, e) => interfaces(c, e, only(c, a), !!det, 6));
      }
    e6(`topology ${as}`.trim(), (c, _a, e) => topology(c, e, false, 6));
    e6(`topology ${as}all-links`, (c, _a, e) => topology(c, e, true, 6));
    e6(`topology ${as}<word:p>`, (_c, a, e) => {
      const p = norm(str(a, 'p'));
      const t = p && e.topo.find((x) => `${x.prefix}/${x.mask}` === p);
      return t ? topoEntryText(e, t, 6) : `EIGRP-IPv6 Topology Entry for AS(${e.asn})/ID(${e.rid ?? '0.0.0.0'})\n%Entry ${p ?? str(a, 'p')} not in topology table`;
    });
    e6(`traffic ${as}`.trim(), (c, _a, e) => {
      const up = (netTime(c.topo) - (c.d.runtime.boot ?? 0)) / 1000;
      const every = (i: string) => findIface(c.d, i)?.eigrp6Hello?.[e.asn] ?? eigrpHello(c.d, -1, i);
      const sent = e.ifaces.filter((x) => !x.passive).reduce((n, x) => n + Math.floor(up / every(x.iface)) + 1, 0);
      const got = e.nbrs.reduce((n, x) => n + Math.floor(up / every(x.iface)) + 1, 0);
      const u = e.nbrs.length * 3;
      return [`EIGRP-IPv6 Traffic Statistics for AS(${e.asn})`, `  Hellos sent/received: ${sent}/${got}`, `  Updates sent/received: ${u}/${u}`, '  Queries sent/received: 0/0', '  Replies sent/received: 0/0', `  Acks sent/received: ${u - e.nbrs.length}/${u - e.nbrs.length}`, '  SIA-Queries sent/received: 0/0', '  SIA-Replies sent/received: 0/0'].join('\n');
    });
  }

  // ---- OSPFv3: the process and the area may be left out
  for (const pre of ['', '<num:pid:1-65535> ', '<num:pid:1-65535> <num:area:0-4294967295> ', '<num:pid:1-65535> <ip:areaip> ']) {
    const o6 = (tail: string, f: (c: CliCtx, a: Args, area?: number) => string | void) =>
      show(`ospf ${pre}${tail}`.trim(), (c, a) => {
        const od = getState6(c.topo).ospf.get(c.d.id);
        if (!od) return '% OSPFv3 is not configured on this device';
        if (a.pid !== undefined && od.pid !== Number(a.pid)) return `%OSPFv3: No router process ${a.pid}`;
        const area = a.area !== undefined ? Number(a.area) : a.areaip ? ipToInt(str(a, 'areaip')) : undefined;
        if (area !== undefined && !od.ifaces.some((i) => i.area === area)) return `%OSPFv3: Area ${area} is not configured on this router`;
        return f(c, a, area);
      });
    const nbrs = (c: CliCtx, a: Args, area?: number) => {
      const od = getState6(c.topo).ospf.get(c.d.id)!;
      const n = only(c, a);
      return od.nbrs.filter((x) => (!n || x.iface === n) && (area === undefined || od.ifaces.find((i) => i.iface === x.iface)?.area === area));
    };
    if (!pre.includes('area')) {
      o6('', (c) => showOspf6(c.topo, c.d));
      o6('border-routers', (c) => showBorder6(c.topo, c.d));
      o6('virtual-links', (c) => showVlinks6(c.topo, c.d));
    }
    for (const w of ['neighbor', 'neighbors']) {
      if (w === 'neighbors' && pre.includes('area')) continue;
      for (const f of ['', ' <if:if>']) {
        o6(`${w}${f}`, (c, a, area) => showNbr6(c.topo, c.d, nbrs(c, a, area)));
        o6(`${w}${f} detail`, (c, a, area) => nbrDetail6(c.topo, c.d, nbrs(c, a, area)));
      }
    }
    o6('interface', (c, _a, area) => showIf6(c.topo, c.d, undefined, area));
    o6('interface <if:if>', (c, a, area) => showIf6(c.topo, c.d, only(c, a), area) || '%OSPFv3: OSPF not enabled on this interface');
    o6('interface brief', (c, _a, area) => showIfBrief6(c.topo, c.d, area));
    o6('database', (c, _a, area) => showDb6(c.topo, c.d, area));
  }

  // ---- the rest
  show('protocols', (c) => protocols6(c.topo, c.d));
  show('mtu', (c) => {
    const l = Object.entries(c.d.runtime.pmtu ?? {});
    return ['MTU     Since         Source Address                          Destination Address', ...l.map(([dst, x]) => `${pad(x.mtu, 8)}${pad(hms(Math.floor((netTime(c.topo) - x.t) / 1000)), 14)}${pad('::', 40)}${dst}`)].join('\n');
  });
  show('general-prefix', (c) => {
    const s6 = getState6(c.topo);
    const L: string[] = [];
    for (const [k, g] of s6.gp) {
      const [dev, name] = k.split('|');
      if (dev !== c.d.id) continue;
      L.push(`IPv6 Prefix ${name}, acquired via ${g.from === 'dhcp' ? 'DHCP PD' : g.from === '6to4' ? '6to4' : 'Manual configuration'}`, `  ${fmt6(g.prefix)}/${g.len} Valid lifetime ${g.from === 'dhcp' ? '2592000, preferred lifetime 604800' : 'infinite, preferred lifetime infinite'}`);
      for (const i of c.d.interfaces) if (i.ipv6Gp?.some((x) => x.startsWith(`${name} `))) L.push(`   ${i.name} (Address command)`);
    }
    for (const i of c.d.interfaces) if (i.dhcp6Pd && s6.pdFail.has(key(c.d.id, i.name))) L.push(`! PacketShala: ${i.dhcp6Pd} on ${i.name}: ${s6.pdFail.get(key(c.d.id, i.name))}`);
    return L.join('\n');
  });
  show('local pool [<word:n>]', (c, a) => {
    const used = getState6(c.topo).pd.filter((x) => x.server === c.d.id);
    const L = ['Pool                  Prefix                                       Free  In use'];
    for (const p of ios(c).prefixPools ?? []) {
      if (a.n && p.name !== str(a, 'n')) continue;
      const n = used.filter((x) => c.d.ios!.dhcp6Pools?.some((y) => y.name === x.pool && y.pdPool === p.name)).length;
      const all = 2 ** Math.min(30, p.len - Number(p.prefix.split('/')[1]));
      L.push(`${pad(p.name, 22)}${pad(p.prefix, 45)}${String(all - n).padStart(4)}${String(n).padStart(8)}`);
    }
    return L.join('\n');
  });
}

const redistText = (l: Redist[] | undefined): string[] => (l?.length ? l.map((r) => `    Redistributing protocol ${r.from}${r.id ? ' ' + r.id : ''}${r.name ? ' ' + r.name : ''}${r.metric !== undefined ? ` with metric ${r.metric}` : ''}${r.own ? ' include-connected' : ''}`) : ['    None']);

const idOf = (d: Device, ifn: string) => d.interfaces.findIndex((x) => x.name === ifn) + 1;

export function showNbr6(topo: Topology, d: Device, list?: Ospf6Nbr[]): string {
  const o = getState6(topo).ospf.get(d.id);
  if (!o) return '% OSPFv3 is not configured on this device';
  const L = [`            OSPFv3 Router with ID (${o.rid ?? '0.0.0.0'}) (Process ID ${o.pid})`, '', 'Neighbor ID     Pri   State           Dead Time   Interface ID    Interface'];
  for (const n of list ?? o.nbrs) {
    const oi = o.ifaces.find((x) => x.iface === n.iface)!;
    L.push(`${pad(n.rid, 16)}${pad(oi.serial ? 0 : n.prio, 6)}${pad(n.state, 16)}${pad(hms(holdLeft(topo, d, oi.dead, oi.hello, n.ip)), 12)}${pad(idOf(topo.devices[n.dev], n.peerIface), 16)}${n.iface}`);
  }
  for (const p of o.problems) L.push(`! ${p}`);
  return L.join('\n');
}
function nbrDetail6(topo: Topology, d: Device, list: Ospf6Nbr[]): string {
  const o = getState6(topo).ospf.get(d.id)!;
  const L = [`            OSPFv3 Router with ID (${o.rid ?? '0.0.0.0'}) (Process ID ${o.pid})`, ''];
  for (const n of list) {
    const oi = o.ifaces.find((x) => x.iface === n.iface)!;
    const st = n.state.split('/')[0];
    L.push(` Neighbor ${n.rid}`, `    In the area ${oi.area} via interface ${n.iface}`, `    Neighbor: interface-id ${idOf(topo.devices[n.dev], n.peerIface)}, link-local address ${n.ip}`, `    Neighbor priority is ${oi.serial ? 0 : n.prio}, State is ${st}, ${st === 'FULL' ? 6 : st === '2WAY' ? 2 : 3} state changes`, ...(oi.serial ? [] : [`    DR is ${oi.dr ?? '0.0.0.0'} BDR is ${oi.bdr ?? '0.0.0.0'}`]), '    Options is 0x000013 in Hello (V6-Bit, E-Bit, R-bit)', '    Options is 0x000013 in DBD (V6-Bit, E-Bit, R-bit)', `    Dead timer due in ${hms(holdLeft(topo, d, oi.dead, oi.hello, n.ip))}`, `    Neighbor is up for ${nbrAge(topo, d, `ospf6|${n.iface}|${n.rid}`)}`, '    Index 1/1/1, retransmission queue length 0, number of retransmission 0');
  }
  return L.join('\n');
}
function showIf6(topo: Topology, d: Device, only?: string, area?: number): string {
  const s6 = getState6(topo);
  const o = s6.ospf.get(d.id)!;
  const L: string[] = [];
  for (const i of o.ifaces) {
    if ((only && i.iface !== only) || (area !== undefined && i.area !== area)) continue;
    const nb = o.nbrs.filter((n) => n.iface === i.iface);
    const ll = (rid?: string) => (rid === o.rid ? fmt6(i.ll) : nb.find((n) => n.rid === rid)?.ip ?? '-');
    L.push(`${i.iface} is up, line protocol is up`, `  Link Local Address ${fmt6(i.ll)}, Interface ID ${idOf(d, i.iface)}`, `  Area ${i.area}, Process ID ${o.pid}, Instance ID ${findIface(d, i.iface)?.ospf6?.inst ?? 0}, Router ID ${o.rid ?? '0.0.0.0'}`, `  Network Type ${i.loopback ? 'LOOPBACK' : i.serial ? 'POINT_TO_POINT' : 'BROADCAST'}, Cost: ${i.cost}`);
    if (i.loopback) {
      L.push('  Loopback interface is treated as a stub Host');
      continue;
    }
    L.push(`  Transmit Delay is 1 sec, State ${i.serial ? 'POINT_TO_POINT' : i.role === 'DROTHER' ? 'DROTHER' : i.role === 'WAIT' ? 'WAITING' : i.role},${i.serial ? '' : ` Priority ${i.prio}`}`);
    if (!i.serial) L.push(i.dr ? `  Designated Router (ID) ${i.dr}, local address ${ll(i.dr)}` : '  No designated router on this network', i.bdr ? `  Backup Designated router (ID) ${i.bdr}, local address ${ll(i.bdr)}` : '  No backup designated router on this network');
    L.push(`  Timer intervals configured, Hello ${i.hello}, Dead ${i.dead}, Wait ${i.dead}, Retransmit 5`);
    if (i.passive) L.push('    No Hellos (Passive interface)');
    else L.push(`    Hello due in ${hms(i.hello - sinceLast(topo, d, i.hello, `ospf6${i.iface}`))}`);
    const full = nb.filter((n) => n.state.startsWith('FULL'));
    L.push(`  Neighbor Count is ${nb.length}, Adjacent neighbor count is ${full.length}`, ...full.map((n) => `    Adjacent with neighbor ${n.rid}${n.state.endsWith('/DR') ? '  (Designated Router)' : n.state.endsWith('/BDR') ? '  (Backup Designated Router)' : ''}`), '  Suppress hello for 0 neighbor(s)');
  }
  return L.join('\n');
}
export function showIfBrief6(topo: Topology, d: Device, area?: number): string {
  const o = getState6(topo).ospf.get(d.id);
  if (!o) return '% OSPFv3 is not configured on this device';
  const L = ['Interface    PID   Area            Intf ID    Cost  State Nbrs F/C'];
  for (const i of o.ifaces) {
    if (area !== undefined && i.area !== area) continue;
    const n = o.nbrs.filter((x) => x.iface === i.iface);
    L.push(`${pad(shortIfName(i.iface), 13)}${pad(o.pid, 6)}${pad(i.area, 16)}${pad(idOf(d, i.iface), 11)}${pad(i.cost, 6)}${pad(i.passive ? 'DR' : i.role, 6)}${n.filter((x) => x.state.startsWith('FULL')).length}/${n.length}`);
  }
  return L.join('\n');
}
function showOspf6(topo: Topology, d: Device): string {
  const s6 = getState6(topo);
  const o = s6.ospf.get(d.id)!;
  const p = ospf6Proc(d);
  const areas = [...new Set(o.ifaces.map((i) => i.area))].sort((a, b) => a - b);
  const kind = (a: number) => p?.areas?.find((x) => x.id === a);
  const n = (t?: string) => areas.filter((a) => (kind(a)?.type ?? undefined) === t).length;
  const L = [` Routing Process "ospfv3 ${o.pid}" with ID ${o.rid ?? '0.0.0.0'}`, ' Event-log enabled, Maximum number of events: 1000, Mode: cyclic'];
  if (o.abr || o.asbr) L.push(` It is an ${[o.abr ? 'area border' : '', o.asbr ? 'autonomous system boundary' : ''].filter(Boolean).join(' and ')} router`);
  if (p?.redist?.length) L.push(' Redistributing External Routes from,', ...p.redist.map((r) => `    ${r.from}${r.id ? ' ' + r.id : ''}${r.name ? ' ' + r.name : ''}${r.metric !== undefined ? ` with metric mapped to ${r.metric}` : ''}`));
  if (p?.defaultOriginate) L.push(` Originate Default Route${p.defaultAlways ? ' with always' : ''}`);
  L.push(' Initial SPF schedule delay 5000 msecs', ' Minimum hold time between two consecutive SPFs 10000 msecs', ' Maximum wait time between two consecutive SPFs 10000 msecs', ` Number of external LSA ${s6.ospfDb?.ext.length ?? 0}`, ` Number of areas in this router is ${areas.length}. ${n()} normal ${n('stub')} stub ${n('nssa')} nssa`, ` Reference bandwidth unit is ${p?.refBw ?? 100} mbps`);
  for (const a of areas) {
    const k = kind(a);
    L.push(`    Area ${a === 0 ? 'BACKBONE(0)' : a}`, `        Number of interfaces in this area is ${o.ifaces.filter((i) => i.area === a).length}`);
    if (k?.type) L.push(`        It is a ${k.type === 'nssa' ? 'NSSA' : 'stub'} area${k.noSummary ? ', no summary LSA in this area' : ''}`);
    for (const r of k?.ranges ?? []) L.push(`        Area ranges are: ${r.ip}/${r.mask} ${r.notAdvertise ? 'DoNotAdvertise' : 'Advertise'}`);
  }
  return [...L, ...o.problems.map((x) => ` ! ${x}`)].join('\n');
}
function showBorder6(topo: Topology, d: Device): string {
  const o = getState6(topo).ospf.get(d.id)!;
  const L = [`            OSPFv3 Router with ID (${o.rid ?? '0.0.0.0'}) (Process ID ${o.pid})`, '', 'Codes: i - Intra-area route, I - Inter-area route', ''];
  for (const b of o.borders ?? []) for (const h of b.nh) L.push(`${b.intra ? 'i' : 'I'} ${b.rid} [${b.cost}] via ${h.ip}, ${h.iface}, ${[b.abr ? 'ABR' : '', b.asbr ? 'ASBR' : ''].filter(Boolean).join('/')}, Area ${b.area}, SPF 4`);
  if (!o.borders?.length) L.push('! PacketShala: no area border routers or external routers in this network');
  return L.join('\n');
}
function showVlinks6(topo: Topology, d: Device): string {
  const o = getState6(topo).ospf.get(d.id)!;
  return (o.vlinks ?? []).map((v, n) => [`Virtual Link OSPFv3_VL${n} to router ${v.rid} is ${v.up ? 'up' : 'down'}`, '  Interface ID 0, IPv6 address ' + (v.nh?.[0]?.ip ?? '::'), '  Run as demand circuit', '  DoNotAge LSA allowed.', `  Transit area ${v.area}${v.up ? `, via interface ${v.nh?.[0]?.iface}, Cost of using ${v.cost}` : ''}`, `  Transmit Delay is 1 sec, State ${v.up ? 'POINT_TO_POINT' : 'DOWN'},`, '  Timer intervals configured, Hello 10, Dead 40, Wait 40, Retransmit 5', v.up ? '    Adjacency State FULL (Hello suppressed)' : `! ${v.why}`].join('\n')).join('\n');
}

/** the link state database of OSPFv3 */
function showDb6(topo: Topology, d: Device, only?: number): string {
  const s6 = getState6(topo);
  const o = s6.ospf.get(d.id)!;
  const L = [`            OSPFv3 Router with ID (${o.rid ?? '0.0.0.0'}) (Process ID ${o.pid})`];
  const rid = (id: string) => s6.ospf.get(id)!.rid!;
  // every LSA is sent again after 30 minutes
  const age = (k: string) => Math.floor(netTime(topo) / 1000 + ([...k].reduce((n, c) => n * 7 + c.charCodeAt(0), 3) % 600)) % 1800;
  const seq = `0x8000${(2 + Math.floor(netTime(topo) / 1800000)).toString(16).toUpperCase().padStart(4, '0')}`;
  const table = (title: string, head: string, rows: [string, string][]) => {
    if (!rows.length) return;
    L.push('', `                ${title}`, '', `ADV Router       Age         Seq#        ${head}`, ...rows.map(([adv, rest]) => ` ${pad(adv, 16)}${pad(age(adv + rest + title), 12)}${seq}  ${rest}`));
  };
  const full = (n: Ospf6Nbr) => n.state.startsWith('FULL');
  const areas = [...new Set(o.ifaces.map((i) => i.area))].sort((a, b) => a - b).filter((a) => only === undefined || a === only);
  for (const a of areas) {
    const seen = new Set([d.id]);
    const queue = [d.id];
    while (queue.length) {
      const x = s6.ospf.get(queue.shift()!)!;
      for (const n of x.nbrs) if (full(n) && !seen.has(n.dev) && x.ifaces.find((i) => i.iface === n.iface)?.area === a) {
        seen.add(n.dev);
        queue.push(n.dev);
      }
    }
    const routers = [...seen].filter((id) => s6.ospf.get(id)?.rid).sort((x, y) => ipToInt(rid(x)) - ipToInt(rid(y)));
    const w = (s: string) => `${s} (Area ${a})`;
    const ifsOf = (id: string) => s6.ospf.get(id)!.ifaces.filter((i) => i.area === a);
    table(w('Router Link States'), 'Fragment ID  Link count  Bits', routers.map((id) => {
      const x = s6.ospf.get(id)!;
      const links = ifsOf(id).filter((i) => x.nbrs.some((n) => n.iface === i.iface && full(n))).length;
      return [rid(id), `${pad(0, 13)}${pad(links, 12)}${[x.abr ? 'B' : '', x.asbr ? 'E' : ''].filter(Boolean).join(' ') || 'None'}`];
    }));
    const drs = routers.flatMap((id) => ifsOf(id).filter((i) => i.role === 'DR' && s6.ospf.get(id)!.nbrs.some((n) => n.iface === i.iface && full(n))).map((i) => ({ id, i })));
    table(w('Net Link States'), 'Link ID    Rtr count', drs.map(({ id, i }) => [rid(id), `${pad(idOf(topo.devices[id], i.iface), 11)}${s6.ospf.get(id)!.nbrs.filter((n) => n.iface === i.iface).length + 1}`]));
    table(w('Inter Area Prefix Link States'), 'Prefix', (s6.ospfDb?.sum.get(a) ?? []).map((x) => [x.adv, x.k]));
    table(w('Inter Area Router Link States'), 'Link ID    Dest RtrID', (s6.ospfDb?.asbr.get(a) ?? []).map((x) => [x.adv, `${pad(ipToInt(x.id), 11)}${x.id}`]));
    table(w('Type-7 AS External Link States'), 'Prefix', (s6.ospfDb?.nssa.get(a) ?? []).map((x) => [x.adv, x.k]));
    const links = ifsOf(d.id).filter((i) => !i.loopback).flatMap((i) => [{ r: rid(d.id), n: idOf(d, i.iface), i }, ...o.nbrs.filter((n) => n.iface === i.iface).map((n) => ({ r: n.rid, n: idOf(topo.devices[n.dev], n.peerIface), i }))]);
    table(w('Link (Type-8) Link States'), 'Link ID    Interface', links.map((x) => [x.r, `${pad(x.n, 11)}${shortIfName(x.i.iface)}`]));
    table(w('Intra Area Prefix Link States'), 'Link ID    Ref-lstype  Ref-LSID', routers.flatMap((id): [string, string][] => {
      const net = drs.filter((x) => x.id === id);
      const own = ifsOf(id).some((i) => globalsOf(s6, topo.devices[id], i.iface).length && !(i.dr && s6.ospf.get(id)!.nbrs.some((n) => n.iface === i.iface && full(n))));
      return [...(own ? [[rid(id), `${pad(0, 11)}${pad('0x2001', 12)}0`] as [string, string]] : []), ...net.map((x): [string, string] => [rid(id), `${pad(idOf(topo.devices[id], x.i.iface) * 1024, 11)}${pad('0x2002', 12)}${idOf(topo.devices[id], x.i.iface)}`])];
    }));
  }
  const p = ospf6Proc(d);
  if (only === undefined && areas.some((a) => !p?.areas?.find((x) => x.id === a)?.type)) table('Type-5 AS External Link States', 'Prefix', (s6.ospfDb?.ext ?? []).map((x) => [x.adv, x.k]));
  return L.join('\n');
}

export function protocols6(topo: Topology, d: Device): string {
  const s6 = getState6(topo);
  const L = ['IPv6 Routing Protocol is "connected"', 'IPv6 Routing Protocol is "ND"'];
  if (d.ios?.ipv6Routes?.length) L.push('IPv6 Routing Protocol is "static"');
  const r = s6.rip.get(d.id);
  const rp = rip6Proc(d);
  if (r && rp) L.push(`IPv6 Routing Protocol is "rip ${rp.name}"`, '  Interfaces:', ...r.ifaces.map((i) => `    ${i.iface}`), '  Redistribution:', ...redistText(rp.redist));
  const e = s6.eigrp.get(d.id);
  const ep = eigrp6Proc(d);
  if (e && ep) L.push(`IPv6 Routing Protocol is "eigrp ${ep.asn}"`, `EIGRP-IPv6 Protocol for AS(${ep.asn})`, `  Metric weight ${(ep.weights ?? [1, 0, 1, 0, 0]).map((k, n) => `K${n + 1}=${k}`).join(', ')}`, `  Router-ID: ${e.rid ?? '0.0.0.0'}`, '  Topology : 0 (base)', `    Distance: internal ${ep.distance?.[0] ?? 90} external ${ep.distance?.[1] ?? 170}`, `    Maximum path: ${ep.maxPaths ?? 4}`, '    Maximum hopcount 100', `    Maximum metric variance ${ep.variance ?? 1}`, '', '  Interfaces:', ...e.ifaces.map((i) => `    ${i.iface}${i.passive ? ' (passive)' : ''}`), '  Redistribution:', ...redistText(ep.redist));
  const o = s6.ospf.get(d.id);
  const op = ospf6Proc(d);
  if (o) {
    const areas = [...new Set(o.ifaces.map((i) => i.area))].sort((a, b) => a - b);
    const n = (t?: string) => areas.filter((a) => (op?.areas?.find((x) => x.id === a)?.type ?? undefined) === t).length;
    L.push(`IPv6 Routing Protocol is "ospf ${o.pid}"`, `  Router ID ${o.rid ?? '0.0.0.0'}`);
    if (o.abr) L.push('  Area border router');
    if (o.asbr) L.push('  Autonomous system boundary router');
    L.push(`  Number of areas: ${n()} normal, ${n('stub')} stub, ${n('nssa')} nssa`);
    for (const a of areas) L.push(`  Interfaces (Area ${a}):`, ...o.ifaces.filter((i) => i.area === a).map((i) => `    ${i.iface}`));
    L.push('  Redistribution:', ...redistText(op?.redist));
  }
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// running-config
// ---------------------------------------------------------------------------
export function ifaceRouting6(i: Iface): string[] {
  const L: string[] = [];
  for (const x of i.ipv6Gp ?? []) L.push(` ipv6 address ${x}`);
  if (i.ipv6Dhcp) L.push(' ipv6 address dhcp');
  if (i.ipv6Mtu) L.push(` ipv6 mtu ${i.ipv6Mtu}`);
  if (i.dhcp6Pd) L.push(` ipv6 dhcp client pd ${i.dhcp6Pd}`);
  if (i.ndSuppress) L.push(' ipv6 nd ra suppress');
  for (const [n, x] of Object.entries(i.rip6 ?? {})) {
    if (x.on) L.push(` ipv6 rip ${n} enable`);
    if (x.def) L.push(` ipv6 rip ${n} default-information ${x.def}`);
    if (x.offset) L.push(` ipv6 rip ${n} metric-offset ${x.offset}`);
    for (const s of x.sums ?? []) L.push(` ipv6 rip ${n} summary-address ${s}`);
  }
  if (i.eigrp6 !== undefined) L.push(` ipv6 eigrp ${i.eigrp6}`);
  for (const [as, n] of Object.entries(i.eigrp6Hello ?? {})) L.push(` ipv6 hello-interval eigrp ${as} ${n}`);
  for (const [as, n] of Object.entries(i.eigrp6Hold ?? {})) L.push(` ipv6 hold-time eigrp ${as} ${n}`);
  for (const s of i.eigrp6Summary ?? []) L.push(` ipv6 summary-address eigrp ${s.asn} ${s.prefix}${s.ad ? ' ' + s.ad : ''}`);
  if (i.ospf6Network) L.push(` ipv6 ospf network ${i.ospf6Network}`);
  if (i.ospf6MtuIgnore) L.push(' ipv6 ospf mtu-ignore');
  return L;
}
export function ospf6Lines(p: Ospf6Process): string[] {
  const L: string[] = [];
  if (p.noLog) L.push(' no log-adjacency-changes');
  else if (p.logDetail) L.push(' log-adjacency-changes detail');
  if (p.refBw) L.push(` auto-cost reference-bandwidth ${p.refBw}`);
  if (p.shutdown) L.push(' shutdown');
  for (const x of [...(p.areas ?? [])].sort((a, b) => a.id - b.id)) {
    const s = ` area ${x.id}`;
    if (x.type === 'stub') L.push(`${s} stub${x.noSummary ? ' no-summary' : ''}`);
    if (x.type === 'nssa') L.push(`${s} nssa${x.nssaDefault ? ' default-information-originate' : ''}${x.noSummary ? ' no-summary' : ''}`);
    if (x.defaultCost !== undefined) L.push(`${s} default-cost ${x.defaultCost}`);
    for (const r of x.ranges ?? []) L.push(`${s} range ${r.ip}/${r.mask}${r.notAdvertise ? ' not-advertise' : ''}${r.cost ? ' cost ' + r.cost : ''}`);
    for (const v of x.vlinks ?? []) L.push(`${s} virtual-link ${v.rid}`);
  }
  for (const s of p.summaries ?? []) L.push(` summary-prefix ${s.ip}/${s.mask}${s.notAdvertise ? ' not-advertise' : ''}`);
  for (const r of p.redist ?? []) L.push(redist6Line(r));
  if (p.defaultMetric !== undefined) L.push(` default-metric ${p.defaultMetric}`);
  if (p.maxPaths) L.push(` maximum-paths ${p.maxPaths}`);
  const d = p.distance;
  if (d && d.intra === d.inter && d.inter === d.ext) L.push(` distance ${d.intra}`);
  else if (d) L.push(` distance ospf${d.intra ? ' intra-area ' + d.intra : ''}${d.inter ? ' inter-area ' + d.inter : ''}${d.ext ? ' external ' + d.ext : ''}`);
  return L;
}
export function routing6Lines(o: IosConfig): string[] {
  const L: string[] = [];
  for (const [n, p] of Object.entries(o.genPrefix ?? {})) L.push(`ipv6 general-prefix ${n} ${p}`);
  for (const p of o.prefixPools ?? []) L.push(`ipv6 local pool ${p.name} ${p.prefix} ${p.len}`);
  for (const [n, l] of Object.entries(o.hosts6 ?? {})) L.push(`ipv6 host ${n} ${l.join(' ')}`);
  for (const x of o.nd6 ?? []) L.push(`ipv6 neighbor ${x.ip} ${x.iface} ${x.mac}`);
  for (const p of o.rip6 ?? []) {
    L.push(`ipv6 router rip ${p.name}`);
    if (p.distance) L.push(` distance ${p.distance}`);
    if (p.maxPaths) L.push(` maximum-paths ${p.maxPaths}`);
    if (p.noSplit) L.push(' no split-horizon');
    if (p.poison) L.push(' poison-reverse');
    if (p.defaultMetric) L.push(` redistribute metric ${p.defaultMetric}`);
    for (const r of p.redist ?? []) L.push(redist6Line(r));
    L.push('!');
  }
  for (const p of o.eigrp6 ?? []) {
    L.push(`ipv6 router eigrp ${p.asn}`);
    if (p.routerId) L.push(` eigrp router-id ${p.routerId}`);
    if (p.shutdown) L.push(' shutdown');
    if (p.passiveDefault) L.push(' passive-interface default', ...p.passive.map((x) => ` no passive-interface ${x}`));
    else L.push(...p.passive.map((x) => ` passive-interface ${x}`));
    for (const r of p.redist ?? []) L.push(redist6Line(r));
    if (p.defaultMetric) L.push(` default-metric ${p.defaultMetric.join(' ')}`);
    if (p.distance) L.push(` distance eigrp ${p.distance.join(' ')}`);
    if (p.variance && p.variance > 1) L.push(` variance ${p.variance}`);
    if (p.maxPaths) L.push(` maximum-paths ${p.maxPaths}`);
    if (p.weights) L.push(` metric weights 0 ${p.weights.join(' ')}`);
    if (p.stub) L.push(` eigrp stub ${p.stub.join(' ')}`);
    if (p.noLog) L.push(' no eigrp log-neighbor-changes');
    L.push('!');
  }
  return L;
}
export { isLinkLocal, linkLocalOf, ospf6Cost, getState };
