// Forms for Wi-Fi that several windows use: security, channel, range, MAC filter, lightweight mode.
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { getState, isUp } from '../../engine/compute';
import { dhcpRenew } from '../../engine/services';
import { isIp, isValidMask } from '../../engine/ip';
import { CHANNELS, SECURITY, channelOf, isEnt, isAp, keyProblem, metres, overlaps, usableSsids } from '../../engine/wifi';
import { joinWlc, wlcOf, wlcTick } from '../../engine/wlc';
import type { Device, Ssid } from '../../engine/types';
import { Badge, Button, Callout, Field, Input, Select, Toggle } from '../ui';

export function useBump() {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  useSim((s) => s.version);
  return () => {
    topo.rev++;
    touch();
  };
}
export const normMac = (t: string): string | undefined => {
  const h = t.replace(/[^0-9a-f]/gi, '').toLowerCase();
  return h.length === 12 ? h.replace(/(.{4})(.{4})(.{4})/, '$1.$2.$3') : undefined;
};

type Sec = Pick<Ssid, 'security' | 'password' | 'radius'>;
/** security mode with the fields that belong to it */
export function SecurityFields({ s, onChange, noRadius }: { s: Sec; onChange: (p: Partial<Sec>) => void; noRadius?: boolean }) {
  const bad = keyProblem(s);
  return (
    <>
      <Field label="Security">
        <Select value={s.security} onChange={(e) => onChange({ security: e.target.value as Ssid['security'] })} className="w-full">
          {Object.entries(SECURITY).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </Field>
      {(s.security === 'wep' || s.security.endsWith('-psk')) && (
        <Field label={s.security === 'wep' ? 'WEP key' : 'Password'} hint={bad}>
          <Input value={s.password || ''} onChange={(e) => onChange({ password: e.target.value })} />
        </Field>
      )}
      {isEnt(s) && !noRadius && (
        <>
          <Field label="RADIUS server">
            <Input value={s.radius?.ip || ''} onChange={(e) => onChange({ radius: { ...s.radius, ip: e.target.value.trim() } })} placeholder="192.168.1.10" />
          </Field>
          <Field label="Shared secret">
            <Input value={s.radius?.key || ''} onChange={(e) => onChange({ radius: { ip: '', ...s.radius, key: e.target.value } })} />
          </Field>
        </>
      )}
      {s.security === 'wep' && <p className="col-span-full text-xs text-warn">WEP was broken in 2001. Use it only to learn why nobody should.</p>}
      {s.security.startsWith('wpa-') && <p className="col-span-full text-xs text-warn">WPA (TKIP) is old and weak. WPA2 is the better choice.</p>}
    </>
  );
}

export function ChannelField({ dev, onApply }: { dev: Device; onApply: () => void }) {
  const topo = useSim((s) => s.topo);
  const near = Object.values(topo.devices).filter((d) => d !== dev && isAp(d) && !d.hw?.off && usableSsids(topo, d).length && overlaps(channelOf(d), channelOf(dev)));
  return (
    <div>
      <Field label="Channel">
        <Select value={channelOf(dev)} onChange={(e) => (((dev.radio ??= {}).channel = Number(e.target.value)), onApply())} className="w-full">
          {CHANNELS.map((c) => (
            <option key={c} value={c}>
              {c} ({c < 14 ? '2.4' : '5'} GHz)
            </option>
          ))}
        </Select>
      </Field>
      {near.length > 0 && <p className="mt-1 text-xs text-warn">Same or overlapping channel: {near.map((d) => `${d.name} (${channelOf(d)})`).join(', ')}. They share the air, so both get slower. 1, 6 and 11 do not overlap.</p>}
    </div>
  );
}

export function RangeField({ dev, onApply }: { dev: Device; onApply: () => void }) {
  const r = dev.radio?.range;
  return (
    <div className="space-y-1">
      <Toggle checked={r !== undefined} onChange={(v) => (((dev.radio ??= {}).range = v ? 40 : undefined), onApply())} label="Limited range" />
      {r !== undefined && (
        <label className="flex items-center gap-2 text-xs">
          <input type="range" min={10} max={150} step={5} value={r} onChange={(e) => ((dev.radio!.range = Number(e.target.value)), onApply())} aria-label="Range in metres" className="flex-1" />
          {r} m
        </label>
      )}
      <p className="text-xs text-muted">{r === undefined ? 'Every laptop on the canvas hears this radio; far away the signal is weaker and slower.' : 'The canvas shows a circle: laptops outside have no Wi-Fi. Move them and look at the signal.'}</p>
    </div>
  );
}

/** a list of MAC addresses with the names of the devices */
export function MacList({ macs, onAdd, onRemove }: { macs: string[]; onAdd: (m: string) => void; onRemove: (m: string) => void }) {
  const topo = useSim((s) => s.topo);
  const [t, setT] = useState('');
  const cards = Object.values(topo.devices).flatMap((d) => (d.wifi ? d.interfaces.filter((i) => i.kind === 'wireless').map((i) => ({ mac: i.mac.toLowerCase(), name: d.name })) : []));
  const mac = normMac(t);
  return (
    <div className="space-y-1">
      {macs.map((m) => (
        <div key={m} className="flex items-center gap-2 text-xs">
          <span className="font-mono">{m}</span>
          <span className="text-muted">{cards.find((c) => c.mac === m)?.name}</span>
          <button className="cursor-pointer text-bad" onClick={() => onRemove(m)} aria-label={`Remove ${m}`}>
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      <div className="flex gap-2">
        <Input value={t} onChange={(e) => setT(e.target.value)} placeholder="MAC address" list="wifi-macs" aria-label="MAC address" />
        <Button size="sm" disabled={!mac || macs.includes(mac)} onClick={() => (onAdd(mac!), setT(''))}>
          <Plus size={13} /> Add
        </Button>
        <datalist id="wifi-macs">
          {cards.map((c) => (
            <option key={c.mac} value={c.mac}>
              {c.name}
            </option>
          ))}
        </datalist>
      </div>
    </div>
  );
}
export function MacFilter({ dev, onApply }: { dev: Device; onApply: () => void }) {
  const f = dev.radio?.filter;
  const set = (v: NonNullable<Device['radio']>['filter']) => (((dev.radio ??= {}).filter = v), onApply());
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">MAC filter</h4>
      <Select value={f?.mode ?? 'off'} aria-label="MAC filter mode" onChange={(e) => set(e.target.value === 'off' ? undefined : { mode: e.target.value as 'deny' | 'permit', macs: f?.macs ?? [] })}>
        <option value="off">Off</option>
        <option value="deny">Prevent the listed devices</option>
        <option value="permit">Permit only the listed devices</option>
      </Select>
      {f && <MacList macs={f.macs} onAdd={(m) => set({ ...f, macs: [...f.macs, m] })} onRemove={(m) => set({ ...f, macs: f.macs.filter((x) => x !== m) })} />}
    </section>
  );
}

/** own IP address of an access point */
function ApAddress({ dev, onApply }: { dev: Device; onApply: () => void }) {
  const g = dev.interfaces.find((i) => i.name === 'GigabitEthernet0')!;
  const [f, setF] = useState({ ip: g.ip ?? '', mask: g.mask ?? '255.255.255.0', gw: dev.apGateway ?? '' });
  const ok = !f.ip || (isIp(f.ip) && isValidMask(f.mask) && (!f.gw || isIp(f.gw)));
  return (
    <div className="grid grid-cols-3 items-end gap-2">
      <Field label="IP address">
        <Input value={f.ip} onChange={(e) => setF({ ...f, ip: e.target.value.trim() })} />
      </Field>
      <Field label="Subnet mask">
        <Input value={f.mask} onChange={(e) => setF({ ...f, mask: e.target.value.trim() })} />
      </Field>
      <Field label="Default gateway">
        <Input value={f.gw} onChange={(e) => setF({ ...f, gw: e.target.value.trim() })} />
      </Field>
      <Button size="sm" disabled={!ok} onClick={() => (Object.assign(g, { ip: f.ip || undefined, mask: f.ip ? f.mask : undefined }), (dev.apGateway = f.gw || undefined), onApply())}>
        Save address
      </Button>
    </div>
  );
}

/** autonomous or lightweight, and the state of the controller */
export function ApMode({ dev }: { dev: Device }) {
  const bump = useBump();
  const topo = useSim((s) => s.topo);
  const toast = useApp((s) => s.toast);
  const g = dev.interfaces.find((i) => i.name === 'GigabitEthernet0')!;
  const [prim, setPrim] = useState(dev.lwap?.primary ?? '');
  const w = wlcOf(topo, dev);
  const cap = dev.runtime.capwap;
  const search = () => {
    if (dev.lwap?.dhcp && !g.ip && isUp(getState(topo), dev.id, g.name)) dhcpRenew(topo, dev.id, g.name);
    const why = joinWlc(topo, dev);
    wlcTick(topo, true);
    bump();
    toast(why ? `${dev.name} did not join: ${why}` : `${dev.name} has joined ${wlcOf(topo, dev)?.name}`, why ? 'error' : 'ok');
  };
  return (
    <section className="space-y-2">
      <Field label="Mode of this access point">
        <Select
          value={dev.lwap ? 'light' : 'auto'}
          onChange={(e) => {
            if (e.target.value === 'light') dev.lwap = { dhcp: true };
            else {
              delete dev.lwap;
              delete dev.runtime.capwap;
            }
            bump();
          }}
        >
          <option value="auto">Autonomous: it has its own settings</option>
          <option value="light">Lightweight: a controller (WLC) manages it</option>
        </Select>
      </Field>
      {dev.lwap && (
        <>
          <Callout tone={w ? 'ok' : 'warn'} title={w ? `Joined ${w.name}` : 'Not joined'}>
            {w ? `CAPWAP tunnel to the controller, found by ${cap?.how}. Networks, security and channel come from there.` : (cap?.why ?? 'The access point has not searched yet.')}
          </Callout>
          <Toggle checked={dev.lwap.dhcp} onChange={(v) => ((dev.lwap!.dhcp = v), bump())} label="Get the IP address with DHCP" />
          {dev.lwap.dhcp && <p className="text-xs text-muted">Address: {g.ip ? `${g.ip} ${g.mask}, gateway ${dev.apGateway ?? 'none'}` : 'none yet'}</p>}
        </>
      )}
      {!dev.lwap?.dhcp && <ApAddress key={`${g.ip}${dev.lwap ? 1 : 0}`} dev={dev} onApply={bump} />}
      {!dev.lwap && <p className="text-xs text-muted">An autonomous access point needs an address of its own only for RADIUS (Enterprise security).</p>}
      {dev.lwap && (
        <div className="flex items-end gap-2">
          <Field label="Controller address (optional)" hint="Empty: broadcast, DHCP option 43 and the DNS name CISCO-CAPWAP-CONTROLLER are tried.">
            <Input value={prim} onChange={(e) => setPrim(e.target.value.trim())} onBlur={() => ((dev.lwap!.primary = isIp(prim) ? prim : undefined), bump())} />
          </Field>
          <Button size="sm" variant="primary" onClick={() => ((dev.lwap!.primary = isIp(prim) ? prim : undefined), search())}>
            Search controller
          </Button>
        </div>
      )}
    </section>
  );
}

/** the clients of an access point */
export function ApClients({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const l = getState(topo).links.filter((x) => x.derived && x.b.device === dev.id);
  return (
    <section>
      <h4 className="mb-1 font-semibold">Connected devices</h4>
      {l.length === 0 ? <p className="text-xs text-muted">None.</p> : l.map((x) => {
        const c = topo.devices[x.a.device];
        return (
          <p key={x.id} className="text-xs">
            {c.name} <Badge>{c.wifi?.ssid}</Badge> {Math.round(metres(c, dev))} m
          </p>
        );
      })}
    </section>
  );
}
