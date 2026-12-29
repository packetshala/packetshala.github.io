// IPv6 commands: addressing, static routes, OSPFv3, show commands, ping/traceroute.
import { netTime } from '../time';
import type { Device, Iface, Ospf6Process, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx, Handler } from './ios';
import { findIface, normalizeIfName, shortIfName } from '../devices';
import { getState } from '../compute';
import { key } from '../l2';
import { fmt6, isIp6, isLinkLocal, parse6, parseCidr6, prefix6 } from '../ip6';
import { addrsOf, forwards6, getState6, globalsOf, linkLocalOf, ospf6Proc, v6Enabled, type Route6 } from '../compute6';
import { ping6, traceroute6 } from '../sim6';
import { pingView, traceView } from '../flow';
import { raText } from './services2';

type Reg = (modes: string, pattern: string, handler: Handler, opts?: { devs?: string; approx?: boolean }) => void;

const str = (a: Args, k: string) => a[k] as string;
const bump = (c: CliCtx) => c.topo.rev++;
const ios = (c: CliCtx) => c.d.ios!;
const IFM = 'if,subif,ifrange';
const EXEC = 'user,priv';
const RT = 'router,l3switch,firewall';
const pad = (s: string, n: number) => (s.length >= n ? s + ' ' : s + ' '.repeat(n - s.length));

function ifaces(c: CliCtx): Iface[] {
  return c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);
}

function normAddrLine(a: string, flag?: string): string | null {
  if (flag === 'link-local') {
    const n = parse6(a);
    if (n === null || !isLinkLocal(n)) return null;
    return `${fmt6(n)} link-local`;
  }
  const c = parseCidr6(a);
  if (!c) return null;
  if (flag === 'eui-64') return `${fmt6(prefix6(c.addr, c.len))}/${c.len} eui-64`;
  return `${fmt6(c.addr)}/${c.len}`;
}

function proc6(c: CliCtx): Ospf6Process {
  const o = ios(c);
  o.ospf6 = o.ospf6 || [];
  if (!o.ospf6.length) o.ospf6.push({ pid: 1, passive: [] });
  return o.ospf6[0];
}

/** parse "<if> [<nh>] [<ad>]" or "<nh> [<ad>]" after the prefix of "ipv6 route" */
function parseRouteRest(d: Device, rest: string): { iface?: string; nextHop?: string; ad: number } | string {
  const t = rest.split(/\s+/).filter(Boolean);
  let k = 0;
  let iface: string | undefined;
  let nextHop: string | undefined;
  let ad = 1;
  const tryIf = (n: number) => {
    const word = t.slice(k, k + n).join('');
    const nn = normalizeIfName(word);
    return nn && findIface(d, nn) ? findIface(d, nn)!.name : undefined;
  };
  if (t[k] && !isIp6(t[k])) {
    iface = tryIf(1) ?? tryIf(2);
    if (!iface) return '% Invalid interface or next-hop address';
    k += tryIf(1) ? 1 : 2;
  }
  if (t[k] && isIp6(t[k])) nextHop = fmt6(parse6(t[k])!);
  if (nextHop) k++;
  if (t[k]) {
    if (!/^\d+$/.test(t[k]) || Number(t[k]) < 1 || Number(t[k]) > 254) return '% Invalid input (administrative distance 1-254)';
    ad = Number(t[k]);
    k++;
  }
  if (t[k]) return '% Invalid input';
  if (!iface && !nextHop) return '% Incomplete command.';
  if (nextHop && isLinkLocal(parse6(nextHop)!) && !iface) return '% Interface has to be specified for a link-local nexthop';
  return { iface, nextHop, ad };
}

