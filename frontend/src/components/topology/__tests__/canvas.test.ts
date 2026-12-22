import { describe, expect, it, vi } from 'vitest';

// the store keeps the workspace in localStorage; give node a tiny one
const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
});
vi.stubGlobal('document', { documentElement: { classList: { toggle: () => {} } } });

const { exitDistance, buildFlow } = await import('../Canvas');
const { edgeLayout, midLabelOffset } = await import('../edgeLabels');
const { buildScenario, applyConfig } = await import('../../../engine/scenario');
const { useSim } = await import('../../../lib/store');
const { emptyTopology } = await import('../../../engine/devices');

type FakeNode = Parameters<typeof exitDistance>[0];
const node = (x: number, y: number, w: number, h: number) => ({ internals: { positionAbsolute: { x, y } }, measured: { width: w, height: h } }) as unknown as FakeNode;

describe('link labels stay clear of device labels', () => {
  it('a cable going down leaves below the name and IP lines, not just the icon', () => {
    // router with a name and an IP line: icon is 54 high, the whole node 92 high
    const n = node(0, 0, 140, 92);
    const c = { x: 70, y: 27 };
    expect(exitDistance(n, c, { x: 0, y: 1 })).toBeCloseTo(92 - 27);
    // sideways the cable only has to clear the icon
    expect(exitDistance(n, c, { x: 1, y: 0 })).toBeCloseTo(27);
    // going up: top of the icon
    expect(exitDistance(n, c, { x: 0, y: -1 })).toBeCloseTo(27);
  });

  it('port labels sit after the link light and never cross each other', () => {
    const L = edgeLayout(300, 65, 27, 'Fa0/0', 'Fa0', 0, 1);
    expect(L.dotA).toBeGreaterThan(65);
    expect(L.la - 7.5).toBeGreaterThan(L.dotA); // label edge after the light
    expect(L.la + 7.5).toBeLessThan(300 - L.lb - 7.5);
    expect(L.sideA).toBe(0);
  });

  it('on a short cable the labels move beside the cable, on opposite sides', () => {
    const L = edgeLayout(110, 65, 27, 'Fa0/0', 'Fa0', 0, 1);
    expect(L.sideA).toBeGreaterThan(0);
    expect(L.sideB).toBeLessThan(0);
  });
});

describe('canvas editing: undo, copy / paste, delete, notes', () => {
  it('undo and redo device placement, cables and deletes', () => {
    const s = useSim.getState();
    s.load(emptyTopology(), { projectId: null, projectName: 't', mission: null });
    const r = useSim.getState().addDevice('router', 0, 0);
    const p = useSim.getState().addDevice('pc', 0, 200);
    const t = useSim.getState().topo;
    const ri = t.devices[r].interfaces[0].name;
    const pi = t.devices[p].interfaces[0].name;
    expect(useSim.getState().connect(r, ri, p, pi, 'copper-cross')).toBeNull();
    expect(useSim.getState().topo.links).toHaveLength(1);

    useSim.getState().removeMany([p], []);
    expect(Object.keys(useSim.getState().topo.devices)).toHaveLength(1);
    expect(useSim.getState().topo.links).toHaveLength(0);

    expect(useSim.getState().undo()).toBe(true); // delete undone, cable is back
    expect(Object.keys(useSim.getState().topo.devices)).toHaveLength(2);
    expect(useSim.getState().topo.links).toHaveLength(1);
    expect(useSim.getState().undo()).toBe(true); // cable undone
    expect(useSim.getState().topo.links).toHaveLength(0);
    expect(useSim.getState().redo()).toBe(true);
    expect(useSim.getState().topo.links).toHaveLength(1);
  });

  it('copy / paste keeps cables between copied devices, gives new names and clears IPs', () => {
    const st = useSim.getState();
    st.load(emptyTopology(), { projectId: null, projectName: 't', mission: null });
    const r = useSim.getState().addDevice('router', 0, 0);
    const p = useSim.getState().addDevice('pc', 0, 200);
    const t = useSim.getState().topo;
    t.devices[r].interfaces[0].ip = '192.168.1.1';
    t.devices[r].interfaces[0].mask = '255.255.255.0';
    useSim.getState().connect(r, t.devices[r].interfaces[0].name, p, t.devices[p].interfaces[0].name, 'copper-cross');

    expect(useSim.getState().copyDevices([r, p])).toBe(2);
    const ids = useSim.getState().pasteDevices();
    expect(ids).toHaveLength(2);
    const t2 = useSim.getState().topo;
    expect(Object.keys(t2.devices)).toHaveLength(4);
    expect(t2.links).toHaveLength(2);
    const names = Object.values(t2.devices).map((d) => d.name);
    expect(new Set(names).size).toBe(4);
    const pastedRouter = ids.map((i) => t2.devices[i]).find((d) => d.type === 'router')!;
    expect(pastedRouter.interfaces[0].ip).toBeUndefined();
    expect(pastedRouter.x).not.toBe(t2.devices[r].x);
    const nl = t2.links[1];
    expect(ids).toContain(nl.a.device);
    expect(ids).toContain(nl.b.device);
  });

  it('notes and renames are undoable; bad names are refused', () => {
    useSim.getState().load(emptyTopology(), { projectId: null, projectName: 't', mission: null });
    const r = useSim.getState().addDevice('router', 0, 0);
    useSim.getState().addNote(10, 10, 'hello');
    expect(useSim.getState().topo.notes).toHaveLength(1);
    expect(useSim.getState().renameDevice(r, 'Core-1')).toBeNull();
    expect(useSim.getState().topo.devices[r].name).toBe('Core-1');
    expect(useSim.getState().renameDevice(r, '1bad')).toMatch(/start with a letter/);
    useSim.getState().undo();
    expect(useSim.getState().topo.devices[r].name).not.toBe('Core-1');
    useSim.getState().undo();
    expect(useSim.getState().topo.notes).toHaveLength(0);
  });
});

