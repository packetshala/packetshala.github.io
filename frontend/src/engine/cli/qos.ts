// QoS commands of a router: class maps, policy maps, service-policy, and the older queues
// (fair-queue, priority-list, queue-list) with their outputs.
import type { ClassMap, ClassMatch, Device, Iface, IosConfig, PoliceAct, PolicyClass, PolicyMap, QosCount, QueueList, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import { word, type Reg } from './routing';
import { dscpOf, precOf } from './extras';
import { DSCP, nameOfValue } from '../acl';
import { findIface, ifOrder } from '../devices';
import { CLASS_DEFAULT, NBAR, policeActText, policyOf, qosKey } from '../qos';
import { capacity, loadsOf, type ClassLoad, type PortLoad } from '../load';
import { getState } from '../compute';

const RT = 'router,l3switch';
const EXEC = 'user,priv';
const IFM = 'if,subif,ifrange';
const INVALID = "% Invalid input detected at '^' marker.";
const str = (a: Args, k: string) => a[k] as string;
const ios = (c: CliCtx): IosConfig => c.d.ios!;
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const none = <T extends object>(o: T | undefined): T | undefined => (o && Object.keys(o).length ? o : undefined);
const dscpText = (n: number) => nameOfValue(DSCP, n);
const long = (n: number) => (dscpText(n) === String(n) ? `${n}` : `${dscpText(n)} (${n})`);
const PQ = ['high', 'medium', 'normal', 'low'];
const dotted = (m: string) => m.toLowerCase().replace(/[^0-9a-f]/g, '').replace(/^(....)(....)(....)$/, '$1.$2.$3');

/** "match" line as it is written in the configuration */
export function matchText(m: ClassMatch): string {
  const v = m.by === 'dscp' ? m.list!.map(dscpText).join(' ') : (m.list ?? []).join(' ');
  const t = {
    any: 'any',
    acl: `access-group ${/^\d+$/.test(m.v) ? '' : 'name '}${m.v}`,
    class: `class-map ${m.v}`,
    cos: `cos ${v}`,
    dscp: `${m.ip ? 'ip ' : ''}dscp ${v}`,
    prec: `${m.ip ? 'ip ' : ''}precedence ${v}`,
    group: `qos-group ${v}`,
    if: `input-interface ${m.v}`,
    dmac: `destination-address mac ${m.v}`,
    smac: `source-address mac ${m.v}`,
    proto: `protocol ${m.v}${m.http ? ` ${Object.entries(m.http).map(([k, x]) => `${k} "${x}"`).join('')}` : ''}`,
  }[m.by];
  return `${m.not ? 'not ' : ''}${t}`;
}
/** ... and as "show class-map" writes it */
const matchShow = (m: ClassMatch): string => {
  if (m.by === 'dscp') return `${m.not ? 'not ' : ''}${m.ip ? 'ip ' : ''} dscp ${m.list!.map(long).join(' ')}`;
  if (m.by === 'prec') return `${m.not ? 'not ' : ''}${m.ip ? 'ip ' : ''} precedence ${m.list!.join(' ')} `;
  return matchText(m).replace('access-group ', 'access-group  ').replace('access-group  name', 'access-group name');
};
const share = (s: { kbps?: number; percent?: number; remaining?: number }) => (s.kbps !== undefined ? String(s.kbps) : s.percent !== undefined ? `percent ${s.percent}` : `remaining percent ${s.remaining}`);
const policeText = (p: NonNullable<PolicyClass['police']>) => `police cir ${p.cir} bc ${p.bc}${p.be !== undefined ? ` be ${p.be}` : ''}`;

/** lines of a class in a policy map */
function classLines(c: PolicyClass, ind: string): string[] {
  const L: string[] = [];
  if (c.prio) L.push(`${ind}priority ${share(c.prio)}${c.prio.burst !== undefined ? ` ${c.prio.burst}` : ''}`);
  if (c.bw) L.push(`${ind}bandwidth ${share(c.bw)}`);
  if (c.shape) L.push(`${ind}shape average ${c.shape}`);
  if (c.police) {
    L.push(`${ind}${policeText(c.police)}`, `${ind} conform-action ${policeActText(c.police.conform)}`, `${ind} exceed-action ${policeActText(c.police.exceed)}`);
    if (c.police.violate) L.push(`${ind} violate-action ${policeActText(c.police.violate)}`);
  }
  if (c.fair) L.push(`${ind}fair-queue`);
  if (c.wred) L.push(`${ind}random-detect${c.wred === 'dscp' ? ' dscp-based' : c.wred === 'prec' ? ' prec-based' : ''}`);
  for (const [k, v] of Object.entries(c.wredTab ?? {})) L.push(`${ind}random-detect ${k} ${v.join(' ')}`);
  if (c.limit) L.push(`${ind}queue-limit ${c.limit} packets`);
  if (c.set?.dscp !== undefined) L.push(`${ind}set dscp ${dscpText(c.set.dscp)}`);
  if (c.set?.prec !== undefined) L.push(`${ind}set precedence ${c.set.prec}`);
  if (c.set?.cos !== undefined) L.push(`${ind}set cos ${c.set.cos}`);
  if (c.set?.group !== undefined) L.push(`${ind}set qos-group ${c.set.group}`);
  if (c.child) L.push(`${ind}service-policy ${c.child}`);
  return L;
}
/** a policy that is used inside of another one must be written before it */
const childFirst = (l: PolicyMap[]): PolicyMap[] => {
  const out: PolicyMap[] = [];
  const add = (p: PolicyMap, depth: number) => {
    if (out.includes(p) || depth > 5) return;
    for (const c of p.classes) {
      const k = l.find((x) => x.name === c.child);
      if (k) add(k, depth + 1);
    }
    out.push(p);
  };
  for (const p of l) add(p, 0);
  return out;
};
export function qosLines(o: IosConfig): string[] {
  const L: string[] = [];
  const maps = o.classMaps ?? [];
  // a class map that another one names comes first
  for (const c of [...maps].sort((a, b) => Number(a.match.some((m) => m.by === 'class')) - Number(b.match.some((m) => m.by === 'class')))) L.push(`class-map match-${c.any ? 'any' : 'all'} ${c.name}`, ...(c.desc ? [` description ${c.desc}`] : []), ...c.match.map((m) => ` match ${matchText(m)}`));
  if (maps.length) L.push('!');
  for (const p of childFirst(o.policyMaps ?? [])) L.push(`policy-map ${p.name}`, ...(p.desc ? [` description ${p.desc}`] : []), ...p.classes.flatMap((c) => [` class ${c.name}`, ...classLines(c, '  ')]));
  if (o.policyMaps?.length) L.push('!');
  return L;
}
export function queueListLines(o: IosConfig): string[] {
  const L: string[] = [];
  const args = (r: QueueList['rules'][number]) => `${r.list !== undefined ? ` list ${r.list}` : r.tcp !== undefined ? ` tcp ${r.tcp}` : r.udp !== undefined ? ` udp ${r.udp}` : ''}`;
  for (const [n, l] of Object.entries(o.prioLists ?? {})) {
    for (const r of l.rules) L.push(r.proto ? `priority-list ${n} protocol ${r.proto} ${PQ[r.q]}${args(r)}` : `priority-list ${n} default ${PQ[r.q]}`);
    if (l.limits) L.push(`priority-list ${n} queue-limit ${[0, 1, 2, 3].map((q) => l.limits![q]).join(' ')}`);
  }
  for (const [n, l] of Object.entries(o.queueLists ?? {})) {
    for (const r of l.rules) L.push(r.proto ? `queue-list ${n} protocol ${r.proto} ${r.q}${args(r)}` : `queue-list ${n} default ${r.q}`);
    for (const [q, b] of Object.entries(l.bytes ?? {})) L.push(`queue-list ${n} queue ${q} byte-count ${b}`);
    for (const [q, b] of Object.entries(l.limits ?? {})) L.push(`queue-list ${n} queue ${q} limit ${b}`);
  }
  return L;
}
export function qosIfLines(i: Iface): string[] {
  const L: string[] = [];
  if (i.fairQueue) L.push(` fair-queue${i.fairQueue.some((x, n) => x !== [64, 256, 0][n]) ? ` ${i.fairQueue.join(' ')}` : ''}`);
  if (i.prioGroup !== undefined) L.push(` priority-group ${i.prioGroup}`);
  if (i.custList !== undefined) L.push(` custom-queue-list ${i.custList}`);
  if (i.qosIn) L.push(` service-policy input ${i.qosIn}`);
  if (i.qosOut) L.push(` service-policy output ${i.qosOut}`);
  return L;
}
/** "Queueing strategy" of "show interfaces" */
export function queueStrategy(d: Device, i: Iface): string {
  const p = policyOf(d, i.qosOut);
  if (p?.classes.some((c) => c.bw || c.prio || c.shape || c.fair)) return 'Class-based queueing';
  return i.prioGroup !== undefined ? `priority-list ${i.prioGroup}` : i.custList !== undefined ? `custom-list ${i.custList}` : i.fairQueue ? 'weighted fair' : 'fifo';
}

const queues = (c: PolicyClass) => !!(c.bw || c.prio || c.shape || c.fair || c.wred);
/** why a policy cannot be used here */
function problem(topo: Topology, d: Device, i: Iface, pm: PolicyMap, dir: 'in' | 'out'): string | undefined {
  if (dir === 'in') return pm.classes.some(queues) ? 'CBWFQ : Can be enabled as an output feature only' : undefined;
  const bw = i.kind === 'serial' ? i.bandwidth : (getState(topo).phy.get(`${d.id}|${i.name}`)?.speed ?? i.bandwidth / 1000) * 1000;
  let left = Math.floor(bw * 0.99);
  for (const c of pm.classes) {
    const s = c.prio ?? c.bw;
    const need = s?.kbps ?? (s?.percent !== undefined ? Math.floor((bw * s.percent) / 100) : 0);
    if (need > left) return `I/f ${i.name} Class ${c.name} requested bandwidth ${s?.percent !== undefined ? `${s.percent}% ` : ''}${need} (kbps), available only ${left} (kbps)`;
    left -= need;
  }
  return undefined;
}

export function registerQos(cmd: Reg) {
  const conf = (pattern: string, f: (o: IosConfig, a: Args, c: CliCtx) => string | void) =>
    cmd('config', pattern, (c, a) => {
      const e = f(ios(c), a, c);
      if (e) c.out.push(e);
      c.topo.rev++;
    }, { devs: RT });
  const inUse = (d: Device, name: string) => d.interfaces.some((i) => i.qosIn === name || i.qosOut === name) || !!d.ios!.policyMaps?.some((p) => p.classes.some((c) => c.child === name));

  // ------------------------------------------------------------------ class-map
  const openClass = (o: IosConfig, a: Args, c: CliCtx) => {
    const n = str(a, 'n');
    if (n === CLASS_DEFAULT) return '% class-default is a well-known class and is not configurable under class-map';
    let m = o.classMaps?.find((x) => x.name === n);
    if (!m) o.classMaps = [...(o.classMaps ?? []), (m = { name: n, match: [] })];
    if (a.how) {
      const any = str(a, 'how') === 'match-any';
      if (m.match.length && !!m.any !== any) return `% Class-map ${n} is already match-${m.any ? 'any' : 'all'}: delete it first ("no class-map ${n}")`;
      m.any = any || undefined;
    }
    c.s.sub = n;
    c.s.setMode('cmap');
  };
  conf('class-map <word:n>', openClass);
  conf('class-map {match-all|match-any}:how <word:n>', openClass);
  const dropClass = (o: IosConfig, a: Args) => {
    const n = str(a, 'n');
    if (!o.classMaps?.some((x) => x.name === n)) return `% Class-map ${n} not configured`;
    if (o.policyMaps?.some((p) => p.classes.some((c) => c.name === n)) || o.classMaps.some((x) => x.match.some((m) => m.by === 'class' && m.v === n))) return `% Class-map ${n} is being used`;
    o.classMaps = o.classMaps.filter((x) => x.name !== n);
    if (!o.classMaps.length) delete o.classMaps;
  };
  conf('no class-map <word:n>', dropClass);
  conf('no class-map {match-all|match-any}:how <word:n>', dropClass);
  const cur = (c: CliCtx): ClassMap | undefined => ios(c).classMaps?.find((x) => x.name === c.s.sub);
  const same = (a: ClassMatch, b: ClassMatch) => matchText(a) === matchText(b);
  /** "match X", "match not X" and the "no" forms */
  const match = (pattern: string, f: (a: Args, c: CliCtx) => ClassMatch | string) => {
    for (const not of [false, true])
      for (const no of [false, true])
        cmd('cmap', `${no ? 'no ' : ''}match ${not ? 'not ' : ''}${pattern}`, (c, a) => {
          const m = cur(c);
          const x = f(a, c);
          if (!m) return;
          if (typeof x === 'string') return void c.out.push(x);
          if (not) x.not = true;
          m.match = no ? m.match.filter((y) => !same(x, y)) : m.match.some((y) => same(x, y)) ? m.match : [...m.match, x];
          c.topo.rev++;
        }, { devs: RT });
  };
  const list = (text: string, f: (t: string) => number | undefined): number[] | undefined => {
    const l = text.trim().split(/\s+/).map(f);
    return l.length > 8 || l.some((x) => x === undefined) ? undefined : (l as number[]);
  };
  for (const ip of ['', 'ip ']) {
    match(`${ip}dscp <rest:dscp>`, (a) => {
      const l = list(str(a, 'dscp'), dscpOf);
      return l ? { by: 'dscp', v: '', list: l, ...(ip ? { ip: true } : {}) } : INVALID;
    });
    match(`${ip}precedence <rest:prec>`, (a) => {
      const l = list(str(a, 'prec'), precOf);
      return l ? { by: 'prec', v: '', list: l, ...(ip ? { ip: true } : {}) } : INVALID;
    });
  }
  match('cos <num:cos:0-7>', (a) => ({ by: 'cos', v: '', list: [Number(a.cos)] }));
  match('qos-group <num:group:0-1023>', (a) => ({ by: 'group', v: '', list: [Number(a.group)] }));
  match('access-group <num:acl:1-2699>', (a) => ({ by: 'acl', v: String(Number(a.acl)) }));
  match('access-group name <word:acl>', (a) => ({ by: 'acl', v: str(a, 'acl') }));
  match('class-map <word:n>', (a, c) => (str(a, 'n') === c.s.sub ? '% A class map cannot match itself' : ios(c).classMaps?.some((x) => x.name === str(a, 'n')) ? { by: 'class', v: str(a, 'n') } : `% Class-map ${str(a, 'n')} not configured`));
  match('input-interface <if:if>', (a, c) => {
    const i = findIface(c.d, str(a, 'if'));
    return i ? { by: 'if', v: i.name } : '% Invalid interface';
  });
  match('destination-address mac <mac:mac>', (a) => ({ by: 'dmac', v: dotted(str(a, 'mac')) }));
  match('source-address mac <mac:mac>', (a) => ({ by: 'smac', v: dotted(str(a, 'mac')) }));
  match('any', () => ({ by: 'any', v: '' }));
  match(`protocol {${Object.keys(NBAR).join('|')}}:p`, (a) => ({ by: 'proto', v: str(a, 'p') }));
  match('protocol http {host|url|mime}:k <word:text>', (a) => ({ by: 'proto', v: 'http', http: { [str(a, 'k')]: str(a, 'text').replace(/"/g, '') } }));
  cmd('cmap', 'description <rest:text>', (c, a) => void (cur(c) && (cur(c)!.desc = str(a, 'text'))));
  cmd('cmap', 'no description [<rest:text>]', (c) => void delete cur(c)?.desc);
  cmd('cmap', 'rename <word:n>', (c, a) => {
    const m = cur(c);
    if (!m) return;
    if (ios(c).classMaps!.some((x) => x.name === str(a, 'n'))) return void c.out.push(`% Class-map ${str(a, 'n')} already exists`);
    for (const p of ios(c).policyMaps ?? []) for (const x of p.classes) if (x.name === m.name) x.name = str(a, 'n');
    m.name = c.s.sub = str(a, 'n');
    c.topo.rev++;
  });

  // ------------------------------------------------------------------ policy-map
  conf('policy-map <word:n>', (o, a, c) => {
    if (!o.policyMaps?.some((x) => x.name === str(a, 'n'))) o.policyMaps = [...(o.policyMaps ?? []), { name: str(a, 'n'), classes: [] }];
    c.s.sub = str(a, 'n');
    c.s.setMode('pmap');
  });
  conf('no policy-map <word:n>', (o, a, c) => {
    const n = str(a, 'n');
    if (!policyOf(c.d, n)) return `% policy map ${n} not configured`;
    if (inUse(c.d, n)) return `% Policy-map ${n} is being used`;
    o.policyMaps = o.policyMaps!.filter((x) => x.name !== n);
    if (!o.policyMaps.length) delete o.policyMaps;
  });
  const pm = (c: CliCtx): PolicyMap | undefined => policyOf(c.d, c.s.sub.split('|')[0]);
  const PM = 'pmap,pclass,ppolice';
  cmd(PM, 'class <word:cl>', (c, a) => {
    const p = pm(c);
    const n = word(str(a, 'cl'), [CLASS_DEFAULT]) === CLASS_DEFAULT && str(a, 'cl').length > 6 ? CLASS_DEFAULT : str(a, 'cl');
    if (!p) return;
    if (n !== CLASS_DEFAULT && !ios(c).classMaps?.some((x) => x.name === n)) return void c.out.push(`% class map ${n} not configured`);
    if (!p.classes.some((x) => x.name === n)) {
      // class-default is always the last one
      const at = p.classes.findIndex((x) => x.name === CLASS_DEFAULT);
      p.classes.splice(at < 0 ? p.classes.length : at, 0, { name: n });
    }
    c.s.sub = `${p.name}|${n}`;
    c.s.setMode('pclass');
    c.topo.rev++;
  });
  cmd('pmap', 'no class <word:cl>', (c, a) => {
    const p = pm(c);
    if (p) p.classes = p.classes.filter((x) => x.name !== str(a, 'cl'));
    c.topo.rev++;
  });
  cmd('pmap', 'description <rest:text>', (c, a) => void (pm(c) && (pm(c)!.desc = str(a, 'text'))));
  cmd('pmap', 'no description [<rest:text>]', (c) => void delete pm(c)?.desc);
  const edit = (pattern: string, f: (x: PolicyClass, a: Args, c: CliCtx, p: PolicyMap) => string | void, mode = 'pclass,ppolice') =>
    cmd(mode, pattern, (c, a) => {
      const p = pm(c);
      const x = p?.classes.find((y) => y.name === c.s.sub.split('|')[1]);
      if (!p || !x) return;
      const old = structuredClone(x);
      let e = f(x, a, c, p);
      // an interface uses the policy already: does it still fit?
      if (!e) for (const i of c.d.interfaces) for (const [n, dir] of [[i.qosIn, 'in'], [i.qosOut, 'out']] as const) if (!e && n && policyOf(c.d, n) === p) e = problem(c.topo, c.d, i, p, dir);
      if (e) {
        for (const k of Object.keys(x) as (keyof PolicyClass)[]) delete x[k];
        Object.assign(x, old);
        c.out.push(e);
      }
      c.topo.rev++;
    });
  const units = (p: PolicyMap, x: PolicyClass, k: 'kbps' | 'percent' | 'remaining') => (p.classes.some((y) => y !== x && y.bw && y.bw[k] === undefined) ? '% All classes with bandwidth should have consistent units' : undefined);
  const bw = (k: 'kbps' | 'percent' | 'remaining') => (x: PolicyClass, a: Args, _c: CliCtx, p: PolicyMap) => {
    if (x.prio) return '% Must deconfigure priority in this class before issuing this command';
    x.bw = { [k]: Number(a.kbps ?? a.pc) };
    return units(p, x, k);
  };
  edit('bandwidth <num:kbps:8-2000000>', bw('kbps'));
  edit('bandwidth percent <num:pc:1-100>', bw('percent'));
  edit('bandwidth remaining percent <num:pc:1-100>', bw('remaining'));
  edit('no bandwidth [<rest:x>]', (x) => void delete x.bw);
  const prio = (k: 'kbps' | 'percent') => (x: PolicyClass, a: Args) => {
    if (x.name === CLASS_DEFAULT) return '% priority is not possible in class-default';
    if (x.bw || x.shape) return `% Must deconfigure ${x.bw ? 'bandwidth' : 'shape'} in this class before issuing this command`;
    x.prio = { [k]: Number(a.kbps ?? a.pc), ...(a.burst !== undefined ? { burst: Number(a.burst) } : {}) };
  };
  edit('priority <num:kbps:8-2000000>', prio('kbps'));
  edit('priority <num:kbps:8-2000000> <num:burst:32-2000000>', prio('kbps'));
  edit('priority percent <num:pc:1-100>', prio('percent'));
  edit('priority percent <num:pc:1-100> <num:burst:32-2000000>', prio('percent'));
  edit('no priority [<rest:x>]', (x) => void delete x.prio);
  edit('shape average <num:bps:8000-154400000>', (x, a) => {
    if (x.prio) return '% Must deconfigure priority in this class before issuing this command';
    x.shape = Number(a.bps);
  });
  edit('no shape average [<rest:x>]', (x) => void delete x.shape);
  edit('queue-limit <num:packets:1-4096> [packets]', (x, a) => void (x.limit = Number(a.packets)));
  edit('no queue-limit [<rest:x>]', (x) => void delete x.limit);
  edit('fair-queue', (x) => (x.prio ? '% fair-queue is not possible in a priority class' : void (x.fair = true)));
  edit('no fair-queue', (x) => void delete x.fair);
  const red = (x: PolicyClass) => (x.prio ? '% random-detect is not possible in a priority class' : !x.bw && !x.shape && !x.fair && x.name !== CLASS_DEFAULT ? "% Must configure 'bandwidth', 'shape' or 'fair-queue' before 'random-detect'" : undefined);
  edit('random-detect', (x) => red(x) ?? void (x.wred = x.wred ?? 'plain'));
  edit('random-detect {dscp-based|prec-based}:by', (x, a) => red(x) ?? void ((x.wred = str(a, 'by') === 'dscp-based' ? 'dscp' : 'prec'), delete x.wredTab));
  edit('no random-detect [{dscp-based|prec-based}]', (x) => {
    delete x.wred;
    delete x.wredTab;
  });
  for (const w of ['dscp <word:v>', 'precedence <word:v>']) {
    const kind = w.split(' ')[0] as 'dscp' | 'precedence';
    const no = (a: Args) => (kind === 'dscp' ? dscpOf(str(a, 'v')) : precOf(str(a, 'v')));
    for (const den of ['', ' <num:den:1-65535>'])
      edit(`random-detect ${w} <num:min:1-4096> <num:max:1-4096>${den}`, (x, a) => {
        const e = red(x);
        const n = no(a);
        if (e) return e;
        if (n === undefined) return INVALID;
        if (Number(a.min) >= Number(a.max)) return '% The minimum threshold must be lower than the maximum threshold';
        const by = kind === 'dscp' ? 'dscp' : 'prec';
        if (x.wred && x.wred !== 'plain' && x.wred !== by) return `% random-detect is ${x.wred === 'dscp' ? 'dscp' : 'prec'}-based here`;
        x.wred = by;
        x.wredTab = { ...x.wredTab, [`${kind} ${n}`]: [Number(a.min), Number(a.max), Number(a.den ?? 10)] };
      });
    edit(`no random-detect ${w} [<rest:x>]`, (x, a) => {
      if (x.wredTab) delete x.wredTab[`${kind} ${no(a)}`];
      x.wredTab = none(x.wredTab);
    });
  }
  const set = (pattern: string, k: keyof NonNullable<PolicyClass['set']>, f: (a: Args) => number | undefined) => {
    edit(`set ${pattern}`, (x, a) => {
      const n = f(a);
      if (n === undefined) return INVALID;
      const s = { ...x.set, [k]: n };
      // there is one mark in the IP header only
      if (k === 'dscp') delete s.prec;
      if (k === 'prec') delete s.dscp;
      x.set = s;
    });
    edit(`no set ${pattern.replace(/<.*/, '')}[<rest:x>]`, (x) => {
      if (x.set) delete x.set[k];
      x.set = none(x.set);
    });
  };
  for (const ip of ['', 'ip ']) {
    set(`${ip}dscp <word:v>`, 'dscp', (a) => dscpOf(str(a, 'v')));
    set(`${ip}precedence <word:v>`, 'prec', (a) => precOf(str(a, 'v')));
  }
  set('cos <num:cos:0-7>', 'cos', (a) => Number(a.cos));
  set('qos-group <num:group:0-1023>', 'group', (a) => Number(a.group));
  edit('service-policy <word:n>', (x, a, c, p) => {
    const k = policyOf(c.d, str(a, 'n'));
    if (!k) return `% policy map ${str(a, 'n')} not configured`;
    if (k === p) return '% A policy map cannot use itself';
    if (!x.shape && !x.bw && x.name !== CLASS_DEFAULT) return "% The class needs 'shape average' or 'bandwidth' for a policy inside of it";
    x.child = k.name;
  });
  edit('no service-policy [<word:n>]', (x) => void delete x.child);

  // ---- police
  const action = (t: string[]): PoliceAct | undefined => {
    const w = word(t.shift(), ['transmit', 'drop', 'set-dscp-transmit', 'set-prec-transmit']);
    if (!w) return undefined;
    if (w === 'transmit' || w === 'drop') return { do: w };
    const v = w === 'set-dscp-transmit' ? dscpOf(t.shift() ?? '') : precOf(t.shift() ?? '');
    return v === undefined ? undefined : { do: w === 'set-dscp-transmit' ? 'dscp' : 'prec', v };
  };
  const police = (x: PolicyClass, a: Args, c: CliCtx): string | void => {
    const cir = Number(a.cir);
    const p: NonNullable<PolicyClass['police']> = { cir, bc: Math.max(1500, Math.floor(cir / 32)), conform: { do: 'transmit' }, exceed: { do: 'drop' } };
    const t = (str(a, 'x') ?? '').split(/\s+/).filter(Boolean);
    let n = 0;
    while (t.length) {
      const w = t.shift()!;
      const num = (v: string | undefined) => (/^\d+$/.test(v ?? '') ? Number(v) : undefined);
      if (num(w) !== undefined && n < 2) {
        if (n++) p.be = num(w);
        else p.bc = num(w)!;
        continue;
      }
      const k = word(w, ['bc', 'be', 'conform-action', 'exceed-action', 'violate-action']);
      if (k === 'bc' || k === 'be') {
        const v = num(t.shift());
        if (v === undefined) return INVALID;
        p[k] = v;
        continue;
      }
      const act = k && action(t);
      if (!act) return INVALID;
      if (k === 'conform-action') p.conform = act;
      else if (k === 'exceed-action') p.exceed = act;
      else p.violate = act;
    }
    if (p.bc < 1000) return '% The burst must be 1000 bytes or more';
    // the violate action needs the second bucket
    if (p.violate && p.be === undefined) p.be = p.bc;
    x.police = p;
    c.s.setMode('ppolice');
  };
  edit('police <num:cir:8000-2000000000> [<rest:x>]', police);
  edit('police cir <num:cir:8000-2000000000> [<rest:x>]', police);
  edit('no police [<rest:x>]', (x) => void delete x.police);
  for (const [w, k] of [['conform-action', 'conform'], ['exceed-action', 'exceed'], ['violate-action', 'violate']] as const)
    edit(`${w} <rest:act>`, (x, a) => {
      const act = action(str(a, 'act').split(/\s+/));
      if (!act) return INVALID;
      if (!x.police) return '% Configure "police" first';
      x.police[k] = act;
      if (k === 'violate') x.police.be = x.police.be ?? x.police.bc;
    }, 'ppolice');

  // ------------------------------------------------------------------ interface
  const face = (pattern: string, f: (i: Iface, a: Args, c: CliCtx) => string | void) =>
    cmd(IFM, pattern, (c, a) => {
      for (const n of c.s.ifaces) {
        const i = findIface(c.d, n);
        const e = i && f(i, a, c);
        if (e) {
          c.out.push(e);
          break;
        }
      }
      c.topo.rev++;
    }, { devs: RT });
  face('service-policy {input|output}:dir <word:n>', (i, a, c) => {
    const n = str(a, 'n');
    const p = policyOf(c.d, n);
    const dir = str(a, 'dir') === 'input' ? 'in' : 'out';
    if (!p) return `% policy map ${n} not configured`;
    const old = dir === 'in' ? i.qosIn : i.qosOut;
    if (old && old !== n) return `Policy map ${old} is already attached`;
    const e = problem(c.topo, c.d, i, p, dir);
    if (e) return e;
    if (dir === 'out' && p.classes.some(queues) && (i.fairQueue || i.prioGroup !== undefined || i.custList !== undefined)) return `% The interface uses ${queueStrategy(c.d, i)} queueing. Remove it first`;
    if (dir === 'in') i.qosIn = n;
    else i.qosOut = n;
  });
  face('no service-policy {input|output}:dir [<word:n>]', (i, a) => void (str(a, 'dir') === 'input' ? delete i.qosIn : delete i.qosOut));
  const busy = (i: Iface, c: CliCtx) => (policyOf(c.d, i.qosOut)?.classes.some(queues) ? 'Must remove the service-policy output first' : undefined);
  const fair = (i: Iface, a: Args, c: CliCtx) => {
    const e = busy(i, c);
    if (e) return e;
    delete i.prioGroup;
    delete i.custList;
    i.fairQueue = [Number(a.thr ?? 64), Number(a.dyn ?? 256), Number(a.res ?? 0)];
  };
  face('fair-queue', fair);
  face('fair-queue <num:thr:1-4096>', fair);
  face('fair-queue <num:thr:1-4096> <num:dyn:16-4096>', fair);
  face('fair-queue <num:thr:1-4096> <num:dyn:16-4096> <num:res:0-1000>', fair);
  face('no fair-queue [<rest:x>]', (i) => void delete i.fairQueue);
  face('priority-group <num:n:1-16>', (i, a, c) => {
    const e = busy(i, c);
    if (e) return e;
    delete i.fairQueue;
    delete i.custList;
    i.prioGroup = Number(a.n);
  });
  face('no priority-group [<num:n:1-16>]', (i) => void delete i.prioGroup);
  face('custom-queue-list <num:n:1-16>', (i, a, c) => {
    const e = busy(i, c);
    if (e) return e;
    delete i.fairQueue;
    delete i.prioGroup;
    i.custList = Number(a.n);
  });
  face('no custom-queue-list [<num:n:1-16>]', (i) => void delete i.custList);

  registerLists(conf);
  registerShow(cmd);
}

// ---------------------------------------------------------------------------
// priority-list, queue-list
// ---------------------------------------------------------------------------
function registerLists(conf: (pattern: string, f: (o: IosConfig, a: Args, c: CliCtx) => string | void) => void) {
  const both = [['priority-list', 'prioLists', `{${PQ.join('|')}}:q`], ['queue-list', 'queueLists', '<num:q:0-16>']] as const;
  for (const [w, field, q] of both) {
    const L = `${w} <num:n:1-16>`;
    const qn = (a: Args) => (field === 'prioLists' ? PQ.indexOf(str(a, 'q')) : Number(a.q));
    const get = (o: IosConfig, a: Args): QueueList => ((o[field] = o[field] ?? {})[Number(a.n)] = o[field]![Number(a.n)] ?? { rules: [] });
    const clean = (o: IosConfig, a: Args) => {
      const l = o[field]?.[Number(a.n)];
      if (l && !l.rules.length && !none(l.bytes) && !none(l.limits)) delete o[field]![Number(a.n)];
      o[field] = none(o[field]);
    };
    const args = ['', ' list <num:acl:1-2699>', ' tcp <num:tcp:0-65535>', ' udp <num:udp:0-65535>'];
    for (const p of ['ip', 'ipv6'] as const)
      for (const x of p === 'ip' ? args : ['']) {
        const rule = (a: Args) => ({ q: qn(a), proto: p, ...(a.acl !== undefined ? { list: Number(a.acl) } : {}), ...(a.tcp !== undefined ? { tcp: Number(a.tcp) } : {}), ...(a.udp !== undefined ? { udp: Number(a.udp) } : {}) });
        const eq = (r: QueueList['rules'][number], s: QueueList['rules'][number]) => r.proto === s.proto && r.list === s.list && r.tcp === s.tcp && r.udp === s.udp;
        conf(`${L} protocol ${p} ${q}${x}`, (o, a) => {
          const l = get(o, a);
          const r = rule(a);
          const at = l.rules.findIndex((y) => eq(y, r));
          if (at >= 0) l.rules[at] = r;
          else l.rules.push(r);
        });
        conf(`no ${L} protocol ${p} ${q}${x}`, (o, a) => {
          const l = get(o, a);
          l.rules = l.rules.filter((y) => !eq(y, rule(a)));
          clean(o, a);
        });
      }
    conf(`${L} default ${q}`, (o, a) => {
      const l = get(o, a);
      l.rules = [...l.rules.filter((r) => r.proto), { q: qn(a) }];
    });
    conf(`no ${L} default [${q}]`, (o, a) => {
      const l = get(o, a);
      l.rules = l.rules.filter((r) => r.proto);
      clean(o, a);
    });
    conf(`no ${L}`, (o, a) => {
      if (o[field]) delete o[field]![Number(a.n)];
      o[field] = none(o[field]);
    });
  }
  conf('priority-list <num:n:1-16> queue-limit <num:hi:0-32767> <num:me:0-32767> <num:no:0-32767> <num:lo:0-32767>', (o, a) => {
    const l = ((o.prioLists = o.prioLists ?? {})[Number(a.n)] = o.prioLists![Number(a.n)] ?? { rules: [] });
    l.limits = { 0: Number(a.hi), 1: Number(a.me), 2: Number(a.no), 3: Number(a.lo) };
  });
  conf('no priority-list <num:n:1-16> queue-limit', (o, a) => void delete o.prioLists?.[Number(a.n)]?.limits);
  const q = (o: IosConfig, a: Args) => ((o.queueLists = o.queueLists ?? {})[Number(a.n)] = o.queueLists![Number(a.n)] ?? { rules: [] });
  const put = (o: IosConfig, a: Args) => {
    const l = q(o, a);
    if (a.bytes !== undefined) l.bytes = { ...l.bytes, [Number(a.q)]: Number(a.bytes) };
    if (a.limit !== undefined) l.limits = { ...l.limits, [Number(a.q)]: Number(a.limit) };
  };
  conf('queue-list <num:n:1-16> queue <num:q:0-16> byte-count <num:bytes:1-16777215>', put);
  conf('queue-list <num:n:1-16> queue <num:q:0-16> byte-count <num:bytes:1-16777215> limit <num:limit:0-32767>', put);
  conf('queue-list <num:n:1-16> queue <num:q:0-16> limit <num:limit:0-32767>', put);
  conf('queue-list <num:n:1-16> queue <num:q:0-16> limit <num:limit:0-32767> byte-count <num:bytes:1-16777215>', put);
  conf('no queue-list <num:n:1-16> queue <num:q:0-16> {byte-count|limit}:k [<rest:x>]', (o, a) => {
    const l = q(o, a);
    const f = str(a, 'k') === 'limit' ? 'limits' : 'bytes';
    delete l[f]?.[Number(a.q)];
    l[f] = none(l[f]);
  });
}

// ---------------------------------------------------------------------------
// show
// ---------------------------------------------------------------------------
const whole = (n: number | undefined) => Math.round(n ?? 0);
export function showPolicyInterface(topo: Topology, d: Device, i: Iface, only?: 'in' | 'out'): string {
  const L: string[] = [];
  const every = '5 minute';
  const load = loadsOf(topo);
  const cap = capacity(topo, getState(topo), d.id, i.kind === 'subif' ? i.parent! : i.name);
  for (const [dir, name] of [['in', i.qosIn], ['out', i.qosOut]] as const) {
    const pm = policyOf(d, name);
    if (!pm || (only && only !== dir)) continue;
    const port = dir === 'out' ? load.ports.get(`${d.id}|${i.kind === 'subif' ? i.parent! : i.name}`) : undefined;
    if (!L.length) L.push(` ${i.name} `);
    L.push('', `  Service-policy ${dir === 'in' ? 'input' : 'output'}: ${pm.name}`, '');
    policyShow(d, pm, i, dir, '', port, 4, cap, L, every, load.policers);
  }
  return L.join('\n');
}
function policyShow(d: Device, pm: PolicyMap, i: Iface, dir: 'in' | 'out', where: string, port: PortLoad | undefined, ind: number, cap: number, L: string[], every: string, pol: Map<string, { ok: number; ex: number }>) {
  const s = ' '.repeat(ind);
  const count = (p: string): QosCount => d.runtime.qos?.[qosKey(i.name, dir, p)] ?? { n: 0, b: 0 };
  const classes = [...pm.classes.filter((c) => c.name !== CLASS_DEFAULT), pm.classes.find((c) => c.name === CLASS_DEFAULT) ?? { name: CLASS_DEFAULT }];
  const queue = (n: QosCount, l: ClassLoad | undefined, limit: number, more = '') => [`${s}  Queueing`, `${s}  queue limit ${limit} packets`, `${s}  (queue depth/total drops/no-buffer drops${more ? '/flowdrops' : ''}) ${Math.min(l?.depth ?? 0, limit)}/${whole(n.drop)}/0${more}`, `${s}  (pkts output/bytes output) ${whole(n.n - (n.drop ?? 0))}/${whole(n.b * (n.n ? 1 - (n.drop ?? 0) / n.n : 1))}`];
  const bps = (kbps: number | undefined) => String(Math.round((kbps ?? 0) * 1000)).padStart(4, '0');
  const llq = classes.filter((c) => c.prio);
  if (llq.length) {
    const sum = llq.map((c) => count(`${where}${pm.name}>${c.name}`)).reduce((a, b) => ({ n: a.n + b.n, b: a.b + b.b, drop: (a.drop ?? 0) + (b.drop ?? 0) }), { n: 0, b: 0, drop: 0 });
    L.push(`${s}queue stats for all priority classes:`, ...queue(sum, undefined, llq[0].limit ?? 64), '');
  }
  for (const c of classes) {
    const path = `${where}${pm.name}>${c.name}`;
    const n = count(path);
    const l = port?.classes.get(`${pm.name}>${c.name}`);
    const cm = d.ios!.classMaps?.find((x) => x.name === c.name);
    const pk = c.police && pol.get(`${d.id}|${qosKey(i.name, dir, path)}`);
    const dropped = (l ? l.offered - l.sent : 0) + (pk && c.police!.exceed.do === 'drop' ? pk.ex : 0);
    L.push(`${s}Class-map: ${c.name} (match-${c.name === CLASS_DEFAULT || cm?.any ? 'any' : 'all'})  `, `${s}  ${whole(n.n)} packets, ${whole(n.b)} bytes`, `${s}  ${every} offered rate ${bps(l?.offered ?? (pk ? pk.ok + pk.ex : 0))} bps, drop rate ${bps(dropped)} bps`);
    if (c.name === CLASS_DEFAULT) L.push(`${s}  Match: any `);
    for (const m of cm?.match ?? []) L.push(`${s}  Match: ${matchShow(m)}`);
    if (c.name !== CLASS_DEFAULT && !cm?.match.length) L.push(`${s}  Match: none `);
    if (c.prio) {
      const k = c.prio.kbps ?? Math.floor((cap * c.prio.percent!) / 100);
      L.push(`${s}  Priority: ${c.prio.percent !== undefined ? `${c.prio.percent}% (${k} kbps)` : `${k} kbps`}, burst bytes ${c.prio.burst ?? Math.round((k * 1000) / 8 / 5)}, b/w exceed drops: ${whole(n.drop)}`, `${s}  `);
    } else if (c.bw || c.shape || c.fair || c.limit) {
      L.push(...queue(n, l, c.limit ?? 64, c.fair ? '/0' : ''));
      if (c.shape) L.push(`${s}  shape (average) cir ${c.shape}, bc ${Math.round(c.shape / 250)}, be ${Math.round(c.shape / 250)}`, `${s}  target shape rate ${c.shape}`);
      if (c.bw) L.push(`${s}  bandwidth ${c.bw.percent !== undefined ? `${c.bw.percent}% (${Math.floor((cap * c.bw.percent) / 100)} kbps)` : c.bw.remaining !== undefined ? `remaining ${c.bw.remaining}%` : `${c.bw.kbps} kbps`}`);
      if (c.fair) L.push(`${s}  Fair-queue: per-flow queue limit 16 packets`);
      if (c.wred) L.push(`${s}  Exp-weight-constant: 9 (1/512)`, `${s}  Mean queue depth: ${Math.min(l?.depth ?? 0, c.limit ?? 64)} packets`, `${s}  random-detect ${c.wred === 'dscp' ? 'dscp' : 'precedence'}-based`);
    }
    if (c.police) {
      const q = c.police;
      const act = (title: string, p: number | undefined, b: number | undefined, a: PoliceAct) => [`${s}    ${title} ${whole(p)} packets, ${whole(b)} bytes; actions:`, `${s}      ${policeActText(a)} `];
      L.push(`${s}  police:`, `${s}      cir ${q.cir} bps, bc ${q.bc} bytes${q.be !== undefined ? `, be ${q.be} bytes` : ''}`, ...act('conformed', n.ok, n.okB, q.conform), ...act('exceeded', n.ex, n.exB, q.exceed), ...(q.violate ? act('violated', n.vi, n.viB, q.violate) : []), `${s}    conformed ${bps(pk?.ok)} bps, exceeded ${bps(pk?.ex)} bps${q.violate ? ', violated 0000 bps' : ''}`);
    }
    if (c.set) {
      L.push(`${s}  QoS Set`);
      for (const [k, v] of Object.entries(c.set)) L.push(`${s}    ${k === 'dscp' ? `dscp ${dscpText(v)}` : k === 'prec' ? `precedence ${v}` : k === 'group' ? `qos-group ${v}` : `cos ${v}`}`, `${s}      Packets marked ${whole(n.mark)}`);
    }
    const child = policyOf(d, c.child);
    if (child) {
      L.push('', `${s}  Service-policy : ${child.name}`, '');
      policyShow(d, child, i, dir, `${path}/`, port, ind + 4, c.shape ? c.shape / 1000 : cap, L, every, pol);
    } else L.push('');
  }
}

function registerShow(cmd: Reg) {
  const show = (p: string, f: (c: CliCtx, a: Args) => string) => cmd(EXEC, `show ${p}`, (c, a) => c.out.push(f(c, a)), { devs: RT });
  show('class-map', (c) => {
    const L = [' Class Map match-any class-default (id 0)', '   Match any ', ''];
    (ios(c).classMaps ?? []).forEach((m, n) => L.push(...classShow(m, n + 1)));
    return L.join('\n');
  });
  const classShow = (m: ClassMap, id: number) => [` Class Map match-${m.any ? 'any' : 'all'} ${m.name} (id ${id})`, ...(m.desc ? [`   Description: ${m.desc}`] : []), ...(m.match.length ? m.match.map((x) => `   Match ${matchShow(x)}`) : ['   Match none ']), ''];
  show('class-map <word:n>', (c, a) => {
    const n = (ios(c).classMaps ?? []).findIndex((x) => x.name === str(a, 'n'));
    return n < 0 ? `% class map ${str(a, 'n')} not found` : classShow(ios(c).classMaps![n], n + 1).join('\n');
  });
  const pmShow = (p: PolicyMap) => [
    `  Policy Map ${p.name}`,
    ...p.classes.flatMap((c) => [
      `    Class ${c.name}`,
      ...classLines(c, '      ').flatMap((l) => {
        const t = l.trim();
        if (/^priority \d+$/.test(t)) return [`${l} (kbps)`];
        if (/^bandwidth \d+$/.test(t)) return [`${l} (kbps)`];
        if (/^(bandwidth|priority) .*percent/.test(t)) return [`${l} (%)`];
        if (/^shape average/.test(t)) return ['      Average Rate Traffic Shaping', `      cir ${c.shape} (bps)`];
        return [l];
      }),
    ]),
    '',
  ];
  show('policy-map', (c) => (ios(c).policyMaps ?? []).flatMap(pmShow).join('\n'));
  show('policy-map <word:n>', (c, a) => {
    const p = policyOf(c.d, str(a, 'n'));
    return p ? pmShow(p).join('\n') : `% policy map ${str(a, 'n')} not configured`;
  });
  show('policy-map interface', (c) => ifOrder(c.d).map((i) => showPolicyInterface(c.topo, c.d, i)).filter(Boolean).join('\n'));
  for (const w of ['', ' {input|output}:dir'])
    show(`policy-map interface <if:if>${w}`, (c, a) => {
      const i = findIface(c.d, str(a, 'if'));
      return i ? showPolicyInterface(c.topo, c.d, i, a.dir ? (str(a, 'dir') === 'input' ? 'in' : 'out') : undefined) : '% Invalid interface';
    });
  const fair = (d: Device) => ['Current fair queue configuration:', '', '  Interface           Discard    Dynamic  Reserved  Link    Priority', '                      threshold  queues   queues    queues  queues', ...d.interfaces.filter((i) => i.fairQueue).map((i) => `  ${pad(i.name, 20)}${pad(i.fairQueue![0], 11)}${pad(i.fairQueue![1], 9)}${pad(i.fairQueue![2], 10)}${pad(8, 8)}1`), ''];
  const args = (r: QueueList['rules'][number]) => (r.proto ? `protocol ${pad(r.proto, 12)}${r.list !== undefined ? `list ${r.list}` : r.tcp !== undefined ? `tcp port ${r.tcp}` : r.udp !== undefined ? `udp port ${r.udp}` : ''}` : 'default').trimEnd();
  const prioText = (o: IosConfig) => ['Current priority queue configuration:', '', 'List   Queue  Args', ...Object.entries(o.prioLists ?? {}).flatMap(([n, l]) => [...l.rules.map((r) => `${pad(n, 7)}${pad(PQ[r.q], 7)}${args(r)}`), ...Object.entries(l.limits ?? {}).map(([q, x]) => `${pad(n, 7)}${pad(PQ[Number(q)], 7)}limit ${x}`)]), ''];
  const custText = (o: IosConfig) => ['Current custom queue configuration:', '', 'List   Queue  Args', ...Object.entries(o.queueLists ?? {}).flatMap(([n, l]) => [...l.rules.map((r) => `${pad(n, 7)}${pad(r.q, 7)}${args(r)}`), ...[...new Set([...Object.keys(l.bytes ?? {}), ...Object.keys(l.limits ?? {})])].map((q) => `${pad(n, 7)}${pad(q, 7)}${l.bytes?.[Number(q)] ? `byte-count ${l.bytes[Number(q)]}` : ''}${l.limits?.[Number(q)] ? ` limit ${l.limits[Number(q)]}` : ''}`.trimEnd())]), ''];
  show('queueing', (c) => [...fair(c.d), ...prioText(ios(c)), ...custText(ios(c))].join('\n'));
  show('queueing {fair|priority|custom}:k', (c, a) => (str(a, 'k') === 'fair' ? fair(c.d) : str(a, 'k') === 'priority' ? prioText(ios(c)) : custText(ios(c))).join('\n'));
  show('queue <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return '% Invalid interface';
    const p = loadsOf(c.topo).ports.get(`${c.d.id}|${i.name}`);
    const how = queueStrategy(c.d, i);
    const depth = [...(p?.classes.values() ?? [])].reduce((m, x) => Math.max(m, x.depth), 0);
    const drops = whole(c.d.runtime.ctr?.[i.name]?.drop);
    if (how === 'fifo') return `'Show queue' not supported with FIFO queueing.`;
    if (how !== 'weighted fair') return `  Queueing strategy: ${how}\n  ${how === 'Class-based queueing' ? `See "show policy-map interface ${i.name}"` : `Total output drops: ${drops}\n${[...(p?.classes ?? [])].map(([q, x]) => `  Queue ${how.startsWith('prio') ? PQ[Number(q)] : q}: offered ${whole(x.offered)} kbps, sent ${whole(x.sent)} kbps, ${x.depth} packets wait`).join('\n')}`}`;
    const [thr, dyn] = i.fairQueue!;
    return [`  Input queue: 0/${i.holdQueue?.in ?? 75}/0/0 (size/max/drops/flushes); Total output drops: ${drops}`, '  Queueing strategy: weighted fair', `  Output queue: ${Math.min(depth, thr)}/1000/${thr}/${drops} (size/max total/threshold/drops)`, `     Conversations  ${p?.flows.size ?? 0}/${p?.flows.size ?? 0}/${dyn} (active/max active/max total)`, '     Reserved Conversations 0/0 (allocated/max allocated)', `     Available Bandwidth ${Math.floor(i.bandwidth * 0.75)} kilobits/sec`].join('\n');
  });
  show('ip nbar port-map', () => Object.entries(NBAR).filter(([, n]) => n.tcp || n.udp).flatMap(([k, n]) => [...(n.udp ? [`port-map ${pad(k, 24)} udp ${n.udp.join(' ')} `] : []), ...(n.tcp ? [`port-map ${pad(k, 24)} tcp ${n.tcp.join(' ')} `] : [])]).join('\n'));
}
