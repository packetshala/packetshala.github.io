// Start of a router or switch: configuration register, choice of the software image,
// startup-config, and the ROM monitor (ROMMON; "switch:" on a switch) when it cannot start
// or is stopped with Ctrl+C. Password recovery works with the same steps as on real devices.
import type { Device, FileEntry, Topology } from './types';
import { isSwitchType } from './devices';
import { hwModel, hwOf } from './hardware';
import { flashOf, familyOf, sizeOf } from './images';
import { netTime, setClock } from './time';
import { restoreStartup } from './cli/ios';
import { openStore, putFile } from './cli/files';
import { cloneTopology } from './scenario';
import { stpForget } from './stptime';
import { isIp, isValidMask } from './ip';

export interface Boot {
  pieces: string[]; // text on the console, in the order it appears
  stop: number; // Ctrl+C works until this piece
  rom: boolean; // the device stays in the ROM monitor
  dialog: boolean; // no startup-config: it offers the configuration dialog
  at: number; // real time of the start
}
const fresh = new WeakMap<Device, Boot>();
export const bootOf = (d: Device): Boot | undefined => fresh.get(d);

const reg = (d: Device) => d.confReg ?? 0x2102;
export const regText = (n: number) => `0x${n.toString(16).toUpperCase()}`;

/** the image a start would use, and what the boot loader says about files it cannot use */
function chooseImage(d: Device): { file?: FileEntry; notes: string[] } {
  const files = flashOf(d);
  const fam = familyOf(d).id;
  const notes: string[] = [];
  const good = (f: FileEntry | undefined) => !!f?.image && f.family === fam;
  // "boot system" is read from the saved configuration
  if (!(reg(d) & 0x40)) {
    for (const b of d.startup?.ios.bootSystem ?? []) {
      const name = b.replace(/^flash:?\/?\s*/i, '').trim();
      const f = files.find((x) => (name ? x.name === name : x.image));
      if (good(f)) return { file: f, notes };
      notes.push(f ? `boot: ${name} is not an image for this hardware (${f.family ?? 'no image'}, this device needs ${fam})` : `boot: cannot open "flash:${name}"`);
    }
  }
  const f = files.find(good);
  const wrong = files.find((x) => x.image && x.family !== fam);
  if (!f && wrong) notes.push(`loadprog: error - ${wrong.name} is not an image for this hardware`);
  return { file: f, notes };
}

/** network time from the start of a device until its ports work */
const START_MS = 8000;
const HASH = '#'.repeat(58);

