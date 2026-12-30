// The running time of a network. tick() is called once a second by the app, and by
// "Fast forward". It moves the clock and does everything that happens by itself after some
// time: spanning tree goes on, tables age, leases are renewed, err-disabled ports come back,
// a planned restart starts, routing protocols repeat their messages (seen with "debug").
// Nothing here runs in a check of a lab or in a test, unless the test calls tick().
import type { Device, NatEntry, Topology } from './types';
import { getState, type DerivedState } from './compute';
import { getState6 } from './compute6';
import { findIface, isIosDevice, isSwitchType, shortIfName } from './devices';
import { key } from './l2';
import { netTime } from './time';
import { announce, duplexWarning, mismatchText } from './events';
import { feedCount, debugging, debugLine, logMessage } from './console';
import { stpTick } from './stptime';
import { beats } from './ages';
import { aclLogTick } from './dbg';
import { dhcpTick } from './dhcp';
import { ntpSync } from './services';
import { slaTick } from './ipsla';
import { wifiLogin } from './wifi';
import { dot1xTick } from './security';
import { vpnTick } from './vpnclient';
import { iotTick } from './things';
import { boardTick } from './board';
import { wlcTick } from './wlc';
import { trafficTick } from './load';
import { nextMoment, stepsOf } from './background';
import { sniff, sniffers } from './sniff';
import { flowTick } from './netflow';
import { syncTimeRanges } from './timerange';
import { fmt6 } from './ip6';
import { maskToPrefix } from './ip';
import { idleSessions, runJobs, startAgain, vtyList } from './cli/session';
import { eigrpHello } from './eigrp';

/** let the time run on by so many milliseconds; true = something can be seen (states, tables, messages) */
export function tick(topo: Topology, ms: number): boolean {
  // one second at a time; a long jump in 600 steps
  const size = Math.max(1000, Math.ceil(ms / 600000) * 1000);
  let seen = announce(topo); // what has changed until now belongs to the time before
  for (let left = ms; left > 0; left -= size) if (second(topo, Math.min(size, left))) seen = true;
  return seen;
}

function second(topo: Topology, dt: number): boolean {
  const from = netTime(topo);
  const to = (topo.time = from + dt);
  const rev = topo.rev;
  const lines = feedCount();
  let st = getState(topo);
  stpTick(topo, st);
  if (waited(topo, to)) topo.rev++;
  if (restarts(topo, from, to)) topo.rev++;
  if (recover(topo, to)) topo.rev++;
  if (slaTick(topo, st)) topo.rev++;
  wlcTick(topo);
  wifiLogin(topo);
  dot1xTick(topo, getState(topo));
  vpnTick(topo);
  const lives = iotTick(topo, dt);
  boardTick(topo);
  trafficTick(topo, dt);
  sniffTick(topo, from, to);
  flowTick(topo);
  if (syncTimeRanges(topo)) topo.rev++;
  let seen = age(topo, st, to);
  if (topo.rev !== rev) announce(topo);
  if (dhcpTick(topo)) announce(topo);
  st = getState(topo);
  for (const d of Object.values(topo.devices)) {
    if (!d.ios || st.off.has(d.id)) continue;
    aclLogTick(topo, d);
    if (d.ios.ntpServers.length && beats(topo, d, 64, 'ntp', from)) ntpSync(topo, d);
    if (isSwitchType(d.type) && beats(topo, d, 60, 'cdp', from)) everyMinute(topo, st, d);
    if (d.runtime.dbg) hellos(topo, st, d, from);
  }
  if (idleSessions(topo)) seen = true;
  runJobs(topo); // the terminal looks for this text by itself
  return seen || lives || topo.rev !== rev || feedCount() !== lines;
}

/** a sniffer also sees what the devices send by themselves: BPDUs, hellos, updates */
function sniffTick(topo: Topology, from: number, to: number) {
  if (!sniffers(topo).size) return;
  const st = getState(topo);
  for (let m = nextMoment(topo, from); m && m.t <= to; m = nextMoment(topo, m.t)) for (const s of stepsOf(topo, m)) if (s.linkId) sniff(topo, st, s, s.t);
}

/** the wait timer of OSPF, the hold time of HSRP or the start of a device is over: calculate again */
function waited(topo: Topology, now: number): boolean {
  let hit = false;
  for (const d of Object.values(topo.devices)) {
    const rt = d.runtime;
    for (const box of [rt.dr, rt.dr6]) for (const m of Object.values(box ?? {})) if (m.wait !== undefined && m.wait <= now) hit = true;
    for (const m of Object.values(rt.fhrp ?? {})) if (m.until !== undefined && m.until <= now) hit = true;
    if (rt.startsAt !== undefined && rt.startsAt <= now) {
      delete rt.startsAt;
      hit = true;
    }
  }
  return hit;
}

