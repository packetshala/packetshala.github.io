import { describe, it, expect } from 'vitest';
import { buildScenario, applyConfig, cloneTopology } from '../../engine/scenario';
import { runChecks } from '../../engine/checks';
import { ALL_LABS } from '../labs';

describe('labs', () => {
  for (const lab of ALL_LABS) {
    it(`${lab.id} ${lab.title}`, () => {
      const { topo, errors } = buildScenario(lab.start);
      expect(errors, 'starter config errors').toEqual([]);
      const before = runChecks(topo, lab.checks);
      expect(before.some((r) => !r.pass), 'starter must not already pass').toBe(true);
      const t = cloneTopology(topo);
      const errs: string[] = [];
      for (const c of lab.config) errs.push(...applyConfig(t, c.device, c.commands));
      expect(errs, 'solution errors').toEqual([]);
      lab.solveHosts?.(t);
      const after = runChecks(t, lab.checks);
      const failed = after.filter((r) => !r.pass);
      expect(failed, JSON.stringify(failed, null, 1)).toEqual([]);
    });
  }
});
