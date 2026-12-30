// QoS: marking, policing, the queues of a full line, trust on a switch, the old queue lists.
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { appRequest, ping } from '../sim';
import { loadsOf } from '../load';
import { tick } from '../live';
import type { Topology, TrafficFlow } from '../types';

const at = (id: string, type: ScenarioSpec['devices'][number]['type']) => ({ id, type, x: 0, y: 0 });
const open = (t: Topology, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return (...l: string[]) => l.map((x) => s.input(x).text).join('\n');
};
const ifc = (n: string, ip: string, ...l: string[]) => `interface ${n}\n ip address ${ip} 255.255.255.0\n${l.map((x) => ` ${x}\n`).join('')} no shutdown\n`;
/** two offices: PC1 and PC2 behind R1, the server behind R2, a serial line of 1024 kbit/s between them */
const net = (r1 = '', out = '', input = '') =>
  buildScenario(
    {
      devices: [at('R1', 'router'), at('R2', 'router'), at('SW1', 'switch'), at('PC1', 'pc'), at('PC2', 'pc'), at('SRV', 'server')],
      links: [['PC1', 'fa0', 'SW1', 'fa0/1'], ['PC2', 'fa0', 'SW1', 'fa0/2'], ['SW1', 'g0/1', 'R1', 'g0/0'], ['R1', 's0/1/0', 'R2', 's0/1/0', 'serial-dce'], ['R2', 'g0/0', 'SRV', 'fa0', 'copper-cross']],
      config: {
        R1: `${r1}${ifc('g0/0', '10.1.1.1', ...(input ? [input] : []))}${ifc('s0/1/0', '10.0.0.1', 'clock rate 1000000', 'bandwidth 1000', ...(out ? [out] : []))}ip route 10.1.2.0 255.255.255.0 10.0.0.2\n`,
        R2: `${ifc('g0/0', '10.1.2.1')}${ifc('s0/1/0', '10.0.0.2')}ip route 10.1.1.0 255.255.255.0 10.0.0.1\n`,
      },
      hosts: { PC1: { ip: '10.1.1.10', gw: '10.1.1.1' }, PC2: { ip: '10.1.1.20', gw: '10.1.1.1' }, SRV: { ip: '10.1.2.10', gw: '10.1.2.1' } },
    },
    { strict: true },
  ).topo;
const VOICE: TrafficFlow = { id: 'v', from: 'PC1', to: '10.1.2.10', proto: 'udp', dport: 16384, dscp: 46, kbps: 80, size: 200, on: true };
const BULK: TrafficFlow = { id: 'b', from: 'PC2', to: '10.1.2.10', proto: 'udp', dport: 9000, kbps: 2000, size: 1000, on: true };
const WEB: TrafficFlow = { id: 'w', from: 'PC2', to: '10.1.2.10', proto: 'tcp', dport: 80, kbps: 100_000, on: true };
const run = (t: Topology, ...f: TrafficFlow[]) => {
  t.traffic = f;
  t.rev++;
  return loadsOf(t).flows;
};
const LLQ = 'class-map match-all VOICE\n match ip dscp ef\nclass-map match-any WEB\n match protocol http\npolicy-map WAN\n class VOICE\n  priority 128\n class WEB\n  bandwidth 300\n class class-default\n  fair-queue\n exit\n exit\n';

