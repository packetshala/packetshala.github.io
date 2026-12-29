import { describe, expect, it } from 'vitest';
import { buildScenario, applyConfig, type ScenarioSpec } from '../scenario';
import { getState } from '../compute';
import { ping } from '../sim';
import { dhcpRenew, dnsResolve } from '../services';
import { getState6 } from '../compute6';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { md5crypt, pwOk } from '../md5crypt';
import type { Topology } from '../types';

const build = (spec: ScenarioSpec) => buildScenario(spec, { strict: true }).topo;
const at = (id: string, type: 'router' | 'switch' | 'l3switch' | 'pc' | 'server' | 'laptop' | 'ap') => ({ id, type, x: 0, y: 0 });
const cli = (t: Topology, id: string, mode: 'priv' | 'user' | 'config' = 'priv') => {
  const s = new Session(t, id);
  s.mode = mode;
  return (...lines: string[]) => lines.map((l) => s.input(l).text).join('\n');
};

// PC1 - SW1 - R1 / R2 - SW2 - Server1 (two gateways on both LANs)
function twoGateways(r1: string, r2: string) {
  return build({
    devices: [at('R1', 'router'), at('R2', 'router'), at('SW1', 'switch'), at('SW2', 'switch'), at('PC1', 'pc'), at('S1', 'server')],
    links: [
      ['R1', 'g0/0', 'SW1', 'g0/1'],
      ['R2', 'g0/0', 'SW1', 'g0/2'],
      ['R1', 'g0/1', 'SW2', 'g0/1'],
      ['R2', 'g0/1', 'SW2', 'g0/2'],
      ['PC1', 'fa0', 'SW1', 'fa0/1'],
      ['S1', 'fa0', 'SW2', 'fa0/1'],
    ],
    config: {
      R1: `interface g0/1\n ip address 10.0.0.2 255.255.255.0\n no shutdown\ninterface g0/0\n ip address 192.168.1.2 255.255.255.0\n no shutdown\n${r1}`,
      R2: `interface g0/1\n ip address 10.0.0.3 255.255.255.0\n no shutdown\ninterface g0/0\n ip address 192.168.1.3 255.255.255.0\n no shutdown\n${r2}`,
    },
    hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, S1: { ip: '10.0.0.10', gw: '10.0.0.2' } },
  });
}

describe('VRRP and HSRP tracking', () => {
  it('VRRP: the best priority is master, the backup takes over, preempt is on by default', () => {
    const t = twoGateways(' vrrp 1 ip 192.168.1.1\n vrrp 1 priority 120', ' vrrp 1 ip 192.168.1.1');
    expect(cli(t, 'R1')('show vrrp brief')).toMatch(/Gi0\/0\s+1\s+120\s+3531\s+Y\s+Master\s+192\.168\.1\.2\s+192\.168\.1\.1/);
    expect(cli(t, 'R2')('show vrrp brief')).toMatch(/Gi0\/0\s+1\s+100\s+3609\s+Y\s+Backup\s+192\.168\.1\.2\s+192\.168\.1\.1/);
    expect(cli(t, 'R1')('show vrrp')).toMatch(/State is Master[\s\S]*Virtual MAC address is 0000\.5e00\.0101[\s\S]*Priority is 120/);
    expect(ping(t, 'PC1', '192.168.1.1', 3).ok).toBe(true);
    expect(t.devices.PC1.runtime.arp.find((a) => a.ip === '192.168.1.1')?.mac).toBe('0000.5e00.0101');
    applyConfig(t, 'R1', 'interface g0/0\n shutdown');
    expect(cli(t, 'R2')('show vrrp brief')).toMatch(/Master/);
    expect(ping(t, 'PC1', '192.168.1.1', 3).ok).toBe(true);
    expect(runningConfig(t.devices.R1)).toMatch(/ vrrp 1 ip 192\.168\.1\.1\n vrrp 1 priority 120/);
  });
  it('VRRP: the router that owns the virtual address has priority 255', () => {
    const t = twoGateways(' vrrp 5 ip 192.168.1.2', ' vrrp 5 ip 192.168.1.2\n vrrp 5 priority 200');
    expect(cli(t, 'R1')('show vrrp brief')).toMatch(/255\s+3004\s+Y\s+Y\s+Master/);
    expect(cli(t, 'R2')('show vrrp brief')).toMatch(/Backup/);
  });
  it('HSRP tracking needs preempt on the other router', () => {
    const r1 = ' standby 1 ip 192.168.1.1\n standby 1 priority 110\n standby 1 preempt\n standby 1 track g0/1 20';
    const t = twoGateways(r1, ' standby 1 ip 192.168.1.1');
    expect(cli(t, 'R1')('show standby')).toMatch(/State is Active[\s\S]*Priority 110 \(configured 110\)[\s\S]*Track interface GigabitEthernet0\/1 state Up decrement 20/);
    applyConfig(t, 'R1', 'interface g0/1\n shutdown');
    // priority is 90 now, but R2 has no "preempt": R1 stays active
    expect(cli(t, 'R1')('show standby brief')).toMatch(/Gi0\/0\s+1\s+90\s+P Active\s+local/);
    applyConfig(t, 'R2', 'interface g0/0\n standby 1 preempt');
    expect(cli(t, 'R1')('show standby brief')).toMatch(/Standby\s+192\.168\.1\.3\s+local/);
    expect(cli(t, 'R2')('show standby brief')).toMatch(/Active\s+local/);
    applyConfig(t, 'R1', 'interface g0/1\n no shutdown');
    expect(cli(t, 'R1')('show standby brief')).toMatch(/Active\s+local/);
  });
  it('object tracking, and a wrong version or key makes both routers active', () => {
    const t = twoGateways('exit\n track 5 interface g0/1 line-protocol\n interface g0/0\n standby version 2\n standby 1 ip 192.168.1.1\n standby 1 track 5 decrement 30', ' standby version 2\n standby 1 ip 192.168.1.1\n standby 1 preempt');
    expect(cli(t, 'R1')('show track')).toMatch(/Track 5[\s\S]*Line protocol is Up[\s\S]*HSRP GigabitEthernet0\/0 1/);
    expect(cli(t, 'R2')('show standby')).toMatch(/0000\.0c9f\.f001/);
    applyConfig(t, 'R2', 'interface g0/0\n standby 1 authentication md5 key-string Wrong');
    expect(cli(t, 'R1')('show standby brief')).toMatch(/Active\s+local/);
    expect(cli(t, 'R2')('show standby brief')).toMatch(/Active\s+local/);
  });
});

