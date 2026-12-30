// Cisco ASA: objects, access lists with subnet masks, NAT by interface names, security levels,
// inspection, DHCP server, access to the firewall itself. The configuration is kept in its own
// form (ios.asa) and translated into the structures that the packet simulation uses.
import type { AclEntry, AsaConfig, AsaObject, Device, Iface, Packet, Topology } from './types';
import { evalAcl } from './acl';
import { parseAclEntry } from './cli/aclparse';
import { broadcastOf, intToIp, ipToInt, isIp, networkOf } from './ip';
import { netTime } from './time';

export const isAsaModel = (id: string | undefined): boolean => !!id && /^(ASA|FPR)/.test(id);
export const DEFAULT_INSPECT = ['dns', 'ftp', 'h323', 'rsh', 'rtsp', 'esmtp', 'sqlnet', 'skinny', 'sunrpc', 'xdmcp', 'sip', 'netbios', 'tftp', 'ip-options'];
export function defaultAsa(): AsaConfig {
  return { objs: [], groups: [], acls: [], access: [], nat: [], same: [], inspect: [...DEFAULT_INSPECT], dhcpd: { ranges: {}, on: [] }, mgmt: [], tunnels: [], policies: [] };
}
/** the ASA settings; a firewall of an old project gets them with its first ASA command (and lets ping answers back, as before) */
export function asaOf(d: Device): AsaConfig {
  if (!d.ios!.asa) d.ios!.asa = { ...defaultAsa(), inspect: isAsaModel(d.hw?.model) && !d.firewall?.rules.length && !d.interfaces.some((i) => i.zone) ? [...DEFAULT_INSPECT] : [...DEFAULT_INSPECT, 'icmp'] };
  return d.ios!.asa!;
}
export const named = (d: Device, n: string | undefined): Iface | undefined => (n ? d.interfaces.find((i) => i.zone?.toLowerCase() === n.toLowerCase()) : undefined);
export const wildOf = (mask: string): string => intToIp(~ipToInt(mask) >>> 0);

// ---------------------------------------------------------------------------
// objects
// ---------------------------------------------------------------------------
interface Net {
  ip: string;
  wild: string;
}
/** a range as a list of networks */
export function rangeNets(a: string, b: string): Net[] {
  const out: Net[] = [];
  let [x, y] = [ipToInt(a), ipToInt(b)];
  while (x <= y && out.length < 64) {
    let size = 1;
    while (x % (size * 2) === 0 && x + size * 2 - 1 <= y) size *= 2;
    out.push({ ip: intToIp(x), wild: intToIp(size - 1) });
    x += size;
  }
  return out;
}
export function objNets(d: Device, name: string, depth = 0): Net[] | undefined {
  const a = d.ios!.asa!;
  const o = a.objs.find((x) => x.name === name && x.kind !== 'service');
  if (o) return !o.a ? [] : o.kind === 'host' ? [{ ip: o.a, wild: '0.0.0.0' }] : o.kind === 'subnet' ? [{ ip: o.a, wild: wildOf(o.b!) }] : rangeNets(o.a, o.b!);
  const g = a.groups.find((x) => x.name === name && x.kind === 'network');
  if (!g || depth > 4) return undefined;
  return g.items.flatMap((l) => {
    const w = l.split(' ');
    if (w[0] === 'host') return [{ ip: w[1], wild: '0.0.0.0' }];
    if (w[0] === 'object' || w[0] === 'group-object') return objNets(d, w[1], depth + 1) ?? [];
    return [{ ip: w[0], wild: wildOf(w[1]) }];
  });
}
/** "tcp eq 80", "udp range 5000 5010", "icmp echo": what a service object or group stands for */
export function services(d: Device, name: string, proto?: string, depth = 0): string[] | undefined {
  const a = d.ios!.asa!;
  const o = a.objs.find((x) => x.name === name && x.kind === 'service');
  if (o) return o.svc ? [o.svc] : [];
  const g = a.groups.find((x) => x.name === name && x.kind !== 'network');
  if (!g || depth > 4) return undefined;
  const p = g.proto === 'tcp-udp' ? ['tcp', 'udp'] : [g.proto ?? proto ?? 'tcp'];
  return g.items.flatMap((l) => {
    const w = l.split(' ');
    if (w[0] === 'group-object') return services(d, w[1], proto, depth + 1) ?? [];
    if (w[0] === 'port-object') return p.map((x) => `${x} ${w.slice(1).join(' ')}`);
    if (w[0] === 'protocol-object') return [w[1]];
    if (w[0] === 'icmp-object') return [`icmp ${w[1]}`];
    if (w[0] === 'service-object') return w[1] === 'object' ? (services(d, w[2], proto, depth + 1) ?? []) : [w.slice(1).filter((x) => x !== 'destination').join(' ')];
    return [];
  });
}

