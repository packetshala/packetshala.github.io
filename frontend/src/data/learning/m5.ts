import type { Module } from '../types';

export const m5: Module = {
  id: 'm5',
  num: 5,
  title: 'Security Fundamentals',
  weight: '15%',
  intro: 'Threats and defences, AAA, passwords, ACLs, port security, DHCP snooping, DAI, device hardening, VPNs and wireless security.',
  topics: [
    {
      id: 'm5-concepts',
      title: 'Security concepts',
      en: `Key terms:
- **Vulnerability**: a weakness (unpatched OS, weak password).
- **Threat**: something that can exploit it (an attacker, malware).
- **Exploit**: the actual method/tool used.
- **Mitigation**: what reduces the risk.
- **CIA triad**: **Confidentiality**, **Integrity**, **Availability**.

Common attacks: **DoS/DDoS**, **spoofing** (IP/MAC/ARP), **reflection & amplification**, **man-in-the-middle**, **reconnaissance**, **malware** (virus, worm, trojan, ransomware), **social engineering** (phishing, spear phishing, whaling, pretexting, tailgating), **password attacks** (brute force, dictionary), **VLAN hopping**, **DHCP starvation/spoofing**.

**Security program**: user awareness, training, **physical access control** (badges, locked racks). Defence in depth: many layers of controls.`,
      hi: `- **Vulnerability** = kamzori, **Threat** = jo nuksan kar sakta hai, **Exploit** = attack ka tareeka, **Mitigation** = bachav.
- **CIA**: Confidentiality, Integrity, Availability.

Common attacks: DoS/DDoS, spoofing, man-in-the-middle, malware, **phishing** (social engineering), password brute force, VLAN hopping, DHCP spoofing.

User training aur physical security bhi utni hi zaroori hai jitna firewall.`,
      example: 'An attacker plugs a rogue DHCP server into a meeting room port and becomes everyone\'s gateway (MITM). Mitigation: DHCP snooping + port security + disabling unused ports.',
      mistakes: ['Thinking a firewall alone is enough.', 'Ignoring physical access to network closets.'],
      quiz: [
        { q: 'What does the "I" in the CIA triad stand for?', o: ['Identity', 'Integrity', 'Inspection', 'Isolation'], a: 1, e: 'Integrity: data is not altered.' },
        { q: 'An e-mail pretending to be from the bank asks for a password. What attack is this?', o: ['DoS', 'Phishing', 'Brute force', 'VLAN hopping'], a: 1, e: 'Phishing is social engineering by e-mail.' },
      ],
      exercise: 'List three vulnerabilities in a default-configured switch and the mitigation for each.',
    },
    {
      id: 'm5-aaa',
      title: 'AAA',
      en: `**AAA** = **Authentication** (who are you?), **Authorization** (what may you do?), **Accounting** (what did you do?).

- Local AAA uses the device's \`username\` database. Central AAA uses servers:
  - **RADIUS**: open standard, **UDP 1812/1813**, encrypts only the password, combines authentication & authorization. Used for network access (802.1X, VPN, Wi-Fi).
  - **TACACS+**: Cisco, **TCP 49**, encrypts the whole payload, separates the three A's, per-command authorization. Used for device administration.
- Cisco ISE is a common AAA server.

\`\`\`
aaa new-model
aaa authentication login default local
\`\`\`
In PacketShala a server has an **AAA** tab (RADIUS and TACACS+). The lesson "AAA client" in Module 7 and Lab 39 use it.`,
      hi: `**AAA**: **Authentication** (kaun ho?), **Authorization** (kya kar sakte ho?), **Accounting** (kya kiya?).

- **RADIUS**: open standard, UDP 1812/1813, sirf password encrypt. Wi-Fi/802.1X ke liye.
- **TACACS+**: Cisco, TCP 49, poora packet encrypt, har command authorize kar sakta hai - device admin ke liye.`,
      example: 'Network engineers log in to all routers with their own TACACS+ accounts; every command they enter is logged (accounting).',
      commands: [
        ['aaa new-model', 'Enable AAA'],
        ['aaa authentication login default local', 'Use local users for login'],
        ['username admin secret Cisco123', 'Local user'],
      ],
      mistakes: ['Enabling "aaa new-model" without a working method -> lock-out.', 'Mixing up RADIUS (UDP) and TACACS+ (TCP 49).'],
      quiz: [
        { q: 'Which AAA protocol encrypts the entire packet body and uses TCP?', o: ['RADIUS', 'TACACS+', 'LDAP', 'Kerberos'], a: 1, e: 'TACACS+ uses TCP 49 and full encryption.' },
        { q: 'Recording which commands an admin entered is:', o: ['Authentication', 'Authorization', 'Accounting', 'Auditing only'], a: 2, e: 'Accounting tracks actions.' },
      ],
      exercise: 'Configure local users and "aaa authentication login default local", then SSH in from a PC. Lab 39 does the same with a RADIUS server.',
      labs: ['lab-39'],
    },
    {
      id: 'm5-authn',
      title: 'Authentication methods',
      en: `Ways to prove identity:
- **Something you know**: password, PIN.
- **Something you have**: token, smartphone app, smart card.
- **Something you are**: fingerprint, face (biometrics).

**MFA (multi-factor authentication)** combines two or more *different* categories (password + phone code).

**Certificates (PKI)**: a Certificate Authority signs a device/user certificate; used for HTTPS, VPNs and 802.1X EAP-TLS.

**802.1X** port-based access control: **supplicant** (client) - **authenticator** (switch/AP) - **authentication server** (RADIUS). The port only passes EAPOL until the user is authenticated.`,
      hi: `Pehchaan saabit karne ke 3 tareeke: kuch **jo aap jaante ho** (password), kuch **jo aapke paas hai** (OTP/phone), kuch **jo aap ho** (fingerprint). **MFA** = do alag categories.

**802.1X**: supplicant (PC) -> authenticator (switch/AP) -> RADIUS server. Login hone tak port data nahi chalne deta.`,
      example: 'Office Wi-Fi uses WPA2-Enterprise with 802.1X: each employee logs in with their own account and a certificate on the laptop.',
      mistakes: ['Calling two passwords "MFA" (same factor).', 'Confusing the authenticator (switch) with the authentication server (RADIUS).'],
      quiz: [
        { q: 'In 802.1X, which device is the authenticator?', o: ['The PC', 'The switch or AP', 'The RADIUS server', 'The CA'], a: 1, e: 'The switch/AP relays EAP to the server.' },
        { q: 'Which is an example of MFA?', o: ['Password + PIN', 'Password + code from a phone app', 'Two passwords', 'Username + password'], a: 1, e: 'Something you know + something you have.' },
      ],
      exercise: 'Write the 802.1X roles for your college Wi-Fi in Notes.',
    },
    {
      id: 'm5-authz',
      title: 'Authorization & privilege levels',
      en: `**Authorization** limits what an authenticated user can do.

On Cisco IOS there are **privilege levels 0-15**: level 1 = user EXEC (\`>\`), level 15 = privileged EXEC (\`#\`), levels 2-14 can be customised.
\`\`\`
username helpdesk privilege 1 secret Help123      ! lands in user EXEC
username admin privilege 15 secret Admin123       ! lands in privileged EXEC
\`\`\`
With TACACS+ you can authorise **per command** (e.g. allow "show" but not "configure").

Principle of **least privilege**: give each user only what they need. **Role-based access control (RBAC)** groups permissions by job role.`,
      hi: `**Authorization** batata hai login ke baad user kya kar sakta hai. IOS privilege levels 0-15: 1 = user mode (>), 15 = privileged (#).

\`username admin privilege 15 secret ...\` se seedha # mode milta hai. **Least privilege**: utna hi access do jitna zaroori ho.`,
      example: 'A helpdesk user with privilege 1 can run "show ip interface brief" but "configure terminal" is rejected.',
      commands: [['username helpdesk privilege 1 secret Help123', 'Low-privilege local user']],
      mistakes: ['Giving everyone privilege 15.', 'Sharing one admin account (no accountability).'],
      quiz: [
        { q: 'Which privilege level is privileged EXEC mode by default?', o: ['0', '1', '7', '15'], a: 3, e: 'Level 15 = full access.' },
      ],
      exercise: 'Create a privilege 1 user and a privilege 15 user and log in with each via SSH.',
    },
    {
      id: 'm5-accounting',
      title: 'Accounting & logging',
      en: `**Accounting** records **who did what and when**: login/logout times, commands entered, session duration, data used.

- Sent to an AAA server (TACACS+/RADIUS accounting) or kept in local logs. Command: \`aaa accounting exec default start-stop group tacacs+\`.
- Combined with **Syslog** and **NTP** so the records are complete and accurately timed.
- Used for audits, troubleshooting ("who changed this ACL?") and billing (ISPs).
- \`archive\` with \`path\` and \`write-memory\` keeps old configurations (works in PacketShala). \`log config\` inside it writes every changed line into a log (not simulated).`,
      hi: `**Accounting** = kisne kya, kab kiya ka record. AAA server ya syslog par jaata hai. Audit aur "ye ACL kisne badla?" jaise sawaalon ke liye zaroori. NTP ke bina time galat hoga.`,
      example: 'After an outage, TACACS+ accounting shows user "ravi" entered "no ip route 0.0.0.0 0.0.0.0 ..." at 14:02.',
      mistakes: ['Not syncing time (accounting records out of order).', 'Shared accounts make accounting useless.'],
      quiz: [
        { q: 'Which AAA function answers "what did the user do?"', o: ['Authentication', 'Authorization', 'Accounting', 'Administration'], a: 2, e: 'Accounting records activity.' },
      ],
      exercise: 'Configure "logging host" to a syslog server and make a configuration change; find the log on the server.',
    },
    {
      id: 'm5-acl',
      title: 'ACL fundamentals',
      en: `An **Access Control List** is an ordered list of **permit/deny** statements applied to an interface **in** or **out**.

Rules:
1. Statements are checked **top-down**; the **first match** wins.
2. Every ACL ends with an invisible **implicit deny any** - at least one permit is needed.
3. One ACL **per interface, per direction, per protocol**.
4. **Wildcard masks**: 0 = must match, 1 = ignore. \`host 10.1.1.1\` = 10.1.1.1 0.0.0.0; \`any\` = 0.0.0.0 255.255.255.255. Wildcard = 255.255.255.255 - subnet mask.
5. An ACL that is applied but **not configured** permits everything; an ACL with entries that are not matched denies.

Types: **standard** (1-99, 1300-1999; source IP only), **extended** (100-199, 2000-2699; protocol, source, destination, ports), and **named** ACLs (either type, editable with sequence numbers).

Placement: **standard near the destination**, **extended near the source**.`,
      hi: `**ACL** permit/deny ki list hai jo interface par **in** ya **out** lagti hai.

1. Upar se neeche check, **pehla match** jeet-ta hai.
2. Aakhir mein chhupa hua **deny any** hota hai - kam se kam ek permit chahiye.
3. Ek interface, ek direction = ek ACL.
4. **Wildcard**: 0 = match zaroori, 1 = ignore. /24 ka wildcard = 0.0.0.255.

Standard (1-99) sirf source dekhta hai - **destination ke paas** lagao. Extended (100-199) - **source ke paas** lagao.`,
      example: 'access-list 10 deny host 192.168.1.50 / access-list 10 permit any - applied "ip access-group 10 out" on the server LAN interface blocks only .50.',
      commands: [
        ['access-list 10 permit 192.168.1.0 0.0.0.255', 'Standard numbered ACL'],
        ['ip access-group 10 in', 'Apply to an interface'],
        ['show access-lists', 'Entries and hit counters'],
        ['ip access-list extended WEB', 'Named extended ACL'],
      ],
      mistakes: ['Only deny statements -> implicit deny blocks everything.', 'Wrong order (a broad permit before a specific deny).', 'Subnet mask instead of wildcard.', 'Wrong direction (in vs out).'],
      quiz: [
        { q: 'What happens to a packet that matches no statement in an ACL?', o: ['Permitted', 'Denied by the implicit deny', 'Sent to the CPU', 'Logged and permitted'], a: 1, e: 'Every ACL ends with an implicit deny.' },
        { q: 'What wildcard mask matches 172.16.16.0/20?', o: ['0.0.15.255', '0.0.16.255', '255.255.240.0', '0.0.31.255'], a: 0, e: '/20 mask 255.255.240.0 -> wildcard 0.0.15.255.' },
        { q: 'Where should a standard ACL be placed?', o: ['Close to the source', 'Close to the destination', 'On the ISP router', 'On every interface'], a: 1, e: 'It only matches the source, so place it near the destination.' },
      ],
      exercise: 'Do Lab 25 and watch the hit counters in show access-lists after each ping.',
      labs: ['lab-25', 'lab-26'],
    },
    {
      id: 'm5-std-acl',
      title: 'Standard ACLs',
      en: `**Standard ACLs** filter on **source IP address only**.

\`\`\`
access-list 1 deny 192.168.10.0 0.0.0.255
access-list 1 permit any
interface g0/2
 ip access-group 1 out
\`\`\`
Named version:
\`\`\`
ip access-list standard BLOCK_GUEST
 deny 192.168.30.0 0.0.0.255
 permit any
\`\`\`
Common uses: restrict **VTY access** (\`access-class 5 in\` under line vty), NAT source matching, route filtering.`,
      hi: `**Standard ACL** sirf **source IP** dekhta hai. Isliye destination ke paas lagao, warna woh source ko har jagah block kar dega.

VTY (SSH) access limit karne ke liye: \`line vty 0 4\` -> \`access-class 5 in\`.`,
      example: 'Only the admin PC 192.168.99.10 may SSH to R1: access-list 5 permit host 192.168.99.10 / line vty 0 4 / access-class 5 in.',
      commands: [
        ['access-list 5 permit host 192.168.99.10', 'Permit one host'],
        ['access-class 5 in', 'Apply to vty lines'],
      ],
      mistakes: ['Applying a standard ACL near the source (blocks too much).', 'Forgetting "permit any" at the end.'],
      quiz: [
        { q: 'Which ACL numbers are standard IPv4 ACLs?', o: ['1-99', '100-199', '200-299', '700-799'], a: 0, e: '1-99 and 1300-1999.' },
        { q: 'Which command applies an ACL to vty lines?', o: ['ip access-group', 'access-class', 'access-list vty', 'ip vty-acl'], a: 1, e: 'access-class <acl> in under line vty.' },
      ],
      exercise: 'Allow SSH to a router only from one admin PC and test from two PCs.',
      labs: ['lab-25'],
    },
    {
      id: 'm5-ext-acl',
      title: 'Extended ACLs',
      en: `**Extended ACLs** match **protocol, source, destination and ports**:

\`access-list 110 permit tcp 192.168.10.0 0.0.0.255 host 192.168.1.10 eq 80\`

Syntax: \`{permit|deny} protocol source wildcard [port] destination wildcard [port] [established] [log]\`
- protocol: ip, tcp, udp, icmp, ospf...
- port operators: \`eq\`, \`neq\`, \`gt\`, \`lt\`, \`range\`; names: www, ssh, telnet, domain, ftp...
- ICMP types: \`echo\`, \`echo-reply\`, \`unreachable\`.

Example - Guests may only browse the web and use DNS, nothing else internal:
\`\`\`
ip access-list extended GUEST_IN
 permit udp 192.168.30.0 0.0.0.255 any eq 53
 deny ip 192.168.30.0 0.0.0.255 192.168.0.0 0.0.255.255
 permit tcp 192.168.30.0 0.0.0.255 any eq 80
 permit tcp 192.168.30.0 0.0.0.255 any eq 443
interface g0/0.30
 ip access-group GUEST_IN in
\`\`\``,
      hi: `**Extended ACL** protocol, source, destination aur **port** sab match karta hai. **Source ke paas** lagao taaki unwanted traffic jaldi drop ho.

Example: \`permit tcp 192.168.10.0 0.0.0.255 host 192.168.1.10 eq 80\` - sirf web allow.

Named ACL mein sequence number se beech mein line add/delete kar sakte ho.`,
      example: 'Block ping from VLAN 10 to the server but allow web: deny icmp 192.168.10.0 0.0.0.255 host 192.168.1.10 echo / permit ip any any.',
      commands: [
        ['access-list 110 deny icmp any host 192.168.1.10 echo', 'Block pings to a host'],
        ['access-list 110 permit ip any any', 'Permit everything else'],
        ['ip access-group 110 in', 'Apply inbound'],
      ],
      mistakes: ['Putting the port after the source when you mean destination port.', 'Forgetting return traffic when filtering outbound replies.', 'Blocking DNS while allowing HTTP by name.'],
      quiz: [
        { q: 'Which statement permits only HTTPS from any host to server 10.1.1.10?', o: ['permit tcp any host 10.1.1.10 eq 443', 'permit tcp host 10.1.1.10 any eq 443', 'permit udp any host 10.1.1.10 eq 443', 'permit ip any host 10.1.1.10 eq 443'], a: 0, e: 'Protocol tcp, destination host, destination port 443.' },
        { q: 'Where should extended ACLs usually be placed?', o: ['Near the destination', 'Near the source', 'Only on the ISP', 'On switches only'], a: 1, e: 'Drop unwanted traffic as early as possible.' },
      ],
      exercise: 'Do Lab 26: block ping to the server from one VLAN but keep HTTP working. Verify with the Packet Flow panel.',
      labs: ['lab-26'],
    },
    {
      id: 'm5-portsec',
      title: 'Port security',
      en: `**Port security** limits which/how many MAC addresses may use a switch **access port**.

\`\`\`
interface fa0/5
 switchport mode access
 switchport port-security
 switchport port-security maximum 2
 switchport port-security mac-address sticky
 switchport port-security violation shutdown
\`\`\`
Violation modes:
| Mode | Drops traffic | Log/counter | Port |
|---|---|---|---|
| **shutdown** (default) | yes | yes | **err-disabled** |
| **restrict** | yes | yes | stays up |
| **protect** | yes | no | stays up |

**Sticky** learns MACs dynamically and writes them into the running-config. Recover an err-disabled port with \`shutdown\` then \`no shutdown\` (or errdisable recovery).`,
      hi: `**Port security** ek access port par kitne/kaunse MAC allowed hain, yeh limit karta hai.

Violation modes: **shutdown** (default, port **err-disabled**), **restrict** (drop + log), **protect** (sirf drop).

**Sticky** MAC apne aap seekh ke config mein likh deta hai. err-disabled port ko \`shutdown\` + \`no shutdown\` se theek karo.`,
      example: 'Fa0/5 learns PC1 sticky. Someone plugs in their own laptop: violation -> port err-disabled, "show port-security interface fa0/5" shows the violation count.',
      commands: [
        ['switchport port-security', 'Enable on an access port'],
        ['switchport port-security maximum 1', 'Max MACs'],
        ['switchport port-security violation restrict', 'Violation action'],
        ['show port-security interface fa0/5', 'Status, violations, last source MAC'],
        ['show port-security', 'Summary of secured ports'],
      ],
      mistakes: ['Trying it on a dynamic/trunk port (command rejected - set mode access first).', 'Forgetting to save sticky MACs (lost after reload).', 'Expecting "protect" to log violations.'],
      quiz: [
        { q: 'What is the default port-security violation mode?', o: ['protect', 'restrict', 'shutdown', 'drop'], a: 2, e: 'Shutdown -> err-disabled.' },
        { q: 'Which mode drops violating frames and increments the counter but keeps the port up?', o: ['protect', 'restrict', 'shutdown', 'sticky'], a: 1, e: 'Restrict logs and counts.' },
      ],
      exercise: 'Do Lab 32 (Network Security Configuration) and trigger a violation by connecting a second PC through a small switch.',
      labs: ['lab-32'],
    },
    {
      id: 'm5-dhcp-snooping',
      title: 'DHCP snooping',
      en: `**DHCP snooping** stops **rogue DHCP servers** and DHCP starvation.

- Ports are **untrusted** by default: DHCP **server** messages (Offer, Ack) arriving on them are **dropped**.
- Mark the uplink toward the real DHCP server (or router) as **trusted**.
- The switch builds a **binding table** (MAC, IP, VLAN, port) used by DAI and IP Source Guard.
- Option: rate-limit DHCP packets on untrusted ports.

\`\`\`
ip dhcp snooping
ip dhcp snooping vlan 10,20
no ip dhcp snooping information option   ! often needed when the switch is not a relay
interface gi0/1
 ip dhcp snooping trust
\`\`\``,
      hi: `**DHCP snooping** fake (rogue) DHCP server ko rokta hai. Default sab ports **untrusted** - wahan se aane wale Offer/Ack drop. Sirf asli DHCP server/router ki taraf wala uplink **trusted** karo.

Switch ek **binding table** (MAC-IP-VLAN-port) banata hai jo DAI use karta hai.`,
      example: 'A user plugs in a home router that hands out 192.168.0.x. With snooping on VLAN 10 and only Gi0/1 trusted, PCs still get correct addresses from the real server.',
      commands: [
        ['ip dhcp snooping', 'Enable globally'],
        ['ip dhcp snooping vlan 10', 'Enable for a VLAN'],
        ['ip dhcp snooping trust', 'Trust the uplink (interface)'],
        ['show ip dhcp snooping binding', 'Binding table'],
      ],
      mistakes: ['Forgetting to trust the uplink -> nobody gets an address.', 'Enabling globally but not per VLAN.'],
      quiz: [
        { q: 'With DHCP snooping enabled, what happens to a DHCP Offer received on an untrusted port?', o: ['Forwarded', 'Dropped', 'Converted to unicast', 'Logged only'], a: 1, e: 'Server messages are only accepted on trusted ports.' },
      ],
      exercise: 'Enable DHCP snooping without trusting the uplink, renew a PC (fails), then trust the uplink and renew again.',
    },
    {
      id: 'm5-dai',
      title: 'Dynamic ARP Inspection',
      en: `**DAI** prevents **ARP spoofing/poisoning** (an attacker claiming to be the gateway to intercept traffic).

- On **untrusted** ports, every ARP packet is checked against the **DHCP snooping binding table** (IP-MAC-port). Mismatches are dropped (and the port can be err-disabled by rate limit).
- **Trusted** ports (uplinks) are not checked.
- Hosts with static IPs need **ARP ACLs** or they will be blocked.

\`\`\`
ip arp inspection vlan 10
interface gi0/1
 ip arp inspection trust
\`\`\``,
      hi: `**DAI** ARP spoofing rokta hai. Untrusted ports par har ARP packet ko **DHCP snooping binding table** se match karta hai - galat ho to drop. Uplink ko trust karo. Static IP wale hosts ke liye ARP ACL chahiye.`,
      example: 'An attacker sends "192.168.10.1 is at <attacker MAC>". DAI finds no matching binding on that port and drops it.',
      commands: [
        ['ip arp inspection vlan 10', 'Enable DAI for VLAN 10'],
        ['ip arp inspection trust', 'Trust an uplink'],
      ],
      mistakes: ['Enabling DAI without DHCP snooping (no bindings -> all ARP dropped).', 'Not trusting uplinks.'],
      quiz: [
        { q: 'Which table does DAI use to validate ARP packets?', o: ['MAC address table', 'Routing table', 'DHCP snooping binding table', 'CAM aging table'], a: 2, e: 'DAI relies on snooping bindings.' },
      ],
      exercise: 'Enable DHCP snooping and DAI in VLAN 1; give one PC a static IP and see why its ARP is dropped.',
    },
    {
      id: 'm5-hardening',
      title: 'Device hardening',
      en: `Checklist for routers and switches:
- \`enable secret\` (hashed) instead of \`enable password\`.
- \`service password-encryption\` (weak type 7, only hides passwords from shoulder-surfers).
- Console and vty passwords or \`login local\`; \`exec-timeout 5 0\`.
- **SSH only** (\`transport input ssh\`), SSHv2, ACL on vty (\`access-class\`).
- \`banner motd\` legal warning.
- Disable unused services: \`no ip http server\`, \`no cdp enable\` on edge ports, \`no ip domain-lookup\`.
- **Shut down unused ports** and put them in an unused VLAN; use port security.
- Change native VLAN, disable DTP (\`switchport nonegotiate\`).
- NTP, logging, AAA, backups of configs, regular IOS updates.`,
      hi: `Router/switch secure karne ki checklist:
- \`enable secret\`, \`service password-encryption\`, console/vty password, \`exec-timeout\`.
- Sirf **SSH** (\`transport input ssh\`), vty par ACL.
- \`banner motd\` warning.
- Unused ports **shutdown** + unused VLAN, port security.
- Native VLAN badlo, DTP band (\`switchport nonegotiate\`).
- NTP, logging, backup.`,
      example: 'Lab 32 applies all of these to a switch and router; the completion test checks them in the running-config.',
      commands: [
        ['enable secret Cisco@123', 'Hashed enable password'],
        ['service password-encryption', 'Encrypt plain passwords (type 7)'],
        ['exec-timeout 5 0', 'Idle timeout (line)'],
        ['banner motd #Authorized access only#', 'Login banner'],
      ],
      mistakes: ['Relying on type 7 encryption for security (easily reversed).', 'Leaving unused ports enabled in VLAN 1.'],
      quiz: [
        { q: 'Why is "enable secret" preferred over "enable password"?', o: ['It is shorter', 'It is stored as a hash', 'It works on vty', 'It disables Telnet'], a: 1, e: 'enable secret uses a hash; enable password is plain/type 7.' },
        { q: 'Which line command disconnects an idle session after 10 minutes?', o: ['timeout 10', 'exec-timeout 10 0', 'session-timeout 10', 'idle 10'], a: 1, e: 'exec-timeout minutes seconds.' },
      ],
      exercise: 'Harden a switch using the checklist, then run show running-config and find each item.',
      labs: ['lab-32'],
    },
    {
      id: 'm5-vpn',
      title: 'VPN concepts',
      en: `A **VPN** creates a secure tunnel over an untrusted network (the Internet).

- **Site-to-site VPN**: connects whole networks (HQ <-> branch); usually **IPsec** between routers/firewalls. Users do not need software.
- **Remote-access VPN**: individual users connect with a client (Cisco AnyConnect / Secure Client) using **TLS/SSL** or IPsec.
- **IPsec** provides confidentiality (encryption: AES), integrity (hash: SHA), authentication (pre-shared keys or certificates) and anti-replay. IKE negotiates keys.
- **GRE** tunnels carry multicast/routing protocols but are not encrypted - often GRE over IPsec.
- DMVPN builds dynamic spoke-to-spoke tunnels.

**In PacketShala** you can build GRE tunnels and IPsec site-to-site VPNs (Lab 52 and 53, module 8). The settings, the mistakes and the packets are simulated, the data is not really encrypted. Remote-access VPN is theory only.`,
      hi: `**VPN** Internet par ek secure tunnel banata hai.

- **Site-to-site**: poore offices ko jodta hai (IPsec), users ko software nahi chahiye.
- **Remote-access**: ghar se employee VPN client se connect (TLS/IPsec).
- **IPsec**: encryption (AES), integrity (SHA), authentication.
- **GRE** encrypt nahi karta - isliye GRE over IPsec.`,
      example: 'Branch office router builds an IPsec tunnel to HQ over the Internet; branch PCs reach HQ servers as if on a private WAN.',
      mistakes: ['Thinking GRE alone is secure.', 'Confusing site-to-site and remote-access.'],
      quiz: [
        { q: 'Which VPN type requires client software on the user device?', o: ['Site-to-site', 'Remote-access', 'GRE', 'MPLS'], a: 1, e: 'Remote-access VPNs use a client.' },
        { q: 'Which protocol suite provides encryption for site-to-site VPNs?', o: ['GRE', 'IPsec', 'PPP', 'CDP'], a: 1, e: 'IPsec.' },
      ],
      exercise: 'Open Office Network Labs > Branch Office Connectivity and describe where a site-to-site VPN belongs. Then build one: Lab 53.',
      labs: ['lab-52', 'lab-53'],
    },
    {
      id: 'm5-wireless-sec',
      title: 'Wireless security',
      en: `Wireless security has evolved:
| Standard | Encryption | Status |
|---|---|---|
| WEP | RC4 | broken - never use |
| WPA | TKIP | deprecated |
| **WPA2** | **AES-CCMP** | widely used |
| **WPA3** | AES-GCMP, **SAE** | current, best |

- **Personal (PSK)**: one shared passphrase - homes/small offices. WPA3-Personal uses **SAE**, resistant to offline dictionary attacks.
- **Enterprise (802.1X)**: individual credentials via RADIUS (EAP-TLS, PEAP...).
- WPA3 also brings **PMF** (protected management frames) and forward secrecy.
- Guest networks: separate SSID + VLAN, client isolation, ACL that blocks internal subnets.`,
      hi: `WEP (toota hua) -> WPA (TKIP) -> **WPA2 (AES)** -> **WPA3 (SAE)** - sabse secure.

**Personal** = ek shared password; **Enterprise** = har user ka apna login (802.1X + RADIUS). Guest Wi-Fi ko alag VLAN aur ACL ke saath rakho.`,
      example: 'Office: "Staff" WPA2/3-Enterprise, "Guest" WPA2-Personal in VLAN 30 with an ACL that only allows Internet.',
      mistakes: ['Using WEP/TKIP.', 'Putting guests in the staff VLAN.', 'Weak PSK like "12345678".'],
      quiz: [
        { q: 'Which authentication method does WPA3-Personal use?', o: ['PSK with 4-way handshake only', 'SAE', 'EAP-TLS', 'WEP keys'], a: 1, e: 'Simultaneous Authentication of Equals.' },
        { q: 'Which encryption does WPA2 use?', o: ['RC4', 'TKIP', 'AES-CCMP', 'DES'], a: 2, e: 'WPA2 = AES-CCMP.' },
      ],
      exercise: 'Build the Guest Wi-Fi office lab and test that the guest laptop cannot reach the staff VLAN.',
    },
    {
      id: 'm5-passwords',
      title: 'Password security',
      en: `Cisco password types:
| Type | Method | Strength |
|---|---|---|
| 0 | plain text | none |
| 7 | Vigenère-style (service password-encryption) | **reversible** |
| 5 | MD5 hash (\`enable secret\`, classic) | weak today |
| 8 | PBKDF2-SHA256 | strong |
| 9 | scrypt | strong (recommended) |

Good policy: long passphrases, no defaults (cisco/cisco), MFA for admins, unique per-user accounts, \`security passwords min-length 10\`, \`login block-for\` against brute force.

Never store passwords in plain text in documents; use a password manager.`,
      hi: `Cisco password types: 0 = plain text, **7 = asaani se decode ho jaata hai**, 5 = MD5 hash, 8/9 = strong (recommended).

Lambe passphrases, default password kabhi nahi, har admin ka alag account, MFA.`,
      example: 'Running-config shows "password 7 0822455D0A16" - anyone can decode it in seconds. "enable secret 9 ..." is a strong hash.',
      commands: [
        ['service password-encryption', 'Type 7 obfuscation'],
        ['enable secret StrongPass!2026', 'Hashed enable password'],
      ],
      mistakes: ['Trusting type 7.', 'Same password everywhere.'],
      quiz: [
        { q: 'Which Cisco password type is easily reversible?', o: ['Type 5', 'Type 7', 'Type 8', 'Type 9'], a: 1, e: 'Type 7 is reversible obfuscation.' },
      ],
      exercise: 'Configure a console password, enable service password-encryption and compare the running-config before and after.',
    },
  ],
};
