// Commands of MST (multiple spanning tree, IEEE 802.1s): the region, the instances, their outputs.
import type { Device, Iface, IosConfig, MstConfig, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import type { StpBridge } from '../compute';
import { getState } from '../compute';
import { findIface, shortIfName } from '../devices';
import { parseVlanList, vlanListToString } from '../ip';
import { instanceOf, instancesOf, isMst, vlansOf } from '../stp';
import { hmacMd5 } from '../md5crypt';
import * as S from './show';

const SW = 'switch,l3switch';
const EXEC = 'user,priv';
const IFM = 'if,ifrange';
const N = '<num:n:0-4094>';
const LIST = '<vlist:n>'; // "1", "1-3", "1,4"
const listOf = (a: Args): number[] => [...(parseVlanList(str(a, 'n')) ?? [])];
const str = (a: Args, k: string) => a[k] as string;
const ios = (c: CliCtx): IosConfig => c.d.ios!;
const copy = (m: MstConfig | undefined): MstConfig => ({ ...m, map: { ...m?.map } });

/** the digest that switches compare: HMAC-MD5 over the table "VLAN -> instance" (IEEE 802.1Q, 13.8) */
export function mstDigest(m: MstConfig | undefined): string {
  const table: number[] = [];
  for (let v = 0; v < 4096; v++) {
    const n = v && v < 4095 ? instanceOf(m, v) : 0;
    table.push(n >> 8, n & 255);
  }
  return `0x${hmacMd5([0x13, 0xac, 0x06, 0xa6, 0x2e, 0x47, 0xfd, 0x51, 0xf9, 0x5d, 0x2b, 0xa2, 0x43, 0xcd, 0x03, 0x46], table).toUpperCase()}`;
}
/** a long list of VLANs goes over several lines */
function wrap(text: string, width: number, indent: string): string[] {
  const out = [''];
  for (const p of text.split(',')) {
    const last = out[out.length - 1];
    if (last && last.length + p.length + 1 > width) out.push(p);
    else out[out.length - 1] = last ? `${last},${p}` : p;
  }
  return out.map((l, i) => (i ? indent : '') + l + (i < out.length - 1 ? ',' : ''));
}
export function showMstConfig(m: MstConfig | undefined, title?: string, digest = false): string {
  const L = [...(title ? [title] : []), `Name      [${m?.name ?? ''}]`, `Revision  ${String(m?.rev ?? 0).padEnd(6)}Instances configured ${instancesOf(m).length}`];
  if (digest) return [...L, `Digest          ${mstDigest(m)}`].join('\n');
  L.push('', 'Instance  Vlans mapped', '--------  ---------------------------------------------------------------------');
  for (const n of instancesOf(m)) L.push(...wrap(vlansOf(m, n), 68, ' '.repeat(10)).map((l, i) => (i ? l : `${String(n).padEnd(10)}${l}`)));
  L.push('-------------------------------------------------------------------------------');
  return L.join('\n');
}

/** "spanning-tree mst configuration" is used when the mode is left */
export function applyMst(d: Device, m: MstConfig | undefined) {
  if (!d.ios || !m) return;
  if (m.name || m.rev || Object.keys(m.map).length) d.ios.mst = m;
  else delete d.ios.mst;
}
export function mstLines(o: IosConfig): string[] {
  const L: string[] = [];
  if (o.mst) L.push('!', 'spanning-tree mst configuration', ...(o.mst.name ? [` name ${o.mst.name}`] : []), ...(o.mst.rev ? [` revision ${o.mst.rev}`] : []), ...Object.entries(o.mst.map).map(([n, l]) => ` instance ${n} vlan ${l}`), '!');
  const t = o.mstTimers;
  if (t?.hello !== undefined) L.push(`spanning-tree mst hello-time ${t.hello}`);
  if (t?.fwd !== undefined) L.push(`spanning-tree mst forward-time ${t.fwd}`);
  if (t?.age !== undefined) L.push(`spanning-tree mst max-age ${t.age}`);
  if (t?.hops !== undefined) L.push(`spanning-tree mst max-hops ${t.hops}`);
  for (const [n, p] of Object.entries(o.mstPriority ?? {})) L.push(`spanning-tree mst ${n} priority ${p}`);
  return L;
}
export const mstIfLines = (i: Iface): string[] =>
  Object.entries(i.stpMst ?? {}).flatMap(([n, x]) => [...(x.cost !== undefined ? [` spanning-tree mst ${n} cost ${x.cost}`] : []), ...(x.prio !== undefined ? [` spanning-tree mst ${n} port-priority ${x.prio}`] : [])]);

function showMst(topo: Topology, d: Device, only?: number, detail = false): string {
  if (!isMst(d)) return `% Switch is not in mst mode`;
  const st = getState(topo);
  const L: string[] = [];
  const m = d.ios!.mst;
  const id = (b: { mac: string; prio: number }, n: number) => `address ${b.mac}  priority      ${b.prio} (${b.prio - n} sysid ${n})`;
  for (const n of instancesOf(m)) {
    if (only !== undefined && n !== only) continue;
    const info = st.mst.get(n);
    const b = info?.bridges.get(d.id);
    if (!info || !b) continue;
    const of = (x: string): StpBridge => info.bridges.get(x) ?? st.stp.get(1)?.bridges.get(x) ?? b;
    L.push(`##### MST${String(n).padEnd(5)}vlans mapped:   ${wrap(vlansOf(m, n), 50, ' '.repeat(29)).join('\n')}`, `Bridge        ${id(b, n)}`);
    const port = b.rootPort ? shortIfName(b.rootPort) : '';
    if (n === 0) {
      if (b.rootDev === d.id) L.push('Root          this switch for the CIST');
      else {
        L.push(`Root          ${id(of(b.rootDev), isMst(topo.devices[b.rootDev]) ? 0 : 1)}`, `              port    ${port.padEnd(16)}path cost     ${String(b.rootCost).padEnd(9)}`);
        if (b.region === d.id) L.push('Regional Root this switch');
        else L.push(`Regional Root ${id(of(b.region!), 0)}`, `                                      internal cost ${String(b.inner).padEnd(9)} rem hops ${b.hops}`);
      }
      const [a, o] = [S.stpTimer(topo.devices[b.rootDev], 1), S.stpTimer(d, 0)];
      L.push(`Operational   hello time ${a.hello} , forward delay ${a.fwd}, max age ${a.age}, txholdcount 6 `, `Configured    hello time ${o.hello} , forward delay ${o.fwd}, max age ${o.age}, max hops    ${d.ios!.mstTimers?.hops ?? 20}`);
    } else if (b.rootDev === d.id) L.push(`Root          this switch for MST${n}`);
    else L.push(`Root          ${id(of(b.rootDev), n)}`, `              port    ${port.padEnd(16)}cost          ${String(b.rootCost).padEnd(9)} rem hops ${b.hops}`);
    if (!detail) L.push('', ...S.stpPorts(d, b.ports), '');
    else
      for (const p of [...b.ports].sort((x, y) => x.num - y.num)) {
        const role = { Root: 'root', Desg: 'designated', Altn: 'alternate', Back: 'backup', Mstr: 'master' }[p.role];
        L.push('', `${p.port} of MST${n} is ${role} ${p.inconsistent ? 'broken (PVST Sim. Inconsistent)'.replace('PVST Sim.', p.why === 'PVST_Inc' ? 'PVST Sim.' : p.why === 'ROOT_Inc' ? 'Root' : 'Loop') : { FWD: 'forwarding', BLK: 'blocking', LIS: 'listening', LRN: 'learning' }[p.state]}`, ...portInfo(d, p.port, p.edge, p.bound), `Port info             port id         ${p.prio}.${String(p.num).padEnd(4)} priority    ${String(p.prio).padEnd(4)} cost   ${String(p.cost).padStart(9)}`);
      }
    if (detail) L.push('');
  }
  return L.join('\n') || `No mst information available for instance(s)  ${only}`;
}
const portInfo = (d: Device, port: string, edge: boolean, bound?: string): string[] => {
  const i = findIface(d, port);
  return [
    `Edge port: ${(edge ? 'edge' : 'no').padEnd(15)}(${i?.portfast ? 'enable' : 'default'})        port guard : ${(i?.stpGuard ?? 'none').padEnd(12)}(default)`,
    `Link type: ${(i?.stpLink ?? 'point-to-point').padEnd(15)}(${i?.stpLink ? 'configured' : 'auto'})${i?.stpLink ? ' ' : '   '}      bpdu filter: ${(i?.bpdufilter ? 'enable' : 'disable').padEnd(12)}(default)`,
    `Boundary : ${(bound ? `boundary (${bound})` : 'internal').padEnd(31)}bpdu guard : ${(i?.bpduguard ? 'enable' : 'disable').padEnd(12)}(default)`,
  ];
};

export function registerMst(cmd: Reg) {
  const conf = (p: string, f: (o: IosConfig, a: Args, c: CliCtx) => string[] | void) =>
    cmd('config', p, (c, a) => {
      const e = f(ios(c), a, c);
      if (e) return void c.out.push(...e);
      c.topo.rev++;
    }, { devs: SW });
  conf('spanning-tree mst configuration', (o, _a, c) => {
    c.s.pendMst = copy(o.mst);
    c.s.setMode('mst');
  });
  conf('no spanning-tree mst configuration', (o) => void delete o.mst);
  // ---- the mode (config-mst): a copy, used with "exit"
  const edit = (p: string, f: (m: MstConfig, a: Args) => string | void) =>
    cmd('mst', p, (c, a) => {
      const e = c.s.pendMst && f(c.s.pendMst, a);
      if (e) c.out.push(e);
    });
  edit('name <word:name>', (m, a) => {
    if (str(a, 'name').length > 32) return '% The name of the region has at most 32 characters';
    m.name = str(a, 'name');
  });
  edit('no name', (m) => void delete m.name);
  edit('revision <num:rev:0-65535>', (m, a) => {
    m.rev = Number(a.rev) || undefined;
    if (!m.rev) delete m.rev;
  });
  edit('no revision', (m) => void delete m.rev);
  const remove = (m: MstConfig, vlans: Set<number>) => {
    for (const [n, l] of Object.entries(m.map)) {
      const rest = [...parseVlanList(l)!].filter((v) => !vlans.has(v));
      if (rest.length) m.map[Number(n)] = vlanListToString(new Set(rest));
      else delete m.map[Number(n)];
    }
  };
  edit('instance <num:n:0-4094> vlan <vlist:v>', (m, a) => {
    const vlans = parseVlanList(str(a, 'v')) ?? new Set<number>();
    if ([...vlans].some((v) => v < 1 || v > 4094)) return '%% Bad VLAN list';
    remove(m, vlans); // a VLAN is in one instance only
    const n = Number(a.n);
    if (n) m.map[n] = vlanListToString(new Set([...(parseVlanList(m.map[n]) ?? []), ...vlans]));
  });
  edit('no instance <num:n:0-4094>', (m, a) => void delete m.map[Number(a.n)]);
  edit('no instance <num:n:0-4094> vlan <vlist:v>', (m, a) => {
    const own = parseVlanList(m.map[Number(a.n)] ?? 'none')!;
    remove(m, new Set([...parseVlanList(str(a, 'v'))!].filter((v) => own.has(v))));
  });
  cmd('mst', 'show pending', (c) => c.out.push(showMstConfig(c.s.pendMst, 'Pending MST configuration')));
  cmd('mst', 'show current', (c) => c.out.push(showMstConfig(ios(c).mst, 'Current MST configuration')));
  cmd('mst', 'abort', (c) => {
    c.s.pendMst = undefined;
    c.s.setMode('config');
  });

  // ---- priority, timers
  conf(`spanning-tree mst ${LIST} priority <num:p:0-61440>`, (o, a) => {
    if (Number(a.p) % 4096) return ['% Bridge Priority must be in increments of 4096.', '% Allowed values are:', '  0     4096  8192  12288 16384 20480 24576 28672', '  32768 36864 40960 45056 49152 53248 57344 61440'];
    for (const n of listOf(a)) o.mstPriority = { ...o.mstPriority, [n]: Number(a.p) };
  });
  const drop = (o: IosConfig, a: Args) => {
    for (const n of listOf(a)) delete o.mstPriority?.[n];
    if (!Object.keys(o.mstPriority ?? {}).length) delete o.mstPriority;
  };
  conf(`no spanning-tree mst ${LIST} priority [<num:p:0-61440>]`, drop);
  conf(`no spanning-tree mst ${LIST} root [{primary|secondary}]`, drop);
  const root = (o: IosConfig, a: Args, c: CliCtx) => {
    const st = getState(c.topo);
    for (const n of listOf(a)) {
      const info = st.mst.get(n);
      const me = info?.bridges.get(c.d.id);
      const best = me && me.rootDev !== c.d.id ? (info!.bridges.get(me.rootDev)?.prio ?? 32768) - n : 32768;
      o.mstPriority = { ...o.mstPriority, [n]: str(a, 'r') === 'secondary' ? 28672 : best <= 24576 ? Math.max(0, best - 4096) : 24576 };
    }
  };
  conf(`spanning-tree mst ${LIST} root {primary|secondary}:r`, root);
  conf(`spanning-tree mst ${LIST} root {primary|secondary}:r diameter <num:dia:2-7>`, root);
  for (const [w, k, r] of [['hello-time', 'hello', '1-10'], ['forward-time', 'fwd', '4-30'], ['max-age', 'age', '6-40'], ['max-hops', 'hops', '1-255']] as const) {
    conf(`spanning-tree mst ${w} <num:val:${r}>`, (o, a) => void (o.mstTimers = { ...o.mstTimers, [k]: Number(a.val) }));
    conf(`no spanning-tree mst ${w}`, (o) => {
      delete o.mstTimers?.[k];
      if (!Object.keys(o.mstTimers ?? {}).length) delete o.mstTimers;
    });
  }
  // ---- interface
  const per = (p: string, f: (x: { cost?: number; prio?: number }, a: Args) => string | void) =>
    cmd(IFM, p, (c, a) => {
      for (const name of c.s.ifaces) {
        const i = findIface(c.d, name);
        if (!i) continue;
        for (const n of listOf(a)) {
          const x = { ...i.stpMst?.[n] };
          const e = f(x, a);
          if (e) return void c.out.push(e);
          const all = { ...i.stpMst, [n]: x };
          if (!Object.keys(x).length) delete all[n];
          i.stpMst = Object.keys(all).length ? all : undefined;
        }
      }
      c.topo.rev++;
    }, { devs: SW });
  per(`spanning-tree mst ${LIST} cost <num:cost:1-200000000>`, (x, a) => void (x.cost = Number(a.cost)));
  per(`no spanning-tree mst ${LIST} cost [<num:cost:1-200000000>]`, (x) => void delete x.cost);
  per(`spanning-tree mst ${LIST} port-priority <num:p:0-240>`, (x, a) => (Number(a.p) % 16 ? '% Port Priority in increments of 16 is required' : void (x.prio = Number(a.p))));
  per(`no spanning-tree mst ${LIST} port-priority [<num:p:0-240>]`, (x) => void delete x.prio);

  // ---- show
  const sh = (p: string, f: (c: CliCtx, a: Args) => string) => cmd(EXEC, `show spanning-tree ${p}`, (c, a) => c.out.push(f(c, a)), { devs: SW });
  sh('mst', (c) => showMst(c.topo, c.d));
  sh('mst detail', (c) => showMst(c.topo, c.d, undefined, true));
  sh(`mst ${N}`, (c, a) => showMst(c.topo, c.d, Number(a.n)));
  sh(`mst ${N} detail`, (c, a) => showMst(c.topo, c.d, Number(a.n), true));
  sh('mst configuration', (c) => (isMst(c.d) || ios(c).mst ? showMstConfig(ios(c).mst) : '% Switch is not in mst mode'));
  sh('mst configuration digest', (c) => showMstConfig(ios(c).mst, undefined, true));
  sh('mst interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return '% Invalid interface';
    if (!isMst(c.d)) return '% Switch is not in mst mode';
    const rows: string[] = [];
    let head: string[] = [];
    for (const [n, m] of getState(c.topo).mst) {
      const p = m.bridges.get(c.d.id)?.ports.find((x) => x.port === i.name);
      if (!p) continue;
      if (!head.length) head = [`${i.name} of MST0 is ${{ Root: 'root', Desg: 'designated', Altn: 'alternate', Back: 'backup', Mstr: 'master' }[p.role]} ${p.state === 'FWD' ? 'forwarding' : p.inconsistent ? 'broken' : 'blocking'}`, ...portInfo(c.d, i.name, p.edge, p.bound), '', 'Instance Role Sts Cost      Prio.Nbr Vlans mapped', '-------- ---- --- --------- -------- -------------------------------'];
      rows.push(...wrap(vlansOf(ios(c).mst, n), 34, ' '.repeat(37)).map((l, k) => (k ? l : `${String(n).padEnd(9)}${p.role.padEnd(5)}${(p.inconsistent ? 'BKN' : p.state).padEnd(4)}${String(p.cost).padEnd(10)}${`${p.prio}.${p.num}`.padEnd(9)}${l}`)));
    }
    return [...head, ...rows].join('\n') || `no spanning tree info available for ${i.name}`;
  });
}
