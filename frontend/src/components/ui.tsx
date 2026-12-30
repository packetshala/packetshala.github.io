import { createPortal } from 'react-dom';
import { useEffect, type ReactNode, type ButtonHTMLAttributes, type ComponentProps, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { X, CheckCircle2, XCircle, AlertTriangle, Info } from 'lucide-react';
import { useApp } from '../lib/store';
import { ALL_NAV } from './nav';
import { useTr } from '../lib/i18n';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

type BtnVariant = 'primary' | 'ghost' | 'danger' | 'default' | 'ok';
export function Button({ variant = 'default', size = 'md', className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' }) {
  const tr = useTr();
  const v = {
    primary: 'bg-btn text-white hover:bg-btn2 border-transparent shadow-sm shadow-accent/25',
    ok: 'bg-ok text-white hover:opacity-90 border-transparent',
    danger: 'bg-bad/10 text-bad border-bad/40 hover:bg-bad/20',
    ghost: 'border-transparent hover:bg-panel2 text-fg',
    default: 'bg-panel border-line hover:bg-panel2 text-fg',
  }[variant];
  return (
    <button
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md border font-medium transition-[background-color,border-color,color,transform] active:scale-[.98] disabled:opacity-50 disabled:pointer-events-none cursor-pointer whitespace-nowrap',
        size === 'sm' ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm',
        v,
        className,
      )}
    >
      {tr(children)}
    </button>
  );
}

