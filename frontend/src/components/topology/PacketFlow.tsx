import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, X, Zap } from 'lucide-react';
import { useSim } from '../../lib/store';
import { ping, traceroute, appRequest } from '../../engine/sim';
import { dnsResolve, httpGet } from '../../engine/services';
import { isIp } from '../../engine/ip';
import { isHostType, isIosDevice } from '../../engine/devices';
import type { SimStep } from '../../engine/types';
import { Badge, Button, Input, Select, cx } from '../ui';
import { PduInspector } from './PduInspector';
import { isIp6 } from '../../engine/ip6';
import { ping6, traceroute6 } from '../../engine/sim6';

const KIND_LABEL: Record<SimStep['kind'], string> = {
  l2: 'L2 switch',
  l3: 'L3 route',
  arp: 'ARP',
  ndp: 'NDP (IPv6)',
  nat: 'NAT',
  acl: 'ACL',
  fw: 'Firewall',
  vpn: 'VPN tunnel',
  deliver: 'Delivered',
  drop: 'DROP',
  info: 'Info',
};

/** Packet flow / simulation panel: run a test and step through what happened */
export function PacketFlow({ onClose }: { onClose: () => void }) {
  const topo = useSim((s) => s.topo);
  useSim((s) => s.version);
  const sim = useSim((s) => s.sim);
  const step = useSim((s) => s.simStep);
  const setStep = useSim((s) => s.setSimStep);
  const setSim = useSim((s) => s.setSim);
  const touch = useSim((s) => s.touch);
  const [playing, setPlaying] = useState(false);
  const devs = Object.values(topo.devices).filter((d) => isHostType(d.type) || isIosDevice(d) || d.type === 'wrouter');
  const [src, setSrc] = useState('');
  const [dst, setDst] = useState('');
  const [proto, setProto] = useState<'ping' | 'trace' | 'http' | 'dns' | 'ssh' | 'telnet'>('ping');

  useEffect(() => {
    if (!playing || !sim) return;
    if (step >= sim.steps.length - 1) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setStep(step + 1), 900);
    return () => clearTimeout(t);
  }, [playing, step, sim, setStep]);

  const run = () => {
    const s = topo.devices[src];
    if (!s || !dst.trim()) return;
    let target = dst.trim();
    const byName = Object.values(topo.devices).find((d) => d.name.toLowerCase() === target.toLowerCase());
    if (byName && !isIp(target)) {
      const ip = byName.interfaces.find((i) => i.ip)?.ip || (byName.type === 'wrouter' ? byName.wrouter?.lanIp : undefined);
      if (ip) target = ip;
    }
    if (isIp6(target) && (proto === 'ping' || proto === 'trace')) {
      if (proto === 'ping') {
        const r = ping6(topo, s.id, target, 4);
        setSim({ title: `ping ${r.dstIp} (IPv6) from ${s.name}: ${r.ok ? `success (${r.results.filter((x) => x === '!').length}/${r.results.length})` : 'FAILED'}${r.reason ? ' - ' + r.reason : ''}`, steps: r.steps, ok: r.ok });
      } else {
        const r = traceroute6(topo, s.id, target);
        setSim({ title: `traceroute ${target} (IPv6) from ${s.name}: ${r.reached ? 'reached' : 'not reached'} (${r.hops.length} hops)`, steps: r.steps, ok: r.reached });
      }
    } else if (proto === 'ping') {
      const r = ping(topo, s.id, target, 4);
      setSim({ title: `ping ${target} from ${s.name}: ${r.ok ? `success (${r.results.filter((x) => x === '!').length}/${r.results.length})` : 'FAILED'}${r.reason ? ' - ' + r.reason : ''}`, steps: r.steps, ok: r.ok });
    } else if (proto === 'trace') {
      const r = traceroute(topo, s.id, target);
      setSim({ title: `traceroute ${target} from ${s.name}: ${r.reached ? 'reached' : 'not reached'} (${r.hops.length} hops)`, steps: r.steps, ok: r.reached });
    } else if (proto === 'http') {
      const r = httpGet(topo, s.id, /^https?:/.test(target) ? target : `http://${target}`);
      setSim({ title: `HTTP GET ${target} from ${s.name}: ${r.ok ? 'page loaded' : r.reason}`, steps: r.steps, ok: r.ok });
    } else if (proto === 'dns') {
      const r = dnsResolve(topo, s.id, target);
      setSim({ title: `DNS lookup ${target} from ${s.name}: ${r.ok ? r.ip : r.reason}`, steps: r.steps, ok: r.ok });
    } else {
      const port = proto === 'ssh' ? 22 : 23;
      const r = appRequest(topo, s.id, target, 'tcp', port, proto.toUpperCase());
      setSim({ title: `${proto.toUpperCase()} (TCP ${port}) ${target} from ${s.name}: ${r.ok ? 'port open' : r.reason}`, steps: r.steps, ok: r.ok });
    }
    touch();
  };

  const cur = sim?.steps[step];
  return (
    <div className="flex h-full min-h-0 flex-col text-sm">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <h3 className="flex items-center gap-1.5 font-semibold">
          <Zap size={15} className="text-accent" /> Packet flow
        </h3>
        <Button size="sm" variant="ghost" onClick={onClose} aria-label="Close packet flow">
          <X size={16} />
        </Button>
      </div>
      <div className="space-y-2 border-b border-line p-3">
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Select value={src} onChange={(e) => setSrc(e.target.value)} aria-label="Source device">
            <option value="">Source device…</option>
            {devs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
          <Select value={proto} onChange={(e) => setProto(e.target.value as typeof proto)} aria-label="Test type">
            <option value="ping">Ping (ICMP)</option>
            <option value="trace">Traceroute</option>
            <option value="http">HTTP</option>
            <option value="dns">DNS lookup</option>
            <option value="ssh">SSH (TCP 22)</option>
            <option value="telnet">Telnet (TCP 23)</option>
          </Select>
        </div>
        <div className="flex gap-2">
          <Input value={dst} onChange={(e) => setDst(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()} placeholder="Destination IPv4/IPv6, device name or URL" list="pf-devs" />
          <Button variant="primary" onClick={run} disabled={!src || !dst}>
            Run
          </Button>
          <datalist id="pf-devs">
            {Object.values(topo.devices).map((d) => (
              <option key={d.id} value={d.name} />
            ))}
          </datalist>
        </div>
        <p className="text-[11px] text-muted">Pings and tests from any terminal also appear here.</p>
      </div>
      {!sim ? (
        <div className="p-4 text-muted">Run a test to see each hop: source/destination IP and MAC, protocol, VLAN tag, NAT, ACL and firewall decisions, and the exact reason when a packet is dropped.</div>
      ) : (
        <>
          <div className="border-b border-line p-3">
            <div className={cx('mb-2 font-medium', sim.ok ? 'text-ok' : 'text-bad')}>{sim.ok ? '✔ ' : '✖ '}{sim.title}</div>
            <div className="flex items-center gap-1">
              <Button size="sm" onClick={() => setStep(Math.max(0, step - 1))} disabled={step === 0} aria-label="Previous step">
                <ChevronLeft size={14} />
              </Button>
              <Button size="sm" onClick={() => (step >= sim.steps.length - 1 && setStep(0), setPlaying(!playing))} aria-label={playing ? 'Pause' : 'Play'}>
                {playing ? <Pause size={14} /> : <Play size={14} />}
              </Button>
              <Button size="sm" onClick={() => setStep(Math.min(sim.steps.length - 1, step + 1))} disabled={step >= sim.steps.length - 1} aria-label="Next step">
                <ChevronRight size={14} />
              </Button>
              <span className="ml-2 text-xs text-muted">
                Step {sim.steps.length ? step + 1 : 0} / {sim.steps.length}
              </span>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSim(null)}>
                Clear
              </Button>
            </div>
            {cur && (
              <div className="mt-2 rounded-md border border-line bg-panel2 p-2 text-xs">
                <div className="mb-1 font-semibold">
                  {cur.deviceName} <Badge tone={cur.status === 'drop' ? 'bad' : cur.kind === 'deliver' ? 'ok' : 'default'}>{KIND_LABEL[cur.kind]}</Badge>
                </div>
                <div>{cur.text}</div>
                <div className={cx('mt-1 grid gap-x-3 font-mono text-[11px] text-muted', cur.v6 ? 'grid-cols-1 break-all' : 'grid-cols-2')}>
                  {cur.srcIp && <span>Src IP: {cur.srcIp}</span>}
                  {cur.dstIp && <span>Dst IP: {cur.dstIp}</span>}
                  {cur.srcMac && <span>Src MAC: {cur.srcMac}</span>}
                  {cur.dstMac && <span>Dst MAC: {cur.dstMac}</span>}
                  {cur.proto && <span>Protocol: {cur.proto}</span>}
                  {cur.vlan !== undefined && <span>VLAN: {cur.vlan}</span>}
                  {cur.inIface && <span>In: {cur.inIface}</span>}
                  {cur.outIface && <span>Out: {cur.outIface}</span>}
                </div>
                <PduInspector s={cur} />
              </div>
            )}
          </div>
          <ol className="min-h-0 flex-1 overflow-auto p-2 text-xs">
            {sim.steps.map((s, i) => (
              <li key={i}>
                <button
                  onClick={() => setStep(i)}
                  className={cx(
                    'flex w-full cursor-pointer gap-2 rounded px-2 py-1 text-left',
                    i === step ? 'bg-accent/15' : 'hover:bg-panel2',
                    s.status === 'drop' && 'text-bad',
                  )}
                >
                  <span className="w-5 shrink-0 text-right text-muted">{i + 1}</span>
                  <span className="w-24 shrink-0 truncate font-medium">{s.deviceName}</span>
                  <span className="min-w-0 flex-1">{s.text}</span>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
