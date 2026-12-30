// Settings page of the home router, like the web page of a WRT300N. Shown in the Config tab and in
// the web browser of a PC.
import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { getState } from '../../engine/compute';
import { dhcpRenew } from '../../engine/services';
import { isIp, isValidMask } from '../../engine/ip';
import type { Device, WRouterCfg } from '../../engine/types';
import { Button, Callout, Field, Input, Select, Tabs, Toggle } from '../ui';
import { IotService } from './ThingTab';
import { ApClients, ChannelField, MacFilter, RangeField, SecurityFields, useBump } from './WifiParts';

type Tab = 'setup' | 'wireless' | 'access' | 'apps' | 'admin' | 'status' | 'iot';
const TABS: { id: Tab; label: string }[] = [
  { id: 'setup', label: 'Setup' },
  { id: 'wireless', label: 'Wireless' },
  { id: 'access', label: 'Access Restrictions' },
  { id: 'apps', label: 'Applications & Gaming' },
  { id: 'admin', label: 'Administration' },
  { id: 'status', label: 'Status' },
  { id: 'iot', label: 'IoT' },
];

export function RouterPage({ dev, onSaved }: { dev: Device; onSaved?: () => void }) {
  const [tab, setTab] = useState<Tab>('setup');
  const tabs = TABS.filter((t) => (t.id === 'iot' ? !!dev.iot : !dev.tower || !['access', 'admin'].includes(t.id)));
  const bump0 = useBump();
  const bump = () => (bump0(), onSaved?.());
  return (
    <div className="space-y-3 text-sm">
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'setup' && <Setup dev={dev} bump={bump} />}
      {tab === 'wireless' && <Wireless dev={dev} bump={bump} />}
      {tab === 'access' && <Access dev={dev} bump={bump} />}
      {tab === 'apps' && <Apps dev={dev} bump={bump} />}
      {tab === 'admin' && <Admin dev={dev} bump={bump} />}
      {tab === 'iot' && <IotService dev={dev} bump={bump} />}
      {tab === 'status' && <StatusTab dev={dev} bump={bump} />}
    </div>
  );
}
type P = { dev: Device; bump: () => void };

function Setup({ dev, bump }: P) {
  const toast = useApp((s) => s.toast);
  const topo = useSim((s) => s.topo);
  const w = dev.wrouter!;
  const [f, setF] = useState({ ...w, wanIp: w.wanIp || '', wanMask: w.wanMask || '255.255.255.252', wanGateway: w.wanGateway || '', dns: w.dns || '' });
  const stat = f.wanMode === 'static';
  const valid =
    isIp(f.lanIp) && isValidMask(f.lanMask) && isIp(f.dhcpStart) && f.dhcpMax >= 1 && (!stat || ((!f.wanIp || (isIp(f.wanIp) && isValidMask(f.wanMask))) && (!f.wanGateway || isIp(f.wanGateway)))) && (!f.dns || isIp(f.dns));
  return (
    <div className="space-y-4">
      <section className="grid grid-cols-3 gap-2">
        <h4 className="col-span-3 font-semibold">Internet connection</h4>
        <div className="col-span-3">
          <Field label="Connection type">
            <Select value={f.wanMode} onChange={(e) => setF({ ...f, wanMode: e.target.value as WRouterCfg['wanMode'] })}>
              <option value="static">Static IP</option>
              <option value="dhcp">Automatic configuration - DHCP</option>
              <option value="pppoe">PPPoE</option>
            </Select>
          </Field>
        </div>
        {f.wanMode === 'pppoe' && (
          <>
            <Field label="PPPoE user name">
              <Input value={f.pppUser ?? ''} onChange={(e) => setF({ ...f, pppUser: e.target.value })} />
            </Field>
            <Field label="PPPoE password">
              <Input value={f.pppPw ?? ''} onChange={(e) => setF({ ...f, pppPw: e.target.value })} />
            </Field>
          </>
        )}
        {stat && (
          <>
            <Field label="WAN IP">
              <Input value={f.wanIp} onChange={(e) => setF({ ...f, wanIp: e.target.value })} placeholder="203.0.113.2" />
            </Field>
            <Field label="Mask">
              <Input value={f.wanMask} onChange={(e) => setF({ ...f, wanMask: e.target.value })} />
            </Field>
            <Field label="ISP gateway">
              <Input value={f.wanGateway} onChange={(e) => setF({ ...f, wanGateway: e.target.value })} placeholder="203.0.113.1" />
            </Field>
          </>
        )}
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
          Object.assign(w, { wanMode: f.wanMode, pppUser: f.pppUser, pppPw: f.pppPw, lanIp: f.lanIp, lanMask: f.lanMask, dhcpStart: f.dhcpStart, dhcpMax: f.dhcpMax, dhcpEnabled: f.dhcpEnabled, wanIp: stat && f.wanIp ? f.wanIp : undefined, wanMask: stat && f.wanIp ? f.wanMask : undefined, wanGateway: (stat && f.wanGateway) || undefined, dns: f.dns || undefined });
          topo.rev++;
          getState(topo);
          const why = f.wanMode === 'pppoe' ? getState(topo).wan.get(`${dev.id}|Internet`)?.why : undefined;
          const r = f.wanMode !== 'dhcp' ? (why ? { ok: false, message: why } : undefined) : dhcpRenew(topo, dev.id, 'Internet');
          bump();
          toast(r && !r.ok ? `Saved, but no Internet address yet: ${r.message}` : 'Wireless router settings saved', r && !r.ok ? 'error' : 'ok');
        }}
      >
        Save settings
      </Button>
    </div>
  );
}

