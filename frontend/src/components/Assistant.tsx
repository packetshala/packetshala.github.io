import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { create } from 'zustand';
import { Bot, ExternalLink, Flag, KeyRound, Paperclip, Plus, Send, Sparkles, Square, X } from 'lucide-react';
import { aiChat, api, type AiChatMsg, type AiStatus } from '../lib/api';
import { buildNetworkContext } from '../lib/aiContext';
import { PRIVACY_URL, reportUrl } from '../lib/links';
import { useApp, useSim, isLocked } from '../lib/store';
import { WEB } from '../lib/version';
import { Button, Code, Field, Input, Md, Modal, Select } from './ui';

// ---------------------------------------------------------------------------
// chat state (kept in localStorage so a chat survives a restart)
// ---------------------------------------------------------------------------
export interface ChatItem extends AiChatMsg {
  id: number;
  error?: string;
  meta?: string; // "Claude Opus 5.5 · 2.1k in / 350 out"
  stopped?: boolean;
}

interface AssistantState {
  open: boolean;
  msgs: ChatItem[];
  busy: boolean;
  status: AiStatus | null;
  includeNet: boolean;
  setOpen: (v: boolean) => void;
  toggle: () => void;
  newChat: () => void;
  refresh: () => Promise<void>;
  send: (text: string) => Promise<void>;
  stop: () => void;
  setIncludeNet: (v: boolean) => void;
}

const LS = 'netlab.ai.chat';
let ctrl: AbortController | null = null;
let seq = Date.now();

function loadChat(): { msgs: ChatItem[]; open: boolean; includeNet: boolean } {
  try {
    const j = JSON.parse(localStorage.getItem(LS) || '{}');
    return { msgs: Array.isArray(j.msgs) ? j.msgs : [], open: !!j.open, includeNet: j.includeNet !== false };
  } catch {
    return { msgs: [], open: false, includeNet: true };
  }
}
const initial = loadChat();

const MODEL_NAME: Record<string, string> = { 'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-haiku-5-5': 'Claude Haiku 5.5' };
const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** True while a practical exam runs: the assistant is switched off then. */
export function examRunning(): boolean {
  return isLocked(useSim.getState().mission, 'ai');
}

export const useAssistant = create<AssistantState>((set, get) => ({
  open: initial.open,
  msgs: initial.msgs.filter((m) => m.content || m.error),
  busy: false,
  status: null,
  includeNet: initial.includeNet,
  setOpen: (v) => {
    set({ open: v });
    if (v) get().refresh();
  },
  toggle: () => get().setOpen(!get().open),
  newChat: () => {
    get().stop();
    set({ msgs: [] });
  },
  setIncludeNet: (v) => set({ includeNet: v }),
  refresh: async () => {
    try {
      set({ status: await api.aiStatus() });
    } catch {
      set({ status: null });
    }
  },
  stop: () => {
    ctrl?.abort();
    ctrl = null;
  },
  send: async (text) => {
    const q = text.trim();
    if (!q || get().busy) return;
    if (examRunning()) {
      useApp.getState().toast('The AI assistant is switched off during a practical exam.', 'error');
      return;
    }
    let context: string | undefined;
    if (get().includeNet) {
      const s = useSim.getState();
      const snap = buildNetworkContext(s.topo, { selected: s.selected, mission: s.mission, projectName: s.projectName });
      // send the snapshot again only when the network changed since the last one in this chat
      const last = [...get().msgs].reverse().find((m) => m.context);
      if (snap !== last?.context) context = snap;
    }
    const user: ChatItem = { id: ++seq, role: 'user', content: q, context };
    const reply: ChatItem = { id: ++seq, role: 'assistant', content: '' };
    set({ msgs: [...get().msgs, user, reply], busy: true });
    const patch = (p: Partial<ChatItem>) => set({ msgs: get().msgs.map((m) => (m.id === reply.id ? { ...m, ...p } : m)) });
    const history: AiChatMsg[] = get()
      .msgs.filter((m) => m.id !== reply.id && !(m.role === 'assistant' && !m.content))
      .map(({ role, content, context: c }) => ({ role, content, ...(c ? { context: c } : {}) }));
    ctrl = new AbortController();
    let acc = '';
    try {
      await aiChat(
        history,
        (e) => {
          if ('t' in e) {
            acc += e.t;
            patch({ content: acc });
          } else if ('error' in e) patch({ error: e.error });
          else if ('done' in e) {
            const name = MODEL_NAME[e.model] ?? e.model;
            patch({
              meta: `${name}${e.fallback ? ' (fallback model)' : ''} · ${k(e.usage.input + e.usage.cache_read + e.usage.cache_write)} in / ${k(e.usage.output)} out tokens`,
              ...(e.stop === 'refusal' ? { error: 'The AI declined to answer this question. Try asking it differently.' } : {}),
              ...(e.stop === 'max_tokens' ? { error: 'The answer was too long and got cut off. Ask for a shorter answer or the next part.' } : {}),
            });
          }
        },
        ctrl.signal,
      );
    } catch (err) {
      if ((err as Error).name === 'AbortError') patch({ stopped: true });
      else patch({ error: (err as Error).message || 'Request failed' });
    } finally {
      ctrl = null;
      set({ busy: false });
      get().refresh(); // the model name may have been chosen automatically
      // drop the user's question from history if nothing came back, so it can simply be asked again
      const r = get().msgs.find((m) => m.id === reply.id);
      if (r && !r.content && !r.error && r.stopped) set({ msgs: get().msgs.filter((m) => m.id !== reply.id && m.id !== user.id) });
    }
  },
}));

