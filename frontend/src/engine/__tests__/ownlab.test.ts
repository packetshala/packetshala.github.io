import { describe, expect, it } from 'vitest';
import { buildScenario, applyConfig, cloneTopology } from '../scenario';
import { configDiff, forStudents, newOwnLab, parseOwnLab, solutionText, suggestChecks, testOwnLab } from '../ownlab';
import { runChecks } from '../checks';
import { labById } from '../../data/labs';
import type { ScenarioSpec } from '../scenario';

const vlanLab: ScenarioSpec = {
  devices: [
    { id: 'R1', type: 'router', x: 300, y: 0 },
    { id: 'SW1', type: 'switch', x: 300, y: 150 },
    { id: 'PC1', type: 'pc', x: 100, y: 300 },
    { id: 'PC2', type: 'pc', x: 300, y: 300 },
    { id: 'PC3', type: 'pc', x: 500, y: 300 },
  ],
  links: [
    ['R1', 'Gi0/0', 'SW1', 'Gi0/1'],
    ['PC1', 'Fa0', 'SW1', 'Fa0/1'],
    ['PC2', 'Fa0', 'SW1', 'Fa0/2'],
    ['PC3', 'Fa0', 'SW1', 'Fa0/3'],
  ],
  hosts: {
    PC1: { ip: '10.0.10.10', mask: '255.255.255.0', gw: '10.0.10.1' },
    PC2: { ip: '10.0.20.10', mask: '255.255.255.0', gw: '10.0.20.1' },
    PC3: { ip: '10.0.20.11', mask: '255.255.255.0', gw: '10.0.20.1' },
  },
};

const solve = (t: ReturnType<typeof cloneTopology>) => {
  applyConfig(t, 'SW1', 'vlan 10\nname SALES\nvlan 20\nname HR\nint fa0/1\nswitchport mode access\nswitchport access vlan 10\nint range fa0/2-3\nswitchport mode access\nswitchport access vlan 20\nint gi0/1\nswitchport mode trunk');
  applyConfig(t, 'R1', 'hostname GW\nint gi0/0\nno shut\nint gi0/0.10\nencapsulation dot1q 10\nip address 10.0.10.1 255.255.255.0\nint gi0/0.20\nencapsulation dot1q 20\nip address 10.0.20.1 255.255.255.0\nend\ncopy running-config startup-config');
  return t;
};

describe('own labs', () => {
  const start = buildScenario(vlanLab, { strict: true }).topo;
  const finish = solve(cloneTopology(start));
  const list = suggestChecks(start, finish);
  const kinds = (k: string) => list.filter((s) => s.check.kind === k);

  it('suggests the checks that the solution makes true', () => {
    expect(list.every((s) => runChecks(finish, [s.check])[0].pass)).toBe(true);
    expect(kinds('vlan').map((s) => s.label)).toEqual(['SW1 has VLAN 10 named SALES', 'SW1 has VLAN 20 named HR']);
    expect(kinds('access')).toHaveLength(3);
    expect(kinds('trunk').map((s) => s.label)).toEqual(['SW1 GigabitEthernet0/1 is trunking']);
    expect(kinds('hostname')[0].label).toBe('Hostname is GW');
    expect(kinds('iface').map((s) => s.label)).toContain('GW GigabitEthernet0/0.10 has 10.0.10.1 255.255.255.0 is up/up');
    // PC2 and PC3 are in one network and could reach each other before
    expect(kinds('ping').map((s) => [s.label, s.todo])).toEqual([
      ['Ping succeeds: PC1 -> PC2', true],
      ['Ping succeeds: PC1 -> PC3', true],
      ['Ping succeeds: PC2 -> PC3', false],
    ]);
    expect(kinds('config').some((s) => s.label === 'GW: encapsulation dot1Q 10')).toBe(true);
  });

  it('tests the lab and writes the solution', () => {
    const lab = { ...newOwnLab(start, 'VLANs'), objective: 'PC1 reaches PC2', finish, checks: list.filter((s) => s.todo && s.group === 'result').map((s) => s.check) };
    const t = testOwnLab(lab);
    expect(t.problems).toEqual([]);
    expect(t.start.some((r) => r.pass)).toBe(false);
    const sol = solutionText(start, finish);
    expect(sol).toContain('switchport access vlan 10');
    expect(sol).toContain('interface GigabitEthernet0/0.10');
    expect(sol).toContain('hostname GW');
    expect(sol).not.toContain('PC1');
    // typing the solution text into the start network solves the lab
    const s = cloneTopology(start);
    for (const m of sol.matchAll(/\*\*(\w+)\*\*\n```\n([\s\S]*?)\n```/g)) applyConfig(s, m[1] === 'GW' ? 'R1' : m[1], m[2]);
    expect(runChecks(s, lab.checks).filter((r) => !r.pass).map((r) => r.label)).toEqual([]);
    expect(testOwnLab({ ...lab, finish: undefined }).problems).toHaveLength(1);
    expect(testOwnLab({ ...lab, start: finish }).problems[0]).toMatch(/nothing to do/);
  });

  it('must-fail pings are found for access lists', () => {
    const f2 = cloneTopology(finish);
    applyConfig(f2, 'R1', 'access-list 101 deny ip 10.0.20.0 0.0.0.255 10.0.10.0 0.0.0.255\naccess-list 101 permit ip any any\nint gi0/0.20\nip access-group 101 in');
    const l = suggestChecks(finish, f2);
    expect(l.filter((s) => s.check.kind === 'ping' && s.todo).map((s) => s.label)).toEqual(['Ping must FAIL: PC1 -> PC2', 'Ping must FAIL: PC1 -> PC3']);
  });

  it('reads and writes lab files, and refuses other files', () => {
    const lab = { ...newOwnLab(start, 'VLANs'), finish, solution: 'secret', checks: list.map((s) => s.check) };
    expect(parseOwnLab(JSON.parse(JSON.stringify(lab)))).toEqual(JSON.parse(JSON.stringify(lab)));
    const st = parseOwnLab(JSON.parse(JSON.stringify(forStudents(lab))))!;
    expect(st.finish).toBeUndefined();
    expect(st.solution).toBeUndefined();
    expect(parseOwnLab(start)).toBeNull();
    expect(parseOwnLab(null)).toBeNull();
    expect(parseOwnLab({ packetshalaLab: 1, start, checks: [{ kind: 'nope' }, { kind: 'ping', from: 'PC1' }, { kind: 'ping', from: 'PC1', to: 'PC2' }] })!.checks).toHaveLength(1);
  });

  it('shows removed lines with "no"', () => {
    expect(configDiff('interface A\n shutdown\n ip address 1.1.1.1 255.0.0.0\nip route x', 'interface A\n ip address 2.2.2.2 255.0.0.0')).toEqual(['no ip route x', 'interface A', ' no shutdown', ' ip address 2.2.2.2 255.0.0.0']);
  });

  it('finds good checks for the built-in labs too', () => {
    for (const id of ['lab-11', 'lab-20', 'lab-30', 'lab-47', 'lab-52']) {
      const l = labById(id);
      if (!l) continue;
      const a = buildScenario(l.start).topo;
      const b = cloneTopology(a);
      for (const c of l.config) if (b.devices[c.device]?.ios) applyConfig(b, c.device, c.commands);
      const s = suggestChecks(a, b).filter((x) => x.todo);
      expect(s.length, id).toBeGreaterThan(1);
    }
  });
});
