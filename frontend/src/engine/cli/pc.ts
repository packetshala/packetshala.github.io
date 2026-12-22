// Windows-style command prompt for simulated end hosts.
import type { Session } from './session';
import { CliError } from './session';
import { ping, traceroute, appRequest } from '../sim';
import { dhcpRelease, dhcpRenew, dnsResolve } from '../services';
import { isIp, isValidMask, macToWindows, sameSubnet } from '../ip';
import { fmt6, isIp6, parse6, parseCidr6 } from '../ip6';
import { getState6, hostNic6 } from '../compute6';
import { ping6, traceroute6 } from '../sim6';

const HELP = `Available commands (PacketShala simulated host):
  ipconfig [/all]          Show IP configuration
  ipconfig /renew          Request an address from DHCP
  ipconfig /release        Release the DHCP address
  ipconfig <ip> <mask> [<gateway>]   Set a static IP address
  ipconfig /dns <server>   Set the DNS server
  ipconfig /ipv6 auto      IPv6 SLAAC (address from the router advertisement)
  ipconfig /ipv6 <addr/len> [<gateway>]   Static IPv6 address
  ipconfig /ipv6 off       Disable IPv6
  ping [-n count] <host>   Test reachability (ICMP echo, IPv4 or IPv6)
  tracert <host>           Trace the route to a host
  arp -a                   Show the ARP cache
  arp -d                   Clear the ARP cache
  nslookup <name>          Query the DNS server
  ssh -l <user> <host>     Open an SSH session to a router/switch
  telnet <host>            Open a Telnet session
  ftp <host>               Test FTP connectivity
  hostname                 Show this computer's name
  cls                      Clear the screen`;

export function runPc(s: Session, line: string, out: string[]): string | void {
  try {
    return run(s, line, out);
  } catch (e) {
    if (e instanceof CliError) out.push(e.message);
    else out.push(`Internal simulator error: ${(e as Error).message}`);
  }
}

