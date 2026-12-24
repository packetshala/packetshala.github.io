// Troubleshooting problems. Every problem is a WORKING branch network with one
// (or, in random mode, two) realistic faults injected. Completion is graded by
// the same full set of connectivity checks, so a fix that breaks something
// else does not count.
import type { HostSpec, ScenarioSpec } from '../engine/scenario';
import type { Check } from '../engine/checks';
import type { DnsType, Topology } from '../engine/types';
import type { Level, TroubleProblem } from './types';
import { at, renew } from './labs/helpers';

export const BRANCH_DIAGRAM = `  PC1 (VLAN10, DHCP)  PC2 (VLAN10, DHCP)  PC3 (VLAN20, static 192.168.20.10)
        Fa0/1              Fa0/2               Fa0/3
            \\                |                 /
             +---------- [ SW1 ] ------------+
                           | Gi0/1 (trunk)
                       Gi0/0.10 / .20
                         [ R1 ]  DHCP server for VLAN 10/20
                           | Gi0/1  10.0.12.1/30   OSPF area 0
                           | Gi0/1  10.0.12.2/30
                         [ R2 ] Gi0/2 203.0.113.2/30 --- Internet (PAT)
                           | Gi0/0  192.168.50.1/24
                         [ SW2 ] --- Server1 192.168.50.10 (DNS www.branch.local, web)`;

export const BRANCH_IPS = [
  { device: 'R1', iface: 'G0/0.10', ip: '192.168.10.1', mask: '255.255.255.0', note: 'VLAN 10 SALES gateway + DHCP' },
  { device: 'R1', iface: 'G0/0.20', ip: '192.168.20.1', mask: '255.255.255.0', note: 'VLAN 20 HR gateway + DHCP' },
  { device: 'R1', iface: 'G0/1', ip: '10.0.12.1', mask: '255.255.255.252' },
  { device: 'R2', iface: 'G0/1', ip: '10.0.12.2', mask: '255.255.255.252' },
  { device: 'R2', iface: 'G0/0', ip: '192.168.50.1', mask: '255.255.255.0' },
  { device: 'R2', iface: 'G0/2', ip: '203.0.113.2', mask: '255.255.255.252', gw: '203.0.113.1', note: 'ISP, PAT' },
  { device: 'PC3', iface: 'Fa0', ip: '192.168.20.10', mask: '255.255.255.0', gw: '192.168.20.1', note: 'DNS 192.168.50.10' },
  { device: 'Server1', iface: 'Fa0', ip: '192.168.50.10', mask: '255.255.255.0', gw: '192.168.50.1' },
];

const R1 = `hostname R1
interface g0/0
 no shutdown
interface g0/0.10
 encapsulation dot1Q 10
 ip address 192.168.10.1 255.255.255.0
interface g0/0.20
 encapsulation dot1Q 20
 ip address 192.168.20.1 255.255.255.0
interface g0/1
 ip address 10.0.12.1 255.255.255.252
 no shutdown
 exit
ip dhcp excluded-address 192.168.10.1 192.168.10.9
ip dhcp excluded-address 192.168.20.1 192.168.20.19
ip dhcp pool SALES
 network 192.168.10.0 255.255.255.0
 default-router 192.168.10.1
 dns-server 192.168.50.10
ip dhcp pool HR
 network 192.168.20.0 255.255.255.0
 default-router 192.168.20.1
 dns-server 192.168.50.10
 exit
router ospf 1
 router-id 1.1.1.1
 network 192.168.10.0 0.0.0.255 area 0
 network 192.168.20.0 0.0.0.255 area 0
 network 10.0.12.0 0.0.0.3 area 0`;

const R2 = `hostname R2
interface g0/0
 ip address 192.168.50.1 255.255.255.0
 ip nat inside
 no shutdown
interface g0/1
 ip address 10.0.12.2 255.255.255.252
 ip nat inside
 no shutdown
interface g0/2
 ip address 203.0.113.2 255.255.255.252
 ip nat outside
 no shutdown
 exit
ip route 0.0.0.0 0.0.0.0 203.0.113.1
access-list 1 permit 192.168.0.0 0.0.255.255
ip nat inside source list 1 interface g0/2 overload
router ospf 1
 router-id 2.2.2.2
 network 10.0.12.0 0.0.0.3 area 0
 network 192.168.50.0 0.0.0.255 area 0
 passive-interface g0/0
 default-information originate`;

const SW1 = `hostname SW1
vlan 10
 name SALES
vlan 20
 name HR
exit
interface range fa0/1 - 2
 switchport mode access
 switchport access vlan 10
 spanning-tree portfast
interface fa0/3
 switchport mode access
 switchport access vlan 20
 spanning-tree portfast
interface g0/1
 switchport mode trunk`;

export interface Fault {
  id: string;
  title: string;
  category: string;
  level: Level;
  /** what is touched - two faults with the same target are never combined */
  target: string;
  symptom: string;
  config?: Record<string, string>;
  hosts?: Record<string, HostSpec>;
  cables?: ScenarioSpec['cables'];
  /** DNS records of Server1 instead of the right ones */
  records?: { name: string; type: DnsType; value: string }[];
  hints: string[];
  wrong: string;
  why: string;
  fix: string;
  verify: string[];
  solution: { device: string; commands: string }[];
  solveHosts?: (t: Topology) => void;
}

export function branchSpec(faults: Fault[] = []): ScenarioSpec {
  const config: Record<string, string> = { R1, R2, SW1, SW2: 'hostname SW2' };
  const hosts: Record<string, HostSpec> = {
    PC1: { dhcp: true },
    PC2: { dhcp: true },
    PC3: { ip: '192.168.20.10', mask: '255.255.255.0', gw: '192.168.20.1', dns: '192.168.50.10' },
    Server1: { ip: '192.168.50.10', mask: '255.255.255.0', gw: '192.168.50.1', dns: '8.8.8.8' },
  };
  for (const f of faults) {
    for (const [d, c] of Object.entries(f.config || {})) config[d] += '\n' + c;
    for (const [d, h] of Object.entries(f.hosts || {})) hosts[d] = { ...hosts[d], ...h };
  }
  return {
    devices: [
      at('PC1', 'pc', 0, 3.2),
      at('PC2', 'pc', 1.1, 3.2),
      at('PC3', 'pc', 2.2, 3.2),
      at('SW1', 'switch', 1.1, 1.8),
      at('R1', 'router', 1.1, 0),
      at('R2', 'router', 3.6, 0),
      at('Internet', 'internet', 5.2, 0),
      at('SW2', 'switch', 3.6, 1.8),
      at('Server1', 'server', 4.8, 2.6),
    ],
    links: [
      ['PC1', 'fa0', 'SW1', 'fa0/1'],
      ['PC2', 'fa0', 'SW1', 'fa0/2'],
      ['PC3', 'fa0', 'SW1', 'fa0/3'],
      ['SW1', 'g0/1', 'R1', 'g0/0'],
      ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
      ['R2', 'g0/2', 'Internet', 'Ethernet0'],
      ['R2', 'g0/0', 'SW2', 'g0/1'],
      ['SW2', 'fa0/1', 'Server1', 'fa0'],
    ],
    config,
    hosts,
    servers: {
      Server1: {
        dns: { enabled: true, records: faults.find((f) => f.records)?.records?.map((r) => ({ ...r })) ?? [{ name: 'www.branch.local', type: 'A', value: '192.168.50.10' }] },
        http: { enabled: true, page: '<h1>Branch Intranet</h1><p>If you can read this, the web server is reachable.</p>' },
      },
    },
    dhcp: ['PC1', 'PC2'],
    cables: Object.assign({}, ...faults.map((f) => f.cables ?? {})),
  };
}

