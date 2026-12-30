import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, XCircle, Timer, ChevronLeft, ChevronRight, Flag } from 'lucide-react';
import type { QuizItem } from '../data/quiz';
import { isCorrect, topicTitle, type Blueprint } from '../data/quiz';
import { DragDrop, Output, boxes } from './DragDrop';
import { quizHi } from '../data/hi';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { Badge, Button, Card, Progress, cx } from './ui';

export interface QuizResult {
  correct: number;
  total: number;
  percent: number;
  answers: number[][];
  seconds: number;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Runs a list of questions. `instant` = show the answer after each question
 * (practice mode); otherwise answers are revealed after submitting (exam mode).
 */
export function QuizRunner({ questions, title, mode, instant, timeLimitSec, onExit, blueprint }: { questions: QuizItem[]; title: string; mode: string; instant?: boolean; timeLimitSec?: number; onExit?: () => void; blueprint?: Blueprint }) {
  const toast = useApp((s) => s.toast);
  const lang = useApp((s) => s.lang);
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<number[][]>(() => questions.map(() => []));
  const [revealed, setRevealed] = useState<boolean[]>(() => questions.map(() => false));
  const [result, setResult] = useState<QuizResult | null>(null);
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(Date.now());
  const submitted = useRef(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const elapsed = (now - start) / 1000;
  const remaining = timeLimitSec ? timeLimitSec - elapsed : null;

  const submit = async () => {
    if (submitted.current) return;
    submitted.current = true;
    const correct = questions.filter((q, i) => isCorrect(q, answers[i])).length;
    const r: QuizResult = { correct, total: questions.length, percent: Math.round((100 * correct) / questions.length), answers, seconds: Math.round(elapsed) };
    setResult(r);
    try {
      await api.addAttempt({ mode, title, total: r.total, correct, duration_sec: r.seconds, details: questions.map((q, i) => ({ q: q.q.slice(0, 160), topic: q.topic, module: q.module, ok: isCorrect(q, answers[i]) })) });
    } catch {
      toast('Result not saved (backend offline)', 'error');
    }
  };
  useEffect(() => {
    if (remaining !== null && remaining <= 0 && !result) void submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining !== null && remaining <= 0]);

  if (result) return <QuizReview questions={questions} result={result} title={title} onExit={onExit} blueprint={blueprint} />;

  const q = questions[idx];
  const drag = !!q.slots;
  const multi = Array.isArray(q.a) && !drag;
  const need = drag ? 1 : multi ? (q.a as number[]).length : 1;
  // practice: help in Hinglish. A mock exam is in English, like the real one; the review explains it again
  const help = instant && lang !== 'en' ? quizHi(q) : undefined;
  const sel = answers[idx];
  const shown = instant && revealed[idx];
  const choose = (o: number) => {
    if (shown) return;
    const next = [...answers];
    if (multi) {
      next[idx] = sel.includes(o) ? sel.filter((x) => x !== o) : sel.length < need ? [...sel, o] : sel;
    } else next[idx] = [o];
    setAnswers(next);
  };
  const answeredCount = answers.filter((a) => a.length > 0).length;

  return (
    <Card
      title={
        <span className="flex items-center gap-3">
          {title}
          <span className="text-xs font-normal text-muted">
            Question {idx + 1} / {questions.length}
          </span>
        </span>
      }
      actions={
        <span className={cx('flex items-center gap-1 font-mono text-sm', remaining !== null && remaining < 60 ? 'text-bad' : 'text-muted')}>
          <Timer size={14} /> {remaining !== null ? fmt(Math.max(0, remaining)) : fmt(elapsed)}
        </span>
      }
    >
      <Progress value={(100 * (idx + 1)) / questions.length} className="mb-4 h-1.5" />
      <div className="mb-1 text-xs text-muted">{topicTitle(q.topic)}</div>
      {q.out && <Output text={q.out} />}
      <p className={cx('font-medium', help ? 'mb-0.5' : 'mb-3')}>{q.q}</p>
      {help && (
        <p className="mb-3 text-sm text-muted" lang="hi" data-testid="question-hi">
          {help.q}
        </p>
      )}
      {multi && <p className="mb-2 text-xs text-muted">Choose {need}.</p>}
      {drag && <DragDrop key={idx} q={q} value={sel} shown={!!shown} onChange={(v) => setAnswers(answers.map((a, i) => (i === idx ? v : a)))} />}
      {!drag && <div className="space-y-2">
        {q.o.map((o, i) => {
          const picked = sel.includes(i);
          const right = Array.isArray(q.a) ? q.a.includes(i) : q.a === i;
          return (
            <button
              key={i}
              onClick={() => choose(i)}
              className={cx(
                'flex w-full cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-left text-sm',
                shown && right ? 'border-ok bg-ok/10' : shown && picked ? 'border-bad bg-bad/10' : picked ? 'border-accent bg-accent/10' : 'border-line hover:bg-panel2',
              )}
            >
              <span className="mt-px font-mono text-xs text-muted">{String.fromCharCode(65 + i)}.</span>
              <span className="flex-1">{o}</span>
              {shown && right && <CheckCircle2 size={16} className="text-ok" />}
              {shown && picked && !right && <XCircle size={16} className="text-bad" />}
            </button>
          );
        })}
      </div>}
      {shown && (
        <div className={cx('mt-3 rounded-md border p-3 text-sm', isCorrect(q, sel) ? 'border-ok/40 bg-ok/5' : 'border-bad/40 bg-bad/5')}>
          <b>{isCorrect(q, sel) ? 'Correct.' : 'Incorrect.'}</b> <Explain q={q} />
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>
          <ChevronLeft size={14} /> Previous
        </Button>
        {instant && !shown && (
          <Button size="sm" variant="primary" disabled={sel.length < need} onClick={() => setRevealed(revealed.map((r, i) => (i === idx ? true : r)))}>
            Check answer
          </Button>
        )}
        {idx < questions.length - 1 && (
          <Button size="sm" variant={instant && !shown ? 'default' : 'primary'} onClick={() => setIdx(idx + 1)}>
            Next <ChevronRight size={14} />
          </Button>
        )}
        <span className="ml-auto text-xs text-muted">
          {answeredCount}/{questions.length} answered
        </span>
        <Button size="sm" variant={idx === questions.length - 1 ? 'primary' : 'default'} onClick={() => (answeredCount === questions.length || confirm(`${questions.length - answeredCount} question(s) unanswered. Submit anyway?`)) && submit()}>
          <Flag size={14} /> Finish & score
        </Button>
        {onExit && (
          <Button size="sm" variant="ghost" onClick={() => confirm('Quit without saving a score?') && onExit()}>
            Quit
          </Button>
        )}
      </div>
      {!instant && (
        <div className="mt-4 flex flex-wrap gap-1">
          {questions.map((_, i) => (
            <button key={i} onClick={() => setIdx(i)} className={cx('h-6 w-7 cursor-pointer rounded text-[11px]', i === idx ? 'bg-btn text-white' : answers[i].length ? 'bg-accent/25' : 'bg-panel2 text-muted')}>
              {i + 1}
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}

/** the explanation in the learning language */
function Explain({ q }: { q: QuizItem }) {
  const lang = useApp((s) => s.lang);
  const hi = lang === 'en' ? undefined : quizHi(q)?.e;
  if (!hi) return <>{q.e}</>;
  return (
    <>
      {lang === 'both' && <span className="block">{q.e}</span>}
      <span className="block" lang="hi">
        {hi}
      </span>
    </>
  );
}

function QuizReview({ questions, result, title, onExit, blueprint }: { questions: QuizItem[]; result: QuizResult; title: string; onExit?: () => void; blueprint?: Blueprint }) {
  const [filter, setFilter] = useState<'all' | 'wrong'>('wrong');
  const byTopic = useMemo(() => {
    const m = new Map<string, { t: number; c: number }>();
    questions.forEach((q, i) => {
      const e = m.get(q.topic) || { t: 0, c: 0 };
      e.t++;
      if (isCorrect(q, result.answers[i])) e.c++;
      m.set(q.topic, e);
    });
    return [...m.entries()].map(([topic, v]) => ({ topic, ...v, pct: Math.round((100 * v.c) / v.t) })).sort((a, b) => a.pct - b.pct);
  }, [questions, result]);
  const weak = byTopic.filter((t) => t.pct < 60);
  return (
    <div className="space-y-4">
      <Card title={`${title} - result`}>
        <div className="flex flex-wrap items-end gap-8">
          <div>
            <div className={cx('text-4xl font-bold tabular-nums', result.percent >= 80 ? 'text-ok' : result.percent >= 60 ? 'text-warn' : 'text-bad')}>{result.percent}%</div>
            <div className="text-sm text-muted">score</div>
          </div>
          <div>
            <div className="text-2xl font-semibold text-ok tabular-nums">{result.correct}</div>
            <div className="text-sm text-muted">correct</div>
          </div>
          <div>
            <div className="text-2xl font-semibold text-bad tabular-nums">{result.total - result.correct}</div>
            <div className="text-sm text-muted">incorrect</div>
          </div>
          <div>
            <div className="text-2xl font-semibold tabular-nums">{fmt(result.seconds)}</div>
            <div className="text-sm text-muted">time</div>
          </div>
          {onExit && (
            <Button className="ml-auto" variant="primary" onClick={onExit}>
              Done
            </Button>
          )}
        </div>
        {blueprint && (
          <table className="mt-4 w-full max-w-xl text-sm" data-testid="domains">
            <tbody>
              {blueprint.domains.map((d) => {
                const l = questions.map((q, i) => ({ q, i })).filter(({ q }) => d.topics.includes(q.topic));
                const ok = l.filter(({ q, i }) => isCorrect(q, result.answers[i])).length;
                return (
                  <tr key={d.name} className="border-t border-line first:border-0">
                    <td className="py-1 pr-3">{d.name}</td>
                    <td className="pr-3 text-right tabular-nums">{ok}/{l.length}</td>
                    <td className="w-40"><Progress value={l.length ? (100 * ok) / l.length : 0} className="h-1.5" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {weak.length > 0 && (
          <div className="mt-4 text-sm">
            <span className="font-semibold">Weak areas: </span>
            {weak.map((w) => (
              <Badge key={w.topic} tone="bad" className="mr-1 mb-1">
                {topicTitle(w.topic)} {w.c}/{w.t}
              </Badge>
            ))}
          </div>
        )}
      </Card>
      <Card
        title="Review answers"
        actions={
          <span className="flex gap-1">
            <Button size="sm" variant={filter === 'wrong' ? 'primary' : 'default'} onClick={() => setFilter('wrong')}>
              Incorrect only
            </Button>
            <Button size="sm" variant={filter === 'all' ? 'primary' : 'default'} onClick={() => setFilter('all')}>
              All
            </Button>
          </span>
        }
      >
        <ol className="space-y-4">
          {questions.map((q, i) => {
            const ok = isCorrect(q, result.answers[i]);
            if (filter === 'wrong' && ok) return null;
            const right = Array.isArray(q.a) ? q.a : [q.a];
            return (
              <li key={q.id} className="text-sm">
                <div className="flex gap-2">
                  {ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-bad" />}
                  <div>
                    {q.out && <Output text={q.out} />}
                    <div className="font-medium">
                      {i + 1}. {q.q}
                    </div>
                    <div className="mt-1 text-xs">
                      Your answer: {q.slots ? boxes(q, result.answers[i]) : result.answers[i].length ? result.answers[i].map((a) => q.o[a]).join(' + ') : <i>none</i>}
                    </div>
                    <div className="text-xs text-ok">Correct: {q.slots ? boxes(q, q.a as number[]) : right.map((a) => q.o[a]).join(' + ')}</div>
                    <div className="mt-1 text-xs text-muted">
                      <Explain q={q} />
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
          {filter === 'wrong' && result.correct === result.total && <p className="text-sm text-muted">No incorrect answers - well done!</p>}
        </ol>
      </Card>
    </div>
  );
}