describe('marking and policing', () => {
  it('classifies by ACL, protocol and DSCP and marks the packet', () => {
    const t = net('access-list 101 permit icmp host 10.1.1.10 any\nclass-map PINGS\n match access-group 101\nclass-map match-any APPS\n match protocol http\n match protocol telnet\npolicy-map MARK\n class PINGS\n  set ip dscp af21\n class APPS\n  set ip precedence 5\n exit\n exit\n', '', 'service-policy input MARK');
    const seen = (steps: { device: string; dscp?: number }[]) => steps.filter((s) => s.device === 'R2').map((s) => s.dscp ?? 0)[0];
    expect(seen(ping(t, 'PC1', '10.1.2.10', 1).steps)).toBe(18);
    expect(seen(ping(t, 'PC2', '10.1.2.10', 1).steps)).toBe(0);
    expect(seen(appRequest(t, 'PC2', '10.1.2.10', 'tcp', 80, 'HTTP').steps)).toBe(40);
    const r1 = open(t, 'R1');
    const o = r1('show policy-map interface g0/0');
    expect(o).toMatch(/ GigabitEthernet0\/0 \n\n {2}Service-policy input: MARK\n\n {4}Class-map: PINGS \(match-all\) {2}\n {6}\d+ packets, \d+ bytes/);
    expect(o).toMatch(/Match: access-group {2}101\n {6}QoS Set\n {8}dscp af21\n {10}Packets marked [1-9]/);
    expect(o).toMatch(/Class-map: class-default \(match-any\)/);
  });

  it('a policer lets a burst pass, then throws packets away until the bucket fills again', () => {
    const t = net('policy-map LIMIT\n class class-default\n  police 8000 1500 conform-action transmit exceed-action drop\n exit\n exit\n', '', 'service-policy input LIMIT');
    ping(t, 'PC1', '10.1.2.10', 1);
    t.live = true;
    t.rev++;
    tick(t, 5000); // the bucket is full
    const a = ping(t, 'PC1', '10.1.2.10', 10, { size: 500 }).results.join('');
    expect(a).toBe('!!!.......');
    tick(t, 1000); // 8000 bit/s = 1000 bytes in one second
    expect(ping(t, 'PC1', '10.1.2.10', 5, { size: 500 }).results.join('')).toBe('!!...');
    const r = ping(t, 'PC1', '10.1.2.10', 2, { size: 500 });
    expect(r.reason).toMatch(/the policer of class class-default \(8 kbit\/s\) throws packets away/);
    const o = open(t, 'R1')('show policy-map interface g0/0 input');
    expect(o).toMatch(/police:\n {10}cir 8000 bps, bc 1500 bytes\n {8}conformed \d+ packets, \d+ bytes; actions:\n {10}transmit \n {8}exceeded 12 packets, 6000 bytes; actions:\n {10}drop /);
  });

  it('a policer can mark instead of dropping, and has a third colour', () => {
    const t = net('policy-map P\n class class-default\n  police cir 8000 bc 1000 be 1000 conform-action set-dscp-transmit af11 exceed-action set-dscp-transmit af13 violate-action drop\n exit\n exit\n');
    ping(t, 'PC1', '10.1.2.10', 2); // ARP
    applyConfig(t, 'R1', 'interface g0/0\n service-policy input P');
    const d = () => {
      const r = ping(t, 'PC1', '10.1.2.10', 1, { size: 1000 });
      return r.ok ? (r.steps.find((s) => s.device === 'R2')?.dscp ?? 0) : 'lost';
    };
    expect([d(), d(), d()]).toEqual([10, 14, 'lost']);
  });
});

