// More IP commands: secondary addresses and other interface settings, static routes with
// options, DHCP server details, ARP, NAT timeouts, "clear" commands, CDP and LLDP details.
import { keep } from './keep';
import type { Device, DhcpPool, Iface, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { ifaces, storeLine } from './ccna2';
import { pid as platformId } from './show2';
import * as S from './show';
import { getState } from '../compute';
import { ifaceMaker, findIface, isSwitchType, shortIfName } from '../devices';
import { hwModel, hwOf } from '../hardware';
import { key } from '../l2';
import { broadcastOf, ipToInt, isIp, isValidMask, maskToPrefix, networkOf, prefixToMask, sameSubnet } from '../ip';
import { PORT_NAMES } from '../acl';
import { clockOf, fmtLease, netTime, zoneOf } from '../time';
import { runningImage } from '../images';
import { portMax } from '../phy';

const EXEC = 'user,priv';
const IFM = 'if,subif,ifrange';
const RT = 'router,l3switch,firewall';
const L3 = 'router,firewall';
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, w: string) => !!a.kw?.has(w);
const ios = (c: CliCtx) => c.d.ios!;
const bump = (c: CliCtx) => c.topo.rev++;
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const lpad = (s: string | number, n: number) => String(s).padStart(n);
const INVALID = "% Invalid input detected at '^' marker.";

export function registerIpMore(cmd: Reg) {
  registerIface(cmd);
  registerRoutes(cmd);
  registerGlobal(cmd);
  registerDhcp(cmd);
  registerClear(cmd);
  registerCdp(cmd);
}

// ---------------------------------------------------------------------------
// interface settings
// ---------------------------------------------------------------------------
type Face = (p: string, f: (i: Iface, a: Args, c: CliCtx) => string | void, o?: { devs?: string; approx?: boolean }) => void;
const facer = (cmd: Reg): Face => (p, f, o = {}) =>
  cmd(IFM, p, (c, a) => {
    for (const i of ifaces(c)) {
      const e = f(i, a, c);
      if (e) {
        c.out.push(e);
        break;
      }
    }
    bump(c);
  }, o);

function registerIface(cmd: Reg) {
  const face = facer(cmd);
  face('ip address <ip:ip> <ip:mask> secondary', (i, a, c) => {
    const [ip, mask] = [str(a, 'ip'), str(a, 'mask')];
    if (isSwitchType(c.d.type) && i.switchport && i.kind !== 'vlan') return '% Invalid input detected: this is a layer 2 port';
    if (!isValidMask(mask)) return `Bad mask 0x${ipToInt(mask).toString(16).toUpperCase()} for address ${ip}`;
    if (maskToPrefix(mask) < 31 && (ip === networkOf(ip, mask) || ip === broadcastOf(ip, mask))) return `Bad mask /${maskToPrefix(mask)} for address ${ip}`;
    if (i.ip === ip) return '% Secondary address cannot be the same as the primary address';
    for (const o of c.d.interfaces) for (const x of [...(o.ip ? [{ ip: o.ip, mask: o.mask! }] : []), ...(o.secondary ?? [])]) if (o !== i && o.vrf === i.vrf && (sameSubnet(ip, x.ip, x.mask) || sameSubnet(x.ip, ip, mask))) return `% ${networkOf(ip, mask)} overlaps with ${o.name}`;
    i.secondary = [...(i.secondary ?? []).filter((x) => x.ip !== ip), { ip, mask }];
  });
  const noAddr = (i: Iface, a: Args): string | void => {
    const ip = str(a, 'ip');
    if (i.secondary?.some((x) => x.ip === ip)) {
      i.secondary = i.secondary.filter((x) => x.ip !== ip);
      if (!i.secondary.length) delete i.secondary;
      return;
    }
    if (i.ip !== ip) return `Invalid address`;
    if (i.secondary?.length) return 'Must delete secondary before deleting primary';
    i.ip = i.mask = undefined;
  };
  face('no ip address <ip:ip> <ip:mask>', noAddr);
  face('no ip address <ip:ip> <ip:mask> secondary', noAddr);

  face('mac-address <mac:m>', (i, a) => {
    const m = str(a, 'm').toLowerCase();
    if (parseInt(m.slice(0, 2), 16) & 1) return '% Invalid MAC address - it is a multicast address';
    i.bia = i.bia ?? i.mac;
    i.mac = m;
  });
  face('no mac-address [<mac:m>]', (i) => {
    if (i.bia) i.mac = i.bia;
    delete i.bia;
  });
  face('mtu <num:n:64-17940>', (i, a) => {
    const n = Number(a.n);
    if (i.kind !== 'serial' && i.kind !== 'tunnel' && n > 9216) return INVALID;
    if (n === 1500) delete i.ifMtu;
    else i.ifMtu = n;
  });
  face('no mtu [<num:n:64-17940>]', (i) => void delete i.ifMtu);
  face('no ip mtu <num:n:68-9216>', (i) => void delete i.ipMtu, { devs: RT });
  face('no bandwidth [<num:b:1-10000000>]', (i) => {
    delete i.bandwidthSet;
    i.bandwidth = i.kind === 'serial' ? 1544 : i.kind === 'loopback' ? 8000000 : i.kind === 'tunnel' ? 100 : i.kind === 'vlan' ? 1000000 : portMax({ ...i, bandwidthSet: false, bandwidth: 1000000 } as Iface) * 1000;
  });
  face('arp timeout <num:n:0-2147483>', (i, a) => void (i.arpTimeout = Number(a.n)));
  face('no arp timeout [<num:n:0-2147483>]', (i) => void delete i.arpTimeout);
  face('mdix auto', (i) => void delete i.noMdix, { devs: 'switch,l3switch' });
  face('no mdix auto', (i) => void (i.noMdix = true), { devs: 'switch,l3switch' });
  face('hold-queue <num:n:0-4096> {in|out}:d', (i, a) => void (i.holdQueue = { ...i.holdQueue, [str(a, 'd')]: Number(a.n) }));
  face('no hold-queue [<num:n:0-4096>] {in|out}:d', (i, a) => {
    if (i.holdQueue) delete i.holdQueue[str(a, 'd') as 'in'];
    if (i.holdQueue && !Object.keys(i.holdQueue).length) delete i.holdQueue;
  });
  face('load-interval <num:n:30-600>', (i, a) => (Number(a.n) % 30 ? '% Interval must be a multiple of 30' : void (i.loadInterval = Number(a.n))));
  face('no load-interval', (i) => void delete i.loadInterval);
  face('tx-ring-limit <num:n:1-32767>', (i, a) => keep(i, 'tx-ring-limit ', `tx-ring-limit ${a.n}`), { approx: true });
  face('no tx-ring-limit', (i) => keep(i, 'tx-ring-limit '));
  face('carrier-delay <num:n:0-60>', (i, a) => keep(i, 'carrier-delay ', `carrier-delay ${a.n}`), { approx: true });
  face('no carrier-delay', (i) => keep(i, 'carrier-delay '));
  face('[no] snmp trap link-status', (i, a) => keep(i, 'no snmp trap link-status', has(a, 'no') ? 'no snmp trap link-status' : undefined));
  face('logging event link-status', (i) => void delete i.noLinkLog);
  face('no logging event link-status', (i) => void (i.noLinkLog = true));
  face('lldp transmit', (i) => void delete i.noLldpTx);
  face('no lldp transmit', (i) => void (i.noLldpTx = true));
  face('lldp receive', (i) => void delete i.noLldpRx);
  face('no lldp receive', (i) => void (i.noLldpRx = true));

  face('keepalive <num:n:0-32767> [<num:r:1-255>]', (i, a) => {
    if (i.kind === 'tunnel') return void (i.tunKeepalive = [Number(a.n), Number(a.r ?? 3)]);
    if (Number(a.n) === 10) delete i.keepaliveSec;
    else i.keepaliveSec = Number(a.n);
  }, { devs: RT });
  face('keepalive', (i) => {
    if (i.kind === 'tunnel') i.tunKeepalive = [10, 3];
    else delete i.keepaliveSec;
  }, { devs: RT });
  face('no keepalive', (i) => {
    if (i.kind === 'tunnel') delete i.tunKeepalive;
    else i.keepaliveSec = 0;
  }, { devs: RT });

  // ---- IP behaviour
  const flag = (p: string, k: 'noProxyArp' | 'noSplitHorizon' | 'noUnreach' | 'noRedirects') => {
    face(p, (i) => void delete i[k], { devs: RT });
    face(`no ${p}`, (i) => void (i[k] = true), { devs: RT });
  };
  flag('ip proxy-arp', 'noProxyArp');
  flag('ip split-horizon', 'noSplitHorizon');
  flag('ip split-horizon eigrp <num:as:1-65535>', 'noSplitHorizon');
  flag('ip unreachables', 'noUnreach');
  flag('ip redirects', 'noRedirects');
  face('ip directed-broadcast', (i) => void (i.directedBroadcast = true), { devs: RT });
  face('no ip directed-broadcast', (i) => void delete i.directedBroadcast, { devs: RT });
  face('ip verify unicast source reachable-via {rx|any}:m', (i, a) => void (i.urpf = str(a, 'm') as 'rx'), { devs: RT });
  face('ip verify unicast reverse-path', (i) => void (i.urpf = 'rx'), { devs: RT });
  face('no ip verify unicast [<rest:x>]', (i) => void delete i.urpf, { devs: RT });
  for (const w of ['ip mask-reply', 'ip route-cache', 'ip route-cache cef', 'ip virtual-reassembly', 'ip virtual-reassembly in', 'ip flow ingress', 'ip flow egress', 'ip accounting']) {
    if (w.startsWith('ip flow')) continue; // NetFlow
    face(w, (i) => keep(i, w, w), { devs: RT, approx: true });
    face(`no ${w}`, (i) => keep(i, w), { devs: RT });
  }
  face('ip tcp adjust-mss <num:n:500-1460>', (i, a) => keep(i, 'ip tcp adjust-mss ', `ip tcp adjust-mss ${a.n}`), { devs: RT });
  face('no ip tcp adjust-mss', (i) => keep(i, 'ip tcp adjust-mss '), { devs: RT });

  // ---- EIGRP, OSPF and RIP per interface
  face('ip hello-interval eigrp <num:as:1-65535> <num:n:1-65535>', (i, a) => void (i.eigrpHello = { ...i.eigrpHello, [Number(a.as)]: Number(a.n) }), { devs: RT });
  face('ip hold-time eigrp <num:as:1-65535> <num:n:1-65535>', (i, a) => void (i.eigrpHold = { ...i.eigrpHold, [Number(a.as)]: Number(a.n) }), { devs: RT });
  face('no ip hello-interval eigrp <num:as:1-65535> [<num:n:1-65535>]', (i, a) => {
    if (i.eigrpHello) delete i.eigrpHello[Number(a.as)];
    if (i.eigrpHello && !Object.keys(i.eigrpHello).length) delete i.eigrpHello;
  }, { devs: RT });
  face('no ip hold-time eigrp <num:as:1-65535> [<num:n:1-65535>]', (i, a) => {
    if (i.eigrpHold) delete i.eigrpHold[Number(a.as)];
    if (i.eigrpHold && !Object.keys(i.eigrpHold).length) delete i.eigrpHold;
  }, { devs: RT });
  face('ip bandwidth-percent eigrp <num:as:1-65535> <num:n:1-999999>', (i, a) => keep(i, `ip bandwidth-percent eigrp ${a.as} `, `ip bandwidth-percent eigrp ${a.as} ${a.n}`), { devs: RT, approx: true });
  face('no ip bandwidth-percent eigrp <num:as:1-65535> [<num:n:1-999999>]', (i, a) => keep(i, `ip bandwidth-percent eigrp ${a.as} `), { devs: RT });
  const area = (s: string): number | null => (/^\d+$/.test(s) ? Number(s) : isIp(s) ? ipToInt(s) : null);
  face('ip ospf <num:pid:1-65535> area <word:area>', (i, a, c) => {
    const n = area(str(a, 'area'));
    if (n === null) return INVALID;
    const o = ios(c);
    if (o.ospf.length && o.ospf[0].pid !== Number(a.pid)) return `% PacketShala simulates one OSPF process per device; process ${o.ospf[0].pid} exists`;
    if (!o.ospf.length) o.ospf.push({ pid: Number(a.pid), networks: [], passive: [] });
    i.ospfIf = { pid: Number(a.pid), area: n };
  }, { devs: RT });
  face('no ip ospf <num:pid:1-65535> area [<word:area>]', (i) => void delete i.ospfIf, { devs: RT });
  face('ip ospf mtu-ignore', (i) => void (i.ospfMtuIgnore = true), { devs: RT });
  face('no ip ospf mtu-ignore', (i) => void delete i.ospfMtuIgnore, { devs: RT });
  face('ip ospf retransmit-interval <num:n:1-65535>', (i, a) => void (i.ospfRetrans = Number(a.n)), { devs: RT });
  face('no ip ospf retransmit-interval', (i) => void delete i.ospfRetrans, { devs: RT });
  face('ip ospf transmit-delay <num:n:1-65535>', (i, a) => void (i.ospfDelay = Number(a.n)), { devs: RT });
  face('no ip ospf transmit-delay', (i) => void delete i.ospfDelay, { devs: RT });
  for (const [w, k] of [['send', 'ripSend'], ['receive', 'ripRecv']] as const) {
    face(`ip rip ${w} version {1|2}:v`, (i, a) => void (i[k] = [Number(str(a, 'v')) as 1]), { devs: RT });
    face(`ip rip ${w} version {1|2} {1|2}`, (i) => void (i[k] = [1, 2]), { devs: RT });
    face(`no ip rip ${w} version`, (i) => void delete i[k], { devs: RT });
  }

  // ---- back to the factory settings
  cmd('config', 'default interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    const mk = ifaceMaker(c.topo, c.d.type);
    const fresh: Iface = i.kind === 'eth' || i.kind === 'serial' ? mk(i.name, i.kind, i.bandwidth) : { name: i.name, kind: i.kind, bandwidth: i.bandwidth, mac: i.mac, shutdown: i.shutdown, ...(i.parent ? { parent: i.parent } : {}), ...(i.vlanId ? { vlanId: i.vlanId } : {}) };
    fresh.mac = i.bia ?? i.mac;
    fresh.shutdown = i.shutdown;
    for (const k of Object.keys(i)) delete (i as unknown as Record<string, unknown>)[k];
    Object.assign(i, fresh);
    c.out.push(`Interface ${i.name} set to default configuration`);
    bump(c);
  });
}

