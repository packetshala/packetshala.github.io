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
  | 'internet'
  | 'hub'
  | 'ipphone'
  | 'smartphone'
  | 'tablet';

export type CableType = 'copper-straight' | 'copper-cross' | 'fiber' | 'fiber-sm' | 'fiber-mm' | 'serial' | 'serial-dce' | 'serial-dte' | 'console' | 'usb-console' | 'wireless';

export type IfaceKind = 'eth' | 'serial' | 'wireless' | 'vlan' | 'loopback' | 'subif' | 'portchannel' | 'tunnel';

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
  dhcpClient?: boolean; // router "ip address dhcp": address from a DHCP server
  lease?: { server: string; gateway?: string; dns?: string; domain?: string }; // details of that lease
  // --- layer 2 (switch ports) ---
  switchport?: boolean; // true = L2 port
  swMode?: SwMode;
  accessVlan?: number;
  extra?: string[]; // interface lines that are only stored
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
  stpGuard?: 'root' | 'loop'; // "spanning-tree guard root|loop"
  bpdufilter?: boolean;
  channelGroup?: { id: number; mode: ChannelMode };
  dhcpSnoopTrust?: boolean;
  arpInspTrust?: boolean;
  stormControl?: { broadcast?: string; multicast?: string; unicast?: string; shutdown?: boolean; trap?: boolean };
  raGuard?: string; // "ipv6 nd raguard": name of the attached policy ("default" = no policy, device-role host)
  powerInline?: 'auto' | 'never' | 'static'; // PoE (default auto on PoE ports)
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
  ospfNetwork?: 'broadcast' | 'point-to-point'; // "ip ospf network ..."
  ospfAuth?: 'simple' | 'md5' | 'null'; // "ip ospf authentication [message-digest|null]"
  ospfKey?: string; // "ip ospf authentication-key"
  ospfMd5?: { id: number; key: string }[]; // "ip ospf message-digest-key N md5 KEY"
  eigrpSummary?: { asn: number; ip: string; mask: string }[]; // "ip summary-address eigrp AS NET MASK"
  // --- GRE / IPsec tunnel interface ---
  tunSource?: string; // interface name or address
  tunDest?: string;
  tunMode?: 'gre' | 'ipsec';
  tunKey?: number;
  tunKeepalive?: [number, number];
  tunProtect?: string; // "tunnel protection ipsec profile NAME"
  cryptoMap?: string; // "crypto map NAME"
  // --- IPv6 services ---
  acl6In?: string; // "ipv6 traffic-filter NAME in"
  acl6Out?: string;
  dhcp6Server?: string; // "ipv6 dhcp server POOL"
  dhcp6Relay?: string; // "ipv6 dhcp relay destination ADDRESS"
  ndManaged?: boolean; // "ipv6 nd managed-config-flag" (M flag: address from DHCPv6)
  ndOther?: boolean; // "ipv6 nd other-config-flag" (O flag: DNS from DHCPv6)
  ndNoAuto?: boolean; // "ipv6 nd prefix default no-autoconfig": hosts do not build a SLAAC address
  clockRate?: number;
  encap?: 'hdlc' | 'ppp'; // serial encapsulation (default HDLC)
  pppAuth?: ('chap' | 'pap')[];
  papSent?: { user: string; password: string };
  cdp?: boolean; // per-interface cdp enable (default true)
  bandwidthSet?: boolean;
  standby?: FhrpGroup[]; // HSRP
  standbyVersion?: 1 | 2; // "standby version 2"
  vrrp?: FhrpGroup[]; // VRRP (preempt is on by default)
  ipMtu?: number; // "ip mtu" (default 1500)
  speedSetting?: string; // auto | 10 | 100 | 1000
  duplexSetting?: string; // auto | half | full
  // --- firewall / wireless router zone information ---
  zone?: string;
  securityLevel?: number;
}

/** one HSRP or VRRP group of an interface */
export interface FhrpGroup {
  group: number;
  ip: string;
  priority: number;
  preempt: boolean;
  track?: { obj?: number; iface?: string; dec: number }[]; // object or interface tracking: priority minus dec while it is down
  timers?: [number, number]; // hello / hold (HSRP), advertise / - (VRRP)
  auth?: string; // both routers need the same string or key
}

export interface LineCfg {
  password?: string;
  login: 'none' | 'login' | 'local';
  transport: 'all' | 'ssh' | 'telnet' | 'none';
  accessClass?: string;
  accessClass6?: string; // "ipv6 access-class"
  execTimeout?: string;
  aaaList?: string; // "login authentication <list>" (AAA)
}

