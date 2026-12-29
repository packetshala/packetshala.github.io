// CLI for the routing features beyond a single protocol: OSPF area types, virtual links and
// authentication, redistribution, route-maps and prefix-lists, EIGRP summaries, BGP.
import type { BgpNeighbor, BgpProcess, Device, EigrpSeed, Iface, IosConfig, OspfArea, OspfProcess, PrefixListEntry, Redist, RouteMapEntry, RouteSource, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx, Handler } from './ios';
import { findIface, shortIfName } from '../devices';
import { getState, lpm, type DerivedState, type Route } from '../compute';
import { ipToInt, isIp, isValidMask, maskToPrefix, networkOf, prefixToMask } from '../ip';
import { classfulBits } from '../redist';
import { bgpRouterId, type BgpPath } from '../bgp';
import { hms, nbrAge, nbrSince, sinceLast, viaAge } from '../ages';
import { netTime } from '../time';
import { DSCP, nameOfValue } from '../acl';
import { dscpOf, precOf } from './extras';

export type Reg = (modes: string, pattern: string, handler: Handler, opts?: { devs?: string; approx?: boolean }) => void;
const RT = 'router,l3switch,firewall';
const EXEC = 'user,priv';
const IFM = 'if,subif,ifrange';
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, w: string) => !!a.kw?.has(w);
const bump = (c: CliCtx) => c.topo.rev++;
const pad = (s: string | number, n: number) => (String(s).length >= n ? String(s) + ' ' : String(s) + ' '.repeat(n - String(s).length));
const lpad = (s: string | number, n: number) => String(s).padStart(n);
const ifs = (c: CliCtx): Iface[] => c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);

const ospf = (c: CliCtx): OspfProcess => c.d.ios!.ospf.find((p) => p.pid === c.s.ospfPid) || c.d.ios!.ospf[0];
const bgp = (c: CliCtx): BgpProcess => c.d.ios!.bgp!;
/** full keyword for an abbreviation, or undefined */
export function word(t: string | undefined, list: string[]): string | undefined {
  if (!t) return undefined;
  const l = t.toLowerCase();
  if (list.includes(l)) return l;
  const m = list.filter((x) => x.startsWith(l));
  return m.length === 1 ? m[0] : undefined;
}
const areaId = (s: string): number | null => (/^\d+$/.test(s) ? Number(s) : isIp(s) ? ipToInt(s) : null);
const INVALID = "% Invalid input detected at '^' marker.";

// ---------------------------------------------------------------------------
// redistribute
// ---------------------------------------------------------------------------
type Into = 'ospf' | 'eigrp' | 'rip' | 'bgp';

function parseRedist(into: Into, from: RouteSource, text: string): Redist | string {
  const t = text.split(/\s+/).filter(Boolean);
  const r: Redist = { from };
  if (from === 'ospf' || from === 'eigrp' || from === 'bgp') {
    if (!t.length || !/^\d+$/.test(t[0])) return `% Incomplete command: "redistribute ${from}" needs the ${from === 'ospf' ? 'process ID' : 'AS number'}.`;
    r.id = Number(t.shift());
  }
  while (t.length) {
    const w = t.shift()!;
    const k = word(w, ['metric', 'metric-type', 'subnets', 'tag', 'route-map', 'match', 'internal', 'external', 'nssa-external', 'level-1', 'level-2']);
    if (k === 'metric') {
      if (into === 'eigrp') {
        const n = t.splice(0, 5).map(Number);
        if (n.length < 5 || n.some((x) => !Number.isFinite(x))) return '% Incomplete command: EIGRP needs five values: metric BANDWIDTH(kbps) DELAY(tens of microseconds) RELIABILITY LOAD MTU, for example "metric 10000 100 255 1 1500".';
        r.seed = n as EigrpSeed;
      } else {
        const n = t.shift();
        if (into === 'rip' && word(n, ['transparent'])) {
          r.metric = 1;
          continue;
        }
        if (n === undefined || !/^\d+$/.test(n)) return INVALID;
        r.metric = Number(n);
        if (into === 'rip' && r.metric > 16) return '% Invalid metric: RIP counts hops, 1 to 15 (16 is unreachable).';
      }
    } else if (k === 'metric-type') {
      const n = t.shift();
      if (n !== '1' && n !== '2') return INVALID;
      r.metricType = Number(n) as 1 | 2;
    } else if (k === 'subnets') r.subnets = true;
    else if (k === 'tag') {
      const n = t.shift();
      if (n === undefined || !/^\d+$/.test(n)) return INVALID;
      r.tag = Number(n);
    } else if (k === 'route-map') {
      const n = t.shift();
      if (!n) return '% Incomplete command.';
      r.map = n;
    } else if (k === 'match' || k === 'internal' || k === 'external' || k === 'nssa-external' || (/^[12]$/.test(w) && from === 'ospf')) continue;
    else return INVALID;
  }
  return r;
}

export function redistLine(into: Into, r: Redist): string {
  let s = ` redistribute ${r.from}${r.id ? ' ' + r.id : ''}`;
  if (r.seed) s += ` metric ${r.seed.join(' ')}`;
  if (r.metric !== undefined) s += ` metric ${r.metric}`;
  if (r.metricType) s += ` metric-type ${r.metricType}`;
  if (r.subnets && into === 'ospf') s += ' subnets';
  if (r.tag !== undefined) s += ` tag ${r.tag}`;
  if (r.map) s += ` route-map ${r.map}`;
  return s;
}

function registerRedist(cmd: Reg) {
  const target = (c: CliCtx, into: Into): { redist?: Redist[] } | undefined => (into === 'ospf' ? ospf(c) : into === 'eigrp' ? c.d.ios!.eigrp?.[0] : into === 'rip' ? c.d.ios!.rip : c.d.ios!.bgp);
  const set = (into: Into) => (c: CliCtx, a: Args) => {
    const from = str(a, 'from') as RouteSource;
    const r = parseRedist(into, from, str(a, 'opts') ?? '');
    if (typeof r === 'string') return void c.out.push(r);
    const p = target(c, into);
    if (!p) return;
    if (from === into) return void c.out.push(`% PacketShala runs one ${into.toUpperCase()} process per device, so there is nothing to redistribute from ${into} into itself.`);
    p.redist = [...(p.redist || []).filter((x) => x.from !== from), r];
    if (into === 'ospf' && !r.subnets) c.out.push('% Only classful networks will be redistributed');
    bump(c);
  };
  const clear = (into: Into) => (c: CliCtx, a: Args) => {
    const p = target(c, into);
    if (p?.redist) p.redist = p.redist.filter((x) => x.from !== str(a, 'from'));
    bump(c);
  };
  for (const [mode, into] of [['router', 'ospf'], ['eigrp', 'eigrp'], ['rip', 'rip'], ['bgp', 'bgp']] as [string, Into][]) {
    cmd(mode, 'redistribute {connected|static|ospf|eigrp|rip|bgp}:from', set(into));
    cmd(mode, 'redistribute {connected|static|ospf|eigrp|rip|bgp}:from <rest:opts>', set(into));
    cmd(mode, 'no redistribute {connected|static|ospf|eigrp|rip|bgp}:from', clear(into));
    cmd(mode, 'no redistribute {connected|static|ospf|eigrp|rip|bgp}:from <rest:opts>', clear(into));
  }
  cmd('router', 'default-metric <num:m:1-16777214>', (c, a) => {
    ospf(c).defaultMetric = Number(a.m);
    bump(c);
  });
  cmd('router', 'no default-metric', (c) => {
    ospf(c).defaultMetric = undefined;
    bump(c);
  });
  cmd('eigrp', 'default-metric <num:bandwidth:1-4294967295> <num:delay:0-4294967295> <num:reliability:0-255> <num:load:1-255> <num:mtu:1-65535>', (c, a) => {
    c.d.ios!.eigrp![0].defaultMetric = [a.bandwidth, a.delay, a.reliability, a.load, a.mtu].map(Number) as EigrpSeed;
    bump(c);
  });
  cmd('eigrp', 'no default-metric', (c) => {
    c.d.ios!.eigrp![0].defaultMetric = undefined;
    bump(c);
  });
  cmd('rip', 'default-metric <num:m:1-16>', (c, a) => {
    c.d.ios!.rip!.defaultMetric = Number(a.m);
    bump(c);
  });
  cmd('rip', 'no default-metric', (c) => {
    c.d.ios!.rip!.defaultMetric = undefined;
    bump(c);
  });
}

