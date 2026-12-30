// Commands of a Cisco ASA. They are registered for firewalls only; an ASA does not know the IOS
// forms of the same things (see ASA_HIDES).
import type { Args } from './parser';
import type { CliCtx, Mode } from './ios';
import type { AsaConfig, AsaObject, Device, Iface, IosConfig } from '../types';
import { asaOf, compileLine, named, objNets, objText, services, syncAsa, upTime } from '../asa';
import { addrsOf, findIface, hostOf } from '../devices';
import { getState } from '../compute';
import { cryptoCfg } from '../ipsec';
import { inPrefix, ipToInt, isIp, isValidMask, networkOf } from '../ip';
import { key } from '../l2';
import { entryText } from '../acl';
import { ping } from '../sim';
import { dhcpRenew } from '../dhcp';

type Reg = (modes: string, pattern: string, handler: (c: CliCtx, a: Args) => void, opts?: { devs?: string; approx?: boolean; asa?: boolean }) => void;
const EXEC = 'user,priv';
const str = (a: Args, k: string) => a[k] as string;


/** IOS commands that an ASA does not have */
export const ASA_HIDES = /^(\[no\] |no )?(policy-map|class-map|service-policy|crypto (isakmp|map|ipsec|key)|access-list|ip (access-list|nat|route|dhcp|access-group|inspect|domain|domain-name)|enable secret|line |zone|username <word:u> (secret|privilege|password)|nameif|security-level|ip address dhcp|snmp-server|clock timezone|show access-lists?( |$)|show ip nat|show crypto isakmp sa$|show running-config$|show ip route$|clear ip nat)/;

const NOT_FOUND = (n: string) => `ERROR: ${n} does not exist`;
/** "0" and "0.0.0.0" are the same for an ASA */
const zero = (x: string) => (x === '0' ? '0.0.0.0' : x);

