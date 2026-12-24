import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { ChevronDown, ChevronUp, PanelRight } from 'lucide-react';
import { DevicePanel } from './DevicePanel';
import { Button } from '../ui';
import { usePhone } from '../../lib/usePhone';

type Rect = { x: number; y: number; w: number; h: number };
type Edge = { l?: boolean; r?: boolean; b?: boolean };

const KEY = 'netlab.devwin';
const MIN_W = 380;
const MIN_H = 260;
const GAP = 8;

function loadRect(): Rect | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) || 'null');
    return r && [r.x, r.y, r.w, r.h].every((v) => typeof v === 'number' && Number.isFinite(v)) ? r : null;
  } catch {
    return null;
  }
}

/** Keeps the window inside the canvas area: never bigger than it, never dragged out of it. */
export function clampRect(r: Rect, W: number, H: number): Rect {
  const w = Math.max(Math.min(MIN_W, W - 2 * GAP), Math.min(r.w, W - 2 * GAP));
  const h = Math.max(Math.min(MIN_H, H - 2 * GAP), Math.min(r.h, H - 2 * GAP));
  const x = Math.min(Math.max(GAP, r.x), Math.max(GAP, W - w - GAP));
  const y = Math.min(Math.max(GAP, r.y), Math.max(GAP, H - h - GAP));
  return { x, y, w, h };
}

/** First-time placement: top-right of the canvas, leaving most of the network visible. */
export function defaultRect(W: number, H: number): Rect {
  const w = Math.min(620, Math.max(MIN_W, Math.round(W * 0.5)));
  const h = Math.min(520, H - 2 * GAP);
  return clampRect({ x: W - w - GAP * 2, y: GAP * 2, w, h }, W, H);
}

/**
 * A device window that floats over the topology canvas (like Packet Tracer):
 * drag it by its header, resize it from the edges, minimise it to its header,
 * or dock it to the right side. Position and size are remembered.
 */
export function DeviceWindow({ deviceId, area, onClose, onDock }: { deviceId: string; area: RefObject<HTMLDivElement | null>; onClose: () => void; onDock: () => void }) {
  const [size, setSize] = useState<{ W: number; H: number } | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [min, setMin] = useState(false);
  const phone = usePhone();
  const drag = useRef<{ px: number; py: number; r: Rect; edge: Edge | null; armed: boolean } | null>(null);

  // track the canvas area size; keep the window inside it when the app window is resized
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const update = () => setSize({ W: el.clientWidth, H: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [area]);

  useEffect(() => {
    if (!size) return;
    setRect((r) => clampRect(r ?? loadRect() ?? defaultRect(size.W, size.H), size.W, size.H));
  }, [size]);

  useEffect(() => {
    if (rect && !phone) localStorage.setItem(KEY, JSON.stringify(rect));
  }, [rect, phone]);

  if (!size || !rect) return null;
  if (phone)
    return (
      <div className="fixed inset-0 z-40 flex flex-col bg-panel" role="dialog" aria-label="Device window" data-testid="device-window">
        <DevicePanel deviceId={deviceId} onClose={onClose} compact />
      </div>
    );

  const begin = (e: ReactPointerEvent, edge: Edge | null) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (!edge && target.closest('button, select, textarea, a, [role="tab"]')) return;
    // the name box fills most of the header: a click there still edits the name,
    // only a real drag (a few pixels of movement) moves the window
    const onName = !edge && target.tagName === 'INPUT';
    if (!onName) e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { px: e.clientX, py: e.clientY, r: rect, edge, armed: !onName };
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    if (!d.armed) {
      if (Math.hypot(dx, dy) < 5) return;
      d.armed = true;
      (document.activeElement as HTMLElement | null)?.blur();
      window.getSelection()?.removeAllRanges();
    }
    let { x, y, w, h } = d.r;
    if (!d.edge) {
      x += dx;
      y += dy;
    } else {
      if (d.edge.r) w = Math.max(MIN_W, w + dx);
      if (d.edge.b) h = Math.max(MIN_H, h + dy);
      if (d.edge.l) {
        const nw = Math.max(MIN_W, w - dx);
        x += w - nw;
        w = nw;
      }
    }
    setRect(clampRect({ x, y, w, h }, size.W, size.H));
  };
  const end = () => (drag.current = null);
  const handlers = (edge: Edge | null) => ({ onPointerDown: (e: ReactPointerEvent) => begin(e, edge), onPointerMove: move, onPointerUp: end, onPointerCancel: end });

  return (
    <div
      className="absolute z-20 flex flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-2xl ring-1 ring-black/20"
      style={{ left: rect.x, top: rect.y, width: rect.w, height: min ? undefined : rect.h }}
      role="dialog"
      aria-label="Device window"
      data-testid="device-window"
    >
      <DevicePanel
        deviceId={deviceId}
        onClose={onClose}
        compact
        bodyHidden={min}
        headerProps={{ ...handlers(null), className: 'cursor-move select-none bg-panel2/60', title: 'Drag to move the window' }}
        headerActions={
          <>
            <Button size="sm" variant="ghost" onClick={() => setMin(!min)} title={min ? 'Restore window' : 'Minimise to the title bar'}>
              {min ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
            </Button>
            <Button size="sm" variant="ghost" onClick={onDock} title="Dock to the right side">
              <PanelRight size={15} />
            </Button>
          </>
        }
      />
      {!min && (
        <>
          <div className="absolute top-0 left-0 h-full w-1.5 cursor-ew-resize hover:bg-accent/40" {...handlers({ l: true })} aria-hidden />
          <div className="absolute top-0 right-0 h-full w-1.5 cursor-ew-resize hover:bg-accent/40" {...handlers({ r: true })} aria-hidden />
          <div className="absolute bottom-0 left-0 h-1.5 w-full cursor-ns-resize hover:bg-accent/40" {...handlers({ b: true })} aria-hidden />
          <div className="absolute right-0 bottom-0 h-3.5 w-3.5 cursor-nwse-resize" {...handlers({ r: true, b: true })} aria-label="Resize window" title="Drag to resize">
            <svg viewBox="0 0 10 10" className="h-full w-full text-muted" aria-hidden>
              <path d="M9 3 L3 9 M9 6 L6 9" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </div>
          <div className="absolute bottom-0 left-0 h-3.5 w-3.5 cursor-nesw-resize" {...handlers({ l: true, b: true })} aria-hidden />
        </>
      )}
    </div>
  );
}