export interface AaaServer {
  name: string; // "radius server <name>", or the address for the old "radius-server host" form
  kind: 'radius' | 'tacacs+';
  ip?: string;
  key?: string;
  port?: number; // RADIUS authentication port (1645 / 1812) or TACACS+ port (49)
  acctPort?: number;
  old?: boolean; // written with the old one-line command
}
export interface AaaConfig {
  servers: AaaServer[];
  groups: { name: string; kind: 'radius' | 'tacacs+'; servers: string[] }[];
  login: Record<string, string[]>; // method lists: "group radius", "group tacacs+", "group NAME", "local", "enable", "line", "none"
  enable?: string[];
  exec?: string[]; // "aaa authorization exec default ...": who decides the privilege level
  acct?: string[]; // "aaa accounting exec default start-stop ..."
  radiusKey?: string; // global "radius-server key"
  tacacsKey?: string;
  radiusSource?: string; // "ip radius source-interface"
  tacacsSource?: string;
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
  redist?: Redist[];
  defaultMetric?: number;
  distance?: number;
}

export interface EigrpProcess {
  asn: number;
  routerId?: string;
  networks: { ip: string; wildcard?: string }[];
  passive: string[];
  passiveDefault?: boolean;
  autoSummary?: boolean;
  variance?: number;
  redist?: Redist[];
  defaultMetric?: EigrpSeed;
  distance?: [number, number]; // internal, external
}

/** seed metric of a route that is redistributed into EIGRP: bandwidth kbps, delay (tens of usec), reliability, load, MTU */
export type EigrpSeed = [number, number, number, number, number];
export type RouteSource = 'static' | 'connected' | 'ospf' | 'eigrp' | 'rip' | 'bgp';
/** one "redistribute ..." line of a routing process */
export interface Redist {
  from: RouteSource;
  id?: number; // process ID (OSPF) or AS number (EIGRP, BGP)
  metric?: number;
  seed?: EigrpSeed; // into EIGRP
  metricType?: 1 | 2; // into OSPF
  subnets?: boolean; // into OSPF: without it only classful networks are taken
  map?: string; // route-map
  tag?: number;
}

export interface PrefixListEntry {
  seq: number;
  action: 'permit' | 'deny';
  ip: string;
  mask: string;
  ge?: number;
  le?: number;
}
export interface RouteMapEntry {
  seq: number;
  action: 'permit' | 'deny';
  acls?: string[]; // match ip address N
  lists?: string[]; // match ip address prefix-list NAME
  tags?: number[]; // match tag N
  setMetric?: number;
  setTag?: number;
  setType?: 1 | 2;
}

export interface BgpNeighbor {
  ip: string;
  remoteAs?: number;
  desc?: string;
  updateSource?: string; // interface name
  multihop?: number; // "ebgp-multihop [N]"
  nextHopSelf?: boolean;
  shutdown?: boolean;
  password?: string;
  defaultOriginate?: boolean;
  rrClient?: boolean;
  weight?: number;
}
export interface BgpProcess {
  asn: number;
  routerId?: string;
  neighbors: BgpNeighbor[];
  networks: { ip: string; mask: string }[];
  redist?: Redist[];
  localPref?: number; // "bgp default local-preference"
  defaultInfo?: boolean; // "default-information originate"
}

export interface OspfArea {
  id: number;
  type?: 'stub' | 'nssa';
  noSummary?: boolean; // totally stubby
  defaultCost?: number;
  nssaDefault?: boolean; // "area N nssa default-information-originate"
  auth?: 'simple' | 'md5';
  ranges?: { ip: string; mask: string; notAdvertise?: boolean; cost?: number }[];
  vlinks?: { rid: string; auth?: string; key?: string }[];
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
  defaultOriginateMetric?: number;
  defaultOriginateType?: 1 | 2;
  refBw?: number; // Mbps
  areas?: OspfArea[];
  redist?: Redist[];
  defaultMetric?: number;
  distance?: { intra?: number; inter?: number; ext?: number };
  summaries?: { ip: string; mask: string; notAdvertise?: boolean }[]; // "summary-address" (external routes)
  maxPaths?: number;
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
  tftp?: string; // option 150: call manager of the IP phones
}

export interface NatConfig {
  statics: { local: string; global: string; proto?: 'tcp' | 'udp'; lport?: number; gport?: number; iface?: string }[]; // with proto: port forwarding, iface: the address of that interface
  dynamics: { acl: string; pool?: string; iface?: string; overload: boolean }[];
  pools: Record<string, { start: string; end: string; mask: string }>;
}

export interface IsakmpPolicy {
  prio: number;
  enc: string; // des | 3des | aes | aes 192 | aes 256
  hash: string; // sha | md5 | sha256 | sha384 | sha512
  auth: string; // rsa-sig | pre-share
  group: number;
  lifetime?: number;
}
export interface CryptoMapEntry {
  name: string;
  seq: number;
  peer?: string;
  sets?: string[]; // transform sets
  acl?: string;
  pfs?: string;
  desc?: string;
}
/** IPsec site-to-site VPN configuration */
export interface CryptoConfig {
  policies: IsakmpPolicy[];
  keys: { key: string; ip: string; mask?: string }[];
  sets: { name: string; transforms: string[]; mode?: 'tunnel' | 'transport' }[];
  maps: CryptoMapEntry[];
  profiles: { name: string; sets: string[]; pfs?: string }[];
}