// ---------------------------------------------------------------------------
// access lists: a line with objects becomes several simple lines
// ---------------------------------------------------------------------------
export function compileLine(d: Device, text: string): AclEntry[] | { error: string } {
  const t = text.trim().split(/\s+/);
  let i = 0;
  const err = (m: string) => ({ error: m });
  if (t[0] === 'remark') return [{ seq: 0, action: 'permit', proto: 'ip', src: '0.0.0.0', srcWild: '0.0.0.0', dst: '0.0.0.0', dstWild: '0.0.0.0', remark: t.slice(1).join(' '), hits: 0 }];
  const std = t[0] === 'standard';
  if (t[0] === 'extended' || std) i++;
  const action = t[i++];
  if (action !== 'permit' && action !== 'deny') return err('ERROR: % Invalid input detected: permit or deny expected');
  const ANY: Net = { ip: '0.0.0.0', wild: '255.255.255.255' };
  const addr = (): Net[] | { error: string } => {
    const w = t[i++];
    if (w === undefined) return err('ERROR: % Incomplete command');
    if (/^any[46]?$/.test(w)) return [ANY];
    if (w === 'host') return isIp(t[i]) ? [{ ip: t[i++], wild: '0.0.0.0' }] : err('ERROR: % Invalid Hostname');
    if (w === 'object' || w === 'object-group') {
      const n = objNets(d, t[i++] ?? '');
      return n ?? err(`ERROR: ${w === 'object' ? 'object' : 'specified object group'} <${t[i - 1] ?? ''}> not found`);
    }
    if (w === 'interface') {
      const f = named(d, t[i++]);
      return f?.ip ? [{ ip: f.ip, wild: '0.0.0.0' }] : err(`ERROR: interface <${t[i - 1]}> does not exist or has no address`);
    }
    if (isIp(w) && isIp(t[i])) {
      const m = t[i++];
      if (m.startsWith('0.') && m !== '0.0.0.0') return err(`ERROR: IP address,mask <${w},${m}> doesn't pair\n! PacketShala hint: an ASA uses subnet masks (255.255.255.0), not wildcard masks (0.0.0.255)`);
      return [{ ip: networkOf(w, m), wild: wildOf(m) }];
    }
    return err(`ERROR: % Invalid input detected: "${w}"`);
  };
  if (std) {
    const n = addr();
    return 'error' in n ? n : n.map((x) => ({ seq: 0, action, proto: 'ip', src: '0.0.0.0', srcWild: '255.255.255.255', dst: x.ip, dstWild: x.wild, hits: 0 }));
  }
  let svcs: string[];
  let proto = t[i++];
  if (!proto) return err('ERROR: % Incomplete command');
  if (proto === 'object' || proto === 'object-group') {
    const s = services(d, t[i++] ?? '');
    if (!s) return err(`ERROR: specified object group <${t[i - 1] ?? ''}> not found`);
    svcs = s;
    proto = '';
  } else svcs = [proto];
  const port = (): string[] | { error: string } => {
    const w = t[i];
    if (w === 'eq' || w === 'gt' || w === 'lt' || w === 'neq') return [t.slice(i, (i += 2)).join(' ')];
    if (w === 'range') return [t.slice(i, (i += 3)).join(' ')];
    if (w === 'object-group' && services(d, t[i + 1] ?? '', proto) && (proto === 'tcp' || proto === 'udp')) {
      i += 2;
      return services(d, t[i - 1], proto)!.filter((x) => x.startsWith(`${proto} `)).map((x) => x.slice(proto.length + 1));
    }
    return [''];
  };
  const src = addr();
  if ('error' in src) return src;
  const sp = proto === 'tcp' || proto === 'udp' ? port() : [''];
  if ('error' in sp) return sp;
  const dst = addr();
  if ('error' in dst) return dst;
  const dp = proto === 'tcp' || proto === 'udp' ? port() : proto === 'icmp' && t[i] && !/^(log|inactive|time-range)$/.test(t[i]) ? [t[i++]] : [''];
  if ('error' in dp) return dp;
  const rest = t.slice(i);
  const off = rest.includes('inactive');
  const out: AclEntry[] = [];
  for (const s of svcs) {
    const [p, ...own] = s.split(' ');
    for (const a of src)
      for (const x of sp)
        for (const b of dst)
          for (const y of dp) {
            const e = parseAclEntry('extended', `${action} ${p} ${a.ip} ${a.wild} ${x} ${b.ip} ${b.wild} ${own.join(' ') || y}`, 0);
            if ('error' in e) return err(`ERROR: ${e.error}`);
            if (off) e.off = true;
            if (rest.includes('log')) e.log = true;
            out.push(e);
          }
  }
  return out;
}

