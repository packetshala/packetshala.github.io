import { describe, it, expect } from 'vitest';
import { buildScenario, applyConfig } from '../scenario';
import { ping, traceroute } from '../sim';
import { Session } from '../cli/session';
import { getState } from '../compute';
import { dhcpRenew, dnsResolve, httpGet } from '../services';
import { runChecks } from '../checks';
import { findIface } from '../devices';

const twoLan = () =>
  buildScenario(
    {
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'SW1', type: 'switch', x: 0, y: 0 },
        { id: 'SW2', type: 'switch', x: 0, y: 0 },
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
        { id: 'PC2', type: 'pc', x: 0, y: 0 },
      ],
      links: [
        ['R1', 'g0/0', 'SW1', 'g0/1'],
        ['R1', 'g0/1', 'SW2', 'g0/1'],
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['PC2', 'fa0', 'SW2', 'fa0/1'],
      ],
      config: {
        R1: `hostname R1
interface g0/0
 ip address 192.168.1.1 255.255.255.0
 no shutdown
interface g0/1
 ip address 192.168.2.1 255.255.255.0
 no shutdown`,
      },
      hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.2.10', gw: '192.168.2.1' } },
    },
    { strict: true },
  ).topo;

describe('CLI parser', () => {
  it('handles abbreviations, help and errors', () => {
    const t = twoLan();
    const s = new Session(t, 'R1');
    expect(s.input('en').text).toBe('');
    expect(s.prompt()).toBe('R1#');
    s.input('conf t');
    expect(s.prompt()).toBe('R1(config)#');
    expect(s.input('int g0/2').text).toBe('');
    expect(s.prompt()).toBe('R1(config-if)#');
    expect(s.input('ip addres 10.0.0.1 255.255.255.0').text).toBe('');
    expect(s.input('ip address 10.0.0.1').text).toContain('Incomplete');
    expect(s.input('ip adress 1.1.1.1 255.0.0.0').text).toContain("Invalid input detected at '^' marker");
    expect(s.input('s').text).toContain('Ambiguous');
    expect(s.input('ip ?').text).toContain('address');
    expect(s.input('router ospf 1').text).toBe(''); // falls back to global config
    expect(s.prompt()).toBe('R1(config-router)#');
    s.input('end');
    expect(s.input('sh ip int br').text).toMatch(/GigabitEthernet0\/2\s+10\.0\.0\.1/);
    expect(s.input('show run | include hostname').text).toBe('hostname R1');
    expect(s.complete('sho')).toBe('show ');
    expect(s.input('do show ip route').text).toContain('Invalid');
  });
  it('rejects overlapping / bad addresses', () => {
    const t = twoLan();
    const errs = applyConfig(t, 'R1', 'interface g0/2\n ip address 192.168.1.5 255.255.255.0');
    expect(errs[0]).toContain('overlaps');
    const e2 = applyConfig(t, 'R1', 'interface g0/2\n ip address 10.0.0.0 255.255.255.0');
    expect(e2[0]).toContain('Bad mask');
  });
  it('enable secret and console password prompts', () => {
    const t = twoLan();
    applyConfig(t, 'R1', 'enable secret class\nline con 0\n password cisco\n login');
    const s = new Session(t, 'R1');
    s.start();
    expect(s.secretInput).toBe(true);
    s.input('cisco');
    expect(s.prompt()).toBe('R1>');
    s.input('enable');
    expect(s.prompt()).toBe('Password: ');
    s.input('wrong');
    s.input('class');
    expect(s.prompt()).toBe('R1#');
    expect(s.input('show run').text).toMatch(/enable secret 5 \$1\$/);
  });
});

