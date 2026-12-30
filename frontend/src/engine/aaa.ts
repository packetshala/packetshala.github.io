// AAA: device login with method lists, RADIUS and TACACS+ servers.
// The router sends the user name and password to the server with a real simulated
// packet, so routing, ACLs, a wrong shared key or an unknown client address all
// have the effect they have on a real network: no valid answer, next method.
import { name, radiusBody, record, silence, tacacs } from './talk';
import type { AaaConfig, AaaServer, Device, Topology } from './types';
import { findIface } from './devices';
import { appRequest } from './sim';
import { lineOf } from './cli/lines';
import { pwOk } from './md5crypt';
import { debugging, debugLine, logMessage } from './console';
import { netTime } from './time';

export function aaaOf(d: Device): AaaConfig {
  const ios = d.ios!;
  return (ios.aaa = ios.aaa || { servers: [], groups: [], login: {} });
}

export type LineKind = 'con' | 'vty' | 'aux';

/** method list used by a line: null = the line does not ask for a login */
export function lineMethods(d: Device, kind: LineKind, no = 0): { methods: string[]; list: string } | null {
  const ios = d.ios!;
  const line = kind === 'aux' ? undefined : lineOf(ios, kind, no);
  if (!ios.aaaNewModel) {
    if (!line || line.login === 'none') return null;
    return line.login === 'local' ? { methods: ['local'], list: '' } : { methods: ['line'], list: '' };
  }
  const name = line?.aaaList ?? 'default';
  const m = ios.aaa?.login[name];
  if (m) return m[0] === 'none' ? null : { methods: m, list: name };
  if (name !== 'default') return { methods: [], list: name };
  // "aaa new-model" without a default list: VTY lines use the local users, the console is open
  return kind === 'vty' ? { methods: ['local'], list: 'default' } : null;
}

/** "aaa authentication enable default ...": the methods of the enable command, when they are configured */
export function enableMethods(d: Device): string[] | undefined {
  return d.ios!.aaaNewModel ? d.ios!.aaa?.enable : undefined;
}

/** the prompt of the first method: "enable" and "line" ask for a password only */
export function asksUser(methods: string[]): boolean {
  return !(methods[0] === 'enable' || methods[0] === 'line');
}

export function serversOf(d: Device, method: string): AaaServer[] {
  const a = d.ios!.aaa;
  if (!a) return [];
  const g = method.replace(/^group /, '');
  if (g === 'radius' || g === 'tacacs+') return a.servers.filter((s) => s.kind === g);
  const grp = a.groups.find((x) => x.name === g);
  return (grp?.servers || []).map((n) => a.servers.find((s) => s.kind === grp!.kind && s.name === n)).filter((x): x is AaaServer => !!x);
}

export interface ServerAnswer {
  answer: 'accept' | 'reject' | 'none';
  why?: string;
}

