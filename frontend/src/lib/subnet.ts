// Pure subnetting helpers used by the Subnetting Calculator (unit tested).
import { intToIp, ipToInt, isIp, prefixToMask, subnetInfo, maskToPrefix, isValidMask, toBinary } from '../engine/ip';

export { subnetInfo, toBinary, prefixToMask, maskToPrefix, isValidMask, isIp };

/** Parse "10.1.1.1/24", "10.1.1.1 255.255.255.0" or "10.1.1.1" + separate mask/prefix. */
export function parseAddr(ip: string, maskOrPrefix: string): { ip: string; mask: string; prefix: number } | string {
  ip = ip.trim();
  let m = maskOrPrefix.trim().replace(/^\//, '');
  if (ip.includes('/')) [ip, m] = ip.split('/');
  if (!isIp(ip)) return 'Enter a valid IPv4 address (e.g. 192.168.10.37).';
  if (/^\d{1,2}$/.test(m)) {
    const p = Number(m);
    if (p < 0 || p > 32) return 'CIDR prefix must be 0-32.';
    return { ip, mask: prefixToMask(p), prefix: p };
  }
  if (isIp(m)) {
    if (!isValidMask(m)) return `${m} is not a valid subnet mask (the 1-bits must be contiguous).`;
    return { ip, mask: m, prefix: maskToPrefix(m) };
  }
  return 'Enter a CIDR prefix (e.g. 26) or a subnet mask (e.g. 255.255.255.192).';
}

/** Host bits needed for n usable hosts. */
export function hostBits(n: number): number {
  let b = 2;
  while (2 ** b - 2 < n) b++;
  return b;
}

export interface Alloc {
  name: string;
  hosts: number;
  prefix: number;
  network: string;
  mask: string;
  first: string;
  last: string;
  broadcast: string;
  usable: number;
  wasted: number;
}

/** VLSM: allocate largest requirement first, aligned on block boundaries. */
export function vlsm(base: string, reqs: { name: string; hosts: number }[]): { allocs: Alloc[]; free: string } | string {
  const p = parseAddr(base, '');
  if (typeof p === 'string') return p;
  const start = ipToInt(subnetInfo(p.ip, p.mask).network);
  const end = start + 2 ** (32 - p.prefix);
  let cur = start;
  const allocs: Alloc[] = [];
  const sorted = [...reqs].filter((r) => r.hosts > 0).sort((a, b) => b.hosts - a.hosts);
  for (const r of sorted) {
    const hb = hostBits(r.hosts);
    const size = 2 ** hb;
    if (hb > 32 - p.prefix) return `${r.name} needs ${r.hosts} hosts (/${32 - hb}) - bigger than the whole ${base} block.`;
    cur = Math.ceil(cur / size) * size;
    if (cur + size > end) return `Not enough space: ${r.name} (${r.hosts} hosts, /${32 - hb}) does not fit in ${base}.`;
    const info = subnetInfo(intToIp(cur), prefixToMask(32 - hb));
    allocs.push({ name: r.name, hosts: r.hosts, prefix: 32 - hb, network: info.network, mask: info.mask, first: info.firstHost, last: info.lastHost, broadcast: info.broadcast, usable: info.usable, wasted: info.usable - r.hosts });
    cur += size;
  }
  return { allocs, free: cur < end ? `${intToIp(cur)} - ${intToIp(end - 1)} (${end - cur} addresses) still free` : 'No space left' };
}

/** FLSM: split a block into equal subnets, by number of subnets or hosts per subnet. */
export function flsm(base: string, by: { subnets?: number; hosts?: number }): { prefix: number; subnets: Alloc[]; count: number } | string {
  const p = parseAddr(base, '');
  if (typeof p === 'string') return p;
  let np: number;
  if (by.subnets) {
    let b = 0;
    while (2 ** b < by.subnets) b++;
    np = p.prefix + b;
  } else if (by.hosts) np = 32 - hostBits(by.hosts);
  else return 'Enter the number of subnets or hosts per subnet.';
  if (np > 30 || np < p.prefix) return 'That split is not possible for this block.';
  const count = 2 ** (np - p.prefix);
  const net = ipToInt(subnetInfo(p.ip, p.mask).network);
  const size = 2 ** (32 - np);
  const subnets: Alloc[] = [];
  for (let i = 0; i < Math.min(count, 256); i++) {
    const info = subnetInfo(intToIp(net + i * size), prefixToMask(np));
    subnets.push({ name: `Subnet ${i}`, hosts: 0, prefix: np, network: info.network, mask: info.mask, first: info.firstHost, last: info.lastHost, broadcast: info.broadcast, usable: info.usable, wasted: 0 });
  }
  return { prefix: np, subnets, count };
}

/** Smallest list of CIDR blocks that exactly covers start..end. */
export function rangeToCidrs(startIp: string, endIp: string): string[] | string {
  if (!isIp(startIp) || !isIp(endIp)) return 'Enter two valid IPv4 addresses.';
  let s = ipToInt(startIp);
  const e = ipToInt(endIp);
  if (s > e) return 'The start address must be lower than the end address.';
  const out: string[] = [];
  while (s <= e) {
    let size = 1;
    let pre = 32;
    while (pre > 0 && s % (size * 2) === 0 && s + size * 2 - 1 <= e) {
      size *= 2;
      pre--;
    }
    out.push(`${intToIp(s)}/${pre}`);
    s += size;
  }
  return out;
}

/** Step-by-step "magic number" explanation for an address/prefix. */
export function explain(ip: string, prefix: number): string[] {
  const info = subnetInfo(ip, prefixToMask(prefix));
  if (prefix === 0 || prefix >= 31) return [`/${prefix} is a special case: network ${info.network}, ${info.total} address(es).`];
  const octet = Math.floor((prefix - 1) / 8); // interesting octet index
  const maskOct = Number(info.mask.split('.')[octet]);
  const block = 256 - maskOct;
  const val = Number(ip.split('.')[octet]);
  const netOct = Math.floor(val / block) * block;
  const names = ['1st', '2nd', '3rd', '4th'];
  return [
    `**1. Mask:** /${prefix} = ${prefix} ones = **${info.mask}** (binary ${toBinary(info.mask)}).`,
    `**2. Interesting octet:** the ${names[octet]} octet, where the mask is ${maskOct} (not 255 or 0).`,
    `**3. Block size (magic number):** 256 - ${maskOct} = **${block}**. Subnets in the ${names[octet]} octet start at 0, ${block}, ${block * 2}, ${block * 3}, …`,
    `**4. Find the block:** ${val} lies between ${netOct} and ${netOct + block - 1}, so the network is **${info.network}**.`,
    `**5. Broadcast:** next block start - 1 → **${info.broadcast}**.`,
    `**6. Usable hosts:** first = network + 1 = **${info.firstHost}**, last = broadcast - 1 = **${info.lastHost}**.`,
    `**7. Count:** host bits = 32 - ${prefix} = ${32 - prefix}; 2^${32 - prefix} = ${info.total} addresses, ${info.usable} usable (minus network and broadcast).`,
    `**8. Wildcard:** 255.255.255.255 - mask = **${info.wildcard}** (used in ACLs and OSPF).`,
  ];
}

export type ChallengeKind = 'network' | 'broadcast' | 'hosts' | 'mask' | 'range';
export interface Challenge {
  kind: ChallengeKind;
  question: string;
  answer: string;
  ip: string;
  prefix: number;
}

const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

export function randomChallenge(kind?: ChallengeKind, level: 'easy' | 'hard' = 'easy'): Challenge {
  const kinds: ChallengeKind[] = ['network', 'broadcast', 'hosts', 'mask', 'range'];
  const k = kind ?? kinds[rnd(0, kinds.length - 1)];
  const prefix = level === 'easy' ? rnd(24, 30) : rnd(16, 30);
  const first = [10, 172, 192][rnd(0, 2)];
  const ip = first === 10 ? `10.${rnd(0, 255)}.${rnd(0, 255)}.${rnd(1, 254)}` : first === 172 ? `172.${rnd(16, 31)}.${rnd(0, 255)}.${rnd(1, 254)}` : `192.168.${rnd(0, 255)}.${rnd(1, 254)}`;
  const info = subnetInfo(ip, prefixToMask(prefix));
  switch (k) {
    case 'network':
      return { kind: k, ip, prefix, question: `What is the network address of ${ip}/${prefix}?`, answer: info.network };
    case 'broadcast':
      return { kind: k, ip, prefix, question: `What is the broadcast address of ${ip}/${prefix}?`, answer: info.broadcast };
    case 'hosts':
      return { kind: k, ip, prefix, question: `How many usable host addresses are in a /${prefix} subnet?`, answer: String(info.usable) };
    case 'mask':
      return { kind: k, ip, prefix, question: `Write /${prefix} as a dotted-decimal subnet mask.`, answer: info.mask };
    case 'range':
      return { kind: k, ip, prefix, question: `What is the LAST usable host address in the subnet of ${ip}/${prefix}?`, answer: info.lastHost };
  }
}

export const sameAnswer = (a: string, b: string) => a.trim().replace(/^\//, '').toLowerCase() === b.trim().toLowerCase();
