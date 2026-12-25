// Cisco IOS-style command set for PacketShala devices.
// Every command reads/writes the structured configuration model; nothing here
// is a canned text response. Commands marked approx:true are accepted and
// stored but their behaviour is only partially simulated.
import type { Device, Iface, SimStep, Topology, AclEntry, LineCfg } from '../types';
import { pingView, traceView } from '../flow';
import { compilePattern, type Args, type CommandSpec } from './parser';
import { findIface, isSwitchType, normalizeIfName, shortIfName, defaultIos, buildInterfaces, ifaceMaker } from '../devices';
import { reconcileInterfaces } from '../hardware';
import { getState } from '../compute';
import { isIp, isValidMask, ipToInt, networkOf, broadcastOf, maskToPrefix, parseVlanList, vlanListToString, sameSubnet, isValidMac, prefixToMask } from '../ip';
import { aclKind } from '../acl';
import { checkAcl6 } from '../acl6';
import { parseAclEntry } from './aclparse';
import { key } from '../l2';
import { DEFAULT_CLOCK_RATE, serialRole } from '../cables';
import { loginQuietLeft } from './session';
import { runningConfig } from './runconfig';
import * as S from './show';
import { ping, traceroute, appRequest } from '../sim';
import { dnsResolve, sendSyslog, tftpPut } from '../services';
import type { Session } from './session';
import { registerIpv6, doPing6, doTrace6 } from './ios6';
import { registerEigrp, eigrpProtocolsText } from './eigrp';
import { registerRip, ripProtocolsText } from './rip';
import { bgpProtocolsText, registerRouting } from './routing';
import { registerVpn } from './vpn';
import { registerServices } from './services2';
import { registerVoice } from './voice';
import { vtpChanged, vtpMode } from '../vtp';
import { isIp6 } from '../ip6';
import { appRequest6 } from '../sim6';
import { dhcpClientRequest, duplexWarning, pingSource, plain7, registerCcna2, showOspfInterface, type PingOpts } from './ccna2';
import { flashText, registerFiles } from './files';
import { isType5 } from '../md5crypt';

export type Mode = 'user' | 'priv' | 'config' | 'if' | 'subif' | 'ifrange' | 'line' | 'router' | 'vlan' | 'dhcp' | 'stdacl' | 'extacl' | 'router6' | 'eigrp' | 'rip' | 'radius' | 'tacacs' | 'aaagroup' | 'raguard' | 'bgp' | 'routemap' | 'isakmp' | 'tset' | 'cryptomap' | 'ipsecprof' | 'acl6' | 'dhcp6' | 'telephony' | 'ephonedn' | 'ephone' | 'dialpeer';

export interface CliCtx {
  s: Session;
  d: Device;
  topo: Topology;
  out: string[];
}

export type Handler = (c: CliCtx, a: Args) => void;
export type Cmd = CommandSpec<Handler>;

export const COMMANDS: Cmd[] = [];

function cmd(modes: string, pattern: string, handler: Handler, opts: { devs?: string; approx?: boolean } = {}) {
  COMMANDS.push({ modes: modes.split(','), toks: compilePattern(pattern), handler, pattern, devs: opts.devs?.split(','), approx: opts.approx });
}

const EXEC = 'user,priv';
const CFG_SUB = 'if,subif,ifrange,line,router,vlan,dhcp,stdacl,extacl,router6,eigrp,rip,radius,tacacs,aaagroup,raguard,bgp,routemap,isakmp,tset,cryptomap,ipsecprof,acl6,dhcp6,telephony,ephonedn,ephone,dialpeer';
const IFM = 'if,subif,ifrange';
const SW = 'switch,l3switch';
const RT = 'router,l3switch,firewall';
const L3 = 'router,firewall';

const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, w: string) => !!a.kw?.has(w);
const bump = (c: CliCtx) => c.topo.rev++;
const ios = (c: CliCtx) => c.d.ios!;

function ifaces(c: CliCtx): Iface[] {
  return c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);
}

function statusOf(c: CliCtx, i: Iface) {
  const st = getState(c.topo);
  const s = st.up.get(key(c.d.id, i.name));
  return { line: !!s?.line, proto: !!s?.proto };
}

function linkMessages(c: CliCtx, i: Iface, before: { line: boolean; proto: boolean }) {
  const after = statusOf(c, i);
  const msg = (m: string) => {
    c.out.push(m);
    sendSyslog(c.topo, c.d.id, m);
  };
  if (i.shutdown) {
    msg(`%LINK-5-CHANGED: Interface ${i.name}, changed state to administratively down`);
    if (before.proto) msg(`%LINEPROTO-5-UPDOWN: Line protocol on Interface ${i.name}, changed state to down`);
    return;
  }
  if (after.line && !before.line) msg(`%LINK-${i.kind === 'vlan' || i.kind === 'subif' ? '5-CHANGED' : '3-UPDOWN'}: Interface ${i.name}, changed state to up`);
  if (after.proto && !before.proto) msg(`%LINEPROTO-5-UPDOWN: Line protocol on Interface ${i.name}, changed state to up`);
  if (!after.line) msg(`%LINK-5-CHANGED: Interface ${i.name}, changed state to down`);
}

// ---------------------------------------------------------------------------
// EXEC mode
// ---------------------------------------------------------------------------
cmd('user', 'enable', (c) => c.s.doEnable());
cmd('priv', 'enable', () => {});
cmd('priv', 'disable', (c) => c.s.setMode('user'));
cmd(EXEC, '{exit|logout|quit}', (c) => c.s.doExitExec());
cmd('priv', 'configure terminal', (c) => {
  c.out.push('Enter configuration commands, one per line.  End with CNTL/Z.');
  c.s.setMode('config');
});
cmd('priv', 'configure', (c) => {
  c.out.push('Configuring from terminal, memory, or network [terminal]? ');
  c.out.push('Enter configuration commands, one per line.  End with CNTL/Z.');
  c.s.setMode('config');
});
cmd(EXEC, 'terminal length <num:n:0-512>', () => {});
cmd(EXEC, 'terminal monitor', () => {});
cmd(EXEC, 'ping <word:host>', (c, a) => doPing(c, str(a, 'host'), { count: 5 }));
cmd(EXEC, 'ping <word:host> repeat <num:n:1-1000>', (c, a) => doPing(c, str(a, 'host'), { count: Number(a.n) }));
cmd(EXEC, 'ping <word:host> source <word:src>', (c, a) => doPing(c, str(a, 'host'), { count: 5, source: str(a, 'src') }));
cmd(EXEC, 'ping <word:host> source <word:src> repeat <num:n:1-1000>', (c, a) => doPing(c, str(a, 'host'), { count: Number(a.n), source: str(a, 'src') }));
cmd(EXEC, 'ping ipv6 <word:host>', (c, a) => doPing(c, str(a, 'host'), { count: 5 }));
cmd(EXEC, 'ping ipv6 <word:host> repeat <num:n:1-1000>', (c, a) => doPing(c, str(a, 'host'), { count: Number(a.n) }));
cmd(EXEC, 'traceroute ipv6 <word:host>', (c, a) => doTrace(c, str(a, 'host')));
cmd(EXEC, 'traceroute <word:host>', (c, a) => doTrace(c, str(a, 'host')));
cmd(EXEC, 'ssh -l <word:user> <word:host>', (c, a) => c.s.openVty(str(a, 'host'), 'ssh', str(a, 'user')));
cmd(EXEC, 'ssh -v 2 -l <word:user> <word:host>', (c, a) => c.s.openVty(str(a, 'host'), 'ssh', str(a, 'user')));
cmd(EXEC, 'telnet <word:host> [<num:port:1-65535>]', (c, a) => {
  if (a.port === undefined || Number(a.port) === 23) return c.s.openVty(str(a, 'host'), 'telnet');
  c.out.push(c.s.telnetPort(str(a, 'host'), Number(a.port), 'ios'));
});

cmd('priv', '{copy} running-config startup-config', (c) => {
  c.s.ask('Destination filename [startup-config]? ', false, () => {
    saveStartup(c.d);
    return 'Building configuration...\n[OK]';
  });
});
cmd('priv', 'write', (c) => {
  saveStartup(c.d);
  c.out.push('Building configuration...', '[OK]');
});
cmd('priv', 'write memory', (c) => {
  saveStartup(c.d);
  c.out.push('Building configuration...', '[OK]');
});
cmd('priv', '{erase} startup-config', (c) => {
  c.s.ask('Erasing the nvram filesystem will remove all configuration files! Continue? [confirm]', false, (x) => {
    if (x.trim().toLowerCase().startsWith('n')) return '';
    c.d.startup = null;
    return '[OK]\nErase of nvram: complete';
  });
});
cmd('priv', 'write erase', (c) => {
  c.d.startup = null;
  c.out.push('Erasing the nvram filesystem will remove all configuration files! Continue? [confirm]', '[OK]', 'Erase of nvram: complete');
});
cmd('priv', 'reload', (c) => {
  const doReload = () => {
    c.s.ask('Proceed with reload? [confirm]', false, (x) => {
      if (x.trim().toLowerCase().startsWith('n')) return '';
      restoreStartup(c.topo, c.d, false);
      c.s.afterReload();
      return `\n%SYS-5-RELOAD: Reload requested by console.\n\nSystem Bootstrap, Version 15.1 (PacketShala)\n...\nPress RETURN to get started!\n${c.d.startup ? '' : '\n--- System Configuration Dialog ---\n(no startup-config - device starts with default configuration)'}`;
    });
    return '';
  };
  if (isModified(c.d)) {
    c.s.ask('System configuration has been modified. Save? [yes/no]: ', false, (x) => {
      if (x.trim().toLowerCase().startsWith('y')) saveStartup(c.d);
      doReload();
      return x.trim().toLowerCase().startsWith('y') ? 'Building configuration...\n[OK]' : '';
    });
  } else doReload();
});
cmd('priv', 'clear arp-cache', (c) => {
  c.d.runtime.arp = [];
});
cmd('priv', 'clear mac address-table dynamic', (c) => {
  c.d.runtime.mac = [];
});
cmd('priv', 'clear mac address-table', (c) => {
  c.d.runtime.mac = [];
});
cmd('priv', 'clear ip nat translation *', (c) => {
  c.d.runtime.nat = c.d.runtime.nat.filter((e) => e.static);
});
cmd('priv', 'clear ip ospf process', (c) => {
  c.s.ask('Reset ALL OSPF processes? [no]: ', false, () => '');
});
cmd('priv', 'clear access-list counters', (c) => {
  for (const acl of Object.values(ios(c).acls)) for (const e of acl.entries) e.hits = 0;
});
cmd('priv', 'clear port-security sticky', (c) => {
  for (const i of c.d.interfaces) if (i.portSecurity) i.portSecurity.macs = [];
  bump(c);
}, { devs: SW });
cmd('priv', 'clock set <rest:t>', (c) => c.out.push('% PacketShala: the device clock follows your computer clock (clock set is approximated)'), { approx: true });
cmd(EXEC, 'debug <rest:x>', (c) => c.out.push('% PacketShala: debug output is not simulated. Use the Packet Flow panel to see packets hop by hop.'), { approx: true });
cmd(EXEC, 'undebug all', () => {});