describe('addresses on the cables (every router has the same port names)', () => {
  const net = () =>
    buildScenario(
      {
        devices: [
          { id: 'R1', type: 'router', x: 0, y: 0 },
          { id: 'R2', type: 'router', x: 300, y: 0 },
          { id: 'SW1', type: 'switch', x: 0, y: 200 },
          { id: 'PC1', type: 'pc', x: 0, y: 400 },
        ],
        links: [
          ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'],
          ['R1', 'g0/0', 'SW1', 'g0/1'],
          ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ],
        config: {
          R1: 'interface g0/0\n ip address 192.168.10.1 255.255.255.0\n no shutdown\ninterface g0/0.20\n encapsulation dot1q 20\n ip address 192.168.20.1 255.255.255.0\ninterface g0/1\n ip address 10.0.12.1 255.255.255.252\n no shutdown',
          R2: 'interface g0/1\n ip address 10.0.12.2 255.255.255.252\n no shutdown',
        },
        hosts: { PC1: { ip: '192.168.10.10', gw: '192.168.10.1' } },
      },
      { strict: true },
    ).topo;
  const opts = { showIps: true, showPorts: true, selected: null, selectedLink: null, connecting: false };
  const edgeOf = (f: ReturnType<typeof buildFlow>, a: string, b: string) => f.edges.find((e) => [e.source, e.target].sort().join() === [a, b].sort().join())!.data!;
  const ipsOf = (f: ReturnType<typeof buildFlow>, id: string) => (f.nodes.find((n) => n.id === id)!.data as { ips: string[] }).ips;

  it('router ports get ".1" at their cable end and the subnet in the middle; PCs keep theirs under the name', () => {
    const f = buildFlow(net(), opts);
    const rr = edgeOf(f, 'R1', 'R2');
    expect(rr.net).toBe('10.0.12.0/30');
    expect([rr.ipA, rr.ipB].map((x) => x?.host).sort()).toEqual(['.1', '.2']);
    expect([rr.ipA, rr.ipB].map((x) => x?.full).sort()).toEqual(['10.0.12.1/30', '10.0.12.2/30']);
    const lan = edgeOf(f, 'R1', 'SW1');
    expect(lan.net).toBe('192.168.10.0/24');
    expect(edgeOf(f, 'PC1', 'SW1').net).toBeUndefined();
    // addresses on a cable are not repeated under the router; the sub-interface (no cable of its own) stays
    expect(ipsOf(f, 'R1')).toEqual(['Gi0/0.20 192.168.20.1/24']);
    expect(ipsOf(f, 'PC1')).toEqual(['192.168.10.10/24']);
  });

  it('with port labels off the addresses stay under the router; with IPs off nothing is shown', () => {
    const t = net();
    const noPorts = buildFlow(t, { ...opts, showPorts: false });
    expect(ipsOf(noPorts, 'R1')).toHaveLength(3);
    expect(edgeOf(noPorts, 'R1', 'R2').ipA).toBeUndefined();
    expect(edgeOf(noPorts, 'R1', 'R2').net).toBe('10.0.12.0/30');
    const noIps = buildFlow(t, { ...opts, showIps: false });
    expect(edgeOf(noIps, 'R1', 'R2').net).toBeUndefined();
  });

  it('two ends in different subnets get a warning, except during a practical exam', () => {
    const t = net();
    applyConfig(t, 'R2', 'interface g0/1\n ip address 10.0.21.2 255.255.255.252');
    const f = buildFlow(t, opts);
    expect(edgeOf(f, 'R1', 'R2').warn).toMatchObject({ label: 'different subnets' });
    expect(edgeOf(f, 'R1', 'R2').net).toBeUndefined();
    expect(edgeOf(buildFlow(t, { ...opts, exam: true }), 'R1', 'R2').warn).toBeUndefined();
  });

  it('the subnet label sits beside the cable, clear of the port labels', () => {
    // flat cable, port labels on the cable: above it, and out past the labels it would overlap
    const L = edgeLayout(300, 30, 30, 'Gi0/1 .1', 'Gi0/1 .2', 1, 0);
    const o = midLabelOffset('10.0.12.0/30', 300, 30, 30, 1, 0, L.boxes)!;
    expect(o.dx).toBeCloseTo(0);
    expect(o.dy).toBeLessThan(0);
    // short cable with both port labels above it: the subnet goes below
    const S = edgeLayout(150, 27, 27, 'Gi0/0 .1', 'Gi0/1', 1, 0, -1, -1);
    expect(S.sideA).toBeLessThan(0);
    const s = midLabelOffset('192.168.10.0/24', 150, 27, 27, 1, 0, S.boxes)!;
    expect(s.dy).toBeGreaterThan(0);
    // devices almost touching: no room
    expect(midLabelOffset('10.0.12.0/30', 90, 30, 30, 1, 0, [])).toBeNull();
  });
});
