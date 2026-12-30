// MIB browser of a PC: read and write the values of routers and switches with SNMP, and see the
// traps that they send to this PC.
import { useState } from 'react';
import { ChevronDown, ChevronRight, Search, Trash2 } from 'lucide-react';
import { useSim } from '../../lib/store';
import { isIp } from '../../engine/ip';
import { BRANCHES, OBJECTS, oidName, parseOid, snmpRequest, valueText, type SnmpAsk, type SnmpOp, type SnmpReply } from '../../engine/snmp';
import type { Device } from '../../engine/types';
import { Button, Callout, cx, Field, Input, Select } from '../ui';

/** the tree on the left: what is in it, with the objects of the engine */
const GROUPS: { name: string; branch: string; objects: string[] }[] = [
  { name: 'Device', branch: 'system', objects: ['sysDescr', 'sysObjectID', 'sysUpTime', 'sysContact', 'sysName', 'sysLocation', 'sysServices'] },
  { name: 'Interfaces', branch: 'ifTable', objects: ['ifDescr', 'ifType', 'ifMtu', 'ifSpeed', 'ifPhysAddress', 'ifAdminStatus', 'ifOperStatus', 'ifLastChange', 'ifInOctets', 'ifInUcastPkts', 'ifInErrors', 'ifOutOctets', 'ifOutUcastPkts', 'ifOutDiscards', 'ifOutErrors'] },
  { name: 'Interfaces, more', branch: 'ifXTable', objects: ['ifName', 'ifHCInOctets', 'ifHCOutOctets', 'ifHighSpeed', 'ifAlias'] },
  { name: 'IP addresses', branch: 'ipAddrTable', objects: ['ipAdEntAddr', 'ipAdEntIfIndex', 'ipAdEntNetMask'] },
  { name: 'Routing table', branch: 'ipRouteTable', objects: ['ipRouteDest', 'ipRouteMask', 'ipRouteNextHop', 'ipRouteIfIndex', 'ipRouteMetric1', 'ipRouteProto', 'ipRouteType'] },
  { name: 'ARP table', branch: 'ipNetToMediaTable', objects: ['ipNetToMediaNetAddress', 'ipNetToMediaPhysAddress'] },
  { name: 'Switch', branch: 'dot1dBridge', objects: ['dot1dBaseBridgeAddress', 'dot1dTpFdbAddress', 'dot1dTpFdbPort', 'vtpVlanName'] },
  { name: 'Cisco', branch: 'cisco', objects: ['avgBusy1', 'avgBusy5', 'locIfInBitsSec', 'locIfOutBitsSec', 'cdpCacheDeviceId', 'cdpCacheDevicePort'] },
  { name: 'SNMP itself', branch: 'snmp', objects: ['snmpInPkts', 'snmpInBadCommunityNames', 'snmpOutTraps'] },
];
const LEVELS = ['noAuthNoPriv', 'authNoPriv', 'authPriv'] as const;

