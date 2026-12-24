// Labs for module 8: advanced routing, tunnels and VPN. They go further than CCNA.
import type { Lab } from '../types';
import type { ScenarioSpec } from '../../engine/scenario';
import { at } from './helpers';

const M24 = '255.255.255.0';
const M30 = '255.255.255.252';
const itf = (i: string, ip: string, mask = M24, more = '') => `interface ${i}\n ip address ${ip} ${mask}\n no shutdown\n${more}exit\n`;

// ---------------------------------------------------------------------------
/** PC1 - R1 - R2 - R3 - R4 - PC4 */
const areasNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1.6), at('R1', 'router', 1.2, 1), at('R2', 'router', 2.6, 0.4), at('R3', 'router', 4, 0.4), at('R4', 'router', 5.4, 1), at('PC4', 'pc', 6.6, 1.6)],
  links: [
    ['PC1', 'fa0', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
    ['R2', 'g0/0', 'R3', 'g0/0', 'copper-cross'],
    ['R3', 'g0/1', 'R4', 'g0/1', 'copper-cross'],
    ['PC4', 'fa0', 'R4', 'g0/0'],
  ],
  config: {
    R1: `hostname R1\n${itf('g0/0', '172.16.0.1')}${itf('g0/1', '10.1.12.1', M30)}${itf('lo1', '172.16.1.1')}${itf('lo2', '172.16.2.1')}${itf('lo3', '172.16.3.1')}`,
    R2: `hostname R2\n${itf('g0/1', '10.1.12.2', M30)}${itf('g0/0', '10.0.23.1', M30)}`,
    R3: `hostname R3\n${itf('g0/0', '10.0.23.2', M30)}${itf('g0/1', '10.2.34.1', M30)}`,
    R4: `hostname R4\n${itf('g0/1', '10.2.34.2', M30)}${itf('g0/0', '172.20.4.1')}`,
  },
  hosts: { PC1: { ip: '172.16.0.10', gw: '172.16.0.1' }, PC4: { ip: '172.20.4.10', gw: '172.20.4.1' } },
});

const stubNet = (): ScenarioSpec => ({
  devices: [at('PC5', 'pc', 0, 0.2), at('R5', 'router', 1.2, 0.2), at('R2', 'router', 2.6, 1), at('R1', 'router', 2.6, 2.4), at('R3', 'router', 4.2, 1), at('PC3', 'pc', 5.6, 1)],
  links: [
    ['PC5', 'fa0', 'R5', 'g0/0'],
    ['R5', 'g0/1', 'R2', 'g0/2', 'copper-cross'],
    ['R1', 'g0/0', 'R2', 'g0/0', 'copper-cross'],
    ['R2', 'g0/1', 'R3', 'g0/1', 'copper-cross'],
    ['PC3', 'fa0', 'R3', 'g0/0'],
  ],
  config: {
    R1: `hostname R1\n${itf('g0/0', '10.0.12.1', M30)}${itf('lo0', '1.1.1.1', '255.255.255.255')}${itf('lo1', '10.10.1.1')}router ospf 1\n router-id 1.1.1.1\n network 0.0.0.0 255.255.255.255 area 0`,
    R2: `hostname R2\n${itf('g0/0', '10.0.12.2', M30)}${itf('g0/1', '10.1.23.1', M30)}${itf('g0/2', '10.2.25.1', M30)}router ospf 1\n router-id 2.2.2.2\n network 10.0.12.0 0.0.0.3 area 0\n network 10.1.23.0 0.0.0.3 area 1\n network 10.2.25.0 0.0.0.3 area 2`,
    R3: `hostname R3\n${itf('g0/1', '10.1.23.2', M30)}${itf('g0/0', '10.3.0.1')}router ospf 1\n router-id 3.3.3.3\n network 10.1.23.0 0.0.0.3 area 1\n network 10.3.0.0 0.0.0.255 area 3`,
    R5: `hostname R5\n${itf('g0/1', '10.2.25.2', M30)}${itf('g0/0', '10.2.5.1')}router ospf 1\n router-id 5.5.5.5\n network 10.2.0.0 0.0.255.255 area 2`,
  },
  hosts: { PC3: { ip: '10.3.0.10', gw: '10.3.0.1' }, PC5: { ip: '10.2.5.10', gw: '10.2.5.1' } },
});

const ospfAuthNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1), at('R1', 'router', 1.3, 1), at('SW1', 'switch', 2.7, 1), at('R2', 'router', 4.1, 1), at('SRV', 'server', 5.4, 1, 'Web-Server'), at('ROGUE', 'router', 2.7, 2.4, 'Unknown-Router')],
  links: [
    ['PC1', 'fa0', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'SW1', 'g0/1'],
    ['R2', 'g0/1', 'SW1', 'g0/2'],
    ['SRV', 'fa0', 'R2', 'g0/0'],
    ['ROGUE', 'g0/0', 'SW1', 'fa0/10'],
  ],
  config: {
    R1: `hostname R1\n${itf('g0/0', '192.168.1.1')}${itf('g0/1', '10.0.0.1')}router ospf 1\n router-id 1.1.1.1\n network 192.168.1.0 0.0.0.255 area 0\n network 10.0.0.0 0.0.0.255 area 0`,
    R2: `hostname R2\n${itf('g0/0', '192.168.9.1')}${itf('g0/1', '10.0.0.2')}router ospf 1\n router-id 2.2.2.2\n network 192.168.9.0 0.0.0.255 area 0\n network 10.0.0.0 0.0.0.255 area 0`,
    ROGUE: `${itf('g0/0', '10.0.0.66')}${itf('lo0', '192.168.9.10', '255.255.255.255')}router ospf 1\n router-id 66.66.66.66\n network 0.0.0.0 255.255.255.255 area 0`,
    SW1: 'hostname SW1',
  },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, SRV: { ip: '192.168.9.10', gw: '192.168.9.1' } },
  servers: { SRV: { http: { enabled: true, page: '<h1>Company web site</h1>' } } },
});

const mergeNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1.6), at('R1', 'router', 1.2, 0.8), at('R2', 'router', 2.8, 0.8), at('R3', 'router', 4.4, 0.8), at('PC3', 'pc', 5.6, 1.6)],
  links: [
    ['PC1', 'fa0', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
    ['R2', 'g0/0', 'R3', 'g0/1', 'copper-cross'],
    ['PC3', 'fa0', 'R3', 'g0/0'],
  ],
  config: {
    R1: `hostname R1\n${itf('g0/0', '172.16.1.1')}${itf('g0/1', '10.0.12.1', M30)}router ospf 1\n router-id 1.1.1.1\n network 172.16.1.0 0.0.0.255 area 0\n network 10.0.12.0 0.0.0.3 area 0`,
    R2: `hostname R2\n${itf('g0/1', '10.0.12.2', M30)}${itf('g0/0', '10.0.23.1', M30)}router ospf 1\n router-id 2.2.2.2\n network 10.0.12.0 0.0.0.3 area 0\nrouter eigrp 100\n no auto-summary\n network 10.0.23.0 0.0.0.3`,
    R3: `hostname R3\n${itf('g0/1', '10.0.23.2', M30)}${itf('g0/0', '192.168.3.1')}${itf('lo99', '192.168.99.1')}router eigrp 100\n no auto-summary\n network 10.0.23.0 0.0.0.3\n network 192.168.3.0\n network 192.168.99.0`,
  },
  hosts: { PC1: { ip: '172.16.1.10', gw: '172.16.1.1' }, PC3: { ip: '192.168.3.10', gw: '192.168.3.1' } },
});

const bgpNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 1.6), at('R1', 'router', 1.2, 0.8), at('ISP1', 'router', 2.8, 0.2, 'ISP-A'), at('ISP2', 'router', 4.4, 0.2, 'ISP-B'), at('R2', 'router', 6, 0.8), at('PC2', 'pc', 7.2, 1.6)],
  links: [
    ['PC1', 'fa0', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'ISP1', 'g0/0', 'copper-cross'],
    ['ISP1', 'g0/1', 'ISP2', 'g0/1', 'copper-cross'],
    ['ISP2', 'g0/0', 'R2', 'g0/1', 'copper-cross'],
    ['PC2', 'fa0', 'R2', 'g0/0'],
  ],
  config: {
    R1: `hostname R1\n${itf('g0/0', '198.51.100.1')}${itf('g0/1', '203.0.113.2', M30)}`,
    R2: `hostname R2\n${itf('g0/0', '192.0.2.1')}${itf('g0/1', '203.0.113.10', M30)}`,
    ISP1: `hostname ISP-A\n${itf('g0/0', '203.0.113.1', M30)}${itf('g0/1', '203.0.113.5', M30)}router bgp 100\n bgp router-id 100.100.100.100\n neighbor 203.0.113.2 remote-as 65001\n neighbor 203.0.113.2 description Customer R1\n neighbor 203.0.113.6 remote-as 200`,
    ISP2: `hostname ISP-B\n${itf('g0/0', '203.0.113.9', M30)}${itf('g0/1', '203.0.113.6', M30)}router bgp 200\n bgp router-id 200.200.200.200\n neighbor 203.0.113.10 remote-as 65002\n neighbor 203.0.113.10 description Customer R2\n neighbor 203.0.113.5 remote-as 100`,
  },
  hosts: { PC1: { ip: '198.51.100.10', gw: '198.51.100.1' }, PC2: { ip: '192.0.2.10', gw: '192.0.2.1' } },
});