describe('a full line', () => {
  it('without queues everybody loses the same share', () => {
    const f = run(net(), VOICE, BULK);
    // 2080 kbit/s for a line of 1000
    expect(f.get('v')!.loss).toBeCloseTo(1 - 1000 / 2080, 2);
    expect(f.get('b')!.loss).toBeCloseTo(1 - 1000 / 2080, 2);
    expect(f.get('v')!.delay).toBeGreaterThan(200);
    expect(f.get('v')!.where).toMatch(/^R1 Se0\/1\/0/);
  });
  it('the priority queue keeps the voice clean', () => {
    const f = run(net(LLQ, 'service-policy output WAN'), VOICE, BULK);
    expect(f.get('v')!.loss).toBe(0);
    expect(f.get('v')!.delay).toBeLessThan(40);
    expect(f.get('b')!.got).toBeCloseTo(920, 0);
    expect(f.get('b')!.where).toBe('R1 Se0/1/0, class class-default');
  });
  it('a class gets its bandwidth, and may use what others leave', () => {
    const t = net(LLQ, 'service-policy output WAN');
    let f = run(t, BULK, WEB);
    // web: 300 of (1000 - 128 - 300) for class-default, the reserve of the silent voice goes to both
    expect(f.get('w')!.got / f.get('b')!.got).toBeCloseTo(300 / 572, 1);
    expect(f.get('w')!.got + f.get('b')!.got).toBeCloseTo(1000, 0);
    f = run(t, WEB);
    expect(f.get('w')!.got).toBeCloseTo(1000, 0);
    // more voice than its 128 kbit/s: too much is thrown away while the line is full
    f = run(t, { ...VOICE, kbps: 320 }, BULK);
    expect(f.get('v')!.got).toBeCloseTo(128, 0);
  });
  it('TCP slows down, UDP does not', () => {
    const t = net();
    let f = run(t, WEB, { ...BULK, kbps: 600 });
    expect(f.get('b')!.loss).toBe(0);
    expect(f.get('w')!.got).toBeCloseTo(400, 0);
    f = run(t, WEB, BULK);
    expect(f.get('w')!.got).toBeLessThan(30);
  });
  it('shaping holds a class back, also with a policy inside', () => {
    const t = net(`${LLQ}policy-map SHAPE\n class class-default\n  shape average 500000\n  service-policy WAN\n exit\n exit\n`, 'service-policy output SHAPE');
    const f = run(t, VOICE, BULK);
    expect(f.get('b')!.got).toBeCloseTo(420, 0);
    expect(f.get('v')!.loss).toBe(0);
    tick(t, 10_000);
    const o = open(t, 'R1')('show policy-map interface s0/1/0');
    expect(o).toMatch(/shape \(average\) cir 500000, bc 2000, be 2000\n {6}target shape rate 500000\n\n {6}Service-policy : WAN\n\n {8}queue stats for all priority classes:/);
    expect(o).toMatch(/Class-map: VOICE \(match-all\) {2}\n {10}500 packets, 100000 bytes\n {10}5 minute offered rate 80000 bps, drop rate 0000 bps\n {10}Match: ip {2}dscp ef \(46\)\n {10}Priority: 128 kbps, burst bytes 3200, b\/w exceed drops: 0/);
  });
  it('police on the way in limits a flow', () => {
    const t = net('policy-map L\n class class-default\n  police 256000\n exit\n exit\n', '', 'service-policy input L');
    const f = run(t, BULK);
    expect(f.get('b')!.got).toBeCloseTo(256, 0);
    expect(f.get('b')!.where).toBe('R1 Gi0/0, policer of class class-default');
  });
  it('fair-queue, priority-list and queue-list', () => {
    const t = net('priority-list 1 protocol ip high udp 16384\npriority-list 1 default low\nqueue-list 2 protocol ip 1 tcp 80\nqueue-list 2 default 2\nqueue-list 2 queue 1 byte-count 3000\nqueue-list 2 queue 2 byte-count 1000\n', 'priority-group 1');
    let f = run(t, VOICE, BULK);
    expect(f.get('v')!.loss).toBe(0);
    expect(f.get('b')!.got).toBeCloseTo(920, 0);
    applyConfig(t, 'R1', 'interface s0/1/0\n custom-queue-list 2');
    f = run(t, WEB, BULK);
    expect(f.get('w')!.got).toBeCloseTo(750, 0);
    applyConfig(t, 'R1', 'interface s0/1/0\n fair-queue');
    f = run(t, VOICE, BULK);
    expect(f.get('v')!.loss).toBe(0);
    const r1 = open(t, 'R1');
    expect(r1('show queueing priority')).toMatch(/1 {6}high {3}protocol ip +udp port 16384\n1 {6}low {4}default/);
    expect(r1('show queueing custom')).toMatch(/2 {6}1 {6}protocol ip +tcp port 80[^]*2 {6}1 {6}byte-count 3000/);
    expect(r1('show queue s0/1/0')).toMatch(/Queueing strategy: weighted fair\n[^]*Conversations {2}2\/2\/256/);
    expect(r1('show queueing fair')).toMatch(/Serial0\/1\/0 +64 +256 +0 +8 +1/);
  });
  it('a ping meets the full line: it is late, and some are lost', () => {
    const t = net();
    run(t, BULK);
    const r = ping(t, 'PC1', '10.1.2.10', 20);
    const lost = r.results.filter((x) => x === '.').length;
    expect(lost).toBeGreaterThan(7);
    expect(lost).toBeLessThan(13);
    expect(r.delay).toBeGreaterThan(200);
    expect(r.steps.some((s) => /The line behind Se0\/1\/0 is full: the packet waits about \d+ ms in the queue, and 50 of 100 packets/.test(s.text))).toBe(true);
    // the priority queue is for its class only
    const q = net(LLQ, 'service-policy output WAN');
    run(q, { ...BULK, kbps: 3000 });
    expect(ping(q, 'PC1', '10.1.2.10', 20).results.filter((x) => x === '.').length).toBeGreaterThan(9);
  });
  it('the counters of the interface grow with the time', () => {
    const t = net();
    run(t, { ...BULK, kbps: 500 });
    tick(t, 10_000);
    const o = open(t, 'R1')('show interfaces s0/1/0');
    expect(o).toMatch(/txload 128\/255, rxload 1\/255/);
    expect(o).toMatch(/5 minute output rate 500000 bits\/sec, 63 packets\/sec/);
    expect(o).toMatch(/625 packets output, \d{6} bytes/);
    run(t, { ...BULK, kbps: 2000 });
    tick(t, 10_000);
    expect(open(t, 'R1')('show interfaces s0/1/0')).toMatch(/Total output drops: 1250/);
    expect(open(t, 'R2')('show interfaces s0/1/0')).toMatch(/1875 packets input/);
  });
});

