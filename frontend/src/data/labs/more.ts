// Labs 64 to 80: security of the switch, management, WAN, remote access, automation.
import type { Lab } from '../types';
import { at, renew } from './helpers';
import { Session } from '../../engine/cli/session';
import { saveStartup } from '../../engine/cli/ios';
import { cloudOf } from '../../engine/wan';
import { dot1xTick } from '../../engine/security';
import { getState } from '../../engine/compute';
import { discover } from '../../engine/controller';
import { bootThings } from '../../engine/things';
import { vpnConnect } from '../../engine/vpnclient';
import type { Topology } from '../../engine/types';

const M24 = '255.255.255.0';
const M30 = '255.255.255.252';
/** commands that ask questions: the answers follow as lines of their own */
function type(t: Topology, id: string, lines: string[]) {
  const s = new Session(t, id);
  s.mode = 'priv';
  s.quiet = true;
  for (const l of lines) s.input(l);
  t.rev++;
}
/** ready for SSH: admin / cisco */
const SSH = 'ip domain-name office.local\ncrypto key generate rsa\nusername admin privilege 15 secret cisco\nline vty 0 4\n login local\n transport input ssh\nexit';
const lan = (g: string, ip: string) => `interface ${g}\n ip address ${ip} ${M24}\n no shutdown`;

