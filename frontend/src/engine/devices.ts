import { defaultAsa, isAsaModel } from './asa';
import { newIot, THINGS } from './thingkinds';
import { defaultWlc, wlcServices } from './wlc';
import { withImages } from './images';
import { sameSubnet } from './ip';
import { defaultHw, hasHardware, hwModel, hardwarePorts, portsDriven, type HwState } from './hardware';
import type { Device, DeviceType, Iface, IfaceKind, IosConfig, Runtime, ServerServices, Topology } from './types';

export interface DeviceTemplate {
  type: DeviceType;
  label: string;
  model: string;
  prefix: string; // default name prefix
  ios: boolean; // has Cisco-style CLI
  description: string;
}

/** the program on a new board */
const BOARD_START = `# D0 blinks. Connect an LED to D0 with an IoT cable, then press Run.
from gpio import *
from time import *

pinMode(0, OUT)
while True:
    digitalWrite(0, HIGH)
    sleep(1)
    digitalWrite(0, LOW)
    sleep(1)
`;

export const DEVICE_TEMPLATES: DeviceTemplate[] = [
  { type: 'router', label: 'Router', model: 'Cisco 2911 (default) - 9 models', prefix: 'Router', ios: true, description: 'Default 2911: 3x GigabitEthernet + HWIC-2T (2x Serial). Choose other models (2621XM ... Catalyst 8200) and add WIC/HWIC/NIM modules in the Physical tab. Routing, NAT, DHCP, ACL, OSPF.' },
  { type: 'switch', label: 'L2 Switch', model: 'Catalyst 2960-24TT (default) - 9 models', prefix: 'Switch', ios: true, description: 'Default 2960-24TT: 24x FastEthernet + 2x GigabitEthernet. Other models from 2950 to Catalyst 9200, two of them with PoE. VLANs, trunks, STP, port-security.' },
  { type: 'l3switch', label: 'L3 Switch', model: 'Catalyst 3650-24PS (default) - 5 models', prefix: 'MLS', ios: true, description: 'Default 3650-24PS: 24x GigabitEthernet + 4x SFP uplinks. Also 3560 and Catalyst 9300. SVIs, routed ports, ip routing.' },
  { type: 'pc', label: 'PC', model: 'PC', prefix: 'PC', ios: false, description: 'Desktop with one Ethernet NIC.' },
  { type: 'laptop', label: 'Laptop', model: 'Laptop', prefix: 'Laptop', ios: false, description: 'Ethernet NIC + wireless NIC.' },
  { type: 'server', label: 'Server', model: 'Server', prefix: 'Server', ios: false, description: 'DHCP, DNS, HTTP, e-mail, FTP, TFTP, SCP/SFTP, NTP, Syslog and AAA (RADIUS, TACACS+) services.' },
  { type: 'printer', label: 'Printer', model: 'Network Printer', prefix: 'Printer', ios: false, description: 'Network printer (end host).' },
  { type: 'ipcam', label: 'IP Camera', model: 'CCTV IP Camera', prefix: 'Camera', ios: false, description: 'CCTV camera (end host).' },
  { type: 'ipphone', label: 'IP Phone', model: 'IP Phone', prefix: 'Phone', ios: false, description: 'Desk phone with a port to the switch and a port for a PC. Learns its voice VLAN from the switch and its number from a router with telephony-service.' },
  { type: 'analogphone', label: 'Analog Phone', model: 'Analog phone', prefix: 'OldPhone', ios: false, description: 'The old phone with a phone line: to a Home VoIP adapter, or to a modem port of the WAN cloud.' },
  { type: 'homevoip', label: 'Home VoIP', model: 'Home VoIP adapter', prefix: 'HomeVoIP', ios: false, description: 'Lets an analog phone make calls over the network: it registers at a router with telephony-service.' },
  { type: 'tv', label: 'TV', model: 'TV', prefix: 'TV', ios: false, description: 'Shows a picture when its coaxial cable reaches the provider (WAN cloud).' },
  { type: 'smartphone', label: 'Smartphone', model: 'Smartphone', prefix: 'Mobile', ios: false, description: 'Wi-Fi only. Web browser, e-mail and ping.' },
  { type: 'tablet', label: 'Tablet', model: 'Tablet', prefix: 'Tablet', ios: false, description: 'Wi-Fi only. Web browser, e-mail and ping.' },
  { type: 'hub', label: 'Hub', model: 'Hub', prefix: 'Hub', ios: false, description: 'Old 8-port repeater: sends every frame out of all other ports. One collision domain, half duplex, no MAC table.' },
  { type: 'repeater', label: 'Repeater', model: 'Repeater', prefix: 'Repeater', ios: false, description: 'Two ports: makes the signal fresh again, so a copper line can be longer than 100 m. Layer 1, half duplex.' },
  { type: 'bridge', label: 'Bridge', model: 'Bridge', prefix: 'Bridge', ios: false, description: 'Two ports with a MAC table: the grandfather of the switch. Frames for the same side do not cross it.' },
  { type: 'sniffer', label: 'Sniffer', model: 'Network sniffer', prefix: 'Sniffer', ios: false, description: 'Put it into a cable: it passes everything on and shows every frame. No SPAN needed.' },
  { type: 'firewall', label: 'Firewall', model: 'Firewall', prefix: 'Firewall', ios: true, description: 'Cisco ASA with its own commands (nameif, object, NAT, access-group, VPN), or a simple firewall with a rule table.' },
  { type: 'wrouter', label: 'Wireless Router', model: 'NL-WRT (home router)', prefix: 'WRouter', ios: false, description: 'Internet port, 4 LAN ports, Wi-Fi, DHCP and NAT. GUI configured.' },
  { type: 'ap', label: 'Access Point', model: 'NL-AP (autonomous AP)', prefix: 'AP', ios: false, description: 'Bridges SSIDs to VLANs on its Ethernet uplink.' },
  { type: 'wlc', label: 'Wireless LAN Controller', model: 'Cisco 3504 WLC', prefix: 'WLC', ios: false, description: 'Manages lightweight access points: networks, security, VLANs and channels in one place. Settings page in the web browser of a PC.' },
  { type: 'controller', label: 'Network Controller', model: 'Network controller', prefix: 'Controller', ios: false, description: 'SDN controller: finds routers and switches with SSH, shows them on one page, traces paths, configures them, and has a REST API. Open its address in the web browser of a PC.' },
  { type: 'cloud', label: 'Cloud (WAN)', model: 'Carrier Ethernet Cloud', prefix: 'Cloud', ios: false, description: 'Network of a provider: Ethernet lines, Frame Relay, DSL, cable TV and phone lines.' },
  { type: 'dslmodem', label: 'DSL Modem', model: 'DSL modem', prefix: 'DSL', ios: false, description: 'Phone line to the provider (WAN cloud) on one side, Ethernet on the other side.' },
  { type: 'cablemodem', label: 'Cable Modem', model: 'Cable modem', prefix: 'CableModem', ios: false, description: 'TV cable (coaxial) to the provider (WAN cloud) on one side, Ethernet on the other side.' },
  { type: 'splitter', label: 'Coax Splitter', model: 'Coaxial splitter', prefix: 'Splitter', ios: false, description: 'One TV cable in, two out: a cable modem and a TV on the same line.' },
  { type: 'celltower', label: 'Cell Tower', model: '4G cell tower', prefix: 'Tower', ios: false, description: 'Mobile network (4G): phones, tablets and routers with a 4G card reach the Internet through it.' },
  { type: 'homegateway', label: 'Home Gateway', model: 'Home gateway', prefix: 'HomeGateway', ios: false, description: 'Wi-Fi router for a smart home: things register here, and rules switch them. Its Wi-Fi is "HomeGateway", open.' },
  { type: 'thing', label: 'Smart thing', model: 'Smart thing', prefix: 'Thing', ios: false, description: 'Lamp, fan, sensor, door ... over Wi-Fi or cable, or as a part of a board.' },
  { type: 'mcu', label: 'Board (MCU)', model: 'Microcontroller board', prefix: 'MCU', ios: false, description: 'Small computer with pins D0 to D5 and A0 to A3. Runs a Python program that reads sensors and switches things.' },
  { type: 'sbc', label: 'Board (SBC)', model: 'Single-board computer', prefix: 'SBC', ios: false, description: 'Like the MCU, but with network: Ethernet and Wi-Fi, so its Python program can also open web pages and APIs.' },
  { type: 'internet', label: 'Internet', model: 'Internet (ISP edge)', prefix: 'Internet', ios: false, description: 'Simulated Internet with public hosts (8.8.8.8, www.example.com).' },
];

