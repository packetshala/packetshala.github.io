// Automated completion checks for labs, troubleshooting problems, office
// scenarios and practical exams. Checks run against a COPY of the topology so
// grading never changes the student's network.
import type { DnsType, Topology } from './types';
import { getState, lpm } from './compute';
import { findIface } from './devices';
import { cidrToMask, isIp, networkOf } from './ip';
import { key } from './l2';
import { ping } from './sim';
import { ping6 } from './sim6';
import { getState6 } from './compute6';
import { isIp6, parseCidr6 } from './ip6';
import { dnsQuery, dnsResolve, httpGet } from './services';
import { bootPhones, dial, phoneRegs } from './telephony';
import { fetchMail, sendMail } from './mail';
import { runningConfig } from './cli/runconfig';
import { Session } from './cli/session';
import { cloneTopology } from './scenario';
import { isModified } from './cli/ios';
import { inventory } from './controller';
import { envOf, measureThings, rulesTick, type EnvKey } from './things';
import type { ThingVal } from './types';

export type Check =
  | { kind: 'ping'; from: string; to: string; expect?: boolean; label?: string }
  | { kind: 'config'; device: string; regex: string; not?: boolean; label?: string }
  | { kind: 'iface'; device: string; iface: string; up?: boolean; ip?: string; mask?: string; label?: string }
  | { kind: 'hostname'; device: string; name: string; label?: string }
  | { kind: 'vlan'; device: string; vlan: number; name?: string; label?: string }
  | { kind: 'access'; device: string; iface: string; vlan: number; label?: string }
  | { kind: 'trunk'; device: string; iface: string; native?: number; label?: string }
  | { kind: 'route'; device: string; prefix: string; code?: string; expect?: boolean; label?: string }
  | { kind: 'ospfNbr'; device: string; count: number; label?: string }
  | { kind: 'eigrpNbr'; device: string; count: number; label?: string }
  | { kind: 'ospf6Nbr'; device: string; count: number; label?: string }
  | { kind: 'bgpNbr'; device: string; count: number; label?: string }
  /** a ping that must go through a tunnel (GRE) or encrypted (ESP) */
  | { kind: 'vpn'; from: string; to: string; proto: 'GRE' | 'ESP'; label?: string }
  | { kind: 'dhcp'; device: string; label?: string }
  | { kind: 'hostip'; device: string; ip?: string; gw?: string; label?: string }
  | { kind: 'dns'; from: string; name: string; ip?: string; label?: string }
  | { kind: 'http'; from: string; url: string; expect?: boolean; label?: string }
  | { kind: 'ssh'; from: string; to: string; user: string; password: string; via?: 'telnet'; priv?: boolean; expect?: boolean; label?: string }
  | { kind: 'fhrp'; device: string; iface: string; group: number; role: 'active' | 'standby'; proto?: 'hsrp' | 'vrrp' | 'glbp'; label?: string }
  | { kind: 'record'; from: string; name: string; type: DnsType; value?: string; label?: string }
  | { kind: 'file'; device: string; where: 'tftp' | 'ftp' | 'ssh' | 'flash'; regex: string; label?: string }
  | { kind: 'ip6'; device: string; prefix: string; expect?: boolean; label?: string }
  | { kind: 'route6'; device: string; prefix: string; code?: string; label?: string }
  | { kind: 'lease'; device: string; iface: string; label?: string }
  | { kind: 'power'; device: string; label?: string }
  /** an IP phone is registered (with this number) */
  | { kind: 'phone'; device: string; number?: string; label?: string }
  | { kind: 'call'; from: string; number: string; label?: string }
  /** the e-mail account of a device can send to an address and the other device gets it */
  | { kind: 'mail'; from: string; to: string; label?: string }
  | { kind: 'cables'; label?: string }
  | { kind: 'saved'; device: string; label?: string }
  | { kind: 'stpRoot'; device: string; vlan: number; label?: string }
  | { kind: 'channel'; device: string; po: number; label?: string }
  | { kind: 'mac'; device: string; min: number; label?: string }
  | { kind: 'arp'; device: string; ip: string; label?: string }
  /** the output of a command (router: privileged mode; PC: command prompt) contains a text */
  | { kind: 'cmd'; device: string; run: string; regex: string; not?: boolean; label?: string }
  /** a network controller knows this device and reaches it */
  | { kind: 'managed'; device: string; known: string; label?: string }
  /** with this value in the room, the rules of the smart home give a thing this state */
  | { kind: 'rule'; when: Partial<Record<EnvKey, number>>; device: string; prop: string; val: ThingVal; label?: string }
  /** this password opens the privileged mode */
  | { kind: 'enable'; device: string; password: string; label?: string };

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
      return `${devName(t, c.device)} routing table ${c.expect === false ? 'does not have' : 'has'} ${c.prefix}${c.code ? ` (${c.code})` : ''}`;
    case 'ospfNbr':
      return `${devName(t, c.device)} has ${c.count} OSPF neighbor(s)`;
    case 'eigrpNbr':
      return `${devName(t, c.device)} has ${c.count} EIGRP neighbor(s)`;
    case 'ospf6Nbr':
      return `${devName(t, c.device)} has ${c.count} OSPFv3 neighbor(s)`;
    case 'bgpNbr':
      return `${devName(t, c.device)} has ${c.count} BGP neighbor(s) in state Established`;
    case 'vpn':
      return `${devName(t, c.from)} -> ${c.to} goes through the ${c.proto === 'ESP' ? 'encrypted IPsec VPN' : 'GRE tunnel'}`;
    case 'dhcp':
      return `${devName(t, c.device)} received an IP address from DHCP`;
    case 'hostip':
      return `${devName(t, c.device)} has IP ${c.ip ?? ''}${c.gw ? ` gateway ${c.gw}` : ''}`;
    case 'dns':
      return `${devName(t, c.from)} resolves ${c.name}`;
    case 'http':
      return `${devName(t, c.from)} opens ${c.url}`;
    case 'ssh':
      return `${c.via ? 'Telnet' : 'SSH'} from ${devName(t, c.from)} to ${c.to} as ${c.user} ${c.expect === false ? 'is refused' : c.priv ? 'works and starts in privileged mode' : 'works'}`;
    case 'fhrp':
      return `${devName(t, c.device)} is ${c.proto === 'vrrp' ? (c.role === 'active' ? 'master' : 'backup') : c.role} for ${c.proto === 'vrrp' ? 'VRRP' : 'HSRP'} group ${c.group}`;
    case 'record':
      return `${devName(t, c.from)}: nslookup -type=${c.type.toLowerCase()} ${c.name}${c.value ? ` gives ${c.value}` : ' finds a record'}`;
    case 'file':
      return `${devName(t, c.device)} has the file`;
    case 'ip6':
      return `${devName(t, c.device)} ${c.expect === false ? 'has no address' : 'has an address'} from ${c.prefix}`;
    case 'route6':
      return `${devName(t, c.device)} IPv6 routing table has ${c.prefix}${c.code ? ` (${c.code})` : ''}`;
    case 'phone':
      return `${devName(t, c.device)} is registered${c.number ? ` with the number ${c.number}` : ''}`;
    case 'call':
      return `${devName(t, c.from)} can call ${c.number}`;
    case 'mail':
      return `An e-mail from ${devName(t, c.from)} arrives at ${devName(t, c.to)}`;
    case 'lease':
      return `${devName(t, c.device)} ${c.iface} got its address from DHCP`;
    case 'power':
      return `${devName(t, c.device)} has power`;
    case 'cables':
      return 'Every cable is up and runs without errors';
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
    case 'cmd':
      return `${devName(t, c.device)}: "${c.run}" ${c.not ? 'does not show' : 'shows'} ${c.regex}`;
    case 'managed':
      return `${devName(t, c.device)} manages ${devName(t, c.known)}`;
    case 'rule':
      return `${Object.entries(c.when).map(([k, v]) => `${k} ${v}`).join(', ')}: ${devName(t, c.device)} ${c.prop} = ${c.val}`;
    case 'enable':
      return `${devName(t, c.device)}: the password "${c.password}" opens the privileged mode`;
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
      if (c.expect === false) return { pass: !hit, detail: hit ? 'the route is still there' : undefined };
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
    case 'bgpNbr': {
      const bd = st.bgp?.get(c.device);
      const n = bd?.nbrs.filter((x) => x.state === 'Established').length ?? 0;
      const why = bd?.nbrs.find((x) => x.state !== 'Established')?.why;
      return { pass: n >= c.count, detail: `${n} neighbor(s)${why ? ': ' + why : ''}` };
    }
    case 'vpn': {
      const r = ping(t, c.from, c.to, 5);
      const inside = r.steps.some((s) => s.kind === 'vpn' && s.status !== 'drop' && s.proto === c.proto);
      return { pass: r.ok && inside, detail: !r.ok ? r.reason : inside ? undefined : c.proto === 'ESP' ? 'the packets are not encrypted' : 'the packets do not use the tunnel' };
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
      if (t.devices[c.from].ios) s.mode = 'priv';
      let out = s.input(c.via ? `telnet ${c.to}` : `ssh -l ${c.user} ${c.to}`).text;
      const no = c.expect === false;
      if (!s.pending.length) return { pass: false, detail: out.split('\n').filter(Boolean).slice(-1)[0] };
      if (c.via && /username/i.test(s.prompt())) s.input(c.user);
      out = s.input(c.password).text;
      const r = s.remote;
      if (r) r.closed = true; // the VTY line is free for the next check
      if (no) return { pass: !r, detail: 'the login was accepted' };
      if (r && c.priv && r.mode !== 'priv') return { pass: false, detail: 'the login works, but starts in user mode (>)' };
      return { pass: !!r, detail: r ? undefined : out || 'authentication failed' };
    }
    case 'fhrp': {
      const d = need(c.device);
      const i = findIface(d, c.iface);
      const g = i && (st.hsrp.get(key(d.id, i.name)) || []).find((x) => x.group === c.group && x.proto === (c.proto ?? 'hsrp'));
      if (!g) return { pass: false, detail: 'group not configured (or no virtual IP)' };
      return { pass: c.role === 'active' ? g.state === 'Active' : g.state === 'Standby', detail: `state is ${g.state}` };
    }
    case 'record': {
      const r = dnsQuery(t, c.from, c.name, c.type);
      if (!r.ok) return { pass: false, detail: r.reason };
      const got = r.records.filter((x) => x.type === c.type).map((x) => x.value.toLowerCase());
      if (!got.length) return { pass: false, detail: `no ${c.type} record for ${c.name}` };
      return { pass: !c.value || got.some((x) => x === c.value!.toLowerCase() || x.split(/\s+/).pop() === c.value!.toLowerCase()), detail: `the answer is ${got.join(', ')}` };
    }
    case 'file': {
      const d = need(c.device);
      const list = c.where === 'flash' ? d.flash : c.where === 'ssh' ? d.services?.ssh?.files : c.where === 'ftp' ? d.services?.ftp.files : d.services?.tftp.files;
      return { pass: !!list?.some((x) => new RegExp(c.regex, 'im').test(x.content)), detail: list?.length ? 'no file with that content' : 'no file' };
    }
    case 'ip6': {
      const p = parseCidr6(c.prefix)!;
      const d = need(c.device);
      const s6 = getState6(t);
      const has = d.interfaces.some((i) => (s6.addrs.get(`${d.id}|${i.name}`) || []).some((a) => a.type === 'global' && a.addr >> BigInt(128 - p.len) === p.addr >> BigInt(128 - p.len)));
      return { pass: c.expect === false ? !has : has, detail: has ? undefined : (s6.slaacFail.get(d.id) ?? 'no such address') };
    }
    case 'route6': {
      const p = parseCidr6(c.prefix)!;
      const hit = (getState6(t).routes.get(c.device) || []).some((r) => r.prefix === p.addr && r.len === p.len && (!c.code || r.code.startsWith(c.code)));
      return { pass: hit, detail: 'route missing' };
    }
    case 'lease': {
      const i = findIface(need(c.device), c.iface);
      return { pass: !!i?.lease && !!i.ip, detail: 'no address from a DHCP server' };
    }
    case 'phone': {
      const r = phoneRegs(t).get(need(c.device).id);
      if (!r?.registered) return { pass: false, detail: r?.reason };
      return { pass: c.number ? r.number === c.number : !!r.number, detail: r.number ? `its number is ${r.number}` : r.reason };
    }
    case 'call': {
      const r = dial(t, need(c.from).id, c.number);
      return { pass: r.ok && !r.audio, detail: r.reason ?? (r.audio ? `the call is set up, but the voice packets are lost: ${r.audio}` : undefined) };
    }
    case 'mail': {
      const to = need(c.to);
      if (!to.mail?.email) return { pass: false, detail: `${to.name} has no e-mail account` };
      const subject = `check ${Math.random()}`;
      const s = sendMail(t, need(c.from).id, { to: to.mail.email, subject, body: '' });
      if (!s.ok) return { pass: false, detail: s.reason };
      const f = fetchMail(t, to.id);
      if (!f.ok) return { pass: false, detail: f.reason };
      return { pass: to.mail.inbox.some((m) => m.subject === subject), detail: `the message is not in the mailbox of ${to.name}` };
    }
    case 'cmd': {
      const s = new Session(t, need(c.device).id);
      if (t.devices[c.device].ios) s.mode = 'priv';
      s.quiet = true;
      const hit = new RegExp(c.regex, 'im').test(s.input(c.run).text);
      return { pass: c.not ? !hit : hit, detail: `look at "${c.run}"` };
    }
    case 'managed': {
      const i = inventory(t, need(c.device)).find((x) => x.d.id === c.known);
      return { pass: !!i?.up, detail: i ? i.why : 'the controller does not know this device (Discovery)' };
    }
    case 'rule': {
      const x = cloneTopology(t);
      need(c.device);
      x.env = { ...envOf(x), ...c.when };
      measureThings(x);
      rulesTick(x);
      const v = x.devices[c.device].thing?.v[c.prop];
      return { pass: v === c.val, detail: `it is ${v}; look at the rules and at "Registered"` };
    }
    case 'enable': {
      const s = new Session(t, need(c.device).id);
      s.quiet = true;
      s.mode = 'user';
      s.pending = [];
      s.input('enable');
      if (!s.pending.length) return { pass: false, detail: 'there is no password for the privileged mode' };
      s.input(c.password);
      const pass = s.mode !== 'user';
      s.pending = [];
      return { pass, detail: 'the password is refused' };
    }
    case 'power':
      return { pass: !st.off.has(need(c.device).id), detail: 'no power' };
    case 'cables': {
      for (const l of t.links) {
        if (['wireless', 'console', 'usb-console'].includes(l.cable)) continue;
        const [a, b] = [key(l.a.device, l.a.iface), key(l.b.device, l.b.iface)];
        const name = `${devName(t, l.a.device)} - ${devName(t, l.b.device)}`;
        if (!st.up.get(a)?.line || !st.up.get(b)?.line) return { pass: false, detail: `the link ${name} is down` };
        if (st.phy.get(a)?.issue) return { pass: false, detail: `the link ${name} has errors` };
      }
      return { pass: true };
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
  t.live = false; // nobody has to wait for amber lights before a check
  bootPhones(t);
  return checks.map((c) => {
    try {
      const r = evalOne(t, c);
      return { label: checkLabel(topo, c), pass: r.pass, detail: r.pass ? undefined : r.detail };
    } catch (e) {
      return { label: checkLabel(topo, c), pass: false, detail: (e as Error).message };
    }
  });
}
