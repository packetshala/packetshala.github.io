// ---------------------------------------------------------------------------
// PacketShala logical network model.
// This is a LOGICAL simulation model, not a Cisco IOS emulator. It stores the
// configuration of every device in a structured form; the CLI engine reads and
// writes this model and the simulation engine computes behaviour from it.
// ---------------------------------------------------------------------------

export type DeviceType =
  | 'router'
  | 'switch'
  | 'l3switch'
  | 'pc'
  | 'laptop'
  | 'server'
  | 'printer'
  | 'ipcam'
  | 'firewall'
  | 'wrouter'
  | 'ap'
  | 'cloud'
  | 'internet';

export type CableType = 'copper-straight' | 'copper-cross' | 'fiber' | 'fiber-sm' | 'fiber-mm' | 'serial' | 'serial-dce' | 'serial-dte' | 'console' | 'usb-console' | 'wireless';

export type IfaceKind = 'eth' | 'serial' | 'wireless' | 'vlan' | 'loopback' | 'subif' | 'portchannel';

export type SwMode = 'access' | 'trunk' | 'dynamic auto' | 'dynamic desirable';
export type ChannelMode = 'on' | 'active' | 'passive' | 'desirable' | 'auto';

export interface PortSecurity {
  enabled: boolean;
  max: number;
  violation: 'shutdown' | 'restrict' | 'protect';
  sticky: boolean;
  macs: string[]; // static + sticky secure MACs (part of config)
  learned: string[]; // dynamically learned secure MACs (runtime)
  violations: number;
}

export interface Iface {
  name: string; // full name, e.g. GigabitEthernet0/0
  kind: IfaceKind;
  bandwidth: number; // kbps
  mac: string;
  shutdown: boolean;
  description?: string;
  ip?: string;
  mask?: string;
  ipv6?: string[]; // "2001:DB8:1::1/64", "2001:DB8:1::/64 eui-64", "FE80::1 link-local"
  ipv6Enable?: boolean; // "ipv6 enable": link-local address only
  ipv6Autoconfig?: boolean; // "ipv6 address autoconfig" (SLAAC on a router interface)
  ospf6?: { pid: number; area: number }; // "ipv6 ospf <pid> area <a>"
  ospf6Cost?: number;
  ospf6Priority?: number;
  ospf6Hello?: number;
  ospf6Dead?: number;
  eigrpHelloSet?: boolean;
  delay?: number; // interface delay in tens of microseconds ("delay" command, EIGRP metric)
  dhcpClient?: boolean; // router "ip address dhcp" (stored)
  // --- layer 2 (switch ports) ---
  switchport?: boolean; // true = L2 port
  swMode?: SwMode;
  accessVlan?: number;
  voiceVlan?: number;
  nativeVlan?: number;
  allowedVlans?: string; // "all" or "1,10,20-30"
  nonegotiate?: boolean;
  portSecurity?: PortSecurity;
  errDisabled?: boolean;
  portfast?: boolean;
  bpduguard?: boolean;
  stpCost?: number;
  stpPortPriority?: number;
  channelGroup?: { id: number; mode: ChannelMode };
  dhcpSnoopTrust?: boolean;
  arpInspTrust?: boolean;
  // --- layer 3 ---
  parent?: string; // sub-interfaces
  encapVlan?: number;
  encapNative?: boolean;
  vlanId?: number; // SVI
  helpers?: string[];
  aclIn?: string;
  aclOut?: string;
  nat?: 'inside' | 'outside';
  ospfCost?: number;
  ospfPriority?: number;
  ospfHello?: number;
  ospfDead?: number;
  clockRate?: number;
  encap?: 'hdlc' | 'ppp'; // serial encapsulation (default HDLC)
  pppAuth?: ('chap' | 'pap')[];
  papSent?: { user: string; password: string };
  cdp?: boolean; // per-interface cdp enable (default true)
  bandwidthSet?: boolean;
  standby?: { group: number; ip: string; priority: number; preempt: boolean }[]; // HSRP
  speedSetting?: string; // auto | 10 | 100 | 1000
  duplexSetting?: string; // auto | half | full
  // --- firewall / wireless router zone information ---
  zone?: string;
  securityLevel?: number;
}

export interface LineCfg {
  password?: string;
  login: 'none' | 'login' | 'local';
  transport: 'all' | 'ssh' | 'telnet' | 'none';
  accessClass?: string;
  execTimeout?: string;
}

export interface StaticRoute {
  prefix: string;
  mask: string;
  nextHop?: string;
  iface?: string;
  ad: number;
}

export interface StaticRoute6 {
  prefix: string; // "2001:DB8:2::" (as typed, normalised)
  len: number;
  nextHop?: string;
  iface?: string;
  ad: number;
}

export interface Ospf6Process {
  pid: number;
  routerId?: string;
  passive: string[];
  passiveDefault?: boolean;
  defaultOriginate?: boolean;
  defaultAlways?: boolean;
}

