// "show" commands about the device itself: version, sessions, lines, log, NTP, licences ...
import { behindTty, ttyOf } from '../cables';
import type { Device, Topology } from '../types';
import type { Session } from './session';
import { consoleOf, vtyList } from './session';
import { lineOf, vtyMax, type LineKind } from './lines';
import { runningConfig } from './runconfig';
import { SEVERITY } from '../console';
import { regText } from '../boot';
import { familyOf, flashOf, md5Of, runningImage, sizeOf, FLASH_TOTAL } from '../images';
import { hostOf, isSwitchType, shortIfName } from '../devices';
import { hwModel, hwOf } from '../hardware';
import { clockOf, fmtAge, fmtDate, netTime, since, uptimeText, zoneOf } from '../time';
import { ntpStatus } from '../services';
import { serviceListening } from '../sim';
import { md5hex } from '../md5crypt';

const pad = (s: string | number, n: number) => String(s).padEnd(n);
const lpad = (s: string | number, n: number) => String(s).padStart(n);

/** serial number made from the MAC address, so that it stays the same */
export const serialNo = (d: Device): string => 'PSH' + (parseInt((d.interfaces[0]?.mac ?? '0').replace(/\W/g, '').slice(-7) || '0', 16) % 100000000).toString(36).toUpperCase().padStart(8, '0');
/** "2911", "2960-24TT" */
export const modelId = (d: Device): string => hwModel(hwOf(d)?.model ?? '')?.id ?? d.model;
export const pid = (d: Device): string => {
  const m = modelId(d);
  if (d.type === 'router') return /^\d{4}$/.test(m) && Number(m) >= 4000 ? `ISR${m}/K9` : /^\d/.test(m) ? `CISCO${m}/K9` : m;
  return isSwitchType(d.type) && /^\d/.test(m) ? `WS-C${m}${m.startsWith('2960-') ? '-L' : ''}` : m;
};

export function showVersion(topo: Topology, d: Device): string {
  const img = runningImage(d);
  const fam = familyOf(d).id.toUpperCase();
  const count = (f: (i: Device['interfaces'][number]) => boolean, what: string) => {
    const n = d.interfaces.filter(f).length;
    return n ? [`${n} ${what} interface${n > 1 ? 's' : ''}`] : [];
  };
  const sw = isSwitchType(d.type);
  const regNow = d.regNow ?? 0x2102;
  const regNext = d.confReg ?? 0x2102;
  const L = [
    `PacketShala IOS-style Software, ${fam} Software (${fam}-UNIVERSALK9-M), Version ${img.image} (logical simulation - NOT Cisco IOS)`,
    'This device is simulated by PacketShala. Output formats follow Cisco IOS for practice.',
    '',
    `ROM: PacketShala ${sw ? 'boot loader' : 'System Bootstrap'}, Version 1.0`,
    '',
    `${hostOf(d)} uptime is ${uptimeText(topo, d)}`,
    `System returned to ROM by ${d.runtime.why ?? 'power-on'}`,
    ...(d.runtime.clock?.src ? [`System restarted at ${fmtDate(clockOf(topo, d) - (netTime(topo) - (d.runtime.boot ?? 0)), zoneOf(d, clockOf(topo, d)), false)}`] : []),
    `System image file is "flash${sw ? ':/' : '0:'}${img.name}"`,
    `Last reload reason: ${d.runtime.why === 'reload' ? 'Reload Command' : d.runtime.why ?? 'power-on'}`,
    '',
    `${d.model} (${pid(d)}) processor with ${sw ? '65536K' : '491520K/32768K'} bytes of memory.`,
    `Processor board ID ${serialNo(d)}`,
    ...count((i) => i.kind === 'eth' && i.bandwidth < 1000000, 'FastEthernet'),
    ...count((i) => i.kind === 'eth' && i.bandwidth >= 1000000, 'Gigabit Ethernet'),
    ...count((i) => i.kind === 'serial', 'Serial'),
    ...count((i) => i.kind === 'vlan', 'Virtual Ethernet'),
    `${sw ? '64K' : '255K'} bytes of ${sw ? 'flash-simulated ' : ''}non-volatile configuration memory.`,
    `${Math.round(FLASH_TOTAL(d) / 1024)}K bytes of ${sw ? 'flash memory' : 'ATA System CompactFlash 0 (Read/Write)'}`,
    '',
    `Base ethernet MAC Address : ${d.interfaces[0]?.mac}`,
    `Model number              : ${pid(d)}`,
    `System serial number      : ${serialNo(d)}`,
  ];
  if (sw) L.push('', 'Switch Ports Model                     SW Version            SW Image', '------ ----- -----                     ----------            ----------', `*    1 ${pad(d.interfaces.filter((i) => i.kind === 'eth').length, 5)} ${pad(pid(d), 25)} ${pad(img.image ?? '', 21)} ${fam}-UNIVERSALK9-M`);
  L.push('', `Configuration register is ${sw ? '0xF' : regText(regNow)}${!sw && regNext !== regNow ? ` (will be ${regText(regNext)} at next reload)` : ''}`);
  return L.join('\n');
}

