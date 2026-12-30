// running-config / startup-config text generation + password encodings
import { flowIfLines, flowLines } from './flowcmd';
import { asaConfig } from './asa';
import { securityIfLines, securityLines } from './security';
import { pppPoolLines, wanIfLines, wanLines } from './wan';
import { qosIfLines, qosLines, queueListLines } from './qos';
import { mstIfLines, mstLines } from './mst';
import { distLines, extraLines, ifaceExtraLines, trackLines, vrfLines } from './extras';
import { glbpLines } from './fhrpmore';
import { natMoreLines } from './natmore';
import { ifaceRouting6, ospf6Lines, routing6Lines } from './ipv6rt';
import { voiceLines } from './voice';
import type { Device, Iface, IosConfig } from '../types';
import { entryText } from '../acl';
import { hostOf, ifOrder, isSwitchType } from '../devices';
import { type5 } from '../md5crypt';
import { aaaLines, fhrpLines, l2ExtraLines } from './ccna2';
import { bgpLines, mapLines, ospfAreaLines, ospfIfaceLines, redistLine } from './routing';
import { cryptoLines, tunnelLines } from './vpn';
import { services6Lines, ifaceServices6 } from './services2';
import { privLines } from './levels';
import { ifaceMoreLines, NAT_TIMERS, poolLines } from './ipmore';
import { arpEntry } from './switching2';
import { vtyRuns } from './lines';
import { SEVERITY } from '../console';
import { shortVersion } from '../images';

const XLAT = 'dsfd;kfoA,.iyewrkldJKDHSUBsgvca69834ncxv9873254k;fg87';

/** Cisco "type 7" reversible encoding (the real, well-known algorithm) */
export function type7Encode(pw: string): string {
  const seed = [...pw].reduce((s, c) => s + c.charCodeAt(0), 0) % 16;
  let out = seed.toString().padStart(2, '0');
  for (let i = 0; i < pw.length; i++) out += (pw.charCodeAt(i) ^ XLAT.charCodeAt((seed + i) % XLAT.length)).toString(16).toUpperCase().padStart(2, '0');
  return out;
}

export function type7Decode(enc: string): string {
  const seed = Number(enc.slice(0, 2));
  let out = '';
  for (let i = 2, j = 0; i < enc.length; i += 2, j++) out += String.fromCharCode(parseInt(enc.slice(i, i + 2), 16) ^ XLAT.charCodeAt((seed + j) % XLAT.length));
  return out;
}

function pwLine(ios: IosConfig, pw: string) {
  return ios.servicePwdEnc ? `7 ${type7Encode(pw)}` : pw;
}

