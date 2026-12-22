import { describe, expect, it } from 'vitest';
import { buildScenario, applyConfig } from '../scenario';
import { cliGuide, hostPart, linkAddressing, portPeer, problemText, showsIpOnCable } from '../portmap';
import type { Topology } from '../types';

// PC1 - SW1 - R1 = R2 = R3, every router with the same port names
function net() {
  return buildScenario(
    {
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'R2', type: 'router', x: 0, y: 0 },
        { id: 'R3', type: 'router', x: 0, y: 0 },
        { id: 'SW1', type: 'switch', x: 0, y: 0 },
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
      ],
      links: [
        ['R1', 'g0/0', 'SW1', 'g0/1'],
        ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
        ['R2', 'g0/2', 'R3', 'g0/1', 'copper-cross'],
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
      ],
      config: {
        R1: 'interface g0/0\n ip address 192.168.10.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 10.0.12.1 255.255.255.252\n no shutdown',
        R2: 'interface g0/1\n ip address 10.0.12.2 255.255.255.252\n no shutdown\ninterface g0/2\n ip address 10.0.23.1 255.255.255.252\n no shutdown',
        R3: 'interface g0/1\n ip address 10.0.23.2 255.255.255.252\n no shutdown',
      },
      hosts: { PC1: { ip: '192.168.10.10', gw: '192.168.10.1' } },
    },
    { strict: true },
  ).topo;
}
const link = (t: Topology, a: string, b: string) => t.links.find((l) => [l.a.device, l.b.device].sort().join() === [a, b].sort().join())!;

describe('which addresses sit on each cable', () => {
  it('router to router in one subnet: the network of the cable', () => {
    const t = net();
    const x = linkAddressing(t, link(t, 'R1', 'R2'));
    expect(x.network).toBe('10.0.12.0/30');
    expect(x.problem).toBeUndefined();
    expect(showsIpOnCable(x.a) && showsIpOnCable(x.b)).toBe(true);
  });

  it('router to switch: only the router end has an address', () => {
    const t = net();
    const x = linkAddressing(t, link(t, 'R1', 'SW1'));
    const r1 = x.a.dev!.id === 'R1' ? x.a : x.b;
    const sw = x.a.dev!.id === 'R1' ? x.b : x.a;
    expect(r1.net).toBe('192.168.10.0/24');
    expect(sw.ip).toBeUndefined();
    expect(x.network).toBeUndefined();
  });

  it('a PC keeps its address under its name, not on the cable', () => {
    const t = net();
    const x = linkAddressing(t, link(t, 'PC1', 'SW1'));
    const pc = x.a.dev!.id === 'PC1' ? x.a : x.b;
    expect(pc.ip).toBe('192.168.10.10');
    expect(showsIpOnCable(pc)).toBe(false);
  });

  it('finds the usual mistakes: other subnet, other mask, same address', () => {
    const t = net();
    expect(applyConfig(t, 'R1', 'interface g0/1\n ip address 10.0.21.1 255.255.255.252')).toEqual([]);
    let x = linkAddressing(t, link(t, 'R1', 'R2'));
    expect(x.problem).toBe('subnet');
    expect(problemText(x)).toMatch(/R1 Gi0\/1 is in 10\.0\.21\.0\/30 but R2 Gi0\/1 is in 10\.0\.12\.0\/30|R2 Gi0\/1 is in 10\.0\.12\.0\/30 but R1 Gi0\/1 is in 10\.0\.21\.0\/30/);

    expect(applyConfig(t, 'R1', 'interface g0/1\n ip address 10.0.12.1 255.255.255.0')).toEqual([]);
    x = linkAddressing(t, link(t, 'R1', 'R2'));
    expect(x.problem).toBe('mask');

    expect(applyConfig(t, 'R1', 'interface g0/1\n ip address 10.0.12.2 255.255.255.252')).toEqual([]);
    x = linkAddressing(t, link(t, 'R1', 'R2'));
    expect(x.problem).toBe('same-ip');
  });

  it('host part as Cisco diagrams write it next to a port', () => {
    expect(hostPart('10.0.12.1', 30)).toBe('.1');
    expect(hostPart('192.168.10.1', 24)).toBe('.1');
    expect(hostPart('172.16.16.1', 20)).toBe('.16.1');
    expect(hostPart('172.16.0.1', 16)).toBe('.0.1');
    expect(hostPart('10.0.0.2', 8)).toBe('.0.0.2');
    expect(hostPart('10.0.0.2', 4)).toBe('10.0.0.2');
  });
});

describe('port guide: where does this port go', () => {
  it('names the device and port at the other end, with its address or switch port mode', () => {
    const t = net();
    expect(portPeer(t, 'R1', 'GigabitEthernet0/1')).toMatchObject({ peerPort: 'GigabitEthernet0/1', peerAddr: '10.0.12.2/30' });
    expect(portPeer(t, 'R1', 'GigabitEthernet0/1')!.peer.name).toBe('R2');
    expect(portPeer(t, 'R1', 'GigabitEthernet0/0')).toMatchObject({ peerPort: 'GigabitEthernet0/1', peerL2: 'access VLAN 1' });
    expect(portPeer(t, 'R1', 'GigabitEthernet0/2')).toBeNull();
  });

  it('a sub-interface uses the cable of its physical port', () => {
    const t = net();
    expect(applyConfig(t, 'R1', 'interface g0/0.10\n encapsulation dot1q 10\n ip address 192.168.20.1 255.255.255.0')).toEqual([]);
    const p = portPeer(t, 'R1', 'GigabitEthernet0/0.10');
    expect(p).toMatchObject({ via: 'GigabitEthernet0/0', peerPort: 'GigabitEthernet0/1' });
  });

  it('in interface mode it describes the port being configured, otherwise it lists the cables', () => {
    const t = net();
    const one = cliGuide(t, 'R1', 'if', ['GigabitEthernet0/1']);
    expect(one.current).toEqual([expect.objectContaining({ port: 'Gi0/1', kind: 'cable', peer: 'R2 Gi0/1', peerAddr: '10.0.12.2/30', addr: '10.0.12.1/30' })]);
    const free = cliGuide(t, 'R1', 'if', ['GigabitEthernet0/2']);
    expect(free.current[0]).toMatchObject({ port: 'Gi0/2', kind: 'none' });
    const lo = (() => {
      applyConfig(t, 'R1', 'interface loopback0\n ip address 1.1.1.1 255.255.255.255');
      return cliGuide(t, 'R1', 'if', ['Loopback0']);
    })();
    expect(lo.current[0]).toMatchObject({ kind: 'logical', addr: '1.1.1.1/32' });
    const priv = cliGuide(t, 'R1', 'priv', []);
    expect(priv.current).toEqual([]);
    expect(priv.cabled.map((g) => `${g.port}>${g.peer}`)).toEqual(['Gi0/0>SW1 Gi0/1', 'Gi0/1>R2 Gi0/1']);
    const range = cliGuide(t, 'SW1', 'ifrange', ['FastEthernet0/1', 'FastEthernet0/2']);
    expect(range.current.map((g) => g.kind)).toEqual(['cable', 'none']);
  });
});
