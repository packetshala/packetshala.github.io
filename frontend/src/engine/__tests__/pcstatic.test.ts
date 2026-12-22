import { it, expect } from 'vitest';
import { buildScenario } from '../scenario';
import { Session } from '../cli/session';
import { labById } from '../../data/labs';
import { runChecks } from '../checks';

it('PC ipconfig static + gateway solves lab 4 from the command prompt', () => {
  const lab = labById('lab-04')!;
  const { topo } = buildScenario(lab.start);
  for (const [pc, cmd] of [['PC1', 'ipconfig 192.168.1.10 255.255.255.0 192.168.1.1'], ['PC2', 'ipconfig 192.168.2.10 255.255.255.0 192.168.2.1']]) {
    const id = Object.values(topo.devices).find((d) => d.name === pc)!.id;
    const out = new Session(topo, id).input(cmd).text;
    expect(out).toContain('Static IP configured');
  }
  expect(runChecks(topo, lab.checks).every((r) => r.pass)).toBe(true);
});
