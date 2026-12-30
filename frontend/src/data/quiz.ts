// Quiz bank = all topic quizzes from the learning modules + extra exam-style
// questions below. All questions are original practice questions written for
// PacketShala - they are NOT real Cisco exam questions.
import type { QuizQ } from './types';
import { ALL_TOPICS, MODULES } from './learning';
import { DRAG_QUESTIONS, OUTPUT_QUESTIONS } from './quiz2';

export interface QuizItem extends QuizQ {
  id: string;
  topic: string; // topic id
  module: string; // module id
}

type X = [topic: string, q: QuizQ];
const EXTRA: X[] = [
  ['m1-osi', { q: 'At which OSI layer does a router make forwarding decisions?', o: ['Layer 1', 'Layer 2', 'Layer 3', 'Layer 4'], a: 2, e: 'Routers forward packets based on the destination IP address - a Layer 3 (Network) function.' }],
  ['m1-osi', { q: 'Which PDU name belongs to the Transport layer?', o: ['Frame', 'Packet', 'Segment', 'Bit'], a: 2, e: 'Transport = segment (TCP) / datagram (UDP); Network = packet; Data link = frame; Physical = bits.' }],
  ['m1-ipv4', { q: 'Which address is a private (RFC 1918) address?', o: ['172.32.1.1', '172.20.5.4', '192.169.1.1', '11.0.0.1'], a: 1, e: 'Private ranges: 10.0.0.0/8, 172.16.0.0/12 (172.16-172.31) and 192.168.0.0/16. 172.20.5.4 is inside 172.16.0.0/12.' }],
  ['m1-ipv4', { q: 'How many usable hosts does a /27 subnet provide?', o: ['14', '30', '32', '62'], a: 1, e: '/27 leaves 5 host bits: 2^5 = 32 addresses - 2 (network + broadcast) = 30 usable.' }],
  ['m1-ipv4', { q: 'What is the broadcast address of 10.1.1.70/26?', o: ['10.1.1.63', '10.1.1.127', '10.1.1.255', '10.1.1.95'], a: 1, e: '/26 blocks are 64 wide: 0, 64, 128... 10.1.1.70 is in 10.1.1.64/26 whose broadcast is 10.1.1.127.' }],
  ['m1-ipv4', { q: 'Which mask equals /21?', o: ['255.255.240.0', '255.255.248.0', '255.255.252.0', '255.255.255.248'], a: 1, e: '/21 = 8+8+5 bits; the third octet is 11111000 = 248.' }],
  ['m1-ipv6', { q: 'Which is the correct compression of 2001:0DB8:0000:0000:0000:0000:0000:0001?', o: ['2001:DB8::1', '2001:DB8:0::0:1::', '2001::DB8::1', '2001:DB8:1'], a: 0, e: 'Drop leading zeros in each group and replace ONE run of all-zero groups with "::".' }],
  ['m1-ipv6', { q: 'Which IPv6 prefix identifies link-local addresses?', o: ['2000::/3', 'FC00::/7', 'FE80::/10', 'FF00::/8'], a: 2, e: 'FE80::/10 = link-local; FC00::/7 = unique local; 2000::/3 = global unicast; FF00::/8 = multicast.' }],
  ['m1-tcpudp', { q: 'Which two applications normally use UDP? (Choose two.)', o: ['HTTP', 'DNS queries', 'SSH', 'TFTP'], a: [1, 3], e: 'DNS queries (port 53) and TFTP (port 69) use UDP. HTTP and SSH use TCP.' }],
  ['m1-tcpudp', { q: 'What does the TCP three-way handshake consist of?', o: ['SYN, ACK, FIN', 'SYN, SYN-ACK, ACK', 'ACK, SYN, RST', 'HELLO, OFFER, ACK'], a: 1, e: 'Client SYN → server SYN-ACK → client ACK, then data flows.' }],
  ['m1-arp', { q: 'PC1 wants to send to a host in ANOTHER subnet. Whose MAC address does PC1 ARP for?', o: ['The destination host', 'Its default gateway', 'The DNS server', 'Broadcast FFFF.FFFF.FFFF'], a: 1, e: 'Off-subnet traffic is sent to the gateway, so PC1 needs the gateway\'s MAC. The destination IP stays the remote host.' }],
  ['m1-ethernet', { q: 'What does a switch do with a frame whose destination MAC is not in its MAC table?', o: ['Drops it', 'Floods it out all ports in the VLAN except the incoming one', 'Sends it to the router', 'Sends an ARP request'], a: 1, e: 'Unknown unicast frames are flooded within the VLAN.' }],
  ['m1-cabling', { q: 'Which cable type would you use between a router Ethernet port and a PC without auto-MDIX?', o: ['Straight-through', 'Crossover', 'Rollover', 'Serial'], a: 1, e: 'Router and PC are "like" devices (both transmit on the same pins), so they need a crossover cable when auto-MDIX is not available.' }],
  ['m1-duplex', { q: 'One side is set to full duplex, the other to half duplex. What is a typical symptom?', o: ['The link stays down', 'Late collisions and slow performance', 'A VLAN mismatch message', 'STP blocks the port'], a: 1, e: 'A duplex mismatch keeps the link up but causes collisions (late collisions on the half-duplex side) and poor performance.' }],
  ['m1-wireless', { q: 'Which 2.4 GHz channels do not overlap?', o: ['1, 5, 9', '1, 6, 11', '2, 7, 12', '1, 2, 3'], a: 1, e: 'In the 2.4 GHz band only channels 1, 6 and 11 (in most regions) are non-overlapping.' }],
  ['m2-vlan', { q: 'What does a VLAN create?', o: ['A separate collision domain only', 'A separate broadcast domain', 'A new routing protocol', 'A physical LAN'], a: 1, e: 'Each VLAN is its own broadcast domain; communication between VLANs requires routing.' }],
  ['m2-trunk', { q: 'Which command shows which VLANs are allowed and active on a trunk?', o: ['show vlan brief', 'show interfaces trunk', 'show ip interface brief', 'show mac address-table'], a: 1, e: '`show interfaces trunk` lists trunking ports, native VLAN, allowed VLANs and VLANs in STP forwarding state.' }],
  ['m2-native', { q: 'How are frames in the native VLAN sent on an 802.1Q trunk?', o: ['With a 4-byte tag', 'Untagged', 'Encrypted', 'With an ISL header'], a: 1, e: 'Native VLAN frames are sent untagged; a native VLAN mismatch merges two VLANs and is reported by CDP.' }],
  ['m2-intervlan', { q: 'On a router-on-a-stick, which command associates sub-interface G0/0.20 with VLAN 20?', o: ['switchport access vlan 20', 'encapsulation dot1Q 20', 'vlan 20', 'ip vlan 20'], a: 1, e: 'Under the sub-interface: `encapsulation dot1Q 20`, then the IP address that becomes the VLAN 20 gateway.' }],
  ['m2-intervlan', { q: 'A Layer 3 switch has SVIs but VLANs still cannot reach each other. What is the most likely missing command?', o: ['no shutdown on the trunk', 'ip routing', 'spanning-tree portfast', 'switchport mode trunk'], a: 1, e: 'Without `ip routing` a multilayer switch does not route between its SVIs.' }],
  ['m2-etherchannel', { q: 'Which pair of LACP modes will form an EtherChannel?', o: ['passive / passive', 'active / passive', 'auto / auto', 'on / active'], a: 1, e: 'LACP: active+active or active+passive. passive+passive never negotiates. "on" does not negotiate and must be on both sides.' }],
  ['m2-stp', { q: 'How is the STP root bridge elected?', o: ['Highest MAC address', 'Lowest bridge ID (priority, then MAC)', 'Most ports', 'Highest IP address'], a: 1, e: 'Lowest bridge ID wins: priority first (default 32768 + VLAN), then lowest MAC as tie-breaker.' }],
  ['m2-stp', { q: 'What does `spanning-tree bpduguard enable` do when a BPDU arrives on a PortFast port?', o: ['Ignores it', 'Puts the port in err-disabled state', 'Makes the switch root', 'Converts the port to a trunk'], a: 1, e: 'BPDU Guard err-disables the port, protecting the topology from switches plugged into access ports.' }],
  ['m2-rstp', { q: 'Which RSTP port role is a backup for the root port?', o: ['Designated', 'Alternate', 'Disabled', 'Edge'], a: 1, e: 'In RSTP an alternate port is a pre-calculated backup path to the root (replaces the root port quickly).' }],
  ['m2-cdp', { q: 'Which command shows neighbouring Cisco devices with their IP addresses and platforms?', o: ['show cdp neighbors detail', 'show ip route', 'show arp', 'show version'], a: 0, e: '`show cdp neighbors detail` includes the neighbour\'s IP address, platform and IOS version.' }],
  ['m2-wlan-arch', { q: 'In a split-MAC architecture, which device handles real-time functions like beacons?', o: ['WLC', 'Lightweight AP', 'RADIUS server', 'Router'], a: 1, e: 'Lightweight APs handle real-time frames (beacons, ACKs); the WLC handles management (security, roaming, RF management) via CAPWAP.' }],
  ['m3-rtable', { q: 'Which route source has the lowest default administrative distance?', o: ['OSPF', 'Static', 'Connected', 'RIP'], a: 2, e: 'Connected = 0, static = 1, eBGP = 20, EIGRP = 90, OSPF = 110, RIP = 120.' }],
  ['m3-lpm', { q: 'Routes: 10.0.0.0/8, 10.1.0.0/16, 10.1.1.0/24. Which is used for 10.1.1.50?', o: ['10.0.0.0/8', '10.1.0.0/16', '10.1.1.0/24', 'The default route'], a: 2, e: 'Longest prefix match: the most specific route that contains the address wins - /24.' }],
  ['m3-lpm', { q: 'Routes: 172.16.0.0/16 via R2 and 0.0.0.0/0 via R3. Where does a packet to 172.17.1.1 go?', o: ['R2', 'R3', 'Dropped', 'Both (load-shared)'], a: 1, e: '172.17.1.1 is not inside 172.16.0.0/16, so only the default route matches.' }],
  ['m3-floating', { q: 'Why is a floating static route configured with an AD higher than the primary route?', o: ['To make it preferred', 'So it is installed only if the primary route disappears', 'To load-balance', 'To advertise it in OSPF'], a: 1, e: 'Lower AD wins; the floating route waits in the background until the better route is removed.' }],
  ['m3-ospf', { q: 'Which two parameters must match for OSPF neighbours to form an adjacency? (Choose two.)', o: ['Hello/dead timers', 'Router ID', 'Area ID', 'Process ID'], a: [0, 2], e: 'Hello/dead timers, area, subnet/mask, authentication and stub flags must match. Router IDs must be DIFFERENT; process IDs are local.' }],
  ['m3-ospf', { q: 'How does OSPF choose its router ID when none is configured?', o: ['Lowest physical IP', 'Highest loopback IP, else highest active physical IP', 'Random', 'MAC address'], a: 1, e: 'Order: `router-id` command → highest loopback IP → highest IP of an up physical interface.' }],
  ['m3-ospf-single', { q: 'What is the OSPF cost of a 100 Mbps link with the default reference bandwidth?', o: ['1', '10', '100', '1000'], a: 0, e: 'Cost = 100 Mbps / interface bandwidth. 100/100 = 1 - which is also the cost of 1 Gbps and 10 Gbps, hence `auto-cost reference-bandwidth`.' }],
  ['m3-ospf-single', { q: 'What does `passive-interface g0/0` do under router ospf?', o: ['Shuts the interface down', 'Stops Hellos on G0/0 but still advertises its network', 'Removes G0/0 from OSPF', 'Sets cost to 0'], a: 1, e: 'Passive interfaces are advertised but do not send Hellos - used on LAN interfaces with no routers.' }],
  ['m3-fhrp', { q: 'What do hosts use as their default gateway with HSRP?', o: ['The active router\'s real IP', 'The virtual IP', 'The standby router\'s IP', 'Any router IP'], a: 1, e: 'Hosts point to the virtual IP (and learn the virtual MAC), so failover is invisible to them.' }],
  ['m4-dhcp', { q: 'What is the correct order of the DHCP messages?', o: ['Request, Offer, Discover, Ack', 'Discover, Offer, Request, Ack', 'Discover, Request, Offer, Ack', 'Offer, Discover, Ack, Request'], a: 1, e: 'DORA: Discover → Offer → Request → Acknowledge.' }],
  ['m4-dhcp', { q: 'Which interface command forwards DHCP broadcasts to a server in another subnet?', o: ['ip dhcp relay', 'ip helper-address', 'ip forward-protocol dhcp', 'dhcp server'], a: 1, e: '`ip helper-address <server>` on the interface that receives the client broadcasts (the clients\' gateway).' }],
  ['m4-dns', { q: 'Ping to 8.8.8.8 works but ping www.example.com fails. What is the most likely issue?', o: ['Default gateway', 'DNS', 'NAT', 'VLAN'], a: 1, e: 'IP connectivity works, so the problem is name resolution - DNS server setting or DNS service.' }],
  ['m4-nat', { q: 'In NAT terminology, what is the "inside global" address?', o: ['The private address of the inside host', 'The public address representing the inside host', 'The address of an outside host', 'The router\'s loopback'], a: 1, e: 'Inside local = private address; inside global = the translated (public) address seen on the Internet.' }],
  ['m4-pat', { q: 'How does PAT let many hosts share one public IP?', o: ['Using different MAC addresses', 'Using unique source port numbers', 'Using VLAN tags', 'Using IPv6'], a: 1, e: 'PAT (NAT overload) tracks each flow by translated source port number.' }],
  ['m4-ntp', { q: 'What is the NTP stratum of a device synchronised directly to a stratum 1 server?', o: ['0', '1', '2', '16'], a: 2, e: 'Each hop adds one: stratum 1 server → client becomes stratum 2. Stratum 16 = unsynchronised.' }],
  ['m4-syslog', { q: 'Which syslog severity level is the MOST severe?', o: ['0 - Emergency', '3 - Error', '5 - Notification', '7 - Debugging'], a: 0, e: '0 Emergency, 1 Alert, 2 Critical, 3 Error, 4 Warning, 5 Notice, 6 Informational, 7 Debugging. ("Every Awesome Cisco Engineer Will Need Ice cream Daily")' }],
  ['m4-snmp', { q: 'Which SNMP message is sent by an agent without being asked?', o: ['Get', 'Set', 'Trap', 'GetNext'], a: 2, e: 'Traps (and informs) are unsolicited notifications from the agent to the NMS.' }],
  ['m4-qos', { q: 'Which traffic type is most sensitive to delay and jitter?', o: ['E-mail', 'File transfer', 'Voice', 'Web browsing'], a: 2, e: 'Voice needs low delay (<150 ms one-way), low jitter (<30 ms) and low loss (<1%).' }],
  ['m4-ssh', { q: 'Which is required before `crypto key generate rsa` works?', o: ['A hostname other than "Router" and an ip domain-name', 'An enable password', 'OSPF', 'A loopback'], a: 0, e: 'The RSA key name is built from hostname + domain name, so both must be set.' }],
  ['m4-ftp-tftp', { q: 'Which statement about TFTP is true?', o: ['It uses TCP port 21', 'It has no authentication and uses UDP 69', 'It encrypts data', 'It supports directory listing'], a: 1, e: 'TFTP is a simple UDP (69) protocol without authentication - common for IOS images and config backups.' }],
  ['m5-acl', { q: 'What is at the end of every ACL?', o: ['An implicit permit any', 'An implicit deny any', 'A remark', 'Nothing'], a: 1, e: 'Every ACL ends with an invisible "deny any" - an ACL with only deny lines blocks everything.' }],
  ['m5-std-acl', { q: 'Where should a standard ACL normally be placed?', o: ['Close to the source', 'Close to the destination', 'On every interface', 'On the switch'], a: 1, e: 'Standard ACLs only match the source, so place them near the destination to avoid blocking other traffic.' }],
  ['m5-ext-acl', { q: 'Which wildcard mask matches hosts 192.168.1.0 - 192.168.1.63?', o: ['0.0.0.63', '0.0.0.64', '255.255.255.192', '0.0.0.31'], a: 0, e: 'The block is 64 addresses (/26); wildcard = 255.255.255.255 - 255.255.255.192 = 0.0.0.63.' }],
  ['m5-ext-acl', { q: 'Which ACE blocks Telnet from 10.1.1.0/24 to any destination?', o: ['deny tcp 10.1.1.0 0.0.0.255 any eq 23', 'deny udp 10.1.1.0 0.0.0.255 any eq 23', 'deny tcp any 10.1.1.0 0.0.0.255 eq 23', 'deny ip 10.1.1.0 0.0.0.255 any eq telnet'], a: 0, e: 'Telnet is TCP 23; source first, then destination, then the port.' }],
  ['m5-portsec', { q: 'Which port-security violation mode drops offending frames, logs/counts them, and keeps the port up?', o: ['shutdown', 'protect', 'restrict', 'disable'], a: 2, e: 'restrict = drop + increment counter + log. protect = drop silently. shutdown (default) = err-disable.' }],
  ['m5-dhcp-snooping', { q: 'With DHCP snooping enabled, which port should be trusted?', o: ['All access ports', 'The uplink towards the legitimate DHCP server', 'Ports with printers', 'None'], a: 1, e: 'Only ports leading to legitimate DHCP servers are trusted; DHCP server messages on untrusted ports are dropped.' }],
  ['m5-dai', { q: 'Which database does Dynamic ARP Inspection use to validate ARP packets?', o: ['MAC address table', 'DHCP snooping binding table', 'Routing table', 'CDP table'], a: 1, e: 'DAI compares IP/MAC pairs in ARP packets with the DHCP snooping bindings.' }],
  ['m5-aaa', { q: 'Which protocol encrypts the entire payload and separates authentication, authorization and accounting?', o: ['RADIUS', 'TACACS+', 'SNMPv2', 'Telnet'], a: 1, e: 'TACACS+ (TCP 49) encrypts the full body and separates the three A\'s. RADIUS (UDP) only encrypts the password.' }],
  ['m5-wireless-sec', { q: 'Which is the most secure option for a home or small office Wi-Fi?', o: ['WEP', 'WPA-TKIP', 'WPA2/WPA3 with AES', 'Open with MAC filtering'], a: 2, e: 'WEP and TKIP are broken. Use WPA2-AES or, better, WPA3 (SAE).' }],
  ['m5-passwords', { q: 'What does `service password-encryption` do?', o: ['Hashes the enable secret with SHA-256', 'Applies weak type 7 obfuscation to plain-text passwords in the config', 'Encrypts SSH sessions', 'Removes all passwords'], a: 1, e: 'It only hides passwords from shoulder-surfing (type 7 is reversible). Use `enable secret` and `username ... secret` for real hashes.' }],
  ['m5-vpn', { q: 'Which VPN type permanently connects two office networks?', o: ['Remote-access VPN', 'Site-to-site VPN', 'SSL browser VPN only', 'VLAN'], a: 1, e: 'Site-to-site (IPsec) VPNs connect whole networks; remote-access VPNs connect individual users.' }],
  ['m6-json', { q: 'Which is valid JSON?', o: ["{'name': 'R1'}", '{"name": "R1", "ports": 4}', '{name: "R1"}', '["name" = "R1"]'], a: 1, e: 'JSON keys and strings use double quotes; key and value are separated by a colon.' }],
  ['m6-rest', { q: 'Which HTTP method is normally used to RETRIEVE data from a REST API?', o: ['POST', 'GET', 'DELETE', 'PATCH'], a: 1, e: 'CRUD mapping: Create=POST, Read=GET, Update=PUT/PATCH, Delete=DELETE.' }],
  ['m6-rest', { q: 'An API returns HTTP 401. What does it mean?', o: ['Success', 'Not found', 'Unauthorized - missing/invalid credentials', 'Server error'], a: 2, e: '2xx success, 401 unauthorized, 403 forbidden, 404 not found, 5xx server error.' }],
  ['m6-sdn', { q: 'Which plane makes the decisions about where traffic should go?', o: ['Data plane', 'Control plane', 'Management plane', 'Physical plane'], a: 1, e: 'The control plane (routing protocols, STP...) builds the tables; the data plane forwards packets using them.' }],
  ['m6-config-mgmt', { q: 'Which tool is agentless and uses YAML playbooks over SSH?', o: ['Puppet', 'Chef', 'Ansible', 'SNMP'], a: 2, e: 'Ansible is agentless (push, SSH, YAML). Puppet and Chef traditionally use agents.' }],
  ['m6-controller', { q: 'Which interface does a controller use to talk to applications above it?', o: ['Southbound API', 'Northbound API', 'Console port', 'CDP'], a: 1, e: 'Northbound APIs (often REST) face applications; southbound APIs (NETCONF, OpenFlow...) face the devices.' }],
  ['m7-phys', { q: 'A port counts CRC errors. Speed and duplex are the same on both sides. What do you check first?', o: ['The routing table', 'The cable: length, damage, connectors', 'The DHCP pool', 'The VLAN name'], a: 1, e: 'With equal speed and duplex, damaged frames come from the cable, a dirty fibre connector or interference.' }],
  ['m7-phys', { q: 'What is the maximum length of a copper Ethernet link with Cat 5e or Cat 6 cable at 1 Gb/s?', o: ['55 m', '100 m', '185 m', '550 m'], a: 1, e: '100 metres including the patch cables.' }],
  ['m7-phys', { q: 'Which interface state shows a missing or broken cable on a router?', o: ['administratively down / down', 'down / down', 'up / down', 'up / up (looped)'], a: 1, e: '"administratively down" means shutdown was typed. Without a signal the state is down / down.' }],
  ['m7-poe', { q: 'What does a switch do before it gives full PoE power to a port?', o: ['It checks the MAC address', 'It detects a powered device with a small test voltage', 'It waits for a DHCP request', 'It asks the user'], a: 1, e: 'Only a device with the right signature gets power, so normal PCs are safe.' }],
  ['m7-clients', { q: 'A user on Linux types "ip addr" and sees 169.254.8.3/16 on eth0. What happened?', o: ['The address was set by hand', 'No DHCP server answered', 'The DNS server is wrong', 'The PC is in a guest Wi-Fi'], a: 1, e: '169.254.0.0/16 is chosen by the PC itself when DHCP fails (link-local address).' }],
  ['m7-dhcpts', { q: 'What is the administrative distance of a default route that a router gets with "ip address dhcp"?', o: ['1', '110', '170', '254'], a: 3, e: 'It is 254, so any other default route is preferred.' }],
  ['m7-ipv6ts', { q: 'Which two are reasons why a PC gets no global IPv6 address with SLAAC? (Choose two.)', o: ['The prefix on the router is /80', 'ipv6 unicast-routing is missing on the router', 'The PC has a link-local address', 'The DNS server is IPv4 only'], a: [0, 1], e: 'SLAAC needs a /64 prefix, and a router sends advertisements only with ipv6 unicast-routing.' }],
  ['m7-ospfv3', { q: 'Which multicast address do all OSPFv3 routers listen to?', o: ['224.0.0.5', 'FF02::5', 'FF02::9', 'FF02::1:2'], a: 1, e: 'FF02::5 = all OSPF routers, FF02::6 = DR and BDR.' }],
  ['m7-vrrp', { q: 'R1 is VRRP master with priority 110 and tracks its uplink with decrement 5. R2 has priority 100. The uplink of R1 fails. Who is master?', o: ['R1, because 105 is still higher than 100', 'R2, because the uplink of R1 failed', 'Both', 'Nobody'], a: 0, e: '110 - 5 = 105. The decrement must bring R1 below 100.' }],
  ['m7-tools', { q: 'Which command tests if a server can reach the LAN behind this router, and not only the router itself?', o: ['ping 10.2.2.10', 'ping 10.2.2.10 source g0/0', 'traceroute 10.2.2.10', 'show ip route 10.2.2.10'], a: 1, e: 'The echo reply goes to the address of the LAN port, so the way back to the LAN is tested.' }],
  ['m7-aaa', { q: 'Which two ports does RADIUS use? (Choose two.)', o: ['UDP 1812', 'TCP 49', 'UDP 1813', 'TCP 389'], a: [0, 2], e: 'UDP 1812 for authentication and UDP 1813 for accounting. TCP 49 is TACACS+.' }],
  ['m7-files', { q: 'Which command brings a router back to exactly the configuration in flash:good.cfg, without a restart?', o: ['copy flash:good.cfg running-config', 'configure replace flash:good.cfg', 'copy flash:good.cfg startup-config', 'reload'], a: 1, e: 'copy to running-config only merges. configure replace also removes lines that are not in the file.' }],
  ['m7-dnsrec', { q: 'Which record type tells other mail servers where to deliver mail for a domain?', o: ['NS', 'MX', 'PTR', 'CNAME'], a: 1, e: 'MX = mail exchanger.' }],
  ['m7-l2sec', { q: 'Which feature protects IPv6 hosts against a wrong router on an access port?', o: ['BPDU guard', 'RA guard', 'DAI', 'Storm control'], a: 1, e: 'RA guard drops router advertisements on host ports.' }],
  ['m7-l2sec', { q: 'Storm control is set with "action shutdown" and the limit is reached. What happens?', o: ['Only broadcast is dropped', 'The port becomes err-disabled', 'The switch restarts', 'The VLAN is deleted'], a: 1, e: 'The port goes to err-disabled and stays there until somebody (or errdisable recovery) brings it back.' }],
  ['m7-manage', { q: 'Which way of management keeps the wanted configuration as text files in Git?', o: ['SNMP', 'Infrastructure as code', 'Cloud management', 'Syslog'], a: 1, e: 'Files in Git describe the network, and a tool such as Ansible applies them.' }],
  ['m7-ai', { q: 'An AI tool gives a command that does not exist on your switch. What is this called?', o: ['Drift', 'Hallucination', 'Idempotency', 'Jitter'], a: 1, e: 'The model writes something that sounds right but is not true.' }],
  ['m7-agent', { q: 'What is prompt injection?', o: ['A very long prompt', 'An order hidden in text that the AI reads, for example in a ticket', 'A way to load a module', 'Typing the prompt two times'], a: 1, e: 'An agent must treat text from outside as data, not as an order.' }],
  ['m7-prompt', { q: 'Which part of a prompt is "You are a senior network engineer"?', o: ['Persona', 'Output format', 'Context', 'Data classification'], a: 0, e: 'The persona says from whose view the AI should answer.' }],
  ['m7-ansible', { q: 'Which option shows what a playbook would change, without changing anything?', o: ['--limit', '--check', '--forks', '-v'], a: 1, e: '--check is the dry run.' }],
  ['m7-ansible', { q: 'In the PLAY RECAP one switch shows unreachable=1. What does it mean?', o: ['The task had a wrong command', 'Ansible could not log in to the switch', 'Nothing had to change', 'The switch has no VLANs'], a: 1, e: 'Unreachable = no SSH connection or login. A refused command would be failed=1.' }],
];

