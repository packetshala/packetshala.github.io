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
  | 'wlc'
  | 'dslmodem'
  | 'cablemodem'
  | 'celltower'
  | 'cloud'
  | 'internet'
  | 'hub'
  | 'repeater'
  | 'bridge'
  | 'sniffer'
  | 'splitter'
  | 'tv'
  | 'analogphone'
  | 'homevoip'
  | 'homegateway'
  | 'controller'
  | 'thing'
  | 'mcu'
  | 'sbc'
  | 'ipphone'
  | 'smartphone'
  | 'tablet';

export type CableType = 'copper-straight' | 'copper-cross' | 'fiber' | 'fiber-sm' | 'fiber-mm' | 'serial' | 'serial-dce' | 'serial-dte' | 'console' | 'usb-console' | 'wireless' | 'phone' | 'coax' | 'octal' | 'iot';

export type IfaceKind = 'eth' | 'serial' | 'wireless' | 'vlan' | 'loopback' | 'subif' | 'portchannel' | 'tunnel' | 'modem' | 'coax' | 'async' | 'dialer' | 'pin';

export type SwMode = 'access' | 'trunk' | 'dynamic auto' | 'dynamic desirable';
export type ChannelMode = 'on' | 'active' | 'passive' | 'desirable' | 'auto';

export type ErrCause = 'bpduguard' | 'psecure-violation' | 'udld' | 'arp-inspection' | 'dhcp-rate-limit' | 'storm-control' | 'link-flap' | 'channel-misconfig' | 'security-violation';

export interface PortSecurity {
  enabled: boolean;
  max: number;
  violation: 'shutdown' | 'restrict' | 'protect';
  sticky: boolean;
  macs: string[]; // static + sticky secure MACs (part of config)
  learned: string[]; // dynamically learned secure MACs (runtime)
  violations: number;
  aging?: { time?: number; type?: 'absolute' | 'inactivity'; static?: boolean };
  last?: string; // MAC address that caused the last violation
  at?: Record<string, number>; // network time of a learned address (its first or its last frame)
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
  ipv6AutoDef?: boolean; // "ipv6 address autoconfig default": also the default route
  ipv6Dhcp?: boolean; // "ipv6 address dhcp"
  ipv6Gp?: string[]; // "ipv6 address NAME ::1:0:0:0:1/64": the rest of an address whose start is a general prefix
  dhcp6Pd?: string; // "ipv6 dhcp client pd NAME"
  ipv6Mtu?: number;
  rip6?: Record<string, { on?: boolean; def?: 'originate' | 'only'; offset?: number; sums?: string[] }>; // "ipv6 rip NAME ..."
  eigrp6?: number; // "ipv6 eigrp AS"
  eigrp6Summary?: { asn: number; prefix: string; ad?: number }[];
  eigrp6Hello?: Record<number, number>;
  eigrp6Hold?: Record<number, number>;
  ospf6?: { pid: number; area: number; inst?: number }; // "ipv6 ospf <pid> area <a>"
  ospf6Network?: 'broadcast' | 'point-to-point';
  ospf6MtuIgnore?: boolean;
  ospf6Cost?: number;
  ospf6Priority?: number;
  ospf6Hello?: number;
  ospf6Dead?: number;
  eigrpHelloSet?: boolean;
  delay?: number; // interface delay in tens of microseconds ("delay" command, EIGRP metric)
  dhcpClient?: boolean; // router "ip address dhcp": address from a DHCP server
  lease?: { server: string; gateway?: string; dns?: string; domain?: string; end?: number; secs?: number }; // details of that lease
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
  errWhy?: ErrCause; // reason of the err-disabled state
  errAt?: number; // network time
  portfast?: boolean;
  bpduguard?: boolean;
  stpCost?: number;
  stpPortPriority?: number;
  stpGuard?: 'root' | 'loop'; // "spanning-tree guard root|loop"
  bpdufilter?: boolean;
  stpVlan?: Record<number, { cost?: number; prio?: number }>; // "spanning-tree vlan 10 cost 5"
  stpMst?: Record<number, { cost?: number; prio?: number }>; // "spanning-tree mst 1 cost 5"
  flowIn?: boolean; // "ip flow ingress"
  flowOut?: boolean;
  qosIn?: string; // "service-policy input"
  qosOut?: string;
  fairQueue?: [number, number, number]; // "fair-queue": threshold, dynamic queues, reservable queues
  prioGroup?: number; // "priority-group"
  custList?: number; // "custom-queue-list"
  stpLink?: 'point-to-point' | 'shared'; // "spanning-tree link-type"
  portfastTrunk?: boolean; // "spanning-tree portfast trunk"
  noPortfast?: boolean; // "spanning-tree portfast disable" (against the global default)
  noBpduguard?: boolean; // "spanning-tree bpduguard disable"
  protectedPort?: boolean; // "switchport protected"
  blockUnknown?: ('unicast' | 'multicast')[]; // "switchport block unicast"
  dhcpRate?: number; // "ip dhcp snooping limit rate"
  arpRate?: number; // "ip arp inspection limit rate" (0 = none)
  verifySource?: 'ip' | 'ip-mac'; // "ip verify source [port-security]"
  udld?: 'enable' | 'aggressive';
  mlsTrust?: 'cos' | 'dscp' | 'phone'; // "mls qos trust ..."
  mlsCos?: number;
  aclMac?: string; // "mac access-group"
  chanProto?: 'lacp' | 'pagp';
  lacpPrio?: number;
  noMdix?: boolean; // "no mdix auto"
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
  secondary?: { ip: string; mask: string }[]; // "ip address A M secondary"
  bia?: string; // burned-in address, when "mac-address" has changed the MAC address
  ifMtu?: number; // "mtu"
  arpTimeout?: number; // seconds
  noProxyArp?: boolean;
  noSplitHorizon?: boolean;
  noUnreach?: boolean; // "no ip unreachables"
  noRedirects?: boolean;
  directedBroadcast?: boolean;
  noLldpTx?: boolean;
  noLldpRx?: boolean;
  keepaliveSec?: number; // serial and Ethernet keepalive (0 = "no keepalive")
  holdQueue?: { in?: number; out?: number };
  loadInterval?: number;
  noLinkLog?: boolean; // "no logging event link-status"
  since?: number; // network time of the last change of the line protocol
  aclIn?: string;
  aclOut?: string;
  nat?: 'inside' | 'outside';
  natpt?: boolean; // "ipv6 nat"
  natptPrefix?: { prefix: string; mapped?: boolean; acl?: string }; // "ipv6 nat prefix P/96 [v4-mapped [ACL]]"
  ospfIf?: { pid: number; area: number }; // "ip ospf 1 area 0"
  ospfMtuIgnore?: boolean;
  ospfRetrans?: number;
  ospfDelay?: number;
  eigrpHello?: Record<number, number>; // AS -> seconds
  eigrpHold?: Record<number, number>;
  ripSend?: (1 | 2)[]; // "ip rip send version 2"
  ripRecv?: (1 | 2)[];
  urpf?: 'rx' | 'any'; // "ip verify unicast source reachable-via rx"
  ospfCost?: number;
  ospfPriority?: number;
  ospfHello?: number;
  ospfDead?: number;
  ospfNetwork?: 'broadcast' | 'point-to-point' | 'non-broadcast' | 'point-to-multipoint'; // "ip ospf network ..."
  ospfAuth?: 'simple' | 'md5' | 'null'; // "ip ospf authentication [message-digest|null]"
  ospfKey?: string; // "ip ospf authentication-key"
  ospfMd5?: { id: number; key: string }[]; // "ip ospf message-digest-key N md5 KEY"
  eigrpSummary?: { asn: number; ip: string; mask: string }[]; // "ip summary-address eigrp AS NET MASK"
  // --- GRE / IPsec tunnel interface ---
  tunSource?: string; // interface name or address
  tunDest?: string;
  tunMode?: 'gre' | 'ipsec' | 'ipv6ip' | '6to4' | 'isatap';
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
  ndSuppress?: boolean; // "ipv6 nd ra suppress"
  ndNoAuto?: boolean; // "ipv6 nd prefix default no-autoconfig": hosts do not build a SLAAC address
  clockRate?: number;
  encap?: 'hdlc' | 'ppp' | 'frame-relay'; // serial encapsulation (default HDLC)
  // Frame Relay
  frLmi?: 'cisco' | 'ansi' | 'q933a'; // "frame-relay lmi-type"
  frType?: 'point-to-point' | 'multipoint'; // of a sub-interface
  frDlcis?: number[]; // "frame-relay interface-dlci"
  frMaps?: { ip: string; dlci: number; broadcast?: boolean; ietf?: boolean }[];
  frNoInverse?: boolean; // "no frame-relay inverse-arp"
  frIetf?: boolean;
  // PPP over Ethernet, dial-up
  pppoeServer?: string; // "pppoe enable group NAME"
  pppoeClient?: number; // "pppoe-client dial-pool-number"
  dialerPool?: number; // "dialer pool"
  dialerGroup?: number;
  negotiated?: boolean; // "ip address negotiated"
  unnumbered?: string;
  peerPool?: string; // "peer default ip address": address, or name of a pool
  chapHost?: string;
  chapPass?: string;
  pppAuth?: ('chap' | 'pap')[];
  pppList?: string; // method list of "ppp authentication chap LIST"
  papSent?: { user: string; password: string };
  cdp?: boolean; // per-interface cdp enable (default true)
  bandwidthSet?: boolean;
  standby?: FhrpGroup[]; // HSRP
  standbyVersion?: 1 | 2; // "standby version 2"
  policyMap?: string; // "ip policy route-map NAME"
  vrf?: string; // "ip vrf forwarding NAME"
  eigrpAuth?: Record<number, { md5?: boolean; chain?: string }>; // "ip authentication mode eigrp AS md5", "ip authentication key-chain eigrp AS NAME"
  eigrp6Auth?: Record<number, { md5?: boolean; chain?: string }>;
  ripAuth?: { md5?: boolean; chain?: string }; // "ip rip authentication ..."
  glbp?: FhrpGroup[];
  vrrp?: FhrpGroup[]; // VRRP (preempt is on by default)
  ipMtu?: number; // "ip mtu" (default 1500)
  speedSetting?: string; // auto | 10 | 100 | 1000
  duplexSetting?: string; // auto | half | full
  // --- firewall / wireless router zone information ---
  zone?: string;
  securityLevel?: number;
  asaSetroute?: boolean; // "ip address dhcp setroute"
  zsec?: string; // "zone-member security NAME" (router)
  inspectIn?: string; // "ip inspect NAME in" (CBAC)
  inspectOut?: string;
  ipsIn?: string; // "ip ips NAME in"
  ipsOut?: string;
  dot1x?: { control?: 'auto' | 'force-authorized' | 'force-unauthorized'; pae?: boolean; guest?: number; authFail?: number };
}

