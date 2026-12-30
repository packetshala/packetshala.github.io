import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { COMMANDS } from '../cli/ios';
import { helpText, paramText } from '../cli/help';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { getState } from '../compute';
import { createDevice, emptyTopology, type DeviceTemplate } from '../devices';
import { appRequest, ping } from '../sim';
import { dhcpRenew, httpGet } from '../services';
import type { Device, Topology } from '../types';

const build = (spec: ScenarioSpec) => buildScenario(spec, { strict: true }).topo;
const at = (id: string, type: DeviceTemplate['type']) => ({ id, type, x: 0, y: 0 });
const open = (t: Topology, id: string, mode: 'user' | 'priv' | 'config' = 'priv') => {
  const s = new Session(t, id);
  s.mode = mode;
  const run = (...l: string[]) => l.map((x) => s.input(x).text).join('\n');
  return Object.assign(run, { s });
};
const one = (type: DeviceTemplate['type'], id: string, text = ''): Topology => {
  const t = emptyTopology();
  const d = createDevice(t, type, { id, name: id });
  t.devices[id] = d;
  if (text) applyConfig(t, id, text);
  return t;
};
// PC1 - SW1 - R1 - R2 - PC2
const line = (r1 = '', r2 = '', sw = '') =>
  build({
    devices: [at('R1', 'router'), at('R2', 'router'), at('SW1', 'switch'), at('PC1', 'pc'), at('PC2', 'pc')],
    links: [
      ['PC1', 'fa0', 'SW1', 'fa0/1'],
      ['SW1', 'g0/1', 'R1', 'g0/0'],
      ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
      ['PC2', 'fa0', 'R2', 'g0/0', 'copper-cross'],
    ],
    config: {
      R1: `interface g0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 10.0.0.1 255.255.255.252\n no shutdown\n${r1}`,
      R2: `interface g0/0\n ip address 192.168.2.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 10.0.0.2 255.255.255.252\n no shutdown\n${r2}`,
      SW1: sw,
    },
    hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.2.10', gw: '192.168.2.1' } },
  });
const statics = ['ip route 192.168.2.0 255.255.255.0 10.0.0.2', 'ip route 192.168.1.0 255.255.255.0 10.0.0.1'] as const;
const tail = (t: Topology, id: string, n = 6) => t.devices[id].runtime.log.slice(-n).join('\n');

describe('help', () => {
  it('every keyword and every parameter of every command has a text', () => {
    const miss: string[] = [];
    for (const c of COMMANDS)
      for (const m of c.modes) {
        let path = [m === 'user' || m === 'priv' ? '@exec' : `@${m}`];
        for (const t of c.toks) {
          if (t.t === 'kw') {
            for (const w of t.words) if (!helpText(path, w)) miss.push([...path, w].join(' '));
            path = [...path, t.words[0]];
          } else if (t.type !== 'if' && !paramText(path, t.name)) miss.push([...path, `<${t.name}>`].join(' '));
        }
      }
    expect([...new Set(miss)]).toEqual([]);
  });
  it('the same word means different things in different places', () => {
    const c = open(one('switch', 'SW1'), 'SW1');
    expect(c('show ?')).toMatch(/vlan\s+VTP VLAN status/);
    c('configure terminal');
    expect(c('?')).toMatch(/vlan\s+Vlan commands/);
    c('interface fa0/1');
    expect(c('switchport access ?')).toMatch(/vlan\s+Set VLAN when interface is in access mode/);
  });
  it('no command is declared twice', () => {
    const seen = new Set<string>();
    const twice: string[] = [];
    for (const c of COMMANDS) {
      const shape = c.pattern.replace(/<(\w+):\w+(:[^>]*)?>/g, (_m, t: string, r?: string) => `<${t}${r ?? ''}>`).replace(/\}:\w+/g, '}');
      for (const m of c.modes) for (const d of c.devs ?? ['router', 'switch', 'l3switch', 'firewall']) {
        const k = `${m}|${d}|${c.asa ? 'asa|' : ''}${shape}`;
        if (seen.has(k)) twice.push(k);
        seen.add(k);
      }
    }
    expect(twice).toEqual([]);
  });
});

