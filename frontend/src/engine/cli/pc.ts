// Windows-style command prompt for simulated end hosts.
import { record } from '../talk';
import type { SimStep } from '../types';
import type { Session } from './session';
import { CliError } from './session';
import { pingView, traceView } from '../flow';
import { echoTimes, fullLineHint, ping, traceroute } from '../sim';
import { dhcpRelease, dhcpRenew, dnsResolve, dnsResolve6 } from '../services';
import { netTime } from '../time';
import { isIp, isValidMask, macToWindows, sameSubnet } from '../ip';
import { fmt6, isIp6, parse6, parseCidr6 } from '../ip6';
import { dns6Of, getState6, globalsOf, hostNic6 } from '../compute6';
import { ping6, traceroute6 } from '../sim6';
import { runUnix, runWinExtra, winPingOpts, WIN_HELP } from './pcos';
import { runSnmp, SNMP_TOOLS } from './snmptool';
import { manyOut, manyView, pingMany } from '../many';

const HELP = `Available commands (PacketShala simulated host):
  ipconfig [/all]          Show IP configuration
  ipconfig /renew          Request an address from DHCP
  ipconfig /release        Release the DHCP address
  ipconfig <ip> <mask> [<gateway>]   Set a static IP address
  ipconfig /dns <server>   Set the DNS server
  ipconfig /displaydns     Names that this PC remembers (/flushdns forgets them)
  ipv6config [/all]        Show IPv6 (/autoconfig, or <addr/len> [<gateway>] sets it)
  ipconfig /ipv6 auto      IPv6 SLAAC (address from the router advertisement)
  ipconfig /ipv6 <addr/len> [<gateway>]   Static IPv6 address
  ipconfig /ipv6 off       Disable IPv6
  ping [-n count] <host>   Test reachability (ICMP echo, IPv4 or IPv6)
  tracert <host>           Trace the route to a host
  arp -a                   Show the ARP cache
  arp -d                   Clear the ARP cache
  ssh -l <user> <host>     Open an SSH session to a router/switch
  telnet <host> [port]     Open a Telnet session, or test a TCP port
  hostname                 Show this computer's name
  cls                      Clear the screen`;

const fmtOr = (a: bigint | undefined) => (a === undefined ? '::' : fmt6(a));
export function runPc(s: Session, line: string, out: string[]): string | void {
  try {
    return run(s, line, out);
  } catch (e) {
    if (e instanceof CliError) out.push(e.message);
    else out.push(`Internal simulator error: ${(e as Error).message}`);
  }
}

/** a moment of the network time on the clock of this PC, as Windows writes it */
const roundTrip = (t: number[]) => (t.some((x) => x > 0) ? `    Minimum = ${Math.min(...t)}ms, Maximum = ${Math.max(...t)}ms, Average = ${Math.round(t.reduce((a, b) => a + b, 0) / t.length)}ms` : '    Minimum = 0ms, Maximum = 1ms, Average = 0ms');

function winDate(topo: Session['topo'], at: number): string {
  const t = new Date(Date.now() - (netTime(topo) - at));
  return `${t.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })} ${t.toLocaleTimeString('en-US')}`;
}

