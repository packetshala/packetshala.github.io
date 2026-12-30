import { PX } from '../../engine/radio';
import { wlcOf } from '../../engine/wlc';
import { usePhone } from '../../lib/usePhone';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  ControlButton,
  MiniMap,
  Handle,
  Position,
  ConnectionMode,
  EdgeLabelRenderer,
  ViewportPortal,
  useInternalNode,
  useReactFlow,
  type Node,
  type Edge,
  type NodeProps,
  type EdgeProps,
  type Connection,
  type NodeChangeset,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useSim, useApp } from '../../lib/store';
import { getState } from '../../engine/compute';
import { phoneRegs } from '../../engine/telephony';
import { shortIfName, isIosDevice } from '../../engine/devices';
import type { CableType, CanvasNote, Device, DeviceType, Link, Topology } from '../../engine/types';
import { DeviceIcon, iconOf } from '../DeviceIcon';
import { brief, pokeThing } from '../../engine/things';
import { isConsoleCable, isSerialCable } from '../../engine/cables';
import { cx } from '../ui';
import { readPref, usePref } from '../../lib/prefs';
import { DeviceHoverCard } from './DeviceHoverCard';
import { ShapeNodeView, type ShapeNode } from './Shapes';
import { ClusterNodeView, type ClusterNode } from './Clusters';
import { clusterBox, moveCluster, shownAs } from '../../engine/clusters';
import { snapTo, type Snap } from '../../lib/arrange';
import { endState, maskBits, type EndState } from './deviceInfo';
import { momentOf } from '../../engine/flow';
import { edgeLayout, midLabelOffset } from './edgeLabels';
import { center, ICON_BOX, type Internal } from './geometry';
import { PacketLayer, useFollowPacket, useStayInSight, type Lanes } from './PacketLayer';
import { stepColor, wayOn } from './flowStyle';
import { loadsOf } from '../../engine/load';
import { rateText } from '../device/TrafficTab';
import { hostPart, linkAddressing, problemLabel, problemText, showsIpOnCable } from '../../engine/portmap';
import { Map as MapIcon } from 'lucide-react';
import { create } from 'zustand';

/** The port label under the mouse ("deviceId|iface"): its device lights up and a dotted line joins them. */
const usePortHover = create<{
  k: string | null;
  set: (k: string | null) => void;
  /** a port label being dragged: where it is now, from its automatic place */
  drag: { k: string; dx: number; dy: number } | null;
  setDrag: (d: { k: string; dx: number; dy: number } | null) => void;
}>((set) => ({ k: null, set: (k) => set({ k }), drag: null, setDrag: (drag) => set({ drag }) }));
const NO_OFF = { dx: 0, dy: 0 };

const MAP_MIN = 100;
const MAP_MAX = 420;

export type DevNode = Node<{ dev: Device; ips: string[]; showIps: boolean; problem: boolean; connecting: boolean; off?: boolean; pic?: string; tel?: { num?: string; call?: 'calling' | 'ringing' | 'talking' } }, 'device'>;
export type NoteNode = Node<{ note: CanvasNote }, 'note'>;
type AnyNode = DevNode | NoteNode | ShapeNode | ClusterNode;
export type LinkEdge = Edge<
  {
    link: Link;
    /** names of the devices at both ends */
    ownA: string;
    ownB: string;
    idx: number;
    total: number;
    /** distance of parallel cables */
    gap: number;
    aState: EndState;
    bState: EndState;
    showPorts: boolean;
    /** IPv4 address printed after the port name at each end: ".1" next to a subnet label, or in full */
    ipA?: { host: string; full: string };
    ipB?: { host: string; full: string };
    /** subnet both ends share, printed in the middle of the cable */
    net?: string;
    /** the two ends do not fit together (different subnets, masks, same IP) */
    warn?: { label: string; text: string };
    /** running traffic: how full the cable is, in percent */
    load?: { pct: number; text: string };
  },
  'link'
>;

// ---------------------------------------------------------------------------
// Device node
// ---------------------------------------------------------------------------
const DeviceNode = memo(function DeviceNode({ id, data, selected }: NodeProps<DevNode>) {
  const portLit = usePortHover((st) => !!st.k && st.k.startsWith(`${id}|`));
  const sender = useSim((s) => s.pduPick?.from === id);
  const { dev, ips, showIps, connecting, off, tel, pic } = data;
  const [hover, setHover] = useState<DOMRect | null>(null);
  const [editing, setEditing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const iconBox = useRef<HTMLDivElement>(null);
  // after a click or drag the card stays away until the mouse leaves the device
  const quiet = useRef(false);
  const enter = () => {
    clearTimeout(timer.current);
    if (quiet.current) return;
    timer.current = setTimeout(() => {
      const r = iconBox.current?.getBoundingClientRect();
      if (r) setHover(r);
    }, 400);
  };
  const leave = useCallback(() => {
    clearTimeout(timer.current);
    setHover(null);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  // zooming, panning or typing (a device window opened by the click) hides the card
  useEffect(() => {
    if (!hover) return;
    window.addEventListener('wheel', leave, { passive: true, capture: true });
    window.addEventListener('keydown', leave, { capture: true });
    return () => {
      window.removeEventListener('wheel', leave, { capture: true });
      window.removeEventListener('keydown', leave, { capture: true });
    };
  }, [hover, leave]);
  return (
    <div
      className={cx('group relative flex flex-col items-center', connecting && 'cursor-crosshair')}
      onMouseEnter={enter}
      onMouseLeave={(e) => {
        // a label or window drawn over a still mouse also counts as "leave": only a real move away ends the quiet time
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) quiet.current = false;
        leave();
      }}
      // pointerdown, not mousedown: the node's drag handler stops mousedown before React sees it
      onPointerDown={() => {
        quiet.current = true;
        leave();
      }}
    >
      <div
        ref={iconBox}
        className={cx(
          'rounded-lg p-1 transition-shadow',
          portLit || sender ? 'bg-accent/25 ring-2 ring-accent shadow-[0_0_14px_var(--c-accent)]' : selected ? 'bg-accent/15 ring-2 ring-accent' : 'group-hover:bg-panel2',
        )}
      >
        <div className={off ? 'opacity-35 grayscale' : undefined}>
          <DeviceIcon {...iconOf(dev)} size={46} pic={pic} />
        </div>
        {off && <span className="absolute top-0 right-0 rounded bg-bad px-1 text-[9px] font-bold whitespace-nowrap text-white">{dev.hw?.off ? 'OFF' : 'NO POWER'}</span>}
        {!off && tel?.call && (
          <span className={cx('absolute -top-1 right-0 rounded px-1 text-[9px] font-bold whitespace-nowrap text-white', tel.call === 'talking' ? 'bg-ok' : 'animate-pulse bg-[#b45309]')}>
            {tel.call === 'ringing' ? 'RINGING' : tel.call === 'calling' ? 'CALLING' : 'IN CALL'}
          </span>
        )}
      </div>
      {editing ? (
        <RenameBox dev={dev} onDone={() => setEditing(false)} />
      ) : (
        <div
          className="mt-0.5 max-w-[160px] truncate rounded bg-panel px-1 text-[12px] font-semibold text-fg"
          data-rename=""
          title={`${dev.name} (double-click to rename)`}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setEditing(true);
          }}
        >
          {dev.name}
        </div>
      )}
      {dev.thing && !off && <div className="mt-px rounded bg-panel px-1 text-[10.5px] leading-tight font-semibold whitespace-nowrap text-accent" data-testid={`thing-${dev.name}`}>{brief(dev)}</div>}
      {showIps && (ips.length > 0 || tel?.num) && (
        <div className="mt-px flex flex-col items-center rounded bg-panel px-1">
          {tel?.num && <div className="font-mono text-[10.5px] leading-tight font-bold whitespace-nowrap text-accent">Tel. {tel.num}</div>}
          {ips.slice(0, 3).map((ip) => (
            <div key={ip} className="font-mono text-[10.5px] leading-tight whitespace-nowrap text-muted">
              {ip}
            </div>
          ))}
          {ips.length > 3 && <div className="text-[10px] leading-tight text-muted">+{ips.length - 3} more</div>}
        </div>
      )}
      {hover && !editing && <DeviceHoverCard dev={dev} anchor={hover} />}
      {/* one floating handle in the middle: links are drawn centre-to-centre */}
      <Handle type="source" position={Position.Top} id="c" className="!h-full !w-full !translate-x-0 !translate-y-0 !rounded-none !border-0 !bg-transparent !opacity-0" style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }} />
      <Handle
        type="source"
        position={Position.Bottom}
        id="plug"
        title="Drag to another device to connect a cable"
        className="!h-3 !w-3 !border-2 !border-panel !bg-accent opacity-0 group-hover:opacity-100"
        style={{ bottom: -4 }}
      />
    </div>
  );
});

