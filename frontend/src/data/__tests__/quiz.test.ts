import { it, expect } from 'vitest';
import { QUIZ_BANK, pickExam } from '../quiz';
import { ALL_TOPICS } from '../learning';
it('quiz bank is consistent', () => {
  const ids = new Set(ALL_TOPICS.map((t) => t.id));
  for (const q of QUIZ_BANK) {
    expect(ids.has(q.topic), q.id + ' topic ' + q.topic).toBe(true);
    const as = Array.isArray(q.a) ? q.a : [q.a];
    if (q.slots) {
      expect(as, q.id).toHaveLength(q.o.length);
      for (const a of as) expect(a >= -1 && a < q.slots.length, q.id).toBe(true);
      q.slots.forEach((s, i) => expect(as.includes(i), `${q.id} box ${s}`).toBe(true));
      expect(new Set([...q.o, ...q.slots.map((s) => `box ${s}`)]).size, q.id).toBe(q.o.length + q.slots.length);
      continue;
    }
    for (const a of as) expect(a >= 0 && a < q.o.length, q.id).toBe(true);
    expect(new Set(q.o).size, q.id).toBe(q.o.length);
    if (/\(Choose two/i.test(q.q)) expect(as, q.id).toHaveLength(2);
  }
  expect(QUIZ_BANK.length).toBeGreaterThanOrEqual(200);
  expect(pickExam(100).length).toBe(100);
  expect(new Set(pickExam(50).map((q) => q.id)).size).toBe(50);
});
import { BLUEPRINTS, isCorrect, pickMock, shuffleOptions } from '../quiz';
it('mock exams follow the weights of v1.1 and v2.0', () => {
  const ids = new Set(ALL_TOPICS.map((t) => t.id));
  for (const b of BLUEPRINTS) {
    expect(b.domains.reduce((n, d) => n + d.weight, 0)).toBe(100);
    for (const d of b.domains) for (const t of d.topics) expect(ids.has(t), t).toBe(true);
    expect(new Set(b.domains.flatMap((d) => d.topics)).size).toBe(b.domains.flatMap((d) => d.topics).length);
    const l = pickMock(b, 100);
    expect(l).toHaveLength(100);
    expect(new Set(l.map((q) => q.id)).size).toBe(100);
    for (const d of b.domains) expect(l.filter((q) => d.topics.includes(q.topic)).length, d.name).toBe(d.weight);
    expect(l.filter((q) => q.out).length).toBeGreaterThanOrEqual(b.id === 'v2.0' ? 18 : 12);
    expect(l.filter((q) => q.slots).length).toBeGreaterThanOrEqual(8);
  }
});
it('drag and drop: all cards must be right', () => {
  const q = QUIZ_BANK.find((x) => x.slots && (x.a as number[]).includes(-1))!;
  expect(isCorrect(q, q.a as number[])).toBe(true);
  expect(isCorrect(q, [])).toBe(false);
  expect(isCorrect(q, (q.a as number[]).map((x) => (x === -1 ? 0 : x)))).toBe(false);
  const s = shuffleOptions(q);
  expect(isCorrect(s, s.a as number[])).toBe(true);
});
it('shuffled options keep the right answer', () => {
  for (const q of QUIZ_BANK) {
    const s = shuffleOptions(q);
    if (q.slots) {
      const pairs = (x: typeof q) => x.o.map((o, i) => `${o}>${(x.a as number[])[i]}`).sort();
      expect(pairs(s)).toEqual(pairs(q));
      continue;
    }
    const want = (Array.isArray(q.a) ? q.a : [q.a]).map((i) => q.o[i]).sort();
    const got = (Array.isArray(s.a) ? s.a : [s.a]).map((i) => s.o[i]).sort();
    expect(got).toEqual(want);
  }
});
