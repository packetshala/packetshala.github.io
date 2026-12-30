// The physical view: a world map with cities, their buildings, rooms and racks. Drag things around,
// double-click to go inside. With "Distances count" the cables get the length of their real way.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as Ptr } from 'react';
import { Building2, ChevronRight, DoorOpen, Globe2, Image as ImageIcon, MapPinned, Pencil, Plus, Server, Trash2, Workflow } from 'lucide-react';
import { useApp, useLocked, useSim } from '../../lib/store';
import { addPic, readPicture } from '../../lib/pics';
import { getState } from '../../engine/compute';
import { key } from '../../engine/l2';
import { isConsoleCable } from '../../engine/cables';
import { addPlace, cableMetres, canGoInto, chain, furnish, insideOf, nice, placeOf, providerLine, putDevice, RACK_U, removePlace, setCount, shownIn, SIZE, unitsOf, WORLD } from '../../engine/places';
import { DEVICE_TEMPLATES } from '../../engine/devices';
import type { Device, DeviceType, Place, PlaceKind, Topology } from '../../engine/types';
import { DeviceIcon } from '../DeviceIcon';
import { panelOf } from '../device/PhysicalView';
import { CABLES } from './Canvas';
import { Button, Field, Input, Select, Toggle, cx } from '../ui';

const ICON: Record<PlaceKind, typeof Globe2> = { city: MapPinned, building: Building2, room: DoorOpen, rack: Server };
const FILL: Record<PlaceKind, string> = { city: '#3a9e4f', building: '#2f7fd6', room: '#b0752a', rack: '#5b6573' };

type Item = { kind: 'place' | 'device'; id: string };

/** the tool that is chosen on the left: a device to place, or a cable. true = the click was for the tool */
function useTools(place: Place | undefined, onConnect: (a: string, b: string) => void) {
  const set = useSim((s) => s.set);
  const toast = useApp((s) => s.toast);
  return {
    ground: (x?: number, y?: number): boolean => {
      const s = useSim.getState();
      const pl = s.placing;
      if (!pl) return false;
      if (!DEVICE_TEMPLATES.some((x) => x.type === pl.type)) return toast('Notes and drawings belong to the logical view.', 'info'), true;
      if (!place) return toast('Go into a city first.', 'info'), true;
      const all = Object.values(s.topo.devices);
      const id = s.addDevice(pl.type as DeviceType, 80 + (all.length % 8) * 110, Math.max(0, ...all.map((d) => d.y + 110)), pl.tpl, pl.model);
      if (id) {
        let err: string | undefined;
        s.mutate((t) => {
          furnish(t);
          err = putDevice(t, id, place.id, x, y);
        });
        if (err) toast(err, 'error');
        set({ selected: null });
      }
      if (!pl.sticky) set({ placing: null });
      return true;
    },
    device: (id: string): boolean => {
      const c = useSim.getState().pendingConnect;
      if (!c) return false;
      if (!c.a) set({ pendingConnect: { a: id, b: '', sticky: c.sticky } });
      else if (c.a !== id) {
        set({ pendingConnect: c.sticky ? { a: '', b: '', sticky: true } : null });
        onConnect(c.a, id);
      }
      return true;
    },
  };
}
type Tools = ReturnType<typeof useTools>;

