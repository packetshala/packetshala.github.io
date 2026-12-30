// File management: copy between running-config, startup-config, flash and
// TFTP / FTP / SCP / SFTP servers, dir, delete, more, configure replace.
// Transfers use the simulated network: the server must be reachable, its service
// must be on and the login must be right.
import { ftpFile, ftpLogin, sshAsk, sshEnd, sshFile, sshStart, tftp, tftpError, type Transfer } from '../talk';
import type { SimView } from '../flow';
import type { Device, FileEntry, Topology } from '../types';
import { FLASH_TOTAL, flashOf, sizeOf } from '../images';
import { switchFiles } from '../boot';
import { hostOf, isSwitchType } from '../devices';
import type { Args } from './parser';
import type { CliCtx, Handler } from './ios';
import type { Session } from './session';
import { restoreStartup, saveStartup, vtyCheck } from './ios';
import { runningConfig } from './runconfig';
import { authenticate } from '../aaa';
import { appRequest, type AppResult } from '../sim';
import { dnsResolve } from '../services';
import { isIp } from '../ip';
import { findIface, shortIfName } from '../devices';
import { applyConfig, cloneTopology } from '../scenario';
import { askAll, plain7, type Question } from './ccna2';

type Reg = (modes: string, pattern: string, handler: Handler, opts?: { devs?: string; approx?: boolean }) => void;
type Remote = 'tftp' | 'ftp' | 'scp' | 'sftp';
interface Loc {
  place: 'running' | 'startup' | 'flash' | Remote;
  host?: string;
  user?: string;
  pass?: string;
  file?: string;
}

const EXEC = 'user,priv';
const str = (a: Args, k: string) => a[k] as string;
export function flashFiles(d: Device): FileEntry[] {
  return flashOf(d);
}
export function putFile(list: FileEntry[], name: string, content: string, like?: FileEntry) {
  const f = list.find((x) => x.name === name);
  const more = like?.size !== undefined ? { size: like.size, image: like.image, family: like.family } : { size: undefined, image: undefined, family: undefined };
  if (f) Object.assign(f, { content, ...more });
  else list.push(JSON.parse(JSON.stringify({ name, content, ...more })));
}
/** what "dir" lists: on a switch also vlan.dat and config.text */
const listed = (d: Device): FileEntry[] => (isSwitchType(d.type) ? switchFiles(d) : flashFiles(d));
export function flashText(d: Device, dir = ''): string {
  const files = listed(d).filter((f) => (dir ? f.name.startsWith(dir + '/') : !f.name.includes('/')));
  const L = [`Directory of flash:/${dir}`, ''];
  files.forEach((f, k) => L.push(`${String(k + 1).padStart(5)}  ${f.dir ? 'drw-' : '-rw-'}  ${String(sizeOf(f)).padStart(10)}          <no date>  ${dir ? f.name.slice(dir.length + 1) : f.name}`));
  if (!files.length) L.push('No files in directory');
  const total = FLASH_TOTAL(d);
  L.push('', `${total} bytes total (${freeBytes(d)} bytes free)`);
  return L.join('\n');
}
const freeBytes = (d: Device): number => FLASH_TOTAL(d) - listed(d).reduce((n, f) => n + sizeOf(f), 0);

export function parseLoc(text: string): Loc | null {
  const t = text.trim();
  if (/^r[a-z-]*$/i.test(t) && 'running-config'.startsWith(t.toLowerCase())) return { place: 'running' };
  if (/^st[a-z-]*$/i.test(t) && 'startup-config'.startsWith(t.toLowerCase())) return { place: 'startup' };
  if (/^(system:)\/?running-config$/i.test(t)) return { place: 'running' };
  if (/^nvram:\/?startup-config$/i.test(t)) return { place: 'startup' };
  const f = /^(?:flash|flash0|bootflash):\/?(.*)$/i.exec(t);
  if (f) return { place: 'flash', file: f[1] || undefined };
  const m = /^(tftp|ftp|scp|sftp):(?:\/\/(?:([^:@/]+)(?::([^@/]*))?@)?([^/]+)?(?:\/+(.*))?)?$/i.exec(t);
  if (m) return { place: m[1].toLowerCase() as Remote, user: m[2], pass: m[3], host: m[4], file: m[5] || undefined };
  return null;
}
const isRemote = (p: Loc['place']): p is Remote => p === 'tftp' || p === 'ftp' || p === 'scp' || p === 'sftp';

