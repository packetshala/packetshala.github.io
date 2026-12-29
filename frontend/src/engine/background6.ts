// What IPv6 routers send by themselves: OSPFv3 and EIGRP hellos, RIPng updates.
import type { Topology } from './types';
import type { DerivedState } from './compute';
import { getState6, llOf } from './compute6';
import { fhrpList } from './fhrp';
import { key } from './l2';
import { findIface } from './devices';
import { fmt6, mcastMac, parse6 } from './ip6';
import { toGroup, type Sender } from './background';

const group = (ip: string) => ({ dstIp: ip, dstMac: mcastMac(parse6(ip)!), v6: true });

export function senders6(topo: Topology, st: DerivedState): Sender[] {
  const out: Sender[] = [];
  // GLBP, and HSRP for IPv6
  for (const d of Object.values(topo.devices)) {
    if (!d.ios || st.off.has(d.id)) continue;
    for (const i of d.interfaces)
      for (const h of st.hsrp.get(key(d.id, i.name)) ?? []) {
        const gl = h.proto === 'glbp';
        if (!(gl || h.v6) || (!gl && h.state === 'Listen')) continue;
        const g = fhrpList(i, h.proto).find((x) => x.group === h.group);
        const [hello, hold] = g?.timers ?? [3, 10];
        const mates = Object.values(topo.devices).filter((x) => x.interfaces.some((y) => (st.hsrp.get(key(x.id, y.name)) ?? []).some((z) => z.group === h.group && z.vip === h.vip && z.proto === h.proto))).map((x) => x.id);
        out.push({
          proto: gl ? 'GLBP' : 'HSRP',
          dev: d.id,
          every: hello,
          who: `${h.proto}${h.v6 ? '6' : ''}${h.group}`,
          steps: (ctx) =>
            toGroup(
              ctx,
              d,
              i,
              { proto: gl ? 'GLBP' : 'HSRP', title: gl ? 'GLBP hello' : 'HSRP hello (IPv6)', to: `the ${gl ? 'GLBP' : 'HSRP'} routers`, note: `group ${h.group}, ${h.state.toLowerCase()}`, body: [['Version', gl ? 1 : 2], ['Group', h.group], ['State', h.state], ['Priority', h.priority], ['Hello time', hello], ['Hold time', hold], [gl ? 'Virtual IP address' : 'Virtual IPv6 address', h.vip], ...(gl ? (h.fwd ?? []).filter((f) => f.dev === d.id).map((f) => [`Forwarder ${f.n}`, `${f.mac}, weighting ${f.weight}`] as [string, string]) : [])] },
              { text: `${d.name} is ${h.state.toLowerCase()} for the virtual address ${h.vip} (priority ${h.priority})${gl ? ` and forwards for ${(h.fwd ?? []).filter((f) => f.dev === d.id).map((f) => f.mac).join(', ') || 'no virtual MAC address'}` : ''}`, srcMac: !gl && h.state === 'Active' ? h.vmac : i.mac, l4: 'udp', app: gl ? 'GLBP' : 'HSRP', sport: gl ? 3222 : 2029, dport: gl ? 3222 : 2029, ttl: 255, proto: gl ? 'GLBP' : 'HSRP', ...(gl ? { srcIp: i.ip, dstIp: '224.0.0.102', dstMac: '0100.5e00.0066' } : { srcIp: llOf(d, i), ...group('FF02::66') }) },
              mates,
              'they do not belong to this group',
            ),
        });
      }
  }
  const devs = Object.values(topo.devices).filter((d) => d.ios?.ipv6Routing && !st.off.has(d.id));
  if (!devs.length) return out;
  const s6 = getState6(topo);
  const run = (m: Map<string, unknown>) => devs.filter((x) => m.get(x.id)).map((x) => x.id);
  for (const d of devs) {
    const o = s6.ospf.get(d.id);
    for (const oi of o?.ifaces ?? []) {
      if (oi.passive || oi.loopback || !o!.rid) continue;
      const nb = o!.nbrs.filter((n) => n.iface === oi.iface);
      out.push({
        proto: 'OSPF',
        dev: d.id,
        every: oi.hello,
        who: `ospf6${oi.iface}`,
        steps: (ctx) =>
          toGroup(ctx, d, findIface(d, oi.iface)!, { proto: 'OSPF', title: 'OSPFv3 hello', to: 'the OSPFv3 routers', note: `area ${oi.area}`, body: [['Version', 3], ['Type', 'Hello (1)'], ['Router ID', o!.rid!], ['Area ID', oi.area === 0 ? '0.0.0.0 (backbone)' : String(oi.area)], ['Interface ID', d.interfaces.findIndex((x) => x.name === oi.iface) + 1], ['Router priority', oi.prio], ['Options', 'V6, E, R'], ['Hello interval', oi.hello], ['Dead interval', oi.dead], ['Designated router', oi.dr ?? '0.0.0.0'], ['Backup designated router', oi.bdr ?? '0.0.0.0'], ['Neighbours', nb.map((n) => n.rid).join(', ') || 'none yet']] }, { text: `OSPFv3 hello of ${d.name} (router ID ${o!.rid}, area ${oi.area}): ${nb.length ? `it sees ${nb.map((n) => n.rid).join(', ')}` : 'it sees nobody yet'}. The addresses of the network are not in it: OSPFv3 uses the link-local addresses`, srcIp: fmt6(oi.ll), ...group('FF02::5'), l4: 'ospf', ttl: 1, proto: 'OSPFv3' }, run(s6.ospf), 'they do not run OSPFv3'),
      });
    }
    const e = s6.eigrp.get(d.id);
    for (const ei of e?.ifaces ?? []) {
      const i = findIface(d, ei.iface)!;
      if (ei.passive || i.kind === 'loopback') continue;
      const k = d.ios!.eigrp6?.[0]?.weights ?? [1, 0, 1, 0, 0];
      out.push({
        proto: 'EIGRP',
        dev: d.id,
        every: i.eigrp6Hello?.[e!.asn] ?? 5,
        who: `eigrp6${ei.iface}`,
        steps: (ctx) => toGroup(ctx, d, i, { proto: 'EIGRP', title: 'EIGRP hello (IPv6)', to: 'the EIGRP routers', note: `AS ${e!.asn}`, body: [['Version', 2], ['Opcode', 'Hello (5)'], ['Autonomous system', e!.asn], ['K values', k.join(', ')], ['Hold time', i.eigrp6Hold?.[e!.asn] ?? 15]] }, { text: `EIGRP hello of ${d.name} for IPv6, AS ${e!.asn}`, srcIp: ei.ip, ...group('FF02::A'), l4: 'eigrp', ttl: 2, proto: 'EIGRP' }, run(s6.eigrp), 'they do not run EIGRP for IPv6'),
      });
    }
    const r = s6.rip.get(d.id);
    if (r?.ifaces.length)
      out.push({
        proto: 'RIPng',
        dev: d.id,
        every: 30,
        who: 'ripng',
        steps: (ctx) => {
          for (const ri of r.ifaces) {
            const i = findIface(d, ri.iface)!;
            if (i.kind === 'loopback') continue;
            const list = r.updates?.(ri.iface) ?? [];
            toGroup(ctx, d, i, { proto: 'RIPng', title: 'RIPng update', to: 'the RIPng routers', note: `${list.length} ${list.length === 1 ? 'route' : 'routes'}`, body: [['Command', 'Response (2)'], ['Version', 1], ...list.slice(0, 25).map((x, n) => [`Route ${n + 1}`, `${x.k}, metric ${x.metric}`] as [string, string])] }, { text: list.length ? `${d.name} sends its RIPng table: ${list.slice(0, 3).map((x) => x.k).join(', ')}${list.length > 3 ? ' ...' : ''}` : `${d.name} has nothing to announce here (split horizon)`, srcIp: ri.ll, ...group('FF02::9'), l4: 'udp', app: 'RIPng', sport: 521, dport: 521, ttl: 255, proto: 'RIPng' }, run(s6.rip), 'they do not run RIPng');
          }
        },
      });
  }
  return out;
}