function ifaceLines(d: Device, i: Iface): string[] {
  const L: string[] = [];
  const sw = isSwitchType(d.type);
  if (i.description) L.push(` description ${i.description}`);
  if (i.kind === 'subif' && i.encapVlan !== undefined) L.push(` encapsulation dot1Q ${i.encapVlan}${i.encapNative ? ' native' : ''}`);
  if (i.zone) L.push(` nameif ${i.zone}`);
  if (i.securityLevel !== undefined) L.push(` security-level ${i.securityLevel}`);
  if (sw && i.switchport && i.kind !== 'vlan') {
    if (i.swMode === 'trunk' && d.type === 'l3switch') L.push(' switchport trunk encapsulation dot1q');
    if ((i.nativeVlan ?? 1) !== 1) L.push(` switchport trunk native vlan ${i.nativeVlan}`);
    if (i.allowedVlans && i.allowedVlans !== 'all') L.push(` switchport trunk allowed vlan ${i.allowedVlans}`);
    if ((i.accessVlan ?? 1) !== 1) L.push(` switchport access vlan ${i.accessVlan}`);
    if (i.voiceVlan) L.push(` switchport voice vlan ${i.voiceVlan}`);
    if (i.swMode === 'access') L.push(' switchport mode access');
    else if (i.swMode === 'trunk') L.push(' switchport mode trunk');
    else if (i.swMode === 'dynamic desirable') L.push(' switchport mode dynamic desirable');
    if (i.nonegotiate) L.push(' switchport nonegotiate');
    const ps = i.portSecurity;
    if (ps?.enabled) {
      L.push(' switchport port-security');
      if (ps.max !== 1) L.push(` switchport port-security maximum ${ps.max}`);
      if (ps.violation !== 'shutdown') L.push(` switchport port-security violation ${ps.violation}`);
      if (ps.sticky) L.push(' switchport port-security mac-address sticky');
      for (const m of ps.macs) L.push(` switchport port-security mac-address ${ps.sticky ? 'sticky ' : ''}${m}`);
    }
  }
  if (sw && !i.switchport && (i.kind === 'eth' || i.kind === 'portchannel')) L.push(' no switchport');
  if (i.vrf) L.push(d.ios!.vrfs?.find((v) => v.name === i.vrf)?.old ? ` ip vrf forwarding ${i.vrf}` : ` vrf forwarding ${i.vrf}`);
  for (const x of i.secondary ?? []) L.push(` ip address ${x.ip} ${x.mask} secondary`);
  if (i.dhcpClient) L.push(' ip address dhcp');
  else if (i.negotiated) L.push(' ip address negotiated');
  else if (i.unnumbered) L.push(` ip unnumbered ${i.unnumbered}`);
  else if (i.ip && i.mask) L.push(` ip address ${i.ip} ${i.mask}`);
  else if (!(sw && i.switchport && i.kind !== 'vlan') && d.type !== 'wrouter') L.push(' no ip address');
  for (const h of i.helpers || []) L.push(` ip helper-address ${h}`);
  if (i.aclIn) L.push(` ip access-group ${i.aclIn} in`);
  if (i.aclOut) L.push(` ip access-group ${i.aclOut} out`);
  if (i.nat) L.push(` ip nat ${i.nat}`);
  L.push(...ifaceExtraLines(i), ...flowIfLines(i), ...qosIfLines(i));
  if (i.natptPrefix) L.push(` ipv6 nat prefix ${i.natptPrefix.prefix}${i.natptPrefix.mapped ? ' v4-mapped' : ''}${i.natptPrefix.acl ? ' ' + i.natptPrefix.acl : ''}`);
  else if (i.natpt) L.push(' ipv6 nat');
  if (i.ospfCost) L.push(` ip ospf cost ${i.ospfCost}`);
  if (i.ospfPriority !== undefined) L.push(` ip ospf priority ${i.ospfPriority}`);
  if (i.ospfHello) L.push(` ip ospf hello-interval ${i.ospfHello}`);
  if (i.ospfDead) L.push(` ip ospf dead-interval ${i.ospfDead}`);
  L.push(...ospfIfaceLines(i));
  L.push(...ifaceMoreLines(d, i));
  if (i.dhcpSnoopTrust) L.push(' ip dhcp snooping trust');
  if (i.arpInspTrust) L.push(' ip arp inspection trust');
  L.push(...ifaceLines6(i), ...ifaceServices6(i));
  L.push(...fhrpLines(i), ...glbpLines(i), ...l2ExtraLines(i));
  if (i.channelGroup) L.push(` channel-group ${i.channelGroup.id} mode ${i.channelGroup.mode}`);
  if (i.speedSetting && i.speedSetting !== 'auto') L.push(` speed ${i.speedSetting}`);
  if (i.duplexSetting && i.duplexSetting !== 'auto') L.push(` duplex ${i.duplexSetting}`);
  if (i.encap === 'ppp' && !i.name.startsWith('Virtual')) L.push(' encapsulation ppp');
  if (i.encap === 'frame-relay') L.push(` encapsulation frame-relay${i.frIetf ? ' ietf' : ''}`);
  L.push(...wanIfLines(i), ...securityIfLines(i));
  if (i.pppAuth?.length) L.push(` ppp authentication ${i.pppAuth.join(' ')}${i.pppList ? ' ' + i.pppList : ''}`);
  if (i.papSent) L.push(` ppp pap sent-username ${i.papSent.user} password 0 ${i.papSent.password}`);
  if (i.clockRate) L.push(` clock rate ${i.clockRate}`);
  if (i.bandwidthSet) L.push(` bandwidth ${i.bandwidth}`);
  if (i.cdp === false) L.push(' no cdp enable');
  if (i.portfast) L.push(' spanning-tree portfast');
  if (i.bpduguard) L.push(' spanning-tree bpduguard enable');
  if (i.bpdufilter) L.push(' spanning-tree bpdufilter enable');
  if (i.stpGuard) L.push(` spanning-tree guard ${i.stpGuard}`);
  if (i.stpCost) L.push(` spanning-tree cost ${i.stpCost}`);
  if (i.stpPortPriority !== undefined) L.push(` spanning-tree port-priority ${i.stpPortPriority}`);
  L.push(...mstIfLines(i));
  L.push(...tunnelLines(i));
  for (const x of i.extra || []) L.push(` ${x}`);
  if (i.shutdown) L.push(' shutdown');
  return L;
}

