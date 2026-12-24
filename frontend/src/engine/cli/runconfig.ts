// running-config / startup-config text generation + password encodings
import { voiceLines } from './voice';
import type { Device, Iface, IosConfig } from '../types';
import { entryText } from '../acl';
import { isSwitchType } from '../devices';
import { type5 } from '../md5crypt';
import { aaaLines, fhrpLines, l2ExtraLines } from './ccna2';
import { bgpLines, mapLines, ospfAreaLines, ospfIfaceLines, redistLine } from './routing';
import { cryptoLines, tunnelLines } from './vpn';
import { services6Lines, ifaceServices6 } from './services2';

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
  if (i.dhcpClient) L.push(' ip address dhcp');
  else if (i.ip && i.mask) L.push(` ip address ${i.ip} ${i.mask}`);
  else if (!(sw && i.switchport && i.kind !== 'vlan') && d.type !== 'wrouter') L.push(' no ip address');
  for (const h of i.helpers || []) L.push(` ip helper-address ${h}`);
  if (i.aclIn) L.push(` ip access-group ${i.aclIn} in`);
  if (i.aclOut) L.push(` ip access-group ${i.aclOut} out`);
  if (i.nat) L.push(` ip nat ${i.nat}`);
  if (i.ospfCost) L.push(` ip ospf cost ${i.ospfCost}`);
  if (i.ospfPriority !== undefined) L.push(` ip ospf priority ${i.ospfPriority}`);
  if (i.ospfHello) L.push(` ip ospf hello-interval ${i.ospfHello}`);
  if (i.ospfDead) L.push(` ip ospf dead-interval ${i.ospfDead}`);
  L.push(...ospfIfaceLines(i));
  if (i.dhcpSnoopTrust) L.push(' ip dhcp snooping trust');
  if (i.arpInspTrust) L.push(' ip arp inspection trust');
  L.push(...ifaceLines6(i), ...ifaceServices6(i));
  L.push(...fhrpLines(i), ...l2ExtraLines(i));
  if (i.channelGroup) L.push(` channel-group ${i.channelGroup.id} mode ${i.channelGroup.mode}`);
  if (i.speedSetting && i.speedSetting !== 'auto') L.push(` speed ${i.speedSetting}`);
  if (i.duplexSetting && i.duplexSetting !== 'auto') L.push(` duplex ${i.duplexSetting}`);
  if (i.encap === 'ppp') L.push(' encapsulation ppp');
  if (i.pppAuth?.length) L.push(` ppp authentication ${i.pppAuth.join(' ')}`);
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
  L.push(...tunnelLines(i));
  for (const x of i.extra || []) L.push(` ${x}`);
  if (i.shutdown) L.push(' shutdown');
  return L;
}

