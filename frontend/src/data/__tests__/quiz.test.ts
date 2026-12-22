import { it, expect } from 'vitest';
import { QUIZ_BANK, pickExam } from '../quiz';
import { ALL_TOPICS } from '../learning';
it('quiz bank is consistent', () => {
  const ids = new Set(ALL_TOPICS.map((t) => t.id));
  for (const q of QUIZ_BANK) {
    expect(ids.has(q.topic), q.id + ' topic ' + q.topic).toBe(true);
    const as = Array.isArray(q.a) ? q.a : [q.a];
    for (const a of as) expect(a >= 0 && a < q.o.length, q.id).toBe(true);
  }
  expect(QUIZ_BANK.length).toBeGreaterThanOrEqual(200);
  expect(pickExam(100).length).toBe(100);
  expect(new Set(pickExam(50).map((q) => q.id)).size).toBe(50);
});
import { shuffleOptions } from '../quiz';
it('shuffled options keep the right answer', () => {
  for (const q of QUIZ_BANK) {
    const s = shuffleOptions(q);
    const want = (Array.isArray(q.a) ? q.a : [q.a]).map((i) => q.o[i]).sort();
    const got = (Array.isArray(s.a) ? s.a : [s.a]).map((i) => s.o[i]).sort();
    expect(got).toEqual(want);
  }
});
