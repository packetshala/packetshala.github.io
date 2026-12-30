// WAN commands of a router: Frame Relay, PPPoE server and client, Dialer and Virtual-Template
// interfaces, address pools for PPP, and their show commands.
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import type { Device, Iface, IosConfig } from '../types';
import { findIface, shortIfName } from '../devices';
import { getState } from '../compute';
import { ipToInt } from '../ip';
import { key } from '../l2';

const IFM = 'if,subif,ifrange';
const EXEC = 'user,priv';
const RT = 'router';
const D = '<num:d:16-1007>';
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, k: string) => !!a.kw?.has(k);

/** main interface of a sub-interface, or the interface itself */
const mainOf = (d: Device, i: Iface): Iface => (i.kind === 'subif' && i.parent ? (findIface(d, i.parent) ?? i) : i);

export function registerWan(cmd: Reg) {
  const face = (p: string, f: (i: Iface, a: Args, c: CliCtx) => string | void) =>
    cmd(IFM, p, (c, a) => {
      for (const n of c.s.ifaces) {
        const i = findIface(c.d, n);
        const e = i && f(i, a, c);
        if (e) return void c.out.push(e);
      }
      c.topo.rev++;
    }, { devs: RT });
  const fr = (p: string, f: (i: Iface, a: Args, c: CliCtx) => string | void) =>
    face(p, (i, a, c) => {
      const m = mainOf(c.d, i);
      if (m.kind !== 'serial') return '% Invalid input detected: Frame Relay is configured on serial interfaces';
      if (m.encap !== 'frame-relay') return `% ${m.name}: "encapsulation frame-relay" is needed first`;
      return f(i, a, c);
    });

  // ---- Frame Relay
  face('encapsulation frame-relay [{ietf|cisco}:t]', (i, a) => {
    if (i.kind !== 'serial') return '% Invalid input detected: Frame Relay is configured on serial interfaces';
    i.encap = 'frame-relay';
    delete i.pppAuth;
    delete i.papSent;
    i.frIetf = str(a, 't') === 'ietf' || undefined;
  });
  fr(`frame-relay interface-dlci ${D} [{cisco|ietf}:t]`, (i, a, c) => {
    const n = Number(a.d);
    const other = c.d.interfaces.find((x) => x !== i && (x.name === mainOf(c.d, i).name || x.parent === mainOf(c.d, i).name) && x.frDlcis?.includes(n));
    if (other) return `%PVC ${n} is already assigned to interface ${other.name}`;
    if (i.frType === 'point-to-point' && i.frDlcis?.length && !i.frDlcis.includes(n)) return `%PVC is already defined: a point-to-point sub-interface has one DLCI (${i.frDlcis[0]})`;
    i.frDlcis = [...new Set([...(i.frDlcis ?? []), n])];
  });
  fr(`no frame-relay interface-dlci ${D}`, (i, a) => void (i.frDlcis = (i.frDlcis ?? []).filter((x) => x !== Number(a.d))));
  fr(`frame-relay map ip <ip:ip> ${D} [broadcast] [{cisco|ietf}:t]`, (i, a) => {
    if (i.frType === 'point-to-point') return 'FRAME-RELAY INTERFACE-DLCI command should be used on point-to-point interfaces';
    const ip = str(a, 'ip');
    i.frMaps = [...(i.frMaps ?? []).filter((m) => m.ip !== ip), { ip, dlci: Number(a.d), broadcast: has(a, 'broadcast') || undefined, ietf: str(a, 't') === 'ietf' || undefined }];
    if (i.kind === 'subif') i.frDlcis = [...new Set([...(i.frDlcis ?? []), Number(a.d)])];
  });
  fr(`no frame-relay map ip <ip:ip> [${D}] [broadcast]`, (i, a) => void (i.frMaps = (i.frMaps ?? []).filter((m) => m.ip !== str(a, 'ip'))));
  for (const t of ['', ` ip ${D}`]) {
    fr(`frame-relay inverse-arp${t}`, (i) => void delete i.frNoInverse);
    fr(`no frame-relay inverse-arp${t}`, (i) => void (i.frNoInverse = true));
  }
  fr('frame-relay lmi-type {cisco|ansi|q933a}:t', (i, a) => (i.kind === 'subif' ? '% Invalid input detected: the LMI type belongs to the main interface' : void (i.frLmi = str(a, 't') as 'cisco')));
  fr('no frame-relay lmi-type [{cisco|ansi|q933a}:t]', (i) => void delete i.frLmi);

  // ---- PPPoE and PPP
  const eth = (i: Iface) => (i.kind === 'eth' ? undefined : '% Invalid input detected: PPPoE needs an Ethernet interface');
  for (const t of ['', ' group <word:g>']) {
    // the client side also needs "pppoe enable": without a group it is only a server when the group "global" exists
    face(`pppoe enable${t}`, (i, a) => eth(i) ?? void (i.pppoeServer = str(a, 'g') ?? 'global'));
    face(`no pppoe enable${t}`, (i) => void delete i.pppoeServer);
  }
  face('pppoe-client dial-pool-number <num:n:1-255>', (i, a) => eth(i) ?? void (i.pppoeClient = Number(a.n)));
  face('no pppoe-client dial-pool-number [<num:n:1-255>]', (i) => void delete i.pppoeClient);
  const dial = (i: Iface) => (i.kind === 'dialer' && i.name.startsWith('Dialer') ? undefined : '% Invalid input detected: this belongs to a Dialer interface');
  face('dialer pool <num:n:1-255>', (i, a) => dial(i) ?? void (i.dialerPool = Number(a.n)));
  face('no dialer pool [<num:n:1-255>]', (i) => void delete i.dialerPool);
  face('dialer-group <num:n:1-255>', (i, a) => void (i.dialerGroup = Number(a.n)));
  face('no dialer-group [<num:n:1-255>]', (i) => void delete i.dialerGroup);
  face('ip address negotiated', (i) => {
    if (i.kind !== 'dialer' && !i.name.startsWith('Cellular')) return '% Invalid input detected: "negotiated" is for PPP interfaces such as Dialer1';
    if (i.kind === 'dialer') Object.assign(i, { negotiated: true, ip: undefined, mask: undefined });
    else i.dhcpClient = true;
  });
  face('ip unnumbered <if:if>', (i, a, c) => {
    if (i.kind !== 'dialer') return '% PacketShala: "ip unnumbered" works on Dialer and Virtual-Template interfaces';
    const o = findIface(c.d, str(a, 'if'));
    if (!o || o === i) return '% Invalid interface';
    i.unnumbered = o.name;
    delete i.negotiated;
  });
  face('no ip unnumbered [<if:if>]', (i) => {
    if (i.unnumbered) i.ip = i.mask = undefined;
    delete i.unnumbered;
  });
  face('peer default ip address pool <word:p>', (i, a) => void (i.peerPool = str(a, 'p')));
  face('peer default ip address <ip:ip>', (i, a) => void (i.peerPool = str(a, 'ip')));
  face('no peer default ip address [<rest:x>]', (i) => void delete i.peerPool);
  const ppp = (i: Iface) => (i.encap === 'ppp' ? undefined : `% ${i.name}: PPP commands need "encapsulation ppp" first`);
  face('ppp chap hostname <word:h>', (i, a) => ppp(i) ?? void (i.chapHost = str(a, 'h')));
  face('no ppp chap hostname [<word:h>]', (i) => void delete i.chapHost);
  face('ppp chap password <word:p>', (i, a) => ppp(i) ?? void (i.chapPass = str(a, 'p')));
  face('ppp chap password 0 <word:p>', (i, a) => ppp(i) ?? void (i.chapPass = str(a, 'p')));
  face('no ppp chap password [<rest:p>]', (i) => void delete i.chapPass);

  const conf = (p: string, f: (o: IosConfig, a: Args, c: CliCtx) => string | void) =>
    cmd('config', p, (c, a) => {
      const e = f(c.d.ios!, a, c);
      if (e) c.out.push(e);
      c.topo.rev++;
    }, { devs: RT });
  conf('ip local pool <word:n> <ip:a> [<ip:b>]', (o, a) => {
    const [x, y] = [str(a, 'a'), str(a, 'b') ?? str(a, 'a')];
    if (ipToInt(y) < ipToInt(x)) return '%Bad IP range, the end address is lower than the start address';
    o.ipPools = [...(o.ipPools ?? []).filter((p) => p.name !== str(a, 'n')), { name: str(a, 'n'), start: x, end: y }];
  });
  conf('no ip local pool <word:n> [<rest:x>]', (o, a) => void (o.ipPools = (o.ipPools ?? []).filter((p) => p.name !== str(a, 'n'))));
  conf('bba-group pppoe <word:g>', (o, a, c) => {
    (o.bba ??= {})[str(a, 'g')] ??= {};
    c.s.setMode('bba');
    c.s.sub = str(a, 'g');
  });
  conf('no bba-group pppoe <word:g>', (o, a) => void delete o.bba?.[str(a, 'g')]);
  cmd('bba', 'virtual-template <num:n:1-200>', (c, a) => {
    c.d.ios!.bba![c.s.sub].vt = Number(a.n);
    c.topo.rev++;
  }, { devs: RT });
  cmd('bba', 'no virtual-template [<num:n:1-200>]', (c) => {
    delete c.d.ios!.bba![c.s.sub].vt;
    c.topo.rev++;
  }, { devs: RT });
  // which packets start a call: a PPPoE line is always on, so this is only written down
  const keep = (o: IosConfig, l: string, on: boolean) => void (o.extraLines = [...o.extraLines.filter((x) => x !== l), ...(on ? [l] : [])]);
  conf('dialer-list <num:n:1-255> protocol ip {permit|deny}:w', (o, a) => keep(o, `dialer-list ${Number(a.n)} protocol ip ${str(a, 'w')}`, true));
  conf('dialer-list <num:n:1-255> protocol ip list <word:l>', (o, a) => keep(o, `dialer-list ${Number(a.n)} protocol ip list ${str(a, 'l')}`, true));
  conf('no dialer-list <num:n:1-255>', (o, a) => void (o.extraLines = o.extraLines.filter((x) => !x.startsWith(`dialer-list ${Number(a.n)} `))));
  cmd('config', '[no] vpdn enable', () => undefined, { devs: RT, approx: true });

  // ---- OSPF without broadcasts
  const nbr = (c: CliCtx, a: Args, on: boolean) => {
    const p = c.d.ios!.ospf.find((x) => x.pid === c.s.ospfPid) ?? c.d.ios!.ospf[0];
    p.nbma = [...(p.nbma ?? []).filter((x) => x !== str(a, 'ip')), ...(on ? [str(a, 'ip')] : [])];
    c.topo.rev++;
  };
  for (const t of ['', ' priority <num:p:0-255>']) {
    cmd('router', `neighbor <ip:ip>${t}`, (c, a) => nbr(c, a, true), { devs: RT });
    cmd('router', `no neighbor <ip:ip>${t}`, (c, a) => nbr(c, a, false), { devs: RT });
  }

  // ---- show
  const show = (p: string, f: (c: CliCtx, a: Args) => string[]) => cmd(EXEC, `show ${p}`, (c, a) => void c.out.push(...f(c, a)), { devs: RT });
  const lines = (c: CliCtx) => c.d.interfaces.filter((i) => i.kind === 'serial' && i.encap === 'frame-relay');
  const NONE = ['! PacketShala hint: no interface of this router uses Frame Relay ("encapsulation frame-relay")'];
  const pvcs = (c: CliCtx, only?: number) => {
    const st = getState(c.topo);
    const L: string[] = [];
    for (const m of lines(c)) {
      const own = c.d.interfaces.filter((i) => i === m || i.parent === m.name);
      const all = own.flatMap((i) => (st.wan.get(key(c.d.id, i.name))?.pvcs ?? []).map((v) => ({ i, v }))).sort((x, y) => x.v.dlci - y.v.dlci);
      const local = ({ i, v }: (typeof all)[number]) => i !== m || !!i.frDlcis?.includes(v.dlci) || !!i.frMaps?.some((x) => x.dlci === v.dlci) || (!!i.ip && !i.frNoInverse);
      if (only === undefined) {
        const n = (s: string, l: boolean) => String(all.filter((x) => x.v.status === s && local(x) === l).length).padStart(10);
        L.push('', `PVC Statistics for interface ${m.name} (Frame Relay DTE)`, '', '              Active     Inactive      Deleted       Static', `  Local     ${n('ACTIVE', true)} ${n('INACTIVE', true)}   ${n('DELETED', true)}            0`, `  Switched           0          0            0            0`, `  Unused    ${n('ACTIVE', false)} ${n('INACTIVE', false)}   ${n('DELETED', false)}            0`);
      }
      for (const x of all) {
        if (only !== undefined && x.v.dlci !== only) continue;
        const ctr = c.d.runtime.ctr?.[m.name];
        L.push('', `DLCI = ${x.v.dlci}, DLCI USAGE = ${local(x) ? 'LOCAL' : 'UNUSED'}, PVC STATUS = ${x.v.status}, INTERFACE = ${x.i.name}`, '', `  input pkts ${Math.round((ctr?.in ?? 0) / Math.max(1, all.length))}             output pkts ${Math.round((ctr?.out ?? 0) / Math.max(1, all.length))}`, '  in FECN pkts 0           in BECN pkts 0           in DE pkts 0');
        if (x.v.why) L.push(`! PacketShala hint: ${x.v.why}`);
      }
    }
    return L;
  };
  show('frame-relay pvc [<num:d:16-1007>]', (c, a) => (lines(c).length ? pvcs(c, a.d === undefined ? undefined : Number(a.d)) : NONE));
  show('frame-relay map', (c) => {
    const st = getState(c.topo);
    const L: string[] = [];
    for (const m of lines(c))
      for (const i of c.d.interfaces.filter((x) => x === m || x.parent === m.name)) {
        const w = st.wan.get(key(c.d.id, i.name));
        const s = st.up.get(key(c.d.id, i.name))?.proto ? 'up' : 'down';
        if (w?.p2p) {
          for (const v of w.pvcs ?? []) L.push(`${i.name} (${s}): point-to-point dlci, dlci ${v.dlci}(0x${v.dlci.toString(16).toUpperCase()},0x${(((v.dlci >> 4) << 10) | ((v.dlci & 15) << 4)).toString(16).toUpperCase()}), broadcast`, `          status defined, ${v.status.toLowerCase()}`);
          continue;
        }
        for (const x of w?.maps ?? []) L.push(`${i.name} (${s}): ip ${x.ip} dlci ${x.dlci}(0x${x.dlci.toString(16).toUpperCase()},0x${(((x.dlci >> 4) << 10) | ((x.dlci & 15) << 4)).toString(16).toUpperCase()}), ${x.how},`, `              ${x.broadcast ? 'broadcast,' : ''}${i.frIetf ? ' IETF,' : ' CISCO,'} status defined, ${(w!.pvcs!.find((v) => v.dlci === x.dlci)?.status ?? 'DELETED').toLowerCase()}`);
      }
    return L.length ? L : lines(c).length ? ['! PacketShala hint: no mapping yet. Give the interface an IP address: inverse ARP then asks the other end of every active PVC'] : NONE;
  });
  const lmi = (c: CliCtx) => {
    const st = getState(c.topo);
    const L: string[] = [];
    for (const m of lines(c)) {
      const s = st.up.get(key(c.d.id, m.name));
      const l = c.topo.links.find((x) => [x.a, x.b].some((e) => e.device === c.d.id && e.iface === m.name));
      const e = l && (l.a.device === c.d.id ? l.b : l.a);
      const type = m.frLmi ?? (e && c.topo.devices[e.device]?.cloud?.lmi?.[e.iface]) ?? 'cisco';
      const n = Math.floor((c.topo.time ?? 0) / 10000) + 1;
      L.push(`LMI Statistics for interface ${m.name} (Frame Relay DTE) LMI TYPE = ${type === 'q933a' ? 'CCITT' : type.toUpperCase()}`, ' Invalid Unnumbered info 0      Invalid Prot Disc 0', ' Invalid dummy Call Ref 0       Invalid Msg Type 0', ` Num Status Enq. Sent ${n}      Num Status msgs Rcvd ${s?.proto ? n : 0}`, ` Num Update Status Rcvd 0      Num Status Timeouts ${s?.proto ? 0 : n}`);
      if (s?.why) L.push(`! PacketShala hint: ${s.why}`);
    }
    return L.length ? L : NONE;
  };
  show('frame-relay lmi', lmi);
  show('frame-relay lmi interface <if:if>', lmi);
  cmd('priv', 'clear frame-relay inarp', (c) => void c.topo.rev++, { devs: RT });
  show('pppoe session [all]', (c) => {
    const st = getState(c.topo);
    const mac = (d: string, i: string) => findIface(c.topo.devices[d], i)?.mac ?? '';
    const srv: string[][] = [];
    const cli: string[][] = [];
    const why: string[] = [];
    for (const i of c.d.interfaces) {
      const w = st.wan.get(key(c.d.id, i.name));
      if (!w || w.kind !== 'ppp' || !w.pppoe) continue;
      if (w.p2p) {
        const p = w.peers[0];
        cli.push(['N/A', String(p ? 1 : 0), p ? mac(p.device, p.path[p.path.length - 1].inPort ?? '') : '0000.0000.0000', shortIfName(w.phys ?? ''), shortIfName(i.name), p ? 'Vi1' : 'N/A', p ? 'UP' : 'DOWN']);
        if (w.why) why.push(`! PacketShala hint: ${i.name}: ${w.why}`);
      } else w.peers.forEach((p, k) => srv.push([String(k + 1), String(k + 1), mac(p.device, p.path[p.path.length - 1].inPort ?? ''), shortIfName(p.path[0].outPort ?? ''), i.name.replace('Virtual-Template', ''), `Vi${k + 2}`, 'PTA  UP', c.topo.devices[p.device].name + ' ' + p.ip]));
    }
    const row = (r: string[], w: number[]) => r.map((x, k) => x.padEnd(w[k] ?? 0)).join(' ').trimEnd();
    return [
      ...(srv.length ? [`     ${srv.length} session${srv.length > 1 ? 's' : ''} in LOCALLY_TERMINATED (PTA) State`, '', row(['Uniq ID', 'PPPoE SID', 'RemMAC', 'Port', 'VT', 'VA', 'State', 'Client (PacketShala)'], [7, 10, 15, 8, 4, 5, 9]), ...srv.map((r) => row(r, [7, 10, 15, 8, 4, 5, 9]))] : []),
      ...(cli.length ? [`     ${cli.length} client session${cli.length > 1 ? 's' : ''}`, '', row(['Uniq ID', 'PPPoE SID', 'RemMAC', 'Port', 'VT', 'VA', 'State'], [7, 10, 15, 8, 4, 5]), ...cli.map((r) => row(r, [7, 10, 15, 8, 4, 5]))] : []),
      ...why,
      ...(!srv.length && !cli.length ? ['! PacketShala hint: no PPPoE session. Server: "pppoe enable group NAME" on the interface, "bba-group pppoe NAME" with "virtual-template 1". Client: Dialer interface with "dialer pool 1", and "pppoe-client dial-pool-number 1" on the Ethernet port'] : []),
    ];
  });
  show('ip local pool [<word:n>]', (c, a) => {
    const st = getState(c.topo);
    const used = c.d.interfaces.flatMap((i) => (st.wan.get(key(c.d.id, i.name))?.kind === 'ppp' ? st.wan.get(key(c.d.id, i.name))!.peers.map((p) => p.ip!) : []));
    const l = (c.d.ios!.ipPools ?? []).filter((p) => !a.n || p.name === str(a, 'n'));
    return [` ${'Pool'.padEnd(25)}${'Begin'.padEnd(16)}${'End'.padEnd(16)}Free  In use`, ...l.map((p) => {
      const n = used.filter((x) => ipToInt(x) >= ipToInt(p.start) && ipToInt(x) <= ipToInt(p.end)).length;
      const size = ipToInt(p.end) - ipToInt(p.start) + 1;
      return ` ${p.name.padEnd(25)}${p.start.padEnd(16)}${p.end.padEnd(16)}${String(size - n).padStart(4)}${String(n).padStart(8)}`;
    })];
  });
}