export function Card({ title, actions, children, className, bodyClass, icon }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; icon?: ReactNode }) {
  const tr = useTr();
  return (
    <section className={cx('min-w-0 rounded-xl border border-line bg-panel shadow-[var(--c-shadow)]', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
            {icon && <span className="shrink-0 text-accent">{icon}</span>}
            {tr(title)}
          </h3>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={cx(!/\bp-\d/.test(bodyClass ?? '') && 'p-4', bodyClass)}>{children}</div>
    </section>
  );
}

export function Badge({ children, tone = 'default', className }: { children: ReactNode; tone?: 'default' | 'ok' | 'warn' | 'bad' | 'accent'; className?: string }) {
  const tr = useTr();
  const t = {
    default: 'bg-panel2 text-muted border-line',
    ok: 'bg-ok/10 text-ok border-ok/30',
    warn: 'bg-warn/10 text-warn border-warn/30',
    bad: 'bg-bad/10 text-bad border-bad/30',
    accent: 'bg-accent/10 text-accent2 border-accent/30',
  }[tone];
  return <span className={cx('inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium', t, className)}>{tr(children)}</span>;
}

export function Status({ ok, warn, children }: { ok: boolean; warn?: boolean; children: ReactNode }) {
  const Icon = ok ? CheckCircle2 : warn ? AlertTriangle : XCircle;
  return (
    <span className={cx('inline-flex items-center gap-1', ok ? 'text-ok' : warn ? 'text-warn' : 'text-bad')}>
      <Icon size={14} /> <span className="text-fg">{children}</span>
    </span>
  );
}

export function Input({ className, ...p }: ComponentProps<'input'>) {
  return <input {...p} className={cx('w-full rounded-md border border-line bg-panel2 px-2 py-1.5 text-sm outline-none focus:border-accent', className)} />;
}
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={cx('w-full rounded-md border border-line bg-panel2 px-2 py-1.5 text-sm outline-none focus:border-accent', className)} />;
}
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={cx('max-w-full rounded-md border border-line bg-panel2 px-2 py-1.5 text-sm outline-none focus:border-accent', className)}>
      {children}
    </select>
  );
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  const tr = useTr();
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{tr(label)}</span>
      {children}
      {hint && <span className="mt-0.5 block text-[11px] text-muted">{hint}</span>}
    </label>
  );
}
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  const tr = useTr();
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--c-accent)]" />
      {tr(label)}
    </label>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; className?: string }) {
  const tr = useTr();
  return (
    <div className={cx('flex gap-1 border-b border-line max-md:overflow-x-auto', className)} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx(
            '-mb-px cursor-pointer border-b-2 px-3 py-2 text-sm font-medium max-md:mb-0 max-md:shrink-0',
            value === t.id ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-fg',
          )}
        >
          {tr(t.label)}
        </button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide, full }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean; full?: boolean }) {
  const tr = useTr();
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  // in the body: the page animation (a transform) would make "fixed" relative to the scrolled page
  return createPortal(
    <div className="nl-fade fixed inset-0 z-50 text-fg flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" className={cx('nl-pop max-h-[90vh] w-full overflow-auto rounded-xl border border-line bg-panel shadow-2xl', full ? 'max-w-[96vw]' : wide ? 'max-w-4xl' : 'max-w-lg')} onMouseDown={(e) => e.stopPropagation()}>
        <header className="sticky top-0 flex items-center justify-between border-b border-line bg-panel px-4 py-3">
          <h2 className="font-semibold">{tr(title)}</h2>
          <button onClick={onClose} className="cursor-pointer rounded p-1 hover:bg-panel2" aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="p-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Progress({ value, className, tone = 'accent', name = 'Progress' }: { value: number; className?: string; tone?: 'accent' | 'ok' | 'warn' | 'bad'; name?: string }) {
  const bar = { accent: 'bg-accent', ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad' }[tone];
  return (
    <div className={cx('h-2 w-full overflow-hidden rounded-full bg-panel2 ring-1 ring-line/60 ring-inset', className)} role="progressbar" aria-label={name} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full transition-[width] duration-500', bar)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

/** Circular progress (0-100) with the value in the middle. */
export function ProgressRing({ value, size = 120, stroke = 10, label, sub, tone = 'accent', name = 'Progress' }: { name?: string; value: number; size?: number; stroke?: number; label?: ReactNode; sub?: ReactNode; tone?: 'accent' | 'ok' | 'warn' }) {
  const v = Math.max(0, Math.min(100, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const color = { accent: 'var(--c-accent)', ok: 'var(--c-ok)', warn: 'var(--c-warn)' }[tone];
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="progressbar" aria-label={name} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--c-line)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} style={{ transition: 'stroke-dashoffset .6s ease' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <div className="font-bold tabular-nums" style={{ fontSize: size * 0.24 }}>{label ?? `${Math.round(v)}%`}</div>
        {sub && <div className="text-[11px] leading-tight text-muted">{sub}</div>}
      </div>
    </div>
  );
}

/** Small square tile holding an icon (headers, stats). */
export function IconTile({ children, tone = 'accent', size = 36 }: { children: ReactNode; tone?: 'accent' | 'ok' | 'warn' | 'bad' | 'muted'; size?: number }) {
  const t = { accent: 'bg-accent/12 text-accent ring-accent/25', ok: 'bg-ok/12 text-ok ring-ok/25', warn: 'bg-warn/12 text-warn ring-warn/25', bad: 'bg-bad/12 text-bad ring-bad/25', muted: 'bg-panel2 text-muted ring-line' }[tone];
  return (
    <span className={cx('inline-flex shrink-0 items-center justify-center rounded-lg ring-1 ring-inset', t)} style={{ width: size, height: size }}>
      {children}
    </span>
  );
}

export function PageHeader({ title, subtitle, actions, icon }: { title: string; subtitle?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  const tr = useTr();
  // pages named like a sidebar entry get its icon
  const NavIcon = icon === undefined ? ALL_NAV.find((n) => n.label === title)?.icon : undefined;
  if (NavIcon) icon = <NavIcon size={20} />;
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        {icon && <IconTile size={40}>{icon}</IconTile>}
        <div className="min-w-0">
          <h1 className="text-[22px] leading-tight font-bold tracking-tight">{tr(title)}</h1>
          {subtitle && <p className="mt-1 max-w-3xl text-sm text-muted">{tr(subtitle)}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>;
}

export function Callout({ tone = 'info', children, title }: { tone?: 'info' | 'warn' | 'ok' | 'bad'; children: ReactNode; title?: ReactNode }) {
  const map = {
    info: ['border-accent/40 bg-accent/5', Info, 'text-accent'],
    warn: ['border-warn/40 bg-warn/5', AlertTriangle, 'text-warn'],
    ok: ['border-ok/40 bg-ok/5', CheckCircle2, 'text-ok'],
    bad: ['border-bad/40 bg-bad/5', XCircle, 'text-bad'],
  } as const;
  const tr = useTr();
  const [cls, Icon, ic] = map[tone];
  return (
    <div className={cx('flex gap-2 rounded-md border p-3 text-sm', cls)}>
      <Icon size={16} className={cx('mt-0.5 shrink-0', ic)} />
      <div className="min-w-0 flex-1">
        {title && <div className="mb-0.5 font-semibold">{tr(title)}</div>}
        {children}
      </div>
    </div>
  );
}

/** Code block with copy button */
export function Code({ children, className }: { children: string; className?: string }) {
  const toast = useApp((s) => s.toast);
  return (
    <div className={cx('group relative', className)}>
      <pre tabIndex={0} className="overflow-x-auto rounded-md bg-term p-3 font-mono text-[12.5px] leading-snug whitespace-pre text-termfg">{children}</pre>
      <button
        className="absolute top-1.5 right-1.5 cursor-pointer rounded border border-white/20 bg-white/10 px-1.5 py-0.5 text-[11px] text-white opacity-0 group-hover:opacity-100"
        onClick={() => {
          navigator.clipboard?.writeText(children).then(
            () => toast('Copied to clipboard', 'ok'),
            () => toast('Copy failed', 'error'),
          );
        }}
      >
        Copy
      </button>
    </div>
  );
}

/** Bilingual text helper: shows English, Hindi or both depending on settings */
export function Bi({ en, hi, className }: { en: ReactNode; hi?: ReactNode; className?: string }) {
  const lang = useApp((s) => s.lang);
  if (!hi || lang === 'en') return <div className={className}>{en}</div>;
  if (lang === 'hi') return <div className={className}>{hi}</div>;
  return (
    <div className={className}>
      <div>{en}</div>
      <div className="mt-2 border-l-2 border-accent/50 pl-3 text-muted" lang="hi">
        {hi}
      </div>
    </div>
  );
}

/** Minimal markdown renderer (headings, lists, code, bold, inline code, tables) */
export function Md({ text, className }: { text: string; className?: string }) {
  const html = mdToHtml(text);
  return <div className={cx('prose-nl', className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function inline(s: string) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
}
export function mdToHtml(src: string): string {
  const lines = src.replace(/\r/g, '').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith('```')) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(l);
    if (h) {
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(`<li>${inline(lines[i++].replace(/^\s*[-*]\s+/, ''))}</li>`);
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(`<li>${inline(lines[i++].replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }
    if (/^\|.*\|\s*$/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i++].trim().slice(1, -1).split('|').map((c) => c.trim());
        if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
        rows.push(cells);
      }
      const [head, ...body] = rows;
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (!l.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|```|\s*[-*]\s+|\s*\d+[.)]\s+|\|)/.test(lines[i])) para.push(lines[i++]);
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('\n');
}
