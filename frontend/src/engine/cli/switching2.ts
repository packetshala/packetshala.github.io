// More commands of a switch: filters of "show" commands (VLAN, MAC table, interfaces, EtherChannel,
// spanning tree), spanning tree per VLAN, port security, protected ports, ARP inspection with
// access lists, static bindings, the old "vlan database" mode.
import { instanceOf, isMst, stpGroups } from '../stp';
import { MST_KEY } from '../stptime';
import { registerMst } from './mst';
import type { Device, Iface, PortSecurity, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { storeLine } from './ccna2';
import { keep } from './keep';
import * as S from './show';
import { stpProto, stpTimer, stpType } from './show';
import { getState, type ChannelInfo } from '../compute';
import { findIface, isSwitchType, shortIfName } from '../devices';
import { farEnds, key } from '../l2';
import { isIp, isValidMac, parseVlanList } from '../ip';
import { portMax } from '../phy';
import { connectorOf } from '../cables';
import { vtpChanged, vtpMode } from '../vtp';
import { fmtAge, netTime } from '../time';

const EXEC = 'user,priv';
const SW = 'switch,l3switch';
const IFM = 'if,subif,ifrange';
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, w: string) => !!a.kw?.has(w);
const ios = (c: CliCtx) => c.d.ios!;
const bump = (c: CliCtx) => c.topo.rev++;
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const lpad = (s: string | number, n: number) => String(s).padStart(n);
const ifs = (c: CliCtx): Iface[] => c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);
const INVALID = "% Invalid input detected at '^' marker.";
const mac = (m: string) => m.toLowerCase();

export function registerSwitching2(cmd: Reg) {
  registerVlanShow(cmd);
  registerMac(cmd);
  registerIfShow(cmd);
  registerChannels(cmd);
  registerStp(cmd);
  registerPorts(cmd);
  registerInspection(cmd);
  registerVlanDb(cmd);
}

// ---------------------------------------------------------------------------
// VLANs
// ---------------------------------------------------------------------------
function registerVlanShow(cmd: Reg) {
  cmd(EXEC, 'show vlan', (c) => c.out.push(S.showVlanBrief(c.topo, c.d), '', vlanTypes(c.d)), { devs: SW });
  const one = (c: CliCtx, v: number | undefined) => {
    if (v === undefined || !ios(c).vlans[v]) return void c.out.push('VLAN id ' + (v ?? '') + ' not found in current VLAN database');
    c.out.push(S.showVlanBrief(c.topo, c.d, v), '', vlanTypes(c.d, v));
  };
  cmd(EXEC, 'show vlan id <num:v:1-4094>', (c, a) => one(c, Number(a.v)), { devs: SW });
  cmd(EXEC, 'show vlan name <word:n>', (c, a) => {
    const k = Object.entries(ios(c).vlans).find(([, x]) => x.name === str(a, 'n'))?.[0];
    if (!k) return void c.out.push(`VLAN ${str(a, 'n')} not found in current VLAN database`);
    one(c, Number(k));
  }, { devs: SW });
  cmd(EXEC, 'show vlan summary', (c) => {
    const l = Object.keys(ios(c).vlans).map(Number);
    c.out.push(`Number of existing VLANs              : ${l.length + 4}`, ` Number of existing VTP VLANs         : ${l.filter((v) => v < 1006).length + 4}`, ` Number of existing extended VLANs    : ${l.filter((v) => v > 1005).length}`);
  }, { devs: SW });
}

