// The running time (live.ts): spanning tree, elections, ageing, leases, recovery ...
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { getState } from '../compute';
import { createDevice, type DeviceTemplate } from '../devices';
import { makeLink } from '../cables';
import { ping } from '../sim';
import { powerCycleAll, tick } from '../live';
import { runChecks } from '../checks';
import { runningConfig } from '../cli/runconfig';
import type { Topology } from '../types';

const at = (id: string, type: DeviceTemplate['type']) => ({ id, type, x: 0, y: 0 });
/** a network that has run for a while */
const live = (spec: ScenarioSpec): Topology => {
  const t = buildScenario(spec, { strict: true }).topo;
  t.live = true;
  t.rev++;
  getState(t);
  tick(t, 1000);
  return t;
};
const open = (t: Topology, id: string, mode: 'user' | 'priv' | 'config' = 'priv') => {
  const s = new Session(t, id);
  s.mode = mode;
  return Object.assign((...l: string[]) => l.map((x) => s.input(x).text).join('\n'), { s });
};
const cable = (t: Topology, a: string, ai: string, b: string, bi: string, kind: 'copper-straight' | 'copper-cross' = 'copper-straight') => {
  t.links.push(makeLink(`L${t.links.length + 100}`, a, ai, b, bi, kind, t));
  t.rev++;
};
const unplug = (t: Topology, dev: string) => {
  t.links = t.links.filter((l) => l.a.device !== dev && l.b.device !== dev);
  t.rev++;
};
const port = (t: Topology, dev: string, p: string, v = 1) => getState(t).stp.get(v)?.bridges.get(dev)?.ports.find((x) => x.port.endsWith(p))?.state;
const lan = (sw = '', more: Partial<ScenarioSpec> = {}): ScenarioSpec => ({
  devices: [at('SW1', 'switch'), at('PC1', 'pc'), at('PC2', 'pc')],
  links: [['PC1', 'fa0', 'SW1', 'fa0/1'], ['PC2', 'fa0', 'SW1', 'fa0/2']],
  config: { SW1: sw },
  hosts: { PC1: { ip: '10.0.0.1' }, PC2: { ip: '10.0.0.2' } },
  ...more,
});
const log = (t: Topology, id: string) => t.devices[id].runtime.log.join('\n');