export function PlacesView({ onClose, onConnect }: { onClose: () => void; onConnect: (a: string, b: string) => void }) {
  const topo = useSim((s) => s.topo);
  useSim((s) => s.version);
  const mutate = useSim((s) => s.mutate);
  const select = useSim((s) => s.select);
  const selectLink = useSim((s) => s.selectLink);
  const mission = useSim((s) => !!s.mission);
  const locked = useLocked('devices');
  const toast = useApp((s) => s.toast);
  const [here, setHere] = useState<string | undefined>();
  const [sel, setSel] = useState<Item | null>(null);
  // the first look: go to the building, that is where most devices are
  useEffect(() => {
    if (!topo.phys || Object.keys(topo.devices).some((d) => !topo.phys!.at[d])) mutate((t) => void furnish(t));
  }, [topo, topo.devices, topo.phys, mutate]);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current || !topo.phys) return;
    first.current = false;
    setHere(topo.phys.places.find((p) => p.kind === 'building')?.id);
  }, [topo.phys]);
  const tools = useTools(placeOf(topo, here), onConnect);
  if (!topo.phys) return null;
  const place = placeOf(topo, here);
  const path = chain(topo, here);
  const add = (kind: PlaceKind) =>
    mutate((t) => {
      const r = addPlace(t, kind, here);
      if (typeof r === 'string') toast(r, 'error');
      else setSel({ kind: 'place', id: r.id });
    });
  const go = (id?: string) => (setHere(id), setSel(null));
  return (
    <div className="absolute inset-0 z-[6] flex flex-col bg-bg" data-testid="places">
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-panel px-2 py-1.5 text-sm">
        <Button size="sm" onClick={onClose} title="Back to the logical view">
          <Workflow size={13} /> Logical
        </Button>
        <nav className="flex flex-wrap items-center gap-0.5 px-1" aria-label="Where you are">
          <button className={cx('cursor-pointer rounded px-1.5 py-0.5 hover:bg-panel2', !here && 'font-semibold')} onClick={() => go()}>
            <Globe2 size={13} className="mr-1 inline" />
            World
          </button>
          {path.map((p) => (
            <span key={p.id} className="flex items-center gap-0.5">
              <ChevronRight size={13} className="text-muted" />
              <button className={cx('cursor-pointer rounded px-1.5 py-0.5 hover:bg-panel2', p.id === here && 'font-semibold')} onClick={() => go(p.id)}>
                {p.name}
              </button>
            </span>
          ))}
        </nav>
        {!locked &&
          insideOf(place).map((k) => (
            <Button key={k} size="sm" onClick={() => add(k)}>
              <Plus size={13} /> {SIZE[k].name}
            </Button>
          ))}
        <span className="ml-auto flex items-center gap-2">
          {!mission && <Toggle checked={!!topo.phys.count} onChange={(v) => mutate((t) => setCount(t, v))} label="Distances count" />}
        </span>
      </div>
      <div className="relative min-h-0 flex-1">
        {place?.kind === 'rack' ? <Rack tools={tools} topo={topo} rack={place} sel={sel} setSel={setSel} locked={locked} onOpen={(d) => select(d)} /> : <Map tools={tools} topo={topo} place={place} sel={sel} setSel={setSel} go={go} locked={locked} onOpen={(d) => select(d)} onLink={(l) => selectLink(l)} />}
        {(sel || place) && <Details key={`${sel?.kind}${sel?.id ?? here}`} topo={topo} item={sel ?? { kind: 'place', id: here! }} inside={!sel} locked={locked} go={go} done={() => setSel(null)} />}
      </div>
    </div>
  );
}

