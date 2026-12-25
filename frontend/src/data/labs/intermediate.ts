import type { Lab } from '../types';
import type { ScenarioSpec } from '../../engine/scenario';
import { at, renew, pings } from './helpers';

// ---------------------------------------------------------------------------
// Re-usable starting topologies
// ---------------------------------------------------------------------------
const oneSwitch4 = (): ScenarioSpec => ({
  devices: [at('SW1', 'switch', 2.5, 0.4), at('PC1', 'pc', 1, 1.8), at('PC2', 'pc', 2, 1.8), at('PC3', 'pc', 3, 1.8), at('PC4', 'pc', 4, 1.8)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/2'],
    ['PC3', 'fa0', 'SW1', 'fa0/3'],
    ['PC4', 'fa0', 'SW1', 'fa0/4'],
  ],
  hosts: {
    PC1: { ip: '192.168.10.11', gw: '192.168.10.1' },
    PC2: { ip: '192.168.10.12', gw: '192.168.10.1' },
    PC3: { ip: '192.168.20.13', gw: '192.168.20.1' },
    PC4: { ip: '192.168.20.14', gw: '192.168.20.1' },
  },
});

const vlanDb = `vlan 10
 name SALES
vlan 20
 name HR
exit`;
const accessCfg = (a: string, b: string) => `interface range ${a}
 switchport mode access
 switchport access vlan 10
interface range ${b}
 switchport mode access
 switchport access vlan 20
exit`;

/** Two switches, two PCs on each (VLAN 10 + VLAN 20) */
const twoSwitch = (trunk: boolean, extra: Partial<Record<'SW1' | 'SW2', string>> = {}): ScenarioSpec => ({
  devices: [at('SW1', 'switch', 1, 0.4), at('SW2', 'switch', 3, 0.4), at('PC1', 'pc', 0.4, 1.8), at('PC2', 'pc', 1.6, 1.8), at('PC3', 'pc', 2.4, 1.8), at('PC4', 'pc', 3.6, 1.8)],
  links: [
    ['SW1', 'g0/1', 'SW2', 'g0/1', 'copper-cross'],
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/11'],
    ['PC3', 'fa0', 'SW2', 'fa0/1'],
    ['PC4', 'fa0', 'SW2', 'fa0/11'],
  ],
  config: {
    SW1: `hostname SW1\n${vlanDb}\n${accessCfg('fa0/1 - 10', 'fa0/11 - 20')}${trunk ? '\ninterface g0/1\n switchport mode trunk' : ''}${extra.SW1 ? '\n' + extra.SW1 : ''}`,
    SW2: `hostname SW2\n${vlanDb}\n${accessCfg('fa0/1 - 10', 'fa0/11 - 20')}${trunk ? '\ninterface g0/1\n switchport mode trunk' : ''}${extra.SW2 ? '\n' + extra.SW2 : ''}`,
  },
  hosts: {
    PC1: { ip: '192.168.10.11', gw: '192.168.10.1' },
    PC2: { ip: '192.168.20.12', gw: '192.168.20.1' },
    PC3: { ip: '192.168.10.13', gw: '192.168.10.1' },
    PC4: { ip: '192.168.20.14', gw: '192.168.20.1' },
  },
});

/** R1 - R2 with a LAN on each (IPs configured, no routing) */
const twoRouters = (extraR1 = '', extraR2 = ''): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1, 1), at('R1', 'router', 2, 0.3), at('R2', 'router', 3.4, 0.3), at('SW2', 'switch', 4.4, 1), at('PC2', 'pc', 5.4, 1)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
    ['R2', 'g0/0', 'SW2', 'g0/1'],
    ['SW2', 'fa0/1', 'PC2', 'fa0'],
  ],
  config: {
    R1: `hostname R1
interface g0/0
 ip address 192.168.1.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 10.0.12.1 255.255.255.252
 no shutdown${extraR1 ? '\n' + extraR1 : ''}`,
    R2: `hostname R2
interface g0/0
 ip address 192.168.2.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 10.0.12.2 255.255.255.252
 no shutdown${extraR2 ? '\n' + extraR2 : ''}`,
  },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.2.10', gw: '192.168.2.1' } },
});

/** Office LAN -> R1 -> Internet */
const edge = (lanHosts: Record<string, { ip: string }>, extra = ''): ScenarioSpec => {
  const ids = Object.keys(lanHosts);
  return {
    devices: [...ids.map((id, i) => at(id, id.startsWith('Server') ? 'server' : 'pc', 0, 0.4 + i * 1.1)), at('SW1', 'switch', 1, 1), at('R1', 'router', 2.2, 1), at('Internet', 'internet', 3.6, 1)],
    links: [...ids.map((id, i) => [id, 'fa0', 'SW1', `fa0/${i + 1}`] as [string, string, string, string]), ['SW1', 'g0/1', 'R1', 'g0/0'], ['R1', 'g0/1', 'Internet', 'Ethernet0']],
    config: {
      R1: `hostname R1
interface g0/0
 description LAN
 ip address 192.168.1.1 255.255.255.0
 no shutdown
interface g0/1
 description ISP
 ip address 203.0.113.2 255.255.255.252
 no shutdown
ip route 0.0.0.0 0.0.0.0 203.0.113.1${extra ? '\n' + extra : ''}`,
    },
    hosts: Object.fromEntries(ids.map((id) => [id, { ip: lanHosts[id].ip, gw: '192.168.1.1', dns: '8.8.8.8' }])),
  };
};

const ospfTriangle = (): ScenarioSpec => ({
  devices: [
    at('R1', 'router', 2, 0.2),
    at('R2', 'router', 0.8, 1.6),
    at('R3', 'router', 3.2, 1.6),
    at('PC1', 'pc', 2, -0.9),
    at('PC2', 'pc', 0, 2.6),
    at('PC3', 'pc', 4, 2.6),
  ],
  links: [
    ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
    ['R1', 'g0/2', 'R3', 'g0/1', 'copper-cross'],
    ['R2', 'g0/2', 'R3', 'g0/2', 'copper-cross'],
    ['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'],
    ['PC2', 'fa0', 'R2', 'g0/0', 'copper-cross'],
    ['PC3', 'fa0', 'R3', 'g0/0', 'copper-cross'],
  ],
  config: {
    R1: `hostname R1
interface g0/0
 ip address 192.168.1.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 10.0.12.1 255.255.255.252
 no shutdown
interface g0/2
 ip address 10.0.13.1 255.255.255.252
 no shutdown`,
    R2: `hostname R2
interface g0/0
 ip address 192.168.2.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 10.0.12.2 255.255.255.252
 no shutdown
interface g0/2
 ip address 10.0.23.1 255.255.255.252
 no shutdown`,
    R3: `hostname R3
interface g0/0
 ip address 192.168.3.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 10.0.13.2 255.255.255.252
 no shutdown
interface g0/2
 ip address 10.0.23.2 255.255.255.252
 no shutdown`,
  },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.2.10', gw: '192.168.2.1' }, PC3: { ip: '192.168.3.10', gw: '192.168.3.1' } },
});
export { ospfTriangle, twoRouters, twoSwitch, edge };

const aclNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 0.4), at('PC2', 'pc', 0, 1.6), at('SW1', 'switch', 1, 1), at('R1', 'router', 2, 1), at('SW2', 'switch', 3, 1), at('Server1', 'server', 4, 0.4), at('PC3', 'pc', 4, 1.6)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/2'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'SW2', 'g0/1'],
    ['SW2', 'fa0/1', 'Server1', 'fa0'],
    ['SW2', 'fa0/2', 'PC3', 'fa0'],
  ],
  config: {
    R1: `hostname R1
interface g0/0
 ip address 192.168.1.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 192.168.2.1 255.255.255.0
 no shutdown`,
  },
  hosts: {
    PC1: { ip: '192.168.1.10', gw: '192.168.1.1' },
    PC2: { ip: '192.168.1.20', gw: '192.168.1.1' },
    Server1: { ip: '192.168.2.100', gw: '192.168.2.1' },
    PC3: { ip: '192.168.2.10', gw: '192.168.2.1' },
  },
});

export const intermediateLabs: Lab[] = [
  {
    id: 'lab-11',
    num: 11,
    title: 'Create VLANs',
    level: 'Intermediate',
    topic: 'm2-vlan',
    objective: 'Create and name VLANs 10 (SALES), 20 (HR) and 99 (MANAGEMENT) on a switch and verify the VLAN database.',
    devices: ['1 x Switch', '4 x PC'],
    diagram: `     [ SW1 ]  VLAN 10 SALES / VLAN 20 HR / VLAN 99 MANAGEMENT
   /  |   |  \\
 PC1 PC2 PC3 PC4`,
    ipTable: [],
    steps: ['On SW1: `show vlan brief` - only VLAN 1 and the default 1002-1005 VLANs exist.', '`configure terminal`, `vlan 10`, `name SALES`, `vlan 20`, `name HR`, `vlan 99`, `name MANAGEMENT`, `end`.', '`show vlan brief` - the new VLANs exist but have no ports yet (next lab).'],
    config: [{ device: 'SW1', commands: 'vlan 10\n name SALES\nvlan 20\n name HR\nvlan 99\n name MANAGEMENT\nexit' }],
    verify: ['show vlan brief', 'show vlan'],
    expected: `VLAN Name                             Status    Ports
---- -------------------------------- --------- -------------------------------
1    default                          active    Fa0/1, Fa0/2, ...
10   SALES                            active
20   HR                               active
99   MANAGEMENT                       active`,
    errors: ['Typing "name SALES" in global config (it must be inside "vlan 10").', 'Expecting ports to move automatically into the new VLAN.'],
    start: { ...oneSwitch4(), config: { SW1: 'hostname SW1' } },
    checks: [
      { kind: 'vlan', device: 'SW1', vlan: 10, name: 'SALES' },
      { kind: 'vlan', device: 'SW1', vlan: 20, name: 'HR' },
      { kind: 'vlan', device: 'SW1', vlan: 99, name: 'MANAGEMENT' },
    ],
  },
  {
    id: 'lab-12',
    num: 12,
    title: 'Configure Access Ports',
    level: 'Intermediate',
    topic: 'm2-access',
    objective: 'Assign switch ports to VLANs so SALES and HR are isolated.',
    devices: ['1 x Switch (VLANs exist)', '4 x PC'],
    diagram: `           [ SW1 ]
 Fa0/1 Fa0/2 | Fa0/3 Fa0/4
 VLAN 10     | VLAN 20
 PC1  PC2    | PC3  PC4`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '192.168.10.11', mask: '255.255.255.0', note: 'VLAN 10' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.10.12', mask: '255.255.255.0', note: 'VLAN 10' },
      { device: 'PC3', iface: 'Fa0', ip: '192.168.20.13', mask: '255.255.255.0', note: 'VLAN 20' },
      { device: 'PC4', iface: 'Fa0', ip: '192.168.20.14', mask: '255.255.255.0', note: 'VLAN 20' },
    ],
    steps: [
      '`interface range fa0/1 - 2`, `switchport mode access`, `switchport access vlan 10`.',
      '`interface range fa0/3 - 4`, `switchport mode access`, `switchport access vlan 20`.',
      '`end`, `show vlan brief`.',
      'Ping PC1 -> PC2 (works) and PC1 -> PC3 (fails: different VLAN and subnet, no router).',
    ],
    config: [{ device: 'SW1', commands: 'interface range fa0/1 - 2\n switchport mode access\n switchport access vlan 10\ninterface range fa0/3 - 4\n switchport mode access\n switchport access vlan 20\nexit' }],
    verify: ['show vlan brief', 'show interfaces fa0/1 switchport'],
    expected: `10   SALES                            active    Fa0/1, Fa0/2
20   HR                               active    Fa0/3, Fa0/4`,
    errors: ['Using "interface range fa0/1-2" without spaces (IOS accepts "fa0/1 - 2").', 'Assigning VLAN 10 to the HR port.'],
    start: { ...oneSwitch4(), config: { SW1: `hostname SW1\n${vlanDb}` } },
    checks: [
      { kind: 'access', device: 'SW1', iface: 'fa0/1', vlan: 10 },
      { kind: 'access', device: 'SW1', iface: 'fa0/2', vlan: 10 },
      { kind: 'access', device: 'SW1', iface: 'fa0/3', vlan: 20 },
      { kind: 'access', device: 'SW1', iface: 'fa0/4', vlan: 20 },
      { kind: 'ping', from: 'PC1', to: '192.168.10.12' },
      { kind: 'ping', from: 'PC3', to: '192.168.20.14' },
    ],
  },
  {
    id: 'lab-13',
    num: 13,
    title: 'Configure Trunk Ports',
    level: 'Intermediate',
    topic: 'm2-trunk',
    objective: 'VLANs 10 and 20 exist on two switches, but hosts in the same VLAN on different switches cannot communicate. Configure an 802.1Q trunk between the switches.',
    devices: ['2 x Switch', '4 x PC'],
    diagram: `PC1(v10) PC2(v20)        PC3(v10) PC4(v20)
   \\       /                 \\     /
   [ SW1 ] Gi0/1 ==trunk== Gi0/1 [ SW2 ]`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '192.168.10.11', mask: '255.255.255.0', note: 'SW1 Fa0/1 VLAN 10' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.20.12', mask: '255.255.255.0', note: 'SW1 Fa0/11 VLAN 20' },
      { device: 'PC3', iface: 'Fa0', ip: '192.168.10.13', mask: '255.255.255.0', note: 'SW2 Fa0/1 VLAN 10' },
      { device: 'PC4', iface: 'Fa0', ip: '192.168.20.14', mask: '255.255.255.0', note: 'SW2 Fa0/11 VLAN 20' },
    ],
    steps: [
      'Ping PC1 -> PC3: fails. `show interfaces trunk` on SW1 shows nothing; `show interfaces g0/1 switchport` shows "dynamic auto" and operational mode **static access** (auto + auto never trunk).',
      'On SW1: `interface g0/1`, `switchport mode trunk`. Do the same on SW2.',
      '`show interfaces trunk` - VLANs allowed and active: 1,10,20.',
      'Ping PC1 -> PC3 and PC2 -> PC4.',
    ],
    config: [
      { device: 'SW1', commands: 'interface g0/1\n switchport mode trunk\n switchport nonegotiate' },
      { device: 'SW2', commands: 'interface g0/1\n switchport mode trunk\n switchport nonegotiate' },
    ],
    verify: ['show interfaces trunk', 'show interfaces g0/1 switchport'],
    expected: `Port        Mode             Encapsulation  Status        Native vlan
Gi0/1       on               802.1q         trunking      1

Port        Vlans allowed on trunk
Gi0/1       1-4094`,
    errors: ['Leaving both sides "dynamic auto".', 'Restricting allowed VLANs and forgetting one.'],
    start: twoSwitch(false),
    checks: [
      { kind: 'trunk', device: 'SW1', iface: 'g0/1' },
      { kind: 'trunk', device: 'SW2', iface: 'g0/1' },
      { kind: 'ping', from: 'PC1', to: '192.168.10.13' },
      { kind: 'ping', from: 'PC2', to: '192.168.20.14' },
    ],
  },
  {
    id: 'lab-14',
    num: 14,
    title: 'Configure Native VLAN',
    level: 'Intermediate',
    topic: 'm2-native',
    objective: 'Harden the trunk: create VLAN 99 (NATIVE) and use it as the native VLAN on both ends of the trunk, without breaking VLAN 10/20 traffic.',
    devices: ['2 x Switch', '4 x PC'],
    diagram: `[ SW1 ] Gi0/1 ==trunk native 99== Gi0/1 [ SW2 ]`,
    ipTable: [],
    steps: [
      'On both switches: `vlan 99`, `name NATIVE`.',
      'SW1: `interface g0/1`, `switchport trunk native vlan 99`. Look at `show spanning-tree` - while only one side is changed, there is a native VLAN mismatch and ports become inconsistent.',
      'SW2: same command. Verify `show interfaces trunk` shows Native vlan 99 on both.',
      'Ping PC1 -> PC3 and PC2 -> PC4.',
    ],
    config: [
      { device: 'SW1', commands: 'vlan 99\n name NATIVE\nexit\ninterface g0/1\n switchport trunk native vlan 99' },
      { device: 'SW2', commands: 'vlan 99\n name NATIVE\nexit\ninterface g0/1\n switchport trunk native vlan 99' },
    ],
    verify: ['show interfaces trunk', 'show spanning-tree', 'show cdp neighbors'],
    expected: `Port        Mode             Encapsulation  Status        Native vlan
Gi0/1       on               802.1q         trunking      99`,
    errors: ['Changing only one side (native VLAN mismatch).', 'Not creating VLAN 99 first.'],
    start: twoSwitch(true),
    checks: [
      { kind: 'vlan', device: 'SW1', vlan: 99 },
      { kind: 'vlan', device: 'SW2', vlan: 99 },
      { kind: 'trunk', device: 'SW1', iface: 'g0/1', native: 99 },
      { kind: 'trunk', device: 'SW2', iface: 'g0/1', native: 99 },
      { kind: 'ping', from: 'PC1', to: '192.168.10.13' },
      { kind: 'ping', from: 'PC2', to: '192.168.20.14' },
    ],
  },
  {
    id: 'lab-15',
    num: 15,
    title: 'Inter-VLAN Routing (Router-on-a-Stick)',
    level: 'Intermediate',
    topic: 'm2-intervlan',
    objective: 'Route between VLAN 10 and VLAN 20 using one router interface with 802.1Q subinterfaces.',
    devices: ['1 x Router', '1 x Switch', '4 x PC'],
    diagram: `           [R1] G0/0 (.10 = 192.168.10.1, .20 = 192.168.20.1)
             |  trunk Gi0/1
          [ SW1 ]
   VLAN10 /     \\ VLAN20
   PC1 PC2      PC3 PC4`,
    ipTable: [
      { device: 'R1', iface: 'G0/0.10', ip: '192.168.10.1', mask: '255.255.255.0' },
      { device: 'R1', iface: 'G0/0.20', ip: '192.168.20.1', mask: '255.255.255.0' },
      { device: 'PC1/PC2', iface: 'Fa0', ip: '192.168.10.11-12', mask: '255.255.255.0', gw: '192.168.10.1' },
      { device: 'PC3/PC4', iface: 'Fa0', ip: '192.168.20.13-14', mask: '255.255.255.0', gw: '192.168.20.1' },
    ],
    steps: [
      'SW1: `interface g0/1`, `switchport mode trunk`.',
      'R1: `interface g0/0`, `no shutdown` (subinterfaces need the physical interface up).',
      '`interface g0/0.10`, `encapsulation dot1Q 10`, `ip address 192.168.10.1 255.255.255.0`.',
      '`interface g0/0.20`, `encapsulation dot1Q 20`, `ip address 192.168.20.1 255.255.255.0`.',
      '`show ip route` - two connected networks. Ping PC1 -> PC3 and follow the packet up and down the trunk in Packet Flow.',
    ],
    config: [
      { device: 'SW1', commands: 'interface g0/1\n switchport mode trunk' },
      {
        device: 'R1',
        commands: `interface g0/0
 no shutdown
interface g0/0.10
 encapsulation dot1Q 10
 ip address 192.168.10.1 255.255.255.0
interface g0/0.20
 encapsulation dot1Q 20
 ip address 192.168.20.1 255.255.255.0`,
      },
    ],
    verify: ['show ip interface brief', 'show ip route', 'show interfaces trunk (SW1)'],
    expected: `C        192.168.10.0/24 is directly connected, GigabitEthernet0/0.10
C        192.168.20.0/24 is directly connected, GigabitEthernet0/0.20`,
    errors: ['Switch port to R1 left as access.', 'Physical G0/0 still shut down.', 'Wrong VLAN in "encapsulation dot1Q".'],
    start: {
      ...oneSwitch4(),
      devices: [...oneSwitch4().devices, at('R1', 'router', 2.5, -0.8)],
      links: [...oneSwitch4().links, ['SW1', 'g0/1', 'R1', 'g0/0']],
      config: { SW1: `hostname SW1\n${vlanDb}\n${accessCfg('fa0/1 - 2', 'fa0/3 - 4')}`, R1: 'hostname R1' },
    },
    checks: [
      { kind: 'trunk', device: 'SW1', iface: 'g0/1' },
      { kind: 'iface', device: 'R1', iface: 'g0/0.10', ip: '192.168.10.1', up: true },
      { kind: 'iface', device: 'R1', iface: 'g0/0.20', ip: '192.168.20.1', up: true },
      { kind: 'ping', from: 'PC1', to: '192.168.20.13' },
      { kind: 'ping', from: 'PC4', to: '192.168.10.12' },
    ],
  },
  {
    id: 'lab-16',
    num: 16,
    title: 'Configure DHCP',
    level: 'Intermediate',
    topic: 'm4-dhcp',
    objective: 'Make R1 a DHCP server for the LAN, exclude reserved addresses, and get the PCs to obtain their IP settings automatically.',
    devices: ['1 x Router', '1 x Switch', '2 x PC (DHCP)', '1 x Printer'],
    diagram: `PC1(DHCP) PC2(DHCP) Printer 192.168.1.5
     \\      |      /
       [  SW1  ] -- G0/0 [R1] 192.168.1.1`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
      { device: 'Printer1', iface: 'Fa0', ip: '192.168.1.5', mask: '255.255.255.0', note: 'static, excluded' },
      { device: 'PC1/PC2', iface: 'Fa0', ip: 'DHCP (192.168.1.11+)', mask: '255.255.255.0', gw: '192.168.1.1' },
    ],
    steps: [
      'On PC1 run `ipconfig /renew` - it fails and the PC uses APIPA (169.254.x.x).',
      'R1: `ip dhcp excluded-address 192.168.1.1 192.168.1.10`.',
      '`ip dhcp pool LAN`, `network 192.168.1.0 255.255.255.0`, `default-router 192.168.1.1`, `dns-server 8.8.8.8`, `exit`.',
      'On PC1 and PC2: `ipconfig /renew` (or Config tab > DHCP > Renew). Packet flow shows the four messages: Discover, Offer, Request, Ack (DORA).',
      'R1: `show ip dhcp binding`.',
    ],
    config: [{ device: 'R1', commands: 'ip dhcp excluded-address 192.168.1.1 192.168.1.10\nip dhcp pool LAN\n network 192.168.1.0 255.255.255.0\n default-router 192.168.1.1\n dns-server 8.8.8.8\n exit' }],
    verify: ['show ip dhcp binding', 'show ip dhcp pool', 'ipconfig /all (PC)'],
    expected: `R1#show ip dhcp binding
IP address       Client-ID/              Lease expiration        Type
                 Hardware address
192.168.1.11     0100.10...              --                      Automatic`,
    errors: ['No default-router: PCs get an IP but cannot leave the LAN.', 'Not excluding the gateway/printer addresses.', 'Pool network not matching the interface subnet.'],
    start: {
      devices: [at('PC1', 'pc', 0, 0.3), at('PC2', 'pc', 0, 1.3), at('Printer1', 'printer', 0, 2.3), at('SW1', 'switch', 1.3, 1.3), at('R1', 'router', 2.6, 1.3)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['PC2', 'fa0', 'SW1', 'fa0/2'],
        ['Printer1', 'fa0', 'SW1', 'fa0/3'],
        ['SW1', 'g0/1', 'R1', 'g0/0'],
      ],
      config: { R1: 'hostname R1\ninterface g0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown' },
      hosts: { PC1: { dhcp: true }, PC2: { dhcp: true }, Printer1: { ip: '192.168.1.5', gw: '192.168.1.1' } },
    },
    solveHosts: (t) => renew(t, 'PC1', 'PC2'),
    checks: [
      { kind: 'config', device: 'R1', regex: '^ip dhcp excluded-address 192\\.168\\.1\\.1', label: 'Gateway/printer range excluded' },
      { kind: 'dhcp', device: 'PC1' },
      { kind: 'dhcp', device: 'PC2' },
      { kind: 'ping', from: 'PC1', to: '192.168.1.1' },
      { kind: 'ping', from: 'PC2', to: '192.168.1.5' },
    ],
  },
  {
    id: 'lab-17',
    num: 17,
    title: 'Configure Static Routing',
    level: 'Intermediate',
    topic: 'm3-static',
    objective: 'Connect two LANs behind two routers with static routes in both directions.',
    devices: ['2 x Router', '2 x Switch', '2 x PC'],
    diagram: `LAN1 192.168.1.0/24 --[R1] .1 --10.0.12.0/30-- .2 [R2]-- LAN2 192.168.2.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
      { device: 'R1', iface: 'G0/1', ip: '10.0.12.1', mask: '255.255.255.252' },
      { device: 'R2', iface: 'G0/1', ip: '10.0.12.2', mask: '255.255.255.252' },
      { device: 'R2', iface: 'G0/0', ip: '192.168.2.1', mask: '255.255.255.0' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.2.10', mask: '255.255.255.0', gw: '192.168.2.1' },
    ],
    steps: [
      'Ping PC1 -> PC2: fails. On R1 `show ip route` has no route to 192.168.2.0.',
      'R1: `ip route 192.168.2.0 255.255.255.0 10.0.12.2`.',
      'Ping again - still fails! Packet Flow shows R2 has no route back to 192.168.1.0.',
      'R2: `ip route 192.168.1.0 255.255.255.0 10.0.12.1`.',
      'Ping and `tracert 192.168.2.10` from PC1.',
    ],
    config: [
      { device: 'R1', commands: 'ip route 192.168.2.0 255.255.255.0 10.0.12.2' },
      { device: 'R2', commands: 'ip route 192.168.1.0 255.255.255.0 10.0.12.1' },
    ],
    verify: ['show ip route', 'show ip route static', 'traceroute 192.168.2.10'],
    expected: `S        192.168.2.0/24 [1/0] via 10.0.12.2`,
    errors: ['Only one direction configured.', 'Next hop = own interface IP.', 'Wrong mask.'],
    start: twoRouters(),
    checks: [
      { kind: 'route', device: 'R1', prefix: '192.168.2.0/24', code: 'S' },
      { kind: 'route', device: 'R2', prefix: '192.168.1.0/24', code: 'S' },
      { kind: 'ping', from: 'PC1', to: '192.168.2.10' },
    ],
  },
  {
    id: 'lab-18',
    num: 18,
    title: 'Configure Default Routing',
    level: 'Intermediate',
    topic: 'm3-default',
    objective: 'A branch router (R1) has one way out. Replace many specific routes with a single default route to HQ (R2).',
    devices: ['2 x Router', '2 x Switch', '2 x PC'],
    diagram: `Branch LAN --[R1] ===> [R2 HQ] -- HQ LAN 192.168.2.0/24
                          Lo0 10.10.10.1/24, Lo1 172.16.0.1/24 (other HQ networks)`,
    ipTable: [
      { device: 'R2', iface: 'Lo0', ip: '10.10.10.1', mask: '255.255.255.0' },
      { device: 'R2', iface: 'Lo1', ip: '172.16.0.1', mask: '255.255.255.0' },
    ],
    steps: ['R2 already has a route back to the branch. R1 knows nothing beyond its own networks.', 'R1: `ip route 0.0.0.0 0.0.0.0 10.0.12.2`.', '`show ip route` - "Gateway of last resort is 10.0.12.2" and an S* route.', 'From PC1 ping 192.168.2.10, 10.10.10.1 and 172.16.0.1.'],
    config: [{ device: 'R1', commands: 'ip route 0.0.0.0 0.0.0.0 10.0.12.2' }],
    verify: ['show ip route', 'ping 172.16.0.1'],
    expected: `Gateway of last resort is 10.0.12.2 to network 0.0.0.0
S*    0.0.0.0/0 [1/0] via 10.0.12.2`,
    errors: ['Default route pointing to the branch LAN.', 'Using "ip default-gateway" on a router.'],
    start: twoRouters('', 'interface loopback0\n ip address 10.10.10.1 255.255.255.0\ninterface loopback1\n ip address 172.16.0.1 255.255.255.0\nip route 192.168.1.0 255.255.255.0 10.0.12.1'),
    checks: [
      { kind: 'route', device: 'R1', prefix: '0.0.0.0/0', code: 'S' },
      { kind: 'ping', from: 'PC1', to: '192.168.2.10' },
      { kind: 'ping', from: 'PC1', to: '10.10.10.1' },
      { kind: 'ping', from: 'PC1', to: '172.16.0.1' },
    ],
  },
  {
    id: 'lab-19',
    num: 19,
    title: 'Configure OSPF',
    level: 'Intermediate',
    topic: 'm3-ospf',
    objective: 'Run single-area OSPF on three routers so every LAN is reachable and traffic reroutes automatically when a link fails.',
    devices: ['3 x Router', '3 x PC'],
    diagram: `            PC1
             |
            [R1] 1.1.1.1
  10.0.12.0/30 /  \\ 10.0.13.0/30
            [R2]--[R3]
     2.2.2.2  10.0.23.0/30  3.3.3.3
       |                |
      PC2              PC3`,
    ipTable: [
      { device: 'R1', iface: 'G0/0 / G0/1 / G0/2', ip: '192.168.1.1 / 10.0.12.1 / 10.0.13.1', mask: '/24 /30 /30' },
      { device: 'R2', iface: 'G0/0 / G0/1 / G0/2', ip: '192.168.2.1 / 10.0.12.2 / 10.0.23.1', mask: '/24 /30 /30' },
      { device: 'R3', iface: 'G0/0 / G0/1 / G0/2', ip: '192.168.3.1 / 10.0.13.2 / 10.0.23.2', mask: '/24 /30 /30' },
    ],
    steps: [
      'R1: `router ospf 1`, `router-id 1.1.1.1`, `network 192.168.1.0 0.0.0.255 area 0`, `network 10.0.12.0 0.0.0.3 area 0`, `network 10.0.13.0 0.0.0.3 area 0`, `passive-interface g0/0`.',
      'R2 and R3: the same with their own networks and router IDs 2.2.2.2 / 3.3.3.3.',
      '`show ip ospf neighbor` on each router: 2 neighbours in FULL state.',
      '`show ip route ospf` on R1: routes to 192.168.2.0 and 192.168.3.0 (and 10.0.23.0).',
      'Ping PC1 -> PC3. Then shut R1 G0/2 and ping again - OSPF reroutes via R2.',
    ],
    config: [
      { device: 'R1', commands: 'router ospf 1\n router-id 1.1.1.1\n network 192.168.1.0 0.0.0.255 area 0\n network 10.0.12.0 0.0.0.3 area 0\n network 10.0.13.0 0.0.0.3 area 0\n passive-interface g0/0' },
      { device: 'R2', commands: 'router ospf 1\n router-id 2.2.2.2\n network 192.168.2.0 0.0.0.255 area 0\n network 10.0.12.0 0.0.0.3 area 0\n network 10.0.23.0 0.0.0.3 area 0\n passive-interface g0/0' },
      { device: 'R3', commands: 'router ospf 1\n router-id 3.3.3.3\n network 192.168.3.0 0.0.0.255 area 0\n network 10.0.13.0 0.0.0.3 area 0\n network 10.0.23.0 0.0.0.3 area 0\n passive-interface g0/0' },
    ],
    verify: ['show ip ospf neighbor', 'show ip route ospf', 'show ip protocols', 'show ip ospf interface brief'],
    expected: `Neighbor ID     Pri   State           Dead Time   Address         Interface
2.2.2.2           1   FULL/DR         00:00:35    10.0.12.2       GigabitEthernet0/1
3.3.3.3           1   FULL/DR         00:00:33    10.0.13.2       GigabitEthernet0/2`,
    errors: ['Subnet mask instead of wildcard in "network".', 'Forgetting the LAN network statement (LAN not advertised).', 'Different area numbers on the two ends of a link.'],
    start: ospfTriangle(),
    checks: [
      { kind: 'ospfNbr', device: 'R1', count: 2 },
      { kind: 'ospfNbr', device: 'R2', count: 2 },
      { kind: 'ospfNbr', device: 'R3', count: 2 },
      { kind: 'route', device: 'R1', prefix: '192.168.3.0/24', code: 'O' },
      { kind: 'route', device: 'R3', prefix: '192.168.2.0/24', code: 'O' },
      { kind: 'config', device: 'R1', regex: 'passive-interface GigabitEthernet0/0', label: 'R1 LAN interface is passive' },
      { kind: 'ping', from: 'PC1', to: '192.168.3.10' },
      { kind: 'ping', from: 'PC2', to: '192.168.3.10' },
    ],
  },
  {
    id: 'lab-20',
    num: 20,
    title: 'Configure EtherChannel (LACP)',
    level: 'Intermediate',
    topic: 'm2-etherchannel',
    objective: 'Bundle two links between switches into one LACP Port-channel and make it a trunk.',
    devices: ['2 x Switch', '2 x PC'],
    diagram: `PC1 --[SW1] Gi0/1 ===== Gi0/1 [SW2]-- PC2
             Gi0/2 ===== Gi0/2
                 Port-channel 1 (LACP)`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.1.20', mask: '255.255.255.0' },
    ],
    steps: [
      'Before: `show spanning-tree` on SW2 - one of the two links is blocked (BLK) by STP.',
      'SW1: `interface range g0/1 - 2`, `channel-group 1 mode active`, then `interface port-channel 1`, `switchport mode trunk`.',
      'SW2: `interface range g0/1 - 2`, `channel-group 1 mode passive`, `interface port-channel 1`, `switchport mode trunk`.',
      '`show etherchannel summary` - Po1(SU) with Gi0/1(P) Gi0/2(P). `show spanning-tree` - only Po1, forwarding.',
      'Ping PC1 -> PC2. Then shut one member and ping again.',
    ],
    config: [
      { device: 'SW1', commands: 'interface range g0/1 - 2\n channel-group 1 mode active\ninterface port-channel 1\n switchport mode trunk' },
      { device: 'SW2', commands: 'interface range g0/1 - 2\n channel-group 1 mode passive\ninterface port-channel 1\n switchport mode trunk' },
    ],
    verify: ['show etherchannel summary', 'show interfaces trunk', 'show spanning-tree'],
    expected: `Group  Port-channel  Protocol    Ports
------+-------------+-----------+------------------------
1      Po1(SU)         LACP      Gi0/1(P) Gi0/2(P)`,
    errors: ['passive on both sides.', 'Different trunk/access settings on member ports.', 'Configuring the trunk only on one physical port.'],
    start: {
      devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1.3, 1), at('SW2', 'switch', 3, 1), at('PC2', 'pc', 4.3, 1)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['SW1', 'g0/1', 'SW2', 'g0/1', 'copper-cross'],
        ['SW1', 'g0/2', 'SW2', 'g0/2', 'copper-cross'],
        ['SW2', 'fa0/1', 'PC2', 'fa0'],
      ],
      config: { SW1: 'hostname SW1', SW2: 'hostname SW2' },
      hosts: { PC1: { ip: '192.168.1.10' }, PC2: { ip: '192.168.1.20' } },
    },
    checks: [
      { kind: 'channel', device: 'SW1', po: 1 },
      { kind: 'channel', device: 'SW2', po: 1 },
      { kind: 'trunk', device: 'SW1', iface: 'Port-channel1' },
      { kind: 'config', device: 'SW1', regex: 'channel-group 1 mode active', label: 'SW1 uses LACP active' },
      { kind: 'ping', from: 'PC1', to: '192.168.1.20' },
    ],
  },
  {
    id: 'lab-21',
    num: 21,
    title: 'Configure STP',
    level: 'Intermediate',
    topic: 'm2-stp',
    objective: 'Control the spanning-tree topology: make SW1 the root bridge, SW2 the backup root, and protect PC ports with PortFast and BPDU Guard.',
    devices: ['3 x Switch (triangle)', '3 x PC'],
    diagram: `          [SW1]  <- should be root
         /     \\
     [SW2]-----[SW3]  <- currently root (priority 28672)
      PC2       PC3`,
    ipTable: [],
    steps: [
      'Run `show spanning-tree` on all switches. SW3 is root because someone set its priority to 28672.',
      'SW1: `spanning-tree vlan 1 root primary` (sets a lower priority than the current root).',
      'SW2: `spanning-tree vlan 1 root secondary`.',
      'Check `show spanning-tree` again: SW1 "This bridge is the root". Find the alternate (BLK) port - it moved.',
      'On SW2 and SW3 PC ports (Fa0/1): `spanning-tree portfast` and `spanning-tree bpduguard enable`.',
      'Ping PC2 -> PC3.',
    ],
    config: [
      { device: 'SW1', commands: 'spanning-tree vlan 1 root primary\ninterface fa0/1\n spanning-tree portfast\n spanning-tree bpduguard enable' },
      { device: 'SW2', commands: 'spanning-tree vlan 1 root secondary\ninterface fa0/1\n spanning-tree portfast\n spanning-tree bpduguard enable' },
      { device: 'SW3', commands: 'interface fa0/1\n spanning-tree portfast\n spanning-tree bpduguard enable' },
    ],
    verify: ['show spanning-tree', 'show spanning-tree vlan 1'],
    expected: `VLAN0001
  Root ID    Priority    24577
             Address     0010.0a00.0001
             This bridge is the root`,
    errors: ['Priority that is not a multiple of 4096.', 'PortFast on an inter-switch link.'],
    start: {
      devices: [at('SW1', 'switch', 2, 0.2), at('SW2', 'switch', 1, 1.5), at('SW3', 'switch', 3, 1.5), at('PC1', 'pc', 2, -0.9), at('PC2', 'pc', 0, 2.5), at('PC3', 'pc', 4, 2.5)],
      links: [
        ['SW1', 'g0/1', 'SW2', 'g0/1', 'copper-cross'],
        ['SW1', 'g0/2', 'SW3', 'g0/1', 'copper-cross'],
        ['SW2', 'g0/2', 'SW3', 'g0/2', 'copper-cross'],
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['PC2', 'fa0', 'SW2', 'fa0/1'],
        ['PC3', 'fa0', 'SW3', 'fa0/1'],
      ],
      config: { SW1: 'hostname SW1', SW2: 'hostname SW2', SW3: 'hostname SW3\nspanning-tree vlan 1 priority 28672' },
      hosts: { PC1: { ip: '192.168.1.1' }, PC2: { ip: '192.168.1.2' }, PC3: { ip: '192.168.1.3' } },
    },
    checks: [
      { kind: 'stpRoot', device: 'SW1', vlan: 1 },
      { kind: 'config', device: 'SW2', regex: 'spanning-tree vlan 1 priority (28672|24576|20480|16384|12288|8192|4096)', label: 'SW2 is configured as secondary root' },
      { kind: 'config', device: 'SW2', regex: '^interface FastEthernet0/1\\n(?: .*\\n)*? spanning-tree portfast', label: 'SW2 Fa0/1 PortFast' },
      { kind: 'config', device: 'SW3', regex: '^interface FastEthernet0/1\\n(?: .*\\n)*? spanning-tree bpduguard enable', label: 'SW3 Fa0/1 BPDU Guard' },
      { kind: 'ping', from: 'PC2', to: '192.168.1.3' },
    ],
  },
  {
    id: 'lab-22',
    num: 22,
    title: 'Configure SSH',
    level: 'Intermediate',
    topic: 'm4-ssh',
    objective: 'Enable secure remote management of R1 with SSH version 2 and local user authentication, and disable Telnet.',
    devices: ['1 x Router', '1 x Switch', '1 x PC (admin)'],
    diagram: `Admin PC 192.168.1.10 --[SW1]-- G0/0 [R1] 192.168.1.1`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1' },
    ],
    steps: [
      'From PC1: `ssh -l admin 192.168.1.1` - connection refused (SSH not configured).',
      'R1: `ip domain-name packetshala.local`, `crypto key generate rsa modulus 1024`.',
      '`ip ssh version 2`, `username admin privilege 15 secret Cisco123`.',
      '`line vty 0 4`, `login local`, `transport input ssh`.',
      'From PC1: `ssh -l admin 192.168.1.1`, password Cisco123. You land in privileged mode (privilege 15). Type `exit` to close.',
      'Try `telnet 192.168.1.1` - refused.',
    ],
    config: [
      {
        device: 'R1',
        commands: `ip domain-name packetshala.local
crypto key generate rsa modulus 1024
ip ssh version 2
username admin privilege 15 secret Cisco123
line vty 0 4
 login local
 transport input ssh`,
      },
    ],
    verify: ['show ip ssh', 'show ssh', 'show running-config | section vty'],
    expected: `R1#show ip ssh
SSH Enabled - version 2.0
Authentication timeout: 120 secs; Authentication retries: 3`,
    errors: ['No domain name (key generation fails).', '"login" instead of "login local".', 'Forgetting the user account.'],
    start: {
      devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1.3, 1), at('R1', 'router', 2.6, 1)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['SW1', 'g0/1', 'R1', 'g0/0'],
      ],
      config: { R1: 'hostname R1\ninterface g0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown' },
      hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' } },
    },
    checks: [
      { kind: 'ssh', from: 'PC1', to: '192.168.1.1', user: 'admin', password: 'Cisco123' },
      { kind: 'config', device: 'R1', regex: 'transport input ssh', label: 'VTY lines accept SSH only' },
      { kind: 'config', device: 'R1', regex: '^ip ssh version 2', label: 'SSH version 2' },
    ],
  },
  {
    id: 'lab-23',
    num: 23,
    title: 'Configure Static NAT',
    level: 'Intermediate',
    topic: 'm4-nat',
    objective: 'Give the internal web server a fixed public identity (static NAT 192.168.1.100 <-> 203.0.113.5) so it can reach the Internet with a predictable public address.',
    devices: ['1 x Router (edge)', '1 x Switch', '1 x Server', '1 x Internet'],
    diagram: `Server1 192.168.1.100 --[SW1]-- G0/0 [R1] G0/1 203.0.113.2 --- Internet (8.8.8.8, www.example.com)
                     inside                   outside`,
    ipTable: [
      { device: 'R1', iface: 'G0/0 (inside)', ip: '192.168.1.1', mask: '255.255.255.0' },
      { device: 'R1', iface: 'G0/1 (outside)', ip: '203.0.113.2', mask: '255.255.255.252' },
      { device: 'Server1', iface: 'Fa0', ip: '192.168.1.100', mask: '255.255.255.0', gw: '192.168.1.1', note: 'public 203.0.113.5' },
    ],
    steps: [
      'From Server1 ping 8.8.8.8: fails - the Internet drops private source addresses (see Packet Flow).',
      'R1: `interface g0/0`, `ip nat inside`; `interface g0/1`, `ip nat outside`.',
      '`ip nat inside source static 192.168.1.100 203.0.113.5`.',
      'Ping 8.8.8.8 from Server1 again. On R1: `show ip nat translations`.',
    ],
    config: [{ device: 'R1', commands: 'interface g0/0\n ip nat inside\ninterface g0/1\n ip nat outside\n exit\nip nat inside source static 192.168.1.100 203.0.113.5' }],
    verify: ['show ip nat translations', 'show ip nat statistics'],
    expected: `Pro  Inside global      Inside local       Outside local      Outside global
---  203.0.113.5        192.168.1.100      ---                ---
icmp 203.0.113.5:1      192.168.1.100:1    8.8.8.8:1          8.8.8.8:1`,
    errors: ['inside/outside swapped.', 'Typo in the inside local address.'],
    start: edge({ Server1: { ip: '192.168.1.100' } }),
    checks: [
      { kind: 'config', device: 'R1', regex: 'ip nat inside source static 192\\.168\\.1\\.100 203\\.0\\.113\\.5', label: 'static NAT mapping' },
      { kind: 'ping', from: 'Server1', to: '8.8.8.8' },
      { kind: 'http', from: 'Server1', url: 'http://www.example.com' },
    ],
  },
  {
    id: 'lab-24',
    num: 24,
    title: 'Configure PAT (NAT Overload)',
    level: 'Intermediate',
    topic: 'm4-pat',
    objective: 'Let every office PC reach the Internet through the single public IP of R1 G0/1 using PAT.',
    devices: ['1 x Router (edge)', '1 x Switch', '3 x PC', '1 x Internet'],
    diagram: `PC1..PC3 192.168.1.0/24 --[SW1]-- [R1] 203.0.113.2 --- Internet`,
    ipTable: [{ device: 'PCs', iface: 'Fa0', ip: '192.168.1.11-13', mask: '255.255.255.0', gw: '192.168.1.1', note: 'DNS 8.8.8.8' }],
    steps: [
      'R1: `access-list 1 permit 192.168.1.0 0.0.0.255`.',
      '`ip nat inside source list 1 interface g0/1 overload`.',
      '`interface g0/0`, `ip nat inside`; `interface g0/1`, `ip nat outside`.',
      'From every PC: ping 8.8.8.8, and open http://www.example.com in the Web Browser.',
      'R1: `show ip nat translations` - all use 203.0.113.2 with different ports.',
    ],
    config: [{ device: 'R1', commands: 'access-list 1 permit 192.168.1.0 0.0.0.255\nip nat inside source list 1 interface g0/1 overload\ninterface g0/0\n ip nat inside\ninterface g0/1\n ip nat outside' }],
    verify: ['show ip nat translations', 'show ip nat statistics', 'show access-lists'],
    expected: `Pro  Inside global      Inside local       Outside local      Outside global
icmp 203.0.113.2:1024   192.168.1.11:1     8.8.8.8:1          8.8.8.8:1
icmp 203.0.113.2:1025   192.168.1.12:1     8.8.8.8:1          8.8.8.8:1`,
    errors: ['Missing "overload".', 'ACL with a subnet mask (255.255.255.0) instead of a wildcard.', 'NAT on the wrong interface.'],
    start: edge({ PC1: { ip: '192.168.1.11' }, PC2: { ip: '192.168.1.12' }, PC3: { ip: '192.168.1.13' } }),
    checks: [
      { kind: 'config', device: 'R1', regex: 'ip nat inside source list \\S+ interface GigabitEthernet0/1 overload', label: 'PAT on G0/1 with overload' },
      { kind: 'ping', from: 'PC1', to: '8.8.8.8' },
      { kind: 'ping', from: 'PC2', to: '8.8.8.8' },
      { kind: 'ping', from: 'PC3', to: '1.1.1.1' },
      { kind: 'http', from: 'PC1', url: 'http://www.example.com' },
    ],
  },
  {
    id: 'lab-25',
    num: 25,
    title: 'Configure a Standard ACL',
    level: 'Intermediate',
    topic: 'm5-std-acl',
    objective: 'Block PC2 (192.168.1.20) from reaching the server LAN while allowing all other hosts. Place the standard ACL close to the destination.',
    devices: ['1 x Router', '2 x Switch', '3 x PC', '1 x Server'],
    diagram: `PC1 .10, PC2 .20 --[SW1]-- G0/0 [R1] G0/1 --[SW2]-- Server1 .100, PC3
192.168.1.0/24                          192.168.2.0/24`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.1.20', mask: '255.255.255.0', gw: '192.168.1.1', note: 'must be blocked' },
      { device: 'Server1', iface: 'Fa0', ip: '192.168.2.100', mask: '255.255.255.0', gw: '192.168.2.1' },
    ],
    steps: [
      'R1: `access-list 10 deny host 192.168.1.20`, `access-list 10 permit any`.',
      'Apply it on the interface toward the destination, outbound: `interface g0/1`, `ip access-group 10 out`.',
      'Test: PC1 -> Server1 works, PC2 -> Server1 fails with "Destination host unreachable" (U).',
      '`show access-lists` - match counters increase.',
    ],
    config: [{ device: 'R1', commands: 'access-list 10 deny host 192.168.1.20\naccess-list 10 permit any\ninterface g0/1\n ip access-group 10 out' }],
    verify: ['show access-lists', 'show ip interface g0/1', 'ping (PC1, PC2)'],
    expected: `Standard IP access list 10
    10 deny   host 192.168.1.20 (4 matches)
    20 permit any (8 matches)`,
    errors: ['Forgetting "permit any" - the implicit deny blocks everyone.', 'Applying it inbound on G0/0 (blocks PC2 from everything, even the Internet).', 'Using the wrong direction.'],
    start: aclNet(),
    checks: [
      { kind: 'ping', from: 'PC1', to: '192.168.2.100' },
      { kind: 'ping', from: 'PC2', to: '192.168.2.100', expect: false },
      { kind: 'ping', from: 'PC2', to: '192.168.1.1', label: 'PC2 can still reach its gateway' },
      { kind: 'config', device: 'R1', regex: 'ip access-group \\S+ out', label: 'ACL applied outbound (near the destination)' },
    ],
  },
  {
    id: 'lab-26',
    num: 26,
    title: 'Configure an Extended ACL',
    level: 'Intermediate',
    topic: 'm5-ext-acl',
    objective: 'From LAN 1, allow only web (HTTP/HTTPS) access to Server1 - block ping to the server - while all other traffic stays allowed. Place the ACL near the source.',
    devices: ['1 x Router', '2 x Switch', '3 x PC', '1 x Server (HTTP)'],
    diagram: `LAN1 192.168.1.0/24 --G0/0 [R1] G0/1-- Server1 192.168.2.100 (web)`,
    ipTable: [{ device: 'Server1', iface: 'Fa0', ip: '192.168.2.100', mask: '255.255.255.0', gw: '192.168.2.1', note: 'HTTP enabled' }],
    steps: [
      'R1: `ip access-list extended LAN1_IN`.',
      '`permit tcp 192.168.1.0 0.0.0.255 host 192.168.2.100 eq 80`',
      '`permit tcp 192.168.1.0 0.0.0.255 host 192.168.2.100 eq 443`',
      '`deny ip 192.168.1.0 0.0.0.255 host 192.168.2.100`',
      '`permit ip any any`, `exit`.',
      '`interface g0/0`, `ip access-group LAN1_IN in`.',
      'PC1 Web Browser: http://192.168.2.100 works; `ping 192.168.2.100` fails; `ping 192.168.2.10` (PC3) works.',
    ],
    config: [
      {
        device: 'R1',
        commands: `ip access-list extended LAN1_IN
 permit tcp 192.168.1.0 0.0.0.255 host 192.168.2.100 eq 80
 permit tcp 192.168.1.0 0.0.0.255 host 192.168.2.100 eq 443
 deny ip 192.168.1.0 0.0.0.255 host 192.168.2.100
 permit ip any any
 exit
interface g0/0
 ip access-group LAN1_IN in`,
      },
    ],
    verify: ['show access-lists', 'show ip interface g0/0'],
    expected: `Extended IP access list LAN1_IN
    10 permit tcp 192.168.1.0 0.0.0.255 host 192.168.2.100 eq www (3 matches)
    30 deny ip 192.168.1.0 0.0.0.255 host 192.168.2.100 (4 matches)
    40 permit ip any any (6 matches)`,
    errors: ['Wrong order: deny before permit tcp eq 80.', 'Using "eq 80" on the source side.', 'Applying it outbound on G0/0.'],
    start: aclNet(),
    checks: [
      { kind: 'http', from: 'PC1', url: 'http://192.168.2.100' },
      { kind: 'ping', from: 'PC1', to: '192.168.2.100', expect: false },
      { kind: 'ping', from: 'PC1', to: '192.168.2.10', label: 'Other traffic still allowed (PC1 -> PC3)' },
      { kind: 'config', device: 'R1', regex: 'ip access-group \\S+ in', label: 'ACL applied inbound (near the source)' },
    ],
  },
];

export const _helpers = { pings };