export const moreLabs: Lab[] = [
  {
    id: 'lab-64',
    num: 64,
    title: 'DHCP snooping and Dynamic ARP Inspection',
    level: 'Intermediate',
    topic: 'm5-dhcp-snooping',
    objective: 'Somebody has plugged a small router with its own DHCP server into the office switch. PCs get a wrong gateway from it. Stop the wrong server with DHCP snooping, and forged ARP messages with Dynamic ARP Inspection (DAI).',
    devices: ['1 x Router (R1, the real DHCP server)', '1 x Switch (SW1)', '2 x PC', '1 x Server (ROGUE, the wrong DHCP server)'],
    diagram: `[R1] .1 ---Gi0/1--- [SW1] ---Fa0/1--- PC1
 real DHCP           |  \\---Fa0/2--- PC2
                     \\------Fa0/10--- ROGUE .66 (wrong DHCP)
          192.168.1.0/24, VLAN 1`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24, note: 'DHCP pool LAN' },
      { device: 'ROGUE', iface: 'Fa0', ip: '192.168.1.66', mask: M24, note: 'gives itself as gateway' },
    ],
    steps: [
      'SW1: `ip dhcp snooping` and `ip dhcp snooping vlan 1`. From now on DHCP offers are dropped on every untrusted port.',
      'Trust only the port to the real server: `interface g0/1`, `ip dhcp snooping trust`. The other ports stay untrusted.',
      'The switch adds option 82 to the requests, and an IOS router refuses them. Switch that off: `no ip dhcp snooping information option`.',
      'On PC1 and PC2 choose **DHCP** (or `ipconfig /renew`). The gateway must be 192.168.1.1.',
      '`show ip dhcp snooping binding`: the switch knows now which address belongs to which PC and port.',
      'Now ARP: `ip arp inspection vlan 1`. Every ARP message is compared with the binding table.',
      'R1 has a fixed address and is not in the table, so trust its port: `interface g0/1`, `ip arp inspection trust`.',
      'PC1 pings R1 and PC2. Then ping from ROGUE: its ARP messages are dropped, because its address did not come from DHCP.',
    ],
    config: [{ device: 'SW1', commands: 'ip dhcp snooping\nip dhcp snooping vlan 1\nno ip dhcp snooping information option\nip arp inspection vlan 1\ninterface g0/1\n ip dhcp snooping trust\n ip arp inspection trust' }],
    verify: ['show ip dhcp snooping', 'show ip dhcp snooping binding', 'show ip arp inspection', 'ipconfig (PC1)'],
    expected: `SW1#show ip dhcp snooping binding
MacAddress          IpAddress        Lease(sec)  Type           VLAN  Interface
------------------  ---------------  ----------  -------------  ----  --------------------
00:A2:21:9C:41:E4   192.168.1.2      86400       dhcp-snooping  1     FastEthernet0/1`,
    errors: ['The port to the real server is not trusted: nobody gets an address any more.', 'Only "ip dhcp snooping" without the VLAN: it protects nothing.', 'DAI without a binding table: every PC with a fixed address is cut off.', 'Trusting all ports "to be safe" switches the protection off.'],
    start: {
      devices: [at('R1', 'router', 0.6, 0.4), at('SW1', 'switch', 2, 0.4), at('PC1', 'pc', 1.2, 1.8), at('PC2', 'pc', 2.2, 1.8), at('ROGUE', 'server', 3.4, 0.4)],
      links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['PC1', 'fa0', 'SW1', 'f0/1'], ['PC2', 'fa0', 'SW1', 'f0/2'], ['ROGUE', 'fa0', 'SW1', 'f0/10']],
      config: { R1: `hostname R1\n${lan('g0/0', '192.168.1.1')}\nexit\nip dhcp excluded-address 192.168.1.1\nip dhcp excluded-address 192.168.1.60 192.168.1.254\nip dhcp pool LAN\n network 192.168.1.0 ${M24}\n default-router 192.168.1.1`, SW1: 'hostname SW1' },
      hosts: { ROGUE: { ip: '192.168.1.66', mask: M24 }, PC1: { dhcp: true }, PC2: { dhcp: true } },
      servers: { ROGUE: { dhcp: { enabled: true, pools: [{ name: 'bad', gateway: '192.168.1.66', dns: '192.168.1.66', start: '192.168.1.200', mask: M24, max: 20 }] } } },
    },
    solveHosts: (t) => renew(t, 'PC1', 'PC2'),
    checks: [
      { kind: 'config', device: 'SW1', regex: '^ip dhcp snooping vlan 1', label: 'DHCP snooping runs in VLAN 1' },
      { kind: 'cmd', device: 'SW1', run: 'show ip dhcp snooping', regex: 'GigabitEthernet0/1 +yes', label: 'The port to R1 is trusted' },
      { kind: 'config', device: 'SW1', regex: '^ip arp inspection vlan 1', label: 'Dynamic ARP Inspection runs in VLAN 1' },
      { kind: 'dhcp', device: 'PC1' },
      { kind: 'hostip', device: 'PC1', gw: '192.168.1.1', label: 'PC1 has the right gateway' },
      { kind: 'hostip', device: 'PC2', gw: '192.168.1.1', label: 'PC2 has the right gateway' },
      { kind: 'cmd', device: 'SW1', run: 'show ip dhcp snooping binding', regex: 'dhcp-snooping +1 +FastEthernet0/1', label: 'PC1 is in the binding table' },
      { kind: 'ping', from: 'PC1', to: '192.168.1.1' },
      { kind: 'ping', from: 'ROGUE', to: '192.168.1.1', expect: false, label: 'DAI drops the ARP messages of ROGUE' },
    ],
  },
  {
    id: 'lab-65',
    num: 65,
    title: 'CDP and LLDP: draw the network without opening the rack',
    level: 'Beginner',
    topic: 'm2-cdp',
    objective: 'The labels are gone, and nobody knows which router is where. Find the neighbours with CDP and LLDP. Then hide the network from the outside: no CDP to the Internet provider.',
    devices: ['2 x Router (R1, R2)', '1 x Switch (SW1)', '1 x Internet'],
    diagram: `[Internet] ---Gi0/2--- [R1] ---Gi0/1--- Gi0/1 [R2]
                          |Gi0/0
                        [SW1]`,
    ipTable: [
      { device: 'R1', iface: 'G0/1', ip: '10.0.12.1', mask: M30 },
      { device: 'R2', iface: 'G0/1', ip: '10.0.12.2', mask: M30 },
      { device: 'R1', iface: 'G0/2', ip: '203.0.113.2', mask: M30, note: 'to the provider' },
    ],
    steps: [
      'R1: `show cdp neighbors`. You see SW1 and R2, the own port ("Local Intrfce") and the port of the other side ("Port ID").',
      '`show cdp neighbors detail`: also the IP address and the IOS version of the neighbour. An attacker would like this, too.',
      'CDP works only between Cisco devices. LLDP is the open standard. Switch it on with `lldp run` on R1, R2 and SW1.',
      '`show lldp neighbors` on R1: the same neighbours.',
      'Nothing for the provider: R1 `interface g0/2`, `no cdp enable`, `no lldp transmit`, `no lldp receive`.',
      'R2 gets the name of its neighbour from CDP: write a description, `interface g0/1`, `description to R1 G0/1`.',
      'Let the messages come more often on R1: `cdp timer 30` (normal: 60 seconds).',
    ],
    config: [
      { device: 'R1', commands: 'lldp run\ncdp timer 30\ninterface g0/2\n no cdp enable\n no lldp transmit\n no lldp receive' },
      { device: 'R2', commands: 'lldp run\ninterface g0/1\n description to R1 G0/1' },
      { device: 'SW1', commands: 'lldp run' },
    ],
    verify: ['show cdp neighbors', 'show cdp neighbors detail', 'show lldp neighbors', 'show cdp interface g0/2'],
    expected: `R1#show cdp neighbors
Device ID    Local Intrfce    Holdtme     Capability  Platform    Port ID
SW1          Gig 0/0          169         S           2960        Gig 0/1
R2           Gig 0/1          162         R           C2900       Gig 0/1`,
    errors: ['"no cdp run" switches CDP off on the whole device; for one port it is "no cdp enable".', 'LLDP only on one side: both devices must run it.', 'CDP is layer 2: it shows neighbours even when the IP addresses are wrong. Good for troubleshooting.'],
    start: {
      devices: [at('NET', 'internet', 0.2, 0.4, 'Internet'), at('R1', 'router', 1.6, 0.4), at('R2', 'router', 3.2, 0.4), at('SW1', 'switch', 1.6, 1.8)],
      links: [['NET', 'Ethernet0', 'R1', 'g0/2', 'copper-cross'], ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'], ['R1', 'g0/0', 'SW1', 'g0/1']],
      config: { R1: `hostname R1\ninterface g0/1\n ip address 10.0.12.1 ${M30}\n no shutdown\ninterface g0/2\n ip address 203.0.113.2 ${M30}\n no shutdown\ninterface g0/0\n no shutdown`, R2: `hostname R2\ninterface g0/1\n ip address 10.0.12.2 ${M30}\n no shutdown`, SW1: 'hostname SW1' },
    },
    checks: [
      { kind: 'cmd', device: 'R1', run: 'show lldp neighbors', regex: '^R2 ', label: 'R1 sees R2 with LLDP' },
      { kind: 'cmd', device: 'R1', run: 'show lldp neighbors', regex: '^SW1 ', label: 'R1 sees SW1 with LLDP' },
      { kind: 'config', device: 'R1', regex: '^interface GigabitEthernet0/2(\\n .*)*\\n no cdp enable', label: 'R1 sends no CDP to the provider' },
      { kind: 'config', device: 'R1', regex: '^interface GigabitEthernet0/2(\\n .*)*\\n no lldp transmit', label: 'R1 sends no LLDP to the provider' },
      { kind: 'cmd', device: 'R1', run: 'show cdp neighbors', regex: '^R2 ', label: 'CDP still works inside' },
      { kind: 'config', device: 'R1', regex: '^cdp timer 30', label: 'R1 sends CDP every 30 seconds' },
      { kind: 'config', device: 'R2', regex: 'description .*R1', label: 'R2 G0/1 has a description' },
    ],
  },
  {
    id: 'lab-66',
    num: 66,
    title: 'NTP and Syslog: the right time in every message',
    level: 'Beginner',
    topic: 'm4-ntp',
    objective: 'Last night something happened, but every device has another time, and the messages were lost at the restart. Give all devices the time of one NTP server and send their messages to one Syslog server.',
    devices: ['1 x Router (R1)', '1 x Switch (SW1)', '1 x Server (NTP and Syslog)'],
    diagram: `[R1] .1 ------ [SW1] .2 ------ [SRV] .10
            192.168.1.0/24    NTP + Syslog`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24 },
      { device: 'SW1', iface: 'Vlan1', ip: '192.168.1.2', mask: M24 },
      { device: 'SRV', iface: 'Fa0', ip: '192.168.1.10', mask: M24 },
    ],
    steps: [
      'SRV > **Services**: switch **NTP** and **Syslog** on.',
      'R1 and SW1: `clock timezone IST 5 30`. NTP always sends UTC; the time zone is only for the display.',
      'R1 and SW1: `ntp server 192.168.1.10`. After a moment `show ntp status` says "Clock is synchronized".',
      'Write date and time into the messages: `service timestamps log datetime msec`.',
      'Send the messages to the server: `logging host 192.168.1.10`, and only the important ones: `logging trap notifications` (level 5 and lower numbers).',
      'Keep them on the device, too: `logging buffered 16384`.',
      'Make a message: R1 `interface loopback 0`. Then look at SRV > Services > Syslog and at `show logging`.',
    ],
    config: ['R1', 'SW1'].map((device) => ({ device, commands: 'clock timezone IST 5 30\nntp server 192.168.1.10\nservice timestamps log datetime msec\nlogging host 192.168.1.10\nlogging trap notifications\nlogging buffered 16384' })),
    verify: ['show ntp status', 'show ntp associations', 'show clock detail', 'show logging'],
    expected: `R1#show ntp status
Clock is synchronized, stratum 2, reference is 192.168.1.10`,
    errors: ['The levels: 0 emergencies is the worst, 7 debugging the least. "trap warnings" sends 0 to 4.', 'The switch has no IP address: it cannot reach the server.', 'Wrong time zone set as the clock itself: then every other device disagrees.'],
    start: {
      devices: [at('R1', 'router', 0.6, 0.6), at('SW1', 'switch', 2, 0.6), at('SRV', 'server', 3.4, 0.6)],
      links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['SRV', 'fa0', 'SW1', 'f0/1']],
      config: { R1: `hostname R1\n${lan('g0/0', '192.168.1.1')}`, SW1: `hostname SW1\n${lan('vlan 1', '192.168.1.2')}` },
      hosts: { SRV: { ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' } },
    },
    solveHosts: (t) => {
      const s = t.devices.SRV.services!;
      s.ntp.enabled = true;
      s.syslog.enabled = true;
      t.rev++;
    },
    checks: [
      { kind: 'cmd', device: 'R1', run: 'show ntp status', regex: 'Clock is synchronized', label: 'R1 has the time of the server' },
      { kind: 'cmd', device: 'SW1', run: 'show ntp status', regex: 'Clock is synchronized', label: 'SW1 has the time of the server' },
      { kind: 'config', device: 'R1', regex: '^clock timezone IST 5 30', label: 'R1 shows Indian time' },
      { kind: 'config', device: 'R1', regex: '^service timestamps log datetime msec', label: 'Messages of R1 have date and time' },
      { kind: 'config', device: 'R1', regex: '^logging (host )?192\\.168\\.1\\.10', label: 'R1 sends its messages to the server' },
      { kind: 'config', device: 'SW1', regex: '^logging (host )?192\\.168\\.1\\.10', label: 'SW1 sends its messages to the server' },
      { kind: 'config', device: 'R1', regex: '^logging trap notifications', label: 'R1 sends level 0 to 5' },
    ],
  },
  {
    id: 'lab-67',
    num: 67,
    title: 'SNMP: read a router from a PC',
    level: 'Intermediate',
    topic: 'm4-snmp',
    objective: 'The monitoring PC reads names, ports and counters of R1 with SNMP. Version 2c first, only for this PC. Then version 3 with user name and encryption.',
    devices: ['1 x Router (R1)', '1 x Switch (SW1)', '2 x PC (NMS = monitoring, PC2 = somebody else)'],
    diagram: `[R1] .1 --- [SW1] --- NMS .100
               \\------ PC2 .50
        192.168.1.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24 },
      { device: 'NMS', iface: 'Fa0', ip: '192.168.1.100', mask: M24 },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.1.50', mask: M24 },
    ],
    steps: [
      'R1: only the monitoring PC may ask: `access-list 10 permit host 192.168.1.100`.',
      '`snmp-server community netread ro 10`: the community is the password, ro = only reading.',
      'Where is this router, and who takes care of it? `snmp-server location Pune Room 5`, `snmp-server contact admin@shala.local`.',
      'NMS > Command Prompt: `snmpget -v 2c -c netread 192.168.1.1 sysLocation.0`, then `snmpwalk -v 2c -c netread 192.168.1.1 ifOperStatus`.',
      'The same from PC2: "Timeout". The access list works.',
      'Version 2c sends the community as readable text. Version 3 encrypts: `snmp-server group ADMINS v3 priv`, `snmp-server user nms ADMINS v3 auth sha Auth1234 priv aes 128 Priv1234`.',
      'NMS: `snmpget -v 3 -u nms -l authPriv -a SHA -A Auth1234 -x AES -X Priv1234 192.168.1.1 sysName.0`.',
      'Traps: R1 speaks by itself when a port goes down: `snmp-server enable traps`, `snmp-server host 192.168.1.100 version 2c netread`.',
    ],
    config: [{ device: 'R1', commands: 'access-list 10 permit host 192.168.1.100\nsnmp-server community netread ro 10\nsnmp-server location Pune Room 5\nsnmp-server contact admin@shala.local\nsnmp-server group ADMINS v3 priv\nsnmp-server user nms ADMINS v3 auth sha Auth1234 priv aes 128 Priv1234\nsnmp-server enable traps\nsnmp-server host 192.168.1.100 version 2c netread' }],
    verify: ['show snmp', 'show snmp community', 'show snmp user', 'snmpwalk -v 2c -c netread 192.168.1.1 system (NMS)'],
    expected: `C:\\>snmpget -v 2c -c netread 192.168.1.1 sysLocation.0
SNMPv2-MIB::sysLocation.0 = STRING: Pune Room 5`,
    errors: ['"rw" instead of "ro": with this community somebody can change the router.', 'The communities "public" and "private" are the first that an attacker tries.', 'SNMP get uses UDP 161, traps go to UDP 162 of the PC.'],
    start: {
      devices: [at('R1', 'router', 0.6, 0.6), at('SW1', 'switch', 2, 0.6), at('NMS', 'pc', 3.4, 0.2), at('PC2', 'pc', 3.4, 1.4)],
      links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['NMS', 'fa0', 'SW1', 'f0/1'], ['PC2', 'fa0', 'SW1', 'f0/2']],
      config: { R1: `hostname R1\n${lan('g0/0', '192.168.1.1')}` },
      hosts: { NMS: { ip: '192.168.1.100', mask: M24, gw: '192.168.1.1' }, PC2: { ip: '192.168.1.50', mask: M24, gw: '192.168.1.1' } },
    },
    checks: [
      { kind: 'cmd', device: 'NMS', run: 'snmpget -v 2c -c netread 192.168.1.1 sysLocation.0', regex: 'STRING: .*Pune', label: 'NMS reads the location with version 2c' },
      { kind: 'cmd', device: 'PC2', run: 'snmpget -v 2c -c netread 192.168.1.1 sysName.0', regex: 'Timeout', label: 'PC2 gets no answer' },
      { kind: 'config', device: 'R1', regex: '^snmp-server community netread ro 10', label: 'The community can only read, with access list 10' },
      { kind: 'cmd', device: 'NMS', run: 'snmpget -v 3 -u nms -l authPriv -a SHA -A Auth1234 -x AES -X Priv1234 192.168.1.1 sysName.0', regex: 'STRING: R1', label: 'NMS reads the name with version 3 (encrypted)' },
      { kind: 'config', device: 'R1', regex: '^snmp-server host 192\\.168\\.1\\.100', label: 'R1 sends traps to NMS' },
    ],
  },
  {
    id: 'lab-68',
    num: 68,
    title: 'Floating static route: the backup line takes over',
    level: 'Intermediate',
    topic: 'm3-floating',
    objective: 'Branch and head office have a fast line and a slow backup line. All traffic must use the fast line. When it breaks, the backup must take over by itself.',
    devices: ['2 x Router (R1, R2)', '2 x PC'],
    diagram: `            10.0.1.0/30 (fast)
       .1 Gi0/1 =========== Gi0/1 .2
PC1 --- [R1]                 [R2] --- PC2
       .1 Gi0/2 ----------- Gi0/2 .2
            10.0.2.0/30 (backup)
192.168.1.0/24                 192.168.2.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/1', ip: '10.0.1.1', mask: M30, note: 'fast' },
      { device: 'R1', iface: 'G0/2', ip: '10.0.2.1', mask: M30, note: 'backup' },
      { device: 'R2', iface: 'G0/1', ip: '10.0.1.2', mask: M30 },
      { device: 'R2', iface: 'G0/2', ip: '10.0.2.2', mask: M30 },
    ],
    steps: [
      'R1, the normal route: `ip route 192.168.2.0 255.255.255.0 10.0.1.2`.',
      'R1, the backup with a worse administrative distance: `ip route 192.168.2.0 255.255.255.0 10.0.2.2 200`. It "floats" above the other one and is not in the table.',
      'The same on R2 in the other direction, to 192.168.1.0.',
      '`show ip route static` on R1: only the route over 10.0.1.2. `show running-config | include ip route` shows both.',
      'PC1: `tracert 192.168.2.10`. The way goes over 10.0.1.2.',
      'Test the backup: R1 `interface g0/1`, `shutdown`. `show ip route static`: now [200/0] via 10.0.2.2, and the ping still works.',
      'Do not forget `no shutdown` at the end.',
    ],
    config: [
      { device: 'R1', commands: `ip route 192.168.2.0 ${M24} 10.0.1.2\nip route 192.168.2.0 ${M24} 10.0.2.2 200` },
      { device: 'R2', commands: `ip route 192.168.1.0 ${M24} 10.0.1.1\nip route 192.168.1.0 ${M24} 10.0.2.1 200` },
    ],
    verify: ['show ip route static', 'show running-config | include ip route', 'tracert 192.168.2.10 (PC1)'],
    expected: `R1#show ip route static
S       192.168.2.0/24 [1/0] via 10.0.1.2`,
    errors: ['Both routes without a distance: the router uses both lines at the same time (load sharing).', 'The backup only on one side: the answers do not find the way back.', 'The fast line is broken behind a switch: the port stays up, and the route stays in the table. Then you need IP SLA with tracking.'],
    start: {
      devices: [at('PC1', 'pc', 0, 0.8), at('R1', 'router', 1.2, 0.8), at('R2', 'router', 3.4, 0.8), at('PC2', 'pc', 4.6, 0.8)],
      links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['PC2', 'fa0', 'R2', 'g0/0', 'copper-cross'], ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'], ['R1', 'g0/2', 'R2', 'g0/2', 'copper-cross']],
      config: {
        R1: `hostname R1\n${lan('g0/0', '192.168.1.1')}\ninterface g0/1\n ip address 10.0.1.1 ${M30}\n no shutdown\ninterface g0/2\n ip address 10.0.2.1 ${M30}\n no shutdown`,
        R2: `hostname R2\n${lan('g0/0', '192.168.2.1')}\ninterface g0/1\n ip address 10.0.1.2 ${M30}\n no shutdown\ninterface g0/2\n ip address 10.0.2.2 ${M30}\n no shutdown`,
      },
      hosts: { PC1: { ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' }, PC2: { ip: '192.168.2.10', mask: M24, gw: '192.168.2.1' } },
    },
    checks: [
      { kind: 'ping', from: 'PC1', to: '192.168.2.10' },
      { kind: 'cmd', device: 'R1', run: 'show ip route static', regex: '\\[1/0\\] via 10\\.0\\.1\\.2', label: 'R1 uses the fast line' },
      { kind: 'cmd', device: 'R1', run: 'show ip route static', regex: 'via 10\\.0\\.2\\.2', not: true, label: 'The backup is not in the table while the fast line works' },
      { kind: 'config', device: 'R1', regex: '^ip route 192\\.168\\.2\\.0 255\\.255\\.255\\.0 10\\.0\\.2\\.2 ([2-9]|[1-9]\\d|1\\d\\d|2[0-4]\\d|25[0-4])$', label: 'R1 has a floating route over the backup line' },
      { kind: 'config', device: 'R2', regex: '^ip route 192\\.168\\.1\\.0 255\\.255\\.255\\.0 10\\.0\\.2\\.1 ([2-9]|[1-9]\\d|1\\d\\d|2[0-4]\\d|25[0-4])$', label: 'R2 has a floating route over the backup line' },
      { kind: 'iface', device: 'R1', iface: 'g0/1', up: true, label: 'The fast line is up again' },
    ],
  },
  {
    id: 'lab-69',
    num: 69,
    title: 'TFTP: back up one router, bring back another',
    level: 'Beginner',
    topic: 'm4-ftp-tftp',
    objective: 'Save the configuration of R1 on a TFTP server. R2 is brand new, because the old one burned down: load its old configuration from the server.',
    devices: ['2 x Router (R1, R2)', '1 x Switch', '1 x Server (TFTP)'],
    diagram: `[R1] .1 ---\\
             [SW1] --- SRV .10 (TFTP, has the file r2-confg)
[R2] ?  ---/
       192.168.1.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24 },
      { device: 'R2', iface: 'G0/0', ip: '192.168.1.2', mask: M24, note: 'first by hand, then from the file' },
      { device: 'SRV', iface: 'Fa0', ip: '192.168.1.10', mask: M24 },
    ],
    steps: [
      'R1: `ping 192.168.1.10`, then `copy running-config tftp:`. Address 192.168.1.10, name `r1-confg`.',
      'SRV > **Services** > **TFTP**: the file is there.',
      'R2 is empty. It needs an address before it can reach the server: `interface g0/0`, `ip address 192.168.1.2 255.255.255.0`, `no shutdown`.',
      'R2: `copy tftp: running-config`. Address 192.168.1.10, file `r2-confg`. The name of the router changes at once.',
      'A copy into the running-config is a **merge**: ports that were shut down stay so. Check with `show ip interface brief`.',
      'Save it: `copy running-config startup-config`.',
    ],
    config: [{ device: 'R2', commands: `interface g0/0\n ip address 192.168.1.2 ${M24}\n no shutdown` }],
    verify: ['dir (R1)', 'show running-config (R2)', 'show startup-config (R2)'],
    expected: `R1#copy running-config tftp:
Address or name of remote host []? 192.168.1.10
Destination filename [r1-confg]?
!!
[OK - 612 bytes]`,
    errors: ['TFTP has no password and no encryption: only in a protected management network. SCP is the safe way (Lab 41).', 'No ping, no TFTP: check address, mask and "no shutdown" first.', 'Merge, not replace: old lines on the router stay. "configure replace" exchanges everything.'],
    start: {
      devices: [at('R1', 'router', 0.6, 0.3), at('R2', 'router', 0.6, 1.6), at('SW1', 'switch', 2, 0.9), at('SRV', 'server', 3.4, 0.9)],
      links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['R2', 'g0/0', 'SW1', 'g0/2'], ['SRV', 'fa0', 'SW1', 'f0/1']],
      config: { R1: `hostname R1\n${lan('g0/0', '192.168.1.1')}\ninterface loopback0\n ip address 1.1.1.1 255.255.255.255` },
      hosts: { SRV: { ip: '192.168.1.10', mask: M24 } },
      servers: { SRV: { tftp: { enabled: true, files: [{ name: 'r2-confg', size: 300, content: `hostname BRANCH\n!\ninterface Loopback0\n ip address 2.2.2.2 255.255.255.255\n!\ninterface GigabitEthernet0/0\n description to the office LAN\n ip address 192.168.1.2 255.255.255.0\n!\nip route 0.0.0.0 0.0.0.0 192.168.1.1\n!\nend\n` }] } } },
    },
    solveHosts: (t) => {
      type(t, 'R1', ['copy running-config tftp:', '192.168.1.10', 'r1-confg']);
      type(t, 'R2', ['copy tftp: running-config', '192.168.1.10', 'r2-confg', '']);
      saveStartup(t.devices.R2);
    },
    checks: [
      { kind: 'file', device: 'SRV', where: 'tftp', regex: '^hostname R1', label: 'The configuration of R1 is on the server' },
      { kind: 'config', device: 'R2', regex: '^hostname BRANCH', label: 'R2 has its old name back' },
      { kind: 'iface', device: 'R2', iface: 'loopback0', ip: '2.2.2.2', label: 'R2 has its loopback address back' },
      { kind: 'config', device: 'R2', regex: '^ip route 0\\.0\\.0\\.0 0\\.0\\.0\\.0 192\\.168\\.1\\.1', label: 'R2 has its default route back' },
      { kind: 'saved', device: 'R2' },
    ],
  },
  {
    id: 'lab-70',
    num: 70,
    title: 'PPP with CHAP on a serial line',
    level: 'Intermediate',
    topic: 'm8-ppp',
    objective: 'Two offices are connected by a serial line. Change it from HDLC to PPP and let both routers prove who they are with CHAP.',
    devices: ['2 x Router with a serial card', '2 x PC'],
    diagram: `PC1 --- [R1] S0/1/0 ~~~~~~~~ S0/1/0 [R2] --- PC2
            .1    10.0.12.0/30    .2
192.168.1.0/24                     192.168.2.0/24`,
    ipTable: [
      { device: 'R1', iface: 'S0/1/0', ip: '10.0.12.1', mask: M30, note: 'DCE: gives the clock' },
      { device: 'R2', iface: 'S0/1/0', ip: '10.0.12.2', mask: M30 },
    ],
    steps: [
      '`show interfaces s0/1/0`: "Encapsulation HDLC", the normal one of Cisco routers.',
      'R1 and R2: `interface s0/1/0`, `encapsulation ppp`. Between the two commands the line is down: both ends must speak the same.',
      'The other router is a user with a password. R1: `username R2 password Serial123`. R2: `username R1 password Serial123`. The names are the hostnames, the passwords are the same.',
      'Both: `interface s0/1/0`, `ppp authentication chap`.',
      '`show interfaces s0/1/0`: "Encapsulation PPP, LCP Open". The ping from PC1 to PC2 works.',
      'Look at a wrong password: change it on one side, `shutdown`, `no shutdown`, and read `show interfaces s0/1/0`: line up, protocol down. `debug ppp authentication` tells why. Then put it right.',
    ],
    config: [
      { device: 'R1', commands: 'username R2 password Serial123\ninterface s0/1/0\n encapsulation ppp\n ppp authentication chap' },
      { device: 'R2', commands: 'username R1 password Serial123\ninterface s0/1/0\n encapsulation ppp\n ppp authentication chap' },
    ],
    verify: ['show interfaces s0/1/0', 'show ip interface brief', 'debug ppp authentication'],
    expected: `R1#show interfaces s0/1/0
Serial0/1/0 is up, line protocol is up
  ...
  Encapsulation PPP, LCP Open`,
    errors: ['PPP only on one side: line up, protocol down.', 'The user name is not the hostname of the OTHER router (capital letters count).', 'Different passwords. CHAP never sends the password, so the message says only "failed".', 'PAP sends the password as readable text: use CHAP.'],
    start: {
      devices: [at('PC1', 'pc', 0, 0.8), at('R1', 'router', 1.2, 0.8), at('R2', 'router', 3.4, 0.8), at('PC2', 'pc', 4.6, 0.8)],
      links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['PC2', 'fa0', 'R2', 'g0/0', 'copper-cross'], ['R1', 's0/1/0', 'R2', 's0/1/0', 'serial']],
      config: {
        R1: `hostname R1\n${lan('g0/0', '192.168.1.1')}\ninterface s0/1/0\n ip address 10.0.12.1 ${M30}\n no shutdown\nip route 192.168.2.0 ${M24} 10.0.12.2`,
        R2: `hostname R2\n${lan('g0/0', '192.168.2.1')}\ninterface s0/1/0\n ip address 10.0.12.2 ${M30}\n no shutdown\nip route 192.168.1.0 ${M24} 10.0.12.1`,
      },
      hosts: { PC1: { ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' }, PC2: { ip: '192.168.2.10', mask: M24, gw: '192.168.2.1' } },
    },
    checks: [
      { kind: 'cmd', device: 'R1', run: 'show interfaces s0/1/0', regex: 'Encapsulation PPP', label: 'R1 uses PPP on the serial line' },
      { kind: 'config', device: 'R1', regex: '^ ppp authentication chap', label: 'R1 asks for CHAP' },
      { kind: 'config', device: 'R2', regex: '^ ppp authentication chap', label: 'R2 asks for CHAP' },
      { kind: 'iface', device: 'R1', iface: 's0/1/0', up: true, label: 'The serial line is up/up' },
      { kind: 'ping', from: 'PC1', to: '192.168.2.10' },
    ],
  },
  {
    id: 'lab-71',
    num: 71,
    title: 'Password recovery: get into a router without the password',
    level: 'Intermediate',
    topic: 'm8-recovery',
    objective: 'The colleague who knew the enable password has left. Get into R1 without losing its configuration, and set the new enable secret Shala123.',
    devices: ['1 x Router (R1)', '1 x PC with a console cable'],
    diagram: `[PC1] ===console=== [R1] G0/0 192.168.1.1/24`,
    ipTable: [{ device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24, note: 'must still be there at the end' }],
    steps: [
      'You must stand next to the router. Try `enable` in the CLI of R1: nobody knows the password.',
      'Physical tab: power **off** and **on**. Look at the CLI, and while it starts press **Ctrl+C** (on a real router: Break). The prompt is `rommon 1 >`.',
      '`confreg 0x2142`: "ignore the startup-config". Then `reset`.',
      'The router starts empty. Answer `no` to the configuration dialog, then `enable`: no password.',
      'The old configuration is still in NVRAM. Bring it back: `copy startup-config running-config`. You are inside already, so the password does not matter.',
      '`configure terminal`, `enable secret Shala123`.',
      'After this copy the ports are down: `interface g0/0`, `no shutdown`.',
      'Back to the normal start, the step that is often forgotten: `config-register 0x2102`. Then `end` and `copy running-config startup-config`.',
    ],
    config: [{ device: 'R1', commands: 'enable secret Shala123\nconfig-register 0x2102' }],
    verify: ['show version (last line)', 'show ip interface brief', 'show startup-config'],
    expected: `R1#show version
...
Configuration register is 0x2102`,
    errors: ['"copy running-config startup-config" too early, while the router is still empty: the old configuration is gone.', 'The register stays at 0x2142: after the next restart the router is empty again.', 'Forgetting "no shutdown" after the copy.', 'With "no service password-recovery" this way is closed. And whoever can touch your router can do the same: lock the room.'],
    start: {
      devices: [at('PC1', 'pc', 0.8, 0.8), at('R1', 'router', 2.4, 0.8), at('SW1', 'switch', 4, 0.8)],
      links: [['R1', 'g0/0', 'SW1', 'g0/1']],
      config: { R1: `hostname R1\nenable secret Xk7Qv93LmP\nservice password-encryption\n${lan('g0/0', '192.168.1.1')}\n description LAN Pune\nip route 0.0.0.0 0.0.0.0 192.168.1.254` },
      save: true,
      prep: (t) => void t.links.push({ id: 'CON', a: { device: 'PC1', iface: 'RS-232' }, b: { device: 'R1', iface: 'Console' }, cable: 'console' }),
    },
    solveHosts: (t) => saveStartup(t.devices.R1),
    checks: [
      { kind: 'enable', device: 'R1', password: 'Shala123' },
      { kind: 'iface', device: 'R1', iface: 'g0/0', ip: '192.168.1.1', up: true, label: 'The old address is there, and the port is up' },
      { kind: 'config', device: 'R1', regex: 'description LAN Pune', label: 'Nothing of the old configuration is lost' },
      { kind: 'cmd', device: 'R1', run: 'show version', regex: 'Configuration register is 0x2102$|will be 0x2102', label: 'The register is 0x2102 again' },
      { kind: 'saved', device: 'R1' },
    ],
  },
  {
    id: 'lab-72',
    num: 72,
    title: 'Frame Relay: one line, two branches',
    level: 'Advanced',
    topic: 'm8-framerelay',
    objective: 'An older WAN that you still meet in books and old companies: the head office reaches two branches over one serial line. Each branch is a DLCI. Use point-to-point sub-interfaces and OSPF.',
    devices: ['3 x Router with a serial card', '1 x Cloud (Frame Relay)'],
    diagram: `                       DLCI 201 [R2] Lo0 2.2.2.2
[R1] DLCI 102,103 --( FR )--/
Lo0 1.1.1.1           \\---- DLCI 301 [R3] Lo0 3.3.3.3`,
    ipTable: [
      { device: 'R1', iface: 'S0/1/0.102', ip: '10.0.12.1', mask: M30, note: 'DLCI 102 to R2' },
      { device: 'R1', iface: 'S0/1/0.103', ip: '10.0.13.1', mask: M30, note: 'DLCI 103 to R3' },
      { device: 'R2', iface: 'S0/1/0.201', ip: '10.0.12.2', mask: M30, note: 'DLCI 201' },
      { device: 'R3', iface: 'S0/1/0.301', ip: '10.0.13.2', mask: M30, note: 'DLCI 301' },
    ],
    steps: [
      'Cloud > **Config**: the provider has connected DLCI 102 with 201, and 103 with 301. A DLCI is only a local number.',
      'All routers: `interface s0/1/0`, `encapsulation frame-relay`, `no shutdown`. No IP address here.',
      'R1: `interface s0/1/0.102 point-to-point`, `ip address 10.0.12.1 255.255.255.252`, `frame-relay interface-dlci 102`. The same for 103 with 10.0.13.1.',
      'R2: `interface s0/1/0.201 point-to-point`, address 10.0.12.2, DLCI 201. R3: `.301`, address 10.0.13.2, DLCI 301.',
      '`show frame-relay pvc`: status ACTIVE. `show frame-relay lmi`: the talk between router and provider.',
      'OSPF everywhere: `router ospf 1`, `network 0.0.0.0 255.255.255.255 area 0`. With sub-interfaces there is no split-horizon problem and no neighbour command.',
      'R2: `ping 3.3.3.3`. The way goes over R1.',
    ],
    config: [
      { device: 'R1', commands: `interface s0/1/0\n encapsulation frame-relay\n no shutdown\ninterface s0/1/0.102 point-to-point\n ip address 10.0.12.1 ${M30}\n frame-relay interface-dlci 102\ninterface s0/1/0.103 point-to-point\n ip address 10.0.13.1 ${M30}\n frame-relay interface-dlci 103\nexit\nrouter ospf 1\n network 0.0.0.0 255.255.255.255 area 0` },
      { device: 'R2', commands: `interface s0/1/0\n encapsulation frame-relay\n no shutdown\ninterface s0/1/0.201 point-to-point\n ip address 10.0.12.2 ${M30}\n frame-relay interface-dlci 201\nexit\nrouter ospf 1\n network 0.0.0.0 255.255.255.255 area 0` },
      { device: 'R3', commands: `interface s0/1/0\n encapsulation frame-relay\n no shutdown\ninterface s0/1/0.301 point-to-point\n ip address 10.0.13.2 ${M30}\n frame-relay interface-dlci 301\nexit\nrouter ospf 1\n network 0.0.0.0 255.255.255.255 area 0` },
    ],
    verify: ['show frame-relay pvc', 'show frame-relay map', 'show frame-relay lmi', 'show ip ospf neighbor'],
    expected: `R1#show frame-relay map
Serial0/1/0.102 (up): point-to-point dlci, dlci 102(0x66,0x1860), broadcast
          status defined, active`,
    errors: ['The DLCI of the other side: R1 uses 102 to reach R2, not 201.', 'The sub-interface without the word "point-to-point".', 'PVC status DELETED: the provider does not know this number. INACTIVE: the other end is down.'],
    start: {
      devices: [at('R1', 'router', 0.4, 0.9), at('FR', 'cloud', 2, 0.9, 'Provider'), at('R2', 'router', 3.6, 0.2), at('R3', 'router', 3.6, 1.6)],
      links: [['R1', 's0/1/0', 'FR', 'Serial0', 'serial'], ['R2', 's0/1/0', 'FR', 'Serial1', 'serial'], ['R3', 's0/1/0', 'FR', 'Serial2', 'serial']],
      config: Object.fromEntries([1, 2, 3].map((n) => [`R${n}`, `hostname R${n}\ninterface loopback0\n ip address ${n}.${n}.${n}.${n} 255.255.255.255`])),
      prep: (t) => {
        cloudOf(t.devices.FR).pvcs = [
          { a: { port: 'Serial0', dlci: 102 }, b: { port: 'Serial1', dlci: 201 } },
          { a: { port: 'Serial0', dlci: 103 }, b: { port: 'Serial2', dlci: 301 } },
        ];
        t.rev++;
      },
    },
    checks: [
      { kind: 'cmd', device: 'R1', run: 'show frame-relay pvc 102', regex: 'PVC STATUS = ACTIVE', label: 'The PVC to R2 is active' },
      { kind: 'cmd', device: 'R1', run: 'show frame-relay pvc 103', regex: 'PVC STATUS = ACTIVE', label: 'The PVC to R3 is active' },
      { kind: 'ospfNbr', device: 'R1', count: 2 },
      { kind: 'ping', from: 'R2', to: '3.3.3.3', label: 'R2 reaches the loopback of R3' },
    ],
  },
  {
    id: 'lab-73',
    num: 73,
    title: 'PPPoE: the router dials into the Internet provider',
    level: 'Advanced',
    topic: 'm8-ppp',
    objective: 'Many DSL and fibre lines want a login. Set R1 up as PPPoE client: it dials with name and password, gets its address from the provider, and translates the addresses of the LAN.',
    devices: ['2 x Router (R1 = yours, ISP = provider)', '1 x PC', '1 x Server in the Internet'],
    diagram: `PC1 --- [R1] G0/1 ----PPPoE---- G0/0 [ISP] G0/1 --- SRV 198.51.100.10
192.168.1.0/24  Dialer1: address from the provider`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24 },
      { device: 'R1', iface: 'Dialer1', ip: 'negotiated', mask: '255.255.255.255', note: 'user home, password secret1' },
      { device: 'SRV', iface: 'Fa0', ip: '198.51.100.10', mask: M24 },
    ],
    steps: [
      'R1, the port to the provider has no address: `interface g0/1`, `pppoe enable`, `pppoe-client dial-pool-number 1`, `no shutdown`.',
      'The dialer does the work: `interface dialer1`, `encapsulation ppp`, `ip address negotiated`, `dialer pool 1` (the same number as above).',
      'PPPoE needs 8 bytes of each frame: `ip mtu 1492`.',
      'The login: `ppp authentication chap callin`, `ppp chap hostname home`, `ppp chap password secret1`.',
      'Everything unknown goes out: `ip route 0.0.0.0 0.0.0.0 dialer1`.',
      'PAT for the LAN: `access-list 1 permit 192.168.1.0 0.0.0.255`, `ip nat inside source list 1 interface dialer1 overload`, `ip nat inside` on G0/0, `ip nat outside` on Dialer1.',
      '`show pppoe session` and `show ip interface brief`: Dialer1 has an address from 100.64.0.0. PC1 pings 198.51.100.10.',
    ],
    config: [{ device: 'R1', commands: 'interface g0/1\n pppoe enable\n pppoe-client dial-pool-number 1\n no shutdown\ninterface dialer1\n encapsulation ppp\n ip address negotiated\n ip mtu 1492\n dialer pool 1\n ppp authentication chap callin\n ppp chap hostname home\n ppp chap password secret1\n ip nat outside\ninterface g0/0\n ip nat inside\nexit\nip route 0.0.0.0 0.0.0.0 dialer1\naccess-list 1 permit 192.168.1.0 0.0.0.255\nip nat inside source list 1 interface dialer1 overload' }],
    verify: ['show pppoe session', 'show ip interface brief', 'show ip nat translations'],
    expected: `R1#show ip interface brief
Dialer1                100.64.0.10     YES IPCP   up                    up`,
    errors: ['"dialer pool" and "dial-pool-number" are different.', '"ip nat outside" on G0/1 instead of Dialer1.', 'MTU 1500: small pings work, big web pages hang.'],
    start: {
      devices: [at('PC1', 'pc', 0, 0.8), at('R1', 'router', 1.2, 0.8), at('ISP', 'router', 3, 0.8), at('SRV', 'server', 4.4, 0.8)],
      links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['R1', 'g0/1', 'ISP', 'g0/0', 'copper-cross'], ['SRV', 'fa0', 'ISP', 'g0/1', 'copper-cross']],
      config: {
        R1: `hostname R1\n${lan('g0/0', '192.168.1.1')}`,
        ISP: `hostname ISP\nusername home password secret1\nip local pool P 100.64.0.10 100.64.0.20\nbba-group pppoe G\n virtual-template 1\ninterface loopback0\n ip address 100.64.0.1 255.255.255.255\ninterface virtual-template 1\n ip unnumbered loopback0\n peer default ip address pool P\n ppp authentication chap\ninterface g0/0\n pppoe enable group G\n no shutdown\n${lan('g0/1', '198.51.100.1')}`,
      },
      hosts: { PC1: { ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' }, SRV: { ip: '198.51.100.10', mask: M24, gw: '198.51.100.1' } },
    },
    checks: [
      { kind: 'cmd', device: 'R1', run: 'show ip interface brief', regex: '^Dialer1 +100\\.64\\.', label: 'Dialer1 has an address from the provider' },
      { kind: 'config', device: 'R1', regex: '^ ip mtu 1492', label: 'The MTU fits PPPoE' },
      { kind: 'ping', from: 'PC1', to: '198.51.100.10', label: 'PC1 reaches the server in the Internet' },
    ],
  },
  {
    id: 'lab-74',
    num: 74,
    title: '802.1X: no login, no network',
    level: 'Advanced',
    topic: 'm5-aaa',
    objective: 'Anybody can plug a laptop into the wall socket of the meeting room. Close the port until the user has logged in. A RADIUS server checks name and password.',
    devices: ['1 x Switch (SW1)', '1 x Server (RADIUS)', '2 x PC'],
    diagram: `PC1 (asha) ---Fa0/1--- [SW1] .250 ---Fa0/24--- RADIUS .100
PC2 (guest) --Fa0/2---/
        10.0.0.0/24`,
    ipTable: [
      { device: 'SW1', iface: 'Vlan1', ip: '10.0.0.250', mask: M24 },
      { device: 'RADIUS', iface: 'Fa0', ip: '10.0.0.100', mask: M24, note: 'key Rad123, user asha / Net4567' },
      { device: 'PC1', iface: 'Fa0', ip: '10.0.0.1', mask: M24 },
      { device: 'PC2', iface: 'Fa0', ip: '10.0.0.2', mask: M24 },
    ],
    steps: [
      'The server is ready: RADIUS > Services > AAA knows the switch and the user asha.',
      'SW1: `aaa new-model`. Then the server: `radius server RAD`, `address ipv4 10.0.0.100 auth-port 1812 acct-port 1813`, `key Rad123`.',
      '`aaa authentication dot1x default group radius` and `dot1x system-auth-control`.',
      'The ports of the users: `interface range fa0/1 - 2`, `switchport mode access`, `authentication port-control auto`, `dot1x pae authenticator`. Not the port of the server!',
      'PC1 has lost the network. PC1 > **Config** > 802.1X: user `asha`, password `Net4567`, **Log in**.',
      '`show authentication sessions` and `show dot1x interface fa0/1`: AUTHORIZED. PC1 pings the server, PC2 does not.',
    ],
    config: [{ device: 'SW1', commands: 'aaa new-model\nradius server RAD\n address ipv4 10.0.0.100 auth-port 1812 acct-port 1813\n key Rad123\nexit\naaa authentication dot1x default group radius\ndot1x system-auth-control\ninterface range fa0/1 - 2\n switchport mode access\n authentication port-control auto\n dot1x pae authenticator' }],
    verify: ['show dot1x all', 'show authentication sessions', 'show dot1x interface fa0/1'],
    expected: `SW1#show authentication sessions
Interface  MAC Address     Method   Domain   Status         Session ID
Fa0/1      00a2.219c.41e4  dot1x    DATA     Authz Success  0A00000100000010`,
    errors: ['"dot1x system-auth-control" forgotten: every port stays open.', '802.1X on the port of the RADIUS server: nobody can log in any more.', 'Different keys on switch and server.', '"aaa new-model" changes the login of the console and VTY lines, too: create a local user first in real life.'],
    start: {
      devices: [at('PC1', 'pc', 0.6, 0.2), at('PC2', 'pc', 0.6, 1.5), at('SW1', 'switch', 2.2, 0.8), at('RADIUS', 'server', 3.8, 0.8)],
      links: [['PC1', 'fa0', 'SW1', 'f0/1'], ['PC2', 'fa0', 'SW1', 'f0/2'], ['RADIUS', 'fa0', 'SW1', 'f0/24']],
      config: { SW1: `hostname SW1\n${lan('vlan 1', '10.0.0.250')}` },
      hosts: { PC1: { ip: '10.0.0.1', mask: M24 }, PC2: { ip: '10.0.0.2', mask: M24 }, RADIUS: { ip: '10.0.0.100', mask: M24 } },
      servers: { RADIUS: { aaa: { enabled: true, clients: [{ name: 'SW1', ip: '10.0.0.250', key: 'Rad123', type: 'radius' }], users: [{ name: 'asha', password: 'Net4567' }] } } },
    },
    solveHosts: (t) => {
      t.devices.PC1.host!.dot1x = { on: true, user: 'asha', pw: 'Net4567' };
      t.rev++;
      dot1xTick(t, getState(t));
      t.rev++;
    },
    checks: [
      { kind: 'config', device: 'SW1', regex: '^dot1x system-auth-control', label: '802.1X is switched on' },
      { kind: 'cmd', device: 'SW1', run: 'show dot1x interface fa0/1', regex: 'Port Status += AUTHORIZED', label: 'asha is logged in on Fa0/1' },
      { kind: 'ping', from: 'PC1', to: '10.0.0.100' },
      { kind: 'ping', from: 'PC2', to: '10.0.0.100', expect: false, label: 'PC2 without a login gets nothing' },
    ],
  },
  {
    id: 'lab-75',
    num: 75,
    title: 'Zone-based firewall on a router',
    level: 'Advanced',
    topic: 'm8-firewalls',
    objective: 'The office may open web pages and ping the outside. Nobody from outside may start a connection. Build it with zones instead of access lists.',
    devices: ['1 x Router (R1)', '1 x PC (inside)', '1 x Server (outside)'],
    diagram: `PC1 .10 --- G0/0 [R1] G0/1 --- SRV .10
 zone INSIDE               zone OUTSIDE
192.168.1.0/24            203.0.113.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24, note: 'zone INSIDE' },
      { device: 'R1', iface: 'G0/1', ip: '203.0.113.1', mask: M24, note: 'zone OUTSIDE' },
    ],
    steps: [
      'Two zones: `zone security INSIDE`, `zone security OUTSIDE`.',
      'What traffic? `class-map type inspect match-any WEB`, `match protocol http`, `match protocol https`, `match protocol icmp`.',
      'What happens with it? `policy-map type inspect OUT-POLICY`, `class type inspect WEB`, `inspect`. "inspect" remembers the connection and lets the answer back.',
      'From where to where? `zone-pair security IN-OUT source INSIDE destination OUTSIDE`, `service-policy type inspect OUT-POLICY`.',
      'The ports: `interface g0/0`, `zone-member security INSIDE`; `interface g0/1`, `zone-member security OUTSIDE`.',
      'PC1 opens http://203.0.113.10 and pings it. SRV pings PC1: no answer, because there is no zone pair in this direction.',
      '`show policy-map type inspect zone-pair` counts the packets.',
    ],
    config: [{ device: 'R1', commands: 'zone security INSIDE\nexit\nzone security OUTSIDE\nexit\nclass-map type inspect match-any WEB\n match protocol http\n match protocol https\n match protocol icmp\nexit\npolicy-map type inspect OUT-POLICY\n class type inspect WEB\n  inspect\n exit\nexit\nzone-pair security IN-OUT source INSIDE destination OUTSIDE\n service-policy type inspect OUT-POLICY\nexit\ninterface g0/0\n zone-member security INSIDE\ninterface g0/1\n zone-member security OUTSIDE' }],
    verify: ['show zone security', 'show zone-pair security', 'show policy-map type inspect zone-pair'],
    expected: `R1#show zone security
zone self
  Description: System defined zone

zone INSIDE
  Member Interfaces:
    GigabitEthernet0/0`,
    errors: ['One port in a zone, the other in none: nothing goes between them.', '"pass" instead of "inspect": the answer does not come back.', '"match-all" with three protocols: no packet is all of them.', 'Traffic to the router itself belongs to the zone "self" and is allowed until you write a zone pair for it.'],
    start: {
      devices: [at('PC1', 'pc', 0.4, 0.8), at('R1', 'router', 2, 0.8), at('SRV', 'server', 3.6, 0.8)],
      links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['SRV', 'fa0', 'R1', 'g0/1', 'copper-cross']],
      config: { R1: `hostname R1\n${lan('g0/0', '192.168.1.1')}\n${lan('g0/1', '203.0.113.1')}` },
      hosts: { PC1: { ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' }, SRV: { ip: '203.0.113.10', mask: M24, gw: '203.0.113.1' } },
    },
    checks: [
      { kind: 'http', from: 'PC1', url: 'http://203.0.113.10', label: 'PC1 opens the web page' },
      { kind: 'ping', from: 'PC1', to: '203.0.113.10' },
      { kind: 'ping', from: 'SRV', to: '192.168.1.10', expect: false, label: 'Nobody starts a connection from outside' },
      { kind: 'cmd', device: 'R1', run: 'show zone-pair security', regex: 'IN-OUT', label: 'There is a zone pair' },
    ],
  },
  {
    id: 'lab-76',
    num: 76,
    title: 'First steps with a Cisco ASA',
    level: 'Advanced',
    topic: 'm8-firewalls',
    objective: 'Set a new ASA 5506-X up: three interfaces with security levels, NAT for the office, ping answers, and a web server in the DMZ that the Internet can reach.',
    devices: ['1 x Cisco ASA 5506-X', '1 x PC (inside)', '1 x Server (DMZ)', '1 x PC (outside)'],
    diagram: `PC1 .10 --- Gi1/2 inside(100) [ASA] outside(0) Gi1/1 --- PC9 .9
                             |  .1            203.0.113.0/24
                       Gi1/3 dmz(50) --- WEB .10
inside 192.168.1.0/24, dmz 172.16.0.0/24`,
    ipTable: [
      { device: 'ASA', iface: 'Gi1/1', ip: '203.0.113.1', mask: M24, note: 'outside, level 0' },
      { device: 'ASA', iface: 'Gi1/2', ip: '192.168.1.1', mask: M24, note: 'inside, level 100' },
      { device: 'ASA', iface: 'Gi1/3', ip: '172.16.0.1', mask: M24, note: 'dmz, level 50' },
    ],
    steps: [
      '`enable` (empty password), `configure terminal`. The commands are not the ones of a router.',
      '`interface g1/2`, `nameif inside` (gets level 100 by itself), `ip address 192.168.1.1 255.255.255.0`, `no shutdown`.',
      '`interface g1/1`, `nameif outside`, address 203.0.113.1. `interface g1/3`, `nameif dmz`, `security-level 50`, address 172.16.0.1. Both `no shutdown`.',
      'From a higher level to a lower one everything may go. PC1 opens http://203.0.113.9? Not yet: a NAT rule hides the office. `object network LAN`, `subnet 192.168.1.0 255.255.255.0`, `nat (inside,outside) dynamic interface`.',
      'The ASA does not remember pings. Teach it: `policy-map global_policy`, `class inspection_default`, `inspect icmp`.',
      'The web server gets a public address: `object network WEB`, `host 172.16.0.10`, `nat (dmz,outside) static 203.0.113.80`.',
      'From outside in, a list must allow it, with the REAL address: `access-list OUT extended permit tcp any object WEB eq www`, `access-group OUT in interface outside`.',
      'PC9 opens http://203.0.113.80. `show xlate`, `show nat`, `show access-list` tell what happened.',
    ],
    config: [{ device: 'ASA', commands: `interface g1/2\n nameif inside\n ip address 192.168.1.1 ${M24}\n no shutdown\ninterface g1/1\n nameif outside\n ip address 203.0.113.1 ${M24}\n no shutdown\ninterface g1/3\n nameif dmz\n security-level 50\n ip address 172.16.0.1 ${M24}\n no shutdown\nexit\nobject network LAN\n subnet 192.168.1.0 ${M24}\n nat (inside,outside) dynamic interface\nobject network WEB\n host 172.16.0.10\n nat (dmz,outside) static 203.0.113.80\nexit\npolicy-map global_policy\n class inspection_default\n  inspect icmp\nexit\nexit\naccess-list OUT extended permit tcp any object WEB eq www\naccess-group OUT in interface outside` }],
    verify: ['show nameif', 'show interface ip brief', 'show nat', 'show xlate', 'show access-list'],
    expected: `ASA#show nameif
Interface                Name                     Security
GigabitEthernet1/1       outside                    0
GigabitEthernet1/2       inside                   100
GigabitEthernet1/3       dmz                       50`,
    errors: ['An interface without "nameif" passes nothing.', 'The access list with the public address: since version 8.3 the ASA wants the real one.', 'Wildcard masks as on a router: the ASA wants normal subnet masks.', '"ip route" does not exist: it is "route outside 0 0 NEXT-HOP".'],
    start: {
      devices: [at('PC1', 'pc', 0.2, 0.6), { ...at('ASA', 'firewall', 2, 0.6), model: 'ASA5506-X' }, at('WEB', 'server', 2, 2), at('PC9', 'pc', 3.8, 0.6)],
      links: [['PC1', 'fa0', 'ASA', 'g1/2', 'copper-cross'], ['WEB', 'fa0', 'ASA', 'g1/3', 'copper-cross'], ['PC9', 'fa0', 'ASA', 'g1/1', 'copper-cross']],
      hosts: { PC1: { ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' }, WEB: { ip: '172.16.0.10', mask: M24, gw: '172.16.0.1' }, PC9: { ip: '203.0.113.9', mask: M24 } },
    },
    checks: [
      { kind: 'cmd', device: 'ASA', run: 'show nameif', regex: 'GigabitEthernet1/2 +inside +100', label: 'inside has the level 100' },
      { kind: 'cmd', device: 'ASA', run: 'show nameif', regex: 'GigabitEthernet1/3 +dmz +50', label: 'dmz has the level 50' },
      { kind: 'ping', from: 'PC1', to: '203.0.113.9', label: 'PC1 pings outside (with NAT, although PC9 has no gateway)' },
      { kind: 'http', from: 'PC9', url: 'http://203.0.113.80', label: 'PC9 opens the web server' },
      { kind: 'ping', from: 'PC9', to: '203.0.113.80', expect: false, label: 'Only the web page is open, no ping' },
      { kind: 'cmd', device: 'ASA', run: 'show running-config object', regex: 'nat \\(inside,outside\\) dynamic interface|subnet 192\\.168\\.1\\.0', label: 'There is an object for the LAN' },
    ],
  },
  {
    id: 'lab-77',
    num: 77,
    title: 'Remote access VPN: from home into the office',
    level: 'Advanced',
    topic: 'm5-vpn',
    objective: 'Asha works from home behind a normal Wi-Fi router. Set HQ up as Easy VPN server and connect the VPN client of the laptop, so that the file server in the office can be reached.',
    devices: ['1 x Router (HQ)', '1 x Server (FILES)', '1 x Internet', '1 x Home router', '1 x Laptop'],
    diagram: `FILES 10.1.0.5 --- [HQ] 203.0.113.2 --- (Internet) --- 198.51.100.2 [HOME] --- Laptop
                    office                                     at home`,
    ipTable: [
      { device: 'HQ', iface: 'G0/0', ip: '203.0.113.2', mask: M30, note: 'to the Internet' },
      { device: 'HQ', iface: 'G0/1', ip: '10.1.0.1', mask: M24 },
      { device: 'FILES', iface: 'Fa0', ip: '10.1.0.5', mask: M24 },
      { device: 'Laptop', iface: 'VPN', ip: '10.99.0.x', mask: '255.255.255.255', note: 'from the pool of HQ' },
    ],
    steps: [
      'HQ, who may come in: `aaa new-model`, `aaa authentication login VPNUSERS local`, `aaa authorization network VPNGROUP local`, `username asha password Home2026`.',
      'Addresses for the visitors: `ip local pool VPOOL 10.99.0.10 10.99.0.50`.',
      'Phase 1: `crypto isakmp policy 10`, `encryption aes`, `authentication pre-share`, `group 2`.',
      'The group: `access-list 120 permit ip 10.1.0.0 0.0.0.255 any`, `crypto isakmp client configuration group STAFF`, `key Group1`, `pool VPOOL`, `acl 120`. The list makes a split tunnel: only the office goes through the VPN.',
      'Phase 2: `crypto ipsec transform-set TS esp-aes esp-sha-hmac`, `crypto dynamic-map DYN 10`, `set transform-set TS`, `reverse-route`.',
      'All together: `crypto map M client authentication list VPNUSERS`, `crypto map M isakmp authorization list VPNGROUP`, `crypto map M client configuration address respond`, `crypto map M 10 ipsec-isakmp dynamic DYN`. Then `interface g0/0`, `crypto map M`.',
      'Laptop > **Tools** > **VPN client**: server 203.0.113.2, group STAFF with password Group1, user asha with password Home2026, **Connect**.',
      'Laptop: `ping 10.1.0.5`. In Packet flow you see the packet inside another one. `tracert 8.8.8.8` goes straight to the Internet (split tunnel).',
    ],
    config: [{ device: 'HQ', commands: 'aaa new-model\naaa authentication login VPNUSERS local\naaa authorization network VPNGROUP local\nusername asha password Home2026\nip local pool VPOOL 10.99.0.10 10.99.0.50\naccess-list 120 permit ip 10.1.0.0 0.0.0.255 any\ncrypto isakmp policy 10\n encryption aes\n authentication pre-share\n group 2\ncrypto isakmp client configuration group STAFF\n key Group1\n pool VPOOL\n acl 120\nexit\ncrypto ipsec transform-set TS esp-aes esp-sha-hmac\nexit\ncrypto dynamic-map DYN 10\n set transform-set TS\n reverse-route\nexit\ncrypto map M client authentication list VPNUSERS\ncrypto map M isakmp authorization list VPNGROUP\ncrypto map M client configuration address respond\ncrypto map M 10 ipsec-isakmp dynamic DYN\ninterface g0/0\n crypto map M' }],
    verify: ['ipconfig (Laptop: second address 10.99.0.x)', 'ping 10.1.0.5 (Laptop)', 'show running-config | section crypto'],
    expected: `C:\\>ping 10.1.0.5
Reply from 10.1.0.5: bytes=32 time<1ms TTL=127`,
    errors: ['The crypto map is not on the interface to the Internet.', 'Group password and user password mixed up.', 'Without "acl 120" everything of the laptop goes to the office, and there it needs a way back to the Internet.', 'No address pool in the group: the client gets no address.'],
    start: {
      devices: [at('FILES', 'server', 0, 0.6), at('HQ', 'router', 1.2, 0.6), at('NET', 'internet', 2.6, 0.6, 'Internet'), at('HOME', 'wrouter', 4, 0.6), at('LAP', 'laptop', 4, 2, 'Laptop')],
      links: [['FILES', 'fa0', 'HQ', 'g0/1', 'copper-cross'], ['HQ', 'g0/0', 'NET', 'Ethernet0', 'copper-cross'], ['HOME', 'Internet', 'NET', 'Ethernet1', 'copper-cross'], ['LAP', 'fa0', 'HOME', 'Ethernet1']],
      config: { HQ: `hostname HQ\ninterface g0/0\n ip address 203.0.113.2 ${M30}\n no shutdown\n${lan('g0/1', '10.1.0.1')}\nexit\nip route 0.0.0.0 0.0.0.0 203.0.113.1` },
      hosts: { FILES: { ip: '10.1.0.5', mask: M24, gw: '10.1.0.1' }, LAP: { dhcp: true } },
      wrouter: { HOME: { wanIp: '198.51.100.2', wanMask: M30, wanGateway: '198.51.100.1' } },
      dhcp: ['LAP'],
    },
    solveHosts: (t) => {
      t.devices.LAP.host!.vpn = { on: true, server: '203.0.113.2', group: 'STAFF', key: 'Group1', user: 'asha', pw: 'Home2026' };
      vpnConnect(t, t.devices.LAP);
    },
    checks: [
      { kind: 'cmd', device: 'LAP', run: 'ipconfig', regex: '10\\.99\\.0\\.\\d+', label: 'The laptop has an address of the office pool' },
      { kind: 'ping', from: 'LAP', to: '10.1.0.5', label: 'The laptop reaches the file server' },
      { kind: 'ping', from: 'LAP', to: '8.8.8.8', label: 'The Internet still works from home' },
      { kind: 'cmd', device: 'HQ', run: 'show running-config', regex: '^ acl 120', label: 'Split tunnel: only the office goes through the VPN' },
    ],
  },
  {
    id: 'lab-78',
    num: 78,
    title: 'Configure routers with Python and netmiko',
    level: 'Intermediate',
    topic: 'm6-python',
    objective: 'Three routers need the same lines: an NTP server and a banner. Do not type them three times: write one Python program on the PC that logs in to every router with SSH.',
    devices: ['3 x Router (SSH is ready: admin / cisco)', '1 x Switch', '1 x PC (ADMIN)'],
    diagram: `[R1] .1 --\\
[R2] .2 ----[SW1]---- ADMIN .10
[R3] .3 --/        192.168.1.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24 },
      { device: 'R2', iface: 'G0/0', ip: '192.168.1.2', mask: M24 },
      { device: 'R3', iface: 'G0/0', ip: '192.168.1.3', mask: M24 },
      { device: 'ADMIN', iface: 'Fa0', ip: '192.168.1.10', mask: M24 },
    ],
    steps: [
      'Test one login by hand first. ADMIN, Command Prompt: `ssh -l admin 192.168.1.1`, password cisco, then `exit`.',
      'ADMIN > **Tools** > **Python**. Choose the example "netmiko: show commands of several routers", put the three addresses into the list, and press **Run**.',
      'New program: a list with the addresses, and a list with the lines `ntp server 192.168.1.10` and `banner motd #Only for the network team#`.',
      'In a `for` loop: `ConnectHandler(...)`, then `send_config_set(lines)`, then `save_config()`.',
      'Run it. Read the output: every line shows the prompt of its router.',
      'Check on R2: `show running-config` has both lines. Run the program again: nothing gets worse. This is why one program is better than typing.',
    ],
    config: ['R1', 'R2', 'R3'].map((device) => ({ device, commands: 'ntp server 192.168.1.10\nbanner motd #Only for the network team#\ndo write memory' })),
    verify: ['show running-config', 'show startup-config', 'show users'],
    expected: `from netmiko import ConnectHandler

lines = ["ntp server 192.168.1.10", "banner motd #Only for the network team#"]
for ip in ["192.168.1.1", "192.168.1.2", "192.168.1.3"]:
    with ConnectHandler(device_type="cisco_ios", host=ip, username="admin", password="cisco") as ssh:
        print(ssh.send_config_set(lines))
        ssh.save_config()`,
    errors: ['NetmikoTimeoutException: wrong address, or SSH is not on at the router.', 'NetmikoAuthenticationException: wrong user name or password.', 'IndentationError: the lines inside a loop need four spaces.', 'The program changes the routers but does not save: after a restart everything is gone.'],
    start: {
      devices: [at('R1', 'router', 0.4, 0), at('R2', 'router', 0.4, 1), at('R3', 'router', 0.4, 2), at('SW1', 'switch', 2, 1), at('ADMIN', 'pc', 3.4, 1)],
      links: [['R1', 'g0/0', 'SW1', 'f0/1'], ['R2', 'g0/0', 'SW1', 'f0/2'], ['R3', 'g0/0', 'SW1', 'f0/3'], ['ADMIN', 'fa0', 'SW1', 'f0/10']],
      config: Object.fromEntries([1, 2, 3].map((n) => [`R${n}`, `hostname R${n}\n${lan('g0/0', `192.168.1.${n}`)}\nexit\n${SSH}`])),
      hosts: { ADMIN: { ip: '192.168.1.10', mask: M24 } },
    },
    checks: ['R1', 'R2', 'R3'].flatMap((device) => [
      { kind: 'config' as const, device, regex: '^ntp server 192\\.168\\.1\\.10', label: `${device} has the NTP server` },
      { kind: 'config' as const, device, regex: '^banner motd .*[Nn]etwork team', label: `${device} has the banner` },
      { kind: 'saved' as const, device },
    ]),
  },
  {
    id: 'lab-79',
    num: 79,
    title: 'Network controller: discovery, health and REST API',
    level: 'Advanced',
    topic: 'm6-controller',
    objective: 'A company wants one page for the whole network. Let the controller find both routers and the switch with CDP and SSH, configure all of them at once, and read the inventory with the REST API.',
    devices: ['2 x Router (R1, R2)', '1 x Switch (SW1)', '1 x Network Controller (NC)', '1 x PC (ADMIN)'],
    diagram: `ADMIN .10 --\\
NC .50 -----[SW1 .2]---- .1 [R1] ---10.0.0.0/30--- [R2]
           192.168.1.0/24`,
    ipTable: [
      { device: 'R1', iface: 'G0/0', ip: '192.168.1.1', mask: M24 },
      { device: 'R1', iface: 'G0/1', ip: '10.0.0.1', mask: M30 },
      { device: 'R2', iface: 'G0/1', ip: '10.0.0.2', mask: M30 },
      { device: 'SW1', iface: 'Vlan1', ip: '192.168.1.2', mask: M24 },
      { device: 'NC', iface: 'Gi0', ip: '192.168.1.50', mask: M24, gw: '192.168.1.1' },
    ],
    steps: [
      'R1 is ready for SSH, R2 and SW1 are not. On both: `ip domain-name office.local`, `crypto key generate rsa` (1024), `username admin privilege 15 secret cisco`, then `line vty 0 4` with `login local` and `transport input ssh`.',
      'ADMIN, Web Browser: open `http://192.168.1.50`. Login admin / Cisco123.',
      '**Discovery**: add the CLI login admin / cisco. Then start a discovery of the type CDP from 192.168.1.1. It must find R1, R2 and SW1.',
      '**Dashboard**, **Hosts** and **Topology**: compare with your own drawing.',
      '**Provision**: choose all devices and send `logging host 192.168.1.10`.',
      '**Path Trace** from 192.168.1.10 to 10.0.0.2: which ports does the packet use?',
      'ADMIN > **Tools** > **REST client**: `POST /api/v1/ticket`, then `GET /api/v1/network-device`. The ticket travels in the header `X-Auth-Token`.',
    ],
    config: ['R2', 'SW1', 'R1'].map((device) => ({ device, commands: `${device === 'R1' ? '' : `${SSH}\n`}logging host 192.168.1.10` })),
    verify: ['show ip ssh', 'show cdp neighbors detail', 'show running-config'],
    expected: `{
    "response": [
        {
            "hostname": "R1",
            "managementIpAddress": "192.168.1.1",
            "reachabilityStatus": "Reachable", ...`,
    errors: ['The controller has no default gateway: it never reaches R2.', 'A switch without an IP address on interface Vlan1 cannot be managed.', 'HTTP 401: the header X-Auth-Token is missing, or the ticket is older than one hour.', '"transport input telnet": the controller uses SSH, so the login fails.'],
    start: {
      devices: [at('ADMIN', 'pc', 0.4, 0.2), at('NC', 'controller', 0.4, 1.8), at('SW1', 'switch', 1.8, 1), at('R1', 'router', 3, 1), at('R2', 'router', 4.4, 1)],
      links: [['ADMIN', 'fa0', 'SW1', 'f0/1'], ['NC', 'gi0', 'SW1', 'f0/2'], ['R1', 'g0/0', 'SW1', 'g0/1'], ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross']],
      config: {
        R1: `hostname R1\n${lan('g0/0', '192.168.1.1')}\ninterface g0/1\n ip address 10.0.0.1 ${M30}\n no shutdown\nexit\n${SSH}`,
        R2: `hostname R2\ninterface g0/1\n ip address 10.0.0.2 ${M30}\n no shutdown\nexit\nip route 192.168.1.0 ${M24} 10.0.0.1`,
        SW1: `hostname SW1\ninterface vlan 1\n ip address 192.168.1.2 ${M24}\n no shutdown\nexit\nip default-gateway 192.168.1.1`,
      },
      hosts: { ADMIN: { ip: '192.168.1.10', mask: M24, gw: '192.168.1.1' }, NC: { ip: '192.168.1.50', mask: M24, gw: '192.168.1.1' } },
    },
    solveHosts: (t) => {
      const c = t.devices.NC;
      c.ctl!.creds.push({ id: c.ctl!.next++, user: 'admin', pw: 'cisco' });
      discover(t, c, { name: 'Office', type: 'CDP', from: '192.168.1.1', cred: c.ctl!.creds[0].id });
    },
    checks: [
      { kind: 'managed', device: 'NC', known: 'R1' },
      { kind: 'managed', device: 'NC', known: 'R2' },
      { kind: 'managed', device: 'NC', known: 'SW1' },
      { kind: 'config', device: 'R2', regex: '^logging (host )?192\\.168\\.1\\.10', label: 'R2 sends its log to ADMIN' },
      { kind: 'config', device: 'SW1', regex: '^logging (host )?192\\.168\\.1\\.10', label: 'SW1 sends its log to ADMIN' },
      { kind: 'ping', from: 'NC', to: '10.0.0.2' },
    ],
  },
  {
    id: 'lab-80',
    num: 80,
    title: 'Smart home: things, gateway and rules',
    level: 'Beginner',
    topic: 'm6-automation',
    objective: 'A small home gets smart: smoke must switch on the siren and open the window. In the evening the lamp goes on by itself. Connect the things to the home gateway and write the rules.',
    devices: ['1 x Home Gateway', '1 x Smartphone (PHONE)', 'Smoke detector, siren, window, light sensor, lamp'],
    diagram: `PHONE  ))        (( SMOKE, SIREN, WINDOW
        [Home Gateway]
          192.168.25.1   (( LIGHT, LAMP`,
    ipTable: [{ device: 'GW', iface: 'LAN', ip: '192.168.25.1', mask: M24, note: 'DHCP for all, Wi-Fi HomeGateway' }],
    steps: [
      'SIREN and LAMP use the wrong Wi-Fi name. Open each of them, **Config**, choose the network **HomeGateway** and press **Connect**. In **Control** it must say "Registered".',
      'PHONE, **IoT Monitor**: server `192.168.25.1`, user admin, password admin. You see five things. Switch the lamp.',
      '**Rules**, **New rule**: if SMOKE Smoke > 15, then SIREN On = yes and WINDOW Open = yes.',
      'A second rule switches back: if SMOKE Smoke < 5, then SIREN On = no and WINDOW Open = no.',
      'Third rule: if LIGHT Light < 20, then LAMP Light = On.',
      'Test it: the button with the temperature above the canvas opens the room. Pull Smoke to 60, then Daylight to 5.',
    ],
    config: [],
    verify: ['IoT Monitor (PHONE)', 'Room button above the canvas'],
    expected: `Rule 1   active
if SMOKE level > 15 then SIREN on = true, WINDOW on = true`,
    errors: ['The thing is not registered: wrong Wi-Fi, or no address from DHCP.', 'Only one rule for "on": nothing ever switches the siren off again.', 'The condition says "=" 15: the value jumps over 15 and the rule never fires.', 'All things in the office network: smart things belong into a VLAN or Wi-Fi of their own, because many of them are easy to attack.'],
    start: {
      devices: [at('GW', 'homegateway', 2, 0.8), { ...at('PHONE', 'smartphone', 0.6, 0.2) }, ...(['SMOKE:smoke', 'SIREN:siren', 'WINDOW:window', 'LIGHT:lightsensor', 'LAMP:lamp'].map((x, i) => ({ ...at(x.split(':')[0], 'thing', 0.4 + i * 0.85, 2.2), model: `T-${x.split(':')[1]}` })))],
      links: [],
      hosts: { PHONE: { dhcp: true, ssid: 'HomeGateway' }, SIREN: { ssid: 'NeighbourWiFi' }, LAMP: { ssid: 'NeighbourWiFi' } },
      prep: (t) => {
        bootThings(t);
        renew(t, 'PHONE');
      },
    },
    solveHosts: (t) => {
      for (const x of ['SIREN', 'LAMP']) t.devices[x].wifi = { ssid: 'HomeGateway' };
      t.rev++;
      bootThings(t);
      const rule = (id: string, dev: string, prop: string, op: string, val: number, then: [string, string, string | boolean][]) => t.devices.GW.iot!.rules.push({ id, name: id, on: true, if: [{ dev, prop, op, val }], then: then.map(([d, p, v]) => ({ dev: d, prop: p, val: v })) });
      rule('fire', 'SMOKE', 'level', '>', 15, [['SIREN', 'on', true], ['WINDOW', 'on', true]]);
      rule('calm', 'SMOKE', 'level', '<', 5, [['SIREN', 'on', false], ['WINDOW', 'on', false]]);
      rule('evening', 'LIGHT', 'light', '<', 20, [['LAMP', 'level', 'On']]);
    },
    checks: [
      { kind: 'ping', from: 'SIREN', to: '192.168.25.1', label: 'SIREN is in the home network' },
      { kind: 'ping', from: 'LAMP', to: '192.168.25.1', label: 'LAMP is in the home network' },
      { kind: 'rule', when: { smoke: 60 }, device: 'SIREN', prop: 'on', val: true, label: 'Smoke 60 %: the siren is on' },
      { kind: 'rule', when: { smoke: 60 }, device: 'WINDOW', prop: 'on', val: true, label: 'Smoke 60 %: the window opens' },
      { kind: 'rule', when: { smoke: 0 }, device: 'SIREN', prop: 'on', val: false, label: 'No smoke: the siren is off' },
      { kind: 'rule', when: { light: 5 }, device: 'LAMP', prop: 'level', val: 'On', label: 'Dark: the lamp is on' },
    ],
  },
];