function Details({ topo, item, inside, locked, go, done }: { topo: Topology; item: Item; inside: boolean; locked: boolean; go: (id?: string) => void; done: () => void }) {
  const mutate = useSim((s) => s.mutate);
  const toast = useApp((s) => s.toast);
  const file = useRef<HTMLInputElement>(null);
  const p = item.kind === 'place' ? placeOf(topo, item.id) : undefined;
  const d = item.kind === 'device' ? topo.devices[item.id] : undefined;
  const [name, setName] = useState(p?.name ?? '');
  if (!p && !d) return null;
  const change = (f: (q: Place) => void) => mutate((t) => f(placeOf(t, p!.id)!));
  const targets = topo.phys!.places.filter((q) => (p ? canGoInto(topo, p, q) && q.id !== p.parent : true));
  const label = (q: Place) => chain(topo, q.id).map((x) => x.name).join(' / ');
  return (
    <div className="absolute right-2 bottom-2 w-60 space-y-2 rounded-md border border-line bg-panel/95 p-2.5 text-xs shadow">
      {d && (
        <>
          <div className="font-semibold">{d.name}</div>
          <Field label="Stands in">
            <Select
              className="w-full"
              value={topo.phys!.at[d.id]?.place}
              disabled={locked}
              onChange={(e) => {
                let err: string | undefined;
                mutate((t) => (err = putDevice(t, d.id, e.target.value)));
                if (err) toast(err, 'error');
              }}
            >
              {targets.map((q) => (
                <option key={q.id} value={q.id}>
                  {label(q)}
                </option>
              ))}
            </Select>
          </Field>
        </>
      )}
      {p && (
        <>
          <div className="flex items-center gap-1 font-semibold">
            <Pencil size={12} /> {SIZE[p.kind].name}
          </div>
          <Input value={name} disabled={locked} aria-label="Name of the place" onChange={(e) => (setName(e.target.value), e.target.value.trim() && change((q) => void (q.name = e.target.value.trim().slice(0, 40))))} />
          {p.kind !== 'rack' && (
            <div className="grid grid-cols-2 gap-2">
              {(['w', 'h'] as const).map((k) => (
                <Field key={k} label={k === 'w' ? 'Width (m)' : 'Depth (m)'}>
                  <Input type="number" min={2} value={Math.round(p[k])} disabled={locked} onChange={(e) => Number(e.target.value) >= 2 && change((q) => void (q[k] = Math.min(Number(e.target.value), p.kind === 'city' ? 100_000 : 2000)))} />
                </Field>
              ))}
            </div>
          )}
          {!inside && targets.length > 0 && (
            <Field label="Move to">
              <Select className="w-full" value="" disabled={locked} onChange={(e) => (change((q) => Object.assign(q, { parent: e.target.value, x: 1, y: 1 })), done())}>
                <option value="">...</option>
                {targets.map((q) => (
                  <option key={q.id} value={q.id}>
                    {label(q)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="flex flex-wrap gap-1">
            {!inside && (
              <Button size="sm" variant="primary" onClick={() => go(p.id)}>
                Go inside
              </Button>
            )}
            {p.kind !== 'rack' && (
              <Button size="sm" disabled={locked} onClick={() => file.current?.click()} title="A map or a floor plan as background">
                <ImageIcon size={13} /> {p.pic ? 'Other picture' : 'Map picture'}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={locked}
              aria-label="Delete the place"
              onClick={() => {
                if (!confirm(`Delete ${p.name}? Its devices stay: they move one level up.`)) return;
                let err: string | undefined;
                const up = p.parent;
                mutate((t) => (err = removePlace(t, p.id)));
                if (err) return toast(err, 'error');
                if (inside) go(up);
                else done();
              }}
            >
              <Trash2 size={13} />
            </Button>
          </div>
          <input
            ref={file}
            type="file"
            accept="image/*"
            hidden
            aria-label="Map picture file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const r = await readPicture(f, 1600);
                mutate((t) => void (placeOf(t, p.id)!.pic = addPic(t, r.data)));
              } catch (x) {
                toast((x as Error).message, 'error');
              }
            }}
          />
        </>
      )}
    </div>
  );
}

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [s, setS] = useState({ w: 800, h: 500 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const f = () => setS({ w: Math.max(100, el.clientWidth), h: Math.max(100, el.clientHeight) });
    f();
    const o = new ResizeObserver(f);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, s] as const;
}

function Map({ tools, topo, place, sel, setSel, go, locked, onOpen, onLink }: { tools: Tools; topo: Topology; place?: Place; sel: Item | null; setSel: (i: Item | null) => void; go: (id?: string) => void; locked: boolean; onOpen: (id: string) => void; onLink: (id: string) => void }) {
  const mutate = useSim((s) => s.mutate);
  const [box, size] = useSize();
  const [drag, setDrag] = useState<{ item: Item; dx: number; dy: number; x: number; y: number; moved: boolean } | null>(null);
  const W = place?.w ?? WORLD.w;
  const H = place?.h ?? WORLD.h;
  const pad = 26;
  const k = Math.min((size.w - 2 * pad) / W, (size.h - 2 * pad) / H); // pixels per metre
  const ox = (size.w - W * k) / 2;
  const oy = (size.h - H * k) / 2;
  const places = topo.phys!.places.filter((p) => p.parent === place?.id);
  const devs = Object.values(topo.devices).filter((d) => topo.phys!.at[d.id]?.place === place?.id);
  const st = getState(topo);
  const moving = (i: Item) => (drag?.item.id === i.id ? drag : undefined);
  /** a place far smaller than the map is still big enough to click */
  const boxOf = (p: Place) => {
    const m = moving({ kind: 'place', id: p.id });
    const [w, h] = [Math.max(p.w * k, 54), Math.max(p.h * k, 40)];
    return { x: ox + (m?.x ?? p.x) * k, y: oy + (m?.y ?? p.y) * k, w, h };
  };
  const spot = (d: Device) => {
    const m = moving({ kind: 'device', id: d.id });
    const a = topo.phys!.at[d.id];
    return { x: ox + (m?.x ?? a.x) * k, y: oy + (m?.y ?? a.y) * k };
  };
  const start = (e: Ptr, item: Item, x: number, y: number) => {
    if (useSim.getState().placing) return; // the ground takes it
    e.stopPropagation();
    if (item.kind === 'device' && tools.device(item.id)) return;
    setSel(item);
    if (locked) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const r = box.current!.getBoundingClientRect();
    setDrag({ item, dx: (e.clientX - r.x - ox) / k - x, dy: (e.clientY - r.y - oy) / k - y, x, y, moved: false });
  };
  const move = (e: Ptr) => {
    if (!drag) return;
    const r = box.current!.getBoundingClientRect();
    const p = drag.item.kind === 'place' ? placeOf(topo, drag.item.id) : undefined;
    const lim = (v: number, max: number) => Math.max(0, Math.min(max, v));
    setDrag({ ...drag, moved: true, x: lim((e.clientX - r.x - ox) / k - drag.dx, W - (p?.w ?? 0)), y: lim((e.clientY - r.y - oy) / k - drag.dy, H - (p?.h ?? 0)) });
  };
  const drop = () => {
    if (!drag) return;
    const { item, x, y, moved } = drag;
    setDrag(null);
    if (!moved) return;
    mutate((t) => {
      if (item.kind === 'place') return void Object.assign(placeOf(t, item.id)!, { x, y });
      // a device that is dropped on a room or rack goes into it
      const q = t.phys!.places.find((p) => p.parent === place?.id && x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h);
      if (q && !putDevice(t, item.id, q.id, q.kind === 'rack' ? undefined : x - q.x, q.kind === 'rack' ? 1 : y - q.y)) return setSel(null);
      putDevice(t, item.id, place!.id, x, y);
    });
  };
  const centre = (id: string) => {
    const s = shownIn(topo, id, place?.id);
    if (s?.device) return { ...spot(topo.devices[id]), id };
    if (!s?.place) return undefined;
    const b = boxOf(s.place);
    return { x: b.x + b.w / 2, y: b.y + b.h / 2, id: s.place.id };
  };
  const bar = [500_000, 200_000, 100_000, 50_000, 20_000, 10_000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1].find((m) => m * k < size.w / 4) ?? 1;
  const pic = place?.pic && topo.pics?.[place.pic];
  return (
    <div ref={box} className="absolute inset-0 touch-none overflow-hidden select-none" onPointerDown={(e) => {
      const r = box.current!.getBoundingClientRect();
      if (!tools.ground((e.clientX - r.x - ox) / k, (e.clientY - r.y - oy) / k)) setSel(null);
    }}>
      <svg width={size.w} height={size.h} className="block" onPointerMove={move} onPointerUp={drop}>
        <rect x={ox} y={oy} width={W * k} height={H * k} rx={4} className="fill-panel stroke-line" strokeWidth={2} />
        {pic && <image href={pic} x={ox} y={oy} width={W * k} height={H * k} preserveAspectRatio="none" />}
        {!pic && <Floor kind={place?.kind} x={ox} y={oy} w={W * k} h={H * k} />}
        {topo.links.map((l) => {
          if (l.cable === 'wireless') return null;
          const [a, b] = [centre(l.a.device), centre(l.b.device)];
          if (!a || !b || a.id === b.id) return null;
          const m = cableMetres(topo, l);
          const up = isConsoleCable(l.cable) || !!st.up.get(key(l.a.device, l.a.iface))?.line;
          const text = `${topo.devices[l.a.device]?.name} - ${topo.devices[l.b.device]?.name}: ${providerLine(topo, l) ? 'line of the provider' : `${nice(m ?? 0)} of cable`}${up ? '' : ' (down)'}`;
          return (
            <g key={l.id} className="cursor-pointer" onPointerDown={(e) => (e.stopPropagation(), onLink(l.id))}>
              <title>{text}</title>
              <path d={`M${a.x} ${a.y}L${b.x} ${b.y}`} stroke="transparent" strokeWidth={12} />
              <path d={`M${a.x} ${a.y}L${b.x} ${b.y}`} stroke={CABLES[l.cable]?.color ?? '#888'} strokeWidth={2} strokeDasharray={up ? undefined : '4 4'} opacity={0.85} />
            </g>
          );
        })}
        {places.map((p) => {
          const b = boxOf(p);
          const Icon = ICON[p.kind];
          const count = Object.keys(topo.phys!.at).filter((d) => topo.devices[d] && chain(topo, topo.phys!.at[d].place).some((c) => c.id === p.id)).length;
          return (
            <g key={p.id} data-place={p.name} className="cursor-pointer" onPointerDown={(e) => start(e, { kind: 'place', id: p.id }, p.x, p.y)} onDoubleClick={() => go(p.id)}>
              <title>{`${p.name}: ${count} device${count === 1 ? '' : 's'}. Double-click to go inside.`}</title>
              <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={4} fill={FILL[p.kind]} fillOpacity={0.22} stroke={sel?.id === p.id ? 'var(--c-accent)' : FILL[p.kind]} strokeWidth={sel?.id === p.id ? 3 : 1.5} />
              <Icon x={b.x + b.w / 2 - 10} y={b.y + b.h / 2 - 15} width={20} height={20} color={FILL[p.kind]} />
              <text x={b.x + b.w / 2} y={b.y + b.h / 2 + 17} textAnchor="middle" className="fill-fg text-[11px] font-semibold">
                {p.name}
              </text>
              <text x={b.x + b.w - 5} y={b.y + 12} textAnchor="end" className="fill-muted text-[10px]">
                {count || ''}
              </text>
            </g>
          );
        })}
        {devs.map((d) => {
          const s = spot(d);
          const r = d.ssids?.length || d.tower ? d.radio?.range : undefined;
          return (
            <g key={d.id} data-device={d.name} className="cursor-pointer" onPointerDown={(e) => start(e, { kind: 'device', id: d.id }, topo.phys!.at[d.id].x, topo.phys!.at[d.id].y)} onDoubleClick={() => onOpen(d.id)}>
              <title>{`${d.name}: double-click to open`}</title>
              {r !== undefined && <circle cx={s.x} cy={s.y} r={r * k} fill="#3a9e4f" fillOpacity={0.1} stroke="#3a9e4f" strokeDasharray="4 4" />}
              <circle cx={s.x} cy={s.y} r={21} fill="var(--c-bg)" fillOpacity={0.6} stroke={sel?.id === d.id ? 'var(--c-accent)' : 'none'} strokeWidth={2} />
              <foreignObject x={s.x - 17} y={s.y - 17} width={34} height={34} className="pointer-events-none">
                <DeviceIcon type={d.tower ? 'celltower' : d.type} size={34} pic={d.icon && topo.pics?.[d.icon]} />
              </foreignObject>
              <text x={s.x} y={s.y + 31} textAnchor="middle" className="fill-fg text-[11px]">
                {d.name}
              </text>
            </g>
          );
        })}
        <g transform={`translate(${ox + 8} ${oy + H * k - 10})`} className="stroke-fg">
          <path d={`M0 -5v5h${bar * k}v-5`} fill="none" strokeWidth={1.5} />
          <text x={bar * k + 6} y={2} stroke="none" className="fill-fg text-[11px]">
            {nice(bar)}
          </text>
        </g>
      </svg>
    </div>
  );
}

/** a simple ground, when there is no own picture */
function Floor({ kind, x, y, w, h }: { kind?: PlaceKind; x: number; y: number; w: number; h: number }) {
  if (!kind)
    return (
      <g opacity={0.5} className="pointer-events-none">
        <rect x={x} y={y} width={w} height={h} fill="#2f6fb0" fillOpacity={0.18} />
        <path d={`M${x + w * 0.1} ${y + h * 0.3}q${w * 0.12} ${-h * 0.25} ${w * 0.35} ${-h * 0.12}t${w * 0.4} ${h * 0.05}q${w * 0.1} ${h * 0.3} ${-w * 0.08} ${h * 0.5}t${-w * 0.45} ${h * 0.08}q${-w * 0.25} ${-h * 0.15} ${-w * 0.22} ${-h * 0.51}z`} fill="#3a9e4f" fillOpacity={0.25} />
      </g>
    );
  const n = kind === 'city' ? 8 : 12;
  return (
    <g className="pointer-events-none stroke-line" opacity={0.6} strokeWidth={kind === 'city' ? 5 : 1}>
      {Array.from({ length: n - 1 }, (_, i) => (
        <path key={i} d={`M${x + ((i + 1) * w) / n} ${y}v${h}`} />
      ))}
      {Array.from({ length: Math.round((n * h) / w) - 1 }, (_, i) => (
        <path key={`h${i}`} d={`M${x} ${y + ((i + 1) * w) / n}h${w}`} />
      ))}
    </g>
  );
}

const UH = 34;
function Rack({ tools, topo, rack, sel, setSel, locked, onOpen }: { tools: Tools; topo: Topology; rack: Place; sel: Item | null; setSel: (i: Item | null) => void; locked: boolean; onOpen: (id: string) => void }) {
  const mutate = useSim((s) => s.mutate);
  const toast = useApp((s) => s.toast);
  const [drag, setDrag] = useState<{ id: string; dy: number; y: number } | null>(null);
  const area = useRef<SVGSVGElement>(null);
  const list = Object.values(topo.devices).filter((d) => topo.phys!.at[d.id]?.place === rack.id);
  const W = 620;
  return (
    <div className="absolute inset-0 overflow-auto p-4" onPointerDown={(e) => !tools.ground(0, Math.floor((e.clientY - area.current!.getBoundingClientRect().y - 10) / UH) + 1) && setSel(null)}>
      <svg ref={area} width={W + 60} height={RACK_U * UH + 20} className="mx-auto block touch-none select-none">
        <rect x={22} y={2} width={W + 24} height={RACK_U * UH + 16} rx={5} fill="#1b1f26" stroke="#46505e" strokeWidth={2} />
        {Array.from({ length: RACK_U }, (_, i) => (
          <g key={i}>
            <text x={16} y={i * UH + 31} textAnchor="end" className="fill-muted text-[10px]">
              {RACK_U - i}
            </text>
            <rect x={34} y={i * UH + 10} width={W} height={UH - 1} fill="#0f1217" />
          </g>
        ))}
        {list.map((d) => {
          const u = unitsOf(d);
          const y = drag?.id === d.id ? drag.y : (topo.phys!.at[d.id].y - 1) * UH + 10;
          const h = u * UH - 2;
          const art = panelOf(topo, d);
          const s = art && Math.min((W - 120) / art.W, h / art.H);
          return (
            <g
              key={d.id}
              data-device={d.name}
              className={locked ? undefined : 'cursor-ns-resize'}
              onPointerDown={(e) => {
                if (useSim.getState().placing) return;
                e.stopPropagation();
                if (tools.device(d.id)) return;
                setSel({ kind: 'device', id: d.id });
                if (locked) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ id: d.id, dy: e.clientY - area.current!.getBoundingClientRect().y - y, y });
              }}
              onPointerMove={(e) => drag?.id === d.id && setDrag({ ...drag, y: Math.max(10, Math.min((RACK_U - u) * UH + 10, e.clientY - area.current!.getBoundingClientRect().y - drag.dy)) })}
              onPointerUp={() => {
                if (drag?.id !== d.id) return;
                const to = Math.round((drag.y - 10) / UH) + 1;
                setDrag(null);
                if (to === topo.phys!.at[d.id].y) return;
                let err: string | undefined;
                mutate((t) => (err = putDevice(t, d.id, rack.id, 0, to)));
                if (err) toast(err, 'error');
              }}
              onDoubleClick={() => onOpen(d.id)}
            >
              <title>{`${d.name} (${d.model}), ${u} unit${u > 1 ? 's' : ''}. Double-click to open.`}</title>
              <rect x={34} y={y} width={W} height={h} rx={2} fill="#2a323d" stroke={sel?.id === d.id ? 'var(--c-accent)' : '#46505e'} strokeWidth={sel?.id === d.id ? 2 : 1} />
              <text x={42} y={y + h / 2 + 4} fill="#d7dde5" className="text-[11px] font-semibold">
                {d.name.slice(0, 15)}
              </text>
              {art && (
                <g transform={`translate(${W + 30 - art.W * s!} ${y + (h - art.H * s!) / 2}) scale(${s})`} className="pointer-events-none">
                  {art.content}
                </g>
              )}
            </g>
          );
        })}
      </svg>
      {!list.length && <p className="text-center text-sm text-muted">This rack is empty. Click a device on the map and choose the rack under &quot;Stands in&quot;.</p>}
    </div>
  );
}
