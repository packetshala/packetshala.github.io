// A packet with your own values: false source address, TTL, ToS (DSCP), ports, size.
// It takes the real way through the network, and the receiver answers like a real one.
import type { Device, Packet, SimStep, Topology } from './types';
import { isHostType } from './devices';
import { isIp } from './ip';
import { newCtx, sendPacket, serviceListening } from './sim';
import { protoLabel, step, wrongDevice } from './steps';

export interface OwnPacket {
  app: string; // id in APPS
  src?: string; // another source address than the own one
  sport?: number;
  dport?: number;
  ttl?: number;
  dscp?: number;
  size?: number; // bytes of the IP packet
  df?: boolean;
}
export const APPS: { id: string; label: string; proto: 'icmp' | 'tcp' | 'udp'; port?: number }[] = [
  { id: 'ping', label: 'Ping (ICMP echo)', proto: 'icmp' },
  { id: 'http', label: 'HTTP', proto: 'tcp', port: 80 },
  { id: 'https', label: 'HTTPS', proto: 'tcp', port: 443 },
  { id: 'dns', label: 'DNS', proto: 'udp', port: 53 },
  { id: 'dhcp', label: 'DHCP', proto: 'udp', port: 67 },
  { id: 'ftp', label: 'FTP', proto: 'tcp', port: 21 },
  { id: 'tftp', label: 'TFTP', proto: 'udp', port: 69 },
  { id: 'ssh', label: 'SSH / SFTP', proto: 'tcp', port: 22 },
  { id: 'telnet', label: 'Telnet', proto: 'tcp', port: 23 },
  { id: 'smtp', label: 'SMTP (e-mail)', proto: 'tcp', port: 25 },
  { id: 'pop3', label: 'POP3 (e-mail)', proto: 'tcp', port: 110 },
  { id: 'ntp', label: 'NTP', proto: 'udp', port: 123 },
  { id: 'snmp', label: 'SNMP', proto: 'udp', port: 161 },
  { id: 'syslog', label: 'Syslog', proto: 'udp', port: 514 },
  { id: 'radius', label: 'RADIUS', proto: 'udp', port: 1645 },
  { id: 'tacacs', label: 'TACACS+', proto: 'tcp', port: 49 },
  { id: 'rdp', label: 'Remote Desktop', proto: 'tcp', port: 3389 },
  { id: 'tcp', label: 'Other TCP port', proto: 'tcp' },
  { id: 'udp', label: 'Other UDP port', proto: 'udp' },
];
export const appOf = (id: string) => APPS.find((x) => x.id === id) ?? APPS[0];

/** common names of DSCP values */
export const DSCP: [number, string][] = [[0, 'best effort'], [46, 'EF, voice'], [34, 'AF41, video'], [26, 'AF31, calls'], [18, 'AF21, data'], [10, 'AF11, bulk'], [48, 'CS6, routing']];

/** what is wrong with these values; undefined = nothing */
export function checkOwn(o: OwnPacket): string | undefined {
  const app = appOf(o.app);
  const num = (v: number | undefined, a: number, b: number, what: string) => (v !== undefined && !(Number.isInteger(v) && v >= a && v <= b) ? `${what}: ${a} to ${b}` : undefined);
  if (o.src && !isIp(o.src)) return 'The source address is not an IPv4 address';
  if (app.proto !== 'icmp' && !app.port && !o.dport) return 'Give a destination port';
  return num(o.ttl, 1, 255, 'TTL') ?? num(o.dscp, 0, 63, 'DSCP') ?? num(o.size, 28, 18024, 'Size') ?? num(o.sport, 1, 65535, 'Source port') ?? num(o.dport, 1, 65535, 'Destination port');
}

let id = 1;
export interface OwnResult {
  ok: boolean;
  steps: SimStep[];
  note: string;
}

export function sendOwn(topo: Topology, from: string, dst: string, o: OwnPacket): OwnResult {
  const d: Device = topo.devices[from];
  const app = appOf(o.app);
  const ctx = newCtx(topo, true);
  const host = isHostType(d.type);
  const icmp = app.proto === 'icmp';
  id = (id % 60000) + 1;
  const dport = icmp ? id : (o.dport ?? app.port!);
  const label = app.port ? app.label.split(' ')[0] : undefined;
  const p: Packet = { src: o.src ?? '', dst, proto: app.proto, ttl: o.ttl ?? (host ? 128 : 255), sport: icmp ? id : (o.sport ?? 49152 + Math.floor(Math.random() * 1000)), dport, dscp: o.dscp, size: o.size, df: o.df, ...(icmp ? { icmpType: 'echo' as const } : { app: label ?? `${app.proto.toUpperCase()} ${dport}` }), ...(app.proto === 'tcp' ? { flags: 'SYN' } : {}) };
  const fwd = sendPacket(ctx, from, p);
  const own = o.src !== undefined && !d.interfaces.some((i) => i.ip === o.src);
  if (!fwd.ok) return { ok: false, steps: ctx.steps, note: fwd.reason === 'ttl-exceeded' ? `The TTL was used up at ${topo.devices[fwd.dropAt!]?.name}.` : (fwd.reason ?? 'The packet did not arrive.') };
  const t = fwd.device!;
  const back: Packet = { src: fwd.pkt.dst, dst: fwd.pkt.src, proto: app.proto, ttl: t.ios ? 255 : 128, sport: fwd.pkt.dport, dport: fwd.pkt.sport, dscp: icmp ? o.dscp : undefined, size: icmp ? o.size : undefined, reply: true, app: p.app };
  const home = (w: ReturnType<typeof sendPacket>, good: string): OwnResult => {
    if (w.ok && w.device?.id === from) return { ok: true, steps: ctx.steps, note: good };
    if (w.ok && w.device) wrongDevice(ctx, w.device, d, w, w.pkt.dst);
    return { ok: false, steps: ctx.steps, note: own ? `${t.name} got the packet. Its answer goes to ${o.src}, the false sender: ${w.device ? w.device.name : 'nobody'} gets it.` : `${t.name} got the packet, but the answer was lost: ${w.reason ?? 'delivered to another device'}` };
  };
  if (icmp) return home(sendPacket(ctx, t.id, { ...back, icmpType: 'echo-reply' }), `${t.name} answers the ping.`);
  const l = serviceListening(t, app.proto, fwd.pkt.dport ?? dport, fwd.pkt.dst);
  if (l.ok) return home(sendPacket(ctx, t.id, { ...back, flags: app.proto === 'tcp' ? 'SYN, ACK' : undefined }), `${app.proto.toUpperCase()} port ${dport} on ${t.name} is open.`);
  step(ctx, t, { kind: 'drop', status: 'drop', text: l.reason!, srcIp: fwd.pkt.src, dstIp: fwd.pkt.dst, proto: protoLabel(fwd.pkt), msg: fwd.msg });
  sendPacket(ctx, t.id, app.proto === 'tcp' ? { ...back, flags: 'RST, ACK' } : { src: back.src, dst: back.dst, proto: 'icmp', icmpType: 'unreachable', icode: 3, ttl: 128, reply: true }, { noIcmpErrors: true });
  return { ok: false, steps: ctx.steps, note: l.reason! };
}
