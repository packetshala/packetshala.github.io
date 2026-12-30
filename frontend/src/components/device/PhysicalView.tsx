// Physical view: an original PacketShala drawing of the device front panel built from
// the hardware catalogue. Port LEDs, plugged cables and power state are live.
import { usableSsids, wifiState } from '../../engine/wifi';
import { useMemo, useState } from 'react';
import { Maximize2, Power } from 'lucide-react';
import type { Device, Topology } from '../../engine/types';
import { getState, type DerivedState } from '../../engine/compute';
import { key } from '../../engine/l2';
import { DEFAULT_CLOCK_RATE } from '../../engine/cables';
import { createDevice, emptyTopology, shortIfName } from '../../engine/devices';
import { DEFAULT_MODEL, HW_MODULES, hardwarePorts, hwModel, hwModule, hwOf, modelsFor, moduleFits, type HwModel, type HwType, type ModuleSpec, type PortSpec, TYPE_LABEL } from '../../engine/hardware';
import { C, LED, Label, ZoomView, portSize, staticPortInfo, type Drawing, type Led, type PanelCtx, type PortInfo } from './panel/kit';
import { drawPanel } from './panel/generic';
import { changeModel, insertModule, powerOff, powerOn, removeModule } from '../../engine/hwops';
import { isModified } from '../../engine/cli/ios';
import { useApp, useSim, getSession, isLocked } from '../../lib/store';
import { Badge, Button, Callout, Modal, Select } from '../ui';
import { CABLES } from '../topology/Canvas';

