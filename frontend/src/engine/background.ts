// Packets that devices send by themselves, again and again: spanning tree, CDP, LLDP, DTP,
// VTP, LACP, PAgP, the hellos and updates of the routing protocols, HSRP, VRRP, router
// advertisements, keepalives of serial lines, NTP.
// Every sender has its own rhythm, the same one that "debug", dead timers and "show" use.
import { isMst } from './stp';
import type { Device, Iface, SimStep, SimWire, Topology } from './types';
import { getState, type DerivedState, type StpVlan } from './compute';
import { getState6 } from './compute6';
import { findIface, hostOf, isHostType, isIosDevice, isSwitchType, passes, shortIfName } from './devices';
import { ipToInt, maskToPrefix } from './ip';
import { fmt6 } from './ip6';
import { carry, farEnds, key, l2Flood, linksAt, otherEnd } from './l2';
import { newMsg, showFlood, step, type SimCtx } from './steps';
import { newCtx, sendPacket } from './sim';
import { ntpSteps } from './services';
import { name } from './talk';
import { eigrpHello } from './eigrp';
import { vtpMode } from './vtp';
import { hwModel, hwOf } from './hardware';
import { netTime } from './time';
import { nextBeat } from './ages';
import { senders6 } from './background6';

export interface Sender {
  proto: string;
  dev: string;
  every: number; // seconds
  who: string; // sets the moment inside the period, as in ages.ts
  steps: (ctx: SimCtx) => void;
}
type Body = [string, string | number][];

/** group addresses of the protocols */
export const GROUP_MAC = {
  stp: '0180.c200.0000',
  pvst: '0100.0ccc.cccd',
  cisco: '0100.0ccc.cccc',
  lacp: '0180.c200.0002',
  lldp: '0180.c200.000e',
  ospf: '0100.5e00.0005',
  rip: '0100.5e00.0009',
  eigrp: '0100.5e00.000a',
  hsrp: '0100.5e00.0002',
  hsrp2: '0100.5e00.0066',
  vrrp: '0100.5e00.0012',
};

const portNo = (d: Device, p: string) => (p.startsWith('Port-channel') ? 64 + Number(p.slice(12)) : d.interfaces.findIndex((i) => i.name === p) + 1);

/**
 * A frame that never goes further than the next device (BPDU, CDP, LLDP, DTP ...): one step
 * for all ports it leaves by. takes says what the device at the other end does with it.
 */
function toNext(ctx: SimCtx, d: Device, ports: { port: string; tag?: number }[], frame: Partial<SimStep> & { text: string }, takes: (x: Device, i: Iface) => string | undefined) {
  const { topo, st } = ctx;
  const wires: SimWire[] = [];
  const others: NonNullable<SimStep['others']> = [];
  for (const { port, tag } of ports) {
    if (!st.up.get(key(d.id, port))?.line) continue;
    for (const l of linksAt(st, d.id, port)) {
      const e = otherEnd(l, d.id, port);
      const x = topo.devices[e.device];
      const i = x && findIface(x, e.iface);
      if (!x || !i || st.off.has(x.id)) continue;
      wires.push({ linkId: l.id, from: d.id, to: x.id, ...(tag !== undefined ? { tag } : {}) });
      const why = takes(x, i);
      if (why) others.push({ device: x.id, why });
      if (l.cable === 'wireless') break;
    }
  }
  if (!wires.length) return;
  const one = wires.length === 1 ? wires[0] : undefined;
  step(ctx, d, {
    kind: 'l2',
    srcMac: d.interfaces.find((i) => i.name === ports[0].port)?.mac ?? d.interfaces[0].mac,
    linkId: wires[0].linkId,
    to: wires[0].to,
    tag: one?.tag,
    outIface: one ? ports.find((p) => linksAt(st, d.id, p.port).some((l) => l.id === one.linkId))?.port : undefined,
    wires: wires.length > 1 ? wires : undefined,
    others: others.length ? others : undefined,
    ...frame,
  });
}