/** running-config lines of the settings above */
export function ifaceMoreLines(d: Device, i: Iface): string[] {
  const L: string[] = [];
  const add = (on: unknown, l: string) => on && L.push(` ${l}`);
  add(i.bia, `mac-address ${i.mac}`);
  add(i.ifMtu, `mtu ${i.ifMtu}`);
  add(i.loadInterval, `load-interval ${i.loadInterval}`);
  add(i.arpTimeout !== undefined, `arp timeout ${i.arpTimeout}`);
  add(i.noProxyArp, 'no ip proxy-arp');
  add(i.noSplitHorizon, 'no ip split-horizon');
  add(i.noUnreach, 'no ip unreachables');
  add(i.noRedirects, 'no ip redirects');
  add(i.directedBroadcast, 'ip directed-broadcast');
  add(i.urpf, `ip verify unicast source reachable-via ${i.urpf}`);
  add(i.ospfIf, `ip ospf ${i.ospfIf?.pid} area ${i.ospfIf?.area}`);
  add(i.ospfMtuIgnore, 'ip ospf mtu-ignore');
  add(i.ospfRetrans, `ip ospf retransmit-interval ${i.ospfRetrans}`);
  add(i.ospfDelay, `ip ospf transmit-delay ${i.ospfDelay}`);
  for (const [as, n] of Object.entries(i.eigrpHello ?? {})) add(1, `ip hello-interval eigrp ${as} ${n}`);
  for (const [as, n] of Object.entries(i.eigrpHold ?? {})) add(1, `ip hold-time eigrp ${as} ${n}`);
  add(i.ripSend, `ip rip send version ${i.ripSend?.join(' ')}`);
  add(i.ripRecv, `ip rip receive version ${i.ripRecv?.join(' ')}`);
  add(i.keepaliveSec === 0, 'no keepalive');
  add(i.keepaliveSec, `keepalive ${i.keepaliveSec}`);
  add(i.holdQueue?.in !== undefined, `hold-queue ${i.holdQueue?.in} in`);
  add(i.holdQueue?.out !== undefined, `hold-queue ${i.holdQueue?.out} out`);
  add(i.noLinkLog, 'no logging event link-status');
  add(i.noLldpTx, 'no lldp transmit');
  add(i.noLldpRx, 'no lldp receive');
  if (!isSwitchType(d.type)) return L;
  add(i.noMdix, 'no mdix auto');
  add(i.protectedPort, 'switchport protected');
  for (const b of i.blockUnknown ?? []) add(1, `switchport block ${b}`);
  const ag = i.portSecurity?.enabled ? i.portSecurity.aging : undefined;
  add(ag?.time, `switchport port-security aging time ${ag?.time}`);
  add(ag?.type === 'inactivity', 'switchport port-security aging type inactivity');
  add(ag?.static, 'switchport port-security aging static');
  add(i.dhcpRate, `ip dhcp snooping limit rate ${i.dhcpRate}`);
  add(i.arpRate !== undefined, i.arpRate ? `ip arp inspection limit rate ${i.arpRate}` : 'ip arp inspection limit none');
  add(i.verifySource, `ip verify source${i.verifySource === 'ip-mac' ? ' port-security' : ''}`);
  add(i.chanProto, `channel-protocol ${i.chanProto}`);
  add(i.lacpPrio !== undefined, `lacp port-priority ${i.lacpPrio}`);
  add(i.udld, `udld port${i.udld === 'aggressive' ? ' aggressive' : ''}`);
  add(i.mlsCos !== undefined, `mls qos cos ${i.mlsCos}`);
  add(i.mlsTrust, i.mlsTrust === 'phone' ? 'mls qos trust device cisco-phone' : `mls qos trust ${i.mlsTrust}`);
  for (const [v, x] of Object.entries(i.stpVlan ?? {})) {
    add(x.cost !== undefined, `spanning-tree vlan ${v} cost ${x.cost}`);
    add(x.prio !== undefined, `spanning-tree vlan ${v} port-priority ${x.prio}`);
  }
  add(i.portfastTrunk, 'spanning-tree portfast trunk');
  add(i.noPortfast, 'spanning-tree portfast disable');
  add(i.noBpduguard, 'spanning-tree bpduguard disable');
  add(i.stpLink, `spanning-tree link-type ${i.stpLink}`);
  return L;
}

