// CLI for tunnel interfaces (GRE) and IPsec site-to-site VPN.
import { keep } from './keep';
import { ezvpnLines } from './security';
import type { CryptoMapEntry, Device, Iface, IosConfig, IsakmpPolicy, Packet, Topology } from '../types';
import type { Args } from './parser';
import type { CliCtx } from './ios';
import type { Reg } from './routing';
import { word } from './routing';
import { findIface } from '../devices';
import { getState } from '../compute';
import { evalAcl } from '../acl';
import { intToIp, ipToInt, isValidMask } from '../ip';
import { cryptoCfg, cryptoIfaces, cryptoOf, mapEntries, negotiate, policyText } from '../ipsec';
import { key } from '../l2';

const RT = 'router,l3switch,firewall';
const L3 = 'router,firewall';
const EXEC = 'user,priv';
const str = (a: Args, k: string) => a[k] as string;
const bump = (c: CliCtx) => c.topo.rev++;
const ifs = (c: CliCtx): Iface[] => c.s.ifaces.map((n) => findIface(c.d, n)).filter((x): x is Iface => !!x);
const INVALID = "% Invalid input detected at '^' marker.";

// ---------------------------------------------------------------------------
// interface Tunnel
// ---------------------------------------------------------------------------
function registerTunnel(cmd: Reg) {
  const tun = (pattern: string, f: (i: Iface, a: Args, c: CliCtx) => string | void) =>
    cmd('if', pattern, (c, a) => {
      for (const i of ifs(c)) {
        if (i.kind !== 'tunnel') return void c.out.push(INVALID + ' (only on a tunnel interface: "interface Tunnel0")');
        const before = lineUp(c, i);
        const e = f(i, a, c);
        if (e) c.out.push(e);
        bump(c);
        tunnelMessage(c, i, before);
      }
    }, { devs: RT });
  tun('tunnel source <if:if>', (i, a, c) => {
    const s = findIface(c.d, str(a, 'if'));
    if (!s) return '% Invalid interface';
    if (s === i) return '% The tunnel cannot be its own source';
    i.tunSource = s.name;
  });
  tun('tunnel source <ip:ip>', (i, a) => void (i.tunSource = str(a, 'ip')));
  tun('no tunnel source', (i) => void (i.tunSource = undefined));
  tun('tunnel destination <ip:ip>', (i, a) => void (i.tunDest = str(a, 'ip')));
  tun('no tunnel destination', (i) => void (i.tunDest = undefined));
  tun('tunnel mode gre ip', (i) => void (i.tunMode = undefined));
  tun('tunnel mode ipsec ipv4', (i) => void (i.tunMode = 'ipsec'));
  tun('tunnel mode ipv6ip', (i) => void (i.tunMode = 'ipv6ip'));
  tun('tunnel mode ipv6ip {6to4|isatap}:k', (i, a) => void (i.tunMode = str(a, 'k') as '6to4'));
  tun('no tunnel mode', (i) => void (i.tunMode = undefined));
  tun('tunnel key <num:k:0-4294967295>', (i, a) => void (i.tunKey = Number(a.k)));
  tun('no tunnel key', (i) => void (i.tunKey = undefined));
  tun('tunnel protection ipsec profile <word:p>', (i, a, c) => {
    i.tunProtect = str(a, 'p');
    if (!cryptoOf(c.d)?.profiles.some((p) => p.name === i.tunProtect)) return `% PacketShala note: the IPsec profile "${i.tunProtect}" does not exist yet (crypto ipsec profile ${i.tunProtect})`;
  });
  tun('no tunnel protection', (i) => void (i.tunProtect = undefined));
  tun('no tunnel protection ipsec profile <word:p>', (i) => void (i.tunProtect = undefined));
}
const lineUp = (c: CliCtx, i: Iface) => !!getState(c.topo).up.get(key(c.d.id, i.name))?.proto;
function tunnelMessage(c: CliCtx, i: Iface, before: boolean) {
  void before;
  const t = getState(c.topo).tunnels.get(key(c.d.id, i.name));
  if (t?.recursive) c.out.push(`%TUN-5-RECURDOWN: ${i.name} temporarily disabled due to recursive routing`);
}

