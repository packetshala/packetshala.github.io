// Troubleshooting problems. Every problem is a WORKING branch network with one
// (or, in random mode, two) realistic faults injected. Completion is graded by
// the same full set of connectivity checks, so a fix that breaks something
// else does not count.
import type { HostSpec, ScenarioSpec } from '../engine/scenario';
import type { Check } from '../engine/checks';
import type { Topology } from '../engine/types';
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
        dns: { enabled: true, records: [{ name: 'www.branch.local', type: 'A', value: '192.168.50.10' }] },
        http: { enabled: true, page: '<h1>Branch Intranet</h1><p>If you can read this, the web server is reachable.</p>' },
      },
    },
    dhcp: ['PC1', 'PC2'],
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
];

const renewAll = (t: Topology) => renew(t, 'PC1', 'PC2');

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
];

const faultById = (id: string) => FAULTS.find((f) => f.id === id);

function makeProblem(id: string, num: number, faults: Fault[]): TroubleProblem & { faults: Fault[]; solution: Fault['solution']; solveHosts: (t: Topology) => void } {
  const one = faults.length === 1;
  const f0 = faults[0];
  const lvl: Level = one ? f0.level : 'Advanced';
  return {
    id,
    num,
    title: one ? f0.title : `Random ticket: ${faults.length} faults`,
    category: one ? f0.category : 'Mixed',
    level: lvl,
    symptom: one ? f0.symptom : faults.map((f) => `• ${f.symptom}`).join('\n'),
    task: one
      ? 'Find the fault using show commands and the Packet Flow, fix it, then press "Check my work". All branch services must work again.'
      : `This network has ${faults.length} unrelated faults. Find and fix all of them, then press "Check my work".`,
    spec: branchSpec(faults),
    checks: BRANCH_CHECKS,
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

export const TROUBLE: TroubleItem[] = FAULTS.map((f, i) => makeProblem(`tr-${f.id}`, i + 1, [f]));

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