/** start the device. how: what "show version" says about the reason */
export function bootDevice(topo: Topology, d: Device, how: 'power-on' | 'reload'): Boot {
  const rt = d.runtime;
  Object.assign(rt, { arp: [], mac: [], nat: [], nd: [], sa: [], dbg: undefined, ctr: undefined, conflicts: undefined, dhcpStat: undefined, aaa: undefined });
  if (d.ios?.dhcpPools.length) rt.leases = []; // the bindings are only in memory
  for (const k of ['pmtu', 'natpt', 'natptStat', 'ospfRun', 'ospf6Run', 'dr', 'dr6', 'fhrp', 'routeAt', 'nbrAt', 'tcn', 'aclLog', 'lock', 'natStat', 'names', 'reloadAt', 'startsAt'] as const) delete rt[k];
  for (const i of d.interfaces) if (i.errDisabled) Object.assign(i, { errDisabled: false, errWhy: undefined, errAt: undefined });
  rt.boot = netTime(topo);
  rt.why = how;
  stpForget(topo, d.id);
  // the ports are dead for a moment: the neighbours see it
  if (topo.live && !topo.quick) rt.startsAt = netTime(topo) + START_MS;
  if (rt.cal) setClock(topo, d, rt.cal.v + (netTime(topo) - rt.cal.at), 'calendar');
  else delete rt.clock;
  const sw = isSwitchType(d.type);
  const m = hwModel(hwOf(d)?.model ?? '');
  const id = (m?.id ?? d.model).replace(/^(\d)/, 'C$1');
  const r = reg(d);
  const pieces = [
    sw
      ? `\nPacketShala boot loader (simulated), Version 1.0\n${id} (PowerPC405) processor with 65536K bytes of memory.\nBase ethernet MAC Address: ${d.interfaces[0]?.mac}\n${m?.type === 'l3switch' ? '' : 'Xmodem file system is available.\n'}Initializing Flash...\nflashfs[0]: ${flashOf(d).length} files, 1 directories\n! Press Ctrl+C now to stop in the boot loader ("switch:")`
      : `\nPacketShala System Bootstrap (simulated ROM monitor), Version 1.0\n${id} platform with 524288 Kbytes of main memory\nMain memory is configured to 64 bit mode with parity disabled\n\nReadonly ROMMON initialized\n! Press Ctrl+C (Break) now to stop in ROMMON`,
  ];
  let boot: Boot;
  const stay = (text: string): Boot => {
    rt.rom = true;
    rt.romVars = undefined;
    pieces.push(text);
    return { pieces, stop: 0, rom: true, dialog: false, at: Date.now() };
  };
  const img = chooseImage(d);
  if ((r & 0xf) === 0) boot = stay(`\n! The configuration register is ${regText(r)}: its last digit 0 means "stay in ${sw ? 'the boot loader' : 'ROMMON'}"`);
  else if (!img.file) boot = stay([...img.notes, sw ? 'Error loading "flash:"\n\nInterrupt within 5 seconds to abort boot process.\nBoot process failed...\n\nThe system is unable to boot automatically because there\nare no bootable files.' : 'boot: cannot determine first executable file name on device "flash:"'].join('\n'));
  else {
    rt.rom = undefined;
    rt.image = img.file.name;
    rt.imageVer = img.file.image;
    d.regNow = r;
    const ignore = !!(r & 0x40);
    if (d.noVlanDat) {
      d.ios!.vlans = { 1: { name: 'default' } };
      d.ios!.vtpRev = undefined;
      delete d.noVlanDat;
    }
    restoreStartup(topo, d, false, ignore);
    pieces.push(
      [...img.notes, sw ? `Loading "flash:/${img.file.name}"...` : `program load complete, entry point: 0x80803000, size: 0x1b340`].join('\n'),
      `${sw ? '' : `Loading flash:${img.file.name}\n`}Self decompressing the image :\n${HASH}`,
      `${HASH.slice(0, 40)} [OK]`,
      `\nPacketShala IOS-style Software, Version ${img.file.image} (logical simulation, NOT Cisco IOS)\n${d.model} with ${d.interfaces.filter((i) => i.kind === 'eth').length} Ethernet interfaces${d.interfaces.some((i) => i.kind === 'serial') ? ` and ${d.interfaces.filter((i) => i.kind === 'serial').length} serial interfaces` : ''}`,
    );
    boot = { pieces, stop: 4, rom: false, dialog: !d.startup || ignore, at: Date.now() };
  }
  topo.rev++;
  fresh.set(d, boot);
  return boot;
}

/** Ctrl+C during the start: the device waits in the ROM monitor and no IOS runs */
export function breakBoot(topo: Topology, d: Device) {
  d.runtime.rom = true;
  d.runtime.romVars = undefined;
  topo.rev++;
}

// ---------------------------------------------------------------------------
// ROM monitor
// ---------------------------------------------------------------------------
const HELP_R = `boot                boot up an external process
confreg             configuration register utility
dir                 list files in file system
help                monitor builtin command help
reset               system reset
set                 display the monitor variables
tftpdnld            tftp image download
unset               unset a monitor variable`;
const HELP_S = `         ? -- Present list of available commands
      boot -- Load and boot an executable image
      copy -- Copy a file
    delete -- Delete file(s)
       dir -- List files in directories
flash_init -- Initialize flash filesystem(s)
      help -- Present list of available commands
      more -- Concatenate (display) file(s)
    rename -- Rename a file
     reset -- Reset the system
       set -- Set or display environment variables
     unset -- Unset one or more environment variables`;

