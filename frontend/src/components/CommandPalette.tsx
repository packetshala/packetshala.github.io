import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, FileText, FlaskConical, Wrench, Building2, Terminal, Zap, CheckCircle2, Moon, Sun, Sparkles, CornerDownLeft, Clock } from 'lucide-react';
import { ALL_NAV } from './nav';
import { MODULES } from '../data/learning';
import { ALL_LABS } from '../data/labs';
import { TROUBLE } from '../data/trouble';
import { OFFICES } from '../data/office';
import { COMMAND_REF } from '../data/commands';
import { useApp } from '../lib/store';
import { useAssistant } from './Assistant';
import { cx } from './ui';
import { usePalette } from './paletteStore';


type Kind = 'action' | 'page' | 'topic' | 'lab' | 'ticket' | 'office' | 'command';

interface Item {
  id: string;
  kind: Kind;
  title: string;
  sub?: string;
  hay: string;
  done?: boolean;
  mono?: boolean;
  icon: ReactNode;
  run: () => void;
}

const KIND_LABEL: Record<Kind, string> = {
  action: 'Actions',
  page: 'Pages',
  topic: 'Lessons',
  lab: 'Labs',
  ticket: 'Troubleshooting tickets',
  office: 'Office network labs',
  command: 'Commands',
};
const KIND_WEIGHT: Record<Kind, number> = { page: 8, action: 6, topic: 5, lab: 5, ticket: 4, office: 4, command: 3 };
const PER_KIND = 8;
const RECENT_KEY = 'packetshala.ui.palette.recent';

