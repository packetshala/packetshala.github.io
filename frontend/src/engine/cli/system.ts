// Commands about the device itself: exec mode, lines, clock, messages (logging and debug),
// services, users and privilege levels, CLI views, sessions, start and software images.
import type { Device, LineCfg, LogCfg } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { isModified, restoreStartup, saveStartup } from './ios';
import { askAll, plain7, storeLine } from './ccna2';
import { duplexWarning } from '../events';
import { flashText } from './files';
import { loginQuietLeft, startAgain, vtyList, type Session } from './session';
import { editLine, lineOf, vtyMax } from './lines';
import { configDialog } from './setup';
import { runningConfig } from './runconfig';
import * as S from './show';
import * as T from './show2';
import { levelNo, logMessage, message, SEVERITY } from '../console';
import { regText } from '../boot';
import { familyOf, flashOf } from '../images';
import { clockOf, fmtDate, monthNo, netTime, setClock, showClock, zoneOf } from '../time';
import { findIface, hostOf, isSwitchType } from '../devices';
import { isType5 } from '../md5crypt';
import { ntpSync } from '../services';

const EXEC = 'user,priv';
const SW = 'switch,l3switch';
const str = (a: Args, k: string) => a[k] as string;
const has = (a: Args, w: string) => !!a.kw?.has(w);
const ios = (c: CliCtx) => c.d.ios!;
const bump = (c: CliCtx) => c.topo.rev++;
const INVALID = "% Invalid input detected at '^' marker.";

/** "security passwords min-length": shorter passwords are refused */
export function pwTooShort(c: CliCtx, pw: string): boolean {
  const min = ios(c).minPasswordLength;
  if (!min || pw.length >= min) return false;
  c.out.push(`% Password too short - must be at least ${min} characters. Password configuration failed`);
  return true;
}

export function registerSystem(cmd: Reg) {
  registerExec(cmd);
  registerStart(cmd);
  registerSessions(cmd);
  registerClock(cmd);
  registerLogging(cmd);
  registerLines(cmd);
  registerUsers(cmd);
  registerMisc(cmd);
}

// ---------------------------------------------------------------------------
// exec mode
// ---------------------------------------------------------------------------
function registerExec(cmd: Reg) {
  cmd(EXEC, 'enable', (c) => c.s.doEnable());
  cmd(EXEC, 'enable <num:l:0-15>', (c, a) => c.s.doEnable(Number(a.l)));
  cmd(EXEC, 'enable view [<word:n>]', (c, a) => c.s.doEnableView(a.n as string | undefined));
  cmd(EXEC, 'disable', (c) => {
    c.s.view = '';
    c.s.setMode('user');
  });
  cmd(EXEC, 'disable <num:l:0-15>', (c, a) => {
    if (Number(a.l) >= c.s.lvl) return void c.out.push('% New privilege level must be less than current privilege level');
    c.s.level = Number(a.l);
    if (c.s.lvl < 2) c.s.setMode('user');
  });
  cmd(EXEC, '{exit|logout|quit}', (c) => {
    c.s.doExitExec();
    if (c.s.vty) return;
    c.s.ready = false;
    c.out.push(c.s.leaveText());
  });
  cmd('priv', 'configure terminal', (c) => enterConfig(c));
  cmd('priv', 'configure', (c) => {
    askAll(c.s, [{ k: 'x', q: 'Configuring from terminal, memory, or network [terminal]? ', def: 'terminal' }], (x) => {
      if (/^m/i.test(x.x)) {
        restoreStartup(c.s.topo, c.s.d, true);
        return '';
      }
      const out: string[] = [];
      enterConfig({ ...c, d: c.s.d, topo: c.s.topo, out });
      return out.join('\n');
    });
  });
  cmd('priv', 'configure memory', (c) => restoreStartup(c.topo, c.d, true));
  cmd(EXEC, 'help', (c) => c.out.push(HELP));
  cmd('config', 'help', (c) => c.out.push(HELP));

  // ---- terminal
  cmd(EXEC, 'terminal length <num:n:0-512>', (c, a) => void (c.s.termLen = Number(a.n)));
  cmd(EXEC, 'terminal no length', (c) => void (c.s.termLen = 24));
  cmd(EXEC, 'terminal width <num:n:0-512>', (c, a) => void (c.s.termWidth = Number(a.n)));
  cmd(EXEC, 'terminal no width', (c) => void (c.s.termWidth = 80));
  cmd(EXEC, 'terminal monitor', (c) => {
    if (!c.s.vty) return void c.out.push('% Console already monitors');
    c.s.monitor = true;
  });
  cmd(EXEC, '{terminal} no monitor', (c) => void (c.s.monitor = false));
  cmd(EXEC, 'terminal history [size] [<num:n:0-256>]', (c, a) => void (c.s.histSize = a.n === undefined ? 20 : Number(a.n)));
  cmd(EXEC, 'terminal no history [size]', (c, a) => void (c.s.histSize = has(a, 'size') ? 20 : 0));
  cmd(EXEC, 'terminal escape-character <word:x>', (c, a) => c.out.push(`"${str(a, 'x')}" is the escape character`, '! PacketShala: a connection is still left with Ctrl+Shift+6 and then x'));
  cmd(EXEC, 'show terminal', (c) => c.out.push(T.showTerminal(c.s)));
  cmd(EXEC, 'show history', (c) => c.out.push(c.s.histSize ? c.s.history.slice(-c.s.histSize).map((h) => '  ' + h).join('\n') : ''));
  cmd(EXEC, 'show aliases [exec]', (c) => c.out.push(T.showAliases(c.d)));
  cmd(EXEC, 'show banner {motd|login|exec}:k', (c, a) => c.out.push((str(a, 'k') === 'motd' ? ios(c).banner : str(a, 'k') === 'login' ? ios(c).bannerLogin : ios(c).bannerExec) ?? ''));
}

function enterConfig(c: CliCtx) {
  c.out.push('Enter configuration commands, one per line.  End with CNTL/Z.');
  c.s.setMode('config');
}

const HELP = `Help may be requested at any point in a command by entering
a question mark '?'.  If nothing matches, the help list will
be empty and you must backup until entering a '?' shows the
available options.
Two styles of help are provided:
1. Full help is available when you are ready to enter a
   command argument (e.g. 'show ?') and describes each possible
   argument.
2. Partial help is provided when an abbreviated argument is entered
   and you want to know what arguments match the input
   (e.g. 'show pr?'.)
`;

// ---------------------------------------------------------------------------
// saving, erasing, starting
// ---------------------------------------------------------------------------
const no = (x: string) => /^n/i.test(x.trim());

function save(c: CliCtx) {
  saveStartup(c.d);
  T.autoArchive(c.topo, c.d);
  c.out.push('Building configuration...', '[OK]');
}

export function reload(c: { s: Session; d: Device }) {
  const go = () => {
    c.s.ask('Proceed with reload? [confirm]', false, (x) => {
      if (no(x)) return '';
      if (c.s.vty) logMessage(c.s.topo, c.s.d, `%SYS-5-RELOAD: Reload requested by ${c.s.user || 'vty' + c.s.vtyNo} on vty${c.s.vtyNo} (${c.s.from}). Reload Reason: Reload Command.`);
      startAgain(c.s.topo, c.s.d);
      return c.s.vty ? '' : `\n%SYS-5-RELOAD: Reload requested by console. Reload Reason: Reload Command.\n`;
    });
    return '';
  };
  if (!isModified(c.d)) return void go();
  c.s.ask('System configuration has been modified. Save? [yes/no]: ', false, (x) => {
    const y = /^y/i.test(x.trim());
    if (!y && !no(x)) {
      reload({ s: c.s, d: c.s.d });
      return "% Please answer 'yes' or 'no'.";
    }
    if (y) saveStartup(c.s.d);
    go();
    return y ? 'Building configuration...\n[OK]' : '';
  });
}

