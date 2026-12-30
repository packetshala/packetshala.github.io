// Builds the plain-text snapshot of the user's network that is sent to the AI
// assistant together with a question (only when "Include my network" is on).
import { wifiState } from '../engine/wifi';
import { getState, hostIface, type DerivedState } from '../engine/compute';
import { CABLE_CHOICES } from '../engine/cables';
import { runningConfig } from '../engine/cli/runconfig';
import { vpnProblems } from '../engine/cli/vpn';
import { isHostType, isIosDevice, shortIfName } from '../engine/devices';
import { key } from '../engine/l2';
import type { Device, Iface, Topology } from '../engine/types';
import { missionInfo } from './missions';
import type { Mission } from './store';

export const CONTEXT_LIMIT = 60_000; // characters (~15k tokens)

const TYPE_LABEL: Record<string, string> = {
  router: 'router', switch: 'L2 switch', l3switch: 'L3 switch', pc: 'PC', laptop: 'laptop', server: 'server', printer: 'printer', ipcam: 'IP camera',
  firewall: 'firewall', wrouter: 'wireless router', ap: 'access point', cloud: 'WAN cloud', internet: 'Internet', hub: 'hub', repeater: 'repeater', bridge: 'bridge', sniffer: 'network sniffer', splitter: 'coaxial splitter', tv: 'TV', analogphone: 'analog phone', homevoip: 'Home VoIP adapter', ipphone: 'IP phone', smartphone: 'smartphone', tablet: 'tablet',
};

function linkOf(topo: Topology, dev: string, ifn: string) {
  for (const l of topo.links) {
    if (l.a.device === dev && l.a.iface === ifn) return { l, peer: l.b };
    if (l.b.device === dev && l.b.iface === ifn) return { l, peer: l.a };
  }
  return null;
}

function ifaceLine(topo: Topology, st: DerivedState, d: Device, i: Iface): string {
  const s = st.up.get(key(d.id, i.name));
  const status = !s ? '' : s.err ? 'err-disabled' : !s.admin ? 'admin down' : s.proto ? 'up' : 'down';
  const parts = [shortIfName(i.name), status];
  if (i.ip) parts.push(`${i.ip} ${i.mask ?? ''}`.trim());
  if (i.switchport) parts.push(i.swMode === 'trunk' ? `trunk${i.nativeVlan ? ` native ${i.nativeVlan}` : ''}${i.allowedVlans && i.allowedVlans !== 'all' ? ` allowed ${i.allowedVlans}` : ''}` : `access vlan ${i.accessVlan ?? 1}`);
  const ln = linkOf(topo, d.id, i.name);
  if (ln) {
    const peer = topo.devices[ln.peer.device];
    const cable = CABLE_CHOICES.find((c) => c.id === ln.l.cable)?.short ?? ln.l.cable;
    parts.push(`-> ${peer?.name ?? '?'} ${shortIfName(ln.peer.iface)} (${cable}${ln.l.dce === d.id ? ', this end DCE' : ''})`);
  }
  if (s?.why) parts.push(`[${s.why}]`);
  return '  ' + parts.filter(Boolean).join(' | ');
}

/** what is wrong with the routing protocols and tunnels of a device, in words */
function routingProblems(topo: Topology, st: DerivedState, d: Device): string[] {
  return [
    ...(st.ospf.get(d.id)?.problems ?? []).map((x) => `OSPF: ${x}`),
    ...(st.eigrp?.get(d.id)?.problems ?? []).map((x) => `EIGRP: ${x}`),
    ...(st.bgp?.get(d.id)?.nbrs ?? []).filter((n) => n.state !== 'Established').map((n) => `BGP neighbor ${n.ip} is ${n.state}${n.why ? `: ${n.why}` : ''}`),
    ...(st.bgp?.get(d.id)?.problems ?? []).map((x) => `BGP: ${x}`),
    ...vpnProblems(topo, d),
  ];
}