// R1 - SW1 - AAA server, admin PC
function aaaNet(r1 = '', type: 'radius' | 'tacacs+' = 'radius') {
  return build({
    devices: [at('R1', 'router'), at('SW1', 'switch'), at('PC1', 'pc'), at('S1', 'server')],
    links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['PC1', 'fa0', 'SW1', 'fa0/1'], ['S1', 'fa0', 'SW1', 'fa0/2']],
    config: { R1: `interface g0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown\nexit\nusername local1 secret Local123\nenable secret class\n${r1}` },
    hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, S1: { ip: '192.168.1.20', gw: '192.168.1.1' } },
    servers: { S1: { aaa: { enabled: true, clients: [{ name: 'R1', ip: '192.168.1.1', key: 'Key123', type }], users: [{ name: 'neha', password: 'Pass123' }] } } },
  });
}
const RADIUS = 'aaa new-model\nradius server S1\n address ipv4 192.168.1.20 auth-port 1812 acct-port 1813\n key Key123\nexit\naaa authentication login default group radius local';
const telnet = (t: Topology, user: string, pw: string) => {
  const s = new Session(t, 'PC1');
  s.input('telnet 192.168.1.1');
  if (!s.pending.length) return { in: !!s.remote, text: '', prompt: '' };
  s.input(user);
  const text = s.input(pw).text;
  return { in: !!s.remote, text, prompt: s.prompt() };
};

