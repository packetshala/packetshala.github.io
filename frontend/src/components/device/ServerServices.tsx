import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useSim } from '../../lib/store';
import { isIp, isValidMask } from '../../engine/ip';
import type { Device } from '../../engine/types';
import { Button, Field, Input, Select, Tabs, Textarea, Toggle } from '../ui';

type Svc = 'dhcp' | 'dns' | 'http' | 'ftp' | 'tftp' | 'ntp' | 'syslog';

export function ServerServices({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  useSim((s) => s.version);
  const [tab, setTab] = useState<Svc>('dhcp');
  const sv = dev.services!;
  const bump = () => {
    topo.rev++;
    touch();
  };
  return (
    <div className="space-y-3 text-sm">
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={(['dhcp', 'dns', 'http', 'ftp', 'tftp', 'ntp', 'syslog'] as Svc[]).map((s) => ({ id: s, label: <span className={sv[s].enabled ? '' : 'opacity-60'}>{s.toUpperCase()}</span> }))}
      />
      <Toggle checked={sv[tab].enabled} onChange={(v) => ((sv[tab].enabled = v), bump())} label={`${tab.toUpperCase()} service ${sv[tab].enabled ? 'ON' : 'OFF'}`} />
      {tab === 'dhcp' && <DhcpPools dev={dev} bump={bump} />}
      {tab === 'dns' && <DnsRecords dev={dev} bump={bump} />}
      {tab === 'http' && (
        <div className="space-y-2">
          <Toggle checked={sv.http.https} onChange={(v) => ((sv.http.https = v), bump())} label="HTTPS (port 443) also enabled" />
          <Field label="index.html (shown in the PC web browser)">
            <Textarea rows={6} value={sv.http.page} onChange={(e) => ((sv.http.page = e.target.value), bump())} className="font-mono text-xs" />
          </Field>
        </div>
      )}
      {tab === 'ftp' && (
        <div className="space-y-1">
          <p className="text-muted">FTP users (port 21). Test from a PC with: ftp &lt;server-ip&gt;</p>
          {sv.ftp.users.map((u, i) => (
            <div key={i} className="flex gap-2">
              <Input value={u.name} onChange={(e) => ((u.name = e.target.value), bump())} />
              <Input value={u.password} onChange={(e) => ((u.password = e.target.value), bump())} />
              <Button size="sm" variant="ghost" onClick={() => (sv.ftp.users.splice(i, 1), bump())} aria-label="Remove user">
                <Trash2 size={14} />
              </Button>
            </div>
          ))}
          <Button size="sm" onClick={() => (sv.ftp.users.push({ name: 'user', password: 'pass' }), bump())}>
            <Plus size={14} /> Add user
          </Button>
        </div>
      )}
      {tab === 'tftp' && (
        <div className="space-y-1">
          <p className="text-muted">Files received with "copy running-config tftp:" from routers/switches:</p>
          {sv.tftp.files.length === 0 && <p className="text-muted italic">No files yet.</p>}
          {sv.tftp.files.map((f, i) => (
            <details key={i} className="rounded border border-line p-2">
              <summary className="cursor-pointer font-mono text-xs">
                {f.name} ({f.content.length} bytes)
              </summary>
              <pre className="mt-1 max-h-60 overflow-auto text-xs">{f.content}</pre>
            </details>
          ))}
        </div>
      )}
      {tab === 'ntp' && <p className="text-muted">When ON, routers configured with "ntp server &lt;this server's IP&gt;" show as synchronised in "show ntp status" (if reachable).</p>}
      {tab === 'syslog' && (
        <div>
          <p className="mb-1 text-muted">Messages from devices configured with "logging host &lt;ip&gt;":</p>
          <pre className="max-h-64 overflow-auto rounded bg-term p-2 font-mono text-xs text-termfg">{sv.syslog.logs.join('\n') || '(no messages)'}</pre>
          {sv.syslog.logs.length > 0 && (
            <Button size="sm" className="mt-1" onClick={() => ((sv.syslog.logs = []), bump())}>
              Clear
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function DhcpPools({ dev, bump }: { dev: Device; bump: () => void }) {
  const pools = dev.services!.dhcp.pools;
  const [p, setP] = useState({ name: 'LAN', gateway: '', dns: '', start: '', mask: '255.255.255.0', max: 50 });
  const ok = isIp(p.start) && isValidMask(p.mask) && (!p.gateway || isIp(p.gateway)) && (!p.dns || isIp(p.dns)) && p.max > 0;
  return (
    <div className="space-y-2">
      <p className="text-muted">Each pool hands out addresses from "Start IP" (max N users). For other subnets, routers forward requests with "ip helper-address &lt;server-ip&gt;".</p>
      {pools.map((x, i) => (
        <div key={i} className="flex items-center justify-between rounded border border-line px-2 py-1 font-mono text-xs">
          <span>
            {x.name}: {x.start} / {x.mask} max {x.max} gw {x.gateway || '-'} dns {x.dns || '-'}
          </span>
          <button className="cursor-pointer text-bad" onClick={() => (pools.splice(i, 1), bump())} aria-label="Remove pool">
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <div className="grid grid-cols-3 gap-2">
        <Field label="Pool name">
          <Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
        </Field>
        <Field label="Default gateway">
          <Input value={p.gateway} onChange={(e) => setP({ ...p, gateway: e.target.value })} />
        </Field>
        <Field label="DNS server">
          <Input value={p.dns} onChange={(e) => setP({ ...p, dns: e.target.value })} />
        </Field>
        <Field label="Start IP">
          <Input value={p.start} onChange={(e) => setP({ ...p, start: e.target.value })} />
        </Field>
        <Field label="Subnet mask">
          <Input value={p.mask} onChange={(e) => setP({ ...p, mask: e.target.value })} />
        </Field>
        <Field label="Max users">
          <Input type="number" value={p.max} onChange={(e) => setP({ ...p, max: +e.target.value })} />
        </Field>
      </div>
      <Button size="sm" disabled={!ok} onClick={() => (pools.push({ ...p }), bump())}>
        <Plus size={14} /> Add pool
      </Button>
    </div>
  );
}

function DnsRecords({ dev, bump }: { dev: Device; bump: () => void }) {
  const recs = dev.services!.dns.records;
  const [r, setR] = useState<{ name: string; type: 'A' | 'CNAME'; value: string }>({ name: '', type: 'A', value: '' });
  return (
    <div className="space-y-2">
      {recs.map((x, i) => (
        <div key={i} className="flex items-center justify-between rounded border border-line px-2 py-1 font-mono text-xs">
          <span>
            {x.name} {x.type} {x.value}
          </span>
          <button className="cursor-pointer text-bad" onClick={() => (recs.splice(i, 1), bump())} aria-label="Remove record">
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <div className="grid grid-cols-[1fr_90px_1fr_auto] items-end gap-2">
        <Field label="Name">
          <Input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder="www.office.local" />
        </Field>
        <Field label="Type">
          <Select value={r.type} onChange={(e) => setR({ ...r, type: e.target.value as 'A' | 'CNAME' })}>
            <option>A</option>
            <option>CNAME</option>
          </Select>
        </Field>
        <Field label={r.type === 'A' ? 'IPv4 address' : 'Canonical name'}>
          <Input value={r.value} onChange={(e) => setR({ ...r, value: e.target.value })} />
        </Field>
        <Button
          size="sm"
          disabled={!r.name || (r.type === 'A' ? !isIp(r.value) : !r.value)}
          onClick={() => {
            recs.push({ ...r, name: r.name.toLowerCase() });
            setR({ name: '', type: 'A', value: '' });
            bump();
          }}
        >
          <Plus size={14} />
        </Button>
      </div>
    </div>
  );
}