function vlanTypes(d: Device, only?: number): string {
  const L = ['VLAN Type  SAID       MTU   Parent RingNo BridgeNo Stp  BrdgMode Trans1 Trans2', '---- ----- ---------- ----- ------ ------ -------- ---- -------- ------ ------'];
  const row = (v: number, t: string, stp = '-') => L.push(`${pad(v, 5)}${pad(t, 6)}${pad(100000 + v, 11)}${pad(1500, 6)}${pad('-', 7)}${pad('-', 7)}${pad('-', 9)}${pad(stp, 5)}${pad('-', 9)}${pad(0, 7)}0`);
  for (const v of Object.keys(d.ios!.vlans).map(Number).sort((a, b) => a - b)) if (only === undefined || v === only) row(v, 'enet');
  if (only === undefined) {
    row(1002, 'fddi');
    row(1003, 'tr');
    row(1004, 'fdnet', 'ieee');
    row(1005, 'trnet', 'ibm');
    L.push('', 'Remote SPAN VLANs', '-'.repeat(78), '', '', 'Primary Secondary Type              Ports', '------- --------- ----------------- ------------------------------------------');
  }
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// MAC address table
// ---------------------------------------------------------------------------
function registerMac(cmd: Reg) {
  const F = (c: CliCtx, f: S.MacFilter) => c.out.push(S.showMacTable(c.topo, c.d, f));
  for (const w of ['mac address-table', 'mac-address-table']) {
    const show = (tail: string, f: (a: Args, c: CliCtx) => S.MacFilter | undefined) =>
      cmd(EXEC, `show ${w}${tail}`, (c, a) => {
        const x = f(a, c);
        if (x) F(c, x);
      }, { devs: SW });
    if (w === 'mac-address-table') show('', () => ({}));
    for (const t of ['', ' {dynamic|static}:t']) {
      const ty = (a: Args) => ({ type: a.t as 'static' | undefined });
      if (t) show(t, ty);
      show(`${t} address <mac:m>`, (a) => ({ ...ty(a), mac: mac(str(a, 'm')) }));
      show(`${t} vlan <num:v:1-4094>`, (a) => ({ ...ty(a), vlan: Number(a.v) }));
      show(`${t} {interface|interfaces} <if:if>`, (a, c) => {
        const i = findIface(c.d, str(a, 'if'));
        if (!i) c.out.push('% Invalid interface');
        return i && { ...ty(a), port: i.name };
      });
    }
    cmd(EXEC, `show ${w} count [vlan] [<num:v:1-4094>]`, (c, a) => {
      const rows = S.macRows(c.topo, c.d, { vlan: a.v === undefined ? undefined : Number(a.v) });
      for (const v of [...new Set([...rows.map((r) => r.vlan), ...(a.v === undefined ? [] : [Number(a.v)])])].sort((x, y) => x - y)) {
        const r = rows.filter((x) => x.vlan === v);
        c.out.push(`Mac Entries for Vlan ${v}:`, '---------------------------', `Dynamic Address Count  : ${r.filter((x) => x.type === 'DYNAMIC').length}`, `Static  Address Count  : ${r.filter((x) => x.type === 'STATIC').length}`, `Total Mac Addresses    : ${r.length}`, '');
      }
      c.out.push('Total Mac Address Space Available: ' + (8192 - rows.length));
    }, { devs: SW });
    cmd(EXEC, `show ${w} aging-time [vlan] [<num:v:1-4094>]`, (c) => c.out.push(`Global Aging Time: ${pad(ios(c).macAging ?? 300, 4)}`, 'Vlan    Aging Time', '----    ----------'), { devs: SW });

    cmd('priv', `clear ${w} [dynamic]`, (c) => void (c.d.runtime.mac = []), { devs: SW });
    cmd('priv', `clear ${w} dynamic address <mac:m>`, (c, a) => void (c.d.runtime.mac = c.d.runtime.mac.filter((x) => x.mac !== mac(str(a, 'm')))), { devs: SW });
    cmd('priv', `clear ${w} dynamic vlan <num:v:1-4094>`, (c, a) => void (c.d.runtime.mac = c.d.runtime.mac.filter((x) => x.vlan !== Number(a.v))), { devs: SW });
    cmd('priv', `clear ${w} dynamic interface <if:if>`, (c, a) => void (c.d.runtime.mac = c.d.runtime.mac.filter((x) => x.port !== findIface(c.d, str(a, 'if'))?.name)), { devs: SW });

    cmd('config', `${w} aging-time <num:t:0-1000000>`, (c, a) => {
      const n = Number(a.t);
      if (n && n < 10) return void c.out.push(INVALID, '! PacketShala: 0 = never, or 10 to 1000000 seconds');
      if (n === 300) delete ios(c).macAging;
      else ios(c).macAging = n;
    }, { devs: SW });
    cmd('config', `no ${w} aging-time`, (c) => void delete ios(c).macAging, { devs: SW });
    const add = (c: CliCtx, a: Args, port?: string) => {
      const o = ios(c);
      const m = mac(str(a, 'm'));
      const v = Number(a.v ?? 1);
      o.macStatics = [...(o.macStatics ?? []).filter((x) => !(x.mac === m && x.vlan === v)), { mac: m, vlan: v, ...(port ? { port } : {}) }];
      c.d.runtime.mac = c.d.runtime.mac.filter((x) => !(x.mac === m && x.vlan === v));
      bump(c);
    };
    const face = (c: CliCtx, a: Args) => {
      const i = findIface(c.d, str(a, 'if'));
      if (!i) return void c.out.push('% Invalid interface');
      add(c, a, i.name);
    };
    cmd('config', `${w} static <mac:m> vlan <num:v:1-4094> interface <if:if>`, face, { devs: SW });
    cmd('config', `${w} static <mac:m> interface <if:if>`, face, { devs: SW });
    cmd('config', `${w} static <mac:m> vlan <num:v:1-4094> drop`, (c, a) => add(c, a), { devs: SW });
    const del = (c: CliCtx, a: Args) => {
      ios(c).macStatics = (ios(c).macStatics ?? []).filter((x) => !(x.mac === mac(str(a, 'm')) && (a.v === undefined || x.vlan === Number(a.v))));
      if (!ios(c).macStatics!.length) delete ios(c).macStatics;
      bump(c);
    };
    cmd('config', `no ${w} static <mac:m> [vlan] [<num:v:1-4094>]`, del, { devs: SW });
    cmd('config', `no ${w} static <mac:m> vlan <num:v:1-4094> {interface|drop} [<word:x>]`, del, { devs: SW });
    cmd('config', `no ${w} static <mac:m> interface <if:if>`, del, { devs: SW });
  }
}

// ---------------------------------------------------------------------------
// show interfaces ...
// ---------------------------------------------------------------------------
function registerIfShow(cmd: Reg) {
  const one = (tail: string, f: (c: CliCtx, i: Iface) => string, devs?: string) =>
    cmd(EXEC, `show interfaces <if:if> ${tail}`, (c, a) => {
      const i = findIface(c.d, str(a, 'if'));
      c.out.push(i ? f(c, i) : '% Invalid input detected (interface does not exist)');
    }, devs ? { devs } : {});
  one('status', (c, i) => S.showIfStatus(c.topo, c.d, i.name), SW);
  one('trunk', (c, i) => S.showIfTrunk(c.topo, c.d, i.name), SW);
  one('description', (c, i) => S.showIfDescription(c.topo, c.d, i.name));
  one('etherchannel', (c, i) => portChannelPort(c.topo, c.d, i), SW);
  one('capabilities', (c, i) => capabilities(c.d, i), SW);
  one('counters', (c, i) => counters(c.d, [i]), SW);
  one('counters errors', (c, i) => {
    const out: string[] = [];
    c.s.runAsPriv(`show interfaces counters errors | include Port|${shortIfName(i.name)} `, out);
    return out.join('\n');
  }, SW);
  cmd(EXEC, 'show interfaces capabilities', (c) => c.out.push(c.d.interfaces.filter((i) => i.kind === 'eth').map((i) => capabilities(c.d, i)).join('\n\n')), { devs: SW });
  cmd(EXEC, 'show interfaces counters', (c) => c.out.push(counters(c.d, c.d.interfaces.filter((i) => i.kind === 'eth'))), { devs: SW });
  cmd(EXEC, 'show interfaces etherchannel', (c) => c.out.push(c.d.interfaces.filter((i) => i.channelGroup).map((i) => portChannelPort(c.topo, c.d, i)).join('\n\n')), { devs: SW });
  cmd(EXEC, 'show interfaces status err-disabled', (c) => {
    const st = getState(c.topo);
    const L = ['Port      Name               Status       Reason               Err-disabled Vlans'];
    for (const i of c.d.interfaces) if (st.up.get(key(c.d.id, i.name))?.err) L.push(`${pad(shortIfName(i.name), 10)}${pad((i.description ?? '').slice(0, 18), 19)}${pad('err-disabled', 13)}${i.errWhy ?? (i.errDisabled ? 'psecure-violation' : 'bpduguard')}`);
    c.out.push(L.length > 1 ? L.join('\n') : '');
  }, { devs: SW });
  cmd(EXEC, 'show interfaces summary', (c) => {
    const st = getState(c.topo);
    c.out.push('', ' *: interface is up', ' IHQ: pkts in input hold queue     IQD: pkts dropped from input queue', ' OHQ: pkts in output hold queue    OQD: pkts dropped from output queue', ' RXBS: rx rate (bits/sec)          RXPS: rx rate (pkts/sec)', ' TXBS: tx rate (bits/sec)          TXPS: tx rate (pkts/sec)', ' TRTL: throttle count', '', '  Interface                   IHQ       IQD       OHQ       OQD      RXBS      RXPS      TXBS      TXPS      TRTL', '-----------------------------------------------------------------------------------------------------------------');
    for (const i of c.d.interfaces) c.out.push(`${st.up.get(key(c.d.id, i.name))?.proto ? '*' : ' '} ${pad(i.name, 26)}${'0'.padStart(5)}${Array(8).fill('0'.padStart(10)).join('')}`);
  });
  cmd(EXEC, 'show dtp', (c) => {
    const st = getState(c.topo);
    c.out.push('Global DTP information', '\tSending DTP Hello packets every 30 seconds', '\tDynamic Trunk timeout is 300 seconds', `\t${c.d.interfaces.filter((i) => i.switchport && !i.nonegotiate && i.swMode !== 'access' && st.up.get(key(c.d.id, i.name))?.line).length} interfaces using DTP`);
  }, { devs: SW });
  cmd(EXEC, 'show dtp interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i?.switchport) return void c.out.push('% Invalid interface');
    const st = getState(c.topo);
    const o = st.oper.get(key(c.d.id, i.name));
    const m = i.swMode ?? 'dynamic auto';
    const n = i.nonegotiate ? 'TRUNK/NONEGOTIATE' : m === 'trunk' ? 'TRUNK/ON' : m === 'access' ? 'ACCESS/OFF' : m === 'dynamic auto' ? 'AUTO' : 'DESIRABLE';
    c.out.push(`DTP information for ${i.name}:`, `  TOS/TAS/TNS:                              ${o?.mode === 'trunk' ? 'TRUNK' : 'ACCESS'}/${n.split('/')[0]}/${o?.mode === 'trunk' ? 'TRUNK' : 'ACCESS'}`, `  TOT/TAT/TNT:                              ${o?.mode === 'trunk' ? '802.1Q' : 'NATIVE'}/802.1Q/802.1Q`, `  Neighbor address 1:                       ${farEnds(c.topo, st, c.d.id, i.name)[0]?.iface.mac.replace(/\./g, '').toUpperCase() ?? '000000000000'}`, '  Hello timer expiration (sec/state):       19/RUNNING', '  Access timer expiration (sec/state):      never/STOPPED', `  Negotiation timer expiration (sec/state): never/STOPPED`, `  FSM state:                                S${o?.mode === 'trunk' ? '6:TRUNK' : '2:ACCESS'}`);
  }, { devs: SW });
}

function capabilities(d: Device, i: Iface): string {
  const max = portMax(i);
  const sfp = connectorOf(d, i.name) === 'SFP';
  return [
    i.name,
    `  Model:                 ${d.model}`,
    `  Type:                  ${sfp ? '1000BaseSX SFP' : max >= 1000 ? '10/100/1000BaseTX' : '10/100BaseTX'}`,
    `  Speed:                 ${sfp ? '1000' : max >= 1000 ? '10,100,1000,auto' : '10,100,auto'}`,
    `  Duplex:                ${sfp ? 'full' : 'half,full,auto'}`,
    '  Trunk encap. type:     802.1Q',
    '  Trunk mode:            on,off,desirable,nonegotiate',
    '  Channel:               yes',
    '  Broadcast suppression: percentage(0-100)',
    '  Flowcontrol:           rx-(off,on,desired),tx-(none)',
    '  Fast Start:            yes',
    '  QoS scheduling:        rx-(not configurable on per port basis),tx-(4q3t)',
    '  CoS rewrite:           yes',
    '  ToS rewrite:           yes',
    '  UDLD:                  yes',
    '  Inline power:          ' + (i.powerInline !== undefined ? 'yes' : 'no'),
    '  SPAN:                  source/destination',
    '  PortSecure:            yes',
    '  Dot1x:                 yes',
  ].join('\n');
}
function counters(d: Device, list: Iface[]): string {
  const n = (i: Iface, k: 'in' | 'out') => d.runtime.ctr?.[i.name]?.[k] ?? 0;
  return ['', 'Port            InOctets    InUcastPkts    InMcastPkts    InBcastPkts', ...list.map((i) => `${pad(shortIfName(i.name), 9)}${lpad(n(i, 'in') * 114, 15)}${lpad(n(i, 'in'), 15)}${lpad(0, 15)}${lpad(0, 15)}`), '', 'Port           OutOctets   OutUcastPkts   OutMcastPkts   OutBcastPkts', ...list.map((i) => `${pad(shortIfName(i.name), 9)}${lpad(n(i, 'out') * 114, 15)}${lpad(n(i, 'out'), 15)}${lpad(0, 15)}${lpad(0, 15)}`), '! PacketShala counts the pings and connections of this simulation only.'].join('\n');
}

// ---------------------------------------------------------------------------
// EtherChannel
// ---------------------------------------------------------------------------
const channelsOf = (topo: Topology, d: Device, n?: number): ChannelInfo[] => {
  const st = getState(topo);
  return d.interfaces.map((i) => st.channels.get(key(d.id, i.name))).filter((c): c is ChannelInfo => !!c && (n === undefined || c.id === n));
};
const LISTING = ['                Channel-group listing:', '                ----------------------', ''];
const groupHead = (id: number) => [`Group: ${id}`, '----------'];