// ---------------------------------------------------------------------------
// OSPF areas
// ---------------------------------------------------------------------------
function areaOf(c: CliCtx, text: string): OspfArea | null {
  const id = areaId(text);
  if (id === null) {
    c.out.push(INVALID);
    return null;
  }
  const p = ospf(c);
  p.areas = p.areas || [];
  let x = p.areas.find((y) => y.id === id);
  if (!x) {
    x = { id };
    p.areas.push(x);
  }
  return x;
}

function registerOspf(cmd: Reg) {
  const area = (pattern: string, f: (x: OspfArea, a: Args, c: CliCtx) => string | void) =>
    cmd('router', pattern, (c, a) => {
      const x = areaOf(c, str(a, 'a'));
      if (!x) return;
      const err = f(x, a, c);
      if (err) c.out.push(err);
      const p = ospf(c);
      p.areas = p.areas!.filter((y) => y.type || y.defaultCost !== undefined || y.auth || y.ranges?.length || y.vlinks?.length);
      if (!p.areas.length) p.areas = undefined;
      bump(c);
    });
  const backbone = '% OSPF: Backbone can not be configured as stub area';
  area('area <word:a> stub [no-summary]', (x, a) => {
    if (x.id === 0) return backbone;
    if (x.type === 'nssa') return '% OSPF: Area cannot be a stub as it has been configured as NSSA';
    x.type = 'stub';
    x.noSummary = has(a, 'no-summary') || undefined;
  });
  area('no area <word:a> stub [no-summary]', (x, a) => {
    if (has(a, 'no-summary')) x.noSummary = undefined;
    else if (x.type === 'stub') x.type = x.noSummary = x.defaultCost = undefined;
  });
  const nssa = (x: OspfArea, a: Args): string | void => {
    if (x.id === 0) return '% OSPF: Backbone can not be configured as NSSA area';
    if (x.type === 'stub') return '% OSPF: Area cannot be NSSA as it has been configured as a stub area';
    x.type = 'nssa';
    for (const t of (str(a, 'opts') ?? '').split(/\s+/).filter(Boolean)) {
      const k = word(t, ['no-summary', 'default-information-originate', 'no-redistribution', 'metric', 'metric-type']);
      if (k === 'no-summary') x.noSummary = true;
      else if (k === 'default-information-originate') x.nssaDefault = true;
      else if (!k && !/^\d+$/.test(t)) return INVALID;
    }
  };
  area('area <word:a> nssa', nssa);
  area('area <word:a> nssa <rest:opts>', nssa);
  area('no area <word:a> nssa', (x) => {
    if (x.type === 'nssa') x.type = x.noSummary = x.nssaDefault = x.defaultCost = undefined;
  });
  area('area <word:a> default-cost <num:c:0-16777215>', (x, a) => {
    x.defaultCost = Number(a.c);
  });
  area('no area <word:a> default-cost', (x) => {
    x.defaultCost = undefined;
  });
  const range = (x: OspfArea, a: Args, opts: { not?: boolean; cost?: number }): string | void => {
    if (!isValidMask(str(a, 'mask'))) return '% Invalid mask';
    const ip = networkOf(str(a, 'ip'), str(a, 'mask'));
    x.ranges = [...(x.ranges || []).filter((r) => !(r.ip === ip && r.mask === str(a, 'mask'))), { ip, mask: str(a, 'mask'), ...(opts.not ? { notAdvertise: true } : {}), ...(opts.cost ? { cost: opts.cost } : {}) }];
  };
  area('area <word:a> range <ip:ip> <ip:mask> [advertise]', (x, a) => range(x, a, {}));
  area('area <word:a> range <ip:ip> <ip:mask> not-advertise', (x, a) => range(x, a, { not: true }));
  area('area <word:a> range <ip:ip> <ip:mask> cost <num:c:0-16777215>', (x, a) => range(x, a, { cost: Number(a.c) }));
  area('no area <word:a> range <ip:ip> <ip:mask>', (x, a) => {
    x.ranges = (x.ranges || []).filter((r) => !(r.ip === networkOf(str(a, 'ip'), str(a, 'mask')) && r.mask === str(a, 'mask')));
  });
  const vlink = (x: OspfArea, a: Args): string | void => {
    if (x.id === 0) return '% OSPF: Virtual link through the backbone area is not possible';
    const rid = str(a, 'rid');
    const old = (x.vlinks || []).find((v) => v.rid === rid);
    const v = old ?? { rid };
    const t = (str(a, 'opts') ?? '').split(/\s+/).filter(Boolean);
    while (t.length) {
      const k = word(t.shift(), ['authentication', 'authentication-key', 'message-digest-key', 'message-digest', 'null', 'md5', 'hello-interval', 'dead-interval', 'retransmit-interval', 'transmit-delay']);
      if (!k) return INVALID;
      if (k === 'authentication') {
        const m = word(t[0], ['message-digest', 'null']);
        if (m) t.shift();
        Object.assign(v, { auth: m === 'message-digest' ? 'md5' : m === 'null' ? undefined : 'simple' });
      } else if (k === 'authentication-key') Object.assign(v, { key: t.shift() });
      else if (k === 'message-digest-key') {
        const id = t.shift();
        t.shift();
        Object.assign(v, { key: `${id} ${t.shift()}` });
      } else t.shift();
    }
    if (!old) x.vlinks = [...(x.vlinks || []), v];
  };
  area('area <word:a> virtual-link <ip:rid>', vlink);
  area('area <word:a> virtual-link <ip:rid> <rest:opts>', vlink);
  area('no area <word:a> virtual-link <ip:rid>', (x, a) => {
    x.vlinks = (x.vlinks || []).filter((v) => v.rid !== str(a, 'rid'));
  });
  area('area <word:a> authentication [message-digest]', (x, a) => {
    x.auth = has(a, 'message-digest') ? 'md5' : 'simple';
  });
  area('no area <word:a> authentication [message-digest]', (x) => {
    x.auth = undefined;
  });
  const sum = (not: boolean) => (c: CliCtx, a: Args) => {
    if (!isValidMask(str(a, 'mask'))) return void c.out.push('% Invalid mask');
    const p = ospf(c);
    const ip = networkOf(str(a, 'ip'), str(a, 'mask'));
    p.summaries = [...(p.summaries || []).filter((s) => !(s.ip === ip && s.mask === str(a, 'mask'))), { ip, mask: str(a, 'mask'), ...(not ? { notAdvertise: true } : {}) }];
    bump(c);
  };
  cmd('router', 'summary-address <ip:ip> <ip:mask>', sum(false));
  cmd('router', 'summary-address <ip:ip> <ip:mask> not-advertise', sum(true));
  cmd('router', 'no summary-address <ip:ip> <ip:mask>', (c, a) => {
    const p = ospf(c);
    p.summaries = (p.summaries || []).filter((s) => !(s.ip === networkOf(str(a, 'ip'), str(a, 'mask')) && s.mask === str(a, 'mask')));
    bump(c);
  });
  cmd('router', 'distance <num:d:1-255>', (c, a) => {
    const d = Number(a.d);
    ospf(c).distance = { intra: d, inter: d, ext: d };
    bump(c);
  });
  cmd('router', 'distance ospf <rest:opts>', (c, a) => {
    const t = str(a, 'opts').split(/\s+/);
    const d: NonNullable<OspfProcess['distance']> = { ...ospf(c).distance };
    while (t.length) {
      const k = word(t.shift(), ['external', 'inter-area', 'intra-area']);
      const n = Number(t.shift());
      if (!k || !(n >= 1 && n <= 255)) return void c.out.push(INVALID);
      d[k === 'external' ? 'ext' : k === 'inter-area' ? 'inter' : 'intra'] = n;
    }
    ospf(c).distance = d;
    bump(c);
  });
  cmd('router', 'no distance', (c) => {
    ospf(c).distance = undefined;
    bump(c);
  });
  cmd('router', 'maximum-paths <num:n:1-32>', (c, a) => {
    ospf(c).maxPaths = Number(a.n);
    bump(c);
  });
  cmd('router', 'default-information originate <rest:opts>', (c, a) => {
    const p = ospf(c);
    const t = str(a, 'opts').split(/\s+/);
    let always = false;
    let metric: number | undefined;
    let type: 1 | 2 | undefined;
    while (t.length) {
      const k = word(t.shift(), ['always', 'metric', 'metric-type', 'route-map']);
      if (k === 'always') always = true;
      else if (k === 'metric') metric = Number(t.shift());
      else if (k === 'metric-type') type = Number(t.shift()) === 1 ? 1 : 2;
      else return void c.out.push(INVALID);
    }
    if (metric !== undefined && !Number.isFinite(metric)) return void c.out.push(INVALID);
    Object.assign(p, { defaultOriginate: true, defaultOriginateMetric: metric, defaultOriginateType: type });
    const o = c.d.ios!;
    o.extraLines = o.extraLines.filter((x) => x !== '__ospf_default_always');
    if (always) o.extraLines.push('__ospf_default_always');
    bump(c);
  });

  // ---- interface
  const each = (pattern: string, f: (i: Iface, a: Args) => void) =>
    cmd(IFM, pattern, (c, a) => {
      for (const i of ifs(c)) f(i, a);
      bump(c);
    }, { devs: RT });
  cmd(IFM, 'ip ospf network {broadcast|point-to-point|non-broadcast|point-to-multipoint}:t', (c, a) => {
    const t = str(a, 't');
    if (t !== 'broadcast' && t !== 'point-to-point') return void c.out.push(`% PacketShala simulates the OSPF network types broadcast and point-to-point, not ${t}.`);
    for (const i of ifs(c)) i.ospfNetwork = t;
    bump(c);
  }, { devs: RT });
  each('no ip ospf network', (i) => (i.ospfNetwork = undefined));
  each('ip ospf authentication', (i) => (i.ospfAuth = 'simple'));
  each('ip ospf authentication {message-digest|null}:t', (i, a) => (i.ospfAuth = str(a, 't') === 'null' ? 'null' : 'md5'));
  each('no ip ospf authentication', (i) => (i.ospfAuth = undefined));
  each('ip ospf authentication-key <word:k>', (i, a) => (i.ospfKey = str(a, 'k').slice(0, 8)));
  each('ip ospf authentication-key <num:e:0-7> <word:k>', (i, a) => (i.ospfKey = str(a, 'k').slice(0, 8)));
  each('no ip ospf authentication-key', (i) => (i.ospfKey = undefined));
  const md5 = (i: Iface, a: Args) => {
    i.ospfMd5 = [...(i.ospfMd5 || []).filter((k) => k.id !== Number(a.id)), { id: Number(a.id), key: str(a, 'k').slice(0, 16) }];
  };
  each('ip ospf message-digest-key <num:id:1-255> md5 <word:k>', md5);
  each('ip ospf message-digest-key <num:id:1-255> md5 <num:e:0-7> <word:k>', md5);
  each('no ip ospf message-digest-key <num:id:1-255>', (i, a) => (i.ospfMd5 = (i.ospfMd5 || []).filter((k) => k.id !== Number(a.id))));
}