describe('AAA with RADIUS and TACACS+', () => {
  it('RADIUS user gets in, a wrong password is final, no answer falls back to local', () => {
    const t = aaaNet(RADIUS);
    applyConfig(t, 'R1', 'line vty 0 4\n transport input telnet');
    expect(telnet(t, 'neha', 'Pass123')).toMatchObject({ in: true, prompt: 'R1>' });
    expect(telnet(t, 'neha', 'nope').in).toBe(false);
    // the server answers "unknown user" = reject, the local user must not work
    expect(telnet(t, 'local1', 'Local123').in).toBe(false);
    t.devices.S1.services!.aaa!.enabled = false;
    t.rev++;
    expect(telnet(t, 'neha', 'Pass123').in).toBe(false);
    expect(telnet(t, 'local1', 'Local123').in).toBe(true);
    expect(cli(t, 'R1')('show aaa servers')).toMatch(/RADIUS: id 1, priority 1, host 192\.168\.1\.20, auth-port 1812[\s\S]*accept 1, reject 2/);
  });
  it('a wrong key or an unknown client address gives no answer', () => {
    const t = aaaNet(RADIUS.replace('Key123', 'Other'));
    const s = cli(t, 'R1');
    expect(s('test aaa group radius neha Pass123 legacy')).toMatch(/No authoritative response from any server\.[\s\S]*shared key/);
    applyConfig(t, 'R1', 'radius server S1\n key Key123');
    expect(s('test aaa group radius neha Pass123 legacy')).toMatch(/User was successfully authenticated/);
    expect(s('test aaa group radius neha x legacy')).toMatch(/rejected by server/);
    t.devices.S1.services!.aaa!.clients[0].ip = '192.168.1.99';
    expect(s('test aaa group radius neha Pass123 legacy')).toMatch(/no RADIUS client with the address 192\.168\.1\.1/);
    expect(t.devices.S1.services!.aaa!.log!.join('\n')).toMatch(/ACCEPT user "neha"[\s\S]*REJECT[\s\S]*not in the client list/);
  });
  it('TACACS+ with a server group and a named list on the console', () => {
    const t = aaaNet('aaa new-model\ntacacs server T1\n address ipv4 192.168.1.20\n key Key123\nexit\naaa group server tacacs+ ADMINS\n server name T1\nexit\naaa authentication login CON group ADMINS enable\nline console 0\n login authentication CON', 'tacacs+');
    const s = new Session(t, 'R1');
    s.start();
    expect(s.promptPreamble() + s.prompt()).toMatch(/User Access Verification[\s\S]*Username:/);
    s.input('neha');
    s.input('Pass123');
    expect(s.pending.length).toBe(0);
    expect(s.prompt()).toBe('R1>');
    const rc = runningConfig(t.devices.R1);
    expect(rc).toMatch(/aaa new-model\naaa group server tacacs\+ ADMINS\n server name T1\n!\naaa authentication login CON group ADMINS enable/);
    expect(rc).toMatch(/tacacs server T1\n address ipv4 192\.168\.1\.20\n key Key123/);
    expect(rc).toMatch(/line con 0\n login authentication CON/);
  });
  it('aaa new-model alone: VTY uses local users; privilege 15 needs exec authorization', () => {
    const t = aaaNet('username boss privilege 15 secret Boss123\naaa new-model');
    applyConfig(t, 'R1', 'line vty 0 4\n transport input telnet');
    expect(telnet(t, 'boss', 'Boss123')).toMatchObject({ in: true, prompt: 'R1>' });
    applyConfig(t, 'R1', 'aaa authorization exec default local');
    expect(telnet(t, 'boss', 'Boss123')).toMatchObject({ in: true, prompt: 'R1#' });
  });
  it('commands need aaa new-model; bad method lists are refused; the mode prompts are right', () => {
    const t = aaaNet();
    const s = new Session(t, 'R1');
    s.mode = 'config';
    expect(s.input('aaa authentication login default group radius local').text).toMatch(/AAA is off/);
    s.input('aaa new-model');
    expect(s.input('aaa authentication login default foo').text).toMatch(/Invalid method list/);
    s.input('radius server X');
    expect(s.prompt()).toBe('R1(config-radius-server)#');
    s.input('tacacs server X');
    expect(s.prompt()).toBe('R1(config-server-tacacs)#');
    s.input('aaa group server radius G');
    expect(s.prompt()).toBe('R1(config-sg-radius)#');
    s.input('exit');
    expect(s.prompt()).toBe('R1(config)#');
  });
});

