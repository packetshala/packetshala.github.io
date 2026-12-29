// CLI for static port forwarding (NAT), STP root / loop guard, VTP, SPAN, IPv6 access lists and DHCPv6.
import { stpGroups } from '../stp';
import type { Dhcp6Pool, Iface, IosConfig } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { PORT_NAMES } from '../acl';
import { entry6Text, parseAcl6 } from '../acl6';
import { addrsOf, getState6, linkLocalOf, path6 } from '../compute6';
import { getState } from '../compute';
import { findIface, isSwitchType, shortIfName } from '../devices';
import { fmt6, isLinkLocal, parse6, parseCidr6, prefix6 } from '../ip6';
import { key } from '../l2';
import { vtpMode, vtpPassword } from '../vtp';

const EXEC = 'user,priv';
const IFM = 'if,subif,ifrange';
const SW = 'switch,l3switch';
const RT = 'router,l3switch,firewall';
const str = (a: Args, k: string) => a[k] as string;
const bump = (c: CliCtx) => c.topo.rev++;
const ios = (c: CliCtx) => c.d.ios!;
const ifs = (c: CliCtx): Iface[] => c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);
const pad = (s: string | number, n: number) => (String(s).length >= n ? s + ' ' : String(s).padEnd(n));

/** keep one stored line per keyword */
function setLine(c: CliCtx, re: RegExp, line?: string) {
  const o = ios(c);
  o.extraLines = o.extraLines.filter((l) => !re.test(l));
  if (line) o.extraLines.push(line);
  bump(c);
}

// ---------------------------------------------------------------------------
function registerNat(cmd: Reg) {
  const add = (c: CliCtx, a: Args, to: { global?: string; iface?: string }) => {
    const proto = str(a, 'pr') as 'tcp' | 'udp';
    const n = ios(c).nat;
    const gport = Number(a.gp);
    const clash = n.statics.find((s) => s.proto === proto && s.gport === gport && s.iface === to.iface && (to.iface || s.global === to.global) && s.local !== str(a, 'l'));
    if (clash) return void c.out.push(`% Port ${gport} is already used by the static translation to ${clash.local}`);
    n.statics = n.statics.filter((s) => !(s.proto === proto && s.gport === gport && s.iface === to.iface && (to.iface || s.global === to.global)));
    n.statics.push({ local: str(a, 'l'), global: to.global ?? '', proto, lport: Number(a.lp), gport, ...(to.iface ? { iface: to.iface } : {}) });
    bump(c);
  };
  const del = (c: CliCtx, a: Args) => {
    const n = ios(c).nat;
    const before = n.statics.length;
    n.statics = n.statics.filter((s) => !(s.proto === str(a, 'pr') && s.local === str(a, 'l') && s.lport === Number(a.lp) && s.gport === Number(a.gp)));
    if (n.statics.length === before) return void c.out.push('%Translation not found');
    // the open connections of this rule are removed with it
    c.d.runtime.nat = c.d.runtime.nat.filter((e) => !(e.insideLocal === `${str(a, 'l')}:${Number(a.lp)}` && e.insideGlobal.endsWith(`:${Number(a.gp)}`)));
    bump(c);
  };
  const base = 'ip nat inside source static {tcp|udp}:pr <ip:l> <num:lp:1-65535>';
  const face = (c: CliCtx, a: Args) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    add(c, a, { iface: i.name });
  };
  cmd('config', `${base} <ip:g> <num:gp:1-65535>`, (c, a) => add(c, a, { global: str(a, 'g') }), { devs: RT });
  cmd('config', `${base} <ip:g> <num:gp:1-65535> extendable`, (c, a) => add(c, a, { global: str(a, 'g') }), { devs: RT });
  cmd('config', `${base} interface <if:if> <num:gp:1-65535>`, face, { devs: RT });
  cmd('config', `no ${base} <ip:g> <num:gp:1-65535>`, del, { devs: RT });
  cmd('config', `no ${base} <ip:g> <num:gp:1-65535> extendable`, del, { devs: RT });
  cmd('config', `no ${base} interface <if:if> <num:gp:1-65535>`, del, { devs: RT });
}