/** files of the device that answers, after the login */
export interface Store {
  ok: boolean;
  why?: 'timeout' | 'denied';
  reason?: string;
  dev?: Device;
  list?: () => FileEntry[];
  put?: (name: string, content: string, like?: FileEntry) => string | undefined; // error text
  del?: (name: string) => boolean;
  may?: (op: 'R' | 'W' | 'D' | 'N' | 'L') => boolean; // permissions of an FTP user: read, write, delete, rename, list
  req?: AppResult; // the connection, for the packet flow
}

export function openStore(topo: Topology, fromId: string, proto: Remote, host: string, user = '', pass = ''): Store {
  const ssh = proto === 'scp' || proto === 'sftp';
  const port = proto === 'tftp' ? 69 : proto === 'ftp' ? 21 : 22;
  const r = appRequest(topo, fromId, host, proto === 'tftp' ? 'udp' : 'tcp', port, proto.toUpperCase());
  if (!r.ok || !r.device) return { ok: false, why: 'timeout', reason: r.reason ?? 'no answer', req: r };
  const dev = r.device;
  if (ssh) r.say?.([...sshStart(dev.name), ...sshAsk()]);
  const plain = (files: FileEntry[]): Store => ({
    ok: true,
    dev,
    req: r,
    list: () => files,
    put: (n, c, like) => void putFile(files, n, c, like),
    del: (n) => {
      const k = files.findIndex((f) => f.name === n);
      if (k >= 0) files.splice(k, 1);
      return k >= 0;
    },
  });
  const sv = dev.services;
  if (sv) {
    if (proto === 'tftp') return plain(sv.tftp.files);
    const box = proto === 'ftp' ? sv.ftp : sv.ssh!;
    box.files = box.files || [];
    const u = box.users.find((x) => x.name === user);
    const fine = !!u && u.password === pass;
    r.say?.(proto === 'ftp' ? ftpLogin({ user, pw: pass, ok: fine }) : sshEnd(fine));
    if (!u || u.password !== pass) return { ok: false, why: 'denied', dev, req: r, reason: u ? `wrong password for the user "${user}" on ${dev.name}` : `${dev.name} has no ${proto === 'ftp' ? 'FTP' : 'SSH/SFTP'} user "${user}"` };
    const perm = (u as { perm?: string }).perm;
    return { ...plain(box.files), may: perm === undefined || proto !== 'ftp' ? undefined : (op) => perm.includes(op) };
  }
  if (dev.ios && ssh) {
    const v = vtyCheck(topo, fromId, host, 'ssh');
    if (!v.ok) return { ok: false, why: 'timeout', dev, reason: v.msg?.split('hint: ')[1] ?? 'refused' };
    if (!dev.ios.scpServer) return { ok: false, why: 'denied', dev, reason: `${dev.name} is not an SCP server: "ip scp server enable" is missing` };
    const l = authenticate(topo, dev, 'vty', user, pass);
    r.say?.(sshEnd(l.ok));
    if (!l.ok) return { ok: false, why: 'denied', dev, reason: `login of "${user}" on ${dev.name} failed` };
    if (!l.priv) return { ok: false, why: 'denied', dev, reason: `the user "${user}" needs privilege level 15 on ${dev.name}${dev.ios.aaaNewModel ? ' and "aaa authorization exec default local"' : ''}` };
    const files = flashOf(dev);
    return {
      ok: true,
      dev,
      req: r,
      list: () => [{ name: 'running-config', content: runningConfig(dev) }, ...(dev.startup ? [{ name: 'startup-config', content: runningConfig(dev, dev.startup.ios, dev.startup.ifaces, dev.startup.name) }] : []), ...files],
      put: (n, c, like) => {
        if (n === 'running-config') applyText(topo, dev, c);
        else if (n === 'startup-config') startupFromText(topo, dev, c);
        else putFile(files, n, c, like);
        return undefined;
      },
      del: (n) => {
        const k = files.findIndex((f) => f.name === n);
        if (k >= 0) files.splice(k, 1);
        return k >= 0;
      },
    };
  }
  return { ok: false, why: 'timeout', dev, reason: `${dev.name} has no ${proto.toUpperCase()} service` };
}