describe('speed, duplex and cables', () => {
  const two = () =>
    build({
      devices: [at('SW1', 'switch'), at('SW2', 'switch'), at('PC1', 'pc'), at('PC2', 'pc')],
      links: [['SW1', 'fa0/24', 'SW2', 'fa0/24', 'copper-cross'], ['PC1', 'fa0', 'SW1', 'fa0/1'], ['PC2', 'fa0', 'SW2', 'fa0/1']],
      hosts: { PC1: { ip: '10.0.0.1' }, PC2: { ip: '10.0.0.2' } },
    });
  it('different fixed speeds: the link is down', () => {
    const t = two();
    applyConfig(t, 'SW1', 'interface fa0/24\n speed 10');
    expect(getState(t).up.get('SW1|FastEthernet0/24')?.line).toBe(true); // the other side is auto and follows
    expect(cli(t, 'SW2')('show interfaces status')).toMatch(/Fa0\/24.*connected.*a-full\s+a-10 /);
    const s = cli(t, 'SW2', 'config');
    expect(s('interface fa0/24', 'speed 100')).toMatch(/changed state to down[\s\S]*speed mismatch: SW1 Fa0\/24 is set to 10 Mb\/s, SW2 Fa0\/24 to 100 Mb\/s|speed mismatch/);
    expect(ping(t, 'PC1', '10.0.0.2', 3).ok).toBe(false);
  });
  it('speed + duplex fixed on one side only: duplex mismatch, CDP message, errors and lost pings', () => {
    const t = two();
    const s = cli(t, 'SW1', 'config');
    const text = s('interface fa0/24', 'speed 100', 'duplex full');
    expect(text).toMatch(/%CDP-4-DUPLEX_MISMATCH: duplex mismatch discovered on FastEthernet0\/24 \(not half duplex\), with SW2 FastEthernet0\/24 \(half duplex\)/);
    expect(cli(t, 'SW2')('show interfaces status')).toMatch(/Fa0\/24.*a-half\s+a-100/);
    const r = ping(t, 'PC1', '10.0.0.2', 20);
    expect(r.ok).toBe(true);
    expect(r.results.filter((x) => x === '.').length).toBeGreaterThan(1);
    expect(cli(t, 'SW2')('show interfaces fa0/24')).toMatch(/Half-duplex, 100Mb\/s[\s\S]*[1-9]\d* late collision/);
    expect(cli(t, 'SW1')('show interfaces fa0/24')).toMatch(/Full-duplex, 100Mb\/s[\s\S]*[1-9]\d* CRC/);
    applyConfig(t, 'SW2', 'interface fa0/24\n speed 100\n duplex full');
    expect(ping(t, 'PC1', '10.0.0.2', 20).results.filter((x) => x === '.').length).toBeLessThan(2);
  });
  it('a long, damaged or broken cable; TDR finds the place', () => {
    const t = two();
    const l = t.links[0];
    l.len = 200;
    t.rev++;
    expect(getState(t).up.get('SW1|FastEthernet0/24')).toMatchObject({ line: false });
    expect(getState(t).up.get('SW1|FastEthernet0/24')?.why).toMatch(/200 m long/);
    l.len = 120;
    t.rev++;
    expect(ping(t, 'PC1', '10.0.0.2', 20).lossy).toBe(true);
    l.len = 50;
    l.fault = 'broken';
    t.rev++;
    expect(ping(t, 'PC1', '10.0.0.2', 3).ok).toBe(false);
    expect(cli(t, 'SW1')('test cable-diagnostics tdr interface fa0/24', 'show cable-diagnostics tdr interface fa0/24')).toMatch(/Pair A\s+30\s+\+\/- 1\s+meters\s+N\/A\s+Open/);
  });
  it('clear counters asks and resets', () => {
    const t = two();
    ping(t, 'PC1', '10.0.0.2', 3);
    const s = cli(t, 'SW1');
    expect(s('show interfaces fa0/24')).toMatch(/[1-9]\d* packets input/);
    s('clear counters', '');
    expect(s('show interfaces fa0/24')).toMatch(/ 0 packets input/);
  });
});

describe('layer 2 security and PoE', () => {
  it('RA guard stops a rogue router', () => {
    const t = build({
      devices: [at('R1', 'router'), at('BAD', 'router'), at('SW1', 'switch'), at('PC1', 'pc')],
      links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['BAD', 'g0/0', 'SW1', 'fa0/5'], ['PC1', 'fa0', 'SW1', 'fa0/1']],
      config: {
        BAD: 'ipv6 unicast-routing\ninterface g0/0\n ipv6 address 2001:db8:bad::1/64\n no shutdown',
      },
      hosts: { PC1: { ipv6: 'auto' } },
    });
    const has = (p: string) => (getState6(t).addrs.get('PC1|FastEthernet0') || []).some((a) => (a.addr >> 80n) === BigInt(`0x${p}`));
    expect(has('20010db80bad')).toBe(true);
    applyConfig(t, 'SW1', 'interface fa0/5\n ipv6 nd raguard');
    expect(has('20010db80bad')).toBe(false);
    expect(getState6(t).slaacFail.get('PC1')).toMatch(/RA guard dropped the router advertisement that came in on Fa0\/5/);
    applyConfig(t, 'SW1', 'ipv6 nd raguard policy ROUTER\n device-role router\ninterface fa0/5\n ipv6 nd raguard attach-policy ROUTER');
    expect(has('20010db80bad')).toBe(true);
    expect(cli(t, 'SW1')('show ipv6 nd raguard policy')).toMatch(/Policy ROUTER configuration:\n {2}device-role router/);
    expect(runningConfig(t.devices.SW1)).toMatch(/ipv6 nd raguard policy ROUTER\n device-role router/);
  });
  it('storm control is stored and shown', () => {
    const t = build({ devices: [at('SW1', 'switch')], links: [] });
    expect(applyConfig(t, 'SW1', 'interface fa0/1\n storm-control broadcast level 20 10\n storm-control action shutdown')).toEqual([]);
    expect(cli(t, 'SW1')('show storm-control')).toMatch(/Fa0\/1\s+Link Down\s+20\.00%\s+10\.00%/);
    expect(runningConfig(t.devices.SW1)).toMatch(/ storm-control broadcast level 20\.00 10\.00\n storm-control action shutdown/);
    expect(applyConfig(t, 'SW1', 'interface fa0/1\n storm-control broadcast level 200')[0]).toMatch(/Invalid level/);
  });
  it('an access point without adapter works only on a PoE port that gives power', () => {
    const t = build({ devices: [at('SW1', 'l3switch'), at('AP1', 'ap')], links: [['SW1', 'g1/0/1', 'AP1', 'g0']] });
    const up = () => !!getState(t).up.get('AP1|GigabitEthernet0')?.line;
    expect(up()).toBe(true);
    t.devices.AP1.poePowered = true;
    t.rev++;
    expect(up()).toBe(true);
    expect(cli(t, 'SW1')('show power inline')).toMatch(/1\s+390\.0\s+30\.0\s+360\.0[\s\S]*Gi1\/0\/1\s+auto\s+on\s+30\.0/);
    expect(cli(t, 'SW1', 'config')('interface g1/0/1', 'power inline never')).toMatch(/%ILPOWER-5-IEEE_DISCONNECT/);
    expect(up()).toBe(false);
    expect(getState(t).up.get('AP1|GigabitEthernet0')?.why).toMatch(/waits for PoE/);
    expect(cli(t, 'SW1', 'config')('interface g1/0/1', 'power inline auto')).toMatch(/Power granted/);
    expect(up()).toBe(true);
  });
  it('a switch without PoE says so', () => {
    const t = build({ devices: [at('SW1', 'switch')], links: [] });
    expect(cli(t, 'SW1')('show power inline')).toMatch(/has no Power over Ethernet/);
  });
});