// ---------------------------------------------------------------------------
// live port information
// ---------------------------------------------------------------------------
function portInfo(topo: Topology, st: DerivedState, d: Device, spec: PortSpec): PortInfo {
  if (spec.simulated === false) return { ...staticPortInfo(spec), status: 'not simulated (drawn for realism)' };
  const i = d.interfaces.find((x) => x.name === spec.name);
  const up = st.up.get(key(d.id, spec.name));
  const ends = st.links.filter((l) => (l.a.device === d.id && l.a.iface === spec.name) || (l.b.device === d.id && l.b.iface === spec.name));
  const link = ends[0];
  let peer: PortInfo['peer'];
  if (link) {
    const o = link.a.device === d.id && link.a.iface === spec.name ? link.b : link.a;
    const pd = topo.devices[o.device];
    peer = { device: pd?.name ?? '?', iface: o.iface, cable: CABLES[link.cable]?.label ?? link.cable, cableColor: CABLES[link.cable]?.color ?? '#888' };
  }
  if (spec.kind === 'wireless') {
    const off = st.off.has(d.id);
    const clients = ends.map((l) => topo.devices[l.a.device === d.id ? l.b.device : l.a.device]?.name ?? '?');
    const isRadio = d.type === 'ap' || d.type === 'wrouter';
    const ssids = usableSsids(topo, d).map((s) => `${s.ssid} (${s.security})`).join(', ');
    const rows: [string, string][] = [
      ['Interface', spec.name],
      ['Radio', spec.speed],
      ['Status', off ? (d.hw?.off ? 'Device powered off' : 'No power: waits for PoE') : link ? 'associated' : isRadio ? (ssids ? 'broadcasting, no clients' : 'no SSID configured') : 'not associated'],
    ];
    if (isRadio) {
      rows.push(['SSIDs', ssids || 'none - set one in the Config tab']);
      rows.push(['Clients', clients.length ? clients.join(', ') : 'none']);
    } else {
      rows.push(['Joined', link ? `${peer!.device} (SSID ${d.wifi?.ssid})` : d.wifi?.ssid ? `SSID ${d.wifi.ssid} - ${wifiState(topo, d).why}` : 'no SSID configured']);
      if (i) rows.push(['IP address', i.ip ? `${i.ip} ${i.mask}` : 'unassigned']);
    }
    return { spec, led: !off && (link || (isRadio && ssids)) ? 'up' : 'off', status: rows[2][1], peer: undefined, rows };
  }
  const off = st.off.has(d.id);
  const stp = [...st.stp.values()].flatMap((v) => v.bridges.get(d.id)?.ports.filter((p) => p.port === spec.name && p.state !== 'FWD') ?? []);
  const stpWaits = stp.length > 0 && stp.every((p) => p.role !== 'Altn' && p.role !== 'Back' && !p.inconsistent);
  let led: Led = 'off';
  let status: string;
  if (off) status = d.hw?.off ? 'Device powered off' : 'No power: waits for PoE from the switch port';
  else if (!i) status = 'not present';
  else if (up?.err) {
    led = 'warn';
    status = `down (${up.err})`;
  } else if (i.shutdown) status = 'administratively down';
  else if (!link) status = 'down - no cable connected';
  else if (up?.why) {
    led = up.line ? 'up' : 'off';
    status = `${up.line ? 'up / line protocol down' : 'down'} - ${up.why}`;
  } else if (!up?.line) status = 'down - the other end is shut down, off or err-disabled';
  else if (stp.length) {
    led = 'warn';
    status = stpWaits ? `up, STP ${stp[0].state === 'LRN' ? 'learning' : 'listening'}: forwards in a moment (amber LED)` : 'up, STP blocking (amber LED)';
  } else {
    led = 'up';
    status = up.proto ? 'up / line protocol up' : 'up / line protocol down';
  }
  const rows: [string, string][] = [
    ['Interface', `${spec.name} (${shortIfName(spec.name)})${spec.label && spec.label !== spec.name ? ` - printed "${spec.label}"` : ''}`],
    ['Hardware', `${spec.connector} · ${spec.speed}${spec.module ? ` · module ${spec.module} in slot ${spec.slot}` : ' · built-in'}`],
    ['Status', status],
    ['Connected to', peer ? `${peer.device} ${peer.iface} (${peer.cable})` : 'nothing'],
  ];
  if (i) {
    if (i.switchport) {
      const op = st.oper.get(key(d.id, i.name));
      if (op?.mode === 'trunk') rows.push(['Switchport', `trunk · native VLAN ${op.native} · allowed ${op.allowed ? [...op.allowed].sort((a, b) => a - b).join(',') || 'none' : 'all'}`]);
      else rows.push(['Switchport', `access · VLAN ${op?.access ?? i.accessVlan ?? 1}${i.voiceVlan ? ` · voice VLAN ${i.voiceVlan}` : ''}`]);
      const extras = [i.portfast && 'PortFast', i.bpduguard && 'BPDU guard', i.portSecurity?.enabled && `port-security (max ${i.portSecurity.max}, ${i.portSecurity.violation})`, i.channelGroup && `EtherChannel group ${i.channelGroup.id} (${i.channelGroup.mode})`].filter(Boolean);
      if (extras.length) rows.push(['Features', extras.join(' · ')]);
    } else rows.push(['IP address', i.ip ? `${i.ip} ${i.mask}` : 'unassigned']);
    if (spec.kind === 'serial' && link) {
      const dce = link.dce ? link.dce === d.id : undefined;
      rows.push(['Serial', dce === undefined ? 'cable end not specified (older link): clock rate accepted on either end' : dce ? `DCE end - provides the clock (${i.clockRate ? `clock rate ${i.clockRate}` : `default ${DEFAULT_CLOCK_RATE} bps - no "clock rate" set`})` : 'DTE end - receives the clock from the DCE']);
    }
    if (i.description) rows.push(['Description', i.description]);
    rows.push(['MAC address', spec.kind === 'serial' ? 'none (serial, HDLC/PPP)' : i.mac]);
    rows.push(['Bandwidth', `${i.bandwidth} kbit/s`]);
  }
  return { spec, led, status, peer, rows };
}

// ---------------------------------------------------------------------------
// module drawing for the module list
// ---------------------------------------------------------------------------
export function ModuleArt({ mod, width = 150 }: { mod: ModuleSpec; width?: number }) {
  const ps: PortSpec = { name: '', kind: 'eth', bw: mod.bw, connector: mod.connector, speed: mod.speed };
  const full = portSize(ps).w;
  // many ports (NM-8A/S): draw narrower connectors so they do not overlap
  const w = Math.min(full, (width - 20) / mod.count - 3);
  const step = Math.min((width - 20) / mod.count, w + 10);
  return (
    <svg viewBox={`0 0 ${width} 44`} className="block w-full">
      <rect x={1} y={1} width={width - 2} height={42} rx={3} fill={C.module} stroke={C.chassisEdge} />
      <Label x={6} y={10} size={7} anchor="start" weight={600}>
        {mod.name}
      </Label>
      {Array.from({ length: mod.count }, (_, k) => {
        const x = 10 + k * step;
        const { h } = portSize(ps);
        const d = mod.connector === 'RJ-45' ? `M${x} 18 h${w} v${h - 4} h-5 v4 h-${w - 10} v-4 h-5 z` : mod.connector === 'SFP' ? `M${x} 18 h${w} v${h} h-${w} z` : `M${x} 18 h${w} l-3 ${h} h-${w - 6} z`;
        return <path key={k} d={d} fill={C.port} stroke={C.portEdge} strokeWidth={0.8} />;
      })}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// the tab
// ---------------------------------------------------------------------------
const IOS_TYPES = new Set(['router', 'switch', 'l3switch', 'firewall']);

function consolePlugs(topo: Topology, d: Device): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of topo.links) if ((l.cable === 'console' || l.cable === 'usb-console') && l.b.device === d.id) out[l.b.iface] = topo.devices[l.a.device]?.name ?? '?';
  return out;
}