describe('spanning tree needs time', () => {
  it('a network that is opened has converged', () => {
    const t = live(lan());
    expect(port(t, 'SW1', '0/1')).toBe('FWD');
    expect(ping(t, 'PC1', '10.0.0.2', 1).ok).toBe(true);
  });
  it('a new port listens for 15 seconds and learns for 15 seconds', () => {
    const t = live(lan());
    unplug(t, 'PC2');
    getState(t);
    cable(t, 'PC2', 'FastEthernet0', 'SW1', 'FastEthernet0/3');
    expect(port(t, 'SW1', '0/3')).toBe('LIS');
    expect(ping(t, 'PC1', '10.0.0.2', 2).reason).toMatch(/spanning tree is listening \(amber light\), 30 seconds to go/);
    expect(open(t, 'SW1')('show spanning-tree')).toMatch(/Fa0\/3\s+Desg LIS 19/);
    tick(t, 14000);
    expect(port(t, 'SW1', '0/3')).toBe('LIS');
    tick(t, 1000);
    expect(port(t, 'SW1', '0/3')).toBe('LRN');
    tick(t, 14000);
    expect(ping(t, 'PC1', '10.0.0.2', 2).ok).toBe(false);
    expect(tick(t, 1000)).toBe(true);
    expect(port(t, 'SW1', '0/3')).toBe('FWD');
    expect(ping(t, 'PC1', '10.0.0.2', 2).ok).toBe(true);
    expect(open(t, 'SW1')('show spanning-tree detail')).toMatch(/Number of topology changes 2 last change occurred 00:00:00 ago/);
  });
  it('PortFast forwards at once, a check of a lab does not wait', () => {
    const t = live(lan('interface range fa0/1-3\n spanning-tree portfast'));
    unplug(t, 'PC2');
    getState(t);
    cable(t, 'PC2', 'FastEthernet0', 'SW1', 'FastEthernet0/3');
    expect(port(t, 'SW1', '0/3')).toBe('FWD');
    applyConfig(t, 'SW1', 'interface fa0/3\n no spanning-tree portfast\n shutdown');
    getState(t);
    applyConfig(t, 'SW1', 'interface fa0/3\n no shutdown');
    expect(port(t, 'SW1', '0/3')).toBe('LIS');
    expect(runChecks(t, [{ kind: 'ping', from: 'PC1', to: 'PC2' }])[0].pass).toBe(true);
    expect(port(t, 'SW1', '0/3')).toBe('LIS');
  });
  const triangle = (more = ''): ScenarioSpec => ({
    devices: [at('S1', 'switch'), at('S2', 'switch'), at('S3', 'switch'), at('PC1', 'pc'), at('PC2', 'pc')],
    links: [['S1', 'fa0/1', 'S2', 'fa0/1', 'copper-cross'], ['S2', 'fa0/2', 'S3', 'fa0/2', 'copper-cross'], ['S1', 'fa0/3', 'S3', 'fa0/3', 'copper-cross'], ['PC1', 'fa0', 'S1', 'fa0/10'], ['PC2', 'fa0', 'S3', 'fa0/10']],
    config: { S1: `spanning-tree vlan 1 priority 4096\n${more}`, S2: `spanning-tree vlan 1 priority 8192\n${more}`, S3: more },
    hosts: { PC1: { ip: '10.0.0.1' }, PC2: { ip: '10.0.0.2' } },
  });
  it('the blocked port takes over after 30 seconds, with rapid spanning tree at once', () => {
    const t = live(triangle());
    expect(port(t, 'S3', '0/2')).toBe('BLK');
    applyConfig(t, 'S1', 'interface fa0/3\n shutdown');
    expect(port(t, 'S3', '0/2')).toBe('LIS');
    expect(ping(t, 'PC1', '10.0.0.2', 1).ok).toBe(false);
    tick(t, 30000);
    expect(ping(t, 'PC1', '10.0.0.2', 1).ok).toBe(true);
    const r = live(triangle('spanning-tree mode rapid-pvst'));
    expect(port(r, 'S3', '0/2')).toBe('BLK');
    applyConfig(r, 'S1', 'interface fa0/3\n shutdown');
    expect(port(r, 'S3', '0/2')).toBe('FWD');
    expect(ping(r, 'PC1', '10.0.0.2', 1).ok).toBe(true);
  });
  it('forward-time of the root counts, an SVI comes up when a port forwards', () => {
    const t = live(lan('spanning-tree vlan 1 forward-time 4\ninterface vlan 1\n ip address 10.0.0.9 255.0.0.0\n no shutdown'));
    unplug(t, 'PC1');
    unplug(t, 'PC2');
    tick(t, 1000);
    expect(open(t, 'SW1')('show ip interface brief')).toMatch(/Vlan1\s+10\.0\.0\.9\s+YES manual up\s+down/);
    cable(t, 'PC1', 'FastEthernet0', 'SW1', 'FastEthernet0/1');
    tick(t, 7000);
    expect(port(t, 'SW1', '0/1')).toBe('LRN');
    tick(t, 1000);
    expect(open(t, 'SW1')('show ip interface brief')).toMatch(/Vlan1\s+10\.0\.0\.9\s+YES manual up\s+up/);
    expect(log(t, 'SW1')).toMatch(/%LINEPROTO-5-UPDOWN: Line protocol on Interface Vlan1, changed state to up/);
  });
  it('without real waiting times everything is ready at once', () => {
    const t = live(lan());
    t.quick = true;
    unplug(t, 'PC2');
    getState(t);
    cable(t, 'PC2', 'FastEthernet0', 'SW1', 'FastEthernet0/3');
    expect(port(t, 'SW1', '0/3')).toBe('FWD');
  });
});

