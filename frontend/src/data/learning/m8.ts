import type { Module } from '../types';

// Advanced routing, VPN, IP phones, e-mail. These topics go further than CCNA and are not part of the mock exams.
export const m8: Module = {
  id: 'm8',
  num: 8,
  title: 'Beyond CCNA: advanced routing, VPN, WAN, firewalls, phones and e-mail',
  weight: 'extra',
  intro: 'For everybody who wants more than the exam: OSPF with several areas, redistribution, BGP, GRE and IPsec tunnels, IPv6 access lists, DHCPv6, root guard, VTP, port forwarding, IP phones and e-mail servers, serial lines with PPP, password recovery, Frame Relay, zone-based firewall and Cisco ASA. You can build all of it in PacketShala. The questions of this module are not part of the CCNA mock exams.',
  topics: [
    {
      id: 'm8-areas',
      title: 'OSPF with several areas',
      en: `In one area every router knows every link. In a big network that costs memory and CPU, and one bad cable makes all routers calculate again. **Areas** cut the network into parts.

**Rules**
- Area **0** is the backbone. Every other area must touch area 0.
- A router with ports in two areas is an **ABR** (area border router). It tells one area about the networks of the other, but not about the single links.
- A router that brings in routes from outside OSPF is an **ASBR**.
- Both ends of a cable must be in the **same** area.

**Codes in the routing table**

| Code | Meaning |
|---|---|
| O | inside the own area |
| O IA | from another area (inter area) |
| O E1 / O E2 | from outside OSPF. E2 keeps its metric, E1 adds the way to the ASBR |

OSPF always prefers O, then O IA, then E1, then E2, even if the cost is higher.

**LSA types** (what is in the database)

| Type | Made by | Says |
|---|---|---|
| 1 Router | every router | my links in this area |
| 2 Network | the DR | who is on this Ethernet |
| 3 Summary | ABR | networks of other areas |
| 4 ASBR summary | ABR | where the ASBR is |
| 5 External | ASBR | networks from outside OSPF |
| 7 NSSA external | ASBR in an NSSA | the same inside an NSSA |

**Summary routes**: only the ABR (or the ASBR for external routes) can make one route out of many.
\`\`\`
router ospf 1
 area 1 range 172.16.0.0 255.255.252.0
 summary-address 10.50.0.0 255.255.0.0
\`\`\`
The first line is for networks of area 1, the second for external routes on the ASBR. The router also puts a route to **Null0** into its own table, so packets for missing subnets do not go in circles.`,
      hi: `Bada network ho to use **areas** mein baant dete hain, taaki har router ko sab kuch calculate na karna pade.

- **Area 0** backbone hai. Har doosra area usse juda hona chahiye.
- Jo router do areas mein hai woh **ABR** hai. Jo bahar ke routes laata hai woh **ASBR** hai.
- Cable ke dono side **same area** hona chahiye.

Routing table mein: **O** = apna area, **O IA** = doosra area, **O E2** = OSPF ke bahar se aaya.

**Summary**: \`area 1 range 172.16.0.0 255.255.252.0\` sirf ABR par lagta hai. Char routes ki jagah ek route jaata hai, aur ABR khud \`Null0\` route banata hai.`,
      example: 'A company has 40 routers in three cities. Each city becomes one area, the lines between the cities are area 0. Each ABR sends only one summary route. When a link flaps in Pune, the routers in Delhi do not calculate anything.',
      diagram: `  area 1            area 0            area 2
[R1]----------[R2 ABR]------[R3 ABR]----------[R4]
4 networks     range -> 1 route  ------>  O IA /22`,
      commands: [
        ['network 10.1.12.0 0.0.0.3 area 1', 'Put this link into area 1'],
        ['area 1 range 172.16.0.0 255.255.252.0', 'ABR: one summary for area 1'],
        ['summary-address 10.50.0.0 255.255.0.0', 'ASBR: one summary for external routes'],
        ['show ip ospf', 'Is it an ABR or ASBR? Which areas?'],
        ['show ip ospf border-routers', 'The way to ABRs and ASBRs'],
        ['show ip ospf database', 'All LSAs, sorted by area and type'],
      ],
      mistakes: ['Area 1 and area 2 connected directly, without area 0.', 'The range command on a normal router: nothing happens.', 'Different areas on the two ends of a cable: no neighbour.', 'Counting on the lowest cost: an O route always wins against O IA.'],
      quiz: [
        { q: 'What does the code O IA in the routing table mean?', o: ['A route from another OSPF area', 'An external route', 'An inactive route', 'A route inside the own area'], a: 0, e: 'IA = inter area. The route came through an ABR.' },
        { q: 'Which router can summarise the networks of area 5 for the other areas?', o: ['Every router in area 5', 'The DR of area 5', 'The ABR of area 5', 'The ASBR of area 0'], a: 2, e: 'area 5 range works only on the ABR of that area.' },
        { q: 'Why does an ABR add a route to Null0 for its summary?', o: ['To save memory', 'To throw away packets for subnets that do not exist, instead of sending them in circles', 'Because OSPF needs a loopback', 'To block the area'], a: 1, e: 'Without it the packet could follow a default route back and loop.' },
      ],
      exercise: 'Do Lab 47. Then remove the range command and count the routes on R4 again.',
      labs: ['lab-47'],
    },
    {
      id: 'm8-stub',
      title: 'Stub areas, NSSA and virtual links',
      en: `**Stub areas** make the routing table of small offices short. An office with only one way out does not need 500 routes, one default route is enough.

| Area type | Command on all routers of the area | On the ABR also | What is missing inside |
|---|---|---|---|
| Stub | \`area 2 stub\` | - | external routes (E1, E2). A default route comes from the ABR |
| Totally stubby | \`area 2 stub\` | \`no-summary\` | external **and** O IA routes. Only the default route is left |
| NSSA | \`area 2 nssa\` | \`default-information-originate\` if you want a default route | external routes from the rest, but an ASBR inside is allowed (N1, N2) |
| Totally NSSA | \`area 2 nssa\` | \`no-summary\` | both |

The stub setting is part of the Hello packet. **All routers of the area must have it**, or they do not become neighbours. Area 0 can never be a stub area.

**Virtual link**: every area must touch area 0. If one does not (a new building, two merged companies), a virtual link makes a logical cable of area 0 through another area.
\`\`\`
R2(config-router)# area 1 virtual-link 3.3.3.3
R3(config-router)# area 1 virtual-link 2.2.2.2
\`\`\`
- 1 is the area **in the middle** (transit area). It must not be a stub area.
- 3.3.3.3 is the **router ID** of the other ABR, not its IP address.

A virtual link is a repair, not a design. Plan a real link to area 0 for later.`,
      hi: `**Stub area**: chhoti branch jiske paas bahar jaane ka ek hi raasta hai, use saare routes nahi chahiye, sirf default route kaafi hai.

- \`area 2 stub\` area ke **sab** routers par lagana zaroori hai, warna neighbour nahi banega.
- ABR par \`area 2 stub no-summary\` = **totally stubby**: andar sirf \`O*IA 0.0.0.0/0\` dikhega.
- **NSSA** = stub jaisa, lekin andar ek ASBR allowed hai (route code N2).

**Virtual link**: agar koi area seedha area 0 se nahi juda hai to beech wale area ke through ek logical link banate hain. Command mein doosre ABR ka **router ID** likhte hain, IP address nahi.`,
      example: 'R5 in a small office showed 180 OSPF routes. After "area 2 stub" on R5 and "area 2 stub no-summary" on the ABR it shows one: O*IA 0.0.0.0/0.',
      diagram: `[R5]--area 2 (stub)--[R2 ABR]--area 1--[R3 ABR]--area 3
                        |   <== virtual link ==>
                      area 0`,
      commands: [
        ['area 2 stub', 'On every router of area 2'],
        ['area 2 stub no-summary', 'On the ABR: totally stubby'],
        ['area 2 nssa', 'Stub area with its own ASBR'],
        ['area 1 virtual-link 3.3.3.3', 'Logical link of area 0 through area 1'],
        ['show ip ospf virtual-links', 'Up or down?'],
      ],
      mistakes: ['Stub on one side only.', 'The IP address in the virtual-link command instead of the router ID.', 'A virtual link through a stub area.', 'Redistribution inside a stub area: it needs NSSA.'],
      quiz: [
        { q: 'Which routes are left on a router in a totally stubby area?', o: ['All O IA and E2 routes', 'Its own area routes and one default route', 'Only external routes', 'None'], a: 1, e: 'External and inter-area routes are replaced by O*IA 0.0.0.0/0.' },
        { q: 'What do you write in "area 1 virtual-link ..."?', o: ['The IP address of the neighbour port', 'The router ID of the other ABR', 'The number of area 0', 'The process number'], a: 1, e: 'Virtual links are made between router IDs.' },
        { q: 'A small office is a stub area, but it needs its own link to a partner with static routes that OSPF should learn. What fits?', o: ['Totally stubby', 'NSSA', 'Virtual link', 'Area 0'], a: 1, e: 'An NSSA is a stub area that allows an ASBR inside (type 7 LSAs).' },
      ],
      exercise: 'Do Lab 48. Then remove "area 2 stub" only on R5 and read the message of show ip ospf neighbor.',
      labs: ['lab-48'],
    },
    {
      id: 'm8-ospfauth',
      title: 'OSPF authentication',
      en: `OSPF trusts everybody who says Hello with the right area and timers. Somebody with a small router on a free switch port can become a neighbour and send wrong routes. All traffic for a server then goes to the attacker.

**Two things to do on every router of the link**

1. The key on the port:
\`\`\`
interface g0/1
 ip ospf message-digest-key 1 md5 OspfKey9
\`\`\`
2. Switch it on, for the whole area **or** for one port:
\`\`\`
router ospf 1
 area 0 authentication message-digest
!
interface g0/1
 ip ospf authentication message-digest
\`\`\`

| Type | Command | Safe? |
|---|---|---|
| 0 none | (default) | no |
| 1 clear text | \`ip ospf authentication-key\` | no, the password is readable in every Hello |
| 2 message digest | \`ip ospf message-digest-key N md5\` | much better: only a checksum is sent |

Key **number** and **text** must be the same on both sides. Newer IOS versions also offer key chains with SHA.

**Change a key without an outage**: add key 2 on all routers first, then remove key 1.

**Second protection**: \`passive-interface\` on every port where no router belongs. Then no Hello goes out and nobody can become a neighbour there.`,
      hi: `OSPF har us router par bharosa kar leta hai jo sahi Hello bhejta hai. Koi apna router switch mein laga de to galat routes de sakta hai.

Bachne ke liye **MD5 key**:
1. Interface par: \`ip ospf message-digest-key 1 md5 OspfKey9\`
2. Chalu karo: \`area 0 authentication message-digest\` (router ospf mein) ya interface par \`ip ospf authentication message-digest\`.

Dono side **key number** aur **password** same hona chahiye. LAN ports par \`passive-interface\` lagao, wahan koi neighbour hona hi nahi chahiye.`,
      example: 'PC1 cannot open the web server, but the ping works. tracert shows that the packets go to 10.0.0.66, an unknown router that announces the address of the server as a /32 route. With an MD5 key it loses its neighbours at once.',
      commands: [
        ['ip ospf message-digest-key 1 md5 OspfKey9', 'Key number 1 on this port'],
        ['area 0 authentication message-digest', 'MD5 for all ports of area 0'],
        ['ip ospf authentication message-digest', 'MD5 only for this port'],
        ['show ip ospf interface g0/1', 'Shows the authentication and the key number'],
        ['passive-interface default', 'No Hellos, except where you allow it'],
      ],
      mistakes: ['A key without switching authentication on, or the other way round.', 'Different key numbers.', 'A space at the end of the key: it is part of the key.', 'Clear text authentication and the feeling of being safe.'],
      quiz: [
        { q: 'R1 uses key 1 with "abc", R2 uses key 2 with "abc". Do they become OSPF neighbours?', o: ['Yes, the text is the same', 'No, the key number must also be the same', 'Yes, but only in 2-Way', 'Only on serial links'], a: 1, e: 'The key number travels in the packet and must match.' },
        { q: 'Which OSPF authentication sends the password readable over the cable?', o: ['Message digest', 'Clear text (type 1)', 'SHA key chain', 'None of them'], a: 1, e: 'Type 1 puts the password into every OSPF packet.' },
        { q: 'What else stops an unknown router on a LAN port with PCs?', o: ['A higher router ID', 'passive-interface', 'A bigger MTU', 'A lower cost'], a: 1, e: 'On a passive interface the router sends no Hellos and accepts none.' },
      ],
      exercise: 'Do Lab 49. Then change the key on R2 only and look at both routers.',
      labs: ['lab-49'],
    },
    {
      id: 'm8-redist',
      title: 'Redistribution, route-maps and prefix lists',
      en: `**Redistribution** hands the routes of one protocol over to another one. The router that runs both does it. In module 3 you met the idea, here you build it.

**What each protocol needs**

| Into | Command | Watch out |
|---|---|---|
| OSPF | \`redistribute eigrp 100 subnets\` | without \`subnets\` only classful networks. Default metric 20, type E2 |
| EIGRP | \`redistribute ospf 1 metric 10000 100 255 1 1500\` | without a metric nothing is advertised (AD 170, code D EX) |
| RIP | \`redistribute ospf 1 metric 3\` | without a metric nothing is advertised |
| BGP | \`redistribute ospf 1\` | takes intra-area and inter-area routes |

\`redistribute static\` and \`redistribute connected\` work the same way. A **default route** is special: use \`default-information originate\`.

**Choose what goes through** with a prefix list and a route-map:
\`\`\`
ip prefix-list NOTEST seq 5 deny 192.168.99.0/24
ip prefix-list NOTEST seq 10 permit 0.0.0.0/0 le 32
route-map FILTER permit 10
 match ip address prefix-list NOTEST
 set metric 50
router ospf 1
 redistribute eigrp 100 subnets route-map FILTER
\`\`\`
\`0.0.0.0/0 le 32\` means every network with every mask. Without \`le\` or \`ge\` the mask must be exactly the same. At the end of a route-map is an invisible **deny**.

**The danger with two border routers**: a route goes from OSPF to EIGRP on router A and comes back into OSPF on router B. Then two routers may send packets in circles. Filters or tags (\`set tag\`, \`match tag\`) stop it.`,
      hi: `**Redistribution** = ek protocol ke routes doosre protocol ko dena. Yeh woh router karta hai jo dono chalata hai.

- OSPF mein: \`redistribute eigrp 100 **subnets**\` (subnets bhool gaye to chhote networks nahi jaate). Route **O E2** dikhega.
- EIGRP mein: \`redistribute ospf 1 metric 10000 100 255 1 1500\`. **Metric zaroori** hai. Route **D EX** dikhega, AD 170.
- RIP mein bhi metric do, jaise \`metric 3\`.

Kaunse routes jaayenge yeh **route-map** aur **prefix-list** se chunte hain. Route-map ke end mein chhupa hua **deny** hota hai.

Dhyan do: do border routers par dono taraf redistribution karne se **loop** ban sakta hai.`,
      example: 'After a merger company A (OSPF) must reach company B (EIGRP). R2 redistributes both ways and filters the test network of company B with a prefix list.',
      commands: [
        ['redistribute eigrp 100 subnets', 'router ospf: take the EIGRP routes'],
        ['redistribute ospf 1 metric 10000 100 255 1 1500', 'router eigrp: take the OSPF routes'],
        ['default-metric 10000 100 255 1 1500', 'One metric for all redistributed routes'],
        ['ip prefix-list NAME seq 5 deny 192.168.99.0/24', 'Matches exactly this network'],
        ['route-map NAME permit 10', 'Rules with match and set'],
        ['show ip protocols', 'Shows "Redistributing: ..."'],
        ['show route-map', 'The rules of all route-maps'],
      ],
      mistakes: ['No "subnets" in OSPF.', 'No metric in EIGRP or RIP.', 'Only one direction: the way back is missing.', 'A route-map with only deny lines blocks everything.'],
      quiz: [
        { q: 'OSPF runs "redistribute eigrp 100", but 10.0.23.0/30 is missing on the other routers. Why?', o: ['The word subnets is missing', 'The metric is too high', 'EIGRP is not started', 'OSPF needs area 1'], a: 0, e: 'Without subnets only classful networks (such as 192.168.3.0/24) are taken.' },
        { q: 'Which administrative distance has an external EIGRP route (D EX)?', o: ['90', '110', '120', '170'], a: 3, e: '90 is for internal, 170 for external EIGRP routes.' },
        { q: 'What does "ip prefix-list X permit 10.0.0.0/8 le 24" match?', o: ['Only 10.0.0.0/8', 'All networks inside 10.0.0.0/8 with a mask from /8 to /24', 'All networks shorter than /8', 'Only /24 networks'], a: 1, e: 'le 24 = mask length less than or equal to 24.' },
      ],
      exercise: 'Do Lab 50. Then add "redistribute connected subnets" on R1 for a new loopback and look at R3.',
      labs: ['lab-50'],
    },
    {
      id: 'm8-bgp',
      title: 'BGP: the routing protocol of the Internet',
      en: `OSPF and EIGRP work **inside** a company. Between companies and providers runs **BGP** (Border Gateway Protocol). Every company or provider is an **AS** (autonomous system) with a number.

**What is special**
- Neighbours are typed **by hand**, with address and AS number. There is no Hello that finds them.
- Neighbours talk over **TCP port 179**.
- The best way is not the fastest line. The first thing most networks compare is the **AS path**: the list of AS numbers on the way. The shorter list wins. A router that sees its own number in the list refuses the route, so there are no loops.
- **eBGP** = neighbour in another AS (AD 20). **iBGP** = neighbour in the same AS (AD 200).

\`\`\`
router bgp 65001
 neighbor 203.0.113.1 remote-as 100
 network 198.51.100.0 mask 255.255.255.0
\`\`\`
**The network command is different from OSPF**: it advertises a network only when exactly this network, with exactly this mask, is in the routing table.

**States**: Idle, Active (it tries), Established (works). In \`show ip bgp summary\` a **number** in the last column means Established. The word "Active" means: no connection yet.

**How the best path is chosen** (first difference wins): highest weight, highest local preference, own routes, shortest AS path, origin, lowest MED, eBGP before iBGP, nearest next hop, lowest router ID.

**iBGP traps**: a route from one iBGP neighbour is not passed on to another iBGP neighbour (so all must be connected, or use a **route reflector**), and the next hop stays the address of the outside neighbour (use \`next-hop-self\`).

Private AS numbers for practice: 64512 to 65534.`,
      hi: `**BGP** Internet ka routing protocol hai. Company ke andar OSPF chalta hai, companies aur ISP ke beech BGP. Har company ek **AS number** hoti hai.

- Neighbour **haath se** likhte hain: \`neighbor 203.0.113.1 remote-as 100\`.
- Best route = sabse chhota **AS path** (raaste mein kam AS).
- \`network 198.51.100.0 mask 255.255.255.0\` tabhi advertise karta hai jab **yahi network, yahi mask** routing table mein ho.
- \`show ip bgp summary\`: last column mein **number** = chal raha hai, "Active" ya "Idle" = connection nahi bana.
- eBGP (doosra AS) AD **20**, iBGP (same AS) AD **200**.

iBGP mein \`next-hop-self\` ki zaroorat padti hai, warna next hop bahar wala address rehta hai.`,
      example: 'R1 in AS 65001 sees 192.0.2.0/24 with the path "100 200 65002": first provider 100, then provider 200, and it belongs to AS 65002.',
      diagram: `AS 65001 --eBGP-- AS 100 --eBGP-- AS 200 --eBGP-- AS 65002
   R1              ISP-A           ISP-B             R2`,
      commands: [
        ['router bgp 65001', 'Start BGP with the own AS number'],
        ['neighbor 203.0.113.1 remote-as 100', 'Neighbour and its AS'],
        ['network 198.51.100.0 mask 255.255.255.0', 'Advertise this network (it must be in the routing table)'],
        ['neighbor 2.2.2.2 update-source lo0', 'iBGP between loopbacks'],
        ['neighbor 2.2.2.2 next-hop-self', 'iBGP: use my address as next hop'],
        ['show ip bgp summary', 'All neighbours and their state'],
        ['show ip bgp', 'The BGP table with the paths'],
      ],
      mistakes: ['A wrong AS number in remote-as: the state stays Active or Idle.', 'The network command with a wrong mask.', '"Active" sounds good, but it means that the neighbour does not answer.', 'eBGP to a loopback without ebgp-multihop.'],
      quiz: [
        { q: 'In "show ip bgp summary" the last column of a neighbour says "Active". What does it mean?', o: ['Everything works', 'The router tries to connect, but the session is not up', 'The neighbour is the best path', 'Routes are being sent'], a: 1, e: 'When the session works you see the number of received prefixes.' },
        { q: 'Two paths have the same weight and local preference. Which one wins in BGP?', o: ['The one with the higher bandwidth', 'The one with the shorter AS path', 'The older one', 'The one with fewer routers'], a: 1, e: 'The AS path length is compared next.' },
        { q: 'R1 has 172.16.0.0/16 in the routing table and "network 172.16.0.0 mask 255.255.255.0" in BGP. What is advertised?', o: ['172.16.0.0/16', '172.16.0.0/24', 'Nothing', 'Both'], a: 2, e: 'Network and mask must match a route in the routing table exactly.' },
      ],
      exercise: 'Do Lab 51. Then add a second loopback network on R2 and advertise it.',
      labs: ['lab-51'],
    },
    {
      id: 'm8-gre',
      title: 'GRE tunnels',
      en: `Two offices have Internet, but the provider does not know their private networks. A **tunnel** solves this: the router puts the whole packet into a second packet with public addresses. The provider sees only the outside.

\`\`\`
outer: 203.0.113.2 -> 203.0.113.6 | GRE | inner: 192.168.1.10 -> 192.168.2.10
\`\`\`

**GRE** (Generic Routing Encapsulation, IP protocol 47) can carry IPv4, IPv6 and also multicast, so **OSPF and EIGRP work through it**.

\`\`\`
interface tunnel0
 ip address 10.0.0.1 255.255.255.252
 tunnel source g0/0
 tunnel destination 203.0.113.6
\`\`\`
- Both tunnel ports are in one small network, like a serial cable.
- Source and destination are the **public** addresses. They must reach each other before the tunnel works.
- The new headers take **24 bytes**, so only 1476 of 1500 bytes are left for the packet.
- GRE does **not** encrypt anything. For that you put IPsec around it (\`tunnel protection\`).

**When is the tunnel up?** As soon as there is a route to the destination. That does not mean that the other side is configured! \`keepalive 5 4\` checks the other side and takes the tunnel down when it does not answer.

**Recursive routing**: the router learns the way to the tunnel destination *through the tunnel*. The tunnel goes down, comes back, goes down. The log says \`%TUN-5-RECURDOWN\`. Reason: the public network was put into the routing protocol. Leave it out.`,
      hi: `**Tunnel** = ek packet ko doosre packet ke andar daalna. Provider ko sirf bahar ka public address dikhta hai, andar ka private packet nahi.

**GRE** banane ke liye:
- \`interface tunnel0\` + chhota IP network (dono side same /30)
- \`tunnel source g0/0\` (mera public port)
- \`tunnel destination 203.0.113.6\` (saamne wale ka **public** IP)

GRE ke andar **OSPF bhi chalta hai**. Lekin GRE **encrypt nahi karta**, uske liye IPsec chahiye.

**Recursive routing** galti: public network ko OSPF mein daal diya to tunnel ka raasta tunnel ke andar se hi jaane lagta hai aur tunnel gir jaata hai (\`%TUN-5-RECURDOWN\`).`,
      example: 'HQ and Branch run OSPF through Tunnel0. A new LAN in the branch is known in HQ after a few seconds, without any static route and without asking the provider.',
      diagram: `PC1--[HQ]=====Tunnel0  10.0.0.0/30=====[Branch]--PC2
        \\_____ Internet, knows only 203.0.113.x ____/`,
      commands: [
        ['interface tunnel0', 'Create the tunnel port'],
        ['tunnel source g0/0', 'Own public port'],
        ['tunnel destination 203.0.113.6', 'Public address of the other router'],
        ['keepalive 5 4', 'Ask every 5 seconds, 4 tries'],
        ['tunnel protection ipsec profile VPN', 'Encrypt the tunnel with IPsec'],
        ['show interfaces tunnel0', 'State, source, destination, protocol'],
      ],
      mistakes: ['A private address as tunnel destination.', 'The public network in OSPF: recursive routing.', 'Thinking that GRE is secret.', 'Tunnel up on one side, nothing configured on the other side: without keepalive you do not see it.'],
      quiz: [
        { q: 'What does GRE not do?', o: ['Carry multicast', 'Carry IPv6', 'Encrypt the data', 'Carry OSPF'], a: 2, e: 'GRE only packs. IPsec encrypts.' },
        { q: 'The log shows "%TUN-5-RECURDOWN: Tunnel0 temporarily disabled due to recursive routing". What is the reason?', o: ['A wrong tunnel key', 'The route to the tunnel destination points into the tunnel', 'The MTU is too big', 'The cable is broken'], a: 1, e: 'Take the public network out of the routing protocol, or add a static route to the destination.' },
        { q: 'Which IP protocol number has GRE?', o: ['6', '17', '47', '50'], a: 2, e: '47 = GRE, 50 = ESP (IPsec), 6 = TCP, 17 = UDP.' },
      ],
      exercise: 'Do Lab 52. Then put 203.0.113.0/30 into OSPF on both routers and read the log.',
      labs: ['lab-52'],
    },
    {
      id: 'm8-ipsec',
      title: 'IPsec site-to-site VPN, step by step',
      en: `**IPsec** protects packets: nobody on the way can read them (encryption), change them (hash) or send fake ones (authentication). In a **site-to-site** VPN the routers do it. The PCs know nothing about it.

**Phase 1 (IKE)**: the routers check each other and agree on a safe channel.
**Phase 2 (IPsec)**: they agree how the real data is protected.

| Step | Command | Must match on both sides? |
|---|---|---|
| 1 Policy | \`crypto isakmp policy 10\`: encryption, hash, authentication, group | yes (lifetime may differ) |
| 2 Key | \`crypto isakmp key Vpn#2027 address PEER\` | same key, address of the **other** router |
| 3 Transform set | \`crypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac\` | yes (the name may differ) |
| 4 Interesting traffic | access list: from my LAN to the other LAN | **mirror** of the other side |
| 5 Crypto map | peer + transform set + access list | - |
| 6 Port | \`crypto map CMAP\` on the outside port | - |

**The VPN is built when the first matching packet comes.** So \`show crypto isakmp sa\` is empty until somebody pings, and the first ping is usually lost.

**NAT exemption**: a router changes the addresses first (NAT) and looks for the VPN list after that. If PAT is on the same port, the packet has the public source address and does not match the VPN list. So the NAT list must say **deny** for LAN to LAN, and permit for the rest.

**Read the state**
- \`show crypto isakmp sa\`: **QM_IDLE** = phase 1 is fine. **MM_NO_STATE** or MM_KEY_EXCH = policy or key problem.
- \`show crypto ipsec sa\`: *encaps* and *decaps* must both grow. Only encaps: the other side does not answer or its list is wrong.

The provider must let **UDP 500** (IKE), **UDP 4500** (behind NAT) and **ESP** (protocol 50) through.

PacketShala shows the settings and the packets, but it does not really encrypt, and it uses IKEv1 with a shared key.`,
      hi: `**IPsec VPN** = do offices ke beech encrypted connection. Raaste mein koi padh nahi sakta.

6 step (dono router par):
1. \`crypto isakmp policy 10\` - encryption, hash, group **same** hone chahiye
2. \`crypto isakmp key ... address <saamne wala>\` - key **same**
3. \`crypto ipsec transform-set\` - **same**
4. Access list: meri LAN se saamne wali LAN (doosri side par **ulta**, mirror)
5. \`crypto map\`: peer + transform set + ACL
6. Crypto map ko **bahar wale port** par lagao

Sabse common galti: **NAT**. Router pehle NAT karta hai, isliye VPN wala traffic NAT list mein **deny** karna padta hai (NAT exemption).

VPN pehle packet par banta hai, isliye pehla ping fail hona normal hai. \`show crypto isakmp sa\` mein **QM_IDLE** = theek hai.`,
      example: 'The VPN of a new branch does not work. show crypto isakmp sa is empty even after a ping: no packet matches the list. The reason is PAT on the same port. After "deny ip" for LAN to LAN in the NAT list it comes up.',
      diagram: `PC1--[HQ]==== ESP, encrypted ====[Branch]--PC2
       |  phase 1: IKE, UDP 500     |
       |  phase 2: ESP, protocol 50 |`,
      commands: [
        ['crypto isakmp policy 10', 'Phase 1 settings'],
        ['crypto isakmp key Vpn#2027 address 203.0.113.6', 'Shared key for this peer'],
        ['crypto ipsec transform-set TS esp-aes 256 esp-sha256-hmac', 'Phase 2 settings'],
        ['crypto map CMAP 10 ipsec-isakmp', 'Peer, transform set and access list'],
        ['show crypto isakmp sa', 'Phase 1: QM_IDLE is good'],
        ['show crypto ipsec sa', 'Phase 2 with packet counters'],
        ['clear crypto sa', 'Build the VPN again'],
      ],
      mistakes: ['No NAT exemption.', 'Access lists that are not mirrors.', 'Different key, encryption, hash or group.', 'The crypto map on the LAN port or on no port.', 'Testing with a ping from the router itself: its source address is not in the list. Use a PC, or ping with source.'],
      quiz: [
        { q: 'show crypto ipsec sa shows 20 packets encapsulated and 0 decapsulated. What does it mean?', o: ['The VPN works well', 'Packets go out encrypted, but nothing comes back', 'NAT is missing', 'The transform set is too strong'], a: 1, e: 'Check the other side: route, access list, crypto map, or a provider that blocks ESP.' },
        { q: 'Why does the NAT access list need a deny for LAN to LAN traffic?', o: ['To make NAT faster', 'Because NAT happens before the crypto map, and the changed source no longer matches the VPN list', 'Because IPsec needs private addresses on the Internet', 'It is not needed'], a: 1, e: 'This is called NAT exemption.' },
        { q: 'Which two values must be the same on both routers? (Choose two.)', o: ['The name of the crypto map', 'The pre-shared key', 'The encryption in the ISAKMP policy', 'The number of the crypto map entry'], a: [1, 2], e: 'Names and numbers are local. Key and settings must match.' },
      ],
      exercise: 'Do Lab 53. Then change the key on one side, type "clear crypto sa" and read show crypto isakmp sa.',
      labs: ['lab-53'],
    },
    {
      id: 'm8-pf',
      title: 'Port forwarding (static PAT)',
      en: `With PAT many PCs share one public address. That works from inside to outside. From outside nobody can start a connection, because the router does not know which PC is meant. **Port forwarding** tells it: "what comes in on this port goes to that server".

\`\`\`
ip nat inside source static tcp 192.168.1.20 80 interface g0/0 80
ip nat inside source static tcp 192.168.1.30 80 interface g0/0 8080
\`\`\`
Read it from left to right: protocol, **inside** address, **inside** port, **outside** address (or port of the router), **outside** port.

| | Static NAT | Port forwarding |
|---|---|---|
| Command | \`... static 192.168.1.20 203.0.113.9\` | \`... static tcp 192.168.1.20 80 203.0.113.9 80\` |
| Uses | one public address for one server | one public address for many servers |
| Open from outside | **all** ports | only this port |

**Good to know**
- Two servers cannot use the same outside port. Take another one (8080) for the second.
- Use \`interface g0/0\` when the provider gives you a changing address.
- An access list on the outside port sees the **outside** address and port, because it is checked before NAT.
- From inside, the public address normally does not work (no hairpinning).

**Security**: every open port will be scanned within minutes. Publish only what must be public, keep it updated, and use a **VPN** for cameras, remote desktop and router logins.

**CGNAT**: many mobile and fibre providers share one public address between customers. Then the address on your router is from 100.64.0.0/10 and port forwarding cannot work.`,
      hi: `PAT mein bahar se koi andar connection shuru nahi kar sakta. **Port forwarding** router ko batata hai: is port par jo aaye woh us server ko do.

\`ip nat inside source static tcp 192.168.1.30 80 interface g0/0 8080\`
matlab: andar **192.168.1.30 port 80**, bahar **port 8080**.

- Ek bahar ka port ek hi server ko mil sakta hai. Doosre ke liye 8080 jaisa doosra port lo.
- Test hamesha **bahar** se karo, andar se public IP par aksar nahi khulta.
- Camera ya remote desktop ke liye port kholne se behtar **VPN** hai.
- Jio jaise **CGNAT** connection par port forwarding nahi chalta, kyunki public IP tumhare router par hota hi nahi.`,
      example: 'The shop has one public address. Port 80 goes to the web server, port 8080 to the camera recorder. Everything else stays closed.',
      commands: [
        ['ip nat inside source static tcp 192.168.1.20 80 interface g0/0 80', 'Outside port 80 to the web server'],
        ['ip nat inside source static udp 192.168.1.50 5060 203.0.113.2 5060', 'The same for UDP'],
        ['show ip nat translations', 'The fixed lines and the running connections'],
        ['no ip nat inside source static tcp 192.168.1.20 80 interface g0/0 80', 'Close it again'],
      ],
      mistakes: ['Inside and outside port swapped.', 'ip nat inside or ip nat outside missing on a port.', 'An access list on the outside port that permits the private address: it must permit the public address.', 'Testing from inside.'],
      quiz: [
        { q: 'ip nat inside source static tcp 192.168.1.30 80 interface g0/0 8080 - which address does a visitor type?', o: ['http://192.168.1.30:8080', 'http://<public address>:8080', 'http://<public address>:80', 'http://192.168.1.30'], a: 1, e: 'The last number is the outside port.' },
        { q: 'You have one public address and two web servers, both on port 80. What do you do?', o: ['It is not possible', 'Give the second one another outside port, for example 8080', 'Use the same line two times', 'Switch off PAT'], a: 1, e: 'The outside ports must be different, the inside ports may be the same.' },
        { q: 'The WAN port of a router has the address 100.72.5.4. Why does port forwarding not work?', o: ['The provider uses CGNAT, the real public address is not on this router', 'The address is a multicast address', 'The mask is wrong', 'Port 80 is always blocked'], a: 0, e: '100.64.0.0/10 is the range for carrier-grade NAT.' },
      ],
      exercise: 'Do Lab 57. Then add an access list on G0/0 that allows only the Home-PC to reach port 8080.',
      labs: ['lab-57'],
    },
    {
      id: 'm8-acl6',
      title: 'IPv6 access lists',
      en: `IPv6 lists work like named extended IPv4 lists, with a few differences.

| | IPv4 | IPv6 |
|---|---|---|
| Kinds | standard, extended, numbers or names | only extended, only **names** |
| Networks | wildcard mask | **prefix length** (2001:db8:30::/64) |
| On the port | \`ip access-group NAME in\` | \`ipv6 traffic-filter NAME in\` |
| On the VTY lines | \`access-class 10 in\` | \`ipv6 access-class NAME in\` |
| At the end | deny ip any any | permit nd-na, permit nd-ns, **then** deny ipv6 any any |

\`\`\`
ipv6 access-list GUESTS
 permit tcp any host 2001:db8:30::80 eq 80
 deny ipv6 any 2001:db8:30::/64
 permit ipv6 any any
interface g0/1
 ipv6 traffic-filter GUESTS in
\`\`\`

**The trap: Neighbor Discovery.** IPv6 has no ARP. PCs find the MAC address of the router with ICMPv6 (neighbor solicitation and advertisement). IOS permits these two at the invisible end of every list. But if **you** write \`deny ipv6 any any\` (often to get log messages), your line comes first and Neighbor Discovery is blocked. So write:
\`\`\`
 permit icmp any any nd-na
 permit icmp any any nd-ns
 deny ipv6 any any log
\`\`\`

**Do not block all ICMPv6.** IPv6 also needs *packet-too-big* to find the right packet size.

There is no NAT that hides IPv6 hosts. The firewall or the access list is the only protection, so do not forget IPv6 when you already have IPv4 lists.`,
      hi: `IPv6 ACL mostly IPv4 ke named extended ACL jaisi hai. Fark:

- Hamesha **naam** hota hai, number nahi.
- Wildcard mask nahi, **prefix** likhte hain: \`2001:db8:30::/64\`.
- Interface par \`ipv6 traffic-filter NAME in\` (ip access-group nahi).

**Bada trap**: IPv6 mein ARP nahi hota, **Neighbor Discovery** (ICMPv6) hota hai. End mein khud \`deny ipv6 any any\` likha to ND bhi band ho jaata hai. Isliye pehle \`permit icmp any any nd-na\` aur \`nd-ns\` likho.

Yaad rakho: sirf IPv4 ACL lagane se IPv6 traffic khula reh jaata hai.`,
      example: 'After "deny ipv6 any any log" nothing works any more, not even a ping to the gateway. Two lines for nd-na and nd-ns before it repair everything.',
      commands: [
        ['ipv6 access-list GUESTS', 'Create or change the list'],
        ['permit tcp any host 2001:db8:30::80 eq 80', 'One service on one server'],
        ['ipv6 traffic-filter GUESTS in', 'Interface: switch the list on'],
        ['show ipv6 access-list', 'Lines, numbers and hits'],
        ['show ipv6 interface g0/1', 'Shows the inbound and outbound list'],
      ],
      mistakes: ['ip access-group for an IPv6 list.', 'deny ipv6 any any without nd-na and nd-ns.', 'Blocking all ICMPv6.', 'Protecting IPv4 and forgetting IPv6.'],
      quiz: [
        { q: 'Which command puts an IPv6 access list on a port?', o: ['ip access-group LIST in', 'ipv6 access-group LIST in', 'ipv6 traffic-filter LIST in', 'access-class LIST in'], a: 2, e: 'IPv6 uses traffic-filter.' },
        { q: 'You add "deny ipv6 any any log" at the end of a list and the hosts lose the gateway. Why?', o: ['Logging is too slow', 'Neighbor Discovery is blocked now', 'The list has no number', 'IPv6 lists allow no log'], a: 1, e: 'Your line comes before the invisible permits for nd-na and nd-ns.' },
        { q: 'How do you write the network 2001:db8:30:: with 64 bits in an IPv6 list?', o: ['2001:db8:30:: 0.0.0.255', '2001:db8:30::/64', 'host 2001:db8:30::', '2001:db8:30:: ::ffff'], a: 1, e: 'IPv6 lists use the prefix length, no wildcard mask.' },
      ],
      exercise: 'Do Lab 54. Then add "deny ipv6 any any log" as the last line and repair it.',
      labs: ['lab-54'],
    },
    {
      id: 'm8-dhcp6',
      title: 'DHCPv6: stateful, stateless and relay',
      en: `An IPv6 PC does not start with DHCP. It first listens to the **router advertisement** (RA). Two flags in it say what to do.

| Way | M flag | O flag | Address | DNS |
|---|---|---|---|---|
| SLAAC only | 0 | 0 | made by the PC itself | not from DHCP |
| **Stateless** DHCPv6 | 0 | **1** | made by the PC itself | DHCPv6 |
| **Stateful** DHCPv6 | **1** | - | DHCPv6 | DHCPv6 |

The **default gateway always comes from the RA**. DHCPv6 has no option for it.

**Stateless**
\`\`\`
ipv6 dhcp pool MEETING
 dns-server 2001:db8:30::53
interface g0/1
 ipv6 nd other-config-flag
 ipv6 dhcp server MEETING
\`\`\`
**Stateful**
\`\`\`
ipv6 dhcp pool OFFICE
 address prefix 2001:db8:1::/64
 dns-server 2001:db8:30::53
interface g0/0
 ipv6 nd managed-config-flag
 ipv6 nd prefix default no-autoconfig
 ipv6 dhcp server OFFICE
\`\`\`
\`no-autoconfig\` tells the PCs not to make a second address with SLAAC.

**Relay**: is the server in another network? Then the router of the clients passes the requests on: \`ipv6 dhcp relay destination 2001:db8:12::2\`. In IPv4 this was \`ip helper-address\`.

**Messages**: Solicit, Advertise, Request, Reply (IPv4: Discover, Offer, Request, Ack). The client uses UDP 546, the server 547, and the group FF02::1:2.

**Android phones do not support DHCPv6 addresses.** In a Wi-Fi with phones use SLAAC.`,
      hi: `IPv6 PC pehle **router advertisement (RA)** sunta hai. RA ke flags batate hain kya karna hai:

- **Stateless**: \`ipv6 nd other-config-flag\` (O flag) → address SLAAC se, sirf **DNS** DHCPv6 se.
- **Stateful**: \`ipv6 nd managed-config-flag\` (M flag) → address **aur** DNS DHCPv6 se. Pool mein \`address prefix\` zaroori.

**Gateway hamesha RA se aata hai**, DHCPv6 mein gateway ka option hi nahi hai.

Port par \`ipv6 dhcp server POOLNAME\` lagana mat bhoolna. Server doosre network mein ho to \`ipv6 dhcp relay destination ...\` (IPv4 wale ip helper-address jaisa).

Android phone DHCPv6 se address nahi leta, unke liye SLAAC rakho.`,
      example: 'The laptops in the meeting room have an IPv6 address, but names do not work. The router only had SLAAC. With a small pool, the O flag and "ipv6 dhcp server" they also get the DNS server.',
      commands: [
        ['ipv6 dhcp pool OFFICE', 'Open the pool'],
        ['address prefix 2001:db8:1::/64', 'Stateful: give addresses from this network'],
        ['ipv6 dhcp server OFFICE', 'Interface: answer with this pool'],
        ['ipv6 nd managed-config-flag', 'M flag: address from DHCPv6'],
        ['ipv6 nd other-config-flag', 'O flag: only DNS and the like from DHCPv6'],
        ['ipv6 dhcp relay destination 2001:db8:12::2', 'Pass the requests on to a server'],
        ['show ipv6 dhcp binding', 'Who has which address (stateful)'],
      ],
      mistakes: ['Pool, but no "ipv6 dhcp server" on the port.', 'M flag, but no address prefix in the pool.', 'Looking for the default-router command.', 'Expecting bindings in stateless mode.'],
      quiz: [
        { q: 'Where does a PC with stateful DHCPv6 get its default gateway from?', o: ['The DHCPv6 pool', 'The router advertisement', 'DNS', 'It is typed by hand'], a: 1, e: 'DHCPv6 has no gateway option.' },
        { q: 'The address should come from SLAAC and the DNS server from DHCPv6. Which flag do you set?', o: ['M flag', 'O flag', 'A flag off', 'None'], a: 1, e: 'ipv6 nd other-config-flag = stateless DHCPv6.' },
        { q: 'Which command is the IPv6 brother of ip helper-address?', o: ['ipv6 dhcp server', 'ipv6 dhcp relay destination', 'ipv6 nd other-config-flag', 'ipv6 unicast-routing'], a: 1, e: 'It passes DHCPv6 requests to a server in another network.' },
      ],
      exercise: 'Do Lab 55. Then move the pool to a second router and use the relay command.',
      labs: ['lab-55'],
    },
    {
      id: 'm8-guard',
      title: 'Root guard, loop guard and BPDU filter',
      en: `Spanning tree trusts every switch. Whoever sends the best BPDU becomes the root, also an old switch from the cupboard. These features protect the tree.

| Feature | Where | What it does |
|---|---|---|
| **BPDU guard** | ports to PCs | any BPDU: port goes **err-disabled** |
| **Root guard** | ports to other switches where the root must never be | better BPDU: port is **blocked** (root inconsistent), and comes back by itself |
| **Loop guard** | root and blocked ports | BPDUs stop: port is **blocked** (loop inconsistent) instead of forwarding |
| **BPDU filter** | very rare | no BPDUs are sent or read. Dangerous: a loop is not seen |

\`\`\`
interface fa0/24
 spanning-tree guard root
interface g0/1
 spanning-tree guard loop
\`\`\`

**Why loop guard?** On a fibre link one direction can break. A blocked port then hears no more BPDUs and thinks: nobody is there, I can forward. That makes a loop. Loop guard keeps the port blocked. (UDLD solves the same problem in another way.)

**Root guard or BPDU guard?** On a PC port nobody should ever send a BPDU: BPDU guard. Another switch may send BPDUs, but it must not become the root: root guard.

\`show spanning-tree inconsistentports\` lists all ports that are blocked by a guard.`,
      hi: `Spanning tree har switch par bharosa karta hai. Purana switch jiski priority kam hai woh **root** ban sakta hai aur saara traffic usi se jaane lagta hai.

- **BPDU guard**: PC wale ports par. BPDU aaya to port **err-disabled**.
- **Root guard**: doosre switch wale ports par, jahan root kabhi nahi hona chahiye. Better BPDU aaya to port **block**, baad mein khud theek.
- **Loop guard**: BPDU aana band ho jaaye to port ko forward nahi hone deta.
- **BPDU filter**: BPDU bilkul band. Khatarnak, loop ban sakta hai.

Check: \`show spanning-tree inconsistentports\`.`,
      example: 'A user connects an old switch with priority 0. With root guard on that port the switch may stay, but the root bridge stays SW1, and the log says ROOTGUARD_BLOCK.',
      commands: [
        ['spanning-tree guard root', 'Interface: this port never leads to the root'],
        ['spanning-tree guard loop', 'Interface: block when BPDUs stop'],
        ['spanning-tree bpduguard enable', 'Interface: any BPDU shuts the port'],
        ['show spanning-tree inconsistentports', 'Ports that are blocked by a guard'],
      ],
      mistakes: ['Root guard on the uplink to the real root.', 'Root guard and loop guard on the same port.', 'BPDU filter "to make the messages go away".', 'BPDU guard on a port to another switch.'],
      quiz: [
        { q: 'Which feature blocks a port only while a better BPDU comes in, and opens it again without help?', o: ['BPDU guard', 'Root guard', 'Port security', 'BPDU filter'], a: 1, e: 'BPDU guard needs a shutdown / no shutdown or errdisable recovery.' },
        { q: 'A blocked port hears no more BPDUs, although the switch on the other side is still there. Which feature prevents a loop?', o: ['Loop guard', 'Root guard', 'PortFast', 'Storm control'], a: 0, e: 'Loop guard puts the port into loop inconsistent instead of forwarding.' },
        { q: 'Where do you put root guard?', o: ['On the root port', 'On designated ports to switches that must not become root', 'On PC ports only', 'On every port'], a: 1, e: 'On the way to the real root it would block the uplink.' },
      ],
      exercise: 'Do Lab 56. Then set root guard on the wrong port (the uplink of SW4) and see what happens.',
      labs: ['lab-56'],
    },
    {
      id: 'm8-vtp',
      title: 'VTP: one VLAN list for many switches',
      en: `**VTP** (VLAN Trunking Protocol, Cisco) copies the VLAN list from one switch to the others over the trunks. You create a VLAN once.

| Mode | Create VLANs? | Takes over changes? | Passes them on? |
|---|---|---|---|
| Server (default) | yes | yes | yes |
| Client | **no** | yes | yes |
| Transparent | yes, only for itself | **no** | yes |

**Needed**: a trunk between the switches, the same **domain name** (capital letters count) and the same **password**.

\`\`\`
vtp domain SHALA
vtp mode server
vtp password Vtp123
\`\`\`

**The revision number decides.** Each change adds 1. The highest number wins, no matter which switch has it, even a client. This is the famous accident: an old switch from the lab, same domain, revision 80 and only VLAN 1. It is connected, and all VLANs of the company are gone.

**Before you connect a used switch**: set it to transparent (the revision becomes 0), then to client.

VTP copies only the **list** of VLANs. The ports must still be put into the VLANs on every switch, and VLANs above 1005 are not sent in version 1 and 2.

Many companies set all switches to **transparent** (or \`vtp mode off\`) and create VLANs with Ansible or by hand. For the exam and for old networks you should still know VTP.`,
      hi: `**VTP** VLAN list ko trunk ke through sab switches par copy karta hai. VLAN ek jagah banao, sab jagah aa jaayega.

- **Server**: VLAN bana sakta hai.
- **Client**: VLAN **nahi** bana sakta, server se leta hai.
- **Transparent**: apni alag list, sirf message aage bhejta hai.

Zaroori: **trunk**, same **domain** aur same **password**.

**Khatra**: jiska **revision number** sabse bada, uski list jeetti hai. Purana switch bade revision ke saath lagaya to poori company ke VLAN delete ho sakte hain. Isliye naya switch lagane se pehle use \`transparent\` karo, revision 0 ho jaata hai.

VTP sirf VLAN **list** bhejta hai. Port ko VLAN mein daalna har switch par khud karna padta hai.`,
      example: 'SW1 is the server. "vlan 30" on SW1, and one second later show vlan brief on SW2 lists VLAN 30 too. On SW2 the command "vlan 40" is refused: client mode.',
      commands: [
        ['vtp domain SHALA', 'Name of the VTP domain'],
        ['vtp mode client', 'Take over, do not create'],
        ['vtp mode transparent', 'Keep an own list, pass messages on'],
        ['vtp password Vtp123', 'Same password everywhere'],
        ['show vtp status', 'Mode, domain and revision number'],
      ],
      mistakes: ['Connecting a used switch without resetting the revision number.', 'Access ports between the switches: no VTP.', 'Shala and SHALA are two different domains.', 'Expecting that ports go into the VLAN by themselves.'],
      quiz: [
        { q: 'In which VTP mode can a switch create VLANs only for itself?', o: ['Server', 'Client', 'Transparent', 'Pruning'], a: 2, e: 'A transparent switch keeps its own list and only passes VTP messages on.' },
        { q: 'A used switch is connected and all VLANs disappear. What was the reason?', o: ['It had a higher configuration revision in the same domain', 'It had a higher bridge priority', 'It was in transparent mode', 'The trunk had a wrong native VLAN'], a: 0, e: 'The highest revision number wins, also from a client.' },
        { q: 'What does VTP not copy?', o: ['VLAN numbers', 'VLAN names', 'Which port belongs to which VLAN', 'Deleted VLANs'], a: 2, e: 'The port settings stay local on every switch.' },
      ],
      exercise: 'Do Lab 58. Then give SW2 another password, create VLAN 50 on SW1 and see who gets it.',
      labs: ['lab-58'],
    },
    {
      id: 'm8-voice',
      title: 'IP phones and a router as call manager',
      en: `An **IP phone** is a small computer with a network cable. It has two ports: one to the switch, one for the PC on the desk. So one cable to the desk is enough.

**From the cable to the number**
1. **Power**: from the switch (PoE) or from an adapter.
2. **VLAN**: the switch tells the phone its **voice VLAN** with CDP. The phone tags its frames; the PC behind it stays in the data VLAN.
3. **Address**: DHCP. The pool also sends **option 150** = the address of the call manager.
4. **File**: the phone loads its settings from there with TFTP (UDP 69).
5. **Registration**: with SCCP ("skinny", TCP 2000) or SIP (5060). Now the display shows the number.

**A router can be the call manager** for a small office. Cisco calls it Call Manager Express:

\`\`\`
telephony-service
 max-ephones 5
 max-dn 5
 ip source-address 192.168.20.1 port 2000
 auto assign 1 to 5
!
ephone-dn 1
 number 101
 name Asha
\`\`\`

- **ephone** = a phone, known by its MAC address.
- **ephone-dn** = a line with a number. \`button 1:3\` puts ephone-dn 3 on the first button.
- **auto assign** gives new phones the next free ephone-dn and writes the ephone into the configuration.

**Another office**: a **dial-peer** is a route for numbers.

\`\`\`
dial-peer voice 2 voip
 destination-pattern 2..
 session target ipv4:192.168.30.1
\`\`\`

**The call and the voice go different ways.** The call manager only makes the connection. The voice itself (RTP, UDP 16384 and higher) runs **directly from phone to phone**. If the phone rings but one side hears nothing, look for a missing route or an access list between the two **phones**.

Voice needs little bandwidth (about 80 kbit/s with G.711), but it needs it at once: under 150 ms delay, under 30 ms jitter, under 1 % loss. That is why switches trust the marking of phones (**EF**, see QoS).

PacketShala simulates registration, numbers and the way of the packets. There is no sound.`,
      hi: `**IP phone** ek chhota computer hai. Isme do port hote hain: ek switch ke liye, ek desk ke PC ke liye.

**Number tak ka raasta:**
1. **Power** switch se (PoE) ya adapter se.
2. Switch CDP se **voice VLAN** batata hai.
3. **DHCP** se IP aur **option 150** (call manager ka address).
4. TFTP se settings file.
5. **Registration** (SCCP, TCP 2000), tab screen par number aata hai.

Chhote office mein **router hi call manager** ban jaata hai: \`telephony-service\`.
- **ephone** = phone (MAC address se pehchan).
- **ephone-dn** = number wali line.
- **dial-peer** = doosre office ke numbers ka route, jaise \`destination-pattern 2..\`.

**Dhyan do**: awaaz (RTP) call manager se nahi, **seedhe phone se phone** jaati hai. Ghanti bajti hai par awaaz nahi aati, to dono phones ke beech route ya ACL check karo.`,
      example: 'Phone1 has an address, but no number. "show ip dhcp binding" shows the address, so VLAN and DHCP are fine. The pool VOICE has no option 150, so the phone does not know its call manager. One line repairs it: option 150 ip 192.168.20.1.',
      diagram: `  [R1] call manager 192.168.20.1
    |   1. DHCP + option 150   2. TFTP   3. SCCP: register
  [SW1]  voice VLAN 20
   |    \\
 [101]==[102]   voice (RTP): directly from phone to phone`,
      commands: [
        ['option 150 ip 192.168.20.1', 'DHCP pool: where the phones find the call manager'],
        ['telephony-service', 'Make the router a call manager'],
        ['ephone-dn 1', 'A line; then "number 101" and "name Asha"'],
        ['dial-peer voice 2 voip', 'Numbers behind another router'],
        ['show ephone', 'Phones with MAC, IP address and number'],
        ['show dial-peer voice summary', 'Patterns and targets'],
      ],
      mistakes: ['option 150 in the pool of the data VLAN instead of the voice VLAN.', 'max-ephones and max-dn are 0 by default.', 'A trunk port to the phone: the port stays an access port with a voice VLAN.', 'Looking for the voice problem on the call manager: RTP does not pass it.'],
      quiz: [
        { q: 'What does DHCP option 150 tell an IP phone?', o: ['Its number', 'The address of the call manager (TFTP server)', 'Its voice VLAN', 'The DNS server'], a: 1, e: 'Option 150 is the TFTP / call manager address. The voice VLAN comes from the switch by CDP.' },
        { q: 'How does a phone learn its voice VLAN?', o: ['From DHCP', 'From the switch, with CDP or LLDP-MED', 'From the call manager', 'It is always VLAN 1'], a: 1, e: 'The switch announces the VLAN of "switchport voice vlan" in CDP/LLDP.' },
        { q: 'Phones in two offices ring, but the branch hears nothing. What is the most likely reason?', o: ['max-dn is too small', 'The phone network of HQ has no route back for the voice packets', 'The dial-peer has a wrong pattern', 'TCP 2000 is blocked'], a: 1, e: 'The call is set up between the routers, but RTP runs directly between the phones and needs routes in both directions.' },
        { q: 'Which numbers match "destination-pattern 2.."?', o: ['Only 2', '2, 20 and 201', '200 to 299', 'All numbers with a 2 in it'], a: 2, e: 'A dot is exactly one digit: a 2 and two more digits.' },
      ],
      exercise: 'Do Lab 60, then Lab 61. After that take "option 150" away, press Restart phone and read what the display says. Tickets 25 and 26 are about phones too.',
      labs: ['lab-60', 'lab-61'],
    },
    {
      id: 'm8-mail',
      title: 'E-mail: SMTP, POP3, IMAP and the MX record',
      en: `Two protocols move every e-mail, and they do different jobs.

| Protocol | Port | Job |
|---|---|---|
| **SMTP** | TCP 25 (server to server), 587 (from the program) | **send** and pass on |
| **POP3** | TCP 110 (995 encrypted) | **fetch**: the mail moves to your PC |
| **IMAP** | TCP 143 (993 encrypted) | **read on the server**: all your devices show the same |

**The way of a message** from asha@shala.local to sam@cafe.local:
1. Asha's program sends it with **SMTP** to the server of the school.
2. That server asks DNS: "Who takes the mail for **cafe.local**?" The answer is the **MX record**.
3. It asks for the address (A record) of that name and sends the message with **SMTP** to the server of the cafe.
4. The server puts it into the mailbox of Sam. It waits there.
5. Sam's program fetches it with **POP3** (or reads it with IMAP).

**MX record**: \`cafe.local  MX  10 mail.cafe.local\`. The number is the preference: the **lowest** one is tried first, a second server with 20 is the reserve. An MX record points to a **name**, never to an address.

**Test without a mail program**: \`telnet mail.shala.local 25\`. If it opens, network, firewall and service are fine.

Today everything is encrypted (TLS), and DNS has more records against spam: SPF, DKIM and DMARC. PacketShala shows the basic way with SMTP and POP3, without encryption. No message ever leaves the simulator.`,
      hi: `Email mein do alag kaam hain:

- **SMTP (TCP 25)**: mail **bhejna** aur ek server se doosre server tak pahunchana.
- **POP3 (TCP 110)**: mail apne PC par **laana**.
- **IMAP (TCP 143)**: mail server par hi rehta hai, sab devices par same dikhta hai.

**Raasta**: Asha ka PC -> school ka server -> DNS se poochta hai "cafe.local ka mail kaun leta hai?" (**MX record**) -> cafe ka server -> Sam ka mailbox -> Sam POP3 se leta hai.

**MX record** hamesha **naam** ki taraf point karta hai, IP ki taraf nahi. Us naam ka A record bhi chahiye. Number jitna **chhota**, utna pehle try hota hai.`,
      example: 'Mail inside the company works, mail to a partner comes back. So SMTP and POP3 are fine. "nslookup -type=mx partner.local" finds nothing: the MX record is missing.',
      diagram: ` PC1 --SMTP--> [server shala.local] --SMTP--> [server cafe.local] <--POP3-- PC3
                      |  "MX of cafe.local?"
                    [DNS]`,
      commands: [
        ['nslookup -type=mx cafe.local', 'Which server takes the mail of this domain'],
        ['telnet 192.168.1.10 25', 'Is the SMTP service reachable'],
        ['telnet 192.168.1.10 110', 'Is the POP3 service reachable'],
      ],
      mistakes: ['Thinking that POP3 sends mail. It only fetches.', 'An MX record without an A record for its name.', 'Opening TCP 110 in the firewall and forgetting TCP 25, or the other way round.', 'Believing that the highest MX number wins. The lowest wins.'],
      quiz: [
        { q: 'Which protocol sends an e-mail from one server to another?', o: ['POP3', 'IMAP', 'SMTP', 'SNMP'], a: 2, e: 'SMTP (TCP 25) sends and passes on. POP3 and IMAP are only for reading.' },
        { q: 'A domain has the records "MX 10 mail1" and "MX 20 mail2". Which server is tried first?', o: ['mail1', 'mail2', 'Both at the same time', 'The one that answers DNS'], a: 0, e: 'The lowest preference is tried first.' },
        { q: 'You want to see the same mailbox on the phone and on the PC. Which protocol fits?', o: ['POP3', 'IMAP', 'SMTP', 'TFTP'], a: 1, e: 'With IMAP the mail stays on the server and all devices show the same.' },
      ],
      exercise: 'Do Lab 62. Then add a second MX record for cafe.local with the preference 5 that points to a wrong server name, and see what happens. Ticket 27 is about e-mail too.',
      labs: ['lab-62'],
    },
    {
      id: 'm8-ppp',
      title: 'Serial lines: HDLC, PPP, PAP and CHAP',
      en: `A **serial line** connects two routers directly, without a switch. On such a line there are no MAC addresses. Another protocol packs the frames.

| | HDLC (Cisco) | PPP |
|---|---|---|
| Default on Cisco serial ports | **yes** | no |
| Works with other makers | no (Cisco has its own form) | **yes**, open standard |
| Login | no | **PAP or CHAP** |
| Several lines as one | no | yes (multilink) |

**PPP has two parts**: **LCP** opens the line, tests it and does the login. **NCP** starts the protocols above it, for IPv4 it is **IPCP** (it can also give an address).

**PAP** sends name and password as readable text. **CHAP** never sends the password:
1. R1 sends a random number (*challenge*).
2. R2 calculates a hash from this number and the password and sends it back.
3. R1 calculates the same and compares. This is repeated during the connection.

**Set up CHAP**: on each router a user with the **hostname of the other one**, and the same password on both:
\`\`\`
R1(config)# username R2 password Serial123
R1(config)# interface s0/1/0
R1(config-if)# encapsulation ppp
R1(config-if)# ppp authentication chap
\`\`\`

**DCE and DTE**: one end of the cable gives the clock (DCE), in real life the provider. In a lab you type \`clock rate 64000\` there. \`show controllers s0/1/0\` tells which end you have.

**PPPoE** is PPP inside Ethernet frames: DSL and many fibre lines log in with it. It takes 8 bytes, so the MTU is **1492**.`,
      hi: `**Serial line** do routers ko seedha jodti hai, beech mein switch nahi hota.

- **HDLC**: Cisco ka default. Doosri company ke router ke saath nahi chalta, login bhi nahi.
- **PPP**: open standard, sabke saath chalta hai, aur **login** (PAP ya CHAP) de sakta hai.
- **PAP** password ko seedha text mein bhejta hai: mat use karo. **CHAP** password kabhi nahi bhejta, sirf uska hash.
- CHAP ke liye har router par **doosre router ke hostname** ka user banao, dono taraf **same password**.
- Ek taraf PPP aur doosri taraf HDLC ho, to line **up**, protocol **down**.
- **DCE** wala end clock deta hai (\`clock rate\`).
- **PPPoE** = Ethernet ke andar PPP. Ghar ke DSL/fibre mein user name aur password isi se jaata hai. MTU 1492.`,
      example: 'After a router was exchanged, "show ip interface brief" shows S0/1/0 up/down. The new router still uses HDLC, the other end PPP. "encapsulation ppp" repairs it.',
      diagram: `[R1] S0/1/0 ~~~~~~~~~~~~~~~~~~~ S0/1/0 [R2]
   DCE: clock rate               DTE
   1. challenge ------------------>
   <------------------ 2. hash (never the password)
   3. success ------------------->`,
      commands: [
        ['encapsulation ppp', 'PPP instead of HDLC (interface)'],
        ['ppp authentication chap', 'The other side must log in with CHAP'],
        ['username R2 password X', 'Name and password of the other router'],
        ['show interfaces s0/1/0', 'Encapsulation, LCP Open, line and protocol'],
        ['show controllers s0/1/0', 'DCE or DTE, clock rate'],
        ['debug ppp authentication', 'Why the login fails'],
      ],
      mistakes: ['The own hostname as user name instead of the name of the other router.', 'Different capital letters in hostname and user name.', 'PPP on one end only.', 'The clock rate on the DTE end.'],
      quiz: [
        { q: 'Which protocol is the default on Cisco serial interfaces?', o: ['PPP', 'HDLC', 'Frame Relay', 'Ethernet'], a: 1, e: 'Cisco HDLC. For routers of other makers you need PPP.' },
        { q: 'R1 has the hostname R1, the other router is called BRANCH. Which user does R1 need for CHAP?', o: ['username R1', 'username BRANCH', 'username chap', 'No user'], a: 1, e: 'The user has the hostname of the other router.' },
        { q: 'What does CHAP send over the line?', o: ['The password as text', 'The password with weak encryption', 'A hash of a random number and the password', 'A certificate'], a: 2, e: 'The password itself never crosses the line.' },
        { q: 'A serial interface is "up/down". What is a likely reason?', o: ['The cable is unplugged', 'The interface is shut down', 'Different encapsulation at the two ends', 'A wrong default route'], a: 2, e: 'The signal is there (up), but the two ends do not understand each other (down).' },
      ],
      exercise: 'Do Lab 70 (PPP with CHAP). Then change the password on one side and look at the interface. For PPPoE do Lab 73.',
      labs: ['lab-70', 'lab-73'],
    },
    {
      id: 'm8-recovery',
      title: 'Password recovery on routers and switches',
      en: `Nobody knows the password any more. Whoever stands **next to the device** can get in, and usually the configuration stays.

**The idea**: at the start the device reads the startup-config, and there is the password. Tell it once to **ignore** this file. You are in without a password, load the file by hand and set a new password.

**Router** (the configuration register decides):
1. Console cable, switch the power off and on, press **Break** in the first seconds. The prompt is \`rommon 1 >\`.
2. \`confreg 0x2142\` (ignore the startup-config), then \`reset\`.
3. Say **no** to the dialog, \`enable\` (no password).
4. \`copy startup-config running-config\`. Not the other way round!
5. \`enable secret NEW\`, and \`no shutdown\` on the ports that you need.
6. \`config-register 0x2102\` (normal start), \`copy running-config startup-config\`.

**Switch 2960/3560**: hold the **Mode** button while it starts. In the boot loader (\`switch:\`):
1. \`flash_init\`, then \`rename flash:config.text flash:config.old\`, then \`boot\`.
2. \`enable\`, \`rename flash:config.old flash:config.text\`, \`copy flash:config.text system:running-config\`.
3. New password, save.

| Register | Meaning |
|---|---|
| **0x2102** | normal: IOS from flash, read the startup-config |
| **0x2142** | the same, but ignore the startup-config |
| 0x2100 | stay in ROMMON |

**Protection**: lock the room. \`no service password-recovery\` closes this way, but then a forgotten password means: configuration lost.`,
      hi: `Password bhool gaye to router ke **paas jaakar** (console cable) andar aa sakte ho, aur config bachi rehti hai.

**Router:**
1. Power off/on, shuru ke seconds mein **Break** (PacketShala mein **Ctrl+C**) -> \`rommon 1 >\`
2. \`confreg 0x2142\` = startup-config mat padho, phir \`reset\`
3. Dialog ko **no**, phir \`enable\` (password nahi maangega)
4. \`copy startup-config running-config\` (ulta **mat** karna, warna config chali jayegi!)
5. \`enable secret NAYA\`, ports par \`no shutdown\`
6. \`config-register 0x2102\` aur save

**Switch:** start ke waqt **Mode** button dabao -> \`flash_init\` -> \`rename flash:config.text flash:config.old\` -> \`boot\`, phir naam wapas badlo aur config load karo.

**0x2102** = normal, **0x2142** = startup-config ignore. Isliye router ka kamra **lock** rakhna zaroori hai.`,
      example: 'A company buys a used router. Nobody knows the password. In five minutes with the console cable the new admin is in, and sees the old VPN keys of the seller. So: "write erase" before you sell a router.',
      commands: [
        ['confreg 0x2142', 'ROMMON: ignore the startup-config at the next start'],
        ['reset', 'ROMMON: start again'],
        ['copy startup-config running-config', 'Bring the old configuration back'],
        ['config-register 0x2102', 'Normal start again (global configuration)'],
        ['show version', 'The last line shows the register'],
        ['no service password-recovery', 'Closes this way'],
      ],
      mistakes: ['"copy running-config startup-config" in step 4: the empty configuration overwrites the old one.', 'The register stays at 0x2142: after each start the router is empty.', 'Forgetting "no shutdown" after loading the configuration.', 'Trying it over SSH: it works only at the console.'],
      quiz: [
        { q: 'Which configuration register makes a router ignore its startup-config?', o: ['0x2102', '0x2142', '0x2100', '0xFFFF'], a: 1, e: '0x2142. The normal value is 0x2102.' },
        { q: 'You are in the empty router after "confreg 0x2142". What do you type next?', o: ['copy running-config startup-config', 'copy startup-config running-config', 'write erase', 'reload'], a: 1, e: 'Load the old configuration into the running one. The other direction destroys it.' },
        { q: 'How is the boot loader of a Catalyst 2960 reached?', o: ['Ctrl+Z', 'Hold the Mode button while it starts', 'enable secret', 'With Telnet'], a: 1, e: 'The Mode button on the front. The prompt is "switch:".' },
      ],
      exercise: 'Do Lab 71. Then try the same with a switch: Physical tab, power off and on, Ctrl+C in the CLI.',
      labs: ['lab-71'],
    },
    {
      id: 'm8-framerelay',
      title: 'Frame Relay: DLCI, LMI and inverse ARP',
      en: `Frame Relay is an **old WAN technology**. It is not in the CCNA exam any more, but older books, companies and other exams still use it. Its ideas (many virtual lines over one real line) live on in MPLS and SD-WAN.

- One router needs only **one serial line** to the provider. Inside it there are several **virtual circuits (PVC)**, one for each other office.
- A PVC is known by its **DLCI**, a number from 16 to 1007. It is **local**: R1 may use 102 for the way to R2, and R2 uses 201 for the way back.
- **LMI** is the talk between router and provider switch: "Which PVCs do I have, and are they active?" Types: cisco, ansi, q933a.
- **Inverse ARP** asks over a PVC: "What is your IP address?" So the router knows which address is behind which DLCI. By hand: \`frame-relay map ip 10.0.0.2 102 broadcast\`.

**Topologies**: *hub and spoke* (all offices to the head office, cheap), *full mesh* (each with each, expensive), *partial mesh*.

**The split-horizon problem**: a routing update is not sent out of the port where it came from. With one interface for all branches R2 never hears of R3. The solution is a **point-to-point sub-interface** for each PVC, each with its own small subnet:
\`\`\`
interface s0/1/0
 encapsulation frame-relay
interface s0/1/0.102 point-to-point
 ip address 10.0.12.1 255.255.255.252
 frame-relay interface-dlci 102
\`\`\`

| PVC STATUS | Meaning |
|---|---|
| **ACTIVE** | both ends work |
| INACTIVE | your side works, the other end does not |
| DELETED | the provider does not know this DLCI |`,
      hi: `**Frame Relay** purani WAN technology hai. CCNA exam mein ab nahi hai, par purani kitaabon aur companies mein milti hai.

- Router ko provider tak **ek hi serial line** chahiye. Uske andar kai **virtual circuits (PVC)** hote hain, har office ke liye ek.
- Har PVC ka number **DLCI** hai, aur woh sirf **apni taraf** ka number hai (local). R1 ka 102 aur R2 ka 201 ek hi PVC ho sakta hai.
- **LMI** = router aur provider ki baatcheet: "kaunse PVC hain, active hain ya nahi?"
- **Inverse ARP** = "is DLCI ke peeche kaunsa IP hai?"
- **Split horizon problem**: ek interface par sab branches hon to R2 ko R3 ka route nahi milta. Hal: har PVC ke liye **point-to-point sub-interface**, apna /30 subnet.
- **ACTIVE** = sab theek, **INACTIVE** = doosri taraf problem, **DELETED** = provider ko yeh DLCI pata nahi.`,
      example: 'A bank had 200 branches. With leased lines the head office would need 200 serial ports. With Frame Relay it was one line with 200 DLCIs.',
      diagram: `                 (  provider  )
[HQ] S0/1/0 ====(  102 -> 201  )---- [Branch 1]  DLCI 201
  .102 .103     (  103 -> 301  )---- [Branch 2]  DLCI 301`,
      commands: [
        ['encapsulation frame-relay', 'On the serial interface'],
        ['frame-relay interface-dlci 102', 'On the sub-interface'],
        ['frame-relay map ip 10.0.0.2 102 broadcast', 'Address and DLCI by hand'],
        ['show frame-relay pvc', 'Status of the virtual circuits'],
        ['show frame-relay map', 'Which address is behind which DLCI'],
        ['show frame-relay lmi', 'Talk with the provider'],
      ],
      mistakes: ['Using the DLCI of the other side.', 'Forgetting "broadcast" in a map: routing protocols do not work.', 'Two ends with different LMI types: the line protocol stays down.', 'Thinking that a DLCI is unique in the whole network.'],
      quiz: [
        { q: 'What does a DLCI identify?', o: ['A router in the whole network', 'A virtual circuit, only on the local line', 'A VLAN', 'An IP subnet'], a: 1, e: 'The DLCI has only local meaning, between the router and its provider switch.' },
        { q: '"show frame-relay pvc" says DELETED. What does it mean?', o: ['The other router is switched off', 'The provider does not know this DLCI', 'The interface is shut down', 'The IP address is wrong'], a: 1, e: 'LMI does not list the number. INACTIVE would mean that the other end is down.' },
        { q: 'Why do point-to-point sub-interfaces help distance-vector protocols in a hub-and-spoke network?', o: ['They are faster', 'Each spoke is on its own interface, so split horizon does not block the updates', 'They switch LMI off', 'They need no IP address'], a: 1, e: 'An update from one sub-interface may go out of another one.' },
      ],
      exercise: 'Do Lab 72. Then take the PVC 103 away in the Config tab of the cloud and look at "show frame-relay pvc" on R1 and R3.',
      labs: ['lab-72'],
    },
    {
      id: 'm8-firewalls',
      title: 'Firewalls in practice: zones on a router, Cisco ASA',
      en: `An access list looks at **single packets**. A **stateful firewall** remembers connections: the answer to a question from inside may come back, everything else from outside may not.

**Zone-based firewall (ZPF)** on a router, in five steps:
1. **Zones**: \`zone security INSIDE\`, \`zone security OUTSIDE\`
2. **What?** \`class-map type inspect match-any WEB\` with \`match protocol http\`
3. **What to do?** \`policy-map type inspect P\`: **inspect** (remember it, let the answer back), **pass** (only this direction) or **drop**
4. **From where to where?** \`zone-pair security IN-OUT source INSIDE destination OUTSIDE\` with \`service-policy type inspect P\`
5. **Ports**: \`zone-member security INSIDE\`

Without a zone pair nothing passes between two zones. A port in no zone cannot talk to a port in a zone. The router itself is the zone **self**.

**Cisco ASA**: a firewall with its own commands. Each interface has a **name** and a **security level**:

| Interface | Level |
|---|---|
| inside | **100** (most trust) |
| dmz | 50 |
| outside | **0** (no trust) |

- From a **higher to a lower** level: allowed. From lower to higher: only with an **access list**.
- NAT belongs to an **object**: \`object network LAN\`, \`subnet ...\`, \`nat (inside,outside) dynamic interface\`.
- Access lists use **subnet masks** (no wildcards) and the **real** address of a server, not the public one.
- Ping answers come back only with \`inspect icmp\`.
- \`route outside 0 0 203.0.113.1\` is the default route.`,
      hi: `**Access list** har packet ko akela dekhti hai. **Stateful firewall** connection yaad rakhta hai: andar se gaye sawaal ka jawab wapas aa sakta hai, baaki bahar se kuch nahi.

**Zone-based firewall (router par), 5 steps:** zones banao -> class-map (kaunsa traffic) -> policy-map (**inspect** / pass / drop) -> zone-pair (kahan se kahan) -> interface ko zone mein daalo. Zone-pair nahi to traffic nahi.

**Cisco ASA:** har interface ka **naam** aur **security level**: inside 100, dmz 50, outside 0.
- Bade level se chhote level: allowed. Ulta: sirf **access-list** se.
- NAT **object** ke andar likhte hain.
- Access-list mein **subnet mask** (wildcard nahi) aur server ka **asli (andar wala) IP**.
- Ping ka jawab chahiye to \`inspect icmp\`.
- Router wale commands (\`ip route\`, \`ip nat\`) ASA mein nahi chalte.`,
      example: 'An ASA is new. Web pages work, but "ping 8.8.8.8" from a PC gets no answer. Nothing is broken: the ASA does not remember pings until "inspect icmp" is in the global policy.',
      diagram: `PC -- inside 100 [ ASA ] outside 0 -- Internet
                   |
                 dmz 50 -- web server`,
      commands: [
        ['show zone security', 'Router: zones and their ports'],
        ['show policy-map type inspect zone-pair', 'Router: packets of every class'],
        ['nameif inside', 'ASA: name of the interface, sets the level'],
        ['show nameif', 'ASA: names and levels'],
        ['show nat', 'ASA: NAT rules and their counters'],
        ['show xlate', 'ASA: translations in use'],
        ['show access-list', 'ASA: lines with hit counters'],
      ],
      mistakes: ['"pass" instead of "inspect": the answer is dropped.', 'An ASA interface without "nameif".', 'Wildcard masks in an ASA access list.', 'The public address of the server in the access list (that was right before version 8.3).'],
      quiz: [
        { q: 'Which action of a zone-based firewall lets the answers back automatically?', o: ['pass', 'permit', 'inspect', 'log'], a: 2, e: '"inspect" makes an entry for the connection.' },
        { q: 'An ASA has inside (100), dmz (50) and outside (0). Which traffic is allowed without an access list?', o: ['outside to dmz', 'dmz to inside', 'inside to dmz', 'outside to inside'], a: 2, e: 'Only from a higher to a lower level.' },
        { q: 'A router port belongs to no zone, the other port to the zone INSIDE. What happens to traffic between them?', o: ['It is allowed', 'It is dropped', 'It is inspected', 'Only ping works'], a: 1, e: 'Between a zone and a port without a zone nothing passes.' },
      ],
      exercise: 'Do Lab 75 (zones) and Lab 76 (ASA). Compare: which one needs fewer lines for the same rule?',
      labs: ['lab-75', 'lab-76'],
    },
  ],
};