// ---------------------------------------------------------------------------
// show commands
// ---------------------------------------------------------------------------
cmd('priv', 'show running-config', (c) => c.out.push(runningConfig(c.d)));
cmd('priv', 'show running-config interface <if:if>', (c, a) => {
  const i = findIface(c.d, str(a, 'if'));
  if (!i) return void c.out.push('% Invalid interface');
  const full = runningConfig(c.d).split('\n');
  const start = full.indexOf(`interface ${i.name}`);
  const body: string[] = [];
  for (let k = start; k < full.length && full[k] !== '!'; k++) body.push(full[k]);
  c.out.push('Building configuration...', '', `Current configuration : ${body.join('\n').length} bytes`, '!', ...body, 'end');
});
cmd('priv', 'show startup-config', (c) => {
  if (!c.d.startup) return void c.out.push('startup-config is not present');
  c.out.push(runningConfig(c.d, c.d.startup.ios, c.d.startup.ifaces, c.d.startup.name).replace('Current configuration', 'Using 1234 out of 262144 bytes\n!\nCurrent configuration'));
});
cmd(EXEC, 'show version', (c) => c.out.push(S.showVersion(c.d, c.s.uptime())));
cmd(EXEC, 'show inventory', (c) => c.out.push(S.showInventory(c.d)), { devs: 'router,switch,l3switch' });
cmd(EXEC, 'show ip interface brief', (c) => c.out.push(S.showIpIntBrief(c.topo, c.d)));
cmd(EXEC, 'show ip interface', (c) => c.out.push(S.showIpInterface(c.topo, c.d)));
cmd(EXEC, 'show ip interface <if:if>', (c, a) => {
  const i = findIface(c.d, str(a, 'if'));
  c.out.push(i ? S.showIpInterface(c.topo, c.d, i.name) : '% Invalid input detected (interface does not exist)');
});
cmd(EXEC, 'show interfaces description', (c) => c.out.push(S.showIfDescription(c.topo, c.d)));
cmd(EXEC, 'show protocols', (c) => c.out.push(S.showProtocols(c.topo, c.d)));
cmd(EXEC, 'show interfaces', (c) => c.out.push(S.showInterfaces(c.topo, c.d)));
cmd(EXEC, 'show interfaces <if:if>', (c, a) => {
  const i = findIface(c.d, str(a, 'if'));
  c.out.push(i ? S.showInterfaces(c.topo, c.d, i.name) : '% Invalid input detected (interface does not exist)');
});
cmd(EXEC, 'show controllers <if:if>', (c, a) => {
  const i = findIface(c.d, str(a, 'if'));
  if (!i) return void c.out.push('% Invalid input detected (interface does not exist)');
  if (i.kind !== 'serial') return void c.out.push(`Interface ${i.name}\nHardware is Ethernet, address is ${i.mac}\n(PacketShala: "show controllers" is mainly used on serial interfaces to see the DCE/DTE cable end)`);
  const l = c.topo.links.find((x) => (x.a.device === c.d.id && x.a.iface === i.name) || (x.b.device === c.d.id && x.b.iface === i.name));
  const L = [`Interface ${i.name}`, 'Hardware is PowerQUICC MPC860 (PacketShala simulated)'];
  if (!l) L.push('No serial cable attached');
  else if (!l.dce) L.push(`V.35 cable attached (end not specified - older PacketShala link)${i.clockRate ? `, clock rate ${i.clockRate}` : ''}`);
  else if (serialRole(c.topo, c.d.id, i.name) === 'DCE') L.push(`DCE V.35, clock rate ${i.clockRate ?? DEFAULT_CLOCK_RATE}${i.clockRate ? '' : '  (default - set your own with "clock rate")'}`);
  else L.push(`DTE V.35 TX and RX clocks detected${i.clockRate ? '\n(PacketShala: this is the DTE end - its "clock rate" is not used, the DCE end clocks the line)' : ''}`);
  c.out.push(L.join('\n'));
}, { devs: 'router,firewall' });
cmd(EXEC, 'show interfaces status', (c) => c.out.push(S.showIfStatus(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show interfaces trunk', (c) => c.out.push(S.showIfTrunk(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show interfaces <if:if> switchport', (c, a) => c.out.push(S.showSwitchport(c.topo, c.d, str(a, 'if'))), { devs: SW });
cmd(EXEC, 'show interfaces switchport', (c) => {
  for (const i of c.d.interfaces) if (i.switchport && i.kind === 'eth') c.out.push(S.showSwitchport(c.topo, c.d, i.name), '');
}, { devs: SW });
cmd(EXEC, 'show ip route', (c) => c.out.push(S.showIpRoute(c.topo, c.d)));
cmd(EXEC, 'show ip route {connected|static|ospf|eigrp|rip|bgp}:f', (c, a) => c.out.push(S.showIpRoute(c.topo, c.d, str(a, 'f'))));
cmd(EXEC, 'show vlan brief', (c) => c.out.push(S.showVlanBrief(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show vlan', (c) => c.out.push(S.showVlanBrief(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show mac address-table', (c) => c.out.push(S.showMacTable(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show mac address-table dynamic', (c) => c.out.push(S.showMacTable(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show ip ospf neighbor', (c) => c.out.push(S.showOspfNeighbor(c.topo, c.d)), { devs: RT });
cmd(EXEC, 'show ip ospf database', (c) => c.out.push(S.showOspfDatabase(c.topo, c.d)), { devs: RT });
cmd(EXEC, 'show ip ospf interface', (c) => c.out.push(showOspfInterface(c.topo, c.d)), { devs: RT });
cmd(EXEC, 'show ip ospf interface <if:if>', (c, a) => c.out.push(showOspfInterface(c.topo, c.d, findIface(c.d, str(a, 'if'))?.name ?? '-')), { devs: RT });
cmd(EXEC, 'show ip ospf interface brief', (c) => c.out.push(S.showOspfIntBrief(c.topo, c.d)), { devs: RT });
cmd(EXEC, 'show ip ospf', (c) => c.out.push(S.showOspf(c.topo, c.d)), { devs: RT });
cmd(EXEC, 'show ip protocols', (c) => c.out.push([S.showIpProtocols(c.topo, c.d), eigrpProtocolsText(c).join('\n'), ripProtocolsText(c), bgpProtocolsText(c)].filter(Boolean).join('\n\n')), { devs: RT });
cmd(EXEC, '{show} {arp}', (c) => c.out.push(S.showArp(c.topo, c.d)));
cmd(EXEC, 'show ip arp', (c) => c.out.push(S.showArp(c.topo, c.d)));
cmd(EXEC, 'show cdp neighbors', (c) => c.out.push(S.showCdp(c.topo, c.d, false)));
cmd(EXEC, 'show cdp neighbors detail', (c) => c.out.push(S.showCdp(c.topo, c.d, true)));
cmd(EXEC, 'show lldp neighbors', (c) => c.out.push(S.showCdp(c.topo, c.d, false, true)));
cmd(EXEC, 'show spanning-tree', (c) => c.out.push(S.showSpanningTree(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show spanning-tree summary', (c) => c.out.push(S.showStpSummary(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show errdisable recovery', (c) => {
  const x = ios(c).extraLines;
  const causes = ['arp-inspection', 'bpduguard', 'dhcp-rate-limit', 'link-flap', 'psecure-violation', 'udld'];
  const iv = x.find((l) => l.startsWith('errdisable recovery interval '))?.split(' ').pop() ?? '300';
  c.out.push(['ErrDisable Reason            Timer Status', '-----------------            --------------', ...causes.map((k) => `${k.padEnd(29)}${x.includes(`errdisable recovery cause ${k}`) || x.includes('errdisable recovery cause all') ? 'Enabled' : 'Disabled'}`), '', `Timer interval: ${iv} seconds`, '', 'Interfaces that will be enabled at the next timeout:', '! PacketShala: automatic recovery is not simulated - bring an err-disabled port back with "shutdown" then "no shutdown"'].join('\n'));
}, { devs: SW });
cmd('config', 'errdisable recovery cause <word:k>', (c, a) => setExtra(c, new RegExp(`^errdisable recovery cause ${str(a, 'k')}$`), `errdisable recovery cause ${str(a, 'k')}`), { devs: SW, approx: true });
cmd('config', 'errdisable recovery interval <num:n:30-86400>', (c, a) => setExtra(c, /^errdisable recovery interval /, `errdisable recovery interval ${a.n}`), { devs: SW, approx: true });
cmd('config', 'no errdisable recovery cause <word:k>', (c, a) => setExtra(c, new RegExp(`^errdisable recovery cause ${str(a, 'k')}$`)), { devs: SW });
cmd('config', 'mac address-table static <word:m> vlan <num:v:1-4094> interface <if:if>', (c, a) => {
  const i = findIface(c.d, str(a, 'if'));
  if (!i) return void c.out.push('% Invalid interface');
  setExtra(c, new RegExp(`^mac address-table static ${str(a, 'm')} vlan ${a.v} `), `mac address-table static ${str(a, 'm').toLowerCase()} vlan ${a.v} interface ${i.name}`);
}, { devs: SW, approx: true });
cmd('config', 'port-channel load-balance <word:m>', (c, a) => setExtra(c, /^port-channel load-balance /, `port-channel load-balance ${str(a, 'm')}`), { devs: SW, approx: true });
cmd(IFM, 'mls qos trust {cos|dscp}:t', (c) => c.out.push('% PacketShala: QoS is not simulated; this command is accepted and has no effect.'), { devs: SW });
cmd('line', 'history size <num:n:0-256>', () => {}, { approx: true });
cmd(EXEC, 'show spanning-tree vlan <num:v:1-4094>', (c, a) => c.out.push(S.showSpanningTree(c.topo, c.d, Number(a.v))), { devs: SW });
cmd(EXEC, 'show etherchannel summary', (c) => c.out.push(S.showEtherchannel(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show access-lists', (c) => c.out.push(S.showAccessLists(c.d)));
cmd(EXEC, 'show access-lists <word:n>', (c, a) => c.out.push(S.showAccessLists(c.d, str(a, 'n'))));
cmd(EXEC, 'show ip access-lists', (c) => c.out.push(S.showAccessLists(c.d)));
cmd(EXEC, 'show ip nat translations', (c) => c.out.push(S.showNat(c.d, false)), { devs: L3 + ',l3switch' });
cmd(EXEC, 'show ip nat statistics', (c) => c.out.push(S.showNat(c.d, true)), { devs: L3 + ',l3switch' });
cmd(EXEC, 'show ip dhcp binding', (c) => c.out.push(S.showDhcpBinding(c.d)));
cmd(EXEC, 'show ip dhcp pool', (c) => c.out.push(S.showDhcpPool(c.d)));
cmd(EXEC, 'show ip dhcp snooping', (c) => c.out.push(S.showDhcpSnooping(c.d, false)), { devs: SW });
cmd(EXEC, 'show ip dhcp snooping binding', (c) => c.out.push(S.showDhcpSnooping(c.d, true)), { devs: SW });
cmd(EXEC, 'show port-security', (c) => c.out.push(S.showPortSecurity(c.topo, c.d)), { devs: SW });
cmd(EXEC, 'show port-security interface <if:if>', (c, a) => c.out.push(S.showPortSecurity(c.topo, c.d, str(a, 'if'))), { devs: SW });
cmd(EXEC, 'show ip ssh', (c) => {
  const o = ios(c);
  if (!o.rsaBits) c.out.push('SSH Disabled - version 1.99', '%Please create RSA keys to enable SSH (and crypto key generate rsa).');
  else c.out.push(`SSH Enabled - version ${o.sshVersion === 2 ? '2.0' : '1.99'}`, 'Authentication timeout: 120 secs; Authentication retries: 3', `Minimum expected Diffie Hellman key size : 1024 bits`, `IOS Keys in SECSH format(ssh-rsa, base64 encoded): ${o.rsaBits}-bit key present`);
});
cmd(EXEC, 'show ssh', (c) => c.out.push('%No SSHv2 server connections running.'));
cmd(EXEC, 'show history', (c) => c.out.push(c.s.history.slice(-20).map((h) => '  ' + h).join('\n')));
cmd(EXEC, 'show clock', (c) => {
  const d = new Date();
  c.out.push(`*${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, '0')} UTC ${d.toDateString()}`);
});
cmd(EXEC, 'show ntp status', (c) => c.out.push(S.showNtp(c.topo, c.d, false)));
cmd(EXEC, 'show ntp associations', (c) => c.out.push(S.showNtp(c.topo, c.d, true)));
cmd(EXEC, 'show logging', (c) => {
  const o = ios(c);
  c.out.push('Syslog logging: enabled (0 messages dropped, 0 flushes, 0 overruns)', '    Console logging: level debugging', `    Trap logging: level informational, ${o.loggingHosts.length} message lines logged`);
  for (const h of o.loggingHosts) c.out.push(`        Logging to ${h}  (udp port 514)`);
  // a switch repeats this CDP message every minute as long as the mismatch is there
  const cdp = c.d.interfaces.map((i) => duplexWarning(c.topo, c.d, i)).filter((x) => x && !c.d.runtime.log.some((l) => l.includes(x)));
  c.out.push('', 'Log Buffer:', ...c.d.runtime.log.slice(-30), ...cdp.map((x) => `*${x}`));
});
cmd(EXEC, 'show users', (c) => c.out.push('    Line       User       Host(s)              Idle       Location', `*  0 con 0                idle                 00:00:00`));
cmd(EXEC, 'show flash:', (c) => c.out.push(flashText(c.d)));
cmd(EXEC, 'show snmp community', (c) => c.out.push(...ios(c).snmpCommunities.map((s) => `Community name: ${s.name}\nCommunity Index: ${s.name}\nstorage-type: nonvolatile  active  access: ${s.mode === 'RO' ? 'read-only' : 'read-write'}\n`)));

// ---------------------------------------------------------------------------
// global configuration
// ---------------------------------------------------------------------------
cmd('config,' + CFG_SUB, 'end', (c) => c.s.setMode('priv'));
cmd('config', 'exit', (c) => c.s.setMode('priv'));
cmd(CFG_SUB, 'exit', (c) => c.s.setMode('config'));
cmd('config,' + CFG_SUB, 'do <rest:cmd>', (c, a) => c.s.runAsPriv(str(a, 'cmd'), c.out));

cmd('config', 'hostname <word:name>', (c, a) => {
  const n = str(a, 'name');
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(n)) return void c.out.push('% Hostname contains one or more illegal characters (must start with a letter; letters, digits, - and _ only).');
  c.d.name = n;
  bump(c);
});
cmd('config', 'no hostname', (c) => {
  c.d.name = c.d.type === 'router' ? 'Router' : 'Switch';
  bump(c);
});
// "security passwords min-length": shorter passwords are refused
export function pwTooShort(c: CliCtx, pw: string): boolean {
  const min = ios(c).minPasswordLength;
  if (!min || pw.length >= min) return false;
  c.out.push(`% Password too short - must be at least ${min} characters. Password configuration failed`);
  return true;
}
cmd('config', 'security passwords min-length <num:n:0-16>', (c, a) => void (ios(c).minPasswordLength = Number(a.n) || undefined));
cmd('config', 'no security passwords min-length', (c) => void (ios(c).minPasswordLength = undefined));
cmd('config', 'login block-for <num:b:1-65535> attempts <num:n:1-65535> within <num:w:1-65535>', (c, a) => void (ios(c).loginBlock = { blockFor: Number(a.b), attempts: Number(a.n), within: Number(a.w) }));
cmd('config', 'no login block-for', (c) => void (ios(c).loginBlock = undefined));
cmd(EXEC, 'show login', (c) => {
  const b = ios(c).loginBlock;
  if (!b) return void c.out.push('     No login delay has been applied.\n     No Quiet-Mode access list has been configured.\n\n     Router NOT enabled to watch for login Attacks');
  const q = loginQuietLeft(c.d);
  c.out.push(`     A default login delay of 1 seconds is applied.\n     No Quiet-Mode access list has been configured.\n\n     Router enabled to watch for login Attacks.\n     If more than ${b.attempts} login failures occur in ${b.within} seconds or less,\n       logins will be disabled for ${b.blockFor} seconds.\n\n     Router presently in ${q ? `Quiet-Mode. Will remain in Quiet-Mode for ${q} seconds.` : 'Normal-Mode.'}`);
});
cmd('config', 'enable secret <word:pw>', (c, a) => {
  if (pwTooShort(c, str(a, 'pw'))) return;
  ios(c).enableSecret = str(a, 'pw');
  if (ios(c).enablePassword === str(a, 'pw')) c.out.push('% The enable secret you have chosen is the same as your enable password.');
});
cmd('config', 'enable secret 0 <word:pw>', (c, a) => void (ios(c).enableSecret = str(a, 'pw')));
cmd('config', 'enable secret 5 <word:h>', (c, a) => {
  if (!isType5(str(a, 'h'))) return void c.out.push('ERROR: The secret you entered is not a valid encrypted secret.', 'To enter an UNENCRYPTED secret, do not specify type 5 encryption.');
  ios(c).enableSecret = str(a, 'h');
});
cmd('config', 'enable password 7 <word:pw>', (c, a) => void (ios(c).enablePassword = plain7(str(a, 'pw'))));
cmd('config', 'enable password <word:pw>', (c, a) => {
  if (pwTooShort(c, str(a, 'pw'))) return;
  ios(c).enablePassword = str(a, 'pw');
});
cmd('config', 'no enable secret', (c) => void (ios(c).enableSecret = undefined));
cmd('config', 'no enable password', (c) => void (ios(c).enablePassword = undefined));
cmd('config', 'service password-encryption', (c) => void (ios(c).servicePwdEnc = true));
cmd('config', 'no service password-encryption', (c) => void (ios(c).servicePwdEnc = false));
// lines that Packet Tracer / IOS write into every running-config, so a pasted config is accepted
const setExtra = (c: CliCtx, drop: RegExp, line?: string) => {
  ios(c).extraLines = ios(c).extraLines.filter((x) => !drop.test(x));
  if (line) ios(c).extraLines.push(line);
};
cmd('config', 'service timestamps {log|debug}:k <rest:x>', (c, a) => setExtra(c, new RegExp(`^(no )?service timestamps ${str(a, 'k')}\\b`), `service timestamps ${str(a, 'k')} ${str(a, 'x')}`), { approx: true });
cmd('config', 'no service timestamps {log|debug}:k <rest:x>', (c, a) => setExtra(c, new RegExp(`^(no )?service timestamps ${str(a, 'k')}\\b`), `no service timestamps ${str(a, 'k')} ${str(a, 'x')}`), { approx: true });
cmd('config', 'no service timestamps {log|debug}:k', (c, a) => setExtra(c, new RegExp(`^(no )?service timestamps ${str(a, 'k')}\\b`), `no service timestamps ${str(a, 'k')} uptime`), { approx: true });
cmd('config', 'version <word:v>', () => {}); // IOS accepts the version line of a saved config
cmd('config', 'license udi pid <word:p> sn <word:s>', () => {}); // hardware identity line of a saved config
cmd('config', '{ip|ipv6}:f cef', (c, a) => setExtra(c, new RegExp(`^no ${str(a, 'f')} cef$`)), { devs: RT, approx: true });
cmd('config', 'no {ip|ipv6}:f cef', (c, a) => setExtra(c, new RegExp(`^no ${str(a, 'f')} cef$`), `no ${str(a, 'f')} cef`), { devs: RT, approx: true });
cmd('config', 'ip flow-export version <num:v:1-9>', (c, a) => setExtra(c, /^ip flow-export version/, `ip flow-export version ${a.v}`), { devs: RT, approx: true });
cmd('config', 'ip classless', (c) => {
  ios(c).noIpClassless = undefined;
  bump(c);
}, { devs: RT });
cmd('config', 'no ip classless', (c) => {
  ios(c).noIpClassless = true;
  bump(c);
}, { devs: RT });
cmd('config', 'ip domain-name <word:n>', (c, a) => void (ios(c).domainName = str(a, 'n')));
cmd('config', 'ip domain name <word:n>', (c, a) => void (ios(c).domainName = str(a, 'n')));
cmd('config', 'no ip domain-name', (c) => void (ios(c).domainName = undefined));
cmd('config', 'no ip domain-lookup', (c) => void (ios(c).domainLookup = false));
cmd('config', 'no ip domain lookup', (c) => void (ios(c).domainLookup = false));
cmd('config', 'ip domain-lookup', (c) => void (ios(c).domainLookup = true));
cmd('config', 'ip name-server <ip:ip>', (c, a) => {
  if (!ios(c).nameServers.includes(str(a, 'ip'))) ios(c).nameServers.push(str(a, 'ip'));
});
cmd('config', 'no ip name-server <ip:ip>', (c, a) => void (ios(c).nameServers = ios(c).nameServers.filter((x) => x !== str(a, 'ip'))));
cmd('config', 'ip host <word:h> <ip:ip>', (c, a) => void (ios(c).hosts[str(a, 'h').toLowerCase()] = str(a, 'ip')));
cmd('config', 'no ip host <word:h>', (c, a) => void delete ios(c).hosts[str(a, 'h').toLowerCase()]);
cmd('config', 'ip dns server', (c) => void (ios(c).extraLines.includes('ip dns server') || ios(c).extraLines.push('ip dns server')), { approx: true });

const addUser = (c: CliCtx, name: string, pw: string, secret: boolean, priv = 1) => {
  if (pwTooShort(c, pw)) return;
  const o = ios(c);
  const u = o.users.find((x) => x.name === name);
  if (u) Object.assign(u, { password: pw, secret, privilege: priv });
  else o.users.push({ name, password: pw, secret, privilege: priv });
  bump(c); // PPP CHAP / PAP depend on the local usernames
};
cmd('config', 'username <word:u> secret <word:pw>', (c, a) => addUser(c, str(a, 'u'), str(a, 'pw'), true));
cmd('config', 'username <word:u> password <word:pw>', (c, a) => addUser(c, str(a, 'u'), str(a, 'pw'), false));
cmd('config', 'username <word:u> privilege <num:p:0-15> secret <word:pw>', (c, a) => addUser(c, str(a, 'u'), str(a, 'pw'), true, Number(a.p)));
cmd('config', 'username <word:u> privilege <num:p:0-15> password <word:pw>', (c, a) => addUser(c, str(a, 'u'), str(a, 'pw'), false, Number(a.p)));
for (const p of ['', 'privilege <num:p:0-15> ']) {
  const lvl = (a: Args) => (a.p === undefined ? 1 : Number(a.p));
  cmd('config', `username <word:u> ${p}secret 5 <word:h>`, (c, a) => {
    if (!isType5(str(a, 'h'))) return void c.out.push('ERROR: The secret you entered is not a valid encrypted secret.');
    addUser(c, str(a, 'u'), str(a, 'h'), true, lvl(a));
  });
  cmd('config', `username <word:u> ${p}secret 0 <word:pw>`, (c, a) => addUser(c, str(a, 'u'), str(a, 'pw'), true, lvl(a)));
  cmd('config', `username <word:u> ${p}password 0 <word:pw>`, (c, a) => addUser(c, str(a, 'u'), str(a, 'pw'), false, lvl(a)));
  cmd('config', `username <word:u> ${p}password 7 <word:pw>`, (c, a) => addUser(c, str(a, 'u'), plain7(str(a, 'pw')), false, lvl(a)));
}
cmd('config', 'no username <word:u>', (c, a) => {
  ios(c).users = ios(c).users.filter((u) => u.name !== str(a, 'u'));
  bump(c);
});

const genKeys = (c: CliCtx, bits: number, out: string[]) => {
  const o = ios(c);
  if (bits < 360 || bits > 4096) return out.push('% Invalid modulus size. Range is 360 to 4096.');
  o.rsaBits = bits;
  if (!o.sshVersion) o.sshVersion = 1;
  out.push(`% Generating ${bits} bit RSA keys, keys will be non-exportable...[OK]`, `%SSH-5-ENABLED: SSH 1.99 has been enabled`);
};
const keyPrecheck = (c: CliCtx): boolean => {
  if (/^(router|switch)$/i.test(c.d.name)) {
    c.out.push('% Please define a hostname other than Router.');
    return false;
  }
  if (!ios(c).domainName) {
    c.out.push('% Please define a domain-name first.');
    return false;
  }
  return true;
};
cmd('config', 'crypto key generate rsa', (c) => {
  if (!keyPrecheck(c)) return;
  c.out.push(`The name for the keys will be: ${c.d.name}.${ios(c).domainName}`, 'Choose the size of the key modulus in the range of 360 to 4096 for your', '  General Purpose Keys. Choosing a key modulus greater than 512 may take', '  a few minutes.', '');
  c.s.ask('How many bits in the modulus [512]: ', false, (x) => {
    const out: string[] = [];
    genKeys(c, Number(x.trim() || '512'), out);
    return out.join('\n');
  });
});
cmd('config', 'crypto key generate rsa general-keys modulus <num:b:360-4096>', (c, a) => {
  if (keyPrecheck(c)) genKeys(c, Number(a.b), c.out);
});
cmd('config', 'crypto key generate rsa modulus <num:b:360-4096>', (c, a) => {
  if (keyPrecheck(c)) genKeys(c, Number(a.b), c.out);
});
cmd('config', 'crypto key zeroize rsa', (c) => {
  ios(c).rsaBits = undefined;
  c.out.push('% All RSA keys will be removed.', '%SSH-5-DISABLED: SSH 1.99 has been disabled');
});
cmd('config', 'ip ssh version <num:v:1-2>', (c, a) => {
  const o = ios(c);
  if (Number(a.v) === 2 && (o.rsaBits ?? 0) < 768) return void c.out.push('Please create RSA keys with at least 768 bits to use SSH version 2 (crypto key generate rsa).');
  o.sshVersion = Number(a.v);
});
cmd('config', 'ip ssh time-out <num:t:1-120>', () => {}, { approx: true });
cmd('config', 'ip ssh authentication-retries <num:t:0-5>', () => {}, { approx: true });
cmd('config', 'banner motd <rest:text>', (c, a) => {
  const t = str(a, 'text');
  const delim = t[0];
  const end = t.indexOf(delim, 1);
  ios(c).banner = end > 0 ? t.slice(1, end) : t.slice(1);
});
cmd('config', 'no banner motd', (c) => void (ios(c).banner = undefined));
// lines
cmd('config', 'line console 0', (c) => c.s.enterLine('con'));
cmd('config', 'line vty <num:a:0-15> <num:b:0-15>', (c) => c.s.enterLine('vty'));
cmd('config', 'line vty <num:a:0-15>', (c) => c.s.enterLine('vty'));
cmd('config', 'line aux 0', (c) => c.s.enterLine('aux'));
const auxLine: LineCfg = { login: 'none', transport: 'none' };
const line = (c: CliCtx): LineCfg => (c.s.lineKind === 'con' ? ios(c).lineCon : c.s.lineKind === 'vty' ? ios(c).lineVty : auxLine);
cmd('line', 'password <word:pw>', (c, a) => void (pwTooShort(c, str(a, 'pw')) || (line(c).password = str(a, 'pw'))));
cmd('line', 'password 7 <word:pw>', (c, a) => void (line(c).password = plain7(str(a, 'pw'))));
cmd('line', 'password 0 <word:pw>', (c, a) => void (line(c).password = str(a, 'pw')));
cmd('line', 'no password', (c) => void (line(c).password = undefined));
cmd('line', 'login', (c) => {
  const l = line(c);
  l.login = 'login';
  if (!l.password) c.out.push('% Login disabled on line, until \'password\' is set');
});
cmd('line', 'login local', (c) => {
  line(c).login = 'local';
  if (ios(c).aaaNewModel) c.out.push('% PacketShala: "aaa new-model" is on, so this line uses AAA method lists ("login authentication <list>"); real IOS does not accept "login local" now.');
});
cmd('line', 'no login', (c) => void (line(c).login = 'none'));
cmd('line', 'transport input {ssh|telnet|all|none}:t', (c, a) => void (line(c).transport = str(a, 't') as 'ssh'));
cmd('line', 'transport input {ssh|telnet} {ssh|telnet}', (c) => void (line(c).transport = 'all'));
cmd('line', 'exec-timeout <num:m:0-35791> [<num:s:0-2147483>]', (c, a) => void (line(c).execTimeout = `${a.m} ${a.s ?? 0}`));
cmd('line', 'access-class <word:acl> in', (c, a) => void (line(c).accessClass = str(a, 'acl')));
cmd('line', 'no access-class <word:acl> in', (c) => void (line(c).accessClass = undefined));
cmd('line', 'ipv6 access-class <word:acl> in', (c, a) => void (line(c).accessClass6 = str(a, 'acl')));
cmd('line', 'no ipv6 access-class <word:acl> in', (c) => void (line(c).accessClass6 = undefined));
cmd('line', 'logging synchronous', () => {});
cmd('line', 'privilege level <num:l:0-15>', () => {}, { approx: true });

// interfaces
cmd('config', 'interface <if:if>', (c, a) => c.s.enterInterface(str(a, 'if')));
cmd('config', 'interface range <rest:r>', (c, a) => c.s.enterRange(str(a, 'r')));
cmd('config', 'no interface <if:if>', (c, a) => {
  const n = str(a, 'if');
  const i = findIface(c.d, n);
  if (!i || !['loopback', 'subif', 'vlan', 'portchannel', 'tunnel'].includes(i.kind)) return void c.out.push('% Invalid input detected (only logical interfaces can be removed)');
  c.d.interfaces = c.d.interfaces.filter((x) => x !== i);
  if (i.kind === 'portchannel') for (const m of c.d.interfaces) if (m.channelGroup && `Port-channel${m.channelGroup.id}` === i.name) m.channelGroup = undefined;
  bump(c);
});

// VLANs
const VTP_CLIENT = 'VTP VLAN configuration not allowed when device is in CLIENT mode.';
cmd('config', 'vlan <vlist:v>', (c, a) => {
  if (vtpMode(c.d) === 'client') return void c.out.push(VTP_CLIENT);
  const set = parseVlanList(str(a, 'v'))!;
  for (const v of set) {
    if (v < 1 || v > 4094) return void c.out.push('% Bad VLAN list - VLAN IDs must be 1-4094');
    if (v >= 1002 && v <= 1005) return void c.out.push(`% Default VLAN ${v} may not be deleted/modified`);
  }
  const fresh = [...set].filter((v) => !ios(c).vlans[v]);
  for (const v of fresh) ios(c).vlans[v] = { name: `VLAN${String(v).padStart(4, '0')}` };
  if (fresh.length) vtpChanged(c.d);
  c.s.vlans = [...set];
  c.s.setMode('vlan');
  bump(c);
}, { devs: SW });
cmd('config', 'no vlan <vlist:v>', (c, a) => {
  if (vtpMode(c.d) === 'client') return void c.out.push(VTP_CLIENT);
  for (const v of parseVlanList(str(a, 'v'))!) {
    if (v === 1) {
      c.out.push('%Default VLAN 1 may not be deleted.');
      continue;
    }
    delete ios(c).vlans[v];
  }
  vtpChanged(c.d);
  bump(c);
}, { devs: SW });
cmd('vlan', 'name <word:n>', (c, a) => {
  for (const v of c.s.vlans) if (ios(c).vlans[v]) ios(c).vlans[v].name = str(a, 'n');
  vtpChanged(c.d);
  bump(c);
});
cmd('vlan', 'shutdown', (c) => {
  for (const v of c.s.vlans) ios(c).vlans[v].shutdown = true;
  bump(c);
});
cmd('vlan', 'no shutdown', (c) => {
  for (const v of c.s.vlans) ios(c).vlans[v].shutdown = false;
  bump(c);
});

// routing
cmd('config', 'ip routing', (c) => {
  ios(c).ipRouting = true;
  bump(c);
}, { devs: 'l3switch,router,firewall' });
cmd('config', 'no ip routing', (c) => {
  if (c.d.type !== 'l3switch') return void c.out.push('% PacketShala: routers always route (no ip routing is only simulated on L3 switches)');
  ios(c).ipRouting = false;
  bump(c);
}, { devs: 'l3switch,router,firewall' });
cmd('config', 'ip default-gateway <ip:gw>', (c, a) => {
  ios(c).defaultGateway = str(a, 'gw');
  bump(c);
});
cmd('config', 'no ip default-gateway', (c) => {
  ios(c).defaultGateway = undefined;
  bump(c);
});

const addRoute = (c: CliCtx, a: Args) => {
  const net = str(a, 'net');
  const mask = str(a, 'mask');
  if (!isValidMask(mask)) return void c.out.push('%Inconsistent address and mask');
  if (networkOf(net, mask) !== net) return void c.out.push('%Inconsistent address and mask');
  const nh = a.nh as string | undefined;
  const ifn = a.if as string | undefined;
  if (ifn && ifn !== 'Null0' && !findIface(c.d, ifn)) return void c.out.push('% Invalid input detected (interface does not exist)');
  if (nh && c.d.interfaces.some((i) => i.ip === nh)) return void c.out.push('%Invalid next hop address (it\'s this router)');
  const ad = a.ad ? Number(a.ad) : 1;
  const iface = ifn === 'Null0' ? ifn : ifn ? findIface(c.d, ifn)!.name : undefined;
  const list = ios(c).staticRoutes;
  const ex = list.find((r) => r.prefix === net && r.mask === mask && r.nextHop === nh && r.iface === iface);
  if (ex) ex.ad = ad;
  else list.push({ prefix: net, mask, nextHop: nh, iface, ad });
  bump(c);
};
cmd('config', 'ip route <ip:net> <ip:mask> <ip:nh> [<num:ad:1-255>]', addRoute, { devs: 'router,l3switch,firewall' });
cmd('config', 'ip route <ip:net> <ip:mask> <if:if> [<num:ad:1-255>]', addRoute, { devs: 'router,l3switch,firewall' });
cmd('config', 'ip route <ip:net> <ip:mask> <if:if> <ip:nh> [<num:ad:1-255>]', addRoute, { devs: 'router,l3switch,firewall' });
cmd('config', 'no ip route <ip:net> <ip:mask>', (c, a) => {
  ios(c).staticRoutes = ios(c).staticRoutes.filter((r) => !(r.prefix === str(a, 'net') && r.mask === str(a, 'mask')));
  bump(c);
}, { devs: 'router,l3switch,firewall' });
cmd('config', 'no ip route <ip:net> <ip:mask> <ip:nh>', (c, a) => {
  ios(c).staticRoutes = ios(c).staticRoutes.filter((r) => !(r.prefix === str(a, 'net') && r.mask === str(a, 'mask') && r.nextHop === str(a, 'nh')));
  bump(c);
}, { devs: 'router,l3switch,firewall' });
cmd('config', 'no ip route <ip:net> <ip:mask> <if:if>', (c, a) => {
  const n = str(a, 'if') === 'Null0' ? 'Null0' : findIface(c.d, str(a, 'if'))?.name;
  ios(c).staticRoutes = ios(c).staticRoutes.filter((r) => !(r.prefix === str(a, 'net') && r.mask === str(a, 'mask') && r.iface === n));
  bump(c);
}, { devs: 'router,l3switch,firewall' });

cmd('config', 'router ospf <num:pid:1-65535>', (c, a) => {
  const pid = Number(a.pid);
  const o = ios(c);
  if (!o.ospf.find((p) => p.pid === pid)) {
    if (o.ospf.length) c.out.push(`% PacketShala simulates one OSPF process per device; process ${o.ospf[0].pid} is used.`);
    else o.ospf.push({ pid, networks: [], passive: [] });
  }
  c.s.ospfPid = o.ospf.find((p) => p.pid === pid)?.pid ?? o.ospf[0].pid;
  c.s.setMode('router');
  bump(c);
}, { devs: RT });
cmd('config', 'no router ospf <num:pid:1-65535>', (c, a) => {
  ios(c).ospf = ios(c).ospf.filter((p) => p.pid !== Number(a.pid));
  bump(c);
}, { devs: RT });
const proc = (c: CliCtx) => ios(c).ospf.find((p) => p.pid === c.s.ospfPid) || ios(c).ospf[0];
cmd('router', 'network <ip:ip> <ip:wild> area <num:area:0-4294967295>', (c, a) => {
  const p = proc(c);
  const ex = p.networks.find((n) => n.ip === str(a, 'ip') && n.wildcard === str(a, 'wild'));
  if (ex) ex.area = Number(a.area);
  else p.networks.push({ ip: str(a, 'ip'), wildcard: str(a, 'wild'), area: Number(a.area) });
  bump(c);
});
cmd('router', 'network <ip:ip> <ip:wild> area <ip:areaip>', (c, a) => {
  proc(c).networks.push({ ip: str(a, 'ip'), wildcard: str(a, 'wild'), area: ipToInt(str(a, 'areaip')) });
  bump(c);
});
cmd('router', 'no network <ip:ip> <ip:wild> area <num:area:0-4294967295>', (c, a) => {
  const p = proc(c);
  p.networks = p.networks.filter((n) => !(n.ip === str(a, 'ip') && n.wildcard === str(a, 'wild')));
  bump(c);
});
cmd('router', 'router-id <ip:rid>', (c, a) => {
  const hadRid = !!getState(c.topo).ospf.get(c.d.id)?.rid;
  proc(c).routerId = str(a, 'rid');
  if (hadRid) c.out.push('% OSPF: Reload or use "clear ip ospf process" command, for this to take effect', '  (PacketShala applies the new router-id immediately)');
  bump(c);
});
cmd('router', 'no router-id', (c) => {
  proc(c).routerId = undefined;
  bump(c);
});
cmd('router', 'passive-interface default', (c) => {
  proc(c).passiveDefault = true;
  proc(c).passive = [];
  bump(c);
});
cmd('router', 'no passive-interface default', (c) => {
  proc(c).passiveDefault = false;
  proc(c).passive = [];
  bump(c);
});
cmd('router', 'passive-interface <if:if>', (c, a) => {
  const i = findIface(c.d, str(a, 'if'));
  if (!i) return void c.out.push('% Invalid interface');
  const p = proc(c);
  if (p.passiveDefault) p.passive = p.passive.filter((x) => x !== i.name);
  else if (!p.passive.includes(i.name)) p.passive.push(i.name);
  bump(c);
});
cmd('router', 'no passive-interface <if:if>', (c, a) => {
  const i = findIface(c.d, str(a, 'if'));
  if (!i) return void c.out.push('% Invalid interface');
  const p = proc(c);
  if (p.passiveDefault) {
    if (!p.passive.includes(i.name)) p.passive.push(i.name);
  } else p.passive = p.passive.filter((x) => x !== i.name);
  bump(c);
});
cmd('router', 'default-information originate', (c) => {
  Object.assign(proc(c), { defaultOriginate: true, defaultOriginateMetric: undefined, defaultOriginateType: undefined });
  ios(c).extraLines = ios(c).extraLines.filter((x) => x !== '__ospf_default_always');
  bump(c);
});
cmd('router', 'default-information originate always', (c) => {
  Object.assign(proc(c), { defaultOriginate: true, defaultOriginateMetric: undefined, defaultOriginateType: undefined });
  if (!ios(c).extraLines.includes('__ospf_default_always')) ios(c).extraLines.push('__ospf_default_always');
  bump(c);
});
cmd('router', 'no default-information originate', (c) => {
  proc(c).defaultOriginate = false;
  bump(c);
});
cmd('router', 'auto-cost reference-bandwidth <num:bw:1-4294967>', (c, a) => {
  proc(c).refBw = Number(a.bw);
  c.out.push('% OSPF: Reference bandwidth is changed.', '        Please ensure reference bandwidth is consistent across all routers.');
  bump(c);
});
cmd('router', 'log-adjacency-changes', () => {});

// DHCP server
cmd('config', 'ip dhcp pool <word:n>', (c, a) => {
  const o = ios(c);
  if (!o.dhcpPools.find((p) => p.name === str(a, 'n'))) o.dhcpPools.push({ name: str(a, 'n') });
  c.s.pool = str(a, 'n');
  c.s.setMode('dhcp');
  bump(c);
}, { devs: RT + ',switch' });
cmd('config', 'no ip dhcp pool <word:n>', (c, a) => {
  ios(c).dhcpPools = ios(c).dhcpPools.filter((p) => p.name !== str(a, 'n'));
  bump(c);
});
const pool = (c: CliCtx) => ios(c).dhcpPools.find((p) => p.name === c.s.pool)!;
cmd('dhcp', 'network <ip:net> <ip:mask>', (c, a) => {
  if (!isValidMask(str(a, 'mask'))) return void c.out.push('% Invalid mask');
  pool(c).network = networkOf(str(a, 'net'), str(a, 'mask'));
  pool(c).mask = str(a, 'mask');
  bump(c);
});
cmd('dhcp', 'network <ip:net> /<num:p:1-30>', (c, a) => {
  pool(c).mask = prefixToMask(Number(a.p));
  pool(c).network = networkOf(str(a, 'net'), pool(c).mask!);
  bump(c);
});
cmd('dhcp', 'default-router <ip:gw>', (c, a) => void (pool(c).defaultRouter = str(a, 'gw')));
cmd('dhcp', 'dns-server <ip:d>', (c, a) => void (pool(c).dns = str(a, 'd')));
cmd('dhcp', 'domain-name <word:d>', (c, a) => void (pool(c).domain = str(a, 'd')));
cmd('dhcp', 'lease <num:d:0-365> [<num:h:0-23>] [<num:m:0-59>]', (c, a) => void (pool(c).lease = Number(a.d)));
cmd('dhcp', 'no default-router', (c) => void (pool(c).defaultRouter = undefined));
cmd('dhcp', 'no dns-server', (c) => void (pool(c).dns = undefined));
cmd('dhcp', 'no network', (c) => {
  pool(c).network = undefined;
  pool(c).mask = undefined;
});
cmd('config', 'ip dhcp excluded-address <ip:a> [<ip:b>]', (c, a) => {
  const s = str(a, 'a');
  const e = (a.b as string) || s;
  if (ipToInt(e) < ipToInt(s)) return void c.out.push('% Invalid address range');
  ios(c).dhcpExcluded.push({ start: s, end: e });
  bump(c);
});
cmd('config', 'no ip dhcp excluded-address <ip:a> [<ip:b>]', (c, a) => {
  ios(c).dhcpExcluded = ios(c).dhcpExcluded.filter((x) => x.start !== str(a, 'a'));
  bump(c);
});
cmd('config', 'ip dhcp snooping', (c) => {
  ios(c).dhcpSnooping = true;
  bump(c);
}, { devs: SW });
cmd('config', 'no ip dhcp snooping', (c) => {
  ios(c).dhcpSnooping = false;
  bump(c);
}, { devs: SW });
cmd('config', 'ip dhcp snooping vlan <vlist:v>', (c, a) => {
  const s = new Set([...ios(c).dhcpSnoopingVlans, ...parseVlanList(str(a, 'v'))!]);
  ios(c).dhcpSnoopingVlans = [...s].sort((x, y) => x - y);
  bump(c);
}, { devs: SW });
cmd('config', 'ip arp inspection vlan <vlist:v>', (c, a) => {
  const s = new Set([...ios(c).arpInspectionVlans, ...parseVlanList(str(a, 'v'))!]);
  ios(c).arpInspectionVlans = [...s].sort((x, y) => x - y);
  bump(c);
}, { devs: SW });
cmd('config', 'no ip arp inspection vlan <vlist:v>', (c, a) => {
  const rm = parseVlanList(str(a, 'v'))!;
  ios(c).arpInspectionVlans = ios(c).arpInspectionVlans.filter((v) => !rm.has(v));
  bump(c);
}, { devs: SW });
cmd('config', 'ip dhcp snooping information option', () => {}, { devs: SW, approx: true });
cmd('config', 'no ip dhcp snooping information option', () => {}, { devs: SW, approx: true });

// ACLs
const addAclEntry = (c: CliCtx, name: string, type: 'standard' | 'extended', numbered: boolean, text: string, seq?: number) => {
  const o = ios(c);
  let acl = o.acls[name];
  if (!acl) acl = o.acls[name] = { name, type, numbered, entries: [] };
  if (acl.type !== type) return void c.out.push(`% ${name} is an ${acl.type} access list`);
  const nextSeq = seq ?? (acl.entries.length ? Math.max(...acl.entries.map((e) => e.seq)) + 10 : 10);
  if (/^remark\b/i.test(text.trim())) {
    acl.entries.push({ seq: nextSeq, action: 'permit', proto: 'ip', src: '0.0.0.0', srcWild: '0.0.0.0', dst: '0.0.0.0', dstWild: '0.0.0.0', hits: 0, remark: text.trim().slice(6).trim() });
    return;
  }
  const e = parseAclEntry(type, text, nextSeq);
  if ('error' in e) return void c.out.push(e.error);
  if (acl.entries.some((x) => x.seq === nextSeq)) return void c.out.push('% Duplicate sequence number');
  if (e.srcWild !== '255.255.255.255' && (ipToInt(e.src) & ipToInt(e.srcWild)) !== 0) e.src = intAnd(e.src, e.srcWild);
  acl.entries.push(e as AclEntry);
  acl.entries.sort((x, y) => x.seq - y.seq);
  bump(c);
};
function intAnd(a: string, w: string) {
  const n = (ipToInt(a) & ~ipToInt(w)) >>> 0;
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}
cmd('config', 'access-list <num:n:1-2699> <rest:entry>', (c, a) => {
  const kind = aclKind(str(a, 'n'));
  if (!kind) return void c.out.push('% Invalid access list number (standard: 1-99, 1300-1999; extended: 100-199, 2000-2699)');
  addAclEntry(c, str(a, 'n'), kind, true, str(a, 'entry'));
});
cmd('config', 'no access-list <num:n:1-2699>', (c, a) => {
  delete ios(c).acls[str(a, 'n')];
  bump(c);
});
cmd('config', 'ip access-list {standard|extended}:t <word:n>', (c, a) => {
  const t = str(a, 't') as 'standard' | 'extended';
  const n = str(a, 'n');
  const k = aclKind(n);
  if (k && k !== t) return void c.out.push(`% ${n} is not a valid ${t} access-list number`);
  const o = ios(c);
  if (!o.acls[n]) o.acls[n] = { name: n, type: t, numbered: !!k, entries: [] };
  c.s.acl = n;
  c.s.setMode(t === 'standard' ? 'stdacl' : 'extacl');
});
cmd('config', 'no ip access-list {standard|extended} <word:n>', (c, a) => {
  delete ios(c).acls[str(a, 'n')];
  bump(c);
});
cmd('stdacl,extacl', '{permit|deny|remark} <rest:r>', (c, a) => {
  const acl = ios(c).acls[c.s.acl];
  const kw = [...a.kw!][0];
  addAclEntry(c, acl.name, acl.type, acl.numbered, `${kw} ${str(a, 'r')}`);
});
cmd('stdacl,extacl', '<num:seq:1-2147483647> {permit|deny|remark} <rest:r>', (c, a) => {
  const acl = ios(c).acls[c.s.acl];
  const kw = [...a.kw!].find((k) => ['permit', 'deny', 'remark'].includes(k))!;
  addAclEntry(c, acl.name, acl.type, acl.numbered, `${kw} ${str(a, 'r')}`, Number(a.seq));
});
cmd('stdacl,extacl', 'no <num:seq:1-2147483647>', (c, a) => {
  const acl = ios(c).acls[c.s.acl];
  acl.entries = acl.entries.filter((e) => e.seq !== Number(a.seq));
  bump(c);
});

// NAT
cmd('config', 'ip nat inside source static <ip:l> <ip:g>', (c, a) => {
  const n = ios(c).nat;
  n.statics = n.statics.filter((s) => s.local !== str(a, 'l'));
  n.statics.push({ local: str(a, 'l'), global: str(a, 'g') });
  bump(c);
}, { devs: RT });
cmd('config', 'no ip nat inside source static <ip:l> <ip:g>', (c, a) => {
  ios(c).nat.statics = ios(c).nat.statics.filter((s) => s.local !== str(a, 'l'));
  c.d.runtime.nat = c.d.runtime.nat.filter((e) => !(e.static && e.insideLocal === str(a, 'l')));
  bump(c);
}, { devs: RT });
cmd('config', 'ip nat inside source list <word:acl> interface <if:if> overload', (c, a) => {
  const i = findIface(c.d, str(a, 'if'));
  if (!i) return void c.out.push('% Invalid interface');
  const n = ios(c).nat;
  n.dynamics = n.dynamics.filter((x) => x.acl !== str(a, 'acl'));
  n.dynamics.push({ acl: str(a, 'acl'), iface: i.name, overload: true });
  bump(c);
}, { devs: RT });
cmd('config', 'ip nat inside source list <word:acl> pool <word:pool> [overload]', (c, a) => {
  const n = ios(c).nat;
  n.dynamics = n.dynamics.filter((x) => x.acl !== str(a, 'acl'));
  n.dynamics.push({ acl: str(a, 'acl'), pool: str(a, 'pool'), overload: has(a, 'overload') });
  if (!n.pools[str(a, 'pool')]) c.out.push(`%Pool ${str(a, 'pool')} not found (define it with "ip nat pool")`);
  bump(c);
}, { devs: RT });
cmd('config', 'no ip nat inside source list <word:acl> <rest:x>', (c, a) => {
  ios(c).nat.dynamics = ios(c).nat.dynamics.filter((x) => x.acl !== str(a, 'acl'));
  bump(c);
}, { devs: RT });
cmd('config', 'ip nat pool <word:n> <ip:s> <ip:e> netmask <ip:m>', (c, a) => {
  if (ipToInt(str(a, 'e')) < ipToInt(str(a, 's'))) return void c.out.push('%End address less than start address');
  ios(c).nat.pools[str(a, 'n')] = { start: str(a, 's'), end: str(a, 'e'), mask: str(a, 'm') };
  bump(c);
}, { devs: RT });
cmd('config', 'ip nat pool <word:n> <ip:s> <ip:e> prefix-length <num:p:1-32>', (c, a) => {
  ios(c).nat.pools[str(a, 'n')] = { start: str(a, 's'), end: str(a, 'e'), mask: prefixToMask(Number(a.p)) };
  bump(c);
}, { devs: RT });
cmd('config', 'no ip nat pool <word:n>', (c, a) => {
  delete ios(c).nat.pools[str(a, 'n')];
  bump(c);
}, { devs: RT });

// STP
cmd('config', 'spanning-tree mode {pvst|rapid-pvst|mst}:m', (c) => c.out.push('% PacketShala: spanning tree runs on switches; on a router this line (Packet Tracer writes it into router configs) is ignored.'), { devs: L3 });
cmd('config', 'spanning-tree extend system-id', () => {}, { devs: SW }); // always on: bridge priority = priority + VLAN id
cmd('config', 'no spanning-tree extend system-id', (c) => c.out.push('% PacketShala: the extended system ID is always used (bridge priority = priority + VLAN number), as on Catalyst 2960 / 3650 switches.'), { devs: SW });
cmd('config', 'spanning-tree mode {pvst|rapid-pvst|mst}:m', (c, a) => {
  if (str(a, 'm') === 'mst') return void c.out.push('% PacketShala: MST is not simulated; use pvst or rapid-pvst.');
  ios(c).stpMode = str(a, 'm') as 'pvst';
  bump(c);
}, { devs: SW });
cmd('config', 'spanning-tree vlan <vlist:v> priority <num:p:0-61440>', (c, a) => {
  const p = Number(a.p);
  if (p % 4096) return void c.out.push('% Bridge Priority must be in increments of 4096.', '% Allowed values are:', '  0     4096  8192  12288 16384 20480 24576 28672', '  32768 36864 40960 45056 49152 53248 57344 61440');
  for (const v of parseVlanList(str(a, 'v'))!) ios(c).stpPriority[v] = p;
  bump(c);
}, { devs: SW });
cmd('config', 'no spanning-tree vlan <vlist:v> priority', (c, a) => {
  for (const v of parseVlanList(str(a, 'v'))!) delete ios(c).stpPriority[v];
  bump(c);
}, { devs: SW });
cmd('config', 'spanning-tree vlan <vlist:v> root {primary|secondary}:r', (c, a) => {
  const st = getState(c.topo);
  for (const v of parseVlanList(str(a, 'v'))!) {
    if (str(a, 'r') === 'secondary') {
      ios(c).stpPriority[v] = 28672;
      continue;
    }
    const info = st.stp.get(v);
    const me = info?.bridges.get(c.d.id);
    const rootPrio = me ? info!.bridges.get(me.rootDev)!.prio - v : 32768;
    ios(c).stpPriority[v] = me && me.rootDev !== c.d.id && rootPrio <= 24576 ? Math.max(0, rootPrio - 4096) : 24576;
  }
  bump(c);
}, { devs: SW });
cmd('config', 'spanning-tree portfast default', (c) => void (ios(c).extraLines.includes('spanning-tree portfast default') || ios(c).extraLines.push('spanning-tree portfast default')), { devs: SW, approx: true });
cmd('config', 'spanning-tree portfast bpduguard default', (c) => {
  if (!ios(c).extraLines.includes('spanning-tree portfast bpduguard default')) ios(c).extraLines.push('spanning-tree portfast bpduguard default');
  for (const i of c.d.interfaces) if (i.portfast) i.bpduguard = true;
  bump(c);
}, { devs: SW });

// services
cmd('config', 'cdp run', (c) => void (ios(c).cdpRun = true));
cmd('config', 'no cdp run', (c) => void (ios(c).cdpRun = false));
cmd('config', 'lldp run', (c) => void (ios(c).lldpRun = true));
cmd('config', 'no lldp run', (c) => void (ios(c).lldpRun = false));
cmd('config', 'ntp server <ip:ip>', (c, a) => void (ios(c).ntpServers.includes(str(a, 'ip')) || ios(c).ntpServers.push(str(a, 'ip'))));
cmd('config', 'no ntp server <ip:ip>', (c, a) => void (ios(c).ntpServers = ios(c).ntpServers.filter((x) => x !== str(a, 'ip'))));
cmd('config', 'logging host <ip:ip>', (c, a) => void (ios(c).loggingHosts.includes(str(a, 'ip')) || ios(c).loggingHosts.push(str(a, 'ip'))));
cmd('config', 'logging <ip:ip>', (c, a) => void (ios(c).loggingHosts.includes(str(a, 'ip')) || ios(c).loggingHosts.push(str(a, 'ip'))));
cmd('config', 'no logging host <ip:ip>', (c, a) => void (ios(c).loggingHosts = ios(c).loggingHosts.filter((x) => x !== str(a, 'ip'))));
cmd('config', 'logging trap <word:l>', () => {}, { approx: true });
cmd('config', 'snmp-server community <word:n> {RO|RW|ro|rw}:m', (c, a) => {
  ios(c).snmpCommunities = ios(c).snmpCommunities.filter((s) => s.name !== str(a, 'n'));
  ios(c).snmpCommunities.push({ name: str(a, 'n'), mode: str(a, 'm').toUpperCase() as 'RO' });
}, { approx: true });
cmd('config', 'no snmp-server community <word:n>', (c, a) => void (ios(c).snmpCommunities = ios(c).snmpCommunities.filter((s) => s.name !== str(a, 'n'))), { approx: true });
cmd('config', 'snmp-server {location|contact} <rest:x>', () => {}, { approx: true });
cmd('config', 'clock timezone <rest:x>', () => {}, { approx: true });
cmd('config', 'mac address-table aging-time <num:t:0-1000000>', () => {}, { devs: SW, approx: true });

// ---------------------------------------------------------------------------
// interface configuration
// ---------------------------------------------------------------------------
cmd(IFM, 'description <rest:d>', (c, a) => {
  for (const i of ifaces(c)) i.description = str(a, 'd');
});
cmd(IFM, 'no description', (c) => {
  for (const i of ifaces(c)) i.description = undefined;
});
cmd(IFM, 'shutdown', (c) => {
  for (const i of ifaces(c)) {
    const b = statusOf(c, i);
    if (i.shutdown) continue;
    i.shutdown = true;
    bump(c);
    linkMessages(c, i, b);
  }
});
cmd(IFM, 'no shutdown', (c) => {
  for (const i of ifaces(c)) {
    const b = statusOf(c, i);
    const wasErr = i.errDisabled;
    if (!i.shutdown && !wasErr) continue;
    i.shutdown = false;
    i.errDisabled = false;
    if (i.portSecurity) i.portSecurity.learned = [];
    bump(c);
    linkMessages(c, i, b);
    const dup = duplexWarning(c.topo, c.d, i);
    if (dup) {
      c.out.push(dup);
      sendSyslog(c.topo, c.d.id, dup);
    }
    if (i.dhcpClient && !i.ip) {
      const m = dhcpClientRequest(c.topo, c.d, i);
      if (m) c.out.push(m);
    }
  }
});

const isL2Port = (c: CliCtx, i: Iface) => isSwitchType(c.d.type) && i.switchport && i.kind !== 'vlan';
cmd(IFM, 'ip address <ip:ip> <ip:mask>', (c, a) => {
  const ip = str(a, 'ip');
  const mask = str(a, 'mask');
  for (const i of ifaces(c)) {
    if (isL2Port(c, i)) {
      c.out.push(c.d.type === 'l3switch' ? '% IP addresses may not be configured on L2 links. (use "no switchport" first)' : '% Invalid input detected: switch ports are layer 2 - configure the IP on "interface vlan X"');
      return;
    }
    if (!isValidMask(mask)) return void c.out.push(`Bad mask 0x${ipToInt(mask).toString(16).toUpperCase()} for address ${ip}`);
    if (maskToPrefix(mask) < 31 && (ip === networkOf(ip, mask) || ip === broadcastOf(ip, mask))) return void c.out.push(`Bad mask /${maskToPrefix(mask)} for address ${ip}`);
    if (i.kind === 'subif' && i.encapVlan === undefined) return void c.out.push('% Configuring IP routing on a LAN subinterface is only allowed if that', 'subinterface is already configured as part of an IEEE 802.10, IEEE 802.1Q,', 'or ISL vLAN.');
    const overlap = c.d.interfaces.find((o) => o !== i && o.ip && o.mask && (sameSubnet(ip, o.ip, o.mask) || sameSubnet(o.ip, ip, mask)));
    if (overlap) return void c.out.push(`% ${networkOf(ip, mask)} overlaps with ${overlap.name}`);
    i.ip = ip;
    i.mask = mask;
    i.dhcpClient = false;
    delete i.lease;
    bump(c);
  }
});
cmd(IFM, 'no ip address', (c) => {
  for (const i of ifaces(c)) {
    i.ip = undefined;
    i.mask = undefined;
    i.dhcpClient = false;
    delete i.lease;
  }
  bump(c);
});
// switchport
const swIfaces = (c: CliCtx) => {
  const list = ifaces(c);
  if (list.some((i) => !i.switchport)) {
    c.out.push('% Command rejected: interface is not a switchport (use "switchport" first)');
    return [];
  }
  return list;
};
const ensureVlan = (c: CliCtx, v: number) => {
  if (!ios(c).vlans[v]) {
    ios(c).vlans[v] = { name: `VLAN${String(v).padStart(4, '0')}` };
    c.out.push(`% Access VLAN does not exist. Creating vlan ${v}`);
  }
};
const applyToPoMembers = (c: CliCtx, i: Iface, fn: (m: Iface) => void) => {
  if (i.kind !== 'portchannel') return;
  for (const m of c.d.interfaces) if (m.channelGroup && `Port-channel${m.channelGroup.id}` === i.name) fn(m);
};
const swSet = (c: CliCtx, fn: (i: Iface) => void) => {
  for (const i of swIfaces(c)) {
    fn(i);
    applyToPoMembers(c, i, fn);
  }
  bump(c);
};
cmd(IFM, 'switchport mode access', (c) => swSet(c, (i) => (i.swMode = 'access')), { devs: SW });
cmd(IFM, 'switchport mode trunk', (c) => swSet(c, (i) => (i.swMode = 'trunk')), { devs: SW });
cmd(IFM, 'switchport mode dynamic {auto|desirable}:m', (c, a) => swSet(c, (i) => (i.swMode = `dynamic ${str(a, 'm')}` as 'dynamic auto')), { devs: SW });
cmd(IFM, 'no switchport mode', (c) => swSet(c, (i) => (i.swMode = 'dynamic auto')), { devs: SW });
cmd(IFM, 'switchport access vlan <num:v:1-4094>', (c, a) => {
  ensureVlan(c, Number(a.v));
  swSet(c, (i) => (i.accessVlan = Number(a.v)));
}, { devs: SW });
cmd(IFM, 'no switchport access vlan', (c) => swSet(c, (i) => (i.accessVlan = 1)), { devs: SW });
cmd(IFM, 'switchport voice vlan <num:v:1-4094>', (c, a) => {
  ensureVlan(c, Number(a.v));
  swSet(c, (i) => (i.voiceVlan = Number(a.v)));
}, { devs: SW });
cmd(IFM, 'no switchport voice vlan [<num:v:1-4094>]', (c) => swSet(c, (i) => (i.voiceVlan = undefined)), { devs: SW });
cmd(IFM, 'switchport trunk native vlan <num:v:1-4094>', (c, a) => swSet(c, (i) => (i.nativeVlan = Number(a.v))), { devs: SW });
cmd(IFM, 'no switchport trunk native vlan', (c) => swSet(c, (i) => (i.nativeVlan = 1)), { devs: SW });
cmd(IFM, 'switchport trunk encapsulation {dot1q|isl|negotiate}:e', (c, a) => {
  if (str(a, 'e') !== 'dot1q') c.out.push('% PacketShala: only 802.1Q trunking is simulated (ISL is obsolete).');
}, { devs: SW });
cmd(IFM, 'switchport trunk allowed vlan <vlist:v>', (c, a) => swSet(c, (i) => (i.allowedVlans = vlanListToString(parseVlanList(str(a, 'v'))!))), { devs: SW });
cmd(IFM, 'switchport trunk allowed vlan {all|none}:v', (c, a) => swSet(c, (i) => (i.allowedVlans = str(a, 'v'))), { devs: SW });
cmd(IFM, 'switchport trunk allowed vlan add <vlist:v>', (c, a) =>
  swSet(c, (i) => {
    const cur = parseVlanList(i.allowedVlans);
    if (!cur) return;
    for (const v of parseVlanList(str(a, 'v'))!) cur.add(v);
    i.allowedVlans = vlanListToString(cur);
  }), { devs: SW });
cmd(IFM, 'switchport trunk allowed vlan remove <vlist:v>', (c, a) =>
  swSet(c, (i) => {
    let cur = parseVlanList(i.allowedVlans);
    if (!cur) cur = parseVlanList('1-4094')!;
    for (const v of parseVlanList(str(a, 'v'))!) cur.delete(v);
    i.allowedVlans = vlanListToString(cur);
  }), { devs: SW });
cmd(IFM, 'switchport trunk allowed vlan except <vlist:v>', (c, a) =>
  swSet(c, (i) => {
    const cur = parseVlanList('1-4094')!;
    for (const v of parseVlanList(str(a, 'v'))!) cur.delete(v);
    i.allowedVlans = vlanListToString(cur);
  }), { devs: SW });
cmd(IFM, 'no switchport trunk allowed vlan', (c) => swSet(c, (i) => (i.allowedVlans = 'all')), { devs: SW });
cmd(IFM, 'switchport nonegotiate', (c) => {
  const list = swIfaces(c);
  if (list.some((i) => !i.swMode || i.swMode.startsWith('dynamic'))) return void c.out.push('Command rejected: Conflict between \'nonegotiate\' and \'dynamic\' status.');
  swSet(c, (i) => (i.nonegotiate = true));
}, { devs: SW });
cmd(IFM, 'no switchport nonegotiate', (c) => swSet(c, (i) => (i.nonegotiate = false)), { devs: SW });
cmd(IFM, 'no switchport', (c) => {
  if (c.d.type !== 'l3switch') return void c.out.push('% Invalid input detected: this switch only supports layer-2 ports');
  for (const i of ifaces(c)) {
    i.switchport = false;
    i.accessVlan = 1;
  }
  bump(c);
}, { devs: SW });
cmd(IFM, 'switchport', (c) => {
  for (const i of ifaces(c)) {
    if (i.kind !== 'eth' && i.kind !== 'portchannel') continue;
    i.switchport = true;
    i.ip = undefined;
    i.mask = undefined;
    i.swMode = i.swMode || 'dynamic auto';
  }
  bump(c);
}, { devs: SW });

// port security
const ps = (i: Iface) => (i.portSecurity = i.portSecurity || { enabled: false, max: 1, violation: 'shutdown', sticky: false, macs: [], learned: [], violations: 0 });
cmd(IFM, 'switchport port-security', (c) => {
  for (const i of swIfaces(c)) {
    if ((i.swMode || 'dynamic auto').startsWith('dynamic')) return void c.out.push(`Command rejected: ${i.name} is a dynamic port.`);
    if (i.swMode === 'trunk') return void c.out.push(`Command rejected: ${i.name} is a trunk port (PacketShala simulates port-security on access ports).`);
    ps(i).enabled = true;
  }
  bump(c);
}, { devs: SW });
cmd(IFM, 'no switchport port-security', (c) => {
  for (const i of ifaces(c)) if (i.portSecurity) i.portSecurity.enabled = false;
  bump(c);
}, { devs: SW });
cmd(IFM, 'switchport port-security maximum <num:n:1-132>', (c, a) => {
  for (const i of swIfaces(c)) ps(i).max = Number(a.n);
  bump(c);
}, { devs: SW });
cmd(IFM, 'switchport port-security violation {shutdown|restrict|protect}:v', (c, a) => {
  for (const i of swIfaces(c)) ps(i).violation = str(a, 'v') as 'shutdown';
}, { devs: SW });
cmd(IFM, 'switchport port-security mac-address sticky', (c) => {
  for (const i of swIfaces(c)) {
    const p = ps(i);
    p.sticky = true;
    p.macs.push(...p.learned);
    p.learned = [];
  }
  bump(c);
}, { devs: SW });
cmd(IFM, 'no switchport port-security mac-address sticky', (c) => {
  for (const i of swIfaces(c)) ps(i).sticky = false;
}, { devs: SW });
cmd(IFM, 'switchport port-security mac-address [sticky] <mac:m>', (c, a) => {
  if (!isValidMac(str(a, 'm'))) return void c.out.push('% Invalid MAC address (use format H.H.H, e.g. 0001.4312.ab01)');
  for (const i of swIfaces(c)) {
    const p = ps(i);
    if (!p.macs.includes(str(a, 'm').toLowerCase())) p.macs.push(str(a, 'm').toLowerCase());
  }
  bump(c);
}, { devs: SW });

// STP interface
cmd(IFM, 'spanning-tree portfast', (c) => {
  for (const i of ifaces(c)) i.portfast = true;
  c.out.push('%Warning: portfast should only be enabled on ports connected to a single', ' host. Connecting hubs, concentrators, switches, bridges, etc... to this', ' interface  when portfast is enabled, can cause temporary bridging loops.', ' Use with CAUTION');
  if (ios(c).extraLines.includes('spanning-tree portfast bpduguard default')) for (const i of ifaces(c)) i.bpduguard = true;
  bump(c);
}, { devs: SW });
cmd(IFM, 'spanning-tree portfast edge', (c) => {
  for (const i of ifaces(c)) i.portfast = true;
  bump(c);
}, { devs: SW });
cmd(IFM, 'no spanning-tree portfast', (c) => {
  for (const i of ifaces(c)) i.portfast = false;
  bump(c);
}, { devs: SW });
cmd(IFM, 'spanning-tree bpduguard enable', (c) => {
  for (const i of ifaces(c)) i.bpduguard = true;
  bump(c);
}, { devs: SW });
cmd(IFM, '{no} spanning-tree bpduguard', (c) => {
  for (const i of ifaces(c)) i.bpduguard = false;
  bump(c);
}, { devs: SW });
cmd(IFM, 'spanning-tree bpduguard disable', (c) => {
  for (const i of ifaces(c)) i.bpduguard = false;
  bump(c);
}, { devs: SW });
cmd(IFM, 'spanning-tree cost <num:c:1-200000000>', (c, a) => {
  for (const i of ifaces(c)) i.stpCost = Number(a.c);
  bump(c);
}, { devs: SW });
cmd(IFM, 'spanning-tree port-priority <num:p:0-240>', (c, a) => {
  if (Number(a.p) % 16) return void c.out.push('% Port Priority in increments of 16 is required');
  for (const i of ifaces(c)) i.stpPortPriority = Number(a.p);
  bump(c);
}, { devs: SW });

// EtherChannel
cmd(IFM, 'channel-group <num:n:1-48> mode {on|active|passive|desirable|auto}:m', (c, a) => {
  const id = Number(a.n);
  const po = `Port-channel${id}`;
  const list = ifaces(c);
  let poIf = findIface(c.d, po);
  if (!poIf) {
    const first = list[0];
    poIf = { ...JSON.parse(JSON.stringify(first)), name: po, kind: 'portchannel', mac: first.mac, channelGroup: undefined, description: undefined, shutdown: false } as Iface;
    c.d.interfaces.push(poIf);
    c.out.push(`Creating a port-channel interface ${po}`);
  }
  for (const i of list) {
    i.channelGroup = { id, mode: str(a, 'm') as 'on' };
    if (poIf.switchport) {
      i.swMode = poIf.swMode;
      i.accessVlan = poIf.accessVlan;
      i.nativeVlan = poIf.nativeVlan;
      i.allowedVlans = poIf.allowedVlans;
    }
  }
  bump(c);
}, { devs: SW });
cmd(IFM, 'no channel-group', (c) => {
  for (const i of ifaces(c)) i.channelGroup = undefined;
  bump(c);
}, { devs: SW });

// sub-interfaces, helpers, ACL, NAT, OSPF per interface
cmd('subif', 'encapsulation dot1Q <num:v:1-4094> [native]', (c, a) => {
  const i = ifaces(c)[0];
  const parent = i.parent!;
  const clash = c.d.interfaces.find((o) => o !== i && o.parent === parent && o.encapVlan === Number(a.v));
  if (clash) return void c.out.push(`% Configuration of multiple subinterfaces of the same main interface with the same VID (${a.v}) is not permitted. This VID is already configured on ${clash.name}.`);
  i.encapVlan = Number(a.v);
  i.encapNative = has(a, 'native');
  bump(c);
});
cmd('subif', 'no encapsulation dot1Q', (c) => {
  ifaces(c)[0].encapVlan = undefined;
  bump(c);
});
cmd(IFM, 'ip helper-address <ip:h>', (c, a) => {
  for (const i of ifaces(c)) {
    i.helpers = i.helpers || [];
    if (!i.helpers.includes(str(a, 'h'))) i.helpers.push(str(a, 'h'));
  }
});
cmd(IFM, 'no ip helper-address [<ip:h>]', (c, a) => {
  for (const i of ifaces(c)) i.helpers = a.h ? (i.helpers || []).filter((x) => x !== a.h) : [];
});
cmd(IFM, 'ip access-group <word:acl> {in|out}:dir', (c, a) => {
  for (const i of ifaces(c)) {
    if (isL2Port(c, i)) return void c.out.push('% PacketShala: port ACLs on layer-2 ports are not simulated - apply the ACL to a routed interface or SVI.');
    if (str(a, 'dir') === 'in') i.aclIn = str(a, 'acl');
    else i.aclOut = str(a, 'acl');
  }
  bump(c);
});
cmd(IFM, 'no ip access-group <word:acl> {in|out}:dir', (c, a) => {
  for (const i of ifaces(c)) {
    if (str(a, 'dir') === 'in') i.aclIn = undefined;
    else i.aclOut = undefined;
  }
  bump(c);
});
cmd(IFM, 'no ip access-group {in|out}:dir', (c, a) => {
  for (const i of ifaces(c)) {
    if (str(a, 'dir') === 'in') i.aclIn = undefined;
    else i.aclOut = undefined;
  }
  bump(c);
});
cmd(IFM, 'ip nat {inside|outside}:d', (c, a) => {
  for (const i of ifaces(c)) i.nat = str(a, 'd') as 'inside';
  bump(c);
}, { devs: RT });
cmd(IFM, 'no ip nat {inside|outside}', (c) => {
  for (const i of ifaces(c)) i.nat = undefined;
  bump(c);
}, { devs: RT });
cmd(IFM, 'ip ospf cost <num:c:1-65535>', (c, a) => {
  for (const i of ifaces(c)) i.ospfCost = Number(a.c);
  bump(c);
}, { devs: RT });
cmd(IFM, 'no ip ospf cost', (c) => {
  for (const i of ifaces(c)) i.ospfCost = undefined;
  bump(c);
}, { devs: RT });
cmd(IFM, 'ip ospf priority <num:p:0-255>', (c, a) => {
  for (const i of ifaces(c)) i.ospfPriority = Number(a.p);
  bump(c);
}, { devs: RT });
cmd(IFM, 'ip ospf hello-interval <num:h:1-65535>', (c, a) => {
  for (const i of ifaces(c)) i.ospfHello = Number(a.h);
  bump(c);
}, { devs: RT });
cmd(IFM, 'ip ospf dead-interval <num:h:1-65535>', (c, a) => {
  for (const i of ifaces(c)) i.ospfDead = Number(a.h);
  bump(c);
}, { devs: RT });
cmd(IFM, 'no ip ospf {hello-interval|dead-interval|priority}:k', (c, a) => {
  for (const i of ifaces(c)) {
    if (str(a, 'k') === 'hello-interval') i.ospfHello = undefined;
    if (str(a, 'k') === 'dead-interval') i.ospfDead = undefined;
    if (str(a, 'k') === 'priority') i.ospfPriority = undefined;
  }
  bump(c);
}, { devs: RT });
cmd(IFM, 'ip ospf <num:pid:1-65535> area <num:area:0-4294967295>', (c, a) => {
  const o = ios(c);
  if (!o.ospf.length) o.ospf.push({ pid: Number(a.pid), networks: [], passive: [] });
  for (const i of ifaces(c)) if (i.ip) o.ospf[0].networks.push({ ip: i.ip, wildcard: '0.0.0.0', area: Number(a.area) });
  bump(c);
}, { devs: RT });
cmd(IFM, 'ip dhcp snooping trust', (c) => {
  for (const i of ifaces(c)) i.dhcpSnoopTrust = true;
}, { devs: SW });
cmd(IFM, 'no ip dhcp snooping trust', (c) => {
  for (const i of ifaces(c)) i.dhcpSnoopTrust = false;
}, { devs: SW });
cmd(IFM, 'ip arp inspection trust', (c) => {
  for (const i of ifaces(c)) i.arpInspTrust = true;
}, { devs: SW });
cmd(IFM, 'no ip arp inspection trust', (c) => {
  for (const i of ifaces(c)) i.arpInspTrust = false;
}, { devs: SW });
cmd(IFM, 'ip dhcp snooping limit rate <num:r:1-2048>', () => {}, { devs: SW, approx: true });
cmd(IFM, 'clock rate <num:r:300-8000000>', (c, a) => {
  for (const i of ifaces(c)) {
    if (i.kind !== 'serial') return void c.out.push('% Invalid input detected: clock rate is only valid on serial interfaces');
    i.clockRate = Number(a.r);
  }
  bump(c);
});
cmd(IFM, 'no clock rate', (c) => {
  for (const i of ifaces(c)) delete i.clockRate;
  bump(c);
});
// serial encapsulation and PPP authentication: the line protocol goes down on a mismatch
const serialOnly = (c: CliCtx, f: (i: Iface) => void) => {
  const list = ifaces(c);
  if (list.some((i) => i.kind !== 'serial')) return void c.out.push('% Invalid input detected: HDLC / PPP encapsulation is configured on serial interfaces');
  const before = list.map((i) => statusOf(c, i));
  for (const i of list) f(i);
  bump(c);
  list.forEach((i, k) => {
    const after = statusOf(c, i);
    if (after.proto !== before[k].proto && after.line) {
      const m = `%LINEPROTO-5-UPDOWN: Line protocol on Interface ${i.name}, changed state to ${after.proto ? 'up' : 'down'}`;
      c.out.push(m);
      sendSyslog(c.topo, c.d.id, m);
    }
  });
};
cmd('if,ifrange', 'encapsulation {hdlc|ppp}:e', (c, a) => serialOnly(c, (i) => {
  i.encap = str(a, 'e') === 'ppp' ? 'ppp' : undefined;
  if (!i.encap) {
    delete i.pppAuth;
    delete i.papSent;
  }
}), { devs: L3 });
cmd('if,ifrange', 'no encapsulation <rest:x>', (c) => serialOnly(c, (i) => {
  delete i.encap;
  delete i.pppAuth;
  delete i.papSent;
}), { devs: L3 });
const pppOnly = (c: CliCtx, f: (i: Iface) => void) => serialOnly(c, (i) => {
  if (i.encap !== 'ppp') return void c.out.push(`% ${i.name}: PPP commands need "encapsulation ppp" first`);
  f(i);
});
cmd('if,ifrange', 'ppp authentication {chap|pap}:m', (c, a) => pppOnly(c, (i) => void (i.pppAuth = [str(a, 'm') as 'chap'])), { devs: L3 });
cmd('if,ifrange', 'ppp authentication {chap|pap}:m {chap|pap}:n', (c, a) => pppOnly(c, (i) => void (i.pppAuth = [...new Set([str(a, 'm'), str(a, 'n')])] as ('chap' | 'pap')[])), { devs: L3 });
cmd('if,ifrange', 'no ppp authentication', (c) => serialOnly(c, (i) => void delete i.pppAuth), { devs: L3 });
cmd('if,ifrange', 'ppp pap sent-username <word:u> password <word:p>', (c, a) => pppOnly(c, (i) => void (i.papSent = { user: str(a, 'u'), password: str(a, 'p') })), { devs: L3 });
cmd('if,ifrange', 'ppp pap sent-username <word:u> password 0 <word:p>', (c, a) => pppOnly(c, (i) => void (i.papSent = { user: str(a, 'u'), password: str(a, 'p') })), { devs: L3 });
cmd('if,ifrange', 'no ppp pap sent-username', (c) => serialOnly(c, (i) => void delete i.papSent), { devs: L3 });

cmd(IFM, 'bandwidth <num:b:1-10000000>', (c, a) => {
  for (const i of ifaces(c)) {
    i.bandwidth = Number(a.b);
    i.bandwidthSet = true;
  }
  bump(c);
});
cmd(IFM, 'cdp enable', (c) => {
  for (const i of ifaces(c)) i.cdp = true;
});
cmd(IFM, 'no cdp enable', (c) => {
  for (const i of ifaces(c)) i.cdp = false;
});
cmd(IFM, 'nameif <word:z>', (c, a) => {
  for (const i of ifaces(c)) i.zone = str(a, 'z');
  bump(c);
}, { devs: 'firewall' });
cmd(IFM, 'security-level <num:l:0-100>', (c, a) => {
  for (const i of ifaces(c)) i.securityLevel = Number(a.l);
  bump(c);
}, { devs: 'firewall' });

// ---------------------------------------------------------------------------
// helpers used by commands
// ---------------------------------------------------------------------------
export function saveStartup(d: Device) {
  d.startup = { name: d.name, ios: JSON.parse(JSON.stringify(d.ios)), ifaces: JSON.parse(JSON.stringify(d.interfaces)) };
}

export function isModified(d: Device): boolean {
  if (!d.startup) return true;
  return runningConfig(d) !== runningConfig(d, d.startup.ios, d.startup.ifaces, d.startup.name);
}

export function restoreStartup(topo: Topology, d: Device, merge: boolean) {
  const vlans = d.ios!.vlans;
  if (d.startup) {
    d.name = d.startup.name;
    d.ios = JSON.parse(JSON.stringify(d.startup.ios));
    const macs = new Map(d.interfaces.map((i) => [i.name, i.mac]));
    d.interfaces = JSON.parse(JSON.stringify(d.startup.ifaces));
    for (const i of d.interfaces) if (macs.has(i.name)) i.mac = macs.get(i.name)!;
    reconcileInterfaces(topo, d, ifaceMaker(topo, d.type)); // modules may have changed since the save
  } else if (!merge) {
    const macs = new Map(d.interfaces.map((i) => [i.name, i.mac]));
    d.ios = defaultIos(d.type);
    d.interfaces = buildInterfaces(topo, d.type, d.hw);
    for (const i of d.interfaces) if (macs.has(i.name)) i.mac = macs.get(i.name)!;
  }
  if (isSwitchType(d.type)) d.ios!.vlans = vlans; // VLANs live in vlan.dat and survive reloads
  if (!merge) {
    d.runtime.arp = [];
    d.runtime.mac = [];
    d.runtime.nat = [];
  }
  topo.rev++;
}

function resolveHost(c: CliCtx, host: string, steps?: SimStep[]): string | null {
  if (isIp(host)) return host;
  const r = dnsResolve(c.topo, c.d.id, host);
  steps?.push(...r.steps);
  if (!r.ok) {
    c.out.push(`Translating "${host}"${r.server ? `...domain server (${r.server})` : ''}`, `% Unrecognized host or address, or protocol not running.`);
    if (r.reason) c.out.push(`! PacketShala hint: ${r.reason}`);
    return null;
  }
  c.out.push(`Translating "${host}"...domain server (${r.server}) [OK]`);
  return r.ip!;
}

function doPing(c: CliCtx, host: string, o: PingOpts) {
  const { count, size = 100, timeout = 2 } = o;
  if (isIp6(host)) return doPing6(c, host, Math.min(count, 100), o.source);
  const before: SimStep[] = [];
  const ip = resolveHost(c, host, before);
  if (!ip) return;
  let source: string | undefined;
  if (o.source) {
    source = pingSource(c.d, o.source);
    if (!source) return void c.out.push('% Invalid source interface - use an interface name or one of the addresses of this device');
  }
  const r = ping(c.topo, c.d.id, ip, count, { source, size: o.size, df: o.df });
  c.out.push('Type escape sequence to abort.', `Sending ${count}, ${size}-byte ICMP Echos to ${ip}, timeout is ${timeout} seconds:`);
  if (source) c.out.push(`Packet sent with a source address of ${r.srcIp}`);
  if (o.df) c.out.push('Packet sent with the DF bit set');
  const marks = r.results.join('');
  for (let k = 0; k < marks.length; k += 70) c.out.push(marks.slice(k, k + 70));
  const okN = r.results.filter((x) => x === '!').length;
  c.out.push(`Success rate is ${Math.floor((okN / count) * 100)} percent (${okN}/${count})${okN ? ', round-trip min/avg/max = 0/1/4 ms' : ''}`);
  if (!r.ok && r.reason) c.out.push(`! PacketShala hint: ${r.reason}`);
  else if (r.lossy) c.out.push('! PacketShala hint: packets are lost on a link of this path - look at "show interfaces" (CRC, late collisions) for a duplex mismatch or a bad cable.');
  else if (r.results[0] === '.' && okN) c.out.push('! PacketShala note: the first packet was lost while ARP resolved the next-hop MAC address (normal Cisco behaviour).');
  c.s.lastSim = pingView(c.d, r, { name: host, before });
}

function doTrace(c: CliCtx, host: string, o: { source?: string; minTtl?: number; maxTtl?: number } = {}) {
  if (isIp6(host)) return doTrace6(c, host);
  const ip = resolveHost(c, host);
  if (!ip) return;
  let source: string | undefined;
  if (o.source) {
    source = pingSource(c.d, o.source);
    if (!source) return void c.out.push('% Invalid source address');
  }
  const r = traceroute(c.topo, c.d.id, ip, o.maxTtl ?? 30, { source, minTtl: o.minTtl });
  c.out.push('Type escape sequence to abort.', `Tracing the route to ${ip}`, '');
  for (const h of r.hops) c.out.push(`${String(h.ttl).padStart(3)} ${h.ip ? `${h.ip} 0 msec 1 msec 0 msec` : '*  *  *'}`);
  c.s.lastSim = traceView(c.d, ip, r);
}

export function vtyCheck(topo: Topology, fromId: string, host: string, proto: 'ssh' | 'telnet'): { ok: boolean; target?: Device; msg?: string; srcSeen?: string } {
  const six = isIp6(host);
  const r = (six ? appRequest6 : appRequest)(topo, fromId, host, 'tcp', proto === 'ssh' ? 22 : 23, proto === 'ssh' ? 'SSH' : 'Telnet');
  if (!r.ok || !r.device) {
    const refused = r.device ? true : false;
    return { ok: false, msg: `% Connection ${refused ? 'refused by remote host' : 'timed out; remote host not responding'}\n! PacketShala hint: ${r.reason}` };
  }
  const t = r.device;
  if (!t.ios) return { ok: false, msg: '% Connection refused by remote host' };
  const ac = t.ios.lineVty.accessClass;
  if (ac && t.ios.acls[ac] && !six) {
    const acl = t.ios.acls[ac];
    const hit = acl.entries.find((e) => e.remark === undefined && ((ipToInt(r.srcSeen!) & ~ipToInt(e.srcWild)) >>> 0) === ((ipToInt(e.src) & ~ipToInt(e.srcWild)) >>> 0));
    if (hit) hit.hits++;
    if (!hit || hit.action === 'deny') return { ok: false, msg: `% Connection refused by remote host\n! PacketShala hint: access-class ${ac} on ${t.name}'s VTY lines denies source ${r.srcSeen}` };
  }
  const ac6 = t.ios.lineVty.accessClass6;
  if (ac6 && six) {
    const hit = checkAcl6(t, ac6, { src: r.srcSeen!, dst: host, proto: 'tcp', dport: proto === 'ssh' ? 22 : 23, ttl: 64, v6: true }, true);
    if (hit && !hit.permit) return { ok: false, msg: `% Connection refused by remote host\n! PacketShala hint: ipv6 access-class ${ac6} on ${t.name}'s VTY lines denies source ${r.srcSeen}` };
  }
  return { ok: true, target: t, srcSeen: r.srcSeen };
}

registerIpv6(cmd);
registerEigrp(cmd);
registerRip(cmd);
registerCcna2(cmd, { linkMessages, ping: doPing, trace: doTrace });
registerFiles(cmd);
registerRouting(cmd);
registerVpn(cmd);
registerServices(cmd);
registerVoice(cmd);