export interface RipProcess {
  version?: 1 | 2; // undefined = IOS default: send v1, receive v1 and v2
  networks: string[]; // classful network addresses
  passive: string[];
  passiveDefault?: boolean;
  autoSummary?: boolean; // undefined = on (IOS default for RIP)
  defaultOriginate?: boolean;
}

export interface EigrpProcess {
  asn: number;
  routerId?: string;
  networks: { ip: string; wildcard?: string }[];
  passive: string[];
  passiveDefault?: boolean;
  autoSummary?: boolean;
  variance?: number;
}

export interface OspfNetwork {
  ip: string;
  wildcard: string;
  area: number;
}

export interface OspfProcess {
  pid: number;
  routerId?: string;
  networks: OspfNetwork[];
  passive: string[];
  passiveDefault?: boolean;
  defaultOriginate?: boolean;
  refBw?: number; // Mbps
}

export interface AclEntry {
  seq: number;
  action: 'permit' | 'deny';
  proto: string; // ip | icmp | tcp | udp | ospf | <number>   (standard ACLs: 'ip')
  src: string;
  srcWild: string;
  srcPortOp?: string; // eq | gt | lt | neq | range
  srcPort?: number[];
  dst: string;
  dstWild: string;
  dstPortOp?: string;
  dstPort?: number[];
  icmpType?: string; // echo | echo-reply | ...
  established?: boolean;
  log?: boolean;
  remark?: string;
  hits: number;
}

export interface Acl {
  name: string;
  type: 'standard' | 'extended';
  numbered: boolean;
  entries: AclEntry[];
}

export interface DhcpPool {
  name: string;
  network?: string;
  mask?: string;
  defaultRouter?: string;
  dns?: string;
  domain?: string;
  lease?: number;
}

export interface NatConfig {
  statics: { local: string; global: string; proto?: string; lport?: number; gport?: number }[];
  dynamics: { acl: string; pool?: string; iface?: string; overload: boolean }[];
  pools: Record<string, { start: string; end: string; mask: string }>;
}

export interface UserAccount {
  name: string;
  privilege: number;
  password?: string;
  secret?: boolean; // stored with "secret" (hashed display)
}

export interface IosConfig {
  enableSecret?: string;
  enablePassword?: string;
  servicePwdEnc: boolean;
  domainName?: string;
  domainLookup: boolean;
  rsaBits?: number;
  sshVersion?: number;
  users: UserAccount[];
  banner?: string;
  lineCon: LineCfg;
  lineVty: LineCfg;
  ipRouting: boolean;
  staticRoutes: StaticRoute[];
  defaultGateway?: string;
  ospf: OspfProcess[];
  vlans: Record<number, { name: string; shutdown?: boolean }>;
  stpMode: 'pvst' | 'rapid-pvst';
  stpPriority: Record<number, number>;
  dhcpPools: DhcpPool[];
  dhcpExcluded: { start: string; end: string }[];
  dhcpSnooping: boolean;
  dhcpSnoopingVlans: number[];
  arpInspectionVlans: number[];
  acls: Record<string, Acl>;
  nat: NatConfig;
  hosts: Record<string, string>;
  nameServers: string[];
  ntpServers: string[];
  loggingHosts: string[];
  snmpCommunities: { name: string; mode: 'RO' | 'RW' }[];
  cdpRun: boolean;
  lldpRun: boolean;
  ipv6Routing: boolean;
  ipv6Routes?: StaticRoute6[];
  ospf6?: Ospf6Process[];
  eigrp?: EigrpProcess[];
  rip?: RipProcess;
  aaaNewModel: boolean;
  vtpMode?: string;
  vtpDomain?: string;
  extraLines: string[]; // accepted-but-not-simulated global commands (shown in running-config)
  loginBlock?: { blockFor: number; attempts: number; within: number }; // login block-for (seconds)
  minPasswordLength?: number; // security passwords min-length
  noIpClassless?: boolean; // "no ip classless": classful route lookup (default route not used for unknown subnets of a known major network)
}

export interface HostConfig {
  dhcp: boolean;
  gateway?: string;
  dns?: string;
  ipv6?: string; // static "2001:DB8:1::10/64"
  ipv6Mode?: 'off' | 'static' | 'auto'; // auto = SLAAC
  ipv6Gateway?: string;
  apipa?: boolean;
}

export interface WirelessClientCfg {
  ssid?: string;
  password?: string;
}

export interface Ssid {
  ssid: string;
  security: 'open' | 'wpa2-psk';
  password?: string;
  vlan: number;
}

export interface ServerServices {
  dhcp: { enabled: boolean; pools: { name: string; gateway: string; dns: string; start: string; mask: string; max: number }[] };
  dns: { enabled: boolean; records: { name: string; type: 'A' | 'CNAME'; value: string }[] };
  http: { enabled: boolean; https: boolean; page: string };
  ftp: { enabled: boolean; users: { name: string; password: string }[] };
  tftp: { enabled: boolean; files: { name: string; content: string }[] };
  ntp: { enabled: boolean };
  syslog: { enabled: boolean; logs: string[] };
}

