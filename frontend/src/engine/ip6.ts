// IPv6 address helpers (128-bit values as BigInt).

const FULL = (1n << 128n) - 1n;

/** parse an IPv6 address (no zone, no embedded IPv4). Returns null if invalid. */
export function parse6(s: string | undefined): bigint | null {
  if (!s) return null;
  const t = s.trim().toLowerCase();
  if (!/^[0-9a-f:]+$/.test(t) || t.includes(':::')) return null;
  const parts = t.split('::');
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  if ([...head, ...tail].some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const missing = 8 - head.length - tail.length;
  if (parts.length === 1 && missing !== 0) return null;
  if (parts.length === 2 && missing < 1) return null;
  const groups = [...head, ...Array(parts.length === 2 ? missing : 0).fill('0'), ...tail];
  let n = 0n;
  for (const g of groups) n = (n << 16n) | BigInt(parseInt(g, 16));
  return n;
}

export const isIp6 = (s: string | undefined) => parse6(s) !== null;

/** RFC 5952 compressed form; upper-case like Cisco IOS when upper=true */
export function fmt6(n: bigint, upper = true): string {
  const g: number[] = [];
  for (let i = 7; i >= 0; i--) g.push(Number((n >> BigInt(i * 16)) & 0xffffn));
  let bs = -1;
  let bl = 0;
  for (let i = 0; i < 8; ) {
    if (g[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && g[j] === 0) j++;
    if (j - i > bl && j - i > 1) {
      bs = i;
      bl = j - i;
    }
    i = j;
  }
  const hex = (x: number) => x.toString(16);
  let out: string;
  if (bs < 0) out = g.map(hex).join(':');
  else out = `${g.slice(0, bs).map(hex).join(':')}::${g.slice(bs + bl).map(hex).join(':')}`;
  return upper ? out.toUpperCase() : out;
}

export function maskOf(len: number): bigint {
  return len <= 0 ? 0n : (FULL << BigInt(128 - len)) & FULL;
}
export function prefix6(n: bigint, len: number): bigint {
  return n & maskOf(len);
}
export function inPrefix6(n: bigint, p: bigint, len: number): boolean {
  return prefix6(n, len) === prefix6(p, len);
}

/** "2001:db8::1/64" -> {addr, len} */
export function parseCidr6(s: string): { addr: bigint; len: number } | null {
  const [a, l] = s.split('/');
  const addr = parse6(a);
  const len = Number(l);
  if (addr === null || l === undefined || !/^\d+$/.test(l) || len < 0 || len > 128) return null;
  return { addr, len };
}

/** modified EUI-64 interface id from a Cisco-format MAC "aabb.ccdd.eeff" */
export function eui64(mac: string): bigint {
  const h = mac.replace(/[^0-9a-f]/gi, '').toLowerCase().padStart(12, '0');
  const b = h.match(/../g)!.map((x) => parseInt(x, 16));
  b[0] ^= 0x02;
  const bytes = [b[0], b[1], b[2], 0xff, 0xfe, b[3], b[4], b[5]];
  let n = 0n;
  for (const x of bytes) n = (n << 8n) | BigInt(x);
  return n;
}

export const LINK_LOCAL_PREFIX = parse6('fe80::')!;
export function linkLocalFor(mac: string): bigint {
  return LINK_LOCAL_PREFIX | eui64(mac);
}
export function isLinkLocal(n: bigint): boolean {
  return inPrefix6(n, LINK_LOCAL_PREFIX, 10);
}
export function isMulticast6(n: bigint): boolean {
  return n >> 120n === 0xffn;
}
/** solicited-node multicast group used by Neighbor Solicitation */
export function solicitedNode(n: bigint): bigint {
  return parse6('ff02::1:ff00:0')! | (n & 0xffffffn);
}
/** multicast MAC 3333.xxxx.xxxx for an IPv6 multicast group */
export function mcastMac(n: bigint): string {
  const low = Number(n & 0xffffffffn)
    .toString(16)
    .padStart(8, '0');
  return `3333.${low.slice(0, 4)}.${low.slice(4)}`;
}