describe('elections are remembered', () => {
  const o = (rid: string, prio = 1) => `interface g0/0\n ip address 10.0.0.${rid[0]} 255.255.255.0\n ip ospf priority ${prio}\n no shutdown\nrouter ospf 1\n router-id ${rid}\n network 10.0.0.0 0.0.0.255 area 0`;
  const seg = (): ScenarioSpec => ({
    devices: [at('R1', 'router'), at('R2', 'router'), at('R3', 'router'), at('SW1', 'switch')],
    links: [['R1', 'g0/0', 'SW1', 'fa0/1'], ['R2', 'g0/0', 'SW1', 'fa0/2'], ['R3', 'g0/0', 'SW1', 'fa0/3']],
    config: { R1: o('1.1.1.1'), R2: o('2.2.2.2'), R3: o('3.3.3.3'), SW1: 'interface range fa0/1-24\n spanning-tree portfast' },
  });
  const role = (t: Topology, id: string) => getState(t).ospf.get(id)!.ifaces[0].role;
  it('a better priority changes nothing until the process starts again', () => {
    const t = live(seg());
    expect([role(t, 'R3'), role(t, 'R2'), role(t, 'R1')]).toEqual(['DR', 'BDR', 'DROTHER']);
    applyConfig(t, 'R1', 'interface g0/0\n ip ospf priority 100');
    tick(t, 60000);
    expect(role(t, 'R1')).toBe('DROTHER');
    // the DR starts again: the BDR takes its place
    open(t, 'R3')('clear ip ospf process', 'yes');
    expect(role(t, 'R2')).toBe('DR');
    expect(role(t, 'R1')).toBe('BDR');
    expect(role(t, 'R3')).toBe('DROTHER');
    open(t, 'R2')('clear ip ospf process', 'yes');
    expect(role(t, 'R1')).toBe('DR');
    // the memory is part of the network: a copy for a check knows it
    expect(role(JSON.parse(JSON.stringify(t)) as Topology, 'R1')).toBe('DR');
  });
  it('routers that start together wait 40 seconds before they elect', () => {
    const spec = seg();
    const t = live({ ...spec, config: { SW1: spec.config!.SW1 } });
    applyConfig(t, 'R1', o('1.1.1.1', 100));
    applyConfig(t, 'R2', o('2.2.2.2'));
    tick(t, 1000);
    expect(open(t, 'R1')('show ip ospf neighbor')).toMatch(/2\.2\.2\.2\s+1\s+2WAY\/DROTHER/);
    expect(open(t, 'R1')('show ip ospf interface g0/0')).toMatch(/State WAITING/);
    tick(t, 40000);
    expect(role(t, 'R1')).toBe('DR');
    expect(log(t, 'R1')).toMatch(/Nbr 2\.2\.2\.2 on GigabitEthernet0\/0 from LOADING to FULL/);
    // a third router comes later: no election, even with the highest priority
    applyConfig(t, 'R3', o('3.3.3.3', 255));
    tick(t, 1000);
    expect([role(t, 'R1'), role(t, 'R3')]).toEqual(['DR', 'DROTHER']);
    expect(open(t, 'R3')('show ip ospf neighbor')).toMatch(/1\.1\.1\.1\s+100\s+FULL\/DR/);
  });
  it('the router ID stays until the process starts again', () => {
    const t = live(seg());
    const c = open(t, 'R1', 'config');
    c('interface loopback 0', 'ip address 9.9.9.9 255.255.255.255', 'router ospf 1');
    expect(c('router-id 7.7.7.7')).toMatch(/Reload or use "clear ip ospf process" command/);
    expect(getState(t).ospf.get('R1')!.rid).toBe('1.1.1.1');
    open(t, 'R1')('clear ip ospf process', 'yes');
    expect(getState(t).ospf.get('R1')!.rid).toBe('7.7.7.7');
  });
  const hsrp = (r2 = ''): ScenarioSpec => ({
    devices: [at('R1', 'router'), at('R2', 'router'), at('SW1', 'switch'), at('PC1', 'pc')],
    links: [['R1', 'g0/0', 'SW1', 'fa0/1'], ['R2', 'g0/0', 'SW1', 'fa0/2'], ['PC1', 'fa0', 'SW1', 'fa0/3']],
    config: {
      R1: 'interface g0/0\n ip address 10.0.0.2 255.255.255.0\n standby 1 ip 10.0.0.1\n standby 1 priority 110\n no shutdown',
      R2: `interface g0/0\n ip address 10.0.0.3 255.255.255.0\n standby 1 ip 10.0.0.1\n no shutdown\n${r2}`,
      SW1: 'interface range fa0/1-24\n spanning-tree portfast',
    },
    hosts: { PC1: { ip: '10.0.0.10', gw: '10.0.0.1' } },
  });
  const st = (t: Topology, id: string) => getState(t).hsrp.get(`${id}|GigabitEthernet0/0`)?.[0]?.state;
  it('HSRP: the standby router takes over after the hold time and stays active', () => {
    const t = live(hsrp());
    expect([st(t, 'R1'), st(t, 'R2')]).toEqual(['Active', 'Standby']);
    const l = t.links.find((x) => x.a.device === 'R1')!;
    t.links = t.links.filter((x) => x !== l);
    t.rev++;
    tick(t, 1000);
    expect(st(t, 'R2')).toBe('Standby');
    expect(ping(t, 'PC1', '10.0.0.1', 1).ok).toBe(false);
    tick(t, 10000);
    expect(st(t, 'R2')).toBe('Active');
    expect(ping(t, 'PC1', '10.0.0.1', 1).ok).toBe(true);
    expect(log(t, 'R2')).toMatch(/%HSRP-5-STATECHANGE: GigabitEthernet0\/0 Grp 1 state Standby -> Active/);
    // R1 comes back: without "preempt" it does not take the role again
    t.links.push(l);
    t.rev++;
    tick(t, 1000);
    expect([st(t, 'R1'), st(t, 'R2')]).toEqual(['Standby', 'Active']);
    applyConfig(t, 'R1', 'interface g0/0\n standby 1 preempt');
    expect(st(t, 'R1')).toBe('Active');
  });
  it('HSRP: "shutdown" says goodbye, so nobody waits', () => {
    const t = live(hsrp());
    applyConfig(t, 'R1', 'interface g0/0\n shutdown');
    expect(st(t, 'R2')).toBe('Active');
  });
});

