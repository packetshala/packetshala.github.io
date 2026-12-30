// NetFlow commands of a router: "ip flow ingress", "ip flow-export", "show ip cache flow".
import type { Device, Iface, IosConfig } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { findIface, ifOrder } from '../devices';
import { netTime } from '../time';
import { finish, flowIfName, flowStat, kindOf, SIZES, topTalkers, type FlowEntry } from '../netflow';

const RT = 'router,l3switch';
const EXEC = 'user,priv';
const str = (a: Args, k: string) => a[k] as string;
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const lpad = (s: string | number, n: number) => String(s).padStart(n);
const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, '0');

export const flowIfLines = (i: Iface): string[] => [...(i.flowIn ? [' ip flow ingress'] : []), ...(i.flowOut ? [' ip flow egress'] : [])];
export function flowLines(o: IosConfig): string[] {
  const f = o.flow;
  if (!f) return [];
  return [
    ...(f.entries ? [`ip flow-cache entries ${f.entries}`] : []),
    ...(f.inactive ? [`ip flow-cache timeout inactive ${f.inactive}`] : []),
    ...(f.active ? [`ip flow-cache timeout active ${f.active}`] : []),
    ...(f.source ? [`ip flow-export source ${f.source}`] : []),
    ...(f.version ? [`ip flow-export version ${f.version}`] : []),
    ...(f.dests ?? []).map((d) => `ip flow-export destination ${d.ip} ${d.port}`),
    ...(f.top ? ['ip flow-top-talkers', ...(f.top.n ? [` top ${f.top.n}`] : []), ...(f.top.sort ? [` sort-by ${f.top.sort}`] : [])] : []),
  ];
}
const row = (d: Device, f: FlowEntry, last: string) => `${pad(flowIfName(d, f.inIf), 14)}${pad(f.src, 16)}${pad(flowIfName(d, f.outIf) + (f.eg ? '*' : ''), 14)}${pad(f.dst, 16)}${hex(f.proto, 2)} ${hex(f.sport, 4)} ${hex(f.dport, 4)}${last}`;

export function showCacheFlow(d: Device, now: number, verbose = false): string {
  const s = flowStat(d);
  const list = Object.values(d.runtime.flows ?? {});
  const total = s.sizes.reduce((a, b) => a + b, 0);
  const share = (n: number) => (total ? (n / total >= 0.9995 ? '1.00' : (n / total).toFixed(3).slice(1)) : '.000');
  const max = d.ios?.flow?.entries ?? 4096;
  const sec = Math.max(1, (now - (s.since ?? d.runtime.boot ?? 0)) / 1000);
  const L = [
    `IP packet size distribution (${Math.round(total)} total packets):`,
    `   1-32${SIZES.slice(1, 15).map((x) => lpad(x, 5)).join('')}`,
    `   ${s.sizes.slice(0, 15).map(share).join(' ')}`,
    '',
    `   ${SIZES.slice(15).map((x) => lpad(x, 4)).join(' ')}`,
    `   ${s.sizes.slice(15).map(share).join(' ')}`,
    '',
    `IP Flow Switching Cache, ${max * 68} bytes`,
    `  ${list.length} active, ${max - list.length} inactive, ${s.added} added`,
    `  ${Math.floor(sec * 2)} ager polls, 0 flow alloc failures`,
    `  Active flows timeout in ${d.ios?.flow?.active ?? 30} minutes`,
    `  Inactive flows timeout in ${d.ios?.flow?.inactive ?? 15} seconds`,
    `  last clearing of statistics ${s.since === undefined ? 'never' : `${Math.floor(sec)} seconds ago`}`,
    'Protocol         Total    Flows   Packets Bytes  Packets Active(Sec) Idle(Sec)',
    '--------         Flows     /Sec     /Flow  /Pkt     /Sec     /Flow     /Flow',
  ];
  const line = (k: string, x: { flows: number; pkts: number; bytes: number; active: number; idle: number }) => `${pad(k, 13)}${lpad(x.flows, 9)}${lpad((x.flows / sec).toFixed(1), 9)}${lpad(Math.round(x.pkts / x.flows), 10)}${lpad(Math.round(x.bytes / Math.max(1, x.pkts)), 6)}${lpad((x.pkts / sec).toFixed(1), 9)}${lpad((x.active / x.flows).toFixed(1), 10)}${lpad((x.idle / x.flows).toFixed(1), 10)}`;
  const done = Object.entries(s.done);
  for (const [k, x] of done) L.push(line(k, x));
  if (done.length) L.push(line('Total:', done.reduce((a, [, b]) => ({ flows: a.flows + b.flows, pkts: a.pkts + b.pkts, bytes: a.bytes + b.bytes, active: a.active + b.active, idle: a.idle + b.idle }), { flows: 0, pkts: 0, bytes: 0, active: 0, idle: 0 })));
  L.push('', 'SrcIf         SrcIPaddress    DstIf         DstIPaddress    Pr SrcP DstP  Pkts');
  for (const f of list) {
    L.push(row(d, f, lpad(Math.round(f.pkts), 6)));
    if (verbose) L.push(`   TOS ${hex(f.tos, 2)}, next hop ${f.nh ?? '0.0.0.0'}, ${Math.round(f.bytes / Math.max(1, f.pkts))} bytes/packet, active ${((f.last - f.first) / 1000).toFixed(1)} s`);
  }
  if (!d.interfaces.some((i) => i.flowIn || i.flowOut)) L.push('! PacketShala: NetFlow is not switched on ("ip flow ingress" on an interface).');
  return L.join('\n');
}