export function tunnelLines(i: Iface): string[] {
  const L: string[] = [];
  if (i.kind === 'tunnel') {
    if (i.tunKeepalive) L.push(` keepalive ${i.tunKeepalive[0]} ${i.tunKeepalive[1]}`);
    if (i.tunSource) L.push(` tunnel source ${i.tunSource}`);
    if (i.tunMode === 'ipsec') L.push(' tunnel mode ipsec ipv4');
    else if (i.tunMode) L.push(` tunnel mode ipv6ip${i.tunMode === 'ipv6ip' ? '' : ` ${i.tunMode}`}`);
    if (i.tunDest) L.push(` tunnel destination ${i.tunDest}`);
    if (i.tunKey !== undefined) L.push(` tunnel key ${i.tunKey}`);
    if (i.tunProtect) L.push(` tunnel protection ipsec profile ${i.tunProtect}`);
  }
  if (i.cryptoMap) L.push(` crypto map ${i.cryptoMap}`);
  return L;
}

/** the tunnel part of "show interfaces Tunnel0" */
export function tunnelText(topo: Topology, d: Device, i: Iface): string[] {
  const t = getState(topo).tunnels.get(key(d.id, i.name));
  const src = i.tunSource ? (t?.src && t.src !== i.tunSource ? `${t.src} (${i.tunSource})` : i.tunSource) : 'UNKNOWN';
  const L = ['  Encapsulation TUNNEL, loopback not set', `  Keepalive ${i.tunKeepalive ? `set (${i.tunKeepalive[0]} sec), retries ${i.tunKeepalive[1]}` : 'not set'}`, `  Tunnel source ${src}, destination ${i.tunDest ?? 'UNKNOWN'}`];
  L.push(`  Tunnel protocol/transport ${{ gre: 'GRE/IP', ipsec: 'IPSEC/IP', ipv6ip: 'IPv6/IP', '6to4': 'IPv6 6to4', isatap: 'IPv6 ISATAP' }[i.tunMode ?? 'gre']}`, `    Key ${i.tunKey ?? 'disabled'}, sequencing disabled`, '    Checksumming of packets disabled', '  Tunnel TTL 255', `  Tunnel transport MTU ${i.ipMtu ?? 1476} bytes`);
  if (i.tunProtect) L.push(`  Tunnel protection via IPSec (profile "${i.tunProtect}")`);
  if (t?.why && !i.shutdown) L.push(`! PacketShala: the tunnel is down: ${t.why}`);
  else if (t?.problem) L.push(`! PacketShala: ${t.problem}`);
  return L;
}

// ---------------------------------------------------------------------------
// crypto
// ---------------------------------------------------------------------------
const TRANSFORMS = ['esp-aes', 'esp-3des', 'esp-des', 'esp-null', 'esp-sha-hmac', 'esp-md5-hmac', 'esp-sha256-hmac', 'esp-sha384-hmac', 'esp-sha512-hmac', 'ah-sha-hmac', 'ah-md5-hmac', 'esp-gcm', '128', '192', '256'];
const GROUPS = ['1', '2', '5', '14', '15', '16', '19', '20', '21', '24'];

