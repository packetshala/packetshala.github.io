// Traffic generator of a PC or server: data that runs all the time. It fills lines, so that
// queues, policers and shaping have something to do; the result of every flow is shown live.
import { useState } from 'react';
import { Activity, Plus, Trash2 } from 'lucide-react';
import { useSim } from '../../lib/store';
import { isHostType } from '../../engine/devices';
import { isIp } from '../../engine/ip';
import { isIp6 } from '../../engine/ip6';
import { loadsOf, type FlowLoad } from '../../engine/load';
import { DSCP } from '../../engine/own';
import type { Device, TrafficFlow } from '../../engine/types';
import { Badge, Button, Callout, Field, Input, Select, Toggle } from '../ui';

interface Kind {
  id: string;
  label: string;
  proto: 'tcp' | 'udp';
  dport: number;
  dscp: number;
  kbps: number;
  size: number;
  what: string;
}
export const KINDS: Kind[] = [
  { id: 'voice', label: 'Voice call', proto: 'udp', dport: 16384, dscp: 46, kbps: 80, size: 200, what: 'One phone call (G.711): 80 kbit/s in small packets. It needs less than 1 % loss and less than 150 ms.' },
  { id: 'video', label: 'Video call', proto: 'udp', dport: 5004, dscp: 34, kbps: 1500, size: 1200, what: 'A video call: about 1.5 Mbit/s.' },
  { id: 'web', label: 'Web download', proto: 'tcp', dport: 80, dscp: 0, kbps: 1_000_000, size: 1500, what: 'TCP takes all that is free and slows down when the line is full. The other side needs a web server.' },
  { id: 'file', label: 'File copy (FTP)', proto: 'tcp', dport: 21, dscp: 10, kbps: 1_000_000, size: 1500, what: 'A big file with FTP. The other side needs an FTP server.' },
  { id: 'flood', label: 'UDP flood', proto: 'udp', dport: 9000, dscp: 0, kbps: 5000, size: 1000, what: 'UDP does not slow down: what does not fit is lost.' },
  { id: 'own', label: 'Own values', proto: 'udp', dport: 5000, dscp: 0, kbps: 1000, size: 1000, what: 'Choose protocol, port, mark, rate and packet size yourself.' },
];
export const rateText = (kbps: number) => (kbps >= 999_999 ? 'as fast as possible' : kbps >= 1000 ? `${(kbps / 1000).toFixed(kbps >= 10_000 ? 0 : 2).replace(/\.?0+$/, '')} Mbit/s` : `${Math.round(kbps)} kbit/s`);
const voiceLike = (f: TrafficFlow) => f.proto === 'udp' && f.dscp === 46;
/** how a call would sound */
export function voiceQuality(r: FlowLoad): { tone: 'ok' | 'warn' | 'bad'; text: string } {
  if (!r.ok) return { tone: 'bad', text: 'No voice' };
  if (r.loss < 0.01 && r.delay < 150 && r.jitter < 30) return { tone: 'ok', text: 'Good voice' };
  if (r.loss < 0.05 && r.delay < 300) return { tone: 'warn', text: 'Voice is hard to understand' };
  return { tone: 'bad', text: 'Words are missing' };
}