function registerStart(cmd: Reg) {
  cmd('priv', 'write', save);
  cmd('priv', 'write memory', save);
  cmd('priv', 'write terminal', (c) => c.out.push(runningConfig(c.d)));
  const eraseNv = (c: CliCtx) =>
    c.s.ask('Erasing the nvram filesystem will remove all configuration files! Continue? [confirm]', false, (x) => {
      if (no(x)) return '';
      c.s.d.startup = null;
      logMessage(c.s.topo, c.s.d, '%SYS-7-NV_BLOCK_INIT: Initialized the geometry of nvram');
      return '[OK]\nErase of nvram: complete';
    });
  cmd('priv', '{erase} startup-config', eraseNv);
  cmd('priv', 'erase nvram:', eraseNv);
  cmd('priv', 'write erase', eraseNv);
  cmd('priv', '{erase|format}:w flash:', (c, a) => {
    c.s.ask(`${str(a, 'w') === 'erase' ? 'Erasing' : 'Formatting'} the flash filesystem will remove all files! Continue? [confirm]`, false, (x) => {
      if (no(x)) return '';
      flashOf(c.s.d);
      c.s.d.flash = [];
      return `Erasing device... ${'e'.repeat(40)} ...erased\nErase of flash: complete\n! PacketShala: the software image is gone too. Copy a new one before you reload, or the device stops in ${isSwitchType(c.s.d.type) ? 'the boot loader' : 'ROMMON'}.`;
    });
  });

  cmd('priv', 'reload', (c) => reload(c));
  cmd('priv', 'reload in <word:t> [<rest:r>]', (c, a) => {
    const m = /^(?:(\d+):)?(\d+)$/.exec(str(a, 't'));
    if (!m) return void c.out.push(INVALID);
    const min = Number(m[1] ?? 0) * 60 + Number(m[2]);
    const plan = () => c.s.ask(`Reload scheduled in ${min} minute${min === 1 ? '' : 's'} by ${c.s.vty ? 'vty' + c.s.vtyNo : 'console'}\nReload reason: ${a.r ?? 'Reload Command'}\nProceed with reload? [confirm]`, false, (x) => {
      if (no(x)) return '';
      c.s.d.runtime.reloadAt = netTime(c.s.topo) + min * 60000;
      return c.s.topo.live ? '' : '! PacketShala: the time of this network stands still';
    });
    if (!isModified(c.d)) return void plan();
    c.s.ask('System configuration has been modified. Save? [yes/no]: ', false, (x) => {
      const y = /^y/i.test(x.trim());
      if (y) saveStartup(c.s.d);
      plan();
      return y ? 'Building configuration...\n[OK]' : '';
    });
  });
  cmd('priv', 'reload cancel', (c) => {
    if (c.d.runtime.reloadAt === undefined) return void c.out.push('%No reload is scheduled.');
    delete c.d.runtime.reloadAt;
    c.out.push('\n\n***\n*** --- SHUTDOWN ABORTED ---\n***');
  });
  cmd(EXEC, 'show reload', (c) => {
    const t = c.d.runtime.reloadAt;
    if (t === undefined) return void c.out.push('No reload is scheduled.');
    const left = Math.max(0, Math.round((t - netTime(c.topo)) / 1000));
    c.out.push(`Reload scheduled in ${Math.floor(left / 60)} minutes and ${left % 60} seconds by console`, 'Reload reason: Reload Command');
  });
  cmd('priv', 'setup', (c) => void configDialog(c.s));

  // ---- register and images
  cmd('config', 'config-register <word:r>', (c, a) => {
    const r = str(a, 'r');
    if (!/^0x[0-9a-f]{1,4}$/i.test(r)) return void c.out.push(INVALID, '! PacketShala hint: write the value like 0x2102 (normal) or 0x2142 (ignore the startup-config)');
    c.d.confReg = parseInt(r, 16);
  }, { devs: 'router,firewall' });
  cmd('config', 'no config-register [<word:r>]', (c) => void delete c.d.confReg, { devs: 'router,firewall' });
  const boots = (c: CliCtx) => (ios(c).bootSystem = ios(c).bootSystem ?? []);
  cmd('config', 'boot system <rest:f>', (c, a) => {
    const w = str(a, 'f').trim();
    const m = /^flash(?:0)?:?\/?\s*(\S+)?$/i.exec(w);
    if (!m && /^(tftp|ftp|rcp)\b/i.test(w)) return void c.out.push('% PacketShala: a start over the network is not simulated. Copy the image to flash: first.');
    if (!m && /\s/.test(w)) return void c.out.push(INVALID);
    const file = m ? m[1] : w;
    const l = isSwitchType(c.d.type) ? (ios(c).bootSystem = []) : boots(c); // a switch keeps one path
    const line = `flash:${file ? file : ''}`;
    if (!l.includes(line)) l.push(line);
    const f = file ? flashOf(c.d).find((x) => x.name === file) : undefined;
    if (file && !f) c.out.push(`! PacketShala hint: there is no file ${file} on flash: yet`);
    else if (f && f.family !== familyOf(c.d).id) c.out.push(`! PacketShala hint: ${file} is not an image for this hardware`);
  });
  cmd('config', 'no boot system', (c) => void delete ios(c).bootSystem);
  cmd('config', 'no boot system <rest:f>', (c, a) => {
    const n = str(a, 'f').replace(/^flash(?:0)?:?\/?\s*/i, '');
    ios(c).bootSystem = boots(c).filter((x) => x !== `flash:${n}`);
    if (!ios(c).bootSystem!.length) delete ios(c).bootSystem;
  });
  cmd(EXEC, 'show boot', (c) => {
    const l = ios(c).bootSystem ?? [];
    if (isSwitchType(c.d.type)) c.out.push(`BOOT path-list      : ${l.join(';')}`, 'Config file         : flash:/config.text', 'Private Config file : flash:/private-config.text', 'Enable Break        : no', 'Manual Boot         : no', 'HELPER path-list    : ', 'Auto upgrade        : yes');
    else c.out.push(`BOOT variable = ${l.map((x) => `${x},12`).join(';')}`, 'CONFIG_FILE variable = ', 'BOOTLDR variable =', `Configuration register is ${regText(c.d.regNow ?? 0x2102)}${(c.d.confReg ?? 0x2102) !== (c.d.regNow ?? 0x2102) ? ` (will be ${regText(c.d.confReg ?? 0x2102)} at next reload)` : ''}`);
  });
  cmd(EXEC, 'show version', (c) => c.out.push(T.showVersion(c.topo, c.d)));
  cmd(EXEC, 'show flash: [all]', (c) => c.out.push(flashText(c.d)));
  cmd('priv', 'verify [/md5] <word:f> [<word:h>]', (c, a) => c.out.push(T.verify(c.d, str(a, 'f'), a.h as string | undefined)));
  cmd('config', 'secure {boot-image|boot-config}:w', (c, a) => {
    const s = (ios(c).secure = ios(c).secure ?? {});
    if (str(a, 'w') === 'boot-image') {
      s.image = true;
      logMessage(c.topo, c.d, '%IOS_RESILIENCE-5-IMAGE_RESIL_ACTIVE: Successfully secured running image');
    } else {
      s.config = true;
      c.d.secured = { name: hostOf(c.d), ios: JSON.parse(JSON.stringify(c.d.ios)), ifaces: JSON.parse(JSON.stringify(c.d.interfaces)) };
      logMessage(c.topo, c.d, `%IOS_RESILIENCE-5-CONFIG_RESIL_ACTIVE: Successfully secured config archive [flash0:.runcfg-19930301-${fmtDate(clockOf(c.topo, c.d)).slice(0, 8).replace(/:/g, '')}.ar]`);
    }
  }, { devs: 'router' });
  cmd('config', 'secure boot-config restore <word:f>', (c, a) => {
    if (!c.d.secured) return void c.out.push('% There is no secured configuration');
    const n = str(a, 'f').replace(/^flash:\/?/i, '');
    flashOf(c.d).push({ name: n, content: runningConfig(c.d, c.d.secured.ios, c.d.secured.ifaces, c.d.secured.name) });
    c.out.push(`ios resilience:configuration successfully restored as flash:${n}`);
  }, { devs: 'router' });
  cmd('config', 'no secure {boot-image|boot-config}:w', (c, a) => {
    if (c.s.vty) return void c.out.push('% The resilient configuration can only be removed from the console');
    delete ios(c).secure?.[str(a, 'w') === 'boot-image' ? 'image' : 'config'];
    if (str(a, 'w') === 'boot-config') delete c.d.secured;
  }, { devs: 'router' });
  cmd(EXEC, 'show secure [bootset]', (c) => c.out.push(T.showSecure(c.topo, c.d)), { devs: 'router' });
}

// ---------------------------------------------------------------------------
// sessions
// ---------------------------------------------------------------------------
function registerSessions(cmd: Reg) {
  const say = (c: CliCtx, t: string) => void (t && c.out.push(t));
  const free = (c: CliCtx) => {
    // a second connection: the first one stays open in the background
    if (c.s.remote) c.s.suspend();
  };
  for (const v of ['', '-v {1|2} ']) {
    cmd(EXEC, `ssh ${v}-l <word:user> <word:host>`, (c, a) => (free(c), say(c, c.s.openVty(str(a, 'host'), 'ssh', str(a, 'user')))));
    if (v) cmd(EXEC, `ssh -l <word:user> ${v}<word:host>`, (c, a) => (free(c), say(c, c.s.openVty(str(a, 'host'), 'ssh', str(a, 'user')))));
  }
  cmd(EXEC, 'telnet <word:host> [<num:port:1-65535>]', (c, a) => {
    if (a.port === undefined || Number(a.port) === 23) return void (free(c), say(c, c.s.openVty(str(a, 'host'), 'telnet')));
    c.out.push(c.s.telnetPort(str(a, 'host'), Number(a.port), 'ios'));
  });
  cmd(EXEC, 'telnet <word:host> /source-interface <if:if>', (c, a) => (free(c), say(c, c.s.openVty(str(a, 'host'), 'telnet'))));
  cmd(EXEC, 'telnet', (c) => askAll(c.s, [{ k: 'h', q: 'Host: ', bad: (v) => (v ? null : '%Unknown host') }], (x) => c.s.openVty(x.h, 'telnet')));
  cmd(EXEC, 'connect [<word:host>]', (c, a) => {
    if (a.host) return void (free(c), say(c, c.s.openVty(str(a, 'host'), 'telnet')));
    askAll(c.s, [{ k: 'h', q: 'Host: ', bad: (v) => (v ? null : '%Unknown host') }], (x) => c.s.openVty(x.h, 'telnet'));
  });
  cmd(EXEC, 'resume [<num:n:1-16>]', (c, a) => c.out.push(c.s.resume(a.n === undefined ? undefined : Number(a.n))));
  cmd(EXEC, 'resume <word:h>', (c, a) => {
    const x = c.s.suspended.find((y) => y.ip === str(a, 'h') || y.host.toLowerCase() === str(a, 'h').toLowerCase());
    c.out.push(x ? c.s.resume(x.no) : `% "${str(a, 'h')}" is not an open connection`);
  });
  cmd(EXEC, 'disconnect [<num:n:1-16>]', (c, a) => {
    const l = c.s.suspended;
    const n = a.n === undefined ? l.at(-1)?.no : Number(a.n);
    const x = l.find((y) => y.no === n);
    if (!x) return void c.out.push(c.s.disconnect(n));
    c.s.ask(`Closing connection to ${x.ip} [confirm]`, false, (v) => {
      if (!no(v)) c.s.disconnect(n);
      return '';
    });
  });
  cmd(EXEC, 'show sessions', (c) => c.out.push(T.showSessions(c.s, c.topo)));
  cmd(EXEC, 'where', (c) => c.out.push(T.showSessions(c.s, c.topo)));
  cmd(EXEC, 'show users [all]', (c) => c.out.push(T.showUsers(c.s, c.topo)));
  cmd(EXEC, 'show tcp [brief] [all]', (c, a) => c.out.push(T.showTcp(c.s, c.topo, has(a, 'brief'))));
  cmd(EXEC, 'show ssh', (c) => c.out.push(T.showSshSessions(c.topo, c.d)));
  cmd(EXEC, 'show line', (c) => c.out.push(T.showLine(c.s, c.topo)));
  cmd(EXEC, 'show line {console|aux|vty}:k <num:n:0-15>', (c, a) => c.out.push(T.showLineDetail(c.s, c.topo, str(a, 'k') === 'console' ? 'con' : (str(a, 'k') as 'vty'), Number(a.n))));
  cmd(EXEC, 'show line <num:n:0-999>', (c, a) => {
    const n = Number(a.n);
    c.out.push(n === 0 ? T.showLineDetail(c.s, c.topo, 'con', 0) : n === 1 && !isSwitchType(c.d.type) ? T.showLineDetail(c.s, c.topo, 'aux', 0) : T.showLineDetail(c.s, c.topo, 'vty', Math.max(0, n - T.firstVty(c.d))));
  });
  const clear = (c: CliCtx, vty: number) => {
    const x = vtyList(c.topo, c.d.id).find((s) => s.vtyNo === vty);
    if (x === c.s) return void c.out.push('% Not allowed to clear current line');
    c.s.ask('[confirm]', false, (v) => {
      if (no(v)) return '';
      if (x) x.closed = true;
      return ' [OK]';
    });
  };
  cmd('priv', 'clear line vty <num:n:0-15>', (c, a) => clear(c, Number(a.n)));
  cmd('priv', 'clear line {console|aux|tty} <num:n:0-90>', (c) => void c.s.ask('[confirm]', false, () => ' [OK]'));
  cmd('priv', 'clear line <num:n:0-999>', (c, a) => clear(c, Number(a.n) - T.firstVty(c.d)));
  cmd('priv', 'send {*}', (c) => sendTo(c, undefined));
  cmd('priv', 'send <num:n:0-300>', (c, a) => sendTo(c, Number(a.n)));
}
function sendTo(c: CliCtx, n: number | undefined) {
  c.s.ask('Enter message, end with CTRL/Z; abort with CTRL/C:\n', false, (text) => {
    const t = `\n***\n***\n*** Message from ${c.s.vty ? 'vty' + c.s.vtyNo : 'tty0'} to ${n === undefined ? 'all ttys' : 'tty' + n}:\n***\n${text}\n`;
    c.s.ask('Send message? [confirm]', false, (v) => {
      if (!no(v)) message(c.s.d, t, n === undefined ? 'all' : n === 0 ? 'con' : n - T.firstVty(c.s.d));
      return '';
    });
    return '';
  });
}