export function registerAsa(raw: Reg) {
  const cmd = (m: string, p: string, h: (c: CliCtx, a: Args) => void) => raw(m, p, h, { devs: 'firewall', asa: true });
  const conf = (p: string, f: (o: AsaConfig, a: Args, c: CliCtx) => string | void, mode = 'config') =>
    cmd(mode, p, (c, a) => {
      const e = f(asaOf(c.d), a, c);
      if (e) c.out.push(e);
      c.topo.rev++;
      syncAsa(c.d);
    });
  const go = (c: CliCtx, m: Mode, s: string) => {
    c.s.setMode(m);
    c.s.sub = s;
  };
  const face = (p: string, f: (i: Iface, a: Args, c: CliCtx) => string | void) =>
    conf(p, (_o, a, c) => {
      for (const n of c.s.ifaces) {
        const i = findIface(c.d, n);
        const e = i && f(i, a, c);
        if (e) return e;
      }
    }, 'if,subif,ifrange');
  const keep = (o: AsaConfig, head: string, line?: string) => void (o.extra = [...(o.extra ?? []).filter((x) => !x.startsWith(head)), ...(line ? [line] : [])]);

  // ------------------------------------------------------------------ interfaces
  face('nameif <word:n>', (i, a, c) => {
    const n = str(a, 'n');
    if (named(c.d, n) && named(c.d, n) !== i) return `ERROR: Name "${n}" has been assigned to interface ${named(c.d, n)!.name}`;
    const first = i.zone === undefined;
    i.zone = n;
    if (first && i.securityLevel === undefined) {
      i.securityLevel = n.toLowerCase() === 'inside' ? 100 : 0;
      return `INFO: Security level for "${n}" set to ${i.securityLevel} by default.`;
    }
  });
  face('no nameif [<word:n>]', (i) => {
    delete i.zone;
    delete i.securityLevel;
  });
  face('security-level <num:l:0-100>', (i, a) => void (i.securityLevel = Number(a.l)));
  face('no security-level [<num:l:0-100>]', (i) => void (i.securityLevel = 0));
  for (const r of ['', ' setroute']) face(`ip address dhcp${r}`, (i) => void Object.assign(i, { dhcpClient: true, ip: undefined, mask: undefined, asaSetroute: r ? true : undefined }));
  face('forward interface vlan <num:v:1-4094>', () => undefined);
  face('no forward interface vlan <num:v:1-4094>', () => undefined);

  // ------------------------------------------------------------------ global
  conf('domain-name <word:n>', (o, a, c) => void ((o.domain = str(a, 'n')), (c.d.ios!.domainName = o.domain)));
  conf('no domain-name [<word:n>]', (o, _a, c) => void (delete o.domain, delete c.d.ios!.domainName));
  for (const t of ['', ' encrypted']) {
    conf(`passwd <word:p>${t}`, (o, a, c) => void ((o.passwd = str(a, 'p')), Object.assign(c.d.ios!.lineVty, { password: o.passwd })));
    conf(`username <word:u> password <word:p>${t}`, (_o, a, c) => user(c, a, 2));
    conf(`username <word:u> password <word:p>${t} privilege <num:n:0-15>`, (_o, a, c) => user(c, a, Number(a.n)));
  }
  const user = (c: CliCtx, a: Args, priv: number) => {
    const l = c.d.ios!.users;
    c.d.ios!.users = [...l.filter((x) => x.name !== str(a, 'u')), { name: str(a, 'u'), privilege: priv, password: str(a, 'p') }];
  };
  conf('no names', () => undefined);
  conf('no passwd [<rest:x>]', (o, _a, c) => void (delete o.passwd, delete c.d.ios!.lineVty.password));
  conf('names', () => undefined);
  conf('name <ip:ip> <word:n>', (o, a) => keep(o, `name ${str(a, 'ip')} `, `name ${str(a, 'ip')} ${str(a, 'n')}`));
  conf('no name <ip:ip> [<word:n>]', (o, a) => keep(o, `name ${str(a, 'ip')} `));

  // ------------------------------------------------------------------ routes
  const route = (o: IosConfig, a: Args, c: CliCtx, on: boolean): string | void => {
    const f = named(c.d, str(a, 'if'));
    if (!f) return `ERROR: Interface ${str(a, 'if')} does not exist ("nameif ${str(a, 'if')}")`;
    const [net, mask, gw] = [zero(str(a, 'n')), zero(str(a, 'm')), str(a, 'g')];
    if (!isIp(net) || !isIp(mask) || !isIp(gw) || (mask !== '0.0.0.0' && !isValidMask(mask))) return 'ERROR: % Invalid Hostname';
    if (net !== networkOf(net, mask)) return `ERROR: Invalid address or mask: ${net} is no network with the mask ${mask}`;
    o.staticRoutes = o.staticRoutes.filter((r) => !(r.prefix === net && r.mask === mask && r.nextHop === gw));
    if (!on) return;
    if (!addrsOf(f).some((x) => inPrefix(gw, networkOf(x.ip, x.mask), x.mask))) c.out.push(`! PacketShala hint: the gateway ${gw} is not in the network of ${f.zone}`);
    o.staticRoutes.push({ prefix: net, mask, nextHop: gw, ad: Number(a.ad ?? 1), iface: f.name });
  };
  conf('route <word:if> <word:n> <word:m> <ip:g> [<num:ad:1-255>]', (_o, a, c) => route(c.d.ios!, a, c, true));
  conf('no route <word:if> <word:n> <word:m> <ip:g> [<num:ad:1-255>]', (_o, a, c) => route(c.d.ios!, a, c, false));

  // ------------------------------------------------------------------ objects
  const obj = (o: AsaConfig, n: string) => o.objs.find((x) => x.name === n);
  const inUse = (o: AsaConfig, n: string) => o.acls.some((l) => l.lines.some((x) => new RegExp(`(object|object-group) ${n}( |$)`).test(x))) || o.nat.some((r) => [r.real, r.mapped, r.dst].includes(n)) || o.objs.some((x) => x.nat?.to === n) || o.groups.some((g) => g.items.some((i) => i.endsWith(` ${n}`)));
  for (const k of ['network', 'service']) {
    conf(`object ${k} <word:n>`, (o, a, c) => {
      const n = str(a, 'n');
      if (o.groups.some((g) => g.name === n)) return `ERROR: ${n} is an object-group already`;
      if (!obj(o, n)) o.objs.push({ name: n, kind: k === 'service' ? 'service' : 'host' });
      go(c, k === 'service' ? 'asasvc' : 'asaobj', n);
    });
    conf(`no object ${k} <word:n>`, (o, a) => {
      if (inUse(o, str(a, 'n'))) return `ERROR: unable to delete object (${str(a, 'n')}). object is being used.`;
      o.objs = o.objs.filter((x) => x.name !== str(a, 'n'));
    });
  }
  const net = (p: string, f: (x: AsaObject, a: Args, c: CliCtx, o: AsaConfig) => string | void) => conf(p, (o, a, c) => f(obj(o, c.s.sub)!, a, c, o), 'asaobj');
  net('host <ip:ip>', (x, a) => void Object.assign(x, { kind: 'host', a: str(a, 'ip'), b: undefined }));
  net('subnet <ip:ip> <ip:m>', (x, a) => {
    const [ip, m] = [str(a, 'ip'), str(a, 'm')];
    if ((m !== '0.0.0.0' && !isValidMask(m)) || networkOf(ip, m) !== ip) return `ERROR: IP address,mask <${ip},${m}> doesn't pair`;
    Object.assign(x, { kind: 'subnet', a: ip, b: m });
  });
  net('range <ip:x> <ip:y>', (x, a) => (ipToInt(str(a, 'y')) < ipToInt(str(a, 'x')) ? 'ERROR: end address smaller than start address' : void Object.assign(x, { kind: 'range', a: str(a, 'x'), b: str(a, 'y') })));
  net('description <rest:t>', (x, a) => void (x.desc = str(a, 't')));
  net('no {host|subnet|range|nat|description}:k [<rest:r>]', (x, a) => {
    const k = str(a, 'k');
    if (k === 'nat') delete x.nat;
    else if (k === 'description') delete x.desc;
    else x.a = x.b = undefined;
  });
  const pair = (c: CliCtx, t: string): { in: string; out: string } | string => {
    const m = /^\(([^,()]+),([^,()]+)\)$/.exec(t);
    if (!m) return 'ERROR: % Invalid input: the interfaces are written as (inside,outside)';
    for (const n of [m[1], m[2]]) if (n !== 'any' && !named(c.d, n)) return `ERROR: Interface ${n} does not exist ("nameif ${n}")`;
    return { in: m[1], out: m[2] };
  };
  net('nat <word:p> dynamic <word:to>', (x, a, c, o) => {
    const p = pair(c, str(a, 'p'));
    if (typeof p === 'string') return p;
    const to = str(a, 'to');
    if (to !== 'interface' && !isIp(to) && !obj(o, to)) return NOT_FOUND(`object ${to}`);
    x.nat = { ...p, dynamic: true, to };
  });
  const svcPort = (t: string) => (/^\d+$/.test(t) ? Number(t) : ({ www: 80, http: 80, https: 443, ssh: 22, telnet: 23, ftp: 21, smtp: 25, domain: 53, pop3: 110, tftp: 69 } as Record<string, number>)[t]);
  net('nat <word:p> static <word:to>', (x, a, c, o) => {
    const p = pair(c, str(a, 'p'));
    if (typeof p === 'string') return p;
    const to = str(a, 'to');
    if (to === 'interface') return 'ERROR: "static interface" needs a service: nat (inside,outside) static interface service tcp 80 80';
    if (!isIp(to) && !obj(o, to)) return NOT_FOUND(`object ${to}`);
    x.nat = { ...p, dynamic: false, to };
  });
  net('nat <word:p> static <word:to> service {tcp|udp}:t <word:r> <word:m>', (x, a, c, o) => {
    const p = pair(c, str(a, 'p'));
    if (typeof p === 'string') return p;
    const [to, r, m] = [str(a, 'to'), svcPort(str(a, 'r')), svcPort(str(a, 'm'))];
    if (to !== 'interface' && !isIp(to) && !obj(o, to)) return NOT_FOUND(`object ${to}`);
    if (!r || !m) return 'ERROR: % Invalid port';
    x.nat = { ...p, dynamic: false, to, svc: { proto: str(a, 't'), real: r, mapped: m } };
  });
  conf('service <rest:s>', (o, a, c) => {
    const w = str(a, 's').replace(/ destination /, ' ');
    const e = compileLine(c.d, `permit ${w.split(' ')[0]} any any ${w.split(' ').slice(1).join(' ')}`);
    if ('error' in e) return e.error;
    obj(o, c.s.sub)!.svc = w;
  }, 'asasvc');
  conf('description <rest:t>', (o, a, c) => void (obj(o, c.s.sub)!.desc = str(a, 't')), 'asasvc');

  const open = (o: AsaConfig, c: CliCtx, n: string, kind: AsaConfig['groups'][number]['kind'], proto?: string) => {
    const g = o.groups.find((x) => x.name === n);
    if (g && (g.kind !== kind || g.proto !== proto)) return `ERROR: ${n} is an object-group of another type`;
    if (obj(o, n)) return `ERROR: ${n} is an object already`;
    if (!g) o.groups.push({ name: n, kind, proto, items: [] });
    go(c, 'asagrp', n);
  };
  for (const k of ['network', 'service', 'protocol', 'icmp-type'] as const) {
    conf(`object-group ${k} <word:n>`, (o, a, c) => open(o, c, str(a, 'n'), k));
    conf(`no object-group ${k} <word:n>`, (o, a) => (inUse(o, str(a, 'n')) ? `ERROR: Removing object-group (${str(a, 'n')}) not allowed, it is being used.` : void (o.groups = o.groups.filter((g) => g.name !== str(a, 'n')))));
  }
  conf('object-group service <word:n> {tcp|udp|tcp-udp}:p', (o, a, c) => open(o, c, str(a, 'n'), 'service', str(a, 'p')));
  const item = (p: string, line: (a: Args) => string, kinds: string[], check?: (d: Device, a: Args) => string | void) => {
    for (const no of ['', 'no '])
      conf(`${no}${p}`, (o, a, c) => {
        const g = o.groups.find((x) => x.name === c.s.sub)!;
        if (!kinds.includes(g.kind)) return `ERROR: % Invalid input detected: this belongs to an object-group of the type ${kinds.join(' or ')}`;
        const bad = check?.(c.d, a);
        if (bad) return bad;
        const l = line(a);
        g.items = [...g.items.filter((x) => x !== l), ...(no ? [] : [l])];
      }, 'asagrp');
  };
  item('network-object host <ip:ip>', (a) => `host ${str(a, 'ip')}`, ['network']);
  item('network-object <ip:ip> <ip:m>', (a) => `${str(a, 'ip')} ${str(a, 'm')}`, ['network'], (_d, a) => (networkOf(str(a, 'ip'), str(a, 'm')) === str(a, 'ip') ? undefined : `ERROR: IP address,mask <${str(a, 'ip')},${str(a, 'm')}> doesn't pair`));
  item('network-object object <word:n>', (a) => `object ${str(a, 'n')}`, ['network'], (d, a) => (objNets(d, str(a, 'n')) ? undefined : NOT_FOUND(`object ${str(a, 'n')}`)));
  item('group-object <word:n>', (a) => `group-object ${str(a, 'n')}`, ['network', 'service', 'protocol'], (d, a) => (objNets(d, str(a, 'n')) ?? services(d, str(a, 'n')) ? undefined : NOT_FOUND(`object-group ${str(a, 'n')}`)));
  item('port-object {eq|range}:k <rest:x>', (a) => `port-object ${str(a, 'k')} ${str(a, 'x')}`, ['service']);
  item('service-object <rest:x>', (a) => `service-object ${str(a, 'x')}`, ['service']);
  item('protocol-object <word:x>', (a) => `protocol-object ${str(a, 'x')}`, ['protocol']);
  item('icmp-object <word:x>', (a) => `icmp-object ${str(a, 'x')}`, ['icmp-type']);
  conf('description <rest:t>', () => undefined, 'asagrp');

  // ------------------------------------------------------------------ access lists
  conf('access-list <word:n> <rest:x>', (o, a, c) => {
    const [n, x] = [str(a, 'n'), str(a, 'x').trim().replace(/\s+/g, ' ')];
    const m = /^line (\d+) (.*)$/.exec(x);
    const text = (m ? m[2] : x).replace(/^(permit|deny)/, 'extended $1');
    const e = compileLine(c.d, text);
    if ('error' in e) return e.error;
    let l = o.acls.find((y) => y.name === n);
    if (!l) o.acls.push((l = { name: n, lines: [] }));
    if (l.lines.includes(text)) return 'WARNING: <' + n + '> found duplicate element';
    if (m) l.lines.splice(Math.max(0, Number(m[1]) - 1), 0, text);
    else l.lines.push(text);
  });
  conf('no access-list <word:n> <rest:x>', (o, a) => {
    const l = o.acls.find((y) => y.name === str(a, 'n'));
    const x = str(a, 'x').trim().replace(/\s+/g, ' ').replace(/^(permit|deny)/, 'extended $1');
    if (!l?.lines.includes(x)) return 'ERROR: Specified access-list does not exist';
    l.lines = l.lines.filter((y) => y !== x);
    if (!l.lines.length) {
      o.acls = o.acls.filter((y) => y !== l);
      o.access = o.access.filter((y) => y.acl !== l.name);
    }
  });
  conf('clear configure access-list [<word:n>]', (o, a) => {
    o.acls = a.n ? o.acls.filter((l) => l.name !== str(a, 'n')) : [];
    o.access = o.access.filter((x) => o.acls.some((l) => l.name === x.acl));
  });
  const group = (o: AsaConfig, a: Args, c: CliCtx, on: boolean): string | void => {
    const [n, dir, i] = [str(a, 'n'), (a.d ? str(a, 'd') : 'global') as 'in' | 'out' | 'global', str(a, 'if')];
    if (on && !o.acls.some((l) => l.name === n)) return `ERROR: access-list <${n}> does not exist`;
    if (dir !== 'global' && !named(c.d, i)) return `ERROR: interface <${i}> does not exist`;
    o.access = o.access.filter((x) => !(x.dir === dir && (dir === 'global' || x.iface === named(c.d, i)!.zone)));
    if (on) o.access.push({ acl: n, dir, ...(dir === 'global' ? {} : { iface: named(c.d, i)!.zone }) });
  };
  for (const no of ['', 'no ']) {
    conf(`${no}access-group <word:n> {in|out}:d interface <word:if>`, (o, a, c) => group(o, a, c, !no));
    conf(`${no}access-group <word:n> global`, (o, a, c) => group(o, a, c, !no));
    conf(`${no}same-security-traffic permit {inter-interface|intra-interface}:k`, (o, a) => void (o.same = [...o.same.filter((x) => x !== str(a, 'k')), ...(no ? [] : [str(a, 'k')])]));
  }

  // ------------------------------------------------------------------ NAT between two interfaces
  const know = (o: AsaConfig, n: string) => n === 'any' || n === 'interface' || !!obj(o, n) || o.groups.some((g) => g.name === n);
  for (const no of ['', 'no ']) {
    const put = (o: AsaConfig, r: AsaConfig['nat'][number]) => {
      const k = JSON.stringify(r);
      o.nat = [...o.nat.filter((x) => JSON.stringify(x) !== k), ...(no ? [] : [r])];
    };
    conf(`${no}nat <word:p> source dynamic <word:r> <word:m>`, (o, a, c) => {
      const p = pair(c, str(a, 'p'));
      if (typeof p === 'string') return p;
      const bad = [str(a, 'r'), str(a, 'm')].find((x) => !know(o, x));
      if (bad) return NOT_FOUND(`object ${bad}`);
      put(o, { ...p, real: str(a, 'r'), mapped: str(a, 'm'), dynamic: true });
    });
    conf(`${no}nat <word:p> source static <word:r> <word:m>`, (o, a, c) => {
      const p = pair(c, str(a, 'p'));
      if (typeof p === 'string') return p;
      const bad = [str(a, 'r'), str(a, 'm')].find((x) => !know(o, x));
      if (bad) return NOT_FOUND(`object ${bad}`);
      put(o, { ...p, real: str(a, 'r'), mapped: str(a, 'm'), dynamic: false });
    });
    conf(`${no}nat <word:p> source static <word:r> <word:m> destination static <word:x> <word:y> [no-proxy-arp] [route-lookup]`, (o, a, c) => {
      const p = pair(c, str(a, 'p'));
      if (typeof p === 'string') return p;
      const bad = [str(a, 'r'), str(a, 'm'), str(a, 'x'), str(a, 'y')].find((x) => !know(o, x));
      if (bad) return NOT_FOUND(`object ${bad}`);
      if (str(a, 'x') !== str(a, 'y')) return '! PacketShala: only an identity NAT of the destination is simulated (the same object twice)';
      put(o, { ...p, real: str(a, 'r'), mapped: str(a, 'm'), dst: str(a, 'y'), dynamic: false });
    });
  }

  // ------------------------------------------------------------------ inspection
  conf('class-map <word:n>', (_o, a, c) => go(c, 'asacmap', str(a, 'n')));
  conf('no class-map <word:n>', () => undefined);
  conf('match {any|default-inspection-traffic}:w', () => undefined, 'asacmap');
  conf('match access-list <word:n>', () => undefined, 'asacmap');
  conf('policy-map <word:n>', (_o, a, c) => go(c, 'asapmap', str(a, 'n')));
  conf('no policy-map <word:n>', () => undefined);
  conf('policy-map type inspect dns <word:n>', (_o, a, c) => go(c, 'asadns', str(a, 'n')));
  conf('no policy-map type inspect dns <word:n>', () => undefined);
  conf('parameters', () => undefined, 'asadns');
  conf('message-length maximum <rest:n>', () => undefined, 'asadns');
  conf('class <word:n>', (_o, a, c) => go(c, 'asapclass', `${c.s.sub.split('|')[0]}|${str(a, 'n')}`), 'asapmap,asapclass');
  const KNOWN = ['dns', 'ftp', 'h323', 'http', 'icmp', 'rsh', 'rtsp', 'esmtp', 'sqlnet', 'skinny', 'sunrpc', 'xdmcp', 'sip', 'netbios', 'tftp', 'ip-options', 'snmp', 'pptp'];
  for (const no of ['', 'no '])
    conf(`${no}inspect <word:p> [<rest:x>]`, (o, a) => {
      const p = str(a, 'p');
      if (!KNOWN.includes(p)) return `ERROR: % Invalid input detected\n! ${KNOWN.join(', ')}`;
      if (p === 'icmp' && a.x && str(a, 'x') !== 'error') return 'ERROR: % Invalid input detected';
      o.inspect = [...o.inspect.filter((x) => x !== p), ...(no ? [] : [p])];
    }, 'asapclass');
  for (const t of ['global', 'interface <word:if>']) {
    conf(`service-policy <word:n> ${t}`, () => undefined);
    conf(`no service-policy <word:n> ${t}`, (o) => void (o.inspect = []));
  }

  // ------------------------------------------------------------------ DHCP server
  const dh = (p: string, f: (o: AsaConfig['dhcpd'], a: Args, c: CliCtx) => string | void) => conf(p, (o, a, c) => f(o.dhcpd, a, c));
  dh('dhcpd address <word:r> <word:if>', (o, a, c) => {
    const m = /^([\d.]+)-([\d.]+)$/.exec(str(a, 'r'));
    const i = named(c.d, str(a, 'if'));
    if (!i) return `ERROR: interface <${str(a, 'if')}> does not exist`;
    if (!m || !isIp(m[1]) || !isIp(m[2])) return 'ERROR: % Invalid input: the range is written as 192.168.1.5-192.168.1.36';
    if (!i.ip || !i.mask || [m[1], m[2]].some((x) => networkOf(x, i.mask!) !== networkOf(i.ip!, i.mask!))) return `Address range subnet is not the same as interface subnet`;
    if (ipToInt(m[1]) <= ipToInt(i.ip) && ipToInt(i.ip) <= ipToInt(m[2])) return 'Interface address is not allowed in pool range';
    o.ranges[i.zone!] = [m[1], m[2]];
  });
  dh('no dhcpd address <word:r> <word:if>', (o, a) => void delete o.ranges[str(a, 'if')]);
  dh('dhcpd dns <ip:x> [<ip:y>]', (o, a) => void (o.dns = [str(a, 'x'), ...(a.y ? [str(a, 'y')] : [])]));
  dh('dhcpd dns <ip:x> interface <word:if>', (o, a) => void (o.dns = [str(a, 'x')]));
  dh('no dhcpd dns [<rest:x>]', (o) => void delete o.dns);
  dh('dhcpd domain <word:d>', (o, a) => void (o.domain = str(a, 'd')));
  dh('dhcpd lease <num:s:300-1048575>', (o, a) => void (o.lease = Number(a.s)));
  dh('dhcpd auto_config <word:if>', (o, a, c) => (named(c.d, str(a, 'if')) ? void (o.auto = str(a, 'if')) : `ERROR: interface <${str(a, 'if')}> does not exist`));
  dh('no dhcpd domain [<rest:x>]', (o) => void delete o.domain);
  dh('no dhcpd lease [<rest:x>]', (o) => void delete o.lease);
  dh('no dhcpd auto_config [<word:if>]', (o) => void delete o.auto);
  dh('dhcpd enable <word:if>', (o, a, c) => {
    const i = named(c.d, str(a, 'if'));
    if (!i) return `ERROR: interface <${str(a, 'if')}> does not exist`;
    if (!o.ranges[i.zone!]) return `ERROR: no address pool for ${i.zone} ("dhcpd address FIRST-LAST ${i.zone}")`;
    o.on = [...new Set([...o.on, i.zone!])];
  });
  dh('no dhcpd enable <word:if>', (o, a) => void (o.on = o.on.filter((x) => x !== str(a, 'if'))));

  // ------------------------------------------------------------------ management
  for (const k of ['ssh', 'telnet', 'http'] as const)
    for (const no of ['', 'no '])
      conf(`${no}${k} <word:n> <word:m> <word:if>`, (o, a, c) => {
        const [ip, mask, i] = [zero(str(a, 'n')), zero(str(a, 'm')), named(c.d, str(a, 'if'))];
        if (!i) return `ERROR: interface <${str(a, 'if')}> does not exist`;
        if (!isIp(ip) || !isIp(mask) || networkOf(ip, mask) !== ip) return `ERROR: IP address,mask <${ip},${mask}> doesn't pair`;
        o.mgmt = [...o.mgmt.filter((x) => !(x.kind === k && x.ip === ip && x.mask === mask && x.iface === i.zone)), ...(no ? [] : [{ kind: k, ip, mask, iface: i.zone! }])];
      });
  conf('ssh timeout <num:n:1-60>', (o, a) => void (o.sshTime = Number(a.n)));
  conf('no ssh timeout [<num:n:1-1440>]', (o) => void delete o.sshTime);
  conf('no telnet timeout [<num:n:1-1440>]', (o) => void delete o.telnetTime);
  for (const u of ['seconds', 'kilobytes']) conf(`no crypto ipsec security-association lifetime ${u} [<num:n:120-2147483647>]`, (o) => keep(o, `crypto ipsec security-association lifetime ${u}`));
  conf('webvpn', (_o, _a, c) => go(c, 'asaweb', ''));
  conf('no webvpn', (o) => void delete o.webvpn);
  for (const no of ['', 'no '])
    conf(`${no}enable <word:if>`, (o, a, c) => {
      const i = named(c.d, str(a, 'if'));
      if (!i) return `ERROR: interface <${str(a, 'if')}> does not exist`;
      o.webvpn = [...(o.webvpn ?? []).filter((x) => x !== i.zone), ...(no ? [] : [i.zone!])];
      if (!o.webvpn.length) delete o.webvpn;
      if (!no) c.out.push(`INFO: WebVPN and DTLS are enabled on '${i.zone}'.`, '! PacketShala: the setting is saved, but there is no WebVPN page.');
    }, 'asaweb');
  conf('ssh version {1|2}:v', (o, a) => keep(o, 'ssh version', `ssh version ${str(a, 'v')}`));
  conf('telnet timeout <num:n:1-1440>', (o, a) => void (o.telnetTime = Number(a.n)));
  conf('http server enable', (o) => void (o.httpOn = true));
  conf('no http server enable', (o) => void delete o.httpOn);
  for (const no of ['', 'no '])
    conf(`${no}aaa authentication {ssh|telnet|http|enable|serial}:k console LOCAL`, (o, a, c) => {
      o.aaa = [...(o.aaa ?? []).filter((x) => x !== str(a, 'k')), ...(no ? [] : [str(a, 'k')])];
      c.d.ios!.lineVty.login = o.aaa.includes('ssh') || o.aaa.includes('telnet') ? 'local' : 'login';
    });
  conf('crypto key generate rsa modulus <num:n:512-4096>', (_o, a, c) => {
    c.d.ios!.rsaBits = Number(a.n);
    return `INFO: The name for the keys will be: <Default-RSA-Key>\nKeypair generation process begin. Please wait...`;
  });
  conf('no crypto key generate rsa [modulus] [<num:n:512-4096>]', (_o, _a, c) => void delete c.d.ios!.rsaBits);
  conf('crypto key zeroize rsa', (_o, _a, c) => void delete c.d.ios!.rsaBits);

  // ------------------------------------------------------------------ site-to-site VPN
  const pol = (c: CliCtx) => cryptoCfg(c.d).policies.find((p) => String(p.prio) === c.s.sub);
  conf('crypto ikev1 policy <num:p:1-65535>', (_o, a, c) => {
    const o = cryptoCfg(c.d);
    if (!o.policies.some((p) => p.prio === Number(a.p))) o.policies.push({ prio: Number(a.p), enc: '3des', hash: 'sha', auth: 'pre-share', group: 2 });
    go(c, 'asaike', String(Number(a.p)));
  });
  conf('no crypto ikev1 policy <num:p:1-65535>', (_o, a, c) => void (cryptoCfg(c.d).policies = cryptoCfg(c.d).policies.filter((p) => p.prio !== Number(a.p))));
  conf('encryption {des|3des|aes|aes-192|aes-256}:e', (_o, a, c) => void (pol(c)!.enc = str(a, 'e').replace('-', ' ')), 'asaike');
  conf('hash {sha|md5}:h', (_o, a, c) => void (pol(c)!.hash = str(a, 'h')), 'asaike');
  conf('authentication {pre-share|rsa-sig}:h', (_o, a, c) => void (pol(c)!.auth = str(a, 'h')), 'asaike');
  conf('group {1|2|5}:g', (_o, a, c) => void (pol(c)!.group = Number(str(a, 'g'))), 'asaike');
  conf('lifetime <num:s:120-2147483647>', (_o, a, c) => void (pol(c)!.lifetime = Number(a.s)), 'asaike');
  for (const no of ['', 'no '])
    conf(`${no}crypto ikev1 enable <word:if>`, (o, a, c) => {
      const i = named(c.d, str(a, 'if'));
      if (!i) return `ERROR: interface <${str(a, 'if')}> does not exist`;
      o.ike = [...(o.ike ?? []).filter((x) => x !== i.zone), ...(no ? [] : [i.zone!])];
    });
  conf('crypto ipsec ikev1 transform-set <word:n> <word:x> [<word:y>]', (_o, a, c) => {
    const l = [str(a, 'x'), str(a, 'y')].filter(Boolean);
    const all = ['esp-3des', 'esp-aes', 'esp-aes-192', 'esp-aes-256', 'esp-des', 'esp-md5-hmac', 'esp-sha-hmac', 'esp-null', 'esp-none'];
    const bad = l.find((x) => !all.includes(x));
    if (bad) return `ERROR: % Invalid transform "${bad}"`;
    const o = cryptoCfg(c.d);
    o.sets = [...o.sets.filter((s) => s.name !== str(a, 'n')), { name: str(a, 'n'), transforms: l.filter((x) => x !== 'esp-none').map((x) => x.replace(/^esp-aes-(\d+)$/, 'esp-aes $1')) }];
  });
  conf('no crypto ipsec ikev1 transform-set <word:n>', (_o, a, c) => void (cryptoCfg(c.d).sets = cryptoCfg(c.d).sets.filter((s) => s.name !== str(a, 'n'))));
  conf('crypto ipsec security-association lifetime {seconds|kilobytes}:u <num:n:120-2147483647>', (o, a) => keep(o, `crypto ipsec security-association lifetime ${str(a, 'u')}`, `crypto ipsec security-association lifetime ${str(a, 'u')} ${a.n}`));
  const M = '<word:n> <num:q:1-65535>';
  const map = (p: string, f: (m: { peer?: string; acl?: string; sets?: string[]; pfs?: string; life?: number }, a: Args, c: CliCtx) => string | void) =>
    conf(`crypto map ${M} ${p}`, (_o, a, c) => {
      const o = cryptoCfg(c.d);
      let m = o.maps.find((x) => x.name === str(a, 'n') && x.seq === Number(a.q));
      if (!m) {
        m = { name: str(a, 'n'), seq: Number(a.q) };
        const e = f(m, a, c);
        if (e) return e;
        o.maps.push(m);
        return;
      }
      return f(m, a, c);
    });
  map('match address <word:acl>', (m, a, c) => {
    if (!asaOf(c.d).acls.some((l) => l.name === str(a, 'acl'))) return `ERROR: access-list <${str(a, 'acl')}> does not exist`;
    m.acl = str(a, 'acl');
  });
  map('set peer <ip:p>', (m, a) => void (m.peer = str(a, 'p')));
  map('set pfs [<word:g>]', (m, a) => void (m.pfs = str(a, 'g') ?? 'group2'));
  map('set ikev1 transform-set <rest:s>', (m, a, c) => {
    const l = str(a, 's').split(/\s+/);
    const bad = l.find((x) => !cryptoCfg(c.d).sets.some((s) => s.name === x));
    if (bad) return `ERROR: transform set with tag "${bad}" does not exist`;
    m.sets = l;
  });
  map('set security-association lifetime seconds <num:s:120-2147483647>', (m, a) => void (m.life = Number(a.s)));
  const unmap = (p: string, f: (m: { peer?: string; acl?: string; sets?: string[]; pfs?: string; life?: number }) => void) =>
    conf(`no crypto map ${M} ${p}`, (_o, a, c) => {
      const m = cryptoCfg(c.d).maps.find((x) => x.name === str(a, 'n') && x.seq === Number(a.q));
      if (!m) return `ERROR: Crypto map ${str(a, 'n')} ${a.q} does not exist`;
      f(m);
    });
  unmap('match address [<word:x>]', (m) => void delete m.acl);
  unmap('set peer [<rest:x>]', (m) => void delete m.peer);
  unmap('set pfs [<word:x>]', (m) => void delete m.pfs);
  unmap('set ikev1 transform-set [<rest:x>]', (m) => void delete m.sets);
  unmap('set security-association lifetime seconds [<num:s:120-2147483647>]', (m) => void delete m.life);
  conf(`crypto dynamic-map ${M} set ikev1 transform-set <rest:s>`, (_o, a, c) => {
    const o = cryptoCfg(c.d);
    const bad = str(a, 's').split(/\s+/).find((x) => !o.sets.some((s) => s.name === x));
    if (bad) return `ERROR: transform set with tag "${bad}" does not exist`;
    o.dyn = [...(o.dyn ?? []).filter((x) => !(x.name === str(a, 'n') && x.seq === Number(a.q))), { name: str(a, 'n'), seq: Number(a.q), sets: str(a, 's').split(/\s+/) }];
  });
  conf(`crypto map ${M} ipsec-isakmp dynamic <word:d>`, (_o, a, c) => {
    const o = cryptoCfg(c.d);
    if (!o.dyn?.some((x) => x.name === str(a, 'd'))) return `ERROR: Dynamic crypto map ${str(a, 'd')} does not exist`;
    o.maps = [...o.maps.filter((m) => !(m.name === str(a, 'n') && m.seq === Number(a.q))), { name: str(a, 'n'), seq: Number(a.q), dyn: str(a, 'd') }];
  });
  conf('ip local pool <word:n> <word:r> [mask] [<ip:m>]', (_o, a, c) => {
    const m = /^([\d.]+)-([\d.]+)$/.exec(str(a, 'r'));
    if (!m || !isIp(m[1]) || !isIp(m[2]) || ipToInt(m[2]) < ipToInt(m[1])) return 'ERROR: % Invalid input: the range is written as 10.9.0.1-10.9.0.20';
    c.d.ios!.ipPools = [...(c.d.ios!.ipPools ?? []).filter((p) => p.name !== str(a, 'n')), { name: str(a, 'n'), start: m[1], end: m[2] }];
  });
  conf('no ip local pool <word:n> [<rest:x>]', (_o, a, c) => void (c.d.ios!.ipPools = (c.d.ios!.ipPools ?? []).filter((p) => p.name !== str(a, 'n'))));
  conf(`no crypto map ${M}`, (_o, a, c) => void (cryptoCfg(c.d).maps = cryptoCfg(c.d).maps.filter((m) => !(m.name === str(a, 'n') && m.seq === Number(a.q)))));
  for (const no of ['', 'no '])
    conf(`${no}crypto map <word:n> interface <word:if>`, (_o, a, c) => {
      const i = named(c.d, str(a, 'if'));
      if (!i) return `ERROR: interface <${str(a, 'if')}> does not exist`;
      if (!no && !cryptoCfg(c.d).maps.some((m) => m.name === str(a, 'n'))) return `ERROR: Crypto map ${str(a, 'n')} does not exist`;
      i.cryptoMap = no ? undefined : str(a, 'n');
    });
  const tg = (o: AsaConfig, n: string) => o.tunnels.find((t) => t.name === n);
  conf('tunnel-group <word:n> type {ipsec-l2l|remote-access}:t', (o, a, c) => {
    const t = tg(o, str(a, 'n'));
    if (t) t.type = str(a, 't');
    else o.tunnels.push({ name: str(a, 'n'), type: str(a, 't') });
    if (str(a, 't') === 'ipsec-l2l' && !isIp(str(a, 'n'))) c.out.push('WARNING: L2L tunnel-groups that have names which are not an IP address may only be used if the tunnel authentication method is Digital Certificates and/or The peer is configured to use Aggressive Mode');
  });
  conf('no tunnel-group <word:n>', (o, a) => void (o.tunnels = o.tunnels.filter((t) => t.name !== str(a, 'n'))));
  conf('tunnel-group <word:n> {general-attributes|ipsec-attributes|webvpn-attributes}:k', (o, a, c) => (tg(o, str(a, 'n')) ? go(c, str(a, 'k') === 'ipsec-attributes' ? 'asatgi' : 'asatgg', str(a, 'n')) : `ERROR: tunnel-group ${str(a, 'n')} does not exist ("tunnel-group ${str(a, 'n')} type ...")`));
  for (const v of ['ikev1 ', '']) conf(`${v}pre-shared-key <word:k>`, (o, a, c) => void (tg(o, c.s.sub)!.key = str(a, 'k')), 'asatgi');
  conf('no ikev1 pre-shared-key', (o, _a, c) => void delete tg(o, c.s.sub)!.key, 'asatgi');
  conf('default-group-policy <word:p>', (o, a, c) => (o.policies.some((p) => p.name === str(a, 'p')) ? void (tg(o, c.s.sub)!.policy = str(a, 'p')) : NOT_FOUND(`group-policy ${str(a, 'p')}`)), 'asatgg');
  conf('address-pool <word:p>', (o, a, c) => void (tg(o, c.s.sub)!.pool = str(a, 'p')), 'asatgg');
  conf('group-policy <word:n> internal', (o, a) => void (o.policies.some((p) => p.name === str(a, 'n')) || o.policies.push({ name: str(a, 'n'), internal: true, attrs: [] })));
  conf('no group-policy <word:n>', (o, a) => void (o.policies = o.policies.filter((p) => p.name !== str(a, 'n'))));
  conf('group-policy <word:n> attributes', (o, a, c) => (o.policies.some((p) => p.name === str(a, 'n')) ? go(c, 'asagp', str(a, 'n')) : `ERROR: group-policy ${str(a, 'n')} does not exist ("group-policy ${str(a, 'n')} internal")`));
  conf('{vpn-tunnel-protocol|dns-server|default-domain|split-tunnel-policy|split-tunnel-network-list|webvpn}:k [<rest:x>]', (o, a, c) => {
    const p = o.policies.find((x) => x.name === c.s.sub)!;
    p.attrs = [...p.attrs.filter((x) => !x.startsWith(str(a, 'k'))), `${str(a, 'k')}${a.x ? ` ${str(a, 'x')}` : ''}`];
  }, 'asagp');

  // ------------------------------------------------------------------ show, clear, ping
  const show = (p: string, f: (c: CliCtx, a: Args, o: AsaConfig) => string[], modes = 'priv') => cmd(modes, `show ${p}`, (c, a) => void c.out.push(...f(c, a, asaOf(c.d))));
  const IPS = ['System IP Addresses:', 'Interface                Name                   IP address      Subnet mask     Method '];
  show('ip address', (c) => {
    const l = c.d.interfaces.filter((i) => i.zone && i.ip).map((i) => `${i.name.padEnd(24)} ${i.zone!.padEnd(22)} ${i.ip!.padEnd(15)} ${i.mask!.padEnd(15)} ${i.dhcpClient ? 'DHCP' : 'manual'}`);
    return [...IPS, ...l, 'Current IP Addresses:', IPS[1], ...l];
  });
  show('nameif', (c) => ['Interface                Name                     Security', ...c.d.interfaces.filter((i) => i.zone).map((i) => `${i.name.padEnd(24)} ${i.zone!.padEnd(24)} ${String(i.securityLevel ?? 0).padStart(3)}`)]);
  const st = (c: CliCtx, i: Iface) => getState(c.topo).up.get(key(c.d.id, i.name));
  show('interface ip brief', (c) => ['Interface                  IP-Address      OK? Method Status                Protocol', ...c.d.interfaces.map((i) => `${i.name.padEnd(26)} ${(i.ip ?? 'unassigned').padEnd(15)} YES ${(i.ip ? (i.dhcpClient ? 'DHCP' : 'manual') : 'unset').padEnd(6)} ${(i.shutdown ? 'administratively down' : st(c, i)?.line ? 'up' : 'down').padEnd(21)} ${st(c, i)?.proto ? 'up' : 'down'}`)]);
  show('interface [<word:n>]', (c, a) => {
    const l = a.n ? [named(c.d, str(a, 'n')) ?? findIface(c.d, str(a, 'n'))] : c.d.interfaces;
    if (!l[0]) return [`ERROR: interface <${str(a, 'n')}> does not exist`];
    return (l as Iface[]).flatMap((i) => {
      const n = c.d.runtime.ctr?.[i.name];
      return [`Interface ${i.name} "${i.zone ?? ''}", is ${i.shutdown ? 'administratively down' : st(c, i)?.line ? 'up' : 'down'}, line protocol is ${st(c, i)?.proto ? 'up' : 'down'}`, `  Hardware is ${i.kind === 'vlan' ? 'EtherSVI' : 'i82546GB rev03'}, BW ${i.bandwidth / 1000} Mbps, DLY 10 usec`, ...(i.zone ? [] : ['        Available but not configured via nameif']), `        MAC address ${i.mac}, MTU ${i.ifMtu ?? 1500}`, `        IP address ${i.ip ? `${i.ip}, subnet mask ${i.mask}` : 'unassigned'}`, `        ${Math.round(n?.in ?? 0)} packets input, ${Math.round(n?.inB ?? 0)} bytes, 0 no buffer`, `        ${Math.round(n?.out ?? 0)} packets output, ${Math.round(n?.outB ?? 0)} bytes, 0 underruns`];
    });
  });
  show('route', (c) => {
    const L = ['Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP', '       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area', ''];
    const rs = getState(c.topo).routes.get(c.d.id) ?? [];
    const def = rs.find((r) => r.mask === '0.0.0.0');
    const zn = (n: string | undefined) => c.d.interfaces.find((i) => i.name === n)?.zone ?? n ?? '';
    const via = (ip?: string) => c.d.interfaces.find((i) => ip && i.ip && i.mask && networkOf(ip, i.mask) === networkOf(i.ip, i.mask));
    L.push(def ? `Gateway of last resort is ${def.nh[0].ip} to network 0.0.0.0` : 'Gateway of last resort is not set', '');
    for (const r of rs) L.push(r.code === 'C' || r.code === 'L' ? `${r.code.padEnd(8)} ${r.prefix} ${r.mask} is directly connected, ${zn(r.nh[0].iface)}` : `${r.code.padEnd(8)} ${r.prefix} ${r.mask} [${r.ad}/${r.metric}] via ${r.nh[0].ip}, ${zn(r.nh[0].iface) || via(r.nh[0].ip)?.zone || ''}`);
    return L;
  });
  show('access-list [<word:n>]', (c, a, o) => {
    const L = ['access-list cached ACL log flows: total 0, denied 0 (deny-flow-max 4096)', '            alert-interval 300'];
    for (const l of o.acls) {
      if (a.n && l.name !== str(a, 'n')) continue;
      const acl = c.d.ios!.acls[l.name];
      L.push(`access-list ${l.name}; ${acl.entries.filter((e) => e.remark === undefined).length} elements; name hash: 0x${(l.name.split('').reduce((h, x) => (h * 31 + x.charCodeAt(0)) >>> 0, 7) >>> 0).toString(16)}`);
      l.lines.forEach((t, k) => {
        const es = acl.entries.filter((e) => e.seq === k + 1);
        if (t.startsWith('remark')) return void L.push(`access-list ${l.name} line ${k + 1} ${t}`);
        L.push(`access-list ${l.name} line ${k + 1} ${t} (hitcnt=${es.reduce((s, e) => s + e.hits, 0)})`);
        if (es.length > 1 || /object/.test(t)) for (const e of es) L.push(`  access-list ${l.name} line ${k + 1} extended ${masks(entryText(acl, e))} (hitcnt=${e.hits})`);
      });
    }
    return L;
  });
  show('xlate', (c) => {
    const l = c.d.runtime.nat;
    const stat = c.d.ios!.nat.statics;
    return [`${l.length + stat.length} in use, ${l.length + stat.length} most used`, 'Flags: D - DNS, e - extended, I - identity, i - dynamic, r - portmap,', '       s - static, T - twice, N - net-to-net', ...stat.map((s) => `NAT from ${s.local}${s.lport ? ` ${s.lport}-${s.lport}` : ''} to ${s.iface ? (findIface(c.d, s.iface)?.ip ?? 'interface') : s.global}${s.gport ? ` ${s.gport}-${s.gport}` : ''}\n    flags s${s.proto ? 'r' : ''} idle 0:00:00 timeout 0:00:00`), ...l.filter((e) => !e.static).map((e) => `${e.proto.toUpperCase()} PAT from ${e.insideLocal.replace(':', '/')} to ${e.insideGlobal.replace(':', '/')} flags ri idle 0:00:0${Math.min(9, upTime(c.topo) % 10)} timeout 0:00:30`)];
  });
  show('nat [detail]', (c, _a, o) => {
    const L: string[] = [];
    if (o.nat.length) L.push('Manual NAT Policies (Section 1)');
    o.nat.forEach((r, k) => L.push(`${k + 1} (${r.in}) to (${r.out}) source ${r.dynamic ? 'dynamic' : 'static'} ${r.real} ${r.mapped}${r.dst ? `   destination static ${r.dst} ${r.dst}` : ''}`, `    translate_hits = ${c.d.ios!.acls[`__asa_nat${k}`]?.entries.reduce((s, e) => s + e.hits, 0) ?? 0}, untranslate_hits = 0`));
    const l = o.objs.filter((x) => x.nat);
    if (l.length) L.push('Auto NAT Policies (Section 2)');
    l.forEach((x, k) => L.push(`${k + 1} (${x.nat!.in}) to (${x.nat!.out}) source ${x.nat!.dynamic ? 'dynamic' : 'static'} ${x.name} ${x.nat!.to}${x.nat!.svc ? `   service ${x.nat!.svc.proto} ${x.nat!.svc.real} ${x.nat!.svc.mapped}` : ''}`, `    translate_hits = ${c.d.runtime.nat.filter((e) => objNets(c.d, x.name)?.some((n) => ((ipToInt(e.insideLocal.split(':')[0]) ^ ipToInt(n.ip)) & ~ipToInt(n.wild)) === 0)).length}, untranslate_hits = 0`));
    return L.length ? L : ['! PacketShala hint: no NAT rule yet'];
  });
  show('conn', () => ['0 in use, 1 most used', '! PacketShala: a test is over in one moment, so no connection stays open. Packet flow shows "the connection is in the connection table".']);
  show('dhcpd {binding|state|statistics}:k', (c, a, o) => (str(a, 'k') === 'binding' ? ['IP address       Client Identifier        Lease expiration        Type', '', ...c.d.runtime.leases.map((l) => `${l.ip.padEnd(16)} 01${l.mac.replace(/\./g, '')}`.padEnd(42) + ` ${o.dhcpd.lease ?? 3600} seconds            Automatic`)] : c.d.interfaces.filter((i) => i.zone).map((i) => `Interface ${i.zone}, ${o.dhcpd.on.includes(i.zone!) ? 'Configured for DHCP SERVER' : 'Not Configured for DHCP'}`)));
  show('switch vlan', (c) => ['VLAN Name                             Status    Ports', '---- -------------------------------- --------- -----------------------------', ...c.d.interfaces.filter((i) => i.kind === 'vlan').map((i) => `${String(i.vlanId).padEnd(4)} ${(i.zone ?? '-').padEnd(32)} ${(st(c, i)?.proto ? 'up' : 'down').padEnd(9)} ${c.d.interfaces.filter((x) => x.switchport && (x.accessVlan ?? 1) === i.vlanId).map((x) => x.name.replace('Ethernet', 'Et')).join(', ')}`)]);
  show('service-policy', (_c, _a, o) => ['Global policy:', '  Service-policy: global_policy', '    Class-map: inspection_default', ...o.inspect.map((x) => `      Inspect: ${x}, packet 0, lock fail 0, drop 0, reset-drop 0`)]);
  show('running-config', (c) => [asaConfig(c.d)]);
  show('running-config <rest:x>', (c, a) => {
    const w = str(a, 'x').trim().toLowerCase();
    const L: string[] = [];
    let on = false;
    for (const l of asaConfig(c.d).split('\n')) {
      if (!l.startsWith(' ')) on = l.toLowerCase().startsWith(w);
      if (on && l !== '!') L.push(l);
    }
    return L;
  });
  const vpn = (p: string, ios: string) => cmd('priv', p, (c) => void c.s.execute(ios, c.out));
  vpn('show crypto ikev1 sa', 'show crypto session');
  vpn('show crypto isakmp sa', 'show crypto session');
  show('ssh', (_c, _a, o) => [`Timeout: ${o.sshTime ?? 5} minutes`, 'Version allowed: 1.99', ...o.mgmt.filter((m) => m.kind === 'ssh').map((m) => `${m.ip} ${m.mask} ${m.iface}`)]);
  show('activation-key', () => ['! PacketShala: everything works without a licence.']);
  cmd('priv', 'clear xlate', (c) => {
    const n = c.d.runtime.nat.length;
    c.d.runtime.nat = [];
    c.out.push(`INFO: ${n} xlates deleted`);
  });
  cmd('priv', 'clear access-list <word:n> counters', (c, a) => c.d.ios!.acls[str(a, 'n')]?.entries.forEach((e) => (e.hits = 0)));
  cmd(EXEC, 'ping <word:if> <ip:ip>', (c, a) => {
    const i = named(c.d, str(a, 'if'));
    if (!i) return void c.out.push(`ERROR: interface <${str(a, 'if')}> does not exist`);
    const r = ping(c.topo, c.d.id, str(a, 'ip'), 5, { source: i.name });
    const ok = r.results.filter((x) => x === '!').length;
    const why = r.ok ? '' : (r.reason ?? '');
    c.out.push('Type escape sequence to abort.', `Sending 5, 100-byte ICMP Echos to ${str(a, 'ip')}, timeout is 2 seconds:`, '!'.repeat(ok) + '?'.repeat(5 - ok), `Success rate is ${ok * 20} percent (${ok}/5)${ok ? ', round-trip min/avg/max = 1/1/1 ms' : ''}`, ...(why ? [`! PacketShala hint: ${why}`] : []));
  });
  cmd('priv', 'dhcp renew <word:if>', (c, a) => {
    const i = named(c.d, str(a, 'if'));
    if (i?.dhcpClient) c.out.push(dhcpRenew(c.topo, c.d.id, i.name).message);
  });
}