function portChannelPort(topo: Topology, d: Device, i: Iface): string {
  const st = getState(topo);
  const g = i.channelGroup;
  if (!g) return `% ${shortIfName(i.name)} is not in a channel group`;
  const ch = st.channels.get(key(d.id, `Port-channel${g.id}`));
  const on = !!ch?.bundled.includes(i.name);
  const proto = ch?.protocol ?? '-';
  const far = farEnds(topo, st, d.id, i.name)[0];
  const L = [
    `Port: ${i.name}`,
    '------------',
    '',
    `Port state    = ${on ? 'Up Mstr Assoc In-Bndl' : st.up.get(key(d.id, i.name))?.line ? 'Up Sngl-port-Bndl Mstr Not-in-Bndl' : 'Down Not-in-Bndl'}`,
    `Channel group = ${g.id}           Mode = ${g.mode[0].toUpperCase() + g.mode.slice(1)}${pad('', 10 - g.mode.length)}Gcchange = -`,
    `Port-channel  = ${on ? `Po${g.id}` : 'null'}         GC   =   -            Pseudo port-channel = Po${g.id}`,
    `Port index    = 0           Load = 0x00           Protocol = ${pad(proto === '-' ? '-' : proto, 7)}`,
  ];
  if (proto === 'LACP') L.push('', 'Flags:  S - Device is sending Slow LACPDUs   F - Device is sending fast LACPDUs.', '        A - Device is in active mode.        P - Device is in passive mode.', '', 'Local information:', '                            LACP port     Admin     Oper    Port        Port', 'Port      Flags   State     Priority      Key       Key     Number      State', `${pad(shortIfName(i.name), 10)}${pad(g.mode === 'active' ? 'SA' : 'SP', 8)}${pad(on ? 'bndl' : 'susp', 10)}${pad(i.lacpPrio ?? 32768, 14)}0x${pad(g.id.toString(16), 8)}0x${pad(g.id.toString(16), 6)}0x${pad((d.interfaces.indexOf(i) + 1).toString(16), 10)}0x${on ? '3D' : '5'}`);
  if (proto === 'LACP' && on && far) L.push('', "Partner's information:", '                  LACP port                        Admin  Oper   Port    Port', 'Port      Flags   Priority  Dev ID          Age    key    Key    Number  State', `${pad(shortIfName(i.name), 10)}${pad(far.iface.channelGroup?.mode === 'active' ? 'SA' : 'SP', 8)}${pad(far.iface.lacpPrio ?? 32768, 10)}${pad(far.iface.mac, 16)}${pad('12s', 7)}0x0    0x${pad((far.iface.channelGroup?.id ?? 0).toString(16), 5)}0x${pad((far.dev.interfaces.indexOf(far.iface) + 1).toString(16), 6)}0x3D`);
  if (proto === 'PAgP' && on && far) L.push('', "Partner's information:", '          Partner              Partner          Partner         Partner Group', 'Port      Name                 Device ID        Port       Age  Flags   Cap.', `${pad(shortIfName(i.name), 10)}${pad(far.dev.name, 21)}${pad(far.iface.mac, 17)}${pad(shortIfName(far.iface.name), 11)}${pad('12s', 5)}SC      10001`);
  L.push('', `Age of the port in the current state: ${fmtAge(netTime(topo) - (i.since ?? 0))}`);
  if (ch?.problem && !on) L.push(`! PacketShala: ${ch.problem}`);
  return L.join('\n');
}
function portChannel(topo: Topology, d: Device, c: ChannelInfo): string {
  const po = findIface(d, c.po);
  return [
    `Port-channel: Po${c.id}${c.protocol === 'LACP' ? '    (Primary Aggregator)' : ''}`,
    '------------',
    '',
    `Age of the Port-channel   = ${fmtAge(netTime(topo) - (po?.since ?? 0))}`,
    `Logical slot/port   = 2/${c.id}          Number of ports = ${c.bundled.length}`,
    'GC                  = 0x00000000      HotStandBy port = null',
    `Port state          = Port-channel ${c.up ? 'Ag-Inuse' : 'Ag-Not-Inuse'}`,
    `Protocol            =   ${c.protocol === '-' ? '-' : c.protocol}`,
    'Port security       = Disabled',
    '',
    'Ports in the Port-channel:',
    '',
    'Index   Load   Port     EC state        No of bits',
    '------+------+------+------------------+-----------',
    ...c.bundled.map((m) => `  0     00     ${pad(shortIfName(m), 9)}${pad(findIface(d, m)?.channelGroup?.mode === 'on' ? 'On' : (findIface(d, m)?.channelGroup?.mode ?? '').replace(/^./, (x) => x.toUpperCase()), 19)}0`),
  ].join('\n');
}

const LB = ['src-mac', 'dst-mac', 'src-dst-mac', 'src-ip', 'dst-ip', 'src-dst-ip'];
export const loadBalance = (d: Device): string => d.ios!.extraLines.find((x) => x.startsWith('port-channel load-balance '))?.split(' ')[2] ?? 'src-mac';

function registerChannels(cmd: Reg) {
  const text: Record<string, string> = { 'src-mac': 'Source MAC address', 'dst-mac': 'Destination MAC address', 'src-dst-mac': 'Source XOR Destination MAC address', 'src-ip': 'Source IP address', 'dst-ip': 'Destination IP address', 'src-dst-ip': 'Source XOR Destination IP address' };
  cmd(EXEC, 'show etherchannel load-balance', (c) => {
    const m = loadBalance(c.d);
    const non = /ip/.test(m) ? text[m.replace('ip', 'mac')] : text[m];
    c.out.push('EtherChannel Load-Balancing Configuration:', `        ${m}`, '', 'EtherChannel Load-Balancing Addresses Used Per-Protocol:', `Non-IP: ${non}`, `  IPv4: ${text[m]}`, `  IPv6: ${text[m]}`);
  }, { devs: SW });
  cmd('config', `port-channel load-balance {${LB.join('|')}}:m`, (c, a) => {
    storeLine(c, `port-channel load-balance ${str(a, 'm')}`, str(a, 'm') !== 'src-mac', 'port-channel load-balance ');
    bump(c);
  }, { devs: SW });
  cmd('config', 'no port-channel load-balance', (c) => {
    storeLine(c, 'port-channel load-balance ', false);
    bump(c);
  }, { devs: SW });
  for (const n of ['', '<num:n:1-48> ']) {
    const num = (a: Args) => (a.n === undefined ? undefined : Number(a.n));
    const list = (tail: string, f: (c: CliCtx, x: ChannelInfo) => string[]) =>
      cmd(EXEC, `show etherchannel ${n}${tail}`.trim(), (c, a) => {
        const l = channelsOf(c.topo, c.d, num(a));
        if (!l.length) return;
        c.out.push(...LISTING, ...l.flatMap((x) => [...groupHead(x.id), ...f(c, x), '']));
      }, { devs: SW });
    const brief = (c: CliCtx, x: ChannelInfo) => [`Group state = ${findIface(c.d, x.po)?.switchport ? 'L2' : 'L3'}`, `Ports: ${x.members.length}   Maxports = ${x.protocol === 'LACP' ? 16 : 8}`, `Port-channels: 1 Max Port-channels = ${x.protocol === 'LACP' ? 16 : 1}`, `Protocol:   ${x.protocol === '-' ? ' -' : x.protocol}`, 'Minimum Links: 0'];
    list('', brief);
    if (n) cmd(EXEC, `show etherchannel ${n}summary`, (c) => c.out.push(S.showEtherchannel(c.topo, c.d)), { devs: SW });
    list('port-channel', (c, x) => ['                Port-channels in the group:', '                ---------------------------', '', portChannel(c.topo, c.d, x)]);
    list('port', (c, x) => ['                Ports in the group:', '                -------------------', ...x.members.map((m) => portChannelPort(c.topo, c.d, findIface(c.d, m)!))]);
    list('protocol', (_c, x) => [`Protocol:  ${x.protocol === '-' ? '- (Mode ON)' : x.protocol}`]);
    list('detail', (c, x) => [...brief(c, x), '                Ports in the group:', '                -------------------', ...x.members.map((m) => portChannelPort(c.topo, c.d, findIface(c.d, m)!)), '', '                Port-channels in the group:', '                ---------------------------', '', portChannel(c.topo, c.d, x)]);
  }
  const lacp = (c: CliCtx, proto: 'LACP' | 'PAgP', what: 'neighbor' | 'internal') => {
    for (const x of channelsOf(c.topo, c.d).filter((y) => y.protocol === proto)) {
      c.out.push(`Channel group ${x.id}${what === 'neighbor' ? ' neighbors' : ''}`, ...x.members.map((m) => {
        const t = portChannelPort(c.topo, c.d, findIface(c.d, m)!).split('\n');
        const k = t.findIndex((l) => l.startsWith(what === 'neighbor' ? "Partner's" : 'Local'));
        return k < 0 ? '' : t.slice(k, t.findIndex((l, i) => i > k && !l)).join('\n');
      }), '');
    }
  };
  cmd(EXEC, 'show lacp {neighbor|internal}:w', (c, a) => lacp(c, 'LACP', str(a, 'w') as 'neighbor'), { devs: SW });
  cmd(EXEC, 'show pagp {neighbor|internal}:w', (c, a) => lacp(c, 'PAgP', str(a, 'w') as 'neighbor'), { devs: SW });
  cmd(EXEC, 'show lacp sys-id', (c) => c.out.push(`${ios(c).extraLines.find((x) => x.startsWith('lacp system-priority '))?.split(' ')[2] ?? 32768}, ${c.d.interfaces[0].mac}`), { devs: SW });
  cmd('config', 'lacp system-priority <num:p:0-65535>', (c, a) => storeLine(c, `lacp system-priority ${a.p}`, true, 'lacp system-priority '), { devs: SW });
  cmd('config', 'no lacp system-priority', (c) => storeLine(c, 'lacp system-priority ', false), { devs: SW });
  cmd(IFM, 'lacp port-priority <num:p:0-65535>', (c, a) => {
    for (const i of ifs(c)) i.lacpPrio = Number(a.p);
    bump(c);
  }, { devs: SW });
  cmd(IFM, 'no lacp port-priority', (c) => {
    for (const i of ifs(c)) delete i.lacpPrio;
    bump(c);
  }, { devs: SW });
  cmd(IFM, 'channel-protocol {lacp|pagp}:p', (c, a) => {
    for (const i of ifs(c)) {
      const m = i.channelGroup?.mode;
      const bad = m && m !== 'on' && (m === 'active' || m === 'passive') !== (str(a, 'p') === 'lacp');
      if (bad) return void c.out.push(`Command rejected (Channel protocol mismatch for interface ${shortIfName(i.name)} in group ${i.channelGroup!.id}): the interface can not be added to the channel group`);
      i.chanProto = str(a, 'p') as 'lacp';
    }
  }, { devs: SW });
  cmd(IFM, 'no channel-protocol', (c) => {
    for (const i of ifs(c)) delete i.chanProto;
  }, { devs: SW });
}

