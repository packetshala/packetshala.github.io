import { useEffect, useMemo, useState } from 'react';
import { useSim, useApp } from '../../lib/store';
import type { CableType, Device, Iface, Link } from '../../engine/types';
import { CABLE_CHOICES, CONSOLE_PORTS, connectorOf, correctCopper, hasConsolePort, isConsoleCable, isFiberCable, isSerialCable, autoMdix } from '../../engine/cables';
import { isHostType } from '../../engine/devices';
import { Button, Callout, Field, Modal, Select } from '../ui';

function freePorts(d: Device, links: Link[]) {
  const used = new Set(links.flatMap((l) => [l.a, l.b]).filter((e) => e.device === d.id).map((e) => e.iface));
  return d.interfaces.filter((i) => (['eth', 'serial', 'modem', 'coax', 'async', 'pin'].includes(i.kind)) && !used.has(i.name));
}

/** Ports of a device that can take this cable. */
function portsFor(d: Device, list: Iface[], cable: CableType) {
  if (isSerialCable(cable)) return list.filter((i) => i.kind === 'serial');
  if (cable === 'phone') return list.filter((i) => i.kind === 'modem');
  if (cable === 'coax') return list.filter((i) => i.kind === 'coax');
  if (cable === 'iot') return list.filter((i) => i.kind === 'pin');
  if (cable === 'octal') {
    const a = list.filter((i) => i.kind === 'async');
    return a.length || !hasConsolePort(d, 'console') ? a : [{ name: 'Console', kind: 'async' } as Iface];
  }
  const eth = list.filter((i) => i.kind === 'eth');
  if (isFiberCable(cable)) return eth.filter((i) => ['SFP', 'any'].includes(connectorOf(d, i.name)));
  return eth;
}

/** Which copper cable a CCNA student should choose. */
export function recommendedCable(a: Device, b: Device, serial: boolean): CableType {
  if (serial) return 'serial-dce';
  const ia = a.interfaces.find((i) => i.kind === 'eth');
  const ib = b.interfaces.find((i) => i.kind === 'eth');
  return (ia && ib && correctCopper(a, ia, b, ib)) || 'copper-straight';
}

const SELECTABLE: CableType[] = ['console', 'usb-console', 'copper-straight', 'copper-cross', 'fiber-sm', 'fiber-mm', 'serial-dce', 'serial-dte', 'phone', 'coax', 'iot', 'octal'];

