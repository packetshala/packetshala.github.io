import { AirVent, AlarmSmoke, AppWindow, CircleDot, Coffee, DoorClosed, DoorOpen, Droplet, Droplets, Fan, Flame, Footprints, Gauge, Heater, LampDesk, Lightbulb, RotateCw, ShowerHead, Siren, Sun, Thermometer, Tv, Volume2, Warehouse, Waves, Webcam, type LucideIcon } from 'lucide-react';
import type { Device, DeviceType } from '../engine/types';
import { lively } from '../engine/things';

// Original, simplified network symbols drawn as inline SVG (no external assets).
const C = {
  router: '#2f7fd6',
  switch: '#1f9e89',
  l3switch: '#7b5bd6',
  pc: '#5b6b80',
  laptop: '#5b6b80',
  server: '#8a6d3b',
  printer: '#6b7a8c',
  ipcam: '#9a4f8f',
  firewall: '#d0453a',
  wrouter: '#2f9ed6',
  ap: '#3a9e4f',
  wlc: '#1c7f86',
  cloud: '#7d8ea3',
  dslmodem: '#c9a227',
  cablemodem: '#3b82f6',
  celltower: '#c2566f',
  internet: '#3e6fb0',
  hub: '#b0752a',
  controller: '#1c7f86',
  homegateway: '#8e5bd0',
  thing: '#8e5bd0',
  mcu: '#1f7a8c',
  sbc: '#2e7d32',
  repeater: '#b0752a',
  bridge: '#1f9e89',
  sniffer: '#c2566f',
  splitter: '#6b7a8c',
  tv: '#4a5568',
  analogphone: '#a0522d',
  homevoip: '#3f6f8f',
  ipphone: '#3f6f8f',
  smartphone: '#4b7f6a',
  tablet: '#4b7f6a',
} as const;

export function deviceColor(t: DeviceType) {
  return C[t];
}

const GLYPH: Record<string, LucideIcon> = {
  lamp: Lightbulb, fan: Fan, ac: AirVent, heater: Heater, humidifier: Droplets, window: AppWindow, door: DoorClosed, garage: Warehouse, motion: Footprints, smoke: AlarmSmoke, thermometer: Thermometer, hygrometer: Droplet, lightsensor: Sun, waterlevel: Waves,
  sprinkler: ShowerHead, siren: Siren, webcam: Webcam, coffee: Coffee, fire: Flame, led: LampDesk, button: CircleDot, dial: Gauge, servo: RotateCw, buzzer: Volume2, lcd: Tv,
};
const GLOW: Record<string, string> = { fire: '#e5532d', siren: '#ef4444', smoke: '#ef4444', led: '#ef4444', fan: '#38bdf8', ac: '#38bdf8', sprinkler: '#38bdf8', heater: '#f97316', window: '#38bdf8', door: '#b0752a', garage: '#b0752a' };
/** what stands on the canvas for this device */
export const iconOf = (d: Device): { type: DeviceType; thing?: string; on?: boolean } => ({ type: d.tower ? 'celltower' : d.type === 'wrouter' && d.iot ? 'homegateway' : d.type, thing: d.thing?.kind, on: lively(d) });

function ThingGlyph({ kind, on, size }: { kind: string; on?: boolean; size: number }) {
  const G = kind === 'door' && on ? DoorOpen : (GLYPH[kind] ?? Lightbulb);
  const c = on ? (GLOW[kind] ?? '#e9b949') : '#7d8ea3';
  const moves = on && (kind === 'fan' || kind === 'siren' || kind === 'fire');
  return (
    <span className="flex items-center justify-center rounded-lg border-2" style={{ width: size, height: size, borderColor: c, background: on ? `${c}33` : 'var(--c-panel)' }}>
      <G size={size * 0.6} color={c} fill={on && (kind === 'lamp' || kind === 'led') ? c : 'none'} className={moves ? (kind === 'fan' ? 'motion-safe:animate-spin' : 'motion-safe:animate-pulse') : undefined} />
    </span>
  );
}