// ---------------------------------------------------------------------------
// spanning tree
// ---------------------------------------------------------------------------
function stpDetail(topo: Topology, d: Device, only?: { vlan?: number; port?: string }): string {
  const st = getState(topo);
  const out: string[] = [];
  const mst = isMst(d);
  for (const { id: v, name, info } of stpGroups(st, d)) {
    if (only?.vlan !== undefined && v !== (mst ? instanceOf(d.ios!.mst, only.vlan) : only.vlan)) continue;
    const b = info.bridges.get(d.id)!;
    if (!b.ports.length) continue;
    const root = info.bridges.get(b.rootDev) ?? st.stp.get(1)?.bridges.get(b.rootDev) ?? b;
    const t = stpTimer(topo.devices[b.rootDev], v);
    const rp = b.ports.find((p) => p.port === b.rootPort);
    const n = d.runtime.tcn?.[mst ? MST_KEY + v : v] ?? { n: 0, t: 0 };
    if (!only?.port)
      out.push(
        ` ${name} is executing the ${stpProto(d)} compatible Spanning Tree Protocol`,
        `  Bridge Identifier has priority ${b.prio - v}, sysid ${v}, address ${b.mac}`,
        `  Configured hello time ${stpTimer(d, v).hello}, max age ${stpTimer(d, v).age}, forward delay ${stpTimer(d, v).fwd}, transmit hold-count 6`,
        b.rootDev === d.id ? '  We are the root of the spanning tree' : `  Current root has priority ${root.prio}, address ${root.mac}\n  Root port is ${rp?.num ?? '-'} (${b.rootPort}), cost of root path is ${b.rootCost}`,
        '  Topology change flag not set, detected flag not set',
        `  Number of topology changes ${n.n} last change occurred ${fmtAge(netTime(topo) - n.t)} ago${n.port ? `\n          from ${n.port}` : ''}`,
        '  Times:  hold 1, topology change 35, notification 2',
        `          hello ${t.hello}, max age ${t.age}, forward delay ${t.fwd}`,
        `  Timers: hello ${b.rootDev === d.id ? 1 : 0}, topology change 0, notification 0, aging ${d.ios?.macAging ?? 300}`,
        '',
      );
    for (const p of [...b.ports].sort((a, c) => a.num - c.num)) {
      if (only?.port && p.port !== only.port) continue;
      const i = findIface(d, p.port);
      const role = { Root: 'root', Desg: 'designated', Altn: 'alternate', Back: 'backup', Mstr: 'master' }[p.role];
      const state = { FWD: 'forwarding', BLK: p.inconsistent ? 'broken' : 'blocking', LIS: 'listening', LRN: 'learning' }[p.state];
      out.push(
        ` Port ${p.num} (${p.port}) of ${name} is ${role} ${state}`,
        `   Port path cost ${p.cost}, Port priority ${p.prio}, Port Identifier ${p.prio}.${p.num}.`,
        `   Designated root has priority ${root.prio}, address ${root.mac}`,
        `   Designated bridge has priority ${p.role === 'Desg' ? b.prio : root.prio}, address ${p.role === 'Desg' ? b.mac : root.mac}`,
        `   Designated port id is ${p.prio}.${p.num}, designated path cost ${p.role === 'Desg' ? b.rootCost : Math.max(0, b.rootCost - p.cost)}`,
        '   Timers: message age 0, forward delay 0, hold 0',
        `   Number of transitions to forwarding state: ${p.state === 'FWD' ? 1 : 0}`,
        ...(p.edge ? ['   The port is in the portfast mode'] : []),
        `   Link type is ${i?.stpLink ?? 'point-to-point'}${i?.stpLink ? '' : ' by default'}`,
        ...(i?.bpduguard ? ['   Bpdu guard is enabled'] : []),
        ...(i?.stpGuard === 'root' ? ['   Root guard is enabled on the port'] : i?.stpGuard === 'loop' ? ['   Loop guard is enabled on the port'] : []),
        `   BPDU: sent ${p.role === 'Desg' ? Math.floor((netTime(topo) - (i?.since ?? 0)) / 2000) : 1}, received ${p.role === 'Desg' ? 0 : Math.floor((netTime(topo) - (i?.since ?? 0)) / 2000)}`,
        '',
      );
    }
  }
  return out.join('\n') || 'No spanning tree instance exists.';
}

