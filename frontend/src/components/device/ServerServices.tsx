import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useSim } from '../../lib/store';
import { isIp, isValidMask } from '../../engine/ip';
import { parse6, parseCidr6 } from '../../engine/ip6';
import { netTime } from '../../engine/time';
import { WebFiles } from './WebFiles';
import { newIot } from '../../engine/thingkinds';
import { IotService } from './ThingTab';
import { emptyMail } from '../../engine/mail';
import type { Device, DnsType, FileEntry } from '../../engine/types';
import { Button, Field, Input, Select, Tabs, Textarea, Toggle } from '../ui';

type Svc = 'dhcp' | 'dhcp6' | 'dns' | 'http' | 'mail' | 'aaa' | 'ssh' | 'ftp' | 'tftp' | 'ntp' | 'syslog' | 'iot';
const TABS: [Svc, string][] = [
  ['dhcp', 'DHCP'],
  ['dhcp6', 'DHCPv6'],
  ['dns', 'DNS'],
  ['http', 'HTTP'],
  ['mail', 'Email'],
  ['aaa', 'AAA'],
  ['ssh', 'SFTP'],
  ['ftp', 'FTP'],
  ['tftp', 'TFTP'],
  ['ntp', 'NTP'],
  ['syslog', 'Syslog'],
  ['iot', 'IoT'],
];