export function showBorderRouters(topo: Topology, d: Device): string {
  const od = getState(topo).ospf.get(d.id);
  if (!od) return '% OSPF is not configured on this device';
  const L = [`            OSPF Router with ID (${od.rid ?? '0.0.0.0'}) (Process ID ${od.pid})`, '', '                Base Topology (MTID 0)', '', 'Internal Router Routing Table', 'Codes: i - Intra-area route, I - Inter-area route', ''];
  for (const b of od.borders || []) {
    const kind = b.abr && b.asbr ? 'ABR/ASBR' : b.abr ? 'ABR' : 'ASBR';
    for (const h of b.nh) L.push(`${b.intra ? 'i' : 'I'} ${b.rid} [${b.cost}] via ${h.ip}, ${h.iface}, ${kind}, Area ${b.area}, SPF 4`);
  }
  if (!od.borders?.length) L.push('! PacketShala: no area border routers or external routers in this network');
  return L.join('\n');
}

export function showVirtualLinks(topo: Topology, d: Device): string {
  const od = getState(topo).ospf.get(d.id);
  if (!od?.vlinks?.length) return '';
  const L: string[] = [];
  od.vlinks.forEach((v, n) => {
    L.push(`Virtual Link OSPF_VL${n} to router ${v.rid} is ${v.up ? 'up' : 'down'}`, '  Run as demand circuit', '  DoNotAge LSA allowed.');
    L.push(`  Transit area ${v.area}${v.up ? `, via interface ${v.nh?.[0]?.iface}` : ''}`, ` Topology-MTID    Cost    Disabled     Shutdown      Topology Name`, `        0           ${pad(v.up ? v.cost! : 65535, 8)}  no          no            Base`);
    L.push(`  Transmit Delay is 1 sec, State ${v.up ? 'POINT_TO_POINT' : 'DOWN'},`, '  Timer intervals configured, Hello 10, Dead 40, Wait 40, Retransmit 5');
    if (v.up) L.push(`    Hello due in ${hms(10 - sinceLast(topo, d, 10, v.rid))}`, '    Adjacency State FULL (Hello suppressed)');
    else L.push(`! ${v.why}`);
  });
  return L.join('\n');
}

export function ospfAreaLines(p: OspfProcess): string[] {
  const L: string[] = [];
  for (const x of [...(p.areas || [])].sort((a, b) => a.id - b.id)) {
    const s = ` area ${x.id}`;
    if (x.auth) L.push(`${s} authentication${x.auth === 'md5' ? ' message-digest' : ''}`);
    if (x.type === 'stub') L.push(`${s} stub${x.noSummary ? ' no-summary' : ''}`);
    if (x.type === 'nssa') L.push(`${s} nssa${x.nssaDefault ? ' default-information-originate' : ''}${x.noSummary ? ' no-summary' : ''}`);
    if (x.defaultCost !== undefined) L.push(`${s} default-cost ${x.defaultCost}`);
    for (const r of x.ranges || []) L.push(`${s} range ${r.ip} ${r.mask}${r.notAdvertise ? ' not-advertise' : ''}${r.cost ? ' cost ' + r.cost : ''}`);
    for (const v of x.vlinks || []) {
      const md = v.key && /^\d+ /.test(v.key);
      L.push(`${s} virtual-link ${v.rid}${v.auth ? ` authentication${v.auth === 'md5' ? ' message-digest' : ''}` : ''}${v.key ? (md ? ` message-digest-key ${v.key.replace(' ', ' md5 ')}` : ` authentication-key ${v.key}`) : ''}`);
    }
  }
  for (const s of p.summaries || []) L.push(` summary-address ${s.ip} ${s.mask}${s.notAdvertise ? ' not-advertise' : ''}`);
  for (const r of p.redist || []) L.push(redistLine('ospf', r));
  if (p.defaultMetric) L.push(` default-metric ${p.defaultMetric}`);
  if (p.maxPaths) L.push(` maximum-paths ${p.maxPaths}`);
  for (const x of p.extra ?? []) L.push(` ${x}`);
  const d = p.distance;
  if (d && d.intra === d.inter && d.inter === d.ext) L.push(` distance ${d.intra}`);
  else if (d) L.push(` distance ospf${d.intra ? ' intra-area ' + d.intra : ''}${d.inter ? ' inter-area ' + d.inter : ''}${d.ext ? ' external ' + d.ext : ''}`);
  return L;
}