/** The full "is everything working?" test used for every problem */
export const BRANCH_CHECKS: Check[] = [
  { kind: 'dhcp', device: 'PC1' },
  { kind: 'dhcp', device: 'PC2' },
  { kind: 'ping', from: 'PC1', to: '192.168.20.10', label: 'PC1 (VLAN 10) -> PC3 (VLAN 20)' },
  { kind: 'ping', from: 'PC3', to: '192.168.50.10', label: 'PC3 -> Server1' },
  { kind: 'ping', from: 'PC2', to: '192.168.50.10', label: 'PC2 -> Server1' },
  { kind: 'ping', from: 'PC1', to: '8.8.8.8', label: 'PC1 -> Internet (8.8.8.8)' },
  { kind: 'dns', from: 'PC3', name: 'www.branch.local', ip: '192.168.50.10' },
  { kind: 'http', from: 'PC2', url: 'http://www.branch.local' },
  { kind: 'http', from: 'PC1', url: 'http://www.example.com' },
  { kind: 'cables', label: 'Every cable is up and runs without errors' },
];

const renewAll = (t: Topology) => renew(t, 'PC1', 'PC2');
/** what "Replace with a new cable" does */
const newCable = (a: string, b: string) => (t: Topology) => {
  for (const l of t.links) if ([l.a.device, l.b.device].includes(a) && [l.a.device, l.b.device].includes(b)) Object.assign(l, { len: undefined, fault: undefined });
  t.rev++;
};

