// MST (IEEE 802.1s): regions, instances, the common tree, and the border to PVST switches.
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { mstDigest } from '../cli/mst';
import { getState } from '../compute';
import { ping } from '../sim';
import { tick } from '../live';
import { senders } from '../background';
import type { Topology } from '../types';

const at = (id: string, type: ScenarioSpec['devices'][number]['type']) => ({ id, type, x: 0, y: 0 });
const open = (t: Topology, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return (...l: string[]) => l.map((x) => s.input(x).text).join('\n');
};
const VLANS = 'vlan 10,20\n exit\n';
const REGION = (name = 'R1') => `spanning-tree mode mst\nspanning-tree mst configuration\n name ${name}\n revision 1\n instance 1 vlan 10\n instance 2 vlan 20\n exit\n`;
const TRUNKS = 'interface range g0/1-2\n switchport mode trunk\n exit\n';
/** three switches in a triangle, a PC in VLAN 10 and one in VLAN 20 at S3, the partners at S1 */
const triangle = (cfg: Record<string, string>) =>
  buildScenario(
    {
      devices: [at('S1', 'switch'), at('S2', 'switch'), at('S3', 'switch'), at('A', 'pc'), at('B', 'pc'), at('C', 'pc'), at('D', 'pc')],
      links: [['S1', 'g0/1', 'S2', 'g0/1', 'copper-cross'], ['S2', 'g0/2', 'S3', 'g0/2', 'copper-cross'], ['S1', 'g0/2', 'S3', 'g0/1', 'copper-cross'], ['A', 'fa0', 'S1', 'fa0/1'], ['B', 'fa0', 'S3', 'fa0/1'], ['C', 'fa0', 'S1', 'fa0/2'], ['D', 'fa0', 'S3', 'fa0/2']],
      config: Object.fromEntries(['S1', 'S2', 'S3'].map((s) => [s, `${VLANS}${cfg[s] ?? REGION()}${TRUNKS}${s === 'S2' ? '' : 'interface fa0/1\n switchport mode access\n switchport access vlan 10\ninterface fa0/2\n switchport mode access\n switchport access vlan 20\n exit\n'}${cfg[`${s}+`] ?? ''}`])),
      hosts: { A: { ip: '10.0.10.1' }, B: { ip: '10.0.10.2' }, C: { ip: '10.0.20.1' }, D: { ip: '10.0.20.2' } },
    },
    { strict: true },
  ).topo;
const roles = (t: Topology, id: string, inst: number) => Object.fromEntries(getState(t).mst.get(inst)!.bridges.get(id)!.ports.filter((p) => p.port.startsWith('Gig')).map((p) => [p.port.replace('GigabitEthernet', 'g'), `${p.role} ${p.state}`]));