describe('routing between LANs', () => {
  it('pings across a router and fails sensibly', () => {
    const t = twoLan();
    const r = ping(t, 'PC1', '192.168.2.10');
    expect(r.ok).toBe(true);
    expect(r.steps.some((s) => s.kind === 'arp')).toBe(true);
    t.devices.PC1.host!.gateway = undefined;
    t.rev++;
    const r2 = ping(t, 'PC1', '192.168.2.10');
    expect(r2.ok).toBe(false);
    expect(r2.reason).toMatch(/default gateway/);
    t.devices.PC1.host!.gateway = '192.168.1.1';
    applyConfig(t, 'R1', 'interface g0/1\n shutdown');
    const r3 = ping(t, 'PC1', '192.168.2.10');
    expect(r3.ok).toBe(false);
    expect(r3.results[0]).toBe('U');
    const s = new Session(t, 'R1');
    s.input('enable');
    expect(s.input('show ip interface brief').text).toMatch(/GigabitEthernet0\/1\s+192\.168\.2\.1\s+YES manual administratively down down/);
  });
  it('traceroute lists hops', () => {
    const t = twoLan();
    const tr = traceroute(t, 'PC1', '192.168.2.10');
    expect(tr.reached).toBe(true);
    expect(tr.hops[0].ip).toBe('192.168.1.1');
  });
});

describe('VLANs and router-on-a-stick', () => {
  const build = (nativeMismatch = false) =>
    buildScenario(
      {
        devices: [
          { id: 'R1', type: 'router', x: 0, y: 0 },
          { id: 'SW1', type: 'switch', x: 0, y: 0 },
          { id: 'SW2', type: 'switch', x: 0, y: 0 },
          { id: 'PC1', type: 'pc', x: 0, y: 0 },
          { id: 'PC2', type: 'pc', x: 0, y: 0 },
          { id: 'PC3', type: 'pc', x: 0, y: 0 },
        ],
        links: [
          ['R1', 'g0/0', 'SW1', 'g0/1'],
          ['SW1', 'g0/2', 'SW2', 'g0/2'],
          ['PC1', 'fa0', 'SW1', 'fa0/1'],
          ['PC2', 'fa0', 'SW2', 'fa0/1'],
          ['PC3', 'fa0', 'SW2', 'fa0/2'],
        ],
        config: {
          R1: `interface g0/0
 no shutdown
interface g0/0.10
 encapsulation dot1Q 10
 ip address 192.168.10.1 255.255.255.0
interface g0/0.20
 encapsulation dot1Q 20
 ip address 192.168.20.1 255.255.255.0`,
          SW1: `vlan 10
 name SALES
vlan 20
 name HR
interface fa0/1
 switchport mode access
 switchport access vlan 10
interface g0/1
 switchport mode trunk
interface g0/2
 switchport mode trunk`,
          SW2: `vlan 10
vlan 20
interface fa0/1
 switchport mode access
 switchport access vlan 20
interface fa0/2
 switchport mode access
 switchport access vlan 10
interface g0/2
 switchport mode trunk${nativeMismatch ? '\n switchport trunk native vlan 99' : ''}`,
        },
        hosts: {
          PC1: { ip: '192.168.10.10', gw: '192.168.10.1' },
          PC2: { ip: '192.168.20.10', gw: '192.168.20.1' },
          PC3: { ip: '192.168.10.11', gw: '192.168.10.1' },
        },
      },
      { strict: true },
    ).topo;
  it('inter-VLAN routing works and VLANs are isolated at L2', () => {
    const t = build();
    expect(ping(t, 'PC1', '192.168.20.10').ok).toBe(true);
    expect(ping(t, 'PC1', '192.168.10.11').ok).toBe(true);
    const s = new Session(t, 'SW1');
    s.input('enable');
    expect(s.input('show vlan brief').text).toMatch(/10\s+SALES\s+active\s+Fa0\/1/);
    expect(s.input('show interfaces trunk').text).toContain('Gi0/1');
    expect(s.input('show mac address-table').text).toContain('Gi0/2');
    // same subnet but different VLAN => isolated
    t.devices.PC2.interfaces[0].ip = '192.168.10.50';
    t.rev++;
    expect(ping(t, 'PC1', '192.168.10.50').ok).toBe(false);
  });
  it('native VLAN mismatch is detected', () => {
    const t = build(true);
    expect(getState(t).warnings.join()).toMatch(/NATIVE_VLAN_MISMATCH/);
    expect(ping(t, 'PC1', '192.168.10.11').ok).toBe(true); // VLAN 10 still tagged
  });
  it('access port on wrong VLAN breaks connectivity', () => {
    const t = build();
    applyConfig(t, 'SW2', 'interface fa0/2\n switchport access vlan 20');
    expect(ping(t, 'PC1', '192.168.10.11').ok).toBe(false);
  });
});

