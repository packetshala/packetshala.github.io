import { expect, it } from 'vitest';
import { ALL_LABS } from '../labs';
import { TROUBLE } from '../trouble';
import { QUIZ_BANK } from '../quiz';
import { labHi, quizHi, ticketHi } from '../hi';

/** the same commands in both languages, and no number without a command */
function same(where: string, hi: string, en: string) {
  expect(hi, where).not.toMatch(/\{\d+\}/);
  const code = (s: string) => [...new Set([...s.matchAll(/`[^`]+`/g)].map((m) => m[0]))].sort();
  expect(code(hi), where).toEqual(code(en));
}
it('every lab has a complete Hinglish text with the same commands', () => {
  for (const l of ALL_LABS) {
    const h = labHi(l)!;
    expect(h, l.id).toBeDefined();
    expect(h.steps.length, l.id).toBe(l.steps.length);
    expect(h.errors.length, l.id).toBe(l.errors.length);
    l.steps.forEach((s, i) => same(`${l.id} step ${i + 1}`, h.steps[i], s));
    l.errors.forEach((s, i) => same(`${l.id} error ${i + 1}`, h.errors[i], s));
    same(l.id, h.objective, l.objective);
  }
});
it('every ticket has a Hinglish text', () => {
  for (const p of TROUBLE) {
    const h = ticketHi(p)!;
    expect(h, p.id).toBeDefined();
    expect(h.hints.length, p.id).toBe(p.hints.length);
    p.hints.forEach((s, i) => same(`${p.id} hint ${i + 1}`, h.hints[i], s));
    for (const k of ['symptom', 'wrong', 'why', 'fix'] as const) same(`${p.id} ${k}`, h[k], p[k]);
  }
});
it('every question has a Hinglish text', () => {
  expect(QUIZ_BANK.filter((q) => !quizHi(q)?.e).map((q) => q.id)).toEqual([]);
});
import { menuDict, trText } from '../../lib/i18n';
it('menu texts: each once, and all of them exist in the program', async () => {
  const code = Object.values(import.meta.glob<string>(['../../**/*.tsx', '../../components/nav.ts', '!../../**/__tests__/**'], { query: '?raw', import: 'default', eager: true })).join('\n');
  const lines = (await import('../hi/menu.txt?raw')).default.split(/\r?\n/).filter(Boolean);
  expect(new Set(lines.map((l) => l.split('=')[0])).size).toBe(lines.length);
  expect([...menuDict().keys()].filter((k) => !code.includes(k) && !code.includes(k.replace(/&/g, '&amp;')))).toEqual([]);
  expect(trText(' Save ', 'hi')).toBe(' Save karo ');
  expect(trText('Save', 'en')).toBe('Save');
});