/** PC1 - HQ - ISP - Branch - PC2; both sites already use the Internet through PAT when `nat` is set */
const siteNet = (nat: boolean): ScenarioSpec => {
  const site = (name: string, wan: string, gw: string, lan: string) =>
    `hostname ${name}\n${itf('g0/0', wan, M30, nat ? ' ip nat outside\n' : '')}${itf('g0/1', lan, M24, nat ? ' ip nat inside\n' : '')}ip route 0.0.0.0 0.0.0.0 ${gw}\n${nat ? `ip access-list extended NAT\n permit ip ${lan.replace(/\d+$/, '0')} 0.0.0.255 any\nexit\nip nat inside source list NAT interface g0/0 overload` : ''}`;
  return {
    devices: [at('PC1', 'pc', 0, 1.6), at('HQ', 'router', 1.3, 0.8), at('ISP', 'router', 3, 0.8), at('BR', 'router', 4.7, 0.8, 'Branch'), at('PC2', 'pc', 6, 1.6), at('WEB', 'server', 3, 2.2, 'Internet-Server')],
    links: [
      ['PC1', 'fa0', 'HQ', 'g0/1'],
      ['HQ', 'g0/0', 'ISP', 'g0/0', 'copper-cross'],
      ['ISP', 'g0/1', 'BR', 'g0/0', 'copper-cross'],
      ['PC2', 'fa0', 'BR', 'g0/1'],
      ['WEB', 'fa0', 'ISP', 'g0/2'],
    ],
    config: {
      HQ: site('HQ', '203.0.113.2', '203.0.113.1', '192.168.1.1'),
      BR: site('Branch', '203.0.113.6', '203.0.113.5', '192.168.2.1'),
      ISP: `hostname ISP\n${itf('g0/0', '203.0.113.1', M30)}${itf('g0/1', '203.0.113.5', M30)}${itf('g0/2', '198.51.100.1')}`,
    },
    hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.2.10', gw: '192.168.2.1' }, WEB: { ip: '198.51.100.10', gw: '198.51.100.1' } },
    servers: { WEB: { http: { enabled: true, page: '<h1>Public web site</h1>' } } },
  };
};

const acl6Net = (): ScenarioSpec => ({
  devices: [at('STAFF', 'pc', 0, 0.4, 'Staff-PC'), at('GUEST', 'laptop', 0, 2, 'Guest-Laptop'), at('R1', 'router', 1.8, 1.2), at('SW3', 'switch', 3.4, 1.2), at('WEB', 'server', 4.9, 0.4, 'Web-Server'), at('DB', 'server', 4.9, 2, 'DB-Server')],
  links: [
    ['STAFF', 'fa0', 'R1', 'g0/0'],
    ['GUEST', 'fa0', 'R1', 'g0/1'],
    ['R1', 'g0/2', 'SW3', 'g0/1'],
    ['WEB', 'fa0', 'SW3', 'fa0/1'],
    ['DB', 'fa0', 'SW3', 'fa0/2'],
  ],
  config: {
    R1: 'hostname R1\nipv6 unicast-routing\ninterface g0/0\n ipv6 address 2001:db8:10::1/64\n no shutdown\ninterface g0/1\n ipv6 address 2001:db8:20::1/64\n no shutdown\ninterface g0/2\n ipv6 address 2001:db8:30::1/64\n no shutdown',
    SW3: 'hostname SW3',
  },
  hosts: {
    STAFF: { ipv6: '2001:DB8:10::10/64', gw6: '2001:DB8:10::1' },
    GUEST: { ipv6: '2001:DB8:20::20/64', gw6: '2001:DB8:20::1' },
    WEB: { ipv6: '2001:DB8:30::80/64', gw6: '2001:DB8:30::1' },
    DB: { ipv6: '2001:DB8:30::33/64', gw6: '2001:DB8:30::1' },
  },
  servers: { WEB: { http: { enabled: true, page: '<h1>Company web site</h1>' } }, DB: { http: { enabled: true, page: '<h1>Database admin page</h1>' } } },
});

const dhcp6Net = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 0.2), at('PC2', 'pc', 0, 1.2), at('SW1', 'switch', 1.4, 0.7), at('R1', 'router', 2.9, 1.3), at('LAP', 'laptop', 1.4, 2.2, 'Meeting-Laptop'), at('SRV', 'server', 4.5, 1.3, 'DNS-Web')],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/2'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['LAP', 'fa0', 'R1', 'g0/1'],
    ['SRV', 'fa0', 'R1', 'g0/2'],
  ],
  config: {
    R1: 'hostname R1\nipv6 unicast-routing\ninterface g0/0\n description Office\n ipv6 address 2001:db8:1::1/64\n no shutdown\ninterface g0/1\n description Meeting room\n ipv6 address 2001:db8:2::1/64\n no shutdown\ninterface g0/2\n description Servers\n ipv6 address 2001:db8:30::1/64\n no shutdown',
    SW1: 'hostname SW1',
  },
  hosts: { PC1: { ipv6: 'auto' }, PC2: { ipv6: 'auto' }, LAP: { ipv6: 'auto' }, SRV: { ipv6: '2001:DB8:30::53/64', gw6: '2001:DB8:30::1' } },
  servers: { SRV: { dns: { enabled: true, records: [{ name: 'intranet.office.local', type: 'AAAA', value: '2001:DB8:30::53' }] }, http: { enabled: true, page: '<h1>Intranet</h1>' } } },
});

const rootNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 2.4), at('SW3', 'switch', 1.4, 1.8), at('SW1', 'switch', 1.4, 0.4), at('SW2', 'switch', 3.4, 0.4), at('SW4', 'switch', 3.4, 1.8), at('PC2', 'pc', 4.8, 2.4), at('NEW', 'switch', 5, 0.9, 'Unknown-Switch')],
  links: [
    ['SW1', 'g0/1', 'SW2', 'g0/1', 'copper-cross'],
    ['SW1', 'fa0/1', 'SW3', 'fa0/1', 'copper-cross'],
    ['SW2', 'fa0/2', 'SW3', 'fa0/2', 'copper-cross'],
    ['SW1', 'fa0/2', 'SW4', 'fa0/2', 'copper-cross'],
    ['SW2', 'fa0/1', 'SW4', 'fa0/1', 'copper-cross'],
    ['PC1', 'fa0', 'SW3', 'fa0/10'],
    ['PC2', 'fa0', 'SW4', 'fa0/10'],
    ['NEW', 'fa0/24', 'SW4', 'fa0/24', 'copper-cross'],
  ],
  config: {
    SW1: 'hostname SW1\nspanning-tree vlan 1 root primary',
    SW2: 'hostname SW2\nspanning-tree vlan 1 root secondary',
    SW3: 'hostname SW3',
    SW4: 'hostname SW4',
    NEW: 'spanning-tree vlan 1 priority 0',
  },
  hosts: { PC1: { ip: '192.168.1.10' }, PC2: { ip: '192.168.1.11' } },
});

const publishNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 0.4), at('WEB', 'server', 0, 1.6, 'Web-Server'), at('CAM', 'server', 1.4, 2.6, 'Camera-Recorder'), at('SW1', 'switch', 1.4, 1), at('R1', 'router', 2.9, 1), at('ISP', 'router', 4.4, 1), at('HOME', 'pc', 5.8, 1, 'Home-PC')],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['WEB', 'fa0', 'SW1', 'fa0/2'],
    ['CAM', 'fa0', 'SW1', 'fa0/3'],
    ['SW1', 'g0/1', 'R1', 'g0/1'],
    ['R1', 'g0/0', 'ISP', 'g0/0', 'copper-cross'],
    ['HOME', 'fa0', 'ISP', 'g0/1'],
  ],
  config: {
    R1: `hostname R1\n${itf('g0/0', '203.0.113.2', M30)}${itf('g0/1', '192.168.1.1')}ip route 0.0.0.0 0.0.0.0 203.0.113.1`,
    ISP: `hostname ISP\n${itf('g0/0', '203.0.113.1', M30)}${itf('g0/1', '198.51.100.1')}`,
    SW1: 'hostname SW1',
  },
  hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, WEB: { ip: '192.168.1.20', gw: '192.168.1.1' }, CAM: { ip: '192.168.1.30', gw: '192.168.1.1' }, HOME: { ip: '198.51.100.10', gw: '198.51.100.1' } },
  servers: { WEB: { http: { enabled: true, page: '<h1>Our shop</h1>' } }, CAM: { http: { enabled: true, page: '<h1>Camera recorder</h1>' } } },
});

const vtpNet = (): ScenarioSpec => ({
  devices: [at('SW1', 'switch', 0, 0.6), at('SW2', 'switch', 1.8, 0.6), at('SW3', 'switch', 3.6, 0.6), at('SW4', 'switch', 5.4, 0.6), at('PC1', 'pc', 0, 2), at('PC4', 'pc', 5.4, 2)],
  links: [
    ['SW1', 'g0/1', 'SW2', 'g0/1', 'copper-cross'],
    ['SW2', 'g0/2', 'SW3', 'g0/1', 'copper-cross'],
    ['SW3', 'g0/2', 'SW4', 'g0/1', 'copper-cross'],
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC4', 'fa0', 'SW4', 'fa0/1'],
  ],
  config: {
    SW1: 'hostname SW1\ninterface g0/1\n switchport mode trunk',
    SW2: 'hostname SW2\ninterface range g0/1 - 2\n switchport mode trunk',
    SW3: 'hostname SW3\ninterface range g0/1 - 2\n switchport mode trunk',
    SW4: 'hostname SW4\ninterface g0/1\n switchport mode trunk',
  },
  hosts: { PC1: { ip: '192.168.10.1' }, PC4: { ip: '192.168.10.4' } },
});

