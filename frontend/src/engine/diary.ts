// The work diary: what was configured on which device, and when. It compares the configuration with
// the one before, so it does not matter if the work was done with commands, forms or pasted text.
// It is kept in the project, but never goes into share links or lab files.
import type { Device, DiaryEntry, Topology } from './types';
import { getState } from './compute';
import { isHostType, isIosDevice, shortIfName } from './devices';
import { runningConfig } from './cli/runconfig';
import { isModified } from './cli/ios';

const SECRET = /\b(password|secret|key-string|pre-shared-key|passphrase|authentication-key|community|md5|key(?! chain\b)(?! \d+$))\s+\S.*$/i;
/** passwords and keys never go into the diary */
export const mask = (l: string): string => (/^\s*(standby|vrrp|glbp) .*authentication /.test(l) ? l.replace(/(authentication ).*$/, '$1****') : l.replace(SECRET, '$1 ****'));
const SKIP = /^\s*(!|end$|exit$|version |Building|Current configuration|no ip address$|ntp clock-period)/;

/** the configuration as single lines; a line of a section carries it: "interface Gi0/1 > ip address ..." */
export function flat(d: Device): string[] {
  if (d.ios && isIosDevice(d)) {
    const out: string[] = [];
    let head = '';
    for (const l of runningConfig(d).split('\n')) {
      if (!l.trim() || SKIP.test(l)) continue;
      if (/^\s/.test(l)) out.push(`${head} > ${mask(l.trim())}`);
      else {
        head = l.trim();
        out.push(mask(head));
      }
    }
    return out;
  }
  const out: string[] = [];
  const put = (k: string, v: unknown) => v !== undefined && v !== '' && v !== false && out.push(v === true ? k : `${k} ${v}`);
  if (d.wrouter) {
    put('LAN address', d.wrouter.lanIp);
    put('Internet connection', d.wrouter.wanMode);
    put('Internet address', d.wrouter.wanMode === 'static' && d.wrouter.wanIp);
  } else if (d.host) {
    put('IP settings from DHCP', d.host.dhcp);
    if (!d.host.dhcp) {
      for (const i of d.interfaces) if (i.ip) put('IP address', `${i.ip} ${i.mask ?? ''} (${i.name})`);
      put('Default gateway', d.host.gateway);
      put('DNS server', d.host.dns);
    }
  }
  put('Wi-Fi', d.wifi?.ssid);
  for (const s of d.ssids ?? []) put('SSID', `${s.ssid} (${s.security}, VLAN ${s.vlan})`);
  const sv = d.services;
  if (sv && d.type === 'server') {
    for (const k of ['dhcp', 'dns', 'ftp', 'tftp', 'ntp', 'syslog', 'aaa', 'mail'] as const) put(`Service ${k.toUpperCase()} on`, !!sv[k]?.enabled);
    for (const p of sv.dhcp.pools) put('DHCP pool', `${p.name} from ${p.start}`);
    for (const r of sv.dns.records) put('DNS record', Object.values(r).filter((x) => typeof x === 'string').join(' '));
  }
  return out;
}

export interface Snap {
  devs: Record<string, { name: string; lines: string[] }>;
  links: Record<string, string>;
}
export function snap(t: Topology): Snap {
  const own = Object.values(t.devices).filter((d) => !d.remote);
  return {
    devs: Object.fromEntries(own.map((d) => [d.id, { name: d.name, lines: flat(d) }])),
    links: Object.fromEntries(t.links.filter((l) => own.some((d) => d.id === l.a.device) && own.some((d) => d.id === l.b.device)).map((l) => [l.id, `${t.devices[l.a.device].name} ${shortIfName(l.a.iface)} - ${t.devices[l.b.device].name} ${shortIfName(l.b.iface)}`])),
  };
}

const JOIN = 15 * 60_000; // work on one device within 15 minutes is one entry
const MAX_LOG = 300;
const MAX_LINES = 120;

