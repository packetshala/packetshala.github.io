// Tools above the canvas: arrange and group, find a device, print, share by link.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useReactFlow, type Node } from '@xyflow/react';
import { AlignHorizontalSpaceAround, AlignVerticalSpaceAround, Copy, Grid3x3, Group, LayoutGrid, Magnet, Printer, Search, Share2, Camera } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { usePref } from '../../lib/prefs';
import { arrange, type Arrange } from '../../lib/arrange';
import { clusterOf, makeCluster } from '../../engine/clusters';
import { shortIfName } from '../../engine/devices';
import { canvasPicture, saveBlob } from '../../lib/picture';
import { printHtml, printPage } from '../../lib/printing';
import { shareLink } from '../../lib/share';
import type { Topology } from '../../engine/types';
import { DeviceIcon } from '../DeviceIcon';
import { Button, Callout, Input, Modal, Toggle, cx } from '../ui';

export interface MenuItem {
  label: string;
  icon: ReactNode;
  run: () => void;
  on?: boolean;
  off?: boolean;
}
/** a button with a small menu under it */
export function ToolMenu({ label, title, icon, items, active }: { label: string; title: string; icon: ReactNode; items: MenuItem[]; active?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as globalThis.Node | null) && setOpen(false)}>
      <Button size="sm" variant={active ? 'primary' : 'default'} onClick={() => setOpen(!open)} title={title} aria-expanded={open} aria-label={label} className="h-full">
        {icon} <span className="max-lg:hidden">{label}</span>
      </Button>
      {open && (
        <div className="absolute top-full left-0 z-20 mt-1 w-56 rounded-md border border-line bg-panel p-1 shadow-lg">
          {items.map((d) => (
            <button
              key={d.label}
              disabled={d.off}
              aria-pressed={d.on}
              className={cx('flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-panel2 disabled:opacity-40', d.on && 'text-accent')}
              onClick={() => {
                setOpen(false);
                d.run();
              }}
            >
              {d.icon} {d.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ArrangeMenu() {
  const rf = useReactFlow();
  const toast = useApp((s) => s.toast);
  const exam = useSim((s) => s.mission?.kind === 'exam');
  const [guides, setGuides] = usePref('canvas.guides', true);
  const picked = () => rf.getNodes().filter((n) => n.selected && n.type === 'device');
  const run = (how: Arrange) => () => {
    const l = picked();
    const to = arrange(how, l.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y, w: n.measured?.width ?? 60 })));
    if (!to.length) return toast('Select two or more devices first: hold Shift and draw a box around them.', 'info');
    const s = useSim.getState();
    s.snapshot();
    s.mutate((t) => to.forEach((p) => Object.assign(t.devices[p.id], { x: p.x, y: p.y })));
  };
  const group = () => {
    const ids = picked().map((n) => n.id);
    const s = useSim.getState();
    const free = ids.filter((i) => !clusterOf(s.topo, i) && !s.topo.devices[i]?.remote);
    if (free.length < 2) return toast(ids.length > free.length ? 'These devices are in a cluster already.' : 'Select two or more devices first: hold Shift and draw a box around them.', 'info');
    s.snapshot();
    s.select(null);
    s.mutate((t) => {
      const c = makeCluster(t, free);
      if (c) toast(`${c.name} made from ${c.ids.length} devices. Double-click the cloud to open it.`, 'ok');
    });
  };
  return (
    <ToolMenu
      label="Arrange"
      title="Put devices in line, or group them into a cluster"
      icon={<LayoutGrid size={13} />}
      items={[
        { label: 'Group into a cluster', icon: <Group size={14} />, run: group, off: exam },
        { label: 'In a row', icon: <AlignHorizontalSpaceAround size={14} />, run: run('row') },
        { label: 'In a column', icon: <AlignVerticalSpaceAround size={14} />, run: run('column') },
        { label: 'In a grid', icon: <Grid3x3 size={14} />, run: run('grid') },
        { label: `Guides while dragging: ${guides ? 'on' : 'off'}`, icon: <Magnet size={14} />, run: () => (setGuides(!guides), window.dispatchEvent(new Event('packetshala-guides'))), on: guides },
      ]}
    />
  );
}

/** picture of the whole network, drawn without selection marks */
function usePicture() {
  const rf = useReactFlow();
  const set = useSim((s) => s.set);
  return async (): Promise<Blob> => {
    set({ selected: null, selectedLink: null, clean: true });
    rf.setNodes((ns: Node[]) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)));
    await new Promise((r) => setTimeout(r, 120));
    try {
      return await canvasPicture(rf.getNodes());
    } finally {
      set({ clean: false });
    }
  };
}
const asDataUrl = (b: Blob) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => no(r.error);
    r.readAsDataURL(b);
  });