function RenameBox({ dev, onDone }: { dev: Device; onDone: () => void }) {
  const rename = useSim((s) => s.renameDevice);
  const toast = useApp((s) => s.toast);
  const [v, setV] = useState(dev.name);
  const done = useRef(false);
  const box = useRef<HTMLInputElement>(null);
  const born = useRef(Date.now());
  // the device panel opens on the first click of the double-click and its CLI grabs focus: take it back
  useEffect(() => {
    const ts = [60, 200, 400].map((ms) => setTimeout(() => !done.current && box.current?.focus(), ms));
    return () => ts.forEach(clearTimeout);
  }, []);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    const err = rename(dev.id, v);
    if (err) toast(err, 'error');
    onDone();
  };
  return (
    <input
      ref={box}
      autoFocus
      value={v}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => Date.now() - born.current > 500 && commit()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          done.current = true;
          onDone();
        }
      }}
      aria-label="Device name"
      className="nodrag mt-0.5 w-[120px] rounded border border-accent bg-panel px-1 text-center text-[12px] font-semibold text-fg outline-none"
    />
  );
}

// ---------------------------------------------------------------------------
// Canvas note (Packet Tracer "Place Note")
// ---------------------------------------------------------------------------
const NoteNodeView = memo(function NoteNodeView({ data, selected }: NodeProps<NoteNode>) {
  const mutate = useSim((s) => s.mutate);
  const snapshot = useSim((s) => s.snapshot);
  const [editing, setEditing] = useState(data.note.text === '');
  const [v, setV] = useState(data.note.text);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setV(data.note.text), [data.note.text]);
  // a new node is hidden until React Flow has measured it, so autoFocus alone can miss
  useEffect(() => {
    if (!editing) return;
    const ts = [0, 60, 200].map((ms) => setTimeout(() => area.current?.focus(), ms));
    return () => ts.forEach(clearTimeout);
  }, [editing]);
  const save = () => {
    setEditing(false);
    if (v === data.note.text) return;
    snapshot();
    mutate(() => {
      data.note.text = v;
    });
  };
  return (
    <div
      className={cx('max-w-[260px] min-w-[60px] rounded border bg-[#fff6b3] px-2 py-1 text-[12px] whitespace-pre-wrap text-[#3b3200] shadow-sm', selected ? 'border-accent ring-2 ring-accent' : 'border-[#e3cf5a]')}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setEditing(true);
      }}
      title="Note: double-click to edit, Delete to remove"
    >
      {editing ? (
        <textarea
          ref={area}
          autoFocus
          value={v}
          rows={Math.max(2, v.split('\n').length)}
          onChange={(e) => setV(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') (setV(data.note.text), setEditing(false));
          }}
          aria-label="Note text"
          className="nodrag nowheel w-[220px] resize-none bg-transparent outline-none"
        />
      ) : (
        v || <span className="opacity-60">empty note</span>
      )}
    </div>
  );
});

// ---------------------------------------------------------------------------
// Link edge (floating, straight, parallel links offset)
// ---------------------------------------------------------------------------
const CABLE_STYLE: Record<CableType, { color: string; dash?: string; width: number; label: string }> = {
  'copper-straight': { color: 'var(--c-fg)', width: 1.8, label: 'Copper straight-through' },
  'copper-cross': { color: 'var(--c-fg)', dash: '7 4', width: 1.8, label: 'Copper crossover' },
  fiber: { color: '#e08a1e', width: 2.2, label: 'Fiber' },
  'fiber-sm': { color: '#e08a1e', width: 2.2, label: 'Fibre single-mode' },
  'fiber-mm': { color: '#e08a1e', dash: '10 3', width: 2.2, label: 'Fibre multi-mode' },
  serial: { color: '#d0453a', width: 2.2, label: 'Serial (DCE/DTE)' },
  'serial-dce': { color: '#d0453a', width: 2.2, label: 'Serial DCE/DTE' },
  'serial-dte': { color: '#d0453a', width: 2.2, label: 'Serial DCE/DTE' },
  console: { color: '#38bdf8', width: 1.8, label: 'Console (rollover)' },
  'usb-console': { color: '#a78bfa', width: 1.8, label: 'USB console' },
  phone: { color: '#c9a227', width: 1.8, label: 'Phone line' },
  coax: { color: '#3b82f6', width: 2.6, label: 'Coaxial cable' },
  iot: { color: '#e879a6', width: 1.8, label: 'IoT cable' },
  octal: { color: '#2dd4bf', dash: '8 3', width: 1.8, label: 'Octal cable (terminal server)' },
  wireless: { color: '#3a9e4f', dash: '3 5', width: 1.5, label: 'Wireless association' },
};
export const CABLES = CABLE_STYLE;
const TUNNEL_STYLE = { color: '#8b5cf6', dash: '1 6', width: 2, label: 'CAPWAP tunnel' };