describe('router as DHCP client', () => {
  it('gets an address and a default route with distance 254', () => {
    const t = build({
      devices: [at('ISP', 'router'), at('R1', 'router')],
      links: [['ISP', 'g0/0', 'R1', 'g0/0', 'copper-cross']],
      config: { ISP: 'interface g0/0\n ip address 203.0.113.1 255.255.255.0\n no shutdown\nip dhcp pool WAN\n network 203.0.113.0 255.255.255.0\n default-router 203.0.113.1\n dns-server 8.8.8.8' },
    });
    const s = new Session(t, 'R1');
    s.mode = 'config';
    s.input('interface g0/0');
    expect(s.input('ip address dhcp').text).toMatch(/when Gi0\/0 comes up/);
    expect(s.input('no shutdown').text).toMatch(/%DHCP-6-ADDRESS_ASSIGN: Interface GigabitEthernet0\/0 assigned DHCP address 203\.0\.113\.2, mask 255\.255\.255\.0/);
    const p = cli(t, 'R1');
    expect(p('show ip route')).toMatch(/S\*\s+0\.0\.0\.0\/0 \[254\/0\] via 203\.0\.113\.1/);
    expect(p('show ip interface brief')).toMatch(/GigabitEthernet0\/0\s+203\.0\.113\.2\s+YES DHCP\s+up\s+up/);
    expect(p('show dhcp lease')).toMatch(/Lease server: 203\.0\.113\.1[\s\S]*default-gateway addr: 203\.0\.113\.1/);
    expect(p('show running-config')).toMatch(/interface GigabitEthernet0\/0\n ip address dhcp/);
    p('release dhcp g0/0');
    expect(t.devices.R1.interfaces.find((i) => i.name === 'GigabitEthernet0/0')?.ip).toBeUndefined();
    expect(p('renew dhcp g0/0')).toMatch(/ADDRESS_ASSIGN/);
  });
  it('no server: no address (a router does not use APIPA)', () => {
    const t = build({ devices: [at('ISP', 'router'), at('R1', 'router')], links: [['ISP', 'g0/0', 'R1', 'g0/0', 'copper-cross']], config: { ISP: 'interface g0/0\n no shutdown' } });
    expect(cli(t, 'R1', 'config')('interface g0/0', 'no shutdown', 'ip address dhcp')).toMatch(/got no address from DHCP/);
    expect(t.devices.R1.interfaces.find((i) => i.name === 'GigabitEthernet0/0')?.ip).toBeUndefined();
  });
});

