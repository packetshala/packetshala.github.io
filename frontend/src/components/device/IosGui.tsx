import { useEffect, useMemo, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useSim, useApp } from '../../lib/store';
import { applyConfig } from '../../engine/scenario';
import { getState } from '../../engine/compute';
import { key } from '../../engine/l2';
import { isPhysical } from '../../engine/devices';
import { isIp, isValidMask, maskToPrefix, sameSubnet } from '../../engine/ip';
import type { Device, Iface } from '../../engine/types';
import { Badge, Button, Callout, Code, Field, Input, Select, Toggle } from '../ui';
import { ConfigFiles } from './ConfigFiles';
import { saveStartup, isModified } from '../../engine/cli/ios';

/** GUI configuration for IOS-style devices. Every change is applied by running
 *  the equivalent IOS commands through the same CLI engine, and the commands
 *  are shown so the student learns the CLI equivalent. */
export function IosGui({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  useSim((s) => s.version);
  const toast = useApp((s) => s.toast);
  const [log, setLog] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const isSwitch = dev.type === 'switch' || dev.type === 'l3switch';
  const ios = dev.ios!;

  const run = (script: string) => {
    const errs = applyConfig(topo, dev.id, script);
    topo.rev++;
    touch();
    setLog((l) => [...l, ...script.split('\n').filter(Boolean)].slice(-60));
    setErrors(errs);
    if (errs.length) toast('Some commands were rejected - see below', 'error');
  };

  const [hostname, setHostname] = useState(dev.name);
  useEffect(() => setHostname(dev.name), [dev.name]);
  const [ifName, setIfName] = useState(dev.interfaces.find((i) => isPhysical(i))?.name || dev.interfaces[0].name);
  const iface = dev.interfaces.find((i) => i.name === ifName);
  const [vlanId, setVlanId] = useState('');
  const [vlanName, setVlanName] = useState('');
  const [rt, setRt] = useState({ prefix: '', mask: '255.255.255.0', nh: '' });
  const [secret, setSecret] = useState('');

  return (
    <div className="space-y-4 text-sm">
      <Callout tone="info">
        GUI changes run the <b>equivalent IOS commands</b> (shown at the bottom) through the same simulated CLI. Learn the commands - the CCNA exam uses the CLI.
      </Callout>

      <section className="space-y-2">
        <h4 className="font-semibold">Global settings</h4>
        <div className="flex gap-2">
          <Input value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="Hostname" />
          <Button onClick={() => run(`hostname ${hostname.trim()}`)} disabled={!/^[A-Za-z][\w-]{0,62}$/.test(hostname.trim())}>
            Set hostname
          </Button>
        </div>
        <div className="flex gap-2">
          <Input value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="enable secret" type="password" />
          <Button onClick={() => (run(`enable ${dev.ios!.asa ? 'password' : 'secret'} ${secret}`), setSecret(''))} disabled={!secret}>
            Set enable secret
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => {
              saveStartup(dev);
              touch();
              setLog((l) => [...l, 'do copy running-config startup-config']);
              toast('Configuration saved to startup-config', 'ok');
            }}
          >
            <Save size={14} /> Save config (write memory)
          </Button>
          {isModified(dev) ? <Badge tone="warn">running-config not saved</Badge> : <Badge tone="ok">saved</Badge>}
        </div>
      </section>

      <ConfigFiles key={dev.id} dev={dev} />

      <section className="space-y-2">
        <h4 className="font-semibold">Interface</h4>
        <Select value={ifName} onChange={(e) => setIfName(e.target.value)} className="w-full">
          {dev.interfaces.map((i) => (
            <option key={i.name} value={i.name}>
              {i.name}
              {i.ip ? ` (${i.ip})` : ''}
            </option>
          ))}
        </Select>
        {iface && <IfaceForm key={iface.name} dev={dev} iface={iface} run={run} isSwitch={isSwitch} />}
      </section>

      {isSwitch && (
        <section className="space-y-2">
          <h4 className="font-semibold">VLAN database</h4>
          <div className="flex flex-wrap gap-1">
            {Object.entries(ios.vlans).map(([id, v]) => (
              <Badge key={id} tone="accent">
                {id} {v.name}
                {id !== '1' && (
                  <button className="cursor-pointer text-bad" title="Delete VLAN" onClick={() => run(`no vlan ${id}`)}>
                    ×
                  </button>
                )}
              </Badge>
            ))}
          </div>
          <div className="flex gap-2">
            <Input value={vlanId} onChange={(e) => setVlanId(e.target.value)} placeholder="VLAN ID (2-4094)" className="w-36" />
            <Input value={vlanName} onChange={(e) => setVlanName(e.target.value)} placeholder="Name (e.g. SALES)" />
            <Button
              disabled={!(+vlanId >= 2 && +vlanId <= 4094)}
              onClick={() => {
                run(`vlan ${vlanId}${vlanName.trim() ? `\nname ${vlanName.trim().replace(/\s+/g, '_')}` : ''}\nexit`);
                setVlanId('');
                setVlanName('');
              }}
            >
              <Plus size={14} /> Add
            </Button>
          </div>
        </section>
      )}

      {(dev.type !== 'switch' || true) && (
        <section className="space-y-2">
          <h4 className="font-semibold">{dev.type === 'switch' ? 'Default gateway (management)' : 'Static routes'}</h4>
          {dev.type === 'switch' ? (
            <GatewayForm dev={dev} run={run} />
          ) : (
            <>
              {ios.staticRoutes.length === 0 && <p className="text-muted">No static routes.</p>}
              {ios.staticRoutes.map((r, i) => (
                <div key={i} className="flex items-center justify-between rounded border border-line px-2 py-1 font-mono text-xs">
                  <span>
                    ip route {r.prefix} {r.mask} {r.nextHop || r.iface} {r.ad !== 1 ? r.ad : ''}
                  </span>
                  <button className="cursor-pointer text-bad" onClick={() => run(dev.ios!.asa ? `no route ${dev.interfaces.find((i) => i.name === r.iface)?.zone ?? 'outside'} ${r.prefix} ${r.mask} ${r.nextHop}` : `no ip route ${r.prefix} ${r.mask} ${r.nextHop || r.iface}`)} aria-label="Remove route">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <div className="grid grid-cols-3 gap-2">
                <Input value={rt.prefix} onChange={(e) => setRt({ ...rt, prefix: e.target.value })} placeholder="Network" />
                <Input value={rt.mask} onChange={(e) => setRt({ ...rt, mask: e.target.value })} placeholder="Mask" />
                <Input value={rt.nh} onChange={(e) => setRt({ ...rt, nh: e.target.value })} placeholder="Next hop / exit if" />
              </div>
              <Button disabled={!isIp(rt.prefix) || !isValidMask(rt.mask) || !rt.nh} onClick={() => run(dev.ios!.asa ? `route ${dev.interfaces.find((i) => i.ip && i.mask && isIp(rt.nh) && sameSubnet(i.ip, rt.nh, i.mask))?.zone ?? 'outside'} ${rt.prefix} ${rt.mask} ${rt.nh}` : `ip route ${rt.prefix} ${rt.mask} ${rt.nh}`)}>
                <Plus size={14} /> Add static route
              </Button>
            </>
          )}
        </section>
      )}

      {errors.length > 0 && (
        <Callout tone="bad" title="Rejected commands">
          <ul className="font-mono text-xs">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </Callout>
      )}
      {log.length > 0 && (
        <div>
          <h4 className="mb-1 font-semibold">Equivalent IOS commands</h4>
          <Code>{['configure terminal', ...log, 'end'].join('\n')}</Code>
        </div>
      )}
    </div>
  );
}

function GatewayForm({ dev, run }: { dev: Device; run: (s: string) => void }) {
  const [gw, setGw] = useState(dev.ios!.defaultGateway || '');
  return (
    <div className="flex gap-2">
      <Input value={gw} onChange={(e) => setGw(e.target.value)} placeholder="ip default-gateway" />
      <Button disabled={!isIp(gw)} onClick={() => run(`ip default-gateway ${gw}`)}>
        Apply
      </Button>
    </div>
  );
}

function IfaceForm({ dev, iface, run, isSwitch }: { dev: Device; iface: Iface; run: (s: string) => void; isSwitch: boolean }) {
  const topo = useSim((s) => s.topo);
  const st = getState(topo);
  const status = st.up.get(key(dev.id, iface.name));
  const [ip, setIp] = useState(iface.ip || '');
  const [mask, setMask] = useState(iface.mask || '255.255.255.0');
  const [desc, setDesc] = useState(iface.description || '');
  const [mode, setMode] = useState<string>(iface.swMode || 'dynamic auto');
  const [vlan, setVlan] = useState(String(iface.accessVlan ?? 1));
  const [native, setNative] = useState(String(iface.nativeVlan ?? 1));
  const [allowed, setAllowed] = useState(iface.allowedVlans || 'all');
  const [clock, setClock] = useState(String(iface.clockRate || 64000));
  const l2 = !!iface.switchport;
  const cmds = useMemo(() => [`interface ${iface.name}`], [iface.name]);

  return (
    <div className="space-y-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge tone={status?.proto ? 'ok' : 'bad'}>
          {status?.err ? 'err-disabled' : status?.admin === false ? 'administratively down' : status?.proto ? 'up/up' : 'down'}
        </Badge>
        <span className="font-mono text-muted">MAC {iface.mac}</span>
        <span className="text-muted">{iface.bandwidth >= 1000000 ? '1 Gbps' : iface.bandwidth >= 100000 ? '100 Mbps' : `${iface.bandwidth} kbps`}</span>
      </div>
      <Toggle checked={!iface.shutdown} onChange={(v) => run(`${cmds[0]}\n${v ? 'no shutdown' : 'shutdown'}\nexit`)} label="Port status: on (no shutdown)" />
      <Field label="Description">
        <div className="flex gap-2">
          <Input value={desc} onChange={(e) => setDesc(e.target.value)} />
          <Button size="sm" onClick={() => run(`${cmds[0]}\n${desc.trim() ? `description ${desc.trim()}` : 'no description'}\nexit`)}>
            Apply
          </Button>
        </div>
      </Field>
      {l2 && isSwitch ? (
        <>
          <Field label="Switchport mode">
            <Select value={mode} onChange={(e) => setMode(e.target.value)} className="w-full">
              <option value="access">access</option>
              <option value="trunk">trunk</option>
              <option value="dynamic auto">dynamic auto (default)</option>
              <option value="dynamic desirable">dynamic desirable</option>
            </Select>
          </Field>
          {mode === 'access' && (
            <Field label="Access VLAN">
              <Input value={vlan} onChange={(e) => setVlan(e.target.value)} />
            </Field>
          )}
          {mode === 'trunk' && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Native VLAN">
                <Input value={native} onChange={(e) => setNative(e.target.value)} />
              </Field>
              <Field label="Allowed VLANs">
                <Input value={allowed} onChange={(e) => setAllowed(e.target.value)} />
              </Field>
            </div>
          )}
          <Button
            size="sm"
            onClick={() => {
              const l = [cmds[0]];
              if (mode === 'trunk' && dev.type === 'l3switch') l.push('switchport trunk encapsulation dot1q');
              l.push(`switchport mode ${mode}`);
              if (mode === 'access') l.push(`switchport access vlan ${vlan}`);
              if (mode === 'trunk') {
                l.push(`switchport trunk native vlan ${native}`);
                l.push(`switchport trunk allowed vlan ${allowed}`);
              }
              l.push('exit');
              run(l.join('\n'));
            }}
          >
            Apply switchport settings
          </Button>
          {dev.type === 'l3switch' && iface.kind === 'eth' && (
            <Button size="sm" variant="ghost" onClick={() => run(`${cmds[0]}\nno switchport\nexit`)}>
              Make routed port (no switchport)
            </Button>
          )}
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label="IPv4 address">
              <Input value={ip} onChange={(e) => setIp(e.target.value)} placeholder="192.168.1.1" />
            </Field>
            <Field label={`Subnet mask${isValidMask(mask) ? ` (/${maskToPrefix(mask)})` : ''}`}>
              <Input value={mask} onChange={(e) => setMask(e.target.value)} />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button size="sm" disabled={!isIp(ip) || !isValidMask(mask)} onClick={() => run(`${cmds[0]}\nip address ${ip} ${mask}\nexit`)}>
              Apply IP
            </Button>
            {iface.ip && (
              <Button size="sm" variant="ghost" onClick={() => run(`${cmds[0]}\nno ip address\nexit`)}>
                Remove IP
              </Button>
            )}
          </div>
          {iface.kind === 'serial' && (
            <Field label="Clock rate (DCE side)">
              <div className="flex gap-2">
                <Input value={clock} onChange={(e) => setClock(e.target.value)} />
                <Button size="sm" onClick={() => run(`${cmds[0]}\nclock rate ${clock}\nexit`)}>
                  Apply
                </Button>
              </div>
            </Field>
          )}
          {dev.type === 'l3switch' && iface.kind === 'eth' && (
            <Button size="sm" variant="ghost" onClick={() => run(`${cmds[0]}\nswitchport\nexit`)}>
              Back to switchport
            </Button>
          )}
        </>
      )}
    </div>
  );
}