export function runningConfig(d: Device, ios: IosConfig = d.ios!, ifaces: Iface[] = d.interfaces, name = d.name): string {
  const L: string[] = [];
  L.push('Building configuration...', '', `Current configuration : ${1000 + ifaces.length * 37} bytes`, '!', 'version 15.7');
  for (const x of ios.extraLines) if (/^(no )?service timestamps /.test(x)) L.push(x);
  L.push(ios.servicePwdEnc ? 'service password-encryption' : 'no service password-encryption', '!', `hostname ${name}`, '!');
  if (ios.enableSecret) L.push(`enable secret 5 ${type5(ios.enableSecret)}`);
  if (ios.enablePassword) L.push(`enable password ${pwLine(ios, ios.enablePassword)}`);
  if (ios.enableSecret || ios.enablePassword) L.push('!');
  if (ios.minPasswordLength) L.push(`security passwords min-length ${ios.minPasswordLength}`);
  if (ios.loginBlock) L.push(`login block-for ${ios.loginBlock.blockFor} attempts ${ios.loginBlock.attempts} within ${ios.loginBlock.within}`);
  const aaa = aaaLines(d.ios === ios ? d : { ...d, ios });
  if (aaa.top.length) L.push(...aaa.top, '!');
  for (const e of ios.dhcpExcluded) L.push(`ip dhcp excluded-address ${e.start}${e.end !== e.start ? ' ' + e.end : ''}`);
  if (ios.dhcpExcluded.length) L.push('!');
  for (const p of ios.dhcpPools) {
    L.push(`ip dhcp pool ${p.name}`);
    if (p.network) L.push(` network ${p.network} ${p.mask}`);
    if (p.defaultRouter) L.push(` default-router ${p.defaultRouter}`);
    if (p.dns) L.push(` dns-server ${p.dns}`);
    if (p.domain) L.push(` domain-name ${p.domain}`);
    if (p.lease) L.push(` lease ${p.lease}`);
    if (p.tftp) L.push(` option 150 ip ${p.tftp}`);
    L.push('!');
  }
  if (ios.dhcpSnooping) {
    if (ios.dhcpSnoopingVlans.length) L.push(`ip dhcp snooping vlan ${ios.dhcpSnoopingVlans.join(',')}`);
    L.push('ip dhcp snooping', '!');
  }
  if (ios.arpInspectionVlans.length) L.push(`ip arp inspection vlan ${ios.arpInspectionVlans.join(',')}`, '!');
  if (!ios.domainLookup) L.push('no ip domain-lookup');
  if (ios.domainName) L.push(`ip domain-name ${ios.domainName}`);
  for (const n of ios.nameServers) L.push(`ip name-server ${n}`);
  for (const [h, ip] of Object.entries(ios.hosts)) L.push(`ip host ${h} ${ip}`);
  if (d.type === 'l3switch' && ios.ipRouting) L.push('ip routing');
  if (ios.ipv6Routing) L.push('ipv6 unicast-routing');
  if (ios.rsaBits && ios.sshVersion) L.push(`ip ssh version ${ios.sshVersion}`);
  L.push('!');
  for (const u of ios.users) {
    const pr = u.privilege !== 1 ? ` privilege ${u.privilege}` : '';
    if (u.secret) L.push(`username ${u.name}${pr} secret 5 ${type5(u.password || '')}`);
    else L.push(`username ${u.name}${pr} password ${pwLine(ios, u.password || '')}`);
  }
  if (ios.users.length) L.push('!');
  if (ios.scpServer) L.push('ip scp server enable');
  if (ios.ftpUser) L.push(`ip ftp username ${ios.ftpUser}`);
  if (ios.ftpPass) L.push(`ip ftp password ${pwLine(ios, ios.ftpPass)}`);
  for (const t of ios.tracks || []) L.push(`track ${t.id} interface ${t.iface} ${t.what}`);
  for (const [n, p] of Object.entries(ios.raGuardPolicies || {})) L.push(`ipv6 nd raguard policy ${n}`, ` device-role ${p.role}`, ...(p.trusted ? [' trusted-port'] : []), '!');
  if (ios.vtpMode) L.push(`vtp mode ${ios.vtpMode}`);
  if (ios.vtpDomain) L.push(`vtp domain ${ios.vtpDomain}`);
  if (isSwitchType(d.type)) {
    L.push(`spanning-tree mode ${ios.stpMode}`, 'spanning-tree extend system-id');
    for (const [v, p] of Object.entries(ios.stpPriority)) L.push(`spanning-tree vlan ${v} priority ${p}`);
    L.push('!');
  }
  const vpn = cryptoLines(ios);
  if (vpn.length) L.push(...vpn, '!');
  for (const i of ifaces) {
    L.push(`interface ${i.name}`);
    L.push(...ifaceLines(d, i));
    L.push('!');
  }
  for (const o of ios.ospf) {
    L.push(`router ospf ${o.pid}`);
    if (o.routerId) L.push(` router-id ${o.routerId}`);
    L.push(' log-adjacency-changes');
    if (o.refBw) L.push(` auto-cost reference-bandwidth ${o.refBw}`);
    L.push(...ospfAreaLines(o));
    if (o.passiveDefault) {
      L.push(' passive-interface default');
      for (const p of o.passive) L.push(` no passive-interface ${p}`);
    } else for (const p of o.passive) L.push(` passive-interface ${p}`);
    for (const n of o.networks) L.push(` network ${n.ip} ${n.wildcard} area ${n.area}`);
    if (o.defaultOriginate) L.push(` default-information originate${ios.extraLines.includes('__ospf_default_always') ? ' always' : ''}${o.defaultOriginateMetric !== undefined ? ` metric ${o.defaultOriginateMetric}` : ''}${o.defaultOriginateType ? ` metric-type ${o.defaultOriginateType}` : ''}`);
    L.push('!');
  }
  for (const [n, p] of Object.entries(ios.nat.pools)) L.push(`ip nat pool ${n} ${p.start} ${p.end} netmask ${p.mask}`);
  for (const x of ios.nat.dynamics) {
    if (x.iface) L.push(`ip nat inside source list ${x.acl} interface ${x.iface} overload`);
    else L.push(`ip nat inside source list ${x.acl} pool ${x.pool}${x.overload ? ' overload' : ''}`);
  }
  for (const s of ios.nat.statics) L.push(s.proto ? `ip nat inside source static ${s.proto} ${s.local} ${s.lport} ${s.iface ? 'interface ' + s.iface : s.global} ${s.gport}` : `ip nat inside source static ${s.local} ${s.global}`);
  if (d.type !== 'switch') L.push(ios.noIpClassless ? 'no ip classless' : 'ip classless');
  for (const r of ios.staticRoutes) L.push(`ip route ${r.prefix} ${r.mask}${r.iface ? ' ' + r.iface : ''}${r.nextHop ? ' ' + r.nextHop : ''}${r.ad !== 1 ? ' ' + r.ad : ''}`);
  if (ios.defaultGateway) L.push(`ip default-gateway ${ios.defaultGateway}`);
  L.push('!');
  L.push(...globalLines6(d));
  L.push(...eigrpLines(d));
  L.push(...ripLines(d));
  L.push(...bgpLines({ ...d, ios }));
  L.push(...mapLines(ios));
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
  L.push(...voiceLines(ios));
  if (aaa.servers.length) L.push(...aaa.servers, '!');
  for (const x of ios.extraLines) if (!x.startsWith('__') && !/^(no )?service timestamps /.test(x)) L.push(x);
  for (const s of ios.snmpCommunities) L.push(`snmp-server community ${s.name} ${s.mode}`);
  for (const l of ios.loggingHosts) L.push(`logging host ${l}`);
  if (!ios.cdpRun) L.push('no cdp run');
  if (ios.lldpRun) L.push('lldp run');
  if (ios.banner) L.push(`banner motd ^C${ios.banner}^C`);
  L.push('!');
  const line = (title: string, l: IosConfig['lineCon']) => {
    L.push(title);
    if (l.execTimeout) L.push(` exec-timeout ${l.execTimeout}`);
    if (l.password) L.push(` password ${pwLine(ios, l.password)}`);
    if (l.accessClass) L.push(` access-class ${l.accessClass} in`);
    if (l.accessClass6) L.push(` ipv6 access-class ${l.accessClass6} in`);
    if (ios.aaaNewModel) {
      if (l.aaaList) L.push(` login authentication ${l.aaaList}`);
    } else if (l.login === 'login') L.push(' login');
    else if (l.login === 'local') L.push(' login local');
    if (title.startsWith('line vty') && l.transport !== 'all') L.push(` transport input ${l.transport}`);
  };
  line('line con 0', ios.lineCon);
  L.push('!', 'line aux 0', '!');
  line('line vty 0 4', ios.lineVty);
  line('line vty 5 15', ios.lineVty);
  L.push('!');
  for (const n of ios.ntpServers) L.push(`ntp server ${n}`);
  L.push('!', 'end');
  return L.join('\n');
}

