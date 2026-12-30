// Packet capture of a PC (like Wireshark, but for the simulated network): every frame that the
// network card gets, sends, or receives as a SPAN copy from a switch.
import { useState } from 'react';
import { Circle, Square, Trash2 } from 'lucide-react';
import { useSim } from '../../lib/store';
import { getState } from '../../engine/compute';
import { fmtAge } from '../../engine/time';
import { headersOf } from '../../engine/headers';
import { sniffHint, type Captured } from '../../engine/sniff';
import type { Device } from '../../engine/types';
import { PduInspector } from '../topology/PduInspector';
import { Badge, Button, Callout, cx, Input } from '../ui';

const from = (c: Captured) => c.step.srcIp ?? c.step.srcMac ?? '-';
const to = (c: Captured) => c.step.dstIp ?? c.step.dstMac ?? '-';
const proto = (c: Captured) => c.step.msg?.proto ?? c.step.l2proto ?? c.step.proto ?? '-';
const info = (c: Captured) => `${c.step.msg?.title ?? c.step.proto ?? ''}${c.step.msg?.note ? `: ${c.step.msg.note}` : ''}${c.step.tag ? ` [VLAN ${c.step.tag}]` : ''}`;
/** does a line fit to the words of the filter? "arp", "10.0.0.1 icmp", "port 80" */
export function fits(c: Captured, filter: string): boolean {
  const text = [from(c), to(c), c.step.srcMac, c.step.dstMac, proto(c), info(c), c.step.l4, c.step.sport && `port ${c.step.sport}`, c.step.dport && `port ${c.step.dport}`].join(' ').toLowerCase();
  const words = filter.toLowerCase().match(/port \d+|\S+/g) ?? [];
  return words.every((w) => (w.startsWith('port ') ? new RegExp(`${w}(\\s|$)`).test(text) : text.includes(w)));
}

export function SnifferTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  useSim((s) => s.version);
  const [filter, setFilter] = useState('');
  const [no, setNo] = useState<number | null>(null);
  const [bits, setBits] = useState(false);
  const on = !!dev.runtime.sniff;
  const all = dev.runtime.cap ?? [];
  const list = all.filter((c) => !filter || fits(c, filter));
  const open = list.find((c) => c.no === no);
  const first = all[0]?.no ?? 1;
  const hint = sniffHint(topo, getState(topo), dev);
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={on ? 'danger' : 'primary'}
          onClick={() =>
            mutate((t) => {
              const r = t.devices[dev.id].runtime;
              if (r.sniff) delete r.sniff;
              else r.sniff = true;
            })
          }
        >
          {on ? <Square size={13} /> : <Circle size={13} fill="currentColor" />} {on ? 'Stop' : 'Start capture'}
        </Button>
        <div className="w-56">
          <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter: arp, 10.0.0.1, port 80" aria-label="Filter" />
        </div>
        <Button
          size="sm"
          disabled={!all.length}
          onClick={() => {
            setNo(null);
            mutate((t) => void delete t.devices[dev.id].runtime.cap);
          }}
        >
          <Trash2 size={13} /> Clear
        </Button>
        <span className="text-xs text-muted" aria-live="polite">
          {all.length ? `${list.length === all.length ? all.length : `${list.length} of ${all.length}`} frame${all.length === 1 ? '' : 's'}${all.length === 500 ? ' (the last 500 are kept)' : ''}` : on ? 'Listening ...' : 'Stopped'}
        </span>
      </div>
      {hint && <Callout>{hint}</Callout>}
      {!!list.length && (
        <div className="max-h-[300px] overflow-auto rounded-md border border-line" data-testid="capture">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="sticky top-0 bg-panel2 text-left text-muted">
              <tr>
                {['No.', 'Time', 'Source', 'Destination', 'Protocol', 'Info'].map((h) => (
                  <th key={h} className="px-2 py-1 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.no} onClick={() => setNo(c.no === no ? null : c.no)} aria-selected={c.no === no} className={cx('cursor-pointer border-t border-line font-mono', c.no === no ? 'bg-accent/20' : 'hover:bg-panel2/60')}>
                  <td className="px-2 py-1 text-muted">
                    <button className="cursor-pointer" aria-label={`Frame ${c.no - first + 1}`}>
                      {c.no - first + 1}
                    </button>
                  </td>
                  <td className="px-2 py-1 text-muted">{fmtAge(c.t)}</td>
                  <td className="px-2 py-1">{from(c)}</td>
                  <td className="px-2 py-1">{to(c)}</td>
                  <td className="px-2 py-1">{proto(c)}</td>
                  <td className="px-2 py-1">{info(c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <div className="rounded-md border border-line p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">
              Frame {open.no - first + 1}: {open.step.msg?.title ?? open.step.proto}
            </h3>
            <Badge tone={open.dir === 'copy' ? 'accent' : 'default'}>{open.dir === 'copy' ? `SPAN copy (${open.span})` : open.dir === 'out' ? 'sent by this PC' : 'received'}</Badge>
            <span className="ml-auto flex gap-1">
              <Button size="sm" variant={bits ? 'default' : 'primary'} onClick={() => setBits(false)}>
                Layers
              </Button>
              <Button size="sm" variant={bits ? 'primary' : 'default'} onClick={() => setBits(true)}>
                Headers
              </Button>
            </span>
          </div>
          {bits ? (
            <div className="space-y-2">
              {headersOf(open.step).map((h) => (
                <div key={h.title}>
                  <h4 className="mb-1 text-xs font-semibold text-muted">{h.title}</h4>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono text-xs">
                    {h.fields.map((f, n) => (
                      <div key={n} className="contents">
                        <dt className="text-muted">{f.label}</dt>
                        <dd className="break-all">{f.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          ) : (
            <PduInspector s={open.step} changes={{}} names={(id) => topo.devices[id]?.name ?? id} />
          )}
        </div>
      )}
      {on && !all.length && <p className="text-muted">Now send something: a ping, a web page, or just wait. The clock at the bottom must run (or use the Packet flow).</p>}
    </div>
  );
}