function registerCrypto(cmd: Reg) {
  const policy = (c: CliCtx): IsakmpPolicy | undefined => cryptoCfg(c.d).policies.find((p) => String(p.prio) === c.s.sub);
  cmd('config', 'crypto isakmp policy <num:p:1-10000>', (c, a) => {
    const o = cryptoCfg(c.d);
    if (!o.policies.some((p) => p.prio === Number(a.p))) o.policies.push({ prio: Number(a.p), enc: 'des', hash: 'sha', auth: 'rsa-sig', group: 1 });
    c.s.sub = String(Number(a.p));
    c.s.setMode('isakmp');
    bump(c);
  }, { devs: L3 });
  cmd('config', 'no crypto isakmp policy <num:p:1-10000>', (c, a) => {
    const o = cryptoCfg(c.d);
    o.policies = o.policies.filter((p) => p.prio !== Number(a.p));
    bump(c);
  }, { devs: L3 });
  const pol = (pattern: string, f: (p: IsakmpPolicy, a: Args) => void) =>
    cmd('isakmp', pattern, (c, a) => {
      const p = policy(c);
      if (p) f(p, a);
      bump(c);
    });
  pol('encryption {des|3des}:e', (p, a) => (p.enc = str(a, 'e')));
  pol('encryption aes', (p) => (p.enc = 'aes'));
  pol('encryption aes {128|192|256}:n', (p, a) => (p.enc = str(a, 'n') === '128' ? 'aes' : `aes ${str(a, 'n')}`));
  pol('hash {sha|md5|sha256|sha384|sha512}:h', (p, a) => (p.hash = str(a, 'h')));
  pol('authentication {pre-share|rsa-sig|rsa-encr}:m', (p, a) => (p.auth = str(a, 'm')));
  pol('group {1|2|5|14|15|16|19|20|21|24}:g', (p, a) => (p.group = Number(str(a, 'g'))));
  pol('lifetime <num:s:60-86400>', (p, a) => (p.lifetime = Number(a.s)));
  pol('no {encryption|hash|authentication|group|lifetime}:k', (p, a) => {
    const k = str(a, 'k');
    if (k === 'encryption') p.enc = 'des';
    if (k === 'hash') p.hash = 'sha';
    if (k === 'authentication') p.auth = 'rsa-sig';
    if (k === 'group') p.group = 1;
    if (k === 'lifetime') p.lifetime = undefined;
  });

  const setKey = (c: CliCtx, k: string, ip: string, mask?: string) => {
    if (mask && !isValidMask(mask) && mask !== '0.0.0.0') return void c.out.push('% Invalid mask');
    const o = cryptoCfg(c.d);
    const m = ip === '0.0.0.0' ? (mask ?? '0.0.0.0') : mask === '255.255.255.255' ? undefined : mask;
    o.keys = [...o.keys.filter((x) => !(x.ip === ip && x.mask === m)), { key: k, ip, ...(m ? { mask: m } : {}) }];
    bump(c);
  };
  cmd('config', 'crypto isakmp key <word:k> address <ip:ip>', (c, a) => setKey(c, str(a, 'k'), str(a, 'ip')), { devs: L3 });
  cmd('config', 'crypto isakmp key <word:k> address <ip:ip> <ip:mask>', (c, a) => setKey(c, str(a, 'k'), str(a, 'ip'), str(a, 'mask')), { devs: L3 });
  cmd('config', 'crypto isakmp key <num:e:0-6> <word:k> address <ip:ip>', (c, a) => setKey(c, str(a, 'k'), str(a, 'ip')), { devs: L3 });
  const delKey = (c: CliCtx, a: Args) => {
    const o = cryptoCfg(c.d);
    o.keys = o.keys.filter((x) => x.ip !== str(a, 'ip'));
    bump(c);
  };
  cmd('config', 'no crypto isakmp key <word:k> address <ip:ip>', delKey, { devs: L3 });
  cmd('config', 'no crypto isakmp key <word:k> address <ip:ip> <ip:mask>', delKey, { devs: L3 });
  cmd('config', 'crypto isakmp enable', () => {}, { devs: L3 });
  cmd('config', 'crypto isakmp keepalive <num:s:10-3600> [<num:r:2-60>]', (c, a) => keep(cryptoCfg(c.d), 'crypto isakmp keepalive ', `crypto isakmp keepalive ${a.s}${a.r ? ' ' + a.r : ''}`), { devs: L3, approx: true });
  cmd('config', 'no crypto isakmp keepalive [<rest:x>]', (c) => keep(cryptoCfg(c.d), 'crypto isakmp keepalive '), { devs: L3 });
  const life = 'crypto ipsec security-association lifetime';
  cmd('config', `${life} {seconds|kilobytes}:u <num:n:120-4294967295>`, (c, a) => keep(cryptoCfg(c.d), `${life} ${str(a, 'u')} `, `${life} ${str(a, 'u')} ${a.n}`), { devs: L3, approx: true });
  cmd('config', `no ${life} {seconds|kilobytes}:u`, (c, a) => keep(cryptoCfg(c.d), `${life} ${str(a, 'u')} `), { devs: L3 });

  cmd('config', 'crypto ipsec transform-set <word:n> <rest:transforms>', (c, a) => {
    const t: string[] = [];
    for (const x of str(a, 'transforms').split(/\s+/)) {
      const k = word(x, TRANSFORMS);
      if (!k) return void c.out.push(`% Invalid transform "${x}". Example: crypto ipsec transform-set TS esp-aes 256 esp-sha-hmac`);
      if (/^\d+$/.test(k)) {
        if (!t.length || !/^esp-(aes|gcm)$/.test(t[t.length - 1])) return void c.out.push(INVALID);
        if (k !== '128' || t[t.length - 1] === 'esp-gcm') t[t.length - 1] += ` ${k}`;
      } else t.push(k);
    }
    const o = cryptoCfg(c.d);
    const s = o.sets.find((x) => x.name === str(a, 'n'));
    if (s) s.transforms = t;
    else o.sets.push({ name: str(a, 'n'), transforms: t });
    c.s.sub = str(a, 'n');
    c.s.setMode('tset');
    bump(c);
  }, { devs: L3 });
  cmd('config', 'no crypto ipsec transform-set <word:n>', (c, a) => {
    const o = cryptoCfg(c.d);
    o.sets = o.sets.filter((s) => s.name !== str(a, 'n'));
    bump(c);
  }, { devs: L3 });
  cmd('tset', 'mode {tunnel|transport}:m', (c, a) => {
    const s = cryptoCfg(c.d).sets.find((x) => x.name === c.s.sub);
    if (s) s.mode = str(a, 'm') === 'transport' ? 'transport' : undefined;
    bump(c);
  });

  cmd('config', 'crypto ipsec profile <word:n>', (c, a) => {
    const o = cryptoCfg(c.d);
    if (!o.profiles.some((p) => p.name === str(a, 'n'))) o.profiles.push({ name: str(a, 'n'), sets: [] });
    c.s.sub = str(a, 'n');
    c.s.setMode('ipsecprof');
    bump(c);
  }, { devs: RT });
  cmd('config', 'no crypto ipsec profile <word:n>', (c, a) => {
    const o = cryptoCfg(c.d);
    o.profiles = o.profiles.filter((p) => p.name !== str(a, 'n'));
    bump(c);
  }, { devs: RT });
  cmd('ipsecprof', 'set transform-set <rest:names>', (c, a) => {
    const p = cryptoCfg(c.d).profiles.find((x) => x.name === c.s.sub);
    if (p) p.sets = str(a, 'names').split(/\s+/);
    bump(c);
  });

  const map = (c: CliCtx): CryptoMapEntry | undefined => cryptoCfg(c.d).maps.find((m) => `${m.name}|${m.seq}` === c.s.sub);
  cmd('config', 'crypto map <word:n> <num:seq:1-65535> [ipsec-isakmp]', (c, a) => {
    const o = cryptoCfg(c.d);
    if (!o.maps.some((m) => m.name === str(a, 'n') && m.seq === Number(a.seq))) {
      o.maps.push({ name: str(a, 'n'), seq: Number(a.seq) });
      c.out.push('% NOTE: This new crypto map will remain disabled until a peer', '        and a valid access list have been configured.');
    }
    c.s.sub = `${str(a, 'n')}|${Number(a.seq)}`;
    c.s.setMode('cryptomap');
    bump(c);
  }, { devs: L3 });
  cmd('config', 'no crypto map <word:n>', (c, a) => {
    const o = cryptoCfg(c.d);
    if (c.d.interfaces.some((i) => i.cryptoMap === str(a, 'n'))) return void c.out.push('% Please remove the crypto map from all interfaces first.');
    o.maps = o.maps.filter((m) => m.name !== str(a, 'n'));
    bump(c);
  }, { devs: L3 });
  cmd('config', 'no crypto map <word:n> <num:seq:1-65535>', (c, a) => {
    const o = cryptoCfg(c.d);
    o.maps = o.maps.filter((m) => !(m.name === str(a, 'n') && m.seq === Number(a.seq)));
    bump(c);
  }, { devs: L3 });
  const set = (pattern: string, f: (m: CryptoMapEntry, a: Args, c: CliCtx) => string | void) =>
    cmd('cryptomap', pattern, (c, a) => {
      const m = map(c);
      const e = m && f(m, a, c);
      if (e) c.out.push(e);
      bump(c);
    });
  set('set peer <ip:ip>', (m, a) => void (m.peer = str(a, 'ip')));
  set('no set peer <ip:ip>', (m) => void (m.peer = undefined));
  set('set transform-set <rest:names>', (m, a, c) => {
    const n = str(a, 'names').split(/\s+/);
    const miss = n.filter((x) => !cryptoCfg(c.d).sets.some((s) => s.name === x));
    if (miss.length) return `ERROR: transform set with tag "${miss[0]}" does not exist.`;
    m.sets = n;
  });
  set('no set transform-set', (m) => void (m.sets = undefined));
  set('match address <word:acl>', (m, a) => void (m.acl = str(a, 'acl')));
  set('no match address', (m) => void (m.acl = undefined));
  set('no match address <word:acl>', (m) => void (m.acl = undefined));
  set('set pfs', (m) => void (m.pfs = 'group1'));
  set('set pfs <word:g>', (m, a) => {
    const g = str(a, 'g').toLowerCase().replace(/^group/, '');
    if (!GROUPS.includes(g)) return INVALID;
    m.pfs = `group${g}`;
  });
  set('no set pfs', (m) => void (m.pfs = undefined));
  set('description <rest:text>', (m, a) => void (m.desc = str(a, 'text')));
  cmd('cryptomap', 'set security-association lifetime {seconds|kilobytes}:u <num:n:120-4294967295>', (c, a) => {
    const m = map(c);
    if (m) keep(m, `set security-association lifetime ${str(a, 'u')} `, `set security-association lifetime ${str(a, 'u')} ${a.n}`);
  }, { approx: true });

  cmd('if,subif', 'crypto map <word:n>', (c, a) => {
    for (const i of ifs(c)) {
      if (i.kind === 'vlan' || i.kind === 'loopback') return void c.out.push('% PacketShala: put the crypto map on the interface to the Internet (the exit interface)');
      i.cryptoMap = str(a, 'n');
      if (mapEntries(c.d, i.cryptoMap).length) c.out.push('%CRYPTO-6-ISAKMP_ON_OFF: ISAKMP is ON');
      else c.out.push(`ERROR: Crypto Map with tag "${i.cryptoMap}" does not exist.`);
      if (!mapEntries(c.d, i.cryptoMap).length) i.cryptoMap = undefined;
    }
    bump(c);
  }, { devs: L3 });
  cmd('if,subif', 'no crypto map', (c) => {
    for (const i of ifs(c)) i.cryptoMap = undefined;
    c.out.push('%CRYPTO-6-ISAKMP_ON_OFF: ISAKMP is OFF');
    bump(c);
  }, { devs: L3 });
  cmd('if,subif', 'no crypto map <word:n>', (c) => {
    for (const i of ifs(c)) i.cryptoMap = undefined;
    c.out.push('%CRYPTO-6-ISAKMP_ON_OFF: ISAKMP is OFF');
    bump(c);
  }, { devs: L3 });

  // Packet Tracer routers need a security licence before "crypto" works
  const licence = (c: CliCtx) => c.out.push('% PacketShala: no licence is needed here. (Real ISR G2 routers and Packet Tracer need "securityk9" and a reload before the crypto commands work.)');
  cmd('config', 'license boot module <rest:x>', licence, { devs: 'router' });
  cmd('config', 'license boot level <rest:x>', licence, { devs: 'router' });

  // ---- show
  const show = (pattern: string, f: (c: CliCtx) => string) => cmd(EXEC, pattern, (c) => void c.out.push(f(c)), { devs: RT });
  show('show crypto isakmp policy', (c) => {
    const L = ['Global IKE policy'];
    for (const p of [...(cryptoOf(c.d)?.policies || [])].sort((x, y) => x.prio - y.prio)) {
      const enc: Record<string, string> = { des: 'DES - Data Encryption Standard (56 bit keys).', '3des': 'Three key triple DES', aes: 'AES - Advanced Encryption Standard (128 bit keys).', 'aes 192': 'AES - Advanced Encryption Standard (192 bit keys).', 'aes 256': 'AES - Advanced Encryption Standard (256 bit keys).' };
      const hash: Record<string, string> = { sha: 'Secure Hash Standard', md5: 'Message Digest 5', sha256: 'Secure Hash Standard 2 (256 bit)', sha384: 'Secure Hash Standard 2 (384 bit)', sha512: 'Secure Hash Standard 2 (512 bit)' };
      L.push(`Protection suite of priority ${p.prio}`, `        encryption algorithm:   ${enc[p.enc] ?? p.enc}`, `        hash algorithm:         ${hash[p.hash] ?? p.hash}`, `        authentication method:  ${p.auth === 'pre-share' ? 'Pre-Shared Key' : 'Rivest-Shamir-Adleman Signature'}`, `        Diffie-Hellman group:   #${p.group}`, `        lifetime:               ${p.lifetime ?? 86400} seconds, no volume limit`);
    }
    return L.join('\n');
  });
  show('show crypto isakmp key', (c) => ['Keyring               Hostname/Address                   Preshared Key', '', ...(cryptoOf(c.d)?.keys || []).map((k) => `default               ${k.ip.padEnd(35)}${k.key}`)].join('\n'));
  show('show crypto isakmp sa', (c) => showIsakmpSa(c.topo, c.d));
  show('show crypto ipsec sa', (c) => showIpsecSa(c.topo, c.d));
  show('show crypto ipsec transform-set', (c) => (cryptoOf(c.d)?.sets || []).map((s) => `Transform set ${s.name}: { ${s.transforms.join(' ')}  }\n   will negotiate = { ${s.mode === 'transport' ? 'Transport' : 'Tunnel'},  },`).join('\n'));
  show('show crypto map', (c) => showCryptoMap(c.d));
  show('show crypto session', (c) => showSession(c.topo, c.d));
  const clear = (c: CliCtx) => {
    c.d.runtime.sa = [];
    bump(c);
  };
  cmd('priv', 'clear crypto sa', clear, { devs: RT });
  cmd('priv', 'clear crypto isakmp', clear, { devs: RT });
  cmd('priv', 'clear crypto session', clear, { devs: RT });
}