/** running-config: lines of an interface */
export function wanIfLines(i: Iface): string[] {
  const L: string[] = [];
  if (i.frLmi) L.push(` frame-relay lmi-type ${i.frLmi}`);
  for (const m of i.frMaps ?? []) L.push(` frame-relay map ip ${m.ip} ${m.dlci}${m.broadcast ? ' broadcast' : ''}${m.ietf ? ' ietf' : ''}`);
  if (i.frNoInverse) L.push(' no frame-relay inverse-arp');
  for (const n of i.frDlcis ?? []) if (!i.frMaps?.some((m) => m.dlci === n)) L.push(` frame-relay interface-dlci ${n}`);
  if (i.pppoeServer) L.push(` pppoe enable group ${i.pppoeServer}`);
  if (i.pppoeClient !== undefined) L.push(` pppoe-client dial-pool-number ${i.pppoeClient}`);
  if (i.dialerPool !== undefined) L.push(` dialer pool ${i.dialerPool}`);
  if (i.dialerGroup !== undefined) L.push(` dialer-group ${i.dialerGroup}`);
  if (i.peerPool) L.push(` peer default ip address ${/^\d+\.\d+\.\d+\.\d+$/.test(i.peerPool) ? '' : 'pool '}${i.peerPool}`);
  if (i.chapHost) L.push(` ppp chap hostname ${i.chapHost}`);
  if (i.chapPass !== undefined) L.push(` ppp chap password 0 ${i.chapPass}`);
  return L;
}
/** running-config: global lines before the interfaces */
export function wanLines(o: IosConfig): string[] {
  return Object.entries(o.bba ?? {}).flatMap(([n, g]) => [`bba-group pppoe ${n}`, ...(g.vt !== undefined ? [` virtual-template ${g.vt}`] : []), '!']);
}
export const pppPoolLines = (o: IosConfig): string[] => (o.ipPools ?? []).map((p) => `ip local pool ${p.name} ${p.start}${p.end !== p.start ? ` ${p.end}` : ''}`);
