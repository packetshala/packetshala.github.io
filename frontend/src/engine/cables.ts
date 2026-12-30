// Cable types and the physical rules PacketShala applies to them:
//  - straight-through vs crossover (MDI / MDI-X, Auto-MDIX)
//  - fibre only on SFP ports
//  - serial DCE / DTE ends and the clock rate on the DCE end (default 2000000 like Packet Tracer)
//  - console / USB-console cables from a PC to a router or switch management port
import type { CableType, Device, Iface, Link, Topology } from './types';
import { findIface, isHostType, isIosDevice, isShared, isSwitchType, passes } from './devices';
import { hwOf, hwModel, portSpec } from './hardware';
import { kindOf } from './thingkinds';

export interface CableInfo {
  id: CableType | 'auto';
  label: string;
  short: string;
  help: string;
}

/** Cable choices in the order shown in the simulator. */
export const CABLE_CHOICES: CableInfo[] = [
  { id: 'auto', label: 'Automatically choose connection type', short: 'Auto', help: 'PacketShala picks free matching ports and the correct cable (straight, crossover, fibre or serial).' },
  { id: 'console', label: 'Console (rollover)', short: 'Console', help: 'PC RS-232 port -> router/switch Console port. Then use the PC\'s Terminal tab to reach the CLI (like PuTTY at 9600 baud).' },
  { id: 'usb-console', label: 'USB console', short: 'USB', help: 'PC USB -> USB console (mini-B) port of newer routers and switches (ISR G2 and later, 2960-X, 3650, Catalyst 9000).' },
  { id: 'copper-straight', label: 'Copper straight-through', short: 'Straight', help: 'Different device kinds: PC/router <-> switch, AP <-> switch.' },
  { id: 'copper-cross', label: 'Copper crossover', short: 'Cross', help: 'Same device kinds: PC <-> PC, switch <-> switch, router <-> router, PC <-> router.' },
  { id: 'fiber-sm', label: 'Fibre single-mode', short: 'Fibre SM', help: 'Long distances (km). Needs SFP ports on both ends.' },
  { id: 'fiber-mm', label: 'Fibre multi-mode', short: 'Fibre MM', help: 'Short distances inside a building (up to ~550 m at 1 Gbps). Needs SFP ports on both ends.' },
  { id: 'serial-dce', label: 'Serial DCE', short: 'Serial DCE', help: 'Serial WAN cable. The FIRST device you click gets the DCE end, which provides the clock (default 2000000 bps; set your own with "clock rate 64000").' },
  { id: 'serial-dte', label: 'Serial DTE', short: 'Serial DTE', help: 'Serial WAN cable. The first device you click gets the DTE end; the SECOND device is DCE and provides the clock (default 2000000 bps, or "clock rate").' },
  { id: 'phone', label: 'Phone line', short: 'Phone', help: 'Modem, DSL modem or analog phone -> modem port of a WAN cloud. Dial-up needs a modem card (WIC-1AM in a router, modem card in a PC).' },
  { id: 'coax', label: 'Coaxial', short: 'Coax', help: 'TV cable: cable modem, TV or splitter -> coaxial port of a WAN cloud.' },
  { id: 'iot', label: 'IoT cable', short: 'IoT', help: 'A pin of a board (MCU, SBC) -> the pin D0 of a smart thing, sensor, LED or motor.' },
  { id: 'octal', label: 'Octal (terminal server)', short: 'Octal', help: 'Async port of a router with an HWIC-8A -> console port of another device. Then "telnet ROUTER 2003" opens this console from far away.' },
];

export const CONSOLE_PORTS: Record<'console' | 'usb-console', { host: string; device: string }> = {
  console: { host: 'RS-232', device: 'Console' },
  'usb-console': { host: 'USB', device: 'USB Console' },
};

export const isConsoleCable = (c: CableType) => c === 'console' || c === 'usb-console' || c === 'octal';
export const isSerialCable = (c: CableType) => c === 'serial' || c === 'serial-dce' || c === 'serial-dte';
export const isFiberCable = (c: CableType) => c === 'fiber' || c === 'fiber-sm' || c === 'fiber-mm';
export const isCopperCable = (c: CableType) => c === 'copper-straight' || c === 'copper-cross';

const LEGACY_FE_ROUTERS = new Set(['2621XM', '1841', '2811']);

/** RJ-45, SFP or 'any' (carrier clouds accept anything). */
export function connectorOf(d: Device, ifName: string): 'RJ-45' | 'SFP' | 'serial' | 'any' | 'pin' {
  if (findIface(d, ifName)?.kind === 'pin') return 'pin';
  if (d.type === 'cloud' || d.type === 'internet') return 'any';
  const sp = portSpec(d, ifName);
  if (sp) return sp.kind === 'serial' ? 'serial' : sp.connector === 'SFP' ? 'SFP' : 'RJ-45';
  const i = findIface(d, ifName);
  return i?.kind === 'serial' ? 'serial' : 'RJ-45';
}

