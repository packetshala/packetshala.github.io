// Drawing kit for the Physical view: colours, connectors, LEDs, power parts and the
// zoom lens. Every hoverable part reports a HoverInfo (title + rows) for the card.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Device } from '../../../engine/types';
import type { AuxType, HwModel, HwState, PortSpec } from '../../../engine/hardware';

export type Led = 'up' | 'warn' | 'off';
export interface HoverInfo {
  title: string;
  rows: [string, string][];
}
export interface PortInfo {
  spec: PortSpec;
  led: Led;
  status: string;
  peer?: { device: string; iface: string; cable: string; cableColor: string };
  rows: [string, string][];
}

/** Everything a panel drawer needs. */
export interface PanelCtx {
  dev: Device;
  model: HwModel;
  hw: HwState;
  ports: PortSpec[];
  infos: Map<string, PortInfo>;
  live: boolean;
  selPort: string | null;
  selSlot: string | null;
  consoles: Record<string, string>; // management port -> PC name
  onPort: (n: string) => void;
  onSlot: (s: string) => void;
  onPower: () => void;
  hover: (i: HoverInfo | null) => void;
}
export interface Drawing {
  W: number;
  H: number;
  content: ReactNode;
}

export const C = {
  chassis: '#2a323d',
  chassisEdge: '#46505e',
  plate: '#1d232b',
  port: '#0b0d10',
  portEdge: '#5b6573',
  text: '#c9d2dd',
  dim: '#8793a1',
  slot: '#232a33',
  module: '#3a4350',
  ledOff: '#3a3f47',
  ledUp: '#2fbf55',
  ledWarn: '#e0a030',
  sel: '#3b82f6',
  light: '#d7dde5',
  lightEdge: '#9aa4b1',
};
export const LED: Record<Led, string> = { up: C.ledUp, warn: C.ledWarn, off: C.ledOff };

export function portSize(p: PortSpec) {
  switch (p.connector) {
    case 'SFP':
      return { w: 24, h: 14 };
    case 'Smart Serial':
      return { w: 28, h: 13 };
    case 'DB-60':
      return { w: 38, h: 15 };
    case 'Antenna':
      return { w: 22, h: 22 };
    default:
      return { w: 22, h: 18 };
  }
}

export function Label({ x, y, children, size = 8.5, anchor = 'middle', fill = C.text, weight }: { x: number; y: number; children: ReactNode; size?: number; anchor?: 'start' | 'middle' | 'end'; fill?: string; weight?: number }) {
  return (
    <text x={x} y={y} fontSize={size} textAnchor={anchor} fill={fill} fontFamily="ui-sans-serif, system-ui, sans-serif" fontWeight={weight} style={{ pointerEvents: 'none', userSelect: 'none' }}>
      {children}
    </text>
  );
}

/** Wrapper that reports hover info for any part. */
export function Hot({ ctx, info, children, onClick, label }: { ctx: PanelCtx; info: HoverInfo; children: ReactNode; onClick?: () => void; label?: string }) {
  return (
    <g onMouseEnter={() => ctx.hover(info)} onMouseLeave={() => ctx.hover(null)} onClick={onClick} style={{ cursor: onClick ? 'pointer' : 'help' }} role={onClick ? 'button' : undefined} aria-label={label ?? info.title}>
      {children}
    </g>
  );
}

export function staticPortInfo(spec: PortSpec): PortInfo {
  const rows: [string, string][] = [
    ['Interface', spec.simulated === false ? 'not simulated in PacketShala' : spec.name],
    ['Printed label', spec.label ?? spec.name],
    ['Connector', `${spec.connector} · ${spec.speed}`],
  ];
  if (spec.module) rows.push(['Module', `${spec.module} in slot ${spec.slot}`]);
  if (spec.simulated === false) rows.push(['In PacketShala', 'Drawn because the real device has it; it cannot take a cable.']);
  return { spec, led: 'off', status: '', rows };
}