export function template(type: DeviceType): DeviceTemplate {
  return DEVICE_TEMPLATES.find((t) => t.type === type)!;
}

export function isIosDevice(d: Device | DeviceType): boolean {
  const t = typeof d === 'string' ? d : d.type;
  return t === 'router' || t === 'switch' || t === 'l3switch' || t === 'firewall';
}
/** hostname of a device (its name on the canvas, unless it was reset to "Router") */
export const hostOf = (d: Device): string => d.hostname ?? d.name;
export const factoryName = (t: DeviceType): string => (t === 'firewall' ? 'ciscoasa' : isSwitchType(t) ? 'Switch' : 'Router');

/** a switch, or a router with a switch card (HWIC-4ESW) */
export const switches = (d: Device): boolean => isSwitchType(d.type) || ((d.type === 'router' || d.type === 'firewall') && d.interfaces.some((i) => i.switchport));
export function isSwitchType(t: DeviceType) {
  return t === 'switch' || t === 'l3switch';
}
/** devices that only have Wi-Fi */
export function isMobile(t: DeviceType) {
  return t === 'smartphone' || t === 'tablet';
}
/** devices with an e-mail program */
export function hasMail(t: DeviceType) {
  return t === 'pc' || t === 'laptop' || isMobile(t);
}
export function isHostType(t: DeviceType) {
  return t === 'pc' || t === 'laptop' || t === 'server' || t === 'printer' || t === 'ipcam' || t === 'ipphone' || t === 'homevoip' || t === 'thing' || t === 'sbc' || t === 'controller' || isMobile(t);
}
/** boxes that pass every frame on without an address of their own: they only make the cable longer */
export const passes = (t: DeviceType): boolean => t === 'hub' || t === 'repeater' || t === 'bridge' || t === 'sniffer' || t === 'splitter';
/** the ports share one cable: half duplex, one collision domain */
export const isShared = (t: DeviceType): boolean => t === 'hub' || t === 'repeater';
export function isRouterLike(t: DeviceType) {
  return t === 'router' || t === 'firewall' || t === 'wrouter';
}