describe('interface range', () => {
  it('every interface command reaches all interfaces of the range', () => {
    const val: Record<string, string> = { num: '5', word: 'abc', ip: '10.0.0.1', if: 'fa0/9', vlist: '10', mac: '0001.0002.0003' };
    const bad: string[] = [];
    for (const [type, range] of [['switch', 'fa0/1-3'], ['l3switch', 'g1/0/1-3'], ['router', 'g0/0-2']] as const)
      for (const c of COMMANDS) {
        if (!c.modes.includes('if') || (c.devs && !c.devs.includes(type))) continue;
        const l = c.toks.map((t) => (t.t === 'kw' ? t.words[t.words.length - 1] : t.min !== undefined ? String(t.min) : /mask/.test(t.name) ? '255.255.255.0' : (val[t.type] ?? 'x'))).join(' ');
        // one address cannot be on three interfaces
        if (/^(exit|end|do|no|shutdown|ip address|ipv6 address)\b/.test(l)) continue;
        const t = one(type, 'X');
        const run = open(t, 'X', 'config');
        run.s.quiet = true;
        const look = () => t.devices.X.interfaces.slice(0, 3).map((i) => JSON.stringify({ ...i, name: '', mac: '' }));
        run(`interface range ${range}`);
        const before = look();
        run(l);
        const changed = look().map((x, k) => x !== before[k]);
        if (new Set(changed).size > 1) bad.push(`${type}: ${l}`);
      }
    expect(bad).toEqual([]);
  });
});

describe('privilege levels, views, lines', () => {
  it('a level 5 user gets only the commands of that level', () => {
    const t = one('router', 'R1', 'privilege exec level 5 show running-config\nenable secret level 5 five555\nenable secret top123');
    const c = open(t, 'R1', 'user');
    c('enable 5', 'five555');
    expect(c('show privilege')).toMatch(/level is 5/);
    expect(c('show running-config')).toMatch(/hostname R1/);
    expect(c('configure terminal')).toMatch(/Invalid input|Unknown command/);
    c('disable');
    expect(c('show running-config')).toMatch(/Invalid input/);
  });
  it('"privilege level" on a line and "username ... privilege" decide the level after the login', () => {
    const t = line('username op privilege 7 secret Op12345\nline vty 0 4\n login local\n transport input telnet');
    const c = open(t, 'R2');
    c('telnet 10.0.0.1', 'op', 'Op12345');
    expect(c('show privilege')).toMatch(/level is 7/);
    const t2 = line('line vty 0 4\n no login\n privilege level 15');
    const c2 = open(t2, 'R2');
    c2('telnet 10.0.0.1');
    expect(c2.s.prompt()).toBe('R1#');
  });
  it('a parser view shows only its commands', () => {
    const t = one('router', 'R1', 'aaa new-model\nenable secret root12\nparser view OPS\n secret ops1234\n commands exec include show version\n commands exec include ping');
    const c = open(t, 'R1', 'user');
    c('enable view OPS', 'ops1234');
    expect(c('show version')).toMatch(/PacketShala IOS-style Software/);
    expect(c('show running-config')).toMatch(/Invalid input/);
    expect(c('?')).toMatch(/ping/);
    expect(c('?')).not.toMatch(/configure/);
  });
  it('several Telnet sessions: suspend, show sessions, resume, disconnect', () => {
    const t = line('line vty 0 4\n no login', 'line vty 0 4\n no login');
    const c = open(t, 'R1');
    c('telnet 10.0.0.2');
    expect(c.s.prompt()).toBe('R2>');
    expect(c.s.suspend()).toBe(true);
    expect(c.s.prompt()).toBe('R1#');
    expect(c('show sessions')).toMatch(/10\.0\.0\.2/);
    expect(open(t, 'R2')('show users')).toMatch(/vty 0/);
    c('resume 1');
    expect(c.s.prompt()).toBe('R2>');
    c.s.suspend();
    c('disconnect 1', '');
    expect(c('show sessions')).toMatch(/No connections open/);
  });
  it('all VTY lines in use: the next connection is refused', () => {
    const t = line('line vty 0 4\n no login');
    for (let n = 0; n < 5; n++) open(t, 'R2')('telnet 10.0.0.1');
    expect(open(t, 'R2')('telnet 10.0.0.1')).toMatch(/refused[\s\S]*all 5 VTY lines/);
    expect(open(t, 'SW1')('show running-config')).toMatch(/line vty 0 4[\s\S]*line vty 5 15/);
  });
});

describe('start of a device', () => {
  it('password recovery: ROMMON, confreg 0x2142, configuration kept', () => {
    const t = one('router', 'R1', 'enable secret lost1');
    open(t, 'R1')('write memory');
    const c = open(t, 'R1');
    c('reload', '');
    c.s.poll();
    while (c.s.booting && !/Break/.test(c.s.bootStep() ?? '')) void 0;
    c.s.interrupt();
    expect(c.s.prompt()).toMatch(/^rommon 1 >/);
    c('confreg 0x2142', 'reset');
    c.s.poll();
    while (c.s.booting) c.s.bootStep();
    c('no', '');
    c('enable');
    expect(c.s.prompt()).toBe('Router#');
    c('copy startup-config running-config', '');
    c('configure terminal', 'enable secret new1', 'config-register 0x2102', 'end', 'write memory');
    expect(t.devices.R1.startup?.ios.enableSecret).toBe('new1');
    expect(t.devices.R1.confReg).toBe(0x2102);
  });
  it('a new image: copy from TFTP, boot system, reload, new version', () => {
    const t = build({
      devices: [at('R1', 'router'), at('S1', 'server')],
      links: [['R1', 'g0/0', 'S1', 'fa0', 'copper-cross']],
      config: { R1: 'interface g0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown' },
      hosts: { S1: { ip: '10.0.0.9' } },
    });
    t.devices.S1.services!.tftp.enabled = true;
    const img = t.devices.S1.services!.tftp.files.find((f) => f.family === 'c2900')!;
    const c = open(t, 'R1');
    expect(c('copy tftp: flash:', '10.0.0.9', img.name, '')).toMatch(/bytes copied|OK/);
    c('configure terminal', `boot system flash:${img.name}`, 'end', 'write memory');
    expect(c('show version')).toMatch(/Version 15\.1/);
    c('reload', '');
    expect(open(t, 'R1')('show version')).toMatch(/Version 15\.7/);
  });
});

