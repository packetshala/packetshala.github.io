// First hop redundancy: HSRP (IPv4 and IPv6), VRRP and GLBP. Who is active, who is standby,
// and with GLBP: which router forwards for which virtual MAC address.
import type { Device, FhrpGroup, Iface, Topology } from './types';
import { trackIsDown, type DerivedState, type HsrpInfo } from './compute';
import { llOf } from './compute6';
import { canWait } from './elect';
import { findIface } from './devices';
import { eui64, fmt6, LINK_LOCAL_PREFIX, parse6 } from './ip6';
import { ipToInt } from './ip';
import { key, l2Flood } from './l2';
import { netTime } from './time';

export type FhrpKind = 'hsrp' | 'vrrp' | 'glbp';
export const fhrpList = (i: Iface | undefined, p: FhrpKind): FhrpGroup[] => (p === 'hsrp' ? i?.standby : p === 'vrrp' ? i?.vrrp : i?.glbp) ?? [];

/** priority after object tracking */
export function fhrpPriority(d: Device, st: DerivedState, g: FhrpGroup): number {
  let p = g.priority;
  for (const t of g.track || []) if (trackIsDown(d, st, t)) p -= t.dec;
  return Math.max(0, p);
}
/** GLBP weighting: below "lower" a router stops forwarding for its virtual MAC address */
export function glbpWeight(d: Device, st: DerivedState, g: FhrpGroup): { now: number; max: number; lower: number; upper: number; ok: boolean } {
  const max = g.weight?.max ?? 100;
  const now = Math.max(0, max - (g.weight?.track ?? []).reduce((n, t) => n + (trackIsDown(d, st, { obj: t.obj }) ? t.dec : 0), 0));
  const lower = g.weight?.lower ?? 1;
  return { now, max, lower, upper: g.weight?.upper ?? max, ok: now >= lower };
}

export function fhrpMac(proto: FhrpKind, group: number, version: 1 | 2, v6 = false): string {
  const hex = (n: number, l: number) => n.toString(16).padStart(l, '0');
  if (v6) return `0005.73a0.0${hex(group, 3)}`;
  if (proto === 'vrrp') return `0000.5e00.01${hex(group, 2)}`;
  if (proto === 'glbp') return `0007.b400.${hex(group & 0xff, 2)}01`;
  return version === 2 ? `0000.0c9f.f${hex(group, 3)}` : `0000.0c07.ac${hex(group, 2)}`;
}
const glbpMac = (group: number, n: number) => `0007.b4${group.toString(16).padStart(4, '0').slice(0, 2)}.${(group & 0xff).toString(16).padStart(2, '0')}${n.toString(16).padStart(2, '0')}`;

/** virtual address of an HSRP group for IPv6: "standby 1 ipv6 autoconfig" (FE80::5:73FF:FEA0:1, without the changed bit of EUI-64), or a link-local address */
export const vip6 = (g: FhrpGroup): string => (!g.ip6 ? '' : g.ip6 === 'auto' ? fmt6(LINK_LOCAL_PREFIX | (eui64(fhrpMac('hsrp', g.group, 2, true)) ^ (2n << 56n))) : g.ip6);

/** the router with this address says goodbye (interface shut down, group or address removed), it is not just silent */
function saysGoodbye(topo: Topology, ip: string, proto: FhrpKind, group: number, v6: boolean): boolean {
  for (const d of Object.values(topo.devices))
    for (const i of d.interfaces) if ((v6 ? llOf(d, i) : i.ip) === ip) return !!i.shutdown || !fhrpList(i, proto).some((g) => g.group === group && (v6 ? g.ip6 : g.ip));
  return true;
}
const num = (ip: string): bigint => (ip.includes(':') ? parse6(ip)! : BigInt(ipToInt(ip)));