function Wireless({ dev, bump }: P) {
  const ssids = dev.ssids!;
  if (dev.tower) return <RangeField dev={dev} onApply={bump} />;
  return (
    <div className="space-y-4">
      {ssids.map((s, i) => (
        <section key={i} className="grid grid-cols-2 gap-2 rounded-md border border-line p-2">
          <Field label="Network name (SSID)">
            <Input value={s.ssid} onChange={(e) => ((s.ssid = e.target.value), bump())} />
          </Field>
          <div className="flex items-end gap-3 pb-1">
            <Toggle checked={!s.hidden} onChange={(v) => ((s.hidden = !v || undefined), bump())} label="SSID broadcast" />
            {ssids.length > 1 && (
              <Button size="sm" variant="ghost" onClick={() => (ssids.splice(i, 1), bump())} aria-label="Remove SSID">
                <Trash2 size={14} />
              </Button>
            )}
          </div>
          <SecurityFields s={s} onChange={(p) => (Object.assign(s, p), bump())} />
        </section>
      ))}
      <Button size="sm" disabled={ssids.length > 3} onClick={() => (ssids.push({ ssid: `Guest-${ssids.length}`, security: 'wpa2-psk', password: 'password123', vlan: 1 }), bump())}>
        Add network
      </Button>
      <div className="grid grid-cols-2 gap-3">
        <ChannelField dev={dev} onApply={bump} />
        <RangeField dev={dev} onApply={bump} />
      </div>
      <MacFilter dev={dev} onApply={bump} />
    </div>
  );
}