export function registerIpv6(cmd: Reg) {
  // ---------------- global ----------------
  cmd('config', 'ipv6 unicast-routing', (c) => {
    ios(c).ipv6Routing = true;
    bump(c);
  }, { devs: RT });
  cmd('config', 'no ipv6 unicast-routing', (c) => {
    ios(c).ipv6Routing = false;
    bump(c);
  }, { devs: RT });
  cmd('config', 'ipv6 route <word:p> <rest:x>', (c, a) => {
    const cidr = parseCidr6(str(a, 'p'));
    if (!cidr) return void c.out.push('% Invalid IPv6 prefix - use the form 2001:DB8:2::/64 (or ::/0 for a default route)');
    const r = parseRouteRest(c.d, str(a, 'x'));
    if (typeof r === 'string') return void c.out.push(r);
    const o = ios(c);
    o.ipv6Routes = o.ipv6Routes || [];
    const prefix = fmt6(prefix6(cidr.addr, cidr.len));
    o.ipv6Routes = o.ipv6Routes.filter((x) => !(x.prefix === prefix && x.len === cidr.len && x.iface === r.iface && x.nextHop === r.nextHop));
    o.ipv6Routes.push({ prefix, len: cidr.len, ...r });
    if (!o.ipv6Routing) c.out.push('! PacketShala note: "ipv6 unicast-routing" is off - this router will not forward IPv6 packets for others until you enable it.');
    bump(c);
  }, { devs: RT });
  cmd('config', 'no ipv6 route <word:p> <rest:x>', (c, a) => {
    const cidr = parseCidr6(str(a, 'p'));
    if (!cidr) return void c.out.push('% Invalid IPv6 prefix');
    const r = parseRouteRest(c.d, str(a, 'x'));
    const prefix = fmt6(prefix6(cidr.addr, cidr.len));
    const o = ios(c);
    o.ipv6Routes = (o.ipv6Routes || []).filter((x) => !(x.prefix === prefix && x.len === cidr.len && (typeof r === 'string' || (x.iface === r.iface && x.nextHop === r.nextHop))));
    bump(c);
  }, { devs: RT });
  cmd('config', 'ipv6 router ospf <num:pid:1-65535>', (c, a) => {
    const o = ios(c);
    if (!o.ipv6Routing) return void c.out.push('% IPv6 routing not enabled');
    o.ospf6 = o.ospf6 || [];
    if (!o.ospf6.length) o.ospf6.push({ pid: Number(a.pid), passive: [] });
    else if (o.ospf6[0].pid !== Number(a.pid)) c.out.push(`% PacketShala simulates one OSPFv3 process per device; process ${o.ospf6[0].pid} is used.`);
    c.s.setMode('router6');
    bump(c);
  }, { devs: RT });
  cmd('config', 'no ipv6 router ospf <num:pid:1-65535>', (c) => {
    ios(c).ospf6 = [];
    for (const i of c.d.interfaces) delete i.ospf6;
    bump(c);
  }, { devs: RT });
  cmd('router6', 'router-id <ip:rid>', (c, a) => {
    proc6(c).routerId = str(a, 'rid');
    bump(c);
    const run = getState6(c.topo).ospf.get(c.d.id)?.rid;
    if (run && run !== str(a, 'rid')) c.out.push('% OSPFv3: Reload or use "clear ipv6 ospf process" command, for this to take effect');
  });
  cmd('router6', 'no router-id', (c) => {
    proc6(c).routerId = undefined;
    bump(c);
  });
  cmd('router6', 'passive-interface default', (c) => {
    Object.assign(proc6(c), { passiveDefault: true, passive: [] });
    bump(c);
  });
  cmd('router6', 'no passive-interface default', (c) => {
    Object.assign(proc6(c), { passiveDefault: false, passive: [] });
    bump(c);
  });
  const passive = (c: CliCtx, ifn: string, on: boolean) => {
    const i = findIface(c.d, ifn);
    if (!i) return void c.out.push('% Invalid interface');
    const p = proc6(c);
    const listed = (on && !p.passiveDefault) || (!on && p.passiveDefault);
    p.passive = p.passive.filter((x) => x !== i.name);
    if (listed) p.passive.push(i.name);
    bump(c);
  };
  cmd('router6', 'passive-interface <if:if>', (c, a) => passive(c, str(a, 'if'), true));
  cmd('router6', 'no passive-interface <if:if>', (c, a) => passive(c, str(a, 'if'), false));
  cmd('router6', 'default-information originate', (c) => {
    Object.assign(proc6(c), { defaultOriginate: true, defaultAlways: false });
    bump(c);
  });
  cmd('router6', 'default-information originate always', (c) => {
    Object.assign(proc6(c), { defaultOriginate: true, defaultAlways: true });
    bump(c);
  });
  cmd('router6', 'no default-information originate', (c) => {
    Object.assign(proc6(c), { defaultOriginate: false, defaultAlways: false });
    bump(c);
  });

  // ---------------- interface ----------------
  const addAddr = (c: CliCtx, line: string | null) => {
    if (!line) return void c.out.push('% Invalid IPv6 address - use 2001:DB8:1::1/64 (or FE80::1 link-local)');
    for (const i of ifaces(c)) {
      i.ipv6 = (i.ipv6 || []).filter((x) => x !== line && !(line.endsWith('link-local') && x.endsWith('link-local')));
      i.ipv6.push(line);
    }
    bump(c);
  };
  cmd(IFM, 'ipv6 address <word:a>', (c, a) => addAddr(c, normAddrLine(str(a, 'a'))));
  cmd(IFM, 'ipv6 address <word:a> eui-64', (c, a) => addAddr(c, normAddrLine(str(a, 'a'), 'eui-64')));
  cmd(IFM, 'ipv6 address <word:a> link-local', (c, a) => addAddr(c, normAddrLine(str(a, 'a'), 'link-local')));
  cmd(IFM, 'ipv6 address autoconfig', (c) => {
    for (const i of ifaces(c)) i.ipv6Autoconfig = true;
    bump(c);
  });
  cmd(IFM, 'no ipv6 address autoconfig', (c) => {
    for (const i of ifaces(c)) i.ipv6Autoconfig = false;
    bump(c);
  });
  cmd(IFM, 'no ipv6 address', (c) => {
    for (const i of ifaces(c)) i.ipv6 = [];
    bump(c);
  });
  cmd(IFM, 'no ipv6 address <word:a>', (c, a) => {
    const n = parseCidr6(str(a, 'a'));
    for (const i of ifaces(c)) i.ipv6 = (i.ipv6 || []).filter((x) => !n || parseCidr6(x.split(' ')[0])?.addr !== n.addr);
    bump(c);
  });
  cmd(IFM, 'ipv6 enable', (c) => {
    for (const i of ifaces(c)) i.ipv6Enable = true;
    bump(c);
  });
  cmd(IFM, 'no ipv6 enable', (c) => {
    for (const i of ifaces(c)) i.ipv6Enable = false;
    bump(c);
  });
  cmd(IFM, 'ipv6 ospf <num:pid:1-65535> area <num:area:0-4294967295>', (c, a) => {
    const o = ios(c);
    if (!o.ipv6Routing) return void c.out.push('% IPv6 routing not enabled');
    o.ospf6 = o.ospf6 || [];
    if (!o.ospf6.length) o.ospf6.push({ pid: Number(a.pid), passive: [] });
    for (const i of ifaces(c)) i.ospf6 = { pid: o.ospf6[0].pid, area: Number(a.area) };
    bump(c);
  }, { devs: RT });
  cmd(IFM, 'no ipv6 ospf <num:pid:1-65535> area <num:area:0-4294967295>', (c) => {
    for (const i of ifaces(c)) delete i.ospf6;
    bump(c);
  }, { devs: RT });
  const ospfIf = (field: 'ospf6Cost' | 'ospf6Priority' | 'ospf6Hello' | 'ospf6Dead') => (c: CliCtx, a: Args) => {
    for (const i of ifaces(c)) i[field] = Number(a.n);
    bump(c);
  };
  cmd(IFM, 'ipv6 ospf cost <num:n:1-65535>', ospfIf('ospf6Cost'), { devs: RT });
  cmd(IFM, 'ipv6 ospf priority <num:n:0-255>', ospfIf('ospf6Priority'), { devs: RT });
  cmd(IFM, 'ipv6 ospf hello-interval <num:n:1-65535>', ospfIf('ospf6Hello'), { devs: RT });
  cmd(IFM, 'ipv6 ospf dead-interval <num:n:1-65535>', ospfIf('ospf6Dead'), { devs: RT });
  cmd(IFM, 'no ipv6 ospf {cost|priority|hello-interval|dead-interval}:f', (c, a) => {
    const f = ({ cost: 'ospf6Cost', priority: 'ospf6Priority', 'hello-interval': 'ospf6Hello', 'dead-interval': 'ospf6Dead' } as const)[str(a, 'f') as 'cost'];
    for (const i of ifaces(c)) delete i[f];
    bump(c);
  }, { devs: RT });

  // ---------------- show ----------------
  cmd(EXEC, 'show ipv6 interface brief', (c) => c.out.push(showIpv6Brief(c.topo, c.d)));
  cmd(EXEC, 'show ipv6 interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    c.out.push(showIpv6Interface(c.topo, c.d, i));
  });
  cmd(EXEC, 'show ipv6 interface', (c) => c.out.push(c.d.interfaces.filter((i) => v6Enabled(c.d, i)).map((i) => showIpv6Interface(c.topo, c.d, i)).join('\n') || ''));
  cmd(EXEC, 'show ipv6 route', (c) => c.out.push(showIpv6Route(c.topo, c.d)), { devs: RT });
  cmd(EXEC, 'show ipv6 route {connected|static|ospf|local}:f', (c, a) => c.out.push(showIpv6Route(c.topo, c.d, str(a, 'f'))), { devs: RT });
  cmd(EXEC, 'show ipv6 neighbors', (c) => {
    c.out.push('IPv6 Address                              Age Link-layer Addr State Interface');
    for (const n of c.d.runtime.nd || []) c.out.push(`${pad(n.ip, 42)}${pad(String(Math.floor((netTime(c.topo) - (n.t ?? netTime(c.topo))) / 60000)), 4)}${pad(n.mac, 15)}REACH ${shortIfName(n.iface)}`);
  });
  cmd(EXEC, 'show ipv6 ospf neighbor', (c) => c.out.push(showOspf6Nbr(c.topo, c.d)), { devs: RT });
  cmd(EXEC, 'show ipv6 ospf interface brief', (c) => c.out.push(showOspf6IntBrief(c.topo, c.d)), { devs: RT });
  cmd(EXEC, 'show ipv6 ospf', (c) => {
    const o = getState6(c.topo).ospf.get(c.d.id);
    if (!o) return void c.out.push('% OSPFv3 is not configured');
    c.out.push(` Routing Process "ospfv3 ${o.pid}" with ID ${o.rid ?? '0.0.0.0'}`, ` Number of areas in this router is ${new Set(o.ifaces.map((i) => i.area)).size}`, ...o.problems.map((p) => ` ! ${p}`));
  }, { devs: RT });
  cmd(EXEC, 'show ipv6 protocols', (c) => {
    const L = ['IPv6 Routing Protocol is "connected"', 'IPv6 Routing Protocol is "static"'];
    const p = ospf6Proc(c.d);
    if (p) {
      L.push(`IPv6 Routing Protocol is "ospf ${p.pid}"`, `  Router ID ${getState6(c.topo).ospf.get(c.d.id)?.rid ?? '0.0.0.0'}`, '  Interfaces:');
      for (const i of c.d.interfaces.filter((x) => x.ospf6)) L.push(`    ${i.name} (Area ${i.ospf6!.area})`);
    }
    c.out.push(L.join('\n'));
  }, { devs: RT });
}

