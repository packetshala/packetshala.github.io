// CLI for IP phones: telephony-service (Call Manager Express), ephone-dn, ephone, dial-peer.
import { keep } from './keep';
import type { Device, IosConfig, TelCfg } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { getState } from '../compute';
import { phoneMac, phoneRegs, telOf, voiceIf } from '../telephony';

const EXEC = 'user,priv';
const R = { devs: 'router' };
const str = (a: Args, k: string) => a[k] as string;
const pad = (s: string | number, n: number) => String(s).padEnd(n);
const upMac = (m: string) => m.toUpperCase();

export function registerVoice(cmd: Reg) {
  const tel = (c: CliCtx): TelCfg => telOf(c.d);
  const bump = (c: CliCtx) => c.topo.rev++;

  // ---- DHCP option 150 (address of the call manager)
  const pool = (c: CliCtx) => c.d.ios!.dhcpPools.find((p) => p.name === c.s.pool)!;
  cmd('dhcp', 'option 150 ip <ip:a> [<ip:b>]', (c, a) => {
    pool(c).tftp = str(a, 'a');
    bump(c);
  });
  cmd('dhcp', 'no option 150 [ip] [<ip:a>] [<ip:b>]', (c) => {
    delete pool(c).tftp;
    bump(c);
  });

  // ---- telephony-service
  cmd('config', 'telephony-service', (c) => {
    tel(c).on = true;
    c.s.setMode('telephony');
    bump(c);
  }, R);
  cmd('config', 'no telephony-service', (c) => {
    const { dns, phones, peers } = tel(c);
    c.d.ios!.tel = { maxPhones: 0, maxDn: 0, dns, phones, peers };
    bump(c);
  }, R);
  const T = (pattern: string, f: (t: TelCfg, a: Args, c: CliCtx) => void, approx = false) =>
    cmd('telephony', pattern, (c, a) => {
      f(tel(c), a, c);
      bump(c);
    }, { approx });
  T('max-ephones <num:n:1-144>', (t, a) => (t.maxPhones = Number(a.n)));
  T('max-dn <num:n:1-500>', (t, a) => (t.maxDn = Number(a.n)));
  T('no max-ephones [<num:n:1-262>]', (t) => (t.maxPhones = 0));
  T('no max-dn [<num:n:1-500>]', (t) => (t.maxDn = 0));
  T('ip source-address <ip:ip> [port] [<num:p:2000-9999>]', (t, a, c) => {
    t.source = str(a, 'ip');
    t.port = a.p !== undefined ? Number(a.p) : 2000;
    if (!c.d.interfaces.some((i) => i.ip === t.source)) c.out.push(`% Warning: ${t.source} is not an address of an interface of ${c.d.name}`);
  });
  T('no ip source-address [<ip:ip>] [port] [<num:p:2000-9999>]', (t) => {
    delete t.source;
    delete t.port;
  });
  T('auto assign <num:a:1-500> to <num:b:1-500>', (t, a, c) => {
    if (Number(a.b) < Number(a.a)) return void c.out.push('% The last ephone-dn must not be smaller than the first');
    t.auto = [Number(a.a), Number(a.b)];
  });
  T('no auto assign', (t) => delete t.auto);
  T('no auto assign <num:a:1-500> to <num:b:1-500>', (t) => delete t.auto);
  T('system message <rest:m>', (t, a) => (t.msg = str(a, 'm')));
  T('no system message', (t) => delete t.msg);
  T('create cnf-files', (_t, _a, c) => void c.out.push('Creating CNF files...', 'CNF files update complete (post init)'));
  T('no auto-reg-ephone', (_t, _a, c) => void c.out.push('% PacketShala: phones are always allowed to register, as with the default "auto-reg-ephone".'), true);
  T('auto-reg-ephone', () => undefined);
  T('time-zone <num:n:1-60>', (t, a) => keep(t, 'time-zone ', `time-zone ${a.n}`), true);
  T('time-format {12|24}:f', (t, a) => keep(t, 'time-format ', `time-format ${a.f}`), true);
  T('keepalive <num:n:10-65535>', (t, a) => keep(t, 'keepalive ', `keepalive ${a.n}`), true);
  T('load <word:m> <word:f>', (t, a) => keep(t, `load ${str(a, 'm')} `, `load ${str(a, 'm')} ${str(a, 'f')}`), true);

  // ---- ephone-dn: a line with a number
  const dnOf = (c: CliCtx) => tel(c).dns.find((x) => String(x.id) === c.s.sub);
  cmd('config', 'ephone-dn <num:n:1-500> [dual-line|octo-line]', (c, a) => {
    const t = tel(c);
    const n = Number(a.n);
    if (n > t.maxDn) return void c.out.push(`% ephone-dn ${n} is above the limit "max-dn ${t.maxDn}": set max-dn in telephony-service first`);
    let d = t.dns.find((x) => x.id === n);
    if (!d) t.dns.push((d = { id: n }));
    t.dns.sort((x, y) => x.id - y.id);
    if (a.kw?.has('dual-line') || a.kw?.has('octo-line')) d.dual = true;
    c.s.sub = String(n);
    c.s.setMode('ephonedn');
    bump(c);
  }, R);
  cmd('config', 'no ephone-dn <num:n:1-500>', (c, a) => {
    tel(c).dns = tel(c).dns.filter((x) => x.id !== Number(a.n));
    bump(c);
  }, R);
  const D = (pattern: string, f: (d: TelCfg['dns'][number], a: Args, c: CliCtx) => void, approx = false) =>
    cmd('ephonedn', pattern, (c, a) => {
      const d = dnOf(c);
      if (d) f(d, a, c);
      bump(c);
    }, { approx });
  D('number <word:n>', (d, a, c) => {
    const n = str(a, 'n');
    if (!/^[0-9A-D*#+]{1,32}$/i.test(n)) return void c.out.push('% Invalid number');
    const other = tel(c).dns.find((x) => x.number === n && x.id !== d.id);
    if (other) return void c.out.push(`% Number ${n} is already used by ephone-dn ${other.id}`);
    d.number = n;
  });
  D('no number [<word:n>]', (d) => delete d.number);
  D('name <rest:n>', (d, a) => (d.name = str(a, 'n')));
  D('no name [<rest:n>]', (d) => delete d.name);
  D('label <rest:n>', (d, a) => keep(d, 'label ', `label ${str(a, 'n')}`), true);
  D('description <rest:n>', (d, a) => keep(d, 'description ', `description ${str(a, 'n')}`), true);
  D('preference <num:n:0-10>', (d, a) => keep(d, 'preference ', `preference ${a.n}`), true);
  D('no {label|description|preference}:w [<rest:x>]', (d, a) => keep(d, `${str(a, 'w')} `));

  // ---- ephone: a phone, known by its MAC address
  const phOf = (c: CliCtx) => tel(c).phones.find((x) => String(x.id) === c.s.sub);
  cmd('config', 'ephone <num:n:1-144>', (c, a) => {
    const t = tel(c);
    const n = Number(a.n);
    if (n > t.maxPhones) return void c.out.push(`% ephone ${n} is above the limit "max-ephones ${t.maxPhones}": set max-ephones in telephony-service first`);
    if (!t.phones.some((x) => x.id === n)) t.phones.push({ id: n, buttons: [] });
    t.phones.sort((x, y) => x.id - y.id);
    c.s.sub = String(n);
    c.s.setMode('ephone');
    bump(c);
  }, R);
  cmd('config', 'no ephone <num:n:1-144>', (c, a) => {
    tel(c).phones = tel(c).phones.filter((x) => x.id !== Number(a.n));
    bump(c);
  }, R);
  const E = (pattern: string, f: (p: TelCfg['phones'][number], a: Args, c: CliCtx) => void, approx = false) =>
    cmd('ephone', pattern, (c, a) => {
      const p = phOf(c);
      if (p) f(p, a, c);
      bump(c);
    }, { approx });
  E('mac-address <mac:m>', (p, a, c) => {
    const other = tel(c).phones.find((x) => x.mac === str(a, 'm') && x.id !== p.id);
    if (other) return void c.out.push(`% This MAC address is already used by ephone ${other.id}`);
    p.mac = str(a, 'm');
  });
  E('no mac-address [<word:m>]', (p) => delete p.mac);
  E('type <word:t>', (p, a) => (p.type = str(a, 't').toUpperCase()));
  E('no type [<word:t>]', (p) => delete p.type);
  E('button <rest:b>', (p, a, c) => {
    const list: [number, number][] = [];
    for (const x of str(a, 'b').split(/\s+/)) {
      const m = /^(\d+)[:sbfmoxcw](\d+)$/.exec(x);
      if (!m) return void c.out.push(`% Invalid button "${x}": use button:ephone-dn, for example 1:1`);
      if (!tel(c).dns.some((d) => d.id === Number(m[2]))) return void c.out.push(`% ephone-dn ${m[2]} does not exist`);
      list.push([Number(m[1]), Number(m[2])]);
    }
    p.buttons = [...p.buttons.filter((b) => !list.some((l) => l[0] === b[0])), ...list].sort((x, y) => x[0] - y[0]);
  });
  E('no button <rest:b>', (p, a) => {
    const n = str(a, 'b').split(/\s+/).map((x) => Number(x.split(':')[0]));
    p.buttons = p.buttons.filter((b) => !n.includes(b[0]));
  });
  E('device-security-mode {none|authenticated|encrypted}:m', (p, a) => keep(p, 'device-security-mode ', str(a, 'm') === 'none' ? undefined : `device-security-mode ${str(a, 'm')}`), true);
  E('description <rest:n>', (p, a) => keep(p, 'description ', `description ${str(a, 'n')}`), true);
  E('username <word:u> password <word:p>', (p, a) => keep(p, 'username ', `username ${str(a, 'u')} password ${str(a, 'p')}`), true);
  E('no {description|username}:w [<rest:x>]', (p, a) => keep(p, `${str(a, 'w')} `));
  E('{reset|restart}:r', (p, _a, c) => void c.out.push(p.mac ? `% ephone ${p.id} is restarting` : `% ephone ${p.id} has no MAC address`), true);

  // ---- dial-peer: numbers behind another router
  const peerOf = (c: CliCtx) => tel(c).peers.find((x) => String(x.id) === c.s.sub);
  cmd('config', 'dial-peer voice <num:n:1-2147483647> voip', (c, a) => {
    const t = tel(c);
    if (!t.peers.some((x) => x.id === Number(a.n))) t.peers.push({ id: Number(a.n) });
    c.s.sub = String(Number(a.n));
    c.s.setMode('dialpeer');
    bump(c);
  }, R);
  cmd('config', 'no dial-peer voice <num:n:1-2147483647> [voip]', (c, a) => {
    tel(c).peers = tel(c).peers.filter((x) => x.id !== Number(a.n));
    bump(c);
  }, R);
  const P = (pattern: string, f: (p: TelCfg['peers'][number], a: Args, c: CliCtx) => void, approx = false) =>
    cmd('dialpeer', pattern, (c, a) => {
      const p = peerOf(c);
      if (p) f(p, a, c);
      bump(c);
    }, { approx });
  P('destination-pattern <word:p>', (p, a) => (p.pattern = str(a, 'p')));
  P('no destination-pattern [<word:p>]', (p) => delete p.pattern);
  P('session target <word:t>', (p, a, c) => {
    const m = /^ipv4:(\d+\.\d+\.\d+\.\d+)$/i.exec(str(a, 't'));
    if (!m) return void c.out.push('% Use the address of the other router: session target ipv4:10.0.0.2');
    p.target = m[1];
  });
  P('no session target [<word:t>]', (p) => delete p.target);
  P('session protocol {sipv2|cisco}:s', (p, a) => keep(p, 'session protocol ', str(a, 's') === 'cisco' ? undefined : 'session protocol sipv2'), true);
  P('codec <word:x>', (p, a) => keep(p, 'codec ', `codec ${str(a, 'x')}`), true);
  P('description <rest:n>', (p, a) => keep(p, 'description ', `description ${str(a, 'n')}`), true);
  P('dtmf-relay <word:x>', (p, a) => keep(p, 'dtmf-relay ', `dtmf-relay ${str(a, 'x')}`), true);
  P('no vad', (p) => keep(p, 'no vad', 'no vad'), true);
  P('no {codec|description|dtmf-relay}:w [<rest:x>]', (p, a) => keep(p, `${str(a, 'w')} `));

  // ---- show
  cmd(EXEC, 'show ephone', (c) => void c.out.push(showEphone(c, false)), R);
  cmd(EXEC, 'show ephone registered', (c) => void c.out.push(showEphone(c, true)), R);
  cmd(EXEC, 'show telephony-service', (c) => {
    const t = c.d.ios!.tel;
    if (!t?.on) return void c.out.push('% telephony-service is not configured');
    c.out.push('CONFIG (Version=12.6)', '=====================', `ip source-address ${t.source ?? 'none'} port ${t.port ?? 2000}`, `max-ephones ${t.maxPhones}`, `max-dn ${t.maxDn}`, t.auto ? `auto assign ${t.auto[0]} to ${t.auto[1]}` : 'auto assign is off', `system message ${t.msg ?? 'Your current options'}`, `ephones configured: ${t.phones.length}, ephone-dns configured: ${t.dns.length}`, `registered phones: ${[...phoneRegs(c.topo).values()].filter((r) => r.router === c.d && r.registered).length}`);
  }, R);
  cmd(EXEC, 'show ephone-dn', (c) => {
    const t = c.d.ios!.tel;
    if (!t?.dns.length) return;
    const regs = [...phoneRegs(c.topo).values()].filter((r) => r.router === c.d);
    c.out.push(`${pad('DN', 6)}${pad('NUMBER', 14)}${pad('NAME', 20)}${pad('STATE', 8)}EPHONE`, `${pad('====', 6)}${pad('============', 14)}${pad('==================', 20)}${pad('======', 8)}======`);
    for (const d of t.dns) {
      const r = regs.find((x) => x.dn === d.id);
      c.out.push(`${pad(d.id, 6)}${pad(d.number ?? '-', 14)}${pad(d.name ?? '-', 20)}${pad(r ? 'up' : 'down', 8)}${r ? r.ephone : '-'}`);
    }
  }, R);
  cmd(EXEC, 'show dial-peer voice summary', (c) => {
    const p = c.d.ios!.tel?.peers ?? [];
    c.out.push('dial-peer hunt 0', `${pad('TAG', 7)}${pad('TYPE', 6)}${pad('MIN', 5)}${pad('OPER', 5)}${pad('DEST-PATTERN', 18)}${pad('PREF', 5)}SESS-TARGET`);
    for (const x of p) c.out.push(`${pad(x.id, 7)}${pad('voip', 6)}${pad('up', 5)}${pad(x.pattern && x.target ? 'up' : 'down', 5)}${pad(x.pattern ?? '', 18)}${pad(0, 5)}${x.target ? 'ipv4:' + x.target : ''}`);
  }, R);
}

function showEphone(c: CliCtx, only: boolean): string {
  const t = c.d.ios!.tel;
  if (!t?.on) return '% telephony-service is not configured';
  const L: string[] = [];
  const regs = phoneRegs(c.topo);
  const st = getState(c.topo);
  const phones: { id: number; mac?: string; type?: string; buttons: [number, number][]; dev?: Device }[] = t.phones.map((p) => ({ ...p, dev: Object.values(c.topo.devices).find((d) => d.type === 'ipphone' && phoneMac(d) === p.mac) }));
  for (const [id, r] of regs) if (r.router === c.d && r.auto) phones.push({ id: r.ephone!, mac: phoneMac(c.topo.devices[id]), buttons: r.dn ? [[1, r.dn]] : [], dev: c.topo.devices[id] });
  phones.sort((a, b) => a.id - b.id).forEach((p, k) => {
    const r = p.dev && regs.get(p.dev.id);
    const ok = !!r?.registered && r.router === c.d;
    if (only && !ok) return;
    L.push('', `ephone-${p.id}[${k}] Mac:${p.mac ? upMac(p.mac) : '0000.0000.0000'} TCP socket:[${ok ? k + 1 : -1}] activeLine:0 whisperLine:0 ${ok ? 'REGISTERED in SCCP ver 12/9' : 'UNREGISTERED'}`);
    const talking = ok && p.dev!.runtime.call;
    L.push(`mediaActive:${talking && talking.state === 'talking' ? 1 : 0} offhook:${talking ? 1 : 0} ringing:${talking && talking.state === 'ringing' ? 1 : 0} reset:0 reset_sent:0 debug:0`);
    L.push(`IP:${ok ? voiceIf(p.dev!).ip : '0.0.0.0'} ${ok ? 49152 + k : 0} ${p.type ?? 'Unknown'}  keepalive ${ok ? 12 : 0} max_line 6`);
    for (const b of p.buttons) {
      const d = t.dns.find((x) => x.id === b[1]);
      L.push(`button ${b[0]}: dn ${b[1]} number ${d?.number ?? '-'} CH1 ${ok ? (talking ? (talking.state === 'talking' ? 'CONNECTED' : talking.state === 'ringing' ? 'RINGING' : 'ALERTING') : 'IDLE') : 'DOWN'}`);
    }
    if (ok && st.voice.has(p.dev!.id)) L.push(`voice VLAN ${st.voice.get(p.dev!.id)}`);
  });
  return L.join('\n') || '% No ephones are configured';
}

/** running-config */
export function voiceLines(ios: IosConfig): string[] {
  const t = ios.tel;
  const L: string[] = [];
  if (!t) return L;
  for (const p of t.peers) {
    L.push(`dial-peer voice ${p.id} voip`);
    if (p.pattern) L.push(` destination-pattern ${p.pattern}`);
    if (p.target) L.push(` session target ipv4:${p.target}`);
    for (const x of p.extra ?? []) L.push(` ${x}`);
    L.push('!');
  }
  if (t.on) {
    L.push('telephony-service');
    if (t.maxPhones) L.push(` max-ephones ${t.maxPhones}`);
    if (t.maxDn) L.push(` max-dn ${t.maxDn}`);
    if (t.source) L.push(` ip source-address ${t.source} port ${t.port ?? 2000}`);
    if (t.auto) L.push(` auto assign ${t.auto[0]} to ${t.auto[1]}`);
    if (t.msg) L.push(` system message ${t.msg}`);
    for (const x of t.extra ?? []) L.push(` ${x}`);
    L.push('!');
  }
  for (const d of t.dns) {
    L.push(`ephone-dn ${d.id}${d.dual ? ' dual-line' : ''}`);
    if (d.number) L.push(` number ${d.number}`);
    if (d.name) L.push(` name ${d.name}`);
    for (const x of d.extra ?? []) L.push(` ${x}`);
    L.push('!');
  }
  for (const p of t.phones) {
    L.push(`ephone ${p.id}`, ...(p.extra?.some((x) => x.startsWith('device-security')) ? [] : [' device-security-mode none']), ...(p.extra ?? []).map((x) => ` ${x}`));
    if (p.mac) L.push(` mac-address ${upMac(p.mac)}`);
    if (p.type) L.push(` type ${p.type}`);
    if (p.buttons.length) L.push(` button ${p.buttons.map((b) => b.join(':')).join(' ')}`);
    L.push('!');
  }
  return L;
}
