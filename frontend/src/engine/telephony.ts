// IP phones. A router with "telephony-service" (Cisco Call Manager Express) is the call manager:
// a phone gets its address and option 150 from DHCP, loads its file with TFTP, registers with
// SCCP (TCP 2000) and gets a number (ephone-dn). Only signalling and reachability are simulated,
// there is no sound.
import type { Device, Iface, SimStep, TelCfg, Topology } from './types';
import { getState, isUp } from './compute';
import { appRequest } from './sim';
import { dhcpRenew } from './services';

export const emptyTel = (): TelCfg => ({ maxPhones: 0, maxDn: 0, dns: [], phones: [], peers: [] });
export const telOf = (d: Device): TelCfg => (d.ios!.tel = d.ios!.tel || emptyTel());
export const voiceIf = (d: Device): Iface => (d.type === 'ipphone' ? d.interfaces.find((i) => i.kind === 'vlan')! : d.interfaces.find((i) => i.ip) ?? d.interfaces[0]);
/** a desk phone, or a PC with a phone program (IP Communicator) */
export const isPhone = (d: Device): boolean => d.type === 'ipphone' || !!d.host?.soft?.on;
const managerOf = (d: Device) => d.host?.soft?.tftp || d.host?.tftp;
export const phoneMac = (d: Device) => voiceIf(d).mac;
export const phoneType = (d: Device) => (d.type === 'homevoip' ? 'ata' : d.type !== 'ipphone' ? 'CIPC' : d.hw?.model === 'CP-8841' ? '8841' : '7960');

/** what an analog phone hangs on: a Home VoIP adapter, or a modem port of the phone network */
export function lineOf(topo: Topology, d: Device): { dev: Device; port: string; number?: string } | undefined {
  const st = getState(topo);
  if (!isUp(st, d.id, 'Phone0')) return undefined;
  const l = topo.links.find((x) => [x.a, x.b].some((e) => e.device === d.id && e.iface === 'Phone0'));
  const e = l && (l.a.device === d.id ? l.b : l.a);
  const dev = e && topo.devices[e.device];
  if (!dev || (dev.type !== 'homevoip' && dev.type !== 'cloud')) return undefined;
  return { dev, port: e.iface, number: dev.type === 'cloud' ? dev.cloud?.phones[e.iface] : undefined };
}
/** a call over the old phone network: only the number counts */
export function dialAnalog(topo: Topology, fromId: string, number: string): CallResult {
  const no = (reason: string): CallResult => ({ ok: false, reason, steps: [] });
  const me = lineOf(topo, topo.devices[fromId]);
  if (!me) return no('no dial tone: the phone line is not connected');
  if (!me.number) return no(`the provider has given no number to ${me.port} (Config of ${me.dev.name}, Phone numbers)`);
  if (number === me.number) return no('That is the number of this phone.');
  const to = Object.values(topo.devices).find((x) => x.type === 'analogphone' && x.id !== fromId && lineOf(topo, x)?.dev === me.dev && lineOf(topo, x)?.number === number);
  if (!to) return no(`no phone has the number ${number}`);
  if (to.runtime.call) return no(`${number} is busy`);
  topo.devices[fromId].runtime.call = { with: to.id, num: number, state: 'calling' };
  to.runtime.call = { with: fromId, num: me.number, state: 'ringing' };
  return { ok: true, to, steps: [] };
}

export interface PhoneReg {
  registered: boolean;
  reason?: string; // why it is not registered, or why it has no number
  hint?: string;
  number?: string;
  name?: string;
  router?: Device;
  ephone?: number;
  dn?: number;
  auto?: boolean; // no "ephone" with its MAC address yet: number from "auto assign"
}

const cache = new WeakMap<Topology, { rev: number; map: Map<string, PhoneReg> }>();