// ---------------------------------------------------------------------------
export function showIpv6Brief(topo: Topology, d: Device): string {
  const st = getState(topo);
  const s6 = getState6(topo);
  const L: string[] = [];
  for (const i of d.interfaces) {
    if (i.switchport && i.kind !== 'vlan') continue;
    const s = st.up.get(key(d.id, i.name));
    const status = i.shutdown ? 'administratively down' : s?.line ? 'up' : 'down';
    L.push(`${pad(i.name, 24)}[${status}/${s?.proto ? 'up' : 'down'}]`);
    const list = addrsOf(s6, d, i.name);
    if (!list.length) L.push('    unassigned');
    for (const a of list) L.push(`    ${fmt6(a.addr)}`);
  }
  return L.join('\n');
}

export function showIpv6Interface(topo: Topology, d: Device, i: Iface): string {
  const st = getState(topo);
  const s6 = getState6(topo);
  const s = st.up.get(key(d.id, i.name));
  const ll = linkLocalOf(s6, d, i.name);
  const L = [`${i.name} is ${i.shutdown ? 'administratively down' : s?.line ? 'up' : 'down'}, line protocol is ${s?.proto ? 'up' : 'down'}`];
  if (!v6Enabled(d, i)) return [...L, '  IPv6 is disabled'].join('\n');
  L.push(`  IPv6 is enabled, link-local address is ${ll !== undefined ? fmt6(ll) : '[none]'}`, '  No Virtual link-local address(es):', '  Global unicast address(es):');
  for (const a of globalsOf(s6, d, i.name)) L.push(`    ${fmt6(a.addr)}, subnet is ${fmt6(prefix6(a.addr, a.len))}/${a.len}${a.origin === 'eui-64' ? ' [EUI]' : a.origin === 'slaac' ? ' [EUI/CAL/PRE]' : ''}`);
  L.push('  Joined group address(es):', '    FF02::1');
  if (forwards6(d)) L.push('    FF02::2');
  if (i.ospf6) L.push('    FF02::5', '    FF02::6');
  L.push('  MTU is 1500 bytes', '  ICMP error messages limited to one every 100 milliseconds', '  ND DAD is enabled, number of DAD attempts: 1', '  ND reachable time is 30000 milliseconds');
  if (forwards6(d) && i.kind !== 'loopback') L.push('  ND advertised reachable time is 0 (unspecified)', '  ND router advertisements are sent every 200 seconds', ...raText(i));
  if (i.acl6In) L.push(`  Inbound access list ${i.acl6In}`);
  if (i.acl6Out) L.push(`  Outgoing access list ${i.acl6Out}`);
  return L.join('\n');
}

