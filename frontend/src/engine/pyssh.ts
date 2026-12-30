// SSH sessions of a Python program (netmiko): the real CLI session over the simulated network.
import type { Topology } from './types';
import { Session } from './cli/session';

const open = new Map<number, Session>();
let n = 0;
export type SshAsk = { do: 'open' | 'cmd' | 'enable' | 'close'; id?: number; host?: string; user?: string; pw?: string; line?: string | null; secret?: string };
export type SshReply = { id?: number; dev?: string; text?: string; prompt?: string; error?: string; kind?: 'timeout' | 'auth' };
const busy = (s: Session) => (s.remote ?? s).pending.length > 0;

export function pySsh(topo: Topology, from: string, q: SshAsk): SshReply {
  if (q.do === 'open') {
    if (!q.user || !q.pw) return { error: 'username and password are needed', kind: 'auth' };
    const s = new Session(topo, from);
    const t = s.input(`ssh -l ${q.user} ${q.host}`).text;
    const why = t.split('\n').map((x) => x.replace(/^! PacketShala( hint)?: /, '').replace(/^% /, '').trim()).filter((x) => x && !x.startsWith('Trying')).join('; ');
    if (!s.pending.length) return { error: `TCP connection to device failed. Device settings: cisco_ios ${q.host}:22. ${why}`, kind: 'timeout' };
    s.input(q.pw);
    if (!s.remote) return { error: `Authentication to device failed. Common causes: invalid username and password. Device settings: cisco_ios ${q.host}:22`, kind: 'auth' };
    s.input('terminal length 0');
    open.set(++n, s);
    return { id: n, dev: s.remote.d.id };
  }
  const s = open.get(q.id!);
  if (!s?.remote) return { error: 'Socket is closed' };
  if (q.do === 'close') {
    s.remote.closed = true;
    s.remote = null;
    open.delete(q.id!);
    return {};
  }
  if (q.do === 'enable') {
    if (/#\s*$/.test(s.prompt())) return {};
    s.input('enable');
    if (busy(s)) s.input(q.secret ?? '');
    while (busy(s)) s.input('');
    return /#\s*$/.test(s.prompt()) ? {} : { error: 'Failed to enter enable mode. Please ensure you pass the \'secret\' argument to ConnectHandler.' };
  }
  const text = q.line ? s.input(q.line).text : '';
  while (q.line && busy(s)) s.input(''); // "Destination filename [startup-config]?"
  return { text: text.replace(/\n+$/, ''), prompt: s.remote ? s.prompt().trim() : '' };
}
/** a program has ended: its sessions end too */
export function closeSsh(ids: number[]): void {
  for (const i of ids) {
    const s = open.get(i);
    if (s?.remote) s.remote.closed = true;
    open.delete(i);
  }
}