export function portHover(ctx: PanelCtx, spec: PortSpec): HoverInfo {
  const i = ctx.infos.get(spec.name) ?? staticPortInfo(spec);
  return { title: spec.label && spec.label !== spec.name ? `${spec.label} - ${spec.simulated === false ? 'not simulated' : spec.name}` : spec.name, rows: i.rows };
}

export function PortShape({ ctx, x, y, p, ledBelow }: { ctx: PanelCtx; x: number; y: number; p: PortSpec; ledBelow?: boolean }) {
  const { w, h } = portSize(p);
  const info = ctx.infos.get(p.name);
  const selected = ctx.selPort === p.name;
  const dead = p.simulated === false;
  const ledY = ledBelow ? y + h + 2 : y - 5;
  const stroke = selected ? C.sel : C.portEdge;
  const sw = selected ? 1.6 : 0.8;
  let body: ReactNode;
  if (p.kind === 'wireless') {
    body = (
      <g>
        <rect x={x} y={y} width={w} height={h} rx={3} fill={C.plate} stroke={stroke} strokeWidth={sw} />
        {[4, 7, 10].map((r) => (
          <path key={r} d={`M${x + w / 2 - r} ${y + 15 - r * 0.6} A ${r} ${r} 0 0 1 ${x + w / 2 + r} ${y + 15 - r * 0.6}`} stroke={info?.led === 'up' ? C.ledUp : C.dim} strokeWidth={1.2} fill="none" />
        ))}
        <circle cx={x + w / 2} cy={y + 16} r={1.8} fill={C.text} />
      </g>
    );
  } else if (p.connector === 'RJ-45') {
    body = <path d={`M${x} ${y} h${w} v${h - 4} h-5 v4 h-${w - 10} v-4 h-5 z`} fill={dead ? '#1b1f25' : C.port} stroke={stroke} strokeWidth={sw} strokeDasharray={dead ? '2 2' : undefined} />;
  } else if (p.connector === 'Smart Serial' || p.connector === 'DB-60') {
    body = <path d={`M${x} ${y} h${w} l-3 ${h} h-${w - 6} z`} fill={C.port} stroke={stroke} strokeWidth={sw} />;
  } else {
    body = <rect x={x} y={y} width={w} height={h} rx={1} fill={C.port} stroke={stroke} strokeWidth={sw} />;
  }
  return (
    <Hot ctx={ctx} info={portHover(ctx, p)} onClick={dead ? undefined : () => ctx.onPort(p.name)} label={`${p.name}: ${info?.status ?? ''}`}>
      <rect x={x - 3} y={y - 7} width={w + 6} height={h + 14} fill="transparent" />
      {body}
      {info?.peer && p.kind !== 'wireless' && <rect x={x + 3} y={y + 2} width={w - 6} height={h - 6} rx={1} fill={info.peer.cableColor === 'var(--c-fg)' ? '#9aa4b1' : info.peer.cableColor} opacity={0.9} />}
      {!dead && p.kind !== 'wireless' && <rect x={x + 2} y={ledY} width={6} height={3} rx={1} fill={LED[info?.led ?? 'off']} />}
    </Hot>
  );
}

// ---------------------------------------------------------------------------
// non-network connectors
// ---------------------------------------------------------------------------
export const AUX_INFO: Record<AuxType, { name: string; purpose: string; w: number }> = {
  usb: { name: 'USB type-A', purpose: 'Keyboard, mouse, flash drive or printer.', w: 18 },
  usbc: { name: 'USB type-C', purpose: 'Charging, docking station, display and data.', w: 14 },
  usbb: { name: 'USB type-B', purpose: 'Direct USB connection from one PC (instead of the network).', w: 14 },
  hdmi: { name: 'HDMI', purpose: 'Monitor or projector.', w: 20 },
  dp: { name: 'DisplayPort', purpose: 'Monitor.', w: 18 },
  vga: { name: 'VGA (DE-15)', purpose: 'Older analogue monitor / KVM console.', w: 28 },
  audio: { name: '3.5 mm audio', purpose: 'Speakers or headset.', w: 10 },
  serial: { name: 'Serial DB-9 (RS-232)', purpose: 'Legacy serial devices; on PCs this is where a console (rollover) cable to a router plugs in.', w: 26 },
  console: { name: 'Console', purpose: 'Management access to the CLI.', w: 22 },
  rj45: { name: 'RJ-45', purpose: 'Network or management.', w: 22 },
  reset: { name: 'Reset button', purpose: 'Hold to reboot or restore factory settings.', w: 10 },
  wps: { name: 'WPS / Reset button', purpose: 'Wi-Fi Protected Setup push-button; long press resets the router.', w: 10 },
};

