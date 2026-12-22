import { describe, it, expect } from 'vitest';
import { buildScenario } from '../scenario';
import { ping } from '../sim';
import { dhcpRenew, httpGet } from '../services';

describe('wireless router (home router)', () => {
  it('gives DHCP to LAN PC and wireless laptop and NATs to Internet', () => {
    const { topo: t, errors } = buildScenario({
      devices: [
        { id: 'HomeRouter', type: 'wrouter', x: 0, y: 0 },
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
        { id: 'Laptop1', type: 'laptop', x: 0, y: 0 },
        { id: 'Internet', type: 'internet', x: 0, y: 0 },
      ],
      links: [
        ['PC1', 'FastEthernet0', 'HomeRouter', 'Ethernet1'],
        ['HomeRouter', 'Internet', 'Internet', 'Ethernet0'],
      ],
      wrouter: { HomeRouter: { wanIp: '203.0.113.2', wanMask: '255.255.255.252', wanGateway: '203.0.113.1' } },
    });
    expect(errors).toEqual([]);
    const pc = Object.values(t.devices).find((d) => d.name === 'PC1')!;
    const lap = Object.values(t.devices).find((d) => d.name === 'Laptop1')!;
    lap.wifi = { ssid: 'Home-WiFi', password: 'packetshala123' };
    t.rev++;
    const r1 = dhcpRenew(t, pc.id);
    expect(r1.ok, JSON.stringify(r1)).toBe(true);
    const r2 = dhcpRenew(t, lap.id);
    expect(r2.ok, JSON.stringify(r2)).toBe(true);
    const p = ping(t, pc.id, '8.8.8.8');
    expect(p.ok, p.reason).toBe(true);
    const p2 = ping(t, lap.id, '192.168.0.1');
    expect(p2.ok, p2.reason).toBe(true);
    const h = httpGet(t, lap.id, 'http://www.example.com');
    expect(h.ok, JSON.stringify(h)).toBe(true);
  });
});
