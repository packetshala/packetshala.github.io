import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useSim, useApp } from '../../lib/store';
import { getState } from '../../engine/compute';
import { isIp, isValidMask } from '../../engine/ip';
import type { Device, FirewallRule, Ssid } from '../../engine/types';
import { Badge, Button, Callout, Field, Input, Select, Toggle } from '../ui';

function useBump() {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  useSim((s) => s.version);
  return () => {
    topo.rev++;
    touch();
  };
}

/** access point, camera, phone: own power adapter, or power from the switch port */
export function PoePower({ dev }: { dev: Device }) {
  const bump = useBump();
  const topo = useSim((s) => s.topo);
  const off = getState(topo).off.has(dev.id) && !dev.hw?.off;
  return (
    <section className="space-y-1">
      <Toggle checked={!!dev.poePowered} onChange={(v) => ((dev.poePowered = v || undefined), bump())} label="Powered by the switch (PoE), no power adapter" />
      {off && (
        <Callout tone="warn">
          This device has no power. Connect it with a copper cable to a PoE port, for example a 2960-24PC-L, 3560-24PS, 3650-24PS or C9200L-24P switch, and check <span className="font-mono">show power inline</span> there.
        </Callout>
      )}
    </section>
  );
}

export function SsidEditor({ dev }: { dev: Device }) {
  const bump = useBump();
  const ssids = dev.ssids!;
  const add = () => {
    ssids.push({ ssid: `WiFi-${ssids.length + 1}`, security: 'wpa2-psk', password: 'password123', vlan: 1 });
    bump();
  };
  const upd = (s: Ssid, p: Partial<Ssid>) => {
    Object.assign(s, p);
    bump();
  };
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Wireless networks (SSIDs)</h4>
      {ssids.map((s, i) => (
        <div key={i} className="grid grid-cols-[1fr_110px_1fr_70px_auto] items-end gap-2">
          <Field label="SSID">
            <Input value={s.ssid} onChange={(e) => upd(s, { ssid: e.target.value })} />
          </Field>
          <Field label="Security">
            <Select value={s.security} onChange={(e) => upd(s, { security: e.target.value as Ssid['security'] })}>
              <option value="wpa2-psk">WPA2-PSK</option>
              <option value="open">Open</option>
            </Select>
          </Field>
          <Field label="Passphrase">
            <Input value={s.password || ''} onChange={(e) => upd(s, { password: e.target.value })} disabled={s.security === 'open'} />
          </Field>
          <Field label="VLAN">
            <Input value={s.vlan} onChange={(e) => upd(s, { vlan: Number(e.target.value) || 1 })} disabled={dev.type === 'wrouter'} />
          </Field>
          <Button size="sm" variant="ghost" onClick={() => (ssids.splice(i, 1), bump())} aria-label="Remove SSID">
            <Trash2 size={14} />
          </Button>
        </div>
      ))}
      <Button size="sm" onClick={add}>
        <Plus size={14} /> Add SSID
      </Button>
      {dev.type === 'ap' && (
        <>
          <Field label="Native VLAN of the uplink (untagged)" hint="SSIDs mapped to another VLAN are sent 802.1Q-tagged on GigabitEthernet0 - the switch port must be a trunk.">
            <Input value={dev.apNativeVlan ?? 1} onChange={(e) => ((dev.apNativeVlan = Number(e.target.value) || 1), bump())} className="w-24" />
          </Field>
        </>
      )}
    </section>
  );
}

