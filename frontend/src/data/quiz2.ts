// Questions with the output of a command, and drag-and-drop questions. Written for PacketShala, not taken from any exam.
import type { QuizQ } from './types';

type X = [topic: string, q: QuizQ];
const O = (topic: string, out: string, q: string, o: string[], a: number | number[], e: string): X => [topic, { q, out, o, a, e }];
/** items: [text, number of the box]; -1 = belongs nowhere */
const D = (topic: string, q: string, slots: string[], items: [string, number][], e: string): X => [topic, { q, o: items.map((i) => i[0]), slots, a: items.map((i) => i[1]), e }];

export const OUTPUT_QUESTIONS: X[] = [
  // ---- module 1 and interfaces
  O('m1-ipv4', `C:\\>ipconfig
   IPv4 Address. . . . . . . . . . . : 192.168.10.70
   Subnet Mask . . . . . . . . . . . : 255.255.255.192
   Default Gateway . . . . . . . . . : 192.168.10.1`, 'PC1 reaches the PCs beside it, but nothing outside. Why?', ['The mask is not valid', 'The gateway is in another subnet than the PC', 'The address is the broadcast address', 'The PC has no DNS server'], 1, '/26: the PC is in 192.168.10.64 to .127. The gateway .1 is in the first block (.0 to .63), so the PC cannot reach it.'),
  O('m1-ipv4', `C:\\>ipconfig
   Autoconfiguration IPv4 Address. . : 169.254.12.88
   Subnet Mask . . . . . . . . . . . : 255.255.0.0
   Default Gateway . . . . . . . . . :`, 'What does this output tell?', ['The PC has a public address', 'The PC did not get an address from a DHCP server', 'The PC uses IPv6 only', 'Somebody typed the address by hand'], 1, '169.254.0.0/16 is APIPA: Windows gives itself such an address when no DHCP server answers.'),
  O('m1-ethernet', `SW1#show mac address-table
Vlan    Mac Address       Type        Ports
----    -----------       --------    -----
  10    0011.2222.aaaa    DYNAMIC     Fa0/1
  10    0011.2222.bbbb    DYNAMIC     Fa0/2
  20    0011.2222.cccc    DYNAMIC     Fa0/3`, 'A frame for 0011.2222.cccc comes in on Fa0/1 in VLAN 10. What does SW1 do?', ['Sends it out of Fa0/3', 'Floods it in VLAN 10, out of Fa0/2 and the other ports of this VLAN', 'Drops it and writes a log message', 'Sends it out of all ports in all VLANs'], 1, 'The table is kept for each VLAN. In VLAN 10 this address is unknown, so the frame is flooded in VLAN 10 only. It never gets into VLAN 20 without a router.'),
  O('m1-arp', `R1#show ip arp
Protocol  Address          Age (min)  Hardware Addr   Type   Interface
Internet  10.1.1.1                -   00a1.0000.0001  ARPA   GigabitEthernet0/0
Internet  10.1.1.20               4   00a1.0000.0020  ARPA   GigabitEthernet0/0
Internet  10.1.1.30               0   Incomplete      ARPA`, 'What do you know about 10.1.1.30?', ['It is an address of R1', 'R1 asked for its MAC address and got no answer', 'It is blocked by an access list', 'Its entry is static'], 1, '"Incomplete": the ARP request went out, no reply came. "-" in the age column marks the own address of the router.'),
  O('m7-phys', `SW1#show interfaces fa0/5
FastEthernet0/5 is up, line protocol is up (connected)
  Half-duplex, 100Mb/s, media type is 10/100BaseTX
     0 runts, 0 giants, 0 throttles
     1482 input errors, 1475 CRC, 0 frame, 0 overrun, 0 ignored
     0 output errors, 9643 collisions, 1 interface resets
     0 babbles, 1320 late collision, 0 deferred`, 'Users complain that this link is slow. What is the most likely reason?', ['The cable is unplugged', 'A duplex mismatch: the other end uses full duplex', 'Wrong VLAN', 'The port is err-disabled'], 1, 'Late collisions on the half-duplex end are the typical sign of a duplex mismatch.'),
  O('m7-phys', `SW1#show interfaces status
Port      Name       Status       Vlan       Duplex  Speed Type
Fa0/1     PC-Asha    connected    10         a-full  a-100 10/100BaseTX
Fa0/2     PC-Ravi    notconnect   10           auto   auto 10/100BaseTX
Fa0/3                disabled     1            auto   auto 10/100BaseTX
Fa0/4     Printer    err-disabled 10           auto   auto 10/100BaseTX`, 'Which port did the switch itself close because of a rule?', ['Fa0/1', 'Fa0/2', 'Fa0/3', 'Fa0/4'], 3, 'err-disabled: closed by the switch, for example by port security or BPDU guard. "disabled" = shutdown by an admin. "notconnect" = no signal.'),
  O('m7-phys', `R1#show ip interface brief
Interface              IP-Address      OK? Method Status                Protocol
GigabitEthernet0/0     192.168.1.1     YES manual up                    up
GigabitEthernet0/1     10.0.0.1        YES manual administratively down down
Serial0/1/0            10.0.1.1        YES manual up                    down`, 'Which two statements are right? (Choose two.)', ['Gi0/1 needs "no shutdown"', 'Gi0/1 has a broken cable', 'Serial0/1/0 has a layer 2 problem, for example a different encapsulation', 'Serial0/1/0 is shut down'], [0, 2], '"administratively down" is the shutdown command. "up/down" means: signal yes, but the protocol of layer 2 does not work.'),
  O('m7-poe', `SW1#show power inline
Available:370.0(w)  Used:369.6(w)  Remaining:0.4(w)
Interface Admin  Oper       Power   Device              Class Max
--------- ------ ---------- ------- ------------------- ----- ----
Fa0/1     auto   on         15.4    AP                  0     30.0
Fa0/24    auto   power-deny 0.0     n/a                 n/a   30.0`, 'The new camera on Fa0/24 stays dark. Why?', ['The cable is too long', 'The switch has no power left to give', 'PoE is switched off on the port', 'The camera is in the wrong VLAN'], 1, '"power-deny" and Remaining 0.4 W: the power budget of the switch is used up.'),
  O('m7-clients', `asha@pc:~$ ip addr show eth0
2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500
    link/ether 00:a1:22:33:44:55 brd ff:ff:ff:ff:ff:ff
    inet 10.20.30.40/22 brd 10.20.31.255 scope global eth0`, 'Which address is in the same subnet as this Linux PC?', ['10.20.27.200', '10.20.28.9', '10.20.32.1', '10.20.40.30'], 1, '/22 means blocks of 4 in the third octet: 10.20.28.0 to 10.20.31.255.'),
  // ---- switching
  O('m2-vlan', `SW1#show vlan brief
VLAN Name                             Status    Ports
---- -------------------------------- --------- -------------------------------
1    default                          active    Fa0/3, Fa0/4, Gi0/2
10   SALES                            active    Fa0/1
20   HR                               active    Fa0/2`, 'Port Gi0/1 of this switch works, but it is not in the list. Why?', ['It is shut down', 'It is a trunk', 'It is in VLAN 1', 'It is err-disabled'], 1, 'show vlan brief lists only access ports. A working trunk is shown by "show interfaces trunk".'),
  O('m2-trunk', `SW1#show interfaces trunk
Port        Mode         Encapsulation  Status        Native vlan
Gi0/1       on           802.1q         trunking      1

Port        Vlans allowed on trunk
Gi0/1       10,20

Port        Vlans allowed and active in management domain
Gi0/1       10`, 'Hosts in VLAN 20 on SW1 cannot reach VLAN 20 on SW2. What is the problem on SW1?', ['VLAN 20 is not allowed on the trunk', 'VLAN 20 does not exist on SW1', 'The native VLAN is wrong', 'The trunk is down'], 1, 'VLAN 20 is allowed, but not "active": it has not been created (or is shut down) on this switch.'),
  O('m2-native', `%CDP-4-NATIVE_VLAN_MISMATCH: Native VLAN mismatch discovered on GigabitEthernet0/1 (1), with SW2 GigabitEthernet0/1 (99).`, 'Which command on SW1 removes this problem?', ['interface g0/1, switchport access vlan 99', 'interface g0/1, switchport trunk native vlan 99', 'vlan 99, name NATIVE', 'interface g0/1, no switchport'], 1, 'SW1 uses VLAN 1, SW2 uses VLAN 99. Both ends of a trunk need the same native VLAN.'),
  O('m2-etherchannel', `SW1#show etherchannel summary
Flags:  D - down        P - bundled in port-channel
        I - stand-alone s - suspended
        S - Layer2      U - in use
Group  Port-channel  Protocol    Ports
------+-------------+-----------+-----------------------------
1      Po1(SU)         LACP      Gi0/1(P)    Gi0/2(s)`, 'What is true?', ['Both ports carry traffic in the channel', 'Gi0/2 does not take part, for example because its settings differ from Gi0/1', 'The channel is down', 'PAgP is used'], 1, 'P = bundled, s = suspended. Speed, duplex, mode and VLANs of all member ports must be the same.'),
  O('m2-lacp', `SW1: interface range g0/1 - 2, channel-group 1 mode passive
SW2: interface range g0/1 - 2, channel-group 1 mode passive

SW1#show etherchannel summary
1      Po1(SD)         LACP      Gi0/1(I)    Gi0/2(I)`, 'What repairs the channel?', ['Mode "on" on SW1 only', 'Mode "active" on at least one side', 'Mode "desirable" on SW1', 'A second channel-group'], 1, 'Two passive ends both wait. One end must be active.'),
  O('m2-stp', `SW2#show spanning-tree vlan 10
VLAN0010
  Root ID    Priority    24586
             Address     00a1.0000.1111
             Cost        4
             Port        25 (GigabitEthernet0/1)
  Bridge ID  Priority    32778  (priority 32768 sys-id-ext 10)
             Address     00a1.0000.2222

Interface           Role Sts Cost      Prio.Nbr Type
------------------- ---- --- --------- -------- ------
Gi0/1               Root FWD 4         128.25   P2p
Gi0/2               Altn BLK 4         128.26   P2p`, 'Which statement is right?', ['SW2 is the root bridge', 'The root bridge is reached over Gi0/1, and Gi0/2 is the reserve', 'Gi0/2 is broken', 'The root bridge has the priority 32778'], 1, 'Root port Gi0/1, alternate port Gi0/2 (blocked). The root has priority 24586 = 24576 + VLAN 10.'),
  O('m2-stp', `SW1  priority 32778  address 00a1.0000.3333
SW2  priority 32778  address 00a1.0000.1111
SW3  priority 28682  address 00a1.0000.9999`, 'Which switch becomes the root bridge of VLAN 10?', ['SW1', 'SW2', 'SW3', 'The one that starts first'], 2, 'The lowest priority wins first. The MAC address decides only between equal priorities.'),
  O('m2-rstp', `%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port Fa0/7 with BPDU Guard enabled. Disabling port.
%PM-4-ERR_DISABLE: bpduguard error detected on Fa0/7, putting Fa0/7 in err-disable state`, 'What probably happened?', ['A PC with a virus is on Fa0/7', 'Somebody connected a switch to the PC port Fa0/7', 'Fa0/7 is a trunk', 'The cable on Fa0/7 is broken'], 1, 'Only switches send BPDUs. Remove the switch, then "shutdown" and "no shutdown" on the port.'),
  O('m2-cdp', `R1#show cdp neighbors
Device ID    Local Intrfce    Holdtme     Capability  Platform    Port ID
SW1          Gig 0/0          169         S           2960        Gig 0/1
R2           Gig 0/1          162         R           C2900       Gig 0/2`, 'Which port of R2 is connected to R1?', ['Gi0/0', 'Gi0/1', 'Gi0/2', 'You cannot see it here'], 2, '"Port ID" is the port of the neighbour, "Local Intrfce" the own port.'),
  O('m2-access', `SW1#show interfaces fa0/8 switchport
Name: Fa0/8
Switchport: Enabled
Administrative Mode: static access
Operational Mode: static access
Access Mode VLAN: 30 (Inactive)
Voice VLAN: none`, 'A PC on Fa0/8 reaches nobody. What do you do?', ['Create VLAN 30', 'Set the port to trunk', 'Set the voice VLAN', 'Reload the switch'], 0, '"Inactive": the port is in VLAN 30, but this VLAN does not exist (or is shut down) on the switch.'),
  // ---- routing
  O('m3-rtable', `R1#show ip route
S*    0.0.0.0/0 [1/0] via 203.0.113.1
O     10.0.0.0/8 [110/20] via 10.9.9.2, 00:12:01, GigabitEthernet0/1
O     10.1.0.0/16 [110/30] via 10.9.9.6, 00:12:01, GigabitEthernet0/2
S     10.1.5.0/24 [1/0] via 10.9.9.10`, 'Where does R1 send a packet to 10.1.6.20?', ['203.0.113.1', '10.9.9.2', '10.9.9.6', '10.9.9.10'], 2, 'Longest match: 10.1.0.0/16 fits, 10.1.5.0/24 does not contain 10.1.6.20.'),
  O('m3-rtable', `O     172.16.8.0/22 [110/65] via 10.0.0.2, 00:05:11, Serial0/1/0`, 'What do the two numbers in [110/65] mean?', ['Metric 110, administrative distance 65', 'Administrative distance 110, metric (cost) 65', 'Process 110, area 65', 'VLAN 110, cost 65'], 1, 'First the administrative distance (110 = OSPF), then the metric.'),
  O('m3-lpm', `S     192.168.0.0/16 [1/0] via 10.0.0.1
S     192.168.4.0/22 [1/0] via 10.0.0.2
S     192.168.5.0/24 [1/0] via 10.0.0.3
S     192.168.5.128/25 [1/0] via 10.0.0.4`, 'Which next hop is used for 192.168.5.100?', ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4'], 2, '192.168.5.128/25 starts at .128, so .100 is not in it. The longest route that fits is 192.168.5.0/24.'),
  O('m3-static', `R1(config)#ip route 10.5.5.0 255.255.255.0 10.0.0.9
R1(config)#end
R1#show ip route static

R1#show ip interface brief | include up
GigabitEthernet0/0     192.168.1.1     YES manual up                    up
GigabitEthernet0/1     10.0.1.1        YES manual up                    up`, 'Both interfaces have the mask 255.255.255.0. Why is the static route not in the table?', ['Static routes are shown only after a reload', 'R1 does not know how to reach the next hop 10.0.0.9', 'The distance is too high', 'The mask is wrong for a class A network'], 1, 'The next hop must be reachable. 10.0.0.9 is in no connected network of R1.'),
  O('m3-floating', `ip route 0.0.0.0 0.0.0.0 203.0.113.1
ip route 0.0.0.0 0.0.0.0 198.51.100.1 10`, 'What is the job of the second line?', ['Load sharing over both providers', 'A backup that is used only when the first route is gone', 'It overwrites the first line', 'It is an error'], 1, 'Its distance 10 is worse than 1: a floating static route.'),
  O('m3-ospf', `R1#show ip ospf neighbor
Neighbor ID     Pri   State           Dead Time   Address         Interface
2.2.2.2           1   FULL/DR         00:00:34    10.0.0.2        GigabitEthernet0/0
3.3.3.3           1   2WAY/DROTHER    00:00:31    10.0.0.3        GigabitEthernet0/0
4.4.4.4           1   FULL/BDR        00:00:38    10.0.0.4        GigabitEthernet0/0`, 'Is something wrong with the neighbour 3.3.3.3?', ['Yes, the MTU differs', 'Yes, the area is wrong', 'No. Two DROTHER routers stay in 2WAY', 'No, it is just starting'], 2, 'On Ethernet a DROTHER becomes FULL only with DR and BDR. 2WAY with the others is normal.'),
  O('m3-ospf-single', `R1#show ip ospf interface g0/0
GigabitEthernet0/0 is up, line protocol is up
  Internet Address 10.0.0.1/30, Area 0
  Timer intervals configured, Hello 10, Dead 40, Wait 40, Retransmit 5

R2#show ip ospf interface g0/0
GigabitEthernet0/0 is up, line protocol is up
  Internet Address 10.0.0.2/30, Area 0
  Timer intervals configured, Hello 5, Dead 20, Wait 20, Retransmit 5`, 'R1 and R2 do not become neighbours. Why?', ['Different areas', 'Different subnets', 'Different hello and dead timers', 'The router IDs are missing'], 2, 'Hello and dead interval must be the same on both sides.'),
  O('m3-ospf-single', `router ospf 1
 router-id 1.1.1.1
 network 192.168.0.0 0.0.3.255 area 0`, 'Which interface address takes part in OSPF?', ['192.168.4.1', '192.168.3.254', '192.168.10.1', '192.169.0.1'], 1, 'Wildcard 0.0.3.255: 192.168.0.0 to 192.168.3.255.'),
  O('m3-ospf-single', `R1#show ip protocols
Routing Protocol is "ospf 1"
  Router ID 1.1.1.1
  Routing for Networks:
    10.0.0.0 0.0.0.255 area 0
  Passive Interface(s):
    GigabitEthernet0/0
R1#show ip interface brief | include 10.0.0
GigabitEthernet0/0     10.0.0.1        YES manual up                    up`, 'R1 has no OSPF neighbour on Gi0/0, although R2 is there. What is the reason?', ['Gi0/0 is not in OSPF', 'Gi0/0 is passive and sends no Hellos', 'The router ID is wrong', 'OSPF needs a static route first'], 1, 'A passive interface is advertised, but no neighbour can be found on it.'),
  O('m3-fhrp', `R1#show standby brief
                     P indicates configured to preempt.
Interface   Grp  Pri P State    Active          Standby         Virtual IP
Gi0/0       1    110 P Active   local           192.168.1.3     192.168.1.1`, 'Which address must the PCs use as default gateway?', ['192.168.1.3', '192.168.1.1', 'The address of R1 on Gi0/0', '192.168.1.110'], 1, 'The virtual IP. It moves to the other router when R1 fails.'),
  O('m7-vrrp', `R2#show vrrp brief
Interface          Grp Pri Time  Own Pre State   Master addr     Group addr
Gi0/0              5   100 3609       Y  Backup  192.168.5.2     192.168.5.1`, 'What does R2 do at the moment?', ['It forwards the packets of the PCs', 'It waits; 192.168.5.2 is the master', 'It is not in the group', 'It has a wrong address'], 1, 'State Backup: the master 192.168.5.2 answers for the group address 192.168.5.1.'),
  O('m7-ospfv3', `R1#show ipv6 route ospf
O   2001:DB8:3::/64 [110/2]
     via FE80::2, GigabitEthernet0/1`, 'What kind of address is the next hop?', ['Global unicast', 'Unique local', 'Link-local', 'Multicast'], 2, 'OSPFv3 uses the link-local address (FE80::/10) of the neighbour. That is why the interface is always named, too.'),
  O('m7-ipv6ts', `C:\\>ipconfig
   Link-local IPv6 Address . . . . . : fe80::2a1:c9ff:fe41:e401
   IPv6 Address. . . . . . . . . . . :
   Default Gateway . . . . . . . . . :`, 'The PC should get its address with SLAAC. What do you check first on the router?', ['ipv6 unicast-routing', 'ip helper-address', 'the DHCP pool', 'the access list 10'], 0, 'Without "ipv6 unicast-routing" the router sends no router advertisements, so SLAAC cannot work.'),
  // ---- services and security
  O('m4-dhcp', `R1#show running-config | section dhcp
ip dhcp excluded-address 192.168.1.1 192.168.1.254
ip dhcp pool LAN
 network 192.168.1.0 255.255.255.0
 default-router 192.168.1.1`, 'No PC gets an address. Why?', ['The gateway is missing', 'All addresses of the pool are excluded', 'The mask is wrong', 'The pool needs a DNS server'], 1, '.1 to .254 are excluded: nothing is left to give.'),
  O('m7-dhcpts', `R1#show running-config interface g0/1
interface GigabitEthernet0/1
 ip address 10.20.0.1 255.255.255.0
 ip helper-address 10.99.0.5`, 'What does R1 do with a DHCPDISCOVER that comes in on Gi0/1?', ['It drops it, because broadcasts are not routed', 'It sends it as unicast to 10.99.0.5 and writes 10.20.0.1 into the relay field', 'It answers itself with an address', 'It sends it out of all interfaces'], 1, 'The relay address (giaddr) tells the server from which pool the address must come.'),
  O('m4-pat', `R1#show ip nat translations
Pro  Inside global         Inside local          Outside local         Outside global
tcp  203.0.113.2:1025      192.168.1.10:49152    198.51.100.7:443      198.51.100.7:443
tcp  203.0.113.2:1026      192.168.1.11:49152    198.51.100.7:443      198.51.100.7:443`, 'How does R1 know which PC an answer belongs to?', ['By the source address', 'By the destination port 1025 or 1026', 'By the MAC address', 'By the TTL'], 1, 'Both PCs share one public address. With PAT (overload) the port makes the difference.'),
  O('m4-nat', `interface GigabitEthernet0/0
 ip address 192.168.1.1 255.255.255.0
 ip nat inside
interface GigabitEthernet0/1
 ip address 203.0.113.2 255.255.255.252
ip nat inside source list 1 interface GigabitEthernet0/1 overload
access-list 1 permit 192.168.1.0 0.0.0.255`, 'The PCs have no Internet. What is missing?', ['ip nat outside on Gi0/1', 'A NAT pool', 'ip nat inside on Gi0/1', 'The word "overload"'], 0, 'NAT works only between an inside and an outside interface.'),
  O('m5-acl', `R1#show access-lists
Extended IP access list 100
    10 permit tcp any host 10.1.1.10 eq www (25 matches)
    20 permit tcp any host 10.1.1.10 eq 443 (8 matches)`, 'This list is used inbound on the port to the users. Can they still ping 10.1.1.10?', ['Yes, ping is always allowed', 'No, the invisible "deny ip any any" at the end drops it', 'Yes, because line 10 permits the host', 'Only with a permit in the other direction'], 1, 'Every access list ends with an implicit deny. ICMP fits no line.'),
  O('m5-acl', `Standard IP access list 10
    10 permit any
    20 deny   192.168.5.0 0.0.0.255`, 'Is 192.168.5.7 blocked?', ['Yes, by line 20', 'No, line 10 fits first', 'Yes, by the implicit deny', 'Only on even addresses'], 1, 'The list is read from the top, the first fit decides. The special line must stand before "permit any".'),
  O('m5-acl', `access-list 110 deny tcp 192.168.1.0 0.0.0.255 any eq 23
access-list 110 permit ip any any`, 'What does the list do for the network 192.168.1.0/24?', ['It blocks SSH', 'It blocks Telnet to everywhere and allows the rest', 'It blocks everything', 'It allows only Telnet'], 1, 'TCP 23 is Telnet. Everything else fits the second line.'),
  O('m5-portsec', `SW1#show port-security interface fa0/3
Port Security              : Enabled
Port Status                : Secure-shutdown
Violation Mode             : Shutdown
Maximum MAC Addresses      : 1
Total MAC Addresses        : 1
Last Source Address:Vlan   : 0011.2222.dddd:10
Security Violation Count   : 1`, 'What must the admin do after the foreign PC is gone?', ['Nothing, the port opens by itself at once', 'shutdown, then no shutdown on Fa0/3', 'Reload the switch', 'Delete VLAN 10'], 1, 'Secure-shutdown = err-disabled. It stays closed until somebody opens it (or errdisable recovery is set).'),
  O('m5-dhcp-snooping', `SW1#show ip dhcp snooping
Switch DHCP snooping is enabled
DHCP snooping is configured on following VLANs:
10
Interface                Trusted     Rate limit (pps)
------------------------ ------- ----------------`, 'Since DHCP snooping is on, nobody in VLAN 10 gets an address. The server is behind Gi0/1. What is missing?', ['ip dhcp snooping vlan 1', 'ip dhcp snooping trust on Gi0/1', 'ip helper-address on Gi0/1', 'switchport port-security on Gi0/1'], 1, 'No port is trusted, so the offers of the real server are dropped, too.'),
  O('m4-ssh', `R1#show running-config | section line vty
line vty 0 4
 login
 transport input ssh`, 'SSH asks for a password and refuses every user. What is the right change?', ['login local on the VTY lines', 'transport input all', 'enable secret', 'no login'], 0, 'SSH needs a user name: "login local" uses the local users ("username ... secret ...").'),
  O('m7-aaa', `R1#show running-config | include aaa
aaa new-model
aaa authentication login default group radius local`, 'The RADIUS server is switched off. Can the admin still log in?', ['No, never', 'Yes, with a user that is stored on R1', 'Yes, without any password', 'Only at the console'], 1, 'When no server answers, the next method is used: local. If the server says "no", the next method is NOT tried.'),
  O('m4-syslog', `%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/1, changed state to down`, 'Which severity has this message?', ['1 (alert)', '3 (error)', '5 (notification)', '7 (debugging)'], 2, 'The number after the facility: %LINEPROTO-5. Lower numbers are more serious.'),
  O('m4-ntp', `R1#show ntp status
Clock is unsynchronized, stratum 16, no reference clock`, 'What does stratum 16 mean?', ['A very exact clock', 'The device has no valid time source', 'The server is 16 hops away', '16 servers are known'], 1, 'Stratum 16 = not synchronized. Check the way to the NTP server and UDP 123.'),
  O('m4-snmp', `C:\\>snmpget -v 2c -c public 10.0.0.1 sysName.0
Timeout: No Response from 10.0.0.1
C:\\>ping 10.0.0.1
Reply from 10.0.0.1: bytes=32 time<1ms TTL=255`, 'What is the most likely reason?', ['The router is off', 'The community "public" is not right', 'The cable is broken', 'TCP 161 is blocked'], 1, 'The router works. With a wrong community it stays silent. (SNMP uses UDP 161, not TCP.)'),
  O('m7-dnsrec', `C:\\>nslookup -type=mx shala.local
shala.local  MX preference = 20, mail exchanger = mail2.shala.local
shala.local  MX preference = 10, mail exchanger = mail1.shala.local`, 'Which server gets the e-mails first?', ['mail2, because 20 is higher', 'mail1, because 10 is lower', 'Both at the same time', 'The first one in the list'], 1, 'The lowest preference is tried first.'),
  O('m7-tools', `C:\\>tracert 10.8.0.5
  1    <1 ms    <1 ms    <1 ms  192.168.1.1
  2     2 ms     2 ms     2 ms  10.0.0.2
  3     *        *        *     Request timed out.
  4     *        *        *     Request timed out.`, 'Where do you look first?', ['At the PC', 'At 192.168.1.1', 'At 10.0.0.2 and the router after it', 'At the DNS server'], 2, 'The packets reach 10.0.0.2. After that something is wrong: a missing route there, or no way back.'),
  O('m6-json', `{
  "name": "GigabitEthernet0/1",
  "enabled": true,
  "ipv4": { "address": [ { "ip": "10.0.0.1", "netmask": "255.255.255.0" } ] }
}`, 'What is the value of "address"?', ['A string', 'An array (list) with one object', 'A number', 'A boolean'], 1, 'Square brackets are an array, curly brackets an object. "enabled" is a boolean.'),
  O('m7-ansible', `PLAY RECAP *********************************************
SW1   : ok=3  changed=1  unreachable=0  failed=0
SW2   : ok=3  changed=0  unreachable=0  failed=0
SW3   : ok=0  changed=0  unreachable=1  failed=0`, 'What do you know about SW2?', ['It was not reached', 'It already had the wanted configuration', 'A task failed', 'It must be restarted'], 1, 'ok=3, changed=0: every task was checked and nothing had to be changed.'),
  O('m8-framerelay', `R1#show frame-relay pvc 103
DLCI = 103, DLCI USAGE = LOCAL, PVC STATUS = INACTIVE, INTERFACE = Serial0/1/0`, 'Where is the problem?', ['The provider does not know DLCI 103', 'At the other end of the circuit', 'At the interface Serial0/1/0 of R1', 'There is none'], 1, 'INACTIVE: the own side is fine, the other end is not. DELETED would mean an unknown DLCI.'),
  O('m8-ppp', `R1: username R2 password Serial123
R2: username R1 password serial123
R1#show interfaces s0/1/0
Serial0/1/0 is up, line protocol is down`, 'PPP with CHAP is set on both ends. What is wrong?', ['The clock rate is missing', 'The passwords are not the same', 'The user names are wrong', 'CHAP needs a RADIUS server'], 1, 'Capital letters count: Serial123 is not serial123.'),
];

export const DRAG_QUESTIONS: X[] = [
  D('m1-osi', 'Drag each item to its OSI layer.', ['Layer 1 Physical', 'Layer 2 Data link', 'Layer 3 Network', 'Layer 4 Transport'], [['IP address', 2], ['MAC address', 1], ['UTP cable', 0], ['TCP port', 3], ['Router', 2], ['Frame', 1]], 'Cables are layer 1, MAC addresses and frames layer 2, IP addresses and routing layer 3, ports layer 4.'),
  D('m1-osi', 'Put the steps of encapsulation into the right order.', ['1', '2', '3', '4'], [['Data becomes a segment', 0], ['The segment becomes a packet', 1], ['The packet becomes a frame', 2], ['The frame becomes bits', 3]], 'From the top down: segment (4), packet (3), frame (2), bits (1).'),
  D('m1-tcpudp', 'Drag each statement to TCP or UDP.', ['TCP', 'UDP'], [['Three-way handshake', 0], ['Lost data is sent again', 0], ['Used by DNS queries and voice', 1], ['8-byte header', 1], ['Used by HTTPS and SSH', 0]], 'TCP is reliable and needs a connection. UDP is small and quick, without any guarantee.'),
  D('m1-tcpudp', 'Drag each port number to its service.', ['SSH', 'DNS', 'HTTPS', 'SNMP', 'TFTP'], [['22', 0], ['53', 1], ['443', 2], ['161', 3], ['69', 4], ['23', -1]], 'Port 23 is Telnet and belongs to no box.'),
  D('m1-ipv6', 'Drag each address to its type.', ['Link-local', 'Unique local', 'Global unicast', 'Multicast'], [['FE80::1', 0], ['FD12:3456::1', 1], ['2001:DB8::5', 2], ['FF02::1', 3]], 'FE80::/10 link-local, FC00::/7 unique local, 2000::/3 global, FF00::/8 multicast.'),
  D('m1-ipv4', 'Drag each mask to its prefix length.', ['/22', '/26', '/28', '/30'], [['255.255.252.0', 0], ['255.255.255.192', 1], ['255.255.255.240', 2], ['255.255.255.252', 3], ['255.255.255.248', -1]], '255.255.255.248 is /29.'),
  D('m1-cabling', 'Which cable is used (without auto-MDIX)?', ['Straight-through', 'Crossover', 'Rollover (console)'], [['PC to switch', 0], ['Router to switch', 0], ['Switch to switch', 1], ['PC to router', 1], ['Laptop to console port', 2]], 'Unlike devices: straight-through. Like devices: crossover. PC and router count as alike.'),
  D('m1-virtual', 'Drag each statement to the right side.', ['Virtual machine', 'Container'], [['Has its own operating system', 0], ['Runs on a hypervisor', 0], ['Shares the kernel of the host', 1], ['Starts within a second or two', 1]], 'A container packs only the program and its files. A VM is a whole computer.'),
  D('m1-wireless', 'Drag each property to its Wi-Fi band.', ['2.4 GHz', '5 GHz'], [['Longer range', 0], ['Only three channels without overlap', 0], ['Many more channels', 1], ['More speed at a short distance', 1]], '2.4 GHz goes further through walls, 5 GHz has more room and speed.'),
  D('m2-stp', 'Drag each role to its description.', ['Root port', 'Designated port', 'Alternate port'], [['Best way of this switch to the root bridge', 0], ['Forwards for a network segment', 1], ['Blocked reserve way to the root', 2]], 'Each switch except the root has exactly one root port.'),
  D('m2-stp', 'In which order does spanning tree decide?', ['First', 'Second', 'Third'], [['Lowest path cost to the root', 0], ['Lowest bridge ID of the neighbour', 1], ['Lowest port ID of the neighbour', 2]], 'Cost, then the bridge ID of the sender, then its port ID.'),
  D('m2-rstp', 'Drag each protection to what it does.', ['PortFast', 'BPDU guard', 'Root guard'], [['The port forwards at once', 0], ['The port is closed when a switch is connected', 1], ['The port is blocked when a better root shows up', 2]], 'PortFast and BPDU guard for PC ports, root guard towards switches that must never become root.'),
  D('m2-lacp', 'Will this pair of modes build an EtherChannel?', ['Yes', 'No'], [['active + passive', 0], ['active + active', 0], ['on + on', 0], ['passive + passive', 1], ['on + active', 1]], 'Two passive ends wait for each other. "on" speaks no protocol and fits only "on".'),
  D('m2-trunk', 'Put the commands for a trunk with VLAN 10 and 20 into a useful order.', ['1', '2', '3', '4'], [['interface g0/1', 0], ['switchport trunk encapsulation dot1q', 1], ['switchport mode trunk', 2], ['switchport trunk allowed vlan 10,20', 3], ['switchport access vlan 10', -1]], 'On switches that also know ISL the encapsulation comes before "mode trunk". The access VLAN is for access ports.'),
  D('m2-wlan-arch', 'Who does what with a lightweight access point (split MAC)?', ['Access point', 'Wireless controller (WLC)'], [['Sends beacons', 0], ['Encrypts the radio frames', 0], ['Roaming and authentication', 1], ['Channel and power for the whole building', 1]], 'Everything in real time stays in the access point, the management is in the controller.'),
  D('m3-rtable', 'Drag each source of a route to its administrative distance.', ['0', '1', '90', '110', '120'], [['Connected', 0], ['Static', 1], ['EIGRP (internal)', 2], ['OSPF', 3], ['RIP', 4]], 'The lowest distance is believed most.'),
  D('m3-ospf', 'Put the OSPF states into the right order.', ['1', '2', '3', '4', '5'], [['Init', 0], ['2-Way', 1], ['ExStart', 2], ['Exchange and Loading', 3], ['Full', 4]], 'Down, Init, 2-Way, ExStart, Exchange, Loading, Full.'),
  D('m3-ospf-single', 'Must it be the same on two OSPF neighbours?', ['Must be the same', 'May be different'], [['Area number', 0], ['Hello and dead timers', 0], ['Subnet and mask of the link', 0], ['Process number', 1], ['Router ID', 1]], 'The process number is only local, and the router ID must even be different.'),
  D('m3-fhrp', 'Drag each statement to its protocol.', ['HSRP', 'VRRP'], [['Cisco only', 0], ['States Active and Standby', 0], ['Open standard', 1], ['Master and Backup', 1], ['Preempt is on by default', 1]], 'HSRP needs the command "standby 1 preempt", VRRP preempts by itself.'),
  D('m3-static', 'Drag each command to its kind of route.', ['Default route', 'Floating static route', 'Host route'], [['ip route 0.0.0.0 0.0.0.0 10.0.0.1', 0], ['ip route 10.5.0.0 255.255.0.0 10.0.0.1 200', 1], ['ip route 10.5.5.5 255.255.255.255 10.0.0.1', 2]], 'The number at the end is the distance. /32 is one single host.'),
  D('m4-dhcp', 'Put the DHCP messages into the right order.', ['1', '2', '3', '4'], [['Discover', 0], ['Offer', 1], ['Request', 2], ['Acknowledge', 3], ['Release', -1]], 'DORA. Release gives an address back.'),
  D('m4-nat', 'Drag each address to its NAT name. PC 192.168.1.5 opens 198.51.100.9, the router uses 203.0.113.2.', ['Inside local', 'Inside global', 'Outside global'], [['192.168.1.5', 0], ['203.0.113.2', 1], ['198.51.100.9', 2]], 'Inside = your network, local = as seen inside, global = as seen in the Internet.'),
  D('m4-syslog', 'Order the Syslog levels, the most serious first.', ['1', '2', '3', '4'], [['Emergency', 0], ['Error', 1], ['Notification', 2], ['Debugging', 3]], '0 emergency, 3 error, 5 notification, 7 debugging.'),
  D('m4-qos', 'Drag each word to its meaning.', ['Classification', 'Policing', 'Shaping', 'Queuing'], [['Which traffic is this?', 0], ['Drops what is over the limit', 1], ['Stores what is over the limit and sends it later', 2], ['Who goes first when the line is full?', 3]], 'Policing cuts, shaping smooths.'),
  D('m5-aaa', 'Drag each question to the right A.', ['Authentication', 'Authorization', 'Accounting'], [['Who are you?', 0], ['What may you do?', 1], ['What did you do, and when?', 2]], 'First who, then what, and everything is written down.'),
  D('m7-aaa', 'Drag each statement to RADIUS or TACACS+.', ['RADIUS', 'TACACS+'], [['UDP 1812 and 1813', 0], ['Encrypts only the password', 0], ['Often used for Wi-Fi and 802.1X', 0], ['TCP 49', 1], ['Can allow or forbid single commands', 1]], 'TACACS+ separates authentication and authorization. It is common for the login of admins.'),
  D('m5-dai', 'Drag each attack to its protection.', ['DHCP snooping', 'Dynamic ARP Inspection', 'Port security', 'BPDU guard'], [['Wrong DHCP server', 0], ['Forged ARP answers', 1], ['Thousands of false MAC addresses', 2], ['Foreign switch on a PC port', 3]], 'DAI uses the binding table that DHCP snooping makes.'),
  D('m5-vpn', 'Drag each statement to its VPN type.', ['Site-to-site', 'Remote access'], [['Connects two offices', 0], ['The PCs know nothing of it', 0], ['A program on the laptop', 1], ['For people who work at home', 1]], 'Site-to-site runs between two routers or firewalls.'),
  D('m5-concepts', 'Drag each example to its word.', ['Vulnerability', 'Threat', 'Exploit', 'Mitigation'], [['Old software with a known hole', 0], ['A criminal who wants the data', 1], ['The program that uses the hole', 2], ['Installing the update', 3]], 'The weakness, who could use it, the tool, and the remedy.'),
  D('m6-rest', 'Drag each HTTP method to its CRUD action.', ['Create', 'Read', 'Update', 'Delete'], [['POST', 0], ['GET', 1], ['PUT or PATCH', 2], ['DELETE', 3]], 'POST makes something new, GET only reads.'),
  D('m6-sdn', 'Drag each job to its plane.', ['Control plane', 'Data plane', 'Management plane'], [['OSPF calculates routes', 0], ['A frame is sent out of a port', 1], ['Login with SSH', 2], ['The MAC table is learned', 0]], 'Control: deciding. Data: forwarding. Management: the admin.'),
  D('m7-dnsrec', 'Drag each DNS record to its job.', ['A', 'AAAA', 'MX', 'CNAME', 'PTR'], [['Name to IPv4 address', 0], ['Name to IPv6 address', 1], ['Mail server of a domain', 2], ['Second name for a name', 3], ['Address to name', 4]], 'PTR is the way back, used by "nslookup 10.0.0.5".'),
  D('m7-prompt', 'Drag each sentence to the part of a prompt.', ['Persona', 'Context', 'Task', 'Output format'], [['You are a senior network engineer.', 0], ['Two 2960 switches, VLAN 10 and 20.', 1], ['Write the configuration of the trunk.', 2], ['Only commands, no explanation.', 3]], 'The clearer the four parts, the better the answer.'),
  D('m7-manage', 'Drag each description to its way of managing a network.', ['Command line on each device', 'Controller', 'Infrastructure as code'], [['One admin, one SSH window, one switch', 0], ['A web page for the whole campus', 1], ['Text files in Git, applied by a tool', 2]], 'Big networks mix all three.'),
  D('m8-recovery', 'Put the steps of a password recovery on a router into the right order.', ['1', '2', '3', '4', '5'], [['Break, confreg 0x2142, reset', 0], ['copy startup-config running-config', 1], ['enable secret NEW', 2], ['config-register 0x2102', 3], ['copy running-config startup-config', 4]], 'If you save too early, the old configuration is lost.'),
];
