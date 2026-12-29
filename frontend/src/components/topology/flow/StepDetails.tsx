// What happens in one step: the packet, the seven layers, the headers bit by bit, or a question.
import { useMemo, useState } from 'react';
import { Check, CircleHelp, X } from 'lucide-react';
import { useSim } from '../../../lib/store';
import { changesAt, wiresOf } from '../../../engine/flow';
import { visitAt, type OsiLayer } from '../../../engine/osi';
import { headersOf, rowsOf } from '../../../engine/headers';
import { questionFor } from '../../../engine/challenge';
import type { SimStep } from '../../../engine/types';
import { Badge, Button, cx } from '../../ui';
import { PduInspector } from '../PduInspector';
import { kindLabel } from '../flowStyle';

export type Names = (id: string) => string;
/** "PC1 → SW1", or "SW1 → 3 devices" for a broadcast */
export function route(s: SimStep, names: Names): string {
  const w = wiresOf(s);
  if (!w.length) return s.deviceName;
  return `${s.deviceName} → ${w.length === 1 ? names(w[0].to) : `${w.length} devices`}`;
}

const VIEWS = [
  ['packet', 'Packet'],
  ['osi', 'OSI layers'],
  ['headers', 'Headers'],
] as const;

type View = (typeof VIEWS)[number][0];
/** the chosen view, shared by the panel (it gives OSI layers and headers more room) */
export const useDetailView = (): [View, (v: View) => void] => {
  const v = useSim((s) => s.flowView) as View;
  return [VIEWS.some(([id]) => id === v) ? v : 'packet', useSim((s) => s.setFlowView)];
};

export function StepDetails({ steps, step, count, names, onQuiz }: { steps: SimStep[]; step: number; count: string; names: Names; onQuiz?: () => void }) {
  const topo = useSim((s) => s.topo);
  const [view, setView] = useDetailView();
  const s = steps[step];
  const type = topo.devices[s.device]?.type;
  const changes = useMemo(() => changesAt(steps, step), [steps, step]);
  return (
    <div className="text-xs" data-testid="step-details">
      <div className="mb-1.5 flex gap-1">
        <div className="flex gap-1" role="tablist" aria-label="How to show this step">
        {VIEWS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} className={cx('cursor-pointer rounded px-2 py-0.5 text-[11.5px] font-medium', view === id ? 'bg-accent/15 text-accent2' : 'text-muted hover:bg-panel')}>
            {label}
          </button>
        ))}
        </div>
        {onQuiz && (
          <button type="button" onClick={onQuiz} className="flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium text-muted hover:bg-panel" title="Challenge: what does the device do now? A question before every step">
            <CircleHelp size={13} /> Challenge
          </button>
        )}
      </div>
      <div className="mb-1 flex flex-wrap items-center gap-1.5">
        <span className="text-[13px] font-semibold">{route(s, names)}</span>
        <Badge tone={s.status === 'drop' ? 'bad' : s.kind === 'deliver' ? 'ok' : 'accent'}>{kindLabel(s, type)}</Badge>
        <span className="ml-auto text-[11px] text-muted">{count}</span>
      </div>
      <p className={cx('mb-1.5 leading-snug', s.status === 'drop' && 'font-medium text-bad')} aria-live="polite">
        {s.text}
      </p>
      {view === 'packet' && (
        <>
          {(type === 'hub' || s.t !== undefined) && s.op !== 'request' && <Others s={s} names={names} />}
          <PduInspector s={s} changes={changes} type={type} names={names} />
        </>
      )}
      {view === 'osi' && <OsiView steps={steps} step={step} names={names} />}
      {view === 'headers' && <HeadersView s={s} />}
    </div>
  );
}

/** who else gets the frame and does nothing with it; the same reason stands only once */
function Others({ s, names }: { s: SimStep; names: Names }) {
  const by = new Map<string, string[]>();
  for (const o of s.others ?? []) by.set(o.why, [...(by.get(o.why) ?? []), names(o.device)]);
  return [...by].map(([why, l]) => (
    <p key={why} className="mb-1.5 leading-snug text-muted">
      <b>{l.length > 4 ? `${l.slice(0, 3).join(', ')} and ${l.length - 3} more` : l.join(', ')}</b>: {why}
    </p>
  ));
}

const NAME: Record<number, string> = { 7: 'Application', 4: 'Transport', 3: 'Network', 2: 'Data link', 1: 'Physical' };
const TONE: Record<number, string> = { 7: 'border-violet-500', 4: 'border-amber-500', 3: 'border-sky-500', 2: 'border-emerald-500', 1: 'border-zinc-500' };