// ---------------------------------------------------------------------------
function registerSwitching(cmd: Reg) {
  const each = (f: (i: Iface, a: Args) => void) => (c: CliCtx, a: Args) => {
    for (const i of ifs(c)) f(i, a);
    bump(c);
  };
  cmd(IFM, 'spanning-tree guard {root|loop|none}:g', each((i, a) => void (i.stpGuard = str(a, 'g') === 'none' ? undefined : (str(a, 'g') as 'root'))), { devs: SW });
  cmd(IFM, 'no spanning-tree guard', each((i) => void (i.stpGuard = undefined)), { devs: SW });
  cmd(IFM, 'spanning-tree bpdufilter {enable|disable}:x', (c, a) => {
    const on = str(a, 'x') === 'enable';
    for (const i of ifs(c)) i.bpdufilter = on || undefined;
    if (on) c.out.push('%Warning: this port neither sends nor reads BPDUs any more. A cable to another switch can create a loop.');
    bump(c);
  }, { devs: SW });
  cmd(IFM, 'no spanning-tree bpdufilter', each((i) => void (i.bpdufilter = undefined)), { devs: SW });
  cmd(EXEC, 'show spanning-tree inconsistentports', (c) => {
    const st = getState(c.topo);
    const L = ['Name                 Interface                Inconsistency', '-------------------- ------------------------ ------------------'];
    const text = { PVID_Inc: 'Port VLAN ID Mismatch', ROOT_Inc: 'Root Inconsistent', LOOP_Inc: 'Loop Inconsistent', PVST_Inc: 'PVST Sim. Inconsistent' };
    let n = 0;
    for (const g of stpGroups(st, c.d)) {
      for (const p of g.info.bridges.get(c.d.id)!.ports) {
        if (!p.inconsistent) continue;
        n++;
        L.push(`${pad(g.name, 21)}${pad(p.port, 25)}${text[p.why ?? 'PVID_Inc']}`);
      }
    }
    c.out.push('', ...L, '', `Number of inconsistent ports (segments) in the system : ${n}`);
  }, { devs: SW });

  // ---- VTP
  const NAMES: Record<string, string> = { server: 'Server', client: 'Client', transparent: 'Transparent', off: 'Off' };
  cmd('config', 'vtp mode {server|client|transparent|off}:m', (c, a) => {
    const m = str(a, 'm');
    if (vtpMode(c.d) === m) return void c.out.push(`Device mode already VTP ${m.toUpperCase()}.`);
    ios(c).vtpMode = m === 'server' ? undefined : m;
    if (m === 'transparent' || m === 'off') ios(c).vtpRev = 0;
    c.out.push(`Setting device to VTP ${NAMES[m]} mode for VLANS.`);
    bump(c);
  }, { devs: SW });
  cmd('config', 'no vtp mode', (c) => {
    ios(c).vtpMode = undefined;
    c.out.push('Setting device to VTP Server mode for VLANS.');
    bump(c);
  }, { devs: SW });
  cmd('config', 'vtp domain <word:d>', (c, a) => {
    const old = ios(c).vtpDomain;
    if (old === str(a, 'd')) return void c.out.push(`Domain name already set to ${old}.`);
    ios(c).vtpDomain = str(a, 'd');
    ios(c).vtpRev = 0;
    c.out.push(`Changing VTP domain name from ${old ?? 'NULL'} to ${str(a, 'd')}`);
    bump(c);
  }, { devs: SW });
  cmd('config', 'vtp password <word:p>', (c, a) => {
    setLine(c, /^__vtp_password /, `__vtp_password ${str(a, 'p')}`);
    c.out.push(`Setting device VTP password to ${str(a, 'p')}`);
  }, { devs: SW });
  cmd('config', 'no vtp password', (c) => {
    setLine(c, /^__vtp_password /);
    c.out.push('Clearing device VTP password.');
  }, { devs: SW });
  cmd('config', 'vtp version <num:v:1-2>', (c, a) => setLine(c, /^__vtp_version /, `__vtp_version ${a.v}`), { devs: SW });
  cmd('config', 'vtp pruning', (c) => c.out.push('% PacketShala note: VTP pruning is not simulated; use "switchport trunk allowed vlan" to limit the VLANs of a trunk.'), { devs: SW, approx: true });
  cmd(EXEC, 'show vtp status', (c) => {
    getState(c.topo); // take over what the other switches announce
    const o = ios(c);
    const mac = c.d.interfaces.find((i) => i.mac)?.mac ?? '0000.0000.0000';
    const ver = o.extraLines.find((l) => l.startsWith('__vtp_version '))?.slice(14) ?? '1';
    c.out.push(
      'VTP Version capable             : 1 to 2',
      `VTP version running             : ${ver}`,
      `VTP Domain Name                 : ${o.vtpDomain ?? ''}`,
      'VTP Pruning Mode                : Disabled',
      'VTP Traps Generation            : Disabled',
      `Device ID                       : ${mac}`,
      '',
      'Feature VLAN:',
      '--------------',
      `VTP Operating Mode                : ${NAMES[vtpMode(c.d)]}`,
      'Maximum VLANs supported locally   : 255',
      `Number of existing VLANs          : ${Object.keys(o.vlans).filter((v) => Number(v) < 1002).length + 4}`,
      `Configuration Revision            : ${o.vtpRev ?? 0}`,
      ...vtpHints(c),
    );
  }, { devs: SW });
  cmd(EXEC, 'show vtp password', (c) => {
    const p = vtpPassword(c.d);
    c.out.push(p ? `VTP Password: ${p}` : 'The VTP password is not configured.');
  }, { devs: SW });

  // ---- SPAN: the configuration is kept, copied frames are not simulated
  const span = '% PacketShala note: the SPAN session is stored and shown, but the copied frames are not simulated.';
  cmd('config', 'monitor session <num:n:1-66> source interface <rest:x>', (c, a) => {
    const m = /^(.+?)(?:\s+(both|rx|tx))?$/i.exec(str(a, 'x').trim())!;
    const i = findIface(c.d, m[1].replace(/\s+/g, ''));
    if (!i) return void c.out.push('% Invalid interface');
    setLine(c, new RegExp(`^monitor session ${a.n} source interface ${i.name}( |$)`), `monitor session ${a.n} source interface ${i.name}${m[2] ? ' ' + m[2].toLowerCase() : ''}`);
    c.out.push(span);
  }, { devs: SW, approx: true });
  cmd('config', 'monitor session <num:n:1-66> source vlan <vlist:v>', (c, a) => {
    setLine(c, new RegExp(`^monitor session ${a.n} source vlan `), `monitor session ${a.n} source vlan ${str(a, 'v')}`);
    c.out.push(span);
  }, { devs: SW, approx: true });
  cmd('config', 'monitor session <num:n:1-66> destination interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    setLine(c, new RegExp(`^monitor session ${a.n} destination `), `monitor session ${a.n} destination interface ${i.name}`);
  }, { devs: SW, approx: true });
  cmd('config', 'no monitor session <num:n:1-66>', (c, a) => setLine(c, new RegExp(`^monitor session ${a.n} `)), { devs: SW, approx: true });
  const showSpan = (c: CliCtx, only?: string) => {
    const ids = [...new Set(ios(c).extraLines.filter((l) => l.startsWith('monitor session ')).map((l) => l.split(' ')[2]))].filter((x) => !only || x === only).sort();
    if (!ids.length) return void c.out.push('No SPAN configuration is present in the system.');
    for (const id of ids) {
      const l = ios(c).extraLines.filter((x) => x.startsWith(`monitor session ${id} `));
      const src = l.filter((x) => x.includes(' source interface ')).map((x) => x.split(' source interface ')[1].split(' '));
      const vl = l.find((x) => x.includes(' source vlan '));
      const dst = l.find((x) => x.includes(' destination '))?.split(' destination interface ')[1];
      c.out.push(`Session ${id}`, '---------', 'Type                     : Local Session');
      if (src.length) c.out.push('Source Ports             :', ...src.map(([p, d]) => `    ${pad(d === 'rx' ? 'RX Only' : d === 'tx' ? 'TX Only' : 'Both', 21)}: ${shortIfName(p)}`));
      if (vl) c.out.push(`Source VLANs             : ${vl.split(' source vlan ')[1]}`);
      c.out.push(`Destination Ports        : ${dst ? shortIfName(dst) : '(none)'}`, '    Encapsulation        : Native', '          Ingress        : Disabled', '');
    }
  };
  cmd(EXEC, 'show monitor', (c) => showSpan(c), { devs: SW, approx: true });
  cmd(EXEC, 'show monitor session <num:n:1-66>', (c, a) => showSpan(c, String(Number(a.n))), { devs: SW, approx: true });
}

