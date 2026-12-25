import type { Lab } from '../types';
import { at, cable, host, pings } from './helpers';

const twoLanRouter = `hostname R1
interface g0/0
 description LAN-A
 ip address 192.168.1.1 255.255.255.0
 no shutdown
interface g0/1
 description LAN-B
 ip address 192.168.2.1 255.255.255.0
 no shutdown`;

export const beginnerLabs: Lab[] = [
  {
    id: 'lab-01',
    num: 1,
    title: 'Create a Basic LAN',
    level: 'Beginner',
    topic: 'm1-components',
    objective: 'Build a small star LAN: connect three PCs to one switch with straight-through cables and give them IP addresses in the same subnet so they can all ping each other.',
    devices: ['1 x L2 Switch (SW1)', '3 x PC (PC1-PC3)'],
    diagram: `   PC1      PC2      PC3
    |Fa0/1   |Fa0/2   |Fa0/3
    +------[ SW1 ]-----+
      192.168.1.0/24`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.11', mask: '255.255.255.0' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.1.12', mask: '255.255.255.0' },
      { device: 'PC3', iface: 'Fa0', ip: '192.168.1.13', mask: '255.255.255.0' },
    ],
    steps: [
      'In **Connections** (left panel) pick the **Copper straight-through** cable (solid black line), click PC1 then SW1, and choose PC1 **FastEthernet0** and SW1 **FastEthernet0/1**. (The lightning icon picks ports and cable automatically.)',
      'Repeat for PC2 -> Fa0/2 and PC3 -> Fa0/3. The link dots turn green when both ends are up (switch ports are enabled by default).',
      'Click PC1 > **Config** tab > choose **Static** and enter IP 192.168.1.11, mask 255.255.255.0, press **Apply**. Do the same for PC2 and PC3.',
      'Open PC1 > **Command Prompt** and run `ping 192.168.1.12` and `ping 192.168.1.13`.',
      'Press **Check my work**.',
    ],
    config: [],
    verify: ['ipconfig', 'ping 192.168.1.12', 'ping 192.168.1.13'],
    expected: `C:\\>ping 192.168.1.12

Pinging 192.168.1.12 with 32 bytes of data:
Reply from 192.168.1.12: bytes=32 time<1ms TTL=128
...
Packets: Sent = 4, Received = 4, Lost = 0 (0% loss)`,
    errors: ['Using the same IP on two PCs (duplicate address warning).', 'Typing a different mask on one PC.', 'Connecting to a switch port and expecting the IP on the switch - PCs need their own IPs.'],
    start: {
      devices: [at('SW1', 'switch', 2, 0.6), at('PC1', 'pc', 1, 2), at('PC2', 'pc', 2, 2), at('PC3', 'pc', 3, 2)],
      links: [],
    },
    solveHosts: (t) => {
      cable(t, 'PC1', 'fa0', 'SW1', 'fa0/1');
      cable(t, 'PC2', 'fa0', 'SW1', 'fa0/2');
      cable(t, 'PC3', 'fa0', 'SW1', 'fa0/3');
      host(t, 'PC1', '192.168.1.11');
      host(t, 'PC2', '192.168.1.12');
      host(t, 'PC3', '192.168.1.13');
    },
    checks: [
      { kind: 'hostip', device: 'PC1', ip: '192.168.1.11' },
      { kind: 'hostip', device: 'PC2', ip: '192.168.1.12' },
      { kind: 'hostip', device: 'PC3', ip: '192.168.1.13' },
      { kind: 'ping', from: 'PC1', to: '192.168.1.12' },
      { kind: 'ping', from: 'PC1', to: '192.168.1.13' },
      { kind: 'ping', from: 'PC2', to: '192.168.1.13' },
    ],
  },
  {
    id: 'lab-02',
    num: 2,
    title: 'Connect Two PCs',
    level: 'Beginner',
    topic: 'm1-cabling',
    objective: 'Connect two PCs directly (no switch) with a crossover cable and make them communicate.',
    devices: ['2 x PC'],
    diagram: `PC1 Fa0 ----crossover---- Fa0 PC2
10.0.0.1/24              10.0.0.2/24`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '10.0.0.1', mask: '255.255.255.0' },
      { device: 'PC2', iface: 'Fa0', ip: '10.0.0.2', mask: '255.255.255.0' },
    ],
    steps: [
      'In **Connections** pick **Copper crossover** (dashed line) and connect PC1 FastEthernet0 to PC2 FastEthernet0. Same device types need a crossover: try straight-through first and see that the link stays down (PCs have no Auto-MDIX).',
      'Configure PC1 10.0.0.1/24 and PC2 10.0.0.2/24 (Config tab, Static).',
      'From PC1 Command Prompt: `ping 10.0.0.2`.',
    ],
    config: [],
    verify: ['ipconfig', 'ping 10.0.0.2', 'arp -a'],
    expected: 'Reply from 10.0.0.2: bytes=32 time<1ms TTL=128',
    errors: ['Different subnets (e.g. 10.0.0.1/24 and 10.0.1.2/24).', 'Forgetting the second PC IP.'],
    start: { devices: [at('PC1', 'pc', 1, 1), at('PC2', 'pc', 3, 1)], links: [] },
    solveHosts: (t) => {
      cable(t, 'PC1', 'fa0', 'PC2', 'fa0', 'copper-cross');
      host(t, 'PC1', '10.0.0.1');
      host(t, 'PC2', '10.0.0.2');
    },
    checks: [
      { kind: 'hostip', device: 'PC1', ip: '10.0.0.1' },
      { kind: 'hostip', device: 'PC2', ip: '10.0.0.2' },
      { kind: 'ping', from: 'PC1', to: '10.0.0.2' },
    ],
  },
  {
    id: 'lab-03',
    num: 3,
    title: 'Configure Static IP',
    level: 'Beginner',
    topic: 'm1-ipv4',
    objective: 'Plan and configure static IPv4 addresses for PCs and a server in 172.16.10.0/24, including the correct mask.',
    devices: ['1 x Switch', '3 x PC', '1 x Server'],
    diagram: `PC1  PC2  PC3   Server1
  \\   |    |    /
     [  SW1  ]       172.16.10.0/24`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '172.16.10.21', mask: '255.255.255.0' },
      { device: 'PC2', iface: 'Fa0', ip: '172.16.10.22', mask: '255.255.255.0' },
      { device: 'PC3', iface: 'Fa0', ip: '172.16.10.23', mask: '255.255.255.0' },
      { device: 'Server1', iface: 'Fa0', ip: '172.16.10.200', mask: '255.255.255.0', note: 'servers use static IPs' },
    ],
    steps: [
      'Everything is cabled. Note that 172.16.10.0/24 is a **private** range (172.16.0.0/12).',
      'Configure each device with its static IP and mask from the table.',
      'Use `ipconfig` on each PC to confirm.',
      'Ping the server from every PC.',
    ],
    config: [],
    verify: ['ipconfig /all', 'ping 172.16.10.200'],
    expected: `Ethernet adapter FastEthernet0:
   IPv4 Address. . . . . . . . . . . : 172.16.10.21
   Subnet Mask . . . . . . . . . . . : 255.255.255.0`,
    errors: ['Using 172.16.10.0 or 172.16.10.255 (network/broadcast) as a host address.', 'Mask 255.255.0.0 on one host - still works locally but is inconsistent with the plan.'],
    start: {
      devices: [at('SW1', 'switch', 2.5, 0.5), at('PC1', 'pc', 1, 2), at('PC2', 'pc', 2, 2), at('PC3', 'pc', 3, 2), at('Server1', 'server', 4, 2)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['PC2', 'fa0', 'SW1', 'fa0/2'],
        ['PC3', 'fa0', 'SW1', 'fa0/3'],
        ['Server1', 'fa0', 'SW1', 'fa0/24'],
      ],
    },
    solveHosts: (t) => {
      host(t, 'PC1', '172.16.10.21');
      host(t, 'PC2', '172.16.10.22');
      host(t, 'PC3', '172.16.10.23');
      host(t, 'Server1', '172.16.10.200');
    },
    checks: [
      { kind: 'hostip', device: 'PC1', ip: '172.16.10.21' },
      { kind: 'hostip', device: 'PC2', ip: '172.16.10.22' },
      { kind: 'hostip', device: 'PC3', ip: '172.16.10.23' },
      { kind: 'hostip', device: 'Server1', ip: '172.16.10.200' },
      { kind: 'ping', from: 'PC1', to: '172.16.10.200' },
      { kind: 'ping', from: 'PC3', to: '172.16.10.200' },
    ],
  },
  {
    id: 'lab-04',
    num: 4,
    title: 'Configure Default Gateway',
    level: 'Beginner',
    topic: 'm3-default',
    objective: 'Two LANs are joined by a configured router, but the PCs cannot reach the other LAN. Configure the correct default gateway on each PC.',
    devices: ['1 x Router (R1, configured)', '2 x Switch', '2 x PC'],
    diagram: `PC1 --[SW1]-- G0/0 [R1] G0/1 --[SW2]-- PC2
192.168.1.0/24  .1       .1   192.168.2.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
      { device: 'R1', iface: 'G0/1', ip: '192.168.2.1', mask: '255.255.255.0' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.2.10', mask: '255.255.255.0', gw: '192.168.2.1' },
    ],
    steps: [
      'From PC1 run `ping 192.168.2.10` - it fails. Open the Packet Flow panel to read the reason ("no default gateway").',
      'PC1 Config tab: set **Default gateway 192.168.1.1**, press *Apply gateway & DNS*.',
      'PC2: default gateway **192.168.2.1**.',
      'Ping again from PC1 to PC2 and run `tracert 192.168.2.10`.',
    ],
    config: [],
    verify: ['ipconfig', 'ping 192.168.2.10', 'tracert 192.168.2.10'],
    expected: `Tracing route to 192.168.2.10 over a maximum of 30 hops:
  1   <1 ms   192.168.1.1
  2   <1 ms   192.168.2.10
Trace complete.`,
    errors: ['Gateway in a different subnet than the PC.', 'Setting the gateway only on one PC (the reply cannot come back).', 'Using the router IP of the other LAN as gateway.'],
    start: {
      devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1, 1), at('R1', 'router', 2, 0.3), at('SW2', 'switch', 3, 1), at('PC2', 'pc', 4, 1)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['SW1', 'g0/1', 'R1', 'g0/0'],
        ['R1', 'g0/1', 'SW2', 'g0/1'],
        ['SW2', 'fa0/1', 'PC2', 'fa0'],
      ],
      config: { R1: twoLanRouter },
      hosts: { PC1: { ip: '192.168.1.10' }, PC2: { ip: '192.168.2.10' } },
    },
    solveHosts: (t) => {
      t.devices.PC1.host!.gateway = '192.168.1.1';
      t.devices.PC2.host!.gateway = '192.168.2.1';
      t.rev++;
    },
    checks: [
      { kind: 'hostip', device: 'PC1', ip: '192.168.1.10', gw: '192.168.1.1' },
      { kind: 'hostip', device: 'PC2', ip: '192.168.2.10', gw: '192.168.2.1' },
      { kind: 'ping', from: 'PC1', to: '192.168.2.10' },
    ],
  },
  {
    id: 'lab-05',
    num: 5,
    title: 'Test Ping',
    level: 'Beginner',
    topic: 'm1-icmp',
    objective: 'Use ping and traceroute systematically on a working network: test the local host, the gateway, a remote host and a server; read the packet flow.',
    devices: ['1 x Router', '2 x Switch', '2 x PC', '1 x Server'],
    diagram: `PC1 --[SW1]-- G0/0 [R1] G0/1 --[SW2]-- PC2
                               \\-- Server1 192.168.2.100`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
      { device: 'R1', iface: 'G0/1', ip: '192.168.2.1', mask: '255.255.255.0' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.2.10', mask: '255.255.255.0', gw: '192.168.2.1' },
      { device: 'Server1', iface: 'Fa0', ip: '192.168.2.100', mask: '255.255.255.0', gw: '192.168.2.1' },
    ],
    steps: [
      'On PC1: `ping 192.168.1.10` (itself), then `ping 192.168.1.1` (gateway). This order isolates problems: own NIC -> local LAN -> gateway.',
      'On PC1: `ping 192.168.2.10` and `ping 192.168.2.100` (remote hosts). Watch the Packet Flow panel and step through it.',
      'On PC1: `tracert 192.168.2.100` - count the hops.',
      'On R1 (CLI): `enable`, `ping 192.168.2.100` - notice `.!!!!` the first time (ARP), and `!!!!!` the second time.',
      'Check your work - PacketShala checks the ARP tables to confirm the pings were actually sent.',
    ],
    config: [],
    verify: ['ping 192.168.1.1', 'ping 192.168.2.100', 'tracert 192.168.2.100', 'arp -a', 'show arp (on R1)'],
    expected: `R1#ping 192.168.2.100
Type escape sequence to abort.
Sending 5, 100-byte ICMP Echos to 192.168.2.100, timeout is 2 seconds:
.!!!!
Success rate is 80 percent (4/5), round-trip min/avg/max = 1/1/2 ms`,
    errors: ['Concluding the network is broken because of the first "." in a router ping.', 'Only testing the final destination instead of hop-by-hop.'],
    start: {
      devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1, 1), at('R1', 'router', 2, 0.3), at('SW2', 'switch', 3, 1), at('PC2', 'pc', 4, 0.5), at('Server1', 'server', 4, 1.7)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['SW1', 'g0/1', 'R1', 'g0/0'],
        ['R1', 'g0/1', 'SW2', 'g0/1'],
        ['SW2', 'fa0/1', 'PC2', 'fa0'],
        ['SW2', 'fa0/2', 'Server1', 'fa0'],
      ],
      config: { R1: twoLanRouter },
      hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.2.10', gw: '192.168.2.1' }, Server1: { ip: '192.168.2.100', gw: '192.168.2.1' } },
    },
    solveHosts: (t) => pings(t, [['PC1', '192.168.1.1'], ['PC1', '192.168.2.10'], ['PC1', '192.168.2.100']]),
    checks: [
      { kind: 'arp', device: 'PC1', ip: '192.168.1.1', label: 'PC1 has pinged its gateway (ARP entry for 192.168.1.1)' },
      { kind: 'arp', device: 'R1', ip: '192.168.2.10', label: 'Traffic reached PC2 (R1 ARP has 192.168.2.10)' },
      { kind: 'arp', device: 'R1', ip: '192.168.2.100', label: 'Traffic reached Server1 (R1 ARP has 192.168.2.100)' },
      { kind: 'ping', from: 'PC1', to: '192.168.2.100' },
    ],
  },
  {
    id: 'lab-06',
    num: 6,
    title: 'Configure a Switch',
    level: 'Beginner',
    topic: 'm1-switches',
    objective: 'Perform the basic configuration of a Cisco-style switch: hostname, passwords, banner, management IP (SVI), default gateway, and save the configuration.',
    devices: ['1 x Switch', '1 x Router (gateway)', '1 x PC'],
    diagram: `PC1 --Fa0/1 [SW1] Gi0/1 -- G0/0 [R1]
     VLAN1 SVI 192.168.1.2      192.168.1.1`,
    ipTable: [
      { device: 'SW1', iface: 'Vlan1', ip: '192.168.1.2', mask: '255.255.255.0', gw: '192.168.1.1' },
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1' },
    ],
    steps: [
      'Open the switch CLI. `enable`, `configure terminal`.',
      'Set the hostname **SW1** and `enable secret class`.',
      'Console: `line console 0`, `password cisco`, `login`, `exit`.',
      'VTY: `line vty 0 15`, `password cisco`, `login`, `exit`.',
      '`banner motd #Authorized access only#`.',
      'Management IP: `interface vlan 1`, `ip address 192.168.1.2 255.255.255.0`, `no shutdown`, `exit`.',
      '`ip default-gateway 192.168.1.1`.',
      '`end` and `copy running-config startup-config` (or `write memory`).',
      'Ping the switch (192.168.1.2) from PC1.',
    ],
    config: [
      {
        device: 'SW1',
        commands: `hostname SW1
enable secret class
line console 0
 password cisco
 login
 exit
line vty 0 15
 password cisco
 login
 exit
banner motd #Authorized access only#
interface vlan 1
 ip address 192.168.1.2 255.255.255.0
 no shutdown
 exit
ip default-gateway 192.168.1.1
do write memory`,
      },
    ],
    verify: ['show running-config', 'show ip interface brief', 'show startup-config', 'ping 192.168.1.2 (from PC1)'],
    expected: `SW1#show ip interface brief
Interface              IP-Address      OK? Method Status                Protocol
Vlan1                  192.168.1.2     YES manual up                    up`,
    errors: ['Forgetting "no shutdown" on interface vlan 1 (SVIs start shut down).', 'Using "ip route" on a Layer 2 switch instead of "ip default-gateway".', 'Not saving - after reload the config is lost.'],
    start: {
      devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1.5, 1, 'Switch'), at('R1', 'router', 3, 1)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['SW1', 'g0/1', 'R1', 'g0/0'],
      ],
      config: { R1: 'hostname R1\ninterface g0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown' },
      hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' } },
    },
    checks: [
      { kind: 'hostname', device: 'SW1', name: 'SW1' },
      { kind: 'config', device: 'SW1', regex: '^enable secret', label: 'enable secret is configured' },
      { kind: 'config', device: 'SW1', regex: '^line con 0\\n(?: .*\\n)*? password ', label: 'console password is set' },
      { kind: 'config', device: 'SW1', regex: '^line vty 0 (4|15)\\n(?: .*\\n)*? password ', label: 'VTY password is set' },
      { kind: 'config', device: 'SW1', regex: '^banner motd', label: 'MOTD banner configured' },
      { kind: 'iface', device: 'SW1', iface: 'Vlan1', ip: '192.168.1.2', up: true },
      { kind: 'config', device: 'SW1', regex: '^ip default-gateway 192\\.168\\.1\\.1', label: 'default gateway 192.168.1.1' },
      { kind: 'ping', from: 'PC1', to: '192.168.1.2' },
      { kind: 'saved', device: 'SW1' },
    ],
  },
  {
    id: 'lab-07',
    num: 7,
    title: 'Configure Router Hostname & Basic Security',
    level: 'Beginner',
    topic: 'm5-hardening',
    objective: 'Give the router a hostname, protect privileged mode and the console, add a banner, encrypt plain-text passwords and save.',
    devices: ['1 x Router'],
    diagram: `[ Router ]  ->  [ R1 ]`,
    ipTable: [],
    steps: [
      'Open the router CLI. Note the prompt `Router>`.',
      '`enable`, `configure terminal`, `hostname R1` - the prompt changes immediately.',
      '`enable secret class` (hashed).',
      '`line console 0`, `password cisco`, `login`, `exec-timeout 5 0`, `exit`.',
      '`service password-encryption` - then `do show running-config | section line` and see "password 7 ...".',
      '`banner motd #Unauthorized access is prohibited#`.',
      '`no ip domain-lookup` so typos are not treated as hostnames.',
      '`end`, `copy running-config startup-config`.',
      'Test: `exit` the console session and log in again with the passwords.',
    ],
    config: [
      {
        device: 'R1',
        commands: `hostname R1
enable secret class
line console 0
 password cisco
 login
 exec-timeout 5 0
 exit
service password-encryption
banner motd #Unauthorized access is prohibited#
no ip domain-lookup
do write memory`,
      },
    ],
    verify: ['show running-config', 'show startup-config'],
    expected: `line con 0
 exec-timeout 5 0
 password 7 0822455D0A16
 login`,
    errors: ['"enable password" instead of "enable secret".', 'Forgetting "login" under the console line (password never asked).', 'Not saving.'],
    start: { devices: [at('R1', 'router', 2, 1, 'Router')], links: [] },
    checks: [
      { kind: 'hostname', device: 'R1', name: 'R1' },
      { kind: 'config', device: 'R1', regex: '^enable secret', label: 'enable secret configured' },
      { kind: 'config', device: 'R1', regex: '^line con 0\\n(?: .*\\n)*? password ', label: 'console password configured' },
      { kind: 'config', device: 'R1', regex: '^line con 0\\n(?: .*\\n)*? login', label: 'console login enabled' },
      { kind: 'config', device: 'R1', regex: '^service password-encryption', label: 'service password-encryption' },
      { kind: 'config', device: 'R1', regex: '^banner motd', label: 'MOTD banner' },
      { kind: 'saved', device: 'R1' },
    ],
  },
  {
    id: 'lab-08',
    num: 8,
    title: 'Configure Router Interfaces',
    level: 'Beginner',
    topic: 'm1-routers',
    objective: 'Configure IP addresses and descriptions on two router interfaces, enable them, and route between two LANs.',
    devices: ['1 x Router', '2 x Switch', '2 x PC (pre-configured)'],
    diagram: `PC1 --[SW1]-- G0/0 [R1] G0/1 --[SW2]-- PC2
 192.168.10.0/24        192.168.20.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.10.1', mask: '255.255.255.0' },
      { device: 'R1', iface: 'G0/1', ip: '192.168.20.1', mask: '255.255.255.0' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.10.10', mask: '255.255.255.0', gw: '192.168.10.1' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.20.10', mask: '255.255.255.0', gw: '192.168.20.1' },
    ],
    steps: [
      'On R1: `show ip interface brief` - all interfaces are *administratively down*.',
      '`configure terminal`, `interface g0/0`, `description LAN-10`, `ip address 192.168.10.1 255.255.255.0`, `no shutdown`.',
      '`interface g0/1`, `description LAN-20`, `ip address 192.168.20.1 255.255.255.0`, `no shutdown`.',
      '`end`, `show ip interface brief` (up/up), `show ip route` (C and L routes).',
      'Ping PC2 from PC1.',
    ],
    config: [
      {
        device: 'R1',
        commands: `interface g0/0
 description LAN-10
 ip address 192.168.10.1 255.255.255.0
 no shutdown
interface g0/1
 description LAN-20
 ip address 192.168.20.1 255.255.255.0
 no shutdown`,
      },
    ],
    verify: ['show ip interface brief', 'show ip route', 'show interfaces g0/0'],
    expected: `Interface              IP-Address      OK? Method Status                Protocol
GigabitEthernet0/0     192.168.10.1    YES manual up                    up
GigabitEthernet0/1     192.168.20.1    YES manual up                    up`,
    errors: ['Forgetting "no shutdown".', 'Typing the mask in CIDR (/24) - IOS needs dotted decimal.', 'Configuring the IP on the wrong interface (check which port the cable uses).'],
    start: {
      devices: [at('PC1', 'pc', 0, 1), at('SW1', 'switch', 1, 1), at('R1', 'router', 2, 0.3), at('SW2', 'switch', 3, 1), at('PC2', 'pc', 4, 1)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['SW1', 'g0/1', 'R1', 'g0/0'],
        ['R1', 'g0/1', 'SW2', 'g0/1'],
        ['SW2', 'fa0/1', 'PC2', 'fa0'],
      ],
      config: { R1: 'hostname R1' },
      hosts: { PC1: { ip: '192.168.10.10', gw: '192.168.10.1' }, PC2: { ip: '192.168.20.10', gw: '192.168.20.1' } },
    },
    checks: [
      { kind: 'iface', device: 'R1', iface: 'g0/0', ip: '192.168.10.1', mask: '255.255.255.0', up: true },
      { kind: 'iface', device: 'R1', iface: 'g0/1', ip: '192.168.20.1', mask: '255.255.255.0', up: true },
      { kind: 'config', device: 'R1', regex: '^interface GigabitEthernet0/0\\n description', label: 'G0/0 has a description' },
      { kind: 'ping', from: 'PC1', to: '192.168.20.10' },
    ],
  },
  {
    id: 'lab-09',
    num: 9,
    title: 'Understand the MAC Address Table',
    level: 'Beginner',
    topic: 'm1-switches',
    objective: 'Watch a switch learn MAC addresses, match each MAC to a PC and port, and clear the table.',
    devices: ['1 x Switch', '4 x PC'],
    diagram: `PC1  PC2  PC3  PC4
 |    |    |    |
Fa0/1 /2  /3   /4
   [   SW1   ]`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '10.1.1.1', mask: '255.255.255.0' },
      { device: 'PC2', iface: 'Fa0', ip: '10.1.1.2', mask: '255.255.255.0' },
      { device: 'PC3', iface: 'Fa0', ip: '10.1.1.3', mask: '255.255.255.0' },
      { device: 'PC4', iface: 'Fa0', ip: '10.1.1.4', mask: '255.255.255.0' },
    ],
    steps: [
      'On SW1: `enable`, `show mac address-table` - empty, the switch has not seen any frames yet.',
      'From PC1 ping PC2 (10.1.1.2). Check the table again: two entries.',
      'From PC3 ping PC4. Now four entries. Use `ipconfig /all` on each PC to match the MAC addresses (Windows shows them as 00-11-22-..., IOS as 0011.22..).',
      'Run `clear mac address-table dynamic` and show the table again. Then ping again so all four are learned before checking.',
    ],
    config: [],
    verify: ['show mac address-table', 'clear mac address-table dynamic', 'ipconfig /all'],
    expected: `          Mac Address Table
-------------------------------------------
Vlan    Mac Address       Type        Ports
----    -----------       --------    -----
   1    0010.0a00.0001    DYNAMIC     Fa0/1
   1    0010.0a00.0002    DYNAMIC     Fa0/2`,
    errors: ['Expecting MACs before any traffic.', 'Thinking the switch learns destination addresses.'],
    start: {
      devices: [at('SW1', 'switch', 2.5, 0.5), at('PC1', 'pc', 1, 2), at('PC2', 'pc', 2, 2), at('PC3', 'pc', 3, 2), at('PC4', 'pc', 4, 2)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['PC2', 'fa0', 'SW1', 'fa0/2'],
        ['PC3', 'fa0', 'SW1', 'fa0/3'],
        ['PC4', 'fa0', 'SW1', 'fa0/4'],
      ],
      hosts: { PC1: { ip: '10.1.1.1' }, PC2: { ip: '10.1.1.2' }, PC3: { ip: '10.1.1.3' }, PC4: { ip: '10.1.1.4' } },
    },
    solveHosts: (t) => pings(t, [['PC1', '10.1.1.2'], ['PC3', '10.1.1.4']]),
    checks: [{ kind: 'mac', device: 'SW1', min: 4, label: 'SW1 has learned all 4 PC MAC addresses (generate traffic!)' }],
  },
  {
    id: 'lab-10',
    num: 10,
    title: 'Understand ARP',
    level: 'Beginner',
    topic: 'm1-arp',
    objective: 'See how ARP resolves local IPs and why remote traffic uses the gateway MAC.',
    devices: ['1 x Router', '2 x Switch', '3 x PC'],
    diagram: `PC1, PC2 --[SW1]-- G0/0 [R1] G0/1 --[SW2]-- PC3
192.168.1.0/24                   192.168.2.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: '255.255.255.0' },
      { device: 'R1', iface: 'G0/1', ip: '192.168.2.1', mask: '255.255.255.0' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.10', mask: '255.255.255.0', gw: '192.168.1.1' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.1.11', mask: '255.255.255.0', gw: '192.168.1.1' },
      { device: 'PC3', iface: 'Fa0', ip: '192.168.2.10', mask: '255.255.255.0', gw: '192.168.2.1' },
    ],
    steps: [
      'On PC1 run `arp -a` - empty.',
      'Ping PC2 (192.168.1.11). Run `arp -a` - PC2 is listed with its MAC. Look at the ARP steps in the Packet flow panel: the switch sends the question (a broadcast) to PC2 **and** to R1, but only PC2 answers.',
      'Ping PC3 (192.168.2.10, remote). Run `arp -a` again: you see **192.168.1.1** (the gateway), NOT PC3. PCs only ARP for local addresses.',
      'On R1: `show arp` - the router knows hosts on both LANs.',
      'Try `arp -d` on PC1 and repeat the pings.',
    ],
    config: [],
    verify: ['arp -a', 'arp -d', 'show arp (R1)'],
    expected: `C:\\>arp -a
  Internet Address      Physical Address      Type
  192.168.1.1           00-10-0a-00-00-05     dynamic
  192.168.1.11          00-10-0a-00-00-07     dynamic`,
    errors: ['Expecting PC3 MAC in PC1 ARP table.', 'Thinking ARP crosses the router.'],
    start: {
      devices: [at('PC1', 'pc', 0, 0.5), at('PC2', 'pc', 0, 1.7), at('SW1', 'switch', 1, 1), at('R1', 'router', 2, 0.3), at('SW2', 'switch', 3, 1), at('PC3', 'pc', 4, 1)],
      links: [
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['PC2', 'fa0', 'SW1', 'fa0/2'],
        ['SW1', 'g0/1', 'R1', 'g0/0'],
        ['R1', 'g0/1', 'SW2', 'g0/1'],
        ['SW2', 'fa0/1', 'PC3', 'fa0'],
      ],
      config: { R1: twoLanRouter },
      hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.1.11', gw: '192.168.1.1' }, PC3: { ip: '192.168.2.10', gw: '192.168.2.1' } },
    },
    solveHosts: (t) => pings(t, [['PC1', '192.168.1.11'], ['PC1', '192.168.2.10']]),
    checks: [
      { kind: 'arp', device: 'PC1', ip: '192.168.1.11', label: 'PC1 resolved PC2 (local) with ARP' },
      { kind: 'arp', device: 'PC1', ip: '192.168.1.1', label: 'PC1 resolved its gateway with ARP (remote traffic)' },
      { kind: 'arp', device: 'R1', ip: '192.168.2.10', label: 'R1 resolved PC3 on the far LAN' },
    ],
  },
];
