**What is new in 2.23.0: translate selected text**

- **Windows app:** select any text and right-click it: copy it, or **translate it to Hindi or Hinglish**. With the AI assistant set up, the translation appears right in the app. Google Translate always works, it opens in your web browser.
- In the browser version, the right-click menu of Chrome or Edge offers its own translation.
- `no ip host NAME` also works without the address.

**Also in 2.22.0: work diary**

- **Work diary** (button above the canvas): the app writes down by itself what you configure, on which device, with day and time. It does not matter if you type commands, paste them, or use the forms. Also new devices, cables, and addresses of PCs.
- **Where did I stop?** When you open a network again, a line shows your last change and your own note for the next time.
- **Looks unfinished:** ports with an address that are shut down, router ports with a cable but no address, PCs without an address, configurations that are not saved. A click opens the device.
- *Save to Notes* puts the whole diary into your Notes. Passwords are hidden, and the diary never goes into share links, lab files or results.
- **Honest limits:** the diary starts now, older work has no date. "Unfinished" is only a guess, the program does not know your plan.

**Also in 2.21.0: network controller and REST API**

- **Network Controller** (SDN): give it an SSH login and one address, and it finds your routers and switches from neighbour to neighbour (CDP) or in a range. Dashboard with health and issues, device and host lists, topology, path trace, and one configuration for many devices at once. It really logs in with SSH, so missing keys or wrong passwords stop it.
- **REST API** of the controller: ticket, network devices, interfaces, hosts, topology, health, issues, discovery, path trace, and configuration. Also the login and addresses in the way of Cisco Catalyst Center.
- **REST client** on PCs (Tools): method, address, header, body, and the JSON answer. Or use Python with requests: there is an example.
- **3 new labs** (80 now): Python with netmiko, network controller with REST API, and a smart home with rules. In English and Hinglish.
- **Honest limits:** the controller is PacketShala's own. It has the style of Cisco's controllers, but not every page and API resource.

**Also in 2.20.0: Internet of Things and Python**

- **Smart home:** 19 smart things (lamp, fan, air conditioner, heater, window, door, garage door, motion, smoke, temperature, humidity, light and water sensors, sprinkler, siren, webcam, coffee maker, fire for tests ...). They join the Wi-Fi of the new **Home Gateway** by themselves and register there, or at a server with the IoT service (user and password).
- **IoT Monitor** on phones, tablets and PCs (Tools): see and switch everything, and make **rules** ("if smoke is over 15 %, siren on and window open").
- **A real room:** temperature, humidity, light, smoke and water. Heater and air conditioner change it slowly, an open window lets the smoke out, a sprinkler puts the fire out. Button with the temperature above the canvas.
- Alt + click on a thing switches it.
- **Boards (MCU and SBC) with pins** and an IoT cable: LED, push button, potentiometer, servo motor, buzzer, LCD, and all smart things.
- **Python 3** on boards, PCs and servers with editor, examples, input() and error messages with the line number. Modules: gpio, time, json, re, math, random, **netmiko** (SSH to the simulated routers: show commands and configuration) and **requests**.
- **Honest limits:** Python runs without pip and without file writing; JavaScript and Blockly programs of Packet Tracer are not included; no sound.

**Also in 2.19.0: physical view and more devices**

- **Physical view** (button above the canvas): a world map with cities, buildings, rooms and racks. Drag things around, double-click to go inside, use your own map or floor plan as background. Switches, routers and servers stand in a rack with 42 units and show their real front with lights.
- **Distances count:** the cables get the length of their real way. A PC in the next building (over 100 m of copper) has no link any more, and Wi-Fi reaches as far as in the building.
- **New devices:** repeater (makes 180 m of copper work), bridge (learns MAC addresses), sniffer box (goes into a cable and shows every frame), coaxial splitter, TV (picture from the provider), analog phone, and Home VoIP adapter (an old phone calls IP phones).
- **Honest limits:** the bridge has no spanning tree of its own, and there is no sound in calls and TV.

**Also in 2.18.0: Hinglish everywhere**

- **All 77 labs and 28 tickets in Hinglish:** objective, every step, common errors, hints, and what was wrong. The commands are exactly the same as in English.
- **All 448 questions** have help in Hinglish: the question below the English one, and the explanation. The answers stay English, because the exam is in English. Mock exams are English only; the review explains in Hinglish again.
- **Menus and buttons in Hinglish:** *Settings → Menu language*. Technical words stay English.
- *Settings → Learning language* chooses English, Hinglish, or both, now also for labs, tickets and quiz.
- **Honest limits:** the texts of the Office Network Labs, long hints inside windows and the messages of the simulated devices stay English.

**Also in 2.17.0: labs, lessons and quiz**

- **14 new labs (now 77):** DHCP snooping and Dynamic ARP Inspection, CDP and LLDP, NTP and Syslog, SNMP version 2c and 3, floating static route, TFTP backup, PPP with CHAP, password recovery, Frame Relay, PPPoE, 802.1X, zone-based firewall, Cisco ASA, remote access VPN.
- **4 new lessons (now 115)** in English and Hinglish: serial lines with HDLC, PPP and CHAP; password recovery; Frame Relay; firewalls in practice.
- **Questions with the output of a command:** 52 new ones. You read `show` output and find the mistake, as in the new exam.
- **Drag and drop:** 35 questions, with mouse, finger or keyboard.
- **Two mock exams:** one with the weights of CCNA **v1.1** (until 2 February 2027) and one for **v2.0** (from 3 February 2027), with a result for every part of the exam. 448 questions altogether.
- **DHCP snooping like on a real switch:** it writes option 82 into the requests, and an IOS router refuses them until you type `no ip dhcp snooping information option`.
- New checks for own labs: *Output of a command* and *Enable password*.
- **Honest note:** all questions are written for PacketShala. They are not from the real exam.

**Also in 2.16.0: tools for teachers**

Everything is in *Labs → My labs → Edit*:

- **Points** for every check, a **time limit**, and a **test** mode with one submission and no solution. You choose what the student sees: every check, only the points, or nothing.
- **Locks:** no new devices or cables, no Physical tab, only the command line, no Packet flow, no AI. Single devices can be closed.
- **Own addresses for every student:** other networks in the lab, the task and the checks, made from name and roll number. A copied solution does not pass.
- **Result file:** the student saves it and sends it to you. Import the files of the whole class together: table with points, minutes and hints, all checks, the network of each student, and a table for Excel. PacketShala checks every network again on your computer, so changed points in a file are found.
- **Password of the teacher:** without it nobody opens the lab in the editor.
- **Honest limits:** the password hides the checks from ordinary students, not from an expert who takes the program apart. PacketShala does not send results by itself: the student sends the file. The clock is the one of the student's computer.