describe('interface and routing settings have their effect', () => {
  it('secondary address: hosts of the second subnet reach the router', () => {
    const t = line(`interface g0/0\n ip address 172.16.5.1 255.255.255.0 secondary\n${statics[0]}`, `${statics[1]}\nip route 172.16.5.0 255.255.255.0 10.0.0.1`);
    const pc = t.devices.PC1;
    pc.interfaces[0].ip = '172.16.5.10';
    pc.host!.gateway = '172.16.5.1';
    t.rev++;
    expect(ping(t, 'PC1', '192.168.2.10', 4).ok).toBe(true);
    expect(open(t, 'R1')('show ip route')).toMatch(/C\s+172\.16\.5\.0\/24 is directly connected/);
    expect(runningConfig(t.devices.R1)).toMatch(/ ip address 172\.16\.5\.1 255\.255\.255\.0 secondary\n ip address 192\.168\.1\.1/);
  });
  it('proxy ARP answers for a route with only an exit interface, "no ip proxy-arp" stops it', () => {
    const t = line('ip route 192.168.2.0 255.255.255.0 g0/1', statics[1]);
    expect(ping(t, 'PC1', '192.168.2.10', 4).ok).toBe(true);
    applyConfig(t, 'R2', 'interface g0/1\n no ip proxy-arp');
    t.devices.R1.runtime.arp = [];
    const r = ping(t, 'PC1', '192.168.2.10', 3);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/no ip proxy-arp/);
  });
  it('OSPF: a different MTU keeps the neighbours in EXSTART, mtu-ignore helps', () => {
    const o = 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0';
    const t = line(`${o}\ninterface g0/1\n ip mtu 1400`, o);
    expect(open(t, 'R1')('show ip ospf neighbor')).toMatch(/EXSTART/);
    expect(ping(t, 'PC1', '192.168.2.10', 3).ok).toBe(false);
    applyConfig(t, 'R1', 'interface g0/1\n ip ospf mtu-ignore');
    expect(open(t, 'R1')('show ip ospf neighbor')).toMatch(/FULL/);
    expect(ping(t, 'PC1', '192.168.2.10', 4).ok).toBe(true);
  });
  it('"ip ospf 1 area 0" on the interface, database in detail', () => {
    const i = 'router ospf 1\ninterface g0/0\n ip ospf 1 area 0\ninterface g0/1\n ip ospf 1 area 0';
    const t = line(i, i);
    expect(ping(t, 'PC1', '192.168.2.10', 4).ok).toBe(true);
    const c = open(t, 'R1');
    expect(c('show ip ospf database router')).toMatch(/LS Type: Router Links[\s\S]*Link connected to: a Transit Network/);
    expect(c('show ip ospf 1 0 neighbor detail')).toMatch(/In the area 0 via interface GigabitEthernet0\/1/);
    expect(c('show ip ospf 7')).toMatch(/No router process 7/);
    expect(runningConfig(t.devices.R1)).toMatch(/ ip ospf 1 area 0/);
  });
  it('static routes: tag, name, permanent, track', () => {
    const t = line(`track 1 interface g0/0 line-protocol\nip route 192.168.2.0 255.255.255.0 10.0.0.2 track 1 name TO-R2 tag 5\nip route 1.1.1.0 255.255.255.0 g0/2 permanent`);
    const c = open(t, 'R1');
    expect(c('show ip route static')).toMatch(/192\.168\.2\.0\/24 \[1\/0\] via 10\.0\.0\.2[\s\S]*|1\.1\.1\.0/);
    expect(c('show ip route static')).toMatch(/1\.1\.1\.0/);
    applyConfig(t, 'R1', 'interface g0/0\n shutdown');
    expect(c('show ip route static')).not.toMatch(/192\.168\.2\.0/);
    expect(runningConfig(t.devices.R1)).toMatch(/ip route 192\.168\.2\.0 255\.255\.255\.0 10\.0\.0\.2 tag 5 name TO-R2 track 1/);
  });
  it('ip default-network is the way to unknown networks', () => {
    const t = line('ip route 192.168.2.0 255.255.255.0 10.0.0.2\nip default-network 192.168.2.0', statics[1] + '\ninterface loopback 0\n ip address 8.8.8.8 255.255.255.255');
    const c = open(t, 'R1');
    expect(c('show ip route')).toMatch(/Gateway of last resort is 10\.0\.0\.2 to network 192\.168\.2\.0/);
    expect(c('show ip route')).toMatch(/S\*\s+192\.168\.2\.0\/24/);
    expect(ping(t, 'PC1', '8.8.8.8', 4).ok).toBe(true);
  });
  it('EIGRP: K values must fit, a stub router is no way through, auto-summary', () => {
    const e = (more = '') => `router eigrp 1\n network 10.0.0.0\n network 192.168.0.0 0.0.255.255\n no auto-summary\n${more}`;
    expect(open(line(e(' metric weights 0 1 1 1 0 0'), e()), 'R1')('show ip eigrp neighbors')).toMatch(/K-value mismatch/);
    const t = line(e(), `${e(' eigrp stub connected')}\nip route 5.5.5.0 255.255.255.0 null0\nrouter eigrp 1\n redistribute static metric 1000 10 255 1 1500`);
    expect(open(t, 'R1')('show ip route')).toMatch(/192\.168\.2\.0/);
    expect(open(t, 'R1')('show ip route')).not.toMatch(/5\.5\.5\.0/);
    const s = line(e() + '\ninterface loopback 1\n ip address 10.9.9.1 255.255.255.0', e(' auto-summary\n') + 'interface loopback 1\n ip address 172.16.1.1 255.255.255.0\nrouter eigrp 1\n network 172.16.0.0');
    expect(open(s, 'R1')('show ip route')).toMatch(/172\.16\.0\.0\/16 \[90/);
    expect(open(s, 'R2')('show ip route')).toMatch(/172\.16\.0\.0\/16 is a summary, .* Null0/);
    expect(open(s, 'R1')('show ip eigrp topology 172.16.0.0 255.255.0.0')).toMatch(/Hop count is 1/);
  });
  it('RIP: versions per interface', () => {
    const r = 'router rip\n version 2\n network 10.0.0.0\n network 192.168.1.0\n network 192.168.2.0\n no auto-summary';
    const t = line(`${r}\ninterface g0/1\n ip rip send version 1`, r);
    expect(open(t, 'R2')('show ip route rip')).not.toMatch(/192\.168\.1\.0/);
    applyConfig(t, 'R1', 'interface g0/1\n ip rip send version 1 2');
    expect(open(t, 'R2')('show ip route rip')).toMatch(/192\.168\.1\.0/);
  });
  it('"no ip unreachables", static ARP, unicast RPF', () => {
    const t = line(statics[0], statics[1]);
    expect(ping(t, 'PC1', '9.9.9.9', 2).results[1]).toBe('U');
    applyConfig(t, 'R1', 'interface g0/0\n no ip unreachables');
    expect(ping(t, 'PC1', '9.9.9.9', 2).results[1]).toBe('.');
    applyConfig(t, 'R1', 'arp 10.0.0.2 0001.1111.1111 arpa');
    expect(ping(t, 'PC1', '192.168.2.10', 2).reason).toMatch(/static ARP entry/);
    applyConfig(t, 'R1', 'no arp 10.0.0.2\ninterface g0/0\n ip verify unicast source reachable-via rx');
    expect(ping(t, 'PC1', '192.168.2.10', 3).ok).toBe(true);
    applyConfig(t, 'R1', 'ip route 192.168.1.10 255.255.255.255 10.0.0.2');
    expect(ping(t, 'PC1', '192.168.2.10', 2).reason).toMatch(/reverse path forwarding/);
  });
  it('serial: "no keepalive" on one end takes the other end down', () => {
    const t = build({ devices: [at('R1', 'router'), at('R2', 'router')], links: [['R1', 's0/1/0', 'R2', 's0/1/0', 'serial-dce']], config: { R1: 'interface s0/1/0\n no shutdown', R2: 'interface s0/1/0\n no keepalive\n no shutdown' } });
    expect(open(t, 'R1')('show ip interface brief')).toMatch(/Serial0\/1\/0\s+unassigned\s+YES unset\s+up\s+down/);
    expect(open(t, 'R2')('show ip interface brief')).toMatch(/Serial0\/1\/0\s+unassigned\s+YES unset\s+up\s+up/);
  });
});

