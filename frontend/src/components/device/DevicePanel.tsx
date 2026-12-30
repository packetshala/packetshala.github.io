import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { Bookmark, Copy, Globe, Image as ImageIcon, Power, Trash2, X } from 'lucide-react';
import { addPic, readPicture } from '../../lib/pics';
import { saveTemplate, useTemplates } from '../../lib/templates';
import { hasHardware } from '../../engine/hardware';
import { powerOn } from '../../engine/hwops';
import { consoleTarget } from '../../engine/cables';
import { PhysicalTab } from './PhysicalView';
import { useSim, useApp, useLocked, getSession } from '../../lib/store';
import { isMobile, passes, template, hasMail, isIosDevice, isHostType, shortIfName } from '../../engine/devices';
import { httpGet } from '../../engine/services';
import { getState } from '../../engine/compute';
import { pdClass } from '../../engine/phy';
import { key } from '../../engine/l2';
import type { Device } from '../../engine/types';
import { Terminal } from '../Terminal';
import { DeviceIcon, iconOf } from '../DeviceIcon';
import { IotMonitor, ThingTab } from './ThingTab';
import { PythonTab } from './PythonTab';
import { ControllerPage } from './ControllerPage';
import { Badge, Button, Callout, Field, Input, Select, Tabs, cx } from '../ui';
import { IosGui } from './IosGui';
import { HostConfig } from './HostConfig';
import { ServerServices } from './ServerServices';
import { AnsibleTab } from './AnsibleTab';
import { MailTab } from './MailTab';
import { AnalogPhone, PhoneTab } from './PhoneTab';
import { ToolsTab } from './ToolsTab';
import { SnifferTab } from './SnifferTab';
import { TvTab } from './TvTab';
import { FirewallRules, InternetConfig, PoePower, ApConfig } from './OtherConfig';
import { RouterPage } from './RouterPage';
import { WlcPage } from './WlcPage';
import { CloudConfig } from './WanTabs';
import { Session } from '../../engine/cli/session';

type Tab = 'physical' | 'terminal' | 'cli' | 'config' | 'services' | 'rules' | 'desktop' | 'browser' | 'mail' | 'phone' | 'ansible' | 'tools' | 'sniffer' | 'tv' | 'thing' | 'python' | 'iot' | 'controller' | 'info';

export function tabsFor(d: Device): { id: Tab; label: string }[] {
  const t: { id: Tab; label: string }[] = [];
  if (isIosDevice(d)) t.push({ id: 'cli', label: 'CLI' });
  const unix = d.host?.os === 'linux' || d.host?.os === 'macos';
  const phone = d.type === 'ipphone' || d.type === 'homevoip';
  if (d.thing) return [{ id: 'thing', label: 'Control' }, ...(d.host ? [{ id: 'config' as const, label: 'Config' }] : []), { id: 'physical', label: 'Physical' }, { id: 'info', label: 'Info' }];
  if (d.ctl) return [{ id: 'controller', label: 'Controller' }, { id: 'config', label: 'Config' }, { id: 'desktop', label: 'Shell' }, { id: 'physical', label: 'Physical' }, { id: 'info', label: 'Info' }];
  if (d.board) t.push({ id: 'python', label: 'Program' });
  if (d.type === 'sniffer') t.push({ id: 'sniffer', label: 'Sniffer' });
  if (d.type === 'tv') t.push({ id: 'tv', label: 'Screen' });
  if (phone || d.type === 'analogphone') t.push({ id: 'phone', label: 'Phone' });
  if (isHostType(d.type) && !phone) t.push({ id: 'desktop', label: unix ? 'Shell' : 'Command Prompt' });
  if (hasHardware(d.type)) t.push({ id: 'physical', label: 'Physical' });
  if (d.type === 'pc' || d.type === 'laptop') t.push({ id: 'terminal', label: 'Terminal' });
  if (!passes(d.type) && !['dslmodem', 'cablemodem', 'tv', 'analogphone', 'mcu'].includes(d.type)) t.push({ id: 'config', label: 'Config' });
  if (d.type === 'server') t.push({ id: 'services', label: 'Services' });
  if (d.type === 'firewall' && (!d.ios?.asa || d.firewall?.rules.length)) t.push({ id: 'rules', label: 'Firewall rules' });
  if (isHostType(d.type) && !phone) t.push({ id: 'browser', label: 'Web Browser' });
  if (hasMail(d.type)) t.push({ id: 'mail', label: 'Email' });
  if (['pc', 'laptop', 'server'].includes(d.type)) t.push({ id: 'tools', label: 'Tools' });
  if (isMobile(d.type)) t.push({ id: 'iot', label: 'IoT Monitor' });
  if (unix && (d.type === 'pc' || d.type === 'laptop')) t.push({ id: 'ansible', label: 'Ansible' });
  t.push({ id: 'info', label: 'Info' });
  return t;
}