export function ospfIfaceLines(i: Iface): string[] {
  const L: string[] = [];
  if (i.ospfNetwork) L.push(` ip ospf network ${i.ospfNetwork}`);
  if (i.ospfAuth) L.push(` ip ospf authentication${i.ospfAuth === 'md5' ? ' message-digest' : i.ospfAuth === 'null' ? ' null' : ''}`);
  if (i.ospfKey) L.push(` ip ospf authentication-key ${i.ospfKey}`);
  for (const k of i.ospfMd5 || []) L.push(` ip ospf message-digest-key ${k.id} md5 ${k.key}`);
  for (const s of i.eigrpSummary || []) L.push(` ip summary-address eigrp ${s.asn} ${s.ip} ${s.mask}`);
  return L;
}

// ---------------------------------------------------------------------------
// EIGRP / RIP extras
// ---------------------------------------------------------------------------
function registerDistance(cmd: Reg) {
  cmd('eigrp', 'distance eigrp <num:internal:1-255> <num:external:1-255>', (c, a) => {
    c.d.ios!.eigrp![0].distance = [Number(a.internal), Number(a.external)];
    bump(c);
  });
  cmd('eigrp', 'no distance eigrp', (c) => {
    c.d.ios!.eigrp![0].distance = undefined;
    bump(c);
  });
  cmd('rip', 'distance <num:d:1-255>', (c, a) => {
    c.d.ios!.rip!.distance = Number(a.d);
    bump(c);
  });
  cmd('rip', 'no distance', (c) => {
    c.d.ios!.rip!.distance = undefined;
    bump(c);
  });
  cmd(IFM, 'ip summary-address eigrp <num:as:1-65535> <ip:ip> <ip:mask>', (c, a) => {
    if (!isValidMask(str(a, 'mask'))) return void c.out.push('% Invalid mask');
    const s = { asn: Number(a.as), ip: networkOf(str(a, 'ip'), str(a, 'mask')), mask: str(a, 'mask') };
    for (const i of ifs(c)) i.eigrpSummary = [...(i.eigrpSummary || []).filter((x) => !(x.asn === s.asn && x.ip === s.ip && x.mask === s.mask)), s];
    bump(c);
  }, { devs: RT });
  cmd(IFM, 'no ip summary-address eigrp <num:as:1-65535> <ip:ip> <ip:mask>', (c, a) => {
    for (const i of ifs(c)) i.eigrpSummary = (i.eigrpSummary || []).filter((x) => !(x.asn === Number(a.as) && x.ip === networkOf(str(a, 'ip'), str(a, 'mask')) && x.mask === str(a, 'mask')));
    bump(c);
  }, { devs: RT });
}

// ---------------------------------------------------------------------------
// route-map, prefix-list
// ---------------------------------------------------------------------------
function rmEntry(c: CliCtx): RouteMapEntry | undefined {
  const [n, seq] = (c.s.sub ?? '').split('|');
  return c.d.ios!.routeMaps?.[n]?.find((e) => e.seq === Number(seq));
}