describe('tables age', () => {
  it('MAC addresses after 5 minutes, or the configured time', () => {
    const t = live(lan('mac address-table aging-time 60'));
    ping(t, 'PC1', '10.0.0.2', 1);
    expect(t.devices.SW1.runtime.mac.length).toBe(2);
    tick(t, 50000);
    ping(t, 'PC1', '10.0.0.2', 1);
    tick(t, 50000);
    expect(t.devices.SW1.runtime.mac.length).toBe(2);
    tick(t, 11000);
    expect(t.devices.SW1.runtime.mac.length).toBe(0);
    ping(t, 'PC1', '10.0.0.2', 1);
    applyConfig(t, 'SW1', 'interface fa0/1\n shutdown');
    tick(t, 1000);
    expect(t.devices.SW1.runtime.mac.map((m) => m.port)).toEqual(['FastEthernet0/2']);
  });
  const nat = (): ScenarioSpec => ({
    devices: [at('R1', 'router'), at('PC1', 'pc'), at('S1', 'server')],
    links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['S1', 'fa0', 'R1', 'g0/1', 'copper-cross']],
    config: { R1: 'interface g0/0\n ip address 10.0.0.1 255.255.255.0\n ip nat inside\n no shutdown\ninterface g0/1\n ip address 20.0.0.1 255.255.255.0\n ip nat outside\n arp timeout 60\n no shutdown\naccess-list 1 permit any\nip nat inside source list 1 interface g0/1 overload' },
    hosts: { PC1: { ip: '10.0.0.2', gw: '10.0.0.1' }, S1: { ip: '20.0.0.2', gw: '20.0.0.1' } },
  });
  it('NAT translations of a ping live for a minute, "ip nat translation icmp-timeout" changes it', () => {
    const t = live(nat());
    ping(t, 'PC1', '20.0.0.2', 1);
    expect(t.devices.R1.runtime.nat.length).toBe(1);
    tick(t, 59000);
    expect(t.devices.R1.runtime.nat.length).toBe(1);
    tick(t, 1000);
    expect(t.devices.R1.runtime.nat.length).toBe(0);
    expect(open(t, 'R1')('show ip nat statistics')).toMatch(/Expired translations: 1/);
    applyConfig(t, 'R1', 'ip nat translation icmp-timeout 5\nip nat translation max-entries 1');
    expect(runningConfig(t.devices.R1)).toMatch(/ip nat translation icmp-timeout 5\nip nat translation max-entries 1/);
    ping(t, 'PC1', '20.0.0.2', 1);
    expect(ping(t, 'PC1', '20.0.0.2', 1).reason).toMatch(/NAT table is full/);
    tick(t, 5000);
    expect(t.devices.R1.runtime.nat.length).toBe(0);
  });
  it('ARP: a router asks again, an entry of a missing device goes away', () => {
    const t = live(nat());
    ping(t, 'PC1', '20.0.0.2', 2);
    const has = (ip: string) => t.devices.R1.runtime.arp.some((a) => a.ip === ip);
    tick(t, 61000);
    expect(has('20.0.0.2')).toBe(true);
    t.devices.S1.interfaces[0].ip = '20.0.0.77';
    t.rev++;
    tick(t, 61000);
    expect(has('20.0.0.2')).toBe(false);
    expect(has('10.0.0.2')).toBe(true);
    unplug(t, 'PC1');
    tick(t, 1000);
    expect(has('10.0.0.2')).toBe(false);
  });
  it('port security: "aging time"', () => {
    const t = live(lan('interface fa0/1\n switchport mode access\n switchport port-security\n switchport port-security aging time 2'));
    ping(t, 'PC1', '10.0.0.2', 1);
    const p = t.devices.SW1.interfaces.find((i) => i.name.endsWith('0/1'))!.portSecurity!;
    expect(p.learned.length).toBe(1);
    tick(t, 110000);
    expect(p.learned.length).toBe(1);
    tick(t, 11000);
    expect(p.learned.length).toBe(0);
  });
});