export function verify(d: Device, name: string, want?: string): string {
  const n = name.replace(/^flash(?:0)?:\/?/i, '');
  const f = flashOf(d).find((x) => x.name === n);
  if (!f) return `%Error verifying flash:${n} (No such file or directory)`;
  const h = md5Of(f);
  const dots = '.'.repeat(60);
  if (want) return `${dots}Done!\n${want.toLowerCase() === h ? `Verified (flash:${n}) = ${h}` : `%Error verifying flash:${n}\nComputed signature  = ${h}\nSubmitted signature = ${want}`}`;
  return `${dots}Done!\nverify /md5 (flash:${n}) = ${h}`;
}

export function showSecure(topo: Topology, d: Device): string {
  const s = d.ios!.secure ?? {};
  if (!s.image && !s.config) return `%IOS image and configuration resilience is not active`;
  return [
    `IOS resilience router id ${serialNo(d)}`,
    '',
    s.image ? `IOS image resilience version ${runningImage(d).image} activated at ${fmtDate(clockOf(topo, d), zoneOf(d, clockOf(topo, d)), false)}\nSecure archive flash0:${runningImage(d).name} type is image (elf) []\n  file size is ${sizeOf(runningImage(d))} bytes` : 'IOS image resilience is not active',
    '',
    s.config ? 'IOS configuration resilience version 15.1 activated\nSecure archive flash0:.runcfg.ar type is config' : 'IOS configuration resilience is not active',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// lines and sessions
// ---------------------------------------------------------------------------
/** number of the first VTY line in the list of all lines */
export const firstVty = (d: Device): number => (isSwitchType(d.type) ? 1 : /^(2621XM|1841|2811)$/.test(modelId(d)) ? 194 : 388);
export const absLine = (d: Device, kind: LineKind, n: number): number => (kind === 'con' ? 0 : kind === 'aux' ? 1 : firstVty(d) + n);
const age = (topo: Topology, t: number) => fmtAge(netTime(topo) - t);

export function showUsers(s: Session, topo: Topology): string {
  const d = s.d;
  const L = ['    Line       User       Host(s)              Idle       Location'];
  const row = (x: Session, n: number, name: string) => {
    const open = x.connections();
    L.push(`${x === s ? '*' : ' '}${lpad(n, 3)} ${pad(name, 10)}${pad(x.user, 11)}${pad(open.length ? open[0].s.target : 'idle', 21)}${pad(age(topo, x.used), 10)} ${x.from}`.trimEnd());
    for (const o of open.slice(1)) L.push(`${' '.repeat(26)}${o.s.target}`);
  };
  const con = s.vty ? consoleOf(topo, d.id) : s;
  if (con) row(con, 0, 'con 0');
  for (const v of vtyList(topo, d.id)) row(v, absLine(d, 'vty', v.vtyNo), `vty ${v.vtyNo}`);
  L.push('', '  Interface    User               Mode         Idle     Peer Address');
  return L.join('\n');
}

export function showSessions(s: Session, topo: Topology): string {
  const l = s.connections();
  if (!l.length) return '% No connections open';
  return ['Conn Host                Address             Byte  Idle Conn Name', ...l.map((x, k) => `${k === l.length - 1 ? '*' : ' '}${lpad(x.no, 3)} ${pad(hostOf(x.s.d), 20)}${pad(x.s.target, 20)}${lpad(0, 4)}  ${lpad(Math.floor((netTime(topo) - x.s.used) / 60000), 4)} ${hostOf(x.s.d)}`), '', '! PacketShala: "resume 1" goes back to a connection, Ctrl+Shift+6 and then x leaves it open'].join('\n');
}

interface Tcb {
  local: string;
  foreign: string;
  state: string;
}
function tcbs(s: Session, topo: Topology): Tcb[] {
  const d = s.d;
  const out: Tcb[] = [];
  const own = d.interfaces.find((i) => i.ip)?.ip ?? '0.0.0.0';
  vtyList(topo, d.id).forEach((v, k) => out.push({ local: `${own}.${v.proto === 'ssh' ? 22 : 23}`, foreign: `${v.from}.${49200 + k}`, state: 'ESTAB' }));
  s.connections().forEach((c, k) => out.push({ local: `${c.s.from}.${50100 + k}`, foreign: `${c.s.target}.${c.s.proto === 'ssh' ? 22 : 23}`, state: 'ESTAB' }));
  return out;
}
const tcbNo = (x: Tcb) => md5hex(x.local + x.foreign).slice(0, 8).toUpperCase();
export function showTcp(s: Session, topo: Topology, brief: boolean): string {
  const l = tcbs(s, topo);
  if (brief) return ['TCB       Local Address               Foreign Address             (state)', ...l.map((x) => `${tcbNo(x)}  ${pad(x.local, 28)}${pad(x.foreign, 28)}${x.state}`)].join('\n');
  return l
    .map((x) => {
      const cut = (y: string) => [y.slice(0, y.lastIndexOf('.')), y.slice(y.lastIndexOf('.') + 1)];
      return `Stand-alone TCP connection to host ${cut(x.foreign)[0]}\nConnection state is ${x.state}, I/O status: 1, unread input bytes: 0\nLocal host: ${cut(x.local)[0]}, Local port: ${cut(x.local)[1]}\nForeign host: ${cut(x.foreign)[0]}, Foreign port: ${cut(x.foreign)[1]}\n\nEnqueued packets for retransmit: 0, input: 0  mis-ordered: 0 (0 bytes)`;
    })
    .join('\n\n');
}

export function showSshSessions(topo: Topology, d: Device): string {
  const l = vtyList(topo, d.id).filter((v) => v.proto === 'ssh');
  if (!l.length) return '%No SSHv2 server connections running.\n%No SSHv1 server connections running.';
  const v = d.ios!.sshVersion === 2 ? '2.0' : '1.99';
  return ['Connection Version Mode Encryption  Hmac         State                 Username', ...l.flatMap((x) => ['IN ', 'OUT'].map((m) => `${pad(x.vtyNo, 11)}${pad(v, 8)}${pad(m, 5)}${pad('aes128-cbc', 12)}${pad('hmac-sha1', 13)}${pad('Session started', 22)}${x.user}`)), '%No SSHv1 server connections running.'].join('\n');
}

export function showLine(s: Session, topo: Topology): string {
  const d = s.d;
  const L = ['   Tty Line Typ     Tx/Rx    A Modem  Roty AccO AccI  Uses  Noise Overruns  Int'];
  const busy = new Set(vtyList(topo, d.id).map((v) => v.vtyNo));
  const row = (n: number, typ: string, kind: LineKind, k: number, on: boolean) => {
    const l = lineOf(d.ios!, kind, k);
    const sp = l.port?.speed ?? 9600;
    L.push(`${on ? '*' : ' '}${lpad(n, 5)}${lpad(n, 5)} ${pad(typ, 5)}${pad(kind === 'vty' ? '' : `${sp}/${sp}`, 11)}  -    -      -${lpad(l.accessClassOut ?? '-', 5)}${lpad(l.accessClass ?? '-', 5)}${lpad(on ? 1 : 0, 6)}${lpad(0, 7)}${lpad('0/0', 9)}    -`);
  };
  row(0, 'CTY', 'con', 0, !s.vty || !!consoleOf(topo, d.id));
  if (!isSwitchType(d.type)) row(1, 'AUX', 'aux', 0, false);
  for (const x of ttyOf(d)) L.push(` ${lpad(x.no, 5)}${lpad(x.no, 5)} ${pad('TTY', 5)}${pad('9600/9600', 11)}  -    -      -    -    -     0      0      0/0    ${shortIfName(x.iface.name)}${behindTty(topo, d, x.no) ? `   ! ${behindTty(topo, d, x.no)!.name}` : ''}`);
  for (let k = 0; k <= vtyMax(d); k++) row(absLine(d, 'vty', k), 'VTY', 'vty', k, busy.has(k));
  return L.join('\n');
}

export function showLineDetail(s: Session, topo: Topology, kind: LineKind, n: number): string {
  const d = s.d;
  const l = lineOf(d.ios!, kind, n);
  const x = kind === 'con' ? consoleOf(topo, d.id) : vtyList(topo, d.id).find((v) => v.vtyNo === n);
  const loc = l.extra?.find((e) => e.startsWith('location '))?.slice(9) ?? '';
  const p = l.port ?? {};
  const t = (l.execTimeout ?? '10 0').split(' ').map(Number);
  const T = (k: string | undefined) => (k === 'none' ? 'None' : k === 'all' || !k ? 'telnet  ssh' : k);
  return [
    ...showLine(s, topo).split('\n').filter((y, k) => !k || Number(y.slice(1, 6)) === absLine(d, kind, n)),
    '',
    `Line ${absLine(d, kind, n)}, Location: "${loc}", Type: ""`,
    'Length: 24 lines, Width: 80 columns',
    `Baud rate (TX/RX) is ${p.speed ?? 9600}/${p.speed ?? 9600}, ${p.parity && p.parity !== 'none' ? p.parity + ' parity' : 'no parity'}, ${p.stop ?? 1} stopbits, ${p.data ?? 8} databits`,
    `Status: ${x ? 'PSI Enabled, Ready, Active' : 'No Exit Banner'}`,
    `Timeouts:      Idle EXEC    Idle Session   Modem Answer  Session   Dispatch`,
    `               ${t[0] || t[1] ? `${String(Math.floor(t[0] / 60)).padStart(2, '0')}:${String(t[0] % 60).padStart(2, '0')}:${String(t[1] ?? 0).padStart(2, '0')}` : 'never   '}        never                        none     not set`,
    `Session limit is ${l.sessionLimit ?? 'not set'}.`,
    `Time since activation: ${x ? age(topo, x.opened) : 'never'}`,
    `Editing is enabled.`,
    l.history === 0 ? 'History is disabled.' : `History is enabled, history size is ${l.history ?? 20}.`,
    `Privilege level of this line: ${l.privilege ?? 1}`,
    `Allowed input transports are ${kind === 'vty' ? T(l.transport) : 'none'}.`,
    `Allowed output transports are ${T(l.transportOut)}.`,
    `Preferred transport is ${l.extra?.find((e) => e.startsWith('transport preferred '))?.split(' ')[2] ?? 'telnet'}.`,
  ].join('\n');
}

export function showTerminal(s: Session): string {
  const d = s.d;
  const n = absLine(d, s.vty ? 'vty' : 'con', s.vtyNo);
  return [
    `Line ${n}, Location: "", Type: "${s.vty ? 'XTERM' : ''}"`,
    `Length: ${s.termLen} lines, Width: ${s.termWidth} columns`,
    'Status: PSI Enabled, Ready, Active, No Exit Banner',
    'Capabilities: none',
    'Editing is enabled.',
    s.histSize ? `History is enabled, history size is ${s.histSize}.` : 'History is disabled.',
    'DNS resolution in show commands is enabled',
    'Full user help is disabled',
    `Terminal monitor is ${!s.vty || s.monitor ? 'on' : 'off'}`,
  ].join('\n');
}

export function showAliases(d: Device): string {
  const own = { h: 'help', lo: 'logout', p: 'ping', r: 'resume', s: 'show', u: 'undebug', un: 'undebug', w: 'where', ...(d.ios!.aliases ?? {}) };
  return ['Exec mode aliases:', ...Object.entries(own).map(([k, v]) => `  ${pad(k, 22)}${v}`)].join('\n');
}

// ---------------------------------------------------------------------------
// log, debug, NTP
// ---------------------------------------------------------------------------
export function showLogging(d: Device, lines: string[], more: string[]): string {
  const o = d.ios!;
  const c = o.log ?? {};
  const lv = (x: number | false | undefined, n: number, def = 7) => (x === false ? 'disabled' : `level ${SEVERITY[x ?? def]}, ${n} messages logged, xml disabled,\n                    filtering disabled`);
  const n = lines.length;
  return [
    `Syslog logging: ${c.off ? 'disabled' : 'enabled'} (0 messages dropped, 0 messages rate-limited,`,
    '                0 flushes, 0 overruns, xml disabled, filtering disabled)',
    '',
    'No Active Message Discriminator.',
    '',
    'No Inactive Message Discriminator.',
    '',
    `    Console logging: ${lv(c.console, n)}`,
    `    Monitor logging: ${lv(c.monitor, 0)}`,
    `    Buffer logging:  ${lv(c.buffer, n)}`,
    `    Exception Logging: size (${c.size ?? 8192} bytes)`,
    '    Count and timestamp logging messages: disabled',
    '',
    c.trap === false ? '    Trap logging: disabled' : `    Trap logging: level ${SEVERITY[c.trap ?? 6]}, ${n} message lines logged`,
    ...(c.trap === false ? [] : o.loggingHosts.map((h) => `        Logging to ${h}  (udp port 514, audit disabled, link up), ${n} message lines logged`)),
    ...(c.source ? [`        Logging Source-Interface:       ${c.source}`] : []),
    ...(c.buffer === false ? [] : ['', `Log Buffer (${c.size ?? 8192} bytes):`, '', ...lines.slice(-200), ...more.map((x) => `*${x}`)]),
  ].join('\n');
}

export function showDebugging(d: Device, all: [string, string][]): string {
  const on = d.runtime.dbg ?? [];
  if (!on.length) return '';
  const L: string[] = [];
  const gen = on.filter((x) => ['ip icmp', 'ip packet'].includes(x));
  if (gen.length) L.push('Generic IP:', ...gen.map((x) => `  ${x === 'ip packet' && on.some((y) => y.startsWith('ip packet acl ')) ? `IP packet debugging is on for access list ${on.find((y) => y.startsWith('ip packet acl '))!.slice(14)}` : all.find(([k]) => k === x)![1]}`), '');
  for (const [k, text] of all) if (on.includes(k) && !gen.includes(k)) L.push(text);
  return L.join('\n');
}

export function showNtp(topo: Topology, d: Device, assoc: boolean): string {
  const r = ntpStatus(topo, d.id);
  if (assoc) {
    const L = ['  address         ref clock       st   when   poll reach  delay  offset   disp'];
    for (const p of r.peers) L.push(`${r.synced && r.server === p.ip ? '*~' : p.ok ? '+~' : ' ~'}${pad(p.ip, 16)}${pad(p.ref, 16)}${lpad(p.stratum, 2)}${lpad(p.ok ? 12 : '-', 7)}${lpad(64, 7)}${lpad(p.ok ? 377 : 0, 6)}${lpad(p.ok ? '1.000' : '0.000', 7)}${lpad('0.000', 8)}${lpad(p.ok ? '0.120' : '16000.', 7)}`);
    if (d.ios?.ntp?.master) L.push(`${r.server ? ' ~' : '*~'}${pad('127.127.1.1', 16)}${pad('.LOCL.', 16)}${lpad(d.ios.ntp.master - 1, 2)}${lpad(8, 7)}${lpad(16, 7)}${lpad(377, 6)}${lpad('0.000', 7)}${lpad('0.000', 8)}${lpad('0.230', 7)}`);
    L.push(' * sys.peer, # selected, + candidate, - outlyer, x falseticker, ~ configured');
    for (const p of r.peers) if (!p.ok) L.push(`! PacketShala hint: ${p.ip}: ${p.reason}`);
    return L.join('\n');
  }
  const now = r.time ?? clockOf(topo, d);
  const hex = (x: number) => `${Math.floor(x / 1000 + 2208988800).toString(16).toUpperCase()}.${Math.floor(((x % 1000) / 1000) * 4294967296).toString(16).toUpperCase().padStart(8, '0')}`;
  if (r.synced)
    return [
      `Clock is synchronized, stratum ${r.stratum}, reference is ${r.ref}`,
      'nominal freq is 250.0000 Hz, actual freq is 249.9990 Hz, precision is 2**24',
      `reference time is ${hex(now)} (${fmtDate(now, zoneOf(d, now))})`,
      'clock offset is 0.00 msec, root delay is 0.00  msec',
      'root dispersion is 10.96 msec, peer dispersion is 0.12 msec.',
      "loopfilter state is 'CTRL' (Normal Controlled Loop), drift is - 0.000001193 s/s",
      'system poll interval is 6, last update was 4 sec ago.',
    ].join('\n');
  if (!d.ios?.ntpServers.length) return '%NTP is not enabled.';
  return `Clock is unsynchronized, stratum 16, no reference clock\nnominal freq is 250.0000 Hz, actual freq is 249.9990 Hz, precision is 2**24\nreference time is 00000000.00000000 (00:00:00.000 UTC Mon Jan 1 1990)\n! PacketShala hint: ${r.reason}`;
}

// ---------------------------------------------------------------------------
// keys, SNMP, processes, memory, licences, files
// ---------------------------------------------------------------------------
export function showRsa(topo: Topology, d: Device): string {
  const o = d.ios!;
  if (!o.rsaBits) return '';
  const seed = md5hex(`${hostOf(d)}${o.domainName}${o.rsaBits}`);
  let hex = '30' + (o.rsaBits > 1024 ? '820122' : '819F') + '300D06092A864886F70D01010105000381';
  while (hex.length < Math.min(o.rsaBits, 2048) / 4 + 60) hex += md5hex(seed + hex.length);
  const rows = (hex.toUpperCase().match(/.{1,64}/g) ?? []).map((x) => '  ' + (x.match(/.{1,8}/g) ?? []).join(' '));
  const at = fmtDate(clockOf(topo, d), zoneOf(d, clockOf(topo, d)), false);
  return [`% Key pair was generated at: ${at}`, `Key name: ${hostOf(d)}.${o.domainName}`, ' Storage Device: not specified', ' Usage: General Purpose Key', ' Key is not exportable.', ' Key Data:', ...rows].join('\n');
}

export function showSnmp(d: Device): string {
  const o = d.ios!;
  if (!o.snmpCommunities.length && !o.snmp?.users?.length) return '%SNMP agent not enabled';
  const s = d.runtime.snmp ?? { in: 0, bad: 0, get: 0, set: 0, out: 0, trap: 0 };
  return [
    `Chassis: ${o.snmp?.chassis ?? serialNo(d)}`,
    ...(o.snmp?.contact ? [`Contact: ${o.snmp.contact}`] : []),
    ...(o.snmp?.location ? [`Location: ${o.snmp.location}`] : []),
    `${s.in} SNMP packets input`,
    '    0 Bad SNMP version errors',
    `    ${s.bad} Unknown community name`,
    '    0 Illegal operation for community name supplied',
    '    0 Encoding errors',
    `    ${s.get} Number of requested variables`,
    `    ${s.set} Number of altered variables`,
    `    ${s.get} Get-request PDUs`,
    '    0 Get-next PDUs',
    `    ${s.set} Set-request PDUs`,
    `${s.out + s.trap} SNMP packets output`,
    `    ${s.out} Response PDUs`,
    `    ${s.trap} Trap PDUs`,
    `SNMP logging: ${o.snmp?.hosts?.length ? 'enabled' : 'disabled'}`,
    ...(o.snmp?.hosts ?? []).map((h) => `    Logging to ${h.ip}.162, 0/10, ${s.trap} sent, 0 dropped.`),
  ].join('\n');
}

export function showSnmpPart(d: Device, k: string): string {
  const o = d.ios!;
  const s = o.snmp ?? {};
  if (k === 'community') return o.snmpCommunities.map((c) => `Community name: ${c.name}\nCommunity Index: ${c.name}\nCommunity SecurityName: ${c.name}\nstorage-type: nonvolatile        active${c.acl ? ` access-list: ${c.acl}` : ''}  access: ${c.mode === 'RO' ? 'read-only' : 'read-write'}\n`).join('\n');
  if (k === 'host') return (s.hosts ?? []).map((h) => `Notification host: ${h.ip}   udp-port: 162   type: ${h.kind === 'informs' ? 'inform' : 'trap'}\nuser: ${h.community}      security model: v${h.version}\n`).join('\n');
  if (k === 'user') return (s.users ?? []).map((u) => `User name: ${u.name}\nEngine ID: 800000090300${(d.interfaces[0]?.mac ?? '').replace(/\W/g, '').toUpperCase()}\nstorage-type: nonvolatile        active\nAuthentication Protocol: ${u.auth?.toUpperCase() ?? 'None'}\nPrivacy Protocol: ${u.priv ? u.priv.toUpperCase().replace(' ', '') : 'None'}\nGroup-name: ${u.group}\n`).join('\n');
  if (k === 'group') return (s.groups ?? []).map((g) => `groupname: ${pad(g.name, 34)} security model:v3 ${g.level === 'noauth' ? 'noauth' : g.level}\nreadview : ${pad(g.read ?? 'v1default', 34)} writeview: ${g.write ?? '<no writeview specified>'}\nnotifyview: <no notifyview specified>\nrow status: active${g.acl ? `      access-list: ${g.acl}` : ''}\n`).join('\n');
  if (k === 'view') return [...(s.views ?? []).map((v) => `${v.name} ${v.oid} - ${v.how} nonvolatile active`), 'v1default iso - included permanent active'].join('\n');
  return (k === 'location' ? s.location : s.contact) ?? '';
}

function processList(d: Device): [string, string][] {
  const o = d.ios!;
  const L: [string, string][] = [['Csp', 'Load Meter'], ['Lst', 'Check heaps'], ['Cwe', 'Pool Manager'], ['Mst', 'Timers'], ['Mwe', 'ARP Input'], ['Mwe', 'IP Input']];
  if (o.cdpRun) L.push(['Mwe', 'CDP Protocol']);
  if (o.lldpRun) L.push(['Mwe', 'LLDP Protocol']);
  if (isSwitchType(d.type)) L.push(['Mwe', 'Spanning Tree'], ['Mwe', 'VTP Trap Process'], ['Mwe', 'DTP Protocol']);
  if (o.dhcpPools.length) L.push(['Mwe', 'DHCPD Receive'], ['Mwe', 'DHCPD Database']);
  if (o.nat.statics.length || o.nat.dynamics.length) L.push(['Mwe', 'IP NAT Ager']);
  for (const p of o.ospf) L.push(['Mwe', `OSPF-${p.pid} Router`], ['Mwe', `OSPF-${p.pid} Hello`]);
  for (const p of o.eigrp ?? []) L.push(['Mwe', `EIGRP-IPv4 ${p.asn}`]);
  if (o.rip) L.push(['Mwe', 'RIP Router'], ['Hwe', 'RIP Send']);
  if (o.bgp) L.push(['Mwe', 'BGP Router'], ['Mwe', 'BGP I/O'], ['Lsi', 'BGP Scanner']);
  if (o.snmpCommunities.length) L.push(['Mwe', 'SNMP ENGINE']);
  if (o.ntpServers.length || o.ntp?.master) L.push(['Mwe', 'NTP']);
  if (o.loggingHosts.length) L.push(['Mwe', 'Syslog Traps']);
  L.push(['Mwe', 'SSH Process'], ['Lwe', 'Per-minute Jobs']);
  return L;
}
export function showProcesses(topo: Topology, d: Device, cpu = false): string {
  const n = Math.floor((netTime(topo) - (d.runtime.boot ?? 0)) / 1000);
  const head = 'CPU utilization for five seconds: 1%/0%; one minute: 1%; five minutes: 1%';
  const L = processList(d);
  const body = cpu
    ? [' PID Runtime(ms)     Invoked      uSecs   5Sec   1Min   5Min TTY Process', ...L.map(([, p], k) => `${lpad(k + 1, 4)}${lpad(4 * k, 12)}${lpad(n + k, 12)}${lpad(k * 7, 11)}  0.00%  0.00%  0.00%   0 ${p}`)]
    : [' PID QTy       PC Runtime (ms)    Invoked   uSecs    Stacks TTY Process', ...L.map(([q, p], k) => `${lpad(k + 1, 4)} ${q} ${(0x602f3af0 + k * 4096).toString(16).toUpperCase()}${lpad(4 * k, 13)}${lpad(n + k, 11)}${lpad(k * 7, 8)} ${lpad(5400 + k * 4, 5)}/6000   0 ${p}`)];
  return [head, ...body, '! PacketShala: the processes are the ones of this configuration; the load of the CPU is not simulated.'].join('\n');
}

export function showMemory(d: Device): string {
  const used = 38000000 + d.ios!.staticRoutes.length * 200 + d.interfaces.length * 9000;
  return ['                Head    Total(b)     Used(b)     Free(b)   Lowest(b)  Largest(b)', `Processor   3A5F1A80   ${lpad(377431040, 9)}   ${lpad(used, 9)}   ${lpad(377431040 - used, 9)}   ${lpad(377431040 - used - 40000, 9)}   ${lpad(330000000, 9)}`, `      I/O    E400000   ${lpad(33554432, 9)}   ${lpad(8200192, 9)}   ${lpad(25354240, 9)}   ${lpad(25354240, 9)}   ${lpad(25350972, 9)}`, '! PacketShala: typical values; the memory of a device is not simulated.'].join('\n');
}

export function showEnvironment(d: Device): string {
  return isSwitchType(d.type)
    ? 'FAN is OK\nTEMPERATURE is OK\nTemperature Value: 36 Degree Celsius\nTemperature State: GREEN\nPOWER is OK\nRPS is NOT PRESENT\n! PacketShala: typical values.'
    : ' SYSTEM POWER SUPPLY STATUS\n ==========================\n Internal Power Supply 1 Type: AC\n Internal Power Supply 1 12V Output Status: Normal\n\n SYSTEM FAN STATUS\n =================\n Fan 1 OK, Low speed setting\n Fan 2 OK, Low speed setting\n\n SYSTEM TEMPERATURE STATUS\n =========================\n Intake Left temperature: 24 Celsius, Normal\n CPU temperature: 38 Celsius, Normal\n! PacketShala: typical values.';
}

export function showFileSystems(d: Device): string {
  const used = flashOf(d).reduce((n, f) => n + sizeOf(f), 0);
  const total = FLASH_TOTAL(d);
  const nv = d.startup ? runningConfig(d, d.startup.ios, d.startup.ifaces, d.startup.name).length : 0;
  const row = (a: string, b: string, t: string, fl: string, p: string) => `${a}${lpad(b, 14)}${lpad(t, 14)} ${pad(fl, 9)}${pad('rw', 6)}${p}`;
  return ['File Systems:', '', '       Size(b)       Free(b)      Type  Flags  Prefixes', row(' ', '-', '-', '  opaque', 'system:'), row(' ', '-', '-', ' network', 'tftp:'), row('*', String(total), String(total - used), '    disk', isSwitchType(d.type) ? 'flash:' : 'flash0: flash:'), row(' ', '262136', String(262136 - nv), '   nvram', 'nvram:'), row(' ', '-', '-', ' network', 'ftp:'), row(' ', '-', '-', ' network', 'scp:'), row(' ', '-', '-', ' network', 'http:')].join('\n');
}

export function showLicense(d: Device, what?: string): string {
  const id = pid(d);
  if (what === 'udi') return ['Device#   PID                   SN              UDI', '-------------------------------------------------------------------------------', `*0        ${pad(id, 22)}${pad(serialNo(d), 16)}${id}:${serialNo(d)}`].join('\n');
  const F = ['ipbasek9', 'securityk9', 'uck9', 'datak9'];
  if (what === 'feature') return ['Feature name             Enforcement  Evaluation  Subscription   Enabled  RightToUse', ...F.map((f, k) => `${pad(f, 25)}${pad(k ? 'yes' : 'no', 13)}${pad(k ? 'yes' : 'no', 12)}${pad('no', 15)}${pad('yes', 9)}${k ? 'yes' : 'no'}`)].join('\n');
  return [...F.map((f, k) => `Index ${k + 1} Feature: ${f}\n        Period left: Life time\n        License Type: Permanent\n        License State: Active, In Use\n        License Count: Non-Counted\n        License Priority: Medium`), '! PacketShala: all features are unlocked, no licence has to be activated.'].join('\n');
}

export function showHosts(topo: Topology, d: Device): string {
  const o = d.ios!;
  const perm = Object.entries(o.hosts).map(([h, ip]) => ({ h, ip, f: '(perm, OK)' }));
  const temp = Object.entries(d.runtime.names ?? {}).filter(([h]) => !o.hosts[h]).map(([h, ip]) => ({ h, ip, f: '(temp, OK)' }));
  return [
    `Default domain is ${o.domainName ?? 'not set'}`,
    o.domainLookup ? 'Name/address lookup uses domain service' : 'Name/address lookup uses static mappings',
    `Name servers are ${o.nameServers.join(', ') || '255.255.255.255'}`,
    '',
    'Codes: UN - unknown, EX - expired, OK - OK, ?? - revalidate',
    '       temp - temporary, perm - permanent',
    '       NA - Not Applicable None - Not defined',
    '',
    'Host                      Port  Flags      Age Type   Address(es)',
    ...[...perm, ...temp].map((x) => `${pad(x.h, 26)}${pad('None', 6)}${pad(x.f, 12)}${pad(0, 4)}${pad('IP', 6)} ${x.ip}`),
  ].join('\n');
}

export function showOpenPorts(d: Device): string {
  const L = ['Active internet connections (servers and established)', 'Prot               Local Address             Foreign Address                  Service    State'];
  const T: [string, number, string][] = [['tcp', 22, 'SSH-Server'], ['tcp', 23, 'Telnet'], ['tcp', 80, 'HTTP CORE'], ['tcp', 443, 'HTTP CORE'], ['udp', 67, 'DHCPD Receive'], ['udp', 53, 'DNS Server'], ['udp', 123, 'NTP']];
  for (const [p, n, s] of T) if (serviceListening(d, p, n, '').ok) L.push(` ${p}${lpad('*:' + n, 27)}${lpad('*:0', 28)}${lpad(s, 25)}${lpad('LISTEN', 9)}`);
  if (d.ios!.snmpCommunities.length) L.push(` udp${lpad('*:161', 27)}${lpad('*:0', 28)}${lpad('IP SNMP', 25)}${lpad('LISTEN', 9)}`);
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// archive
// ---------------------------------------------------------------------------
export function archiveNow(topo: Topology, d: Device) {
  const a = d.ios!.archive;
  if (!a?.path) return;
  a.n = ((a.n ?? 0) % 14) + 1;
  const base = a.path.replace(/^flash:\/?/i, '');
  const files = flashOf(d);
  const name = `${base}-${a.n}`;
  const old = files.find((f) => f.name === name);
  const content = runningConfig(d);
  if (old) old.content = content;
  else files.push({ name, content });
  const mine = files.filter((f) => f.name.startsWith(base + '-'));
  const max = a.max ?? 10;
  for (const f of mine.slice(0, Math.max(0, mine.length - max))) files.splice(files.indexOf(f), 1);
}
/** "write-memory" in archive mode: every save makes a copy too */
export function autoArchive(topo: Topology, d: Device) {
  if (d.ios!.archive?.write) archiveNow(topo, d);
}
export function showArchive(d: Device): string {
  const a = d.ios!.archive;
  if (!a?.path) return 'Archive feature not enabled';
  const base = a.path.replace(/^flash:\/?/i, '');
  const l = flashOf(d).filter((f) => f.name.startsWith(base + '-'));
  return [`The maximum archive configurations allowed is ${a.max ?? 10}.`, `There are currently ${l.length} archive configurations saved.`, `The next archive file will be named ${a.path}-${((a.n ?? 0) % 14) + 1}`, ' Archive #  Name', ...l.map((f, k) => `   ${pad(k + 1, 9)}flash:${f.name}${k === l.length - 1 ? ' <- Most Recent' : ''}`)].join('\n');
}
export { since };
