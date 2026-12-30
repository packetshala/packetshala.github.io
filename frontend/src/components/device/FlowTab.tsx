// NetFlow collector of a PC or server: the finished flows that routers send, added up by talkers,
// programs or addresses.
import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useSim } from '../../lib/store';
import { FLOW_PORT, kindOf, type FlowRecord } from '../../engine/netflow';
import type { Device } from '../../engine/types';
import { Button, Callout, Field, Input, Select } from '../ui';

const BY = {
  talk: { label: 'Who talks to whom', key: (f: FlowRecord) => `${f.src} → ${f.dst}` },
  app: { label: 'Kind of traffic', key: (f: FlowRecord) => kindOf(f).replace('TCP-WWW', 'Web (TCP 80, 443)').replace('-other', ', other ports').replace('-', ' ') },
  src: { label: 'Senders', key: (f: FlowRecord) => f.src },
  dst: { label: 'Receivers', key: (f: FlowRecord) => f.dst },
} as const;
const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} kB` : `${Math.round(n)} B`);

export function FlowTab({ dev }: { dev: Device }) {
  const mutate = useSim((s) => s.mutate);
  useSim((s) => s.version);
  const [by, setBy] = useState<keyof typeof BY>('talk');
  const [router, setRouter] = useState('');
  const all = dev.runtime.netflow ?? [];
  const list = all.filter((f) => !router || f.dev === router);
  const sums = new Map<string, { bytes: number; pkts: number; flows: number }>();
  for (const f of list) {
    const k = BY[by].key(f);
    const s = sums.get(k) ?? { bytes: 0, pkts: 0, flows: 0 };
    sums.set(k, { bytes: s.bytes + f.bytes, pkts: s.pkts + f.pkts, flows: s.flows + 1 });
  }
  const rows = [...sums].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 15);
  const max = Math.max(1, ...rows.map(([, s]) => s.bytes));
  const ip = dev.interfaces.find((i) => i.ip)?.ip ?? 'A.B.C.D';
  const port = dev.host?.flowPort ?? FLOW_PORT;
  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-3 rounded-md border border-line p-3 sm:grid-cols-3">
        <Field label="Listens on UDP port">
          <Input
            type="number"
            min={1024}
            max={65535}
            value={port}
            onChange={(e) =>
              mutate((t) => {
                const n = Math.floor(Number(e.target.value));
                const h = t.devices[dev.id].host;
                if (h) h.flowPort = n > 0 && n < 65536 && n !== FLOW_PORT ? n : undefined;
              })
            }
          />
        </Field>
        <Field label="Add up by">
          <Select value={by} onChange={(e) => setBy(e.target.value as 'talk')}>
            {Object.entries(BY).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Router">
          <Select value={router} onChange={(e) => setRouter(e.target.value)}>
            <option value="">all</option>
            {[...new Set(all.map((f) => f.dev))].map((d) => (
              <option key={d}>{d}</option>
            ))}
          </Select>
        </Field>
      </div>
      {!all.length ? (
        <Callout title="No flows yet">
          <p>On the router:</p>
          <pre className="my-1.5 overflow-x-auto font-mono text-xs">{`interface GigabitEthernet0/0\n ip flow ingress\nip flow-export destination ${ip} ${port}\nip flow-export version 5`}</pre>
          <p>A flow is sent when it is finished: 15 seconds after its last packet. Use Fast forward if you do not want to wait.</p>
        </Callout>
      ) : (
        <>
          <div data-testid="flow-bars">
            <h3 className="mb-1.5 font-semibold">
              {BY[by].label} <span className="font-normal text-muted">by amount of data, {list.length} flows</span>
            </h3>
            <ul className="space-y-1.5">
              {rows.map(([k, s]) => (
                <li key={k} title={`${size(s.bytes)}, ${Math.round(s.pkts)} packets, ${s.flows} flows`}>
                  <div className="flex justify-between gap-3 text-xs">
                    <span className="truncate font-mono">{k}</span>
                    <span className="shrink-0 text-muted">
                      {size(s.bytes)} · {Math.round(s.pkts)} packets
                    </span>
                  </div>
                  <div className="mt-0.5 h-2 rounded-r bg-accent" style={{ width: `${Math.max(1, (s.bytes / max) * 100)}%` }} />
                </li>
              ))}
            </ul>
          </div>
          <details className="rounded-md border border-line">
            <summary className="cursor-pointer px-3 py-2">All flows</summary>
            <div className="max-h-[280px] overflow-auto border-t border-line">
              <table className="w-full text-xs whitespace-nowrap">
                <thead className="sticky top-0 bg-panel2 text-left text-muted">
                  <tr>
                    {['Router', 'In', 'Source', 'Out', 'Destination', 'Protocol', 'Port', 'Packets', 'Bytes'].map((h) => (
                      <th key={h} className="px-2 py-1 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {[...list].reverse().map((f, n) => (
                    <tr key={n} className="border-t border-line">
                      <td className="px-2 py-1">{f.dev}</td>
                      <td className="px-2 py-1">{f.inIf.replace('GigabitEthernet', 'Gi').replace('FastEthernet', 'Fa').replace('Serial', 'Se')}</td>
                      <td className="px-2 py-1">{f.src}</td>
                      <td className="px-2 py-1">{f.outIf.replace('GigabitEthernet', 'Gi').replace('FastEthernet', 'Fa').replace('Serial', 'Se')}</td>
                      <td className="px-2 py-1">{f.dst}</td>
                      <td className="px-2 py-1">{{ 1: 'ICMP', 6: 'TCP', 17: 'UDP', 47: 'GRE' }[f.proto] ?? f.proto}</td>
                      <td className="px-2 py-1">{f.proto === 1 ? '-' : f.dport}</td>
                      <td className="px-2 py-1">{Math.round(f.pkts)}</td>
                      <td className="px-2 py-1">{Math.round(f.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <Button size="sm" onClick={() => mutate((t) => void delete t.devices[dev.id].runtime.netflow)}>
            <Trash2 size={13} /> Clear
          </Button>
        </>
      )}
    </div>
  );
}