function registerStp(cmd: Reg) {
  const sh = (p: string, f: (c: CliCtx, a: Args) => string) => cmd(EXEC, `show spanning-tree ${p}`, (c, a) => c.out.push(f(c, a)), { devs: SW });
  sh('active', (c) => S.showSpanningTree(c.topo, c.d));
  sh('detail', (c) => stpDetail(c.topo, c.d));
  sh('active detail', (c) => stpDetail(c.topo, c.d));
  sh('summary totals', (c) => {
    const l = S.showStpSummary(c.topo, c.d).split('\n');
    const k = l.findIndex((x) => x.startsWith('Name '));
    return [...l.slice(0, k + 2), l.at(-1)].join('\n');
  });
  sh('blockedports', (c) => {
    const rows = stpGroups(getState(c.topo), c.d).map((g) => ({ v: g.name, l: g.info.bridges.get(c.d.id)!.ports.filter((p) => p.state === 'BLK').map((p) => shortIfName(p.port)) })).filter((x) => x.l.length);
    return ['Name                 Blocked Interfaces List', '-------------------- ------------------------------------', ...rows.map((r) => `${pad(r.v, 21)}${r.l.join(', ')}`), '', `Number of blocked ports (segments) in the system : ${rows.reduce((n, r) => n + r.l.length, 0)}`].join('\n');
  });
  const face = (c: CliCtx, a: Args, f: (i: Iface) => string) => {
    const i = findIface(c.d, str(a, 'if'));
    return i ? f(i) : '% Invalid interface';
  };
  const portRows = (c: CliCtx, i: Iface) => {
    const L = [`${pad(isMst(c.d) ? 'Mst Instance' : 'Vlan', 17)}Role Sts Cost      Prio.Nbr Type`, '---------------- ---- --- --------- -------- --------------------------------'];
    for (const g of stpGroups(getState(c.topo), c.d)) {
      const p = g.info.bridges.get(c.d.id)!.ports.find((x) => x.port === i.name);
      if (p) L.push(`${pad(g.name, 17)}${pad(p.role, 5)}${pad(p.state, 4)}${pad(p.cost, 10)}${pad(`${p.prio}.${p.num}`, 9)}${stpType(c.d, p)}`);
    }
    return L.length > 2 ? L.join('\n') : `no spanning tree info available for ${i.name}`;
  };
  sh('interface <if:if>', (c, a) => face(c, a, (i) => portRows(c, i)));
  sh('interface <if:if> detail', (c, a) => face(c, a, (i) => stpDetail(c.topo, c.d, { port: i.name })));
  sh('interface <if:if> portfast', (c, a) => face(c, a, (i) => {
    const L: string[] = [];
    for (const g of stpGroups(getState(c.topo), c.d)) {
      const p = g.info.bridges.get(c.d.id)!.ports.find((x) => x.port === i.name);
      if (p) L.push(`${pad(g.name, 20)}${p.edge ? 'enabled' : 'disabled'}`);
    }
    return L.join('\n') || `no spanning tree info available for ${i.name}`;
  }));
  /** one line for every VLAN, or for every instance */
  const groups = (c: CliCtx, only?: number) => stpGroups(getState(c.topo), c.d).filter((g) => only === undefined || g.id === (isMst(c.d) ? instanceOf(ios(c).mst, only) : only));
  const first = (c: CliCtx) => (isMst(c.d) ? 'MST Instance' : 'Vlan        ');
  const rootTable = (c: CliCtx, only?: number) => {
    const L = ['                                        Root    Hello Max Fwd', `${first(c)}           Root ID          Cost    Time  Age Dly  Root Port`, '---------------- -------------------- --------- ----- --- ---  ------------'];
    for (const { id: v, name, info: m } of groups(c, only)) {
      const b = m.bridges.get(c.d.id)!;
      const r = m.bridges.get(b.rootDev) ?? getState(c.topo).stp.get(1)?.bridges.get(b.rootDev) ?? b;
      const t = stpTimer(c.topo.devices[b.rootDev], v);
      L.push(`${pad(name, 17)}${lpad(r.prio, 5)} ${pad(r.mac, 14)} ${lpad(b.rootCost, 9)}${lpad(t.hello, 6)}${lpad(t.age, 5)}${lpad(t.fwd, 4)}  ${b.rootPort ? shortIfName(b.rootPort) : ''}`);
    }
    return L.join('\n');
  };
  const bridgeTable = (c: CliCtx, only?: number) => {
    const L = ['                                                   Hello  Max  Fwd', `${first(c)}                 Bridge ID              Time  Age  Dly  Protocol`, '---------------- --------------------------------- -----  ---  ---  --------'];
    for (const { id: v, name, info: m } of groups(c, only)) {
      const b = m.bridges.get(c.d.id)!;
      const t = stpTimer(c.d, v);
      L.push(`${pad(name, 17)}${lpad(b.prio, 5)} (${lpad(b.prio - v, 5)}, ${lpad(v, 3)}) ${pad(b.mac, 15)}${lpad(t.hello, 6)}${lpad(t.age, 5)}${lpad(t.fwd, 5)}  ${stpProto(c.d)}`);
    }
    return L.join('\n');
  };
  sh('root', (c) => rootTable(c));
  sh('bridge', (c) => bridgeTable(c));
  sh('vlan <num:v:1-4094> root', (c, a) => rootTable(c, Number(a.v)));
  sh('vlan <num:v:1-4094> bridge', (c, a) => bridgeTable(c, Number(a.v)));
  sh('vlan <num:v:1-4094> detail', (c, a) => stpDetail(c.topo, c.d, { vlan: Number(a.v) }));
  sh('vlan <num:v:1-4094> {active|brief}', (c, a) => S.showSpanningTree(c.topo, c.d, Number(a.v)));
  cmd('priv', 'clear spanning-tree detected-protocols [interface] [<if:if>]', () => {}, { devs: SW });

  // ---- global
  const timers = (c: CliCtx) => (ios(c).stpTimers = ios(c).stpTimers ?? {});
  for (const [w, k, r] of [['hello-time', 'hello', '1-10'], ['forward-time', 'fwd', '4-30'], ['max-age', 'age', '6-40']] as const) {
    cmd('config', `spanning-tree vlan <vlist:v> ${w} <num:n:${r}>`, (c, a) => {
      for (const v of parseVlanList(str(a, 'v'))!) timers(c)[v] = { ...timers(c)[v], [k]: Number(a.n) };
      bump(c);
    }, { devs: SW });
    cmd('config', `no spanning-tree vlan <vlist:v> ${w}`, (c, a) => {
      for (const v of parseVlanList(str(a, 'v'))!) {
        delete timers(c)[v]?.[k];
        if (timers(c)[v] && !Object.keys(timers(c)[v]).length) delete timers(c)[v];
      }
      bump(c);
    }, { devs: SW });
  }
  cmd('config', 'no spanning-tree vlan <vlist:v> root [{primary|secondary}]', (c, a) => {
    for (const v of parseVlanList(str(a, 'v'))!) delete ios(c).stpPriority[v];
    bump(c);
  }, { devs: SW });
  cmd('config', 'no spanning-tree mode', (c) => {
    ios(c).stpMode = 'pvst';
    bump(c);
  }, { devs: SW });
  const flag = (line: string, note?: string) => {
    cmd('config', line, (c) => {
      storeLine(c, line);
      bump(c);
      if (note) c.out.push(note);
    }, { devs: SW });
    cmd('config', `no ${line}`, (c) => {
      storeLine(c, line, false);
      bump(c);
    }, { devs: SW });
  };
  flag('spanning-tree portfast default', '%Warning: this command enables portfast by default on all interfaces. You\n should now disable portfast explicitly on switched ports leading to hubs,\n switches and bridges as they may create temporary bridging loops.');
  flag('spanning-tree portfast bpduguard default');
  flag('spanning-tree loopguard default');
  flag('spanning-tree uplinkfast');
  flag('spanning-tree pathcost method long');
  cmd('config', 'spanning-tree pathcost method short', (c) => {
    storeLine(c, 'spanning-tree pathcost method long', false);
    bump(c);
  }, { devs: SW });
  registerMst(cmd);
  flag('spanning-tree backbonefast');
  cmd('config', 'spanning-tree portfast edge default', (c) => {
    storeLine(c, 'spanning-tree portfast default');
    bump(c);
  }, { devs: SW });
  cmd('config', 'spanning-tree portfast edge bpduguard default', (c) => {
    storeLine(c, 'spanning-tree portfast bpduguard default');
    bump(c);
  }, { devs: SW });

  // ---- interface
  const each = (p: string, f: (i: Iface, a: Args, c: CliCtx) => string | void) =>
    cmd(IFM, p, (c, a) => {
      for (const i of ifs(c)) {
        const e = f(i, a, c);
        if (e) {
          c.out.push(e);
          break;
        }
      }
      bump(c);
    }, { devs: SW });
  const WARN = '%Warning: portfast should only be enabled on ports connected to a single\n host. Connecting hubs, concentrators, switches, bridges, etc... to this\n interface  when portfast is enabled, can cause temporary bridging loops.\n Use with CAUTION\n';
  const portfast = (p: string, k: 'portfast' | 'portfastTrunk', text: (l: Iface[]) => string) =>
    cmd(IFM, p, (c) => {
      const l = ifs(c);
      for (const i of l) {
        i[k] = true;
        delete i.noPortfast;
      }
      const t = text(l);
      if (l.length && t) c.out.push(t);
      bump(c);
    }, { devs: SW });
  // the warning comes once, also for a range
  portfast('spanning-tree portfast', 'portfast', (l) => `${WARN}${l.length > 1 ? `%Portfast will be configured in ${l.length} interfaces due to the range command\n but will only have effect when the interfaces are in a non-trunking mode.` : `%Portfast has been configured on ${l[0].name} but will only\n have effect when the interface is in a non-trunking mode.`}`);
  portfast('spanning-tree portfast edge', 'portfast', () => '');
  portfast('spanning-tree portfast [edge] trunk', 'portfastTrunk', () => WARN.trimEnd());
  each('spanning-tree portfast disable', (i) => {
    delete i.portfast;
    delete i.portfastTrunk;
    i.noPortfast = true;
  });
  each('no spanning-tree portfast [edge] [trunk]', (i) => {
    delete i.portfast;
    delete i.portfastTrunk;
    delete i.noPortfast;
  });
  each('spanning-tree bpduguard enable', (i) => {
    i.bpduguard = true;
    delete i.noBpduguard;
  });
  each('spanning-tree bpduguard disable', (i) => {
    delete i.bpduguard;
    i.noBpduguard = true;
  });
  each('no spanning-tree bpduguard [{enable|disable}]', (i) => {
    delete i.bpduguard;
    delete i.noBpduguard;
  });
  each('spanning-tree link-type {point-to-point|shared}:t', (i, a) => void (i.stpLink = str(a, 't') as 'shared'));
  each('no spanning-tree link-type', (i) => void delete i.stpLink);
  each('no spanning-tree cost', (i) => void delete i.stpCost);
  each('no spanning-tree port-priority', (i) => void delete i.stpPortPriority);
  const per = (i: Iface, a: Args, k: 'cost' | 'prio', n: number | undefined) => {
    const m = (i.stpVlan = i.stpVlan ?? {});
    for (const v of parseVlanList(str(a, 'v'))!) {
      m[v] = { ...m[v], [k]: n };
      if (n === undefined) delete m[v][k];
      if (!Object.keys(m[v]).length) delete m[v];
    }
    if (!Object.keys(m).length) delete i.stpVlan;
  };
  each('spanning-tree vlan <vlist:v> cost <num:n:1-200000000>', (i, a) => per(i, a, 'cost', Number(a.n)));
  each('no spanning-tree vlan <vlist:v> cost', (i, a) => per(i, a, 'cost', undefined));
  each('spanning-tree vlan <vlist:v> port-priority <num:n:0-240>', (i, a) => (Number(a.n) % 16 ? '% Port Priority in increments of 16 is required' : per(i, a, 'prio', Number(a.n))));
  each('no spanning-tree vlan <vlist:v> port-priority', (i, a) => per(i, a, 'prio', undefined));
}