function run(s: Session, line: string, out: string[]): string | void {
  const d = s.d;
  const args = line.split(/\s+/).filter(Boolean);
  const c = (args[0] || '').toLowerCase();
  if (!c) return;
  const v6Lines = (ifn: string) => {
    const s6 = getState6(s.topo);
    const list = s6.addrs.get(`${d.id}|${ifn}`) || [];
    for (const a of list.filter((x) => x.type === 'global')) out.push(`   IPv6 Address. . . . . . . . . . . : ${fmt6(a.addr, false)}${a.origin === 'slaac' ? ' (SLAAC)' : a.origin === 'dhcp' ? ' (DHCPv6)' : ''}`);
    for (const a of list.filter((x) => x.type === 'link-local')) out.push(`   Link-local IPv6 Address . . . . . : ${fmt6(a.addr, false)}%${d.interfaces.findIndex((x) => x.name === ifn) + 11}`);
    const gw = s6.gw.get(d.id);
    if (list.length) out.push(`   IPv6 Default Gateway. . . . . . . : ${gw && gw.iface === ifn ? fmt6(gw.ip, false) + (gw.from === 'ra' ? '%' + (d.interfaces.findIndex((x) => x.name === ifn) + 11) : '') : ''}`);
    const why = s6.slaacFail.get(d.id);
    if (why && d.host?.ipv6Mode === 'auto' && hostNic6(d)?.name === ifn) out.push(`   ! PacketShala hint: SLAAC got no IPv6 prefix - ${why}`);
    const no = s6.dhcpFail.get(d.id);
    if (no) out.push(`   ! PacketShala hint: DHCPv6 - ${no}`);
    return list.length > 0;
  };
  const nicLines = (all: boolean) => {
    for (const i of d.interfaces) {
      out.push('', `${i.kind === 'wireless' ? 'Wireless LAN adapter' : 'Ethernet adapter'} ${i.name}:`, '');
      if (all) {
        out.push(`   Physical Address. . . . . . . . . : ${macToWindows(i.mac)}`, `   DHCP Enabled. . . . . . . . . . . : ${d.host?.dhcp ? 'Yes' : 'No'}`, '   Autoconfiguration Enabled . . . . : Yes');
      }
      if (!i.ip) {
        if (hostNic6(d)?.name === i.name && v6Lines(i.name)) {
          if (all && dns6Of(s.topo, d).length) out.push(`   DNS Servers . . . . . . . . . . . : ${dns6Of(s.topo, d).join('\n                                       ')}`);
          continue;
        }
        out.push('   Media State . . . . . . . . . . . : Media disconnected / no IP address');
        continue;
      }
      const lease = d.host?.dhcp && !d.host.apipa ? d.host.lease : undefined;
      out.push(`   Connection-specific DNS Suffix  . :${lease?.domain ? ' ' + lease.domain : ''}`);
      if (hostNic6(d)?.name === i.name) v6Lines(i.name);
      if (d.host?.apipa) out.push(`   Autoconfiguration IPv4 Address. . : ${i.ip}`);
      else out.push(`   IPv4 Address. . . . . . . . . . . : ${i.ip}`);
      out.push(`   Subnet Mask . . . . . . . . . . . : ${i.mask}`);
      if (all && lease) out.push(`   Lease Obtained. . . . . . . . . . : ${winDate(s.topo, lease.from)}`, ...(lease.end !== undefined ? [`   Lease Expires . . . . . . . . . . : ${winDate(s.topo, lease.end)}`] : []));
      out.push(`   Default Gateway . . . . . . . . . : ${d.host?.gateway ?? ''}`);
      if (all && lease) out.push(`   DHCP Server . . . . . . . . . . . : ${lease.server}`);
      if (all) out.push(`   DNS Servers . . . . . . . . . . . : ${[...(hostNic6(d)?.name === i.name ? dns6Of(s.topo, d) : []), ...(d.host?.dns ? [d.host.dns, ...(d.host.dnsMore ?? [])] : [])].join('\n                                       ')}`);
      if (all && lease?.wins) out.push(`   Primary WINS Server . . . . . . . : ${lease.wins[0]}`, ...lease.wins.slice(1).map((w) => `   Secondary WINS Server . . . . . . : ${w}`));
      if (all) out.push(`   NetBIOS over Tcpip. . . . . . . . : Enabled`);
    }
  };
  if (SNMP_TOOLS.includes(c)) return runSnmp(s, line, out);
  if (d.host?.os === 'linux' || d.host?.os === 'macos') return runUnix(s, args, out);
  if (runWinExtra(s, args, out)) return;
  switch (c) {
    case 'help':
    case '?':
      out.push(HELP.replace('  hostname  ', `${WIN_HELP.slice(1)}\n  hostname  `));
      return;
    case 'cls':
      return 'clear';
    case 'hostname':
      out.push(d.name);
      return;
    case 'ipv6config': {
      const w = (args[1] || '').toLowerCase();
      const h6 = d.host!;
      if (!w || w === '/all') {
        const st6 = getState6(s.topo);
        const nic = hostNic6(d);
        const L = nic ? (st6.addrs.get(`${d.id}|${nic.name}`) ?? []) : [];
        out.push(`${nic?.name ?? d.interfaces[0].name} Connection:(default port)`, '');
        if (w === '/all') out.push(`   Physical Address................: ${(nic ?? d.interfaces[0]).mac.toUpperCase()}`);
        out.push(`   Link-local IPv6 Address.........: ${fmtOr(L.find((a) => a.type === 'link-local')?.addr)}`);
        const g = L.filter((a) => a.type === 'global');
        out.push(...(g.length ? g.map((a) => `   IPv6 Address....................: ${fmt6(a.addr)}/${a.len}`) : ['   IPv6 Address....................: ::']), `   Default Gateway.................: ${fmtOr(st6.gw.get(d.id)?.ip)}`);
        if (w === '/all') out.push(`   DNS Servers.....................: ${dns6Of(s.topo, d).join(', ') || '::'}`);
        if (!nic) out.push('! PacketShala hint: IPv6 is off. "ipv6config /autoconfig" asks the router, "ipv6config 2001:db8:1::10/64 2001:db8:1::1" sets an address');
        return;
      }
      if (/^(\/autoconfig|autoconfig|auto|dhcp|\/renew)$/.test(w)) {
        h6.ipv6Mode = 'auto';
        s.topo.rev++;
        const a = globalsOf(getState6(s.topo), d, hostNic6(d)?.name ?? '');
        out.push(a.length ? `IPv6 address: ${a.map((x) => fmt6(x.addr)).join(', ')}` : `IPv6 autoconfiguration failed.\n! PacketShala hint: ${getState6(s.topo).slaacFail.get(d.id) ?? getState6(s.topo).dhcpFail.get(d.id) ?? 'no answer'}`);
        return;
      }
      if (/^(\/release|off)$/.test(w)) return void ((h6.ipv6Mode = 'off'), s.topo.rev++, out.push('IPv6 address released.'));
      return runPc(s, `ipconfig /ipv6 ${args.slice(1).join(' ')}`, out);
    }
    case 'ipconfig': {
      const opt = (args[1] || '').toLowerCase();
      if (opt === '/flushdns') {
        delete d.runtime.dnsCache;
        out.push('', 'Windows IP Configuration', '', 'Successfully flushed the DNS Resolver Cache.');
        return;
      }
      if (opt === '/displaydns') {
        out.push('', 'Windows IP Configuration', '');
        const c = (d.runtime.dnsCache ?? []).filter((x) => x.until > netTime(s.topo));
        for (const x of c) out.push(`    ${x.name}`, '    ----------------------------------------', `    Record Name . . . . . : ${x.name}`, '    Record Type . . . . . : 1', `    Time To Live  . . . . : ${Math.round((x.until - netTime(s.topo)) / 1000)}`, `    A (Host) Record . . . : ${x.ip}`, '');
        if (!c.length) out.push('! PacketShala hint: the cache is empty. Every name that this PC has asked for is remembered for 5 minutes.');
        return;
      }
      if (opt === '/renew') {
        if (!d.host?.dhcp) {
          out.push('The operation failed: this adapter is set to a static IP. Select DHCP in IP Configuration first.');
          return;
        }
        const r = dhcpRenew(s.topo, d.id);
        out.push(r.message);
        s.lastSim = { title: `DHCP on ${d.name}`, steps: r.steps, ok: r.ok, note: r.message.split('\n')[r.ok ? 1 : 0] };
        nicLines(false);
        return;
      }
      if (opt === '/ipv6') {
        const v = (args[2] || '').toLowerCase();
        if (v === 'auto' || v === 'off') {
          d.host!.ipv6Mode = v;
          s.topo.rev++;
          out.push(v === 'auto' ? 'IPv6 set to automatic (SLAAC). Run "ipconfig" to see the address learned from the router.' : 'IPv6 disabled on this host.');
          return;
        }
        const cidr = parseCidr6(args[2] || '');
        const gw = args[3];
        if (!cidr) return void out.push('Usage: ipconfig /ipv6 auto | off | <address/prefix-length> [<gateway>]   (e.g. ipconfig /ipv6 2001:db8:1::10/64 2001:db8:1::1)');
        if (gw !== undefined && parse6(gw) === null) return void out.push(`Invalid IPv6 default gateway "${gw}".`);
        d.host!.ipv6Mode = 'static';
        d.host!.ipv6 = `${fmt6(cidr.addr)}/${cidr.len}`;
        if (gw !== undefined) d.host!.ipv6Gateway = fmt6(parse6(gw)!);
        s.topo.rev++;
        out.push(`Static IPv6 configured: ${d.host!.ipv6}${gw ? ' gateway ' + d.host!.ipv6Gateway : ''}.`);
        return;
      }
      if (opt === '/dns') {
        if (!isIp(args[2])) return void out.push('Usage: ipconfig /dns <server-ip>');
        d.host!.dns = args[2];
        s.topo.rev++;
        out.push(`DNS server set to ${args[2]}.`);
        return;
      }
      if (isIp(args[1])) {
        const [ip, mask, gw] = args.slice(1);
        if (!isIp(mask) || !isValidMask(mask)) return void out.push('Usage: ipconfig <ip> <subnet-mask> [<default-gateway>]  (e.g. ipconfig 192.168.1.10 255.255.255.0 192.168.1.1)');
        if (gw !== undefined && !isIp(gw)) return void out.push(`Invalid default gateway "${gw}".`);
        const nic = (d.wifi?.ssid && d.interfaces.find((i) => i.kind === 'wireless')) || d.interfaces[0];
        nic.ip = ip;
        nic.mask = mask;
        d.host!.dhcp = false;
        d.host!.apipa = false;
        if (gw !== undefined) d.host!.gateway = gw;
        s.topo.rev++;
        out.push(`Static IP configured on ${nic.name}: ${ip} ${mask}${gw ? ' gateway ' + gw : ''}.`);
        if (gw && !sameSubnet(ip, gw, mask)) out.push(`! PacketShala hint: the gateway ${gw} is not in the same subnet as ${ip}/${mask} - remote destinations will fail.`);
        return;
      }
      if (opt === '/release') {
        dhcpRelease(s.topo, d.id);
        out.push('IP address released.');
        return;
      }
      out.push('Windows IP Configuration (PacketShala simulated)');
      nicLines(opt === '/all');
      return;
    }
    case 'ping': {
      const o = winPingOpts(args);
      const { count } = o;
      let { host } = o;
      if (o.bad) return void out.push(`Bad option ${o.bad}.`, 'Usage: ping [-n count] [-l size] [-f] [-t] <target>');
      if (!host) {
        out.push('Usage: ping [-n count] [-l size] [-f] [-t] <target>');
        return;
      }
      if (!isIp(host) && !isIp6(host) && !dnsResolve(s.topo, d.id, host).ok) host = dnsResolve6(s.topo, d.id, host) ?? host;
      if (isIp6(host)) {
        const r = ping6(s.topo, d.id, host, count, o.size !== 32 ? { size: o.size + 48 } : {});
        const ip6 = r.dstIp.toLowerCase();
        out.push('', `Pinging ${ip6} with ${o.size} bytes of data:`, '');
        const t6 = echoTimes(r);
        r.results.forEach((x, n) => out.push(x === '!' ? `Reply from ${ip6}: time${t6[n] ? `=${t6[n]}` : '<1'}ms` : 'Request timed out.'));
        const okN = r.results.filter((x) => x === '!').length;
        out.push('', `Ping statistics for ${ip6}:`, `    Packets: Sent = ${count}, Received = ${okN}, Lost = ${count - okN} (${Math.round(((count - okN) / count) * 100)}% loss),`);
        if (!r.ok && r.reason) out.push('', `! PacketShala hint: ${r.reason}`);
        else if (fullLineHint(r)) out.push('', fullLineHint(r)!);
        s.lastSim = pingView(d, r);
        return;
      }
      let ip = host;
      let before: SimStep[] = [];
      if (!isIp(host)) {
        const r = dnsResolve(s.topo, d.id, host);
        if (!r.ok) {
          out.push(`Ping request could not find host ${host}. Please check the name and try again.`, `! PacketShala hint: ${r.reason}`);
          s.lastSim = { title: `DNS lookup of ${host} from ${d.name}`, steps: r.steps, ok: false, note: r.reason, test: { type: 'dns', from: d.id, to: host } };
          return;
        }
        ip = r.ip!;
        before = r.steps;
      }
      const more = o.size !== 32 || o.df ? { size: o.size + 28, df: o.df } : {};
      const from = `Pinging ${host !== ip ? `${host} [${ip}]` : ip} with ${o.size} bytes of data:`;
      if (manyOut(s.topo, d, ip).length) {
        const m = pingMany(s.topo, d.id, ip, { count });
        const n = m.replies.length;
        out.push('', from, '');
        for (let k = 0; k < count; k++) out.push(...(n ? m.replies.map((x) => `Reply from ${x.ip}: bytes=${o.size} time<1ms TTL=${x.ttl}`) : ['Request timed out.']));
        out.push('', `Ping statistics for ${ip}:`, `    Packets: Sent = ${count}, Received = ${n * count}, Lost = ${n ? 0 : count} (${n ? 0 : 100}% loss),`);
        if (n) out.push('Approximate round trip times in milli-seconds:', '    Minimum = 0ms, Maximum = 1ms, Average = 0ms');
        else if (m.reason) out.push('', `! PacketShala hint: ${m.reason}`);
        s.lastSim = manyView(d, ip, m);
        return;
      }
      // "ping -t": one ping each second until Ctrl+C
      if (o.ever && s.topo.live && !s.quiet) {
        out.push('', from, '');
        let [sent, got] = [0, 0];
        const times: number[] = [];
        let carry = 0.5; // full lines: the losses are spread evenly
        s.startJob({
          every: 1000,
          step: () => {
            sent++;
            const e = ping(s.topo, d.id, ip, 1, more);
            record(e.steps);
            carry += e.full ?? 0;
            const x = e.ok && carry >= 1 ? '.' : e.ok ? '!' : e.results[0];
            if (carry >= 1) carry -= 1;
            if (x !== '.') got++;
            const ms = echoTimes({ results: Array(sent).fill('!'), delay: e.delay })[sent - 1];
            if (x === '!') times.push(ms);
            return x === '!' ? `Reply from ${ip}: bytes=${o.size} time${ms ? `=${ms}` : '<1'}ms TTL=${e.ttl}` : x === 'U' ? `Reply from ${e.unreachableFrom}: Destination host unreachable.` : x === 'M' ? `Reply from ${e.unreachableFrom}: Packet needs to be fragmented but DF set.` : 'Request timed out.';
          },
          end: () => [`Ping statistics for ${ip}:`, `    Packets: Sent = ${sent}, Received = ${got}, Lost = ${sent - got} (${sent ? Math.round(((sent - got) / sent) * 100) : 0}% loss),`, ...(got ? ['Approximate round trip times in milli-seconds:', roundTrip(times)] : []), 'Control-C', '^C'].join('\n'),
        });
        return;
      }
      const r = ping(s.topo, d.id, ip, count, more);
      out.push('', `Pinging ${host !== ip ? `${host} [${ip}]` : ip} with ${o.size} bytes of data:`, '');
      const ms = echoTimes(r);
      for (const [n, x] of r.results.entries()) {
        if (x === '!') out.push(`Reply from ${ip}: bytes=${o.size} time${ms[n] ? `=${ms[n]}` : '<1'}ms TTL=${r.ttl}`);
        else if (x === 'M' || (o.df && o.size + 28 > 1500)) out.push(r.unreachableFrom ? `Reply from ${r.unreachableFrom}: Packet needs to be fragmented but DF set.` : 'Packet needs to be fragmented but DF set.');
        else if (x === 'U') out.push(`Reply from ${r.unreachableFrom}: Destination host unreachable.`);
        else out.push('Request timed out.');
      }
      const ok = r.results.filter((x) => x === '!').length;
      const recv = r.results.filter((x) => x !== '.').length;
      out.push('', `Ping statistics for ${ip}:`, `    Packets: Sent = ${count}, Received = ${recv}, Lost = ${count - recv} (${Math.round(((count - recv) / count) * 100)}% loss),`);
      if (ok) out.push('Approximate round trip times in milli-seconds:', roundTrip(ms.filter((_, n) => r.results[n] === '!')));
      if (!r.ok && r.reason) out.push('', `! PacketShala hint: ${r.reason}`);
      else if (fullLineHint(r)) out.push('', fullLineHint(r)!);
      else if (r.lossy) out.push('', '! PacketShala hint: a link on the way damages packets (duplex mismatch or a bad cable). Check "show interfaces" on the switches and routers.');
      s.lastSim = pingView(d, r, { name: host, before });
      return;
    }
    case 'tracert':
    case 'traceroute': {
      const host = args[1];
      if (!host) return void out.push('Usage: tracert <target>');
      if (isIp6(host)) {
        const r = traceroute6(s.topo, d.id, host, 30);
        out.push('', `Tracing route to ${host.toLowerCase()} over a maximum of 30 hops:`, '');
        for (const h of r.hops) out.push(`  ${String(h.ttl).padStart(2)}   ${h.ip ? '0 ms      0 ms      1 ms      ' + h.ip.toLowerCase() : '*         *         *         Request timed out.'}`);
        out.push('', 'Trace complete.');
        s.lastSim = traceView(d, host, r);
        return;
      }
      let ip = host;
      if (!isIp(host)) {
        const r = dnsResolve(s.topo, d.id, host);
        if (!r.ok) return void out.push(`Unable to resolve target system name ${host}.`);
        ip = r.ip!;
      }
      const r = traceroute(s.topo, d.id, ip, 30);
      out.push('', `Tracing route to ${ip} over a maximum of 30 hops:`, '');
      for (const h of r.hops) out.push(`  ${String(h.ttl).padStart(2)}   ${h.ip ? '0 ms      0 ms      1 ms      ' + h.ip : '*         *         *         Request timed out.'}`);
      out.push('', 'Trace complete.');
      s.lastSim = traceView(d, ip, r);
      return;
    }
    case 'arp': {
      if ((args[1] || '').toLowerCase() === '-d') {
        d.runtime.arp = [];
        return;
      }
      if (!d.runtime.arp.length) return void out.push('No ARP Entries Found.');
      const nic = d.interfaces.find((i) => i.ip);
      out.push('', `Interface: ${nic?.ip ?? '?'} --- 0x2`, '  Internet Address      Physical Address      Type');
      for (const a of d.runtime.arp) out.push(`  ${a.ip.padEnd(22)}${macToWindows(a.mac).toLowerCase().padEnd(22)}dynamic`);
      return;
    }
    case 'ssh': {
      const li = args.indexOf('-l');
      const at = args.slice(1).find((x) => x.includes('@'));
      if (at) return void s.openVty(at.split('@')[1], 'ssh', at.split('@')[0]);
      if (li < 0 || !args[li + 1] || !args[li + 2]) return void out.push('Usage: ssh -l <username> <ip-address>   (or ssh <username>@<ip-address>)');
      s.openVty(args[li + 2], 'ssh', args[li + 1]);
      return;
    }
    case 'telnet': {
      if (!args[1]) return void out.push('Usage: telnet <ip-address> [port]');
      if (args[2] && args[2] !== '23') {
        if (!(Number(args[2]) > 0 && Number(args[2]) < 65536)) return void out.push('Usage: telnet <ip-address> [port]');
        return void out.push(s.telnetPort(args[1], Number(args[2]), 'win'));
      }
      s.openVty(args[1], 'telnet');
      return;
    }
    case 'exit':
      return;
    default:
      out.push(`Invalid Command. ("${args[0]}" is not recognized - type "help")`);
  }
}
