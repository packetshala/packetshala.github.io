import { describe, expect, it } from 'vitest';
import { createDevice, emptyTopology, findIface } from '../devices';
import { autoConnection, cableProblem, consoleTarget, makeLink, serialRole, validateConnection } from '../cables';
import { applyConfig } from '../scenario';
import { getState } from '../compute';
import { key } from '../l2';
import type { CableType, Topology } from '../types';

function net(...devs: [string, Parameters<typeof createDevice>[1], string?][]) {
  const t = emptyTopology();
  const ids: Record<string, string> = {};
  for (const [name, type, model] of devs) {
    const d = createDevice(t, type, { name, model });
    t.devices[d.id] = d;
    ids[name] = d.id;
  }
  return { t, ids };
}
function link(t: Topology, a: string, ai: string, b: string, bi: string, cable: CableType) {
  const e = validateConnection(t, a, ai, b, bi, cable);
  if (!e) t.links.push(makeLink(`L${t.links.length}`, a, ai, b, bi, cable, t));
  t.rev++;
  return e;
}

describe('cables', () => {
  it('straight-through between two PCs stays down, crossover works', () => {
    const { t, ids } = net(['PC1', 'pc'], ['PC2', 'pc']);
    link(t, ids.PC1, 'FastEthernet0', ids.PC2, 'FastEthernet0', 'copper-straight');
    expect(cableProblem(t, t.links[0])).toMatch(/crossover/);
    expect(getState(t).up.get(key(ids.PC1, 'FastEthernet0'))?.line).toBe(false);
    t.links[0].cable = 'copper-cross';
    t.rev++;
    expect(getState(t).up.get(key(ids.PC1, 'FastEthernet0'))?.line).toBe(true);
  });

  it('Auto-MDIX on a 2911 hides the mistake; a legacy 1841 does not', () => {
    const { t, ids } = net(['PC1', 'pc'], ['R1', 'router'], ['R2', 'router', '1841'], ['PC2', 'pc']);
    applyConfig(t, ids.R1, 'interface g0/0\n no shutdown');
    applyConfig(t, ids.R2, 'interface fa0/0\n no shutdown');
    link(t, ids.PC1, 'FastEthernet0', ids.R1, 'GigabitEthernet0/0', 'copper-straight');
    link(t, ids.PC2, 'FastEthernet0', ids.R2, 'FastEthernet0/0', 'copper-straight');
    const st = getState(t);
    expect(st.up.get(key(ids.R1, 'GigabitEthernet0/0'))?.line).toBe(true);
    expect(st.up.get(key(ids.R2, 'FastEthernet0/0'))?.line).toBe(false);
    expect(st.up.get(key(ids.R2, 'FastEthernet0/0'))?.why).toMatch(/crossover/);
  });

  it('fibre needs SFP ports', () => {
    const { t, ids } = net(['S1', 'l3switch'], ['S2', 'l3switch']);
    expect(link(t, ids.S1, 'GigabitEthernet1/0/1', ids.S2, 'GigabitEthernet1/0/1', 'fiber-mm')).toMatch(/RJ-45/);
    expect(link(t, ids.S1, 'GigabitEthernet1/1/1', ids.S2, 'GigabitEthernet1/1/1', 'fiber-sm')).toBeNull();
    expect(getState(t).up.get(key(ids.S1, 'GigabitEthernet1/1/1'))?.line).toBe(true);
  });

  it('serial DCE end clocks the line, with the default clock rate when none is set', () => {
    const { t, ids } = net(['R1', 'router'], ['R2', 'router']);
    expect(link(t, ids.R1, 'GigabitEthernet0/0', ids.R2, 'Serial0/1/0', 'serial-dce')).toMatch(/serial/i);
    expect(link(t, ids.R1, 'Serial0/1/0', ids.R2, 'Serial0/1/0', 'serial-dte')).toBeNull();
    expect(t.links[0].dce).toBe(ids.R2);
    expect(serialRole(t, ids.R2, 'Serial0/1/0')).toBe('DCE');
    expect(serialRole(t, ids.R1, 'Serial0/1/0')).toBe('DTE');
    expect(serialRole(t, ids.R1, 'Serial0/1/1')).toBe('none');
    applyConfig(t, ids.R1, 'interface s0/1/0\n ip address 10.0.0.1 255.255.255.252\n no shutdown');
    applyConfig(t, ids.R2, 'interface s0/1/0\n ip address 10.0.0.2 255.255.255.252\n no shutdown');
    // no "clock rate" anywhere: the DCE end uses the default 2000000 bps (Packet Tracer / IOS 15)
    let up = getState(t).up.get(key(ids.R1, 'Serial0/1/0'));
    expect(up?.line).toBe(true);
    expect(up?.proto).toBe(true);
    applyConfig(t, ids.R2, 'interface s0/1/0\n clock rate 64000');
    up = getState(t).up.get(key(ids.R1, 'Serial0/1/0'));
    expect(up?.proto).toBe(true);
    expect(findIface(t.devices[ids.R2], 's0/1/0')?.clockRate).toBe(64000);
    // the other end shutting down still takes the line down
    applyConfig(t, ids.R2, 'interface s0/1/0\n shutdown');
    expect(getState(t).up.get(key(ids.R1, 'Serial0/1/0'))?.line).toBe(false);
  });

  it('console cable: PC to router management port, ignored by the data plane', () => {
    const { t, ids } = net(['PC1', 'pc'], ['R1', 'router'], ['S1', 'switch']);
    expect(link(t, ids.R1, '', ids.S1, '', 'console')).toMatch(/PC or laptop/);
    expect(link(t, ids.PC1, '', ids.S1, '', 'usb-console')).toMatch(/no USB console/);
    expect(link(t, ids.R1, '', ids.PC1, '', 'console')).toBeNull();
    expect(t.links[0].a).toEqual({ device: ids.PC1, iface: 'RS-232' });
    expect(consoleTarget(t, ids.PC1)?.device.id).toBe(ids.R1);
    expect(getState(t).links.length).toBe(0);
    expect(link(t, ids.PC1, '', ids.S1, '', 'console')).toMatch(/already used/);
  });

  it('auto picks the right cable', () => {
    const { t, ids } = net(['PC1', 'pc'], ['S1', 'switch'], ['R1', 'router'], ['R2', 'router']);
    const a = autoConnection(t, ids.PC1, ids.S1);
    expect(a).toMatchObject({ cable: 'copper-straight' });
    const b = autoConnection(t, ids.R1, ids.R2);
    expect(b).toMatchObject({ cable: 'copper-cross', ai: 'GigabitEthernet0/0' });
  });
});