// ---------------------------------------------------------------------------
// clock
// ---------------------------------------------------------------------------
function parseTime(c: CliCtx, text: string): number | null {
  const w = text.trim().split(/\s+/);
  const t = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(w[0] ?? '');
  const [x, y, z] = w.slice(1);
  const day = Number(/^\d+$/.test(x ?? '') ? x : y);
  const mon = monthNo((/^\d+$/.test(x ?? '') ? y : x) ?? '');
  const year = Number(z);
  if (!t || Number(t[1]) > 23 || Number(t[2]) > 59 || Number(t[3] ?? 0) > 59 || !(day >= 1 && day <= 31) || mon < 0 || !(year >= 1993 && year <= 2035)) {
    c.out.push(w.length < 4 ? '% Incomplete command.' : INVALID, '! PacketShala: clock set 14:30:00 5 June 2026');
    return null;
  }
  const local = Date.UTC(year, mon, day, Number(t[1]), Number(t[2]), Number(t[3] ?? 0));
  return local - zoneOf(c.d, local).off * 60000;
}

function registerClock(cmd: Reg) {
  cmd('priv', 'clock set <rest:t>', (c, a) => {
    const t = parseTime(c, str(a, 't'));
    if (t === null) return;
    const old = showClock(c.topo, c.d);
    setClock(c.topo, c.d, t, 'set');
    c.topo.rev++; // time ranges
    if (!c.s.quiet) logMessage(c.topo, c.d, `%SYS-6-CLOCKUPDATE: System clock has been updated from ${old.replace(/^\*/, '')} to ${showClock(c.topo, c.d)}, configured from ${c.s.vty ? `vty${c.s.vtyNo} (${c.s.from})` : 'console by console'}.`);
  });
  cmd(EXEC, 'show clock', (c) => {
    ntpSync(c.topo, c.d);
    c.out.push(showClock(c.topo, c.d));
  });
  cmd(EXEC, 'show clock detail', (c) => {
    ntpSync(c.topo, c.d);
    const src = c.d.runtime.clock?.src;
    const o = ios(c);
    c.out.push(showClock(c.topo, c.d), src === 'ntp' ? 'Time source is NTP' : src === 'set' ? 'Time source is user configuration' : src === 'calendar' ? 'Time source is hardware calendar' : 'No time source');
    if (o.summer?.rule || o.summer?.from) c.out.push(`Summer time ${o.summer.name} is configured`);
  });
  const cal = (c: CliCtx) => c.d.runtime.cal;
  cmd('priv', 'calendar set <rest:t>', (c, a) => {
    const t = parseTime(c, str(a, 't'));
    if (t !== null) c.d.runtime.cal = { v: t, at: netTime(c.topo) };
  }, { devs: 'router,firewall' });
  cmd('priv', 'clock update-calendar', (c) => void (c.d.runtime.cal = { v: clockOf(c.topo, c.d), at: netTime(c.topo) }), { devs: 'router,firewall' });
  cmd('priv', 'clock read-calendar', (c) => {
    const k = cal(c);
    if (k) setClock(c.topo, c.d, k.v + netTime(c.topo) - k.at, 'calendar');
  }, { devs: 'router,firewall' });
  cmd(EXEC, 'show calendar', (c) => {
    const k = cal(c);
    const utc = k ? k.v + netTime(c.topo) - k.at : clockOf(c.topo, c.d);
    c.out.push(fmtDate(utc, zoneOf(c.d, utc), false));
  }, { devs: 'router,firewall' });

  cmd('config', 'clock timezone <word:z> <word:h> [<num:m:0-59>]', (c, a) => {
    const h = Number(str(a, 'h'));
    if (!/^[+-]?\d{1,2}$/.test(str(a, 'h')) || h < -23 || h > 23) return void c.out.push(INVALID, '! PacketShala: clock timezone IST 5 30');
    ios(c).zone = { name: str(a, 'z'), h: /^-0/.test(str(a, 'h')) ? -0 : h, m: Number(a.m ?? 0) };
    if (!c.s.quiet) logMessage(c.topo, c.d, `%SYS-6-CLOCKUPDATE: System clock has been updated from ${fmtDate(clockOf(c.topo, c.d))} to ${showClock(c.topo, c.d).replace(/^\*/, '')}, configured from console by console.`);
  });
  cmd('config', 'no clock timezone', (c) => void delete ios(c).zone);
  cmd('config', 'clock summer-time <word:z> recurring', (c, a) => void (ios(c).summer = { name: str(a, 'z') }));
  cmd('config', 'clock summer-time <word:z> recurring <rest:x>', (c, a) => {
    const w = str(a, 'x').trim().split(/\s+/);
    const day = (s: string) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].findIndex((d) => s.toLowerCase().startsWith(d));
    const time = (s: string) => /^(\d{1,2}):(\d{2})$/.exec(s);
    const bad = () => void c.out.push(INVALID, '! PacketShala: clock summer-time CEST recurring last Sun Mar 2:00 last Sun Oct 3:00');
    if (w.length < 8) return void c.out.push('% Incomplete command.');
    const part = (k: number): string[] | null => {
      const t = time(w[k + 3]);
      if (!/^([1-4]|first|last)$/i.test(w[k]) || day(w[k + 1]) < 0 || monthNo(w[k + 2]) < 0 || !t) return null;
      return [w[k].toLowerCase(), String(day(w[k + 1])), String(monthNo(w[k + 2])), t[1], t[2]];
    };
    const [p, q] = [part(0), part(4)];
    if (!p || !q) return bad();
    ios(c).summer = { name: str(a, 'z'), rule: [...p, ...q], ...(w[8] ? { min: Number(w[8]) } : {}) };
  });
  cmd('config', 'clock summer-time <word:z> date <rest:x>', (c, a) => {
    const w = str(a, 'x').trim().split(/\s+/);
    const at = (k: number): number => {
      const [d, m] = /^\d/.test(w[k]) ? [Number(w[k]), monthNo(w[k + 1] ?? '')] : [Number(w[k + 1]), monthNo(w[k] ?? '')];
      const t = /^(\d{1,2}):(\d{2})$/.exec(w[k + 3] ?? '');
      return m < 0 || !t || !d ? NaN : Date.UTC(Number(w[k + 2]), m, d, Number(t[1]), Number(t[2]));
    };
    const [p, q] = [at(0), at(4)];
    if (Number.isNaN(p) || Number.isNaN(q)) return void c.out.push(INVALID, '! PacketShala: clock summer-time CEST date 29 Mar 2026 2:00 25 Oct 2026 3:00');
    ios(c).summer = { name: str(a, 'z'), from: p, to: q };
  });
  cmd('config', 'no clock summer-time', (c) => void delete ios(c).summer);

  // ---- NTP
  const ntp = (c: CliCtx) => (ios(c).ntp = ios(c).ntp ?? {});
  const server = (c: CliCtx, a: Args, key?: number, prefer?: boolean) => {
    const o = ios(c);
    const ip = str(a, 'ip');
    if (!o.ntpServers.includes(ip)) o.ntpServers.push(ip);
    if (key !== undefined) ntp(c).serverKeys = { ...ntp(c).serverKeys, [ip]: key };
    if (prefer) {
      ntp(c).prefer = ip;
      o.ntpServers = [ip, ...o.ntpServers.filter((x) => x !== ip)];
    }
    if (!c.s.quiet) ntpSync(c.topo, c.d);
  };
  for (const w of ['server', 'peer']) {
    cmd('config', `ntp ${w} <ip:ip> [prefer]`, (c, a) => server(c, a, undefined, has(a, 'prefer')));
    cmd('config', `ntp ${w} <ip:ip> key <num:k:0-4294967295> [prefer]`, (c, a) => server(c, a, Number(a.k), has(a, 'prefer')));
    cmd('config', `no ntp ${w} <ip:ip>`, (c, a) => {
      ios(c).ntpServers = ios(c).ntpServers.filter((x) => x !== str(a, 'ip'));
      if (ntp(c).serverKeys) delete ntp(c).serverKeys![str(a, 'ip')];
    });
    cmd('config', `no ntp ${w} <ip:ip> key <num:k:0-4294967295>`, (c, a) => {
      ios(c).ntpServers = ios(c).ntpServers.filter((x) => x !== str(a, 'ip'));
      if (ntp(c).serverKeys) delete ntp(c).serverKeys![str(a, 'ip')];
    });
  }
  cmd('config', 'ntp master [<num:s:1-15>]', (c, a) => void (ntp(c).master = Number(a.s ?? 8)));
  cmd('config', 'no ntp master [<num:s:1-15>]', (c) => void delete ntp(c).master);
  cmd('config', 'ntp authenticate', (c) => void (ntp(c).auth = true));
  cmd('config', 'no ntp authenticate', (c) => void delete ntp(c).auth);
  cmd('config', 'ntp authentication-key <num:k:1-4294967295> md5 <word:v>', (c, a) => void (ntp(c).keys = [...(ntp(c).keys ?? []).filter((x) => x.id !== Number(a.k)), { id: Number(a.k), key: str(a, 'v') }]));
  cmd('config', 'ntp authentication-key <num:k:1-4294967295> md5 <word:v> <num:e:0-4294967295>', (c, a) => void (ntp(c).keys = [...(ntp(c).keys ?? []).filter((x) => x.id !== Number(a.k)), { id: Number(a.k), key: str(a, 'e') === '7' ? plain7(str(a, 'v')) : str(a, 'v') }]));
  cmd('config', 'no ntp authentication-key <num:k:1-4294967295> [<rest:x>]', (c, a) => void (ntp(c).keys = (ntp(c).keys ?? []).filter((x) => x.id !== Number(a.k))));
  cmd('config', 'ntp trusted-key <num:k:1-4294967295>', (c, a) => void (ntp(c).trusted = [...new Set([...(ntp(c).trusted ?? []), Number(a.k)])]));
  cmd('config', 'no ntp trusted-key <num:k:1-4294967295>', (c, a) => void (ntp(c).trusted = (ntp(c).trusted ?? []).filter((x) => x !== Number(a.k))));
  cmd('config', 'ntp update-calendar', (c) => void (ntp(c).calendar = true));
  cmd('config', 'no ntp update-calendar', (c) => void delete ntp(c).calendar);
  cmd('config', 'ntp source <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    ntp(c).source = i.name;
  });
  cmd('config', 'no ntp source', (c) => void delete ntp(c).source);
  cmd('config', 'no ntp', (c) => {
    ios(c).ntpServers = [];
    delete ios(c).ntp;
  });
  cmd(EXEC, 'show ntp status', (c) => c.out.push(T.showNtp(c.topo, c.d, false)));
  cmd(EXEC, 'show ntp associations [detail]', (c) => c.out.push(T.showNtp(c.topo, c.d, true)));
}

