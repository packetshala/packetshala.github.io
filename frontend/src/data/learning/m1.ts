import type { Module } from '../types';

export const m1: Module = {
  id: 'm1',
  num: 1,
  title: 'Network Fundamentals',
  weight: '20%',
  intro: 'What a network is made of, how devices talk (OSI/TCP-IP), Ethernet, MAC and IP addressing, TCP/UDP, ARP, ICMP, cabling, wireless basics and virtualization.',
  topics: [
    {
      id: 'm1-components',
      title: 'Network components',
      en: `A **network** is a group of devices that share data. Every network is built from the same building blocks:

- **End devices (hosts)**: PCs, laptops, phones, printers, IP cameras and servers. They create or consume data.
- **Intermediary devices**: switches, routers, firewalls and access points. They move data between hosts.
- **Media**: copper (UTP), fiber and wireless (radio) carry the bits.
- **Services**: DHCP, DNS, web, e-mail, etc. run on servers and make the network useful.

A **LAN** (Local Area Network) covers one building or campus and is owned by you. A **WAN** connects LANs over long distances, usually through a service provider. The **Internet** is the largest WAN.`,
      hi: `**Network** matlab devices ka group jo data share karte hain.

- **End devices**: PC, laptop, phone, printer, server - yeh data banate ya use karte hain.
- **Intermediary devices**: switch, router, firewall, access point - yeh data ko ek jagah se doosri jagah le jaate hain.
- **Media**: copper cable, fiber, Wi-Fi.
- **Services**: DHCP, DNS, web server.

**LAN** ek office/building ka network hota hai. **WAN** door-door ke LANs ko jodta hai (ISP ke through). Internet sabse bada WAN hai.`,
      example: 'A small office: 10 PCs and a printer connect to a **switch**; the switch connects to a **router**, which connects to the ISP (Internet). A **server** gives IP addresses (DHCP) and resolves names (DNS).',
      diagram: `   PC1   PC2   Printer
     \\    |    /
      [ Switch ]----[ Server ]
          |
      [ Router ]
          |
      ( Internet )`,
      commands: [
        ['show version', 'See the device type, software and uptime'],
        ['show cdp neighbors', 'Discover which Cisco devices are directly connected'],
      ],
      mistakes: ['Calling a switch a "router" - a switch forwards frames inside a LAN, a router forwards packets between networks.', 'Forgetting that servers are end devices, even though they provide services.', 'Thinking Wi-Fi is a separate network - an access point simply bridges wireless clients into the LAN.'],
      quiz: [
        { q: 'Which device is an intermediary device?', o: ['Laptop', 'Network printer', 'Switch', 'File server'], a: 2, e: 'Switches, routers, firewalls and APs move data between end devices.' },
        { q: 'What type of network usually covers a single building and is owned by the organization?', o: ['WAN', 'LAN', 'Internet', 'MAN'], a: 1, e: 'A LAN is a local network under one administrative control.' },
      ],
      exercise: 'In the Network Simulator, build: 2 PCs + 1 printer -> switch -> router. Label which devices are end devices and which are intermediary devices.',
      labs: ['lab-01'],
    },
    {
      id: 'm1-routers',
      title: 'Routers',
      en: `A **router** connects **different IP networks** and chooses the best path for each packet using its **routing table**.

- Works at **Layer 3** (network layer) using IP addresses.
- Each router interface is in a **different subnet** and normally acts as the **default gateway** for hosts on that subnet.
- Learns routes three ways: **connected** (interfaces with an IP that are up), **static** (typed by you) and **dynamic** (protocols such as OSPF).
- Can also do NAT, DHCP, ACL filtering and VPNs.
- Router interfaces are **shutdown by default** on Cisco routers - you must type \`no shutdown\`.`,
      hi: `**Router** alag-alag networks ko jodta hai aur har packet ke liye best path chunta hai (**routing table** se).

- Layer 3 device hai, IP address ke basis par kaam karta hai.
- Router ka har interface alag subnet mein hota hai, aur hosts ke liye **default gateway** banta hai.
- Routes 3 tarah se aate hain: connected, static, dynamic (OSPF).
- Cisco router ke interfaces default mein **shutdown** hote hain - \`no shutdown\` zaroor likho.`,
      example: 'Router R1 has G0/0 = 192.168.1.1/24 (LAN A) and G0/1 = 192.168.2.1/24 (LAN B). A PC in LAN A sends traffic for 192.168.2.0/24 to its gateway 192.168.1.1; R1 forwards it out G0/1.',
      diagram: `192.168.1.0/24            192.168.2.0/24
 PC1 --[SW1]-- G0/0 [R1] G0/1 --[SW2]-- PC2
            .1                .1`,
      commands: [
        ['interface g0/0', 'Enter interface configuration'],
        ['ip address 192.168.1.1 255.255.255.0', 'Assign an IPv4 address'],
        ['no shutdown', 'Enable the interface'],
        ['show ip interface brief', 'Check IP and status of all interfaces'],
        ['show ip route', 'Display the routing table'],
      ],
      mistakes: ['Forgetting "no shutdown" on router interfaces.', 'Putting two router interfaces in the same subnet (IOS rejects it: "overlaps with").', 'Expecting a router to forward broadcasts - routers stop broadcasts.'],
      quiz: [
        { q: 'At which OSI layer does a router make forwarding decisions?', o: ['Layer 1', 'Layer 2', 'Layer 3', 'Layer 4'], a: 2, e: 'Routers use destination IP addresses (Layer 3).' },
        { q: 'What is the default state of an interface on a Cisco router?', o: ['up/up', 'administratively down', 'err-disabled', 'up/down'], a: 1, e: 'Router interfaces are shut down until "no shutdown" is entered.' },
        { q: 'Which route source is added automatically when an interface with an IP address comes up?', o: ['Static', 'OSPF', 'Connected', 'Default'], a: 2, e: 'Up interfaces with an IP add "C" (connected) and "L" (local) routes.' },
      ],
      exercise: 'Connect two LANs with one router. Configure both interfaces, then ping from a PC in one LAN to a PC in the other.',
      labs: ['lab-08'],
    },
    {
      id: 'm1-switches',
      title: 'Switches',
      en: `A **switch** connects end devices **inside the same LAN**. It forwards **Ethernet frames** using **MAC addresses**.

How a switch works:
1. **Learn**: it records the *source* MAC of each frame and the port it came from in the **MAC address table**.
2. **Forward**: if the *destination* MAC is in the table, the frame goes out only that port.
3. **Flood**: if the destination is unknown, or a broadcast (FF:FF:FF:FF:FF:FF), the frame goes out all ports in the VLAN except the incoming one.
4. **Filter**: it never sends a frame back out the port it came in on.

Each switch port is its own **collision domain**; all ports in one VLAN are one **broadcast domain**. A **Layer 2 switch** does not route; a **Layer 3 switch** can also route between VLANs.

**Hub**: the old way before switches. A hub has no MAC table. It repeats every bit out of **all** other ports, so all devices share the bandwidth and **one collision domain**, and everybody can read every frame. It works only with **half duplex**. You still meet hubs in the exam and sometimes under an old desk.

| | Hub | Switch |
|---|---|---|
| Looks at | nothing (Layer 1) | MAC address (Layer 2) |
| Sends a known frame to | all other ports | one port |
| Collision domains | 1 for all ports | 1 for each port |
| Duplex | half | full |`,
      hi: `**Switch** ek hi LAN ke devices ko jodta hai aur **MAC address** dekh ke frame forward karta hai.

1. **Learn** - source MAC aur port ko MAC table mein likhta hai.
2. **Forward** - destination MAC table mein ho to sirf us port par bhejta hai.
3. **Flood** - unknown ya broadcast ho to VLAN ke sab ports par bhejta hai (aane wale port ko chhod ke).

Har port alag collision domain hai. Ek VLAN = ek broadcast domain. L2 switch routing nahi karta, L3 switch kar sakta hai.

**Hub** purana device hai: MAC table nahi hoti, har frame **sab ports** par bhej deta hai. Sab devices ek hi collision domain mein hote hain aur sirf **half duplex** chalta hai. Isliye aaj switch use hota hai.`,
      example: 'PC1 (MAC A) pings PC2 (MAC B). The first ARP broadcast is flooded; the switch learns A on Fa0/1. PC2 replies; the switch learns B on Fa0/2 and forwards the reply only to Fa0/1.',
      diagram: `  PC1 (MAC A)      PC2 (MAC B)
     Fa0/1 \\       / Fa0/2
          [  Switch  ]
  MAC table: A -> Fa0/1, B -> Fa0/2`,
      commands: [
        ['show mac address-table', 'See learned MAC addresses per port and VLAN'],
        ['clear mac address-table dynamic', 'Remove learned entries'],
        ['show interfaces status', 'Port status, VLAN, speed/duplex'],
      ],
      mistakes: ['Expecting a MAC entry before any traffic was sent - switches learn only from received frames.', 'Thinking a switch needs an IP to forward frames - it only needs one for management (SVI).', 'Mixing up broadcast domain (VLAN) and collision domain (port).'],
      quiz: [
        { q: 'What does a switch do with a frame whose destination MAC is not in the MAC table?', o: ['Drops it', 'Floods it out all ports in the VLAN except the incoming port', 'Sends it to the default gateway', 'Returns it to the sender'], a: 1, e: 'Unknown unicast frames are flooded.' },
        { q: 'Which address does a switch learn to build its MAC table?', o: ['Destination MAC', 'Source MAC', 'Source IP', 'Destination IP'], a: 1, e: 'Switches learn the source MAC address of incoming frames.' },
        { q: 'Eight PCs are connected to one hub. How many collision domains are there?', o: ['0', '1', '8', '16'], a: 1, e: 'A hub repeats every signal, so all its ports are one collision domain. On a switch it would be eight.' },
      ],
      exercise: 'Connect 3 PCs to a switch, ping between them, then run "show mac address-table" on the switch and match each MAC to a PC (use ipconfig /all on the PCs).',
      labs: ['lab-06', 'lab-09', 'lab-59'],
    },
    {
      id: 'm1-firewalls',
      title: 'Firewalls',
      en: `A **firewall** enforces a **security policy** between network zones (for example *inside*, *outside* and *DMZ*).

- **Stateful** firewalls remember connections: if an inside PC opens a session to a web server, the reply is allowed back automatically.
- Zones get a **trust level**. Traffic from more trusted to less trusted is usually allowed; the reverse is denied unless a rule permits it.
- **Next-Generation Firewalls (NGFW)** add application awareness, IPS (intrusion prevention), URL filtering and malware protection.
- An **IPS** inspects traffic for attack signatures and can block it inline.

In PacketShala you can use a **Cisco ASA** with its own commands (\`nameif\`, \`security-level\`, \`object network\`, \`access-group\`), a **zone-based firewall** on a router, or the simple firewall FW-4 with a rule table.`,
      hi: `**Firewall** network ke zones (inside, outside, DMZ) ke beech **security policy** lagata hai.

- **Stateful** firewall connection yaad rakhta hai - andar se gaya request ka reply apne aap allow hota hai.
- Zyada trusted zone se kam trusted zone jaana allowed; ulta blocked (jab tak rule na ho).
- **NGFW** mein application control, IPS, URL filtering bhi hota hai.

PacketShala mein **Cisco ASA** apne asli commands ke saath hai (\`nameif\`, \`object network\`, \`access-group\`), router par zone-based firewall hai, aur ek simple firewall FW-4 bhi, jismein rules ki table hai.`,
      example: 'Inside (security 100) PCs can browse the Internet (security 0). The Internet cannot start connections to the inside. A DMZ web server (security 50) is reachable from outside only because a rule permits TCP 80 to it.',
      diagram: `[Inside 100]---[ FW ]---[Outside 0]--- Internet
                  |
              [DMZ 50] Web server`,
      commands: [
        ['nameif inside', 'Name the zone of an interface (PacketShala firewall)'],
        ['security-level 100', 'Set the trust level of the interface (0-100)'],
      ],
      mistakes: ['Assuming a firewall replaces ACLs on routers everywhere - defence in depth uses both.', 'Forgetting that stateful replies are allowed - you do not need a rule for return traffic.', 'Opening "any any" rules to "make it work".'],
      quiz: [
        { q: 'What makes a firewall "stateful"?', o: ['It stores its configuration in NVRAM', 'It tracks sessions and automatically permits return traffic', 'It blocks all traffic by default', 'It uses static routes'], a: 1, e: 'Stateful inspection keeps a connection table.' },
        { q: 'Which feature is typical of an NGFW but not of a basic packet filter?', o: ['Filtering by IP address', 'Application visibility and IPS', 'Filtering by port number', 'Routing'], a: 1, e: 'NGFWs add application awareness and intrusion prevention.' },
      ],
      exercise: 'Build PC - Firewall - Server. Give the PC side "nameif inside / security-level 100" and the server side "nameif dmz / security-level 50". Ping both ways and explain the result in the packet flow panel.',
    },
    {
      id: 'm1-ap',
      title: 'Access Points',
      en: `An **access point (AP)** connects **wireless clients** to the wired network. It is a Layer 2 bridge between 802.11 radio and Ethernet.

- Advertises one or more **SSIDs** (network names). Each SSID can map to a **VLAN**.
- **Autonomous APs** are configured one by one. **Lightweight APs** are managed by a **Wireless LAN Controller (WLC)** using CAPWAP tunnels.
- An AP uplink port that carries several SSIDs/VLANs must connect to a **trunk** port; a single-SSID AP can use an access port.
- A home "wireless router" = router + switch + AP + DHCP + NAT in one box.`,
      hi: `**Access Point (AP)** wireless devices ko wired LAN se jodta hai (Layer 2 bridge).

- Ek ya zyada **SSID** broadcast karta hai, har SSID ek **VLAN** se map ho sakta hai.
- **Autonomous AP** alag-alag configure hote hain, **lightweight AP** ko **WLC** manage karta hai (CAPWAP).
- Multiple VLAN wale AP ka uplink **trunk** port par lagao.
- Ghar ka "Wi-Fi router" = router + switch + AP + DHCP + NAT ek box mein.`,
      example: 'AP1 broadcasts "Staff" (VLAN 10) and "Guest" (VLAN 30). Its uplink connects to switch port Gi0/1 configured as a trunk allowing VLANs 10 and 30.',
      diagram: `  Laptop ))) [AP1] ==trunk== [Switch] --- [Router]
  SSID Staff -> VLAN 10, SSID Guest -> VLAN 30`,
      mistakes: ['Connecting a multi-SSID AP to an access port (only one VLAN works).', 'Mistyping the WPA2 passphrase - clients never associate.', 'Thinking the AP gives IP addresses - DHCP comes from a router/server in that VLAN.'],
      quiz: [
        { q: 'Which device manages lightweight APs?', o: ['Firewall', 'Wireless LAN Controller', 'Layer 3 switch', 'DNS server'], a: 1, e: 'Lightweight APs are controlled by a WLC via CAPWAP.' },
        { q: 'An AP maps SSID "Staff" to VLAN 10 and "Guest" to VLAN 30. How should the switch port to the AP be configured?', o: ['Access VLAN 10', 'Access VLAN 30', 'Trunk carrying VLANs 10 and 30', 'Routed port'], a: 2, e: 'Multiple VLANs on one link require an 802.1Q trunk.' },
      ],
      exercise: 'Add an Access Point and a Laptop. In the laptop Config tab, join the AP SSID with the right passphrase and watch the dashed wireless link appear.',
    },
    {
      id: 'm1-servers',
      title: 'Servers',
      en: `A **server** is an end device that **provides services** to clients. Common network services:

| Service | Port | Purpose |
|---|---|---|
| DHCP | UDP 67/68 | Gives IP settings automatically |
| DNS | UDP/TCP 53 | Resolves names to IP addresses |
| HTTP / HTTPS | TCP 80 / 443 | Web pages |
| FTP | TCP 20/21 | File transfer with login |
| TFTP | UDP 69 | Simple file transfer (config backups) |
| NTP | UDP 123 | Time synchronization |
| Syslog | UDP 514 | Central log collection |
| SNMP | UDP 161/162 | Monitoring |

Servers should use a **static IP address** (or a DHCP reservation) so clients can always find them.`,
      hi: `**Server** ek end device hai jo clients ko **services** deta hai - jaise DHCP (IP dena), DNS (naam se IP), HTTP (website), FTP/TFTP (files), NTP (time), Syslog (logs).

Server ka IP **static** rakho taaki clients use hamesha dhoondh sakein.`,
      example: 'Server 192.168.1.10 runs DHCP for 192.168.1.0/24 and DNS with record www.office.local -> 192.168.1.10. A PC with DHCP gets an IP, then browses http://www.office.local.',
      diagram: `PC (DHCP) --[Switch]-- Server 192.168.1.10
                          DHCP, DNS, HTTP`,
      mistakes: ['Giving a server a DHCP address that changes.', 'Turning on DHCP on two servers with overlapping pools.', 'Forgetting to set the DNS server on clients - names will not resolve.'],
      quiz: [
        { q: 'Which protocol and port does DNS normally use for queries?', o: ['TCP 80', 'UDP 53', 'UDP 69', 'TCP 23'], a: 1, e: 'DNS queries use UDP 53 (TCP 53 for large responses/zone transfers).' },
        { q: 'Which service would you use to back up a router config with no authentication?', o: ['FTP', 'TFTP', 'SSH', 'HTTP'], a: 1, e: 'TFTP is simple, connectionless (UDP 69) and has no login.' },
      ],
      exercise: 'Put a server on a LAN, enable DHCP and DNS in its Services tab, set a PC to DHCP, and open the server web page from the PC Web Browser by name.',
      labs: ['lab-16'],
    },
    {
      id: 'm1-topologies',
      title: 'Network topologies & architectures',
      en: `**Physical topology** = how cables connect; **logical topology** = how data flows.

- **Star**: every device connects to a central switch. Most common LAN design.
- **Extended star / hierarchical**: access switches connect to distribution/core switches.
- **Mesh / partial mesh**: many redundant links between routers - resilient but costly.
- **Bus / ring**: legacy.

Cisco campus architectures:
- **Three-tier**: *Access* (end devices), *Distribution* (policy, inter-VLAN routing), *Core* (fast backbone).
- **Two-tier (collapsed core)**: distribution and core combined - for small/medium sites.
- **Spine-leaf**: data centres; every leaf connects to every spine, giving equal-cost paths.
- **SOHO**: one all-in-one router. **WAN**: connects sites; **cloud**: services hosted by a provider (IaaS/PaaS/SaaS).`,
      hi: `**Physical topology** = cable kaise lage hain; **logical** = data kaise chalta hai.

- **Star**: sab devices ek central switch se - sabse common.
- **Mesh**: bahut saare redundant links - reliable par mehenga.

Cisco design:
- **Three-tier**: Access (users), Distribution (policy/VLAN routing), Core (fast backbone).
- **Two-tier / collapsed core**: chhote office ke liye.
- **Spine-leaf**: data center - har leaf har spine se juda.
- **SOHO**: ghar/chhota office, ek all-in-one router.`,
      example: 'A 3-floor office: each floor has an access switch (star). All access switches uplink to two distribution/core switches (collapsed core) for redundancy.',
      diagram: `        [Core1]====[Core2]
         /   \\      /   \\
     [Acc1] [Acc2] [Acc3]
      | |    | |    | |
     PCs    PCs    PCs`,
      mistakes: ['Confusing physical and logical topology.', 'Connecting access switches in a daisy chain instead of to the distribution layer.', 'Thinking spine switches connect to each other in spine-leaf (they do not).'],
      quiz: [
        { q: 'In a two-tier campus design, which layers are combined?', o: ['Access and distribution', 'Distribution and core', 'Access and core', 'Core and WAN'], a: 1, e: 'A collapsed core merges distribution and core.' },
        { q: 'In a spine-leaf design, each leaf switch connects to:', o: ['One spine only', 'Every spine switch', 'Other leaf switches only', 'The Internet directly'], a: 1, e: 'Every leaf connects to every spine.' },
      ],
      exercise: 'Open Office Network Labs > Multi-Floor Office and identify the access, distribution and core devices.',
    },
    {
      id: 'm1-osi',
      title: 'OSI Model',
      en: `The **OSI model** splits networking into **7 layers** so each problem can be studied separately.

| # | Layer | PDU | Examples |
|---|---|---|---|
| 7 | Application | Data | HTTP, DNS, SSH |
| 6 | Presentation | Data | encryption, encoding (TLS, JPEG) |
| 5 | Session | Data | session setup/teardown |
| 4 | Transport | Segment | TCP, UDP (ports) |
| 3 | Network | Packet | IP, ICMP, OSPF - routers |
| 2 | Data Link | Frame | Ethernet, MAC - switches |
| 1 | Physical | Bits | cables, signals, hubs |

**Encapsulation**: going down the stack each layer adds a header (data -> segment -> packet -> frame -> bits). **De-encapsulation** removes them at the receiver.

Memory trick (top-down): **A**ll **P**eople **S**eem **T**o **N**eed **D**ata **P**rocessing.`,
      hi: `**OSI model** networking ko **7 layers** mein baant-ta hai:
7 Application, 6 Presentation, 5 Session, 4 Transport (TCP/UDP), 3 Network (IP, router), 2 Data Link (MAC, switch), 1 Physical (cable).

Data neeche jaate waqt har layer header jodti hai (**encapsulation**): data -> segment -> packet -> frame -> bits. Receiver par ulta hota hai.

Yaad rakhne ka tarika: "All People Seem To Need Data Processing".
Troubleshooting mein bhi neeche se upar check karo: cable (L1) -> MAC/VLAN (L2) -> IP/route (L3).`,
      example: 'Opening a website: HTTP request (L7) -> TCP segment port 80 (L4) -> IP packet to 93.184.216.34 (L3) -> Ethernet frame to the gateway MAC (L2) -> electrical signals (L1).',
      diagram: `Sender                Receiver
L7 Data      ---->    L7
L4 [TCP|Data]         L4
L3 [IP|TCP|Data]      L3
L2 [Eth|IP|TCP|Data|FCS] L2
L1 101010...          L1`,
      mistakes: ['Mixing up PDU names (segment = L4, packet = L3, frame = L2).', 'Putting switches at L3 - a basic switch is L2.', 'Troubleshooting from L7 first instead of checking physical/L2 issues.'],
      quiz: [
        { q: 'What is the PDU at the Transport layer?', o: ['Frame', 'Packet', 'Segment', 'Bit'], a: 2, e: 'TCP/UDP produce segments (UDP: datagrams).' },
        { q: 'Which layer uses MAC addresses?', o: ['Layer 1', 'Layer 2', 'Layer 3', 'Layer 4'], a: 1, e: 'Data Link layer (Ethernet) uses MAC addresses.' },
        { q: 'At which layer does OSPF operate?', o: ['Layer 2', 'Layer 3', 'Layer 4', 'Layer 7'], a: 1, e: 'OSPF is a Layer 3 routing protocol carried directly in IP (protocol 89).' },
      ],
      exercise: 'Ping from PC1 to a PC behind a router and open the Packet Flow panel. For each step, write down which OSI layer the device is using (L2 switch vs L3 router).',
    },
    {
      id: 'm1-tcpip',
      title: 'TCP/IP Model',
      en: `The **TCP/IP model** is the model the Internet actually uses. It has **4 layers** (some books show 5 by splitting Network Access):

| TCP/IP layer | OSI layers | Protocols |
|---|---|---|
| Application | 5, 6, 7 | HTTP, DNS, DHCP, SSH, FTP |
| Transport | 4 | TCP, UDP |
| Internet | 3 | IPv4, IPv6, ICMP |
| Network Access (Link) | 1, 2 | Ethernet, Wi-Fi |

Each host has an **IP address** (logical, Layer 3) and a **MAC address** (physical, Layer 2). Applications are identified by **port numbers** (Layer 4).`,
      hi: `**TCP/IP model** Internet ka asli model hai - **4 layers**:
Application (OSI 5-7), Transport (TCP/UDP), Internet (IP, ICMP), Network Access (Ethernet, Wi-Fi).

Har host ke paas **IP address** (L3) aur **MAC address** (L2) hota hai. Application ko **port number** (L4) se pehchaana jaata hai.`,
      example: 'When you SSH to a router: Application = SSH, Transport = TCP port 22, Internet = IP to 10.0.0.1, Network Access = Ethernet frame to the next-hop MAC.',
      mistakes: ['Saying TCP/IP has 7 layers.', 'Thinking ICMP is a transport protocol - it is part of the Internet layer.', 'Forgetting DHCP and DNS are application-layer protocols.'],
      quiz: [
        { q: 'Which TCP/IP layer corresponds to OSI Layer 3?', o: ['Application', 'Transport', 'Internet', 'Network Access'], a: 2, e: 'The Internet layer = OSI Network layer.' },
        { q: 'Which protocols belong to the TCP/IP Transport layer? (Choose two)', o: ['TCP', 'IP', 'UDP', 'ARP', 'ICMP'], a: [0, 2], e: 'TCP and UDP are the transport protocols.' },
      ],
      exercise: 'Map HTTP, DNS, TCP, UDP, IP, ICMP, Ethernet and ARP to the TCP/IP layers.',
    },
    {
      id: 'm1-ethernet',
      title: 'Ethernet',
      en: `**Ethernet (IEEE 802.3)** is the standard for wired LANs.

Ethernet frame fields: **Preamble/SFD**, **Destination MAC (6 bytes)**, **Source MAC (6 bytes)**, optional **802.1Q tag (4 bytes)**, **Type** (0x0800 = IPv4, 0x86DD = IPv6, 0x0806 = ARP), **Data (46-1500 bytes)**, **FCS** (CRC error check).

- Minimum frame 64 bytes, maximum 1518 bytes (1522 with a VLAN tag). MTU = 1500.
- Frames shorter than 64 bytes are **runts**; longer are **giants**; bad FCS = **CRC error**.
- Common speeds: 10BASE-T (10 Mbps), 100BASE-TX (Fast Ethernet), 1000BASE-T (Gigabit), 10GBASE-T/-SR.
- Modern Ethernet is **full-duplex** and switched, so there are no collisions.`,
      hi: `**Ethernet (802.3)** wired LAN ka standard hai.

Frame mein: Destination MAC, Source MAC, (VLAN tag), Type (0x0800 = IPv4), Data (46-1500 bytes), FCS (error check).

- Min frame 64 bytes, max 1518. MTU 1500.
- 64 se chhota = **runt**, bada = **giant**, galat FCS = **CRC error** (aksar kharab cable).
- Speeds: 10/100/1000 Mbps, 10 Gbps. Aaj kal full-duplex switching - collisions nahi hote.`,
      example: '"show interfaces g0/1" shows input errors and CRC counters. A rising CRC count usually means a damaged cable or a duplex mismatch.',
      diagram: `| Preamble | Dst MAC | Src MAC | 802.1Q | Type | Data 46-1500 | FCS |
     8        6         6       (4)     2                  4`,
      commands: [['show interfaces', 'Counters: input errors, CRC, runts, giants, collisions']],
      mistakes: ['Thinking the MTU (1500) includes the Ethernet header.', 'Ignoring rising CRC errors.', 'Confusing Ethernet (L2) with IP (L3).'],
      quiz: [
        { q: 'What is the purpose of the FCS field in an Ethernet frame?', o: ['Identify the VLAN', 'Detect transmission errors', 'Carry the source IP', 'Sequence frames'], a: 1, e: 'The Frame Check Sequence is a CRC used to detect errors.' },
        { q: 'An Ethernet frame smaller than 64 bytes is called a:', o: ['Giant', 'Runt', 'Jumbo', 'CRC'], a: 1, e: 'Frames below the 64-byte minimum are runts.' },
      ],
      exercise: 'On a router, run "show interfaces g0/0" and find the MTU, bandwidth, and error counters.',
    },
    {
      id: 'm1-mac',
      title: 'MAC Addresses',
      en: `A **MAC address** is the **48-bit (6-byte) Layer 2 address** burned into every network interface. Written in hex, e.g. \`00:1A:2B:3C:4D:5E\`, \`001a.2b3c.4d5e\` (Cisco) or \`00-1A-2B-3C-4D-5E\` (Windows).

- First 24 bits = **OUI** (vendor), last 24 bits = device-specific.
- **Unicast**: one interface. **Broadcast**: \`FFFF.FFFF.FFFF\` (all hosts in the VLAN). **Multicast**: a group (e.g. 0100.5Exx.xxxx for IPv4 multicast).
- MAC addresses are only used **inside one LAN segment**. When a router forwards a packet, it **rewrites** the source and destination MACs, while the IP addresses stay the same (without NAT).`,
      hi: `**MAC address** 48-bit ka Layer 2 address hai jo har network card mein hota hai, jaise \`001a.2b3c.4d5e\`.

- Pehle 24 bit = **OUI** (company), baaki 24 = device ka.
- Broadcast MAC = \`FFFF.FFFF.FFFF\`.
- MAC sirf **local LAN** mein kaam aata hai. Router packet aage bhejte waqt **MAC badal deta hai**, lekin IP same rehta hai.`,
      example: 'PC1 -> R1 -> PC2: on the first LAN the frame is PC1-MAC -> R1-G0/0-MAC; on the second LAN it is R1-G0/1-MAC -> PC2-MAC. Source/destination IPs never change. See this in the **Packet flow** panel: every value that a device changes is shown as old → new.',
      commands: [
        ['show interfaces g0/0 | include address', 'Show an interface MAC (BIA)'],
        ['show mac address-table', 'MACs learned by a switch'],
        ['ipconfig /all', 'PC: Physical Address'],
      ],
      mistakes: ['Expecting the destination MAC to be the remote PC when it is on another subnet (it is the gateway MAC).', 'Thinking MAC addresses are routable.', 'Confusing 48-bit MAC with 32-bit IPv4.'],
      quiz: [
        { q: 'How many bits are in a MAC address?', o: ['32', '48', '64', '128'], a: 1, e: 'MAC addresses are 48 bits.' },
        { q: 'PC1 (192.168.1.10) sends a packet to 10.1.1.10 through its gateway. What destination MAC does PC1 use?', o: ['The MAC of 10.1.1.10', 'FFFF.FFFF.FFFF', 'The MAC of its default gateway', 'Its own MAC'], a: 2, e: 'For remote destinations, frames go to the gateway MAC.' },
      ],
      exercise: 'Ping across a router and step through the Packet Flow: write down the source/destination MAC on each link.',
      labs: ['lab-09'],
    },
    {
      id: 'm1-ipv4',
      title: 'IPv4 addressing',
      en: `An **IPv4 address** is **32 bits**, written as 4 decimal octets: \`192.168.10.25\`. A **subnet mask** (\`255.255.255.0\` = **/24**) shows which bits are the **network** part and which are the **host** part.

- **Network address**: all host bits 0 (first address). **Broadcast**: all host bits 1 (last address). Usable hosts = 2^h - 2.
- **Private ranges (RFC 1918)**: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 - not routed on the Internet, need NAT.
- **Special**: 127.0.0.0/8 loopback, 169.254.0.0/16 APIPA (no DHCP), 0.0.0.0 default.
- Classful (historic): A 1-126 (/8), B 128-191 (/16), C 192-223 (/24), D 224-239 multicast, E 240-255 experimental.

Two hosts can talk **directly** only if they are in the **same subnet**; otherwise they send to their **default gateway**.`,
      hi: `**IPv4 address** 32 bit ka hota hai, jaise 192.168.10.25. **Subnet mask** (255.255.255.0 = /24) batata hai kaunsa hissa **network** hai aur kaunsa **host**.

- Pehla address = network ID, aakhri = broadcast, usable = 2^h - 2.
- **Private IPs**: 10.x.x.x, 172.16-31.x.x, 192.168.x.x - Internet par jaane ke liye **NAT** chahiye.
- 169.254.x.x = APIPA (DHCP nahi mila), 127.0.0.1 = loopback.

Same subnet wale hosts seedhe baat karte hain, doosre subnet ke liye **default gateway** chahiye.`,
      example: '192.168.10.25/24 -> network 192.168.10.0, broadcast 192.168.10.255, hosts .1-.254. A PC at 192.168.10.25/24 can reach 192.168.10.80 directly but needs the gateway for 192.168.20.5.',
      commands: [
        ['ip address 192.168.10.1 255.255.255.0', 'Router/SVI IPv4 address'],
        ['ipconfig', 'Windows: show IPv4 settings'],
      ],
      mistakes: ['Assigning the network or broadcast address to a host.', 'Wrong mask on one host (e.g. /16 vs /24) - it thinks remote hosts are local.', 'Using a public range inside your LAN.'],
      quiz: [
        { q: 'Which address is private?', o: ['172.32.1.1', '172.20.5.9', '192.169.1.1', '11.0.0.1'], a: 1, e: '172.16.0.0/12 covers 172.16.0.0-172.31.255.255.' },
        { q: 'How many usable host addresses are in a /26?', o: ['30', '62', '64', '126'], a: 1, e: '2^6 - 2 = 62.' },
        { q: 'A Windows PC shows 169.254.33.10. What is the most likely cause?', o: ['DNS failure', 'It could not reach a DHCP server', 'Wrong gateway', 'Duplex mismatch'], a: 1, e: 'APIPA is used when DHCP fails.' },
      ],
      exercise: 'Use the Subnetting Calculator for 10.4.77.200/21 and verify the network, broadcast and host range by hand.',
      labs: ['lab-03'],
    },
    {
      id: 'm1-ipv6',
      title: 'IPv6 basics',
      en: `**IPv6** uses **128-bit** addresses written as 8 groups of 4 hex digits: \`2001:0db8:0000:0000:0000:ff00:0042:8329\`.

**Shortening rules**: drop leading zeros in a group (\`0db8\` -> \`db8\`), and replace **one** run of all-zero groups with \`::\` -> \`2001:db8::ff00:42:8329\`.

Address types:
- **Global unicast** (2000::/3) - public, routable. Typical: /48 site, /64 subnet.
- **Unique local** (FC00::/7, usually FD..) - private.
- **Link-local** (FE80::/10) - automatic on every interface, used for neighbour discovery and as next-hop.
- **Multicast** (FF00::/8). There is **no broadcast** in IPv6.
- **::1** loopback, **::** unspecified.

Address assignment: static, **SLAAC** (host builds its address from the router's prefix + EUI-64 or random), **DHCPv6**. **EUI-64** inserts FFFE in the middle of the MAC and flips the 7th bit.`,
      hi: `**IPv6** 128-bit address hai, hex mein: 2001:db8::1.

Chhota karne ke rules: har group ke leading zero hata do, aur **sirf ek baar** lagatar zero groups ko \`::\` se replace karo.

Types: Global unicast (2000::/3), Unique local (FD..), **Link-local (FE80::/10)** - har interface par apne aap, Multicast (FF..). IPv6 mein **broadcast nahi hota**.

Address milne ke tareeke: static, **SLAAC**, DHCPv6. EUI-64 MAC ke beech FFFE daalta hai aur 7th bit flip karta hai.

PacketShala mein IPv6 poora chalta hai: SLAAC, static route, OSPFv3 aur ping. Module 7 aur Lab 34, 37 dekho.`,
      example: 'MAC 00:1A:2B:3C:4D:5E with prefix 2001:db8:1:1::/64 -> EUI-64 interface ID 021A:2BFF:FE3C:4D5E -> 2001:db8:1:1:21a:2bff:fe3c:4d5e.',
      commands: [
        ['ipv6 unicast-routing', 'Enable IPv6 routing on a router'],
        ['ipv6 address 2001:db8:1::1/64', 'Assign an IPv6 address'],
        ['show ipv6 interface brief', 'Show IPv6 addresses'],
      ],
      mistakes: ['Using "::" twice in one address (invalid).', 'Forgetting "ipv6 unicast-routing" on routers.', 'Expecting broadcast in IPv6.'],
      quiz: [
        { q: 'Which is the correct shortened form of 2001:0db8:0000:0000:0000:0000:0000:0001?', o: ['2001:db8::1', '2001:db8:0::0:1::', '2001::db8::1', '2001:db8:1'], a: 0, e: 'Leading zeros removed and one run of zeros replaced by ::.' },
        { q: 'Which prefix identifies IPv6 link-local addresses?', o: ['2000::/3', 'FC00::/7', 'FE80::/10', 'FF00::/8'], a: 2, e: 'Link-local = FE80::/10.' },
      ],
      exercise: 'Configure "ipv6 address 2001:db8:10::1/64" on a router interface and check "show ipv6 interface brief". Then enable "ipv6 unicast-routing", set a PC to IPv6 Automatic (SLAAC) and ping the router from the PC (Lab 34 does this end to end).',
    },
    {
      id: 'm1-tcpudp',
      title: 'TCP vs UDP',
      en: `Both are **Transport layer (L4)** protocols that use **port numbers** to identify applications.

| | TCP | UDP |
|---|---|---|
| Connection | Connection-oriented (**3-way handshake** SYN, SYN-ACK, ACK) | Connectionless |
| Reliability | Acknowledgements, retransmission, sequencing | None (best effort) |
| Flow control | Windowing | None |
| Header | 20 bytes | 8 bytes |
| Used by | HTTP/HTTPS, SSH, Telnet, FTP, SMTP | DNS queries, DHCP, TFTP, SNMP, Syslog, VoIP/video |

**Well-known ports**: FTP 20/21, SSH 22, Telnet 23, SMTP 25, DNS 53, DHCP 67/68, TFTP 69, HTTP 80, NTP 123, SNMP 161/162, HTTPS 443, Syslog 514.`,
      hi: `TCP aur UDP dono **Layer 4** protocols hain jo **port number** use karte hain.

- **TCP**: connection banata hai (SYN, SYN-ACK, ACK), reliable hai - ACK, retransmission. Use: HTTP, HTTPS, SSH, FTP.
- **UDP**: connectionless, fast, koi guarantee nahi. Use: DNS, DHCP, TFTP, VoIP, video.

Important ports yaad karo: SSH 22, Telnet 23, DNS 53, DHCP 67/68, TFTP 69, HTTP 80, HTTPS 443.`,
      example: 'An extended ACL "permit tcp any host 192.168.1.10 eq 80" allows web traffic but a UDP DNS query to the same server would still be blocked by the implicit deny.',
      mistakes: ['Thinking DNS uses only TCP.', 'Mixing up TFTP (UDP 69) and FTP (TCP 20/21).', 'Writing "permit udp ... eq 80" for web traffic.'],
      quiz: [
        { q: 'Which protocol uses a three-way handshake?', o: ['UDP', 'TCP', 'ICMP', 'ARP'], a: 1, e: 'TCP establishes connections with SYN, SYN-ACK, ACK.' },
        { q: 'Which applications normally use UDP? (Choose two)', o: ['SSH', 'DHCP', 'HTTPS', 'TFTP', 'Telnet'], a: [1, 3], e: 'DHCP (67/68) and TFTP (69) use UDP.' },
        { q: 'What port does SSH use?', o: ['21', '22', '23', '443'], a: 1, e: 'SSH = TCP 22.' },
      ],
      exercise: 'Use the Packet Flow panel: run an SSH (TCP 22) test and a DNS lookup from a PC and compare the protocol shown in each step.',
    },
    {
      id: 'm1-arp',
      title: 'ARP',
      en: `**ARP (Address Resolution Protocol)** finds the **MAC address** that belongs to a known **IPv4 address** on the local LAN.

1. PC1 wants to send to 192.168.1.20 (same subnet) - or to its gateway for remote destinations.
2. It checks its **ARP cache**. If missing, it sends an **ARP Request** as a **broadcast** (dst MAC FFFF.FFFF.FFFF): "Who has 192.168.1.20? Tell 192.168.1.10".
3. Only the owner replies with a **unicast ARP Reply** containing its MAC.
4. Both sides cache the mapping (Windows ~2 min, Cisco 4 hours).

That is why the **first ping to a new destination on a Cisco router often shows ".!!!!"** - the first echo is dropped while ARP resolves.

**Proxy ARP**: a router answers ARP for a remote network. **Gratuitous ARP**: a host announces its own IP/MAC (used for duplicate detection and HSRP failover).`,
      hi: `**ARP** IP address se **MAC address** pata karta hai (local LAN mein).

1. PC ARP cache check karta hai.
2. Nahi mila to **broadcast** bhejta hai: "192.168.1.20 kiska hai?"
3. Sirf wahi device **unicast reply** mein apna MAC bhejta hai.
4. Dono cache mein save kar lete hain.

Isi liye Cisco router par pehla ping aksar \`.!!!!\` dikhata hai - pehla packet ARP ke time drop ho jata hai.

Remote network ke liye PC **gateway ka MAC** ARP se nikalta hai, remote PC ka nahi.`,
      example: 'PC1> arp -a shows "192.168.1.1  00-1a-2b-...  dynamic" after pinging the Internet: the only MAC it needs for remote traffic is the gateway\'s.',
      diagram: `PC1 --ARP Request (broadcast)--> all hosts
PC1 <--ARP Reply (unicast)------ PC2`,
      commands: [
        ['arp -a', 'PC: show ARP cache'],
        ['show arp / show ip arp', 'Router: ARP table'],
        ['clear arp-cache', 'Router: flush dynamic ARP entries'],
      ],
      mistakes: ['Thinking ARP crosses routers.', 'Expecting the remote host MAC in the PC ARP table.', 'Panicking at ".!!!!" - the first dot is normal ARP resolution.'],
      quiz: [
        { q: 'What is the destination MAC of an ARP request?', o: ['The gateway MAC', 'FFFF.FFFF.FFFF', '0000.0000.0000', 'The target host MAC'], a: 1, e: 'ARP requests are broadcasts.' },
        { q: 'Why does the first ping from a router often show ".!!!!"?', o: ['The link is flapping', 'The first packet is dropped while ARP resolves the next hop', 'An ACL blocks the first packet', 'STP is converging'], a: 1, e: 'IOS drops the packet that triggered ARP.' },
      ],
      exercise: 'Ping from PC1 to PC2, then run "arp -a" on PC1 and "show mac address-table" on the switch. Then ping a remote network and check again.',
      labs: ['lab-10'],
    },
    {
      id: 'm1-icmp',
      title: 'ICMP, ping & traceroute',
      en: `**ICMP (Internet Control Message Protocol)** carries **error and diagnostic messages** for IP.

| Type | Meaning |
|---|---|
| 8 / 0 | Echo request / Echo reply (ping) |
| 3 | Destination unreachable (net, host, port, administratively prohibited) |
| 11 | Time exceeded (TTL reached 0 - used by traceroute) |
| 5 | Redirect |

**Cisco ping symbols**: \`!\` reply, \`.\` timeout, \`U\` destination unreachable received, \`Q\` source quench, \`M\` could not fragment, \`?\` unknown.

**traceroute** sends packets with TTL = 1, 2, 3...; each router that drops one returns *time exceeded*, revealing the path. Windows uses \`tracert\`.`,
      hi: `**ICMP** IP ka error/diagnostic protocol hai.

- Type 8/0 = echo request/reply (**ping**)
- Type 3 = destination unreachable (jaise ACL ne block kiya)
- Type 11 = time exceeded (**traceroute** isi se kaam karta hai)

Cisco ping symbols: \`!\` = reply mila, \`.\` = timeout, \`U\` = unreachable.

Traceroute TTL 1, 2, 3... ke saath packet bhejta hai - har router "time exceeded" bhejta hai, aur path dikh jaata hai.`,
      example: 'Ping shows "U.U.U": a router has an ACL denying the traffic and replies with ICMP "administratively prohibited". Traceroute stops at the last router that answered - the problem is just after it.',
      commands: [
        ['ping 10.1.1.1', 'Test reachability'],
        ['ping 10.1.1.1 source lo0', 'Ping using a specific source interface'],
        ['traceroute 10.1.1.1', 'Show the path (router)'],
        ['tracert 10.1.1.1', 'Show the path (Windows PC)'],
      ],
      mistakes: ['Assuming ping failure always means the destination is down (ACLs/firewalls may block ICMP).', 'Forgetting the return path: ping needs routes in both directions.', 'Reading "." and "U" as the same thing.'],
      quiz: [
        { q: 'Which ICMP message does traceroute rely on?', o: ['Echo reply', 'Time exceeded', 'Redirect', 'Source quench'], a: 1, e: 'Each hop returns ICMP Time Exceeded when TTL expires.' },
        { q: 'What does "U" mean in Cisco ping output?', o: ['Reply received', 'Timeout', 'Destination unreachable message received', 'Unknown packet type'], a: 2, e: 'U = an ICMP unreachable was received.' },
      ],
      exercise: 'In a 3-router network, run traceroute from R1 to the far LAN, then shut down one link and run it again.',
      labs: ['lab-05'],
    },
    {
      id: 'm1-cabling',
      title: 'Cabling & interfaces',
      en: `**Copper UTP** (RJ-45, max **100 m**):
- **Straight-through**: different device types - PC-switch, switch-router, router-switch.
- **Crossover**: same device types - switch-switch, router-router, PC-PC, PC-router.
- **Auto-MDIX** (on by default on modern switches) detects and fixes the wrong cable type.
- Categories: Cat5e (1 Gbps), Cat6/6a (10 Gbps).

**Fiber**:
- **Multimode (MMF)**: LED/VCSEL, shorter distances (hundreds of metres), cheaper - e.g. 1000BASE-SX.
- **Single-mode (SMF)**: laser, long distances (kilometres) - e.g. 1000BASE-LX.
- Immune to electromagnetic interference. Uses SFP/SFP+ transceivers.

**Serial** (legacy WAN): one side is **DCE** and provides the clock (\`clock rate 64000\`). Packet Tracer and IOS 12.4 / 15 ISR routers use a default of 2000000 bps when it is not set; some older routers have no default, so setting it on the DCE end is good practice.

**PoE** (Power over Ethernet) powers IP phones, APs and cameras through the cable.`,
      hi: `**Copper UTP** (max **100 metre**):
- **Straight-through**: alag type ke devices (PC-switch, switch-router).
- **Crossover**: same type (switch-switch, router-router, PC-PC, PC-router).
- **Auto-MDIX** galat cable ko bhi theek kar deta hai.

**Fiber**: multimode = kam distance, sasta; single-mode = laser, kilometres tak. EMI ka asar nahi.

**Serial** cable mein DCE side clock deti hai (\`clock rate 64000\`). Packet Tracer aur IOS 12.4 / 15 wale ISR routers set na karne par default 2000000 bps lete hain; kuch purane routers mein default nahi hota, isliye DCE side par set karna achhi aadat hai.

**PoE** se phone, AP, camera ko cable se hi bijli milti hai.`,
      example: 'Switch-to-switch uplink between buildings 300 m apart: copper is too long (100 m max), so use multimode or single-mode fiber with SFP modules.',
      commands: [
        ['show interfaces status', 'Port speed/duplex/type'],
        ['show interfaces serial 0/1/0', 'Serial interface status and encapsulation'],
        ['clock rate 64000', 'Set clock on the DCE serial interface'],
      ],
      mistakes: ['Using copper for links longer than 100 m.', 'Setting clock rate on the DTE end instead of the DCE end (check with "show controllers").', 'Mixing single-mode and multimode optics.'],
      quiz: [
        { q: 'Which cable is traditionally used between two switches without Auto-MDIX?', o: ['Straight-through', 'Crossover', 'Rollover', 'Serial'], a: 1, e: 'Like devices use crossover.' },
        { q: 'What is the maximum length of a standard UTP Ethernet segment?', o: ['50 m', '100 m', '185 m', '500 m'], a: 1, e: '100 metres.' },
        { q: 'Which fiber type supports the longest distances?', o: ['Multimode', 'Single-mode', 'Cat6', 'Coaxial'], a: 1, e: 'Single-mode fiber with lasers reaches many kilometres.' },
      ],
      exercise: 'Connect a PC to a switch, a switch to a switch and a router to a router. Check which cable type PacketShala recommends in the connect dialog and why.',
    },
    {
      id: 'm1-duplex',
      title: 'Duplex and speed',
      en: `**Half-duplex**: send *or* receive at one time (hubs, CSMA/CD, collisions possible). **Full-duplex**: send and receive at the same time (switches) - no collisions.

**Autonegotiation** lets both ends agree on the best speed and duplex. Problems appear when one side is hard-coded:
- If one side is set to \`speed 100\` / \`duplex full\` and the other side autonegotiates, the auto side can detect the speed but **not the duplex**, so it falls back to **half-duplex** (for 10/100) -> **duplex mismatch**.
- Symptoms: slow link, **late collisions** on the half side, **CRC/runts** on the full side.
- **Speed mismatch** brings the link **down**.

Best practice: leave both sides on auto, or hard-code **both** sides identically.`,
      hi: `**Half-duplex**: ek time par sirf bhejna ya lena (collisions ho sakte hain). **Full-duplex**: dono ek saath - collisions nahi.

**Autonegotiation** se dono sides speed/duplex decide karti hain. Agar ek side manual (100/full) hai aur doosri auto, to auto side **half-duplex** maan leti hai = **duplex mismatch** (slow network, late collisions, CRC errors).

Speed mismatch ho to link **down** ho jaata hai. Dono side auto rakho ya dono same manually set karo.`,
      example: 'Users complain the file server is slow. "show interfaces" shows late collisions on the switch port and CRC errors on the server side -> duplex mismatch. Set both to auto.',
      commands: [
        ['speed 100', 'Hard-code speed (interface mode)'],
        ['duplex full', 'Hard-code duplex (interface mode)'],
        ['show interfaces fa0/1', 'Check "Full-duplex, 100Mb/s" and collision counters'],
      ],
      mistakes: ['Hard-coding only one side.', 'Ignoring late collisions in "show interfaces".', 'Thinking duplex mismatch takes the link down (it does not; speed mismatch does).'],
      quiz: [
        { q: 'A switch port is set to auto, the PC is hard-coded to 100/full. What will the switch port most likely use?', o: ['100/full', '100/half', '10/half', 'Link down'], a: 1, e: 'It detects speed but cannot negotiate duplex, so it uses half for 10/100.' },
        { q: 'Which symptom points to a duplex mismatch?', o: ['Link is down', 'Late collisions on one side', 'err-disabled port', 'STP blocking'], a: 1, e: 'Late collisions on the half-duplex side are typical.' },
      ],
      exercise: 'On a switch port, configure "speed 100" and "duplex full", check "show running-config interface", and look at the message about the duplex mismatch. Ping 20 times through the link and read the collision and CRC counters in "show interfaces". Then return both sides to auto with "speed auto" / "duplex auto". Lab 43 has more of these faults.',
    },
    {
      id: 'm1-wireless',
      title: 'Wireless fundamentals',
      en: `Wi-Fi is defined by **IEEE 802.11**. Wireless is **half-duplex** and uses **CSMA/CA** (collision avoidance).

- **2.4 GHz**: longer range, more interference, only **3 non-overlapping channels (1, 6, 11)**.
- **5 GHz**: more channels, faster, shorter range. **6 GHz** (Wi-Fi 6E) adds even more.
- Standards: 802.11b/g (2.4), a (5), n = Wi-Fi 4, ac = Wi-Fi 5, ax = Wi-Fi 6/6E.
- **SSID** = network name; **BSS** = one AP and its clients, identified by the **BSSID** (AP radio MAC); **ESS** = several APs with the same SSID allowing roaming.
- RF problems: interference, absorption (walls, water), reflection, multipath.
- Modes: infrastructure (with AP), ad hoc (IBSS), mesh, repeater, workgroup bridge.`,
      hi: `Wi-Fi ka standard **802.11** hai. Wireless **half-duplex** hai aur **CSMA/CA** use karta hai.

- **2.4 GHz**: range zyada, interference zyada, sirf **3 non-overlapping channels (1, 6, 11)**.
- **5 GHz**: zyada channels, fast, range kam.
- **SSID** = network ka naam. **BSS** = ek AP + uske clients (BSSID = AP ka MAC). **ESS** = kai APs same SSID ke saath (roaming).
- Deewar, paani, doosre devices signal kam karte hain.`,
      example: 'Three APs in an office on 2.4 GHz should use channels 1, 6 and 11 so their coverage areas do not interfere.',
      mistakes: ['Putting neighbouring APs on channels 1 and 2 (overlap).', 'Thinking wireless is full-duplex.', 'Confusing SSID (name) and BSSID (AP MAC).'],
      quiz: [
        { q: 'Which 2.4 GHz channels do not overlap?', o: ['1, 2, 3', '1, 6, 11', '1, 5, 9, 13', '2, 7, 12'], a: 1, e: 'In most regions 1, 6 and 11 are the non-overlapping 2.4 GHz channels.' },
        { q: 'Which access method do 802.11 networks use?', o: ['CSMA/CD', 'CSMA/CA', 'Token passing', 'TDMA'], a: 1, e: 'Wireless uses collision avoidance.' },
      ],
      exercise: 'Build an AP with two SSIDs, connect two laptops (one to each SSID) and check which VLAN each laptop lands in.',
    },
    {
      id: 'm1-virtual',
      title: 'Virtualization: VMs, containers and VRFs',
      en: `**Virtualization** runs many "virtual" machines, networks or routing tables on one piece of hardware. It is CCNA 200-301 exam topic 1.12.

**Virtual machines (VMs)**
- A **hypervisor** shares one physical server's CPU, memory, disk and NICs between several VMs. Each VM has its own operating system.
- **Type 1 (bare metal)** runs directly on the hardware: VMware ESXi, Microsoft Hyper-V, KVM. Used in data centres.
- **Type 2 (hosted)** runs as an app on a normal OS: VirtualBox, VMware Workstation. Used on laptops for labs.
- Each VM has a **vNIC** connected to a **virtual switch (vSwitch)** inside the host. The vSwitch reaches the network through the server's physical NIC, often as an **802.1Q trunk**, so VMs can be in different VLANs.

**Containers**
- A container packs an app and its libraries but **shares the host's OS kernel**. It is much smaller than a VM and starts in seconds. Example: **Docker**; many containers are managed with **Kubernetes**.

**VRF (Virtual Routing and Forwarding)**
- A **VRF** gives one router **several separate routing tables**. Interfaces in different VRFs cannot reach each other by default, and the **same IP subnet can be used in two VRFs**.
- Used by service providers (one router, many customers) and to separate traffic like guest and staff. **VRF-lite** = VRFs without MPLS.

**Cloud** (a related idea): IaaS, PaaS and SaaS sell virtual servers, platforms and software as a service, built on the same virtualization.`,
      hi: `**Virtualization** = ek hi hardware par kai "virtual" machine, network ya routing table chalana. Ye CCNA 200-301 ka topic 1.12 hai.

- **VM**: **hypervisor** ek server ka CPU, RAM, disk aur NIC kai VMs mein baant deta hai. Har VM ka apna OS hota hai.
  - **Type 1 (bare metal)**: seedha hardware par (ESXi, Hyper-V, KVM). Data centre mein.
  - **Type 2 (hosted)**: Windows jaise OS ke upar ek app (VirtualBox, VMware Workstation). Laptop par lab ke liye.
  - VM ka **vNIC** host ke andar **vSwitch** se judta hai, aur vSwitch physical NIC (aksar **trunk**) se network se.
- **Container** (jaise **Docker**): app aur uski libraries, lekin host ka **OS kernel share** karta hai. VM se bahut halka, seconds mein start.
- **VRF**: ek router mein **kai alag routing tables**. Do VRF mein **same IP subnet** bhi chal sakta hai.`,
      example: 'A company runs 20 servers as VMs on two ESXi hosts. Each host has one 10G trunk to the switch carrying VLAN 10 (web VMs) and VLAN 20 (database VMs). A provider router has VRF CUST-A and VRF CUST-B, and both customers use 192.168.1.0/24 without any clash.',
      diagram: `   VM1   VM2   VM3        (each has a vNIC)
     \\    |    /
     [ vSwitch ]           inside the host
         |
   physical NIC --trunk-- [Switch]
   Type 1 hypervisor on the server hardware`,
      mistakes: [
        'Thinking a container has its own OS kernel like a VM.',
        'Mixing up Type 1 (on the hardware) and Type 2 (on a host OS) hypervisors.',
        'Thinking two VRFs can talk to each other by default.',
      ],
      quiz: [
        { q: 'Which hypervisor type runs directly on the server hardware?', o: ['Type 1', 'Type 2', 'Container', 'VRF'], a: 0, e: 'Type 1 = bare metal (ESXi, Hyper-V, KVM).' },
        { q: 'What do containers share with the host?', o: ['Nothing', 'The OS kernel', 'The MAC address', 'The routing table'], a: 1, e: 'Containers share the host kernel; VMs each run their own OS.' },
        { q: 'What does a VRF give a router?', o: ['More interfaces', 'Several separate routing tables', 'Faster CPU', 'A virtual IP for HSRP'], a: 1, e: 'Each VRF is its own routing and forwarding table; subnets may overlap between VRFs.' },
        { q: 'How do VMs on one host usually connect to the physical network?', o: ['Through a virtual switch and the physical NIC', 'Directly to the router', 'Through a console cable', 'They cannot'], a: 0, e: 'vNIC -> vSwitch -> physical NIC (often a trunk).' },
      ],
      exercise: 'PacketShala does not simulate hypervisors or containers. Draw one server with three VMs in VLAN 10 and 20, its vSwitch, and the trunk to a switch, then build the switch side in PacketShala: VLAN 10 and 20 and a trunk port toward the host, plus a Server on a VLAN 10 access port standing in for one VM. For the VRFs: on a router enter "ip vrf RED" and "ip vrf BLUE", put one interface into each with "ip vrf forwarding", give both the same address, and compare "show ip route vrf RED" with "show ip route".',
    },
  ],
};