/** SAs that carried traffic, and whether the VPN still fits */
function sessions(topo: Topology, d: Device) {
  const st = getState(topo);
  return (d.runtime.sa || []).map((s) => {
    const i = findIface(d, s.iface);
    const m = i && mapEntries(d, i.cryptoMap).find((x) => x.name === s.map && String(x.seq) === s.id);
    const t = i?.kind === 'tunnel' ? st.tunnels.get(key(d.id, i.name)) : undefined;
    const r = i && m && st.up.get(key(d.id, i.name))?.proto ? negotiate(topo, st, d, i, m) : t?.ike;
    return { s, i, m, r, up: !!r?.ok && (i?.kind !== 'tunnel' || !!t?.peer) };
  });
}

export function showIsakmpSa(topo: Topology, d: Device): string {
  const L = ['IPv4 Crypto ISAKMP SA', 'dst             src             state          conn-id status'];
  const seen = new Set<string>();
  let n = 1001;
  for (const x of sessions(topo, d)) {
    if (seen.has(x.s.peer)) continue;
    seen.add(x.s.peer);
    if (x.up) L.push(`${x.s.peer.padEnd(16)}${x.s.local.padEnd(16)}QM_IDLE        ${String(n++).padStart(7)} ACTIVE`);
    else L.push(`${x.s.peer.padEnd(16)}${x.s.local.padEnd(16)}MM_NO_STATE    ${String(0).padStart(7)} ACTIVE (deleted)`, ...(x.r?.reason ? [`! ${x.r.reason}`] : []));
  }
  if (!seen.size) {
    // nothing sent yet: say what would happen with interesting traffic
    const st = getState(topo);
    for (const i of cryptoIfaces(d)) {
      if (i.tunProtect) {
        const t = st.tunnels.get(key(d.id, i.name));
        if (t?.ike?.ok && t.peer) L.push(`${t.dst!.padEnd(16)}${t.src!.padEnd(16)}QM_IDLE        ${String(n++).padStart(7)} ACTIVE`);
        else if (t?.problem || t?.why) L.push(`! ${i.name}: ${t.problem ?? t.why}`);
        continue;
      }
      for (const m of mapEntries(d, i.cryptoMap)) {
        const r = st.up.get(key(d.id, i.name))?.proto ? negotiate(topo, st, d, i, m) : { ok: false, reason: `${i.name} is down` };
        const hints = r.ok ? flowProblems(topo, d, i, m) : [];
        if (hints.length) L.push(...hints.map((x) => `! ${m.name} ${m.seq}: ${x}`));
        else L.push(r.ok ? '! PacketShala: no SA yet - the VPN is built by the first packet that matches the crypto ACL (send a ping from LAN to LAN)' : `! ${m.name} ${m.seq}: ${r.reason}`);
      }
    }
  }
  L.push('', 'IPv6 Crypto ISAKMP SA');
  return L.join('\n');
}