/** IPv6 access list ("ipv6 access-list NAME") */
export interface Acl6Entry {
  seq: number;
  action: 'permit' | 'deny';
  proto: string; // ipv6 | tcp | udp | icmp
  src: string; // "any", "2001:DB8:1::/64" or "2001:DB8:1::10/128"
  srcPortOp?: string;
  srcPort?: number[];
  dst: string;
  dstPortOp?: string;
  dstPort?: number[];
  icmpType?: string;
  established?: boolean;
  log?: boolean;
  remark?: string;
  hits: number;
}
export interface Dhcp6Pool {
  name: string;
  prefix?: string; // "2001:DB8:1::/64"
  dns?: string[];
  domain?: string;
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
  bgp?: BgpProcess;
  prefixLists?: Record<string, PrefixListEntry[]>;
  routeMaps?: Record<string, RouteMapEntry[]>;
  crypto?: CryptoConfig;
  acl6?: Record<string, Acl6Entry[]>;
  dhcp6Pools?: Dhcp6Pool[];
  aaaNewModel: boolean;
  aaa?: AaaConfig;
  tracks?: { id: number; iface: string; what: 'line-protocol' | 'ip routing' }[]; // "track <n> interface <if> line-protocol"
  raGuardPolicies?: Record<string, { role: 'host' | 'router' | 'switch' | 'monitor'; trusted?: boolean }>;
  scpServer?: boolean; // "ip scp server enable"
  ftpUser?: string;
  ftpPass?: string;
  vtpMode?: string;
  vtpDomain?: string;
  vtpRev?: number; // VTP configuration revision
  extraLines: string[];
  tel?: TelCfg; // accepted-but-not-simulated global commands (shown in running-config)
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
  tftp?: string; // IP phone: call manager address from DHCP option 150
  vlan?: number; // IP phone: voice VLAN in which it got its address (0 = untagged)
  os?: 'windows' | 'linux' | 'macos'; // command prompt style (default Windows)
}

export type DnsType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'NS' | 'PTR' | 'TXT';
export interface FileEntry {
  name: string;
  content: string;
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
  dhcp: { enabled: boolean; pools: { name: string; gateway: string; dns: string; start: string; mask: string; max: number; tftp?: string }[] };
  dns: { enabled: boolean; records: { name: string; type: DnsType; value: string }[] };
  http: { enabled: boolean; https: boolean; page: string };
  ftp: { enabled: boolean; users: { name: string; password: string }[]; files?: FileEntry[] };
  tftp: { enabled: boolean; files: FileEntry[] };
  ntp: { enabled: boolean };
  syslog: { enabled: boolean; logs: string[] };
  // added later: missing in old project files
  ssh?: { enabled: boolean; users: { name: string; password: string }[]; files: FileEntry[] }; // SSH server: SCP and SFTP file copy
  aaa?: {
    enabled: boolean;
    clients: { name: string; ip: string; key: string; type: 'radius' | 'tacacs+' }[];
    users: { name: string; password: string }[];
    log?: string[];
  };
  mail?: MailService; // e-mail: SMTP (TCP 25) and POP3 (TCP 110)
}

export interface MailMsg {
  from: string;
  to: string;
  subject: string;
  body: string;
}
export interface MailService {
  enabled: boolean;
  domain: string;
  users: { name: string; password: string }[];
  boxes: Record<string, MailMsg[]>; // user name -> messages that wait on the server
}
/** e-mail program of a PC, laptop, phone or tablet */
export interface MailClient {
  name: string;
  email: string;
  incoming: string; // POP3 server
  outgoing: string; // SMTP server
  user: string;
  password: string;
  inbox: MailMsg[];
  sent: MailMsg[];
}

/** voice on a router: telephony-service (Call Manager Express), phones and dial peers */
export interface TelCfg {
  on?: boolean;
  maxPhones: number;
  maxDn: number;
  source?: string; // ip source-address
  port?: number;
  auto?: [number, number]; // auto assign <first> to <last>
  msg?: string;
  dns: { id: number; number?: string; name?: string; dual?: boolean }[];
  phones: { id: number; mac?: string; type?: string; buttons: [number, number][] }[];
  peers: { id: number; pattern?: string; target?: string }[];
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
  ctr?: Record<string, IfCounters>; // frames of simulated traffic per interface
  aaa?: Record<string, { req: number; ok: number; no: number; to: number }>; // AAA requests per server
  sa?: IpsecSa[]; // IPsec security associations that carried traffic
  call?: { with: string; num: string; name?: string; state: 'calling' | 'ringing' | 'talking'; audio?: string }; // IP phone
}