export function PictureMenu() {
  const toast = useApp((s) => s.toast);
  const name = useSim((s) => s.projectName);
  const picture = usePicture();
  const [ask, setAsk] = useState(false);
  const [parts, setParts] = useState({ picture: true, tables: true, configs: false });
  const save = async () => {
    try {
      const file = `${(name || 'network').replace(/[^\w.-]+/g, '_')}.png`;
      saveBlob(file, await picture());
      toast(`Picture saved: ${file}`, 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const print = async () => {
    setAsk(false);
    try {
      const pic = parts.picture ? await asDataUrl(await picture()) : undefined;
      await printPage(printHtml(useSim.getState().topo, name || 'Network', { picture: pic, tables: parts.tables, configs: parts.configs }));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <>
      <ToolMenu
        label="Picture"
        title="Save the network as a picture, or print it"
        icon={<Camera size={13} />}
        items={[
          { label: 'Save as PNG picture', icon: <Camera size={14} />, run: save },
          { label: 'Print…', icon: <Printer size={14} />, run: () => setAsk(true) },
        ]}
      />
      <Modal open={ask} onClose={() => setAsk(false)} title="Print the network">
        <div className="space-y-2">
          <Toggle checked={parts.picture} onChange={(v) => setParts({ ...parts, picture: v })} label="Picture of the network" />
          <Toggle checked={parts.tables} onChange={(v) => setParts({ ...parts, tables: v })} label="Tables: IP addresses and cables" />
          <Toggle checked={parts.configs} onChange={(v) => setParts({ ...parts, configs: v })} label="Running configuration of every router, switch and firewall" />
        </div>
        <p className="mt-2 text-xs text-muted">For a PDF choose "Save as PDF" as the printer.</p>
        <div className="mt-3 flex justify-end gap-2">
          <Button onClick={() => setAsk(false)}>Cancel</Button>
          <Button variant="primary" disabled={!parts.picture && !parts.tables && !parts.configs} onClick={print}>
            <Printer size={14} /> Print
          </Button>
        </div>
      </Modal>
    </>
  );
}

export interface Hit {
  id: string;
  name: string;
  what: string;
}
/** devices whose name, address, MAC, VLAN interface or Wi-Fi name fits */
export function findDevices(t: Topology, q: string): Hit[] {
  const w = q.trim().toLowerCase();
  if (!w) return [];
  const rank = (d: { name: string }) => (d.name.toLowerCase().startsWith(w) ? 0 : d.name.toLowerCase().includes(w) ? 1 : 2);
  return Object.values(t.devices)
    .flatMap((d) => {
      if (rank(d) < 2) return [{ d, what: d.interfaces.find((i) => i.ip)?.ip ?? '' }];
      const i = d.interfaces.find((x) => x.ip?.includes(w) || x.mac.toLowerCase().includes(w) || x.ipv6?.some((a) => a.toLowerCase().includes(w)));
      if (i) return [{ d, what: `${shortIfName(i.name)} ${i.ip?.includes(w) ? i.ip : i.mac.includes(w) ? i.mac : (i.ipv6?.find((a) => a.toLowerCase().includes(w)) ?? '')}` }];
      const s = d.ssids?.find((x) => x.ssid.toLowerCase().includes(w));
      return s ? [{ d, what: `SSID ${s.ssid}` }] : [];
    })
    .sort((a, b) => rank(a.d) - rank(b.d) || a.d.name.localeCompare(b.d.name, undefined, { numeric: true }))
    .map(({ d, what }) => ({ id: d.id, name: d.name, what }));
}

export function FindDevice() {
  const rf = useReactFlow();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const topo = useSim((s) => s.topo);
  const version = useSim((s) => s.version);
  const box = useRef<HTMLInputElement>(null);
  const hits = useMemo(
    () => (open ? findDevices(topo, q).slice(0, 12) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, topo, version, q],
  );
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f' || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      setOpen(true);
      setTimeout(() => box.current?.select(), 0);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  const go = (h: Hit | undefined) => {
    if (!h) return;
    const s = useSim.getState();
    const c = clusterOf(s.topo, h.id);
    if (c && !c.open) s.mutate(() => void (c.open = true));
    const d = s.topo.devices[h.id];
    void rf.setCenter(d.x + 40, d.y + 40, { zoom: Math.max(1, rf.getZoom()), duration: 250 });
    // marked, but its window stays closed
    setTimeout(() => rf.setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === h.id }))), 60);
    setOpen(false);
  };
  return (
    <div className="relative">
      <Button size="sm" variant={open ? 'primary' : 'default'} onClick={() => (setOpen(!open), setTimeout(() => box.current?.focus(), 0))} title="Find a device by name, IP or MAC address (Ctrl+F)" aria-label="Find a device" className="h-full">
        <Search size={13} />
      </Button>
      {open && (
        <div className="absolute top-full left-0 z-20 mt-1 w-64 rounded-md border border-line bg-panel p-1.5 shadow-lg max-md:-left-24" data-testid="find-device">
          <Input
            ref={box}
            value={q}
            placeholder="Name, IP or MAC address"
            aria-label="Find a device by name, IP or MAC address"
            onChange={(e) => (setQ(e.target.value), setAt(0))}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') setOpen(false);
              else if (e.key === 'Enter') go(hits[at]);
              else if (e.key === 'ArrowDown') (e.preventDefault(), setAt(Math.min(at + 1, hits.length - 1)));
              else if (e.key === 'ArrowUp') (e.preventDefault(), setAt(Math.max(0, at - 1)));
            }}
          />
          {q.trim() && !hits.length && <p className="px-1 pt-1.5 text-xs text-muted">No device with "{q.trim()}".</p>}
          <ul className="mt-1 max-h-64 overflow-auto">
            {hits.map((h, k) => (
              <li key={h.id}>
                <button className={cx('flex w-full cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-left text-sm', k === at ? 'bg-accent/15' : 'hover:bg-panel2')} onClick={() => go(h)}>
                  <DeviceIcon type={topo.devices[h.id]?.type ?? 'pc'} size={20} />
                  <span className="truncate font-medium">{h.name}</span>
                  <span className="ml-auto truncate font-mono text-[11px] text-muted">{h.what}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function ShareButton() {
  const topo = useSim((s) => s.topo);
  const name = useSim((s) => s.projectName);
  const toast = useApp((s) => s.toast);
  const [open, setOpen] = useState(false);
  const [pics, setPics] = useState(false);
  const [url, setUrl] = useState('');
  const hasPics = !!topo.pics && Object.keys(topo.pics).length > 0;
  useEffect(() => {
    if (!open) return;
    let on = true;
    setUrl('');
    shareLink(topo, name, pics)
      .then((u) => on && setUrl(u))
      .catch((e) => toast((e as Error).message, 'error'));
    return () => void (on = false);
  }, [open, pics, topo, name, toast]);
  const long = url.length > 8000;
  return (
    <>
      <Button size="sm" disabled={!Object.keys(topo.devices).length} onClick={() => setOpen(true)} title="Share this network as a link">
        <Share2 size={14} /> <span className="max-md:hidden">Share</span>
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Share this network as a link">
        <div className="space-y-3 text-sm">
          <p>Whoever opens the link gets an own copy of this network in the browser. Your network does not change.</p>
          <Input readOnly value={url || 'Making the link…'} onFocus={(e) => e.target.select()} aria-label="Link" />
          {hasPics && <Toggle checked={pics} onChange={setPics} label="With pictures and own icons (makes the link much longer)" />}
          <Callout tone="info">The whole network is inside the link, also its passwords and keys. Nothing is saved on a server.</Callout>
          {long && <Callout tone="warn">This link has {url.length.toLocaleString('en')} characters. Some chat programs cut long links. For a big network send the file (Export) instead.</Callout>}
          <div className="flex justify-end gap-2">
            <Button onClick={() => setOpen(false)}>Close</Button>
            <Button
              variant="primary"
              disabled={!url}
              onClick={() =>
                navigator.clipboard
                  .writeText(url)
                  .then(() => toast('Link copied', 'ok'))
                  .catch(() => toast('The link could not be copied: select it and press Ctrl+C.', 'error'))
              }
            >
              <Copy size={14} /> Copy link
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
