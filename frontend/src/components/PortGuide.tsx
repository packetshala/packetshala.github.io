import { Cable } from 'lucide-react';
import { cliGuide, type GuideItem } from '../engine/portmap';
import type { Topology } from '../engine/types';

const MAX_LIST = 6;

function Peer({ g }: { g: GuideItem }) {
  return (
    <>
      <b className="text-termfg">{g.peer}</b>
      {g.peerAddr && <span> ({g.peerAddr})</span>}
      {g.peerL2 && <span> (switch port, {g.peerL2})</span>}
    </>
  );
}

/** One interface being configured: where its cable goes and the addresses on both ends. */
function Current({ g }: { g: GuideItem }) {
  return (
    <span>
      <b className="text-termfg">{g.port}</b>
      {g.kind === 'logical' && <span>: {g.logical}</span>}
      {g.kind === 'none' && <span>{g.via ? `: sub-interface of ${g.via}, which has no cable` : ': no cable plugged in'}</span>}
      {g.kind === 'cable' && (
        <>
          {g.via && <span> (sub-interface of {g.via})</span>}
          <span> → cable to </span>
          <Peer g={g} />
        </>
      )}
      <span className="text-white/45"> · this port: </span>
      <span className={g.addr ? 'text-termfg' : 'text-white/45'}>{g.addr ?? 'no IP address'}</span>
      {g.desc && <span className="text-white/45"> · description "{g.desc}"</span>}
    </span>
  );
}

/**
 * Line under the CLI that says which port goes where, because every router has
 * the same port names (Gi0/0, Gi0/1 ...). In interface mode it names the cable
 * of the port being configured; elsewhere it lists the ports that have cables.
 * PacketShala help, not part of IOS.
 */
export function PortGuide({ topo, deviceId, mode, ifaces }: { topo: Topology; deviceId: string; mode: string; ifaces: string[] }) {
  const { current, cabled } = cliGuide(topo, deviceId, mode, ifaces);
  let body;
  if (current.length === 1) body = <Current g={current[0]} />;
  else if (current.length > 1) {
    const withCable = current.filter((g) => g.kind === 'cable');
    body = (
      <span>
        <b className="text-termfg">{current.length} ports</b> selected, {withCable.length} with a cable
        {withCable.length > 0 && ': '}
        {withCable.slice(0, MAX_LIST).map((g, i) => (
          <span key={g.port}>
            {i > 0 && ' · '}
            {g.port} → {g.peer}
          </span>
        ))}
        {withCable.length > MAX_LIST && ` · +${withCable.length - MAX_LIST} more`}
      </span>
    );
  } else if (cabled.length) {
    body = (
      <span>
        <span className="text-white/45">Cables: </span>
        {cabled.slice(0, MAX_LIST).map((g, i) => (
          <span key={g.port}>
            {i > 0 && <span className="text-white/30"> · </span>}
            <b className="text-termfg">{g.port}</b> → {g.peer}
            {g.addr && <span className="text-white/45"> ({g.addr})</span>}
          </span>
        ))}
        {cabled.length > MAX_LIST && <span className="text-white/45"> · +{cabled.length - MAX_LIST} more</span>}
      </span>
    );
  } else body = <span className="text-white/45">No cables on this device yet.</span>;
  const all = cabled.map((g) => `${g.port} -> ${g.peer}${g.addr ? ` (${g.addr})` : ''}`).join('\n');
  return (
    <div className="flex items-start gap-1.5 border-t border-white/10 px-3 py-1 text-[11.5px] leading-snug text-white/70" title={all || undefined} data-testid="port-guide" aria-live="polite">
      <Cable size={13} className="mt-0.5 shrink-0 text-white/45" aria-hidden />
      <div className="min-w-0 [overflow-wrap:anywhere]">{body}</div>
    </div>
  );
}
