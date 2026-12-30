// End devices, wireless and WAN objects: an original illustration of the device on
// the left and its connector panel (with every port and button) on the right.
import type { ReactNode } from 'react';
import { hardwarePorts, type Body } from '../../../engine/hardware';
import { AUX_INFO, AuxShape, C, Hot, Label, MgmtPort, PortShape, PowerPart, portSize, type Drawing, type PanelCtx } from './kit';
import { drawRouter, drawSwitch, plateInfo } from './network';

const STRIP_TITLE: Partial<Record<Body, string>> = {
  tower: 'REAR I/O PANEL',
  sff: 'REAR I/O PANEL',
  tiny: 'REAR I/O PANEL',
  laptop: 'SIDE PORTS',
  server: 'REAR PANEL',
  'tower-server': 'REAR PANEL',
  printer: 'BACK PANEL',
  dome: 'PIGTAIL CABLE',
  bullet: 'PIGTAIL CABLE',
  ap: 'BOTTOM PORT PANEL',
  'home-router': 'BACK PANEL',
  firewall: 'FRONT PANEL',
  cloud: 'HAND-OFF PORTS',
  globe: 'HAND-OFF PORTS',
  hub: 'FRONT PANEL',
  deskphone: 'BACK PANEL',
  mobile: 'CONNECTORS',
  tablet: 'CONNECTORS',
};