describe('ports that close themselves', () => {
  it('BPDU guard: the port stays closed, "errdisable recovery" opens it again', () => {
    const t = live(lan('interface fa0/5\n spanning-tree portfast\n spanning-tree bpduguard enable'));
    const sw = createDevice(t, 'switch', { id: 'SW2', name: 'SW2' });
    t.devices.SW2 = sw;
    cable(t, 'SW2', 'FastEthernet0/1', 'SW1', 'FastEthernet0/5', 'copper-cross');
    tick(t, 1000);
    expect(log(t, 'SW1')).toMatch(/%SPANTREE-2-BLOCK_BPDUGUARD[\s\S]*%PM-4-ERR_DISABLE: bpduguard error detected on Fa0\/5/);
    unplug(t, 'SW2');
    tick(t, 1000);
    const c = open(t, 'SW1');
    expect(c('show interfaces status err-disabled')).toMatch(/Fa0\/5\s+err-disabled\s+bpduguard/);
    c('configure terminal', 'errdisable recovery cause bpduguard', 'errdisable recovery interval 30', 'end');
    expect(c('show errdisable recovery')).toMatch(/bpduguard\s+Enabled[\s\S]*Fa0\/5\s+bpduguard\s+\d+/);
    tick(t, 30000);
    expect(log(t, 'SW1')).toMatch(/%PM-4-ERR_RECOVER: Attempting to recover from bpduguard err-disable state on Fa0\/5/);
    expect(c('show interfaces status err-disabled')).not.toMatch(/Fa0\/5\s+err/);
  });
});

describe('DHCP while the time runs', () => {
  const dhcp = (lease = '0 0 10'): ScenarioSpec => ({
    devices: [at('R1', 'router'), at('SW1', 'switch'), at('PC1', 'pc'), at('PC2', 'pc')],
    links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['PC1', 'fa0', 'SW1', 'fa0/1']],
    config: { R1: `interface g0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown\nip dhcp pool A\n network 10.0.0.0 255.255.255.0\n default-router 10.0.0.1\n lease ${lease}` },
    hosts: { PC1: { dhcp: true }, PC2: { dhcp: true } },
  });
  it('a PC asks when its link comes up, and gets an address when the port forwards', () => {
    const t = live(dhcp());
    cable(t, 'PC2', 'FastEthernet0', 'SW1', 'FastEthernet0/2');
    tick(t, 15000);
    expect(t.devices.PC2.interfaces[0].ip).toBeUndefined();
    tick(t, 50000);
    expect(t.devices.PC2.interfaces[0].ip).toMatch(/^10\.0\.0\./);
  });
  it('leases are renewed at half time; without a server they end', () => {
    const t = live(dhcp());
    tick(t, 3000);
    const pc = t.devices.PC1;
    const ip = pc.interfaces[0].ip;
    expect(ip).toMatch(/^10\.0\.0\./);
    const end = pc.host!.lease!.end!;
    tick(t, 310000);
    expect(pc.host!.lease!.end!).toBeGreaterThan(end);
    expect(pc.interfaces[0].ip).toBe(ip);
    applyConfig(t, 'R1', 'interface g0/0\n shutdown');
    tick(t, 1200000);
    expect(pc.interfaces[0].ip).not.toBe(ip);
    expect(t.devices.R1.runtime.leases).toEqual([]);
  });
});