export function DevicePanel({
  deviceId,
  onClose,
  compact,
  bodyHidden,
  headerProps,
  headerActions,
}: {
  deviceId: string;
  onClose?: () => void;
  compact?: boolean;
  /** hide the tabs and their content (minimised window); their state is kept */
  bodyHidden?: boolean;
  /** extra attributes for the header bar, e.g. drag handlers of a floating window */
  headerProps?: HTMLAttributes<HTMLDivElement>;
  /** extra buttons shown before the close button */
  headerActions?: ReactNode;
}) {
  const topo = useSim((s) => s.topo);
  useSim((s) => s.version);
  const dev = topo.devices[deviceId];
  const gui = useLocked('gui');
  const closed = useSim((s) => s.mission?.kind === 'own' && !!s.mission.own?.closed?.includes(deviceId));
  const tabs = dev ? tabsFor(dev).filter((t) => !gui || !isIosDevice(dev) || (t.id !== 'config' && t.id !== 'rules')) : [];
  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? 'info');
  useEffect(() => {
    if (dev && !tabs.some((t) => t.id === tab)) setTab(tabs[0]?.id ?? 'info');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId, gui]);
  if (!dev) return null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header dev={dev} onClose={onClose} compact={compact} headerProps={headerProps} actions={headerActions} />
      {closed ? (
        <div className={bodyHidden ? 'hidden' : 'p-3'}>
          <Callout tone="info" title={`${dev.name} is closed`}>
            Your teacher has closed this device. You can still reach it over the network, for example with ping.
          </Callout>
        </div>
      ) : dev.remote ? (
        <div className={bodyHidden ? 'hidden' : 'min-h-0 flex-1 space-y-3 overflow-auto p-3'}>
          <Callout tone="info" title={`${dev.name} belongs to ${dev.remote}`}>
            Only {dev.remote} can open its windows. To change it from here, use Telnet or SSH from one of your devices, like in real life.
          </Callout>
          <Info dev={dev} />
        </div>
      ) : (
      <div className={bodyHidden ? 'hidden' : 'contents'}>
      <Tabs tabs={tabs} value={tab} onChange={setTab} className="shrink-0 gap-0 overflow-x-auto px-1 whitespace-nowrap [&>button]:mb-0 [&>button]:shrink-0" />
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {tab === 'cli' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <Terminal deviceId={dev.id} className="h-full min-h-[200px]" />)}
        {tab === 'physical' && <PhysicalTab dev={dev} />}
        {tab === 'terminal' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <ConsoleTerminal dev={dev} />)}
        {tab === 'desktop' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <Terminal deviceId={dev.id} className="h-full min-h-[200px]" />)}
        {tab === 'config' && <ConfigTab dev={dev} />}
        {tab === 'services' && <ServerServices dev={dev} />}
        {tab === 'rules' && <FirewallRules dev={dev} />}
        {tab === 'browser' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <Browser dev={dev} />)}
        {tab === 'mail' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <MailTab key={dev.id} dev={dev} />)}
        {tab === 'phone' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : dev.type === 'analogphone' ? <AnalogPhone key={dev.id} dev={dev} /> : <PhoneTab key={dev.id} dev={dev} />)}
        {tab === 'ansible' && <AnsibleTab dev={dev} />}
        {tab === 'tools' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <ToolsTab key={dev.id} dev={dev} />)}
        {tab === 'thing' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <ThingTab key={dev.id} dev={dev} />)}
        {tab === 'python' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <PythonTab key={dev.id} dev={dev} />)}
        {tab === 'controller' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <ControllerPage key={dev.id} dev={dev} />)}
        {tab === 'iot' && <IotMonitor key={dev.id} dev={dev} />}
        {tab === 'sniffer' && <SnifferTab dev={dev} />}
        {tab === 'tv' && (dev.hw?.off ? <PoweredOff dev={dev} onPhysical={() => setTab('physical')} /> : <TvTab dev={dev} />)}
        {tab === 'info' && <Info key={dev.host?.os} dev={dev} />}
      </div>
      </div>
      )}
    </div>
  );
}

