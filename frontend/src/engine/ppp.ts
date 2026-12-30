// Serial line protocol: HDLC / PPP encapsulation must match on both ends, and PPP
// authentication (CHAP / PAP) must succeed, or the line protocol stays down.
// CHAP: the authenticating router looks up the peer's hostname in its own
// "username <peer> password <p>" list; the peer answers with the password it has
// for the authenticator's hostname. Both passwords must be the same.
// PAP: the peer sends "ppp pap sent-username <u> password <p>"; the authenticator
// must have "username <u> password <p>". The first method listed is used.
// With "aaa new-model" the method list of "aaa authentication ppp" says who checks the
// password: the local users, a RADIUS or TACACS+ server, or nobody.
import type { Device, Iface, Topology } from './types';
import { hostOf } from './devices';

const encOf = (i: Iface) => i.encap ?? 'hdlc';

/** the password that belongs to a name, asked in the order of the method list; null = nobody checks */
export function pppSecret(topo: Topology, d: Device, i: Iface, name: string): { pw?: string } | null | undefined {
  const local = () => d.ios?.users.find((u) => u.name === name);
  const o = d.ios;
  const list = o?.aaaNewModel ? o.aaa?.ppp?.[i.pppList ?? 'default'] : undefined;
  if (!list) {
    const u = local();
    return u && { pw: u.password };
  }
  for (const m of list) {
    if (m === 'none') return null;
    if (m === 'local' || m === 'local-case') {
      const u = local();
      if (u) return { pw: u.password };
      continue;
    }
    if (!m.startsWith('group ')) continue;
    // the way to the server is not checked here: the line that comes up may be a part of it
    const g = m.slice(6);
    for (const s of o!.aaa!.servers.filter((x) => x.kind === g || o!.aaa!.groups.some((y) => y.name === g && y.kind === x.kind && y.servers.includes(x.name)))) {
      const srv = Object.values(topo.devices).find((x) => x.services?.aaa?.enabled && x.interfaces.some((k) => k.ip === s.ip));
      const key = s.key ?? (s.kind === 'radius' ? o!.aaa!.radiusKey : o!.aaa!.tacacsKey) ?? '';
      const cl = srv?.services!.aaa!.clients.find((x) => x.type === s.kind && d.interfaces.some((k) => k.ip === x.ip) && x.key === key);
      if (!cl) continue; // no answer: the next server or method
      const u = srv!.services!.aaa!.users.find((x) => x.name === name);
      return u && { pw: u.password };
    }
  }
  return undefined;
}

function authProblem(topo: Topology, auth: Device, ai: Iface, peer: Device, pi: Iface): string | undefined {
  const m = ai.pppAuth?.[0];
  if (!m) return undefined;
  if (auth.ios?.aaaNewModel && ai.pppList && !auth.ios.aaa?.ppp?.[ai.pppList]) return `PPP authentication failed: ${auth.name} ${ai.name} uses the list "${ai.pppList}", but there is no "aaa authentication ppp ${ai.pppList} ..."`;
  const tag = `PPP ${m.toUpperCase()} authentication failed (${auth.name} ${ai.name} checks ${peer.name})`;
  if (m === 'chap') {
    // "ppp chap hostname" and "ppp chap password" on the interface come before the hostname and the user list
    const who = pi.chapHost ?? hostOf(peer);
    const mine = pppSecret(topo, auth, ai, who);
    if (mine === null) return undefined;
    const theirs = peer.ios?.users.find((u) => u.name === (ai.chapHost ?? hostOf(auth))) ?? (pi.chapPass !== undefined ? { password: pi.chapPass } : undefined);
    if (!mine) return `${tag}: ${auth.name} needs "username ${who === hostOf(peer) ? peer.name : who} password ..." (the peer's hostname)`;
    if (!theirs) return `${tag}: ${peer.name} needs "username ${auth.name} password ..." with the same password`;
    if ((mine.pw ?? '') !== (theirs.password ?? '')) return `${tag}: the passwords in "username ${peer.name}" on ${auth.name} and "username ${auth.name}" on ${peer.name} are different`;
    return undefined;
  }
  const sent = pi.papSent;
  if (!sent) return `${tag}: ${peer.name} ${pi.name} needs "ppp pap sent-username <name> password <password>"`;
  const u = pppSecret(topo, auth, ai, sent.user);
  if (u === null) return undefined;
  if (!u || (u.pw ?? '') !== sent.password) return `${tag}: ${auth.name} has no "username ${sent.user} password ..." matching what ${peer.name} sends`;
  return undefined;
}

/** why the line protocol of a cabled serial link is down, if it is */
export function serialProtoProblem(topo: Topology, a: Device, ai: Iface, b: Device, bi: Iface): string | undefined {
  const ea = encOf(ai);
  const eb = encOf(bi);
  if (ea !== eb) return `encapsulation mismatch: ${a.name} ${ai.name} uses ${ea.toUpperCase()}, ${b.name} ${bi.name} uses ${eb.toUpperCase()} - use the same encapsulation on both ends`;
  // "no keepalive" on one end: the other end waits for keepalives that never come
  if (bi.keepaliveSec === 0 && ai.keepaliveSec !== 0) return `${a.name} ${ai.name} gets no keepalives: ${b.name} ${bi.name} has "no keepalive" - use the same setting on both ends`;
  if (ea !== 'ppp') return undefined;
  return authProblem(topo, a, ai, b, bi) ?? authProblem(topo, b, bi, a, ai);
}