export function AuxShape({ ctx, x, y, type, label, note }: { ctx: PanelCtx; x: number; y: number; type: AuxType; label: string; note?: string }) {
  const a = AUX_INFO[type];
  let g: ReactNode;
  switch (type) {
    case 'usb':
      g = <rect x={x} y={y + 5} width={18} height={8} rx={1} fill={C.port} stroke={C.portEdge} strokeWidth={0.8} />;
      break;
    case 'usbc':
      g = <rect x={x} y={y + 6} width={14} height={6} rx={3} fill={C.port} stroke={C.portEdge} strokeWidth={0.8} />;
      break;
    case 'usbb':
      g = <path d={`M${x} ${y + 3} h14 v12 h-14 v-9 l2 -3 z`} fill={C.port} stroke={C.portEdge} strokeWidth={0.8} />;
      break;
    case 'hdmi':
      g = <path d={`M${x} ${y + 5} h20 v4 l-3 3 h-14 l-3 -3 z`} fill={C.port} stroke={C.portEdge} strokeWidth={0.8} />;
      break;
    case 'dp':
      g = <path d={`M${x} ${y + 5} h18 v7 h-15 l-3 -3 z`} fill={C.port} stroke={C.portEdge} strokeWidth={0.8} />;
      break;
    case 'vga':
    case 'serial':
      g = (
        <g>
          <path d={`M${x} ${y + 3} h${a.w} l-3 11 h-${a.w - 6} z`} fill={type === 'vga' ? '#1e3a8a' : '#0f766e'} stroke={C.portEdge} strokeWidth={0.8} />
          {Array.from({ length: type === 'vga' ? 5 : 4 }, (_, k) => (
            <circle key={k} cx={x + 6 + k * ((a.w - 12) / (type === 'vga' ? 4 : 3))} cy={y + 8} r={0.9} fill={C.text} />
          ))}
        </g>
      );
      break;
    case 'audio':
      g = (
        <g>
          <circle cx={x + 5} cy={y + 9} r={5} fill="#65a30d" stroke={C.portEdge} strokeWidth={0.8} />
          <circle cx={x + 5} cy={y + 9} r={1.8} fill={C.port} />
        </g>
      );
      break;
    case 'reset':
    case 'wps':
      g = <circle cx={x + 5} cy={y + 9} r={3.5} fill={C.port} stroke={C.portEdge} strokeWidth={0.8} />;
      break;
    default:
      g = <rect x={x} y={y} width={22} height={18} rx={1} fill={C.port} stroke={C.portEdge} strokeWidth={0.8} />;
  }
  return (
    <Hot
      ctx={ctx}
      info={{
        title: label,
        rows: [
          ['Connector', a.name],
          ['Used for', note ?? a.purpose],
          ['In PacketShala', 'Not simulated - drawn so the panel matches the real device.'],
        ],
      }}
    >
      <rect x={x - 3} y={y - 2} width={a.w + 6} height={24} fill="transparent" />
      {g}
    </Hot>
  );
}