type FhrpMem = NonNullable<Device['runtime']['fhrp']>;
export function electFhrp(topo: Topology, st: DerivedState) {
  const memory = new Map<string, FhrpMem>();
  const now = netTime(topo);
  for (const d of Object.values(topo.devices)) {
    for (const i of d.interfaces) {
      if (!(i.standby?.length || i.vrrp?.length || i.glbp?.length) || !st.up.get(key(d.id, i.name))?.proto) continue;
      const fl = l2Flood(topo, st, d.id, i.name, { srcMac: i.mac, kind: 'bcast' });
      const list: HsrpInfo[] = [];
      for (const proto of ['hsrp', 'vrrp', 'glbp'] as const) {
        for (const g of fhrpList(i, proto)) {
          for (const v6 of [false, true]) {
            const vipOf = (x: FhrpGroup) => (v6 ? vip6(x) : x.ip);
            const vip = vipOf(g);
            const addr = (x: Device, xi: Iface): string | undefined => (v6 ? (i.standbyVersion === 2 && proto === 'hsrp' ? llOf(x, xi) : undefined) : xi.ip);
            const mine = addr(d, i);
            if (!vip || !mine) continue;
            const mk = (ifn: string) => `${ifn}|${proto}|${g.group}${v6 ? '|6' : ''}`;
            // a VRRP router that owns the virtual address always has priority 255
            const own = (ip: string, x: FhrpGroup) => proto === 'vrrp' && ip === x.ip;
            const member = (x: Device, xi: Iface, xg: FhrpGroup, ip: string) => ({ dev: x.id, d: x, ip, g: xg, mac: xi.mac, base: own(ip, xg) ? 255 : xg.priority, prio: own(ip, xg) ? 255 : fhrpPriority(x, st, xg), pre: xg.preempt, mem: x.runtime.fhrp?.[mk(xi.name)] });
            const me = member(d, i, g, mine);
            const members = [me];
            for (const e of fl.endpoints) {
              const pd = topo.devices[e.device];
              const pi = findIface(pd, e.iface);
              const pg = fhrpList(pi, proto).find((x) => x.group === g.group && vipOf(x) === vip);
              const ip = pi && addr(pd, pi);
              if (!pi || !ip || !pg || (pg.auth ?? '') !== (g.auth ?? '') || (proto === 'hsrp' && (pi.standbyVersion ?? 1) !== (i.standbyVersion ?? 1))) continue;
              members.push(member(pd, pi, pg, ip));
            }
            const by = (f: 'prio' | 'base') => [...members].sort((a, b) => b[f] - a[f] || (num(b.ip) > num(a.ip) ? 1 : -1));
            // The router with the best configured priority became active first. When tracking lowers
            // its priority, another router takes over only if that router may preempt.
            const best = by('prio')[0];
            const first = by('base')[0];
            let active: typeof me | undefined = best !== first && !best.pre ? first : best;
            // The active router stays active until it fails or a better one with "preempt" comes.
            const cur = by('prio').find((m) => m.mem?.s === 'Active');
            let silent: { ip: string; until: number } | undefined;
            if (cur) active = best !== cur && best.pre ? best : cur;
            else {
              const lost = members.find((m) => m.mem?.act)?.mem;
              if (lost) {
                // the others wait for the hold time before the standby router takes over
                const until = lost.until ?? now + (proto === 'vrrp' ? 3 * (g.timers?.[0] ?? 1) + (256 - me.prio) / 256 : (g.timers?.[1] ?? 10)) * 1000;
                const next = members.find((m) => m.mem?.s === 'Standby') ?? best;
                if (canWait(topo) && now < until && !saysGoodbye(topo, lost.act!, proto, g.group, v6)) {
                  silent = { ip: lost.act!, until };
                  active = undefined;
                } else active = best !== next && best.pre ? best : next;
              }
            }
            const rest = by('prio').filter((m) => m !== active);
            const standby = silent ? members.find((m) => m.mem?.s === 'Standby') : rest[0];
            const state = me === active ? 'Active' : me === standby ? 'Standby' : 'Listen';
            const info: HsrpInfo = {
              group: g.group,
              vip,
              priority: me.prio,
              state,
              activeIp: active?.ip ?? silent?.ip,
              standbyIp: standby?.ip,
              vmac: fhrpMac(proto, g.group, i.standbyVersion ?? 1, v6),
              proto,
              base: me.base,
              activePrio: active?.prio,
              standbyPrio: standby?.prio,
              ...(v6 ? { v6: true } : {}),
              ...(silent ? { silent: silent.until } : {}),
            };
            let fwd: FhrpMem[string]['fwd'];
            if (proto === 'glbp') {
              // every router gets a virtual MAC address of its own, four at most
              const old = members.map((m) => m.mem?.fwd).find((x) => x?.length) ?? [];
              const homes = old.map((x) => ({ ...x }));
              for (const m of [active, standby, ...rest].filter((x): x is typeof me => !!x)) {
                if (homes.some((x) => x.dev === m.dev) || homes.length >= 4) continue;
                let n = 1;
                while (homes.some((x) => x.n === n)) n++;
                homes.push({ n, dev: m.dev, mac: m.mac });
              }
              for (const h of homes) h.gone = members.some((m) => m.dev === h.dev) ? undefined : (h.gone ?? now);
              // the address of a lost router lives on for 4 hours, then nobody uses it any more
              fwd = homes.filter((h) => h.gone === undefined || now - h.gone < 14400_000).sort((a, b) => a.n - b.n);
              const weight = (m: typeof me) => glbpWeight(m.d, st, m.g);
              info.fwd = fwd.map((h) => {
                const home = members.find((m) => m.dev === h.dev);
                const helper = [...members].filter((m) => weight(m).ok).sort((a, b) => weight(b).now - weight(a).now || (num(b.ip) > num(a.ip) ? 1 : -1));
                const by2 = home && weight(home).ok ? home : (helper[0] ?? home ?? active);
                // for 10 minutes the active router still gives this address to new clients
                return { n: h.n, mac: glbpMac(g.group, h.n), home: h.mac, dev: by2?.dev ?? '', ip: by2?.ip, weight: by2 ? weight(by2).now : 0, offer: h.gone === undefined || now - h.gone < 600_000 };
              });
              info.members = members.map((m) => ({ mac: m.mac, ip: m.ip, dev: m.dev }));
            }
            list.push(info);
            if (!memory.has(d.id)) memory.set(d.id, {});
            memory.get(d.id)![mk(i.name)] = { s: state, act: active?.ip ?? silent?.ip, ...(silent ? { until: silent.until } : {}), ...(fwd ? { fwd } : {}) };
          }
        }
      }
      if (list.length) st.hsrp.set(key(d.id, i.name), list);
    }
  }
  if (!topo.live) return;
  for (const d of Object.values(topo.devices)) {
    const m = memory.get(d.id);
    if (m) d.runtime.fhrp = m;
    else delete d.runtime.fhrp;
  }
}

