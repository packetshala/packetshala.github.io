import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play, Timer, Shuffle, FlaskConical, History, Move, SquareTerminal } from 'lucide-react';
import { MODULES, ALL_TOPICS } from '../data/learning';
import { QUIZ_BANK, shuffle, shuffleOptions, pickExam, pickMock, BLUEPRINTS, PRACTICAL_EXAMS, type Blueprint, type QuizItem } from '../data/quiz';
import { startMission } from '../lib/missions';
import { useActivityData, topicScores } from '../lib/stats';
import { QuizRunner } from '../components/QuizRunner';
import { Badge, Button, Card, Empty, Field, PageHeader, Select, Callout } from '../components/ui';

interface Running {
  questions: QuizItem[];
  title: string;
  mode: string;
  instant: boolean;
  time?: number;
  blueprint?: Blueprint;
}

export function QuizPage() {
  const [run, setRun] = useState<Running | null>(null);
  const [mod, setMod] = useState('');
  const [topic, setTopic] = useState('');
  const [count, setCount] = useState(10);
  const nav = useNavigate();
  const { attempts, reload } = useActivityData();

  if (run)
    return (
      <div className="mx-auto max-w-4xl p-6">
        <QuizRunner
          questions={run.questions}
          title={run.title}
          mode={run.mode}
          instant={run.instant}
          timeLimitSec={run.time}
          blueprint={run.blueprint}
          onExit={() => {
            setRun(null);
            reload();
          }}
        />
      </div>
    );

  const exam = (n: number, minutes: number) => setRun({ questions: pickExam(n), title: `${n}-question mock exam`, mode: `exam${n}`, instant: false, time: minutes * 60 });
  const mock = (b: Blueprint, n: number, minutes: number) => setRun({ questions: pickMock(b, n), title: `${b.title}: ${n} questions`, mode: `mock-${b.id}-${n}`, instant: false, time: minutes * 60, blueprint: b });
  const kind = (k: 'out' | 'slots') => setRun({ questions: shuffle(QUIZ_BANK.filter((q) => q[k])).slice(0, 10).map(shuffleOptions), title: k === 'out' ? 'Read the output' : 'Drag and drop', mode: 'topic', instant: true });
  const history = attempts;
  const weak = topicScores(attempts.filter((a) => a.mode !== 'practical'))
    .filter((s) => s.total >= 2 && s.pct < 60)
    .slice(0, 8);

  return (
    <div className="mx-auto max-w-6xl p-6">
      <PageHeader title="Quiz & Mock Exams" subtitle={`${QUIZ_BANK.length} original practice questions written for PacketShala (not real Cisco exam questions), plus hands-on practical exams graded in the simulator.`} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Topic-wise practice">
          <div className="space-y-2">
            <Field label="Module">
              <Select className="w-full"
                value={mod}
                onChange={(e) => {
                  setMod(e.target.value);
                  setTopic('');
                }}
              >
                <option value="">All modules</option>
                {MODULES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.num}. {m.title}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Topic">
              <Select className="w-full" value={topic} onChange={(e) => setTopic(e.target.value)}>
                <option value="">All topics in module</option>
                {ALL_TOPICS.filter((t) => !mod || t.module.id === mod).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({QUIZ_BANK.filter((q) => q.topic === t.id).length})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Number of questions">
              <Select value={count} onChange={(e) => setCount(Number(e.target.value))}>
                {[5, 10, 15, 20].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </Select>
            </Field>
            <Button
              variant="primary"
              onClick={() => {
                const qs = pickExam(count, topic ? { topic } : mod ? { module: mod } : undefined);
                if (qs.length) setRun({ questions: qs, title: topic ? ALL_TOPICS.find((t) => t.id === topic)!.title : mod ? MODULES.find((m) => m.id === mod)!.title : 'Mixed practice', mode: 'topic', instant: true });
              }}
            >
              <Play size={14} /> Practice (instant feedback)
            </Button>
            <div className="border-t border-line pt-2">
              <div className="mb-1.5 text-xs font-medium text-muted">Only one kind of question (10 each)</div>
              <div className="flex gap-1.5">
                <Button size="sm" onClick={() => kind('out')}>
                  <SquareTerminal size={13} /> Read the output
                </Button>
                <Button size="sm" onClick={() => kind('slots')}>
                  <Move size={13} /> Drag and drop
                </Button>
              </div>
            </div>
          </div>
        </Card>
        <Card title="Mock exams (timed)">
          <div className="space-y-2">
            {BLUEPRINTS.map((b) => (
              <div key={b.id} className="rounded-md border border-line p-2.5" data-testid={`mock-${b.id}`}>
                <div className="text-sm font-semibold">{b.title}</div>
                <div className="mb-1.5 text-xs text-muted">
                  The exam {b.when}. {b.domains.map((d) => `${d.name} ${d.weight} %`).join(', ')}.
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="primary" onClick={() => mock(b, 100, 120)}>
                    <Timer size={13} /> 100 questions, 120 min
                  </Button>
                  <Button size="sm" onClick={() => mock(b, 30, 35)}>
                    30, 35 min
                  </Button>
                </div>
              </div>
            ))}
            <Button className="w-full justify-between!" onClick={() => setRun({ questions: pickExam(10), title: 'Random 10', mode: 'random', instant: false })}>
              <span className="flex items-center gap-2">
                <Shuffle size={14} /> Random questions
              </span>
              <Badge>10 Qs · untimed</Badge>
            </Button>
            <Button className="w-full justify-between!" onClick={() => exam(20, 25)}>
              <span className="flex items-center gap-2">
                <Timer size={14} /> 20 question test
              </span>
              <Badge>25 min</Badge>
            </Button>
            <Button className="w-full justify-between!" onClick={() => exam(50, 60)}>
              <span className="flex items-center gap-2">
                <Timer size={14} /> 50 question test
              </span>
              <Badge>60 min</Badge>
            </Button>
            <Button className="w-full justify-between!" onClick={() => exam(100, 120)}>
              <span className="flex items-center gap-2">
                <Timer size={14} /> 100 question practice test
              </span>
              <Badge>120 min</Badge>
            </Button>
            <p className="text-xs text-muted">Questions are spread across modules 1 to 7 by exam weight. Answers are shown after you finish.</p>
          </div>
        </Card>
        <Card title="Weak areas">
          {weak.length === 0 ? (
            <Empty>Take a few quizzes - topics under 60% show up here.</Empty>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {weak.map((w) => (
                <li key={w.topic} className="flex items-center justify-between gap-2">
                  <span>{w.title}</span>
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-muted tabular-nums">{w.pct}%</span>
                    <Button size="sm" onClick={() => setRun({ questions: pickExam(10, { topic: w.topic }), title: `Review: ${w.title}`, mode: 'topic', instant: true })}>
                      Practice
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Practical configuration exams" className="mt-4">
        <Callout>A starting network loads in the simulator with a countdown. No step-by-step help or solutions. Press "Submit exam" when done - it is graded by the same automated checks as the labs and saved in your history.</Callout>
        <div className="mt-3 grid gap-2 md:grid-cols-2">
          {PRACTICAL_EXAMS.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 rounded-md border border-line p-2.5">
              <div>
                <div className="text-sm font-medium">{p.title}</div>
                <div className="text-xs text-muted">
                  {p.minutes} min · {p.level}
                </div>
              </div>
              <Button size="sm" variant="primary" onClick={() => startMission('exam', p.id) && nav('/simulator')}>
                <FlaskConical size={13} /> Start
              </Button>
            </div>
          ))}
        </div>
      </Card>

      <Card title={<span className="flex items-center gap-2"><History size={15} /> Exam history</span>} className="mt-4">
        {history.length === 0 ? (
          <Empty>No attempts yet.</Empty>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted uppercase">
                <tr>
                  <th className="py-1">Date</th>
                  <th>Title</th>
                  <th>Type</th>
                  <th className="text-right">Score</th>
                  <th className="text-right">Time</th>
                </tr>
              </thead>
              <tbody>
                {history.map((a) => (
                  <tr key={a.id} className="border-t border-line">
                    <td className="py-1 text-muted">{new Date(a.created_at.replace(' ', 'T') + 'Z').toLocaleString()}</td>
                    <td>{a.title}</td>
                    <td>
                      <Badge>{a.mode}</Badge>
                    </td>
                    <td className="text-right tabular-nums">
                      <span className={a.percent >= 80 ? 'text-ok' : a.percent >= 60 ? 'text-warn' : 'text-bad'}>{a.percent}%</span> <span className="text-muted">({a.correct}/{a.total})</span>
                    </td>
                    <td className="text-right text-muted tabular-nums">{a.duration_sec ? `${Math.floor(a.duration_sec / 60)}m ${a.duration_sec % 60}s` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