export const FAULTS: Fault[] = [
  {
    id: 'wrong-ip',
    title: 'Wrong IP address',
    category: 'IP addressing',
    level: 'Beginner',
    target: 'PC3',
    symptom: 'HR user on PC3: "Since IT re-imaged my PC this morning I cannot reach anything - not even the server."',
    hosts: { PC3: { ip: '192.168.21.10' } },
    hints: ['Start at the user: run `ipconfig` on PC3 and compare with the IP plan.', 'Which subnet is VLAN 20? Is PC3\'s address inside it?', 'PC3 should be 192.168.20.10.'],
    wrong: 'PC3 was configured with 192.168.21.10, which is outside the VLAN 20 subnet 192.168.20.0/24.',
    why: 'A host can only talk directly to its own subnet. With 192.168.21.10/24 PC3 thinks its gateway 192.168.20.1 is on a different network, so it cannot even ARP for the gateway.',
    fix: 'Set PC3 back to **192.168.20.10 / 255.255.255.0**, gateway 192.168.20.1 (Config tab or `ipconfig 192.168.20.10 255.255.255.0 192.168.20.1`). Now the address and gateway are in the same subnet and ARP for the gateway succeeds.',
    verify: ['ipconfig (PC3)', 'ping 192.168.20.1 (PC3)', 'ping 192.168.50.10 (PC3)'],
    solution: [],
    solveHosts: (t) => {
      t.devices.PC3.interfaces[0].ip = '192.168.20.10';
      t.rev++;
    },
  },
  {
    id: 'wrong-mask',
    title: 'Wrong subnet mask',
    category: 'IP addressing',
    level: 'Beginner',
    target: 'PC3',
    symptom: 'PC3 (HR) cannot reach the server, the Internet or even its gateway 192.168.20.1. The IP address looks correct.',
    hosts: { PC3: { mask: '255.255.255.248' } },
    hints: ['Check `ipconfig` on PC3 carefully - all four fields, not just the IP.', 'Calculate the subnet of 192.168.20.10 with mask 255.255.255.248 (Subnetting Calculator). Is 192.168.20.1 inside it?'],
    wrong: 'PC3 has mask 255.255.255.248 (/29) instead of 255.255.255.0 (/24).',
    why: 'With /29, PC3 thinks its subnet is 192.168.20.8 - 192.168.20.15. Its gateway 192.168.20.1 is outside that range, so the PC has no usable gateway and cannot send anything off its tiny subnet. (Interesting: a mask that is too LARGE, like /16, often still "works" because Cisco routers answer with proxy ARP - which hides the mistake.)',
    fix: 'Set the mask to **255.255.255.0**. The gateway 192.168.20.1 is now inside PC3\'s subnet, so PC3 can ARP for it and forward remote traffic.',
    verify: ['ipconfig (PC3)', 'ping 192.168.50.10 (PC3)', 'tracert 192.168.50.10 (PC3)'],
    solution: [],
    solveHosts: (t) => {
      t.devices.PC3.interfaces[0].mask = '255.255.255.0';
      t.rev++;
    },
  },
  {
    id: 'wrong-gateway',
    title: 'Wrong default gateway',
    category: 'IP addressing',
    level: 'Beginner',
    target: 'PC3',
    symptom: 'PC3 can ping other devices in VLAN 20 but nothing in other subnets.',
    hosts: { PC3: { gw: '192.168.20.254' } },
    hints: ['Local works, remote fails: what does a host use to reach remote networks?', 'Compare PC3\'s gateway with R1\'s VLAN 20 sub-interface (`show ip interface brief` on R1).'],
    wrong: 'PC3\'s default gateway is 192.168.20.254, an address that no device owns.',
    why: 'For remote destinations the PC ARPs for its gateway. Nobody answers for .254, so every off-subnet packet is dropped at the PC.',
    fix: 'Set the gateway to **192.168.20.1** (R1 G0/0.20).',
    verify: ['ipconfig (PC3)', 'arp -a (PC3)', 'ping 192.168.50.10 (PC3)'],
    solution: [],
    solveHosts: (t) => {
      t.devices.PC3.host!.gateway = '192.168.20.1';
      t.rev++;
    },
  },
  {
    id: 'shutdown',
    title: 'Interface shut down',
    category: 'Layer 1 / interfaces',
    level: 'Beginner',
    target: 'R2-g0/0',
    symptom: 'Nobody can reach the server or open www.branch.local, but the Internet works.',
    config: { R2: 'interface g0/0\n shutdown' },
    hints: ['Look at the link lights on the canvas near R2.', 'Run `show ip interface brief` on R2. What does "administratively down" mean?'],
    wrong: 'R2 GigabitEthernet0/0 (the server LAN) was administratively shut down.',
    why: '`shutdown` disables the port. The connected route 192.168.50.0/24 disappears from R2 and OSPF, so the server subnet becomes unreachable for everybody.',
    fix: '`interface g0/0` → `no shutdown` on R2.',
    verify: ['show ip interface brief', 'show ip route', 'show interfaces g0/0'],
    solution: [{ device: 'R2', commands: 'interface g0/0\n no shutdown' }],
  },
  {
    id: 'vlan-mismatch',
    title: 'VLAN mismatch on an access port',
    category: 'Switching / VLANs',
    level: 'Intermediate',
    target: 'SW1-fa0/3',
    symptom: 'After a cable move PC3 (HR) cannot even ping its gateway 192.168.20.1. IP settings on the PC are correct.',
    config: { SW1: 'interface fa0/3\n switchport access vlan 10' },
    hints: ['The PC settings are right, so look at the switch port.', '`show vlan brief` on SW1: which VLAN is Fa0/3 in?'],
    wrong: 'SW1 Fa0/3 (PC3) is in VLAN 10 instead of VLAN 20.',
    why: 'The access VLAN decides which broadcast domain the PC is in. In VLAN 10 the ARP request for 192.168.20.1 reaches R1\'s VLAN 10 sub-interface, which does not own that address, so it never gets an answer.',
    fix: '`interface fa0/3` → `switchport access vlan 20` on SW1.',
    verify: ['show vlan brief', 'show interfaces fa0/3 switchport', 'ping 192.168.20.1 (PC3)'],
    solution: [{ device: 'SW1', commands: 'interface fa0/3\n switchport access vlan 20' }],
  },
  {
    id: 'trunk-error',
    title: 'Trunk not forming',
    category: 'Switching / trunks',
    level: 'Intermediate',
    target: 'SW1-g0/1',
    symptom: 'All users lost their network after a switch change. PCs show 169.254.x.x addresses.',
    config: { SW1: 'interface g0/1\n switchport mode access' },
    hints: ['169.254.x.x means DHCP failed. Where is the DHCP server and how do the requests get there?', '`show interfaces trunk` on SW1.'],
    wrong: 'SW1 G0/1 (uplink to R1) was changed to `switchport mode access`, so it carries only VLAN 1 untagged.',
    why: 'Router-on-a-stick needs 802.1Q tags: R1 expects frames tagged 10 or 20. VLAN 10/20 traffic never leaves SW1, so DHCP and all routing fail.',
    fix: '`interface g0/1` → `switchport mode trunk` on SW1, then renew DHCP on PC1 and PC2 (`ipconfig /renew`).',
    verify: ['show interfaces trunk', 'show interfaces g0/1 switchport', 'ipconfig /renew (PC1)'],
    solution: [{ device: 'SW1', commands: 'interface g0/1\n switchport mode trunk' }],
    solveHosts: renewAll,
  },
  {
    id: 'static-route',
    title: 'Missing static default route',
    category: 'Routing / static',
    level: 'Intermediate',
    target: 'R2-default',
    symptom: 'Internal applications work, but nobody can browse the Internet.',
    config: { R2: 'no ip route 0.0.0.0 0.0.0.0 203.0.113.1' },
    hints: ['Trace towards 8.8.8.8 from a PC - where does it stop?', '`show ip route` on R2: is there a "Gateway of last resort"?'],
    wrong: 'R2\'s static default route to the ISP (203.0.113.1) was removed.',
    why: 'R2 has no route for Internet destinations, so it drops the packets. Because `default-information originate` only advertises a default route that exists, R1 also loses its O*E2 route.',
    fix: '`ip route 0.0.0.0 0.0.0.0 203.0.113.1` on R2.',
    verify: ['show ip route (R2)', 'show ip route (R1) - O*E2 0.0.0.0/0', 'tracert 8.8.8.8 (PC1)'],
    solution: [{ device: 'R2', commands: 'ip route 0.0.0.0 0.0.0.0 203.0.113.1' }],
  },
  {
    id: 'ospf-error',
    title: 'OSPF adjacency down',
    category: 'Routing / OSPF',
    level: 'Advanced',
    target: 'R1-ospf',
    symptom: 'Branch PCs can ping each other across VLANs, but nothing at HQ (server) or on the Internet.',
    config: { R1: 'router ospf 1\n passive-interface g0/1' },
    hints: ['`show ip ospf neighbor` on R1 and R2.', '`show ip protocols` on R1 - look at the passive interfaces.'],
    wrong: 'G0/1 (the link to R2) was made passive under OSPF on R1.',
    why: 'A passive interface still advertises its network but does not send or receive Hellos, so no adjacency forms with R2. Without a neighbour, R1 learns no routes to 192.168.50.0/24 or a default route.',
    fix: '`router ospf 1` → `no passive-interface g0/1` on R1. Only LAN-facing interfaces should be passive.',
    verify: ['show ip ospf neighbor', 'show ip protocols', 'show ip route ospf'],
    solution: [{ device: 'R1', commands: 'router ospf 1\n no passive-interface g0/1' }],
  },
  {
    id: 'dhcp-failure',
    title: 'DHCP pool misconfigured',
    category: 'IP services / DHCP',
    level: 'Intermediate',
    target: 'R1-pool-sales',
    symptom: 'Sales PCs (VLAN 10) get 169.254.x.x addresses. HR (VLAN 20) is fine.',
    config: { R1: 'ip dhcp pool SALES\n network 192.168.11.0 255.255.255.0\n exit' },
    hints: ['Only VLAN 10 fails - compare the two DHCP pools: `show running-config | section dhcp`.', 'A router picks the pool whose network matches the interface the request arrived on.'],
    wrong: 'The SALES pool network was changed to 192.168.11.0/24, which does not match R1 G0/0.10 (192.168.10.1/24).',
    why: 'When a DHCP Discover arrives on G0/0.10, R1 looks for a pool in 192.168.10.0/24. None matches, so the request is ignored and the PCs fall back to APIPA.',
    fix: '`ip dhcp pool SALES` → `network 192.168.10.0 255.255.255.0` on R1, then `ipconfig /renew` on PC1 and PC2.',
    verify: ['show ip dhcp pool', 'show ip dhcp binding', 'ipconfig /renew (PC1)'],
    solution: [{ device: 'R1', commands: 'ip dhcp pool SALES\n network 192.168.10.0 255.255.255.0\n exit' }],
    solveHosts: renewAll,
  },
  {
    id: 'dns-failure',
    title: 'DNS server wrong',
    category: 'IP services / DNS',
    level: 'Intermediate',
    target: 'R1-pool-dns',
    symptom: 'Sales users: "The intranet and Internet sites don\'t open, but `ping 192.168.50.10` works!" HR (static PC3) is fine.',
    config: { R1: 'ip dhcp pool SALES\n dns-server 192.168.50.100\n exit' },
    hints: ['Ping by IP works but names fail: which service turns names into IPs?', 'Run `ipconfig /all` on PC1 - which DNS server did it get from DHCP?'],
    wrong: 'The SALES DHCP pool hands out DNS server 192.168.50.100 instead of 192.168.50.10.',
    why: 'PCs send their DNS queries to a server that does not exist, so every name lookup times out. IP connectivity itself is fine.',
    fix: '`ip dhcp pool SALES` → `dns-server 192.168.50.10` on R1, then renew DHCP on the Sales PCs so they learn the new DNS server.',
    verify: ['ipconfig /all (PC1)', 'nslookup www.branch.local (PC1)', 'show running-config | section dhcp'],
    solution: [{ device: 'R1', commands: 'ip dhcp pool SALES\n dns-server 192.168.50.10\n exit' }],
    solveHosts: renewAll,
  },
  {
    id: 'acl-blocking',
    title: 'ACL blocking web traffic',
    category: 'Security / ACL',
    level: 'Advanced',
    target: 'R2-acl',
    symptom: 'Everybody can ping the server, but the intranet web site does not load.',
    config: { R2: 'access-list 110 deny tcp any host 192.168.50.10 eq 80\naccess-list 110 permit ip any any\ninterface g0/0\n ip access-group 110 out' },
    hints: ['Ping works but HTTP fails - what can filter specific protocols/ports?', '`show access-lists` and `show ip interface g0/0` on R2 (look for hit counts).'],
    wrong: 'Extended ACL 110 on R2 G0/0 (outbound) denies TCP port 80 to the server.',
    why: 'ACLs are processed top-down; the first line matches web traffic to 192.168.50.10 and drops it. ICMP still matches `permit ip any any`, which is why ping works.',
    fix: 'Remove the filter: `interface g0/0` → `no ip access-group 110 out` (and optionally `no access-list 110`). If the ACL is needed for other reasons, permit www (port 80) before the deny.',
    verify: ['show access-lists', 'show ip interface g0/0', 'Web Browser on PC2: http://www.branch.local'],
    solution: [{ device: 'R2', commands: 'interface g0/0\n no ip access-group 110 out' }],
  },
  {
    id: 'nat-misconfig',
    title: 'NAT not translating',
    category: 'IP services / NAT',
    level: 'Advanced',
    target: 'R2-nat',
    symptom: 'Branch users cannot reach the Internet, but the server at HQ can.',
    config: { R2: 'interface g0/1\n no ip nat inside' },
    hints: ['A traceroute to 8.8.8.8 reaches R2 - so routing is fine. What must happen to private addresses before they go to the ISP?', '`show ip nat translations` and `show running-config` on R2: which interfaces are inside/outside?'],
    wrong: 'R2 G0/1 (towards the branch) lost `ip nat inside`.',
    why: 'PAT only translates packets that arrive on an inside interface and leave an outside interface. Branch traffic arrives on G0/1, so it leaves untranslated with a private source address and the ISP drops it. Server traffic arrives on G0/0 (still inside), so it works.',
    fix: '`interface g0/1` → `ip nat inside` on R2.',
    verify: ['show ip nat translations', 'show ip nat statistics', 'ping 8.8.8.8 (PC1)'],
    solution: [{ device: 'R2', commands: 'interface g0/1\n ip nat inside' }],
  },
  {
    id: 'duplex-mismatch',
    title: 'Slow uplink with lost pings',
    category: 'Layer 1 / interfaces',
    level: 'Intermediate',
    target: 'SW1-g0/1',
    symptom: 'Everything opens, but slowly. "Some pings are lost and big downloads stop." It started after someone optimised the port settings on SW1.',
    config: { SW1: 'interface g0/1\n speed 100\n duplex full' },
    hints: ['Nothing is down, so look for errors: `ping -n 20 192.168.20.1` on PC1 and count the lost replies.', 'SW1: `show interfaces g0/1`. R1: `show interfaces g0/0`. Compare the duplex on both sides, and read the CRC and collision counters.', 'What does a port with autonegotiation do when the other side does not negotiate?'],
    wrong: 'SW1 G0/1 has fixed values (`speed 100`, `duplex full`), and R1 G0/0 is on auto. That is a duplex mismatch: SW1 runs full duplex, R1 half duplex.',
    why: 'A port with fixed speed and duplex stops negotiating. The auto side can still measure the speed, but not the duplex, so it takes half duplex. The full side sends whenever it wants, the half side sees collisions: late collisions on R1, CRC errors on SW1, and lost frames. The link itself stays up.',
    fix: 'Put SW1 G0/1 back on auto: `interface g0/1` → `speed auto` → `duplex auto`. (The same fixed values on both sides also work, but auto is the better choice.)',
    verify: ['show interfaces status (SW1)', 'show interfaces g0/0 (R1)', 'show logging (the CDP message is gone)', 'clear counters, then ping again', 'show interfaces counters errors (SW1)'],
    solution: [{ device: 'SW1', commands: 'interface g0/1\n speed auto\n duplex auto' }],
  },
  {
    id: 'speed-mismatch',
    title: 'Speed mismatch on the WAN link',
    category: 'Layer 1 / interfaces',
    level: 'Intermediate',
    target: 'R1-R2-speed',
    symptom: 'The branch is cut off from the server and the Internet since last night\'s change window. VLAN 10 and VLAN 20 still reach each other.',
    config: { R1: 'interface g0/1\n speed 100', R2: 'interface g0/1\n speed 1000' },
    hints: ['`show ip interface brief` on R1: what is the state of G0/1? Nobody typed shutdown.', '`show running-config interface g0/1` on both routers.'],
    wrong: 'R1 G0/1 is fixed to 100 Mb/s and R2 G0/1 to 1000 Mb/s.',
    why: 'Two ports with different speeds do not understand each other\'s signal, so the link stays down on both sides (down/down). This is different from a duplex mismatch, where the link is up but has errors.',
    fix: '`speed auto` on G0/1 of both routers.',
    verify: ['show ip interface brief', 'show interfaces g0/1', 'show ip ospf neighbor'],
    solution: [
      { device: 'R1', commands: 'interface g0/1\n speed auto' },
      { device: 'R2', commands: 'interface g0/1\n speed auto' },
    ],
  },
  {
    id: 'broken-cable',
    title: 'Broken cable',
    category: 'Layer 1 / cabling',
    level: 'Beginner',
    target: 'cable-R2-SW2',
    symptom: 'The server is unreachable for everybody since the rack was moved. The Internet works.',
    cables: { 'R2-SW2': { len: 30, fault: 'broken' } },
    hints: ['`show ip interface brief` on R2: is G0/0 "administratively down" or "down"? What is the difference?', 'SW2: `test cable-diagnostics tdr interface g0/1`, then `show cable-diagnostics tdr interface g0/1`.'],
    wrong: 'The cable between R2 G0/0 and SW2 G0/1 is broken.',
    why: '"administratively down" means somebody typed shutdown. "down / down" without shutdown means there is no signal: a broken or missing cable, or the other side is off. The TDR test measures where the wire ends.',
    fix: 'Click the cable between R2 and SW2 on the canvas and press **Replace with a new cable**.',
    verify: ['show ip interface brief (R2)', 'show interfaces status (SW2)', 'ping 192.168.50.10 (PC1)'],
    solution: [],
    solveHosts: newCable('R2', 'SW2'),
  },
  {
    id: 'long-cable',
    title: 'Errors on one PC',
    category: 'Layer 1 / cabling',
    level: 'Intermediate',
    target: 'cable-PC3',
    symptom: 'PC3 was moved to a room at the far end of the building. Since then its connection drops for moments and files arrive slowly. The other PCs are fine.',
    cables: { 'PC3-SW1': { len: 135 } },
    hints: ['`ping -n 20 192.168.20.1` on PC3. How many replies are missing?', 'SW1: `show interfaces counters errors` and `show interfaces fa0/3`. Is the duplex the same on both sides?', '`show cable-diagnostics tdr interface fa0/3` (run the test first) shows the length.'],
    wrong: 'The copper cable from PC3 to SW1 is 135 m long.',
    why: 'Copper Ethernet is made for 100 m. On a longer cable the signal is too weak, so some frames arrive damaged. The switch sees a wrong FCS (CRC error) and drops the frame. Speed and duplex are correct, only the counters show the problem.',
    fix: 'Use a shorter way: click the cable and press **Replace with a new cable**. In a real building you put a switch in between, or use fibre for the long part.',
    verify: ['show interfaces counters errors (SW1)', 'show cable-diagnostics tdr interface fa0/3 (SW1)', 'ping -n 20 192.168.20.1 (PC3)'],
    solution: [],
    solveHosts: newCable('PC3', 'SW1'),
  },
  {
    id: 'dns-record',
    title: 'Wrong DNS record',
    category: 'IP services / DNS',
    level: 'Intermediate',
    target: 'Server1-dns',
    symptom: '"The intranet www.branch.local does not open, but every other web site works." It is the same on all PCs.',
    records: [{ name: 'www.branch.local', type: 'A', value: '192.168.50.110' }],
    hints: ['Names on the Internet work, so the DNS server answers. Which answer does it give for the intranet? `nslookup www.branch.local`.', 'Compare the address with `ping 192.168.50.10` and with the IP plan.'],
    wrong: 'The A record www.branch.local on Server1 points to 192.168.50.110. The web server is 192.168.50.10.',
    why: 'DNS works, but it gives the wrong answer. The browser opens a connection to an address that nobody owns, so it times out.',
    fix: 'Server1 → Services → DNS: delete the wrong record and add **A** www.branch.local → 192.168.50.10. Real PCs keep the old answer for a while: `ipconfig /flushdns` clears it.',
    verify: ['nslookup www.branch.local (PC1)', 'Web Browser: http://www.branch.local'],
    solution: [],
    solveHosts: (t) => {
      t.devices.Server1.services!.dns.records = [{ name: 'www.branch.local', type: 'A', value: '192.168.50.10' }];
      t.rev++;
    },
  },
  {
    id: 'dhcp-exhausted',
    title: 'No address left in the pool',
    category: 'IP services / DHCP',
    level: 'Intermediate',
    target: 'R1-pool-sales',
    symptom: 'Sales PCs get 169.254.x.x since the address plan was "cleaned up". HR is fine.',
    config: { R1: 'ip dhcp excluded-address 192.168.10.10 192.168.10.254' },
    hints: ['The pool and its network are correct this time. `show running-config | section dhcp` on R1: read every line.', 'How many addresses of 192.168.10.0/24 are left when all excluded ranges are taken away?'],
    wrong: 'R1 excludes 192.168.10.1 - .9 and also 192.168.10.10 - .254. Nothing is left to hand out.',
    why: 'An excluded range is never given to a client. With both ranges the whole subnet is excluded, so R1 gets the Discover but has no address to offer.',
    fix: '`no ip dhcp excluded-address 192.168.10.10 192.168.10.254` on R1, then `ipconfig /renew` on the Sales PCs.',
    verify: ['show running-config | section dhcp', 'show ip dhcp pool', 'ipconfig /renew (PC1)'],
    solution: [{ device: 'R1', commands: 'no ip dhcp excluded-address 192.168.10.10 192.168.10.254' }],
    solveHosts: renewAll,
  },
  {
    id: 'ospf-timers',
    title: 'OSPF timers do not match',
    category: 'Routing / OSPF',
    level: 'Advanced',
    target: 'R1-ospf',
    symptom: 'The branch lost the server and the Internet after an "OSPF tuning". R1 can still ping 10.0.12.2.',
    config: { R1: 'interface g0/1\n ip ospf hello-interval 5' },
    hints: ['R1 reaches 10.0.12.2, so layer 1 to 3 on the link are fine. `show ip ospf neighbor`?', '`show ip ospf interface g0/1` on R1 and on R2: compare area, network type, Hello and Dead.'],
    wrong: 'R1 G0/1 sends a Hello every 5 seconds, R2 every 10 seconds.',
    why: 'Two OSPF routers become neighbours only when area, subnet, Hello and Dead timers, and authentication are the same. With different timers each router ignores the Hello of the other one. No neighbour, no routes.',
    fix: '`interface g0/1` → `no ip ospf hello-interval` on R1 (back to 10 seconds).',
    verify: ['show ip ospf interface g0/1', 'show ip ospf neighbor', 'show ip route ospf'],
    solution: [{ device: 'R1', commands: 'interface g0/1\n no ip ospf hello-interval' }],
  },
  {
    id: 'ospf-auth',
    title: 'OSPF: the keys do not match',
    category: 'Routing / OSPF',
    level: 'Advanced',
    target: 'R1-ospf',
    symptom: 'Last night OSPF was protected with a password on R1 and R2. Since then the branch has no server and no Internet.',
    config: { R1: 'interface g0/1\n ip ospf authentication message-digest\n ip ospf message-digest-key 1 md5 Branch77', R2: 'interface g0/1\n ip ospf authentication message-digest\n ip ospf message-digest-key 1 md5 branch77' },
    hints: ['`show ip ospf neighbor` on R1 is empty, but R1 can ping 10.0.12.2.', '`show ip ospf interface g0/1` on both routers: both use message digest. Compare the keys in `show running-config interface g0/1`, letter by letter.'],
    wrong: 'R1 has the key **Branch77**, R2 has **branch77**.',
    why: 'Keys are case sensitive. Each router calculates a checksum with its own key. The checksum of the other side does not fit, so the Hello packets are thrown away and no neighbour appears.',
    fix: 'The same key on both routers, for example on R2: `interface g0/1` → `ip ospf message-digest-key 1 md5 Branch77`.',
    verify: ['show ip ospf interface g0/1', 'show ip ospf neighbor', 'show ip route ospf'],
    solution: [{ device: 'R2', commands: 'interface g0/1\n no ip ospf message-digest-key 1\n ip ospf message-digest-key 1 md5 Branch77' }],
  },
];