useAssistant.subscribe((s) => {
  try {
    localStorage.setItem(LS, JSON.stringify({ msgs: s.msgs.slice(-80), open: s.open, includeNet: s.includeNet }));
  } catch {
    /* storage full: ignore */
  }
});

// ---------------------------------------------------------------------------
// rendering helpers
// ---------------------------------------------------------------------------
/** Markdown with copyable code blocks (works while the text is still streaming). */
function Answer({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const re = /```[^\n]*\n?([\s\S]*?)(```|$)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(<Md key={n++} text={text.slice(last, m.index)} />);
    const code = m[1].replace(/\n$/, '');
    if (code.trim()) parts.push(<Code key={n++} className="my-2">{code}</Code>);
    last = re.lastIndex;
    if (m[0].length === 0) break;
  }
  if (last < text.length) parts.push(<Md key={n++} text={text.slice(last)} />);
  return <div className="text-sm leading-relaxed">{parts}</div>;
}

function quickPrompts(path: string, hasMission: boolean, devCount: number): string[] {
  if (path.startsWith('/simulator')) {
    const p = devCount
      ? ['Mere network mein kya galat hai? Check karke batao.', 'Mera ping fail kyun ho raha hai?', 'Is network ko step by step samjhao.']
      : ['Router aur PC ko kaise connect karun? Step by step batao.', 'Ek simple LAN banana sikhao: 1 switch, 2 PC.', 'Router ko basic config kaise dun?'];
    if (hasMission) p.unshift('Is lab ka next step kya hai? Sirf hint do.');
    return [...p, 'VLAN kaise banate hain?'];
  }
  if (path.startsWith('/subnetting')) return ['192.168.10.0/26 ka subnetting samjhao.', 'VLSM kaise karte hain? Example ke saath.', 'Wildcard mask kya hota hai?'];
  if (path.startsWith('/quiz')) return ['OSPF aur EIGRP mein kya farak hai?', 'STP kaise loop rokta hai?', 'CCNA exam ki tayari kaise karun?'];
  return ['Router aur PC ko kaise connect karun?', 'Straight aur crossover cable kab use karte hain?', 'Default gateway kya hota hai?', 'OSPF basic config batao.'];
}

