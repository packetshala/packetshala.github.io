// Labs for the topics that are new or bigger in CCNA 200-301 v2.0 (exam from 3 February 2027).
import type { Lab } from '../types';
import type { ScenarioSpec } from '../../engine/scenario';
import type { Topology } from '../../engine/types';
import { makeInventory, PLAYBOOKS, runPlaybook } from '../../engine/ansible';
import { putFile, pcFiles } from '../../engine/cli/files';
import { at, renew } from './helpers';

const M24 = '255.255.255.0';
const SSH = (user = 'username admin secret Admin123') => `ip domain-name lab.local\ncrypto key generate rsa general-keys modulus 2048\nip ssh version 2\n${user}\nenable secret class\nline vty 0 4\n login local\n transport input ssh`;

// ---------------------------------------------------------------------------
const ospf6Net = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1.2), at('SW1', 'switch', 1, 1.2), at('R1', 'router', 2, 1.2), at('R2', 'router', 3.2, 0), at('R3', 'router', 4.4, 1.2), at('SW3', 'switch', 5.4, 1.2), at('PC3', 'pc', 6.4, 1.2)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
    ['R2', 'g0/2', 'R3', 'g0/1', 'copper-cross'],
    ['R3', 'g0/0', 'SW3', 'g0/1'],
    ['PC3', 'fa0', 'SW3', 'fa0/1'],
  ],
  config: {
    R1: 'hostname R1\ninterface g0/0\n ipv6 address 2001:db8:1::1/64\n ipv6 address fe80::1 link-local\n no shutdown\ninterface g0/1\n ipv6 address 2001:db8:12::1/64\n ipv6 address fe80::1 link-local\n no shutdown',
    R2: 'hostname R2\ninterface g0/1\n ipv6 address 2001:db8:12::2/64\n ipv6 address fe80::2 link-local\n no shutdown\ninterface g0/2\n ipv6 address 2001:db8:23::2/64\n ipv6 address fe80::2 link-local\n no shutdown',
    R3: 'hostname R3\ninterface g0/1\n ipv6 address 2001:db8:23::3/64\n ipv6 address fe80::3 link-local\n no shutdown\ninterface g0/0\n ipv6 address 2001:db8:3::1/64\n ipv6 address fe80::3 link-local\n no shutdown',
    SW1: 'hostname SW1',
    SW3: 'hostname SW3',
  },
  hosts: { PC1: { ipv6: 'auto' }, PC3: { ipv6: '2001:DB8:3::10/64', gw6: 'FE80::3' } },
});

const gatewayNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1.6), at('PC2', 'pc', 1.2, 2.6), at('SW1', 'switch', 1.2, 1.6), at('R1', 'router', 2.4, 0.6), at('R2', 'router', 2.4, 2.6), at('SW2', 'switch', 3.6, 1.6), at('SRV', 'server', 4.8, 1.6, 'Server1')],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/2'],
    ['R1', 'g0/0', 'SW1', 'g0/1'],
    ['R2', 'g0/0', 'SW1', 'g0/2'],
    ['R1', 'g0/1', 'SW2', 'g0/1'],
    ['R2', 'g0/1', 'SW2', 'g0/2'],
    ['SRV', 'fa0', 'SW2', 'fa0/1'],
  ],
  config: {
    R1: `hostname R1\ninterface g0/0\n ip address 192.168.1.2 ${M24}\n no shutdown\ninterface g0/1\n ip address 10.0.0.2 ${M24}\n no shutdown\ninterface g0/1\n standby 9 ip 10.0.0.1\n standby 9 priority 110\n standby 9 preempt`,
    R2: `hostname R2\ninterface g0/0\n ip address 192.168.1.3 ${M24}\n no shutdown\ninterface g0/1\n ip address 10.0.0.3 ${M24}\n no shutdown\n standby 9 ip 10.0.0.1\n standby 9 preempt`,
    SW1: 'hostname SW1',
    SW2: 'hostname SW2',
  },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.1.11', gw: '192.168.1.1' }, SRV: { ip: '10.0.0.10', gw: '10.0.0.1' } },
});

const aaaNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1, 'AdminPC'), at('SW1', 'switch', 1.3, 1), at('R1', 'router', 2.6, 1), at('AAA', 'server', 1.3, 2.3, 'AAA-Server')],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['AAA', 'fa0', 'SW1', 'fa0/2'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
  ],
  config: { R1: `hostname R1\ninterface g0/0\n ip address 192.168.1.1 ${M24}\n no shutdown\nexit\n${SSH()}`, SW1: 'hostname SW1' },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, AAA: { ip: '192.168.1.20', gw: '192.168.1.1' } },
  servers: { AAA: { aaa: { enabled: true, clients: [], users: [{ name: 'neha', password: 'Neha123' }, { name: 'imran', password: 'Imran123' }] } } },
});

const edgeNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 0.4), at('PC2', 'pc', 0, 1.8), at('SW1', 'switch', 1.6, 1.1), at('R1', 'router', 3.2, 1.1), at('ROGUE', 'router', 1.6, 2.5, 'Visitor-Router')],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/2'],
    ['ROGUE', 'g0/0', 'SW1', 'fa0/10'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
  ],
  config: {
    R1: `hostname R1\nipv6 unicast-routing\ninterface g0/0\n ip address 192.168.1.1 ${M24}\n ipv6 address 2001:db8:1::1/64\n no shutdown`,
    ROGUE: 'ipv6 unicast-routing\ninterface g0/0\n ipv6 address 2001:db8:bad::1/64\n no shutdown',
    SW1: 'hostname SW1',
  },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1', ipv6: 'auto' }, PC2: { ip: '192.168.1.11', gw: '192.168.1.1', ipv6: 'auto' } },
});

const backupNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1, 'AdminPC'), at('SW1', 'switch', 1.3, 1), at('R1', 'router', 2.6, 1), at('SRV', 'server', 1.3, 2.3, 'FileServer')],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['SRV', 'fa0', 'SW1', 'fa0/2'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
  ],
  config: { R1: `hostname R1\ninterface g0/0\n ip address 192.168.1.1 ${M24}\n no shutdown\ninterface lo0\n ip address 10.1.1.1 255.255.255.255`, SW1: 'hostname SW1' },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, SRV: { ip: '192.168.1.20', gw: '192.168.1.1' } },
  servers: { SRV: { ssh: { enabled: true, users: [{ name: 'backup', password: 'Backup123' }], files: [] } } },
});

const dnsNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1.4, 1), at('SRV', 'server', 2.8, 0.2, 'DNS-Server'), at('WEB', 'server', 2.8, 1.1, 'Web-Server'), at('MAIL', 'server', 2.8, 2, 'Mail-Server')],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['SRV', 'fa0', 'SW1', 'fa0/2'],
    ['WEB', 'fa0', 'SW1', 'fa0/3'],
    ['MAIL', 'fa0', 'SW1', 'fa0/4'],
  ],
  config: { SW1: 'hostname SW1' },
  hosts: {
    PC1: { ip: '192.168.1.10', gw: '192.168.1.1', dns: '192.168.1.20' },
    SRV: { ip: '192.168.1.20', gw: '192.168.1.1' },
    WEB: { ip: '192.168.1.30', gw: '192.168.1.1', ipv6: '2001:DB8:1::30/64' },
    MAIL: { ip: '192.168.1.40', gw: '192.168.1.1' },
  },
  servers: { SRV: { dns: { enabled: true, records: [] } }, WEB: { http: { enabled: true, page: '<h1>Office web site</h1>' } } },
});

const cableNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 0.4), at('PC2', 'pc', 0, 1.8), at('SW1', 'switch', 1.5, 1.1), at('SW2', 'switch', 3, 1.1), at('PC3', 'pc', 4.5, 1.8), at('R1', 'router', 4.5, 0.4)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/2'],
    ['SW1', 'fa0/24', 'SW2', 'fa0/24', 'copper-cross'],
    ['SW2', 'fa0/1', 'PC3', 'fa0'],
    ['SW2', 'fa0/23', 'R1', 'g0/0'],
  ],
  config: {
    SW1: 'hostname SW1\ninterface fa0/24\n speed 100\n duplex full',
    SW2: 'hostname SW2',
    R1: `hostname R1\ninterface g0/0\n ip address 192.168.1.1 ${M24}\n no shutdown`,
  },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.1.11', gw: '192.168.1.1' }, PC3: { ip: '192.168.1.12', gw: '192.168.1.1' } },
  cables: { 'PC2-SW1': { len: 40, fault: 'broken' }, 'SW2-R1': { len: 130 } },
});

const poeNet = (): ScenarioSpec => ({
  devices: [at('R1', 'router', 0, 1), at('SW1', 'l3switch', 1.5, 1), at('AP1', 'ap', 3, 1), at('LAP1', 'laptop', 4.3, 0.4), at('CAM1', 'ipcam', 3, 2.2)],
  links: [
    ['R1', 'g0/0', 'SW1', 'g1/0/1'],
    ['AP1', 'g0', 'SW1', 'g1/0/5'],
    ['CAM1', 'fa0', 'SW1', 'g1/0/6'],
  ],
  poe: ['AP1', 'CAM1'],
  ssids: { AP1: [{ ssid: 'Office', security: 'wpa2-psk', password: 'Office123', vlan: 1 }] },
  config: {
    R1: `hostname R1\ninterface g0/0\n ip address 192.168.1.1 ${M24}\n no shutdown\nip dhcp excluded-address 192.168.1.1 192.168.1.20\nip dhcp pool LAN\n network 192.168.1.0 ${M24}\n default-router 192.168.1.1`,
    SW1: 'hostname SW1\ninterface range g1/0/5 - 6\n power inline never',
  },
  hosts: { LAP1: { ssid: 'Office', wpw: 'Office123', dhcp: true }, CAM1: { ip: '192.168.1.15', gw: '192.168.1.1' } },
});

const branchDhcp = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 0.3), at('SW1', 'switch', 1.2, 0.3), at('R1', 'router', 2.5, 1), at('SW2', 'switch', 1.2, 2), at('SRV', 'server', 0, 2, 'DHCP-Server'), at('ISP', 'router', 4, 1)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['SRV', 'fa0', 'SW2', 'fa0/1'],
    ['SW2', 'g0/1', 'R1', 'g0/2'],
    ['R1', 'g0/1', 'ISP', 'g0/1', 'copper-cross'],
  ],
  config: {
    ISP: `hostname ISP\ninterface g0/1\n ip address 203.0.113.1 ${M24}\n no shutdown\ninterface lo0\n ip address 8.8.8.8 255.255.255.255\nexit\nip dhcp excluded-address 203.0.113.1 203.0.113.99\nip dhcp pool CUSTOMERS\n network 203.0.113.0 ${M24}\n default-router 203.0.113.1\n dns-server 8.8.8.8`,
    R1: `hostname R1\ninterface g0/0\n ip address 192.168.10.1 ${M24}\n no shutdown\ninterface g0/2\n ip address 192.168.50.1 ${M24}\n no shutdown`,
    SW1: 'hostname SW1',
    SW2: 'hostname SW2',
  },
  hosts: { PC1: { dhcp: true }, SRV: { ip: '192.168.50.10', gw: '192.168.50.1' } },
  servers: { SRV: { dhcp: { enabled: true, pools: [{ name: 'LAN10', gateway: '192.168.10.1', dns: '8.8.8.8', start: '192.168.10.50', mask: M24, max: 100 }] } } },
});

const ansibleNet = (): ScenarioSpec => {
  const dev = (name: string, port: string, ip: string) => `hostname ${name}\ninterface ${port}\n ip address ${ip} ${M24}\n no shutdown\nexit\n${SSH()}`;
  return {
    devices: [at('PC1', 'pc', 0, 1.2, 'Control'), at('SW1', 'switch', 1.5, 1.2), at('SW2', 'switch', 3, 2.2), at('R1', 'router', 3, 0), at('R2', 'router', 3, 1.1), at('SRV', 'server', 1.5, 2.6, 'NTP-Syslog')],
    links: [
      ['PC1', 'fa0', 'SW1', 'fa0/1'],
      ['SRV', 'fa0', 'SW1', 'fa0/2'],
      ['R1', 'g0/0', 'SW1', 'g0/1'],
      ['R2', 'g0/0', 'SW1', 'g0/2'],
      ['SW2', 'fa0/24', 'SW1', 'fa0/24', 'copper-cross'],
    ],
    config: { R1: dev('R1', 'g0/0', '192.168.1.1'), R2: dev('R2', 'g0/0', '192.168.1.2'), SW1: dev('SW1', 'vlan 1', '192.168.1.3'), SW2: dev('SW2', 'vlan 1', '192.168.1.4') },
    hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1', os: 'linux' }, SRV: { ip: '192.168.1.20', gw: '192.168.1.1' } },
    servers: { SRV: { ntp: { enabled: true }, syslog: { enabled: true, logs: [] } } },
  };
};