// ---------------------------------------------------------------------------
// IPv6 tickets: a second, small network
// ---------------------------------------------------------------------------
export const V6_DIAGRAM = `  PC1 (SLAAC)                                        PC2 2001:DB8:2::10/64
      |                                                   |
   [ SW1 ] -- G0/0 [ R1 ] G0/1 ---------- G0/1 [ R2 ] G0/0 -- [ SW2 ]
  2001:DB8:1::/64       2001:DB8:12::/64            2001:DB8:2::/64`;
export const V6_IPS = [
  { device: 'R1', iface: 'G0/0', ip: '2001:DB8:1::1/64', mask: '-', note: 'gateway of LAN 1' },
  { device: 'R1', iface: 'G0/1', ip: '2001:DB8:12::1/64', mask: '-' },
  { device: 'R2', iface: 'G0/1', ip: '2001:DB8:12::2/64', mask: '-' },
  { device: 'R2', iface: 'G0/0', ip: '2001:DB8:2::1/64', mask: '-', note: 'gateway of LAN 2' },
  { device: 'PC1', iface: 'Fa0', ip: 'automatic (SLAAC)', mask: '-' },
  { device: 'PC2', iface: 'Fa0', ip: '2001:DB8:2::10/64', mask: '-', gw: '2001:DB8:2::1' },
];
export function v6Spec(faults: Fault[] = []): ScenarioSpec {
  const config: Record<string, string> = {
    R1: 'hostname R1\nipv6 unicast-routing\ninterface g0/0\n ipv6 address 2001:db8:1::1/64\n no shutdown\ninterface g0/1\n ipv6 address 2001:db8:12::1/64\n no shutdown\nexit\nipv6 route 2001:db8:2::/64 2001:db8:12::2',
    R2: 'hostname R2\nipv6 unicast-routing\ninterface g0/0\n ipv6 address 2001:db8:2::1/64\n no shutdown\ninterface g0/1\n ipv6 address 2001:db8:12::2/64\n no shutdown\nexit\nipv6 route 2001:db8:1::/64 2001:db8:12::1',
    SW1: 'hostname SW1',
    SW2: 'hostname SW2',
  };
  const hosts: Record<string, HostSpec> = { PC1: { ipv6: 'auto' }, PC2: { ipv6: '2001:DB8:2::10/64', gw6: '2001:DB8:2::1' } };
  for (const f of faults) {
    for (const [d, c] of Object.entries(f.config || {})) config[d] += '\n' + c;
    for (const [d, h] of Object.entries(f.hosts || {})) hosts[d] = { ...hosts[d], ...h };
  }
  return {
    devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1, 1), at('R1', 'router', 2, 1), at('R2', 'router', 3.4, 1), at('SW2', 'switch', 4.4, 1), at('PC2', 'pc', 5.4, 1)],
    links: [
      ['PC1', 'fa0', 'SW1', 'fa0/1'],
      ['SW1', 'g0/1', 'R1', 'g0/0'],
      ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
      ['R2', 'g0/0', 'SW2', 'g0/1'],
      ['PC2', 'fa0', 'SW2', 'fa0/1'],
    ],
    config,
    hosts,
  };
}
export const V6_CHECKS: Check[] = [
  { kind: 'ip6', device: 'PC1', prefix: '2001:db8:1::/64', label: 'PC1 has an address from 2001:DB8:1::/64' },
  { kind: 'ping', from: 'PC1', to: '2001:db8:1::1', label: 'PC1 reaches its gateway' },
  { kind: 'ping', from: 'PC2', to: '2001:db8:2::1', label: 'PC2 reaches its gateway' },
  { kind: 'ping', from: 'R1', to: '2001:db8:12::2', label: 'R1 reaches R2' },
  { kind: 'ping', from: 'PC1', to: '2001:db8:2::10', label: 'PC1 -> PC2 over IPv6' },
];