export interface IpsecSa {
  peer: string;
  local: string;
  iface: string;
  map: string; // crypto map name, or the tunnel interface
  id: string; // protected flow (ACL line) or "gre"
  srcNet: string;
  dstNet: string;
  sent: number;
  recv: number;
}

export interface IfCounters {
  in: number;
  out: number;
  crc: number; // input errors (CRC / FCS)
  late: number; // late collisions
  coll: number;
  lost: number; // frames lost on the cable
  pi?: number; // frames since the last damaged one, in and out
  po?: number;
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
  mail?: MailClient;
  firewall?: FirewallCfg;
  wrouter?: WRouterCfg;
  publicHosts?: PublicHost[];
  runtime: Runtime;
  notes?: string;
  hw?: import('./hardware').HwState; // routers/switches: model, installed modules, power
  poePowered?: boolean; // access point / camera / phone: no power adapter, the switch must supply PoE
  flash?: FileEntry[]; // files copied to flash: (besides the software image)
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
  len?: number; // cable length in metres (undefined = short enough)
  fault?: CableFault; // a physical problem to find
}

export type CableFault = 'broken' | 'damaged' | 'dirty' | 'miswired';

export interface CanvasNote {
  id: string;
  x: number;
  y: number;
  text: string;
}

/** a drawing on the canvas, behind the devices */
export interface Shape {
  id: string;
  kind: 'rect' | 'ellipse' | 'line';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  text?: string; // title of an area
  fill?: boolean;
  dash?: boolean;
  up?: boolean; // line from the lower left to the upper right corner
}

export interface Topology {
  devices: Record<string, Device>;
  links: Link[];
  notes: CanvasNote[];
  shapes?: Shape[];
  rev: number; // bumped on every configuration change (cache key)
  counter: number; // id / mac counter
  mission?: boolean; // a lab, ticket or exam: "show interfaces" does not name the fault
}

// ---------------------------------------------------------------------------
// Simulation results
// ---------------------------------------------------------------------------
export type Proto = 'icmp' | 'tcp' | 'udp' | 'ospf' | 'arp' | 'dhcp' | 'dns';

export interface Packet {
  src: string;
  dst: string;
  v6?: boolean;
  proto: 'icmp' | 'tcp' | 'udp' | 'ospf' | 'eigrp' | 'gre' | 'esp';
  icmpType?: 'echo' | 'echo-reply' | 'unreachable' | 'time-exceeded' | 'nd-ns' | 'nd-na';
  sport?: number;
  dport?: number;
  ttl: number;
  app?: string; // DNS, HTTP, SSH...
  flags?: string; // TCP flags: "SYN", "SYN, ACK", "RST, ACK"
  reply?: boolean; // reply direction (used by stateful firewall)
  size?: number; // bytes of the IP packet (extended ping); undefined = small
  df?: boolean; // don't fragment
  inner?: Packet; // the packet inside a GRE or ESP packet
  about?: Pick<Packet, 'proto' | 'src' | 'sport'>; // an ICMP error carries the first bytes of the packet it is about
  key?: number; // GRE tunnel key
}

/** a frame on one cable: from and to are device ids */
export interface SimWire {
  linkId: string;
  from: string;
  to: string;
  tag?: number; // 802.1Q tag on this cable
}

/** one message of a test (echo request, ARP question, TCP SYN ...): all its steps share this object */
export interface SimMsg {
  id: number;
  title: string;
  proto: string; // ARP, ICMP, TCP, DNS, HTTP, DHCP ... (colour and filter in the packet flow)
  from: string; // names of the devices
  to: string;
  note?: string; // what is inside: "www.shala.local?", "GET /"
}

export interface SimStep {
  device: string;
  deviceName: string;
  linkId?: string; // the frame leaves over this cable
  to?: string; // device at the other end of that cable
  tag?: number; // 802.1Q tag the frame carries on that cable (undefined = untagged)
  wires?: SimWire[]; // a flooded frame: all the cables it leaves over in this step
  others?: { device: string; why: string; bad?: boolean }[]; // devices that also get it and throw it away
  msg?: SimMsg;
  kind: 'l2' | 'l3' | 'arp' | 'nat' | 'acl' | 'fw' | 'deliver' | 'drop' | 'info' | 'ndp' | 'vpn';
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
  op?: string; // ARP: request or reply; DHCP: DISCOVER, OFFER, REQUEST, ACK
  flags?: string; // TCP flags
  enc?: 'hdlc' | 'ppp' | 'wifi'; // frame type of the cable when it is not Ethernet
  size?: number;
  df?: boolean;
  inner?: { what: string; srcIp: string; dstIp: string }; // the packet inside a GRE or ESP packet
}
