// Labs for the devices of 2.3.0: hub, IP phone, e-mail server, smartphone and tablet.
import type { Lab } from '../types';
import type { ScenarioSpec } from '../../engine/scenario';
import type { Topology } from '../../engine/types';
import { at, renew } from './helpers';

const M24 = '255.255.255.0';
const M30 = '255.255.255.252';

// ---------------------------------------------------------------------------
const hubNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 0.2), at('PC2', 'pc', 0, 1.8), at('HUB', 'hub', 1.5, 1, 'Hub1'), at('SW1', 'switch', 3, 1), at('PC3', 'pc', 4.5, 0.2), at('PC4', 'pc', 4.5, 1.8)],
  links: [
    ['PC1', 'fa0', 'HUB', 'Port1'],
    ['PC2', 'fa0', 'HUB', 'Port2'],
    ['HUB', 'Port8', 'SW1', 'fa0/1'],
    ['PC3', 'fa0', 'SW1', 'fa0/2'],
    ['PC4', 'fa0', 'SW1', 'fa0/3'],
  ],
  config: { SW1: 'hostname SW1\ninterface fa0/1\n switchport mode access\n switchport port-security\n speed 100\n duplex full' },
  hosts: { PC1: { ip: '192.168.1.11' }, PC2: { ip: '192.168.1.12' }, PC3: { ip: '192.168.1.13' }, PC4: { ip: '192.168.1.14' } },
});

// ---------------------------------------------------------------------------
const voiceNet = (): ScenarioSpec => ({
  devices: [at('R1', 'router', 1.6, 0), at('SW1', 'switch', 1.6, 1.5), at('Phone1', 'ipphone', 0.6, 2.6), at('Phone2', 'ipphone', 2.6, 2.6), at('PC1', 'pc', 0.6, 3.9), at('PC2', 'pc', 2.6, 3.9)],
  links: [
    ['R1', 'g0/0', 'SW1', 'g0/1'],
    ['Phone1', 'Switch', 'SW1', 'fa0/1'],
    ['Phone2', 'Switch', 'SW1', 'fa0/2'],
    ['PC1', 'fa0', 'Phone1', 'PC'],
    ['PC2', 'fa0', 'Phone2', 'PC'],
  ],
  config: { R1: 'hostname R1\ninterface g0/0\n no shutdown', SW1: 'hostname SW1' },
  hosts: { PC1: { dhcp: true }, PC2: { dhcp: true } },
});