export const FAULTS6: Fault[] = [
  {
    id: 'v6-routing-off',
    title: 'IPv6: the PC gets no address',
    category: 'IPv6',
    level: 'Beginner',
    target: 'R1-v6',
    symptom: 'PC1 only has an address that starts with FE80. PC2 cannot reach LAN 1 either.',
    config: { R1: 'no ipv6 unicast-routing' },
    hints: ['Which message tells a PC the prefix of its LAN, and which device sends it?', '`show running-config | include ipv6` on R1 and R2: which line is missing on one of them?'],
    wrong: '`ipv6 unicast-routing` is missing on R1.',
    why: 'Without this command the router keeps its own IPv6 addresses, but it does not forward IPv6 packets and sends no router advertisements. PC1 then builds only its link-local address (FE80::/10), which works only on its own LAN.',
    fix: '`ipv6 unicast-routing` in global configuration mode on R1.',
    verify: ['show ipv6 interface g0/0', 'ipconfig (PC1)', 'show ipv6 route'],
    solution: [{ device: 'R1', commands: 'ipv6 unicast-routing' }],
  },
  {
    id: 'v6-prefix-length',
    title: 'IPv6: SLAAC and the prefix length',
    category: 'IPv6',
    level: 'Intermediate',
    target: 'R1-v6',
    symptom: 'R1 has an address on LAN 1 and IPv6 routing is on. PC1 still gets no global address.',
    config: { R1: 'interface g0/0\n no ipv6 address 2001:db8:1::1/64\n ipv6 address 2001:db8:1::1/80' },
    hints: ['`show ipv6 interface brief` on R1 shows the address, but not everything. Try `show ipv6 interface g0/0`: what is the subnet?', 'SLAAC takes the prefix from the router and adds 64 bits of its own. How long may the prefix be?'],
    wrong: 'R1 G0/0 has 2001:DB8:1::1/80 instead of /64.',
    why: 'With SLAAC the PC makes the last 64 bits itself (EUI-64 or random). 80 + 64 bits is more than 128, so the PC cannot use a /80 prefix and stays without a global address.',
    fix: '`interface g0/0` → `no ipv6 address 2001:db8:1::1/80` → `ipv6 address 2001:db8:1::1/64` on R1.',
    verify: ['show ipv6 interface g0/0', 'ipconfig (PC1)'],
    solution: [{ device: 'R1', commands: 'interface g0/0\n no ipv6 address 2001:db8:1::1/80\n ipv6 address 2001:db8:1::1/64' }],
  },
  {
    id: 'v6-next-hop',
    title: 'IPv6: static route with a wrong next hop',
    category: 'IPv6',
    level: 'Intermediate',
    target: 'R2-v6-route',
    symptom: 'Every PC reaches its own gateway, but PC1 and PC2 do not reach each other. R1 has the right route to LAN 2.',
    config: { R2: 'no ipv6 route 2001:db8:1::/64 2001:db8:12::1\nipv6 route 2001:db8:1::/64 2001:db8:12::11' },
    hints: ['The request needs a way there, the reply needs a way back. Check the routes of both routers.', '`show ipv6 route static` on R2 and `ping 2001:db8:12::11`.'],
    wrong: 'The static route on R2 points to 2001:DB8:12::11. R1 is 2001:DB8:12::1.',
    why: 'The echo request from PC1 arrives at PC2. The reply goes to R2, which looks for the neighbour 2001:DB8:12::11. Nobody answers the neighbour solicitation, so R2 drops the reply. Ping needs both directions.',
    fix: 'R2: `no ipv6 route 2001:db8:1::/64 2001:db8:12::11`, then `ipv6 route 2001:db8:1::/64 2001:db8:12::1`.',
    verify: ['show ipv6 route static (R2)', 'show ipv6 neighbors (R2)', 'ping 2001:db8:2::10 (PC1)'],
    solution: [{ device: 'R2', commands: 'no ipv6 route 2001:db8:1::/64 2001:db8:12::11\nipv6 route 2001:db8:1::/64 2001:db8:12::1' }],
  },
  {
    id: 'v6-wrong-address',
    title: 'IPv6: typing mistake in an address',
    category: 'IPv6',
    level: 'Beginner',
    target: 'PC2-v6',
    symptom: 'PC2 was set up by hand. It cannot even reach its own gateway.',
    hosts: { PC2: { ipv6: '2001:DB8:20::10/64' } },
    hints: ['Write the address of PC2 and of R2 G0/0 without shortening, group by group.', 'Which four groups must be the same on one LAN?'],
    wrong: 'PC2 has 2001:DB8:**20**::10/64. The LAN is 2001:DB8:**2**::/64.',
    why: '2001:DB8:2::/64 means 2001:0DB8:0002:0000, and 2001:DB8:20::/64 means 2001:0DB8:0020:0000. Zeros are left out only at the front of a group, never at the end. So these are two different networks.',
    fix: 'PC2 → Config → IPv6 Static: **2001:DB8:2::10/64**, gateway 2001:DB8:2::1.',
    verify: ['ipconfig (PC2)', 'ping 2001:db8:2::1 (PC2)'],
    solution: [],
    solveHosts: (t) => {
      t.devices.PC2.host!.ipv6 = '2001:DB8:2::10/64';
      t.rev++;
    },
  },
];