export function ConnectDialog({ a, b, cable: initial, onClose }: { a: string; b: string; cable?: CableType; onClose: () => void }) {
  const topo = useSim((s) => s.topo);
  const connect = useSim((s) => s.connect);
  const toast = useApp((s) => s.toast);
  const da = topo.devices[a];
  const db = topo.devices[b];
  const [cable, setCable] = useState<CableType>(initial ?? 'copper-straight');
  const fa = useMemo(() => (da ? freePorts(da, topo.links) : []), [da, topo.links]);
  const fb = useMemo(() => (db ? freePorts(db, topo.links) : []), [db, topo.links]);
  const pa = useMemo(() => (da ? portsFor(da, fa, cable) : []), [da, fa, cable]);
  const pb = useMemo(() => (db ? portsFor(db, fb, cable) : []), [db, fb, cable]);
  const [ia, setIa] = useState('');
  const [ib, setIb] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    setIa(pa[0]?.name ?? '');
    setIb(pb[0]?.name ?? '');
    setErr('');
  }, [pa, pb]);

  if (!da || !db) return null;
  const consoleCable = isConsoleCable(cable) && cable !== 'octal';
  const submit = () => {
    const e = connect(a, ia, b, ib, cable);
    if (e) setErr(e);
    else {
      toast(consoleCable ? `Console cable connected. Open the PC's Terminal tab to reach the CLI.` : `Connected ${da.name} ${ia} ↔ ${db.name} ${ib}`, 'ok');
      onClose();
    }
  };
  const info = CABLE_CHOICES.find((c) => c.id === cable);
  // advice for copper
  let advice = '';
  if (cable === 'copper-straight' || cable === 'copper-cross') {
    const x = da.interfaces.find((i) => i.name === ia);
    const y = db.interfaces.find((i) => i.name === ib);
    const want = x && y ? correctCopper(da, x, db, y) : null;
    if (want && want !== cable) advice = autoMdix(da) || autoMdix(db) ? `The textbook choice here is ${want === 'copper-cross' ? 'crossover' : 'straight-through'}. It will still link up because ${autoMdix(da) ? da.name : db.name} supports Auto-MDIX.` : `Wrong cable for this pair: the link will stay DOWN. ${da.name} and ${db.name} need a ${want === 'copper-cross' ? 'crossover' : 'straight-through'} cable and neither supports Auto-MDIX.`;
  }
  const consoleProblem = consoleCable
    ? (() => {
        const host = isHostType(da.type) ? da : db;
        const dev = host === da ? db : da;
        if (!(host.type === 'pc' || host.type === 'laptop')) return 'Console cables go from a PC or laptop to a router, switch or firewall.';
        if (!hasConsolePort(dev, cable as 'console' | 'usb-console')) return `${dev.name} has no ${cable === 'usb-console' ? 'USB console' : 'console'} port.`;
        return '';
      })()
    : '';
  const canSubmit = consoleCable ? !consoleProblem : !!ia && !!ib;
  return (
    <Modal open onClose={onClose} title="Connect cable">
      <Field label="Cable type" hint={info?.help}>
        <Select value={cable} onChange={(e) => setCable(e.target.value as CableType)} className="w-full">
          {SELECTABLE.map((c) => (
            <option key={c} value={c}>
              {CABLE_CHOICES.find((x) => x.id === c)?.label}
            </option>
          ))}
        </Select>
      </Field>
      {consoleCable ? (
        <div className="mt-3 text-sm">
          {consoleProblem ? (
            <Callout tone="warn">{consoleProblem}</Callout>
          ) : (
            <p>
              {(isHostType(da.type) ? da : db).name} <b>{CONSOLE_PORTS[cable as 'console'].host}</b> ↔ {(isHostType(da.type) ? db : da).name} <b>{CONSOLE_PORTS[cable as 'console'].device}</b> port. Console is a management link: it carries no IP traffic.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Field label={`${da.name} interface${cable === 'serial-dce' ? ' (DCE end)' : cable === 'serial-dte' ? ' (DTE end)' : ''}`}>
            <Select value={ia} onChange={(e) => setIa(e.target.value)} className="w-full">
              {pa.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} ({connectorOf(da, p.name)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`${db.name} interface${cable === 'serial-dce' ? ' (DTE end)' : cable === 'serial-dte' ? ' (DCE end)' : ''}`}>
            <Select value={ib} onChange={(e) => setIb(e.target.value)} className="w-full">
              {pb.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} ({connectorOf(db, p.name)})
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}
      {!consoleCable && (!pa.length || !pb.length) && (
        <div className="mt-3">
          <Callout tone="warn">
            {!pa.length ? da.name : db.name} has no free port for this cable.
            {isSerialCable(cable) && ' Add a serial module (HWIC-2T / NIM-2T) in the Physical tab with the power off.'}
            {cable === 'phone' && ' It needs a modem card (WIC-1AM in a router, Dial-up tool of a PC), a DSL modem or a WAN cloud.'}
            {cable === 'coax' && ' It goes from a cable modem to a WAN cloud.'}
            {cable === 'iot' && ' It goes from a pin of a board to the pin D0 of a thing.'}
            {cable === 'octal' && ' It goes from a router with an HWIC-8A card to a console port.'}
            {isFiberCable(cable) && ' Fibre needs SFP ports (switch uplinks such as Gi1/1/x, or an SFP module).'}
          </Callout>
        </div>
      )}
      {isSerialCable(cable) && (
        <p className="mt-3 text-xs text-muted">The DCE end ({cable === 'serial-dte' ? db.name : da.name}) provides the clock. Without <code>clock rate</code> it uses the default 2000000 bps (as Packet Tracer does); type <code>clock rate 64000</code> under the serial interface to set your own speed.</p>
      )}
      {advice && (
        <div className="mt-3">
          <Callout tone={advice.startsWith('Wrong') ? 'warn' : 'info'}>{advice}</Callout>
        </div>
      )}
      {(da.type === 'laptop' || db.type === 'laptop') && !consoleCable && <p className="mt-3 text-xs text-muted">Tip: laptops can also join Wi-Fi without a cable - set the SSID and password in the laptop's Config tab.</p>}
      {err && (
        <div className="mt-3">
          <Callout tone="bad">{err}</Callout>
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={submit} disabled={!canSubmit}>
          Connect
        </Button>
      </div>
    </Modal>
  );
}