/** the registration of every phone */
export function phoneRegs(topo: Topology): Map<string, PhoneReg> {
  const c = cache.get(topo);
  if (c && c.rev === topo.rev) return c.map;
  const map = new Map<string, PhoneReg>();
  const phones = Object.values(topo.devices).filter(isPhone);
  const waiting: { d: Device; router: Device }[] = [];
  const count = new Map<string, number>();
  for (const d of phones) {
    const r = reach(topo, d);
    if (!r.router) {
      map.set(d.id, { registered: false, reason: r.reason, hint: r.hint });
      continue;
    }
    const tel = r.router.ios!.tel!;
    const e = tel.phones.find((p) => p.mac === phoneMac(d));
    if (!e) {
      waiting.push({ d, router: r.router });
      continue;
    }
    count.set(r.router.id, (count.get(r.router.id) ?? 0) + 1);
    const b = [...e.buttons].sort((x, y) => x[0] - y[0])[0];
    const dn = b && tel.dns.find((x) => x.id === b[1]);
    map.set(d.id, {
      registered: true,
      router: r.router,
      ephone: e.id,
      dn: dn?.id,
      number: dn?.number,
      name: dn?.name,
      ...(dn?.number ? {} : { reason: !b ? `ephone ${e.id} has no button` : `ephone-dn ${b[1]} has no number`, hint: !b ? 'button 1:1' : `ephone-dn ${b[1]}, then number 1001` }),
    });
  }
  for (const { d, router } of waiting) {
    const tel = router.ios!.tel!;
    const n = (count.get(router.id) ?? 0) + 1;
    if (n > tel.maxPhones) {
      map.set(d.id, { registered: false, reason: `${router.name} accepts only ${tel.maxPhones} phones (max-ephones ${tel.maxPhones})`, hint: `telephony-service, then max-ephones ${n}` });
      continue;
    }
    count.set(router.id, n);
    const used = new Set([...tel.phones.flatMap((p) => p.buttons.map((b) => b[1])), ...[...map.values()].filter((r) => r.router === router && r.dn).map((r) => r.dn!)]);
    const dn = tel.auto && tel.dns.filter((x) => x.id >= tel.auto![0] && x.id <= tel.auto![1] && !used.has(x.id)).sort((a, b) => a.id - b.id)[0];
    const ids = new Set([...tel.phones.map((p) => p.id), ...[...map.values()].filter((r) => r.router === router).map((r) => r.ephone)]);
    let id = 1;
    while (ids.has(id)) id++;
    map.set(d.id, {
      registered: true,
      router,
      ephone: id,
      auto: true,
      dn: dn ? dn.id : undefined,
      number: dn ? dn.number : undefined,
      name: dn ? dn.name : undefined,
      ...(dn && dn.number ? {} : { reason: !tel.auto ? `${router.name} does not know which number this phone gets` : dn ? `ephone-dn ${dn.id} has no number` : `no free ephone-dn in ${tel.auto[0]} to ${tel.auto[1]}`, hint: !tel.auto ? 'telephony-service, then auto assign 1 to 5 (or an ephone with mac-address and button 1:1)' : dn ? `ephone-dn ${dn.id}, then number 1001` : 'create one more ephone-dn' }),
    });
  }
  cache.set(topo, { rev: topo.rev, map });
  return map;
}

/** can the phone reach a call manager? */
function reach(topo: Topology, d: Device): { router?: Device; reason?: string; hint?: string } {
  const st = getState(topo);
  const v = voiceIf(d);
  const soft = d.type !== 'ipphone';
  if (st.off.has(d.id)) return { reason: 'the phone has no power', hint: 'connect it to a PoE switch or give it a power adapter' };
  if (!isUp(st, d.id, v.name)) return { reason: 'the phone has no link to a switch', hint: 'connect its SWITCH port' };
  const vlan = st.voice.get(d.id);
  if (soft && !v.ip) return { reason: 'the PC has no IP address' };
  if (!v.ip) return { reason: `no IP address from DHCP${vlan ? ` in voice VLAN ${vlan}` : ''}`, hint: vlan ? undefined : 'the switch port has no "switchport voice vlan", so the phone asks in the access VLAN' };
  const tftp = managerOf(d);
  if (!tftp) return { reason: 'DHCP gave no address of a call manager', hint: 'ip dhcp pool, then option 150 ip <address of the router>' };
  const f = appRequest(topo, d.id, tftp, 'udp', 69, 'TFTP', { commit: false });
  if (!f.ok || !f.device) return { reason: `the call manager ${tftp} does not answer (TFTP): ${f.reason}`, hint: 'telephony-service on the router with this address' };
  const tel = f.device.ios?.tel;
  if (!tel?.on) return { reason: `${f.device.name} (${tftp}) is not a call manager`, hint: 'telephony-service' };
  if (!tel.source) return { reason: `${f.device.name} does not say at which address it accepts phones`, hint: 'telephony-service, then ip source-address <address> port 2000' };
  const s = appRequest(topo, d.id, tel.source, 'tcp', tel.port ?? 2000, 'SCCP', { commit: false });
  if (!s.ok) return { reason: `no connection to the call manager ${tel.source} (TCP ${tel.port ?? 2000}): ${s.reason}` };
  if (s.device !== f.device) return { reason: `ip source-address ${tel.source} is not an address of ${f.device.name}` };
  return { router: f.device };
}

