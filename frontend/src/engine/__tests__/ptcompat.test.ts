// Packet Tracer compatibility: a running-config copied out of Packet Tracer pastes
// without errors, and the IOS commands found in common Packet Tracer labs work.
import { describe, expect, it } from 'vitest';
import { buildScenario, applyConfig } from '../scenario';
import { createDevice, emptyTopology } from '../devices';
import { insertModule, powerOff, powerOn } from '../hwops';
import { runningConfig } from '../cli/runconfig';
import { Session } from '../cli/session';
import { ping } from '../sim';
import type { Topology } from '../types';

// as Packet Tracer 9 writes it for a 2811 with an NM-8A/S (shortened)
const PT_ROUTER = `!
version 15.1
no service timestamps log datetime msec
no service timestamps debug datetime msec
no service password-encryption
!
hostname Router
!
no ip cef
no ipv6 cef
!
license udi pid CISCO2811/K9 sn FTX0000TEST-
!
spanning-tree mode pvst
!
interface FastEthernet0/0
 ip address 192.168.2.1 255.255.255.0
 duplex auto
 speed auto
!
interface FastEthernet0/1
 no ip address
 duplex auto
 speed auto
 shutdown
!
interface Serial1/0
 ip address 10.0.0.2 255.0.0.0
!
interface Serial1/1
 ip address 20.0.0.1 255.0.0.0
 clock rate 2000000
!
interface Serial1/2
 no ip address
 clock rate 2000000
 shutdown
!
interface Vlan1
 no ip address
 shutdown
!
ip classless
!
ip flow-export version 9
!
line con 0
!
line aux 0
!
line vty 0 4
 login
!
end`;

const PT_SWITCH = `!
version 15.0
no service timestamps log datetime msec
no service timestamps debug datetime msec
no service password-encryption
!
hostname Switch
!
spanning-tree mode pvst
spanning-tree extend system-id
!
interface FastEthernet0/1
!
interface Vlan1
 no ip address
 shutdown
!
line con 0
!
line vty 0 4
 login
line vty 5 15
 login
!
end`;

const priv = (t: Topology, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return s;
};

