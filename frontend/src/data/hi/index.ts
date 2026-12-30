// The Hinglish texts of labs, tickets and questions. In them {1}, {2} ... stand for the commands of the
// English text (in their order), so a command can never be different in the two languages.
import labs1 from './labs1.txt?raw';
import labs2 from './labs2.txt?raw';
import tickets from './tickets.txt?raw';
import quiz from './quiz.txt?raw';
import type { Lab, QuizQ, TroubleProblem } from '../types';

/** put the commands of the English text into the Hinglish one */
export function withCode(hi: string, en: string): string {
  const code = [...en.matchAll(/`[^`]+`/g)].map((m) => m[0]);
  return hi.replace(/\{(\d+)\}/g, (_, n) => code[Number(n) - 1] ?? `{${n}}`);
}
type Block = Record<string, string[]>;
function blocks(text: string): Map<string, Block> {
  const out = new Map<string, Block>();
  let cur: Block = {};
  for (const l of text.split(/\r?\n/)) {
    if (l.startsWith('## ')) out.set(l.slice(3).trim(), (cur = {}));
    else if (l.trim()) {
      const [, k, t] = /^(\S+) (.*)$/.exec(l)!;
      (cur[/^\d+$/.test(k) ? '#' : k] ??= []).push(t);
    }
  }
  return out;
}
let labMap: Map<string, Block> | undefined;
let ticketMap: Map<string, Block> | undefined;
let quizMap: Map<string, [string, string]> | undefined;

export interface LabHi {
  objective: string;
  steps: string[];
  errors: string[];
}
export function labHi(l: Lab): LabHi | undefined {
  labMap ??= blocks(`${labs1}\n${labs2}`);
  const b = labMap.get(l.id);
  return b && { objective: withCode(b.O[0], l.objective), steps: (b['#'] ?? []).map((s, i) => withCode(s, l.steps[i] ?? '')), errors: (b.E ?? []).map((s, i) => withCode(s, l.errors[i] ?? '')) };
}
export type TicketHi = Pick<TroubleProblem, 'symptom' | 'task' | 'hints' | 'wrong' | 'why' | 'fix'>;
export function ticketHi(p: TroubleProblem): TicketHi | undefined {
  ticketMap ??= blocks(tickets);
  const b = ticketMap.get(p.id);
  if (!b) return undefined;
  const all = /IPv6/.test(p.task) ? 'Dono LAN ke beech IPv6 chalna chahiye.' : /Phones/.test(p.task) ? 'Phones, e-mail aur sab PCs chalne chahiye.' : 'Branch ki sab services phir chalni chahiye.';
  return {
    symptom: withCode(b.S[0], p.symptom),
    task: `show commands aur Packet Flow se galti dhoondho, theek karo, phir "Check my work" dabao. ${all}`,
    hints: b.H.map((h, i) => withCode(h, p.hints[i] ?? '')),
    wrong: withCode(b.W[0], p.wrong),
    why: withCode(b.Y[0], p.why),
    fix: withCode(b.F[0], p.fix),
  };
}
/** questions are found by their English text, so a new question in between changes nothing */
export function quizKey(q: Pick<QuizQ, 'q' | 'e'>): string {
  let h = 5381;
  for (const c of `${q.q}|${q.e}`) h = (Math.imul(h, 33) ^ c.codePointAt(0)!) >>> 0;
  return h.toString(36);
}
export function quizHi(q: Pick<QuizQ, 'q' | 'e'>): { q: string; e: string } | undefined {
  quizMap ??= new Map(
    quiz
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => {
        const [k, a, b] = l.split('|');
        return [k, [a, b]];
      }),
  );
  const x = quizMap.get(quizKey(q));
  return x && { q: x[0], e: x[1] };
}