/** the packets of a copy, for the packet flow. file undefined: the server has no such file */
export function transferView(d: Device, proto: Remote, host: string, st: Store, t: Pick<Transfer, 'up' | 'size'> & { file?: string; asked: string }): SimView | null {
  const r = st.req;
  if (!r) return null;
  const x: Transfer = { file: t.file ?? t.asked, size: t.size, up: t.up };
  const title = `${proto.toUpperCase()} ${t.up ? 'to' : 'from'} ${host}: ${x.file}`;
  if (!st.ok) return { title: `${proto.toUpperCase()} connection to ${host} from ${d.name}`, steps: r.steps, ok: false, note: st.reason };
  if (t.file === undefined) {
    if (proto === 'tftp') tftpError(r, t.asked);
    return { title, steps: r.steps, ok: false, note: `${st.dev?.name ?? host} has no file ${t.asked}.` };
  }
  if (proto === 'tftp') tftp(r, x);
  else r.say?.(proto === 'ftp' ? ftpFile(x) : sshFile(x));
  return { title, steps: r.steps, ok: true, note: `${t.size} bytes ${t.up ? 'sent' : 'received'}${proto === 'tftp' ? '. TFTP has no login and no encryption' : proto === 'ftp' ? '. FTP shows the password to everybody on the way' : ', everything encrypted'}.` };
}

const NOISE = /^(Building configuration|Current configuration|Using \d|version |!|end$|\s*$)/;
/** merge a config text into the running-config; returns the lines that were refused */
export function applyText(topo: Topology, d: Device, text: string): string[] {
  return applyConfig(topo, d.id, text.split('\n').filter((l) => !NOISE.test(l)).join('\n'));
}
/** what the device would have after a reload with this text */
export function startupFromText(topo: Topology, d: Device, text: string) {
  const t = cloneTopology(topo);
  const x = t.devices[d.id];
  x.startup = null;
  restoreStartup(t, x, false);
  // at boot an interface is up unless its block says "shutdown"
  for (const m of text.matchAll(/^interface (\S+)/gm)) {
    const i = findIface(x, m[1]);
    if (i) i.shutdown = false;
  }
  applyText(t, x, text);
  saveStartup(x);
  d.startup = x.startup;
}

function localText(d: Device, l: Loc): string | undefined {
  if (l.place === 'running') return runningConfig(d);
  if (l.place === 'startup') return d.startup ? runningConfig(d, d.startup.ios, d.startup.ifaces, d.startup.name) : undefined;
  return flashFiles(d).find((f) => f.name === l.file)?.content;
}
function writeLocal(topo: Topology, d: Device, l: Loc, content: string, like?: FileEntry): string {
  if (l.place === 'running') {
    const e = applyText(topo, d, content);
    // the text has no "no shutdown" lines, so ports that are shut down stay shut down (as on a real router)
    const shut = content.split(/^(?=interface )/m).flatMap((b) => {
      const n = /^interface (\S+)/.exec(b)?.[1];
      const i = n && !/^ shutdown/m.test(b) ? findIface(d, n) : undefined;
      return i?.shutdown && i.ip ? [shortIfName(i.name)] : [];
    });
    if (shut.length) e.push(`! PacketShala hint: ${shut.join(', ')} still ${shut.length > 1 ? 'are' : 'is'} shut down - a saved config has no "no shutdown" line, enter it yourself`);
    return e.length ? `\n${e.join('\n')}` : '';
  }
  if (like?.image && l.place === 'startup') return '\n%Error: a software image is not a configuration';
  if (l.place === 'startup') startupFromText(topo, d, content);
  else putFile(flashFiles(d), l.file!, content, like);
  return '';
}