export function WRouterConfig({ dev }: { dev: Device }) {
  const bump = useBump();
  const toast = useApp((s) => s.toast);
  const w = dev.wrouter!;
  const [f, setF] = useState({ ...w, wanIp: w.wanIp || '', wanMask: w.wanMask || '255.255.255.252', wanGateway: w.wanGateway || '', dns: w.dns || '' });
  const valid =
    isIp(f.lanIp) && isValidMask(f.lanMask) && isIp(f.dhcpStart) && (!f.wanIp || (isIp(f.wanIp) && isValidMask(f.wanMask))) && (!f.wanGateway || isIp(f.wanGateway)) && (!f.dns || isIp(f.dns));
  const leases = dev.runtime.leases;
  return (
    <div className="space-y-4 text-sm">
      <Callout tone="info">Home/SOHO wireless router: Internet (WAN) port, 4 LAN switch ports + Wi-Fi bridged to the LAN, built-in DHCP server and NAT overload (PAT).</Callout>
      <section className="grid grid-cols-3 gap-2">
        <h4 className="col-span-3 font-semibold">Internet (WAN) - static</h4>
        <Field label="WAN IP">
          <Input value={f.wanIp} onChange={(e) => setF({ ...f, wanIp: e.target.value })} placeholder="203.0.113.2" />
        </Field>
        <Field label="Mask">
          <Input value={f.wanMask} onChange={(e) => setF({ ...f, wanMask: e.target.value })} />
        </Field>
        <Field label="ISP gateway">
          <Input value={f.wanGateway} onChange={(e) => setF({ ...f, wanGateway: e.target.value })} placeholder="203.0.113.1" />
        </Field>
      </section>
      <section className="grid grid-cols-2 gap-2">
        <h4 className="col-span-2 font-semibold">LAN & DHCP</h4>
        <Field label="LAN IP (gateway for clients)">
          <Input value={f.lanIp} onChange={(e) => setF({ ...f, lanIp: e.target.value })} />
        </Field>
        <Field label="LAN mask">
          <Input value={f.lanMask} onChange={(e) => setF({ ...f, lanMask: e.target.value })} />
        </Field>
        <Field label="DHCP start">
          <Input value={f.dhcpStart} onChange={(e) => setF({ ...f, dhcpStart: e.target.value })} />
        </Field>
        <Field label="Max clients">
          <Input type="number" value={f.dhcpMax} onChange={(e) => setF({ ...f, dhcpMax: +e.target.value })} />
        </Field>
        <Field label="DNS given to clients">
          <Input value={f.dns} onChange={(e) => setF({ ...f, dns: e.target.value })} />
        </Field>
        <div className="flex items-end">
          <Toggle checked={f.dhcpEnabled} onChange={(v) => setF({ ...f, dhcpEnabled: v })} label="DHCP server enabled" />
        </div>
      </section>
      <Button
        variant="primary"
        disabled={!valid}
        onClick={() => {
          Object.assign(w, { ...f, wanIp: f.wanIp || undefined, wanMask: f.wanIp ? f.wanMask : undefined, wanGateway: f.wanGateway || undefined, dns: f.dns || undefined });
          bump();
          toast('Wireless router settings saved', 'ok');
        }}
      >
        Save settings
      </Button>
      <SsidEditor dev={dev} />
      <section>
        <h4 className="mb-1 font-semibold">DHCP clients</h4>
        {leases.length === 0 ? (
          <p className="text-muted">No leases.</p>
        ) : (
          <table className="w-full text-xs">
            <tbody>
              {leases.map((l) => (
                <tr key={l.ip} className="border-b border-line">
                  <td className="py-0.5 font-mono">{l.ip}</td>
                  <td className="font-mono">{l.mac}</td>
                  <td>{l.clientId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export function InternetConfig({ dev }: { dev: Device }) {
  const bump = useBump();
  const hosts = dev.publicHosts!;
  const [h, setH] = useState({ ip: '', name: '' });
  return (
    <div className="space-y-4 text-sm">
      <Callout tone="info">
        The Internet cloud is a simplified ISP: each Ethernet port is the ISP side of a customer link. It routes back to any public address it has seen, drops private (RFC 1918) source addresses - so you need NAT - and hosts the public servers below.
      </Callout>
      <section className="space-y-2">
        <h4 className="font-semibold">ISP-side interfaces</h4>
        {dev.interfaces.map((i) => (
          <div key={i.name} className="grid grid-cols-[110px_1fr_1fr] items-center gap-2">
            <span className="font-mono text-xs">{i.name}</span>
            <Input value={i.ip || ''} onChange={(e) => ((i.ip = e.target.value || undefined), bump())} placeholder="IP" />
            <Input value={i.mask || ''} onChange={(e) => ((i.mask = e.target.value || undefined), bump())} placeholder="Mask" />
          </div>
        ))}
      </section>
      <section className="space-y-2">
        <h4 className="font-semibold">Public hosts</h4>
        {hosts.map((x, i) => (
          <div key={i} className="flex items-center justify-between rounded border border-line px-2 py-1 font-mono text-xs">
            <span>
              {x.ip} {x.name} <span className="text-muted">[{x.services.join(', ')}]</span>
            </span>
            <button className="cursor-pointer text-bad" onClick={() => (hosts.splice(i, 1), bump())} aria-label="Remove host">
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        <div className="flex gap-2">
          <Input value={h.ip} onChange={(e) => setH({ ...h, ip: e.target.value })} placeholder="Public IP" />
          <Input value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} placeholder="DNS name (www.site.com)" />
          <Button
            size="sm"
            disabled={!isIp(h.ip) || !h.name}
            onClick={() => {
              hosts.push({ ip: h.ip, name: h.name.toLowerCase(), services: ['http', 'icmp'] });
              setH({ ip: '', name: '' });
              bump();
            }}
          >
            <Plus size={14} />
          </Button>
        </div>
      </section>
    </div>
  );
}

export function FirewallRules({ dev }: { dev: Device }) {
  const bump = useBump();
  const rules = dev.firewall!.rules;
  const zones = Array.from(new Set(dev.interfaces.map((i) => i.zone).filter(Boolean))) as string[];
  const [r, setR] = useState<Omit<FirewallRule, 'id' | 'hits'>>({ fromZone: 'any', toZone: 'any', src: 'any', dst: 'any', proto: 'any', action: 'permit' });
  return (
    <div className="space-y-3 text-sm">
      <Callout tone="info" title="How the simplified firewall works">
        1) Give interfaces a zone and level in the CLI: <code>interface g0/0</code>, <code>nameif inside</code>, <code>security-level 100</code>. 2) Rules below are checked top-down, first match wins. 3) No match: traffic from a
        higher to a lower security level is allowed, lower to higher is denied. Replies to allowed traffic are always permitted (stateful).
      </Callout>
      <div className="flex flex-wrap gap-1 text-xs">
        Zones:{' '}
        {dev.interfaces
          .filter((i) => i.zone)
          .map((i) => (
            <Badge key={i.name} tone="accent">
              {i.name}: {i.zone} ({i.securityLevel ?? 0})
            </Badge>
          ))}
        {!zones.length && <span className="text-warn">none configured yet</span>}
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-muted">
            <th>#</th>
            <th>From</th>
            <th>To</th>
            <th>Source</th>
            <th>Dest</th>
            <th>Proto</th>
            <th>Port</th>
            <th>Action</th>
            <th>Hits</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rules.map((x, i) => (
            <tr key={x.id} className="border-t border-line font-mono">
              <td>{i + 1}</td>
              <td>{x.fromZone}</td>
              <td>{x.toZone}</td>
              <td>{x.src}</td>
              <td>{x.dst}</td>
              <td>{x.proto}</td>
              <td>{x.port || '-'}</td>
              <td className={x.action === 'permit' ? 'text-ok' : 'text-bad'}>{x.action}</td>
              <td>{x.hits}</td>
              <td>
                <button className="cursor-pointer text-bad" onClick={() => (rules.splice(i, 1), bump())} aria-label="Delete rule">
                  <Trash2 size={13} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid grid-cols-4 gap-2">
        <Field label="From zone">
          <Input value={r.fromZone} onChange={(e) => setR({ ...r, fromZone: e.target.value })} list="fw-zones" />
        </Field>
        <Field label="To zone">
          <Input value={r.toZone} onChange={(e) => setR({ ...r, toZone: e.target.value })} list="fw-zones" />
        </Field>
        <Field label="Source (CIDR/any)">
          <Input value={r.src} onChange={(e) => setR({ ...r, src: e.target.value })} />
        </Field>
        <Field label="Dest (CIDR/any)">
          <Input value={r.dst} onChange={(e) => setR({ ...r, dst: e.target.value })} />
        </Field>
        <Field label="Protocol">
          <Select value={r.proto} onChange={(e) => setR({ ...r, proto: e.target.value as FirewallRule['proto'] })} className="w-full">
            <option>any</option>
            <option>icmp</option>
            <option>tcp</option>
            <option>udp</option>
          </Select>
        </Field>
        <Field label="Port">
          <Input value={r.port ?? ''} onChange={(e) => setR({ ...r, port: e.target.value ? Number(e.target.value) : undefined })} />
        </Field>
        <Field label="Action">
          <Select value={r.action} onChange={(e) => setR({ ...r, action: e.target.value as 'permit' | 'deny' })} className="w-full">
            <option>permit</option>
            <option>deny</option>
          </Select>
        </Field>
        <div className="flex items-end">
          <Button
            size="sm"
            onClick={() => {
              rules.push({ ...r, id: String(Date.now() % 100000), hits: 0 });
              bump();
            }}
          >
            <Plus size={14} /> Add rule
          </Button>
        </div>
      </div>
      <datalist id="fw-zones">
        <option value="any" />
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
    </div>
  );
}
