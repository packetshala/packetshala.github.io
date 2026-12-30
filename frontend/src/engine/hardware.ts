// Hardware catalogue: router / switch models, their fixed ports and module slots.
//
// The port names, port counts and slot numbering follow the public data sheets of
// the real platforms so students learn the interface names they will meet
// (FastEthernet0/0 on an 1841, GigabitEthernet0/0/0 on an ISR 4321, Gi1/0/1 on a
// stacked Catalyst ...). The drawings in the UI are PacketShala's own illustrations,
// not photos, and the behaviour behind every model is the same PacketShala logical
// engine - picking a model changes ports and slots, not the IOS feature set.
import type { Device, DeviceType, Iface, Topology } from './types';
import { THINGS } from './thingkinds';

export type HwType = DeviceType;
export type Connector = 'RJ-45' | 'SFP' | 'Smart Serial' | 'DB-60' | 'Antenna' | 'RJ-11' | 'F-type' | 'Pin';
export type Body = 'rack' | 'firewall' | 'tower' | 'sff' | 'tiny' | 'laptop' | 'server' | 'tower-server' | 'printer' | 'dome' | 'bullet' | 'ap' | 'home-router' | 'cloud' | 'globe' | 'hub' | 'deskphone' | 'mobile' | 'tablet';
export type PowerStyle = 'rocker' | 'cord' | 'iec' | 'dc' | 'poe' | 'psu2' | 'battery' | 'none';
export type AuxType = 'usb' | 'usbc' | 'hdmi' | 'dp' | 'vga' | 'audio' | 'serial' | 'console' | 'rj45' | 'reset' | 'usbb' | 'wps';

/** Non-network connectors drawn on the panel (they are labelled "not simulated"). */
export interface AuxSpec {
  type: AuxType;
  label: string;
  note?: string;
}
export type SlotFamily = 'wic' | 'hwic' | 'ehwic' | 'nim' | 'nm';
export type PortType = 'Serial' | 'GigabitEthernet' | 'FastEthernet' | 'Modem' | 'Async' | 'Cellular';

export interface PortSpec {
  name: string;
  kind: 'eth' | 'serial' | 'wireless' | 'modem' | 'coax' | 'async' | 'pin';
  sw?: boolean; // switch port of a router card
  label?: string; // text printed on the real device ("LAN 1", "NIC 1", "WAN")
  simulated?: boolean; // false = drawn for realism only, cannot take a cable
  bw: number; // kbps
  connector: Connector;
  speed: string; // human readable
  slot?: string; // module slot it belongs to
  module?: string;
}

export interface SlotSpec {
  id: string; // "0/1"
  label: string; // "EHWIC 1"
  family: SlotFamily;
  ifName: (t: PortType, port: number) => string;
}

export interface HwModel {
  id: string;
  type: HwType;
  name: string; // "Cisco 2911"
  series: string; // "ISR G2"
  year: number; // approx. introduction year
  era: 'Legacy' | 'Previous generation' | 'Current' | 'Generic' | 'Logical';
  summary: string;
  ports: PortSpec[];
  slots: SlotSpec[];
  mgmt: string[]; // non-data ports shown on the panel
  powerSwitch: boolean; // routers have a rocker switch, switches only a power cord
  defaultModules?: Record<string, string>;
  notes?: string;
  // drawing of non router/switch devices
  body?: Body;
  power?: PowerStyle;
  aux?: AuxSpec[];
  antennas?: number;
  specs?: [string, string][];
  vendor?: string;
  poe?: { watts: number; perPort: number }; // Power over Ethernet budget and the most one port gives
}

export interface ModuleSpec {
  sw?: boolean; // the ports are switch ports (HWIC-4ESW)
  id: string;
  family: SlotFamily;
  name: string;
  description: string;
  portType: PortType;
  count: number;
  bw: number;
  speed: string;
  connector: Connector;
}

const FE = 100000;
const GE = 1000000;
const T1 = 1544;

// --- helpers -----------------------------------------------------------------
const eth = (name: string, bw: number, connector: Connector = 'RJ-45'): PortSpec => ({
  name,
  kind: 'eth',
  bw,
  connector,
  speed: bw >= GE ? '10/100/1000 Mbps' : '10/100 Mbps',
});
const range = (n: number, start = 0) => Array.from({ length: n }, (_, i) => i + start);
const g3 = (slot: string) => (t: PortType, p: number) => `${t}${slot}/${p}`;
const slots = (family: SlotFamily, label: string, ids: string[]): SlotSpec[] => ids.map((id, k) => ({ id, label: `${label} ${k}`, family, ifName: g3(id) }));

/** the network-module (NM) slot of 2600XM / 2800 routers: slot 1, ports Serial1/0 ... */
const NM_SLOT_1: SlotSpec = { id: '1', label: 'NM slot', family: 'nm', ifName: g3('1') };

const ROUTER_MGMT_OLD = ['Console (RJ-45)', 'AUX (RJ-45)'];
const ROUTER_MGMT = ['Console (RJ-45)', 'AUX (RJ-45)', 'USB Console (mini-B)'];
const SWITCH_MGMT_OLD = ['Console (RJ-45)'];
export const SWITCH_MGMT = ['Console (RJ-45)', 'USB Console (mini-B)'];

// --- modules -------------------------------------------------------------------
export const HW_MODULES: ModuleSpec[] = [
  { id: 'WIC-1T', family: 'wic', name: 'WIC-1T', description: '1-port serial WAN interface card (synchronous, up to T1/E1).', portType: 'Serial', count: 1, bw: T1, speed: 'Serial up to 2 Mbps', connector: 'DB-60' },
  { id: 'WIC-2T', family: 'wic', name: 'WIC-2T', description: '2-port serial WAN interface card with Smart Serial connectors.', portType: 'Serial', count: 2, bw: T1, speed: 'Serial up to 2 Mbps', connector: 'Smart Serial' },
  { id: 'HWIC-2T', family: 'hwic', name: 'HWIC-2T', description: '2-port high-speed serial WAN interface card (Smart Serial). The usual card for CCNA serial links.', portType: 'Serial', count: 2, bw: T1, speed: 'Serial up to 8 Mbps', connector: 'Smart Serial' },
  { id: 'HWIC-4T', family: 'hwic', name: 'HWIC-4T', description: '4-port high-speed serial WAN interface card (Smart Serial).', portType: 'Serial', count: 4, bw: T1, speed: 'Serial up to 8 Mbps', connector: 'Smart Serial' },
  { id: 'HWIC-1GE-SFP', family: 'hwic', name: 'HWIC-1GE-SFP', description: '1-port routed Gigabit Ethernet card with an SFP slot (fibre or copper SFP).', portType: 'GigabitEthernet', count: 1, bw: GE, speed: '1000 Mbps', connector: 'SFP' },
  { id: 'HWIC-4ESW', family: 'hwic', name: 'HWIC-4ESW', description: '4-port 10/100 switch card: the ports belong to VLANs, "interface Vlan1" is their gateway.', portType: 'FastEthernet', count: 4, bw: FE, speed: '10/100 Mbps (switch)', connector: 'RJ-45', sw: true },
  { id: 'WIC-1AM', family: 'wic', name: 'WIC-1AM', description: '1-port modem card for a phone line: PCs dial in, or dial-up as a backup.', portType: 'Modem', count: 1, bw: 56, speed: '56 kbps modem', connector: 'RJ-11' },
  { id: 'HWIC-8A', family: 'hwic', name: 'HWIC-8A', description: '8 async ports for a terminal server: octal cables go to the console ports of other devices.', portType: 'Async', count: 8, bw: 115, speed: '115 kbps async', connector: 'RJ-45' },
  { id: 'HWIC-4G-LTE', family: 'hwic', name: 'HWIC-4G-LTE', description: '4G card: Internet over a cell tower, for example as a backup line.', portType: 'Cellular', count: 1, bw: 50000, speed: '4G LTE', connector: 'Antenna' },
  { id: 'NM-4A/S', family: 'nm', name: 'NM-4A/S', description: '4-port async/sync serial network module for the NM slot of 2600XM / 2800 routers (sync up to 128 kbps on real hardware).', portType: 'Serial', count: 4, bw: T1, speed: 'Serial (sync up to 128 kbps)', connector: 'DB-60' },
  { id: 'NM-8A/S', family: 'nm', name: 'NM-8A/S', description: '8-port async/sync serial network module for the NM slot of 2600XM / 2800 routers. Packet Tracer labs often use it: ports Serial1/0 - Serial1/7.', portType: 'Serial', count: 8, bw: T1, speed: 'Serial (sync up to 128 kbps)', connector: 'DB-60' },
  { id: 'NIM-2T', family: 'nim', name: 'NIM-2T', description: '2-port serial network interface module for ISR 4000 / Catalyst 8200.', portType: 'Serial', count: 2, bw: T1, speed: 'Serial up to 8 Mbps', connector: 'Smart Serial' },
  { id: 'NIM-4T', family: 'nim', name: 'NIM-4T', description: '4-port serial network interface module.', portType: 'Serial', count: 4, bw: T1, speed: 'Serial up to 8 Mbps', connector: 'Smart Serial' },
  { id: 'NIM-1GE-CU-SFP', family: 'nim', name: 'NIM-1GE-CU-SFP', description: '1-port routed Gigabit Ethernet module (RJ-45 or SFP).', portType: 'GigabitEthernet', count: 1, bw: GE, speed: '1000 Mbps', connector: 'RJ-45' },
  { id: 'NIM-2GE-CU-SFP', family: 'nim', name: 'NIM-2GE-CU-SFP', description: '2-port routed Gigabit Ethernet module (RJ-45 or SFP).', portType: 'GigabitEthernet', count: 2, bw: GE, speed: '1000 Mbps', connector: 'RJ-45' },
];

