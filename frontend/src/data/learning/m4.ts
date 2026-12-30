import type { Module } from '../types';

export const m4: Module = {
  id: 'm4',
  num: 4,
  title: 'IP Services',
  weight: '10%',
  intro: 'The services that make a network usable: DHCP, DNS, NAT/PAT, NTP, SNMP, Syslog, QoS, SSH, FTP and TFTP.',
  topics: [
    {
      id: 'm4-dhcp',
      title: 'DHCP',
      en: `**DHCP** automatically gives hosts an **IP address, mask, default gateway and DNS server**. Uses **UDP 67 (server) / 68 (client)**.

**DORA** process:
1. **Discover** - client broadcasts (src 0.0.0.0, dst 255.255.255.255).
2. **Offer** - server offers an address.
3. **Request** - client broadcasts that it accepts the offer.
4. **Acknowledge** - server confirms; lease starts.

Cisco router as DHCP server:
\`\`\`
ip dhcp excluded-address 192.168.10.1 192.168.10.10
ip dhcp pool VLAN10
 network 192.168.10.0 255.255.255.0
 default-router 192.168.10.1
 dns-server 192.168.1.10
\`\`\`
**DHCP relay**: broadcasts do not cross routers, so for a server on another subnet configure \`ip helper-address <server-ip>\` on the **client-facing** interface (the router fills in *giaddr* so the server picks the correct pool).

A router interface can also be a DHCP client: \`ip address dhcp\`.`,
      hi: `**DHCP** host ko apne aap **IP, mask, gateway, DNS** deta hai. UDP 67/68.

**DORA**: Discover (broadcast) -> Offer -> Request -> Acknowledge.

Router par: \`ip dhcp pool\`, \`network\`, \`default-router\`, \`dns-server\`, aur gateway/servers ke IPs ko \`ip dhcp excluded-address\` se bahar rakho.

Server doosre subnet mein ho to client wale interface par \`ip helper-address <server-ip>\` (DHCP relay) lagao - broadcast router cross nahi karta.`,
      example: 'PCs in VLAN 20 get 169.254.x.x. The DHCP server is in VLAN 99. Fix: on the VLAN 20 gateway (G0/0.20) add "ip helper-address 192.168.99.10".',
      diagram: `PC(DHCP) --[SW]-- G0/0 [R1] G0/1 ---- DHCP Server
          broadcast   ip helper-address -> unicast`,
      commands: [
        ['ip dhcp pool LAN', 'Create a pool'],
        ['network 192.168.1.0 255.255.255.0', 'Pool range'],
        ['default-router 192.168.1.1', 'Gateway for clients'],
        ['ip dhcp excluded-address 192.168.1.1 192.168.1.10', 'Reserve static addresses'],
        ['ip helper-address 10.0.0.10', 'Relay DHCP to another subnet'],
        ['show ip dhcp binding', 'Leases given out'],
        ['ipconfig /renew', 'PC: request an address'],
      ],
      mistakes: ['Forgetting default-router - clients get an IP but cannot leave the subnet.', 'Not excluding the gateway address (address conflict).', 'helper-address on the wrong interface (must be the one facing the clients).', 'Pool network does not match the interface subnet.'],
      quiz: [
        { q: 'What is the correct order of DHCP messages?', o: ['Request, Offer, Discover, Ack', 'Discover, Offer, Request, Ack', 'Discover, Request, Offer, Ack', 'Offer, Discover, Ack, Request'], a: 1, e: 'DORA.' },
        { q: 'Where should "ip helper-address" be configured?', o: ['On the DHCP server', 'On the router interface that receives client broadcasts', 'On the switch access port', 'In the DHCP pool'], a: 1, e: 'On the client-side gateway interface.' },
        { q: 'Which UDP port does the DHCP server listen on?', o: ['53', '67', '68', '69'], a: 1, e: 'Server 67, client 68.' },
      ],
      exercise: 'Do Lab 16. Then move the DHCP server behind another router and make it work with ip helper-address.',
      labs: ['lab-16'],
    },
    {
      id: 'm4-dns',
      title: 'DNS',
      en: `**DNS** translates **names to IP addresses** (www.example.com -> 93.184.216.34). Queries use **UDP 53** (TCP 53 for large replies and zone transfers).

Record types: **A** (IPv4), **AAAA** (IPv6), **CNAME** (alias), **MX** (mail server), **NS** (name server), **PTR** (reverse lookup).

Resolution: the client asks its configured DNS server (recursive resolver); the resolver queries root -> TLD (.com) -> authoritative servers and caches the answer for its TTL.

On Cisco devices:
- \`ip domain-lookup\` (default on) - unknown words typed at the CLI are treated as hostnames ("Translating..."). Disable with \`no ip domain-lookup\` in labs.
- \`ip name-server 8.8.8.8\` - DNS server for the router itself.
- \`ip host R2 10.0.12.2\` - static local name table.

Troubleshoot: if \`ping 8.8.8.8\` works but \`ping www.example.com\` fails, the problem is DNS (wrong/missing DNS server or record).`,
      hi: `**DNS** naam ko IP mein badalta hai. UDP 53.

Records: **A** (IPv4), **AAAA** (IPv6), **CNAME** (alias), **MX** (mail), **NS** (DNS server), **PTR** (IP se naam).

Agar \`ping 8.8.8.8\` chal raha hai par \`ping www.example.com\` nahi, to problem **DNS** mein hai - PC ka DNS server galat ya record missing.

Lab mein \`no ip domain-lookup\` lagao taaki galat command type karne par router "Translating..." mein atak na jaaye.`,
      example: 'PC> nslookup www.office.local returns 192.168.1.10 from server 192.168.1.10. After changing the PC DNS to 192.168.1.99 (no server), nslookup times out but ping 192.168.1.10 still works.',
      commands: [
        ['nslookup www.example.com', 'PC: query DNS'],
        ['ip name-server 8.8.8.8', 'Router DNS server'],
        ['ip host SERVER1 192.168.1.10', 'Static hostname on a router'],
        ['no ip domain-lookup', 'Stop CLI typos being resolved as hostnames'],
      ],
      mistakes: ['Clients pointing to a DNS server that is not reachable.', 'Record typo (www.offce.local).', 'Blaming routing when only names fail.'],
      quiz: [
        { q: 'Which DNS record maps a name to an IPv4 address?', o: ['AAAA', 'A', 'MX', 'PTR'], a: 1, e: 'A = IPv4, AAAA = IPv6.' },
        { q: 'A user can ping 8.8.8.8 but not www.example.com. What is the most likely issue?', o: ['Default gateway', 'DNS', 'NAT', 'Duplex'], a: 1, e: 'IP connectivity works; name resolution fails.' },
      ],
      exercise: 'Add a DNS record on a server, point a PC to it, and use nslookup and the Web Browser by name. Lab 42 practises all record types.',
      labs: ['lab-42'],
    },
    {
      id: 'm4-nat',
      title: 'NAT',
      en: `**NAT (Network Address Translation)** changes IP addresses as packets pass the router - mostly to let **private (RFC 1918) addresses** reach the Internet.

Terms:
- **Inside local**: real private IP of the host (192.168.1.10).
- **Inside global**: public IP that represents the host (203.0.113.5).
- **Outside global / local**: address of the remote host (usually the same).

Types:
- **Static NAT**: one-to-one, permanent; used to publish a server: \`ip nat inside source static 192.168.1.10 203.0.113.5\`
- **Dynamic NAT**: one-to-one from a **pool**: \`ip nat pool PUB 203.0.113.10 203.0.113.20 netmask 255.255.255.0\` + \`ip nat inside source list 1 pool PUB\`. When the pool is exhausted, new hosts fail.
- **PAT / overload**: many-to-one using ports (next topic).

Always mark interfaces: \`ip nat inside\` (LAN) and \`ip nat outside\` (WAN).`,
      hi: `**NAT** private IP ko public IP mein badalta hai taaki LAN ke hosts Internet use kar sakein.

- **Inside local** = PC ka private IP, **inside global** = public IP.
- **Static NAT**: 1-to-1, server publish karne ke liye.
- **Dynamic NAT**: pool se 1-to-1; pool khatam = naye hosts fail.
- **PAT (overload)**: bahut saare hosts ek public IP (ports ke saath).

Interfaces par \`ip nat inside\` aur \`ip nat outside\` lagana **zaroori** hai.`,
      example: 'Web server 192.168.1.10 published as 203.0.113.5: Internet users browse http://203.0.113.5, the router translates the destination to 192.168.1.10.',
      diagram: `LAN 192.168.1.0/24 --(inside) [R1] (outside)-- Internet
inside local 192.168.1.10  <->  inside global 203.0.113.5`,
      commands: [
        ['ip nat inside', 'Mark the LAN interface'],
        ['ip nat outside', 'Mark the WAN interface'],
        ['ip nat inside source static 192.168.1.10 203.0.113.5', 'Static NAT'],
        ['show ip nat translations', 'Current translations'],
        ['show ip nat statistics', 'Hits/misses and interfaces'],
        ['clear ip nat translation *', 'Clear dynamic translations'],
      ],
      mistakes: ['Swapping inside and outside.', 'ACL for NAT not matching the LAN subnet.', 'Pool too small for dynamic NAT.', 'Expecting NAT to fix missing routes.'],
      quiz: [
        { q: 'In NAT terminology, what is the private address of an inside host called?', o: ['Inside global', 'Inside local', 'Outside local', 'Outside global'], a: 1, e: 'Inside local = actual address of the inside host.' },
        { q: 'Which NAT type is used to make an internal web server reachable from the Internet at a fixed public IP?', o: ['Dynamic NAT', 'PAT', 'Static NAT', 'NAT64'], a: 2, e: 'Static one-to-one mapping.' },
      ],
      exercise: 'Do Lab 23, then check "show ip nat translations" after pinging 8.8.8.8 from two PCs.',
      labs: ['lab-23'],
    },
    {
      id: 'm4-pat',
      title: 'PAT (NAT overload)',
      en: `**PAT (Port Address Translation)**, also called **NAT overload**, lets **many inside hosts share one public IP**. The router keeps a table of *inside local IP:port* <-> *inside global IP:port*.

Most common configuration (use the WAN interface address):
\`\`\`
access-list 1 permit 192.168.0.0 0.0.255.255
ip nat inside source list 1 interface g0/1 overload
interface g0/0
 ip nat inside
interface g0/1
 ip nat outside
\`\`\`
Or with a pool: \`ip nat inside source list 1 pool PUB overload\`.

Home routers do exactly this. "show ip nat translations" shows entries like \`icmp 203.0.113.2:1 192.168.1.10:1 8.8.8.8:1 8.8.8.8:1\`.`,
      hi: `**PAT / NAT overload** mein **bahut saare hosts ek public IP** share karte hain - port number se alag pehchaane jaate hain. Ghar ka Wi-Fi router yahi karta hai.

Config: ACL se LAN match karo -> \`ip nat inside source list 1 interface g0/1 overload\` -> inside/outside mark karo.`,
      example: 'Three PCs ping 8.8.8.8: the router shows three translations, all with inside global 203.0.113.2 but different ports.',
      commands: [
        ['access-list 1 permit 192.168.1.0 0.0.0.255', 'Which inside hosts may be translated'],
        ['ip nat inside source list 1 interface g0/1 overload', 'PAT using the WAN IP'],
        ['show ip nat translations', 'Port-based translations'],
      ],
      mistakes: ['Forgetting the word "overload" (becomes dynamic NAT with a single address - only one host works).', 'ACL with a subnet mask instead of a wildcard.', 'Missing default route to the ISP.'],
      quiz: [
        { q: 'Which keyword enables PAT?', o: ['pat', 'overload', 'extendable', 'port'], a: 1, e: '"overload" turns on port translation.' },
        { q: 'What allows many hosts to share one public IP with PAT?', o: ['Different MAC addresses', 'Unique source port numbers', 'VLAN tags', 'TTL values'], a: 1, e: 'The router tracks translations by port.' },
      ],
      exercise: 'Do Lab 24. Remove "overload" and see what happens when two PCs ping the Internet.',
      labs: ['lab-24'],
    },
    {
      id: 'm4-ntp',
      title: 'NTP & network time',
      en: `**NTP (Network Time Protocol, UDP 123)** synchronizes clocks. Correct time is essential for **log correlation**, certificates and authentication.

- **Stratum**: distance from the reference clock (stratum 0 = atomic/GPS clock, stratum 1 = server attached to it). Lower is better; 16 = unsynchronized.
- Cisco device as client: \`ntp server 192.168.1.10\`. As server: \`ntp master 3\` (approximate in PacketShala).
- \`show ntp status\`, \`show ntp associations\`, \`show clock\`.
- \`clock timezone IST 5 30\` sets the local time zone; \`service timestamps log datetime msec\` adds time stamps to logs.`,
      hi: `**NTP** (UDP 123) sab devices ka time sync karta hai - logs match karne aur certificates ke liye zaroori.

**Stratum** = reference clock se doori (kam = better). Router par \`ntp server <ip>\`, check: \`show ntp status\`.`,
      example: 'R1 "ntp server 192.168.1.10" where the server has NTP enabled: "show ntp status" says "Clock is synchronized". Disable NTP on the server and it becomes unsynchronized.',
      commands: [
        ['ntp server 192.168.1.10', 'Use an NTP server'],
        ['show ntp status', 'Synchronized or not'],
        ['show clock', 'Current time'],
      ],
      mistakes: ['NTP server unreachable (routing/ACL).', 'Forgetting time zones when comparing logs.'],
      quiz: [
        { q: 'Which port does NTP use?', o: ['TCP 123', 'UDP 123', 'UDP 161', 'UDP 514'], a: 1, e: 'NTP = UDP 123.' },
        { q: 'What does a lower stratum number mean?', o: ['Less accurate', 'Closer to the reference clock', 'More hops to the client', 'Unsynchronized'], a: 1, e: 'Stratum counts hops from the reference.' },
      ],
      exercise: 'Enable NTP on a server, configure "ntp server" on a router and check show ntp status.',
    },
    {
      id: 'm4-snmp',
      title: 'SNMP',
      en: `**SNMP (Simple Network Management Protocol)** lets a **manager (NMS)** monitor and configure **agents** (routers, switches, servers).

- **UDP 161**: manager polls the agent (Get / GetNext / GetBulk / Set).
- **UDP 162**: agent sends **Traps** or **Informs** (acknowledged) to the manager when something happens.
- Data is organised in the **MIB**, each variable identified by an **OID**.
- Versions: **v1/v2c** use plain-text **community strings** (RO / RW); **v3** adds authentication and encryption (authPriv) - recommended.

\`\`\`
snmp-server community PacketShalaRO RO
snmp-server location Mumbai-DC
snmp-server contact noc@example.com
\`\`\`
Try it: on a PC open **Tools > MIB browser**, or type \`snmpwalk -v 2c -c PacketShalaRO 192.168.1.1 interfaces\` in the Command Prompt. The Packet flow shows that everybody on the way can read the community of v2c; with SNMPv3 *authPriv* nothing can be read. \`snmp-server enable traps\` and \`snmp-server host 192.168.1.20 version 2c PacketShalaRO\` send traps to the PC.`,
      hi: `**SNMP** se monitoring software (NMS) devices ko monitor karta hai. UDP **161** (poll), **162** (traps). Data **MIB** mein, har item ka **OID**.

v1/v2c mein **community string** (password jaisa, plain text). **v3** secure hai (authentication + encryption).`,
      example: 'A monitoring server polls interface counters every 5 minutes (UDP 161) and receives a trap (UDP 162) when a link goes down.',
      commands: [
        ['snmp-server community PacketShalaRO RO', 'Read-only community (v2c)'],
        ['show snmp community', 'List communities (PacketShala)'],
      ],
      mistakes: ['Using "public"/"private" default communities.', 'Giving RW access unnecessarily.', 'Confusing 161 (polling) and 162 (traps).'],
      quiz: [
        { q: 'Which SNMP version provides authentication and encryption?', o: ['v1', 'v2c', 'v3', 'All'], a: 2, e: 'SNMPv3 authPriv.' },
        { q: 'Which message does an agent send unsolicited to the manager?', o: ['Get', 'Set', 'Trap', 'GetBulk'], a: 2, e: 'Traps (and Informs) are agent-initiated.' },
      ],
      exercise: 'Configure a read-only community and a location on a router. Read sysLocation.0 and ifOperStatus from a PC with snmpget and snmpwalk. Then add a read-write community and shut an interface with snmpset (ifAdminStatus.N i 2).',
    },
    {
      id: 'm4-syslog',
      title: 'Syslog',
      en: `**Syslog** (UDP 514) sends device log messages to a central server.

Message format: \`*Mar 1 00:12:01: %LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to down\` -> **facility** (LINK), **severity** (3), **mnemonic** (UPDOWN), description.

**Severity levels** (0 most severe) - "**E**very **A**wesome **C**isco **E**ngineer **W**ill **N**eed **I**ce cream **D**aily":
| 0 Emergency | 1 Alert | 2 Critical | 3 Error | 4 Warning | 5 Notification | 6 Informational | 7 Debugging |

\`logging trap 4\` sends levels 0-4. Destinations: console, \`terminal monitor\` (vty), buffer (\`show logging\`), and \`logging host 192.168.1.20\`.`,
      hi: `**Syslog** (UDP 514) device ke log messages central server par bhejta hai.

Severity: 0 Emergency, 1 Alert, 2 Critical, 3 Error, 4 Warning, 5 Notification, 6 Informational, 7 Debugging. (Kam number = zyada serious.)

\`logging host <ip>\` se server par bhejo; \`logging trap 4\` matlab 0-4 level bhejo.`,
      example: 'R1 "logging host 192.168.1.20"; shut an interface - the server Services > SYSLOG tab shows the %LINK message.',
      commands: [
        ['logging host 192.168.1.20', 'Send logs to a server'],
        ['logging trap warnings', 'Severity threshold'],
        ['show logging', 'Local log buffer'],
        ['terminal monitor', 'Show logs in an SSH session'],
      ],
      mistakes: ['Expecting debug messages at "logging trap 4".', 'Reversing severity order (0 is the worst).'],
      quiz: [
        { q: 'Which syslog severity level is "Warning"?', o: ['2', '3', '4', '5'], a: 2, e: '4 = Warning.' },
        { q: 'With "logging trap 3", which levels are sent?', o: ['3 only', '0-3', '3-7', '4-7'], a: 1, e: 'The configured level and all more severe ones.' },
      ],
      exercise: 'Enable Syslog on a server, add "logging host" on a router, then shut/no shut an interface and read the messages on the server.',
    },
    {
      id: 'm4-qos',
      title: 'QoS',
      en: `**QoS (Quality of Service)** gives important traffic (voice, video) better treatment when links are congested.

Voice needs: one-way delay < **150 ms**, jitter < **30 ms**, loss < **1%**.

QoS tools:
- **Classification & marking**: identify traffic and mark it - Layer 2 **CoS** (3 bits in the 802.1Q tag), Layer 3 **DSCP** (6 bits; **EF = 46** for voice, AF classes, CS values).
- **Trust boundary**: where the network starts trusting markings (usually the IP phone / access switch).
- **Queuing**: LLQ (priority queue for voice) + CBWFQ (bandwidth guarantees for classes).
- **Congestion avoidance**: WRED drops some low-priority packets early.
- **Policing** (drops/re-marks excess traffic) vs **shaping** (buffers excess, adds delay).

Try it: two PCs behind a router with a slow serial line. In **Tools > Traffic generator** start a *Voice call* on one PC and a *UDP flood* on the other: the words are missing. Then give the voice its priority queue:

\`\`\`
class-map VOICE
 match ip dscp ef
policy-map WAN
 class VOICE
  priority 128
 class class-default
  fair-queue
interface s0/1/0
 service-policy output WAN
\`\`\`
The voice is good again, although the line is still full. \`show policy-map interface\` counts both classes.`,
      hi: `**QoS** congestion ke time important traffic (voice/video) ko priority deta hai.

Voice ko chahiye: delay < 150 ms, jitter < 30 ms, loss < 1%.

Tools: **marking** (CoS L2, **DSCP** L3, voice = **EF 46**), **queuing** (LLQ priority queue), **policing** (extra drop) vs **shaping** (extra ko buffer).

Khud try karo: PC mein **Tools > Traffic generator** se ek *Voice call* aur doosre PC se *UDP flood* chalao. Line bhar jaati hai aur awaaz kharab. Phir router par \`priority 128\` wali policy lagao: awaaz phir se saaf.`,
      example: 'Branch WAN 10 Mbps: LLQ reserves 2 Mbps for EF voice, CBWFQ guarantees 3 Mbps for business apps, and the rest is best effort.',
      mistakes: ['Thinking QoS creates bandwidth.', 'Confusing policing (drops) and shaping (delays).', 'Trusting markings from user PCs.'],
      quiz: [
        { q: 'Which DSCP value is recommended for voice traffic?', o: ['AF41', 'CS1', 'EF (46)', 'Default (0)'], a: 2, e: 'Expedited Forwarding = 46.' },
        { q: 'Which QoS tool buffers excess traffic instead of dropping it?', o: ['Policing', 'Shaping', 'Marking', 'WRED'], a: 1, e: 'Shaping delays traffic to conform to a rate.' },
      ],
      exercise: 'Build the network of the example, fill the line with the traffic generator and repair the voice with LLQ. Then switch on "mls qos" on the switch and see why the voice gets bad again until you add "mls qos trust dscp" on the port of the PC (the trust boundary).',
    },
    {
      id: 'm4-ssh',
      title: 'SSH remote access',
      en: `**SSH (TCP 22)** provides **encrypted** remote CLI access. **Telnet (TCP 23)** sends everything, including passwords, in **plain text** - avoid it.

SSH configuration on a router/switch:
\`\`\`
hostname R1                         ! must not be "Router"
ip domain-name packetshala.local         ! needed to generate keys
crypto key generate rsa modulus 2048
ip ssh version 2
username admin privilege 15 secret Cisco123
line vty 0 4
 login local
 transport input ssh
\`\`\`
A switch also needs an **SVI with an IP** (\`interface vlan 1\`) and \`ip default-gateway\` to be reachable.

From a PC: \`ssh -l admin 192.168.1.1\`. Verify with \`show ip ssh\` and \`show ssh\`.`,
      hi: `**SSH** (TCP 22) encrypted remote login hai. **Telnet** (TCP 23) password bhi plain text mein bhejta hai - mat use karo.

Steps: hostname -> \`ip domain-name\` -> \`crypto key generate rsa\` (modulus 1024+ for SSHv2) -> \`username ... secret\` -> \`line vty 0 4\` mein \`login local\` + \`transport input ssh\`.

Switch ke liye SVI par IP aur \`ip default-gateway\` bhi chahiye.`,
      example: 'PC> ssh -l admin 192.168.1.1 -> Password: Cisco123 -> R1# . With "transport input telnet" the SSH attempt is refused.',
      commands: [
        ['ip domain-name packetshala.local', 'Domain for the RSA key name'],
        ['crypto key generate rsa modulus 2048', 'Create RSA keys (enables SSH)'],
        ['ip ssh version 2', 'Use SSHv2 only'],
        ['username admin secret Cisco123', 'Local user'],
        ['transport input ssh', 'Allow only SSH on vty lines'],
        ['show ip ssh', 'SSH status and version'],
      ],
      mistakes: ['No domain name -> key generation fails.', 'Key smaller than 768 bits -> SSHv2 not available.', '"login" instead of "login local" on vty.', 'Switch without an SVI IP/gateway.'],
      quiz: [
        { q: 'Which command is required before "crypto key generate rsa" works?', o: ['ip ssh version 2', 'ip domain-name', 'transport input ssh', 'login local'], a: 1, e: 'Keys are named hostname.domain.' },
        { q: 'Which line command authenticates SSH users against local usernames?', o: ['login', 'login local', 'password cisco', 'aaa new-model'], a: 1, e: '"login local" uses the local user database.' },
      ],
      exercise: 'Do Lab 22, then try telnet from the PC and explain the result.',
      labs: ['lab-22'],
    },
    {
      id: 'm4-ftp-tftp',
      title: 'FTP & TFTP',
      en: `Both transfer files, e.g. IOS images and configuration backups.

| | FTP | TFTP |
|---|---|---|
| Transport | TCP 21 (control), 20 (data, active mode) | UDP 69 |
| Authentication | username/password | none |
| Features | directory listing, resume | get/put only |
| Use | general file transfer | quick config/IOS copy in a lab or trusted LAN |

Back up a configuration:
\`\`\`
R1# copy running-config tftp:
Address or name of remote host []? 192.168.1.10
Destination filename [r1-confg]?
\`\`\`
Restore: \`copy tftp: running-config\` (merges). In PacketShala the file appears in the server's Services > TFTP tab.`,
      hi: `**FTP** (TCP 20/21) mein login hota hai, **TFTP** (UDP 69) mein koi login nahi - simple aur fast.

Config backup: \`copy running-config tftp:\` -> server IP -> filename. PacketShala mein file server ke Services > TFTP tab mein dikhegi.`,
      example: 'Before an upgrade, the engineer backs up R1 to the TFTP server 192.168.1.10 as "r1-confg".',
      commands: [
        ['copy running-config tftp:', 'Back up the config to a TFTP server'],
        ['ftp 192.168.1.10', 'PC: open FTP, then dir, put FILE, get FILE, quit'],
        ['copy running-config ftp:', 'Router: needs "ip ftp username" and "ip ftp password"'],
      ],
      mistakes: ['Using TFTP across untrusted networks (no security).', 'TFTP service disabled on the server.', 'ACL blocking UDP 69.'],
      quiz: [
        { q: 'Which transport and port does TFTP use?', o: ['TCP 21', 'UDP 69', 'TCP 69', 'UDP 21'], a: 1, e: 'TFTP = UDP 69.' },
        { q: 'Which protocol supports user authentication?', o: ['TFTP', 'FTP', 'Both', 'Neither'], a: 1, e: 'FTP has username/password; TFTP has none.' },
      ],
      exercise: 'Enable TFTP on a server and back up a router configuration to it. Then do the same with SCP (Lab 41): it needs a login and is encrypted.',
      labs: ['lab-41'],
    },
    {
      id: 'm4-time-services',
      title: 'Network time services & device management',
      en: `Good time and management hygiene:
- Configure **NTP** on all devices from the same reliable source (internal stratum-2 servers that sync to public pools).
- Add **timestamps** to logs: \`service timestamps log datetime msec\`.
- Set the **time zone** consistently (\`clock timezone\`), or use UTC everywhere.
- Use **NTP authentication** in production to stop rogue time sources.
- Combine **NTP + Syslog + SNMP**: correct time lets you correlate an outage across many devices.
- The hardware/software clock can be set manually with \`clock set 10:00:00 1 Jan 2026\` (exec mode) when no NTP server is available.`,
      hi: `Sab devices ko ek hi NTP source se sync karo, logs mein timestamps lagao, time zone ek jaisa rakho. NTP + Syslog + SNMP saath mein - sahi time se outage ka exact sequence pata chalta hai.`,
      example: 'Three switches log a spanning-tree change "at the same time" - only because all use NTP can you see which happened first.',
      commands: [
        ['service timestamps log datetime msec', 'Time stamps in log messages (stored, approximated)'],
        ['clock set 10:00:00 1 Jan 2026', 'Set the clock manually'],
      ],
      mistakes: ['Devices with different clocks - impossible to correlate logs.', 'Using an unreliable Internet source without authentication.'],
      quiz: [
        { q: 'Why is NTP important for troubleshooting?', o: ['It speeds up routing', 'It lets logs from many devices be correlated in time', 'It encrypts syslog', 'It replaces SNMP'], a: 1, e: 'Accurate time stamps let you correlate events.' },
      ],
      exercise: 'Write in Notes a "management baseline" for a router: NTP, logging host, SNMP RO community, SSH only.',
    },
  ],
};
