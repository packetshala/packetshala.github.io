// A terminal session attached to one device (console, or a VTY session
// opened with ssh/telnet). Handles modes, prompts, password prompts, "?" help,
// Tab completion, history and nested remote sessions.
import type { Device, Topology } from '../types';
import type { SimView } from '../flow';
import { COMMANDS, vtyCheck, type CliCtx, type Cmd, type Mode } from './ios';
import { completeLine, helpFor, matchLine } from './parser';
import { findIface, isHostType, isIosDevice, normalizeIfName, matchIfaceType } from '../devices';
import { isIp } from '../ip';
import { dnsResolve, dnsResolve6 } from '../services';
import { appRequest } from '../sim';
import { appRequest6 } from '../sim6';
import { isIp6 } from '../ip6';
import { asksUser, authenticate, lineMethods } from '../aaa';
import { pwOk } from '../md5crypt';
import { runPc } from './pc';
import { hostPrompt } from './pcos';

export interface Output {
  text: string;
  refill?: string; // text to put back into the input line (after "?")
  clear?: boolean;
}

interface Pending {
  prompt: string;
  secret: boolean;
  cb: (input: string) => string;
}

const deviceStart = new Map<string, number>();

// "login block-for": failed vty (SSH / Telnet) logins per device, and the end of quiet mode
const loginWatch = new Map<string, { fails: number[]; quietUntil?: number }>();
export function loginQuietLeft(d: Device): number {
  const w = loginWatch.get(d.id);
  const left = w?.quietUntil ? Math.ceil((w.quietUntil - Date.now()) / 1000) : 0;
  return d.ios?.loginBlock && left > 0 ? left : 0;
}
function loginFailed(d: Device) {
  const b = d.ios?.loginBlock;
  if (!b) return;
  const now = Date.now();
  const w = loginWatch.get(d.id) ?? { fails: [] };
  w.fails = [...w.fails.filter((t) => now - t <= b.within * 1000), now];
  if (w.fails.length >= b.attempts) {
    w.quietUntil = now + b.blockFor * 1000;
    w.fails = [];
  }
  loginWatch.set(d.id, w);
}

export class Session {
  topo: Topology;
  deviceId: string;
  mode: Mode = 'user';
  ifaces: string[] = [];
  lineKind: 'con' | 'vty' | 'aux' = 'con';
  vlans: number[] = [];
  pool = '';
  sub = ''; // name of the object being configured (radius server, RA guard policy ...)
  acl = '';
  ospfPid = 1;
  eigrpAsn = 0;
  history: string[] = [];
  pending: Pending[] = [];
  remote: Session | null = null;
  vty: boolean;
  closed = false;
  needLogin = false;
  lastSim: SimView | null = null;
  privilege = 1;

  constructor(topo: Topology, deviceId: string, opts: { vty?: boolean } = {}) {
    this.topo = topo;
    this.deviceId = deviceId;
    this.vty = !!opts.vty;
    if (!deviceStart.has(deviceId)) deviceStart.set(deviceId, Date.now());
  }

  get d(): Device {
    return this.topo.devices[this.deviceId];
  }

  get isPc() {
    return !!this.d && isHostType(this.d.type);
  }

  setTopology(t: Topology) {
    this.topo = t;
    if (this.remote) this.remote.setTopology(t);
  }

  uptime() {
    return Math.floor((Date.now() - (deviceStart.get(this.deviceId) || Date.now())) / 60000);
  }

  ask(prompt: string, secret: boolean, cb: (input: string) => string) {
    this.pending.push({ prompt, secret, cb });
  }

  get secretInput(): boolean {
    if (this.remote) return this.remote.secretInput;
    return !!this.pending.length && this.pending[this.pending.length - 1].secret;
  }

  /** text shown at session start (banner, login prompt) */
  start(): string {
    const d = this.d;
    if (!d) return '';
    if (this.isPc) return `${d.name} Command Prompt (PacketShala simulated host)\nType "help" for the list of commands.\n`;
    if (!isIosDevice(d)) return `${d.name} has no command line interface. Configure it in the Config tab.`;
    const out: string[] = [];
    out.push(`\n${d.name} - PacketShala IOS-style CLI (simulated, not Cisco IOS). Press ? for help.\n`);
    if (d.ios!.banner) out.push(d.ios!.banner, '');
    this.loginFlow();
    return out.join('\n');
  }