const url = (l: Loc) => (isRemote(l.place) ? `${l.place}://${l.host}/${l.file ?? ''}` : l.place === 'flash' ? `flash:/${l.file}` : l.place === 'startup' ? 'nvram:/startup-config' : 'system:/running-config');
const copied = (n: number) => `${n} bytes copied in ${(0.1 + n / 9000).toFixed(3)} secs (${Math.round(n / (0.1 + n / 9000))} bytes/sec)`;

function doCopy(c: CliCtx, a: Loc, b: Loc) {
  const topo = () => c.s.topo;
  const d = c.d;
  const ios = d.ios!;
  if (isRemote(a.place) && isRemote(b.place)) return void c.out.push('%Error: copy between two servers is not possible');
  if (a.place === b.place && a.place !== 'flash') return void c.out.push('%Error copying: source and destination are the same');
  const far = isRemote(a.place) ? a : isRemote(b.place) ? b : null;
  const up = !!far && far === b;
  const word = up ? 'Destination' : 'Source';
  const login = far && (far.place === 'scp' || far.place === 'sftp');
  const defName = `${hostOf(d).toLowerCase()}-confg`;
  const qs: Question[] = [];
  if (a.place === 'flash' && !a.file) qs.push({ k: 'file', q: 'Source filename []? ', bad: (v) => (v ? null : '%Error parsing filename (No such device)') });
  if (far && !far.host) qs.push({ k: 'host', q: 'Address or name of remote host []? ', bad: (v) => (v ? null : '%Error: no remote host given') });
  if (login && !far!.user) qs.push({ k: 'user', q: `${word} username [${d.name}]? `, def: d.name });
  if (far && !up && !far.file) qs.push({ k: 'src', q: 'Source filename []? ', bad: (v) => (v ? null : '%Error parsing filename (Undefined error)') });
  const from = a.file ?? '';
  if (up && !b.file) qs.push({ k: 'dst', q: `Destination filename [${a.place === 'flash' ? from : defName}]? `, def: a.place === 'flash' ? from : defName });
  else if (!up && b.place === 'flash' && !b.file) qs.push({ k: 'dst', q: `Destination filename [${from || (a.place === 'running' ? 'running-config' : a.place === 'startup' ? 'startup-config' : 'same name')}]? ` });
  else if (b.place === 'running' || b.place === 'startup') qs.push({ k: 'conf', q: `Destination filename [${b.place === 'running' ? 'running-config' : 'startup-config'}]? ` });
  if (login && far!.pass === undefined) qs.push({ k: 'pass', q: 'Password: ', secret: true });
  const t = askAll(c.s, qs, (x) => {
    const src: Loc = { ...a, file: a.file ?? x.file ?? x.src };
    const dst: Loc = { ...b, file: b.file ?? x.dst };
    if (dst.place === 'flash' && !dst.file) dst.file = src.file ?? (src.place === 'running' ? 'running-config' : 'startup-config');
    if (up && !dst.file) dst.file = src.file ?? defName;
    if (!far) {
      const text = localText(d, src);
      if (text === undefined) return `%Error opening ${url(src)} (No such file or directory)`;
      if (src.place === 'startup' && dst.place === 'running') {
        restoreStartup(topo(), d, true);
        return copied(text.length);
      }
      const like = src.place === 'flash' ? flashFiles(d).find((f) => f.name === src.file) : undefined;
      const n = like ? sizeOf(like) : text.length;
      if (dst.place === 'flash' && n > freeBytes(d)) return `%Error copying ${url(src)} (Not enough space on device)`;
      const e = writeLocal(topo(), d, dst, text, like);
      return `Copy in progress...${'C'.repeat(Math.min(30, 1 + Math.floor(n / 1200000)))}\n${copied(n)}${e}`;
    }
    const f = up ? dst : src;
    f.host = far.host ?? x.host;
    let ip = f.host!;
    if (!isIp(ip)) {
      const r = dnsResolve(topo(), d.id, ip);
      if (!r.ok) return `%Error opening ${url(f)} (Unknown host)\n! PacketShala hint: ${r.reason}`;
      ip = r.ip!;
    }
    const user = f.place === 'ftp' ? far.user ?? ios.ftpUser ?? 'anonymous' : far.user ?? x.user ?? '';
    const pass = f.place === 'ftp' ? far.pass ?? ios.ftpPass ?? '' : far.pass ?? x.pass ?? '';
    const text = up ? localText(d, src) : '';
    if (text === undefined) return `%Error opening ${url(src)} (No such file or directory)`;
    const s = openStore(topo(), d.id, f.place as Remote, ip, user, pass);
    const show = (file: string | undefined, asked: string, size: number) => void (c.s.lastSim = transferView(d, f.place as Remote, ip, s, { up, file, asked, size }));
    if (!s.ok) show(undefined, f.file ?? '', 0);
    if (!s.ok) return `%Error opening ${url(f)} (${s.why === 'denied' ? 'Permission denied' : 'Timed out'})\n! PacketShala hint: ${s.reason}${f.place === 'ftp' && s.why === 'denied' ? ' - set "ip ftp username" and "ip ftp password", or use ftp://user:password@host/file' : ''}`;
    if (s.may && !s.may(up ? 'W' : 'R')) return `%Error opening ${url(f)} (Permission denied)\n! PacketShala hint: the FTP user "${user}" on ${s.dev!.name} may not ${up ? 'write' : 'read'}`;
    const marks = (n: number) => '!'.repeat(Math.max(1, Math.min(68, Math.floor(n / 500000))));
    if (up) {
      const like = src.place === 'flash' ? flashFiles(d).find((x) => x.name === src.file) : undefined;
      const n = like ? sizeOf(like) : text.length;
      s.put!(dst.file!, text, like);
      show(dst.file!, dst.file!, n);
      return `${f.place === 'tftp' ? `Writing ${src.file ?? 'running-config'}...!${marks(n)}` : `Writing ${dst.file} !${marks(n)}`}\n[OK - ${n} bytes]\n\n${copied(n)}`;
    }
    const got = s.list!().find((y) => y.name === src.file);
    show(got?.name, src.file ?? '', got ? sizeOf(got) : 0);
    if (!got) return `%Error opening ${url(src)} (No such file or directory)\n! PacketShala hint: ${s.dev!.name} has ${s.list!().length ? s.list!().map((y) => y.name).join(', ') : 'no files'}`;
    const n = sizeOf(got);
    if (dst.place === 'flash' && n > freeBytes(d)) return `%Error copying ${url(src)} (Not enough space on device)\n! PacketShala hint: the file has ${n} bytes, ${freeBytes(d)} are free - delete an old file first`;
    if (got.image && dst.place === 'running') return `%Error: ${got.name} is a software image, not a configuration`;
    const e = writeLocal(topo(), d, dst, got.content, got);
    return `Accessing ${url(src)}...\nLoading ${src.file} from ${ip}: ${marks(n)}\n[OK - ${n} bytes]\n\n${copied(n)}${e}`;
  });
  if (t) c.out.push(t);
}