// ---------------------------------------------------------------------------
// Office tickets: IP phones, e-mail and a hub
// ---------------------------------------------------------------------------
const M24 = '255.255.255.0';
export const OFFICE_DIAGRAM = `PC1--Phone1 (101)---Fa0/1--+
PC2--Phone2 (102)---Fa0/2--+
PC3, PC4--[Hub1]----Fa0/3--[SW1]
Mail-Server---------Fa0/10-+  | G0/1
                              | G0/0
Partner-Server--[SW2]--G0/1--[R1]
Partner-PC--------+

VLAN 10  PCs and server  192.168.10.0/24
VLAN 20  phones          192.168.20.0/24
Partner company          192.168.30.0/24`;
export const OFFICE_IPS = [
  { device: 'R1', iface: 'G0/0.10', ip: '192.168.10.1', mask: M24, note: 'gateway of the PCs, DHCP' },
  { device: 'R1', iface: 'G0/0.20', ip: '192.168.20.1', mask: M24, note: 'call manager, DHCP with option 150' },
  { device: 'R1', iface: 'G0/1', ip: '192.168.30.1', mask: M24, note: 'gateway of the partner company' },
  { device: 'Mail-Server', iface: 'Fa0', ip: '192.168.10.10', mask: M24, gw: '192.168.10.1', note: 'mail.shop.local, DNS server for all' },
  { device: 'Partner-Server', iface: 'Fa0', ip: '192.168.30.10', mask: M24, gw: '192.168.30.1', note: 'mail.partner.local' },
  { device: 'PC1, PC2', iface: 'Fa0', ip: 'DHCP', mask: M24, note: 'asha@shop.local, ravi@shop.local' },
  { device: 'PC3, PC4', iface: 'Fa0', ip: '192.168.10.13, .14', mask: M24, gw: '192.168.10.1' },
  { device: 'Partner-PC', iface: 'Fa0', ip: '192.168.30.11', mask: M24, gw: '192.168.30.1', note: 'sam@partner.local' },
];
const OFFICE_DNS: { name: string; type: DnsType; value: string }[] = [
  { name: 'mail.shop.local', type: 'A', value: '192.168.10.10' },
  { name: 'mail.partner.local', type: 'A', value: '192.168.30.10' },
  { name: 'shop.local', type: 'MX', value: '10 mail.shop.local' },
  { name: 'partner.local', type: 'MX', value: '10 mail.partner.local' },
];
const person = (name: string, domain: string) => {
  const user = name.toLowerCase();
  return { name, email: `${user}@${domain}`, incoming: `mail.${domain}`, outgoing: `mail.${domain}`, user, password: `${user}123` };
};
export function officeSpec(faults: Fault[] = []): ScenarioSpec {
  const config: Record<string, string> = {
    R1: `hostname R1
interface g0/0
 no shutdown
interface g0/0.10
 encapsulation dot1q 10
 ip address 192.168.10.1 ${M24}
interface g0/0.20
 encapsulation dot1q 20
 ip address 192.168.20.1 ${M24}
interface g0/1
 ip address 192.168.30.1 ${M24}
 no shutdown
exit
ip dhcp excluded-address 192.168.10.1 192.168.10.20
ip dhcp excluded-address 192.168.20.1 192.168.20.9
ip dhcp pool DATA
 network 192.168.10.0 ${M24}
 default-router 192.168.10.1
 dns-server 192.168.10.10
ip dhcp pool VOICE
 network 192.168.20.0 ${M24}
 default-router 192.168.20.1
 option 150 ip 192.168.20.1
exit
telephony-service
 max-ephones 5
 max-dn 5
 ip source-address 192.168.20.1 port 2000
 auto assign 1 to 5
exit
ephone-dn 1
 number 101
 name Asha
ephone-dn 2
 number 102
 name Ravi
exit`,
    SW1: `hostname SW1
vlan 10
 name DATA
vlan 20
 name VOICE
exit
interface range fa0/1 - 3
 switchport mode access
 switchport access vlan 10
interface range fa0/1 - 2
 switchport voice vlan 20
interface fa0/10
 switchport mode access
 switchport access vlan 10
interface g0/1
 switchport mode trunk
exit`,
    SW2: 'hostname SW2',
  };
  for (const f of faults) for (const [d, c] of Object.entries(f.config || {})) config[d] += '\n' + c;
  return {
    devices: [
      at('Phone1', 'ipphone', 0, 2.7),
      at('Phone2', 'ipphone', 1.2, 2.7),
      at('PC1', 'pc', 0, 4),
      at('PC2', 'pc', 1.2, 4),
      at('Hub1', 'hub', 2.8, 2.7),
      at('PC3', 'pc', 2.3, 4),
      at('PC4', 'pc', 3.5, 4),
      at('SW1', 'switch', 1.8, 1.5),
      at('SRV1', 'server', 3.8, 1.5, 'Mail-Server'),
      at('R1', 'router', 1.8, 0),
      at('SW2', 'switch', 3.8, 0),
      at('SRV2', 'server', 5.4, 0, 'Partner-Server'),
      at('PC5', 'pc', 5.4, 1.4, 'Partner-PC'),
    ],
    links: [
      ['Phone1', 'Switch', 'SW1', 'fa0/1'],
      ['Phone2', 'Switch', 'SW1', 'fa0/2'],
      ['PC1', 'fa0', 'Phone1', 'PC'],
      ['PC2', 'fa0', 'Phone2', 'PC'],
      ['Hub1', 'Port8', 'SW1', 'fa0/3'],
      ['PC3', 'fa0', 'Hub1', 'Port1'],
      ['PC4', 'fa0', 'Hub1', 'Port2'],
      ['SRV1', 'fa0', 'SW1', 'fa0/10'],
      ['SW1', 'g0/1', 'R1', 'g0/0'],
      ['R1', 'g0/1', 'SW2', 'g0/1'],
      ['SRV2', 'fa0', 'SW2', 'fa0/1'],
      ['PC5', 'fa0', 'SW2', 'fa0/2'],
    ],
    config,
    hosts: {
      PC1: { dhcp: true },
      PC2: { dhcp: true },
      PC3: { ip: '192.168.10.13', gw: '192.168.10.1', dns: '192.168.10.10' },
      PC4: { ip: '192.168.10.14', gw: '192.168.10.1', dns: '192.168.10.10' },
      PC5: { ip: '192.168.30.11', gw: '192.168.30.1', dns: '192.168.10.10' },
      SRV1: { ip: '192.168.10.10', gw: '192.168.10.1', dns: '192.168.10.10' },
      SRV2: { ip: '192.168.30.10', gw: '192.168.30.1', dns: '192.168.10.10' },
    },
    servers: {
      SRV1: {
        dns: { enabled: true, records: (faults.find((f) => f.records)?.records ?? OFFICE_DNS).map((r) => ({ ...r })) },
        mail: { enabled: true, domain: 'shop.local', users: [{ name: 'asha', password: 'asha123' }, { name: 'ravi', password: 'ravi123' }], boxes: {} },
      },
      SRV2: { mail: { enabled: true, domain: 'partner.local', users: [{ name: 'sam', password: 'sam123' }], boxes: {} } },
    },
    mail: { PC1: person('Asha', 'shop.local'), PC2: person('Ravi', 'shop.local'), PC5: person('Sam', 'partner.local') },
    dhcp: ['PC1', 'PC2'],
  };
}
export const OFFICE_CHECKS: Check[] = [
  { kind: 'dhcp', device: 'PC1', label: 'PC1 gets an address from DHCP' },
  { kind: 'dhcp', device: 'PC2', label: 'PC2 gets an address from DHCP' },
  { kind: 'phone', device: 'Phone1' },
  { kind: 'phone', device: 'Phone2' },
  { kind: 'call', from: 'Phone1', number: '102', label: 'Asha (101) calls Ravi (102)' },
  { kind: 'mail', from: 'PC1', to: 'PC2', label: 'Asha writes an e-mail to Ravi' },
  { kind: 'mail', from: 'PC1', to: 'PC5', label: 'Asha writes an e-mail to Sam at the partner company' },
  { kind: 'mail', from: 'PC5', to: 'PC1', label: 'Sam answers Asha' },
  { kind: 'ping', from: 'PC3', to: '192.168.10.10', label: 'PC3 reaches the Mail-Server' },
  { kind: 'ping', from: 'PC4', to: '192.168.10.1', label: 'PC4 reaches its gateway' },
  { kind: 'cables', label: 'Every link runs without errors' },
];

