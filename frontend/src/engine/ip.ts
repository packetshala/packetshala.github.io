// IPv4 helper functions (pure, no dependencies).

export function isIp(s: string | undefined | null): boolean {
  if (!s) return false;
  const p = s.split('.');
  if (p.length !== 4) return false;
  return p.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255);
}

export function ipToInt(ip: string): number {
  const p = ip.split('.').map(Number);
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

export function intToIp(n: number): string {
  n = n >>> 0;
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export function prefixToMask(prefix: number): string {
  if (prefix <= 0) return '0.0.0.0';
  return intToIp((0xffffffff << (32 - prefix)) >>> 0);
}

export function isValidMask(mask: string): boolean {
  if (!isIp(mask)) return false;
  const n = ipToInt(mask);
  const inv = ~n >>> 0;
  return ((inv + 1) & inv) === 0; // contiguous ones
}

export function maskToPrefix(mask: string): number {
  let n = ipToInt(mask);
  let c = 0;
  while (n & 0x80000000) {
    c++;
    n = (n << 1) >>> 0;
  }
  return c;
}

export function wildcardOf(mask: string): string {
  return intToIp(~ipToInt(mask) >>> 0);
}

export function networkOf(ip: string, mask: string): string {
  return intToIp((ipToInt(ip) & ipToInt(mask)) >>> 0);
}

export function broadcastOf(ip: string, mask: string): string {
  return intToIp(((ipToInt(ip) & ipToInt(mask)) | (~ipToInt(mask) >>> 0)) >>> 0);
}

export function sameSubnet(a: string, b: string, mask: string): boolean {
  return networkOf(a, mask) === networkOf(b, mask);
}

export function inPrefix(ip: string, net: string, mask: string): boolean {
  return ((ipToInt(ip) & ipToInt(mask)) >>> 0) === ((ipToInt(net) & ipToInt(mask)) >>> 0);
}

/** wildcard match (ACL / OSPF network statements) */
export function wildMatch(ip: string, base: string, wild: string): boolean {
  const w = ipToInt(wild);
  return ((ipToInt(ip) & ~w) >>> 0) === ((ipToInt(base) & ~w) >>> 0);
}

export function isPrivate(ip: string): boolean {
  const n = ipToInt(ip);
  return (
    inPrefix(ip, '10.0.0.0', '255.0.0.0') ||
    inPrefix(ip, '172.16.0.0', '255.240.0.0') ||
    inPrefix(ip, '192.168.0.0', '255.255.0.0') ||
    inPrefix(ip, '169.254.0.0', '255.255.0.0') ||
    n === 0
  );
}

export function isHostAddress(ip: string, mask: string): boolean {
  const p = maskToPrefix(mask);
  if (p >= 31) return true;
  return ip !== networkOf(ip, mask) && ip !== broadcastOf(ip, mask);
}

export function ipClass(ip: string): string {
  const f = Number(ip.split('.')[0]);
  if (f < 128) return 'A';
  if (f < 192) return 'B';
  if (f < 224) return 'C';
  if (f < 240) return 'D (multicast)';
  return 'E (experimental)';
}

export function toBinary(ip: string): string {
  return ip
    .split('.')
    .map((o) => Number(o).toString(2).padStart(8, '0'))
    .join('.');
}

export function cidrToMask(cidr: string): { ip: string; mask: string } | null {
  const [ip, p] = cidr.split('/');
  if (!isIp(ip)) return null;
  const n = Number(p);
  if (!(n >= 0 && n <= 32)) return null;
  return { ip, mask: prefixToMask(n) };
}

export interface SubnetInfo {
  ip: string;
  mask: string;
  prefix: number;
  network: string;
  broadcast: string;
  firstHost: string;
  lastHost: string;
  total: number;
  usable: number;
  wildcard: string;
  cls: string;
  isPrivate: boolean;
}

export function subnetInfo(ip: string, mask: string): SubnetInfo {
  const prefix = maskToPrefix(mask);
  const network = networkOf(ip, mask);
  const broadcast = broadcastOf(ip, mask);
  const total = 2 ** (32 - prefix);
  let usable = total - 2;
  let first = intToIp(ipToInt(network) + 1);
  let last = intToIp(ipToInt(broadcast) - 1);
  if (prefix === 32) {
    usable = 1;
    first = network;
    last = network;
  } else if (prefix === 31) {
    usable = 2;
    first = network;
    last = broadcast;
  }
  return {
    ip,
    mask,
    prefix,
    network,
    broadcast,
    firstHost: first,
    lastHost: last,
    total,
    usable,
    wildcard: wildcardOf(mask),
    cls: ipClass(ip),
    isPrivate: isPrivate(ip),
  };
}

/** parse a vlan list like "1,10,20-30" ("all" => null meaning everything) */
export function parseVlanList(s: string | undefined): Set<number> | null {
  if (!s || s === 'all') return null;
  const out = new Set<number>();
  if (s === 'none') return out;
  for (const part of s.split(',')) {
    const t = part.trim();
    if (!t) continue;
    if (t.includes('-')) {
      const [a, b] = t.split('-').map(Number);
      for (let i = a; i <= b && i - a < 4096; i++) out.add(i);
    } else out.add(Number(t));
  }
  return out;
}

export function vlanListToString(set: Set<number>): string {
  const arr = [...set].sort((a, b) => a - b);
  if (!arr.length) return 'none';
  const parts: string[] = [];
  let start = arr[0];
  let prev = arr[0];
  for (let i = 1; i <= arr.length; i++) {
    const v = arr[i];
    if (v === prev + 1) {
      prev = v;
      continue;
    }
    parts.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = v;
    prev = v;
  }
  return parts.join(',');
}

export function isValidMac(s: string): boolean {
  return /^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(s);
}

export function macToWindows(mac: string): string {
  const h = mac.replace(/\./g, '').toUpperCase();
  return h.match(/.{2}/g)!.join('-');
}