// ---------------------------------------------------------------------------
// translation for the simulation; called before every calculation
// ---------------------------------------------------------------------------
export function syncAsa(d: Device): void {
  const o = d.ios;
  const a = o?.asa;
  if (!o || !a) return;
  const old = o.acls;
  o.acls = Object.fromEntries(Object.entries(old).filter(([n]) => !n.startsWith('__asa') && !old[n].asa));
  for (const l of a.acls) {
    const entries: AclEntry[] = [];
    l.lines.forEach((text, k) => {
      const e = compileLine(d, text);
      if ('error' in e) return;
      for (const x of e) entries.push({ ...x, seq: k + 1, hits: old[l.name]?.entries[entries.length]?.hits ?? 0 });
    });
    o.acls[l.name] = { name: l.name, type: 'extended', numbered: false, entries, asa: true };
  }
  for (const i of d.interfaces) i.nat = undefined;
  o.nat = { statics: [], dynamics: [], pools: {} };
  const side = (names: string, nat: 'inside' | 'outside') => {
    for (const i of d.interfaces) if (i.zone && (names === 'any' ? nat === 'inside' && !i.nat : i.zone.toLowerCase() === names.toLowerCase()) && i.nat !== 'outside') i.nat = nat;
  };
  // twice NAT with the same address on both sides: no translation (VPN traffic)
  const free: AclEntry[] = [];
  const nets = (n: string): Net[] => (n === 'any' ? [{ ip: '0.0.0.0', wild: '255.255.255.255' }] : (objNets(d, n) ?? []));
  const rule = (name: string, src: Net[], out: string) => {
    o.acls[name] = { name, type: 'extended', numbered: false, asa: true, entries: [...free, ...src.map((s) => ({ seq: 0, action: 'permit' as const, proto: 'ip', src: s.ip, srcWild: s.wild, dst: '0.0.0.0', dstWild: '255.255.255.255', hits: 0 }))] };
    const f = named(d, out);
    return f?.name;
  };
  for (const r of a.nat) if (!r.dynamic && r.real === r.mapped) for (const s of nets(r.real)) for (const x of r.dst ? nets(r.dst) : nets('any')) free.push({ seq: 0, action: 'deny', proto: 'ip', src: s.ip, srcWild: s.wild, dst: x.ip, dstWild: x.wild, hits: 0 });
  for (const r of [...a.nat.map((x, k) => ({ n: `__asa_nat${k}`, ...x })), ...a.objs.filter((x) => x.nat).map((x) => ({ n: `__asa_${x.name}`, in: x.nat!.in, out: x.nat!.out, real: x.name, mapped: x.nat!.to, dynamic: x.nat!.dynamic, svc: x.nat!.svc, dst: undefined }))]) {
    if (!r.dynamic && r.real === r.mapped) continue;
    side(r.out, 'outside');
    side(r.in, 'inside');
    const target = r.mapped === 'interface' ? 'interface' : isIp(r.mapped) ? r.mapped : undefined;
    if (r.dynamic) {
      const f = rule(r.n, nets(r.real), r.out);
      if (target === 'interface') f && o.nat.dynamics.push({ acl: r.n, iface: f, overload: true });
      else {
        const p = a.objs.find((x) => x.name === r.mapped);
        const [x, y] = target ? [target, target] : p?.kind === 'host' ? [p.a!, p.a!] : p?.kind === 'range' ? [p.a!, p.b!] : p?.a ? [p.a, broadcastOf(p.a, p.b!)] : [];
        if (x) o.nat.pools[r.n] = { start: x, end: y!, mask: '255.255.255.255' };
        if (x) o.nat.dynamics.push({ acl: r.n, pool: r.n, overload: x === y });
      }
      continue;
    }
    const real = a.objs.find((x) => x.name === r.real);
    if (!real?.a) continue;
    const svc = 'svc' in r ? (r.svc as { proto: string; real: number; mapped: number } | undefined) : undefined;
    const g = target === 'interface' ? '' : (target ?? a.objs.find((x) => x.name === r.mapped)?.a);
    if (g === undefined) continue;
    if (svc) o.nat.statics.push({ local: real.a, global: g, proto: svc.proto as 'tcp', lport: svc.real, gport: svc.mapped, ...(target === 'interface' ? { iface: named(d, r.out)?.name } : {}) });
    else if (g) o.nat.statics.push({ local: real.a, global: g });
  }
  // DHCP server
  const dh = a.dhcpd;
  o.dhcpPools = [];
  o.dhcpExcluded = [];
  for (const n of dh.on) {
    const [i, r] = [named(d, n), dh.ranges[n]];
    if (!i?.ip || !i.mask || !r) continue;
    const net = networkOf(i.ip, i.mask);
    o.dhcpPools.push({ name: n, network: net, mask: i.mask, defaultRouter: i.ip, dns: dh.dns?.[0] ?? (dh.auto ? d.interfaces.find((x) => x.lease?.dns)?.lease?.dns : undefined), dnsMore: dh.dns?.slice(1), domain: dh.domain, leaseTime: [0, 0, Math.max(1, Math.round((dh.lease ?? 3600) / 60))] });
    if (ipToInt(r[0]) > ipToInt(net)) o.dhcpExcluded.push({ start: net, end: intToIp(ipToInt(r[0]) - 1) });
    o.dhcpExcluded.push({ start: intToIp(ipToInt(r[1]) + 1), end: broadcastOf(i.ip, i.mask) });
  }
  // IKE keys of the tunnel groups
  if (o.crypto) o.crypto.keys = a.tunnels.filter((t) => t.key !== undefined && isIp(t.name)).map((t) => ({ key: t.key!, ip: t.name }));
}

