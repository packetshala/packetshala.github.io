// Debug output and access list log messages of the packets of the simulation.
// Only real traffic writes something (ctx.commit); a walk that stands for several equal
// packets (ping with a repeat count) writes its lines as often as the packets are.
import type { AclEntry, Device, Iface, Packet, Topology } from './types';
import type { SimCtx } from './steps';
import { debugging, debugLine, logMessage } from './console';
import { evalAcl, icmpNo, PROTO_NO } from './acl';
import { netTime } from './time';

export function dbg(ctx: SimCtx, d: Device, what: string, text: () => string | string[]) {
  if (!ctx.commit || !d.runtime.dbg || !debugging(d, what)) return;
  const l = [text()].flat();
  for (let k = 0; k < Math.min(ctx.weight ?? 1, 20); k++) for (const x of l) debugLine(ctx.topo, d, x);
}

const len = (p: Packet) => p.size ?? (p.proto === 'icmp' ? 100 : 44);
/** "debug ip packet", with its access list and "detail" */
export function dbgIp(ctx: SimCtx, d: Device, p: Packet, text: () => string | string[]) {
  if (!ctx.commit || !d.runtime.dbg || !debugging(d, 'ip packet')) return;
  const acl = d.runtime.dbg.find((x) => x.startsWith('ip packet acl '))?.slice(14);
  if (acl && !evalAcl(d.ios!.acls, acl, p, false).permit) return;
  dbg(ctx, d, 'ip packet', () => {
    const l = [text()].flat();
    if (!debugging(d, 'ip packet detail')) return l;
    const more = p.proto === 'icmp' ? `    ICMP type=${icmpNo(p)[0]}, code=${icmpNo(p)[1]}` : p.proto === 'tcp' ? `    TCP src=${p.sport}, dst=${p.dport}, seq=0, ack=0, win=4128 ${p.flags ?? ''}`.trimEnd() : p.proto === 'udp' ? `    UDP src=${p.sport}, dst=${p.dport}` : `    proto=${PROTO_NO[p.proto]}`;
    return [...l, more];
  });
}
export const ipText = {
  sending: (p: Packet, out: Iface) => `IP: s=${p.src} (local), d=${p.dst} (${out.name}), len ${len(p)}, sending`,
  forward: (p: Packet, i: Iface | undefined, out: Iface, nh: string) => `IP: s=${p.src} (${i?.name ?? 'local'}), d=${p.dst} (${out.name}), g=${nh}, len ${len(p)}, forward`,
  rcvd: (p: Packet, i: Iface) => [`IP: tableid=0, s=${p.src} (${i.name}), d=${p.dst} (${i.name}), routed via RIB`, `IP: s=${p.src} (${i.name}), d=${p.dst} (${i.name}), len ${len(p)}, rcvd 3`],
  unroutable: (p: Packet, i: Iface | undefined) => `IP: s=${p.src || '0.0.0.0'} (${i?.name ?? 'local'}), d=${p.dst}, len ${len(p)}, unroutable`,
  denied: (p: Packet, i: Iface | undefined) => `IP: s=${p.src} (${i?.name ?? 'local'}), d=${p.dst}, len ${len(p)}, access denied`,
};

/** "debug ip icmp": what this device receives, and the answer it sends */
export function dbgIcmp(ctx: SimCtx, d: Device, p: Packet) {
  if (p.proto !== 'icmp') return;
  dbg(ctx, d, 'ip icmp', () => {
    if (p.icmpType === 'echo') return `ICMP: echo reply sent, src ${p.dst}, dst ${p.src}`;
    if (p.icmpType === 'echo-reply') return `ICMP: echo reply rcvd, src ${p.src}, dst ${p.dst}`;
    if (p.icmpType === 'time-exceeded') return `ICMP: time exceeded rcvd from ${p.src}`;
    return `ICMP: dst (${p.about ? p.dst : p.dst}) ${unreachText(p.icode)} unreachable rcv from ${p.src}`;
  });
}
const unreachText = (c: number | undefined) => (c === 13 ? 'administratively prohibited' : c === 3 ? 'port' : c === 4 ? 'frag. needed and DF set' : c === 0 ? 'net' : 'host');
export function dbgIcmpError(ctx: SimCtx, d: Device, p: Packet, type: 'unreachable' | 'time-exceeded', to: string, code?: number) {
  dbg(ctx, d, 'ip icmp', () => (type === 'time-exceeded' ? `ICMP: time exceeded (time to live) sent to ${to} (dest was ${p.dst})` : `ICMP: dst (${p.dst}) ${unreachText(code)} unreachable sent to ${to}`));
}

/** an entry with "log": the first packet at once, the others together after five minutes */
export function logAcl(ctx: SimCtx, d: Device, name: string, e: AclEntry | undefined, p: Packet, inIf?: Iface) {
  if (!ctx.commit || !e?.log) return;
  const acl = d.ios!.acls[name];
  const n = ctx.weight ?? 1;
  const all = (d.runtime.aclLog = d.runtime.aclLog ?? {});
  const flow = `${name}|${e.seq}|${p.proto}|${p.src}|${p.dst}|${p.proto === 'icmp' ? p.icmpType : p.dport}`;
  const now = netTime(ctx.topo);
  const old = all[flow];
  if (old && now - old.t < 300000) {
    old.n += n;
    return;
  }
  all[flow] = { t: now, n: n - 1 };
  logMessage(ctx.topo, d, aclText(acl.type, name, e, p, 1, inIf));
}
function aclText(type: 'standard' | 'extended', name: string, e: { action: string; logInput?: boolean }, p: Packet, n: number, inIf?: Iface): string {
  const did = e.action === 'permit' ? 'permitted' : 'denied';
  const count = `${n} packet${n === 1 ? '' : 's'}`;
  if (type === 'standard') return `%SEC-6-IPACCESSLOGS: list ${name} ${did} ${p.src} ${count}`;
  const via = e.logInput && inIf ? ` (${inIf.name})` : '';
  if (p.proto === 'icmp') return `%SEC-6-IPACCESSLOGDP: list ${name} ${did} icmp ${p.src}${via} -> ${p.dst} (${icmpNo(p).join('/')}), ${count}`;
  if (p.proto === 'tcp' || p.proto === 'udp') return `%SEC-6-IPACCESSLOGP: list ${name} ${did} ${p.proto} ${p.src}(${p.sport ?? 0})${via} -> ${p.dst}(${p.dport ?? 0}), ${count}`;
  return `%SEC-6-IPACCESSLOGNP: list ${name} ${did} ${PROTO_NO[p.proto] ?? 0} ${p.src}${via} -> ${p.dst}, ${count}`;
}
/** every five minutes: how many more packets matched the same entry */
export function aclLogTick(topo: Topology, d: Device) {
  const all = d.runtime.aclLog;
  if (!all) return;
  const now = netTime(topo);
  for (const [k, x] of Object.entries(all)) {
    if (now - x.t < 300000) continue;
    delete all[k];
    const [name, seq, proto, src, dst, last] = k.split('|');
    const e = d.ios?.acls[name]?.entries.find((y) => y.seq === Number(seq));
    if (!e || !x.n) continue;
    const icmp = proto === 'icmp';
    logMessage(topo, d, aclText(d.ios!.acls[name].type, name, e, { src, dst, proto: proto as 'tcp', ttl: 1, ...(icmp ? { icmpType: last as 'echo' } : { dport: Number(last) }) }, x.n));
  }
  if (!Object.keys(all).length) delete d.runtime.aclLog;
}