const DOT: Record<EndState, string> = { up: '#2fbf55', down: '#ef5350', blocked: '#e0a030', wait: '#e0a030', err: '#ef5350' };

/** slab test: where a ray from c along u is inside the box, as [tEnter, tExit], or null */
function rayBox(c: { x: number; y: number }, u: { x: number; y: number }, x0: number, y0: number, x1: number, y1: number): [number, number] | null {
  let lo = -Infinity;
  let hi = Infinity;
  for (const [p, d, a, b] of [
    [c.x, u.x, x0, x1],
    [c.y, u.y, y0, y1],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (p < a || p > b) return null;
      continue;
    }
    const t1 = (a - p) / d;
    const t2 = (b - p) / d;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  return hi >= lo ? [lo, hi] : null;
}

/**
 * How far along the link the cable leaves the device: past the icon AND past the name / IP
 * labels underneath it, so link lights and port labels never sit on top of the device's text.
 */
export function exitDistance(n: Internal, c: { x: number; y: number }, u: { x: number; y: number }) {
  const { x, y } = n.internals.positionAbsolute;
  const w = n.measured?.width ?? 60;
  const h = n.measured?.height ?? 74;
  const icon = rayBox(c, u, x + w / 2 - ICON_BOX / 2, y, x + w / 2 + ICON_BOX / 2, y + ICON_BOX);
  let t = icon ? icon[1] : ICON_BOX / 2;
  if (h > ICON_BOX + 1) {
    // the cable crosses the name / IP block anywhere along its way out: leave past it
    const lab = rayBox(c, u, x, y + ICON_BOX, x + w, y + h);
    if (lab && lab[1] > t) t = lab[1];
  }
  return t;
}

const LinkEdgeView = memo(function LinkEdgeView({ id, source, target, data, selected }: EdgeProps<LinkEdge>) {
  const sn = useInternalNode(source);
  const tn = useInternalNode(target);
  if (!sn || !tn || !data) return null;
  const a = center(sn);
  const b = center(tn);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  // offset parallel links
  const off = (data.idx - (data.total - 1) / 2) * data.gap;
  const nx = -uy * off;
  const ny = ux * off;
  const x1 = a.x + nx;
  const y1 = a.y + ny;
  const x2 = b.x + nx;
  const y2 = b.y + ny;
  const st = data.link.id.startsWith('cap-') ? TUNNEL_STYLE : CABLE_STYLE[data.link.cable];
  const portA = shortIfName(data.link.a.iface);
  const portB = shortIfName(data.link.b.iface);
  const dceA = data.link.dce === data.link.a.device ? ' DCE' : '';
  const dceB = data.link.dce === data.link.b.device ? ' DCE' : '';
  const label = (port: string, ip: string | undefined, dce: string) => `${port}${ip ? ` ${ip}` : ''}${dce}`;
  const exitA = exitDistance(sn, a, { x: ux, y: uy });
  const exitB = exitDistance(tn, b, { x: -ux, y: -uy });
  // on a short cable the labels go beside it: pick the side facing away from each device's own labels
  const awaySide = (n: Internal, from: { x: number; y: number }, dir: number, d: number) => {
    const w = n.measured?.width ?? 60;
    const h = n.measured?.height ?? 74;
    const bx = n.internals.positionAbsolute.x + w / 2;
    const by = n.internals.positionAbsolute.y + h / 2;
    const px = from.x + dir * ux * d - bx;
    const py = from.y + dir * uy * d - by;
    return -uy * px + ux * py >= 0 ? 1 : -1;
  };
  const sideSA = awaySide(sn, a, 1, exitA);
  const sideSB = awaySide(tn, b, -1, exitB);
  const layout = (ia?: string, ib?: string) => edgeLayout(len, exitA, exitB, label(portA, ia, dceA), label(portB, ib, dceB), ux, uy, sideSA, sideSB);
  const hasIp = !!(data.ipA || data.ipB) && data.showPorts;
  // ".1" after the port name, read together with the subnet in the middle of the cable (as in Cisco diagrams)
  let ipA = data.ipA?.host;
  let ipB = data.ipB?.host;
  let L = layout(ipA, ipB);
  if (hasIp && data.warn) {
    // the two ends are in different subnets, so ".1" says little: whole addresses when they fit on the cable
    const full = layout(data.ipA?.full, data.ipB?.full);
    if (full.inLine) {
      ipA = data.ipA?.full;
      ipB = data.ipB?.full;
      L = full;
    }
  }
  const midText = data.warn ? `! ${data.warn.label}` : data.net;
  const portBoxes = data.showPorts && data.link.cable !== 'wireless' ? L.boxes : [];
  const midOff = midText ? midLabelOffset(midText, len, exitA, exitB, ux, uy, portBoxes) : null;
  // the load of the cable: on the cable when there is room between the port labels, else beside it, away from the subnet
  const loadText = data.load ? (data.load.pct > 100 ? 'full' : `${Math.max(1, data.load.pct)} %`) : '';
  const room = portBoxes.length && L.inLine ? portBoxes[1].along - portBoxes[1].ha - portBoxes[0].along - portBoxes[0].ha : Infinity;
  const loadW = Math.abs(ux) * (loadText.length * 6.3 + 12) + Math.abs(uy) * 16;
  const loadOff = room > loadW + 6 ? { dx: 0, dy: 0 } : midOff ? { dx: -midOff.dx, dy: -midOff.dy } : { dx: -uy * 15, dy: ux * 15 };
  if (!midOff && hasIp && !data.warn) {
    // no room for the subnet: write the whole address at each end instead, if that fits
    const full = layout(data.ipA?.full, data.ipB?.full);
    if (full.inLine) {
      ipA = data.ipA?.full;
      ipB = data.ipB?.full;
      L = full;
    }
  }
  const fromA = (d: number, side = 0) => ({ x: x1 + ux * d - uy * side, y: y1 + uy * d + ux * side });
  const fromB = (d: number, side = 0) => ({ x: x2 - ux * d - uy * side, y: y2 - uy * d + ux * side });
  const pa = fromA(L.dotA);
  const pb = fromB(L.dotB);
  const la = fromA(L.la, L.sideA);
  const lb = fromB(L.lb, L.sideB);
  const mid = fromA(len / 2);
  const path = `M${x1},${y1} L${x2},${y2}`;
  // packet flow: the current step uses this cable ("1#2468d0" = from end a to end b, in this colour)
  const flow = useSim((s) => {
    if (!s.flowOpen || s.clean || !s.sim) return '';
    for (const st of momentOf(s.sim.steps, s.simStep)) {
      const w = wayOn(st, data.link);
      if (w) return `${w}${stepColor(st)}`;
    }
    return '';
  });
  const hl = flow ? flow.slice(flow.indexOf('#')) : undefined;
  const keyA = `${data.link.a.device}|${data.link.a.iface}`;
  const keyB = `${data.link.b.device}|${data.link.b.iface}`;
  const hoverK = usePortHover((st) => (st.k === keyA || st.k === keyB ? st.k : null));
  const dragA = usePortHover((st) => (st.drag?.k === keyA ? st.drag : null));
  const dragB = usePortHover((st) => (st.drag?.k === keyB ? st.drag : null));
  // labels moved by hand keep their offset from the automatic place (so they follow the device)
  const offA = dragA ?? data.link.lab?.a ?? NO_OFF;
  const offB = dragB ?? data.link.lab?.b ?? NO_OFF;
  const posA = { x: la.x + offA.dx, y: la.y + offA.dy };
  const posB = { x: lb.x + offB.dx, y: lb.y + offB.dy };
  const movedA = Math.hypot(offA.dx, offA.dy) > 10;
  const movedB = Math.hypot(offB.dx, offB.dy) > 10;
  // dotted line from the label under the mouse to the centre of its device
  const lead = hoverK === keyA ? { from: posA, to: fromA(exitA - 4) } : hoverK === keyB ? { from: posB, to: fromB(exitB - 4) } : null;
  return (
    <>
      <path d={path} stroke="transparent" strokeWidth={14} fill="none" className="react-flow__edge-interaction" />
      {(selected || hl) && <path d={path} stroke={hl ?? 'var(--c-accent)'} strokeOpacity={hl ? 0.45 : 0.35} strokeWidth={8} fill="none" />}
      <path
        id={id}
        d={path}
        stroke={st.color}
        strokeWidth={st.width}
        strokeDasharray={hl ? '6 4' : st.dash}
        fill="none"
        className={hl && !flow.startsWith('2') ? 'nl-flow' : undefined}
        style={flow.startsWith('-') ? { animationDirection: 'reverse' } : undefined}
      />
      {isSerialCable(data.link.cable) && (
        <path d={`M${(x1 + x2) / 2 - 5},${(y1 + y2) / 2 - 6} l8,4 l-6,4 l8,4`} stroke={st.color} strokeWidth={2} fill="none" />
      )}
      {data.link.cable !== 'wireless' && (
        <>
          <circle cx={pa.x} cy={pa.y} r={4} fill={DOT[data.aState]} stroke="var(--c-bg)" strokeWidth={1.5} className={data.aState === 'wait' ? 'nl-blink' : undefined} data-state={data.aState}>
            <title>{endTitle(data.aState)}</title>
          </circle>
          <circle cx={pb.x} cy={pb.y} r={4} fill={DOT[data.bState]} stroke="var(--c-bg)" strokeWidth={1.5} className={data.bState === 'wait' ? 'nl-blink' : undefined} data-state={data.bState}>
            <title>{endTitle(data.bState)}</title>
          </circle>
        </>
      )}
      {/* a label moved away from its cable stays tied to its port by a thin dotted line */}
      {data.showPorts && movedA && hoverK !== keyA && <path d={`M${posA.x},${posA.y} L${pa.x},${pa.y}`} stroke="var(--c-muted)" strokeOpacity={0.6} strokeWidth={1} strokeDasharray="2 3" fill="none" pointerEvents="none" />}
      {data.showPorts && movedB && hoverK !== keyB && <path d={`M${posB.x},${posB.y} L${pb.x},${pb.y}`} stroke="var(--c-muted)" strokeOpacity={0.6} strokeWidth={1} strokeDasharray="2 3" fill="none" pointerEvents="none" />}
      {lead && (
        <path
          d={`M${lead.from.x},${lead.from.y} L${lead.to.x},${lead.to.y}`}
          stroke="var(--c-accent)"
          strokeWidth={2}
          strokeDasharray="3 3"
          fill="none"
          markerEnd={`url(#${id}-arrow)`}
          pointerEvents="none"
        />
      )}
      {lead && (
        <defs>
          <marker id={`${id}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="var(--c-accent)" />
          </marker>
        </defs>
      )}
      {data.showPorts && data.link.cable !== 'wireless' && (
        <EdgeLabelRenderer>
          <PortLabel x={posA.x} y={posA.y} linkId={data.link.id} end="a" off={offA} port={portA + dceA} ip={ipA} k={keyA} owner={data.ownA} full={data.link.a.iface} lit={hoverK === keyA} />
          <PortLabel x={posB.x} y={posB.y} linkId={data.link.id} end="b" off={offB} port={portB + dceB} ip={ipB} k={keyB} owner={data.ownB} full={data.link.b.iface} lit={hoverK === keyB} />
        </EdgeLabelRenderer>
      )}
      {data.load && (
        <EdgeLabelRenderer>
          <div
            className={cx('nodrag nopan pointer-events-auto absolute cursor-help rounded border bg-panel px-1 font-mono text-[10px] leading-tight font-semibold', data.load.pct > 100 ? 'border-bad text-bad' : data.load.pct >= 80 ? 'border-warn text-warn' : 'border-ok text-ok')}
            style={{ transform: `translate(-50%,-50%) translate(${mid.x + loadOff.dx}px,${mid.y + loadOff.dy}px)` }}
            title={data.load.text}
            data-testid="link-load"
          >
            {loadText}
          </div>
        </EdgeLabelRenderer>
      )}
      {midText && (
        <EdgeLabelRenderer>
          {midOff ? (
            <NetLabel x={mid.x + midOff.dx} y={mid.y + midOff.dy} text={midText} warn={data.warn?.text} />
          ) : (
            data.warn && <WarnDot x={mid.x} y={mid.y} text={data.warn.text} />
          )}
        </EdgeLabelRenderer>
      )}
    </>
  );
});

/** Subnet of the cable ("10.0.12.0/30"), or a red warning when the two ends do not fit together. */
function NetLabel({ x, y, text, warn }: { x: number; y: number; text: string; warn?: string }) {
  return (
    <div
      className={cx(
        'nodrag nopan absolute rounded px-1 font-mono text-[10px] leading-tight font-semibold whitespace-nowrap',
        warn ? 'pointer-events-auto cursor-help border border-bad bg-bad/15 text-bad' : 'pointer-events-none text-accent',
      )}
      style={{ transform: `translate(-50%,-50%) translate(${x}px,${y}px)` }}
      title={warn}
      data-testid={warn ? 'link-warning' : 'link-subnet'}
    >
      {text}
    </div>
  );
}

/** Short cable with no room for the words: a red dot that explains itself on mouse-over. */
function WarnDot({ x, y, text }: { x: number; y: number; text: string }) {
  return (
    <div
      className="nodrag nopan pointer-events-auto absolute grid h-4 w-4 cursor-help place-items-center rounded-full bg-bad text-[10px] font-bold text-white"
      style={{ transform: `translate(-50%,-50%) translate(${x}px,${y}px)` }}
      title={text}
      data-testid="link-warning"
    >
      !
    </div>
  );
}

function endTitle(s: EndState) {
  return s === 'up' ? 'up/up (forwarding)' : s === 'wait' ? 'spanning tree is listening or learning: this port forwards in a moment (amber)' : s === 'blocked' ? 'STP blocking / inconsistent (amber)' : s === 'err' ? 'err-disabled' : 'down (shutdown, no cable partner up, or protocol down)';
}

function PortLabel({
  x,
  y,
  linkId,
  end,
  off,
  port,
  ip,
  k,
  owner,
  full,
  lit,
}: {
  x: number;
  y: number;
  linkId: string;
  end: 'a' | 'b';
  off: { dx: number; dy: number };
  port: string;
  ip?: string;
  k: string;
  owner: string;
  full: string;
  lit: boolean;
}) {
  const setHover = usePortHover((st) => st.set);
  const setDrag = usePortHover((st) => st.setDrag);
  const rf = useReactFlow();
  const press = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  // save where the label now sits (undo puts it back); null = back to its automatic place
  const save = (o: { dx: number; dy: number } | null) => {
    const { snapshot, mutate } = useSim.getState();
    snapshot();
    mutate((t) => {
      const l = t.links.find((x) => x.id === linkId);
      if (!l) return;
      const lab = { ...l.lab };
      if (o) lab[end] = o;
      else delete lab[end];
      l.lab = lab.a || lab.b ? lab : undefined;
    });
  };
  // the address goes between the port name and "DCE": "Se0/1/0 .1 DCE"
  const dce = port.endsWith(' DCE');
  return (
    <div
      className={cx(
        'nodrag nopan pointer-events-auto absolute cursor-move touch-none rounded border px-1 font-mono text-[10px] leading-tight whitespace-nowrap select-none',
        lit ? 'z-10 border-accent bg-btn text-white' : 'border-line bg-panel/90 text-muted',
      )}
      style={{ transform: `translate(-50%,-50%) translate(${x}px,${y}px)` }}
      title={`${full} of ${owner} - drag to move this label, double-click to put it back`}
      onMouseEnter={() => setHover(k)}
      onMouseLeave={() => !press.current && setHover(null)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = { x: e.clientX, y: e.clientY, ox: off.dx, oy: off.dy, moved: false };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p) return;
        const z = rf.getZoom() || 1;
        const dx = (e.clientX - p.x) / z;
        const dy = (e.clientY - p.y) / z;
        if (!p.moved && Math.hypot(dx, dy) < 3) return;
        p.moved = true;
        setDrag({ k, dx: p.ox + dx, dy: p.oy + dy });
      }}
      onPointerUp={(e) => {
        const p = press.current;
        press.current = null;
        if (!p?.moved) return;
        const z = rf.getZoom() || 1;
        save({ dx: Math.round(p.ox + (e.clientX - p.x) / z), dy: Math.round(p.oy + (e.clientY - p.y) / z) });
        setDrag(null);
        // the mouse may have left the label while dragging: let go of the highlight
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) setHover(null);
      }}
      onPointerCancel={() => {
        press.current = null;
        setDrag(null);
        setHover(null);
      }}
      // a click on the label must not select its cable (a selected cable is drawn over the labels)
      onClick={(e) => e.stopPropagation()}
      // double-click puts the label back; caught on the way down, before the canvas zooms on it
      onDoubleClickCapture={(e) => {
        e.stopPropagation();
        if (off.dx || off.dy) save(null);
      }}
      data-testid="port-label"
    >
      {dce ? port.slice(0, -4) : port}
      {ip && <span className={cx('font-semibold', lit ? 'text-white' : 'text-fg')}> {ip}</span>}
      {dce && ' DCE'}
    </div>
  );
}

const nodeTypes = { device: DeviceNode, note: NoteNodeView, shape: ShapeNodeView, cluster: ClusterNodeView };
const edgeTypes = { link: LinkEdgeView };

// ---------------------------------------------------------------------------
function deviceIps(d: Device, onCable: Set<string>): string[] {
  if (d.type === 'wrouter') return [d.wrouter?.lanIp || ''].filter(Boolean);
  if (d.type === 'internet') return [];
  const out: string[] = [];
  for (const i of d.interfaces) {
    if (!i.ip) continue;
    if (i.switchport) continue;
    if (onCable.has(`${d.id}|${i.name}`)) continue;
    const pfx = i.mask ? maskBits(i.mask) : 0;
    out.push(isIosDevice(d) ? `${shortIfName(i.name)} ${i.ip}/${pfx}` : `${i.ip}/${pfx}`);
  }
  return out;
}

export function buildFlow(
  topo: Topology,
  opts: { showIps: boolean; showPorts: boolean; selected: string | null; selectedLink: string | null; connecting: boolean; exam?: boolean },
) {
  const st = getState(topo);
  // addresses of both ends of every cable: printed at the cable ends instead of under the device
  const addr = new Map<string, Pick<NonNullable<LinkEdge['data']>, 'ipA' | 'ipB' | 'net' | 'warn'>>();
  const onCable = new Set<string>();
  if (opts.showIps) {
    for (const l of st.links) {
      if (l.cable === 'wireless') continue;
      const x = linkAddressing(topo, l);
      const showA = showsIpOnCable(x.a);
      const showB = showsIpOnCable(x.b);
      const v: Pick<NonNullable<LinkEdge['data']>, 'ipA' | 'ipB' | 'net' | 'warn'> = {
        // the subnet of the cable: both ends', or the router port's on a cable to a switch
        net: x.problem ? undefined : (x.network ?? (showA && !x.b.ip ? x.a.net : showB && !x.a.ip ? x.b.net : undefined)),
      };
      const form = (e: typeof x.a) => ({ host: hostPart(e.ip!, e.prefix!), full: `${e.ip}/${e.prefix}` });
      if (opts.showPorts) {
        if (showA) {
          v.ipA = form(x.a);
          onCable.add(`${l.a.device}|${l.a.iface}`);
        }
        if (showB) {
          v.ipB = form(x.b);
          onCable.add(`${l.b.device}|${l.b.iface}`);
        }
      }
      // no hints during a practical exam
      if (x.problem && !opts.exam) v.warn = { label: problemLabel(x.problem), text: problemText(x) };
      addr.set(l.id, v);
    }
  }
  const regs = Object.values(topo.devices).some((d) => d.type === 'ipphone') ? phoneRegs(topo) : undefined;
  // running traffic (traffic generators, calls): the fuller direction of every cable
  const { ports } = loadsOf(topo);
  const loadOn = (l: Link): NonNullable<LinkEdge['data']>['load'] => {
    const [best] = [l.a, l.b].flatMap((e) => { const p = ports.get(`${e.device}|${e.iface}`); return p ? [{ e, p }] : []; }).sort((x, y) => y.p.offered / y.p.cap - x.p.offered / x.p.cap);
    if (!best) return undefined;
    const { e, p } = best;
    return { pct: Math.round((p.offered / p.cap) * 100), text: `${topo.devices[e.device].name} ${shortIfName(e.iface)} sends ${rateText(p.sent)} of ${rateText(p.cap)}${p.offered > p.sent * 1.001 ? `; ${rateText(p.offered)} want to go out` : ''}` };
  };
  const nodes: AnyNode[] = Object.values(topo.devices).filter((d) => shownAs(topo, d.id) === d.id).map((d) => ({
    id: d.id,
    type: 'device',
    position: { x: d.x, y: d.y },
    selected: d.id === opts.selected,
    data: { dev: d, ips: deviceIps(d, onCable), showIps: opts.showIps, problem: false, connecting: opts.connecting, off: st.off.has(d.id), pic: d.icon && topo.pics?.[d.icon], ...(d.type === 'ipphone' ? { tel: { num: regs?.get(d.id)?.number, call: d.runtime.call?.state } } : {}) },
  }));
  // drawings lie behind everything; only their outline and text take the mouse
  nodes.unshift(...(topo.shapes || []).map((s): ShapeNode => ({ id: s.id, type: 'shape', position: { x: s.x, y: s.y }, width: s.w, height: s.h, zIndex: s.kind === 'image' ? -3 : -2, connectable: false, draggable: !s.lock, selectable: !s.lock, style: { pointerEvents: 'none' }, data: { shape: s, locked: opts.exam, pic: s.pic && topo.pics?.[s.pic] } })));
  for (const c of topo.clusters ?? []) {
    const count = c.ids.filter((i) => topo.devices[i]).length;
    if (!count) continue;
    const b = clusterBox(topo, c);
    nodes.push(
      c.open
        ? { id: c.id, type: 'cluster', position: { x: b.x, y: b.y }, width: b.w, height: b.h, zIndex: -2, connectable: false, draggable: false, selectable: false, deletable: false, style: { pointerEvents: 'none' }, data: { cluster: c, count, locked: opts.exam } }
        : { id: c.id, type: 'cluster', position: { x: c.x, y: c.y }, connectable: false, data: { cluster: c, count, locked: opts.exam } },
    );
  }
  // reach of access points with a limited range
  nodes.unshift(
    ...Object.values(topo.devices)
      .filter((d) => d.ssids && d.radio?.range && !st.off.has(d.id) && shownAs(topo, d.id) === d.id)
      .map((d): ShapeNode => {
        const r = d.radio!.range! * PX;
        return { id: `range-${d.id}`, type: 'shape', position: { x: d.x + 38 - r, y: d.y + 37 - r }, width: 2 * r, height: 2 * r, zIndex: -2, connectable: false, draggable: false, selectable: false, style: { pointerEvents: 'none' }, data: { shape: { id: `range-${d.id}`, kind: 'ellipse', x: 0, y: 0, w: 2 * r, h: 2 * r, color: '#3a9e4f', dash: true }, locked: true } };
      }),
  );
  for (const n of topo.notes || []) nodes.push({ id: n.id, type: 'note', position: { x: n.x, y: n.y }, zIndex: -1, data: { note: n } });
  const groups = new Map<string, Link[]>();
  const consoles = topo.links.filter((l) => isConsoleCable(l.cable) && topo.devices[l.a.device] && topo.devices[l.b.device]);
  // CAPWAP tunnels between access points and their controller
  const tunnels: Link[] = Object.values(topo.devices).flatMap((d) => {
    const w = wlcOf(topo, d);
    return w ? [{ id: `cap-${d.id}`, a: { device: d.id, iface: 'CAPWAP' }, b: { device: w.id, iface: 'CAPWAP' }, cable: 'wireless' as const, derived: true }] : [];
  });
  for (const l of [...st.links, ...consoles, ...tunnels]) {
    const [a, b] = [shownAs(topo, l.a.device), shownAs(topo, l.b.device)];
    if (a === b) continue; // inside a closed cluster
    const k = [a, b].sort().join('~');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(l);
  }
  const edges: LinkEdge[] = [];
  for (const list of groups.values()) {
    list.forEach((l, idx) => {
      edges.push({
        id: l.id,
        type: 'link',
        source: shownAs(topo, l.a.device),
        target: shownAs(topo, l.b.device),
        sourceHandle: 'c',
        targetHandle: 'c',
        selected: l.id === opts.selectedLink,
        selectable: !l.derived,
        deletable: !l.derived && !l.id.startsWith('r:'),
        data: {
          link: l,
          ownA: topo.devices[l.a.device]?.name ?? '',
          ownB: topo.devices[l.b.device]?.name ?? '',
          idx,
          total: list.length,
          // cables to different devices of a cluster: room for their port names
          gap: shownAs(topo, l.a.device) !== l.a.device || shownAs(topo, l.b.device) !== l.b.device ? Math.min(44, 160 / list.length) : 12,
          aState: isConsoleCable(l.cable) ? (st.off.has(l.b.device) ? 'down' : 'up') : endState(st, l.a.device, l.a.iface),
          bState: isConsoleCable(l.cable) ? (st.off.has(l.b.device) ? 'down' : 'up') : endState(st, l.b.device, l.b.iface),
          showPorts: opts.showPorts,
          ...addr.get(l.id),
          load: ports.size ? loadOn(l) : undefined,
        },
      });
    });
  }
  return { nodes, edges };
}

// ---------------------------------------------------------------------------
export function TopologyCanvas({ readOnly = false, onRequestConnect }: { readOnly?: boolean; onRequestConnect: (a: string, b: string) => void }) {
  const topo = useSim((s) => s.topo);
  const version = useSim((s) => s.version);
  const selected = useSim((s) => s.selected);
  const selectedLink = useSim((s) => s.selectedLink);
  const showIps = useSim((s) => s.showIps);
  const showPorts = useSim((s) => s.showPorts);
  const picking = useSim((s) => !!s.pduPick);
  const cableMode = useSim((s) => s.pendingConnect);
  const placing = useSim((s) => s.placing);
  const set = useSim((s) => s.set);
  const select = useSim((s) => s.select);
  const selectLink = useSim((s) => s.selectLink);
  const addDevice = useSim((s) => s.addDevice);
  const addNote = useSim((s) => s.addNote);
  const removeMany = useSim((s) => s.removeMany);
  const snapshot = useSim((s) => s.snapshot);
  const touch = useSim((s) => s.touch);
  const rf = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const connecting = !!cableMode;
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const labelClick = useRef<ReturnType<typeof setTimeout>>(undefined);

  // a port label redrawn under a still mouse never gets "mouseleave": drop its highlight once the mouse is elsewhere
  useEffect(() => {
    const off = (e: PointerEvent) => {
      const h = usePortHover.getState();
      if (h.k && !h.drag && !(e.target as Element | null)?.closest?.('[data-testid=port-label]')) h.set(null);
    };
    window.addEventListener('pointermove', off, { passive: true });
    return () => window.removeEventListener('pointermove', off);
  }, []);
  const exam = useSim((s) => s.mission?.kind === 'exam');
  const flow = useMemo(
    () => buildFlow(topo, { showIps, showPorts, selected, selectedLink, connecting: connecting || picking, exam }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [topo, version, showIps, showPorts, selected, selectedLink, connecting, picking, exam],
  );
  const lanes = useMemo<Lanes>(() => new Map(flow.edges.map((e) => [e.id, { a: e.source, off: (e.data!.idx - (e.data!.total - 1) / 2) * e.data!.gap }])), [flow]);
  const [nodes, setNodes] = useState<AnyNode[]>(flow.nodes);
  // a new network state keeps the selected notes and drawings selected
  const fresh = useRef<string | null>(null);
  useEffect(() => {
    setNodes((old) => {
      const sel = new Set(old.filter((n) => n.selected && n.type !== 'device').map((n) => n.id));
      if (fresh.current) {
        sel.clear();
        sel.add(fresh.current);
        fresh.current = null;
      }
      return sel.size ? flow.nodes.map((n) => (sel.has(n.id) ? { ...n, selected: true } : n)) : flow.nodes;
    });
  }, [flow]);

  // fit view when a different topology is loaded (not after undo / redo)
  const loadedTopo = useRef<Topology | null>(null);
  const lastPast = useRef(0);
  useEffect(() => {
    const st = useSim.getState();
    const undoRedo = st.past.length !== lastPast.current || st.future.length > 0;
    lastPast.current = st.past.length;
    if (loadedTopo.current !== topo) {
      const first = loadedTopo.current === null;
      loadedTopo.current = topo;
      // (an empty canvas is not fitted: React Flow would queue the fit and jump on the first device placed)
      const empty = !Object.keys(topo.devices).length && !topo.notes?.length && !topo.shapes?.length;
      if ((first || !undoRedo) && !empty) setTimeout(() => rf.fitView({ padding: '5%', maxZoom: 1.2, duration: 200 }), 50);
    }
  }, [topo, rf]);

  // a dragged device jumps into line with the others
  const [guide, setGuide] = useState<Snap | null>(null);
  const snapped = useRef<{ id: string; at: Snap } | null>(null);
  const [guides, setGuides] = useState(() => readPref('canvas.guides', true));
  useEffect(() => {
    const on = () => setGuides(readPref('canvas.guides', true));
    window.addEventListener('packetshala-guides', on);
    return () => window.removeEventListener('packetshala-guides', on);
  }, []);
  const nodesNow = useRef(nodes);
  nodesNow.current = nodes;
  const onNodesChange = useCallback(
    (changes: NodeChangeset<AnyNode>) => {
      const next = changes.applyTo(nodesNow.current);
      const drag = guides ? next.filter((n) => n.dragging) : [];
      let shown = next;
      if (drag.length === 1 && (drag[0].type === 'device' || drag[0].type === 'cluster')) {
        const box = (n: AnyNode) => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.measured?.width ?? 60 });
        const at = snapTo(box(drag[0]), next.filter((n) => n.id !== drag[0].id && (n.type === 'device' || (n.type === 'cluster' && n.draggable !== false))).map(box));
        snapped.current = { id: drag[0].id, at };
        shown = next.map((n) => (n.id === drag[0].id ? { ...n, position: { x: at.x, y: at.y } } : n));
        setGuide(at.gx !== undefined || at.gy !== undefined ? at : null);
      }
      nodesNow.current = shown;
      setNodes(shown);
    },
    [guides],
  );

  const onDragStop = useCallback(
    (_: unknown, node: AnyNode, dragged: AnyNode[]) => {
      setGuide(null);
      const list = dragged?.length ? dragged : [node];
      const snap = list.length === 1 && snapped.current?.id === list[0].id ? snapped.current.at : null;
      snapped.current = null;
      for (const m of list) {
        const n = snap ? { ...m, position: { x: snap.x, y: snap.y } } : m;
        const cl = topo.clusters?.find((x) => x.id === n.id);
        if (cl) moveCluster(topo, cl, n.position.x, n.position.y);
        const d = topo.devices[n.id];
        if (d) {
          d.x = Math.round(n.position.x);
          d.y = Math.round(n.position.y);
          // another place: another signal, perhaps another access point
          if (d.wifi || d.ssids) topo.rev++;
        }
        const note = topo.notes?.find((x) => x.id === n.id);
        if (note) {
          note.x = Math.round(n.position.x);
          note.y = Math.round(n.position.y);
        }
        const sh = topo.shapes?.find((x) => x.id === n.id);
        if (sh) {
          sh.x = Math.round(n.position.x);
          sh.y = Math.round(n.position.y);
        }
      }
      touch();
    },
    [topo, touch],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (readOnly || !c.source || !c.target || c.source === c.target) return;
      if (!topo.devices[c.source] || !topo.devices[c.target]) return useApp.getState().toast('Open the cluster first (double-click the cloud), then connect the device inside.', 'info');
      onRequestConnect(c.source, c.target);
    },
    [onRequestConnect, readOnly, topo],
  );

  const placeAt = useCallback(
    (clientX: number, clientY: number) => {
      const pl = useSim.getState().placing;
      if (!pl || readOnly) return;
      const p = rf.screenToFlowPosition({ x: clientX, y: clientY });
      if (pl.type === 'note') addNote(p.x - 10, p.y - 10, '');
      else if (pl.type === 'rect' || pl.type === 'ellipse' || pl.type === 'line') {
        select(null);
        fresh.current = useSim.getState().addShape(pl.type, p.x, p.y);
      } else {
        addDevice(pl.type as DeviceType, Math.round(p.x - 30), Math.round(p.y - ICON_BOX / 2), pl.tpl, pl.model);
        // sticky mode (Ctrl+click in the palette): keep placing, don't open each new device
        if (pl.sticky) set({ selected: null });
      }
      if (!pl.sticky) {
        set({ placing: null });
        setGhost(null);
      }
    },
    [rf, addDevice, addNote, set, select, readOnly],
  );

  const onDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      const type = e.dataTransfer.getData('application/packetshala-device') as DeviceType;
      if (!type || readOnly) return;
      const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addDevice(type, Math.round(p.x - 30), Math.round(p.y - 25), undefined, e.dataTransfer.getData('application/packetshala-model') || undefined);
    },
    [rf, addDevice, readOnly],
  );

  const cancelTools = () => {
    set({ placing: null, pendingConnect: null, pduPick: null });
    setGhost(null);
  };

  // overview map (bottom right): can be hidden, resized from its top-left corner, and never
  // takes more than about a third of a small canvas
  const phone = usePhone();
  const [mapOn, setMapOn] = usePref('minimap.on', true);
  const [mapSize, setMapSize] = usePref('minimap.width', 200);
  const mapDrag = useRef<{ x: number; w: number } | null>(null);
  const [canvasW, setCanvasW] = useState(1200);
  useEffect(() => {
    const el = wrapper.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setCanvasW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useFollowPacket(wrapper, canvasW);
  useStayInSight(wrapper);
  const mapW = Math.max(MAP_MIN, Math.min(mapSize, Math.round(canvasW * 0.32)));
  const mapH = Math.round(mapW * 0.66);

  return (
    <div
      ref={wrapper}
      className={cx('relative h-full w-full', (placing || picking) && 'nl-placing')}
      onDragOver={(e) => (e.preventDefault(), (e.dataTransfer.dropEffect = 'move'))}
      onDrop={onDrop}
      onMouseMove={(e) => {
        if (!placing || !wrapper.current) return;
        const r = wrapper.current.getBoundingClientRect();
        setGhost({ x: e.clientX - r.left, y: e.clientY - r.top });
      }}
      onMouseLeave={() => setGhost(null)}
    >
      <ReactFlow
        nodes={nodes}
        edges={flow.edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStart={() => snapshot()}
        onNodeDragStop={onDragStop}
        onSelectionDragStart={() => snapshot()}
        onSelectionDragStop={(e, ns) => onDragStop(e, ns[0], ns)}
        onConnect={onConnect}
        connectionMode={ConnectionMode.Loose}
        elevateNodesOnSelect={false}
        elevateEdgesOnSelect={false}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        selectionKeyCode="Shift"
        multiSelectionKeyCode={['Control', 'Meta']}
        deleteKeyCode={readOnly ? null : ['Delete', 'Backspace']}
        onDelete={({ nodes: ns, edges: es }) =>
          removeMany(
            ns.filter((n) => n.type === 'device').map((n) => n.id),
            es.map((e) => e.id),
            ns.filter((n) => n.type !== 'device').map((n) => n.id),
          )
        }
        onNodeClick={(e, n) => {
          if (placing) return placeAt(e.clientX, e.clientY);
          if (n.type === 'cluster' && (cableMode || picking)) return useApp.getState().toast('Open the cluster first (double-click the cloud), then click the device inside.', 'info');
          if (n.type !== 'device') return;
          const own = useSim.getState().topo.devices[n.id];
          if (e.altKey && own?.thing && !own.remote) return useSim.getState().mutate((t) => pokeThing(t, t.devices[n.id]));
          if (picking) return useSim.getState().pickPdu(n.id);
          if (cableMode) {
            if (!cableMode.a) set({ pendingConnect: { a: n.id, b: '', sticky: cableMode.sticky } });
            else if (cableMode.a !== n.id) {
              // Ctrl+click on a cable keeps the cable tool for the next connection (like Packet Tracer)
              set({ pendingConnect: cableMode.sticky ? { a: '', b: '', sticky: true } : null });
              onRequestConnect(cableMode.a, n.id);
            }
            return;
          }
          if (e.ctrlKey || e.metaKey || e.shiftKey) return; // adding to a multi-selection
          clearTimeout(labelClick.current);
          if ((e.target as HTMLElement).closest?.('[data-rename]')) {
            // a click on the name waits a moment: a double-click renames instead of opening the panel
            if (e.detail < 2) labelClick.current = setTimeout(() => select(n.id), 280);
            return;
          }
          select(n.id);
        }}
        onEdgeClick={(_, e) => selectLink(e.id)}
        onPaneClick={(e) => {
          if (placing) return placeAt(e.clientX, e.clientY);
          if (cableMode && !cableMode.sticky) set({ pendingConnect: null });
          if (picking) return set({ pduPick: null });
          select(null);
        }}
        onPaneContextMenu={(e) => {
          if (placing || cableMode || picking) {
            e.preventDefault();
            cancelTools();
          }
        }}
        minZoom={0.15}
        maxZoom={3}
        proOptions={{ hideAttribution: true }}
      >
        <PacketLayer lanes={lanes} />
        {guide && (
          <ViewportPortal>
            {guide.gx !== undefined && <div className="pointer-events-none absolute w-px bg-accent" style={{ left: guide.gx, top: guide.y - 3000, height: 6000 }} data-testid="guide" />}
            {guide.gy !== undefined && <div className="pointer-events-none absolute h-px bg-accent" style={{ top: guide.gy, left: guide.x - 4000, width: 8000 }} data-testid="guide" />}
          </ViewportPortal>
        )}
        <Background gap={24} size={1} color="var(--c-line)" />
        <Controls showInteractive={false}>
          {!phone && <ControlButton onClick={() => setMapOn(!mapOn)} title={mapOn ? 'Hide the overview map' : 'Show the overview map'} aria-label={mapOn ? 'Hide the overview map' : 'Show the overview map'} aria-pressed={mapOn}>
            <MapIcon size={14} />
          </ControlButton>}
        </Controls>
        {mapOn && !phone && <MiniMap pannable zoomable nodeColor={(n) => (n.type === 'note' ? '#e3cf5a' : n.type === 'cluster' && n.width ? 'transparent' : n.type === 'shape' ? 'var(--c-panel2)' : 'var(--c-accent)')} maskColor="rgba(0,0,0,.25)" style={{ background: 'var(--c-panel)', width: mapW, height: mapH }} />}
      </ReactFlow>
      {mapOn && !phone && (
        <div
          className="absolute z-[6] h-3 w-3 cursor-nwse-resize rounded-sm border border-line bg-panel2 hover:border-accent"
          style={{ right: 15 + mapW - 6, bottom: 15 + mapH - 6 }}
          title="Drag to make the overview map bigger or smaller"
          role="separator"
          aria-label="Resize the overview map"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            mapDrag.current = { x: e.clientX, w: mapW };
          }}
          onPointerMove={(e) => {
            if (!mapDrag.current) return;
            setMapSize(Math.round(Math.max(MAP_MIN, Math.min(MAP_MAX, mapDrag.current.w + mapDrag.current.x - e.clientX))));
          }}
          onPointerUp={() => (mapDrag.current = null)}
        />
      )}
      {placing && ghost && (
        <div className="pointer-events-none absolute z-10 opacity-60" style={{ left: ghost.x - 23, top: ghost.y - 23 }}>
          {placing.type === 'note' ? <div className="rounded border border-[#e3cf5a] bg-[#fff6b3] px-2 py-1 text-[11px] text-[#3b3200]">Note</div> : placing.type === 'rect' || placing.type === 'ellipse' || placing.type === 'line' ? <div className={cx('border-2 border-accent', placing.type === 'line' ? 'mt-6 w-24 border-b-0' : 'h-14 w-20', placing.type === 'ellipse' ? 'rounded-[50%]' : 'rounded-md')} /> : <DeviceIcon type={placing.type as DeviceType} thing={placing.model?.replace('T-', '')} size={46} />}
        </div>
      )}
    </div>
  );
}
