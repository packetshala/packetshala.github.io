import type { DeviceType } from '../engine/types';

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
  cloud: '#7d8ea3',
  internet: '#3e6fb0',
} as const;

export function deviceColor(t: DeviceType) {
  return C[t];
}

export function DeviceIcon({ type, size = 44 }: { type: DeviceType; size?: number }) {
  const c = C[type];
  const s = { width: size, height: size };
  const W = '#fff';
  switch (type) {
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
    case 'cloud':
      return (
        <svg viewBox="0 0 48 48" style={s}>
          <path d="M14 36a8 8 0 0 1-1-16 10 10 0 0 1 19-4 8 8 0 0 1 4 15 6 6 0 0 1-4 5z" fill={c} />
          <text x="15" y="31" fontSize="8" fontWeight="700" fill={W} fontFamily="sans-serif">
            WAN
          </text>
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
