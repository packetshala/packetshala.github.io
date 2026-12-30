import { describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
vi.stubGlobal('document', { documentElement: { classList: { toggle: () => {} } } });

const { useSim, fileTopo } = await import('../store');
const { buildFlow } = await import('../../components/topology/Canvas');
const { findDevices } = await import('../../components/topology/CanvasTools');
const { buildScenario, cloneTopology } = await import('../../engine/scenario');
const { makeCluster, moveCluster, openCluster, shownAs } = await import('../../engine/clusters');
const { snapTo, arrange } = await import('../arrange');
const { lean, packText, unpackText, readShared, shareLink } = await import('../share');
const { addPic } = await import('../pics');
const { saveTemplate, fromTemplate, useTemplates } = await import('../templates');
const { printHtml } = await import('../printing');
const { configLines, factoryReset, loadStartup, mergeConfig, startupText } = await import('../../engine/configfile');
const { runningConfig } = await import('../../engine/cli/runconfig');
const { ping } = await import('../../engine/sim');
const { saveStartup } = await import('../../engine/cli/ios');
const { powerOff, powerOn } = await import('../../engine/hwops');

const M = '255.255.255.0';
const net = () => {
  const r = buildScenario({
    devices: [
      { id: 'R1', type: 'router', x: 0, y: 0 },
      { id: 'SW1', type: 'switch', x: 0, y: 200 },
      { id: 'PC1', type: 'pc', x: -100, y: 400 },
      { id: 'PC2', type: 'pc', x: 100, y: 400 },
    ],
    links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['PC1', 'fa0', 'SW1', 'f0/1'], ['PC2', 'fa0', 'SW1', 'f0/2']],
    config: { R1: `interface g0/0\n ip address 10.0.0.1 ${M}\n no shutdown` },
    hosts: { PC1: { ip: '10.0.0.11', mask: M, gw: '10.0.0.1' }, PC2: { ip: '10.0.0.12', mask: M, gw: '10.0.0.1' } },
  } as never);
  expect(r.errors).toEqual([]);
  return r.topo;
};
const opts = { showIps: true, showPorts: true, selected: null, selectedLink: null, connecting: false };
const PNG = 'data:image/png;base64,AAAA';

describe('clusters', () => {
  it('a closed cluster replaces its devices and hides the cables inside', () => {
    const t = net();
    const c = makeCluster(t, ['SW1', 'PC1', 'PC2'])!;
    t.rev++;
    expect(shownAs(t, 'PC1')).toBe(c.id);
    const f = buildFlow(t, opts);
    expect(f.nodes.map((n) => n.id).sort()).toEqual(['R1', c.id].sort());
    expect(f.edges).toHaveLength(1);
    expect([f.edges[0].source, f.edges[0].target].sort()).toEqual(['R1', c.id].sort());
    expect(ping(t, 'PC1', '10.0.0.1').ok).toBe(true);
    const x = t.devices.PC1.x;
    moveCluster(t, c, c.x + 50, c.y);
    expect(t.devices.PC1.x).toBe(x + 50);
    openCluster(t, c, true);
    t.rev++;
    expect(buildFlow(t, opts).nodes).toHaveLength(5);
    expect(makeCluster(t, ['PC1', 'R1'])).toBeUndefined(); // PC1 is in a cluster already
  });
  it('deleting a closed cluster deletes its devices, undo brings all back', () => {
    const s = useSim.getState();
    s.load(net());
    s.mutate((t) => void makeCluster(t, ['PC1', 'PC2']));
    const id = useSim.getState().topo.clusters![0].id;
    s.removeMany([], [], [id]);
    expect(Object.keys(useSim.getState().topo.devices)).toEqual(['R1', 'SW1']);
    expect(useSim.getState().topo.clusters).toBeUndefined();
    s.undo();
    expect(Object.keys(useSim.getState().topo.devices)).toHaveLength(4);
    expect(useSim.getState().topo.clusters).toHaveLength(1);
  });
});

describe('arrange', () => {
  it('guides: a device near the line of another one jumps into it', () => {
    const o = [{ id: 'a', x: 100, y: 100, w: 60 }];
    expect(snapTo({ id: 'b', x: 304, y: 105, w: 60 }, o)).toMatchObject({ x: 304, y: 100, gy: 127 });
    expect(snapTo({ id: 'b', x: 304, y: 130, w: 60 }, o).gy).toBeUndefined();
    expect(snapTo({ id: 'b', x: 92, y: 300, w: 80 }, o)).toMatchObject({ x: 90, gx: 130 }); // middle to middle
  });
  it('row, column and grid', () => {
    const l = [{ id: 'a', x: 0, y: 0, w: 60 }, { id: 'b', x: 10, y: 50, w: 60 }, { id: 'c', x: 500, y: 100, w: 60 }];
    expect(arrange('row', l)).toEqual([{ id: 'a', x: 0, y: 50 }, { id: 'b', x: 250, y: 50 }, { id: 'c', x: 500, y: 50 }]);
    expect(new Set(arrange('column', l).map((p) => p.x)).size).toBe(1);
    expect(arrange('grid', l)).toHaveLength(3);
    expect(arrange('row', l.slice(0, 1))).toEqual([]);
  });
});

