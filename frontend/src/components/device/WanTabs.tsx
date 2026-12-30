// WAN windows: the provider cloud (Frame Relay, phone numbers, DSL and cable lines), and the
// programs of a PC for PPPoE and dial-up.
import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { getState } from '../../engine/compute';
import { mkIface } from '../../engine/devices';
import { cloudOf } from '../../engine/wan';
import { vpnConnect, vpnDrop } from '../../engine/vpnclient';
import type { CloudCfg, Device } from '../../engine/types';
import { Button, Callout, Field, Input, Select, Tabs } from '../ui';
import { useBump } from './WifiParts';

/** "R1 Se0/0/0": what is connected to a port of the cloud */
function useNeighbour(dev: Device) {
  const topo = useSim((s) => s.topo);
  return (port: string) => {
    const l = topo.links.find((x) => [x.a, x.b].some((e) => e.device === dev.id && e.iface === port));
    const e = l && (l.a.device === dev.id ? l.b : l.a);
    return e ? (topo.devices[e.device]?.name ?? '?') : 'free';
  };
}

type Tab = 'fr' | 'lines' | 'phones';
export function CloudConfig({ dev }: { dev: Device }) {
  const [tab, setTab] = useState<Tab>('fr');
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted">The network of the provider. Ethernet ports are connected with each other (like a leased Ethernet line). The other ports need settings:</p>
      <Tabs
        tabs={[
          { id: 'fr', label: 'Frame Relay' },
          { id: 'lines', label: 'DSL and cable' },
          { id: 'phones', label: 'Phone numbers' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'fr' && <FrameRelay dev={dev} />}
      {tab === 'lines' && <Lines dev={dev} />}
      {tab === 'phones' && <Phones dev={dev} />}
    </div>
  );
}

const ports = (d: Device, n: string) => d.interfaces.filter((i) => i.name.startsWith(n)).map((i) => i.name);

function FrameRelay({ dev }: { dev: Device }) {
  const bump = useBump();
  const who = useNeighbour(dev);
  const c = cloudOf(dev);
  const list = ports(dev, 'Serial');
  const [f, setF] = useState({ ap: list[0], ad: '102', bp: list[1], bd: '201' });
  const n = (x: string) => /^\d+$/.test(x) && +x >= 16 && +x <= 1007;
  const used = (port: string, dlci: number) => c.pvcs.some((p) => [p.a, p.b].some((e) => e.port === port && e.dlci === dlci));
  const bad = f.ap === f.bp ? 'Choose two different ports' : !n(f.ad) || !n(f.bd) ? 'A DLCI is a number from 16 to 1007' : used(f.ap, +f.ad) || used(f.bp, +f.bd) ? 'This DLCI is already used on this port' : '';
  const port = (v: string, set: (x: string) => void, label: string) => (
    <Field label={label}>
      <Select className="w-full" value={v} onChange={(e) => set(e.target.value)}>
        {list.map((p) => (
          <option key={p} value={p}>
            {p} ({who(p)})
          </option>
        ))}
      </Select>
    </Field>
  );
  return (
    <div className="space-y-3">
      <h4 className="font-semibold">Virtual circuits (PVC)</h4>
      {c.pvcs.map((p, i) => (
        <p key={i} className="flex items-center gap-2 font-mono text-xs">
          {p.a.port} ({who(p.a.port)}) DLCI {p.a.dlci} &lt;-&gt; {p.b.port} ({who(p.b.port)}) DLCI {p.b.dlci}
          <button className="cursor-pointer text-bad" onClick={() => (c.pvcs.splice(i, 1), bump())} aria-label={`Delete PVC ${p.a.dlci}`}>
            <Trash2 size={13} />
          </button>
        </p>
      ))}
      <div className="grid grid-cols-4 items-end gap-2">
        {port(f.ap, (ap) => setF({ ...f, ap }), 'Port A')}
        <Field label="DLCI at A">
          <Input value={f.ad} onChange={(e) => setF({ ...f, ad: e.target.value.trim() })} />
        </Field>
        {port(f.bp, (bp) => setF({ ...f, bp }), 'Port B')}
        <Field label="DLCI at B">
          <Input value={f.bd} onChange={(e) => setF({ ...f, bd: e.target.value.trim() })} />
        </Field>
      </div>
      {bad && <p className="text-xs text-warn">{bad}</p>}
      <Button size="sm" disabled={!!bad} onClick={() => (c.pvcs.push({ a: { port: f.ap, dlci: +f.ad }, b: { port: f.bp, dlci: +f.bd } }), bump())}>
        Add PVC
      </Button>
      <h4 className="font-semibold">LMI type of the ports</h4>
      <div className="grid grid-cols-4 gap-2">
        {list.map((p) => (
          <Field key={p} label={p}>
            <Select className="w-full" value={c.lmi?.[p] ?? 'cisco'} onChange={(e) => (((c.lmi ??= {})[p] = e.target.value as 'cisco'), bump())}>
              <option value="cisco">cisco</option>
              <option value="ansi">ansi</option>
              <option value="q933a">q933a</option>
            </Select>
          </Field>
        ))}
      </div>
      <p className="text-xs text-muted">
        A DLCI is the number of a circuit on one line only. A router learns the DLCIs with LMI and the IP address of the other end with inverse ARP. Try <span className="font-mono">encapsulation frame-relay</span>, then <span className="font-mono">show frame-relay map</span> and <span className="font-mono">show frame-relay pvc</span>.
      </p>
    </div>
  );
}

function Lines({ dev }: { dev: Device }) {
  const bump = useBump();
  const who = useNeighbour(dev);
  const c: CloudCfg = cloudOf(dev);
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">Connect the line of a modem with the Ethernet port where the router of the provider stands.</p>
      {[...ports(dev, 'Modem'), ...ports(dev, 'Coaxial')].map((p) => {
        const l = c.lines.find((x) => x.port === p);
        return (
          <Field key={p} label={`${p} (${who(p)}), ${p.startsWith('Modem') ? 'DSL' : 'cable TV'}`}>
            <Select
              value={l?.eth ?? ''}
              onChange={(e) => {
                c.lines = c.lines.filter((x) => x.port !== p);
                if (e.target.value) c.lines.push({ port: p, eth: e.target.value });
                bump();
              }}
            >
              <option value="">not connected</option>
              {ports(dev, 'Ethernet').map((x) => (
                <option key={x} value={x}>
                  {x} ({who(x)})
                </option>
              ))}
            </Select>
          </Field>
        );
      })}
    </div>
  );
}