export function defaultIos(type: DeviceType): IosConfig {
  return {
    servicePwdEnc: false,
    domainLookup: true,
    users: [],
    lineCon: { login: 'none', transport: 'none' },
    lineVty: { login: 'login', transport: 'all' },
    ipRouting: type === 'router' || type === 'firewall' || type === 'wrouter',
    staticRoutes: [],
    ospf: [],
    vlans: isSwitchType(type) ? { 1: { name: 'default' } } : {},
    stpMode: 'pvst',
    stpPriority: {},
    dhcpPools: [],
    dhcpExcluded: [],
    dhcpSnooping: false,
    dhcpSnoopingVlans: [],
    arpInspectionVlans: [],
    acls: {},
    nat: { statics: [], dynamics: [], pools: {} },
    hosts: {},
    nameServers: [],
    ntpServers: [],
    loggingHosts: [],
    snmpCommunities: [],
    cdpRun: true,
    lldpRun: false,
    ipv6Routing: false,
    aaaNewModel: false,
    extraLines: [],
  };
}

export function emptyRuntime(): Runtime {
  return { arp: [], mac: [], nat: [], leases: [], snoopBindings: [], log: [], natPortCounter: 1024 };
}

export function defaultServices(): ServerServices {
  return {
    dhcp: { enabled: false, pools: [] },
    dns: { enabled: false, records: [] },
    http: {
      enabled: true,
      https: true,
      page: '<h1>PacketShala Web Server</h1><p>It works! This page is served by a simulated HTTP service.</p>',
    },
    ftp: { enabled: false, users: [{ name: 'cisco', password: 'cisco' }] },
    tftp: { enabled: false, files: [] },
    ntp: { enabled: false },
    syslog: { enabled: false, logs: [] },
    ssh: { enabled: false, users: [{ name: 'admin', password: 'cisco' }], files: [] },
    aaa: { enabled: false, clients: [], users: [] },
    mail: { enabled: false, domain: '', users: [], boxes: {} },
  };
}