function registerMaps(cmd: Reg) {
  const enter = (c: CliCtx, name: string, action: 'permit' | 'deny', seq: number) => {
    const o = c.d.ios!;
    o.routeMaps = o.routeMaps || {};
    const l = (o.routeMaps[name] = o.routeMaps[name] || []);
    const e = l.find((x) => x.seq === seq);
    if (e) e.action = action;
    else l.push({ seq, action });
    l.sort((x, y) => x.seq - y.seq);
    c.s.sub = `${name}|${seq}`;
    c.s.setMode('routemap');
    bump(c);
  };
  cmd('config', 'route-map <word:n>', (c, a) => enter(c, str(a, 'n'), 'permit', 10), { devs: RT });
  cmd('config', 'route-map <word:n> {permit|deny}:act', (c, a) => enter(c, str(a, 'n'), str(a, 'act') as 'permit', 10), { devs: RT });
  cmd('config', 'route-map <word:n> {permit|deny}:act <num:seq:0-65535>', (c, a) => enter(c, str(a, 'n'), str(a, 'act') as 'permit', Number(a.seq)), { devs: RT });
  cmd('config', 'no route-map <word:n>', (c, a) => {
    if (c.d.ios!.routeMaps) delete c.d.ios!.routeMaps[str(a, 'n')];
    bump(c);
  }, { devs: RT });
  cmd('config', 'no route-map <word:n> {permit|deny} <num:seq:0-65535>', (c, a) => {
    const m = c.d.ios!.routeMaps;
    if (m?.[str(a, 'n')]) m[str(a, 'n')] = m[str(a, 'n')].filter((e) => e.seq !== Number(a.seq));
    bump(c);
  }, { devs: RT });
  const set = (pattern: string, f: (e: RouteMapEntry, a: Args) => void) =>
    cmd('routemap', pattern, (c, a) => {
      const e = rmEntry(c);
      if (e) f(e, a);
      bump(c);
    });
  const names = (a: Args) => str(a, 'names').split(/\s+/);
  set('match ip address <rest:names>', (e, a) => (e.acls = [...new Set([...(e.acls || []), ...names(a)])]));
  set('match ip address prefix-list <rest:names>', (e, a) => (e.lists = [...new Set([...(e.lists || []), ...names(a)])]));
  set('no match ip address', (e) => (e.acls = e.lists = undefined));
  set('no match ip address <rest:names>', (e) => (e.acls = e.lists = undefined));
  set('match tag <rest:names>', (e, a) => (e.tags = names(a).map(Number).filter(Number.isFinite)));
  set('no match tag', (e) => (e.tags = undefined));
  set('set metric <num:m:0-4294967295>', (e, a) => (e.setMetric = Number(a.m)));
  set('no set metric', (e) => (e.setMetric = undefined));
  set('set metric-type {type-1|type-2}:t', (e, a) => (e.setType = str(a, 't') === 'type-1' ? 1 : 2));
  set('no set metric-type', (e) => (e.setType = undefined));
  set('set tag <num:t:0-4294967295>', (e, a) => (e.setTag = Number(a.t)));
  set('no set tag', (e) => (e.setTag = undefined));
  set('match length <num:min:0-2147483647> <num:max:0-2147483647>', (e, a) => (e.length = [Number(a.min), Number(a.max)]));
  set('no match length [<rest:x>]', (e) => (e.length = undefined));
  const ips = (a: Args) => str(a, 'names').split(/\s+/).filter(isIp);
  set('set ip next-hop <rest:names>', (e, a) => (e.nextHops = [...new Set([...(e.nextHops ?? []), ...ips(a)])]));
  set('no set ip next-hop [<rest:names>]', (e, a) => (e.nextHops = a.names ? (e.nextHops ?? []).filter((x) => !ips(a).includes(x)) : undefined));
  set('set ip next-hop verify-availability <ip:nh> <num:seq:1-65535> track <num:obj:1-1000>', (e, a) => (e.verify = [...(e.verify ?? []).filter((v) => v.seq !== Number(a.seq)), { ip: str(a, 'nh'), seq: Number(a.seq), track: Number(a.obj) }]));
  set('no set ip next-hop verify-availability [<rest:x>]', (e) => (e.verify = undefined));
  set('set ip default next-hop <rest:names>', (e, a) => (e.defNextHops = [...new Set([...(e.defNextHops ?? []), ...ips(a)])]));
  set('no set ip default next-hop [<rest:names>]', (e) => (e.defNextHops = undefined));
  cmd('routemap', 'set interface <if:if>', (c, a) => {
    const e = rmEntry(c);
    const i = /^null/i.test(str(a, 'if')) ? 'Null0' : findIface(c.d, str(a, 'if'))?.name;
    if (!i) return void c.out.push('% Invalid interface');
    if (e) e.setIface = i;
    bump(c);
  });
  set('no set interface [<rest:x>]', (e) => (e.setIface = undefined));
  cmd('routemap', 'set ip {dscp|precedence}:k <word:v>', (c, a) => {
    const n = str(a, 'k') === 'dscp' ? dscpOf(str(a, 'v')) : precOf(str(a, 'v'));
    if (n === undefined) return void c.out.push(INVALID);
    const e = rmEntry(c);
    if (e) e.setDscp = str(a, 'k') === 'dscp' ? n : n * 8;
    bump(c);
  });
  set('no set ip {dscp|precedence} [<word:v>]', (e) => (e.setDscp = undefined));
  cmd(EXEC, 'show route-map', (c) => c.out.push(showRouteMap(c.d.ios!)), { devs: RT });
  cmd(EXEC, 'show route-map <word:n>', (c, a) => c.out.push(showRouteMap(c.d.ios!, str(a, 'n'))), { devs: RT });

  const parse = (c: CliCtx, name: string, text: string, no: boolean) => {
    const o = c.d.ios!;
    o.prefixLists = o.prefixLists || {};
    const list = (o.prefixLists[name] = o.prefixLists[name] || []);
    const t = text.split(/\s+/).filter(Boolean);
    let seq: number | undefined;
    if (word(t[0], ['seq'])) {
      t.shift();
      seq = Number(t.shift());
    }
    if (no && seq !== undefined && !t.length) {
      o.prefixLists[name] = list.filter((e) => e.seq !== seq);
      if (!o.prefixLists[name].length) delete o.prefixLists[name];
      return void bump(c);
    }
    const act = word(t.shift(), ['permit', 'deny']);
    const m = /^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/.exec(t.shift() ?? '');
    if (!act || !m || !isIp(m[1]) || Number(m[2]) > 32) {
      if (!list.length) delete o.prefixLists[name];
      return void c.out.push('% Invalid prefix list entry. Example: ip prefix-list LAN seq 5 permit 192.168.0.0/16 le 24');
    }
    const len = Number(m[2]);
    const e: PrefixListEntry = { seq: seq ?? (list.length ? Math.max(...list.map((x) => x.seq)) + 5 : 5), action: act as 'permit', ip: networkOf(m[1], prefixToMask(len)), mask: prefixToMask(len) };
    while (t.length) {
      const k = word(t.shift(), ['ge', 'le']) as 'ge' | 'le' | undefined;
      const n = Number(t.shift());
      if (!k || !(n > len && n <= 32)) return void c.out.push(`% Invalid prefix range for ${m[0]}, make sure: len < ge-value <= le-value`);
      e[k] = n;
    }
    if (no) {
      o.prefixLists[name] = list.filter((x) => !(x.action === e.action && x.ip === e.ip && x.mask === e.mask && x.ge === e.ge && x.le === e.le));
      if (!o.prefixLists[name].length) delete o.prefixLists[name];
    } else {
      o.prefixLists[name] = [...list.filter((x) => x.seq !== e.seq), e].sort((x, y) => x.seq - y.seq);
    }
    bump(c);
  };
  cmd('config', 'ip prefix-list <word:n> <rest:entry>', (c, a) => parse(c, str(a, 'n'), str(a, 'entry'), false), { devs: RT });
  cmd('config', 'no ip prefix-list <word:n> <rest:entry>', (c, a) => parse(c, str(a, 'n'), str(a, 'entry'), true), { devs: RT });
  cmd('config', 'no ip prefix-list <word:n>', (c, a) => {
    if (c.d.ios!.prefixLists) delete c.d.ios!.prefixLists[str(a, 'n')];
    bump(c);
  }, { devs: RT });
  cmd(EXEC, 'show ip prefix-list', (c) => {
    for (const [n, l] of Object.entries(c.d.ios!.prefixLists || {})) c.out.push(`ip prefix-list ${n}: ${l.length} entries`, ...l.map((e) => `   ${prefixText(e)}`));
  }, { devs: RT });
}

const prefixText = (e: PrefixListEntry) => `seq ${e.seq} ${e.action} ${e.ip}/${maskToPrefix(e.mask)}${e.ge ? ` ge ${e.ge}` : ''}${e.le ? ` le ${e.le}` : ''}`;

function showRouteMap(o: IosConfig, only?: string): string {
  const L: string[] = [];
  for (const [n, l] of Object.entries(o.routeMaps || {})) {
    if (only && n !== only) continue;
    for (const e of l) {
      L.push(`route-map ${n}, ${e.action}, sequence ${e.seq}`, '  Match clauses:');
      if (e.acls?.length) L.push(`    ip address (access-lists): ${e.acls.join(' ')}`);
      if (e.lists?.length) L.push(`    ip address prefix-lists: ${e.lists.join(' ')}`);
      if (e.tags?.length) L.push(`    tag ${e.tags.join(' ')}`);
      if (e.length) L.push(`    length ${e.length.join(' ')}`);
      L.push('  Set clauses:');
      for (const v of e.verify ?? []) L.push(`    ip next-hop verify-availability ${v.ip} ${v.seq} track ${v.track}`);
      if (e.nextHops?.length) L.push(`    ip next-hop ${e.nextHops.join(' ')}`);
      if (e.defNextHops?.length) L.push(`    ip default next-hop ${e.defNextHops.join(' ')}`);
      if (e.setIface) L.push(`    interface ${e.setIface}`);
      if (e.setDscp !== undefined) L.push(`    ip dscp ${nameOfValue(DSCP, e.setDscp)}`);
      if (e.setMetric !== undefined) L.push(`    metric ${e.setMetric}`);
      if (e.setType) L.push(`    metric-type type-${e.setType}`);
      if (e.setTag !== undefined) L.push(`    tag ${e.setTag}`);
      L.push(`  Policy routing matches: ${e.hits?.packets ?? 0} packets, ${e.hits?.bytes ?? 0} bytes`);
    }
  }
  return L.join('\n') || (only ? `route-map ${only} not found` : '');
}

export function mapLines(o: IosConfig): string[] {
  const L: string[] = [];
  for (const [n, l] of Object.entries(o.prefixLists || {})) for (const e of l) L.push(`ip prefix-list ${n} ${prefixText(e)}`);
  if (L.length) L.push('!');
  for (const [n, l] of Object.entries(o.routeMaps || {})) {
    for (const e of l) {
      L.push(`route-map ${n} ${e.action} ${e.seq}`);
      if (e.acls?.length) L.push(` match ip address ${e.acls.join(' ')}`);
      if (e.lists?.length) L.push(` match ip address prefix-list ${e.lists.join(' ')}`);
      if (e.tags?.length) L.push(` match tag ${e.tags.join(' ')}`);
      if (e.setMetric !== undefined) L.push(` set metric ${e.setMetric}`);
      if (e.setType) L.push(` set metric-type type-${e.setType}`);
      if (e.setTag !== undefined) L.push(` set tag ${e.setTag}`);
      if (e.length) L.push(` match length ${e.length.join(' ')}`);
      for (const v of e.verify ?? []) L.push(` set ip next-hop verify-availability ${v.ip} ${v.seq} track ${v.track}`);
      if (e.nextHops?.length) L.push(` set ip next-hop ${e.nextHops.join(' ')}`);
      if (e.defNextHops?.length) L.push(` set ip default next-hop ${e.defNextHops.join(' ')}`);
      if (e.setIface) L.push(` set interface ${e.setIface}`);
      if (e.setDscp !== undefined) L.push(` set ip dscp ${nameOfValue(DSCP, e.setDscp)}`);
      L.push('!');
    }
  }
  return L;
}