function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function score(it: Item, q: string, tokens: string[]): number {
  if (!tokens.every((t) => it.hay.includes(t))) return -1;
  const t = it.title.toLowerCase();
  let s = KIND_WEIGHT[it.kind];
  if (t === q) s += 150;
  else if (t.startsWith(q)) s += 100;
  else if (t.includes(q)) s += 60;
  for (const tok of tokens) {
    if (t.includes(tok)) s += 10;
    if (new RegExp(`(^|[^a-z0-9])${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(t)) s += 6;
  }
  return s;
}

function useItems(close: () => void): Item[] {
  const nav = useNavigate();
  const topics = useApp((s) => s.topics);
  const labs = useApp((s) => s.labs);
  const trouble = useApp((s) => s.trouble);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const assistantOpen = useAssistant((s) => s.open);
  const toggleAssistant = useAssistant((s) => s.toggle);
  return useMemo(() => {
    const go = (to: string) => () => {
      close();
      nav(to);
    };
    const items: Item[] = [];
    items.push(
      {
        id: 'act:theme',
        kind: 'action',
        title: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        hay: 'theme dark light mode colour color appearance',
        icon: theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />,
        run: () => {
          close();
          setTheme(theme === 'dark' ? 'light' : 'dark');
        },
      },
      {
        id: 'act:ai',
        kind: 'action',
        title: assistantOpen ? 'Close the AI assistant' : 'Ask the AI assistant',
        hay: 'ai assistant ask help chat gemini claude',
        icon: <Sparkles size={15} />,
        run: () => {
          close();
          toggleAssistant();
        },
      },
    );
    for (const n of ALL_NAV) {
      const Icon = n.icon;
      items.push({ id: `page:${n.to}`, kind: 'page', title: n.label, hay: `${n.label} ${n.words ?? ''}`.toLowerCase(), icon: <Icon size={15} />, run: go(n.to) });
    }
    for (const m of MODULES)
      for (const t of m.topics)
        items.push({
          id: `topic:${t.id}`,
          kind: 'topic',
          title: t.title,
          sub: `Module ${m.num}: ${m.title}`,
          hay: `${t.title} ${m.title} ${t.en}`.toLowerCase(),
          done: !!topics[t.id]?.completed,
          icon: <FileText size={15} />,
          run: go(`/learn/${t.id}`),
        });
    for (const l of ALL_LABS)
      items.push({
        id: `lab:${l.id}`,
        kind: 'lab',
        title: `Lab ${l.num}: ${l.title}`,
        sub: `${l.level}${labs[l.id]?.status === 'in_progress' ? ' · in progress' : ''}`,
        hay: `lab ${l.num} ${l.title} ${l.level} ${l.objective}`.toLowerCase(),
        done: labs[l.id]?.status === 'completed',
        icon: <FlaskConical size={15} />,
        run: go(`/labs/${l.id}`),
      });
    for (const p of TROUBLE)
      items.push({
        id: `ticket:${p.id}`,
        kind: 'ticket',
        title: `${p.num}. ${p.title}`,
        sub: `${p.category} · ${p.level}`,
        hay: `ticket ${p.title} ${p.category} ${p.symptom}`.toLowerCase(),
        done: !!trouble[p.id]?.solved,
        icon: <Wrench size={15} />,
        run: go('/troubleshooting'),
      });
    for (const o of OFFICES)
      items.push({ id: `office:${o.id}`, kind: 'office', title: o.title, sub: o.summary, hay: `office ${o.title} ${o.summary}`.toLowerCase(), icon: <Building2 size={15} />, run: go(`/office/${o.id}`) });
    const seen = new Set<string>();
    for (const c of COMMAND_REF) {
      if (seen.has(c.cmd)) continue;
      seen.add(c.cmd);
      items.push({
        id: `cmd:${c.cmd}`,
        kind: 'command',
        title: c.cmd,
        sub: `${c.purpose} · ${c.category}`,
        hay: `${c.cmd} ${c.purpose} ${c.category}`.toLowerCase(),
        mono: true,
        icon: <Terminal size={15} />,
        run: go(`/commands?q=${encodeURIComponent(c.cmd)}`),
      });
    }
    return items;
  }, [nav, topics, labs, trouble, theme, setTheme, assistantOpen, toggleAssistant, close]);
}

/** Search everything in PacketShala: pages, lessons, labs, tickets, office labs and IOS commands. */
export function CommandPalette() {
  const open = usePalette((s) => s.open);
  const setOpen = usePalette((s) => s.setOpen);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!usePalette.getState().open);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [setOpen]);

  if (!open) return null;
  return <PaletteDialog onClose={() => setOpen(false)} />;
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState(loadRecent);
  const listRef = useRef<HTMLDivElement>(null);
  const items = useItems(onClose);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const groups = useMemo(() => {
    const ql = q.trim().toLowerCase();
    if (!ql) {
      const rec = recent.map((id) => byId.get(id)).filter((x): x is Item => !!x).slice(0, 6);
      const out: { title: string; items: Item[] }[] = [];
      if (rec.length) out.push({ title: 'Recent', items: rec });
      out.push({ title: 'Pages', items: items.filter((i) => i.kind === 'page') });
      out.push({ title: 'Actions', items: items.filter((i) => i.kind === 'action') });
      return out;
    }
    const tokens = ql.split(/\s+/).filter(Boolean);
    const scored = items.map((it) => ({ it, s: score(it, ql, tokens) })).filter((x) => x.s >= 0);
    const kinds = new Map<Kind, { it: Item; s: number }[]>();
    for (const x of scored) kinds.set(x.it.kind, [...(kinds.get(x.it.kind) || []), x]);
    return [...kinds.entries()]
      .map(([k, list]) => {
        const sorted = list.sort((a, b) => b.s - a.s);
        // items whose title matches come first; items that only mention the words in their text
        // fill up the group only when few titles match
        const titled = sorted.filter((x) => x.s > KIND_WEIGHT[k]);
        const shown = titled.length >= 3 ? titled.slice(0, PER_KIND) : sorted.slice(0, Math.max(titled.length, 4));
        return { title: KIND_LABEL[k], best: sorted[0].s, items: shown.map((x) => x.it) };
      })
      .sort((a, b) => b.best - a.best);
  }, [q, items, recent, byId]);

  const flat = groups.flatMap((g) => g.items);
  const cur = Math.min(active, Math.max(0, flat.length - 1));

  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${cur}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cur]);

  const pick = (it: Item) => {
    const next = [it.id, ...recent.filter((x) => x !== it.id)].slice(0, 8);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    it.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(flat.length ? (cur + 1) % flat.length : 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(flat.length ? (cur - 1 + flat.length) % flat.length : 0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (flat[cur]) pick(flat[cur]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  // index of each group's first item in the flat list (for keyboard focus)
  const starts = groups.map((_, gi) => groups.slice(0, gi).reduce((a, g) => a + g.items.length, 0));
  return (
    <div className="nl-fade fixed inset-0 z-[60] flex items-start justify-center bg-black/45 px-4 pt-[12vh] backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Search PacketShala" className="nl-pop flex max-h-[70vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search size={17} className="shrink-0 text-muted" />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
            placeholder="Search lessons, labs, tickets, commands, pages…"
            className="h-12 w-full bg-transparent text-[15px] outline-none placeholder:text-muted"
            role="combobox"
            aria-expanded="true"
            aria-controls="nl-palette-list"
            aria-activedescendant={flat[cur] ? `nl-opt-${cur}` : undefined}
            aria-label="Search"
          />
          <kbd className="rounded border border-line bg-panel2 px-1.5 py-0.5 text-[10px] text-muted">Esc</kbd>
        </div>
        <div ref={listRef} id="nl-palette-list" role="listbox" className="min-h-0 flex-1 overflow-y-auto p-2">
          {flat.length === 0 && <div className="px-3 py-8 text-center text-sm text-muted">Nothing found for "{q}". Try fewer words, e.g. "ospf", "vlan", "nat".</div>}
          {groups.map((g, gi) =>
            g.items.length === 0 ? null : (
              <div key={g.title} className="mb-1">
                <div className="px-3 pt-2 pb-1 text-[10.5px] font-semibold tracking-wider text-muted uppercase">{g.title}</div>
                {g.items.map((it, ii) => {
                  const i = starts[gi] + ii;
                  const on = i === cur;
                  return (
                    <div
                      key={`${g.title}-${it.id}`}
                      id={`nl-opt-${i}`}
                      data-idx={i}
                      role="option"
                      aria-selected={on}
                      onMouseMove={() => active !== i && setActive(i)}
                      onClick={() => pick(it)}
                      className={cx('flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2', on ? 'bg-accent/15' : 'hover:bg-panel2')}
                    >
                      <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-md', on ? 'bg-accent text-white' : 'bg-panel2 text-muted')}>
                        {g.title === 'Recent' ? <Clock size={14} /> : it.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className={cx('truncate text-sm', it.mono && 'font-mono text-[13px]', on && 'text-fg')}>{it.title}</div>
                        {it.sub && <div className="truncate text-xs text-muted">{it.sub}</div>}
                      </div>
                      {it.done && <CheckCircle2 size={15} className="shrink-0 text-ok" aria-label="completed" />}
                      {on && <CornerDownLeft size={14} className="shrink-0 text-muted" />}
                    </div>
                  );
                })}
              </div>
            ),
          )}
        </div>
        <div className="flex items-center gap-3 border-t border-line bg-panel2/60 px-4 py-2 text-[11px] text-muted">
          <span>
            <kbd className="rounded border border-line px-1">↑</kbd> <kbd className="rounded border border-line px-1">↓</kbd> move
          </span>
          <span>
            <kbd className="rounded border border-line px-1">Enter</kbd> open
          </span>
          <span className="ml-auto flex items-center gap-1">
            <Zap size={12} /> Ctrl+K opens this from any page
          </span>
        </div>
      </div>
    </div>
  );
}