export function runningConfig(d: Device, ios: IosConfig = d.ios!, ifaces: Iface[] = d.interfaces, name = hostOf(d)): string {
  if (ios.asa) return asaConfig(d, ios, ifaces, name);
  const L: string[] = [];
  L.push('Building configuration...', '', 'Current configuration : 0 bytes', '!', `version ${shortVersion(d)}`);
  const service = (x: string) => /^(no )?service /.test(x);
  const stp = (x: string) => isSwitchType(d.type) && x.startsWith('spanning-tree ');
  for (const x of ios.extraLines) if (service(x)) L.push(x);
  if (ios.noDhcpService) L.push('no service dhcp');
  L.push(ios.servicePwdEnc ? 'service password-encryption' : 'no service password-encryption', '!', `hostname ${name}`, '!');
  for (const b of ios.bootSystem ?? []) L.push(`boot system ${b}`);
  if (ios.bootSystem?.length) L.push('!');
  const before = L.length;
  if (ios.minPasswordLength) L.push(`security passwords min-length ${ios.minPasswordLength}`);
  L.push(...logTop(ios));
  if (ios.enableSecret) L.push(`enable secret 5 ${type5(ios.enableSecret)}`);
  for (const [n, x] of Object.entries(ios.enableLevels ?? {})) if (x.secret) L.push(`enable secret level ${n} 5 ${type5(x.secret)}`);
  if (ios.enablePassword) L.push(`enable password ${pwLine(ios, ios.enablePassword)}`);
  for (const [n, x] of Object.entries(ios.enableLevels ?? {})) if (x.password) L.push(`enable password level ${n} ${pwLine(ios, x.password)}`);
  if (L.length > before) L.push('!');
  if (ios.loginBlock) L.push(`login block-for ${ios.loginBlock.blockFor} attempts ${ios.loginBlock.attempts} within ${ios.loginBlock.within}`);
  if (ios.loginDelay) L.push(`login delay ${ios.loginDelay}`);
  if (ios.quietAcl) L.push(`login quiet-mode access-class ${ios.quietAcl}`);
  if (ios.loginLog?.fail) L.push('login on-failure log');
  if (ios.loginLog?.ok) L.push('login on-success log');
  const aaa = aaaLines(d.ios === ios ? d : { ...d, ios });
  if (aaa.top.length) L.push(...aaa.top, '!');
  for (const e of ios.dhcpExcluded) L.push(`ip dhcp excluded-address ${e.start}${e.end !== e.start ? ' ' + e.end : ''}`);
  if (ios.dhcpExcluded.length) L.push('!');
  if (ios.dhcpPing !== undefined) L.push(`ip dhcp ping packets ${ios.dhcpPing}`, '!');
  for (const p of ios.dhcpPools) L.push(...poolLines(p), '!');
  if (ios.dhcpSnooping) {
    if (ios.dhcpSnoopingVlans.length) L.push(`ip dhcp snooping vlan ${ios.dhcpSnoopingVlans.join(',')}`);
    L.push('ip dhcp snooping', '!');
  }
  if (ios.arpInspectionVlans.length) L.push(`ip arp inspection vlan ${ios.arpInspectionVlans.join(',')}`);
  if (ios.arpValidate?.length) L.push(`ip arp inspection validate ${ios.arpValidate.join(' ')}`);
  for (const [v, n] of Object.entries(ios.arpFilter ?? {})) L.push(`ip arp inspection filter ${n} vlan ${v}`);
  for (const b of ios.srcBindings ?? []) L.push(`ip source binding ${b.mac} vlan ${b.vlan} ${b.ip} interface ${b.port}`);
  if (L.at(-1) !== '!') L.push('!');
  if (!ios.domainLookup) L.push('no ip domain-lookup');
  if (ios.domainName) L.push(`ip domain-name ${ios.domainName}`);
  for (const n of ios.nameServers) L.push(`ip name-server ${n}`);
  for (const [h, ip] of Object.entries(ios.hosts)) L.push(`ip host ${h} ${ip}`);
  if (d.type === 'l3switch' && ios.ipRouting) L.push('ip routing');
  L.push(...vrfLines(ios));
  if (ios.ipv6Routing) L.push('ipv6 unicast-routing');
  // before the interfaces: the same words also exist on an interface
  if (ios.natpt?.prefix) L.push(`ipv6 nat prefix ${ios.natpt.prefix}`);
  if (ios.sshVersion && (ios.sshFixed || (ios.rsaBits && ios.sshVersion === 2))) L.push(`ip ssh version ${ios.sshVersion}`);
  if (ios.sshTimeout !== undefined) L.push(`ip ssh time-out ${ios.sshTimeout}`);
  if (ios.sshRetries !== undefined) L.push(`ip ssh authentication-retries ${ios.sshRetries}`);
  if (ios.sshSource) L.push(`ip ssh source-interface ${ios.sshSource}`);
  if (ios.telnetSource) L.push(`ip telnet source-interface ${ios.telnetSource}`);
  L.push('!', ...viewLines(ios));
  for (const u of ios.users) {
    const pr = u.privilege !== 1 ? ` privilege ${u.privilege}` : '';
    if (u.password === undefined) L.push(`username ${u.name}${pr}`);
    else if (u.secret) L.push(`username ${u.name}${pr} secret 5 ${type5(u.password)}`);
    else L.push(`username ${u.name}${pr} password ${pwLine(ios, u.password)}`);
  }
  if (ios.users.length) L.push('!');
  if (ios.scpServer) L.push('ip scp server enable');
  if (ios.ftpUser) L.push(`ip ftp username ${ios.ftpUser}`);
  if (ios.ftpPass) L.push(`ip ftp password ${pwLine(ios, ios.ftpPass)}`);
  L.push(...trackLines(ios));
  for (const [n, p] of Object.entries(ios.raGuardPolicies || {})) L.push(`ipv6 nd raguard policy ${n}`, ` device-role ${p.role}`, ...(p.trusted ? [' trusted-port'] : []), '!');
  if (ios.vtpMode) L.push(`vtp mode ${ios.vtpMode}`);
  if (ios.vtpDomain) L.push(`vtp domain ${ios.vtpDomain}`);
  // the VLANs are part of the configuration only when VTP does not carry them
  if (isSwitchType(d.type) && ios.vtpMode === 'transparent') for (const [v, x] of Object.entries(ios.vlans)) if (v !== '1') L.push('!', `vlan ${v}`, ...(x.name === `VLAN${v.padStart(4, '0')}` ? [] : [` name ${x.name}`]), ...(x.rspan ? [' remote-span'] : []), ...(x.shutdown ? [' shutdown'] : []));
  if (isSwitchType(d.type)) {
    L.push(`spanning-tree mode ${ios.stpMode}`, 'spanning-tree extend system-id');
    for (const x of ios.extraLines) if (stp(x)) L.push(x);
    L.push(...mstLines(ios));
    for (const [v, p] of Object.entries(ios.stpPriority)) L.push(`spanning-tree vlan ${v} priority ${p}`);
    for (const [v, x] of Object.entries(ios.stpTimers ?? {})) {
      if (x.hello !== undefined) L.push(`spanning-tree vlan ${v} hello-time ${x.hello}`);
      if (x.fwd !== undefined) L.push(`spanning-tree vlan ${v} forward-time ${x.fwd}`);
      if (x.age !== undefined) L.push(`spanning-tree vlan ${v} max-age ${x.age}`);
    }
    L.push('!');
  }
  L.push(...qosLines(ios), ...wanLines(ios), ...securityLines(ios));
  const vpn = cryptoLines(ios);
  if (vpn.length) L.push(...vpn, '!');
  for (const i of ifOrder(d, ifaces)) {
    L.push(`interface ${i.name}${i.frType ? ` ${i.frType}` : ''}`);
    L.push(...ifaceLines(d, i));
    L.push('!');
  }
  for (const o of ios.ospf) {
    L.push(`router ospf ${o.pid}`);
    if (o.routerId) L.push(` router-id ${o.routerId}`);
    L.push(o.noLog ? ' no log-adjacency-changes' : ' log-adjacency-changes');
    if (o.refBw) L.push(` auto-cost reference-bandwidth ${o.refBw}`);
    L.push(...ospfAreaLines(o));
    if (o.passiveDefault) {
      L.push(' passive-interface default');
      for (const p of o.passive) L.push(` no passive-interface ${p}`);
    } else for (const p of o.passive) L.push(` passive-interface ${p}`);
    for (const n of o.networks) L.push(` network ${n.ip} ${n.wildcard} area ${n.area}`);
    L.push(...distLines(o.dist));
    if (o.defaultOriginate) L.push(` default-information originate${ios.extraLines.includes('__ospf_default_always') ? ' always' : ''}${o.defaultOriginateMetric !== undefined ? ` metric ${o.defaultOriginateMetric}` : ''}${o.defaultOriginateType ? ` metric-type ${o.defaultOriginateType}` : ''}`);
    L.push('!');
  }
  for (const [n, p] of Object.entries(ios.nat.pools)) L.push(`ip nat pool ${n} ${p.start} ${p.end} netmask ${p.mask}`);
  for (const x of ios.nat.dynamics) {
    if (x.iface) L.push(`ip nat inside source list ${x.acl} interface ${x.iface} overload`);
    else L.push(`ip nat inside source list ${x.acl} pool ${x.pool}${x.overload ? ' overload' : ''}`);
  }
  for (const [w, k] of NAT_TIMERS) if (ios.natTimeout?.[k] !== undefined) L.push(`ip nat translation ${w} ${ios.natTimeout[k] === -1 ? 'never' : ios.natTimeout[k]}`);
  for (const s of ios.nat.statics) L.push(s.proto ? `ip nat inside source static ${s.proto} ${s.local} ${s.lport} ${s.iface ? 'interface ' + s.iface : s.global} ${s.gport}` : `ip nat inside source static ${s.local} ${s.global}`);
  L.push(...natMoreLines(ios), ...pppPoolLines(ios));
  if (d.type !== 'switch') L.push(ios.noIpClassless ? 'no ip classless' : 'ip classless');
  for (const n of ios.defaultNetworks ?? []) L.push(`ip default-network ${n}`);
  if (ios.http) L.push('ip http server');
  if (ios.https) L.push('ip http secure-server');
  if (ios.noForwardUdp?.length === 8) L.push('no ip forward-protocol udp');
  else for (const n of ios.noForwardUdp ?? []) L.push(`no ip forward-protocol udp ${n}`);
  for (const n of ios.forwardUdp ?? []) L.push(`ip forward-protocol udp ${n}`);
  for (const r of ios.staticRoutes) L.push(`ip route ${r.vrf ? `vrf ${r.vrf} ` : ''}${r.prefix} ${r.mask}${r.iface ? ' ' + r.iface : ''}${r.nextHop ? ' ' + r.nextHop : ''}${r.ad !== 1 ? ' ' + r.ad : ''}${r.tag !== undefined ? ` tag ${r.tag}` : ''}${r.name ? ` name ${r.name}` : ''}${r.track !== undefined ? ` track ${r.track}` : ''}${r.permanent ? ' permanent' : ''}`);
  for (const a of ios.arps ?? []) L.push(`arp ${a.ip} ${a.mac} ARPA`);
  if (ios.macAging !== undefined) L.push(`mac address-table aging-time ${ios.macAging}`);
  for (const m of ios.macStatics ?? []) L.push(`mac address-table static ${m.mac} vlan ${m.vlan} ${m.port ? `interface ${m.port}` : 'drop'}`);
  if (ios.defaultGateway) L.push(`ip default-gateway ${ios.defaultGateway}`);
  L.push('!');
  L.push(...globalLines6(d));
  L.push(...eigrpLines(d));
  L.push(...ripLines(d));
  L.push(...bgpLines({ ...d, ios }));
  L.push(...mapLines(ios));
  L.push(...extraLines(ios), ...queueListLines(ios), ...flowLines(ios));
  L.push(...services6Lines(ios));
  for (const acl of Object.values(ios.acls)) {
    if (acl.numbered) {
      for (const e of acl.entries) L.push(`access-list ${acl.name} ${entryText(acl, e)}`);
    } else {
      L.push(`ip access-list ${acl.type} ${acl.name}`);
      for (const e of acl.entries) L.push(` ${entryText(acl, e)}`);
    }
  }
  if (Object.keys(ios.acls).length) L.push('!');
  for (const [n, l] of Object.entries(ios.arpAcls ?? {})) L.push(`arp access-list ${n}`, ...l.map((e) => ` ${arpEntry(e)}`), '!');
  L.push(...voiceLines(ios));
  if (aaa.servers.length) L.push(...aaa.servers, '!');
  for (const x of ios.extraLines) if (!x.startsWith('__') && !service(x) && !stp(x)) L.push(x);
  L.push(...logBottom(ios), ...snmpLines(ios));
  if (!ios.cdpRun) L.push('no cdp run');
  if (ios.cdpTimer) L.push(`cdp timer ${ios.cdpTimer}`);
  if (ios.cdpHold) L.push(`cdp holdtime ${ios.cdpHold}`);
  if (ios.lldpRun) L.push('lldp run');
  if (ios.lldpTimer) L.push(`lldp timer ${ios.lldpTimer}`);
  if (ios.lldpHold) L.push(`lldp holdtime ${ios.lldpHold}`);
  if (ios.bannerExec) L.push(`banner exec ^C${ios.bannerExec}^C`);
  if (ios.bannerLogin) L.push(`banner login ^C${ios.bannerLogin}^C`);
  if (ios.banner) L.push(`banner motd ^C${ios.banner}^C`);
  for (const [n, x] of Object.entries(ios.aliases ?? {})) L.push(`alias exec ${n} ${x}`);
  L.push(...privLines(ios), '!');
  const line = (vty: boolean, l: IosConfig['lineCon']): string[] => {
    const L: string[] = [];
    if (l.sessionLimit !== undefined) L.push(` session-limit ${l.sessionLimit}`);
    if (l.accessClass) L.push(` access-class ${l.accessClass} in`);
    if (l.accessClassOut) L.push(` access-class ${l.accessClassOut} out`);
    if (l.execTimeout) L.push(` exec-timeout ${l.execTimeout}`);
    if (l.privilege !== undefined) L.push(` privilege level ${l.privilege}`);
    if (l.password) L.push(` password ${pwLine(ios, l.password)}`);
    if (l.accessClass6) L.push(` ipv6 access-class ${l.accessClass6} in`);
    if (l.sync) L.push(' logging synchronous');
    if (ios.aaaNewModel) {
      if (l.aaaList) L.push(` login authentication ${l.aaaList}`);
    } else if (l.login === 'login') L.push(' login');
    else if (l.login === 'local') L.push(' login local');
    else if (vty) L.push(' no login');
    if (l.history !== undefined) L.push(l.history ? ` history size ${l.history}` : ' no history');
    if (l.noExec) L.push(' no exec');
    if (l.noMotd) L.push(' no motd-banner');
    if (vty && l.transport !== 'all') L.push(` transport input ${l.transport}`);
    if (l.transportOut) L.push(` transport output ${l.transportOut === 'all' ? 'all' : l.transportOut}`);
    const p = l.port ?? {};
    if (p.speed !== undefined) L.push(` speed ${p.speed}`);
    if (p.data) L.push(` databits ${p.data}`);
    if (p.parity) L.push(` parity ${p.parity}`);
    if (p.stop) L.push(` stopbits ${p.stop}`);
    if (p.flow) L.push(` flowcontrol ${p.flow}`);
    for (const x of l.extra ?? []) L.push(` ${x}`);
    return L;
  };
  L.push('line con 0', ...line(false, ios.lineCon));
  L.push('!');
  if (!isSwitchType(d.type)) {
    L.push('line aux 0', ...line(false, ios.lineAux ?? { login: 'none', transport: 'none' }));
    L.push('!');
  }
  const runs: { a: number; b: number; l: string[] }[] = [];
  for (const r of vtyRuns(d, ios)) {
    const l = line(true, r.cfg);
    const last = runs.at(-1);
    if (last && r.a !== 5 && last.l.join('\n') === l.join('\n')) last.b = r.b;
    else runs.push({ a: r.a, b: r.b, l });
  }
  for (const r of runs) L.push(r.a === r.b ? `line vty ${r.a}` : `line vty ${r.a} ${r.b}`, ...r.l);
  L.push('!', ...ntpLines(ios), '!', 'end');
  const k = L.indexOf('Current configuration : 0 bytes');
  L[k] = `Current configuration : ${L.slice(k + 1).reduce((n, x) => n + x.length + 1, 0)} bytes`;
  return L.join('\n');
}