export function TrafficTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  useSim((s) => s.version);
  const [kind, setKind] = useState('flood');
  const [own, setOwn] = useState<Partial<Kind>>({});
  const [to, setTo] = useState('');
  const [err, setErr] = useState('');
  const k = { ...KINDS.find((x) => x.id === kind)!, ...own };
  const mine = (topo.traffic ?? []).filter((f) => f.from === dev.id);
  const loads = loadsOf(topo);
  const others = Object.values(topo.devices).filter((d) => d.id !== dev.id && (isHostType(d.type) || d.ios) && d.interfaces.some((i) => i.ip));
  const set = (id: string, p: Partial<TrafficFlow> | null) =>
    mutate((t) => {
      t.traffic = p ? (t.traffic ?? []).map((f) => (f.id === id ? { ...f, ...p } : f)) : (t.traffic ?? []).filter((f) => f.id !== id);
      if (!t.traffic.length) delete t.traffic;
    });
  const add = () => {
    const dst = to.trim();
    if (!isIp(dst) && !isIp6(dst)) return setErr('Write the IP address of the other device, for example 192.168.2.10.');
    if (!(k.kbps > 0) || !(k.dport > 0 && k.dport < 65536) || !(k.size >= 64 && k.size <= 1500)) return setErr('Check the values: port 1 to 65535, size 64 to 1500 bytes, rate more than 0.');
    setErr('');
    mutate((t) => {
      t.counter++;
      t.traffic = [...(t.traffic ?? []), { id: `t${t.counter}`, from: dev.id, to: dst, name: KINDS.find((x) => x.id === kind)!.label, proto: k.proto, dport: Number(k.dport), dscp: Number(k.dscp) || undefined, kbps: Number(k.kbps), size: Number(k.size), on: true }];
    });
  };
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted">
        <Activity size={15} className="mr-1.5 inline align-[-2px]" aria-hidden />
        {dev.name} sends this data all the time. With it you can fill a line and see what queues, <code>police</code> or <code>shape</code> change. The canvas shows how full every cable is.
      </p>
      <div className="grid gap-3 rounded-md border border-line p-3 sm:grid-cols-2">
        <Field label="What to send" hint={k.what}>
          <Select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setOwn({});
            }}
          >
            {KINDS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="To (IP address)">
          <Input list={`dst-${dev.id}`} value={to} onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="192.168.2.10" />
          <datalist id={`dst-${dev.id}`}>
            {others.flatMap((d) => d.interfaces.filter((i) => i.ip).map((i) => <option key={d.id + i.name} value={i.ip} label={`${d.name} ${isHostType(d.type) ? '' : i.name}`} />))}
          </datalist>
        </Field>
        {kind === 'own' && (
          <>
            <Field label="Protocol">
              <Select value={k.proto} onChange={(e) => setOwn({ ...own, proto: e.target.value as 'tcp' })}>
                <option value="udp">UDP</option>
                <option value="tcp">TCP</option>
              </Select>
            </Field>
            <Field label="Destination port">
              <Input type="number" min={1} max={65535} value={k.dport} onChange={(e) => setOwn({ ...own, dport: num(e.target.value) })} />
            </Field>
            <Field label="Packet size (bytes)">
              <Input type="number" min={64} max={1500} value={k.size} onChange={(e) => setOwn({ ...own, size: num(e.target.value) })} />
            </Field>
          </>
        )}
        <Field label="Mark (DSCP)">
          <Select value={k.dscp} onChange={(e) => setOwn({ ...own, dscp: Number(e.target.value) })}>
            {DSCP.map(([v, t]) => (
              <option key={v} value={v}>
                {v} · {t}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={k.proto === 'tcp' ? 'At most (kbit/s)' : 'Rate (kbit/s)'}>
          <Input type="number" min={1} value={k.kbps} onChange={(e) => setOwn({ ...own, kbps: num(e.target.value) })} />
        </Field>
        <div className="flex items-end">
          <Button variant="primary" onClick={add}>
            <Plus size={15} /> Start
          </Button>
        </div>
        {err && <p className="text-bad sm:col-span-2">{err}</p>}
      </div>
      {!mine.length && <Callout>Nothing is sent now. Choose a kind of traffic, write the address of another device and press Start.</Callout>}
      <ul className="space-y-2" data-testid="traffic-list">
        {mine.map((f) => {
          const r = loads.flows.get(f.id);
          const q = r && voiceLike(f) ? voiceQuality(r) : undefined;
          return (
            <li key={f.id} className="rounded-md border border-line p-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="font-semibold">{f.name}</span>
                <span className="font-mono text-xs text-muted">
                  {f.proto.toUpperCase()} {f.dport} → {f.to} · DSCP {f.dscp ?? 0} · {rateText(f.kbps)}
                </span>
                <span className="ml-auto flex items-center gap-2">
                  <Toggle checked={!!f.on} onChange={(v) => set(f.id, { on: v })} label={f.on ? 'Runs' : 'Stopped'} />
                  <Button size="sm" variant="ghost" aria-label={`Delete ${f.name} to ${f.to}`} title="Delete" onClick={() => set(f.id, null)}>
                    <Trash2 size={14} />
                  </Button>
                </span>
              </div>
              {f.on && r && (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  {r.ok ? (
                    <>
                      <Badge tone={f.proto === 'udp' ? (r.loss < 0.01 ? 'ok' : r.loss < 0.05 ? 'warn' : 'bad') : 'accent'}>arrives: {rateText(Math.min(r.got, 999_998))}</Badge>
                      {f.proto === 'udp' && <span>loss {r.loss < 0.0005 ? '0' : (r.loss * 100).toFixed(1)} %</span>}
                      <span>delay {r.delay < 1 ? 'under 1' : Math.round(r.delay)} ms</span>
                      <span>jitter {r.jitter < 1 ? 'under 1' : Math.round(r.jitter)} ms</span>
                      {q && <Badge tone={q.tone}>{q.text}</Badge>}
                      {r.where && (r.loss > 0.001 || f.proto === 'tcp') && <span className="text-muted">{f.proto === 'tcp' ? 'The narrow place' : 'Most is lost'}: {r.where}</span>}
                    </>
                  ) : (
                    <span className="text-bad">{f.proto === 'tcp' ? 'No connection' : 'Nothing arrives'}: {r.why}</span>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