// ---------------------------------------------------------------------------
// ports: security, protected ports, QoS trust, UDLD
// ---------------------------------------------------------------------------
const PS = (i: Iface): PortSecurity => (i.portSecurity = i.portSecurity ?? { enabled: false, max: 1, violation: 'shutdown', sticky: false, macs: [], learned: [], violations: 0 });

function registerPorts(cmd: Reg) {
  const each = (p: string, f: (i: Iface, a: Args, c: CliCtx) => string | void, o: { approx?: boolean } = {}) =>
    cmd(IFM, p, (c, a) => {
      for (const i of ifs(c)) {
        const e = f(i, a, c);
        if (e) {
          c.out.push(e);
          break;
        }
      }
      bump(c);
    }, { devs: SW, ...o });
  each('no switchport port-security maximum [<num:n:1-8192>]', (i) => void (PS(i).max = 1));
  each('switchport port-security maximum <num:n:133-8192>', (i, a) => void (PS(i).max = Number(a.n)));
  each('no switchport port-security violation [{shutdown|restrict|protect}]', (i) => void (PS(i).violation = 'shutdown'));
  each('no switchport port-security mac-address [sticky] <mac:m>', (i, a) => {
    const m = mac(str(a, 'm'));
    PS(i).macs = PS(i).macs.filter((x) => x !== m);
    PS(i).learned = PS(i).learned.filter((x) => x !== m);
  });
  each('switchport port-security aging time <num:n:0-1440>', (i, a) => void (PS(i).aging = { ...PS(i).aging, time: Number(a.n) || undefined }));
  each('switchport port-security aging type {absolute|inactivity}:t', (i, a) => void (PS(i).aging = { ...PS(i).aging, type: str(a, 't') as 'absolute' }));
  each('switchport port-security aging static', (i) => void (PS(i).aging = { ...PS(i).aging, static: true }));
  each('no switchport port-security aging [{time|type|static}:k]', (i, a) => {
    if (a.k) delete PS(i).aging?.[str(a, 'k') as 'time'];
    else delete PS(i).aging;
  });
  cmd(EXEC, 'show port-security address', (c) => c.out.push(psAddress(c.d)), { devs: SW });
  cmd(EXEC, 'show port-security interface <if:if> address', (c, a) => c.out.push(psAddress(c.d, findIface(c.d, str(a, 'if'))?.name)), { devs: SW });
  const clr = (c: CliCtx, kind: string, only?: string) => {
    for (const i of c.d.interfaces) {
      const p = i.portSecurity;
      if (!p || (only && i.name !== only)) continue;
      if (kind === 'all' || kind === 'dynamic') p.learned = [];
      if (kind === 'all' || (kind === 'sticky' && p.sticky) || (kind === 'configured' && !p.sticky)) p.macs = [];
    }
    bump(c);
  };
  cmd('priv', 'clear port-security {all|configured|dynamic|sticky}:k', (c, a) => clr(c, str(a, 'k')), { devs: SW });
  cmd('priv', 'clear port-security {all|configured|dynamic|sticky}:k interface <if:if>', (c, a) => clr(c, str(a, 'k'), findIface(c.d, str(a, 'if'))?.name ?? '-'), { devs: SW });

  each('switchport protected', (i) => void (i.protectedPort = true));
  each('no switchport protected', (i) => void delete i.protectedPort);
  each('switchport block {unicast|multicast}:t', (i, a) => void (i.blockUnknown = [...new Set([...(i.blockUnknown ?? []), str(a, 't') as 'unicast'])]));
  each('no switchport block {unicast|multicast}:t', (i, a) => {
    i.blockUnknown = (i.blockUnknown ?? []).filter((x) => x !== str(a, 't'));
    if (!i.blockUnknown.length) delete i.blockUnknown;
  });
  each('switchport native vlan <num:v:1-4094>', (i, a) => void (i.nativeVlan = Number(a.v)));
  each('no switchport native vlan', (i) => void (i.nativeVlan = 1));
  each('no switchport trunk encapsulation', () => {});
  each('switchport voice vlan {dot1p|none|untagged}:w', (i, a, c) => {
    if (str(a, 'w') === 'none') delete i.voiceVlan;
    else c.out.push('% PacketShala: use "switchport voice vlan NUMBER"; dot1p and untagged voice are not simulated.');
  });
  each('switchport priority extend {cos|trust}:k [<num:n:0-7>]', (i, a) => keep(i, 'switchport priority extend', `switchport priority extend ${str(a, 'k')}${a.n === undefined ? '' : ' ' + a.n}`), { approx: true });
  each('no switchport priority extend', (i) => keep(i, 'switchport priority extend'));

  // ---- QoS trust: engine/qos.ts trustOf()
  cmd('config', 'mls qos', (c) => storeLine(c, 'mls qos'), { devs: SW });
  cmd('config', 'no mls qos', (c) => storeLine(c, 'mls qos', false), { devs: SW });
  each('mls qos trust {cos|dscp}:t', (i, a) => void (i.mlsTrust = str(a, 't') as 'cos'));
  each('mls qos trust device cisco-phone', (i) => void (i.mlsTrust = 'phone'));
  each('no mls qos trust [{cos|dscp|device}] [cisco-phone]', (i) => void delete i.mlsTrust);
  each('mls qos cos <num:n:0-7>', (i, a) => void (i.mlsCos = Number(a.n)));
  each('mls qos cos override', (i) => keep(i, 'mls qos cos override', 'mls qos cos override'));
  each('no mls qos cos [<num:n:0-7>]', (i) => void delete i.mlsCos);
  cmd(EXEC, 'show mls qos', (c) => c.out.push(ios(c).extraLines.includes('mls qos') ? 'QoS is enabled\nQoS ip packet dscp rewrite is enabled' : 'QoS is disabled\nQoS ip packet dscp rewrite is enabled'), { devs: SW });
  const qos = (c: CliCtx, i: Iface) => {
    const on = ios(c).extraLines.includes('mls qos');
    const t = i.mlsTrust === 'phone' ? 'trust cos' : i.mlsTrust ? `trust ${i.mlsTrust}` : 'not trusted';
    return `${i.name}${on ? '' : '\nQoS is disabled. When QoS is enabled, following settings will be applied'}\ntrust state: ${t}\ntrust mode: ${t}\ntrust enabled flag: ena\nCOS override: ${i.extra?.includes('mls qos cos override') ? 'ena' : 'dis'}\ndefault COS: ${i.mlsCos ?? 0}\nDSCP Mutation Map: Default DSCP Mutation Map\nTrust device: ${i.mlsTrust === 'phone' ? 'cisco-phone' : 'none'}\nqos mode: port-based`;
  };
  cmd(EXEC, 'show mls qos interface', (c) => c.out.push(c.d.interfaces.filter((i) => i.kind === 'eth').map((i) => qos(c, i)).join('\n\n')), { devs: SW });
  cmd(EXEC, 'show mls qos interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    c.out.push(i ? qos(c, i) : '% Invalid interface');
  }, { devs: SW });

  // ---- UDLD
  cmd('config', 'udld {enable|aggressive}:m', (c, a) => storeLine(c, `udld ${str(a, 'm')}`, true, 'udld '), { devs: SW });
  cmd('config', 'no udld {enable|aggressive}', (c) => storeLine(c, 'udld ', false), { devs: SW });
  each('udld port [aggressive]', (i, a) => void (i.udld = has(a, 'aggressive') ? 'aggressive' : 'enable'));
  each('no udld port [aggressive]', (i) => void delete i.udld);
  cmd(EXEC, 'show udld [<if:if>]', (c, a) => {
    const st = getState(c.topo);
    const glob = ios(c).extraLines.find((x) => x.startsWith('udld '))?.slice(5);
    for (const i of c.d.interfaces) {
      if (i.kind !== 'eth' || (a.if && findIface(c.d, str(a, 'if')) !== i)) continue;
      const m = i.udld ?? (glob && connectorOf(c.d, i.name) === 'SFP' ? glob : undefined);
      const far = farEnds(c.topo, st, c.d.id, i.name).find((x) => x.direct && isSwitchType(x.dev.type));
      const both = m && far?.iface.udld;
      c.out.push(`Interface ${shortIfName(i.name)}`, '---', `Port enable administrative configuration setting: ${m ? `Enabled${m === 'aggressive' ? ' / in aggressive mode' : ''}` : 'Disabled'}`, `Port enable operational state: ${m ? 'Enabled' : 'Disabled'}`, `Current bidirectional state: ${both ? 'Bidirectional' : 'Unknown'}`, '');
    }
  }, { devs: SW });

  // ---- old spelling of the port numbers of a stack, system size limits
  cmd(EXEC, 'show system mtu', (c) => c.out.push('System MTU size is 1500 bytes', 'System Jumbo MTU size is 1500 bytes', 'System Alternate MTU size is 1500 bytes', 'Routing MTU size is 1500 bytes'), { devs: SW });
  cmd(EXEC, 'show sdm prefer', (c) => {
    const t = ios(c).extraLines.find((x) => x.startsWith('sdm prefer '))?.slice(11) ?? 'default';
    c.out.push(` The current template is "${t}" template.`, ' The selected template optimizes the resources in', ' the switch to support this level of features for', ` ${c.d.type === 'l3switch' ? '8 routed interfaces' : '0 routed interfaces'} and 255 VLANs.`, '', '  number of unicast mac addresses:                  8K', `  number of IPv4 IGMP groups:                       0.25K`, `  number of IPv4/MAC qos aces:                      0.125k`, '  number of IPv4/MAC security aces:                 0.375k');
  }, { devs: SW });
  cmd('config', 'sdm prefer <rest:t>', (c, a) => {
    storeLine(c, `sdm prefer ${str(a, 't')}`, true, 'sdm prefer ');
    c.out.push("Changes to the running SDM preferences have been stored, but cannot take effect", 'until the next reload.', "Use 'show sdm prefer' to see what SDM preference is currently active.");
  }, { devs: SW, approx: true });
}