export function DeviceIcon({ type, size = 44, pic, thing, on }: { type: DeviceType; size?: number; pic?: string; thing?: string; on?: boolean }) {
  if (pic) return <img src={pic} alt="" draggable={false} style={{ width: size, height: size, objectFit: 'contain' }} data-testid="own-icon" />;
  const c = C[type];
  const s = { width: size, height: size };
  const W = '#fff';
  switch (type) {
    case 'thing':
      return <ThingGlyph kind={thing ?? 'lamp'} on={on} size={size * 0.94} />;
    case 'homegateway':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M5 24L24 8l19 16h-5v15H10V24z" fill={c} />
          <path d="M17 27a10 10 0 0 1 14 0M20 31a5.500 5.500 0 0 1 8 0" stroke={W} strokeWidth="2.200" fill="none" strokeLinecap="round" />
          <circle cx="24" cy="34.500" r="1.800" fill={W} />
        </svg>
      );
    case 'controller':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="13" y="5" width="22" height="20" rx="3" fill={c} />
          <path d="M18 11h12M18 16h12" stroke={W} strokeWidth="2" strokeLinecap="round" />
          <circle cx="19" cy="21" r="1.400" fill="#7dffa0" />
          <path d="M24 25v7M24 32H9v5M24 32h15v5M24 32v5" stroke={c} strokeWidth="2.200" fill="none" />
          <circle cx="9" cy="40" r="3.500" fill={c} />
          <circle cx="24" cy="40" r="3.500" fill={c} />
          <circle cx="39" cy="40" r="3.500" fill={c} />
        </svg>
      );
    case 'mcu':
    case 'sbc':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="7" y="12" width="34" height="24" rx="2.500" fill={c} />
          <rect x="19" y="19" width="10" height="10" fill="#10151b" />
          <path d="M11 9v5M16 9v5M21 9v5M26 9v5M31 9v5M36 9v5M11 34v5M16 34v5M21 34v5M26 34v5M31 34v5M36 34v5" stroke="#d9b44a" strokeWidth="2" />
          {type === 'sbc' && <rect x="33" y="20" width="9" height="8" fill="#cbd5e1" />}
        </svg>
      );
    case 'router':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <ellipse cx="24" cy="30" rx="20" ry="9" fill={c} opacity=".75" />
          <rect x="4" y="18" width="40" height="12" fill={c} />
          <ellipse cx="24" cy="18" rx="20" ry="9" fill={c} stroke={W} strokeWidth="1" />
          <g stroke={W} strokeWidth="2" fill="none" strokeLinecap="round">
            <path d="M14 15l6 3M34 21l-6-3M28 14l3-2M20 22l-3 2" />
          </g>
          <g fill={W}>
            <path d="M12 13l3 .3-1.5 2.6z" />
            <path d="M36 23l-3-.3 1.5-2.6z" />
          </g>
        </svg>
      );
    case 'switch':
    case 'l3switch':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M4 18h34l6-6H10z" fill={c} opacity=".75" />
          <rect x="4" y="18" width="34" height="16" fill={c} />
          <path d="M38 18l6-6v16l-6 6z" fill={c} opacity=".55" />
          <g stroke={W} strokeWidth="2" fill="none" strokeLinecap="round">
            <path d="M10 23h14M28 29H14" />
          </g>
          <g fill={W}>
            <path d="M24 20.5l4 2.5-4 2.5z" />
            <path d="M14 26.5l-4 2.5 4 2.5z" />
          </g>
          {type === 'l3switch' && (
            <text x="31" y="31" fontSize="8" fontWeight="700" fill={W} fontFamily="sans-serif">
              L3
            </text>
          )}
        </svg>
      );
    case 'pc':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="7" y="8" width="34" height="23" rx="2" fill={c} />
          <rect x="10" y="11" width="28" height="17" fill="#cfe6ff" />
          <rect x="20" y="31" width="8" height="5" fill={c} />
          <rect x="13" y="36" width="22" height="3" rx="1" fill={c} />
        </svg>
      );
    case 'laptop':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="10" y="11" width="28" height="19" rx="2" fill={c} />
          <rect x="12.5" y="13.5" width="23" height="14" fill="#cfe6ff" />
          <path d="M5 32h38l-3 5H8z" fill={c} />
        </svg>
      );
    case 'server':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="12" y="5" width="24" height="38" rx="2" fill={c} />
          {[10, 19, 28].map((y) => (
            <g key={y}>
              <rect x="15" y={y} width="18" height="6" rx="1" fill="#f3e6cc" />
              <circle cx="30" cy={y + 3} r="1.2" fill="#2fbf55" />
            </g>
          ))}
        </svg>
      );
    case 'printer':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="14" y="7" width="20" height="10" fill="#e8edf3" stroke={c} strokeWidth="2" />
          <rect x="6" y="16" width="36" height="16" rx="3" fill={c} />
          <rect x="14" y="28" width="20" height="12" fill="#fff" stroke={c} strokeWidth="2" />
          <circle cx="36" cy="21" r="1.6" fill="#2fbf55" />
        </svg>
      );
    case 'ipcam':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M6 14h28l6 6-6 6H6z" fill={c} />
          <circle cx="36" cy="20" r="3" fill="#cfe6ff" />
          <rect x="16" y="26" width="5" height="10" fill={c} />
          <rect x="10" y="36" width="18" height="3" rx="1" fill={c} />
        </svg>
      );
    case 'firewall':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="5" y="9" width="38" height="30" rx="2" fill={c} />
          <g stroke="#ffd7d2" strokeWidth="1.6">
            <path d="M5 19h38M5 29h38M17 9v10M31 9v10M11 19v10M24 19v10M37 19v10M17 29v10M31 29v10" />
          </g>
        </svg>
      );
    case 'wrouter':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="6" y="26" width="36" height="11" rx="3" fill={c} />
          <path d="M14 26V14M34 26V14" stroke={c} strokeWidth="2.5" strokeLinecap="round" />
          <g stroke={c} strokeWidth="2" fill="none" strokeLinecap="round">
            <path d="M19 12a7 7 0 0 1 10 0M16 8.5a12 12 0 0 1 16 0" />
          </g>
          <circle cx="12" cy="31.5" r="1.4" fill={W} />
          <circle cx="17" cy="31.5" r="1.4" fill={W} />
          <circle cx="22" cy="31.5" r="1.4" fill="#7dffa0" />
        </svg>
      );
    case 'ap':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <ellipse cx="24" cy="33" rx="15" ry="6" fill={c} />
          <g stroke={c} strokeWidth="2.2" fill="none" strokeLinecap="round">
            <path d="M18 22a8 8 0 0 1 12 0M14 17a14 14 0 0 1 20 0M10 12a20 20 0 0 1 28 0" />
          </g>
          <circle cx="24" cy="26" r="2" fill={c} />
        </svg>
      );
    case 'dslmodem':
    case 'cablemodem':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="7" y="20" width="34" height="16" rx="3" fill={c} />
          <path d="M12 28h3l2-4 3 8 3-8 2 4h3" stroke={W} strokeWidth="1.8" fill="none" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx="35" cy="25" r="1.5" fill="#7dffa0" />
          <circle cx="35" cy="31" r="1.5" fill={W} />
          <text x="24" y="16" fontSize="8" fontWeight="700" fill={c} textAnchor="middle" fontFamily="sans-serif">
            {type === 'dslmodem' ? 'DSL' : 'CABLE'}
          </text>
        </svg>
      );
    case 'celltower':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M24 16L15 42M24 16l9 26M18 33h12M20.500 26h7M18 33l9.500-7M30 33l-9.500-7" stroke={c} strokeWidth="2.200" fill="none" strokeLinecap="round" />
          <circle cx="24" cy="14" r="2.600" fill={c} />
          <path d="M17 19a9 9 0 0 1 0-11M31 19a9 9 0 0 0 0-11M12.500 22a15 15 0 0 1 0-17M35.500 22a15 15 0 0 0 0-17" stroke={c} strokeWidth="2" fill="none" strokeLinecap="round" />
        </svg>
      );
    case 'wlc':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="4" y="22" width="40" height="15" rx="2" fill={c} />
          <g stroke={c} strokeWidth="2.2" fill="none" strokeLinecap="round">
            <path d="M18 17a8 8 0 0 1 12 0M13.5 12a15 15 0 0 1 21 0" />
          </g>
          <text x="9" y="33" fontSize="9" fontWeight="700" fill={W} fontFamily="sans-serif">
            WLC
          </text>
          <circle cx="38" cy="29.5" r="1.7" fill="#7dffa0" />
        </svg>
      );
    case 'cloud':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M14 36a8 8 0 0 1-1-16 10 10 0 0 1 19-4 8 8 0 0 1 4 15 6 6 0 0 1-4 5z" fill={c} />
          <text x="15" y="31" fontSize="8" fontWeight="700" fill={W} fontFamily="sans-serif">
            WAN
          </text>
        </svg>
      );
    case 'hub':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M4 20h34l6-6H10z" fill={c} opacity=".75" />
          <rect x="4" y="20" width="34" height="14" fill={c} />
          <path d="M38 20l6-6v14l-6 6z" fill={c} opacity=".55" />
          <g stroke={W} strokeWidth="2" fill="none" strokeLinecap="round">
            <path d="M12 27h18" />
          </g>
          <g fill={W}>
            <path d="M29 23.8l5 3.2-5 3.2z" />
            <path d="M13 23.8l-5 3.2 5 3.2z" />
          </g>
        </svg>
      );
    case 'repeater':
    case 'bridge':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="6" y="16" width="36" height="18" rx="3" fill={c} />
          {type === 'repeater' ? <path d="M11 25c2-6 4-6 6 0s4 6 6 0 4-6 6 0 4 6 6 0" stroke={W} strokeWidth="2" fill="none" strokeLinecap="round" /> : <path d="M11 30v-6a13 9 0 0 1 26 0v6M11 27h26M18 27v-7M24 27v-9M30 27v-7" stroke={W} strokeWidth="1.8" fill="none" />}
          <path d="M1 25h5M42 25h5" stroke={c} strokeWidth="3" />
        </svg>
      );
    case 'sniffer':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M2 32h44" stroke={c} strokeWidth="3" />
          <rect x="9" y="25" width="30" height="14" rx="3" fill={c} />
          <circle cx="22" cy="17" r="9" fill="#ffe9ee" stroke={c} strokeWidth="3" />
          <path d="M28.500 23.500l6 6" stroke={c} strokeWidth="4" strokeLinecap="round" />
          <path d="M17 17h3l1.500-4 2 8 1.500-4h2" stroke={c} strokeWidth="1.500" fill="none" />
        </svg>
      );
    case 'splitter':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M3 24h14M30 17h15M30 31h15" stroke={c} strokeWidth="3" />
          <path d="M15 14h18v20H15z" fill={c} />
          <path d="M19 24h4l6-6M23 24l6 6" stroke={W} strokeWidth="2" fill="none" />
        </svg>
      );
    case 'tv':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="4" y="9" width="40" height="26" rx="2.500" fill={c} />
          <rect x="7" y="12" width="34" height="20" fill="#cfe6ff" />
          <path d="M7 32l10-10 7 6 6-5 11 9z" fill="#3a9e4f" />
          <circle cx="34" cy="17" r="2.500" fill="#e9b949" />
          <path d="M17 39h14M24 35v4" stroke={c} strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'analogphone':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M10 40l4-17h20l4 17z" fill={c} />
          <circle cx="24" cy="31" r="6" fill="#ffe9d6" />
          <circle cx="24" cy="31" r="2" fill={c} />
          <path d="M5 19c0-10 38-10 38 0v3H33v-4H15v4H5z" fill={c} stroke={W} strokeWidth="1" />
        </svg>
      );
    case 'homevoip':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="6" y="22" width="36" height="15" rx="3" fill={c} />
          <circle cx="13" cy="29.500" r="1.600" fill="#7dffa0" />
          <path d="M20 29.500h15" stroke={W} strokeWidth="2" strokeDasharray="3 2" />
          <path d="M17 7c-2 2-1 5 2 8s6 4 8 2l-3-4-2 1c-1-.5-2-1.500-2.500-2.500l1-2z" fill={c} />
        </svg>
      );
    case 'ipphone':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="15" y="9" width="27" height="31" rx="3" fill={c} />
          <rect x="19" y="13" width="19" height="9" rx="1" fill="#cfe6ff" />
          <g fill={W}>
            {[26, 30.5, 35].map((y) => [21, 27, 33].map((x) => <rect key={`${x}${y}`} x={x} y={y} width="3.4" height="2.6" rx=".6" />))}
          </g>
          <path d="M7 12a3 3 0 0 1 6 0v3.5c-1.4 1-2 2.6-2 5v8c0 2.4.6 4 2 5V37a3 3 0 0 1-6 0z" fill={c} stroke={W} strokeWidth="1" />
        </svg>
      );
    case 'smartphone':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="14" y="4" width="20" height="40" rx="4" fill={c} />
          <rect x="16.5" y="9" width="15" height="28" fill="#d6f0e4" />
          <circle cx="24" cy="40.5" r="1.6" fill={W} />
          <path d="M20 25a5.6 5.6 0 0 1 8 0M17.8 22a9 9 0 0 1 12.4 0" stroke={c} strokeWidth="1.8" fill="none" strokeLinecap="round" />
          <circle cx="24" cy="28.2" r="1.4" fill={c} />
        </svg>
      );
    case 'tablet':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <rect x="8" y="5" width="32" height="38" rx="3.5" fill={c} />
          <rect x="11" y="9" width="26" height="28" fill="#d6f0e4" />
          <circle cx="24" cy="40" r="1.5" fill={W} />
          <path d="M18.5 23.5a8 8 0 0 1 11 0M15.5 19.5a12.4 12.4 0 0 1 17 0" stroke={c} strokeWidth="2" fill="none" strokeLinecap="round" />
          <circle cx="24" cy="28" r="1.8" fill={c} />
        </svg>
      );
    case 'internet':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <circle cx="24" cy="24" r="18" fill={c} />
          <g stroke={W} strokeWidth="1.5" fill="none" opacity=".9">
            <ellipse cx="24" cy="24" rx="8" ry="18" />
            <path d="M6 24h36M9 15h30M9 33h30" />
          </g>
        </svg>
      );
  }
}
