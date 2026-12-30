// Office network scenarios: complete, working designs that the student can load,
// study and break/fix through troubleshooting challenges.
import type { OfficeScenario } from './types';
import type { Topology } from '../engine/types';
import { applyConfig } from '../engine/scenario';
import { at, renew } from './labs/helpers';

const cfg = (cmds: Record<string, string>, renewIds: string[] = []) => (t: Topology) => {
  for (const [d, c] of Object.entries(cmds)) applyConfig(t, d, c);
  if (renewIds.length) renew(t, ...renewIds);
};

const pat = (inside: string[], outside: string, acl: string) =>
  `${inside.map((i) => `interface ${i}\n ip nat inside`).join('\n')}
interface ${outside}
 ip nat outside
 exit
access-list 1 permit ${acl}
ip nat inside source list 1 interface ${outside} overload`;

// ---------------------------------------------------------------------------
// 1. Small office
// ---------------------------------------------------------------------------
const small: OfficeScenario = {
  id: 'office-small',
  num: 1,
  title: 'Small Office Network',
  summary: 'A 10-person office: one router (DHCP + PAT), one switch, a printer and a Wi-Fi access point.',
  requirements: ['All PCs and laptops get addresses automatically (DHCP).', 'The printer has a fixed IP (192.168.1.10) so everyone can find it.', 'Wi-Fi with WPA2 for laptops, same network as the wired PCs.', 'Internet access for everybody through one public IP (PAT).'],
  diagram: `Internet
    | 203.0.113.2/30
  [R1]  DHCP pool LAN, PAT
    | G0/0 192.168.1.1/24
  [SW1]--- AP1 ))) Laptop1 (SSID Office-WiFi)
   |   \\
  PC1  PC2   Printer1 192.168.1.10`,
  ipPlan: [
    { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0', note: 'LAN gateway, DHCP server' },
    { device: 'R1', iface: 'G0/1', ip: '203.0.113.2', mask: '255.255.255.252', gw: '203.0.113.1', note: 'ISP' },
    { device: 'Printer1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1', note: 'static (excluded from DHCP)' },
    { device: 'PCs / laptops', iface: '-', ip: '192.168.1.21 - .254', mask: '255.255.255.0', note: 'DHCP' },
  ],
  design: `**Why this design?** A small office needs simplicity. One flat /24 network is enough for up to 254 devices.

- **R1** is the default gateway, DHCP server and NAT/PAT device. Addresses .1-.20 are excluded from DHCP for infrastructure (router, printer, AP).
- **PAT** (NAT overload) lets every device share the single public IP 203.0.113.2.
- The **AP** bridges Wi-Fi clients onto the same VLAN as wired PCs, protected with WPA2-PSK.
- The printer gets a **static IP** so its address never changes.`,
  spec: {
    devices: [at('Internet', 'internet', 2, 0), at('R1', 'router', 2, 1), at('SW1', 'switch', 2, 2), at('PC1', 'pc', 0.6, 3.2), at('PC2', 'pc', 1.6, 3.2), at('Printer1', 'printer', 2.6, 3.2), at('AP1', 'ap', 3.6, 2), at('Laptop1', 'laptop', 4.4, 3.2)],
    links: [
      ['R1', 'g0/1', 'Internet', 'Ethernet0'],
      ['R1', 'g0/0', 'SW1', 'g0/1'],
      ['SW1', 'fa0/1', 'PC1', 'fa0'],
      ['SW1', 'fa0/2', 'PC2', 'fa0'],
      ['SW1', 'fa0/3', 'Printer1', 'fa0'],
      ['SW1', 'fa0/10', 'AP1', 'g0'],
    ],
    config: {
      R1: `hostname R1
interface g0/0
 ip address 192.168.1.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 203.0.113.2 255.255.255.252
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
ip dhcp excluded-address 192.168.1.1 192.168.1.20
ip dhcp pool LAN
 network 192.168.1.0 255.255.255.0
 default-router 192.168.1.1
 dns-server 8.8.8.8
 exit
${pat(['g0/0'], 'g0/1', '192.168.1.0 0.0.0.255')}`,
      SW1: 'hostname SW1',
    },
    ssids: { AP1: [{ ssid: 'Office-WiFi', security: 'wpa2-psk', password: 'Office@2024', vlan: 1 }] },
    hosts: { PC1: { dhcp: true }, PC2: { dhcp: true }, Laptop1: { dhcp: true, ssid: 'Office-WiFi', wpw: 'Office@2024' }, Printer1: { ip: '192.168.1.10', gw: '192.168.1.1' } },
    dhcp: ['PC1', 'PC2', 'Laptop1'],
  },
  checks: [
    { kind: 'dhcp', device: 'PC1' },
    { kind: 'dhcp', device: 'Laptop1' },
    { kind: 'ping', from: 'PC1', to: '192.168.1.10', label: 'PC1 -> Printer1' },
    { kind: 'ping', from: 'Laptop1', to: '8.8.8.8', label: 'Laptop1 (Wi-Fi) -> Internet' },
    { kind: 'http', from: 'PC2', url: 'http://www.example.com' },
  ],
  challenges: [
    {
      title: 'Nobody can browse the Internet',
      ticket: 'Since the router was "cleaned up" yesterday nobody can open websites. Printing still works.',
      break: cfg({ R1: 'interface g0/0\n no ip nat inside' }),
      checks: [{ kind: 'ping', from: 'PC1', to: '8.8.8.8' }],
      hint: 'Routing looks fine (traceroute reaches R1). Check `show ip nat translations` - is anything being translated? Which interfaces are inside/outside?',
      solution: '`ip nat inside` was removed from G0/0. PAT only translates packets that enter an inside interface, so private addresses were sent to the ISP and dropped. Fix: `interface g0/0` → `ip nat inside`.',
      fix: [{ device: 'R1', commands: 'interface g0/0\n ip nat inside' }],
    },
    {
      title: 'New devices get 169.254.x.x',
      ticket: 'Laptops and PCs that restarted today have no network. ipconfig shows 169.254.x.x.',
      break: cfg({ R1: 'no ip dhcp pool LAN' }, ['PC1', 'Laptop1']),
      checks: [{ kind: 'dhcp', device: 'PC1' }, { kind: 'dhcp', device: 'Laptop1' }],
      hint: '169.254 = APIPA = no DHCP answer. Who is the DHCP server? `show ip dhcp pool` on R1.',
      solution: 'The DHCP pool LAN was deleted. Recreate it (network, default-router, dns-server) and run `ipconfig /renew` on the clients.',
      fix: [{ device: 'R1', commands: 'ip dhcp pool LAN\n network 192.168.1.0 255.255.255.0\n default-router 192.168.1.1\n dns-server 8.8.8.8\n exit' }],
      fixHosts: (t) => renew(t, 'PC1', 'Laptop1'),
    },
    {
      title: 'Printer offline',
      ticket: 'Everybody: "Printer is offline". The printer display shows its IP 192.168.1.10 correctly.',
      break: cfg({ SW1: 'interface fa0/3\n shutdown' }),
      checks: [{ kind: 'ping', from: 'PC1', to: '192.168.1.10' }],
      hint: 'Look at the link to the printer on the canvas and at `show interfaces status` on SW1.',
      solution: 'SW1 Fa0/3 (printer port) was administratively shut down. Fix: `interface fa0/3` → `no shutdown`.',
      fix: [{ device: 'SW1', commands: 'interface fa0/3\n no shutdown' }],
    },
  ],
};

// ---------------------------------------------------------------------------
// 2. 50-employee office (VLSM, router-on-a-stick)
// ---------------------------------------------------------------------------
const vlans50 = `vlan 10
 name STAFF
vlan 20
 name MANAGERS
vlan 30
 name PRINTERS
vlan 99
 name MGMT
exit`;
const fifty: OfficeScenario = {
  id: 'office-50',
  num: 2,
  title: '50 Employee Office Network',
  summary: 'Four VLANs sized with VLSM from one /24, router-on-a-stick, two access switches, DHCP and a management VLAN.',
  requirements: ['Staff (up to 60 users), Managers (up to 30), Printers (up to 14) and switch management in separate VLANs.', 'Use only 192.168.10.0/24 - size each subnet with VLSM.', 'DHCP for Staff and Managers; printers and switches are static.', 'Switches must be manageable from the Staff VLAN.'],
  diagram: `Internet -- [R1] G0/0.10/.20/.30/.99 (router-on-a-stick, PAT)
               | trunk
             [SW1] ---- trunk ---- [SW2]
             PC1 (Staff)           PC2 (Managers), PC3 (Staff)
             Printer1 (Printers)`,
  ipPlan: [
    { device: 'VLAN 10 STAFF', iface: 'R1 G0/0.10', ip: '192.168.10.1', mask: '255.255.255.192', note: '/26 = 62 hosts' },
    { device: 'VLAN 20 MANAGERS', iface: 'R1 G0/0.20', ip: '192.168.10.65', mask: '255.255.255.224', note: '/27 = 30 hosts' },
    { device: 'VLAN 30 PRINTERS', iface: 'R1 G0/0.30', ip: '192.168.10.97', mask: '255.255.255.240', note: '/28 = 14 hosts' },
    { device: 'VLAN 99 MGMT', iface: 'R1 G0/0.99', ip: '192.168.10.113', mask: '255.255.255.240', note: 'SW1 .114, SW2 .115' },
    { device: 'Printer1', iface: 'Fa0', ip: '192.168.10.98', mask: '255.255.255.240', gw: '192.168.10.97' },
  ],
  vlans: [
    { id: 10, name: 'STAFF', subnet: '192.168.10.0/26', purpose: 'Employees' },
    { id: 20, name: 'MANAGERS', subnet: '192.168.10.64/27', purpose: 'Management team' },
    { id: 30, name: 'PRINTERS', subnet: '192.168.10.96/28', purpose: 'Network printers' },
    { id: 99, name: 'MGMT', subnet: '192.168.10.112/28', purpose: 'Switch management' },
  ],
  design: `**VLSM:** allocate the biggest subnet first: /26 (62 hosts) for Staff, then /27 for Managers, then /28s for Printers and Management. The whole office fits in one /24 with room left (192.168.10.128/25 is still free).

**Router-on-a-stick** is cheap and fine for ~50 users: one trunk to R1 carries all VLANs; each sub-interface is a VLAN's gateway.

**Management VLAN 99** keeps switch management separate from user traffic. Switches need \`ip default-gateway\` to answer from other subnets.`,
  spec: {
    devices: [at('Internet', 'internet', 2.5, 0), at('R1', 'router', 2.5, 1), at('SW1', 'switch', 1.4, 2), at('SW2', 'switch', 3.6, 2), at('PC1', 'pc', 0.6, 3.2), at('Printer1', 'printer', 1.8, 3.2), at('PC2', 'pc', 3.2, 3.2), at('PC3', 'pc', 4.3, 3.2)],
    links: [
      ['R1', 'g0/1', 'Internet', 'Ethernet0'],
      ['R1', 'g0/0', 'SW1', 'g0/1'],
      ['SW1', 'g0/2', 'SW2', 'g0/1', 'copper-cross'],
      ['SW1', 'fa0/1', 'PC1', 'fa0'],
      ['SW1', 'fa0/20', 'Printer1', 'fa0'],
      ['SW2', 'fa0/1', 'PC2', 'fa0'],
      ['SW2', 'fa0/2', 'PC3', 'fa0'],
    ],
    config: {
      R1: `hostname R1
interface g0/0
 no shutdown
interface g0/0.10
 encapsulation dot1Q 10
 ip address 192.168.10.1 255.255.255.192
interface g0/0.20
 encapsulation dot1Q 20
 ip address 192.168.10.65 255.255.255.224
interface g0/0.30
 encapsulation dot1Q 30
 ip address 192.168.10.97 255.255.255.240
interface g0/0.99
 encapsulation dot1Q 99
 ip address 192.168.10.113 255.255.255.240
interface g0/1
 ip address 203.0.113.2 255.255.255.252
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
ip dhcp excluded-address 192.168.10.1 192.168.10.5
ip dhcp excluded-address 192.168.10.65 192.168.10.69
ip dhcp pool STAFF
 network 192.168.10.0 255.255.255.192
 default-router 192.168.10.1
 dns-server 8.8.8.8
ip dhcp pool MANAGERS
 network 192.168.10.64 255.255.255.224
 default-router 192.168.10.65
 dns-server 8.8.8.8
 exit
${pat(['g0/0.10', 'g0/0.20', 'g0/0.30', 'g0/0.99'], 'g0/1', '192.168.10.0 0.0.0.255')}`,
      SW1: `hostname SW1
${vlans50}
interface range g0/1 - 2
 switchport mode trunk
interface fa0/1
 switchport mode access
 switchport access vlan 10
interface fa0/20
 switchport mode access
 switchport access vlan 30
interface vlan 99
 ip address 192.168.10.114 255.255.255.240
 no shutdown
 exit
ip default-gateway 192.168.10.113`,
      SW2: `hostname SW2
${vlans50}
interface g0/1
 switchport mode trunk
interface fa0/1
 switchport mode access
 switchport access vlan 20
interface fa0/2
 switchport mode access
 switchport access vlan 10
interface vlan 99
 ip address 192.168.10.115 255.255.255.240
 no shutdown
 exit
ip default-gateway 192.168.10.113`,
    },
    hosts: { PC1: { dhcp: true }, PC2: { dhcp: true }, PC3: { dhcp: true }, Printer1: { ip: '192.168.10.98', mask: '255.255.255.240', gw: '192.168.10.97' } },
    dhcp: ['PC1', 'PC2', 'PC3'],
  },
  checks: [
    { kind: 'dhcp', device: 'PC1' },
    { kind: 'dhcp', device: 'PC2' },
    { kind: 'dhcp', device: 'PC3' },
    { kind: 'ping', from: 'PC2', to: '192.168.10.98', label: 'Manager PC2 -> Printer1' },
    { kind: 'ping', from: 'PC1', to: '192.168.10.115', label: 'Staff PC1 -> SW2 management IP' },
    { kind: 'ping', from: 'PC3', to: '8.8.8.8' },
  ],
  challenges: [
    {
      title: 'Managers lost the network',
      ticket: 'All managers (SW2, VLAN 20) have 169.254 addresses after a switch change on SW1. Staff on SW2 are fine.',
      break: cfg({ SW1: 'interface g0/2\n switchport trunk allowed vlan 1,10,30,99' }, ['PC2']),
      checks: [{ kind: 'dhcp', device: 'PC2' }, { kind: 'ping', from: 'PC2', to: '192.168.10.98' }],
      hint: 'Only one VLAN on one switch is affected. `show interfaces trunk` on SW1 and SW2 - compare "VLANs allowed".',
      solution: 'The SW1-SW2 trunk no longer allowed VLAN 20, so manager traffic (including DHCP) never reached R1. Fix: `switchport trunk allowed vlan add 20` (or `all`) on SW1 G0/2, then renew DHCP.',
      fix: [{ device: 'SW1', commands: 'interface g0/2\n switchport trunk allowed vlan add 20' }],
      fixHosts: (t) => renew(t, 'PC2'),
    },
    {
      title: 'Staff can only reach their own VLAN',
      ticket: 'Staff PCs that renewed their address today cannot reach the Internet or printers. They can ping each other.',
      break: cfg({ R1: 'ip dhcp pool STAFF\n default-router 192.168.10.62\n exit' }, ['PC1', 'PC3']),
      checks: [{ kind: 'ping', from: 'PC1', to: '8.8.8.8' }, { kind: 'ping', from: 'PC3', to: '192.168.10.98' }],
      hint: '`ipconfig` on PC1 - is the default gateway the router\'s VLAN 10 address?',
      solution: 'The STAFF pool handed out gateway 192.168.10.62 (no device owns it). Fix the pool: `default-router 192.168.10.1`, then `ipconfig /renew`.',
      fix: [{ device: 'R1', commands: 'ip dhcp pool STAFF\n default-router 192.168.10.1\n exit' }],
      fixHosts: (t) => renew(t, 'PC1', 'PC3'),
    },
    {
      title: 'SW2 cannot be managed remotely',
      ticket: 'IT cannot ping or SSH to SW2 (192.168.10.115) from the Staff VLAN. From the management VLAN it works.',
      break: cfg({ SW2: 'no ip default-gateway' }),
      checks: [{ kind: 'ping', from: 'PC1', to: '192.168.10.115' }],
      hint: 'A Layer 2 switch is like a PC: how does it send replies to another subnet?',
      solution: 'SW2 lost its `ip default-gateway`, so it could not reply to hosts outside VLAN 99. Fix: `ip default-gateway 192.168.10.113`.',
      fix: [{ device: 'SW2', commands: 'ip default-gateway 192.168.10.113' }],
    },
  ],
};

// ---------------------------------------------------------------------------
// 3. Multi-floor office (L3 core, EtherChannel, STP root)
// ---------------------------------------------------------------------------
const mfVlans = `vlan 110
 name FLOOR1
vlan 120
 name FLOOR2
vlan 130
 name SERVERS
exit`;
const multiFloor: OfficeScenario = {
  id: 'office-floors',
  num: 3,
  title: 'Multi-Floor Office Network',
  summary: 'Collapsed core: an L3 core switch routes between floor VLANs, LACP EtherChannel to Floor 1, STP root on the core, routed uplink to the edge router.',
  requirements: ['Each floor in its own VLAN/subnet.', 'Core switch does inter-VLAN routing and DHCP.', 'Two bundled links to Floor 1 (EtherChannel LACP) for bandwidth and redundancy.', 'Core switch must be the STP root for all VLANs.', 'Internet through the edge router with PAT.'],
  diagram: `Internet -- [EDGE R1] G0/0 10.0.0.1/30
                 |
              G1/0/24 10.0.0.2/30 (routed)
               [CORE] SVIs 110/120/130, STP root, DHCP
        Po1 (LACP)//      \\ trunk      \\ VLAN 130
           [FLOOR1]      [FLOOR2]      Server1 10.1.30.10
           PC1  PC2        PC3`,
  ipPlan: [
    { device: 'CORE', iface: 'Vlan110', ip: '10.1.10.1', mask: '255.255.255.0', note: 'Floor 1' },
    { device: 'CORE', iface: 'Vlan120', ip: '10.1.20.1', mask: '255.255.255.0', note: 'Floor 2' },
    { device: 'CORE', iface: 'Vlan130', ip: '10.1.30.1', mask: '255.255.255.0', note: 'Servers' },
    { device: 'CORE', iface: 'G1/0/24', ip: '10.0.0.2', mask: '255.255.255.252' },
    { device: 'EDGE', iface: 'G0/0 / G0/1', ip: '10.0.0.1 / 203.0.113.2', mask: '/30 /30' },
    { device: 'Server1', iface: 'Fa0', ip: '10.1.30.10', mask: '255.255.255.0', gw: '10.1.30.1' },
  ],
  vlans: [
    { id: 110, name: 'FLOOR1', subnet: '10.1.10.0/24', purpose: 'Floor 1 users' },
    { id: 120, name: 'FLOOR2', subnet: '10.1.20.0/24', purpose: 'Floor 2 users' },
    { id: 130, name: 'SERVERS', subnet: '10.1.30.0/24', purpose: 'Server room' },
  ],
  design: `**Collapsed core:** a Layer 3 switch routes between VLANs at wire speed - much faster than router-on-a-stick.

**EtherChannel (LACP)** bundles two uplinks into Port-channel1. STP sees one logical link, so both cables forward instead of one being blocked.

**STP root on the core:** \`spanning-tree vlan 110,120,130 root primary\`. If an access switch became root, traffic paths would be sub-optimal.

**Routed uplink:** \`no switchport\` turns G1/0/24 into a routed port. CORE uses a static default route to EDGE; EDGE has a summary static route 10.1.0.0/16 back to CORE.`,
  spec: {
    devices: [at('Internet', 'internet', 4.4, 0), at('R1', 'router', 3, 0, 'EDGE'), at('MLS1', 'l3switch', 2, 1, 'CORE'), at('SW1', 'switch', 0.8, 2.2, 'FLOOR1'), at('SW2', 'switch', 2.6, 2.2, 'FLOOR2'), at('Server1', 'server', 3.8, 1.6), at('PC1', 'pc', 0.2, 3.3), at('PC2', 'pc', 1.3, 3.3), at('PC3', 'pc', 2.6, 3.3)],
    links: [
      ['R1', 'g0/1', 'Internet', 'Ethernet0'],
      ['R1', 'g0/0', 'MLS1', 'g1/0/24'],
      ['MLS1', 'g1/0/1', 'SW1', 'g0/1', 'copper-cross'],
      ['MLS1', 'g1/0/2', 'SW1', 'g0/2', 'copper-cross'],
      ['MLS1', 'g1/0/3', 'SW2', 'g0/1', 'copper-cross'],
      ['MLS1', 'g1/0/10', 'Server1', 'fa0'],
      ['SW1', 'fa0/1', 'PC1', 'fa0'],
      ['SW1', 'fa0/2', 'PC2', 'fa0'],
      ['SW2', 'fa0/1', 'PC3', 'fa0'],
    ],
    config: {
      R1: `hostname EDGE
interface g0/0
 ip address 10.0.0.1 255.255.255.252
 no shutdown
interface g0/1
 ip address 203.0.113.2 255.255.255.252
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
ip route 10.1.0.0 255.255.0.0 10.0.0.2
${pat(['g0/0'], 'g0/1', '10.1.0.0 0.0.255.255')}`,
      MLS1: `hostname CORE
ip routing
${mfVlans}
spanning-tree vlan 110,120,130 root primary
interface range g1/0/1 - 2
 channel-group 1 mode active
interface port-channel 1
 switchport trunk encapsulation dot1q
 switchport mode trunk
interface g1/0/3
 switchport trunk encapsulation dot1q
 switchport mode trunk
interface g1/0/10
 switchport mode access
 switchport access vlan 130
interface g1/0/24
 no switchport
 ip address 10.0.0.2 255.255.255.252
interface vlan 110
 ip address 10.1.10.1 255.255.255.0
 no shutdown
interface vlan 120
 ip address 10.1.20.1 255.255.255.0
 no shutdown
interface vlan 130
 ip address 10.1.30.1 255.255.255.0
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 10.0.0.1
ip dhcp excluded-address 10.1.10.1 10.1.10.20
ip dhcp excluded-address 10.1.20.1 10.1.20.20
ip dhcp pool FLOOR1
 network 10.1.10.0 255.255.255.0
 default-router 10.1.10.1
 dns-server 8.8.8.8
ip dhcp pool FLOOR2
 network 10.1.20.0 255.255.255.0
 default-router 10.1.20.1
 dns-server 8.8.8.8
 exit`,
      SW1: `hostname FLOOR1
${mfVlans}
interface range g0/1 - 2
 channel-group 1 mode active
interface port-channel 1
 switchport mode trunk
interface range fa0/1 - 2
 switchport mode access
 switchport access vlan 110
 spanning-tree portfast`,
      SW2: `hostname FLOOR2
${mfVlans}
interface g0/1
 switchport mode trunk
interface fa0/1
 switchport mode access
 switchport access vlan 120
 spanning-tree portfast`,
    },
    hosts: { PC1: { dhcp: true }, PC2: { dhcp: true }, PC3: { dhcp: true }, Server1: { ip: '10.1.30.10', gw: '10.1.30.1' } },
    servers: { Server1: { http: { enabled: true, page: '<h1>File &amp; intranet server</h1>' } } },
    dhcp: ['PC1', 'PC2', 'PC3'],
  },
  checks: [
    { kind: 'channel', device: 'MLS1', po: 1 },
    { kind: 'stpRoot', device: 'MLS1', vlan: 110 },
    { kind: 'dhcp', device: 'PC1' },
    { kind: 'dhcp', device: 'PC3' },
    { kind: 'ping', from: 'PC1', to: 'PC3', label: 'Floor 1 -> Floor 2' },
    { kind: 'http', from: 'PC3', url: 'http://10.1.30.10' },
    { kind: 'ping', from: 'PC2', to: '8.8.8.8' },
  ],
  challenges: [
    {
      title: 'Wrong STP root bridge',
      ticket: 'Network audit: "Traffic between floors takes strange paths. The STP root for VLAN 110 is not the core switch."',
      break: cfg({ SW2: 'spanning-tree vlan 110 priority 4096' }),
      checks: [{ kind: 'stpRoot', device: 'MLS1', vlan: 110 }],
      hint: '`show spanning-tree vlan 110` on CORE and FLOOR2 - compare bridge priorities. Lower wins.',
      solution: 'Someone set FLOOR2 priority to 4096 for VLAN 110, lower than CORE\'s 24576 (root primary). Fix on FLOOR2: `no spanning-tree vlan 110 priority` (back to 32768). Alternative: `spanning-tree vlan 110 priority 0` on CORE.',
      fix: [{ device: 'SW2', commands: 'no spanning-tree vlan 110 priority' }],
    },
    {
      title: 'Floor 1 is isolated',
      ticket: 'Floor 1 users can talk to each other but not to Floor 2, the server or the Internet.',
      break: cfg({ MLS1: 'interface vlan 110\n shutdown' }),
      checks: [{ kind: 'ping', from: 'PC1', to: 'PC3' }, { kind: 'ping', from: 'PC1', to: '8.8.8.8' }],
      hint: 'Same VLAN works, routing does not. Who is the gateway for VLAN 110? `show ip interface brief` on CORE.',
      solution: 'Interface Vlan110 (the SVI = Floor 1 gateway) was shut down. Fix: `interface vlan 110` → `no shutdown`.',
      fix: [{ device: 'MLS1', commands: 'interface vlan 110\n no shutdown' }],
    },
    {
      title: 'Internet down for everybody',
      ticket: 'After a router change no one in the building reaches the Internet. Internal traffic works.',
      break: cfg({ R1: 'no ip route 10.1.0.0 255.255.0.0 10.0.0.2' }),
      checks: [{ kind: 'ping', from: 'PC2', to: '8.8.8.8' }],
      hint: 'Traffic goes out fine - what about the way back? Check EDGE\'s routing table for the 10.1.x.x networks.',
      solution: 'EDGE lost the static route 10.1.0.0/16 → 10.0.0.2, so return traffic (after NAT) had no route to the office. Fix: `ip route 10.1.0.0 255.255.0.0 10.0.0.2`.',
      fix: [{ device: 'R1', commands: 'ip route 10.1.0.0 255.255.0.0 10.0.0.2' }],
    },
  ],
};

// ---------------------------------------------------------------------------
// 4. Guest Wi-Fi
// ---------------------------------------------------------------------------
const gVlans = 'vlan 10\n name CORP\nvlan 30\n name GUEST\nexit';
const guest: OfficeScenario = {
  id: 'office-guest',
  num: 4,
  title: 'Separate Guest Wi-Fi Network',
  summary: 'One AP broadcasts two SSIDs mapped to two VLANs. Guests get Internet only; an ACL blocks them from the corporate network.',
  requirements: ['SSID CORP → VLAN 10, SSID GUEST → VLAN 30.', 'Both VLANs get DHCP from R1.', 'Guests may use the Internet but must not reach any corporate address.', 'Corporate users reach the intranet server and the Internet.'],
  diagram: `Internet -- [R1] G0/0.10 CORP 192.168.10.1, G0/0.30 GUEST 192.168.30.1
               | trunk            ACL GUEST_IN on G0/0.30 (in)
             [SW1] -- trunk -- AP1 ))) SSID CORP  -> Laptop1
               |                     ))) SSID GUEST -> Laptop2 (visitor)
            Server1 192.168.10.10 (intranet)`,
  ipPlan: [
    { device: 'R1', iface: 'G0/0.10', ip: '192.168.10.1', mask: '255.255.255.0', note: 'CORP' },
    { device: 'R1', iface: 'G0/0.30', ip: '192.168.30.1', mask: '255.255.255.0', note: 'GUEST' },
    { device: 'Server1', iface: 'Fa0', ip: '192.168.10.10', mask: '255.255.255.0', gw: '192.168.10.1' },
  ],
  vlans: [
    { id: 10, name: 'CORP', subnet: '192.168.10.0/24', purpose: 'Employees (wired + SSID CORP)' },
    { id: 30, name: 'GUEST', subnet: '192.168.30.0/24', purpose: 'Visitors (SSID GUEST), Internet only' },
  ],
  design: `Each SSID is mapped to a VLAN; the AP's switch port is a **trunk** so both VLANs reach the router.

The guest policy is an **extended ACL inbound on the guest sub-interface** (close to the source):
\`\`\`
ip access-list extended GUEST_IN
 deny ip any 192.168.10.0 0.0.0.255
 permit ip any any
\`\`\`
Guests can still reach their gateway, DHCP and the Internet. In a real deployment you would also enable client isolation on the AP and rate-limit guests.`,
  spec: {
    devices: [at('Internet', 'internet', 2, 0), at('R1', 'router', 2, 1), at('SW1', 'switch', 2, 2), at('Server1', 'server', 0.8, 3), at('AP1', 'ap', 3.2, 2.6), at('Laptop1', 'laptop', 2.6, 3.8), at('Laptop2', 'laptop', 3.9, 3.8, 'GuestPhone')],
    links: [
      ['R1', 'g0/1', 'Internet', 'Ethernet0'],
      ['R1', 'g0/0', 'SW1', 'g0/1'],
      ['SW1', 'fa0/1', 'Server1', 'fa0'],
      ['SW1', 'fa0/10', 'AP1', 'g0'],
    ],
    config: {
      R1: `hostname R1
interface g0/0
 no shutdown
interface g0/0.10
 encapsulation dot1Q 10
 ip address 192.168.10.1 255.255.255.0
interface g0/0.30
 encapsulation dot1Q 30
 ip address 192.168.30.1 255.255.255.0
interface g0/1
 ip address 203.0.113.2 255.255.255.252
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
ip dhcp excluded-address 192.168.10.1 192.168.10.20
ip dhcp excluded-address 192.168.30.1 192.168.30.9
ip dhcp pool CORP
 network 192.168.10.0 255.255.255.0
 default-router 192.168.10.1
 dns-server 8.8.8.8
ip dhcp pool GUEST
 network 192.168.30.0 255.255.255.0
 default-router 192.168.30.1
 dns-server 8.8.8.8
 exit
ip access-list extended GUEST_IN
 deny ip any 192.168.10.0 0.0.0.255
 permit ip any any
 exit
interface g0/0.30
 ip access-group GUEST_IN in
 exit
${pat(['g0/0.10', 'g0/0.30'], 'g0/1', '192.168.0.0 0.0.255.255')}`,
      SW1: `hostname SW1
${gVlans}
interface g0/1
 switchport mode trunk
interface fa0/10
 switchport mode trunk
interface fa0/1
 switchport mode access
 switchport access vlan 10`,
    },
    ssids: {
      AP1: [
        { ssid: 'CORP', security: 'wpa2-psk', password: 'Corp#Secure1', vlan: 10 },
        { ssid: 'GUEST', security: 'wpa2-psk', password: 'welcome123', vlan: 30 },
      ],
    },
    hosts: { Server1: { ip: '192.168.10.10', gw: '192.168.10.1' }, Laptop1: { dhcp: true, ssid: 'CORP', wpw: 'Corp#Secure1' }, Laptop2: { dhcp: true, ssid: 'GUEST', wpw: 'welcome123' } },
    servers: { Server1: { http: { enabled: true, page: '<h1>Corporate intranet</h1><p>Confidential.</p>' } } },
    dhcp: ['Laptop1', 'Laptop2'],
  },
  checks: [
    { kind: 'hostip', device: 'Laptop1', gw: '192.168.10.1', label: 'Corporate laptop is in VLAN 10' },
    { kind: 'hostip', device: 'Laptop2', gw: '192.168.30.1', label: 'Guest is in VLAN 30' },
    { kind: 'http', from: 'Laptop1', url: 'http://192.168.10.10' },
    { kind: 'ping', from: 'Laptop2', to: '8.8.8.8', label: 'Guest has Internet' },
    { kind: 'ping', from: 'Laptop2', to: '192.168.10.10', expect: false, label: 'Guest can NOT reach the intranet server' },
  ],
  challenges: [
    {
      title: 'Guests can see the intranet',
      ticket: 'Security alert: a visitor on the GUEST Wi-Fi opened the internal intranet page.',
      break: cfg({ R1: 'interface g0/0.30\n no ip access-group GUEST_IN in' }),
      checks: [{ kind: 'ping', from: 'Laptop2', to: '192.168.10.10', expect: false, label: 'Guest can NOT reach the intranet server' }, { kind: 'ping', from: 'Laptop2', to: '8.8.8.8' }],
      hint: 'The ACL still exists (`show access-lists`) - but is it applied? `show ip interface g0/0.30`.',
      solution: 'GUEST_IN was no longer applied to G0/0.30. An ACL does nothing until applied with `ip access-group`. Fix: `interface g0/0.30` → `ip access-group GUEST_IN in`.',
      fix: [{ device: 'R1', commands: 'interface g0/0.30\n ip access-group GUEST_IN in' }],
    },
    {
      title: 'Guest Wi-Fi gives no address',
      ticket: 'Visitors can connect to GUEST but get 169.254.x.x. CORP Wi-Fi works.',
      break: cfg({ SW1: 'interface fa0/10\n switchport trunk allowed vlan 1,10' }, ['Laptop2']),
      checks: [{ kind: 'dhcp', device: 'Laptop2' }],
      hint: 'The AP tags guest traffic with VLAN 30. Is VLAN 30 allowed on the AP\'s switch port? `show interfaces trunk`.',
      solution: 'The trunk to the AP only allowed VLANs 1 and 10, so guest frames were dropped at SW1. Fix: `switchport trunk allowed vlan all` (or `add 30`) on Fa0/10, then renew.',
      fix: [{ device: 'SW1', commands: 'interface fa0/10\n switchport trunk allowed vlan add 30' }],
      fixHosts: (t) => renew(t, 'Laptop2'),
    },
  ],
};

// ---------------------------------------------------------------------------
// 5. CCTV segmentation
// ---------------------------------------------------------------------------
const cVlans = 'vlan 10\n name OFFICE\nvlan 40\n name CCTV\nexit';
const cctv: OfficeScenario = {
  id: 'office-cctv',
  num: 5,
  title: 'CCTV Network Segmentation',
  summary: 'IP cameras and the NVR live in an isolated VLAN. Only the security PC may access the NVR; cameras can never reach the Internet.',
  requirements: ['Cameras and NVR in VLAN 40, office PCs in VLAN 10.', 'Cameras must not reach the Internet or the office network (IoT devices are often vulnerable).', 'Only the security PC (192.168.10.50) can view the NVR.', 'Office PCs keep Internet access.'],
  diagram: `Internet -- [R1] G0/0.10 OFFICE / G0/0.40 CCTV (ACL CCTV_IN)
               |
             [SW1]
   VLAN 10: PC1 192.168.10.20, SecPC 192.168.10.50
   VLAN 40: CAM1 .21, CAM2 .22, NVR 192.168.40.10`,
  ipPlan: [
    { device: 'R1', iface: 'G0/0.10', ip: '192.168.10.1', mask: '255.255.255.0' },
    { device: 'R1', iface: 'G0/0.40', ip: '192.168.40.1', mask: '255.255.255.0' },
    { device: 'NVR', iface: 'Fa0', ip: '192.168.40.10', mask: '255.255.255.0', gw: '192.168.40.1' },
    { device: 'CAM1 / CAM2', iface: 'Fa0', ip: '192.168.40.21 / .22', mask: '255.255.255.0', gw: '192.168.40.1' },
    { device: 'SecPC', iface: 'Fa0', ip: '192.168.10.50', mask: '255.255.255.0', gw: '192.168.10.1' },
    { device: 'PC1', iface: 'Fa0', ip: '192.168.10.20', mask: '255.255.255.0', gw: '192.168.10.1' },
  ],
  vlans: [
    { id: 10, name: 'OFFICE', subnet: '192.168.10.0/24', purpose: 'Office PCs' },
    { id: 40, name: 'CCTV', subnet: '192.168.40.0/24', purpose: 'Cameras + NVR, isolated' },
  ],
  design: `Cameras talk to the NVR inside VLAN 40 (Layer 2, no ACL involved). Everything that leaves VLAN 40 is filtered by an ACL **inbound on G0/0.40**:
\`\`\`
ip access-list extended CCTV_IN
 permit ip 192.168.40.0 0.0.0.255 host 192.168.10.50
 deny ip any any
\`\`\`
Because a standard IOS ACL is **not stateful**, this one line both allows the NVR to answer the security PC and stops replies to anyone else - so other office PCs cannot use the NVR, and cameras cannot reach the Internet.`,
  spec: {
    devices: [at('Internet', 'internet', 2, 0), at('R1', 'router', 2, 1), at('SW1', 'switch', 2, 2), at('PC1', 'pc', 0.4, 3.2), at('PC2', 'pc', 1.3, 3.2, 'SecPC'), at('NVR', 'server', 2.4, 3.2), at('CAM1', 'ipcam', 3.3, 3.2), at('CAM2', 'ipcam', 4.2, 3.2)],
    links: [
      ['R1', 'g0/1', 'Internet', 'Ethernet0'],
      ['R1', 'g0/0', 'SW1', 'g0/1'],
      ['SW1', 'fa0/1', 'PC1', 'fa0'],
      ['SW1', 'fa0/2', 'PC2', 'fa0'],
      ['SW1', 'fa0/10', 'NVR', 'fa0'],
      ['SW1', 'fa0/11', 'CAM1', 'fa0'],
      ['SW1', 'fa0/12', 'CAM2', 'fa0'],
    ],
    config: {
      R1: `hostname R1
interface g0/0
 no shutdown
interface g0/0.10
 encapsulation dot1Q 10
 ip address 192.168.10.1 255.255.255.0
interface g0/0.40
 encapsulation dot1Q 40
 ip address 192.168.40.1 255.255.255.0
interface g0/1
 ip address 203.0.113.2 255.255.255.252
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
ip access-list extended CCTV_IN
 permit ip 192.168.40.0 0.0.0.255 host 192.168.10.50
 deny ip any any
 exit
interface g0/0.40
 ip access-group CCTV_IN in
 exit
${pat(['g0/0.10', 'g0/0.40'], 'g0/1', '192.168.0.0 0.0.255.255')}`,
      SW1: `hostname SW1
${cVlans}
interface g0/1
 switchport mode trunk
interface range fa0/1 - 2
 switchport mode access
 switchport access vlan 10
interface range fa0/10 - 12
 switchport mode access
 switchport access vlan 40`,
    },
    hosts: {
      PC1: { ip: '192.168.10.20', gw: '192.168.10.1', dns: '8.8.8.8' },
      PC2: { ip: '192.168.10.50', gw: '192.168.10.1', dns: '8.8.8.8' },
      NVR: { ip: '192.168.40.10', gw: '192.168.40.1' },
      CAM1: { ip: '192.168.40.21', gw: '192.168.40.1' },
      CAM2: { ip: '192.168.40.22', gw: '192.168.40.1' },
    },
    servers: { NVR: { http: { enabled: true, page: '<h1>NVR</h1><p>4 cameras recording.</p>' } } },
  },
  checks: [
    { kind: 'http', from: 'PC2', url: 'http://192.168.40.10', label: 'SecPC opens the NVR web UI' },
    { kind: 'ping', from: 'CAM2', to: '192.168.40.10', label: 'CAM2 -> NVR' },
    { kind: 'ping', from: 'PC1', to: '192.168.40.10', expect: false, label: 'Office PC1 can NOT reach the NVR' },
    { kind: 'ping', from: 'CAM1', to: '8.8.8.8', expect: false, label: 'Cameras can NOT reach the Internet' },
    { kind: 'ping', from: 'PC1', to: '8.8.8.8', label: 'Office PCs have Internet' },
  ],
  challenges: [
    {
      title: 'Camera talking to the Internet',
      ticket: 'The ISP reports traffic from our network to a suspicious server. Logs show it comes from CAM1.',
      break: cfg({ R1: 'interface g0/0.40\n no ip access-group CCTV_IN in' }),
      checks: [{ kind: 'ping', from: 'CAM1', to: '8.8.8.8', expect: false, label: 'Cameras can NOT reach the Internet' }],
      hint: '`show ip interface g0/0.40` - is any ACL applied inbound?',
      solution: 'CCTV_IN was removed from G0/0.40. Re-apply it: `interface g0/0.40` → `ip access-group CCTV_IN in`.',
      fix: [{ device: 'R1', commands: 'interface g0/0.40\n ip access-group CCTV_IN in' }],
    },
    {
      title: 'Camera 2 not recording',
      ticket: 'The NVR shows CAM2 offline since an electrician moved some cables.',
      break: cfg({ SW1: 'interface fa0/12\n switchport access vlan 10' }),
      checks: [{ kind: 'ping', from: 'CAM2', to: '192.168.40.10' }],
      hint: '`show vlan brief` on SW1 - which VLAN is the CAM2 port in?',
      solution: 'Fa0/12 was in VLAN 10, so CAM2 was cut off from the NVR (and the ACL-protected CCTV VLAN). Fix: `switchport access vlan 40`.',
      fix: [{ device: 'SW1', commands: 'interface fa0/12\n switchport access vlan 40' }],
    },
    {
      title: 'New security PC cannot view cameras',
      ticket: 'The security desk got a new PC (192.168.10.51). The NVR page does not load. The old PC worked.',
      break: (t) => {
        t.devices.PC2.interfaces[0].ip = '192.168.10.51';
        t.rev++;
      },
      checks: [{ kind: 'http', from: 'PC2', url: 'http://192.168.40.10', label: 'SecPC opens the NVR web UI' }, { kind: 'ping', from: 'PC1', to: '192.168.40.10', expect: false, label: 'Office PC1 can NOT reach the NVR' }],
      hint: 'Read CCTV_IN line by line: which single host may receive traffic from VLAN 40?',
      solution: 'The ACL only permits replies to host 192.168.10.50. Either give the new PC .50 (simplest - done here) or change the ACL entry to the new address. Never "fix" it with `permit ip any any`.',
      fix: [],
      fixHosts: (t) => {
        t.devices.PC2.interfaces[0].ip = '192.168.10.50';
        t.rev++;
      },
    },
  ],
};

// ---------------------------------------------------------------------------
// 6. Multiple ISP failover
// ---------------------------------------------------------------------------
const dualIsp: OfficeScenario = {
  id: 'office-isp',
  num: 6,
  title: 'Multiple ISP Failover',
  summary: 'Primary ISP with a floating static backup route through a second ISP. PAT on both links.',
  requirements: ['Use ISP1 normally.', 'If the ISP1 link goes down, traffic must automatically use ISP2.', 'PAT on both ISP links.'],
  diagram: `             ISP1 (203.0.113.1)        ISP2 (198.51.100.1)
                   \\ G0/1                 / G0/2
                    +-------- [R1] -------+
                              | G0/0 192.168.1.1/24 (DHCP)
                            [SW1] -- PC1, PC2`,
  ipPlan: [
    { device: 'R1', iface: 'G0/1', ip: '203.0.113.2', mask: '255.255.255.252', gw: '203.0.113.1', note: 'primary, AD 1' },
    { device: 'R1', iface: 'G0/2', ip: '198.51.100.2', mask: '255.255.255.252', gw: '198.51.100.1', note: 'backup, AD 10 (floating)' },
    { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
  ],
  design: `Two default routes with different **administrative distance**:
\`\`\`
ip route 0.0.0.0 0.0.0.0 203.0.113.1        ! AD 1 - installed
ip route 0.0.0.0 0.0.0.0 198.51.100.1 10    ! AD 10 - floating, used only if the first disappears
\`\`\`
When G0/1 goes down the primary route is removed from the table and the floating route is installed.

**Limitation:** a static route only disappears if the *interface* goes down. If the ISP fails further away, use **IP SLA + track**: \`ip sla 1\` with \`icmp-echo 8.8.8.8\`, \`track 1 ip sla 1 reachability\`, and \`track 1\` at the end of the first route. Also, real IOS needs route-maps (\`match interface\`) to choose the NAT rule per ISP; PacketShala picks the "interface ... overload" rule that matches the exit interface.`,
  limitations: 'This design detects a failure by the interface state; "ip sla" with "track" can be added for failures further away. Per-ISP NAT selection is approximated (see design notes).',
  spec: {
    devices: [at('ISP1', 'internet', 0.8, 0, 'ISP1'), at('ISP2', 'internet', 3.2, 0, 'ISP2'), at('R1', 'router', 2, 1), at('SW1', 'switch', 2, 2), at('PC1', 'pc', 1.4, 3.1), at('PC2', 'pc', 2.6, 3.1)],
    links: [
      ['R1', 'g0/1', 'ISP1', 'Ethernet0'],
      ['R1', 'g0/2', 'ISP2', 'Ethernet1'],
      ['R1', 'g0/0', 'SW1', 'g0/1'],
      ['SW1', 'fa0/1', 'PC1', 'fa0'],
      ['SW1', 'fa0/2', 'PC2', 'fa0'],
    ],
    config: {
      R1: `hostname R1
interface g0/0
 ip address 192.168.1.1 255.255.255.0
 ip nat inside
 no shutdown
interface g0/1
 description ISP1 primary
 ip address 203.0.113.2 255.255.255.252
 ip nat outside
 no shutdown
interface g0/2
 description ISP2 backup
 ip address 198.51.100.2 255.255.255.252
 ip nat outside
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
ip route 0.0.0.0 0.0.0.0 198.51.100.1 10
access-list 1 permit 192.168.1.0 0.0.0.255
access-list 2 permit 192.168.1.0 0.0.0.255
ip nat inside source list 1 interface g0/1 overload
ip nat inside source list 2 interface g0/2 overload
ip dhcp excluded-address 192.168.1.1 192.168.1.10
ip dhcp pool LAN
 network 192.168.1.0 255.255.255.0
 default-router 192.168.1.1
 dns-server 8.8.8.8
 exit`,
      SW1: 'hostname SW1',
    },
    hosts: { PC1: { dhcp: true }, PC2: { dhcp: true } },
    dhcp: ['PC1', 'PC2'],
  },
  checks: [
    { kind: 'ping', from: 'PC1', to: '8.8.8.8' },
    { kind: 'route', device: 'R1', prefix: '0.0.0.0/0', code: 'S' },
    { kind: 'config', device: 'R1', regex: '^ip route 0\\.0\\.0\\.0 0\\.0\\.0\\.0 198\\.51\\.100\\.1 10$', label: 'Floating backup route (AD 10) via ISP2' },
    { kind: 'http', from: 'PC2', url: 'http://www.example.com' },
  ],
  challenges: [
    {
      title: 'ISP1 down - and no failover',
      ticket: 'ISP1 cable was cut. The office is completely offline even though we pay for a backup line.',
      break: cfg({ R1: 'interface g0/1\n shutdown\n exit\nno ip route 0.0.0.0 0.0.0.0 198.51.100.1' }),
      checks: [{ kind: 'ping', from: 'PC1', to: '8.8.8.8' }],
      hint: 'G0/1 is down, G0/2 is up. `show ip route` - is there any default route left?',
      solution: 'The floating route to ISP2 was missing, so when the primary route disappeared there was no default route at all. Fix: `ip route 0.0.0.0 0.0.0.0 198.51.100.1 10`. (Leave G0/1 down - it simulates the cut cable.)',
      fix: [{ device: 'R1', commands: 'ip route 0.0.0.0 0.0.0.0 198.51.100.1 10' }],
    },
    {
      title: 'Failover works but nothing loads',
      ticket: 'ISP1 is down. Traceroute shows packets leaving via ISP2, but no website responds.',
      break: cfg({ R1: 'interface g0/1\n shutdown\ninterface g0/2\n no ip nat outside' }),
      checks: [{ kind: 'ping', from: 'PC1', to: '8.8.8.8' }],
      hint: 'Routing is fine. What happens to the private source address when leaving through G0/2?',
      solution: 'G0/2 was not a NAT outside interface, so packets left ISP2 with 192.168.1.x sources and were dropped. Fix: `interface g0/2` → `ip nat outside`.',
      fix: [{ device: 'R1', commands: 'interface g0/2\n ip nat outside' }],
    },
    {
      title: 'Traffic is using the expensive backup line',
      ticket: 'Finance: "Why do we pay ISP2 for heavy traffic? It is only supposed to be a backup!"',
      break: cfg({ R1: 'no ip route 0.0.0.0 0.0.0.0 198.51.100.1\nip route 0.0.0.0 0.0.0.0 198.51.100.1' }),
      checks: [{ kind: 'config', device: 'R1', regex: '^ip route 0\\.0\\.0\\.0 0\\.0\\.0\\.0 198\\.51\\.100\\.1$', not: true, label: 'No AD-1 default route via ISP2' }, { kind: 'config', device: 'R1', regex: '^ip route 0\\.0\\.0\\.0 0\\.0\\.0\\.0 198\\.51\\.100\\.1 10$', label: 'Floating route via ISP2 with AD 10' }],
      hint: '`show ip route` - how many default routes are installed? Look at the [AD/metric] values.',
      solution: 'The backup route had AD 1, the same as the primary, so both were installed and traffic was load-shared. Fix: `no ip route 0.0.0.0 0.0.0.0 198.51.100.1` then `ip route 0.0.0.0 0.0.0.0 198.51.100.1 10`.',
      fix: [{ device: 'R1', commands: 'no ip route 0.0.0.0 0.0.0.0 198.51.100.1\nip route 0.0.0.0 0.0.0.0 198.51.100.1 10' }],
    },
  ],
};

// ---------------------------------------------------------------------------
// 7. Secure office (zone firewall + DMZ + port security)
// ---------------------------------------------------------------------------
const secure: OfficeScenario = {
  id: 'office-secure',
  num: 7,
  title: 'Secure Office Network',
  summary: 'A zone-based firewall with inside, DMZ and outside zones, a public web server in the DMZ, PAT, and port security on user ports.',
  requirements: ['Inside users reach the DMZ and the Internet.', 'The DMZ web server reaches the Internet but can never start connections to the inside network.', 'User switch ports allow one learned MAC each (port security, sticky).', 'Unused switch ports are shut down.'],
  diagram: `Internet -- G0/1 outside (level 0)
               [FW1]  G0/2 dmz (level 50) -- [SW2] -- WebSrv 172.16.1.10
                 | G0/0 inside (level 100) 192.168.1.1
               [SW1] (port security) -- PC1, PC2`,
  ipPlan: [
    { device: 'FW1', iface: 'G0/0 inside', ip: '192.168.1.1', mask: '255.255.255.0', note: 'security-level 100' },
    { device: 'FW1', iface: 'G0/2 dmz', ip: '172.16.1.1', mask: '255.255.255.0', note: 'security-level 50' },
    { device: 'FW1', iface: 'G0/1 outside', ip: '203.0.113.2', mask: '255.255.255.252', note: 'security-level 0' },
    { device: 'WebSrv', iface: 'Fa0', ip: '172.16.1.10', mask: '255.255.255.0', gw: '172.16.1.1' },
  ],
  design: `**Security levels:** traffic from a higher level to a lower one is allowed by default (inside 100 → dmz 50 → outside 0); the reverse needs an explicit rule. The firewall is **stateful**, so replies come back automatically.

So if the web server is compromised, it still cannot open connections into the LAN.

**Port security** (\`maximum 1\`, \`sticky\`, \`violation restrict\`) stops users plugging in extra switches or rogue devices. Unused ports are shut down.

This design uses the simple firewall FW-4 (zones, levels, a rule table). The same design works with a Cisco ASA and its own commands: place an ASA 5506-X.`,
  limitations: 'This lab uses the simple firewall FW-4 (zones + security levels + rule table, stateful replies), not ASA commands.',
  spec: {
    devices: [at('Internet', 'internet', 2, 0), at('FW1', 'firewall', 2, 1), at('SW2', 'switch', 3.6, 1), at('Server1', 'server', 4.6, 1, 'WebSrv'), at('SW1', 'switch', 2, 2.1), at('PC1', 'pc', 1.4, 3.2), at('PC2', 'pc', 2.6, 3.2)],
    links: [
      ['FW1', 'g0/1', 'Internet', 'Ethernet0'],
      ['FW1', 'g0/2', 'SW2', 'g0/1'],
      ['SW2', 'fa0/1', 'Server1', 'fa0'],
      ['FW1', 'g0/0', 'SW1', 'g0/1'],
      ['SW1', 'fa0/1', 'PC1', 'fa0'],
      ['SW1', 'fa0/2', 'PC2', 'fa0'],
    ],
    config: {
      FW1: `hostname FW1
interface g0/0
 nameif inside
 security-level 100
 ip address 192.168.1.1 255.255.255.0
 ip nat inside
 no shutdown
interface g0/2
 nameif dmz
 security-level 50
 ip address 172.16.1.1 255.255.255.0
 ip nat inside
 no shutdown
interface g0/1
 nameif outside
 security-level 0
 ip address 203.0.113.2 255.255.255.252
 ip nat outside
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
access-list 1 permit 192.168.1.0 0.0.0.255
access-list 1 permit 172.16.1.0 0.0.0.255
ip nat inside source list 1 interface g0/1 overload`,
      SW1: `hostname SW1
interface range fa0/1 - 2
 switchport mode access
 switchport port-security
 switchport port-security maximum 1
 switchport port-security mac-address sticky
 switchport port-security violation restrict
interface range fa0/3 - 24
 shutdown`,
      SW2: 'hostname SW2',
    },
    hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1', dns: '8.8.8.8' }, PC2: { ip: '192.168.1.11', gw: '192.168.1.1', dns: '8.8.8.8' }, Server1: { ip: '172.16.1.10', gw: '172.16.1.1', dns: '8.8.8.8' } },
    servers: { Server1: { http: { enabled: true, page: '<h1>Company public website</h1>' } } },
  },
  checks: [
    { kind: 'http', from: 'PC1', url: 'http://172.16.1.10', label: 'Inside user opens the DMZ web server' },
    { kind: 'ping', from: 'PC2', to: '8.8.8.8' },
    { kind: 'ping', from: 'Server1', to: '8.8.8.8', label: 'DMZ server reaches the Internet' },
    { kind: 'ping', from: 'Server1', to: '192.168.1.10', expect: false, label: 'DMZ can NOT start connections to the inside' },
    { kind: 'config', device: 'SW1', regex: '^interface FastEthernet0/1\\n(?: .*\\n)*? switchport port-security\\n', label: 'Port security on Fa0/1' },
  ],
  challenges: [
    {
      title: 'DMZ server can reach the LAN',
      ticket: 'Pen-test report: "From the web server we could ping and scan internal PCs." Find the rule that allows it.',
      break: (t) => {
        t.devices.FW1.firewall!.rules.unshift({ id: 'R1', fromZone: 'dmz', toZone: 'inside', src: 'any', dst: 'any', proto: 'any', action: 'permit', hits: 0 });
        t.rev++;
      },
      checks: [{ kind: 'ping', from: 'Server1', to: '192.168.1.10', expect: false, label: 'DMZ can NOT start connections to the inside' }],
      hint: 'Open FW1 → Firewall rules tab. Rules are checked before the security-level default policy.',
      solution: 'A rule "dmz → inside permit any" overrode the default (lower-to-higher denied). Delete it in the Firewall rules tab. Only add DMZ→inside rules for specific, required traffic.',
      fix: [],
      fixHosts: (t) => {
        t.devices.FW1.firewall!.rules = t.devices.FW1.firewall!.rules.filter((r) => !(r.fromZone === 'dmz' && r.toZone === 'inside'));
        t.rev++;
      },
    },
    {
      title: 'Users cannot open the company website',
      ticket: 'Since a firewall change, staff cannot open http://172.16.1.10. The Internet works.',
      break: cfg({ FW1: 'interface g0/2\n security-level 100' }),
      checks: [{ kind: 'http', from: 'PC1', url: 'http://172.16.1.10' }],
      hint: 'Compare the security levels of inside and dmz in `show running-config`. What does the default policy do with equal levels?',
      solution: 'DMZ was set to security-level 100 - equal to inside. Equal levels need an explicit rule, so traffic was denied. Fix: `interface g0/2` → `security-level 50`.',
      fix: [{ device: 'FW1', commands: 'interface g0/2\n security-level 50' }],
    },
  ],
};

// ---------------------------------------------------------------------------
// 8. Branch office (serial WAN, OSPF, DHCP relay)
// ---------------------------------------------------------------------------
const branch: OfficeScenario = {
  id: 'office-branch',
  num: 8,
  title: 'Branch Office Connectivity',
  summary: 'HQ and a branch linked by a serial WAN with OSPF. The HQ server provides DHCP (via relay) and DNS for both sites; Internet via HQ.',
  requirements: ['One central DHCP/DNS server at HQ for both sites.', 'Branch routers relay DHCP (ip helper-address).', 'Dynamic routing (OSPF) between sites.', 'Branch Internet traffic goes through HQ (central security).'],
  diagram: `Internet -- G0/1 [HQ R1] S0/1/0 10.0.0.1/30 ===serial=== 10.0.0.2/30 S0/1/0 [BR R2]
                  | G0/0 192.168.1.1                              | G0/0 192.168.2.1 (helper 192.168.1.10)
                [SW1] -- PC1, Server1 192.168.1.10 (DHCP, DNS)  [SW2] -- PC3, PC4`,
  ipPlan: [
    { device: 'HQ R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
    { device: 'HQ R1', iface: 'S0/1/0', ip: '10.0.0.1', mask: '255.255.255.252', note: 'DCE, clock rate 128000' },
    { device: 'BR R2', iface: 'S0/1/0', ip: '10.0.0.2', mask: '255.255.255.252' },
    { device: 'BR R2', iface: 'G0/0', ip: '192.168.2.1', mask: '255.255.255.0', note: 'ip helper-address 192.168.1.10' },
    { device: 'Server1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1' },
  ],
  design: `**DHCP relay:** DHCP Discover is a broadcast and does not cross routers. \`ip helper-address 192.168.1.10\` on the branch LAN interface converts it into a unicast to the server and fills in the *giaddr* (192.168.2.1), which the server uses to pick the BRANCH pool.

**OSPF** advertises both LANs and the WAN link; HQ sends a default route with \`default-information originate\`, so the branch reaches the Internet through HQ PAT.`,
  spec: {
    devices: [at('Internet', 'internet', 0, 0), at('R1', 'router', 1.2, 0.6, 'HQ'), at('R2', 'router', 3.6, 0.6, 'BRANCH'), at('SW1', 'switch', 1.2, 1.8), at('SW2', 'switch', 3.6, 1.8), at('PC1', 'pc', 0.6, 3), at('Server1', 'server', 1.8, 3), at('PC3', 'pc', 3.1, 3), at('PC4', 'pc', 4.1, 3)],
    links: [
      ['R1', 'g0/1', 'Internet', 'Ethernet0'],
      ['R1', 's0/1/0', 'R2', 's0/1/0', 'serial'],
      ['R1', 'g0/0', 'SW1', 'g0/1'],
      ['R2', 'g0/0', 'SW2', 'g0/1'],
      ['SW1', 'fa0/1', 'PC1', 'fa0'],
      ['SW1', 'fa0/2', 'Server1', 'fa0'],
      ['SW2', 'fa0/1', 'PC3', 'fa0'],
      ['SW2', 'fa0/2', 'PC4', 'fa0'],
    ],
    config: {
      R1: `hostname HQ
interface g0/0
 ip address 192.168.1.1 255.255.255.0
 no shutdown
interface s0/1/0
 ip address 10.0.0.1 255.255.255.252
 clock rate 128000
 no shutdown
interface g0/1
 ip address 203.0.113.2 255.255.255.252
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
${pat(['g0/0', 's0/1/0'], 'g0/1', '192.168.0.0 0.0.255.255')}
router ospf 1
 router-id 1.1.1.1
 network 192.168.1.0 0.0.0.255 area 0
 network 10.0.0.0 0.0.0.3 area 0
 passive-interface g0/0
 default-information originate`,
      R2: `hostname BRANCH
interface g0/0
 ip address 192.168.2.1 255.255.255.0
 ip helper-address 192.168.1.10
 no shutdown
interface s0/1/0
 ip address 10.0.0.2 255.255.255.252
 no shutdown
 exit
router ospf 1
 router-id 2.2.2.2
 network 192.168.2.0 0.0.0.255 area 0
 network 10.0.0.0 0.0.0.3 area 0
 passive-interface g0/0`,
      SW1: 'hostname SW1',
      SW2: 'hostname SW2',
    },
    hosts: { PC1: { dhcp: true }, PC3: { dhcp: true }, PC4: { dhcp: true }, Server1: { ip: '192.168.1.10', gw: '192.168.1.1', dns: '8.8.8.8' } },
    servers: {
      Server1: {
        dhcp: {
          enabled: true,
          pools: [
            { name: 'HQ', gateway: '192.168.1.1', dns: '192.168.1.10', start: '192.168.1.100', mask: '255.255.255.0', max: 100 },
            { name: 'BRANCH', gateway: '192.168.2.1', dns: '192.168.1.10', start: '192.168.2.100', mask: '255.255.255.0', max: 100 },
          ],
        },
        dns: { enabled: true, records: [{ name: 'www.corp.local', type: 'A', value: '192.168.1.10' }] },
        http: { enabled: true, page: '<h1>Corp intranet (HQ)</h1>' },
      },
    },
    dhcp: ['PC1', 'PC3', 'PC4'],
  },
  checks: [
    { kind: 'dhcp', device: 'PC1' },
    { kind: 'dhcp', device: 'PC3' },
    { kind: 'dhcp', device: 'PC4' },
    { kind: 'ospfNbr', device: 'R2', count: 1 },
    { kind: 'http', from: 'PC4', url: 'http://www.corp.local' },
    { kind: 'ping', from: 'PC3', to: '8.8.8.8' },
  ],
  challenges: [
    {
      title: 'Branch PCs get 169.254 addresses',
      ticket: 'Branch: "All PCs that were switched on this morning have no network." HQ is fine.',
      break: cfg({ R2: 'interface g0/0\n no ip helper-address' }, ['PC3', 'PC4']),
      checks: [{ kind: 'dhcp', device: 'PC3' }, { kind: 'dhcp', device: 'PC4' }],
      hint: 'The DHCP server is at HQ. How does a broadcast DHCP Discover get from the branch LAN to another subnet?',
      solution: '`ip helper-address` was removed from BRANCH G0/0, so DHCP broadcasts stayed on the branch LAN. Fix: `interface g0/0` → `ip helper-address 192.168.1.10`, then renew.',
      fix: [{ device: 'R2', commands: 'interface g0/0\n ip helper-address 192.168.1.10' }],
      fixHosts: (t) => renew(t, 'PC3', 'PC4'),
    },
    {
      title: 'Branch cannot reach HQ',
      ticket: 'Branch users have IP addresses (from yesterday) but cannot open the intranet or the Internet.',
      break: cfg({ R2: 'router ospf 1\n no network 192.168.2.0 0.0.0.255 area 0' }),
      checks: [{ kind: 'ping', from: 'PC3', to: '192.168.1.10' }, { kind: 'ping', from: 'PC4', to: '8.8.8.8' }],
      hint: 'OSPF neighbours are up. Does HQ know the route to 192.168.2.0/24? `show ip route ospf` on HQ.',
      solution: 'The branch LAN was no longer advertised into OSPF, so HQ had no return route. Fix on BRANCH: `router ospf 1` → `network 192.168.2.0 0.0.0.255 area 0`.',
      fix: [{ device: 'R2', commands: 'router ospf 1\n network 192.168.2.0 0.0.0.255 area 0' }],
    },
    {
      title: 'WAN link up but no routing',
      ticket: 'After an HQ router change the serial link shows up/up, but there is no OSPF neighbour and the branch is cut off.',
      break: cfg({ R1: 'interface s0/1/0\n ip address 10.0.0.5 255.255.255.252' }),
      checks: [{ kind: 'ospfNbr', device: 'R2', count: 1 }, { kind: 'ping', from: 'PC3', to: '192.168.1.10' }],
      hint: '`show ip interface brief` on both routers - are the serial IPs in the same /30?',
      solution: 'HQ S0/1/0 got 10.0.0.5/30 (subnet 10.0.0.4/30) while BRANCH is 10.0.0.2/30 (subnet 10.0.0.0/30). OSPF neighbours must be in the same subnet. Fix: `ip address 10.0.0.1 255.255.255.252` on HQ S0/1/0.',
      fix: [{ device: 'R1', commands: 'interface s0/1/0\n ip address 10.0.0.1 255.255.255.252' }],
    },
  ],
};

export const OFFICES: OfficeScenario[] = [small, fifty, multiFloor, guest, cctv, dualIsp, secure, branch];
export const officeById = (id: string) => OFFICES.find((o) => o.id === id);
