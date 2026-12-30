import { dot1xTick } from '../../engine/security';
import { getState } from '../../engine/compute';
import { NIC_LABEL, nicsOf, setNics, type NicKind } from '../../engine/hardware';
import { clientNic } from '../../engine/dhcp';
import { SECURITY, addWifiCard, channelOf, dbm, isEnt, metres, removeWifiCard, scan, setMobileData, simOf, wifiLogin, wifiSpeed, wifiState } from '../../engine/wifi';
import { useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useSim, useApp } from '../../lib/store';
import { dhcpRelease, dhcpRenew } from '../../engine/services';
import { isIp, isValidMask, maskToPrefix, sameSubnet } from '../../engine/ip';
import { isMobile, mkIface } from '../../engine/devices';
import type { Device, Iface } from '../../engine/types';
import { Badge, Button, Callout, Field, Input, Select, Toggle } from '../ui';
import { fmt6, parse6, parseCidr6 } from '../../engine/ip6';
import { getState6, hostNic6 } from '../../engine/compute6';

export function HostConfig({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  const setSim = useSim((s) => s.setSim);
  useSim((s) => s.version);
  const toast = useApp((s) => s.toast);
  const h = dev.host!;
  const [gw, setGw] = useState(h.gateway || '');
  const [dns, setDns] = useState(h.dns || '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const bump = () => {
    topo.rev++;
    touch();
  };
  const setDhcp = (on: boolean) => {
    h.dhcp = on;
    if (on) {
      renew();
    } else {
      h.apipa = false;
      bump();
    }
  };
  const renew = () => {
    const r = dhcpRenew(topo, dev.id);
    setSim({ title: `DHCP on ${dev.name}`, steps: r.steps, ok: r.ok, note: r.message.split('\n')[r.ok ? 1 : 0] });
    setMsg({ ok: r.ok, text: r.message });
    setGw(dev.host?.gateway || '');
    setDns(dev.host?.dns || '');
    bump();
  };
  const phone = dev.type === 'ipphone' || !!dev.thing || !!dev.ctl;
  const nics = dev.type === 'ipphone' ? dev.interfaces.filter((i) => i.kind === 'vlan') : dev.interfaces.filter((i) => i.kind !== 'dialer' && i.kind !== 'modem' && i.kind !== 'pin'); // the two ports of a phone are a switch
  const dhcpNic = h.dhcp ? clientNic(topo, dev)?.name : undefined;
  const firstIp = nics.find((i) => i.ip);
  const gwWarn = gw && firstIp?.ip && firstIp.mask && isIp(gw) && !sameSubnet(gw, firstIp.ip, firstIp.mask);

  return (
    <div className="space-y-4 text-sm">
      {isMobile(dev.type) && <WifiForm dev={dev} onApply={bump} />}
      {isMobile(dev.type) && <Toggle checked={!!simOf(dev)} onChange={(v) => (setMobileData(topo, dev, v), bump())} label="Mobile data (4G over a cell tower)" />}
      <section className="space-y-2">
        <h4 className="font-semibold">IP configuration</h4>
        <div className="flex gap-4">
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={h.dhcp} onChange={() => setDhcp(true)} /> DHCP
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={!h.dhcp} onChange={() => setDhcp(false)} /> Static
          </label>
          {h.dhcp && (
            <Button size="sm" onClick={renew}>
              <RefreshCw size={13} /> Renew (ipconfig /renew)
            </Button>
          )}
          {h.dhcp && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                dhcpRelease(topo, dev.id);
                setMsg({ ok: true, text: 'Address released' });
                bump();
              }}
            >
              Release
            </Button>
          )}
        </div>
        {msg && <Callout tone={msg.ok ? 'ok' : 'warn'}>{msg.text}</Callout>}
        {h.apipa && <Callout tone="warn">APIPA address (169.254.x.x): no DHCP server answered. Check the cable/VLAN, the DHCP pool, or the "ip helper-address" on the router.</Callout>}
        {nics.map((n) => (
          <NicForm key={n.name} dev={dev} nic={n} disabled={h.dhcp && n.name === dhcpNic} onApply={bump} />
        ))}
        <div className="grid grid-cols-2 gap-2">
          <Field label="Default gateway">
            <Input value={gw} onChange={(e) => setGw(e.target.value)} disabled={h.dhcp} placeholder="192.168.1.1" />
          </Field>
          <Field label="DNS server">
            <Input value={dns} onChange={(e) => setDns(e.target.value)} disabled={h.dhcp} placeholder="8.8.8.8" />
          </Field>
        </div>
        {gwWarn && <Callout tone="warn">The default gateway {gw} is not in the same subnet as {firstIp!.ip}/{maskToPrefix(firstIp!.mask!)}. The PC will not be able to reach other networks.</Callout>}
        {!h.dhcp && (
          <Button
            size="sm"
            disabled={(!!gw && !isIp(gw)) || (!!dns && !isIp(dns))}
            onClick={() => {
              h.gateway = gw || undefined;
              h.dns = dns || undefined;
              bump();
              toast('Gateway / DNS saved', 'ok');
            }}
          >
            Apply gateway & DNS
          </Button>
        )}
      </section>
      {!phone && <Ipv6Form dev={dev} onApply={bump} />}
      {!phone && !isMobile(dev.type) && <section className="space-y-1">
        <h4 className="font-semibold">Operating system</h4>
        <Select
          value={h.os ?? 'windows'}
          onChange={(e) => {
            h.os = e.target.value === 'windows' ? undefined : (e.target.value as 'linux' | 'macos');
            bump();
          }}
          aria-label="Operating system"
        >
          <option value="windows">Windows (ipconfig, tracert, nslookup)</option>
          <option value="linux">Linux (ip addr, ip route, dig)</option>
          <option value="macos">macOS (ifconfig, networksetup, dig)</option>
        </Select>
        <p className="text-xs text-muted">Only the commands of the Command Prompt change; the network settings stay the same. Type help there to see the list.</p>
      </section>}
      {(dev.type === 'laptop' || (dev.wifi && !isMobile(dev.type))) && <WifiForm dev={dev} onApply={bump} />}
      {['pc', 'laptop'].includes(dev.type) && <PortLogin dev={dev} onApply={bump} />}
      {['pc', 'server', 'printer', 'laptop'].includes(dev.type) && <NetworkCards dev={dev} onApply={bump} />}
      {['pc', 'server', 'printer'].includes(dev.type) && (
        <Button
          size="sm"
          onClick={() => {
            const why = dev.wifi ? removeWifiCard(topo, dev) : addWifiCard(topo, dev);
            if (why) toast(why, 'error');
            bump();
          }}
        >
          {dev.wifi ? 'Remove Wi-Fi card' : 'Install Wi-Fi card'}
        </Button>
      )}
    </div>
  );
}

