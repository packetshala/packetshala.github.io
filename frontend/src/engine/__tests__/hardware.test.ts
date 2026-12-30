import { describe, expect, it } from 'vitest';
import { createDevice, emptyTopology, findIface } from '../devices';
import { HW_MODELS, HW_MODULES, hardwarePorts, defaultHw, moduleFits } from '../hardware';
import { changeModel, insertModule, powerOff, powerOn, removeModule } from '../hwops';
import { applyConfig } from '../scenario';
import { getState } from '../compute';
import { key } from '../l2';
import { Session } from '../cli/session';

describe('hardware catalogue', () => {
  it('every model builds unique port names and default devices keep the classic ports', () => {
    for (const m of HW_MODELS) {
      const names = hardwarePorts(defaultHw(m.type, m.id)).map((p) => p.name);
      expect(new Set(names).size).toBe(names.length);
      // every module in every compatible slot gives unique names too
      for (const s of m.slots)
        for (const mod of HW_MODULES.filter((x) => moduleFits(s, x))) {
          const all = hardwarePorts({ model: m.id, modules: { [s.id]: mod.id } }).map((p) => p.name);
          expect(new Set(all).size).toBe(all.length);
        }
    }
    const t = emptyTopology();
    const r = createDevice(t, 'router');
    expect(r.interfaces.map((i) => i.name)).toEqual(['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2', 'Serial0/1/0', 'Serial0/1/1']);
    expect(createDevice(t, 'switch').interfaces.length).toBe(27);
  });

  it('modules need power off, add real interface names and keep config', () => {
    const t = emptyTopology();
    const r = createDevice(t, 'router', { model: '4321' });
    t.devices[r.id] = r;
    expect(findIface(r, 'g0/0/1')).toBeTruthy();
    expect(insertModule(t, r, '0/1', 'NIM-2T')).toMatch(/power off/);
    applyConfig(t, r.id, 'interface g0/0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown');
    powerOff(t, r);
    expect(insertModule(t, r, '0/1', 'HWIC-2T')).toMatch(/does not fit/);
    expect(insertModule(t, r, '0/1', 'NIM-2T')).toBeNull();
    expect(findIface(r, 'Serial0/1/1')).toBeTruthy();
    expect(findIface(r, 'g0/0/0')?.ip).toBe('10.0.0.1');
    expect(removeModule(t, r, '0/1')).toBeNull();
    expect(findIface(r, 'Serial0/1/0')).toBeUndefined();
  });

  it('power cycle loses unsaved config and power off brings links down', () => {
    const t = emptyTopology();
    const a = createDevice(t, 'router', { name: 'R1' });
    const b = createDevice(t, 'router', { name: 'R2', model: '1841' });
    t.devices[a.id] = a;
    t.devices[b.id] = b;
    expect(b.interfaces[0].name).toBe('FastEthernet0/0');
    t.links.push({ id: 'l1', a: { device: a.id, iface: 'GigabitEthernet0/0' }, b: { device: b.id, iface: 'FastEthernet0/0' }, cable: 'copper-cross' });
    applyConfig(t, a.id, 'interface g0/0\n no shutdown');
    applyConfig(t, b.id, 'interface fa0/0\n no shutdown');
    t.rev++;
    expect(getState(t).up.get(key(a.id, 'GigabitEthernet0/0'))?.line).toBe(true);
    powerOff(t, b);
    expect(getState(t).up.get(key(a.id, 'GigabitEthernet0/0'))?.line).toBe(false);
    powerOn(t, b); // no startup-config -> interfaces back to default (shutdown)
    expect(findIface(b, 'fa0/0')?.shutdown).toBe(true);
    expect(getState(t).up.get(key(a.id, 'GigabitEthernet0/0'))?.line).toBe(false);
  });

  it('changing model drops vanished ports and their links; show inventory lists modules', () => {
    const t = emptyTopology();
    const r = createDevice(t, 'router', { name: 'R1' });
    const s = createDevice(t, 'switch', { name: 'S1' });
    t.devices[r.id] = r;
    t.devices[s.id] = s;
    t.links.push({ id: 'l1', a: { device: r.id, iface: 'GigabitEthernet0/2' }, b: { device: s.id, iface: 'FastEthernet0/1' }, cable: 'copper-straight' });
    const removed = changeModel(t, r, '1941');
    expect(removed).toContain('GigabitEthernet0/2');
    expect(t.links.length).toBe(0);
    expect(r.model).toBe('Cisco 1941');
    const sess = new Session(t, r.id);
    sess.input('enable');
    expect(sess.input('show inventory').text).toContain('Cisco 1941');
  });
});