// ---------------------------------------------------------------------------
// BGP
// ---------------------------------------------------------------------------
function registerBgp(cmd: Reg) {
  cmd('config', 'router bgp <num:asn:1-4294967295>', (c, a) => {
    const o = c.d.ios!;
    const asn = Number(a.asn);
    if (o.bgp && o.bgp.asn !== asn) return void c.out.push(`BGP is already running; AS is ${o.bgp.asn}`);
    o.bgp = o.bgp || { asn, neighbors: [], networks: [] };
    c.s.setMode('bgp');
    bump(c);
  }, { devs: RT });
  cmd('config', 'no router bgp <num:asn:1-4294967295>', (c, a) => {
    if (c.d.ios!.bgp?.asn === Number(a.asn)) delete c.d.ios!.bgp;
    else c.out.push('% BGP is not running with this AS number');
    bump(c);
  }, { devs: RT });
  const set = (pattern: string, f: (p: BgpProcess, a: Args, c: CliCtx) => string | void) =>
    cmd('bgp', pattern, (c, a) => {
      const e = f(bgp(c), a, c);
      if (e) c.out.push(e);
      bump(c);
    });
  const nbr = (p: BgpProcess, a: Args): BgpNeighbor | undefined => p.neighbors.find((n) => n.ip === str(a, 'ip'));
  const need = '% Specify remote-as or peer-group commands first';
  const opt = (pattern: string, f: (n: BgpNeighbor, a: Args, c: CliCtx) => string | void) =>
    set(pattern, (p, a, c) => {
      const n = nbr(p, a);
      return n ? f(n, a, c) : need;
    });
  set('neighbor <ip:ip> remote-as <num:asn:1-4294967295>', (p, a, c) => {
    if (c.d.interfaces.some((i) => i.ip === str(a, 'ip'))) return '% Cannot configure the local system as neighbor';
    const n = nbr(p, a);
    if (n) n.remoteAs = Number(a.asn);
    else p.neighbors.push({ ip: str(a, 'ip'), remoteAs: Number(a.asn) });
  });
  opt('neighbor <ip:ip> update-source <if:if>', (n, a, c) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return '% Invalid interface';
    n.updateSource = i.name;
  });
  opt('neighbor <ip:ip> ebgp-multihop', (n) => void (n.multihop = 255));
  opt('neighbor <ip:ip> ebgp-multihop <num:h:1-255>', (n, a) => void (n.multihop = Number(a.h)));
  opt('neighbor <ip:ip> next-hop-self', (n) => void (n.nextHopSelf = true));
  opt('neighbor <ip:ip> description <rest:text>', (n, a) => void (n.desc = str(a, 'text')));
  opt('neighbor <ip:ip> shutdown', (n) => void (n.shutdown = true));
  opt('neighbor <ip:ip> password <word:p>', (n, a) => void (n.password = str(a, 'p')));
  opt('neighbor <ip:ip> password <num:e:0-7> <word:p>', (n, a) => void (n.password = str(a, 'p')));
  opt('neighbor <ip:ip> default-originate', (n) => void (n.defaultOriginate = true));
  opt('neighbor <ip:ip> route-reflector-client', (n) => void (n.rrClient = true));
  opt('neighbor <ip:ip> weight <num:w:0-65535>', (n, a) => void (n.weight = Number(a.w)));
  opt('neighbor <ip:ip> activate', () => undefined);
  set('no neighbor <ip:ip>', (p, a) => {
    p.neighbors = p.neighbors.filter((n) => n.ip !== str(a, 'ip'));
  });
  set('no neighbor <ip:ip> remote-as <num:asn:1-4294967295>', (p, a) => {
    p.neighbors = p.neighbors.filter((n) => n.ip !== str(a, 'ip'));
  });
  set('no neighbor <ip:ip> {update-source|ebgp-multihop|next-hop-self|description|shutdown|password|default-originate|route-reflector-client|weight|activate}:k', (p, a) => {
    const n = nbr(p, a);
    const f: Record<string, keyof BgpNeighbor> = { 'update-source': 'updateSource', 'ebgp-multihop': 'multihop', 'next-hop-self': 'nextHopSelf', description: 'desc', shutdown: 'shutdown', password: 'password', 'default-originate': 'defaultOriginate', 'route-reflector-client': 'rrClient', weight: 'weight' };
    if (n && f[str(a, 'k')]) delete n[f[str(a, 'k')]];
  });
  const net = (p: BgpProcess, ip: string, mask: string): string | void => {
    if (!isValidMask(mask)) return '% Invalid mask';
    if (networkOf(ip, mask) !== ip) return `% BGP: Incorrect network or mask/prefix-length configured (${ip} is not the network address of this subnet; it is ${networkOf(ip, mask)})`;
    if (!p.networks.some((n) => n.ip === ip && n.mask === mask)) p.networks.push({ ip, mask });
  };
  set('network <ip:ip> mask <ip:mask>', (p, a) => net(p, str(a, 'ip'), str(a, 'mask')));
  set('network <ip:ip>', (p, a) => net(p, str(a, 'ip'), prefixToMask(classfulBits(str(a, 'ip')))));
  set('no network <ip:ip> mask <ip:mask>', (p, a) => {
    p.networks = p.networks.filter((n) => !(n.ip === str(a, 'ip') && n.mask === str(a, 'mask')));
  });
  set('no network <ip:ip>', (p, a) => {
    p.networks = p.networks.filter((n) => n.ip !== str(a, 'ip'));
  });
  set('bgp router-id <ip:rid>', (p, a) => void (p.routerId = str(a, 'rid')));
  set('no bgp router-id', (p) => void (p.routerId = undefined));
  set('bgp default local-preference <num:n:0-4294967295>', (p, a) => void (p.localPref = Number(a.n)));
  set('no bgp default local-preference', (p) => void (p.localPref = undefined));
  set('default-information originate', (p) => void (p.defaultInfo = true));
  set('no default-information originate', (p) => void (p.defaultInfo = undefined));
  cmd('bgp', 'no auto-summary', () => {});
  cmd('bgp', 'address-family ipv4 [unicast]', () => {});
  cmd('bgp', 'exit-address-family', () => {});

  const show = (pattern: string, f: (c: CliCtx, a: Args) => string) => cmd(EXEC, pattern, (c, a) => void c.out.push(f(c, a)), { devs: RT });
  show('show ip bgp', (c) => showBgp(c.topo, c.d));
  show('show ip bgp <ip:net>', (c, a) => showBgpPrefix(c.topo, c.d, str(a, 'net')));
  show('show ip bgp <ip:net> <ip:mask>', (c, a) => showBgpPrefix(c.topo, c.d, str(a, 'net'), str(a, 'mask')));
  show('show ip bgp summary', (c) => showBgpSummary(c.topo, c.d));
  show('show ip bgp neighbors', (c) => showBgpNeighbors(c.topo, c.d));
  show('show ip bgp neighbors <ip:ip>', (c, a) => showBgpNeighbors(c.topo, c.d, str(a, 'ip')));
}

const NO_BGP = '% BGP not active';
const order = (k: string) => ipToInt(k.split('/')[0]) * 64 + maskToPrefix(k.split('/')[1]);

