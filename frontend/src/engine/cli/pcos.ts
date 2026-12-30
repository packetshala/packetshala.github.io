// Host tools beyond the basic Windows commands: DNS record queries, file transfer,
// netstat / route print / getmac ..., and a Linux and a macOS style command line.
// The host itself is the same simulated PC; only the commands and their output
// follow the chosen operating system.
import { SECURITY, channelOf, scan, signal, ssidOf, wifiSpeed, wifiState } from '../wifi';
import { isMulticast, manyOut, manyView, pingMany } from '../many';
import type { Device, DnsType, Iface } from '../types';
import type { Session } from './session';
import { dnsView, pingView, traceView } from '../flow';
import { echoTimes, fullLineHint, ping, traceroute, appRequest } from '../sim';
import { dhcpRelease, dhcpRenew, dnsQuery, dnsResolve, dnsServerOf, httpGet, type DnsQuery } from '../services';
import { getState } from '../compute';
import { key } from '../l2';
import { connectorOf } from '../cables';
import { isIp, maskToPrefix, macToWindows, networkOf, broadcastOf } from '../ip';
import { fmt6, isIp6 } from '../ip6';
import { getState6 } from '../compute6';
import { fileShell, openStore, pcFiles, putFile, transferView } from './files';
import { runAdhoc, runPlaybook } from '../ansible';

const pad = (s: string | number, n: number) => String(s).padEnd(n);
const macU = (m: string) => macToWindows(m).toLowerCase().replace(/-/g, ':');
const TYPES: DnsType[] = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'PTR', 'TXT', 'SOA'];

export interface HostLink {
  up: boolean;
  speed?: number;
  duplex?: 'full' | 'half';
}
export function hostLink(s: Session, i: Iface): HostLink {
  const st = getState(s.topo);
  const p = st.phy.get(key(s.d.id, i.name));
  return { up: !!st.up.get(key(s.d.id, i.name))?.line, speed: p?.speed, duplex: p?.duplex };
}

/** the radio link of a wireless host */
export function wifiInfo(s: Session): { iface: Iface; ssid?: string; up: boolean; ap?: Device; radio?: string; auth?: string; why?: string } | null {
  const i = s.d.interfaces.find((x) => x.kind === 'wireless');
  if (!i) return null;
  const st = getState(s.topo);
  const l = st.links.find((x) => x.cable === 'wireless' && (x.a.device === s.d.id || x.b.device === s.d.id));
  const ap = l && s.topo.devices[l.a.device === s.d.id ? l.b.device : l.a.device];
  const ssid = s.d.wifi?.ssid;
  const net = ap ? ssidOf(s.topo, ap, s.d) : undefined;
  return { iface: i, ssid, up: hostLink(s, i).up, ap: ap || undefined, auth: net ? SECURITY[net.security].replace(' ', '-') : undefined, why: wifiState(s.topo, s.d).why };
}

// ---------------------------------------------------------------------------
// tools shared by all systems
// ---------------------------------------------------------------------------
function parsePing(args: string[], unix: boolean) {
  const o = { host: '', count: 4, size: unix ? 56 : 32, df: false, ttl: undefined as number | undefined, bad: '', ever: false, bcast: false };
  for (let k = 1; k < args.length; k++) {
    const a = args[k].toLowerCase();
    const n = () => Number(args[++k]);
    if (unix ? a === '-c' : a === '-n') {
      o.count = Math.min(100, n() || 4);
      o.ever = false;
    } else if (!unix && a === '-t') Object.assign(o, { count: 10, ever: true });
    else if (unix && a === '-b') o.bcast = true;
    else if (unix ? a === '-s' : a === '-l') o.size = Math.min(65500, n() || o.size);
    else if (!unix && a === '-f') o.df = true;
    else if (unix && a === '-m' && /^do$/i.test(args[k + 1] ?? '')) (o.df = true), k++;
    else if (unix && a === '-d') o.df = true; // macOS: -D
    else if (unix ? a === '-t' : a === '-i') o.ttl = n();
    else if (a.startsWith('-')) o.bad = args[k];
    else o.host = args[k];
  }
  return o;
}

/** the text of a DNS answer in the style of Windows nslookup */
function nsText(q: DnsQuery, name: string, type: DnsType, srv: string): string[] {
  const L = [`Server:  ${q.serverName ?? 'UnKnown'}`, `Address:  ${srv}`, ''];
  if (!q.ok) return [...L.slice(0, 2), '', 'DNS request timed out.', '    timeout was 2 seconds.', `*** Request to ${q.serverName ?? 'UnKnown'} timed-out`, `! PacketShala hint: ${q.reason}`];
  if (!q.records.length) return [...L, `*** ${q.serverName ?? 'UnKnown'} can't find ${name}: Non-existent domain`, ...(type !== 'A' ? [`! PacketShala: the server has no ${type} record for this name`] : [])];
  const cn = q.records.filter((r) => r.type === 'CNAME');
  const rest = q.records.filter((r) => r.type !== 'CNAME' || type === 'CNAME');
  if (type === 'A' || type === 'AAAA') {
    if (rest.length) L.push('Non-authoritative answer:', `Name:    ${rest[0].name}`, `Address${rest.length > 1 ? 'es' : ''}:  ${rest.map((r) => r.value).join('\n          ')}`);
    else L.push('Non-authoritative answer:');
    if (cn.length) L.push(`Aliases:  ${cn.map((r) => r.name).join('\n          ')}`);
    return L;
  }
  for (const r of rest) {
    if (r.type === 'MX') {
      const [p, h] = /^\d+\s/.test(r.value) ? r.value.split(/\s+/) : ['10', r.value];
      L.push(`${r.name}\tMX preference = ${p}, mail exchanger = ${h}`);
    } else if (r.type === 'NS') L.push(`${r.name}\tnameserver = ${r.value}`);
    else if (r.type === 'CNAME') L.push(`${r.name}\tcanonical name = ${r.value}`);
    else if (r.type === 'SOA') {
      const [ns, who, ser, ref, ret, exp, min] = r.value.split(/\s+/);
      L.push(r.name, `\tprimary name server = ${ns}`, `\tresponsible mail addr = ${who ?? '-'}`, `\tserial  = ${ser ?? 1}`, `\trefresh = ${ref ?? 3600}`, `\tretry   = ${ret ?? 600}`, `\texpire  = ${exp ?? 86400}`, `\tdefault TTL = ${min ?? 300}`);
    } else if (r.type === 'PTR') L.push(`${r.name}\tname = ${r.value}`);
    else L.push(`${r.name}\ttext = "${r.value}"`);
  }
  return L;
}