/** 802.1X supplicant: the login at the switch port */
function PortLogin({ dev, onApply }: { dev: Device; onApply: () => void }) {
  const topo = useSim((s) => s.topo);
  const h = dev.host!;
  const [f, setF] = useState({ user: h.dot1x?.user ?? '', pw: h.dot1x?.pw ?? '' });
  const set = (on: boolean) => {
    h.dot1x = { on, ...f };
    topo.rev++;
    dot1xTick(topo, getState(topo));
    onApply();
  };
  const port = Object.values(topo.devices).flatMap((d) => Object.entries(d.runtime.dot1x ?? {}).filter(([, r]) => r.mac && dev.interfaces.some((i) => i.mac === r.mac)).map(([n, r]) => ({ d, n, r })))[0];
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Login at the switch port (802.1X)</h4>
      <div className="grid grid-cols-2 gap-2">
        <Field label="802.1X user">
          <Input value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} />
        </Field>
        <Field label="802.1X password">
          <Input type="password" value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={!f.user} onClick={() => set(true)}>
          Log in
        </Button>
        {h.dot1x?.on && (
          <Button size="sm" variant="ghost" onClick={() => set(false)}>
            Log out
          </Button>
        )}
      </div>
      {port && (
        <Callout tone={port.r.ok ? 'ok' : 'warn'}>
          {port.d.name} {port.n}: {port.r.ok ? `authorized${port.r.vlan ? ` in VLAN ${port.r.vlan}` : ''}` : `not authorized, ${port.r.why}`}
        </Callout>
      )}
    </section>
  );
}