describe('pictures', () => {
  it('kept once, not in undo steps, and only real pictures are accepted', () => {
    const s = useSim.getState();
    s.load(net());
    s.snapshot();
    s.mutate((t) => {
      t.devices.R1.icon = addPic(t, PNG);
      t.devices.PC1.icon = addPic(t, PNG);
    });
    expect(Object.keys(useSim.getState().topo.pics!)).toHaveLength(1);
    s.snapshot();
    expect(useSim.getState().past.at(-1)).not.toContain('base64');
    s.mutate((t) => void delete t.devices.R1.icon);
    s.undo();
    expect(useSim.getState().topo.pics![useSim.getState().topo.devices.R1.icon!]).toBe(PNG);
    const bad = fileTopo(useSim.getState().topo);
    bad.pics!.x = 'https://example.com/a.png';
    bad.devices.PC2.icon = 'x';
    s.load(bad);
    expect(Object.values(useSim.getState().topo.pics!)).toEqual([PNG]);
  });
});

describe('share by link', () => {
  it('packs and unpacks the network; damaged links are refused', async () => {
    const t = net();
    saveStartup(t.devices.R1);
    t.devices.R1.icon = addPic(t, PNG);
    const url = await shareLink(t, 'My net');
    expect(url.startsWith('https://packetshala.github.io/app/#/open/')).toBe(true);
    expect(url).toMatch(/^[\w:/.#-]+$/);
    const code = url.split('/open/')[1];
    const r = await readShared(code);
    expect(r.name).toBe('My net');
    expect(r.topology.pics).toBeUndefined();
    expect(ping(r.topology, 'PC1', '10.0.0.12').ok).toBe(true);
    expect(startupText(r.topology.devices.R1)).toBe(startupText(t.devices.R1));
    expect(lean(t, true).pics).toBeDefined();
    await expect(readShared(code.slice(0, 200))).rejects.toThrow('not complete');
    await expect(readShared(await packText('{"a":1}'))).rejects.toThrow('does not contain');
    expect(await unpackText(await packText('नमस्ते ✓'))).toBe('नमस्ते ✓');
  });
});

describe('templates', () => {
  it('a device with modules and configuration comes back with new MAC addresses', () => {
    const t = net();
    saveTemplate(t, t.devices.R1, 'Branch');
    saveTemplate(t, t.devices.R1, 'Branch');
    expect(useTemplates.getState().list).toHaveLength(1);
    const d = fromTemplate(t, useTemplates.getState().list[0], 300, 0);
    t.devices[d.id] = d;
    expect(d.name).not.toBe('R1');
    expect(d.interfaces.find((i) => i.name === 'GigabitEthernet0/0')!.ip).toBe('10.0.0.1');
    const macs = Object.values(t.devices).flatMap((x) => x.interfaces.map((i) => i.mac));
    expect(d.interfaces.some((i) => t.devices.R1.interfaces.some((j) => j.mac === i.mac))).toBe(false);
    expect(macs.length).toBeGreaterThan(10);
  });
});

describe('find, print, configuration files', () => {
  it('finds by name, address and MAC', () => {
    const t = net();
    expect(findDevices(t, 'pc').map((h) => h.name)).toEqual(['PC1', 'PC2']);
    expect(findDevices(t, '10.0.0.12').map((h) => h.name)).toEqual(['PC2']);
    expect(findDevices(t, t.devices.SW1.interfaces[0].mac).map((h) => h.name)).toEqual(['SW1']);
    expect(findDevices(t, '')).toEqual([]);
  });
  it('the printed page holds addresses, cables and configurations, and no foreign HTML', () => {
    const t = net();
    const h = printHtml(t, '<img src=x>', { tables: true, configs: true });
    expect(h).toContain('&lt;img src=x&gt;');
    expect(h).toContain('<td>10.0.0.11</td>');
    expect(h).toContain('R1: running-config');
  });
  it('export, load as startup-config, merge, factory reset', () => {
    const t = net();
    const text = runningConfig(t.devices.R1);
    const t2 = cloneTopology(net());
    const r = t2.devices.R1;
    factoryReset(t2, r);
    expect(r.interfaces[0].ip).toBeUndefined();
    expect(r.startup).toBeNull();
    expect(loadStartup(t2, r, text)).toEqual([]);
    expect(r.interfaces[0].ip).toBeUndefined(); // only after a new start
    powerOff(t2, r);
    powerOn(t2, r);
    expect(r.interfaces.find((i) => i.name === 'GigabitEthernet0/0')!.ip).toBe('10.0.0.1');
    expect(mergeConfig(t2, r, 'R1#show running-config\r\nBuilding configuration...\r\n!\r\nip route 0.0.0.0 0.0.0.0 10.0.0.2\r\nend\r\n')).toEqual([]);
    expect(r.ios!.staticRoutes).toHaveLength(1);
    expect(mergeConfig(t2, r, 'nonsense here')).toHaveLength(1);
    expect(configLines('Current configuration : 5 bytes\nhostname A')).toBe('hostname A');
    // a switch loses its VLANs
    const s = t2.devices.SW1;
    mergeConfig(t2, s, 'vlan 10\n name X');
    expect(s.ios!.vlans[10]).toBeDefined();
    factoryReset(t2, s);
    expect(s.ios!.vlans[10]).toBeUndefined();
  });
});