function deviceBlock(topo: Topology, st: DerivedState, d: Device, withConfig: boolean): string {
  const L: string[] = [`### ${d.name} (${TYPE_LABEL[d.type] ?? d.type}, ${d.hw?.model ?? d.model})${d.hw?.off ? ' - POWERED OFF' : st.off.has(d.id) ? ' - NO POWER (waits for PoE from the switch port)' : ''}`];
  const used = d.interfaces.filter((i) => i.ip || linkOf(topo, d.id, i.name) || (isIosDevice(d) && (i.kind === 'vlan' || i.kind === 'loopback' || i.kind === 'subif' || i.kind === 'tunnel')));
  if (used.length) {
    L.push('Interfaces (connected or configured):');
    for (const i of used) L.push(ifaceLine(topo, st, d, i));
  }
  const free = d.interfaces.filter((i) => !linkOf(topo, d.id, i.name) && (i.kind === 'eth' || i.kind === 'serial')).map((i) => shortIfName(i.name));
  if (free.length) L.push(`Free ports: ${free.length > 8 ? `${free.slice(0, 8).join(', ')} ... (${free.length} free)` : free.join(', ')}`);
  if (isHostType(d.type) && d.host) {
    const n = hostIface(d);
    L.push(`IP settings: ${d.host.dhcp ? 'DHCP' : 'static'}, IP ${n?.ip ?? 'none'} ${n?.mask ?? ''}, gateway ${d.host.gateway || 'none'}, DNS ${d.host.dns || 'none'}`);
  }
  if (d.type === 'server' && d.services) {
    const on = Object.entries(d.services).filter(([, v]) => (v as { enabled?: boolean })?.enabled).map(([k]) => k.toUpperCase());
    L.push(`Services on: ${on.join(', ') || 'none'}`);
    if (d.services.dhcp?.enabled) for (const p of d.services.dhcp.pools) L.push(`  DHCP pool ${p.name}: start ${p.start} mask ${p.mask} gateway ${p.gateway} dns ${p.dns} max ${p.max}`);
  }
  if (d.type === 'wrouter' && d.wrouter) {
    const w = d.wrouter;
    L.push(`Home router: WAN ${w.wanMode}${w.wanIp ? ` ${w.wanIp} ${w.wanMask ?? ''} gw ${w.wanGateway ?? ''}` : ''}; LAN ${w.lanIp} ${w.lanMask}; DHCP ${w.dhcpEnabled ? `on from ${w.dhcpStart} (${w.dhcpMax})` : 'off'}`);
  }
  if (d.ssids?.length) L.push(`SSIDs: ${d.ssids.map((s) => `${s.ssid} (${s.security}, vlan ${s.vlan})`).join('; ')}`);
  if (d.lwap) L.push(`Lightweight access point: ${d.runtime.capwap?.wlc ? `joined ${topo.devices[d.runtime.capwap.wlc]?.name}` : `not joined: ${d.runtime.capwap?.why ?? '-'}`}`);
  if (d.wlc) L.push(`Wireless controller: interfaces ${d.interfaces.filter((i) => i.kind === 'vlan').map((i) => `${i.name} vlan ${i.vlanId} ${i.ip ?? 'no IP'}`).join(', ')}; WLANs ${d.wlc.wlans.map((w) => `${w.ssid} (${w.on ? 'on' : 'off'}, ${w.security}, ${w.iface})`).join('; ')}`);
  if (d.wifi?.ssid) L.push(`Wi-Fi client: SSID ${d.wifi.ssid}, ${wifiState(topo, d).why ?? 'connected'}`);
  if (isIosDevice(d) && d.ios) {
    const routes = st.routes.get(d.id);
    if (routes?.length && (d.type !== 'switch')) {
      L.push('Routing table:');
      for (const r of routes.slice(0, 40)) L.push(`  ${r.code} ${r.prefix} ${r.mask} [${r.ad}/${r.metric}] ${r.nh.map((h) => [h.ip && `via ${h.ip}`, h.iface && shortIfName(h.iface)].filter(Boolean).join(' ')).join(', ')}`);
      if (routes.length > 40) L.push(`  ... ${routes.length - 40} more`);
    }
    const bad = routingProblems(topo, st, d);
    if (bad.length) L.push('Problems with routing protocols and VPN:', ...bad.slice(0, 12).map((x) => `  - ${x}`));
    if (withConfig) {
      const cfg = runningConfig(d)
        .split('\n')
        .filter((x) => !/^(Building configuration|Current configuration|version )/.test(x))
        // drop unconfigured interfaces ("interface X / no ip address / shutdown" with nothing else) to save space
        .join('\n')
        .replace(/\ninterface [^\n]+\n( no ip address\n)?( shutdown\n)?!/g, '\n!')
        .replace(/(\n!)+/g, '\n!');
      L.push('Running-config:', '```', cfg.trim(), '```');
    }
  }
  if (d.notes) L.push(`User notes: ${d.notes.slice(0, 300)}`);
  return L.join('\n');
}