/** why a neighbour switch does not take the VLAN list */
function vtpHints(c: CliCtx): string[] {
  const st = getState(c.topo);
  const L: string[] = [];
  const me = c.d;
  for (const i of me.interfaces) {
    if (!i.switchport || st.oper.get(key(me.id, i.name))?.mode !== 'trunk' || !st.up.get(key(me.id, i.name))?.line) continue;
    for (const l of st.byEnd.get(key(me.id, i.name)) || []) {
      const e = l.a.device === me.id ? l.b : l.a;
      const p = c.topo.devices[e.device];
      if (!isSwitchType(p.type) || !p.ios) continue;
      if (vtpMode(me) === 'transparent' || vtpMode(p) === 'transparent') continue;
      const [a, b] = [ios(c).vtpDomain, p.ios.vtpDomain];
      if (a && b && a !== b) L.push(`! PacketShala: ${p.name} is in another VTP domain (${b}) - no VLANs are exchanged`);
      else if (a && b && vtpPassword(me) !== vtpPassword(p)) L.push(`! PacketShala: the VTP password of ${p.name} is different - its VLAN list is refused (MD5 digest mismatch)`);
    }
  }
  return L;
}

// ---------------------------------------------------------------------------
function registerAcl6(cmd: Reg) {
  cmd('config', 'ipv6 access-list <word:n>', (c, a) => {
    if (/^\d/.test(str(a, 'n'))) return void c.out.push('% Invalid access list name: an IPv6 ACL always has a name that starts with a letter');
    const o = ios(c);
    o.acl6 = o.acl6 || {};
    o.acl6[str(a, 'n')] = o.acl6[str(a, 'n')] || [];
    c.s.sub = str(a, 'n');
    c.s.setMode('acl6');
    bump(c);
  }, { devs: RT });
  cmd('config', 'no ipv6 access-list <word:n>', (c, a) => {
    if (ios(c).acl6) delete ios(c).acl6![str(a, 'n')];
    bump(c);
  }, { devs: RT });
  const list = (c: CliCtx) => (ios(c).acl6 = ios(c).acl6 || {})[c.s.sub] || (ios(c).acl6![c.s.sub] = []);
  const put = (c: CliCtx, text: string, seq?: number) => {
    const l = list(c);
    const e = parseAcl6(text, seq ?? Math.max(0, ...l.map((x) => x.seq)) + 10, PORT_NAMES);
    if (typeof e === 'string') return void c.out.push(e);
    const same = l.find((x) => entry6Text(x) === entry6Text(e));
    if (same && same.seq !== e.seq) return;
    ios(c).acl6![c.s.sub] = [...l.filter((x) => x.seq !== e.seq), e].sort((x, y) => x.seq - y.seq);
    bump(c);
  };
  cmd('acl6', '{permit|deny}:x <rest:r>', (c, a) => put(c, `${str(a, 'x')} ${str(a, 'r')}`));
  cmd('acl6', 'sequence <num:s:1-4294967294> {permit|deny}:x <rest:r>', (c, a) => put(c, `${str(a, 'x')} ${str(a, 'r')}`, Number(a.s)));
  cmd('acl6', 'remark <rest:r>', (c, a) => {
    const l = list(c);
    l.push({ seq: Math.max(0, ...l.map((x) => x.seq)) + 10, action: 'permit', proto: 'ipv6', src: 'any', dst: 'any', remark: str(a, 'r'), hits: 0 });
    bump(c);
  });
  cmd('acl6', 'no {permit|deny}:x <rest:r>', (c, a) => {
    const e = parseAcl6(`${str(a, 'x')} ${str(a, 'r')}`, 0, PORT_NAMES);
    if (typeof e === 'string') return void c.out.push(e);
    ios(c).acl6![c.s.sub] = list(c).filter((x) => entry6Text(x) !== entry6Text(e));
    bump(c);
  });
  cmd('acl6', 'no sequence <num:s:1-4294967294>', (c, a) => {
    ios(c).acl6![c.s.sub] = list(c).filter((x) => x.seq !== Number(a.s));
    bump(c);
  });
  cmd(IFM, 'ipv6 traffic-filter <word:n> {in|out}:d', (c, a) => {
    for (const i of ifs(c)) i[str(a, 'd') === 'in' ? 'acl6In' : 'acl6Out'] = str(a, 'n');
    if (!ios(c).acl6?.[str(a, 'n')]) c.out.push(`! PacketShala note: the IPv6 access list "${str(a, 'n')}" does not exist yet - until then everything passes.`);
    bump(c);
  }, { devs: RT });
  cmd(IFM, 'no ipv6 traffic-filter <word:n> {in|out}:d', (c, a) => {
    for (const i of ifs(c)) i[str(a, 'd') === 'in' ? 'acl6In' : 'acl6Out'] = undefined;
    bump(c);
  }, { devs: RT });
  cmd(IFM, 'ipv6 access-group <rest:x>', (c) => c.out.push("% Invalid input detected at '^' marker.", '! PacketShala: an IPv6 ACL is applied with "ipv6 traffic-filter NAME in|out"'), { devs: RT });
  const show = (c: CliCtx, only?: string) => {
    for (const [n, l] of Object.entries(ios(c).acl6 || {})) {
      if (only && n !== only) continue;
      c.out.push(`IPv6 access list ${n}`);
      for (const e of l) c.out.push(`    ${entry6Text(e)}${e.hits ? ` (${e.hits} match${e.hits > 1 ? 'es' : ''})` : ''} sequence ${e.seq}`);
    }
  };
  cmd(EXEC, 'show ipv6 access-list', (c) => show(c), { devs: RT });
  cmd(EXEC, 'show ipv6 access-list <word:n>', (c, a) => show(c, str(a, 'n')), { devs: RT });
  cmd('priv', 'clear ipv6 access-list', (c) => {
    for (const l of Object.values(ios(c).acl6 || {})) for (const e of l) e.hits = 0;
  }, { devs: RT });
}