function ifaceLines6(i: Iface): string[] {
  const L: string[] = [];
  for (const v6 of i.ipv6 || []) L.push(` ipv6 address ${v6}`);
  if (i.ipv6Autoconfig) L.push(' ipv6 address autoconfig');
  if (i.ipv6Enable) L.push(' ipv6 enable');
  if (i.ospf6) L.push(` ipv6 ospf ${i.ospf6.pid} area ${i.ospf6.area}`);
  if (i.ospf6Cost) L.push(` ipv6 ospf cost ${i.ospf6Cost}`);
  if (i.ospf6Priority !== undefined) L.push(` ipv6 ospf priority ${i.ospf6Priority}`);
  if (i.ospf6Hello) L.push(` ipv6 ospf hello-interval ${i.ospf6Hello}`);
  if (i.ospf6Dead) L.push(` ipv6 ospf dead-interval ${i.ospf6Dead}`);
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
    if (p.defaultOriginate) L.push(` default-information originate${p.defaultAlways ? ' always' : ''}`);
    L.push('!');
  }
  return L;
}


function ripLines(d: Device): string[] {
  const p = d.ios!.rip;
  if (!p) return [];
  const L = ['router rip'];
  if (p.version) L.push(` version ${p.version}`);
  if (p.passiveDefault) {
    L.push(' passive-interface default');
    for (const x of p.passive) L.push(` no passive-interface ${x}`);
  } else for (const x of p.passive) L.push(` passive-interface ${x}`);
  for (const n of p.networks) L.push(` network ${n}`);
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
    for (const r of p.redist || []) L.push(redistLine('eigrp', r));
    if (p.defaultMetric) L.push(` default-metric ${p.defaultMetric.join(' ')}`);
    if (p.distance) L.push(` distance eigrp ${p.distance.join(' ')}`);
    if (p.variance && p.variance > 1) L.push(` variance ${p.variance}`);
    L.push(p.autoSummary ? ' auto-summary' : ' no auto-summary');
    L.push('!');
  }
  return L;
}
