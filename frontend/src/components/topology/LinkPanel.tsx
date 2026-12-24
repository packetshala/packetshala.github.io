// Panel for the selected cable: what it connects, what both ends negotiated, and the
// physical details (length and a fault to practise troubleshooting with).
import { Trash2 } from 'lucide-react';
import { useSim } from '../../lib/store';
import { getState } from '../../engine/compute';
import { key } from '../../engine/l2';
import { CABLE_CHOICES, isCopperCable, isFiberCable } from '../../engine/cables';
import type { CableFault, Link } from '../../engine/types';
import { Button, Input, Select } from '../ui';

const FAULTS: Record<'copper' | 'fiber', [CableFault | '', string][]> = {
  copper: [
    ['', 'No fault'],
    ['broken', 'Broken (wire cut)'],
    ['miswired', 'Wrong pinout'],
    ['damaged', 'Damaged (errors)'],
  ],
  fiber: [
    ['', 'No fault'],
    ['broken', 'Broken fibre'],
    ['dirty', 'Dirty connector'],
    ['damaged', 'Damaged (weak light)'],
  ],
};

export function LinkPanel({ link }: { link: Link }) {
  const topo = useSim((s) => s.topo);
  const mission = useSim((s) => s.mission);
  const mutate = useSim((s) => s.mutate);
  const removeLink = useSim((s) => s.removeLink);
  useSim((s) => s.version);
  const st = getState(topo);
  const kind = isCopperCable(link.cable) ? 'copper' : isFiberCable(link.cable) ? 'fiber' : null;
  const pa = st.phy.get(key(link.a.device, link.a.iface));
  const pb = st.phy.get(key(link.b.device, link.b.iface));
  const why = st.up.get(key(link.a.device, link.a.iface))?.why ?? st.up.get(key(link.b.device, link.b.iface))?.why;
  const edit = (p: Partial<Link>) =>
    mutate((t) => {
      const l = t.links.find((x) => x.id === link.id);
      if (l) Object.assign(l, p);
    });
  // in a lab, ticket or exam the fault is the answer: do not show it here, "show interfaces" finds it
  const secret = !!mission;
  const end = (d: string, i: string) => `${topo.devices[d]?.name} ${i}${link.dce === d ? ' (DCE)' : ''}`;
  const dup = (p?: { speed: number; duplex: string }) => (p ? `${p.speed} Mb/s ${p.duplex}` : '');
  return (
    <div className="absolute bottom-3 left-1/2 flex max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-line bg-panel px-3 py-1.5 text-sm shadow">
      <span>
        {end(link.a.device, link.a.iface)} ↔ {end(link.b.device, link.b.iface)} <span className="text-muted">({CABLE_CHOICES.find((c) => c.id === link.cable)?.label ?? link.cable})</span>
      </span>
      {pa && pb && (
        <span className={pa.issue ? 'text-warn' : 'text-muted'} title={pa.note ?? 'Speed and duplex in use on both ends'}>
          {dup(pa) === dup(pb) ? dup(pa) : `${dup(pa)} ↔ ${dup(pb)}`}
          {pa.issue && !secret ? ` · ${pa.issue === 'duplex' ? 'duplex mismatch' : 'cable errors'}` : ''}
        </span>
      )}
      {!pa && why && !secret && <span className="max-w-[340px] text-xs text-bad">{why}</span>}
      {kind && !secret && (
        <>
          <label className="flex items-center gap-1 text-xs text-muted" title={kind === 'copper' ? 'Copper Ethernet works up to 100 m' : 'Multimode fibre works up to 550 m, single-mode up to 10 km'}>
            Length
            <Input type="number" min={1} className="h-7 w-[74px] px-1.5" value={link.len ?? (kind === 'copper' ? 1 : 10)} onChange={(e) => edit({ len: Math.max(1, Math.min(200000, Number(e.target.value) || 1)) })} />m
          </label>
          <label className="flex items-center gap-1 text-xs text-muted" title="A fault to practise troubleshooting: look at it with show interfaces, TDR and show interfaces transceiver">
            Cable
            <Select className="h-7 py-0" value={link.fault ?? ''} onChange={(e) => edit({ fault: (e.target.value || undefined) as CableFault | undefined })}>
              {FAULTS[kind].map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </Select>
          </label>
        </>
      )}
      {secret && kind && (
        <Button size="sm" onClick={() => edit({ len: undefined, fault: undefined })} title="Put in a new, short, tested cable">
          Replace with a new cable
        </Button>
      )}
      <Button size="sm" variant="danger" onClick={() => removeLink(link.id)}>
        <Trash2 size={13} /> Remove cable
      </Button>
    </div>
  );
}
