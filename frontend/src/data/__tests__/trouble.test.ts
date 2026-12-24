import { describe, it, expect } from 'vitest';
import { buildScenario, applyConfig, cloneTopology } from '../../engine/scenario';
import { runChecks } from '../../engine/checks';
import { branchSpec, BRANCH_CHECKS, FAULTS, OFFICE_CHECKS, officeSpec, TROUBLE, troubleById, V6_CHECKS, v6Spec } from '../trouble';
import type { TroubleItem } from '../trouble';

function solveAndCheck(p: TroubleItem) {
  const { topo, errors } = buildScenario(p.spec);
  expect(errors, 'fault config errors').toEqual([]);
  const before = runChecks(topo, p.checks);
  expect(before.some((r) => !r.pass), 'fault must break something').toBe(true);
  const t = cloneTopology(topo);
  const errs: string[] = [];
  for (const s of p.solution) errs.push(...applyConfig(t, s.device, s.commands));
  expect(errs).toEqual([]);
  p.solveHosts(t);
  const failed = runChecks(t, p.checks).filter((r) => !r.pass);
  expect(failed, JSON.stringify(failed)).toEqual([]);
}

describe('troubleshooting', () => {
  for (const [name, spec, checks] of [
    ['branch', branchSpec(), BRANCH_CHECKS],
    ['IPv6', v6Spec(), V6_CHECKS],
    ['office', officeSpec(), OFFICE_CHECKS],
  ] as const)
    it(`the ${name} network works without a fault`, () => {
      const { topo, errors } = buildScenario(spec);
      expect(errors).toEqual([]);
      const failed = runChecks(topo, checks).filter((r) => !r.pass);
      expect(failed, JSON.stringify(failed)).toEqual([]);
    });
  for (const p of TROUBLE) it(p.id, () => solveAndCheck(p));
  it('every pair of compatible faults is solvable', () => {
    for (let i = 0; i < FAULTS.length; i++)
      for (let j = i + 1; j < FAULTS.length; j++) {
        if (FAULTS[i].target === FAULTS[j].target) continue;
        solveAndCheck(troubleById(`rnd-${FAULTS[i].id}+${FAULTS[j].id}`)!);
      }
  }, 30_000);
});