export function showBgp(topo: Topology, d: Device): string {
  const st = getState(topo);
  const b = st.bgp?.get(d.id);
  if (!b) return NO_BGP;
  if (!b.table.size) return problems(b.problems, []).join('\n');
  const L = [
    `BGP table version is ${b.table.size + 1}, local router ID is ${b.rid ?? '0.0.0.0'}`,
    'Status codes: s suppressed, d damped, h history, * valid, > best, i - internal, ',
    '              r RIB-failure, S Stale, m multipath, b backup-path, x best-external',
    'Origin codes: i - IGP, e - EGP, ? - incomplete',
    '',
    '     Network          Next Hop            Metric LocPrf Weight Path',
  ];
  const rib = st.routes.get(d.id) || [];
  for (const [k, list] of [...b.table].sort((x, y) => order(x[0]) - order(y[0]))) {
    const [p, m] = k.split('/');
    const inRib = rib.find((r) => r.prefix === p && r.mask === m && r.code !== 'L');
    list.forEach((x, n) => {
      const fail = x.best && !x.local && inRib && !inRib.code.startsWith('B');
      const net = n ? '' : maskToPrefix(m) === classfulBits(p) || p === '0.0.0.0' ? p : `${p}/${maskToPrefix(m)}`;
      const med = x.local || x.med || x.ibgp ? String(x.med) : x.asPath.length === 1 ? String(x.med) : '';
      L.push(` ${x.valid ? (fail ? 'r' : '*') : ' '}${x.best ? '>' : ' '}${x.ibgp ? 'i' : ' '} ${pad(net, 17)}${pad(x.nh, 16)}${lpad(med, 10)}${lpad(x.ibgp ? x.lp : '', 7)}${lpad(x.weight, 7)} ${[...x.asPath, x.origin].join(' ')}`);
    });
  }
  return [...L, ...problems(b.problems, ['is not advertised', 'next hop'])].join('\n');
}
/** simulator notes under the table */
const problems = (list: string[], only: string[]) => list.filter((p) => !only.length || only.some((o) => p.includes(o))).map((p) => `! ${p}`);

