import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStats } from '../lib/stats';
import { useApp } from '../lib/store';
import { MODULES, ALL_TOPICS } from '../data/learning';
import { ALL_LABS } from '../data/labs';
import { TROUBLE } from '../data/trouble';
import { Card, Empty, PageHeader, Progress, Badge } from '../components/ui';
import { ChartTip, fmtHours } from './Dashboard';
import { WEB } from '../lib/version';
import { api } from '../lib/api';

const axis = { fontSize: 11, fill: 'var(--color-muted)' };

export function ProgressPage() {
  const s = useStats();
  const { topics, labs } = useApp();
  const backendOk = useApp((st) => st.backendOk);
  const [dbFile, setDbFile] = useState<string | null>(null);
  useEffect(() => {
    if (backendOk) api.health().then((h) => setDbFile(h.db)).catch(() => undefined);
  }, [backendOk]);
  const daily = s.activity.series.map((d) => ({ day: d.day.slice(5), minutes: d.minutes }));
  const quizSeries = [...s.quizzes].reverse().slice(-30).map((a, i) => ({ n: `#${i + 1}`, percent: a.percent, title: a.title }));
  const activeDays = s.activity.series.filter((d) => d.minutes > 0).length;
  return (
    <div className="mx-auto max-w-6xl p-6">
      <PageHeader title="Progress Reports" subtitle={WEB ? 'Everything is stored in this browser, on this device.' : `Everything is stored locally in the SQLite database (${dbFile ?? 'packetshala.db'}).`} />
      <div className="grid gap-4 md:grid-cols-4">
        <Card title="CCNA progress">
          <div className="text-3xl font-bold tabular-nums">{s.progress}%</div>
          <Progress value={s.progress} className="mt-2" />
        </Card>
        <Card title="Topics completed">
          <div className="text-3xl font-bold tabular-nums">
            {s.topicsDone}
            <span className="text-base text-muted">/{ALL_TOPICS.length}</span>
          </div>
        </Card>
        <Card title="Labs completed">
          <div className="text-3xl font-bold tabular-nums">
            {s.labsDone}
            <span className="text-base text-muted">/{ALL_LABS.length}</span>
          </div>
        </Card>
        <Card title="Practice time (30 days)">
          <div className="text-3xl font-bold tabular-nums">{fmtHours(s.minutes30)}</div>
          <div className="text-xs text-muted">
            {activeDays} active days · {fmtHours(s.activity.total_minutes)} in total
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Daily practice activity (minutes, 30 days)">
          {daily.length === 0 ? (
            <Empty>No activity recorded yet.</Empty>
          ) : (
            <div className="h-56">
              <ResponsiveContainer>
                <BarChart data={daily} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--color-line)" />
                  <XAxis dataKey="day" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                  <YAxis allowDecimals={false} tick={axis} axisLine={false} tickLine={false} />
                  <Tooltip cursor={{ fill: 'var(--color-panel2)' }} content={<ChartTip unit="min" />} />
                  <Bar dataKey="minutes" fill="var(--color-accent)" radius={[4, 4, 0, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
        <Card title="Quiz scores (last 30 quizzes, %)">
          {quizSeries.length === 0 ? (
            <Empty>No quizzes yet.</Empty>
          ) : (
            <div className="h-56">
              <ResponsiveContainer>
                <LineChart data={quizSeries} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--color-line)" />
                  <XAxis dataKey="n" tick={axis} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={axis} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTip unit="%" />} cursor={{ stroke: 'var(--color-muted)', strokeDasharray: '3 3' }} />
                  <Line dataKey="percent" stroke="var(--color-accent)" strokeWidth={2} dot={{ r: 4, fill: 'var(--color-accent)', stroke: 'var(--color-panel)', strokeWidth: 2 }} activeDot={{ r: 6 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Learning progress by module">
          <ul className="space-y-3">
            {MODULES.map((m) => {
              const d = m.topics.filter((t) => topics[t.id]?.completed).length;
              return (
                <li key={m.id}>
                  <div className="flex justify-between text-sm">
                    <span>
                      {m.num}. {m.title}
                    </span>
                    <span className="text-muted tabular-nums">
                      {d}/{m.topics.length}
                    </span>
                  </div>
                  <Progress value={(100 * d) / m.topics.length} className="mt-1 h-1.5" />
                </li>
              );
            })}
          </ul>
        </Card>
        <Card title="Labs by difficulty">
          <ul className="space-y-3">
            {(['Beginner', 'Intermediate', 'Advanced'] as const).map((lv) => {
              const all = ALL_LABS.filter((l) => l.level === lv);
              const d = all.filter((l) => labs[l.id]?.status === 'completed').length;
              return (
                <li key={lv}>
                  <div className="flex justify-between text-sm">
                    <span>{lv}</span>
                    <span className="text-muted tabular-nums">
                      {d}/{all.length}
                    </span>
                  </div>
                  <Progress value={(100 * d) / all.length} className="mt-1 h-1.5" />
                </li>
              );
            })}
            <li>
              <div className="flex justify-between text-sm">
                <span>Troubleshooting tickets</span>
                <span className="text-muted tabular-nums">
                  {s.troubleDone}/{TROUBLE.length}
                </span>
              </div>
              <Progress value={(100 * s.troubleDone) / TROUBLE.length} className="mt-1 h-1.5" />
            </li>
          </ul>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Weak areas (quiz accuracy < 60%)">
          {s.weak.length === 0 ? (
            <Empty>None detected yet.</Empty>
          ) : (
            <TopicTable rows={s.weak} />
          )}
        </Card>
        <Card title="Strong areas (≥ 80%, 3+ answers)">
          {s.strong.length === 0 ? (
            <Empty>Keep practicing - strong topics will be listed here.</Empty>
          ) : (
            <TopicTable rows={s.strong} />
          )}
        </Card>
      </div>

      <Card title="Mock exam history" className="mt-4">
        {s.attempts.filter((a) => a.mode.startsWith('exam') || a.mode === 'practical').length === 0 ? (
          <Empty>No mock or practical exams yet.</Empty>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {s.attempts
                .filter((a) => a.mode.startsWith('exam') || a.mode === 'practical')
                .map((a) => (
                  <tr key={a.id} className="border-t border-line first:border-0">
                    <td className="py-1.5 text-muted">{new Date(a.created_at.replace(' ', 'T') + 'Z').toLocaleDateString()}</td>
                    <td>{a.title}</td>
                    <td>
                      <Badge>{a.mode}</Badge>
                    </td>
                    <td className="text-right tabular-nums">
                      {a.percent}% ({a.correct}/{a.total})
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function TopicTable({ rows }: { rows: { topic: string; title: string; correct: number; total: number; pct: number }[] }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {rows.map((r) => (
          <tr key={r.topic} className="border-t border-line first:border-0">
            <td className="py-1.5">{r.title}</td>
            <td className="w-32">
              <Progress value={r.pct} className="h-1.5" />
            </td>
            <td className="w-24 text-right text-muted tabular-nums">
              {r.correct}/{r.total} · {r.pct}%
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
