import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  FlaskConical, Clock, Trophy, BookOpen, Wrench, ArrowRight, Network, GraduationCap, CalendarDays, Flame, Search, Calculator, BookText, ListChecks, CheckCircle2, Sparkles, Activity, Target,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useApp } from '../lib/store';
import { useStats } from '../lib/stats';
import { ALL_LABS } from '../data/labs';
import { ALL_TOPICS, MODULES } from '../data/learning';
import { TROUBLE } from '../data/trouble';
import { startMission } from '../lib/missions';
import { usePalette } from '../components/paletteStore';
import { Badge, Button, Card, Empty, IconTile, Progress, ProgressRing, cx } from '../components/ui';
import type { Level } from '../data/types';

export const fmtHours = (min: number) => (min < 60 ? `${min} min` : `${(min / 60).toFixed(1)} h`);

export function ChartTip({ active, payload, label, unit }: { active?: boolean; payload?: { value: number }[]; label?: string; unit: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-panel px-2.5 py-1.5 text-xs shadow">
      <div className="text-muted">{label}</div>
      <div className="font-semibold tabular-nums">
        {payload[0].value} {unit}
      </div>
    </div>
  );
}

const levelTone = (l: Level) => (l === 'Beginner' ? 'ok' : l === 'Intermediate' ? 'warn' : 'bad');