  /** ask for the login of a line: password only, or user name and password (local users or AAA) */
  private loginFlow() {
    const d = this.d;
    const kind = this.vty ? 'vty' : 'con';
    const plan = lineMethods(d, kind);
    if (!plan) return;
    const aaa = d.ios!.aaaNewModel;
    const bad = aaa ? '% Authentication failed' : asksUser(plan.methods) ? '% Login invalid' : '';
    const check = (user: string, pw: string, again: () => void) => {
      const r = authenticate(this.topo, this.d, kind, user, pw);
      if (r.ok) {
        if (r.priv) this.mode = 'priv';
        return '';
      }
      again();
      const why = r.hints.length ? `\n! PacketShala hint: ${r.hints.join('; ')}` : '';
      return `${bad}${why}`.trim();
    };
    if (!asksUser(plan.methods)) {
      const line = kind === 'vty' ? d.ios!.lineVty : d.ios!.lineCon;
      if (!aaa && !line.password) return;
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
    if (this.pending.length) return this.pending[this.pending.length - 1].prompt.split('\n').pop()!;
    const d = this.d;
    if (!d) return '> ';
    if (this.isPc) return hostPrompt(d);
    const n = d.name;
    const map: Record<Mode, string> = {
      user: '>',
      priv: '#',
      config: '(config)#',
      if: '(config-if)#',
      subif: '(config-subif)#',
      ifrange: '(config-if-range)#',
      line: '(config-line)#',
      router: '(config-router)#',
      router6: '(config-rtr)#',
      eigrp: '(config-router)#',
      rip: '(config-router)#',
      vlan: '(config-vlan)#',
      dhcp: '(dhcp-config)#',
      stdacl: '(config-std-nacl)#',
      extacl: '(config-ext-nacl)#',
      radius: '(config-radius-server)#',
      tacacs: '(config-server-tacacs)#',
      aaagroup: d.ios?.aaa?.groups.find((g) => g.name === this.sub)?.kind === 'tacacs+' ? '(config-sg-tacacs+)#' : '(config-sg-radius)#',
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
    };
    return n + map[this.mode];
  }

  /** prompt text including any lines printed before it (e.g. "User Access Verification") */
  promptPreamble(): string {
    if (this.remote) return this.remote.promptPreamble();
    if (!this.pending.length) return '';
    const p = this.pending[this.pending.length - 1].prompt.split('\n');
    return p.slice(0, -1).join('\n');
  }

  setMode(m: Mode) {
    this.mode = m;
    if (m === 'priv' || m === 'user' || m === 'config') this.ifaces = [];
  }

  commandsForMode(mode: Mode): Cmd[] {
    const t = this.d.type;
    return COMMANDS.filter((c) => c.modes.includes(mode) && (!c.devs || c.devs.includes(t)));
  }

  input(raw: string): Output {
    if (this.remote) {
      const r = this.remote.input(raw);
      if (this.remote.closed) {
        const host = this.remote.d?.name;
        this.remote = null;
        return { text: `${r.text ? r.text + '\n' : ''}\n[Connection to ${host} closed by foreign host]` };
      }
      return r;
    }
    const d = this.d;
    if (!d) return { text: '% Device no longer exists' };
    if (this.pending.length) {
      const p = this.pending.pop()!;
      const before = this.pending.length;
      const out = p.cb(raw);
      // callbacks may push more pending prompts; keep order (latest asked is answered first)
      return { text: out };
    }
    if (this.isPc) {
      const line = raw.trim();
      if (line) this.history.push(line);
      const out: string[] = [];
      const r = runPc(this, line, out);
      return { text: out.join('\n'), clear: r === 'clear' };
    }
    if (!isIosDevice(d)) return { text: '' };
    if (this.needLogin) {
      this.needLogin = false;
      return { text: this.start() };
    }
    // help
    const qi = raw.indexOf('?');
    if (qi >= 0) {
      const before = raw.slice(0, qi);
      const cmds = this.commandsForMode(this.mode);
      let help = helpFor(cmds, before);
      if (help.startsWith('% Unrecognized') && this.mode !== 'config' && !['user', 'priv'].includes(this.mode)) help = helpFor(this.commandsForMode('config'), before);
      return { text: help, refill: before };
    }
    const line = raw.trim();
    if (!line) return { text: '' };
    this.history.push(line);
    const out: string[] = [];
    this.execute(line, out);
    return { text: out.join('\n') };
  }

  complete(raw: string): string | null {
    if (this.remote) return this.remote.complete(raw);
    if (this.isPc || !isIosDevice(this.d)) return null;
    return completeLine(this.commandsForMode(this.mode), raw) || (!['user', 'priv', 'config'].includes(this.mode) ? completeLine(this.commandsForMode('config'), raw) : null);
  }

  execute(line: string, out: string[]) {
    // output modifiers:  | include X   | exclude X   | begin X   | section X
    let filter: ((s: string) => string) | null = null;
    const pipe = line.match(/^(.*?)\s+\|\s+(include|exclude|begin|section|i|e|b|s)\s+(.+)$/i);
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
    const local: string[] = [];
    let cmds = this.commandsForMode(this.mode);
    let m = matchLine(cmds, line);
    if (m.kind !== 'ok' && !['user', 'priv', 'config'].includes(this.mode)) {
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
      if ((this.mode === 'user' || this.mode === 'priv') && m.pos === 0 && !line.includes(' ')) {
        if (this.d.ios!.domainLookup) {
          local.push(`Translating "${line}"...domain server (255.255.255.255)`, '% Unknown command or computer name, or unable to find computer address');
          local.push('! PacketShala tip: "no ip domain-lookup" stops IOS from treating typos as host names.');
        } else local.push('% Unknown command or computer name, or unable to find computer address');
      } else local.push(`${' '.repeat(this.prompt().length + m.pos)}^`, "% Invalid input detected at '^' marker.");
    } else if (m.kind === 'incomplete') local.push('% Incomplete command.');
    else if (m.kind === 'ambiguous') local.push(`% Ambiguous command:  "${line}"`);
    const text = local.join('\n');
    out.push(filter ? filter(text) : text);
  }

  runAsPriv(line: string, out: string[]) {
    const saved = { mode: this.mode, ifaces: this.ifaces };
    this.mode = 'priv';
    this.execute(line, out);
    if (this.mode === 'priv' || this.mode === 'user') {
      this.mode = saved.mode;
      this.ifaces = saved.ifaces;
    }
  }

  doEnable() {
    const ios = this.d.ios!;
    const secret = ios.enableSecret ?? ios.enablePassword;
    if (!secret) {
      if (this.vty) {
        throw new NoPw();
      }
      this.setMode('priv');
      return;
    }
    let tries = 0;
    const ask = () =>
      this.ask('Password: ', true, (pw) => {
        if (pwOk(secret, pw)) {
          this.setMode('priv');
          return '';
        }
        if (++tries >= 3) return '% Bad secrets';
        ask();
        return '';
      });
    ask();
  }

  doExitExec() {
    if (this.vty) {
      this.closed = true;
      return;
    }
    this.setMode('user');
    if (lineMethods(this.d, 'con')) this.needLogin = true;
  }

  afterReload() {
    this.setMode('user');
    if (lineMethods(this.d, 'con')) this.needLogin = true;
  }

  enterLine(kind: 'con' | 'vty' | 'aux') {
    this.lineKind = kind;
    this.setMode('line');
  }

  enterInterface(name: string) {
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
      } else if (/^Null0$/.test(n)) {
        return out('% PacketShala: Null0 needs no configuration - use it as the exit interface of a static route ("ip route 10.0.0.0 255.0.0.0 Null0")');
      } else if (/^Vlan\d+$/.test(n) && sw) {
        const v = Number(n.slice(4));
        if (v < 1 || v > 4094) return out('% Invalid VLAN number');
        i = { name: n, kind: 'vlan', vlanId: v, bandwidth: 1000000, mac: d.interfaces[0].mac, shutdown: false };
      } else if (/^Port-channel\d+$/.test(n) && sw) {
        i = { name: n, kind: 'portchannel', bandwidth: 2000000, mac: d.interfaces[0].mac, shutdown: false, switchport: true, swMode: 'dynamic auto', accessVlan: 1, nativeVlan: 1, allowedVlans: 'all' };
      } else if (/\.\d+$/.test(n) && (d.type === 'router' || d.type === 'firewall')) {
        const parent = findIface(d, n.replace(/\.\d+$/, ''));
        if (!parent || parent.kind !== 'eth') return out('% Invalid interface type and number');
        i = { name: n, kind: 'subif', parent: parent.name, bandwidth: parent.bandwidth, mac: parent.mac, shutdown: false };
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

  /** open an SSH / Telnet session to another device */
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
  openVty(host: string, proto: 'ssh' | 'telnet', user?: string) {
    let ip = host;
    if (!isIp(host) && !isIp6(host)) {
      const r = dnsResolve(this.topo, this.deviceId, host);
      const six = r.ok ? undefined : dnsResolve6(this.topo, this.deviceId, host);
      if (!r.ok && !six) throw new CliError(`% Unknown host ${host} (${r.reason})`);
      ip = r.ip ?? six!;
    }
    const chk = vtyCheck(this.topo, this.deviceId, ip, proto);
    if (!chk.ok) throw new CliError(chk.msg!);
    const t = chk.target!;
    const line = t.ios!.lineVty;
    const aaa = t.ios!.aaaNewModel;
    const login = (u: string, pw: string) => authenticate(this.topo, t, 'vty', u, pw);
    const why = (r: { hints: string[] }) => (r.hints.length ? `\n! PacketShala hint: ${r.hints.join('; ')}` : '');
    const quiet = loginQuietLeft(t);
    if (quiet) throw new CliError(`Trying ${ip} ...\n% Connection refused by remote host\n! PacketShala: ${t.name} is in quiet mode ("login block-for") for ${quiet} more seconds after too many failed logins`);
    const fail = () => loginFailed(t);
    const open = (priv: boolean) => {
      const rs = new Session(this.topo, t.id, { vty: true });
      rs.mode = priv ? 'priv' : 'user';
      this.remote = rs;
      return t.ios!.banner ? `${t.ios!.banner}\n` : '';
    };
    if (proto === 'ssh') {
      if (!user) throw new CliError('% Use: ssh -l <username> <address>');
      if (line.login !== 'local' && !aaa) throw new CliError(`% Authentication failed - ${t.name} has no local login configured for SSH\n! PacketShala hint: on ${t.name} use "line vty 0 4" + "login local" and create "username ... secret ..."`);
      let tries = 0;
      const ask = () =>
        this.ask('Password: ', true, (pw) => {
          const r = login(user, pw);
          if (r.ok) return `${open(r.priv)}${why(r).trimStart()}`;
          fail();
          if (++tries >= 3 || loginQuietLeft(t)) return `% Authentication failed.${why(r)}`;
          ask();
          return `% Authentication failed, try again.${why(r)}`;
        });
      ask();
      return;
    }
    // telnet
    const plan = lineMethods(t, 'vty');
    if (!plan) {
      open(false);
      return;
    }
    if (!asksUser(plan.methods)) {
      if (!aaa && !line.password) throw new CliError(`Trying ${ip} ...Open\n\nPassword required, but none set\n\n[Connection to ${ip} closed by foreign host]`);
      let tries = 0;
      const ask = () =>
        this.ask('Password: ', true, (pw) => {
          if (login('', pw).ok) return open(false);
          fail();
          if (++tries >= 3 || loginQuietLeft(t)) return '% Bad passwords\n\n[Connection to ' + ip + ' closed by foreign host]';
          ask();
          return '';
        });
      this.ask(`Trying ${ip} ...Open\n\nUser Access Verification\n\nPassword: `, true, (pw) => {
        if (login('', pw).ok) return open(false);
        fail();
        tries++;
        if (loginQuietLeft(t)) return '% Bad passwords\n\n[Connection to ' + ip + ' closed by foreign host]';
        ask();
        return '';
      });
      return;
    }
    this.ask(`Trying ${ip} ...Open\n\nUser Access Verification\n\nUsername: `, false, (u) => {
      this.ask('Password: ', true, (pw) => {
        const r = login(u, pw);
        if (r.ok) return `${open(r.priv)}${why(r).trimStart()}`;
        fail();
        return `${aaa ? '% Authentication failed' : '% Login invalid'}${why(r)}\n\n[Connection to ${ip} closed by foreign host]`;
      });
      return '';
    });
  }
}

export class CliError extends Error {}
class NoPw extends CliError {
  constructor() {
    super('% No password set');
  }
}