// ---------------------------------------------------------------------------
function registerDhcp6(cmd: Reg) {
  const pools = (c: CliCtx) => (ios(c).dhcp6Pools = ios(c).dhcp6Pools || []);
  cmd('config', 'ipv6 dhcp pool <word:n>', (c, a) => {
    if (!pools(c).some((p) => p.name === str(a, 'n'))) pools(c).push({ name: str(a, 'n') });
    c.s.sub = str(a, 'n');
    c.s.setMode('dhcp6');
    bump(c);
  }, { devs: RT });
  cmd('config', 'no ipv6 dhcp pool <word:n>', (c, a) => {
    ios(c).dhcp6Pools = pools(c).filter((p) => p.name !== str(a, 'n'));
    bump(c);
  }, { devs: RT });
  const pool = (pattern: string, f: (p: Dhcp6Pool, a: Args) => string | void) =>
    cmd('dhcp6', pattern, (c, a) => {
      const p = pools(c).find((x) => x.name === c.s.sub);
      const e = p && f(p, a);
      if (e) c.out.push(e);
      bump(c);
    });
  const prefix = (p: Dhcp6Pool, a: Args) => {
    const x = parseCidr6(str(a, 'p'));
    if (!x) return '% Invalid IPv6 prefix - use the form 2001:DB8:1::/64';
    p.prefix = `${fmt6(prefix6(x.addr, x.len))}/${x.len}`;
  };
  pool('address prefix <word:p>', prefix);
  pool('address prefix <word:p> lifetime <rest:x>', prefix);
  pool('no address prefix', (p) => void (p.prefix = undefined));
  pool('no address prefix <word:p>', (p) => void (p.prefix = undefined));
  pool('dns-server <word:ip>', (p, a) => {
    const n = parse6(str(a, 'ip'));
    if (n === null) return '% Invalid IPv6 address';
    p.dns = [...(p.dns || []).filter((x) => x !== fmt6(n)), fmt6(n)];
  });
  pool('no dns-server <word:ip>', (p, a) => void (p.dns = (p.dns || []).filter((x) => parse6(x) !== parse6(str(a, 'ip')))));
  pool('domain-name <word:d>', (p, a) => void (p.domain = str(a, 'd')));
  pool('no domain-name', (p) => void (p.domain = undefined));

  const face = (pattern: string, f: (i: Iface, a: Args) => string | void, devs = RT) =>
    cmd(IFM, pattern, (c, a) => {
      for (const i of ifs(c)) {
        const e = f(i, a);
        if (e) {
          c.out.push(e);
          break;
        }
      }
      bump(c);
    }, { devs });
  cmd(IFM, 'ipv6 dhcp server <word:n>', (c, a) => {
    for (const i of ifs(c)) i.dhcp6Server = str(a, 'n');
    if (!ios(c).dhcp6Pools?.some((p) => p.name === str(a, 'n'))) c.out.push(`! PacketShala note: the DHCPv6 pool "${str(a, 'n')}" does not exist yet (ipv6 dhcp pool ${str(a, 'n')})`);
    bump(c);
  }, { devs: RT });
  face('no ipv6 dhcp server', (i) => void (i.dhcp6Server = undefined));
  face('no ipv6 dhcp server <word:n>', (i) => void (i.dhcp6Server = undefined));
  face('ipv6 dhcp relay destination <word:ip>', (i, a) => {
    const n = parse6(str(a, 'ip'));
    if (n === null || isLinkLocal(n)) return '% Invalid IPv6 address - give the global address of the DHCPv6 server';
    i.dhcp6Relay = fmt6(n);
  });
  face('no ipv6 dhcp relay destination', (i) => void (i.dhcp6Relay = undefined));
  face('no ipv6 dhcp relay destination <word:ip>', (i) => void (i.dhcp6Relay = undefined));
  face('ipv6 nd managed-config-flag', (i) => void (i.ndManaged = true));
  face('no ipv6 nd managed-config-flag', (i) => void (i.ndManaged = undefined));
  face('ipv6 nd other-config-flag', (i) => void (i.ndOther = true));
  face('no ipv6 nd other-config-flag', (i) => void (i.ndOther = undefined));
  face('ipv6 nd prefix default no-autoconfig', (i) => void (i.ndNoAuto = true));
  // with the lifetimes: "ipv6 nd prefix default 14400 14400 no-autoconfig"
  face('ipv6 nd prefix default <num:v:0-4294967295> <num:p:0-4294967295> no-autoconfig', (i) => void (i.ndNoAuto = true));
  face('no ipv6 nd prefix default', (i) => void (i.ndNoAuto = undefined));
  face('no ipv6 nd prefix default no-autoconfig', (i) => void (i.ndNoAuto = undefined));

  cmd(EXEC, 'show ipv6 dhcp pool', (c) => {
    const s6 = getState6(c.topo);
    for (const p of ios(c).dhcp6Pools || []) {
      const used = [...s6.dhcp.values()].filter((l) => l.server === c.d.id && l.pool === p.name && l.addr !== undefined).length;
      c.out.push(`DHCPv6 pool: ${p.name}`);
      if (p.prefix) c.out.push(`  Address allocation prefix: ${p.prefix} valid 172800 preferred 86400 (${used} in use, 0 conflicts)`);
      for (const x of p.dns || []) c.out.push(`  DNS server: ${x}`);
      if (p.domain) c.out.push(`  Domain name: ${p.domain}`);
      if (p.pdPool) {
        const lp = ios(c).prefixPools?.find((x) => x.name === p.pdPool);
        c.out.push(`  Prefix pool: ${p.pdPool}`, `               preferred lifetime 604800, valid lifetime 2592000`, ...(lp ? [`               ${lp.prefix}, prefixes of /${lp.len}`] : ['! PacketShala: this pool does not exist (ipv6 local pool ...)']));
      }
      c.out.push(`  Active clients: ${used + s6.pd.filter((x) => x.server === c.d.id && x.pool === p.name).length}`);
    }
  }, { devs: RT });
  cmd(EXEC, 'show ipv6 dhcp binding', (c) => {
    const s6 = getState6(c.topo);
    for (const l of s6.dhcp.values()) {
      if (l.server !== c.d.id || l.addr === undefined) continue;
      const mac = (findIface(c.topo.devices[l.host], l.iface)?.mac ?? '').replace(/\./g, '').toUpperCase();
      c.out.push(`Client: ${fmt6(l.ll)}${l.relay ? ` (via relay ${c.topo.devices[l.relay].name})` : ''}`, `  DUID: 00030001${mac}`, '  Username : unassigned', '  VRF : default', '  IA NA: IA ID 0x00040001, T1 43200, T2 69120', `    Address: ${fmt6(l.addr)}`, '            preferred lifetime 86400, valid lifetime 172800');
    }
    for (const x of s6.pd) {
      if (x.server !== c.d.id) continue;
      const cl = c.topo.devices[x.client];
      const mac = (cl.interfaces.find((i) => i.mac && i.kind === 'eth')?.mac ?? '').replace(/\./g, '').toUpperCase();
      c.out.push(`Client: ${fmt6(x.ll)}`, `  DUID: 00030001${mac}`, '  Username : unassigned', '  VRF : default', `  Interface : ${x.serverIf}`, '  IA PD: IA ID 0x00040001, T1 302400, T2 483840', `    Prefix: ${fmt6(x.prefix)}/${x.len}`, '            preferred lifetime 604800, valid lifetime 2592000');
    }
  }, { devs: RT });
  cmd(EXEC, 'show ipv6 dhcp interface', (c) => {
    const s6 = getState6(c.topo);
    for (const i of c.d.interfaces) {
      if (i.dhcp6Server) c.out.push(`${i.name} is in server mode`, `  Using pool: ${i.dhcp6Server}`, '  Preference value: 0', '  Hint from client: ignored', '  Rapid-Commit: disabled');
      if (i.dhcp6Pd || i.ipv6Dhcp) {
        const pd = s6.pd.find((x) => x.client === c.d.id && x.clientIf === i.name);
        const l = s6.dhcp.get(key(c.d.id, i.name));
        c.out.push(`${i.name} is in client mode`, `  Prefix State is ${i.dhcp6Pd ? (pd ? 'OPEN' : 'SOLICIT') : 'IDLE'}`, `  Address State is ${i.ipv6Dhcp ? (l ? 'OPEN' : 'SOLICIT') : 'IDLE'}`);
        if (pd) c.out.push('  List of known servers:', `    Reachable via address: ${fmt6(linkLocalOf(s6, c.topo.devices[pd.server], pd.serverIf) ?? 0n)}`, '    Configuration parameters:', '      IA PD: IA ID 0x00040001, T1 302400, T2 483840', `        Prefix: ${fmt6(pd.prefix)}/${pd.len}`, `  Prefix name: ${i.dhcp6Pd}`);
        if (l?.addr !== undefined) c.out.push(`  Address: ${fmt6(l.addr)}/128 from ${c.topo.devices[l.server].name}`, ...l.dns.map((x) => `  DNS server: ${x}`));
        if (i.dhcp6Pd && !pd) c.out.push(`! PacketShala: ${s6.pdFail.get(key(c.d.id, i.name)) ?? 'the interface is down'}`);
        if (i.ipv6Dhcp && !l) c.out.push(`! PacketShala: ${s6.dhcpFail.get(c.d.id) ?? 'no answer'}`);
      }
      if (i.dhcp6Relay) {
        const p = path6(c.topo, getState(c.topo), s6, c.d, parse6(i.dhcp6Relay)!);
        c.out.push(`${i.name} is in relay mode`, '  Relay destinations:', `    ${i.dhcp6Relay}`, ...('error' in p ? [`! PacketShala: ${p.error}`] : []));
      }
    }
  }, { devs: RT });
  const clear = (c: CliCtx) => bump(c);
  cmd('priv', 'clear ipv6 dhcp binding *', clear, { devs: RT });
}