function psAddress(d: Device, only?: string): string {
  const L = ['               Secure Mac Address Table', '-----------------------------------------------------------------------------', 'Vlan    Mac Address       Type                          Ports   Remaining Age', '                                                                   (mins)', '----    -----------       ----                          -----   -------------'];
  let n = 0;
  for (const i of d.interfaces) {
    const p = i.portSecurity;
    if (!p?.enabled || (only && i.name !== only)) continue;
    const row = (m: string, t: string) => {
      n++;
      L.push(`${lpad(i.accessVlan ?? 1, 4)}    ${pad(m, 18)}${pad(t, 30)}${pad(shortIfName(i.name), 8)}${lpad(p.aging?.time && t === 'SecureDynamic' ? p.aging.time : '-', 7)}`);
    };
    for (const m of p.macs) row(m, p.sticky ? 'SecureSticky' : 'SecureConfigured');
    for (const m of p.learned) row(m, 'SecureDynamic');
  }
  L.push('-----------------------------------------------------------------------------', `Total Addresses in System (excluding one mac per port)     : ${Math.max(0, n - d.interfaces.filter((i) => i.portSecurity?.enabled && i.portSecurity.macs.length + i.portSecurity.learned.length).length)}`, 'Max Addresses limit in System (excluding one mac per port) : 8192');
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// DHCP snooping, ARP inspection, source guard
// ---------------------------------------------------------------------------
function registerInspection(cmd: Reg) {
  const each = (p: string, f: (i: Iface, a: Args) => void) =>
    cmd(IFM, p, (c, a) => {
      for (const i of ifs(c)) f(i, a);
      bump(c);
    }, { devs: SW });
  each('ip dhcp snooping limit rate <num:r:1-2048>', (i, a) => void (i.dhcpRate = Number(a.r)));
  each('no ip dhcp snooping limit rate', (i) => void delete i.dhcpRate);
  each('ip arp inspection limit rate <num:r:0-2048>', (i, a) => void (i.arpRate = Number(a.r)));
  each('ip arp inspection limit none', (i) => void (i.arpRate = 0));
  each('no ip arp inspection limit', (i) => void delete i.arpRate);
  each('ip verify source [port-security]', (i, a) => void (i.verifySource = has(a, 'port-security') ? 'ip-mac' : 'ip'));
  each('no ip verify source [port-security]', (i) => void delete i.verifySource);
  cmd('config', 'no ip dhcp snooping vlan <vlist:v>', (c, a) => {
    const rm = parseVlanList(str(a, 'v'))!;
    ios(c).dhcpSnoopingVlans = ios(c).dhcpSnoopingVlans.filter((v) => !rm.has(v));
    bump(c);
  }, { devs: SW });
  const line = (l: string) => {
    cmd('config', l, (c) => storeLine(c, `no ${l}`, false), { devs: SW });
    cmd('config', `no ${l}`, (c) => storeLine(c, `no ${l}`), { devs: SW });
  };
  line('ip dhcp snooping information option');
  line('ip dhcp snooping verify mac-address');
  cmd('config', 'ip dhcp snooping information option allow-untrusted', (c) => storeLine(c, 'ip dhcp snooping information option allow-untrusted'), { devs: SW });
  cmd('config', 'ip dhcp snooping database <word:u>', (c, a) => storeLine(c, `ip dhcp snooping database ${str(a, 'u')}`, true, 'ip dhcp snooping database '), { devs: SW, approx: true });
  cmd('priv', 'clear ip dhcp snooping binding [{*}]', (c) => void (c.d.runtime.snoopBindings = []), { devs: SW });

  cmd('config', 'ip arp inspection validate <rest:w>', (c, a) => {
    const w = str(a, 'w').toLowerCase().split(/\s+/);
    if (w.some((x) => !['src-mac', 'dst-mac', 'ip'].includes(x))) return void c.out.push(INVALID);
    ios(c).arpValidate = ['src-mac', 'dst-mac', 'ip'].filter((x) => w.includes(x));
  }, { devs: SW });
  cmd('config', 'no ip arp inspection validate [<rest:w>]', (c) => void delete ios(c).arpValidate, { devs: SW });
  cmd('config', 'ip arp inspection filter <word:n> vlan <vlist:v> [static]', (c, a) => {
    for (const v of parseVlanList(str(a, 'v'))!) (ios(c).arpFilter = ios(c).arpFilter ?? {})[v] = str(a, 'n');
    if (!ios(c).arpAcls?.[str(a, 'n')]) c.out.push(`! PacketShala hint: there is no "arp access-list ${str(a, 'n')}" yet`);
    bump(c);
  }, { devs: SW });
  cmd('config', 'no ip arp inspection filter <word:n> vlan <vlist:v> [static]', (c, a) => {
    for (const v of parseVlanList(str(a, 'v'))!) delete ios(c).arpFilter?.[v];
    bump(c);
  }, { devs: SW });
  cmd('config', 'arp access-list <word:n>', (c, a) => {
    const all = (ios(c).arpAcls = ios(c).arpAcls ?? {});
    all[str(a, 'n')] = all[str(a, 'n')] ?? [];
    c.s.sub = str(a, 'n');
    c.s.setMode('arpacl');
  }, { devs: SW });
  cmd('config', 'no arp access-list <word:n>', (c, a) => {
    delete ios(c).arpAcls?.[str(a, 'n')];
    bump(c);
  }, { devs: SW });
  const entry = (c: CliCtx, a: Args, on: boolean) => {
    const w = str(a, 'r').trim().toLowerCase().split(/\s+/);
    const bad = () => void c.out.push(INVALID, '! PacketShala: permit ip host 192.168.1.10 mac host 0001.4312.ab01');
    if (w[0] === 'request' || w[0] === 'response') w.shift();
    if (w.shift() !== 'ip') return bad();
    let [ip, wild] = ['0.0.0.0', '255.255.255.255'];
    if (w[0] === 'host') [ip, wild] = [w[1], '0.0.0.0'];
    else if (w[0] !== 'any') [ip, wild] = [w[0], w[1]];
    w.splice(0, w[0] === 'any' ? 1 : 2);
    if (w.shift() !== 'mac' || !isIp(ip) || !isIp(wild)) return bad();
    let [m, mw] = ['0000.0000.0000', 'ffff.ffff.ffff'];
    if (w[0] === 'host') [m, mw] = [w[1], '0000.0000.0000'];
    else if (w[0] !== 'any') [m, mw] = [w[0], w[1]];
    if (!isValidMac(m ?? '') || !isValidMac(mw ?? '')) return bad();
    const e = { action: str(a, 'x') as 'permit' | 'deny', ip, wild, mac: m, macWild: mw };
    const l = ios(c).arpAcls![c.s.sub];
    const same = (y: typeof e) => JSON.stringify(y) === JSON.stringify(e);
    ios(c).arpAcls![c.s.sub] = on ? [...l.filter((y) => !same(y)), e] : l.filter((y) => !same(y));
    bump(c);
  };
  cmd('arpacl', '{permit|deny}:x <rest:r>', (c, a) => entry(c, a, true));
  cmd('arpacl', 'no {permit|deny}:x <rest:r>', (c, a) => entry(c, a, false));
  cmd(EXEC, 'show arp access-list [<word:n>]', (c, a) => {
    for (const [n, l] of Object.entries(ios(c).arpAcls ?? {})) if (!a.n || a.n === n) c.out.push(`ARP access list ${n}`, ...l.map((e) => `    ${arpEntry(e)}`));
  }, { devs: SW });

  const bindIp = 'ip source binding <mac:m> vlan <num:v:1-4094> <ip:ip> interface <if:if>';
  cmd('config', bindIp, (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    const b = { mac: mac(str(a, 'm')), vlan: Number(a.v), ip: str(a, 'ip'), port: i.name };
    ios(c).srcBindings = [...(ios(c).srcBindings ?? []).filter((x) => x.mac !== b.mac), b];
    bump(c);
  }, { devs: SW });
  cmd('config', `no ${bindIp}`, (c, a) => {
    ios(c).srcBindings = (ios(c).srcBindings ?? []).filter((x) => !(x.mac === mac(str(a, 'm')) && x.ip === str(a, 'ip')));
    bump(c);
  }, { devs: SW });
  cmd(EXEC, 'show ip source binding', (c) => {
    c.out.push('MacAddress          IpAddress        Lease(sec)  Type           VLAN  Interface', '------------------  ---------------  ----------  -------------  ----  --------------------');
    const all = [...c.d.runtime.snoopBindings.map((b) => ({ ...b, t: 'dhcp-snooping' })), ...(ios(c).srcBindings ?? []).map((b) => ({ ...b, t: 'static' }))];
    for (const b of all) c.out.push(`${pad(b.mac.replace(/\./g, '').toUpperCase().replace(/(..)(?=.)/g, '$1:'), 20)}${pad(b.ip, 17)}${pad(b.t === 'static' ? 'infinite' : 86400, 12)}${pad(b.t, 15)}${pad(b.vlan, 6)}${b.port}`);
    c.out.push(`Total number of bindings: ${all.length}`);
  }, { devs: SW });
  cmd(EXEC, 'show ip verify source', (c) => {
    c.out.push('Interface  Filter-type  Filter-mode  IP-address       Mac-address        Vlan', '---------  -----------  -----------  ---------------  -----------------  ----');
    for (const i of c.d.interfaces) {
      if (!i.verifySource) continue;
      const b = [...c.d.runtime.snoopBindings, ...(ios(c).srcBindings ?? [])].filter((x) => x.port === i.name);
      for (const x of b.length ? b : [undefined]) c.out.push(`${pad(shortIfName(i.name), 11)}${pad(i.verifySource, 13)}${pad('active', 13)}${pad(x?.ip ?? 'deny-all', 17)}${pad(i.verifySource === 'ip-mac' && x ? x.mac : '', 19)}${x?.vlan ?? i.accessVlan ?? 1}`);
    }
  }, { devs: SW });

  const vlans = (c: CliCtx, only?: number) => ios(c).arpInspectionVlans.filter((v) => only === undefined || v === only);
  const showDai = (c: CliCtx, only?: number) => {
    const o = ios(c);
    const st = getState(c.topo);
    const v = vlans(c, only);
    const on = (w: string) => (o.arpValidate?.includes(w) ? 'Enabled' : 'Disabled');
    const n = (x: number) => c.d.runtime.dai?.[x] ?? { fwd: 0, drop: 0, dhcpDrop: 0, aclDrop: 0, dhcpOk: 0, aclOk: 0 };
    c.out.push('', `Source Mac Validation      : ${on('src-mac')}`, `Destination Mac Validation : ${on('dst-mac')}`, `IP Address Validation      : ${on('ip')}`, '', ' Vlan     Configuration    Operation   ACL Match          Static ACL', ' ----     -------------    ---------   ---------          ----------', ...v.map((x) => ` ${lpad(x, 4)}     Enabled          ${pad(st.vlansActive.get(c.d.id)?.has(x) ? 'Active' : 'Inactive', 12)}${pad(o.arpFilter?.[x] ?? '', 19)}${o.arpFilter?.[x] ? 'No' : ''}`), '', ' Vlan     ACL Logging      DHCP Logging      Probe Logging', ' ----     -----------      ------------      -------------', ...v.map((x) => ` ${lpad(x, 4)}     Deny             Deny              Off`), '', ' Vlan      Forwarded        Dropped     DHCP Drops      ACL Drops', ' ----      ---------        -------     ----------      ---------', ...v.map((x) => ` ${lpad(x, 4)}${lpad(n(x).fwd, 15)}${lpad(n(x).drop, 15)}${lpad(n(x).dhcpDrop, 15)}${lpad(n(x).aclDrop, 15)}`), '', ' Vlan   DHCP Permits    ACL Permits  Probe Permits   Source MAC Failures', ' ----   ------------    -----------  -------------   -------------------', ...v.map((x) => ` ${lpad(x, 4)}${lpad(n(x).dhcpOk, 15)}${lpad(n(x).aclOk, 15)}${lpad(0, 15)}${lpad(0, 22)}`));
  };
  cmd(EXEC, 'show ip arp inspection', (c) => showDai(c), { devs: SW });
  cmd(EXEC, 'show ip arp inspection vlan <num:v:1-4094>', (c, a) => showDai(c, Number(a.v)), { devs: SW });
  cmd(EXEC, 'show ip arp inspection statistics [vlan] [<num:v:1-4094>]', (c, a) => showDai(c, a.v === undefined ? undefined : Number(a.v)), { devs: SW });
  cmd('priv', 'clear ip arp inspection statistics', (c) => void delete c.d.runtime.dai, { devs: SW });
  cmd(EXEC, 'show ip arp inspection interfaces [<if:if>]', (c, a) => {
    c.out.push(' Interface        Trust State     Rate (pps)    Burst Interval', ' ---------------  -----------     ----------    --------------');
    for (const i of c.d.interfaces) if (i.switchport && i.kind !== 'vlan' && (!a.if || findIface(c.d, str(a, 'if')) === i)) c.out.push(` ${pad(shortIfName(i.name), 17)}${pad(i.arpInspTrust ? 'Trusted' : 'Untrusted', 16)}${lpad(i.arpRate === 0 || (i.arpInspTrust && i.arpRate === undefined) ? 'None' : i.arpRate ?? 15, 10)}${lpad(i.arpInspTrust ? 'N/A' : 1, 18)}`);
  }, { devs: SW });
}
export const arpEntry = (e: { action: string; ip: string; wild: string; mac: string; macWild: string }) => `${e.action} ip ${e.wild === '0.0.0.0' ? `host ${e.ip}` : e.wild === '255.255.255.255' ? 'any' : `${e.ip} ${e.wild}`} mac ${e.macWild === '0000.0000.0000' ? `host ${e.mac}` : e.macWild === 'ffff.ffff.ffff' ? 'any' : `${e.mac} ${e.macWild}`}`;

// ---------------------------------------------------------------------------
// "vlan database" (the old way to create VLANs, from privileged mode)
// ---------------------------------------------------------------------------
function registerVlanDb(cmd: Reg) {
  cmd('priv', 'vlan database', (c) => {
    c.out.push("% Warning: It is recommended to configure VLAN from config mode,", '  as VLAN database mode is being deprecated. Please consult user', '  documentation for configuring VTP/VLAN in config mode.');
    c.s.setMode('vlandb');
  });
  const put = (c: CliCtx, v: number, name?: string) => {
    if (!isSwitchType(c.d.type)) return void c.out.push('% PacketShala: this router has no switch ports, so it keeps no VLANs');
    if (vtpMode(c.d) === 'client') return void c.out.push('VTP VLAN configuration not allowed when device is in CLIENT mode.');
    const o = ios(c);
    const fresh = !o.vlans[v];
    o.vlans[v] = { ...(o.vlans[v] ?? {}), name: name ?? o.vlans[v]?.name ?? `VLAN${String(v).padStart(4, '0')}` };
    c.out.push(fresh ? `VLAN ${v} added:` : `VLAN ${v} modified:`, `    Name: ${o.vlans[v].name}`);
    vtpChanged(c.d);
    bump(c);
  };
  cmd('vlandb', 'vlan <num:v:1-1005>', (c, a) => put(c, Number(a.v)));
  cmd('vlandb', 'vlan <num:v:1-1005> name <word:n>', (c, a) => put(c, Number(a.v), str(a, 'n')));
  cmd('vlandb', 'no vlan <num:v:1-1005>', (c, a) => {
    if (Number(a.v) === 1) return void c.out.push('A default VLAN may not be deleted.');
    delete ios(c).vlans[Number(a.v)];
    c.out.push(`Deleting VLAN ${a.v}...`);
    vtpChanged(c.d);
    bump(c);
  });
  const pass = (p: string) => cmd('vlandb', p, (c) => c.s.runAsConfig(c.s.history.at(-1) ?? '', c.out));
  pass('vtp domain <word:d>');
  pass('vtp password <word:p>');
  pass('no vtp password');
  cmd('vlandb', 'vtp {server|client|transparent}:m', (c, a) => c.s.runAsConfig(`vtp mode ${str(a, 'm')}`, c.out));
  cmd('vlandb', 'no vtp {client|transparent}', (c) => c.s.runAsConfig('vtp mode server', c.out));
  cmd('vlandb', 'vtp v2-mode', (c) => c.s.runAsConfig('vtp version 2', c.out));
  cmd('vlandb', 'no vtp v2-mode', (c) => c.s.runAsConfig('vtp version 1', c.out));
  cmd('vlandb', 'show', (c) => c.out.push(Object.entries(ios(c).vlans).map(([v, x]) => `  VLAN ISL Id: ${v}\n    Name: ${x.name}\n    Media Type: Ethernet\n    VLAN 802.10 Id: ${100000 + Number(v)}\n    State: Operational\n    MTU: 1500`).join('\n\n')));
  cmd('vlandb', 'apply', (c) => c.out.push('APPLY completed.'));
  cmd('vlandb', 'abort', (c) => {
    c.out.push('Aborting....', '! PacketShala: changes in this mode are used at once, they are not taken back');
    c.s.setMode('priv');
  });
  cmd('vlandb', '{exit|end}', (c) => {
    c.out.push('APPLY completed.', 'Exiting....');
    c.s.setMode('priv');
  });
}