// ---------------------------------------------------------------------------
// logging and debug
// ---------------------------------------------------------------------------
export const DEBUGS: [string, string][] = [
  ['ip icmp', 'ICMP packet debugging is on'],
  ['ip packet', 'IP packet debugging is on'],
  ['ip nat', 'IP NAT debugging is on'],
  ['ip rip', 'RIP protocol debugging is on'],
  ['ip rip events', 'RIP event debugging is on'],
  ['ip ospf events', 'OSPF events debugging is on'],
  ['ip ospf adj', 'OSPF adjacency events debugging is on'],
  ['ip ospf hello', 'OSPF hello events debugging is on'],
  ['ip routing', 'IP routing debugging is on'],
  ['ip dhcp server events', 'DHCP server event debugging is on'],
  ['ip dhcp server packet', 'DHCP server packet debugging is on'],
  ['ip bgp', 'BGP debugging is on for address family: IPv4 Unicast'],
  ['ip inspect events', 'INSPECT special events debugging is on'],
  ['ip inspect protocol icmp', 'INSPECT ICMP Inspection debugging is on'],
  ['ip inspect protocol tcp', 'INSPECT TCP Inspection debugging is on'],
  ['ip inspect protocol udp', 'INSPECT UDP Inspection debugging is on'],
  ['ip inspect protocol http', 'INSPECT HTTP Inspection debugging is on'],
  ['ip inspect detailed', 'INSPECT Detailed Debug messages debugging is on'],
  ['ip inspect timers', 'INSPECT Timer events debugging is on'],
  ['ip inspect object-creation', 'INSPECT Object Creations debugging is on'],
  ['ip inspect object-deletion', 'INSPECT Object Deletions debugging is on'],
  ['ip inspect function-trace', 'INSPECT Function Trace debugging is on'],
  ['eigrp packets', '    (UPDATE, REQUEST, QUERY, REPLY, HELLO, ACK, STUB, SIAQUERY, SIAREPLY)\nEIGRP Packet debugging is on'],
  ['eigrp fsm', 'EIGRP FSM Events/Actions debugging is on'],
  ['standby', 'HSRP debugging is on'],
  ['ppp authentication', 'PPP authentication debugging is on'],
  ['ppp negotiation', 'PPP protocol negotiation debugging is on'],
  ['ppp packet', 'PPP packet display debugging is on'],
  ['arp', 'ARP packet debugging is on'],
  ['ntp packets', 'NTP packets debugging is on'],
  ['aaa authentication', 'AAA Authentication debugging is on'],
  ['crypto isakmp', 'Crypto ISAKMP debugging is on'],
  ['crypto ipsec', 'Crypto IPSEC debugging is on'],
  ['frame-relay lmi', 'Frame Relay LMI debugging is on\nDisplaying all Frame Relay LMI data'],
  ['ephone register', 'EPHONE registration debugging is enabled'],
  ['custom-queue', 'Custom output queueing debugging is on'],
  ['spanning-tree events', 'Spanning Tree event debugging is on'],
  ['sw-vlan packets', 'vlan packet info debugging is on'],
  ['sw-vlan vtp events', 'vtp events debugging is on'],
  ['tunnel', 'Tunnel Interface debugging is on'],
  ['ipv6 icmp', 'ICMP packet debugging is on'],
  ['ipv6 nd', 'ICMP Neighbor Discovery events debugging is on'],
  ['ip policy', 'Policy routing debugging is on'],
  ['snmp packets', 'SNMP packet debugging is on'],
  ['ip sla trace', 'IPSLA-INFRA_TRACE: debugging for all operations'],
  ['ipv6 nat', 'IPv6 NAT-PT debugging is on'],
  ['ipv6 rip', 'RIP Routing Protocol debugging is on'],
  ['ipv6 ospf hello', 'OSPFv3 hello events debugging is on'],
  ['ipv6 ospf adj', 'OSPFv3 adjacency events debugging is on'],
  ['ipv6 ospf events', 'OSPFv3 events debugging is on'],
];
/** kinds that exist only on a switch or only on a router */
const ONLY: Record<string, string> = { 'spanning-tree events': SW, 'sw-vlan packets': SW, 'sw-vlan vtp events': SW };

function registerLogging(cmd: Reg) {
  const log = (c: CliCtx): LogCfg => (ios(c).log = ios(c).log ?? {});
  const LV = '<word:l>';
  const level = (c: CliCtx, a: Args): number | undefined => {
    const n = levelNo(str(a, 'l'));
    if (n === undefined) c.out.push(INVALID, `! PacketShala: levels are ${SEVERITY.map((s, k) => `${k} ${s}`).join(', ')}`);
    return n;
  };
  cmd('config', 'logging on', (c) => void delete log(c).off);
  cmd('config', 'no logging on', (c) => void (log(c).off = true));
  for (const [w, k] of [['console', 'console'], ['monitor', 'monitor'], ['trap', 'trap']] as const) {
    cmd('config', `logging ${w}`, (c) => void delete log(c)[k]);
    cmd('config', `logging ${w} ${LV}`, (c, a) => {
      const n = level(c, a);
      if (n !== undefined) log(c)[k] = n;
    });
    cmd('config', `no logging ${w}`, (c) => void (log(c)[k] = false));
    cmd('config', `no logging ${w} ${LV}`, (c) => void delete log(c)[k]);
  }
  cmd('config', 'logging buffered', (c) => void delete log(c).buffer);
  cmd('config', 'logging buffered <num:n:4096-2147483647>', (c, a) => {
    delete log(c).buffer;
    log(c).size = Number(a.n);
  });
  cmd('config', 'logging buffered <num:n:4096-2147483647> <word:l>', (c, a) => {
    const n = level(c, a);
    if (n === undefined) return;
    Object.assign(log(c), { size: Number(a.n), buffer: n });
  });
  cmd('config', `logging buffered ${LV}`, (c, a) => {
    const n = level(c, a);
    if (n !== undefined) log(c).buffer = n;
  });
  cmd('config', 'no logging buffered', (c) => void (log(c).buffer = false));
  const host = (c: CliCtx, a: Args) => {
    const o = ios(c);
    if (o.loggingHosts.includes(str(a, 'ip'))) return;
    o.loggingHosts.push(str(a, 'ip'));
    if (!c.s.quiet) logMessage(c.topo, c.d, `%SYS-6-LOGGINGHOST_STARTSTOP: Logging to host ${str(a, 'ip')} port 514 started - CLI initiated`);
  };
  const off = (c: CliCtx, a: Args) => void (ios(c).loggingHosts = ios(c).loggingHosts.filter((x) => x !== str(a, 'ip')));
  cmd('config', 'logging host <ip:ip>', host);
  cmd('config', 'logging <ip:ip>', host);
  cmd('config', 'logging host <ip:ip> transport udp port <num:p:1-65535>', host, { approx: true });
  cmd('config', 'no logging host <ip:ip>', off);
  cmd('config', 'no logging <ip:ip>', off);
  cmd('config', 'logging facility <word:f>', (c, a) => void (log(c).facility = str(a, 'f')));
  cmd('config', 'no logging facility', (c) => void delete log(c).facility);
  cmd('config', 'logging source-interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    log(c).source = i.name;
  });
  cmd('config', 'no logging source-interface [<if:if>]', (c) => void delete log(c).source);
  cmd('config', 'logging userinfo', (c) => void (log(c).userinfo = true));
  cmd('config', 'no logging userinfo', (c) => void delete log(c).userinfo);
  const stamps = (c: CliCtx, a: Args, on: boolean, x?: string) => storeLine(c, `${on ? '' : 'no '}service timestamps ${str(a, 'k')} ${x ?? 'uptime'}`, true, `${on ? '' : 'no '}service timestamps ${str(a, 'k')}`);
  const drop = (c: CliCtx, a: Args) => void (ios(c).extraLines = ios(c).extraLines.filter((l) => !new RegExp(`^(no )?service timestamps ${str(a, 'k')}\\b`).test(l)));
  cmd('config', 'service timestamps', (c) => {
    for (const k of ['debug', 'log']) {
      drop(c, { k });
      stamps(c, { k }, true, 'uptime');
    }
  });
  cmd('config', 'service timestamps {log|debug}:k', (c, a) => (drop(c, a), stamps(c, a, true)));
  cmd('config', 'service timestamps {log|debug}:k {uptime|datetime}:w [<rest:x>]', (c, a) => (drop(c, a), stamps(c, a, true, `${str(a, 'w')}${a.x ? ' ' + str(a, 'x') : ''}`)));
  cmd('config', 'no service timestamps {log|debug}:k', (c, a) => (drop(c, a), stamps(c, a, false)));
  cmd('config', 'no service timestamps {log|debug}:k {uptime|datetime}:w [<rest:x>]', (c, a) => (drop(c, a), stamps(c, a, false, `${str(a, 'w')}${a.x ? ' ' + str(a, 'x') : ''}`)));
  cmd('config', 'no service timestamps', (c) => {
    for (const k of ['debug', 'log']) {
      drop(c, { k });
      stamps(c, { k }, false, 'datetime msec');
    }
  });
  cmd('config', 'service sequence-numbers', (c) => storeLine(c, 'service sequence-numbers'));
  cmd('config', 'no service sequence-numbers', (c) => storeLine(c, 'service sequence-numbers', false));
  cmd(EXEC, 'show logging', (c) => {
    // a switch repeats the duplex message every minute as long as the mismatch is there
    const cdp = c.d.interfaces.map((i) => duplexWarning(c.topo, c.d, i)).filter((x): x is string => !!x && !c.d.runtime.log.some((l) => l.includes(x)));
    c.out.push(T.showLogging(c.d, c.d.runtime.log, cdp));
  });
  cmd('priv', 'clear logging', (c) => void c.s.ask('Clear logging buffer [confirm]', false, (v) => (no(v) ? '' : ((c.s.d.runtime.log = []), ''))));

  // ---- debug
  const set = (c: CliCtx, what: string, on: boolean, text: string) => {
    const l = (c.d.runtime.dbg ?? []).filter((x) => x !== what);
    if (on) l.push(what);
    c.d.runtime.dbg = l.length ? l : undefined;
    c.out.push(on ? text : text.replace(/ is (on|enabled)\b.*$/s, (_, w) => (w === 'on' ? ' is off' : ' is disabled')));
  };
  for (const [what, text] of DEBUGS) {
    const o = ONLY[what] ? { devs: ONLY[what] } : {};
    cmd('priv', `debug ${what}`, (c) => set(c, what, true, text), o);
    cmd('priv', `no debug ${what}`, (c) => set(c, what, false, text), o);
    cmd('priv', `undebug ${what}`, (c) => set(c, what, false, text), o);
  }
  cmd('priv', 'debug ip packet detail', (c) => {
    set(c, 'ip packet detail', true, 'IP packet debugging is on (detailed)');
    c.d.runtime.dbg = [...new Set([...(c.d.runtime.dbg ?? []), 'ip packet'])];
  });
  cmd('priv', 'debug ip packet <num:n:1-2699> [detail]', (c, a) => {
    set(c, 'ip packet', true, `IP packet debugging is on for access list ${a.n}`);
    c.d.runtime.dbg = [...(c.d.runtime.dbg ?? []).filter((x) => !x.startsWith('ip packet acl ')), `ip packet acl ${a.n}`, ...(has(a, 'detail') ? ['ip packet detail'] : [])];
  });
  cmd('priv', 'debug all', (c) => {
    c.s.ask('This may severely impact network performance. Continue? (yes/[no]): ', false, (v) => {
      if (!/^y/i.test(v.trim())) return '';
      c.s.d.runtime.dbg = DEBUGS.map(([w]) => w).filter((w) => !ONLY[w] || isSwitchType(c.s.d.type));
      return '\nAll possible debugging has been turned on';
    });
  });
  const none = (c: CliCtx) => {
    delete c.d.runtime.dbg;
    c.out.push('All possible debugging has been turned off');
  };
  cmd(EXEC, 'undebug all', none);
  cmd(EXEC, 'no debug all', none);
  cmd(EXEC, 'show debugging', (c) => c.out.push(T.showDebugging(c.d, DEBUGS)));
}