function lan(os?: 'linux' | 'macos') {
  return build({
    devices: [at('R1', 'router'), at('R2', 'router'), at('SW1', 'switch'), at('PC1', 'pc'), at('S1', 'server')],
    links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'], ['PC1', 'fa0', 'SW1', 'fa0/1'], ['S1', 'fa0', 'SW1', 'fa0/2']],
    config: {
      R1: 'interface g0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 10.0.0.1 255.255.255.252\n no shutdown\nip route 0.0.0.0 0.0.0.0 10.0.0.2\nenable secret class',
      R2: 'interface g0/1\n ip address 10.0.0.2 255.255.255.252\n no shutdown\ninterface lo0\n ip address 2.2.2.2 255.255.255.255\nexit\nip route 192.168.1.0 255.255.255.0 10.0.0.1',
    },
    hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1', dns: '192.168.1.20', os }, S1: { ip: '192.168.1.20', gw: '192.168.1.1' } },
    servers: {
      S1: {
        dns: {
          enabled: true,
          records: [
            { name: 'www.lab.local', type: 'CNAME', value: 'web.lab.local' },
            { name: 'web.lab.local', type: 'A', value: '192.168.1.20' },
            { name: 'web.lab.local', type: 'AAAA', value: '2001:db8:1::20' },
            { name: 'lab.local', type: 'MX', value: '10 mail.lab.local' },
            { name: 'lab.local', type: 'NS', value: 'ns1.lab.local' },
            { name: '192.168.1.20', type: 'PTR', value: 'web.lab.local' },
          ],
        },
        ssh: { enabled: true, users: [{ name: 'admin', password: 'Files123' }], files: [] },
        ftp: { enabled: true, users: [{ name: 'cisco', password: 'cisco' }] },
        tftp: { enabled: true, files: [] },
      },
    },
  });
}