describe('Packet Tracer compatibility', () => {
  it('a Packet Tracer router and switch running-config paste without errors', () => {
    const t = emptyTopology();
    const r = createDevice(t, 'router', { name: 'R', model: '2811' });
    const s = createDevice(t, 'switch', { name: 'S', model: '2960-24TT' });
    t.devices[r.id] = r;
    t.devices[s.id] = s;
    powerOff(t, r);
    insertModule(t, r, '1', 'NM-8A/S');
    powerOn(t, r);
    expect(applyConfig(t, r.id, PT_ROUTER)).toEqual([]);
    expect(applyConfig(t, s.id, PT_SWITCH)).toEqual([]);
    const rc = runningConfig(r);
    expect(rc).toMatch(/^no service timestamps log datetime msec$/m);
    expect(rc).toMatch(/^no ip cef$/m);
    expect(rc).toMatch(/^ip classless$/m);
    expect(rc).toMatch(/interface Serial1\/1\n ip address 20\.0\.0\.1 255\.0\.0\.0\n clock rate 2000000/);
    expect(r.interfaces.some((i) => i.name === 'Vlan1')).toBe(false); // a router without switch ports has no SVI
    expect(r.interfaces.find((i) => i.name === 'Serial1/2')?.shutdown).toBe(true);
    expect(runningConfig(s)).toMatch(/spanning-tree mode pvst\nspanning-tree extend system-id/);
  });

  it('"no ip classless" does not use the default route for unknown subnets of a known major network', () => {
    const t = buildScenario({
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'R2', type: 'router', x: 0, y: 0 },
      ],
      links: [['R1', 'g0/0', 'R2', 'g0/0']],
      config: {
        R1: 'interface g0/0\n ip address 10.0.0.1 255.255.255.252\n no shutdown\ninterface loopback 0\n ip address 172.16.1.1 255.255.255.0\nip route 0.0.0.0 0.0.0.0 10.0.0.2',
        R2: 'interface g0/0\n ip address 10.0.0.2 255.255.255.252\n no shutdown\ninterface loopback 0\n ip address 172.16.2.1 255.255.255.0\nip route 172.16.1.0 255.255.255.0 10.0.0.1',
      },
    }).topo;
    const r0 = ping(t, 'R1', '172.16.2.1', 3);
    expect(r0.ok).toBe(true); // classless (default): the default route is used
    applyConfig(t, 'R1', 'no ip classless');
    const r = ping(t, 'R1', '172.16.2.1', 3);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/no ip classless/);
    expect(runningConfig(t.devices.R1)).toMatch(/^no ip classless$/m);
  });

  it('security passwords min-length refuses short passwords', () => {
    const t = emptyTopology();
    const r = createDevice(t, 'router', { name: 'R' });
    t.devices[r.id] = r;
    const s = priv(t, r.id);
    s.input('configure terminal');
    s.input('security passwords min-length 8');
    expect(s.input('enable secret cisco').text).toMatch(/Password too short - must be at least 8 characters/);
    expect(r.ios!.enableSecret).toBeUndefined();
    s.input('enable secret cisco12345');
    expect(r.ios!.enableSecret).toBe('cisco12345');
    expect(s.input('username admin secret abc').text).toMatch(/too short/);
    expect(runningConfig(r)).toMatch(/security passwords min-length 8/);
  });

  it('login block-for puts the router in quiet mode after failed logins', () => {
    const t = buildScenario({
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'R2', type: 'router', x: 0, y: 0 },
      ],
      links: [['R1', 'g0/0', 'R2', 'g0/0']],
      config: {
        R1: 'interface g0/0\n ip address 10.0.0.1 255.255.255.252\n no shutdown\nline vty 0 4\n password cisco123\n login\nlogin block-for 60 attempts 2 within 30',
        R2: 'interface g0/0\n ip address 10.0.0.2 255.255.255.252\n no shutdown',
      },
    }).topo;
    const s = priv(t, 'R2');
    s.input('telnet 10.0.0.1');
    s.input('wrong1');
    expect(s.input('wrong2').text).toMatch(/Bad passwords/);
    expect(s.input('telnet 10.0.0.1').text).toMatch(/Connection refused by remote host[\s\S]*quiet mode/);
    expect(priv(t, 'R1').input('show login').text).toMatch(/Router presently in Quiet-Mode/);
  });

  it('show ip interface, show interfaces description, show protocols, show ip ospf database, show spanning-tree summary', () => {
    const t = buildScenario({
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'R2', type: 'router', x: 0, y: 0 },
        { id: 'S1', type: 'switch', x: 0, y: 0 },
      ],
      links: [
        ['R1', 'g0/0', 'S1', 'g0/1'],
        ['R2', 'g0/0', 'S1', 'g0/2'],
      ],
      config: {
        R1: 'interface g0/0\n description to LAN\n ip address 10.0.0.1 255.255.255.0\n ip access-group 10 in\n no shutdown\naccess-list 10 permit any\nrouter ospf 1\n router-id 1.1.1.1\n network 10.0.0.0 0.0.0.255 area 0',
        R2: 'interface g0/0\n ip address 10.0.0.2 255.255.255.0\n no shutdown\nrouter ospf 1\n router-id 2.2.2.2\n network 10.0.0.0 0.0.0.255 area 0',
      },
    }).topo;
    const s = priv(t, 'R1');
    expect(s.input('show ip interface g0/0').text).toMatch(/GigabitEthernet0\/0 is up, line protocol is up\n {2}Internet address is 10\.0\.0\.1\/24[\s\S]*Inbound {2}access list is 10/);
    expect(s.input('show interfaces description').text).toMatch(/Gi0\/0\s+up\s+up\s+to LAN/);
    expect(s.input('show protocols').text).toMatch(/Internet Protocol routing is enabled/);
    const db = s.input('show ip ospf database').text;
    expect(db).toMatch(/Router Link States \(Area 0\)[\s\S]*1\.1\.1\.1\s+1\.1\.1\.1[\s\S]*2\.2\.2\.2\s+2\.2\.2\.2/);
    expect(db).toMatch(/Net Link States \(Area 0\)\n\nLink ID[^\n]*\n10\.0\.0\.2\s+2\.2\.2\.2/);
    expect(priv(t, 'S1').input('show spanning-tree summary').text).toMatch(/Switch is in pvst mode\nRoot bridge for: VLAN0001[\s\S]*1 vlan\s+0\s+0\s+0\s+2\s+2/);
  });

  it('PPP and RIP commands are in the Packet Tracer style lab', () => {
    const t = emptyTopology();
    const r = createDevice(t, 'router', { name: 'R' });
    t.devices[r.id] = r;
    expect(applyConfig(t, r.id, 'interface s0/1/0\n encapsulation ppp\n ppp authentication chap\nrouter rip\n version 2\n network 10.0.0.0\n no auto-summary')).toEqual([]);
  });
});
