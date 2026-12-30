// A terminal session attached to one device (console, or a VTY session
// opened with ssh/telnet). Handles modes, prompts, password prompts, "?" help,
// Tab completion, history, nested and suspended remote sessions, the text of a
// starting device, ROMMON, and the messages a device prints by itself.
import { isAsaModel } from '../asa';
import { ASA_HIDES } from './asa';
import { behindTty } from '../cables';
import { applyMst } from './mst';
import { listen, sshAsk, sshEnd, sshStart, telnetAsk, telnetEnd, telnetOpen } from '../talk';
import type { Device, LineCfg, Topology, SimStep, MstConfig } from '../types';
import type { SimView } from '../flow';
import { COMMANDS, vtyCheck, type CliCtx, type Cmd, type Mode } from './ios';
import { completeLine, helpFor, matchLine } from './parser';
import { findIface, hostOf, isHostType, isIosDevice, isSwitchType, switches, normalizeIfName, matchIfaceType } from '../devices';
import { isIp } from '../ip';
import { dnsResolve, dnsResolve6 } from '../services';
import { appRequest } from '../sim';
import { appRequest6 } from '../sim6';
import { isIp6 } from '../ip6';
import { asksUser, authenticate, enableMethods, lineMethods, type LoginResult } from '../aaa';
import { pwOk } from '../md5crypt';
import { runPc } from './pc';
import { hostPrompt } from './pcos';
import { announce, forget, watch } from '../events';
import { feedEnd, feedFrom, logMessage, shownOn } from '../console';
import { bootDevice, bootOf, breakBoot, rommon, switchLoader, type Boot, type RomResult } from '../boot';
import { inView, levelOf } from './levels';
import { configDialog } from './setup';
import { lineOf, vtyMax } from './lines';
import { netTime } from '../time';
import { CliError } from './error';
export { CliError };

export interface Output {
  text: string;
  refill?: string; // text to put back into the input line (after "?")
  clear?: boolean;
}

interface Pending {
  prompt: string;
  secret: boolean;
  cb: (input: string) => string;
  multi?: boolean; // the lines of a text (banner): the next lines of a pasted configuration belong to it
}

// "login block-for": failed vty (SSH / Telnet) logins per device, and the end of quiet mode
const loginWatch = new Map<string, { fails: number[]; quietUntil?: number; users?: Record<string, number> }>();
export function loginQuietLeft(d: Device): number {
  const w = loginWatch.get(d.id);
  const left = w?.quietUntil ? Math.ceil((w.quietUntil - Date.now()) / 1000) : 0;
  return d.ios?.loginBlock && left > 0 ? left : 0;
}
function loginFailed(topo: Topology, d: Device, user: string, from: string, port: number) {
  if (d.ios?.loginLog?.fail) logMessage(topo, d, `%SEC_LOGIN-4-LOGIN_FAILED: Login failed [user: ${user}] [Source: ${from}] [localport: ${port}] [Reason: Login Authentication Failed]`);
  const b = d.ios?.loginBlock;
  if (!b) return;
  const now = Date.now();
  const w = loginWatch.get(d.id) ?? { fails: [] };
  w.fails = [...w.fails.filter((t) => now - t <= b.within * 1000), now];
  if (w.fails.length >= b.attempts) {
    w.quietUntil = now + b.blockFor * 1000;
    w.fails = [];
    logMessage(topo, d, `%SEC_LOGIN-1-QUIET_MODE_ON: Still timeleft for watching failures is ${b.within} secs, [user: ${user}] [Source: ${from}] [localport: ${port}] [Reason: Login Authentication Failed]`);
  }
  loginWatch.set(d.id, w);
}

/** open sessions of a network ("show users", "clear line vty 0") */
const open = new WeakMap<Topology, Set<Session>>();
const register = (s: Session, t: Topology) => void (open.get(t) ?? open.set(t, new Set()).get(t)!).add(s);
function sessionsOf(topo: Topology, devId?: string): Session[] {
  const all = open.get(topo);
  if (!all) return [];
  for (const s of all) if (s.closed || !topo.devices[s.deviceId]) all.delete(s);
  return [...all].filter((s) => !devId || s.deviceId === devId);
}
export const vtyList = (topo: Topology, devId?: string): Session[] => sessionsOf(topo, devId).filter((s) => s.vty).sort((a, b) => a.vtyNo - b.vtyNo);
/** the terminal on the console port of a device, when somebody uses it */
export const consoleOf = (topo: Topology, devId: string): Session | undefined => sessionsOf(topo, devId).find((s) => !s.vty && s.ready && !s.needLogin && !s.booting);

const PROMPT: Record<string, string> = {
  user: '>',
  priv: '#',
  config: '(config)#',
  if: '(config-if)#',
  subif: '(config-subif)#',
  ifrange: '(config-if-range)#',
  line: '(config-line)#',
  router: '(config-router)#',
  router6: '(config-rtr)#',
  eigrp6: '(config-rtr)#',
  rip6: '(config-rtr)#',
  keychain: '(config-keychain)#',
  keyid: '(config-keychain-key)#',
  sla: '(config-ip-sla)#',
  slaop: '(config-ip-sla-echo)#',
  track: '(config-track)#',
  timerange: '(config-time-range)#',
  vrf: '(config-vrf)#',
  mst: '(config-mst)#',
  toptalk: '(config-flow-top-talkers)#',
  cmap: '(config-cmap)#',
  pmap: '(config-pmap)#',
  pclass: '(config-pmap-c)#',
  ppolice: '(config-pmap-c-police)#',
  eigrp: '(config-router)#',
  rip: '(config-router)#',
  vlan: '(config-vlan)#',
  dhcp: '(dhcp-config)#',
  stdacl: '(config-std-nacl)#',
  extacl: '(config-ext-nacl)#',
  radius: '(config-radius-server)#',
  tacacs: '(config-server-tacacs)#',
  raguard: '(config-nd-raguard)#',
  bgp: '(config-router)#',
  routemap: '(config-route-map)#',
  isakmp: '(config-isakmp)#',
  tset: '(cfg-crypto-trans)#',
  cryptomap: '(config-crypto-map)#',
  ipsecprof: '(ipsec-profile)#',
  acl6: '(config-ipv6-acl)#',
  dhcp6: '(config-dhcpv6)#',
  telephony: '(config-telephony)#',
  ephonedn: '(config-ephone-dn)#',
  ephone: '(config-ephone)#',
  dialpeer: '(config-dial-peer)#',
  view: '(config-view)#',
  vlandb: '(vlan)#',
  archive: '(config-archive)#',
  arpacl: '(config-arp-nacl)#',
  bba: '(config-bba-group)#',
  zone: '(config-sec-zone)#',
  zonepair: '(config-sec-zone-pair)#',
  icmap: '(config-cmap)#',
  ipmap: '(config-pmap)#',
  ipclass: '(config-pmap-c)#',
  ipscat: '(config-ips-category)#',
  ipsact: '(config-ips-category-action)#',
  ipsdef: '(config-sigdef)#',
  ipssig: '(config-sigdef-sig)#',
  asaobj: '(config-network-object)#',
  asasvc: '(config-service-object)#',
  asagrp: '(config-object-group)#',
  asacmap: '(config-cmap)#',
  asapmap: '(config-pmap)#',
  asapclass: '(config-pmap-c)#',
  asadns: '(config-pmap)#',
  asaike: '(config-ikev1-policy)#',
  asatgi: '(config-tunnel-ipsec)#',
  asatgg: '(config-tunnel-general)#',
  asagp: '(config-group-policy)#',
  asaweb: '(config-webvpn)#',
  ezvpn: '(config-isakmp-group)#',
  dynmap: '(config-crypto-map)#',
};