const ospfTri = () =>
  buildScenario(
    {
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'R2', type: 'router', x: 0, y: 0 },
        { id: 'R3', type: 'router', x: 0, y: 0 },
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
        { id: 'PC3', type: 'pc', x: 0, y: 0 },
      ],
      links: [
        ['R1', 'g0/1', 'R2', 'g0/1'],
        ['R2', 'g0/2', 'R3', 'g0/2'],
        ['R1', 's0/1/0', 'R3', 's0/1/0'],
        ['PC1', 'fa0', 'R1', 'g0/0'],
        ['PC3', 'fa0', 'R3', 'g0/0'],
      ],
      config: {
        R1: `hostname R1
interface g0/0
 ip address 10.1.0.1 255.255.255.0
 no shut
interface g0/1
 ip address 10.0.12.1 255.255.255.252
 no shut
interface s0/1/0
 ip address 10.0.13.1 255.255.255.252
 clock rate 64000
 no shut
router ospf 1
 router-id 1.1.1.1
 network 10.1.0.0 0.0.0.255 area 0
 network 10.0.12.0 0.0.0.3 area 0
 network 10.0.13.0 0.0.0.3 area 0
 passive-interface g0/0`,
        R2: `hostname R2
interface g0/1
 ip address 10.0.12.2 255.255.255.252
 no shut
interface g0/2
 ip address 10.0.23.2 255.255.255.252
 no shut
interface loopback0
 ip address 2.2.2.2 255.255.255.255
router ospf 1
 network 10.0.0.0 0.255.255.255 area 0
 network 2.2.2.2 0.0.0.0 area 0`,
        R3: `hostname R3
interface g0/0
 ip address 10.3.0.1 255.255.255.0
 no shut
interface g0/2
 ip address 10.0.23.1 255.255.255.252
 no shut
interface s0/1/0
 ip address 10.0.13.2 255.255.255.252
 no shut
router ospf 1
 router-id 3.3.3.3
 network 10.0.0.0 0.255.255.255 area 0`,
      },
      hosts: { PC1: { ip: '10.1.0.10', gw: '10.1.0.1' }, PC3: { ip: '10.3.0.10', gw: '10.3.0.1' } },
    },
    { strict: true },
  ).topo;

describe('OSPF', () => {
  it('forms adjacencies and prefers the cheaper Gigabit path', () => {
    const t = ospfTri();
    const st = getState(t);
    expect(st.ospf.get('R1')!.nbrs.length).toBe(2);
    expect(st.ospf.get('R2')!.rid).toBe('2.2.2.2');
    const s = new Session(t, 'R1');
    s.input('en');
    const nb = s.input('show ip ospf neighbor').text;
    expect(nb).toMatch(/2\.2\.2\.2\s+1\s+FULL\/(DR|BDR)/);
    expect(nb).toMatch(/3\.3\.3\.3\s+0?\s*\d*\s*FULL\/\s+-/);
    const rt = s.input('show ip route').text;
    expect(rt).toMatch(/O\s+10\.3\.0\.0\/24 \[110\/3\] via 10\.0\.12\.2/);
    expect(rt).toMatch(/O\s+2\.2\.2\.2\/32/);
    expect(ping(t, 'PC1', '10.3.0.10').ok).toBe(true);
    // break the gigabit path: traffic moves to the serial link
    applyConfig(t, 'R2', 'interface g0/2\n shutdown');
    expect(s.input('show ip route ospf').text).toMatch(/10\.3\.0\.0\/24 \[110\/65\] via 10\.0\.13\.2/);
    expect(ping(t, 'PC1', '10.3.0.10').ok).toBe(true);
  });
  it('area mismatch prevents adjacency', () => {
    const t = ospfTri();
    applyConfig(t, 'R2', 'router ospf 1\n no network 10.0.0.0 0.255.255.255 area 0\n network 10.0.0.0 0.255.255.255 area 1');
    const st = getState(t);
    expect(st.ospf.get('R2')!.nbrs.length).toBe(0);
    expect(st.ospf.get('R1')!.problems.join()).toMatch(/area mismatch/);
  });
});