export function registerFiles(cmd: Reg) {
  const from = '{running-config|startup-config|flash:|tftp:|ftp:|scp:|sftp:}:a';
  const to = '{running-config|startup-config|flash:|tftp:|ftp:|scp:|sftp:}:b';
  const go: Handler = (c, a) => {
    const [x, y] = [parseLoc(str(a, 'a')), parseLoc(str(a, 'b'))];
    if (!x || !y) return void c.out.push(`%Error parsing filename (${x ? str(a, 'b') : str(a, 'a')}: no such device)`);
    doCopy(c, x, y);
  };
  cmd('priv', `copy ${from} ${to}`, go);
  cmd('priv', `copy ${from} <word:b>`, go);
  cmd('priv', `copy <word:a> ${to}`, go);
  cmd('priv', 'copy <word:a> <word:b>', go);
  cmd('priv', 'dir [<word:f>]', (c, a) => {
    const w = (a.f as string) ?? '';
    const l = w && !/^\/all$/i.test(w) ? parseLoc(/:/.test(w) ? w : `flash:${w}`) : { place: 'flash' as const, file: undefined };
    if (/^nvram:/i.test(w)) return void c.out.push('Directory of nvram:/', '', ...(c.d.startup ? [`  238  -rw-  ${String(runningConfig(c.d, c.d.startup.ios, c.d.startup.ifaces, c.d.startup.name).length).padStart(10)}          <no date>  startup-config`] : ['No files in directory']), '', '262136 bytes total');
    if (l?.place !== 'flash') return void c.out.push(`%Error opening ${w}: (No such device)`);
    const f = l.file?.replace(/\/$/, '');
    if (f && !listed(c.d).some((x) => x.name === f)) return void c.out.push(`%Error opening flash:/${f} (No such file or directory)`);
    if (f && !listed(c.d).find((x) => x.name === f)!.dir) return void c.out.push(`Directory of flash:/${f}`, '', `    1  -rw-  ${String(sizeOf(listed(c.d).find((x) => x.name === f)!)).padStart(10)}          <no date>  ${f}`, '', `${FLASH_TOTAL(c.d)} bytes total (${freeBytes(c.d)} bytes free)`);
    c.out.push(flashText(c.d, f));
  });
  cmd('priv', 'mkdir [<word:f>]', (c, a) => {
    askAll(c.s, [{ k: 'n', q: `Create directory filename [${((a.f as string) ?? '').replace(/^flash:\/?/i, '')}]? `, def: ((a.f as string) ?? '').replace(/^flash:\/?/i, '') }], (x) => {
      const n = x.n.replace(/^flash:\/?/i, '');
      if (!n) return '%Error creating dir flash: (No name given)';
      if (flashFiles(c.s.d).some((f) => f.name === n)) return `%Error Creating dir flash:/${n} (Can't create a file that exists)`;
      flashFiles(c.s.d).push({ name: n, content: '', size: 0, dir: true });
      return `Created dir flash:/${n}`;
    });
  });
  cmd('priv', 'rmdir [<word:f>]', (c, a) => {
    const def = ((a.f as string) ?? '').replace(/^flash:\/?/i, '');
    askAll(c.s, [{ k: 'n', q: `Remove directory filename [${def}]? `, def }, { k: 'ok', q: `Delete flash:/${def}? [confirm]` }], (x) => {
      if (/^n/i.test(x.ok)) return '';
      const list = flashFiles(c.s.d);
      const k = list.findIndex((f) => f.dir && f.name === x.n);
      if (k < 0) return `%Error Removing dir flash:/${x.n} (No such file or directory)`;
      if (list.some((f) => f.name.startsWith(x.n + '/'))) return `%Error Removing dir flash:/${x.n} (Directory not empty)`;
      list.splice(k, 1);
      return `Removed dir flash:/${x.n}`;
    });
  });
  cmd('priv', 'rename <word:f> <word:g>', (c, a) => {
    const [from2, to2] = [str(a, 'f'), str(a, 'g')].map((x) => x.replace(/^flash:\/?/i, ''));
    const f = flashFiles(c.d).find((x) => x.name === from2);
    if (c.d.savedConfig?.[from2] && to2 === 'config.text') {
      c.d.startup = c.d.savedConfig[from2];
      delete c.d.savedConfig[from2];
    } else if (from2 === 'config.text' && isSwitchType(c.d.type) && c.d.startup) {
      c.d.savedConfig = { ...(c.d.savedConfig ?? {}), [to2]: c.d.startup };
      c.d.startup = null;
    } else if (f) f.name = to2;
    else return void c.out.push(`%Error renaming flash:/${from2} (No such file or directory)`);
  });
  const flashArg = (c: CliCtx, a: Args): string | null => {
    const l = parseLoc(str(a, 'f')) ?? { place: 'flash' as const, file: str(a, 'f') };
    if (l.place !== 'flash' || !l.file) {
      c.out.push('%Error: give a file on flash, for example flash:backup.cfg');
      return null;
    }
    return l.file;
  };
  cmd('priv', 'delete <word:f>', (c, a) => {
    const f = flashArg(c, a);
    if (!f) return;
    askAll(c.s, [{ k: 'n', q: `Delete filename [${f}]? `, def: f }, { k: 'ok', q: `Delete flash:/${f}? [confirm]` }], (x) => {
      if (/^n/i.test(x.ok)) return '';
      const d = c.s.d;
      if (isSwitchType(d.type) && x.n === 'vlan.dat') {
        if (!switchFiles(d).some((y) => y.name === 'vlan.dat')) return '%Error deleting flash:/vlan.dat (No such file or directory)';
        d.noVlanDat = true;
        return '! PacketShala: the VLANs are gone after the next "reload"';
      }
      if (isSwitchType(d.type) && x.n === 'config.text' && d.startup) {
        d.startup = null;
        return '';
      }
      const list = flashFiles(d);
      const k = list.findIndex((y) => y.name === x.n);
      if (k < 0) return `%Error deleting flash:/${x.n} (No such file or directory)`;
      if (list[k].dir) return `%Error deleting flash:/${x.n} (Is a directory)`;
      const [gone] = list.splice(k, 1);
      if (gone.image && d.ios!.secure?.image) {
        list.splice(k, 0, gone);
        return `%Error deleting flash:/${x.n} (the image is protected by "secure boot-image")`;
      }
      return gone.image && !list.some((y) => y.image && y.family === gone.family) ? `! PacketShala: this was the software image. The device runs until the next start, then it stops in ${isSwitchType(d.type) ? 'the boot loader (switch:)' : 'ROMMON'}. Copy an image to flash: before you reload.` : '';
    });
  });
  cmd('priv', 'more <word:f>', (c, a) => {
    const f = flashArg(c, a);
    if (!f) return;
    const e = flashFiles(c.d).find((y) => y.name === f);
    if (e?.image) return void c.out.push(`! PacketShala: ${f} is a software image (${sizeOf(e)} bytes), not a text`);
    c.out.push(e?.content ?? `%Error opening flash:/${f} (No such file or directory)`);
  });
  cmd('priv', 'more nvram:startup-config', (c) => c.out.push(c.d.startup ? runningConfig(c.d, c.d.startup.ios, c.d.startup.ifaces, c.d.startup.name) : '%Error opening nvram:/startup-config (No such file or directory)'));
  cmd('priv', 'more system:running-config', (c) => c.out.push(runningConfig(c.d)));
  cmd(EXEC, 'pwd', (c) => c.out.push('flash:'));
  cmd('priv', 'configure replace <word:f>', (c, a) => {
    const f = flashArg(c, a);
    if (!f) return;
    const t = flashFiles(c.d).find((y) => y.name === f)?.content;
    if (t === undefined) return void c.out.push(`%Error opening flash:/${f} (No such file or directory)`);
    askAll(c.s, [{ k: 'ok', q: 'This will apply all necessary additions and deletions\nto replace the current running configuration with the\ncontents of the specified configuration file, which is\nassumed to be a complete configuration, not a partial\nconfiguration. Enter Y if you are sure you want to proceed. ? [no]: ', def: 'no' }], (x) => {
      if (!/^y/i.test(x.ok)) return '';
      const keep = c.d.startup;
      startupFromText(c.s.topo, c.d, t);
      restoreStartup(c.s.topo, c.d, true);
      c.d.startup = keep;
      c.s.topo.rev++;
      return 'Total number of passes: 1\nRollback Done';
    });
  });
  cmd('config', 'ip scp server enable', (c) => void (c.d.ios!.scpServer = true));
  cmd('config', 'no ip scp server enable', (c) => void delete c.d.ios!.scpServer);
  cmd('config', 'ip ftp username <word:u>', (c, a) => void (c.d.ios!.ftpUser = str(a, 'u')));
  cmd('config', 'ip ftp password <word:p>', (c, a) => void (c.d.ios!.ftpPass = str(a, 'p')));
  cmd('config', 'ip ftp password 7 <word:p>', (c, a) => void (c.d.ios!.ftpPass = plain7(str(a, 'p'))));
  cmd('config', '[no] ip ftp passive', (c, a) => {
    const o = c.d.ios!;
    o.extraLines = o.extraLines.filter((x) => x !== 'ip ftp passive');
    if (!a.kw?.has('no')) o.extraLines.push('ip ftp passive');
  }, { approx: true });
  cmd('config', 'no ip ftp {username|password}:w', (c, a) => void delete c.d.ios![str(a, 'w') === 'username' ? 'ftpUser' : 'ftpPass']);
}

