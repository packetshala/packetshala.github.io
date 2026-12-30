// The clock of the network at the bottom of the canvas: the time runs, "Fast forward" lets it
// jump, "Power cycle" starts all devices again (as in Packet Tracer).
import { useEffect, useState } from 'react';
import { ChevronUp, FastForward, Pause, Play, Power } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { netTime } from '../../engine/time';
import { portTimers, secondsLeft } from '../../engine/stptime';
import { isModified } from '../../engine/cli/ios';
import { isIosDevice } from '../../engine/devices';
import { Button, Modal, cx } from '../ui';
import type { Topology } from '../../engine/types';

const two = (n: number) => String(n).padStart(2, '0');
function clockText(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  return `${d ? `${d} d ` : ''}${two(Math.floor(s / 3600) % 24)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** what still waits: ports with an amber light, OSPF before its election, devices that start */
export function waitingFor(topo: Topology): { text: string; secs: number } | undefined {
  const now = netTime(topo);
  const ports = new Set<string>();
  let secs = 0;
  for (const [k, m] of portTimers(topo) ?? []) {
    if (!m.wait) continue;
    ports.add(k.slice(0, k.lastIndexOf('|')));
    secs = Math.max(secs, secondsLeft(topo, m));
  }
  const what: string[] = ports.size ? [`${ports.size} ${ports.size === 1 ? 'port' : 'ports'} amber`] : [];
  let start = 0;
  let ospf = false;
  for (const d of Object.values(topo.devices)) {
    const rt = d.runtime;
    if (rt.startsAt !== undefined && rt.startsAt > now) {
      start++;
      secs = Math.max(secs, Math.ceil((rt.startsAt - now) / 1000));
    }
    for (const m of [...Object.values(rt.dr ?? {}), ...Object.values(rt.dr6 ?? {})])
      if (m.wait !== undefined && m.wait > now) {
        ospf = true;
        secs = Math.max(secs, Math.ceil((m.wait - now) / 1000));
      }
  }
  if (start) what.unshift(`${start} ${start === 1 ? 'device starts' : 'devices start'}`);
  if (ospf) what.push('OSPF waits');
  return what.length ? { text: what.join(', '), secs } : undefined;
}

const JUMPS = [
  [30, '30 seconds', 'amber lights turn green'],
  [300, '5 minutes', 'the MAC table is forgotten'],
  [3600, '1 hour', ''],
  [86400, '1 day', 'DHCP leases are renewed'],
] as const;

export function TimeBar() {
  const topo = useSim((s) => s.topo);
  const forward = useSim((s) => s.forward);
  const waits = useSim((s) => s.waits);
  const setWaits = useSim((s) => s.setWaits);
  const toast = useApp((s) => s.toast);
  const simulation = useSim((s) => s.simulation);
  const setSimulation = useSim((s) => s.setSimulation);
  useSim((s) => s.version);
  const [menu, setMenu] = useState(false);
  const [ask, setAsk] = useState(false);
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const w = waitingFor(topo);
  const jump = (sec: number, text: string) => {
    forward(sec * 1000);
    setMenu(false);
    if (sec > 30) toast(`${text} later`, 'info');
  };
  const btn = 'flex h-full cursor-pointer items-center gap-1 px-2 hover:bg-panel2';
  return (
    <div className="absolute bottom-[15px] left-[58px] z-[7] flex h-7 items-stretch rounded-md border border-line bg-panel text-xs shadow select-none" data-testid="time-bar">
      <span className="flex items-center gap-1.5 border-r border-line px-2 font-mono tabular-nums" title="Time of this network. It runs as long as PacketShala is open">
        {clockText(netTime(topo))}
      </span>
      <button type="button" className={btn} onClick={() => jump(30, '')} title="Fast forward 30 seconds: amber lights turn green (Alt+D)" aria-label="Fast forward 30 seconds">
        <FastForward size={13} /> <span className="max-md:hidden">Fast forward</span>
      </button>
      <div className="relative flex" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as globalThis.Node | null) && setMenu(false)}>
        <button type="button" className={cx(btn, 'border-r border-line px-1')} onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label="More time steps and settings" title="More time steps and settings">
          <ChevronUp size={13} />
        </button>
        {menu && (
          // the focus stays on the button: a click on the text does not close the menu
          <div className="absolute bottom-full left-0 z-20 mb-1.5 w-64 rounded-md border border-line bg-panel p-1 shadow-lg" onMouseDown={(e) => e.preventDefault()}>
            {JUMPS.map(([sec, text, note]) => (
              <button key={sec} type="button" className="flex w-full cursor-pointer items-baseline gap-2 rounded px-2 py-1 text-left hover:bg-panel2" onClick={() => jump(sec, text)}>
                <span className="font-medium">+{text}</span>
                <span className="text-[11px] text-muted">{note}</span>
              </button>
            ))}
            <label className="mt-1 flex cursor-pointer items-start gap-2 border-t border-line px-2 pt-2 pb-1">
              <input type="checkbox" className="mt-0.5" checked={waits} onChange={(e) => setWaits(e.target.checked)} />
              <span>
                <span className="font-medium">Real waiting times</span>
                <span className="block text-[11px] text-muted">A new switch port needs 30 seconds (amber light), OSPF 40 seconds, HSRP 10 seconds. Off: everything is ready at once.</span>
              </span>
            </label>
          </div>
        )}
      </div>
      <button type="button" className={cx(btn, 'border-r border-line', simulation && 'bg-btn text-white hover:bg-btn2')} onClick={() => setSimulation(!simulation)} aria-pressed={simulation} title={simulation ? 'Simulation: the time stands still. Click for realtime' : 'Realtime. Click for the simulation: see every packet, also those that devices send by themselves'}>
        {simulation ? <Pause size={13} /> : <Play size={13} />} <span className="max-md:hidden">{simulation ? 'Simulation' : 'Realtime'}</span>
      </button>
      <button type="button" className={btn} onClick={() => setAsk(true)} title="Power cycle: all devices start again (Alt+S)" aria-label="Power cycle all devices">
        <Power size={13} /> <span className="max-md:hidden">Power cycle</span>
      </button>
      {w && (
        <span className="flex items-center gap-1.5 border-l border-line px-2 text-warn" data-testid="waiting" title="Press Fast forward if you do not want to wait">
          <span className="nl-blink h-2 w-2 rounded-full bg-warn" aria-hidden /> {w.text}, {w.secs} s
        </span>
      )}
      <PowerCycle open={ask} onClose={() => setAsk(false)} />
    </div>
  );
}

/** "Power cycle" asks first: the configuration that was not saved is lost */
export function PowerCycle({ open, onClose }: { open: boolean; onClose: () => void }) {
  const topo = useSim((s) => s.topo);
  const cycle = useSim((s) => s.powerCycle);
  if (!open) return null;
  const unsaved = Object.values(topo.devices).filter((d) => d.ios && isIosDevice(d) && isModified(d)).map((d) => d.name);
  const go = (save: boolean) => {
    cycle(save);
    onClose();
  };
  return (
    <Modal open onClose={onClose} title="Power cycle all devices">
      <p className="text-sm">Every device loses its power for a moment and starts again. Tables (MAC, ARP, NAT, DHCP) are empty after that, and elections start anew.</p>
      {unsaved.length > 0 ? (
        <p className="mt-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
          Not saved yet: <b>{unsaved.slice(0, 8).join(', ')}{unsaved.length > 8 ? ` and ${unsaved.length - 8} more` : ''}</b>. Without saving they come back with their old configuration.
        </p>
      ) : (
        <p className="mt-2 text-sm text-muted">All configurations are saved.</p>
      )}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        {unsaved.length > 0 && <Button variant="danger" onClick={() => go(false)}>Power cycle without saving</Button>}
        <Button variant="primary" onClick={() => go(unsaved.length > 0)}>{unsaved.length > 0 ? 'Save all, then power cycle' : 'Power cycle'}</Button>
      </div>
    </Modal>
  );
}