describe('access lists', () => {
  it('codes, several ports, dscp, log', () => {
    const t = line(`${statics[0]}\naccess-list 101 deny icmp any any host-unreachable\naccess-list 101 permit tcp any any eq www 443\naccess-list 101 deny icmp any any echo log\naccess-list 101 permit ip any any\ninterface g0/0\n ip access-group 101 in`, statics[1]);
    expect(ping(t, 'PC1', '192.168.2.10', 2).ok).toBe(false);
    expect(tail(t, 'R1')).toMatch(/%SEC-6-IPACCESSLOGDP: list 101 denied icmp 192\.168\.1\.10 -> 192\.168\.2\.10 \(8\/0\), 1 packet/);
    expect(open(t, 'R1')('show access-lists 101')).toMatch(/20 permit tcp any any eq www 443\n\s+30 deny icmp any any echo log \(2 match/);
    expect(appRequest(t, 'PC1', '192.168.2.10', 'tcp', 80, 'HTTP').reason).not.toMatch(/ACL/);
  });
  it('"no permit ...", resequence, deleting one line of a numbered list deletes the list', () => {
    const t = one('router', 'R1', 'ip access-list extended A\n permit tcp any any eq 80\n deny ip any any\nip access-list resequence A 100 5\naccess-list 5 permit 1.1.1.1\naccess-list 5 permit 2.2.2.2');
    const c = open(t, 'R1');
    expect(c('show access-lists A')).toMatch(/100 permit tcp any any eq www\n\s+105 deny ip any any/);
    applyConfig(t, 'R1', 'ip access-list extended A\n no permit tcp any any eq www');
    expect(c('show access-lists A')).not.toMatch(/www/);
    applyConfig(t, 'R1', 'no access-list 5 permit 1.1.1.1');
    expect(c('show access-lists 5')).toBe('');
  });
});

describe('DHCP', () => {
  const lan = (r1: string) =>
    build({ devices: [at('R1', 'router'), at('SW1', 'switch'), at('PC1', 'pc'), at('PC2', 'pc'), at('PC3', 'pc')], links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['PC1', 'fa0', 'SW1', 'fa0/1'], ['PC2', 'fa0', 'SW1', 'fa0/2'], ['PC3', 'fa0', 'SW1', 'fa0/3']], config: { R1: `interface g0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown\n${r1}` }, hosts: { PC1: { dhcp: true }, PC2: { dhcp: true }, PC3: { ip: '192.168.1.2' } } });
  const pool = 'ip dhcp pool LAN\n network 192.168.1.0 255.255.255.0\n default-router 192.168.1.1\n dns-server 8.8.8.8 1.1.1.1\n domain-name lab.local\n lease 0 12';
  it('conflict, reservation, two DNS servers, lease, statistics', () => {
    const t = lan(pool);
    const id = `01${t.devices.PC2.interfaces[0].mac.replace(/\./g, '')}`.match(/.{1,4}/g)!.join('.');
    applyConfig(t, 'R1', `ip dhcp pool PC2\n host 192.168.1.77 255.255.255.0\n client-identifier ${id}`);
    dhcpRenew(t, 'PC1');
    expect(t.devices.PC1.interfaces[0].ip).toBe('192.168.1.3'); // .1 is the router, .2 is in use
    dhcpRenew(t, 'PC2');
    expect(t.devices.PC2.interfaces[0].ip).toBe('192.168.1.77');
    expect(t.devices.PC2.host).toMatchObject({ gateway: '192.168.1.1', dns: '8.8.8.8', dnsMore: ['1.1.1.1'] });
    const c = open(t, 'R1');
    expect(c('show ip dhcp conflict')).toMatch(/192\.168\.1\.2\s+Ping/);
    expect(c('show ip dhcp binding')).toMatch(/192\.168\.1\.3 .*Mar 01 1993 12:00 PM\s+Automatic[\s\S]*192\.168\.1\.77 .*Infinite\s+Manual/);
    expect(c('show ip dhcp server statistics')).toMatch(/DHCPACK\s+[1-9]/);
    const pc = open(t, 'PC1', 'user');
    expect(pc('ipconfig /all')).toMatch(/DNS Suffix {2}\. : lab\.local[\s\S]*Lease Expires[\s\S]*DHCP Server[ .]+: 192\.168\.1\.1[\s\S]*8\.8\.8\.8\s+1\.1\.1\.1/);
  });
  it('"no service dhcp" switches the server off, "clear ip dhcp binding"', () => {
    const t = lan(`${pool}\nno service dhcp`);
    expect(dhcpRenew(t, 'PC1').ok).toBe(false);
    applyConfig(t, 'R1', 'service dhcp');
    expect(dhcpRenew(t, 'PC1').ok).toBe(true);
    open(t, 'R1')('clear ip dhcp binding *');
    expect(t.devices.R1.runtime.leases).toEqual([]);
  });
});