function Setup({ status, onSaved }: { status: AiStatus | null; onSaved: () => void }) {
  const [provider, setProvider] = useState<'gemini' | 'claude'>(status?.provider === 'claude' && status.key ? 'claude' : 'gemini');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useApp((s) => s.toast);
  const save = async () => {
    setBusy(true);
    try {
      await api.aiConfig(provider === 'gemini' ? { provider, gemini_key: key.trim() } : { provider, api_key: key.trim() });
      setKey('');
      toast(`API key saved ${WEB ? 'in this browser' : 'on this computer'}`, 'ok');
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const tab = (id: 'gemini' | 'claude', label: string, sub: string) => (
    <button
      className={`flex-1 cursor-pointer rounded-md border px-2 py-1.5 text-left ${provider === id ? 'border-accent bg-accent/10' : 'border-line hover:border-accent/60'}`}
      onClick={() => (setProvider(id), setKey(''))}
    >
      <div className="text-sm font-medium">{label}</div>
      <div className="text-[11px] text-muted">{sub}</div>
    </button>
  );
  return (
    <div className="space-y-3 p-4 text-sm">
      <div className="flex items-center gap-2 font-semibold">
        <KeyRound size={16} className="text-accent" /> One-time setup
      </div>
      {!status && <p className="text-bad">The PacketShala backend is not reachable, so the assistant cannot work right now.</p>}
      {WEB ? (
        <p className="text-muted">The assistant uses Google Gemini over the internet. You need your own key; the free tier is enough:</p>
      ) : (
        <>
          <p className="text-muted">The assistant works over the internet with an AI service. Choose one and paste its key:</p>
          <div className="flex gap-2">
            {tab('gemini', 'Google Gemini', 'free tier, daily limit')}
            {tab('claude', 'Claude (Anthropic)', 'paid per question')}
          </div>
        </>
      )}
      {provider === 'gemini' ? (
        <>
          <ol className="list-decimal space-y-1 pl-5 text-muted">
            <li>
              Open <b className="text-fg">aistudio.google.com</b> and sign in with your Google account.
            </li>
            <li>
              Click <b className="text-fg">Get API key</b> → <b className="text-fg">Create API key</b>, copy it (starts with <code>AQ.</code>, older keys with <code>AIza</code>). No card needed.
            </li>
            <li>
              {WEB ? 'Paste it below. It is stored only in this browser and sent only to Google; it is never in backups. Do not save it on a shared computer.' : 'Paste it below. It is stored only on this computer (file ai.json next to your data), never in backups.'}
            </li>
          </ol>
          <p className="text-xs text-muted">
            Google's rule: only for people aged 18 or older. Free tier: only a limited number of questions per minute and per day (Google sets the numbers). On the free tier Google may use what you send to improve its products, so do not type personal information.
          </p>
        </>
      ) : (
        <ol className="list-decimal space-y-1 pl-5 text-muted">
          <li>
            Open <b className="text-fg">platform.claude.com</b> and sign in (this Claude Console account is separate from claude.ai).
          </li>
          <li>Add a little credit under Billing (a few US cents per question with Opus; Haiku is much cheaper).</li>
          <li>
            Go to <b className="text-fg">API keys</b> → Create key, copy it (starts with <code>sk-ant-</code>).
          </li>
          <li>Paste it below. It is stored only on this computer (file ai.json next to your data), never in backups.</li>
        </ol>
      )}
      <div className="flex gap-2">
        <Input type="password" placeholder={provider === 'gemini' ? 'AQ... or AIza...' : 'sk-ant-...'} value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && save()} autoComplete="off" spellCheck={false} />
        <Button variant="primary" disabled={!key.trim() || busy || !status} onClick={save}>
          Save
        </Button>
      </div>
      <p className="text-xs text-muted">
        With a key saved, your questions (and your network, when <b>Include my network</b> is ticked) are sent to {provider === 'gemini' ? 'Google' : 'Anthropic'} to get the answer. Remove the key in Settings to stop this.{' '}
        <a href={PRIVACY_URL} target="_blank" rel="noreferrer" className="text-accent underline">
          Privacy policy
        </a>
      </p>
      <p className="text-xs text-muted">
        Switch the service or the model any time in{' '}
        <Link to="/settings" className="text-accent underline">
          Settings → AI assistant
        </Link>
        .
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// the panel
// ---------------------------------------------------------------------------
export function AssistantPanel() {
  const { open, msgs, busy, status, includeNet, setOpen, newChat, send, stop, setIncludeNet, refresh } = useAssistant();
  const loc = useLocation();
  const mission = useSim((s) => s.mission);
  const devCount = useSim((s) => Object.keys(s.topo.devices).length);
  const [text, setText] = useState('');
  const [snap, setSnap] = useState<string | null>(null);
  const [report, setReport] = useState<ChatItem | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const exam = isLocked(mission, 'ai');

  useEffect(() => {
    if (open) {
      refresh();
      setTimeout(() => taRef.current?.focus(), 50);
    }
  }, [open, refresh]);
  useEffect(() => {
    const el = listRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [msgs]);
  const chips = useMemo(() => quickPrompts(loc.pathname, !!mission && !exam, devCount), [loc.pathname, mission, exam, devCount]);
  if (!open) return null;

  const ready = !!status?.configured;
  const submit = (q = text) => {
    if (!q.trim() || busy) return;
    send(q);
    setText('');
  };

  return (
    <aside className="flex w-[370px] shrink-0 flex-col border-l border-line bg-panel max-md:fixed max-md:inset-0 max-md:z-50 max-md:w-auto max-md:border-l-0" aria-label="AI assistant">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Sparkles size={16} className="text-accent" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">AI Assistant</div>
          <div className="truncate text-[11px] text-muted">{!status ? 'not connected' : status.configured ? `${status.active_label} · can make mistakes` : 'not set up yet'}</div>
        </div>
        <Button size="sm" onClick={newChat} title="Start a new chat" disabled={!msgs.length}>
          <Plus size={14} /> New
        </Button>
        <button className="cursor-pointer rounded p-1 text-muted hover:bg-panel2 hover:text-fg" onClick={() => setOpen(false)} title="Close" aria-label="Close assistant">
          <X size={16} />
        </button>
      </div>

      {!ready ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Setup status={status} onSaved={refresh} />
        </div>
      ) : (
        <>
          <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {exam && <div className="rounded-md border border-warn/40 bg-warn/10 p-3 text-sm">A practical exam is running, so the assistant is switched off until you submit or leave the exam.</div>}
            {!msgs.length && !exam && (
              <div className="space-y-3 pt-2 text-sm">
                <div className="flex items-start gap-2">
                  <Bot size={18} className="mt-0.5 shrink-0 text-accent" />
                  <p>
                    Namaste! Main aapka CCNA tutor hoon. Kuch bhi poochho: device kaise connect karein, commands, ping kyun fail ho raha hai, ya koi concept.
                    {loc.pathname.startsWith('/simulator') && ' Main aapka current network bhi dekh sakta hoon.'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {chips.map((c) => (
                    <button key={c} className="cursor-pointer rounded-full border border-line px-2.5 py-1 text-left text-xs hover:border-accent hover:text-accent" onClick={() => submit(c)}>
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex flex-col items-end gap-1">
                  <div className="max-w-[85%] rounded-lg rounded-br-sm bg-accent/15 px-3 py-2 text-sm whitespace-pre-wrap">{m.content}</div>
                  {m.context && (
                    <button className="flex cursor-pointer items-center gap-1 text-[11px] text-muted hover:text-accent" onClick={() => setSnap(m.context!)} title="See exactly what was sent">
                      <Paperclip size={11} /> network snapshot sent
                    </button>
                  )}
                </div>
              ) : (
                <div key={m.id} className="flex items-start gap-2">
                  <Bot size={18} className="mt-0.5 shrink-0 text-accent" />
                  <div className="min-w-0 flex-1">
                    {m.content ? <Answer text={m.content} /> : !m.error && !m.stopped && <Thinking />}
                    {m.stopped && <div className="text-xs text-muted">(stopped)</div>}
                    {m.error && <div className="mt-1 rounded-md border border-bad/40 bg-bad/10 px-2.5 py-1.5 text-sm">{m.error}</div>}
                    {m.meta && (
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-muted">
                        <span className="min-w-0 flex-1">{m.meta}</span>
                        {m.content && (
                          <button className="flex shrink-0 cursor-pointer items-center gap-1 hover:text-accent" onClick={() => setReport(m)} title="Tell the developer about a wrong or inappropriate answer">
                            <Flag size={10} /> Report
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ),
            )}
          </div>

          <div className="border-t border-line p-2">
            <textarea
              ref={taRef}
              className="block max-h-40 min-h-[60px] w-full resize-y rounded-md border border-line bg-bg px-2.5 py-2 text-sm outline-none focus:border-accent disabled:opacity-60"
              placeholder={exam ? 'Switched off during the exam' : 'Apna sawaal likho… (Enter = send, Shift+Enter = new line)'}
              value={text}
              disabled={exam}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <div className="mt-1.5 flex items-center gap-2">
              <label className="flex flex-1 cursor-pointer items-center gap-1.5 text-xs text-muted" title="Sends your devices, IPs, cables and running-configs with the question">
                <input type="checkbox" checked={includeNet} onChange={(e) => setIncludeNet(e.target.checked)} />
                Include my network {devCount ? `(${devCount} device${devCount > 1 ? 's' : ''})` : ''}
              </label>
              {busy ? (
                <Button size="sm" variant="danger" onClick={stop}>
                  <Square size={12} /> Stop
                </Button>
              ) : (
                <Button size="sm" variant="primary" onClick={() => submit()} disabled={!text.trim() || exam}>
                  <Send size={13} /> Send
                </Button>
              )}
            </div>
            <p className="mt-1 text-[10px] leading-snug text-muted">Your question{includeNet ? ' and network snapshot' : ''} go to {status?.provider === 'gemini' ? 'Google' : 'Anthropic'} to get the answer. AI can be wrong: check commands with show/ping.</p>
          </div>
        </>
      )}
      <Modal open={snap !== null} onClose={() => setSnap(null)} title="Network snapshot sent with this question" wide>
        <p className="mb-2 text-sm text-muted">This is exactly the text about your network that was sent to the AI.</p>
        <pre tabIndex={0} className="max-h-[60vh] overflow-auto rounded-md bg-term p-3 font-mono text-xs whitespace-pre-wrap text-termfg">{snap}</pre>
      </Modal>
      {report && <ReportAnswer key={report.id} item={report} onClose={() => setReport(null)} />}
    </aside>
  );
}

const REASONS = ['Inappropriate or offensive', 'Wrong or misleading', 'Something else'];

/** Report an AI answer to the developer: a GitHub page that the user reads and sends. */
export function ReportAnswer({ item, onClose }: { item: ChatItem; onClose: () => void }) {
  const [reason, setReason] = useState(REASONS[0]);
  const [text, setText] = useState(item.content);
  const url = reportUrl(`AI answer: ${reason}`, `**Problem:** ${reason}\n**AI:** ${item.meta ?? 'unknown'}\n\n**Answer:**\n${text}`);
  return (
    <Modal open onClose={onClose} title="Report this AI answer">
      <div className="space-y-3 text-sm">
        <p>
          This opens a page on GitHub with the text below filled in. Nothing is sent until you press the green button there (a free GitHub account is needed).
        </p>
        <p className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2">
          <b>Reports are public.</b> Remove anything private from the text first.
        </p>
        <Field label="What is wrong?">
          <Select value={reason} onChange={(e) => setReason(e.target.value)} className="w-full">
            {REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
        </Field>
        <Field label="AI answer">
          <textarea className="block h-44 w-full resize-y rounded-md border border-line bg-bg px-2.5 py-2 text-xs outline-none focus:border-accent" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <a href={url} target="_blank" rel="noreferrer" onClick={onClose} className="inline-flex items-center gap-1.5 rounded-md bg-btn px-3 py-1.5 font-medium text-white hover:opacity-90">
            <ExternalLink size={14} /> Open the report page
          </a>
        </div>
      </div>
    </Modal>
  );
}

function Thinking() {
  return (
    <div className="flex items-center gap-1.5 py-1 text-sm text-muted">
      <span className="inline-flex gap-0.5">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-accent" style={{ animationDelay: `${i * 150}ms` }} />
        ))}
      </span>
      Soch raha hoon…
    </div>
  );
}

/** Sidebar / toolbar button that opens the assistant. */
export function AssistantButton({ className, compact, iconOnly }: { className?: string; compact?: boolean; iconOnly?: boolean }) {
  const open = useAssistant((s) => s.open);
  const toggle = useAssistant((s) => s.toggle);
  return (
    <Button size="sm" variant={open ? 'primary' : 'default'} onClick={toggle} className={className} title="AI assistant: ask how to do anything" aria-label="Ask AI assistant">
      <Sparkles size={14} className="shrink-0" /> {iconOnly ? null : compact ? 'Ask AI' : 'AI Assistant'}
    </Button>
  );
}