export function showIpsecSa(topo: Topology, d: Device): string {
  const L: string[] = [];
  const st = getState(topo);
  const all = sessions(topo, d);
  const spi = (s: string) => {
    let h = 0x9e3779b9;
    for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    return `0x${h.toString(16).toUpperCase()}(${h})`;
  };
  for (const i of cryptoIfaces(d)) {
    const mine = all.filter((x) => x.s.iface === i.name);
    const src = i.kind === 'tunnel' ? (st.tunnels.get(key(d.id, i.name))?.src ?? '0.0.0.0') : (i.ip ?? '0.0.0.0');
    L.push('', `interface: ${i.name}`, `    Crypto map tag: ${i.cryptoMap ?? `${i.name}-head-0`}, local addr ${src}`);
    // flows of the crypto ACL that did not carry traffic yet are listed with zero counters
    const flows = mine.map((x) => ({ ...x.s, r: x.r, up: x.up }));
    for (const m of mapEntries(d, i.cryptoMap)) {
      if (flows.some((f) => f.id === String(m.seq))) continue;
      const e = m.acl ? d.ios!.acls[m.acl]?.entries.find((x) => x.action === 'permit') : undefined;
      const net = (ip?: string, w?: string) => (ip ? `${ip}/${intToIp(~ipToInt(w ?? '0.0.0.0') >>> 0)}` : '0.0.0.0/0.0.0.0');
      const r = st.up.get(key(d.id, i.name))?.proto ? negotiate(topo, st, d, i, m) : { ok: false, reason: `${i.name} is down` };
      flows.push({ peer: m.peer ?? '0.0.0.0', local: src, iface: i.name, map: m.name, id: String(m.seq), srcNet: net(e?.src, e?.srcWild), dstNet: net(e?.dst, e?.dstWild), sent: 0, recv: 0, r, up: false });
    }
    for (const f of flows) {
      const gre = f.id === 'gre';
      const id = (n: string) => (gre ? `${n}/255.255.255.255/47/0` : `${n}/0/0`);
      L.push('', '   protected vrf: (none)', `   local  ident (addr/mask/prot/port): (${id(f.srcNet)})`, `   remote ident (addr/mask/prot/port): (${id(f.dstNet)})`, `   current_peer ${f.peer} port 500`, '     PERMIT, flags={origin_is_acl,}');
      L.push(`    #pkts encaps: ${f.sent}, #pkts encrypt: ${f.sent}, #pkts digest: ${f.sent}`, `    #pkts decaps: ${f.recv}, #pkts decrypt: ${f.recv}, #pkts verify: ${f.recv}`, '    #pkts compressed: 0, #pkts decompressed: 0', '    #send errors 0, #recv errors 0', '', `     local crypto endpt.: ${f.local}, remote crypto endpt.: ${f.peer}`);
      if (f.up) {
        const t = f.r?.transforms?.join(' ') ?? '';
        L.push(`     path mtu 1500, ip mtu 1500, ip mtu idb ${i.name}`, `     current outbound spi: ${spi(d.id + f.peer)}`, '', '     inbound esp sas:', `      spi: ${spi(f.peer + d.id)}`, `        transform: ${t} ,`, '        in use settings ={Tunnel, }', '        Status: ACTIVE(ACTIVE)', '', '     outbound esp sas:', `      spi: ${spi(d.id + f.peer)}`, `        transform: ${t} ,`, '        in use settings ={Tunnel, }', '        Status: ACTIVE(ACTIVE)');
      } else {
        L.push('     current outbound spi: 0x0(0)');
        if (f.r?.reason) L.push(`! ${f.r.reason}`);
      }
    }
  }
  return L.length ? L.join('\n').replace(/^\n/, '') : 'No SAs found';
}