describe('switch', () => {
  const two = (sw: string) => build({ devices: [at('SW1', 'switch'), at('PC1', 'pc'), at('PC2', 'pc')], links: [['PC1', 'fa0', 'SW1', 'fa0/1'], ['PC2', 'fa0', 'SW1', 'fa0/2']], config: { SW1: sw }, hosts: { PC1: { ip: '10.0.0.1' }, PC2: { ip: '10.0.0.2' } } });
  it('protected ports do not reach each other', () => {
    const t = two('interface range fa0/1-2\n switchport protected');
    expect(ping(t, 'PC1', '10.0.0.2', 2).reason).toMatch(/protected ports/);
    applyConfig(t, 'SW1', 'interface fa0/2\n no switchport protected');
    expect(ping(t, 'PC1', '10.0.0.2', 2).ok).toBe(true);
  });
  it('static MAC entries: wrong port and drop; filters of the table', () => {
    const t = two('');
    const mac = t.devices.PC2.interfaces[0].mac;
    ping(t, 'PC1', '10.0.0.2', 2);
    const c = open(t, 'SW1');
    expect(c('show mac address-table interface fa0/2')).toMatch(new RegExp(`${mac}\\s+DYNAMIC\\s+Fa0/2`));
    expect(c('show mac address-table interface fa0/2')).not.toMatch(/Fa0\/1/);
    applyConfig(t, 'SW1', `mac address-table static ${mac} vlan 1 interface fa0/9`);
    expect(ping(t, 'PC1', '10.0.0.2', 2).reason).toMatch(/static MAC entry/);
    applyConfig(t, 'SW1', `no mac address-table static ${mac} vlan 1 interface fa0/9\nmac address-table static ${mac} vlan 1 drop`);
    expect(ping(t, 'PC1', '10.0.0.2', 2).ok).toBe(false);
  });
  it('ARP inspection with an ARP access list and a static binding', () => {
    const t = two('ip arp inspection vlan 1');
    expect(ping(t, 'PC1', '10.0.0.2', 2).ok).toBe(false);
    const [a, b] = [t.devices.PC1.interfaces[0].mac, t.devices.PC2.interfaces[0].mac];
    applyConfig(t, 'SW1', `arp access-list ALLOW\n permit ip host 10.0.0.1 mac host ${a}\nip arp inspection filter ALLOW vlan 1\nip source binding ${b} vlan 1 10.0.0.2 interface fa0/2`);
    expect(ping(t, 'PC1', '10.0.0.2', 2).ok).toBe(true);
    expect(open(t, 'SW1')('show ip arp inspection')).toMatch(/1\s+Enabled\s+Active\s+ALLOW/);
  });
  it('spanning tree: cost per VLAN moves the root port, timers of the root', () => {
    const t = build({ devices: [at('SW1', 'switch'), at('SW2', 'switch')], links: [['SW1', 'fa0/1', 'SW2', 'fa0/1', 'copper-cross'], ['SW1', 'fa0/2', 'SW2', 'fa0/2', 'copper-cross']], config: { SW1: 'spanning-tree vlan 1 priority 4096\nspanning-tree vlan 1 forward-time 10' } });
    const c = open(t, 'SW2');
    expect(c('show spanning-tree root')).toMatch(/VLAN0001\s+4097.*\s19\s+2\s+20\s+10\s+Fa0\/1/);
    applyConfig(t, 'SW2', 'interface fa0/2\n spanning-tree vlan 1 cost 5');
    expect(c('show spanning-tree root')).toMatch(/ 5\s+2\s+20\s+10\s+Fa0\/2/);
    expect(c('show spanning-tree blockedports')).toMatch(/VLAN0001\s+Fa0\/1/);
    expect(c('show spanning-tree interface fa0/1 detail')).toMatch(/is alternate blocking/);
  });
  it('global PortFast and BPDU guard', () => {
    const t = two('spanning-tree portfast default\nspanning-tree portfast bpduguard default');
    expect(open(t, 'SW1')('show spanning-tree interface fa0/1')).toMatch(/P2p Edge/);
    const s = build({ devices: [at('SW1', 'switch'), at('SW2', 'switch')], links: [['SW1', 'fa0/1', 'SW2', 'fa0/1', 'copper-cross']], config: { SW1: 'spanning-tree portfast default\nspanning-tree portfast bpduguard default\ninterface fa0/1\n switchport mode access' } });
    expect(getState(s).up.get('SW1|FastEthernet0/1')?.err).toBe('err-disabled');
  });
  it('vlan database, sub-interfaces under their port', () => {
    const t = one('switch', 'SW1');
    const c = open(t, 'SW1');
    c('vlan database');
    expect(c('vlan 30 name OLD')).toMatch(/VLAN 30 added:\n\s+Name: OLD/);
    c('exit');
    expect(c('show vlan name OLD')).toMatch(/30\s+OLD\s+active/);
    const r = one('router', 'R1', 'interface g0/1.20\n encapsulation dot1Q 20\ninterface g0/1.10\n encapsulation dot1Q 10\ninterface loopback 0');
    const names = open(r, 'R1')('show ip interface brief').split('\n').map((l) => l.split(' ')[0]);
    expect(names.indexOf('GigabitEthernet0/1.10')).toBe(names.indexOf('GigabitEthernet0/1') + 1);
    expect(names.indexOf('GigabitEthernet0/1.20')).toBe(names.indexOf('GigabitEthernet0/1') + 2);
  });
});