/** kinds of interfaces a device has or can create */
function ifTypesOf(d: Device): string[] {
  const own = d.interfaces.map((i) => /^[A-Za-z-]+/.exec(i.name)![0]);
  const more = d.type === 'switch' ? ['Vlan', 'Port-channel', 'Loopback'] : d.type === 'l3switch' ? ['Vlan', 'Port-channel', 'Loopback', 'Tunnel', 'Null'] : ['Loopback', 'Tunnel', 'Null', ...(d.type === 'router' ? ['Dialer', 'Virtual-Template'] : [])];
  return [...new Set([...own, ...more])];
}

/** default exec aliases of IOS */
const ALIAS: Record<string, string> = { h: 'help', lo: 'logout', p: 'ping', r: 'resume', s: 'show', u: 'undebug', un: 'undebug', w: 'where' };

/** a command that runs until Ctrl+C ("ping -t") */
export interface Job {
  every: number; // ms of network time
  step: () => string;
  end: () => string;
}

/** commands for this kind of device; a router with a switch card also knows the VLAN commands */
const CARD = /^(\[no\] |no )?(switchport|vlan |name |vtp |spanning-tree|show (vlan|interfaces \S*\s*(trunk|switchport|status)|mac|spanning-tree)|state |shutdown vlan)/;
const fitsDevice = (d: Device) => {
  const card = (d.type === 'router' || d.type === 'firewall') && switches(d);
  const asa = d.type === 'firewall' && (!!d.ios?.asa || isAsaModel(d.hw?.model));
  return (c: Cmd, t: string): boolean => (c.asa ? asa : !(d.ios?.asa && ASA_HIDES.test(c.pattern))) && (!c.devs || c.devs.includes(t as never) || (card && c.devs.includes('switch' as never) && CARD.test(c.pattern)));
};

export class Session {
  topo: Topology;
  deviceId: string;
  mode: Mode = 'user';
  ifaces: string[] = [];
  lineKind: 'con' | 'vty' | 'aux' = 'con';
  lineRange: [number, number] = [0, 0]; // VTY lines being configured
  vlans: number[] = [];
  pool = '';
  sub = ''; // name of the object being configured (radius server, RA guard policy ...)
  pendMst?: MstConfig; // "spanning-tree mst configuration": used when the mode is left
  acl = '';
  ospfPid = 1;
  eigrpAsn = 0;
  history: string[] = [];
  histSize = 20; // "terminal history size"
  termLen = 24; // "terminal length" (0 = no pause)
  termWidth = 80;
  pending: Pending[] = [];
  remote: Session | null = null;
  suspended: { no: number; s: Session; host: string; ip: string }[] = []; // left with Ctrl+Shift+6, x
  remoteNo = 1;
  vty: boolean;
  vtyNo = 0;
  from = ''; // address the VTY session comes from
  user = '';
  proto: 'ssh' | 'telnet' = 'telnet';
  opened = 0; // network time
  used = 0; // network time of the last line that was typed
  monitor = false; // "terminal monitor"
  view = ''; // CLI view ("enable view")
  level = 1; // privilege level
  closed = false;
  needLogin = false;
  ready = true; // false: "Press RETURN to get started"
  quiet = false; // a script runs: no live messages
  booting: string[] | null = null; // text of a start that has not been printed yet
  romNo = 1;
  lastSim: SimView | null = null;
  private seen = 0;
  private seenDev: Device | undefined;
  private boot: Boot | undefined;

  constructor(topo: Topology, deviceId: string, opts: { vty?: boolean; window?: boolean } = {}) {
    this.topo = topo;
    this.deviceId = deviceId;
    this.vty = !!opts.vty;
    this.seenDev = this.d;
    if (this.seenDev) {
      this.seen = feedEnd(this.seenDev);
      this.boot = bootOf(this.seenDev);
      // the CLI window is opened right after the power was switched on: the start can still be stopped
      if (opts.window && this.boot && Date.now() - this.boot.at < 60000) this.showBoot(this.boot);
      else if (this.seenDev.runtime.rom) this.mode = 'rom';
    }
    this.opened = this.used = netTime(topo);
    register(this, topo);
  }

  get d(): Device {
    return this.topo.devices[this.deviceId];
  }

  get isPc() {
    return !!this.d && isHostType(this.d.type);
  }

  /** the privilege level that counts (a script starts directly in a higher mode) */
  get lvl(): number {
    return this.mode !== 'user' && this.level < 2 ? 15 : this.level;
  }

  /** the session the keys go to: a remote one, or this one */
  get active(): Session {
    return this.remote ? this.remote.active : this;
  }

  /** "logging synchronous" on the line of this session */
  get syncLog(): boolean {
    return !!this.d?.ios && !!lineOf(this.d.ios, this.vty ? 'vty' : 'con', this.vtyNo).sync;
  }

  setTopology(t: Topology) {
    if (open.get(this.topo)?.delete(this)) register(this, t);
    this.topo = t;
    if (this.remote) this.remote.setTopology(t);
    for (const x of this.suspended) x.s.setTopology(t);
  }

  ask(prompt: string, secret: boolean, cb: (input: string) => string, multi = false) {
    this.pending.push({ prompt, secret, cb, multi });
  }

  get secretInput(): boolean {
    if (this.remote) return this.remote.secretInput;
    return !!this.pending.length && this.pending[this.pending.length - 1].secret;
  }