describe('the trust border of a switch', () => {
  const dscp = (t: Topology) => loadsOf(t).flows.get('v')!.hops.find((h) => h.dev === 'R1')!.pkt.dscp ?? 0;
  it('"mls qos" takes the mark away from a port without trust', () => {
    const t = net();
    run(t, VOICE);
    expect(dscp(t)).toBe(46);
    applyConfig(t, 'SW1', 'mls qos');
    expect(dscp(t)).toBe(0);
    applyConfig(t, 'SW1', 'interface fa0/1\n mls qos trust dscp');
    // the frame comes to R1 through g0/1 of the switch: only the port where it enters matters
    expect(dscp(t)).toBe(46);
    applyConfig(t, 'SW1', 'interface fa0/1\n mls qos trust cos\n mls qos cos 3');
    expect(dscp(t)).toBe(24);
    // without trust the CoS of the port counts only with "override"
    applyConfig(t, 'SW1', 'interface fa0/1\n no mls qos trust');
    expect(dscp(t)).toBe(0);
    applyConfig(t, 'SW1', 'interface fa0/1\n mls qos cos override');
    expect(dscp(t)).toBe(24);
  });
});

describe('the commands', () => {
  it('say what is not possible', () => {
    const t = net();
    const r1 = open(t, 'R1');
    r1('configure terminal');
    expect(r1('policy-map X', 'class NONE')).toBe('\n% class map NONE not configured');
    r1('class-map C', 'match ip dscp ef', 'exit', 'policy-map X', 'class C', 'priority 512');
    expect(r1('bandwidth 100')).toMatch(/Must deconfigure priority/);
    expect(r1('exit', 'exit', 'interface g0/0', 'service-policy input X')).toMatch(/CBWFQ : Can be enabled as an output feature only/);
    r1('exit', 'policy-map Y', 'class C', 'bandwidth 2000', 'exit', 'exit', 'interface s0/1/0');
    expect(r1('service-policy output Y')).toMatch(/I\/f Serial0\/1\/0 Class C requested bandwidth 2000 \(kbps\), available only 990 \(kbps\)/);
    r1('service-policy output X', 'exit');
    expect(r1('no policy-map X')).toMatch(/is being used/);
    expect(r1('no class-map C')).toMatch(/is being used/);
    expect(r1('policy-map X', 'class C', 'priority 2000')).toMatch(/requested bandwidth 2000/);
    expect(t.devices.R1.ios!.policyMaps![0].classes[0].prio).toEqual({ kbps: 512 });
    expect(r1('do show policy-map X')).toBe('  Policy Map X\n    Class C\n      priority 512 (kbps)\n');
    expect(r1('do show class-map C')).toBe(' Class Map match-all C (id 1)\n   Match ip  dscp ef (46)\n');
  });
  it('are written to the configuration and read again', () => {
    const cfg = `ip access-list extended A\n permit tcp any any\n exit\n${LLQ}class-map match-any MANY\n description test\n match access-group name A\n match not protocol ftp\n match ip precedence 3 4\n match input-interface GigabitEthernet0/0\n match class-map WEB\n match qos-group 7\n match protocol http url "*.jpg"\npolicy-map IN\n class MANY\n  police cir 128000 bc 4000 be 8000\n   conform-action transmit\n   exceed-action set-dscp-transmit af13\n   violate-action drop\n  set qos-group 5\n class class-default\n  random-detect dscp-based\n  random-detect dscp 10 20 40 10\n  queue-limit 100\npolicy-map OUTER\n class class-default\n  shape average 768000\n  service-policy WAN\n exit\n exit\npriority-list 1 protocol ip medium list 5\npriority-list 1 queue-limit 10 20 30 40\n`;
    const t = net(cfg, 'service-policy output OUTER');
    const text = runningConfig(t.devices.R1);
    expect(text).toMatch(/policy-map WAN\n class VOICE\n {2}priority 128\n class WEB\n {2}bandwidth 300\n class class-default\n {2}fair-queue\n/);
    expect(text).toMatch(/interface Serial0\/1\/0\n[^!]*service-policy output OUTER\n/);
    const u = net();
    u.devices.R1 = structuredClone(u.devices.R1);
    const v = buildScenario({ devices: [at('R1', 'router')], links: [] }).topo;
    applyConfig(v, 'R1', text.split('\n').filter((l) => !/^(Building|Current|version|end|boot-)/.test(l)).join('\n'));
    const lines = (s: string) => s.split('\n').slice(3).filter((l) => l !== ' shutdown');
    expect(lines(runningConfig(v.devices.R1))).toEqual(lines(text));
  });
});