describe('debug and messages', () => {
  it('debug ip icmp, ip packet, arp, ip nat', () => {
    const t = line(`${statics[0]}\naccess-list 1 permit any\nip nat inside source list 1 interface g0/1 overload\ninterface g0/0\n ip nat inside\ninterface g0/1\n ip nat outside`);
    const c = open(t, 'R1');
    expect(c('debug ip icmp')).toBe('ICMP packet debugging is on');
    c('debug ip packet', 'debug arp', 'debug ip nat');
    ping(t, 'PC1', '192.168.1.1', 2);
    ping(t, 'PC1', '192.168.2.10', 2);
    const log = t.devices.R1.runtime.log.join('\n');
    expect(log).toMatch(/ICMP: echo reply sent, src 192\.168\.1\.1, dst 192\.168\.1\.10/);
    expect(log).toMatch(/IP: s=192\.168\.1\.10 \(GigabitEthernet0\/0\), d=192\.168\.1\.1 \(GigabitEthernet0\/0\), len 100, rcvd 3/);
    expect(log).toMatch(/IP ARP: sent req src 10\.0\.0\.1/);
    expect(log).toMatch(/NAT: s=192\.168\.1\.10->10\.0\.0\.1, d=192\.168\.2\.10 \[1\]/);
    expect(c('undebug all')).toMatch(/turned off/);
    expect(t.devices.R1.runtime.dbg).toBeUndefined();
  });
  it('the console prints link messages, terminal monitor brings them to a VTY line', () => {
    const t = line('line vty 0 4\n no login');
    const c = open(t, 'R1', 'config');
    c('interface g0/1');
    expect(c('shutdown')).toMatch(/%LINK-5-CHANGED: Interface GigabitEthernet0\/1, changed state to administratively down\n%LINEPROTO-5-UPDOWN/);
    const v = open(t, 'PC1', 'user');
    v('telnet 192.168.1.1');
    c('no shutdown');
    expect(v.s.poll()).toBe('');
    applyConfig(t, 'R1', 'enable secret x');
    v('enable', 'x', 'terminal monitor');
    expect(c('shutdown')).toMatch(/LINK/);
    expect(v.s.poll()).toMatch(/%LINK-5-CHANGED/);
  });
  it('debug ip routing and ospf adjacency', () => {
    const o = 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0';
    const t = line(o, o);
    const c = open(t, 'R1');
    c('debug ip routing', 'debug ip ospf adj');
    c('configure terminal', 'interface g0/1');
    expect(c('shutdown')).toMatch(/RT: del 192\.168\.2\.0\/24 via 10\.0\.0\.2, ospf metric \[110\/2\]/);
    expect(c('no shutdown')).toMatch(/OSPF-1 ADJ {3}Gi0\/1: Synchronized with 192\.168\.2\.1, state FULL/);
  });
});