/** one HSRP or VRRP group of an interface */
export interface FhrpGroup {
  group: number;
  ip: string;
  priority: number;
  preempt: boolean;
  track?: { obj?: number; iface?: string; dec: number }[]; // object or interface tracking: priority minus dec while it is down
  ip6?: string; // HSRP version 2: "standby N ipv6 autoconfig" (= 'auto'), or a link-local address
  name?: string;
  balance?: 'round-robin' | 'weighted' | 'host-dependent' | 'none'; // GLBP
  weight?: { max?: number; lower?: number; upper?: number; track?: { obj: number; dec: number }[] }; // GLBP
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
  privilege?: number; // "privilege level N": level right after the login
  transportOut?: 'all' | 'ssh' | 'telnet' | 'none';
  accessClassOut?: string;
  sync?: boolean; // "logging synchronous"
  history?: number;
  sessionLimit?: number;
  noExec?: boolean; // "no exec"
  noMotd?: boolean; // "no motd-banner"
  port?: { speed?: number; data?: number; parity?: string; stop?: string; flow?: string }; // console settings
  extra?: string[]; // lines that are only stored
}

export interface AaaServer {
  name: string; // "radius server <name>", or the address for the old "radius-server host" form
  kind: 'radius' | 'tacacs+';
  ip?: string;
  key?: string;
  port?: number; // RADIUS authentication port (1645 / 1812) or TACACS+ port (49)
  acctPort?: number;
  old?: boolean; // written with the old one-line command
  extra?: string[];
}
export interface AaaConfig {
  servers: AaaServer[];
  groups: { name: string; kind: 'radius' | 'tacacs+'; servers: string[] }[];
  login: Record<string, string[]>; // method lists: "group radius", "group tacacs+", "group NAME", "local", "enable", "line", "none"
  enable?: string[];
  exec?: string[]; // "aaa authorization exec default ...": who decides the privilege level
  acct?: string[]; // "aaa accounting exec default start-stop ..."
  dot1x?: string[]; // "aaa authentication dot1x default ..."
  ppp?: Record<string, string[]>; // "aaa authentication ppp ..."
  maxFail?: number; // "aaa local authentication attempts max-fail N"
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
  name?: string;
  permanent?: boolean; // stays in the table when the interface goes down
  vrf?: string;
  track?: number; // object of "ip sla" / "track"
  tag?: number;
}