function NetworkCards({ dev, onApply }: { dev: Device; onApply: () => void }) {
  const topo = useSim((s) => s.topo);
  const toast = useApp((s) => s.toast);
  const cards = nicsOf(dev);
  const put = (l: NicKind[]) => {
    const gone = setNics(topo, dev, l, (n, k, bw) => mkIface(topo, n, k, bw));
    if (gone.length) toast(`${gone.join(', ')} removed with its cable`, 'info');
    onApply();
  };
  return (
    <section className="space-y-1">
      <h4 className="font-semibold">Network cards</h4>
      {cards.map((k, n) => (
        <div key={n} className="flex items-center gap-2">
          <Select value={k} aria-label={`Network card ${n + 1}`} onChange={(e) => put(cards.map((x, i) => (i === n ? (e.target.value as NicKind) : x)))}>
            {Object.entries(NIC_LABEL).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
          {cards.length > 1 && (
            <Button size="sm" variant="ghost" onClick={() => put(cards.filter((_, i) => i !== n))} aria-label={`Remove network card ${n + 1}`}>
              <Trash2 size={13} />
            </Button>
          )}
        </div>
      ))}
      <Button size="sm" disabled={cards.length > 3} onClick={() => put([...cards, 'ge'])}>
        Add a network card
      </Button>
    </section>
  );
}

function NicForm({ dev, nic, disabled, onApply }: { dev: Device; nic: Iface; disabled: boolean; onApply: () => void }) {
  const [ip, setIp] = useState(nic.ip || '');
  const [mask, setMask] = useState(nic.mask || '255.255.255.0');
  const toast = useApp((s) => s.toast);
  const shown = disabled ? nic.ip || '' : ip;
  const shownMask = disabled ? nic.mask || '' : mask;
  return (
    <div className="rounded-md border border-line p-2">
      <div className="mb-1 flex items-center gap-2 text-xs">
        <b>{nic.name}</b>
        <span className="font-mono text-muted">{nic.mac}</span>
        {nic.kind === 'wireless' && <Badge>{dev.wifi?.ssid ? `SSID ${dev.wifi.ssid}` : 'not associated'}</Badge>}
      </div>
      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
        <Field label="IPv4 address">
          <Input value={shown} onChange={(e) => setIp(e.target.value)} disabled={disabled} />
        </Field>
        <Field label="Subnet mask">
          <Input value={shownMask} onChange={(e) => setMask(e.target.value)} disabled={disabled} />
        </Field>
        {!disabled && (
          <Button
            size="sm"
            disabled={(!!ip && !isIp(ip)) || (!!ip && !isValidMask(mask))}
            onClick={() => {
              nic.ip = ip || undefined;
              nic.mask = ip ? mask : undefined;
              dev.host!.apipa = false;
              onApply();
              toast(`${nic.name} ${ip ? `set to ${ip}/${maskToPrefix(mask)}` : 'IP removed'}`, 'ok');
            }}
          >
            Apply
          </Button>
        )}
      </div>
    </div>
  );
}

function WifiForm({ dev, onApply }: { dev: Device; onApply: () => void }) {
  const [ssid, setSsid] = useState(dev.wifi?.ssid || '');
  const [user, setUser] = useState(dev.wifi?.user || '');
  const [pw, setPw] = useState(dev.wifi?.password || '');
  const topo = useSim((s) => s.topo);
  const heard = scan(topo, dev);
  const shown = heard.filter((h, i) => !h.s.hidden && heard.findIndex((x) => x.s.ssid === h.s.ssid) === i);
  const known = heard.find((h) => h.s.ssid === ssid);
  const now = dev.wifi?.ssid ? wifiState(topo, dev) : null;
  const ent = !!known && isEnt(known.s);
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Wi-Fi (Wireless0)</h4>
      <div className="space-y-1" data-testid="wifi-list">
        {shown.map((h) => (
          <button key={h.s.ssid} type="button" onClick={() => setSsid(h.s.ssid)} className={`flex w-full cursor-pointer items-center gap-2 rounded border px-2 py-1 text-left text-xs ${h.s.ssid === ssid ? 'border-accent' : 'border-line'}`}>
            <span className="flex items-end gap-px" aria-hidden>
              {[15, 40, 60, 80].map((n, i) => (
                <span key={n} className={h.signal >= n ? 'bg-ok' : 'bg-line'} style={{ width: 3, height: 4 + i * 3 }} />
              ))}
            </span>
            <b>{h.s.ssid}</b>
            <span className="text-muted">
              {SECURITY[h.s.security]}, channel {channelOf(h.ap)}, {dbm(h.signal)} dBm, {h.ap.name}
            </span>
          </button>
        ))}
        {!shown.length && <p className="text-xs text-muted">No network in range. A hidden network must be typed below.</p>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="SSID">
          <Input value={ssid} onChange={(e) => setSsid(e.target.value)} />
        </Field>
        {ent && (
          <Field label="User name">
            <Input value={user} onChange={(e) => setUser(e.target.value)} />
          </Field>
        )}
        {known?.s.security !== 'open' && (
          <Field label={known?.s.security === 'wep' ? 'WEP key' : 'Wi-Fi password'}>
            <Input value={pw} onChange={(e) => setPw(e.target.value)} type="password" />
          </Field>
        )}
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => {
            dev.wifi = ssid ? { ssid, password: pw, ...(ent && user ? { user } : {}) } : {};
            topo.rev++;
            delete dev.runtime.eap;
            wifiLogin(topo, dev.id);
            onApply();
          }}
        >
          Connect
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            dev.wifi = {};
            setSsid('');
            onApply();
          }}
        >
          Disconnect
        </Button>
      </div>
      {now?.on && (
        <Callout tone="ok">
          Connected to {now.on.ap.name}: {dbm(now.on.signal)} dBm, about {wifiSpeed(topo, dev, now.on.ap)} Mbit/s, {Math.round(metres(now.on.ap, dev))} m away.
        </Callout>
      )}
      {now?.why && <Callout tone="warn">Not connected: {now.why}</Callout>}
    </section>
  );
}