const VARS = ['IP_ADDRESS', 'IP_SUBNET_MASK', 'DEFAULT_GATEWAY', 'TFTP_SERVER', 'TFTP_FILE'];

export interface RomResult {
  text: string;
  boot?: boolean; // the device starts now
  ask?: { q: string; then: (v: string) => RomResult };
}

const bits: [number, string][] = [
  [0x40, 'ignore system config info'],
  [0x100, 'break disabled'],
  [0x2000, 'load rom after netboot fails'],
  [0x8000, 'enable diagnostic mode'],
];

/** one line typed in the ROM monitor of a router */
export function rommon(topo: Topology, d: Device, line: string): RomResult {
  const rt = d.runtime;
  const vars = (rt.romVars = rt.romVars ?? {});
  const [w = '', ...args] = line.trim().split(/\s+/);
  const c = w.toLowerCase();
  const asg = /^([A-Za-z_][\w]*)=(.*)$/.exec(line.trim());
  if (asg) {
    vars[asg[1].toUpperCase()] = asg[2].trim();
    return { text: '' };
  }
  const is = (full: string, min = 1) => full.startsWith(c) && c.length >= min;
  if (!c) return { text: '' };
  if (c === '?' || is('help')) return { text: HELP_R };
  if (is('confreg')) {
    if (!args[0]) {
      const r = reg(d);
      return {
        text: `\n           Configuration Summary\n   (Virtual Configuration Register: ${regText(r)})\nenabled are:\n${bits.filter(([b]) => r & b).map(([, t]) => t).join('\n')}\nconsole baud: 9600\nboot: ${(r & 0xf) === 0 ? 'the ROM Monitor' : (r & 0xf) === 1 ? 'the boot helper image' : 'image specified by the boot system commands\n      or default to: cisco2-' + d.model.replace(/^Cisco /, 'C')}\n`,
        ask: {
          q: 'do you wish to change the configuration? y/n  [n]:  ',
          then: (v) => (/^y/i.test(v) ? { text: '! PacketShala: type the value directly, for example "confreg 0x2142" (ignore the startup-config) or "confreg 0x2102" (normal)' } : { text: '' }),
        },
      };
    }
    const n = /^0x[0-9a-f]{1,4}$/i.test(args[0]) ? parseInt(args[0], 16) : NaN;
    if (Number.isNaN(n)) return { text: 'usage: confreg 0x2142' };
    d.confReg = n;
    return { text: '\nYou must reset or power cycle for new config to take effect' };
  }
  if (is('reset', 3) || c === 'i' || c === 'initialize') return { text: '', boot: true };
  if (is('boot', 1)) {
    const name = args[0]?.replace(/^flash:\/?/i, '');
    if (name) {
      const f = flashOf(d).find((x) => x.name === name);
      if (!f) return { text: `boot: cannot open "flash:${name}"` };
      if (f.family !== familyOf(d).id) return { text: `loadprog: error - ${name} is not an image for this hardware` };
    }
    // "boot" starts the image even when the register says "stay in ROMMON"
    if ((reg(d) & 0xf) === 0) d.confReg = reg(d) | 2;
    return { text: '', boot: true };
  }
  if (is('dir')) return { text: `         File size           Checksum   File name\n${flashOf(d).map((f) => `  ${String(sizeOf(f)).padStart(9)} bytes (0x${sizeOf(f).toString(16)})   0x${(sizeOf(f) % 65521).toString(16)}    ${f.name}`).join('\n')}` };
  if (is('set', 3)) return { text: [`PS1=rommon ! >`, `?=0`, ...Object.entries(vars).map(([k, v]) => `${k}=${v}`)].join('\n') };
  if (is('unset', 5)) {
    if (!args[0]) return { text: 'usage: unset [varname]' };
    delete vars[args[0].toUpperCase()];
    return { text: '' };
  }
  if (is('tftpdnld', 1)) {
    const miss = VARS.find((v) => (v === 'TFTP_FILE' ? !vars[v] : v === 'IP_SUBNET_MASK' ? !isValidMask(vars[v] ?? '') : !isIp(vars[v] ?? '')));
    if (miss)
      return {
        text: `Missing or illegal ${miss === 'TFTP_FILE' ? 'file name' : 'ip address'} for variable ${miss}\n\nusage: tftpdnld [-r]\n  Use this command for disaster recovery only to recover an image via TFTP.\n  Monitor variables are used to set up parameters for the transfer.\n  (Syntax: "VARIABLE_NAME=value" and use "set" to show current variables.)\n  "ctrl-c" or "break" stops the transfer before flash erase begins.\n\n  The following variables are REQUIRED to be set for tftpdnld:\n            IP_ADDRESS: The IP address for this unit\n        IP_SUBNET_MASK: The subnet mask for this unit\n       DEFAULT_GATEWAY: The default gateway for this unit\n           TFTP_SERVER: The IP address of the server to fetch from\n             TFTP_FILE: The filename to fetch`,
      };
    return {
      text: `\n${VARS.map((v) => `${v.padStart(22)}: ${vars[v]}`).join('\n')}\n\nInvoke this command for disaster recovery only.\nWARNING: all existing data in all partitions on flash will be lost!`,
      ask: { q: 'Do you wish to continue? y/n:  [n]:  ', then: (v) => (/^y/i.test(v) ? { text: download(topo, d, vars) } : { text: '' }) },
    };
  }
  return { text: `monitor: command "${w}" not found` };
}

