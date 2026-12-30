// The web page of the network controller, and a REST client for PCs (like Postman).
import { useMemo, useState, type ReactNode } from 'react';
import { Copy, Plus, Radar, RefreshCw, Route, Send, Trash2 } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { deploy, deviceJson, discover, ENDPOINTS, health, hostsJson, interfacesJson, inventory, issues, pathTrace, topologyJson, viaSsh } from '../../engine/controller';
import { webRequest, type WebRes } from '../../engine/webapi';
import { hostOf } from '../../engine/devices';
import type { Device } from '../../engine/types';
import { DeviceIcon, iconOf } from '../DeviceIcon';
import { Badge, Button, Callout, Field, Input, Modal, Progress, Select, Tabs, Textarea, cx } from '../ui';

type Tab = 'home' | 'devices' | 'hosts' | 'topology' | 'discovery' | 'path' | 'config' | 'api';
const TABS: { id: Tab; label: string }[] = [
  { id: 'home', label: 'Dashboard' },
  { id: 'devices', label: 'Devices' },
  { id: 'hosts', label: 'Hosts' },
  { id: 'topology', label: 'Topology' },
  { id: 'discovery', label: 'Discovery' },
  { id: 'path', label: 'Path Trace' },
  { id: 'config', label: 'Provision' },
  { id: 'api', label: 'REST API' },
];
type P = { dev: Device; go: (t: Tab) => void };