export const FAULTS_OFFICE: Fault[] = [
  {
    id: 'voice-option150',
    title: 'IP phones without a number',
    category: 'IP phones',
    level: 'Intermediate',
    target: 'R1-voice-pool',
    symptom: 'After a change on the DHCP server no phone shows a number. The PCs work, and the phones have an IP address.',
    config: { R1: 'ip dhcp pool VOICE\n no option 150\nexit' },
    hints: ['The phones have power, the right VLAN and an address. What is the next thing a phone needs to know? Click a phone and read its display.', 'Compare the two pools: `show running-config | section dhcp` on R1. Which line tells a phone where its call manager is?'],
    wrong: 'The pool VOICE on R1 has no `option 150`.',
    why: 'With DHCP option 150 a phone learns the address of the call manager. Without it the phone has an address and a gateway, but it does not know where to load its file and where to register. PCs do not need this option, so they work.',
    fix: 'R1: `ip dhcp pool VOICE` → `option 150 ip 192.168.20.1`.',
    verify: ['show running-config | section dhcp (R1)', 'show ephone (R1)', 'show telephony-service (R1)'],
    solution: [{ device: 'R1', commands: 'ip dhcp pool VOICE\n option 150 ip 192.168.20.1' }],
  },
  {
    id: 'voice-vlan',
    title: 'Only one of two phones works',
    category: 'IP phones',
    level: 'Beginner',
    target: 'SW1-fa0/2',
    symptom: 'Asha has a new phone with the number 101. The phone of Ravi on the next port has no number, but the PC behind it works.',
    config: { SW1: 'interface fa0/2\n no switchport voice vlan\nexit' },
    hints: ['One phone works, so the call manager and its pool are fine. What is different between the two switch ports?', '`show interfaces fa0/1 switchport` and `show interfaces fa0/2 switchport` on SW1. Which address does the phone have? (`show ip dhcp binding` on R1)'],
    wrong: 'SW1 Fa0/2 has no `switchport voice vlan 20`.',
    why: 'The switch tells a phone its voice VLAN with CDP. Without the line the phone sends its frames untagged, so it lands in the data VLAN 10 and gets an address from the pool DATA. This pool has no option 150. The PC uses VLAN 10 anyway, so it works.',
    fix: 'SW1: `interface fa0/2` → `switchport voice vlan 20`.',
    verify: ['show interfaces fa0/2 switchport (SW1)', 'show ip dhcp binding (R1)', 'show ephone (R1)'],
    solution: [{ device: 'SW1', commands: 'interface fa0/2\n switchport voice vlan 20' }],
  },
  {
    id: 'mail-mx',
    title: 'E-mails to the partner company come back',
    category: 'E-mail',
    level: 'Intermediate',
    target: 'DNS-mx',
    symptom: 'Asha and Ravi can write to each other. Every e-mail to sam@partner.local comes back with error 550. The Partner-Server answers to ping.',
    records: OFFICE_DNS.map((r) => (r.name === 'partner.local' ? { ...r, value: '10 mail.shop.local' } : r)),
    hints: ['Read the whole error message in the e-mail program of PC1: which server refuses the mail?', 'How does a mail server find the server of another domain? `nslookup -type=mx partner.local` and `nslookup -type=mx shop.local` on PC1.'],
    wrong: 'The MX record of partner.local points to `mail.shop.local`, the own server.',
    why: 'The MX record says which server takes the mail for a domain. The Mail-Server asks for the MX of partner.local, gets its own name and delivers the mail to itself. It only knows users of shop.local and refuses the mail with 550. Ping cannot show this, because the network is fine.',
    fix: 'Mail-Server → Services → DNS: delete the wrong MX record and add **MX** partner.local → `10 mail.partner.local`.',
    verify: ['nslookup -type=mx partner.local (PC1)', 'nslookup mail.partner.local (PC1)', 'telnet mail.partner.local 25 (PC1)'],
    solution: [],
    solveHosts: (t) => {
      t.devices.SRV1.services!.dns.records = OFFICE_DNS.map((r) => ({ ...r }));
      t.rev++;
    },
  },
  {
    id: 'hub-duplex',
    title: 'The slow corner of the office',
    category: 'Switching',
    level: 'Intermediate',
    target: 'SW1-fa0/3',
    symptom: 'PC3 and PC4 are connected to an old hub. Ping works, but copying a file takes for ever. All other PCs are fast.',
    config: { SW1: 'interface fa0/3\n speed 100\n duplex full\nexit' },
    hints: ['Ping is small and sends one packet at a time, so it hides this fault. Look at the counters: `show interfaces fa0/3` on SW1.', 'A hub cannot use full duplex. What does the switch port use? (`show interfaces status`: "full" without "a-" was set by hand)'],
    wrong: 'SW1 Fa0/3 is set to `duplex full`, but a hub works only with half duplex.',
    why: 'The switch sends whenever it wants, because in full duplex there are no collisions. The hub side still has collisions, so frames are destroyed: CRC errors on one side, late collisions on the other side. TCP sends everything again, and big files become very slow.',
    fix: 'SW1: `interface fa0/3` → `speed auto`, `duplex auto`. Better: replace the hub by a switch.',
    verify: ['show interfaces fa0/3 (SW1)', 'show interfaces status (SW1)'],
    solution: [{ device: 'SW1', commands: 'interface fa0/3\n speed auto\n duplex auto' }],
  },
];

