// Security commands: zone-based firewall, CBAC, IPS, 802.1X.
import type { Args } from './parser';
import type { CliCtx, Mode } from './ios';
import type { Reg } from './routing';
import type { Device, Iface, IosConfig } from '../types';
import { findIface, shortIfName } from '../devices';
import { aaaOf, parseMethods } from '../aaa';
import { NBAR } from '../qos';
import { cryptoCfg } from '../ipsec';
import { SIGNATURES, sigActive, dot1xOn } from '../security';

const IFM = 'if,subif,ifrange';
const RT = 'router';
const SW = 'switch,l3switch';
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, k: string) => !!a.kw?.has(k);
const INVALID = "% Invalid input detected at '^' marker.";
const PROTOS = [...new Set([...Object.keys(NBAR).filter((x) => !['arp', 'cdp', 'ip', 'rtp', 'ipv6', 'gre', 'eigrp', 'ospf'].includes(x)), 'https'])].sort();

export function registerSecurity(cmd: Reg) {
  const conf = (p: string, f: (o: IosConfig, a: Args, c: CliCtx) => string | void, devs = RT) =>
    cmd('config', p, (c, a) => {
      const e = f(c.d.ios!, a, c);
      if (e) c.out.push(e);
      c.topo.rev++;
    }, { devs });
  const sub = (mode: string, p: string, f: (o: IosConfig, a: Args, c: CliCtx) => string | void, devs = RT) =>
    cmd(mode, p, (c, a) => {
      const e = f(c.d.ios!, a, c);
      if (e) c.out.push(e);
      c.topo.rev++;
    }, { devs });
  const face = (p: string, f: (i: Iface, a: Args, c: CliCtx) => string | void, devs = RT) =>
    cmd(IFM, p, (c, a) => {
      for (const n of c.s.ifaces) {
        const i = findIface(c.d, n);
        const e = i && f(i, a, c);
        if (e) return void c.out.push(e);
      }
      c.topo.rev++;
    }, { devs });
  const go = (c: CliCtx, m: Mode, s: string) => {
    c.s.setMode(m);
    c.s.sub = s;
  };

  // ------------------------------------------------------------------ zone-based firewall
  conf('zone security <word:z>', (o, a, c) => {
    const z = str(a, 'z');
    if (z === 'self') return '% The zone "self" exists already: it is the router itself';
    if (!o.zones?.includes(z)) o.zones = [...(o.zones ?? []), z];
    go(c, 'zone', z);
  });
  conf('no zone security <word:z>', (o, a) => {
    if (o.zonePairs?.some((p) => p.src === str(a, 'z') || p.dst === str(a, 'z'))) return `% Zone ${str(a, 'z')} is used by a zone-pair: remove it first`;
    o.zones = (o.zones ?? []).filter((x) => x !== str(a, 'z'));
  });
  sub('zone', 'description <rest:t>', () => undefined);
  for (const how of ['', ' {match-any|match-all}:how']) {
    conf(`class-map type inspect${how} <word:n>`, (o, a, c) => {
      const l = (o.icmaps ??= []);
      const n = str(a, 'n');
      const m = l.find((x) => x.name === n);
      if (!m) l.push({ name: n, any: str(a, 'how') === 'match-any' || undefined, match: [] });
      else if (a.how) m.any = str(a, 'how') === 'match-any' || undefined;
      go(c, 'icmap', n);
    });
    conf(`no class-map type inspect${how} <word:n>`, (o, a) => {
      if (o.ipmaps?.some((p) => p.classes.some((x) => x.cls === str(a, 'n')))) return `% Class-map ${str(a, 'n')} is being used`;
      o.icmaps = (o.icmaps ?? []).filter((x) => x.name !== str(a, 'n'));
    });
  }
  const cm = (o: IosConfig, c: CliCtx) => o.icmaps?.find((x) => x.name === c.s.sub);
  for (const no of ['', 'no ']) {
    const put = (o: IosConfig, c: CliCtx, by: 'protocol' | 'acl' | 'class', v: string) => {
      const m = cm(o, c);
      if (!m) return;
      m.match = m.match.filter((x) => !(x.by === by && x.v === v));
      if (!no) m.match.push({ by, v });
    };
    sub('icmap', `${no}match protocol <word:p>`, (o, a, c) => {
      const w = str(a, 'p').toLowerCase();
      const l = PROTOS.includes(w) ? [w] : PROTOS.filter((x) => x.startsWith(w));
      if (l.length !== 1) return `${INVALID}\n! PacketShala knows: ${PROTOS.join(', ')}`;
      put(o, c, 'protocol', l[0]);
    });
    sub('icmap', `${no}match access-group <num:n:1-2699>`, (o, a, c) => put(o, c, 'acl', String(Number(a.n))));
    sub('icmap', `${no}match access-group name <word:n>`, (o, a, c) => put(o, c, 'acl', str(a, 'n')));
    sub('icmap', `${no}match class-map <word:n>`, (o, a, c) => (o.icmaps?.some((x) => x.name === str(a, 'n')) ? put(o, c, 'class', str(a, 'n')) : `% Class-map ${str(a, 'n')} does not exist`));
  }
  conf('policy-map type inspect <word:n>', (o, a, c) => {
    const l = (o.ipmaps ??= []);
    if (!l.some((x) => x.name === str(a, 'n'))) l.push({ name: str(a, 'n'), classes: [] });
    go(c, 'ipmap', str(a, 'n'));
  });
  conf('no policy-map type inspect <word:n>', (o, a) => {
    if (o.zonePairs?.some((z) => z.policy === str(a, 'n'))) return `% Policy-map ${str(a, 'n')} is being used`;
    o.ipmaps = (o.ipmaps ?? []).filter((x) => x.name !== str(a, 'n'));
  });
  const pm = (o: IosConfig, c: CliCtx) => o.ipmaps?.find((x) => x.name === c.s.sub.split('|')[0]);
  const openClass = (o: IosConfig, c: CliCtx, n: string) => {
    const p = pm(o, c)!;
    if (n !== 'class-default' && !o.icmaps?.some((x) => x.name === n)) return `% Class-map ${n} does not exist ("class-map type inspect match-any ${n}")`;
    if (!p.classes.some((x) => x.cls === n)) p.classes = [...p.classes.filter((x) => x.cls !== 'class-default'), { cls: n }, ...p.classes.filter((x) => x.cls === 'class-default')];
    go(c, 'ipclass', `${p.name}|${n}`);
  };
  // from the class of a policy map one can go straight to the next class
  for (const m of ['ipmap', 'ipclass']) {
    sub(m, 'class type inspect <word:n>', (o, a, c) => openClass(o, c, str(a, 'n')));
    sub(m, 'class class-default', (o, _a, c) => openClass(o, c, 'class-default'));
    sub(m, 'no class type inspect <word:n>', (o, a, c) => void (pm(o, c)!.classes = pm(o, c)!.classes.filter((x) => x.cls !== str(a, 'n'))));
  }
  const act = (o: IosConfig, c: CliCtx) => pm(o, c)?.classes.find((x) => x.cls === c.s.sub.split('|')[1]);
  sub('ipclass', 'inspect', (o, _a, c) => {
    const x = act(o, c)!;
    if (x.cls === 'class-default') return '% Inspect action is not allowed in class-default';
    Object.assign(x, { action: 'inspect', log: undefined });
  });
  sub('ipclass', '{pass|drop}:w [log]', (o, a, c) => void Object.assign(act(o, c)!, { action: str(a, 'w'), log: has(a, 'log') || undefined }));
  sub('ipclass', 'no {inspect|pass|drop}:w', (o, _a, c) => void delete act(o, c)!.action);
  conf('zone-pair security <word:n> source <word:s> destination <word:d>', (o, a, c) => {
    const [n, s, d] = [str(a, 'n'), str(a, 's'), str(a, 'd')];
    for (const z of [s, d]) if (z !== 'self' && !o.zones?.includes(z)) return `% Zone ${z} does not exist ("zone security ${z}")`;
    if (s === d) return '% Source and destination zone are the same';
    const same = o.zonePairs?.find((x) => x.src === s && x.dst === d && x.name !== n);
    if (same) return `% Zone-pair ${same.name} already connects ${s} and ${d}`;
    const l = (o.zonePairs ??= []);
    const x = l.find((y) => y.name === n);
    if (x) Object.assign(x, { src: s, dst: d });
    else l.push({ name: n, src: s, dst: d });
    go(c, 'zonepair', n);
  });
  for (const t of ['', ' source <word:s> destination <word:d>']) conf(`no zone-pair security <word:n>${t}`, (o, a) => void (o.zonePairs = (o.zonePairs ?? []).filter((x) => x.name !== str(a, 'n'))));
  sub('zonepair', 'service-policy type inspect <word:p>', (o, a, c) => {
    if (!o.ipmaps?.some((x) => x.name === str(a, 'p'))) return `% Policy-map ${str(a, 'p')} does not exist ("policy-map type inspect ${str(a, 'p')}")`;
    o.zonePairs!.find((x) => x.name === c.s.sub)!.policy = str(a, 'p');
  });
  sub('zonepair', 'no service-policy type inspect [<word:p>]', (o, _a, c) => void delete o.zonePairs!.find((x) => x.name === c.s.sub)!.policy);
  sub('zonepair', 'description <rest:t>', () => undefined);
  face('zone-member security <word:z>', (i, a, c) => {
    if (!c.d.ios!.zones?.includes(str(a, 'z'))) return `% Zone ${str(a, 'z')} does not exist ("zone security ${str(a, 'z')}")`;
    i.zsec = str(a, 'z');
  });
  face('no zone-member security [<word:z>]', (i) => void delete i.zsec);

  // ------------------------------------------------------------------ CBAC
  conf('ip inspect name <word:n> <word:p>', (o, a) => {
    const w = str(a, 'p').toLowerCase();
    if (!PROTOS.includes(w)) return `${INVALID}\n! PacketShala knows: ${PROTOS.join(', ')}`;
    const l = ((o.inspects ??= {})[str(a, 'n')] ??= []);
    if (!l.includes(w)) l.push(w);
  });
  conf('no ip inspect name <word:n> [<word:p>]', (o, a) => {
    const [n, p] = [str(a, 'n'), str(a, 'p')];
    if (!o.inspects?.[n]) return;
    o.inspects[n] = p ? o.inspects[n].filter((x) => x !== p) : [];
    if (!o.inspects[n].length) delete o.inspects[n];
  });
  conf('[no] ip inspect audit-trail', (o, a) => void (o.extraLines = [...o.extraLines.filter((x) => x !== 'ip inspect audit-trail'), ...(has(a, 'no') ? [] : ['ip inspect audit-trail'])]));
  face('ip inspect <word:n> {in|out}:d', (i, a, c) => {
    if (!c.d.ios!.inspects?.[str(a, 'n')]) return `% The inspection rule ${str(a, 'n')} does not exist ("ip inspect name ${str(a, 'n')} tcp")`;
    if (str(a, 'd') === 'in') i.inspectIn = str(a, 'n');
    else i.inspectOut = str(a, 'n');
  });
  face('no ip inspect <word:n> {in|out}:d', (i, a) => void delete i[str(a, 'd') === 'in' ? 'inspectIn' : 'inspectOut']);

  // ------------------------------------------------------------------ IPS
  const ips = (o: IosConfig) => (o.ips ??= {});
  conf('ip ips name <word:n>', (o, a) => void ((ips(o).names ??= {})[str(a, 'n')] = ''));
  conf('ip ips name <word:n> list <word:l>', (o, a) => void ((ips(o).names ??= {})[str(a, 'n')] = str(a, 'l')));
  conf('no ip ips name <word:n>', (o, a) => void delete ips(o).names?.[str(a, 'n')]);
  conf('ip ips config location <word:f>', (o, a) => void (ips(o).location = str(a, 'f')));
  conf('no ip ips config location', (o) => void delete ips(o).location);
  conf('[no] ip ips notify log', (o, a) => void (ips(o).notify = !has(a, 'no')));
  conf('ip ips signature-category', (_o, _a, c) => go(c, 'ipscat', ''));
  // the next category or signature may follow without "exit"
  const cat = (p: string, name: string) => ['ipscat', 'ipsact'].forEach((m) => sub(m, `category ${p}`, (_o, _a, c) => (m === 'ipsact' && c.s.sub.startsWith('s|') ? INVALID : go(c, 'ipsact', `c|${name}`))));
  cat('all', 'all');
  cat('ios_ips basic', 'ios_ips basic');
  cat('ios_ips advanced', 'ios_ips advanced');
  sub('ipsact', 'retired {true|false}:v', (o, a, c) => {
    const [k, id] = c.s.sub.split('|');
    if (k === 'c') {
      (ips(o).categories ??= {})[id] = str(a, 'v') === 'true';
      if (str(a, 'v') === 'false') c.out.push('! PacketShala hint: the signatures of this category are loaded. ICMP signatures such as 2004 are disabled by default: "ip ips signature-definition", "signature 2004 0", "status", "enabled true"');
    } else ((ips(o).sigs ??= {})[id] ??= {}).retired = str(a, 'v') === 'true';
  });
  sub('ipsact', 'enabled {true|false}:v', (o, a, c) => {
    const [k, id] = c.s.sub.split('|');
    if (k === 'c') return INVALID;
    ((ips(o).sigs ??= {})[id] ??= {}).enabled = str(a, 'v') === 'true';
  });
  sub('ipsact', 'event-action <rest:x>', (o, a, c) => {
    const [k, id] = c.s.sub.split('|');
    if (k === 'c') return INVALID;
    const all = ['produce-alert', 'deny-packet-inline', 'deny-connection-inline', 'deny-attacker-inline', 'reset-tcp-connection'];
    const l = str(a, 'x').split(/\s+/);
    const bad = l.find((x) => !all.includes(x));
    if (bad) return `${INVALID}\n! ${all.join(' | ')}`;
    const s = ((ips(o).sigs ??= {})[id] ??= {});
    s.actions = [...new Set([...(s.actions ?? []), ...l])];
  });
  sub('ipsact', 'no event-action', (o, _a, c) => void delete ips(o).sigs?.[c.s.sub.split('|')[1]]?.actions);
  conf('ip ips signature-definition', (_o, _a, c) => go(c, 'ipsdef', ''));
  sub('ipsdef', 'signature <num:n:1-65535> [<num:s:0-255>]', (_o, a, c) => {
    const id = `${Number(a.n)} ${Number(a.s ?? 0)}`;
    if (!SIGNATURES.some((s) => s.id === id)) return `% Signature ${id.replace(' ', ':')} is not in the signature file\n! PacketShala has: ${SIGNATURES.map((s) => `${s.id.replace(' ', ':')} ${s.name}`).join(', ')}`;
    go(c, 'ipssig', id);
  });
  sub('ipssig', 'status', (_o, _a, c) => go(c, 'ipsact', `s|${c.s.sub}`));
  sub('ipssig', 'engine', (_o, _a, c) => go(c, 'ipsact', `s|${c.s.sub}`));
  face('ip ips <word:n> {in|out}:d', (i, a, c) => {
    if (!(str(a, 'n') in (c.d.ios!.ips?.names ?? {}))) return `% The IPS rule ${str(a, 'n')} does not exist ("ip ips name ${str(a, 'n')}")`;
    if (str(a, 'd') === 'in') i.ipsIn = str(a, 'n');
    else i.ipsOut = str(a, 'n');
  });
  face('no ip ips <word:n> {in|out}:d', (i, a) => void delete i[str(a, 'd') === 'in' ? 'ipsIn' : 'ipsOut']);

  // ------------------------------------------------------------------ remote access VPN (Easy VPN server)
  const cr = (c: CliCtx) => cryptoCfg(c.d);
  conf('crypto isakmp client configuration group <word:n>', (_o, a, c) => {
    const l = (cr(c).groups ??= []);
    if (!l.some((g) => g.name === str(a, 'n'))) l.push({ name: str(a, 'n') });
    go(c, 'ezvpn', str(a, 'n'));
  });
  conf('no crypto isakmp client configuration group <word:n>', (_o, a, c) => void (cr(c).groups = (cr(c).groups ?? []).filter((g) => g.name !== str(a, 'n'))));
  const grp = (p: string, f: (g: NonNullable<ReturnType<typeof cryptoCfg>['groups']>[number], a: Args) => void) => sub('ezvpn', p, (_o, a, c) => f(cr(c).groups!.find((g) => g.name === c.s.sub)!, a));
  grp('key <word:k>', (g, a) => (g.key = str(a, 'k')));
  grp('pool <word:p>', (g, a) => (g.pool = str(a, 'p')));
  grp('acl <word:l>', (g, a) => (g.acl = str(a, 'l')));
  grp('dns <ip:x> [<ip:y>]', (g, a) => (g.dns = str(a, 'x')));
  grp('domain <word:x>', (g, a) => (g.domain = str(a, 'x')));
  grp('netmask <ip:m>', (g, a) => (g.mask = str(a, 'm')));
  conf('crypto dynamic-map <word:n> <num:q:1-65535>', (_o, a, c) => {
    const l = (cr(c).dyn ??= []);
    if (!l.some((g) => g.name === str(a, 'n') && g.seq === Number(a.q))) l.push({ name: str(a, 'n'), seq: Number(a.q) });
    go(c, 'dynmap', `${str(a, 'n')}|${Number(a.q)}`);
  });
  conf('no crypto dynamic-map <word:n> [<num:q:1-65535>]', (_o, a, c) => void (cr(c).dyn = (cr(c).dyn ?? []).filter((g) => g.name !== str(a, 'n'))));
  const dyn = (c: CliCtx) => cr(c).dyn!.find((g) => `${g.name}|${g.seq}` === c.s.sub)!;
  sub('dynmap', 'set transform-set <rest:s>', (_o, a, c) => {
    const l = str(a, 's').split(/\s+/);
    const bad = l.find((x) => !cr(c).sets.some((s) => s.name === x));
    if (bad) return `ERROR: transform set with tag "${bad}" does not exist.`;
    dyn(c).sets = l;
  });
  sub('dynmap', '[no] reverse-route', (_o, a, c) => void (dyn(c).reverse = !has(a, 'no') || undefined));
  conf('crypto map <word:n> <num:q:1-65535> ipsec-isakmp dynamic <word:d>', (_o, a, c) => {
    if (!cr(c).dyn?.some((x) => x.name === str(a, 'd'))) return `ERROR: Dynamic crypto map ${str(a, 'd')} does not exist`;
    cr(c).maps = [...cr(c).maps.filter((m) => !(m.name === str(a, 'n') && m.seq === Number(a.q))), { name: str(a, 'n'), seq: Number(a.q), dyn: str(a, 'd') }];
  });
  const opt = (c: CliCtx, a: Args) => ((cr(c).mapOpts ??= {})[str(a, 'n')] ??= {});
  conf('crypto map <word:n> client authentication list <word:l>', (_o, a, c) => void (opt(c, a).authen = str(a, 'l')));
  conf('crypto map <word:n> isakmp authorization list <word:l>', (_o, a, c) => void (opt(c, a).author = str(a, 'l')));
  conf('crypto map <word:n> client configuration address {respond|initiate}:w', (_o, a, c) => void (opt(c, a).respond = true));

  conf('aaa authorization network <word:l> <rest:m>', (o, a) => {
    if (!o.aaaNewModel) return '% Invalid input detected: AAA is off, enter "aaa new-model" first';
    const l = `aaa authorization network ${str(a, 'l')} `;
    o.extraLines = [...o.extraLines.filter((x) => !x.startsWith(l)), `${l}${str(a, 'm')}`];
  });
  conf('no aaa authorization network <word:l> [<rest:m>]', (o, a) => void (o.extraLines = o.extraLines.filter((x) => !x.startsWith(`aaa authorization network ${str(a, 'l')} `))));

  // ------------------------------------------------------------------ 802.1X
  conf('dot1x system-auth-control', (o) => void (o.dot1x = true), SW);
  conf('no dot1x system-auth-control', (o) => void delete o.dot1x, SW);
  conf('aaa authentication dot1x default <rest:m>', (o, a, c) => {
    if (!o.aaaNewModel) return '% Invalid input detected: AAA is off, enter "aaa new-model" first';
    const m = parseMethods(str(a, 'm'));
    if (!m) return '% Invalid method list. Use: group radius | group NAME | local | none';
    aaaOf(c.d).dot1x = m;
  }, SW);
  conf('no aaa authentication dot1x default [<rest:m>]', (_o, _a, c) => void delete aaaOf(c.d).dot1x, SW);
  const port = (i: Iface) => (i.switchport && i.kind === 'eth' ? undefined : '% Invalid input detected: 802.1X works on switch ports');
  for (const w of ['authentication', 'dot1x']) {
    face(`${w} port-control {auto|force-authorized|force-unauthorized}:m`, (i, a) => {
      if (port(i)) return port(i);
      if (i.swMode !== 'access') return `% Error: 802.1X can not be configured on a dynamic or trunk port ("switchport mode access" first)`;
      i.dot1x = { ...i.dot1x, control: str(a, 'm') as 'auto' };
    }, SW);
    face(`no ${w} port-control [{auto|force-authorized|force-unauthorized}:m]`, (i) => void delete i.dot1x?.control, SW);
  }
  face('dot1x pae authenticator', (i) => port(i) ?? void (i.dot1x = { ...i.dot1x, pae: true }), SW);
  face('no dot1x pae [authenticator]', (i) => void delete i.dot1x?.pae, SW);
  const vlan = '<num:v:1-4094>';
  face(`dot1x guest-vlan ${vlan}`, (i, a) => port(i) ?? void (i.dot1x = { ...i.dot1x, guest: Number(a.v) }), SW);
  face(`authentication event no-response action authorize vlan ${vlan}`, (i, a) => port(i) ?? void (i.dot1x = { ...i.dot1x, guest: Number(a.v) }), SW);
  face(`authentication event fail action authorize vlan ${vlan}`, (i, a) => port(i) ?? void (i.dot1x = { ...i.dot1x, authFail: Number(a.v) }), SW);
  face('no authentication event no-response', (i) => void delete i.dot1x?.guest, SW);
  face('no dot1x guest-vlan', (i) => void delete i.dot1x?.guest, SW);
  face('no authentication event fail', (i) => void delete i.dot1x?.authFail, SW);

  // ------------------------------------------------------------------ show
  const show = (p: string, f: (d: Device, a: Args, c: CliCtx) => string[], devs = RT) => cmd('priv', `show ${p}`, (c, a) => void c.out.push(...f(c.d, a, c)), { devs });
  const zoneText = (d: Device, only?: string) => {
    const L = ['zone self', '  Description: System defined zone', ''];
    for (const z of d.ios!.zones ?? []) if (!only || only === z) L.push(`zone ${z}`, '  Member Interfaces:', ...d.interfaces.filter((i) => i.zsec === z).map((i) => `    ${i.name}`), '');
    return only ? L.slice(3) : L;
  };
  show('zone security [<word:z>]', (d, a) => zoneText(d, str(a, 'z')));
  show('zone-pair security', (d) => (d.ios!.zonePairs ?? []).flatMap((z) => [`Zone-pair name ${z.name}`, `    Source-Zone ${z.src}  Destination-Zone ${z.dst}`, `    service-policy ${z.policy ?? 'not configured'}`]));
  show('class-map type inspect', (d) => (d.ios!.icmaps ?? []).flatMap((m) => [` Class Map type inspect match-${m.any ? 'any' : 'all'} ${m.name}`, ...m.match.map((x) => `   Match ${x.by === 'acl' ? 'access-group' : x.by === 'class' ? 'class-map' : 'protocol'} ${x.v}`), '']));
  show('policy-map type inspect', (d) => (d.ios!.ipmaps ?? []).flatMap((p) => [`  Policy Map type inspect ${p.name}`, ...p.classes.flatMap((x) => [`    Class ${x.cls}`, `      ${x.action ?? 'Drop'}`])]));
  show('policy-map type inspect zone-pair [<word:n>]', (d, a) => (d.ios!.zonePairs ?? []).filter((z) => !a.n || z.name === str(a, 'n')).flatMap((z) => {
    const p = d.ios!.ipmaps?.find((x) => x.name === z.policy);
    const l = p ? [...p.classes, ...(p.classes.some((x) => x.cls === 'class-default') ? [] : [{ cls: 'class-default', action: 'drop' as const }])] : [];
    return ['', ` policy exists on zp ${z.name}`, ` Zone-pair: ${z.name}`, '', `  Service-policy inspect : ${z.policy ?? 'none'}`, ...l.flatMap((x) => ['', `    Class-map: ${x.cls}`, `      ${(x.action ?? 'drop').replace(/^./, (y) => y.toUpperCase())}`, `        ${d.runtime.zpf?.[`${z.name}|${x.cls}`]?.hits ?? 0} packets`])];
  }));
  show('ip inspect {all|config|interfaces|name|sessions}:w [<word:n>]', (d, a) => {
    const w = str(a, 'w');
    const L: string[] = [];
    if (w !== 'interfaces' && w !== 'sessions') for (const [n, l] of Object.entries(d.ios!.inspects ?? {})) if (!a.n || n === str(a, 'n')) L.push('Inspection Rule Configuration', ` Inspection name ${n}`, ...l.map((x) => `    ${x} alert is on audit-trail is off timeout ${x === 'udp' ? 30 : x === 'icmp' ? 10 : 3600}`));
    if (w === 'interfaces' || w === 'all') for (const i of d.interfaces) if (i.inspectIn || i.inspectOut) L.push(`Interface ${i.name}`, `  Inbound inspection rule is ${i.inspectIn ?? 'not set'}`, `  Outgoing inspection rule is ${i.inspectOut ?? 'not set'}`, `  Inbound access list is ${i.aclIn ?? 'not set'}`, `  Outgoing access list is ${i.aclOut ?? 'not set'}`);
    if (w === 'sessions') L.push('! PacketShala: a test is over in one moment, so no connection stays open here. Packet flow shows "Firewall (ip inspect ...)" for the answers.');
    return L;
  });
  show('ip ips {all|configuration|interfaces}:w', (d) => {
    const o = d.ios!.ips ?? {};
    return ['IPS Signature File Configuration Status', `    Configured Config Locations: ${o.location ?? 'none'}`, '', 'IPS Auto Update is not currently configured', '', 'IPS Syslog and SDEE Notification Status', `    Event notification through syslog is ${o.notify === false ? 'disabled' : 'enabled'}`, '', 'IPS Signature Status', `    Total Active Signatures: ${o.categories || o.sigs ? SIGNATURES.filter((s) => sigActive(d, s.id)).length : 0}`, `    Total Inactive Signatures: ${o.categories || o.sigs ? SIGNATURES.filter((s) => !sigActive(d, s.id)).length : SIGNATURES.length}`, '', 'IPS Rule Configuration', ...Object.entries(o.names ?? {}).map(([n, l]) => `  IPS name ${n}${l ? ` list ${l}` : ''}`), '', 'IPS Category CLI Configuration:', ...Object.entries(o.categories ?? {}).map(([n, r]) => `    Category ${n}:\n        Retire: ${r ? 'True' : 'False'}`), 'Interface Configuration', ...d.interfaces.filter((i) => i.ipsIn || i.ipsOut).flatMap((i) => [`  Interface ${i.name}`, `    Inbound IPS rule is ${i.ipsIn ?? 'not set'}`, `    Outgoing IPS rule is ${i.ipsOut ?? 'not set'}`]), ...(o.names && !o.location ? ['! PacketShala hint: real routers also need a folder for the signatures: "mkdir ipsdir" and "ip ips config location flash:ipsdir"'] : [])];
  });
  show('ip ips signatures', (d) => ['SigID:SubID  En  Ret  Sev  Hits  Name', ...SIGNATURES.map((s) => `${s.id.replace(' ', ':').padEnd(12)} ${sigOn(d, s.id) ? 'Y ' : 'N '}  ${sigActive(d, s.id) || d.ios!.ips?.sigs?.[s.id]?.retired === false ? 'N' : 'Y'}    ${String(s.sev).padEnd(4)} ${String(d.runtime.ipsHits?.[s.id] ?? 0).padEnd(5)} ${s.name}`)]);
  const one = (d: Device, i: Iface) => {
    const r = d.runtime.dot1x?.[i.name];
    return [`Dot1x Info for ${i.name}`, '-----------------------------------', `PAE                       = ${i.dot1x?.pae ? 'AUTHENTICATOR' : 'NONE'}`, `PortControl               = ${(i.dot1x?.control ?? 'force-authorized').toUpperCase().replace('-', '_')}`, `ControlDirection          = Both`, `HostMode                  = SINGLE_HOST`, `Port Status               = ${!dot1xOn(d, i) || (r?.ok && i.dot1x?.control === 'auto') ? 'AUTHORIZED' : 'UNAUTHORIZED'}`, ...(r?.user ? [`Supplicant                = ${r.mac} (${r.user})`] : []), ...(r?.vlan ? [`Vlan                      = ${r.vlan}`] : []), ...(r?.why ? [`! PacketShala hint: ${r.why}`] : [])];
  };
  show('dot1x [all]', (d) => [`Sysauthcontrol              ${d.ios!.dot1x ? 'Enabled' : 'Disabled'}`, 'Dot1x Protocol Version            3', '', ...d.interfaces.filter((i) => i.dot1x).flatMap((i) => [...one(d, i), ''])], SW);
  show('dot1x interface <if:if>', (d, a) => {
    const i = findIface(d, str(a, 'if'));
    return i ? one(d, i) : ['% Invalid interface'];
  }, SW);
  show('authentication sessions', (d) => ['Interface  MAC Address     Method   Domain   Status         Session ID', ...d.interfaces.filter((i) => i.dot1x?.control === 'auto').map((i) => {
    const r = d.runtime.dot1x?.[i.name];
    return `${shortIfName(i.name).padEnd(10)} ${(r?.mac ?? '(unknown)').padEnd(15)} dot1x    DATA     ${r?.ok ? 'Authz Success ' : 'Authz Failed  '} 0A000001000000${(d.interfaces.indexOf(i) + 16).toString(16).toUpperCase()}`;
  })], SW);
}
const sigOn = (d: Device, id: string) => d.ios!.ips?.sigs?.[id]?.enabled === true;