function run(s: Session, line: string, out: string[]): string | void {
  const d = s.d;
  const args = line.split(/\s+/).filter(Boolean);
  const c = (args[0] || '').toLowerCase();
  if (!c) return;
  const v6Lines = (ifn: string) => {
    const s6 = getState6(s.topo);
    const list = s6.addrs.get(`${d.id}|${ifn}`) || [];
    for (const a of list.filter((x) => x.type === 'global')) out.push(`   IPv6 Address. . . . . . . . . . . : ${fmt6(a.addr, false)}${a.origin === 'slaac' ? ' (SLAAC)' : ''}`);
    for (const a of list.filter((x) => x.type === 'link-local')) out.push(`   Link-local IPv6 Address . . . . . : ${fmt6(a.addr, false)}%${d.interfaces.findIndex((x) => x.name === ifn) + 11}`);
    const gw = s6.gw.get(d.id);
    if (list.length) out.push(`   IPv6 Default Gateway. . . . . . . : ${gw && gw.iface === ifn ? fmt6(gw.ip, false) + (gw.from === 'ra' ? '%' + (d.interfaces.findIndex((x) => x.name === ifn) + 11) : '') : ''}`);
    const why = s6.slaacFail.get(d.id);
    if (why && d.host?.ipv6Mode === 'auto' && hostNic6(d)?.name === ifn) out.push(`   ! PacketShala hint: SLAAC got no IPv6 prefix - ${why}`);
    return list.length > 0;
  };
  const nicLines = (all: boolean) => {
    for (const i of d.interfaces) {
      out.push('', `${i.kind === 'wireless' ? 'Wireless LAN adapter' : 'Ethernet adapter'} ${i.name}:`, '');
      if (all) {
        out.push(`   Physical Address. . . . . . . . . : ${macToWindows(i.mac)}`, `   DHCP Enabled. . . . . . . . . . . : ${d.host?.dhcp ? 'Yes' : 'No'}`);
      }
      if (!i.ip) {
        if (hostNic6(d)?.name === i.name && v6Lines(i.name)) continue;
        out.push('   Media State . . . . . . . . . . . : Media disconnected / no IP address');
        continue;
      }
      out.push('   Connection-specific DNS Suffix  . :');
      if (hostNic6(d)?.name === i.name) v6Lines(i.name);
      if (d.host?.apipa) out.push(`   Autoconfiguration IPv4 Address. . : ${i.ip}`);
      else out.push(`   IPv4 Address. . . . . . . . . . . : ${i.ip}`);
      out.push(`   Subnet Mask . . . . . . . . . . . : ${i.mask}`, `   Default Gateway . . . . . . . . . : ${d.host?.gateway ?? ''}`);
      if (all) out.push(`   DNS Servers . . . . . . . . . . . : ${d.host?.dns ?? ''}`);
    }
  };
  switch (c) {
    case 'help':
    case '?':
      out.push(HELP);
      return;
    case 'cls':
      return 'clear';
    case 'hostname':
      out.push(d.name);
      return;
    case 'ipconfig': {
      const opt = (args[1] || '').toLowerCase();
      if (opt === '/renew') {
        if (!d.host?.dhcp) {
          out.push('The operation failed: this adapter is set to a static IP. Select DHCP in IP Configuration first.');
          return;
        }
        const r = dhcpRenew(s.topo, d.id);
        out.push(r.message);
        s.lastSim = { title: `DHCP on ${d.name}`, steps: r.steps, ok: r.ok };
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
      let count = 4;
      let host = '';
      for (let k = 1; k < args.length; k++) {
        if (args[k] === '-n') count = Math.min(20, Number(args[++k]) || 4);
        else if (args[k] === '-t') count = 10;
        else host = args[k];
      }
      if (!host) {
        out.push('Usage: ping [-n count] <target>');
        return;
      }
      if (isIp6(host)) {
        const r = ping6(s.topo, d.id, host, count);
        const ip6 = r.dstIp.toLowerCase();
        out.push('', `Pinging ${ip6} with 32 bytes of data:`, '');
        for (const x of r.results) out.push(x === '!' ? `Reply from ${ip6}: time<1ms` : 'Request timed out.');
        const okN = r.results.filter((x) => x === '!').length;
        out.push('', `Ping statistics for ${ip6}:`, `    Packets: Sent = ${count}, Received = ${okN}, Lost = ${count - okN} (${Math.round(((count - okN) / count) * 100)}% loss),`);
        if (!r.ok && r.reason) out.push('', `! PacketShala hint: ${r.reason}`);
        s.lastSim = { title: `ping ${ip6} from ${d.name} (IPv6)`, steps: r.steps, ok: r.ok };
        return;
      }
      let ip = host;
      if (!isIp(host)) {
        const r = dnsResolve(s.topo, d.id, host);
        if (!r.ok) {
          out.push(`Ping request could not find host ${host}. Please check the name and try again.`, `! PacketShala hint: ${r.reason}`);
          s.lastSim = { title: `DNS lookup ${host}`, steps: r.steps, ok: false };
          return;
        }
        ip = r.ip!;
      }
      const r = ping(s.topo, d.id, ip, count);
      out.push('', `Pinging ${host !== ip ? `${host} [${ip}]` : ip} with 32 bytes of data:`, '');
      for (const x of r.results) {
        if (x === '!') out.push(`Reply from ${ip}: bytes=32 time<1ms TTL=${r.ttl}`);
        else if (x === 'U') out.push(`Reply from ${r.unreachableFrom}: Destination host unreachable.`);
        else out.push('Request timed out.');
      }
      const ok = r.results.filter((x) => x === '!').length;
      const recv = r.results.filter((x) => x !== '.').length;
      out.push('', `Ping statistics for ${ip}:`, `    Packets: Sent = ${count}, Received = ${recv}, Lost = ${count - recv} (${Math.round(((count - recv) / count) * 100)}% loss),`);
      if (ok) out.push('Approximate round trip times in milli-seconds:', '    Minimum = 0ms, Maximum = 1ms, Average = 0ms');
      if (!r.ok && r.reason) out.push('', `! PacketShala hint: ${r.reason}`);
      s.lastSim = { title: `ping ${ip} from ${d.name}`, steps: r.steps, ok: r.ok };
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
        s.lastSim = { title: `tracert ${host} from ${d.name} (IPv6)`, steps: r.steps, ok: r.reached };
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
      s.lastSim = { title: `tracert ${ip} from ${d.name}`, steps: r.steps, ok: r.reached };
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
    case 'nslookup': {
      const name = args[1];
      const srv = d.host?.dns;
      if (!name) return void out.push(`Default Server:  ${srv ?? 'UnKnown'}\nAddress:  ${srv ?? ''}`);
      if (!srv) return void out.push('*** Default servers are not available (no DNS server configured)');
      const r = dnsResolve(s.topo, d.id, name);
      s.lastSim = { title: `DNS query ${name}`, steps: r.steps, ok: r.ok };
      out.push(`Server:  ${srv}`, `Address:  ${srv}`, '');
      if (r.ok) out.push('Non-authoritative answer:', `Name:    ${name}`, `Address:  ${r.ip}`);
      else if ((r.reason || '').startsWith('Non-existent')) out.push(`*** ${srv} can't find ${name}: Non-existent domain`);
      else out.push('DNS request timed out.', '    timeout was 15000 ms.', `! PacketShala hint: ${r.reason}`);
      return;
    }
    case 'ssh': {
      const li = args.indexOf('-l');
      if (li < 0 || !args[li + 1] || !args[li + 2]) return void out.push('Usage: ssh -l <username> <ip-address>');
      s.openVty(args[li + 2], 'ssh', args[li + 1]);
      return;
    }
    case 'telnet': {
      if (!args[1]) return void out.push('Usage: telnet <ip-address>');
      s.openVty(args[1], 'telnet');
      return;
    }
    case 'ftp': {
      if (!args[1]) return void out.push('Usage: ftp <ip-address>');
      const r = appRequest(s.topo, d.id, args[1], 'tcp', 21, 'FTP');
      s.lastSim = { title: `FTP to ${args[1]}`, steps: r.steps, ok: r.ok };
      if (r.ok) out.push(`Trying to connect...${args[1]}`, `Connected to ${args[1]}`, '220- Welcome to PacketShala FTP (simulated)', 'FTP control connection works. File transfers are not simulated; use TFTP from a router (copy running-config tftp:).');
      else out.push(`Trying to connect...${args[1]}`, '%Error opening ftp://' + args[1] + ' (Timed out)', `! PacketShala hint: ${r.reason}`);
      return;
    }
    case 'exit':
      return;
    default:
      out.push(`Invalid Command. ("${args[0]}" is not recognized - type "help")`);
  }
}
