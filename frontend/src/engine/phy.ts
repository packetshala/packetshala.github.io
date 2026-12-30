// Physical layer: speed / duplex negotiation, cable length and cable faults, optical
// signal levels and Power over Ethernet. Pure functions, no dependency on the derived
// state, so compute.ts can use them while it works out which links are up.
import type { Device, Iface, Link, Topology } from './types';
import { findIface, isShared, isSwitchType, shortIfName } from './devices';
import { connectorOf, cableProblem, isCopperCable, isFiberCable } from './cables';
import { hwModel, hwOf } from './hardware';

export interface PhyPort {
  speed: number; // Mb/s in use
  duplex: 'full' | 'half';
  aSpeed: boolean; // speed was negotiated
  aDuplex: boolean;
  issue?: 'duplex' | 'cable'; // frames are damaged on this link
  note?: string; // why
  lossEvery?: number; // one frame in N is lost
  rx?: number; // optical receive power in dBm (fibre)
  tx?: number;
}
export interface LinkPhy {
  down?: string; // reason the link cannot come up
  a?: PhyPort;
  b?: PhyPort;
}

/** highest speed of a copper / SFP port in Mb/s */
export function portMax(i: Iface): number {
  if (/^GigabitEthernet/.test(i.name)) return 1000;
  if (/^FastEthernet/.test(i.name)) return 100;
  return i.bandwidthSet ? 1000 : Math.max(10, Math.round(i.bandwidth / 1000));
}

const speedOf = (i: Iface) => (i.speedSetting && i.speedSetting !== 'auto' ? Number(i.speedSetting) : 0);
const duplexOf = (i: Iface): 'full' | 'half' | undefined => (i.duplexSetting === 'full' ? 'full' : i.duplexSetting === 'half' ? 'half' : undefined);

/** light budget of a 1 Gbps fibre link: typical 1000BASE-SX / LX values */
export function opticalPower(l: Link): { tx: number; rx: number; min: number } {
  const mm = l.cable === 'fiber-mm';
  const tx = mm ? -5.5 : -6;
  const km = (l.len ?? 10) / 1000;
  const loss = 1 + km * (mm ? 3.5 : 0.35) + (l.fault === 'dirty' ? 10.5 : 0) + (l.fault === 'damaged' ? 9.5 : 0);
  return { tx, rx: Math.round((tx - loss) * 10) / 10, min: mm ? -17 : -20 };
}

export const COPPER_MAX = 100;
export const FIBER_MAX: Record<string, number> = { 'fiber-mm': 550, 'fiber-sm': 10000, fiber: 10000 };

/** what a cabled Ethernet link negotiates, and what is wrong with it */
export function linkPhy(topo: Topology, l: Link): LinkPhy | null {
  const da = topo.devices[l.a.device];
  const db = topo.devices[l.b.device];
  const ia = da && findIface(da, l.a.iface);
  const ib = db && findIface(db, l.b.iface);
  if (!ia || !ib || ia.kind !== 'eth' || ib.kind !== 'eth') return null;
  const na = `${da.name} ${shortIfName(ia.name)}`;
  const nb = `${db.name} ${shortIfName(ib.name)}`;
  const between = `the cable ${na} - ${nb}`;
  const wrong = cableProblem(topo, l);
  if (wrong) return { down: wrong };
  const fiber = isFiberCable(l.cable);
  const copper = isCopperCable(l.cable);
  if (l.fault === 'broken') return { down: `${between} is broken (no signal)` };
  if (l.fault === 'miswired' && copper) return { down: `${between} has a wrong pinout (the wire pairs are mixed up)` };

  let issue: PhyPort['issue'];
  let note: string | undefined;
  let lossEvery: number | undefined;
  let rx: number | undefined;
  let tx: number | undefined;
  if (copper) {
    const len = l.len ?? 1;
    if (len > 150) return { down: `${between} is ${len} m long: copper Ethernet works up to ${COPPER_MAX} m, the signal is too weak` };
    if (len > COPPER_MAX) [issue, note, lossEvery] = ['cable', `${between} is ${len} m long (limit ${COPPER_MAX} m)`, 5];
    if (l.fault === 'damaged' || l.fault === 'dirty') [issue, note, lossEvery] = ['cable', `${between} is damaged`, 4];
  }
  if (fiber) {
    const p = opticalPower(l);
    [rx, tx] = [p.rx, p.tx];
    const max = FIBER_MAX[l.cable];
    if ((l.len ?? 1) > max) return { down: `${between} is ${l.len} m long: this fibre works up to ${max >= 1000 ? `${max / 1000} km` : `${max} m`} at 1 Gbps` };
    if (p.rx < p.min) return { down: `${between}: the received light (${p.rx} dBm) is below the receiver limit (${p.min} dBm)` };
    if (l.fault === 'dirty' || l.fault === 'damaged') [issue, note, lossEvery] = ['cable', `${between}: weak light, ${p.rx} dBm (${l.fault === 'dirty' ? 'dirty connector' : 'damaged fibre'})`, 4];
  }

  const [sa, sb] = [speedOf(ia), speedOf(ib)];
  // a hub is a shared cable: half duplex only
  const [da0, db0] = [isShared(da.type) ? 'half' : duplexOf(ia), isShared(db.type) ? 'half' : duplexOf(ib)] as ('full' | 'half' | undefined)[];
  const [ma, mb] = [portMax(ia), portMax(ib)];
  if (sa && sb && sa !== sb) return { down: `speed mismatch: ${na} is set to ${sa} Mb/s, ${nb} to ${sb} Mb/s` };
  const want = sa || sb;
  if (want && (want > ma || want > mb)) return { down: `speed mismatch: ${want > ma ? na : nb} cannot run at ${want} Mb/s` };
  const half = da0 === 'half' || db0 === 'half';
  const speed = want || (half ? Math.min(ma, mb, 100) : Math.min(ma, mb));
  // speed AND duplex set by hand: the port stops negotiating, and the other (auto) side falls back to half duplex
  const silentA = !!sa && !!da0;
  const silentB = !!sb && !!db0;
  const pick = (own: 'full' | 'half' | undefined, peer: 'full' | 'half' | undefined, peerSilent: boolean): 'full' | 'half' => own ?? (peerSilent ? (speed <= 100 ? 'half' : 'full') : (peer ?? 'full'));
  const xa = pick(da0, db0, silentB);
  const xb = pick(db0, da0, silentA);
  if (xa !== xb && issue === undefined) [issue, note, lossEvery] = ['duplex', `duplex mismatch: ${na} is ${xa} duplex, ${nb} is ${xb} duplex`, 10];
  const mk = (s: number, d: 'full' | 'half', own: 'full' | 'half' | undefined): PhyPort => ({ speed, duplex: d, aSpeed: !s, aDuplex: !own, issue, note, lossEvery, rx, tx });
  return { a: mk(sa, xa, da0), b: mk(sb, xb, db0) };
}