export function ControllerPage({ dev, onSaved }: { dev: Device; onSaved?: () => void }) {
  useSim((s) => s.version);
  const [tab, setTab] = useState<Tab>(dev.ctl!.devices.length ? 'home' : 'discovery');
  const p: P = { dev, go: setTab };
  return (
    <div className="space-y-3 text-sm" onClickCapture={() => onSaved && setTimeout(onSaved, 0)}>
      <Tabs tabs={TABS} value={tab} onChange={setTab} className="gap-0 overflow-x-auto [&>button]:shrink-0 [&>button]:px-2" />
      {tab === 'home' && <Home {...p} />}
      {tab === 'devices' && <Devices {...p} />}
      {tab === 'hosts' && <Hosts {...p} />}
      {tab === 'topology' && <TopologyMap {...p} />}
      {tab === 'discovery' && <Discovery {...p} />}
      {tab === 'path' && <PathTrace {...p} />}
      {tab === 'config' && <Provision {...p} />}
      {tab === 'api' && <Api {...p} />}
    </div>
  );
}
function Table({ head, rows }: { head: string[]; rows: { key: string; cells: ReactNode[] }[] }) {
  return (
    <div className="overflow-auto rounded-md border border-line">
      <table className="w-full text-xs">
        <thead className="bg-panel2 text-left text-muted">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-2 py-1 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line">
              {r.cells.map((c, i) => (
                <td key={i} className="px-2 py-1">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
const NoDevices = ({ go }: { go: P['go'] }) => (
  <Callout>
    The controller knows no devices yet.{' '}
    <button className="cursor-pointer text-accent underline" onClick={() => go('discovery')}>
      Start a discovery
    </button>
    .
  </Callout>
);

function Home({ dev, go }: P) {
  const topo = useSim((s) => s.topo);
  const h = health(topo, dev);
  const list = issues(topo, dev);
  if (!h.totalDevices) return <NoDevices go={go} />;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2 text-center">
        {(
          [
            ['Network health', `${h.healthScore} %`],
            ['Devices reachable', `${h.reachable} / ${h.totalDevices}`],
            ['Hosts', hostsJson(topo, dev).length],
          ] as const
        ).map(([a, b]) => (
          <div key={a} className="rounded-md border border-line p-2">
            <div className="text-xl font-bold">{b}</div>
            <div className="text-xs text-muted">{a}</div>
          </div>
        ))}
      </div>
      <Progress value={h.healthScore} tone={h.healthScore > 79 ? 'ok' : h.healthScore > 49 ? 'warn' : 'bad'} name="Network health" />
      <h3 className="font-semibold">Issues ({list.length})</h3>
      {!list.length && <Callout tone="ok">No problem found.</Callout>}
      {!!list.length && (
        <Table
          head={['', 'Device', 'Problem', 'What to do']}
          rows={list.map((x, i) => ({ key: String(i), cells: [<Badge key="p" tone={x.priority === 'P1' ? 'bad' : x.priority === 'P2' ? 'warn' : 'default'}>{x.priority}</Badge>, <b key="d">{x.device}</b>, x.name, <span key="h" className="text-muted">{x.help}</span>] }))}
        />
      )}
    </div>
  );
}

function Devices({ dev, go }: P) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  const [open, setOpen] = useState<string | null>(null);
  const [cfg, setCfg] = useState('');
  const inv = inventory(topo, dev);
  const one = inv.find((i) => i.row.id === open);
  if (!inv.length) return <NoDevices go={go} />;
  const js = one && deviceJson(topo, one);
  return (
    <>
      <Table
        head={['Name', 'Address', 'Model', 'Role', 'State', '']}
        rows={inv.map((i) => {
          const j = deviceJson(topo, i);
          return {
            key: j.id,
            cells: [
              <button key="n" className="cursor-pointer font-semibold text-accent hover:underline" onClick={() => (setOpen(j.id), setCfg(''))}>
                {j.hostname}
              </button>,
              <span key="a" className="font-mono">
                {j.managementIpAddress}
              </span>,
              j.type,
              j.role.toLowerCase(),
              <Badge key="s" tone={i.up ? 'ok' : 'bad'}>
                {j.reachabilityStatus}
              </Badge>,
              <Button key="d" size="sm" variant="ghost" aria-label={`Forget ${j.hostname}`} onClick={() => mutate((t) => void (t.devices[dev.id].ctl!.devices = dev.ctl!.devices.filter((x) => x.id !== j.id)))}>
                <Trash2 size={12} />
              </Button>,
            ],
          };
        })}
      />
      <Modal open={!!one} onClose={() => setOpen(null)} title={js?.hostname ?? ''} wide>
        {one && js && (
          <div className="space-y-3 text-sm">
            {!one.up && <Callout tone="bad">{one.why}</Callout>}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
              {(['type', 'managementIpAddress', 'serialNumber', 'macAddress', 'softwareType', 'upTime'] as const).map((k) => (
                <div key={k} className="flex justify-between gap-2 border-b border-line py-0.5">
                  <dt className="text-muted">{k}</dt>
                  <dd className="font-mono">{js[k]}</dd>
                </div>
              ))}
            </dl>
            <Table head={['Interface', 'Address', 'VLAN', 'State']} rows={interfacesJson(topo, one).filter((x) => x.status === 'up' || x.ipv4Address).map((x) => ({ key: x.portName, cells: [x.portName, x.ipv4Address ?? '-', x.vlanId === '0' ? '-' : x.vlanId, <Badge key="s" tone={x.status === 'up' ? 'ok' : 'bad'}>{x.status}</Badge>] }))} />
            <Button
              size="sm"
              onClick={() =>
                mutate((t) => {
                  const r = viaSsh(t, t.devices[dev.id], one.row.ip, one.row.cred, ['show running-config']);
                  setCfg(r.error ?? r.text[0]);
                })
              }
            >
              <RefreshCw size={13} /> Read the configuration
            </Button>
            {cfg && <pre className="max-h-60 overflow-auto rounded bg-term p-2 font-mono text-xs text-termfg">{cfg}</pre>}
          </div>
        )}
      </Modal>
    </>
  );
}
function Hosts({ dev, go }: P) {
  const topo = useSim((s) => s.topo);
  if (!dev.ctl!.devices.length) return <NoDevices go={go} />;
  const list = hostsJson(topo, dev);
  if (!list.length) return <Callout>No PC, server or phone with an address is connected to a managed device.</Callout>;
  return <Table head={['Name', 'Address', 'MAC', 'VLAN', 'Connected to']} rows={list.map((h) => ({ key: h.id, cells: [<b key="n">{h.hostName}</b>, <span key="i" className="font-mono">{h.hostIp}</span>, <span key="m" className="font-mono">{h.hostMac}</span>, h.vlanId === '0' ? '-' : h.vlanId, `${h.connectedNetworkDeviceName} ${h.connectedInterfaceName}`] }))} />;
}

function TopologyMap({ dev, go }: P) {
  const topo = useSim((s) => s.topo);
  const g = topologyJson(topo, dev);
  if (!g.nodes.length) return <NoDevices go={go} />;
  const inv = inventory(topo, dev);
  // the places of the canvas, made small
  const byName = (id: string, label: string) => inv.find((i) => i.row.id === id)?.d ?? Object.values(topo.devices).find((d) => d.name === label);
  const spots = g.nodes.map((n) => ({ n, d: byName(n.id, n.label) }));
  const xs = spots.map((s) => s.d?.x ?? 0);
  const ys = spots.map((s) => s.d?.y ?? 0);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const at = (d?: Device) => ({ x: 50 + ((d ? d.x - x0 : 0) / Math.max(1, x1 - x0)) * 500, y: 30 + ((d ? d.y - y0 : 0) / Math.max(1, y1 - y0)) * 240 });
  const pos = new Map(spots.map((s) => [s.n.id, at(s.d)]));
  return (
    <svg viewBox="0 0 600 320" className="w-full rounded-md border border-line bg-panel2" role="img" aria-label="Topology seen by the controller">
      {g.links.map((l, i) => {
        const [a, b] = [pos.get(l.source), pos.get(l.target)];
        return a && b && <path key={i} d={`M${a.x} ${a.y}L${b.x} ${b.y}`} stroke={l.linkStatus === 'up' ? '#2fbf55' : '#ef5350'} strokeWidth={1.6} strokeDasharray={l.linkStatus === 'up' ? undefined : '4 3'}><title>{`${l.startPortName} - ${l.endPortName}`}</title></path>;
      })}
      {spots.map(({ n, d }) => {
        const p = pos.get(n.id)!;
        const down = n.nodeType === 'device' && !inv.find((i) => i.row.id === n.id)?.up;
        return (
          <g key={n.id} opacity={down ? 0.45 : 1}>
            <foreignObject x={p.x - 15} y={p.y - 15} width={30} height={30}>
              {d && <DeviceIcon {...iconOf(d)} size={30} />}
            </foreignObject>
            <text x={p.x} y={p.y + 26} textAnchor="middle" className="fill-fg text-[10px]">
              {n.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Discovery({ dev }: P) {
  const mutate = useSim((s) => s.mutate);
  const toast = useApp((s) => s.toast);
  const c = dev.ctl!;
  const [k, setK] = useState({ user: '', pw: '', enable: '' });
  const [q, setQ] = useState({ name: `Discovery ${c.discoveries.length + 1}`, type: 'CDP' as 'CDP' | 'Range', from: '', to: '', cred: c.creds[0]?.id ?? 0 });
  const cred = c.creds.some((x) => x.id === q.cred) ? q.cred : (c.creds[0]?.id ?? 0);
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h3 className="font-semibold">1. CLI credentials</h3>
        <p className="text-xs text-muted">The controller logs in to your devices with SSH. Each device needs: hostname, ip domain-name, crypto key generate rsa, a user, and login local with transport input ssh on the VTY lines.</p>
        {c.creds.map((x) => (
          <div key={x.id} className="flex items-center gap-2 text-xs">
            <Badge>{x.id}</Badge> <b className="font-mono">{x.user}</b> / ****
            <Button size="sm" variant="ghost" aria-label={`Delete the login ${x.user}`} onClick={() => mutate((t) => void (t.devices[dev.id].ctl!.creds = c.creds.filter((y) => y !== x)))}>
              <Trash2 size={12} />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-2">
          {(
            [
              ['user', 'User name'],
              ['pw', 'Password'],
              ['enable', 'Enable password (if needed)'],
            ] as const
          ).map(([f, l]) => (
            <Field key={f} label={l}>
              <Input value={k[f]} onChange={(e) => setK({ ...k, [f]: e.target.value })} />
            </Field>
          ))}
          <Button size="sm" disabled={!k.user || !k.pw} onClick={() => (mutate((t) => void t.devices[dev.id].ctl!.creds.push({ id: t.devices[dev.id].ctl!.next++, user: k.user, pw: k.pw, enable: k.enable || undefined })), setK({ user: '', pw: '', enable: '' }))}>
            <Plus size={13} /> Add login
          </Button>
        </div>
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">2. Find devices</h3>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Name">
            <Input value={q.name} onChange={(e) => setQ({ ...q, name: e.target.value })} />
          </Field>
          <Field label="Type">
            <Select value={q.type} onChange={(e) => setQ({ ...q, type: e.target.value as 'CDP' })}>
              <option value="CDP">CDP (from neighbour to neighbour)</option>
              <option value="Range">Range of addresses</option>
            </Select>
          </Field>
          <Field label={q.type === 'CDP' ? 'IP address of the first device' : 'First address'}>
            <Input value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value.trim() })} placeholder="192.168.1.1" />
          </Field>
          {q.type === 'Range' && (
            <Field label="Last address">
              <Input value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value.trim() })} placeholder="192.168.1.20" />
            </Field>
          )}
          <Field label="Login">
            <Select value={cred} onChange={(e) => setQ({ ...q, cred: Number(e.target.value) })}>
              {!c.creds.length && <option value={0}>none yet</option>}
              {c.creds.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.user}
                </option>
              ))}
            </Select>
          </Field>
          <Button
            variant="primary"
            size="sm"
            disabled={!c.creds.length || !q.from}
            onClick={() => {
              let err: string | undefined;
              mutate((t) => (err = discover(t, t.devices[dev.id], { ...q, cred })));
              if (err) toast(err, 'error');
              else setQ({ ...q, name: `Discovery ${c.discoveries.length + 1}` });
            }}
          >
            <Radar size={13} /> Start discovery
          </Button>
        </div>
        {[...c.discoveries].reverse().map((x) => (
          <div key={x.id} className="rounded-md border border-line p-2 text-xs" data-testid="discovery">
            <Badge tone={x.status === 'Completed' ? 'ok' : 'bad'}>{x.status}</Badge> <b>{x.name}</b> ({x.type}, {x.from}
            {x.to ? ` - ${x.to}` : ''}): {x.found.length ? x.found.join(', ') : 'no device'}
            {x.notes.map((n) => (
              <div key={n} className="mt-0.5 text-warn">
                {n}
              </div>
            ))}
          </div>
        ))}
      </section>
    </div>
  );
}

function PathTrace({ dev, go }: P) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  const [f, setF] = useState({ src: '', dst: '' });
  const [err, setErr] = useState('');
  const flows = [...dev.ctl!.flows].reverse();
  const ips = useMemo(() => hostsJson(topo, dev).map((h) => [h.hostIp, h.hostName] as const), [topo, dev, topo.rev]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!dev.ctl!.devices.length) return <NoDevices go={go} />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        {(['src', 'dst'] as const).map((k) => (
          <Field key={k} label={k === 'src' ? 'Source IP' : 'Destination IP'}>
            <Input value={f[k]} list="ctl-ips" onChange={(e) => setF({ ...f, [k]: e.target.value.trim() })} placeholder={k === 'src' ? '192.168.1.11' : '192.168.2.11'} />
          </Field>
        ))}
        <datalist id="ctl-ips">
          {ips.map(([ip, n]) => (
            <option key={ip} value={ip}>
              {n}
            </option>
          ))}
        </datalist>
        <Button
          variant="primary"
          size="sm"
          disabled={!f.src || !f.dst}
          onClick={() => {
            let r: ReturnType<typeof pathTrace> = '';
            mutate((t) => (r = pathTrace(t, t.devices[dev.id], f.src, f.dst)));
            setErr(typeof r === 'string' ? r : '');
          }}
        >
          <Route size={13} /> Trace
        </Button>
      </div>
      {err && <Callout tone="bad">{err}</Callout>}
      {flows.slice(0, 5).map((x) => (
        <div key={x.id} className="rounded-md border border-line p-2.5" data-testid="flow">
          <div className="mb-2 text-xs">
            <Badge tone={x.ok ? 'ok' : 'bad'}>{x.ok ? 'COMPLETED' : 'FAILED'}</Badge> <span className="font-mono">{x.src}</span> to <span className="font-mono">{x.dst}</span>
          </div>
          <ol className="flex flex-wrap items-center gap-1 text-xs">
            {x.path.map((p, i) => (
              <li key={i} className="flex items-center gap-1">
                {i > 0 && <span className="text-muted">→</span>}
                <span className={cx('rounded border px-1.5 py-1', !x.ok && i === x.path.length - 1 ? 'border-bad' : 'border-line')}>
                  {p.in && <span className="text-muted">{p.in} </span>}
                  <b>{p.name}</b>
                  {p.out && <span className="text-muted"> {p.out}</span>}
                </span>
              </li>
            ))}
          </ol>
          {x.reason && <p className="mt-1.5 text-xs text-bad">{x.reason}</p>}
        </div>
      ))}
    </div>
  );
}

const TEMPLATES: { name: string; text: string }[] = [
  { name: 'NTP server', text: 'ntp server 192.168.1.10' },
  { name: 'Syslog server', text: 'logging host 192.168.1.10\nlogging trap informational' },
  { name: 'DNS server', text: 'ip domain-lookup\nip name-server 192.168.1.10' },
  { name: 'Login banner', text: 'banner motd #Only for the network team#' },
  { name: 'New VLAN', text: 'vlan 30\n name GUEST' },
  { name: 'SNMP', text: 'snmp-server community public ro' },
];
function Provision({ dev, go }: P) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  const [pick, setPick] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [res, setRes] = useState<ReturnType<typeof deploy>>([]);
  const inv = inventory(topo, dev);
  if (!inv.length) return <NoDevices go={go} />;
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">One configuration for many devices: the controller sends the lines with SSH and saves them.</p>
      <div className="flex flex-wrap gap-3">
        {inv.map((i) => (
          <label key={i.row.id} className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={pick.includes(i.row.id)} onChange={(e) => setPick(e.target.checked ? [...pick, i.row.id] : pick.filter((x) => x !== i.row.id))} className="accent-[var(--c-accent)]" />
            {hostOf(i.d)}
          </label>
        ))}
        <button className="cursor-pointer text-xs text-accent underline" onClick={() => setPick(pick.length === inv.length ? [] : inv.map((i) => i.row.id))}>
          {pick.length === inv.length ? 'none' : 'all'}
        </button>
      </div>
      <div className="flex flex-wrap gap-1">
        {TEMPLATES.map((x) => (
          <Button key={x.name} size="sm" onClick={() => setText(x.text)}>
            {x.name}
          </Button>
        ))}
      </div>
      <Textarea rows={5} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} aria-label="Configuration lines" placeholder="ntp server 192.168.1.10" />
      <Button variant="primary" size="sm" disabled={!pick.length || !text.trim()} onClick={() => mutate((t) => setRes(deploy(t, t.devices[dev.id], pick, text.split('\n'))))}>
        <Send size={13} /> Send to {pick.length} device{pick.length === 1 ? '' : 's'}
      </Button>
      {res.map((r) => (
        <Callout key={r.device} tone={r.ok ? 'ok' : 'bad'} title={r.device}>
          <pre className="font-mono text-xs whitespace-pre-wrap">{r.output}</pre>
        </Callout>
      ))}
    </div>
  );
}