export interface ContextOptions {
  selected?: string | null;
  mission?: Mission | null;
  projectName?: string;
  limit?: number;
}

/** A readable summary of the current network for the AI. Empty string for an empty canvas without a mission. */
export function buildNetworkContext(topo: Topology, o: ContextOptions = {}): string {
  const limit = o.limit ?? CONTEXT_LIMIT;
  const devs = Object.values(topo.devices).sort((a, b) => a.name.localeCompare(b.name));
  const st = getState(topo);
  const head: string[] = ['PacketShala network snapshot (taken when the question was asked).'];
  if (o.projectName) head.push(`Project: ${o.projectName}`);
  if (o.mission) {
    const info = missionInfo(o.mission);
    if (info) head.push(`Current mission: ${info.title}`, info.brief.slice(0, 3000), '(Coach: hints first; full solution only if asked.)');
  }
  if (!devs.length) {
    head.push('The canvas is empty (no devices yet).');
    return head.join('\n');
  }
  const sel = o.selected ? topo.devices[o.selected] : undefined;
  if (sel) head.push(`Device open in the side panel: ${sel.name}`);
  head.push(`Devices: ${devs.length}, cables: ${topo.links.filter((l) => !l.derived).length}`);
  const cables = topo.links.map((l) => {
    const a = topo.devices[l.a.device];
    const b = topo.devices[l.b.device];
    const up = st.up.get(key(l.a.device, l.a.iface))?.line && st.up.get(key(l.b.device, l.b.iface))?.line;
    return `- ${a?.name} ${shortIfName(l.a.iface)} <-> ${b?.name} ${shortIfName(l.b.iface)}: ${CABLE_CHOICES.find((c) => c.id === l.cable)?.label ?? l.cable}${l.derived ? ' (wireless association)' : ''}${up ? '' : ' - LINK DOWN'}`;
  });
  const warn = st.warnings.length ? ['## Problems PacketShala detected', ...st.warnings.slice(0, 20).map((w) => `- ${w}`)] : [];
  const tail = [...(cables.length ? ['## Cables', ...cables] : []), ...warn];

  // the selected device first; configs are dropped from the largest devices if the snapshot gets too long
  const order = sel ? [sel, ...devs.filter((d) => d !== sel)] : devs;
  const withCfg = new Set(order.filter((d) => isIosDevice(d)).map((d) => d.id));
  const render = () => [...head, '', '## Devices', ...order.map((d) => deviceBlock(topo, st, d, withCfg.has(d.id))), '', ...tail].join('\n');
  let text = render();
  const bySize = order.filter((d) => withCfg.has(d.id) && d !== sel).sort((a, b) => runningConfig(b).length - runningConfig(a).length);
  while (text.length > limit && bySize.length) {
    withCfg.delete(bySize.shift()!.id);
    text = render();
  }
  if (text.length > limit) text = text.slice(0, limit) + '\n... (snapshot cut: network too large)';
  else if (order.some((d) => isIosDevice(d) && !withCfg.has(d.id))) text += '\n(Some running-configs left out to keep this short; ask the user for "show running-config" if needed.)';
  return text;
}