// ---------------------------------------------------------------------------
// Power over Ethernet
// ---------------------------------------------------------------------------
export interface PoeSpec {
  watts: number; // budget of the switch
  perPort: number; // most a single port can give
}

export function poeSpec(d: Device): PoeSpec | undefined {
  const hw = isSwitchType(d.type) ? hwOf(d) : null;
  return hw ? hwModel(hw.model)?.poe : undefined;
}
/** a port that can supply power: the copper access ports of a PoE switch */
export function isPoePort(d: Device, i: Iface): boolean {
  return !!poeSpec(d) && i.kind === 'eth' && connectorOf(d, i.name) !== 'SFP' && !(hwOf(d)!.model.startsWith('2960-') && /^Gig/.test(i.name));
}

/** what a powered device asks for */
export function pdClass(d: Device): { watts: number; cls: string; name: string } | undefined {
  if (d.type === 'ap') return { watts: 30, cls: '4', name: 'AIR-AP2802I' };
  if (d.type === 'ipphone') return { watts: 6.3, cls: 'n/a', name: d.hw?.model === 'CP-8841' ? 'IP Phone 8841' : 'IP Phone 7960' };
  if (d.type === 'ipcam') return { watts: 15.4, cls: '3', name: 'IP Camera' };
  return undefined;
}

export interface PoePort {
  iface: string;
  admin: 'auto' | 'never' | 'static';
  oper: 'on' | 'off' | 'power-deny';
  watts: number;
  device?: string;
  name: string;
  cls: string;
}

/** PoE state of every power port of a switch (first come, first served until the budget is used) */
export function poePorts(topo: Topology, d: Device): PoePort[] {
  const spec = poeSpec(d);
  if (!spec) return [];
  let left = d.hw?.off ? 0 : spec.watts;
  return d.interfaces
    .filter((i) => isPoePort(d, i))
    .map((i) => {
      const admin = i.powerInline ?? 'auto';
      const out: PoePort = { iface: i.name, admin, oper: 'off', watts: 0, name: 'n/a', cls: 'n/a' };
      if (admin === 'never' || i.shutdown || d.hw?.off) return out;
      const l = topo.links.find((x) => (x.a.device === d.id && x.a.iface === i.name) || (x.b.device === d.id && x.b.iface === i.name));
      if (!l || !isCopperCable(l.cable) || l.fault === 'broken' || l.fault === 'miswired' || (l.len ?? 1) > 150) return out;
      const pd = topo.devices[l.a.device === d.id ? l.b.device : l.a.device];
      const cls = pd?.poePowered ? pdClass(pd) : undefined;
      if (!pd || !cls) return out;
      const watts = Math.min(cls.watts, spec.perPort);
      if (watts > left) return { ...out, oper: 'power-deny', name: cls.name, cls: cls.cls, device: pd.id };
      left -= watts;
      return { iface: i.name, admin, oper: 'on', watts, device: pd.id, name: cls.name, cls: cls.cls };
    });
}

/** devices that have no power: switched off, or waiting for PoE that no switch port gives */
export function unpowered(topo: Topology): Set<string> {
  const off = new Set<string>();
  const waiting: string[] = [];
  for (const d of Object.values(topo.devices)) {
    if (d.hw?.off || d.runtime.rom || (topo.live && d.runtime.startsAt !== undefined)) off.add(d.id); // in ROMMON and during the start no IOS runs: the ports are dead
    else if (d.poePowered && pdClass(d)) waiting.push(d.id);
  }
  if (waiting.length) {
    const fed = new Set<string>();
    for (const d of Object.values(topo.devices)) if (poeSpec(d)) for (const p of poePorts(topo, d)) if (p.oper === 'on' && p.device) fed.add(p.device);
    for (const id of waiting) if (!fed.has(id)) off.add(id);
  }
  return off;
}