export interface FirewallRule {
  id: string;
  fromZone: string; // zone name or 'any'
  toZone: string;
  src: string; // CIDR or 'any'
  dst: string;
  proto: 'any' | 'icmp' | 'tcp' | 'udp';
  port?: number;
  action: 'permit' | 'deny';
  hits: number;
}

export interface FirewallCfg {
  rules: FirewallRule[];
}

export interface WRouterCfg {
  wanMode: 'static' | 'dhcp';
  wanIp?: string;
  wanMask?: string;
  wanGateway?: string;
  lanIp: string;
  lanMask: string;
  dhcpEnabled: boolean;
  dhcpStart: string;
  dhcpMax: number;
  dns?: string;
}

export interface PublicHost {
  ip: string;
  name: string;
  services: ('dns' | 'http' | 'icmp')[];
}

export interface ArpEntry {
  ip: string;
  mac: string;
  iface: string;
}

export interface MacEntry {
  vlan: number;
  mac: string;
  port: string;
}

export interface NatEntry {
  proto: string;
  insideLocal: string;
  insideGlobal: string;
  outsideLocal: string;
  outsideGlobal: string;
  static?: boolean;
}

export interface DhcpLease {
  ip: string;
  mac: string;
  pool: string;
  clientId: string;
}

export interface Runtime {
  arp: ArpEntry[];
  mac: MacEntry[];
  nat: NatEntry[];
  leases: DhcpLease[];
  snoopBindings: { mac: string; ip: string; vlan: number; port: string }[];
  log: string[];
  natPortCounter: number;
  nd?: ArpEntry[]; // IPv6 neighbour cache (NDP)
}

export interface StartupSnapshot {
  name: string;
  ios: IosConfig;
  ifaces: Iface[];
}

export interface Device {
  id: string;
  type: DeviceType;
  name: string; // hostname / display name
  model: string;
  x: number;
  y: number;
  interfaces: Iface[];
  ios?: IosConfig;
  startup?: StartupSnapshot | null;
  host?: HostConfig;
  wifi?: WirelessClientCfg; // wireless client NIC settings
  ssids?: Ssid[]; // access point / wireless router SSIDs
  apNativeVlan?: number;
  services?: ServerServices;
  firewall?: FirewallCfg;
  wrouter?: WRouterCfg;
  publicHosts?: PublicHost[];
  runtime: Runtime;
  notes?: string;
  hw?: import('./hardware').HwState; // routers/switches: model, installed modules, power
}

export interface LinkEnd {
  device: string;
  iface: string;
}

export interface Link {
  id: string;
  a: LinkEnd;
  b: LinkEnd;
  cable: CableType;
  dce?: string; // serial DCE/DTE cables: device id at the DCE end
  derived?: boolean; // wireless associations are derived, not stored
  lab?: { a?: { dx: number; dy: number }; b?: { dx: number; dy: number } }; // port labels moved by hand (canvas units from their automatic place)
}

export interface CanvasNote {
  id: string;
  x: number;
  y: number;
  text: string;
}

export interface Topology {
  devices: Record<string, Device>;
  links: Link[];
  notes: CanvasNote[];
  rev: number; // bumped on every configuration change (cache key)
  counter: number; // id / mac counter
}

// ---------------------------------------------------------------------------
// Simulation results
// ---------------------------------------------------------------------------
export type Proto = 'icmp' | 'tcp' | 'udp' | 'ospf' | 'arp' | 'dhcp' | 'dns';

export interface Packet {
  src: string;
  dst: string;
  v6?: boolean;
  proto: 'icmp' | 'tcp' | 'udp' | 'ospf' | 'eigrp';
  icmpType?: 'echo' | 'echo-reply' | 'unreachable' | 'time-exceeded';
  sport?: number;
  dport?: number;
  ttl: number;
  app?: string; // DNS, HTTP, SSH...
  reply?: boolean; // reply direction (used by stateful firewall)
}

export interface SimStep {
  device: string;
  deviceName: string;
  linkId?: string;
  kind: 'l2' | 'l3' | 'arp' | 'nat' | 'acl' | 'fw' | 'deliver' | 'drop' | 'info' | 'ndp';
  text: string;
  inIface?: string;
  outIface?: string;
  srcIp?: string;
  dstIp?: string;
  srcMac?: string;
  dstMac?: string;
  proto?: string;
  vlan?: number;
  status: 'ok' | 'drop' | 'info';
  // PDU details for the simulation inspector
  ttl?: number;
  sport?: number;
  dport?: number;
  icmpType?: string;
  l4?: string; // icmp | tcp | udp | ospf | icmpv6 | arp | ndp
  app?: string;
  v6?: boolean;
}