function ConsoleTerminal({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const target = consoleTarget(topo, dev.id);
  if (!target)
    return (
      <Callout title="Terminal (console access)">
        <p>
          Connect a <b>Console</b> cable (light blue in Connections) from this {dev.type === 'laptop' ? 'laptop' : 'PC'} to a router or switch. The PC end uses the RS-232 port, the other end the Console port. Then this Terminal opens the device CLI over the console line (like PuTTY at 9600 baud, 8 data bits, no parity, 1 stop bit).
        </p>
        <p className="mt-1 text-xs text-muted">Newer routers and switches also have a USB console port: use the USB console cable.</p>
      </Callout>
    );
  if (target.device.hw?.off) return <Callout tone="warn">{target.device.name} is powered off - the terminal shows nothing.</Callout>;
  return (
    <div className="flex h-full min-h-[300px] flex-col gap-2">
      <div className="text-xs text-muted">
        Console session to <b>{target.device.name}</b> via {target.cable === 'usb-console' ? 'USB console' : 'RS-232 rollover cable'} · 9600 8N1 · console passwords (line con 0) apply
      </div>
      <Terminal deviceId={target.device.id} className="min-h-[280px] flex-1" />
    </div>
  );
}

function PoweredOff({ dev, onPhysical }: { dev: Device; onPhysical: () => void }) {
  const mutate = useSim((s) => s.mutate);
  const topo = useSim((s) => s.topo);
  return (
    <Callout tone="warn" title={`${dev.name} is powered off`}>
      <p className="mb-2">{isIosDevice(dev) ? 'The console shows nothing' : 'The screen is dark'} while the device is off, and all its links are down.</p>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="ok"
          onClick={() => {
            mutate((t) => powerOn(t, t.devices[dev.id]));
          }}
        >
          <Power size={14} /> Power on
        </Button>
        <Button size="sm" onClick={onPhysical}>
          Open Physical view
        </Button>
      </div>
    </Callout>
  );
}

function Header({ dev, onClose, compact, headerProps, actions }: { dev: Device; onClose?: () => void; compact?: boolean; headerProps?: HTMLAttributes<HTMLDivElement>; actions?: ReactNode }) {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  const removeDevice = useSim((s) => s.removeDevice);
  const duplicateDevice = useSim((s) => s.duplicateDevice);
  const renameDevice = useSim((s) => s.renameDevice);
  const mission = useSim((s) => s.mission);
  const toast = useApp((s) => s.toast);
  const [name, setName] = useState(dev.name);
  useEffect(() => setName(dev.name), [dev.name, dev.id]);
  const rename = () => {
    const err = renameDevice(dev.id, name);
    if (err) toast(err, 'error');
    setName(useSim.getState().topo.devices[dev.id]?.name ?? name.trim());
  };
  return (
    <div {...headerProps} className={cx('flex items-center gap-2 border-b border-line px-3 py-2', headerProps?.className)}>
      <DeviceIcon {...iconOf(dev)} size={compact ? 28 : 34} pic={dev.icon && topo.pics?.[dev.icon]} />
      <div className="min-w-0 flex-1">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className="w-full rounded border border-transparent bg-transparent px-1 font-semibold outline-none hover:border-line focus:border-accent"
          aria-label="Device name"
          title={isIosDevice(dev) ? 'Display name. On IOS devices the "hostname" command also changes it.' : 'Rename device'}
        />
        <div className="truncate px-1 text-xs text-muted">
          {template(dev.type).label} · {dev.model}
        </div>
      </div>
      {!mission?.id?.startsWith('exam') && (
        <>
          <Button size="sm" variant="ghost" onClick={() => duplicateDevice(dev.id)} title="Duplicate device">
            <Copy size={14} />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => removeDevice(dev.id)} title="Delete device (Del)">
            <Trash2 size={14} className="text-bad" />
          </Button>
        </>
      )}
      {actions}
      {onClose && (
        <Button size="sm" variant="ghost" onClick={onClose} title="Close">
          <X size={16} />
        </Button>
      )}
    </div>
  );
}

