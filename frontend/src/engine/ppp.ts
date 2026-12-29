// Serial line protocol: HDLC / PPP encapsulation must match on both ends, and PPP
// authentication (CHAP / PAP) must succeed, or the line protocol stays down.
// CHAP: the authenticating router looks up the peer's hostname in its own
// "username <peer> password <p>" list; the peer answers with the password it has
// for the authenticator's hostname. Both passwords must be the same.
// PAP: the peer sends "ppp pap sent-username <u> password <p>"; the authenticator
// must have "username <u> password <p>". The first method listed is used.
import type { Device, Iface } from './types';
import { hostOf } from './devices';

const encOf = (i: Iface) => i.encap ?? 'hdlc';

function authProblem(auth: Device, ai: Iface, peer: Device, pi: Iface): string | undefined {
  const m = ai.pppAuth?.[0];
  if (!m) return undefined;
  const tag = `PPP ${m.toUpperCase()} authentication failed (${auth.name} ${ai.name} checks ${peer.name})`;
  if (m === 'chap') {
    const mine = auth.ios?.users.find((u) => u.name === hostOf(peer));
    const theirs = peer.ios?.users.find((u) => u.name === hostOf(auth));
    if (!mine) return `${tag}: ${auth.name} needs "username ${peer.name} password ..." (the peer's hostname)`;
    if (!theirs) return `${tag}: ${peer.name} needs "username ${auth.name} password ..." with the same password`;
    if ((mine.password ?? '') !== (theirs.password ?? '')) return `${tag}: the passwords in "username ${peer.name}" on ${auth.name} and "username ${auth.name}" on ${peer.name} are different`;
    return undefined;
  }
  const sent = pi.papSent;
  if (!sent) return `${tag}: ${peer.name} ${pi.name} needs "ppp pap sent-username <name> password <password>"`;
  const u = auth.ios?.users.find((x) => x.name === sent.user);
  if (!u || (u.password ?? '') !== sent.password) return `${tag}: ${auth.name} has no "username ${sent.user} password ..." matching what ${peer.name} sends`;
  return undefined;
}

/** why the line protocol of a cabled serial link is down, if it is */
export function serialProtoProblem(a: Device, ai: Iface, b: Device, bi: Iface): string | undefined {
  const ea = encOf(ai);
  const eb = encOf(bi);
  if (ea !== eb) return `encapsulation mismatch: ${a.name} ${ai.name} uses ${ea.toUpperCase()}, ${b.name} ${bi.name} uses ${eb.toUpperCase()} - use the same encapsulation on both ends`;
  if (ea !== 'ppp') return undefined;
  return authProblem(a, ai, b, bi) ?? authProblem(b, bi, a, ai);
}
