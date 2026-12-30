import { TYPE_LABEL, modelsFor, type HwType } from '../engine/hardware';
import { AssistantButton } from '../components/Assistant';
import { CABLE_CHOICES, autoConnection } from '../engine/cables';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { Building2, ChevronDown, Cable, Download, FilePlus2, FolderOpen, Save, SaveAll, Upload, Zap, Eye, EyeOff, Tag, Trash2, Copy, Undo2, Redo2, StickyNote, MousePointerClick, Keyboard, Mail, Bookmark, PictureInPicture2, PanelBottom, PanelLeft, Cpu, Menu, Circle, Image as ImageIcon, LockOpen, X, FlaskConical, Minus, Shapes, Square } from 'lucide-react';
import { fileTopo, isLocked, useLocked, useSim, useApp, writeDiary } from '../lib/store';
import { api, download, type ProjectMeta } from '../lib/api';
import { DEVICE_TEMPLATES } from '../engine/devices';
import { emptyTopology } from '../engine/devices';
import type { CableType, DeviceType, Topology } from '../engine/types';
import type { TestType } from '../engine/flow';
import { THINGS, type ThingKind } from '../engine/thingkinds';
import { EnvButton } from '../components/device/ThingTab';
import { TopologyCanvas } from '../components/topology/Canvas';
import { ConnectDialog } from '../components/topology/ConnectDialog';
import { PacketFlow } from '../components/topology/PacketFlow';
import { DevicePanel } from '../components/device/DevicePanel';
import { DeviceWindow } from '../components/device/DeviceWindow';
import { DeviceIcon } from '../components/DeviceIcon';
import { MissionBar } from '../components/MissionBar';
import { Button, Empty, Input, Modal, cx } from '../components/ui';
import { getState } from '../engine/compute';
import { DiaryButton } from '../components/topology/Diary';
import { PlacesView } from '../components/topology/Places';
import { LinkPanel } from '../components/topology/LinkPanel';
import { PowerCycle, TimeBar } from '../components/topology/TimeBar';
import { usePref } from '../lib/prefs';
import { usePhone } from '../lib/usePhone';
import { useMenu } from '../components/menuStore';
import { ArrangeMenu, FindDevice, PictureMenu, ShareButton, ToolMenu } from '../components/topology/CanvasTools';
import { MultiuserButton } from '../components/topology/Multiuser';
import { addPic, readPicture } from '../lib/pics';
import { useTemplates } from '../lib/templates';
import { newId } from '../engine/devices';
import { importLab, labFromSimulator } from '../lib/ownlabs';

export function validateTopology(t: unknown): t is Topology {
  const x = t as Topology;
  return !!x && typeof x === 'object' && typeof x.devices === 'object' && Array.isArray(x.links);
}

export function SimulatorPage() {
  return (
    <ReactFlowProvider>
      <Simulator />
    </ReactFlowProvider>
  );
}