const NOTICE = [3600, 1800, 300, 60]; // seconds before a planned restart
/** "reload in 10" */
function restarts(topo: Topology, from: number, now: number): boolean {
  let hit = false;
  for (const d of Object.values(topo.devices)) {
    const at = d.runtime.reloadAt;
    if (at === undefined) continue;
    if (at <= now) {
      delete d.runtime.reloadAt;
      logMessage(topo, d, '%SYS-5-RELOAD: Reload requested by console. Reload Reason: Reload Command.');
      startAgain(topo, d);
      hit = true;
      continue;
    }
    const s = NOTICE.find((n) => at - from > n * 1000 && at - now <= n * 1000);
    if (s) logMessage(topo, d, `%SYS-5-SCHEDULED_RELOAD: Reload scheduled in ${s >= 3600 ? '1 hour' : `${s / 60} minute${s === 60 ? '' : 's'}`}. Reload Reason: Reload Command.`, 0);
  }
  return hit;
}

/** "errdisable recovery cause ...": the port tries again after the interval */
function recover(topo: Topology, now: number): boolean {
  let hit = false;
  for (const d of Object.values(topo.devices)) {
    if (!d.ios || !isSwitchType(d.type)) continue;
    const l = d.ios.extraLines.filter((x) => x.startsWith('errdisable recovery '));
    if (!l.length) continue;
    const wait = Number(l.find((x) => x.includes(' interval '))?.split(' ').pop() ?? 300) * 1000;
    for (const i of d.interfaces) {
      if (!i.errDisabled || i.shutdown) continue;
      const why = i.errWhy ?? 'psecure-violation';
      if (!l.some((x) => x.endsWith(` cause ${why}`) || x.endsWith(' cause all')) || now - (i.errAt ?? now) < wait) continue;
      logMessage(topo, d, `%PM-4-ERR_RECOVER: Attempting to recover from ${why} err-disable state on ${shortIfName(i.name)}`);
      i.errDisabled = false;
      delete i.errWhy;
      delete i.errAt;
      if (i.portSecurity) i.portSecurity.learned = [];
      hit = true;
    }
  }
  return hit;
}

// ---------------------------------------------------------------------------
// tables
// ---------------------------------------------------------------------------
/** seconds a translation lives without traffic ("ip nat translation ... timeout") */
function natLife(topo: Topology, d: Device, e: NatEntry): number {
  const t = Object.fromEntries(Object.entries(d.ios!.natTimeout ?? {}).map(([k, v]) => [k, v < 0 ? Infinity : v])) as NonNullable<NonNullable<Device['ios']>['natTimeout']>;
  if (e.proto === 'icmp') return t.icmp ?? 60;
  if (e.proto === 'udp') return /:53$/.test(e.outsideGlobal) ? (t.dns ?? 60) : (t.udp ?? 300);
  if (e.proto !== 'tcp') return t.all ?? 86400;
  // a web page, a file or a mail is finished at once; a Telnet or SSH session can stay open
  const open = /:(22|23)$/.test(e.outsideGlobal) && vtyList(topo).some((s) => e.outsideGlobal.startsWith(`${s.target}:`));
  return open ? (t.tcp ?? 86400) : (t.fin ?? 60);
}