function showBgpPrefix(topo: Topology, d: Device, net: string, mask?: string): string {
  const b = getState(topo).bgp?.get(d.id);
  if (!b) return NO_BGP;
  const hits = [...b.table].filter(([k]) => (mask ? k === `${networkOf(net, mask)}/${mask}` : networkOf(net, k.split('/')[1]) === k.split('/')[0])).sort((x, y) => maskToPrefix(y[0].split('/')[1]) - maskToPrefix(x[0].split('/')[1]));
  if (!hits.length) return '% Network not in table';
  const [k, list] = hits[0];
  const L = [`BGP routing table entry for ${k.split('/')[0]}/${maskToPrefix(k.split('/')[1])}, version 2`, `Paths: (${list.length} available${list.some((x) => x.best) ? `, best #${list.findIndex((x) => x.best) + 1}, table default` : ', no best path'})`];
  for (const x of list) {
    L.push(`  ${x.asPath.join(' ') || 'Local'}`, `    ${x.nh} from ${x.via} (${x.rid})`);
    L.push(`      Origin ${x.origin === 'i' ? 'IGP' : 'incomplete'}, metric ${x.med}, localpref ${x.lp}${x.weight ? `, weight ${x.weight}` : ''}, ${x.valid ? 'valid' : 'inaccessible'}, ${x.local ? 'sourced, local' : x.ibgp ? 'internal' : 'external'}${x.best ? ', best' : ''}`);
  }
  const why = whyBest(list);
  if (why) L.push(`! PacketShala: best path decided by ${why}`);
  return L.join('\n');
}

/** the first step of the best path decision in which the best path differs from the second one */
export function whyBest(list: BgpPath[]): string | undefined {
  const b = list.find((x) => x.best);
  const o = list.find((x) => !x.best && x.valid);
  if (!b || !o) return undefined;
  if (b.weight !== o.weight) return `the highest weight (${b.weight} > ${o.weight})`;
  if (b.lp !== o.lp) return `the highest local preference (${b.lp} > ${o.lp})`;
  if (b.local !== o.local) return 'being originated by this router';
  if (b.asPath.length !== o.asPath.length) return `the shortest AS path (${b.asPath.length} < ${o.asPath.length} AS)`;
  if (b.origin !== o.origin) return 'the origin (IGP is better than incomplete)';
  if (b.med !== o.med && b.asPath[0] === o.asPath[0]) return `the lowest MED (${b.med} < ${o.med})`;
  if (b.ibgp !== o.ibgp) return 'eBGP being better than iBGP';
  if (b.igp !== o.igp) return `the lowest IGP metric to the next hop (${b.igp} < ${o.igp})`;
  return b.rid !== o.rid ? 'the lowest router ID' : 'the lowest neighbor address';
}

export function showBgpSummary(topo: Topology, d: Device): string {
  const b = getState(topo).bgp?.get(d.id);
  if (!b) return NO_BGP;
  const L = [`BGP router identifier ${b.rid ?? '0.0.0.0'}, local AS number ${b.asn}`, `BGP table version is ${b.table.size + 1}, main routing table version ${b.table.size + 1}`];
  if (b.table.size) L.push(`${b.table.size} network entries using ${b.table.size * 144} bytes of memory`, `${[...b.table.values()].reduce((s, l) => s + l.length, 0)} path entries using ${[...b.table.values()].reduce((s, l) => s + l.length, 0) * 80} bytes of memory`);
  // an OPEN, the updates and a KEEPALIVE every minute
  const msgs = (ip: string) => 3 + Math.floor((netTime(topo) - nbrSince(d, `bgp|${ip}`)) / 60000);
  L.push('', 'Neighbor        V           AS MsgRcvd MsgSent   TblVer  InQ OutQ Up/Down  State/PfxRcd');
  for (const n of b.nbrs) {
    const up = n.state === 'Established';
    L.push(`${pad(n.ip, 16)}4 ${lpad(n.remoteAs ?? '-', 12)}${lpad(up ? msgs(n.ip) : 0, 8)}${lpad(up ? msgs(n.ip) + 1 : 0, 8)}${lpad(up ? b.table.size + 1 : 1, 9)}    0    0 ${pad(up ? nbrAge(topo, d, `bgp|${n.ip}`) : 'never', 9)}${up ? n.received : n.state}`);
  }
  for (const n of b.nbrs) if (n.why && n.state !== 'Established') L.push(`! ${n.ip}: ${n.why}`);
  return L.join('\n');
}

function showBgpNeighbors(topo: Topology, d: Device, only?: string): string {
  const b = getState(topo).bgp?.get(d.id);
  if (!b) return NO_BGP;
  const L: string[] = [];
  for (const n of b.nbrs) {
    if (only && n.ip !== only) continue;
    const cfg = d.ios!.bgp!.neighbors.find((x) => x.ip === n.ip);
    L.push(`BGP neighbor is ${n.ip},  remote AS ${n.remoteAs ?? '-'}, ${n.ibgp ? 'internal' : 'external'} link`);
    if (cfg?.desc) L.push(` Description: ${cfg.desc}`);
    L.push(`  BGP version 4, remote router ID ${n.peerRid ?? '0.0.0.0'}`, `  BGP state = ${n.state}${n.state === 'Established' ? `, up for ${nbrAge(topo, d, `bgp|${n.ip}`)}` : ''}`);
    if (n.state === 'Established') {
      L.push(`  Last read ${hms(sinceLast(topo, d, 60, n.ip))}, last write ${hms(sinceLast(topo, d, 60, n.local ?? ''))}, hold time is 180, keepalive interval is 60 seconds`, '  For address family: IPv4 Unicast', `    ${n.received} accepted prefixes, ${n.sent} advertised prefixes`);
      if (cfg?.nextHopSelf) L.push('    NEXT_HOP is always this router for eBGP paths');
      if (cfg?.multihop) L.push(`  External BGP neighbor may be up to ${cfg.multihop} hops away.`);
      L.push(`Local host: ${n.local}, Local port: 179`, `Foreign host: ${n.ip}, Foreign port: 41000`);
    } else if (n.why) L.push(`! ${n.why}`);
    L.push('');
  }
  return L.join('\n') || (only ? `% No such neighbor or address family` : '');
}

export function bgpLines(d: Device): string[] {
  const p = d.ios!.bgp;
  if (!p) return [];
  const L = [`router bgp ${p.asn}`];
  if (p.routerId) L.push(` bgp router-id ${p.routerId}`);
  if (!p.extra?.some((x) => x.startsWith('no bgp log'))) L.push(' bgp log-neighbor-changes');
  for (const x of p.extra ?? []) L.push(` ${x}`);
  if (p.localPref !== undefined) L.push(` bgp default local-preference ${p.localPref}`);
  for (const n of p.networks) L.push(` network ${n.ip}${maskToPrefix(n.mask) === classfulBits(n.ip) ? '' : ` mask ${n.mask}`}`);
  for (const r of p.redist || []) L.push(redistLine('bgp', r));
  for (const n of p.neighbors) {
    const s = ` neighbor ${n.ip}`;
    if (n.remoteAs !== undefined) L.push(`${s} remote-as ${n.remoteAs}`);
    if (n.desc) L.push(`${s} description ${n.desc}`);
    if (n.shutdown) L.push(`${s} shutdown`);
    if (n.password) L.push(`${s} password ${n.password}`);
    if (n.multihop) L.push(`${s} ebgp-multihop ${n.multihop}`);
    if (n.updateSource) L.push(`${s} update-source ${n.updateSource}`);
    if (n.rrClient) L.push(`${s} route-reflector-client`);
    if (n.nextHopSelf) L.push(`${s} next-hop-self`);
    if (n.defaultOriginate) L.push(`${s} default-originate`);
    if (n.weight !== undefined) L.push(`${s} weight ${n.weight}`);
    for (const x of n.extra ?? []) L.push(`${s} ${x}`);
  }
  if (p.defaultInfo) L.push(' default-information originate');
  L.push('!');
  return L;
}

export function bgpProtocolsText(c: { d: Device; topo: Topology }): string {
  const p = c.d.ios?.bgp;
  const st = getState(c.topo);
  const b = st.bgp?.get(c.d.id);
  if (!p || !b) return '';
  const L = [`Routing Protocol is "bgp ${p.asn}"`, '  Outgoing update filter list for all interfaces is not set', '  Incoming update filter list for all interfaces is not set', '  IGP synchronization is disabled', '  Automatic route summarization is disabled'];
  if (p.redist?.length) L.push(`  Redistributing: ${p.redist.map((r) => `${r.from}${r.id ? ' ' + r.id : ''}`).join(', ')}`);
  L.push('  Neighbor(s):', '    Address          FiltIn FiltOut DistIn DistOut Weight RouteMap', ...p.neighbors.map((n) => `    ${n.ip}`), '  Maximum path: 1', '  Routing Information Sources:', '    Gateway         Distance      Last Update');
  for (const n of b.nbrs) if (n.state === 'Established') L.push(`    ${pad(n.ip, 16)}${pad(n.ibgp ? 200 : 20, 14)}${nbrAge(c.topo, c.d, `bgp|${n.ip}`)}`);
  L.push('  Distance: external 20 internal 200 local 200');
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// show ip route A.B.C.D
// ---------------------------------------------------------------------------
const TYPE: Record<string, string> = { O: 'intra area', 'O IA': 'inter area', 'O*IA': 'inter area', 'O E1': 'extern 1', 'O*E1': 'extern 1', 'O E2': 'extern 2', 'O*E2': 'extern 2', 'O N1': 'NSSA extern 1', 'O*N1': 'NSSA extern 1', 'O N2': 'NSSA extern 2', 'O*N2': 'NSSA extern 2', D: 'internal', 'D*': 'internal', 'D EX': 'external', 'D*EX': 'external', B: 'external', 'B*': 'external' };

function knownVia(d: Device, r: Route): string {
  const o = d.ios!;
  if (r.code.startsWith('O')) return `ospf ${o.ospf[0]?.pid}`;
  if (r.code.startsWith('D')) return `eigrp ${o.eigrp?.[0]?.asn}`;
  if (r.code.startsWith('R')) return 'rip';
  if (r.code.startsWith('B')) return `bgp ${o.bgp?.asn}`;
  return r.code.startsWith('S') ? 'static' : 'connected';
}

export function showRouteFor(topo: Topology, d: Device, ip: string, mask?: string): string {
  const st: DerivedState = getState(topo);
  const routes = st.routes.get(d.id);
  if (!routes) return '% IP routing is not enabled on this device';
  const r = mask ? routes.find((x) => x.prefix === networkOf(ip, mask) && x.mask === mask) : lpm(routes.filter((x) => x.mask !== '0.0.0.0'), ip);
  if (!r) {
    const def = routes.find((x) => x.mask === '0.0.0.0');
    const same = (x: string) => networkOf(x, prefixToMask(classfulBits(ip)));
    return `% ${mask || routes.some((x) => x.mask !== '0.0.0.0' && same(x.prefix) === same(ip)) ? 'Subnet' : 'Network'} not in table${def && !mask ? `\n! PacketShala: packets to ${ip} use the default route (via ${def.nh[0].ip ?? def.nh[0].iface})` : ''}`;
  }
  const via = knownVia(d, r);
  const L = [`Routing entry for ${r.prefix}/${maskToPrefix(r.mask)}`];
  const typ = r.code.startsWith('B') ? (r.ibgp ? 'internal' : 'external') : TYPE[r.code];
  L.push(`  Known via "${via}", distance ${r.ad}, metric ${r.metric}${r.code === 'C' || r.code === 'L' ? ' (connected, via interface)' : ''}${r.tag !== undefined ? `, tag ${r.tag}` : ''}${typ ? `, type ${typ}` : ''}`);
  const red = [
    o(d.ios!.ospf[0]?.redist, 'ospf', d.ios!.ospf[0]?.pid),
    o(d.ios!.eigrp?.[0]?.redist, 'eigrp', d.ios!.eigrp?.[0]?.asn),
    o(d.ios!.rip?.redist, 'rip'),
    o(d.ios!.bgp?.redist, 'bgp', d.ios!.bgp?.asn),
  ].filter(Boolean);
  function o(l: Redist[] | undefined, name: string, id?: number) {
    return l?.some((x) => via.startsWith(x.from)) ? `${name}${id ? ' ' + id : ''}` : '';
  }
  if (red.length) L.push(`  Redistributing via ${red.join(', ')}`);
  if (!['connected', 'static'].includes(via) && r.nh[0]?.ip) L.push(`  Last update from ${r.nh[0].ip} ${r.nh[0].iface ? `on ${r.nh[0].iface}, ` : ''}${viaAge(topo, d, r, r.nh[0].ip)} ago`);
  L.push('  Routing Descriptor Blocks:');
  r.nh.forEach((h, n) => L.push(`  ${n ? ' ' : '*'} ${h.iface && !h.ip ? `directly connected, via ${h.iface}` : `${h.ip}${via === 'static' ? '' : `, from ${h.ip}, ${viaAge(topo, d, r, h.ip!)} ago`}${h.iface ? `, via ${h.iface}` : ''}`}`, `      Route metric is ${r.metric}, traffic share count is 1`));
  return L.join('\n');
}

export function registerRouting(cmd: Reg) {
  registerRedist(cmd);
  registerOspf(cmd);
  registerDistance(cmd);
  registerMaps(cmd);
  registerBgp(cmd);
  cmd(EXEC, 'show ip route <ip:ip>', (c, a) => c.out.push(showRouteFor(c.topo, c.d, str(a, 'ip'))));
  cmd(EXEC, 'show ip route <ip:ip> <ip:mask>', (c, a) => c.out.push(showRouteFor(c.topo, c.d, str(a, 'ip'), str(a, 'mask'))));
}
export { bgpRouterId, shortIfName };