/** one authentication request to one server */
export function askServer(topo: Topology, d: Device, s: AaaServer, user: string, pw: string): ServerAnswer {
  const a: Partial<AaaConfig> = d.ios?.aaa ?? {}; // an access point has no AAA settings of its own
  const radius = s.kind === 'radius';
  const proto = radius ? 'RADIUS' : 'TACACS+';
  const ctr = ((d.runtime.aaa = d.runtime.aaa || {})[s.name] ??= { req: 0, ok: 0, no: 0, to: 0 });
  const none = (why: string): ServerAnswer => {
    ctr.to++;
    return { answer: 'none', why };
  };
  ctr.req++;
  if (!s.ip) return none(`${proto} server ${s.name} has no address ("address ipv4 ...")`);
  const key = s.key ?? (radius ? a.radiusKey : a.tacacsKey);
  const srcIf = radius ? a.radiusSource : a.tacacsSource;
  const source = srcIf ? findIface(d, srcIf)?.ip : undefined;
  const port = s.port ?? (radius ? 1645 : 49);
  const r = appRequest(topo, d.id, s.ip, radius ? 'udp' : 'tcp', port, proto, { source });
  if (radius) name(r.ask, 'RADIUS Access-Request', { note: user, body: radiusBody(user, r.srcSeen ?? source ?? '') });
  if (!r.ok || !r.device) record(r.steps);
  if (!r.ok || !r.device) return none(`${proto} server ${s.ip} did not answer: ${r.reason}`);
  const svc = r.device.services?.aaa;
  const quiet = (why: string) => {
    silence(r, r.device!, why);
    record(r.steps);
  };
  if (!svc?.enabled) return none(`the AAA service is off on ${r.device.name}`);
  const log = (t: string) => (svc.log = [...(svc.log || []).slice(-99), `${new Date().toLocaleTimeString()} ${t}`]);
  const from = r.srcSeen ?? '';
  const cl = svc.clients.find((c) => c.ip === from && c.type === s.kind);
  if (!cl) {
    log(`${proto} request from ${from} ignored: not in the client list`);
    quiet(`${r.device.name} ignores the request: ${from} is not in its client list`);
    return none(`${r.device.name} has no ${proto} client with the address ${from}, so it ignores the request`);
  }
  if ((cl.key || '') !== (key || '')) {
    log(`${proto} request from ${from} (${cl.name}) ignored: shared secret does not match`);
    quiet(`${r.device.name} ignores the request: the shared key is not the same`);
    return none(`the shared key of ${d.name} and the secret on ${r.device.name} are different`);
  }
  const u = svc.users.find((x) => x.name === user);
  const ok = !!u && u.password === pw;
  log(`${proto} ${ok ? 'ACCEPT' : 'REJECT'} user "${user}" from ${cl.name} (${from})`);
  ctr[ok ? 'ok' : 'no']++;
  if (radius) name(r.answer, ok ? 'RADIUS Access-Accept' : 'RADIUS Access-Reject', { note: ok ? 'let the user in' : 'refuse the user', body: [['Code', ok ? 'Access-Accept (2)' : 'Access-Reject (3)'], ...(ok ? [['Service-Type', 'Login (1)'] as [string, string]] : [])] });
  else r.say?.(tacacs(user, ok));
  record(r.steps);
  return ok ? { answer: 'accept' } : { answer: 'reject', why: u ? 'wrong password' : `the server has no user "${user}"` };
}

export interface LoginResult {
  ok: boolean;
  method?: string;
  priv: boolean; // level 15: straight to privileged mode
  level?: number; // privilege level of the user, when it has one
  hints: string[]; // what happened (PacketShala explanation)
}