/** Console / management ports of routers, switches and firewalls. */
export function MgmtPort({ ctx, x, y, name }: { ctx: PanelCtx; x: number; y: number; name: string }) {
  const usb = name.startsWith('USB');
  const isConsole = name.startsWith('Console') || name.startsWith('USB Console');
  const key = name.startsWith('USB Console') ? 'USB Console' : name.startsWith('Console') ? 'Console' : name;
  const plug = ctx.consoles[key];
  const rows: [string, string][] = [
    ['Connector', usb ? 'USB mini-B' : 'RJ-45'],
    ['Used for', isConsole ? 'Out-of-band CLI access. Plug a console cable from a PC, then open the PC Terminal tab (9600 8N1).' : name.startsWith('AUX') ? 'Auxiliary port - remote CLI access through a modem (legacy).' : 'Dedicated management Ethernet port.'],
  ];
  if (isConsole) rows.push(['Cable', plug ? `${usb ? 'USB console' : 'Console (rollover)'} cable from ${plug}` : 'nothing connected']);
  else rows.push(['In PacketShala', 'Not simulated - use the console or a data port.']);
  return (
    <Hot ctx={ctx} info={{ title: name, rows }}>
      <rect x={x - 3} y={y - 4} width={28} height={36} fill="transparent" />
      {usb ? <rect x={x + 5} y={y + 6} width={14} height={6} rx={1} fill={C.port} stroke={C.portEdge} strokeWidth={0.8} /> : <rect x={x} y={y} width={22} height={18} rx={1} fill={C.port} stroke={name.startsWith('Console') ? '#4a90d9' : C.portEdge} strokeWidth={1.2} />}
      {plug && <rect x={usb ? x + 7 : x + 4} y={usb ? y + 7 : y + 3} width={usb ? 10 : 14} height={usb ? 4 : 10} rx={1} fill={usb ? '#a78bfa' : '#38bdf8'} />}
      <Label x={x + 11} y={y + 28} size={7.5} fill={C.dim}>
        {name.startsWith('USB Console') ? 'USB CON' : name.split(' ')[0].toUpperCase()}
      </Label>
    </Hot>
  );
}

export function StatusLed({ ctx, x, y, label, on, meaning }: { ctx: PanelCtx; x: number; y: number; label: string; on: boolean; meaning: string }) {
  return (
    <Hot ctx={ctx} info={{ title: `${label} LED`, rows: [['State', on ? 'green - on' : 'off'], ['Meaning', meaning]] }}>
      <circle cx={x} cy={y} r={6} fill="transparent" />
      <circle cx={x} cy={y} r={2.6} fill={on ? C.ledUp : C.ledOff} />
      <Label x={x} y={y + 10} size={7} fill={C.dim}>
        {label}
      </Label>
    </Hot>
  );
}

const POWER_TEXT: Record<string, string> = {
  rocker: 'Rocker power switch with IEC power inlet.',
  cord: 'IEC power inlet (no switch: the device is on when the cord is plugged in).',
  iec: 'IEC power inlet with power supply.',
  dc: 'DC barrel jack from an external power adapter.',
  poe: 'Powered over Ethernet (PoE) from the switch port it is connected to.',
  psu2: 'Two redundant hot-plug power supplies.',
  battery: 'Battery plus USB-C / barrel charger.',
};

