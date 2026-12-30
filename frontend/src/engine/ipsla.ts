// "ip sla": probes that a router sends again and again, and what "track" makes of them.
// While the time runs, a probe is sent every "frequency" seconds. In a network without time
// (a check of a lab, the first calculation) the result is calculated together with the routes.
import { debugging, debugLine } from './console';
import type { Device, SlaOp, SlaResult, Topology } from './types';
import type { DerivedState } from './compute';
import { findIface } from './devices';
import { netTime } from './time';
import { probe } from './probe';
import { sendPacket, serviceListening } from './sim';
import { newCtx } from './sim';
import { record } from './talk';
import { isIp } from './ip';

export const slaRuns = (o: SlaOp, now: number, topo: Topology): boolean => !!o.run && !o.run.pending && !!o.type && (!topo.live || o.run.life === 'forever' || o.run.life === undefined || now < (o.run.at ?? 0) + o.run.life * 1000);
export const slaOps = (d: Device): SlaOp[] => d.ios?.slas ?? [];
const srcOf = (d: Device, o: SlaOp) => o.srcIp ?? (o.srcIf ? findIface(d, o.srcIf)?.ip : undefined) ?? '';
const portOf = (o: SlaOp) => o.port ?? (o.type === 'http' ? 80 : o.type === 'dns' ? 53 : 7);

/** one probe without counters or ARP entries, with the routing tables that are being calculated */
export function slaCheck(topo: Topology, st: DerivedState, d: Device, o: SlaOp): { ok: boolean; why?: string } {
  const dst = o.type === 'dns' ? o.server : o.dst;
  if (!dst || !isIp(dst)) return { ok: false, why: 'no destination' };
  const icmp = o.type === 'icmp-echo';
  const tcp = o.type === 'tcp-connect' || o.type === 'http';
  const pkt = { src: srcOf(d, o), dst, proto: icmp ? ('icmp' as const) : tcp ? ('tcp' as const) : ('udp' as const), ...(icmp ? { icmpType: 'echo' as const } : { sport: 50000, dport: portOf(o), app: 'IP SLA' }), ttl: 255 };
  const fwd = probe(topo, st, d, pkt);
  if (!fwd.ok || !fwd.device) return { ok: false, why: fwd.reason };
  if (!icmp) {
    const l = serviceListening(fwd.device, tcp ? 'tcp' : 'udp', fwd.pkt.dport!, fwd.pkt.dst);
    if (!l.ok) return { ok: false, why: l.reason };
  }
  const back = probe(topo, st, fwd.device, { src: fwd.pkt.dst, dst: fwd.pkt.src, proto: pkt.proto, ...(icmp ? { icmpType: 'echo-reply' as const } : { sport: fwd.pkt.dport, dport: fwd.pkt.sport }), ttl: 255, reply: true });
  return back.ok && back.device?.id === d.id ? { ok: true } : { ok: false, why: `the answer was lost: ${back.reason ?? 'delivered to another device'}` };
}

/** results of a network without time: st.sla is set; true = a result is not the one that was assumed */
export function resolveSla(topo: Topology, st: DerivedState): boolean {
  let changed = false;
  for (const d of Object.values(topo.devices))
    for (const o of slaOps(d)) {
      if (!slaRuns(o, 0, topo)) continue;
      const k = `${d.id}|${o.id}`;
      const ok = !st.off.has(d.id) && slaCheck(topo, st, d, o).ok;
      if (st.sla.get(k) !== ok) changed = true;
      st.sla.set(k, ok);
    }
  return changed;
}
export const hasSla = (topo: Topology): boolean => Object.values(topo.devices).some((d) => d.ios?.slas?.some((o) => o.run));

/** the probes that are due; true = a result has changed */
export function slaTick(topo: Topology, st: DerivedState): boolean {
  const now = netTime(topo);
  let hit = false;
  for (const d of Object.values(topo.devices)) {
    if (!d.ios?.slas?.length || st.off.has(d.id)) continue;
    const box: Record<number, SlaResult> = (d.runtime.sla = d.runtime.sla ?? {});
    for (const o of d.ios.slas) {
      if (!slaRuns(o, now, topo)) continue;
      const old = box[o.id];
      if (old && now - old.ran < (o.freq ?? 60) * 1000) continue;
      const r = slaCheck(topo, st, d, o);
      const icmp = o.type === 'icmp-echo';
      if (icmp && o.dst) {
        // the packets of the probe, for the simulation
        const ctx = newCtx(topo, false);
        const id = 1 + ((old?.n ?? 0) % 60000);
        const fwd = sendPacket(ctx, d.id, { src: srcOf(d, o), dst: o.dst, proto: 'icmp', icmpType: 'echo', ttl: 255, sport: id, dport: id }, { noIcmpErrors: true, title: `IP SLA ${o.id}: echo request` });
        if (fwd.ok && fwd.device && fwd.device.id !== d.id) sendPacket(ctx, fwd.device.id, { src: fwd.pkt.dst, dst: fwd.pkt.src, proto: 'icmp', icmpType: 'echo-reply', ttl: 255, sport: id, dport: id, reply: true }, { noIcmpErrors: true, title: `IP SLA ${o.id}: echo reply` });
        record(ctx.steps);
      }
      if (debugging(d, 'ip sla trace')) for (const l of ['Starting An Operation', ...(r.ok ? ['RTT=1', 'Scheduler: Updating result'] : ['Timeout', 'Scheduler: Updating result'])]) debugLine(topo, d, `IPSLA-INFRA_TRACE:OPER:${o.id} ${l}`);
      box[o.id] = { ok: r.ok, ran: now, n: (old?.n ?? 0) + 1, good: (old?.good ?? 0) + (r.ok ? 1 : 0), bad: (old?.bad ?? 0) + (r.ok ? 0 : 1), rtt: r.ok ? 1 : undefined, why: r.why };
      if (old?.ok !== r.ok) hit = true;
    }
  }
  return hit;
}
/** the last result; undefined = the probe has never run */
export const slaOk = (topo: Topology | undefined, st: DerivedState, d: Device, id: number): boolean | undefined => (st.sla.has(`${d.id}|${id}`) ? st.sla.get(`${d.id}|${id}`) : d.runtime.sla?.[id]?.ok);
