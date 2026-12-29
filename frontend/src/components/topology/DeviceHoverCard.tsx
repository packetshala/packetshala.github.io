import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useSim } from '../../lib/store';
import type { Device } from '../../engine/types';
import { cx } from '../ui';
import { deviceSummary, fitRows, NOT_SET, type LinkText } from './deviceInfo';

const LINK_COLOR: Record<LinkText, string> = {
  Up: 'text-ok',
  Down: 'text-bad',
  'Admin down': 'text-bad',
  Blocked: 'text-warn',
  Listening: 'text-warn',
  'Err-disabled': 'text-bad',
};

const ROW_H = 16; // px per port line
const GAP = 12; // between the device and the card
const EDGE = 8; // keep this far from the window edge

/**
 * Packet Tracer style mouse-over card: device name and model, then every port with
 * link, VLAN, IPv4, IPv6, MAC and the device on the other end of the cable.
 * Drawn on top of the page (not inside the canvas) so it is never cut off.
 */
export function DeviceHoverCard({ dev, anchor }: { dev: Device; anchor: DOMRect }) {
  const box = useRef<HTMLDivElement>(null);
  const info = deviceSummary(useSim.getState().topo, dev);
  const extraLines = info.extra.length;
  const maxRows = Math.max(6, Math.floor((window.innerHeight - 2 * EDGE - 110 - extraLines * ROW_H) / ROW_H));
  const { shown, hidden } = fitRows(info.rows, maxRows);

  // place it beside the device, flipped or moved so all of it stays on screen
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const W = window.innerWidth;
    const H = window.innerHeight;
    let left: number;
    let top: number;
    if (anchor.right + GAP + w <= W - EDGE) left = anchor.right + GAP;
    else if (anchor.left - GAP - w >= EDGE) left = anchor.left - GAP - w;
    else left = -1;
    if (left >= 0) {
      top = Math.min(Math.max(EDGE, anchor.top), H - EDGE - h);
    } else {
      // no room on either side (small window): above or below the device
      left = Math.min(Math.max(EDGE, anchor.left + anchor.width / 2 - w / 2), W - EDGE - w);
      top = anchor.bottom + GAP + h <= H - EDGE ? anchor.bottom + GAP : anchor.top - GAP - h;
    }
    el.style.left = `${Math.max(EDGE, left)}px`;
    el.style.top = `${Math.max(EDGE, top)}px`;
    el.style.visibility = 'visible';
  }, [anchor]);

  const dim = (v: string) => (v === NOT_SET || v === '--' ? 'text-muted' : undefined);
  return createPortal(
    <div
      ref={box}
      role="tooltip"
      style={{ position: 'fixed', left: 0, top: 0, visibility: 'hidden' }}
      className="nl-fade pointer-events-none z-[70] max-w-[calc(100vw-16px)] overflow-hidden rounded-lg border border-line bg-panel text-fg shadow-[var(--c-shadow-lg)]"
    >
      <div className="border-b border-line bg-panel2/60 px-3 py-2 text-[12px] leading-5">
        <div>
          <span className="text-muted">Device Name: </span>
          <span className="font-semibold">{info.name}</span>
        </div>
        <div>
          <span className="text-muted">Device Model: </span>
          {info.model}
          <span className="text-muted"> · {info.kind}</span>
        </div>
        {info.off && <div className="font-semibold text-bad">Powered off: every port is down</div>}
      </div>
      <div className="px-3 py-1.5">
        <table className="font-mono text-[11px] leading-4 whitespace-nowrap">
          <thead>
            <tr className="text-left text-muted">
              <th className="pr-3 font-semibold">Port</th>
              <th className="pr-3 font-semibold">Link</th>
              {info.showVlan && <th className="pr-3 font-semibold">VLAN</th>}
              <th className="pr-3 font-semibold">IP Address</th>
              {info.showIpv6 && <th className="pr-3 font-semibold">IPv6 Address</th>}
              <th className="pr-3 font-semibold">MAC Address</th>
              <th className="font-semibold">Connected to</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.port}>
                <td className="pr-3">{r.port}</td>
                <td className={cx('pr-3', LINK_COLOR[r.link])}>{r.link}</td>
                {info.showVlan && <td className={cx('pr-3', dim(r.vlan))}>{r.vlan}</td>}
                <td className={cx('pr-3', dim(r.ip))}>{r.ip}</td>
                {info.showIpv6 && <td className={cx('pr-3', dim(r.ipv6))}>{r.ipv6}</td>}
                <td className={cx('pr-3', dim(r.mac))}>{r.mac}</td>
                <td className={r.peer ? 'text-accent' : 'text-muted'}>{r.peer || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {hidden > 0 && <div className="mt-0.5 text-[11px] text-muted">+{hidden} more unused ports (make the window taller to see all)</div>}
      </div>
      {info.extra.length > 0 && (
        <div className="border-t border-line px-3 py-1.5 text-[12px] leading-4">
          {info.extra.map(([k, v]) => (
            <div key={k}>
              <span className="text-muted">{k}: </span>
              <span className={cx('font-mono text-[11px]', v === NOT_SET && 'text-muted')}>{v}</span>
            </div>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}