// ---------------------------------------------------------------------------
// static routes with options
// ---------------------------------------------------------------------------
function registerRoutes(cmd: Reg) {
  const parse = (c: CliCtx, a: Args): { nh?: string; iface?: string; ad?: number; name?: string; permanent?: boolean; track?: number; tag?: number } | string => {
    const t = str(a, 'x').trim().split(/\s+/);
    const r: ReturnType<typeof parse> & object = {};
    // exit interface, written as one or two words
    if (!isIp(t[0])) {
      const one = t[0].toLowerCase().startsWith('null') ? 'Null0' : findIface(c.d, t[0])?.name;
      const two = !one && t[1] ? findIface(c.d, t[0] + t[1])?.name : undefined;
      if (!one && !two) return /^\d+$/.test(t[0]) ? INVALID : '% Invalid input detected (interface does not exist)';
      r.iface = one ?? two;
      t.splice(0, one ? (/^null$/i.test(t[0]) ? 2 : 1) : 2);
    }
    if (t[0] && isIp(t[0])) r.nh = t.shift();
    while (t.length) {
      const w = t.shift()!.toLowerCase();
      if (/^\d+$/.test(w) && r.ad === undefined) {
        if (Number(w) < 1 || Number(w) > 255) return INVALID;
        r.ad = Number(w);
      } else if ('name'.startsWith(w) && t[0]) r.name = t.shift();
      else if (w.length > 1 && 'permanent'.startsWith(w)) r.permanent = true;
      else if (w.length > 1 && 'track'.startsWith(w) && /^\d+$/.test(t[0] ?? '')) r.track = Number(t.shift());
      else if (w.length > 1 && 'tag'.startsWith(w) && /^\d+$/.test(t[0] ?? '')) r.tag = Number(t.shift());
      else return INVALID;
    }
    return r;
  };
  cmd('config', 'ip route <ip:net> <ip:mask> <rest:x>', (c, a) => {
    const [net, mask] = [str(a, 'net'), str(a, 'mask')];
    if (!isValidMask(mask) || networkOf(net, mask) !== net) return void c.out.push('%Inconsistent address and mask');
    const r = parse(c, a);
    if (typeof r === 'string') return void c.out.push(r);
    if (r.nh && c.d.interfaces.some((i) => i.ip === r.nh)) return void c.out.push("%Invalid next hop address (it's this router)");
    const list = ios(c).staticRoutes;
    const e = { prefix: net, mask, nextHop: r.nh, iface: r.iface, ad: r.ad ?? 1, name: r.name, permanent: r.permanent, track: r.track, tag: r.tag };
    for (const k of Object.keys(e) as (keyof typeof e)[]) if (e[k] === undefined) delete e[k];
    const k = list.findIndex((x) => x.prefix === net && x.mask === mask && x.nextHop === r.nh && x.iface === r.iface);
    if (k >= 0) list[k] = e;
    else list.push(e);
    bump(c);
  }, { devs: RT });
  cmd('config', 'no ip route <ip:net> <ip:mask>', (c, a) => {
    ios(c).staticRoutes = ios(c).staticRoutes.filter((r) => !(r.prefix === str(a, 'net') && r.mask === str(a, 'mask')));
    bump(c);
  }, { devs: RT });
  cmd('config', 'no ip route <ip:net> <ip:mask> <rest:x>', (c, a) => {
    const w = str(a, 'x').trim();
    const only = /^\d+$/.test(w) ? { ad: Number(w) } : parse(c, a);
    if (typeof only === 'string') return void c.out.push(only);
    const before = ios(c).staticRoutes.length;
    const o = only as { nh?: string; iface?: string; ad?: number };
    ios(c).staticRoutes = ios(c).staticRoutes.filter((r) => !(r.prefix === str(a, 'net') && r.mask === str(a, 'mask') && (!o.nh || r.nextHop === o.nh) && (!o.iface || r.iface === o.iface) && (o.ad === undefined || r.ad === o.ad)));
    if (ios(c).staticRoutes.length === before) c.out.push('%No matching route to delete');
    bump(c);
  }, { devs: RT });
  cmd('config', 'ip default-network <ip:n>', (c, a) => {
    ios(c).defaultNetworks = [...new Set([...(ios(c).defaultNetworks ?? []), str(a, 'n')])];
    bump(c);
  }, { devs: RT });
  cmd('config', 'no ip default-network <ip:n>', (c, a) => {
    ios(c).defaultNetworks = (ios(c).defaultNetworks ?? []).filter((x) => x !== str(a, 'n'));
    if (!ios(c).defaultNetworks!.length) delete ios(c).defaultNetworks;
    bump(c);
  }, { devs: RT });
  cmd(EXEC, 'show ip static route', (c) => {
    const st = getState(c.topo);
    c.out.push('Codes: M - Manual static, A - AAA download, N - IP NAT, D - DHCP,', '       P - Permanent, T - Tracked route', 'Codes in []: A - active, N - non-active, B - BFD-tracked, D - Not Tracked, P - permanent', '');
    for (const r of ios(c).staticRoutes) {
      const on = (st.routes.get(c.d.id) ?? []).some((x) => x.code.startsWith('S') && x.prefix === r.prefix && x.mask === r.mask && x.nh.some((h) => h.ip === r.nextHop || (!r.nextHop && h.iface === r.iface)));
      c.out.push(`M${r.permanent ? ' P' : ''}  ${r.prefix}/${maskToPrefix(r.mask)} [${r.ad}/0] via ${[r.iface, r.nextHop].filter(Boolean).join(' ')} [${on ? 'A' : 'N'}]${r.name ? `  ${r.name}` : ''}`);
    }
  }, { devs: RT });
  cmd(EXEC, 'show ip route summary', (c) => {
    const l = (getState(c.topo).routes.get(c.d.id) ?? []).filter((r) => r.code !== 'L');
    const src: [string, (code: string) => boolean][] = [['connected', (x) => x === 'C'], ['static', (x) => x.startsWith('S')], ...(ios(c).rip ? ([['rip', (x: string) => x.startsWith('R')]] as [string, (code: string) => boolean][]) : []), ...ios(c).ospf.map((p) => [`ospf ${p.pid}`, (x: string) => x.startsWith('O')] as [string, (code: string) => boolean]), ...(ios(c).eigrp ?? []).map((p) => [`eigrp ${p.asn}`, (x: string) => x.startsWith('D')] as [string, (code: string) => boolean]), ...(ios(c).bgp ? ([[`bgp ${ios(c).bgp!.asn}`, (x: string) => x.startsWith('B')]] as [string, (code: string) => boolean][]) : [])];
    const classful = (r: { prefix: string; mask: string }) => {
      const f = Number(r.prefix.split('.')[0]);
      return maskToPrefix(r.mask) <= (f < 128 ? 8 : f < 192 ? 16 : 24);
    };
    c.out.push('IP routing table name is default (0x0)', `IP routing table maximum-paths is ${ios(c).ospf[0]?.maxPaths ?? 4}`, 'Route Source    Networks    Subnets     Replicates  Overhead    Memory (bytes)');
    let [n, s] = [0, 0];
    for (const [name, f] of src) {
      const x = l.filter((r) => f(r.code));
      const net = x.filter(classful).length;
      n += net;
      s += x.length - net;
      c.out.push(`${pad(name, 16)}${pad(net, 12)}${pad(x.length - net, 12)}${pad(0, 12)}${pad(x.length * 64, 12)}${x.length * 180}`);
    }
    c.out.push(`${pad('Total', 16)}${pad(n, 12)}${pad(s, 12)}${pad(0, 12)}${pad((n + s) * 64, 12)}${(n + s) * 180}`);
  }, { devs: RT });
  cmd(EXEC, 'show ip route <ip:net> <ip:mask> longer-prefixes', (c, a) => {
    const [net, mask] = [str(a, 'net'), str(a, 'mask')];
    c.out.push(S.showIpRoute(c.topo, c.d, undefined, (r) => maskToPrefix(r.mask) >= maskToPrefix(mask) && networkOf(r.prefix, mask) === networkOf(net, mask)));
  }, { devs: RT });
  cmd(EXEC, 'show ip route {ospf|eigrp|bgp}:f <num:n:1-65535>', (c, a) => {
    const f = str(a, 'f');
    const id = f === 'ospf' ? ios(c).ospf[0]?.pid : f === 'eigrp' ? ios(c).eigrp?.[0]?.asn : ios(c).bgp?.asn;
    c.out.push(id === Number(a.n) ? S.showIpRoute(c.topo, c.d, f) : S.showIpRoute(c.topo, c.d, 'none'));
  }, { devs: RT });
}