function ConfigTab({ dev }: { dev: Device }) {
  if (isIosDevice(dev)) return <IosGui key={dev.id} dev={dev} />;
  if (isHostType(dev.type))
    return (
      <div className="space-y-4">
        {pdClass(dev) && <PoePower dev={dev} />}
        <HostConfig key={dev.id} dev={dev} />
      </div>
    );
  if (dev.type === 'wrouter') return <RouterPage key={dev.id} dev={dev} />;
  if (dev.type === 'wlc') return <WlcPage key={dev.id} dev={dev} />;
  if (dev.type === 'ap') return <ApConfig key={dev.id} dev={dev} />;
  if (dev.type === 'cloud') return <CloudConfig key={dev.id} dev={dev} />;
  if (dev.type === 'internet') return <InternetConfig key={dev.id} dev={dev} />;
  return <p className="text-sm text-muted">This device has no configurable settings.</p>;
}

/** what a browser shows when a router asks for a login (HTTP 401) */
function AuthLogin({ host, again, onLogin }: { host: string; again: boolean; onLogin: (user: string, pw: string) => void }) {
  const [f, setF] = useState({ user: '', pw: '' });
  return (
    <form className="mx-auto mt-8 w-72 space-y-3 rounded-md border border-line bg-panel p-4 text-sm text-fg" onSubmit={(e) => (e.preventDefault(), onLogin(f.user, f.pw))}>
      <h2 className="font-semibold">Sign in</h2>
      <p className="text-xs text-muted">{host} asks for a user name and a password.</p>
      <Field label="User name">
        <Input value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} autoFocus />
      </Field>
      <Field label="Password">
        <Input type="password" value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} />
      </Field>
      {again && <p className="text-xs text-bad">The device did not accept this login. With &quot;ip http authentication enable&quot; the password is the enable password; with &quot;local&quot; the user needs privilege 15.</p>}
      <Button type="submit" variant="primary" size="sm">
        Sign in
      </Button>
    </form>
  );
}

function PageLogin({ dev, onOk }: { dev: Device; onOk: () => void }) {
  const [f, setF] = useState({ user: '', pw: '' });
  const [bad, setBad] = useState(false);
  const want = dev.wlc ? dev.wlc.admin : dev.ctl ? dev.ctl.admin : { user: 'admin', pw: dev.wrouter?.adminPw ?? 'admin' };
  const first = want.pw === (dev.wlc || dev.ctl ? 'Cisco123' : 'admin');
  return (
    <form
      className="mx-auto mt-8 w-72 space-y-3 rounded-md border border-line bg-panel p-4 text-sm text-fg"
      onSubmit={(e) => {
        e.preventDefault();
        if (f.user === want.user && f.pw === want.pw) onOk();
        else setBad(true);
      }}
    >
      <h2 className="font-semibold">Sign in to {dev.name}</h2>
      <Field label="User name">
        <Input value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} autoFocus />
      </Field>
      <Field label="Password">
        <Input type="password" value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} />
      </Field>
      {bad && <p className="text-xs text-bad">Wrong user name or password.</p>}
      {first && <p className="text-xs text-muted">Factory login: {want.user} / {want.pw}</p>}
      <Button type="submit" variant="primary" size="sm">
        Sign in
      </Button>
    </form>
  );
}