/** MDI (host-like) or MDI-X (switch-like) side of a copper port. */
function mdiSide(d: Device, i: Iface): 'mdi' | 'mdix' | null {
  if (d.type === 'cloud' || d.type === 'internet') return null;
  if (isSwitchType(d.type)) return 'mdix';
  if (d.type === 'wrouter') return i.name === 'Internet' ? 'mdi' : 'mdix';
  if (isShared(d.type) || d.type === 'bridge' || (d.type === 'ipphone' && i.name === 'PC')) return 'mdix';
  return 'mdi';
}

/** Can this port fix a wrong straight/crossover cable by itself (Auto-MDIX)? */
export function autoMdix(d: Device): boolean {
  if (isHostType(d.type) || passes(d.type)) return d.type === 'sniffer';
  const hw = hwOf(d);
  if (hw && d.type === 'router') return !LEGACY_FE_ROUTERS.has(hw.model);
  if (hw && d.type === 'switch') return hw.model !== '2950T-24';
  return true; // L3 switches, firewall, AP, wireless router
}

export function correctCopper(da: Device, ia: Iface, db: Device, ib: Iface): 'copper-straight' | 'copper-cross' | null {
  const a = mdiSide(da, ia);
  const b = mdiSide(db, ib);
  if (!a || !b) return null;
  return a === b ? 'copper-cross' : 'copper-straight';
}

/** Why a cabled link stays physically down (null = cable is fine). */
export function cableProblem(topo: Topology, l: Link): string | null {
  if (!isCopperCable(l.cable)) return null;
  const da = topo.devices[l.a.device];
  const db = topo.devices[l.b.device];
  const ia = da && findIface(da, l.a.iface);
  const ib = db && findIface(db, l.b.iface);
  if (!da || !db || !ia || !ib) return null;
  const want = correctCopper(da, ia, db, ib);
  if (!want || want === l.cable) return null;
  if (autoMdix(da) || autoMdix(db)) return null;
  return `wrong cable type: ${da.name} <-> ${db.name} needs a ${want === 'copper-cross' ? 'crossover' : 'straight-through'} cable (neither end supports Auto-MDIX)`;
}

/** The DCE end of a serial link (undefined for legacy links without a DCE end). */
export function dceEnd(l: Link): { device: string; iface: string } | undefined {
  if (!l.dce) return undefined;
  return l.a.device === l.dce ? l.a : l.b.device === l.dce ? l.b : undefined;
}

/**
 * Clock a DCE serial interface provides when no "clock rate" is configured.
 * Packet Tracer and ISR routers with IOS 12.4 / 15 use 2000000 bps, so a DCE end
 * without "clock rate" still clocks the line and the link comes up.
 */
export const DEFAULT_CLOCK_RATE = 2000000;

/** 'DCE' / 'DTE' for a cabled serial interface, 'none' without a cable, undefined for an old link without a DCE end. */
export function serialRole(topo: Topology, deviceId: string, ifName: string): 'DCE' | 'DTE' | 'none' | undefined {
  const l = topo.links.find((x) => (x.a.device === deviceId && x.a.iface === ifName) || (x.b.device === deviceId && x.b.iface === ifName));
  if (!l) return 'none';
  const dce = dceEnd(l);
  if (!dce) return undefined;
  return dce.device === deviceId && dce.iface === ifName ? 'DCE' : 'DTE';
}

export function hasConsolePort(d: Device, cable: 'console' | 'usb-console'): boolean {
  if (!isIosDevice(d)) return false;
  if (cable === 'console') return true;
  const hw = hwOf(d);
  const m = hw && hwModel(hw.model);
  return !!m?.mgmt.some((x) => x.startsWith('USB Console'));
}