const booted = new WeakMap<Topology, number>();

/**
 * What phones do without being asked: get an address when they are connected or their voice VLAN
 * changes, then register. A phone that got its number from "auto assign" is written into the
 * configuration of the router, as Cisco IOS does.
 */
export function bootPhones(topo: Topology): void {
  if (booted.get(topo) === topo.rev) return;
  const phones = Object.values(topo.devices).filter((d) => isPhone(d) && d.host);
  if (!phones.length) return;
  for (const p of phones) {
    if (!p.host!.dhcp || (p.type !== 'ipphone' && p.type !== 'homevoip')) continue;
    const st = getState(topo);
    const v = voiceIf(p);
    if (!isUp(st, p.id, v.name)) {
      if (!v.ip) continue;
      v.ip = v.mask = p.host!.gateway = p.host!.tftp = undefined;
      topo.rev++;
      continue;
    }
    const vlan = st.voice.get(p.id) ?? 0;
    if (v.ip && p.host!.tftp && p.host!.vlan === vlan) continue;
    if (v.ip && p.host!.vlan === vlan && !Object.values(topo.devices).some((d) => d.ios?.dhcpPools.some((x) => x.tftp) || d.services?.dhcp.pools.some((x) => x.tftp))) continue;
    p.host!.vlan = vlan;
    dhcpRenew(topo, p.id);
  }
  let wrote = false;
  for (const [id, r] of phoneRegs(topo)) {
    if (!r.auto || !r.dn) continue;
    const tel = telOf(r.router!);
    tel.phones.push({ id: r.ephone!, mac: phoneMac(topo.devices[id]), type: phoneType(topo.devices[id]), buttons: [[1, r.dn]] });
    wrote = true;
  }
  if (wrote) topo.rev++;
  // a call ends when one of the two phones is gone
  for (const p of phones) {
    const c = p.runtime.call;
    const o = c && topo.devices[c.with];
    if (c && (o?.runtime.call?.with !== p.id || !phoneRegs(topo).get(p.id)?.registered || !phoneRegs(topo).get(c.with)?.registered)) {
      delete p.runtime.call;
      if (o?.runtime.call?.with === p.id) delete o.runtime.call;
    }
  }
  booted.set(topo, topo.rev);
}

// ---------------------------------------------------------------------------
// calls
// ---------------------------------------------------------------------------
export interface CallResult {
  ok: boolean;
  reason?: string;
  to?: Device;
  steps: SimStep[];
  audio?: string; // why there would be no sound
}

