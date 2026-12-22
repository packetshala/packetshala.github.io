import { describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
});
vi.stubGlobal('document', { documentElement: { classList: { toggle: () => {} } } });

const { useSim } = await import('../store');
const { emptyTopology } = await import('../../engine/devices');
const { hostIface } = await import('../../engine/compute');
const { buildNetworkContext } = await import('../aiContext');

function lan() {
  useSim.getState().load(emptyTopology(), { projectId: null, projectName: 'Home lab', mission: null });
  const r = useSim.getState().addDevice('router', 0, 0);
  const p = useSim.getState().addDevice('pc', 0, 200);
  const t = useSim.getState().topo;
  const ri = t.devices[r].interfaces[0].name;
  expect(useSim.getState().connect(r, ri, p, t.devices[p].interfaces[0].name, 'copper-cross')).toBeNull();
  useSim.getState().mutate((t) => {
    const i = t.devices[r].interfaces[0];
    i.ip = '192.168.1.1';
    i.mask = '255.255.255.0';
    i.shutdown = false;
    const pc = t.devices[p];
    pc.host = { ...pc.host!, dhcp: false, gateway: '192.168.1.1' };
    const n = hostIface(pc)!;
    n.ip = '192.168.1.10';
    n.mask = '255.255.255.0';
  });
  return { r, p };
}

describe('AI network snapshot', () => {
  it('describes devices, addresses, cables and running-configs', () => {
    const { r, p } = lan();
    const s = useSim.getState();
    const R = s.topo.devices[r].name;
    const P = s.topo.devices[p].name;
    const text = buildNetworkContext(s.topo, { projectName: s.projectName, selected: p });
    expect(text).toContain('Project: Home lab');
    expect(text).toContain(`Device open in the side panel: ${P}`);
    expect(text).toMatch(/Gi0\/0 \| up \| 192\.168\.1\.1 255\.255\.255\.0 \| -> PC\S* \S+ \(Cross\)/);
    expect(text).toContain('IP settings: static, IP 192.168.1.10 255.255.255.0, gateway 192.168.1.1');
    expect(text).toContain(`hostname ${R}`);
    expect(text).toContain(' ip address 192.168.1.1 255.255.255.0');
    expect(text).toMatch(/Copper crossover/);
    // the selected device comes first
    expect(text.indexOf(`### ${P}`)).toBeLessThan(text.indexOf(`### ${R}`));
    // a shut interface shows as admin down
    useSim.getState().mutate((t) => void (t.devices[r].interfaces[0].shutdown = true));
    expect(buildNetworkContext(useSim.getState().topo)).toMatch(/Gi0\/0 \| admin down/);
  });

  it('stays under the size limit by leaving out running-configs', () => {
    lan();
    const full = buildNetworkContext(useSim.getState().topo);
    const small = buildNetworkContext(useSim.getState().topo, { limit: full.length - 50 });
    expect(small).not.toContain('Running-config');
    expect(small).toContain('running-configs left out');
    expect(buildNetworkContext(useSim.getState().topo, { limit: 200 }).length).toBeLessThan(260);
  });

  it('an empty canvas says so', () => {
    useSim.getState().load(emptyTopology(), { projectId: null, projectName: 'x', mission: null });
    expect(buildNetworkContext(useSim.getState().topo)).toContain('The canvas is empty');
  });
});