  // -------------------------------------------------------------------------
  // messages that the device prints by itself
  // -------------------------------------------------------------------------
  /** new log and debug lines for this terminal, and the first text of a start */
  poll(): string {
    const d = this.d;
    if (!d) return '';
    const out: string[] = [];
    if (this.late.length) out.push(...this.late.splice(0));
    if (this.remote) {
      const t = this.remote.poll();
      if (t) out.push(t);
      if (this.remote.closed) out.push(this.dropRemote());
    }
    if (this.isPc || !isIosDevice(d)) return out.join('\n');
    if (d !== this.seenDev) {
      this.seenDev = d;
      this.seen = 0;
    }
    if (!this.vty) {
      const b = bootOf(d);
      if (b && b !== this.boot) {
        this.boot = b;
        this.seen = feedEnd(d);
        this.showBoot(b);
      }
    }
    for (const l of feedFrom(d, this.seen)) if (shownOn(d, l, this.vty ? this.vtyNo : undefined, this.monitor)) out.push(l.text);
    this.seen = feedEnd(d);
    return out.join('\n');
  }

  private showBoot(b: Boot) {
    this.booting = [...b.pieces];
    this.pending = [];
    this.remote = null;
    this.suspended = [];
    this.mode = b.rom ? 'rom' : 'user';
    this.level = 1;
    this.view = '';
    this.romNo = 1;
    this.monitor = false;
    this.ready = b.rom;
  }
  /** the next piece of the text of a starting device; undefined = the start is over */
  bootStep(): string | undefined {
    if (!this.booting) return undefined;
    const t = this.booting.shift();
    if (t !== undefined && this.booting.length) return t;
    this.booting = null;
    return `${t ?? ''}${this.mode === 'rom' ? '' : `\n${this.afterStart()}`}`;
  }
  private afterStart(): string {
    if (this.boot?.dialog && !this.vty) {
      this.ready = true;
      const t = configDialog(this, true);
      return `\n         --- System Configuration Dialog ---\n${t ? '\n' + t : ''}`;
    }
    this.ready = false;
    return '\nPress RETURN to get started!\n';
  }
  job: (Job & { next: number }) | null = null;
  startJob(j: Job) {
    this.job = { ...j, next: netTime(this.topo) };
  }
  /** Ctrl+C. During the start it stops the device in ROMMON; otherwise it leaves a question */
  interrupt(): string {
    if (this.remote) return this.remote.interrupt();
    if (this.job) {
      const t = this.job.end();
      this.job = null;
      return t;
    }
    if (this.booting && this.boot && this.boot.pieces.length - this.booting.length < this.boot.stop) {
      this.booting = null;
      this.mode = 'rom';
      this.ready = true;
      breakBoot(this.topo, this.d);
      return isSwitchType(this.d.type) ? 'The system has been interrupted prior to initializing the\nflash filesystem. The following commands will initialize\nthe flash filesystem, and finish loading the operating\nsystem software:\n\n    flash_init\n    boot\n' : '\nmonitor: command "boot" aborted due to user interrupt';
    }
    if (this.pending.length && this.mode !== 'rom') this.pending = this.pending.slice(0, 0);
    return '';
  }

  // -------------------------------------------------------------------------
  // login
  // -------------------------------------------------------------------------
  /** text shown at session start (banner, login prompt) */
  start(): string {
    const d = this.d;
    if (!d) return '';
    if (this.isPc) return `${d.name} Command Prompt (PacketShala simulated host)\nType "help" for the list of commands.\n`;
    if (!isIosDevice(d)) return `${d.name} has no command line interface. Configure it in the Config tab.`;
    if (this.booting || this.mode === 'rom') return '';
    this.ready = true;
    const out: string[] = [];
    out.push(`\n${d.name} - PacketShala IOS-style CLI (simulated, not Cisco IOS). Press ? for help.\n`);
    out.push(...this.banners());
    this.loginFlow();
    return out.join('\n');
  }

  /** motd and login banner, before the login */
  private banners(): string[] {
    const o = this.d.ios!;
    const l = lineOf(o, this.vty ? 'vty' : 'con', this.vtyNo);
    const out: string[] = [];
    if (o.banner && !l.noMotd) out.push(o.banner, '');
    if (o.bannerLogin && lineMethods(this.d, this.vty ? 'vty' : 'con', this.vtyNo)) out.push(o.bannerLogin, '');
    return out;
  }

  /** the line is open: level of the user or of the line, and the exec banner */
  enter(r: Pick<LoginResult, 'level'>, line: LineCfg): string {
    const l = r.level ?? line.privilege ?? 1;
    this.level = l;
    this.mode = l > 1 ? 'priv' : 'user';
    this.ready = true;
    return this.d.ios!.bannerExec ? `${this.d.ios!.bannerExec}\n` : '';
  }

  /** ask for the login of a line: password only, or user name and password (local users or AAA) */
  private loginFlow() {
    const d = this.d;
    const kind = this.vty ? 'vty' : 'con';
    const plan = lineMethods(d, kind, this.vtyNo);
    const line = lineOf(d.ios!, kind, this.vtyNo);
    if (!plan) {
      this.enter({}, line);
      return;
    }
    const aaa = d.ios!.aaaNewModel;
    const bad = aaa ? '% Authentication failed' : asksUser(plan.methods) ? '% Login invalid' : '';
    const check = (user: string, pw: string, again: () => void) => {
      const r = authenticate(this.topo, this.d, kind, user, pw, this.vtyNo);
      if (r.ok) {
        this.user = user;
        return this.enter(r, line);
      }
      again();
      const why = r.hints.length ? `\n! PacketShala hint: ${r.hints.join('; ')}` : '';
      return `${bad}${why}`.trim();
    };
    if (!asksUser(plan.methods)) {
      if (!aaa && !line.password) return void this.enter({}, line);
      let tries = 0;
      const ask = (first: boolean) =>
        this.ask(`${first ? 'User Access Verification\n\n' : ''}Password: `, true, (pw) => {
          const t = check('', pw, () => {
            if (++tries % 3 || !this.vty) ask(false);
            else this.closed = true;
          });
          return tries % 3 === 0 && tries ? t || '% Bad passwords' : t;
        });
      ask(true);
      return;
    }
    const askUser = (msg: string) =>
      this.ask(msg, false, (user) => {
        this.ask('Password: ', true, (pw) => check(user, pw, () => askUser('\nUsername: ')));
        return '';
      });
    askUser('User Access Verification\n\nUsername: ');
  }

  prompt(): string {
    if (this.remote) return this.remote.prompt();
    if (this.booting || this.job) return '';
    if (this.pending.length) return this.pending[this.pending.length - 1].prompt.split('\n').pop()!;
    const d = this.d;
    if (!d) return '> ';
    if (this.isPc) return hostPrompt(d);
    if (this.mode === 'rom') return isSwitchType(d.type) ? 'switch: ' : `rommon ${this.romNo} > `;
    if (!this.ready) return '';
    const p = this.mode === 'aaagroup' ? (d.ios?.aaa?.groups.find((g) => g.name === this.sub)?.kind === 'tacacs+' ? '(config-sg-tacacs+)#' : '(config-sg-radius)#') : PROMPT[this.mode] ?? '(config)#';
    return hostOf(d) + p;
  }