function age(topo: Topology, st: DerivedState, now: number): boolean {
  let hit = false;
  /** keep what is still fresh; an entry of an old project without a time starts now */
  const fresh = <T extends { t?: number }>(l: T[], ok: (x: T, age: number) => boolean): T[] => {
    if (!l.length) return l;
    const r = l.filter((x) => ok(x, now - (x.t ??= now)));
    if (r.length === l.length) return l;
    hit = true;
    return r;
  };
  const up = (d: Device, i: string) => !!st.up.get(key(d.id, i))?.proto;
  let macs: Map<string, string> | undefined; // address -> MAC address, only when a router has to ask again
  for (const d of Object.values(topo.devices)) {
    const rt = d.runtime;
    if (rt.mac.length) {
      const max = (d.ios?.macAging ?? 300) * 1000;
      rt.mac = fresh(rt.mac, (m, a) => (!max || a < max) && !!st.up.get(key(d.id, m.port))?.line);
    }
    if (rt.arp.length) {
      rt.arp = fresh(rt.arp, (e, a) => {
        const i = findIface(d, e.iface);
        if (!i || !up(d, e.iface)) return false;
        const max = d.ios ? (i.arpTimeout ?? 14400) : 600; // a PC forgets faster than a router
        if (!max || a < max * 1000) return true;
        if (!d.ios) return false;
        // IOS asks again before it deletes the entry
        if (!macs) {
          macs = new Map();
          for (const x of Object.values(topo.devices)) for (const y of x.interfaces) if (y.ip && up(x, y.name)) macs.set(y.ip, y.mac);
        }
        if (macs.get(e.ip) !== e.mac) return false;
        e.t = now;
        return true;
      });
    }
    if (rt.nd?.length) rt.nd = fresh(rt.nd, (e, a) => up(d, e.iface) && a < (d.ios ? 14400 : 600) * 1000);
    if (rt.nat.length && d.ios) {
      const n = rt.nat.length;
      rt.nat = fresh(rt.nat, (e, a) => {
        if (e.static || a < natLife(topo, d, e) * 1000) return true;
        if (debugging(d, 'ip nat')) debugLine(topo, d, `NAT: expiring ${e.insideGlobal.split(':')[0]} (${e.insideLocal.split(':')[0]}) ${e.proto} ${e.insideGlobal.split(':')[1]} (${e.insideLocal.split(':')[1]})`);
        return false;
      });
      if (rt.nat.length < n) (rt.natStat = rt.natStat ?? { hits: 0, miss: 0, expired: 0 }).expired += n - rt.nat.length;
    }
    if (rt.natpt?.length) {
      const n = rt.natpt.length;
      rt.natpt = fresh(rt.natpt, (e, a) => a < (e.proto === 'icmp' ? 60 : e.proto === 'udp' ? 300 : 86400) * 1000);
      if (rt.natpt.length < n) (rt.natptStat = rt.natptStat ?? { hits: 0, miss: 0, expired: 0 }).expired += n - rt.natpt.length;
    }
    const alive = (x: { end?: number }) => x.end === undefined || x.end > now;
    for (const box of ['leases', 'snoopBindings'] as const)
      if (rt[box].some((x) => !alive(x))) {
        (rt[box] as { end?: number }[]) = (rt[box] as { end?: number }[]).filter(alive);
        hit = true;
      }
    // port security: addresses with "aging time", and all learned ones when the port goes down
    for (const i of d.interfaces) {
      const p = i.portSecurity;
      if (!p?.enabled || !(p.learned.length || p.aging?.static)) continue;
      const n = p.learned.length + p.macs.length;
      if (!st.up.get(key(d.id, i.name))?.line) p.learned = [];
      const max = (p.aging?.time ?? 0) * 60000;
      if (max) {
        const young = (m: string) => now - ((p.at = p.at ?? {})[m] ??= now) < max;
        p.learned = p.learned.filter(young);
        if (p.aging?.static && !p.sticky) p.macs = p.macs.filter(young);
      }
      if (p.learned.length + p.macs.length !== n) hit = true;
    }
  }
  return hit;
}

// ---------------------------------------------------------------------------
// messages that come again and again
// ---------------------------------------------------------------------------
/** CDP finds the same mistake in every message of the neighbour */
function everyMinute(topo: Topology, st: DerivedState, d: Device) {
  for (const i of d.interfaces) {
    if (i.kind !== 'eth' || !st.up.get(key(d.id, i.name))?.line) continue;
    const m = st.bundle.has(key(d.id, i.name)) ? undefined : mismatchText(topo, st, d, i.name);
    if (m) logMessage(topo, d, m);
    const x = duplexWarning(topo, d, i);
    if (x) logMessage(topo, d, x);
  }
}

