import type { Module } from '../types';

export const m3: Module = {
  id: 'm3',
  num: 3,
  title: 'IP Connectivity',
  weight: '25%',
  intro: 'How routers decide where to send packets: the routing table, static and default routes, floating statics, OSPFv2 single-area, RIP, EIGRP, the idea of redistribution, first-hop redundancy and longest-prefix match.',
  topics: [
    {
      id: 'm3-rtable',
      title: 'The routing table',
      en: `\`show ip route\` lists every network the router knows. Each line contains:

\`O    10.1.3.0/24 [110/2] via 10.0.12.2, 00:01:12, GigabitEthernet0/1\`

- **Code**: C connected, L local (/32 of the interface), S static, S* default static, O OSPF, O IA inter-area, O*E2 external default, D EIGRP, R RIP.
- **Prefix/length**: destination network.
- **[AD/metric]**: Administrative Distance (trust of the source) / metric (cost within the protocol).
- **via** next-hop IP, and the **exit interface**.
- **Gateway of last resort**: the default route, if any.

**Administrative distance** (lower is preferred): connected 0, static 1, eBGP 20, EIGRP 90, OSPF 110, RIP 120, external EIGRP 170, iBGP 200, unusable 255.

Route selection order: 1) **longest prefix match**, 2) lowest **AD** between sources for the same prefix, 3) lowest **metric** within a protocol (equal metrics -> ECMP load sharing).`,
      hi: `\`show ip route\` router ki "map" hai. Har line mein: **code** (C, L, S, O), **network/prefix**, **[AD/metric]**, **next hop** aur **exit interface**.

**AD (Administrative Distance)** = route source par kitna bharosa: connected 0, static 1, OSPF 110, RIP 120. Kam AD better.

Route chunne ka order: 1) **longest prefix match**, 2) kam AD, 3) kam metric.`,
      example: 'R1 learns 10.1.3.0/24 from OSPF [110/3] and has a static route to the same prefix [1/0]: only the static route is installed (lower AD).',
      commands: [
        ['show ip route', 'Full routing table'],
        ['show ip route static', 'Only static routes'],
        ['show ip route ospf', 'Only OSPF-learned routes'],
      ],
      mistakes: ['Confusing AD (between protocols) with metric (inside a protocol).', 'Thinking "L" routes are separate networks - they are the router\'s own /32 addresses.', 'Forgetting that a route whose exit interface is down is removed.'],
      quiz: [
        { q: 'What is the default administrative distance of OSPF?', o: ['90', '100', '110', '120'], a: 2, e: 'OSPF = 110.' },
        { q: 'Which route code identifies a directly connected network?', o: ['S', 'L', 'C', 'O'], a: 2, e: 'C = connected; L = local host route.' },
        { q: 'In "[110/20]", what is 20?', o: ['Administrative distance', 'Metric (cost)', 'Hop count', 'Age'], a: 1, e: 'The second number is the metric.' },
      ],
      exercise: 'Open any lab with routers, run "show ip route" and explain every line (code, prefix, AD/metric, next hop).',
    },
    {
      id: 'm3-static',
      title: 'Static routing',
      en: `A **static route** is typed manually:
\`\`\`
ip route <network> <mask> <next-hop-ip | exit-interface> [AD]
ip route 192.168.3.0 255.255.255.0 10.0.23.3
\`\`\`
- **Next-hop** form: recursive lookup; most common on Ethernet.
- **Directly attached (exit interface)**: good for point-to-point serial; on Ethernet the router must ARP for every destination (proxy ARP).
- **Fully specified**: \`ip route 192.168.3.0 255.255.255.0 g0/1 10.0.23.3\`.

Pros: no CPU/bandwidth overhead, predictable, secure. Cons: does not adapt to failures, hard to scale.

**Remember the return path!** Every router on the path needs a route to the destination *and* the source network must be reachable back.`,
      hi: `**Static route** manually likha jaata hai: \`ip route <network> <mask> <next-hop>\`.

Fayde: simple, secure, CPU kam. Nuksaan: link fail hone par apne aap change nahi hota, bade network mein mushkil.

**Return path bhoolna mat!** Ping ke liye dono taraf routes chahiye.`,
      example: 'PC1 (LAN1 192.168.1.0/24) - R1 - R2 - PC2 (LAN2 192.168.2.0/24). R1 needs "ip route 192.168.2.0 255.255.255.0 10.0.12.2"; R2 needs "ip route 192.168.1.0 255.255.255.0 10.0.12.1".',
      diagram: `LAN1 --[R1] .1  10.0.12.0/30  .2 [R2]-- LAN2
ip route LAN2 via .2        ip route LAN1 via .1`,
      commands: [
        ['ip route 192.168.2.0 255.255.255.0 10.0.12.2', 'Static route via next hop'],
        ['no ip route 192.168.2.0 255.255.255.0 10.0.12.2', 'Remove it'],
        ['show ip route static', 'Verify'],
      ],
      mistakes: ['Configuring only one direction.', 'Using a host address instead of the network address.', 'Wrong mask (e.g. 255.255.0.0 instead of 255.255.255.0).', 'Next hop that is not on a connected subnet (route not installed / recursive failure).'],
      quiz: [
        { q: 'R1 has a static route to LAN2, but pings from LAN1 to LAN2 fail. R2 has no routes configured. What is missing?', o: ['A default route on R1', 'A return route on R2 to LAN1', 'OSPF', 'NAT'], a: 1, e: 'Replies need a route back.' },
        { q: 'What is the default AD of a static route?', o: ['0', '1', '5', '110'], a: 1, e: 'Static routes have AD 1.' },
      ],
      exercise: 'Do Lab 17. Then remove the static route on R2 only and use traceroute to see where packets stop.',
      labs: ['lab-17'],
    },
    {
      id: 'm3-default',
      title: 'Default routing',
      en: `A **default route** matches **any destination** (\`0.0.0.0/0\`). It is used when no more specific route exists - typically pointing to the ISP.

\`\`\`
ip route 0.0.0.0 0.0.0.0 203.0.113.1
\`\`\`
It appears as **S\\*** and sets the **Gateway of last resort**.

- On hosts the equivalent is the **default gateway**. On a Layer 2 switch (no routing) use \`ip default-gateway\` for management traffic.
- In OSPF, the edge router can advertise its default route to others with \`default-information originate\`.
- **Stub networks** (one way out) are ideal for default routes.`,
      hi: `**Default route** (\`0.0.0.0 0.0.0.0\`) har destination se match karta hai - jab koi aur specific route na ho. Aam taur par ISP ki taraf.

Routing table mein **S\\*** aur "Gateway of last resort" dikhta hai. L2 switch par \`ip default-gateway\` use hota hai. OSPF mein \`default-information originate\` se baaki routers ko default route milta hai.`,
      example: 'Branch router with one link to HQ: instead of 20 static routes, one "ip route 0.0.0.0 0.0.0.0 s0/1/0".',
      commands: [
        ['ip route 0.0.0.0 0.0.0.0 203.0.113.1', 'Default static route'],
        ['ip default-gateway 192.168.1.1', 'L2 switch management gateway'],
        ['default-information originate', 'Advertise the default into OSPF'],
      ],
      mistakes: ['Using "ip default-gateway" on a router with ip routing enabled (ignored).', 'Two routers pointing default routes at each other (routing loop).', 'Forgetting the ISP side needs a route back (or NAT).'],
      quiz: [
        { q: 'Which route is a default route?', o: ['0.0.0.0/0', '255.255.255.255/32', '127.0.0.0/8', '0.0.0.0/32'], a: 0, e: 'Prefix length 0 matches everything.' },
        { q: 'Which command lets a Layer 2 switch reach remote management stations?', o: ['ip route 0.0.0.0 0.0.0.0', 'ip default-gateway', 'ip routing', 'default-information originate'], a: 1, e: 'L2 switches use ip default-gateway.' },
      ],
      exercise: 'Do Lab 18 and look at the "Gateway of last resort" line before and after adding the default route.',
      labs: ['lab-18'],
    },
    {
      id: 'm3-floating',
      title: 'Floating static routes',
      en: `A **floating static route** is a **backup** static route with a **higher AD** than the primary route, so it stays out of the routing table until the primary disappears.

\`\`\`
ip route 0.0.0.0 0.0.0.0 203.0.113.1          ! primary ISP (AD 1)
ip route 0.0.0.0 0.0.0.0 198.51.100.1 5       ! backup ISP (AD 5) - floats
\`\`\`
If the primary next hop's interface goes **down**, the primary is removed and the floating route is installed. To back up an **OSPF** route (AD 110) the floating static needs AD > 110, e.g. 115.

Note: a static route only disappears if its **exit interface goes down** (or the next hop becomes unresolvable). For failures further away the route follows a probe:

\`\`\`
ip sla 1
 icmp-echo 8.8.8.8 source-interface g0/1
 frequency 5
ip sla schedule 1 life forever start-time now
track 1 ip sla 1 reachability
ip route 0.0.0.0 0.0.0.0 203.0.113.1 track 1
\`\`\`
(Give the probe a way of its own: \`ip route 8.8.8.8 255.255.255.255 203.0.113.1\`.) Look with \`show track\` and \`show ip sla statistics\`.`,
      hi: `**Floating static route** ek **backup** route hai jiska **AD zyada** hota hai (jaise 5), isliye primary ke rehte table mein nahi aata. Primary ka interface down hote hi backup aa jaata hai.

OSPF route (110) ka backup banana ho to AD 110 se zyada rakho (jaise 115).`,
      example: 'Office with two ISPs: shut the primary ISP interface and "show ip route" shows the default via the backup ISP with [5/0].',
      commands: [
        ['ip route 0.0.0.0 0.0.0.0 198.51.100.1 5', 'Backup default route with AD 5'],
        ['show ip route', 'Only the best route is installed'],
      ],
      mistakes: ['Giving the backup the same AD (ECMP instead of backup).', 'Backup AD lower than the dynamic protocol it should back up.', 'Expecting failover when the failure is beyond the directly connected link.'],
      quiz: [
        { q: 'A router learns 10.0.0.0/8 via OSPF. Which static route acts as a floating backup?', o: ['ip route 10.0.0.0 255.0.0.0 192.0.2.1', 'ip route 10.0.0.0 255.0.0.0 192.0.2.1 100', 'ip route 10.0.0.0 255.0.0.0 192.0.2.1 120', 'ip route 10.0.0.0 255.0.0.0 192.0.2.1 1'], a: 2, e: 'AD must be greater than 110.' },
      ],
      exercise: 'Open Office Network Labs > Multiple ISP Failover. Shut the primary WAN interface and verify the backup route takes over.',
    },
    {
      id: 'm3-ospf',
      title: 'OSPF fundamentals',
      en: `**OSPF (Open Shortest Path First)** is an open-standard **link-state** routing protocol.

- Every router floods **LSAs** describing its links; all routers in an area build the same **LSDB** and run **Dijkstra SPF** to compute the shortest paths.
- **Metric = cost** = reference bandwidth / interface bandwidth (default reference 100 Mbps: FastEthernet 1, GigabitEthernet 1, Serial T1 64). Use \`auto-cost reference-bandwidth 10000\` in modern networks.
- AD **110**. Uses **IP protocol 89** and multicast **224.0.0.5** (all OSPF routers) / **224.0.0.6** (DR/BDR).
- Hierarchical **areas**; area 0 is the **backbone**. ABRs connect areas; ASBRs inject external routes.
- **Router ID**: manual \`router-id\` > highest loopback IP > highest active interface IP.

Basic configuration:
\`\`\`
router ospf 1
 router-id 1.1.1.1
 network 10.0.12.0 0.0.0.3 area 0
 network 192.168.1.0 0.0.0.255 area 0
 passive-interface g0/0
\`\`\`
The \`network\` command uses a **wildcard mask** and enables OSPF on matching interfaces (it does not advertise a "network" by itself). Interface alternative: \`ip ospf 1 area 0\`.`,
      hi: `**OSPF** open-standard **link-state** routing protocol hai. Har router apne links ki jaankari (LSA) bhejta hai, sab ek jaisa database banate hain aur **Dijkstra SPF** se shortest path nikaalte hain.

- Metric = **cost** (100 Mbps / bandwidth). AD = **110**.
- Area 0 = backbone.
- Router ID: manual > loopback > highest interface IP.

\`network\` command mein **wildcard mask** lagta hai, aur woh matching interfaces par OSPF chalu karta hai. LAN ports par \`passive-interface\` lagao (hello nahi jaayenge, network phir bhi advertise hoga).`,
      example: 'Three routers in a triangle all run "router ospf 1" with their links in area 0. Each learns the other LANs as "O" routes. When a link fails, SPF recalculates and traffic uses the remaining path.',
      diagram: `      [R1]
  .1 /    \\ .1
    /      \\
 [R2]------[R3]
   LAN2     LAN3`,
      commands: [
        ['router ospf 1', 'Start OSPF process 1'],
        ['network 10.0.0.0 0.255.255.255 area 0', 'Enable OSPF on interfaces in 10.0.0.0/8'],
        ['passive-interface g0/0', 'No hellos on the LAN'],
        ['show ip ospf neighbor', 'Neighbours and their state (FULL)'],
        ['show ip route ospf', 'Only OSPF routes'],
        ['show ip protocols', 'Router ID, networks, passive interfaces'],
      ],
      mistakes: ['Using a subnet mask instead of a wildcard in "network".', 'Making the LAN interface passive but forgetting to include its network statement.', 'Different areas on each side of a link.', 'Duplicate router IDs.'],
      quiz: [
        { q: 'What type of routing protocol is OSPF?', o: ['Distance vector', 'Link state', 'Path vector', 'Hybrid'], a: 1, e: 'OSPF is link-state using SPF.' },
        { q: 'Which wildcard mask matches exactly the /30 network 10.0.12.0?', o: ['255.255.255.252', '0.0.0.3', '0.0.0.4', '0.0.0.255'], a: 1, e: '/30 = 255.255.255.252 -> wildcard 0.0.0.3.' },
        { q: 'How is the OSPF router ID chosen if no router-id is configured and no loopbacks exist?', o: ['Lowest physical IP', 'Highest active physical interface IP', 'Random', 'MAC address'], a: 1, e: 'Highest IP of an active interface.' },
      ],
      exercise: 'Do Lab 19, then add a loopback to R1 and run "clear ip ospf process" to see the router ID change.',
      labs: ['lab-19', 'lab-27'],
    },
    {
      id: 'm3-ospf-single',
      title: 'Single-area OSPF: neighbours, DR/BDR',
      en: `**Neighbour adjacency requirements** (must match): same **subnet and mask**, same **area**, same **hello/dead timers** (default 10/40 s on Ethernet), same authentication, same MTU, unique router IDs, interface not passive, and the stub flags must match.

Neighbour states: Down -> Init -> **2-Way** -> ExStart -> Exchange -> Loading -> **Full**.

On **broadcast (Ethernet) networks** OSPF elects a **DR** and **BDR** to reduce flooding:
- Highest **OSPF priority** wins (default 1, 0 = never DR), then highest router ID.
- The election is **non-preemptive**: a better router joining later does not take over until the DR fails or the process is reset.
- DROthers become Full with the DR/BDR and stay 2-Way with each other (normal!).

Point-to-point links (serial, or \`ip ospf network point-to-point\`) have no DR/BDR.`,
      hi: `OSPF neighbour banne ke liye match hona chahiye: **same subnet/mask, same area, same hello/dead timers**, unique router ID, interface passive na ho.

States: Down -> Init -> 2-Way -> ExStart -> Exchange -> Loading -> **Full**.

Ethernet par **DR/BDR** election hota hai: sabse zyada **priority** (default 1, 0 = kabhi DR nahi), phir sabse zyada router ID. Election **preemptive nahi** hai. DROther-DROther ke beech 2-Way normal hai.`,
      example: 'R2 shows no neighbour to R3. "show ip ospf interface" reveals hello 5 on R3 vs 10 on R2 -> fix the timer.',
      commands: [
        ['ip ospf priority 100', 'Influence DR election (interface)'],
        ['ip ospf hello-interval 10', 'Hello timer (must match)'],
        ['show ip ospf neighbor', 'State and role (DR/BDR/DROTHER)'],
        ['show ip ospf interface brief', 'Area, cost, state per interface'],
        ['clear ip ospf process', 'Restart OSPF (new RID / DR election)'],
      ],
      mistakes: ['Expecting a new higher-priority router to become DR immediately.', 'Mismatched hello/dead intervals.', 'Making a transit interface passive (no neighbours).'],
      quiz: [
        { q: 'Which parameters must match for two OSPF routers to become neighbours? (Choose two)', o: ['Router ID', 'Area ID', 'Hello and dead intervals', 'Process ID', 'OSPF priority'], a: [1, 2], e: 'Area and timers must match; process IDs are local; RIDs must differ.' },
        { q: 'An interface has OSPF priority 0. What does this mean?', o: ['It will always be DR', 'It can never be DR or BDR', 'OSPF is disabled', 'It is passive'], a: 1, e: 'Priority 0 = ineligible.' },
        { q: 'What is the normal final state between two DROTHER routers on the same LAN?', o: ['Full', '2-Way', 'ExStart', 'Init'], a: 1, e: 'DROthers only form full adjacencies with the DR/BDR.' },
      ],
      exercise: 'Open Troubleshooting > "OSPF neighbours missing" and find the mismatch.',
      labs: ['lab-27', 'lab-30'],
    },
    {
      id: 'm3-rip',
      title: 'RIP (Routing Information Protocol)',
      en: `**RIP** is the oldest common **distance-vector** routing protocol. It is not in the current CCNA 200-301 exam topics, but many courses still teach it because it shows clearly how distance-vector routing works.

- **Metric = hop count** (number of routers to cross). Maximum **15**; **16 = unreachable**. So RIP only suits small networks.
- Every **30 s** a router sends its **whole routing table** to its neighbours. Timers: invalid 180 s, hold-down 180 s, flush 240 s.
- AD **120** (OSPF 110 and EIGRP 90 win over it). Uses **UDP port 520**.
- **RIPv1** is classful: updates carry no subnet mask and go to broadcast 255.255.255.255. **RIPv2** is classless: it sends the mask, uses multicast **224.0.0.9** and supports authentication. Always use \`version 2\`.
- Without a \`version\` command a router sends v1 and accepts v1 and v2. With \`version 2\` it only sends and accepts v2.
- The \`network\` command takes a **classful network with no mask**: \`network 10.0.0.0\` turns RIP on for every interface in 10.x.x.x.
- **Auto-summary** sends a whole class A/B/C network at a major network boundary. It breaks **discontiguous** networks (the same major network on two sides of another network), so use \`no auto-summary\`.
- Loop prevention: **split horizon** (a route is not sent back out of the interface it was learned on), route poisoning (metric 16) and hold-down timers.

Configuration:
\`\`\`
router rip
 version 2
 no auto-summary
 network 192.168.10.0
 network 10.0.0.0
 passive-interface g0/0
\`\`\``,
      hi: `**RIP** sabse purana **distance-vector** routing protocol hai. Naye CCNA 200-301 syllabus mein nahi hai, lekin distance-vector samajhne ke liye bahut institute ise padhate hain.

- **Metric = hop count** (kitne router paar karne hain). Maximum **15**, **16 = unreachable**. Isliye sirf chhote network ke liye.
- Har **30 second** mein router apni **poori routing table** neighbours ko bhejta hai.
- AD **120**, UDP port **520**.
- **RIPv1** classful hai (mask nahi bhejta, broadcast karta hai). **RIPv2** mask bhejta hai, multicast **224.0.0.9**. Hamesha \`version 2\` lagao.
- \`network\` command mein **classful network, bina mask**: \`network 10.0.0.0\`.
- **Auto-summary** discontiguous network ko tod deta hai, isliye \`no auto-summary\` lagao.
- Loop rokne ke liye **split horizon**: jis interface se route seekha, usi par wapas nahi bhejta.`,
      example: 'R1, R2 and R3 are in a chain. After "router rip / version 2 / no auto-summary" and the right network statements on each, R1 shows "R 192.168.30.0/24 [120/2] via 10.0.12.2": 120 is the AD, 2 is the hop count (R2 and R3).',
      diagram: `LAN1 --[R1]--10.0.12.0/30--[R2]--10.0.23.0/30--[R3]-- LAN3
        hop 1 to R2's networks     hop 2 to LAN3`,
      commands: [
        ['router rip', 'Start RIP'],
        ['version 2', 'Use RIPv2 (sends the subnet mask)'],
        ['no auto-summary', 'Do not summarise at major network boundaries'],
        ['network 10.0.0.0', 'Turn RIP on for interfaces in this classful network'],
        ['passive-interface g0/0', 'No updates out of the LAN port (the LAN is still advertised)'],
        ['default-information originate', 'Send a default route to the other RIP routers'],
        ['show ip route rip', 'Only the R routes'],
        ['show ip rip database', 'Everything RIP knows'],
        ['show ip protocols', 'Version, timers, networks, passive interfaces'],
      ],
      mistakes: [
        'Typing a subnet or a wildcard in "network" - RIP takes only the classful network (network 10.0.0.0).',
        '"version 2" on one router only: it ignores the v1 updates of the other one.',
        'Leaving auto-summary on with a discontiguous network, so routers get a summary that points the wrong way.',
        'Making the router-to-router link passive: updates stop going out of it.',
        'Expecting RIP to reach a network 16 hops away.',
      ],
      quiz: [
        { q: 'What is the metric of RIP?', o: ['Bandwidth', 'Delay', 'Hop count', 'Cost'], a: 2, e: 'RIP counts routers (hops); 15 is the maximum.' },
        { q: 'Which hop count means "unreachable" in RIP?', o: ['15', '16', '255', '0'], a: 1, e: '16 = infinity in RIP.' },
        { q: 'Which statements are true for RIPv2 but not RIPv1? (Choose two)', o: ['It sends the subnet mask in updates', 'It uses multicast 224.0.0.9', 'Its metric is hop count', 'Its AD is 120'], a: [0, 1], e: 'Both versions use hop count and AD 120; v2 is classless and multicasts.' },
        { q: 'What is the AD of RIP?', o: ['90', '110', '120', '170'], a: 2, e: 'EIGRP 90, OSPF 110, RIP 120.' },
        { q: 'A network admin types "network 10.1.1.0" under router rip. What does the router store?', o: ['network 10.1.1.0', 'network 10.0.0.0', 'network 10.1.0.0', 'An error'], a: 1, e: 'RIP network statements are classful; 10.x is class A.' },
      ],
      exercise: 'Do the RIPv2 lab. Then remove "version 2" from R3 only and watch which routers lose routes (show ip route rip, show ip protocols).',
      labs: ['lab-36'],
    },
    {
      id: 'm3-eigrp',
      title: 'EIGRP',
      en: `**EIGRP (Enhanced Interior Gateway Routing Protocol)** is an **advanced distance-vector** protocol made by Cisco (published as informational RFC 7868 in 2016). It is not in the current CCNA 200-301 exam topics, but it is very common in Cisco networks and courses.

- Algorithm: **DUAL**. It keeps a backup path ready, so it converges very fast.
- AD **90** for internal routes, **170** for external (redistributed) routes (\`D EX\`).
- IP protocol **88**, multicast **224.0.0.10**. Hellos every **5 s**, hold time **15 s** on LANs. Only changes are sent, not the whole table.
- Neighbours need: the **same AS number**, the same **K values**, the same subnet, matching authentication, and the interface must not be passive.
- **Metric** (default) = 256 x (10^7 / slowest bandwidth in kbps + total delay in microseconds / 10). Bandwidth and delay; change the delay with \`delay\` on an interface.
- **Feasible distance (FD)**: this router's best metric to a network. **Reported distance (RD)**: the neighbour's own metric to it.
- **Successor** = the best path (in the routing table). **Feasible successor** = a backup path whose **RD is lower than the FD** (the feasibility condition, which guarantees no loop).
- \`variance\` allows unequal-cost load balancing over feasible successors.
- \`network\` takes a **wildcard mask**. Auto-summary is off by default since IOS 15.

Configuration:
\`\`\`
router eigrp 100
 no auto-summary
 network 192.168.10.0 0.0.0.255
 network 10.0.12.0 0.0.0.3
 passive-interface g0/0
\`\`\``,
      hi: `**EIGRP** Cisco ka **advanced distance-vector** protocol hai. Naye CCNA 200-301 syllabus mein nahi hai, lekin Cisco networks aur classes mein bahut chalta hai.

- Algorithm **DUAL**: backup path pehle se ready rakhta hai, isliye bahut jaldi converge hota hai.
- AD **90** (internal), **170** (external).
- Neighbour ke liye **same AS number**, same K values, same subnet zaroori hai.
- Metric = bandwidth + delay.
- **Successor** = best path. **Feasible successor** = backup path, jiska **RD < FD** ho.
- \`network\` mein **wildcard mask** lagta hai.`,
      example: 'R1 reaches LAN3 through R2 (metric 3328) and through R4 (metric 5000, RD 2816). 2816 < 3328, so the R4 path is a feasible successor: if R2 fails, R1 switches at once without asking anyone.',
      diagram: `        [R2]
       /    \\
LAN1-[R1]    [R3]-LAN3
       \\    /
        [R4]
successor via R2, feasible successor via R4`,
      commands: [
        ['router eigrp 100', 'Start EIGRP in AS 100 (must match on neighbours)'],
        ['network 10.0.12.0 0.0.0.3', 'Enable EIGRP on interfaces in this range (wildcard)'],
        ['passive-interface g0/0', 'No hellos on the LAN'],
        ['eigrp router-id 1.1.1.1', 'Set the router ID'],
        ['variance 2', 'Load-balance over feasible successors up to 2x the best metric'],
        ['show ip eigrp neighbors', 'Neighbours'],
        ['show ip eigrp topology', 'Successors, feasible successors, FD and RD'],
        ['show ip route eigrp', 'Only the D routes'],
      ],
      mistakes: [
        'Different AS numbers on the two routers - no neighbours.',
        'Using a subnet mask instead of a wildcard in "network".',
        'Thinking the AS number is local like the OSPF process ID - in EIGRP it must match.',
        'Expecting a backup path whose RD is higher than the FD to be a feasible successor.',
      ],
      quiz: [
        { q: 'What is the AD of an internal EIGRP route?', o: ['90', '110', '120', '170'], a: 0, e: 'Internal EIGRP = 90, external = 170.' },
        { q: 'Which must match for two EIGRP routers to become neighbours? (Choose two)', o: ['AS number', 'Router ID', 'K values', 'Hostname'], a: [0, 2], e: 'AS number and K values must match; router IDs must differ.' },
        { q: 'When is a path a feasible successor?', o: ['When its RD is lower than the FD of the successor', 'When its metric equals the FD', 'When it has fewer hops', 'When its AD is lower'], a: 0, e: 'That is the feasibility condition.' },
        { q: 'Which values does the default EIGRP metric use?', o: ['Hop count', 'Bandwidth and delay', 'Cost only', 'Load and reliability'], a: 1, e: 'K1 and K3 are 1 by default: bandwidth and delay.' },
      ],
      exercise: 'Do the EIGRP lab, then add a slower path (raise "delay" on one interface) and find the successor and feasible successor in "show ip eigrp topology".',
      labs: ['lab-35'],
    },
    {
      id: 'm3-redist',
      title: 'Route redistribution (concept)',
      en: `**Redistribution** copies routes learned one way (static, connected, RIP, EIGRP, OSPF) into another routing protocol. It is done on the router that runs both, at the border between two routing domains, for example after two companies merge. It is a CCNP topic, not CCNA.

- Routes that come in this way are **external**: \`O E2\` in OSPF, \`D EX\` (AD 170) in EIGRP.
- Every protocol needs a **seed metric** for the routes it receives. Give one with \`metric\` (RIP: hops; EIGRP: bandwidth, delay, reliability, load, MTU). Without it RIP and EIGRP may treat routes from another protocol as unreachable. OSPF uses 20 by default.
- In OSPF on older IOS add \`subnets\`, or only classful networks are redistributed.
- Redistributing both ways at more than one router can create **routing loops**; route tags and route-maps prevent this.

Examples:
\`\`\`
router ospf 1
 redistribute rip subnets
 redistribute static subnets
router rip
 redistribute ospf 1 metric 2
router eigrp 100
 redistribute ospf 1 metric 10000 100 255 1 1500
\`\`\`

**In PacketShala** you can build it: OSPF, EIGRP, RIP, BGP, static and connected routes, with route-maps and prefix lists. Lesson "Redistribution, route-maps and prefix lists" in module 8 goes through it step by step.`,
      hi: `**Redistribution** = ek protocol ke routes doosre protocol mein daalna (jaise RIP ke routes OSPF mein). Ye do routing domains ke border wale router par hota hai. Ye CCNP ka topic hai, CCNA ka nahi.

- Aise routes **external** kehlate hain: OSPF mein \`O E2\`, EIGRP mein \`D EX\` (AD 170).
- **Seed metric** dena padta hai (\`metric\`), warna RIP aur EIGRP route ko unreachable maan sakte hain.
- Do jagah dono taraf redistribution se **routing loop** ban sakta hai.

**PacketShala mein** yeh sach mein chalta hai: OSPF, EIGRP, RIP, BGP aur static routes. Poora step by step module 8 mein hai (Lab 50).`,
      example: 'Company A runs OSPF, company B runs RIP. The border router runs both and has "redistribute rip subnets" under OSPF and "redistribute ospf 1 metric 2" under RIP, so each side learns the other side\'s networks.',
      commands: [
        ['redistribute rip subnets', 'Under OSPF: bring RIP routes in (type E2)'],
        ['redistribute ospf 1 metric 2', 'Under RIP: bring OSPF routes in with 2 hops'],
        ['redistribute static subnets', 'Under OSPF: advertise static routes'],
        ['default-information originate', 'Advertise a default route instead of many routes'],
      ],
      mistakes: ['Forgetting the seed metric for RIP or EIGRP.', 'Forgetting "subnets" in OSPF on older IOS.', 'Two-way redistribution at two routers without filtering, causing loops.'],
      quiz: [
        { q: 'How does an OSPF router show a route redistributed from RIP by default?', o: ['O', 'O IA', 'O E2', 'R'], a: 2, e: 'Redistributed routes are external type 2 by default.' },
        { q: 'What is the AD of an external EIGRP route?', o: ['90', '110', '120', '170'], a: 3, e: 'D EX routes have AD 170.' },
        { q: 'Why do you add a metric when redistributing into RIP?', o: ['To set the hop count of the new routes', 'To change the AD', 'To enable version 2', 'It is never needed'], a: 0, e: 'RIP needs a hop count for routes from other protocols.' },
      ],
      exercise: 'Build two routing domains (OSPF and RIP) with one border router and redistribute in both directions. Then do Lab 50 with OSPF and EIGRP.',
      labs: ['lab-50'],
    },
    {
      id: 'm3-fhrp',
      title: 'First Hop Redundancy (HSRP, VRRP, GLBP)',
      en: `Hosts have one default gateway. If that router fails, they lose connectivity. **FHRPs** let two or more routers share a **virtual IP (VIP) and virtual MAC** that hosts use as their gateway.

| Protocol | Standard | Roles | Load balancing |
|---|---|---|---|
| **HSRP** | Cisco | Active / Standby | per group |
| **VRRP** | IETF (RFC 5798) | Master / Backup | per group |
| **GLBP** | Cisco | AVG / AVF | yes, per host (multiple vMACs) |

HSRP details: version 1 vMAC **0000.0c07.acXX** (XX = group), version 2 0000.0c9f.fXXX; default priority **100** (highest wins, then highest IP); **preemption is off by default** (\`standby 1 preempt\`); hellos every 3 s, hold 10 s.
\`\`\`
interface g0/0
 ip address 192.168.1.2 255.255.255.0
 standby 1 ip 192.168.1.1
 standby 1 priority 110
 standby 1 preempt
\`\`\``,
      hi: `PC ka ek hi gateway hota hai - woh router fail ho jaaye to sab ruk jaata hai. **FHRP** (HSRP, VRRP, GLBP) do routers ko ek **virtual IP + virtual MAC** share karne deta hai.

HSRP: Active/Standby, default priority **100**, zyada priority Active banta hai. **Preempt default off** hai. vMAC 0000.0c07.acXX.

PCs ka gateway = **virtual IP**, kisi router ka real IP nahi.`,
      example: 'R1 (priority 110) is Active for VIP 192.168.1.1, R2 is Standby. Shut R1 G0/0: R2 becomes Active within the hold time and PCs keep pinging the Internet.',
      commands: [
        ['standby 1 ip 192.168.1.1', 'Join HSRP group 1 with this VIP'],
        ['standby 1 priority 110', 'Prefer this router'],
        ['standby 1 preempt', 'Take back the Active role when recovered'],
        ['show standby brief', 'Group, priority, state, active/standby routers'],
      ],
      mistakes: ['Setting the PC gateway to a router real IP instead of the VIP.', 'Forgetting preempt and wondering why the primary does not take over again.', 'Different VIPs or group numbers on the two routers.'],
      quiz: [
        { q: 'Which FHRP is an open standard?', o: ['HSRP', 'GLBP', 'VRRP', 'CDP'], a: 2, e: 'VRRP is IETF standard.' },
        { q: 'What is the default HSRP priority?', o: ['0', '1', '100', '255'], a: 2, e: 'Default 100; higher wins.' },
        { q: 'What should hosts use as their default gateway in an HSRP group?', o: ['The Active router physical IP', 'The virtual IP', 'The Standby router IP', 'The HSRP multicast address'], a: 1, e: 'Hosts use the VIP.' },
      ],
      exercise: 'Do Lab 29 (Redundant Network Design): configure HSRP, then shut the Active router interface and keep a ping running from a PC. Lab 38 does the same with VRRP and tracking.',
      labs: ['lab-29', 'lab-38'],
    },
    {
      id: 'm3-lpm',
      title: 'Longest prefix match',
      en: `When several routes match a destination, the router uses the one with the **longest prefix (most specific mask)** - **before** looking at AD or metric.

Example routing table:
| Route | Next hop |
|---|---|
| 10.0.0.0/8 | A |
| 10.1.0.0/16 | B |
| 10.1.1.0/24 | C |
| 0.0.0.0/0 | D |

- 10.1.1.77 -> matches /8, /16, /24 and /0 -> **/24 wins -> C**
- 10.1.9.9 -> /16 -> **B**
- 10.200.1.1 -> /8 -> **A**
- 172.16.1.1 -> only the default -> **D**

How to match by hand: convert the destination and route to binary and compare the first *n* bits, or use the block size (e.g. /20 = blocks of 16 in the 3rd octet).`,
      hi: `Jab kai routes match karein, router **sabse lamba prefix (sabse specific)** wala route chunta hai - AD aur metric se bhi pehle.

Example: 10.1.1.77 ke liye /8, /16, /24 sab match - **/24 jeetega**. Koi match na ho to default route (/0).`,
      example: 'R1 has "S 10.1.0.0/16 via R2" and "O 10.1.1.0/24 via R3" (AD 110). Traffic to 10.1.1.5 goes to R3 even though the static route has a lower AD, because /24 is longer.',
      mistakes: ['Choosing the route with the lowest AD first.', 'Miscalculating which prefix a destination falls in.'],
      quiz: [
        { q: 'Routes: 172.16.0.0/16 via A, 172.16.32.0/20 via B, 172.16.40.0/24 via C. Where is 172.16.40.9 sent?', o: ['A', 'B', 'C', 'Dropped'], a: 2, e: '/24 is the longest matching prefix.' },
        { q: 'Same table: where is 172.16.47.200 sent?', o: ['A', 'B', 'C', 'Dropped'], a: 1, e: '172.16.32.0/20 covers 32.0-47.255; 40.0/24 does not contain .47.' },
      ],
      exercise: 'In a lab with OSPF, add a more specific static route and verify with traceroute which path is used.',
    },
  ],
};