  /** prompt text including any lines printed before it (e.g. "User Access Verification") */
  promptPreamble(): string {
    if (this.remote) return this.remote.promptPreamble();
    if (!this.pending.length) return '';
    const p = this.pending[this.pending.length - 1].prompt.split('\n');
    return p.slice(0, -1).join('\n');
  }

  setMode(m: Mode) {
    const was = this.mode;
    if (was === 'mst' && m !== 'mst' && this.pendMst) {
      applyMst(this.d, this.pendMst);
      this.pendMst = undefined;
      this.topo.rev++;
    }
    this.mode = m;
    if (m === 'priv' || m === 'user' || m === 'config') this.ifaces = [];
    if (m === 'priv' && this.level < 2) this.level = 15;
    if (m === 'user' && this.level > 1) this.level = 1;
    // leaving the configuration mode is written to the log
    if (m === 'priv' && was !== 'priv' && was !== 'user' && !this.quiet && this.d?.ios) logMessage(this.topo, this.d, `%SYS-5-CONFIG_I: Configured from console by ${this.vty ? `${this.user || 'vty' + this.vtyNo} on vty${this.vtyNo} (${this.from})` : 'console'}`);
  }

  commandsForMode(mode: Mode): Cmd[] {
    const d = this.d;
    const t = d.type;
    const fits = fitsDevice(d);
    const list = COMMANDS.filter((c) => c.modes.includes(mode) && fits(c, t));
    const v = this.view && d.ios?.views?.find((x) => x.name === this.view);
    if (v) return (mode === 'priv' ? COMMANDS.filter((c) => (c.modes.includes('priv') || c.modes.includes('user')) && fits(c, t)) : list).filter((c) => inView(v, d.ios!.views!, c, mode));
    if (!d.ios?.privRules?.length && (this.lvl >= 15 || mode === 'user')) return list;
    if (this.lvl >= 15) return list;
    const all = mode === 'user' ? [...list, ...COMMANDS.filter((c) => !c.modes.includes('user') && c.modes.includes('priv') && fits(c, t))] : list;
    return all.filter((c) => levelOf(d, c, mode) <= this.lvl);
  }

  // -------------------------------------------------------------------------
  // input
  // -------------------------------------------------------------------------
  input(raw: string): Output {
    const live = !this.quiet && !!this.d && !this.isPc;
    if (!this.quiet) watch(this.topo);
    const r = this.handle(raw);
    if (this.quiet) return r;
    announce(this.topo);
    const t = this.poll();
    // a remote session that starts again closes the connection
    if (!live && !t) return r;
    return t ? { ...r, text: r.text ? `${r.text}\n${t}` : t } : r;
  }

  private dropRemote(): string {
    const host = this.remote?.d ? hostOf(this.remote.d) : 'remote';
    this.remote = null;
    return `\n[Connection to ${host} closed by foreign host]`;
  }

  private handle(raw: string): Output {
    this.used = netTime(this.topo);
    if (this.remote) {
      const r = this.remote.handle(raw);
      if (this.remote?.closed) return { text: `${r.text ? r.text + '\n' : ''}${this.dropRemote()}` };
      return r;
    }
    const d = this.d;
    if (!d) return { text: '% Device no longer exists' };
    if (this.job) return { text: '' }; // it runs until Ctrl+C
    // comments of a pasted configuration
    if (!this.isPc && !this.pending.length && !this.booting && (d.ios?.asa ? /^\s*(!|:|ASA Version )/ : /^\s*!/).test(raw)) return { text: '' };
    if (this.booting) {
      // a script does not wait: the rest of the start at once, then the line
      const out: string[] = [];
      while (this.booting) out.push(this.bootStep() ?? '');
      if (!raw.trim()) return { text: out.join('\n') };
      const r = this.handle(raw);
      return { ...r, text: [...out, r.text].filter(Boolean).join('\n') };
    }
    if (this.pending.length) {
      const p = this.pending.pop()!;
      // callbacks may push more pending prompts; keep order (latest asked is answered first)
      try {
        return { text: p.cb(raw) };
      } catch (e) {
        if (e instanceof CliError) return { text: e.message };
        throw e;
      }
    }
    if (this.isPc) {
      const line = raw.trim();
      if (line) this.history.push(line);
      const out: string[] = [];
      const r = runPc(this, line, out);
      return { text: out.join('\n'), clear: r === 'clear' };
    }
    if (!isIosDevice(d)) return { text: '' };
    if (this.mode === 'rom') return { text: this.rom(raw) };
    if (!this.ready || this.needLogin) {
      // RETURN opens the line; a script may type its first command at once
      const need = this.needLogin || !!lineMethods(d, 'con');
      this.needLogin = false;
      this.ready = true;
      this.left = false;
      const t = this.banners();
      this.loginFlow();
      if (need || !raw.trim()) return { text: t.join('\n') };
    }
    // help
    const qi = raw.indexOf('?');
    if (qi >= 0) {
      const before = raw.slice(0, qi);
      const cmds = this.commandsForMode(this.mode);
      const ifTypes = ifTypesOf(d);
      const exec = this.mode === 'user' || this.mode === 'priv';
      let help = helpFor(cmds, before, { mode: exec ? '@exec' : `@${this.mode}`, ifTypes });
      if (help.startsWith('% Unrecognized') && this.mode !== 'config' && !exec) help = helpFor(this.commandsForMode('config'), before, { mode: '@config', ifTypes });
      return { text: help, refill: before };
    }
    const line = raw.trim();
    if (!line) return { text: '' };
    this.history.push(line);
    const out: string[] = [];
    this.execute(line, out);
    return { text: out.join('\n') };
  }

  private rom(raw: string): string {
    const d = this.d;
    const run = (r: RomResult): string => {
      if (r.ask) {
        const a = r.ask;
        this.ask(a.q, false, (v) => run(a.then(v.trim())));
        return r.text;
      }
      if (!r.boot) return r.text;
      // the start is printed by poll()
      this.restart();
      return r.text;
    };
    if (raw.trim()) this.romNo++;
    return run((isSwitchType(d.type) ? switchLoader : rommon)(this.topo, d, raw));
  }

  /** start the device of this session again */
  restart() {
    this.mode = 'user';
    startAgain(this.topo, this.d);
  }

  complete(raw: string): string | null {
    if (this.remote) return this.remote.complete(raw);
    if (this.booting || this.mode === 'rom' || !this.ready) return null;
    if (this.isPc || !isIosDevice(this.d)) return null;
    return completeLine(this.commandsForMode(this.mode), raw) || (!['user', 'priv', 'config'].includes(this.mode) ? completeLine(this.commandsForMode('config'), raw) : null);
  }