export function registerServices(cmd: Reg) {
  registerNat(cmd);
  registerSwitching(cmd);
  registerAcl6(cmd);
  registerDhcp6(cmd);
}

// ---------------------------------------------------------------------------
/** running-config lines of an interface */
export function ifaceServices6(i: Iface): string[] {
  const L: string[] = [];
  if (i.ndManaged) L.push(' ipv6 nd managed-config-flag');
  if (i.ndOther) L.push(' ipv6 nd other-config-flag');
  if (i.ndNoAuto) L.push(' ipv6 nd prefix default no-autoconfig');
  if (i.dhcp6Server) L.push(` ipv6 dhcp server ${i.dhcp6Server}`);
  if (i.dhcp6Relay) L.push(` ipv6 dhcp relay destination ${i.dhcp6Relay}`);
  if (i.acl6In) L.push(` ipv6 traffic-filter ${i.acl6In} in`);
  if (i.acl6Out) L.push(` ipv6 traffic-filter ${i.acl6Out} out`);
  return L;
}
/** global running-config lines: DHCPv6 pools and IPv6 access lists */
export function services6Lines(o: IosConfig): string[] {
  const L: string[] = [];
  for (const p of o.dhcp6Pools || []) {
    L.push(`ipv6 dhcp pool ${p.name}`);
    if (p.prefix) L.push(` address prefix ${p.prefix}`);
    if (p.pdPool) L.push(` prefix-delegation pool ${p.pdPool}`);
    for (const x of p.pd ?? []) L.push(` prefix-delegation ${x.prefix} ${x.duid}`);
    for (const x of p.dns || []) L.push(` dns-server ${x}`);
    if (p.domain) L.push(` domain-name ${p.domain}`);
    L.push('!');
  }
  for (const [n, l] of Object.entries(o.acl6 || {})) {
    L.push(`ipv6 access-list ${n}`);
    for (const e of l) L.push(e.remark !== undefined ? ` remark ${e.remark}` : ` sequence ${e.seq} ${entry6Text(e)}`);
    L.push('!');
  }
  return L;
}

/** "Hosts use stateless autoconfig for addresses." and friends in "show ipv6 interface" */
export function raText(i: Iface): string[] {
  const L = [i.ndNoAuto ? '  Hosts use DHCP to obtain routable addresses.' : '  Hosts use stateless autoconfig for addresses.'];
  if (i.ndManaged && !i.ndNoAuto) L.push('  Hosts use DHCP to obtain routable addresses.');
  if (i.ndOther) L.push('  Hosts use DHCP to obtain other configuration.');
  return L;
}
export { addrsOf };