function Browser({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const setSim = useSim((s) => s.setSim);
  const touch = useSim((s) => s.touch);
  const [url, setUrl] = useState('http://');
  const [res, setRes] = useState<{ ok: boolean; body?: string; reason?: string; router?: string; auth?: boolean } | null>(null);
  const [login, setLogin] = useState<string | null>(null); // the device whose settings page is open
  const [creds, setCreds] = useState<{ host: string; user: string; pw: string } | null>(null); // login of a router page
  const hostOf = (u: string) => u.replace(/^https?:\/\//i, '').replace(/^[^/@]*@/, '').split('/')[0].toLowerCase();
  const load = (u: string, c = creds) => {
    const known = c && c.host === hostOf(u) && !u.includes('@');
    return httpGet(topo, dev.id, known ? u.replace(/^(https?:\/\/)?/i, (m) => `${m}${encodeURIComponent(c.user)}:${encodeURIComponent(c.pw)}@`) : u);
  };
  const go = (u = url, c = creds) => {
    const r = load(u, c);
    setUrl(u);
    setRes(r);
    setLogin(null);
    setSim({ title: `Web page ${u} for ${dev.name}`, steps: r.steps, ok: r.ok, note: r.ok ? 'The page is loaded.' : r.reason, test: { type: 'http', from: dev.id, to: u } });
    touch();
  };
  const page = res?.ok && res.router ? topo.devices[res.router] : undefined;
  const check = () => {
    const r = httpGet(topo, dev.id, url);
    if (!r.ok) setRes(r);
  };
  return (
    <div className="flex h-full min-h-[300px] flex-col gap-2">
      <div className="flex gap-2">
        <Globe size={18} className="mt-1.5 text-muted" />
        <Input value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} placeholder="http://192.168.1.10 or http://www.example.com" />
        <Button variant="primary" onClick={() => go()}>
          Go
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-line bg-white">
        {!res && <div className="p-4 text-sm text-gray-500">Enter a URL. Names are resolved with the PC's DNS server; the request is a simulated TCP connection to port 80/443.</div>}
        {page && login !== page.id && <PageLogin key={page.id} dev={page} onOk={() => setLogin(page.id)} />}
        {page && login === page.id && (
          <div className="h-full overflow-auto bg-panel p-3 text-fg" data-testid="settings-page">
            <h2 className="mb-2 font-semibold">
              {page.name} <span className="text-xs font-normal text-muted">{page.model}</span>
            </h2>
            {/* the page itself comes over the network: a wrong setting can cut the PC off */}
            {page.ctl ? <ControllerPage key={page.id} dev={page} onSaved={check} /> : page.wlc ? <WlcPage key={page.id} dev={page} onSaved={check} /> : <RouterPage key={page.id} dev={page} onSaved={check} />}
          </div>
        )}
        {res?.ok && res.auth && <AuthLogin key={url} host={hostOf(url)} again={creds?.host === hostOf(url)} onLogin={(user, pw) => { const c = { host: hostOf(url), user, pw }; setCreds(c); go(url, c); }} />}
        {res && res.ok && !page && !res.auth && (
          <iframe
            title="page"
            // no scripts: "allow-same-origin" only lets this window see clicks on links
            sandbox="allow-same-origin"
            srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{font-family:system-ui,sans-serif;padding:8px}img{max-width:100%}</style>${(res.body ?? '').replace(/<meta\b/gi, '&lt;meta')}`}
            className="h-full w-full"
            onLoad={(e) => {
              const doc = e.currentTarget.contentDocument;
              doc?.addEventListener('submit', (ev) => ev.preventDefault());
              doc?.addEventListener('click', (ev) => {
                const a = (ev.target as Element | null)?.closest?.('a[href], area[href]');
                if (!a) return;
                ev.preventDefault();
                const h = a.getAttribute('href') ?? '';
                if (/^https?:\/\//i.test(h)) go(h);
                else if (h && !/^[a-z]+:|^#/i.test(h)) go(`${/^https?:\/\//i.exec(url)?.[0] ?? 'http://'}${hostOf(url)}/${h.replace(/^\.?\//, '')}`);
              });
            }}
          />
        )}
        {res && !res.ok && (
          <div className="p-6 text-gray-800">
            <h2 className="mb-2 text-lg font-semibold">This site can't be reached</h2>
            <p className="text-sm">{res.reason}</p>
          </div>
        )}
      </div>
    </div>
  );
}

const SHOW_IOS = [
  'show ip interface brief',
  'show running-config',
  'show ip route',
  'show interfaces status',
  'show vlan brief',
  'show interfaces trunk',
  'show mac address-table',
  'show arp',
  'show spanning-tree',
  'show etherchannel summary',
  'show ip ospf neighbor',
  'show ip protocols',
  'show ip eigrp neighbors',
  'show ip bgp summary',
  'show ipv6 interface brief',
  'show ipv6 route',
  'show interfaces tunnel0',
  'show crypto isakmp sa',
  'show crypto ipsec sa',
  'show cdp neighbors',
  'show access-lists',
  'show ip nat translations',
  'show ip dhcp binding',
  'show port-security',
  'show standby brief',
  'show vrrp brief',
  'show interfaces counters errors',
  'show power inline',
  'show vtp status',
  'show storm-control',
  'show aaa servers',
  'show startup-config',
  'show version',
];

const HOST_INFO = {
  windows: ['ipconfig /all', 'arp -a', 'route print', 'netstat -an'],
  linux: ['ip addr', 'ip route', 'ip neigh', 'ethtool eth0'],
  macos: ['ifconfig', 'netstat -rn', 'arp -a', 'scutil --dns'],
};

