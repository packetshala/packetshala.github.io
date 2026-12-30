// SPAN and RSPAN commands of a switch: "monitor session", "remote-span", and their outputs.
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { findIface, shortIfName } from '../devices';
import { getState } from '../compute';
import { rspanReach, spanSessions, type SpanSession } from '../sniff';
import { parseVlanList, vlanListToString } from '../ip';
import { vtpChanged } from '../vtp';

const SW = 'switch,l3switch';
const EXEC = 'user,priv';
const N = '<num:n:1-66>';
const str = (a: Args, k: string) => a[k] as string;
const pad = (s: string, n: number) => s.padEnd(n);

export function registerSpan(cmd: Reg) {
  const lines = (c: CliCtx) => c.d.ios!.extraLines;
  const put = (c: CliCtx, drop: (l: string) => boolean, line?: string) => {
    c.d.ios!.extraLines = [...lines(c).filter((l) => !drop(l)), ...(line ? [line] : [])];
    c.topo.rev++;
  };
  const conf = (p: string, f: (c: CliCtx, a: Args) => string | void) =>
    cmd('config', p, (c, a) => {
      const e = f(c, a);
      if (e) c.out.push(e);
    }, { devs: SW });
  const head = (a: Args) => `monitor session ${Number(a.n)} `;
  const session = (c: CliCtx, a: Args): SpanSession | undefined => spanSessions(c.d).find((s) => s.id === Number(a.n));
  /** "fa0/1 - 3 , fa0/7 rx" */
  const ports = (c: CliCtx, text: string): { names: string[]; dir?: string } | string => {
    const m = /^(.+?)(?:\s+(both|rx|tx))?$/i.exec(text.trim())!;
    const names: string[] = [];
    for (const part of m[1].split(',')) {
      const r = /^\s*(.+?)\s*-\s*(\d+)\s*$/.exec(part);
      const first = findIface(c.d, (r ? r[1] : part).replace(/\s+/g, ''));
      if (!first) return '% Invalid interface';
      const base = first.name.replace(/\d+$/, '');
      const from = Number(/\d+$/.exec(first.name)![0]);
      for (let k = from; k <= (r ? Number(r[2]) : from); k++) {
        const i = findIface(c.d, base + k);
        if (!i) return '% Invalid interface';
        names.push(i.name);
      }
    }
    return { names, dir: m[2]?.toLowerCase() };
  };
  conf(`monitor session ${N} source interface <rest:x>`, (c, a) => {
    const p = ports(c, str(a, 'x'));
    if (typeof p === 'string') return p;
    const s = session(c, a);
    if (s?.vlans || s?.from !== undefined) return '% A session has source interfaces or source VLANs, not both';
    for (const n of p.names) {
      if (spanSessions(c.d).some((x) => x.to.includes(n))) return `% Interface(s) ${shortIfName(n)} is already the destination of a session`;
      put(c, (l) => l.startsWith(`${head(a)}source interface ${n}`) && !/^\d/.test(l.slice(`${head(a)}source interface ${n}`.length)), `${head(a)}source interface ${n}${p.dir && p.dir !== 'both' ? ` ${p.dir}` : ''}`);
    }
  });
  conf(`no monitor session ${N} source interface <rest:x>`, (c, a) => {
    const p = ports(c, str(a, 'x'));
    if (typeof p === 'string') return p;
    for (const n of p.names) put(c, (l) => l === `${head(a)}source interface ${n}` || l.startsWith(`${head(a)}source interface ${n} `));
  });
  conf(`monitor session ${N} source vlan <vlist:v>`, (c, a) => {
    const s = session(c, a);
    if (s?.ports.length || s?.from !== undefined) return '% A session has source interfaces or source VLANs, not both';
    put(c, (l) => l.startsWith(`${head(a)}source vlan `), `${head(a)}source vlan ${vlanListToString(new Set([...(s?.vlans ?? []), ...parseVlanList(str(a, 'v'))!]))}`);
  });
  conf(`no monitor session ${N} source vlan <vlist:v>`, (c, a) => {
    const rest = [...(session(c, a)?.vlans ?? [])].filter((v) => !parseVlanList(str(a, 'v'))!.has(v));
    put(c, (l) => l.startsWith(`${head(a)}source vlan `), rest.length ? `${head(a)}source vlan ${vlanListToString(new Set(rest))}` : undefined);
  });
  conf(`monitor session ${N} source remote vlan <num:v:2-4094>`, (c, a) => {
    const s = session(c, a);
    if (s?.ports.length || s?.vlans || s?.remote !== undefined) return '% The session already has a local source';
    put(c, (l) => l.startsWith(`${head(a)}source `), `${head(a)}source remote vlan ${Number(a.v)}`);
    if (!c.d.ios!.vlans[Number(a.v)]?.rspan) return `% VLAN ${a.v} is not a remote-span VLAN here ("vlan ${a.v}", "remote-span")`;
  });
  const dest = (c: CliCtx, a: Args) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i || i.kind !== 'eth') return '% Invalid interface';
    if (spanSessions(c.d).some((s) => s.ports.some((p) => p.name === i.name))) return `% Interface(s) ${shortIfName(i.name)} is already a source port of a session`;
    if (spanSessions(c.d).some((s) => s.id !== Number(a.n) && s.to.includes(i.name))) return `% Interface(s) ${shortIfName(i.name)} already configured as monitor destinations in other monitor sessions`;
    if (session(c, a)?.remote !== undefined) return '% The session already has a remote VLAN as its destination';
    put(c, (l) => l === `${head(a)}destination interface ${i.name}`, `${head(a)}destination interface ${i.name}`);
    if (!c.s.quiet) c.out.push(`! PacketShala note: ${shortIfName(i.name)} only sends copies now. The device on it has no connection of its own.`);
  };
  conf(`monitor session ${N} destination interface <if:if>`, dest);
  conf(`monitor session ${N} destination interface <if:if> encapsulation {replicate|dot1q}`, dest);
  conf(`no monitor session ${N} destination interface <if:if> [encapsulation] [{replicate|dot1q}]`, (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return '% Invalid interface';
    put(c, (l) => l === `${head(a)}destination interface ${i.name}`);
  });
  conf(`monitor session ${N} destination remote vlan <num:v:2-4094>`, (c, a) => {
    if (session(c, a)?.to.length) return '% The session already has a destination interface';
    put(c, (l) => l.startsWith(`${head(a)}destination `), `${head(a)}destination remote vlan ${Number(a.v)}`);
    if (!c.d.ios!.vlans[Number(a.v)]?.rspan) return `% VLAN ${a.v} is not a remote-span VLAN here ("vlan ${a.v}", "remote-span")`;
  });
  conf(`no monitor session ${N} {source|destination}:w remote vlan <num:v:2-4094>`, (c, a) => put(c, (l) => l.startsWith(`${head(a)}${str(a, 'w')} remote vlan `)));
  conf(`monitor session ${N} filter vlan <vlist:v>`, (c, a) => put(c, (l) => l.startsWith(`${head(a)}filter `), `${head(a)}filter vlan ${str(a, 'v')}`));
  conf(`no monitor session ${N} filter vlan [<vlist:v>]`, (c, a) => put(c, (l) => l.startsWith(`${head(a)}filter `)));
  conf(`no monitor session ${N}`, (c, a) => put(c, (l) => l.startsWith(head(a))));
  conf('no monitor session {all|local|remote}:k', (c, a) => {
    const k = str(a, 'k');
    const ids = spanSessions(c.d).filter((s) => k === 'all' || (k === 'remote') === (s.remote !== undefined || s.from !== undefined)).map((s) => s.id);
    put(c, (l) => ids.some((n) => l.startsWith(`monitor session ${n} `)));
  });
  cmd('vlan', 'remote-span', (c) => {
    if (c.s.vlans.includes(1)) return void c.out.push('% VLAN 1 cannot be a remote-span VLAN');
    for (const v of c.s.vlans) if (c.d.ios!.vlans[v]) c.d.ios!.vlans[v].rspan = true;
    vtpChanged(c.d);
    c.topo.rev++;
  }, { devs: SW });
  cmd('vlan', 'no remote-span', (c) => {
    for (const v of c.s.vlans) delete c.d.ios!.vlans[v]?.rspan;
    vtpChanged(c.d);
    c.topo.rev++;
  }, { devs: SW });

  // ---- show
  const list = (names: string[]) => names.map(shortIfName).join(',') || 'None';
  const text = (c: CliCtx, s: SpanSession): string[] => {
    const type = s.from !== undefined ? 'Remote Destination Session' : s.remote !== undefined ? 'Remote Source Session' : 'Local Session';
    const L = [`Session ${s.id}`, '---------', `Type                     : ${type}`];
    if (s.ports.length) {
      L.push('Source Ports             :');
      for (const [d, t] of [['rx', 'RX Only'], ['tx', 'TX Only'], ['both', 'Both']] as const) {
        const l = s.ports.filter((p) => p.dir === d);
        if (l.length) L.push(`    ${pad(t, 21)}: ${list(l.map((p) => p.name))}`);
      }
    }
    if (s.vlans) L.push('Source VLANs             :', `    ${pad('Both', 21)}: ${s.vlanText}`);
    if (s.from !== undefined) L.push(`Source RSPAN VLAN        : ${s.from}`);
    if (s.remote !== undefined) L.push(`Dest RSPAN VLAN          : ${s.remote}`);
    else L.push(`Destination Ports        : ${list(s.to)}`, '    Encapsulation        : Native', '          Ingress        : Disabled');
    if (s.filterText) L.push(`Filter VLANs             : ${s.filterText}`);
    if (!s.ports.length && !s.vlans && s.from === undefined) L.push('! PacketShala: the session has no source yet.');
    else if (!s.to.length && s.remote === undefined) L.push('! PacketShala: the session has no destination yet.');
    if (s.remote !== undefined) {
      const far = [...rspanReach(c.topo, getState(c.topo), c.d.id, s.remote)].filter((id) => spanSessions(c.topo.devices[id]).some((x) => x.from === s.remote && x.to.length));
      L.push(far.length ? `! PacketShala: the copies reach ${far.map((id) => c.topo.devices[id].name).join(', ')}.` : `! PacketShala: no switch receives the copies. The VLAN ${s.remote} needs "remote-span" on every switch, a trunk, and a session with "source remote vlan ${s.remote}" at the end.`);
    }
    return [...L, ''];
  };
  const show = (c: CliCtx, only: (s: SpanSession) => boolean) => {
    const l = spanSessions(c.d).filter(only);
    c.out.push(...(l.length ? l.flatMap((s) => text(c, s)) : ['No SPAN configuration is present in the system.']));
  };
  cmd(EXEC, 'show monitor', (c) => show(c, () => true), { devs: SW });
  cmd(EXEC, `show monitor session ${N} [detail]`, (c, a) => show(c, (s) => s.id === Number(a.n)), { devs: SW });
  cmd(EXEC, 'show monitor session {all|local|remote}:k', (c, a) => show(c, (s) => str(a, 'k') === 'all' || (str(a, 'k') === 'remote') === (s.remote !== undefined || s.from !== undefined)), { devs: SW });
  cmd(EXEC, 'show vlan remote-span', (c) => {
    const l = Object.entries(c.d.ios!.vlans).filter(([, v]) => v.rspan).map(([n]) => Number(n));
    c.out.push('', 'Remote SPAN VLANs', '-'.repeat(78), l.length ? vlanListToString(new Set(l)) : '');
  }, { devs: SW });
}
