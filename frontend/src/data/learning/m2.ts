import type { Module } from '../types';

export const m2: Module = {
  id: 'm2',
  num: 2,
  title: 'Network Access',
  weight: '20%',
  intro: 'Switching in depth: VLANs, access and trunk ports, 802.1Q, inter-VLAN routing, CDP/LLDP, EtherChannel, STP/RSTP and wireless LAN architecture.',
  topics: [
    {
      id: 'm2-vlan',
      title: 'VLANs',
      en: `A **VLAN (Virtual LAN)** splits one physical switch into several **separate broadcast domains**. Each VLAN is normally one IP subnet.

Why use VLANs: **security** (HR cannot see Sales traffic), **smaller broadcast domains**, **flexibility** (group users by department, not location).

- VLAN 1 is the default VLAN; all ports start in it. VLAN IDs: 1-1005 normal, 1006-4094 extended.
- Hosts in **different VLANs cannot talk** without a **router / Layer 3 switch** (inter-VLAN routing).
- VLANs are stored in \`vlan.dat\` (not the running-config) on real Catalyst switches.

Best practices: do not use VLAN 1 for user data, create a separate management VLAN, put unused ports in an unused ("black hole") VLAN and shut them down.`,
      hi: `**VLAN** ek switch ko kai alag **broadcast domains** mein baant deta hai. Har VLAN = ek subnet.

Fayde: security (HR ka traffic Sales ko nahi dikhta), chhote broadcast domains, flexibility.

- Default VLAN = 1. Range 1-4094.
- **Alag VLAN ke hosts bina router/L3 switch ke baat nahi kar sakte.**
- Unused ports ko alag unused VLAN mein daal ke shutdown karo.`,
      example: 'Switch with VLAN 10 SALES (Fa0/1-12) and VLAN 20 HR (Fa0/13-24). A broadcast from a Sales PC never reaches HR ports. A Sales PC pinging an HR PC fails until a router is added.',
      diagram: `        [ Switch ]
   Fa0/1-12      Fa0/13-24
   VLAN 10        VLAN 20
   SALES          HR
 192.168.10.0/24 192.168.20.0/24`,
      commands: [
        ['vlan 10', 'Create VLAN 10 (global config)'],
        ['name SALES', 'Name the VLAN (vlan config)'],
        ['show vlan brief', 'List VLANs and their access ports'],
        ['no vlan 10', 'Delete a VLAN'],
      ],
      mistakes: ['Assigning a port to a VLAN that does not exist (on real IOS it is auto-created but inactive in some cases).', 'Expecting hosts in different VLANs to ping without a router.', 'Deleting a VLAN while ports are still assigned to it - those ports stop forwarding.'],
      quiz: [
        { q: 'What does each VLAN create?', o: ['A collision domain', 'A separate broadcast domain', 'A routing domain', 'A WAN link'], a: 1, e: 'Each VLAN is its own broadcast domain.' },
        { q: 'Two PCs are in VLAN 10 and VLAN 20 on the same switch. What is required for them to communicate?', o: ['A crossover cable', 'A trunk', 'A router or Layer 3 switch', 'STP'], a: 2, e: 'Traffic between VLANs must be routed.' },
      ],
      exercise: 'Create VLAN 10 and VLAN 20 on a switch, put two PCs in each, and verify that only same-VLAN pings succeed.',
      labs: ['lab-11'],
    },
    {
      id: 'm2-access',
      title: 'Access ports',
      en: `An **access port** belongs to **one VLAN** and carries **untagged** frames. It connects end devices (PCs, printers, servers, cameras).

Configuration:
\`\`\`
interface fa0/5
 switchport mode access
 switchport access vlan 10
\`\`\`
- \`switchport mode access\` disables DTP trunk negotiation (more secure).
- A **voice VLAN** lets an IP phone tag voice traffic while the PC behind it uses the access VLAN: \`switchport voice vlan 150\`. The port stays an access port. The phone learns the VLAN from the switch with **CDP** (or LLDP-MED) and tags only its own frames. \`show interfaces fa0/5 switchport\` shows both VLANs.
- Use \`interface range fa0/1 - 12\` to configure many ports at once.`,
      hi: `**Access port** sirf **ek VLAN** ka hota hai aur **untagged** frames bhejta hai. PC, printer, server isi par lagte hain.

Commands: \`switchport mode access\` aur \`switchport access vlan 10\`.

- Mode access likhne se DTP band ho jaata hai (secure).
- IP phone ke liye \`switchport voice vlan\`: phone apna traffic tag karta hai, uske peeche laga PC untagged rehta hai. Port access port hi rehta hai.
- Kai ports ek saath: \`interface range fa0/1 - 12\`.`,
      example: 'Fa0/1-10 for Sales: interface range fa0/1 - 10 / switchport mode access / switchport access vlan 10.',
      commands: [
        ['switchport mode access', 'Make the port an access port'],
        ['switchport access vlan 10', 'Assign the access VLAN'],
        ['interface range fa0/1 - 10', 'Configure several ports'],
        ['show interfaces fa0/1 switchport', 'Verify administrative/operational mode and VLAN'],
      ],
      mistakes: ['Forgetting "switchport mode access" (port stays "dynamic auto").', 'Typo in the VLAN number.', 'Putting a server in the wrong VLAN so its gateway is unreachable.'],
      quiz: [
        { q: 'What kind of frames does an access port send to an end device?', o: ['802.1Q tagged', 'Untagged', 'ISL encapsulated', 'Double tagged'], a: 1, e: 'Access ports send and expect untagged frames.' },
        { q: 'Which command shows the operational mode and access VLAN of Fa0/3?', o: ['show vlan', 'show interfaces fa0/3 switchport', 'show ip interface brief', 'show cdp neighbors'], a: 1, e: '"show interfaces x switchport" shows both.' },
      ],
      exercise: 'Use interface range to put Fa0/1-12 in VLAN 10 and Fa0/13-24 in VLAN 20, then check "show vlan brief".',
      labs: ['lab-12', 'lab-60'],
    },
    {
      id: 'm2-trunk',
      title: 'Trunk ports',
      en: `A **trunk** carries **many VLANs** over one link (switch-switch, switch-router, switch-AP). Frames are **tagged** with 802.1Q so the other side knows the VLAN.

\`\`\`
interface gi0/1
 switchport trunk encapsulation dot1q   ! only needed on switches that also support ISL (e.g. 3560/3650)
 switchport mode trunk
 switchport trunk allowed vlan 10,20,30
 switchport trunk native vlan 99
\`\`\`

**DTP (Dynamic Trunking Protocol)** modes:
| Local \\ Remote | access | dynamic auto | dynamic desirable | trunk |
|---|---|---|---|---|
| dynamic auto | access | **access** | trunk | trunk |
| dynamic desirable | access | trunk | trunk | trunk |
| trunk | (mismatch) | trunk | trunk | trunk |

Two "dynamic auto" ports never form a trunk. Best practice: hard-code \`switchport mode trunk\` and \`switchport nonegotiate\`.`,
      hi: `**Trunk** ek link par **kai VLANs** le jaata hai (switch-switch, switch-router). Frames mein **802.1Q tag** lagta hai.

DTP modes: dynamic auto + dynamic auto = **trunk nahi banta** (access reh jaata hai). Isliye manually \`switchport mode trunk\` likho.

\`switchport trunk allowed vlan\` se sirf zaroori VLANs allow karo. Agar VLAN allowed list mein nahi hai to us VLAN ka traffic trunk par nahi jaayega.`,
      example: 'SW1 Gi0/1 <-> SW2 Gi0/1 trunk. PC in VLAN 10 on SW1 pings PC in VLAN 10 on SW2: the frame crosses the trunk tagged with VLAN 10.',
      diagram: `PC-A VLAN10 --[SW1]==trunk (10,20)==[SW2]-- PC-C VLAN10
PC-B VLAN20 --/                      \\-- PC-D VLAN20`,
      commands: [
        ['switchport mode trunk', 'Force trunking'],
        ['switchport trunk allowed vlan 10,20', 'Limit VLANs on the trunk'],
        ['switchport trunk allowed vlan add 30', 'Add a VLAN to the allowed list'],
        ['show interfaces trunk', 'Verify trunks, native VLAN, allowed and active VLANs'],
      ],
      mistakes: ['Both sides left at "dynamic auto" - no trunk.', 'Using "allowed vlan 30" instead of "allowed vlan add 30" (replaces the whole list).', 'VLAN not created on the far switch - it is not "active in management domain".'],
      quiz: [
        { q: 'Two switch ports are both set to "dynamic auto". What is the result?', o: ['Trunk', 'Access', 'err-disabled', 'Port-channel'], a: 1, e: 'Auto waits passively; two passive sides never negotiate a trunk.' },
        { q: 'Which command adds VLAN 40 without removing existing allowed VLANs?', o: ['switchport trunk allowed vlan 40', 'switchport trunk allowed vlan add 40', 'switchport trunk vlan 40', 'switchport access vlan 40'], a: 1, e: '"add" appends to the list.' },
        { q: 'Which standard is used to tag frames on a trunk?', o: ['802.3', '802.1Q', '802.1D', '802.11'], a: 1, e: 'IEEE 802.1Q inserts a 4-byte VLAN tag.' },
      ],
      exercise: 'Connect two switches, create VLANs 10 and 20 on both, configure a trunk and ping between same-VLAN PCs. Then remove VLAN 20 from the allowed list and test again.',
      labs: ['lab-13'],
    },
    {
      id: 'm2-dot1q',
      title: '802.1Q tagging',
      en: `**IEEE 802.1Q** inserts a **4-byte tag** between the source MAC and the EtherType field:

- **TPID** 0x8100 (identifies a tagged frame)
- **PCP** 3 bits (CoS priority, used by QoS)
- **DEI** 1 bit
- **VID** 12 bits -> VLAN ID 0-4095 (1-4094 usable)

The switch adds the tag when sending on a trunk and removes it before sending out an access port. The frame FCS is recalculated. Frames of the **native VLAN** are sent **untagged**. (Cisco's old proprietary ISL encapsulated the whole frame - obsolete.)`,
      hi: `**802.1Q** frame mein **4 byte ka tag** daalta hai (source MAC ke baad): TPID 0x8100, priority (CoS) 3 bit, aur **VLAN ID 12 bit** (1-4094).

Trunk par bhejte waqt tag lagta hai, access port par bhejne se pehle hata diya jaata hai. **Native VLAN** ke frames **bina tag** ke jaate hain.`,
      example: 'Ping a PC of the same VLAN on another switch and step through the **Packet flow**. On the trunk the frame has a yellow "VLAN 20" label, and the details say "802.1Q tag: none → VLAN 20". On the access port to the PC the tag is gone again.',
      mistakes: ['Thinking the tag is added at the PC.', 'Forgetting the 12-bit VLAN ID limit (4094).', 'Assuming native VLAN frames carry a tag.'],
      quiz: [
        { q: 'How many bits are used for the VLAN ID in an 802.1Q tag?', o: ['8', '10', '12', '16'], a: 2, e: '12 bits give 4096 values.' },
        { q: 'Which frames are not tagged on an 802.1Q trunk?', o: ['VLAN 1 frames always', 'Frames of the native VLAN', 'Broadcast frames', 'CDP frames'], a: 1, e: 'The native VLAN is untagged (VLAN 1 by default).' },
      ],
      exercise: 'Ping across a trunk and use the Packet flow panel to find the step where the VLAN tag is added and the step where it is removed.',
    },
    {
      id: 'm2-native',
      title: 'Native VLAN',
      en: `The **native VLAN** is the VLAN whose frames are sent **untagged** on a trunk (default **VLAN 1**). Untagged frames received on a trunk are placed in the native VLAN.

- Both ends of a trunk **must use the same native VLAN**. On a mismatch, CDP logs "%CDP-4-NATIVE_VLAN_MISMATCH" and (with PVST+) the ports go **inconsistent/blocked** for those VLANs; traffic between the native VLANs leaks or fails.
- Security best practice: change the native VLAN to an **unused VLAN** (e.g. 999) to prevent **VLAN hopping (double tagging)**, and do not use it for hosts.

\`\`\`
interface gi0/1
 switchport trunk native vlan 999
\`\`\``,
      hi: `**Native VLAN** woh VLAN hai jiske frames trunk par **bina tag** ke jaate hain (default VLAN 1).

- Trunk ki **dono sides par native VLAN same hona chahiye**. Mismatch par CDP warning aati hai aur STP port block kar deta hai.
- Security: native VLAN ko unused VLAN (jaise 999) bana do - VLAN hopping attack se bachav.`,
      example: 'SW1 native 99, SW2 native 1: "show interfaces trunk" shows different native VLANs and pings in VLAN 1/99 fail. Fix: set the same native VLAN on both.',
      commands: [
        ['switchport trunk native vlan 99', 'Change the native VLAN'],
        ['show interfaces trunk', 'Check the native VLAN on each trunk'],
        ['show spanning-tree', 'Look for *PVID_Inc / inconsistent ports'],
      ],
      mistakes: ['Changing the native VLAN on only one side.', 'Using the native VLAN for user traffic.', 'Assuming native VLAN must be VLAN 1.'],
      quiz: [
        { q: 'What happens to untagged frames received on an 802.1Q trunk?', o: ['They are dropped', 'They are placed in the native VLAN', 'They go to VLAN 1 always', 'They are flooded to all VLANs'], a: 1, e: 'Untagged = native VLAN.' },
        { q: 'Why change the native VLAN to an unused VLAN?', o: ['Increase speed', 'Mitigate VLAN hopping attacks', 'Enable DTP', 'Allow more VLANs'], a: 1, e: 'An unused native VLAN reduces double-tagging attacks.' },
      ],
      exercise: 'Configure native VLAN 99 on one side of a trunk only. Observe show interfaces trunk and show spanning-tree, then fix it.',
      labs: ['lab-14'],
    },
    {
      id: 'm2-intervlan',
      title: 'Inter-VLAN routing',
      en: `Hosts in different VLANs need **Layer 3** to communicate. Three methods:

1. **Legacy**: one router interface per VLAN (wastes ports).
2. **Router-on-a-stick (ROAS)**: one router interface trunked to the switch, with **subinterfaces**:
\`\`\`
interface g0/0
 no shutdown
interface g0/0.10
 encapsulation dot1Q 10
 ip address 192.168.10.1 255.255.255.0
interface g0/0.20
 encapsulation dot1Q 20
 ip address 192.168.20.1 255.255.255.0
\`\`\`
The switch port to the router must be a **trunk**.

3. **Layer 3 switch with SVIs** (best performance):
\`\`\`
ip routing
interface vlan 10
 ip address 192.168.10.1 255.255.255.0
 no shutdown
\`\`\`
An SVI is **up** only if the VLAN exists and at least one port in that VLAN is up (or a trunk carries it).`,
      hi: `Alag VLAN ko baat karne ke liye **Layer 3** chahiye. 3 tareeke:

1. Har VLAN ke liye alag router port (purana tareeka).
2. **Router-on-a-stick**: ek router port + **subinterfaces** (\`g0/0.10\` + \`encapsulation dot1Q 10\`). Switch side **trunk** hona chahiye.
3. **Layer 3 switch** par **SVI** (\`interface vlan 10\`) + \`ip routing\` - sabse fast.

PCs ka gateway = subinterface ya SVI ka IP.`,
      example: 'PC 192.168.10.10 (VLAN 10, gw .1) pings 192.168.20.10 (VLAN 20). Frame goes up the trunk tagged 10 to G0/0.10, the router routes it out G0/0.20 tagged 20, back down the same trunk.',
      diagram: `        [R1] G0/0 (.10 / .20 subifs)
          |  trunk
       [ SW1 ]
      /       \\
 PC VLAN10   PC VLAN20`,
      commands: [
        ['interface g0/0.10', 'Create a subinterface'],
        ['encapsulation dot1Q 10', 'Tie the subinterface to VLAN 10'],
        ['ip routing', 'Enable routing on a Layer 3 switch'],
        ['interface vlan 10', 'Create an SVI'],
      ],
      mistakes: ['Switch port to the router left as access.', 'Physical router interface still shut down (subinterfaces inherit it).', 'Forgetting "ip routing" on the L3 switch.', 'Wrong VLAN number in encapsulation dot1Q.'],
      quiz: [
        { q: 'In router-on-a-stick, how must the switch port connected to the router be configured?', o: ['Access port in VLAN 1', 'Trunk port', 'Routed port', 'Shutdown'], a: 1, e: 'The router receives tagged frames for each VLAN.' },
        { q: 'Which command is required on a multilayer switch to route between SVIs?', o: ['ip routing', 'router ospf 1', 'switchport mode trunk', 'ip default-gateway'], a: 0, e: 'Routing is disabled by default on many L3 switches.' },
      ],
      exercise: 'Do Lab 15 twice: once with router-on-a-stick and once with an L3 switch + SVIs.',
      labs: ['lab-15'],
    },
    {
      id: 'm2-cdp',
      title: 'CDP',
      en: `**CDP (Cisco Discovery Protocol)** is a **Cisco-proprietary Layer 2** protocol. Devices send CDP advertisements every **60 s** (holdtime 180 s) to directly connected neighbours.

CDP shows: neighbour **device ID (hostname)**, **local and remote interface**, **platform**, **capabilities** (R = router, S = switch), and with \`detail\`, the neighbour **IP address** and IOS version.

\`\`\`
show cdp neighbors
show cdp neighbors detail
no cdp run            ! disable globally
interface gi0/1
 no cdp enable        ! disable per interface
\`\`\`
Security: CDP reveals a lot of information - disable it on ports facing users or the Internet.`,
      hi: `**CDP** Cisco ka Layer 2 protocol hai jo **directly connected** Cisco devices ki jaankari deta hai: hostname, local/remote port, platform, aur \`detail\` mein IP address.

Har 60 second advertisement, holdtime 180 second. Security ke liye users/Internet wale ports par CDP band karo (\`no cdp enable\`).`,
      example: 'You are connected to an unknown switch: "show cdp neighbors detail" shows R1 on Gi0/1 with IP 10.0.0.1 - now you can SSH to it.',
      commands: [
        ['show cdp neighbors', 'Directly connected Cisco devices'],
        ['show cdp neighbors detail', 'Includes IP address and software'],
        ['no cdp run', 'Disable CDP globally'],
      ],
      mistakes: ['Expecting CDP to show devices two hops away.', 'Expecting non-Cisco devices in CDP (use LLDP).', 'Leaving CDP on Internet-facing interfaces.'],
      quiz: [
        { q: 'At which layer does CDP operate?', o: ['Layer 1', 'Layer 2', 'Layer 3', 'Layer 7'], a: 1, e: 'CDP runs directly over Layer 2 (SNAP).' },
        { q: 'Which command reveals the IP address of a CDP neighbour?', o: ['show cdp', 'show cdp neighbors', 'show cdp neighbors detail', 'show ip interface brief'], a: 2, e: 'The detail option shows management addresses.' },
      ],
      exercise: 'Build R1-SW1-R2 and map the topology using only "show cdp neighbors" on SW1.',
    },
    {
      id: 'm2-lldp',
      title: 'LLDP',
      en: `**LLDP (IEEE 802.1AB)** is the **vendor-neutral** equivalent of CDP. Timers: advertise every **30 s**, holdtime **120 s**.

On Cisco devices LLDP is usually **disabled by default**:
\`\`\`
lldp run
show lldp neighbors
\`\`\`
Use LLDP when neighbours include non-Cisco switches, phones or APs.`,
      hi: `**LLDP** (802.1AB) CDP jaisa hi hai par **har vendor** ke saath kaam karta hai. Timer 30 s, holdtime 120 s. Cisco par default **off** hota hai - \`lldp run\` se on karo.`,
      example: 'A non-Cisco IP phone connects to a switch: CDP shows nothing, but after "lldp run", "show lldp neighbors" lists it.',
      commands: [
        ['lldp run', 'Enable LLDP globally'],
        ['show lldp neighbors', 'List LLDP neighbours'],
      ],
      mistakes: ['Assuming LLDP is on by default on Cisco.', 'Mixing up CDP (60/180) and LLDP (30/120) timers.'],
      quiz: [
        { q: 'Which standard defines LLDP?', o: ['802.1Q', '802.1AB', '802.3ad', '802.1w'], a: 1, e: 'LLDP = IEEE 802.1AB.' },
        { q: 'What is the default LLDP holdtime?', o: ['60 s', '90 s', '120 s', '180 s'], a: 2, e: 'LLDP holdtime is 120 s (CDP is 180 s).' },
      ],
      exercise: 'Enable "lldp run" on two connected switches and compare "show lldp neighbors" with "show cdp neighbors".',
    },
    {
      id: 'm2-etherchannel',
      title: 'EtherChannel',
      en: `**EtherChannel** bundles 2-8 parallel physical links into **one logical link (Port-channel)**. Benefits: more bandwidth, redundancy, and **STP sees one link** so no ports are blocked.

Negotiation protocols:
| Protocol | Modes | Forms a channel with |
|---|---|---|
| **LACP** (IEEE 802.3ad, open) | active / passive | active-active, active-passive |
| **PAgP** (Cisco) | desirable / auto | desirable-desirable, desirable-auto |
| Static | on | on-on only |

passive-passive or auto-auto **never** form a channel. All member ports must match: speed, duplex, access VLAN or trunk settings, allowed VLANs, native VLAN.

\`\`\`
interface range gi0/1 - 2
 channel-group 1 mode active
interface port-channel 1
 switchport mode trunk
\`\`\``,
      hi: `**EtherChannel** 2-8 physical links ko **ek logical link (Port-channel)** bana deta hai - zyada bandwidth + redundancy, aur STP use ek link maanta hai (koi port block nahi).

- **LACP** (open standard): active/passive. active-active ya active-passive = channel.
- **PAgP** (Cisco): desirable/auto.
- **on** = bina negotiation, dono side on.

passive-passive ya auto-auto = **channel nahi banega**. Sab member ports ki settings (speed, duplex, VLAN, trunk) same honi chahiye.`,
      example: 'SW1 Gi0/1-2 "mode active", SW2 Gi0/1-2 "mode passive" -> Po1 (SU) with members Gi0/1(P) Gi0/2(P). If one cable fails, traffic continues on the other.',
      commands: [
        ['channel-group 1 mode active', 'Add ports to Po1 using LACP'],
        ['interface port-channel 1', 'Configure the logical interface'],
        ['show etherchannel summary', 'Check flags: SU = L2 in use, P = bundled, I/s = not bundled'],
      ],
      mistakes: ['Using passive on both sides.', 'Mismatched VLAN/trunk settings between member ports.', 'Configuring the trunk only on physical ports and not on the port-channel.'],
      quiz: [
        { q: 'Which LACP mode combination forms an EtherChannel?', o: ['passive - passive', 'active - passive', 'auto - auto', 'on - active'], a: 1, e: 'At least one side must be active.' },
        { q: 'What is the main STP advantage of EtherChannel?', o: ['STP is disabled', 'The bundle is one logical link so no member port is blocked', 'BPDUs are encrypted', 'It elects the root bridge'], a: 1, e: 'STP treats the Port-channel as a single interface.' },
      ],
      exercise: 'Connect two switches with two cables, create an LACP EtherChannel and verify with show etherchannel summary. Then change one side to passive-passive and observe.',
      labs: ['lab-20'],
    },
    {
      id: 'm2-lacp',
      title: 'LACP details',
      en: `**LACP (Link Aggregation Control Protocol)** is part of IEEE 802.3ad / 802.1AX.

- Sends LACPDUs to check that both ends agree before bundling, avoiding loops from mis-cabling.
- **active**: sends LACPDUs and starts negotiation. **passive**: only responds.
- Up to 16 ports can be configured; **8 active**, the rest are hot-standby.
- Load balancing is per-flow (hash of MAC/IP/ports) - a single flow uses one link.
- Port-channel can be Layer 2 (access/trunk) or Layer 3 (\`no switchport\` + IP address).`,
      hi: `**LACP** (802.3ad) open standard hai. **active** side negotiation shuru karti hai, **passive** sirf jawab deti hai. 8 links active ho sakte hain. Load balancing har flow par hoti hai - ek single download sirf ek link use karega.`,
      example: 'A server team asks for 2 Gbps to a server with two 1G NICs: configure LACP on the switch (active) and NIC teaming with LACP on the server.',
      commands: [
        ['channel-group 2 mode passive', 'LACP passive'],
        ['show etherchannel summary', 'Protocol column shows LACP'],
      ],
      mistakes: ['Expecting a single file copy to use 2 Gbps.', 'Mixing LACP and PAgP modes on the two ends.'],
      quiz: [
        { q: 'How many active links can an LACP EtherChannel have?', o: ['2', '4', '8', '16'], a: 2, e: 'Eight active members (additional ones are standby).' },
      ],
      exercise: 'Configure one side "active" and the other "desirable" (PAgP). Explain why no channel forms.',
    },
    {
      id: 'm2-stp',
      title: 'STP (Spanning Tree Protocol)',
      en: `Redundant switch links create **Layer 2 loops** -> **broadcast storms**, MAC table instability and duplicate frames (Ethernet has no TTL). **STP (802.1D)** blocks redundant ports to make a loop-free tree.

Election steps:
1. **Root bridge**: lowest **Bridge ID** = priority (default 32768 + VLAN ID) + MAC. Lowest wins.
2. **Root port** on every non-root switch: lowest **root path cost** (10 Mbps=100, 100 Mbps=19, 1 Gbps=4, 10 Gbps=2), then lowest sender BID, then lowest sender port ID.
3. **Designated port** on every segment: the side with the lowest cost to root. All root bridge ports are designated.
4. All other ports -> **blocking** (alternate).

Port states (802.1D): blocking -> listening (15 s) -> learning (15 s) -> forwarding. Max age 20 s. Cisco runs **PVST+** (one tree per VLAN).

Try it in the simulator: \`shutdown\` and \`no shutdown\` on a switch port. The light is **amber** for 30 seconds, and \`show spanning-tree\` shows LIS, then LRN, then FWD. **Fast forward** below the canvas skips the wait.

Tools: \`spanning-tree vlan 10 root primary\`, \`spanning-tree portfast\` (edge ports), \`spanning-tree bpduguard enable\` (err-disables a PortFast port that receives a BPDU).`,
      hi: `Switches ke beech redundant links se **Layer 2 loop** banta hai -> **broadcast storm**. **STP** kuch ports **block** karke loop hata deta hai.

1. **Root bridge**: sabse kam Bridge ID (priority + MAC) wala switch.
2. Har doosre switch par **root port**: root tak sabse kam cost (1G = 4, 100M = 19).
3. Har link par ek **designated port**.
4. Baaki ports **blocking**.

Port ke state: blocking -> listening (15 s) -> learning (15 s) -> forwarding. Simulator mein khud dekho: switch port par \`shutdown\` phir \`no shutdown\` karo. 30 second tak light **amber** rahegi, aur \`show spanning-tree\` mein LIS, phir LRN, phir FWD dikhega. Neeche **Fast forward** dabane se intezaar khatam.

Cisco har VLAN ke liye alag tree chalata hai (**PVST+**). PC wale ports par **PortFast** + **BPDU Guard** lagao.`,
      example: 'Three switches in a triangle, all priority 32769. SW1 has the lowest MAC -> root. SW2 and SW3 choose root ports facing SW1; on the SW2-SW3 link one port becomes alternate (BLK). Shut a link to SW1 and STP unblocks it.',
      diagram: `        [SW1 root]
        /D        D\\
      R/            \\R
   [SW2]D------BLK[SW3]`,
      commands: [
        ['show spanning-tree', 'Root ID, bridge ID, port roles and states'],
        ['spanning-tree vlan 1 root primary', 'Make this switch the root (priority 24576 or lower)'],
        ['spanning-tree vlan 1 priority 4096', 'Set the priority (multiple of 4096)'],
        ['spanning-tree portfast', 'Edge port goes straight to forwarding'],
        ['spanning-tree bpduguard enable', 'Protect PortFast ports'],
      ],
      mistakes: ['Letting the oldest switch (lowest MAC) become root by accident.', 'Setting a priority that is not a multiple of 4096.', 'Enabling PortFast on switch-to-switch links.'],
      quiz: [
        { q: 'How is the STP root bridge elected?', o: ['Highest priority', 'Lowest bridge ID (priority + MAC)', 'Most ports', 'Highest IP address'], a: 1, e: 'Lowest Bridge ID wins.' },
        { q: 'What is the default STP cost of a 1 Gbps link (short method)?', o: ['2', '4', '19', '100'], a: 1, e: '1 Gbps = 4, 100 Mbps = 19, 10 Gbps = 2.' },
        { q: 'Which feature err-disables a PortFast port that receives a BPDU?', o: ['Root guard', 'BPDU guard', 'Loop guard', 'Port security'], a: 1, e: 'BPDU guard protects edge ports.' },
      ],
      exercise: 'Do Lab 21: build a triangle of switches, find the blocked port, then make a different switch the root and see how the blocked port moves.',
      labs: ['lab-21'],
    },
    {
      id: 'm2-rstp',
      title: 'RSTP (Rapid STP)',
      en: `**RSTP (802.1w)** converges in about a second instead of 30-50 s. Cisco's version is **Rapid PVST+** (\`spanning-tree mode rapid-pvst\`).

Differences from 802.1D:
- Port **states**: discarding, learning, forwarding.
- Port **roles**: root, designated, **alternate** (backup path to root), **backup** (backup to a shared segment), disabled.
- Uses a **proposal/agreement** handshake on point-to-point links instead of timers.
- **Edge ports** (PortFast) go to forwarding immediately.
- Link types: point-to-point (full-duplex), shared (half-duplex), edge.

The root/port elections are the same as classic STP.`,
      hi: `**RSTP (802.1w)** bahut fast converge hota hai (~1 second). Cisco mein **Rapid PVST+**: \`spanning-tree mode rapid-pvst\`.

States: discarding, learning, forwarding. Roles: root, designated, **alternate**, **backup**. Edge (PortFast) ports turant forwarding. Root election same hai.`,
      example: 'After "spanning-tree mode rapid-pvst" on all switches, "show spanning-tree" shows "rstp" and alternate ports marked "Altn BLK".',
      commands: [['spanning-tree mode rapid-pvst', 'Enable Rapid PVST+']],
      mistakes: ['Running RSTP on only some switches (falls back to slow 802.1D on those links).', 'Confusing alternate (to root) and backup (to a segment) roles.'],
      quiz: [
        { q: 'Which port role in RSTP provides a backup path to the root bridge?', o: ['Designated', 'Alternate', 'Backup', 'Edge'], a: 1, e: 'Alternate ports replace a failed root port quickly.' },
        { q: 'Which RSTP port state replaces 802.1D blocking and listening?', o: ['Learning', 'Discarding', 'Disabled', 'Forwarding'], a: 1, e: 'RSTP merges disabled/blocking/listening into discarding.' },
      ],
      exercise: 'Change all switches in the STP lab to rapid-pvst and compare the show spanning-tree output.',
    },
    {
      id: 'm2-wlan-arch',
      title: 'Wireless architectures',
      en: `- **Autonomous AP**: stand-alone, configured individually; fine for small sites.
- **Lightweight AP + WLC (split-MAC)**: real-time functions (beacons, ACKs, encryption) on the AP; management (authentication, roaming, RF management, security policy) on the **WLC**. AP and WLC communicate with **CAPWAP** (UDP 5246 control - encrypted, 5247 data).
- **Cloud-based** (e.g. Meraki): APs managed from a cloud dashboard.
- **Embedded/Mobility Express**: controller software runs on an AP or switch.

AP modes: local (serves clients), monitor, FlexConnect (switches traffic locally at a branch if the WAN to the WLC fails), sniffer, rogue detector, SE-Connect, bridge/mesh.

WLC ports: **service port** (out-of-band management), **distribution system port** (connects to the network, usually a LAG trunk), **console**, **redundancy port**. Logical interfaces: management, dynamic (one per WLAN/VLAN), virtual (DHCP relay/web auth).`,
      hi: `- **Autonomous AP**: har AP alag configure.
- **Lightweight AP + WLC**: AP sirf radio ka kaam, baaki management **WLC** karta hai. Dono **CAPWAP** tunnel (UDP 5246/5247) se baat karte hain.
- **Cloud-based**: cloud dashboard se manage.

AP modes: local, monitor, **FlexConnect** (branch mein WAN down ho to bhi local switching).`,
      example: 'A 200-AP campus uses two WLCs in the data centre. New APs get the WLC address via DHCP option 43 and build CAPWAP tunnels; WLANs map to dynamic interfaces in VLANs 10/20/30.',
      mistakes: ['Thinking CAPWAP data is always encrypted (only control is, by default).', 'Confusing FlexConnect with local mode.'],
      quiz: [
        { q: 'Which protocol do lightweight APs use to communicate with a WLC?', o: ['LWAPP only', 'CAPWAP', 'SNMP', 'RADIUS'], a: 1, e: 'CAPWAP uses UDP 5246 (control) and 5247 (data).' },
        { q: 'Which AP mode keeps forwarding client traffic locally at a branch if the WLC becomes unreachable?', o: ['Local', 'Monitor', 'FlexConnect', 'Sniffer'], a: 2, e: 'FlexConnect supports local switching.' },
      ],
      exercise: 'Build it: a Wireless LAN Controller (trunk port), two access points in the mode Lightweight, one WLAN. Give the management interface an address, press "Search controller" on the access points, and create the WLAN in the web page of the controller. Then watch the CAPWAP tunnel in Packet flow.',
    },
    {
      id: 'm2-wlan-config',
      title: 'WLAN configuration',
      en: `Creating a WLAN (on a WLC GUI or an AP):
1. Create the **WLAN**: profile name, **SSID**, WLAN ID.
2. Map it to an **interface / VLAN** (e.g. Guest -> VLAN 30).
3. Choose **security**: WPA2/WPA3 **Personal (PSK)** with a passphrase, or **Enterprise (802.1X)** with a RADIUS server.
4. Optional: QoS profile (Platinum for voice), band selection, client limits, guest isolation.
5. Enable the WLAN.

The switch port to the AP must carry the WLAN's VLAN (trunk for multiple SSIDs). DHCP for each VLAN must exist (router/L3 switch pool or helper-address).`,
      hi: `WLAN banane ke steps: SSID banao -> VLAN se map karo -> security chuno (WPA2/WPA3 Personal = password, Enterprise = 802.1X + RADIUS) -> enable karo.

AP ka switch port us VLAN ko carry kare (multiple SSID = trunk), aur har VLAN mein DHCP hona chahiye.`,
      example: 'In PacketShala: AP SSIDs "Staff" (VLAN 10, WPA2) and "Guest" (VLAN 30, WPA2). Switch port to AP = trunk 10,30. Router subinterfaces .10 and .30 run DHCP pools. Laptops joining "Guest" get 192.168.30.x.',
      mistakes: ['Mapping the SSID to a VLAN that is not allowed on the trunk.', 'No DHCP pool for the guest VLAN.', 'Using open security for staff Wi-Fi.'],
      quiz: [
        { q: 'Which security mode uses a RADIUS server for per-user authentication?', o: ['WPA2-Personal', 'WPA2-Enterprise', 'Open', 'WEP'], a: 1, e: 'Enterprise uses 802.1X/EAP with RADIUS.' },
      ],
      exercise: 'Do Lab 63: staff and guests on one access point. Try WPA2 Enterprise too: a server with the AAA service, the access point as its RADIUS client. Then build the Guest Wi-Fi scenario from Office Network Labs and connect one laptop to each SSID.',
      labs: ['lab-63'],
    },
  ],
};