function nhText(topo: Topology, d: Device, r: Route6): string[] {
  return r.nh.map((n) => {
    if (n.iface === 'Null0') return '     via Null0, receive';
    if (r.code === 'C') return `     via ${n.iface}, directly connected`;
    if (r.code === 'L') return `     via ${n.iface}, receive`;
    return `     via ${n.ip !== undefined ? fmt6(n.ip) : ''}${n.ip !== undefined && n.iface ? ', ' : ''}${n.iface ?? ''}`;
  });
}

export function showIpv6Route(topo: Topology, d: Device, filter?: string): string {
  const s6 = getState6(topo);
  const routes = s6.routes.get(d.id) || [];
  const codeOf: Record<string, string> = { connected: 'C', static: 'S', ospf: 'O', local: 'L' };
  const list = routes.filter((r) => !filter || r.code.startsWith(codeOf[filter]));
  const L = [
    `IPv6 Routing Table - default - ${routes.length} entries`,
    'Codes: C - Connected, L - Local, S - Static, U - Per-user Static route',
    '       B - BGP, R - RIP, H - NHRP, I1 - ISIS L1',
    '       I2 - ISIS L2, IA - ISIS interarea, IS - ISIS summary, D - EIGRP',
    '       EX - EIGRP external, ND - ND Default, NDp - ND Prefix, DCE - Destination',
    '       NDr - Redirect, O - OSPF Intra, OI - OSPF Inter, OE1 - OSPF ext 1',
    '       OE2 - OSPF ext 2, ON1 - OSPF NSSA ext 1, ON2 - OSPF NSSA ext 2',
  ];
  const sorted = [...list].sort((a, b) => (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : a.len - b.len));
  for (const r of sorted) {
    L.push(`${pad(r.code, 3)}${fmt6(r.prefix)}/${r.len} [${r.ad}/${r.metric}]`);
    L.push(...nhText(topo, d, r));
  }
  if (!d.ios?.ipv6Routing) L.push('', '! PacketShala note: "ipv6 unicast-routing" is not enabled - this device does not forward IPv6 packets.');
  return L.join('\n');
}

