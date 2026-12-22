import type { Lab } from '../types';
import type { ScenarioSpec } from '../../engine/scenario';
import { at, renew } from './helpers';
import { ospfTriangle, twoSwitch } from './intermediate';

// ---------------------------------------------------------------------------
const ospfSquare = (): ScenarioSpec => ({
  devices: [
    at('Internet', 'internet', 0, 0),
    at('R1', 'router', 1.3, 0.6),
    at('R2', 'router', 3.3, 0.6),
    at('R3', 'router', 3.3, 2.2),
    at('R4', 'router', 1.3, 2.2),
    at('PC1', 'pc', 1.3, -0.6),
    at('PC3', 'pc', 4.6, 2.2),
    at('PC4', 'pc', 0, 2.2),
  ],
  links: [
    ['R1', 'g0/2', 'Internet', 'Ethernet0'],
    ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
    ['R2', 'g0/2', 'R3', 'g0/1', 'copper-cross'],
    ['R3', 'g0/2', 'R4', 'g0/2', 'copper-cross'],
    ['R1', 's0/1/0', 'R4', 's0/1/0', 'serial'],
    ['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'],
    ['PC3', 'fa0', 'R3', 'g0/0', 'copper-cross'],
    ['PC4', 'fa0', 'R4', 'g0/0', 'copper-cross'],
  ],
  config: {
    R1: `hostname R1
interface loopback0
 ip address 1.1.1.1 255.255.255.255
interface g0/0
 ip address 192.168.1.1 255.255.255.0
 ip nat inside
 no shutdown
interface g0/1
 ip address 10.0.12.1 255.255.255.252
 ip nat inside
 no shutdown
interface s0/1/0
 ip address 10.0.14.1 255.255.255.252
 clock rate 64000
 ip nat inside
 no shutdown
interface g0/2
 description ISP
 ip address 203.0.113.2 255.255.255.252
 ip nat outside
 no shutdown
ip route 0.0.0.0 0.0.0.0 203.0.113.1
access-list 1 permit 192.168.0.0 0.0.255.255
ip nat inside source list 1 interface g0/2 overload`,
    R2: `hostname R2
interface loopback0
 ip address 2.2.2.2 255.255.255.255
interface g0/1
 ip address 10.0.12.2 255.255.255.252
 no shutdown
interface g0/2
 ip address 10.0.23.1 255.255.255.252
 no shutdown`,
    R3: `hostname R3
interface loopback0
 ip address 3.3.3.3 255.255.255.255
interface g0/0
 ip address 192.168.3.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 10.0.23.2 255.255.255.252
 no shutdown
interface g0/2
 ip address 10.0.34.1 255.255.255.252
 no shutdown`,
    R4: `hostname R4
interface loopback0
 ip address 4.4.4.4 255.255.255.255
interface g0/0
 ip address 192.168.4.1 255.255.255.0
 no shutdown
interface g0/2
 ip address 10.0.34.2 255.255.255.252
 no shutdown
interface s0/1/0
 ip address 10.0.14.2 255.255.255.252
 no shutdown`,
  },
  hosts: {
    PC1: { ip: '192.168.1.10', gw: '192.168.1.1', dns: '8.8.8.8' },
    PC3: { ip: '192.168.3.10', gw: '192.168.3.1', dns: '8.8.8.8' },
    PC4: { ip: '192.168.4.10', gw: '192.168.4.1', dns: '8.8.8.8' },
  },
});

const ospfAll = (lan: string, extra = '') =>
  ['router ospf 1', ' auto-cost reference-bandwidth 10000', ' network 10.0.0.0 0.0.255.255 area 0', ...(lan ? [` network ${lan} 0.0.0.255 area 0`, ' passive-interface g0/0'] : []), ...(extra ? [extra] : [])].join('\n');

// ---------------------------------------------------------------------------
const v6Net = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1, 1), at('R1', 'router', 2, 1), at('R2', 'router', 3.4, 1), at('SW2', 'switch', 4.4, 1), at('PC2', 'pc', 5.4, 1)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
    ['R2', 'g0/0', 'SW2', 'g0/1'],
    ['PC2', 'fa0', 'SW2', 'fa0/1'],
  ],
  config: { R1: 'hostname R1\ninterface g0/0\n no shutdown\ninterface g0/1\n no shutdown', R2: 'hostname R2\ninterface g0/0\n no shutdown\ninterface g0/1\n no shutdown', SW1: 'hostname SW1', SW2: 'hostname SW2' },
  hosts: { PC1: { ipv6: 'auto' }, PC2: { ipv6: '2001:DB8:2::10/64', gw6: '2001:DB8:2::1' } },
});

const eigrpNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1, 1), at('R1', 'router', 2, 1), at('R2', 'router', 3, 0.3), at('R3', 'router', 4, 1), at('SW2', 'switch', 5, 1), at('PC2', 'pc', 6, 1)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
    ['R2', 'g0/2', 'R3', 'g0/1', 'copper-cross'],
    ['R3', 'g0/0', 'SW2', 'g0/1'],
    ['PC2', 'fa0', 'SW2', 'fa0/1'],
  ],
  config: {
    R1: 'hostname R1\ninterface g0/0\n ip address 192.168.10.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 10.0.12.1 255.255.255.252\n no shutdown',
    R2: 'hostname R2\ninterface g0/1\n ip address 10.0.12.2 255.255.255.252\n no shutdown\ninterface g0/2\n ip address 10.0.23.1 255.255.255.252\n no shutdown',
    R3: 'hostname R3\ninterface g0/1\n ip address 10.0.23.2 255.255.255.252\n no shutdown\ninterface g0/0\n ip address 192.168.30.1 255.255.255.0\n no shutdown',
    SW1: 'hostname SW1',
    SW2: 'hostname SW2',
  },
  hosts: { PC1: { ip: '192.168.10.10', gw: '192.168.10.1' }, PC2: { ip: '192.168.30.10', gw: '192.168.30.1' } },
});

// ---------------------------------------------------------------------------
const enterpriseVlans = `vlan 10
 name STAFF
vlan 20
 name SALES
vlan 30
 name GUEST
vlan 50
 name SERVERS
exit`;

const vlanEnterprise = (): ScenarioSpec => ({
  devices: [
    at('MLS1', 'l3switch', 2.5, 0),
    at('ASW1', 'switch', 1, 1.3),
    at('ASW2', 'switch', 4, 1.3),
    at('Server1', 'server', 4.2, 0),
    at('PC1', 'pc', 0.3, 2.5),
    at('PC2', 'pc', 1.6, 2.5),
    at('PC3', 'pc', 3.4, 2.5),
    at('Laptop4', 'laptop', 4.7, 2.5),
  ],
  links: [
    ['MLS1', 'g1/0/1', 'ASW1', 'g0/1', 'copper-cross'],
    ['MLS1', 'g1/0/2', 'ASW2', 'g0/1', 'copper-cross'],
    ['MLS1', 'g1/0/10', 'Server1', 'fa0'],
    ['ASW1', 'fa0/1', 'PC1', 'fa0'],
    ['ASW1', 'fa0/2', 'PC2', 'fa0'],
    ['ASW2', 'fa0/1', 'PC3', 'fa0'],
    ['ASW2', 'fa0/2', 'Laptop4', 'fa0'],
  ],
  config: { MLS1: 'hostname MLS1', ASW1: 'hostname ASW1', ASW2: 'hostname ASW2' },
  hosts: { PC1: { dhcp: true }, PC2: { dhcp: true }, PC3: { dhcp: true }, Laptop4: { dhcp: true }, Server1: { ip: '192.168.50.10', gw: '192.168.50.1' } },
});