// ---------------------------------------------------------------------------
// lines
// ---------------------------------------------------------------------------
function registerLines(cmd: Reg) {
  const enter = (c: CliCtx, kind: 'con' | 'vty' | 'aux', a = 0, b = a) => {
    if (kind === 'vty') {
      if (b < a) return void c.out.push('% Bad line number - the second number must be higher');
      if (b > vtyMax(c.d)) ios(c).vtyMax = b; // more lines are created
    }
    c.s.lineKind = kind;
    c.s.lineRange = [a, b];
    c.s.setMode('line');
  };
  cmd('config', 'line console <num:n:0-0>', (c) => enter(c, 'con'));
  cmd('config', 'line vty <num:a:0-15>', (c, a) => enter(c, 'vty', Number(a.a)));
  cmd('config', 'line vty <num:a:0-15> <num:b:0-15>', (c, a) => enter(c, 'vty', Number(a.a), Number(a.b)));
  cmd('config', 'line aux <num:n:0-0>', (c) => enter(c, 'aux'), { devs: 'router,firewall' });
  cmd('config', 'line aux <num:n:0-0>', (c) => c.out.push('! PacketShala: a switch has no AUX port; the line is ignored.'), { devs: SW });
  const abs = (c: CliCtx, a: Args) => {
    const x = Number(a.a);
    const y = a.b === undefined ? x : Number(a.b);
    const v = T.firstVty(c.d);
    if (x === 0) return enter(c, 'con');
    if (x >= v) return enter(c, 'vty', Math.min(15, x - v), Math.min(15, y - v));
    if (x === 1) return enter(c, 'aux');
    c.out.push(`% Bad line number - this device has no TTY lines ${x}-${y}`);
  };
  cmd('config', 'line <num:a:0-499>', abs);
  cmd('config', 'line <num:a:0-499> <num:b:1-499>', abs);
  cmd('config', 'line tty <num:a:2-90> [<num:b:2-90>]', (c) => c.out.push('% Bad line number - TTY lines need an asynchronous module'), { devs: 'router,firewall' });
  cmd('config', 'no line vty <num:a:5-15> [<num:b:5-15>]', (c, a) => {
    if (isSwitchType(c.d.type)) return void c.out.push("% Can't delete last 16 VTY lines");
    ios(c).vtyMax = Math.max(4, Number(a.a) - 1);
  });

  const line = (c: CliCtx) => lineOf(ios(c), c.s.lineKind, c.s.lineRange[0]);
  const ln = (pattern: string, f: (l: LineCfg, a: Args, c: CliCtx) => void, o: { approx?: boolean } = {}) => cmd('line', pattern, (c, a) => editLine(ios(c), c.s.lineKind, c.s.lineRange, (l) => f(l, a, c)), o);

  cmd('line', 'password <word:pw>', (c, a) => {
    if (!pwTooShort(c, str(a, 'pw'))) editLine(ios(c), c.s.lineKind, c.s.lineRange, (l) => void (l.password = str(a, 'pw')));
  });
  ln('password 7 <word:pw>', (l, a) => void (l.password = plain7(str(a, 'pw'))));
  ln('password 0 <word:pw>', (l, a) => void (l.password = str(a, 'pw')));
  ln('no password', (l) => void delete l.password);
  cmd('line', 'login', (c) => {
    editLine(ios(c), c.s.lineKind, c.s.lineRange, (l) => void (l.login = 'login'));
    if (!line(c).password) c.out.push(`% Login disabled on line ${T.absLine(c.d, c.s.lineKind, c.s.lineRange[0])}, until 'password' is set`);
  });
  cmd('line', 'login local', (c) => {
    editLine(ios(c), c.s.lineKind, c.s.lineRange, (l) => void (l.login = 'local'));
    if (ios(c).aaaNewModel) c.out.push('% PacketShala: "aaa new-model" is on, so this line uses AAA method lists ("login authentication <list>"); real IOS does not accept "login local" now.');
  });
  ln('no login [local]', (l) => void (l.login = 'none'));
  ln('transport input {ssh|telnet|all|none}:t', (l, a) => void (l.transport = str(a, 't') as 'ssh'));
  ln('transport input {ssh|telnet} {ssh|telnet}', (l) => void (l.transport = 'all'));
  ln('no transport input', (l) => void (l.transport = 'none'));
  ln('transport output {ssh|telnet|all|none}:t', (l, a) => void (l.transportOut = str(a, 't') as 'ssh'));
  ln('transport output {ssh|telnet} {ssh|telnet}', (l) => void (l.transportOut = 'all'));
  ln('no transport output', (l) => void (l.transportOut = 'none'));
  ln('transport preferred {none|ssh|telnet}:t', (l, a) => more(l, 'transport preferred', str(a, 't')));
  ln('exec-timeout <num:m:0-35791> [<num:s:0-2147483>]', (l, a) => void (l.execTimeout = `${a.m} ${a.s ?? 0}`));
  ln('no exec-timeout', (l) => void (l.execTimeout = '0 0'));
  ln('session-timeout <num:m:0-35791>', (l, a) => more(l, 'session-timeout', String(a.m)), { approx: true });
  ln('absolute-timeout <num:m:0-10000>', (l, a) => more(l, 'absolute-timeout', String(a.m)), { approx: true });
  ln('access-class <word:acl> in', (l, a) => void (l.accessClass = str(a, 'acl')));
  ln('access-class <word:acl> out', (l, a) => void (l.accessClassOut = str(a, 'acl')));
  ln('no access-class [<word:acl>] {in|out}:d', (l, a) => void delete l[str(a, 'd') === 'in' ? 'accessClass' : 'accessClassOut']);
  ln('ipv6 access-class <word:acl> in', (l, a) => void (l.accessClass6 = str(a, 'acl')));
  ln('no ipv6 access-class [<word:acl>] in', (l) => void delete l.accessClass6);
  ln('logging synchronous', (l) => void (l.sync = true));
  ln('logging synchronous <rest:x>', (l) => void (l.sync = true));
  ln('no logging synchronous', (l) => void delete l.sync);
  ln('privilege level <num:l:0-15>', (l, a) => void (l.privilege = Number(a.l)));
  ln('no privilege level', (l) => void delete l.privilege);
  ln('history', (l) => void delete l.history);
  ln('history size <num:n:0-256>', (l, a) => void (l.history = Number(a.n)));
  ln('no history', (l) => void (l.history = 0));
  ln('no history size', (l) => void delete l.history);
  ln('session-limit <num:n:0-4294967295>', (l, a) => void (l.sessionLimit = Number(a.n)));
  ln('no session-limit', (l) => void delete l.sessionLimit);
  ln('exec', (l) => void delete l.noExec);
  ln('no exec', (l) => void (l.noExec = true));
  ln('motd-banner', (l) => void delete l.noMotd);
  ln('no motd-banner', (l) => void (l.noMotd = true));
  ln('length <num:n:0-512>', (l, a) => more(l, 'length', String(a.n)));
  ln('width <num:n:0-512>', (l, a) => more(l, 'width', String(a.n)));
  ln('location <rest:t>', (l, a) => more(l, 'location', str(a, 't')));
  ln('no {length|width|location|session-timeout|absolute-timeout|escape-character}:k', (l, a) => more(l, str(a, 'k')));
  ln('escape-character <word:x>', (l, a) => more(l, 'escape-character', str(a, 'x')), { approx: true });
  // settings of the serial port: a terminal program must use the same ones
  const port = (l: LineCfg) => (l.port = l.port ?? {});
  ln('speed <num:n:0-4294967295>', (l, a) => void (port(l).speed = Number(a.n)));
  ln('databits {5|6|7|8}:n', (l, a) => void (port(l).data = Number(str(a, 'n'))));
  ln('parity {even|mark|none|odd|space}:p', (l, a) => void (port(l).parity = str(a, 'p')));
  ln('stopbits {1|1.5|2}:n', (l, a) => void (port(l).stop = str(a, 'n')));
  ln('flowcontrol {none|hardware|software}:f', (l, a) => void (port(l).flow = str(a, 'f')));
  const K = { speed: 'speed', databits: 'data', parity: 'parity', stopbits: 'stop', flowcontrol: 'flow' } as const;
  for (const p of ['no', 'default']) {
    ln(`${p} {speed|databits|parity|stopbits|flowcontrol}:k`, (l, a) => {
      if (l.port) delete l.port[K[str(a, 'k') as 'speed']];
      if (l.port && !Object.keys(l.port).length) delete l.port;
    });
  }
  ln('default history size', (l) => void delete l.history);
}
/** a line setting that is only shown again */
function more(l: LineCfg, word: string, value?: string) {
  l.extra = (l.extra ?? []).filter((x) => !x.startsWith(word + ' '));
  if (value !== undefined) l.extra.push(`${word} ${value}`);
  if (!l.extra.length) delete l.extra;
}