function Phones({ dev }: { dev: Device }) {
  const bump = useBump();
  const who = useNeighbour(dev);
  const c = cloudOf(dev);
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">Every modem port is a phone line. A PC with a modem card dials the number of the router.</p>
      {ports(dev, 'Modem').map((p) => (
        <Field key={p} label={`${p} (${who(p)})`}>
          <Input value={c.phones[p] ?? ''} placeholder="5551001" onChange={(e) => ((c.phones[p] = e.target.value.replace(/[^\d#*+]/g, '')), bump())} />
        </Field>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// programs of a PC
// ---------------------------------------------------------------------------
function State({ dev, iface }: { dev: Device; iface: string | undefined }) {
  const topo = useSim((s) => s.topo);
  if (!iface) return null;
  const st = getState(topo);
  const w = st.wan.get(`${dev.id}|${iface}`);
  const i = dev.interfaces.find((x) => x.name === iface);
  if (w?.peers.length) return <Callout tone="ok">Connected. Your address: {i?.ip}, the other end: {w.peers[0].ip} ({topo.devices[w.peers[0].device].name}).</Callout>;
  return <Callout tone="warn">Not connected: {w?.why ?? st.up.get(`${dev.id}|${iface}`)?.why ?? 'no answer'}</Callout>;
}

export function PppoeTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const bump = useBump();
  const h = dev.host!;
  const [f, setF] = useState({ user: h.pppoe?.user ?? '', pw: h.pppoe?.pw ?? '' });
  const drop = () => (dev.interfaces = dev.interfaces.filter((i) => i.kind !== 'dialer'));
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted">Log in at the provider over Ethernet (PPPoE), for example behind a DSL modem.</p>
      <div className="grid grid-cols-2 gap-2">
        <Field label="User name">
          <Input value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} />
        </Field>
        <Field label="Password">
          <Input type="password" value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="primary"
          onClick={() => {
            drop();
            dev.interfaces.push(mkIface(topo, 'PPP0', 'dialer', 100000));
            h.pppoe = { on: true, ...f };
            bump();
          }}
        >
          Connect
        </Button>
        {h.pppoe?.on && (
          <Button size="sm" onClick={() => (drop(), (h.pppoe = { on: false, ...f }), bump())}>
            Disconnect
          </Button>
        )}
      </div>
      {h.pppoe?.on && <State dev={dev} iface="PPP0" />}
    </div>
  );
}

export function DialTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const toast = useApp((s) => s.toast);
  const bump = useBump();
  const h = dev.host!;
  const card = dev.interfaces.find((i) => i.kind === 'modem');
  const [f, setF] = useState({ number: h.dial?.number ?? '', user: h.dial?.user ?? '', pw: h.dial?.pw ?? '' });
  if (!card)
    return (
      <div className="space-y-2 text-sm">
        <p>This PC has no modem.</p>
        <Button size="sm" onClick={() => (dev.interfaces.push(mkIface(topo, 'Modem0', 'modem', 56)), bump(), toast('Modem card installed. Connect it with a phone line to a WAN cloud', 'ok'))}>
          Install modem card
        </Button>
      </div>
    );
  return (
    <div className="space-y-3 text-sm">
      <div className="grid grid-cols-3 gap-2">
        <Field label="Phone number">
          <Input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value.trim() })} placeholder="5551001" />
        </Field>
        <Field label="User name">
          <Input value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} />
        </Field>
        <Field label="Password">
          <Input type="password" value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={!f.number} onClick={() => ((h.dial = { on: true, ...f }), bump())}>
          Dial
        </Button>
        {h.dial?.on && (
          <Button size="sm" onClick={() => ((h.dial = { on: false, ...f }), (card.ip = card.mask = undefined), bump())}>
            Hang up
          </Button>
        )}
      </div>
      {h.dial?.on && <State dev={dev} iface={card.name} />}
      <p className="text-xs text-muted">
        The router needs a modem card (WIC-1AM): <span className="font-mono">interface Modem0/0/0</span>, <span className="font-mono">ip address</span>, <span className="font-mono">encapsulation ppp</span>, <span className="font-mono">ppp authentication pap</span>, <span className="font-mono">peer default ip address 10.0.0.2</span>, <span className="font-mono">no shutdown</span>.
      </p>
    </div>
  );
}

export function VpnTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const bump = useBump();
  const h = dev.host!;
  const [f, setF] = useState({ server: h.vpn?.server ?? '', group: h.vpn?.group ?? '', key: h.vpn?.key ?? '', user: h.vpn?.user ?? '', pw: h.vpn?.pw ?? '' });
  const v = dev.runtime.vpn;
  const field = (k: keyof typeof f, label: string, secret = false) => (
    <Field label={label}>
      <Input type={secret ? 'password' : 'text'} value={f[k]} onChange={(e) => setF({ ...f, [k]: secret ? e.target.value : e.target.value.trim() })} />
    </Field>
  );
  return (
    <div className="space-y-3 text-sm">
      <div className="grid grid-cols-2 gap-2">
        {field('server', 'VPN server (IP address)')}
        {field('group', 'Group name')}
        {field('key', 'Group password', true)}
        {field('user', 'VPN user')}
        {field('pw', 'VPN password', true)}
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={!f.server || !f.group} onClick={() => ((h.vpn = { on: true, ...f }), vpnConnect(topo, dev), bump())}>
          Connect
        </Button>
        {h.vpn?.on && (
          <Button size="sm" onClick={() => ((h.vpn = { on: false, ...f }), vpnDrop(topo, dev), bump())}>
            Disconnect
          </Button>
        )}
      </div>
      {h.vpn?.on && v && (
        <Callout tone={v.ok ? 'ok' : 'warn'}>
          {v.ok ? `Connected to ${topo.devices[v.server!]?.name}. Your address in the office: ${v.ip}. ${v.split ? 'Only the office networks go through the tunnel (split tunnel).' : 'Everything goes through the tunnel.'}` : `Not connected: ${v.why}`}
        </Callout>
      )}
    </div>
  );
}
