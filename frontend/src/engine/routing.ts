// The control plane as a whole: connected and static routes, OSPF, EIGRP, RIP and BGP,
// redistribution between them, and tunnel interfaces (which need routes to come up and
// carry routing protocols themselves).
import type { Device, Topology } from './types';
import { buildBaseRoutes, deviceRoutes, type DerivedState, type Route } from './compute';
import { eigrpAdjacency, eigrpProc, eigrpRoutes } from './eigrp';
import { ripAdjacency, ripProc, ripRoutes } from './rip';
import { ospfAdjacency, ospfRoutes } from './ospf';
import { bgpRoutes } from './bgp';
import { redistributed, sameExt, type ExtRoute } from './redist';
import { resolveTunnels, tunnelIfaces } from './tunnel';
import { hasSla, resolveSla, slaOps } from './ipsla';
import { electFhrp } from './fhrp';

export function computeRouting(topo: Topology, st: DerivedState) {
  const devs = Object.values(topo.devices).filter(deviceRoutes);
  // "track" objects that depend on the routes: probes ("ip sla") and routes
  const sla = !topo.live && hasSla(topo);
  if (sla) for (const d of devs) for (const o of slaOps(d)) if (o.run) st.sla.set(`${d.id}|${o.id}`, true);
  const byRoute = devs.some((d) => d.ios?.tracks?.some((o) => o.what === 'route'));
  withTunnels(topo, st, devs);
  if (!sla && !byRoute) return;
  const roles = () => [...st.hsrp.values()].flatMap((l) => l.map((h) => h.state + h.priority)).join();
  let settled = false;
  for (let i = 0; i < 6 && !settled; i++) {
    const before = roles();
    const changed = sla && resolveSla(topo, st);
    electFhrp(topo, st);
    settled = !changed && roles() === before && i > 0;
    if (!settled) withTunnels(topo, st, devs);
  }
  if (!settled && sla) st.warnings.push('IP SLA: the probe uses the route that it controls, so the route comes and goes. Give the probe a way of its own (a host route to its destination, or "source-interface").');
}

function withTunnels(topo: Topology, st: DerivedState, devs: Device[]) {
  calculate(topo, st, devs);
  if (!devs.some((d) => tunnelIfaces(d).length)) return;
  // a tunnel comes up when there is a route to its destination, and then brings routes itself
  for (let i = 0; i < 6; i++) {
    if (!resolveTunnels(topo, st) && i > 0) break;
    calculate(topo, st, devs);
  }
  for (const [k, t] of st.tunnels) {
    const [dev, ifn] = k.split('|');
    if (t.recursive) st.warnings.push(`%TUN-5-RECURDOWN: ${topo.devices[dev].name}: ${ifn} temporarily disabled due to recursive routing (the best route to ${t.dst} leads into the tunnel)`);
  }
}

