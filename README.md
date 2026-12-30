# PacketShala – CCNA Networking Practice & Simulation Platform

PacketShala (called NetLab up to version 1.6) is a practice app for CCNA students. Use it in your browser at **[packetshala.github.io/app](https://packetshala.github.io/app/)** or as a Windows app. It runs on your own computer and does not need an Internet connection after the first start.

You get:

- a drag-and-drop network simulator with a Cisco-style command line;
- 80 guided labs, 28 troubleshooting problems and 8 office scenarios;
- eight learning modules in English and Hindi, also for the new CCNA exam v2.0 (from 3 February 2027);
- a subnetting calculator, quizzes and mock exams;
- notes and progress tracking.

> **Honest note:** PacketShala is a *logical simulator* written for learning. It is **not** Cisco IOS, it does not run real router images, and it is not Packet Tracer, GNS3 or EVE-NG. Commands and output imitate the IOS style closely enough to practice CCNA tasks, but they are a re-implementation. See [Limitations](#limitations).

**Download and screenshots: [packetshala.github.io](https://packetshala.github.io/)**

---

## Without any download: the browser version

Open **[packetshala.github.io/app](https://packetshala.github.io/app/)** in Chrome, Edge, Firefox or Safari, on Windows, Mac, Linux, a tablet or a phone. It is the same simulator with the same labs, lessons and quizzes.

- Your projects, notes and progress are saved in that browser (IndexedDB). Nothing is sent to a server. Clearing the data of the site deletes them, and Safari does so after seven days without a visit, so make a backup now and then: **Settings > Your data & backup**.
- The backup file is the same as in the Windows app: export it in one and import it in the other.
- After the first visit it opens without internet. In Chrome and Edge you can install it like an app (icon in the address bar).
- The AI assistant works with **Google Gemini**. Claude needs the Windows app.
- Every lab and lesson has its own address, for example `https://packetshala.github.io/app/#/labs/lab-11`.

## 0. Easiest on Windows: PacketShala.exe desktop app (no Python needed)

1. Download **[PacketShala.exe](https://github.com/packetshala/packetshala.github.io/releases/latest/download/PacketShala.exe)** (Windows 10 or 11, 64-bit) and put it in a folder of its own, for example `Documents\PacketShala`. Your work is saved next to it.
2. Double-click **PacketShala.exe**. PacketShala opens in **its own app window** (no browser, no black console window).
3. Close the window to stop PacketShala.

- The window uses Microsoft Edge **WebView2**, which is built into Windows 10 and 11. If it is missing, PacketShala opens in your browser instead and shows a small box; click OK in that box to stop PacketShala. (Install the free "WebView2 Runtime" from Microsoft to get the app window.)
- Your progress, notes and saved labs are stored in a folder **PacketShala-data** next to the EXE (`PacketShala-data\packetshala.db`). Copy that folder to keep a backup or move to another computer. If the EXE's folder is read-only, PacketShala uses `%LOCALAPPDATA%\PacketShala` instead. Start-up problems are written to `PacketShala-data\packetshala.log`.
- **Moving old data:** copy your old `backend\data\packetshala.db` into `PacketShala-data\` next to the EXE (start the EXE once so the folder exists, close it, copy the file, start again).
- **Updates (online):** open **Settings > App & updates > Check for updates**. PacketShala asks GitHub for the newest release of [packetshala/packetshala.github.io](https://github.com/packetshala/packetshala.github.io/releases). If there is a newer one, it shows what is new and an **Update now** button: PacketShala downloads `PacketShala-Windows.zip`, checks that it is a real PacketShala build, replaces itself and restarts. Your data folder is not touched. PacketShala contacts the internet only when you press the button.
- **Updates (offline):** download `PacketShala-Windows.zip` from the [Releases page](https://github.com/packetshala/packetshala.github.io/releases) on any computer, then choose **Install update from file…** in the same card.
- **Publishing a new version (maintainer):** set the same version in `backend/app/main.py`, `frontend/src/lib/version.ts`, `frontend/package.json` and `backend/packaging/version_info.txt`, write what is new in `RELEASE_NOTES.md`, run `npm run build:web` in `frontend` (the browser version in `docs/app`), and push. Then on GitHub open **Actions > Build and publish PacketShala > Run workflow**. GitHub builds PacketShala.exe on Windows, runs the tests, checks that the EXE starts, updates the last released version to it, and publishes release `vX.Y.Z` with `PacketShala.exe` and `PacketShala-Windows.zip`; the app's *Check for updates* then finds it. (BUILD_EXE.bat still builds the EXE on your own PC.)
- **Windows SmartScreen:** the EXE is not code-signed, so Windows may say "Windows protected your PC". Click *More info* > *Run anyway*. Some antivirus programs also distrust unsigned PyInstaller programs; if yours blocks it, allow the file or use START.bat below.
- Starting the EXE again while PacketShala runs opens a second window on the same PacketShala. A copy in another folder, or one opened by another Windows user, has its own data and runs separately. If port 8000 is taken, PacketShala picks the next free port. Set `PACKETSHALA_NO_WINDOW=1` to use the browser instead of the app window.
- The EXE contains Python, the backend, the built interface and the window component (PyInstaller + pywebview). To rebuild it after changing the code, run **BUILD_EXE.bat** (needs Python).

- **Microsoft Store edition (maintainer):** the folder [`store/`](store/README.md) and the workflow *Build the Microsoft Store package* make the same app as an MSIX package. Apps from the Store never show the SmartScreen warning.
- **Privacy:** no account, no tracking; see [PRIVACY.md](PRIVACY.md).

## 1. Quick start on Windows (5 minutes)

1. **Install Python 3.10 or newer** from <https://www.python.org/downloads/windows/>.
   On the first installer screen, **tick "Add python.exe to PATH"**, then click *Install Now*.
2. **Unzip** `packetshala.zip`, for example to `C:\PacketShala`.
   Do not run it from inside the ZIP viewer: right-click the ZIP, choose *Extract All*, and open the extracted folder.
3. **Double-click `START.bat`.**
   - First start: it creates a private Python environment (`backend\.venv`) and installs two packages, FastAPI and Uvicorn. This needs Internet once and takes about 1 minute.
   - Your browser then opens **http://127.0.0.1:8000** with PacketShala.
4. Keep the black START window open while you practice. Close it to stop PacketShala.

Next time, just double-click `START.bat` again; it starts in a few seconds.

You do **not** need Node.js to use PacketShala. The user interface is shipped already built in `frontend\dist`. Node.js is only needed if you change the frontend code.

### Quick start (Hindi / Hinglish)

1. python.org se **Python 3.10+** install karo. Install ke time **"Add python.exe to PATH"** zaroor tick karna.
2. `packetshala.zip` ko *Extract All* karke kisi folder mein nikaalo (jaise `C:\PacketShala`).
3. **`START.bat`** pe double-click karo.
   - Pehli baar thoda time lagega (packages install honge, internet chahiye).
   - Phir browser mein `http://127.0.0.1:8000` khul jayega.
4. Kaali window band mat karna jab tak practice kar rahe ho. Band karoge to PacketShala ruk jayega.

---

## 2. Features

| Section | What it does |
|---|---|
| **Dashboard** | Overall progress, the next recommended topic, lab and troubleshooting problem, study time and weak areas. |
| **Simulator** | Drag devices onto the canvas, connect ports, and click a device to open its CLI or its PC Command Prompt. Watch the **packet flow** of a ping, traceroute, web page, DNS, SSH or Telnet test (IPv4 or IPv6): press **Send packet** (key P), click the sender and then the receiver, or type the command in a terminal. Envelopes move over the cables in the right direction, a broadcast on all cables that it reaches. The panel lists every step by message (ARP or NDP question and answer, TCP handshake, DHCP Discover / Offer / Request / Ack, request and reply) with switching, routing, NAT and ACL decisions; play it at 0.5x to 4x, go step by step, or hide a protocol. **Simulation mode** (Shift+S) stops the time and lists every packet of the whole network, also what devices send by themselves (BPDUs, CDP, hellos, updates). *Saved tests*, *Own packet* (TTL, ports, DSCP, size), a view by OSI layer (in and out), the headers bit by bit, and a *Challenge* quiz are in the same panel. Each step shows the packet by OSI layer: L1 ports, L2 Ethernet II (MACs, 802.1Q VLAN tag, EtherType), L3 IPv4/IPv6 header (TTL or hop limit, protocol number), ICMP type or TCP/UDP ports and flags, and the application. Values that the device changed are marked as old → new, with a short explanation. Packet flow shows the packets of your test, not what devices send by themselves (STP, CDP, OSPF hellos). Save, load, export and import topologies. |
| **Canvas tools** (Packet Tracer style) | Click a device in the palette and then click the canvas to place it; **Ctrl+click** the device to place many in a row (each click adds one; Esc or right-click stops). **Ctrl+click** a cable type to connect several pairs without picking the cable again. **Undo / Redo** (Ctrl+Z / Ctrl+Y, toolbar buttons) for canvas changes: devices, cables, moves, notes and names (settings typed in the CLI or the config tabs are not undone). **Copy / paste / duplicate** (Ctrl+C / Ctrl+V / Ctrl+D) copies the selected devices and the cables between them, with new names; IP addresses are cleared so there are no duplicates. **Shift+drag** draws a selection box, Ctrl+click adds a device to the selection, Delete removes the selection. **Double-click a device name** to rename it on the canvas. **Hover a device** to see its ports, link state, addresses and neighbours. **Notes** (N or the Note button) put text on the canvas and are saved with the topology. **Draw** adds coloured areas, circles, lines and pictures (floor plan, map) behind the devices, for example one area for each VLAN or OSPF area. **Arrange** groups the selected devices into a *cluster* (one cloud, double-click to open) or puts them in a row, column or grid; guides help while you drag. **Ctrl+F** finds a device by name, IP or MAC address. **Picture** saves the whole network as a PNG image or prints it with address tables and configurations. **Share** packs the network into a link (nothing is saved on a server). **Multiuser** connects your network with the one of a friend on another computer (two at a time, straight from computer to computer, by exchanging two codes). The *Info* tab of a device gives it an own icon or saves it as a *template*; the *Config* tab exports and loads configurations as `.txt` files and does a factory reset. **F** fits the whole network on screen. The keyboard button lists every shortcut. Port labels and link lights are placed outside the device's name and IP lines, so text does not overlap. |
| **Devices** | Router, L2 switch, L3 switch, firewall, hub, bridge, repeater, sniffer, network controller, PC, laptop, smartphone, tablet, IP phone, analog phone, Home VoIP, server, printer, IP camera, TV, wireless router, access point, wireless LAN controller, DSL and cable modem, coaxial splitter, cell tower, WAN cloud, Internet, home gateway, 19 smart things, and boards (MCU, SBC) that run Python. Configure each device with forms or the CLI. The **Hardware catalogue** button shows every router and switch model with its front panel. |
| **Connections (cables)** | The left panel of the simulator has 9 connection types: Automatic (picks ports and the correct cable), Console (rollover), USB console, Copper straight-through, Copper crossover, Fibre single-mode, Fibre multi-mode, Serial DCE and Serial DTE. Real rules apply. A straight-through cable between two PCs stays down: like devices need a crossover, unless one end has Auto-MDIX (the older 2950, 1841, 2811 and 2621XM do not). Fibre only fits SFP ports. The DCE end of a serial cable must have `clock rate 64000`, or the line protocol stays down; check it with `show controllers s0/1/0`. A console cable from a PC to a router or switch opens the device CLI in the PC's **Terminal** tab. |
| **Physical view** | Click **any** device, then open the **Physical** tab. You see a drawing of the device with every port, its name and live LED (green = up, amber = STP blocking or err-disabled, dark = down); plugged cables are shown on the port. **Move the cursor over any part** (port, console, LED, slot, power, USB/HDMI/VGA, antenna, model plate) and a card shows its details. To magnify, pick a level with the **Zoom lens** buttons above the drawing (Off / 1.5x / 2x / 3x; off by default; the choice applies to every drawing and is remembered). The card lists status, connected device, VLAN or IP, MAC, speed, connector, or what the part is used for. Click a port to pin its details. Turn the power off and on (unsaved router/switch configuration is lost, as on a real device), add or remove router modules (WIC-1T, WIC-2T, HWIC-2T, HWIC-4T, HWIC-1GE-SFP, NIM-2T, NIM-4T, NIM-1GE, NIM-2GE) while the power is off, and replace the model. **Models (62):** routers 2621XM, 1841, 2811, 1941, 2901, 2911, ISR 4321, ISR 4331, Catalyst 8200; L2 switches 2950T-24, 2960-24TT, 2960-48TT, 2960-X 24TS, Catalyst 1000-24T, 9200L-24T, 9200L-48T; L3 switches 3560-24PS, 3650-24PS, 3850-24T, Catalyst 9300-24T, 9300-48P; firewalls PacketShala FW-4, ASA 5506-X, ASA 5516-X, Firepower 1010, 1120, Sophos XGS 87, XGS 107, XGS 116, XGS 128 (Sophos interfaces are named Port1, Port2 ... as on the real box, and accept `interface port1` in the PacketShala CLI; real Sophos boxes are managed from a web GUI, PacketShala gives them the same Cisco-style firewall CLI); wireless routers Linksys WRT54G, WRT300N, TP-Link Archer C6, Cisco RV160W; access points Aironet 1832i, 2802i, Catalyst 9120AXI, Meraki MR36; PCs Dell OptiPlex 7010, HP EliteDesk 800 G6, Lenovo ThinkCentre M70q; laptops Dell Latitude 5440, ThinkPad T14, HP ProBook 450 G9; servers Dell PowerEdge R740, HPE ProLiant DL380 Gen10, PowerEdge T150; printers HP LaserJet Pro M404dn, LaserJet Enterprise M507, Brother HL-L6200DW; IP cameras Hikvision DS-2CD2143G2-I, Axis P3245-V, Axis P1455-LE; plus logical Cloud and Internet objects. Browse all of them in Device Configuration > Hardware catalogue, and choose the model for new devices in the simulator's left panel (Device + Model). |
| **Learn** | 7 CCNA modules (Network Fundamentals, Network Access, IP Connectivity, IP Services, Security Fundamentals, Automation and Programmability, New in CCNA v2.0) and module 8, "Beyond CCNA" (advanced routing, VPN, IP phones and e-mail), for everybody who wants to go further. Module 7 has a table that shows where every topic of the exam 200-301 v2.0 is taught. Each topic has English and Hindi explanations, key points and a mini quiz. |
| **Labs** | 80 labs from beginner to advanced (VLANs, trunking, inter-VLAN routing, static routes, OSPF, OSPFv3, EIGRP, IPv6 with SLAAC, DHCP, NAT/PAT, ACLs, STP, EtherChannel, HSRP and VRRP, RADIUS login, port security, RA guard, SSH, SCP backup, DNS records, PoE, cable faults, hub, guest Wi-Fi, Ansible, and beyond CCNA: OSPF areas, redistribution, BGP, GRE, IPsec VPN, port forwarding, IPv6 ACL, DHCPv6, root guard, VTP, IP phones with dial-peers and e-mail between two companies). *Check my work* runs real checks against the simulated network. |
| **My labs** | Make your own labs, for yourself or for a class: build the start network, write the task, solve it once, and PacketShala suggests the checks from the difference. You can add more checks by hand (ping, DHCP, VLAN, OSPF neighbour, web page, phone call, e-mail ...). **Rules for students:** points, time limit, test with one submission, locks (only CLI, no new cables, closed devices ...), other IP addresses for every student, teacher password. The students send back a **result file**; you import those of the whole class and get a table (also for Excel). **For students** saves a file without the solution. Students import it under *Practical Labs > My labs*, in the Windows app or in the browser version. |
| **Subnetting** | Calculator, VLSM and FLSM planners, range-to-CIDR, step-by-step "magic number" explanations and a practice quiz. |
| **Troubleshooting** | 28 tickets (wrong IP or mask, wrong gateway, shutdown interface, broken or too long cable, duplex and speed mismatch, VLAN mismatch, trunk error, static route, OSPF, DHCP, DNS, ACL, NAT, four IPv6 tickets and four office tickets with IP phones, e-mail and a hub, each group on a network of its own). Each has symptoms, hints and a full explanation after you solve it. A *random ticket* combines two faults. |
| **Office scenarios** | 8 realistic designs (small office, 50-user VLSM office, multi-floor L3 core, guest Wi-Fi, CCTV network, dual ISP, secured DMZ and branch over serial) with 22 challenges. |
| **Quiz & exams** | Topic quizzes, random quizzes, timed exams with 20, 50 or 100 questions, and practical exams that use the simulator. Includes history, review of wrong answers and weak areas. The bank has more than 300 questions. |
| **Command reference** | About 506 IOS commands with mode, syntax, examples and notes. Commands that are only approximated are marked. |
| **Notes** | Create, search, bookmark and tag notes. Export them as Markdown or JSON. |
| **Progress** | Charts of quiz scores and activity, module and lab progress, strong and weak areas, and exam history. |
| **AI assistant** | A CCNA tutor built in (button at the bottom of the sidebar, and **Ask AI** in the simulator). Ask in Hinglish, Hindi or English: "router aur PC kaise connect karun?", "mera ping kyun fail ho raha hai?", "is lab ka next step?". With *Include my network* ticked it reads a text snapshot of your devices, addresses, cables and running-configs, so it can point at the real mistake; the *network snapshot sent* link under your question shows exactly what was sent. In labs it gives hints before full solutions; it is switched off in practical exams. Needs internet and a key for one of two services (Settings > AI assistant): **Google Gemini** (free tier with per-minute and daily limits; key from aistudio.google.com, no card) or **Claude by Anthropic** (paid per use, a few US cents per question with Claude Opus 5.5, less with Sonnet or Haiku). For Gemini, PacketShala picks the newest Flash model by itself and switches when Google retires a model. It explains and suggests; it cannot change your network, and it can be wrong. |
| **Settings** | Dark or light theme, language (English, Hindi or both), profile, backup export and import, reset, and version information. |

---

## 3. How it works (architecture)

```
Browser (React + TypeScript)                Python (FastAPI)              SQLite
┌──────────────────────────────┐   /api    ┌──────────────────┐        ┌──────────────┐
│ UI pages, topology canvas    │ ────────► │ progress, quiz,  │ ─────► │ packetshala.db    │
│ PacketShala simulation engine     │           │ notes, settings, │        │ (your data)  │
│ (IOS-style CLI, L2/L3 logic) │ ◄──────── │ backup/restore   │        └──────────────┘
└──────────────────────────────┘           │ serves the UI    │
                                           └──────────────────┘
```

- **The simulation engine** (`frontend/src/engine`) is written from scratch in TypeScript and runs in the browser. It models:
  - interfaces, MAC tables, ARP and proxy ARP;
  - VLANs, access ports and 802.1Q trunks;
  - spanning tree (PVST+, Rapid PVST+, MST), EtherChannel and port security;
  - routing: connected, static and floating static routes, OSPF (neighbors, DR/BDR by priority, passive interfaces, cost, hello/dead and area mismatch checks) and EIGRP (AS number, network statements with wildcards, passive interfaces, classic bandwidth + delay metric, successors and feasible successors, variance, AS-mismatch detection);
  - IPv6: global, EUI-64 and link-local addresses, `ipv6 unicast-routing`, SLAAC for PCs (prefix from the router advertisement, router link-local as gateway), static IPv6 hosts, Neighbor Discovery (NS/NA, solicited-node multicast), IPv6 static and default routes, OSPFv3 with areas, EIGRP for IPv6, RIPng, prefix delegation, tunnels (manual, 6to4, ISATAP, GRE), ping and traceroute;
  - inter-VLAN routing (router-on-a-stick and SVIs);
  - DHCP (router pools, server pools and relay), DNS (including a forwarder, SOA and a cache), websites with several pages and pictures, FTP with permissions, DHCPv6, NTP with an own time, and SSH reachability;
  - QoS (marking, policing, shaping, LLQ, CBWFQ, WRED), running traffic and the load of every line, SNMP, NetFlow, SPAN;
  - NAT and PAT, policy based routing, IP SLA with tracked routes, VRF;
  - standard, extended and named ACLs;
  - a simplified zone firewall, wireless SSIDs and saved or running configuration.
- **The backend** (`backend/app`) is a small FastAPI server. It stores your progress in SQLite and serves the built UI, so you only open one address.

**Why not GNS3 or EVE-NG inside?** Those need Linux virtual machines or Docker, and Cisco images that cannot legally be shipped. PacketShala is designed to be a 2-click install on a normal Windows laptop. The engine is modular, so a real emulator back end could be added later.

---

## 4. Folder structure

```
packetshala/
├── PacketShala.exe             ← double-click to run (Windows desktop app, no Python needed)
├── START.bat              ← alternative: run with your own Python (Windows)
├── BUILD_EXE.bat          ← rebuild PacketShala.exe after code changes
├── start.sh               ← same for Linux / macOS
├── BUILD_FRONTEND.bat     ← rebuild the UI after code changes (needs Node.js)
├── DEV.bat                ← developer mode with hot reload
├── RUN_TESTS.bat          ← run all automated tests
├── README.md
├── PRIVACY.md
├── docs/                  ← website (GitHub Pages: branch main, folder /docs)
│   └── app/               ← browser version, made by `npm run build:web`
├── store/                 ← Microsoft Store package (manifest, icons, test)
├── backend/
│   ├── app/main.py        ← REST API + serves frontend/dist
│   ├── app/db.py          ← SQLite schema and helpers
│   ├── data/packetshala.db     ← YOUR DATA (created on first start)
│   ├── tests/test_api.py
│   ├── requirements.txt   ← runtime packages (fastapi, uvicorn)
│   └── requirements-dev.txt
└── frontend/
    ├── dist/              ← prebuilt user interface (served by the backend)
    ├── package.json
    └── src/
        ├── engine/        ← simulation engine (devices, L2, L3, services, ACL, NAT, CLI)
        │   └── cli/       ← IOS-style CLI and PC command prompt
        ├── data/          ← labs, learning modules, troubleshooting, office, quiz, commands
        ├── components/    ← topology canvas, terminal, quiz runner, mission bar …
        ├── pages/         ← one file per sidebar section
        └── lib/           ← API client, store, subnet maths, stats
```

---

## 5. Using PacketShala: a short tour

1. **Simulator.**
   - Click *Router* in the left panel and click the canvas to place it. Ctrl+click *PC* and click the canvas twice to place two PCs (Esc stops). You can also drag devices on.
   - Click a cable type under **Connections** and then click two devices to link them (or drag from the blue dot under a device). Ctrl+click the cable type to connect several pairs in a row. Made a mistake? Ctrl+Z.
   - Click the router, open the **CLI** tab, and type:
     ```
     enable
     configure terminal
     interface g0/0
     ip address 192.168.1.1 255.255.255.0
     no shutdown
     end
     ```
   - Open a PC's **Command Prompt** and type `ipconfig 192.168.1.10 255.255.255.0 192.168.1.1`, then `ping 192.168.1.1`. The *Packet flow* panel opens and shows each step.
   - Useful CLI help: `?`, Tab completion, `show running-config`, `show ip interface brief`, `show vlan brief`, `show ip route`, `show ip ospf neighbor`, `do` commands, and `copy running-config startup-config` (or `wr`).
2. **Labs.**
   - Pick a lab and press **Start lab**. Its topology loads in the simulator.
   - Configure the devices, then press **Check my work**. Use *Hint* if you get stuck; *Solution* shows the full commands.
3. **Troubleshooting.** Start a ticket, find the fault with `show` commands and ping, fix it, and press *Check*. The explanation of what was wrong appears after you solve it.
4. **Quiz.** Choose topic, random or timed mode, or a 20/50/100-question mock exam. Wrong answers are reviewed at the end, and weak topics appear on the Dashboard.

5. **AI assistant.** Press **AI Assistant** (bottom of the sidebar) or **Ask AI** (simulator toolbar). The first time, choose **Google Gemini** (free: aistudio.google.com > Get API key; the key starts with AQ. or AIza) or **Claude** (paid: platform.claude.com > API keys; separate account from claude.ai, needs a little credit) and paste the key. Then ask anything, for example *"Router aur PC ko kaise connect karun?"* or *"Mere network mein kya galat hai?"*. Commands in answers have a Copy button.

Your simulator workspace is auto-saved in the browser. Progress, quiz history, notes and settings are saved in `backend\data\packetshala.db`.

---

## 6. Backup and restore

- **Easiest:** *Settings → Local database & backup → Export backup (JSON)* downloads a `.json` file with all progress, notes, quiz history, settings and your simulator workspace. On another PC (or after reinstalling), use *Settings → Import backup*.
- **Manual:** stop PacketShala (close the START window), then copy `backend\data\packetshala.db` somewhere safe. To restore, put the file back in the same place.
- **Moving to a new version:** copy `backend\data\packetshala.db` from the old folder into the new folder before the first start.

---

## 7. Troubleshooting the app itself

| Problem | Fix |
|---|---|
| `Python 3.10 or newer was not found` | Install Python from python.org and tick **Add python.exe to PATH**. Then close and reopen the folder and run START.bat again. You can check with `py --version` in a Command Prompt. |
| `pip install failed` | First start needs Internet to download FastAPI and Uvicorn. Check the connection or your office or college proxy, then run START.bat again. After it succeeds once, no Internet is needed. |
| `Port 8000 is already in use` | PacketShala is probably already running: look for another START window. To use another port, open a Command Prompt in the folder and run the two commands shown after this table. |
| Browser shows "This site can't be reached" | Wait a few seconds and refresh. The server needs 2–3 seconds to start. Check the START window for errors. |
| Page is blank, or "frontend\dist is missing" | The ZIP was not fully extracted. Extract it again. If you changed the source code, run `BUILD_FRONTEND.bat` (needs Node.js LTS). |
| Banner "Backend not reachable" | The START window was closed. Run START.bat again. The simulator keeps working, but progress is not saved while it is offline. |
| Antivirus or SmartScreen warns about START.bat | It is a plain text script. You can open it in Notepad to read every line. Choose *More info → Run anyway*. |
| Something is broken after an update | Delete the `backend\.venv` folder and run START.bat. It reinstalls packages; your data in `backend\data` is kept. |
| Start completely fresh | *Settings → Reset*, or stop PacketShala and delete `backend\data\packetshala.db`. |

Commands to run PacketShala on another port (replace 8010 with any free port):

```bat
set PACKETSHALA_PORT=8010
```

```bat
START.bat
```

---

## 8. For developers

Requirements: Python 3.10+ and Node.js 20+.

```bat
DEV.bat
```

`DEV.bat` starts the backend with auto-reload on port 8000 and the Vite dev server on http://localhost:5173 with hot reload. The dev server sends `/api` requests to the backend.

Manual commands:

```bash
cd frontend
```

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run build
```

`npm run build` writes `frontend/dist`, which is what START.bat serves.

```bash
npm run build:web
```

`npm run build:web` writes the browser version to `docs/app`. It has no backend: `src/lib/webdb.ts` answers the same API calls from IndexedDB and `src/lib/webai.ts` talks to Gemini.

### Tests

```bat
RUN_TESTS.bat
```

Or run each part by hand. Frontend tests cover the engine, all 80 labs (they must fail before and pass after the solution), every troubleshooting fault, the office scenarios, quiz consistency and every command-reference example:

```bash
cd frontend
```

```bash
npm test
```

Backend API tests (from the `packetshala` folder):

```bash
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
```

```bash
backend/.venv/bin/python -m pytest backend/tests
```

On Windows the Python path is `backend\.venv\Scripts\python`.

### Extending PacketShala

- **New lab:** add an object to `frontend/src/data/labs/*.ts`. It needs a topology spec (devices, links, start configs), `checks`, hints and the `solution` commands. The lab test automatically verifies it fails at start and passes after the solution.
- **New troubleshooting fault:** add it to `FAULTS` in `frontend/src/data/trouble.ts`.
- **New quiz questions:** add them to `frontend/src/data/quiz.ts` or to a learning module.
- **New command:** implement it in `frontend/src/engine/cli/` and document it in `frontend/src/data/commands.ts`. The commands test runs every example.
- **New device type:** add it in `frontend/src/engine/devices.ts`.

### Database

SQLite file: `backend/data/packetshala.db`. Set the `PACKETSHALA_DB` environment variable to use a different path.

Tables:

| Table | Contents |
|---|---|
| `projects` | Saved topologies |
| `lab_progress` | Lab progress |
| `topic_progress` | Learning topic progress |
| `trouble_progress` | Troubleshooting progress |
| `quiz_attempts` | Quiz and exam attempts with per-question answers |
| `activity` | Study time per day |
| `events` | Activity log |
| `notes` | Notes |
| `settings` | Key/value settings |

Tables are created automatically on start.

---

## Limitations

PacketShala tries hard to be correct for the CCNA syllabus, but it is a model, not real equipment.

- **Not real Cisco IOS.** Output formats are close to IOS but simplified. Unsupported commands answer `% Invalid input`. Real IOS has thousands of commands; PacketShala implements the ones used in CCNA practice (listed in *Command Reference*).
- **Simulated, not measured.**
  - There are no real packets on a wire. The time of the network runs (hellos, ages, spanning tree states, HSRP hold times, leases). A ping answers after about one millisecond, or later when a line on the way is full.
  - Load: the traffic generators and phone calls are calculated as rates (kbit/s), not packet by packet. From that come the queues, the loss and the delay of QoS.
  - Routing protocols find new routes at once. When a neighbour behind a switch fails, OSPF, EIGRP and RIP notice it at once instead of after the dead timer. Areas, stub areas, NSSA, virtual links, summaries and authentication work.
- **Hardware models are a port/slot catalogue.** Each model has the real interface names, port counts and slot numbering, but every model runs the same PacketShala engine, so feature differences between real platforms (and things like stacking, RAM or licences) are not simulated. PoE is: a switch model with PoE has a power budget (`show power inline`), and an access point, camera or IP phone set to "Powered by the switch" stays off without it. Panel drawings are original PacketShala illustrations, not product photos (real photos are copyrighted). For PCs, laptops, servers, printers, cameras, access points, wireless routers, cloud and internet the PacketShala interface names stay the same on every model (FastEthernet0, Wireless0, Radio0, Ethernet1-4 ...); the model changes the drawing, port labels and specs. Extra ports a real device has (server NIC 2-4, iDRAC/iLO, USB, HDMI, VGA ...) are drawn and explained on hover but marked "not simulated". HWIC-4ESW-style switch modules on routers are not included.
- **Approximated features.**
  - HSRP, VRRP and GLBP (state, priority, preempt, tracking), the firewalls (ASA: the commands of CCNA Security and Packet Tracer, no contexts, no failover, no FirePOWER; the IPS knows five ICMP signatures), wireless (signal and speed come from the distance on the canvas; walls, roaming times and airtime are not calculated) and IP cameras or printers are simplified.
  - Speed, duplex, cable length and cable faults decide if a link is up, half duplex or damaged. A damaged link loses pings and counts CRC errors or late collisions in a fixed pattern. There is no real signal.
  - Storm control: the settings and the show output work, but there is no traffic storm in the simulator that it could stop. RA guard, port security, BPDU guard, DHCP snooping and DAI really block.
  - AAA: a server has RADIUS and TACACS+ with clients, keys and users. Rights per command are not simulated.
  - Ansible on a PC (Linux or macOS): a small part written for PacketShala, with the modules ios_command, ios_config, ios_vlans, ios_hostname, ios_facts, ios_ping and debug, variables, loops, `when` and `--check`. No roles, no Jinja filters except `default`.
  - The Linux and macOS command line of a PC knows the usual network commands, it is not a real shell.
  - IP phones: a router works as call manager (`telephony-service`). Registration, numbers, dial-peers and the way of the voice packets are simulated, but there is no sound, no voicemail, no SIP phones and no Cisco Unified Communications Manager.
  - E-mail: SMTP and POP3 between PacketShala's own servers. No encryption, no IMAP, no attachments. No message ever leaves the simulator.
  - Hub: one collision domain and half duplex. Collisions are explained and counted only for a duplex mismatch.
  - SNMP: about 60 objects of the usual MIBs (system, interfaces, IP, routes, ARP, bridge, CDP, VLANs) with real values. NetFlow: versions 1, 5 and 9 for IPv4, no Flexible NetFlow.
  - IP SLA: the probes icmp-echo, tcp-connect, http and dns with success or failure. No jitter probes and no measured times.
  - VRF: connected and static routes. OSPF, EIGRP, RIP and BGP run in the global table only.
  - With two `ip nat inside source ... interface X overload` rules, PacketShala picks the rule that matches the outgoing interface. Real IOS needs route-maps for that.
- **IPv6 and EIGRP are simplified.**
  - IPv6: firewall rules that name IPv4 addresses do not match IPv6 (IPv6 uses "any" rules and the security levels), no duplicate address detection. OSPFv3 has no authentication (IPsec). NAT between IPv6 and IPv4 is the old NAT-PT; there is no NAT64.
  - EIGRP: classic configuration, no named mode. The result is the converged table; the DUAL query/reply process is not animated.
- **Own labs.** The file for students has no solution, but without a teacher password its checks can be read with a text editor. With a password they are only hidden, not encrypted: an expert can still get them. The time limit uses the clock of the student's computer. The points in a result file do not count by themselves: PacketShala checks the network of the student again on the teacher's computer.
- **AI assistant.** Answers come from an AI model (Gemini or Claude) and can be wrong or not match PacketShala exactly; check them with show commands and ping. It needs internet and a Gemini or Anthropic API key. Your question, the chat so far and (if ticked) the network snapshot are sent to the chosen service (Google or Anthropic). Gemini's free tier has daily limits, and Google may use free-tier data to improve its products. It only reads the snapshot; it does not type commands or change devices for you.
- **VPN and BGP are simplified.**
  - IPsec: the settings of both routers are compared and the packets are shown as ESP, but nothing is really encrypted. IKEv1 with a shared key, site-to-site and GRE with `tunnel protection`. No certificates, no IKEv2, no DMVPN, no remote-access VPN.
  - BGP: IPv4, eBGP and iBGP with the usual best-path rules, route reflectors and route-maps for redistribution. No communities, no confederations, no MD5 check, no timers.
  - SPAN (`monitor session`) and VTP pruning are accepted but have no effect.
- **Not included.** IoT devices, Python programming inside the simulator, multi-user labs, and automation APIs (covered as theory only, except the small Ansible).
- **One user, local only.** (Windows app and START.bat; the browser version has no server at all.) There is no login, and it is designed for one person on `127.0.0.1`. The server refuses requests that do not come from its own window (another computer, or a web page of another site). Do not expose it to a network.

For real-device behaviour, verify important configurations on Cisco Packet Tracer, real hardware or an official lab.

---

Version 2.22.0 · Made for learning · Data stays on your computer (only questions you send to the AI assistant go out).