// ---------------------------------------------------------------------------
// file clients of a PC: ftp, sftp, scp, tftp
// ---------------------------------------------------------------------------
export function pcFiles(d: Device): FileEntry[] {
  return (d.flash = d.flash || [{ name: 'notes.txt', content: `This is a sample file on ${d.name}. Send it to a server with ftp, sftp or scp.\n` }]);
}

/** interactive "ftp>" / "sftp>" prompt */
export function fileShell(s: Session, proto: 'ftp' | 'sftp', host: string, store: Store): string {
  const show = (t: { up: boolean; file?: string; asked: string; size: number }) => void (s.lastSim = transferView(s.d, proto, host, store, t));
  const mine = () => pcFiles(s.d);
  const again = (text: string): string => {
    s.ask(`${proto}> `, false, (line) => {
      const [c0 = '', x, y] = line.trim().split(/\s+/);
      const c = c0.toLowerCase();
      if (['quit', 'bye', 'exit'].includes(c)) return proto === 'ftp' ? '221 Goodbye.' : '';
      const need = ({ dir: 'L', ls: 'L', put: 'W', get: 'R', delete: 'D', rm: 'D', rename: 'N' } as const)[c];
      if (need && store.may && !store.may(need)) return again('550 Permission denied.');
      if (c === 'pwd') return again(proto === 'ftp' ? '257 "/" is the current directory' : 'Remote working directory: /');
      if (c === 'rename') {
        const f = store.list!().find((q) => q.name === x);
        if (!f || !y) return again(y ? `550 ${x}: No such file.` : 'Usage: rename <file> <new name>');
        if (store.list!().some((q) => q.name === y)) return again(`550 ${y}: The file exists already.`);
        f.name = y;
        return again('250 Rename successful.');
      }
      if (c === 'dir' || c === 'ls') return again(store.list!().map((f) => `${String(f.content.length).padStart(10)}  ${f.name}`).join('\n') || '(no files)');
      if (c === 'lls' || c === '!dir') return again(mine().map((f) => `${String(f.content.length).padStart(10)}  ${f.name}`).join('\n'));
      if (c === 'put') {
        const f = mine().find((q) => q.name === x);
        if (!f) return again(x ? `${x}: File not found on this PC (use "lls" to list its files)` : 'Usage: put <file> [<new name>]');
        store.put!(y || x, f.content);
        show({ up: true, file: y || x, asked: x, size: f.content.length });
        return again(proto === 'ftp' ? `226 Transfer complete.\n${f.content.length} bytes sent.` : `Uploading ${x} to /${y || x}\n${x}   100%  ${f.content.length} bytes`);
      }
      if (c === 'get') {
        const f = store.list!().find((q) => q.name === x);
        if (!f) return again(x ? `550 ${x}: No such file.` : 'Usage: get <file> [<new name>]');
        putFile(mine(), y || x, f.content);
        show({ up: false, file: x, asked: x, size: f.content.length });
        return again(proto === 'ftp' ? `226 Transfer complete.\n${f.content.length} bytes received.` : `Fetching /${x} to ${y || x}\n${x}   100%  ${f.content.length} bytes`);
      }
      if (c === 'delete' || c === 'rm') return again(store.del!(x) ? `Removed ${x}` : `${x ?? ''}: No such file`);
      if (c === 'help' || c === '?') return again('dir (or ls)   files on the server\nlls           files on this PC\nput <file>    send a file\nget <file>    receive a file\ndelete <file> remove a file on the server\nrename <file> <new name>\npwd           current directory\nquit          close the session');
      return again(c ? `?Invalid command. Type "help".` : '');
    });
    return text;
  };
  return again(`Connected to ${host}.${proto === 'ftp' ? '\n230 User logged in.' : ''}`);
}