/** Validate a new connection. Returns an error text or null. */
export function validateConnection(topo: Topology, a: string, ai: string, b: string, bi: string, cable: CableType): string | null {
  const da = topo.devices[a];
  const db = topo.devices[b];
  if (!da || !db) return 'Device not found';
  if (a === b) return 'Cannot connect a device to itself';
  const used = (d: string, i: string) => topo.links.some((l) => (l.a.device === d && l.a.iface === i) || (l.b.device === d && l.b.iface === i));
  if (cable === 'octal') {
    const [ts, port, dev] = da.interfaces.some((i) => i.kind === 'async') && findIface(da, ai) ? [da, ai, db] : [db, bi, da];
    const p = findIface(ts, port);
    if (p?.kind !== 'async') return 'An octal cable starts at an async port of a router with an HWIC-8A card (Physical tab).';
    if (!hasConsolePort(dev, 'console')) return `${dev.name} has no console port.`;
    if (used(ts.id, p.name)) return `${ts.name} ${p.name} is already used.`;
    if (used(dev.id, 'Console')) return `${dev.name} Console port is already connected.`;
    return null;
  }
  if (isConsoleCable(cable)) {
    const c = cable as 'console' | 'usb-console';
    const host = isHostType(da.type) ? da : db;
    const dev = host === da ? db : da;
    if (!(host.type === 'pc' || host.type === 'laptop')) return 'A console cable goes from a PC or laptop to a router, switch or firewall.';
    if (!hasConsolePort(dev, c)) return c === 'usb-console' ? `${dev.name} (${dev.model}) has no USB console port - use the RJ-45 Console cable.` : `${dev.name} has no console port.`;
    if (used(host.id, CONSOLE_PORTS[c].host)) return `${host.name} ${CONSOLE_PORTS[c].host} is already used.`;
    if (used(dev.id, CONSOLE_PORTS[c].device)) return `${dev.name} ${CONSOLE_PORTS[c].device} port is already connected.`;
    return null;
  }
  const ia = findIface(da, ai);
  const ib = findIface(db, bi);
  if (!ia || !ib) return 'Interface not found';
  if (used(a, ia.name)) return `${da.name} ${ia.name} is already connected`;
  if (used(b, ib.name)) return `${db.name} ${ib.name} is already connected`;
  const sa = ia.kind === 'serial';
  const sb = ib.kind === 'serial';
  if (isSerialCable(cable)) {
    if (!sa || !sb) return 'A serial cable connects two serial interfaces (add a serial module such as HWIC-2T or NIM-2T in the Physical tab).';
    return null;
  }
  if (sa || sb) return 'Serial interfaces need a serial DCE/DTE cable.';
  if (ia.kind === 'pin' || ib.kind === 'pin' || cable === 'iot') {
    if (ia.kind !== 'pin' || ib.kind !== 'pin') return 'An IoT cable goes from a pin of a board (D0 to D5, A0 to A3) to the pin D0 of a thing.';
    if (!da.board === !db.board) return 'One end of an IoT cable is a board (MCU or SBC), the other end a thing.';
    return cable === 'iot' ? null : 'These pins need an IoT cable.';
  }
  const need = (k: string) => (k === 'modem' ? 'phone' : k === 'coax' ? 'coax' : undefined);
  const [na, nb] = [need(ia.kind), need(ib.kind)];
  if (na || nb || cable === 'phone' || cable === 'coax') {
    if (na && na === nb && na === cable) return null;
    return na && na === nb ? `These ports need a ${na === 'phone' ? 'phone line' : 'coaxial cable'}.` : cable === 'phone' ? 'A phone line connects two phone ports (modem card, DSL modem, analog phone, Home VoIP, or Modem0/Modem1 of a WAN cloud).' : cable === 'coax' ? 'A coaxial cable connects a cable modem, TV or splitter and a coaxial port of a WAN cloud.' : 'One of these ports is a phone or coaxial port, it does not fit the other one.';
  }
  if (ia.kind !== 'eth' || ib.kind !== 'eth') return 'These ports cannot take a cable.';
  if (isFiberCable(cable)) {
    for (const [d, i] of [
      [da, ia],
      [db, ib],
    ] as const) {
      const c = connectorOf(d, i.name);
      if (c !== 'SFP' && c !== 'any') return `${d.name} ${i.name} is an RJ-45 copper port. Fibre needs an SFP port (for example the uplinks Gi0/1-2 of a 3560 or Gi1/1/x of a 3650/9300, or an HWIC-1GE-SFP module).`;
    }
  }
  return null;
}