export function showOspf6Nbr(topo: Topology, d: Device): string {
  const o = getState6(topo).ospf.get(d.id);
  if (!o) return '% OSPFv3 is not configured on this device';
  const L = [`            OSPFv3 Router with ID (${o.rid ?? '0.0.0.0'}) (Process ID ${o.pid})`, '', 'Neighbor ID     Pri   State           Dead Time   Interface ID    Interface'];
  for (const n of o.nbrs) {
    const pd = topo.devices[n.dev];
    const pidx = pd ? pd.interfaces.findIndex((x) => x.name === n.peerIface) + 1 : 0;
    L.push(`${pad(n.rid, 16)}${pad(String(n.prio), 6)}${pad(n.state, 16)}00:00:3${n.prio % 10}    ${pad(String(pidx), 16)}${n.iface}`);
  }
  for (const p of o.problems) L.push(`! ${p}`);
  return L.join('\n');
}

export function showOspf6IntBrief(topo: Topology, d: Device): string {
  const o = getState6(topo).ospf.get(d.id);
  if (!o) return '% OSPFv3 is not configured on this device';
  const L = ['Interface    PID   Area            Intf ID    Cost  State Nbrs F/C'];
  for (const i of o.ifaces) {
    const n = o.nbrs.filter((x) => x.iface === i.iface);
    const full = n.filter((x) => x.state.startsWith('FULL')).length;
    L.push(`${pad(shortIfName(i.iface), 13)}${pad(String(o.pid), 6)}${pad(String(i.area), 16)}${pad(String(d.interfaces.findIndex((x) => x.name === i.iface) + 1), 11)}${pad(String(i.cost), 6)}${pad(i.passive ? 'DR' : i.role === 'LOOP' ? 'LOOP' : i.role, 6)}${full}/${n.length}`);
  }
  return L.join('\n');
}