describe('a ping to everybody', () => {
  const net = (): Topology =>
    live({
      devices: [at('R1', 'router'), at('R2', 'router'), at('SW1', 'switch'), at('PC1', 'pc'), at('PC2', 'pc'), at('PC3', 'pc')],
      links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['R2', 'g0/0', 'SW1', 'g0/2'], ['PC1', 'fa0', 'SW1', 'fa0/1'], ['PC2', 'fa0', 'SW1', 'fa0/2'], ['R2', 'g0/1', 'PC3', 'fa0', 'copper-cross']],
      config: {
        R1: 'interface g0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown\nrouter ospf 1\n network 10.0.0.0 0.0.0.255 area 0',
        R2: 'interface g0/0\n ip address 10.0.0.2 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 20.0.0.1 255.255.255.0\n no shutdown\nrouter ospf 1\n network 0.0.0.0 255.255.255.255 area 0',
      },
      hosts: { PC1: { ip: '10.0.0.11', gw: '10.0.0.2' }, PC2: { ip: '10.0.0.12' }, PC3: { ip: '20.0.0.9', gw: '20.0.0.1' } },
    });
  it('broadcast addresses: all devices of the network answer', () => {
    const t = net();
    const r = open(t, 'R1')('ping 255.255.255.255');
    expect(r).toMatch(/Reply to request 0 from 10\.0\.0\.2, \d+ ms\nReply to request 0 from 10\.0\.0\.11, \d+ ms\nReply to request 0 from 10\.0\.0\.12/);
    const pc = open(t, 'PC1', 'user')('ping 10.0.0.255');
    expect(pc).toMatch(/Reply from 10\.0\.0\.1: bytes=32 time<1ms TTL=255\nReply from 10\.0\.0\.2.*\nReply from 10\.0\.0\.12.*TTL=128/);
    expect(pc).toMatch(/Sent = 4, Received = 12/);
    expect(open(t, 'PC1', 'user')('ping 20.0.0.255')).toMatch(/does not send broadcasts into another network/);
  });
  it('224.0.0.5 reaches the OSPF routers only', () => {
    const t = net();
    const r = open(t, 'R1')('ping 224.0.0.5');
    expect(r).toMatch(/Sending 1, 100-byte ICMP Echos to 224\.0\.0\.5/);
    expect(r.match(/Reply to request 0 from (\S+),/g)).toEqual(['Reply to request 0 from 10.0.0.2,']);
    expect(open(t, 'R1')('ping 224.0.0.10')).toMatch(/nobody in this network answered/);
  });
  it('"ping -t" runs until Ctrl+C', () => {
    const t = net();
    const c = open(t, 'PC1', 'user');
    expect(c('ping -t 10.0.0.12')).toMatch(/Pinging 10\.0\.0\.12 with 32 bytes of data:/);
    tick(t, 3000);
    expect(c.s.poll().match(/Reply from 10\.0\.0\.12/g)?.length).toBe(3);
    applyConfig(t, 'SW1', 'interface fa0/2\n shutdown');
    tick(t, 2000);
    expect(c.s.poll()).toBe('Request timed out.\nRequest timed out.');
    applyConfig(t, 'SW1', 'interface fa0/2\n no shutdown');
    tick(t, 30000);
    expect(c.s.poll()).toMatch(/Request timed out\.\nReply from 10\.0\.0\.12/);
    expect(c.s.prompt()).toBe('');
    expect(c.s.interrupt()).toMatch(/Packets: Sent = 35, Received = \d+, Lost = \d+/);
    expect(c.s.prompt()).toMatch(/>$/);
  });
});

