// HSRP for IPv6 and GLBP.
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { getState } from '../compute';
import { getState6 } from '../compute6';
import { ping } from '../sim';
import { ping6 } from '../sim6';
import { tick } from '../live';
import { senders, stepsOf } from '../background';
import { fmt6 } from '../ip6';
import type { Topology } from '../types';

const at = (id: string, type: ScenarioSpec['devices'][number]['type']) => ({ id, type, x: 0, y: 0 });
const open = (t: Topology, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return (...l: string[]) => l.map((x) => s.input(x).text).join('\n');
};
/** PC1..PC4 - SW - R1 and R2 - SRV */
const net = (r1: string, r2: string) =>
  buildScenario(
    {
      devices: [at('R1', 'router'), at('R2', 'router'), at('SW', 'switch'), at('SW2', 'switch'), at('PC1', 'pc'), at('PC2', 'pc'), at('PC3', 'pc'), at('PC4', 'pc'), at('SRV', 'server')],
      links: [['PC1', 'fa0', 'SW', 'fa0/1'], ['PC2', 'fa0', 'SW', 'fa0/2'], ['PC3', 'fa0', 'SW', 'fa0/3'], ['PC4', 'fa0', 'SW', 'fa0/4'], ['SW', 'g0/1', 'R1', 'g0/0'], ['SW', 'g0/2', 'R2', 'g0/0'], ['SW2', 'g0/1', 'R1', 'g0/1'], ['SW2', 'g0/2', 'R2', 'g0/1'], ['SRV', 'fa0', 'SW2', 'fa0/1']],
      config: {
        R1: `ipv6 unicast-routing\ninterface g0/0\n ip address 10.0.0.1 255.255.255.0\n ipv6 address 2001:db8:1::1/64\n no shutdown\n${r1}\ninterface g0/1\n ip address 10.1.0.1 255.255.255.0\n ipv6 address 2001:db8:2::1/64\n no shutdown`,
        R2: `ipv6 unicast-routing\ninterface g0/0\n ip address 10.0.0.2 255.255.255.0\n ipv6 address 2001:db8:1::2/64\n no shutdown\n${r2}\ninterface g0/1\n ip address 10.1.0.2 255.255.255.0\n ipv6 address 2001:db8:2::2/64\n no shutdown`,
      },
      hosts: Object.fromEntries([...['PC1', 'PC2', 'PC3', 'PC4'].map((n, k) => [n, { ip: `10.0.0.1${k + 1}`, gw: '10.0.0.254', ipv6: 'auto' }]), ['SRV', { ip: '10.1.0.10', gw: '10.1.0.1', ipv6: '2001:db8:2::10/64', gw6: '2001:db8:2::1' }]]),
    } as ScenarioSpec,
    { strict: true },
  ).topo;

describe('HSRP for IPv6', () => {
  const v6 = () => net(' standby version 2\n standby 1 ipv6 autoconfig\n standby 1 priority 110\n standby 1 preempt', ' standby version 2\n standby 1 ipv6 autoconfig');
  it('the hosts learn the virtual address from the router advertisement', () => {
    const t = v6();
    expect(open(t, 'R1')('show standby brief')).toMatch(/Gi0\/0 +1 +110 P Active +local +FE80::[^ ]+ +FE80::5:73FF:FEA0:1/);
    expect(fmt6(getState6(t).gw.get('PC1')!.ip)).toBe('FE80::5:73FF:FEA0:1');
    expect(ping6(t, 'PC1', '2001:db8:2::10').ok).toBe(true);
    expect(t.devices.PC1.runtime.nd!.find((n) => n.ip === 'FE80::5:73FF:FEA0:1')?.mac).toBe('0005.73a0.0001');
    // the other router takes over
    applyConfig(t, 'R1', 'interface g0/0\n shutdown');
    applyConfig(t, 'SRV' in t.devices ? 'R1' : 'R1', 'interface g0/1\n shutdown');
    t.devices.SRV.host!.ipv6Gateway = '2001:db8:2::2';
    t.rev++;
    expect(ping6(t, 'PC1', '2001:db8:2::10').ok).toBe(true);
    expect(open(t, 'R2')('show standby')).toMatch(/State is Active\n {2}Link-local Virtual IPv6 address is FE80::5:73FF:FEA0:1 \(conf auto EUI64\)/);
  });
  it('needs version 2', () => {
    const t = net('', '');
    expect(open(t, 'R1')('configure terminal', 'interface g0/0', 'standby 1 ipv6 autoconfig')).toMatch(/needs version 2/);
    expect(t.devices.R1.interfaces.find((i) => i.name === 'GigabitEthernet0/0')!.standby ?? []).toEqual([]);
  });
});