/** try the methods in order; the next one is used only when a method gives no answer */
export function authenticate(topo: Topology, d: Device, kind: LineKind, user: string, pw: string, no = 0, enable?: { methods: string[]; level: number }): LoginResult {
  const ios = d.ios!;
  const plan = enable ? { methods: enable.methods, list: 'enable' } : lineMethods(d, kind, no);
  const line = lineOf(ios, kind, no);
  const hints: string[] = [];
  if (!plan) return { ok: true, priv: false, hints };
  const say = (t: string) => debugging(d, 'aaa authentication') && debugLine(topo, d, t);
  say(`AAA/BIND(00000005): Bind i/f`);
  say(`AAA/AUTHEN/${enable ? 'ENABLE' : 'LOGIN'} (00000005): Pick method list '${plan.list || 'default'}'`);
  if (!plan.methods.length) hints.push(`the line uses the list "${plan.list}", but there is no "aaa authentication login ${plan.list} ..."`);
  for (const m of plan.methods) {
    say(`AAA/AUTHEN/LOGIN (00000005): Method=${m.toUpperCase()}`);
    if (m === 'none') return { ok: true, method: m, priv: false, hints };
    if (m === 'enable' || m === 'line') {
      const lvl = enable && enable.level < 15 ? ios.enableLevels?.[enable.level] : undefined;
      const want = m === 'line' ? line.password : lvl ? (lvl.secret ?? lvl.password) : (ios.enableSecret ?? ios.enablePassword);
      if (!want) {
        hints.push(m === 'line' ? 'the line has no password' : 'no enable secret is set');
        continue;
      }
      return { ok: pwOk(want, pw), method: m, priv: false, hints: pwOk(want, pw) ? hints : [...hints, `wrong ${m} password`] };
    }
    if (m === 'local' || m === 'local-case') {
      const u = ios.users.find((x) => (m === 'local' ? x.name.toLowerCase() === user.toLowerCase() : x.name === user));
      const max = ios.aaaNewModel ? ios.aaa?.maxFail : undefined;
      if (u && max && d.runtime.lock?.[u.name]?.at !== undefined) return { ok: false, method: m, priv: false, hints: [...hints, `user "${u.name}" is locked after too many wrong passwords ("clear aaa local user lockout username ${u.name}")`] };
      if (!u) {
        hints.push(`${d.name} has no local user "${user}"`);
        if (ios.aaaNewModel) continue; // unknown user = no answer, a wrong password is final
        return { ok: false, method: m, priv: false, hints };
      }
      if (!pwOk(u.password, pw)) {
        if (max) {
          const l = ((d.runtime.lock = d.runtime.lock ?? {})[u.name] ??= { n: 0 });
          if (++l.n >= max && u.privilege < 15) {
            l.at = netTime(topo);
            logMessage(topo, d, `%AAA-5-USER_LOCKED: User ${u.name} locked out on authentication failure`);
          }
        }
        return { ok: false, method: m, priv: false, hints: [...hints, 'wrong password for the local user'] };
      }
      delete d.runtime.lock?.[u.name];
      // with AAA the privilege level of the user counts only after "aaa authorization exec default local"
      const own = u.privilege !== 1;
      const use = own && (!ios.aaaNewModel || (kind === 'vty' && !!ios.aaa?.exec?.includes('local')));
      if (own && !use && kind === 'vty') hints.push(`privilege ${u.privilege} of a local user needs "aaa authorization exec default local" when "aaa new-model" is on`);
      return { ok: true, method: m, priv: use && u.privilege >= 15, level: use ? u.privilege : undefined, hints };
    }
    if (m.startsWith('group ')) {
      const list = serversOf(d, m);
      if (!list.length) hints.push(`"${m}" has no server`);
      for (const s of list) {
        // RADIUS has no enable command: the router asks for the user $enab15$
        const r = askServer(topo, d, s, enable && s.kind === 'radius' ? `$enab${enable.level}$` : user, pw);
        if (r.answer === 'accept') {
          if (ios.aaa?.acct) account(topo, d, s, user, 'start');
          return { ok: true, method: m, priv: false, hints };
        }
        if (r.answer === 'reject') return { ok: false, method: m, priv: false, hints: [...hints, `${s.kind === 'radius' ? 'RADIUS' : 'TACACS+'} server ${s.ip}: ${r.why}`] };
        hints.push(r.why!);
      }
    }
  }
  return { ok: false, priv: false, hints };
}

/** "aaa accounting exec default start-stop group ...": the server writes who logged in */
function account(topo: Topology, d: Device, s: AaaServer, user: string, what: 'start' | 'stop') {
  const r = s.ip ? appRequest(topo, d.id, s.ip, s.kind === 'radius' ? 'udp' : 'tcp', s.port ?? (s.kind === 'radius' ? 1645 : 49), 'AAA', { commit: false }) : undefined;
  const svc = r?.ok ? r.device?.services?.aaa : undefined;
  if (svc) svc.log = [...(svc.log || []).slice(-99), `${new Date().toLocaleTimeString()} accounting ${what}: user "${user}" exec session on ${d.name}`];
}

/** "group radius local enable" -> ["group radius", "local", "enable"]; undefined = not valid */
export function parseMethods(text: string): string[] | undefined {
  const w = text.trim().split(/\s+/);
  const out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    const x = w[i].toLowerCase();
    if (x === 'group') {
      const g = w[++i];
      if (!g) return undefined;
      out.push(`group ${/^radius$/i.test(g) ? 'radius' : /^tacacs\+?$/i.test(g) ? 'tacacs+' : g}`);
    } else if (['local', 'local-case', 'enable', 'line', 'none', 'if-authenticated'].includes(x)) out.push(x);
    else return undefined;
  }
  return out.length && out.length <= 4 ? out : undefined;
}