describe('other services', () => {
  it('CDP and LLDP name the hardware of the neighbour', () => {
    const t = line('lldp run', 'lldp run');
    const c = open(t, 'R1');
    expect(c('show cdp neighbors')).toMatch(/SW1\s+Gig 0\/0\s+\d+\s+S\s+2960\s+Gig 0\/1[\s\S]*R2\s+Gig 0\/1\s+\d+\s+R\s+C2900/);
    expect(c('show cdp entry R2')).toMatch(/IP address: 10\.0\.0\.2\nPlatform: cisco .*2911.*Capabilities: Router/);
    expect(c('show lldp neighbors detail')).toMatch(/System Name: R2/);
    applyConfig(t, 'R2', 'interface g0/1\n no lldp transmit');
    expect(c('show lldp neighbors')).toMatch(/Total entries displayed: 0/);
  });
  it('web page of a router: login with the enable secret', () => {
    const t = line('ip http server\nenable secret web12');
    expect(httpGet(t, 'PC1', 'http://192.168.1.1').body).toMatch(/401 Unauthorized/);
    expect(httpGet(t, 'PC1', 'http://x:web12@192.168.1.1/').body).toMatch(/GigabitEthernet0\/1<\/td><td>10\.0\.0\.1/);
    applyConfig(t, 'R1', 'no ip http server');
    expect(httpGet(t, 'PC1', 'http://192.168.1.1').ok).toBe(false);
  });
  it('AAA: a user is locked after wrong passwords, clear unlocks', () => {
    const t = line('aaa new-model\naaa local authentication attempts max-fail 2\nusername bob secret Right1\nline vty 0 4\n transport input telnet');
    const c = open(t, 'R2');
    c('telnet 10.0.0.1', 'bob', 'no', 'bob', 'no');
    expect(c('bob', 'Right1')).toMatch(/locked/);
    const r = open(t, 'R1');
    expect(r('show aaa local user lockout')).toMatch(/bob/);
    r('clear aaa local user lockout username bob');
    const c2 = open(t, 'R2');
    c2('telnet 10.0.0.1', 'bob', 'Right1');
    expect(c2.s.prompt()).toBe('R1>');
  });
  it('PPP CHAP with a RADIUS list', () => {
    const t = build({
      devices: [at('R1', 'router'), at('R2', 'router'), at('S1', 'server')],
      links: [['R1', 's0/1/0', 'R2', 's0/1/0', 'serial-dce'], ['R1', 'g0/0', 'S1', 'fa0', 'copper-cross']],
      config: {
        R1: 'interface g0/0\n ip address 10.9.0.1 255.255.255.0\n no shutdown\naaa new-model\naaa authentication ppp default group radius\nradius server S\n address ipv4 10.9.0.9 auth-port 1645 acct-port 1646\n key k1\ninterface s0/1/0\n encapsulation ppp\n ppp authentication chap\n no shutdown',
        R2: 'username R1 password pw1\ninterface s0/1/0\n encapsulation ppp\n no shutdown',
      },
      hosts: { S1: { ip: '10.9.0.9' } },
    });
    const up = () => getState(t).up.get('R1|Serial0/1/0')?.proto;
    expect(up()).toBe(false);
    t.devices.S1.services!.aaa = { enabled: true, clients: [{ name: 'R1', ip: '10.9.0.1', key: 'k1', type: 'radius' }], users: [{ name: 'R2', password: 'pw1' }] };
    t.rev++;
    expect(up()).toBe(true);
  });
  it('NAT pool must fit into its mask; radius-server line of a running-config; DHCP client identifier', () => {
    const t = one('router', 'R1');
    const c = open(t, 'R1', 'config');
    expect(c('ip nat pool P 200.1.1.250 200.1.2.5 netmask 255.255.255.0')).toMatch(/too small; should be at least 255\.255\.252\.0/);
    expect(c('radius-server host 10.0.0.5 auth-port 1645 acct-port 1646 key 7 0822455D0A16')).toBe('');
    expect(t.devices.R1.ios!.aaa!.servers[0]).toMatchObject({ ip: '10.0.0.5', port: 1645, key: 'cisco' });
  });
});