function showCryptoMap(d: Device): string {
  const L: string[] = [];
  for (const m of [...(cryptoOf(d)?.maps || [])].sort((x, y) => x.name.localeCompare(y.name) || x.seq - y.seq)) {
    L.push(`Crypto Map IPv4 "${m.name}" ${m.seq} ipsec-isakmp`);
    if (m.desc) L.push(`        Description: ${m.desc}`);
    if (m.peer) L.push(`        Peer = ${m.peer}`);
    L.push(`        Extended IP access list ${m.acl ?? '(none)'}`);
    for (const e of (m.acl && d.ios!.acls[m.acl]?.entries) || []) {
      const a = (ip: string, w: string) => (w === '255.255.255.255' ? 'any' : w === '0.0.0.0' ? `host ${ip}` : `${ip} ${w}`);
      if (e.remark === undefined) L.push(`            access-list ${m.acl} ${e.action} ${e.proto} ${a(e.src, e.srcWild)} ${a(e.dst, e.dstWild)}`);
    }
    if (m.peer) L.push(`        Current peer: ${m.peer}`);
    L.push('        Security association lifetime: 4608000 kilobytes/3600 seconds', `        PFS (Y/N): ${m.pfs ? `Y\n        DH group:  ${m.pfs}` : 'N'}`, '        Transform sets={');
    for (const s of m.sets || []) L.push(`                ${s}:  { ${cryptoOf(d)?.sets.find((x) => x.name === s)?.transforms.join(' ') ?? '-'}  } ,`);
    L.push('        }', `        Interfaces using crypto map ${m.name}:`, ...d.interfaces.filter((i) => i.cryptoMap === m.name).map((i) => `                ${i.name}`), '');
  }
  return L.join('\n') || 'No crypto maps found.';
}

