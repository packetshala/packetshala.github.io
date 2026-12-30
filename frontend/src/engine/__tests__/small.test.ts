import { describe, expect, it } from 'vitest';
import { createDevice, emptyTopology } from '../devices';
import { autoConnection, makeLink, validateConnection } from '../cables';
import { getState } from '../compute';
import { ping } from '../sim';
import { answerCall, bootPhones, dial, dialAnalog, lineOf, phoneRegs } from '../telephony';
import { cloudOf, tvSignal } from '../wan';
import { Session } from '../cli/session';
import { sniffHint } from '../sniff';
import type { DeviceType, Topology } from '../types';

const T = () => emptyTopology();
const add = (t: Topology, type: DeviceType, name: string) => ((t.devices[name] = createDevice(t, type, { id: name, name })), t.devices[name]);
function wire(t: Topology, a: string, b: string, ai?: string, bi?: string) {
  const c = autoConnection(t, a, b);
  if ('error' in c) throw new Error(c.error);
  const [x, y] = [ai ?? c.ai, bi ?? c.bi];
  expect(validateConnection(t, a, x, b, y, c.cable)).toBeNull();
  t.links.push(makeLink(`l${t.links.length}`, a, x, b, y, c.cable, t));
  t.rev++;
  return t.links[t.links.length - 1];
}
function host(t: Topology, type: DeviceType, name: string, ip: string) {
  const d = add(t, type, name);
  Object.assign(d.interfaces[0], { ip, mask: '255.255.255.0' });
  return d;
}

describe('repeater, bridge and sniffer box', () => {
  it('a repeater makes 180 m of copper work, 90 m on each side', () => {
    const t = T();
    host(t, 'pc', 'A', '10.0.0.1');
    host(t, 'pc', 'B', '10.0.0.2');
    const direct = wire(t, 'A', 'B');
    direct.len = 180;
    t.rev++;
    expect(ping(t, 'A', '10.0.0.2').ok).toBe(false);
    t.links = [];
    add(t, 'repeater', 'R');
    wire(t, 'A', 'R').len = 90;
    wire(t, 'R', 'B').len = 90;
    t.rev++;
    const r = ping(t, 'A', '10.0.0.2');
    expect(r.ok).toBe(true);
    expect(r.steps.some((s) => /Repeater makes the signal fresh/.test(s.text))).toBe(true);
    expect(getState(t).phy.get('A|FastEthernet0')?.duplex).toBe('half');
  });
  it('a bridge learns addresses and keeps the full duplex', () => {
    const t = T();
    host(t, 'pc', 'A', '10.0.0.1');
    const b = host(t, 'pc', 'B', '10.0.0.2');
    const br = add(t, 'bridge', 'BR');
    wire(t, 'A', 'BR');
    wire(t, 'BR', 'B');
    expect(ping(t, 'A', '10.0.0.2').ok).toBe(true);
    expect(br.runtime.mac.map((m) => m.mac)).toContain(b.interfaces[0].mac);
    expect(getState(t).phy.get('A|FastEthernet0')?.duplex).toBe('full');
  });
  it('a sniffer in the cable sees everything, each frame once', () => {
    const t = T();
    host(t, 'pc', 'A', '10.0.0.1');
    host(t, 'pc', 'B', '10.0.0.2');
    const s = add(t, 'sniffer', 'S');
    wire(t, 'A', 'S');
    expect(sniffHint(t, getState(t), s)).toMatch(/has no link yet/);
    wire(t, 'S', 'B');
    expect(sniffHint(t, getState(t), s)).toBeUndefined();
    expect(ping(t, 'A', '10.0.0.2').ok).toBe(true);
    const cap = s.runtime.cap!;
    const n = (x: RegExp) => cap.filter((c) => x.test(c.step.msg?.title ?? '')).length;
    expect([n(/echo request/i), n(/echo reply/i)]).toEqual([5, 5]);
    expect(cap.every((c) => c.dir === 'in')).toBe(true);
  });
  it('a ring of such boxes gives a warning', () => {
    const t = T();
    for (const n of ['A', 'B', 'C']) add(t, 'bridge', n);
    wire(t, 'A', 'B');
    wire(t, 'B', 'C');
    wire(t, 'C', 'A');
    expect(getState(t).warnings.join()).toMatch(/Loop/);
  });
});