describe('GLBP', () => {
  const glbp = (more = '', r2 = '') => net(` glbp 1 ip 10.0.0.254\n glbp 1 priority 110\n glbp 1 preempt${more}`, ` glbp 1 ip 10.0.0.254${r2}`);
  const macs = (t: Topology) => ['PC1', 'PC2', 'PC3', 'PC4'].map((p) => {
    expect(ping(t, p, '10.1.0.10', 2).ok).toBe(true);
    return t.devices[p].runtime.arp.find((a) => a.ip === '10.0.0.254')?.mac;
  });
  it('the clients share both routers', () => {
    const t = glbp();
    expect(macs(t)).toEqual(['0007.b400.0101', '0007.b400.0102', '0007.b400.0101', '0007.b400.0102']);
    const way = (p: string) => ping(t, p, '10.1.0.10', 1).steps.find((s) => s.device.startsWith('R') && s.kind === 'l3')?.device;
    expect(['PC1', 'PC2'].map(way)).toEqual(['R1', 'R2']);
    const r1 = open(t, 'R1');
    expect(r1('show glbp brief')).toMatch(/Gi0\/0 +1 +- +110 Active +10\.0\.0\.254 +local +10\.0\.0\.2\nGi0\/0 +1 +1 +- +Active +0007\.b400\.0101 +local +-\nGi0\/0 +1 +2 +- +Listen +0007\.b400\.0102 +10\.0\.0\.2 +-/);
    expect(r1('show glbp')).toMatch(/There are 2 forwarders \(1 active\)/);
    // the virtual address answers a ping
    expect(ping(t, 'PC2', '10.0.0.254', 2).ok).toBe(true);
  });
  it('when a router fails, the other one also forwards for its MAC address', () => {
    const t = glbp();
    t.live = true;
    t.rev++;
    getState(t);
    macs(t);
    tick(t, 5000);
    t.devices.R2.hw = { model: '2911', modules: {}, off: true };
    t.rev++;
    tick(t, 15_000);
    t.devices.SRV.host!.gateway = '10.1.0.1';
    t.rev++;
    // PC2 still uses 0007.b400.0102
    expect(ping(t, 'PC2', '10.1.0.10', 2).ok).toBe(true);
    expect(t.devices.PC2.runtime.arp.find((a) => a.ip === '10.0.0.254')?.mac).toBe('0007.b400.0102');
    expect(open(t, 'R1')('show glbp')).toMatch(/There are 2 forwarders \(2 active\)/);
    expect(t.devices.R1.runtime.log.join('\n')).toMatch(/%GLBP-6-FWDSTATECHANGE: GigabitEthernet0\/0 Grp 1 Fwd 2 state Listen -> Active/);
  });
  it('weighting with tracking takes the clients away from a router without a way out', () => {
    const t = glbp('\n glbp 1 weighting 110 lower 95 upper 105\n glbp 1 weighting track 7 decrement 20');
    applyConfig(t, 'R1', 'track 7 interface g0/1 line-protocol\ninterface g0/1\n shutdown');
    t.devices.SRV.host!.gateway = '10.1.0.2';
    t.rev++;
    for (const p of ['PC1', 'PC2', 'PC3']) expect(ping(t, p, '10.1.0.10', 2).ok, p).toBe(true);
    expect(open(t, 'R1')('show glbp')).toMatch(/Weighting 90 \(configured 110\), thresholds: lower 95, upper 105\n {4}Track object 7 state Down decrement 20/);
  });
  it('weighted: twice the weight, twice the clients', () => {
    const t = glbp('\n glbp 1 load-balancing weighted\n glbp 1 weighting 150', '\n glbp 1 weighting 50');
    expect(macs(t).filter((m) => m === '0007.b400.0101')).toHaveLength(3);
    const text = runningConfig(t.devices.R1).split('\n');
    for (const l of [' glbp 1 ip 10.0.0.254', ' glbp 1 priority 110', ' glbp 1 preempt', ' glbp 1 weighting 150', ' glbp 1 load-balancing weighted']) expect(text).toContain(l);
  });
  it('sends hellos that the simulation shows', () => {
    const t = glbp();
    const s = senders(t).find((x) => x.proto === 'GLBP' && x.dev === 'R1')!;
    expect(stepsOf(t, { t: 0, list: [s] })[0]).toMatchObject({ dstIp: '224.0.0.102', dport: 3222 });
  });
});
