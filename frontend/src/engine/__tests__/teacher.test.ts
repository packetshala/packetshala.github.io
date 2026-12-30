import { describe, expect, it } from 'vitest';
import { buildScenario, cloneTopology, applyConfig } from '../scenario';
import { forStudents, newOwnLab, parseOwnLab, suggestChecks, testOwnLab, type OwnLab } from '../ownlab';
import { gradeResult, hidePassword, parseResult, resultsCsv, rightPassword, scoreOf, seedOf, varyLab, varyMap, varyNets, type LabResult } from '../teacher';
import { runChecks } from '../checks';

const M = '255.255.255.0';
function lab(): OwnLab {
  const { topo, errors } = buildScenario({
    devices: [{ id: 'R1', type: 'router', x: 0, y: 0 }, { id: 'PC1', type: 'pc', x: -100, y: 200 }, { id: 'PC2', type: 'pc', x: 100, y: 200 }],
    links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['PC2', 'fa0', 'R1', 'g0/1', 'copper-cross']],
    config: { R1: `interface g0/0\n ip address 192.168.10.1 ${M}\n no shutdown` },
    hosts: { PC1: { ip: '192.168.10.5', mask: M, gw: '192.168.10.1' }, PC2: { ip: '192.168.20.5', mask: M, gw: '192.168.20.1' } },
  } as never);
  expect(errors).toEqual([]);
  const l = newOwnLab(topo, 'Two networks');
  l.finish = cloneTopology(topo);
  applyConfig(l.finish, 'R1', `interface g0/1\n ip address 192.168.20.1 ${M}\n no shutdown\nexit\naccess-list 10 permit 192.168.10.0 0.0.0.255`);
  l.objective = 'PC1 (192.168.10.5) reaches PC2 (192.168.20.5). Version 1.192.168.10 stays.';
  l.steps = ['Give R1 G0/1 the address 192.168.20.1'];
  l.checks = suggestChecks(l.start, l.finish).filter((s) => s.todo).map((s) => ({ ...s.check, label: s.group === 'config' ? s.label : undefined }));
  return l;
}
const solve = (l: OwnLab, who: [string, string], good = true): LabResult => {
  const own = varyLab(l, seedOf(...who));
  const net = cloneTopology(good ? own.finish! : own.start);
  const res = runChecks(net, own.checks);
  return { packetshalaResult: 1, uid: l.uid!, title: l.title, name: who[0], roll: who[1], start: 0, end: 600_000, hints: 0, ...scoreOf(own.checks, res), checks: res.map((r) => ({ label: r.label, pass: r.pass, pts: 1 })), net };
};

describe('teacher tools', () => {
  it('points', () => {
    const l = lab();
    l.checks[0].pts = 5;
    const r = runChecks(l.finish!, l.checks);
    expect(r.every((x) => x.pass)).toBe(true);
    expect(scoreOf(l.checks, r)).toEqual({ score: l.checks.length + 4, max: l.checks.length + 4 });
    expect(scoreOf(l.checks, r.map((x, i) => ({ ...x, pass: i > 0 }))).score).toBe(l.checks.length - 1);
  });
  it('every student gets own addresses, and the lab can still be solved', () => {
    const l = lab();
    expect(varyNets(l)).toEqual(['192.168.10', '192.168.20']);
    l.vary = ['192.168.10', '192.168.20'];
    const map = varyMap(l, seedOf('Asha', '12'));
    expect(map).toEqual(varyMap(l, seedOf(' asha ', '12')));
    expect(map).not.toEqual(varyMap(l, seedOf('Ravi', '13')));
    const v = varyLab(l, seedOf('Asha', '12'));
    const [a, b] = [map['192.168.10'], map['192.168.20']];
    expect(new Set([a, b, '192.168.10', '192.168.20']).size).toBe(4);
    expect(v.start.devices.PC1.interfaces[0].ip).toBe(`${a}.5`);
    expect(v.steps[0]).toBe(`Give R1 G0/1 the address ${b}.1`);
    expect(v.objective).toBe(`PC1 (${a}.5) reaches PC2 (${b}.5). Version 1.192.168.10 stays.`);
    expect(JSON.stringify(v.checks)).not.toMatch(/192(\\)*\.168(\\)*\.(10|20)(\\)*\./);
    const t = testOwnLab(v);
    expect(t.finish!.every((r) => r.pass), JSON.stringify(t.finish!.filter((r) => !r.pass))).toBe(true);
    // the solution with the addresses of somebody else does not pass
    expect(runChecks(l.finish!, v.checks).some((r) => !r.pass)).toBe(true);
  });
  it('results are checked again; changed points are found', () => {
    const l = lab();
    l.vary = ['192.168.10', '192.168.20'];
    const good = solve(l, ['Asha', '12']);
    expect(gradeResult(l, good)).toMatchObject({ score: good.max, differs: false });
    const bad = solve(l, ['Ravi', '13'], false);
    const lie = parseResult(JSON.parse(JSON.stringify({ ...bad, score: bad.max })))!;
    expect(gradeResult(l, lie)).toMatchObject({ differs: true });
    expect(gradeResult(l, lie).score).toBeLessThan(lie.max);
    // the network of a friend under the own name
    expect(gradeResult(l, { ...good, name: 'Ravi', roll: '13' }).score).toBeLessThan(good.max);
    const csv = resultsCsv([{ r: { ...good, name: '=1+1,"x"' }, g: gradeResult(l, good) }]);
    expect(csv.split('\r\n')[1]).toMatch(/^"'=1\+1,""x""",12,/);
    expect(parseResult({ packetshalaResult: 1, uid: 'x' })).toBeNull();
  });
  it('rules survive the file, nonsense does not; no results in the student file', async () => {
    const l = { ...lab(), minutes: 30, test: true, feedback: 'score' as const, ask: true, locks: ['gui', 'ai'] as never, closed: ['PC2'], vary: ['192.168.10'], pass: await hidePassword('geheim') };
    l.checks[0].pts = 3;
    l.results = [solve(l, ['A', '1'])];
    const p = parseOwnLab(JSON.parse(JSON.stringify(l)))!;
    expect(p).toMatchObject({ minutes: 30, test: true, feedback: 'score', ask: true, locks: ['gui', 'ai'], closed: ['PC2'], vary: ['192.168.10'], uid: l.uid, pass: l.pass });
    expect(p.checks[0].pts).toBe(3);
    expect(p.results).toHaveLength(1);
    expect(forStudents(p).results).toBeUndefined();
    const q = parseOwnLab({ ...JSON.parse(JSON.stringify(l)), minutes: -5, feedback: 'x', locks: ['constructor', 'gui'], vary: ['a.b'], pass: 'open' })!;
    expect(q.minutes).toBeUndefined();
    expect(q.locks).toEqual(['gui']);
    expect(q.vary).toEqual([]);
    expect(q.pass).toBeUndefined();
    expect(await rightPassword('geheim', l.pass)).toBe(true);
    expect(await rightPassword('Geheim', l.pass)).toBe(false);
  });
});