/** tftpdnld: the first Ethernet port gets the address of the variables, then the image is fetched */
function download(topo: Topology, d: Device, v: Record<string, string>): string {
  const t = cloneTopology(topo);
  const x = t.devices[d.id];
  delete x.runtime.rom;
  const port = x.interfaces.find((i) => i.kind === 'eth')!;
  for (const i of x.interfaces) {
    i.ip = i.mask = undefined;
    i.shutdown = i !== port;
  }
  Object.assign(port, { ip: v.IP_ADDRESS, mask: v.IP_SUBNET_MASK });
  x.ios!.acls = {};
  x.ios!.staticRoutes = [{ prefix: '0.0.0.0', mask: '0.0.0.0', nextHop: v.DEFAULT_GATEWAY, ad: 1 }];
  t.rev++;
  const s = openStore(t, d.id, 'tftp', v.TFTP_SERVER);
  if (!s.ok) return `\n.....\nTFTP: Operation terminated.\n! PacketShala hint: ${s.reason} (tftpdnld uses the first Ethernet port, ${port.name})`;
  const f = s.list!().find((y) => y.name === v.TFTP_FILE);
  if (!f) return `\nTFTP: error code 1 received - File not found\n! PacketShala hint: ${s.dev!.name} has ${s.list!().filter((y) => y.image).map((y) => y.name).join(', ') || 'no image'}`;
  d.flash = [{ ...f }];
  d.flashReady = true;
  return `\nReceiving ${f.name} from ${v.TFTP_SERVER} ${'!'.repeat(60)}\nFile reception completed.\nCopying file ${f.name} to flash.\nErasing flash at 0x607c0000\nprogram flash location 0x60440000`;
}