/** hellos and updates of the routing protocols, as "debug" shows them */
function hellos(topo: Topology, st: DerivedState, d: Device, from: number) {
  const say = (what: string, l: string[]) => debugging(d, what) && l.forEach((x) => debugLine(topo, d, x));
  const s = shortIfName;
  if (debugging(d, 'ip rip') || debugging(d, 'ip rip events')) {
    const r = st.rip?.get(d.id);
    const every = d.ios!.rip?.timers?.[0] ?? 30;
    for (const n of r?.sources ?? []) {
      if (!beats(topo, d, every, n.ip, from)) continue;
      const u = st.rip!.get(n.dev)?.updates?.().find((x) => x.to.includes(key(d.id, n.iface)));
      if (!u) continue;
      say('ip rip', [`RIP: received v${u.version} update from ${n.ip} on ${n.iface}`, ...u.list.map((x) => `     ${x.prefix}${u.version === 2 ? '/' + maskToPrefix(x.mask) : ''}${u.version === 2 ? ' via 0.0.0.0' : ''} in ${x.metric} hops`)]);
      say('ip rip events', [`RIP: Update contains ${u.list.length} routes`]);
    }
    if (beats(topo, d, every, 'rip', from))
      for (const u of r?.updates?.() ?? []) {
        const i = findIface(d, u.iface)!;
        if (!u.list.length) {
          say('ip rip', [`RIP: sending v${u.version} update to ${u.version === 2 ? '224.0.0.9' : '255.255.255.255'} via ${u.iface} (${i.ip})`, 'RIP: build update entries - suppressing null update']);
          continue;
        }
        say('ip rip', [`RIP: sending v${u.version} update to ${u.version === 2 ? '224.0.0.9' : '255.255.255.255'} via ${u.iface} (${i.ip})`, 'RIP: build update entries', ...u.list.map((x) => (u.version === 2 ? `\t${x.prefix}/${maskToPrefix(x.mask)} via 0.0.0.0, metric ${x.metric}, tag ${x.tag ?? 0}` : `\tnetwork ${x.prefix} metric ${x.metric}`))]);
        say('ip rip events', [`RIP: Update contains ${u.list.length} routes`, 'RIP: Update queued', `RIP: Update sent via ${u.iface}`]);
      }
  }
  if (debugging(d, 'ip ospf hello')) {
    const o = st.ospf.get(d.id);
    for (const i of o?.ifaces ?? []) {
      if (i.passive || i.loopback) continue;
      if (beats(topo, d, i.hello, i.iface, from)) say('ip ospf hello', [`OSPF-${o!.pid} HELLO ${s(i.iface)}: Send hello to 224.0.0.5 area ${i.area} from ${i.ip}`]);
      for (const n of o!.nbrs) if (n.iface === i.iface && beats(topo, d, i.hello, n.ip, from)) say('ip ospf hello', [`OSPF-${o!.pid} HELLO ${s(i.iface)}: Rcv hello from ${n.rid} area ${i.area} ${n.ip}`]);
    }
  }
  if (debugging(d, 'eigrp packets')) {
    const e = st.eigrp?.get(d.id);
    for (const i of e?.ifaces ?? []) {
      if (i.passive) continue;
      const f = `  AS ${e!.asn}, Flags 0x0:(NULL), Seq 0/0 interfaceQ 0/0`;
      if (beats(topo, d, eigrpHello(d, e!.asn, i.iface), i.iface, from)) say('eigrp packets', [`EIGRP: Sending HELLO on ${s(i.iface)}`, `${f} iidbQ un/rely 0/0`]);
      for (const n of e!.nbrs) if (n.iface === i.iface && beats(topo, d, eigrpHello(topo.devices[n.dev], e!.asn, n.peerIface), n.ip, from)) say('eigrp packets', [`EIGRP: Received HELLO on ${s(i.iface)} nbr ${n.ip}`, `${f} iidbQ un/rely 0/0 peerQ un/rely 0/0`]);
    }
  }
  if (debugging(d, 'standby'))
    for (const i of d.interfaces)
      for (const h of st.hsrp.get(key(d.id, i.name)) ?? []) {
        if (h.proto !== 'hsrp') continue;
        const every = i.standby?.find((g) => g.group === h.group)?.timers?.[0] ?? 3;
        const line = (way: string, ip: string | undefined, state: string, pri: number | undefined) => `HSRP: ${s(i.name)} Grp ${h.group} Hello  ${way} ${ip} ${state} pri ${pri ?? '-'} vIP ${h.vip}`;
        if (h.state !== 'Listen' && beats(topo, d, every, `hsrp${h.group}`, from)) say('standby', [line('out', i.ip, h.state.padEnd(7), h.priority)]);
        if (h.state !== 'Active' && !h.silent && beats(topo, d, every, `a${h.activeIp}`, from)) say('standby', [line('in ', h.activeIp, 'Active ', h.activePrio)]);
        if (h.state === 'Active' && h.standbyIp && beats(topo, d, every, `s${h.standbyIp}`, from)) say('standby', [line('in ', h.standbyIp, 'Standby', h.standbyPrio)]);
      }
  if (debugging(d, 'ppp packet'))
    for (const i of d.interfaces) {
      if (i.kind !== 'serial' || i.encap !== 'ppp' || !st.up.get(key(d.id, i.name))?.proto || i.keepaliveSec === 0) continue;
      if (!beats(topo, d, i.keepaliveSec ?? 10, i.name, from)) continue;
      const id = Math.floor(netTime(topo) / 10000) % 256;
      say('ppp packet', [`${s(i.name)} LCP: O ECHOREQ [Open] id ${id} len 12`, `${s(i.name)} LCP: I ECHOREP [Open] id ${id} len 12`]);
    }
  if (debugging(d, 'ipv6 rip')) {
    const r = getState6(topo).rip.get(d.id);
    const list = (l: { k: string; metric: number }[]) => l.map((x) => `        tag=0, metric=${x.metric}, prefix=${x.k}`);
    if (beats(topo, d, 30, 'ripng', from))
      for (const i of r?.ifaces ?? []) {
        const u = r!.updates?.(i.iface) ?? [];
        say('ipv6 rip', [`RIPng: Sending multicast update on ${i.iface} for ${r!.name}`, `       src=${i.ll}`, `       dst=FF02::9 (${i.iface})`, `       sport=521, dport=521, length=${4 + u.length * 20}`, `       command=2, version=1, mbz=0, #rte=${u.length}`, ...list(u)]);
      }
    for (const n of r?.nbrs ?? []) {
      if (!beats(topo, d, 30, n.ip, from)) continue;
      const u = getState6(topo).rip.get(n.dev)?.updates?.(n.peerIface) ?? [];
      say('ipv6 rip', [`RIPng: response received from ${n.ip} on ${n.iface} for ${r!.name}`, `       src=${n.ip} (${n.iface})`, '       dst=FF02::9', `       sport=521, dport=521, length=${4 + u.length * 20}`, `       command=2, version=1, mbz=0, #rte=${u.length}`, ...list(u)]);
    }
  }
  if (debugging(d, 'ipv6 ospf hello')) {
    const o = getState6(topo).ospf.get(d.id);
    for (const i of o?.ifaces ?? []) {
      if (i.passive || i.loopback) continue;
      if (beats(topo, d, i.hello, `ospf6${i.iface}`, from)) say('ipv6 ospf hello', [`OSPFv3-${o!.pid}-IPv6 HELLO ${s(i.iface)}: Send hello to FF02::5 area ${i.area} from ${fmt6(i.ll)}`]);
      for (const n of o!.nbrs) if (n.iface === i.iface && beats(topo, d, i.hello, n.ip, from)) say('ipv6 ospf hello', [`OSPFv3-${o!.pid}-IPv6 HELLO ${s(i.iface)}: Rcv hello from ${n.rid} area ${i.area} from ${n.ip}`]);
    }
  }
  if (debugging(d, 'ipv6 nd') && d.ios!.ipv6Routing) {
    const s6 = getState6(topo);
    for (const i of d.interfaces) {
      const ll = s6.addrs.get(key(d.id, i.name))?.find((a) => a.type === 'link-local');
      if (!ll || i.kind === 'loopback' || i.kind === 'serial' || !beats(topo, d, 200, `ra${i.name}`, from)) continue;
      const pre = s6.addrs.get(key(d.id, i.name))!.filter((a) => a.type === 'global');
      say('ipv6 nd', [`ICMPv6-ND: Request to send RA for ${fmt6(ll.addr)}`, `ICMPv6-ND: Sending RA from ${fmt6(ll.addr)} to FF02::1 on ${i.name}`, '           MTU = 1500', ...pre.map((a) => `           prefix = ${fmt6(a.addr >> BigInt(128 - a.len) << BigInt(128 - a.len))}/${a.len} onlink autoconfig\n             2592000/604800 (valid/preferred)`)]);
    }
  }
}

/** every device loses its power and starts again (what was not saved is lost) */
export function powerCycleAll(topo: Topology) {
  for (const d of Object.values(topo.devices)) {
    if (d.hw?.off) continue;
    if (d.ios && isIosDevice(d)) startAgain(topo, d, 'power-on');
    else {
      Object.assign(d.runtime, { arp: [], nd: [], mac: [], nat: [], leases: d.services ? [] : d.runtime.leases });
      if (!d.host?.dhcp) continue;
      for (const i of d.interfaces) i.ip = i.mask = undefined;
      d.host.gateway = d.host.dns = d.host.lease = undefined;
      d.host.apipa = false;
    }
  }
  topo.rev++;
}