/** the front of a device as a picture, for the rack of the physical view */
export function panelOf(topo: Topology, dev: Device): Drawing | undefined {
  const hw = hwOf(dev);
  const model = hw ? hwModel(hw.model) : undefined;
  if (!hw || !model) return undefined;
  const ports = hardwarePorts(hw);
  const st = getState(topo);
  const no = () => {};
  return drawPanel({ dev, model, hw, ports, infos: new Map(ports.map((p) => [p.name, portInfo(topo, st, dev, p)])), live: false, selPort: null, selSlot: null, consoles: {}, onPort: no, onSlot: no, onPower: no, hover: no });
}

export function PhysicalTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  useSim((s) => s.version);
  const mutate = useSim((s) => s.mutate);
  const mission = useSim((s) => s.mission);
  const toast = useApp((s) => s.toast);
  const [selPort, setSelPort] = useState<string | null>(null);
  const [selSlot, setSelSlot] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const [modelPick, setModelPick] = useState('');
  const hw = hwOf(dev);
  const model = hw ? hwModel(hw.model) : undefined;
  const st = getState(topo);
  const ports = useMemo(() => (hw ? hardwarePorts(hw) : []), [hw]);
  const infos = useMemo(() => new Map(ports.map((p) => [p.name, portInfo(topo, st, dev, p)])), [topo, st, dev, ports]);
  if (!hw || !model) return <Callout>This device type has no physical model in PacketShala.</Callout>;
  const on = !hw.off;
  const locked = isLocked(mission, 'physical');
  const logical = model.power === 'none';
  const isIos = IOS_TYPES.has(dev.type);
  const simPorts = ports.filter((p) => p.simulated !== false);

  const togglePower = () => {
    if (logical || locked) return;
    if (on) {
      if (dev.ios && isModified(dev) && !window.confirm(`${dev.name}: the running-config has changes that are not saved to startup-config.\nThey will be LOST when the device boots again (like a real router).\n\nTip: "copy running-config startup-config" first.\n\nPower off anyway?`)) return;
      mutate((t) => powerOff(t, t.devices[dev.id]));
      toast(`${dev.name} powered off - all its links are down`, 'info');
    } else {
      mutate((t) => powerOn(t, t.devices[dev.id]));
      if (isIos) {
        toast(`${dev.name} booted ${dev.startup ? 'from startup-config' : 'with an empty configuration (no startup-config was saved)'}`, dev.startup ? 'ok' : 'info');
      } else toast(`${dev.name} powered on`, 'ok');
    }
  };
  const ctx = (hover: PanelCtx['hover']): PanelCtx => ({
    dev,
    model,
    hw,
    ports,
    infos,
    live: !locked,
    selPort,
    selSlot,
    consoles: consolePlugs(topo, dev),
    onPort: (n) => setSelPort(n === selPort ? null : n),
    onSlot: (s) => setSelSlot(s === selSlot ? null : s),
    onPower: togglePower,
    hover,
  });
  const size = drawPanel(ctx(() => {}));
  const view = (
    <ZoomView W={size.W} H={size.H} render={(h) => drawPanel(ctx(h)).content} />
  );
  const sel = selPort ? infos.get(selPort) : undefined;
  const slot = selSlot ? model.slots.find((s) => s.id === selSlot) : undefined;
  const slotMod = slot && hw.modules[slot.id] ? hwModule(hw.modules[slot.id]) : undefined;
  const upCount = simPorts.filter((p) => infos.get(p.name)?.led === 'up').length;

  const applyModel = () => {
    const m = hwModel(modelPick);
    if (!m || m.id === hw.model) return;
    if (isIos || dev.type === 'firewall') {
      const newNames = new Set(hardwarePorts({ model: m.id, modules: m.defaultModules || {} }).map((p) => p.name));
      const lost = simPorts.filter((p) => !newNames.has(p.name)).map((p) => p.name);
      const cabled = lost.filter((n) => infos.get(n)?.peer);
      if (lost.length && !window.confirm(`Replace ${model.name} with ${m.name}?\n\nThese ports do not exist on the new model and will be removed${cabled.length ? ' (with their cables)' : ''}:\n${lost.map(shortIfName).join(', ')}\n\nConfiguration of ports with the same name is kept.`)) return;
    }
    mutate((t) => changeModel(t, t.devices[dev.id], m.id));
    setSelPort(null);
    setSelSlot(null);
    setModelPick('');
    toast(`${dev.name} is now a ${m.name}`, 'ok');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {logical ? <Badge tone="accent">Logical object</Badge> : <Badge tone={on ? 'ok' : 'bad'}>{on ? 'Powered on' : 'Powered off'}</Badge>}
        <span className="text-sm font-semibold">{model.name}</span>
        <span className="text-xs text-muted">
          {model.series} · ~{model.year} · {model.era} · {upCount}/{simPorts.length} ports up
        </span>
        <div className="ml-auto flex gap-1">
          {!logical && (
            <Button size="sm" variant={on ? 'default' : 'ok'} onClick={togglePower} disabled={locked} title="Power switch">
              <Power size={14} /> {on ? 'Power off' : 'Power on'}
            </Button>
          )}
          <Button size="sm" onClick={() => setBig(true)} title="Large view">
            <Maximize2 size={14} />
          </Button>
        </div>
      </div>

      {view}
      <div className="flex flex-wrap gap-3 text-xs text-muted">
        <span>
          <span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: C.ledUp }} />
          link up
        </span>
        <span>
          <span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: C.ledWarn }} />
          STP blocking / err-disabled
        </span>
        <span>
          <span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: C.ledOff }} />
          off (no cable, shutdown or powered off)
        </span>
        <span>Move the cursor over any part to see its details; turn on the Zoom lens (1.5x / 2x / 3x) above the drawing to magnify it. Click a port to pin it. Dashed ports are drawn for realism but not simulated.</span>
      </div>

      {sel && (
        <div className="rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm">
          <PortRows info={sel} />
        </div>
      )}

      {model.slots.length > 0 && (
        <div className="rounded-lg border border-line p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Module slots</h3>
            <span className="text-xs text-muted">{on ? 'Power off the router to add or remove modules (not hot-swappable).' : 'Power is off - you can change modules.'}</span>
          </div>
          <div className="mb-2 flex flex-wrap gap-1">
            {model.slots.map((s) => (
              <Button key={s.id} size="sm" variant={selSlot === s.id ? 'primary' : 'default'} onClick={() => setSelSlot(s.id === selSlot ? null : s.id)}>
                {s.label} ({s.id}): {hw.modules[s.id] ?? 'empty'}
              </Button>
            ))}
          </div>
          {slot ? (
            slotMod ? (
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-40">
                  <ModuleArt mod={slotMod} />
                </div>
                <div className="min-w-0 flex-1 text-xs">
                  <b>{slotMod.name}</b> - {slotMod.description}
                  <div className="text-muted">Interfaces: {ports.filter((p) => p.slot === slot.id).map((p) => p.name).join(', ')}</div>
                </div>
                <Button
                  size="sm"
                  disabled={locked}
                  onClick={() => {
                    let err: string | null = null;
                    mutate((t) => void (err = removeModule(t, t.devices[dev.id], slot.id)));
                    if (err) toast(err, 'error');
                    else toast(`${slotMod.name} removed from ${slot.label}`, 'ok');
                  }}
                >
                  Remove module
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {HW_MODULES.filter((m) => moduleFits(slot, m)).map((m) => (
                  <button
                    key={m.id}
                    disabled={locked}
                    onClick={() => {
                      let err: string | null = null;
                      mutate((t) => void (err = insertModule(t, t.devices[dev.id], slot.id, m.id)));
                      if (err) toast(err, 'error');
                      else toast(`${m.name} installed in ${slot.label}. New interfaces: ${hardwarePorts(hwOf(topo.devices[dev.id])!).filter((p) => p.slot === slot.id).map((p) => shortIfName(p.name)).join(', ')}`, 'ok');
                    }}
                    className="cursor-pointer rounded-md border border-line p-1.5 text-left hover:border-accent disabled:opacity-50"
                    title={m.description}
                  >
                    <ModuleArt mod={m} />
                    <div className="mt-1 text-[11px] leading-tight text-muted">{m.description}</div>
                  </button>
                ))}
              </div>
            )
          ) : (
            <p className="text-xs text-muted">Select a slot (or click a slot on the panel) to see compatible modules.</p>
          )}
        </div>
      )}

      <div className="rounded-lg border border-line p-3">
        <h3 className="mb-2 text-sm font-semibold">Hardware model</h3>
        <p className="mb-2 text-xs text-muted">{model.summary}</p>
        {model.specs && (
          <dl className="mb-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            {model.specs.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {model.notes && <p className="mb-2 text-xs text-warn">{model.notes}</p>}
        {!IOS_TYPES.has(dev.type) && <p className="mb-2 text-xs text-muted">For this device type the PacketShala interface names stay the same on every model ({simPorts.map((p) => p.name).join(', ')}); the model changes the drawing, labels and specification only.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Select value={modelPick || hw.model} onChange={(e) => setModelPick(e.target.value)} disabled={locked} aria-label="Hardware model">
            {modelsFor(dev.type).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} (~{m.year}, {m.era})
              </option>
            ))}
          </Select>
          <Button size="sm" onClick={applyModel} disabled={locked || !modelPick || modelPick === hw.model}>
            Replace model
          </Button>
        </div>
      </div>

      <div className="rounded-lg border border-line">
        <div className="border-b border-line px-3 py-2 text-sm font-semibold">All ports ({ports.length})</div>
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-panel text-muted">
              <tr>
                <th className="px-2 py-1">Port</th>
                <th className="px-2 py-1">Type</th>
                <th className="px-2 py-1">Status</th>
                <th className="px-2 py-1">Connected to</th>
                <th className="px-2 py-1">L2 / L3</th>
              </tr>
            </thead>
            <tbody>
              {ports.map((p) => {
                const i = infos.get(p.name)!;
                const dead = p.simulated === false;
                return (
                  <tr key={p.name} className={`border-t border-line ${dead ? 'text-muted' : 'cursor-pointer hover:bg-panel2'} ${selPort === p.name ? 'bg-accent/10' : ''}`} onClick={dead ? undefined : () => setSelPort(p.name)}>
                    <td className="px-2 py-1 font-mono whitespace-nowrap">
                      <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: LED[i.led] }} />
                      {dead ? p.label : shortIfName(p.name)}
                      {!dead && p.label && p.label !== p.name && <span className="ml-1 font-sans text-muted">({p.label})</span>}
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      {p.connector} {p.module ? `(${p.module})` : ''}
                    </td>
                    <td className="px-2 py-1">{i.status}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{i.peer ? `${i.peer.device} ${shortIfName(i.peer.iface)}` : i.rows.find((r) => r[0] === 'Clients' || r[0] === 'Joined')?.[1] ?? '-'}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{i.rows.find((r) => r[0] === 'Switchport' || r[0] === 'IP address')?.[1] ?? ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <Disclaimer />

      <Modal open={big} onClose={() => setBig(false)} title={`${dev.name} - ${model.name}`} full>
        <ZoomView W={size.W} H={size.H} render={(h) => drawPanel(ctx(h)).content} />
        <p className="mt-2 text-xs text-muted">Hover any part for its details (turn on the Zoom lens to magnify). Click a port to see its details below; click the power switch to turn the device on or off.</p>
        {sel && (
          <div className="mt-3 rounded-lg border border-line p-3 text-sm">
            <PortRows info={sel} />
          </div>
        )}
      </Modal>
    </div>
  );
}

function Disclaimer() {
  return (
    <p className="text-[11px] text-muted">
      Drawings are original PacketShala illustrations, not product photos. Port names, counts, labels and slot numbering follow each model's public specifications; every model runs the same PacketShala logical engine, so features do not differ between models. Product names are trademarks of their owners (Cisco, Sophos, Dell, HP, HPE, Lenovo, Brother, Hikvision, Axis, Linksys, TP-Link); PacketShala is not affiliated with them.
    </p>
  );
}

function PortRows({ info }: { info: PortInfo }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      {info.rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// catalogue of all models (Device Configuration page)
// ---------------------------------------------------------------------------

/** "4 HWIC + 1 NM slots" */
function slotSummary(m: HwModel): string {
  const n = new Map<string, number>();
  for (const s of m.slots) n.set(s.family, (n.get(s.family) ?? 0) + 1);
  return `${[...n].map(([f, k]) => `${k} ${f.toUpperCase()}`).join(' + ')} slot${m.slots.length === 1 ? '' : 's'}`;
}

function CatalogueItem({ m, dev, onAdd }: { m: HwModel; dev: Device; onAdd: (type: HwType, model: string) => void }) {
  const hw = { model: m.id, modules: m.defaultModules || {} };
  const ports = hardwarePorts(hw);
  const infos = new Map(ports.map((p) => [p.name, staticPortInfo(p)]));
  const ctx = (hover: PanelCtx['hover']): PanelCtx => ({ dev, model: m, hw, ports, infos, live: false, selPort: null, selSlot: null, consoles: {}, onPort: () => {}, onSlot: () => {}, onPower: () => {}, hover });
  const size = drawPanel(ctx(() => {}));
  const sim = ports.filter((p) => p.simulated !== false && p.kind !== 'wireless').length;
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="font-semibold">{m.name}</span>
        <Badge tone={m.era === 'Current' ? 'ok' : m.era === 'Legacy' ? 'default' : 'accent'}>{m.era}</Badge>
        {DEFAULT_MODEL[m.type] === m.id && <Badge tone="accent">default</Badge>}
        <span className="text-xs text-muted">
          {m.series} · ~{m.year} · {sim} cable port{sim === 1 ? '' : 's'}
          {ports.some((p) => p.kind === 'wireless') ? ' + Wi-Fi' : ''}
          {m.slots.length ? ` · ${slotSummary(m)}` : ''}
        </span>
        <Button size="sm" className="ml-auto" onClick={() => onAdd(m.type, m.id)}>
          Add to simulator
        </Button>
      </div>
      <ZoomView W={size.W} H={size.H} render={(h) => drawPanel(ctx(h)).content} />
      <p className="mt-2 text-xs text-muted">{m.summary}</p>
      {m.notes && <p className="text-xs text-warn">{m.notes}</p>}
    </div>
  );
}

export function HardwareCatalogue({ onAdd }: { onAdd: (type: HwType, model: string) => void }) {
  const [kind, setKind] = useState<HwType | 'modules'>('router');
  const previews = useMemo(() => {
    const t = emptyTopology();
    return new Map((Object.keys(DEFAULT_MODEL) as HwType[]).map((ty) => [ty, createDevice(t, ty)]));
  }, []);
  const tabs: { id: HwType | 'modules'; label: string }[] = [...(Object.keys(TYPE_LABEL) as HwType[]).map((t) => ({ id: t, label: `${TYPE_LABEL[t]} (${modelsFor(t).length})` })), { id: 'modules', label: `Router modules (${HW_MODULES.length})` }];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {tabs.map((t) => (
          <Button key={t.id} size="sm" variant={kind === t.id ? 'primary' : 'default'} onClick={() => setKind(t.id)}>
            {t.label}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted">Move the cursor over any part of a drawing to see its details. Turn on the Zoom lens (1.5x / 2x / 3x) above a drawing to magnify it.</p>
      {kind === 'modules' ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {HW_MODULES.map((m) => (
            <div key={m.id} className="rounded-lg border border-line p-3">
              <div className="w-48">
                <ModuleArt mod={m} />
              </div>
              <div className="mt-2 text-sm font-semibold">{m.name}</div>
              <div className="text-xs text-muted">{m.description}</div>
              <div className="mt-1 text-xs">
                {m.count} x {m.portType} · {m.connector} · fits {m.family === 'nim' ? 'NIM slots (ISR 4000, Catalyst 8200)' : m.family === 'nm' ? 'the NM slot (2621XM, 2811)' : m.family === 'wic' ? 'WIC, HWIC and EHWIC slots' : 'HWIC and EHWIC slots (ISR G1 / G2)'}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {[...modelsFor(kind)]
            .sort((a, b) => a.year - b.year)
            .map((m) => (
              <CatalogueItem key={m.id} m={m} dev={previews.get(kind)!} onAdd={onAdd} />
            ))}
        </div>
      )}
      <Disclaimer />
    </div>
  );
}
