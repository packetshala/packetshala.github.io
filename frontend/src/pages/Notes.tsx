import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Trash2, Download, Save, Bookmark } from 'lucide-react';
import { api, download, type Note } from '../lib/api';
import { useApp } from '../lib/store';
import { ALL_TOPICS } from '../data/learning';
import { Badge, Button, Card, Empty, Field, Input, PageHeader, Select, Tabs, Textarea, cx } from '../components/ui';

const KINDS = [
  { id: '', label: 'All' },
  { id: 'note', label: 'Notes' },
  { id: 'command', label: 'Saved commands' },
  { id: 'config', label: 'Lab configs' },
];

export function NotesPage() {
  const { backendOk, toast, topics } = useApp();
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [notes, setNotes] = useState<Note[]>([]);
  const [edit, setEdit] = useState<Partial<Note> | null>(null);
  const load = () => api.notes(q, kind).then(setNotes).catch(() => undefined);
  useEffect(() => {
    if (backendOk) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendOk, q, kind]);
  const bookmarks = ALL_TOPICS.filter((t) => topics[t.id]?.bookmarked);

  const save = async () => {
    if (!edit?.title?.trim()) return toast('Give the note a title', 'error');
    const body = { title: edit.title, content: edit.content || '', kind: edit.kind || 'note', tags: edit.tags || '', topic_id: edit.topic_id || '' };
    try {
      const n = edit.id ? await api.updateNote(edit.id, body) : await api.createNote(body);
      setEdit(n);
      toast('Saved', 'ok');
      load();
    } catch (e) {
      toast(`Could not save: ${(e as Error).message}`, 'error');
    }
  };
  const del = async (n: Note) => {
    if (!confirm(`Delete "${n.title}"?`)) return;
    await api.deleteNote(n.id);
    if (edit?.id === n.id) setEdit(null);
    load();
  };
  const exportMd = async () => {
    const all = await api.notes('', '');
    const md = all.map((n) => `## ${n.title}\n\n_${n.kind}${n.tags ? ' · ' + n.tags : ''} · updated ${n.updated_at}_\n\n${n.kind === 'note' ? n.content : '```\n' + n.content + '\n```'}\n`).join('\n---\n\n');
    download(`packetshala-notes-${new Date().toISOString().slice(0, 10)}.md`, `# PacketShala notes\n\n${md}`, 'text/markdown');
  };
  const exportJson = async () => download(`packetshala-notes-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await api.notes('', ''), null, 2));

  if (backendOk === false) return <div className="p-6"><Empty>Notes are stored in the local database, which is not reachable. Close PacketShala and start it again.</Empty></div>;

  return (
    <div className="mx-auto flex h-full max-w-7xl flex-col p-6">
      <PageHeader
        title="Notes"
        subtitle="Your notes, saved commands, lab configurations and personal explanations - searchable and exportable."
        actions={
          <>
            <Button size="sm" onClick={exportMd}>
              <Download size={14} /> Export Markdown
            </Button>
            <Button size="sm" onClick={exportJson}>
              <Download size={14} /> Export JSON
            </Button>
            <Button size="sm" variant="primary" onClick={() => setEdit({ title: '', content: '', kind: 'note', tags: '' })}>
              <Plus size={14} /> New note
            </Button>
          </>
        }
      />
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-5">
        <div className="space-y-3 lg:col-span-2">
          <Input placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} />
          <Tabs value={kind} onChange={setKind} tabs={KINDS} />
          <div className="space-y-1.5">
            {notes.length === 0 && <Empty>No notes{q ? ' match your search' : ' yet'}.</Empty>}
            {notes.map((n) => (
              <div key={n.id} onClick={() => setEdit(n)} className={cx('cursor-pointer rounded-md border p-2.5', edit?.id === n.id ? 'border-accent bg-accent/10' : 'border-line bg-panel hover:bg-panel2')}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{n.title}</span>
                  <Badge>{n.kind}</Badge>
                </div>
                <div className="line-clamp-2 text-xs text-muted">{n.content}</div>
              </div>
            ))}
          </div>
          {bookmarks.length > 0 && (
            <Card title={<span className="flex items-center gap-1.5"><Bookmark size={14} /> Bookmarked topics</span>}>
              <div className="flex flex-wrap gap-1.5">
                {bookmarks.map((t) => (
                  <Link key={t.id} to={`/learn/${t.id}`} className="rounded border border-line px-2 py-0.5 text-xs hover:border-accent">
                    {t.title}
                  </Link>
                ))}
              </div>
            </Card>
          )}
        </div>
        <div className="lg:col-span-3">
          {edit ? (
            <Card
              title={edit.id ? 'Edit note' : 'New note'}
              actions={
                <>
                  {edit.id && (
                    <Button size="sm" variant="danger" onClick={() => del(edit as Note)}>
                      <Trash2 size={13} />
                    </Button>
                  )}
                  <Button size="sm" variant="primary" onClick={save}>
                    <Save size={13} /> Save
                  </Button>
                </>
              }
            >
              <div className="space-y-3">
                <Field label="Title">
                  <Input value={edit.title || ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
                </Field>
                <div className="grid grid-cols-3 gap-3">
                  <Field label="Type">
                    <Select value={edit.kind || 'note'} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
                      <option value="note">Note</option>
                      <option value="command">Command</option>
                      <option value="config">Lab config</option>
                    </Select>
                  </Field>
                  <Field label="Tags">
                    <Input value={edit.tags || ''} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} placeholder="ospf, exam" />
                  </Field>
                  <Field label="Topic">
                    <Select value={edit.topic_id || ''} onChange={(e) => setEdit({ ...edit, topic_id: e.target.value })}>
                      <option value="">-</option>
                      {ALL_TOPICS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Field label="Content">
                  <Textarea rows={16} value={edit.content || ''} onChange={(e) => setEdit({ ...edit, content: e.target.value })} className={edit.kind !== 'note' ? 'font-mono text-[13px]' : ''} />
                </Field>
                {edit.topic_id && (
                  <Link to={`/learn/${edit.topic_id}`} className="text-sm text-accent hover:underline">
                    Open topic
                  </Link>
                )}
              </div>
            </Card>
          ) : (
            <Empty>Select a note or create a new one.</Empty>
          )}
        </div>
      </div>
    </div>
  );
}