// ---------------------------------------------------------------------------
// global IP commands
// ---------------------------------------------------------------------------
function registerGlobal(cmd: Reg) {
  cmd('config', 'ip name-server <rest:l>', (c, a) => {
    const l = str(a, 'l').trim().split(/\s+/);
    if (l.some((x) => !isIp(x))) return void c.out.push(INVALID);
    const o = ios(c);
    for (const x of l) if (!o.nameServers.includes(x) && o.nameServers.length < 6) o.nameServers.push(x);
  });
  cmd('config', 'no ip name-server [<ip:ip>]', (c, a) => void (ios(c).nameServers = a.ip ? ios(c).nameServers.filter((x) => x !== a.ip) : []));
  cmd('config', 'ip domain lookup', (c) => void (ios(c).domainLookup = true));
  cmd('config', 'no ip domain name', (c) => void delete ios(c).domainName);
  cmd('config', 'ip domain-list <word:n>', (c, a) => storeLine(c, `ip domain-list ${str(a, 'n')}`));
  cmd('config', 'no ip domain-list <word:n>', (c, a) => storeLine(c, `ip domain-list ${str(a, 'n')}`, false));
  cmd('config', 'ip host <word:h> <num:p:0-65535> <ip:ip>', (c, a) => void (ios(c).hosts[str(a, 'h').toLowerCase()] = str(a, 'ip')));
  cmd('config', 'ip host <word:h> <ip:ip> <rest:more>', (c, a) => {
    ios(c).hosts[str(a, 'h').toLowerCase()] = str(a, 'ip');
    c.out.push('! PacketShala: only the first address of a host name is used');
  });
  cmd('config', 'no ip host <word:h> <rest:x>', (c, a) => void delete ios(c).hosts[str(a, 'h').toLowerCase()]);
  cmd('config', 'no ip host <word:h>', (c, a) => void delete ios(c).hosts[str(a, 'h').toLowerCase()]);

  cmd('config', 'arp <ip:ip> <mac:m> arpa [<if:if>]', (c, a) => {
    ios(c).arps = [...(ios(c).arps ?? []).filter((x) => x.ip !== str(a, 'ip')), { ip: str(a, 'ip'), mac: str(a, 'm').toLowerCase() }];
    bump(c);
  });
  cmd('config', 'no arp <ip:ip> [<mac:m>] [arpa]', (c, a) => {
    ios(c).arps = (ios(c).arps ?? []).filter((x) => x.ip !== str(a, 'ip'));
    if (!ios(c).arps!.length) delete ios(c).arps;
    bump(c);
  });

  const udp = (s: string | undefined): number | undefined => (s === undefined ? undefined : /^\d+$/.test(s) ? Number(s) : ({ ...PORT_NAMES, 'netbios-ns': 137, 'netbios-dgm': 138, tacacs: 49, time: 37 } as Record<string, number>)[s.toLowerCase()]);
  cmd('config', 'ip forward-protocol udp [<word:p>]', (c, a) => {
    const n = udp(a.p as string | undefined);
    const o = ios(c);
    if (a.p && n === undefined) return void c.out.push(INVALID);
    o.noForwardUdp = n === undefined ? [] : (o.noForwardUdp ?? []).filter((x) => x !== n);
    if (n !== undefined && ![37, 49, 53, 67, 68, 69, 137, 138].includes(n)) o.forwardUdp = [...new Set([...(o.forwardUdp ?? []), n])];
    if (!o.noForwardUdp.length) delete o.noForwardUdp;
  }, { devs: RT });
  cmd('config', 'no ip forward-protocol [udp] [<word:p>]', (c, a) => {
    const n = udp(a.p as string | undefined);
    const o = ios(c);
    if (a.p && n === undefined) return void c.out.push(INVALID);
    o.noForwardUdp = n === undefined ? [37, 49, 53, 67, 68, 69, 137, 138] : [...new Set([...(o.noForwardUdp ?? []), n])];
    if (n !== undefined) o.forwardUdp = (o.forwardUdp ?? []).filter((x) => x !== n);
    if (!o.forwardUdp?.length) delete o.forwardUdp;
  }, { devs: RT });

  // web server of the device
  cmd('config', 'ip http server', (c) => void (ios(c).http = true));
  cmd('config', 'no ip http server', (c) => void delete ios(c).http);
  cmd('config', 'ip http secure-server', (c) => {
    if (!ios(c).https && !ios(c).rsaBits) c.out.push('% Generating 1024 bit RSA keys, keys will be non-exportable...', '[OK] (elapsed time was 0 seconds)');
    ios(c).https = true;
  });
  cmd('config', 'no ip http secure-server', (c) => void delete ios(c).https);
  cmd('config', 'ip http authentication {local|enable|aaa}:m', (c, a) => storeLine(c, `ip http authentication ${str(a, 'm')}`, true, 'ip http authentication '));
  cmd('config', 'no ip http authentication', (c) => storeLine(c, 'ip http authentication ', false));
  cmd(EXEC, 'show ip http server status', (c) => c.out.push(`HTTP server status: ${ios(c).http ? 'Enabled' : 'Disabled'}`, 'HTTP server port: 80', `HTTP server authentication method: ${ios(c).extraLines.find((x) => x.startsWith('ip http authentication '))?.split(' ')[3] ?? 'enable'}`, `HTTP secure server status: ${ios(c).https ? 'Enabled' : 'Disabled'}`, 'HTTP secure server port: 443'));

  // on/off lines that change nothing in the simulator
  const flags = ['ip source-route', 'ip subnet-zero', 'ip finger', 'ip bootp server', 'ip gratuitous-arps', 'ip identd', 'ip tcp path-mtu-discovery', 'ip tcp selective-ack', 'ip igmp snooping', 'ip routing protocol purge interface', 'ip icmp redirect host'];
  for (const f of flags) {
    cmd('config', f, (c) => (storeLine(c, `no ${f}`, false), storeLine(c, f)), { approx: true });
    cmd('config', `no ${f}`, (c) => (storeLine(c, f, false), storeLine(c, `no ${f}`)), { approx: true });
  }
  for (const [p, r] of [['ip tcp mss', '68-10000'], ['ip tcp window-size', '0-1073741823'], ['ip tcp synwait-time', '5-300']] as const) {
    cmd('config', `${p} <num:n:${r}>`, (c, a) => storeLine(c, `${p} ${a.n}`, true, `${p} `), { approx: true });
    cmd('config', `no ${p} [<num:n:${r}>]`, (c) => storeLine(c, `${p} `, false));
  }
  cmd('config', 'ip icmp rate-limit unreachable <num:n:1-4294967295>', (c, a) => storeLine(c, `ip icmp rate-limit unreachable ${a.n}`, true, 'ip icmp rate-limit unreachable'), { approx: true });
  cmd('config', 'no ip icmp rate-limit unreachable', (c) => storeLine(c, 'no ip icmp rate-limit unreachable'), { approx: true });
  cmd('config', 'license boot module <word:m> technology-package <word:p>', (c, a) => {
    c.s.ask('PLEASE  READ THE  FOLLOWING TERMS  CAREFULLY.\n! PacketShala: all features work without a licence; here you only practise the command.\n\nACCEPT? [yes/no]: ', false, (v) => {
      if (!/^y/i.test(v.trim())) return '';
      storeLine({ ...c, d: c.s.d }, `license boot module ${str(a, 'm')} technology-package ${str(a, 'p')}`);
      return "% use 'write' command to make license boot config take effect on next boot";
    });
  }, { devs: 'router' });
  cmd('config', 'no license boot module <word:m> technology-package <word:p> [disable]', (c, a) => storeLine(c, `license boot module ${str(a, 'm')} technology-package ${str(a, 'p')}`, false), { devs: 'router' });
  cmd('config', 'license boot module <word:m> technology-package <word:p> disable', (c, a) => storeLine(c, `license boot module ${str(a, 'm')} technology-package ${str(a, 'p')}`, false), { devs: 'router' });
  cmd(EXEC, 'show ip arp <ip:ip>', (c, a) => c.out.push(S.showArp(c.topo, c.d, (r) => r.ip === str(a, 'ip'))));
  cmd(EXEC, 'show ip arp <if:if>', (c, a) => c.out.push(S.showArp(c.topo, c.d, (r) => r.iface === findIface(c.d, str(a, 'if'))?.name)));
  cmd(EXEC, 'show ip traffic', (c) => {
    const n = Object.values(c.d.runtime.ctr ?? {}).reduce((s, x) => ({ i: s.i + x.in, o: s.o + x.out }), { i: 0, o: 0 });
    c.out.push('IP statistics:', `  Rcvd:  ${n.i} total, ${n.i} local destination`, '         0 format errors, 0 checksum errors, 0 bad hop count', '         0 unknown protocol, 0 not a gateway', '  Frags: 0 reassembled, 0 timeouts, 0 couldn\'t reassemble', `  Sent:  ${n.o} generated, 0 forwarded`, '! PacketShala counts the pings and connections of this simulation only.');
  });
  cmd(EXEC, 'show ip cef', (c) => {
    c.out.push('Prefix               Next Hop             Interface');
    const row = (p: string, h: string, i = '') => c.out.push(`${pad(p, 21)}${pad(h, 21)}${i}`.trimEnd());
    const l = getState(c.topo).routes.get(c.d.id) ?? [];
    if (!l.some((r) => r.mask === '0.0.0.0')) row('0.0.0.0/0', 'no route');
    row('0.0.0.0/8', 'drop');
    row('0.0.0.0/32', 'receive');
    for (const r of [...l].sort((x, y) => ipToInt(x.prefix) - ipToInt(y.prefix) || maskToPrefix(x.mask) - maskToPrefix(y.mask))) {
      if (r.code === 'L') row(`${r.prefix}/32`, 'receive', r.nh[0].iface);
      else r.nh.forEach((h, k) => row(k ? '' : `${r.prefix}/${maskToPrefix(r.mask)}`, r.code === 'C' ? 'attached' : h.iface === 'Null0' ? 'drop' : h.ip ?? 'attached', h.iface));
    }
    row('127.0.0.0/8', 'drop');
    row('224.0.0.0/4', 'drop');
    row('224.0.0.0/24', 'receive');
    row('240.0.0.0/4', 'drop');
    row('255.255.255.255/32', 'receive');
  }, { devs: RT });
}