**Also in 2.15.0: Multiuser**

- **Two computers, one network:** press *Multiuser*, send a friend the code, paste the answer. The other network appears as a violet cloud on your canvas; open it and connect a cable. Ping, routing protocols, web pages, e-mail, Telnet and SSH work across it, on both computers.
- Everybody sets up the own devices. What you change on a device of the other side by Telnet or SSH reaches its owner.
- The computers talk straight with each other, encrypted, without a server. In the same Wi-Fi or LAN nothing else is needed. From home to home a public server of Google (STUN) helps to find the address, if you allow it.
- **Honest limits:** two computers at a time. Some company networks and routers do not allow direct connections. Each computer calculates the packets itself, so Packet flow shows only your own tests. Your project saves only your own part.

**Also in 2.14.0: canvas and files**

- **Clusters:** select several devices (Shift + drag) and press *Arrange → Group into a cluster*. They become one cloud; double-click it to open it again.
- **Guides while dragging:** a device jumps into line with the others. *Arrange* also puts devices in a row, a column or a grid.
- **Background picture** (*Draw → Picture*): a floor plan or a map behind the devices, paler and locked if you like. **Own icons** for devices (Info tab).
- **Device templates:** save a finished device with its modules and configuration, and place it again in any network (Info tab → *Save as template*).
- **Find a device** by name, IP or MAC address (Ctrl+F).
- **Print** (*Picture → Print*): picture, tables of addresses and cables, and the configurations; also as a PDF.
- **Share by link:** the whole network is inside the link, nothing is saved on a server. Whoever opens it gets an own copy.
- **Configuration files:** export the running-config or startup-config as `.txt`, merge a file, load a file as startup-config, and factory reset (Config tab).
- **Command line:** bigger or smaller letters, and four colour schemes.
- **Honest limits:** a very big network makes a very long link; use the file (Export) then. Clusters cannot lie inside other clusters.

**Also in 2.13.0: firewalls and security**

- **Cisco ASA with its own commands:** `nameif`, `security-level`, `route outside 0 0`, `object network` and `object-group`, `nat (inside,outside)`, `access-list` with subnet masks, `access-group`, inspection (`inspect icmp`), `dhcpd`, management with `ssh` and `aaa`, its own `show running-config`, `show nat`, `show xlate`, `show nameif`. New model: ASA 5505 with switch ports.
- **VPN:** site-to-site between an ASA and a router. **Remote access:** a PC has a VPN client, and a router (Easy VPN) or ASA lets it into the office, also from behind a home router, with split tunnel.
- **Zone-based firewall** on routers: zones, `class-map type inspect`, `policy-map type inspect`, zone pairs, and the zone self. The older **CBAC** (`ip inspect`) works too.
- **IPS** on routers: categories, signatures such as 2004 (ping), alarms and `deny-packet-inline`.
- **802.1X:** a switch port stays closed until the PC logs in, checked by a RADIUS server. With guest VLAN and VLAN for failed logins.
- **Access lists on switch ports** (port ACL).
- **Fixed:** the comment lines (`!`) of a pasted configuration no longer give "Invalid input" in the terminal.
- **36 new commands** in the Command Reference (now 506).
- New firewalls that you place are an ASA 5506-X. The simple firewall FW-4 with its rule table is still there (Physical tab), and old projects work as before.
- **Honest limits:** no real encryption is calculated. The ASA has no contexts, no failover and no web pages (ASDM, WebVPN). The IPS knows five ICMP signatures.

**Also in 2.12.0: WAN**

- **Frame Relay:** the WAN cloud is a Frame Relay switch now. Virtual circuits with DLCIs, LMI (cisco, ansi, q933a), inverse ARP, static maps, point-to-point and multipoint sub-interfaces. `show frame-relay map`, `pvc` and `lmi` tell what is wrong.
- **OSPF without broadcasts:** the network types non-broadcast and point-to-multipoint, with `neighbor`. **Split horizon** has an effect in EIGRP and RIP, and can be switched off.
- **PPPoE:** a router as server (`bba-group`, `Virtual-Template`, `ip local pool`) and as client (`interface Dialer1`, `ip address negotiated`). PCs have a PPPoE dialer, the home router can log in too, and the Internet cloud can ask for a login.
- **New devices:** DSL modem, cable modem and cell tower (4G). Phones and tablets have mobile data.
- **Dial-up:** a PC with a modem calls the phone number of a router.
- **New router cards:** HWIC-4ESW (a switch with VLANs in the router), WIC-1AM (modem), HWIC-8A (terminal server: `telnet ROUTER 2003` opens the console of another device), and HWIC-4G-LTE.
- **New cables:** phone line, coaxial and octal.
- **18 new commands** in the Command Reference (now 470).
- **Honest limits:** no congestion bits (FECN, BECN) and no traffic shaping per DLCI. A switch card runs VLANs, trunks and spanning tree, but no port security.

**Also in 2.11.0: PCs and servers can do more**

- **Real websites:** a server has several pages and pictures. Links work in the browser of a PC, and a wrong name brings "404 Not Found".
- **Login window:** when a router asks for a password, the browser of the PC shows a login window.
- **Text editor** for the files of a PC, and **IP Communicator**: a phone as a program, with a number from the router and calls to desk phones.
- **Network cards:** change the card of a PC, laptop, server or printer (Fast Ethernet, Gigabit, fibre), or add more cards. A server can stand in two networks.
- **Server services:** DHCPv6, permissions for FTP users (write, read, delete, rename, list), an own time and a key for NTP, and SOA records for DNS.
- **DNS memory:** PCs and DNS servers remember answers for five minutes. `ipconfig /displaydns` shows them, `ipconfig /flushdns` forgets them.
- **New PC commands:** `ipv6config`, `delete`, and `rename` in FTP.
- **Not yet:** the VPN client comes with the firewall part, the PPPoE dialer with the WAN part.

**Also in 2.10.0: Wi-Fi like in an office**