const mlsSolution = `ip routing
${enterpriseVlans}
interface range g1/0/1 - 2
 switchport trunk encapsulation dot1q
 switchport mode trunk
interface g1/0/10
 switchport mode access
 switchport access vlan 50
interface vlan 10
 ip address 192.168.10.1 255.255.255.0
 no shutdown
interface vlan 20
 ip address 192.168.20.1 255.255.255.0
 no shutdown
interface vlan 30
 ip address 192.168.30.1 255.255.255.0
 no shutdown
interface vlan 50
 ip address 192.168.50.1 255.255.255.0
 no shutdown
 exit
ip dhcp excluded-address 192.168.10.1 192.168.10.9
ip dhcp excluded-address 192.168.20.1 192.168.20.9
ip dhcp excluded-address 192.168.30.1 192.168.30.9
ip dhcp pool STAFF
 network 192.168.10.0 255.255.255.0
 default-router 192.168.10.1
 dns-server 192.168.50.10
ip dhcp pool SALES
 network 192.168.20.0 255.255.255.0
 default-router 192.168.20.1
 dns-server 192.168.50.10
ip dhcp pool GUEST
 network 192.168.30.0 255.255.255.0
 default-router 192.168.30.1
 dns-server 192.168.50.10
 exit`;

// ---------------------------------------------------------------------------
const hsrpNet = (): ScenarioSpec => ({
  devices: [
    at('PC1', 'pc', 0, 0.5),
    at('PC2', 'pc', 0, 1.7),
    at('SW1', 'switch', 1.2, 1.1),
    at('R1', 'router', 2.4, 0.4),
    at('R2', 'router', 2.4, 1.8),
    at('R3', 'router', 3.7, 1.1),
    at('SW2', 'switch', 4.8, 1.1),
    at('Server1', 'server', 5.8, 1.1),
  ],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/2'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['SW1', 'g0/2', 'R2', 'g0/0'],
    ['R1', 'g0/1', 'R3', 'g0/1', 'copper-cross'],
    ['R2', 'g0/1', 'R3', 'g0/2', 'copper-cross'],
    ['R3', 'g0/0', 'SW2', 'g0/1'],
    ['SW2', 'fa0/1', 'Server1', 'fa0'],
  ],
  config: {
    R1: `hostname R1
interface g0/0
 ip address 192.168.1.2 255.255.255.0
 no shutdown
interface g0/1
 ip address 10.0.13.1 255.255.255.252
 no shutdown
router ospf 1
 router-id 1.1.1.1
 network 192.168.1.0 0.0.0.255 area 0
 network 10.0.13.0 0.0.0.3 area 0`,
    R2: `hostname R2
interface g0/0
 ip address 192.168.1.3 255.255.255.0
 no shutdown
interface g0/1
 ip address 10.0.23.1 255.255.255.252
 no shutdown
router ospf 1
 router-id 2.2.2.2
 network 192.168.1.0 0.0.0.255 area 0
 network 10.0.23.0 0.0.0.3 area 0`,
    R3: `hostname R3
interface g0/0
 ip address 192.168.2.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 10.0.13.2 255.255.255.252
 no shutdown
interface g0/2
 ip address 10.0.23.2 255.255.255.252
 no shutdown
router ospf 1
 router-id 3.3.3.3
 network 192.168.2.0 0.0.0.255 area 0
 network 10.0.13.0 0.0.0.3 area 0
 network 10.0.23.0 0.0.0.3 area 0
 passive-interface g0/0`,
  },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.1.11', gw: '192.168.1.1' }, Server1: { ip: '192.168.2.100', gw: '192.168.2.1' } },
});

// ---------------------------------------------------------------------------
const brokenOspf = (): ScenarioSpec => {
  const s = ospfTriangle();
  s.config!.R1 += `
interface g0/2
 ip ospf hello-interval 5
router ospf 1
 router-id 1.1.1.1
 network 192.168.1.0 0.0.0.255 area 0
 network 10.0.12.0 0.0.0.3 area 0
 network 10.0.13.0 0.0.0.3 area 0
 passive-interface g0/0`;
  s.config!.R2 += `
router ospf 1
 router-id 2.2.2.2
 network 192.168.2.0 0.0.0.255 area 0
 network 10.0.12.0 0.0.0.3 area 1
 network 10.0.23.0 0.0.0.3 area 0
 passive-interface g0/0`;
  s.config!.R3 += `
router ospf 1
 router-id 3.3.3.3
 network 10.0.13.0 0.0.0.3 area 0
 network 10.0.23.0 0.0.0.3 area 0
 passive-interface g0/0`;
  return s;
};

const brokenSwitching = (): ScenarioSpec => twoSwitch(true, { SW1: 'interface fa0/1\n shutdown\ninterface g0/1\n switchport trunk allowed vlan 1,10', SW2: 'interface g0/1\n switchport mode access\ninterface fa0/11\n switchport access vlan 10' });

// ---------------------------------------------------------------------------
const secNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 0.4, 'AdminPC'), at('PC2', 'pc', 0, 1.6, 'UserPC'), at('SW1', 'switch', 1.3, 1), at('R1', 'router', 2.6, 1)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/2'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
  ],
  config: { SW1: 'hostname SW1', R1: 'hostname R1\ninterface g0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown' },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.1.20', gw: '192.168.1.1' } },
});

