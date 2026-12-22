import { describe, expect, it } from 'vitest';
import { buildScenario } from '../../../engine/scenario';
import { deviceSummary, fitRows, NOT_SET, type PortRow } from '../deviceInfo';

// PC1 - SW1 - R1 = (serial) = R2
function net() {
  return buildScenario(
    {
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'R2', type: 'router', x: 0, y: 0 },
        { id: 'SW1', type: 'switch', x: 0, y: 0 },
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
      ],
      links: [
        ['R1', 'g0/0', 'SW1', 'g0/1'],
        ['R1', 's0/1/0', 'R2', 's0/1/0'],
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
      ],
      config: {
        R1: 'interface g0/0\n ip address 192.168.1.1 255.255.255.0\n ipv6 address 2001:db8:1::1/64\n no shutdown\ninterface s0/1/0\n ip address 10.0.0.1 255.255.255.252\n no shutdown',
        R2: 'interface s0/1/0\n ip address 10.0.0.2 255.255.255.252\n no shutdown',
        SW1: 'vlan 10\ninterface fa0/1\n switchport mode access\n switchport access vlan 10\ninterface g0/1\n switchport mode trunk\ninterface fa0/5\n shutdown',
      },
      hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' } },
    },
    { strict: true },
  ).topo;
}

describe('device mouse-over card (Packet Tracer style)', () => {
  it('router: every port with link, IPv4, IPv6, MAC and the device at the other end', () => {
    const t = net();
    const s = deviceSummary(t, t.devices.R1);
    expect(s.name).toBe('R1');
    expect(s.model).toMatch(/2911/);
    expect(s.showVlan).toBe(true);
    expect(s.showIpv6).toBe(true);
    // all ports are listed, not only the cabled ones
    expect(s.rows.length).toBe(t.devices.R1.interfaces.length);
    const g0 = s.rows.find((r) => r.port === 'GigabitEthernet0/0')!;
    expect(g0).toMatchObject({ link: 'Up', vlan: '--', ip: '192.168.1.1/24', ipv6: '2001:DB8:1::1/64', peer: 'SW1 Gi0/1' });
    expect(g0.mac).toMatch(/^[0-9A-F]{4}\.[0-9A-F]{4}\.[0-9A-F]{4}$/);
    const se = s.rows.find((r) => r.port === 'Serial0/1/0')!;
    expect(se).toMatchObject({ link: 'Up', ip: '10.0.0.1/30', mac: NOT_SET, peer: 'R2 Se0/1/0' });
    const free = s.rows.find((r) => r.port === 'GigabitEthernet0/2')!;
    expect(free).toMatchObject({ ip: NOT_SET, ipv6: NOT_SET, peer: '', used: false });
    expect(free.link).not.toBe('Up');
  });

  it('switch: VLAN of access ports, Trunk, shutdown ports; no IPv6 column', () => {
    const t = net();
    const s = deviceSummary(t, t.devices.SW1);
    expect(s.showVlan).toBe(true);
    expect(s.showIpv6).toBe(false);
    expect(s.rows.find((r) => r.port === 'FastEthernet0/1')).toMatchObject({ vlan: '10', link: 'Up', peer: 'PC1 Fa0' });
    expect(s.rows.find((r) => r.port === 'GigabitEthernet0/1')).toMatchObject({ vlan: 'Trunk', peer: 'R1 Gi0/0' });
    expect(s.rows.find((r) => r.port === 'FastEthernet0/5')).toMatchObject({ vlan: '1', link: 'Admin down' });
    expect(s.rows.find((r) => r.port === 'Vlan1')).toMatchObject({ vlan: '1', ip: NOT_SET });
  });

  it('PC: address, gateway and DNS; no VLAN column', () => {
    const t = net();
    const s = deviceSummary(t, t.devices.PC1);
    expect(s.showVlan).toBe(false);
    expect(s.rows[0]).toMatchObject({ ip: '192.168.1.10/24', link: 'Up', peer: 'SW1 Fa0/1' });
    expect(Object.fromEntries(s.extra)).toMatchObject({ 'IPv4 settings': 'Static', Gateway: '192.168.1.1', 'DNS Server': NOT_SET });
  });

  it('powered-off router shows every port down', () => {
    const t = net();
    t.devices.R1.hw!.off = true;
    t.rev++;
    const s = deviceSummary(t, t.devices.R1);
    expect(s.off).toBe(true);
    expect(s.rows.every((r) => r.link === 'Down' || r.link === 'Admin down')).toBe(true);
  });

  it('when space is short, cabled and addressed ports are kept, in port order', () => {
    const row = (port: string, used: boolean) => ({ port, used }) as PortRow;
    const rows = [row('a', false), row('b', true), row('c', false), row('d', true), row('e', false)];
    expect(fitRows(rows, 10)).toEqual({ shown: rows, hidden: 0 });
    const f = fitRows(rows, 3);
    expect(f.shown.map((r) => r.port)).toEqual(['a', 'b', 'd']);
    expect(f.hidden).toBe(2);
  });
});
