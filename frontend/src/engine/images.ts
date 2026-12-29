// Software images and the flash memory of routers and switches. PacketShala does not contain
// Cisco software: an image is a file with a name, a size and a version, made for one
// hardware family, so that upgrades, "boot system" and ROMMON recovery can be practised.
import type { Device, FileEntry, ServerServices } from './types';
import { hwOf } from './hardware';
import { md5hex } from './md5crypt';

interface Family {
  id: string;
  size: number;
  now: string; // installed version
  next: string; // the newer one a TFTP server offers
}
const F = (id: string, size: number, now: string, next: string): Family => ({ id, size, now, next });
const FAMILIES: Record<string, Family> = {
  '2621XM': F('c2600', 16599160, '12.3(26)', '12.4(25)'),
  '1841': F('c1841', 33591768, '12.4(15)T1', '15.1(4)M4'),
  '2811': F('c2800nm', 50938004, '12.4(15)T1', '15.1(4)M4'),
  '1941': F('c1900', 33591768, '15.1(4)M4', '15.7(3)M8'),
  '2901': F('c2900', 33591768, '15.1(4)M4', '15.7(3)M8'),
  '2911': F('c2900', 33591768, '15.1(4)M4', '15.7(3)M8'),
  '4321': F('isr4300', 486899872, '16.6.4', '17.9.4'),
  '4331': F('isr4300', 486899872, '16.6.4', '17.9.4'),
  'C8200-1N-4T': F('c8000be', 701324180, '17.6.5', '17.12.2'),
  '2950T-24': F('c2950', 3058048, '12.1(22)EA4', '12.1(22)EA14'),
  '2960X-24TS': F('c2960x', 24596480, '15.2(2)E6', '15.2(7)E8'),
  'C1000-24T': F('c1000', 32611840, '15.2(7)E3', '15.2(7)E8'),
  '3560-24PS': F('c3560', 8662192, '12.2(37)SE1', '12.2(55)SE12'),
};
const BY_START: [RegExp, Family][] = [
  [/^2960/, F('c2960', 4670455, '15.0(2)SE4', '15.0(2)SE11')],
  [/^3650|^3850/, F('cat3k', 505532849, '16.3.2', '16.12.10')],
  [/^C9200/, F('cat9200', 402653184, '16.12.4', '17.9.4')],
  [/^C9300/, F('cat9300', 757071872, '16.12.4', '17.9.4')],
];
const OTHER = F('universal', 33591768, '15.1(4)M4', '15.7(3)M8');

export function familyOf(d: Device): Family {
  const m = hwOf(d)?.model ?? '';
  return FAMILIES[m] ?? BY_START.find(([re]) => re.test(m))?.[1] ?? OTHER;
}
const fileName = (f: Family, v: string) => `packetshala-${f.id}-universalk9.${v.replace(/[()]/g, (x) => (x === '(' ? '-' : '.')).replace(/\.$/, '')}.bin`;
const image = (f: Family, v: string): FileEntry => ({ name: fileName(f, v), content: '', size: f.size, image: v, family: f.id });

export const FLASH_TOTAL = (d: Device) => Math.max(255744000, familyOf(d).size * 4);
export const sizeOf = (f: FileEntry) => f.size ?? f.content.length;

/** the files on flash:, the software image included */
export function flashOf(d: Device): FileEntry[] {
  d.flash = d.flash || [];
  if (!d.flashReady) {
    const f = familyOf(d);
    d.flash.unshift(image(f, f.now));
    d.flashReady = true;
  }
  return d.flash;
}

/** images for a TFTP server, for practising an upgrade */
export function serverImages(): FileEntry[] {
  const all = new Map<string, Family>();
  for (const f of [...Object.values(FAMILIES), ...BY_START.map((x) => x[1])]) all.set(f.id, f);
  return [...all.values()].map((f) => image(f, f.next));
}
export const withImages = (s: ServerServices): ServerServices => (s.tftp.files.push(...serverImages()), s);

/** the image that runs: chosen at the last start */
export function runningImage(d: Device): FileEntry {
  const l = flashOf(d);
  const f = familyOf(d);
  return l.find((x) => x.image && x.name === d.runtime.image) ?? (d.runtime.image ? { name: d.runtime.image, content: '', size: f.size, image: d.runtime.imageVer ?? f.now, family: f.id } : undefined) ?? l.find((x) => x.image && x.family === f.id) ?? image(f, f.now);
}
/** "15.1": the version line of a running-config */
export const shortVersion = (d: Device): string => /^\d+\.\d+/.exec(runningImage(d).image ?? '')?.[0] ?? '15.1';

/** checksum of a file ("verify /md5") */
export const md5Of = (f: FileEntry) => md5hex(`${f.name}|${sizeOf(f)}|${f.content}`);