/** the networks of the tickets: the first one is also used for random tickets */
const FAMILIES: { list: Fault[]; spec: (f?: Fault[]) => ScenarioSpec; checks: Check[]; task: string; diagram?: string; ips?: TroubleProblem['ips'] }[] = [
  { list: FAULTS, spec: branchSpec, checks: BRANCH_CHECKS, task: 'All branch services must work again.' },
  { list: FAULTS6, spec: v6Spec, checks: V6_CHECKS, task: 'IPv6 must work between both LANs.', diagram: V6_DIAGRAM, ips: V6_IPS },
  { list: FAULTS_OFFICE, spec: officeSpec, checks: OFFICE_CHECKS, task: 'Phones, e-mail and all PCs must work.', diagram: OFFICE_DIAGRAM, ips: OFFICE_IPS },
];

const faultById = (id: string) => FAULTS.find((f) => f.id === id);

function makeProblem(id: string, num: number, faults: Fault[]): TroubleProblem & { faults: Fault[]; solution: Fault['solution']; solveHosts: (t: Topology) => void } {
  const one = faults.length === 1;
  const f0 = faults[0];
  const lvl: Level = one ? f0.level : 'Advanced';
  const net = FAMILIES.find((x) => x.list.includes(f0))!;
  return {
    id,
    num,
    title: one ? f0.title : `Random ticket: ${faults.length} faults`,
    category: one ? f0.category : 'Mixed',
    level: lvl,
    symptom: one ? f0.symptom : faults.map((f) => `• ${f.symptom}`).join('\n'),
    task: one
      ? `Find the fault using show commands and the Packet Flow, fix it, then press "Check my work". ${net.task}`
      : `This network has ${faults.length} unrelated faults. Find and fix all of them, then press "Check my work".`,
    spec: net.spec(faults),
    checks: net.checks,
    ...(net.diagram ? { diagram: net.diagram, ips: net.ips } : {}),
    hints: faults.flatMap((f) => f.hints),
    wrong: faults.map((f) => f.wrong).join('\n\n'),
    why: faults.map((f) => f.why).join('\n\n'),
    fix: faults.map((f) => f.fix).join('\n\n'),
    verify: [...new Set(faults.flatMap((f) => f.verify))],
    faults,
    solution: faults.flatMap((f) => f.solution),
    solveHosts: (t) => faults.forEach((f) => f.solveHosts?.(t)),
  };
}

export type TroubleItem = ReturnType<typeof makeProblem>;

export const TROUBLE: TroubleItem[] = FAMILIES.flatMap((x) => x.list).map((f, i) => makeProblem(`tr-${f.id}`, i + 1, [f]));

/** Random ticket with 1-3 faults that touch different things. id encodes the faults so it can be reopened. */
export function randomTrouble(count = 2): TroubleItem {
  const pool = [...FAULTS].sort(() => Math.random() - 0.5);
  const picked: Fault[] = [];
  for (const f of pool) {
    if (picked.length >= count) break;
    if (picked.some((p) => p.target === f.target)) continue;
    picked.push(f);
  }
  return makeProblem(`rnd-${picked.map((f) => f.id).join('+')}`, 0, picked);
}

export function troubleById(id: string): TroubleItem | undefined {
  const fixed = TROUBLE.find((p) => p.id === id);
  if (fixed) return fixed;
  if (id.startsWith('rnd-')) {
    const fs = id.slice(4).split('+').map(faultById);
    if (fs.length && fs.every(Boolean)) return makeProblem(id, 0, fs as Fault[]);
  }
  return undefined;
}

export const TROUBLE_HELP = `**A simple troubleshooting method (bottom-up OSI):**
1. **Physical** - are the links up? (green dots, \`show ip interface brief\`, \`show interfaces status\`)
2. **Data link** - right VLAN? trunks up? (\`show vlan brief\`, \`show interfaces trunk\`, \`show mac address-table\`)
3. **Network** - right IP/mask/gateway? routes present? (\`ipconfig\`, \`show ip route\`, \`show ip ospf neighbor\`)
4. **Services / policy** - DHCP, DNS, NAT, ACLs (\`show ip dhcp binding\`, \`nslookup\`, \`show ip nat translations\`, \`show access-lists\`)

Use **ping** and **tracert** from the user's PC and the **Packet Flow** panel: it shows the exact hop where a packet is dropped and why.`;