describe('NAT / PAT to the Internet', () => {
  const build = (withNat: boolean) =>
    buildScenario(
      {
        devices: [
          { id: 'R1', type: 'router', x: 0, y: 0 },
          { id: 'NET', type: 'internet', x: 0, y: 0 },
          { id: 'SW1', type: 'switch', x: 0, y: 0 },
          { id: 'PC1', type: 'pc', x: 0, y: 0 },
          { id: 'PC2', type: 'pc', x: 0, y: 0 },
        ],
        links: [
          ['R1', 'g0/1', 'NET', 'Ethernet0'],
          ['R1', 'g0/0', 'SW1', 'g0/1'],
          ['PC1', 'fa0', 'SW1', 'fa0/1'],
          ['PC2', 'fa0', 'SW1', 'fa0/2'],
        ],
        config: {
          R1: `interface g0/0
 ip address 192.168.1.1 255.255.255.0
 no shut
interface g0/1
 ip address 203.0.113.2 255.255.255.252
 no shut
ip route 0.0.0.0 0.0.0.0 203.0.113.1
${withNat ? `access-list 1 permit 192.168.1.0 0.0.0.255
ip nat inside source list 1 interface g0/1 overload
interface g0/0
 ip nat inside
interface g0/1
 ip nat outside` : ''}`,
        },
        hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1', dns: '8.8.8.8' }, PC2: { ip: '192.168.1.11', gw: '192.168.1.1', dns: '8.8.8.8' } },
      },
      { strict: true },
    ).topo;
  it('fails without NAT, works with PAT', () => {
    const t0 = build(false);
    const r0 = ping(t0, 'PC1', '8.8.8.8');
    expect(r0.ok).toBe(false);
    expect(r0.reason).toMatch(/private/);
    const t = build(true);
    expect(ping(t, 'PC1', '8.8.8.8').ok).toBe(true);
    expect(ping(t, 'PC2', '8.8.8.8').ok).toBe(true);
    expect(t.devices.R1.runtime.nat.length).toBeGreaterThanOrEqual(2);
    expect(t.devices.R1.runtime.nat[0].insideGlobal).toMatch(/^203\.0\.113\.2:/);
    expect(dnsResolve(t, 'PC1', 'www.example.com').ip).toBe('93.184.216.34');
    expect(httpGet(t, 'PC1', 'http://www.example.com').ok).toBe(true);
    const s = new Session(t, 'R1');
    s.input('en');
    expect(s.input('show ip nat translations').text).toContain('192.168.1.10');
  });
});