/** "logging ..." commands; a number is the lowest severity (0 emergencies ... 7 debugging), false = switched off */
export interface LogCfg {
  off?: boolean; // "no logging on"
  console?: number | false;
  monitor?: number | false;
  buffer?: number | false;
  size?: number;
  trap?: number | false;
  facility?: string;
  source?: string; // "logging source-interface"
  userinfo?: boolean;
}
/** "privilege exec level 5 show running-config" */
export interface PrivRule {
  mode: string; // exec, configure, interface, line, router
  level: number;
  cmd: string;
  all?: boolean;
}
/** role based CLI: "parser view NAME" */
export interface ParserView {
  name: string;
  secret?: string;
  superview?: boolean;
  cmds: { mode: string; how: 'include' | 'exclude' | 'include-exclusive'; all?: boolean; cmd: string }[];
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
  defaultOriginateMetric?: number;
  defaultOriginateType?: 1 | 2;
  areas?: OspfArea[]; // ranges: ip = prefix, mask = its length
  redist?: Redist[];
  defaultMetric?: number;
  distance?: { intra?: number; inter?: number; ext?: number };
  summaries?: { ip: string; mask: string; notAdvertise?: boolean }[]; // "summary-prefix"
  maxPaths?: number;
  refBw?: number; // Mbps
  noLog?: boolean;
  logDetail?: boolean;
  shutdown?: boolean;
}

/** "ipv6 router rip NAME" */
export interface Rip6Process {
  name: string;
  redist?: Redist[];
  defaultMetric?: number;
  distance?: number;
  maxPaths?: number;
  noSplit?: boolean; // "no split-horizon"
  poison?: boolean; // "poison-reverse"
}
/** "ipv6 router eigrp AS" */
export interface Eigrp6Process {
  asn: number;
  routerId?: string;
  passive: string[];
  passiveDefault?: boolean;
  shutdown?: boolean;
  weights?: [number, number, number, number, number];
  variance?: number;
  maxPaths?: number;
  stub?: string[];
  distance?: [number, number];
  redist?: Redist[];
  defaultMetric?: EigrpSeed;
  noLog?: boolean;
}

export interface RipProcess {
  version?: 1 | 2; // undefined = IOS default: send v1, receive v1 and v2
  networks: string[]; // classful network addresses
  dist?: DistList[];
  passive: string[];
  passiveDefault?: boolean;
  autoSummary?: boolean; // undefined = on (IOS default for RIP)
  defaultOriginate?: boolean;
  redist?: Redist[];
  defaultMetric?: number;
  distance?: number;
  maxPaths?: number;
  timers?: [number, number, number, number]; // update, invalid, hold down, flush
}

export interface EigrpProcess {
  asn: number;
  routerId?: string;
  networks: { ip: string; wildcard?: string }[];
  dist?: DistList[];
  passive: string[];
  passiveDefault?: boolean;
  autoSummary?: boolean;
  variance?: number;
  weights?: [number, number, number, number, number]; // K1..K5 ("metric weights 0 1 0 1 0 0")
  stub?: string[]; // "eigrp stub connected summary"
  maxPaths?: number;
  noLog?: boolean;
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
  name?: string; // name of a RIPng process
  own?: boolean; // "include-connected" (IPv6)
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
  length?: [number, number]; // "match length MIN MAX" (policy routing)
  setMetric?: number;
  setTag?: number;
  setType?: 1 | 2;
  // policy routing
  nextHops?: string[]; // "set ip next-hop A.B.C.D"
  verify?: { ip: string; seq: number; track: number }[]; // "set ip next-hop verify-availability A.B.C.D 1 track 1"
  defNextHops?: string[]; // "set ip default next-hop": only when there is no route
  setIface?: string; // "set interface"
  setDscp?: number; // "set ip dscp", "set ip precedence"
  hits?: { packets: number; bytes: number };
}
/** "key chain NAME": keys of the routing protocols */
export interface KeyChain {
  name: string;
  keys: { id: number; key?: string; extra?: string[] }[];
}
/** "ip sla N": a probe that runs again and again */
export interface SlaOp {
  id: number;
  type?: 'icmp-echo' | 'tcp-connect' | 'http' | 'dns' | 'udp-echo';
  dst?: string; // address, or the name of a DNS question
  port?: number;
  server?: string; // DNS server
  srcIp?: string;
  srcIf?: string;
  freq?: number; // seconds (60)
  timeout?: number; // ms (5000)
  threshold?: number;
  tag?: string;
  run?: { life?: number | 'forever'; pending?: boolean; at?: number }; // "ip sla schedule"
}
/** result of a probe */
export interface SlaResult {
  ok: boolean;
  ran: number; // network time of the last run
  n: number;
  good: number;
  bad: number;
  rtt?: number;
  why?: string;
}
/** "time-range NAME" */
export interface TimeRange {
  start?: number; // absolute, UTC of the device clock
  end?: number;
  startText?: string;
  endText?: string;
  periodic: { days: number[]; text: string; from: number; to: number; toDay?: number }[]; // minutes of the day; toDay: "periodic monday 8:00 to friday 17:00"
}
/** "ip vrf NAME": a routing table of its own */
export interface Vrf {
  name: string;
  rd?: string;
  desc?: string;
  old?: boolean; // written as "ip vrf", not "vrf definition"
  extra?: string[];
}
/** "distribute-list ..." of a routing protocol */
export interface DistList {
  acl?: string;
  prefix?: string; // prefix-list
  dir: 'in' | 'out';
  iface?: string;
}
export interface TrackObj {
  id: number;
  iface: string;
  what: 'line-protocol' | 'ip routing' | 'reachability' | 'state' | 'route' | 'and' | 'or';
  sla?: number;
  prefix?: string;
  mask?: string;
  objs?: { id: number; not?: boolean }[];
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
  extra?: string[];
}
export interface BgpProcess {
  asn: number;
  routerId?: string;
  neighbors: BgpNeighbor[];
  networks: { ip: string; mask: string }[];
  redist?: Redist[];
  localPref?: number; // "bgp default local-preference"
  extra?: string[];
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
  nbma?: string[]; // "neighbor A.B.C.D" for networks without broadcasts
  networks: OspfNetwork[];
  dist?: DistList[];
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
  noLog?: boolean; // "no log-adjacency-changes"
  extra?: string[]; // lines that are only stored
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
  icmpType?: string; // echo | echo-reply | host-unreachable ... or a number
  icmpCode?: number; // only with a number
  dscp?: number;
  prec?: number; // IP precedence
  tos?: number;
  established?: boolean;
  fragments?: boolean;
  log?: boolean;
  logInput?: boolean;
  timeRange?: string;
  off?: boolean; // outside of its time range at the moment
  remark?: string;
  hits: number;
}

export interface Acl {
  name: string;
  type: 'standard' | 'extended';
  numbered: boolean;
  entries: AclEntry[];
  asa?: boolean; // made from the ASA configuration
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
  gws?: string[]; // further default routers
  dnsMore?: string[]; // further DNS servers
  netbios?: string[];
  nodeType?: string;
  options?: string[]; // "option 43 ascii ..."
  boot?: string; // "bootfile"
  next?: string; // "next-server"
  leaseTime?: [number, number, number]; // days, hours, minutes
  leaseForever?: boolean;
  host?: { ip: string; mask: string }; // a pool for one client: fixed address
  clientId?: string; // "client-identifier 0100.d0ba.8e74.02"
  hw?: string; // "hardware-address"
}