export function registerFlow(cmd: Reg) {
  const conf = (p: string, f: (o: NonNullable<IosConfig['flow']>, a: Args, c: CliCtx) => string | void) =>
    cmd('config', p, (c, a) => {
      const o = c.d.ios!;
      const f0 = (o.flow = o.flow ?? {});
      const e = f(f0, a, c);
      if (e) c.out.push(e);
      for (const k of Object.keys(f0) as (keyof typeof f0)[]) if (f0[k] === undefined || (Array.isArray(f0[k]) && !(f0[k] as unknown[]).length)) delete f0[k];
      if (!Object.keys(f0).length) delete o.flow;
    }, { devs: RT });
  for (const [w, k] of [['ingress', 'flowIn'], ['egress', 'flowOut']] as const) {
    const set = (on: boolean) => (c: CliCtx) => {
      for (const n of c.s.ifaces) {
        const i = findIface(c.d, n);
        if (!i) continue;
        if (on) i[k] = true;
        else delete i[k];
      }
      c.topo.rev++;
    };
    cmd('if,subif,ifrange', `ip flow ${w}`, set(true), { devs: RT });
    cmd('if,subif,ifrange', `no ip flow ${w}`, set(false), { devs: RT });
    if (k === 'flowIn') {
      cmd('if,subif,ifrange', 'ip route-cache flow', set(true), { devs: RT });
      cmd('if,subif,ifrange', 'no ip route-cache flow', set(false), { devs: RT });
    }
  }
  conf('ip flow-export destination <ip:ip> <num:port:1-65535> [udp]', (f, a) => {
    const l = (f.dests ?? []).filter((x) => !(x.ip === a.ip && x.port === Number(a.port)));
    if (l.length >= 2) return '% Only 2 export destinations are possible';
    f.dests = [...l, { ip: str(a, 'ip'), port: Number(a.port) }];
  });
  conf('no ip flow-export destination [<ip:ip>] [<num:port:1-65535>] [udp]', (f, a) => void (f.dests = a.ip ? (f.dests ?? []).filter((x) => x.ip !== a.ip || (a.port !== undefined && x.port !== Number(a.port))) : []));
  conf('ip flow-export version {1|5|9}:v', (f, a) => void (f.version = Number(a.v) as 5));
  conf('no ip flow-export version [{1|5|9}:v]', (f) => void (f.version = undefined));
  conf('ip flow-export source <if:if>', (f, a, c) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return '% Invalid interface';
    f.source = i.name;
  });
  conf('no ip flow-export source [<if:if>]', (f) => void (f.source = undefined));
  conf('ip flow-cache timeout active <num:min:1-60>', (f, a) => void (f.active = Number(a.min)));
  conf('ip flow-cache timeout inactive <num:sec:10-600>', (f, a) => void (f.inactive = Number(a.sec)));
  conf('no ip flow-cache timeout {active|inactive}:k [<num:n:1-600>]', (f, a) => void (f[str(a, 'k') as 'active'] = undefined));
  conf('ip flow-cache entries <num:n:1024-524288>', (f, a) => void (f.entries = Number(a.n)));
  conf('no ip flow-cache entries [<num:n:1024-524288>]', (f) => void (f.entries = undefined));
  conf('ip flow-top-talkers', (f, _a, c) => {
    f.top = f.top ?? {};
    c.s.setMode('toptalk');
  });
  conf('no ip flow-top-talkers', (f) => void (f.top = undefined));
  cmd('toptalk', 'top <num:n:1-200>', (c, a) => void (c.d.ios!.flow!.top!.n = Number(a.n)));
  cmd('toptalk', 'no top [<num:n:1-200>]', (c) => void delete c.d.ios!.flow!.top!.n);
  cmd('toptalk', 'sort-by {bytes|packets}:by', (c, a) => void (c.d.ios!.flow!.top!.sort = str(a, 'by') as 'bytes'));
  cmd('toptalk', 'no sort-by [{bytes|packets}]', (c) => void delete c.d.ios!.flow!.top!.sort);

  cmd(EXEC, 'show ip cache flow', (c) => c.out.push(showCacheFlow(c.d, netTime(c.topo))), { devs: RT });
  cmd(EXEC, 'show ip cache verbose flow', (c) => c.out.push(showCacheFlow(c.d, netTime(c.topo), true)), { devs: RT });
  cmd(EXEC, 'show ip flow interface', (c) => {
    for (const i of ifOrder(c.d)) if (i.flowIn || i.flowOut) c.out.push(i.name, ...flowIfLines(i).map((l) => ' ' + l));
  }, { devs: RT });
  cmd(EXEC, 'show ip flow export', (c) => {
    const f = c.d.ios!.flow;
    const s = flowStat(c.d);
    if (!f?.dests?.length) return void c.out.push('Flow export v1 is disabled for main cache', `  ${s.exported} flows exported in ${s.grams} udp datagrams`);
    const src = f.source ? findIface(c.d, f.source) : undefined;
    c.out.push(`Flow export v${f.version ?? 1} is enabled for main cache`, '  Export source and destination details : ', '  VRF ID : Default', ...(src ? [`    Source(1)       ${src.ip ?? '0.0.0.0'} (${src.name})`] : []), ...f.dests.map((d, n) => `    Destination(${n + 1})  ${d.ip} (${d.port}) `), `  Version ${f.version ?? 1} flow records`, `  ${s.exported} flows exported in ${s.grams} udp datagrams`, `  ${s.failed} flows failed due to lack of export packet`, '  0 export packets were sent up to process level', `  ${s.failed} export packets were dropped due to no fib`, '  0 export packets were dropped due to adjacency issues');
  }, { devs: RT });
  cmd(EXEC, 'show ip flow top-talkers', (c) => {
    const top = c.d.ios!.flow?.top;
    if (!top?.n) return void c.out.push("% Top talkers not configured (ip flow-top-talkers, then 'top 10' and 'sort-by bytes')");
    const all = topTalkers(c.d);
    const l = all.slice(0, top.n);
    const by = top.sort ?? 'bytes';
    c.out.push('', `SrcIf         SrcIPaddress    DstIf         DstIPaddress    Pr SrcP DstP ${by === 'bytes' ? 'Bytes' : ' Pkts'}`, ...l.map((f) => row(c.d, f, lpad(Math.round(by === 'bytes' ? f.bytes : f.pkts), 6))), `${l.length} of ${top.n} top talkers shown. ${all.length} flows processed.`);
  }, { devs: RT });
  cmd('priv', 'clear ip flow stats', (c) => {
    const now = netTime(c.topo);
    // the flows in the cache are finished and sent to the collector
    finish(c.topo, c.d, Object.values(c.d.runtime.flows ?? {}));
    c.d.runtime.flows = {};
    c.d.runtime.flowStat = { since: now, added: 0, exported: 0, grams: 0, failed: 0, sizes: SIZES.map(() => 0), done: {} };
  }, { devs: RT });
}
export { kindOf };
