import type { Module } from '../types';

// Topics that are new or bigger in CCNA 200-301 v2.0 (first exam day: 3 February 2027).
export const m7: Module = {
  id: 'm7',
  num: 7,
  title: 'New in CCNA v2.0 (exam from February 2027)',
  weight: 'v2.0',
  intro: 'What changes on 3 February 2027, and lessons for the new topics: more troubleshooting, OSPFv3, VRRP, AAA servers, SCP, layer 2 protection, clients on Windows, macOS and Linux, AI and Ansible.',
  topics: [
    {
      id: 'm7-v2',
      title: 'CCNA v1.1 or v2.0? What changes',
      en: `**2 February 2027** is the last day of the exam 200-301 **v1.1**. From **3 February 2027** you write **v2.0**. A certificate from v1.1 stays valid for its normal three years.

**What is different**
- 29 exam topics instead of 53. Fewer facts to learn, more **troubleshooting** and reading of command output.
- **New or bigger**: OSPFv3, VRRP, AAA with RADIUS and TACACS+, SCP and SFTP, storm control, RA guard, PoE, DNS record types, macOS and Linux clients, fibre signal levels, agentic AI, prompts, Ansible.
- **No longer listed**: TCP versus UDP, network topology designs, NTP, QoS, REST and JSON, SDN, Terraform, WLC pages. Still learn TCP and UDP ports: you need them for access lists.

**The five parts of v2.0 and where to learn them here**

| v2.0 topic | In PacketShala |
|---|---|
| **1 Infrastructure and connectivity (25 %)** | |
| 1.1 Interface and cable problems | Module 7: Interface and cable problems, Lab 43 |
| 1.2 Virtual machines and containers | Module 1: Virtualization |
| 1.3 IPv4 addresses and subnets | Module 1: IPv4, Subnetting page, tickets 1 to 3 |
| 1.4 IPv6 addresses | Module 7: IPv6 address troubleshooting, Lab 34, IPv6 tickets |
| 1.5 Wireless basics | Module 1: Wireless |
| 1.6 Clients on Windows, macOS, Linux | Module 7: Check a PC |
| 1.7 DHCP client, server, relay | Module 7: DHCP troubleshooting, Lab 45 |
| **2 Switching and network access (25 %)** | |
| 2.1 Interfaces, trunks, LACP, SVI | Module 2: VLAN, Trunk, LACP, Inter-VLAN |
| 2.2 Edge ports: VLAN, PoE, phones, APs | Module 2: Access ports, Module 7: PoE, Lab 44 |
| 2.3 CDP and LLDP | Module 2: CDP, LLDP |
| 2.4 show, logs, ping, traceroute, captures | Module 7: Extended ping and packet captures |
| 2.5 Rapid PVST+ | Module 2: STP, Rapid STP |
| **3 IP routing (20 %)** | |
| 3.1 Read the routing table | Module 3: Routing table |
| 3.2 Static routes, IPv4 and IPv6 | Module 3: Static routes, IPv6 tickets |
| 3.3 OSPFv2 and OSPFv3, one area | Module 3: OSPF, Module 7: OSPFv3, Lab 37 |
| 3.4 HSRP and VRRP status | Module 7: VRRP, Lab 38 |
| **4 Services and security (20 %)** | |
| 4.1 Local users, RADIUS, TACACS+ | Module 7: AAA client, Lab 39 |
| 4.2 SFTP and SCP | Module 7: SCP and SFTP, Lab 41 |
| 4.3 NAT and PAT | Module 4: NAT, PAT |
| 4.4 DNS records | Module 7: DNS records, Lab 42 |
| 4.5 IPsec VPN types | Module 5: VPN |
| 4.6 IPv4 access lists | Module 5: ACLs |
| 4.7 Layer 2 security | Module 5: Port security, DHCP snooping, DAI, Module 7: Storm control and RA guard, Lab 40 |
| **5 AI and network operations (10 %)** | |
| 5.1 Agentic AI | Module 7: AI, Agentic AI |
| 5.2 Prompts for generative AI | Module 7: Write a good prompt |
| 5.3 Ways to manage a network | Module 7: Ways to manage a network |
| 5.4 SNMP | Module 4: SNMP |
| 5.5 Tools such as Ansible | Module 7: Ansible, Lab 46 |

Before you book, read the exam topics on Cisco's own page. This table is a study aid and not an official Cisco document.`,
      hi: `**2 February 2027** ko exam **v1.1** ka aakhri din hai. **3 February 2027** se **v2.0** hoga. v1.1 se mila certificate apne poore 3 saal chalega.

- Topics kam (29), par **troubleshooting** aur show output padhna zyada.
- **Naya**: OSPFv3, VRRP, RADIUS/TACACS+, SCP/SFTP, storm control, RA guard, PoE, DNS records, macOS/Linux, AI, Ansible.
- **Hata diya**: NTP, QoS, REST/JSON, SDN, Terraform. Par TCP/UDP ports yaad rakho, ACL mein lagte hain.

Upar ki table mein likha hai ki kaunsa topic PacketShala mein kahan hai. Exam book karne se pehle Cisco ki apni website par topics zaroor dekho.`,
      example: 'Aman is ready in January 2027: v1.1 is fine. Priya starts in January and needs four months: she learns for v2.0 and begins with Module 1 to 5, then Module 7.',
      mistakes: ['Learning v1.1 topics such as QoS in detail for an exam after 3 February 2027.', 'Thinking a v1.1 certificate becomes invalid when v2.0 starts.', 'Skipping TCP and UDP ports because the topic is not listed any more. Access lists still use them.'],
      quiz: [
        { q: 'From which date is the CCNA 200-301 v2.0 exam given?', o: ['1 January 2027', '3 February 2027', '1 July 2027', '20 August 2027'], a: 1, e: 'The last day of v1.1 is 2 February 2027, the first day of v2.0 is 3 February 2027.' },
        { q: 'Which two topics are new in v2.0? (Choose two.)', o: ['OSPFv3', 'QoS per-hop behaviour', 'RA guard', 'JSON data'], a: [0, 2], e: 'OSPFv3 and RA guard are new. QoS and JSON were part of v1.1.' },
      ],
      exercise: 'Open the table above. Write down every line you could not explain to a friend, and start with those lessons.',
    },
    {
      id: 'm7-phys',
      title: 'Interface and cable problems',
      en: `When a link is bad, ask two questions: **is it up?** and **does it have errors?**

**The link is down**

| You see | Usual reason |
|---|---|
| administratively down | \`shutdown\` on this port |
| down / down | no signal: broken or missing cable, wrong pinout, other side off, **speed mismatch** |
| up / down | the cable works, but layer 2 does not (for example encapsulation on a serial link) |
| down / down (err-disabled) | the switch closed the port itself: port security, BPDU guard, storm control |

**The link is up, but slow or losing packets.** Read the counters in \`show interfaces\`:

| Counter | Meaning |
|---|---|
| input errors, **CRC** | frames arrived damaged: bad or too long cable, interference, duplex mismatch (on the full-duplex side) |
| **late collisions** | duplex mismatch (on the half-duplex side) or a cable that is too long |
| runts / giants | frames smaller than 64 bytes / bigger than the limit |
| output drops | the port has more to send than it can: the link is full |

**Duplex mismatch**: one side has fixed speed and duplex, the other side is on auto and falls back to **half** duplex. The link stays **up**. **Speed mismatch**: the link goes **down**.

**Copper**: up to **100 m**. \`test cable-diagnostics tdr\` measures the four pairs and shows where a wire is cut.

**Fibre**: multimode up to about 550 m, single-mode for kilometres (at 1 Gbps). \`show interfaces transceiver\` shows the received light in **dBm**. A number closer to 0 is stronger: -5 is good, -25 is very weak. Usual reasons for weak light are a dirty connector, a bend, or a cable that is too long.`,
      hi: `Do sawaal poochho: link **up** hai? aur **errors** aa rahe hain?

- **administratively down** = kisi ne \`shutdown\` lagaya.
- **down/down** = signal nahi: cable toota, galat pinout, saamne wala off, ya **speed mismatch**.
- **up** hai par slow = counters dekho: **CRC** = frame kharab aaya (kharab ya lambi cable), **late collisions** = **duplex mismatch**.

Yaad rakho: speed mismatch mein link **down** hota hai, duplex mismatch mein link **up** rehta hai par slow.

Copper **100 metre** tak. Fibre mein \`show interfaces transceiver\` se light (dBm) dekho: 0 ke paas = strong, -25 = bahut kamzor. Connector ganda ho to light kam ho jaati hai.`,
      example: 'PC3 is slow. `show interfaces fa0/3` says Full-duplex on both sides, but the CRC counter grows. Speed and duplex are fine, so the cable is the reason: TDR shows 135 m.',
      diagram: `SW1 fixed 100/full  ----------  SW2 auto -> 100/HALF
   CRC errors                     late collisions
        (link up, but slow: duplex mismatch)`,
      commands: [
        ['show interfaces status', 'All ports: status, VLAN, duplex, speed'],
        ['show interfaces fa0/1', 'Duplex, speed and all error counters'],
        ['show interfaces counters errors', 'Error counters of all switch ports'],
        ['clear counters', 'Set the counters to 0, then look which ones grow'],
        ['test cable-diagnostics tdr interface fa0/1', 'Measure a copper cable'],
        ['show cable-diagnostics tdr interface fa0/1', 'Result of the measurement'],
        ['show interfaces transceiver', 'Light levels of fibre ports'],
      ],
      mistakes: ['Looking only at up/down and not at the error counters.', 'Old errors: counters count since the last clear. Use "clear counters" and look again.', 'Repairing only one side of a duplex mismatch.', 'Connecting single-mode and multimode parts.'],
      quiz: [
        { q: 'An interface is up/up. The late collision counter grows. What is the most likely reason?', o: ['Wrong IP mask', 'Duplex mismatch', 'Missing default route', 'Wrong VLAN name'], a: 1, e: 'Late collisions appear on the half-duplex side of a duplex mismatch.' },
        { q: 'Which command shows the received light level of a fibre port?', o: ['show interfaces status', 'show interfaces transceiver', 'show cable-diagnostics tdr', 'show inventory'], a: 1, e: 'TDR is for copper. The transceiver command shows Tx and Rx power in dBm.' },
        { q: 'Two ports are fixed to 100 Mb/s and 1000 Mb/s. What is the state of the link?', o: ['up/up with errors', 'down', 'administratively down', 'err-disabled'], a: 1, e: 'With different speeds the two sides do not understand the signal, so the link stays down.' },
        { q: 'Which received level is the weakest?', o: ['-3 dBm', '-9 dBm', '-17 dBm', '-28 dBm'], a: 3, e: 'The further below 0, the weaker the light.' },
      ],
      exercise: 'Connect two switches, click the cable and set the length to 120 m. Ping 20 times through it and read `show interfaces counters errors`. Then do Lab 43.',
      labs: ['lab-43'],
    },
    {
      id: 'm7-poe',
      title: 'Power over Ethernet (PoE)',
      en: `**PoE** sends electric power and data through the same copper cable. The switch is the **PSE** (power sourcing equipment). The access point, camera or IP phone is the **PD** (powered device).

| Standard | Name | Power at the switch port | At the device |
|---|---|---|---|
| 802.3af | PoE | 15.4 W | 12.95 W |
| 802.3at | PoE+ | 30 W | 25.5 W |
| 802.3bt type 3 | UPOE / PoE++ | 60 W | 51 W |
| 802.3bt type 4 | PoE++ | up to 100 W | about 71 W |

**What happens when you plug in a device**: the switch sends a small test voltage. Only a real PD answers in the right way, so a normal laptop is never damaged. Then the switch reads the **class** (how much power is needed), grants the power, and the device starts.

**Power budget**: all ports share the power supply of the switch, for example 370 W. When the budget is used up, the next device gets **power-deny** and stays dark.

\`\`\`
interface g1/0/5
 power inline auto        ! default: find the device and give power
 power inline never       ! no power on this port
 power inline static max 30000   ! reserve 30 W for this port
\`\`\``,
      hi: `**PoE** = ek hi copper cable se data aur bijli dono. Switch power deta hai (**PSE**), AP / camera / IP phone power leta hai (**PD**).

- 802.3af = 15.4 W, 802.3at (PoE+) = 30 W, 802.3bt = 60 se 100 W.
- Switch pehle check karta hai ki saamne PoE device hai ya nahi, isliye normal laptop ko nuksan nahi hota.
- Saare ports ek hi **power budget** share karte hain. Budget khatam = **power-deny**, device band rahega.

Check: \`show power inline\`. Port par power band karne ke liye \`power inline never\`.`,
      example: 'A switch has 370 W. 24 access points with 30 W each need 720 W, so only 12 of them start. The rest shows power-deny in `show power inline`.',
      commands: [
        ['show power inline', 'Budget, used power and every port'],
        ['power inline auto', 'Give power when a device is found (default)'],
        ['power inline never', 'Switch the power off on this port'],
        ['shutdown / no shutdown', 'Restart a phone or access point from far away'],
      ],
      mistakes: ['Buying a switch without PoE for access points and cameras.', 'Counting only ports and not watts.', 'Trying PoE over fibre. Light carries no power.', 'A cable with only two working pairs or longer than 100 m.'],
      quiz: [
        { q: 'How much power can an 802.3at (PoE+) port give?', o: ['7 W', '15.4 W', '30 W', '100 W'], a: 2, e: '802.3af gives 15.4 W, 802.3at 30 W.' },
        { q: 'A new camera stays dark. "show power inline" says power-deny. What is the reason?', o: ['The camera is in the wrong VLAN', 'The power budget of the switch is used up', 'The cable is a crossover cable', 'CDP is off'], a: 1, e: 'power-deny means the switch found the device but has not enough power left.' },
      ],
      exercise: 'Place a 3650 switch and an access point. In the Config tab of the access point choose "Powered by the switch (PoE)". Look at `show power inline`, type `power inline never` on the port and watch the canvas. Then do Lab 44.',
      labs: ['lab-44'],
    },
    {
      id: 'm7-clients',
      title: 'Check a PC: Windows, macOS and Linux',
      en: `A user says "the network does not work". Four questions on the PC find most problems, on every system:

| Question | Windows | macOS | Linux |
|---|---|---|---|
| My address, mask, gateway | \`ipconfig /all\` | \`ifconfig\`, \`networksetup -getinfo Ethernet\` | \`ip addr\`, \`ip route\` |
| My gateway only | \`route print\` | \`route -n get default\` | \`ip route\` |
| My DNS server | \`ipconfig /all\` | \`scutil --dns\` | \`cat /etc/resolv.conf\` |
| New DHCP address | \`ipconfig /release\`, \`/renew\` | \`sudo ipconfig set en0 DHCP\` | \`sudo dhclient -v eth0\` |
| ARP table | \`arp -a\` | \`arp -a\` | \`ip neigh\` |
| Test a name | \`nslookup\` | \`dig\`, \`nslookup\` | \`dig\`, \`nslookup\` |
| Path to a host | \`tracert\` | \`traceroute\` | \`traceroute\` |
| Wi-Fi state | \`netsh wlan show interfaces\` | Wi-Fi menu | \`iw dev wlan0 link\`, \`nmcli\` |

**Port names**: Linux \`eth0\` / \`wlan0\` (or names like \`enp3s0\`), macOS \`en0\`, \`en1\`.

**The order that works**
1. **Address**: 169.254.x.x means DHCP failed. No address means no link.
2. **Ping the gateway**: fails → cable, VLAN, Wi-Fi password, wrong mask.
3. **Ping 8.8.8.8**: fails → routing, NAT or firewall.
4. **Ping a name**: only this fails → DNS.

**Wireless clients**: right SSID and password? Is the signal strong enough? Is the client on the wrong SSID (guest)?

In PacketShala choose the system in **Config → Operating system**. The Command Prompt then takes the commands of that system.`,
      hi: `User bole "net nahi chal raha" to PC par ye order follow karo:

1. **IP dekho**: 169.254.x.x = DHCP fail.
2. **Gateway ping** karo: fail = cable / VLAN / Wi-Fi password / mask.
3. **8.8.8.8 ping** karo: fail = routing / NAT.
4. **Naam ping** karo: sirf ye fail = DNS.

Commands: Windows \`ipconfig /all\`, macOS \`ifconfig\` aur \`networksetup -getinfo\`, Linux \`ip addr\` aur \`ip route\`. DNS check: Windows \`nslookup\`, macOS/Linux \`dig\`.

PacketShala mein PC ke **Config → Operating system** se Linux ya macOS chuno, phir wahi commands chalengi.`,
      example: 'Linux: `ip addr` shows inet 169.254.7.9/16. So the DHCP server did not answer. `sudo dhclient -v eth0` still gets no offer: look at the switch port VLAN and the DHCP relay.',
      commands: [
        ['ipconfig /all', 'Windows: everything about the address'],
        ['ip addr', 'Linux: addresses of all ports'],
        ['ip route', 'Linux: routes, "default via" is the gateway'],
        ['networksetup -getinfo Ethernet', 'macOS: address, mask, router'],
        ['dig www.office.local', 'macOS and Linux: ask DNS'],
      ],
      mistakes: ['Using ipconfig on Linux. On macOS ipconfig exists, but it is a different tool.', 'Testing with a name first. Then you do not know if DNS or the network is the problem.', 'Forgetting that a PC can have Wi-Fi and cable at the same time.'],
      quiz: [
        { q: 'Which command shows the default gateway on a Linux PC?', o: ['ipconfig /all', 'ip route', 'show ip route', 'scutil --dns'], a: 1, e: '"default via 192.168.1.1" in ip route is the gateway.' },
        { q: 'A PC pings 8.8.8.8, but www.example.com is not found. What do you check next?', o: ['The cable', 'The subnet mask', 'The DNS server', 'The switch port VLAN'], a: 2, e: 'The network works. Only the name lookup fails.' },
        { q: 'Which command gives the address, mask and router of a Mac network port?', o: ['networksetup -getinfo', 'ip addr', 'netsh wlan show interfaces', 'dhclient'], a: 0, e: 'networksetup -getinfo Wi-Fi or Ethernet.' },
      ],
      exercise: 'Take a PC with a working network. Switch it to Linux, then to macOS, and answer the four questions each time.',
    },
    {
      id: 'm7-dhcpts',
      title: 'DHCP troubleshooting: client, server, relay',
      en: `DHCP has three roles, and a Cisco router can play each one:

| Role | Command | Check |
|---|---|---|
| **Server** | \`ip dhcp pool LAN\` + network, default-router, dns-server | \`show ip dhcp binding\`, \`show ip dhcp pool\` |
| **Client** | \`ip address dhcp\` on the interface | \`show ip interface brief\` (method DHCP), \`show dhcp lease\` |
| **Relay** | \`ip helper-address 10.1.1.5\` on the client side interface | \`show ip interface g0/0\` |

**Messages**: Discover → Offer → Request → Ack (**DORA**). The Discover is a broadcast, so it stays in its VLAN. A router throws it away, unless it has a helper address: then it sends the message as a unicast to the server and writes its own address into the field **giaddr**. The server uses giaddr to pick the right pool.

**A client gets 169.254.x.x. Check in this order**
1. Is the port up and in the right VLAN? Is the trunk carrying the VLAN?
2. Same subnet as the server? If not: is there a helper address **on the interface of the clients**?
3. Is there a pool for exactly this subnet? Any free address left (excluded ranges)?
4. Can the server reach the address of the relay (gateway of the server, routes)?
5. Is DHCP snooping dropping the answer? The port to the server must be trusted.

**A client gets an address, but nothing works**: look at the gateway and DNS server that the pool gives.

A router that is a DHCP client also gets a **default route** with administrative distance **254**, so every other default route wins.`,
      hi: `DHCP ke 3 role: **server** (\`ip dhcp pool\`), **client** (\`ip address dhcp\`), **relay** (\`ip helper-address\`).

Discover broadcast hota hai, router usse aage nahi bhejta. Doosre subnet mein server ho to **clients wale interface** par \`ip helper-address <server>\` lagao.

PC ko 169.254.x.x mila to check karo: 1) port aur VLAN, 2) helper address, 3) us subnet ka pool aur free address, 4) server ka gateway, 5) DHCP snooping mein trusted port.

Router khud client ho to use default route bhi milta hai, jiska AD **254** hota hai.`,
      example: 'VLAN 30 is new. The PCs get 169.254.x.x, VLAN 10 works. The server has a pool for VLAN 30. On the layer 3 switch `show ip interface vlan 30` says "Helper address is not set". That is the reason.',
      commands: [
        ['ip helper-address 10.1.1.5', 'Relay: on the interface of the clients'],
        ['ip address dhcp', 'Client: this port asks for an address'],
        ['show dhcp lease', 'Client: address, server and gateway from DHCP'],
        ['renew dhcp g0/1', 'Client: ask again'],
        ['show ip dhcp binding', 'Server: who has which address'],
        ['show ip dhcp conflict', 'Server: addresses that were already in use'],
      ],
      mistakes: ['The helper address on the interface of the server.', 'Excluding the whole subnet.', 'A server without a default gateway: the offer cannot go back to the relay.', 'A pool with the wrong default-router: the PC has an address but no Internet.'],
      quiz: [
        { q: 'Clients in VLAN 20 need a DHCP server in VLAN 99. Where does "ip helper-address" go?', o: ['On the interface of VLAN 99', 'On the interface of VLAN 20', 'On the server', 'On every access port'], a: 1, e: 'The relay must hear the broadcast, so it is set where the clients are.' },
        { q: 'Which command makes a router interface ask for an address?', o: ['ip dhcp pool', 'ip address dhcp', 'ip helper-address', 'service dhcp'], a: 1, e: 'ip address dhcp turns the interface into a DHCP client.' },
        { q: 'How does the server know which pool to use for a relayed request?', o: ['From the MAC address', 'From giaddr, the address of the relay', 'From the host name', 'It uses the first pool'], a: 1, e: 'The relay writes the address of the client interface into giaddr.' },
      ],
      exercise: 'Do Lab 45. Then move the helper address to the wrong interface and look at the packet flow of `ipconfig /renew`.',
      labs: ['lab-45', 'lab-13'],
    },
    {
      id: 'm7-ipv6ts',
      title: 'IPv6 address troubleshooting',
      en: `**Know the address at first sight**

| Starts with | Type |
|---|---|
| 2 or 3 (2000::/3) | global unicast, Internet |
| FD (FC00::/7) | unique local, private |
| FE8, FE9, FEA, FEB (FE80::/10) | link-local, only on this LAN |
| FF (FF00::/8) | multicast. FF02::1 = all nodes, FF02::2 = all routers |

**Shorten correctly**: leave out zeros at the **front** of a group, and use **::** only **once**. 2001:DB8:2:: and 2001:DB8:20:: are different networks.

**Modified EUI-64**: how a device makes the last 64 bits from its MAC address.
1. MAC 00A1.33F6.4D01 → split in the middle and put **FFFE** in: 00A1:33**FF:FE**F6:4D01
2. Flip the 7th bit of the first byte: 00 → **02**
3. Interface ID: 02A1:33FF:FEF6:4D01

**SLAAC**: the router sends its prefix in a **Router Advertisement**, the PC adds the last 64 bits. This needs \`ipv6 unicast-routing\` on the router and a prefix of exactly **/64**.

**Typical faults**

| The PC has | Look for |
|---|---|
| only FE80:: | no RA: \`ipv6 unicast-routing\` missing, prefix not /64, wrong VLAN, RA guard |
| an unknown prefix | somebody else sends RAs (rogue router) → RA guard |
| the right prefix but no answer from the gateway | typing mistake, or the same address twice |
| works on the LAN, not outside | missing route. Check **both** directions |

A static route to a link-local address needs the exit interface: \`ipv6 route 2001:db8:2::/64 g0/1 fe80::2\`.`,
      hi: `Address dekhte hi pehchaano: **2 ya 3** = global, **FD** = private, **FE80** = link-local (sirf apni LAN), **FF** = multicast.

Zero sirf group ke **aage** se hatate hain, aur **::** sirf **ek baar**. 2001:DB8:2:: aur 2001:DB8:20:: alag network hain.

**EUI-64**: MAC ke beech mein **FFFE** daalo aur pehle byte ka 7th bit palto (00 → 02).

PC par sirf FE80 dikhe to: router par \`ipv6 unicast-routing\` hai? Prefix **/64** hai? VLAN sahi hai? Anjaan prefix mile to koi doosra router RA bhej raha hai → **RA guard**.`,
      example: 'MAC 0050.7966.6800: 0050:79FF:FE66:6800, flip the bit → 0250:79FF:FE66:6800. With the prefix 2001:DB8:1::/64 the address is 2001:DB8:1:0:250:79FF:FE66:6800.',
      commands: [
        ['ipv6 unicast-routing', 'Forward IPv6 and send router advertisements'],
        ['show ipv6 interface brief', 'All IPv6 addresses'],
        ['show ipv6 interface g0/0', 'Prefix, joined groups, RA settings'],
        ['ipv6 address 2001:db8:1::/64 eui-64', 'Let the router make the last 64 bits'],
        ['show ipv6 neighbors', 'The IPv6 "ARP table" (NDP)'],
      ],
      mistakes: ['Using :: two times in one address.', 'Leaving out zeros at the end of a group.', 'Waiting for SLAAC with a /80 or /120 prefix.', 'Checking the route in one direction only.'],
      quiz: [
        { q: 'A PC has only the address FE80::2A1:33FF:FEF6:4D01. What is missing?', o: ['A DNS server', 'A router advertisement with a /64 prefix', 'An IPv4 address', 'A multicast address'], a: 1, e: 'It made its link-local address alone, but got no prefix from a router.' },
        { q: 'What is the EUI-64 interface ID of the MAC address 0011.2233.4455?', o: ['0011:22FF:FE33:4455', '0211:22FF:FE33:4455', '0011:2233:4455:FFFE', '0211:FFFE:2233:4455'], a: 1, e: 'FFFE goes in the middle, and the 7th bit of the first byte is flipped: 00 → 02.' },
        { q: 'Which is a correct short form of 2001:0DB8:0000:0020:0000:0000:0000:0001?', o: ['2001:DB8::20::1', '2001:DB8:0:2::1', '2001:DB8:0:20::1', '2001:DB8:20::1'], a: 2, e: '0020 becomes 20, and :: may stand only once.' },
      ],
      exercise: 'Solve the four IPv6 tickets on the Troubleshooting page (tickets 21 to 24).',
      labs: ['lab-34', 'lab-40'],
    },
    {
      id: 'm7-ospfv3',
      title: 'OSPFv3: OSPF for IPv6',
      en: `**OSPFv3** does for IPv6 what OSPFv2 does for IPv4: same areas, same cost, same neighbour states, same DR and BDR election.

**What is different**

| | OSPFv2 | OSPFv3 |
|---|---|---|
| Carries | IPv4 routes | IPv6 routes |
| Switched on | \`network\` command or on the interface | only on the **interface** |
| Neighbours talk with | IPv4 addresses | **link-local** addresses (FE80::) |
| Groups | 224.0.0.5 and .6 | FF02::5 and FF02::6 |
| Router ID | 32 bits, written like an IPv4 address | the same! |
| Needs first | - | \`ipv6 unicast-routing\` |

\`\`\`
ipv6 unicast-routing
ipv6 router ospf 1
 router-id 1.1.1.1
 passive-interface g0/0
interface g0/0
 ipv6 ospf 1 area 0
interface g0/1
 ipv6 ospf 1 area 0
\`\`\`

**The router ID trap**: a router without any IPv4 address has nothing to make a router ID from. Then OSPFv3 does not start until you type \`router-id\`.

**The next hop in the routing table is a link-local address**, so the interface is always shown too: \`via FE80::2, GigabitEthernet0/1\`. Two neighbours do not even need the same global prefix on their link.

**No neighbour?** Check: port up, same area, same Hello and Dead timers, not passive, router IDs different.`,
      hi: `**OSPFv3** = IPv6 ke liye OSPF. Area, cost, DR/BDR sab same.

Fark:
- \`network\` command **nahi** hoti. Interface par \`ipv6 ospf 1 area 0\` lagate hain.
- Neighbour **link-local (FE80::)** se baat karte hain, isliye route mein next hop FE80:: dikhta hai.
- **Router ID** ab bhi IPv4 jaisa likha jaata hai (1.1.1.1). Router par koi IPv4 na ho to \`router-id\` khud likhna zaroori hai.
- Pehle \`ipv6 unicast-routing\`.

Check: \`show ipv6 ospf neighbor\`, \`show ipv6 route ospf\`.`,
      example: 'R1 and R2 have IPv6 only. After "ipv6 ospf 1 area 0" nothing happens, and the log says that no router ID could be picked. With "router-id 1.1.1.1" the neighbour comes up.',
      commands: [
        ['ipv6 router ospf 1', 'Open the OSPFv3 process'],
        ['router-id 1.1.1.1', 'Needed when the router has no IPv4 address'],
        ['ipv6 ospf 1 area 0', 'Interface: take part in OSPFv3'],
        ['show ipv6 ospf neighbor', 'Neighbours and their state'],
        ['show ipv6 route ospf', 'Routes learned with OSPFv3 (code O)'],
        ['show ipv6 protocols', 'Router ID and interfaces of the process'],
      ],
      mistakes: ['Looking for a network command.', 'No router ID on a router without IPv4.', 'Forgetting ipv6 unicast-routing.', 'Leaving one interface out: that network is missing in all other routers.'],
      quiz: [
        { q: 'How do you put an interface into OSPFv3 area 0?', o: ['network 2001:db8:1::/64 area 0', 'ipv6 ospf 1 area 0 on the interface', 'ipv6 route ospf area 0', 'router ospf 1 ipv6'], a: 1, e: 'OSPFv3 has no network command, it is switched on under the interface.' },
        { q: 'Which address is the next hop of an OSPFv3 route?', o: ['The global address of the neighbour', 'The link-local address of the neighbour', 'FF02::5', 'The router ID'], a: 1, e: 'OSPFv3 neighbours use their FE80:: addresses.' },
        { q: 'A router has only IPv6 addresses. What does OSPFv3 need before it starts?', o: ['A DR', 'A router ID set by hand', 'A default route', 'An IPv4 loopback in area 0'], a: 1, e: 'The 32-bit router ID cannot be taken from an IPv4 address, so it must be configured.' },
      ],
      exercise: 'Do Lab 37. Then shut one link and watch `show ipv6 route ospf`.',
      labs: ['lab-37'],
    },
    {
      id: 'm7-vrrp',
      title: 'VRRP, and reading HSRP and VRRP output',
      en: `**VRRP** is the open standard version of HSRP: two or more routers share one **virtual IP address**, and the PCs use it as their gateway.

| | HSRP | VRRP |
|---|---|---|
| Standard | Cisco | open (RFC 5798) |
| Roles | Active / Standby | **Master / Backup** |
| Default priority | 100 | 100 (**255** for the router that owns the virtual address) |
| Preempt | **off** by default | **on** by default |
| Hello | every 3 s, hold 10 s | every 1 s |
| Virtual MAC, group 1 | 0000.0c07.ac01 (version 2: 0000.0c9f.f001) | 0000.5e00.0101 |

\`\`\`
interface g0/0
 vrrp 1 ip 192.168.1.1
 vrrp 1 priority 120
\`\`\`

**Tracking**: the master is alive, but its Internet link is dead. It should give up the role. Watch the uplink and lower the priority:
\`\`\`
track 1 interface g0/1 line-protocol
interface g0/0
 vrrp 1 track 1 decrement 30
\`\`\`
120 - 30 = 90 is less than 100, so the other router takes over. In HSRP this works only if the **other** router has \`preempt\`.

**Read the output**
\`\`\`
R1#show vrrp brief
Interface   Grp Pri Time  Own Pre State   Master addr     Group addr
Gi0/0       1   120 3531       Y  Master  192.168.1.2     192.168.1.1
\`\`\`
Group 1, priority 120, this router is the master. The gateway of the PCs is **192.168.1.1**.

**Both routers say Master (or Active)?** They do not hear each other: wrong VLAN, broken trunk, different group, different virtual address, different password, or HSRP version 1 on one side and 2 on the other.`,
      hi: `**VRRP** = HSRP ka open standard. Roles: **Master / Backup** (HSRP mein Active / Standby).

- Default priority dono mein 100, zyada wala jeetta hai.
- **Preempt**: VRRP mein pehle se **on**, HSRP mein **off**.
- Virtual MAC: VRRP 0000.5e00.01XX, HSRP 0000.0c07.acXX.

**Tracking**: uplink band ho to priority kam karo, taaki doosra router master bane. 120 - 30 = 90 < 100.

Dono router apne aap ko Master bolein to matlab ek doosre ki awaaz nahi sun rahe: VLAN, trunk, group number, virtual IP ya password alag hai.`,
      example: 'R1 (HSRP priority 110) comes back after a power cut, but R2 stays active. That is normal without preempt. In VRRP R1 would take the role back by itself.',
      commands: [
        ['vrrp 1 ip 192.168.1.1', 'Join group 1 with this virtual address'],
        ['vrrp 1 priority 120', 'Higher priority wins'],
        ['vrrp 1 track 1 decrement 30', 'Lower the priority when object 1 is down'],
        ['track 1 interface g0/1 line-protocol', 'Object 1: is the uplink up?'],
        ['show vrrp brief', 'State of every group'],
        ['show standby brief', 'The same for HSRP'],
        ['show track', 'State of the tracked objects'],
      ],
      mistakes: ['A decrement that is too small to fall below the other router.', 'HSRP tracking without preempt on the other router.', 'Reading "Master addr" as the gateway. The gateway is the group address.'],
      quiz: [
        { q: 'Which statement about preemption is right?', o: ['It is on by default in HSRP and VRRP', 'It is off by default in both', 'It is on by default in VRRP and off in HSRP', 'It is on by default in HSRP and off in VRRP'], a: 2, e: 'VRRP takes the role back by itself, HSRP needs "standby 1 preempt".' },
        { q: 'Which virtual MAC address belongs to VRRP group 10?', o: ['0000.0c07.ac0a', '0000.5e00.010a', '0000.0c9f.f00a', '0100.5e00.0012'], a: 1, e: '0000.5e00.01 plus the group number in hexadecimal (10 = 0a).' },
        { q: 'Both routers of a group say "Active". What is a likely reason?', o: ['The PCs have the wrong DNS server', 'The routers do not receive the Hellos of each other', 'The priority is the same', 'Preempt is on'], a: 1, e: 'With the same priority the higher IP address wins. Two active routers mean they do not hear each other.' },
      ],
      exercise: 'Do Lab 38. Then change the decrement to 10 and shut the uplink. Why does nothing happen?',
      labs: ['lab-38', 'lab-29'],
    },
    {
      id: 'm7-tools',
      title: 'Extended ping, traceroute and packet captures',
      en: `**Extended ping**: type \`ping\` alone and press Enter. The router asks for everything:
\`\`\`
R1#ping
Protocol [ip]:
Target IP address: 10.2.2.10
Repeat count [5]: 100
Datagram size [100]: 1500
Timeout in seconds [2]:
Extended commands [n]: y
Source address or interface: 192.168.1.1
\`\`\`
The most useful question is the **source**. A normal ping uses the address of the exit interface. With the address of the LAN you test the way **back** to the LAN too. The short form is \`ping 10.2.2.10 source g0/0\`.

**Ping symbols**

| Symbol | Meaning |
|---|---|
| ! | reply |
| . | no reply in time |
| U | a router says: destination unreachable |
| M | too big and "don't fragment" is set (MTU problem) |

**Traceroute**: sends packets with TTL 1, 2, 3 ... Every router on the way drops one and answers. The last router you see is where to look next. \`* * *\` means no answer: a firewall, or no way back.

**Read a packet capture**: look for a question without an answer.

| You see | Meaning |
|---|---|
| ARP request again and again, no reply | the target is off, in another VLAN or the address is wrong |
| DHCP Discover, no Offer | server or relay is missing |
| TCP SYN, SYN, SYN | something drops it: firewall or ACL |
| TCP SYN, then **RST** | the host is there, but the service is off |
| DNS query, answer "no such name" | record missing or typing mistake |
| ICMP "administratively prohibited" | an access list on a router |

In PacketShala the **Packet flow** panel shows every message of the last test (ping, DNS, web page, DHCP ...) like a capture, with the reason for a drop. Start a test with **Send packet**: click the sender, then the receiver.`,
      hi: `**Extended ping**: sirf \`ping\` likh kar Enter. Router sab kuch poochhta hai. Sabse kaam ka sawaal **source** hai: LAN ka IP do, to waapsi ka raasta bhi test hota hai. Chhota tareeka: \`ping 10.2.2.10 source g0/0\`.

Symbols: **!** = reply, **.** = time out, **U** = unreachable, **M** = packet bada hai aur DF bit laga hai (MTU).

**Traceroute** mein jo aakhri router dikhe, wahin se dekhna shuru karo.

**Capture** mein wo sawaal dhoondo jiska jawaab nahi aaya: ARP par reply nahi = VLAN ya IP galat, SYN par jawaab nahi = firewall / ACL, SYN ke baad **RST** = service band.`,
      example: '`ping 10.2.2.10` from R1 works, but the PCs behind R1 do not reach it. `ping 10.2.2.10 source g0/0` fails: the other side has no route back to the LAN of R1.',
      commands: [
        ['ping', 'Extended ping, step by step'],
        ['ping 10.2.2.10 source g0/0', 'Use the LAN address as source'],
        ['ping 10.2.2.10 size 1500 df-bit', 'Find an MTU problem'],
        ['ping 10.2.2.10 repeat 100', 'Find a link that loses some packets'],
        ['traceroute 10.2.2.10 source g0/0', 'Path, tested from the LAN'],
        ['show logging', 'Messages: link up/down, neighbours, duplex mismatch'],
      ],
      mistakes: ['Testing only from the router itself. Its address has another way back.', 'Thinking * * * in traceroute always means the path is broken.', 'Sending 5 pings to find a problem that hits 1 packet in 50.'],
      quiz: [
        { q: 'A ping from R1 works, but PCs behind R1 cannot reach the server. What is the best next test?', o: ['ping with a bigger size', 'ping with the LAN interface as source', 'show version', 'clear arp'], a: 1, e: 'It tests the way back to the LAN, not only to the exit interface.' },
        { q: 'A capture shows TCP SYN from the PC and TCP RST from the server. What does it mean?', o: ['The server is switched off', 'The server is reachable, but nothing listens on that port', 'An ACL drops the packet silently', 'DNS is wrong'], a: 1, e: 'RST is an answer from the host itself: the port is closed.' },
        { q: 'What does "M" mean in the output of an IOS ping?', o: ['Multicast', 'MAC address unknown', 'The packet is too big and must not be fragmented', 'Mismatch of the mask'], a: 2, e: 'M = could not fragment. A link on the way has a smaller MTU.' },
      ],
      exercise: 'On R1 of any routed lab type `ping` alone and answer the questions. Then compare `ping X` with `ping X source <LAN port>` after you removed the route back.',
    },
    {
      id: 'm7-aaa',
      title: 'AAA client: login with RADIUS and TACACS+',
      en: `With 50 routers you do not want 50 local user lists. The devices ask a central **AAA server** at every login.

| | RADIUS | TACACS+ |
|---|---|---|
| Transport | UDP 1812 (login), 1813 (accounting) | TCP 49 |
| Hidden on the wire | only the password | the whole message |
| Rights per command | no | yes |
| Typical use | Wi-Fi, 802.1X, VPN | admins on routers and switches |

**Configure the router as client**
\`\`\`
username backup privilege 15 secret Backup123      ! for emergencies
aaa new-model
radius server LAB
 address ipv4 192.168.1.20 auth-port 1812 acct-port 1813
 key Radius123
exit
aaa authentication login default group radius local
\`\`\`
For TACACS+: \`tacacs server T1\`, \`address ipv4\`, \`key\`, and \`group tacacs+\` in the list.

**How a method list works**: from left to right, but the next method is used **only if the one before gives no answer**. If the server answers "wrong password", that is final.

**The server must know the router** too: its address and the same **key**. With a wrong key the server ignores the request, and the router thinks the server is dead.

**Own server group**: \`aaa group server radius ADMINS\`, \`server name LAB\`, then \`group ADMINS\` in the list. **Own list for one line**: \`aaa authentication login CON local\` and \`login authentication CON\` under \`line console 0\`.

**Test before you log out**: \`test aaa group radius neha Neha123 legacy\`. Keep one session open while you change AAA.`,
      hi: `50 router par alag-alag user banane ke bajaye ek **AAA server** rakhte hain. Router har login par server se poochhta hai.

- **RADIUS**: UDP 1812/1813, sirf password chhupta hai. Wi-Fi / VPN ke liye.
- **TACACS+**: TCP 49, poora message encrypt, har command par control. Router/switch admin ke liye.

\`aaa authentication login default group radius local\` ka matlab: pehle RADIUS. **Local tabhi** chalega jab server **jawaab hi na de**. Server ne "galat password" bola to baat khatam.

Server par router ka IP aur **same key** hona chahiye. Key galat ho to router ko lagta hai server band hai.

Logout karne se pehle test karo: \`test aaa group radius USER PASSWORD legacy\`.`,
      example: 'The server is in maintenance. neha cannot log in with her RADIUS account, but the emergency user "backup" works, because the router gets no answer and goes on to the local users.',
      diagram: `PC --ssh--> [R1] --"neha / Neha123?"--> [AAA server]
                  <--accept or reject---
             no answer? -> local users`,
      commands: [
        ['aaa new-model', 'Switch AAA on'],
        ['radius server NAME', 'Address and key of a RADIUS server'],
        ['tacacs server NAME', 'Address and key of a TACACS+ server'],
        ['aaa authentication login default group radius local', 'Who checks the login, in this order'],
        ['aaa authorization exec default local', 'Use privilege 15 of local users with AAA'],
        ['test aaa group radius neha Neha123 legacy', 'Test the server without logging out'],
        ['show aaa servers', 'State and counters of the servers'],
      ],
      mistakes: ['aaa new-model without a local user: you lock yourself out when the server is down.', 'A different key on both sides.', 'Expecting the local password to work after the server rejected the login.', 'The router sends from another interface than the server expects. Set "ip radius source-interface".'],
      quiz: [
        { q: 'The list is "group radius local". The RADIUS server answers that the password is wrong. What happens?', o: ['The local users are checked', 'The login is refused', 'The enable password is asked', 'The next RADIUS server is asked'], a: 1, e: 'The next method is used only when there is no answer at all.' },
        { q: 'Which protocol uses TCP 49 and hides the whole message?', o: ['RADIUS', 'TACACS+', 'SNMPv3', 'SCP'], a: 1, e: 'TACACS+. RADIUS uses UDP and hides only the password.' },
        { q: 'The key on the router and on the RADIUS server is different. What does the router see?', o: ['An access-reject', 'No valid answer, as if the server were down', 'A warning from the server', 'A successful login'], a: 1, e: 'The server drops the request, so the router runs into a timeout.' },
      ],
      exercise: 'Do Lab 39. Then change it to TACACS+: on the server choose the type TACACS+ for the client, on R1 use "tacacs server" and "group tacacs+".',
      labs: ['lab-39'],
    },
    {
      id: 'm7-files',
      title: 'SCP and SFTP: configuration and software files',
      en: `**Why not TFTP?** TFTP has no password and no encryption. A running-config shows passwords and the whole network plan. **SCP** and **SFTP** copy files through **SSH** (TCP 22): login and encryption included.

| | TFTP | FTP | SCP / SFTP |
|---|---|---|---|
| Port | UDP 69 | TCP 21 and 20 | TCP 22 |
| Login | no | yes | yes |
| Encrypted | no | no | **yes** |

**Send the configuration to a server**
\`\`\`
R1#copy running-config scp:
Address or name of remote host []? 192.168.1.20
Destination username [R1]? backup
Destination filename [r1-confg]? r1-backup.cfg
Password:
\`\`\`
In one line: \`copy running-config scp://backup@192.168.1.20/r1-backup.cfg\`

**Make the router an SCP server**, so an admin PC can fetch files:
\`\`\`
ip domain-name lab.local
crypto key generate rsa
username admin privilege 15 secret Admin123
line vty 0 4
 login local
 transport input ssh
ip scp server enable
\`\`\`
Then on the PC: \`scp admin@192.168.1.1:running-config r1.txt\`

**Bring it back**

| Command | Result |
|---|---|
| \`copy scp: running-config\` | **merge**: adds lines, does not delete the others |
| \`copy scp: startup-config\` + \`reload\` | replace, after a restart |
| \`configure replace flash:good.cfg\` | **replace** now, without a restart |

A saved file has no \`no shutdown\` lines, so on an empty router the ports stay down after a merge.

**New software**: copy the image to flash, check it with \`verify /md5 flash:FILE\`, set \`boot system flash:FILE\`, save, reload.`,
      hi: `**TFTP** mein password aur encryption nahi. **SCP / SFTP** SSH (TCP 22) se file bhejte hain, isliye safe.

Backup: \`copy running-config scp:\` → server ka IP → username → file name → password.

Router se PC par file lene ke liye router ko SCP server banao: SSH chalu karo, user ko **privilege 15** do, \`ip scp server enable\`. PC par: \`scp admin@192.168.1.1:running-config r1.txt\`.

Waapas lana: \`copy scp: running-config\` = **merge** (purani lines rehti hain). \`configure replace flash:good.cfg\` = poora **replace**.`,
      example: 'A wrong change at 18:00. The engineer types `configure replace flash:monday.cfg`: only the differences are taken back, and the router does not restart.',
      commands: [
        ['copy running-config scp:', 'Backup over SSH'],
        ['copy scp: running-config', 'Merge a file into the running-config'],
        ['ip scp server enable', 'Let others copy files from and to this router'],
        ['configure replace flash:good.cfg', 'Go back to exactly this configuration'],
        ['dir flash:', 'Files in flash memory'],
        ['sftp backup@192.168.1.20', 'PC: secure file transfer (ls, put, get)'],
        ['scp admin@192.168.1.1:running-config r1.txt', 'PC: fetch the configuration of a router'],
      ],
      mistakes: ['Thinking "copy ... running-config" replaces the configuration. It merges.', 'The SCP user has no privilege 15.', 'Only Telnet is allowed on the vty lines.', 'Sending configurations with TFTP over the Internet.'],
      quiz: [
        { q: 'Which protocol does SCP use for its transport?', o: ['TFTP', 'SSH', 'Telnet', 'HTTPS'], a: 1, e: 'SCP and SFTP both run inside SSH, TCP port 22.' },
        { q: 'What does "copy scp: running-config" do?', o: ['Replaces the running configuration', 'Merges the file into the running configuration', 'Replaces the startup configuration', 'Reloads the router'], a: 1, e: 'Lines from the file are added. To replace, use "configure replace".' },
        { q: 'Which two things does a router need to be an SCP server? (Choose two.)', o: ['ip scp server enable', 'A TFTP server', 'SSH with a privilege 15 user', 'ip http server'], a: [0, 2], e: 'SCP uses the SSH login of the router, and the user needs full rights.' },
      ],
      exercise: 'Do Lab 41. Then break the configuration on purpose and bring it back with `configure replace`.',
      labs: ['lab-41'],
    },
    {
      id: 'm7-dnsrec',
      title: 'DNS records in practice',
      en: `| Record | Question | Example |
|---|---|---|
| **A** | which IPv4 address has this name? | web.office.local → 192.168.1.30 |
| **AAAA** | which IPv6 address has this name? | web.office.local → 2001:db8:1::30 |
| **CNAME** | is this name only another name? | www → web.office.local |
| **MX** | which server takes the mail of this domain? | office.local → 10 mail.office.local |
| **NS** | which DNS server is responsible for this domain? | office.local → ns1.office.local |
| **PTR** | which name has this address? (reverse) | 192.168.1.30 → web.office.local |

**Details that appear in troubleshooting**
- **MX** has a number: the **lowest** number is tried first. An MX points to a **name**, and this name needs its own A record.
- **CNAME**: the client gets the real name first and then its address. A name with a CNAME must not have other records.
- **PTR** lives in a special zone: 192.168.1.30 is asked as 30.1.168.192.in-addr.arpa. Many mail servers refuse mail from an address without a PTR record.

**Ask for each type**
\`\`\`
nslookup www.office.local                 (Windows)
nslookup -type=mx office.local
dig office.local MX                       (macOS, Linux)
dig -x 192.168.1.30
\`\`\`

**Which fault is it?**

| Answer | Reason |
|---|---|
| request timed out | wrong DNS server address, server off, port 53 blocked |
| non-existent domain | typing mistake or missing record |
| an address, but the wrong one | old or wrong record, or an old answer in the cache: \`ipconfig /flushdns\` |
| the web site works, mail does not | look at MX, and at the A record of the mail server |`,
      hi: `- **A** = naam se IPv4, **AAAA** = naam se IPv6
- **CNAME** = doosra naam (alias)
- **MX** = domain ka mail server. Chhota number pehle.
- **NS** = us domain ka DNS server
- **PTR** = IP se naam (ulta)

Test: Windows \`nslookup -type=mx office.local\`, Linux/macOS \`dig office.local MX\`.

**Timed out** = DNS server tak hi nahi pahunche. **Non-existent domain** = record nahi hai ya spelling galat. **Galat IP mila** = record galat hai ya purana cache (\`ipconfig /flushdns\`).`,
      example: 'Mail to office.local does not arrive. `nslookup -type=mx office.local` gives mail.office.local, but `nslookup mail.office.local` says non-existent domain. The A record of the mail server is missing.',
      commands: [
        ['nslookup -type=mx office.local', 'Ask for the mail server'],
        ['nslookup -type=aaaa web.office.local', 'Ask for the IPv6 address'],
        ['nslookup 192.168.1.30', 'Reverse lookup (PTR)'],
        ['dig @192.168.1.20 office.local NS', 'Ask one special DNS server'],
        ['ipconfig /flushdns', 'Windows: forget old answers'],
      ],
      mistakes: ['An MX record with an IP address.', 'Two PTR or CNAME records where only one is allowed.', 'Testing on a PC that still has the old answer in its cache.'],
      quiz: [
        { q: 'Which record type gives the name for the address 192.168.1.30?', o: ['A', 'NS', 'PTR', 'CNAME'], a: 2, e: 'PTR = pointer, used for reverse lookups.' },
        { q: 'A domain has "10 mail1" and "20 mail2" as MX records. Which server is tried first?', o: ['mail1', 'mail2', 'both at the same time', 'the one with the lower IP address'], a: 0, e: 'The lowest preference number is tried first.' },
        { q: 'www.office.local should be only another name for web.office.local. Which record do you create?', o: ['MX', 'NS', 'CNAME', 'PTR'], a: 2, e: 'CNAME = canonical name, an alias.' },
      ],
      exercise: 'Do Lab 42. Then delete the A record of the mail server and find the fault with nslookup only.',
      labs: ['lab-42'],
    },
    {
      id: 'm7-l2sec',
      title: 'Storm control and RA guard',
      en: `Two more protections for access ports. Port security, DHCP snooping and DAI are in Module 5.

**Storm control.** A loop or a broken network card can send thousands of broadcasts per second. Storm control measures the broadcast, multicast or unicast traffic that comes in on a port, and blocks it above a limit.
\`\`\`
interface fa0/1
 storm-control broadcast level 20 10
 storm-control action shutdown
\`\`\`
- **20** = start blocking at 20 % of the port speed. **10** = stop blocking below 10 %.
- Without an action the switch only drops the extra traffic. With \`action shutdown\` the port becomes **err-disabled**, with \`action trap\` it sends an SNMP trap.

**RA guard.** IPv6 hosts believe every **Router Advertisement**. One wrong router, or one PC with an attack tool, can become the gateway of the whole LAN. RA guard drops router advertisements that come in on ports where no router is.
\`\`\`
ipv6 nd raguard policy HOSTS
 device-role host
interface range fa0/1 - 24
 ipv6 nd raguard attach-policy HOSTS
\`\`\`
It is the IPv6 brother of DHCP snooping: only the port of the real router may send this kind of message.

| Attack or fault | Protection |
|---|---|
| wrong DHCP server | DHCP snooping |
| ARP spoofing | Dynamic ARP Inspection |
| wrong IPv6 router | **RA guard** |
| broadcast storm | **storm control** |
| many MAC addresses, foreign device | port security |
| somebody plugs in a switch | BPDU guard |

(In PacketShala RA guard really blocks the messages. For storm control the settings and the show output work, but the simulator makes no traffic storm.)`,
      hi: `**Storm control**: loop ya kharab card se bahut saare broadcast aayein to port unhe rok deta hai. \`storm-control broadcast level 20 10\` = 20 % par rokna shuru, 10 % se neeche phir chalu. \`action shutdown\` se port err-disabled ho jaata hai.

**RA guard**: IPv6 mein PC har **Router Advertisement** ko sach maan leta hai. Koi galat router laga de to poori LAN ka gateway ban jaata hai. Access ports par \`ipv6 nd raguard\` lagao: wahan se aane wale RA drop honge. Asli router wale port par policy \`device-role router\`.

Yaad rakho: DHCP snooping = galat DHCP server, DAI = ARP spoofing, **RA guard = galat IPv6 router**.

(PacketShala mein RA guard sach mein block karta hai. Storm control mein command aur show output chalte hain, par asli storm nahi banta.)`,
      example: 'A student plugs a home router into a class room socket. All laptops get a second IPv6 address and lose the Internet for some pages. With RA guard on the access ports nothing happens.',
      commands: [
        ['storm-control broadcast level 20 10', 'Block above 20 %, allow again below 10 %'],
        ['storm-control action shutdown', 'Err-disable the port in a storm'],
        ['show storm-control', 'Limits and state of the ports'],
        ['ipv6 nd raguard policy HOSTS', 'Create a policy (device-role host)'],
        ['ipv6 nd raguard attach-policy HOSTS', 'Use the policy on a port'],
        ['show ipv6 nd raguard policy', 'Policies and their ports'],
      ],
      mistakes: ['RA guard with role host on the port of the real router: IPv6 stops for everybody.', 'A storm limit of 1 %: normal ARP and DHCP already reach it.', 'Forgetting that an err-disabled port needs shutdown and no shutdown after the repair.'],
      quiz: [
        { q: 'What does RA guard stop?', o: ['Wrong DHCPv4 servers', 'Router advertisements from ports without a router', 'Broadcast storms', 'Too many MAC addresses'], a: 1, e: 'It drops router advertisements that come in on host ports.' },
        { q: 'What does "storm-control broadcast level 30 15" do?', o: ['Blocks broadcast above 30 % and allows it again below 15 %', 'Allows 30 broadcasts in 15 seconds', 'Shuts the port after 30 errors', 'Limits the port to 30 Mb/s'], a: 0, e: 'The first number is the rising, the second the falling limit, in per cent of the bandwidth.' },
      ],
      exercise: 'Do Lab 40. Then put the wrong policy on the port of R1 and look at `ipconfig` on PC1.',
      labs: ['lab-40'],
    },
    {
      id: 'm7-manage',
      title: 'Ways to manage a network',
      en: `| Way | How it works | Good for | Weak point |
|---|---|---|---|
| **CLI / device by device** | SSH to each device | small networks, repair work | slow, every device a little different |
| **SNMP and Syslog** | a server collects numbers and messages | monitoring | mostly reading, not configuring |
| **Controller in your building** | one system knows and programs all devices, for example Catalyst Center or a wireless LAN controller | many sites and switches, one policy | the controller must be planned, paid and protected |
| **Cloud management** | the devices connect to the cloud of the maker, for example Meraki | many small branches without IT staff | needs Internet and a licence |
| **Infrastructure as code** | files in Git describe the network, a tool such as Ansible makes it so | many equal devices, repeatable changes | you must learn the tool, a wrong file changes everything |
| **AI help** | a model reads data, explains and proposes, an agent may also act | finding the reason fast | can be wrong: a person checks |

**When the management system is down**: the devices go on forwarding traffic with their last configuration. You only lose the overview and the central changes.

**Streaming telemetry** is the modern partner of SNMP: the device sends its numbers by itself every few seconds, and the server does not have to ask.`,
      hi: `Network manage karne ke tareeke:

- **CLI**: har device par SSH. Chhote network aur repair ke liye.
- **SNMP / Syslog**: server numbers aur messages jama karta hai (monitoring).
- **Controller** (Catalyst Center, WLC): ek jagah se sab devices ko policy.
- **Cloud** (Meraki): devices company ke cloud se judte hain. Bahut saari chhoti branches ke liye.
- **Infrastructure as code** (Ansible + Git): file mein likho, tool sab par laga deta hai.
- **AI**: data padh kar reason aur suggestion deta hai, insaan check karta hai.

Controller band ho jaaye to bhi devices purani config se traffic chalate rehte hain.`,
      example: 'A company with 200 small shops and no IT person in the shops: cloud management. A data centre with 60 equal switches: Ansible files in Git.',
      mistakes: ['Thinking the network stops when the controller is offline.', 'Changing a device by hand that is managed by a controller or by Ansible. The next run changes it back.', 'Choosing a tool before the network is documented.'],
      quiz: [
        { q: 'A controller for the campus network is offline for one hour. What happens to the user traffic?', o: ['It stops at once', 'It goes on, the devices use their last configuration', 'Only wireless users are disconnected', 'All VLANs are deleted'], a: 1, e: 'Forwarding happens on the devices. Only central changes and the overview are missing.' },
        { q: 'Which way fits 300 small branches without IT staff best?', o: ['Console cable', 'Cloud management', 'TFTP', 'A local user on every switch'], a: 1, e: 'The device is plugged in, connects to the cloud and gets its configuration.' },
      ],
      exercise: 'For your class, a hospital and a chain of coffee shops: choose one way to manage the network and write one reason each.',
    },
    {
      id: 'm7-ai',
      title: 'AI in network operations',
      en: `Three kinds of AI are used in networks:

| Kind | What it does | Example |
|---|---|---|
| **Predictive AI** (machine learning) | learns what is normal from old data and finds what is different | "This switch port drops more packets than on other Mondays" |
| **Generative AI** | writes text or code from a question | explains an error message, writes an ACL, writes a playbook |
| **Agentic AI** | gets a goal, plans steps, uses tools and checks the result | finds why branch 12 is slow, and opens a ticket with the reason |

**Where it helps**: find faults faster, group 500 alarms into one reason, predict a full link, explain old configurations, write documentation, spot unusual traffic.

**Where you must be careful**
- **It can be wrong and sound sure** (hallucination). It invents commands or mixes IOS and NX-OS. Test in a lab first.
- **Your data**: a running-config shows addresses, users and password hashes. Do not paste it into a public chat tool. Remove passwords, names and public addresses first, or use a tool that your company allows.
- **It does not know your network** unless you tell it. The better the question, the better the answer.
- **You are responsible**, not the tool.

A good habit: **ask → understand → test → use**.

PacketShala has an AI helper too. It reads the network on your canvas and answers questions about it. Its answers can also be wrong, so use "show" commands to check.`,
      hi: `Network mein 3 tarah ka AI:

1. **Predictive AI** (machine learning): purane data se "normal" seekhta hai aur alag cheez pakadta hai.
2. **Generative AI**: sawaal se text ya config likhta hai.
3. **Agentic AI**: goal do, khud steps plan karta hai, tools chalata hai aur result check karta hai.

**Dhyaan rakho**:
- AI galat bhi ho sakta hai aur phir bhi confident lagta hai. Pehle **lab mein test** karo.
- Running-config mein IP, user aur password hote hain. Public chat tool mein **mat daalo**. Pehle passwords hata do.
- Zimmedaari aapki hai, tool ki nahi.

Aadat: **poochho → samjho → test karo → lagao**.`,
      example: 'Monitoring sends 340 alarms at 09:12. A machine learning tool groups them: all 340 come from devices behind one distribution switch whose fan failed. One ticket instead of 340.',
      mistakes: ['Pasting a real configuration with passwords into a public chat tool.', 'Typing AI commands into a live router without a test.', 'Calling every script "AI". A fixed rule such as "alarm above 80 %" is not machine learning.'],
      quiz: [
        { q: 'A tool learns the normal traffic of each branch and reports unusual changes. Which kind of AI is this?', o: ['Predictive AI (machine learning)', 'Generative AI', 'Agentic AI', 'No AI, only SNMP'], a: 0, e: 'It learns a baseline from data and finds deviations.' },
        { q: 'What should you do before you give a running-config to an AI chat tool?', o: ['Convert it to PDF', 'Remove passwords, keys and names, and check that the tool is allowed', 'Add the serial number', 'Nothing, configurations are public'], a: 1, e: 'A configuration is confidential data.' },
        { q: 'An AI tool proposes an ACL. What is the right next step?', o: ['Paste it into the live router', 'Read it, test it in a lab, then use it', 'Ask the tool if it is sure', 'Save it as startup-config'], a: 1, e: 'Generated text can be wrong. A test shows it.' },
      ],
      exercise: 'Ask an AI tool (or the AI helper of PacketShala) to explain `show ip route` of a lab. Find one sentence that you can prove with a show command.',
    },
    {
      id: 'm7-agent',
      title: 'Agentic AI: an assistant that acts',
      en: `A chat tool gives you an **answer**. An **agent** gets a **goal** and works in a loop until it is done:

1. **Understand** the goal: "Find out why PC3 has no network."
2. **Plan** the steps.
3. **Use tools**: read the monitoring, run show commands, search the documentation, ask an API.
4. **Look at the result** and choose the next step.
5. **Report**, or make the change if it is allowed to.

**What it can do in network operations**
- Collect facts from many devices and write the reason into the ticket.
- Compare the network with the design and report differences.
- Prepare a change: commands, test plan and the way back.
- Watch the network at night and wake a person only when it matters.

**The rules that make it safe**

| Rule | Why |
|---|---|
| **Human in the loop** | a person approves every change |
| **Least privilege** | a read-only account for reading, extra rights only for one job |
| **Limits** | only these devices, only these commands, only in the change window |
| **Logging** | every step is written down, with its own user name |
| **Way back** | a backup before each change, and a test after it |
| **Test first** | lab or check mode before the live network |

**Risk to know: prompt injection.** An agent reads text from outside, for example a ticket, a web page or an interface description. Somebody can write a command into that text. A safe agent treats such text as data and not as an order.

| | Script | Chat tool | Agent |
|---|---|---|---|
| Decides the steps | the person who wrote it | the user | the agent |
| Uses tools | fixed ones | no | yes, as needed |
| Same result each time | yes | no | no |`,
      hi: `Chat tool **jawaab** deta hai. **Agent** ko **goal** dete hain, phir wo loop mein kaam karta hai: samajhna → plan → tool chalana (show command, API) → result dekhna → agla step → report.

Kaam ke example: bahut saare devices se facts lena, ticket mein reason likhna, change ki taiyari karna, raat ko network dekhna.

**Safe rakhne ke niyam**:
- **Human in the loop**: change se pehle insaan approve kare.
- **Least privilege**: padhne ke liye read-only account.
- **Limit**, **log**, **backup / waapsi ka raasta**, aur pehle **lab mein test**.

**Prompt injection**: ticket ya web page mein koi chhupa hua order likh de. Agent ko aise text ko data samajhna chahiye, order nahi.`,
      example: 'Ticket: "Printer in room 12 offline." The agent checks the switch port (err-disabled), the log (port security violation) and the last change (new printer yesterday). It writes: "Clear the old MAC address on SW3 Gi1/0/12" and waits for the OK of the engineer.',
      mistakes: ['Giving an agent an admin account "because it is easier".', 'No log of what the agent did.', 'Thinking an agent and a script are the same. A script always takes the same steps.', 'Letting an agent follow orders it finds inside a document.'],
      quiz: [
        { q: 'What is typical for agentic AI?', o: ['It answers one question and stops', 'It plans steps, uses tools and checks the result to reach a goal', 'It is a fixed script', 'It replaces the routing protocol'], a: 1, e: 'Goal, plan, tools, check. That is the difference from a chat answer.' },
        { q: 'An agent should only collect facts from switches. Which account does it get?', o: ['Privilege 15 on all devices', 'A read-only account of its own', 'The account of the network manager', 'No account, SNMP is always open'], a: 1, e: 'Least privilege, and its own name in the logs.' },
        { q: 'What does "human in the loop" mean?', o: ['A person types all commands', 'A person approves important steps of the agent', 'The agent calls the helpdesk', 'The agent is trained by people'], a: 1, e: 'The agent prepares, a person decides.' },
      ],
      exercise: 'Write a job description for an agent that checks the backups of all switches every night: goal, tools, allowed devices, what it must never do, and when it calls a person.',
    },
    {
      id: 'm7-prompt',
      title: 'Write a good prompt',
      en: `A **prompt** is what you tell a generative AI. The exam asks you to choose the better one. A good prompt has these parts:

| Part | Question | Example |
|---|---|---|
| **Persona** | who should answer? | "You are a network engineer for Cisco IOS XE." |
| **Task** | what exactly? | "Write an extended ACL." |
| **Context** | what must it know? | "LAN 192.168.10.0/24, web server 10.0.0.10, router port G0/0 in." |
| **Rules** | what is allowed, what not? | "Only HTTPS to the server. No other access to 10.0.0.0/24. Internet stays open." |
| **Output format** | how should the answer look? | "Only the commands in one code block, then a table with one line per rule." |
| **Data classification** | may this data go into this tool? | no passwords, no names, no public addresses of customers |

**Weak**: "Make an ACL for my server."

**Better**: "You are a network engineer. Write a named extended ACL for Cisco IOS XE. Hosts in 192.168.10.0/24 may reach 10.0.0.10 only with HTTPS. All other traffic to 10.0.0.0/24 is denied, everything else is allowed. The ACL is used inbound on G0/0. Give only the commands in one code block, then explain each line in a table."

**Tips**
- Give an **example** of the answer you want. This works very well for tables and JSON.
- Ask for **one thing at a time**, then go on.
- Say what to do when something is missing: "Ask me if information is missing. Do not guess."
- For a program use a fixed format: "Answer only with JSON: {\\"hostname\\": ..., \\"vlans\\": [...]}".

**Data classification**: public, internal, confidential. A running-config, a customer list or a network plan is at least internal. Use such data only in tools that your company allows, and replace real values: 203.0.113.5 instead of the real address, \`<removed>\` instead of a key.`,
      hi: `Achha **prompt** = in cheezon ka jod:

1. **Persona**: "You are a network engineer for Cisco IOS XE."
2. **Task**: kya chahiye, saaf-saaf.
3. **Context**: IP, port, network ki jaankari.
4. **Rules**: kya allowed hai, kya nahi.
5. **Output format**: "sirf commands ek code block mein" ya "table" ya "JSON".
6. **Data classification**: ye data is tool mein daal sakte hain ya nahi? Password, naam aur asli public IP mat daalo.

Kamzor: "ACL bana do." Achha: network, server, port, direction aur format sab likha ho.

Ek example de do ki jawaab kaisa chahiye, aur likho: "Information kam ho to poochho, andaza mat lagao."`,
      example: 'For a script you ask: "Answer only with JSON, no other text." The script can then read the answer directly.',
      mistakes: ['No context: the AI guesses the network and the platform.', 'Asking for five things in one sentence.', 'Real passwords or customer data in the prompt.', 'No output format, so every answer looks different.'],
      quiz: [
        { q: 'Which prompt gives the most useful answer?', o: ['Write a config.', 'Write VLAN stuff for a switch please.', 'You are a Cisco IOS XE engineer. Create VLAN 10 SALES and 20 HR and put G1/0/1-10 in VLAN 10. Give only the commands in one code block.', 'What is a VLAN and how do I make many of them fast?'], a: 2, e: 'It has a persona, a clear task, the values and an output format.' },
        { q: 'Which part of a prompt is "Answer as a table with the columns device, port, status"?', o: ['Persona', 'Output format', 'Data classification', 'Context'], a: 1, e: 'It says how the answer must look.' },
        { q: 'You want help with a customer configuration in a public AI tool. What is right?', o: ['Send it, the tool is encrypted', 'Replace passwords, names and public addresses first, and only if your company allows the tool', 'Send only the startup-config', 'Send it as a picture'], a: 1, e: 'Data classification comes before the question.' },
      ],
      exercise: 'Take the weak prompt "Fix my OSPF" and write it again with all six parts. Try both in an AI tool and compare the answers.',
    },
    {
      id: 'm7-ansible',
      title: 'Ansible: one file for many devices',
      en: `**Ansible** runs commands and changes on many devices at once. It needs **no agent** on the routers: it logs in with **SSH**, like you. The PC where Ansible is installed is the **control node** (Linux or macOS).

**Two files**

**1. Inventory**: which devices, in groups, and how to log in.
\`\`\`
[routers]
R1 ansible_host=192.168.1.1
R2 ansible_host=192.168.1.2

[routers:vars]
ansible_network_os=cisco.ios.ios
ansible_connection=ansible.netcommon.network_cli
ansible_user=admin
\`\`\`

**2. Playbook**: what to do, written in **YAML**.
\`\`\`
---
- name: Same settings on all routers
  hosts: routers
  gather_facts: no
  tasks:
    - name: Time server
      cisco.ios.ios_config:
        lines:
          - ntp server 192.168.1.20
    - name: Show the clock
      cisco.ios.ios_command:
        commands:
          - show clock
\`\`\`
Run it: \`ansible-playbook -i hosts.ini site.yml\`

**Words to know**

| Word | Meaning |
|---|---|
| **Play** | a group of hosts and its tasks |
| **Task** | one step, uses one module |
| **Module** | the tool for a step: ios_command (read), ios_config (change), ios_vlans |
| **Idempotent** | run it twice: the second time nothing changes, because it is already right |
| **--check** | show what would change, change nothing |

**Read the end of the output (PLAY RECAP)**: ok = right, changed = Ansible changed something, unreachable = no login, failed = the device refused.

**YAML rules**: spaces and never tabs, the same indentation for the same level, a space after every colon, \`- \` for a list.

**In PacketShala**: choose Linux on a PC (Config), open its **Ansible** tab and run a playbook on your simulated network. It is a small part of Ansible, but the login, the errors and the idempotent behaviour are the same.`,
      hi: `**Ansible** ek file se bahut saare devices par kaam karta hai. Router par kuch install nahi karna padta (**agentless**), wo **SSH** se login karta hai.

Do files:
1. **Inventory** (\`hosts.ini\`): kaunse devices, group, login.
2. **Playbook** (\`site.yml\`, **YAML**): kya karna hai.

Chalana: \`ansible-playbook -i hosts.ini site.yml\`. Pehle \`--check\` se dekho kya badlega.

**Idempotent**: doosri baar chalao to kuch nahi badalta, kyunki sab pehle se sahi hai.

RECAP: ok = sahi, changed = badla, unreachable = login nahi hua, failed = device ne mana kiya.

YAML mein **Tab nahi**, sirf spaces. PacketShala mein PC ko Linux banao aur **Ansible** tab kholo.`,
      example: 'The log server gets a new address. With Ansible you change one line in the playbook and run it: 80 switches in two minutes, and the recap shows which three were not reachable.',
      commands: [
        ['ansible-playbook -i hosts.ini site.yml', 'Run the playbook'],
        ['ansible-playbook -i hosts.ini site.yml --check', 'Only show what would change'],
        ['ansible routers -i hosts.ini -m cisco.ios.ios_command -a "commands=\'show clock\'"', 'One command without a playbook'],
      ],
      mistakes: ['Tabs or wrong indentation in YAML.', 'Short commands in ios_config ("int g0/0"). Ansible compares the text with the running-config and finds a difference every time.', 'Passwords in clear text in the inventory of a real network. Use Ansible Vault.', 'Running on all devices first. Start with one: --limit R1.'],
      quiz: [
        { q: 'What must be installed on a Cisco router so that Ansible can manage it?', o: ['The Ansible agent', 'Python', 'Nothing, SSH access is enough', 'Docker'], a: 2, e: 'Ansible is agentless and uses SSH.' },
        { q: 'A playbook runs a second time and the recap shows changed=0. What does this show?', o: ['The playbook failed', 'The devices already have the wanted state (idempotent)', 'SSH is off', 'The inventory is empty'], a: 1, e: 'Nothing had to be changed.' },
        { q: 'In which file do you write the addresses and groups of the devices?', o: ['Playbook', 'Inventory', 'Module', 'Role'], a: 1, e: 'The inventory lists hosts, groups and login variables.' },
      ],
      exercise: 'Do Lab 46. Then write your own playbook that sets a banner line and an interface description on every router.',
      labs: ['lab-46'],
    },
  ],
};
