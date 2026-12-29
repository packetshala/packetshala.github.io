// Real "type 5" password hashes: MD5 (RFC 1321) and the md5-crypt scheme that
// "enable secret 5" and "username ... secret 5" use. With the real algorithm a
// running-config copied from another device keeps its passwords.

const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0);

function md5(bytes: number[]): number[] {
  const n = bytes.length;
  const len = ((n + 8) >> 6) * 16 + 16;
  const w = new Int32Array(len);
  for (let i = 0; i < n; i++) w[i >> 2] |= bytes[i] << ((i % 4) * 8);
  w[n >> 2] |= 0x80 << ((n % 4) * 8);
  w[len - 2] = n * 8;
  let a0 = 0x67452301 | 0;
  let b0 = 0xefcdab89 | 0;
  let c0 = 0x98badcfe | 0;
  let d0 = 0x10325476 | 0;
  for (let o = 0; o < len; o += 16) {
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) [f, g] = [(b & c) | (~b & d), i];
      else if (i < 32) [f, g] = [(d & b) | (~d & c), (5 * i + 1) % 16];
      else if (i < 48) [f, g] = [b ^ c ^ d, (3 * i + 5) % 16];
      else [f, g] = [c ^ (b | ~d), (7 * i) % 16];
      const t = (a + f + MD5_K[i] + w[o + g]) | 0;
      const s = MD5_S[(i >> 4) * 4 + (i % 4)];
      a = d;
      d = c;
      c = b;
      b = (b + ((t << s) | (t >>> (32 - s)))) | 0;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }
  const out: number[] = [];
  for (const v of [a0, b0, c0, d0]) for (let i = 0; i < 4; i++) out.push((v >>> (i * 8)) & 255);
  return out;
}

/** MD5 of a text as 32 hexadecimal digits */
/** RFC 2104 */
export function hmacMd5(key: number[], text: number[]): string {
  const k = [...key, ...new Array(64 - key.length).fill(0)];
  const inner = md5([...k.map((x) => x ^ 0x36), ...text]);
  return md5([...k.map((x) => x ^ 0x5c), ...inner]).map((x) => x.toString(16).padStart(2, '0')).join('');
}
export const md5hex = (s: string): string => md5([...new TextEncoder().encode(s)]).map((x) => x.toString(16).padStart(2, '0')).join('');

const ITOA = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const MAGIC = '$1$';
const bytesOf = (s: string) => [...new TextEncoder().encode(s)];

export function md5crypt(pw: string, salt: string): string {
  const p = bytesOf(pw);
  const s = bytesOf(salt.slice(0, 8));
  let fin = md5([...p, ...s, ...p]);
  const ctx = [...p, ...bytesOf(MAGIC), ...s];
  for (let l = p.length; l > 0; l -= 16) ctx.push(...fin.slice(0, Math.min(16, l)));
  for (let i = p.length; i; i >>= 1) ctx.push(i & 1 ? 0 : (p[0] ?? 0));
  fin = md5(ctx);
  for (let i = 0; i < 1000; i++) {
    const c: number[] = [];
    c.push(...(i & 1 ? p : fin));
    if (i % 3) c.push(...s);
    if (i % 7) c.push(...p);
    c.push(...(i & 1 ? fin : p));
    fin = md5(c);
  }
  let out = '';
  const to64 = (v: number, n: number) => {
    for (; n > 0; n--) {
      out += ITOA[v & 63];
      v >>>= 6;
    }
  };
  for (const [a, b, c] of [[0, 6, 12], [1, 7, 13], [2, 8, 14], [3, 9, 15], [4, 10, 5]]) to64((fin[a] << 16) | (fin[b] << 8) | fin[c], 4);
  to64(fin[11], 2);
  return MAGIC + salt + '$' + out;
}

const TYPE5 = /^\$1\$[./0-9A-Za-z]{1,8}\$[./0-9A-Za-z]{22}$/;
export const isType5 = (s: string) => TYPE5.test(s);

const cache = new Map<string, string>();
/** the "secret 5" text of a password (a stored hash is shown as it is) */
export function type5(pw: string): string {
  if (isType5(pw)) return pw;
  let h = cache.get(pw);
  if (!h) {
    let x = 2166136261;
    for (const c of pw) x = Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0;
    const salt = [0, 6, 12, 18].map((n) => ITOA[(x >>> n) & 63]).join('');
    h = md5crypt(pw, salt);
    cache.set(pw, h);
  }
  return h;
}

/** does the typed password fit the stored one (plain text, or a type 5 hash from a pasted config)? */
export function pwOk(stored: string | undefined, typed: string): boolean {
  if (stored === undefined) return false;
  if (!isType5(stored)) return stored === typed;
  return md5crypt(typed, stored.split('$')[2]) === stored;
}