function Api({ dev }: P) {
  const toast = useApp((s) => s.toast);
  const ip = dev.interfaces.find((i) => i.ip)?.ip ?? '192.168.1.50';
  return (
    <div className="space-y-3">
      <p>
        Programs talk to the controller here (northbound). First get a ticket, then send it with every request in the header <code>X-Auth-Token</code>. Try it from a PC: <b>Tools, REST client</b> or <b>Python</b> (example &quot;Controller&quot;).
      </p>
      <Table
        head={['Method', 'Address', 'What', '']}
        rows={ENDPOINTS.map((e) => ({
          key: e.method + e.path,
          cells: [
            <Badge key="m" tone={e.method === 'GET' ? 'ok' : e.method === 'DELETE' ? 'bad' : 'accent'}>{e.method}</Badge>,
            <span key="p" className="font-mono">
              {e.path}
            </span>,
            <span key="w">
              {e.what}
              {e.body && <span className="block font-mono text-[11px] text-muted">{e.body}</span>}
            </span>,
            <Button key="c" size="sm" variant="ghost" aria-label={`Copy ${e.path}`} onClick={() => void navigator.clipboard?.writeText(`http://${ip}${e.path}`).then(() => toast('Address copied', 'ok'))}>
              <Copy size={12} />
            </Button>,
          ],
        }))}
      />
      <p className="text-xs text-muted">Also in the way of Cisco Catalyst Center: POST /dna/system/api/v1/auth/token with Basic login, then /dna/intent/api/v1/network-device. It is PacketShala&apos;s own controller: the style is the same as Cisco&apos;s, but not every resource exists.</p>
    </div>
  );
}