let macSeed = Math.floor(Math.random() * 0xffff);
export function genMac(topo: Topology): string {
  topo.counter = (topo.counter || 0) + 1;
  const n = (macSeed * 7919 + topo.counter * 104729) >>> 0;
  const h = (x: number) => (x & 0xffff).toString(16).padStart(4, '0');
  return `00${(0xa0 + (topo.counter % 0x50)).toString(16)}.${h(n >>> 8)}.${h(n * 31 + topo.counter)}`.toLowerCase();
}
export function setMacSeed(s: number) {
  macSeed = s;
}

export function mkIface(topo: Topology, name: string, kind: IfaceKind, bw: number, extra: Partial<Iface> = {}): Iface {
  return { name, kind, bandwidth: bw, mac: genMac(topo), shutdown: false, ...extra };
}

function switchPort(topo: Topology, name: string, bw: number): Iface {
  return mkIface(topo, name, 'eth', bw, {
    switchport: true,
    swMode: 'dynamic auto',
    accessVlan: 1,
    nativeVlan: 1,
    allowedVlans: 'all',
  });
}

/** Factory for a fresh port of a device type (used when hardware adds ports). */
export function ifaceMaker(topo: Topology, type: DeviceType) {
  return (name: string, kind: IfaceKind, bw: number, sw?: boolean): Iface =>
    isSwitchType(type) || sw ? switchPort(topo, name, bw) : mkIface(topo, name, kind, bw, { shutdown: type === 'router' || type === 'firewall' });
}