/** Simple, original line drawings of each body type (not product photos). */
function Illustration({ body, x, y, on, antennas = 0, vendor }: { body: Body; x: number; y: number; on: boolean; antennas?: number; vendor?: string }) {
  const led = on ? C.ledUp : C.ledOff;
  const fill = '#38424f';
  const edge = '#5d6979';
  const dark = '#1c2229';
  let g: ReactNode;
  switch (body) {
    case 'tower':
    case 'tower-server':
      g = (
        <>
          <rect x={x + 40} y={y + 4} width={70} height={124} rx={5} fill={fill} stroke={edge} />
          <rect x={x + 48} y={y + 14} width={54} height={14} rx={2} fill={dark} />
          {body === 'tower-server' && <rect x={x + 48} y={y + 32} width={54} height={36} rx={2} fill={dark} stroke={edge} />}
          {Array.from({ length: 6 }, (_, k) => (
            <path key={k} d={`M${x + 50} ${y + 80 + k * 6} h50`} stroke="#2b333d" strokeWidth={2} />
          ))}
          <circle cx={x + 75} cy={y + 118} r={4} fill={dark} stroke={led} strokeWidth={1.5} />
        </>
      );
      break;
    case 'sff':
      g = (
        <>
          <rect x={x + 30} y={y + 22} width={90} height={92} rx={4} fill={fill} stroke={edge} />
          <rect x={x + 38} y={y + 30} width={74} height={10} rx={2} fill={dark} />
          {Array.from({ length: 5 }, (_, k) => (
            <path key={k} d={`M${x + 40} ${y + 60 + k * 7} h70`} stroke="#2b333d" strokeWidth={2} />
          ))}
          <circle cx={x + 108} cy={y + 104} r={3.5} fill={dark} stroke={led} strokeWidth={1.5} />
        </>
      );
      break;
    case 'tiny':
      g = (
        <>
          <rect x={x + 20} y={y + 10} width={110} height={70} rx={3} fill="#111" stroke={edge} />
          <rect x={x + 26} y={y + 16} width={98} height={58} fill="#1e3a5f" />
          <rect x={x + 68} y={y + 80} width={14} height={20} fill={edge} />
          <rect x={x + 40} y={y + 100} width={70} height={18} rx={3} fill={fill} stroke={edge} />
          <circle cx={x + 102} cy={y + 109} r={2.5} fill={led} />
        </>
      );
      break;
    case 'laptop':
      g = (
        <>
          <path d={`M${x + 30} ${y + 14} h90 v66 h-90 z`} fill="#111" stroke={edge} />
          <rect x={x + 35} y={y + 19} width={80} height={56} fill={on ? '#1e3a5f' : '#0d1117'} />
          <path d={`M${x + 16} ${y + 96} l14 -16 h90 l14 16 z`} fill={fill} stroke={edge} />
          <rect x={x + 62} y={y + 88} width={26} height={4} rx={1} fill={dark} />
        </>
      );
      break;
    case 'server':
      g = (
        <>
          <rect x={x + 4} y={y + 40} width={142} height={50} rx={3} fill={fill} stroke={edge} />
          {Array.from({ length: 8 }, (_, k) => (
            <rect key={k} x={x + 10 + k * 13} y={y + 46} width={11} height={38} rx={1} fill={dark} stroke="#4a5563" />
          ))}
          <rect x={x + 118} y={y + 46} width={22} height={38} rx={2} fill={dark} />
          <circle cx={x + 129} cy={y + 56} r={3} fill={led} />
        </>
      );
      break;
    case 'printer':
      g = (
        <>
          <rect x={x + 22} y={y + 30} width={106} height={70} rx={5} fill="#d7dde5" stroke={C.lightEdge} />
          <rect x={x + 34} y={y + 20} width={82} height={14} rx={2} fill="#b8c0ca" />
          <rect x={x + 34} y={y + 72} width={82} height={10} rx={2} fill="#9aa4b1" />
          <rect x={x + 100} y={y + 40} width={20} height={12} rx={1} fill="#1e293b" />
          <circle cx={x + 30} cy={y + 46} r={2.5} fill={led} />
          <rect x={x + 44} y={y + 82} width={62} height={8} fill="#fff" />
        </>
      );
      break;
    case 'dome':
      g = (
        <>
          <rect x={x + 25} y={y + 48} width={100} height={12} rx={3} fill="#e5e7eb" stroke={C.lightEdge} />
          <path d={`M${x + 35} ${y + 60} a40 40 0 0 0 80 0 z`} fill="#2b2f36" stroke={C.lightEdge} />
          <circle cx={x + 75} cy={y + 76} r={10} fill="#0b0d10" stroke="#475569" />
          <circle cx={x + 75} cy={y + 76} r={4} fill="#1d4ed8" />
          <circle cx={x + 95} cy={y + 68} r={2} fill={on ? '#ef4444' : C.ledOff} />
          <path d={`M${x + 75} ${y + 48} v-20 q0 -10 20 -10 h30`} stroke="#111" strokeWidth={3} fill="none" />
        </>
      );
      break;
    case 'bullet':
      g = (
        <>
          <rect x={x + 20} y={y + 30} width={100} height={36} rx={14} fill="#e5e7eb" stroke={C.lightEdge} />
          <rect x={x + 15} y={y + 26} width={70} height={10} rx={4} fill="#cbd5e1" />
          <circle cx={x + 112} cy={y + 48} r={11} fill="#0b0d10" />
          <circle cx={x + 112} cy={y + 48} r={4} fill="#1d4ed8" />
          <rect x={x + 60} y={y + 66} width={10} height={30} fill="#cbd5e1" />
          <rect x={x + 40} y={y + 96} width={50} height={8} rx={2} fill="#94a3b8" />
          <path d={`M${x + 20} ${y + 50} q-14 0 -14 30 v20`} stroke="#111" strokeWidth={3} fill="none" />
          <circle cx={x + 100} cy={y + 36} r={2} fill={on ? '#ef4444' : C.ledOff} />
        </>
      );
      break;
    case 'ap':
      g = (
        <>
          <ellipse cx={x + 75} cy={y + 80} rx={60} ry={38} fill="#eef1f4" stroke={C.lightEdge} />
          <ellipse cx={x + 75} cy={y + 80} rx={44} ry={26} fill="none" stroke="#cfd6de" />
          <circle cx={x + 75} cy={y + 80} r={5} fill={on ? '#22c55e' : C.ledOff} />
          <Label x={x + 75} y={y + 102} size={8} fill="#64748b">
            {vendor ?? ''}
          </Label>
          {on &&
            [10, 18, 26].map((r) => (
              <path key={r} d={`M${x + 75 - r} ${y + 38} a${r} ${r * 0.7} 0 0 1 ${r * 2} 0`} stroke="#60a5fa" strokeWidth={1.5} fill="none" opacity={0.8} />
            ))}
        </>
      );
      break;
    case 'home-router':
      g = (
        <>
          {Array.from({ length: antennas }, (_, k) => {
            const ax = x + 30 + (k * 90) / Math.max(antennas - 1, 1);
            return <rect key={k} x={ax - 3} y={y + 8} width={6} height={56} rx={3} fill="#111" stroke={edge} />;
          })}
          <rect x={x + 10} y={y + 62} width={130} height={36} rx={8} fill={fill} stroke={edge} />
          {Array.from({ length: 7 }, (_, k) => (
            <circle key={k} cx={x + 30 + k * 15} cy={y + 80} r={2.4} fill={k === 0 || on ? led : C.ledOff} />
          ))}
        </>
      );
      break;
    case 'firewall':
      g = (
        <>
          <rect x={x + 8} y={y + 46} width={134} height={40} rx={4} fill={fill} stroke={edge} />
          <rect x={x + 8} y={y + 46} width={134} height={6} rx={3} fill="#b91c1c" />
          {Array.from({ length: 4 }, (_, k) => (
            <path key={k} d={`M${x + 20 + k * 10} ${y + 60} v18`} stroke="#ef4444" strokeWidth={4} />
          ))}
          <circle cx={x + 128} cy={y + 68} r={3} fill={led} />
        </>
      );
      break;
    case 'cloud':
      g = <path d={`M${x + 40} ${y + 100} a24 24 0 0 1 0 -48 a30 30 0 0 1 56 -12 a24 24 0 0 1 30 26 a18 18 0 0 1 -6 34 z`} fill="#3b4a5e" stroke="#7b8ba1" strokeWidth={2} />;
      break;
    case 'hub':
      g = (
        <>
          <rect x={x + 10} y={y + 48} width={130} height={38} rx={4} fill={fill} stroke={edge} />
          {Array.from({ length: 8 }, (_, k) => (
            <rect key={k} x={x + 18 + k * 12} y={y + 64} width={9} height={9} rx={1} fill={dark} stroke="#4a5563" />
          ))}
          {Array.from({ length: 8 }, (_, k) => (
            <circle key={`l${k}`} cx={x + 22.5 + k * 12} cy={y + 57} r={1.6} fill={led} />
          ))}
          <circle cx={x + 128} cy={y + 68} r={3} fill={led} />
        </>
      );
      break;
    case 'deskphone':
      g = (
        <>
          <path d={`M${x + 34} ${y + 104} l10 -84 h72 l10 84 z`} fill={fill} stroke={edge} />
          <rect x={x + 62} y={y + 28} width={48} height={28} rx={2} fill={on ? '#cfe6ff' : '#0d1117'} stroke="#4a5563" />
          {Array.from({ length: 12 }, (_, k) => (
            <rect key={k} x={x + 64 + (k % 3) * 15} y={y + 62 + Math.floor(k / 3) * 9} width={11} height={6} rx={1.5} fill="#9aa7b6" />
          ))}
          <path d={`M${x + 40} ${y + 28} q-14 34 -4 70 q3 6 10 3 l3 -10 q-5 -22 1 -46 l2 -14 q-4 -7 -12 -3 z`} fill={dark} stroke={edge} />
        </>
      );
      break;
    case 'mobile':
    case 'tablet': {
      const w = body === 'mobile' ? 50 : 84;
      g = (
        <>
          <rect x={x + 75 - w / 2} y={y + 12} width={w} height={104} rx={8} fill={dark} stroke={edge} strokeWidth={2} />
          <rect x={x + 75 - w / 2 + 4} y={y + 20} width={w - 8} height={84} rx={2} fill={on ? '#1e3a5f' : '#0d1117'} />
          <circle cx={x + 75} cy={y + 110} r={2.4} fill={edge} />
          {on &&
            [8, 15, 22].map((r) => <path key={r} d={`M${x + 75 - r} ${y + 62} a${r} ${r * 0.8} 0 0 1 ${r * 2} 0`} stroke="#60a5fa" strokeWidth={2} fill="none" />)}
          {on && <circle cx={x + 75} cy={y + 68} r={2.4} fill="#60a5fa" />}
        </>
      );
      break;
    }
    case 'globe':
      g = (
        <>
          <circle cx={x + 75} cy={y + 66} r={46} fill="#1e3a5f" stroke="#60a5fa" strokeWidth={2} />
          <ellipse cx={x + 75} cy={y + 66} rx={20} ry={46} fill="none" stroke="#60a5fa" />
          <path d={`M${x + 29} ${y + 66} h92 M${x + 36} ${y + 44} h78 M${x + 36} ${y + 88} h78`} stroke="#60a5fa" />
        </>
      );
      break;
    default:
      g = <rect x={x + 10} y={y + 30} width={130} height={60} rx={4} fill={fill} stroke={edge} />;
  }
  return <g>{g}</g>;
}