// ---------------------------------------------------------------------------
// DHCP server
// ---------------------------------------------------------------------------
const pool = (c: CliCtx): DhcpPool => ios(c).dhcpPools.find((p) => p.name === c.s.pool)!;

function registerDhcp(cmd: Reg) {
  const P = (p: string, f: (x: DhcpPool, a: Args, c: CliCtx) => string | void, o: { approx?: boolean } = {}) =>
    cmd('dhcp', p, (c, a) => {
      const e = f(pool(c), a, c);
      if (e) c.out.push(e);
      bump(c);
    }, o);
  const ips = (a: Args): string[] | null => {
    const l = str(a, 'l').trim().split(/\s+/);
    return l.length <= 8 && l.every(isIp) ? l : null;
  };
  const net = (x: DhcpPool, ip: string, mask: string): string | void => {
    if (!isValidMask(mask)) return '% Invalid mask';
    if (x.host) return '% This command may not be used with host pools.';
    x.network = networkOf(ip, mask);
    x.mask = mask;
  };
  P('network <ip:net>', (x, a) => {
    const f = Number(str(a, 'net').split('.')[0]);
    return net(x, str(a, 'net'), prefixToMask(f < 128 ? 8 : f < 192 ? 16 : 24));
  });
  P('network <ip:net> <ip:mask>', (x, a) => net(x, str(a, 'net'), str(a, 'mask')));
  P('network <ip:net> <word:p>', (x, a) => {
    const m = /^\/(\d+)$/.exec(str(a, 'p'));
    return m && Number(m[1]) >= 1 && Number(m[1]) <= 30 ? net(x, str(a, 'net'), prefixToMask(Number(m[1]))) : INVALID;
  });
  P('no network', (x) => void (x.network = x.mask = undefined));
  const host = (x: DhcpPool, ip: string, mask: string): string | void => {
    if (x.network) return '% This command may not be used with network, origin, vrf or relay pools.';
    x.host = { ip, mask };
  };
  P('host <ip:ip>', (x, a) => host(x, str(a, 'ip'), '255.255.255.0'));
  P('host <ip:ip> <ip:mask>', (x, a) => (isValidMask(str(a, 'mask')) ? host(x, str(a, 'ip'), str(a, 'mask')) : '% Invalid mask'));
  P('no host', (x) => void delete x.host);
  P('client-identifier <word:i>', (x, a) => {
    const h = str(a, 'i').replace(/\./g, '').toLowerCase();
    if (!/^[0-9a-f]+$/.test(h)) return '% Invalid client identifier';
    if (h.length !== 14 || !h.startsWith('01')) return `! PacketShala hint: for a PC the client identifier is 01 and its MAC address, for example 0100.d0ba.8e74.02`;
    x.clientId = str(a, 'i').toLowerCase();
  });
  P('no client-identifier', (x) => void delete x.clientId);
  P('hardware-address <mac:m> [<word:t>]', (x, a) => void (x.hw = str(a, 'm').toLowerCase()));
  P('no hardware-address', (x) => void delete x.hw);
  P('client-name <word:n>', (x, a) => void (x.options = [...(x.options ?? []).filter((y) => !y.startsWith('client-name ')), `client-name ${str(a, 'n')}`]));
  P('default-router <rest:l>', (x, a) => {
    const l = ips(a);
    if (!l) return INVALID;
    [x.defaultRouter] = l;
    if (l.length > 1) x.gws = l.slice(1);
    else delete x.gws;
  });
  P('no default-router [<rest:l>]', (x) => {
    delete x.defaultRouter;
    delete x.gws;
  });
  P('dns-server <rest:l>', (x, a) => {
    const l = ips(a);
    if (!l) return INVALID;
    [x.dns] = l;
    if (l.length > 1) x.dnsMore = l.slice(1);
    else delete x.dnsMore;
  });
  P('no dns-server [<rest:l>]', (x) => {
    delete x.dns;
    delete x.dnsMore;
  });
  P('netbios-name-server <rest:l>', (x, a) => {
    const l = ips(a);
    if (!l) return INVALID;
    x.netbios = l;
  });
  P('no netbios-name-server [<rest:l>]', (x) => void delete x.netbios);
  P('netbios-node-type {b-node|h-node|m-node|p-node}:t', (x, a) => void (x.nodeType = str(a, 't')));
  P('no netbios-node-type', (x) => void delete x.nodeType);
  P('domain-name <word:d>', (x, a) => void (x.domain = str(a, 'd')));
  P('no domain-name [<word:d>]', (x) => void delete x.domain);
  P('lease <num:d:0-365> [<num:h:0-23>] [<num:m:0-59>]', (x, a) => {
    x.leaseTime = [Number(a.d), Number(a.h ?? 0), Number(a.m ?? 0)];
    x.lease = Number(a.d);
    delete x.leaseForever;
  });
  P('lease infinite', (x) => {
    x.leaseForever = true;
    delete x.leaseTime;
    delete x.lease;
  });
  P('no lease', (x) => {
    delete x.leaseForever;
    delete x.leaseTime;
    delete x.lease;
  });
  P('bootfile <word:f>', (x, a) => void (x.boot = str(a, 'f')));
  P('no bootfile', (x) => void delete x.boot);
  P('next-server <ip:ip>', (x, a) => void (x.next = str(a, 'ip')));
  P('no next-server', (x) => void delete x.next);
  P('import all', (x) => void (x.options = [...(x.options ?? []).filter((y) => y !== 'import all'), 'import all']), { approx: true });
  P('option <num:n:0-254> {ip|ascii|hex}:k <rest:v>', (x, a) => {
    const n = Number(a.n);
    const ip = str(a, 'k') === 'ip' ? str(a, 'v').trim().split(/\s+/) : [];
    if (str(a, 'k') === 'ip' && !ip.every(isIp)) return INVALID;
    if (n === 150 || n === 66) {
      if (ip[0]) x.tftp = ip[0];
      if (n === 150) return;
    }
    if (n === 3 && ip[0]) x.defaultRouter = ip[0];
    else if (n === 6 && ip[0]) x.dns = ip[0];
    else x.options = [...(x.options ?? []).filter((y) => !y.startsWith(`option ${n} `)), `option ${n} ${str(a, 'k')} ${str(a, 'v')}`];
  });
  P('no option <num:n:0-254> [<rest:v>]', (x, a) => {
    if (Number(a.n) === 150) delete x.tftp;
    x.options = (x.options ?? []).filter((y) => !y.startsWith(`option ${Number(a.n)} `));
    if (!x.options.length) delete x.options;
  });

  cmd('config', 'ip dhcp ping packets <num:n:0-10>', (c, a) => void (ios(c).dhcpPing = Number(a.n)), { devs: RT + ',switch' });
  cmd('config', 'no ip dhcp ping packets', (c) => void delete ios(c).dhcpPing, { devs: RT + ',switch' });
  cmd('config', 'ip dhcp ping timeout <num:n:100-10000>', (c, a) => storeLine(c, `ip dhcp ping timeout ${a.n}`, true, 'ip dhcp ping timeout '), { devs: RT + ',switch', approx: true });
  cmd('config', '[no] ip dhcp conflict logging', (c, a) => storeLine(c, 'no ip dhcp conflict logging', has(a, 'no')), { devs: RT + ',switch' });

  cmd(EXEC, 'show ip dhcp binding <ip:ip>', (c, a) => c.out.push(showBinding(c.topo, c.d, str(a, 'ip'))));
  cmd(EXEC, 'show ip dhcp binding', (c) => c.out.push(showBinding(c.topo, c.d)));
  cmd(EXEC, 'show ip dhcp pool <word:n>', (c, a) => c.out.push(S.showDhcpPool(c.d, str(a, 'n'))));
  cmd(EXEC, 'show ip dhcp conflict', (c) => {
    c.out.push('IP address        Detection method   Detection time          VRF');
    for (const x of c.d.runtime.conflicts ?? []) c.out.push(`${pad(x.ip, 18)}${pad(x.how, 19)}${fmtLease(clockOf(c.topo, c.d) - (netTime(c.topo) - x.t), zoneOf(c.d, clockOf(c.topo, c.d)))}`);
  });
  cmd(EXEC, 'show ip dhcp server statistics', (c) => {
    const n = c.d.runtime.dhcpStat ?? {};
    const L = (k: string) => `${pad(k, 21)}${n[k] ?? 0}`;
    c.out.push('Memory usage         ' + (24000 + c.d.runtime.leases.length * 400), `Address pools        ${ios(c).dhcpPools.length}`, 'Database agents      0', `Automatic bindings   ${c.d.runtime.leases.filter((l) => !l.manual).length}`, `Manual bindings      ${c.d.runtime.leases.filter((l) => l.manual).length}`, 'Expired bindings     ' + (n.expired ?? 0), 'Malformed messages   0', 'Secure arp entries   0', '', 'Message              Received', L('BOOTREQUEST'), L('DHCPDISCOVER'), L('DHCPREQUEST'), L('DHCPDECLINE'), L('DHCPRELEASE'), L('DHCPINFORM'), '', 'Message              Sent', L('BOOTREPLY'), L('DHCPOFFER'), L('DHCPACK'), L('DHCPNAK'));
  });
}