// ---------------------------------------------------------------------------
// passwords, privilege levels, views
// ---------------------------------------------------------------------------
function registerUsers(cmd: Reg) {
  const setSecret = (c: CliCtx, lvl: number, pw: string, kind: 'secret' | 'password') => {
    if (lvl === 15) ios(c)[kind === 'secret' ? 'enableSecret' : 'enablePassword'] = pw;
    else {
      const all = (ios(c).enableLevels = ios(c).enableLevels ?? {});
      all[lvl] = { ...all[lvl], [kind]: pw };
    }
  };
  const lv = (a: Args) => Number(a.l ?? 15);
  for (const p of ['', 'level <num:l:1-15> ']) {
    cmd('config', `enable secret ${p}<word:pw>`, (c, a) => {
      if (pwTooShort(c, str(a, 'pw'))) return;
      setSecret(c, lv(a), str(a, 'pw'), 'secret');
      if (lv(a) === 15 && ios(c).enablePassword === str(a, 'pw')) c.out.push('The enable secret you have chosen is the same as your enable password.', 'This is not recommended.  Re-enter the enable secret.');
    });
    cmd('config', `enable secret ${p}0 <word:pw>`, (c, a) => setSecret(c, lv(a), str(a, 'pw'), 'secret'));
    cmd('config', `enable secret ${p}5 <word:h>`, (c, a) => {
      if (!isType5(str(a, 'h'))) return void c.out.push('ERROR: The secret you entered is not a valid encrypted secret.', 'To enter an UNENCRYPTED secret, do not specify type 5 encryption.');
      setSecret(c, lv(a), str(a, 'h'), 'secret');
    });
    cmd('config', `enable password ${p}<word:pw>`, (c, a) => {
      if (pwTooShort(c, str(a, 'pw'))) return;
      setSecret(c, lv(a), str(a, 'pw'), 'password');
      if (lv(a) === 15 && ios(c).enableSecret === str(a, 'pw')) c.out.push('The enable password you have chosen is the same as your enable secret.', 'This is not recommended.  Re-enter the enable password.');
    });
    cmd('config', `enable password ${p}0 <word:pw>`, (c, a) => setSecret(c, lv(a), str(a, 'pw'), 'password'));
    cmd('config', `enable password ${p}7 <word:pw>`, (c, a) => setSecret(c, lv(a), plain7(str(a, 'pw')), 'password'));
  }
  cmd('config', 'no enable {secret|password}:k [level] [<num:l:1-15>]', (c, a) => {
    const k = str(a, 'k') as 'secret';
    if (a.l === undefined || Number(a.l) === 15) delete ios(c)[k === 'secret' ? 'enableSecret' : 'enablePassword'];
    else if (ios(c).enableLevels?.[Number(a.l)]) {
      delete ios(c).enableLevels![Number(a.l)][k];
      if (!Object.keys(ios(c).enableLevels![Number(a.l)]).length) delete ios(c).enableLevels![Number(a.l)];
    }
  });
  cmd('config', 'username <word:u>', (c, a) => {
    if (!ios(c).users.some((u) => u.name === str(a, 'u'))) ios(c).users.push({ name: str(a, 'u'), privilege: 1 });
    bump(c);
  });
  cmd('config', 'username <word:u> nopassword', (c, a) => {
    const u = ios(c).users.find((x) => x.name === str(a, 'u'));
    if (u) delete u.password;
    else ios(c).users.push({ name: str(a, 'u'), privilege: 1 });
    bump(c);
  });
  cmd('config', 'username <word:u> privilege <num:p:0-15>', (c, a) => {
    const u = ios(c).users.find((x) => x.name === str(a, 'u'));
    if (u) u.privilege = Number(a.p);
    else ios(c).users.push({ name: str(a, 'u'), privilege: Number(a.p) });
    bump(c);
  });

  const M = '{configure|exec|interface|line|router}:m';
  const rules = (c: CliCtx) => (ios(c).privRules = ios(c).privRules ?? []);
  const del = (c: CliCtx, mode: string, text?: string) => {
    ios(c).privRules = rules(c).filter((r) => !(r.mode === mode && (text === undefined || r.cmd === text.toLowerCase())));
    if (!ios(c).privRules!.length) delete ios(c).privRules;
  };
  const add = (c: CliCtx, a: Args) => {
    const text = str(a, 'cmd').trim().replace(/\s+/g, ' ').toLowerCase();
    del(c, str(a, 'm'), text);
    rules(c).push({ mode: str(a, 'm'), level: Number(a.l), cmd: text, ...(has(a, 'all') ? { all: true } : {}) });
  };
  cmd('config', `privilege ${M} level <num:l:0-15> <rest:cmd>`, add);
  cmd('config', `privilege ${M} all level <num:l:0-15> <rest:cmd>`, add);
  cmd('config', `privilege ${M} reset <rest:cmd>`, (c, a) => del(c, str(a, 'm'), str(a, 'cmd').trim()));
  cmd('config', `no privilege ${M} level <num:l:0-15> <rest:cmd>`, (c, a) => del(c, str(a, 'm'), str(a, 'cmd').trim()));
  cmd('config', `no privilege ${M} all level <num:l:0-15> <rest:cmd>`, (c, a) => del(c, str(a, 'm'), str(a, 'cmd').trim()));
  cmd(EXEC, 'show privilege', (c) => c.out.push(`Current privilege level is ${c.s.lvl}`));

  // ---- views
  const views = (c: CliCtx) => (ios(c).views = ios(c).views ?? []);
  const view = (c: CliCtx) => views(c).find((v) => v.name === c.s.sub)!;
  cmd('config', 'parser view <word:n> [superview]', (c, a) => {
    if (!ios(c).aaaNewModel) return void c.out.push('% Error: AAA must be configured.', '! PacketShala hint: enter "aaa new-model" first');
    if (c.s.view || c.s.lvl < 15) return void c.out.push('% You must be in the root view to configure a view ("enable view")');
    if (!views(c).some((v) => v.name === str(a, 'n'))) {
      if (views(c).length >= 15) return void c.out.push('% Maximum number of CLI views reached');
      views(c).push({ name: str(a, 'n'), cmds: [], ...(has(a, 'superview') ? { superview: true } : {}) });
      if (!c.s.quiet) logMessage(c.topo, c.d, `%PARSER-6-VIEW_CREATED: view '${str(a, 'n')}' successfully created.`);
    }
    c.s.sub = str(a, 'n');
    c.s.setMode('view');
  }, { devs: 'router,l3switch,switch' });
  cmd('config', 'no parser view <word:n>', (c, a) => {
    ios(c).views = views(c).filter((v) => v.name !== str(a, 'n'));
    if (!ios(c).views!.length) delete ios(c).views;
  }, { devs: 'router,l3switch,switch' });
  cmd('view', 'secret <word:p>', (c, a) => void (view(c).secret = str(a, 'p')));
  cmd('view', 'secret 0 <word:p>', (c, a) => void (view(c).secret = str(a, 'p')));
  cmd('view', 'secret 5 <word:p>', (c, a) => {
    if (!isType5(str(a, 'p'))) return void c.out.push('ERROR: The secret you entered is not a valid encrypted secret.');
    view(c).secret = str(a, 'p');
  });
  cmd('view', '{no|default} secret', (c) => void delete view(c).secret);
  const H = '{include|include-exclusive|exclude}:h';
  const vc = (c: CliCtx, a: Args, on: boolean) => {
    const v = view(c);
    if (!v.secret && on) return void c.out.push('% Password not set for the view ' + v.name, '! PacketShala hint: enter "secret PASSWORD" first');
    const text = str(a, 'cmd').trim().replace(/\s+/g, ' ').toLowerCase();
    v.cmds = v.cmds.filter((x) => !(x.mode === str(a, 'm') && x.cmd === text));
    if (on) v.cmds.push({ mode: str(a, 'm'), how: str(a, 'h') as 'include', cmd: text, ...(has(a, 'all') ? { all: true } : {}) });
  };
  cmd('view', `commands ${M} ${H} <rest:cmd>`, (c, a) => vc(c, a, true));
  cmd('view', `commands ${M} ${H} all <rest:cmd>`, (c, a) => vc(c, a, true));
  for (const n of ['no', 'default']) {
    cmd('view', `${n} commands ${M} ${H} <rest:cmd>`, (c, a) => vc(c, a, false));
    cmd('view', `${n} commands ${M} ${H} all <rest:cmd>`, (c, a) => vc(c, a, false));
  }
  cmd('view', 'view <word:n>', (c, a) => {
    if (!views(c).some((v) => v.name === str(a, 'n'))) return void c.out.push(`% View ${str(a, 'n')} does not exist`);
    view(c).cmds.push({ mode: 'view', how: 'include', cmd: str(a, 'n') });
  });
  cmd('view', 'no view <word:n>', (c, a) => void (view(c).cmds = view(c).cmds.filter((x) => !(x.mode === 'view' && x.cmd === str(a, 'n')))));
  cmd(EXEC, 'show parser view', (c) => c.out.push(c.s.view ? `Current view is '${c.s.view}'` : c.s.lvl >= 15 && ios(c).aaaNewModel ? "Current view is 'root'" : 'No view is active ! Currently in Privilege Level Context'));
  cmd(EXEC, 'show parser view all', (c) => c.out.push('Views/SuperViews Present in System:', ...(ios(c).views ?? []).map((v) => ` ${v.name}${v.superview ? ' *' : ''}`), '', '-------(*) represent superview-------'));

  // ---- login limits
  cmd('config', 'login block-for <num:b:1-65535> attempts <num:n:1-65535> within <num:w:1-65535>', (c, a) => void (ios(c).loginBlock = { blockFor: Number(a.b), attempts: Number(a.n), within: Number(a.w) }));
  cmd('config', 'no login block-for', (c) => void delete ios(c).loginBlock);
  cmd('config', 'login delay <num:s:1-10>', (c, a) => void (ios(c).loginDelay = Number(a.s)));
  cmd('config', 'no login delay', (c) => void delete ios(c).loginDelay);
  cmd('config', 'login quiet-mode access-class <word:acl>', (c, a) => void (ios(c).quietAcl = str(a, 'acl')));
  cmd('config', 'no login quiet-mode access-class [<word:acl>]', (c) => void delete ios(c).quietAcl);
  cmd('config', 'login {on-success|on-failure}:w [{log|trap}] [every] [<num:n:1-65535>]', (c, a) => void ((ios(c).loginLog = ios(c).loginLog ?? {})[str(a, 'w') === 'on-success' ? 'ok' : 'fail'] = true));
  cmd('config', 'no login {on-success|on-failure}:w [{log|trap}]', (c, a) => {
    delete ios(c).loginLog?.[str(a, 'w') === 'on-success' ? 'ok' : 'fail'];
  });
  cmd(EXEC, 'show login', (c) => {
    const o = ios(c);
    const b = o.loginBlock;
    const acl = o.quietAcl ? `     Quiet-Mode access list ${o.quietAcl} is applied.` : '     No Quiet-Mode access list has been configured.';
    if (!b) return void c.out.push(`     ${o.loginDelay ? `A login delay of ${o.loginDelay} seconds is applied.` : 'No login delay has been applied.'}\n${acl}\n\n     Router NOT enabled to watch for login Attacks`);
    const q = loginQuietLeft(c.d);
    c.out.push(`     ${o.loginDelay ? `A login delay of ${o.loginDelay} seconds` : 'A default login delay of 1 seconds'} is applied.\n${acl}\n\n     Router enabled to watch for login Attacks.\n     If more than ${b.attempts} login failures occur in ${b.within} seconds or less,\n       logins will be disabled for ${b.blockFor} seconds.\n\n     Router presently in ${q ? `Quiet-Mode. Will remain in Quiet-Mode for ${q} seconds.` : 'Normal-Mode.'}`);
  });
}