export interface NatConfig {
  statics: { local: string; global: string; proto?: 'tcp' | 'udp'; lport?: number; gport?: number; iface?: string }[]; // with proto: port forwarding, iface: the address of that interface
  dynamics: { acl: string; pool?: string; iface?: string; overload: boolean }[];
  pools: Record<string, { start: string; end: string; mask: string }>;
  outStatics?: { global: string; local: string; proto?: 'tcp' | 'udp'; gport?: number; lport?: number; route?: boolean }[]; // "ip nat outside source static GLOBAL LOCAL [add-route]"
  outDynamics?: { acl: string; pool: string; route?: boolean }[]; // "ip nat outside source list ACL pool NAME"
}
/** NAT between IPv6 and IPv4 ("ipv6 nat ...", NAT-PT) */
export interface NatPtConfig {
  prefix?: string; // "ipv6 nat prefix 2001:DB8:1::/96": IPv4 hosts have IPv6 addresses in this network
  v6v4: { v6: string; v4: string }[]; // static: this IPv6 host has this IPv4 address
  v4v6: { v4: string; v6: string }[];
  dyn64: { acl: string; pool?: string; iface?: string; overload?: boolean }[];
  dyn46: { acl: string; pool: string }[];
  pools4: Record<string, { start: string; end: string; len: number }>;
  pools6: Record<string, { start: string; end: string; len: number }>;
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
  life?: number; // ASA: lifetime of the security association
  dyn?: string; // "ipsec-isakmp dynamic NAME"
  name: string;
  seq: number;
  peer?: string;
  sets?: string[]; // transform sets
  acl?: string;
  pfs?: string;
  desc?: string;
  extra?: string[];
}
/** IPsec site-to-site VPN configuration */
export interface CryptoConfig {
  policies: IsakmpPolicy[];
  keys: { key: string; ip: string; mask?: string }[];
  sets: { name: string; transforms: string[]; mode?: 'tunnel' | 'transport' }[];
  maps: CryptoMapEntry[];
  profiles: { name: string; sets: string[]; pfs?: string }[];
  // remote access (Easy VPN)
  groups?: { name: string; key?: string; pool?: string; acl?: string; dns?: string; domain?: string; mask?: string }[];
  dyn?: { name: string; seq: number; sets?: string[]; reverse?: boolean }[];
  mapOpts?: Record<string, { authen?: string; author?: string; respond?: boolean }>;
  extra?: string[]; // global lines that are only stored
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
  pdPool?: string; // "prefix-delegation pool NAME"
  pd?: { prefix: string; duid: string }[]; // "prefix-delegation PREFIX/LEN DUID"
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

/** one line of a class map: "match ip dscp ef", "match not protocol http" */
export interface ClassMatch {
  not?: boolean;
  by: 'acl' | 'any' | 'class' | 'cos' | 'dscp' | 'prec' | 'group' | 'if' | 'dmac' | 'smac' | 'proto';
  v: string; // list, class, interface, MAC address or protocol
  list?: number[]; // DSCP, precedence, CoS or group numbers
  ip?: boolean; // "match ip dscp": IPv4 only
  http?: { host?: string; url?: string; mime?: string };
}
export interface ClassMap {
  name: string;
  any?: boolean; // match-any
  desc?: string;
  match: ClassMatch[];
}
export interface QosShare {
  kbps?: number;
  percent?: number;
  remaining?: number; // percent of what is left
}
/** what a policer does with a packet: send, throw away, or send with another mark */
export interface PoliceAct {
  do: 'transmit' | 'drop' | 'dscp' | 'prec';
  v?: number;
}
export interface PolicyClass {
  name: string; // of the class map, or class-default
  bw?: QosShare; // "bandwidth"
  prio?: QosShare & { burst?: number }; // "priority": the low latency queue
  police?: { cir: number; bc: number; be?: number; conform: PoliceAct; exceed: PoliceAct; violate?: PoliceAct }; // bit/s, bytes
  shape?: number; // "shape average", bit/s
  limit?: number; // "queue-limit"
  wred?: 'dscp' | 'prec' | 'plain'; // "random-detect"
  wredTab?: Record<string, [number, number, number]>; // "dscp 46" -> thresholds and mark probability
  fair?: boolean;
  set?: { dscp?: number; prec?: number; cos?: number; group?: number };
  child?: string; // "service-policy" inside a class
}
export interface PolicyMap {
  name: string;
  desc?: string;
  classes: PolicyClass[];
}
/** a line of "priority-list" or "queue-list" */
export interface QueueRule {
  q: number; // priority: 0 high ... 3 low; custom: 0-16
  proto?: 'ip' | 'ipv6'; // undefined = "default"
  list?: number;
  tcp?: number;
  udp?: number;
}
export interface QueueList {
  rules: QueueRule[];
  bytes?: Record<number, number>; // custom queue -> byte count
  limits?: Record<number, number>; // queue -> packets
}
/** counters of one class on one interface */
export interface QosCount {
  n: number; // packets
  b: number; // bytes
  ok?: number; // the policer let them pass
  okB?: number;
  ex?: number; // too much
  exB?: number;
  vi?: number; // much too much
  viB?: number;
  mark?: number;
  drop?: number; // the queue was full
  tok?: number; // tokens in the bucket, bytes
  tok2?: number;
  t?: number;
}

/** traffic that runs all the time (traffic generator of a PC) */
export interface TrafficFlow {
  id: string;
  from: string; // device
  to: string; // address
  name?: string;
  proto: 'tcp' | 'udp';
  dport: number;
  dscp?: number;
  kbps: number; // TCP: at most
  size?: number; // bytes of the packets
  on?: boolean;
}

/** an MST region: the switches with the same name, revision and table */
export interface MstConfig {
  name?: string;
  rev?: number;
  map: Record<number, string>; // instance -> VLANs ("10,20-30")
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
  vlans: Record<number, { name: string; shutdown?: boolean; rspan?: boolean }>;
  stpMode: 'pvst' | 'rapid-pvst' | 'mst';
  mst?: MstConfig; // "spanning-tree mst configuration"
  mstPriority?: Record<number, number>; // instance -> priority
  mstTimers?: { hello?: number; fwd?: number; age?: number; hops?: number };
  flow?: { dests?: { ip: string; port: number }[]; version?: 1 | 5 | 9; source?: string; active?: number; inactive?: number; entries?: number; top?: { n?: number; sort?: 'bytes' | 'packets' } }; // NetFlow
  classMaps?: ClassMap[];
  policyMaps?: PolicyMap[];
  prioLists?: Record<number, QueueList>; // "priority-list"
  queueLists?: Record<number, QueueList>; // "queue-list"
  stpPriority: Record<number, number>;
  stpTimers?: Record<number, { hello?: number; fwd?: number; age?: number }>; // "spanning-tree vlan 1 forward-time 10"
  macAging?: number; // "mac address-table aging-time" (seconds, default 300)
  arpValidate?: string[]; // "ip arp inspection validate src-mac dst-mac ip"
  arpAcls?: Record<string, { action: 'permit' | 'deny'; ip: string; wild: string; mac: string; macWild: string }[]>; // "arp access-list"
  arpFilter?: Record<string, string>; // VLAN -> ARP access list
  srcBindings?: { mac: string; vlan: number; ip: string; port: string }[]; // "ip source binding"
  macStatics?: { mac: string; vlan: number; port?: string }[]; // without a port: "drop"
  macAcls?: Record<string, { action: 'permit' | 'deny'; src: string; srcWild: string; dst: string; dstWild: string; hits: number }[]>;
  dhcpPools: DhcpPool[];
  dhcpExcluded: { start: string; end: string }[];
  dhcpSnooping: boolean;
  dhcpSnoopingVlans: number[];
  arpInspectionVlans: number[];
  acls: Record<string, Acl>;
  nat: NatConfig;
  natpt?: NatPtConfig;
  hosts: Record<string, string>;
  nameServers: string[];
  ntpServers: string[];
  loggingHosts: string[];
  snmpCommunities: { name: string; mode: 'RO' | 'RW'; acl?: string; view?: string }[];
  cdpRun: boolean;
  lldpRun: boolean;
  ipv6Routing: boolean;
  ipv6Routes?: StaticRoute6[];
  ospf6?: Ospf6Process[];
  eigrp6?: Eigrp6Process[];
  rip6?: Rip6Process[];
  genPrefix?: Record<string, string>; // "ipv6 general-prefix NAME 2001:DB8::/48"
  asa?: AsaConfig;
  // firewall of a router
  zones?: string[]; // "zone security NAME"
  icmaps?: InspectClass[]; // "class-map type inspect"
  ipmaps?: { name: string; classes: { cls: string; action?: 'inspect' | 'pass' | 'drop'; log?: boolean }[] }[];
  zonePairs?: { name: string; src: string; dst: string; policy?: string }[];
  inspects?: Record<string, string[]>; // "ip inspect name NAME PROTOCOL"
  ips?: { names?: Record<string, string>; location?: string; notify?: boolean; categories?: Record<string, boolean>; sigs?: Record<string, { enabled?: boolean; retired?: boolean; actions?: string[] }> }; // categories: true = retired
  dot1x?: boolean; // "dot1x system-auth-control"
  bba?: Record<string, { vt?: number }>; // "bba-group pppoe NAME"
  ipPools?: { name: string; start: string; end: string }[]; // "ip local pool"
  prefixPools?: { name: string; prefix: string; len: number }[]; // "ipv6 local pool NAME 2001:DB8::/40 48"
  hosts6?: Record<string, string[]>; // "ipv6 host NAME ADDRESS"
  nd6?: { ip: string; iface: string; mac: string }[]; // "ipv6 neighbor"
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
  tracks?: TrackObj[]; // "track <n> interface <if> line-protocol", "track <n> ip sla <m>"
  keyChains?: KeyChain[];
  slas?: SlaOp[];
  timeRanges?: Record<string, TimeRange>;
  vrfs?: Vrf[];
  localPolicy?: string; // "ip local policy route-map"
  raGuardPolicies?: Record<string, { role: 'host' | 'router' | 'switch' | 'monitor'; trusted?: boolean }>;
  scpServer?: boolean; // "ip scp server enable"
  ftpUser?: string;
  ftpPass?: string;
  vtpMode?: string;
  vtpDomain?: string;
  vtpRev?: number; // VTP configuration revision
  extraLines: string[]; // accepted-but-not-simulated global commands (shown in running-config)
  tel?: TelCfg;
  vtyAlt?: { a: number; b: number; cfg: LineCfg }[]; // VTY lines that are configured differently from lineVty
  vtyMax?: number; // highest VTY line (default: router 4, switch 15)
  lineAux?: LineCfg;
  log?: LogCfg;
  zone?: { name: string; h: number; m: number }; // "clock timezone"
  summer?: { name: string; min?: number; rule?: string[]; from?: number; to?: number }; // "clock summer-time"
  bannerLogin?: string;
  bannerExec?: string;
  enableLevels?: Record<number, { secret?: string; password?: string }>; // "enable secret level 5 ..."
  privRules?: PrivRule[];
  views?: ParserView[];
  aliases?: Record<string, string>; // "alias exec c configure terminal"
  bootSystem?: string[];
  secure?: { image?: boolean; config?: boolean }; // "secure boot-image", "secure boot-config"
  http?: boolean; // "ip http server"
  https?: boolean;
  noDhcpService?: boolean; // "no service dhcp"
  archive?: { path?: string; max?: number; write?: boolean; period?: number; n?: number };
  sshFixed?: boolean; // "ip ssh version 1" or 2 was entered
  sshTimeout?: number;
  sshRetries?: number;
  sshSource?: string;
  telnetSource?: string;
  ntp?: { master?: number; auth?: boolean; keys?: { id: number; key: string }[]; trusted?: number[]; serverKeys?: Record<string, number>; prefer?: string; calendar?: boolean; source?: string };
  snmp?: SnmpCfg;
  defaultNetworks?: string[]; // "ip default-network"
  arps?: { ip: string; mac: string }[]; // "arp 10.0.0.2 0001.4312.ab01 arpa"
  noForwardUdp?: number[]; // "no ip forward-protocol udp N"
  forwardUdp?: number[];
  cdpTimer?: number;
  cdpHold?: number;
  lldpTimer?: number;
  lldpHold?: number;
  loginDelay?: number;
  loginLog?: { ok?: boolean; fail?: boolean }; // "login on-success log"
  quietAcl?: string;
  loginBlock?: { blockFor: number; attempts: number; within: number }; // login block-for (seconds)
  minPasswordLength?: number; // security passwords min-length
  dhcpPing?: number; // "ip dhcp ping packets"
  natTimeout?: { all?: number; tcp?: number; udp?: number; icmp?: number; dns?: number; fin?: number; syn?: number; max?: number }; // seconds; max = "max-entries"
  noIpClassless?: boolean; // "no ip classless": classful route lookup (default route not used for unknown subnets of a known major network)
}

export interface SnmpCfg {
  location?: string;
  contact?: string;
  chassis?: string;
  traps?: string[]; // "snmp-server enable traps ..."
  source?: string; // "snmp-server trap-source"
  hosts?: { ip: string; version: string; community: string; kind: 'traps' | 'informs' }[];
  views?: { name: string; oid: string; how: 'included' | 'excluded' }[];
  groups?: { name: string; level: 'noauth' | 'auth' | 'priv'; read?: string; write?: string; acl?: string }[];
  users?: { name: string; group: string; auth?: string; authKey?: string; priv?: string; privKey?: string }[];
}

export interface HostConfig {
  flowPort?: number; // UDP port of the NetFlow collector (default 9996)
  dhcp: boolean;
  gateway?: string;
  dns?: string;
  dnsMore?: string[]; // further DNS servers from DHCP
  ipv6?: string; // static "2001:DB8:1::10/64"
  ipv6Mode?: 'off' | 'static' | 'auto'; // auto = SLAAC
  ipv6Gateway?: string;
  apipa?: boolean;
  lease?: { server: string; from: number; end?: number; domain?: string; wins?: string[]; node?: string }; // DHCP lease (network time)
  tftp?: string; // IP phone: call manager address from DHCP option 150
  vlan?: number; // IP phone: voice VLAN in which it got its address (0 = untagged)
  os?: 'windows' | 'linux' | 'macos'; // command prompt style (default Windows)
  dot1x?: { on: boolean; user: string; pw: string }; // login at the switch port
  soft?: { on: boolean; tftp?: string }; // phone program (IP Communicator)
  vpn?: { on: boolean; server: string; group: string; key: string; user: string; pw: string }; // VPN client
  pppoe?: { on: boolean; user: string; pw: string }; // PPPoE dialer
  dial?: { on: boolean; number: string; user: string; pw: string }; // dial-up modem
  pppGw?: string; // other end of the PPP connection
}

export type DnsType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'NS' | 'PTR' | 'TXT' | 'SOA';
export interface FileEntry {
  name: string;
  content: string;
  size?: number; // bytes, when it is not the length of the content (software images)
  image?: string; // software version of an image
  family?: string; // hardware the image is made for: "2900", "2960" ...
  dir?: boolean;
}

export interface WirelessClientCfg {
  ssid?: string;
  password?: string;
  user?: string; // WPA Enterprise
}
/** wireless LAN controller */
export interface Wlan {
  id: number;
  profile: string;
  ssid: string;
  on: boolean;
  iface: string; // interface of the controller = VLAN of the clients
  security: Ssid['security'];
  password?: string;
  radius?: number; // index of the RADIUS server
  hidden?: boolean;
  macFilter?: boolean;
  local?: boolean; // FlexConnect local switching
  localVlan?: number;
}
export interface WlcCfg {
  wlans: Wlan[];
  radius: { ip: string; port: number; key: string }[];
  aps: Record<string, { flex?: boolean; channel?: number; wlans?: number[]; place?: string }>; // settings of the access points, by device id
  macs: { mac: string; note?: string }[]; // MAC filtering
  admin: { user: string; pw: string };
}
/** settings of the radio of an access point or home router */
export interface RadioCfg {
  channel?: number; // default 6
  range?: number; // metres; undefined = no limit
  filter?: { mode: 'deny' | 'permit'; macs: string[] };
}

export interface Ssid {
  ssid: string;
  security: 'open' | 'wep' | 'wpa-psk' | 'wpa2-psk' | 'wpa-ent' | 'wpa2-ent';
  password?: string;
  vlan: number;
  hidden?: boolean; // the name is not broadcast
  off?: boolean;
  radius?: { ip: string; key?: string; port?: number }; // Enterprise
  macs?: { mode: 'deny' | 'permit'; macs: string[] }; // MAC filter of a controller
}

export interface ServerServices {
  dhcp: { enabled: boolean; pools: { name: string; gateway: string; dns: string; start: string; mask: string; max: number; tftp?: string }[] };
  dns: { enabled: boolean; records: { name: string; type: DnsType; value: string }[] };
  dhcp6?: { enabled: boolean; pools: Dhcp6Pool[] }; // DHCPv6
  http: { enabled: boolean; https: boolean; page: string; files?: FileEntry[] }; // files: more pages, and pictures as data URLs
  ftp: { enabled: boolean; users: { name: string; password: string; perm?: string }[]; files?: FileEntry[] };
  tftp: { enabled: boolean; files: FileEntry[] };
  ntp: { enabled: boolean; offset?: number; key?: { id: number; pw: string } }; // offset: ms from the clock of this computer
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
  extra?: string[];
  dns: { id: number; number?: string; name?: string; dual?: boolean; extra?: string[] }[];
  phones: { id: number; mac?: string; type?: string; buttons: [number, number][]; extra?: string[] }[];
  peers: { id: number; pattern?: string; target?: string; extra?: string[] }[];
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
  wanMode: 'static' | 'dhcp' | 'pppoe';
  pppUser?: string;
  pppPw?: string;
  wanIp?: string;
  wanMask?: string;
  wanGateway?: string;
  lanIp: string;
  lanMask: string;
  dhcpEnabled: boolean;
  dhcpStart: string;
  dhcpMax: number;
  dns?: string;
  forwards?: { name: string; proto: 'tcp' | 'udp' | 'both'; ext: number; port: number; ip: string; on: boolean }[]; // port forwarding
  dmz?: string; // everything else goes to this host
  blocked?: string[]; // websites that nobody in the LAN may open
  adminPw?: string; // default admin
  remote?: boolean; // settings page also from the Internet
}

/** settings of a WAN cloud (provider) */
// ---- Cisco ASA
export interface AsaObject {
  name: string;
  kind: 'host' | 'subnet' | 'range' | 'service';
  a?: string;
  b?: string; // mask, or the end of a range
  svc?: string; // "tcp eq 80"
  desc?: string;
  nat?: { in: string; out: string; dynamic: boolean; to: string; svc?: { proto: string; real: number; mapped: number } };
}
export interface AsaConfig {
  objs: AsaObject[];
  groups: { name: string; kind: 'network' | 'service' | 'protocol' | 'icmp-type'; proto?: string; items: string[] }[];
  acls: { name: string; lines: string[] }[];
  access: { acl: string; dir: 'in' | 'out' | 'global'; iface?: string }[];
  nat: { in: string; out: string; real: string; mapped: string; dst?: string; dynamic: boolean }[]; // "nat (inside,outside) source ..."
  same: string[]; // "same-security-traffic permit ..."
  inspect: string[];
  dhcpd: { ranges: Record<string, [string, string]>; on: string[]; dns?: string[]; domain?: string; lease?: number; auto?: string };
  mgmt: { kind: 'ssh' | 'telnet' | 'http'; ip: string; mask: string; iface: string }[];
  httpOn?: boolean;
  sshTime?: number;
  telnetTime?: number;
  aaa?: string[]; // "ssh", "telnet", "enable", "http"
  ike?: string[]; // "crypto ikev1 enable outside"
  tunnels: { name: string; type?: string; key?: string; pool?: string; policy?: string }[];
  policies: { name: string; internal?: boolean; attrs: string[] }[]; // group-policy
  webvpn?: string[];
  domain?: string;
  passwd?: string;
  extra?: string[]; // lines that are only stored
}
export interface InspectClass {
  name: string;
  any?: boolean;
  match: { by: 'protocol' | 'acl' | 'class'; v: string }[];
}
export interface CloudCfg {
  pvcs: { a: { port: string; dlci: number }; b: { port: string; dlci: number } }[]; // Frame Relay
  lmi?: Record<string, 'cisco' | 'ansi' | 'q933a'>;
  phones: Record<string, string>; // phone number of a modem port
  lines: { port: string; eth: string }[]; // DSL (Modem) and cable TV (Coaxial) lines -> Ethernet port of the provider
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
  t?: number; // network time of the last use
  fixed?: boolean; // "arp IP MAC arpa"
}

export interface MacEntry {
  vlan: number;
  mac: string;
  port: string;
  t?: number; // network time of the last frame
}

export interface NatEntry {
  proto: string;
  insideLocal: string;
  insideGlobal: string;
  outsideLocal: string;
  outsideGlobal: string;
  static?: boolean;
  out?: boolean; // made by "ip nat outside source list"
  t?: number; // network time of the last packet
  made?: number;
}
/** a translation of NAT-PT: the two addresses of the IPv6 host, and of the IPv4 host */
export interface NatPtEntry {
  proto: string;
  v6: string; // the IPv6 host
  v6as4: string; // how the IPv4 side sees it
  port6?: number;
  port4?: number;
  v4?: string; // the IPv4 host
  v4as6?: string;
  t?: number;
}

export interface DhcpLease {
  ip: string;
  mac: string;
  pool: string;
  clientId: string;
  end?: number; // network time at which the lease ends (undefined = infinite)
  manual?: boolean; // reserved address
}

/** a clock that showed v at the network time "at" */
export interface ClockRun {
  v: number;
  at: number;
  src?: 'set' | 'ntp' | 'calendar';
}

/** a running OSPF process: its router ID, whether it came from "router-id", and whether there are neighbours */
export interface OspfRun {
  pid: number;
  rid: string;
  set: boolean;
  active: boolean;
}

/** the election of the designated router on one interface (router IDs) */
export interface DrMemory {
  dr?: string;
  bdr?: string;
  wait?: number; // network time at which the wait timer ends
}

export interface Runtime {
  arp: ArpEntry[];
  mac: MacEntry[];
  nat: NatEntry[];
  leases: DhcpLease[];
  snoopBindings: { mac: string; ip: string; vlan: number; port: string; end?: number }[];
  log: string[];
  logNo?: number; // "service sequence-numbers"
  natPortCounter: number;
  boot?: number; // network time of the last start
  why?: string; // reason of the last start
  clock?: ClockRun; // software clock, when it was set
  cal?: ClockRun; // hardware calendar
  dbg?: string[]; // debugging that is switched on
  rom?: boolean; // stopped in ROMMON / the boot loader of a switch: no IOS runs
  startsAt?: number; // the device starts: its ports work from this network time on
  romVars?: Record<string, string>;
  reloadAt?: number; // "reload in 10": network time
  routeAt?: Record<string, number>; // network time since which a route is in the table
  nbrAt?: Record<string, number>; // ... and since which a neighbour is up
  names?: Record<string, string>; // names a DNS server has answered
  snmp?: { in: number; bad: number; get: number; set: number; out: number; trap: number }; // counters of the SNMP agent
  flows?: Record<string, import('./netflow').FlowEntry>; // NetFlow cache
  flowStat?: import('./netflow').FlowStat;
  netflow?: import('./netflow').FlowRecord[]; // flows that a collector has received
  capwap?: { wlc?: string; how?: string; since?: number; why?: string }; // the controller of a lightweight access point
  wlcLog?: string[];
  vpn?: { ok: boolean; why?: string; ip?: string; server?: string; gw?: string; iface?: string; pub?: string; port?: number; split?: string; dns?: string; at: number };
  zpf?: Record<string, { hits: number }>; // zone pair|class
  ipsHits?: Record<string, number>;
  dot1x?: Record<string, { k: string; ok: boolean; why?: string; user?: string; mac?: string; at: number; vlan?: number }>;
  dnsCache?: { name: string; ip: string; server: string; until: number }[]; // answers that a PC or DNS server remembers
  eap?: { k: string; ok: boolean; why?: string; t: number }; // Wi-Fi login with RADIUS
  sniff?: boolean; // the packet capture of a PC runs
  cap?: import('./sniff').Captured[];
  traps?: import('./snmp').TrapEntry[]; // SNMP traps that a PC or server has received
  image?: string; // name of the software image that runs
  imageVer?: string;
  dhcpStat?: Record<string, number>; // DHCP server messages
  conflicts?: { ip: string; how: 'Ping' | 'Gratuitous ARP'; t: number; pool?: string }[];
  cdpStat?: number; // frames sent, for "show cdp traffic"
  vtpStat?: { sent: number; recv: number };
  natStat?: { hits: number; miss: number; expired: number };
  natpt?: NatPtEntry[];
  natptStat?: { hits: number; miss: number; expired: number };
  lock?: Record<string, { n: number; at?: number }>; // wrong passwords of local users; at = locked since
  vtpClear?: number;
  ospfRun?: OspfRun; // the running OSPF process
  dr?: Record<string, DrMemory>; // OSPF: who was elected on an interface
  dr6?: Record<string, DrMemory>; // ... and OSPFv3
  ospf6Run?: OspfRun;
  sla?: Record<number, SlaResult>;
  glbpNext?: Record<string, number>; // GLBP: how many clients have got an answer
  fhrp?: Record<string, { s: string; act?: string; until?: number; fwd?: { n: number; dev: string; mac: string; gone?: number }[] }>; // HSRP and VRRP groups (IF|proto|group): own state, address of the active router; it is silent: until then nobody takes over
  aclLog?: Record<string, { t: number; n: number }>; // packets of "log" entries since the last message
  tcn?: Record<number, { n: number; t: number; port?: string }>; // spanning tree topology changes per VLAN
  dai?: Record<number, { fwd: number; drop: number; dhcpDrop: number; aclDrop: number; dhcpOk: number; aclOk: number }>; // Dynamic ARP Inspection per VLAN
  pmtu?: Record<string, { mtu: number; t: number }>; // IPv6 path MTU by destination
  nd?: ArpEntry[]; // IPv6 neighbour cache (NDP)
  ctr?: Record<string, IfCounters>; // frames of simulated traffic per interface
  qos?: Record<string, QosCount>; // interface|direction|policy>class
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
  inB?: number; // bytes
  outB?: number;
  drop?: number; // the output queue was full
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
  hostname?: string; // only when it is not the display name: "Router" after a start without a configuration
  model: string;
  x: number;
  y: number;
  interfaces: Iface[];
  ios?: IosConfig;
  startup?: StartupSnapshot | null;
  host?: HostConfig;
  wifi?: WirelessClientCfg; // wireless client NIC settings
  radio?: RadioCfg;
  apGateway?: string; // default gateway of an access point or controller
  lwap?: { dhcp: boolean; primary?: string; opt43?: string[]; dns?: string; domain?: string }; // lightweight access point
  wlc?: WlcCfg;
  cloud?: CloudCfg;
  remote?: string; // multiuser: a copy of a device of this user
  icon?: string; // own picture on the canvas: key in Topology.pics
  thing?: { kind: string; v: Record<string, ThingVal>; until?: number }; // smart thing; until = network time when a pressed button is released
  iotReg?: { to: 'gateway' | 'server'; ip?: string; user?: string; pw?: string };
  iot?: IotServer; // home gateway, or the IoT service of a server
  board?: Board;
  ctl?: CtlCfg;
  tower?: boolean; // cell tower: works like a home router whose radio is the mobile network
  isp?: { pppoe?: { user: string; pw: string } }; // Internet: the provider asks for a PPPoE login
  ssids?: Ssid[]; // access point / wireless router SSIDs
  apNativeVlan?: number;
  services?: ServerServices;
  mail?: MailClient;
  firewall?: FirewallCfg;
  wrouter?: WRouterCfg;
  publicHosts?: PublicHost[];
  runtime: Runtime;
  notes?: string;
  pos?: { x: number; y: number }; // metres, from the physical view (only when distances count)
  hw?: import('./hardware').HwState; // routers/switches: model, installed modules, power
  poePowered?: boolean; // access point / camera / phone: no power adapter, the switch must supply PoE
  flash?: FileEntry[]; // files on flash: (a PC: its own files)
  flashReady?: boolean; // the software image has been put on flash:
  confReg?: number; // configuration register for the next start (default 0x2102)
  regNow?: number; // register the device was started with
  secured?: StartupSnapshot; // "secure boot-config"
  noVlanDat?: boolean; // vlan.dat was deleted: the VLANs are gone after the next start
  savedConfig?: Record<string, StartupSnapshot>; // switch: a renamed config.text (password recovery)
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

// ---- Internet of Things
export type ThingVal = boolean | number | string;
export interface IotRule {
  id: string;
  name: string;
  on: boolean;
  any?: boolean; // one condition is enough
  if: { dev: string; prop: string; op: string; val: ThingVal }[];
  then: { dev: string; prop: string; val: ThingVal }[];
  active?: boolean; // the conditions hold now
}
export interface IotServer {
  on: boolean;
  users: { name: string; pw: string }[];
  rules: IotRule[];
}
/** the room of the smart things; out = the weather */
export interface Env {
  temp: number;
  humidity: number;
  light: number;
  smoke: number;
  water: number;
  out: { temp: number; humidity: number };
  t: number;
}
/** the network controller (SDN): it finds devices with SSH, shows them, configures them, and has a REST API */
export interface CtlCfg {
  admin: { user: string; pw: string };
  creds: { id: number; user: string; pw: string; enable?: string; note?: string }[];
  discoveries: { id: number; name: string; type: 'CDP' | 'Range'; from: string; to?: string; cred: number; status: 'Completed' | 'Failed'; found: string[]; notes: string[] }[];
  devices: CtlDevice[];
  flows: { id: string; src: string; dst: string; ok: boolean; reason?: string; path: { name: string; ip?: string; in?: string; out?: string; type: string }[] }[];
  next: number;
}
export interface CtlDevice {
  id: string; // id in the API
  dev: string; // device of the topology
  ip: string; // management address
  cred: number;
}
/** a board with pins that runs a program */
export interface Board {
  run?: string; // the file that is running
  net?: boolean;
  out?: Record<string, number | string>; // what the program has written to its pins
  mode?: Record<string, 'in' | 'out'>;
}
/** the physical view: a city, building, room or rack; sizes and positions in metres inside the parent */
export type PlaceKind = 'city' | 'building' | 'room' | 'rack';
export interface Place {
  id: string;
  kind: PlaceKind;
  name: string;
  parent?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  pic?: string; // map or floor plan: key in Topology.pics
}
/** several devices that are drawn as one cloud */
export interface Cluster {
  id: string;
  name: string;
  x: number;
  y: number;
  ids: string[];
  open?: boolean;
  remote?: boolean; // the network of the other user (multiuser)
  shift?: { x: number; y: number };
}

/** a drawing on the canvas, behind the devices */
export interface Shape {
  id: string;
  kind: 'rect' | 'ellipse' | 'line' | 'image';
  pic?: string; // image: key in Topology.pics
  lock?: boolean; // image: a background that does not take the mouse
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

/** the work diary (diary.ts): one device, up to 15 minutes of work; dev '' = devices and cables */
export interface DiaryEntry {
  dev: string;
  name: string;
  from: number; // real time, ms
  at: number;
  add: string[];
  del: string[];
}

export interface Topology {
  devices: Record<string, Device>;
  links: Link[];
  notes: CanvasNote[];
  shapes?: Shape[];
  pics?: Record<string, string>; // pictures as data URLs
  clusters?: Cluster[];
  env?: Env;
  diary?: { log: DiaryEntry[]; next?: string };
  phys?: { places: Place[]; at: Record<string, { place: string; x: number; y: number }>; count?: boolean }; // count: cables are as long as the distance
  rev: number; // bumped on every configuration change (cache key)
  counter: number; // id / mac counter
  time?: number; // simulated time in ms
  live?: boolean; // the time runs: ports need their 30 seconds, elections are remembered ...
  quick?: boolean; // the time runs, but nobody waits for spanning tree, OSPF or HSRP
  scenarios?: import('./flow').Scenario[]; // lists of saved tests
  traffic?: TrafficFlow[]; // traffic generators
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
  proto: 'icmp' | 'tcp' | 'udp' | 'ospf' | 'eigrp' | 'gre' | 'esp' | 'ipv6';
  icmpType?: 'echo' | 'echo-reply' | 'unreachable' | 'time-exceeded' | 'redirect' | 'nd-ns' | 'nd-na' | 'packet-too-big';
  icode?: number; // code of an ICMP error: 1 host, 3 port, 4 fragmentation needed, 13 prohibited
  dscp?: number; // DiffServ code point of the IP header
  sport?: number;
  dport?: number;
  ttl: number;
  app?: string; // DNS, HTTP, SSH...
  flags?: string; // TCP flags: "SYN", "SYN, ACK", "RST, ACK"
  reply?: boolean; // reply direction (used by stateful firewall)
  size?: number; // bytes of the IP packet (extended ping); undefined = small
  cos?: number; // class of service of the 802.1Q tag, when a router has set it
  group?: number; // "set qos-group": only inside of one router
  http?: { host?: string; url?: string }; // what a browser asks for
  df?: boolean; // don't fragment
  inner?: Packet; // the packet inside a GRE or ESP packet
  about?: Pick<Packet, 'proto' | 'src' | 'sport'>; // an ICMP error carries the first bytes of the packet it is about
  key?: number; // GRE tunnel key
  vrf?: string; // routing table of the device that sends it ("ping vrf NAME")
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
  body?: [string, string | number][]; // the fields of the protocol, for the picture of the packet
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
  enc?: 'hdlc' | 'ppp' | 'frame-relay' | 'wifi'; // frame type of the cable when it is not Ethernet
  size?: number;
  df?: boolean;
  inner?: { what: string; srcIp: string; dstIp: string }; // the packet inside a GRE or ESP packet
  l2proto?: string; // a frame without an IP packet: STP, CDP, LLDP, DTP, VTP, LACP, PAgP, PPP, HDLC
  dscp?: number;
  t?: number; // network time in ms (list of the whole network): steps with the same time happen together
}