describe('ACLs', () => {
  it('extended ACL blocks ICMP but allows web', () => {
    const t = twoLan();
    t.devices.PC2.type = 'server';
    t.devices.PC2.services = { dhcp: { enabled: false, pools: [] }, dns: { enabled: false, records: [] }, http: { enabled: true, https: false, page: 'hi' }, ftp: { enabled: false, users: [] }, tftp: { enabled: false, files: [] }, ntp: { enabled: false }, syslog: { enabled: false, logs: [] } };
    const errs = applyConfig(
      t,
      'R1',
      `ip access-list extended BLOCK_PING
 deny icmp 192.168.1.0 0.0.0.255 host 192.168.2.10 echo
 permit ip any any
interface g0/0
 ip access-group BLOCK_PING in`,
    );
    expect(errs).toEqual([]);
    const r = ping(t, 'PC1', '192.168.2.10');
    expect(r.ok).toBe(false);
    expect(r.results[0]).toBe('U');
    expect(httpGet(t, 'PC1', 'http://192.168.2.10').ok).toBe(true);
    const s = new Session(t, 'R1');
    s.input('en');
    expect(s.input('show access-lists').text).toMatch(/10 deny icmp 192\.168\.1\.0 0\.0\.0\.255 host 192\.168\.2\.10 echo \(\d+ match/);
  });
  it('standard ACL implicit deny', () => {
    const t = twoLan();
    applyConfig(t, 'R1', 'access-list 5 permit host 192.168.1.99\ninterface g0/1\n ip access-group 5 out');
    expect(ping(t, 'PC1', '192.168.2.10').ok).toBe(false);
  });
});

describe('DHCP', () => {
  it('router DHCP server and relay to a server', () => {
    const { topo: t } = buildScenario(
      {
        devices: [
          { id: 'R1', type: 'router', x: 0, y: 0 },
          { id: 'SW1', type: 'switch', x: 0, y: 0 },
          { id: 'SW2', type: 'switch', x: 0, y: 0 },
          { id: 'PC1', type: 'pc', x: 0, y: 0 },
          { id: 'SRV', type: 'server', x: 0, y: 0 },
          { id: 'PC2', type: 'pc', x: 0, y: 0 },
        ],
        links: [
          ['R1', 'g0/0', 'SW1', 'g0/1'],
          ['R1', 'g0/1', 'SW2', 'g0/1'],
          ['PC1', 'fa0', 'SW1', 'fa0/1'],
          ['PC2', 'fa0', 'SW2', 'fa0/2'],
          ['SRV', 'fa0', 'SW2', 'fa0/1'],
        ],
        config: {
          R1: `interface g0/0
 ip address 192.168.1.1 255.255.255.0
 ip helper-address 192.168.2.100
 no shut
interface g0/1
 ip address 192.168.2.1 255.255.255.0
 no shut
ip dhcp excluded-address 192.168.2.1 192.168.2.110
ip dhcp pool LAN2
 network 192.168.2.0 255.255.255.0
 default-router 192.168.2.1
 dns-server 192.168.2.100`,
        },
        hosts: { SRV: { ip: '192.168.2.100', gw: '192.168.2.1' }, PC1: { dhcp: true }, PC2: { dhcp: true } },
        servers: { SRV: { dhcp: { enabled: true, pools: [{ name: 'LAN1', gateway: '192.168.1.1', dns: '192.168.2.100', start: '192.168.1.50', mask: '255.255.255.0', max: 20 }] } } },
      },
      { strict: true },
    );
    const r2 = dhcpRenew(t, 'PC2');
    expect(r2.ok).toBe(true);
    expect(r2.ip).toBe('192.168.2.111');
    const r1 = dhcpRenew(t, 'PC1');
    expect(r1.ok).toBe(true);
    expect(r1.ip).toBe('192.168.1.50');
    expect(t.devices.PC1.host!.gateway).toBe('192.168.1.1');
    expect(ping(t, 'PC1', '192.168.2.111').ok).toBe(true);
    // remove helper -> APIPA
    applyConfig(t, 'R1', 'interface g0/0\n no ip helper-address');
    const r3 = dhcpRenew(t, 'PC1');
    expect(r3.ok).toBe(false);
    expect(r3.ip).toMatch(/^169\.254\./);
  });
});

describe('SSH', () => {
  it('PC can SSH to a correctly configured router', () => {
    const t = twoLan();
    const pre = runChecks(t, [{ kind: 'ssh', from: 'PC1', to: '192.168.1.1', user: 'admin', password: 'cisco123' }]);
    expect(pre[0].pass).toBe(false);
    const errs = applyConfig(
      t,
      'R1',
      `ip domain-name packetshala.local
username admin privilege 15 secret cisco123
crypto key generate rsa general-keys modulus 1024
ip ssh version 2
line vty 0 4
 login local
 transport input ssh`,
    );
    expect(errs).toEqual([]);
    const s = new Session(t, 'PC1');
    s.input('ssh -l admin 192.168.1.1');
    expect(s.secretInput).toBe(true);
    s.input('cisco123');
    expect(s.prompt()).toBe('R1#');
    expect(s.input('show ip ssh').text).toContain('SSH Enabled - version 2.0');
    const out = s.input('exit').text;
    expect(out).toContain('closed');
    expect(s.prompt()).toBe('C:\\>');
    const tel = new Session(t, 'PC1').input('telnet 192.168.1.1').text;
    expect(tel).toMatch(/refused/);
  });
});

describe('Switching features', () => {
  const tri = () =>
    buildScenario(
      {
        devices: [
          { id: 'S1', type: 'switch', x: 0, y: 0 },
          { id: 'S2', type: 'switch', x: 0, y: 0 },
          { id: 'S3', type: 'switch', x: 0, y: 0 },
          { id: 'PC1', type: 'pc', x: 0, y: 0 },
          { id: 'PC2', type: 'pc', x: 0, y: 0 },
        ],
        links: [
          ['S1', 'g0/1', 'S2', 'g0/1'],
          ['S2', 'g0/2', 'S3', 'g0/2'],
          ['S3', 'g0/1', 'S1', 'g0/2'],
          ['PC1', 'fa0', 'S2', 'fa0/1'],
          ['PC2', 'fa0', 'S3', 'fa0/1'],
          ['S1', 'fa0/23', 'S2', 'fa0/23'],
          ['S1', 'fa0/24', 'S2', 'fa0/24'],
        ],
        config: {
          S1: 'spanning-tree vlan 1 priority 4096\ninterface range fa0/23 - 24\n channel-group 1 mode active',
          S2: 'interface range fa0/23 - 24\n channel-group 1 mode passive',
        },
        hosts: { PC1: { ip: '10.0.0.1' }, PC2: { ip: '10.0.0.2' } },
      },
      { strict: true },
    ).topo;
  it('STP blocks one port in a triangle and EtherChannel bundles', () => {
    const t = tri();
    const st = getState(t);
    const v1 = st.stp.get(1)!;
    expect(v1.bridges.get('S2')!.rootDev).toBe('S1');
    const blocked = [...st.blocked].filter((b) => b.endsWith('|1'));
    expect(blocked.length).toBe(2); // triangle + parallel g0/1 next to Po1
    expect(ping(t, 'PC1', '10.0.0.2').ok).toBe(true);
    const s = new Session(t, 'S1');
    s.input('en');
    expect(s.input('show etherchannel summary').text).toMatch(/Po1\(SU\)\s+LACP\s+Fa0\/23\(P\) Fa0\/24\(P\)/);
    expect(s.input('show spanning-tree').text).toContain('This bridge is the root');
  });
  it('port-security shuts the port on violation', () => {
    const t = tri();
    applyConfig(t, 'S2', 'interface fa0/1\n switchport mode access\n switchport port-security\n switchport port-security mac-address 0000.1111.2222');
    const r = ping(t, 'PC1', '10.0.0.2');
    expect(r.ok).toBe(false);
    expect(findIface(t.devices.S2, 'fa0/1')!.errDisabled).toBe(true);
    const s = new Session(t, 'S2');
    s.input('en');
    expect(s.input('show port-security interface fa0/1').text).toContain('Secure-shutdown');
  });
});

describe('HSRP + wireless + firewall', () => {
  it('HSRP fails over to the standby router', () => {
    const { topo: t } = buildScenario(
      {
        devices: [
          { id: 'R1', type: 'router', x: 0, y: 0 },
          { id: 'R2', type: 'router', x: 0, y: 0 },
          { id: 'SW', type: 'switch', x: 0, y: 0 },
          { id: 'PC1', type: 'pc', x: 0, y: 0 },
          { id: 'SRV', type: 'server', x: 0, y: 0 },
          { id: 'SW2', type: 'switch', x: 0, y: 0 },
        ],
        links: [
          ['R1', 'g0/0', 'SW', 'fa0/1'],
          ['R2', 'g0/0', 'SW', 'fa0/2'],
          ['PC1', 'fa0', 'SW', 'fa0/3'],
          ['R1', 'g0/1', 'SW2', 'fa0/1'],
          ['R2', 'g0/1', 'SW2', 'fa0/2'],
          ['SRV', 'fa0', 'SW2', 'fa0/3'],
        ],
        config: {
          R1: 'interface g0/0\n ip address 192.168.1.2 255.255.255.0\n standby 1 ip 192.168.1.254\n standby 1 priority 110\n standby 1 preempt\n no shut\ninterface g0/1\n ip address 10.9.9.2 255.255.255.0\n no shut',
          R2: 'interface g0/0\n ip address 192.168.1.3 255.255.255.0\n standby 1 ip 192.168.1.254\n no shut\ninterface g0/1\n ip address 10.9.9.3 255.255.255.0\n no shut',
        },
        hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.254' }, SRV: { ip: '10.9.9.9', gw: '10.9.9.2' } },
      },
      { strict: true },
    );
    const st = getState(t);
    expect(st.hsrp.get('R1|GigabitEthernet0/0')![0].state).toBe('Active');
    expect(ping(t, 'PC1', '10.9.9.9').ok).toBe(true);
    applyConfig(t, 'R1', 'interface g0/0\n shutdown');
    expect(getState(t).hsrp.get('R2|GigabitEthernet0/0')![0].state).toBe('Active');
    t.devices.SRV.host!.gateway = '10.9.9.3';
    t.rev++;
    t.devices.PC1.runtime.arp = [];
    expect(ping(t, 'PC1', '10.9.9.9').ok).toBe(true);
  });
  it('laptop associates with AP using SSID/password', () => {
    const { topo: t } = buildScenario({
      devices: [
        { id: 'AP', type: 'ap', x: 0, y: 0 },
        { id: 'SW', type: 'switch', x: 0, y: 0 },
        { id: 'L1', type: 'laptop', x: 0, y: 0 },
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
      ],
      links: [
        ['AP', 'GigabitEthernet0', 'SW', 'fa0/1'],
        ['PC1', 'fa0', 'SW', 'fa0/2'],
      ],
      hosts: { L1: { ssid: 'PacketShala-WiFi', wpw: 'wrong' }, PC1: { ip: '10.0.0.1' } },
    });
    const l = t.devices.L1;
    const w = l.interfaces.find((i) => i.kind === 'wireless')!;
    w.ip = '10.0.0.2';
    w.mask = '255.255.255.0';
    t.rev++;
    expect(ping(t, 'L1', '10.0.0.1').ok).toBe(false);
    l.wifi!.password = 'packetshala123';
    t.rev++;
    expect(ping(t, 'L1', '10.0.0.1').ok).toBe(true);
  });
  it('firewall permits inside->outside and blocks outside->inside', () => {
    const { topo: t } = buildScenario(
      {
        devices: [
          { id: 'FW', type: 'firewall', x: 0, y: 0 },
          { id: 'IN', type: 'pc', x: 0, y: 0 },
          { id: 'OUT', type: 'pc', x: 0, y: 0 },
        ],
        links: [
          ['FW', 'g0/0', 'IN', 'fa0'],
          ['FW', 'g0/1', 'OUT', 'fa0'],
        ],
        config: {
          FW: 'interface g0/0\n nameif inside\n security-level 100\n ip address 10.1.1.1 255.255.255.0\n no shut\ninterface g0/1\n nameif outside\n security-level 0\n ip address 172.16.1.1 255.255.255.0\n no shut',
        },
        hosts: { IN: { ip: '10.1.1.10', gw: '10.1.1.1' }, OUT: { ip: '172.16.1.10', gw: '172.16.1.1' } },
      },
      { strict: true },
    );
    expect(ping(t, 'IN', '172.16.1.10').ok).toBe(true);
    const r = ping(t, 'OUT', '10.1.1.10');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/security-level/);
  });
});

describe('save / reload', () => {
  it('reload reverts unsaved changes', () => {
    const t = twoLan();
    const s = new Session(t, 'R1');
    s.input('enable');
    s.input('copy running-config startup-config');
    s.input('');
    s.input('conf t');
    s.input('hostname CHANGED');
    s.input('end');
    s.input('reload');
    expect(s.prompt()).toContain('Save?');
    s.input('no');
    s.input('');
    expect(t.devices.R1.name).toBe('R1');
  });
});