/** which module families a slot accepts */
export const SLOT_ACCEPTS: Record<SlotFamily, SlotFamily[]> = {
  wic: ['wic'],
  hwic: ['wic', 'hwic'],
  ehwic: ['wic', 'hwic'],
  nim: ['nim'],
  nm: ['nm'],
};

// --- models --------------------------------------------------------------------
export const HW_MODELS: HwModel[] = [
  // ---------------- routers (old -> new)
  {
    id: '2621XM',
    type: 'router',
    name: 'Cisco 2621XM',
    series: '2600XM series',
    year: 2002,
    era: 'Legacy',
    summary: '2 x FastEthernet, 2 WIC slots, 1 NM slot. Classic lab router; WIC serial ports are Serial0/0 - 0/3, NM serial ports Serial1/0 ... (two-part names).',
    ports: [eth('FastEthernet0/0', FE), eth('FastEthernet0/1', FE)],
    slots: [
      { id: 'W0', label: 'WIC 0', family: 'wic', ifName: (t, p) => `${t}0/${p}` },
      { id: 'W1', label: 'WIC 1', family: 'wic', ifName: (t, p) => `${t}0/${p + 2}` },
      NM_SLOT_1,
    ],
    mgmt: ROUTER_MGMT_OLD,
    powerSwitch: true,
  },
  {
    id: '1841',
    type: 'router',
    name: 'Cisco 1841',
    series: 'ISR G1 (Integrated Services Router)',
    year: 2004,
    era: 'Legacy',
    summary: '2 x FastEthernet, 2 HWIC slots. Very common in older CCNA labs.',
    ports: [eth('FastEthernet0/0', FE), eth('FastEthernet0/1', FE)],
    slots: slots('hwic', 'HWIC', ['0/0', '0/1']),
    mgmt: ROUTER_MGMT_OLD,
    powerSwitch: true,
  },
  {
    id: '2811',
    type: 'router',
    name: 'Cisco 2811',
    series: 'ISR G1',
    year: 2004,
    era: 'Legacy',
    summary: '2 x FastEthernet, 4 HWIC slots, 1 NM slot (slot 1: an NM-8A/S gives Serial1/0 - 1/7, as in many Packet Tracer labs).',
    ports: [eth('FastEthernet0/0', FE), eth('FastEthernet0/1', FE)],
    slots: [...slots('hwic', 'HWIC', ['0/0', '0/1', '0/2', '0/3']), NM_SLOT_1],
    mgmt: ROUTER_MGMT_OLD,
    powerSwitch: true,
  },
  {
    id: '1941',
    type: 'router',
    name: 'Cisco 1941',
    series: 'ISR G2',
    year: 2010,
    era: 'Previous generation',
    summary: '2 x Gigabit Ethernet, 2 EHWIC slots.',
    ports: [eth('GigabitEthernet0/0', GE), eth('GigabitEthernet0/1', GE)],
    slots: slots('ehwic', 'EHWIC', ['0/0', '0/1']),
    mgmt: ROUTER_MGMT,
    powerSwitch: true,
  },
  {
    id: '2901',
    type: 'router',
    name: 'Cisco 2901',
    series: 'ISR G2',
    year: 2010,
    era: 'Previous generation',
    summary: '2 x Gigabit Ethernet, 4 EHWIC slots.',
    ports: [eth('GigabitEthernet0/0', GE), eth('GigabitEthernet0/1', GE)],
    slots: slots('ehwic', 'EHWIC', ['0/0', '0/1', '0/2', '0/3']),
    mgmt: ROUTER_MGMT,
    powerSwitch: true,
  },
  {
    id: '2911',
    type: 'router',
    name: 'Cisco 2911',
    series: 'ISR G2',
    year: 2010,
    era: 'Previous generation',
    summary: '3 x Gigabit Ethernet, 4 EHWIC slots. PacketShala default router (with an HWIC-2T in EHWIC slot 1).',
    ports: range(3).map((i) => eth(`GigabitEthernet0/${i}`, GE)),
    slots: slots('ehwic', 'EHWIC', ['0/0', '0/1', '0/2', '0/3']),
    mgmt: ROUTER_MGMT,
    powerSwitch: true,
    defaultModules: { '0/1': 'HWIC-2T' },
  },
  {
    id: '4321',
    type: 'router',
    name: 'Cisco ISR 4321',
    series: 'ISR 4000',
    year: 2015,
    era: 'Previous generation',
    summary: '2 x Gigabit Ethernet (three-part names Gi0/0/0), 2 NIM slots.',
    ports: [eth('GigabitEthernet0/0/0', GE), eth('GigabitEthernet0/0/1', GE)],
    slots: slots('nim', 'NIM', ['0/1', '0/2']),
    mgmt: ROUTER_MGMT,
    powerSwitch: true,
  },
  {
    id: '4331',
    type: 'router',
    name: 'Cisco ISR 4331',
    series: 'ISR 4000',
    year: 2015,
    era: 'Previous generation',
    summary: '3 x Gigabit Ethernet, 2 NIM slots.',
    ports: range(3).map((i) => eth(`GigabitEthernet0/0/${i}`, GE)),
    slots: slots('nim', 'NIM', ['0/1', '0/2']),
    mgmt: ROUTER_MGMT,
    powerSwitch: true,
  },
  {
    id: 'C8200-1N-4T',
    type: 'router',
    name: 'Cisco Catalyst 8200-1N-4T',
    series: 'Catalyst 8200 Edge',
    year: 2020,
    era: 'Current',
    summary: '4 x Gigabit Ethernet, 1 NIM slot. Current-generation branch router.',
    ports: range(4).map((i) => eth(`GigabitEthernet0/0/${i}`, GE)),
    slots: slots('nim', 'NIM', ['0/1']),
    mgmt: ['Console (RJ-45)', 'USB Console (mini-B)'],
    powerSwitch: true,
  },

  // ---------------- layer-2 switches
  {
    id: '2950T-24',
    type: 'switch',
    name: 'Cisco Catalyst 2950T-24',
    series: 'Catalyst 2950',
    year: 2001,
    era: 'Legacy',
    summary: '24 x FastEthernet + 2 x 10/100/1000 uplinks.',
    ports: [...range(24, 1).map((i) => eth(`FastEthernet0/${i}`, FE)), ...range(2, 1).map((i) => eth(`GigabitEthernet0/${i}`, GE))],
    slots: [],
    mgmt: SWITCH_MGMT_OLD,
    powerSwitch: false,
  },
  {
    id: '2960-24TT',
    type: 'switch',
    name: 'Cisco Catalyst 2960-24TT',
    series: 'Catalyst 2960',
    year: 2006,
    era: 'Legacy',
    summary: '24 x FastEthernet + 2 x Gigabit uplinks. PacketShala default L2 switch and the classic CCNA switch.',
    ports: [...range(24, 1).map((i) => eth(`FastEthernet0/${i}`, FE)), ...range(2, 1).map((i) => eth(`GigabitEthernet0/${i}`, GE))],
    slots: [],
    mgmt: SWITCH_MGMT_OLD,
    powerSwitch: false,
  },
  {
    id: '2960-48TT',
    type: 'switch',
    name: 'Cisco Catalyst 2960-48TT',
    series: 'Catalyst 2960',
    year: 2006,
    era: 'Legacy',
    summary: '48 x FastEthernet + 2 x Gigabit uplinks.',
    ports: [...range(48, 1).map((i) => eth(`FastEthernet0/${i}`, FE)), ...range(2, 1).map((i) => eth(`GigabitEthernet0/${i}`, GE))],
    slots: [],
    mgmt: SWITCH_MGMT_OLD,
    powerSwitch: false,
  },
  {
    id: '2960X-24TS',
    type: 'switch',
    name: 'Cisco Catalyst 2960-X 24TS',
    series: 'Catalyst 2960-X',
    year: 2013,
    era: 'Previous generation',
    summary: '24 x Gigabit Ethernet + 4 x SFP uplinks (Gi1/0/25-28). Stackable, so names start with 1/ (stack member 1).',
    ports: [...range(24, 1).map((i) => eth(`GigabitEthernet1/0/${i}`, GE)), ...range(4, 25).map((i) => eth(`GigabitEthernet1/0/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT,
    powerSwitch: false,
  },
  {
    id: 'C9200L-24T',
    type: 'switch',
    name: 'Cisco Catalyst 9200L-24T-4G',
    series: 'Catalyst 9200',
    year: 2019,
    era: 'Current',
    summary: '24 x Gigabit Ethernet + 4 x 1G SFP uplinks (Gi1/1/1-4).',
    ports: [...range(24, 1).map((i) => eth(`GigabitEthernet1/0/${i}`, GE)), ...range(4, 1).map((i) => eth(`GigabitEthernet1/1/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT,
    powerSwitch: false,
    notes: 'The real 9200 can also route (it is layer-3 capable). In PacketShala this entry is an L2 switch; use an L3 switch model for routing.',
  },

  // ---------------- layer-3 (multilayer) switches
  {
    id: '3560-24PS',
    type: 'l3switch',
    name: 'Cisco Catalyst 3560-24PS',
    series: 'Catalyst 3560',
    year: 2004,
    era: 'Legacy',
    summary: '24 x FastEthernet PoE + 2 x SFP uplinks. Classic multilayer switch for inter-VLAN routing labs.',
    ports: [...range(24, 1).map((i) => eth(`FastEthernet0/${i}`, FE)), ...range(2, 1).map((i) => eth(`GigabitEthernet0/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT_OLD,
    powerSwitch: false,
    poe: { watts: 370, perPort: 15.4 },
  },
  {
    id: '3650-24PS',
    type: 'l3switch',
    name: 'Cisco Catalyst 3650-24PS',
    series: 'Catalyst 3650',
    year: 2013,
    era: 'Previous generation',
    summary: '24 x Gigabit Ethernet PoE + 4 x 1G SFP uplinks. PacketShala default L3 switch.',
    ports: [...range(24, 1).map((i) => eth(`GigabitEthernet1/0/${i}`, GE)), ...range(4, 1).map((i) => eth(`GigabitEthernet1/1/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT,
    powerSwitch: false,
    poe: { watts: 390, perPort: 30 },
  },
  {
    id: 'C9300-24T',
    type: 'l3switch',
    name: 'Cisco Catalyst 9300-24T',
    series: 'Catalyst 9300',
    year: 2017,
    era: 'Current',
    summary: '24 x Gigabit Ethernet + 4 x 1G SFP uplinks (with the 4 x 1G network module).',
    ports: [...range(24, 1).map((i) => eth(`GigabitEthernet1/0/${i}`, GE)), ...range(4, 1).map((i) => eth(`GigabitEthernet1/1/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT,
    powerSwitch: false,
  },
];

// ---------------------------------------------------------------------------
// firewalls (ports drive the interfaces, like routers)
// ---------------------------------------------------------------------------
const fwModel = (m: Partial<HwModel> & Pick<HwModel, 'id' | 'name' | 'series' | 'year' | 'era' | 'summary' | 'ports'>): HwModel => ({ type: 'firewall', slots: [], mgmt: ['Console (RJ-45)'], powerSwitch: false, body: 'firewall', power: 'dc', ...m });
HW_MODELS.push(
  fwModel({
    id: 'NL-FW4',
    name: 'PacketShala FW-4 (generic firewall)',
    series: 'Generic CCNA firewall',
    year: 2024,
    era: 'Generic',
    summary: '4 x Gigabit Ethernet (Gi0/0-0/3). Simple firewall used by the PacketShala labs and office scenarios.',
    ports: range(4).map((i) => eth(`GigabitEthernet0/${i}`, GE)),
    vendor: 'PacketShala',
  }),
  fwModel({
    id: 'ASA5505',
    name: 'Cisco ASA 5505',
    series: 'ASA 5500',
    year: 2006,
    era: 'Legacy',
    summary: '8 switch ports (Ethernet0/0-0/7). The interfaces with names are VLANs: Vlan1 inside, Vlan2 outside. Common in Packet Tracer labs.',
    ports: range(8).map((i) => ({ ...eth(`Ethernet0/${i}`, FE), sw: true })),
    vendor: 'Cisco',
  }),
  fwModel({
    id: 'ASA5506-X',
    name: 'Cisco ASA 5506-X',
    series: 'ASA 5500-X with FirePOWER',
    year: 2015,
    era: 'Previous generation',
    summary: '8 x Gigabit Ethernet (Gi1/1-1/8) + Management1/1. The classic small-branch Cisco firewall.',
    ports: range(8, 1).map((i) => eth(`GigabitEthernet1/${i}`, GE)),
    mgmt: ['Console (RJ-45)', 'MGMT 1/1 (RJ-45)', 'USB Console (mini-B)'],
    aux: [{ type: 'usb', label: 'USB', note: 'USB storage port' }],
    vendor: 'Cisco',
  }),
  fwModel({
    id: 'ASA5516-X',
    name: 'Cisco ASA 5516-X',
    series: 'ASA 5500-X with FirePOWER',
    year: 2015,
    era: 'Previous generation',
    summary: '8 x Gigabit Ethernet (Gi1/1-1/8) + Management1/1, 1U rack. Medium branch / campus edge.',
    ports: range(8, 1).map((i) => eth(`GigabitEthernet1/${i}`, GE)),
    mgmt: ['Console (RJ-45)', 'MGMT 1/1 (RJ-45)', 'USB Console (mini-B)'],
    power: 'rocker',
    powerSwitch: true,
    vendor: 'Cisco',
  }),
  fwModel({
    id: 'FPR1010',
    name: 'Cisco Firepower 1010',
    series: 'Secure Firewall 1000',
    year: 2019,
    era: 'Current',
    summary: '8 x Gigabit Ethernet (Ethernet1/1-1/8, ports 1/7-1/8 PoE+). Desktop firewall for small offices.',
    ports: range(8, 1).map((i) => eth(`Ethernet1/${i}`, GE)),
    mgmt: ['Console (RJ-45)', 'MGMT 1/1 (RJ-45)', 'USB Console (mini-B)'],
    vendor: 'Cisco',
  }),
  fwModel({
    id: 'FPR1120',
    name: 'Cisco Firepower 1120',
    series: 'Secure Firewall 1000',
    year: 2019,
    era: 'Current',
    summary: '8 x Gigabit Ethernet RJ-45 + 4 x SFP (Ethernet1/1-1/12), 1U rack.',
    ports: [...range(8, 1).map((i) => eth(`Ethernet1/${i}`, GE)), ...range(4, 9).map((i) => eth(`Ethernet1/${i}`, GE, 'SFP'))],
    mgmt: ['Console (RJ-45)', 'MGMT 1/1 (RJ-45)', 'USB Console (mini-B)'],
    power: 'rocker',
    powerSwitch: true,
    vendor: 'Cisco',
  }),
);

// Sophos XGS desktop firewalls (port counts from the Sophos XGS datasheets).
// Sophos names its interfaces Port1, Port2 ...; the SFP port is printed "F1" on the chassis.
const sophosPorts = (copper: number, speed: string, bw: number): PortSpec[] => [
  ...range(copper, 1).map((i) => ({ ...eth(`Port${i}`, bw), speed, label: `${i}` })),
  { ...eth(`Port${copper + 1}`, GE, 'SFP'), label: 'F1 (SFP)' },
];
const SOPHOS_MGMT = ['Console (RJ-45, printed COM)'];
const SOPHOS_AUX: AuxSpec[] = [
  { type: 'usb', label: 'USB 3.0', note: 'USB storage, or a USB 3G/4G modem for WAN backup (not simulated).' },
  { type: 'reset', label: 'Reset', note: 'Reboots / restores the appliance (not simulated).' },
];
HW_MODELS.push(
  fwModel({
    id: 'XGS87',
    name: 'Sophos XGS 87',
    series: 'Sophos XGS desktop',
    year: 2021,
    era: 'Current',
    vendor: 'Sophos',
    summary: '4 x GE copper + 1 x SFP (Port1-Port5). Entry desktop firewall for small offices.',
    ports: sophosPorts(4, '10/100/1000 Mbps', GE),
    mgmt: SOPHOS_MGMT,
    aux: SOPHOS_AUX,
    specs: [['Ports', '4 x GE copper, 1 x SFP'], ['Form factor', 'Desktop'], ['Management', 'Web admin (HTTPS) and console; PacketShala uses its Cisco-style CLI']],
    notes: 'Real Sophos Firewall OS is managed from a web GUI. PacketShala gives this box the same Cisco-style firewall CLI and rules as the other firewalls.',
  }),
  fwModel({
    id: 'XGS107',
    name: 'Sophos XGS 107',
    series: 'Sophos XGS desktop',
    year: 2021,
    era: 'Current',
    vendor: 'Sophos',
    summary: '8 x GE copper + 1 x SFP (Port1-Port9). Small-office desktop firewall.',
    ports: sophosPorts(8, '10/100/1000 Mbps', GE),
    mgmt: SOPHOS_MGMT,
    aux: SOPHOS_AUX,
    specs: [['Ports', '8 x GE copper, 1 x SFP'], ['Form factor', 'Desktop']],
    notes: 'Real Sophos Firewall OS is managed from a web GUI. PacketShala gives this box the same Cisco-style firewall CLI and rules as the other firewalls.',
  }),
  fwModel({
    id: 'XGS116',
    name: 'Sophos XGS 116',
    series: 'Sophos XGS desktop',
    year: 2021,
    era: 'Current',
    vendor: 'Sophos',
    summary: '8 x GE copper (port 8 PoE) + 1 x SFP (Port1-Port9). Branch-office desktop firewall.',
    ports: sophosPorts(8, '10/100/1000 Mbps', GE),
    mgmt: SOPHOS_MGMT,
    aux: SOPHOS_AUX,
    specs: [['Ports', '8 x GE copper (1 PoE), 1 x SFP'], ['Form factor', 'Desktop'], ['PoE', 'Port 8 (not simulated)']],
    notes: 'Real Sophos Firewall OS is managed from a web GUI. PacketShala gives this box the same Cisco-style firewall CLI and rules as the other firewalls.',
  }),
  fwModel({
    id: 'XGS128',
    name: 'Sophos XGS 128',
    series: 'Sophos XGS Gen 2 desktop',
    year: 2025,
    era: 'Current',
    vendor: 'Sophos',
    summary: '9 x 2.5 GE copper + 1 x SFP (Port1-Port10), no PoE. Newer small/medium office desktop firewall.',
    ports: sophosPorts(9, '10/100/1000/2500 Mbps', 2500000),
    mgmt: SOPHOS_MGMT,
    aux: SOPHOS_AUX,
    specs: [['Ports', '9 x 2.5 GE copper, 1 x SFP (transceiver sold separately)'], ['PoE', 'none'], ['Option', 'Sophos 5G module (not simulated)'], ['Form factor', 'Desktop']],
    notes: 'Real Sophos Firewall OS is managed from a web GUI. PacketShala gives this box the same Cisco-style firewall CLI and rules as the other firewalls.',
  }),
);

// ---------------------------------------------------------------------------
// end devices, wireless and WAN: the PacketShala interfaces stay the same for every
// model (FastEthernet0, Wireless0 ...); the model changes the drawing, the
// connector labels and the specification sheet.
// ---------------------------------------------------------------------------
const nic = (label = 'NIC (RJ-45)', speed = '10/100/1000 Mbps', name = 'FastEthernet0'): PortSpec => ({ name, kind: 'eth', bw: FE, connector: 'RJ-45', speed, label });
const deadNic = (label: string, speed = '1 Gbps'): PortSpec => ({ name: label, kind: 'eth', bw: GE, connector: 'RJ-45', speed, label, simulated: false });
const wifi = (name: string, std: string, label = 'Wi-Fi'): PortSpec => ({ name, kind: 'wireless', bw: 54000, connector: 'Antenna', speed: std, label });
const host = (m: Partial<HwModel> & Pick<HwModel, 'id' | 'type' | 'name' | 'series' | 'year' | 'era' | 'summary' | 'ports' | 'body'>): HwModel => ({ slots: [], mgmt: [], powerSwitch: false, power: 'iec', ...m });
const pin = (name: string): PortSpec => ({ name, kind: 'pin', bw: 0, connector: 'Pin', speed: name.startsWith('A') ? 'analog' : 'digital', label: name });
const BOARD_PINS = ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'A0', 'A1', 'A2', 'A3'];
const PC_IO: AuxSpec[] = [
  { type: 'usb', label: 'USB 3.2' },
  { type: 'usb', label: 'USB 3.2' },
  { type: 'usb', label: 'USB 2.0' },
  { type: 'dp', label: 'DisplayPort' },
  { type: 'hdmi', label: 'HDMI' },
  { type: 'audio', label: 'Line out' },
];
HW_MODELS.push(
  // PCs
  host({ id: 'OptiPlex7010', type: 'pc', name: 'Dell OptiPlex 7010 Tower', series: 'Business desktop', year: 2012, era: 'Legacy', body: 'tower', vendor: 'Dell', summary: 'Classic corporate tower PC. One on-board Gigabit NIC.', ports: [nic('NIC (RJ-45)')], aux: [...PC_IO.slice(0, 3), { type: 'vga', label: 'VGA' }, { type: 'dp', label: 'DisplayPort' }, { type: 'serial', label: 'Serial (DB-9)' }], power: 'iec', specs: [['Form factor', 'Mini tower'], ['CPU (typical)', 'Intel Core i5 / i7 (3rd gen)'], ['Network', '1 x Gigabit Ethernet (on-board)']] }),
  host({ id: 'EliteDesk800G6', type: 'pc', name: 'HP EliteDesk 800 G6 SFF', series: 'Business desktop', year: 2020, era: 'Current', body: 'sff', vendor: 'HP', summary: 'Small form factor office PC. One on-board Gigabit NIC.', ports: [nic('NIC (RJ-45)')], aux: PC_IO, power: 'iec', specs: [['Form factor', 'Small form factor'], ['CPU (typical)', 'Intel Core i5 / i7 (10th gen)'], ['Network', '1 x Gigabit Ethernet (on-board)']] }),
  host({ id: 'ThinkCentreM70q', type: 'pc', name: 'Lenovo ThinkCentre M70q Tiny', series: 'Business desktop', year: 2020, era: 'Current', body: 'tiny', vendor: 'Lenovo', summary: 'Tiny 1-litre PC often mounted behind a monitor. One Gigabit NIC.', ports: [nic('NIC (RJ-45)')], aux: [PC_IO[0], PC_IO[1], PC_IO[3], PC_IO[4]], power: 'dc', specs: [['Form factor', 'Tiny (1 L)'], ['CPU (typical)', 'Intel Core i5 (10th gen)'], ['Network', '1 x Gigabit Ethernet']] }),
  // laptops
  host({ id: 'Latitude5440', type: 'laptop', name: 'Dell Latitude 5440', series: 'Business laptop', year: 2023, era: 'Current', body: 'laptop', vendor: 'Dell', summary: '14" business laptop with RJ-45 Ethernet and Wi-Fi 6E.', ports: [nic('RJ-45 Ethernet'), wifi('Wireless0', 'Wi-Fi 6E (802.11ax)', 'Wi-Fi card (internal)')], aux: [{ type: 'usbc', label: 'USB-C / Thunderbolt' }, { type: 'usb', label: 'USB-A' }, { type: 'hdmi', label: 'HDMI' }, { type: 'audio', label: 'Audio' }], power: 'battery', specs: [['Display', '14 inch'], ['Wired', 'Gigabit Ethernet RJ-45'], ['Wireless', 'Wi-Fi 6E, Bluetooth']] }),
  host({ id: 'ThinkPadT14', type: 'laptop', name: 'Lenovo ThinkPad T14 Gen 3', series: 'Business laptop', year: 2022, era: 'Current', body: 'laptop', vendor: 'Lenovo', summary: 'Very common corporate laptop with built-in RJ-45 and Wi-Fi 6E.', ports: [nic('RJ-45 Ethernet'), wifi('Wireless0', 'Wi-Fi 6E (802.11ax)', 'Wi-Fi card (internal)')], aux: [{ type: 'usbc', label: 'USB-C' }, { type: 'usbc', label: 'Thunderbolt 4' }, { type: 'usb', label: 'USB-A' }, { type: 'hdmi', label: 'HDMI' }], power: 'battery', specs: [['Display', '14 inch'], ['Wired', 'Gigabit Ethernet RJ-45'], ['Wireless', 'Wi-Fi 6E, Bluetooth']] }),
  host({ id: 'ProBook450G9', type: 'laptop', name: 'HP ProBook 450 G9', series: 'Business laptop', year: 2022, era: 'Current', body: 'laptop', vendor: 'HP', summary: '15.6" office laptop with RJ-45 and Wi-Fi 6.', ports: [nic('RJ-45 Ethernet'), wifi('Wireless0', 'Wi-Fi 6 (802.11ax)', 'Wi-Fi card (internal)')], aux: [{ type: 'usbc', label: 'USB-C' }, { type: 'usb', label: 'USB-A' }, { type: 'hdmi', label: 'HDMI' }, { type: 'audio', label: 'Audio' }], power: 'battery', specs: [['Display', '15.6 inch'], ['Wired', 'Gigabit Ethernet RJ-45'], ['Wireless', 'Wi-Fi 6, Bluetooth']] }),
  // servers
  host({ id: 'PowerEdgeR740', type: 'server', name: 'Dell PowerEdge R740', series: '2U rack server', year: 2017, era: 'Previous generation', body: 'server', vendor: 'Dell', summary: '2U rack server, 4 on-board 1 GbE ports (NIC 1 is the simulated interface), iDRAC management port, two power supplies.', ports: [nic('NIC 1', '1 Gbps'), deadNic('NIC 2'), deadNic('NIC 3'), deadNic('NIC 4'), deadNic('iDRAC')], aux: [{ type: 'vga', label: 'VGA' }, { type: 'usb', label: 'USB' }, { type: 'usb', label: 'USB' }, { type: 'serial', label: 'Serial' }], power: 'psu2', specs: [['Form factor', '2U rack'], ['Network', '4 x 1 GbE (LOM) + iDRAC'], ['Power', '2 x hot-plug PSU']] }),
  host({ id: 'ProLiantDL380G10', type: 'server', name: 'HPE ProLiant DL380 Gen10', series: '2U rack server', year: 2017, era: 'Previous generation', body: 'server', vendor: 'HPE', summary: 'The best-selling 2U rack server. 4 x 1 GbE embedded (NIC 1 simulated), iLO management port.', ports: [nic('NIC 1', '1 Gbps'), deadNic('NIC 2'), deadNic('NIC 3'), deadNic('NIC 4'), deadNic('iLO')], aux: [{ type: 'vga', label: 'VGA' }, { type: 'usb', label: 'USB' }, { type: 'usb', label: 'USB' }, { type: 'serial', label: 'Serial' }], power: 'psu2', specs: [['Form factor', '2U rack'], ['Network', '4 x 1 GbE embedded + iLO'], ['Power', '2 x Flex Slot PSU']] }),
  host({ id: 'PowerEdgeT150', type: 'server', name: 'Dell PowerEdge T150', series: 'Tower server', year: 2021, era: 'Current', body: 'tower-server', vendor: 'Dell', summary: 'Entry tower server for a small office (file / DHCP / DNS server). 2 x 1 GbE.', ports: [nic('NIC 1', '1 Gbps'), deadNic('NIC 2')], aux: [{ type: 'vga', label: 'VGA' }, { type: 'usb', label: 'USB' }, { type: 'usb', label: 'USB' }], power: 'iec', specs: [['Form factor', 'Mini tower'], ['Network', '2 x 1 GbE'], ['Typical use', 'Small office server']] }),
  // printers
  host({ id: 'LJProM404dn', type: 'printer', name: 'HP LaserJet Pro M404dn', series: 'Office laser printer', year: 2019, era: 'Current', body: 'printer', vendor: 'HP', summary: 'Mono laser printer with Gigabit Ethernet - a typical shared office printer.', ports: [nic('Ethernet (RJ-45)')], aux: [{ type: 'usbb', label: 'USB 2.0 (B)' }], power: 'iec', specs: [['Type', 'Mono laser'], ['Network', 'Gigabit Ethernet'], ['Other', 'Hi-Speed USB 2.0']] }),
  host({ id: 'LJEntM507', type: 'printer', name: 'HP LaserJet Enterprise M507dn', series: 'Enterprise laser printer', year: 2019, era: 'Current', body: 'printer', vendor: 'HP', summary: 'Department laser printer with Gigabit Ethernet.', ports: [nic('Ethernet (RJ-45)')], aux: [{ type: 'usbb', label: 'USB (B)' }, { type: 'usb', label: 'USB host' }], power: 'iec', specs: [['Type', 'Mono laser, enterprise'], ['Network', 'Gigabit Ethernet']] }),
  host({ id: 'BrotherL6200', type: 'printer', name: 'Brother HL-L6200DW', series: 'Business laser printer', year: 2017, era: 'Previous generation', body: 'printer', vendor: 'Brother', summary: 'Business laser printer with Ethernet and Wi-Fi (PacketShala simulates the Ethernet port).', ports: [nic('Ethernet (RJ-45)', '10/100/1000 Mbps')], aux: [{ type: 'usbb', label: 'USB (B)' }], power: 'iec', specs: [['Type', 'Mono laser'], ['Network', 'Gigabit Ethernet, Wi-Fi (not simulated)']] }),
  // IP cameras
  host({ id: 'HikDS2CD2143', type: 'ipcam', name: 'Hikvision DS-2CD2143G2-I', series: '4 MP dome camera', year: 2020, era: 'Current', body: 'dome', vendor: 'Hikvision', summary: 'Very common PoE dome camera for offices and shops.', ports: [nic('RJ-45 (PoE)', '10/100 Mbps')], aux: [{ type: 'reset', label: 'Reset' }], power: 'poe', specs: [['Resolution', '4 MP'], ['Power', 'PoE (802.3af) or 12 V DC'], ['Network', '10/100 Mbps RJ-45']] }),
  host({ id: 'AxisP3245', type: 'ipcam', name: 'Axis P3245-V', series: 'Fixed dome camera', year: 2018, era: 'Previous generation', body: 'dome', vendor: 'Axis', summary: 'Corporate-grade PoE dome camera.', ports: [nic('RJ-45 (PoE)', '10/100 Mbps')], aux: [{ type: 'reset', label: 'Control button' }], power: 'poe', specs: [['Resolution', '1080p'], ['Power', 'PoE'], ['Network', '10/100 Mbps RJ-45']] }),
  host({ id: 'AxisP1455', type: 'ipcam', name: 'Axis P1455-LE', series: 'Bullet camera', year: 2020, era: 'Current', body: 'bullet', vendor: 'Axis', summary: 'Outdoor PoE bullet camera (car parks, building entrances).', ports: [nic('RJ-45 (PoE)', '10/100 Mbps')], aux: [{ type: 'reset', label: 'Control button' }], power: 'poe', specs: [['Resolution', '1080p'], ['Power', 'PoE'], ['Use', 'Outdoor']] }),
  // access points
  host({ id: 'AIR-AP1832I', type: 'ap', name: 'Cisco Aironet 1832i', series: 'Aironet 1800', year: 2016, era: 'Previous generation', body: 'ap', vendor: 'Cisco', summary: '802.11ac Wave 2 indoor AP. Powered by PoE from the switch.', ports: [{ ...nic('Gi0 (PoE)', '10/100/1000 Mbps', 'GigabitEthernet0'), bw: GE }, wifi('Radio0', '802.11ac Wave 2', 'Radios (internal antennas)')], mgmt: ['Console (RJ-45)'], power: 'poe', specs: [['Wi-Fi', '802.11ac Wave 2, 2x2'], ['Uplink', '1 x GbE, PoE'], ['Mount', 'Ceiling']] }),
  host({ id: 'AIR-AP2802I', type: 'ap', name: 'Cisco Aironet 2802i', series: 'Aironet 2800', year: 2016, era: 'Previous generation', body: 'ap', vendor: 'Cisco', summary: '802.11ac Wave 2 AP common in campus networks.', ports: [{ ...nic('Gi0 (PoE)', '100/1000/2500 Mbps', 'GigabitEthernet0'), bw: GE }, deadNic('Gi1 (aux)'), wifi('Radio0', '802.11ac Wave 2, 4x4', 'Radios (internal antennas)')], mgmt: ['Console (RJ-45)'], power: 'poe', specs: [['Wi-Fi', '802.11ac Wave 2, 4x4'], ['Uplink', 'mGig PoE + aux GbE'], ['Mount', 'Ceiling']] }),
  host({ id: 'C9120AXI', type: 'ap', name: 'Cisco Catalyst 9120AXI', series: 'Catalyst 9100', year: 2019, era: 'Current', body: 'ap', vendor: 'Cisco', summary: 'Wi-Fi 6 (802.11ax) campus AP.', ports: [{ ...nic('mGig (PoE)', '100 Mbps - 2.5 Gbps', 'GigabitEthernet0'), bw: GE }, wifi('Radio0', 'Wi-Fi 6 (802.11ax), 4x4', 'Radios (internal antennas)')], mgmt: ['Console (RJ-45)'], power: 'poe', specs: [['Wi-Fi', 'Wi-Fi 6, 4x4'], ['Uplink', '2.5 Gbps mGig, PoE+'], ['Mount', 'Ceiling']] }),
  host({ id: 'MR36', type: 'ap', name: 'Cisco Meraki MR36', series: 'Meraki MR', year: 2020, era: 'Current', body: 'ap', vendor: 'Cisco Meraki', summary: 'Cloud-managed Wi-Fi 6 AP (in real life managed from the Meraki dashboard).', ports: [{ ...nic('Gi0 (PoE)', '10/100/1000 Mbps', 'GigabitEthernet0'), bw: GE }, wifi('Radio0', 'Wi-Fi 6 (802.11ax), 2x2', 'Radios (internal antennas)')], power: 'poe', specs: [['Wi-Fi', 'Wi-Fi 6, 2x2'], ['Management', 'Meraki cloud dashboard'], ['Mount', 'Ceiling']] }),
  // wireless LAN controllers
  host({ id: 'WLC-3504', type: 'wlc', name: 'Cisco 3504 WLC', series: 'Wireless controller', year: 2017, era: 'Previous generation', body: 'home-router', vendor: 'Cisco', summary: 'Controller for up to 150 access points. Here: 4 ports, settings in the web browser.', ports: range(4, 1).map((i) => ({ ...nic(`Port ${i}`, '10/100/1000 Mbps', `GigabitEthernet${i}`), bw: GE })), mgmt: ['Console (RJ-45)'], power: 'dc', specs: [['Access points', 'up to 150'], ['Ports', '4 x GbE'], ['Management', 'Web page of the controller']] }),
  // wireless routers
  host({ id: 'WRT54G', type: 'wrouter', name: 'Linksys WRT54G', series: 'Home / SOHO router', year: 2002, era: 'Legacy', body: 'home-router', antennas: 2, vendor: 'Linksys', summary: 'The classic 802.11g home router: 1 Internet + 4 LAN ports (10/100).', ports: [{ ...nic('Internet', '10/100 Mbps', 'Internet') }, ...range(4, 1).map((i) => ({ ...nic(`LAN ${i}`, '10/100 Mbps', `Ethernet${i}`) })), wifi('Wireless', '802.11g (54 Mbps)', 'Wi-Fi radio')], aux: [{ type: 'reset', label: 'Reset' }], power: 'dc', specs: [['Wi-Fi', '802.11b/g'], ['Ports', '1 WAN + 4 LAN, 10/100']] }),
  host({ id: 'WRT300N', type: 'wrouter', name: 'Linksys WRT300N', series: 'Home / SOHO router', year: 2006, era: 'Legacy', body: 'home-router', antennas: 3, vendor: 'Linksys', summary: 'Draft-802.11n home router: 1 Internet + 4 LAN ports.', ports: [{ ...nic('Internet', '10/100 Mbps', 'Internet') }, ...range(4, 1).map((i) => ({ ...nic(`LAN ${i}`, '10/100 Mbps', `Ethernet${i}`) })), wifi('Wireless', '802.11n draft', 'Wi-Fi radio')], aux: [{ type: 'reset', label: 'Reset' }], power: 'dc', specs: [['Wi-Fi', '802.11n (draft)'], ['Ports', '1 WAN + 4 LAN']] }),
  host({ id: 'ArcherC6', type: 'wrouter', name: 'TP-Link Archer C6', series: 'Home / small office router', year: 2018, era: 'Current', body: 'home-router', antennas: 4, vendor: 'TP-Link', summary: 'AC1200 dual-band router with Gigabit WAN + 4 Gigabit LAN.', ports: [{ ...nic('WAN', '10/100/1000 Mbps', 'Internet') }, ...range(4, 1).map((i) => ({ ...nic(`LAN ${i}`, '10/100/1000 Mbps', `Ethernet${i}`) })), wifi('Wireless', '802.11ac (AC1200)', 'Wi-Fi radio')], aux: [{ type: 'wps', label: 'WPS / Reset' }], power: 'dc', specs: [['Wi-Fi', 'AC1200 dual band'], ['Ports', '1 WAN + 4 LAN, Gigabit']] }),
  host({ id: 'RV160W', type: 'wrouter', name: 'Cisco RV160W', series: 'Small business VPN router', year: 2019, era: 'Current', body: 'home-router', antennas: 2, vendor: 'Cisco', summary: 'Small business router with Wi-Fi 5, 1 WAN + 4 LAN Gigabit ports.', ports: [{ ...nic('WAN', '10/100/1000 Mbps', 'Internet') }, ...range(4, 1).map((i) => ({ ...nic(`LAN ${i}`, '10/100/1000 Mbps', `Ethernet${i}`) })), wifi('Wireless', '802.11ac (Wi-Fi 5)', 'Wi-Fi radio')], aux: [{ type: 'usb', label: 'USB' }, { type: 'reset', label: 'Reset' }], power: 'dc', specs: [['Wi-Fi', '802.11ac'], ['Ports', '1 WAN + 4 LAN, Gigabit'], ['VPN', 'IPsec / SSL (not simulated)']] }),
  // hubs, IP phones, smartphones, tablets
  host({ id: 'DS108', type: 'hub', name: 'NETGEAR DS108', series: 'Dual speed hub', year: 1998, era: 'Legacy', body: 'hub', vendor: 'NETGEAR', summary: '8-port 10/100 repeater. Nobody installs hubs any more, but they show very well what a switch does better.', ports: range(8, 1).map((i) => nic(`Port ${i}`, '10/100 Mbps, half duplex', `Port${i}`)), power: 'dc', specs: [['Ports', '8 x 10/100, half duplex'], ['Works on', 'Layer 1: repeats every signal'], ['Collision domains', '1 for all ports']] }),
  host({ id: '3C16753', type: 'hub', name: '3Com OfficeConnect Hub 8', series: 'Dual speed hub', year: 1999, era: 'Legacy', body: 'hub', vendor: '3Com', summary: 'Small office hub from the time before cheap switches.', ports: range(8, 1).map((i) => nic(`Port ${i}`, '10/100 Mbps, half duplex', `Port${i}`)), power: 'dc', specs: [['Ports', '8 x 10/100, half duplex'], ['Works on', 'Layer 1: repeats every signal'], ['Collision domains', '1 for all ports']] }),
  host({ id: 'REPEATER', type: 'repeater', name: 'Ethernet repeater', series: 'Layer 1', year: 1990, era: 'Legacy', body: 'hub', vendor: 'Generic', summary: 'Two ports. Makes a weak signal fresh, so the next 100 m of copper can start.', ports: [0, 1].map((i) => nic(`Port ${i}`, '10/100 Mbps, half duplex', `Ethernet${i}`)), power: 'dc', specs: [['Ports', '2 x 10/100, half duplex'], ['Works on', 'Layer 1'], ['Length', '100 m of copper on each side']] }),
  host({ id: 'BRIDGE', type: 'bridge', name: 'Ethernet bridge', series: 'Layer 2', year: 1990, era: 'Legacy', body: 'hub', vendor: 'Generic', summary: 'Two ports and a MAC table: divides a collision domain into two.', ports: [0, 1].map((i) => nic(`Port ${i}`, '10/100 Mbps', `Ethernet${i}`)), power: 'dc', specs: [['Ports', '2 x 10/100'], ['Works on', 'Layer 2: learns MAC addresses'], ['Collision domains', '1 for each port'], ['Spanning tree', 'none']] }),
  host({ id: 'SNIFFER', type: 'sniffer', name: 'Network sniffer', series: 'Test equipment', year: 2005, era: 'Current', body: 'hub', vendor: 'Generic', summary: 'Goes into a cable (a "tap") and writes down every frame in both directions.', ports: [0, 1].map((i) => nic(`Port ${i}`, '10/100 Mbps', `Ethernet${i}`)), power: 'dc', specs: [['Ports', '2 x 10/100'], ['Memory', 'the last 500 frames']] }),
  host({ id: 'SPLITTER', type: 'splitter', name: 'Coaxial splitter', series: 'TV cable', year: 1990, era: 'Current', body: 'hub', vendor: 'Generic', summary: 'One TV cable in, two out.', ports: [0, 1, 2].map((i) => ({ name: `Coaxial${i}`, kind: 'coax' as const, bw: FE, connector: 'F-type' as const, speed: 'TV cable', label: i ? `Out ${i}` : 'In' })), power: 'none', specs: [['Ports', '1 in, 2 out'], ['Power', 'needs none']] }),
  host({ id: 'TV', type: 'tv', name: 'TV', series: 'Living room', year: 2018, era: 'Current', body: 'tablet', vendor: 'Generic', summary: 'Shows the channels of the TV provider.', ports: [{ name: 'Coaxial0', kind: 'coax', bw: FE, connector: 'F-type', speed: 'TV cable', label: 'Antenna' }], power: 'iec', specs: [['Input', 'Coaxial']] }),
  host({ id: 'OLD-PHONE', type: 'analogphone', name: 'Analog phone', series: 'Phone line', year: 1985, era: 'Legacy', body: 'deskphone', vendor: 'Generic', summary: 'Works on a phone line, knows nothing about IP.', ports: [{ name: 'Phone0', kind: 'modem', bw: 8000, connector: 'RJ-11', speed: 'Analog', label: 'Line' }], power: 'none', specs: [['Line', 'RJ-11'], ['Power', 'from the phone line']] }),
  host({ id: 'HOME-VOIP', type: 'homevoip', name: 'Home VoIP adapter', series: 'Voice', year: 2006, era: 'Current', body: 'home-router', vendor: 'Generic', summary: 'Phone line for an analog phone on one side, Ethernet on the other side (ATA).', ports: [nic('Ethernet', '10/100 Mbps', 'Ethernet0'), { name: 'Phone0', kind: 'modem', bw: 8000, connector: 'RJ-11', speed: 'Analog', label: 'Phone' }], power: 'dc', specs: [['LAN', '1 x Ethernet'], ['Phone', '1 x RJ-11']] }),
  host({ id: 'CP-7960G', type: 'ipphone', name: 'Cisco IP Phone 7960G', series: 'IP Phone 7900', year: 2000, era: 'Legacy', body: 'deskphone', vendor: 'Cisco', summary: 'The classic desk phone of Cisco labs: 6 lines, one port to the switch, one port for a PC.', ports: [nic('10/100 SW', '10/100 Mbps', 'Switch'), nic('10/100 PC', '10/100 Mbps', 'PC')], power: 'poe', specs: [['Lines', '6'], ['Ports', '2 x 10/100 (SW and PC)'], ['Power', 'PoE from the switch or a power adapter']] }),
  host({ id: 'CP-8841', type: 'ipphone', name: 'Cisco IP Phone 8841', series: 'IP Phone 8800', year: 2014, era: 'Current', body: 'deskphone', vendor: 'Cisco', summary: 'Desk phone with a colour display and two Gigabit ports.', ports: [nic('SW', '10/100/1000 Mbps', 'Switch'), nic('PC', '10/100/1000 Mbps', 'PC')], power: 'poe', specs: [['Lines', '5 line keys'], ['Ports', '2 x Gigabit Ethernet (SW and PC)'], ['Power', 'PoE from the switch or a power adapter']] }),
  host({ id: 'GalaxyA55', type: 'smartphone', name: 'Samsung Galaxy A55', series: 'Android phone', year: 2024, era: 'Current', body: 'mobile', vendor: 'Samsung', summary: 'Android smartphone with Wi-Fi 6.', ports: [wifi('Wireless0', 'Wi-Fi 6 (802.11ax)', 'Wi-Fi (internal)')], aux: [{ type: 'usbc', label: 'USB-C' }], power: 'battery', specs: [['System', 'Android'], ['Wireless', 'Wi-Fi 6, Bluetooth, 5G (only Wi-Fi is simulated)']] }),
  host({ id: 'iPhone15', type: 'smartphone', name: 'Apple iPhone 15', series: 'iOS phone', year: 2023, era: 'Current', body: 'mobile', vendor: 'Apple', summary: 'iPhone with Wi-Fi 6.', ports: [wifi('Wireless0', 'Wi-Fi 6 (802.11ax)', 'Wi-Fi (internal)')], aux: [{ type: 'usbc', label: 'USB-C' }], power: 'battery', specs: [['System', 'iOS'], ['Wireless', 'Wi-Fi 6, Bluetooth, 5G (only Wi-Fi is simulated)']] }),
  host({ id: 'iPad10', type: 'tablet', name: 'Apple iPad (10th generation)', series: 'Tablet', year: 2022, era: 'Current', body: 'tablet', vendor: 'Apple', summary: 'Tablet with Wi-Fi 6.', ports: [wifi('Wireless0', 'Wi-Fi 6 (802.11ax)', 'Wi-Fi (internal)')], aux: [{ type: 'usbc', label: 'USB-C' }], power: 'battery', specs: [['System', 'iPadOS'], ['Wireless', 'Wi-Fi 6, Bluetooth']] }),
  host({ id: 'GalaxyTabS9', type: 'tablet', name: 'Samsung Galaxy Tab S9', series: 'Tablet', year: 2023, era: 'Current', body: 'tablet', vendor: 'Samsung', summary: 'Android tablet with Wi-Fi 6E.', ports: [wifi('Wireless0', 'Wi-Fi 6E (802.11ax)', 'Wi-Fi (internal)')], aux: [{ type: 'usbc', label: 'USB-C' }], power: 'battery', specs: [['System', 'Android'], ['Wireless', 'Wi-Fi 6E, Bluetooth']] }),
  // logical WAN objects
  ...THINGS.map((k) =>
    host({
      id: `T-${k.id}`,
      type: 'thing',
      name: k.label,
      series: k.part ? 'Part for a board' : 'Smart home',
      year: 2020,
      era: 'Generic',
      body: k.part ? 'hub' : 'home-router',
      vendor: 'Generic',
      summary: k.about,
      ports: [...(k.part ? [] : [wifi('Wireless0', '802.11n (Wi-Fi 4)', 'Wi-Fi'), nic('Ethernet', '10/100 Mbps')]), pin('D0')],
      power: k.part ? 'none' : 'dc',
      specs: [['Kind', k.part ? 'part, only a pin' : 'smart thing, Wi-Fi or Ethernet'], ['Values', k.props.map((p) => p.label).join(', ')]],
    }),
  ),
  host({ id: 'CONTROLLER', type: 'controller', name: 'Network controller', series: 'Software-defined network', year: 2018, era: 'Current', body: 'server', vendor: 'Generic', summary: 'One place for the whole network: discovery, inventory, path trace, configuration and a REST API.', ports: [{ ...nic('Management', '1 Gbps', 'GigabitEthernet0'), bw: GE }], power: 'iec', specs: [['Southbound', 'SSH'], ['Northbound', 'REST API, JSON']] }),
  host({ id: 'MCU', type: 'mcu', name: 'Microcontroller board', series: 'Boards', year: 2015, era: 'Generic', body: 'hub', vendor: 'Generic', summary: 'Pins for sensors and motors, and a Python program. No network.', ports: BOARD_PINS.map(pin), power: 'dc', specs: [['Pins', '6 digital, 4 analog'], ['Program', 'Python 3']] }),
  host({ id: 'SBC', type: 'sbc', name: 'Single-board computer', series: 'Boards', year: 2019, era: 'Generic', body: 'hub', vendor: 'Generic', summary: 'Pins like the MCU, and also Ethernet and Wi-Fi.', ports: [nic('Ethernet', '10/100 Mbps', 'Ethernet0'), wifi('Wireless0', 'Wi-Fi 5 (802.11ac)'), ...BOARD_PINS.map(pin)], power: 'dc', specs: [['Pins', '6 digital, 4 analog'], ['Program', 'Python 3'], ['Network', 'Ethernet, Wi-Fi']] }),
  host({ id: 'HOME-GATEWAY', type: 'wrouter', name: 'Home gateway', series: 'Smart home', year: 2016, era: 'Current', body: 'home-router', antennas: 2, vendor: 'Generic', summary: 'Wi-Fi router with an IoT server: smart things register here and rules switch them.', ports: [nic('Internet', '10/100 Mbps', 'Internet'), ...range(4, 1).map((i) => nic(`LAN ${i}`, '10/100 Mbps', `Ethernet${i}`)), wifi('Wireless', '802.11n (Wi-Fi 4)', 'Wi-Fi radio')], power: 'dc', specs: [['LAN', '192.168.25.1, DHCP'], ['Wi-Fi', 'HomeGateway'], ['IoT', 'registration and rules']] }),
  host({ id: 'CELL-TOWER', type: 'wrouter', name: '4G cell tower', series: 'Mobile network', year: 2012, era: 'Current', body: 'home-router', antennas: 3, vendor: 'Generic', summary: 'Tower of a mobile network with its office behind it: gives phones and 4G routers an address and brings them into the Internet.', ports: [nic('Backbone', '10/100 Mbps', 'Internet'), ...range(4, 1).map((i) => nic(`Office ${i}`, '10/100 Mbps', `Ethernet${i}`)), wifi('Wireless', '4G LTE', 'Mobile radio')], power: 'dc', specs: [['Radio', '4G LTE'], ['Clients', 'Phones, tablets, routers with a 4G card']] }),
  host({ id: 'CarrierCloud', type: 'cloud', name: 'Carrier Ethernet cloud', series: 'Logical WAN', year: 2024, era: 'Logical', body: 'cloud', power: 'none', summary: 'A provider network drawn as a cloud. It passes Ethernet frames between its 6 ports. Not a physical product.', ports: [...range(6).map((i) => ({ ...nic(`Port ${i}`, '1 Gbps', `Ethernet${i}`), bw: GE })), ...range(4).map((i): PortSpec => ({ name: `Serial${i}`, kind: 'serial', bw: T1, connector: 'Smart Serial', speed: 'Frame Relay', label: `S${i}` })), ...range(2).map((i): PortSpec => ({ name: `Modem${i}`, kind: 'modem', bw: 8000, connector: 'RJ-11', speed: 'Phone line', label: `M${i}` })), ...range(2).map((i): PortSpec => ({ name: `Coaxial${i}`, kind: 'coax', bw: FE, connector: 'F-type', speed: 'TV cable', label: `C${i}` }))] }),
  host({ id: 'DSL-MODEM', type: 'dslmodem', name: 'DSL modem', series: 'Provider equipment', year: 2010, era: 'Current', body: 'home-router', vendor: 'Generic', summary: 'Turns the DSL signal of the phone line into Ethernet.', ports: [{ name: 'Phone0', kind: 'modem', bw: 8000, connector: 'RJ-11', speed: 'DSL', label: 'DSL' }, nic('Ethernet', '10/100 Mbps', 'Ethernet0')], power: 'dc', specs: [['Line', 'Phone line (RJ-11)'], ['LAN', '1 x Ethernet']] }),
  host({ id: 'CABLE-MODEM', type: 'cablemodem', name: 'Cable modem', series: 'Provider equipment', year: 2012, era: 'Current', body: 'home-router', vendor: 'Generic', summary: 'Turns the signal of the TV cable (DOCSIS) into Ethernet.', ports: [{ name: 'Coaxial0', kind: 'coax', bw: FE, connector: 'F-type', speed: 'DOCSIS', label: 'Cable' }, nic('Ethernet', '10/100 Mbps', 'Ethernet0')], power: 'dc', specs: [['Line', 'Coaxial (TV cable)'], ['LAN', '1 x Ethernet']] }),
  host({ id: 'InternetEdge', type: 'internet', name: 'Internet (ISP edge)', series: 'Logical Internet', year: 2024, era: 'Logical', body: 'globe', power: 'none', summary: 'Simulated Internet with public hosts (8.8.8.8, www.example.com ...). Two ISP hand-off ports. Not a physical product.', ports: range(2).map((i) => ({ ...nic(`ISP ${i + 1}`, '1 Gbps', `Ethernet${i}`), bw: GE })) }),
);

// more corporate switches
HW_MODELS.push(
  {
    id: 'C1000-24T',
    type: 'switch',
    name: 'Cisco Catalyst 1000-24T-4G-L',
    series: 'Catalyst 1000',
    year: 2019,
    era: 'Current',
    summary: '24 x Gigabit Ethernet + 4 x SFP uplinks (Gi1/0/25-28). Popular small-business access switch.',
    ports: [...range(24, 1).map((i) => eth(`GigabitEthernet1/0/${i}`, GE)), ...range(4, 25).map((i) => eth(`GigabitEthernet1/0/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT,
    powerSwitch: false,
  },
  {
    id: 'C9200L-48T',
    type: 'switch',
    name: 'Cisco Catalyst 9200L-48T-4G',
    series: 'Catalyst 9200',
    year: 2019,
    era: 'Current',
    summary: '48 x Gigabit Ethernet + 4 x 1G SFP uplinks (Gi1/1/1-4). Typical floor access switch.',
    ports: [...range(48, 1).map((i) => eth(`GigabitEthernet1/0/${i}`, GE)), ...range(4, 1).map((i) => eth(`GigabitEthernet1/1/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT,
    powerSwitch: false,
  },
  {
    id: '2960-24PC',
    type: 'switch',
    name: 'Cisco Catalyst 2960-24PC-L',
    series: 'Catalyst 2960',
    year: 2008,
    era: 'Legacy',
    summary: '24 x FastEthernet PoE (15.4 W per port, 370 W in total) + 2 x Gigabit uplinks. Powers IP phones, access points and cameras.',
    ports: [...range(24, 1).map((i) => eth(`FastEthernet0/${i}`, FE)), ...range(2, 1).map((i) => eth(`GigabitEthernet0/${i}`, GE))],
    slots: [],
    mgmt: SWITCH_MGMT_OLD,
    powerSwitch: false,
    poe: { watts: 370, perPort: 15.4 },
  },
  {
    id: 'C9200L-24P',
    type: 'switch',
    name: 'Cisco Catalyst 9200L-24P-4G',
    series: 'Catalyst 9200',
    year: 2019,
    era: 'Current',
    summary: '24 x Gigabit Ethernet PoE+ (30 W per port, 370 W in total) + 4 x 1G SFP uplinks. Access switch for phones, access points and cameras.',
    ports: [...range(24, 1).map((i) => eth(`GigabitEthernet1/0/${i}`, GE)), ...range(4, 1).map((i) => eth(`GigabitEthernet1/1/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT,
    powerSwitch: false,
    poe: { watts: 370, perPort: 30 },
  },
  {
    id: '3850-24T',
    type: 'l3switch',
    name: 'Cisco Catalyst 3850-24T',
    series: 'Catalyst 3850',
    year: 2013,
    era: 'Previous generation',
    summary: '24 x Gigabit Ethernet + 4 x 1G SFP network module (Gi1/1/1-4). Stackable distribution / access switch.',
    ports: [...range(24, 1).map((i) => eth(`GigabitEthernet1/0/${i}`, GE)), ...range(4, 1).map((i) => eth(`GigabitEthernet1/1/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT,
    powerSwitch: false,
  },
  {
    id: 'C9300-48P',
    type: 'l3switch',
    name: 'Cisco Catalyst 9300-48P',
    series: 'Catalyst 9300',
    year: 2017,
    era: 'Current',
    summary: '48 x Gigabit Ethernet PoE+ + 4 x 1G SFP uplinks. Common campus access / distribution switch.',
    ports: [...range(48, 1).map((i) => eth(`GigabitEthernet1/0/${i}`, GE)), ...range(4, 1).map((i) => eth(`GigabitEthernet1/1/${i}`, GE, 'SFP'))],
    slots: [],
    mgmt: SWITCH_MGMT,
    powerSwitch: false,
    poe: { watts: 437, perPort: 30 },
  },
);

export const DEFAULT_MODEL: Record<HwType, string> = {
  router: '2911',
  switch: '2960-24TT',
  l3switch: '3650-24PS',
  firewall: 'NL-FW4',
  pc: 'OptiPlex7010',
  laptop: 'ThinkPadT14',
  server: 'PowerEdgeR740',
  printer: 'LJProM404dn',
  ipcam: 'HikDS2CD2143',
  ap: 'AIR-AP2802I',
  wlc: 'WLC-3504',
  wrouter: 'WRT300N',
  cloud: 'CarrierCloud',
  dslmodem: 'DSL-MODEM',
  cablemodem: 'CABLE-MODEM',
  celltower: 'CELL-TOWER',
  internet: 'InternetEdge',
  hub: 'DS108',
  controller: 'CONTROLLER',
  thing: 'T-lamp',
  mcu: 'MCU',
  sbc: 'SBC',
  homegateway: 'HOME-GATEWAY',
  repeater: 'REPEATER',
  bridge: 'BRIDGE',
  sniffer: 'SNIFFER',
  splitter: 'SPLITTER',
  tv: 'TV',
  analogphone: 'OLD-PHONE',
  homevoip: 'HOME-VOIP',
  ipphone: 'CP-7960G',
  smartphone: 'GalaxyA55',
  tablet: 'iPad10',
};

export const TYPE_LABEL: Record<HwType, string> = {
  router: 'Routers',
  switch: 'L2 switches',
  l3switch: 'L3 switches',
  firewall: 'Firewalls',
  wrouter: 'Wireless routers',
  ap: 'Access points',
  wlc: 'WLAN controllers',
  pc: 'PCs',
  laptop: 'Laptops',
  server: 'Servers',
  printer: 'Printers',
  ipcam: 'IP cameras',
  cloud: 'Cloud',
  dslmodem: 'DSL modems',
  cablemodem: 'Cable modems',
  celltower: 'Cell towers',
  internet: 'Internet',
  hub: 'Hubs',
  controller: 'Network controllers',
  thing: 'Smart things',
  mcu: 'Boards (MCU)',
  sbc: 'Boards (SBC)',
  homegateway: 'Home gateways',
  repeater: 'Repeaters',
  bridge: 'Bridges',
  sniffer: 'Sniffers',
  splitter: 'Coaxial splitters',
  tv: 'TVs',
  analogphone: 'Analog phones',
  homevoip: 'Home VoIP adapters',
  ipphone: 'IP phones',
  smartphone: 'Smartphones',
  tablet: 'Tablets',
};

/** Router / switch / firewall interfaces come from the model's ports and modules. */
export function portsDriven(t: DeviceType): boolean {
  return t === 'router' || t === 'switch' || t === 'l3switch' || t === 'firewall';
}
export function hasHardware(t: DeviceType): boolean {
  return t in DEFAULT_MODEL;
}
export function hwModel(id: string): HwModel | undefined {
  return HW_MODELS.find((m) => m.id === id);
}
export function hwModule(id: string): ModuleSpec | undefined {
  return HW_MODULES.find((m) => m.id === id);
}
export function modelsFor(t: DeviceType): HwModel[] {
  return HW_MODELS.filter((m) => m.type === t);
}

export interface HwState {
  model: string;
  modules: Record<string, string>;
  off?: boolean;
  wifi?: boolean; // extra Wi-Fi card
  nics?: NicKind[]; // network cards of a PC, server or printer, when they are not the built-in one
}
/** network cards: Fast Ethernet, Gigabit, or Gigabit with a fibre port */
export type NicKind = 'fe' | 'ge' | 'fibre';
export const NIC_LABEL: Record<NicKind, string> = { fe: 'Fast Ethernet, copper (100 Mbit/s)', ge: 'Gigabit Ethernet, copper', fibre: 'Gigabit Ethernet, fibre (SFP)' };
export const nicName = (k: NicKind, n: number): string => `${k === 'fe' ? 'FastEthernet' : 'GigabitEthernet'}${n}`;

export function defaultHw(t: HwType, modelId = DEFAULT_MODEL[t]): HwState {
  const m = hwModel(modelId) ?? hwModel(DEFAULT_MODEL[t])!;
  return { model: m.id, modules: { ...(m.defaultModules || {}) } };
}

/** Hardware of a device (older saved topologies have none: they use the default model). */
export function hwOf(d: Device): HwState | null {
  if (!hasHardware(d.type)) return null;
  return d.hw ?? defaultHw(d.type);
}

export function isPoweredOff(d: Device): boolean {
  return !!d.hw?.off;
}

export function moduleFits(slot: SlotSpec, mod: ModuleSpec): boolean {
  return SLOT_ACCEPTS[slot.family].includes(mod.family);
}

/** All data ports of a model + installed modules, in panel order. */
export function hardwarePorts(hw: HwState): PortSpec[] {
  const m = hwModel(hw.model);
  if (!m) return [];
  const cards = hw.nics?.map((k, n): PortSpec => ({ name: nicName(k, n), kind: 'eth', bw: k === 'fe' ? FE : GE, connector: k === 'fibre' ? 'SFP' : 'RJ-45', speed: k === 'fe' ? '10/100 Mbps' : '1 Gbps', label: `Card ${n + 1}` }));
  const out: PortSpec[] = cards ? [...cards, ...m.ports.filter((p) => p.kind !== 'eth')] : [...m.ports];
  if (hw.wifi) out.push(wifi('Wireless0', '802.11n card', 'Wi-Fi card'));
  for (const s of m.slots) {
    const mod = hw.modules[s.id] && hwModule(hw.modules[s.id]);
    if (!mod || !moduleFits(s, mod)) continue;
    for (let p = 0; p < mod.count; p++) {
      out.push({
        name: s.ifName(mod.portType, p),
        kind: ({ Serial: 'serial', Modem: 'modem', Async: 'async', Cellular: 'wireless' } as Record<string, PortSpec['kind']>)[mod.portType] ?? 'eth',
        ...(mod.sw ? { sw: true } : {}),
        bw: mod.bw,
        connector: mod.connector,
        speed: mod.speed,
        slot: s.id,
        module: mod.id,
      });
    }
  }
  return out;
}

export function portSpec(d: Device, ifName: string): PortSpec | undefined {
  const hw = hwOf(d);
  return hw ? hardwarePorts(hw).find((p) => p.name === ifName) : undefined;
}

/** put other network cards into a PC or server. A card that stays keeps its settings; the cables of the others are gone */
export function setNics(topo: Topology, d: Device, nics: NicKind[], make: (name: string, kind: 'eth', bw: number) => Iface): string[] {
  const hw = (d.hw = d.hw ?? defaultHw(d.type));
  hw.nics = nics;
  const old = d.interfaces.filter((i) => i.kind === 'eth');
  const eth = nics.map((k, n) => old.find((i) => i.name === nicName(k, n)) ?? make(nicName(k, n), 'eth', k === 'fe' ? FE : GE));
  const gone = old.filter((i) => !eth.includes(i));
  // the first card takes over the address of the one it replaces
  if (gone[0] && !old.includes(eth[0])) Object.assign(eth[0], { ip: gone[0].ip, mask: gone[0].mask });
  d.interfaces = [...eth, ...d.interfaces.filter((i) => i.kind !== 'eth')];
  topo.links = topo.links.filter((l) => ![l.a, l.b].some((e) => e.device === d.id && gone.some((g) => g.name === e.iface)));
  topo.rev++;
  return gone.map((g) => g.name);
}
export const nicsOf = (d: Device): NicKind[] => hwOf(d)?.nics ?? d.interfaces.filter((i) => i.kind === 'eth').map((i) => (i.name.startsWith('G') ? 'ge' : 'fe'));

type IfaceMaker = (name: string, kind: PortSpec['kind'], bw: number, sw?: boolean) => Iface;

/**
 * Reconcile a device's interface list with its hardware: keep the configuration of
 * ports that still exist, create new ports, drop ports (and their links and
 * sub-interfaces) that no longer exist. Returns the removed port names.
 */
export function reconcileInterfaces(topo: Topology, d: Device, make: IfaceMaker): string[] {
  const hw = hwOf(d);
  if (!hw) return [];
  if (!portsDriven(d.type)) {
    const m = hwModel(hw.model);
    if (m) d.model = m.name;
    return [];
  }
  const ports = hardwarePorts(hw);
  const wanted = new Set(ports.map((p) => p.name));
  const physical = (i: Iface) => ['eth', 'serial', 'modem', 'async'].includes(i.kind) || i.name.startsWith('Cellular');
  const removed = d.interfaces.filter((i) => physical(i) && !wanted.has(i.name)).map((i) => i.name);
  const byName = new Map(d.interfaces.map((i) => [i.name, i]));
  const ordered: Iface[] = ports.filter((p) => (p.kind !== 'wireless' || p.name.startsWith('Cellular')) && p.simulated !== false).map((p) => {
    const ex = byName.get(p.name);
    if (ex && ex.kind === p.kind) {
      ex.bandwidth = p.bw;
      return ex;
    }
    return make(p.name, p.kind, p.bw, p.sw);
  });
  const gone = new Set(removed);
  const logical = d.interfaces.filter((i) => !physical(i) && !(i.kind === 'subif' && i.parent && gone.has(i.parent)));
  d.interfaces = [...ordered, ...logical];
  if (removed.length) {
    topo.links = topo.links.filter((l) => !((l.a.device === d.id && gone.has(l.a.iface)) || (l.b.device === d.id && gone.has(l.b.iface))));
  }
  const m = hwModel(hw.model);
  if (m) d.model = m.name;
  return removed;
}
