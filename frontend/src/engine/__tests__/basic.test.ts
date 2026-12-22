import { describe, it, expect } from 'vitest';
import { createDevice, emptyTopology, findIface } from '../devices';
import { ping } from '../sim';
import type { Topology } from '../types';

function link(t: Topology, a: string, ai: string, b: string, bi: string) {
  t.links.push({ id: `l${t.links.length}`, a: { device: a, iface: ai }, b: { device: b, iface: bi }, cable: 'copper-straight' });
  t.rev++;
}

describe('basic LAN', () => {
  it('two PCs through a switch can ping', () => {
    const t = emptyTopology();
    const pc1 = createDevice(t, 'pc', { id: 'PC1', name: 'PC1' });
    const pc2 = createDevice(t, 'pc', { id: 'PC2', name: 'PC2' });
    const sw = createDevice(t, 'switch', { id: 'SW1', name: 'SW1' });
    for (const d of [pc1, pc2, sw]) t.devices[d.id] = d;
    link(t, 'PC1', 'FastEthernet0', 'SW1', 'FastEthernet0/1');
    link(t, 'PC2', 'FastEthernet0', 'SW1', 'FastEthernet0/2');
    Object.assign(findIface(pc1, 'FastEthernet0')!, { ip: '192.168.1.10', mask: '255.255.255.0' });
    Object.assign(findIface(pc2, 'FastEthernet0')!, { ip: '192.168.1.20', mask: '255.255.255.0' });
    const r = ping(t, 'PC1', '192.168.1.20', 4);
    expect(r.ok).toBe(true);
    expect(sw.runtime.mac.length).toBe(2);
    expect(pc1.runtime.arp[0].ip).toBe('192.168.1.20');
    const r2 = ping(t, 'PC1', '192.168.1.99', 2);
    expect(r2.ok).toBe(false);
    expect(r2.reason).toMatch(/ARP/);
  });
});