function Simulator() {
  const topo = useSim((s) => s.topo);
  const version = useSim((s) => s.version);
  const selected = useSim((s) => s.selected);
  const selectedLink = useSim((s) => s.selectedLink);
  const select = useSim((s) => s.select);
  const pending = useSim((s) => s.pendingConnect);
  const cableSel = useSim((s) => s.cable);
  const set = useSim((s) => s.set);
  const showIps = useSim((s) => s.showIps);
  const showPorts = useSim((s) => s.showPorts);
  const pick = useSim((s) => s.pduPick);
  const flowType = useSim((s) => s.flowType);
  const noFlow = useLocked('flow');
  const flowOpen = useSim((s) => s.flowOpen) && !noFlow;
  const setFlowOpen = (v: boolean) => set({ flowOpen: v, flowPlaying: false });
  const [flowW, setFlowW] = usePref('flow.width', 380);
  const [connect, setConnect] = useState<{ a: string; b: string; cable?: CableType } | null>(null);
  const connectFn = useSim((s) => s.connect);
  const toast = useApp((s) => s.toast);
  const [panelW, setPanelW] = useState(560);
  const [panelDev, setPanelDev] = useState<string | null>(selected);
  // device window: floats over the canvas (default, like Packet Tracer) or docks to the right
  const [winMode, setWinMode] = useState<'float' | 'dock'>(() => (localStorage.getItem('netlab.devwin.mode') === 'dock' ? 'dock' : 'float'));
  const changeWinMode = (m: 'float' | 'dock') => {
    setWinMode(m);
    localStorage.setItem('netlab.devwin.mode', m);
    // the docked panel follows the selection, so keep the shown device selected
    if (m === 'dock' && panelDev) select(panelDev);
  };
  const canvasArea = useRef<HTMLDivElement>(null);
  // the floating window stays open when the canvas is clicked; the docked panel closes as before
  useEffect(() => {
    if (selected) setPanelDev(selected);
    else if (winMode === 'dock') setPanelDev(null);
  }, [selected, winMode]);
  const shownDev = panelDev && topo.devices[panelDev] ? panelDev : null;
  const closePanel = () => {
    setPanelDev(null);
    select(null);
  };
  const onRequestConnect = useCallback(
    (a: string, b: string) => {
      const c = useSim.getState().cable;
      if (c !== 'auto') return setConnect({ a, b, cable: c });
      const t = useSim.getState().topo;
      const r = autoConnection(t, a, b);
      if ('error' in r) return toast(r.error, 'error');
      const e = connectFn(a, r.ai, b, r.bi, r.cable);
      if (e) toast(e, 'error');
      else toast(`Auto: ${t.devices[a].name} ${r.ai} ↔ ${t.devices[b].name} ${r.bi} with ${CABLE_CHOICES.find((x) => x.id === r.cable)?.label}${r.cable === 'serial-dce' ? ` (${t.devices[a].name} is the DCE end and provides the clock)` : ''}`, 'ok');
    },
    [connectFn, toast],
  );

  const [physical, setPhysical] = useState(false);
  const [cycle, setCycle] = useState(false);
  const askCycle = useCallback(() => setCycle(true), []);
  useCanvasKeys(askCycle);
  const placing = useSim((s) => s.placing);
  const [keysOpen, setKeysOpen] = useState(false);

  const st = getState(topo);
  void version;
  const devCount = Object.keys(topo.devices).length;
  const link = selectedLink ? topo.links.find((l) => l.id === selectedLink) : null;
  const pal = usePalettePos();
  const phone = usePhone();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar onFlow={() => setFlowOpen(!flowOpen)} flowOpen={flowOpen} />
      <MissionBar />
      {/* phones: the packet flow takes the lower half, the canvas stays visible above it */}
      <div className={cx('flex min-h-0 flex-1', flowOpen && 'max-md:flex-col')}>
        {!pal.bottom && <Palette onMove={() => pal.setPos('bottom')} />}
        <div className="relative min-h-0 min-w-0 flex-1" ref={canvasArea}>
          <TopologyCanvas onRequestConnect={onRequestConnect} />
          {physical && <PlacesView onClose={() => setPhysical(false)} onConnect={onRequestConnect} />}
          {devCount === 0 && !physical && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="max-w-md rounded-lg border border-dashed border-line bg-panel/90 p-6 text-center text-sm text-muted">
                <p className="mb-1 text-base font-semibold text-fg">Empty network</p>
                Click a device in the palette and then click the canvas (Ctrl+click places many), or drag it on. Connect them with a cable from <b>Connections</b> (pick a cable type, then click two devices), or drag from the blue dot under a device. Click a device to configure it or open its CLI.
              </div>
            </div>
          )}
          {pending && (
            <div className="absolute top-12 left-1/2 z-10 -translate-x-1/2 rounded-md border border-accent bg-panel px-3 py-1.5 text-sm shadow max-md:whitespace-nowrap">
              <Cable size={14} className="mr-1 inline text-accent" />
              <b>{CABLE_CHOICES.find((x) => x.id === cableSel)?.short}</b>: {pending.a ? `now click the second device (from ${topo.devices[pending.a]?.name})` : 'click the first device'}
              {pending.sticky && <span className="text-muted"> · multi-connect on</span>} ·{' '}
              <button className="cursor-pointer text-accent underline" onClick={() => set({ pendingConnect: null })}>
                {pending.sticky ? 'done (Esc)' : 'cancel'}
              </button>
            </div>
          )}
          {pick && (
            <div className="absolute top-12 left-1/2 z-10 -translate-x-1/2 rounded-md border border-accent bg-panel px-3 py-1.5 text-sm shadow max-md:whitespace-nowrap">
              <Mail size={14} className="mr-1 inline text-accent" />
              <b>{PICK_NAME[flowType] ?? 'Ping'}</b>: {pick.from ? `now click the receiver (from ${topo.devices[pick.from]?.name})` : 'click the sender'} ·{' '}
              <button className="cursor-pointer text-accent underline" onClick={() => set({ pduPick: null })}>
                cancel
              </button>
            </div>
          )}
          {placing && (
            <div className="absolute top-12 left-1/2 z-10 -translate-x-1/2 rounded-md border border-accent bg-panel px-3 py-1.5 text-sm shadow max-md:whitespace-nowrap">
              <MousePointerClick size={14} className="mr-1 inline text-accent" />
              Click the canvas to place <b>{placing.type === 'note' ? 'a note' : placing.type === 'rect' ? 'an area' : placing.type === 'ellipse' ? 'a circle' : placing.type === 'line' ? 'a line' : placing.tpl ? useTemplates.getState().list.find((x) => x.id === placing.tpl)?.name : placing.model ? THINGS.find((x) => `T-${x.id}` === placing.model)?.label : DEVICE_TEMPLATES.find((x) => x.type === placing.type)?.label}</b>
              {placing.sticky ? <span className="text-muted max-md:hidden"> · keeps placing until Esc or right-click</span> : <span className="text-muted max-md:hidden"> · Ctrl+click the palette to place many</span>} ·{' '}
              <button className="cursor-pointer text-accent underline" onClick={() => set({ placing: null })}>
                {placing.sticky ? 'done (Esc)' : 'cancel'}
              </button>
            </div>
          )}
          {link && <LinkPanel link={link} />}
          {devCount > 0 && !physical && <TimeBar />}
          <div className={cx('absolute top-2 left-2 flex gap-1 select-none', physical && 'hidden')}>
            <Button size="sm" onClick={() => setPhysical(true)} title="Physical view: cities, buildings, rooms and racks" aria-label="Physical view">
              <Building2 size={13} /> <span className="max-xl:hidden">Physical</span>
            </Button>
            <Button size="sm" variant={showIps ? 'primary' : 'default'} onClick={() => set({ showIps: !showIps })} title="Show IP addresses">
              {showIps ? <Eye size={13} /> : <EyeOff size={13} />} IPs
            </Button>
            <Button size="sm" variant={showPorts ? 'primary' : 'default'} onClick={() => set({ showPorts: !showPorts })} title="Show port labels">
              <Tag size={13} /> Ports
            </Button>
            <Button size="sm" variant={placing?.type === 'note' ? 'primary' : 'default'} onClick={(e) => set({ placing: placing?.type === 'note' ? null : { type: 'note', sticky: e.ctrlKey || e.metaKey }, pendingConnect: null })} title="Place a note on the canvas (N)">
              <StickyNote size={13} /> Note
            </Button>
            <Button size="sm" variant={pick ? 'primary' : 'default'} onClick={() => set({ pduPick: pick ? null : {}, placing: null, pendingConnect: null })} title="Send a packet: click the sender, then the receiver, and watch it move (P)" aria-label="Send packet: click the sender, then the receiver">
              <Mail size={13} /> <span className="max-md:hidden">Send packet</span>
            </Button>
            <DrawMenu />
            <ArrangeMenu />
            <PictureMenu />
            <EnvButton />
            <DiaryButton />
            <FindDevice />
            <Button size="sm" onClick={() => setKeysOpen(true)} title="Keyboard shortcuts (?)" className="max-md:hidden">
              <Keyboard size={13} />
            </Button>
          </div>
          {st.warnings.length > 0 && !physical && (
            <div className="absolute right-2 bottom-2 max-w-sm rounded-md border border-warn/50 bg-panel/95 p-2 text-xs text-warn shadow" title={st.warnings.join('\n')}>
              ⚠ {st.warnings[0]}
              {st.warnings.length > 1 && ` (+${st.warnings.length - 1} more)`}
            </div>
          )}
          {(winMode === 'float' || phone) && shownDev && <DeviceWindow deviceId={shownDev} area={canvasArea} onClose={closePanel} onDock={() => changeWinMode('dock')} />}
        </div>
        {flowOpen && (
          <aside className="relative shrink-0 border-l border-line bg-panel max-md:h-[55dvh] max-md:border-t max-md:border-l-0" style={phone ? undefined : { width: flowW }}>
            {!phone && <Resizer width={flowW} setWidth={setFlowW} />}
            <PacketFlow onClose={() => setFlowOpen(false)} />
          </aside>
        )}
        {winMode === 'dock' && !phone && shownDev && (
          <aside className="relative shrink-0 border-l border-line bg-panel" style={{ width: panelW }}>
            <Resizer width={panelW} setWidth={setPanelW} />
            <DevicePanel
              deviceId={shownDev}
              onClose={closePanel}
              headerActions={
                <Button size="sm" variant="ghost" onClick={() => changeWinMode('float')} title="Open as a floating window over the canvas">
                  <PictureInPicture2 size={15} />
                </Button>
              }
            />
          </aside>
        )}
      </div>
      {pal.bottom && !(phone && flowOpen) && <BottomPalette onMove={() => pal.setPos('left')} />}
      {connect && <ConnectDialog a={connect.a} b={connect.b} cable={connect.cable} onClose={() => setConnect(null)} />}
      <PowerCycle open={cycle} onClose={() => setCycle(false)} />
      <Modal open={keysOpen} onClose={() => setKeysOpen(false)} title="Canvas shortcuts">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {SHORTCUTS.map(([k, d]) => (
              <tr key={k}>
                <td className="py-1 pr-3 font-mono text-xs whitespace-nowrap">{k}</td>
                <td className="py-1 text-muted">{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">Undo covers canvas changes (devices, cables, moves, notes, names). Settings typed in the CLI or the config tabs are not undone.</p>
      </Modal>
    </div>
  );
}

const PICK_NAME: Partial<Record<TestType, string>> = { own: 'Own packet', nbr: 'Router neighbours', trace: 'Traceroute', http: 'Web page', ssh: 'SSH', telnet: 'Telnet' };

/** drawings behind the devices: areas for VLANs and buildings, circles, lines, pictures */
function DrawMenu() {
  const rf = useReactFlow();
  const set = useSim((s) => s.set);
  const placing = useSim((s) => s.placing);
  const locked = useSim((s) => (s.topo.shapes ?? []).filter((x) => x.lock).length);
  const toast = useApp((s) => s.toast);
  const file = useRef<HTMLInputElement>(null);
  const draw = (id: 'rect' | 'ellipse' | 'line', label: string, icon: ReactNode) => ({ label, icon, run: () => set(placing?.type === id ? { placing: null } : { placing: { type: id, sticky: false }, pendingConnect: null }), on: placing?.type === id });
  const add = async (f: File) => {
    try {
      const p = await readPicture(f, 1600);
      const box = document.querySelector('.react-flow')!.getBoundingClientRect();
      const c = rf.screenToFlowPosition({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      const s = useSim.getState();
      s.snapshot();
      s.mutate((t) => {
        const pic = addPic(t, p.data);
        (t.shapes ??= []).push({ id: newId(t, 's'), kind: 'image', pic, x: Math.round(c.x - p.w / 2), y: Math.round(c.y - p.h / 2), w: p.w, h: p.h, color: '#2f7fd6' });
      });
      toast('Picture added behind the devices. Click it to change its size or to lock it as background.', 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <>
      <ToolMenu
        label="Draw"
        title="Draw areas, circles, lines and pictures behind the devices"
        icon={<Shapes size={13} />}
        active={placing?.type === 'rect' || placing?.type === 'ellipse' || placing?.type === 'line'}
        items={[
          draw('rect', 'Area (rectangle)', <Square size={14} />),
          draw('ellipse', 'Circle', <Circle size={14} />),
          draw('line', 'Line', <Minus size={14} />),
          { label: 'Picture (floor plan, map)…', icon: <ImageIcon size={14} />, run: () => file.current?.click() },
          ...(locked ? [{ label: 'Unlock the background', icon: <LockOpen size={14} />, run: () => useSim.getState().mutate((t) => t.shapes!.forEach((x) => delete x.lock)) }] : []),
        ]}
      />
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        aria-label="Picture file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void add(f);
        }}
      />
    </>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Click device in palette', 'then click the canvas to place one'],
  ['Ctrl + click device', 'place many: every canvas click adds another (Esc / right-click to stop)'],
  ['Drag from palette', 'drop a device where you release'],
  ['Ctrl + click cable', 'connect many pairs without picking the cable again'],
  ['Ctrl + S', 'save the project'],
  ['Ctrl + Z / Ctrl + Y', 'undo / redo'],
  ['Ctrl + C / Ctrl + V', 'copy / paste selected devices (cables between them too; IP addresses are cleared)'],
  ['Ctrl + D', 'duplicate selected devices'],
  ['Shift + drag', 'draw a box to select several devices'],
  ['Ctrl + click device', 'add / remove a device from the selection'],
  ['Delete', 'delete selected devices, cables or notes'],
  ['Double-click name', 'rename a device on the canvas'],
  ['Hover a device', 'see its ports, link state and addresses'],
  ['P', 'send a packet: click the sender, then the receiver'],
  ['Shift + S / Shift + R', 'simulation (the time stands still, you see every packet) / realtime'],
  ['Arrow keys, Space', 'packet flow: step back and forward, play or pause'],
  ['Alt + D', 'fast forward 30 seconds: amber lights turn green'],
  ['Alt + S', 'power cycle all devices'],
  ['Ctrl + F', 'find a device by name, IP or MAC address'],
  ['Arrange', 'group selected devices into a cluster, or put them in a row, column or grid'],
  ['N', 'place a note'],
  ['Draw', 'areas, circles, lines and pictures behind the devices; click the outline to change one'],
  ['F', 'fit the whole network on screen'],
  ['Esc', 'cancel the current tool / clear the selection'],
];

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return !!el.closest?.('input, textarea, select, [contenteditable="true"], .xterm');
}

/** Packet Tracer style canvas shortcuts */
function useCanvasKeys(onCycle: () => void) {
  const rf = useReactFlow();
  const toast = useApp((s) => s.toast);
  useEffect(() => {
    const selectedIds = () => {
      const ids = rf
        .getNodes()
        .filter((n) => n.selected && n.type === 'device')
        .map((n) => n.id);
      const one = useSim.getState().selected;
      if (!ids.length && one) ids.push(one);
      return ids;
    };
    const onKey = (e: KeyboardEvent) => {
      // these two work everywhere, also while a terminal is open
      if (e.altKey && !e.ctrlKey && !e.shiftKey && (e.code === 'KeyD' || e.code === 'KeyS')) {
        e.preventDefault();
        if (e.code === 'KeyD') useSim.getState().forward(30000);
        else onCycle();
        return;
      }
      if (isTyping(e.target) || document.querySelector('[aria-modal="true"]')) return;
      const s = useSim.getState();
      const locked = isLocked(s.mission, 'devices');
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (e.key === 'Escape') {
        if (s.placing || s.pendingConnect || s.pduPick) s.set({ placing: null, pendingConnect: null, pduPick: null });
        else {
          s.select(null);
          rf.setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)));
        }
        return;
      }
      if (ctrl && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        toast(s.undo() ? 'Undo' : 'Nothing to undo', 'info');
      } else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        toast(s.redo() ? 'Redo' : 'Nothing to redo', 'info');
      } else if (ctrl && k === 'c') {
        if (window.getSelection()?.toString()) return; // let normal text copy work
        const n = s.copyDevices(selectedIds());
        if (n) toast(`Copied ${n} device${n > 1 ? 's' : ''}`, 'info');
      } else if (ctrl && k === 'v') {
        if (locked) return toast('Paste is off in this lab or exam', 'error');
        if (!s.clipboard) return;
        e.preventDefault();
        const ids = s.pasteDevices();
        if (ids.length) toast(`Pasted ${ids.length} device${ids.length > 1 ? 's' : ''} (IP addresses cleared)`, 'ok');
      } else if (ctrl && k === 'd') {
        e.preventDefault();
        if (locked) return toast('Duplicate is off in this lab or exam', 'error');
        const keep = s.clipboard;
        if (s.copyDevices(selectedIds())) s.pasteDevices();
        useSim.setState({ clipboard: keep });
      } else if (!ctrl && !e.altKey && k === 'n') {
        s.set({ placing: { type: 'note', sticky: false }, pendingConnect: null, pduPick: null });
      } else if (!ctrl && !e.altKey && e.shiftKey && (k === 's' || k === 'r')) {
        s.setSimulation(k === 's');
      } else if (!ctrl && !e.altKey && k === 'p') {
        s.set({ pduPick: s.pduPick ? null : {}, placing: null, pendingConnect: null });
      } else if (!ctrl && !e.altKey && k === 'f') {
        rf.fitView({ padding: '5%', maxZoom: 1.2, duration: 200 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rf, toast, onCycle]);
}

function Resizer({ width, setWidth }: { width: number; setWidth: (n: number) => void }) {
  const start = useRef<{ x: number; w: number } | null>(null);
  return (
    <div
      className="absolute top-0 left-0 z-10 h-full w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-accent/40"
      onPointerDown={(e) => {
        start.current = { x: e.clientX, w: width };
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        setWidth(Math.max(340, Math.min(window.innerWidth - 400, start.current.w + start.current.x - e.clientX)));
      }}
      onPointerUp={() => (start.current = null)}
      role="separator"
      aria-label="Resize panel"
    />
  );
}

/** the things of a smart home, in the order of the palette */
const HOME = THINGS.filter((k) => !k.part);
const PARTS = THINGS.filter((k) => k.part);
const GROUPS: { title: string; types: DeviceType[]; things?: ThingKind[] }[] = [
  { title: 'Network', types: ['router', 'switch', 'l3switch', 'hub', 'firewall', 'controller', 'bridge', 'repeater', 'sniffer'] },
  { title: 'Wireless', types: ['wrouter', 'ap', 'wlc'] },
  { title: 'End devices', types: ['pc', 'laptop', 'server', 'printer', 'ipphone', 'smartphone', 'tablet', 'ipcam', 'tv', 'analogphone', 'homevoip'] },
  { title: 'WAN', types: ['cloud', 'internet', 'dslmodem', 'cablemodem', 'splitter', 'celltower'] },
  { title: 'Smart home (IoT)', types: ['homegateway'], things: HOME },
  { title: 'Boards', types: ['mcu', 'sbc'], things: PARTS },
];

type PalettePos = 'auto' | 'left' | 'bottom';

/** Where the device palette sits: on the left, or at the bottom like Packet Tracer. 'auto' puts it
 *  at the bottom when the window is narrow (half a screen next to a video call). */
function usePalettePos(): { bottom: boolean; pos: PalettePos; setPos: (p: PalettePos) => void } {
  const [pos, setPos] = usePref<PalettePos>('palette.pos', 'auto');
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < NARROW_PX);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < NARROW_PX);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return { bottom: pos === 'bottom' || (pos === 'auto' && narrow), pos, setPos };
}
const NARROW_PX = 1000;

function DeviceButton({ t, small, onHover, thing }: { t: DeviceType; thing?: ThingKind; small?: boolean; onHover?: (label: string | null) => void }) {
  const placing = useSim((s) => s.placing);
  const set = useSim((s) => s.set);
  const locked = useLocked('devices');
  const tp = thing ? { label: thing.label, description: thing.about } : DEVICE_TEMPLATES.find((x) => x.type === t)!;
  const model = thing && `T-${thing.id}`;
  const chosen = placing?.type === t && placing.model === model;
  return (
    <button
      draggable={!locked}
      disabled={locked}
      onDragStart={(e) => {
        e.dataTransfer.setData('application/packetshala-device', t);
        if (model) e.dataTransfer.setData('application/packetshala-model', model);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={(e) => {
        const sticky = e.ctrlKey || e.metaKey;
        if (chosen && placing.sticky === sticky) return set({ placing: null });
        set({ placing: { type: t, sticky, model }, pendingConnect: null });
      }}
      onMouseEnter={() => onHover?.(`${tp.label}: ${tp.description}`)}
      onMouseLeave={() => onHover?.(null)}
      aria-pressed={chosen}
      title={`${tp.label}: ${tp.description}\nClick, then click the canvas. Ctrl+click to place many. Or drag onto the canvas.`}
      className={cx(
        'flex shrink-0 cursor-pointer flex-col items-center rounded-md border p-1 hover:border-line hover:bg-panel2 disabled:opacity-40',
        small && 'w-[62px]',
        chosen ? 'border-accent bg-accent/15' : 'border-transparent',
      )}
    >
      <DeviceIcon type={t} thing={thing?.id} size={small ? 28 : 34} />
      <span className="text-center text-[10.5px] leading-tight">{tp.label}</span>
    </button>
  );
}

/** devices saved with "Save as template" */
function TemplateButtons({ row }: { row?: boolean }) {
  const { list, save } = useTemplates();
  const placing = useSim((s) => s.placing);
  const set = useSim((s) => s.set);
  const locked = useLocked('devices');
  if (!list.length) return row ? <p className="p-2 text-xs text-muted">No templates yet. Set a device up, then press "Save as template" in its Info tab.</p> : null;
  return (
    <div className={row ? 'flex gap-1' : 'mb-2'}>
      {!row && <div className="mb-1 px-1 text-[10px] font-semibold tracking-wide text-muted uppercase">My templates</div>}
      <div className={row ? 'flex gap-1' : 'grid grid-cols-2 gap-1'}>
        {list.map((x) => (
          <div key={x.id} className="group/t relative">
            <button
              disabled={locked}
              onClick={(e) => set(placing?.tpl === x.id ? { placing: null } : { placing: { type: x.dev.type, sticky: e.ctrlKey || e.metaKey, tpl: x.id }, pendingConnect: null })}
              aria-pressed={placing?.tpl === x.id}
              title={`${x.name}: a ${x.dev.type} with its modules and configuration. Click, then click the canvas.`}
              className={cx('flex w-full cursor-pointer flex-col items-center rounded-md border p-1 hover:border-line hover:bg-panel2 disabled:opacity-40', row && 'w-[68px]', placing?.tpl === x.id ? 'border-accent bg-accent/15' : 'border-transparent')}
            >
              <DeviceIcon type={x.dev.type} size={row ? 28 : 34} pic={x.pic} />
              <span className="line-clamp-2 text-center text-[10.5px] leading-tight break-words hyphens-auto">{x.name}</span>
            </button>
            <button
              onClick={() => confirm(`Delete the template "${x.name}"?`) && save(list.filter((y) => y.id !== x.id))}
              aria-label={`Delete the template ${x.name}`}
              title="Delete the template"
              className="absolute top-0 right-0 hidden cursor-pointer rounded bg-panel p-0.5 text-muted group-hover/t:block hover:text-bad"
            >
              <X size={11} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function PaletteMoveButton({ to, onClick }: { to: 'left' | 'bottom'; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title={to === 'bottom' ? 'Move the devices and cables to the bottom (like Packet Tracer) for a wider canvas' : 'Move the devices and cables back to the left side'}
      aria-label={to === 'bottom' ? 'Move palette to the bottom' : 'Move palette to the left'}
      className="cursor-pointer rounded p-0.5 text-muted hover:bg-panel2 hover:text-fg"
    >
      {to === 'bottom' ? <PanelBottom size={14} /> : <PanelLeft size={14} />}
    </button>
  );
}

function Palette({ onMove }: { onMove: () => void }) {
  const [iot, setIot] = usePref('palette.iot', false);
  return (
    <aside className="w-[148px] shrink-0 overflow-y-auto border-r border-line bg-panel p-2 select-none">
      <div className="-mb-5 flex justify-end">
        <PaletteMoveButton to="bottom" onClick={onMove} />
      </div>
      <CablePicker />
      {GROUPS.map((g) => (
        <details key={g.title} className="group/g mb-2" open={!g.things || iot} onToggle={(e) => g.things && e.currentTarget.open && setIot(true)}>
          <summary className={cx('mb-1 list-none px-1 text-[10px] font-semibold tracking-wide text-muted uppercase', g.things ? 'flex cursor-pointer items-center justify-between hover:text-fg' : 'pointer-events-none')} tabIndex={g.things ? 0 : -1}>
            {g.title}
            {g.things && <ChevronDown size={12} className="group-open/g:rotate-180" />}
          </summary>
          <div className="grid grid-cols-2 gap-1">
            {g.types.map((t) => (
              <DeviceButton key={t} t={t} />
            ))}
            {g.things?.map((k) => <DeviceButton key={k.id} t="thing" thing={k} />)}
          </div>
        </details>
      ))}
      <TemplateButtons />
      <ModelPicker />
      <p className="px-1 text-[10.5px] leading-snug text-muted">Click a device, then the canvas. Ctrl+click = place many. Del deletes, Ctrl+Z undoes.</p>
    </aside>
  );
}

const BOTTOM_TABS = ['Connections', ...GROUPS.map((g) => g.title), 'My templates', 'Models'] as const;
type BottomTab = (typeof BOTTOM_TABS)[number];

function TabIcon({ tab }: { tab: BottomTab }) {
  if (tab === 'Connections') return <CableIcon id="auto" />;
  if (tab === 'My templates') return <Bookmark size={20} className="text-muted" />;
  if (tab === 'Models') return <Cpu size={20} className="text-muted" />;
  const g = GROUPS.find((x) => x.title === tab)!;
  return <DeviceIcon type={g.types[0]} size={24} />;
}

/** Packet Tracer style bar under the canvas: categories on the left, their items on the right. */
function BottomPalette({ onMove }: { onMove: () => void }) {
  const [tab, setTab] = usePref<BottomTab>('palette.tab', 'Network');
  const [hover, setHover] = useState<string | null>(null);
  const cable = useSim((s) => s.cable);
  const placing = useSim((s) => s.placing);
  const cur = BOTTOM_TABS.includes(tab) ? tab : 'Network';
  const chosen =
    hover ??
    (cur === 'Connections'
      ? CABLE_CHOICES.find((c) => c.id === cable)?.label
      : placing && placing.type !== 'note'
        ? `${DEVICE_TEMPLATES.find((x) => x.type === placing.type)?.label}: click the canvas to place it`
        : cur === 'Models'
          ? 'Model used for new devices (change an existing device in its Physical tab)'
          : 'Click a device, then the canvas. Ctrl+click = place many. Or drag it onto the canvas.');
  return (
    <div className="flex h-[100px] shrink-0 border-t border-line bg-panel" aria-label="Devices and cables">
      <div className="flex shrink-0 flex-col border-r border-line p-1">
        <div className="grid grid-cols-4 gap-0.5" role="tablist">
          {BOTTOM_TABS.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={cur === t}
              onClick={() => setTab(t)}
              title={t}
              aria-label={t}
              className={cx('flex h-[34px] w-[38px] cursor-pointer items-center justify-center rounded-md border', cur === t ? 'border-accent bg-accent/15' : 'border-transparent hover:border-line hover:bg-panel2')}
            >
              <TabIcon tab={t} />
            </button>
          ))}
          <div className="flex items-center justify-center">
            <PaletteMoveButton to="left" onClick={onMove} />
          </div>
        </div>
        <div className="mt-auto truncate px-1 text-[10.5px] font-semibold tracking-wide text-muted uppercase">{cur}</div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 items-start gap-1 overflow-x-auto p-1">
          {cur === 'Connections' && <CableButtons onHover={setHover} row />}
          {GROUPS.filter((g) => g.title === cur).flatMap((g) => [...g.types.map((t) => <DeviceButton key={t} t={t} small onHover={setHover} />), ...(g.things ?? []).map((k) => <DeviceButton key={k.id} t="thing" thing={k} small onHover={setHover} />)])}
          {cur === 'My templates' && <TemplateButtons row />}
          {cur === 'Models' && <ModelPicker compact />}
        </div>
        <div className="truncate border-t border-line px-2 py-0.5 text-center text-[11px] text-muted">{chosen}</div>
      </div>
    </div>
  );
}

function CableIcon({ id }: { id: CableType | 'auto' }) {
  const red = '#d0453a';
  const st: Record<string, ReactNode> = {
    auto: <path d="M17 3 L8 15 h6 l-3 10 L21 11 h-6 z" fill="#f2a516" stroke="#c2410c" strokeWidth={1} />,
    console: <path d="M5 23 C 6 10, 14 6, 23 5" stroke="#38bdf8" strokeWidth={2.4} fill="none" />,
    'usb-console': (
      <>
        <path d="M5 23 C 6 10, 14 6, 23 5" stroke="#a78bfa" strokeWidth={2.4} fill="none" />
        <text x={14} y={25} fontSize={7} fill="currentColor">USB</text>
      </>
    ),
    'copper-straight': <path d="M5 23 L23 5" stroke="currentColor" strokeWidth={2.4} />,
    'copper-cross': <path d="M5 23 L23 5" stroke="currentColor" strokeWidth={2.4} strokeDasharray="4 3" />,
    'fiber-sm': (
      <>
        <path d="M5 23 L21 7" stroke="#e08a1e" strokeWidth={2.4} />
        <text x={19} y={25} fontSize={8} fill="currentColor">S</text>
      </>
    ),
    'fiber-mm': (
      <>
        <path d="M5 23 L21 7" stroke="#e08a1e" strokeWidth={2.4} />
        <text x={18} y={25} fontSize={8} fill="currentColor">M</text>
      </>
    ),
    'serial-dce': (
      <>
        <path d="M6 22 L14 14 L10 12 L20 5" stroke={red} strokeWidth={2.4} fill="none" />
        <circle cx={21} cy={21} r={4} fill="none" stroke="currentColor" strokeWidth={1.2} />
        <path d="M21 18.5 V21 H23" stroke="currentColor" strokeWidth={1.1} fill="none" />
      </>
    ),
    'serial-dte': <path d="M6 22 L14 14 L10 12 L20 5" stroke={red} strokeWidth={2.4} fill="none" />,
    phone: (
      <>
        <path d="M5 22 Q12 4 22 9" stroke="#c9a227" strokeWidth={2.2} fill="none" />
        <rect x={17} y={14} width={8} height={9} rx={1.5} stroke="currentColor" strokeWidth={1.2} fill="none" />
      </>
    ),
    coax: (
      <>
        <path d="M5 23 L20 8" stroke="#3b82f6" strokeWidth={3} />
        <circle cx={21} cy={7} r={3.2} stroke="currentColor" strokeWidth={1.2} fill="none" />
      </>
    ),
    iot: <path d="M4 21c4 0 4-14 9-14s4 12 10 12" stroke="#e879a6" strokeWidth={2.4} fill="none" />,
    octal: <path d="M4 14 H12 M12 14 L23 5 M12 14 L24 11 M12 14 L24 17 M12 14 L23 23" stroke="#2dd4bf" strokeWidth={1.6} fill="none" />,
  };
  return (
    <svg viewBox="0 0 28 28" width={26} height={26} aria-hidden>
      {st[id]}
    </svg>
  );
}

function CableButtons({ onHover, row }: { onHover: (id: string | null) => void; row?: boolean }) {
  const pending = useSim((s) => s.pendingConnect);
  const cable = useSim((s) => s.cable);
  const set = useSim((s) => s.set);
  return (
    <div className={row ? 'flex shrink-0 gap-1' : 'grid grid-cols-3 gap-1'}>
      {CABLE_CHOICES.map((c) => {
        const active = !!pending && cable === c.id;
        return (
          <button
            key={c.id}
            onClick={(e) => set(active ? { pendingConnect: null } : { cable: c.id, placing: null, pendingConnect: { a: '', b: '', sticky: e.ctrlKey || e.metaKey } })}
            onMouseEnter={() => onHover(row ? c.label : c.id)}
            onMouseLeave={() => onHover(null)}
            title={`${c.label}: ${c.help}\nCtrl+click to connect several pairs in a row.`}
            aria-label={c.label}
            aria-pressed={active}
            className={cx('flex shrink-0 cursor-pointer items-center justify-center rounded-md border p-0.5', row && 'h-[40px] w-[40px]', active ? 'border-accent bg-accent/15' : 'border-line bg-panel2 hover:border-accent/60')}
          >
            <CableIcon id={c.id} />
          </button>
        );
      })}
    </div>
  );
}

function CablePicker() {
  const cable = useSim((s) => s.cable);
  const [hover, setHover] = useState<string | null>(null);
  const shown = CABLE_CHOICES.find((c) => c.id === (hover ?? cable))!;
  return (
    <div className="mb-2">
      <div className="mb-1 px-1 text-[10px] font-semibold tracking-wide text-muted uppercase">Connections</div>
      <CableButtons onHover={setHover} />
      <div className="mt-1 rounded border border-line px-1 py-0.5 text-center text-[10.5px] leading-tight">{shown.label}</div>
    </div>
  );
}

function ModelPicker({ compact }: { compact?: boolean } = {}) {
  const newModels = useSim((s) => s.newModels);
  const set = useSim((s) => s.set);
  const [type, setType] = useState<HwType>('router');
  const cls = 'mt-0.5 w-full rounded border border-line bg-panel2 px-1 py-0.5 text-[11px] text-fg';
  return (
    <div className={compact ? 'flex shrink-0 gap-2 p-1' : 'mb-2 rounded-md border border-line p-1.5'}>
      {!compact && <div className="mb-1 text-[10px] font-semibold tracking-wide text-muted uppercase">Model for new devices</div>}
      <label className={cx('mb-1 block text-[10.5px] text-muted', compact && 'w-[190px]')}>
        Device
        <select value={type} onChange={(e) => setType(e.target.value as HwType)} className={cls} aria-label="Device type for model">
          {(Object.keys(TYPE_LABEL) as HwType[]).map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]} ({modelsFor(t).length})
            </option>
          ))}
        </select>
      </label>
      <label className={cx('mb-1 block text-[10.5px] text-muted', compact && 'w-[190px]')}>
        Model
        <select value={newModels[type]} onChange={(e) => set({ newModels: { ...newModels, [type]: e.target.value } })} className={cls} aria-label="Model for new devices">
          {modelsFor(type).map((m) => (
            <option key={m.id} value={m.id} title={m.name}>
              {m.name.replace(/^(Cisco|Dell|HP|HPE|Lenovo|Brother|Hikvision|Axis|Linksys|TP-Link) /, '')} ({m.year})
            </option>
          ))}
        </select>
      </label>
      {!compact && <p className="text-[10px] leading-snug text-muted">Change an existing device in its Physical tab.</p>}
    </div>
  );
}

function Toolbar({ onFlow, flowOpen }: { onFlow: () => void; flowOpen: boolean }) {
  const nav = useNavigate();
  const topo = useSim((s) => s.topo);
  const load = useSim((s) => s.load);
  const projectId = useSim((s) => s.projectId);
  const projectName = useSim((s) => s.projectName);
  const setProject = useSim((s) => s.setProject);
  const dirty = useSim((s) => s.dirty);
  const mission = useSim((s) => s.mission);
  const backendOk = useApp((s) => s.backendOk);
  const toast = useApp((s) => s.toast);
  const phone = usePhone();
  const [openList, setOpenList] = useState(false);
  const [saveAs, setSaveAs] = useState(false);
  const [name, setName] = useState(projectName);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = async (asNew: boolean, nm = projectName) => {
    if (!backendOk) return toast('Backend not running - use Export to save a file instead', 'error');
    try {
      writeDiary();
      const data = fileTopo(topo);
      if (projectId && !asNew) {
        await api.updateProject(projectId, { name: nm, data });
        setProject(projectId, nm);
      } else {
        const p = await api.createProject({ name: nm, data, kind: 'topology' });
        setProject(p.id, p.name);
      }
      toast(`Saved "${nm}"`, 'ok');
      api.event('project_saved', String(projectId ?? ''), nm);
    } catch (e) {
      toast(`Save failed: ${(e as Error).message}`, 'error');
    }
  };

  const saveNow = () => (projectId ? save(false) : (setName(projectName), setSaveAs(true)));
  const saveRef = useRef(saveNow);
  saveRef.current = saveNow;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault(); // not the browser's "save page"
      if (!document.querySelector('[aria-modal="true"]')) saveRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const fresh = () => {
    if (dirty && !confirm('Discard unsaved changes and start a new network?')) return;
    load(emptyTopology(), { projectId: null, projectName: 'Untitled network', mission: null });
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-panel px-3 py-1.5 select-none max-md:flex-nowrap max-md:overflow-x-auto max-md:px-1.5">
      <button className="hidden shrink-0 cursor-pointer rounded-md p-1.5 text-muted max-md:block" aria-label="Menu" onClick={() => useMenu.getState().setOpen(true)}>
        <Menu size={20} />
      </button>
      <div className="mr-2 min-w-0 max-md:max-w-[130px] max-md:min-w-[90px]">
        <div className="truncate text-sm font-semibold">
          {projectName}
          {dirty && <span className="text-muted"> •</span>}
        </div>
        <div className="truncate text-[11px] text-muted">
          {Object.keys(topo.devices).length} devices · {topo.links.length} links {projectId ? `· project #${projectId}` : '· not saved to library'} {mission ? `· ${mission.kind}` : ''}
        </div>
      </div>
      <Button size="sm" onClick={fresh} title="New empty network">
        <FilePlus2 size={14} /> <span className="max-md:hidden">New</span>
      </Button>
      <Button size="sm" onClick={() => setOpenList(true)} title="Open a saved project">
        <FolderOpen size={14} /> <span className="max-md:hidden">Open</span>
      </Button>
      <Button size="sm" onClick={saveNow} title="Save project (Ctrl+S)">
        <Save size={14} /> <span className="max-md:hidden">Save</span>
      </Button>
      <Button size="sm" onClick={() => (setName(projectName + ' copy'), setSaveAs(true))} title="Save as a new project">
        <SaveAll size={14} /> <span className="max-md:hidden">Save as</span>
      </Button>
      <Button size="sm" onClick={() => (writeDiary(), download(`${projectName.replace(/[^\w-]+/g, '_')}.packetshala.json`, JSON.stringify({ app: 'PacketShala', type: 'topology', name: projectName, topology: fileTopo(topo) }, null, 1)))} title="Export to a .json file">
        <Download size={14} /> <span className="max-md:hidden">Export</span>
      </Button>
      <Button size="sm" onClick={() => fileRef.current?.click()} title="Import a PacketShala .json file (Packet Tracer .pkt files cannot be opened)">
        <Upload size={14} /> <span className="max-md:hidden">Import</span>
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json,.pkt,.pka"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (/\.(pkt|pka)$/i.test(f.name)) {
            // Packet Tracer files are encrypted in a Cisco format that PacketShala cannot read
            toast(
              `${f.name} is a Packet Tracer file. PacketShala cannot open .pkt / .pka files: they are encrypted in Cisco's own format. Build the same network here, then in Packet Tracer copy each device's "show running-config" and paste it into the PacketShala CLI (all lines run one after another).`,
              'error',
            );
            return;
          }
          try {
            const j = JSON.parse(await f.text());
            if (j.packetshalaLab) {
              const r = await importLab(JSON.stringify(j));
              toast(`Lab "${r.lab.title}" imported: press Start`, 'ok');
              nav('/labs/my');
              return;
            }
            if (j.packetshalaResult) throw new Error('this is the result of a student. Open your lab (Labs → My labs → Edit) and import it there');
            const t = j.topology ?? j;
            if (!validateTopology(t)) throw new Error('not a PacketShala topology file');
            load(t, { projectId: null, projectName: j.name || f.name.replace(/\.json$/, ''), mission: null });
            toast('Topology imported', 'ok');
          } catch (err) {
            toast(`Import failed: ${(err as Error).message}`, 'error');
          }
        }}
      />
      {!mission && <ShareButton />}
      <MultiuserButton />
      {!mission && (
        <Button
          size="sm"
          disabled={!Object.keys(topo.devices).length}
          onClick={() =>
            labFromSimulator()
              .then((id) => nav(`/labs/make/${id}`))
              .catch((e) => toast((e as Error).message, 'error'))
          }
          title="Make a lab from this network: PacketShala checks the work of your students"
        >
          <FlaskConical size={14} /> <span className="max-md:hidden">Make a lab</span>
        </Button>
      )}
      <UndoRedo />
      <div className="ml-auto" />
      <AssistantButton compact iconOnly={phone} />
      <Button size="sm" variant={flowOpen ? 'primary' : 'default'} onClick={onFlow} title="Packet flow / simulation panel">
        <Zap size={14} /> <span className="max-md:hidden">Packet flow</span>
      </Button>
      <ProjectList open={openList} onClose={() => setOpenList(false)} />
      <Modal open={saveAs} onClose={() => setSaveAs(false)} title="Save project">
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && name.trim() && (save(true, name.trim()), setSaveAs(false))} />
        <div className="mt-3 flex justify-end gap-2">
          <Button onClick={() => setSaveAs(false)}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={() => (save(true, name.trim()), setSaveAs(false))}>
            Save
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function UndoRedo() {
  const past = useSim((s) => s.past.length);
  const future = useSim((s) => s.future.length);
  const undo = useSim((s) => s.undo);
  const redo = useSim((s) => s.redo);
  return (
    <>
      <Button size="sm" onClick={undo} disabled={!past} title="Undo (Ctrl+Z)" aria-label="Undo">
        <Undo2 size={14} />
      </Button>
      <Button size="sm" onClick={redo} disabled={!future} title="Redo (Ctrl+Y)" aria-label="Redo">
        <Redo2 size={14} />
      </Button>
    </>
  );
}

function ProjectList({ open, onClose }: { open: boolean; onClose: () => void }) {
  const load = useSim((s) => s.load);
  const dirty = useSim((s) => s.dirty);
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<ProjectMeta[] | null>(null);
  const [err, setErr] = useState('');
  const refresh = () =>
    api
      .projects()
      .then((l) => setList(l.filter((p) => p.kind !== 'lab')))
      .catch((e) => setErr(e.message));
  useEffect(() => {
    if (open) refresh();
  }, [open]);
  const openP = async (id: number) => {
    if (dirty && !confirm('Discard unsaved changes?')) return;
    try {
      const p = await api.project(id);
      if (!validateTopology(p.data)) throw new Error('project data is not a topology');
      load(p.data as Topology, { projectId: p.id, projectName: p.name, mission: null });
      onClose();
    } catch (e) {
      toast(`Open failed: ${(e as Error).message}`, 'error');
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Saved projects" wide>
      {err && <p className="text-bad">{err}</p>}
      {list && list.length === 0 && <Empty>No saved projects yet. Build a network and press Save.</Empty>}
      <div className="divide-y divide-line">
        {list?.map((p) => (
          <div key={p.id} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{p.name}</div>
              <div className="text-xs text-muted">
                {p.devices} devices · {p.links} links · {p.kind} · updated {new Date(p.updated_at + 'Z').toLocaleString()}
              </div>
            </div>
            <Button size="sm" variant="primary" onClick={() => openP(p.id)}>
              Open
            </Button>
            <Button size="sm" onClick={() => api.duplicateProject(p.id).then(refresh)} title="Duplicate">
              <Copy size={13} />
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                if (confirm(`Delete project "${p.name}"?`)) api.deleteProject(p.id).then(refresh);
              }}
              title="Delete"
            >
              <Trash2 size={13} />
            </Button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

export const _unused = cx;