/** the reference solution of the DNS lab: the records a student adds in Services > DNS */
const DNS_RECORDS = [
  { name: 'web.office.local', type: 'A' as const, value: '192.168.1.30' },
  { name: 'web.office.local', type: 'AAAA' as const, value: '2001:db8:1::30' },
  { name: 'www.office.local', type: 'CNAME' as const, value: 'web.office.local' },
  { name: 'mail.office.local', type: 'A' as const, value: '192.168.1.40' },
  { name: 'office.local', type: 'MX' as const, value: '10 mail.office.local' },
  { name: 'office.local', type: 'NS' as const, value: 'ns1.office.local' },
  { name: 'ns1.office.local', type: 'A' as const, value: '192.168.1.20' },
  { name: '192.168.1.30', type: 'PTR' as const, value: 'web.office.local' },
];
const link = (t: Topology, a: string, b: string) => t.links.find((l) => [l.a.device, l.b.device].includes(a) && [l.a.device, l.b.device].includes(b))!;

export const ccna2Labs: Lab[] = [
  {
    id: 'lab-37',
    num: 37,
    title: 'OSPFv3: OSPF for IPv6',
    level: 'Intermediate',
    topic: 'm7-ospfv3',
    objective: 'Three routers already have their IPv6 addresses. Run OSPFv3 in area 0 so PC1 and PC3 can reach each other, and make the LAN ports passive.',
    devices: ['3 x Router', '2 x Switch', '2 x PC'],
    diagram: `PC1 (SLAAC) --[SW1]-- G0/0 [R1] G0/1 --- G0/1 [R2] G0/2 --- G0/1 [R3] G0/0 --[SW3]-- PC3
 2001:DB8:1::/64      2001:DB8:12::/64     2001:DB8:23::/64     2001:DB8:3::/64`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '2001:DB8:1::1/64', mask: '-', note: 'link-local FE80::1 on every port' },
      { device: 'R1', iface: 'G0/1', ip: '2001:DB8:12::1/64', mask: '-' },
      { device: 'R2', iface: 'G0/1', ip: '2001:DB8:12::2/64', mask: '-', note: 'link-local FE80::2' },
      { device: 'R2', iface: 'G0/2', ip: '2001:DB8:23::2/64', mask: '-' },
      { device: 'R3', iface: 'G0/1', ip: '2001:DB8:23::3/64', mask: '-', note: 'link-local FE80::3' },
      { device: 'R3', iface: 'G0/0', ip: '2001:DB8:3::1/64', mask: '-' },
      { device: 'PC3', iface: 'Fa0', ip: '2001:DB8:3::10/64', mask: '-', gw: 'FE80::3' },
    ],
    steps: [
      'All routers: `ipv6 unicast-routing`. Without it OSPFv3 does not start and PC1 gets no address.',
      'All routers: `ipv6 router ospf 1`, then `router-id 1.1.1.1` on R1, `2.2.2.2` on R2 and `3.3.3.3` on R3. The router ID looks like an IPv4 address, and these routers have no IPv4 address to take it from.',
      'OSPFv3 has no `network` command. Turn it on on every port: `interface g0/0`, `ipv6 ospf 1 area 0`, and the same on the other ports.',
      'R1 and R3: `ipv6 router ospf 1`, `passive-interface g0/0`. The LAN is still advertised, but no Hello goes to the PCs.',
      '`show ipv6 ospf neighbor` on R2 lists 2 neighbours. Note the neighbour is listed by its router ID, and the routes point to its FE80:: address.',
      '`show ipv6 route ospf` on R1: O routes with AD 110. Then ping 2001:DB8:3::10 from PC1.',
    ],
    config: [
      { device: 'R1', commands: 'ipv6 unicast-routing\nipv6 router ospf 1\n router-id 1.1.1.1\n passive-interface g0/0\ninterface g0/0\n ipv6 ospf 1 area 0\ninterface g0/1\n ipv6 ospf 1 area 0' },
      { device: 'R2', commands: 'ipv6 unicast-routing\nipv6 router ospf 1\n router-id 2.2.2.2\ninterface g0/1\n ipv6 ospf 1 area 0\ninterface g0/2\n ipv6 ospf 1 area 0' },
      { device: 'R3', commands: 'ipv6 unicast-routing\nipv6 router ospf 1\n router-id 3.3.3.3\n passive-interface g0/0\ninterface g0/0\n ipv6 ospf 1 area 0\ninterface g0/1\n ipv6 ospf 1 area 0' },
    ],
    verify: ['show ipv6 ospf neighbor', 'show ipv6 route ospf', 'show ipv6 protocols', 'ping 2001:db8:3::10 (PC1)'],
    expected: `R1#show ipv6 route ospf
O  2001:DB8:3::/64 [110/3]
     via FE80::2, GigabitEthernet0/1
O  2001:DB8:23::/64 [110/2]
     via FE80::2, GigabitEthernet0/1`,
    errors: ['No router ID: "%OSPFv3-4-NORTRID" appears when the router has no IPv4 address and no router-id.', 'Looking for a "network" command. OSPFv3 is switched on under the interface.', 'Forgetting one port: the LAN of that port is missing in the other routers.', 'Making the link between the routers passive.'],
    start: ospf6Net(),
    checks: [
      { kind: 'ospf6Nbr', device: 'R2', count: 2, label: 'R2 has 2 OSPFv3 neighbours' },
      { kind: 'route6', device: 'R1', prefix: '2001:db8:3::/64', code: 'O', label: 'R1 learned 2001:DB8:3::/64 via OSPFv3 (O)' },
      { kind: 'route6', device: 'R3', prefix: '2001:db8:1::/64', code: 'O', label: 'R3 learned 2001:DB8:1::/64 via OSPFv3 (O)' },
      { kind: 'config', device: 'R1', regex: 'ipv6 router ospf 1[\\s\\S]*?passive-interface GigabitEthernet0/0', label: 'R1 LAN port is passive' },
      { kind: 'config', device: 'R3', regex: 'ipv6 router ospf 1[\\s\\S]*?passive-interface GigabitEthernet0/0', label: 'R3 LAN port is passive' },
      { kind: 'ip6', device: 'PC1', prefix: '2001:db8:1::/64', label: 'PC1 got an address with SLAAC' },
      { kind: 'ping', from: 'PC1', to: '2001:db8:3::10', label: 'PC1 reaches PC3 over IPv6' },
    ],
  },
  {
    id: 'lab-38',
    num: 38,
    title: 'VRRP: backup gateway with tracking',
    level: 'Intermediate',
    topic: 'm7-vrrp',
    objective: 'Give the PCs a gateway that survives the failure of a router: VRRP group 1 with the virtual address 192.168.1.1. R1 must be master, but it must give up the role when its uplink fails.',
    devices: ['2 x Router', '2 x Switch', '2 x PC', '1 x Server'],
    diagram: `PC1, PC2 --[SW1]--+-- G0/0 .2 [R1] G0/1 .2 --+--[SW2]-- Server1 10.0.0.10
192.168.1.0/24    |   VIP 192.168.1.1         |   10.0.0.0/24
gateway .1        +-- G0/0 .3 [R2] G0/1 .3 --+   (HSRP group 9 is already there)`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.2', mask: M24, note: 'VRRP master, priority 120' },
      { device: 'R2', iface: 'G0/0', ip: '192.168.1.3', mask: M24, note: 'VRRP backup, priority 100' },
      { device: 'virtual', iface: '-', ip: '192.168.1.1', mask: M24, note: 'gateway of the PCs' },
      { device: 'R1 / R2', iface: 'G0/1', ip: '10.0.0.2 / 10.0.0.3', mask: M24 },
      { device: 'Server1', iface: 'Fa0', ip: '10.0.0.10', mask: M24, gw: '10.0.0.1' },
    ],
    steps: [
      'R1: `track 1 interface g0/1 line-protocol`. Object 1 watches the uplink.',
      'R1: `interface g0/0`, `vrrp 1 ip 192.168.1.1`, `vrrp 1 priority 120`, `vrrp 1 track 1 decrement 30`.',
      'R2: `interface g0/0`, `vrrp 1 ip 192.168.1.1`. The priority stays 100. Preempt is on by default in VRRP (in HSRP it is off).',
      '`show vrrp brief` on both: R1 is Master with priority 120, R2 is Backup. Ping the server from PC1.',
      'Test it: on R1 `interface g0/1`, `shutdown`. The priority falls to 90 and R2 becomes Master. PC1 still reaches the server.',
      'Bring R1 G0/1 back with `no shutdown`. R1 takes the master role back.',
      'Look at `arp -a` on PC1: the gateway has the virtual MAC 0000.5e00.0101 (01 = the group number).',
    ],
    config: [
      { device: 'R1', commands: 'track 1 interface g0/1 line-protocol\ninterface g0/0\n vrrp 1 ip 192.168.1.1\n vrrp 1 priority 120\n vrrp 1 track 1 decrement 30' },
      { device: 'R2', commands: 'interface g0/0\n vrrp 1 ip 192.168.1.1' },
    ],
    verify: ['show vrrp brief', 'show vrrp', 'show track', 'show standby brief', 'arp -a (PC1)'],
    expected: `R1#show vrrp brief
Interface          Grp Pri Time  Own Pre State   Master addr     Group addr
Gi0/0              1   120 3531       Y  Master  192.168.1.2     192.168.1.1`,
    errors: ['A decrement that is too small: 120 - 10 = 110 is still more than 100, so R1 stays master without an uplink.', 'Different virtual addresses or group numbers on the two routers: both become master.', 'The PC uses the real address of R1 as gateway. Then the backup router does not help.'],
    start: gatewayNet(),
    checks: [
      { kind: 'fhrp', device: 'R1', iface: 'g0/0', group: 1, role: 'active', proto: 'vrrp' },
      { kind: 'fhrp', device: 'R2', iface: 'g0/0', group: 1, role: 'standby', proto: 'vrrp' },
      { kind: 'config', device: 'R1', regex: '^track 1 interface GigabitEthernet0/1 line-protocol', label: 'R1 tracks the line protocol of G0/1' },
      { kind: 'config', device: 'R1', regex: 'vrrp 1 track 1 decrement (2[1-9]|[3-9]\\d|1[01]\\d)\\b', label: 'R1 lowers its priority below 100 when the uplink fails' },
      { kind: 'ping', from: 'PC1', to: '192.168.1.1', label: 'PC1 reaches the virtual gateway' },
      { kind: 'ping', from: 'PC2', to: '10.0.0.10', label: 'PC2 reaches Server1' },
    ],
  },
  {
    id: 'lab-39',
    num: 39,
    title: 'Login with a RADIUS server (AAA client)',
    level: 'Intermediate',
    topic: 'm7-aaa',
    objective: 'Admins must log in to R1 with their account on the AAA server (RADIUS). The local user admin works only when the server does not answer.',
    devices: ['1 x Router', '1 x Switch', '1 x PC', '1 x Server'],
    diagram: `AdminPC .10 --[SW1]-- G0/0 .1 [R1]
                |
           AAA-Server .20  (RADIUS, users neha and imran)      192.168.1.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24, note: 'SSH already works with admin / Admin123' },
      { device: 'AdminPC', iface: 'Fa0', ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' },
      { device: 'AAA-Server', iface: 'Fa0', ip: '192.168.1.20', mask: M24, gw: '192.168.1.1', note: 'users neha / Neha123, imran / Imran123' },
    ],
    steps: [
      'AAA-Server → Services → AAA: add the network client R1, address 192.168.1.1, key `Radius123`, type RADIUS. A server does not answer routers it does not know.',
      'R1: `aaa new-model`. From now on AAA decides about every login.',
      'R1: `radius server LAB`, `address ipv4 192.168.1.20 auth-port 1812 acct-port 1813`, `key Radius123`.',
      'R1: `aaa authentication login default group radius local`. First RADIUS. The local users are used only if no server answers.',
      'Before you log out: `test aaa group radius neha Neha123 legacy`. It must say the user was authenticated.',
      'From AdminPC: `ssh -l neha 192.168.1.1`. Then try `ssh -l admin 192.168.1.1`: refused, because the server answers and does not know admin.',
      'Switch the AAA service off and try admin again: now it works. Switch the service on again.',
    ],
    config: [{ device: 'R1', commands: 'aaa new-model\nradius server LAB\n address ipv4 192.168.1.20 auth-port 1812 acct-port 1813\n key Radius123\nexit\naaa authentication login default group radius local' }],
    solveHosts: (t) => {
      t.devices.AAA.services!.aaa!.clients.push({ name: 'R1', ip: '192.168.1.1', key: 'Radius123', type: 'radius' });
      t.rev++;
    },
    verify: ['show aaa servers', 'test aaa group radius neha Neha123 legacy', 'show running-config | section aaa', 'Requests list in Services → AAA'],
    expected: `R1#test aaa group radius neha Neha123 legacy
Attempting authentication test to server-group radius using radius
User was successfully authenticated.`,
    errors: ['The key on R1 and on the server is different: the request is ignored, so R1 thinks the server is dead.', 'The client address on the server is not the address R1 sends from.', '"group radius" without "local": when the server is down nobody can log in.', 'Expecting the local user to work after the server said no. A reject is final.'],
    start: aaaNet(),
    checks: [
      { kind: 'config', device: 'R1', regex: '^aaa new-model', label: 'R1: AAA is on' },
      { kind: 'config', device: 'R1', regex: '^aaa authentication login default group radius local', label: 'R1: RADIUS first, then local users' },
      { kind: 'ssh', from: 'PC1', to: '192.168.1.1', user: 'neha', password: 'Neha123', label: 'neha logs in with the account on the server' },
      { kind: 'ssh', from: 'PC1', to: '192.168.1.1', user: 'imran', password: 'Imran123', label: 'imran logs in with the account on the server' },
      { kind: 'ssh', from: 'PC1', to: '192.168.1.1', user: 'admin', password: 'Admin123', expect: false, label: 'The local user admin is refused while the server answers' },
    ],
  },
  {
    id: 'lab-40',
    num: 40,
    title: 'Protect the edge: RA guard and storm control',
    level: 'Intermediate',
    topic: 'm7-l2sec',
    objective: 'A visitor plugged a router into SW1 Fa0/10. It sends router advertisements, so the PCs got a wrong IPv6 address too. Stop this with RA guard, and limit broadcast storms on the PC ports.',
    devices: ['2 x Router', '1 x Switch', '2 x PC'],
    diagram: `PC1 --Fa0/1--+
             [SW1] G0/1 ---- G0/0 [R1]  2001:DB8:1::1/64 (the real gateway)
PC2 --Fa0/2--+  |
              Fa0/10 --- [Visitor-Router]  2001:DB8:BAD::1/64`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '2001:DB8:1::1/64', mask: '-', note: 'and 192.168.1.1/24' },
      { device: 'Visitor-Router', iface: 'G0/0', ip: '2001:DB8:BAD::1/64', mask: '-', note: 'not yours: do not configure it' },
      { device: 'PC1 / PC2', iface: 'Fa0', ip: '192.168.1.10 / .11', mask: M24, gw: '192.168.1.1', note: 'IPv6 automatic (SLAAC)' },
    ],
    steps: [
      'PC1: `ipconfig`. Which IPv6 prefix and which gateway did it get? 2001:DB8:BAD does not belong to this network.',
      'SW1: `ipv6 nd raguard policy HOSTS`, `device-role host`. Then `ipv6 nd raguard policy ROUTER`, `device-role router`.',
      'All access ports: `interface range fa0/1 - 24`, `ipv6 nd raguard attach-policy HOSTS`. From now on router advertisements that come in there are dropped.',
      'The port to the real router: `interface g0/1`, `ipv6 nd raguard attach-policy ROUTER`.',
      'PC ports: `interface range fa0/1 - 2`, `storm-control broadcast level 20 10`, `storm-control action shutdown`. Above 20 % broadcast the port is shut down.',
      'Check PC1 again: only the prefix 2001:DB8:1 is left.',
    ],
    config: [
      {
        device: 'SW1',
        commands:
          'ipv6 nd raguard policy HOSTS\n device-role host\nipv6 nd raguard policy ROUTER\n device-role router\ninterface range fa0/1 - 24\n ipv6 nd raguard attach-policy HOSTS\ninterface g0/1\n ipv6 nd raguard attach-policy ROUTER\ninterface range fa0/1 - 2\n storm-control broadcast level 20 10\n storm-control action shutdown',
      },
    ],
    verify: ['show ipv6 nd raguard policy', 'show storm-control', 'show running-config interface fa0/10', 'ipconfig (PC1)'],
    expected: `SW1#show storm-control
Interface  Filter State   Upper        Lower        Current
---------  -------------  -----------  -----------  ----------
Fa0/1      Forwarding          20.00%       10.00%       0.00%`,
    errors: ['A host policy on the port of the real router: then no PC gets an IPv6 address.', 'RA guard only on the port of the visitor. The next visitor uses another port.', 'Storm control with a very low level: normal ARP and DHCP broadcasts already trigger it.'],
    start: edgeNet(),
    checks: [
      { kind: 'ip6', device: 'PC1', prefix: '2001:db8:bad::/64', expect: false, label: 'PC1 no longer uses the prefix of the visitor' },
      { kind: 'ip6', device: 'PC1', prefix: '2001:db8:1::/64', label: 'PC1 has an address from the real router' },
      { kind: 'config', device: 'SW1', regex: 'interface FastEthernet0/10\\n(?: .*\\n)*? ipv6 nd raguard', label: 'RA guard on Fa0/10' },
      { kind: 'config', device: 'SW1', regex: 'interface FastEthernet0/1\\n(?: .*\\n)*? storm-control broadcast level', label: 'Storm control for broadcast on Fa0/1' },
      { kind: 'config', device: 'SW1', regex: 'interface FastEthernet0/2\\n(?: .*\\n)*? storm-control action shutdown', label: 'Fa0/2 is shut down in a storm' },
    ],
  },
  {
    id: 'lab-41',
    num: 41,
    title: 'Back up and restore with SCP',
    level: 'Beginner',
    topic: 'm7-files',
    objective: 'Copy the configuration of R1 to the file server over SSH (SCP), and make R1 itself an SCP server so the admin can fetch files from it.',
    devices: ['1 x Router', '1 x Switch', '1 x PC', '1 x Server'],
    diagram: `AdminPC .10 --[SW1]-- G0/0 .1 [R1]
                |
           FileServer .20  (SSH / SFTP, user backup)      192.168.1.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24 },
      { device: 'AdminPC', iface: 'Fa0', ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' },
      { device: 'FileServer', iface: 'Fa0', ip: '192.168.1.20', mask: M24, gw: '192.168.1.1', note: 'user backup / Backup123' },
    ],
    steps: [
      'R1: save first with `copy running-config startup-config`.',
      'R1: `copy running-config scp:`. Remote host 192.168.1.20, user name backup, file name r1-backup.cfg, password Backup123.',
      'FileServer → Services → SFTP: open the file and look at it.',
      'Now the other direction. SCP uses SSH, so R1 needs SSH: `ip domain-name lab.local`, `crypto key generate rsa` (2048).',
      'R1: `username admin privilege 15 secret Admin123`, `line vty 0 4`, `login local`, `transport input ssh`, and `ip scp server enable`.',
      'AdminPC: `scp admin@192.168.1.1:running-config r1.txt`, password Admin123. Then `type r1.txt`.',
      'Try a restore: change the hostname of R1, then `copy scp: running-config` from the server. The old name is back.',
    ],
    config: [{ device: 'R1', commands: 'ip domain-name lab.local\ncrypto key generate rsa general-keys modulus 2048\nusername admin privilege 15 secret Admin123\nip scp server enable\nline vty 0 4\n login local\n transport input ssh' }],
    solveHosts: (t) => {
      const { ssh } = t.devices.SRV.services!;
      ssh!.files.push({ name: 'r1-backup.cfg', content: 'hostname R1\n' });
      putFile(pcFiles(t.devices.PC1), 'r1.txt', 'hostname R1\n');
      t.rev++;
    },
    verify: ['Services → SFTP on FileServer', 'dir (AdminPC)', 'show running-config | include scp', 'show ip ssh'],
    expected: `R1#copy running-config scp:
Address or name of remote host []? 192.168.1.20
Destination username [R1]? backup
Destination filename [r1-confg]? r1-backup.cfg
Password:
Writing r1-backup.cfg !!
742 bytes copied in 0.182 secs (4067 bytes/sec)`,
    errors: ['The SCP user on the router has no privilege 15: the copy is refused.', 'Telnet only on the vty lines: SCP needs SSH.', 'Using TFTP for this over the Internet: no password and no encryption.'],
    start: backupNet(),
    checks: [
      { kind: 'file', device: 'SRV', where: 'ssh', regex: '^hostname R1', label: 'FileServer has the configuration of R1' },
      { kind: 'config', device: 'R1', regex: '^ip scp server enable', label: 'R1 is an SCP server' },
      { kind: 'ssh', from: 'PC1', to: '192.168.1.1', user: 'admin', password: 'Admin123', priv: true, label: 'admin logs in to R1 with SSH and has privilege 15' },
      { kind: 'file', device: 'PC1', where: 'flash', regex: '^hostname R1', label: 'AdminPC fetched the running-config with scp' },
    ],
  },
  {
    id: 'lab-42',
    num: 42,
    title: 'DNS records: A, AAAA, CNAME, MX, NS and PTR',
    level: 'Beginner',
    topic: 'm7-dnsrec',
    objective: 'Fill the zone office.local on the DNS server and test every record type from PC1 with nslookup.',
    devices: ['3 x Server', '1 x Switch', '1 x PC'],
    diagram: `PC1 .10 --[SW1]--+-- DNS-Server   192.168.1.20
                 +-- Web-Server   192.168.1.30 / 2001:DB8:1::30
                 +-- Mail-Server  192.168.1.40`,
    ipTable: [
      { device: 'DNS-Server', iface: 'Fa0', ip: '192.168.1.20', mask: M24, note: 'ns1.office.local' },
      { device: 'Web-Server', iface: 'Fa0', ip: '192.168.1.30', mask: M24, note: 'web.office.local, alias www' },
      { device: 'Mail-Server', iface: 'Fa0', ip: '192.168.1.40', mask: M24, note: 'mail.office.local' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: M24, note: 'DNS 192.168.1.20' },
    ],
    steps: [
      'DNS-Server → Services → DNS. Add the **A** records: web.office.local → 192.168.1.30, mail.office.local → 192.168.1.40, ns1.office.local → 192.168.1.20.',
      '**AAAA**: web.office.local → 2001:db8:1::30.',
      '**CNAME** (alias): www.office.local → web.office.local.',
      '**MX** (mail server of the domain): office.local → 10 mail.office.local. **NS**: office.local → ns1.office.local.',
      '**PTR** (address to name): 192.168.1.30 → web.office.local.',
      'PC1: `nslookup www.office.local`, `nslookup -type=aaaa web.office.local`, `nslookup -type=mx office.local`, `nslookup -type=ns office.local`, `nslookup 192.168.1.30`.',
      'PC1 → Web Browser: open http://www.office.local.',
    ],
    config: [],
    solveHosts: (t) => {
      t.devices.SRV.services!.dns.records.push(...DNS_RECORDS);
      t.rev++;
    },
    verify: ['nslookup www.office.local (PC1)', 'nslookup -type=mx office.local (PC1)', 'nslookup 192.168.1.30 (PC1)'],
    expected: `C:\\>nslookup -type=mx office.local
office.local    MX preference = 10, mail exchanger = mail.office.local`,
    errors: ['An MX record that points to an IP address. It must point to a name, and that name needs an A record.', 'A CNAME for a name that also has an A record.', 'Forgetting the PTR record and wondering why the reverse lookup finds nothing.'],
    start: dnsNet(),
    checks: [
      { kind: 'record', from: 'PC1', name: 'web.office.local', type: 'A', value: '192.168.1.30', label: 'A record: web.office.local' },
      { kind: 'record', from: 'PC1', name: 'web.office.local', type: 'AAAA', label: 'AAAA record: web.office.local' },
      { kind: 'record', from: 'PC1', name: 'www.office.local', type: 'CNAME', value: 'web.office.local', label: 'CNAME: www.office.local → web.office.local' },
      { kind: 'record', from: 'PC1', name: 'office.local', type: 'MX', value: 'mail.office.local', label: 'MX: mail server of office.local' },
      { kind: 'record', from: 'PC1', name: 'office.local', type: 'NS', value: 'ns1.office.local', label: 'NS: name server of office.local' },
      { kind: 'record', from: 'PC1', name: '192.168.1.30', type: 'PTR', value: 'web.office.local', label: 'PTR: 192.168.1.30 → web.office.local' },
      { kind: 'dns', from: 'PC1', name: 'mail.office.local', ip: '192.168.1.40', label: 'The mail server name has an address' },
      { kind: 'http', from: 'PC1', url: 'http://www.office.local', label: 'PC1 opens http://www.office.local' },
    ],
  },
  {
    id: 'lab-43',
    num: 43,
    title: 'Find the bad cables and the duplex mismatch',
    level: 'Intermediate',
    topic: 'm7-phys',
    objective: 'Users complain about lost connections and a slow network. Three links have a physical fault: a broken cable, a cable that is too long and a duplex mismatch. Find each one with show commands and repair it.',
    devices: ['2 x Switch', '1 x Router', '3 x PC'],
    diagram: `PC1 --Fa0/1--+                              +--Fa0/23-- G0/0 [R1]
             [SW1] Fa0/24 ------ Fa0/24 [SW2]
PC2 --Fa0/2--+                              +--Fa0/1--- PC3        192.168.1.0/24`,
    ipTable: [
      { device: 'PC1 / PC2 / PC3', iface: 'Fa0', ip: '192.168.1.10 / .11 / .12', mask: M24, gw: '192.168.1.1' },
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24 },
    ],
    steps: [
      'Start with `show interfaces status` on both switches. Which port with a cable is notconnect?',
      'SW1: `test cable-diagnostics tdr interface fa0/2`, then `show cable-diagnostics tdr interface fa0/2`. "Open" at 24 m means the wire is cut 24 m from the switch.',
      'Repair: click that cable on the canvas and press **Replace with a new cable**.',
      'PC1: `ping -n 20 192.168.1.12`. Some replies are missing. `show interfaces fa0/24` on both switches: one side is Full-duplex, the other Half-duplex. Late collisions on the half side, CRC errors on the full side. `show logging` has a CDP message about it too.',
      'Repair the duplex mismatch: put both sides on auto (`speed auto`, `duplex auto`), or both sides on the same fixed values.',
      '`show interfaces counters errors` on SW2: which port still counts FCS errors with the same duplex on both sides? That cable is longer than 100 m. Replace it.',
      'Clear the counters (`clear counters`), ping again and make sure no new errors appear.',
    ],
    config: [{ device: 'SW1', commands: 'interface fa0/24\n speed auto\n duplex auto' }],
    solveHosts: (t) => {
      Object.assign(link(t, 'PC2', 'SW1'), { len: undefined, fault: undefined });
      Object.assign(link(t, 'SW2', 'R1'), { len: undefined, fault: undefined });
      t.rev++;
    },
    verify: ['show interfaces status', 'show interfaces counters errors', 'show interfaces fa0/24', 'show cable-diagnostics tdr interface fa0/2'],
    expected: `SW1#show interfaces status
Port      Name               Status       Vlan       Duplex  Speed Type
Fa0/1                        connected    1          a-full  a-100 10/100BaseTX
Fa0/2                        connected    1          a-full  a-100 10/100BaseTX
Fa0/24                       connected    1          a-full  a-100 10/100BaseTX`,
    errors: ['Thinking a duplex mismatch takes the link down. The link stays up, it only gets slow.', 'Fixing speed and duplex on one side only.', 'Copper longer than 100 m. Use fibre or put a switch in between.'],
    start: cableNet(),
    checks: [
      { kind: 'cables', label: 'Every cable is up and runs without errors' },
      { kind: 'ping', from: 'PC2', to: '192.168.1.1', label: 'PC2 reaches the gateway' },
      { kind: 'ping', from: 'PC1', to: '192.168.1.12', label: 'PC1 reaches PC3' },
    ],
  },
  {
    id: 'lab-44',
    num: 44,
    title: 'Power an access point and a camera with PoE',
    level: 'Beginner',
    topic: 'm7-poe',
    objective: 'The access point and the camera have no power adapter. Let the switch power them through the network cable, and check how much of the power budget is used.',
    devices: ['1 x Router', '1 x PoE switch (3650-24PS)', '1 x Access point', '1 x IP camera', '1 x Laptop'],
    diagram: `[R1] G0/0 ---- G1/0/1 [SW1] G1/0/5 ---- [AP1] ))) LAP1   SSID Office
 DHCP                       G1/0/6 ---- [CAM1] 192.168.1.15`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24, note: 'DHCP server' },
      { device: 'CAM1', iface: 'Fa0', ip: '192.168.1.15', mask: M24, gw: '192.168.1.1' },
      { device: 'LAP1', iface: 'Wireless0', ip: 'DHCP', mask: '-', note: 'SSID Office, password Office123' },
    ],
    steps: [
      'The canvas shows NO POWER on AP1 and CAM1. SW1: `show power inline`. Admin is off on both ports: somebody typed `power inline never`.',
      'SW1: `interface range g1/0/5 - 6`, `power inline auto`. Watch the messages: the switch finds the device and grants the power.',
      '`show power inline` again: how many watts does the access point take, and how much is left of the budget?',
      'Give the ports a description: `description AP1` on g1/0/5 and `description CAM1` on g1/0/6.',
      'LAP1: Config tab → Renew. It joins the SSID Office and gets an address. Then ping the camera.',
    ],
    config: [{ device: 'SW1', commands: 'interface range g1/0/5 - 6\n power inline auto\ninterface g1/0/5\n description AP1\ninterface g1/0/6\n description CAM1' }],
    solveHosts: (t) => renew(t, 'LAP1'),
    verify: ['show power inline', 'show power inline g1/0/5', 'show interfaces status'],
    expected: `SW1#show power inline
Interface Admin  Oper       Power   Device              Class Max
Gi1/0/5   auto   on         30.0    AIR-AP2802I         4     30.0
Gi1/0/6   auto   on         15.4    IP Camera           3     30.0`,
    errors: ['A switch without PoE: it moves the data, but the access point stays dark.', 'More devices than the power budget allows: the last ones get "power-deny".', 'Using fibre for a PoE device. Light carries no power.'],
    start: poeNet(),
    checks: [
      { kind: 'power', device: 'AP1' },
      { kind: 'power', device: 'CAM1' },
      { kind: 'config', device: 'SW1', regex: 'interface GigabitEthernet1/0/5\\n description \\S', label: 'G1/0/5 has a description' },
      { kind: 'dhcp', device: 'LAP1' },
      { kind: 'ping', from: 'LAP1', to: '192.168.1.15', label: 'The laptop reaches the camera over Wi-Fi' },
    ],
  },
  {
    id: 'lab-45',
    num: 45,
    title: 'Router as DHCP client and DHCP relay',
    level: 'Intermediate',
    topic: 'm7-dhcpts',
    objective: 'R1 gets its Internet address from the provider with DHCP. The PCs get their address from a DHCP server in another subnet, so R1 must also be a DHCP relay. Then give the PCs Internet with PAT.',
    devices: ['2 x Router', '2 x Switch', '1 x PC', '1 x Server'],
    diagram: `PC1 (DHCP) --[SW1]-- G0/0 .1 [R1] G0/1 (DHCP client) ---- G0/1 [ISP] 203.0.113.1, Lo0 8.8.8.8
192.168.10.0/24              | G0/2 .1
                          [SW2]-- DHCP-Server 192.168.50.10`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.10.1', mask: M24 },
      { device: 'R1', iface: 'G0/1', ip: 'DHCP', mask: '-', note: 'from the provider' },
      { device: 'R1', iface: 'G0/2', ip: '192.168.50.1', mask: M24 },
      { device: 'DHCP-Server', iface: 'Fa0', ip: '192.168.50.10', mask: M24, gw: '192.168.50.1', note: 'pool 192.168.10.50 and up' },
      { device: 'PC1', iface: 'Fa0', ip: 'DHCP', mask: '-' },
    ],
    steps: [
      'R1: `interface g0/1`, `ip address dhcp`, `no shutdown`. Wait for the message %DHCP-6-ADDRESS_ASSIGN.',
      '`show ip interface brief`: the method is DHCP. `show ip route`: the default route came with the lease (administrative distance 254).',
      'PC1 has 169.254.x.x. Its DHCP Discover is a broadcast, and routers do not forward broadcasts.',
      'R1: `interface g0/0`, `ip helper-address 192.168.50.10`. The helper goes on the port where the broadcast comes in.',
      'PC1: `ipconfig /renew`.',
      'PAT: `access-list 1 permit 192.168.10.0 0.0.0.255`, `ip nat inside source list 1 interface g0/1 overload`, `ip nat inside` on g0/0 and `ip nat outside` on g0/1.',
      'PC1: `ping 8.8.8.8`.',
    ],
    config: [{ device: 'R1', commands: 'interface g0/1\n no shutdown\n ip address dhcp\n ip nat outside\ninterface g0/0\n ip helper-address 192.168.50.10\n ip nat inside\nexit\naccess-list 1 permit 192.168.10.0 0.0.0.255\nip nat inside source list 1 interface g0/1 overload' }],
    solveHosts: (t) => renew(t, 'PC1'),
    verify: ['show ip interface brief', 'show dhcp lease', 'show ip route', 'show ip interface g0/0', 'ipconfig /all (PC1)', 'show ip nat translations'],
    expected: `R1#show ip interface brief
GigabitEthernet0/0     192.168.10.1    YES manual up                    up
GigabitEthernet0/1     203.0.113.100   YES DHCP   up                    up
GigabitEthernet0/2     192.168.50.1    YES manual up                    up`,
    errors: ['The helper address on the port of the server. It belongs on the port of the clients.', 'The DHCP server has no gateway: the answer never comes back to R1.', 'A static default route next to the DHCP one: the static route (AD 1) wins.'],
    start: branchDhcp(),
    checks: [
      { kind: 'lease', device: 'R1', iface: 'g0/1' },
      { kind: 'route', device: 'R1', prefix: '0.0.0.0/0', label: 'R1 has a default route' },
      { kind: 'config', device: 'R1', regex: 'interface GigabitEthernet0/0\\n(?: .*\\n)*? ip helper-address 192\\.168\\.50\\.10', label: 'R1 G0/0 relays DHCP to 192.168.50.10' },
      { kind: 'dhcp', device: 'PC1' },
      { kind: 'ping', from: 'PC1', to: '8.8.8.8', label: 'PC1 reaches the Internet (8.8.8.8)' },
    ],
  },
  {
    id: 'lab-46',
    num: 46,
    title: 'Ansible: one playbook for four devices',
    level: 'Intermediate',
    topic: 'm7-ansible',
    objective: 'Put the same NTP and log server on two routers and two switches, and create the office VLANs on both switches, without logging in to a single device by hand. Use Ansible on the Linux PC.',
    devices: ['2 x Router', '2 x Switch', '1 x Linux PC', '1 x Server'],
    diagram: `Control (Linux) .10 --[SW1 .3]--+-- [R1 .1]
                        |       +-- [R2 .2]
              NTP-Syslog .20    +-- [SW2 .4]        192.168.1.0/24`,
    ipTable: [
      { device: 'R1 / R2', iface: 'G0/0', ip: '192.168.1.1 / .2', mask: M24, note: 'SSH: admin / Admin123, enable: class' },
      { device: 'SW1 / SW2', iface: 'Vlan1', ip: '192.168.1.3 / .4', mask: M24, note: 'same users' },
      { device: 'Control', iface: 'Fa0', ip: '192.168.1.10', mask: M24, note: 'Linux, Ansible tab' },
      { device: 'NTP-Syslog', iface: 'Fa0', ip: '192.168.1.20', mask: M24 },
    ],
    steps: [
      'Open **Control** → **Ansible**. The inventory already lists the devices, their addresses and the login. Read it: groups in [ ], variables at the end.',
      'Load the example "Run a show command on all devices" and run it. The PLAY RECAP at the end says ok for every device.',
      'Load "Same settings on all devices". It sets `ntp server 192.168.1.20` and `logging host 192.168.1.20`. Press **Check only** first: it tells you what would change.',
      'Run it. Every device shows *changed*. Run it a second time: now everything is *ok* and nothing changes. This is called **idempotent**.',
      'Load "VLANs on all switches" and run it: VLAN 10 SALES, 20 HR and 30 GUEST on both switches.',
      'Check on SW2 with `show vlan brief` and on R1 with `show ntp associations`.',
      'Try a mistake on purpose: change the password in the inventory. What does Ansible print, and what does the recap count?',
    ],
    config: [],
    solveHosts: (t) => {
      const inv = makeInventory(t, 'PC1');
      for (const id of ['config', 'vlans']) runPlaybook(t, 'PC1', inv, PLAYBOOKS.find((p) => p.id === id)!.text);
      t.rev++;
    },
    verify: ['PLAY RECAP in the Ansible tab', 'show vlan brief (SW2)', 'show running-config | include ntp|logging (R1)', 'show ntp associations (R1)'],
    expected: `PLAY RECAP *********************************************************************
R1                         : ok=2    changed=1    unreachable=0    failed=0    skipped=0
SW2                        : ok=2    changed=1    unreachable=0    failed=0    skipped=0`,
    errors: ['Tabs in the YAML file. YAML allows only spaces.', 'Short commands such as "int g0/0" in ios_config. Ansible compares the text with the running-config, so it finds a difference on every run. Write the full command.', 'No SSH on the device: UNREACHABLE.'],
    start: ansibleNet(),
    checks: [
      ...['R1', 'R2', 'SW1', 'SW2'].map((device) => ({ kind: 'config' as const, device, regex: '^ntp server 192\\.168\\.1\\.20', label: `${device}: NTP server 192.168.1.20` })),
      ...['R1', 'R2', 'SW1', 'SW2'].map((device) => ({ kind: 'config' as const, device, regex: '^logging host 192\\.168\\.1\\.20|^logging 192\\.168\\.1\\.20', label: `${device}: log server 192.168.1.20` })),
      ...['SW1', 'SW2'].flatMap((device) => [
        { kind: 'vlan' as const, device, vlan: 10, name: 'SALES' },
        { kind: 'vlan' as const, device, vlan: 20, name: 'HR' },
        { kind: 'vlan' as const, device, vlan: 30, name: 'GUEST' },
      ]),
    ],
  },
];