function Access({ dev, bump }: P) {
  const w = dev.wrouter!;
  const [t, setT] = useState('');
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Blocked websites</h4>
      <p className="text-xs text-muted">Nobody in the LAN can open a website whose name contains one of these words.</p>
      {(w.blocked ?? []).map((b) => (
        <div key={b} className="flex items-center gap-2 font-mono text-xs">
          {b}
          <button className="cursor-pointer text-bad" onClick={() => ((w.blocked = w.blocked!.filter((x) => x !== b)), bump())} aria-label={`Remove ${b}`}>
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      <div className="flex gap-2">
        <Input value={t} onChange={(e) => setT(e.target.value.trim())} placeholder="example.com" aria-label="Website or word" />
        <Button size="sm" disabled={!t || w.blocked?.includes(t)} onClick={() => ((w.blocked = [...(w.blocked ?? []), t]), setT(''), bump())}>
          Block
        </Button>
      </div>
    </section>
  );
}

const APPS = { HTTP: 80, HTTPS: 443, FTP: 21, Telnet: 23, SSH: 22, SMTP: 25, DNS: 53, TFTP: 69, POP3: 110, Custom: 0 };
function Apps({ dev, bump }: P) {
  const w = dev.wrouter!;
  const [f, setF] = useState({ name: 'HTTP', ext: '80', port: '80', proto: 'tcp' as 'tcp' | 'udp' | 'both', ip: '' });
  const [dmz, setDmz] = useState(w.dmz ?? '');
  const port = (x: string) => /^\d+$/.test(x) && +x > 0 && +x < 65536;
  const list = w.forwards ?? [];
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h4 className="font-semibold">Single port forwarding</h4>
        <p className="text-xs text-muted">A request from the Internet to the external port goes to this computer in the LAN.</p>
        {list.map((x, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <Toggle checked={x.on} onChange={(v) => ((x.on = v), bump())} label={`${x.name}: ${x.proto} ${x.ext} -> ${x.ip}:${x.port}`} />
            <button className="cursor-pointer text-bad" onClick={() => (list.splice(i, 1), bump())} aria-label={`Remove ${x.name}`}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        <div className="grid grid-cols-5 items-end gap-2">
          <Field label="Application">
            <Select
              className="w-full"
              value={f.name}
              onChange={(e) => {
                const n = e.target.value as keyof typeof APPS;
                const p = APPS[n] ? String(APPS[n]) : '';
                setF({ ...f, name: n, ext: p, port: p, proto: n === 'TFTP' ? 'udp' : n === 'DNS' ? 'both' : 'tcp' });
              }}
            >
              {Object.keys(APPS).map((a) => (
                <option key={a}>{a}</option>
              ))}
            </Select>
          </Field>
          <Field label="External port">
            <Input value={f.ext} onChange={(e) => setF({ ...f, ext: e.target.value })} />
          </Field>
          <Field label="Internal port">
            <Input value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} />
          </Field>
          <Field label="Protocol">
            <Select className="w-full" value={f.proto} onChange={(e) => setF({ ...f, proto: e.target.value as typeof f.proto })}>
              <option>tcp</option>
              <option>udp</option>
              <option>both</option>
            </Select>
          </Field>
          <Field label="To IP address">
            <Input value={f.ip} onChange={(e) => setF({ ...f, ip: e.target.value.trim() })} />
          </Field>
        </div>
        <Button size="sm" disabled={!port(f.ext) || !port(f.port) || !isIp(f.ip)} onClick={() => ((w.forwards = [...list, { name: f.name, proto: f.proto, ext: +f.ext, port: +f.port, ip: f.ip, on: true }]), bump())}>
          Add rule
        </Button>
      </section>
      <section className="space-y-2">
        <h4 className="font-semibold">DMZ</h4>
        <p className="text-xs text-muted">Everything from the Internet that has no other rule goes to this computer. It has no protection any more.</p>
        <div className="flex items-end gap-2">
          <Field label="DMZ host">
            <Input value={dmz} onChange={(e) => setDmz(e.target.value.trim())} placeholder="off" />
          </Field>
          <Button size="sm" disabled={!!dmz && !isIp(dmz)} onClick={() => ((w.dmz = dmz || undefined), bump())}>
            Save DMZ
          </Button>
        </div>
      </section>
    </div>
  );
}

function Admin({ dev, bump }: P) {
  const w = dev.wrouter!;
  const toast = useApp((s) => s.toast);
  const [pw, setPw] = useState('');
  return (
    <div className="space-y-4">
      <section className="flex items-end gap-2">
        <Field label="New password for the user admin" hint={w.adminPw ? undefined : 'The password is still "admin". Everybody knows it: change it first.'}>
          <Input value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        <Button size="sm" disabled={!pw} onClick={() => ((w.adminPw = pw), setPw(''), bump(), toast('Password changed', 'ok'))}>
          Change
        </Button>
      </section>
      <Toggle checked={!!w.remote} onChange={(v) => ((w.remote = v || undefined), bump())} label="Remote management: open this page also from the Internet" />
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          dev.wrouter = { wanMode: 'static', lanIp: '192.168.0.1', lanMask: '255.255.255.0', dhcpEnabled: true, dhcpStart: '192.168.0.100', dhcpMax: 50, dns: '8.8.8.8' };
          dev.ssids = [{ ssid: 'Home-WiFi', security: 'wpa2-psk', password: 'packetshala123', vlan: 1 }];
          delete dev.radio;
          bump();
          toast('The router has its factory settings again', 'ok');
        }}
      >
        Restore factory defaults
      </Button>
    </div>
  );
}

function StatusTab({ dev, bump }: P) {
  const topo = useSim((s) => s.topo);
  const wan = dev.interfaces.find((i) => i.name === 'Internet')!;
  const up = getState(topo).up.get(`${dev.id}|Internet`)?.line;
  const w = dev.wrouter!;
  const leases = dev.runtime.leases;
  const [msg, setMsg] = useState('');
  return (
    <div className="space-y-3">
      <table className="text-xs">
        <tbody>
          {[
            ['Internet cable', up ? 'connected' : 'not connected'],
            ['Connection type', { dhcp: 'DHCP', pppoe: 'PPPoE', static: 'Static IP' }[w.wanMode]],
            ['Internet address', wan.ip ? `${wan.ip} ${wan.mask}` : 'none'],
            ['Gateway', (w.wanMode === 'dhcp' ? wan.lease?.gateway : w.wanGateway) ?? 'none'],
            ['LAN address', `${w.lanIp} ${w.lanMask}`],
          ].map(([a, b]) => (
            <tr key={a}>
              <td className="pr-4 text-muted">{a}</td>
              <td className="font-mono">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {w.wanMode === 'dhcp' && (
        <Button size="sm" onClick={() => (setMsg(dhcpRenew(topo, dev.id, 'Internet').message), bump())}>
          Renew Internet address
        </Button>
      )}
      {msg && <Callout>{msg}</Callout>}
      <ApClients dev={dev} />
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