/** own picture instead of the icon, and the device as a template */
function OwnLook({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  const snapshot = useSim((s) => s.snapshot);
  const exam = useSim((s) => s.mission?.kind === 'exam');
  const toast = useApp((s) => s.toast);
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  const templates = useTemplates((s) => s.list);
  if (exam || dev.remote) return null;
  const pick = async (f: File) => {
    try {
      const p = await readPicture(f, 128, true);
      snapshot();
      mutate((t) => void (t.devices[dev.id].icon = addPic(t, p.data)));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const keep = () => {
    const n = name!.trim().slice(0, 30);
    if (!n) return;
    if (templates.some((x) => x.name === n) && !confirm(`Replace the template "${n}"?`)) return;
    saveTemplate(topo, dev, n);
    setName(null);
    toast(`Template "${n}" saved: you find it below the devices, in "My templates".`, 'ok');
  };
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Icon and template</h4>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => file.current?.click()} title="Show an own picture on the canvas">
          <ImageIcon size={14} /> Own icon…
        </Button>
        {dev.icon && (
          <Button size="sm" onClick={() => (snapshot(), mutate((t) => void delete t.devices[dev.id].icon))}>
            Normal icon
          </Button>
        )}
        {name === null ? (
          <Button size="sm" onClick={() => setName(dev.name)} title="Save this device with its modules and configuration, to place it again in any network">
            <Bookmark size={14} /> Save as template
          </Button>
        ) : (
          <span className="flex gap-1">
            <Input value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && keep()} aria-label="Name of the template" className="!w-40" />
            <Button size="sm" variant="primary" onClick={keep} disabled={!name.trim()}>
              Save
            </Button>
          </span>
        )}
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          aria-label="Icon file"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void pick(f);
          }}
        />
      </div>
    </section>
  );
}

function Info({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const version = useSim((s) => s.version);
  const [cmd, setCmd] = useState(isIosDevice(dev) ? 'show ip interface brief' : HOST_INFO[dev.host?.os ?? 'windows'][0]);
  const st = getState(topo);
  let output = '';
  if (isIosDevice(dev) || isHostType(dev.type)) {
    const s = new Session(topo, dev.id);
    s.mode = 'priv';
    const r = s.isPc ? s.input(cmd) : (() => {
      const out: string[] = [];
      s.execute(cmd, out);
      return { text: out.join('\n') };
    })();
    output = r.text;
  }
  void version;
  void getSession;
  return (
    <div className="space-y-3 text-sm">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1">Interface</th>
            <th>Status</th>
            <th>IP</th>
            <th>Connected to</th>
          </tr>
        </thead>
        <tbody>
          {dev.interfaces.map((i) => {
            const s = st.up.get(key(dev.id, i.name));
            const link = st.links.find((l) => (l.a.device === dev.id && l.a.iface === i.name) || (l.b.device === dev.id && l.b.iface === i.name));
            const peer = link ? (link.a.device === dev.id ? link.b : link.a) : null;
            if (!link && i.kind === 'eth' && dev.interfaces.length > 8 && !i.ip) return null;
            return (
              <tr key={i.name} className="border-t border-line">
                <td className="py-0.5 font-mono">{shortIfName(i.name)}</td>
                <td>{s?.err ? <Badge tone="bad">err-disabled</Badge> : s?.proto ? <Badge tone="ok">up</Badge> : s?.admin === false ? <Badge>admin down</Badge> : <Badge tone="bad">down</Badge>}</td>
                <td className="font-mono">{i.ip ? `${i.ip} ${i.mask}` : i.switchport ? (i.swMode === 'trunk' ? 'trunk' : `vlan ${i.accessVlan ?? 1}`) : ''}</td>
                <td>{peer ? `${topo.devices[peer.device]?.name} ${shortIfName(peer.iface)}` : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {dev.type === 'switch' && <p className="text-xs text-muted">Unused switch ports without a cable are hidden.</p>}
      {(isIosDevice(dev) || isHostType(dev.type)) && (
        <div>
          <Select value={cmd} onChange={(e) => setCmd(e.target.value)} className="mb-2 w-full font-mono" aria-label="Command to show">
            {(isIosDevice(dev) ? SHOW_IOS : HOST_INFO[dev.host?.os ?? 'windows']).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
          <pre tabIndex={0} className="max-h-[420px] overflow-auto rounded-md bg-term p-3 font-mono text-xs leading-snug text-termfg">{output || '(no output)'}</pre>
        </div>
      )}
      <OwnLook dev={dev} />
      {st.warnings.length > 0 && (
        <Callout tone="warn" title="Simulator warnings">
          <ul>
            {st.warnings.slice(0, 8).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Callout>
      )}
    </div>
  );
}