/** an IP packet for a multicast group of one network (OSPF hello, RIP update, HSRP ...) */
export function toGroup(ctx: SimCtx, d: Device, i: Iface, m: { proto: string; title: string; body?: Body; to: string; note?: string }, pkt: Partial<SimStep> & { text: string }, takes: string[], ignore: string) {
  ctx.msg = newMsg({ proto: m.proto, title: m.title, from: d.name, to: m.to, note: m.note, body: m.body });
  if (i.kind === 'serial' || i.kind === 'tunnel') {
    // two ends only
    const l = i.kind === 'serial' ? linksAt(ctx.st, d.id, i.name)[0] : undefined;
    const peer = l ? ctx.topo.devices[otherEnd(l, d.id, i.name).device] : undefined;
    if (l && peer) step(ctx, d, { kind: 'info', linkId: l.id, to: peer.id, outIface: i.name, enc: i.encap ?? 'hdlc', ...pkt });
    return;
  }
  const fl = l2Flood(ctx.topo, ctx.st, d.id, i.name, { srcMac: pkt.srcMac ?? i.mac, kind: 'ospf' });
  if (!fl.sent.length) return;
  showFlood(ctx, d, fl, { kind: 'info', outIface: i.name, srcMac: i.mac, ...pkt }, { takes, word: 'multicast', ignore });
}