/** wildcard masks of an IOS access list line written as subnet masks */
const masks = (t: string) => t.replace(/(\d+\.\d+\.\d+\.\d+) (\d+\.\d+\.\d+\.\d+)/g, (all, ip: string, w: string) => {
  const m = [24, 16, 8, 0].map((s) => ((~ipToInt(w) >>> 0) >>> s) & 255).join('.');
  return isValidMask(m) ? `${ip} ${m}` : all;
});

// ---------------------------------------------------------------------------
// running-config of an ASA
// ---------------------------------------------------------------------------
export function asaConfig(d: Device, ios: IosConfig = d.ios!, ifaces: Iface[] = d.interfaces, name = hostOf(d)): string {
  const a = ios.asa!;
  const L: string[] = [': Saved', ':', 'ASA Version 9.6(1)', '!', `hostname ${name}`];
  if (a.domain) L.push(`domain-name ${a.domain}`);
  if (ios.enablePassword) L.push(`enable password ${ios.enablePassword}`);
  if (a.passwd) L.push(`passwd ${a.passwd}`);
  L.push('names', ...(a.extra ?? []).filter((x) => x.startsWith('name ')), '!');
  for (const i of ifaces) {
    if (i.kind === 'loopback') continue;
    L.push(`interface ${i.name}`);
    if (i.description) L.push(` description ${i.description}`);
    if (i.shutdown) L.push(' shutdown');
    if (i.switchport) {
      if ((i.accessVlan ?? 1) !== 1) L.push(` switchport access vlan ${i.accessVlan}`);
    } else {
      if (i.encapVlan !== undefined) L.push(` vlan ${i.encapVlan}`);
      L.push(i.zone ? ` nameif ${i.zone}` : ' no nameif', i.zone ? ` security-level ${i.securityLevel ?? 0}` : ' no security-level');
      L.push(i.dhcpClient ? ` ip address dhcp${i.asaSetroute ? ' setroute' : ''}` : i.ip ? ` ip address ${i.ip} ${i.mask}` : ' no ip address');
    }
    L.push('!');
  }
  for (const s of a.same) L.push(`same-security-traffic permit ${s}`);
  for (const o of a.objs) L.push(`object ${o.kind === 'service' ? 'service' : 'network'} ${o.name}`, ...objText(o), ...(o.desc ? [` description ${o.desc}`] : []));
  for (const g of a.groups) L.push(`object-group ${g.kind} ${g.name}${g.proto ? ` ${g.proto}` : ''}`, ...g.items.map((x) => ` ${g.kind === 'network' && !x.startsWith('group-object') ? 'network-object ' : ''}${x}`));
  for (const l of a.acls) for (const x of l.lines) L.push(`access-list ${l.name} ${x}`);
  for (const r of a.nat) L.push(`nat (${r.in},${r.out}) source ${r.dynamic ? 'dynamic' : 'static'} ${r.real} ${r.mapped}${r.dst ? ` destination static ${r.dst} ${r.dst}` : ''}`);
  if (a.objs.some((o) => o.nat)) L.push('!');
  for (const o of a.objs) if (o.nat) L.push(`object network ${o.name}`, ` nat (${o.nat.in},${o.nat.out}) ${o.nat.dynamic ? 'dynamic' : 'static'} ${o.nat.to}${o.nat.svc ? ` service ${o.nat.svc.proto} ${o.nat.svc.real} ${o.nat.svc.mapped}` : ''}`);
  for (const p of ios.ipPools ?? []) L.push(`ip local pool ${p.name} ${p.start}-${p.end}`);
  for (const x of a.access) L.push(`access-group ${x.acl} ${x.dir === 'global' ? 'global' : `${x.dir} interface ${x.iface}`}`);
  for (const p of ios.ospf) L.push(`router ospf ${p.pid}`, ...(p.routerId ? [` router-id ${p.routerId}`] : []), ...p.networks.map((n) => ` network ${n.ip} ${n.wildcard} area ${n.area}`));
  for (const r of ios.staticRoutes) L.push(`route ${ifaces.find((i) => i.name === r.iface)?.zone ?? 'outside'} ${r.prefix} ${r.mask} ${r.nextHop} ${r.ad}`);
  for (const u of ios.users) L.push(`username ${u.name} password ${u.password} privilege ${u.privilege}`);
  for (const x of a.aaa ?? []) L.push(`aaa authentication ${x} console LOCAL`);
  if (a.httpOn) L.push('http server enable');
  L.push(...(a.extra ?? []).filter((x) => !x.startsWith('name ')));
  const c = ios.crypto;
  if (c) {
    for (const s of c.sets) L.push(`crypto ipsec ikev1 transform-set ${s.name} ${s.transforms.map((x) => x.replace(/ (\d+)$/, '-$1')).join(' ')}`);
    for (const x of c.dyn ?? []) L.push(`crypto dynamic-map ${x.name} ${x.seq} set ikev1 transform-set ${x.sets?.join(' ')}`);
    for (const m of c.maps) {
      const h = `crypto map ${m.name} ${m.seq}`;
      if (m.dyn) L.push(`${h} ipsec-isakmp dynamic ${m.dyn}`);
      if (m.acl) L.push(`${h} match address ${m.acl}`);
      if (m.pfs) L.push(`${h} set pfs ${m.pfs}`);
      if (m.life) L.push(`${h} set security-association lifetime seconds ${m.life}`);
      if (m.peer) L.push(`${h} set peer ${m.peer}`);
      if (m.sets) L.push(`${h} set ikev1 transform-set ${m.sets.join(' ')}`);
    }
    for (const i of ifaces) if (i.cryptoMap && i.zone) L.push(`crypto map ${i.cryptoMap} interface ${i.zone}`);
    for (const x of a.ike ?? []) L.push(`crypto ikev1 enable ${x}`);
    for (const p of c.policies) L.push(`crypto ikev1 policy ${p.prio}`, ` encryption ${p.enc.replace(' ', '-')}`, ` hash ${p.hash}`, ` authentication ${p.auth}`, ` group ${p.group}`, ` lifetime ${p.lifetime ?? 86400}`);
  }
  for (const m of a.mgmt) L.push(`${m.kind} ${m.ip} ${m.mask} ${m.iface}`);
  L.push(`telnet timeout ${a.telnetTime ?? 5}`, `ssh timeout ${a.sshTime ?? 5}`, '!');
  const dh = a.dhcpd;
  if (dh.auto) L.push(`dhcpd auto_config ${dh.auto}`);
  if (dh.dns) L.push(`dhcpd dns ${dh.dns.join(' ')}`);
  if (dh.domain) L.push(`dhcpd domain ${dh.domain}`);
  if (dh.lease) L.push(`dhcpd lease ${dh.lease}`);
  for (const [n, r] of Object.entries(dh.ranges)) L.push(`dhcpd address ${r[0]}-${r[1]} ${n}`);
  for (const n of dh.on) L.push(`dhcpd enable ${n}`);
  if (a.webvpn) L.push('webvpn', ...a.webvpn.map((x) => ` enable ${x}`));
  for (const p of a.policies) L.push(`group-policy ${p.name} internal`, ...(p.attrs.length ? [`group-policy ${p.name} attributes`, ...p.attrs.map((x) => ` ${x}`)] : []));
  for (const t of a.tunnels) {
    L.push(`tunnel-group ${t.name} type ${t.type ?? 'ipsec-l2l'}`);
    if (t.pool || t.policy) L.push(`tunnel-group ${t.name} general-attributes`, ...(t.pool ? [` address-pool ${t.pool}`] : []), ...(t.policy ? [` default-group-policy ${t.policy}`] : []));
    if (t.key !== undefined) L.push(`tunnel-group ${t.name} ipsec-attributes`, ` ikev1 pre-shared-key ${t.key}`);
  }
  L.push('!', 'class-map inspection_default', ' match default-inspection-traffic', '!');
  if (a.inspect.length) L.push('policy-map global_policy', ' class inspection_default', ...a.inspect.map((x) => `  inspect ${x}`), 'service-policy global_policy global');
  L.push(': end');
  return L.join('\n');
}