/** "no X" and "X" are one change: only the new line counts */
function tidy(add: string[], del: string[]): string[] {
  const has = new Set(add);
  return del.filter((l) => {
    const m = /^(.* > )?(no )?(.*)$/.exec(l)!;
    const other = `${m[1] ?? ''}${m[2] ? '' : 'no '}${m[3]}`;
    return !has.has(other) && !(m[2] && add.some((a) => a.startsWith(other)));
  });
}
function write(t: Topology, dev: string, name: string, add: string[], del: string[], now: number) {
  del = tidy(add, del);
  if (!add.length && !del.length) return;
  const log = (t.diary ??= { log: [] }).log;
  let e: DiaryEntry | undefined = log.find((x) => x.dev === dev && now - x.at < JOIN && now >= x.at);
  if (e) log.splice(log.indexOf(e), 1);
  else e = { dev, name, from: now, at: now, add: [], del: [] };
  for (const l of add) if (e.del.includes(l)) e.del = e.del.filter((x) => x !== l); else e.add.push(l);
  for (const l of del) if (e.add.includes(l)) e.add = e.add.filter((x) => x !== l); else e.del.push(l);
  if (!e.add.length && !e.del.length) return; // everything is as before
  Object.assign(e, { at: now, name, add: e.add.slice(-MAX_LINES), del: e.del.slice(-MAX_LINES) });
  log.push(e);
  if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG);
}
/** write down what has changed since the last time; returns the new state to compare with */
export function record(t: Topology, before: Snap, now = Date.now()): Snap {
  const s = snap(t);
  const net: [string[], string[]] = [[], []];
  for (const [id, d] of Object.entries(s.devs)) {
    const o = before.devs[id];
    if (!o) net[0].push(`New device ${d.name}`);
    else if (o.name !== d.name) net[0].push(`${o.name} is now called ${d.name}`);
    const [a, b] = [new Set(o?.lines ?? (t.devices[id].ios ? d.lines : [])), new Set(d.lines)]; // the factory settings of a new router are no work
    write(t, id, d.name, d.lines.filter((l) => !a.has(l)), [...a].filter((l) => !b.has(l)), now);
  }
  for (const [id, d] of Object.entries(before.devs)) if (!s.devs[id]) (net[0].includes(`New device ${d.name}`) ? net[1] : net[0]).push(`Deleted ${d.name}`);
  for (const [id, l] of Object.entries(s.links)) if (!before.links[id]) net[0].push(`Cable ${l}`);
  for (const [id, l] of Object.entries(before.links)) if (!s.links[id] && l.split(' - ').every((e) => Object.values(s.devs).some((d) => e.startsWith(`${d.name} `)))) net[1].push(`Cable ${l}`);
  write(t, '', '', net[0], net[1], now);
  return s;
}

export interface Left {
  dev: string;
  name: string;
  en: string;
  hi: string;
}
/** what looks unfinished: only a guess, the plan is in the head of the user */
export function leftovers(t: Topology): Left[] {
  const st = getState(t);
  const out: Left[] = [];
  for (const d of Object.values(t.devices)) {
    if (d.remote || st.off.has(d.id)) continue;
    const say = (en: string, hi: string) => out.push({ dev: d.id, name: d.name, en, hi });
    const cabled = (n: string) => t.links.some((l) => (l.a.device === d.id && l.a.iface === n) || (l.b.device === d.id && l.b.iface === n));
    if (d.ios && isIosDevice(d)) {
      for (const i of d.interfaces) {
        const n = shortIfName(i.name);
        if (i.ip && i.shutdown) say(`${n} has an IP address, but is shut down`, `${n} par IP hai, par port band hai (no shutdown)`);
        else if (d.type === 'router' && cabled(i.name) && !i.ip && i.kind !== 'async' && !i.switchport && !d.interfaces.some((x) => x.parent === i.name) && !i.dhcpClient && !i.channelGroup && !i.pppoeClient) say(`${n} has a cable, but no IP address`, `${n} mein cable hai, par IP address nahi`);
      }
      if (isModified(d)) say('The configuration is not saved (write memory)', 'Config save nahi hui (write memory)');
    } else if (isHostType(d.type) && d.host && d.interfaces.some((i) => i.kind === 'eth' && cabled(i.name)) && !d.interfaces.some((i) => i.ip)) say('Connected, but without an IP address', 'Cable lagi hai, par IP address nahi');
  }
  return out;
}

/** the diary as text, for the notes */
export function diaryText(t: Topology, when: (ms: number) => string): string {
  const out: string[] = [];
  if (t.diary?.next) out.push(`**Next:** ${t.diary.next}`, '');
  for (const e of [...(t.diary?.log ?? [])].reverse()) out.push(`### ${when(e.at)} - ${e.name || 'Network'}`, '```', ...e.add.map((l) => `+ ${l}`), ...e.del.map((l) => `- ${l}`), '```', '');
  return out.join('\n');
}
/** an entry from a file is data of others: keep only what has the right form */
export function cleanDiary(t: Topology): void {
  const x = t.diary as unknown;
  if (x === undefined) return;
  const d = x as Topology['diary'];
  const texts = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, MAX_LINES).map((s) => s.slice(0, 300)) : []);
  const log = (Array.isArray(d?.log) ? d!.log : [])
    .filter((e) => e && typeof e.dev === 'string' && typeof e.at === 'number')
    .slice(-MAX_LOG)
    .map((e) => ({ dev: e.dev, name: String(e.name ?? '').slice(0, 80), from: Number(e.from) || e.at, at: e.at, add: texts(e.add), del: texts(e.del) }));
  t.diary = { log, ...(typeof d?.next === 'string' && d.next ? { next: d.next.slice(0, 2000) } : {}) };
}
