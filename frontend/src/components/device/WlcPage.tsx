// Web page of the wireless LAN controller: Monitor, WLANs, Controller, Wireless, Security, Management.
import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { getState } from '../../engine/compute';
import { isIp, isValidMask } from '../../engine/ip';
import { CHANNELS, SECURITY, channelOf, dbm, isEnt, signal } from '../../engine/wifi';
import { MAX_WLANS, apsOf, mgmtOf, removeWlcIface, setWlcIface, wlcTick } from '../../engine/wlc';
import type { Device, Wlan } from '../../engine/types';
import { Badge, Button, Callout, Field, Input, Select, Tabs, Toggle } from '../ui';
import { MacList, SecurityFields, useBump } from './WifiParts';

type Tab = 'monitor' | 'wlans' | 'controller' | 'wireless' | 'security' | 'management';
type P = { dev: Device; bump: () => void };

export function WlcPage({ dev, onSaved }: { dev: Device; onSaved?: () => void }) {
  const [tab, setTab] = useState<Tab>(mgmtOf(dev).ip ? 'monitor' : 'controller');
  const topo = useSim((s) => s.topo);
  const bump0 = useBump();
  const bump = () => {
    topo.rev++;
    wlcTick(topo, true);
    bump0();
    onSaved?.();
  };
  const p = { dev, bump };
  return (
    <div className="space-y-3 text-sm">
      <Tabs
        tabs={[
          { id: 'monitor', label: 'Monitor' },
          { id: 'wlans', label: 'WLANs' },
          { id: 'controller', label: 'Controller' },
          { id: 'wireless', label: 'Wireless' },
          { id: 'security', label: 'Security' },
          { id: 'management', label: 'Management' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'monitor' && <Monitor {...p} />}
      {tab === 'wlans' && <Wlans {...p} />}
      {tab === 'controller' && <Controller {...p} />}
      {tab === 'wireless' && <Wireless {...p} />}
      {tab === 'security' && <Security {...p} />}
      {tab === 'management' && <Management {...p} />}
    </div>
  );
}

const th = 'py-1 pr-3 text-left font-medium text-muted';
const td = 'py-1 pr-3';

function Monitor({ dev, bump }: P) {
  const topo = useSim((s) => s.topo);
  const aps = apsOf(topo, dev);
  const links = getState(topo).links.filter((l) => l.derived && aps.some((a) => a.id === l.b.device));
  return (
    <div className="space-y-3">
      {!mgmtOf(dev).ip && <Callout tone="warn">First give the controller an address: tab Controller, interface management.</Callout>}
      <p>
        <b>{aps.length}</b> access point{aps.length === 1 ? '' : 's'}, <b>{links.length}</b> client{links.length === 1 ? '' : 's'}, <b>{dev.wlc!.wlans.filter((w) => w.on).length}</b> WLANs on.{' '}
        <Button size="sm" onClick={bump}>
          Refresh
        </Button>
      </p>
      {links.length > 0 && (
        <table className="w-full text-xs">
          <thead>
            <tr>
              {['Client', 'IP address', 'WLAN', 'Access point', 'Signal'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {links.map((l) => {
              const c = topo.devices[l.a.device];
              const ap = topo.devices[l.b.device];
              return (
                <tr key={l.id} className="border-t border-line">
                  <td className={td}>{c.name}</td>
                  <td className={`${td} font-mono`}>{c.interfaces.find((i) => i.name === l.a.iface)?.ip ?? 'none'}</td>
                  <td className={td}>{c.wifi?.ssid}</td>
                  <td className={td}>{ap.name}</td>
                  <td className={td}>{dbm(signal(ap, c))} dBm</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <section>
        <h4 className="mb-1 font-semibold">Log</h4>
        <pre className="max-h-40 overflow-auto rounded border border-line bg-panel2 p-2 text-[11px]">{(dev.runtime.wlcLog ?? []).slice(-20).join('\n') || 'Nothing yet.'}</pre>
      </section>
    </div>
  );
}

function Wlans({ dev, bump }: P) {
  const c = dev.wlc!;
  const [open, setOpen] = useState<number | null>(null);
  const [n, setN] = useState({ profile: '', ssid: '' });
  const add = () => {
    let id = 1;
    while (c.wlans.some((w) => w.id === id)) id++;
    c.wlans.push({ id, profile: n.profile.trim(), ssid: n.ssid.trim() || n.profile.trim(), on: false, iface: 'management', security: 'wpa2-psk', password: '' });
    setN({ profile: '', ssid: '' });
    setOpen(id);
    bump();
  };
  return (
    <div className="space-y-3">
      {c.wlans.map((w) => (
        <div key={w.id} className="rounded-md border border-line p-2">
          <div className="flex flex-wrap items-center gap-2">
            <b>{w.id}</b> {w.profile} <Badge>{w.ssid}</Badge> <Badge tone={w.on ? 'ok' : 'default'}>{w.on ? 'enabled' : 'disabled'}</Badge>
            <span className="text-xs text-muted">{SECURITY[w.security]}, interface {w.iface}</span>
            <span className="flex-1" />
            <Button size="sm" onClick={() => setOpen(open === w.id ? null : w.id)}>
              {open === w.id ? 'Close' : 'Edit'}
            </Button>
            <Button size="sm" variant="ghost" aria-label={`Delete WLAN ${w.profile}`} onClick={() => ((c.wlans = c.wlans.filter((x) => x !== w)), bump())}>
              <Trash2 size={14} />
            </Button>
          </div>
          {open === w.id && <WlanForm dev={dev} w={w} bump={bump} />}
        </div>
      ))}
      <div className="flex items-end gap-2">
        <Field label="Profile name">
          <Input value={n.profile} onChange={(e) => setN({ ...n, profile: e.target.value })} />
        </Field>
        <Field label="SSID">
          <Input value={n.ssid} onChange={(e) => setN({ ...n, ssid: e.target.value })} />
        </Field>
        <Button size="sm" variant="primary" disabled={!n.profile.trim() || c.wlans.length >= MAX_WLANS || c.wlans.some((w) => w.profile === n.profile.trim())} onClick={add}>
          Create new
        </Button>
      </div>
    </div>
  );
}

function WlanForm({ dev, w, bump }: { dev: Device; w: Wlan; bump: () => void }) {
  const toast = useApp((s) => s.toast);
  const [f, setF] = useState<Wlan>({ ...w });
  const c = dev.wlc!;
  return (
    <div className="mt-2 space-y-3 border-t border-line pt-2">
      <div className="grid grid-cols-2 gap-2">
        <Field label="SSID">
          <Input value={f.ssid} onChange={(e) => setF({ ...f, ssid: e.target.value })} />
        </Field>
        <Field label="Interface (VLAN of the clients)">
          <Select className="w-full" value={f.iface} onChange={(e) => setF({ ...f, iface: e.target.value })}>
            {dev.interfaces.filter((i) => i.kind === 'vlan').map((i) => (
              <option key={i.name} value={i.name}>
                {i.name} ({i.vlanId ? `VLAN ${i.vlanId}` : 'untagged'})
              </option>
            ))}
          </Select>
        </Field>
        <SecurityFields s={{ security: f.security, password: f.password }} onChange={(p) => setF({ ...f, security: p.security ?? f.security, password: p.password ?? f.password })} noRadius />
        {isEnt(f) && (
          <Field label="RADIUS server" hint={c.radius.length ? undefined : 'Add one in the tab Security first.'}>
            <Select className="w-full" value={f.radius ?? 0} onChange={(e) => setF({ ...f, radius: +e.target.value })}>
              {c.radius.map((r, i) => (
                <option key={i} value={i}>
                  {r.ip}:{r.port}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Toggle checked={f.on} onChange={(v) => setF({ ...f, on: v })} label="Status: enabled" />
        <Toggle checked={!f.hidden} onChange={(v) => setF({ ...f, hidden: !v || undefined })} label="Broadcast SSID" />
        <Toggle checked={!!f.macFilter} onChange={(v) => setF({ ...f, macFilter: v || undefined })} label="MAC filtering (list in Security)" />
        <Toggle checked={!!f.local} onChange={(v) => setF({ ...f, local: v || undefined, localVlan: f.localVlan ?? 1 })} label="FlexConnect local switching" />
        {f.local && (
          <Field label="VLAN at the access point" hint="Only for access points in the mode FlexConnect. 1 = untagged.">
            <Input value={f.localVlan ?? 1} onChange={(e) => setF({ ...f, localVlan: Math.min(4094, +e.target.value || 1) })} />
          </Field>
        )}
      </div>
      <Button variant="primary" size="sm" disabled={!f.ssid.trim()} onClick={() => (Object.assign(w, f), bump(), toast(`WLAN ${w.profile} saved${w.on ? '' : '. It is still disabled'}`, 'ok'))}>
        Apply
      </Button>
    </div>
  );
}

function Controller({ dev, bump }: P) {
  const topo = useSim((s) => s.topo);
  const toast = useApp((s) => s.toast);
  const blank = { name: '', vlan: '', ip: '', mask: '255.255.255.0', gw: '' };
  const m = mgmtOf(dev);
  const [f, setF] = useState(m.ip ? blank : { name: 'management', vlan: '0', ip: '', mask: '255.255.255.0', gw: '' });
  const ok = /^\d+$/.test(f.vlan) && isIp(f.ip) && isValidMask(f.mask) && (!f.gw || isIp(f.gw));
  const pools = dev.services!.dhcp;
  const [p, setP] = useState({ name: '', start: '', mask: '255.255.255.0', gateway: '', dns: '', max: 50 });
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h4 className="font-semibold">Interfaces</h4>
        <table className="w-full text-xs">
          <thead>
            <tr>
              {['Name', 'VLAN', 'IP address', ''].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {dev.interfaces.filter((i) => i.kind === 'vlan').map((i) => (
              <tr key={i.name} className="border-t border-line">
                <td className={td}>{i.name}</td>
                <td className={td}>{i.vlanId || 'untagged'}</td>
                <td className={`${td} font-mono`}>{i.ip ? `${i.ip} ${i.mask}` : 'none'}</td>
                <td className={td}>
                  <Button size="sm" onClick={() => setF({ name: i.name, vlan: String(i.vlanId ?? 0), ip: i.ip ?? '', mask: i.mask ?? '255.255.255.0', gw: i.name === 'management' ? (dev.apGateway ?? '') : '' })}>
                    Edit
                  </Button>{' '}
                  {i.name !== 'management' && (
                    <Button size="sm" variant="ghost" aria-label={`Delete interface ${i.name}`} onClick={() => { const e = removeWlcIface(topo, dev, i.name); if (e) toast(e, 'error'); else bump(); }}>
                      <Trash2 size={13} />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="grid grid-cols-5 items-end gap-2">
          <Field label="Name">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.trim() })} />
          </Field>
          <Field label="VLAN (0 = untagged)">
            <Input value={f.vlan} onChange={(e) => setF({ ...f, vlan: e.target.value.trim() })} />
          </Field>
          <Field label="IP address">
            <Input value={f.ip} onChange={(e) => setF({ ...f, ip: e.target.value.trim() })} />
          </Field>
          <Field label="Mask">
            <Input value={f.mask} onChange={(e) => setF({ ...f, mask: e.target.value.trim() })} />
          </Field>
          {f.name === 'management' && (
            <Field label="Gateway">
              <Input value={f.gw} onChange={(e) => setF({ ...f, gw: e.target.value.trim() })} />
            </Field>
          )}
        </div>
        <Button
          size="sm"
          variant="primary"
          disabled={!ok || !f.name}
          onClick={() => {
            const e = setWlcIface(topo, dev, f.name, { vlan: +f.vlan, ip: f.ip, mask: f.mask, gw: f.gw });
            if (e) return toast(e, 'error');
            toast(`Interface ${f.name} saved`, 'ok');
            setF(blank);
            bump();
          }}
        >
          Save interface
        </Button>
        <p className="text-xs text-muted">Each WLAN uses one interface. The switch port of the controller must be a trunk with these VLANs; the untagged one is its native VLAN.</p>
      </section>
      <section className="space-y-2">
        <h4 className="font-semibold">Internal DHCP server</h4>
        {pools.pools.map((x) => (
          <p key={x.name} className="flex items-center gap-2 text-xs">
            {x.name}: from {x.start} {x.mask}, {x.max} addresses, gateway {x.gateway || '-'}
            <button className="cursor-pointer text-bad" aria-label={`Delete scope ${x.name}`} onClick={() => ((pools.pools = pools.pools.filter((y) => y !== x)), (pools.enabled = pools.pools.length > 0), bump())}>
              <Trash2 size={13} />
            </button>
          </p>
        ))}
        <div className="grid grid-cols-3 items-end gap-2">
          {(['name', 'start', 'mask', 'gateway', 'dns'] as const).map((k) => (
            <Field key={k} label={{ name: 'Scope name', start: 'First address', mask: 'Mask', gateway: 'Gateway', dns: 'DNS server' }[k]}>
              <Input value={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.value.trim() })} />
            </Field>
          ))}
          <Field label="Addresses">
            <Input type="number" value={p.max} onChange={(e) => setP({ ...p, max: +e.target.value })} />
          </Field>
        </div>
        <Button size="sm" disabled={!p.name || !isIp(p.start) || !isValidMask(p.mask) || p.max < 1 || pools.pools.some((x) => x.name === p.name)} onClick={() => (pools.pools.push({ ...p }), (pools.enabled = true), setP({ ...p, name: '', start: '' }), bump())}>
          Add scope
        </Button>
      </section>
    </div>
  );
}

function Wireless({ dev, bump }: P) {
  const topo = useSim((s) => s.topo);
  const c = dev.wlc!;
  const aps = apsOf(topo, dev);
  if (!aps.length) return <Callout>No access point has joined. On the access point choose the mode Lightweight (tab Config): there you also see why it does not find this controller.</Callout>;
  return (
    <div className="space-y-2">
      {aps.map((ap) => {
        const x = (c.aps[ap.id] ??= {});
        return (
          <div key={ap.id} className="space-y-2 rounded-md border border-line p-2">
            <div className="flex flex-wrap items-center gap-2">
              <b>{ap.name}</b> <span className="text-xs text-muted">{ap.model}, {ap.interfaces[0].ip}, found by {ap.runtime.capwap?.how}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="AP mode">
                <Select className="w-full" value={x.flex ? 'flex' : 'local'} onChange={(e) => ((x.flex = e.target.value === 'flex' || undefined), bump())}>
                  <option value="local">local (all traffic through the tunnel)</option>
                  <option value="flex">FlexConnect</option>
                </Select>
              </Field>
              <Field label="Channel">
                <Select
                  className="w-full"
                  value={x.channel ?? 0}
                  onChange={(e) => {
                    x.channel = +e.target.value || undefined;
                    if (x.channel) (ap.radio ??= {}).channel = x.channel;
                    bump();
                  }}
                >
                  <option value={0}>Automatic (now {channelOf(ap)})</option>
                  {CHANNELS.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="flex flex-wrap gap-3 text-xs">
              WLANs:
              {c.wlans.map((w) => (
                <Toggle
                  key={w.id}
                  checked={!x.wlans || x.wlans.includes(w.id)}
                  label={w.profile}
                  onChange={(v) => {
                    const all = x.wlans ?? c.wlans.map((y) => y.id);
                    const next = v ? [...all, w.id] : all.filter((y) => y !== w.id);
                    x.wlans = c.wlans.every((y) => next.includes(y.id)) ? undefined : next;
                    bump();
                  }}
                />
              ))}
              {!c.wlans.length && 'none yet'}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Security({ dev, bump }: P) {
  const c = dev.wlc!;
  const [r, setR] = useState({ ip: '', port: '1812', key: '' });
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h4 className="font-semibold">RADIUS authentication servers</h4>
        {c.radius.map((x, i) => (
          <p key={i} className="flex items-center gap-2 text-xs">
            {i + 1}. {x.ip} port {x.port}
            <button
              className="cursor-pointer text-bad"
              aria-label={`Delete RADIUS server ${x.ip}`}
              onClick={() => {
                c.radius.splice(i, 1);
                for (const w of c.wlans) if ((w.radius ?? 0) > i) w.radius!--;
                bump();
              }}
            >
              <Trash2 size={13} />
            </button>
          </p>
        ))}
        <div className="flex items-end gap-2">
          <Field label="Server IP address">
            <Input value={r.ip} onChange={(e) => setR({ ...r, ip: e.target.value.trim() })} />
          </Field>
          <Field label="Port">
            <Input value={r.port} onChange={(e) => setR({ ...r, port: e.target.value.trim() })} />
          </Field>
          <Field label="Shared secret">
            <Input value={r.key} onChange={(e) => setR({ ...r, key: e.target.value })} />
          </Field>
          <Button size="sm" disabled={!isIp(r.ip) || !r.key || !/^\d+$/.test(r.port)} onClick={() => (c.radius.push({ ip: r.ip, port: +r.port, key: r.key }), setR({ ip: '', port: '1812', key: '' }), bump())}>
            Add server
          </Button>
        </div>
        <p className="text-xs text-muted">On the server (Services, AAA) add the management address of this controller as a RADIUS client with the same secret.</p>
      </section>
      <section className="space-y-2">
        <h4 className="font-semibold">MAC filtering</h4>
        <p className="text-xs text-muted">WLANs with MAC filtering accept only these devices.</p>
        <MacList macs={c.macs.map((m) => m.mac)} onAdd={(mac) => (c.macs.push({ mac }), bump())} onRemove={(mac) => ((c.macs = c.macs.filter((x) => x.mac !== mac)), bump())} />
      </section>
    </div>
  );
}

function Management({ dev, bump }: P) {
  const a = dev.wlc!.admin;
  const toast = useApp((s) => s.toast);
  const [f, setF] = useState({ user: a.user, pw: '' });
  return (
    <div className="flex items-end gap-2">
      <Field label="Administrator">
        <Input value={f.user} onChange={(e) => setF({ ...f, user: e.target.value.trim() })} />
      </Field>
      <Field label="New password" hint={a.pw === 'Cisco123' ? 'Now: Cisco123. Change it.' : undefined}>
        <Input value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} />
      </Field>
      <Button size="sm" disabled={!f.user || f.pw.length < 4} onClick={() => (Object.assign(a, f), setF({ ...f, pw: '' }), bump(), toast('Login changed', 'ok'))}>
        Change
      </Button>
    </div>
  );
}