export function poolLines(p: DhcpPool): string[] {
  const L = [`ip dhcp pool ${p.name}`];
  if (p.network) L.push(` network ${p.network} ${p.mask}`);
  if (p.host) L.push(` host ${p.host.ip} ${p.host.mask}`);
  if (p.clientId) L.push(` client-identifier ${p.clientId}`);
  if (p.hw) L.push(` hardware-address ${p.hw}`);
  if (p.defaultRouter) L.push(` default-router ${[p.defaultRouter, ...(p.gws ?? [])].join(' ')}`);
  if (p.dns) L.push(` dns-server ${[p.dns, ...(p.dnsMore ?? [])].join(' ')}`);
  if (p.netbios) L.push(` netbios-name-server ${p.netbios.join(' ')}`);
  if (p.nodeType) L.push(` netbios-node-type ${p.nodeType}`);
  if (p.domain) L.push(` domain-name ${p.domain}`);
  if (p.leaseForever) L.push(' lease infinite');
  else if (p.leaseTime) L.push(` lease ${p.leaseTime.join(' ').replace(/( 0)+$/, '')}`);
  else if (p.lease) L.push(` lease ${p.lease}`);
  if (p.boot) L.push(` bootfile ${p.boot}`);
  if (p.next) L.push(` next-server ${p.next}`);
  if (p.tftp) L.push(` option 150 ip ${p.tftp}`);
  for (const o of p.options ?? []) L.push(` ${o}`);
  return L;
}