function Ipv6Form({ dev, onApply }: { dev: Device; onApply: () => void }) {
  const topo = useSim((s) => s.topo);
  const toast = useApp((s) => s.toast);
  const h = dev.host!;
  const mode = h.ipv6Mode ?? 'off';
  const [addr, setAddr] = useState(h.ipv6 || '');
  const [gw, setGw] = useState(h.ipv6Gateway || '');
  const setMode = (m: 'off' | 'static' | 'auto') => {
    h.ipv6Mode = m;
    onApply();
  };
  const s6 = getState6(topo);
  const nic = hostNic6(dev);
  const list = nic ? s6.addrs.get(`${dev.id}|${nic.name}`) || [] : [];
  const g = s6.gw.get(dev.id);
  const why = s6.slaacFail.get(dev.id);
  const dns6 = s6.dhcp.get(dev.id)?.dns;
  const dhcpWhy = s6.dhcpFail.get(dev.id);
  const addrBad = !!addr && !parseCidr6(addr);
  const gwBad = !!gw && parse6(gw) === null;
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">IPv6 configuration</h4>
      <div className="flex gap-4">
        {(['off', 'auto', 'static'] as const).map((m) => (
          <label key={m} className="flex items-center gap-1.5">
            <input type="radio" checked={mode === m} onChange={() => setMode(m)} /> {m === 'off' ? 'Off' : m === 'auto' ? 'Automatic (SLAAC / DHCPv6)' : 'Static'}
          </label>
        ))}
      </div>
      {mode === 'static' && (
        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <Field label="IPv6 address / prefix">
            <Input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="2001:db8:1::10/64" />
          </Field>
          <Field label="IPv6 gateway">
            <Input value={gw} onChange={(e) => setGw(e.target.value)} placeholder="2001:db8:1::1 or fe80::1" />
          </Field>
          <Button
            size="sm"
            disabled={addrBad || gwBad}
            onClick={() => {
              const c = parseCidr6(addr);
              h.ipv6 = c ? `${fmt6(c.addr)}/${c.len}` : undefined;
              h.ipv6Gateway = gw ? fmt6(parse6(gw)!) : undefined;
              onApply();
              toast('IPv6 settings saved', 'ok');
            }}
          >
            Apply
          </Button>
        </div>
      )}
      {mode !== 'off' && (
        <div className="rounded-md border border-line p-2 font-mono text-xs">
          {list.length === 0 && <div className="text-muted">No IPv6 address (is the NIC connected?)</div>}
          {list.map((a) => (
            <div key={String(a.addr)}>
              {a.type === 'link-local' ? 'Link-local' : 'Global'}: {fmt6(a.addr, false)}/{a.len}
              {a.origin === 'slaac' ? ' (SLAAC)' : a.origin === 'dhcp' ? ' (DHCPv6)' : ''}
            </div>
          ))}
          <div>Gateway: {g ? `${fmt6(g.ip, false)}${g.from === 'ra' ? ' (from router advertisement)' : ''}` : '—'}</div>
          {!!dns6?.length && <div>DNS: {dns6.join(', ')} (DHCPv6)</div>}
        </div>
      )}
      {mode === 'auto' && why && !dns6 && <Callout tone="warn">SLAAC found no prefix: {why}</Callout>}
      {mode === 'auto' && dhcpWhy && <Callout tone="warn">DHCPv6: {dhcpWhy}</Callout>}
      {mode !== 'off' && <p className="text-xs text-muted">The link-local address (FE80::/64) is built automatically from the MAC address with EUI-64. SLAAC needs a router with "ipv6 unicast-routing" and a /64 address on this LAN.</p>}
    </section>
  );
}
