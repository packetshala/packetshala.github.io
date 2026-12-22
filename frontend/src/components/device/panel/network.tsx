// Router and switch front panels.
import { shortIfName } from '../../../engine/devices';
import { hwModule, type HwModel } from '../../../engine/hardware';
import { C, Hot, Label, MgmtPort, PortShape, PowerPart, StatusLed, portSize, type Drawing, type HoverInfo, type PanelCtx } from './kit';

export function plateInfo(m: HwModel): HoverInfo {
  const rows: [string, string][] = [
    ['Model', m.name],
    ['Series', m.series],
    ['Introduced', `~${m.year} (${m.era})`],
    ['Summary', m.summary],
  ];
  for (const s of m.specs || []) rows.push(s);
  if (m.notes) rows.push(['Note', m.notes]);
  return { title: m.name, rows };
}

function Plate({ ctx, x, y, w, h, big = 13 }: { ctx: PanelCtx; x: number; y: number; w: number; h: number; big?: number }) {
  const m = ctx.model;
  return (
    <Hot ctx={ctx} info={plateInfo(m)}>
      <rect x={x} y={y} width={w} height={h} rx={3} fill={C.plate} />
      <Label x={x + 8} y={y + 20} size={big} anchor="start" weight={700}>
        {m.id.length > 12 ? m.id.slice(0, 12) : m.id}
      </Label>
      <Label x={x + 8} y={y + 32} size={8} anchor="start" fill={C.dim}>
        {m.series.replace(' (Integrated Services Router)', '').slice(0, 24)}
      </Label>
      <Label x={x + 8} y={y + 43} size={8} anchor="start" fill={C.dim}>
        ~{m.year} · {m.era.replace('Previous generation', 'Prev. gen')}
      </Label>
    </Hot>
  );
}

export function drawRouter(ctx: PanelCtx): Drawing {
  const { model, hw, ports } = ctx;
  const on = !hw.off;
  const fixed = ports.filter((x) => !x.slot);
  // small slots (WIC / HWIC / EHWIC / NIM) in a grid; wide NM slots each take a full row below it
  const grid = model.slots.filter((s) => s.family !== 'nm');
  const wide = model.slots.filter((s) => s.family === 'nm');
  const n = grid.length;
  const slotW = grid[0]?.family === 'nim' ? 180 : 170;
  const slotH = 56;
  const cols = Math.max(n <= 2 ? n : Math.ceil(n / 2), wide.length ? 2 : 0);
  const gridRows = n === 0 ? 0 : n <= 2 ? 1 : 2;
  const rows = gridRows + wide.length;
  const plateW = 118;
  const fixedX = 10 + plateW + 16;
  const fixedW = Math.max(fixed.length * 34 + 12, 116);
  const mgmtX = fixedX + fixedW + 12;
  const mgmtW = model.mgmt.length * 34 + 4;
  const slotsX = mgmtX + mgmtW + 10;
  const slotsW = cols ? cols * (slotW + 8) : 0;
  const powerX = slotsX + slotsW + 14;
  const W = powerX + 76;
  const H = Math.max(rows * (slotH + 8) + 34, 118);
  const content = (
    <>
      <rect x={1} y={1} width={W - 2} height={H - 2} rx={6} fill={C.chassis} stroke={C.chassisEdge} strokeWidth={1.5} />
      {ctx.dev.type === 'firewall' && <rect x={1} y={1} width={W - 2} height={6} rx={3} fill={model.vendor === 'Sophos' ? '#2563eb' : '#b91c1c'} />}
      <Plate ctx={ctx} x={10} y={12} w={plateW} h={H - 24} />
      <StatusLed ctx={ctx} x={26} y={H - 34} label="SYS" on={on} meaning="System OK - the device has booted." />
      <StatusLed ctx={ctx} x={50} y={H - 34} label="ACT" on={on && ctx.infos.size > 0 && [...ctx.infos.values()].some((i) => i.led === 'up')} meaning="Blinks when packets pass through the device (on while any port is up)." />
      {model.slots.map((s) => {
        const g = grid.indexOf(s);
        const isWide = g < 0;
        const c = isWide ? 0 : n <= 2 ? g : g % cols;
        const r = isWide ? gridRows + wide.indexOf(s) : n <= 2 ? 0 : Math.floor(g / cols);
        const x = slotsX + c * (slotW + 8);
        const y = 14 + r * (slotH + 8);
        const sw = isWide ? cols * (slotW + 8) - 8 : slotW;
        const mod = hw.modules[s.id] ? hwModule(hw.modules[s.id]) : undefined;
        const mports = ports.filter((pp) => pp.slot === s.id);
        return (
          <g key={s.id}>
            <Hot
              ctx={ctx}
              onClick={ctx.live ? () => ctx.onSlot(s.id) : undefined}
              info={{
                title: `${s.label} (slot ${s.id})`,
                rows: mod
                  ? [
                      ['Module', mod.name],
                      ['Description', mod.description],
                      ['Interfaces', mports.map((p) => p.name).join(', ')],
                    ]
                  : [
                      ['Slot type', `${s.family.toUpperCase()} (accepts ${s.family === 'nim' ? 'NIM modules' : s.family === 'nm' ? 'NM network modules, e.g. NM-8A/S' : s.family === 'wic' ? 'WIC cards' : 'WIC and HWIC cards'})`],
                      ['State', 'empty - blank cover plate'],
                      ['How to add', 'Power off, then pick a module in "Module slots" below.'],
                    ],
              }}
            >
              <rect x={x} y={y} width={sw} height={slotH} rx={3} fill={mod ? C.module : C.slot} stroke={ctx.selSlot === s.id ? C.sel : C.chassisEdge} strokeWidth={ctx.selSlot === s.id ? 2 : 1} strokeDasharray={mod ? undefined : '4 3'} />
              <Label x={x + 6} y={y + 10} size={8} anchor="start" fill={C.dim}>
                {s.label} · {s.id}
              </Label>
              <Label x={x + sw - 6} y={y + 10} size={7.5} anchor="end" weight={600}>
                {mod ? mod.name : 'empty'}
              </Label>
            </Hot>
            {mports.map((pp, j) => {
              const step = (sw - 20) / Math.max(mports.length, 1);
              return (
                <g key={pp.name}>
                  <PortShape ctx={ctx} x={x + 10 + j * step} y={y + 22} p={pp} />
                  <Label x={x + 10 + j * step + portSize(pp).w / 2} y={y + 50} size={7.5}>
                    {shortIfName(pp.name)}
                  </Label>
                </g>
              );
            })}
          </g>
        );
      })}
      <rect x={fixedX - 6} y={14} width={fixedW} height={H - 28} rx={3} fill={C.plate} />
      <Label x={fixedX} y={25} size={8} anchor="start" fill={C.dim}>
        {ctx.dev.type === 'firewall' ? 'DATA PORTS' : 'BUILT-IN ETHERNET'}
      </Label>
      {fixed.map((pp, k) => (
        <g key={pp.name}>
          <PortShape ctx={ctx} x={fixedX + k * 34 + 4} y={44} p={pp} />
          <Label x={fixedX + k * 34 + 15} y={74} size={7.5}>
            {shortIfName(pp.name)}
          </Label>
        </g>
      ))}
      {model.mgmt.map((mg, k) => (
        <MgmtPort key={mg} ctx={ctx} x={mgmtX + k * 34} y={44} name={mg} />
      ))}
      <PowerPart ctx={ctx} x={powerX} y={32} style={model.power ?? (model.powerSwitch ? 'rocker' : 'cord')} on={on} />
    </>
  );
  return { W, H, content };
}