export function drawGeneric(ctx: PanelCtx): Drawing {
  const { model, hw } = ctx;
  const on = !hw.off;
  const body = model.body ?? 'tower';
  const ill = 150;
  const H = 150;
  const stripX = ill + 22;
  const items: { w: number; draw: (x: number) => ReactNode; key: string }[] = [];
  const sim = hardwarePorts(hw).filter((p) => p.simulated !== false);
  const dead = hw.nics ? [] : model.ports.filter((p) => p.simulated === false);
  for (const p of [...sim, ...dead]) {
    const w = Math.max(portSize(p).w, 30);
    items.push({
      key: p.name,
      w: w + 10,
      draw: (x) => (
        <g key={p.name}>
          <PortShape ctx={ctx} x={x + (w - portSize(p).w) / 2} y={62} p={p} />
          <Label x={x + w / 2} y={98} size={7.5} fill={p.simulated === false ? C.dim : C.text}>
            {(p.label ?? p.name).replace(' (RJ-45)', '').replace(' (internal antennas)', '').slice(0, 14)}
          </Label>
        </g>
      ),
    });
  }
  for (const mg of model.mgmt) items.push({ key: mg, w: 36, draw: (x) => <MgmtPort key={mg} ctx={ctx} x={x + 4} y={62} name={mg} /> });
  (model.aux ?? []).forEach((a, k) => {
    const w = Math.max(AUX_INFO[a.type].w, 24);
    items.push({
      key: `aux${k}`,
      w: w + 8,
      draw: (x) => (
        <g key={`aux${k}`}>
          <AuxShape ctx={ctx} x={x + (w - AUX_INFO[a.type].w) / 2} y={62} type={a.type} label={a.label} note={a.note} />
          <Label x={x + w / 2} y={98} size={7} fill={C.dim}>
            {a.label.slice(0, 12)}
          </Label>
        </g>
      ),
    });
  });
  const power = model.power ?? 'iec';
  if (power !== 'none') items.push({ key: 'power', w: power === 'psu2' ? 76 : 66, draw: (x) => <PowerPart key="power" ctx={ctx} x={x + 4} y={50} style={power} on={on} /> });
  const stripW = items.reduce((s, i) => s + i.w, 0) + 20;
  const W = stripX + Math.max(stripW, 200) + 10;
  let cx = stripX + 12;
  const drawn = items.map((i) => {
    const el = i.draw(cx);
    cx += i.w;
    return el;
  });
  const light = body === 'printer' || body === 'dome' || body === 'bullet' || body === 'ap';
  const content = (
    <>
      <rect x={1} y={1} width={W - 2} height={H - 2} rx={8} fill="#202731" stroke={C.chassisEdge} />
      <Hot ctx={ctx} info={plateInfo(model)}>
        <rect x={6} y={6} width={ill} height={H - 12} rx={6} fill={light ? '#2a323d' : '#252c36'} />
        <Illustration body={body} x={6} y={0} on={on} antennas={model.antennas} vendor={model.vendor} />
        <Label x={6 + ill / 2} y={H - 12} size={8} fill={C.dim}>
          {model.name.length > 28 ? model.name.slice(0, 27) + '…' : model.name}
        </Label>
      </Hot>
      <rect x={stripX} y={22} width={W - stripX - 10} height={H - 34} rx={4} fill={C.plate} stroke={C.chassisEdge} />
      <Label x={stripX + 8} y={36} size={8} anchor="start" fill={C.dim} weight={600}>
        {STRIP_TITLE[body] ?? 'PORTS'} · {model.name}
      </Label>
      {drawn}
    </>
  );
  return { W, H, content };
}

export function drawPanel(ctx: PanelCtx): Drawing {
  switch (ctx.dev.type) {
    case 'router':
    case 'firewall':
      return drawRouter(ctx);
    case 'switch':
    case 'l3switch':
      return drawSwitch(ctx);
    default:
      return drawGeneric(ctx);
  }
}