describe('running-config', () => {
  const strip = (d: Device) => runningConfig(d).split('\n').filter((l) => !/^(Building|Current)|^$/.test(l));
  const again = (type: DeviceTemplate['type'], text: string) => {
    const a = strip(one(type, 'X1', text).devices.X1);
    const b = strip(one(type, 'X1', a.join('\n')).devices.X1);
    expect(b).toEqual(a);
    return a.join('\n');
  };
  it('pasted into a new router it gives the same configuration', () => {
    const c = again('router', `service timestamps log datetime msec\nclock timezone IST 5 30\nenable secret level 5 abc\naaa new-model\naaa authentication login default local\nip dhcp pool A\n network 10.0.0.0 255.255.255.0\n dns-server 1.1.1.1 8.8.8.8\n lease 1 2 3\ninterface g0/0\n ip address 10.0.0.1 255.255.255.0\n ip address 10.0.1.1 255.255.255.0 secondary\n mtu 1400\n no ip redirects\n ip hello-interval eigrp 1 3\nrouter ospf 1\n no log-adjacency-changes\n timers throttle spf 1 2 3\nrouter eigrp 1\n eigrp stub connected\n metric weights 0 1 1 1 0 0\nrouter rip\n timers basic 10 60 60 80\nip route 1.0.0.0 255.0.0.0 null0 name X permanent\narp 10.0.0.9 0001.0001.0001 arpa\nalias exec c configure terminal\nbanner motd #\nLine 1\nLine 2\n#\nline vty 0 1\n transport input ssh\nline vty 2 4\n privilege level 5\nsnmp-server community pub ro`);
    expect(c).toMatch(/banner motd \^CLine 1\nLine 2\^C/);
    expect(c).toMatch(/line vty 0 1\n[\s\S]*line vty 2 4\n/);
  });
  it('and into a new switch', () => {
    again('switch', `vtp mode transparent\nvlan 10\n name A\nip dhcp snooping\nip dhcp snooping vlan 10\narp access-list L\n permit ip any mac any\nip arp inspection filter L vlan 10\nspanning-tree portfast default\nspanning-tree vlan 10 max-age 30\nmac address-table aging-time 100\ninterface fa0/1\n switchport mode access\n switchport port-security\n switchport port-security aging time 5\n switchport protected\n spanning-tree vlan 10 cost 7\n mls qos trust dscp\n ip verify source\n udld port aggressive`);
  });
});