/** one line typed in the boot loader of a switch ("switch:") */
export function switchLoader(topo: Topology, d: Device, line: string): RomResult {
  const [w = '', ...args] = line.trim().split(/\s+/);
  const c = w.toLowerCase();
  const file = (x: string | undefined) => (x ?? '').replace(/^flash:\/?/i, '');
  const files = () => switchFiles(d);
  if (!c) return { text: '' };
  if (c === '?' || c === 'help') return { text: HELP_S };
  if (c === 'flash_init') return { text: `Initializing Flash...\nflashfs[0]: ${files().length} files, 1 directories\nflashfs[0]: 0 orphaned files, 0 orphaned directories\nflashfs[0]: Total bytes: 64016384\nflashfs[0]: flashfs fsck took 1 seconds.\n...done Initializing Flash.` };
  if (c === 'load_helper') return { text: '' };
  if (c === 'dir') return { text: `Directory of flash:/\n\n${files().map((f, k) => `${String(k + 2).padStart(5)}  -rwx  ${String(sizeOf(f)).padEnd(10)} ${f.name}`).join('\n')}` };
  if (c === 'rename') {
    const [a, b] = [file(args[0]), file(args[1])];
    if (!a || !b) return { text: 'usage: rename flash:config.text flash:config.old' };
    if (a === 'config.text') {
      if (!d.startup) return { text: `rename: "flash:${a}": No such file or directory` };
      d.savedConfig = { ...(d.savedConfig ?? {}), [b]: d.startup };
      d.startup = null;
      return { text: '' };
    }
    if (d.savedConfig?.[a]) {
      if (b === 'config.text') d.startup = d.savedConfig[a];
      else d.savedConfig[b] = d.savedConfig[a];
      delete d.savedConfig[a];
      return { text: '' };
    }
    const f = flashOf(d).find((x) => x.name === a);
    if (!f) return { text: `rename: "flash:${a}": No such file or directory` };
    f.name = b;
    return { text: '' };
  }
  if (c === 'delete') {
    const a = file(args[0]);
    if (a === 'config.text' && d.startup) d.startup = null;
    else if (a === 'vlan.dat') d.noVlanDat = true;
    else {
      const l = flashOf(d);
      const k = l.findIndex((x) => x.name === a);
      if (k < 0) return { text: `delete: "flash:${a}": No such file or directory` };
      l.splice(k, 1);
    }
    return { text: `File "flash:${a}" deleted` };
  }
  if (c === 'more' || c === 'type' || c === 'cat') return { text: files().find((f) => f.name === file(args[0]))?.content ?? `${c}: "${args[0] ?? ''}": No such file or directory` };
  if (c === 'copy') {
    const f = files().find((x) => x.name === file(args[0]));
    if (!f || !args[1]) return { text: 'usage: copy flash:FILE flash:NEW' };
    putFile(flashOf(d), file(args[1]), f.content);
    return { text: `File "flash:${f.name}" copied to "flash:${file(args[1])}"` };
  }
  if (c === 'set') return { text: 'BOOT=\nMANUAL_BOOT=no' };
  if (c === 'unset') return { text: '' };
  if (c === 'boot') {
    const name = file(args[0]);
    if (name && !flashOf(d).some((x) => x.name === name && x.image)) return { text: `Loading "flash:${name}"...flash:${name}: no such file or directory\n\nError loading "flash:${name}"` };
    return { text: '', boot: true };
  }
  if (c === 'reset') return { text: '', ask: { q: 'Are you sure you want to reset the system (y/n)?', then: (v) => (/^n/i.test(v) ? { text: '' } : { text: 'System resetting...', boot: true }) } };
  void topo;
  return { text: `unknown cmd: ${w}` };
}

/** a switch keeps its startup-config and its VLANs as files on flash: */
export function switchFiles(d: Device): FileEntry[] {
  const l = [...flashOf(d)];
  const extra = Object.keys(d.ios?.vlans ?? {}).some((v) => Number(v) > 1 && Number(v) < 1006);
  if (extra && !d.noVlanDat) l.push({ name: 'vlan.dat', content: '', size: 616 + 80 * Object.keys(d.ios!.vlans).length });
  if (d.startup) l.push({ name: 'config.text', content: '', size: 1100 + d.startup.ifaces.length * 40 });
  for (const n of Object.keys(d.savedConfig ?? {})) l.push({ name: n, content: '', size: 1100 + d.savedConfig![n].ifaces.length * 40 });
  return l;
}