describe('MST', () => {
  it('knows the digest of the empty table, and checks the whole table', () => {
    // the well-known value for "all VLANs in instance 0"
    expect(mstDigest(undefined)).toBe('0xAC36177F50283CD4B83821D8AB26DE62');
    expect(mstDigest({ map: { 1: '10' } })).not.toBe(mstDigest({ map: { 2: '10' } }));
  });

  it('has a tree for every instance: two groups of VLANs use two cables', () => {
    const t = triangle({ 'S1+': 'spanning-tree mst 1 root primary\nspanning-tree mst 2 root secondary\n', 'S2+': 'spanning-tree mst 2 root primary\nspanning-tree mst 1 root secondary\n' });
    expect(roles(t, 'S1', 1)).toEqual({ 'g0/1': 'Desg FWD', 'g0/2': 'Desg FWD' });
    expect(roles(t, 'S3', 1)).toEqual({ 'g0/1': 'Root FWD', 'g0/2': 'Altn BLK' });
    expect(roles(t, 'S3', 2)).toEqual({ 'g0/1': 'Altn BLK', 'g0/2': 'Root FWD' });
    expect(getState(t).stp.get(10)!.bridges.get('S3')!.rootDev).toBe('S1');
    expect(getState(t).stp.get(20)!.bridges.get('S3')!.rootDev).toBe('S2');
    const via = (a: string, ip: string) => ping(t, a, ip, 1).steps.some((s) => s.device === 'S2');
    expect(ping(t, 'A', '10.0.10.2', 2).ok).toBe(true);
    expect(via('A', '10.0.10.2')).toBe(false); // straight to S3
    expect(ping(t, 'C', '10.0.20.2', 2).ok).toBe(true);
    expect(via('C', '10.0.20.2')).toBe(true); // over S2
  });

  it('show spanning-tree mst', () => {
    const t = triangle({ 'S1+': 'spanning-tree mst 1 root primary\nspanning-tree mst 0 priority 4096\n', 'S2+': 'spanning-tree mst 0-1 root secondary\n' });
    const s1 = open(t, 'S1');
    const s3 = open(t, 'S3');
    expect(s1('show spanning-tree mst configuration')).toBe(
      ['Name      [R1]', 'Revision  1     Instances configured 3', '', 'Instance  Vlans mapped', '--------  ---------------------------------------------------------------------', '0         1-9,11-19,21-4094', '1         10', '2         20', '-------------------------------------------------------------------------------'].join('\n'),
    );
    const mac = getState(t).mst.get(0)!.bridges.get('S1')!.mac;
    expect(s1('show spanning-tree mst 0')).toMatch(/##### MST0 {4}vlans mapped: {3}1-9,11-19,21-4094\nBridge {8}address \S+ {2}priority {6}4096 \(4096 sysid 0\)\nRoot {10}this switch for the CIST/);
    expect(s1('show spanning-tree mst 1')).toMatch(/priority {6}24577 \(24576 sysid 1\)\nRoot {10}this switch for MST1/);
    const o = s3('show spanning-tree mst 1');
    expect(o).toContain(`Root          address ${mac}  priority      24577 (24576 sysid 1)\n              port    Gi0/1           cost          20000     rem hops 19`);
    expect(o).toMatch(/Gi0\/1 +Root FWD 20000 +128\.\d+ +P2p/);
    expect(o).toMatch(/Gi0\/2 +Altn BLK 20000 +128\.\d+ +P2p/);
    expect(s3('show spanning-tree mst')).toContain(`Regional Root address ${mac}  priority      4096 (4096 sysid 0)\n                                      internal cost 20000     rem hops 19`);
    expect(s3('show spanning-tree vlan 10')).toMatch(/^MST1\n {2}Spanning tree enabled protocol mstp\n {2}Root ID {4}Priority {4}24577/);
    expect(s3('show spanning-tree summary')).toMatch(/Switch is in mst mode[^]*MST0[^]*MST1[^]*MST2[^]*3 msts/);
    expect(s3('show spanning-tree root')).toMatch(/MST1 +24577 /);
    expect(s3('show spanning-tree interface g0/2')).toMatch(/Mst Instance[^]*MST1 +Altn BLK/);
    expect(s3('show spanning-tree mst 1 detail')).toMatch(/GigabitEthernet0\/2 of MST1 is alternate blocking/);
    expect(s3('show spanning-tree mst interface g0/2')).toMatch(/GigabitEthernet0\/2 of MST0 is alternate blocking[^]*1 +Altn BLK 20000 +128\.\d+ +10/);
    // the output of a PVST switch does not know it
    const p = triangle({ S1: '' });
    expect(open(p, 'S1')('show spanning-tree mst')).toBe('% Switch is not in mst mode');
  });

  it('uses a change only after "exit", and forgets it after "abort"', () => {
    const t = triangle({});
    const s1 = open(t, 'S1');
    s1('configure terminal', 'spanning-tree mst configuration', 'instance 3 vlan 30-32', 'instance 1 vlan 31');
    expect(s1('show pending')).toMatch(/^Pending MST configuration[^]*1 {9}10,31\n2 {9}20\n3 {9}30,32/);
    expect(t.devices.S1.ios!.mst!.map).toEqual({ 1: '10', 2: '20' });
    s1('abort');
    expect(t.devices.S1.ios!.mst!.map).toEqual({ 1: '10', 2: '20' });
    s1('spanning-tree mst configuration', 'no instance 2', 'exit');
    expect(t.devices.S1.ios!.mst!.map).toEqual({ 1: '10' });
    // another table: another region
    expect(s1('do show spanning-tree mst 0')).toMatch(/P2p Bound\(RSTP\)/);
    // a global command also leaves the mode
    s1('spanning-tree mst configuration', 'instance 2 vlan 20', 'interface fa0/5');
    expect(t.devices.S1.ios!.mst!.map).toEqual({ 1: '10', 2: '20' });
    expect(s1('do show spanning-tree mst 0')).not.toMatch(/Bound/);
  });

  it('writes and reads its configuration', () => {
    const t = triangle({ 'S1+': 'spanning-tree mst 1 priority 8192\nspanning-tree mst hello-time 3\nspanning-tree mst max-hops 10\ninterface g0/1\n spanning-tree mst 1 cost 500\n spanning-tree mst 2 port-priority 64\n' });
    const text = runningConfig(t.devices.S1);
    expect(text).toMatch(/spanning-tree mode mst\nspanning-tree extend system-id\n!\nspanning-tree mst configuration\n name R1\n revision 1\n instance 1 vlan 10\n instance 2 vlan 20\n!\nspanning-tree mst hello-time 3\nspanning-tree mst max-hops 10\nspanning-tree mst 1 priority 8192/);
    const u = triangle({ S1: '' });
    applyConfig(u, 'S1', text.split('\n').filter((l) => !/^(Building|Current|version|end)/.test(l)).join('\n'));
    expect(runningConfig(u.devices.S1).split('\n').slice(3)).toEqual(text.split('\n').slice(3));
  });

  it('cost and port priority move the traffic of one instance', () => {
    const t = triangle({ 'S1+': 'spanning-tree mst 1 root primary\nspanning-tree mst 2 root primary\n', 'S2+': 'spanning-tree mst 1-2 root secondary\n' });
    expect(roles(t, 'S3', 1)).toEqual({ 'g0/1': 'Root FWD', 'g0/2': 'Altn BLK' });
    applyConfig(t, 'S3', 'interface g0/1\n spanning-tree mst 1 cost 100000\n');
    expect(roles(t, 'S3', 1)).toEqual({ 'g0/1': 'Altn BLK', 'g0/2': 'Root FWD' });
    expect(roles(t, 'S3', 2)).toEqual({ 'g0/1': 'Root FWD', 'g0/2': 'Altn BLK' });
  });

  it('a VLAN that is taken off the trunk of its instance has no way (a famous mistake)', () => {
    const t = triangle({ 'S1+': 'spanning-tree mst 1 root primary\n' });
    expect(ping(t, 'A', '10.0.10.2', 2).ok).toBe(true);
    applyConfig(t, 'S1', 'interface g0/2\n switchport trunk allowed vlan 1,20\n');
    expect(ping(t, 'A', '10.0.10.2', 2).ok).toBe(false);
    // Rapid PVST+ would use the other way
    for (const s of ['S1', 'S2', 'S3']) applyConfig(t, s, 'spanning-tree mode rapid-pvst');
    expect(ping(t, 'A', '10.0.10.2', 2).ok).toBe(true);
  });
});

describe('MST beside other switches', () => {
  it('a region looks like one switch: one root port, and the instances follow it', () => {
    // S3 runs Rapid PVST+ and is the root of everything
    const prio = 'spanning-tree vlan 1 priority 8192\nspanning-tree vlan 10,20 priority 4096\n';
    const t = triangle({ S3: `spanning-tree mode rapid-pvst\n${prio}` });
    const m0 = getState(t).mst.get(0)!;
    expect(m0.bridges.get('S1')!.rootDev).toBe('S3');
    // both have a cable to S3; the lower bridge ID is the regional root
    const reg = m0.bridges.get('S1')!.region!;
    const other = reg === 'S1' ? 'S2' : 'S1';
    expect(roles(t, reg, 0)).toEqual({ 'g0/1': 'Desg FWD', 'g0/2': 'Root FWD' });
    expect(roles(t, reg, 1)).toEqual({ 'g0/1': 'Desg FWD', 'g0/2': 'Mstr FWD' });
    expect(roles(t, other, 0)).toEqual({ 'g0/1': 'Root FWD', 'g0/2': 'Altn BLK' });
    expect(roles(t, other, 1)['g0/2']).toBe('Altn BLK');
    expect(open(t, reg)('show spanning-tree mst 1')).toMatch(/Gi0\/2 +Mstr FWD 20000 +128\.\d+ +P2p Bound\(PVST\)/);
    expect(ping(t, 'A', '10.0.10.2', 2).ok).toBe(true);
    expect(ping(t, 'C', '10.0.20.2', 2).ok).toBe(true);
    // one BPDU of the region with all instances, and PVST BPDUs at the border
    const who = senders(t).filter((s) => s.proto === 'STP').map((s) => `${s.dev} ${s.who}`);
    expect(who).toContain(`${reg} mst`);
    expect(who).toContain('S3 stp10');
  });

  it('the region is the root for all VLANs outside', () => {
    const t = triangle({ S3: 'spanning-tree mode rapid-pvst\n', 'S1+': 'spanning-tree mst 0 priority 4096\n' });
    const v = getState(t).stp.get(20)!.bridges.get('S3')!;
    expect(v.rootDev).toBe('S1');
    expect(v.ports.filter((p) => p.port.startsWith('Gig')).map((p) => `${p.role} ${p.state}`)).toEqual(['Root FWD', 'Altn BLK']);
    expect(ping(t, 'C', '10.0.20.2', 2).ok).toBe(true);
  });

  it('PVST simulation: the root of a VLAN outside must fit to the common tree', () => {
    // the region is the root, but the PVST switch wants to be the root of VLAN 20
    const a = triangle({ S3: 'spanning-tree mode rapid-pvst\nspanning-tree vlan 20 priority 0\n', 'S1+': 'spanning-tree mst 0 priority 4096\n' });
    expect(getState(a).warnings.join('\n')).toMatch(/PVSTSIM_FAIL: S1: Blocking designated port GigabitEthernet0\/2: Inconsistent superior PVST BPDU received on VLAN 20/);
    expect(open(a, 'S1')('show spanning-tree mst 0')).toMatch(/Gi0\/2 +Desg BKN 20000 +128\.\d+ +P2p Bound\(PVST\) \*PVST_Inc/);
    expect(open(a, 'S1')('show spanning-tree inconsistentports')).toMatch(/MST0 +GigabitEthernet0\/2 +PVST Sim\. Inconsistent/);
    // the root is outside: its VLANs 10 and 20 must be better than its VLAN 1 (24576 + 10 is not)
    const b = triangle({ S3: 'spanning-tree mode rapid-pvst\nspanning-tree vlan 1,10,20 priority 24576\n' });
    expect(getState(b).warnings.join('\n')).toMatch(/Blocking root port GigabitEthernet0\/2: Inconsistent inferior PVST BPDU received on VLAN \d+, claiming root 245\d\d/);
    const c = triangle({ S3: 'spanning-tree mode rapid-pvst\nspanning-tree vlan 1 priority 24576\nspanning-tree vlan 10,20 priority 20480\n' });
    expect(getState(c).warnings.join('\n')).not.toMatch(/PVSTSIM/);
  });

  it('root guard and PortFast work for the instances too', () => {
    const t = triangle({ 'S1+': 'spanning-tree mst 1 root primary\ninterface g0/2\n spanning-tree guard root\n' });
    expect(roles(t, 'S1', 1)).toEqual({ 'g0/1': 'Desg FWD', 'g0/2': 'Desg FWD' });
    applyConfig(t, 'S3', 'spanning-tree mst 1 priority 0\nspanning-tree mst 0 priority 0\nspanning-tree mst 2 priority 0\n');
    expect(open(t, 'S1')('show spanning-tree mst 1')).toMatch(/Gi0\/2 +Desg BKN .*\*ROOT_Inc/);
  });

  it('in the running network a new cable between two MST switches forwards at once', () => {
    const t = triangle({});
    t.live = true;
    t.rev++;
    getState(t);
    tick(t, 40_000);
    applyConfig(t, 'S1', 'interface g0/1\n shutdown');
    tick(t, 2000);
    applyConfig(t, 'S1', 'interface g0/1\n no shutdown');
    tick(t, 2000);
    expect(getState(t).mst.get(1)!.bridges.get('S1')!.ports.find((p) => p.port.endsWith('0/1'))!.state).toBe('FWD');
    // a port to a PC without PortFast waits for 30 seconds
    applyConfig(t, 'S1', 'interface fa0/1\n shutdown');
    tick(t, 1000);
    applyConfig(t, 'S1', 'interface fa0/1\n no shutdown');
    const a = () => getState(t).mst.get(1)!.bridges.get('S1')!.ports.find((p) => p.port.endsWith('t0/1') && p.port.startsWith('Fast'))!.state;
    expect(a()).not.toBe('FWD');
    expect(ping(t, 'A', '10.0.10.2', 1).reason).toMatch(/spanning tree is \w+ \(amber light\)/);
    tick(t, 31_000);
    expect(a()).toBe('FWD');
  });
});
