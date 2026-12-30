// Drawings on the canvas (Packet Tracer "Draw" tools): areas, circles and lines behind the devices.
import { memo, useEffect, useState } from 'react';
import { NodeResizer, NodeToolbar, Position, type Node, type NodeProps } from '@xyflow/react';
import { Contrast, FlipVertical2, Lock, PaintBucket, Trash2 } from 'lucide-react';
import { useSim } from '../../lib/store';
import type { Shape } from '../../engine/types';
import { cx } from '../ui';

export type ShapeNode = Node<{ shape: Shape; locked?: boolean; pic?: string }, 'shape'>;
export const SHAPE_COLORS = ['#2f7fd6', '#1f9e55', '#d08a1d', '#d0453a', '#7b5bd6', '#64748b'];
const COLOR_NAMES = ['blue', 'green', 'orange', 'red', 'purple', 'grey'];

export const ShapeNodeView = memo(function ShapeNodeView({ data, selected, width, height }: NodeProps<ShapeNode>) {
  const s = data.shape;
  const mutate = useSim((x) => x.mutate);
  const snapshot = useSim((x) => x.snapshot);
  const removeMany = useSim((x) => x.removeMany);
  const [text, setText] = useState(s.text ?? '');
  useEffect(() => setText(s.text ?? ''), [s.text]);
  const change = (p: Partial<Shape>) => {
    snapshot();
    mutate((t) => {
      const x = t.shapes?.find((q) => q.id === s.id);
      if (x) Object.assign(x, p);
    });
  };
  const saveText = () => {
    if (text.trim() !== (s.text ?? '')) change({ text: text.trim() || undefined });
  };
  const w = width ?? s.w;
  const h = height ?? s.h;
  const line = s.kind === 'line';
  const image = s.kind === 'image';
  const flat = h < 14;
  const [y1, y2] = flat ? [h / 2, h / 2] : s.up ? [h - 2, 2] : [2, h - 2];
  const style = { stroke: s.color, strokeWidth: selected ? 3 : 2, strokeDasharray: s.dash ? '8 6' : undefined, fill: line || !s.fill ? 'none' : s.color, fillOpacity: 0.13 };
  const hit = { stroke: 'transparent', strokeWidth: 14, fill: 'none', pointerEvents: data.locked ? 'none' : 'stroke', cursor: 'move' } as const;
  const shape = (st: object) =>
    line ? <line x1={2} y1={y1} x2={w - 2} y2={y2} style={st} /> : s.kind === 'ellipse' ? <ellipse cx={w / 2} cy={h / 2} rx={w / 2 - 2} ry={h / 2 - 2} style={st} /> : <rect x={2} y={2} width={w - 4} height={h - 4} rx={10} style={st} />;
  return (
    <>
      <NodeResizer isVisible={!!selected && !data.locked} minWidth={24} minHeight={line ? 4 : 24} color={s.color} lineStyle={{ display: 'none' }} handleStyle={{ width: 10, height: 10, pointerEvents: 'auto' }} onResizeStart={() => snapshot()} onResizeEnd={(_, p) => mutate((t) => {
        const x = t.shapes?.find((q) => q.id === s.id);
        if (x) Object.assign(x, { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.width), h: Math.round(p.height) });
      })} />
      <NodeToolbar isVisible={!!selected && !data.locked} position={Position.Top} style={{ zIndex: 1001 }} className="nodrag flex items-center gap-1 rounded-md border border-line bg-panel p-1 shadow">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={saveText}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') saveText();
          }}
          placeholder="Text, e.g. VLAN 10 Sales"
          aria-label="Text of the drawing"
          className="w-40 rounded border border-line bg-panel2 px-1.5 py-0.5 text-xs outline-none focus:border-accent"
        />
        {!image && SHAPE_COLORS.map((c, i) => (
          <button key={c} onClick={() => change({ color: c })} aria-label={`Colour ${COLOR_NAMES[i]}`} title={COLOR_NAMES[i]} className={cx('h-5 w-5 cursor-pointer rounded-full border-2', s.color === c ? 'border-fg' : 'border-transparent')} style={{ background: c }} />
        ))}
        {!line && !image && (
          <button onClick={() => change({ fill: !s.fill })} title="Fill" aria-label="Fill" className={cx('cursor-pointer rounded p-1 hover:bg-panel2', s.fill && 'bg-panel2 text-accent')}>
            <PaintBucket size={14} />
          </button>
        )}
        {line && (
          <button onClick={() => change({ up: !s.up })} title="Flip the line" aria-label="Flip the line" className="cursor-pointer rounded p-1 hover:bg-panel2">
            <FlipVertical2 size={14} />
          </button>
        )}
        {image && (
          <button onClick={() => change({ fill: !s.fill })} title="Paler, so that the devices stand out" aria-label="Paler" className={cx('cursor-pointer rounded p-1 hover:bg-panel2', s.fill && 'bg-panel2 text-accent')}>
            <Contrast size={14} />
          </button>
        )}
        {image && (
          <button onClick={() => change({ lock: true })} title="Background: it stays in place and lets the mouse through. Unlock it in the menu Draw." aria-label="Lock as background" className="cursor-pointer rounded p-1 hover:bg-panel2">
            <Lock size={14} />
          </button>
        )}
        {!image && <button onClick={() => change({ dash: !s.dash })} title="Dashed" aria-label="Dashed" className={cx('cursor-pointer rounded px-1.5 py-0.5 text-xs font-bold hover:bg-panel2', s.dash && 'bg-panel2 text-accent')}>
          - -
        </button>}
        <button onClick={() => removeMany([], [], [s.id])} title="Delete the drawing (Del)" aria-label="Delete the drawing" className="cursor-pointer rounded p-1 text-bad hover:bg-panel2">
          <Trash2 size={14} />
        </button>
      </NodeToolbar>
      {image && data.pic && <img src={data.pic} alt={s.text ?? ''} draggable={false} className={cx('absolute inset-0 h-full w-full', selected && 'ring-2 ring-accent')} style={{ opacity: s.fill ? 0.35 : 1, pointerEvents: data.locked || s.lock ? 'none' : 'auto', cursor: 'move' }} data-testid="canvas-picture" />}
      {!image && <svg width={w} height={h} className="overflow-visible" style={{ display: 'block' }} data-testid={`shape-${s.kind}`}>
        {shape(style)}
        {shape(hit)}
      </svg>}
      {s.text && (
        <div
          className={cx('absolute max-w-full truncate rounded bg-panel/80 px-1.5 text-[13px] font-semibold', line ? '-translate-x-1/2 -translate-y-1/2' : s.kind === 'ellipse' ? '-translate-x-1/2' : '')}
          style={{ color: s.color, pointerEvents: data.locked ? 'none' : 'auto', cursor: 'move', ...(line ? { left: '50%', top: '50%' } : s.kind === 'ellipse' ? { left: '50%', top: 10 } : { left: 10, top: 8 }) }}
          title="Drag to move, click to change"
        >
          {s.text}
        </div>
      )}
    </>
  );
});
