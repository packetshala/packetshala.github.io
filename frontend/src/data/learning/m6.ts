import type { Module } from '../types';

export const m6: Module = {
  id: 'm6',
  num: 6,
  title: 'Automation and Programmability',
  weight: '10%',
  intro: 'Why automation matters, controller-based networking and SDN, APIs, REST, JSON, configuration management tools and the basics of Python for networking.',
  topics: [
    {
      id: 'm6-automation',
      title: 'Network automation',
      en: `**Automation** = using software to configure, verify and operate the network instead of typing commands device-by-device.

Benefits: **fewer human errors**, **consistency**, **speed** at scale, easier compliance, faster troubleshooting with data.

Impact on network management: configurations come from **templates + variables**, changes go through version control (Git), validation is automatic. Engineers spend less time typing and more time designing.

**Traditional vs controller-based**: traditional = each device has its own control plane, configured individually (CLI/SSH). Controller-based = a central controller holds the policy and programs the devices through APIs.`,
      hi: `**Automation** = software se network configure/check karna, har device par haath se command type karne ke bajaye.

Fayde: kam galtiyaan, consistency, speed, compliance. Config **template + variables** se banta hai aur Git mein save hota hai.`,
      example: 'Adding VLAN 50 to 200 switches: manually = hours and typos; with a script/Ansible playbook = minutes and identical results.',
      mistakes: ['Thinking automation removes the need to understand networking.', 'Automating without testing (an error is replicated everywhere).'],
      quiz: [
        { q: 'What is a key benefit of network automation?', o: ['Requires no planning', 'Reduces human configuration errors', 'Eliminates routing protocols', 'Replaces all hardware'], a: 1, e: 'Consistency and fewer mistakes.' },
      ],
      exercise: 'Look at a lab "Configuration Commands" section and mark which values would be variables in a template.',
    },
    {
      id: 'm6-controller',
      title: 'Controller-based networking',
      en: `Device functions are divided into **planes**:
- **Data plane**: forwarding frames/packets (switching ASICs).
- **Control plane**: building tables - routing protocols, STP, ARP.
- **Management plane**: SSH, SNMP, Syslog - how admins manage the device.

A **controller** centralises (part of) the control plane:
- **Northbound API (NBI)**: between the controller and applications/scripts (usually REST).
- **Southbound API (SBI)**: between the controller and network devices (OpenFlow, NETCONF, RESTCONF, SSH, SNMP).

Cisco examples: **Catalyst Center (DNA Center)** for campus, **ACI/APIC** for data centres, **SD-WAN (vManage)** for WANs, **Meraki** cloud.

**Underlay** = physical network carrying traffic; **overlay** = virtual tunnels built on top (VXLAN, SD-Access fabric); **fabric** = the whole combination.`,
      hi: `Device ke 3 planes: **data plane** (forwarding), **control plane** (routing/STP tables banana), **management plane** (SSH/SNMP).

**Controller** control/management ko centralize karta hai. **Northbound API** = controller <-> apps (REST). **Southbound API** = controller <-> devices (NETCONF, OpenFlow).

Underlay = physical network, overlay = uske upar virtual tunnels.`,
      example: 'With Catalyst Center, an engineer defines "Guests may only reach the Internet" once; the controller pushes the policy to all switches and APs.',
      mistakes: ['Mixing northbound and southbound.', 'Thinking the data plane moves to the controller (forwarding stays on the devices).'],
      quiz: [
        { q: 'Which plane is responsible for building the routing table?', o: ['Data', 'Control', 'Management', 'Application'], a: 1, e: 'Routing protocols run in the control plane.' },
        { q: 'Which API sits between a controller and the network devices?', o: ['Northbound', 'Southbound', 'Eastbound', 'Westbound'], a: 1, e: 'Southbound interfaces program devices.' },
      ],
      exercise: 'For OSPF, STP, ARP, SSH and frame forwarding, write which plane each belongs to. Then run a real controller in Lab 79.',
    },
    {
      id: 'm6-sdn',
      title: 'SDN',
      en: `**Software-Defined Networking** separates the control logic from the forwarding hardware and makes the network **programmable**.

SDN architecture layers:
1. **Application layer** - business apps, scripts, orchestration.
2. **Control layer** - the SDN controller (policy, topology view).
3. **Infrastructure layer** - switches/routers forwarding traffic.

Cisco **SD-Access** (campus): fabric with LISP (control), VXLAN (data) and TrustSec (policy), managed by Catalyst Center. **SD-WAN**: centrally managed WAN with vManage (management), vSmart (control), vBond (orchestration) and WAN edge routers - uses multiple transports (MPLS, Internet, LTE) with application-aware routing.`,
      hi: `**SDN** control logic ko hardware se alag karke network ko **programmable** banata hai. Layers: Application -> Control (controller) -> Infrastructure (devices).

Cisco SD-Access (campus) aur SD-WAN (branches ko MPLS + Internet par centrally manage karna).`,
      example: 'SD-WAN sends voice over MPLS and Office 365 directly over the local Internet link based on central policy.',
      mistakes: ['Assuming SDN means no hardware.', 'Confusing SD-Access (campus) and SD-WAN.'],
      quiz: [
        { q: 'In SDN, where is the centralised view of the network kept?', o: ['On each switch', 'In the controller', 'In DNS', 'In the data plane'], a: 1, e: 'The controller maintains the global view.' },
      ],
      exercise: 'Compare in Notes: configuring 10 branch routers by CLI vs with an SD-WAN controller.',
    },
    {
      id: 'm6-api',
      title: 'APIs',
      en: `An **API (Application Programming Interface)** lets software talk to software in a defined way.

Network APIs:
- **REST** (HTTP-based) - most common for controllers.
- **NETCONF** (SSH, port 830, XML data, YANG models) - device configuration with transactions.
- **RESTCONF** (HTTPS, JSON/XML, YANG) - REST-style access to YANG data.
- **gRPC / gNMI** - streaming telemetry.

**YANG** is a data modelling language describing what can be configured/monitored (e.g. an interface has name, description, enabled, ipv4 address).

Authentication to APIs: basic auth, API keys, tokens (OAuth).`,
      hi: `**API** = software ka software se baat karne ka tareeka. Network mein: **REST** (HTTP), **NETCONF** (SSH 830, XML), **RESTCONF** (HTTPS, JSON). **YANG** = data model jo batata hai kya configure ho sakta hai.`,
      example: 'A script calls GET https://controller/api/v1/network-device and receives the list of devices in JSON.',
      mistakes: ['Confusing NETCONF (XML over SSH) with RESTCONF (HTTPS).', 'Thinking YANG is a transport protocol (it is a data model).'],
      quiz: [
        { q: 'Which protocol uses XML over SSH (port 830)?', o: ['RESTCONF', 'NETCONF', 'SNMP', 'gRPC'], a: 1, e: 'NETCONF.' },
        { q: 'What is YANG?', o: ['A transport protocol', 'A data modelling language', 'An encryption method', 'A Cisco IOS mode'], a: 1, e: 'YANG models configuration/state data.' },
      ],
      exercise: 'Write the JSON a REST API might return for one interface of a router (name, IP, status).',
    },
    {
      id: 'm6-rest',
      title: 'REST',
      en: `**REST (Representational State Transfer)** APIs use **HTTP methods** on **resources (URLs)**:

| HTTP method | CRUD action | Example |
|---|---|---|
| **GET** | Read | GET /devices |
| **POST** | Create | POST /vlans |
| **PUT** | Update/replace | PUT /vlans/10 |
| **PATCH** | Partial update | PATCH /interfaces/g0-1 |
| **DELETE** | Delete | DELETE /vlans/10 |

REST characteristics: **client-server**, **stateless** (each request contains everything needed), cacheable, uniform interface.

HTTP status codes: **200 OK**, 201 Created, 204 No Content, **400** Bad Request, **401** Unauthorized, **403** Forbidden, **404** Not Found, 500 Internal Server Error.

Fun fact: the PacketShala Windows app itself has a REST API - its window uses GET/POST/PUT/DELETE on /api/projects, /api/notes, etc.`,
      hi: `**REST API** HTTP methods use karta hai: **GET** = padhna, **POST** = banana, **PUT/PATCH** = update, **DELETE** = mitaana. REST **stateless** hai.

Status codes: 200 OK, 201 Created, 400 galat request, 401 login nahi, 403 permission nahi, 404 nahi mila, 500 server error.

PacketShala ka Windows app khud REST API use karta hai (/api/notes, /api/projects).`,
      example: 'GET http://127.0.0.1:8000/api/health returns {"ok": true, "version": "2.22.0", ...} - open it in your browser while the PacketShala Windows app runs (the browser version has no server).',
      mistakes: ['Using GET to change data.', 'Confusing 401 (not authenticated) and 403 (not allowed).'],
      quiz: [
        { q: 'Which HTTP method creates a new resource?', o: ['GET', 'POST', 'DELETE', 'HEAD'], a: 1, e: 'POST = Create.' },
        { q: 'What does HTTP status 404 mean?', o: ['Unauthorized', 'Not Found', 'Server error', 'Created'], a: 1, e: '404 Not Found.' },
        { q: 'What does "stateless" mean for REST?', o: ['The server stores sessions', 'Each request carries all information needed', 'No authentication is used', 'Only GET is allowed'], a: 1, e: 'No client context is stored between requests.' },
      ],
      exercise: 'Do Lab 79: ask the network controller with the REST client of a PC (ticket, then GET /api/v1/network-device). A real API too: with the PacketShala Windows app running, open http://127.0.0.1:8000/docs and try the GET /api/health endpoint. In the browser version, open https://api.github.com/repos/packetshala/packetshala.github.io instead: this is a real REST API that answers with JSON.',
    },
    {
      id: 'm6-json',
      title: 'JSON',
      en: `**JSON (JavaScript Object Notation)** is the most common data format for REST APIs. It is human-readable text.

Rules:
- **Objects** in \`{ }\` with **"key": value** pairs separated by commas.
- **Arrays** in \`[ ]\`.
- Values: string ("text" - **double quotes only**), number, \`true\`/\`false\`, \`null\`, object, array.
- Keys must be strings in double quotes. No trailing commas. No comments.

\`\`\`
{
  "hostname": "R1",
  "interfaces": [
    { "name": "GigabitEthernet0/0", "ip": "192.168.1.1", "enabled": true },
    { "name": "GigabitEthernet0/1", "ip": null, "enabled": false }
  ]
}
\`\`\`
Other formats: **XML** (tags, used by NETCONF) and **YAML** (indentation-based, used by Ansible).`,
      hi: `**JSON** REST API ka data format hai: \`{ }\` = object (key: value), \`[ ]\` = array. Strings **double quotes** mein, true/false/null chhote letters mein, last item ke baad comma nahi.

XML (tags) aur YAML (indentation) doosre formats hain.`,
      example: 'PacketShala "Export" saves your topology as JSON - open the .json file in Notepad to see devices, interfaces and links.',
      mistakes: ["Single quotes ('R1') - invalid JSON.", 'Trailing comma after the last item.', 'Writing True/False instead of true/false.'],
      quiz: [
        { q: 'Which is valid JSON?', o: ["{'name': 'R1'}", '{"name": "R1",}', '{"name": "R1", "up": true}', '{name: "R1"}'], a: 2, e: 'Double-quoted keys/strings, lowercase true, no trailing comma.' },
        { q: 'What does [ ] represent in JSON?', o: ['Object', 'Array', 'String', 'Comment'], a: 1, e: 'Square brackets = array.' },
      ],
      exercise: 'Export a topology from the simulator and find the "interfaces" array of one router in the JSON.',
    },
    {
      id: 'm6-config-mgmt',
      title: 'Configuration management tools',
      en: `Tools that keep device configurations consistent ("infrastructure as code"):

| Tool | Agent? | Push/Pull | Language | Notes |
|---|---|---|---|---|
| **Ansible** | **agentless** (SSH/NETCONF) | push | **YAML** playbooks | most popular for networks |
| **Puppet** | agent (or proxy for network devices) | pull | Puppet DSL (Ruby) manifests | master/agent |
| **Chef** | agent | pull | Ruby recipes / cookbooks | |
| Terraform | agentless | push (declarative) | HCL | provisioning cloud/infra |

Concepts: **idempotency** (running twice gives the same result), **configuration drift** (devices slowly differing from the standard), templates (Jinja2), source of truth, version control with Git.`,
      hi: `**Ansible** (agentless, SSH, YAML playbook, push) networking mein sabse popular. **Puppet/Chef** agent based, pull model. **Idempotent** = kitni bhi baar chalao, result same. **Config drift** = devices ka standard se dheere-dheere alag ho jaana.`,
      example: 'An Ansible playbook loops over 50 switches and ensures VLANs 10, 20, 30 exist with the right names; switches already correct are left untouched (idempotent).',
      mistakes: ['Saying Ansible needs an agent.', 'Mixing up Puppet (manifests) and Chef (recipes/cookbooks).'],
      quiz: [
        { q: 'Which tool is agentless and uses YAML playbooks?', o: ['Puppet', 'Chef', 'Ansible', 'SaltStack (agent mode)'], a: 2, e: 'Ansible connects via SSH/NETCONF without agents.' },
        { q: 'What is configuration drift?', o: ['Slow WAN links', 'Devices diverging from the intended configuration over time', 'STP convergence', 'NAT pool exhaustion'], a: 1, e: 'Manual changes cause devices to drift from the standard.' },
      ],
      exercise: 'Write (in Notes) a YAML list of 3 VLANs with id and name, as you would for an Ansible playbook. Then run a real playbook in Lab 46.',
      labs: ['lab-46'],
    },
    {
      id: 'm6-python',
      title: 'Python for networking (basics)',
      en: `Python is the most common language for network automation.

Basics:
\`\`\`
devices = ["10.0.0.1", "10.0.0.2"]          # list
vlans = {10: "SALES", 20: "HR"}            # dictionary
for ip in devices:                          # loop
    if ip.endswith(".1"):                   # condition
        print(f"Core router: {ip}")
\`\`\`
Popular libraries:
- **Netmiko** - SSH to devices and send commands.
- **NAPALM** - vendor-neutral get/set of configuration.
- **ncclient** - NETCONF. **requests** - REST APIs. **json** - parse JSON.
- **Nornir** - run tasks on many devices in parallel.

\`\`\`
import requests
r = requests.get("http://127.0.0.1:8000/api/health")
print(r.status_code, r.json()["version"])
\`\`\`
(The CCNA expects you to *read* simple Python/JSON, not write large programs.)`,
      hi: `Network automation ke liye **Python** sabse common hai. Basics: list \`[ ]\`, dictionary \`{ }\`, \`for\` loop, \`if\`.

Libraries: **Netmiko** (SSH commands), **NAPALM**, **requests** (REST API), **json**.

CCNA mein bas simple Python/JSON **padh ke samajhna** aana chahiye.`,
      example: 'Netmiko: connect to R1, run "show ip interface brief", and save the output for 100 routers in a loop.',
      mistakes: ['Wrong indentation (Python uses indentation for blocks).', 'Confusing a list [ ] with a dictionary { }.'],
      quiz: [
        { q: 'Which Python library is commonly used to send CLI commands over SSH to network devices?', o: ['requests', 'Netmiko', 'pandas', 'flask'], a: 1, e: 'Netmiko wraps SSH sessions to network devices.' },
        { q: 'In Python, what type is {"R1": "10.0.0.1"}?', o: ['List', 'Tuple', 'Dictionary', 'String'], a: 2, e: 'Curly braces with key: value = dictionary.' },
      ],
      exercise: 'Do Lab 78: PC, Tools, Python. Log in to three routers with netmiko and configure all of them with one program.',
    },
  ],
};
