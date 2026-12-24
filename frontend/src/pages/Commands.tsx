import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { COMMAND_REF, CATEGORIES } from '../data/commands';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { Badge, Button, Card, Code, Input, PageHeader, cx } from '../components/ui';
import { NotebookPen } from 'lucide-react';

export function CommandsPage() {
  // the search box (Ctrl+K) links here as /commands?q=<command>
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [cat, setCat] = useState('');
  const [open, setOpen] = useState<string | null>(params.get('q'));
  const { toast, backendOk } = useApp();
  const ql = q.toLowerCase();
  const list = COMMAND_REF.filter((c) => (!cat || c.category === cat) && (!q || (c.cmd + ' ' + c.purpose + ' ' + c.syntax).toLowerCase().includes(ql)));
  const save = async (c: (typeof COMMAND_REF)[number]) => {
    try {
      await api.createNote({ title: c.cmd, content: `${c.purpose}\n\nMode: ${c.mode}\nSyntax: ${c.syntax}\nExample: ${c.example}`, kind: 'command', tags: c.category });
      toast('Saved to your commands in Notes', 'ok');
    } catch (e) {
      toast(`Could not save: ${(e as Error).message}`, 'error');
    }
  };
  return (
    <div className="mx-auto max-w-6xl p-6">
      <PageHeader title="Command Reference" subtitle={`${COMMAND_REF.length} Cisco IOS-style commands supported by PacketShala's CLI. Every example here is tested against the simulator. "Approximated" = accepted, only partly simulated.`} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input placeholder="Search commands, e.g. trunk, nat, ospf…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" autoFocus />
        <button onClick={() => setCat('')} className={cx('cursor-pointer rounded-full border px-2.5 py-0.5 text-xs', !cat ? 'border-accent bg-accent/15 text-accent' : 'border-line text-muted')}>
          All
        </button>
        {CATEGORIES.map((c) => (
          <button key={c} onClick={() => setCat(c)} className={cx('cursor-pointer rounded-full border px-2.5 py-0.5 text-xs', cat === c ? 'border-accent bg-accent/15 text-accent' : 'border-line text-muted')}>
            {c}
          </button>
        ))}
      </div>
      <div className="space-y-2">
        {list.map((c) => {
          const isOpen = open === c.cmd || (q.length > 2 && list.length <= 3);
          return (
            <Card key={c.cmd + c.category} bodyClass="p-0">
              <button className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left max-md:flex-wrap max-md:gap-1" onClick={() => setOpen(isOpen ? null : c.cmd)}>
                <code className="min-w-56 max-md:w-full max-md:min-w-0 font-mono text-sm font-semibold text-accent">{c.cmd}</code>
                <span className="flex-1 text-sm">{c.purpose}</span>
                {c.approx && <Badge tone="warn">Approximated</Badge>}
                <Badge className="max-md:hidden">{c.category}</Badge>
              </button>
              {isOpen && (
                <div className="grid gap-3 border-t border-line px-4 py-3 text-sm md:grid-cols-2">
                  <div className="space-y-2">
                    <div>
                      <span className="text-muted">Mode: </span>
                      {c.mode}
                    </div>
                    <div>
                      <div className="text-muted">Syntax</div>
                      <Code>{c.syntax}</Code>
                    </div>
                    <div>
                      <div className="text-muted">Example</div>
                      <Code>{c.example}</Code>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {c.output && (
                      <div>
                        <div className="text-muted">Expected output</div>
                        <Code>{c.output}</Code>
                      </div>
                    )}
                    <div>
                      <span className="text-muted">Related: </span>
                      {c.related.map((r) => (
                        <button key={r} className="mr-2 cursor-pointer font-mono text-accent hover:underline" onClick={() => setQ(r)}>
                          {r}
                        </button>
                      ))}
                    </div>
                    {backendOk && (
                      <Button size="sm" variant="ghost" onClick={() => save(c)}>
                        <NotebookPen size={13} /> Save to my commands
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </Card>
          );
        })}
        {list.length === 0 && <p className="text-sm text-muted">No command matches. In the CLI you can also type <code>?</code> to list every command available in the current mode.</p>}
      </div>
    </div>
  );
}