- **Wireless LAN Controller (WLC):** a new device. Access points in the mode *Lightweight* look for it by themselves: broadcast, DHCP option 43, the DNS name CISCO-CAPWAP-CONTROLLER, or an address that you type. When one does not join, it tells you why.
- **The web page of the controller** opens in the browser of a PC: WLANs, interfaces and VLANs, access points, FlexConnect, RADIUS servers, MAC filtering, an own DHCP server. Channels 1, 6 and 11 are given automatically. Packet flow shows the CAPWAP tunnel.
- **Security:** WEP, WPA and WPA2, with a password or as *Enterprise*. Then every user has an own login and the RADIUS server decides, over the real simulated network.
- **Radio:** channels (neighbours on the same channel make each other slow), a limited range as a circle on the canvas, signal in dBm, hidden networks, and a MAC filter.
- **Wi-Fi card** for PCs, servers and printers. The list of networks shows signal, channel and security. `netsh wlan show networks` is new too.
- **Home router:** its settings page opens in the browser of a PC (login admin / admin): Internet address with DHCP, port forwarding, DMZ, blocked websites, remote management, factory defaults. The Internet cloud now gives its customers an address.
- **Honest limits:** signal and speed come from the distance on the canvas. Walls, roaming times and WPA3 are not simulated, and the controller has a web page but no command line.

**Also in 2.9.0: full lines, QoS, and tools that watch the network**

- **Traffic that really runs:** every PC and server has a new tab **Tools**. The *Traffic generator* sends voice, video, downloads or a flood all the time. The canvas shows how full every cable is, and a ping on a full line is late or gets lost.
- **QoS with effect:** class maps and policy maps with marking, `police`, `shape`, `priority` (LLQ), `bandwidth` (CBWFQ), `fair-queue` and `random-detect`, also one policy inside another. Start a voice call and a flood on a slow line: words are missing. Give the voice its priority queue, and it is good again. `show policy-map interface` counts every class.
- **The trust border on a switch:** `mls qos` and `mls qos trust` decide which marks (DSCP) survive. The old queues work too: `priority-list`, `queue-list`, `fair-queue`.
- **Real SNMP:** routers and switches answer with their real values, with versions 1, 2c and 3 (user, password, encryption). Read them with the *MIB browser* or with `snmpget`, `snmpwalk` and `snmpset` on a PC. A set changes the device: `ifAdminStatus` shuts an interface. Traps arrive at the PC when a link fails, a neighbour is lost or somebody uses a wrong community.
- **Sniffer and SPAN:** a PC records every frame that reaches it. A switch keeps the talk of others away, until `monitor session` sends copies. RSPAN brings the copies to another switch.
- **NetFlow:** `ip flow ingress` notes who talks to whom, `show ip cache flow` and top talkers show it, and the *NetFlow collector* on a PC draws who uses the line.
- **Phone calls** show their voice quality: delay, jitter and loss.
- The lessons about QoS, SNMP, floating routes and VRFs have exercises that you can do in the simulator now.
- **33 new commands** in the Command Reference (now 452).
- **Fix:** `show interfaces` counts bytes, load and dropped packets. All packets of a TCP connection are counted, not only the first one.
- **Honest limits:** the load of a line is calculated from rates, not packet by packet. Queues work on routers; a switch only trusts or removes marks. NetFlow knows IPv4 only, and there is no Flexible NetFlow.

**Also in 2.8.0: routing with IPv6, backup ways, and much more**

- **All routing protocols for IPv6:** RIPng, EIGRP for IPv6, and OSPFv3 with stub areas, NSSA, virtual links, summaries, and redistribution between all of them. The routers show the same tables as with IPv4.
- **IPv6 from the provider:** a router gets a prefix with DHCPv6 (prefix delegation), names it (`ipv6 general-prefix`) and numbers its own networks with it. An interface can also get its address with `ipv6 address dhcp`.
- **IPv6 through IPv4 networks:** tunnels by hand, 6to4 and ISATAP, and GRE with IPv6 inside. Packets that are too big bring back "packet too big", and the sender remembers the path MTU.
- **NAT between IPv6 and IPv4** (NAT-PT), and `ip nat outside source` for two networks with the same addresses.
- **Gateways:** GLBP with several forwarders and three ways of load balancing, HSRP version 2 and HSRP for IPv6.
- **A backup internet line that works:** `ip sla` asks again and again whether an address answers, `track` follows the probe (or a route, or a list of objects), and the static route changes to the second provider although the cable of the first one is still up.
- **Policy based routing:** a route-map decides about the way of a packet: web traffic over one line, everything else over the other.
- **VRF:** several routing tables on one router. Two customers can use the same addresses.
- **MST:** one spanning tree for a group of VLANs, with regions, instances and the border to PVST switches. The spanning tree calculation was written again for this.
- **Safer routing:** EIGRP and RIP with key chains (also MD5), and `distribute-list` to keep routes out of the updates.
- **`time-range`:** lines of an access list that count only at some times of the day. The clock of the router decides.
- **54 new commands** in the Command Reference (now 419), and more than 2400 command forms in the command line.
- **Honest limits:** in a VRF there are connected and static routes only; OSPF, EIGRP, RIP and BGP run in the global table.

**Also in 2.7.0: you see every packet of the network**

- **Simulation mode** (button next to the clock, or Shift+S): the time stands still and goes on from packet to packet. The new tab **Whole network** lists everything that the devices send by themselves, with the time: BPDUs of spanning tree, CDP, LLDP, DTP, VTP, LACP, PAgP, OSPF and EIGRP hellos, RIP updates, BGP and serial keepalives, HSRP, VRRP, router advertisements, NTP. Packets that are sent at the same moment move at the same time. A filter hides what you do not need.
- **How routers become neighbours:** the test *Router neighbours* shows OSPF from INIT to FULL (hello, database description, request, update, acknowledgment), EIGRP and BGP, or the reason why they do not find each other.
- **All services show their packets:** Telnet (the password can be read!), SSH (it cannot), TFTP, FTP, SCP and SFTP copies, e-mail, RADIUS, TACACS+, Syslog, NTP, and the end of a TCP connection with FIN.
- **Own packet:** choose the program, source address, ports, TTL, size, ToS (DSCP) and "do not fragment". With it you can test access lists, a false sender or the MTU.
- **Saved tests:** keep your tests in lists, mark the ones that must fail (a guest network, for example), run all with one click, all at the same time, or again and again every few seconds. The lists are saved with the project.
- **OSI layers:** what a device reads on layer 1, 2, 3, 4 and 7 when a packet comes in, and what it writes when it goes out.
- **Headers:** every field of Ethernet, 802.1Q, ARP, IPv4, IPv6, ICMP, TCP and UDP in its place, bit by bit.
- **Challenge:** a question before every step. What will the switch do? Which route does the router take? Which MAC address comes next? You see your result at the end.
- **Honest limits:** SNMP packets come with the real SNMP in a later version. Checksums of the data and the frame are named, not calculated; the IPv4 header checksum is a real one.

**Also in 2.6.0: the network is alive**

