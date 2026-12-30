// The packet flow on the canvas: envelopes that move over the cables, and marks on the devices.
import { useEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { getViewportForBounds, useInternalNode, useReactFlow, useViewportStore, ViewportPortal } from '@xyflow/react';
import { Check, X } from 'lucide-react';
import { useSim } from '../../lib/store';
import { isCalm } from '../../lib/usePhone';
import { devicesOf, marksOf, momentOf, wiresOf, type Mark, type SimView } from '../../engine/flow';
import type { SimStep, SimWire } from '../../engine/types';
import { center, ICON_BOX } from './geometry';
import { shownAs } from '../../engine/clusters';
import { kindLabel, shortLabel, stepColor, stepTime } from './flowStyle';

/** parallel cables lie side by side: how far each one is moved, seen from its first end */
export type Lanes = Map<string, { a: string; off: number }>;

export function EnvelopeIcon({ color, size = 28, className }: { color: string; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 28 20" width={size} height={(size * 20) / 28} className={className} aria-hidden>
      <rect x="1" y="1" width="26" height="18" rx="2.5" fill={color} stroke="#fff" strokeWidth="1.6" />
      <path d="M2.5 3.5 L14 12 L25.5 3.5" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

const pill = 'absolute rounded px-1 text-[10px] leading-[14px] font-bold whitespace-nowrap text-white shadow';

function Envelope({ wire, lanes, color, label, side = 0 }: { wire: SimWire; lanes: Lanes; color: string; label?: string; side?: number }) {
  // the devices of a closed cluster are drawn as its cloud
  const from1 = useSim((s) => shownAs(s.topo, wire.from));
  const to1 = useSim((s) => shownAs(s.topo, wire.to));
  const a = useInternalNode(from1);
  const b = useInternalNode(to1);
  if (!a || !b || from1 === to1) return null;
  const p = center(a);
  const q = center(b);
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const ux = (q.x - p.x) / len;
  const uy = (q.y - p.y) / len;
  const lane = lanes.get(wire.linkId);
  const off = (lane ? lane.off * (lane.a === from1 ? 1 : -1) : 0) + side;
  // from the edge of one icon to the edge of the other
  const gap = Math.min(ICON_BOX / 2 + 4, len / 3);
  const stop = Math.min(ICON_BOX / 2 + 18, len / 3); // a little earlier: its label must not cover the receiver
  const on = (d: number) => ({ x: p.x + ux * d - uy * off, y: p.y + uy * d + ux * off });
  const from = on(gap);
  const to = on(len - stop);
  const rest = on(gap + (len - gap - stop) * 0.6);
  const vars = { '--x1': `${from.x}px`, '--y1': `${from.y}px`, '--x2': `${to.x}px`, '--y2': `${to.y}px`, '--xm': `${rest.x}px`, '--ym': `${rest.y}px` } as CSSProperties;
  const angle = (Math.atan2(uy, ux) * 180) / Math.PI;
  return (
    <div className="nl-fly" style={vars} data-testid="packet" data-from={wire.from} data-to={wire.to}>
      <div className="absolute" style={{ transform: 'translate(-50%, -50%) scale(var(--nl-k))' }}>
        {/* the tip shows the direction, also when nothing moves */}
        <span className="absolute top-1/2 left-1/2 h-0 w-0" style={{ transform: `rotate(${angle}deg) translate(19px, -5px)` }}>
          <svg width="8" height="10" viewBox="0 0 8 10" className="block">
            <path d="M0.8 0.8 L7 5 L0.8 9.2 Z" fill={color} stroke="#fff" strokeWidth="1" />
          </svg>
        </span>
        <EnvelopeIcon color={color} className="block drop-shadow" />
        {label && (
          <span className={pill} style={{ background: color, top: '100%', left: '50%', transform: 'translate(-50%, 3px)' }}>
            {label}
          </span>
        )}
        {wire.tag !== undefined && (
          <span className={pill} style={{ background: '#facc15', color: '#1f2937', bottom: '100%', left: '50%', transform: 'translate(-50%, -3px)' }}>
            VLAN {wire.tag}
          </span>
        )}
      </div>
    </div>
  );
}

function DeviceMark({ id, mark, color, text, late }: { id: string; mark: Mark; color: string; text?: string; late?: boolean }) {
  const n = useInternalNode(useSim((s) => shownAs(s.topo, id)));
  if (!n) return null;
  const c = center(n);
  const tone = mark === 'drop' ? 'var(--c-bad)' : mark === 'done' ? 'var(--nl-done)' : mark === 'ignore' ? '#64748b' : color;
  const half = ICON_BOX / 2 + 4;
  const Icon = mark === 'done' ? Check : X;
  return (
    <div className={late ? 'nl-arrive absolute' : 'absolute'} style={{ transform: `translate(${c.x}px, ${c.y}px)` }} data-testid={`mark-${mark}`} data-device={id}>
      {mark !== 'ignore' && <div className="absolute rounded-xl border-[2.5px]" style={{ left: -half, top: -half, width: 2 * half, height: 2 * half, borderColor: tone }} />}
      {mark !== 'here' && (
        <div className="absolute" style={{ left: half - 7, top: -half + 7, transform: 'translate(-50%, -50%) scale(var(--nl-k))' }}>
          <span className="grid h-[18px] w-[18px] place-items-center rounded-full border-[1.5px] border-white text-white shadow" style={{ background: tone }}>
            <Icon size={12} strokeWidth={3.5} />
          </span>
        </div>
      )}
      {text && (
        <div className="absolute" style={{ left: 0, top: -half - 3, transform: 'translate(-50%, -100%) scale(var(--nl-k))', transformOrigin: '50% 100%' }}>
          <span className="block rounded px-1.5 text-[11px] leading-[17px] font-bold whitespace-nowrap text-white shadow" style={{ background: tone }}>
            {text}
          </span>
        </div>
      )}
    </div>
  );
}

const nowhere: string[] = [];
/** the devices of one step */
const placesOf = (s: SimStep | undefined): string[] => (s ? [...new Set([s.device, ...wiresOf(s).flatMap((w) => [w.from, w.to])])] : nowhere);

export function PacketLayer({ lanes }: { lanes: Lanes }) {
  const sim = useSim((s) => (s.flowOpen && !s.clean ? s.sim : null));
  const i = useSim((s) => s.simStep);
  const no = useSim((s) => s.simNo);
  const topo = useSim((s) => s.topo);
  const playing = useSim((s) => s.flowPlaying);
  const speed = useSim((s) => s.flowSpeed);
  const zoom = useViewportStore((s) => s.transform[2]);
  const s = sim?.steps[i];
  if (!sim || !s) return null;
  const now = momentOf(sim.steps, i);
  // on a small picture of a big network the envelope stays readable
  const k = Math.min(2.6, Math.max(1, 0.85 / zoom));
  const cycle = playing ? stepTime(s) / speed : 2000;
  const all = now.map((x) => {
    const wires = wiresOf(x);
    return { x, wires, marks: [...marksOf([x], 0)], color: stepColor(x), text: wires.length ? undefined : kindLabel(x, topo.devices[x.device]?.type) };
  });
  // one mark for each device, also when several packets meet there: the most important one wins
  const rank = { drop: 3, done: 2, here: 1, ignore: 0 } as const;
  const marks = new Map<string, { mark: Mark; color: string; text?: string; late: boolean }>();
  for (const a of all)
    for (const [id, m] of a.marks) {
      const old = marks.get(id);
      if (!old || rank[m.mark] > rank[old.mark]) marks.set(id, { mark: m.mark, color: a.color, text: id === a.x.device ? a.text : undefined, late: a.wires.length > 0 && m.mark !== 'here' });
    }
  const many = all.reduce((n, a) => n + a.wires.length, 0);
  // several packets on one cable in the same direction: side by side
  const queue = new Map<string, number>();
  const place = (w: SimWire) => {
    const id = `${w.linkId}${w.from}`;
    const n = queue.get(id) ?? 0;
    queue.set(id, n + 1);
    return (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 30;
  };
  return (
    <ViewportPortal>
      <div key={`${no}.${i}`} className={playing ? 'nl-packets' : 'nl-packets nl-still'} style={{ '--nl-cycle': `${cycle}ms`, '--nl-k': k } as CSSProperties} data-testid="packet-layer" aria-hidden>
        {[...marks].map(([id, m]) => (
          <DeviceMark key={id} id={id} mark={m.mark} color={m.color} text={m.text} late={m.late} />
        ))}
        {/* a switch that floods and gets the same frame on a blocked port: it sends and ignores */}
        {all.map((a, n) => a.marks.map(([id, m]) => m.mark === 'ignore' && a.wires.some((w) => w.from === id) && <DeviceMark key={`${id}+${n}`} id={id} mark="here" color={a.color} />))}
        {all.map((a, n) => a.wires.map((w, j) => <Envelope key={`${n}.${w.linkId}${w.from}`} wire={w} lanes={lanes} color={a.color} label={many < 4 || j === 0 ? shortLabel(a.x) : undefined} side={place(w)} />))}
      </div>
    </ViewportPortal>
  );
}

/** Opening the panel takes room from the canvas: a network that was completely in sight stays in sight (to click two devices). */
export function useStayInSight(area: RefObject<HTMLDivElement | null>) {
  const rf = useReactFlow();
  const open = useSim((s) => s.flowOpen);
  const before = useRef({ w: 0, h: 0 }); // size of the canvas while the panel was closed
  useEffect(() => {
    const el = area.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => {
      if (!useSim.getState().flowOpen) before.current = { w: e.contentRect.width, h: e.contentRect.height };
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [area]);
  useEffect(() => {
    if (!open) return;
    const { w, h } = before.current;
    const t = setTimeout(() => {
      const r = area.current?.getBoundingClientRect();
      if (!r || !w || !rf.getNodes().length || useSim.getState().sim) return; // a test brings its own way into view
      const { x, y, zoom } = rf.getViewport();
      const b = rf.getNodesBounds(rf.getNodes());
      const fits = (width: number, height: number) => b.x * zoom + x > -5 && b.y * zoom + y > -5 && (b.x + b.width) * zoom + x < width + 5 && (b.y + b.height) * zoom + y < height + 5;
      if (fits(w, h) && !fits(r.width, r.height)) rf.fitView({ padding: { top: '48px', right: '16px', bottom: '16px', left: '16px' }, minZoom: 0.1, maxZoom: zoom, duration: isCalm() ? 0 : 250 });
    }, 120);
    return () => clearTimeout(t);
  }, [rf, open, area]);
}

/** below this zoom the names of the devices cannot be read any more */
const READABLE = 0.5;

/**
 * Keeps the packet on the screen. A new test: the whole way comes into view if it fits at a readable size.
 * If not (big network, phone) the view follows the packet from step to step.
 */
export function useFollowPacket(area: RefObject<HTMLDivElement | null>, width: number) {
  const rf = useReactFlow();
  const sim = useSim((s) => (s.flowOpen ? s.sim : null));
  const step = useSim((s) => s.simStep);
  const seen = useRef<{ sim: SimView | null; at: number }>({ sim: null, at: 0 });
  useEffect(() => {
    if (!sim?.steps.length) return;
    // the panel may have opened just now: wait until the canvas has its new size
    const t = setTimeout(() => {
      const r = area.current?.getBoundingClientRect();
      if (!r) return;
      if (seen.current.sim !== sim) seen.current = { sim, at: Date.now() };
      const zoom = rf.getZoom();
      const there = (ids: string[]) => [...new Set(ids.map((id) => shownAs(useSim.getState().topo, id)))].filter((id) => rf.getInternalNode(id));
      // the small map covers a corner: devices below it count as hidden, and the view keeps clear of it
      const m = area.current?.querySelector('.react-flow__minimap')?.getBoundingClientRect();
      const low = !!m && m.height / r.height <= m.width / r.width;
      const pad = { top: '76px', right: `${36 + (m && !low ? m.width : 0)}px`, bottom: `${36 + (m && low ? m.height : 0)}px`, left: '36px' } as const;
      const hidden = (ids: string[]) =>
        ids.some((id) => {
          const n = rf.getInternalNode(id)!;
          const { x, y } = n.internals.positionAbsolute;
          const p = rf.flowToScreenPosition({ x, y });
          const q = rf.flowToScreenPosition({ x: x + (n.measured?.width ?? 60), y: y + (n.measured?.height ?? 74) });
          return p.x < r.left + 4 || q.x > r.right - 4 || p.y < r.top + 34 || q.y > r.bottom - 4 || (!!m && q.x > m.left && p.x < m.right && q.y > m.top && p.y < m.bottom);
        });
      const show = (ids: string[], maxZoom: number) => rf.fitView({ nodes: ids.map((id) => ({ id })), padding: pad, minZoom: 0.35, maxZoom, duration: isCalm() ? 0 : 250 });
      const tiny = r.width < 640 && zoom < READABLE; // a phone shows the whole network very small
      const all = there(devicesOf(sim.steps));
      if (!all.length) return;
      const fits = getViewportForBounds(rf.getNodesBounds(all), r.width, r.height, 0.05, 2, pad).zoom >= READABLE;
      if (fits && sim.steps[0].t === undefined && Date.now() - seen.current.at < 700) {
        if (tiny || hidden(all)) show(all, tiny ? 0.8 : zoom);
        return;
      }
      const now = there([...new Set(momentOf(sim.steps, step).flatMap(placesOf))]);
      if (now.length && (tiny || hidden(now))) show(now, fits ? zoom : Math.min(1, Math.max(0.65, zoom)));
    }, 120);
    return () => clearTimeout(t);
  }, [rf, sim, step, width, area]);
}