describe('models for every device type', () => {
  it('ids are unique and every type has a default model with drawings data', async () => {
    const { DEFAULT_MODEL, modelsFor, portsDriven } = await import('../hardware');
    const ids = HW_MODELS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [t, id] of Object.entries(DEFAULT_MODEL)) {
      const list = modelsFor(t === 'celltower' || t === 'homegateway' ? 'wrouter' : (t as never)); // a cell tower is built like a home router
      expect(list.some((m) => m.id === id)).toBe(true);
      if (!portsDriven(t as never)) for (const m of list) expect(m.body, m.id).toBeTruthy();
    }
  });

  it('simulated ports of host / wireless / WAN models exist on a device created with that model', () => {
    const t = emptyTopology();
    for (const m of HW_MODELS) {
      const d = createDevice(t, m.type, { model: m.id });
      expect(d.model).toBe(m.name);
      for (const p of m.ports.filter((x) => x.simulated !== false)) expect(d.interfaces.some((i) => i.name === p.name), `${m.id} ${p.name}`).toBe(true);
    }
  });

  it('a PC can be powered off and its link goes down; changing a PC model keeps its config', () => {
    const t = emptyTopology();
    const pc = createDevice(t, 'pc', { model: 'OptiPlex7010' });
    const sw = createDevice(t, 'switch');
    t.devices[pc.id] = pc;
    t.devices[sw.id] = sw;
    t.links.push({ id: 'l1', a: { device: pc.id, iface: 'FastEthernet0' }, b: { device: sw.id, iface: 'FastEthernet0/1' }, cable: 'copper-straight' });
    t.rev++;
    expect(getState(t).up.get(key(sw.id, 'FastEthernet0/1'))?.line).toBe(true);
    powerOff(t, pc);
    t.rev++;
    expect(getState(t).up.get(key(sw.id, 'FastEthernet0/1'))?.line).toBe(false);
    powerOn(t, pc);
    const nic = pc.interfaces.find((i) => i.name === 'FastEthernet0')!;
    nic.ip = '10.0.0.5';
    changeModel(t, pc, 'ThinkCentreM70q');
    expect(pc.model).toContain('ThinkCentre');
    expect(pc.interfaces.find((i) => i.name === 'FastEthernet0')?.ip).toBe('10.0.0.5');
    expect(t.links).toHaveLength(1);
  });
});

describe('Sophos XGS firewalls', () => {
  it('XGS 128 has Port1-Port10 (9 x 2.5GE + SFP) and the CLI accepts "interface port1"; "po1" stays Port-channel', async () => {
    const { normalizeIfName } = await import('../devices');
    const t = emptyTopology();
    const fw = createDevice(t, 'firewall', { model: 'XGS128' });
    t.devices[fw.id] = fw;
    const names = fw.interfaces.map((i) => i.name);
    for (let i = 1; i <= 10; i++) expect(names).toContain(`Port${i}`);
    expect(fw.interfaces.find((i) => i.name === 'Port1')?.bandwidth).toBe(2500000);
    expect(normalizeIfName('po1')).toBe('Port-channel1');
    expect(normalizeIfName('port3')).toBe('Port3');
    const s = new Session(t, fw.id);
    s.input('enable');
    s.input('configure terminal');
    s.input('interface port1');
    s.input('ip address 10.1.1.1 255.255.255.0');
    s.input('no shutdown');
    s.input('end');
    expect(fw.interfaces.find((i) => i.name === 'Port1')?.ip).toBe('10.1.1.1');
  });
});