function showSession(topo: Topology, d: Device): string {
  const L = ['Crypto session current status', ''];
  for (const x of sessions(topo, d)) {
    L.push(`Interface: ${x.s.iface}`, `Session status: ${x.up ? 'UP-ACTIVE' : 'DOWN'}`, `Peer: ${x.s.peer} port 500`, `  IPSEC FLOW: permit ${x.s.id === 'gre' ? '47' : 'ip'} ${x.s.srcNet} ${x.s.dstNet}`, `        Active SAs: ${x.up ? 2 : 0}, origin: crypto map`, '');
  }
  return L.join('\n');
}

/** global crypto configuration for the running-config */
export function cryptoLines(ios: IosConfig): string[] {
  const o = ios.crypto;
  if (!o) return [];
  const L: string[] = [];
  for (const p of [...o.policies].sort((x, y) => x.prio - y.prio)) {
    L.push(`crypto isakmp policy ${p.prio}`);
    if (p.enc !== 'des') L.push(` encr ${p.enc}`);
    if (p.hash !== 'sha') L.push(` hash ${p.hash}`);
    if (p.auth !== 'rsa-sig') L.push(` authentication ${p.auth}`);
    if (p.group !== 1) L.push(` group ${p.group}`);
    if (p.lifetime) L.push(` lifetime ${p.lifetime}`);
    L.push('!');
  }
  L.push(...(o.extra ?? []));
  for (const k of o.keys) L.push(`crypto isakmp key ${k.key} address ${k.ip}${k.mask ? ' ' + k.mask : ''}`);
  for (const s of o.sets) L.push(`crypto ipsec transform-set ${s.name} ${s.transforms.join(' ')}`, ...(s.mode ? [` mode ${s.mode}`] : []), '!');
  for (const p of o.profiles) L.push(`crypto ipsec profile ${p.name}`, ...(p.sets.length ? [` set transform-set ${p.sets.join(' ')}`] : []), '!');
  L.push(...ezvpnLines(ios));
  for (const m of [...o.maps].sort((x, y) => x.name.localeCompare(y.name) || x.seq - y.seq)) {
    if (m.dyn) {
      L.push(`crypto map ${m.name} ${m.seq} ipsec-isakmp dynamic ${m.dyn}`, '!');
      continue;
    }
    L.push(`crypto map ${m.name} ${m.seq} ipsec-isakmp`);
    if (m.desc) L.push(` description ${m.desc}`);
    if (m.peer) L.push(` set peer ${m.peer}`);
    if (m.sets?.length) L.push(` set transform-set ${m.sets.join(' ')}`);
    if (m.pfs) L.push(` set pfs ${m.pfs}`);
    for (const x of m.extra ?? []) L.push(` ${x}`);
    if (m.acl) L.push(` match address ${m.acl}`);
    L.push('!');
  }
  return L;
}

