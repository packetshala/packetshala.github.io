import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, CheckCircle2, Circle, Play, NotebookPen } from 'lucide-react';
import { MODULES, ALL_TOPICS, topicById } from '../data/learning';
import { ALL_LABS } from '../data/labs';
import { QUIZ_BANK, shuffle, shuffleOptions } from '../data/quiz';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { startMission } from '../lib/missions';
import { Badge, Bi, Button, Card, Code, Input, Md, PageHeader, ProgressRing, Textarea, Modal } from '../components/ui';
import { QuizRunner } from '../components/QuizRunner';

export function LearnPage() {
  const topics = useApp((s) => s.topics);
  const [q, setQ] = useState('');
  const done = ALL_TOPICS.filter((t) => topics[t.id]?.completed).length;
  const bookmarks = ALL_TOPICS.filter((t) => topics[t.id]?.bookmarked);
  const ql = q.toLowerCase();
  return (
    <div className="mx-auto max-w-6xl p-6">
      <PageHeader title="CCNA Learning" subtitle={`Organized by the CCNA 200-301 exam topics. ${done} of ${ALL_TOPICS.length} topics completed. Explanations in English and Hindi (change in Settings).`} actions={<Input placeholder="Search topics…" value={q} onChange={(e) => setQ(e.target.value)} className="w-64" />} />
      {bookmarks.length > 0 && !q && (
        <Card title="Bookmarked topics" className="mb-4">
          <div className="flex flex-wrap gap-2">
            {bookmarks.map((t) => (
              <Link key={t.id} to={`/learn/${t.id}`} className="rounded-md border border-line px-2.5 py-1 text-sm hover:border-accent">
                <BookmarkCheck size={13} className="mr-1 inline text-accent" />
                {t.title}
              </Link>
            ))}
          </div>
        </Card>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {MODULES.map((m) => {
          const list = m.topics.filter((t) => !q || (t.title + t.en).toLowerCase().includes(ql));
          if (q && list.length === 0) return null;
          const mdone = m.topics.filter((t) => topics[t.id]?.completed).length;
          return (
            <section key={m.id} className="rounded-xl border border-line bg-panel p-4 shadow-[var(--c-shadow)]">
              <div className="flex items-start gap-4">
                <ProgressRing value={(100 * mdone) / m.topics.length} size={64} stroke={6} tone={mdone === m.topics.length ? 'ok' : 'accent'} label={<span className="text-[13px]">{mdone}/{m.topics.length}</span>} />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold tracking-wide text-muted uppercase">
                    Module {m.num} · {m.weight === 'extra' ? 'not part of the exam' : `exam weight ${m.weight}`}
                  </div>
                  <h2 className="text-base font-semibold">{m.title}</h2>
                  <p className="mt-1 text-sm text-muted">{m.intro}</p>
                </div>
              </div>
              <ul className="mt-3 grid gap-x-3 gap-y-0.5 border-t border-line pt-3 sm:grid-cols-2">
                {list.map((t) => (
                  <li key={t.id}>
                    <Link to={`/learn/${t.id}`} className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm hover:bg-panel2 hover:text-accent">
                      {topics[t.id]?.completed ? <CheckCircle2 size={14} className="shrink-0 text-ok" /> : <Circle size={14} className="shrink-0 text-muted" />}
                      <span className="min-w-0">{t.title}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function TopicPage() {
  const { id = '' } = useParams();
  const t = topicById(id);
  const nav = useNavigate();
  const { topics, setTopic, toast, backendOk } = useApp();
  const [quiz, setQuiz] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const qs = useMemo(() => shuffle(QUIZ_BANK.filter((q) => q.topic === id)).map(shuffleOptions), [id, quiz]);
  if (!t) return <div className="p-6">Topic not found.</div>;
  const i = ALL_TOPICS.findIndex((x) => x.id === t.id);
  const prev = ALL_TOPICS[i - 1];
  const next = ALL_TOPICS[i + 1];
  const p = topics[t.id];
  const labs = ALL_LABS.filter((l) => l.topic === t.id || t.labs?.includes(l.id));

  const saveNote = async () => {
    try {
      await api.createNote({ title: `My notes: ${t.title}`, content: note, kind: 'note', topic_id: t.id, tags: t.module.title });
      toast('Note saved', 'ok');
      setNoteOpen(false);
      setNote('');
    } catch (e) {
      toast(`Could not save: ${(e as Error).message}`, 'error');
    }
  };

  return (
    <div className="mx-auto max-w-5xl p-6">
      <Link to="/learn" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft size={14} /> Module {t.module.num}: {t.module.title}
      </Link>
      <PageHeader
        title={t.title}
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={() => setTopic(t.id, { bookmarked: !p?.bookmarked })} title="Bookmark">
              {p?.bookmarked ? <BookmarkCheck size={15} className="text-accent" /> : <Bookmark size={15} />} {p?.bookmarked ? 'Bookmarked' : 'Bookmark'}
            </Button>
            {backendOk && (
              <Button size="sm" variant="ghost" onClick={() => setNoteOpen(true)}>
                <NotebookPen size={15} /> Add my explanation
              </Button>
            )}
            {p?.completed ? (
              <Button size="sm" variant="ok" onClick={() => setTopic(t.id, { completed: false })}>
                <CheckCircle2 size={15} /> Completed
              </Button>
            ) : (
              <Button size="sm" variant="primary" onClick={() => setTopic(t.id, { completed: true }, t.title)}>
                Mark as completed
              </Button>
            )}
          </>
        }
      />
      <Card title="Explanation">
        <Bi en={<Md text={t.en} />} hi={<Md text={t.hi} />} />
      </Card>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Practical example">
          <Md text={t.example} />
        </Card>
        {t.diagram && (
          <Card title="Network diagram">
            <Code>{t.diagram}</Code>
          </Card>
        )}
      </div>
      {t.commands && t.commands.length > 0 && (
        <Card title="Important commands" className="mt-4">
          <table className="w-full text-sm">
            <tbody>
              {t.commands.map(([c, d]) => (
                <tr key={c} className="border-t border-line first:border-0">
                  <td className="py-1.5 pr-4 font-mono text-[13px] whitespace-pre-wrap text-accent">{c}</td>
                  <td className="py-1.5">{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Common mistakes">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {t.mistakes.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Card>
        <Card title="Practical exercise">
          <Md text={t.exercise} />
          {labs.length > 0 && (
            <div className="mt-3 space-y-1.5 border-t border-line pt-3">
              <div className="text-xs font-medium text-muted uppercase">Related labs</div>
              {labs.map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-2 text-sm">
                  <Link to={`/labs/${l.id}`} className="hover:text-accent">
                    Lab {l.num}: {l.title}
                  </Link>
                  <Button size="sm" onClick={() => startMission('lab', l.id) && nav('/simulator')}>
                    <Play size={13} /> Start
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
      <div className="mt-4">
        {quiz ? (
          <QuizRunner key={t.id} questions={qs} title={`Quiz: ${t.title}`} mode="topic" instant onExit={() => setQuiz(false)} />
        ) : (
          <Card title="Quiz">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted">{qs.length} questions on this topic, with explanations.</span>
              <Button variant="primary" disabled={!qs.length} onClick={() => setQuiz(true)}>
                Start quiz
              </Button>
            </div>
          </Card>
        )}
      </div>
      <div className="mt-6 flex flex-wrap justify-between gap-2">
        {prev ? (
          <Button variant="ghost" onClick={() => nav(`/learn/${prev.id}`)}>
            <ArrowLeft size={14} /> {prev.title}
          </Button>
        ) : (
          <span />
        )}
        {next && (
          <Button variant="ghost" onClick={() => nav(`/learn/${next.id}`)}>
            {next.title} <ArrowRight size={14} />
          </Button>
        )}
      </div>
      <Modal open={noteOpen} onClose={() => setNoteOpen(false)} title={`My explanation: ${t.title}`}>
        <Textarea rows={8} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Write it in your own words (English or Hindi)…" />
        <div className="mt-3 flex justify-end gap-2">
          <Badge>Saved in Notes</Badge>
          <Button variant="primary" disabled={!note.trim()} onClick={saveNote}>
            Save note
          </Button>
        </div>
      </Modal>
    </div>
  );
}