export function buildInterfaces(topo: Topology, type: DeviceType, hw?: HwState | null): Iface[] {
  const list: Iface[] = [];
  if (portsDriven(type)) {
    const make = ifaceMaker(topo, type);
    for (const p of hardwarePorts(hw ?? defaultHw(type))) if ((p.kind !== 'wireless' || p.name.startsWith('Cellular')) && p.simulated !== false) list.push(make(p.name, p.kind, p.bw, p.sw));
    if (isSwitchType(type)) list.push(mkIface(topo, 'Vlan1', 'vlan', 1000000, { vlanId: 1, shutdown: true }));
    return list;
  }
  switch (type) {
    case 'firewall':
      for (let i = 0; i < 4; i++) list.push(mkIface(topo, `GigabitEthernet0/${i}`, 'eth', 1000000, { shutdown: true }));
      break;
    case 'pc':
    case 'server':
    case 'printer':
    case 'ipcam':
      list.push(mkIface(topo, 'FastEthernet0', 'eth', 100000));
      break;
    case 'laptop':
      list.push(mkIface(topo, 'FastEthernet0', 'eth', 100000));
      list.push(mkIface(topo, 'Wireless0', 'wireless', 54000));
      break;
    case 'smartphone':
    case 'tablet':
      list.push(mkIface(topo, 'Wireless0', 'wireless', 54000));
      break;
    case 'ipphone':
      list.push(mkIface(topo, 'Voice', 'vlan', 100000)); // the phone itself; the two ports are a small switch
      list.push(mkIface(topo, 'Switch', 'eth', 100000), mkIface(topo, 'PC', 'eth', 100000));
      break;
    case 'repeater':
    case 'bridge':
    case 'sniffer':
      for (let i = 0; i < 2; i++) list.push(mkIface(topo, `Ethernet${i}`, 'eth', 100000));
      break;
    case 'splitter':
      for (let i = 0; i < 3; i++) list.push(mkIface(topo, `Coaxial${i}`, 'coax', 100000));
      break;
    case 'tv':
      list.push(mkIface(topo, 'Coaxial0', 'coax', 100000));
      break;
    case 'analogphone':
      list.push(mkIface(topo, 'Phone0', 'modem', 8000));
      break;
    case 'homevoip':
      list.push(mkIface(topo, 'Ethernet0', 'eth', 100000), mkIface(topo, 'Phone0', 'modem', 8000));
      break;
    case 'controller':
      list.push(mkIface(topo, 'GigabitEthernet0', 'eth', 1000000));
      break;
    case 'thing':
      list.push(mkIface(topo, 'Wireless0', 'wireless', 54000), mkIface(topo, 'FastEthernet0', 'eth', 100000), mkIface(topo, 'D0', 'pin', 0));
      break;
    case 'mcu':
    case 'sbc':
      if (type === 'sbc') list.push(mkIface(topo, 'Ethernet0', 'eth', 100000), mkIface(topo, 'Wireless0', 'wireless', 54000));
      list.push(...['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'A0', 'A1', 'A2', 'A3'].map((n) => mkIface(topo, n, 'pin', 0)));
      break;
    case 'hub':
      for (let i = 1; i <= 8; i++) list.push(mkIface(topo, `Port${i}`, 'eth', 100000));
      break;
    case 'wrouter':
      list.push(mkIface(topo, 'Internet', 'eth', 100000));
      for (let i = 1; i <= 4; i++) {
        const p = switchPort(topo, `Ethernet${i}`, 100000);
        p.swMode = 'access';
        list.push(p);
      }
      {
        const w = switchPort(topo, 'Wireless', 54000);
        w.kind = 'wireless';
        w.swMode = 'access';
        list.push(w);
      }
      list.push(mkIface(topo, 'LAN', 'vlan', 1000000, { vlanId: 1 }));
      break;
    case 'ap':
      list.push(mkIface(topo, 'GigabitEthernet0', 'eth', 1000000));
      list.push(mkIface(topo, 'Radio0', 'wireless', 54000));
      break;
    case 'wlc':
      for (let i = 1; i <= 4; i++) list.push(mkIface(topo, `GigabitEthernet${i}`, 'eth', 1000000));
      list.push(mkIface(topo, 'management', 'vlan', 1000000, { vlanId: 0 }));
      break;
    case 'cloud':
      for (let i = 0; i < 6; i++) list.push(mkIface(topo, `Ethernet${i}`, 'eth', 1000000));
      list.push(...['Serial0', 'Serial1', 'Serial2', 'Serial3'].map((n) => mkIface(topo, n, 'serial', 1544)), ...['Modem0', 'Modem1'].map((n) => mkIface(topo, n, 'modem', 8000)), ...['Coaxial0', 'Coaxial1'].map((n) => mkIface(topo, n, 'coax', 100000)));
      break;
    case 'dslmodem':
      list.push(mkIface(topo, 'Phone0', 'modem', 8000), mkIface(topo, 'Ethernet0', 'eth', 100000));
      break;
    case 'cablemodem':
      list.push(mkIface(topo, 'Coaxial0', 'coax', 100000), mkIface(topo, 'Ethernet0', 'eth', 100000));
      break;
    case 'internet':
      for (let i = 0; i < 2; i++) list.push(mkIface(topo, `Ethernet${i}`, 'eth', 1000000));
      break;
  }
  return list;
}

export function nextName(topo: Topology, type: DeviceType, prefix = template(type).prefix): string {
  let i = 0;
  const names = new Set(Object.values(topo.devices).map((d) => d.name.toLowerCase()));
  while (names.has(`${prefix}${i}`.toLowerCase())) i++;
  return `${prefix}${i}`;
}

export function newId(topo: Topology, prefix = 'd'): string {
  topo.counter = (topo.counter || 0) + 1;
  return `${prefix}${topo.counter}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createDevice(topo: Topology, type: DeviceType, opts: { id?: string; name?: string; x?: number; y?: number; model?: string } = {}): Device {
  // a home gateway is a home router with an IoT server
  if (type === 'homegateway') {
    const d = createDevice(topo, 'wrouter', { ...opts, name: opts.name || nextName(topo, 'homegateway'), model: 'HOME-GATEWAY' });
    d.iot = newIot(true);
    d.ssids = [{ ssid: 'HomeGateway', security: 'open', vlan: 1 }];
    Object.assign(d.wrouter!, { wanMode: 'dhcp', lanIp: '192.168.25.1', dhcpStart: '192.168.25.100', dhcpMax: 50 });
    return d;
  }
  // a cell tower is a home router with another radio
  if (type === 'celltower') {
    const d = createDevice(topo, 'wrouter', { ...opts, name: opts.name || nextName(topo, 'celltower'), model: 'CELL-TOWER' });
    d.tower = true;
    d.ssids = [];
    Object.assign(d.wrouter!, { wanMode: 'dhcp', lanIp: '10.40.0.1', dhcpStart: '10.40.0.10', dhcpMax: 200 });
    return d;
  }
  const t = template(type);
  const hw = hasHardware(type) ? defaultHw(type, opts.model) : undefined;
  const d: Device = {
    id: opts.id || newId(topo),
    type,
    name: opts.name || nextName(topo, type),
    model: hw ? hwModel(hw.model)!.name : t.model,
    x: opts.x ?? 100,
    y: opts.y ?? 100,
    interfaces: buildInterfaces(topo, type, hw),
    runtime: emptyRuntime(),
  };
  if (hw) d.hw = hw;
  if (isIosDevice(type)) {
    d.ios = defaultIos(type);
    d.startup = null;
  }
  if (isHostType(type)) d.host = { dhcp: type === 'ipphone' || type === 'homevoip', ...(type === 'homevoip' ? { soft: { on: true } } : {}) };
  if (type === 'sniffer') d.runtime.sniff = true;
  if (type === 'thing') {
    const k = THINGS.find((x) => `T-${x.id}` === d.hw?.model) ?? THINGS[0];
    if (!opts.name) d.name = nextName(topo, type, k.label.replace(/\W+/g, ''));
    d.thing = { kind: k.id, v: { ...k.start } };
    if (k.part) (d.interfaces = d.interfaces.filter((i) => i.kind === 'pin')), delete d.host;
    else (d.host!.dhcp = true), (d.wifi = { ssid: 'HomeGateway' }), (d.iotReg = { to: 'gateway' });
  }
  if (type === 'controller') d.ctl = { admin: { user: 'admin', pw: 'Cisco123' }, creds: [], discoveries: [], devices: [], flows: [], next: 1 };
  if (type === 'mcu' || type === 'sbc') {
    d.board = {};
    d.flash = [{ name: 'main.py', content: BOARD_START }];
    if (type === 'sbc') (d.board.net = true), (d.host!.dhcp = true), (d.wifi = {});
  }
  if (type === 'laptop' || isMobile(type)) d.wifi = {};
  if (type === 'server') d.services = withImages(defaultServices());
  if (type === 'firewall') {
    d.firewall = { rules: [] };
    if (isAsaModel(d.hw?.model)) {
      d.ios!.asa = defaultAsa();
      if (d.hw?.model === 'ASA5505') {
        // factory settings: ports 1-7 inside, port 0 outside
        d.interfaces[0].accessVlan = 2;
        for (const i of d.interfaces) Object.assign(i, { shutdown: false, swMode: 'access' });
        d.ios!.vlans = { 1: { name: 'default' }, 2: { name: 'VLAN0002' } };
        d.interfaces.push(mkIface(topo, 'Vlan1', 'vlan', 100000, { vlanId: 1, zone: 'inside', securityLevel: 100, ip: '192.168.1.1', mask: '255.255.255.0' }), mkIface(topo, 'Vlan2', 'vlan', 100000, { vlanId: 2, zone: 'outside', securityLevel: 0, dhcpClient: true }));
        d.ios!.asa.dhcpd = { ranges: { inside: ['192.168.1.5', '192.168.1.36'] }, on: ['inside'], auto: 'outside' };
      }
    }
  }
  if (type === 'ap') {
    d.ssids = [{ ssid: 'PacketShala-WiFi', security: 'wpa2-psk', password: 'packetshala123', vlan: 1 }];
    d.apNativeVlan = 1;
  }
  if (type === 'wlc') {
    d.wlc = defaultWlc();
    d.services = wlcServices();
  }
  if (type === 'wrouter') {
    d.ios = defaultIos(type);
    d.ios.ipRouting = true;
    d.ssids = [{ ssid: 'Home-WiFi', security: 'wpa2-psk', password: 'packetshala123', vlan: 1 }];
    d.wrouter = {
      wanMode: 'static',
      lanIp: '192.168.0.1',
      lanMask: '255.255.255.0',
      dhcpEnabled: true,
      dhcpStart: '192.168.0.100',
      dhcpMax: 50,
      dns: '8.8.8.8',
    };
  }
  if (type === 'internet') {
    d.publicHosts = [
      { ip: '8.8.8.8', name: 'dns.google', services: ['dns', 'icmp'] },
      { ip: '1.1.1.1', name: 'one.one.one.one', services: ['dns', 'icmp'] },
      { ip: '93.184.216.34', name: 'www.example.com', services: ['http', 'icmp'] },
      { ip: '142.250.190.14', name: 'www.google.com', services: ['http', 'icmp'] },
    ];
    d.interfaces[0].ip = '203.0.113.1';
    d.interfaces[0].mask = '255.255.255.252';
    d.interfaces[1].ip = '198.51.100.1';
    d.interfaces[1].mask = '255.255.255.252';
  }
  return d;
}

// ---------------------------------------------------------------------------
// Interface names
// ---------------------------------------------------------------------------
export const IFACE_TYPES = [
  'GigabitEthernet',
  'FastEthernet',
  'Ethernet',
  'Serial',
  'Loopback',
  'Vlan',
  'Port-channel',
  'Tunnel',
  'Dialer',
  'Virtual-Template',
  'Async',
  'Modem',
  'Cellular',
  'Null',
  'Port', // Sophos-style "Port1"; only the full word matches, so "po1" stays Port-channel1
];

export function shortIfName(name: string): string {
  return name
    .replace(/^GigabitEthernet/, 'Gi')
    .replace(/^FastEthernet/, 'Fa')
    .replace(/^Ethernet(?=\d)/, 'Eth')
    .replace(/^Serial/, 'Se')
    .replace(/^Loopback/, 'Lo')
    .replace(/^Port-channel/, 'Po')
    .replace(/^Tunnel/, 'Tu')
    .replace(/^Dialer/, 'Di')
    .replace(/^Virtual-Template/, 'Vt')
    .replace(/^Async/, 'As')
    .replace(/^Modem/, 'Mo')
    .replace(/^Cellular/, 'Ce')
    .replace(/^Coaxial/, 'Coax')
    .replace(/^Wireless/, 'Wl');
}

/** match an interface-type prefix ("g", "gig", "fa") to a canonical type name */
export function matchIfaceType(word: string): string[] {
  const w = word.toLowerCase();
  return IFACE_TYPES.filter((t) => (t === 'Port' ? w === 'port' : t.toLowerCase().startsWith(w)));
}

/** Normalise "g0/0", "Gi0/0.10", "gigabitethernet 0/0", "vlan10", "po1" -> canonical name. */
export function normalizeIfName(input: string): string | null {
  const s = input.replace(/\s+/g, '');
  const m = /^([a-zA-Z-]+)(\d[\d/.]*)$/.exec(s);
  if (!m) return null;
  const types = matchIfaceType(m[1]);
  if (types.length !== 1) {
    // exact match wins (e.g. "ethernet" vs ...)
    const exact = types.find((t) => t.toLowerCase() === m[1].toLowerCase());
    if (!exact) return null;
    return exact + m[2];
  }
  return types[0] + m[2];
}

export function findIface(d: Device, name: string): Iface | undefined {
  const lower = name.toLowerCase();
  const exact = d.interfaces.find((i) => i.name.toLowerCase() === lower);
  if (exact) return exact;
  const n = normalizeIfName(name);
  if (!n) return undefined;
  return d.interfaces.find((i) => i.name.toLowerCase() === n.toLowerCase());
}

export function emptyTopology(): Topology {
  return { devices: {}, links: [], notes: [], rev: 1, counter: 0 };
}

export function deviceByName(topo: Topology, name: string): Device | undefined {
  const l = name.toLowerCase();
  return Object.values(topo.devices).find((d) => d.name.toLowerCase() === l);
}

export function getDevice(topo: Topology, idOrName: string): Device | undefined {
  return topo.devices[idOrName] || deviceByName(topo, idOrName);
}

export function sortIfaces(list: Iface[]): Iface[] {
  return [...list];
}

/** the order of "show ip interface brief" and of the running-config: a sub-interface stands under its port */
export function ifOrder(d: Device, list: Iface[] = d.interfaces): Iface[] {
  const rank = { eth: 0, serial: 0, wireless: 0, subif: 0, portchannel: 1, loopback: 2, vlan: 3, tunnel: 4, modem: 0, coax: 0, async: 0, dialer: 5, pin: 9 };
  const at = new Map(list.map((i, k) => [i.name, k]));
  const num = (n: string) => Number(/(\d+)$/.exec(n)?.[1] ?? 0);
  return [...list].sort((a, b) => {
    if (rank[a.kind] !== rank[b.kind]) return rank[a.kind] - rank[b.kind];
    if (rank[a.kind]) return num(a.name) - num(b.name);
    const [pa, pb] = [a.parent ?? a.name, b.parent ?? b.name];
    if (pa !== pb) return (at.get(pa) ?? 999) - (at.get(pb) ?? 999);
    return (a.parent ? num(a.name) + 1 : 0) - (b.parent ? num(b.name) + 1 : 0);
  });
}

/** all IPv4 addresses of an interface: the primary one first */
export const addrsOf = (i: Iface): { ip: string; mask: string }[] => (i.ip && i.mask ? [{ ip: i.ip, mask: i.mask }, ...(i.secondary ?? [])] : []);
export const hasIp = (i: Iface | undefined, ip: string): boolean => !!i && (i.ip === ip || !!i.secondary?.some((x) => x.ip === ip));
/** the address of an interface in the network of another address (else the primary one) */
export const addrNear = (i: Iface, ip: string) => addrsOf(i).find((x) => sameSubnet(ip, x.ip, x.mask)) ?? (i.ip ? { ip: i.ip, mask: i.mask! } : undefined);

export function isPhysical(i: Iface): boolean {
  return i.kind === 'eth' || i.kind === 'serial' || i.kind === 'wireless' || i.kind === 'modem' || i.kind === 'coax' || i.kind === 'async' || i.kind === 'pin';
}

export function isL3Iface(d: Device, i: Iface): boolean {
  if (i.kind === 'vlan' || i.kind === 'loopback' || i.kind === 'subif' || i.kind === 'tunnel' || i.kind === 'dialer') return true;
  if (i.kind === 'portchannel') return !i.switchport;
  if (isHostType(d.type)) return true;
  if (d.type === 'router' || d.type === 'firewall') return !i.switchport && i.kind !== 'async';
  if (d.type === 'l3switch') return !i.switchport;
  if (d.type === 'wrouter') return i.name === 'Internet';
  if (d.type === 'internet') return true;
  if (d.type === 'ap') return i.name === 'GigabitEthernet0';
  return false;
}