/** Pick ports and a cable automatically ("Automatically choose connection type"). */
export function autoConnection(topo: Topology, a: string, b: string): { ai: string; bi: string; cable: CableType } | { error: string } {
  const da = topo.devices[a];
  const db = topo.devices[b];
  if (!da || !db) return { error: 'Device not found' };
  if (a === b) return { error: 'Cannot connect a device to itself' };
  const used = new Set(topo.links.flatMap((l) => [`${l.a.device}|${l.a.iface}`, `${l.b.device}|${l.b.iface}`]));
  const free = (d: Device, kind: Iface['kind']) => d.interfaces.filter((i) => i.kind === kind && !used.has(`${d.id}|${i.name}`) && !i.channelGroup);
  // a PC goes into the PC port of an IP phone, everything else into its switch port
  const forPhone = (d: Device, other: Device, list: Iface[]) => (d.type !== 'ipphone' ? list : list.filter((i) => i.name === (isHostType(other.type) && other.type !== 'ipphone' ? 'PC' : 'Switch')));
  const ea = forPhone(da, db, free(da, 'eth'));
  const eb = forPhone(db, da, free(db, 'eth'));
  if (ea.length && eb.length) {
    // prefer SFP-SFP pairs for fibre, else copper ports
    const sfpA = ea.find((i) => connectorOf(da, i.name) === 'SFP');
    const sfpB = eb.find((i) => connectorOf(db, i.name) === 'SFP');
    const cuA = ea.find((i) => connectorOf(da, i.name) !== 'SFP') ?? ea[0];
    const cuB = eb.find((i) => connectorOf(db, i.name) !== 'SFP') ?? eb[0];
    const bothCopperFree = connectorOf(da, cuA.name) !== 'SFP' && connectorOf(db, cuB.name) !== 'SFP';
    if (!bothCopperFree && sfpA && sfpB) return { ai: sfpA.name, bi: sfpB.name, cable: 'fiber-mm' };
    const want = correctCopper(da, cuA, db, cuB) ?? 'copper-straight';
    return { ai: cuA.name, bi: cuB.name, cable: want };
  }
  if (!!da.board !== !!db.board && (da.thing || db.thing)) {
    // sensors with values go to an analog pin
    const [bd, th] = da.board ? [da, db] : [db, da];
    const pins = free(bd, 'pin');
    const p = pins.find((i) => i.name.startsWith(kindOf(th)?.io === 'ain' ? 'A' : 'D')) ?? pins[0];
    if (p && free(th, 'pin').length) return bd === da ? { ai: p.name, bi: 'D0', cable: 'iot' } : { ai: 'D0', bi: p.name, cable: 'iot' };
  }
  const sa = free(da, 'serial');
  const sb = free(db, 'serial');
  if (sa.length && sb.length) return { ai: sa[0].name, bi: sb[0].name, cable: 'serial-dce' };
  for (const [k, cable] of [['modem', 'phone'], ['coax', 'coax']] as const) {
    const [x, y] = [free(da, k), free(db, k)];
    if (x.length && y.length) return { ai: x[0].name, bi: y[0].name, cable };
  }
  return { error: `No free matching ports between ${da.name} and ${db.name}. Free a port, add a module in the Physical tab, or choose a cable type yourself.` };
}

/** Link record for a new connection (fills DCE end and console port names). */
export function makeLink(id: string, a: string, ai: string, b: string, bi: string, cable: CableType, topo: Topology): Link {
  if (cable === 'octal') {
    const first = findIface(topo.devices[a], ai)?.kind === 'async';
    return { id, a: { device: first ? a : b, iface: first ? ai : bi }, b: { device: first ? b : a, iface: 'Console' }, cable };
  }
  if (isConsoleCable(cable)) {
    const c = cable as 'console' | 'usb-console';
    const hostFirst = isHostType(topo.devices[a].type);
    const host = hostFirst ? a : b;
    const dev = hostFirst ? b : a;
    return { id, a: { device: host, iface: CONSOLE_PORTS[c].host }, b: { device: dev, iface: CONSOLE_PORTS[c].device }, cable };
  }
  const ia = findIface(topo.devices[a], ai)!;
  const ib = findIface(topo.devices[b], bi)!;
  const l: Link = { id, a: { device: a, iface: ia.name }, b: { device: b, iface: ib.name }, cable };
  if (cable === 'serial-dce') l.dce = a;
  if (cable === 'serial-dte') l.dce = b;
  return l;
}

/** Router/switch reached by a PC's console cable. */
export function consoleTarget(topo: Topology, hostId: string): { device: Device; cable: CableType } | null {
  const l = topo.links.find((x) => isConsoleCable(x.cable) && x.cable !== 'octal' && x.a.device === hostId);
  const d = l && topo.devices[l.b.device];
  return l && d ? { device: d, cable: l.cable } : null;
}

/** terminal server: line number of an async port, and the device behind it ("telnet ROUTER 2003" opens line 3) */
export const ttyOf = (d: Device): { no: number; iface: Iface }[] => d.interfaces.filter((i) => i.kind === 'async').map((iface, k) => ({ no: 3 + k, iface }));
export function behindTty(topo: Topology, d: Device, no: number): Device | undefined {
  const p = ttyOf(d).find((x) => x.no === no);
  const l = p && topo.links.find((x) => x.cable === 'octal' && x.a.device === d.id && x.a.iface === p.iface.name);
  return l && topo.devices[l.b.device];
}
