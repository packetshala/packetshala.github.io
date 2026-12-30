// Drag-and-drop question. Works with the mouse, a finger and the keyboard: drag a card into a box,
// or click the card and then the box.
import { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import type { QuizQ } from '../data/types';
import { cx } from './ui';

export const Output = ({ text }: { text: string }) => <pre className="mb-3 overflow-x-auto rounded-md bg-term p-3 font-mono text-xs leading-snug text-termfg">{text}</pre>;

/** the answer as text, for the review */
export const boxes = (q: QuizQ, a: number[]) =>
  q
    .slots!.map((s, i) => `${s}: ${q.o.filter((_, k) => (a[k] ?? -1) === i).join(', ') || '-'}`)
    .join(' · ');

export function DragDrop({ q, value, shown, onChange }: { q: QuizQ; value: number[]; shown: boolean; onChange: (v: number[]) => void }) {
  const [held, setHeld] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const at = (k: number) => value[k] ?? -1;
  const right = q.a as number[];
  const put = (k: number, box: number) => {
    if (shown) return;
    const v = q.o.map((_, i) => (i === k ? box : at(i)));
    onChange(v.every((x) => x === -1) ? [] : v);
    setHeld(null);
    setOver(null);
  };
  const card = (k: number) => {
    const good = shown && at(k) === right[k];
    return (
      <button
        key={k}
        type="button"
        draggable={!shown}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', String(k));
          e.dataTransfer.effectAllowed = 'move';
          setHeld(k);
        }}
        onDragEnd={() => (setHeld(null), setOver(null))}
        onClick={(e) => {
          e.stopPropagation();
          if (shown) return;
          // a click on a card in a box takes it out, a click on a free card picks it up
          if (at(k) >= 0) put(k, -1);
          else setHeld(held === k ? null : k);
        }}
        aria-pressed={held === k}
        data-testid="drag-item"
        className={cx(
          'flex cursor-grab items-center gap-1.5 rounded-md border bg-panel px-2.5 py-1.5 text-left text-sm shadow-sm select-none',
          shown ? (good ? 'border-ok bg-ok/10' : 'border-bad bg-bad/10') : held === k ? 'border-accent ring-2 ring-accent' : 'border-line hover:border-accent',
        )}
      >
        {shown && (good ? <CheckCircle2 size={14} className="shrink-0 text-ok" /> : <XCircle size={14} className="shrink-0 text-bad" />)}
        {q.o[k]}
      </button>
    );
  };
  const drop = (box: number) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(box);
    },
    onDragLeave: () => setOver(null),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const k = Number(e.dataTransfer.getData('text/plain'));
      if (Number.isInteger(k) && k >= 0 && k < q.o.length) put(k, box);
    },
  });
  const free = q.o.map((_, k) => k).filter((k) => at(k) === -1);
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">Drag each card into a box, or click a card and then the box. A click takes it out again.{right.includes(-1) ? ' Not every card is needed.' : ''}</p>
      <div className={cx('flex min-h-[46px] flex-wrap gap-2 rounded-md border border-dashed p-2', over === -1 ? 'border-accent' : 'border-line')} {...drop(-1)} data-testid="drag-free">
        {free.map(card)}
        {!free.length && <span className="self-center text-xs text-muted">All cards are in the boxes.</span>}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {q.slots!.map((s, i) => (
          <div
            key={s}
            role="button"
            tabIndex={0}
            aria-label={`Box ${s}`}
            data-testid="drag-box"
            {...drop(i)}
            onClick={() => held !== null && put(held, i)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && held !== null && (e.preventDefault(), put(held, i))}
            className={cx('rounded-md border p-2', over === i ? 'border-accent bg-accent/10' : held !== null ? 'cursor-pointer border-accent/50' : 'border-line')}
          >
            <div className="mb-1.5 text-xs font-semibold text-muted">{s}</div>
            <div className="flex min-h-[34px] flex-wrap gap-1.5">{q.o.map((_, k) => k).filter((k) => at(k) === i).map(card)}</div>
            {shown && <div className="mt-1 text-xs text-ok">{q.o.filter((_, k) => right[k] === i).join(', ')}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