export function SnmpTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  const setSim = useSim((s) => s.setSim);
  useSim((s) => s.version);
  const [view, setView] = useState<'browse' | 'traps'>('browse');
  const [open, setOpen] = useState<string[]>(['Device']);
  const [to, setTo] = useState('');
  const [oid, setOid] = useState('system');
  const [ask, setAsk] = useState<SnmpAsk>({ version: '2c', community: 'public', level: 'authPriv', auth: 'SHA', priv: 'AES' });
  const [val, setVal] = useState('');
  const [res, setRes] = useState<(SnmpReply & { title: string }) | null>(null);
  const [err, setErr] = useState('');
  const traps = dev.runtime.traps ?? [];
  const agents = Object.values(topo.devices).filter((d) => d.ios && d.interfaces.some((i) => i.ip));
  const go = (op: SnmpOp, name = oid) => {
    const o = parseOid(name);
    if (!isIp(to.trim())) return setErr('Write the IP address of a router or switch.');
    if (!o) return setErr(`"${name}" is not a known name. Choose it in the tree, or write numbers like 1.3.6.1.2.1.1.5.0.`);
    setErr('');
    const obj = Object.values(OBJECTS).find((c) => o.startsWith(`${c.oid}.`));
    const r = snmpRequest(topo, dev.id, to.trim(), op, ask, [o], op === 'set' ? [{ type: obj?.type === 'INTEGER' ? 'i' : 's', value: val }] : []);
    const word = { get: 'Get', next: 'Get next', bulk: 'Get bulk', walk: 'Walk', set: 'Set' }[op];
    setRes({ ...r, title: `${word} ${oidName(o).replace(/^.*::/, '')}` });
    setSim({ title: `SNMP ${word} from ${dev.name} to ${to.trim()}`, steps: r.steps, ok: r.ok, note: r.ok ? `${r.vars.length} value${r.vars.length === 1 ? '' : 's'}` : (r.why ?? r.error) });
    touch();
  };
  const pick = (n: string, walk = true) => {
    setOid(n);
    if (walk && isIp(to.trim())) go('walk', n);
  };
  const v3 = ask.version === '3';
  const rank = LEVELS.indexOf(ask.level ?? 'noAuthNoPriv');
  return (
    <div className="space-y-3 text-sm">
      <div className="flex gap-1" role="tablist" aria-label="SNMP">
        {(
          [
            ['browse', 'MIB browser'],
            ['traps', `Traps (${traps.length})`],
          ] as const
        ).map(([id, t]) => (
          <button key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)} className={cx('cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium', view === id ? 'border-accent bg-accent/15 text-accent2' : 'border-line text-muted hover:text-fg')}>
            {t}
          </button>
        ))}
      </div>
      {view === 'browse' ? (
        <>
          <div className="grid gap-3 rounded-md border border-line p-3 sm:grid-cols-3">
            <Field label="Router or switch (IP address)">
              <Input list={`ag-${dev.id}`} value={to} onChange={(e) => setTo(e.target.value)} placeholder="192.168.1.1" />
              <datalist id={`ag-${dev.id}`}>{agents.flatMap((d) => d.interfaces.filter((i) => i.ip).map((i) => <option key={d.id + i.name} value={i.ip} label={`${d.name} ${i.name}`} />))}</datalist>
            </Field>
            <Field label="Version">
              <Select value={ask.version} onChange={(e) => setAsk({ ...ask, version: e.target.value as '1' })}>
                <option value="1">1</option>
                <option value="2c">2c</option>
                <option value="3">3 (with user)</option>
              </Select>
            </Field>
            {!v3 && (
              <Field label="Community">
                <Input value={ask.community} onChange={(e) => setAsk({ ...ask, community: e.target.value })} />
              </Field>
            )}
            {v3 && (
              <>
                <Field label="User">
                  <Input value={ask.user ?? ''} onChange={(e) => setAsk({ ...ask, user: e.target.value })} />
                </Field>
                <Field label="Security level">
                  <Select value={ask.level} onChange={(e) => setAsk({ ...ask, level: e.target.value as 'authPriv' })}>
                    {LEVELS.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </Select>
                </Field>
                {rank >= 1 && (
                  <Field label="Authentication">
                    <span className="flex gap-1.5">
                      <Select aria-label="Method" value={ask.auth} onChange={(e) => setAsk({ ...ask, auth: e.target.value })}>
                        <option>MD5</option>
                        <option>SHA</option>
                      </Select>
                      <Input aria-label="Authentication password" value={ask.authKey ?? ''} onChange={(e) => setAsk({ ...ask, authKey: e.target.value })} placeholder="password" />
                    </span>
                  </Field>
                )}
                {rank === 2 && (
                  <Field label="Encryption">
                    <span className="flex gap-1.5">
                      <Select aria-label="Cipher" value={ask.priv} onChange={(e) => setAsk({ ...ask, priv: e.target.value })}>
                        <option>DES</option>
                        <option>3DES</option>
                        <option>AES</option>
                        <option>AES192</option>
                        <option>AES256</option>
                      </Select>
                      <Input aria-label="Encryption password" value={ask.privKey ?? ''} onChange={(e) => setAsk({ ...ask, privKey: e.target.value })} placeholder="password" />
                    </span>
                  </Field>
                )}
              </>
            )}
            <Field label="Object (name or number)">
              <Input value={oid} onChange={(e) => setOid(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go('walk')} className="font-mono" />
            </Field>
            <Field label="New value (for Set)">
              <Input value={val} onChange={(e) => setVal(e.target.value)} placeholder="ifAdminStatus: 1 = up, 2 = down" />
            </Field>
            <div className="flex flex-wrap items-end gap-1.5">
              <Button variant="primary" onClick={() => go('walk')} title="The whole branch">
                <Search size={14} /> Walk
              </Button>
              <Button onClick={() => go('get')} title="One value: the name needs its number at the end, like sysName.0">
                Get
              </Button>
              <Button onClick={() => go('next')}>Next</Button>
              <Button onClick={() => go('set')} title="Write a value: the community must be read-write">
                Set
              </Button>
            </div>
          </div>
          {err && <p className="text-bad">{err}</p>}
          <div className="grid gap-3 md:grid-cols-[210px_1fr]">
            <ul className="max-h-[360px] overflow-auto rounded-md border border-line p-1.5 text-xs" aria-label="MIB tree">
              {GROUPS.map((g) => {
                const o = open.includes(g.name);
                return (
                  <li key={g.name}>
                    <span className="flex items-center">
                      <button aria-expanded={o} aria-label={`${o ? 'Close' : 'Open'} ${g.name}`} className="cursor-pointer p-1 text-muted hover:text-fg" onClick={() => setOpen(o ? open.filter((x) => x !== g.name) : [...open, g.name])}>
                        {o ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                      <button className={cx('flex-1 cursor-pointer rounded px-1 py-1 text-left font-semibold hover:bg-panel2', oid === g.branch && 'text-accent2')} onClick={() => pick(g.branch)} title={`${g.branch}: ${BRANCHES[g.branch]}`}>
                        {g.name}
                      </button>
                    </span>
                    {o && (
                      <ul className="mb-1 ml-5">
                        {g.objects.map((n) => (
                          <li key={n}>
                            <button className={cx('w-full cursor-pointer rounded px-1.5 py-0.5 text-left font-mono hover:bg-panel2', oid.replace(/(\.\d+)+$/, '') === n && 'bg-accent/15 text-accent2')} onClick={() => pick(n)} title={`${OBJECTS[n].what}\n${OBJECTS[n].oid}${OBJECTS[n].rw ? '\nCan be written' : ''}`}>
                              {n}
                              {OBJECTS[n].rw && <span className="ml-1 text-muted">rw</span>}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="min-w-0" aria-live="polite" data-testid="snmp-result">
              {!res && <Callout>Write the address, then click an entry of the tree. On the router: <code>snmp-server community public ro</code>. The Packet flow shows what is sent: with version 1 and 2c everybody on the way can read the community.</Callout>}
              {res && (
                <>
                  <h3 className="mb-1.5 font-semibold">{res.title}</h3>
                  {res.error && (
                    <Callout tone="bad">
                      <p className="font-mono whitespace-pre-line">{res.error}</p>
                      {res.why && <p className="mt-1">{res.why}</p>}
                    </Callout>
                  )}
                  {!!res.vars.length && (
                    <div className="max-h-[340px] overflow-auto rounded-md border border-line">
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 bg-panel2 text-left text-muted">
                          <tr>
                            <th className="px-2 py-1 font-medium">Name</th>
                            <th className="px-2 py-1 font-medium">Type</th>
                            <th className="px-2 py-1 font-medium">Value</th>
                          </tr>
                        </thead>
                        <tbody className="font-mono">
                          {res.vars.slice(0, 600).map((v) => (
                            <tr key={v.oid} className="cursor-pointer border-t border-line hover:bg-panel2/60" onClick={() => setOid(oidName(v.oid).replace(/^.*::/, '').replace('sysUpTimeInstance', 'sysUpTime.0'))} title={v.oid}>
                              <td className="px-2 py-1 whitespace-nowrap">{oidName(v.oid).replace(/^.*::/, '')}</td>
                              <td className="px-2 py-1 text-muted">{v.obj?.type ?? '-'}</td>
                              <td className="px-2 py-1 break-all">{v.obj ? valueText(v.obj) || '""' : v.err === 'endOfMibView' ? 'end of the tree' : 'no such object'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-2" data-testid="snmp-traps">
          <div className="flex items-start gap-3">
            <p className="flex-1 text-muted">
              Messages that devices send by themselves (UDP 162). On the router: <code>snmp-server enable traps</code> and <code>snmp-server host {dev.interfaces.find((i) => i.ip)?.ip ?? 'A.B.C.D'} version 2c public</code>.
            </p>
            {!!traps.length && (
              <Button
                size="sm"
                onClick={() => {
                  delete dev.runtime.traps;
                  touch();
                }}
              >
                <Trash2 size={13} /> Clear
              </Button>
            )}
          </div>
          {!traps.length && <Callout>No trap yet.</Callout>}
          {[...traps].reverse().map((t, n) => (
            <details key={`${t.t}-${n}`} className="rounded-md border border-line px-3 py-2">
              <summary className="cursor-pointer">
                <span className="font-semibold">{t.name.replace(/^.*::/, '')}</span> <span className="text-muted">from {t.dev} ({t.from}), version {t.version}{t.inform ? ', inform' : ''}</span>
              </summary>
              <pre className="mt-2 overflow-x-auto font-mono text-xs whitespace-pre-wrap">{t.vars.join('\n')}</pre>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
