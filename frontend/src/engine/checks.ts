// Automated completion checks for labs, troubleshooting problems, office
// scenarios and practical exams. Checks run against a COPY of the topology so
// grading never changes the student's network.
import type { Topology } from './types';
import { getState, lpm } from './compute';
import { findIface } from './devices';
import { cidrToMask, isIp, networkOf } from './ip';
import { key } from './l2';
import { ping } from './sim';
import { ping6 } from './sim6';
import { getState6 } from './compute6';
import { isIp6 } from './ip6';
import { dnsResolve, httpGet } from './services';
import { runningConfig } from './cli/runconfig';
import { Session } from './cli/session';
import { cloneTopology } from './scenario';
import { isModified } from './cli/ios';

export type Check =
  | { kind: 'ping'; from: string; to: string; expect?: boolean; label?: string }
  | { kind: 'config'; device: string; regex: string; not?: boolean; label?: string }
  | { kind: 'iface'; device: string; iface: string; up?: boolean; ip?: string; mask?: string; label?: string }
  | { kind: 'hostname'; device: string; name: string; label?: string }
  | { kind: 'vlan'; device: string; vlan: number; name?: string; label?: string }
  | { kind: 'access'; device: string; iface: string; vlan: number; label?: string }
  | { kind: 'trunk'; device: string; iface: string; native?: number; label?: string }
  | { kind: 'route'; device: string; prefix: string; code?: string; label?: string }
  | { kind: 'ospfNbr'; device: string; count: number; label?: string }
  | { kind: 'eigrpNbr'; device: string; count: number; label?: string }
  | { kind: 'ospf6Nbr'; device: string; count: number; label?: string }
  | { kind: 'dhcp'; device: string; label?: string }
  | { kind: 'hostip'; device: string; ip?: string; gw?: string; label?: string }
  | { kind: 'dns'; from: string; name: string; ip?: string; label?: string }
  | { kind: 'http'; from: string; url: string; expect?: boolean; label?: string }
  | { kind: 'ssh'; from: string; to: string; user: string; password: string; label?: string }
  | { kind: 'saved'; device: string; label?: string }
  | { kind: 'stpRoot'; device: string; vlan: number; label?: string }
  | { kind: 'channel'; device: string; po: number; label?: string }
  | { kind: 'mac'; device: string; min: number; label?: string }
  | { kind: 'arp'; device: string; ip: string; label?: string };

export interface CheckResult {
  label: string;
  pass: boolean;
  detail?: string;
}

const devName = (t: Topology, id: string) => t.devices[id]?.name ?? id;

export function checkLabel(t: Topology, c: Check): string {
  if (c.label) return c.label;
  switch (c.kind) {
    case 'ping':
      return `${c.expect === false ? 'Ping must FAIL' : 'Ping succeeds'}: ${devName(t, c.from)} -> ${isIp(c.to) || isIp6(c.to) ? c.to : devName(t, c.to)}`;
    case 'config':
      return `${devName(t, c.device)} running-config ${c.not ? 'does not contain' : 'contains'} /${c.regex}/`;
    case 'iface':
      return `${devName(t, c.device)} ${c.iface}${c.ip ? ` has ${c.ip}${c.mask ? ' ' + c.mask : ''}` : ''}${c.up !== undefined ? (c.up ? ' is up/up' : ' is down') : ''}`;
    case 'hostname':
      return `Hostname is ${c.name}`;
    case 'vlan':
      return `${devName(t, c.device)} has VLAN ${c.vlan}${c.name ? ` named ${c.name}` : ''}`;
    case 'access':
      return `${devName(t, c.device)} ${c.iface} is an access port in VLAN ${c.vlan}`;
    case 'trunk':
      return `${devName(t, c.device)} ${c.iface} is trunking${c.native ? ` (native VLAN ${c.native})` : ''}`;
    case 'route':
      return `${devName(t, c.device)} routing table has ${c.prefix}${c.code ? ` (${c.code})` : ''}`;
    case 'ospfNbr':
      return `${devName(t, c.device)} has ${c.count} OSPF neighbor(s)`;
    case 'eigrpNbr':
      return `${devName(t, c.device)} has ${c.count} EIGRP neighbor(s)`;
    case 'ospf6Nbr':
      return `${devName(t, c.device)} has ${c.count} OSPFv3 neighbor(s)`;
    case 'dhcp':
      return `${devName(t, c.device)} received an IP address from DHCP`;
    case 'hostip':
      return `${devName(t, c.device)} has IP ${c.ip ?? ''}${c.gw ? ` gateway ${c.gw}` : ''}`;
    case 'dns':
      return `${devName(t, c.from)} resolves ${c.name}`;
    case 'http':
      return `${devName(t, c.from)} opens ${c.url}`;
    case 'ssh':
      return `SSH from ${devName(t, c.from)} to ${c.to} as ${c.user} works`;
    case 'saved':
      return `${devName(t, c.device)} configuration saved to startup-config`;
    case 'stpRoot':
      return `${devName(t, c.device)} is STP root bridge for VLAN ${c.vlan}`;
    case 'channel':
      return `${devName(t, c.device)} Port-channel${c.po} is up with bundled members`;
    case 'mac':
      return `${devName(t, c.device)} MAC table has at least ${c.min} entries`;
    case 'arp':
      return `${devName(t, c.device)} ARP table contains ${c.ip}`;
  }
}