// ---------------------------------------------------------------------------
const enterprise = (): ScenarioSpec => ({
  devices: [
    at('Internet', 'internet', 5, 0),
    at('R1', 'router', 3.6, 0, 'EDGE'),
    at('MLS1', 'l3switch', 2.2, 0.6, 'CORE'),
    at('ASW1', 'switch', 1, 1.8),
    at('ASW2', 'switch', 3.4, 1.8),
    at('Server1', 'server', 0.6, 0.4),
    at('PC1', 'pc', 0.4, 3),
    at('PC2', 'pc', 1.6, 3),
    at('PC3', 'pc', 2.8, 3),
    at('Printer1', 'printer', 4, 3),
  ],
  links: [
    ['R1', 'g0/1', 'Internet', 'Ethernet0'],
    ['R1', 'g0/0', 'MLS1', 'g1/0/24', 'copper-straight'],
    ['MLS1', 'g1/0/1', 'ASW1', 'g0/1', 'copper-cross'],
    ['MLS1', 'g1/0/2', 'ASW2', 'g0/1', 'copper-cross'],
    ['MLS1', 'g1/0/10', 'Server1', 'fa0'],
    ['ASW1', 'fa0/1', 'PC1', 'fa0'],
    ['ASW1', 'fa0/2', 'PC2', 'fa0'],
    ['ASW2', 'fa0/1', 'PC3', 'fa0'],
    ['ASW2', 'fa0/2', 'Printer1', 'fa0'],
  ],
  config: { R1: 'hostname EDGE', MLS1: 'hostname CORE', ASW1: 'hostname ASW1', ASW2: 'hostname ASW2' },
  servers: { Server1: { dns: { enabled: true, records: [{ name: 'www.corp.local', type: 'A', value: '192.168.50.10' }] }, http: { enabled: true, page: '<h1>Corp Intranet</h1><p>Welcome to the company portal.</p>' } } },
  hosts: {
    PC1: { dhcp: true },
    PC2: { dhcp: true },
    PC3: { dhcp: true },
    Printer1: { ip: '192.168.20.5', gw: '192.168.20.1' },
    Server1: { ip: '192.168.50.10', gw: '192.168.50.1', dns: '8.8.8.8' },
  },
});

const accessSw = (tr: string, ports: [string, number][]) =>
  `vlan 10\n name STAFF\nvlan 20\n name SALES\nvlan 50\n name SERVERS\nexit\ninterface ${tr}\n switchport mode trunk\n${ports.map(([p, v]) => `interface ${p}\n switchport mode access\n switchport access vlan ${v}\n spanning-tree portfast`).join('\n')}`;