export function drawSwitch(ctx: PanelCtx): Drawing {
  const { model, hw, ports } = ctx;
  const on = !hw.off;
  const mainCount = Math.floor(ports.length / 12) * 12;
  const main = ports.slice(0, mainCount);
  const up = ports.slice(mainCount);
  const cell = 28;
  const blockW = 6 * cell + 14;
  const plateW = 118;
  const gridX = 10 + plateW + 14;
  const blocks = mainCount / 12;
  const upX = gridX + blocks * blockW + 10;
  const upCols = Math.ceil(up.length / 2);
  const upW = upCols * 34 + 12;
  const powerX = upX + upW + 14;
  const W = powerX + 70;
  const H = 118;
  const rowY = [36, 68];
  const num = (n: string) => n.split('/').pop();
  const anyUp = [...ctx.infos.values()].some((i) => i.led === 'up');
  const content = (
    <>
      <rect x={1} y={1} width={W - 2} height={H - 2} rx={5} fill={C.chassis} stroke={C.chassisEdge} strokeWidth={1.5} />
      <Plate ctx={ctx} x={10} y={10} w={plateW} h={52} big={11} />
      <StatusLed ctx={ctx} x={22} y={74} label="SYST" on={on} meaning="System LED: green = booted and operating normally." />
      <StatusLed ctx={ctx} x={46} y={74} label="STAT" on={on && anyUp} meaning="Port LED mode = status: each port LED shows link (green), blocked/err (amber) or off." />
      {model.mgmt.map((mg, k) => (
        <MgmtPort key={mg} ctx={ctx} x={(model.mgmt.length > 1 ? 64 : 80) + k * 30} y={66} name={mg} />
      ))}
      {Array.from({ length: blocks }, (_, b) => (
        <rect key={b} x={gridX + b * blockW - 5} y={18} width={blockW - 6} height={H - 30} rx={3} fill={C.plate} />
      ))}
      {main.map((pp, k) => {
        const b = Math.floor(k / 12);
        const j = k % 12;
        const x = gridX + b * blockW + Math.floor(j / 2) * cell;
        const top = j % 2 === 0;
        const y = rowY[top ? 0 : 1];
        return (
          <g key={pp.name}>
            <PortShape ctx={ctx} x={x} y={y} p={pp} ledBelow={!top} />
            <Label x={x + 11} y={top ? y - 8 : y + 32} size={8} fill={C.dim}>
              {num(pp.name)}
            </Label>
          </g>
        );
      })}
      {up.length > 0 && (
        <>
          <rect x={upX - 6} y={18} width={upW} height={H - 30} rx={3} fill={C.plate} />
          {up.map((pp, k) => {
            const x = upX + Math.floor(k / 2) * 34;
            const top = k % 2 === 0;
            const y = rowY[top ? 0 : 1];
            return (
              <g key={pp.name}>
                <PortShape ctx={ctx} x={x} y={y} p={pp} ledBelow={!top} />
                <Label x={x + 12} y={top ? y - 8 : y + 30} size={7.5} fill={C.dim}>
                  {shortIfName(pp.name)}
                </Label>
              </g>
            );
          })}
        </>
      )}
      <PowerPart ctx={ctx} x={powerX} y={30} style={model.power ?? 'cord'} on={on} />
    </>
  );
  return { W, H, content };
}