function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** Days from today (local) to a YYYY-MM-DD date; null when not set or invalid. */
function daysUntil(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return null;
  const target = new Date(+m[1], +m[2] - 1, +m[3]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function ago(createdUtc: string): string {
  const t = Date.parse(createdUtc.replace(' ', 'T') + (createdUtc.endsWith('Z') ? '' : 'Z'));
  if (Number.isNaN(t)) return '';
  const min = Math.round((Date.now() - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

const EVENT_LABEL: Record<string, string> = {
  start: 'Started',
  lab: 'Lab',
  lab_completed: 'Lab completed',
  topic_completed: 'Lesson completed',
  project_saved: 'Network saved',
  office: 'Office lab done',
};

function Chip({ icon, children, tone = 'default', to }: { icon: ReactNode; children: ReactNode; tone?: 'default' | 'accent' | 'warn' | 'ok'; to?: string }) {
  const cls = cx(
    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
    tone === 'accent' && 'border-accent/30 bg-accent/10 text-accent',
    tone === 'warn' && 'border-warn/30 bg-warn/10 text-warn',
    tone === 'ok' && 'border-ok/30 bg-ok/10 text-ok',
    tone === 'default' && 'border-line bg-panel2 text-muted',
    to && 'hover:border-accent/60',
  );
  return to ? (
    <Link to={to} className={cls}>
      {icon}
      {children}
    </Link>
  ) : (
    <span className={cls}>
      {icon}
      {children}
    </span>
  );
}

function Meter({ label, value, max, suffix }: { label: string; value: number; max?: number; suffix?: string }) {
  const pct = max ? (100 * value) / max : value;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted">{label}</span>
        <span className="font-semibold tabular-nums">
          {value}
          {max ? <span className="font-normal text-muted">/{max}</span> : suffix}
        </span>
      </div>
      <Progress value={pct} className="mt-1 h-1.5" />
    </div>
  );
}

function Stat({ label, value, sub, icon, tone = 'accent' }: { label: string; value: ReactNode; sub?: ReactNode; icon: ReactNode; tone?: 'accent' | 'ok' | 'warn' | 'bad' }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3.5 shadow-[var(--c-shadow)]">
      <IconTile tone={tone} size={40}>
        {icon}
      </IconTile>
      <div className="min-w-0">
        <div className="truncate text-[11px] font-medium tracking-wide text-muted uppercase">{label}</div>
        <div className="text-xl leading-tight font-bold tabular-nums">{value}</div>
        {sub && <div className="truncate text-[11px] text-muted">{sub}</div>}
      </div>
    </div>
  );
}

function NextCard({ kicker, icon, tone, title, children, actions }: { kicker: ReactNode; icon: ReactNode; tone: 'accent' | 'ok' | 'warn'; title: ReactNode; children?: ReactNode; actions: ReactNode }) {
  return (
    <div className="nl-lift flex flex-col rounded-xl border border-line bg-panel p-4 shadow-[var(--c-shadow)]">
      <div className="flex items-center gap-2.5">
        <IconTile tone={tone}>{icon}</IconTile>
        <div className="text-[11px] font-semibold tracking-wide text-muted uppercase">{kicker}</div>
      </div>
      <div className="mt-3 font-semibold">{title}</div>
      <div className="mt-1 flex-1 text-sm text-muted">{children}</div>
      <div className="mt-3 flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

export function DashboardPage() {
  const s = useStats();
  const profile = useApp((x) => x.profile);
  const topics = useApp((x) => x.topics);
  const labs = useApp((x) => x.labs);
  const backendOk = useApp((x) => x.backendOk);
  const nav = useNavigate();
  const series = s.activity.series.slice(-14).map((d) => ({ day: d.day.slice(5), minutes: d.minutes }));
  const recent = s.events.slice(0, 7);
  const exam = daysUntil(profile.examDate);
  const go = (kind: 'lab' | 'trouble', id: string) => {
    if (startMission(kind, id)) nav('/simulator');
  };
  const modDone = (m: (typeof MODULES)[number]) => m.topics.filter((t) => topics[t.id]?.completed).length;

  return (
    <div className="mx-auto max-w-7xl p-6">
      {/* hero */}
      <section className="relative overflow-hidden rounded-2xl border border-line bg-panel p-6 shadow-[var(--c-shadow)]">
        <div className="pointer-events-none absolute -top-24 -right-16 h-64 w-64 rounded-full bg-accent/10 blur-3xl" aria-hidden />
        <div className="pointer-events-none absolute -bottom-28 left-1/3 h-56 w-56 rounded-full bg-ok/5 blur-3xl" aria-hidden />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center">
          <div className="min-w-0 flex-1">
            <div className="text-sm text-muted">{greeting()}</div>
            <h1 className="mt-0.5 text-[26px] leading-tight font-bold tracking-tight">{profile.name ? `Welcome back, ${profile.name}` : 'Welcome to PacketShala'}</h1>
            <p className="mt-1 text-sm text-muted">{profile.goal || 'CCNA 200-301 practice'}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {exam === null ? (
                <Chip icon={<CalendarDays size={13} />} to="/settings">
                  Set your exam date
                </Chip>
              ) : exam > 0 ? (
                <Chip icon={<CalendarDays size={13} />} tone={exam <= 14 ? 'warn' : 'accent'}>
                  {exam} {exam === 1 ? 'day' : 'days'} to your exam
                </Chip>
              ) : exam === 0 ? (
                <Chip icon={<CalendarDays size={13} />} tone="warn">
                  Exam day - all the best!
                </Chip>
              ) : (
                <Chip icon={<CalendarDays size={13} />} to="/settings">
                  Exam date has passed - set a new one
                </Chip>
              )}
              {backendOk && (
                <Chip icon={<Flame size={13} />} tone={s.streak > 0 ? 'ok' : 'default'}>
                  {s.streak > 0 ? `${s.streak}-day streak` : 'Practise today to start a streak'}
                </Chip>
              )}
              {backendOk && <Chip icon={<Clock size={13} />}>{fmtHours(s.todayMinutes)} today</Chip>}
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => nav('/simulator')}>
                <Network size={15} /> Open simulator
              </Button>
              {s.nextTopic && (
                <Button onClick={() => nav(`/learn/${s.nextTopic!.id}`)}>
                  <GraduationCap size={15} /> Continue learning
                </Button>
              )}
              <Button variant="ghost" onClick={() => usePalette.getState().setOpen(true)}>
                <Search size={15} /> Search <kbd className="ml-1 rounded border border-line px-1 text-[10px] text-muted">Ctrl K</kbd>
              </Button>
            </div>
          </div>
          <div className="flex items-center gap-5 rounded-xl border border-line bg-panel2/50 p-4 lg:w-[400px]">
            <ProgressRing value={s.progress} size={124} stroke={11} sub="CCNA ready" />
            <div className="min-w-0 flex-1 space-y-2.5">
              <Meter label="Lessons studied" value={s.topicsDone} max={ALL_TOPICS.length} />
              <Meter label="Labs completed" value={s.labsDone} max={ALL_LABS.length} />
              <Meter label="Quiz average" value={s.quizAvg} suffix="%" />
              <p className="text-[10.5px] leading-snug text-muted">40% lessons + 40% labs + 20% quiz average</p>
            </div>
          </div>
        </div>
      </section>

      {/* what to do next */}
      <h2 className="mt-6 mb-2 text-sm font-semibold text-muted">Continue where you left off</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {s.nextTopic ? (
          <NextCard
            kicker="Next lesson"
            icon={<GraduationCap size={18} />}
            tone="accent"
            title={s.nextTopic.title}
            actions={
              <Button size="sm" variant="primary" onClick={() => nav(`/learn/${s.nextTopic!.id}`)}>
                Study <ArrowRight size={13} />
              </Button>
            }
          >
            Module {s.currentModule.num}: {s.currentModule.title}
            <Progress value={(100 * modDone(s.currentModule)) / s.currentModule.topics.length} className="mt-2 h-1.5" />
            <div className="mt-1 text-[11px]">
              {modDone(s.currentModule)}/{s.currentModule.topics.length} lessons in this module
            </div>
          </NextCard>
        ) : (
          <NextCard kicker="Lessons" icon={<CheckCircle2 size={18} />} tone="ok" title="Every lesson is marked as studied" actions={<Button size="sm" onClick={() => nav('/quiz')}>Take a mock exam</Button>}>
            Revise with quizzes and mock exams.
          </NextCard>
        )}
        {s.nextLab ? (
          <NextCard
            kicker={
              <span className="flex items-center gap-2">
                {labs[s.nextLab.id]?.status === 'in_progress' ? 'Lab in progress' : 'Next lab'} <Badge tone={levelTone(s.nextLab.level)}>{s.nextLab.level}</Badge>
              </span>
            }
            icon={<FlaskConical size={18} />}
            tone="ok"
            title={`Lab ${s.nextLab.num}: ${s.nextLab.title}`}
            actions={
              <>
                <Button size="sm" variant="primary" onClick={() => go('lab', s.nextLab!.id)}>
                  Start lab
                </Button>
                <Button size="sm" variant="ghost" onClick={() => nav(`/labs/${s.nextLab!.id}`)}>
                  Details
                </Button>
              </>
            }
          >
            <span className="line-clamp-2">{s.nextLab.objective}</span>
          </NextCard>
        ) : (
          <NextCard kicker="Labs" icon={<Trophy size={18} />} tone="ok" title="All labs completed" actions={<Button size="sm" onClick={() => nav('/office')}>Try an office network lab</Button>}>
            Great work. The office network labs are the next step.
          </NextCard>
        )}
        {s.nextTrouble ? (
          <NextCard
            kicker={
              <span className="flex items-center gap-2">
                Fix a broken network <Badge tone={levelTone(s.nextTrouble.level)}>{s.nextTrouble.level}</Badge>
              </span>
            }
            icon={<Wrench size={18} />}
            tone="warn"
            title={`Ticket ${s.nextTrouble.num}: ${s.nextTrouble.title}`}
            actions={
              <Button size="sm" variant="primary" onClick={() => go('trouble', s.nextTrouble!.id)}>
                Start ticket
              </Button>
            }
          >
            <span className="line-clamp-2">{s.nextTrouble.symptom}</span>
          </NextCard>
        ) : (
          <NextCard kicker="Troubleshooting" icon={<Wrench size={18} />} tone="warn" title="All tickets solved" actions={<Button size="sm" onClick={() => go('trouble', 'random')}>Random ticket (2 faults)</Button>}>
            Random tickets mix two faults for extra practice.
          </NextCard>
        )}
      </div>

      {/* numbers */}
      <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Labs" value={`${s.labsDone}/${ALL_LABS.length}`} sub={s.labsStarted ? `${s.labsStarted} in progress` : 'completed'} icon={<FlaskConical size={18} />} tone="ok" />
        <Stat label="Lessons" value={`${s.topicsDone}/${ALL_TOPICS.length}`} sub="studied" icon={<GraduationCap size={18} />} />
        <Stat label="Tickets" value={`${s.troubleDone}/${TROUBLE.length}`} sub="networks fixed" icon={<Wrench size={18} />} tone="warn" />
        <Stat label="Quiz average" value={s.quizzes.length ? `${s.quizAvg}%` : '-'} sub={`${s.quizzes.length} quizzes`} icon={<BookOpen size={18} />} />
        <Stat label="Best mock exam" value={s.bestExam ? `${s.bestExam}%` : '-'} sub="timed exams" icon={<Target size={18} />} tone="bad" />
        <Stat label="Practice" value={fmtHours(s.minutes30)} sub="last 30 days" icon={<Clock size={18} />} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Modules" icon={<GraduationCap size={15} />} actions={<Link to="/learn" className="text-xs text-accent hover:underline">All lessons</Link>}>
          <ul className="space-y-3">
            {MODULES.map((m) => {
              const d = modDone(m);
              return (
                <li key={m.id}>
                  <Link to="/learn" className="group block">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="truncate group-hover:text-accent">
                        {m.num}. {m.title}
                      </span>
                      <span className="shrink-0 text-xs text-muted tabular-nums">
                        {d}/{m.topics.length} · {m.weight}
                      </span>
                    </div>
                    <Progress value={(100 * d) / m.topics.length} tone={d === m.topics.length ? 'ok' : 'accent'} className="mt-1 h-1.5" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>

        <Card title="Practice minutes - last 14 days" icon={<Activity size={15} />} className="lg:col-span-2">
          {!backendOk ? (
            <Empty>Practice time cannot be shown right now. Close PacketShala and start it again.</Empty>
          ) : (
            <div className="h-56">
              <ResponsiveContainer>
                <BarChart data={series} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--color-line)" />
                  <XAxis dataKey="day" tick={{ fontSize: 11, fill: 'var(--color-muted)' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} axisLine={false} tickLine={false} />
                  <Tooltip cursor={{ fill: 'var(--color-panel2)' }} content={<ChartTip unit="min" />} />
                  <Bar dataKey="minutes" fill="var(--color-accent)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Weak topics" icon={<Target size={15} />}>
          {s.weak.length === 0 ? (
            <Empty>No weak topics yet. Topics where your quiz accuracy is below 60% (2+ answers) appear here.</Empty>
          ) : (
            <ul className="space-y-2.5 text-sm">
              {s.weak.slice(0, 6).map((w) => (
                <li key={w.topic}>
                  <div className="flex justify-between gap-2">
                    <Link to={`/learn/${w.topic}`} className="truncate hover:text-accent">
                      {w.title}
                    </Link>
                    <span className="shrink-0 text-muted tabular-nums">
                      {w.correct}/{w.total} ({w.pct}%)
                    </span>
                  </div>
                  <Progress value={w.pct} tone="bad" className="mt-1 h-1.5" />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent activity" icon={<Clock size={15} />}>
          {recent.length === 0 ? (
            <Empty>Your recent labs, lessons and saved networks will be listed here.</Empty>
          ) : (
            <ol className="relative space-y-3 border-l border-line pl-4 text-sm">
              {recent.map((e) => (
                <li key={e.id} className="relative">
                  <span className="absolute top-1.5 -left-[21px] h-2.5 w-2.5 rounded-full border-2 border-panel bg-accent" aria-hidden />
                  <div className="truncate">{e.label || e.ref}</div>
                  <div className="text-xs text-muted">
                    {EVENT_LABEL[e.type] ?? e.type.replace(/_/g, ' ')} · {ago(e.created_at)}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Card title="Quick tools" icon={<Sparkles size={15} />}>
          <div className="grid grid-cols-2 gap-2">
            {[
              { to: '/subnetting', label: 'Subnetting', icon: <Calculator size={16} /> },
              { to: '/commands', label: 'Commands', icon: <BookText size={16} /> },
              { to: '/quiz', label: 'Quiz', icon: <ListChecks size={16} /> },
              { to: '/troubleshooting', label: 'Tickets', icon: <Wrench size={16} /> },
            ].map((t) => (
              <Link key={t.to} to={t.to} className="nl-lift flex items-center gap-2 rounded-lg border border-line bg-panel2/50 px-3 py-2.5 text-sm">
                <span className="text-accent">{t.icon}</span>
                {t.label}
              </Link>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">
            Tip: press <kbd className="rounded border border-line px-1">Ctrl</kbd> + <kbd className="rounded border border-line px-1">K</kbd> anywhere to find a lesson, lab, ticket or command.
          </p>
        </Card>
      </div>
    </div>
  );
}
