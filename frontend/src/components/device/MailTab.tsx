// E-mail program of a PC, laptop, smartphone or tablet.
import { useState } from 'react';
import { Inbox, Mail, Send, Settings2, Trash2 } from 'lucide-react';
import { useSim, useApp } from '../../lib/store';
import { fetchMail, sendMail } from '../../engine/mail';
import type { Device, MailClient, MailMsg } from '../../engine/types';
import { Button, Callout, Empty, Field, Input, Tabs, Textarea, cx } from '../ui';

type View = 'inbox' | 'write' | 'sent' | 'account';
const blank = (): MailClient => ({ name: '', email: '', incoming: '', outgoing: '', user: '', password: '', inbox: [], sent: [] });

export function MailTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  const touch = useSim((s) => s.touch);
  const setSim = useSim((s) => s.setSim);
  useSim((s) => s.version);
  const toast = useApp((s) => s.toast);
  const c = dev.mail ?? blank();
  const [view, setView] = useState<View>(dev.mail?.email ? 'inbox' : 'account');
  const [acc, setAcc] = useState(c);
  const [draft, setDraft] = useState({ to: '', subject: '', body: '' });
  const [open, setOpen] = useState<MailMsg | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const go = (v: View) => {
    setView(v);
    setMsg(null);
    setOpen(null);
  };
  const save = () => {
    mutate((t) => {
      const d = t.devices[dev.id];
      d.mail = { ...(d.mail ?? blank()), name: acc.name.trim(), email: acc.email.trim(), incoming: acc.incoming.trim(), outgoing: acc.outgoing.trim() || acc.incoming.trim(), user: acc.user.trim(), password: acc.password };
    });
    toast('E-mail account saved', 'ok');
    go('inbox');
  };
  const send = () => {
    const r = sendMail(topo, dev.id, draft);
    touch();
    setSim({ title: `E-mail from ${dev.name} to ${draft.to}`, steps: r.steps, ok: r.ok, note: r.ok ? 'The mail server has it.' : r.reason });
    setMsg({ ok: r.ok, text: r.ok ? `Sent${r.via && r.via.length > 1 ? ` (${r.via.join(' → ')})` : ''}. It waits on the server until the other person receives it.` : r.reason! });
    if (r.ok) setDraft({ to: '', subject: '', body: '' });
  };
  const receive = () => {
    const r = fetchMail(topo, dev.id);
    touch();
    setSim({ title: `Receive e-mail on ${dev.name}`, steps: r.steps, ok: r.ok, note: r.reason });
    setMsg({ ok: r.ok, text: r.ok ? (r.count ? `${r.count} new ${r.count === 1 ? 'message' : 'messages'}` : 'No new messages') : r.reason! });
  };
  const reply = (m: MailMsg) => {
    setDraft({ to: m.from, subject: /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`, body: `\n\n> ${m.body.split('\n').join('\n> ')}` });
    go('write');
  };
  const field = (k: 'name' | 'email' | 'incoming' | 'outgoing' | 'user' | 'password', label: string, ph: string) => (
    <Field label={label}>
      <Input value={acc[k]} type={k === 'password' ? 'password' : 'text'} placeholder={ph} onChange={(e) => setAcc({ ...acc, [k]: e.target.value })} />
    </Field>
  );
  const list = view === 'sent' ? c.sent : c.inbox;
  return (
    <div className="space-y-3 text-sm">
      <Tabs
        value={view}
        onChange={go}
        tabs={[
          { id: 'inbox', label: <Label icon={<Inbox size={14} />} text={`Inbox${c.inbox.length ? ` (${c.inbox.length})` : ''}`} /> },
          { id: 'write', label: <Label icon={<Mail size={14} />} text="Write" /> },
          { id: 'sent', label: <Label icon={<Send size={14} />} text="Sent" /> },
          { id: 'account', label: <Label icon={<Settings2 size={14} />} text="Account" /> },
        ]}
      />
      {msg && <Callout tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Callout>}
      {view === 'account' && (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            {field('name', 'Your name', 'Asha')}
            {field('email', 'E-mail address', 'asha@office.local')}
            {field('incoming', 'Incoming server (POP3)', 'mail.office.local or 192.168.1.10')}
            {field('outgoing', 'Outgoing server (SMTP)', 'the same server')}
            {field('user', 'User name on the server', 'asha')}
            {field('password', 'Password', '')}
          </div>
          <Button size="sm" variant="primary" disabled={!acc.email || !acc.incoming || !acc.user} onClick={save}>
            Save account
          </Button>
          <p className="text-xs text-muted">The server needs the same user under Services, Email. Use only invented names and passwords here: the project file stores them as plain text.</p>
        </div>
      )}
      {view === 'write' && (
        <div className="space-y-2">
          <Field label="To">
            <Input value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} placeholder="ravi@office.local" />
          </Field>
          <Field label="Subject">
            <Input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
          </Field>
          <Textarea rows={6} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} aria-label="Message" />
          <Button size="sm" variant="primary" disabled={!draft.to.trim()} onClick={send}>
            <Send size={13} /> Send
          </Button>
        </div>
      )}
      {(view === 'inbox' || view === 'sent') && (
        <div className="space-y-2">
          {view === 'inbox' && (
            <Button size="sm" variant="primary" onClick={receive}>
              Receive
            </Button>
          )}
          {list.length === 0 && <Empty>{view === 'inbox' ? 'No messages. Click Receive to ask the mail server.' : 'Nothing sent yet.'}</Empty>}
          {[...list].reverse().map((m, k) => (
            <button key={k} onClick={() => setOpen(open === m ? null : m)} className={cx('block w-full cursor-pointer rounded-md border px-2 py-1.5 text-left', open === m ? 'border-accent bg-accent/5' : 'border-line hover:bg-panel2')}>
              <span className="flex justify-between gap-2">
                <b className="truncate">{m.subject || '(no subject)'}</b>
                <span className="truncate text-xs text-muted">{view === 'sent' ? `to ${m.to}` : m.from}</span>
              </span>
              {open === m && <span className="mt-2 block text-xs whitespace-pre-wrap">{m.body || '(empty)'}</span>}
            </button>
          ))}
          {open && view === 'inbox' && (
            <div className="flex gap-2">
              <Button size="sm" onClick={() => reply(open)}>
                Reply
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  mutate((t) => {
                    const b = t.devices[dev.id].mail!;
                    b.inbox = b.inbox.filter((m) => m !== open);
                  });
                  setOpen(null);
                }}
              >
                <Trash2 size={13} /> Delete
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Label({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <span className="flex items-center gap-1.5">
      {icon} {text}
    </span>
  );
}