/** "In layers" and "Out layers" of the device, like the window of a packet in Packet Tracer */
function OsiView({ steps, step, names }: { steps: SimStep[]; step: number; names: Names }) {
  const topo = useSim((s) => s.topo);
  const v = useMemo(() => visitAt(topo, steps, step), [topo, steps, step]);
  const [pick, setPick] = useState<{ way: 'in' | 'out'; n: number } | null>(null);
  if (!v) return null;
  const way = pick && (pick.way === 'in' ? v.inLayers : v.outLayers).some((l) => l.n === pick.n) ? pick : { way: v.inLayers.length ? ('in' as const) : ('out' as const), n: Math.max(...(v.inLayers.length ? v.inLayers : v.outLayers).map((l) => l.n)) };
  const cur = (way.way === 'in' ? v.inLayers : v.outLayers).find((l) => l.n === way.n);
  const col = (l: OsiLayer[], w: 'in' | 'out') => (
    <div className="min-w-0 flex-1 space-y-1">
      <div className="text-[11px] font-semibold text-muted">{w === 'in' ? 'In layers' : 'Out layers'}</div>
      {[7, 4, 3, 2, 1].map((n) => {
        const x = l.find((y) => y.n === n);
        const on = way.way === w && way.n === n;
        return x ? (
          <button key={n} type="button" onClick={() => setPick({ way: w, n })} aria-pressed={on} className={cx('block w-full cursor-pointer rounded border-l-4 px-1.5 py-1 text-left text-[10.5px] leading-tight', TONE[n], on ? 'bg-accent/15' : 'bg-panel hover:bg-accent/5')}>
            <span className="font-semibold">Layer {n}</span>
            {x.head.map((h) => (
              <span key={h} className="block font-mono [overflow-wrap:anywhere]">{h}</span>
            ))}
          </button>
        ) : (
          <div key={n} className="rounded border border-dashed border-line px-1.5 py-1 text-[10.5px] text-muted">Layer {n}</div>
        );
      })}
    </div>
  );
  return (
    <div data-testid="osi">
      <p className="mb-1 text-[11px] text-muted">
        At <b className="text-fg">{names(v.device)}</b>. {v.in ? '' : 'The packet starts here. '}{v.out ? '' : 'It does not leave this device. '}Click a layer.
      </p>
      <div className="flex gap-1.5">
        {col(v.inLayers, 'in')}
        {col(v.outLayers, 'out')}
      </div>
      {cur && (
        <ol className="mt-1.5 list-decimal space-y-1 rounded bg-panel py-1.5 pr-2 pl-6 leading-snug" aria-label={`Layer ${cur.n}, ${NAME[cur.n]}`} data-testid="osi-text">
          {(cur.what.length ? cur.what : [`Nothing special happens on layer ${cur.n}.`]).map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
      )}
      <p className="mt-1 text-[11px] text-muted">Layers 5 and 6 (session, presentation) are part of the program and are not shown on their own.</p>
    </div>
  );
}

/** the headers with all fields; layers 3 and 4 in rows of 32 bits as in the standards */
function HeadersView({ s }: { s: SimStep }) {
  const all = useMemo(() => headersOf(s), [s]);
  const body = s.msg?.body;
  return (
    <div className="space-y-2" data-testid="headers">
      {all.map((h) => {
        const l2 = /frame/i.test(h.title);
        return (
          <section key={h.title}>
            <h4 className="mb-0.5 text-[11px] font-semibold">{h.title}</h4>
            {l2 ? (
              <div className="flex flex-wrap gap-px overflow-hidden rounded border border-line bg-line">
                {h.fields.map((f, i) => (
                  <Cell key={i} label={f.label} value={f.value} size={f.size !== undefined ? `${f.size} bytes` : f.bits % 8 ? `${f.bits} bits` : `${f.bits / 8} ${f.bits === 8 ? 'byte' : 'bytes'}`} grow={f.bits} data={f.label === 'Data'} />
                ))}
              </div>
            ) : (
              <div className="overflow-hidden rounded border border-line bg-line">
                <div className="flex justify-between bg-panel2 px-1 font-mono text-[9px] text-muted">
                  {[0, 8, 16, 24, 31].map((n) => (
                    <span key={n}>{n}</span>
                  ))}
                </div>
                {rowsOf(h).map((r, i) => (
                  <div key={i} className="mt-px flex gap-px">
                    {r.map((c, k) => (
                      <div key={k} className="min-w-0 bg-panel px-1 py-0.5 leading-tight" style={{ width: `${(c.width / 32) * 100}%` }} title={`${c.label}: ${c.value} (${c.width} bits)`}>
                        <span className="block truncate text-[9px] text-muted">{c.more ? `${c.label} ...` : c.label}</span>
                        <span className="block truncate font-mono text-[10.5px]">{c.more ? '\u00a0' : c.value}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
      {body && body.length > 0 && (
        <section>
          <h4 className="mb-0.5 text-[11px] font-semibold">{s.msg!.title}</h4>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 rounded border border-line bg-panel px-2 py-1 font-mono text-[11px]">
            {body.map(([k, v], i) => (
              <div key={i} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="[overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {!all.length && !body && <p className="text-muted">In this step the device only decides; no frame is on a cable.</p>}
    </div>
  );
}
function Cell({ label, value, size, grow, data }: { label: string; value: string; size: string; grow: number; data?: boolean }) {
  return (
    <div className={cx('min-w-0 px-1 py-0.5 leading-tight', data ? 'bg-accent/10' : 'bg-panel')} style={{ flex: `${Math.max(8, grow)} 1 auto` }}>
      <span className={cx('block text-[9px]', data ? 'text-fg' : 'text-muted')}>
        {label} · {size}
      </span>
      <span className="block font-mono text-[10.5px]">{value}</span>
    </div>
  );
}

/** "Challenge": the step stays hidden until the question is answered */
export function Challenge({ steps, step, answers, onAnswer, onNext, onEnd, last, count }: { steps: SimStep[]; step: number; answers: Record<number, number>; onAnswer: (i: number, k: number) => void; onNext: () => void; onEnd: () => void; last: boolean; count: string }) {
  const topo = useSim((s) => s.topo);
  const q = useMemo(() => questionFor(topo, steps, step), [topo, steps, step]);
  const chosen = answers[step];
  const right = Object.entries(answers).filter(([i, k]) => questionFor(topo, steps, Number(i))?.answer === k).length;
  const total = Object.keys(answers).length;
  return (
    <div className="text-xs" data-testid="challenge">
      <div className="mb-1.5 flex items-center gap-2">
        <Badge tone="accent">Challenge</Badge>
        <span className="text-muted">
          {right} of {total} right
        </span>
        <span className="ml-auto text-[11px] text-muted">{count}</span>
        <button type="button" onClick={onEnd} className="cursor-pointer rounded px-1.5 py-0.5 text-muted hover:bg-panel hover:text-fg">
          Stop
        </button>
      </div>
      {q ? (
        <>
          <p className="mb-2 text-[13px] leading-snug font-medium">{q.q}</p>
          <div className="space-y-1">
            {q.options.map((o, k) => {
              const done = chosen !== undefined;
              const good = done && k === q.answer;
              const bad = done && k === chosen && k !== q.answer;
              return (
                <button key={o} type="button" disabled={done} onClick={() => onAnswer(step, k)} className={cx('flex w-full items-start gap-1.5 rounded border px-2 py-1.5 text-left leading-snug', !done && 'cursor-pointer border-line bg-panel hover:border-accent', good && 'border-ok/50 bg-ok/10', bad && 'border-bad/50 bg-bad/10', done && !good && !bad && 'border-line bg-panel opacity-60')}>
                  {good ? <Check size={14} className="mt-px shrink-0 text-ok" /> : bad ? <X size={14} className="mt-px shrink-0 text-bad" /> : <span className="w-3.5 shrink-0" />}
                  {o}
                </button>
              );
            })}
          </div>
          {chosen !== undefined && (
            <p className="mt-2 rounded bg-panel px-2 py-1.5 leading-snug" aria-live="polite">
              <b className={chosen === q.answer ? 'text-ok' : 'text-bad'}>{chosen === q.answer ? 'Right. ' : 'Not quite. '}</b>
              {q.why}
            </p>
          )}
        </>
      ) : (
        <p className="mb-2 leading-snug">
          <b>{steps[step].deviceName}:</b> {steps[step].text}
        </p>
      )}
      <div className="mt-2 flex justify-end">
        <Button size="sm" variant="primary" onClick={onNext} disabled={(!!q && chosen === undefined) || last}>
          {last ? 'The end' : 'Next step'}
        </Button>
      </div>
      {last && total > 0 && (!q || chosen !== undefined) && (
        <p className="mt-2 rounded border border-line bg-panel px-2 py-1.5 text-[13px] font-medium">
          Your result: {right} of {total} {right === total ? '. Perfect!' : `(${Math.round((right / total) * 100)}%)`}
        </p>
      )}
    </div>
  );
}