  execute(line: string, out: string[]) {
    // output modifiers:  | include X   | exclude X   | begin X   | section X   | count X
    let filter: ((s: string) => string) | null = null;
    const pipe = line.match(/^(.*?)\s*\|\s*(include|exclude|begin|section|count|i|e|b|s|c)\s+(.+)$/i);
    if (pipe) {
      line = pipe[1];
      const kind = pipe[2].toLowerCase()[0];
      let re: RegExp;
      try {
        re = new RegExp(pipe[3], 'i');
      } catch {
        re = new RegExp(pipe[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      }
      filter = (text: string) => {
        const lines = text.split('\n');
        if (kind === 'i') return lines.filter((l) => re.test(l)).join('\n');
        if (kind === 'e') return lines.filter((l) => !re.test(l)).join('\n');
        if (kind === 'c') return `Number of lines which match regexp = ${lines.filter((l) => re.test(l)).length}`;
        if (kind === 'b') {
          const k = lines.findIndex((l) => re.test(l));
          return k < 0 ? '' : lines.slice(k).join('\n');
        }
        const res: string[] = [];
        let inSec = false;
        for (const l of lines) {
          if (!l.startsWith(' ')) inSec = re.test(l);
          if (inSec) res.push(l);
        }
        return res.join('\n');
      };
    }
    const exec = this.mode === 'user' || this.mode === 'priv';
    if (exec) {
      // aliases: the ones of IOS and "alias exec NAME COMMAND"
      const [w, ...more] = line.split(/\s+/);
      const al = this.d.ios!.aliases?.[w.toLowerCase()] ?? ALIAS[w.toLowerCase()];
      if (al) line = [al, ...more].join(' ');
    }
    const local: string[] = [];
    let cmds = this.commandsForMode(this.mode);
    let m = matchLine(cmds, line);
    if (m.kind !== 'ok' && !exec && this.mode !== 'config') {
      const g = matchLine(this.commandsForMode('config'), line);
      if (g.kind === 'ok') {
        this.setMode('config');
        cmds = this.commandsForMode('config');
        m = g;
      }
    }
    if (m.kind === 'ok') {
      const ctx: CliCtx = { s: this, d: this.d, topo: this.topo, out: local };
      try {
        m.cmd.handler(ctx, m.args);
      } catch (e) {
        if (e instanceof CliError) local.push(e.message);
        else local.push(`% Internal simulator error: ${(e as Error).message}`);
      }
      if (m.cmd.approx) local.push('! PacketShala: this command is stored but only approximated by the simulator.');
    } else if (m.kind === 'invalid') {
      if (exec && m.pos === 0 && !line.includes(' ')) this.asHost(line, local);
      else local.push(`${' '.repeat(this.prompt().length + m.pos)}^`, "% Invalid input detected at '^' marker.");
    } else if (m.kind === 'incomplete') local.push('% Incomplete command.');
    else if (m.kind === 'ambiguous') local.push(`% Ambiguous command:  "${line}"`);
    const text = local.join('\n');
    out.push(filter ? filter(text) : text);
  }

  /** one unknown word in exec mode is the name of a host to connect to with Telnet */
  private asHost(word: string, out: string[]) {
    const o = this.d.ios!;
    if (isIp(word) || o.hosts[word.toLowerCase()]) {
      try {
        const text = this.openVty(word, 'telnet');
        if (text) out.push(text);
      } catch (e) {
        if (!(e instanceof CliError)) throw e;
        out.push(e.message);
      }
      return;
    }
    if (o.domainLookup) {
      out.push(`Translating "${word}"...domain server (${o.nameServers[0] ?? '255.255.255.255'})`, '% Unknown command or computer name, or unable to find computer address');
      out.push('! PacketShala tip: "no ip domain-lookup" stops IOS from treating typos as host names.');
    } else out.push('% Unknown command or computer name, or unable to find computer address');
  }

  runAsPriv(line: string, out: string[]) {
    const saved = { mode: this.mode, ifaces: this.ifaces };
    this.mode = 'priv';
    const text: string[] = [];
    this.execute(line, text);
    out.push(...text.filter(Boolean));
    if (this.mode === 'priv' || this.mode === 'user') {
      this.mode = saved.mode;
      this.ifaces = saved.ifaces;
    }
  }

  /** run one line of the configuration mode from another mode ("vlan database") */
  runAsConfig(line: string, out: string[]) {
    const saved = this.mode;
    this.mode = 'config';
    const text: string[] = [];
    this.execute(line, text);
    out.push(...text.filter(Boolean));
    this.mode = saved;
  }

  // -------------------------------------------------------------------------
  // privileged mode
  // -------------------------------------------------------------------------
  doEnable(want = 15) {
    const ios = this.d.ios!;
    const go = () => {
      this.view = '';
      this.level = want;
      this.setMode(want > 1 ? 'priv' : 'user');
      this.level = want;
    };
    if (want <= this.lvl && !this.view) return go();
    const own = want === 15 ? { secret: ios.enableSecret, password: ios.enablePassword } : ios.enableLevels?.[want];
    const secret = own?.secret ?? own?.password;
    const plan = enableMethods(this.d);
    if (!plan && !secret) {
      if (this.vty) throw new CliError(want === 15 ? '% No password set' : '% Error in authentication.');
      return go();
    }
    let tries = 0;
    const ask = () =>
      this.ask('Password: ', true, (pw) => {
        let ok = !!secret && pwOk(secret, pw);
        let hint = '';
        if (plan) {
          const r = authenticate(this.topo, this.d, this.vty ? 'vty' : 'con', this.user, pw, this.vtyNo, { methods: plan, level: want });
          ok = r.ok;
          if (!ok && r.hints.length) hint = `\n! PacketShala hint: ${r.hints.join('; ')}`;
        }
        if (ok) {
          go();
          return '';
        }
        if (++tries >= 3) return `${plan ? '% Error in authentication.' : '% Bad secrets'}${hint}`;
        ask();
        return hint.trim();
      });
    ask();
  }

  /** "enable view [NAME]": the root view needs the enable secret, another view its own secret */
  doEnableView(name?: string) {
    const ios = this.d.ios!;
    if (!ios.aaaNewModel) throw new CliError('% Error: AAA must be configured.\n! PacketShala hint: enter "aaa new-model" first');
    const v = name ? ios.views?.find((x) => x.name === name) : undefined;
    if (name && !v) throw new CliError(`% View ${name} does not exist`);
    const secret = v ? v.secret : (ios.enableSecret ?? ios.enablePassword);
    if (!secret) throw new CliError(v ? '% Password not set for this view' : '% No password set\n! PacketShala hint: the root view uses the enable secret');
    this.ask('Password: ', true, (pw) => {
      if (!pwOk(secret, pw)) return '% Authentication failed';
      this.view = v?.name ?? '';
      this.level = 15;
      this.setMode('priv');
      if (!this.quiet) logMessage(this.topo, this.d, `%PARSER-6-VIEW_SWITCH: successfully set to view '${v?.name ?? 'root'}'.`);
      return '';
    });
  }

  behind = false; // a console that is opened over a terminal server
  doExitExec() {
    if (this.vty || this.behind) {
      this.closed = true;
      return;
    }
    this.setMode('user');
    this.view = '';
    this.user = '';
    if (lineMethods(this.d, 'con')) this.needLogin = true;
  }
  left = false; // closed by the exec-timeout, nobody has pressed RETURN yet
  late: string[] = []; // text that is not on the screen yet
  /** the exec-timeout of the console is over */
  timeOut() {
    this.pending = [];
    this.doExitExec();
    this.ready = false;
    this.left = true;
    this.late.push(this.leaveText());
  }
  /** the console after "exit", or after the exec-timeout */
  leaveText(): string {
    return `\n\n${hostOf(this.d)} con0 is now available\n\n\nPress RETURN to get started.\n`;
  }

  enterInterface(name: string, frType?: 'point-to-point' | 'multipoint') {
    const d = this.d;
    let i = findIface(d, name);
    const out = (m: string) => {
      throw new CliError(m);
    };
    if (!i) {
      const n = normalizeIfName(name);
      if (!n) return out('% Invalid interface type and number');
      const sw = d.type === 'switch' || d.type === 'l3switch';
      if (/^Loopback\d+$/.test(n)) {
        i = { name: n, kind: 'loopback', bandwidth: 8000000, mac: d.interfaces[0].mac, shutdown: false };
      } else if (/^Tunnel\d+$/.test(n) && d.type !== 'switch') {
        i = { name: n, kind: 'tunnel', bandwidth: 100, delay: 5000, mac: d.interfaces[0].mac, shutdown: false };
      } else if (/^(Dialer|Virtual-Template)\d+$/.test(n) && d.type === 'router') {
        i = { name: n, kind: 'dialer', bandwidth: n.startsWith('D') ? 56 : 100000, mac: d.interfaces[0].mac, shutdown: false, ...(n.startsWith('V') ? { encap: 'ppp' as const } : {}) };
      } else if (/^Null0$/.test(n)) {
        return out('% PacketShala: Null0 needs no configuration - use it as the exit interface of a static route ("ip route 10.0.0.0 255.0.0.0 Null0")');
      } else if (/^Vlan\d+$/.test(n) && (sw || switches(d))) {
        const v = Number(n.slice(4));
        if (v < 1 || v > 4094) return out('% Invalid VLAN number');
        i = { name: n, kind: 'vlan', vlanId: v, bandwidth: 1000000, mac: d.interfaces[0].mac, shutdown: false };
      } else if (/^Port-channel\d+$/.test(n) && sw) {
        i = { name: n, kind: 'portchannel', bandwidth: 2000000, mac: d.interfaces[0].mac, shutdown: false, switchport: true, swMode: 'dynamic auto', accessVlan: 1, nativeVlan: 1, allowedVlans: 'all' };
      } else if (/\.\d+$/.test(n) && (d.type === 'router' || d.type === 'firewall')) {
        const parent = findIface(d, n.replace(/\.\d+$/, ''));
        if (parent?.kind === 'serial') {
          if (parent.encap !== 'frame-relay') return out(`% Invalid interface: a sub-interface of ${parent.name} needs "encapsulation frame-relay" first`);
          if (!frType) return out('% Incomplete command: "interface ' + n + ' point-to-point" or "... multipoint"');
        } else if (!parent || parent.kind !== 'eth') return out('% Invalid interface type and number');
        i = { name: n, kind: 'subif', parent: parent.name, bandwidth: parent.bandwidth, mac: parent.mac, shutdown: false, ...(parent.kind === 'serial' ? { frType } : {}) };
      } else if (/^Vlan\d+$/.test(n) && (d.type === 'router' || d.type === 'firewall')) {
        // Packet Tracer router configs contain "interface Vlan1 / no ip address / shutdown":
        // accept the block so a pasted config works, but there is no VLAN interface on a router without switch ports
        this.ifaces = [];
        this.mode = 'if';
        throw new CliError(`% PacketShala: ${d.model} has no switch ports, so ${n} is not created; the lines under it are ignored (Packet Tracer lists this interface in router configs).`);
      } else return out(`% Invalid interface type and number (${name} does not exist on this ${d.model})`);
      d.interfaces.push(i);
      this.topo.rev++;
    }
    this.ifaces = [i.name];
    this.mode = i.kind === 'subif' ? 'subif' : 'if';
  }

  enterRange(text: string) {
    const d = this.d;
    const names: string[] = [];
    for (const part of text.split(',')) {
      const p = part.trim().replace(/\s*-\s*/g, '-');
      const m = /^([a-zA-Z-]+)\s*((?:\d+\/)*)(\d+)(?:-(\d+))?$/.exec(p);
      if (!m) throw new CliError('% Invalid interface range syntax. Example: interface range fa0/1 - 10 , gi0/1');
      const types = matchIfaceType(m[1]);
      if (!types.length) throw new CliError('% Invalid interface type');
      const a = Number(m[3]);
      const b = m[4] ? Number(m[4]) : a;
      for (let k = a; k <= b; k++) {
        const i = findIface(d, `${types[0]}${m[2]}${k}`);
        if (!i) throw new CliError(`% Interface ${types[0]}${m[2]}${k} does not exist`);
        names.push(i.name);
      }
    }
    this.ifaces = names;
    this.mode = 'ifrange';
  }

  // -------------------------------------------------------------------------
  // connections to other devices
  // -------------------------------------------------------------------------
  /** "telnet <host> <port>": is the service on this TCP port reachable? */
  telnetPort(host: string, port: number, look: 'ios' | 'win' | 'unix'): string {
    let ip = host;
    if (!isIp(host) && !isIp6(host)) {
      const r = dnsResolve(this.topo, this.deviceId, host);
      const six = r.ok ? undefined : dnsResolve6(this.topo, this.deviceId, host);
      if (!r.ok && !six) throw new CliError(`% Unknown host ${host} (${r.reason})`);
      ip = r.ip ?? six!;
    }
    const r = (isIp6(ip) ? appRequest6 : appRequest)(this.topo, this.deviceId, ip, 'tcp', port, `TCP ${port}`);
    // terminal server: port 2003 = async line 3 = the console of the device at its octal cable
    const con = r.ok && r.device && port > 2000 && port < 2100 ? behindTty(this.topo, r.device, port - 2000) : undefined;
    if (con) {
      this.lastSim = { title: `Console of ${hostOf(con)} over the terminal server ${hostOf(r.device!)}`, steps: r.steps, ok: true, note: `Telnet goes to ${hostOf(r.device!)} only. From there the characters travel over the octal cable.` };
      if (con.hw?.off) return `Trying ${ip}, ${port} ... Open\n! PacketShala hint: ${con.name} is powered off, its console shows nothing`;
      const rs = new Session(this.topo, con.id);
      rs.behind = true;
      rs.target = ip;
      this.remoteNo = this.freeNo();
      this.remote = rs;
      return `Trying ${ip}, ${port} ... Open\n\n${hostOf(con)} con0 is now available\n\nPress RETURN to get started.`;
    }
    this.lastSim = { title: `TCP port ${port} on ${ip}`, steps: r.steps, ok: r.ok, note: r.ok ? 'The port is open.' : r.reason };
    if (!r.ok || !r.device) {
      const why = r.device && !/reply was lost/.test(r.reason ?? '') ? 'refused' : 'timed out';
      const text =
        look === 'win'
          ? `Connecting To ${ip}...Could not open connection to the host, on port ${port}: Connect failed`
          : look === 'unix'
            ? `Trying ${ip}...\ntelnet: Unable to connect to remote host: Connection ${why}`
            : `Trying ${ip}, ${port} ...\n% Connection ${why === 'refused' ? 'refused by remote host' : 'timed out; remote host not responding'}`;
      throw new CliError(`${text}\n! PacketShala hint: ${r.reason}`);
    }
    const hello: Record<number, string> = { 25: `220 ${r.device.name} SMTP server ready`, 110: `+OK ${r.device.name} POP3 server ready`, 21: `220 ${r.device.name} FTP server ready`, 22: 'SSH-2.0-PacketShala' };
    return [
      look === 'win' ? `Connecting To ${ip}...` : look === 'unix' ? `Trying ${ip}...\nConnected to ${ip}.` : `Trying ${ip}, ${port} ... Open`,
      ...(hello[port] ? [hello[port]] : []),
      ...(look === 'ios' ? [`[Connection to ${ip} closed by foreign host]`] : []),
      `! PacketShala: TCP port ${port} on ${r.device.name} is open. Typing the commands of the protocol is not simulated.`,
    ].join('\n');
  }

  /** open an SSH / Telnet session to another device */
  openVty(host: string, proto: 'ssh' | 'telnet', user?: string): string {
    let ip = host;
    if (!isIp(host) && !isIp6(host)) {
      const r = dnsResolve(this.topo, this.deviceId, host);
      const six = r.ok ? undefined : dnsResolve6(this.topo, this.deviceId, host);
      if (!r.ok && !six) throw new CliError(`% Unknown host ${host} (${r.reason})`);
      ip = r.ip ?? six!;
    }
    const own = this.d.ios ? lineOf(this.d.ios, this.vty ? 'vty' : 'con', this.vtyNo) : undefined;
    if (own?.transportOut && own.transportOut !== 'all' && own.transportOut !== proto) throw new CliError(`% ${proto} connections not permitted from this terminal`);
    if (own?.sessionLimit !== undefined && this.suspended.length + 1 > own.sessionLimit) throw new CliError(`% Session limit exceeded for this terminal\n! PacketShala hint: "session-limit ${own.sessionLimit}" on the line of ${this.d.name}`);
    const chk = vtyCheck(this.topo, this.deviceId, ip, proto);
    const app = proto === 'ssh' ? 'SSH' : 'Telnet';
    const view = (ok: boolean, note?: string) => void (this.lastSim = { title: `${app} to ${hostOf(chk.target ?? this.d) === hostOf(this.d) ? ip : `${hostOf(chk.target!)} (${ip})`} from ${hostOf(this.d)}`, steps: [...chk.req.steps], ok, note });
    if (!chk.ok) {
      view(false, chk.msg?.split('hint: ')[1] ?? chk.req.reason);
      throw new CliError(chk.msg!);
    }
    const t = chk.target!;
    const say = chk.req.say;
    if (proto === 'ssh') say?.(sshStart(hostOf(t)));
    /** the login as packets: the question and the password, what the router asks its AAA server, the answer */
    const shown = (u: string | undefined, pw: string, r: { ok: boolean; hints: string[] }, extra: SimStep[]) => {
      const l = { user: u, pw, host: hostOf(t), ok: r.ok };
      say?.(proto === 'ssh' ? sshAsk() : telnetAsk(l));
      chk.req.steps.push(...extra);
      say?.(proto === 'ssh' ? sshEnd(r.ok) : telnetEnd(l));
      view(r.ok, r.ok ? (proto === 'ssh' ? 'Logged in. Everything after the key exchange is encrypted.' : 'Logged in. Telnet sends the password in clear text: look into the packet.') : (r.hints.at(-1) ?? 'The login was refused.'));
    };
    const port = proto === 'ssh' ? 22 : 23;
    const src = chk.srcSeen ?? '';
    const busy = new Set(vtyList(this.topo, t.id).map((s) => s.vtyNo));
    let no = 0;
    const max = vtyMax(t);
    while (busy.has(no) || (no <= max && lineOf(t.ios!, 'vty', no).noExec)) no++;
    if (no > max) throw new CliError(`Trying ${ip} ...\n% Connection refused by remote host\n! PacketShala hint: all ${max + 1} VTY lines of ${t.name} are in use`);
    const line = lineOf(t.ios!, 'vty', no);
    const aaa = t.ios!.aaaNewModel;
    const login = (u: string, pw: string, asked = true) => {
      const { result, steps } = listen(() => authenticate(this.topo, t, 'vty', u, pw, no));
      shown(asked ? u : undefined, pw, result, steps);
      return result;
    };
    const why = (r: { hints: string[] }) => (r.hints.length ? `\n! PacketShala hint: ${r.hints.join('; ')}` : '');
    const quiet = loginQuietLeft(t);
    if (quiet) throw new CliError(`Trying ${ip} ...\n% Connection refused by remote host\n! PacketShala: ${t.name} is in quiet mode ("login block-for") for ${quiet} more seconds after too many failed logins`);
    const fail = (u: string) => loginFailed(this.topo, t, u, src, port);
    const enter = (r: Pick<LoginResult, 'level'>, u = '') => {
      const rs = new Session(this.topo, t.id, { vty: true });
      Object.assign(rs, { vtyNo: no, from: src, target: ip, user: u, proto, quiet: this.quiet });
      const banner = proto === 'ssh' && t.ios!.banner && !line.noMotd ? `${t.ios!.banner}\n` : '';
      const text = rs.enter(r, line);
      this.remoteNo = this.freeNo();
      this.remote = rs;
      if (t.ios!.loginLog?.ok) logMessage(this.topo, t, `%SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: ${u}] [Source: ${src}] [localport: ${port}]`);
      return banner + text;
    };
    // the banner of a Telnet connection comes before the login
    const motd = `${t.ios!.banner && !line.noMotd ? `${t.ios!.banner}\n\n` : ''}${t.ios!.bannerLogin ? `${t.ios!.bannerLogin}\n\n` : ''}`;
    if (proto === 'ssh') {
      if (!user) throw new CliError('% Use: ssh -l <username> <address>');
      if (line.login !== 'local' && !aaa) throw new CliError(`% Authentication failed - ${t.name} has no local login configured for SSH\n! PacketShala hint: on ${t.name} use "line vty 0 4" + "login local" and create "username ... secret ..."`);
      const often = (t.ios!.sshRetries ?? 3) || 1;
      let tries = 0;
      const ask = () =>
        this.ask('Password: ', true, (pw) => {
          const r = login(user, pw);
          if (r.ok) return `${enter(r, user)}${why(r).trimStart()}`;
          fail(user);
          if (++tries >= often || loginQuietLeft(t)) return `% Authentication failed.${why(r)}`;
          ask();
          return `% Authentication failed, try again.${why(r)}`;
        });
      ask();
      return '';
    }
    // telnet
    const plan = lineMethods(t, 'vty', no);
    if (!plan) {
      say?.(telnetOpen(hostOf(t)));
      view(true, 'The line asks for no login ("no login"). Everything is sent in clear text.');
      return `Trying ${ip} ...Open\n\n${motd}${enter({})}`.trimEnd();
    }
    if (!asksUser(plan.methods)) {
      if (!aaa && !line.password) throw new CliError(`Trying ${ip} ...Open\n\nPassword required, but none set\n\n[Connection to ${ip} closed by foreign host]`);
      let tries = 0;
      const ask = () =>
        this.ask('Password: ', true, (pw) => {
          const r = login('', pw, false);
          if (r.ok) return enter(r);
          fail('');
          if (++tries >= 3 || loginQuietLeft(t)) return '% Bad passwords\n\n[Connection to ' + ip + ' closed by foreign host]';
          ask();
          return '';
        });
      this.ask(`Trying ${ip} ...Open\n\n${motd}User Access Verification\n\nPassword: `, true, (pw) => {
        const r = login('', pw, false);
        if (r.ok) return enter(r);
        fail('');
        tries++;
        if (loginQuietLeft(t)) return '% Bad passwords\n\n[Connection to ' + ip + ' closed by foreign host]';
        ask();
        return '';
      });
      return '';
    }
    let tries = 0;
    const askUser = (first: string) =>
      this.ask(first, false, (u) => {
        this.ask('Password: ', true, (pw) => {
          const r = login(u, pw);
          if (r.ok) return `${enter(r, u)}${why(r).trimStart()}`;
          fail(u);
          const text = `${aaa ? '% Authentication failed' : '% Login invalid'}${why(r)}`;
          if (++tries >= 3 || loginQuietLeft(t)) return `${text}\n\n[Connection to ${ip} closed by foreign host]`;
          askUser('\nUsername: ');
          return text;
        });
        return '';
      });
    askUser(`Trying ${ip} ...Open\n\n${motd}User Access Verification\n\nUsername: `);
    return '';
  }

  private freeNo(): number {
    let n = 1;
    while (this.suspended.some((x) => x.no === n)) n++;
    return n;
  }
  /** Ctrl+Shift+6, x: back to the first device, the connection stays open */
  suspend(): boolean {
    if (!this.remote) return false;
    const r = this.remote;
    this.suspended.push({ no: this.remoteNo, s: r, host: hostOf(r.d), ip: r.target });
    this.remote = null;
    return true;
  }
  /** the address this VTY session was opened to */
  target = '';
  resume(n?: number): string {
    const l = this.suspended;
    for (const x of [...l]) if (x.s.closed || !this.topo.devices[x.s.deviceId]) l.splice(l.indexOf(x), 1);
    const k = n === undefined ? l.length - 1 : l.findIndex((x) => x.no === n);
    if (k < 0) return n === undefined ? '% No current connection' : `% ${n} is not an open connection`;
    const [x] = l.splice(k, 1);
    this.remote = x.s;
    this.remoteNo = x.no;
    return `[Resuming connection ${x.no} to ${x.ip} ... ]`;
  }
  disconnect(n?: number): string {
    const l = this.suspended;
    const k = n === undefined ? l.length - 1 : l.findIndex((x) => x.no === n);
    if (k < 0) return n === undefined ? '% No current connection' : `% ${n} is not an open connection`;
    const [x] = l.splice(k, 1);
    x.s.closed = true;
    return `Closing connection to ${x.ip}`;
  }
  /** all sessions this terminal has opened, the active one last */
  connections(): { no: number; s: Session; active: boolean }[] {
    return [...this.suspended.map((x) => ({ no: x.no, s: x.s, active: false })), ...(this.remote ? [{ no: this.remoteNo, s: this.remote, active: true }] : [])].sort((a, b) => a.no - b.no);
  }
}

/** reload: everybody who is connected to the device loses the session */
export function startAgain(topo: Topology, d: Device, how: 'reload' | 'power-on' = 'reload') {
  for (const s of vtyList(topo, d.id)) s.closed = true;
  bootDevice(topo, d, how);
}

/** commands that run until Ctrl+C do their next step */
export function runJobs(topo: Topology) {
  const now = netTime(topo);
  for (const s of sessionsOf(topo)) {
    if (!s.job || s.job.next > now) continue;
    s.late.push(s.job.step());
    s.job.next = now + s.job.every;
    if (s.late.length > 1000) s.late.splice(0, 500);
  }
}

/** when the next running command (ping -t) goes on */
export const nextJob = (topo: Topology): number | undefined => {
  const all = sessionsOf(topo).flatMap((s) => (s.job ? [s.job.next] : []));
  return all.length ? Math.min(...all) : undefined;
};

/** "exec-timeout" on a line: sessions in which nobody has typed for so long are closed. Only a configured value counts, not the 10 minutes of IOS. */
export function idleSessions(topo: Topology): boolean {
  let hit = false;
  for (const s of sessionsOf(topo)) {
    if (s.isPc || !s.d?.ios || !s.ready || s.booting || s.mode === 'rom' || s.needLogin) continue;
    const t = lineOf(s.d.ios, s.vty ? 'vty' : 'con', s.vtyNo).execTimeout;
    const sec = t ? t.split(' ').reduce((n, x, k) => n + Number(x) * (k ? 1 : 60), 0) : 0;
    // while a Telnet or SSH session is open, the line behind it is in use
    if (!sec || s.remote || netTime(topo) - s.used < sec * 1000) continue;
    if (s.vty) s.closed = true;
    else if (s.mode === 'user' && !s.pending.length && s.left) continue;
    else s.timeOut();
    hit = true;
  }
  return hit;
}
export { forget };