export function nslookup(s: Session, args: string[], out: string[]) {
  const d = s.d;
  let type: DnsType | undefined;
  const w: string[] = [];
  for (const a of args.slice(1)) {
    const m = /^-(?:type|querytype|q|qt)=(\w+)$/i.exec(a);
    if (!m) w.push(a);
    else {
      type = TYPES.find((t) => t === m[1].toUpperCase());
      if (!type) return void out.push(`*** Unknown query type: ${m[1]}`, `! PacketShala supports ${TYPES.join(', ')}`);
    }
  }
  const [name, server] = w;
  const srv = server && (isIp(server) || isIp6(server)) ? server : dnsServerOf(s.topo, d);
  if (!name) return void out.push(`Default Server:  ${srv ?? 'UnKnown'}\nAddress:  ${srv ?? ''}`);
  if (!srv) return void out.push('*** Default servers are not available (no DNS server configured)');
  if (isIp(name) && !type) {
    const q = dnsQuery(s.topo, d.id, name, 'PTR', srv);
    s.lastSim = dnsView(d, name, 'PTR', q);
    const L = nsText(q, name, 'PTR', srv);
    if (q.ok && q.records.length) L.splice(3, L.length, `Name:    ${q.records[q.records.length - 1].value}`, `Address:  ${name}`);
    return void out.push(...L);
  }
  const q = dnsQuery(s.topo, d.id, name, type ?? 'A', srv);
  if (!type && q.ok && !q.records.some((r) => r.type === 'A')) {
    const q6 = dnsQuery(s.topo, d.id, name, 'AAAA', srv);
    if (q6.records.length) return void out.push(...nsText(q6, name, 'AAAA', srv));
  }
  s.lastSim = dnsView(d, name, type ?? 'A', q);
  out.push(...nsText(q, name, type ?? 'A', srv));
}