export const advancedLabs: Lab[] = [
  {
    id: 'lab-27',
    num: 27,
    title: 'Multi-Router OSPF Network',
    level: 'Advanced',
    topic: 'm3-ospf',
    objective: 'Run OSPF on four routers (including a slow serial link), use loopback router IDs, tune the reference bandwidth, and advertise the Internet default route from the edge router.',
    devices: ['4 x Router', '3 x PC', 'Internet'],
    diagram: `Internet -- R1 (edge, PAT) ---- R2
             |  serial           |
             R4 ------------- R3
   LANs: R1 192.168.1.0/24, R3 192.168.3.0/24, R4 192.168.4.0/24`,
    ipTable: [
      { device: 'R1', iface: 'Lo0 / G0/1 / S0/1/0', ip: '1.1.1.1 / 10.0.12.1 / 10.0.14.1', mask: '/32 /30 /30' },
      { device: 'R2', iface: 'Lo0 / G0/1 / G0/2', ip: '2.2.2.2 / 10.0.12.2 / 10.0.23.1', mask: '/32 /30 /30' },
      { device: 'R3', iface: 'Lo0 / G0/1 / G0/2', ip: '3.3.3.3 / 10.0.23.2 / 10.0.34.1', mask: '/32 /30 /30' },
      { device: 'R4', iface: 'Lo0 / G0/2 / S0/1/0', ip: '4.4.4.4 / 10.0.34.2 / 10.0.14.2', mask: '/32 /30 /30' },
    ],
    steps: [
      'On every router: `router ospf 1`, `auto-cost reference-bandwidth 10000` (so 1G and 10G links get different costs).',
      'Add `network 10.0.0.0 0.0.255.255 area 0` (all transit links) and the LAN with a /24 wildcard; make the LAN interface passive.',
      'Router IDs: the loopbacks already exist, so OSPF picks 1.1.1.1 ... 4.4.4.4 automatically - check with `show ip protocols`.',
      'R1: `default-information originate` - R1 already has a static default route to the ISP and PAT.',
      'On R4: `show ip route ospf` - how does R4 reach 192.168.1.0? Via the serial link or via R3-R2? Compare the costs.',
      'Ping 8.8.8.8 from PC4 and PC3.',
    ],
    config: [
      { device: 'R1', commands: ospfAll('192.168.1.0', ' default-information originate') },
      { device: 'R2', commands: ospfAll('') },
      { device: 'R3', commands: ospfAll('192.168.3.0') },
      { device: 'R4', commands: ospfAll('192.168.4.0') },
    ],
    verify: ['show ip ospf neighbor', 'show ip route ospf', 'show ip protocols', 'show ip ospf interface brief'],
    expected: `R3#show ip route ospf
O*E2  0.0.0.0/0 [110/1] via 10.0.23.1, GigabitEthernet0/1
O     192.168.1.0/24 [110/30] via 10.0.23.1, GigabitEthernet0/1`,
    errors: ['Reference bandwidth set on only some routers (inconsistent costs).', 'Forgetting default-information originate.', 'Clock rate typed on the DTE end of a serial link instead of the DCE end.'],
    start: ospfSquare(),
    checks: [
      { kind: 'ospfNbr', device: 'R1', count: 2 },
      { kind: 'ospfNbr', device: 'R2', count: 2 },
      { kind: 'ospfNbr', device: 'R3', count: 2 },
      { kind: 'ospfNbr', device: 'R4', count: 2 },
      { kind: 'route', device: 'R3', prefix: '0.0.0.0/0', code: 'O' },
      { kind: 'config', device: 'R4', regex: 'auto-cost reference-bandwidth 10000', label: 'R4 reference bandwidth 10000' },
      { kind: 'ping', from: 'PC1', to: '192.168.4.10' },
      { kind: 'ping', from: 'PC4', to: '8.8.8.8' },
      { kind: 'ping', from: 'PC3', to: '8.8.8.8' },
    ],
  },
  {
    id: 'lab-28',
    num: 28,
    title: 'Multiple VLAN Enterprise Network',
    level: 'Advanced',
    topic: 'm2-intervlan',
    objective: 'Build a collapsed-core campus: a Layer 3 core switch with SVIs and DHCP for VLANs 10/20/30, a server VLAN 50, and two access switches with trunks.',
    devices: ['1 x L3 Switch (MLS1)', '2 x L2 Switch', '3 x PC', '1 x Laptop', '1 x Server'],
    diagram: `                [ MLS1 ] -- Server1 (VLAN 50)
   SVIs 10/20/30/50 /     \\  trunks
               [ASW1]     [ASW2]
              PC1 PC2     PC3 Laptop4
            v10  v20     v10  v30`,
    ipTable: [
      { device: 'MLS1', iface: 'Vlan10/20/30/50', ip: '192.168.10.1 / .20.1 / .30.1 / .50.1', mask: '255.255.255.0' },
      { device: 'Server1', iface: 'Fa0', ip: '192.168.50.10', mask: '255.255.255.0', gw: '192.168.50.1' },
      { device: 'PCs', iface: 'Fa0', ip: 'DHCP from MLS1', mask: '' },
    ],
    steps: [
      'MLS1: `ip routing`; create VLANs 10 STAFF, 20 SALES, 30 GUEST, 50 SERVERS.',
      'MLS1: trunks on G1/0/1-2 (`switchport trunk encapsulation dot1q`, `switchport mode trunk`); G1/0/10 access VLAN 50.',
      'MLS1: SVIs `interface vlan 10` ... with .1 addresses and `no shutdown`.',
      'MLS1: DHCP excluded addresses and pools for VLANs 10, 20, 30 (gateway = SVI, DNS 192.168.50.10).',
      'ASW1/ASW2: same VLANs, G0/1 trunk; ASW1 Fa0/1 VLAN 10, Fa0/2 VLAN 20; ASW2 Fa0/1 VLAN 10, Fa0/2 VLAN 30.',
      'Renew DHCP on all clients, then test pings between VLANs and open http://192.168.50.10 from Laptop4.',
    ],
    config: [
      { device: 'MLS1', commands: mlsSolution },
      { device: 'ASW1', commands: `${enterpriseVlans}\ninterface g0/1\n switchport mode trunk\ninterface fa0/1\n switchport mode access\n switchport access vlan 10\ninterface fa0/2\n switchport mode access\n switchport access vlan 20` },
      { device: 'ASW2', commands: `${enterpriseVlans}\ninterface g0/1\n switchport mode trunk\ninterface fa0/1\n switchport mode access\n switchport access vlan 10\ninterface fa0/2\n switchport mode access\n switchport access vlan 30` },
    ],
    verify: ['show ip interface brief', 'show ip route', 'show ip dhcp binding', 'show interfaces trunk', 'show vlan brief'],
    expected: `MLS1#show ip route
C     192.168.10.0/24 is directly connected, Vlan10
C     192.168.20.0/24 is directly connected, Vlan20
C     192.168.30.0/24 is directly connected, Vlan30
C     192.168.50.0/24 is directly connected, Vlan50`,
    errors: ['Forgetting "ip routing" on the L3 switch.', 'SVI down because the VLAN is missing or no port/trunk carries it.', 'DHCP pool gateway not equal to the SVI address.'],
    start: vlanEnterprise(),
    solveHosts: (t) => renew(t, 'PC1', 'PC2', 'PC3', 'Laptop4'),
    checks: [
      { kind: 'trunk', device: 'ASW1', iface: 'g0/1' },
      { kind: 'trunk', device: 'ASW2', iface: 'g0/1' },
      { kind: 'iface', device: 'MLS1', iface: 'Vlan10', ip: '192.168.10.1', up: true },
      { kind: 'dhcp', device: 'PC1' },
      { kind: 'dhcp', device: 'PC2' },
      { kind: 'dhcp', device: 'PC3' },
      { kind: 'dhcp', device: 'Laptop4' },
      { kind: 'ping', from: 'PC1', to: 'PC3', label: 'PC1 -> PC3 (same VLAN, different access switches)' },
      { kind: 'ping', from: 'PC2', to: 'Laptop4', label: 'PC2 -> Laptop4 (inter-VLAN routing)' },
      { kind: 'http', from: 'Laptop4', url: 'http://192.168.50.10' },
    ],
  },
  {
    id: 'lab-29',
    num: 29,
    title: 'Redundant Network Design (HSRP)',
    level: 'Advanced',
    topic: 'm3-fhrp',
    objective: 'Give the LAN a redundant default gateway: R1 and R2 share virtual IP 192.168.1.1 with HSRP; R1 is active, R2 takes over if R1 fails.',
    devices: ['3 x Router (OSPF running)', '2 x Switch', '2 x PC', '1 x Server'],
    diagram: `PC1, PC2 --[SW1]--+-- R1 .2 (Active, prio 110) --\\
                  +-- R2 .3 (Standby)          --[R3]--[SW2]-- Server1 192.168.2.100
              VIP 192.168.1.1`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.2', mask: '255.255.255.0', note: 'HSRP group 1, priority 110' },
      { device: 'R2', iface: 'G0/0', ip: '192.168.1.3', mask: '255.255.255.0', note: 'HSRP group 1, priority 100' },
      { device: 'VIP', iface: '-', ip: '192.168.1.1', mask: '255.255.255.0', note: 'PC default gateway' },
    ],
    steps: [
      'PCs already use 192.168.1.1 as gateway, but nobody owns that address: pings to the server fail.',
      'R1: `interface g0/0`, `standby 1 ip 192.168.1.1`, `standby 1 priority 110`, `standby 1 preempt`.',
      'R2: `interface g0/0`, `standby 1 ip 192.168.1.1`, `standby 1 preempt`.',
      '`show standby brief` on both. Ping the server from PC1 and check the Packet Flow - which router forwards?',
      'Failover test: shut R1 G0/0, ping again (R2 becomes Active). `no shutdown` - R1 takes back the Active role (preempt).',
    ],
    config: [
      { device: 'R1', commands: 'interface g0/0\n standby 1 ip 192.168.1.1\n standby 1 priority 110\n standby 1 preempt' },
      { device: 'R2', commands: 'interface g0/0\n standby 1 ip 192.168.1.1\n standby 1 preempt' },
    ],
    verify: ['show standby brief', 'show standby', 'show ip route'],
    expected: `R1#show standby brief
Interface   Grp  Pri P State   Active          Standby         Virtual IP
Gi0/0       1    110 P Active  local           192.168.1.3     192.168.1.1`,
    errors: ['Using different group numbers or VIPs.', 'PCs pointing to 192.168.1.2 instead of the VIP.', 'No preempt: R1 stays Standby after recovering.'],
    start: hsrpNet(),
    checks: [
      { kind: 'config', device: 'R1', regex: 'standby 1 ip 192\\.168\\.1\\.1', label: 'R1 in HSRP group 1 with VIP 192.168.1.1' },
      { kind: 'config', device: 'R1', regex: 'standby 1 priority 110', label: 'R1 priority 110' },
      { kind: 'config', device: 'R2', regex: 'standby 1 ip 192\\.168\\.1\\.1', label: 'R2 in HSRP group 1' },
      { kind: 'ping', from: 'PC1', to: '192.168.2.100' },
      { kind: 'ping', from: 'PC2', to: '192.168.2.100' },
    ],
  },
  {
    id: 'lab-30',
    num: 30,
    title: 'Troubleshoot Routing',
    level: 'Advanced',
    topic: 'm3-ospf-single',
    objective: 'OSPF is configured on all three routers, but users report that LAN 3 is unreachable and some links are not used. Find and fix all OSPF faults (there are three).',
    devices: ['3 x Router', '3 x PC'],
    diagram: `        [R1]
       /    \\
    [R2]----[R3]   (same as Lab 19)`,
    ipTable: [],
    steps: [
      'Start with `show ip ospf neighbor` on every router - which neighbours are missing?',
      'Use `show ip ospf interface brief` and `show ip protocols` to compare areas, timers and networks. `show ip ospf` lists problems the simulator detected.',
      'Look at `show running-config | section ospf` and `show running-config interface g0/2` on R1.',
      'Fix each fault, then confirm each router has 2 neighbours and every LAN is reachable.',
    ],
    config: [
      { device: 'R1', commands: 'interface g0/2\n no ip ospf hello-interval' },
      { device: 'R2', commands: 'router ospf 1\n no network 10.0.12.0 0.0.0.3 area 1\n network 10.0.12.0 0.0.0.3 area 0' },
      { device: 'R3', commands: 'router ospf 1\n network 192.168.3.0 0.0.0.255 area 0' },
    ],
    verify: ['show ip ospf neighbor', 'show ip ospf interface brief', 'show ip protocols', 'show ip route ospf'],
    expected: 'Each router: 2 neighbours FULL; R1 has O routes to 192.168.2.0/24 and 192.168.3.0/24.',
    errors: ['Fixing the hello timer on only one side.', 'Adding a new network statement without removing the wrong-area one.'],
    start: brokenOspf(),
    checks: [
      { kind: 'ospfNbr', device: 'R1', count: 2 },
      { kind: 'ospfNbr', device: 'R2', count: 2 },
      { kind: 'ospfNbr', device: 'R3', count: 2 },
      { kind: 'route', device: 'R1', prefix: '192.168.3.0/24', code: 'O' },
      { kind: 'ping', from: 'PC1', to: '192.168.3.10' },
      { kind: 'ping', from: 'PC2', to: '192.168.3.10' },
    ],
  },
  {
    id: 'lab-31',
    num: 31,
    title: 'Troubleshoot Switching',
    level: 'Advanced',
    topic: 'm2-trunk',
    objective: 'Same-VLAN hosts on two switches cannot talk. Find and fix all Layer 1/2 faults (there are four).',
    devices: ['2 x Switch', '4 x PC'],
    diagram: `PC1(v10) PC2(v20)        PC3(v10) PC4(v20)
   [ SW1 ] Gi0/1 ===== Gi0/1 [ SW2 ]`,
    ipTable: [
      { device: 'PC1', iface: 'SW1 Fa0/1', ip: '192.168.10.11', mask: '255.255.255.0', note: 'VLAN 10' },
      { device: 'PC2', iface: 'SW1 Fa0/11', ip: '192.168.20.12', mask: '255.255.255.0', note: 'VLAN 20' },
      { device: 'PC3', iface: 'SW2 Fa0/1', ip: '192.168.10.13', mask: '255.255.255.0', note: 'VLAN 10' },
      { device: 'PC4', iface: 'SW2 Fa0/11', ip: '192.168.20.14', mask: '255.255.255.0', note: 'VLAN 20' },
    ],
    steps: [
      'Check link lights on the canvas (red dot = down) and `show interfaces status` on each switch.',
      '`show interfaces trunk` on both switches. Is it trunking on both ends? Which VLANs are allowed?',
      '`show vlan brief` - is each PC port in the VLAN from the table?',
      'Fix everything and test PC1 -> PC3 and PC2 -> PC4.',
    ],
    config: [
      { device: 'SW1', commands: 'interface fa0/1\n no shutdown\ninterface g0/1\n switchport trunk allowed vlan all' },
      { device: 'SW2', commands: 'interface g0/1\n switchport mode trunk\ninterface fa0/11\n switchport access vlan 20' },
    ],
    verify: ['show interfaces status', 'show interfaces trunk', 'show vlan brief', 'show interfaces g0/1 switchport'],
    expected: 'Both Gi0/1 ports trunking, VLANs 1,10,20 allowed and active; PCs in the correct VLANs.',
    errors: ['Fixing the trunk mode but not the allowed list.', 'Only checking one switch.'],
    start: brokenSwitching(),
    checks: [
      { kind: 'iface', device: 'SW1', iface: 'fa0/1', up: true },
      { kind: 'trunk', device: 'SW2', iface: 'g0/1' },
      { kind: 'access', device: 'SW2', iface: 'fa0/11', vlan: 20 },
      { kind: 'ping', from: 'PC1', to: '192.168.10.13' },
      { kind: 'ping', from: 'PC2', to: '192.168.20.14' },
    ],
  },
  {
    id: 'lab-32',
    num: 32,
    title: 'Network Security Configuration',
    level: 'Advanced',
    topic: 'm5-hardening',
    objective: 'Harden a router and switch: hashed enable secret, encrypted passwords, SSH-only management restricted to the admin PC, idle timeouts, port security on user ports and shut down unused ports.',
    devices: ['1 x Router', '1 x Switch', '2 x PC (AdminPC, UserPC)'],
    diagram: `AdminPC 192.168.1.10 --Fa0/1--[SW1]--Gi0/1-- [R1] 192.168.1.1
UserPC  192.168.1.20 --Fa0/2--/`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
      { device: 'AdminPC', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', note: 'only host allowed to SSH' },
      { device: 'UserPC', iface: 'Fa0', ip: '192.168.1.20', mask: '255.255.255.0' },
    ],
    steps: [
      'R1: `enable secret Str0ngEnable!`, `service password-encryption`, `banner motd #Authorized access only#`, `no ip domain-lookup`.',
      'R1 SSH: `ip domain-name packetshala.local`, `crypto key generate rsa modulus 2048`, `ip ssh version 2`, `username admin privilege 15 secret Adm1n!Pass`.',
      'R1: `access-list 5 permit host 192.168.1.10`, then `line vty 0 4`, `login local`, `transport input ssh`, `access-class 5 in`, `exec-timeout 5 0`.',
      'R1 console: `line console 0`, `login local`, `exec-timeout 5 0`.',
      'SW1 user ports: `interface range fa0/1 - 2`, `switchport mode access`, `switchport port-security`, `switchport port-security maximum 1`, `switchport port-security mac-address sticky`, `switchport port-security violation restrict`.',
      'SW1 unused ports: `interface range fa0/3 - 24`, `shutdown`.',
      'Test SSH from AdminPC (works) and from UserPC (refused by access-class).',
    ],
    config: [
      {
        device: 'R1',
        commands: `enable secret Str0ngEnable!
service password-encryption
banner motd #Authorized access only#
no ip domain-lookup
ip domain-name packetshala.local
crypto key generate rsa modulus 2048
ip ssh version 2
username admin privilege 15 secret Adm1n!Pass
access-list 5 permit host 192.168.1.10
line vty 0 4
 login local
 transport input ssh
 access-class 5 in
 exec-timeout 5 0
line console 0
 login local
 exec-timeout 5 0`,
      },
      {
        device: 'SW1',
        commands: `interface range fa0/1 - 2
 switchport mode access
 switchport port-security
 switchport port-security maximum 1
 switchport port-security mac-address sticky
 switchport port-security violation restrict
interface range fa0/3 - 24
 shutdown`,
      },
    ],
    verify: ['show running-config', 'show ip ssh', 'show port-security', 'show port-security interface fa0/1', 'show interfaces status'],
    expected: `SW1#show port-security
Secure Port  MaxSecureAddr  CurrentAddr  SecurityViolation  Security Action
   Fa0/1          1              1               0               Restrict
   Fa0/2          1              1               0               Restrict`,
    errors: ['access-class with a wrong ACL number - you lock yourself out.', 'Port security on a dynamic port (rejected).', '"login local" on the console without any user - you cannot log in.'],
    start: secNet(),
    checks: [
      { kind: 'config', device: 'R1', regex: '^enable secret', label: 'enable secret' },
      { kind: 'config', device: 'R1', regex: '^service password-encryption', label: 'password encryption' },
      { kind: 'config', device: 'R1', regex: 'access-class \\S+ in', label: 'VTY restricted with access-class' },
      { kind: 'config', device: 'R1', regex: 'transport input ssh', label: 'SSH only on VTY' },
      { kind: 'ssh', from: 'PC1', to: '192.168.1.1', user: 'admin', password: 'Adm1n!Pass', label: 'AdminPC can SSH to R1' },
      { kind: 'config', device: 'SW1', regex: '^interface FastEthernet0/2\\n(?: .*\\n)*? switchport port-security\\n', label: 'Fa0/2 port security' },
      { kind: 'config', device: 'SW1', regex: '^interface FastEthernet0/24\\n(?: .*\\n)*? shutdown', label: 'Unused ports shut down' },
      { kind: 'ping', from: 'PC2', to: '192.168.1.1', label: 'Users still reach the gateway' },
    ],
  },
  {
    id: 'lab-33',
    num: 33,
    title: 'Complete Enterprise Network',
    level: 'Advanced',
    topic: 'm4-nat',
    objective: 'Capstone: build a working company network from scratch - VLANs, trunks, a Layer 3 core with DHCP, a routed uplink with OSPF to the edge router, PAT to the Internet, and internal DNS/web services.',
    devices: ['Edge router', 'L3 core switch', '2 x Access switch', '3 x PC', 'Printer', 'Server (DNS+HTTP)', 'Internet'],
    diagram: `Internet -- EDGE (PAT, default route, OSPF) --10.0.0.0/30-- CORE (L3: SVIs 10/20/50, DHCP)
                                                   /            \\
                                               ASW1            ASW2
                                            PC1 v10, PC2 v20   PC3 v10, Printer v20
   Server1 (VLAN 50): DNS www.corp.local, web, forwards other names to 8.8.8.8`,
    ipTable: [
      { device: 'EDGE', iface: 'G0/1', ip: '203.0.113.2', mask: '255.255.255.252', gw: '203.0.113.1' },
      { device: 'EDGE', iface: 'G0/0', ip: '10.0.0.1', mask: '255.255.255.252' },
      { device: 'CORE', iface: 'G1/0/24 (routed)', ip: '10.0.0.2', mask: '255.255.255.252' },
      { device: 'CORE', iface: 'Vlan10 / 20 / 50', ip: '192.168.10.1 / 192.168.20.1 / 192.168.50.1', mask: '255.255.255.0' },
      { device: 'Server1', iface: 'Fa0', ip: '192.168.50.10', mask: '255.255.255.0', gw: '192.168.50.1' },
      { device: 'Printer1', iface: 'Fa0', ip: '192.168.20.5', mask: '255.255.255.0', gw: '192.168.20.1' },
    ],
    steps: [
      'Access switches: VLANs 10, 20, 50; G0/1 trunk; user ports access + PortFast (ASW1 Fa0/1=10, Fa0/2=20; ASW2 Fa0/1=10, Fa0/2=20).',
      'CORE: `ip routing`, VLANs, trunks to ASW1/ASW2, G1/0/10 access VLAN 50, SVIs, DHCP pools (DNS = 192.168.50.10).',
      'CORE uplink: `interface g1/0/24`, `no switchport`, `ip address 10.0.0.2 255.255.255.252`.',
      'EDGE: interfaces, `ip route 0.0.0.0 0.0.0.0 203.0.113.1`, PAT for 192.168.0.0/16 on G0/1.',
      'OSPF area 0 on EDGE and CORE; EDGE `default-information originate`; CORE SVIs passive.',
      'Renew DHCP on the PCs. Test: inter-VLAN ping, ping 8.8.8.8, browse http://www.corp.local and http://www.example.com.',
    ],
    config: [
      { device: 'ASW1', commands: accessSw('g0/1', [['fa0/1', 10], ['fa0/2', 20]]) },
      { device: 'ASW2', commands: accessSw('g0/1', [['fa0/1', 10], ['fa0/2', 20]]) },
      {
        device: 'MLS1',
        commands: `ip routing
vlan 10
 name STAFF
vlan 20
 name SALES
vlan 50
 name SERVERS
exit
interface range g1/0/1 - 2
 switchport trunk encapsulation dot1q
 switchport mode trunk
interface g1/0/10
 switchport mode access
 switchport access vlan 50
interface g1/0/24
 no switchport
 ip address 10.0.0.2 255.255.255.252
interface vlan 10
 ip address 192.168.10.1 255.255.255.0
 no shutdown
interface vlan 20
 ip address 192.168.20.1 255.255.255.0
 no shutdown
interface vlan 50
 ip address 192.168.50.1 255.255.255.0
 no shutdown
 exit
ip dhcp excluded-address 192.168.10.1 192.168.10.9
ip dhcp excluded-address 192.168.20.1 192.168.20.9
ip dhcp pool STAFF
 network 192.168.10.0 255.255.255.0
 default-router 192.168.10.1
 dns-server 192.168.50.10
ip dhcp pool SALES
 network 192.168.20.0 255.255.255.0
 default-router 192.168.20.1
 dns-server 192.168.50.10
 exit
router ospf 1
 router-id 2.2.2.2
 network 10.0.0.0 0.0.0.3 area 0
 network 192.168.0.0 0.0.255.255 area 0
 passive-interface vlan 10
 passive-interface vlan 20
 passive-interface vlan 50`,
      },
      {
        device: 'R1',
        commands: `interface g0/0
 ip address 10.0.0.1 255.255.255.252
 ip nat inside
 no shutdown
interface g0/1
 ip address 203.0.113.2 255.255.255.252
 ip nat outside
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
access-list 1 permit 192.168.0.0 0.0.255.255
ip nat inside source list 1 interface g0/1 overload
router ospf 1
 router-id 1.1.1.1
 network 10.0.0.0 0.0.0.3 area 0
 default-information originate`,
      },
    ],
    verify: ['show ip route', 'show ip ospf neighbor', 'show ip nat translations', 'show ip dhcp binding', 'show interfaces trunk', 'nslookup www.corp.local (PC)'],
    expected: `CORE#show ip route
Gateway of last resort is 10.0.0.1 to network 0.0.0.0
O*E2  0.0.0.0/0 [110/1] via 10.0.0.1, GigabitEthernet1/0/24
C     192.168.10.0/24 is directly connected, Vlan10`,
    errors: ['Routed port without "no switchport".', 'NAT ACL not covering all VLAN subnets.', 'Forgetting default-information originate - CORE has no way to the Internet.', 'Server without a DNS forwarder (Internet names fail).'],
    start: enterprise(),
    solveHosts: (t) => renew(t, 'PC1', 'PC2', 'PC3'),
    checks: [
      { kind: 'dhcp', device: 'PC1' },
      { kind: 'dhcp', device: 'PC2' },
      { kind: 'dhcp', device: 'PC3' },
      { kind: 'ospfNbr', device: 'MLS1', count: 1 },
      { kind: 'route', device: 'MLS1', prefix: '0.0.0.0/0', code: 'O' },
      { kind: 'ping', from: 'PC1', to: '192.168.20.5', label: 'PC1 (VLAN 10) -> Printer (VLAN 20)' },
      { kind: 'ping', from: 'PC3', to: '8.8.8.8' },
      { kind: 'http', from: 'PC1', url: 'http://www.corp.local' },
      { kind: 'http', from: 'PC2', url: 'http://www.example.com' },
    ],
  },
  {
    id: 'lab-34',
    num: 34,
    title: 'IPv6 Addressing, SLAAC and Static Routes',
    level: 'Advanced',
    topic: 'm1-ipv6',
    objective: 'Enable IPv6 routing on two routers, address the LANs and the link between them, let PC1 get its address with SLAAC, and add IPv6 static routes so PC1 and PC2 can ping each other over IPv6.',
    devices: ['2 x Router', '2 x Switch', '2 x PC'],
    diagram: `PC1 (SLAAC) --[SW1]-- G0/0 [R1] G0/1 ---- G0/1 [R2] G0/0 --[SW2]-- PC2 2001:DB8:2::10
2001:DB8:1::/64            2001:DB8:12::/64            2001:DB8:2::/64`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '2001:DB8:1::1/64', mask: '-' },
      { device: 'R1', iface: 'G0/1', ip: '2001:DB8:12::1/64', mask: '-' },
      { device: 'R2', iface: 'G0/1', ip: '2001:DB8:12::2/64', mask: '-' },
      { device: 'R2', iface: 'G0/0', ip: '2001:DB8:2::1/64', mask: '-' },
      { device: 'PC1', iface: 'Fa0', ip: 'SLAAC (2001:DB8:1::/64 + EUI-64)', mask: '-', gw: 'R1 link-local', note: 'IPv6 = Automatic' },
      { device: 'PC2', iface: 'Fa0', ip: '2001:DB8:2::10/64', mask: '-', gw: '2001:DB8:2::1' },
    ],
    steps: [
      'R1 and R2: `ipv6 unicast-routing` (without it the router neither forwards IPv6 nor sends Router Advertisements).',
      'R1: `interface g0/0`, `ipv6 address 2001:db8:1::1/64`; `interface g0/1`, `ipv6 address 2001:db8:12::1/64`.',
      'R2: `interface g0/0`, `ipv6 address 2001:db8:2::1/64`; `interface g0/1`, `ipv6 address 2001:db8:12::2/64`.',
      'R1: `ipv6 route 2001:db8:2::/64 2001:db8:12::2`. R2: `ipv6 route ::/0 2001:db8:12::1` (default route).',
      'PC1 is already set to IPv6 Automatic: open its Command Prompt and run `ipconfig` - it now shows a 2001:db8:1:0:... address and a FE80:: gateway learned from the RA.',
      'Test: PC1 `ping 2001:db8:2::10`. Open Packet flow and step through: NDP (Neighbor Solicitation / Advertisement) replaces ARP.',
    ],
    config: [
      { device: 'R1', commands: 'ipv6 unicast-routing\ninterface g0/0\n ipv6 address 2001:db8:1::1/64\ninterface g0/1\n ipv6 address 2001:db8:12::1/64\nexit\nipv6 route 2001:db8:2::/64 2001:db8:12::2' },
      { device: 'R2', commands: 'ipv6 unicast-routing\ninterface g0/0\n ipv6 address 2001:db8:2::1/64\ninterface g0/1\n ipv6 address 2001:db8:12::2/64\nexit\nipv6 route ::/0 2001:db8:12::1' },
    ],
    verify: ['show ipv6 interface brief', 'show ipv6 route', 'show ipv6 neighbors', 'ipconfig (PC1)'],
    expected: `R1#show ipv6 route
C  2001:DB8:1::/64 [0/0]
     via GigabitEthernet0/0, directly connected
L  2001:DB8:1::1/128 [0/0]
     via GigabitEthernet0/0, receive
S  2001:DB8:2::/64 [1/0]
     via 2001:DB8:12::2`,
    errors: ['Forgetting "ipv6 unicast-routing" - SLAAC gets no prefix and the router drops transit IPv6 packets.', 'Using a /48 or /56 on the LAN - SLAAC needs a /64.', 'A static route with a link-local next hop but no exit interface.'],
    start: v6Net(),
    checks: [
      { kind: 'config', device: 'R1', regex: '^ipv6 unicast-routing', label: 'R1 IPv6 routing enabled' },
      { kind: 'config', device: 'R2', regex: '^ipv6 unicast-routing', label: 'R2 IPv6 routing enabled' },
      { kind: 'ping', from: 'PC2', to: '2001:db8:2::1', label: 'PC2 reaches its gateway over IPv6' },
      { kind: 'ping', from: 'PC2', to: '2001:db8:1::1', label: 'PC2 reaches the remote LAN (routing both ways)' },
      { kind: 'ping', from: 'R1', to: '2001:db8:2::10', label: 'R1 reaches PC2 over IPv6' },
    ],
  },
  {
    id: 'lab-35',
    num: 35,
    title: 'EIGRP for IPv4',
    level: 'Advanced',
    topic: 'm3-eigrp',
    objective: 'Configure EIGRP AS 100 on three routers so the two LANs can reach each other, make the LAN interfaces passive, and read the topology table (successor, feasible distance).',
    devices: ['3 x Router', '2 x Switch', '2 x PC'],
    diagram: `PC1 --[SW1]-- G0/0 [R1] G0/1 --- G0/1 [R2] G0/2 --- G0/1 [R3] G0/0 --[SW2]-- PC2
192.168.10.0/24     10.0.12.0/30        10.0.23.0/30      192.168.30.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.10.1', mask: '255.255.255.0' },
      { device: 'R1', iface: 'G0/1', ip: '10.0.12.1', mask: '255.255.255.252' },
      { device: 'R2', iface: 'G0/1', ip: '10.0.12.2', mask: '255.255.255.252' },
      { device: 'R2', iface: 'G0/2', ip: '10.0.23.1', mask: '255.255.255.252' },
      { device: 'R3', iface: 'G0/1', ip: '10.0.23.2', mask: '255.255.255.252' },
      { device: 'R3', iface: 'G0/0', ip: '192.168.30.1', mask: '255.255.255.0' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.10.10', mask: '255.255.255.0', gw: '192.168.10.1' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.30.10', mask: '255.255.255.0', gw: '192.168.30.1' },
    ],
    steps: [
      'All routers: `router eigrp 100` (the AS number must match on every neighbour), `no auto-summary`.',
      'R1: `network 192.168.10.0 0.0.0.255`, `network 10.0.12.0 0.0.0.3`, `passive-interface g0/0`.',
      'R2: `network 10.0.12.0 0.0.0.3`, `network 10.0.23.0 0.0.0.3`.',
      'R3: `network 10.0.23.0 0.0.0.3`, `network 192.168.30.0 0.0.0.255`, `passive-interface g0/0`.',
      '`show ip eigrp neighbors` on R2 lists 2 neighbours. `show ip route eigrp` shows D routes with AD 90.',
      '`show ip eigrp topology` - the successor and the feasible distance (FD). Metric = 256 x (10^7/slowest BW in kbps + total delay/10).',
      'Test PC1 -> PC2.',
    ],
    config: [
      { device: 'R1', commands: 'router eigrp 100\n no auto-summary\n network 192.168.10.0 0.0.0.255\n network 10.0.12.0 0.0.0.3\n passive-interface g0/0' },
      { device: 'R2', commands: 'router eigrp 100\n no auto-summary\n network 10.0.12.0 0.0.0.3\n network 10.0.23.0 0.0.0.3' },
      { device: 'R3', commands: 'router eigrp 100\n no auto-summary\n network 10.0.23.0 0.0.0.3\n network 192.168.30.0 0.0.0.255\n passive-interface g0/0' },
    ],
    verify: ['show ip eigrp neighbors', 'show ip route eigrp', 'show ip eigrp topology', 'show ip protocols'],
    expected: `R1#show ip route eigrp
D        10.0.23.0/30 [90/3072] via 10.0.12.2, 00:00:12, GigabitEthernet0/1
D     192.168.30.0/24 [90/3328] via 10.0.12.2, 00:00:12, GigabitEthernet0/1`,
    errors: ['Different AS numbers - no adjacency (PacketShala shows "AS number mismatch").', 'A wrong wildcard (0.0.0.255 for a /30 still works, 255.255.255.0 does not).', 'Making the router-to-router link passive - the neighbour disappears.'],
    start: eigrpNet(),
    checks: [
      { kind: 'eigrpNbr', device: 'R2', count: 2, label: 'R2 has 2 EIGRP neighbours' },
      { kind: 'config', device: 'R1', regex: 'passive-interface GigabitEthernet0/0', label: 'R1 LAN interface passive' },
      { kind: 'ping', from: 'PC1', to: '192.168.30.10', label: 'PC1 reaches PC2' },
      { kind: 'route', device: 'R1', prefix: '192.168.30.0/24', code: 'D', label: 'R1 learned 192.168.30.0/24 via EIGRP (D)' },
    ],
  },
  {
    id: 'lab-36',
    num: 36,
    title: 'RIPv2 between three routers',
    level: 'Intermediate',
    topic: 'm3-rip',
    objective: 'Configure RIP version 2 on three routers so the two LANs can reach each other, turn off auto-summary, make the LAN interfaces passive, and read the R routes (AD 120, metric = hops).',
    devices: ['3 x Router', '2 x Switch', '2 x PC'],
    diagram: `PC1 --[SW1]-- G0/0 [R1] G0/1 --- G0/1 [R2] G0/2 --- G0/1 [R3] G0/0 --[SW2]-- PC2
192.168.10.0/24     10.0.12.0/30        10.0.23.0/30      192.168.30.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.10.1', mask: '255.255.255.0' },
      { device: 'R1', iface: 'G0/1', ip: '10.0.12.1', mask: '255.255.255.252' },
      { device: 'R2', iface: 'G0/1', ip: '10.0.12.2', mask: '255.255.255.252' },
      { device: 'R2', iface: 'G0/2', ip: '10.0.23.1', mask: '255.255.255.252' },
      { device: 'R3', iface: 'G0/1', ip: '10.0.23.2', mask: '255.255.255.252' },
      { device: 'R3', iface: 'G0/0', ip: '192.168.30.1', mask: '255.255.255.0' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.10.10', mask: '255.255.255.0', gw: '192.168.10.1' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.30.10', mask: '255.255.255.0', gw: '192.168.30.1' },
    ],
    steps: [
      'All routers: `router rip`, `version 2`, `no auto-summary`.',
      'R1: `network 192.168.10.0`, `network 10.0.0.0`, `passive-interface g0/0`. RIP takes only the classful network, no mask.',
      'R2: `network 10.0.0.0` (it covers both of its links).',
      'R3: `network 10.0.0.0`, `network 192.168.30.0`, `passive-interface g0/0`.',
      '`show ip route rip` on R1: 192.168.30.0/24 with [120/2] - AD 120, 2 hops (R2 and R3).',
      '`show ip protocols` shows version 2, the networks and the passive interface. `show ip rip database` lists everything RIP knows.',
      'Test PC1 -> PC2. Then type `no version` under router rip on R3 only and see which routes disappear, and on which router.',
    ],
    config: [
      { device: 'R1', commands: 'router rip\n version 2\n no auto-summary\n network 192.168.10.0\n network 10.0.0.0\n passive-interface g0/0' },
      { device: 'R2', commands: 'router rip\n version 2\n no auto-summary\n network 10.0.0.0' },
      { device: 'R3', commands: 'router rip\n version 2\n no auto-summary\n network 10.0.0.0\n network 192.168.30.0\n passive-interface g0/0' },
    ],
    verify: ['show ip route rip', 'show ip protocols', 'show ip rip database'],
    expected: `R1#show ip route rip
     10.0.0.0/30 is subnetted, 1 subnets
R       10.0.23.0/30 [120/1] via 10.0.12.2, 00:00:12, GigabitEthernet0/1
R       192.168.30.0/24 [120/2] via 10.0.12.2, 00:00:12, GigabitEthernet0/1`,
    errors: ['A mask or wildcard after "network" - RIP accepts only the classful network.', '"version 2" on one router only - it ignores the version 1 updates of the others.', 'Making the router-to-router link passive - no updates go out of it.'],
    start: eigrpNet(),
    checks: [
      { kind: 'config', device: 'R1', regex: 'router rip\\n version 2', label: 'R1 runs RIP version 2' },
      { kind: 'config', device: 'R1', regex: 'passive-interface GigabitEthernet0/0', label: 'R1 LAN interface passive' },
      { kind: 'route', device: 'R1', prefix: '192.168.30.0/24', code: 'R', label: 'R1 learned 192.168.30.0/24 via RIP (R)' },
      { kind: 'route', device: 'R3', prefix: '192.168.10.0/24', code: 'R', label: 'R3 learned 192.168.10.0/24 via RIP (R)' },
      { kind: 'ping', from: 'PC1', to: '192.168.30.10', label: 'PC1 reaches PC2' },
    ],
  },
];
