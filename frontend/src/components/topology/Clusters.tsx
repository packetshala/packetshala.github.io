// A cluster on the canvas: closed = one cloud, open = a frame around its devices.
import { memo, useEffect, useState } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Minimize2, Ungroup } from 'lucide-react';
import { useSim } from '../../lib/store';
import { openCluster } from '../../engine/clusters';
import type { Cluster } from '../../engine/types';
import { cx } from '../ui';

export type ClusterNode = Node<{ cluster: Cluster; count: number; locked?: boolean }, 'cluster'>;

function Name({ c, locked }: { c: Cluster; locked?: boolean }) {
  const [v, setV] = useState<string | null>(null);
  useEffect(() => setV(null), [c.name]);
  const done = () => {
    const n = v?.trim().slice(0, 40);
    if (n && n !== c.name) {
      useSim.getState().snapshot();
      useSim.getState().mutate((t) => void (t.clusters!.find((x) => x.id === c.id)!.name = n));
    }
    setV(null);
  };
  if (v !== null)
    return (
      <input
        autoFocus
        value={v}
        aria-label="Name of the cluster"
        className="nodrag w-28 rounded border border-accent bg-panel px-1 text-center text-[12px] font-semibold text-fg outline-none"
        onChange={(e) => setV(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') done();
          if (e.key === 'Escape') setV(null);
        }}
      />
    );
  return (
    <span
      className="max-w-[160px] truncate text-[12px] font-semibold text-fg"
      title="Double-click to rename"
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!locked) setV(c.name);
      }}
    >
      {c.name}
    </span>
  );
}

export const ClusterNodeView = memo(function ClusterNodeView({ data, selected, width, height }: NodeProps<ClusterNode>) {
  const c = data.cluster;
  const mutate = useSim((s) => s.mutate);
  const snapshot = useSim((s) => s.snapshot);
  const open = (o: boolean) => {
    snapshot();
    mutate((t) => openCluster(t, t.clusters!.find((x) => x.id === c.id)!, o));
  };
  if (c.open)
    return (
      <div className="rounded-xl border-2 border-dashed border-accent/60 bg-accent/5" style={{ width, height }} data-testid="cluster-open">
        <div className="pointer-events-auto absolute -top-3 left-3 flex items-center gap-1 rounded border border-accent/60 bg-panel px-1.5">
          <Name c={c} locked={data.locked || c.remote} />
          <button className="nodrag cursor-pointer rounded p-0.5 text-muted hover:text-fg" onClick={() => open(false)} title="Close the cluster: draw it as one cloud" aria-label={`Close ${c.name}`}>
            <Minimize2 size={13} />
          </button>
          {!data.locked && !c.remote && (
            <button
              className="nodrag cursor-pointer rounded p-0.5 text-muted hover:text-fg"
              onClick={() => {
                snapshot();
                mutate((t) => {
                  t.clusters = t.clusters!.filter((x) => x.id !== c.id);
                  if (!t.clusters.length) delete t.clusters;
                });
              }}
              title="Take the cluster apart (the devices stay)"
              aria-label={`Ungroup ${c.name}`}
            >
              <Ungroup size={13} />
            </button>
          )}
        </div>
      </div>
    );
  return (
    <div className="relative flex w-[110px] flex-col items-center" onDoubleClick={() => open(true)} title={`${c.name}: ${data.count} devices. Double-click to open.`} data-testid="cluster">
      <div className={cx('rounded-lg p-1', selected ? 'bg-accent/15 ring-2 ring-accent' : 'hover:bg-panel2')}>
        <svg viewBox="0 0 48 48" width={46} height={46} aria-hidden>
          <path d="M13 38a9 9 0 0 1-1.4-17.9A12.5 12.5 0 0 1 35.6 17 9.6 9.6 0 0 1 36 38z" fill="#7b5bd6" />
          <text x="24" y="33" textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff">
            {data.count}
          </text>
        </svg>
      </div>
      <div className="mt-0.5 rounded bg-panel px-1 leading-tight">
        <Name c={c} locked={data.locked || c.remote} />
      </div>
      <Handle type="source" position={Position.Top} id="c" className="!h-full !w-full !translate-x-0 !translate-y-0 !rounded-none !border-0 !bg-transparent !opacity-0" style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }} />
    </div>
  );
});