function evalOne(t: Topology, c: Check): { pass: boolean; detail?: string } {
  const st = getState(t);
  const need = (id: string) => {
    const d = t.devices[id];
    if (!d) throw new Error(`device ${id} missing from topology`);
    return d;
  };
  switch (c.kind) {
    case 'ping': {
      let to = c.to;
      if (isIp6(to)) {
        const r6 = ping6(t, c.from, to, 3);
        return { pass: c.expect === false ? !r6.ok : r6.ok, detail: r6.ok ? 'reply received' : r6.reason };
      }
      if (!isIp(to)) {
        const target = t.devices[to];
        to = target?.interfaces.find((i) => i.ip)?.ip ?? to;
        if (!isIp(to)) {
          const r = dnsResolve(t, c.from, c.to);
          if (!r.ok) return { pass: c.expect === false, detail: r.reason };
          to = r.ip!;
        }
      }
      const r = ping(t, c.from, to, 3);
      const ok = r.ok;
      return { pass: c.expect === false ? !ok : ok, detail: ok ? 'reply received' : r.reason };
    }
    case 'config': {
      const d = need(c.device);
      const rc = runningConfig(d);
      const found = new RegExp(c.regex, 'im').test(rc);
      return { pass: c.not ? !found : found };
    }
    case 'iface': {
      const d = need(c.device);
      const i = findIface(d, c.iface);
      if (!i) return { pass: false, detail: 'interface missing' };
      if (c.ip && i.ip !== c.ip) return { pass: false, detail: `IP is ${i.ip ?? 'unassigned'}` };
      if (c.mask && i.mask !== c.mask) return { pass: false, detail: `mask is ${i.mask ?? '-'}` };
      if (c.up !== undefined) {
        const up = !!st.up.get(key(d.id, i.name))?.proto;
        if (up !== c.up) return { pass: false, detail: up ? 'interface is up' : 'interface is not up/up' };
      }
      return { pass: true };
    }
    case 'hostname':
      return { pass: need(c.device).name === c.name, detail: `hostname is ${need(c.device).name}` };
    case 'vlan': {
      const v = need(c.device).ios?.vlans[c.vlan];
      if (!v) return { pass: false, detail: 'VLAN not created' };
      if (c.name && v.name.toLowerCase() !== c.name.toLowerCase()) return { pass: false, detail: `name is ${v.name}` };
      return { pass: true };
    }
    case 'access': {
      const d = need(c.device);
      const i = findIface(d, c.iface);
      const o = i && st.oper.get(key(d.id, i.name));
      if (!o) return { pass: false, detail: 'not a switchport' };
      return { pass: o.mode === 'access' && o.access === c.vlan && i!.swMode === 'access', detail: `mode ${i!.swMode}, VLAN ${o.access}` };
    }
    case 'trunk': {
      const d = need(c.device);
      const i = findIface(d, c.iface);
      const o = i && st.oper.get(key(d.id, i.name));
      if (!o) return { pass: false, detail: 'not a switchport' };
      if (o.mode !== 'trunk') return { pass: false, detail: 'port is not trunking' };
      if (c.native !== undefined && o.native !== c.native) return { pass: false, detail: `native VLAN is ${o.native}` };
      return { pass: true };
    }
    case 'route': {
      const r = cidrToMask(c.prefix)!;
      const routes = st.routes.get(c.device) || [];
      const hit = routes.find((x) => x.prefix === networkOf(r.ip, r.mask) && x.mask === r.mask && (!c.code || x.code.startsWith(c.code)));
      return { pass: !!hit, detail: hit ? undefined : (lpm(routes, r.ip) ? 'only a less specific route exists' : 'route missing') };
    }
    case 'ospfNbr': {
      const od = st.ospf.get(c.device);
      const n = od?.nbrs.length ?? 0;
      return { pass: n >= c.count, detail: `${n} neighbor(s)${od?.problems.length ? ': ' + od.problems[0] : ''}` };
    }
    case 'eigrpNbr': {
      const ed = st.eigrp?.get(c.device);
      const n = ed?.nbrs.length ?? 0;
      return { pass: n >= c.count, detail: `${n} neighbor(s)${ed?.problems.length ? ': ' + ed.problems[0] : ''}` };
    }
    case 'ospf6Nbr': {
      const od = getState6(t).ospf.get(c.device);
      const n = od?.nbrs.filter((x) => x.state.startsWith('FULL')).length ?? 0;
      return { pass: n >= c.count, detail: `${n} neighbor(s)${od?.problems.length ? ': ' + od.problems[0] : ''}` };
    }
    case 'dhcp': {
      const d = need(c.device);
      const ip = d.interfaces.find((i) => i.ip)?.ip;
      return { pass: !!d.host?.dhcp && !!ip && !ip.startsWith('169.254.'), detail: ip ? `IP ${ip}` : 'no IP' };
    }
    case 'hostip': {
      const d = need(c.device);
      const ip = d.interfaces.find((i) => i.ip)?.ip;
      if (c.ip && ip !== c.ip) return { pass: false, detail: `IP is ${ip ?? 'none'}` };
      if (c.gw && d.host?.gateway !== c.gw) return { pass: false, detail: `gateway is ${d.host?.gateway ?? 'none'}` };
      return { pass: true };
    }
    case 'dns': {
      const r = dnsResolve(t, c.from, c.name);
      if (!r.ok) return { pass: false, detail: r.reason };
      return { pass: !c.ip || r.ip === c.ip, detail: `resolved to ${r.ip}` };
    }
    case 'http': {
      const r = httpGet(t, c.from, c.url);
      return { pass: c.expect === false ? !r.ok : r.ok, detail: r.reason };
    }
    case 'ssh': {
      const s = new Session(t, c.from);
      const d = t.devices[c.from];
      let out = '';
      if (d.ios) {
        s.mode = 'priv';
        out = s.input(`ssh -l ${c.user} ${c.to}`).text;
      } else out = s.input(`ssh -l ${c.user} ${c.to}`).text;
      if (!s.pending.length) return { pass: false, detail: out.split('\n').filter(Boolean).slice(-1)[0] };
      out = s.input(c.password).text;
      return { pass: !!s.remote, detail: s.remote ? undefined : out || 'authentication failed' };
    }
    case 'saved':
      return { pass: !isModified(need(c.device)), detail: 'running-config differs from startup-config (use copy running-config startup-config)' };
    case 'stpRoot': {
      const b = st.stp.get(c.vlan)?.bridges.get(c.device);
      return { pass: !!b && b.rootDev === c.device, detail: b ? `root is ${devName(t, b.rootDev)}` : 'VLAN not on switch' };
    }
    case 'channel': {
      const ch = st.channels.get(key(c.device, `Port-channel${c.po}`));
      return { pass: !!ch && ch.up && ch.bundled.length >= 2, detail: ch ? (ch.problem ?? `${ch.bundled.length} bundled`) : 'no channel-group' };
    }
    case 'mac':
      return { pass: need(c.device).runtime.mac.length >= c.min, detail: `${need(c.device).runtime.mac.length} entries` };
    case 'arp':
      return { pass: need(c.device).runtime.arp.some((a) => a.ip === c.ip) };
  }
}

export function runChecks(topo: Topology, checks: Check[]): CheckResult[] {
  const t = cloneTopology(topo);
  return checks.map((c) => {
    try {
      const r = evalOne(t, c);
      return { label: checkLabel(topo, c), pass: r.pass, detail: r.pass ? undefined : r.detail };
    } catch (e) {
      return { label: checkLabel(topo, c), pass: false, detail: (e as Error).message };
    }
  });
}