// ---------------------------------------------------------------------------
// banners, aliases, SSH and other services
// ---------------------------------------------------------------------------
function registerMisc(cmd: Reg) {
  const KEY = { motd: 'banner', login: 'bannerLogin', exec: 'bannerExec', incoming: 'bannerExec' } as const;
  cmd('config', 'banner {motd|login|exec}:k <rest:text>', (c, a) => {
    const k = KEY[str(a, 'k') as 'motd'];
    const t = str(a, 'text');
    // in a copied configuration the delimiter is written as the two characters ^C
    const delim = t.startsWith('^C') ? '^C' : t[0];
    const done = (x: string) => void (ios({ ...c, d: c.s.d })[k] = x.replace(/^\n+|\n+$/g, ''));
    const end = t.indexOf(delim, delim.length);
    if (end > 0) return done(t.slice(delim.length, end));
    const lines = [t.slice(delim.length)];
    const next = (first: boolean) =>
      c.s.ask(first ? `Enter TEXT message.  End with the character '${delim}'.\n` : '', false, (l) => {
        const e = l.indexOf(delim);
        if (e < 0) {
          lines.push(l);
          next(false);
        } else {
          lines.push(l.slice(0, e));
          done(lines.join('\n'));
        }
        return '';
      }, true);
    next(true);
  });
  cmd('config', 'no banner {motd|login|exec}:k', (c, a) => void delete ios(c)[KEY[str(a, 'k') as 'motd']]);
  cmd('config', 'alias exec <word:n> <rest:x>', (c, a) => void ((ios(c).aliases = ios(c).aliases ?? {})[str(a, 'n').toLowerCase()] = str(a, 'x')));
  cmd('config', 'no alias exec <word:n>', (c, a) => {
    delete ios(c).aliases?.[str(a, 'n').toLowerCase()];
  });

  // ---- SSH
  cmd('config', 'ip ssh version <num:v:1-2>', (c, a) => {
    const o = ios(c);
    if (Number(a.v) === 2 && (o.rsaBits ?? 0) < 768) c.out.push('Please create RSA keys (of at least 768 bits size) to enable SSH v2.');
    o.sshVersion = Number(a.v);
    o.sshFixed = true;
  });
  cmd('config', 'no ip ssh version [<num:v:1-2>]', (c) => {
    if (ios(c).rsaBits) ios(c).sshVersion = 1;
    delete ios(c).sshFixed;
  });
  cmd('config', 'ip ssh time-out <num:t:1-120>', (c, a) => void (ios(c).sshTimeout = Number(a.t)));
  cmd('config', 'no ip ssh time-out [<num:t:1-120>]', (c) => void delete ios(c).sshTimeout);
  cmd('config', 'ip ssh authentication-retries <num:t:0-5>', (c, a) => void (ios(c).sshRetries = Number(a.t)));
  cmd('config', 'no ip ssh authentication-retries [<num:t:0-5>]', (c) => void delete ios(c).sshRetries);
  cmd('config', 'ip ssh source-interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    ios(c).sshSource = i.name;
  });
  cmd('config', 'no ip ssh source-interface', (c) => void delete ios(c).sshSource);
  cmd('config', 'ip telnet source-interface <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    ios(c).telnetSource = i.name;
  });
  cmd('config', 'no ip telnet source-interface', (c) => void delete ios(c).telnetSource);
  cmd(EXEC, 'show ip ssh', (c) => {
    const o = ios(c);
    const tail = [`Authentication timeout: ${o.sshTimeout ?? 120} secs; Authentication retries: ${o.sshRetries ?? 3}`];
    if (!o.rsaBits) c.out.push('SSH Disabled - version 1.99', '%Please create RSA keys to enable SSH (and crypto key generate rsa).', ...tail);
    else c.out.push(`SSH Enabled - version ${o.sshVersion === 2 ? '2.0' : '1.99'}`, ...tail, `Minimum expected Diffie Hellman key size : 1024 bits`, `IOS Keys in SECSH format(ssh-rsa, base64 encoded): ${o.rsaBits}-bit key present`);
  });
  cmd(EXEC, 'show crypto key mypubkey rsa', (c) => c.out.push(T.showRsa(c.topo, c.d)));

  // ---- services
  const DO_NOTHING = ['nagle', 'tcp-keepalives-in', 'tcp-keepalives-out', 'config', 'finger', 'pad', 'compress-config', 'tcp-small-servers', 'udp-small-servers', 'linenumber', 'internal', 'call-home', 'unsupported-transceiver'];
  const L = `{${DO_NOTHING.join('|')}}:w`;
  cmd('config', `service ${L}`, (c, a) => (storeLine(c, `no service ${str(a, 'w')}`, false), storeLine(c, `service ${str(a, 'w')}`)), { approx: true });
  cmd('config', `no service ${L}`, (c, a) => (storeLine(c, `service ${str(a, 'w')}`, false), storeLine(c, `no service ${str(a, 'w')}`)), { approx: true });
  cmd('config', 'service dhcp', (c) => void (delete ios(c).noDhcpService, bump(c)));
  cmd('config', 'no service dhcp', (c) => void ((ios(c).noDhcpService = true), bump(c)));
  cmd('config', 'service password-recovery', (c) => storeLine(c, 'no service password-recovery', false));
  cmd('config', 'no service password-recovery', (c) => {
    c.s.ask('WARNING:\nExecuting this command will disable password recovery mechanism.\nDo not execute this command without another plan for\npassword recovery.\n\nAre you sure you want to continue? [yes/no]: ', false, (v) => {
      if (/^y/i.test(v.trim())) storeLine({ ...c, d: c.s.d }, 'no service password-recovery');
      return '';
    });
  });

  // ---- SNMP
  const snmp = (c: CliCtx) => (ios(c).snmp = ios(c).snmp ?? {});
  const community = (c: CliCtx, a: Args) => {
    const o = ios(c);
    const fresh = !o.snmpCommunities.length;
    o.snmpCommunities = o.snmpCommunities.filter((s) => s.name !== str(a, 'n'));
    o.snmpCommunities.push({ name: str(a, 'n'), mode: ((a.m as string) ?? 'RO').toUpperCase() as 'RO', ...(a.acl ? { acl: str(a, 'acl') } : {}), ...(a.view ? { view: str(a, 'view') } : {}) });
    if (fresh && !c.s.quiet) logMessage(c.topo, c.d, `%SNMP-5-WARMSTART: SNMP agent on host ${hostOf(c.d)} is undergoing a warm start`);
  };
  cmd('config', 'snmp-server community <word:n> [{RO|RW|ro|rw}:m] [<word:acl>]', community);
  cmd('config', 'snmp-server community <word:n> view <word:view> [{RO|RW|ro|rw}:m] [<word:acl>]', community);
  cmd('config', 'snmp-server trap-source <if:if>', (c, a) => {
    const i = findIface(c.d, str(a, 'if'));
    if (!i) return void c.out.push('% Invalid interface');
    snmp(c).source = i.name;
  });
  cmd('config', 'no snmp-server trap-source [<if:if>]', (c) => void delete snmp(c).source);
  for (const l of ['snmp-server ifindex persist', 'snmp-server manager']) {
    cmd('config', l, (c) => storeLine(c, l), { approx: true });
    cmd('config', `no ${l}`, (c) => storeLine(c, l, false), { approx: true });
  }
  cmd(EXEC, 'show snmp mib ifmib ifindex', (c) => c.out.push(c.d.interfaces.map((i, n) => `${i.name}: Ifindex = ${n + 1}`).join('\n')));
  cmd(EXEC, 'show snmp engineID', (c) => c.out.push(`Local SNMP engineID: 800000090300${(c.d.interfaces[0]?.mac ?? '').replace(/\W/g, '').toUpperCase()}`, 'Remote Engine ID          IP-addr    Port'));
  cmd('config', 'no snmp-server community <word:n> [{RO|RW|ro|rw}]', (c, a) => void (ios(c).snmpCommunities = ios(c).snmpCommunities.filter((s) => s.name !== str(a, 'n'))));
  cmd('config', 'no snmp-server', (c) => {
    ios(c).snmpCommunities = [];
    delete ios(c).snmp;
  });
  cmd('config', 'snmp-server {location|contact|chassis-id}:k <rest:x>', (c, a) => void (snmp(c)[str(a, 'k') === 'chassis-id' ? 'chassis' : (str(a, 'k') as 'location')] = str(a, 'x')));
  cmd('config', 'no snmp-server {location|contact|chassis-id}:k', (c, a) => void delete snmp(c)[str(a, 'k') === 'chassis-id' ? 'chassis' : (str(a, 'k') as 'location')]);
  const host = (c: CliCtx, a: Args, version: string) => {
    const h = { ip: str(a, 'ip'), version, community: str(a, 'n'), kind: (a.kd as 'traps') ?? 'traps' };
    snmp(c).hosts = [...(snmp(c).hosts ?? []).filter((x) => !(x.ip === h.ip && x.community === h.community)), h];
  };
  for (const kd of ['', '{traps|informs}:kd ']) {
    cmd('config', `snmp-server host <ip:ip> ${kd}<word:n>`, (c, a) => host(c, a, '1'));
    cmd('config', `snmp-server host <ip:ip> ${kd}version {1|2c}:v <word:n>`, (c, a) => host(c, a, str(a, 'v')));
    cmd('config', `snmp-server host <ip:ip> ${kd}version 3 {noauth|auth|priv}:lv <word:n>`, (c, a) => host(c, a, `3 ${str(a, 'lv')}`));
  }
  cmd('config', 'no snmp-server host <ip:ip> [<rest:x>]', (c, a) => void (snmp(c).hosts = (snmp(c).hosts ?? []).filter((x) => x.ip !== str(a, 'ip'))));
  cmd('config', 'snmp-server enable traps [<rest:k>]', (c, a) => void (snmp(c).traps = [...new Set([...(snmp(c).traps ?? []), ((a.k as string) ?? '').trim()])]));
  cmd('config', 'no snmp-server enable traps [<rest:k>]', (c, a) => void (snmp(c).traps = a.k ? (snmp(c).traps ?? []).filter((x) => x !== str(a, 'k').trim()) : undefined));
  cmd('config', 'snmp-server view <word:n> <word:oid> {included|excluded}:h', (c, a) => void (snmp(c).views = [...(snmp(c).views ?? []).filter((x) => !(x.name === str(a, 'n') && x.oid === str(a, 'oid'))), { name: str(a, 'n'), oid: str(a, 'oid'), how: str(a, 'h') as 'included' }]));
  cmd('config', 'no snmp-server view <word:n> [<word:oid>]', (c, a) => void (snmp(c).views = (snmp(c).views ?? []).filter((x) => x.name !== str(a, 'n') || (a.oid && x.oid !== a.oid))));
  cmd('config', 'snmp-server group <word:n> v3 {noauth|auth|priv}:l [<rest:o>]', (c, a) => {
    const w = ((a.o as string) ?? '').split(/\s+/);
    const opt = (k: string) => (w.includes(k) ? w[w.indexOf(k) + 1] : undefined);
    snmp(c).groups = [...(snmp(c).groups ?? []).filter((x) => x.name !== str(a, 'n')), { name: str(a, 'n'), level: str(a, 'l') as 'auth', read: opt('read'), write: opt('write'), acl: opt('access') }];
  });
  cmd('config', 'no snmp-server group <word:n> [<rest:o>]', (c, a) => void (snmp(c).groups = (snmp(c).groups ?? []).filter((x) => x.name !== str(a, 'n'))));
  const user = (c: CliCtx, a: Args, x: Partial<{ auth: string; authKey: string; priv: string; privKey: string }>) => {
    if (!snmp(c).groups?.some((g) => g.name === str(a, 'g'))) c.out.push(`! PacketShala hint: there is no group "${str(a, 'g')}" yet (snmp-server group ${str(a, 'g')} v3 priv)`);
    snmp(c).users = [...(snmp(c).users ?? []).filter((y) => y.name !== str(a, 'n')), { name: str(a, 'n'), group: str(a, 'g'), ...x }];
    if (!c.s.quiet && x.auth) logMessage(c.topo, c.d, '%SNMP-6-SNMPUSER: Configuring snmpv3 USM user, persisting snmpEngineBoots. Please Wait...'.replace('-SNMPUSER', '-SNMP_USER'));
  };
  cmd('config', 'snmp-server user <word:n> <word:g> v3', (c, a) => user(c, a, {}));
  cmd('config', 'snmp-server user <word:n> <word:g> v3 auth {md5|sha}:h <word:k>', (c, a) => user(c, a, { auth: str(a, 'h'), authKey: str(a, 'k') }));
  cmd('config', 'snmp-server user <word:n> <word:g> v3 auth {md5|sha}:h <word:k> priv {des|3des}:e <word:p>', (c, a) => user(c, a, { auth: str(a, 'h'), authKey: str(a, 'k'), priv: str(a, 'e'), privKey: str(a, 'p') }));
  cmd('config', 'snmp-server user <word:n> <word:g> v3 auth {md5|sha}:h <word:k> priv aes {128|192|256}:e <word:p>', (c, a) => user(c, a, { auth: str(a, 'h'), authKey: str(a, 'k'), priv: `aes ${str(a, 'e')}`, privKey: str(a, 'p') }));
  cmd('config', 'no snmp-server user <word:n> [<rest:o>]', (c, a) => void (snmp(c).users = (snmp(c).users ?? []).filter((x) => x.name !== str(a, 'n'))));
  cmd(EXEC, 'show snmp', (c) => c.out.push(T.showSnmp(c.d)));
  cmd(EXEC, 'show snmp {community|host|user|group|view|location|contact}:k', (c, a) => c.out.push(T.showSnmpPart(c.d, str(a, 'k'))));

  // ---- CDP and LLDP
  cmd('config', 'cdp run', (c) => void (ios(c).cdpRun = true));
  cmd('config', 'no cdp run', (c) => void (ios(c).cdpRun = false));
  cmd('config', 'cdp timer <num:n:5-254>', (c, a) => void (ios(c).cdpTimer = Number(a.n)));
  cmd('config', 'no cdp timer', (c) => void delete ios(c).cdpTimer);
  cmd('config', 'cdp holdtime <num:n:10-255>', (c, a) => void (ios(c).cdpHold = Number(a.n)));
  cmd('config', 'no cdp holdtime', (c) => void delete ios(c).cdpHold);
  cmd('config', '[no] cdp advertise-v2', (c, a) => storeLine(c, 'no cdp advertise-v2', has(a, 'no')));
  cmd('config', 'lldp run', (c) => void (ios(c).lldpRun = true));
  cmd('config', 'no lldp run', (c) => void (ios(c).lldpRun = false));
  cmd('config', 'lldp timer <num:n:5-65534>', (c, a) => void (ios(c).lldpTimer = Number(a.n)));
  cmd('config', 'no lldp timer', (c) => void delete ios(c).lldpTimer);
  cmd('config', 'lldp holdtime <num:n:0-65535>', (c, a) => void (ios(c).lldpHold = Number(a.n)));
  cmd('config', 'no lldp holdtime', (c) => void delete ios(c).lldpHold);

  // ---- system information
  cmd(EXEC, 'show processes', (c) => c.out.push(T.showProcesses(c.topo, c.d)));
  cmd(EXEC, 'show processes cpu [sorted]', (c) => c.out.push(T.showProcesses(c.topo, c.d, true)));
  cmd(EXEC, 'show memory [statistics]', (c) => c.out.push(T.showMemory(c.d)));
  cmd(EXEC, 'show environment [all]', (c) => c.out.push(T.showEnvironment(c.d)));
  cmd(EXEC, 'show file systems', (c) => c.out.push(T.showFileSystems(c.d)));
  cmd(EXEC, 'show license [{all|detail|feature|udi}:k]', (c, a) => c.out.push(T.showLicense(c.d, a.k as string | undefined)), { devs: 'router' });
  cmd('priv', 'show tech-support', (c) => {
    for (const x of ['show version', 'show running-config', 'show ip interface brief', 'show interfaces', 'show ip route', 'show processes cpu']) {
      const out: string[] = [];
      c.s.runAsPriv(x, out);
      c.out.push(`------------------ ${x} ------------------`, '', ...out, '');
    }
  });
  cmd(EXEC, 'show hosts', (c) => c.out.push(T.showHosts(c.topo, c.d)));
  cmd(EXEC, 'show control-plane host open-ports', (c) => c.out.push(T.showOpenPorts(c.d)));

  // ---- archive
  const arc = (c: CliCtx) => (ios(c).archive = ios(c).archive ?? {});
  cmd('config', 'archive', (c) => {
    arc(c);
    c.s.setMode('archive');
  });
  cmd('config', 'no archive', (c) => void delete ios(c).archive);
  cmd('archive', 'path <word:p>', (c, a) => {
    if (!/^flash:/i.test(str(a, 'p'))) return void c.out.push('% PacketShala: use a path on flash:, for example "path flash:backup"');
    arc(c).path = str(a, 'p');
  });
  cmd('archive', 'no path', (c) => void delete arc(c).path);
  cmd('archive', 'maximum <num:n:1-14>', (c, a) => void (arc(c).max = Number(a.n)));
  cmd('archive', '[no] write-memory', (c, a) => void (arc(c).write = !has(a, 'no') || undefined));
  cmd('archive', 'time-period <num:n:1-525600>', (c, a) => void (arc(c).period = Number(a.n)));
  cmd('priv', 'archive config', (c) => {
    if (!ios(c).archive?.path) return void c.out.push('% Archive path is not configured', '! PacketShala hint: archive / path flash:backup');
    T.archiveNow(c.topo, c.d);
  });
  cmd(EXEC, 'show archive', (c) => c.out.push(T.showArchive(c.d)));
}