/** REST client of a PC */
export function RestClient({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  const setSim = useSim((s) => s.setSim);
  const ctl = Object.values(topo.devices).find((d) => d.ctl);
  const base = `http://${ctl?.interfaces[0].ip ?? '192.168.1.50'}`;
  const [q, setQ] = useState({ method: 'POST', url: `${base}/api/v1/ticket`, token: '', body: '{"username": "admin", "password": "Cisco123"}' });
  const [r, setR] = useState<WebRes | null>(null);
  const send = () => {
    let x = { error: 'no answer' } as WebRes;
    mutate((t) => (x = webRequest(t, dev.id, { method: q.method, url: q.url, headers: { ...(q.token ? { 'X-Auth-Token': q.token } : {}), 'Content-Type': 'application/json' }, body: q.method === 'GET' ? undefined : q.body })));
    setR(x);
    setSim({ title: `${q.method} ${q.url}`, steps: x.steps ?? [], ok: !('error' in x), note: 'error' in x ? x.error : `${x.status} ${x.reason}` });
    // the ticket goes into the header by itself
    if (!('error' in x) && x.status === 201) {
      const t = /"serviceTicket": "([^"]+)"/.exec(x.text)?.[1];
      if (t) setQ({ ...q, token: t, method: 'GET', url: q.url.replace(/\/ticket.*$/, '/network-device') });
    }
  };
  return (
    <form className="space-y-3 text-sm" onSubmit={(e) => (e.preventDefault(), send())}>
      <div className="flex gap-2">
        <Select value={q.method} aria-label="Method" onChange={(e) => setQ({ ...q, method: e.target.value })}>
          {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </Select>
        <Input value={q.url} aria-label="Address" onChange={(e) => setQ({ ...q, url: e.target.value })} className="font-mono" />
        <Button type="submit" variant="primary">
          <Send size={13} /> Send
        </Button>
      </div>
      <Field label="Header X-Auth-Token">
        <Input value={q.token} onChange={(e) => setQ({ ...q, token: e.target.value.trim() })} className="font-mono" placeholder="comes from POST /api/v1/ticket" />
      </Field>
      {q.method !== 'GET' && (
        <Field label="Body (JSON)">
          <Textarea rows={3} value={q.body} onChange={(e) => setQ({ ...q, body: e.target.value })} className="font-mono text-xs" />
        </Field>
      )}
      {r && 'error' in r && <Callout tone="bad">{r.error}</Callout>}
      {r && !('error' in r) && (
        <div data-testid="rest-answer">
          <Badge tone={r.status < 300 ? 'ok' : 'bad'}>
            {r.status} {r.reason}
          </Badge>
          <pre className="mt-1.5 max-h-72 overflow-auto rounded-md bg-term p-2 font-mono text-xs text-termfg">{r.text}</pre>
        </div>
      )}
    </form>
  );
}
