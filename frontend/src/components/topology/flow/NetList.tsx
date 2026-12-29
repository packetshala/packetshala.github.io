// "Whole network": every packet with its time, also those that devices send by themselves.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ListFilter, Trash2 } from 'lucide-react';
import { useSim } from '../../../lib/store';
import { senders } from '../../../engine/background';
import { framesOf, protoOf } from '../../../engine/flow';
import type { SimStep } from '../../../engine/types';
import { Button, cx } from '../../ui';
import { EnvelopeIcon } from '../PacketLayer';
import { protoColor } from '../flowStyle';
import { route, type Names } from './StepDetails';

const ROW = 21;

/** which protocols are listed */
export function NetFilter() {
  const topo = useSim((s) => s.topo);
  useSim((s) => s.version);
  const hidden = useSim((s) => s.netHidden);
  const set = useSim((s) => s.setNetHidden);
  const steps = useSim((s) => s.capture.steps);
  const clear = useSim((s) => s.captureClear);
  const [open, setOpen] = useState(false);
  const all = useMemo(() => [...new Set([...senders(topo).map((s) => s.proto), ...steps.map((s) => protoOf(s)), ...hidden])].sort(), [topo, steps, hidden]);
  return (
    <div className="shrink-0 border-b border-line px-2.5 py-1.5">
      <div className="flex items-center gap-1.5">
        <Button size="sm" onClick={() => setOpen(!open)} aria-expanded={open} title="Choose the protocols that are listed">
          <ListFilter size={13} /> Filter {hidden.length > 0 && <span className="text-muted">({all.length - hidden.length} of {all.length})</span>}
        </Button>
        {open && (
          <>
            <Button size="sm" variant="ghost" onClick={() => set([])}>
              All
            </Button>
            <Button size="sm" variant="ghost" onClick={() => set(all)}>
              None
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={clear} disabled={!steps.length} title="Empty the list">
          <Trash2 size={13} /> Clear
        </Button>
      </div>
      {open && (
        <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label="Protocols">
          {all.map((p) => {
            const off = hidden.includes(p);
            return (
              <button key={p} type="button" onClick={() => set(off ? hidden.filter((x) => x !== p) : [...hidden, p])} aria-pressed={!off} className={cx('flex cursor-pointer items-center gap-1 rounded-full border border-line px-1.5 py-px text-[11px]', off ? 'text-muted line-through opacity-60' : 'bg-panel2')}>
                <EnvelopeIcon color={protoColor(p)} size={13} /> {p}
              </button>
            );
          })}
          {!all.length && <span className="text-xs text-muted">No device sends anything by itself yet.</span>}
        </div>
      )}
    </div>
  );
}

/** time, way, protocol: only the rows that can be seen are drawn */
export function NetList({ steps, step, pick, names }: { steps: SimStep[]; step: number; pick: (i: number) => void; names: Names }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(300);
  const frame = useMemo(() => framesOf(steps).find((f) => step >= f.from && step <= f.to), [steps, step]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const y = step * ROW;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW - el.clientHeight;
  }, [step, steps]);
  const a = Math.max(0, Math.floor(top / ROW) - 10);
  const b = Math.min(steps.length, Math.ceil((top + height) / ROW) + 10);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-xs">
      <div className="flex shrink-0 gap-2 border-b border-line bg-panel px-2 py-0.5 text-[11px] font-semibold text-muted">
        <span className="w-[62px] text-right">Time (s)</span>
        <span className="w-[74px]">Type</span>
        <span>From → to</span>
      </div>
      <div ref={box} className="relative min-h-0 flex-1 overflow-auto" onScroll={(e) => setTop(e.currentTarget.scrollTop)} data-testid="net-list" tabIndex={0} aria-label="Packets of the whole network">
        <div style={{ height: steps.length * ROW }}>
          {steps.slice(a, b).map((s, k) => {
            const i = a + k;
            const on = frame ? i >= frame.from && i <= frame.to : false;
            const p = protoOf(s);
            return (
              <button key={i} type="button" onClick={() => pick(i)} aria-current={i === step ? 'step' : undefined} title={s.text} className={cx('absolute flex w-full cursor-pointer items-center gap-2 border-l-[3px] px-2 pl-[5px] text-left', on ? 'bg-accent/15' : 'hover:bg-panel2')} style={{ top: i * ROW, height: ROW, borderLeftColor: i === step ? protoColor(p) : 'transparent' }}>
                <span className="w-[62px] shrink-0 text-right font-mono text-[11px] text-muted tabular-nums">{((s.t ?? 0) / 1000).toFixed(3)}</span>
                <span className="flex w-[74px] shrink-0 items-center gap-1 truncate">
                  <EnvelopeIcon color={protoColor(p)} size={13} className="shrink-0" /> <span className="truncate">{p}</span>
                </span>
                <span className={cx('min-w-0 truncate', s.status === 'drop' ? 'text-bad' : '')}>
                  {s.status === 'drop' ? '✖ ' : s.kind === 'deliver' ? '✔ ' : ''}
                  {route(s, names)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