// ---------------------------------------------------------------------------
const site = (name: string, lan: string, wan: string, dns: string) => `hostname ${name}
interface g0/0
 ip address ${lan}.1 ${M24}
 no shutdown
interface g0/1
 ip address ${wan} ${M30}
 no shutdown
exit
ip dhcp excluded-address ${lan}.1 ${lan}.9
ip dhcp pool PHONES
 network ${lan}.0 ${M24}
 default-router ${lan}.1
 option 150 ip ${lan}.1
exit
telephony-service
 max-ephones 5
 max-dn 5
 ip source-address ${lan}.1 port 2000
 auto assign 1 to 5
exit
${dns}`;
const twoSites = (): ScenarioSpec => ({
  devices: [at('Phone1', 'ipphone', 0, 0), at('Phone2', 'ipphone', 0, 1.6), at('SW1', 'switch', 1.2, 0.8), at('R1', 'router', 2.4, 0.8, 'HQ'), at('R2', 'router', 4, 0.8, 'Branch'), at('SW2', 'switch', 5.2, 0.8), at('Phone3', 'ipphone', 6.4, 0.8)],
  links: [
    ['Phone1', 'Switch', 'SW1', 'fa0/1'],
    ['Phone2', 'Switch', 'SW1', 'fa0/2'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
    ['R2', 'g0/0', 'SW2', 'g0/1'],
    ['Phone3', 'Switch', 'SW2', 'fa0/1'],
  ],
  config: {
    R1: site('HQ', '192.168.20', '10.0.0.1', 'ephone-dn 1\n number 101\n name Asha\nephone-dn 2\n number 102\n name Ravi'),
    R2: site('Branch', '192.168.30', '10.0.0.2', 'ephone-dn 1\n number 201\n name Sam'),
    SW1: 'hostname SW1',
    SW2: 'hostname SW2',
  },
});

// ---------------------------------------------------------------------------
const mailNet = (): ScenarioSpec => ({
  devices: [at('PC1', 'pc', 0, 0), at('PC2', 'pc', 0, 1.5), at('SW1', 'switch', 1.3, 0.75), at('SRV1', 'server', 1.3, 2.1, 'Shala-Server'), at('R1', 'router', 2.7, 0.75), at('SW2', 'switch', 4.1, 0.75), at('SRV2', 'server', 4.1, 2.1, 'Cafe-Server'), at('PC3', 'pc', 5.4, 0.75)],
  links: [
    ['PC1', 'fa0', 'SW1', 'fa0/1'],
    ['PC2', 'fa0', 'SW1', 'fa0/2'],
    ['SRV1', 'fa0', 'SW1', 'fa0/3'],
    ['SW1', 'g0/1', 'R1', 'g0/0'],
    ['R1', 'g0/1', 'SW2', 'g0/1'],
    ['SRV2', 'fa0', 'SW2', 'fa0/3'],
    ['PC3', 'fa0', 'SW2', 'fa0/1'],
  ],
  config: { R1: `hostname R1\ninterface g0/0\n ip address 192.168.1.1 ${M24}\n no shutdown\ninterface g0/1\n ip address 192.168.2.1 ${M24}\n no shutdown`, SW1: 'hostname SW1', SW2: 'hostname SW2' },
  hosts: {
    PC1: { ip: '192.168.1.11', gw: '192.168.1.1', dns: '192.168.1.10' },
    PC2: { ip: '192.168.1.12', gw: '192.168.1.1', dns: '192.168.1.10' },
    SRV1: { ip: '192.168.1.10', gw: '192.168.1.1', dns: '192.168.1.10' },
    SRV2: { ip: '192.168.2.10', gw: '192.168.2.1', dns: '192.168.1.10' },
    PC3: { ip: '192.168.2.11', gw: '192.168.2.1', dns: '192.168.1.10' },
  },
  servers: { SRV1: { dns: { enabled: true, records: [] } } },
});
const account = (t: Topology, id: string, name: string, domain: string) => {
  const user = name.toLowerCase();
  t.devices[id].mail = { name, email: `${user}@${domain}`, incoming: `mail.${domain}`, outgoing: `mail.${domain}`, user, password: `${user}123`, inbox: [], sent: [] };
};

// ---------------------------------------------------------------------------
const guestNet = (): ScenarioSpec => ({
  devices: [at('ISP', 'router', 4.4, 0, 'Internet-ISP'), at('R1', 'router', 2.9, 0), at('SW1', 'switch', 1.5, 1), at('SRV', 'server', 0, 1, 'Office-Server'), at('AP1', 'ap', 3.1, 1.6), at('Mobile1', 'smartphone', 2.3, 2.8), at('Tablet1', 'tablet', 4, 2.8)],
  links: [
    ['ISP', 'g0/1', 'R1', 'g0/1', 'copper-cross'],
    ['R1', 'g0/0', 'SW1', 'g0/1'],
    ['SRV', 'fa0', 'SW1', 'fa0/1'],
    ['AP1', 'g0', 'SW1', 'fa0/2'],
  ],
  config: {
    ISP: `hostname ISP\ninterface g0/1\n ip address 203.0.113.1 ${M30}\n no shutdown\ninterface lo0\n ip address 8.8.8.8 255.255.255.255\nexit\nip route 192.168.0.0 255.255.0.0 203.0.113.2`,
    R1: `hostname R1\ninterface g0/0\n no shutdown\ninterface g0/1\n ip address 203.0.113.2 ${M30}\n no shutdown\nexit\nip route 0.0.0.0 0.0.0.0 203.0.113.1`,
    SW1: 'hostname SW1',
  },
  hosts: { SRV: { ip: '192.168.10.10', gw: '192.168.10.1' }, Mobile1: { dhcp: true }, Tablet1: { dhcp: true } },
});

export const voiceLabs: Lab[] = [
  {
    id: 'lab-59',
    num: 59,
    title: 'Hub or switch: who can see the frame?',
    level: 'Beginner',
    topic: 'm1-switches',
    objective: 'An old hub is connected to a switch port. See the difference between a hub and a switch, then repair the port: the speed and duplex settings do not fit a hub, and port security allows only one MAC address.',
    devices: ['1 x Hub', '1 x Switch', '4 x PC'],
    diagram: `PC1 .11 --+                       +-- PC3 .13
          [Hub1]--Port8--Fa0/1--[SW1]
PC2 .12 --+                       +-- PC4 .14
LAN 192.168.1.0/24`,
    ipTable: [
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.11', mask: M24, note: 'Hub1 Port1' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.1.12', mask: M24, note: 'Hub1 Port2' },
      { device: 'PC3', iface: 'Fa0', ip: '192.168.1.13', mask: M24, note: 'SW1 Fa0/2' },
      { device: 'PC4', iface: 'Fa0', ip: '192.168.1.14', mask: M24, note: 'SW1 Fa0/3' },
    ],
    steps: [
      'PC1: `ping 192.168.1.12`. Open the packet flow and read the step of Hub1: the hub sends every frame out of **all** other ports, so SW1 gets it too. A hub has no MAC table.',
      'PC3: `ping 192.168.1.14`. Now read the steps of SW1: only the first ARP request goes to all ports. After that the switch knows the port and sends the frame only there.',
      'PC1: `ping 192.168.1.13`: no answer. SW1: `show interfaces status`: Fa0/1 is **err-disabled**. `show port-security interface fa0/1` tells the reason: the switch has seen PC1 **and** PC2 on this port, but only one MAC address is allowed.',
      'Allow two addresses: `interface fa0/1`, `switchport port-security maximum 2`. Bring the port back with `shutdown` and `no shutdown`. Both PCs reach PC3 now.',
      'There is a second problem. SW1: `show interfaces fa0/1`: the port is set to **full duplex**, but a hub works only with **half duplex**. Ping a few times and look again: the input errors and CRC errors grow. This is a duplex mismatch. Ping works, but every big file is slow.',
      'Repair it: `interface fa0/1`, `speed auto`, `duplex auto`. `show interfaces status` shows **a-half** now.',
      'Ping from both PCs, then `show mac address-table`: two MAC addresses on Fa0/1. That is how you find a hub (or a second switch) behind a port.',
    ],
    config: [{ device: 'SW1', commands: 'interface fa0/1\n speed auto\n duplex auto\n switchport port-security maximum 2\n shutdown\n no shutdown' }],
    verify: ['show interfaces fa0/1 (SW1)', 'show interfaces status (SW1)', 'show port-security interface fa0/1 (SW1)', 'show mac address-table (SW1)'],
    expected: `SW1#show interfaces status
Port      Name               Status       Vlan       Duplex  Speed  Type
Fa0/1                        connected    1          a-half  a-100  10/100BaseTX
Fa0/2                        connected    1          a-full  a-100  10/100BaseTX
Fa0/3                        connected    1          a-full  a-100  10/100BaseTX`,
    errors: ['Setting "duplex half" works too, but auto is better: after the hub is replaced by a switch, the port uses full duplex by itself.', 'The port stays err-disabled after the change: "shutdown" and "no shutdown" are needed.', 'Turning port security off instead of allowing the right number of addresses.'],
    start: hubNet(),
    checks: [
      { kind: 'cables', label: 'No duplex mismatch: every link runs without errors' },
      { kind: 'config', device: 'SW1', regex: '^ switchport port-security\\s*$', label: 'Port security is still on' },
      { kind: 'ping', from: 'PC1', to: 'PC3' },
      { kind: 'ping', from: 'PC2', to: 'PC4' },
      { kind: 'config', device: 'SW1', regex: 'switchport port-security maximum 2\\s*$', label: 'Exactly two MAC addresses are allowed on Fa0/1' },
    ],
  },
  {
    id: 'lab-60',
    num: 60,
    title: 'IP phones: voice VLAN, option 150 and numbers',
    level: 'Intermediate',
    topic: 'm8-voice',
    objective: 'Every desk has an IP phone, and the PC is connected to the phone. Put the PCs into VLAN 10 and the phones into the voice VLAN 20, and make R1 the call manager. Asha gets 101 and Ravi gets 102.',
    devices: ['1 x Router', '1 x Switch', '2 x IP phone', '2 x PC'],
    diagram: `         [R1]  G0/0.10  192.168.10.1
           |   G0/0.20  192.168.20.1
           |   trunk
         [SW1]
   Fa0/1 /    \\ Fa0/2
   [Phone1]  [Phone2]   voice VLAN 20
       |         |
      PC1       PC2     data VLAN 10`,
    ipTable: [
      { device: 'R1', iface: 'G0/0.10', ip: '192.168.10.1', mask: M24, note: 'data' },
      { device: 'R1', iface: 'G0/0.20', ip: '192.168.20.1', mask: M24, note: 'voice, call manager' },
      { device: 'PC1, PC2', iface: 'Fa0', ip: 'DHCP', mask: M24, note: 'VLAN 10' },
      { device: 'Phone1, Phone2', iface: 'Voice', ip: 'DHCP', mask: M24, note: 'VLAN 20' },
    ],
    steps: [
      'SW1: create VLAN 10 (DATA) and VLAN 20 (VOICE). `interface g0/1`: `switchport mode trunk`.',
      'SW1: `interface range fa0/1 - 2`, `switchport mode access`, `switchport access vlan 10`, `switchport voice vlan 20`. The switch tells the phone with **CDP**: "use VLAN 20". The phone tags its own frames, and the frames of the PC stay untagged.',
      'R1: router on a stick. `interface g0/0.10`, `encapsulation dot1q 10`, `ip address 192.168.10.1 255.255.255.0`. The same for `g0/0.20` with VLAN 20.',
      'R1: exclude the addresses .1 to .9 in both networks. Pool DATA for 192.168.10.0. Pool VOICE for 192.168.20.0 with one line more: `option 150 ip 192.168.20.1`. It tells the phone where its call manager is.',
      'R1: `telephony-service`, `max-ephones 5`, `max-dn 5`, `ip source-address 192.168.20.1 port 2000`, `auto assign 1 to 5`.',
      'R1: `ephone-dn 1`, `number 101`, `name Asha`. `ephone-dn 2`, `number 102`, `name Ravi`.',
      'PC1 and PC2: `ipconfig /renew`. Click Phone1: the display shows the number. Dial 102, click **Call**, open Phone2 and click **Answer**.',
      '`show ephone` lists the phones with MAC address, IP address and number. `show running-config`: the router has written the ephones into its configuration by itself (auto assign).',
      'No power adapter? With a PoE switch (for example 2960-24PC) the phone gets its power through the cable.',
    ],
    config: [
      { device: 'SW1', commands: 'vlan 10\n name DATA\nvlan 20\n name VOICE\nexit\ninterface range fa0/1 - 2\n switchport mode access\n switchport access vlan 10\n switchport voice vlan 20\ninterface g0/1\n switchport mode trunk' },
      {
        device: 'R1',
        commands: `interface g0/0.10\n encapsulation dot1q 10\n ip address 192.168.10.1 ${M24}\ninterface g0/0.20\n encapsulation dot1q 20\n ip address 192.168.20.1 ${M24}\nexit\nip dhcp excluded-address 192.168.10.1 192.168.10.9\nip dhcp excluded-address 192.168.20.1 192.168.20.9\nip dhcp pool DATA\n network 192.168.10.0 ${M24}\n default-router 192.168.10.1\nip dhcp pool VOICE\n network 192.168.20.0 ${M24}\n default-router 192.168.20.1\n option 150 ip 192.168.20.1\nexit\ntelephony-service\n max-ephones 5\n max-dn 5\n ip source-address 192.168.20.1 port 2000\n auto assign 1 to 5\nexit\nephone-dn 1\n number 101\n name Asha\nephone-dn 2\n number 102\n name Ravi`,
      },
    ],
    solveHosts: (t) => renew(t, 'PC1', 'PC2'),
    verify: ['show ephone (R1)', 'show telephony-service (R1)', 'show ip dhcp binding (R1)', 'show interfaces fa0/1 switchport (SW1)', 'show cdp neighbors (SW1)'],
    expected: `R1#show ephone
ephone-1[0] Mac:00C1.0043.2826 TCP socket:[1] activeLine:0 whisperLine:0 REGISTERED in SCCP ver 12/9
mediaActive:0 offhook:0 ringing:0 reset:0 reset_sent:0 debug:0
IP:192.168.20.10 49152 7960  keepalive 12 max_line 6
button 1: dn 1 number 101 CH1 IDLE
voice VLAN 20`,
    errors: ['The phone has an address but no number: "option 150" is missing in the pool of the voice VLAN.', 'The phone gets an address from 192.168.10.0: the port has no "switchport voice vlan 20", so the phone works untagged in the data VLAN.', '"ip source-address" is an address that R1 does not have.', '"max-dn" is 0 by default. Without it no ephone-dn can be created.', 'The numbers are the wrong way round: with auto assign the phone that registers first gets the first free number. `no ephone 1` and `no ephone 2`: both phones register again, Phone1 first.'],
    start: voiceNet(),
    checks: [
      { kind: 'dhcp', device: 'PC1', label: 'PC1 (behind Phone1) gets an address from DHCP' },
      { kind: 'config', device: 'SW1', regex: '^ switchport voice vlan 20', label: 'SW1 has the voice VLAN 20 on the ports' },
      { kind: 'phone', device: 'Phone1', number: '101' },
      { kind: 'phone', device: 'Phone2', number: '102' },
      { kind: 'call', from: 'Phone1', number: '102', label: 'Phone1 calls 102' },
      { kind: 'ping', from: 'PC1', to: 'PC2' },
    ],
  },
  {
    id: 'lab-61',
    num: 61,
    title: 'Call the branch: dial-peer between two routers',
    level: 'Advanced',
    topic: 'm8-voice',
    objective: 'Both offices have their own call manager. Inside the office the phones work. Now HQ (numbers 1xx) and Branch (numbers 2xx) want to call each other over the WAN link.',
    devices: ['2 x Router', '2 x Switch', '3 x IP phone'],
    diagram: `Phone1 101 --+
             [SW1]--[HQ]      192.168.20.0/24
Phone2 102 --+       |
                     |  10.0.0.0/30
                     |
Phone3 201 --[SW2]--[Branch]  192.168.30.0/24`,
    ipTable: [
      { device: 'HQ', iface: 'G0/0', ip: '192.168.20.1', mask: M24, note: 'phones 1xx' },
      { device: 'HQ', iface: 'G0/1', ip: '10.0.0.1', mask: M30, note: 'WAN' },
      { device: 'Branch', iface: 'G0/0', ip: '192.168.30.1', mask: M24, note: 'phones 2xx' },
      { device: 'Branch', iface: 'G0/1', ip: '10.0.0.2', mask: M30, note: 'WAN' },
    ],
    steps: [
      'Click Phone1 and dial 102: it works. Dial 201: HQ does not know this number.',
      'The routers need a way to the other phones first. HQ: `ip route 192.168.30.0 255.255.255.0 10.0.0.2`. Branch: `ip route 192.168.20.0 255.255.255.0 10.0.0.1`. The voice packets run directly from phone to phone, not through the call manager.',
      'HQ: `dial-peer voice 2 voip`, `destination-pattern 2..`, `session target ipv4:192.168.30.1`. Read it like a route: "numbers that start with 2 and have three digits: ask the router 192.168.30.1". A dot stands for any one digit.',
      'Branch: `dial-peer voice 1 voip`, `destination-pattern 1..`, `session target ipv4:192.168.20.1`.',
      'Dial 201 on Phone1, answer on Phone3. Then the other way round: Phone3 calls 102.',
      '`show dial-peer voice summary` lists the patterns.',
      'Try it: take the route away on Branch and call 201 from Phone1. Phone3 still rings, because HQ talks to Branch over the WAN network. But the voice packets of Phone3 do not find the way back. This is the typical "one-way audio" ticket. Put the route back at the end.',
    ],
    config: [
      { device: 'R1', commands: `ip route 192.168.30.0 ${M24} 10.0.0.2\ndial-peer voice 2 voip\n destination-pattern 2..\n session target ipv4:192.168.30.1` },
      { device: 'R2', commands: `ip route 192.168.20.0 ${M24} 10.0.0.1\ndial-peer voice 1 voip\n destination-pattern 1..\n session target ipv4:192.168.20.1` },
    ],
    verify: ['show dial-peer voice summary (HQ)', 'show ephone registered (Branch)', 'show ip route (HQ, Branch)'],
    expected: `HQ#show dial-peer voice summary
dial-peer hunt 0
TAG    TYPE  MIN  OPER DEST-PATTERN      PREF SESS-TARGET
2      voip  up   up   2..               0    ipv4:192.168.30.1`,
    errors: ['"destination-pattern 2" matches only the number 2. For 201 you need three signs: "2..".', 'The session target is the address of the other call manager, not of a phone.', 'A dial-peer on only one side: calls work in one direction.', 'No route to the phone network of the other side: the phone rings, but nobody hears anything.'],
    start: twoSites(),
    checks: [
      { kind: 'call', from: 'Phone1', number: '102', label: 'Calls inside HQ still work' },
      { kind: 'call', from: 'Phone1', number: '201', label: 'HQ calls Branch (101 -> 201)' },
      { kind: 'call', from: 'Phone3', number: '102', label: 'Branch calls HQ (201 -> 102)' },
      { kind: 'config', device: 'R1', regex: '^ destination-pattern 2', label: 'HQ has a dial-peer for the numbers 2xx' },
      { kind: 'config', device: 'R2', regex: '^ destination-pattern 1', label: 'Branch has a dial-peer for the numbers 1xx' },
    ],
  },
  {
    id: 'lab-62',
    num: 62,
    title: 'E-mail between two companies: SMTP, POP3 and MX',
    level: 'Intermediate',
    topic: 'm8-mail',
    objective: 'The school shala.local and the cafe cafe.local each get an e-mail server. Asha and Ravi write to each other, and Asha writes to Sam in the cafe. The DNS server must say which server takes the mail of each domain.',
    devices: ['2 x Server', '1 x Router', '2 x Switch', '3 x PC'],
    diagram: `shala.local  192.168.1.0/24
  PC1 Asha .11, PC2 Ravi .12
  Shala-Server .10 (mail + DNS) --[SW1]--+
                                         |
                                       [R1]
                                         |
cafe.local  192.168.2.0/24               |
  PC3 Sam .11                            |
  Cafe-Server .10 (mail) ---------[SW2]--+`,
    ipTable: [
      { device: 'Shala-Server', iface: 'Fa0', ip: '192.168.1.10', mask: M24, note: 'mail.shala.local, DNS server for all' },
      { device: 'Cafe-Server', iface: 'Fa0', ip: '192.168.2.10', mask: M24, note: 'mail.cafe.local' },
      { device: 'PC1', iface: 'Fa0', ip: '192.168.1.11', mask: M24, note: 'asha@shala.local' },
      { device: 'PC2', iface: 'Fa0', ip: '192.168.1.12', mask: M24, note: 'ravi@shala.local' },
      { device: 'PC3', iface: 'Fa0', ip: '192.168.2.11', mask: M24, note: 'sam@cafe.local' },
    ],
    steps: [
      'Shala-Server → Services → **Email**: switch it on, domain `shala.local`, users asha (asha123) and ravi (ravi123).',
      'Cafe-Server → Services → **Email**: domain `cafe.local`, user sam (sam123).',
      'Shala-Server → Services → **DNS**: A records mail.shala.local → 192.168.1.10 and mail.cafe.local → 192.168.2.10.',
      'PC1 → **Email** → Account: name Asha, address asha@shala.local, incoming and outgoing server mail.shala.local, user asha, password asha123, **Save account**. The same for Ravi on PC2, and for Sam on PC3 with mail.cafe.local.',
      'PC1 writes to ravi@shala.local. PC2 clicks **Receive**. Look at the packet flow: sending uses **SMTP (TCP 25)**, receiving uses **POP3 (TCP 110)**.',
      'PC1 writes to sam@cafe.local: refused. The server of the school finds no **MX record** for cafe.local, so it does not know which server takes the mail.',
      'Add the **MX** records on the DNS server: cafe.local → 10 mail.cafe.local and shala.local → 10 mail.shala.local. Send again, and Sam can answer too.',
    ],
    config: [],
    solveHosts: (t) => {
      const [a, b] = [t.devices.SRV1.services!, t.devices.SRV2.services!];
      a.mail = { enabled: true, domain: 'shala.local', users: [{ name: 'asha', password: 'asha123' }, { name: 'ravi', password: 'ravi123' }], boxes: {} };
      b.mail = { enabled: true, domain: 'cafe.local', users: [{ name: 'sam', password: 'sam123' }], boxes: {} };
      a.dns.records.push({ name: 'mail.shala.local', type: 'A', value: '192.168.1.10' }, { name: 'mail.cafe.local', type: 'A', value: '192.168.2.10' }, { name: 'cafe.local', type: 'MX', value: '10 mail.cafe.local' }, { name: 'shala.local', type: 'MX', value: '10 mail.shala.local' });
      account(t, 'PC1', 'Asha', 'shala.local');
      account(t, 'PC2', 'Ravi', 'shala.local');
      account(t, 'PC3', 'Sam', 'cafe.local');
      t.rev++;
    },
    verify: ['nslookup mail.shala.local (PC1)', 'nslookup -type=mx cafe.local (PC1)', 'telnet 192.168.1.10 25 (PC1)'],
    expected: `C:\\>nslookup -type=mx cafe.local
cafe.local    MX preference = 10, mail exchanger = mail.cafe.local

C:\\>telnet 192.168.1.10 25
Connecting To 192.168.1.10...
220 Shala-Server SMTP server ready`,
    errors: ['The MX record points to a name. That name needs an A record too.', 'Sending works, receiving does not: a wrong user name or password in the account. The mail waits on the server.', 'The Cafe-Server has no DNS server in its Config: it cannot find the MX record of shala.local when Sam answers.', 'The user on the server is "asha", not "asha@shala.local".', 'Nothing arrives and you do not know why: `telnet mail.shala.local 25` tests SMTP, `telnet mail.shala.local 110` tests POP3.'],
    start: mailNet(),
    checks: [
      { kind: 'dns', from: 'PC1', name: 'mail.shala.local', ip: '192.168.1.10', label: 'mail.shala.local has an address' },
      { kind: 'mail', from: 'PC1', to: 'PC2', label: 'Asha writes to Ravi (same domain)' },
      { kind: 'record', from: 'PC1', name: 'cafe.local', type: 'MX', value: 'mail.cafe.local', label: 'MX record of cafe.local' },
      { kind: 'mail', from: 'PC1', to: 'PC3', label: 'Asha writes to Sam (another domain)' },
      { kind: 'mail', from: 'PC3', to: 'PC1', label: 'Sam answers Asha' },
    ],
  },
  {
    id: 'lab-63',
    num: 63,
    title: 'Guest Wi-Fi: a smartphone and a tablet in two networks',
    level: 'Intermediate',
    topic: 'm2-wlan-config',
    objective: 'One access point, two Wi-Fi networks: the smartphone of the staff joins "Office" (VLAN 10), the tablet of a visitor joins "Guest" (VLAN 30). Guests may use the Internet, but they must not reach the office.',
    devices: ['2 x Router', '1 x Switch', '1 x Access point', '1 x Server', '1 x Smartphone', '1 x Tablet'],
    diagram: `Office-Server .10 --Fa0/1--[SW1]--G0/1--[R1]
                             |            | G0/1
              Fa0/2 (trunk)  |          [ISP] 8.8.8.8
                             |
                           [AP1]
      Office = VLAN 10    /     \\   Guest = VLAN 30
                Smartphone       Tablet`,
    ipTable: [
      { device: 'R1', iface: 'G0/0.10', ip: '192.168.10.1', mask: M24, note: 'Office' },
      { device: 'R1', iface: 'G0/0.30', ip: '192.168.30.1', mask: M24, note: 'Guest' },
      { device: 'Office-Server', iface: 'Fa0', ip: '192.168.10.10', mask: M24, gw: '192.168.10.1' },
      { device: 'Mobile1, Tablet1', iface: 'Wireless0', ip: 'DHCP', mask: M24 },
    ],
    steps: [
      'SW1: VLAN 10 (OFFICE) and VLAN 30 (GUEST). Fa0/1 is an access port in VLAN 10. **Fa0/2 to the access point and G0/1 to the router are trunks**: they carry both VLANs.',
      'R1: sub-interfaces `g0/0.10` and `g0/0.30`, and one DHCP pool for each network. Leave the addresses .1 to .20 out.',
      'AP1 → Config: SSID **Office**, WPA2, password `Office123`, VLAN 10. A second SSID **Guest**, WPA2, password `Guest2027`, VLAN 30.',
      'Mobile1 → Config → Wi-Fi: SSID Office with its password, **Connect**. Tablet1: SSID Guest. Then **Renew** (DHCP) on both. The tablet must get an address from 192.168.30.0.',
      'Test before the lock: Tablet1 can ping the server 192.168.10.10. That is the problem.',
      'R1: `ip access-list extended GUESTS`, `deny ip any 192.168.0.0 0.0.255.255`, `permit ip any any`. Put it where the guests come in: `interface g0/0.30`, `ip access-group GUESTS in`.',
      'Test again: Tablet1 reaches 8.8.8.8, but not the server. Mobile1 reaches both.',
    ],
    config: [
      { device: 'SW1', commands: 'vlan 10\n name OFFICE\nvlan 30\n name GUEST\nexit\ninterface fa0/1\n switchport mode access\n switchport access vlan 10\ninterface fa0/2\n switchport mode trunk\ninterface g0/1\n switchport mode trunk' },
      {
        device: 'R1',
        commands: `interface g0/0.10\n encapsulation dot1q 10\n ip address 192.168.10.1 ${M24}\ninterface g0/0.30\n encapsulation dot1q 30\n ip address 192.168.30.1 ${M24}\nexit\nip dhcp excluded-address 192.168.10.1 192.168.10.20\nip dhcp excluded-address 192.168.30.1 192.168.30.20\nip dhcp pool OFFICE\n network 192.168.10.0 ${M24}\n default-router 192.168.10.1\nip dhcp pool GUEST\n network 192.168.30.0 ${M24}\n default-router 192.168.30.1\nexit\nip access-list extended GUESTS\n deny ip any 192.168.0.0 0.0.255.255\n permit ip any any\nexit\ninterface g0/0.30\n ip access-group GUESTS in`,
      },
    ],
    solveHosts: (t) => {
      t.devices.AP1.ssids = [
        { ssid: 'Office', security: 'wpa2-psk', password: 'Office123', vlan: 10 },
        { ssid: 'Guest', security: 'wpa2-psk', password: 'Guest2027', vlan: 30 },
      ];
      t.devices.Mobile1.wifi = { ssid: 'Office', password: 'Office123' };
      t.devices.Tablet1.wifi = { ssid: 'Guest', password: 'Guest2027' };
      t.rev++;
      renew(t, 'Mobile1', 'Tablet1');
    },
    verify: ['show interfaces trunk (SW1)', 'show ip dhcp binding (R1)', 'show access-lists (R1)', 'ipconfig (Mobile1, Tablet1)'],
    expected: `R1#show access-lists
Extended IP access list GUESTS
    10 deny ip any 192.168.0.0 0.0.255.255 (4 match(es))
    20 permit ip any any (4 match(es))`,
    errors: ['An access port to the access point: it tags the frames of both networks, so it needs a trunk.', 'The tablet shows 169.254.x.x: no DHCP pool for VLAN 30, or VLAN 30 does not exist on the switch.', 'The access list on g0/0.10 or in direction out: it blocks the wrong traffic.', 'Only "deny" lines: at the end there is always an invisible "deny ip any any", so guests lose the Internet too.'],
    start: guestNet(),
    checks: [
      { kind: 'dhcp', device: 'Mobile1', label: 'The smartphone gets an address from DHCP' },
      { kind: 'dhcp', device: 'Tablet1', label: 'The tablet gets an address from DHCP' },
      { kind: 'ping', from: 'Mobile1', to: '192.168.10.10', label: 'The smartphone reaches the office server' },
      { kind: 'ping', from: 'Mobile1', to: '8.8.8.8', label: 'The smartphone reaches the Internet' },
      { kind: 'ping', from: 'Tablet1', to: '8.8.8.8', label: 'The tablet of the guest reaches the Internet' },
      { kind: 'ping', from: 'Tablet1', to: '192.168.10.10', expect: false, label: 'The tablet cannot reach the office server' },
      { kind: 'trunk', device: 'SW1', iface: 'fa0/2' },
    ],
  },
];