/** running-config */
export function securityIfLines(i: Iface): string[] {
  const L: string[] = [];
  if (i.zsec) L.push(` zone-member security ${i.zsec}`);
  if (i.inspectIn) L.push(` ip inspect ${i.inspectIn} in`);
  if (i.inspectOut) L.push(` ip inspect ${i.inspectOut} out`);
  if (i.ipsIn) L.push(` ip ips ${i.ipsIn} in`);
  if (i.ipsOut) L.push(` ip ips ${i.ipsOut} out`);
  if (i.dot1x?.authFail) L.push(` authentication event fail action authorize vlan ${i.dot1x.authFail}`);
  if (i.dot1x?.guest) L.push(` authentication event no-response action authorize vlan ${i.dot1x.guest}`);
  if (i.dot1x?.control) L.push(` authentication port-control ${i.dot1x.control}`);
  if (i.dot1x?.pae) L.push(' dot1x pae authenticator');
  return L;
}
export function securityLines(o: IosConfig): string[] {
  const L: string[] = [];
  if (o.aaaNewModel && o.aaa?.dot1x) L.push(`aaa authentication dot1x default ${o.aaa.dot1x.join(' ')}`);
  if (o.dot1x) L.push('dot1x system-auth-control');
  for (const [n, l] of Object.entries(o.inspects ?? {})) for (const p of l) L.push(`ip inspect name ${n} ${p}`);
  if (o.ips) {
    if (o.ips.location) L.push(`ip ips config location ${o.ips.location}`);
    if (o.ips.notify) L.push('ip ips notify log');
    for (const [n, l] of Object.entries(o.ips.names ?? {})) L.push(`ip ips name ${n}${l ? ` list ${l}` : ''}`);
    if (o.ips.categories) L.push('ip ips signature-category', ...Object.entries(o.ips.categories).flatMap(([n, r]) => [` category ${n}`, `  retired ${r}`]), '!');
    if (o.ips.sigs) L.push('ip ips signature-definition', ...Object.entries(o.ips.sigs).flatMap(([id, s]) => [` signature ${id}`, ...(s.enabled !== undefined || s.retired !== undefined ? ['  status', ...(s.enabled !== undefined ? [`   enabled ${s.enabled}`] : []), ...(s.retired !== undefined ? [`   retired ${s.retired}`] : []), '   exit'] : []), ...(s.actions ? ['  engine', `   event-action ${s.actions.join(' ')}`, '   exit'] : [])]), '!');
  }
  for (const m of [...(o.icmaps ?? [])].sort((a, b) => Number(a.match.some((x) => x.by === 'class')) - Number(b.match.some((x) => x.by === 'class')))) L.push(`class-map type inspect match-${m.any ? 'any' : 'all'} ${m.name}`, ...m.match.map((x) => ` match ${x.by === 'acl' ? `access-group ${/^\d+$/.test(x.v) ? '' : 'name '}` : x.by === 'class' ? 'class-map ' : 'protocol '}${x.v}`));
  for (const p of o.ipmaps ?? []) L.push(`policy-map type inspect ${p.name}`, ...p.classes.flatMap((x) => [x.cls === 'class-default' ? ' class class-default' : ` class type inspect ${x.cls}`, ...(x.action ? [`  ${x.action}${x.log ? ' log' : ''}`] : [])]));
  for (const z of o.zones ?? []) L.push(`zone security ${z}`);
  for (const z of o.zonePairs ?? []) L.push(`zone-pair security ${z.name} source ${z.src} destination ${z.dst}`, ...(z.policy ? [` service-policy type inspect ${z.policy}`] : []));
  return L.length ? [...L, '!'] : L;
}
/** remote access part of the crypto configuration: before and after the crypto maps */
export function ezvpnLines(o: IosConfig): string[] {
  const c = o.crypto;
  if (!c) return [];
  return [
    ...(c.groups ?? []).flatMap((g) => [`crypto isakmp client configuration group ${g.name}`, ...(g.key !== undefined ? [` key ${g.key}`] : []), ...(g.dns ? [` dns ${g.dns}`] : []), ...(g.domain ? [` domain ${g.domain}`] : []), ...(g.pool ? [` pool ${g.pool}`] : []), ...(g.acl ? [` acl ${g.acl}`] : []), ...(g.mask ? [` netmask ${g.mask}`] : []), '!']),
    ...(c.dyn ?? []).flatMap((x) => [`crypto dynamic-map ${x.name} ${x.seq}`, ...(x.sets ? [` set transform-set ${x.sets.join(' ')}`] : []), ...(x.reverse ? [' reverse-route'] : []), '!']),
    ...Object.entries(c.mapOpts ?? {}).flatMap(([n, x]) => [...(x.authen ? [`crypto map ${n} client authentication list ${x.authen}`] : []), ...(x.author ? [`crypto map ${n} isakmp authorization list ${x.author}`] : []), ...(x.respond ? [`crypto map ${n} client configuration address respond`] : [])]),
  ];
}