- **The time runs.** The clock is at the bottom of the canvas. **Fast forward** (Alt+D) jumps 30 seconds, 5 minutes, 1 hour or 1 day. **Power cycle** (Alt+S) starts all devices again and tells you first what is not saved.
- **Amber lights like on a real switch:** a new port listens for 15 seconds and learns for 15 seconds before it forwards. `show spanning-tree` shows LIS, LRN and FWD, and a ping says how long it still takes. PortFast and rapid spanning tree forward at once.
- **OSPF keeps its designated router.** A better priority or a new router ID counts only after `clear ip ospf process` or a restart. Routers that start together wait 40 seconds before they elect. The same for OSPFv3.
- **HSRP and VRRP** remember who is active. When this router fails, the standby router takes over after the hold time; without `preempt` the old one does not get the role back.
- **Tables forget:** MAC addresses after 5 minutes, ARP, NAT translations (a ping after one minute), DHCP leases, port security with `aging time`. The times can be changed, for example with `mac address-table aging-time` and the new `ip nat translation ... timeout`.
- **`errdisable recovery`** opens a closed port again after the interval. Until then a port that BPDU guard has closed stays closed, as in real life.
- **DHCP by itself:** a PC asks as soon as its cable works, and renews its lease at half time.
- **Ping everybody:** `ping 192.168.1.255`, `ping 255.255.255.255`, or a group like `ping 224.0.0.5`. On a PC `ping -t` runs until Ctrl+C, so you can watch a failover.
- **More that depends on time:** `reload in 10`, `exec-timeout`, NTP, repeated CDP messages about mismatches, and `debug ip rip`, `ip ospf hello`, `eigrp packets`, `standby`, `ppp packet` and `ipv6 nd` print their lines again and again.
- **You do not want to wait?** Switch off *Real waiting times* in the menu next to Fast forward. *Check my work* in a lab never waits.
- **Fix:** `show ip nat statistics` counts hits, misses and expired translations. A VLAN interface without a working port is up/down.
- **Honest limits:** when a neighbour behind a switch fails, OSPF, EIGRP and RIP notice it at once instead of after the dead timer.

**Also in 2.5: a complete command line**

- **Fix in 2.5.1:** `interface range` and then `spanning-tree portfast` reached only the first port of the range.
- **Almost 1000 new command forms (now 1930).** All `show`, `clear`, interface, DHCP, OSPF, EIGRP, switch and AAA commands of Packet Tracer for the topics that PacketShala has. `?` explains every word and every value, at every place.
- **The start of a device is real:** boot text, Ctrl+C for ROMMON, `confreg 0x2142` for **password recovery**, `boot system`, and software images on flash: that you can copy from a TFTP server for an **upgrade**. Switches have the `switch:` prompt.
- **Debug prints what really happens:** `debug ip icmp`, `ip packet`, `arp`, `ip nat`, `ip routing`, `ip ospf adj`, `eigrp`, `ppp authentication`, `ip dhcp server packet`, `standby`, `crypto isakmp` and more. Messages have time stamps, and `terminal monitor` brings them to a Telnet session.
- **Several Telnet and SSH sessions at once:** Ctrl+Shift+6 and then x leaves a connection open, `show sessions` and `resume` bring you back. When all VTY lines are in use, the next login is refused.
- **Privilege levels 0 to 15 and parser views** work, also with `username ... privilege`, `privilege exec level` and `enable secret level`.
- **Interface settings with effect:** secondary addresses, MTU (OSPF stays in EXSTART when it differs), `no ip proxy-arp`, `no ip unreachables`, unicast RPF, `keepalive`, static ARP and MAC entries, protected ports, spanning tree cost and timers per VLAN, `default interface`.
- **DHCP:** reservations for one PC, address conflicts, lease times, several DNS servers, statistics. A PC shows everything in `ipconfig /all`.
- **Access lists** know all ICMP messages, DSCP, precedence, several ports and `log`. `no permit ...` and `resequence` edit them.
- **Routing:** static routes with name, tag, `track` and `permanent`, `ip default-network`, EIGRP stub, K values and auto-summary, RIP versions and timers, the OSPF database in detail. `show ip route` shows the real age of a route.
- **The terminal stops long outputs with `--More--`** (Space, Enter, or another key). You can switch this off below the terminal. The editing keys of IOS work too: Ctrl+A, E, U, K, P, N.
- **75 new commands** in the Command Reference (now 360).
- **Fixes:** a multi-line banner in a pasted configuration, `lease 0 12` (hours, not minutes), sub-interfaces are listed below their port, `show cdp neighbors` names the right router model, `privilege level` on a line, `clock timezone`, easier to read blue buttons.
- **Honest limits:** PacketShala is not Cisco IOS. Software images are only names with a version, there is no Cisco software inside. Some commands are stored and shown but have no effect in a simulation, for example `ip tcp window-size`; the CLI says so.

**Also in 2.4.0: a new packet flow**

- **Packets move over the cables.** An envelope goes from device to device in the direction that the packet really takes. A broadcast goes out on every cable that it reaches, so you see why everybody hears an ARP question. Every protocol has its own colour. A green tick marks the device where the packet arrived, a red X the one that dropped it.
- **Two clicks for a test:** press *Send packet* (or the P key), click the sender, then the receiver. For a ping, traceroute, web page, SSH or Telnet.
- **All steps in one list, sorted by message:** the ARP question and answer, SYN, SYN-ACK and ACK of TCP, the four DHCP messages, the DNS question, the web request. Play it at 0.5x to 4x, jump to the first or last step, use the arrow keys and Space, or hide a protocol.
- **What did this device change?** The details show every changed value as old → new: TTL, MAC addresses, VLAN tag, NAT address and port.
- **Traceroute** shows the packet for every hop and the "time exceeded" that comes back. A routing loop is named as a loop.
- **On phones** the panel is below the network, and the picture follows the packet.
- **Your choice:** *Open after each test* can be switched off, and the panel can be made wider or narrower.
- **Fix: NAT between two routers.** Static NAT and NAT pools did not work when the neighbour router asked for the MAC address of a NAT address, because nobody answered.
- **Fix: errors behind NAT.** `tracert` from a PC behind NAT showed `*` for the routers on the other side, and a ping showed a timeout instead of "unreachable".
- **Fix:** the packet flow showed a VLAN tag on access ports, and serial lines as Ethernet.
- **Honest limits:** Packet flow shows the packets of your test. What devices send by themselves (STP, CDP, OSPF hellos) is not shown, and there is no clock for the whole network as in the Simulation mode of Packet Tracer. Of four pings you see the first one that gets through.

**Also in 2.3.0: phones, e-mail and your own labs**