/** does a destination-pattern match a dialled number? "." = one digit, "T" = any more digits */
export function matchPattern(pattern: string, number: string): boolean {
  if (!/^\+?[0-9A-D*#.[\]\-,%()?+T]+$/i.test(pattern)) return false;
  try {
    return new RegExp(`^${pattern.replace(/^\+/, '\\+').replace(/\*/g, '\\*').replace(/T$/i, '\\d*')}$`).test(number);
  } catch {
    return false;
  }
}

/** find the phone with a number, starting at the call manager of the caller */
function route(topo: Topology, cme: Device, number: string, steps: SimStep[], depth = 0): { to?: Device; reason?: string } {
  const tel = cme.ios!.tel!;
  const regs = phoneRegs(topo);
  const dn = tel.dns.find((x) => x.number === number);
  if (dn) {
    const hit = [...regs].find(([, r]) => r.router === cme && r.registered && (r.dn === dn.id || tel.phones.find((p) => p.id === r.ephone)?.buttons.some((b) => b[1] === dn.id)));
    return hit ? { to: topo.devices[hit[0]] } : { reason: `no registered phone has the number ${number} (ephone-dn ${dn.id} on ${cme.name})` };
  }
  const peers = tel.peers.filter((p) => p.pattern && matchPattern(p.pattern, number)).sort((a, b) => b.pattern!.replace(/[.T]/gi, '').length - a.pattern!.replace(/[.T]/gi, '').length);
  if (!peers.length) return { reason: `${cme.name} knows no number ${number}: no ephone-dn and no dial-peer matches` };
  if (depth > 3) return { reason: 'the dial peers send the call in a circle' };
  const p = peers[0];
  if (!p.target) return { reason: `dial-peer ${p.id} on ${cme.name} has no session target` };
  const r = appRequest(topo, cme.id, p.target, 'tcp', 1720, 'H.323');
  steps.push(...r.steps);
  if (!r.ok || !r.device) return { reason: `dial-peer ${p.id} on ${cme.name}: ${p.target} cannot be reached: ${r.reason}` };
  if (!r.device.ios?.tel?.on) return { reason: `${r.device.name} (${p.target}) is not a call manager` };
  return route(topo, r.device, number, steps, depth + 1);
}

/** try a call; changes nothing on the phones */
export function dial(topo: Topology, fromId: string, number: string): CallResult {
  const steps: SimStep[] = [];
  const no = (reason: string): CallResult => ({ ok: false, reason, steps });
  const from = topo.devices[fromId];
  const reg = phoneRegs(topo).get(fromId);
  if (!reg?.registered || !reg.router) return no(`${from.name} is not registered: ${reg?.reason ?? 'no call manager'}`);
  if (!reg.number) return no(`${from.name} has no number: ${reg.reason}`);
  if (number === reg.number) return no('That is the number of this phone.');
  const tel = reg.router.ios!.tel!;
  steps.push(...appRequest(topo, fromId, tel.source!, 'tcp', tel.port ?? 2000, 'SCCP').steps);
  const r = route(topo, reg.router, number, steps);
  if (!r.to) return no(r.reason!);
  const far = phoneRegs(topo).get(r.to.id)!;
  steps.push(...appRequest(topo, far.router!.id, voiceIf(r.to).ip!, 'tcp', 2000, 'SCCP', { source: far.router!.ios!.tel!.source }).steps);
  // the voice packets go directly between the two phones
  const a = appRequest(topo, fromId, voiceIf(r.to).ip!, 'udp', 16384, 'RTP');
  steps.push(...a.steps);
  return { ok: true, to: r.to, steps, audio: a.ok ? undefined : a.reason };
}

export function placeCall(topo: Topology, fromId: string, number: string): CallResult {
  const r = dial(topo, fromId, number);
  if (!r.ok || !r.to) return r;
  if (r.to.runtime.call) return { ...r, ok: false, reason: `${number} is busy` };
  const me = phoneRegs(topo).get(fromId)!;
  topo.devices[fromId].runtime.call = { with: r.to.id, num: number, state: 'calling', audio: r.audio };
  r.to.runtime.call = { with: fromId, num: me.number!, name: me.name, state: 'ringing', audio: r.audio };
  return r;
}

export function answerCall(topo: Topology, id: string) {
  const c = topo.devices[id].runtime.call;
  const o = c && topo.devices[c.with]?.runtime.call;
  if (!c || !o || c.state !== 'ringing') return;
  c.state = o.state = 'talking';
}

export function endCall(topo: Topology, id: string) {
  const c = topo.devices[id].runtime.call;
  if (!c) return;
  if (topo.devices[c.with]) delete topo.devices[c.with].runtime.call;
  delete topo.devices[id].runtime.call;
}