// ---------------------------------------------------------------------------
// may a packet pass?
// ---------------------------------------------------------------------------
export function asaCheck(d: Device, inIf: Iface, outIf: Iface, pkt: Packet, real: Packet, vpn: boolean, count: boolean): { permit: boolean; text: string } {
  const a = d.ios!.asa!;
  const yes = (text: string) => ({ permit: true, text });
  const no = (text: string) => ({ permit: false, text });
  if (!inIf.zone || !outIf.zone) return no(`the interface ${(!inIf.zone ? inIf : outIf).name} has no name ("nameif ..."), so the ASA passes nothing there`);
  const icmp = pkt.proto === 'icmp';
  if (pkt.reply && !icmp) return yes('the connection is in the connection table, so the answer may pass');
  const answer = icmp && (pkt.reply || (pkt.icmpType !== undefined && pkt.icmpType !== 'echo'));
  if (answer && a.inspect.includes('icmp')) return yes('"inspect icmp": this is the answer to a ping from inside');
  if (vpn) return yes('it came out of a VPN tunnel ("sysopt connection permit-vpn" is the default)');
  const hint = answer ? '. The ASA does not remember pings by default: "policy-map global_policy", "class inspection_default", "inspect icmp"' : '';
  const [li, lo] = [inIf.securityLevel ?? 0, outIf.securityLevel ?? 0];
  const own = a.access.find((x) => x.dir === 'in' && x.iface?.toLowerCase() === inIf.zone!.toLowerCase()) ?? a.access.find((x) => x.dir === 'global');
  let text: string;
  if (own) {
    const r = evalAcl(d.ios!.acls, own.acl, real, count);
    if (!r.permit || r.missing) return no(`access-list ${own.acl} on ${inIf.zone} ${r.entry ? 'denies it' : 'has no line that permits it (implicit deny)'}${hint}`);
    text = `access-list ${own.acl} on ${inIf.zone} permits it`;
  } else if (inIf === outIf) {
    if (!a.same.includes('intra-interface')) return no(`it would leave by the interface it came in ("same-security-traffic permit intra-interface")`);
    text = 'same interface, allowed by "same-security-traffic permit intra-interface"';
  } else if (li === lo) {
    if (!a.same.includes('inter-interface')) return no(`${inIf.zone} and ${outIf.zone} have the same security level ${li} ("same-security-traffic permit inter-interface")`);
    text = `same security level ${li}, allowed by "same-security-traffic"`;
  } else if (li < lo) return no(`from the security level ${li} (${inIf.zone}) to the higher level ${lo} (${outIf.zone}) nothing may pass without an access-list${hint}`);
  else text = `from the security level ${li} (${inIf.zone}) to the lower level ${lo} (${outIf.zone})`;
  const out = a.access.find((x) => x.dir === 'out' && x.iface?.toLowerCase() === outIf.zone!.toLowerCase());
  if (out && !evalAcl(d.ios!.acls, out.acl, real, count).permit) return no(`access-list ${out.acl} for outgoing packets on ${outIf.zone} denies it`);
  return yes(text);
}
/** packets for the ASA itself */
export function asaSelf(d: Device, inIf: Iface, pkt: Packet): string | undefined {
  const a = d.ios!.asa!;
  if (pkt.reply) return undefined;
  if (inIf.ip !== pkt.dst) return `an ASA answers only on the interface where the packet comes in, and ${pkt.dst} is on another one`;
  if (pkt.proto !== 'tcp') return undefined;
  const kind = pkt.dport === 22 ? 'ssh' : pkt.dport === 23 ? 'telnet' : pkt.dport === 443 ? 'http' : undefined;
  if (!kind) return undefined;
  if (kind === 'http' && !a.httpOn) return '"http server enable" is missing';
  if (kind === 'telnet' && (inIf.securityLevel ?? 0) === 0) return 'an ASA accepts no Telnet on the interface with the lowest security level';
  return a.mgmt.some((m) => m.kind === kind && m.iface.toLowerCase() === inIf.zone?.toLowerCase() && networkOf(pkt.src, m.mask) === networkOf(m.ip, m.mask)) ? undefined : `${pkt.src} may not manage the ASA: "${kind} ${networkOf(pkt.src, '255.255.255.0')} 255.255.255.0 ${inIf.zone ?? 'inside'}" is missing`;
}
export const objText = (o: AsaObject): string[] => (o.kind === 'service' ? (o.svc ? [` service ${o.svc.replace(/^(\w+) /, '$1 destination ')}`] : []) : o.a ? [` ${o.kind} ${o.a}${o.b ? ` ${o.b}` : ''}`] : []);
export const upTime = (topo: Topology): number => Math.floor(netTime(topo) / 1000);