function showBinding(topo: Topology, d: Device, only?: string): string {
  const L = ['Bindings from all pools not associated with VRF:', 'IP address          Client-ID/              Lease expiration        Type', '                    Hardware address/', '                    User name'];
  const now = clockOf(topo, d);
  for (const l of d.runtime.leases) {
    if (only && l.ip !== only) continue;
    const id = '01' + l.mac.replace(/\W/g, '');
    L.push(`${pad(l.ip, 20)}${pad((id.match(/.{1,4}/g) ?? []).join('.'), 24)}${pad(l.end === undefined ? 'Infinite' : fmtLease(now + (l.end - netTime(topo)), zoneOf(d, now)), 24)}${l.manual ? 'Manual' : 'Automatic'}`);
  }
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// clear
// ---------------------------------------------------------------------------
function registerClear(cmd: Reg) {
  cmd('priv', 'clear arp-cache [<if:if>]', (c, a) => void (c.d.runtime.arp = a.if ? c.d.runtime.arp.filter((x) => x.iface !== findIface(c.d, str(a, 'if'))?.name) : []));
  cmd('priv', 'clear ip arp <ip:ip>', (c, a) => void (c.d.runtime.arp = c.d.runtime.arp.filter((x) => x.ip !== str(a, 'ip'))));
  cmd('priv', 'clear ip route {*}', (c) => {
    delete c.d.runtime.routeAt;
    bump(c);
  }, { devs: RT });
  cmd('priv', 'clear ip route <ip:n> [<ip:m>]', (c, a) => {
    const at = c.d.runtime.routeAt ?? {};
    for (const k of Object.keys(at)) if (k.startsWith(str(a, 'n') + '/') && (!a.m || k.endsWith('/' + a.m))) delete at[k];
    bump(c);
  }, { devs: RT });
  cmd('priv', 'clear ip nat translation {*}', (c) => {
    c.d.runtime.nat = c.d.runtime.nat.filter((e) => e.static);
  }, { devs: RT });
  cmd('priv', 'clear ip nat translation {inside|outside} <ip:g> <ip:l>', (c, a) => {
    const n = (x: string) => x.split(':')[0];
    c.d.runtime.nat = c.d.runtime.nat.filter((e) => e.static || !((n(e.insideGlobal) === str(a, 'g') && n(e.insideLocal) === str(a, 'l')) || (n(e.outsideLocal) === str(a, 'g') && n(e.outsideGlobal) === str(a, 'l'))));
  }, { devs: RT });
  // how long a translation lives without traffic
  for (const [w, k] of NAT_TIMERS) {
    cmd('config', `ip nat translation ${w} <num:n:0-2147483647>`, (c, a) => void ((ios(c).natTimeout = ios(c).natTimeout ?? {})[k] = Number(a.n)), { devs: RT });
    if (k !== 'max') cmd('config', `ip nat translation ${w} never`, (c) => void ((ios(c).natTimeout = ios(c).natTimeout ?? {})[k] = -1), { devs: RT });
    cmd('config', `no ip nat translation ${w} [<num:n:0-2147483647>]`, (c) => {
      const t = ios(c).natTimeout;
      if (t) delete t[k];
      if (t && !Object.keys(t).length) delete ios(c).natTimeout;
    }, { devs: RT });
  }
  cmd('priv', 'clear ip nat statistics', (c) => void delete c.d.runtime.natStat, { devs: RT });
  cmd('priv', 'clear ip dhcp binding {*}', (c) => void (c.d.runtime.leases = []));
  cmd('priv', 'clear ip dhcp binding <ip:ip>', (c, a) => void (c.d.runtime.leases = c.d.runtime.leases.filter((l) => l.ip !== str(a, 'ip'))));
  cmd('priv', 'clear ip dhcp conflict {*}', (c) => void delete c.d.runtime.conflicts);
  cmd('priv', 'clear ip dhcp conflict <ip:ip>', (c, a) => void (c.d.runtime.conflicts = (c.d.runtime.conflicts ?? []).filter((x) => x.ip !== str(a, 'ip'))));
  cmd('priv', 'clear ip dhcp server statistics', (c) => void delete c.d.runtime.dhcpStat);
  const hits = (c: CliCtx, only?: string) => {
    for (const acl of Object.values(ios(c).acls)) if (!only || acl.name === only) for (const e of acl.entries) e.hits = 0;
  };
  cmd('priv', 'clear access-list counters [<word:n>]', (c, a) => hits(c, a.n as string | undefined));
  cmd('priv', 'clear ip access-list counters [<word:n>]', (c, a) => hits(c, a.n as string | undefined));
  cmd('priv', 'clear ipv6 neighbors', (c) => void (c.d.runtime.nd = []));
  cmd('priv', 'clear ipv6 route {*}', (c) => bump(c), { devs: RT });
  cmd('priv', 'clear crypto isakmp [<num:n:1-65535>]', (c) => void (c.d.runtime.sa = []), { devs: L3 });
}

/** "ip nat translation ...": the words and the fields of the configuration */
export const NAT_TIMERS = [['timeout', 'all'], ['tcp-timeout', 'tcp'], ['udp-timeout', 'udp'], ['icmp-timeout', 'icmp'], ['dns-timeout', 'dns'], ['finrst-timeout', 'fin'], ['syn-timeout', 'syn'], ['max-entries', 'max']] as const;

// ---------------------------------------------------------------------------
// CDP and LLDP
// ---------------------------------------------------------------------------
/** seconds until an entry would be forgotten: it falls until the next announcement */
export const holdLeft = (topo: Topology, d: Device, k: number, timer: number, hold: number) => hold - ((Math.floor((netTime(topo) - (d.runtime.boot ?? 0)) / 1000) + 11 + k * 7) % timer);

/** what CDP says about the hardware: "C2900", "2960", "ISR4300" */
export function cdpPlatform(x: Device): string {
  const m = hwModel(hwOf(x)?.model ?? '')?.id ?? '';
  if (x.type === 'router') return /^43/.test(m) ? 'ISR4300' : m === '2621XM' ? 'C2600' : m === '1841' ? 'C1841' : /^\d/.test(m) ? `C${m.slice(0, 2)}00` : m.split('-')[0] || 'C2900';
  if (x.type === 'ap') return m || 'AIR-AP';
  if (x.type === 'ipphone') return 'IP Phone';
  if (x.type === 'firewall') return m || 'ASA';
  return m.replace(/^(\d{4}|C\d{4}).*$/, '$1') || (x.type === 'l3switch' ? '3650' : '2960');
}
const capWords = (x: Device) => (x.type === 'router' || x.type === 'firewall' ? 'Router' : x.type === 'l3switch' ? 'Router Switch IGMP' : x.type === 'ap' ? 'Trans-Bridge' : x.type === 'ipphone' ? 'Host Phone' : 'Switch');

function registerCdp(cmd: Reg) {
  const timer = (c: CliCtx) => ios(c).cdpTimer ?? 60;
  const hold = (c: CliCtx) => ios(c).cdpHold ?? 180;
  const nbrs = (c: CliCtx, f: (n: S.CdpNbr) => boolean = () => true) => {
    const l = S.cdpNeighbors(c.topo, c.d);
    if (!l) c.out.push('% CDP is not enabled');
    return (l ?? []).map((n, k) => ({ ...n, left: holdLeft(c.topo, c.d, k, timer(c), hold(c)) })).filter(f);
  };
  cmd(EXEC, 'show cdp', (c) => c.out.push(ios(c).cdpRun ? `Global CDP information:\n    Sending CDP packets every ${timer(c)} seconds\n    Sending a holdtime value of ${hold(c)} seconds\n    Sending CDPv2 advertisements is ${ios(c).extraLines.includes('no cdp advertise-v2') ? ' not' : ''} enabled` : '% CDP is not enabled'));
  const face = (c: CliCtx, only?: string) => {
    if (!ios(c).cdpRun) return void c.out.push('% CDP is not enabled');
    for (const i of c.d.interfaces) {
      if (!['eth', 'serial'].includes(i.kind) || i.cdp === false || (only && i.name !== only)) continue;
      const s = S.ifStatusText(getState(c.topo), c.d, i);
      c.out.push(`${i.name} is ${s.status}, line protocol is ${s.proto}`, `  Encapsulation ${i.kind === 'serial' ? (i.encap ?? 'hdlc').toUpperCase() : 'ARPA'}`, `  Sending CDP packets every ${timer(c)} seconds`, `  Holdtime is ${hold(c)} seconds`);
    }
  };
  cmd(EXEC, 'show cdp interface', (c) => face(c));
  cmd(EXEC, 'show cdp interface <if:if>', (c, a) => face(c, findIface(c.d, str(a, 'if'))?.name ?? '-'));
  const ips = (x: S.CdpNbr) => [...new Set([x.remoteIf.ip, ...x.dev.interfaces.map((i) => i.ip)].filter(Boolean))].slice(0, 1) as string[];
  const version = (x: Device) => (x.ios ? `PacketShala IOS-style Software, Version ${runningImage(x).image} (logical simulation)` : 'PacketShala simulated device');
  const detail = (c: CliCtx, x: S.CdpNbr & { left: number }, what?: 'protocol' | 'version') => {
    const name = S.cdpName(x.dev);
    if (what === 'protocol') return [`Protocol information for ${name} :`, ...ips(x).map((i) => `  IP address: ${i}`)].join('\n');
    if (what === 'version') return [`Version information for ${name} :`, `  ${version(x.dev)}`].join('\n');
    const st = getState(c.topo);
    const o = st.oper.get(key(x.dev.id, x.remoteIf.name));
    const p = st.phy.get(key(x.dev.id, x.remoteIf.name));
    return [
      '-------------------------',
      `Device ID: ${name}`,
      'Entry address(es):',
      ...ips(x).map((i) => `  IP address: ${i}`),
      `Platform: ${x.dev.type === 'ipphone' || x.dev.type === 'ap' ? 'Cisco ' + x.dev.model.replace(/^Cisco /, '') : 'cisco ' + (x.dev.ios ? platformId(x.dev) : cdpPlatform(x.dev))},  Capabilities: ${capWords(x.dev)}`,
      `Interface: ${x.local},  Port ID (outgoing port): ${S.cdpPort(x.dev, x.remote)}`,
      `Holdtime : ${x.left} sec`,
      '',
      'Version :',
      version(x.dev),
      '',
      'advertisement version: 2',
      ...(o ? [`VTP Management Domain: '${x.dev.ios?.vtpDomain ?? ''}'`, `Native VLAN: ${o.mode === 'access' ? o.access : o.native}`] : []),
      ...(x.dev.type === 'ipphone' && st.voice.has(x.dev.id) ? [`Voice VLAN: ${st.voice.get(x.dev.id)}`] : []),
      ...(x.remoteIf.kind === 'eth' ? [`Duplex: ${p?.duplex ?? 'full'}`] : []),
      ...(ips(x).length ? ['Management address(es):', ...ips(x).map((i) => `  IP address: ${i}`)] : []),
    ].join('\n');
  };
  const entry = (c: CliCtx, name: string | undefined, what?: 'protocol' | 'version') => {
    const l = nbrs(c, (x) => !name || S.cdpName(x.dev).toLowerCase() === name.toLowerCase());
    if (!l.length && ios(c).cdpRun) return void c.out.push(name ? `% CDP: no neighbor with the name ${name}` : '');
    c.out.push(l.map((x) => detail(c, x as S.CdpNbr & { left: number }, what)).join('\n\n'));
  };
  for (const w of ['', '{protocol|version}:w']) {
    cmd(EXEC, `show cdp entry {*} ${w}`.trim(), (c, a) => entry(c, undefined, a.w as 'version' | undefined));
    cmd(EXEC, `show cdp entry <word:n> ${w}`.trim(), (c, a) => entry(c, str(a, 'n'), a.w as 'version' | undefined));
  }
  const table = (c: CliCtx, l: (S.CdpNbr & { left: number })[]) => {
    if (!ios(c).cdpRun) return;
    c.out.push('Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge', '                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone', `${pad('Device ID', 13)}${pad('Local Intrfce', 17)}${pad('Holdtme', 12)}${pad('Capability', 12)}${pad('Platform', 12)}Port ID`);
    for (const x of l) {
      const n = S.cdpName(x.dev);
      const cap = x.dev.type === 'router' || x.dev.type === 'firewall' ? 'R' : x.dev.type === 'l3switch' ? 'R S I' : x.dev.type === 'ap' ? 'T' : x.dev.type === 'ipphone' ? 'H P' : 'S';
      c.out.push(`${n.length > 12 ? `${n}\n${' '.repeat(13)}` : pad(n, 13)}${pad(S.cdpIf(x.local), 17)}${pad(x.left, 12)}${pad(cap, 12)}${pad(cdpPlatform(x.dev), 12)}${S.cdpIf(S.cdpPort(x.dev, x.remote))}`);
    }
  };
  type N = S.CdpNbr & { left: number };
  cmd(EXEC, 'show cdp neighbors', (c) => table(c, nbrs(c) as N[]));
  cmd(EXEC, 'show cdp neighbors detail', (c) => entry(c, undefined));
  cmd(EXEC, 'show cdp neighbors <if:if>', (c, a) => table(c, nbrs(c, (x) => x.local === findIface(c.d, str(a, 'if'))?.name) as N[]));
  cmd(EXEC, 'show cdp neighbors <if:if> detail', (c, a) => c.out.push((nbrs(c, (x) => x.local === findIface(c.d, str(a, 'if'))?.name) as N[]).map((x) => detail(c, x)).join('\n\n')));
  cmd(EXEC, 'show cdp traffic', (c) => {
    const n = Math.floor((netTime(c.topo) - (c.d.runtime.boot ?? 0)) / 1000 / timer(c)) + 1;
    const l = S.cdpNeighbors(c.topo, c.d) ?? [];
    c.out.push('CDP counters :', `        Total packets output: ${n * l.length}, Input: ${n * l.length}`, '        Hdr syntax: 0, Chksum error: 0, Encaps failed: 0', '        No memory: 0, Invalid packet: 0,', `        CDP version 1 advertisements output: 0, Input: 0`, `        CDP version 2 advertisements output: ${n * l.length}, Input: ${n * l.length}`);
  });
  cmd('priv', 'clear cdp {table|counters}', () => {}); // the next announcements fill the table again

  // ---- LLDP
  const lt = (c: CliCtx) => ios(c).lldpTimer ?? 30;
  const lh = (c: CliCtx) => ios(c).lldpHold ?? 120;
  const off = (c: CliCtx) => !ios(c).lldpRun && !!c.out.push('% LLDP is not enabled');
  const ln = (c: CliCtx, f: (n: S.CdpNbr) => boolean = () => true) => (S.cdpNeighbors(c.topo, c.d, true) ?? []).map((n, k) => ({ ...n, left: holdLeft(c.topo, c.d, k, lt(c), lh(c)) })).filter(f);
  cmd(EXEC, 'show lldp', (c) => {
    if (!off(c)) c.out.push('Global LLDP Information:', '    Status: ACTIVE', `    LLDP advertisements are sent every ${lt(c)} seconds`, `    LLDP hold time advertised is ${lh(c)} seconds`, '    LLDP interface reinitialisation delay is 2 seconds');
  });
  const lTable = (c: CliCtx, l: N[]) => {
    c.out.push('Capability codes:', '    (R) Router, (B) Bridge, (T) Telephone, (C) DOCSIS Cable Device', '    (W) WLAN Access Point, (P) Repeater, (S) Station, (O) Other', '', `${pad('Device ID', 20)}${pad('Local Intf', 15)}${pad('Hold-time', 11)}${pad('Capability', 16)}Port ID`);
    for (const x of l) c.out.push(`${pad(S.cdpName(x.dev), 20)}${pad(shortIfName(x.local), 15)}${pad(x.left, 11)}${pad(lCap(x.dev), 16)}${shortIfName(S.cdpPort(x.dev, x.remote))}`);
    c.out.push('', `Total entries displayed: ${l.length}`);
  };
  const lCap = (x: Device) => (x.type === 'router' || x.type === 'firewall' ? 'R' : x.type === 'ipphone' ? 'B,T' : x.type === 'l3switch' ? 'B,R' : x.type === 'ap' ? 'W' : 'B');
  const lDetail = (c: CliCtx, x: N) => {
    const st = getState(c.topo);
    const o = st.oper.get(key(x.dev.id, x.remoteIf.name));
    const p = st.phy.get(key(x.dev.id, x.remoteIf.name));
    return [
      '------------------------------------------------',
      `Local Intf: ${shortIfName(x.local)}`,
      `Chassis id: ${x.dev.interfaces[0].mac}`,
      `Port id: ${shortIfName(S.cdpPort(x.dev, x.remote))}`,
      `Port Description: ${x.remoteIf.description ?? x.remote}`,
      `System Name: ${S.cdpName(x.dev)}${x.dev.ios?.domainName ? '.' + x.dev.ios.domainName : ''}`,
      '',
      'System Description:',
      version(x.dev),
      '',
      `Time remaining: ${x.left} seconds`,
      `System Capabilities: ${x.dev.type === 'router' ? 'B,R' : lCap(x.dev)}`,
      `Enabled Capabilities: ${lCap(x.dev)}`,
      ...(ips(x).length ? ['Management Addresses:', ...ips(x).map((i) => `    IP: ${i}`)] : ['Management Addresses - not advertised']),
      'Auto Negotiation - supported, enabled',
      'Physical media capabilities:',
      ...(p && p.speed >= 1000 ? ['    1000baseT(FD)'] : []),
      '    100base-TX(FD)',
      '    100base-TX(HD)',
      '    10base-T(FD)',
      '    10base-T(HD)',
      'Media Attachment Unit type: ' + (p && p.speed >= 1000 ? 30 : 16),
      `Vlan ID: ${o ? (o.mode === 'access' ? o.access : o.native) : '- not advertised'}`,
    ].join('\n');
  };
  const details = (c: CliCtx, l: N[]) => c.out.push(l.map((x) => lDetail(c, x)).join('\n\n'), '', `Total entries displayed: ${l.length}`);
  cmd(EXEC, 'show lldp neighbors', (c) => void (off(c) || lTable(c, ln(c) as N[])));
  cmd(EXEC, 'show lldp neighbors detail', (c) => void (off(c) || details(c, ln(c) as N[])));
  cmd(EXEC, 'show lldp neighbors <if:if>', (c, a) => void (off(c) || lTable(c, ln(c, (x) => x.local === findIface(c.d, str(a, 'if'))?.name) as N[])));
  cmd(EXEC, 'show lldp neighbors <if:if> detail', (c, a) => void (off(c) || details(c, ln(c, (x) => x.local === findIface(c.d, str(a, 'if'))?.name) as N[])));
  cmd(EXEC, 'show lldp entry {*}', (c) => void (off(c) || details(c, ln(c) as N[])));
  cmd(EXEC, 'show lldp entry <word:n>', (c, a) => void (off(c) || details(c, ln(c, (x) => S.cdpName(x.dev).toLowerCase() === str(a, 'n').toLowerCase()) as N[])));
  const lFace = (c: CliCtx, only?: string) => {
    if (off(c)) return;
    const st = getState(c.topo);
    for (const i of c.d.interfaces) {
      if (i.kind !== 'eth' || (only && i.name !== only)) continue;
      const up = st.up.get(key(c.d.id, i.name))?.line;
      c.out.push(`${i.name}:`, `    Tx: ${i.noLldpTx ? 'disabled' : 'enabled'}`, `    Rx: ${i.noLldpRx ? 'disabled' : 'enabled'}`, `    Tx state: ${up && !i.noLldpTx ? 'IDLE' : 'INIT'}`, `    Rx state: ${up && !i.noLldpRx ? 'WAIT FOR FRAME' : 'WAIT PORT OPER'}`, '');
    }
  };
  cmd(EXEC, 'show lldp interface', (c) => lFace(c));
  cmd(EXEC, 'show lldp interface <if:if>', (c, a) => lFace(c, findIface(c.d, str(a, 'if'))?.name ?? '-'));
  cmd(EXEC, 'show lldp traffic', (c) => {
    if (off(c)) return;
    const n = (Math.floor((netTime(c.topo) - (c.d.runtime.boot ?? 0)) / 1000 / lt(c)) + 1) * ln(c).length;
    c.out.push('LLDP traffic statistics:', `    Total frames out: ${n}`, '    Total entries aged: 0', `    Total frames in: ${n}`, '    Total frames received in error: 0', '    Total frames discarded: 0', '    Total TLVs discarded: 0', '    Total TLVs unrecognized: 0');
  });
  cmd('priv', 'clear lldp {table|counters}', () => {});
}