export const QUIZ_BANK: QuizItem[] = [
  ...ALL_TOPICS.flatMap((t) => t.quiz.map((q, i) => ({ ...q, id: `${t.id}#${i}`, topic: t.id, module: t.module.id }))),
  ...EXTRA.map(([topic, q], i) => ({ ...q, id: `x${i}`, topic, module: topic.split('-')[0] })),
  ...OUTPUT_QUESTIONS.map(([topic, q], i) => ({ ...q, id: `o${i}`, topic, module: topic.split('-')[0] })),
  ...DRAG_QUESTIONS.map(([topic, q], i) => ({ ...q, id: `d${i}`, topic, module: topic.split('-')[0] })),
];

export const topicTitle = (id: string) => ALL_TOPICS.find((t) => t.id === id)?.title ?? id;
export const moduleTitle = (id: string) => MODULES.find((m) => m.id === id)?.title ?? id;

export function shuffle<T>(a: T[]): T[] {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

/** Return a copy with the options in random order (answer indexes remapped). */
export function shuffleOptions(q: QuizItem): QuizItem {
  const order = shuffle(q.o.map((_, i) => i));
  if (q.slots) return { ...q, o: order.map((i) => q.o[i]), a: order.map((i) => (q.a as number[])[i]) };
  const pos = (orig: number) => order.indexOf(orig);
  return { ...q, o: order.map((i) => q.o[i]), a: Array.isArray(q.a) ? q.a.map(pos) : pos(q.a) };
}

/** Pick n questions spread across the CCNA modules (roughly by exam weight). */
export function pickExam(n: number, filter?: { module?: string; topic?: string }): QuizItem[] {
  let pool = QUIZ_BANK;
  if (!filter?.topic && !filter?.module) pool = pool.filter((q) => q.module !== 'm8'); // module 8 goes further than CCNA
  if (filter?.topic) pool = pool.filter((q) => q.topic === filter.topic);
  else if (filter?.module) pool = pool.filter((q) => q.module === filter.module);
  if (filter?.topic || filter?.module) return shuffle(pool).slice(0, n).map(shuffleOptions);
  const weights: Record<string, number> = { m1: 0.17, m2: 0.17, m3: 0.2, m4: 0.1, m5: 0.13, m6: 0.05, m7: 0.18 };
  const out: QuizItem[] = [];
  for (const [m, w] of Object.entries(weights)) out.push(...shuffle(pool.filter((q) => q.module === m)).slice(0, Math.round(n * w)));
  const rest = shuffle(pool.filter((q) => !out.includes(q)));
  while (out.length < n && rest.length) out.push(rest.pop()!);
  return shuffle(out.slice(0, n)).map(shuffleOptions);
}

// ---------------------------------------------------------------------------
// mock exams that follow one version of the CCNA
// ---------------------------------------------------------------------------
export interface Blueprint {
  id: 'v1.1' | 'v2.0';
  title: string;
  when: string;
  domains: { name: string; weight: number; topics: string[] }[];
}
export const BLUEPRINTS: Blueprint[] = [
  {
    id: 'v1.1',
    title: 'CCNA 200-301 v1.1',
    when: 'until 2 February 2027',
    domains: [
      { name: 'Network Fundamentals', weight: 20, topics: ['m1-components', 'm1-routers', 'm1-switches', 'm1-firewalls', 'm1-ap', 'm1-servers', 'm1-topologies', 'm1-osi', 'm1-tcpip', 'm1-ethernet', 'm1-mac', 'm1-ipv4', 'm1-ipv6', 'm1-tcpudp', 'm1-arp', 'm1-icmp', 'm1-cabling', 'm1-duplex', 'm1-wireless', 'm1-virtual', 'm7-phys', 'm7-clients', 'm7-poe'] },
      { name: 'Network Access', weight: 20, topics: ['m2-vlan', 'm2-access', 'm2-trunk', 'm2-dot1q', 'm2-native', 'm2-intervlan', 'm2-cdp', 'm2-lldp', 'm2-etherchannel', 'm2-lacp', 'm2-stp', 'm2-rstp', 'm2-wlan-arch', 'm2-wlan-config'] },
      { name: 'IP Connectivity', weight: 25, topics: ['m3-rtable', 'm3-static', 'm3-default', 'm3-floating', 'm3-ospf', 'm3-ospf-single', 'm3-fhrp', 'm3-lpm'] },
      { name: 'IP Services', weight: 10, topics: ['m4-dhcp', 'm4-dns', 'm4-nat', 'm4-pat', 'm4-ntp', 'm4-snmp', 'm4-syslog', 'm4-qos', 'm4-ssh', 'm4-ftp-tftp', 'm4-time-services'] },
      { name: 'Security Fundamentals', weight: 15, topics: ['m5-concepts', 'm5-aaa', 'm5-authn', 'm5-authz', 'm5-accounting', 'm5-acl', 'm5-portsec', 'm5-dhcp-snooping', 'm5-dai', 'm5-hardening', 'm5-vpn', 'm5-passwords'] },
      { name: 'Automation and Programmability', weight: 10, topics: ['m6-automation', 'm6-controller', 'm6-sdn', 'm6-api', 'm6-rest', 'm6-json', 'm6-config-mgmt', 'm7-ai', 'm7-ansible'] },
    ],
  },
  {
    id: 'v2.0',
    title: 'CCNA 200-301 v2.0',
    when: 'from 3 February 2027',
    domains: [
      { name: 'Infrastructure and Connectivity', weight: 25, topics: ['m1-osi', 'm1-tcpip', 'm1-ethernet', 'm1-mac', 'm1-arp', 'm1-icmp', 'm1-ipv4', 'm1-ipv6', 'm1-cabling', 'm1-duplex', 'm1-wireless', 'm1-virtual', 'm4-dhcp', 'm7-phys', 'm7-clients', 'm7-dhcpts', 'm7-ipv6ts'] },
      { name: 'Switching and Network Access', weight: 25, topics: ['m2-vlan', 'm2-access', 'm2-trunk', 'm2-dot1q', 'm2-native', 'm2-intervlan', 'm2-cdp', 'm2-lldp', 'm2-etherchannel', 'm2-lacp', 'm2-stp', 'm2-rstp', 'm7-poe', 'm7-tools', 'm4-syslog'] },
      { name: 'IP Routing', weight: 20, topics: ['m3-rtable', 'm3-static', 'm3-default', 'm3-floating', 'm3-ospf', 'm3-ospf-single', 'm3-fhrp', 'm3-lpm', 'm7-ospfv3', 'm7-vrrp'] },
      { name: 'Services and Security', weight: 20, topics: ['m4-nat', 'm4-pat', 'm4-dns', 'm4-ssh', 'm5-aaa', 'm5-authn', 'm5-acl', 'm5-portsec', 'm5-dhcp-snooping', 'm5-dai', 'm5-vpn', 'm5-passwords', 'm7-aaa', 'm7-files', 'm7-dnsrec', 'm7-l2sec'] },
      { name: 'AI and Network Operations', weight: 10, topics: ['m7-ai', 'm7-agent', 'm7-prompt', 'm7-manage', 'm4-snmp', 'm7-ansible'] },
    ],
  },
];
export const domainOf = (b: Blueprint, topic: string) => b.domains.find((d) => d.topics.includes(topic))?.name;
/** questions by the weights of the exam; in every part some with output and some to drag */
export function pickMock(b: Blueprint, n: number): QuizItem[] {
  const out: QuizItem[] = [];
  const [outputs, drags] = b.id === 'v2.0' ? [0.3, 0.12] : [0.18, 0.12];
  let left = n;
  b.domains.forEach((d, i) => {
    const want = i === b.domains.length - 1 ? left : Math.min(left, Math.round((n * d.weight) / 100));
    left -= want;
    const pool = shuffle(QUIZ_BANK.filter((q) => d.topics.includes(q.topic)));
    const take = (l: QuizItem[], k: number) => l.slice(0, k);
    const a = take(pool.filter((q) => q.out), Math.round(want * outputs));
    const c = take(pool.filter((q) => q.slots), Math.round(want * drags));
    const rest = pool.filter((q) => !q.out && !q.slots);
    const some = [...a, ...c, ...rest.slice(0, want - a.length - c.length)];
    out.push(...some, ...pool.filter((q) => !some.includes(q)).slice(0, want - some.length));
  });
  return shuffle(out).map(shuffleOptions);
}

export const isCorrect = (q: QuizQ, answer: number[]) => {
  if (q.slots) return answer.length > 0 && (q.a as number[]).every((v, i) => (answer[i] ?? -1) === v);
  const want = Array.isArray(q.a) ? [...q.a].sort() : [q.a];
  const got = [...answer].sort();
  return want.length === got.length && want.every((v, i) => v === got[i]);
};

/** Practical configuration exams: a lab/trouble/office starting network graded by its checks, against the clock, no step-by-step instructions. */
export const PRACTICAL_EXAMS = [
  { id: 'px-vlan', title: 'VLANs + inter-VLAN routing + DHCP', source: { kind: 'lab' as const, id: 'lab-28' }, minutes: 30, level: 'Advanced' },
  { id: 'px-ospf', title: 'Multi-router OSPF with Internet default route', source: { kind: 'lab' as const, id: 'lab-27' }, minutes: 25, level: 'Advanced' },
  { id: 'px-sec', title: 'Device hardening, SSH and port security', source: { kind: 'lab' as const, id: 'lab-32' }, minutes: 20, level: 'Advanced' },
  { id: 'px-nat', title: 'PAT for an office LAN', source: { kind: 'lab' as const, id: 'lab-24' }, minutes: 10, level: 'Intermediate' },
  { id: 'px-acl', title: 'Extended ACL policy', source: { kind: 'lab' as const, id: 'lab-26' }, minutes: 15, level: 'Intermediate' },
  { id: 'px-trouble', title: 'Fix a branch network with 2 random faults', source: { kind: 'trouble' as const, id: 'random' }, minutes: 20, level: 'Advanced' },
  { id: 'px-v2-services', title: 'CCNA v2.0: VRRP gateway with tracking', source: { kind: 'lab' as const, id: 'lab-38' }, minutes: 15, level: 'Intermediate' },
  { id: 'px-v2-phys', title: 'CCNA v2.0: find the physical faults', source: { kind: 'lab' as const, id: 'lab-43' }, minutes: 15, level: 'Intermediate' },
  { id: 'px-v2-ospfv3', title: 'CCNA v2.0: OSPFv3 on three routers', source: { kind: 'lab' as const, id: 'lab-37' }, minutes: 15, level: 'Intermediate' },
  { id: 'px-snoop', title: 'DHCP snooping and Dynamic ARP Inspection', source: { kind: 'lab' as const, id: 'lab-64' }, minutes: 15, level: 'Intermediate' },
  { id: 'px-float', title: 'Backup line with floating static routes', source: { kind: 'lab' as const, id: 'lab-68' }, minutes: 10, level: 'Intermediate' },
  { id: 'px-enterprise', title: 'Complete enterprise network from scratch', source: { kind: 'lab' as const, id: 'lab-33' }, minutes: 45, level: 'Advanced' },
];