it('TV and cable modem on one line, over a splitter', () => {
  const t = T();
  const c = add(t, 'cloud', 'ISP');
  cloudOf(c).lines.push({ port: 'Coaxial0', eth: 'Ethernet0' });
  const tv = add(t, 'tv', 'TV');
  expect(tvSignal(t, getState(t), tv).ok).toBe(false);
  add(t, 'splitter', 'SP');
  add(t, 'cablemodem', 'M');
  host(t, 'pc', 'PC', '10.0.0.1');
  host(t, 'server', 'SRV', '10.0.0.2');
  wire(t, 'ISP', 'SP');
  wire(t, 'SP', 'TV', 'Coaxial1');
  wire(t, 'SP', 'M', 'Coaxial2');
  wire(t, 'M', 'PC');
  wire(t, 'ISP', 'SRV', 'Ethernet0');
  expect(tvSignal(t, getState(t), tv).ok).toBe(true);
  expect(ping(t, 'PC', '10.0.0.2').ok).toBe(true);
  c.hw!.off = true;
  t.rev++;
  expect(tvSignal(t, getState(t), tv).ok).toBe(false);
});

describe('analog phones', () => {
  it('two phones on the phone network', () => {
    const t = T();
    const c = add(t, 'cloud', 'Tel');
    add(t, 'analogphone', 'P1');
    add(t, 'analogphone', 'P2');
    expect(dialAnalog(t, 'P1', '200').reason).toMatch(/no dial tone/);
    wire(t, 'P1', 'Tel');
    wire(t, 'P2', 'Tel');
    expect(dialAnalog(t, 'P1', '200').reason).toMatch(/no number/);
    cloudOf(c).phones = { Modem0: '100', Modem1: '200' };
    expect(dialAnalog(t, 'P1', '300').reason).toMatch(/no phone has/);
    expect(dialAnalog(t, 'P1', '200').ok).toBe(true);
    answerCall(t, 'P2');
    expect(t.devices.P1.runtime.call?.state).toBe('talking');
  });
  it('Home VoIP registers at the call manager and calls an IP phone', () => {
    const t = T();
    const r = add(t, 'router', 'R1');
    add(t, 'switch', 'SW');
    const v = add(t, 'homevoip', 'V');
    add(t, 'analogphone', 'OLD');
    add(t, 'ipphone', 'NEW');
    wire(t, 'R1', 'SW');
    wire(t, 'SW', 'V');
    wire(t, 'SW', 'NEW');
    wire(t, 'V', 'OLD');
    const s = new Session(t, r.id);
    for (const l of ['enable', 'configure terminal', 'interface g0/0', 'ip address 10.0.0.1 255.255.255.0', 'no shutdown', 'ip dhcp pool V', 'network 10.0.0.0 255.255.255.0', 'default-router 10.0.0.1', 'option 150 ip 10.0.0.1', 'telephony-service', 'max-ephones 4', 'max-dn 4', 'ip source-address 10.0.0.1 port 2000', 'auto assign 1 to 4', 'ephone-dn 1', 'number 1001', 'ephone-dn 2', 'number 1002', 'end']) s.input(l);
    bootPhones(t);
    const [a, b] = [phoneRegs(t).get('V')!, phoneRegs(t).get('NEW')!];
    expect([a.number, b.number].sort()).toEqual(['1001', '1002']);
    expect(lineOf(t, t.devices.OLD)?.dev).toBe(v);
    expect(dial(t, 'V', b.number!)).toMatchObject({ ok: true, audio: undefined });
  });
});