export function PowerPart({ ctx, x, y, style, on }: { ctx: PanelCtx; x: number; y: number; style: string; on: boolean }) {
  const ios = ctx.dev.type === 'router' || ctx.dev.type === 'switch' || ctx.dev.type === 'l3switch' || ctx.dev.type === 'firewall';
  const info: HoverInfo = {
    title: 'Power',
    rows: [
      ['Hardware', POWER_TEXT[style] ?? 'Power input'],
      ['State', on ? 'ON' : 'OFF'],
      ['Click', on ? (ios ? 'Power off. Unsaved running-config is lost at the next boot.' : 'Power off - all links of this device go down.') : ios ? 'Power on - boots from the startup-config.' : 'Power on.'],
    ],
  };
  let g: ReactNode;
  if (style === 'rocker') {
    g = (
      <>
        <rect x={x} y={y} width={22} height={36} rx={2} fill="#111" stroke={C.portEdge} />
        <rect x={x + 3} y={on ? y + 3 : y + 17} width={16} height={16} rx={1} fill={on ? '#4b5563' : '#374151'} />
        <Label x={x + 11} y={on ? y + 14 : y + 28} size={7}>
          {on ? 'I' : 'O'}
        </Label>
        <rect x={x + 28} y={y + 4} width={28} height={28} rx={3} fill="#111" stroke={C.portEdge} />
        <rect x={x + 35} y={y + 10} width={14} height={16} rx={1} fill="#222" />
      </>
    );
  } else if (style === 'psu2') {
    g = (
      <>
        {[0, 1].map((k) => (
          <g key={k}>
            <rect x={x + k * 34} y={y} width={30} height={40} rx={2} fill="#151a20" stroke={C.portEdge} />
            {Array.from({ length: 4 }, (_, r) => (
              <path key={r} d={`M${x + k * 34 + 4} ${y + 6 + r * 4} h22`} stroke="#3a424d" />
            ))}
            <rect x={x + k * 34 + 8} y={y + 24} width={14} height={11} rx={1} fill="#222" stroke={C.portEdge} />
            <circle cx={x + k * 34 + 26} cy={y + 5} r={1.8} fill={on ? C.ledUp : C.ledOff} />
          </g>
        ))}
      </>
    );
  } else if (style === 'dc' || style === 'battery') {
    g = (
      <>
        <circle cx={x + 12} cy={y + 16} r={8} fill="#111" stroke={C.portEdge} />
        <circle cx={x + 12} cy={y + 16} r={2.5} fill={C.portEdge} />
        {style === 'battery' && <rect x={x + 26} y={y + 9} width={22} height={13} rx={2} fill="none" stroke={on ? C.ledUp : C.dim} strokeWidth={1.2} />}
        {style === 'battery' && <rect x={x + 28} y={y + 11} width={on ? 16 : 3} height={9} fill={on ? C.ledUp : C.dim} />}
      </>
    );
  } else if (style === 'poe') {
    g = (
      <>
        <path d={`M${x + 6} ${y + 4} l-5 14 h7 l-3 14 l12 -18 h-7 l4 -10 z`} fill={on ? '#f2a516' : C.ledOff} />
        <Label x={x + 26} y={y + 20} size={7.5} anchor="start" fill={C.dim}>
          PoE
        </Label>
      </>
    );
  } else {
    g = (
      <>
        <rect x={x} y={y + 4} width={28} height={28} rx={3} fill="#111" stroke={C.portEdge} />
        <rect x={x + 7} y={y + 10} width={14} height={16} rx={1} fill={on ? '#555' : '#222'} />
      </>
    );
  }
  return (
    <Hot ctx={ctx} info={info} onClick={ctx.live ? ctx.onPower : undefined} label={on ? 'Power off' : 'Power on'}>
      <rect x={x - 3} y={y - 3} width={66} height={48} fill="transparent" />
      {g}
      <Label x={x + 28} y={y + 54} size={7.5} fill={on ? C.ledUp : C.dim}>
        POWER {on ? 'ON' : 'OFF'}
      </Label>
    </Hot>
  );
}

// ---------------------------------------------------------------------------
// zoom lens + hover card
// ---------------------------------------------------------------------------
const ZOOM_LEVELS = [1.5, 2, 3];
const ZOOM_KEY = 'netlab.zoom';
function savedZoom(): number {
  const v = Number(typeof localStorage !== 'undefined' ? localStorage.getItem(ZOOM_KEY) : 0);
  return ZOOM_LEVELS.includes(v) ? v : 0;
}