/** mistakes that show only when a LAN packet comes: ACLs that are no mirror images, NAT before the crypto map */
function flowProblems(topo: Topology, d: Device, i: Iface, m: CryptoMapEntry): string[] {
  const e = m.acl ? d.ios!.acls[m.acl]?.entries.find((x) => x.action === 'permit') : undefined;
  if (!e) return [m.acl ? `the ACL ${m.acl} does not exist or permits nothing` : '"match address" is missing'];
  const p: Packet = { src: e.src, dst: e.dst, proto: e.proto === 'ip' ? 'icmp' : (e.proto as 'tcp'), icmpType: 'echo', ttl: 255 };
  const L: string[] = [];
  const r = negotiate(topo, getState(topo), d, i, m, p);
  if (!r.ok) L.push(r.reason!);
  const nat = i.nat === 'outside' && d.ios!.nat.dynamics.find((n) => {
    const a = evalAcl(d.ios!.acls, n.acl, p, false);
    return a.permit && !a.missing;
  });
  if (nat) L.push(`NAT changes the source address before the crypto map sees the packet: ACL ${nat.acl} of "ip nat inside source" also permits ${e.src} -> ${e.dst}. Put a deny line for this traffic at the top of the NAT ACL (NAT exemption)`);
  return L;
}

/** one line per VPN for the diagnosis tools */
export function vpnProblems(topo: Topology, d: Device): string[] {
  const st = getState(topo);
  const L: string[] = [];
  for (const i of d.interfaces) {
    if (i.kind === 'tunnel' && !i.shutdown) {
      const t = st.tunnels.get(key(d.id, i.name));
      if (t?.why || t?.problem) L.push(`${d.name} ${i.name}: ${t.why ?? t.problem}`);
    }
    if (!i.cryptoMap || !st.up.get(key(d.id, i.name))?.proto) continue;
    for (const m of mapEntries(d, i.cryptoMap)) {
      const r = negotiate(topo, st, d, i, m);
      for (const x of r.ok ? flowProblems(topo, d, i, m) : [r.reason]) L.push(`${d.name} crypto map ${m.name} ${m.seq}: ${x}`);
    }
  }
  return L;
}

export function registerVpn(cmd: Reg) {
  registerTunnel(cmd);
  registerCrypto(cmd);
}
export { policyText };