// ---------------------------------------------------------------------------
export function doPing6(c: CliCtx, host: string, count: number, source?: string) {
  if (source && !isIp6(source)) {
    const n = normalizeIfName(source);
    if (!n || !findIface(c.d, n)) return void c.out.push('% Invalid source interface');
    source = n;
  }
  const r = ping6(c.topo, c.d.id, host, count, { source });
  const dst = r.dstIp;
  c.out.push('Type escape sequence to abort.', `Sending ${count}, 100-byte ICMP Echos to ${dst}, timeout is 2 seconds:`);
  if (source) c.out.push(`Packet sent with a source address of ${r.srcIp}`);
  c.out.push(r.results.join(''));
  const ok = r.results.filter((x) => x === '!').length;
  c.out.push(`Success rate is ${Math.round((ok / count) * 100)} percent (${ok}/${count})${ok ? ', round-trip min/avg/max = 0/1/2 ms' : ''}`);
  if (!r.ok && r.reason) c.out.push(`! PacketShala hint: ${r.reason}`);
  else if (r.results[0] === '.' && ok) c.out.push('! PacketShala note: the first packet was lost while Neighbor Discovery (NDP) resolved the next-hop MAC address.');
  c.s.lastSim = pingView(c.d, r);
}

export function doTrace6(c: CliCtx, host: string) {
  const r = traceroute6(c.topo, c.d.id, host);
  c.out.push('Type escape sequence to abort.', `Tracing the route to ${fmt6(parse6(host)!)}`, '');
  for (const h of r.hops) c.out.push(`${String(h.ttl).padStart(3)} ${h.ip ? `${h.ip} 1 msec 0 msec 1 msec` : '*  *  *'}`);
  c.s.lastSim = traceView(c.d, host, r);
}
