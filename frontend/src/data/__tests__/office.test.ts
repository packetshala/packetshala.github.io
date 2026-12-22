import { describe, it, expect } from 'vitest';
import { buildScenario, applyConfig, cloneTopology } from '../../engine/scenario';
import { runChecks } from '../../engine/checks';
import { OFFICES } from '../office';

describe('office scenarios', () => {
  for (const o of OFFICES) {
    it(`${o.id} works as designed`, () => {
      const { topo, errors } = buildScenario(o.spec);
      expect(errors).toEqual([]);
      const failed = runChecks(topo, o.checks).filter((r) => !r.pass);
      expect(failed, JSON.stringify(failed)).toEqual([]);
    });
    o.challenges.forEach((c, i) => {
      it(`${o.id} challenge ${i + 1}: ${c.title}`, () => {
        const { topo } = buildScenario(o.spec);
        c.break(topo);
        const before = runChecks(topo, c.checks);
        expect(before.some((r) => !r.pass), 'break must cause a failure').toBe(true);
        const t = cloneTopology(topo);
        const errs: string[] = [];
        for (const f of c.fix) errs.push(...applyConfig(t, f.device, f.commands));
        expect(errs).toEqual([]);
        c.fixHosts?.(t);
        const failed = [...runChecks(t, c.checks), ...runChecks(t, o.checks)].filter((r) => !r.pass);
        expect(failed, JSON.stringify(failed)).toEqual([]);
      });
    });
  }
});