function calculate(topo: Topology, st: DerivedState, devs: Device[]) {
  type Dyn = { o: Route[]; d: Route[]; r: Route[]; b: Route[] };
  const dyn = new Map<string, Dyn>(devs.map((d) => [d.id, { o: [], d: [], r: [], b: [] }]));
  const conn = new Map<string, Set<string>>();
  for (const d of devs) {
    const l = buildBaseRoutes(d, st, null);
    st.routes.set(d.id, l);
    conn.set(d.id, new Set(l.filter((r) => r.code === 'C').map((r) => `${r.prefix}/${r.mask}`)));
  }
  const merge = () => {
    for (const d of devs) {
      const x = dyn.get(d.id)!;
      st.routes.set(d.id, buildBaseRoutes(d, st, [...x.o, ...x.d, ...x.r, ...x.b]));
    }
  };
  const take = (k: keyof Dyn, m: Map<string, Route[]>) => {
    for (const [id, l] of m) dyn.get(id)![k] = l;
  };
  ospfAdjacency(topo, st);
  eigrpAdjacency(topo, st, deviceRoutes);
  ripAdjacency(topo, st, deviceRoutes);
  st.bgp = undefined;

  const ext: Record<'ospf' | 'eigrp' | 'rip' | 'bgp', Map<string, ExtRoute[]>> = { ospf: new Map(), eigrp: new Map(), rip: new Map(), bgp: new Map() };
  const several = devs.some((d) => (d.ios?.ospf.length ? 1 : 0) + (eigrpProc(d) ? 1 : 0) + (ripProc(d) ? 1 : 0) + (d.ios?.bgp ? 1 : 0) > 1 || d.ios?.bgp);
  // a distance vector protocol announces only routes that are in the routing table
  const usable = several
    ? (dev: string, k: string, ad: number, code: string) => {
        const [prefix, mask] = k.split('/');
        return !(st.routes.get(dev) || []).some((r) => r.prefix === prefix && r.mask === mask && !r.code.startsWith(code) && r.code !== 'L' && r.ad < ad);
      }
    : undefined;
  const calc = () => {
    if (st.eigrp?.size) take('d', eigrpRoutes(topo, st, ext.eigrp, usable));
    if (st.rip?.size) take('r', ripRoutes(topo, st, ext.rip, usable));
    if (st.eigrp?.size || st.rip?.size) merge();
    if (st.ospf.size) {
      take('o', ospfRoutes(topo, st, ext.ospf, conn));
      merge();
    }
    if (devs.some((d) => d.ios?.bgp)) {
      take('b', bgpRoutes(topo, st, ext.bgp));
      merge();
    }
  };
  calc();
  const lists = (d: Device) => ({ ospf: d.ios?.ospf[0]?.redist, eigrp: eigrpProc(d)?.redist, rip: ripProc(d)?.redist, bgp: d.ios?.bgp?.redist });
  const sources = devs.filter((d) => Object.values(lists(d)).some((l) => l?.length));
  if (!several && !sources.length) return;
  const seeds = (d: Device) => ({
    ospf: { into: 'ospf' as const, metric: d.ios?.ospf[0]?.defaultMetric },
    eigrp: { into: 'eigrp' as const, seed: eigrpProc(d)?.defaultMetric },
    rip: { into: 'rip' as const, metric: ripProc(d)?.defaultMetric },
    bgp: { into: 'bgp' as const },
  });
  const notes = new Map<string, string[]>();
  const signature = () => devs.map((d) => (st.routes.get(d.id) || []).map((r) => `${r.code}${r.prefix}/${r.mask}>${r.metric}>${r.nh.map((h) => `${h.ip ?? ''}%${h.iface ?? ''}`)}`).join(',')).join('|');
  let settled = false;
  for (let round = 0; round < 14 && !settled; round++) {
    settled = true;
    // one router after the other, as in a real network where the updates do not come at the same moment
    for (const d of sources) {
      const l = lists(d);
      const s = seeds(d);
      for (const p of ['eigrp', 'rip', 'ospf', 'bgp'] as const) {
        if (!l[p]?.length) continue;
        const r = redistributed(topo, st, d, l[p], s[p]);
        notes.set(`${p}|${d.id}`, r.notes);
        if (sameExt(ext[p].get(d.id), r.routes)) continue;
        ext[p].set(d.id, r.routes);
        settled = false;
        calc();
      }
    }
    const before = signature();
    calc();
    if (signature() !== before) settled = false;
  }
  if (!settled) st.warnings.push('Route feedback: routes are redistributed in both directions at more than one router and the routing tables do not settle. Use route-maps with tags (set tag / match tag) or change the administrative distance.');
  for (const [k, l] of notes) {
    if (!l.length) continue;
    const [p, id] = k.split('|');
    const t: Map<string, { problems: string[] }> | undefined = p === 'ospf' ? st.ospf : p === 'eigrp' ? st.eigrp : p === 'rip' ? st.rip : st.bgp;
    t?.get(id)?.problems.push(...l);
  }
}