/** ftp / sftp / scp / tftp. Returns true when the word was one of them. */
function transfers(s: Session, args: string[], out: string[]): boolean {
  const d = s.d;
  const c = args[0].toLowerCase();
  const need = (host: string): string | null => {
    if (isIp(host)) return host;
    const r = dnsResolve(s.topo, d.id, host);
    if (!r.ok) out.push(`${c}: cannot resolve ${host}`, `! PacketShala hint: ${r.reason}`);
    return r.ok ? r.ip! : null;
  };
  if (c === 'ftp') {
    const ip = args[1] && need(args[1]);
    if (!args[1]) out.push('Usage: ftp <ip-address or name>');
    if (!ip) return true;
    const r = appRequest(s.topo, d.id, ip, 'tcp', 21, 'FTP');
    s.lastSim = { title: `FTP to ${ip}`, steps: r.steps, ok: r.ok, note: r.ok ? 'The TCP connection is open.' : r.reason };
    if (!r.ok) return !!out.push(`ftp: connect: Connection timed out`, `! PacketShala hint: ${r.reason}`);
    out.push(`Connected to ${ip}.`, '220 PacketShala FTP server (simulated)');
    s.ask(`User (${ip}:(none)): `, false, (u) => {
      s.ask('Password: ', true, (p) => {
        const st = openStore(s.topo, d.id, 'ftp', ip, u.trim(), p);
        s.lastSim = { title: `FTP login on ${ip} from ${d.name}`, steps: st.req?.steps ?? [], ok: st.ok, note: st.ok ? 'Logged in. FTP sends the password in clear text: look into the packet.' : st.reason };
        return st.ok ? fileShell(s, 'ftp', ip, st) : `530 Login incorrect.\n! PacketShala hint: ${st.reason}`;
      });
      return '331 Password required.';
    });
    return true;
  }
  if (c === 'sftp') {
    const m = /^(?:([^@]+)@)?(\S+)$/.exec(args[1] ?? '');
    if (!m) return !!out.push('Usage: sftp <user>@<host>');
    const ip = need(m[2]);
    if (!ip) return true;
    const r = appRequest(s.topo, d.id, ip, 'tcp', 22, 'SSH');
    s.lastSim = { title: `SFTP to ${ip}`, steps: r.steps, ok: r.ok, note: r.ok ? 'The TCP connection is open.' : r.reason };
    if (!r.ok) return !!out.push(`ssh: connect to host ${ip} port 22: Connection timed out`, `! PacketShala hint: ${r.reason}`);
    s.ask(`${m[1] ?? 'user'}@${ip}'s password: `, true, (p) => {
      const st = openStore(s.topo, d.id, 'sftp', ip, m[1] ?? 'user', p);
      s.lastSim = { title: `SFTP login on ${ip} from ${d.name}`, steps: st.req?.steps ?? [], ok: st.ok, note: st.ok ? 'Logged in. SFTP runs inside SSH: everything is encrypted.' : st.reason };
      return st.ok ? fileShell(s, 'sftp', ip, st) : `Permission denied, please try again.\n! PacketShala hint: ${st.reason}`;
    });
    return true;
  }
  if (c === 'scp') {
    const [a, b] = args.slice(1).filter((x) => !x.startsWith('-'));
    const far = (t: string | undefined) => /^(?:([^@:]+)@)?([^:]{2,}):(.*)$/.exec(t ?? '');
    const [fa, fb] = [far(a), far(b)];
    if (!a || !b || !!fa === !!fb) return !!out.push('Usage: scp <file> <user>@<host>:<file>      send a file', '       scp <user>@<host>:<file> <file>      receive a file', '       (from a router: scp admin@10.0.0.1:running-config backup.cfg)');
    const m = (fa ?? fb)!;
    const ip = need(m[2]);
    if (!ip) return true;
    s.ask(`${m[1] ?? 'user'}@${ip}'s password: `, true, (p) => {
      const st = openStore(s.topo, d.id, 'scp', ip, m[1] ?? 'user', p);
      const show = (file: string | undefined, asked: string, size: number) => void (s.lastSim = transferView(d, 'scp', ip, st, { up: !!fb, file, asked, size }));
      if (!st.ok) show(undefined, '', 0);
      if (!st.ok) return st.why === 'timeout' ? `ssh: connect to host ${ip} port 22: Connection timed out\nlost connection\n! PacketShala hint: ${st.reason}` : `Permission denied, please try again.\n! PacketShala hint: ${st.reason}`;
      const base = (x: string) => x.replace(/^(flash:)?\/*/i, '').split('/').pop() || '';
      if (fb) {
        const f = pcFiles(d).find((x) => x.name === a);
        if (!f) return `${a}: No such file or directory`;
        const to = base(m[3]) || a;
        st.put!(to, f.content);
        show(to, to, f.content.length);
        return `${a}      100%  ${f.content.length} bytes   ${(f.content.length / 1024).toFixed(1)}KB/s   00:00`;
      }
      const f = st.list!().find((x) => x.name === base(m[3]));
      show(f?.name, base(m[3]), f?.content.length ?? 0);
      if (!f) return `scp: ${m[3]}: No such file or directory`;
      const to = b === '.' ? f.name : b;
      putFile(pcFiles(d), to, f.content);
      return `${f.name}      100%  ${f.content.length} bytes   ${(f.content.length / 1024).toFixed(1)}KB/s   00:00`;
    });
    return true;
  }
  if (c === 'tftp') {
    const w = args.slice(1).filter((x) => !x.startsWith('-'));
    const op = (w[1] ?? '').toLowerCase();
    if (!w[0] || !['put', 'get'].includes(op) || !w[2]) return !!out.push('Usage: tftp <host> put <file>', '       tftp <host> get <file>');
    const ip = need(w[0]);
    if (!ip) return true;
    const st = openStore(s.topo, d.id, 'tftp', ip);
    const show = (file: string | undefined, size: number) => void (s.lastSim = transferView(d, 'tftp', ip, st, { up: op === 'put', file, asked: w[2], size }));
    if (!st.ok) show(undefined, 0);
    if (!st.ok) return !!out.push('Connect request failed (timeout occurred)', `! PacketShala hint: ${st.reason}`);
    const from = (op === 'put' ? pcFiles(d) : st.list!()).find((x) => x.name === w[2]);
    if (!from && op === 'get') show(undefined, 0);
    if (!from) return !!out.push(`Error on server : File not found: ${w[2]}`);
    show(op === 'put' ? (w[3] ?? w[2]) : from.name, from.content.length);
    if (op === 'put') st.put!(w[3] ?? w[2], from.content);
    else putFile(pcFiles(d), w[3] ?? w[2], from.content);
    out.push(`Transfer successful: ${from.content.length} bytes in 1 second(s), ${from.content.length} bytes/s`);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// more Windows commands
// ---------------------------------------------------------------------------
export const WIN_HELP = `
  nslookup <name> [<server>]       Ask the DNS server
  nslookup -type=mx <domain>       Other records: a, aaaa, cname, mx, ns, ptr, txt
  ping -l <size> -f <host>         Packet size, don't fragment (find the MTU)
  netstat -r   or   route print    Routing table of this PC
  netstat -an                      Open ports
  getmac                           MAC addresses
  netsh wlan show interfaces       State of the Wi-Fi adapter
  netsh interface ip show config   IP settings
  ftp <host>                       FTP client (dir, put, get)
  sftp <user>@<host>               Secure file transfer over SSH
  scp <file> <user>@<host>:<file>  Secure copy (also from a router with "ip scp server enable")
  tftp <host> put|get <file>       TFTP client
  dir, type <file>                 Files on this PC
  tnc <host> -port <n>             Test one TCP port (PowerShell Test-NetConnection)
  snmpwalk -v 2c -c <community> <host> interfaces   Read a device with SNMP (also snmpget, snmpset)`;

/** returns true when the command was handled here */
export function runWinExtra(s: Session, args: string[], out: string[]): boolean {
  const d = s.d;
  const c = args[0].toLowerCase();
  if (transfers(s, args, out)) return true;
  switch (c) {
    case 'nslookup':
      nslookup(s, args, out);
      return true;
    case 'getmac':
      out.push('', 'Physical Address    Transport Name', '=================== ==========================================================');
      for (const i of d.interfaces) out.push(`${macToWindows(i.mac)}   ${hostLink(s, i).up ? `\\Device\\Tcpip_{${i.name}}` : 'Media disconnected'}`);
      return true;
    case 'route':
      if ((args[1] ?? '').toLowerCase() !== 'print') return !!out.push('Usage: route print');
      out.push(...winRoutes(s));
      return true;
    case 'netstat': {
      const o = args.slice(1).join('').toLowerCase();
      if (o.includes('r')) return !!out.push(...winRoutes(s));
      out.push('', 'Active Connections', '', '  Proto  Local Address          Foreign Address        State');
      const ip = d.interfaces.find((i) => i.ip)?.ip ?? '0.0.0.0';
      const sv = d.services;
      const tcp: number[] = sv ? [...(sv.http.enabled ? [80] : []), ...(sv.http.enabled && sv.http.https ? [443] : []), ...(sv.ftp.enabled ? [21] : []), ...(sv.ssh?.enabled ? [22] : []), ...(sv.aaa?.enabled ? [49] : [])] : [135, 445];
      const udp: number[] = sv ? [...(sv.dns.enabled ? [53] : []), ...(sv.dhcp.enabled ? [67] : []), ...(sv.tftp.enabled ? [69] : []), ...(sv.ntp.enabled ? [123] : []), ...(sv.syslog.enabled ? [514] : []), ...(sv.aaa?.enabled ? [1645, 1812] : [])] : d.host?.dhcp ? [68] : [];
      for (const p of tcp.sort((a, b) => a - b)) out.push(`  TCP    ${pad(`0.0.0.0:${p}`, 23)}${pad('0.0.0.0:0', 23)}LISTENING`);
      for (const p of udp.sort((a, b) => a - b)) out.push(`  UDP    ${pad(`${ip}:${p}`, 23)}*:*`);
      return true;
    }
    case 'netsh': {
      const t = args.slice(1).join(' ').toLowerCase();
      if (/^wlan (show|sh) int/.test(t)) {
        const w = wifiInfo(s);
        if (!w) return !!out.push('There is no wireless interface on the system.');
        out.push('', 'There is 1 interface on the system:', '', `    Name                   : ${w.iface.name}`, '    Description            : PacketShala wireless adapter', `    Physical address       : ${macU(w.iface.mac)}`, `    State                  : ${w.up ? 'connected' : 'disconnected'}`);
        if (w.up) out.push(`    SSID                   : ${w.ssid}`, `    BSSID                  : ${w.ap ? macU(w.ap.interfaces[0].mac) : '-'}`, '    Network type           : Infrastructure', `    Authentication         : ${w.auth ?? 'WPA2-Personal'}`, '    Profile                : ' + w.ssid, `    Channel                : ${channelOf(w.ap!)}`, `    Receive rate (Mbps)    : ${wifiSpeed(s.topo, d, w.ap!)}`, `    Signal                 : ${signal(w.ap!, d)}%`);
        else if (w.ssid) out.push(`! PacketShala hint: the profile "${w.ssid}" exists, but this laptop is not connected: ${w.why}`);
        return true;
      }
      if (/^(interface|int) (ip|ipv4) (show|sh) (config|conf|address)/.test(t)) {
        for (const i of d.interfaces) out.push('', `Configuration for interface "${i.name}"`, `    DHCP enabled:                         ${d.host?.dhcp ? 'Yes' : 'No'}`, `    IP Address:                           ${i.ip ?? '-'}`, `    Subnet Prefix:                        ${i.ip ? `${networkOf(i.ip, i.mask!)}/${maskToPrefix(i.mask!)} (mask ${i.mask})` : '-'}`, `    Default Gateway:                      ${d.host?.gateway ?? '-'}`, `    ${d.host?.dhcp ? 'DNS servers configured through DHCP:  ' : 'Statically Configured DNS Servers:    '}${d.host?.dns ?? 'None'}`);
        return true;
      }
      if (/^wlan (show|sh) net/.test(t)) {
        const w = scan(s.topo, d);
        const names = [...new Set(w.filter((h) => !h.s.hidden).map((h) => h.s.ssid))];
        out.push('', `Interface name : ${d.interfaces.find((i) => i.kind === 'wireless')?.name ?? '-'}`, `There are ${names.length} networks currently visible.`);
        names.forEach((n, i) => {
          const h = w.filter((x) => x.s.ssid === n);
          out.push('', `SSID ${i + 1} : ${n}`, '    Network type            : Infrastructure', `    Authentication          : ${SECURITY[h[0].s.security].replace(' ', '-')}`);
          h.forEach((x, k) => out.push(`    BSSID ${k + 1}                 : ${macU(x.ap.interfaces[0].mac)}`, `         Signal             : ${x.signal}%`, `         Channel            : ${channelOf(x.ap)}`));
        });
        return true;
      }
      return !!out.push('PacketShala supports: netsh wlan show interfaces, netsh wlan show networks, netsh interface ip show config');
    }
    case 'dir':
      out.push(` Directory of C:\\Users\\student`, '', ...pcFiles(d).map((f) => `${String(f.content.length).padStart(14)} ${f.name}`), `${String(pcFiles(d).length).padStart(6)} File(s)`);
      return true;
    case 'type': {
      const f = pcFiles(d).find((x) => x.name === args[1]);
      out.push(f ? f.content : 'The system cannot find the file specified.');
      return true;
    }
    case 'del':
    case 'delete':
    case 'erase': {
      const k = pcFiles(d).findIndex((x) => x.name === args[1]);
      if (k < 0) return !!out.push(`Could Not Find C:\\Users\\student\\${args[1] ?? ''}`);
      pcFiles(d).splice(k, 1);
      return true;
    }
    case 'test-netconnection':
    case 'tnc': {
      const k = args.findIndex((a) => /^-port$/i.test(a));
      const host = args.slice(1).find((a, n, all) => !a.startsWith('-') && !/^-port$/i.test(all[n - 1] ?? ''));
      if (!host) return !!out.push('Usage: Test-NetConnection <host> -Port <number>');
      const r = isIp(host) ? { ok: true, ip: host, reason: '' } : dnsResolve(s.topo, d.id, host);
      if (!r.ok) return !!out.push(`WARNING: Name resolution of ${host} failed`, `! PacketShala hint: ${r.reason}`);
      out.push('', `ComputerName     : ${host}`, `RemoteAddress    : ${r.ip}`);
      const p = k >= 0 ? Number(args[k + 1]) : 0;
      if (p) {
        const t = appRequest(s.topo, d.id, r.ip!, 'tcp', p, 'TCP');
        s.lastSim = { title: `TCP port ${p} on ${r.ip}`, steps: t.steps, ok: t.ok, note: t.ok ? 'The port is open.' : t.reason };
        out.push(`RemotePort       : ${p}`, `SourceAddress    : ${d.interfaces.find((i) => i.ip)?.ip ?? '-'}`, `TcpTestSucceeded : ${t.ok ? 'True' : 'False'}`);
        if (!t.ok) out.push(`! PacketShala hint: ${t.reason}`);
      } else {
        const t = ping(s.topo, d.id, r.ip!, 2);
        s.lastSim = pingView(d, t, { name: host });
        out.push(`SourceAddress    : ${d.interfaces.find((i) => i.ip)?.ip ?? '-'}`, `PingSucceeded    : ${t.ok ? 'True' : 'False'}`);
      }
      return true;
    }
  }
  return false;
}

function winRoutes(s: Session): string[] {
  const d = s.d;
  const L = ['===========================================================================', 'Interface List', ...d.interfaces.map((i, k) => `${String(k + 11).padStart(3)}...${macToWindows(i.mac).toLowerCase().replace(/-/g, ' ')} ......${i.name}`), '===========================================================================', '', 'IPv4 Route Table', '===========================================================================', 'Active Routes:', 'Network Destination        Netmask          Gateway       Interface  Metric'];
  const row = (n: string, m: string, g: string, i: string, k: number) => L.push(`${n.padStart(17)}  ${m.padStart(15)}  ${g.padStart(15)}  ${i.padStart(14)}  ${String(k).padStart(6)}`);
  for (const i of d.interfaces) {
    if (!i.ip || !i.mask || !hostLink(s, i).up) continue;
    if (d.host?.gateway) row('0.0.0.0', '0.0.0.0', d.host.gateway, i.ip, 25);
    row(networkOf(i.ip, i.mask), i.mask, 'On-link', i.ip, 281);
    row(i.ip, '255.255.255.255', 'On-link', i.ip, 281);
    row(broadcastOf(i.ip, i.mask), '255.255.255.255', 'On-link', i.ip, 281);
  }
  row('127.0.0.0', '255.0.0.0', 'On-link', '127.0.0.1', 331);
  L.push('===========================================================================');
  return L;
}

// ---------------------------------------------------------------------------
// Linux and macOS
// ---------------------------------------------------------------------------
const isMac = (d: Device) => d.host?.os === 'macos';
/** Linux: eth0 / wlan0, macOS: en0 / en1 */
export function unixName(d: Device, i: Iface): string {
  if (isMac(d)) return `en${d.interfaces.indexOf(i)}`;
  const same = d.interfaces.filter((x) => (x.kind === 'wireless') === (i.kind === 'wireless'));
  return `${i.kind === 'wireless' ? 'wlan' : 'eth'}${same.indexOf(i)}`;
}
export function hostPrompt(d: Device): string {
  const os = d.host?.os;
  if (os === 'linux') return `student@${d.name}:~$ `;
  if (os === 'macos') return `student@${d.name} ~ % `;
  return 'C:\\>';
}

const LINUX_HELP = `Linux commands (PacketShala simulated host):
  ip addr | ip link | ip route | ip neigh   Addresses, links, routes, ARP/ND table
  ifconfig, route -n, arp -n                The older commands
  ethtool eth0                              Speed, duplex and link of the wired port
  iw dev wlan0 link, nmcli device status    Wi-Fi state
  ping [-c n] [-s size] [-M do] <host>      ICMP echo
  traceroute <host>                         Path to a host
  dig [@server] <name> [type]               DNS (A, AAAA, CNAME, MX, NS, PTR, TXT), dig -x <ip>
  nslookup <name>, host <name>              DNS
  cat /etc/resolv.conf                      DNS server of this host
  sudo dhclient -v eth0                     Ask DHCP for an address (-r = release)
  curl http://<host>/                       Fetch a web page
  ssh <user>@<host>, scp, sftp, ftp         Remote login and file transfer
  ansible-playbook -i hosts.ini site.yml    Run a playbook (files: Ansible tab)
  snmpwalk -v 2c -c <community> <host> system   Read a device with SNMP (also snmpget, snmpset)
  ls, cat <file>, hostname, clear`;
const MAC_HELP = `macOS commands (PacketShala simulated host):
  ifconfig [en0]                            Addresses and link state
  networksetup -listallhardwareports        Names of the network ports
  networksetup -getinfo Wi-Fi               IP settings (or -getinfo Ethernet)
  ipconfig getifaddr en0                    Only the IPv4 address
  ipconfig getpacket en0                    The DHCP answer
  sudo ipconfig set en0 DHCP                Ask DHCP again
  netstat -rn, route -n get default         Routing table and default gateway
  scutil --dns                              DNS server of this Mac
  arp -a                                    ARP cache
  ping [-c n] [-s size] [-D] <host>         ICMP echo
  traceroute <host>                         Path to a host
  dig [@server] <name> [type], nslookup     DNS
  curl http://<host>/                       Fetch a web page
  ssh <user>@<host>, scp, sftp, ftp         Remote login and file transfer
  ansible-playbook -i hosts.ini site.yml    Run a playbook (files: Ansible tab)
  snmpwalk -v 2c -c <community> <host> system   Read a device with SNMP (also snmpget, snmpset)
  ls, cat <file>, hostname, clear`;

function v6Of(s: Session, i: Iface) {
  return (getState6(s.topo).addrs.get(`${s.d.id}|${i.name}`) || []).map((a) => ({ text: fmt6(a.addr, false), len: a.len, link: a.type === 'link-local', auto: a.origin === 'slaac' }));
}
function pick(s: Session, name?: string): Iface[] {
  return s.d.interfaces.filter((i) => !name || unixName(s.d, i) === name);
}

export function runUnix(s: Session, raw: string[], out: string[]): string | void {
  const d = s.d;
  const mac = isMac(d);
  const args = raw[0]?.toLowerCase() === 'sudo' ? raw.slice(1) : raw;
  const c = (args[0] || '').toLowerCase();
  const w = args.map((x) => x.toLowerCase());
  if (!c) return;
  const notFound = () => void out.push(mac ? `zsh: command not found: ${args[0]}` : `${args[0]}: command not found`);
  if (c === 'ssh') {
    const li = args.indexOf('-l');
    const at = args.slice(1).find((x) => x.includes('@'));
    const user = li > 0 ? args[li + 1] : at?.split('@')[0];
    const host = at ? at.split('@')[1] : args[args.length - 1];
    if (!user || !host || host === user) return void out.push('usage: ssh user@host');
    s.openVty(host, 'ssh', user);
    return;
  }
  if (transfers(s, args, out)) return;
  switch (c) {
    case 'help':
      return void out.push(mac ? MAC_HELP : LINUX_HELP);
    case 'clear':
      return 'clear';
    case 'hostname':
      return void out.push(d.name);
    case 'uname':
      return void out.push(mac ? 'Darwin' : 'Linux');
    case 'exit':
      return;
    case 'telnet':
      if (!args[1] || (args[2] && !(Number(args[2]) > 0 && Number(args[2]) < 65536))) return void out.push('usage: telnet host [port]');
      if (args[2] && args[2] !== '23') return void out.push(s.telnetPort(args[1], Number(args[2]), 'unix'));
      s.openVty(args[1], 'telnet');
      return;
    case 'ls':
      return void out.push(pcFiles(d).map((f) => f.name).join('  '));
    case 'cat': {
      const f = args[1] ?? '';
      if (f === '/etc/resolv.conf') return void out.push(d.host?.dns ? `nameserver ${d.host.dns}` : '# no name server is set');
      if (f === '/etc/hosts') return void out.push('127.0.0.1\tlocalhost', `127.0.1.1\t${d.name}`);
      const x = pcFiles(d).find((q) => q.name === f);
      return void out.push(x ? x.content : `cat: ${f}: No such file or directory`);
    }
    case 'nslookup':
      return void nslookup(s, args, out);
    case 'host':
    case 'dig':
      return void dig(s, args, out);
    case 'ping': {
      const o = parsePing(args, true);
      if (!o.host) return void out.push('usage: ping [-c count] [-s size] host');
      return void unixPing(s, o, out);
    }
    case 'ansible':
    case 'ansible-playbook':
      return void ansible(s, c, args, out);
    case 'traceroute':
    case 'tracepath': {
      const host = args.slice(1).filter((x) => !x.startsWith('-')).pop();
      if (!host) return void out.push('usage: traceroute host');
      const r = isIp(host) ? { ok: true, ip: host, reason: '' } : dnsResolve(s.topo, d.id, host);
      if (!r.ok) return void out.push(`traceroute: unknown host ${host}`, `! PacketShala hint: ${r.reason}`);
      const t = traceroute(s.topo, d.id, r.ip!, 30);
      out.push(`traceroute to ${host} (${r.ip}), ${mac ? 64 : 30} hops max, ${mac ? 40 : 60} byte packets`, ...t.hops.map((h) => `${String(h.ttl).padStart(2)}  ${h.ip ? `${h.ip} (${h.ip})  0.512 ms  0.431 ms  0.420 ms` : '* * *'}`));
      s.lastSim = traceView(d, r.ip!, t);
      return;
    }
    case 'curl':
    case 'wget': {
      const u = args.slice(1).filter((x) => !x.startsWith('-')).pop();
      if (!u) return void out.push(`usage: ${c} http://host/`);
      const r = httpGet(s.topo, d.id, u);
      s.lastSim = { title: `Web page ${u} for ${d.name}`, steps: r.steps, ok: r.ok, note: r.ok ? 'The page is loaded.' : r.reason, test: { type: 'http', from: d.id, to: u } };
      return void out.push(r.ok ? r.body! : `${c}: (28) Failed to connect\n! PacketShala hint: ${r.reason}`);
    }
    case 'arp': {
      if (w[1] === '-d') {
        d.runtime.arp = [];
        return;
      }
      if (mac || w[1] === '-a') return void out.push(...d.runtime.arp.map((a) => `? (${a.ip}) at ${macU(a.mac)} ${mac ? 'on' : '[ether] on'} ${unixName(d, d.interfaces.find((i) => i.name === a.iface) ?? d.interfaces[0])}`));
      return void out.push('Address                  HWtype  HWaddress           Flags Mask            Iface', ...d.runtime.arp.map((a) => `${pad(a.ip, 25)}ether   ${pad(macU(a.mac), 20)}C                     ${unixName(d, d.interfaces.find((i) => i.name === a.iface) ?? d.interfaces[0])}`));
    }
  }
  return mac ? runMac(s, args, w, out, notFound) : runLinux(s, args, w, out, notFound);
}

/** ansible-playbook -i hosts.ini site.yml [--check] [-v]   and   ansible all -i hosts.ini -m ios_command -a "commands='show version'" */
function ansible(s: Session, c: string, args: string[], out: string[]) {
  const text = args.slice(1).join(' ');
  const opt = (n: string) => new RegExp(`(?:^|\\s)${n}\\s+("[^"]*"|'[^']*'|\\S+)`).exec(text)?.[1].replace(/^(["'])(.*)\1$/, '$2');
  const file = (n: string) => pcFiles(s.d).find((x) => x.name === n)?.content;
  const inv = opt('-i') ?? 'hosts.ini';
  const hosts = file(inv);
  const words = text.replace(/\s?-[ima]\s+("[^"]*"|'[^']*'|\S+)/g, ' ').split(/\s+/).filter((x) => x && !x.startsWith('-'));
  if (!words[0]) return void out.push(c === 'ansible' ? `usage: ansible <group> -i hosts.ini -m cisco.ios.ios_command -a "commands='show ip interface brief'"` : 'usage: ansible-playbook -i hosts.ini site.yml [--check] [-v]', '! PacketShala: write the two files in the Ansible tab of this host');
  if (hosts === undefined) return void out.push(`[WARNING]: Unable to parse ${inv} as an inventory source`, '[WARNING]: No inventory was parsed, only implicit localhost is available', '! PacketShala: create it in the Ansible tab of this host');
  if (c === 'ansible') return void out.push(runAdhoc(s.topo, s.deviceId, hosts, words[0], opt('-m') ?? 'ios_command', opt('-a') ?? ''));
  const book = file(words[0]);
  if (book === undefined) return void out.push(`ERROR! the playbook: ${words[0]} could not be found`);
  out.push(runPlaybook(s.topo, s.deviceId, hosts, book, { file: words[0], check: /(^|\s)(--check|-C)(\s|$)/.test(text), verbose: /(^|\s)-v+(\s|$)/.test(text) }).text);
}

function unixPing(s: Session, o: ReturnType<typeof parsePing>, out: string[]) {
  const d = s.d;
  const r0 = isIp(o.host) ? { ok: true, ip: o.host, reason: '' } : dnsResolve(s.topo, d.id, o.host);
  if (!r0.ok) return void out.push(isMac(d) ? `ping: cannot resolve ${o.host}: Unknown host` : `ping: ${o.host}: Name or service not known`, `! PacketShala hint: ${r0.reason}`);
  if (manyOut(s.topo, d, r0.ip!).length) {
    if (!o.bcast && !isMulticast(r0.ip!) && !isMac(d)) return void out.push('ping: Do you want to ping broadcast? Then -b. If not, check your local firewall rules');
    const m = pingMany(s.topo, d.id, r0.ip!, { count: o.count });
    out.push(`PING ${o.host} (${r0.ip}) ${o.size}(${o.size + 28}) bytes of data.`);
    for (let k = 0; k < o.count; k++) m.replies.forEach((x, j) => out.push(`${o.size + 8} bytes from ${x.ip}: icmp_seq=${k + 1} ttl=${x.ttl} time=0.${40 + ((k + j) % 9)} ms${j ? ' (DUP!)' : ''}`));
    out.push('', `--- ${o.host} ping statistics ---`, `${o.count} packets transmitted, ${m.replies.length ? o.count : 0} received${m.replies.length > 1 ? `, +${(m.replies.length - 1) * o.count} duplicates` : ''}, ${m.replies.length ? 0 : 100}% packet loss`);
    if (m.reason) out.push(`! PacketShala hint: ${m.reason}`);
    s.lastSim = manyView(d, r0.ip!, m);
    return;
  }
  const r = ping(s.topo, d.id, r0.ip!, o.count, { size: o.size + 28, df: o.df });
  out.push(`PING ${o.host} (${r0.ip}) ${o.size}(${o.size + 28}) bytes of data.`);
  const ms = echoTimes(r);
  r.results.forEach((x, k) => {
    if (x === '!') out.push(`${o.size + 8} bytes from ${r0.ip}: icmp_seq=${k + 1} ttl=${r.ttl} time=${ms[k] || '0'}.${40 + (k % 9)} ms`);
    else if (x === 'U') out.push(`From ${r.unreachableFrom} icmp_seq=${k + 1} Destination Host Unreachable`);
    else if (x === 'M') out.push(`From ${r.unreachableFrom} icmp_seq=${k + 1} Frag needed and DF set`);
    else if (isMac(d)) out.push(`Request timeout for icmp_seq ${k}`);
  });
  const ok = r.results.filter((x) => x === '!').length;
  out.push('', `--- ${o.host} ping statistics ---`, `${o.count} packets transmitted, ${ok} received, ${Math.round(((o.count - ok) / o.count) * 100)}% packet loss`);
  if (!r.ok && r.reason) out.push(`! PacketShala hint: ${r.reason}`);
  else if (fullLineHint(r)) out.push(fullLineHint(r)!);
  s.lastSim = pingView(d, r, { name: o.host, before: 'steps' in r0 ? r0.steps : [] });
}

function dig(s: Session, args: string[], out: string[]) {
  let type: DnsType = 'A';
  let server: string | undefined;
  let name = '';
  let short = false;
  for (let k = 1; k < args.length; k++) {
    const a = args[k];
    if (a.startsWith('@')) server = a.slice(1);
    else if (a === '-x' || (args[0] === 'host' && isIp(a))) {
      type = 'PTR';
      name = a === '-x' ? args[++k] ?? '' : a;
    } else if (a === '-t') type = TYPES.find((t) => t === (args[k + 1] ?? '').toUpperCase()) ?? type, k++;
    else if (a === '+short') short = true;
    else if (TYPES.includes(a.toUpperCase() as DnsType) && name) type = a.toUpperCase() as DnsType;
    else if (TYPES.includes(a.toUpperCase() as DnsType) && args[k + 1] && !args[k + 1].startsWith('+')) type = a.toUpperCase() as DnsType;
    else if (!a.startsWith('+') && !a.startsWith('-')) name = a;
  }
  if (!name) return void out.push(`usage: ${args[0]} [@server] name [type]   (dig -x <ip> for a PTR record)`);
  const q = dnsQuery(s.topo, s.d.id, name, type, server);
  s.lastSim = dnsView(s.d, name, type, q);
  if (!q.ok) return void out.push(';; connection timed out; no servers could be reached', `! PacketShala hint: ${q.reason}`);
  if (short) return void out.push(...q.records.map((r) => r.value));
  if (args[0] === 'host') return void out.push(...(q.records.length ? q.records.map((r) => (r.type === 'PTR' ? `${r.name} domain name pointer ${r.value}` : r.type === 'CNAME' ? `${r.name} is an alias for ${r.value}` : r.type === 'MX' ? `${r.name} mail is handled by ${r.value}` : `${r.name} has address ${r.value}`)) : [`Host ${name} not found: 3(NXDOMAIN)`]));
  out.push(`; <<>> DiG (PacketShala simulated) <<>> ${args.slice(1).join(' ')}`, ';; Got answer:', `;; ->>HEADER<<- opcode: QUERY, status: ${q.records.length ? 'NOERROR' : 'NXDOMAIN'}`, `;; QUERY: 1, ANSWER: ${q.records.length}`, '', ';; QUESTION SECTION:', `;${name}.\t\tIN\t${type}`);
  if (q.records.length) out.push('', ';; ANSWER SECTION:', ...q.records.map((r) => `${r.name}.\t3600\tIN\t${r.type}\t${r.type === 'MX' && !/^\d/.test(r.value) ? `10 ${r.value}` : r.value}`));
  out.push('', `;; SERVER: ${q.server}#53(${q.server})`);
}

const gwIface = (d: Device) => d.interfaces.find((i) => i.ip);

function runLinux(s: Session, args: string[], w: string[], out: string[], notFound: () => void) {
  const d = s.d;
  const list = (name?: string) => pick(s, name);
  switch (w[0]) {
    case 'ip': {
      const sub = w[1] ?? '';
      const dev = args.slice(2).filter((x) => !['show', 'dev', 'list'].includes(x.toLowerCase())).pop();
      if (/^a(d|dd|ddr|ddress)?$/.test(sub) || /^l(i|in|ink)?$/.test(sub)) {
        const addr = sub.startsWith('a');
        if (!dev || dev === 'lo') out.push('1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 state UNKNOWN', '    link/loopback 00:00:00:00:00:00', ...(addr ? ['    inet 127.0.0.1/8 scope host lo'] : []));
        for (const i of list(dev)) {
          const up = hostLink(s, i).up;
          out.push(`${d.interfaces.indexOf(i) + 2}: ${unixName(d, i)}: <${up ? 'BROADCAST,MULTICAST,UP,LOWER_UP' : 'NO-CARRIER,BROADCAST,MULTICAST,UP'}> mtu 1500 state ${up ? 'UP' : 'DOWN'}`, `    link/ether ${macU(i.mac)} brd ff:ff:ff:ff:ff:ff`);
          if (!addr) continue;
          if (i.ip) out.push(`    inet ${i.ip}/${maskToPrefix(i.mask!)} brd ${broadcastOf(i.ip, i.mask!)} scope ${d.host?.apipa ? 'link' : 'global'}${d.host?.dhcp ? ' dynamic' : ''} ${unixName(d, i)}`);
          for (const a of v6Of(s, i)) out.push(`    inet6 ${a.text}/${a.len} scope ${a.link ? 'link' : 'global'}${a.auto ? ' dynamic mngtmpaddr' : ''}`);
        }
        return;
      }
      if (/^r(o|ou|out|oute)?$/.test(sub)) {
        const i = gwIface(d);
        if (d.host?.gateway && i) out.push(`default via ${d.host.gateway} dev ${unixName(d, i)}${d.host.dhcp ? ' proto dhcp' : ''}`);
        for (const x of d.interfaces) if (x.ip && hostLink(s, x).up) out.push(`${networkOf(x.ip, x.mask!)}/${maskToPrefix(x.mask!)} dev ${unixName(d, x)} proto kernel scope link src ${x.ip}`);
        if (!out.length) out.push('! PacketShala hint: no route - this host has no address');
        return;
      }
      if (/^n(e|ei|eig|eigh|eighbor|eighbour)?$/.test(sub)) return void out.push(...d.runtime.arp.map((a) => `${a.ip} dev ${unixName(d, d.interfaces.find((i) => i.name === a.iface) ?? d.interfaces[0])} lladdr ${macU(a.mac)} REACHABLE`));
      return void out.push('Usage: ip { addr | link | route | neigh }');
    }
    case 'ifconfig':
      return void out.push(...ifconfig(s, list(args[1])));
    case 'route':
    case 'netstat': {
      if (w[0] === 'netstat' && !/r/.test(w[1] ?? '')) return void ss(s, out);
      out.push('Kernel IP routing table', 'Destination     Gateway         Genmask         Flags Metric Iface');
      const g = gwIface(d);
      if (d.host?.gateway && g) out.push(`${pad('0.0.0.0', 16)}${pad(d.host.gateway, 16)}${pad('0.0.0.0', 16)}UG    100    ${unixName(d, g)}`);
      for (const i of d.interfaces) if (i.ip && hostLink(s, i).up) out.push(`${pad(networkOf(i.ip, i.mask!), 16)}${pad('0.0.0.0', 16)}${pad(i.mask!, 16)}U     100    ${unixName(d, i)}`);
      return;
    }
    case 'ss':
      return void ss(s, out);
    case 'ethtool': {
      const i = list(args[1])[0];
      if (!i || !args[1]) return void out.push('usage: ethtool eth0');
      if (i.kind === 'wireless') return void out.push(`ethtool: ${args[1]} is wireless - use "iw dev ${args[1]} link"`);
      const l = hostLink(s, i);
      return void out.push(`Settings for ${args[1]}:`, `        Supported ports: [ ${connectorOf(d, i.name) === 'SFP' ? 'FIBRE' : 'TP'} ]`, `        Speed: ${l.up ? `${l.speed}Mb/s` : 'Unknown!'}`, `        Duplex: ${l.up ? (l.duplex === 'half' ? 'Half' : 'Full') : 'Unknown! (255)'}`, '        Auto-negotiation: on', `        Link detected: ${l.up ? 'yes' : 'no'}`);
    }
    case 'iw':
    case 'iwconfig': {
      const f = wifiInfo(s);
      if (!f) return void out.push('no wireless extensions / no wireless device on this host');
      if (!f.up) return void out.push('Not connected.', ...(f.ssid ? [`! PacketShala hint: this host wants "${f.ssid}" - compare the SSID and the password with the access point`] : []));
      return void out.push(`Connected to ${f.ap ? macU(f.ap.interfaces[0].mac) : '-'} (on ${unixName(d, f.iface)})`, `        SSID: ${f.ssid}`);
    }
    case 'nmcli': {
      if (/^(d|dev|device|)$/.test(w[1] ?? '')) {
        out.push('DEVICE   TYPE      STATE         CONNECTION');
        for (const i of d.interfaces) {
          const up = hostLink(s, i).up;
          out.push(`${pad(unixName(d, i), 9)}${pad(i.kind === 'wireless' ? 'wifi' : 'ethernet', 10)}${pad(up ? 'connected' : i.kind === 'wireless' ? 'disconnected' : 'unavailable', 14)}${up ? (i.kind === 'wireless' ? d.wifi?.ssid ?? '--' : 'Wired connection 1') : '--'}`);
        }
        return;
      }
      return void out.push('PacketShala supports: nmcli device status');
    }
    case 'dhclient': {
      const rel = w.includes('-r');
      if (rel) return void dhcpRelease(s.topo, d.id);
      return void renew(s, args.slice(1).find((x) => !x.startsWith('-')), out);
    }
    case 'resolvectl':
      return void out.push(`Current DNS Server: ${d.host?.dns ?? 'none'}`);
    default:
      notFound();
      if (w[0] === 'ipconfig') out.push('! PacketShala: this PC runs Linux. Use "ip addr" - or choose Windows in the Config tab.');
  }
}

function renew(s: Session, name: string | undefined, out: string[]) {
  const d = s.d;
  if (!d.host?.dhcp) return void out.push('! PacketShala hint: this host has a static address; choose DHCP in the Config tab first');
  const i = pick(s, name)[0];
  if (!i) return void out.push(`${name}: no such interface`);
  const r = dhcpRenew(s.topo, d.id, i.name);
  s.lastSim = { title: `DHCP on ${d.name}`, steps: r.steps, ok: r.ok, note: r.message.split('\n')[r.ok ? 1 : 0] };
  out.push(`DHCPDISCOVER on ${unixName(d, i)} to 255.255.255.255 port 67`);
  if (r.ok) out.push(`DHCPACK of ${r.ip}`, `bound to ${r.ip}`);
  else out.push('No DHCPOFFERS received.', `! PacketShala hint: ${r.message.replace(/^DHCP request failed: /, '').split('\n')[0]}`);
}

function ss(s: Session, out: string[]) {
  const sv = s.d.services;
  out.push('Netid  State    Local Address:Port');
  if (!sv) return;
  const t: [string, number][] = [];
  if (sv.http.enabled) t.push(['tcp', 80]);
  if (sv.http.enabled && sv.http.https) t.push(['tcp', 443]);
  if (sv.ftp.enabled) t.push(['tcp', 21]);
  if (sv.ssh?.enabled) t.push(['tcp', 22]);
  if (sv.dns.enabled) t.push(['udp', 53]);
  if (sv.dhcp.enabled) t.push(['udp', 67]);
  if (sv.tftp.enabled) t.push(['udp', 69]);
  if (sv.ntp.enabled) t.push(['udp', 123]);
  if (sv.syslog.enabled) t.push(['udp', 514]);
  for (const [p, n] of t) out.push(`${pad(p, 7)}${pad(p === 'tcp' ? 'LISTEN' : 'UNCONN', 9)}0.0.0.0:${n}`);
}

function ifconfig(s: Session, list: Iface[]): string[] {
  const d = s.d;
  const L: string[] = [];
  for (const i of list) {
    const n = unixName(d, i);
    const l = hostLink(s, i);
    if (isMac(d)) {
      L.push(`${n}: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500`, `        ether ${macU(i.mac)}`);
      for (const a of v6Of(s, i)) L.push(`        inet6 ${a.text}${a.link ? `%${n}` : ''} prefixlen ${a.len}${a.auto ? ' autoconf secured' : ''}`);
      if (i.ip) L.push(`        inet ${i.ip} netmask 0x${i.mask!.split('.').map((x) => Number(x).toString(16).padStart(2, '0')).join('')} broadcast ${broadcastOf(i.ip, i.mask!)}`);
      if (i.kind !== 'wireless') L.push(`        media: autoselect${l.up ? ` (${l.speed === 1000 ? '1000baseT' : l.speed === 100 ? '100baseTX' : '10baseT/UTP'} <${l.duplex}-duplex>)` : ''}`);
      L.push(`        status: ${l.up ? 'active' : 'inactive'}`);
      continue;
    }
    L.push(`${n}: flags=${l.up ? '4163<UP,BROADCAST,RUNNING,MULTICAST>' : '4099<UP,BROADCAST,MULTICAST>'}  mtu 1500`);
    if (i.ip) L.push(`        inet ${i.ip}  netmask ${i.mask}  broadcast ${broadcastOf(i.ip, i.mask!)}`);
    for (const a of v6Of(s, i)) L.push(`        inet6 ${a.text}  prefixlen ${a.len}  scopeid ${a.link ? '0x20<link>' : '0x0<global>'}`);
    L.push(`        ether ${macU(i.mac)}  txqueuelen 1000  (Ethernet)`, '');
  }
  return L.length ? L : ['ifconfig: no such interface'];
}

function runMac(s: Session, args: string[], w: string[], out: string[], notFound: () => void) {
  const d = s.d;
  const port = (i: Iface) => (i.kind === 'wireless' ? 'Wi-Fi' : 'Ethernet');
  switch (w[0]) {
    case 'ifconfig':
      return void out.push(...ifconfig(s, pick(s, args[1])));
    case 'networksetup': {
      if (w[1] === '-listallhardwareports') return void out.push(...d.interfaces.flatMap((i) => ['', `Hardware Port: ${port(i)}`, `Device: ${unixName(d, i)}`, `Ethernet Address: ${macU(i.mac)}`]));
      if (w[1] === '-getinfo') {
        const i = d.interfaces.find((x) => port(x).toLowerCase() === args.slice(2).join(' ').replace(/"/g, '').toLowerCase());
        if (!i) return void out.push(`${args.slice(2).join(' ')} is not a recognized network service.`, `! PacketShala: use ${d.interfaces.map(port).join(' or ')}`);
        return void out.push(d.host?.dhcp ? 'DHCP Configuration' : 'Manual Configuration', `IP address: ${i.ip ?? 'none'}`, `Subnet mask: ${i.mask ?? 'none'}`, `Router: ${d.host?.gateway ?? 'none'}`, `Ethernet Address: ${macU(i.mac)}`);
      }
      if (w[1] === '-getdnsservers') return void out.push(d.host?.dns ?? "There aren't any DNS Servers set.");
      return void out.push('PacketShala supports: networksetup -listallhardwareports | -getinfo <port> | -getdnsservers <port>');
    }
    case 'ipconfig': {
      const i = pick(s, args[2])[0];
      if (!args[2] || !i) return void out.push('usage: ipconfig getifaddr en0 | getpacket en0 | set en0 DHCP');
      if (w[1] === 'getifaddr') return void (i.ip && out.push(i.ip));
      if (w[1] === 'getpacket') return void out.push(...(d.host?.dhcp && i.ip && !d.host.apipa ? ['op = BOOTREPLY', `yiaddr = ${i.ip}`, 'options:', 'dhcp_message_type (uint8): ACK 0x5', `subnet_mask (ip): ${i.mask}`, `router (ip_mult): {${d.host.gateway ?? ''}}`, `domain_name_server (ip_mult): {${d.host.dns ?? ''}}`] : ['! PacketShala hint: there is no DHCP answer on this port']));
      if (w[1] === 'set' && w[3] === 'dhcp') {
        d.host!.dhcp = true;
        return void renew(s, args[2], out);
      }
      return void out.push('usage: ipconfig getifaddr en0 | getpacket en0 | set en0 DHCP');
    }
    case 'route': {
      const i = gwIface(d);
      if (!d.host?.gateway || !i) return void out.push('route: writing to routing socket: not in table');
      return void out.push('   route to: default', 'destination: default', '       mask: default', `    gateway: ${d.host.gateway}`, `  interface: ${unixName(d, i)}`);
    }
    case 'netstat': {
      out.push('Routing tables', '', 'Internet:', 'Destination        Gateway            Flags        Netif');
      const g = gwIface(d);
      if (d.host?.gateway && g) out.push(`${pad('default', 19)}${pad(d.host.gateway, 19)}${pad('UGScg', 13)}${unixName(d, g)}`);
      for (const i of d.interfaces) if (i.ip && hostLink(s, i).up) out.push(`${pad(`${networkOf(i.ip, i.mask!)}/${maskToPrefix(i.mask!)}`, 19)}${pad(`link#${d.interfaces.indexOf(i) + 4}`, 19)}${pad('UCS', 13)}${unixName(d, i)}`);
      return;
    }
    case 'scutil':
      return void out.push('DNS configuration', '', 'resolver #1', ...(d.host?.dns ? [`  nameserver[0] : ${d.host.dns}`] : ['  (no name server)']));
    case 'wdutil':
    case 'airport': {
      const f = wifiInfo(s);
      if (!f) return void out.push('This Mac has no Wi-Fi port.');
      return void out.push('WIFI', `    MAC Address  : ${macU(f.iface.mac)}`, `    Interface    : ${unixName(d, f.iface)}`, `    Power        : On`, `    SSID         : ${f.up ? f.ssid : 'None'}`, `    Security     : ${f.up ? f.auth ?? '-' : '-'}`);
    }
    default:
      notFound();
      if (w[0] === 'ip') out.push('! PacketShala: this is a Mac. Use "ifconfig" and "netstat -rn" - or choose Linux in the Config tab.');
  }
}

/** Windows "ping" options that change the packet: -l size, -f (don't fragment) */
export const winPingOpts = (args: string[]) => parsePing(args, false);