describe('DNS records', () => {
  it('A through a CNAME, AAAA, MX, NS and PTR with nslookup', () => {
    const t = lan();
    const s = cli(t, 'PC1', 'user');
    expect(dnsResolve(t, 'PC1', 'www.lab.local').ip).toBe('192.168.1.20');
    expect(s('nslookup www.lab.local')).toMatch(/Server: {2}web\.lab\.local\nAddress: {2}192\.168\.1\.20\n\nNon-authoritative answer:\nName: {4}web\.lab\.local\nAddress: {2}192\.168\.1\.20\nAliases: {2}www\.lab\.local/);
    expect(s('nslookup -type=mx lab.local')).toMatch(/lab\.local\tMX preference = 10, mail exchanger = mail\.lab\.local/);
    expect(s('nslookup -type=ns lab.local')).toMatch(/nameserver = ns1\.lab\.local/);
    expect(s('nslookup -type=aaaa web.lab.local')).toMatch(/2001:db8:1::20/);
    expect(s('nslookup 192.168.1.20')).toMatch(/Name: {4}web\.lab\.local\nAddress: {2}192\.168\.1\.20/);
    expect(s('nslookup nothing.lab.local')).toMatch(/can't find nothing\.lab\.local: Non-existent domain/);
    expect(s('ping www.lab.local')).toMatch(/Reply from 192\.168\.1\.20/);
  });
});

describe('extended ping and traceroute', () => {
  it('asks the IOS questions', () => {
    const t = lan();
    const s = new Session(t, 'R1');
    s.mode = 'priv';
    s.input('ping');
    const prompts: string[] = [];
    for (const a of ['', '2.2.2.2', '10', '1000', '', 'y', '192.168.1.1', '', 'yes', '', '', '', '']) {
      prompts.push(s.prompt());
      const r = s.input(a);
      if (!s.pending.length) expect(r.text).toMatch(/Sending 10, 1000-byte ICMP Echos to 2\.2\.2\.2, timeout is 2 seconds:\nPacket sent with a source address of 192\.168\.1\.1\nPacket sent with the DF bit set\n[.!]{10}\nSuccess rate is \d+ percent \(\d+\/10\)/);
    }
    expect(s.pending.length).toBe(0);
    expect(prompts.slice(0, 8)).toEqual(['Protocol [ip]: ', 'Target IP address: ', 'Repeat count [5]: ', 'Datagram size [100]: ', 'Timeout in seconds [2]: ', 'Extended commands [n]: ', 'Source address or interface: ', 'Type of service [0]: ']);
    s.input('traceroute');
    s.input('');
    s.input('2.2.2.2');
    let last = '';
    while (s.pending.length) last = s.input('').text;
    expect(last).toMatch(/Tracing the route to 2\.2\.2\.2\n\n {2}1 2\.2\.2\.2/);
  });
  it('DF bit and MTU: "M" from a router on the way, options in any order on one line', () => {
    const t = lan();
    applyConfig(t, 'R1', 'interface g0/1\n ip mtu 1400');
    const r2 = cli(t, 'PC1', 'user');
    expect(r2('ping -f -l 1472 2.2.2.2')).toMatch(/Reply from 192\.168\.1\.1: Packet needs to be fragmented but DF set\./);
    expect(r2('ping -f -l 1300 2.2.2.2')).toMatch(/bytes=1300/);
    const r1 = cli(t, 'R1');
    expect(r1('ping 2.2.2.2 size 1500 df-bit')).toMatch(/Success rate is 0 percent/);
    expect(r1('ping 2.2.2.2 size 1400 df-bit repeat 3 source g0/0')).toMatch(/Sending 3, 1400-byte[\s\S]*source address of 192\.168\.1\.1[\s\S]*\(3\/3\)|\(2\/3\)/);
    expect(r1('ping 2.2.2.2 foo 3')).toMatch(/Invalid input/);
  });
});

describe('files: flash, TFTP, FTP, SCP and SFTP', () => {
  it('backup with SCP and TFTP, restore it, passwords still work', () => {
    const t = lan();
    const s = cli(t, 'R1');
    expect(s('copy running-config scp:', '192.168.1.20', 'admin', 'r1.cfg', 'Files123')).toMatch(/Writing r1\.cfg !![\s\S]*bytes copied/);
    expect(t.devices.S1.services!.ssh!.files[0].name).toBe('r1.cfg');
    expect(s('copy running-config scp:', '192.168.1.20', 'admin', 'r1.cfg', 'bad')).toMatch(/Permission denied[\s\S]*wrong password/);
    expect(s('copy running-config tftp:', '192.168.1.20', '')).toMatch(/OK - \d+ bytes/);
    applyConfig(t, 'R1', 'hostname BROKEN\nno ip route 0.0.0.0 0.0.0.0 10.0.0.2\nenable secret other');
    s('copy scp://admin:Files123@192.168.1.20/r1.cfg running-config', '');
    expect(t.devices.R1.name).toBe('R1');
    expect(ping(t, 'PC1', '2.2.2.2', 3).ok).toBe(true);
    const u = new Session(t, 'R1');
    u.input('enable');
    u.input('class');
    expect(u.prompt()).toBe('R1#');
  });
  it('flash: dir, copy, delete, configure replace', () => {
    const t = lan();
    const s = cli(t, 'R1');
    s('copy running-config flash:', 'good.cfg');
    expect(s('dir')).toMatch(/packetshala-c2900-universalk9\S*\.bin\n\s+2\s+-rw-\s+\d+\s+<no date>\s+good\.cfg/);
    applyConfig(t, 'R1', 'interface g0/0\n shutdown\ninterface lo9\n ip address 9.9.9.9 255.255.255.255');
    s('configure replace flash:good.cfg', 'y');
    expect(runningConfig(t.devices.R1)).not.toMatch(/Loopback9/);
    expect(ping(t, 'PC1', '192.168.1.1', 3).ok).toBe(true);
    s('copy flash:good.cfg startup-config', '');
    expect(t.devices.R1.startup?.name).toBe('R1');
    s('delete flash:good.cfg', '', '');
    expect(s('dir')).not.toMatch(/good\.cfg/);
    expect(s('copy flash:nothing startup-config', '')).toMatch(/No such file/);
  });
  it('FTP uses ip ftp username; the PC has ftp, sftp and scp clients', () => {
    const t = lan();
    const s = cli(t, 'R1');
    expect(s('copy running-config ftp:', '192.168.1.20', '')).toMatch(/Permission denied/);
    applyConfig(t, 'R1', 'ip ftp username cisco\nip ftp password cisco');
    expect(s('copy running-config ftp:', '192.168.1.20', '')).toMatch(/bytes copied/);
    const p = cli(t, 'PC1', 'user');
    expect(p('ftp 192.168.1.20', 'cisco', 'cisco', 'dir', 'put notes.txt', 'get r1-confg', 'quit')).toMatch(/r1-confg[\s\S]*bytes sent[\s\S]*bytes received/);
    expect(p('dir')).toMatch(/r1-confg/);
    expect(p('sftp admin@192.168.1.20', 'Files123', 'put notes.txt', 'ls', 'quit')).toMatch(/Uploading notes\.txt/);
    expect(p('scp notes.txt admin@192.168.1.20:copy.txt', 'Files123')).toMatch(/100%/);
    // SCP from a router needs the SCP server, SSH and a privilege 15 user
    expect(p('scp admin@192.168.1.1:running-config r1.txt', 'x')).toMatch(/lost connection|Permission denied/);
    applyConfig(t, 'R1', 'ip domain-name lab.local\ncrypto key generate rsa general-keys modulus 1024\nusername net privilege 15 secret Net123\nip scp server enable\nline vty 0 4\n login local\n transport input ssh');
    expect(p('scp net@192.168.1.1:running-config r1.txt', 'Net123')).toMatch(/running-config\s+100%/);
    expect(p('type r1.txt')).toMatch(/hostname R1/);
  });
});

describe('PC on Linux and macOS', () => {
  it('Linux tools', () => {
    const t = lan('linux');
    const s = new Session(t, 'PC1');
    expect(s.prompt()).toBe('student@PC1:~$ ');
    const p = (...l: string[]) => l.map((x) => s.input(x).text).join('\n');
    expect(p('ip a')).toMatch(/2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP>[\s\S]*inet 192\.168\.1\.10\/24 brd 192\.168\.1\.255/);
    expect(p('ip route')).toMatch(/default via 192\.168\.1\.1 dev eth0\n192\.168\.1\.0\/24 dev eth0 proto kernel scope link src 192\.168\.1\.10/);
    expect(p('ping -c 3 2.2.2.2')).toMatch(/3 packets transmitted, [23] received/);
    expect(p('dig www.lab.local')).toMatch(/www\.lab\.local\.\t3600\tIN\tCNAME\tweb\.lab\.local\nweb\.lab\.local\.\t3600\tIN\tA\t192\.168\.1\.20/);
    expect(p('dig -x 192.168.1.20')).toMatch(/IN\tPTR\tweb\.lab\.local/);
    expect(p('dig lab.local mx')).toMatch(/IN\tMX\t10 mail\.lab\.local/);
    expect(p('ethtool eth0')).toMatch(/Speed: 100Mb\/s[\s\S]*Duplex: Full[\s\S]*Link detected: yes/);
    expect(p('cat /etc/resolv.conf')).toBe('nameserver 192.168.1.20');
    expect(p('ipconfig')).toMatch(/command not found[\s\S]*ip addr/);
    expect(p('traceroute 2.2.2.2')).toMatch(/ 1 {2}192\.168\.1\.1 [\s\S]* 2 {2}2\.2\.2\.2/);
  });
  it('macOS tools', () => {
    const t = lan('macos');
    const s = new Session(t, 'PC1');
    expect(s.prompt()).toBe('student@PC1 ~ % ');
    const p = (l: string) => s.input(l).text;
    expect(p('ifconfig en0')).toMatch(/inet 192\.168\.1\.10 netmask 0xffffff00 broadcast 192\.168\.1\.255[\s\S]*media: autoselect \(100baseTX <full-duplex>\)[\s\S]*status: active/);
    expect(p('networksetup -getinfo Ethernet')).toMatch(/Manual Configuration\nIP address: 192\.168\.1\.10/);
    expect(p('route -n get default')).toMatch(/gateway: 192\.168\.1\.1/);
    expect(p('scutil --dns')).toMatch(/nameserver\[0\] : 192\.168\.1\.20/);
  });
  it('more Windows tools', () => {
    const p = cli(lan(), 'PC1', 'user');
    expect(p('route print')).toMatch(/0\.0\.0\.0\s+0\.0\.0\.0\s+192\.168\.1\.1\s+192\.168\.1\.10/);
    expect(p('getmac')).toMatch(/Physical Address/);
    expect(p('tnc 192.168.1.20 -port 22')).toMatch(/TcpTestSucceeded : True/);
    expect(p('tnc 192.168.1.20 -port 25')).toMatch(/TcpTestSucceeded : False/);
    expect(p('netsh interface ip show config')).toMatch(/IP Address:\s+192\.168\.1\.10/);
  });
});

describe('passwords and OSPF interface text', () => {
  it('type 5 hashes are real MD5-crypt', () => {
    expect(md5crypt('cisco', 'mERr')).toBe('$1$mERr$hx5rVt7rPNoS4wqbXKX7m0');
    expect(pwOk('$1$mERr$9cTjUIEqNGurQiFU.ZeCi1', 'class')).toBe(true);
    expect(pwOk('$1$mERr$9cTjUIEqNGurQiFU.ZeCi1', 'Class')).toBe(false);
  });
  it('show ip ospf interface', () => {
    const t = lan();
    applyConfig(t, 'R1', 'router ospf 1\n router-id 1.1.1.1\n network 10.0.0.0 0.0.0.3 area 0');
    applyConfig(t, 'R2', 'router ospf 1\n router-id 2.2.2.2\n network 10.0.0.0 0.0.0.3 area 0');
    expect(cli(t, 'R1')('show ip ospf interface g0/1')).toMatch(/GigabitEthernet0\/1 is up, line protocol is up[\s\S]*Area 0[\s\S]*Router ID 1\.1\.1\.1, Network Type BROADCAST, Cost: 1[\s\S]*State BDR, Priority 1[\s\S]*Designated Router \(ID\) 2\.2\.2\.2, Interface address 10\.0\.0\.2[\s\S]*Neighbor Count is 1, Adjacent neighbor count is 1\n {4}Adjacent with neighbor 2\.2\.2\.2 {2}\(Designated Router\)/);
  });
  it('dhcpRenew still gives a PC an APIPA address without a server', () => {
    const t = lan();
    t.devices.PC1.host!.dhcp = true;
    expect(dhcpRenew(t, 'PC1').message).toMatch(/APIPA/);
  });
});