const vpnCfg = (peer: string, lan: string, far: string) =>
  `crypto isakmp policy 10\n encryption aes 256\n hash sha256\n authentication pre-share\n group 14\n lifetime 86400\nexit\ncrypto isakmp key Vpn#2027 address ${peer}\ncrypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac\n mode tunnel\nexit\nip access-list extended VPN\n permit ip ${lan} 0.0.0.255 ${far} 0.0.0.255\nexit\nno ip access-list extended NAT\nip access-list extended NAT\n deny ip ${lan} 0.0.0.255 ${far} 0.0.0.255\n permit ip ${lan} 0.0.0.255 any\nexit\ncrypto map CMAP 10 ipsec-isakmp\n set peer ${peer}\n set transform-set TS\n match address VPN\nexit\ninterface g0/0\n crypto map CMAP`;
const greCfg = (n: number, peer: string, lan: string) => `interface tunnel0\n ip address 10.0.0.${n} ${M30}\n tunnel source g0/0\n tunnel destination ${peer}\nexit\nrouter ospf 1\n router-id ${n}.${n}.${n}.${n}\n passive-interface g0/1\n network 10.0.0.0 0.0.0.3 area 0\n network ${lan} 0.0.0.255 area 0`;

export const wanLabs: Lab[] = [
  {
    id: 'lab-47',
    num: 47,
    title: 'OSPF with three areas and a summary route',
    level: 'Advanced',
    topic: 'm8-areas',
    objective: 'Four routers, three OSPF areas. R1 is in area 1, R4 in area 2, and R2 and R3 connect them to the backbone (area 0). R1 has four LANs 172.16.0.0 to 172.16.3.0: the other areas must see only one route for them.',
    devices: ['4 x Router', '2 x PC'],
    diagram: `       area 1           area 0           area 2
PC1 -- [R1] --.1  .2-- [R2] --.1  .2-- [R3] --.1  .2-- [R4] -- PC4
172.16.0.0/22  10.1.12.0/30   10.0.23.0/30   10.2.34.0/30   172.20.4.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0, Lo1, Lo2, Lo3', ip: '172.16.0.1 / .1.1 / .2.1 / .3.1', mask: M24, note: 'G0/1 = 10.1.12.1/30' },
      { device: 'R2', iface: 'G0/1 / G0/0', ip: '10.1.12.2 / 10.0.23.1', mask: M30, note: 'area 1 / area 0' },
      { device: 'R3', iface: 'G0/0 / G0/1', ip: '10.0.23.2 / 10.2.34.1', mask: M30, note: 'area 0 / area 2' },
      { device: 'R4', iface: 'G0/1 / G0/0', ip: '10.2.34.2 / 172.20.4.1', mask: '/30 and /24' },
      { device: 'PC1 / PC4', iface: 'Fa0', ip: '172.16.0.10 / 172.20.4.10', mask: M24, gw: '.1' },
    ],
    steps: [
      'R1: `router ospf 1`, `router-id 1.1.1.1`, then both networks in **area 1**: `network 172.16.0.0 0.0.3.255 area 1` and `network 10.1.12.0 0.0.0.3 area 1`.',
      'R2 has one port in each area: `network 10.1.12.0 0.0.0.3 area 1` and `network 10.0.23.0 0.0.0.3 area 0`. It is now an **ABR** (area border router).',
      'R3 in the same way with area 0 and area 2, and R4 with everything in area 2. The area must be the same on both ends of a cable.',
      'R4: `show ip route ospf`. Routes from other areas have the code **O IA**. You see four routes for the LANs of R1 (loopbacks are shown as /32).',
      'Make one route of them. On the ABR of area 1 (R2): `router ospf 1`, `area 1 range 172.16.0.0 255.255.252.0`.',
      'R4 again: only `172.16.0.0/22` is left. R2 has a route to **Null0** for the same network: it throws away packets for parts that do not exist.',
      '`show ip ospf database` on R3: type 1 (router) and type 3 (summary) LSAs, one block for each area.',
    ],
    config: [
      { device: 'R1', commands: 'router ospf 1\n router-id 1.1.1.1\n passive-interface g0/0\n network 172.16.0.0 0.0.3.255 area 1\n network 10.1.12.0 0.0.0.3 area 1' },
      { device: 'R2', commands: 'router ospf 1\n router-id 2.2.2.2\n network 10.1.12.0 0.0.0.3 area 1\n network 10.0.23.0 0.0.0.3 area 0\n area 1 range 172.16.0.0 255.255.252.0' },
      { device: 'R3', commands: 'router ospf 1\n router-id 3.3.3.3\n network 10.0.23.0 0.0.0.3 area 0\n network 10.2.34.0 0.0.0.3 area 2' },
      { device: 'R4', commands: 'router ospf 1\n router-id 4.4.4.4\n passive-interface g0/0\n network 10.2.34.0 0.0.0.3 area 2\n network 172.20.4.0 0.0.0.255 area 2' },
    ],
    verify: ['show ip route ospf (R4)', 'show ip ospf (R2)', 'show ip ospf border-routers', 'show ip ospf database', 'ping 172.20.4.10 (PC1)'],
    expected: `R4#show ip route ospf
Gateway of last resort is not set

     10.0.0.0/30 is subnetted, 2 subnets
O IA    10.0.23.0/30 [110/2] via 10.2.34.1, 00:00:12, GigabitEthernet0/1
O IA    10.1.12.0/30 [110/3] via 10.2.34.1, 00:00:12, GigabitEthernet0/1
     172.16.0.0/22 is subnetted, 1 subnets
O IA    172.16.0.0/22 [110/4] via 10.2.34.1, 00:00:12, GigabitEthernet0/1`,
    errors: ['Different areas on the two ends of a cable: no neighbour. The log says "mismatched area ID".', 'The range command on R1. Only the ABR of that area can make the summary.', 'A range with the wrong mask: 172.16.0.0 to 172.16.3.0 is /22, that is 255.255.252.0.', 'An area without a port in area 0: its networks do not reach the other areas (see Lab 48).'],
    start: areasNet(),
    checks: [
      { kind: 'ospfNbr', device: 'R2', count: 2, label: 'R2 has 2 OSPF neighbours' },
      { kind: 'ospfNbr', device: 'R3', count: 2, label: 'R3 has 2 OSPF neighbours' },
      { kind: 'route', device: 'R4', prefix: '172.16.0.0/22', code: 'O IA', label: 'R4 has the summary 172.16.0.0/22 (O IA)' },
      { kind: 'route', device: 'R4', prefix: '172.16.2.1/32', expect: false, label: 'R4 does not see the single networks of area 1' },
      { kind: 'route', device: 'R1', prefix: '172.20.4.0/24', code: 'O IA', label: 'R1 has 172.20.4.0/24 (O IA)' },
      { kind: 'ping', from: 'PC1', to: '172.20.4.10', label: 'PC1 reaches PC4' },
      { kind: 'ping', from: 'PC4', to: '172.16.3.1', label: 'PC4 reaches 172.16.3.1' },
    ],
  },
  {
    id: 'lab-48',
    num: 48,
    title: 'OSPF virtual link and totally stubby area',
    level: 'Advanced',
    topic: 'm8-stub',
    objective: 'A new building got area 3 behind R3, but R3 has no cable to area 0, so nobody can reach it. Repair this with a virtual link. Then make the routing table of the small router R5 short: area 2 becomes a totally stubby area.',
    devices: ['4 x Router', '2 x PC'],
    diagram: `PC5 -- [R5] ---- area 2 ---- [R2] ---- area 1 ---- [R3] -- area 3 -- PC3
      10.2.5.0/24             |                          10.3.0.0/24
                            area 0
                              |
                            [R1] 1.1.1.1, 10.10.1.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '10.0.12.1', mask: M30, note: 'router ID 1.1.1.1' },
      { device: 'R2', iface: 'G0/0 / G0/1 / G0/2', ip: '10.0.12.2 / 10.1.23.1 / 10.2.25.1', mask: M30, note: 'router ID 2.2.2.2, areas 0 / 1 / 2' },
      { device: 'R3', iface: 'G0/1 / G0/0', ip: '10.1.23.2 / 10.3.0.1', mask: '/30 and /24', note: 'router ID 3.3.3.3, areas 1 / 3' },
      { device: 'R5', iface: 'G0/1 / G0/0', ip: '10.2.25.2 / 10.2.5.1', mask: '/30 and /24', note: 'area 2' },
      { device: 'PC3 / PC5', iface: 'Fa0', ip: '10.3.0.10 / 10.2.5.10', mask: M24, gw: '.1' },
    ],
    steps: [
      'OSPF already runs on all routers. R1: `show ip route ospf`. There is no route to 10.3.0.0/24. Why? Area 3 does not touch area 0.',
      'The **virtual link** is a logical cable of area 0 through area 1. It is configured on both ABRs of area 1, with the **router ID** of the other one. R2: `router ospf 1`, `area 1 virtual-link 3.3.3.3`.',
      'R3: `router ospf 1`, `area 1 virtual-link 2.2.2.2`. Then `show ip ospf virtual-links` must say *is up*, and R1 knows 10.3.0.0/24.',
      'R5: `show ip route ospf`. Every network of the company is there, but R5 has only one way out. A default route would be enough.',
      'Area 2 becomes a stub area. R5: `area 2 stub`. R2 (the ABR): `area 2 stub no-summary`. For a moment the neighbour is down, because the stub setting must be the same on both sides.',
      'R5 again: only `O*IA 0.0.0.0/0` is left. This is a **totally stubby** area.',
      'Ping PC3 from PC5: everything still works.',
    ],
    config: [
      { device: 'R2', commands: 'router ospf 1\n area 1 virtual-link 3.3.3.3\n area 2 stub no-summary' },
      { device: 'R3', commands: 'router ospf 1\n area 1 virtual-link 2.2.2.2' },
      { device: 'R5', commands: 'router ospf 1\n area 2 stub' },
    ],
    verify: ['show ip ospf virtual-links (R2)', 'show ip route ospf (R1 and R5)', 'show ip ospf (R2)', 'ping 10.3.0.10 (PC5)'],
    expected: `R5#show ip route ospf
Gateway of last resort is 10.2.25.1 to network 0.0.0.0

O*IA    0.0.0.0/0 [110/2] via 10.2.25.1, 00:00:12, GigabitEthernet0/1`,
    errors: ['The virtual link needs the router ID of the other ABR, not its IP address.', 'Area 1 as a stub area: a virtual link cannot go through a stub area.', '"stub" on only one side: the neighbour does not come up.', '"no-summary" belongs on the ABR. On R5 it has no effect.'],
    start: stubNet(),
    checks: [
      { kind: 'route', device: 'R1', prefix: '10.3.0.0/24', code: 'O IA', label: 'R1 knows area 3 (10.3.0.0/24)' },
      { kind: 'config', device: 'R3', regex: 'area 1 virtual-link 2\\.2\\.2\\.2', label: 'R3 has the virtual link to 2.2.2.2' },
      { kind: 'route', device: 'R5', prefix: '0.0.0.0/0', code: 'O*IA', label: 'R5 gets a default route from the ABR' },
      { kind: 'route', device: 'R5', prefix: '10.3.0.0/24', expect: false, label: 'R5 has no single routes of other areas' },
      { kind: 'ping', from: 'PC5', to: '10.3.0.10', label: 'PC5 reaches PC3' },
      { kind: 'ping', from: 'PC3', to: '1.1.1.1', label: 'PC3 reaches R1' },
    ],
  },
  {
    id: 'lab-49',
    num: 49,
    title: 'OSPF authentication against an unknown router',
    level: 'Intermediate',
    topic: 'm8-ospfauth',
    objective: 'PC1 cannot open the company web site. Somebody connected a router to SW1. It speaks OSPF and says that it has the address of the web server. Protect OSPF with an MD5 key, so only routers that know the key can become neighbours.',
    devices: ['3 x Router', '1 x Switch', '1 x PC', '1 x Server'],
    diagram: `PC1 -- [R1] .1 --- [SW1] --- .2 [R2] -- Web-Server 192.168.9.10
192.168.1.0/24      |  10.0.0.0/24
               .66  |
            [Unknown-Router]  announces 192.168.9.10/32`,
    ipTable: [
      { device: 'R1', iface: 'G0/0 / G0/1', ip: '192.168.1.1 / 10.0.0.1', mask: M24 },
      { device: 'R2', iface: 'G0/0 / G0/1', ip: '192.168.9.1 / 10.0.0.2', mask: M24 },
      { device: 'Unknown-Router', iface: 'G0/0', ip: '10.0.0.66', mask: M24, note: 'not yours: do not configure it' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' },
      { device: 'Web-Server', iface: 'Fa0', ip: '192.168.9.10', mask: M24, gw: '192.168.9.1' },
    ],
    steps: [
      'PC1: open http://192.168.9.10 in the browser. It fails, but a ping to the same address works! Look where it goes: `tracert 192.168.9.10`.',
      'R1: `show ip route 192.168.9.10`. A **/32** route to 10.0.0.66 is more specific than the /24 of R2, so it wins. `show ip ospf neighbor` lists a neighbour 66.66.66.66.',
      'R1 and R2, port G0/1: `ip ospf message-digest-key 1 md5 OspfKey9`. Key number and text must be the same on both routers.',
      'Switch the authentication on for the whole area: `router ospf 1`, `area 0 authentication message-digest` on R1 and R2.',
      '`show ip ospf neighbor` on R1: only 2.2.2.2 is left. The unknown router has no key, so its packets are ignored.',
      'PC1 opens the web site again. Then find the port with `show mac address-table` on SW1 and shut it down in real life.',
    ],
    config: ['R1', 'R2'].map((device) => ({ device, commands: 'interface g0/1\n ip ospf message-digest-key 1 md5 OspfKey9\nrouter ospf 1\n area 0 authentication message-digest' })),
    verify: ['show ip ospf neighbor', 'show ip ospf interface g0/1', 'show ip route 192.168.9.10', 'http://192.168.9.10 (PC1)'],
    expected: `R1#show ip ospf interface g0/1
GigabitEthernet0/1 is up, line protocol is up
  Internet Address 10.0.0.1/24, Area 0
  Process ID 1, Router ID 1.1.1.1, Network Type BROADCAST, Cost: 1
  Transmit Delay is 1 sec, State BDR, Priority 1
  Designated Router (ID) 2.2.2.2, Interface address 10.0.0.2
  Backup Designated router (ID) 1.1.1.1, Interface address 10.0.0.1
  Timer intervals configured, Hello 10, Dead 40, Wait 40, Retransmit 5
  Neighbor Count is 1, Adjacent neighbor count is 1
  Cryptographic authentication enabled
    Youngest key id is 1
    Adjacent with neighbor 2.2.2.2  (Designated Router)`,
    errors: ['The key only on one router: R1 and R2 lose each other too.', 'Different key numbers. "key 1" and "key 2" with the same text do not match.', 'Only the key and no "authentication message-digest": the key is stored but not used.', '`ip ospf authentication-key` is the old clear text password. Everybody on the cable can read it.'],
    start: ospfAuthNet(),
    checks: [
      { kind: 'ospfNbr', device: 'R1', count: 1, label: 'R1 still has R2 as a neighbour' },
      { kind: 'route', device: 'R1', prefix: '192.168.9.0/24', code: 'O', label: 'R1 has 192.168.9.0/24 from R2' },
      { kind: 'route', device: 'R1', prefix: '192.168.9.10/32', expect: false, label: 'The wrong /32 route is gone' },
      { kind: 'config', device: 'R1', regex: 'message-digest-key \\d+ md5', label: 'R1 uses an MD5 key' },
      { kind: 'config', device: 'R2', regex: 'message-digest-key \\d+ md5', label: 'R2 uses an MD5 key' },
      { kind: 'http', from: 'PC1', url: 'http://192.168.9.10', label: 'PC1 opens the real web site' },
    ],
  },
  {
    id: 'lab-50',
    num: 50,
    title: 'Redistribution: join an OSPF and an EIGRP network',
    level: 'Advanced',
    topic: 'm8-redist',
    objective: 'Two companies become one. Company A uses OSPF, company B uses EIGRP. R2 runs both protocols. Let each side learn the networks of the other side, but keep the test network 192.168.99.0/24 of company B out of OSPF.',
    devices: ['3 x Router', '2 x PC'],
    diagram: `     OSPF area 0                EIGRP 100
PC1 -- [R1] --.1  .2-- [R2] --.1  .2-- [R3] -- PC3
172.16.1.0/24  10.0.12.0/30  10.0.23.0/30   192.168.3.0/24
                                            192.168.99.0/24 (test)`,
    ipTable: [
      { device: 'R1', iface: 'G0/0 / G0/1', ip: '172.16.1.1 / 10.0.12.1', mask: '/24 and /30', note: 'OSPF 1' },
      { device: 'R2', iface: 'G0/1 / G0/0', ip: '10.0.12.2 / 10.0.23.1', mask: M30, note: 'OSPF 1 and EIGRP 100' },
      { device: 'R3', iface: 'G0/1 / G0/0', ip: '10.0.23.2 / 192.168.3.1', mask: '/30 and /24', note: 'EIGRP 100, Lo99 = 192.168.99.1' },
      { device: 'PC1 / PC3', iface: 'Fa0', ip: '172.16.1.10 / 192.168.3.10', mask: M24, gw: '.1' },
    ],
    steps: [
      'R2: `show ip route`. It knows both sides. R1 and R3 know only their own side.',
      'EIGRP into OSPF, R2: `router ospf 1`, `redistribute eigrp 100 subnets`. Without the word **subnets** OSPF takes only classful networks.',
      'OSPF into EIGRP, R2: `router eigrp 100`, `redistribute ospf 1 metric 10000 100 255 1 1500` (bandwidth, delay, reliability, load, MTU). Without a metric EIGRP advertises nothing.',
      'R1: `show ip route`: the routes of the other side are **O E2** with metric 20. R3: they are **D EX** with distance 170.',
      'PC1 pings PC3.',
      'Now the filter. R2: `ip prefix-list NOTEST seq 5 deny 192.168.99.0/24`, `ip prefix-list NOTEST seq 10 permit 0.0.0.0/0 le 32`.',
      'R2: `route-map EIGRP-OSPF permit 10`, `match ip address prefix-list NOTEST`. Then `router ospf 1`, `redistribute eigrp 100 subnets route-map EIGRP-OSPF`.',
      'R1 no longer has 192.168.99.0/24, everything else is still there.',
    ],
    config: [
      {
        device: 'R2',
        commands:
          'ip prefix-list NOTEST seq 5 deny 192.168.99.0/24\nip prefix-list NOTEST seq 10 permit 0.0.0.0/0 le 32\nroute-map EIGRP-OSPF permit 10\n match ip address prefix-list NOTEST\nexit\nrouter ospf 1\n redistribute eigrp 100 subnets route-map EIGRP-OSPF\nexit\nrouter eigrp 100\n redistribute ospf 1 metric 10000 100 255 1 1500',
      },
    ],
    verify: ['show ip route (R1 and R3)', 'show ip protocols (R2)', 'show route-map (R2)', 'show ip prefix-list (R2)', 'ping 192.168.3.10 (PC1)'],
    expected: `R1#show ip route ospf
Gateway of last resort is not set

     10.0.0.0/30 is subnetted, 1 subnets
O E2    10.0.23.0/30 [110/20] via 10.0.12.2, 00:00:12, GigabitEthernet0/1
O E2    192.168.3.0/24 [110/20] via 10.0.12.2, 00:00:12, GigabitEthernet0/1`,
    errors: ['No "subnets": the 10.0.23.0/30 link is missing in OSPF.', 'No metric in EIGRP (or RIP): nothing is advertised.', 'Only one direction: PC3 gets the ping but has no way back.', 'A route-map without a permit for the rest: everything is blocked, because the end is an implicit deny.'],
    start: mergeNet(),
    checks: [
      { kind: 'route', device: 'R1', prefix: '192.168.3.0/24', code: 'O E2', label: 'R1 has 192.168.3.0/24 (O E2)' },
      { kind: 'route', device: 'R1', prefix: '10.0.23.0/30', code: 'O E2', label: 'R1 has the subnet 10.0.23.0/30' },
      { kind: 'route', device: 'R3', prefix: '172.16.1.0/24', code: 'D EX', label: 'R3 has 172.16.1.0/24 (D EX)' },
      { kind: 'route', device: 'R1', prefix: '192.168.99.0/24', expect: false, label: 'The test network does not reach OSPF' },
      { kind: 'config', device: 'R2', regex: 'redistribute eigrp 100.*route-map', label: 'The filter is a route-map on R2' },
      { kind: 'ping', from: 'PC1', to: '192.168.3.10', label: 'PC1 reaches PC3' },
    ],
  },
  {
    id: 'lab-51',
    num: 51,
    title: 'BGP: connect two companies through two providers',
    level: 'Advanced',
    topic: 'm8-bgp',
    objective: 'R1 (AS 65001) and R2 (AS 65002) are connected to different Internet providers. The providers are ready. Configure eBGP on R1 and R2, so both companies advertise their own network and reach each other.',
    devices: ['4 x Router', '2 x PC'],
    diagram: `  AS 65001            AS 100         AS 200            AS 65002
PC1 -- [R1] .2 --- .1 [ISP-A] .5 --- .6 [ISP-B] .9 --- .10 [R2] -- PC2
198.51.100.0/24        links: 203.0.113.x/30              192.0.2.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0 / G0/1', ip: '198.51.100.1 / 203.0.113.2', mask: '/24 and /30', note: 'AS 65001, provider 203.0.113.1' },
      { device: 'R2', iface: 'G0/0 / G0/1', ip: '192.0.2.1 / 203.0.113.10', mask: '/24 and /30', note: 'AS 65002, provider 203.0.113.9' },
      { device: 'ISP-A', iface: '-', ip: '203.0.113.1', mask: M30, note: 'AS 100, already configured' },
      { device: 'ISP-B', iface: '-', ip: '203.0.113.9', mask: M30, note: 'AS 200, already configured' },
    ],
    steps: [
      'ISP-A: `show ip bgp summary`. The neighbour 203.0.113.2 is **Idle** or **Active**: it waits for you. A number in the last column would mean: connection up, so many networks received.',
      'R1: `router bgp 65001`, `neighbor 203.0.113.1 remote-as 100`. In BGP you type every neighbour by hand, with its AS number.',
      '`show ip bgp summary` on R1: the neighbour is up, but the prefix count shows only what others send.',
      'Advertise your own network, R1: `network 198.51.100.0 mask 255.255.255.0`. BGP advertises it only when **exactly** this network is in the routing table.',
      'R2 in the same way: `router bgp 65002`, neighbour 203.0.113.9 in AS 200, network 192.0.2.0.',
      'R1: `show ip bgp`. The path to 192.0.2.0 is `100 200 65002`: the AS numbers on the way. `show ip route` shows it with the code **B** and distance 20.',
      'PC1 pings PC2. Then `tracert 192.0.2.10`.',
    ],
    config: [
      { device: 'R1', commands: 'router bgp 65001\n bgp router-id 1.1.1.1\n neighbor 203.0.113.1 remote-as 100\n neighbor 203.0.113.1 description ISP-A\n network 198.51.100.0 mask 255.255.255.0' },
      { device: 'R2', commands: 'router bgp 65002\n bgp router-id 2.2.2.2\n neighbor 203.0.113.9 remote-as 200\n neighbor 203.0.113.9 description ISP-B\n network 192.0.2.0 mask 255.255.255.0' },
    ],
    verify: ['show ip bgp summary', 'show ip bgp', 'show ip route bgp', 'ping 192.0.2.10 (PC1)'],
    expected: `R1#show ip bgp
BGP table version is 3, local router ID is 1.1.1.1
Status codes: s suppressed, d damped, h history, * valid, > best, i - internal,
              r RIB-failure, S Stale, m multipath, b backup-path, x best-external
Origin codes: i - IGP, e - EGP, ? - incomplete

     Network          Next Hop            Metric LocPrf Weight Path
 *>  192.0.2.0        203.0.113.1                            0 100 200 65002 i
 *>  198.51.100.0     0.0.0.0                  0         32768 i`,
    errors: ['A wrong AS number in remote-as: the neighbour stays in Active.', 'A network command with the wrong mask: the network is not in the BGP table of the others.', 'Neighbour address 203.0.113.9 on R1. eBGP neighbours are normally on the same cable.', 'The other company is reachable, but the ping fails: the way back is missing. Both sides must advertise.'],
    start: bgpNet(),
    checks: [
      { kind: 'bgpNbr', device: 'R1', count: 1, label: 'R1: BGP neighbour is Established' },
      { kind: 'bgpNbr', device: 'R2', count: 1, label: 'R2: BGP neighbour is Established' },
      { kind: 'route', device: 'R1', prefix: '192.0.2.0/24', code: 'B', label: 'R1 has 192.0.2.0/24 via BGP (B)' },
      { kind: 'route', device: 'ISP2', prefix: '198.51.100.0/24', code: 'B', label: 'ISP-B knows 198.51.100.0/24' },
      { kind: 'ping', from: 'PC1', to: '192.0.2.10', label: 'PC1 reaches PC2' },
    ],
  },
  {
    id: 'lab-52',
    num: 52,
    title: 'GRE tunnel between two offices, with OSPF inside',
    level: 'Advanced',
    topic: 'm8-gre',
    objective: 'HQ and Branch are connected to the Internet. The provider does not know the private networks 192.168.1.0/24 and 192.168.2.0/24. Build a GRE tunnel between the offices and run OSPF through it.',
    devices: ['3 x Router', '2 x PC', '1 x Server'],
    diagram: `PC1 -- [HQ] .2 ------ .1 [ISP] .5 ------ .6 [Branch] -- PC2
192.168.1.0/24   203.0.113.0/30   203.0.113.4/30   192.168.2.0/24
         Tunnel0 10.0.0.1 ======================= 10.0.0.2 Tunnel0`,
    ipTable: [
      { device: 'HQ', iface: 'G0/0 / G0/1', ip: '203.0.113.2 / 192.168.1.1', mask: '/30 and /24' },
      { device: 'HQ', iface: 'Tunnel0', ip: '10.0.0.1', mask: M30, note: 'you create it' },
      { device: 'Branch', iface: 'G0/0 / G0/1', ip: '203.0.113.6 / 192.168.2.1', mask: '/30 and /24' },
      { device: 'Branch', iface: 'Tunnel0', ip: '10.0.0.2', mask: M30, note: 'you create it' },
      { device: 'PC1 / PC2', iface: 'Fa0', ip: '192.168.1.10 / 192.168.2.10', mask: M24, gw: '.1' },
    ],
    steps: [
      'HQ: `ping 203.0.113.6` works, so the two public addresses reach each other. PC1 cannot reach PC2: the ISP has no route to 192.168.2.0.',
      'HQ: `interface tunnel0`, `ip address 10.0.0.1 255.255.255.252`, `tunnel source g0/0`, `tunnel destination 203.0.113.6`.',
      'Branch: the same with 10.0.0.2 and destination 203.0.113.2. Then HQ: `ping 10.0.0.2`.',
      '`show interfaces tunnel0`: tunnel protocol GRE/IP, MTU 1476. The new outer header takes 24 bytes.',
      'OSPF on both: `router ospf 1`, `network 10.0.0.0 0.0.0.3 area 0` and the LAN, `passive-interface g0/1`. Do **not** put the public port into OSPF.',
      '`show ip route ospf` on HQ: 192.168.2.0/24 via 10.0.0.2, Tunnel0, cost 1001 (a tunnel is slow by default).',
      'PC1: `ping 192.168.2.10` and `tracert 192.168.2.10`. The ISP is not in the list: it sees only the outer packet. Open the packet in the packet flow and compare inside and outside.',
    ],
    config: [
      { device: 'HQ', commands: greCfg(1, '203.0.113.6', '192.168.1.0') },
      { device: 'BR', commands: greCfg(2, '203.0.113.2', '192.168.2.0') },
    ],
    verify: ['show interfaces tunnel0', 'show ip interface brief', 'show ip ospf neighbor', 'show ip route ospf', 'tracert 192.168.2.10 (PC1)'],
    expected: `HQ#show interfaces tunnel0
Tunnel0 is up, line protocol is up
  Hardware is Tunnel
  Internet address is 10.0.0.1/30
  MTU 17916 bytes, BW 100 Kbit/sec, DLY 50000 usec,
     reliability 255/255, txload 1/255, rxload 1/255
  Encapsulation TUNNEL, loopback not set
  Keepalive not set
  Tunnel source 203.0.113.2 (GigabitEthernet0/0), destination 203.0.113.6
  Tunnel protocol/transport GRE/IP
    Key disabled, sequencing disabled
    Checksumming of packets disabled
  Tunnel TTL 255
  Tunnel transport MTU 1476 bytes
  Last input 00:00:01, output 00:00:01, output hang never
  5 minute input rate 0 bits/sec, 0 packets/sec
     0 packets input
     0 packets output`,
    errors: ['Source and destination swapped, or a private address as the destination.', 'The public network in OSPF: the way to the tunnel destination then goes through the tunnel itself. IOS prints "%TUN-5-RECURDOWN" and the tunnel goes down.', 'The two tunnel addresses are in different networks.', 'GRE hides nothing: the packet is not encrypted. For that you need IPsec (Lab 53).'],
    start: siteNet(false),
    checks: [
      { kind: 'iface', device: 'HQ', iface: 'Tunnel0', up: true, label: 'HQ: Tunnel0 is up/up' },
      { kind: 'iface', device: 'BR', iface: 'Tunnel0', up: true, label: 'Branch: Tunnel0 is up/up' },
      { kind: 'ospfNbr', device: 'HQ', count: 1, label: 'OSPF neighbour through the tunnel' },
      { kind: 'route', device: 'HQ', prefix: '192.168.2.0/24', code: 'O', label: 'HQ learned 192.168.2.0/24 with OSPF' },
      { kind: 'vpn', from: 'PC1', to: '192.168.2.10', proto: 'GRE', label: 'PC1 reaches PC2 through the GRE tunnel' },
    ],
  },
  {
    id: 'lab-53',
    num: 53,
    title: 'IPsec site-to-site VPN (with NAT)',
    level: 'Advanced',
    topic: 'm8-ipsec',
    objective: 'Both offices already use the Internet with PAT. Connect the two LANs with an encrypted IPsec VPN. The Internet access must go on working.',
    devices: ['3 x Router', '2 x PC', '1 x Server'],
    diagram: `PC1 -- [HQ] .2 ------ .1 [ISP] .5 ------ .6 [Branch] -- PC2
192.168.1.0/24            |                192.168.2.0/24
        ============= encrypted (ESP) =============
                   Internet-Server 198.51.100.10`,
    ipTable: [
      { device: 'HQ', iface: 'G0/0 / G0/1', ip: '203.0.113.2 / 192.168.1.1', mask: '/30 and /24', note: 'PAT with the access list NAT' },
      { device: 'Branch', iface: 'G0/0 / G0/1', ip: '203.0.113.6 / 192.168.2.1', mask: '/30 and /24', note: 'PAT with the access list NAT' },
      { device: 'PC1 / PC2', iface: 'Fa0', ip: '192.168.1.10 / 192.168.2.10', mask: M24, gw: '.1' },
      { device: 'Internet-Server', iface: 'Fa0', ip: '198.51.100.10', mask: M24 },
    ],
    steps: [
      '**Phase 1** (how the routers trust each other), both routers: `crypto isakmp policy 10`, `encryption aes 256`, `hash sha256`, `authentication pre-share`, `group 14`.',
      'The shared key, HQ: `crypto isakmp key Vpn#2027 address 203.0.113.6`. Branch: the same key with address 203.0.113.2.',
      '**Phase 2** (how the data is protected), both: `crypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac`.',
      'Which traffic goes into the VPN? HQ: `ip access-list extended VPN`, `permit ip 192.168.1.0 0.0.0.255 192.168.2.0 0.0.0.255`. On Branch exactly the other way round (a **mirror**).',
      'Put it together, HQ: `crypto map CMAP 10 ipsec-isakmp`, `set peer 203.0.113.6`, `set transform-set TS`, `match address VPN`. Then `interface g0/0`, `crypto map CMAP`. Branch with peer 203.0.113.2.',
      'Ping PC2 from PC1. It still fails! NAT comes first and changes the source to 203.0.113.2, so the packet no longer matches the VPN list. `show crypto isakmp sa` tells you.',
      '**NAT exemption**, HQ: `no ip access-list extended NAT`, `ip access-list extended NAT`, `deny ip 192.168.1.0 0.0.0.255 192.168.2.0 0.0.0.255`, `permit ip 192.168.1.0 0.0.0.255 any`. Branch in the same way.',
      'Ping again. The first packet is lost while the VPN is built, the others arrive. `show crypto isakmp sa` says QM_IDLE, `show crypto ipsec sa` counts the encrypted packets.',
      'PC1 still opens http://198.51.100.10: that traffic is not in the VPN list, it goes out with PAT.',
    ],
    config: [
      { device: 'HQ', commands: vpnCfg('203.0.113.6', '192.168.1.0', '192.168.2.0') },
      { device: 'BR', commands: vpnCfg('203.0.113.2', '192.168.2.0', '192.168.1.0') },
    ],
    verify: ['show crypto isakmp sa', 'show crypto ipsec sa', 'show crypto map', 'ping 192.168.2.10 (PC1)', 'http://198.51.100.10 (PC1)'],
    expected: `HQ#show crypto isakmp sa
IPv4 Crypto ISAKMP SA
dst             src             state          conn-id status
203.0.113.6     203.0.113.2     QM_IDLE           1001 ACTIVE

IPv6 Crypto ISAKMP SA`,
    errors: ['Different key, encryption, hash or group on the two sides: phase 1 does not come up.', 'The VPN lists are not mirrors of each other.', 'NAT without the exemption: the most common mistake.', 'The crypto map is made but not placed on the outside port.', 'Some real routers need a security licence for the crypto commands (`license boot module c2900 technology-package securityk9`). PacketShala accepts them without it.'],
    start: siteNet(true),
    checks: [
      { kind: 'vpn', from: 'PC1', to: '192.168.2.10', proto: 'ESP', label: 'PC1 reaches PC2, encrypted with IPsec' },
      { kind: 'vpn', from: 'PC2', to: '192.168.1.10', proto: 'ESP', label: 'PC2 reaches PC1, encrypted with IPsec' },
      { kind: 'http', from: 'PC1', url: 'http://198.51.100.10', label: 'PC1 still opens the public web site' },
      { kind: 'config', device: 'HQ', regex: '^ip nat inside source list', label: 'HQ still uses PAT for the Internet' },
      { kind: 'config', device: 'BR', regex: 'crypto map \\S+$', label: 'Branch: the crypto map is on the outside port' },
    ],
  },
  {
    id: 'lab-54',
    num: 54,
    title: 'IPv6 access list: guests see only the web site',
    level: 'Intermediate',
    topic: 'm8-acl6',
    objective: 'Guests may open the company web site and ping it, but nothing else in the server network. The staff may reach everything.',
    devices: ['1 x Router', '1 x Switch', '1 x PC', '1 x Laptop', '2 x Server'],
    diagram: `Staff-PC    2001:DB8:10::10 --- G0/0 [R1] G0/2 --[SW3]-- Web-Server 2001:DB8:30::80
Guest       2001:DB8:20::20 --- G0/1              +----- DB-Server  2001:DB8:30::33`,
    ipTable: [
      { device: 'R1', iface: 'G0/0 / G0/1 / G0/2', ip: '2001:DB8:10::1 / 20::1 / 30::1', mask: '/64', note: 'staff / guests / servers' },
      { device: 'Staff-PC', iface: 'Fa0', ip: '2001:DB8:10::10', mask: '/64', gw: '2001:DB8:10::1' },
      { device: 'Guest-Laptop', iface: 'Fa0', ip: '2001:DB8:20::20', mask: '/64', gw: '2001:DB8:20::1' },
      { device: 'Web-Server / DB-Server', iface: 'Fa0', ip: '2001:DB8:30::80 / ::33', mask: '/64', gw: '2001:DB8:30::1' },
    ],
    steps: [
      'Guest-Laptop: open http://[2001:db8:30::80]/ and http://[2001:db8:30::33]/. An IPv6 address in a link needs the brackets. Both pages open: the second one must not.',
      'R1: `ipv6 access-list GUESTS`. IPv6 lists always have a name, and there are no wildcard masks: you write the prefix length or `host`.',
      '`permit tcp any host 2001:db8:30::80 eq 80`, then `permit icmp any host 2001:db8:30::80 echo-request`.',
      '`deny ipv6 any 2001:db8:30::/64`, then `permit ipv6 any any` for the rest (the Internet).',
      'Put it on the port of the guests: `interface g0/1`, `ipv6 traffic-filter GUESTS in`. (IPv4 uses `ip access-group`, IPv6 uses `ipv6 traffic-filter`.)',
      'Test again from the laptop and from the staff PC. `show ipv6 access-list` shows the hits.',
      'Think: what happens with `deny ipv6 any any` at the end instead of the invisible one? Neighbour Discovery is blocked too, and the laptop loses its gateway. Try it.',
    ],
    config: [
      {
        device: 'R1',
        commands: 'ipv6 access-list GUESTS\n remark guests: only the web site\n permit tcp any host 2001:db8:30::80 eq 80\n permit icmp any host 2001:db8:30::80 echo-request\n deny ipv6 any 2001:db8:30::/64\n permit ipv6 any any\nexit\ninterface g0/1\n ipv6 traffic-filter GUESTS in',
      },
    ],
    verify: ['show ipv6 access-list', 'show ipv6 interface g0/1', 'ping 2001:db8:30::33 (Guest-Laptop)', 'http://[2001:db8:30::80]/ (Guest-Laptop)'],
    expected: `R1#show ipv6 access-list
IPv6 access list GUESTS
    remark guests: only the web site sequence 10
    permit tcp any host 2001:DB8:30::80 eq www sequence 20
    permit icmp any host 2001:DB8:30::80 echo-request sequence 30
    deny ipv6 any 2001:DB8:30::/64 sequence 40
    permit ipv6 any any sequence 50`,
    errors: ['`ip access-group` on the port: that is for IPv4 lists.', 'A wildcard mask in the list. IPv6 uses prefixes: 2001:db8:30::/64.', 'An own `deny ipv6 any any` without permitting nd-na and nd-ns first: Neighbour Discovery stops.', 'The list on the server port outbound without a permit for the staff.'],
    start: acl6Net(),
    checks: [
      { kind: 'http', from: 'GUEST', url: 'http://[2001:db8:30::80]/', label: 'The guest opens the web site' },
      { kind: 'ping', from: 'GUEST', to: '2001:db8:30::80', label: 'The guest can ping the web server' },
      { kind: 'http', from: 'GUEST', url: 'http://[2001:db8:30::33]/', expect: false, label: 'The guest cannot open the database page' },
      { kind: 'ping', from: 'GUEST', to: '2001:db8:30::33', expect: false, label: 'The guest cannot ping the database server' },
      { kind: 'http', from: 'STAFF', url: 'http://[2001:db8:30::33]/', label: 'The staff PC opens the database page' },
      { kind: 'config', device: 'R1', regex: '^ipv6 access-list ', label: 'R1 has an IPv6 access list' },
    ],
  },
  {
    id: 'lab-55',
    num: 55,
    title: 'DHCPv6: with addresses, and only for DNS',
    level: 'Intermediate',
    topic: 'm8-dhcp6',
    objective: 'All clients get their address with SLAAC now, but no DNS server. Office LAN: addresses and DNS from a DHCPv6 server on R1 (stateful). Meeting room: keep SLAAC, and give only the DNS server with DHCPv6 (stateless).',
    devices: ['1 x Router', '1 x Switch', '2 x PC', '1 x Laptop', '1 x Server'],
    diagram: `PC1, PC2 --[SW1]-- G0/0 [R1] G0/2 --- DNS-Web 2001:DB8:30::53
 2001:DB8:1::/64          G0/1
                           |
                    Meeting-Laptop  2001:DB8:2::/64`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '2001:DB8:1::1/64', mask: '-', note: 'office: stateful' },
      { device: 'R1', iface: 'G0/1', ip: '2001:DB8:2::1/64', mask: '-', note: 'meeting room: stateless' },
      { device: 'DNS-Web', iface: 'Fa0', ip: '2001:DB8:30::53/64', mask: '-', note: 'intranet.office.local' },
    ],
    steps: [
      'PC1: `ipconfig /all`. The address comes from SLAAC, and there is no DNS server. So http://intranet.office.local does not open.',
      'Pool for the office, R1: `ipv6 dhcp pool OFFICE`, `address prefix 2001:db8:1::/64`, `dns-server 2001:db8:30::53`, `domain-name office.local`.',
      'Port of the office: `interface g0/0`, `ipv6 dhcp server OFFICE`, `ipv6 nd managed-config-flag` (the **M flag**: "get your address from DHCPv6"), `ipv6 nd prefix default no-autoconfig` (no SLAAC address besides it).',
      'Pool for the meeting room without an address prefix: `ipv6 dhcp pool MEETING`, `dns-server 2001:db8:30::53`.',
      '`interface g0/1`, `ipv6 dhcp server MEETING`, `ipv6 nd other-config-flag` (the **O flag**: "address with SLAAC, other settings from DHCPv6").',
      'PC1: `ipconfig /all` shows (DHCPv6), the laptop shows a SLAAC address, and both have the DNS server now.',
      'R1: `show ipv6 dhcp binding` lists only the office PCs. In stateless mode the router remembers nothing: that is where the name comes from.',
    ],
    config: [
      {
        device: 'R1',
        commands:
          'ipv6 dhcp pool OFFICE\n address prefix 2001:db8:1::/64\n dns-server 2001:db8:30::53\n domain-name office.local\nexit\nipv6 dhcp pool MEETING\n dns-server 2001:db8:30::53\n domain-name office.local\nexit\ninterface g0/0\n ipv6 nd managed-config-flag\n ipv6 nd prefix default no-autoconfig\n ipv6 dhcp server OFFICE\ninterface g0/1\n ipv6 nd other-config-flag\n ipv6 dhcp server MEETING',
      },
    ],
    verify: ['show ipv6 dhcp pool', 'show ipv6 dhcp binding', 'show ipv6 dhcp interface', 'show ipv6 interface g0/0', 'ipconfig /all (PC1)'],
    expected: `R1#show ipv6 dhcp pool
DHCPv6 pool: OFFICE
  Address allocation prefix: 2001:DB8:1::/64 valid 172800 preferred 86400 (2 in use, 0 conflicts)
  DNS server: 2001:DB8:30::53
  Domain name: office.local
  Active clients: 2
DHCPv6 pool: MEETING
  DNS server: 2001:DB8:30::53
  Domain name: office.local
  Active clients: 0`,
    errors: ['Pool and flags without `ipv6 dhcp server NAME` on the port: nobody answers.', 'M flag set, but the pool has no `address prefix`.', 'Looking for a default gateway in the pool: DHCPv6 has none. The gateway always comes from the router advertisement.', '`ipv6 unicast-routing` missing: no router advertisements, so the PCs do not even start.'],
    start: dhcp6Net(),
    checks: [
      { kind: 'config', device: 'R1', regex: 'interface GigabitEthernet0/0\\n(?: .*\\n)*? ipv6 nd managed-config-flag', label: 'Office: the M flag is set' },
      { kind: 'config', device: 'R1', regex: 'interface GigabitEthernet0/1\\n(?: .*\\n)*? ipv6 nd other-config-flag', label: 'Meeting room: the O flag is set' },
      { kind: 'ip6', device: 'PC1', prefix: '2001:db8:1::/64', label: 'PC1 has an address of the office' },
      { kind: 'http', from: 'PC1', url: 'http://intranet.office.local', label: 'PC1 opens intranet.office.local' },
      { kind: 'http', from: 'PC2', url: 'http://intranet.office.local', label: 'PC2 opens intranet.office.local' },
      { kind: 'http', from: 'LAP', url: 'http://intranet.office.local', label: 'Meeting-Laptop opens intranet.office.local' },
    ],
  },
  {
    id: 'lab-56',
    num: 56,
    title: 'Root guard: keep the root bridge where it belongs',
    level: 'Intermediate',
    topic: 'm8-guard',
    objective: 'SW1 must be the spanning tree root. Somebody connected an old switch with priority 0 to SW4, and now all traffic goes over that switch. Take the root role back with root guard, without touching the old switch.',
    devices: ['5 x Switch', '2 x PC'],
    diagram: `        [SW1] ========== [SW2]      SW1 = root primary
        /   \\            /   \\     SW2 = root secondary
     Fa0/1   \\__      __/   Fa0/1
      /         \\____/         \\
   [SW3]                      [SW4] Fa0/24 --- [Unknown-Switch] priority 0
     PC1                        PC2`,
    ipTable: [
      { device: 'PC1 / PC2', iface: 'Fa0', ip: '192.168.1.10 / .11', mask: M24, note: 'VLAN 1' },
      { device: 'SW4', iface: 'Fa0/24', ip: '-', mask: '-', note: 'to the unknown switch' },
    ],
    steps: [
      'SW1: `show spanning-tree`. It no longer says "This bridge is the root". Follow the root port from switch to switch: which one is the root?',
      'SW4: `show spanning-tree`: the root port is Fa0/24. A better BPDU comes in there.',
      'SW4: `interface fa0/24`, `spanning-tree guard root`. The port may stay connected, but it must never become the way to the root.',
      '`show spanning-tree inconsistentports` on SW4: Fa0/24 is *Root Inconsistent*, that means blocked while the better BPDUs come in.',
      'SW1: `show spanning-tree`: it is the root again.',
      'Do the same on the ports of SW1 and SW2 that go down to SW3 and SW4: `interface range fa0/1 - 2`, `spanning-tree guard root`. The root can only be SW1 or SW2 then.',
      'When the old switch is removed (or gets a normal priority), the port comes back by itself. Try it: `spanning-tree vlan 1 priority 32768` on Unknown-Switch, then look again, and set it back to 0.',
    ],
    config: [
      { device: 'SW4', commands: 'interface fa0/24\n spanning-tree guard root' },
      { device: 'SW1', commands: 'interface range fa0/1 - 2\n spanning-tree guard root' },
      { device: 'SW2', commands: 'interface range fa0/1 - 2\n spanning-tree guard root' },
    ],
    verify: ['show spanning-tree (SW1 and SW4)', 'show spanning-tree inconsistentports (SW4)', 'ping 192.168.1.11 (PC1)'],
    expected: `SW4#show spanning-tree inconsistentports

Name                 Interface                Inconsistency
-------------------- ------------------------ ------------------
VLAN0001             FastEthernet0/24         Root Inconsistent

Number of inconsistent ports (segments) in the system : 1`,
    errors: ['Root guard on the port that goes to the real root (the uplink). That port is then blocked.', 'Root guard and BPDU guard are different: BPDU guard shuts the port down on every BPDU and is for PC ports. Root guard is for ports to other switches.', 'Loop guard is for root and blocked ports, root guard is for designated ports. Not both on one port.'],
    start: rootNet(),
    checks: [
      { kind: 'stpRoot', device: 'SW1', vlan: 1, label: 'SW1 is the root bridge for VLAN 1' },
      { kind: 'config', device: 'SW4', regex: 'interface FastEthernet0/24\\n(?: .*\\n)*? spanning-tree guard root', label: 'Root guard on SW4 Fa0/24' },
      { kind: 'config', device: 'SW1', regex: 'interface FastEthernet0/2\\n(?: .*\\n)*? spanning-tree guard root', label: 'Root guard on the ports of SW1 to the access switches' },
      { kind: 'config', device: 'NEW', regex: 'spanning-tree vlan 1 priority 0', label: 'The old switch was not changed' },
      { kind: 'ping', from: 'PC1', to: '192.168.1.11', label: 'PC1 still reaches PC2' },
    ],
  },
  {
    id: 'lab-57',
    num: 57,
    title: 'Port forwarding: publish two servers with one public address',
    level: 'Intermediate',
    topic: 'm8-pf',
    objective: 'The office has one public address, 203.0.113.2. The PCs must reach the Internet with PAT. From home you want to open the web server (port 80) and the camera recorder (port 8080).',
    devices: ['2 x Router', '1 x Switch', '2 x PC', '2 x Server'],
    diagram: `PC1 .10 ---------+
Web-Server .20 --[SW1]-- G0/1 .1 [R1] G0/0 .2 --- .1 [ISP] --- Home-PC
Camera-Rec. .30 -+  192.168.1.0/24    203.0.113.0/30      198.51.100.10`,
    ipTable: [
      { device: 'R1', iface: 'G0/1 / G0/0', ip: '192.168.1.1 / 203.0.113.2', mask: '/24 and /30', note: 'inside / outside' },
      { device: 'Web-Server', iface: 'Fa0', ip: '192.168.1.20', mask: M24, note: 'HTTP on port 80' },
      { device: 'Camera-Recorder', iface: 'Fa0', ip: '192.168.1.30', mask: M24, note: 'HTTP on port 80 too' },
      { device: 'Home-PC', iface: 'Fa0', ip: '198.51.100.10', mask: M24 },
    ],
    steps: [
      'R1: `interface g0/1`, `ip nat inside`, and `interface g0/0`, `ip nat outside`.',
      'PAT for the PCs: `access-list 1 permit 192.168.1.0 0.0.0.255`, `ip nat inside source list 1 interface g0/0 overload`. PC1 pings 198.51.100.10.',
      'Home-PC: http://203.0.113.2 does not open. The request reaches R1, and R1 does not know for whom it is.',
      'Web server: `ip nat inside source static tcp 192.168.1.20 80 interface g0/0 80`. Read it as: inside address and port, then outside address and port.',
      'The camera also uses port 80, but the outside port 80 is taken. Use 8080 outside: `ip nat inside source static tcp 192.168.1.30 80 interface g0/0 8080`.',
      'Home-PC: open http://203.0.113.2 and http://203.0.113.2:8080.',
      'R1: `show ip nat translations`. The two static lines are always there, the others come and go.',
    ],
    config: [
      {
        device: 'R1',
        commands: 'interface g0/1\n ip nat inside\ninterface g0/0\n ip nat outside\nexit\naccess-list 1 permit 192.168.1.0 0.0.0.255\nip nat inside source list 1 interface g0/0 overload\nip nat inside source static tcp 192.168.1.20 80 interface g0/0 80\nip nat inside source static tcp 192.168.1.30 80 interface g0/0 8080',
      },
    ],
    verify: ['show ip nat translations', 'show running-config | include nat', 'http://203.0.113.2 (Home-PC)', 'http://203.0.113.2:8080 (Home-PC)'],
    expected: `R1#show ip nat translations
Pro  Inside global         Inside local          Outside local         Outside global
tcp  203.0.113.2:80        192.168.1.20:80       ---                   ---
tcp  203.0.113.2:8080      192.168.1.30:80       ---                   ---`,
    errors: ['Inside and outside swapped on the ports.', 'Inside and outside ports swapped in the command: "80 ... 8080" means inside 80, outside 8080.', 'Testing from inside: PC1 opens 203.0.113.2 and gets nothing. That is normal without NAT hairpinning; test from outside.', 'Everything that you publish can be attacked. A VPN (Lab 53) is the better way to a camera.'],
    start: publishNet(),
    checks: [
      { kind: 'ping', from: 'PC1', to: '198.51.100.10', label: 'PC1 reaches the Internet' },
      { kind: 'http', from: 'HOME', url: 'http://203.0.113.2', label: 'Home-PC opens the web server (port 80)' },
      { kind: 'http', from: 'HOME', url: 'http://203.0.113.2:8080', label: 'Home-PC opens the camera recorder (port 8080)' },
      { kind: 'config', device: 'R1', regex: '^ip nat inside source static tcp 192\\.168\\.1\\.30 80 .* 8080', label: 'Outside port 8080 goes to the recorder, port 80' },
      { kind: 'http', from: 'HOME', url: 'http://203.0.113.2:81', expect: false, label: 'Other ports stay closed' },
    ],
  },
  {
    id: 'lab-58',
    num: 58,
    title: 'VTP: create a VLAN once, get it on every switch',
    level: 'Intermediate',
    topic: 'm8-vtp',
    objective: 'Four switches in a row. VLANs must be created only on SW1 (VTP server). SW2 and SW4 take them over (clients). SW3 belongs to another team: it only passes the messages on (transparent).',
    devices: ['4 x Switch', '2 x PC'],
    diagram: `[SW1] server ==== [SW2] client ==== [SW3] transparent ==== [SW4] client
  Fa0/1 PC1 192.168.10.1                        PC4 192.168.10.4 Fa0/1`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '192.168.10.1', mask: M24, note: 'SW1 Fa0/1, VLAN 10' },
      { device: 'PC4', iface: 'Fa0', ip: '192.168.10.4', mask: M24, note: 'SW4 Fa0/1, VLAN 10' },
    ],
    steps: [
      'The links are trunks already. VTP travels only over trunks.',
      'SW1: `vtp domain SHALA`, `vtp mode server`, `vtp password Vtp123`.',
      'SW2 and SW4: `vtp mode client`, `vtp domain SHALA`, `vtp password Vtp123`. SW3: `vtp mode transparent`, `vtp domain SHALA`.',
      'SW1: `vlan 10`, `name SALES`, `vlan 20`, `name HR`.',
      'SW4: `show vlan brief`. The VLANs are there, and you never typed them. SW3 does not have them.',
      '`show vtp status` on SW1 and SW4: the same **configuration revision**. On SW4 try `vlan 30`: a client refuses it.',
      'PC1 cannot reach PC4 yet: SW3 passes VTP on, but it has no VLAN 10, so it drops the frames of VLAN 10. Create `vlan 10` on SW3 by hand.',
      'Put the PCs into the VLAN: `interface fa0/1`, `switchport mode access`, `switchport access vlan 10` on SW1 and SW4. Then ping.',
      'The danger: a switch from another place with the same domain and password, but a **higher revision number**, overwrites the VLANs of the whole company. Set a new switch to transparent first: its revision goes back to 0.',
    ],
    config: [
      { device: 'SW1', commands: 'vtp mode server\nvtp domain SHALA\nvtp password Vtp123\nvlan 10\n name SALES\nvlan 20\n name HR\nexit\ninterface fa0/1\n switchport mode access\n switchport access vlan 10' },
      { device: 'SW2', commands: 'vtp mode client\nvtp domain SHALA\nvtp password Vtp123' },
      { device: 'SW3', commands: 'vtp mode transparent\nvtp domain SHALA\nvlan 10\n name SALES' },
      { device: 'SW4', commands: 'vtp mode client\nvtp domain SHALA\nvtp password Vtp123\ninterface fa0/1\n switchport mode access\n switchport access vlan 10' },
    ],
    verify: ['show vtp status', 'show vtp password', 'show vlan brief (SW2, SW3, SW4)', 'ping 192.168.10.4 (PC1)'],
    expected: `SW4#show vtp status
VTP Version capable             : 1 to 2
VTP version running             : 1
VTP Domain Name                 : SHALA
VTP Pruning Mode                : Disabled
VTP Traps Generation            : Disabled
Device ID                       : 00a2.bbe6.ebc2

Feature VLAN:
--------------
VTP Operating Mode                : Client
Maximum VLANs supported locally   : 255
Number of existing VLANs          : 7
Configuration Revision            : 4`,
    errors: ['Different domain names (capital letters count) or passwords: nothing is copied.', 'An access port between the switches: VTP needs a trunk.', 'Transparent does not mean "same VLANs": this switch keeps its own list.', 'VLAN 10 missing on SW3: the switches behind it are cut off from VLAN 10.'],
    start: vtpNet(),
    checks: [
      { kind: 'vlan', device: 'SW2', vlan: 10, name: 'SALES', label: 'SW2 got VLAN 10 SALES' },
      { kind: 'vlan', device: 'SW4', vlan: 20, name: 'HR', label: 'SW4 got VLAN 20 HR' },
      { kind: 'config', device: 'SW4', regex: '^vtp mode client', label: 'SW4 is a VTP client' },
      { kind: 'config', device: 'SW3', regex: '^vtp mode transparent', label: 'SW3 is transparent' },
      { kind: 'config', device: 'SW3', regex: 'name HR', not: true, label: 'SW3 does not take VLAN 20 over' },
      { kind: 'ping', from: 'PC1', to: '192.168.10.4', label: 'PC1 reaches PC4 in VLAN 10' },
    ],
  },
];