/** the virtual MAC address that the active GLBP router gives to a client that asks with ARP */
export function glbpPick(h: HsrpInfo, avg: Device, ifn: string, clientMac: string, commit: boolean): NonNullable<HsrpInfo['fwd']>[number] | undefined {
  const g = fhrpList(findIface(avg, ifn), 'glbp').find((x) => x.group === h.group);
  const l = (h.fwd ?? []).filter((f) => f.offer && f.dev);
  if (!l.length || g?.balance === 'none') return h.fwd?.find((f) => f.dev === avg.id) ?? l[0];
  if (g?.balance === 'host-dependent') return l[[...clientMac].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % l.length];
  const box = (avg.runtime.glbpNext = avg.runtime.glbpNext ?? {});
  const k = `${ifn}|${h.group}`;
  const turn = box[k] ?? 0;
  if (commit) box[k] = turn + 1;
  if (g?.balance !== 'weighted') return l[turn % l.length];
  // weighted: a router with twice the weight gets twice as many clients
  const sum = l.reduce((n, f) => n + f.weight, 0) || 1;
  const got = l.map((f) => ({ f, due: 0 }));
  let pick = got[0];
  for (let k2 = 0; k2 <= turn % 1000; k2++) {
    for (const x of got) x.due += x.f.weight;
    pick = got.reduce((a, b) => (b.due > a.due ? b : a));
    pick.due -= sum;
  }
  return pick.f;
}