/** all senders of a network at this moment */
export function senders(topo: Topology, st: DerivedState = getState(topo)): Sender[] {
  const out: Sender[] = senders6(topo, st);
  const on = (d: Device) => !st.off.has(d.id);
  const lineUp = (d: Device, i: Iface) => !!st.up.get(key(d.id, i.name))?.line;

  // ---- spanning tree: the root starts, every switch passes its own BPDU on
  for (const [v, m] of st.stp) {
    const pvst = [...m.bridges.keys()].filter((id) => !isMst(topo.devices[id]));
    if (!pvst.length) continue;
    // an MST region sends a BPDU of every VLAN out of its border ports, so that PVST switches understand it
    const border = [...m.bridges.keys()].filter((id) => isMst(topo.devices[id]) && m.bridges.get(id)!.ports.some((p) => p.bound === 'PVST' && p.role === 'Desg' && !p.inconsistent));
    for (const root of [...pvst.filter((id) => m.bridges.get(id)!.rootDev === id && m.bridges.get(id)!.ports.length), ...border]) bpdus(v, m, root, border.length > 0);
  }
  const cist = st.mst.get(0);
  if (cist) {
    // every region starts with its regional root; one BPDU carries all instances
    for (const [id, b] of cist.bridges) if (b.region === id && b.ports.length) bpdus(0, cist, id, false, true);
  }
  function bpdus(v: number, m: StpVlan, first: string, mixed: boolean, mst = false) {
    const b0 = m.bridges.get(first)!;
    const rd = topo.devices[b0.rootDev];
    const rootBr = m.bridges.get(b0.rootDev) ?? st.stp.get(1)?.bridges.get(b0.rootDev) ?? b0;
    const t = isMst(rd) ? rd.ios?.mstTimers : rd.ios?.stpTimers?.[v || 1];
    out.push({
      proto: 'STP',
      dev: first,
      every: t?.hello ?? 2,
      who: mst ? 'mst' : `stp${v}`,
      steps: (ctx) => {
        const kind = (d: Device) => (mst ? 'MST' : d.ios?.stpMode === 'rapid-pvst' || isMst(d) ? 'RSTP' : 'STP');
        let wave = [first];
        const done = new Set(wave);
        for (let hop = 0; wave.length && hop < 20; hop++) {
          const next: string[] = [];
          for (const id of wave) {
            const b = m.bridges.get(id)!;
            const d = topo.devices[id];
            const ports = b.ports.filter((p) => p.role === 'Desg' && !p.inconsistent && !findIface(d, p.port)?.bpdufilter && (mst ? p.bound !== 'PVST' : !isMst(d) || p.bound === 'PVST'));
            if (!ports.length) continue;
            const phys = (p: string) => st.channels.get(key(id, p))?.bundled[0] ?? p;
            const isRoot = b.rootDev === id;
            const version = { MST: 'Multiple spanning tree, version 3', RSTP: 'Rapid spanning tree, version 2', STP: 'Spanning tree, version 0' }[kind(d)];
            const records = mst ? [...st.mst].filter(([n, x]) => n && x.bridges.has(id)).map(([n, x]) => [`MSTI ${n}`, `root ${x.bridges.get(x.bridges.get(id)!.rootDev)!.prio} / ${x.bridges.get(x.bridges.get(id)!.rootDev)!.mac}, cost ${x.bridges.get(id)!.rootCost}`] as [string, string]) : [];
            ctx.msg = newMsg({
              proto: 'STP',
              title: mst ? 'MST BPDU of all instances' : `${kind(d)} BPDU of VLAN ${v}`,
              from: d.name,
              to: 'the next switches',
              note: isRoot ? 'I am the root' : `root cost ${b.rootCost}`,
              body: [['Protocol', version], ['Type', kind(d) === 'STP' ? 'Configuration (0x00)' : 'Rapid/Multiple Spanning Tree (0x02)'], ['Root ID', `${rootBr.prio} / ${rootBr.mac}`], ['Root path cost', b.rootCost], ['Bridge ID', `${b.prio} / ${b.mac}`], ['Port ID', `${ports[0].prio}.${ports[0].num}`], ['Message age', hop], ['Max age', t?.age ?? 20], ['Hello time', t?.hello ?? 2], ['Forward delay', t?.fwd ?? 15], ...(mst ? ([['Region', `${d.ios?.mst?.name ?? '(no name)'}, revision ${d.ios?.mst?.rev ?? 0}`], ['Regional root', topo.devices[b.region!]?.name ?? '-'], ['Internal cost', b.inner ?? 0], ['Remaining hops', b.hops ?? 20], ...records] as [string, string | number][]) : ([['VLAN', v]] as [string, number][]))],
            });
            toNext(
              ctx,
              d,
              ports.map((p) => ({ port: phys(p.port), tag: mst ? undefined : (carry(st, id, p.port, v) ?? undefined) })),
              { text: `${d.name} sends its ${mst ? 'MST BPDU with all instances' : `BPDU of VLAN ${v}`} out of its designated ports: ${isRoot ? 'it is the root bridge' : `the root is ${rd.name}, cost ${b.rootCost}`}${mixed && isMst(d) ? ' (the MST region speaks PVST here)' : ''}`, srcMac: b.mac, dstMac: mst || v === 1 ? GROUP_MAC.stp : GROUP_MAC.pvst, l2proto: 'STP', vlan: mst ? undefined : v },
              (x, i) => {
                if (!isSwitchType(x.type)) return passes(x.type) ? undefined : 'it is no switch, so a BPDU means nothing to it';
                const xp = m.bridges.get(x.id)?.ports.find((p) => phys(p.port) === i.name || p.port === i.name);
                // MST: the BPDU stays in its region; the next region has its own regional root
                if (xp && !done.has(x.id) && (mst ? m.bridges.get(x.id)!.region === first : !isMst(x))) {
                  done.add(x.id);
                  next.push(x.id);
                }
                return xp?.state === 'BLK' ? 'this port stays blocked: another way to the root is better' : undefined;
              },
            );
          }
          wave = next;
        }
      },
    });
  }

  for (const d of Object.values(topo.devices)) {
    if (!on(d)) continue;
    const model = hwModel(hwOf(d)?.model ?? '')?.id ?? d.model;
    const phys = d.interfaces.filter((i) => (i.kind === 'eth' || i.kind === 'serial') && lineUp(d, i));
    // ---- CDP and LLDP: "this is me", to every neighbour
    if (d.ios && isIosDevice(d) && d.ios.cdpRun) {
      const ports = phys.filter((i) => i.cdp !== false);
      if (ports.length)
        out.push({
          proto: 'CDP',
          dev: d.id,
          every: d.ios.cdpTimer ?? 60,
          who: 'cdp',
          steps: (ctx) => {
            const i = ports[0];
            ctx.msg = newMsg({ proto: 'CDP', title: 'CDP announcement', from: d.name, to: 'its neighbours', body: [['Version', 2], ['Holdtime', `${d.ios!.cdpHold ?? 180} seconds`], ['Device ID', hostOf(d)], ['Address', ports.map((p) => p.ip).find(Boolean) ?? '-'], ['Port ID', ports.length > 1 ? `the port it leaves by, e.g. ${i.name}` : i.name], ['Capabilities', d.type === 'switch' ? 'Switch, IGMP' : d.type === 'l3switch' ? 'Router, Switch' : 'Router'], ['Platform', `cisco ${model}`], ['Native VLAN', i.switchport ? (i.nativeVlan ?? 1) : '-'], ['VTP domain', d.ios!.vtpDomain ?? '-'], ['Duplex', st.phy.get(key(d.id, i.name))?.duplex ?? 'full']] });
            toNext(ctx, d, ports.map((p) => ({ port: p.name })), { text: `${d.name} tells its neighbours who it is (name, port, model, address). A switch does not pass it on`, dstMac: GROUP_MAC.cisco, l2proto: 'CDP' }, (x, xi) => (x.ios && isIosDevice(x) ? (x.ios.cdpRun && xi.cdp !== false ? undefined : 'CDP is switched off there') : x.type === 'hub' || x.type === 'ipphone' ? undefined : 'it does not know CDP (a Cisco protocol)'));
          },
        });
    }
    if (d.ios && isIosDevice(d) && d.ios.lldpRun) {
      const ports = phys.filter((i) => i.kind === 'eth' && !i.noLldpTx);
      if (ports.length)
        out.push({
          proto: 'LLDP',
          dev: d.id,
          every: d.ios.lldpTimer ?? 30,
          who: 'lldp',
          steps: (ctx) => {
            ctx.msg = newMsg({ proto: 'LLDP', title: 'LLDP announcement', from: d.name, to: 'its neighbours', body: [['Chassis ID', d.interfaces[0].mac], ['Port ID', shortIfName(ports[0].name)], ['Time to live', `${d.ios!.lldpHold ?? 120} seconds`], ['System name', hostOf(d)], ['System description', `PacketShala IOS-style Software, ${model}`], ['Capabilities', isSwitchType(d.type) ? 'Bridge' : 'Router'], ['Management address', d.interfaces.find((i) => i.ip)?.ip ?? '-']] });
            toNext(ctx, d, ports.map((p) => ({ port: p.name })), { text: `${d.name} announces itself with LLDP, the standard (IEEE 802.1AB) that also other vendors use`, dstMac: GROUP_MAC.lldp, l2proto: 'LLDP' }, (x, xi) => (x.ios && isIosDevice(x) ? (x.ios.lldpRun && !xi.noLldpRx ? undefined : 'LLDP is switched off there') : x.type === 'hub' || x.type === 'ipphone' ? undefined : 'it does not use LLDP'));
          },
        });
    }
    // ---- switches: DTP, VTP, LACP, PAgP
    if (d.ios && isSwitchType(d.type)) {
      const dtp = phys.filter((i) => i.switchport && i.swMode !== 'access' && !i.nonegotiate);
      if (dtp.length)
        out.push({
          proto: 'DTP',
          dev: d.id,
          every: 30,
          who: 'dtp',
          steps: (ctx) => {
            const i = dtp[0];
            const o = st.oper.get(key(d.id, i.name));
            ctx.msg = newMsg({ proto: 'DTP', title: 'DTP: trunk or access?', from: d.name, to: 'the ports at the other end', body: [['Domain', d.ios!.vtpDomain ?? ''], ['Status', `${o?.mode ?? 'access'}, set to ${i.swMode ?? 'dynamic auto'}`], ['Type', i.swMode === 'trunk' ? '802.1Q' : 'negotiated, 802.1Q'], ['Neighbour ID', i.mac]] });
            toNext(ctx, d, dtp.map((p) => ({ port: p.name })), { text: `${d.name} says with DTP how its ports are set (${i.swMode ?? 'dynamic auto'}): both ends decide if the link becomes a trunk`, dstMac: GROUP_MAC.cisco, l2proto: 'DTP' }, (x, xi) => (isSwitchType(x.type) && xi.switchport ? (xi.nonegotiate || xi.swMode === 'access' ? 'its port does not negotiate' : undefined) : passes(x.type) ? undefined : 'it is no switch'));
          },
        });
      const trunks = phys.filter((i) => i.switchport && !(st.bundle.has(key(d.id, i.name)) && st.channels.get(key(d.id, st.bundle.get(key(d.id, i.name))!))?.bundled[0] !== i.name) && st.oper.get(key(d.id, i.name))?.mode === 'trunk');
      if (d.ios.vtpDomain && vtpMode(d) !== 'transparent' && vtpMode(d) !== 'off' && trunks.length)
        out.push({
          proto: 'VTP',
          dev: d.id,
          every: 300,
          who: 'vtp',
          steps: (ctx) => {
            ctx.msg = newMsg({ proto: 'VTP', title: 'VTP summary', from: d.name, to: 'all switches of the domain', note: `${d.ios!.vtpDomain}, revision ${d.ios!.vtpRev ?? 0}`, body: [['Version', 1], ['Code', 'Summary Advertisement (1)'], ['Management domain', d.ios!.vtpDomain!], ['Configuration revision', d.ios!.vtpRev ?? 0], ['Updater', d.interfaces.find((i) => i.kind === 'vlan' && i.ip)?.ip ?? '0.0.0.0'], ['VLANs', Object.keys(d.ios!.vlans).filter((x) => Number(x) < 1006).length]] });
            toNext(ctx, d, trunks.map((p) => ({ port: p.name })), { text: `${d.name} announces its VLAN list: domain ${d.ios!.vtpDomain}, revision ${d.ios!.vtpRev ?? 0}. A higher number wins`, dstMac: GROUP_MAC.cisco, l2proto: 'VTP' }, (x) => (isSwitchType(x.type) ? (x.ios?.vtpDomain === d.ios!.vtpDomain ? undefined : 'it belongs to another VTP domain') : 'it is no switch'));
          },
        });
    }
    if (d.ios)
      for (const [proto, modes, every] of [['LACP', ['active', 'passive'], 30], ['PAgP', ['desirable', 'auto'], 30]] as const) {
        const ports = phys.filter((i) => i.channelGroup && (modes as readonly string[]).includes(i.channelGroup.mode));
        // a passive or auto port speaks only when the other end speaks first
        const speaks = ports.filter((i) => ['active', 'desirable'].includes(i.channelGroup!.mode) || farEnds(topo, st, d.id, i.name).some((e) => ['active', 'desirable'].includes(e.iface.channelGroup?.mode ?? '')));
        if (!speaks.length) continue;
        out.push({
          proto,
          dev: d.id,
          every,
          who: proto,
          steps: (ctx) => {
            const i = speaks[0];
            const peer = farEnds(topo, st, d.id, i.name)[0];
            const on = st.bundle.has(key(d.id, i.name));
            ctx.msg = newMsg({ proto, title: `${proto}: bundle of links`, from: d.name, to: peer?.dev.name ?? 'the other end', note: `group ${i.channelGroup!.id}, ${i.channelGroup!.mode}`, body: proto === 'LACP' ? [['Actor system', `32768, ${d.interfaces[0].mac}`], ['Actor key', i.channelGroup!.id], ['Actor port', portNo(d, i.name)], ['Actor state', `${i.channelGroup!.mode === 'active' ? 'Active' : 'Passive'}, Aggregation${on ? ', Synchronization, Collecting, Distributing' : ''}`], ['Partner system', peer ? `32768, ${peer.dev.interfaces[0].mac}` : '0'], ['Partner key', peer?.iface.channelGroup?.id ?? 0]] : [['Device ID', d.interfaces[0].mac], ['Learn capability', 2], ['Port priority', 128], ['Group', i.channelGroup!.id], ['State', on ? 'consistent, bundled' : 'looking for a partner'], ['Partner', peer?.dev.interfaces[0].mac ?? '-']] });
            toNext(ctx, d, speaks.map((p) => ({ port: p.name })), { text: `${d.name} asks the other end with ${proto} to bundle the links (channel-group ${i.channelGroup!.id} mode ${i.channelGroup!.mode})`, dstMac: proto === 'LACP' ? GROUP_MAC.lacp : GROUP_MAC.cisco, l2proto: proto }, (x, xi) => (xi.channelGroup && (modes as readonly string[]).includes(xi.channelGroup.mode) ? undefined : `its port does not speak ${proto}`));
          },
        });
      }
    if (!d.ios) continue;
    // ---- OSPF
    const o = st.ospf.get(d.id);
    for (const oi of o?.ifaces ?? []) {
      if (oi.passive || oi.loopback || !o!.rid) continue;
      const i = findIface(d, oi.iface)!;
      const nb = o!.nbrs.filter((n) => n.iface === oi.iface);
      const hears = Object.values(topo.devices).filter((x) => st.ospf.get(x.id)?.ifaces.some((y) => !y.passive)).map((x) => x.id);
      out.push({
        proto: 'OSPF',
        dev: d.id,
        every: oi.hello,
        who: oi.iface,
        steps: (ctx) =>
          toGroup(
            ctx,
            d,
            i,
            { proto: 'OSPF', title: 'OSPF hello', to: 'the OSPF routers', note: `area ${oi.area}`, body: [['Version', 2], ['Type', 'Hello (1)'], ['Router ID', o!.rid!], ['Area ID', oi.area === 0 ? '0.0.0.0 (backbone)' : String(oi.area)], ['Authentication', ['none', 'plain text', 'MD5'][oi.auth ?? 0]], ['Network mask', oi.mask], ['Hello interval', oi.hello], ['Dead interval', oi.dead], ['Router priority', oi.prio], ['Designated router', oi.dr ?? '0.0.0.0'], ['Backup designated router', oi.bdr ?? '0.0.0.0'], ['Neighbours', nb.map((n) => n.rid).join(', ') || 'none yet']] },
            { text: `OSPF hello of ${d.name} (router ID ${o!.rid}, area ${oi.area}): ${nb.length ? `it sees ${nb.map((n) => n.rid).join(', ')}` : 'it sees nobody yet'}`, srcIp: oi.ip, dstIp: '224.0.0.5', dstMac: GROUP_MAC.ospf, l4: 'ospf', ttl: 1, proto: 'OSPF' },
            hears,
            'they do not run OSPF',
          ),
      });
    }
    // ---- EIGRP
    const e = st.eigrp?.get(d.id);
    for (const ei of e?.ifaces ?? []) {
      const i = findIface(d, ei.iface)!;
      if (ei.passive || i.kind === 'loopback') continue;
      const k = d.ios.eigrp?.find((x) => x.asn === e!.asn)?.weights ?? [1, 0, 1, 0, 0];
      out.push({
        proto: 'EIGRP',
        dev: d.id,
        every: eigrpHello(d, e!.asn, ei.iface),
        who: ei.iface,
        steps: (ctx) =>
          toGroup(
            ctx,
            d,
            i,
            { proto: 'EIGRP', title: 'EIGRP hello', to: 'the EIGRP routers', note: `AS ${e!.asn}`, body: [['Version', 2], ['Opcode', 'Hello (5)'], ['Autonomous system', e!.asn], ['K values', k.join(', ')], ['Hold time', i.eigrpHold?.[e!.asn] ?? 15]] },
            { text: `EIGRP hello of ${d.name}, AS ${e!.asn}: the AS number and the K values must be the same on both sides`, srcIp: ei.ip, dstIp: '224.0.0.10', dstMac: GROUP_MAC.eigrp, l4: 'eigrp', ttl: 2, proto: 'EIGRP' },
            Object.values(topo.devices).filter((x) => st.eigrp?.get(x.id)).map((x) => x.id),
            'they do not run EIGRP',
          ),
      });
    }
    // ---- RIP
    const r = st.rip?.get(d.id);
    if (r?.ifaces.some((x) => !x.passive))
      out.push({
        proto: 'RIP',
        dev: d.id,
        every: d.ios.rip?.timers?.[0] ?? 30,
        who: 'rip',
        steps: (ctx) => {
          for (const u of r.updates?.() ?? []) {
            const i = findIface(d, u.iface)!;
            toGroup(
              ctx,
              d,
              i,
              { proto: 'RIP', title: `RIPv${u.version} update`, to: 'the RIP routers', note: `${u.list.length} ${u.list.length === 1 ? 'route' : 'routes'}`, body: [['Command', 'Response (2)'], ['Version', u.version], ...u.list.slice(0, 25).map((x, n) => [`Route ${n + 1}`, `${x.prefix}${u.version === 2 ? '/' + maskToPrefix(x.mask) : ''}, metric ${x.metric}`] as [string, string])] },
              { text: u.list.length ? `${d.name} sends its RIP table: ${u.list.slice(0, 3).map((x) => x.prefix).join(', ')}${u.list.length > 3 ? ' ...' : ''}` : `${d.name} has nothing to announce here (split horizon)`, srcIp: i.ip, dstIp: u.version === 2 ? '224.0.0.9' : '255.255.255.255', dstMac: u.version === 2 ? GROUP_MAC.rip : 'ffff.ffff.ffff', l4: 'udp', app: 'RIP', sport: 520, dport: 520, ttl: 2, proto: 'RIP' },
              u.to.map((x) => x.split('|')[0]),
              'they do not run RIP',
            );
          }
        },
      });
    // ---- HSRP, VRRP
    for (const i of d.interfaces)
      for (const h of st.hsrp.get(key(d.id, i.name)) ?? []) {
        const v = h.proto === 'vrrp';
        if (h.v6 || h.proto === 'glbp') continue; // see background6.ts
        if (h.state === 'Listen' || h.state === 'Init' || (v && h.state !== 'Active')) continue;
        const g = (v ? i.vrrp : i.standby)?.find((x) => x.group === h.group);
        const v2 = !v && i.standbyVersion === 2;
        const hello = g?.timers?.[0] ?? (v ? 1 : 3);
        out.push({
          proto: v ? 'VRRP' : 'HSRP',
          dev: d.id,
          every: hello,
          who: `${h.proto}${h.group}`,
          steps: (ctx) =>
            toGroup(
              ctx,
              d,
              i,
              { proto: v ? 'VRRP' : 'HSRP', title: v ? 'VRRP advertisement' : 'HSRP hello', to: v ? 'the VRRP routers' : 'the HSRP routers', note: `group ${h.group}, ${v ? 'master' : h.state.toLowerCase()}`, body: [['Version', v ? 2 : v2 ? 2 : 1], [v ? 'Virtual router ID' : 'Group', h.group], ...(v ? [] : [['State', `${h.state} (${h.state === 'Active' ? 16 : 8})`] as [string, string]]), ['Priority', h.priority], ...(v ? [['Advertisement interval', hello] as [string, number]] : [['Hello time', hello] as [string, number], ['Hold time', g?.timers?.[1] ?? 10] as [string, number], ['Authentication', g?.auth ?? 'cisco'] as [string, string]]), ['Virtual IP address', h.vip]] },
              { text: `${d.name} is ${v ? 'the master' : h.state.toLowerCase()} for the virtual address ${h.vip} (priority ${h.priority})`, srcIp: i.ip, dstIp: v ? '224.0.0.18' : v2 ? '224.0.0.102' : '224.0.0.2', srcMac: h.state === 'Active' ? h.vmac : i.mac, dstMac: v ? GROUP_MAC.vrrp : v2 ? GROUP_MAC.hsrp2 : GROUP_MAC.hsrp, ...(v ? { l4: 'vrrp' } : { l4: 'udp', sport: 1985, dport: 1985, app: 'HSRP' }), ttl: v ? 255 : 1, proto: v ? 'VRRP' : 'HSRP' },
              Object.values(topo.devices).filter((x) => x.interfaces.some((y) => (st.hsrp.get(key(x.id, y.name)) ?? []).some((z) => z.group === h.group && z.vip === h.vip && z.proto === h.proto))).map((x) => x.id),
              'they do not belong to this group',
            ),
        });
      }
    // ---- IPv6 router advertisements
    if (d.ios.ipv6Routing) {
      const s6 = getState6(topo);
      for (const i of d.interfaces) {
        if (i.kind === 'loopback' || i.kind === 'serial' || i.kind === 'tunnel' || i.ndSuppress) continue;
        const all = s6.addrs.get(key(d.id, i.name)) ?? [];
        const ll = all.find((a) => a.type === 'link-local');
        if (!ll) continue;
        out.push({
          proto: 'NDP',
          dev: d.id,
          every: 200,
          who: `ra${i.name}`,
          steps: (ctx) => {
            const pre = all.filter((a) => a.type === 'global').map((a) => `${fmt6((a.addr >> BigInt(128 - a.len)) << BigInt(128 - a.len))}/${a.len}`);
            toGroup(ctx, d, i, { proto: 'NDP', title: 'Router advertisement', to: 'all IPv6 devices', note: pre[0], body: [['Type', '134 (Router Advertisement)'], ['Hop limit', 64], ['Router lifetime', 1800], ...pre.map((p) => ['Prefix', p] as [string, string])] }, { text: `${d.name} says: I am a router${pre.length ? `, and this network is ${pre.join(', ')}` : ''}. Hosts with SLAAC build their address from it`, srcIp: fmt6(ll.addr), dstIp: 'FF02::1', dstMac: '3333.0000.0001', l4: 'icmpv6', icmpType: 'router-advertisement', v6: true, ttl: 255, proto: 'ICMPv6 RA' }, Object.values(topo.devices).filter((x) => (isHostType(x.type) && x.host?.ipv6Mode && x.host.ipv6Mode !== 'off') || x.ios?.ipv6Routing).map((x) => x.id), 'they do not use IPv6');
          },
        });
      }
    }
    // ---- serial lines: is the other end still there?
    for (const i of d.interfaces) {
      if (i.kind !== 'serial' || !lineUp(d, i) || i.keepaliveSec === 0) continue;
      const ppp = i.encap === 'ppp';
      out.push({
        proto: ppp ? 'PPP' : 'HDLC',
        dev: d.id,
        every: i.keepaliveSec ?? 10,
        who: i.name,
        steps: (ctx) => {
          const n = Math.floor(netTime(topo) / 10000) + 1;
          toGroup(ctx, d, i, { proto: ppp ? 'PPP' : 'HDLC', title: ppp ? 'PPP LCP echo request' : 'HDLC keepalive (SLARP)', to: 'the other end', body: ppp ? [['Code', 'Echo-Request (9)'], ['Identifier', n % 256]] : [['Type', 'Keepalive (2)'], ['My sequence number', n], ['Last sequence number seen', n - 1]] }, { text: ppp ? `${d.name} asks the other end of the line: are you there?` : `${d.name} sends the keepalive of the serial line. Three misses take the line protocol down`, l2proto: ppp ? 'PPP' : 'HDLC' }, [], '');
        },
      });
    }
    // ---- BGP: keepalive in the open TCP connection
    for (const n of st.bgp?.get(d.id)?.nbrs ?? []) {
      if (n.state !== 'Established' || !n.local || ipToInt(n.local) < ipToInt(n.ip)) continue; // one of the two starts, the other one answers
      out.push({
        proto: 'BGP',
        dev: d.id,
        every: 60,
        who: `bgp${n.ip}`,
        steps: (ctx) => {
          const w = sendPacket(ctx, d.id, { src: n.local!, dst: n.ip, proto: 'tcp', sport: 49152 + (ipToInt(n.local!) % 10000), dport: 179, ttl: n.ibgp ? 255 : 1, app: 'BGP', flags: 'PSH, ACK' }, { noIcmpErrors: true });
          name(w.msg, 'BGP keepalive', { proto: 'BGP', note: `AS ${st.bgp!.get(d.id)!.asn} to AS ${n.remoteAs ?? '-'}: the session is alive`, body: [['Marker', '16 bytes of FF'], ['Length', 19], ['Type', 'KEEPALIVE (4)']] });
        },
      });
    }
    // ---- NTP
    if (d.ios.ntpServers.length)
      out.push({
        proto: 'NTP',
        dev: d.id,
        every: 64,
        who: 'ntp',
        steps: (ctx) => {
          for (const ip of d.ios!.ntpServers) ctx.steps.push(...ntpSteps(topo, d, ip));
        },
      });
  }
  return out;
}

export interface Moment {
  t: number;
  list: Sender[];
}
/** the next moment after "after" at which somebody sends something; want: the protocols that count */
export function nextMoment(topo: Topology, after: number, want?: (proto: string) => boolean): Moment | undefined {
  let best: Moment | undefined;
  for (const s of senders(topo)) {
    if (want && !want(s.proto)) continue;
    const t = nextBeat(topo.devices[s.dev], s.every, s.who, after);
    if (!best || t < best.t) best = { t, list: [s] };
    else if (t === best.t) best.list.push(s);
  }
  return best;
}

/** the steps of a moment: every hop takes one millisecond, and different senders work at the same time */
export function stepsOf(topo: Topology, m: Moment): SimStep[] {
  const all: SimStep[] = [];
  for (const s of m.list) {
    const ctx = newCtx(topo, false);
    s.steps(ctx);
    ctx.steps.forEach((x, k) => all.push({ ...x, t: m.t + k }));
  }
  return all.sort((a, b) => a.t! - b.t!);
}
