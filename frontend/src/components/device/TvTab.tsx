// The screen of a TV: there is a picture when the coaxial cable reaches the provider.
import { useState } from 'react';
import { useSim } from '../../lib/store';
import { getState } from '../../engine/compute';
import { tvSignal } from '../../engine/wan';
import type { Device } from '../../engine/types';
import { Button, Callout } from '../ui';

const CHANNELS = [
  { name: 'Nature', sky: '#8ecdf5', ground: '#3a9e4f', text: 'Mountains in the morning' },
  { name: 'Network News', sky: '#1e3a5f', ground: '#2f7fd6', text: 'Today: IPv6 passes IPv4' },
  { name: 'Sea', sky: '#f6c56b', ground: '#2f6fb0', text: 'Waves, all day' },
];
export function TvTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  useSim((s) => s.version);
  const [n, setN] = useState(0);
  const sig = tvSignal(topo, getState(topo), dev);
  const c = CHANNELS[n];
  return (
    <div className="mx-auto max-w-lg space-y-3 text-sm">
      <div className="rounded-lg border-8 border-[#1b1f26] bg-black" data-testid="tv">
        <svg viewBox="0 0 320 180" className="block w-full" role="img" aria-label={sig.ok ? `Channel ${n + 1}: ${c.name}` : 'No signal'}>
          {sig.ok ? (
            <>
              <rect width="320" height="180" fill={c.sky} />
              <circle cx="250" cy="45" r="18" fill="#ffe08a" />
              <path d="M0 180V120L70 70l50 40 60-55 80 65 60-30v90z" fill={c.ground} />
              <rect y="150" width="320" height="30" fill="#0009" />
              <text x="12" y="170" fill="#fff" fontSize="13" fontFamily="sans-serif">
                {n + 1} · {c.name}: {c.text}
              </text>
            </>
          ) : (
            <>
              <rect width="320" height="180" fill="#10305c" />
              <text x="160" y="95" fill="#fff" fontSize="20" textAnchor="middle" fontFamily="sans-serif">
                NO SIGNAL
              </text>
            </>
          )}
        </svg>
      </div>
      <div className="flex justify-center gap-2">
        {CHANNELS.map((x, i) => (
          <Button key={x.name} size="sm" variant={i === n ? 'primary' : 'default'} disabled={!sig.ok} onClick={() => setN(i)}>
            {i + 1}
          </Button>
        ))}
      </div>
      {!sig.ok && <Callout tone="warn">{sig.why}</Callout>}
    </div>
  );
}