describe('devices and terminals', () => {
  it('"reload in 1": warning, restart, the ports are down for a moment', () => {
    const t = live(lan('interface vlan 1\n ip address 10.0.0.9 255.0.0.0\n no shutdown'));
    const c = open(t, 'SW1');
    c('write memory', 'configure terminal', 'hostname NEW', 'end', 'reload in 1', 'no', '');
    tick(t, 59000);
    expect(t.devices.SW1.name + (t.devices.SW1.hostname ?? '')).toContain('NEW');
    tick(t, 1000);
    expect(t.devices.SW1.hostname ?? t.devices.SW1.name).toBe('SW1');
    expect(getState(t).off.has('SW1')).toBe(true);
    tick(t, 9000);
    expect(getState(t).off.has('SW1')).toBe(false);
    expect(port(t, 'SW1', '0/1')).toBe('LIS');
    tick(t, 30000);
    expect(ping(t, 'PC1', '10.0.0.9', 1).ok).toBe(true);
  });
  it('exec-timeout closes a Telnet session and the console', () => {
    const t = live({ devices: [at('R1', 'router'), at('R2', 'router')], links: [['R1', 'g0/0', 'R2', 'g0/0', 'copper-cross']], config: { R1: 'interface g0/0\n ip address 10.0.0.1 255.0.0.0\n no shutdown\nline con 0\n exec-timeout 2 0', R2: 'interface g0/0\n ip address 10.0.0.2 255.0.0.0\n no shutdown\nline vty 0 4\n no login\n exec-timeout 0 30' } });
    const c = open(t, 'R1');
    c('telnet 10.0.0.2');
    tick(t, 29000);
    expect(c.s.prompt()).toBe('R2>');
    tick(t, 1000);
    expect(c.s.poll()).toMatch(/Connection to R2 closed by foreign host/);
    expect(c.s.prompt()).toBe('R1#');
    tick(t, 120000);
    expect(c.s.poll()).toMatch(/R1 con0 is now available/);
    c('');
    expect(c.s.prompt()).toBe('R1>');
  });
  it('debug ip rip and debug ip ospf hello repeat their lines', () => {
    const r = 'router rip\n version 2\n no auto-summary\n network 10.0.0.0\n network 192.168.1.0\n network 192.168.2.0\nrouter ospf 1\n network 10.0.0.0 0.255.255.255 area 0';
    const t = live({ devices: [at('R1', 'router'), at('R2', 'router')], links: [['R1', 'g0/0', 'R2', 'g0/0', 'copper-cross']], config: { R1: `interface g0/0\n ip address 10.0.0.1 255.0.0.0\n no shutdown\ninterface lo1\n ip address 192.168.1.1 255.255.255.0\n${r}`, R2: `interface g0/0\n ip address 10.0.0.2 255.0.0.0\n no shutdown\ninterface lo1\n ip address 192.168.2.1 255.255.255.0\n${r}` } });
    const c = open(t, 'R1');
    c('debug ip rip', 'debug ip ospf hello');
    tick(t, 30000);
    const l = c.s.poll();
    expect(l).toMatch(/RIP: received v2 update from 10\.0\.0\.2 on GigabitEthernet0\/0\n\s+192\.168\.2\.0\/24 via 0\.0\.0\.0 in 1 hops/);
    expect(l).toMatch(/RIP: sending v2 update to 224\.0\.0\.9 via GigabitEthernet0\/0 \(10\.0\.0\.1\)\nRIP: build update entries\n\t192\.168\.1\.0\/24 via 0\.0\.0\.0, metric 1, tag 0/);
    expect(l.match(/Rcv hello from 192\.168\.2\.1 area 0 10\.0\.0\.2/g)?.length).toBe(3);
    // the dead time falls and starts again with every hello
    expect(open(t, 'R1')('show ip ospf neighbor')).toMatch(/00:00:3\d/);
  });
  it('power cycle: everything starts again from the startup-config', () => {
    const t = live(lan('hostname CORE'));
    ping(t, 'PC1', '10.0.0.2', 1);
    open(t, 'SW1')('write memory', 'configure terminal', 'vlan 99', 'end');
    powerCycleAll(t);
    tick(t, 1000);
    expect(t.devices.SW1.runtime.mac).toEqual([]);
    expect(t.devices.PC1.runtime.arp).toEqual([]);
    expect(ping(t, 'PC1', '10.0.0.2', 1).ok).toBe(false);
    tick(t, 40000);
    expect(ping(t, 'PC1', '10.0.0.2', 1).ok).toBe(true);
    expect(t.devices.SW1.hostname ?? t.devices.SW1.name).toBe('CORE');
  });
  it('a day of network time takes less than a second of computing', () => {
    const t = live(lan());
    const a = Date.now();
    tick(t, 86400000);
    expect(Date.now() - a).toBeLessThan(1500);
    expect(open(t, 'SW1')('show version')).toMatch(/uptime is 1 day/);
  });
});