const lvl = (n: number) => SEVERITY[n];
function logTop(o: IosConfig): string[] {
  const c = o.log ?? {};
  const L: string[] = [];
  if (c.off) L.push('no logging on');
  if (c.buffer === false) L.push('no logging buffered');
  else if (c.size || c.buffer !== undefined) L.push(`logging buffered${c.size ? ' ' + c.size : ''}${c.buffer !== undefined && c.buffer !== 7 ? ' ' + lvl(c.buffer) : ''}`);
  if (c.console === false) L.push('no logging console');
  else if (c.console !== undefined) L.push(`logging console ${lvl(c.console)}`);
  if (c.monitor === false) L.push('no logging monitor');
  else if (c.monitor !== undefined) L.push(`logging monitor ${lvl(c.monitor)}`);
  if (c.userinfo) L.push('logging userinfo');
  if (o.zone) L.push(`clock timezone ${o.zone.name} ${Object.is(o.zone.h, -0) ? '-0' : o.zone.h} ${o.zone.m}`);
  const s = o.summer;
  if (s) {
    const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const p = (r: string[]) => `${r[0]} ${D[Number(r[1])]} ${M[Number(r[2])]} ${r[3]}:${r[4]}`;
    const dt = (x: number) => {
      const t = new Date(x);
      return `${M[t.getUTCMonth()]} ${t.getUTCDate()} ${t.getUTCFullYear()} ${t.getUTCHours()}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
    };
    L.push(`clock summer-time ${s.name} ${s.from ? `date ${dt(s.from)} ${dt(s.to!)}` : `recurring${s.rule ? ` ${p(s.rule)} ${p(s.rule.slice(5))}${s.min ? ' ' + s.min : ''}` : ''}`}`);
  }
  return L;
}
function logBottom(o: IosConfig): string[] {
  const c = o.log ?? {};
  const L: string[] = [];
  if (c.trap === false) L.push('no logging trap');
  else if (c.trap !== undefined && c.trap !== 6) L.push(`logging trap ${lvl(c.trap)}`);
  if (c.facility) L.push(`logging facility ${c.facility}`);
  if (c.source) L.push(`logging source-interface ${c.source}`);
  for (const h of o.loggingHosts) L.push(`logging host ${h}`);
  return L;
}
function snmpLines(o: IosConfig): string[] {
  const s = o.snmp ?? {};
  const L: string[] = [];
  for (const g of s.groups ?? []) L.push(`snmp-server group ${g.name} v3 ${g.level}${g.read ? ` read ${g.read}` : ''}${g.write ? ` write ${g.write}` : ''}${g.acl ? ` access ${g.acl}` : ''}`);
  for (const v of s.views ?? []) L.push(`snmp-server view ${v.name} ${v.oid} ${v.how}`);
  for (const c of o.snmpCommunities) L.push(`snmp-server community ${c.name}${c.view ? ` view ${c.view}` : ''} ${c.mode}${c.acl ? ' ' + c.acl : ''}`);
  for (const u of s.users ?? []) L.push(`snmp-server user ${u.name} ${u.group} v3${u.auth ? ` auth ${u.auth} ${u.authKey}` : ''}${u.priv ? ` priv ${u.priv} ${u.privKey}` : ''}`);
  if (s.location) L.push(`snmp-server location ${s.location}`);
  if (s.contact) L.push(`snmp-server contact ${s.contact}`);
  if (s.chassis) L.push(`snmp-server chassis-id ${s.chassis}`);
  if (s.source) L.push(`snmp-server trap-source ${s.source}`);
  for (const t of s.traps ?? []) L.push(`snmp-server enable traps${t ? ' ' + t : ''}`);
  for (const h of s.hosts ?? []) L.push(`snmp-server host ${h.ip}${h.kind === 'informs' ? ' informs' : ''}${h.version === '1' ? '' : ` version ${h.version}`} ${h.community}`);
  return L;
}
function ntpLines(o: IosConfig): string[] {
  const n = o.ntp ?? {};
  const L: string[] = [];
  for (const k of n.keys ?? []) L.push(`ntp authentication-key ${k.id} md5 ${type7Encode(k.key)} 7`);
  if (n.auth) L.push('ntp authenticate');
  for (const k of n.trusted ?? []) L.push(`ntp trusted-key ${k}`);
  if (n.source) L.push(`ntp source ${n.source}`);
  if (n.master) L.push(`ntp master ${n.master}`);
  if (n.calendar) L.push('ntp update-calendar');
  for (const s of o.ntpServers) L.push(`ntp server ${s}${n.serverKeys?.[s] !== undefined ? ` key ${n.serverKeys[s]}` : ''}${n.prefer === s ? ' prefer' : ''}`);
  return L;
}
function viewLines(o: IosConfig): string[] {
  const L: string[] = [];
  for (const v of o.views ?? []) {
    L.push(`parser view ${v.name}${v.superview ? ' superview' : ''}`);
    if (v.secret) L.push(` secret 5 ${type5(v.secret)}`);
    for (const c of v.cmds) L.push(c.mode === 'view' ? ` view ${c.cmd}` : ` commands ${c.mode} ${c.how}${c.all ? ' all' : ''} ${c.cmd}`);
    L.push('!');
  }
  const a = o.archive;
  if (a) L.push('archive', ...(a.path ? [` path ${a.path}`] : []), ...(a.max ? [` maximum ${a.max}`] : []), ...(a.write ? [' write-memory'] : []), ...(a.period ? [` time-period ${a.period}`] : []), '!');
  if (o.secure?.image) L.push('secure boot-image');
  if (o.secure?.config) L.push('secure boot-config');
  return L;
}

function ifaceLines6(i: Iface): string[] {
  const L: string[] = [];
  for (const v6 of i.ipv6 || []) L.push(` ipv6 address ${v6}`);
  if (i.ipv6Autoconfig) L.push(` ipv6 address autoconfig${i.ipv6AutoDef ? ' default' : ''}`);
  if (i.ipv6Enable) L.push(' ipv6 enable');
  if (i.ospf6) L.push(` ipv6 ospf ${i.ospf6.pid} area ${i.ospf6.area}${i.ospf6.inst ? ` instance ${i.ospf6.inst}` : ''}`);
  if (i.ospf6Cost) L.push(` ipv6 ospf cost ${i.ospf6Cost}`);
  if (i.ospf6Priority !== undefined) L.push(` ipv6 ospf priority ${i.ospf6Priority}`);
  if (i.ospf6Hello) L.push(` ipv6 ospf hello-interval ${i.ospf6Hello}`);
  if (i.ospf6Dead) L.push(` ipv6 ospf dead-interval ${i.ospf6Dead}`);
  L.push(...ifaceRouting6(i));
  return L;
}

function globalLines6(d: Device): string[] {
  const o = d.ios!;
  const L: string[] = [];
  for (const r of o.ipv6Routes || []) L.push(`ipv6 route ${r.prefix}/${r.len}${r.iface ? ' ' + r.iface : ''}${r.nextHop ? ' ' + r.nextHop : ''}${r.ad !== 1 ? ' ' + r.ad : ''}`);
  for (const p of o.ospf6 || []) {
    L.push(`ipv6 router ospf ${p.pid}`);
    if (p.routerId) L.push(` router-id ${p.routerId}`);
    if (p.passiveDefault) {
      L.push(' passive-interface default');
      for (const x of p.passive) L.push(` no passive-interface ${x}`);
    } else for (const x of p.passive) L.push(` passive-interface ${x}`);
    if (p.defaultOriginate) L.push(` default-information originate${p.defaultAlways ? ' always' : ''}${p.defaultOriginateMetric !== undefined ? ` metric ${p.defaultOriginateMetric}` : ''}${p.defaultOriginateType === 1 ? ' metric-type 1' : ''}`);
    L.push(...ospf6Lines(p), '!');
  }
  L.push(...routing6Lines(o));
  return L;
}


function ripLines(d: Device): string[] {
  const p = d.ios!.rip;
  if (!p) return [];
  const L = ['router rip'];
  if (p.version) L.push(` version ${p.version}`);
  if (p.timers) L.push(` timers basic ${p.timers.join(' ')}`);
  if (p.maxPaths) L.push(` maximum-paths ${p.maxPaths}`);
  if (p.passiveDefault) {
    L.push(' passive-interface default');
    for (const x of p.passive) L.push(` no passive-interface ${x}`);
  } else for (const x of p.passive) L.push(` passive-interface ${x}`);
  for (const n of p.networks) L.push(` network ${n}`);
  L.push(...distLines(p.dist));
  for (const r of p.redist || []) L.push(redistLine('rip', r));
  if (p.defaultMetric) L.push(` default-metric ${p.defaultMetric}`);
  if (p.distance) L.push(` distance ${p.distance}`);
  if (p.defaultOriginate) L.push(' default-information originate');
  if (p.autoSummary === false) L.push(' no auto-summary');
  L.push('!');
  return L;
}

function eigrpLines(d: Device): string[] {
  const L: string[] = [];
  for (const p of d.ios!.eigrp || []) {
    L.push(`router eigrp ${p.asn}`);
    if (p.routerId) L.push(` eigrp router-id ${p.routerId}`);
    if (p.passiveDefault) {
      L.push(' passive-interface default');
      for (const x of p.passive) L.push(` no passive-interface ${x}`);
    } else for (const x of p.passive) L.push(` passive-interface ${x}`);
    for (const n of p.networks) L.push(` network ${n.ip}${n.wildcard ? ' ' + n.wildcard : ''}`);
    L.push(...distLines(p.dist));
    for (const r of p.redist || []) L.push(redistLine('eigrp', r));
    if (p.defaultMetric) L.push(` default-metric ${p.defaultMetric.join(' ')}`);
    if (p.distance) L.push(` distance eigrp ${p.distance.join(' ')}`);
    if (p.variance && p.variance > 1) L.push(` variance ${p.variance}`);
    if (p.maxPaths) L.push(` maximum-paths ${p.maxPaths}`);
    if (p.weights) L.push(` metric weights 0 ${p.weights.join(' ')}`);
    if (p.stub) L.push(` eigrp stub ${p.stub.join(' ')}`);
    if (p.noLog) L.push(' no eigrp log-neighbor-changes');
    L.push(p.autoSummary ? ' auto-summary' : ' no auto-summary');
    L.push('!');
  }
  return L;
}