/** Drawing + hover card. The magnifier is off until the user picks a zoom level. */
export function ZoomView({ W, H, render, tall, footer }: { W: number; H: number; render: (hover: (i: HoverInfo | null) => void) => ReactNode; tall?: boolean; footer?: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [m, setM] = useState<{ x: number; y: number; px: number; py: number } | null>(null);
  const [info, setInfo] = useState<HoverInfo | null>(null);
  const [Z, setZ] = useState(savedZoom);
  useEffect(() => {
    const on = (e: Event) => setZ((e as CustomEvent<number>).detail);
    window.addEventListener('packetshala-zoom', on);
    return () => window.removeEventListener('packetshala-zoom', on);
  }, []);
  const pick = (z: number) => {
    try {
      localStorage.setItem(ZOOM_KEY, String(z));
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new CustomEvent('packetshala-zoom', { detail: z })); // every drawing uses the same level
  };
  const lens = Z > 0;
  const LW = 320;
  const LH = 190;
  const move = (e: React.MouseEvent) => {
    const svg = svgRef.current;
    const o = outer.current;
    if (!svg || !o) return;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(ctm.inverse());
    const r = o.getBoundingClientRect();
    setM({ x: p.x, y: p.y, px: e.clientX - r.left, py: e.clientY - r.top });
  };
  const scale = svgRef.current ? svgRef.current.clientWidth / W : 1;
  const vw = LW / (scale * (Z || 1));
  const vh = LH / (scale * (Z || 1));
  const ow = outer.current?.clientWidth ?? 600;
  const cardW = lens ? LW + 2 : 280;
  // the card opens below-right of the cursor so the parts next to it stay visible
  const left = m ? (m.px + 18 + cardW > ow ? Math.max(0, m.px - 18 - cardW) : m.px + 18) : 0;
  const top = m ? m.py + 26 : 0;
  const style = tall ? { maxHeight: Math.min(H * 1.6, 420), width: 'auto', maxWidth: '100%' } : { maxWidth: W * 1.6, minWidth: Math.min(W * 1.1, 1400) };
  const btn = (on: boolean) => `rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer ${on ? 'bg-accent text-white' : 'text-muted hover:text-fg'}`;
  return (
    <div ref={outer} className="relative" onMouseLeave={() => (setM(null), setInfo(null))}>
      <div className="mb-1 flex items-center gap-1 text-[11px]">
        <span className="text-muted">Zoom lens:</span>
        <div className="flex rounded-md border border-line bg-panel2 p-0.5" role="group" aria-label="Zoom lens">
          <button type="button" className={btn(!lens)} onClick={() => pick(0)} aria-pressed={!lens}>
            Off
          </button>
          {ZOOM_LEVELS.map((z) => (
            <button key={z} type="button" className={btn(Z === z)} onClick={() => pick(z)} aria-pressed={Z === z} title={`Magnify ${z} times`}>
              {z}x
            </button>
          ))}
        </div>
        <span className="text-muted">{lens ? 'move the cursor over the drawing to magnify it' : 'pick a level, then move the cursor over the drawing'}</span>
      </div>
      <div className="overflow-x-auto rounded-lg border border-line bg-panel2 p-2">
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className={tall ? 'mx-auto block' : 'block w-full'} style={{ ...style, cursor: lens ? 'zoom-in' : undefined }} onMouseMove={move}>
          {render(setInfo)}
          {lens && m && <rect x={m.x - vw / 2} y={m.y - vh / 2} width={vw} height={vh} fill="none" stroke={C.sel} strokeWidth={1} strokeDasharray="3 2" style={{ pointerEvents: 'none' }} />}
        </svg>
      </div>
      {m && (lens || info) && (
        <div className="pointer-events-none absolute z-30 overflow-hidden rounded-lg border border-line bg-panel shadow-xl" style={{ left, top, width: cardW }}>
          {lens && (
            <svg viewBox={`${m.x - vw / 2} ${m.y - vh / 2} ${vw} ${vh}`} width={LW} height={LH} className="block bg-panel2">
              {render(() => {})}
              <circle cx={m.x} cy={m.y} r={1.2 / (Z || 1)} fill={C.sel} />
            </svg>
          )}
          {info && (
            <div className="border-t border-line p-2 text-xs">
              <div className="mb-1 font-semibold">{info.title}</div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
                {info.rows.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted">{k}</dt>
                    <dd className="break-words">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}
      {footer}
    </div>
  );
}