export function ServerServices({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  useSim((s) => s.version);
  const [tab, setTab] = useState<Svc>('dhcp');
  const sv = dev.services!;
  // projects saved by an older version do not have these
  sv.mail ??= emptyMail();
  sv.ssh ??= { enabled: false, users: [{ name: 'admin', password: 'cisco' }], files: [] };
  sv.aaa ??= { enabled: false, clients: [], users: [] };
  sv.dhcp6 ??= { enabled: false, pools: [] };
  const [ssh, aaa, mail] = [sv.ssh, sv.aaa, sv.mail];
  const bump = () => {
    topo.rev++;
    touch();
  };
  const iot = (dev.iot ??= newIot(false));
  const now = tab === 'iot' ? { get enabled() { return iot.on; }, set enabled(v: boolean) { iot.on = v; } } : tab === 'ssh' ? ssh : tab === 'aaa' ? aaa : tab === 'mail' ? mail : tab === 'dhcp6' ? sv.dhcp6 : sv[tab];
  const label = TABS.find((t) => t[0] === tab)![1];
  return (
    <div className="space-y-3 text-sm">
      <Tabs value={tab} onChange={setTab} className="gap-0 overflow-x-auto [&>button]:mb-0 [&>button]:shrink-0 [&>button]:px-2" tabs={TABS.map(([id, text]) => ({ id, label: <span className={(id === 'iot' ? iot.on : sv[id]?.enabled) ? '' : 'opacity-60'}>{text}</span> }))} />
      <Toggle checked={now.enabled} onChange={(v) => ((now.enabled = v), bump())} label={`${label} service ${now.enabled ? 'ON' : 'OFF'}`} />
      {tab === 'dhcp' && <DhcpPools dev={dev} bump={bump} />}
      {tab === 'dhcp6' && <Dhcp6Pools dev={dev} bump={bump} />}
      {tab === 'dns' && <DnsRecords dev={dev} bump={bump} />}
      {tab === 'iot' && <IotService dev={dev} bump={bump} />}
      {tab === 'http' && <WebFiles dev={dev} bump={bump} />}
      {tab === 'mail' && (
        <div className="space-y-3">
          <p className="text-muted">Mail server: SMTP (TCP 25) takes messages, POP3 (TCP 110) gives them to the user. Mail for another domain goes to the server in its MX record, so this server needs a DNS server (Config).</p>
          <Field label="Domain (the part after @)">
            <Input value={mail.domain} onChange={(e) => ((mail.domain = e.target.value.trim()), bump())} placeholder="office.local" />
          </Field>
          <Users title="Mailboxes" users={mail.users} bump={bump} />
          {mail.users.length > 0 && mail.domain && (
            <p className="text-xs text-muted">
              {mail.users.map((u) => `${u.name}@${mail.domain}${mail.boxes[u.name]?.length ? ` (${mail.boxes[u.name].length} waiting)` : ''}`).join(', ')}
            </p>
          )}
        </div>
      )}
      {tab === 'aaa' && <AaaService dev={dev} bump={bump} />}
      {tab === 'ssh' && (
        <div className="space-y-3">
          <p className="text-muted">
            SSH server (port 22) for file copy: <span className="font-mono">copy running-config scp:</span> on a router or switch, <span className="font-mono">sftp admin@&lt;server-ip&gt;</span> or <span className="font-mono">scp</span> on a PC.
          </p>
          <Users title="Users" users={ssh.users} bump={bump} />
          <Files files={ssh.files} bump={bump} />
        </div>
      )}
      {tab === 'ftp' && (
        <div className="space-y-3">
          <p className="text-muted">
            FTP server (port 21, not encrypted). PC: <span className="font-mono">ftp &lt;server-ip&gt;</span>, then dir, put, get. Router: <span className="font-mono">ip ftp username</span>, <span className="font-mono">ip ftp password</span> and <span className="font-mono">copy running-config ftp:</span>
          </p>
          <Users title="Users" users={sv.ftp.users} bump={bump} perms />
          <Files files={(sv.ftp.files ??= [])} bump={bump} />
        </div>
      )}
      {tab === 'tftp' && (
        <div className="space-y-2">
          <p className="text-muted">TFTP server (port 69, no user name and no password). Router: copy running-config tftp:</p>
          <Files files={sv.tftp.files} bump={bump} />
        </div>
      )}
      {tab === 'ntp' && <NtpService dev={dev} bump={bump} />}
      {tab === 'syslog' && (
        <div>
          <p className="mb-1 text-muted">Messages from devices configured with "logging host &lt;ip&gt;":</p>
          <pre tabIndex={0} className="max-h-64 overflow-auto rounded bg-term p-2 font-mono text-xs text-termfg">{sv.syslog.logs.join('\n') || '(no messages)'}</pre>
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

const PERMS = [
  ['W', 'write'],
  ['R', 'read'],
  ['D', 'delete'],
  ['N', 'rename'],
  ['L', 'list'],
] as const;

/** time of the server and its key */
function NtpService({ dev, bump }: { dev: Device; bump: () => void }) {
  const n = dev.services!.ntp;
  const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const [when, setWhen] = useState(local(Date.now() + (n.offset ?? 0)));
  const [k, setK] = useState({ id: String(n.key?.id ?? ''), pw: n.key?.pw ?? '' });
  return (
    <div className="space-y-3">
      <p className="text-muted">When ON, routers with &quot;ntp server &lt;address of this server&gt;&quot; take over its time (&quot;show ntp status&quot;).</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={`Time of this server (${n.offset ? 'set by hand' : 'clock of your computer'})`}>
          <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </Field>
        <Button size="sm" disabled={!Number.isFinite(Date.parse(when))} onClick={() => ((n.offset = Date.parse(when) - Date.now()), bump())}>
          Set time
        </Button>
        {!!n.offset && (
          <Button size="sm" onClick={() => (delete n.offset, setWhen(local(Date.now())), bump())}>
            Clock of my computer
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Key number (authentication)">
          <Input value={k.id} onChange={(e) => setK({ ...k, id: e.target.value.trim() })} placeholder="1" />
        </Field>
        <Field label="Key">
          <Input value={k.pw} onChange={(e) => setK({ ...k, pw: e.target.value })} />
        </Field>
        <Button size="sm" disabled={!!k.id && (!/^\d+$/.test(k.id) || !k.pw)} onClick={() => ((n.key = k.id ? { id: +k.id, pw: k.pw } : undefined), bump())}>
          Save key
        </Button>
      </div>
      <p className="text-xs text-muted">
        Router: <span className="font-mono">ntp authentication-key 1 md5 KEY</span>, <span className="font-mono">ntp trusted-key 1</span>, <span className="font-mono">ntp authenticate</span>, <span className="font-mono">ntp server ADDRESS key 1</span>
      </p>
    </div>
  );
}

function Dhcp6Pools({ dev, bump }: { dev: Device; bump: () => void }) {
  const pools = dev.services!.dhcp6!.pools;
  const [p, setP] = useState({ name: 'LAN6', prefix: '', dns: '', domain: '' });
  const c = parseCidr6(p.prefix);
  return (
    <div className="space-y-2">
      <p className="text-muted">The router of the network tells the PCs to ask here: &quot;ipv6 nd managed-config-flag&quot; for an address, &quot;ipv6 nd other-config-flag&quot; for DNS only. In another network it also needs &quot;ipv6 dhcp relay destination &lt;server&gt;&quot;.</p>
      {pools.map((x, i) => (
        <div key={i} className="flex items-center justify-between rounded border border-line px-2 py-1 font-mono text-xs">
          <span>
            {x.name}: {x.prefix} dns {x.dns?.join(', ') || '-'} domain {x.domain || '-'}
          </span>
          <button className="cursor-pointer text-bad" onClick={() => (pools.splice(i, 1), bump())} aria-label="Remove pool">
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Pool name">
          <Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
        </Field>
        <Field label="Prefix">
          <Input value={p.prefix} onChange={(e) => setP({ ...p, prefix: e.target.value.trim() })} placeholder="2001:db8:1::/64" />
        </Field>
        <Field label="DNS server">
          <Input value={p.dns} onChange={(e) => setP({ ...p, dns: e.target.value.trim() })} placeholder="2001:db8:1::53" />
        </Field>
        <Field label="Domain">
          <Input value={p.domain} onChange={(e) => setP({ ...p, domain: e.target.value.trim() })} />
        </Field>
      </div>
      <Button size="sm" disabled={!p.name || c?.len !== 64 || (!!p.dns && parse6(p.dns) === null)} onClick={() => (pools.push({ name: p.name, prefix: p.prefix, dns: p.dns ? [p.dns] : undefined, domain: p.domain || undefined }), bump())}>
        <Plus size={14} /> Add pool
      </Button>
    </div>
  );
}

function Users({ title, users, bump, perms }: { title: string; users: { name: string; password: string; perm?: string }[]; bump: () => void; perms?: boolean }) {
  return (
    <div className="space-y-1">
      <h4 className="font-semibold">{title}</h4>
      {users.map((u, i) => (
        <div key={i} className="flex flex-wrap gap-2 [&>input]:w-36">
          <Input value={u.name} onChange={(e) => ((u.name = e.target.value.trim()), bump())} aria-label="User name" />
          <Input value={u.password} onChange={(e) => ((u.password = e.target.value), bump())} aria-label="Password" />
          {perms &&
            PERMS.map(([p, what]) => (
              <Toggle key={p} label={what} checked={(u.perm ?? 'WRDNL').includes(p)} onChange={(v) => ((u.perm = PERMS.map((x) => x[0]).filter((x) => (x === p ? v : (u.perm ?? 'WRDNL').includes(x))).join('')), bump())} />
            ))}
          <Button size="sm" variant="ghost" onClick={() => (users.splice(i, 1), bump())} aria-label="Remove user">
            <Trash2 size={14} />
          </Button>
        </div>
      ))}
      <Button size="sm" onClick={() => (users.push({ name: `user${users.length + 1}`, password: 'Pass123' }), bump())}>
        <Plus size={14} /> Add user
      </Button>
    </div>
  );
}

function Files({ files, bump }: { files: FileEntry[]; bump: () => void }) {
  return (
    <div className="space-y-1">
      <h4 className="font-semibold">Files on this server</h4>
      {files.length === 0 && <p className="text-muted italic">No files yet.</p>}
      {files.map((f, i) => (
        <details key={f.name} className="rounded border border-line p-2">
          <summary className="cursor-pointer font-mono text-xs">
            {f.name} ({f.content.length} bytes)
          </summary>
          <pre tabIndex={0} className="mt-1 max-h-60 overflow-auto text-xs">{f.content}</pre>
          <Button size="sm" variant="ghost" onClick={() => (files.splice(i, 1), bump())}>
            <Trash2 size={13} /> Delete file
          </Button>
        </details>
      ))}
    </div>
  );
}

function AaaService({ dev, bump }: { dev: Device; bump: () => void }) {
  const a = dev.services!.aaa!;
  const [c, setC] = useState<{ name: string; ip: string; key: string; type: 'radius' | 'tacacs+' }>({ name: '', ip: '', key: '', type: 'radius' });
  return (
    <div className="space-y-3">
      <p className="text-muted">RADIUS uses UDP 1812 (login) and 1813 (accounting), TACACS+ uses TCP 49. A router or switch must be in the client list with the same key, otherwise the server does not answer.</p>
      <div className="space-y-1">
        <h4 className="font-semibold">Network clients (routers and switches)</h4>
        {a.clients.map((x, i) => (
          <div key={i} className="flex items-center justify-between rounded border border-line px-2 py-1 font-mono text-xs">
            <span>
              {x.name} · {x.ip} · {x.type === 'radius' ? 'RADIUS' : 'TACACS+'} · key {x.key}
            </span>
            <button className="cursor-pointer text-bad" onClick={() => (a.clients.splice(i, 1), bump())} aria-label="Remove client">
              <Trash2 size={14} />
            </button>
          </div>
        ))}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_110px_auto] sm:items-end">
          <Field label="Client name">
            <Input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} placeholder="R1" />
          </Field>
          <Field label="Client IP">
            <Input value={c.ip} onChange={(e) => setC({ ...c, ip: e.target.value.trim() })} placeholder="192.168.1.1" />
          </Field>
          <Field label="Key">
            <Input value={c.key} onChange={(e) => setC({ ...c, key: e.target.value })} />
          </Field>
          <Field label="Type">
            <Select value={c.type} onChange={(e) => setC({ ...c, type: e.target.value as 'radius' | 'tacacs+' })}>
              <option value="radius">RADIUS</option>
              <option value="tacacs+">TACACS+</option>
            </Select>
          </Field>
          <Button
            size="sm"
            aria-label="Add client"
            disabled={!isIp(c.ip) || !c.key}
            onClick={() => {
              a.clients.push({ ...c, name: c.name || c.ip });
              setC({ name: '', ip: '', key: '', type: c.type });
              bump();
            }}
          >
            <Plus size={14} /> Add
          </Button>
        </div>
      </div>
      <Users title="Users" users={a.users} bump={bump} />
      <div>
        <h4 className="font-semibold">Requests</h4>
        <pre tabIndex={0} className="max-h-52 overflow-auto rounded bg-term p-2 font-mono text-xs text-termfg">{a.log?.join('\n') || '(no requests yet)'}</pre>
        {!!a.log?.length && (
          <Button size="sm" className="mt-1" onClick={() => ((a.log = []), bump())}>
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}

function DhcpPools({ dev, bump }: { dev: Device; bump: () => void }) {
  const pools = dev.services!.dhcp.pools;
  const [p, setP] = useState({ name: 'LAN', gateway: '', dns: '', start: '', mask: '255.255.255.0', max: 50, tftp: '' });
  const ok = isIp(p.start) && isValidMask(p.mask) && (!p.gateway || isIp(p.gateway)) && (!p.dns || isIp(p.dns)) && (!p.tftp || isIp(p.tftp)) && p.max > 0;
  return (
    <div className="space-y-2">
      <p className="text-muted">Each pool hands out addresses from "Start IP" (max N users). For other subnets, routers forward requests with "ip helper-address &lt;server-ip&gt;".</p>
      {pools.map((x, i) => (
        <div key={i} className="flex items-center justify-between rounded border border-line px-2 py-1 font-mono text-xs">
          <span>
            {x.name}: {x.start} / {x.mask} max {x.max} gw {x.gateway || '-'} dns {x.dns || '-'}
            {x.tftp ? ` option 150 ${x.tftp}` : ''}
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
        <Field label="Call manager for IP phones (option 150)">
          <Input value={p.tftp} onChange={(e) => setP({ ...p, tftp: e.target.value })} placeholder="only for phones" />
        </Field>
      </div>
      <Button size="sm" disabled={!ok} onClick={() => (pools.push({ ...p, tftp: p.tftp || undefined }), bump())}>
        <Plus size={14} /> Add pool
      </Button>
    </div>
  );
}

const DNS: Record<DnsType, { name: string; value: string; label: string; what: string }> = {
  A: { name: 'www.office.local', value: '192.168.1.20', label: 'IPv4 address', what: 'name → IPv4 address' },
  AAAA: { name: 'www.office.local', value: '2001:db8:1::20', label: 'IPv6 address', what: 'name → IPv6 address' },
  CNAME: { name: 'intranet.office.local', value: 'www.office.local', label: 'Real name', what: 'alias → the real name' },
  MX: { name: 'office.local', value: '10 mail.office.local', label: 'Preference and mail server', what: 'domain → its mail server (lowest number first)' },
  NS: { name: 'office.local', value: 'ns1.office.local', label: 'Name server', what: 'domain → the DNS server that is responsible for it' },
  PTR: { name: '192.168.1.20', value: 'www.office.local', label: 'Name', what: 'IP address → name (reverse lookup)' },
  SOA: { name: 'office.local', value: 'ns1.office.local admin.office.local 1 3600 600 86400 300', label: 'Server, mail address, serial, times', what: 'domain → its main DNS server, who is responsible, and how long answers may be remembered' },
  TXT: { name: 'office.local', value: 'v=spf1 mx -all', label: 'Text', what: 'domain → a text, for example for mail checks' },
};

function DnsRecords({ dev, bump }: { dev: Device; bump: () => void }) {
  const topo = useSim((s) => s.topo);
  const cache = (dev.runtime.dnsCache ?? []).filter((x) => x.until > netTime(topo));
  const recs = dev.services!.dns.records;
  const [r, setR] = useState<{ name: string; type: DnsType; value: string }>({ name: '', type: 'A', value: '' });
  const v = r.value.trim();
  const ok = !!r.name.trim() && (r.type === 'A' ? isIp(v) : r.type === 'AAAA' ? parse6(v) !== null : !!v);
  return (
    <div className="space-y-2">
      {recs.map((x, i) => (
        <div key={i} className="flex items-center justify-between rounded border border-line px-2 py-1 font-mono text-xs">
          <span>
            {x.name} <b>{x.type}</b> {x.value}
          </span>
          <button className="cursor-pointer text-bad" onClick={() => (recs.splice(i, 1), bump())} aria-label="Remove record">
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <div className="grid grid-cols-[1fr_100px_1fr_auto] items-end gap-2">
        <Field label={r.type === 'PTR' ? 'IP address' : 'Name'}>
          <Input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder={DNS[r.type].name} />
        </Field>
        <Field label="Type">
          <Select value={r.type} onChange={(e) => setR({ ...r, type: e.target.value as DnsType })}>
            {(Object.keys(DNS) as DnsType[]).map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        </Field>
        <Field label={DNS[r.type].label}>
          <Input value={r.value} onChange={(e) => setR({ ...r, value: e.target.value })} placeholder={DNS[r.type].value} />
        </Field>
        <Button
          size="sm"
          aria-label="Add record"
          disabled={!ok}
          onClick={() => {
            recs.push({ type: r.type, name: r.name.trim().toLowerCase(), value: v });
            setR({ name: '', type: r.type, value: '' });
            bump();
          }}
        >
          <Plus size={14} />
        </Button>
      </div>
      <p className="text-xs text-muted">
        {r.type}: {DNS[r.type].what}. Ask from a PC: <span className="font-mono">nslookup -type={r.type.toLowerCase()} {DNS[r.type].name}</span>
      </p>
      {cache.length > 0 && (
        <div className="text-xs">
          <h4 className="font-semibold">Remembered answers of other DNS servers</h4>
          {cache.map((x) => (
            <p key={x.name} className="font-mono">
              {x.name} {x.ip} ({Math.round((x.until - netTime(topo)) / 1000)} s)
            </p>
          ))}
          <Button size="sm" onClick={() => (delete dev.runtime.dnsCache, bump())}>
            Clear cache
          </Button>
        </div>
      )}
    </div>
  );
}