- **Make your own labs:** *Practical Labs > My labs*. Build the network, write the task and solve it once. PacketShala compares both networks and suggests the checks. Give your students the file without the solution. They import it here or in the [browser version](https://packetshala.github.io/app/#/labs/my), and *Check my work* tests their network.
- **IP phones:** connect the phone to the switch and the PC to the phone. Voice VLAN, PoE, DHCP option 150, `telephony-service`, `ephone-dn` and `dial-peer` work. Dial in the window of the phone, and the other phone rings. When a phone has no number, its display says why.
- **E-mail:** a server can be a mail server with its own domain and users. PCs, laptops, smartphones and tablets have an Email tab. Mail to another company needs the right MX record, as in real life.
- **Hub, smartphone and tablet** are new devices. A hub repeats every frame and works with half duplex; smartphones and tablets use only Wi-Fi.
- **Draw on the canvas:** coloured areas, circles and lines with a title, for example one area for each VLAN. **Picture** saves the whole network as a PNG image.
- **5 new labs** (now 63): hub and switch, IP phones, calls between two offices, e-mail between two companies, guest Wi-Fi. **4 new tickets** (now 28), 2 new lessons in English and Hinglish and 20 new commands in the Command Reference.
- **`telnet <address> <port>`** on a PC or router tests one TCP port, for example 25 or 80. Before, the port was ignored.
- **Fix:** a ping to the own address of a device and to 127.0.0.1 failed.
- **Fix:** dialogs opened in the wrong place on a page that was scrolled down.
- **Honest limits:** phones have no sound, only registration, numbers and the way of the voice packets are simulated. E-mail has no encryption and never leaves the simulator. The checks inside a lab file for students can be read with a text editor.

**Also in 2.2.0: advanced routing and VPN**

Everything in this version really works in the simulator, and the commands tell you why something does not come up.

- **OSPF with areas:** ABR and ASBR, stub, totally stubby and NSSA areas, virtual links, `area range`, `summary-address`, MD5 authentication, point-to-point networks and the database with LSA types 1 to 5 and 7.
- **Redistribution** between OSPF, EIGRP, RIP, BGP, static and connected routes, with route-maps and prefix lists. EIGRP can send summaries.
- **BGP:** eBGP and iBGP, AS path, `next-hop-self`, route reflectors, `show ip bgp` and `show ip bgp summary` with the reason when a neighbour does not come up.
- **VPN:** GRE tunnels (also with OSPF inside) and IPsec site-to-site, with crypto maps or `tunnel protection`. Wrong key, wrong transform set, lists that are not mirrors, NAT without an exemption: the router says what is different. The packet flow shows the outer and the inner packet.
- **Port forwarding:** `ip nat inside source static tcp ... 80 interface g0/0 8080`.
- **IPv6:** access lists (`ipv6 traffic-filter`), DHCPv6 stateful, stateless and relay, DNS, web and SSH over IPv6, `http://[2001:db8::1]/` in the browser of a PC.
- **Switches:** root guard, loop guard, BPDU filter, `show spanning-tree inconsistentports`, and VTP with server, client and transparent mode.
- **12 new labs** (now 58) and **module 8 "Advanced routing and VPN"** with 12 lessons in English and Hinglish. They go further than CCNA, so they do not count for your CCNA readiness and are not in the mock exams.
- **53 new commands** in the Command Reference, and a new ticket about OSPF keys.
- **Fix: long ways.** A ping over more than 40 routers failed with "hop limit exceeded".
- **Fix: the command line starts empty in a new lab.** Before, it still showed the text of the last lab when a device had the same name.
- **Fix:** `show ip protocols` printed a wrong mask for EIGRP networks with a wildcard mask.
- **Honest limits:** nothing is really encrypted, and IKEv2, certificates, DMVPN and remote-access VPN are not included. `monitor session` (SPAN) is accepted, but has no effect.

**Also in 2.1.0: PacketShala in the browser**

- **No download needed:** open [packetshala.github.io/app](https://packetshala.github.io/app/) and start. It is the same simulator with all labs, lessons and quizzes, on Windows, Mac, Linux, tablets and phones. After the first visit it also works without internet.
- **Your work stays with you:** the browser version saves projects, notes and progress in your browser. Settings > Export backup and Import backup move them between the browser and this Windows app.
- **Works on phones:** menu, simulator, device windows and command line fit a small screen, with keys for Tab, ? and the older commands.
- **AI assistant with Gemini:** when the free limit of the Flash model is used up, "Automatic" goes on with Flash-Lite, which has its own limit. The error message now says which limit was reached and how long to wait. The assistant also knows the new CCNA topics.
- **Fix: Ctrl+S in the simulator** now saves the project, as the button always said.
- **Fix: undo, copy, delete and the other shortcuts of the canvas** also work while a device window is open next to it.

**Also in 2.0.0: ready for the new CCNA exam (200-301 v2.0)**

Cisco changes the CCNA exam on **3 February 2027**. This version adds the new topics, with lessons, labs and commands that really work.

- **Module 7 "New in CCNA v2.0":** 18 lessons in English and Hinglish. The first one says what changes and shows for every exam topic where you learn it in PacketShala. New subjects: OSPFv3, VRRP, RADIUS and TACACS+, SCP and SFTP, DNS records, storm control and RA guard, PoE, cable problems, Windows/macOS/Linux clients, AI and agents, good prompts, Ansible.
- **10 new labs** (now 46): OSPFv3, VRRP with tracking, login with a RADIUS server, RA guard and storm control, backup with SCP, DNS records, bad cables and duplex mismatch, PoE, router as DHCP client and relay, Ansible.
- **11 new tickets** (now 23): broken and too long cables, duplex and speed mismatch, wrong DNS record, empty DHCP pool, OSPF timers, and four IPv6 tickets on a small network of their own.
- **Cables behave like real ones:** click a cable to set its length, damage it or set speed and duplex. Copper over 100 m loses packets, a duplex mismatch gives late collisions and CRC errors, different speeds take the link down. Look at `show interfaces`, `show interfaces counters errors`, `test cable-diagnostics tdr` and `show interfaces transceiver`.
- **Servers have two new services:** AAA (RADIUS and TACACS+ with clients and users) and SFTP. DNS now has A, AAAA, CNAME, MX, NS, PTR and TXT records.
- **PCs with Linux or macOS:** choose the operating system in the Config tab. The terminal then takes `ip addr`, `ip route`, `dig`, `ifconfig`, `networksetup` and more. Windows PCs also know `nslookup -type=mx`, `netstat`, `route print`, `scp`, `sftp` and others.
- **Ansible:** a Linux or macOS PC has an Ansible tab. Write a playbook and change all routers and switches of your network at once.
- **PoE:** let the switch power an access point or a camera, with a power budget. Without power the canvas shows NO POWER.
- **New commands:** `vrrp`, `track`, `standby track`, `aaa`, `radius server`, `tacacs server`, `storm-control`, `ipv6 nd raguard`, `power inline`, `ip address dhcp`, `copy running-config scp:`, `configure replace`, `ping` alone (extended ping) and many `show` commands. See the Command Reference.
- **Honest limits:** storm control has the commands and the output, but the simulator makes no traffic storm. Ansible and the Linux/macOS terminal are small versions made for practice.
- Fix: port labels no longer look crossed out when their device or cable is selected.

**Also in 1.9.9: traceroute on long paths**

- **Fix: `traceroute` on a router stopped after 15 hops.** It now goes up to 30, the default of Cisco routers, for IPv4 and IPv6 (`tracert` on a PC already did). In a line of 18 routers you see all 17 hops from the first to the last. In a routing loop it now also names the router you started from, instead of `*`.
- **Fix: a network you open no longer touches the edges of the window.** There is a small margin on every side, also when you press the F key.

**Also in 1.9.8: PacketShala has a new home**

- **The website:** [packetshala.github.io](https://packetshala.github.io/) has the download, the installation steps and screenshots. *Check for updates* in the app now looks at the new place.
- **Do you have 1.9.7 or older?** Those versions ask at the old place and find no more updates. Download PacketShala.exe once from the website and put it in place of the old file. Your networks, notes and progress stay. After that, *Update now* works as before.

**Also in 1.9.7: download PacketShala.exe directly**

- **No ZIP needed any more:** [PacketShala.exe](https://github.com/packetshala/packetshala.github.io/releases/latest/download/PacketShala.exe) can be downloaded by itself. Put it in a folder of its own, for example `Documents\PacketShala`, and double-click it. (The ZIP is still there; *Update now* in the app uses it.)
- **Fix: *Update now* in a folder with `&` or `%` in its name,** for example `R&D`. PacketShala closed for the update, did not come back and stayed on the old version. If your copy (1.9.6 or older) is in such a folder, download PacketShala.exe once and put it there in place of the old one. Your networks, notes and progress stay.

**Also in 1.9.6: safer, and ready for the Microsoft Store**

- **Security: please update.** PacketShala's local server now answers only its own window. Before, a web page open in a browser on the same computer could send requests to it while PacketShala was running, even a wrong "update" file.
- **Two copies on one computer no longer mix.** If PacketShala is already open from another folder or by another Windows user, your copy now opens with its own projects and notes instead of showing theirs.
- **Report an AI answer:** *Report* under an answer opens a page where you can tell the developer that it was wrong or inappropriate.
- **Delete all data** (Settings) now also deletes the AI chat and the saved AI key, as its name says.
- New [privacy policy](https://github.com/packetshala/packetshala.github.io/blob/main/PRIVACY.md), also linked in *Settings > About*. In short: no account, no tracking, your work stays on your computer.
- The browser tab shows the PacketShala logo.
- For the coming Microsoft Store edition: it keeps its data in its own Windows app folder, and the Store installs its updates.

**Also in 1.9.5: move port labels**

- **Drag a port label** on a cable (for example `Fa0/0`) to wherever it is easiest to read. It keeps its place when you move the devices, it is saved with the network, and **Ctrl+Z** undoes the move. A label moved away from its cable stays joined to its port by a thin dotted line.
- **Double-click a moved label** to put it back in its automatic place.
- Fix: clicking a port label no longer selects its cable.

**Also in 1.9.4: see which device a port label belongs to**

- **Point the mouse at a port label** on a cable (for example `Fa0/1`): the label turns blue, a dotted arrow goes from it to its device and that device lights up. The tooltip names it in full, for example "FastEthernet0/1 of Switch1". Useful when two labels sit close together on a short cable.

**Also in 1.9.3: a clear message for Packet Tracer files**

- **Import** in the simulator now lets you pick a Packet Tracer `.pkt` or `.pka` file and then says plainly why it cannot be opened, instead of a confusing error. Packet Tracer files are encrypted in Cisco's own format, and PacketShala does not read them. To bring a Packet Tracer lab over: build the same network in PacketShala, then in Packet Tracer copy each device's `show running-config` and paste it into the PacketShala CLI (all lines run one after another).
- Long messages at the bottom of the screen now stay up long enough to read (up to 15 seconds).

**Also in 1.9.2: clear port and IP labels when you use many routers**

Every router of one model has the same port names (Gi0/0, Gi0/1, Gi0/2 ...), just like real Cisco routers, so with two or three routers it is easy to mix up which port and which IP address belongs where. PacketShala now helps with that:

- **Addresses on the cables, as in Cisco diagrams.** With **IPs** and **Ports** switched on, each router port shows the host part of its address after the port name (`Gi0/1 .1`) and the subnet of the cable is written beside it (`10.0.12.0/30`). So `Gi0/1 .1` on R1 and `Gi0/1 .2` on R2 with `10.0.12.0/30` on the cable means 10.0.12.1 and 10.0.12.2.
  - A cable from a router to a switch shows the router port's LAN subnet (for example `192.168.10.0/24`).
  - PCs and servers keep their address under their name. Sub-interfaces, VLAN interfaces and loopbacks have no cable of their own, so they stay listed under the device.
  - When devices are too close for the subnet label, the whole address is written at the port instead (`Gi0/1 10.0.12.1/30`), where it fits.
  - With **Ports** switched off, the addresses are listed under the routers as before.
- **Wrong addresses are flagged on the cable.** If the two ends of a cable are in different subnets, use different subnet masks or have the same address, the cable shows a red warning (for example `! different subnets`). Point at it to read which ports are wrong. During a practical exam the warning is not shown.
- **Port guide under the CLI.** A line under the router and switch CLI says where the port you are configuring goes, for example `Gi0/1 → cable to R2 Gi0/1 (10.0.12.2/30) · this port: 10.0.12.1/30`. Outside interface mode it lists the ports that have cables. It also shows the port's `description` if you set one. This line is PacketShala help, not part of IOS; **Port guide: on/off** under the CLI hides it.
- **Fix:** the mouse-over card of 1.9.1 opened after clicking a device and covered the CLI window. It now stays closed until the mouse leaves the device, and typing closes it.
- The VLAN column of the mouse-over card now shows what a "dynamic" switch port really does (trunk or access VLAN).

**Also in 1.9.1: Packet Tracer style port details on mouse-over**

- **Point the mouse at any device** in the simulator for a moment and a card shows all its details, like in Packet Tracer:
  - device name and model;
  - **every port**, not only the cabled ones, with its **link** (Up, Down, Admin down for a port that is shut down, Blocked by spanning tree, Err-disabled), **VLAN** (access VLAN, Trunk, or the VLAN of a sub-interface), **IP address**, **IPv6 address**, **MAC address**;
  - a **Connected to** column that Packet Tracer does not have: the device and port at the other end of each cable;
  - on PCs, laptops and servers also DHCP or static, gateway and DNS server.
- The card opens beside the device and moves to the other side, above or below when there is no room, so it is never cut off, also in a small window. Moving the mouse away, clicking or zooming hides it.
- If a switch has more ports than fit on the screen, the ports in use are listed first and the card says how many unused ports are left out.
- Packet Tracer also shows a "Physical Location" line; PacketShala has no physical location view, so that line is not shown.

**Also in 1.9.0: a new look and Ctrl+K search**

- **New look**: deeper, cleaner colours in dark and light theme, softer cards with a small lift on hover, clear focus outlines for keyboard users and short fade-in animations. If animation effects are turned off in Windows (Settings > Accessibility > Visual effects), PacketShala leaves them out too.
- **Sidebar in groups**: Practice (Simulator, Devices, Labs, Troubleshooting, Office), Learn (Learning, Quiz, Subnetting, Commands) and Track (Notes, Progress). The page you are on has a blue bar next to it, and Settings sits at the bottom. The main pages now show their icon next to the title.
- **Search everything with Ctrl+K** (or the search button at the top of the sidebar), from any page, also from the simulator:
  - pages, lessons, labs, troubleshooting tickets, office labs and commands from the Command Reference (Enter opens that command's card);
  - quick actions: switch dark/light theme, open or close the AI assistant;
  - use the arrow keys and Enter, Esc closes it; when the box is empty it lists the last things you opened.
- **New Dashboard**:
  - a **CCNA ready** ring (40% lessons + 40% labs + 20% quiz average) with the three parts next to it;
  - your **exam countdown** (set the exam date in Settings > Profile), a **practice streak** (days in a row with practice) and today's practice minutes;
  - **Continue where you left off**: your next lesson, next lab and next troubleshooting ticket, each one click away;
  - progress per CCNA module, practice minutes of the last 14 days, weak quiz topics, a timeline of recent activity and quick links to the tools.
- **CCNA Learning**: every module has a progress ring and shows its exam weight.
- **Fix**: the Dashboard and Progress pages said "practice time (last 30 days)" but showed the total of all time. They now show the last 30 days, with the all-time total underneath.
- **Fix**: the level tabs on the Labs page showed old lab numbers; they now show how many labs each level has.

**Also in 1.8.3: new lessons for RIP, EIGRP, redistribution and virtualization**

- **CCNA Learning > Module 3** has three new lessons, each in English and Hinglish with commands, common mistakes and a quiz:
  - **RIP**: hop count, v1 vs v2, classful network statements, auto-summary, split horizon, passive interfaces.
  - **EIGRP**: DUAL, AS number, metric, successor and feasible successor (FD and RD), variance.
  - **Route redistribution (concept)**: what it is, seed metrics, E2 and D EX routes. PacketShala does not simulate redistribution; the lesson says so and shows what to use instead.
- **CCNA Learning > Module 1** has a new lesson **Virtualization: VMs, containers and VRFs** (CCNA 200-301 topic 1.12): Type 1 and Type 2 hypervisors, virtual switches, containers, VRFs.
- New **Lab 36: RIPv2 between three routers**, checked automatically like the other labs. The EIGRP lab is now linked to the new EIGRP lesson.
- RIP, EIGRP and redistribution are not in the current CCNA 200-301 exam topics; the lessons say so. They are there because many classes still teach them.
- Note: there are now more lessons in total, so the "topics studied" part of your CCNA progress percentage can drop a little until you read the new ones.

**Also in 1.8.2: devices and cables at the bottom, adjustable overview map**

- **Devices and cables can sit at the bottom of the simulator**, like in Packet Tracer, so the canvas gets the full width. Pick a category on the left of the bar (Connections, Network, Wireless, End devices, WAN, Models) and its devices or cables appear next to it; the line under them names what you point at.
  - In a narrow window (less than 1000 pixels wide, for example half the screen next to Google Meet) the bar moves to the bottom by itself.
  - The small button in the palette moves it to the bottom or back to the left whenever you want; PacketShala remembers your choice.
- **The overview map** (bottom right of the canvas) can be resized: drag the small handle at its top-left corner. It is never wider than about a third of the canvas, and the map button under the zoom buttons hides or shows it. Size and on/off are remembered.

**Also in 1.8.1: smaller window for side-by-side practice**

- The PacketShala window can now be made much smaller (down to 560 x 480 instead of 1000 x 640), so it fits next to Google Meet, a video or class notes. On Windows press **Win + Left arrow** in PacketShala and **Win + Right arrow** in the other window to split the screen in half.

**Also in 1.8.0: RIP, PPP and Packet Tracer configs that paste cleanly**

- **RIP is now simulated** (it used to be "not simulated"): `router rip`, `version 1|2`, `network`, `passive-interface` (also `passive-interface default`), `no auto-summary`, `default-information originate`. Routers swap routes, the routes show up as **R** in `show ip route` (`[120/hops]`), and `show ip route rip`, `show ip rip database` and `show ip protocols` show what RIP is doing.
  - It behaves like the real protocol in the cases a CCNA lab runs into: classful `network` statements, a router with `version 2` ignoring the version 1 updates of a neighbour that has no `version` command, auto-summary breaking a discontiguous network, split horizon, a 15-hop limit and up to 4 equal paths.
  - OSPF (110) and EIGRP (90) still win over RIP (120) for the same network, as on a real router.
- **PPP on serial links**: `encapsulation ppp`, `ppp authentication chap` or `pap`, `ppp pap sent-username`. Both ends must use the same encapsulation, otherwise the link stays up/down; the port status in the Physical tab says why (for example that the two CHAP passwords are different). With CHAP each router needs `username <other router's hostname> password <same password>`; a wrong password keeps the link down. `encapsulation hdlc` goes back to the default.
- **Paste a whole config into the CLI**: paste many lines at once (for example a running-config copied from Packet Tracer) and every line runs one after another, like in a real terminal. A last line without Enter stays on the prompt.
- **Packet Tracer running-configs are accepted without errors.** Lines that PT puts in every config (`version 15.1`, `license udi ...`, `no ip cef`, `no ipv6 cef`, `spanning-tree mode pvst` on a router, `spanning-tree extend system-id`, `ip classless`, `ip flow-export version 9`, `service timestamps ...`) no longer give "% Invalid input". `interface Vlan1` on a router gets a short note instead of an error.
- **`no ip classless`** works: the router then does not use its default route for an unknown subnet of a major network it knows, the classic CCNA trick question.
- **Router security**: `security passwords min-length`, `login block-for <sec> attempts <n> within <sec>` (Telnet/SSH logins are refused for a while after too many wrong passwords) and `show login`.
- **New show commands**: `show ip interface` and `show ip interface <port>`, `show interfaces description`, `show protocols`, `show ip ospf database`, `show spanning-tree summary`, `show errdisable recovery`.
- **More switch commands are accepted**: `errdisable recovery cause/interval`, `mac address-table static ...`, `port-channel load-balance`, `vtp password`, `vtp version`, `mls qos trust`, and `history size` on lines.
- Command Reference: new **RIP**, **EIGRP** and **IPv6** categories and entries for the new commands.
- What is still not simulated, and PacketShala says so when you type it: BGP, redistribution between routing protocols, QoS (`mls qos` is accepted and does nothing), automatic errdisable recovery (the timer is stored, ports do not come back by themselves; use `shutdown` / `no shutdown`). `show ip ospf database` lists router and network LSAs, not the summary LSAs of an area border router.

**Also in 1.7.2: serial links come up like in Packet Tracer**

- **Fix: serial ports stayed "up/down".** A serial link only came up after typing `clock rate` on the DCE end, and the DCE end was always the first device you clicked, so a lab built like a Packet Tracer file (with `clock rate` typed on the other router, or not at all) never came up. Now the DCE end uses the default clock of **2000000 bps** when no `clock rate` is set, as Packet Tracer and ISR routers with IOS 15 do, so the link comes up. `clock rate 64000` still sets your own speed.
- `show controllers serial ...` shows which end is DCE and the clock it uses (your value, or "2000000 (default)"). On the DTE end it says that a `clock rate` typed there is not used.
- **New NM slot on the 2811 and 2621XM** with the **NM-4A/S** and **NM-8A/S** serial modules: an NM-8A/S gives **Serial1/0 - Serial1/7**, the same names as many Packet Tracer labs. Power the router off, pick the NM slot in the Physical tab, add the module, power on.
- Reminder: interfaces up/up does not mean every PC can ping every PC. Networks behind different routers still need routes (static routes, RIP, OSPF ...), in PacketShala and in Packet Tracer alike.

**Also in 1.7.1: more room for your network**

- **Device window floats over the canvas** (like Packet Tracer): clicking a router, switch or PC opens its CLI / Config window on top of the network instead of a wide panel on the right, so the topology stays visible behind it.
  - Drag it by its title bar, resize it from any edge or corner, and minimise it to the title bar with the arrow button. Its place and size are remembered.
  - It stays open while you click around the canvas; close it with X. Click another device to show that device in it.
  - Prefer the old side panel? The **dock** button puts it back on the right (and the window button floats it again).
- **Sidebar shows only icons** until you need it: move the mouse onto it and it opens; move away and it closes. The **pin** button at the top keeps it open all the time.
- Long CLI lines now wrap to the next line instead of running off the right edge.

**Also in 1.7.0: NetLab is now PacketShala**

- New name: the app is called **PacketShala** (a "pathshala" for packets). The program is now **PacketShala.exe** and the download **PacketShala-Windows.zip**. Everything else works as before.
- Your data comes along: on the first start PacketShala renames the NetLab-data folder next to the EXE to **PacketShala-data** (and netlab.db to packetshala.db). Progress, quiz history, notes, saved networks, the AI assistant key and the browser workspace are kept. Backups made with NetLab can still be imported.
- Updating from NetLab 1.6.3: Settings > App & updates > Check for updates > Update now. NetLab.exe is replaced by PacketShala.exe in the same folder. If you had a desktop or taskbar shortcut to NetLab.exe, delete it and make a new one to PacketShala.exe.
- Updating from NetLab 1.6.2 or older (their updater does not know the new name): download PacketShala-Windows.zip below, extract PacketShala.exe **into the same folder as NetLab.exe**, start it (your NetLab-data folder is picked up), then delete NetLab.exe.

**Also in 1.6.2**

- Fix: new Gemini API keys from Google AI Studio start with **AQ.** (older ones with AIza). PacketShala refused them with "That does not look like a Gemini API key"; both kinds are accepted now.

**Also in 1.6.1: free Google Gemini option for the AI assistant**

- The AI assistant can now use **Google Gemini** as well as Claude. Gemini has a **free tier**: get a key at aistudio.google.com > Get API key (no card; it starts with AQ. or AIza), then paste it in the assistant panel or in Settings > AI assistant.
- PacketShala chooses the newest Gemini Flash model by itself (or pick one in Settings) and switches automatically when Google retires a model, so the assistant keeps working without a PacketShala update.
- Free-tier limits: Google allows only a limited number of questions per minute and per day. When the limit is reached, PacketShala says so; wait a minute or try the next day. On the free tier Google may use what you send to improve its products.
- Switch between Gemini and Claude any time in Settings > AI assistant; both keys stay saved on your computer.

**Also in 1.6.x: AI assistant**

- **AI Assistant** button at the bottom of the sidebar, and **Ask AI** in the simulator toolbar. Ask CCNA and how-to questions in Hinglish, Hindi or English: how to connect a router and a PC, which cable to use, why a ping fails, VLAN / OSPF / NAT commands, subnetting.
- With **Include my network** ticked, the assistant reads a snapshot of your current network (devices, IPs, cables, link state, routing tables, running-configs) and answers with your real device and port names. The *network snapshot sent* link under a question shows exactly what was sent.
- In labs and troubleshooting tickets it gives a hint first and the full solution only when you ask. It is switched off during practical exams.
- Commands in answers have a Copy button. Chats are kept after a restart; **New** starts a fresh one.
- **Setup (one time):** the assistant uses Claude by Anthropic over the internet with your own API key. Create a key at platform.claude.com > API keys (separate account from claude.ai, paid per use), then paste it in the assistant panel or in Settings > AI assistant. The key stays on your computer (PacketShala-data\ai.json) and is not included in backups. Settings also lets you pick the model (Opus 5.5 / Sonnet 5.5 / Haiku 5.5) and the answer depth, and test the connection.
- Honest limits: answers can be wrong; check them with show commands and ping. The assistant cannot change your network.

**Install:** download PacketShala-Windows.zip below, extract it, run PacketShala.exe.
**Update:** in PacketShala, Settings > App & updates > Check for updates > Update now.
