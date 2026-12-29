// E-mail between simulated devices: SMTP (TCP 25) carries mail to a server and between
// servers, POP3 (TCP 110) fetches it from the mailbox. The mail server of another domain
// is found with the MX record in DNS.
import type { Device, MailMsg, MailService, SimStep, Topology } from './types';
import { appRequest } from './sim';
import { CLOSE, pop3, smtp, type Line } from './talk';
import { dnsQuery, dnsResolve } from './services';

export interface MailResult {
  ok: boolean;
  reason?: string;
  steps: SimStep[];
  count?: number; // messages that were fetched
  via?: string[]; // mail servers on the way
}

export const emptyMail = (): MailService => ({ enabled: false, domain: '', users: [], boxes: {} });
const ADDRESS = /^([^\s@]+)@([^\s@]+)$/;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** TCP connection to a mail server given by name or address */
function connect(topo: Topology, from: string, server: string, port: 25 | 110, steps: SimStep[], talk: (dev: Device) => Line[]): { dev?: Device; mail?: MailService; reason?: string } {
  const app = port === 25 ? 'SMTP' : 'POP3';
  const dns = dnsResolve(topo, from, server.trim());
  steps.push(...dns.steps);
  if (!dns.ok) return { reason: `The name of the mail server ${server} cannot be resolved: ${dns.reason}` };
  const r = appRequest(topo, from, dns.ip!, 'tcp', port, app);
  if (r.ok && r.device?.services?.mail?.enabled) r.say?.([...talk(r.device), ...CLOSE]);
  steps.push(...r.steps);
  if (!r.ok || !r.device) return { reason: `No ${app} connection to ${server} (TCP ${port}): ${r.reason}` };
  if (!r.device.services?.mail?.enabled) return { reason: `${r.device.name} does not run a mail server` };
  return { dev: r.device, mail: r.device.services.mail };
}

/** a server has accepted a message: put it into a mailbox or pass it to the server of the other domain */
function deliver(topo: Topology, srv: Device, m: MailMsg, steps: SimStep[], via: string[]): string | undefined {
  const mail = srv.services!.mail!;
  via.push(srv.name);
  const [, user, domain] = ADDRESS.exec(m.to)!;
  if (same(domain, mail.domain)) {
    const u = mail.users.find((x) => same(x.name, user));
    if (!u) return `550 ${srv.name}: user "${user}" does not exist in ${mail.domain}`;
    (mail.boxes[u.name] = mail.boxes[u.name] || []).push({ ...m });
    return undefined;
  }
  if (via.length > 1) return `550 ${srv.name}: ${domain} is not my domain (${mail.domain || 'no domain set'}). The MX record points to the wrong server.`;
  // another domain: ask DNS for its mail server, lowest preference first
  const q = dnsQuery(topo, srv.id, domain, 'MX');
  steps.push(...q.steps);
  const mx = q.records
    .filter((r) => r.type === 'MX')
    .map((r) => {
      const p = r.value.trim().split(/\s+/);
      return p.length > 1 ? { pref: Number(p[0]) || 0, host: p[1] } : { pref: 0, host: p[0] };
    })
    .sort((a, b) => a.pref - b.pref);
  if (!q.ok) return `${srv.name} cannot look up the mail server of ${domain}: ${q.reason}`;
  if (!mx.length) return `${srv.name} finds no mail server for ${domain}: the DNS server ${q.server} has no MX record for it`;
  let why = '';
  for (const x of mx) {
    const c = connect(topo, srv.id, x.host, 25, steps, () => smtp(m));
    if (c.dev) return deliver(topo, c.dev, m, steps, via);
    why = c.reason!;
  }
  return why;
}

export function sendMail(topo: Topology, devId: string, msg: { to: string; subject: string; body: string }): MailResult {
  const c = topo.devices[devId]?.mail;
  const steps: SimStep[] = [];
  const no = (reason: string): MailResult => ({ ok: false, reason, steps });
  if (!c?.email || !c.outgoing) return no('Set up the account first: your e-mail address and the outgoing (SMTP) server.');
  if (!ADDRESS.test(c.email.trim())) return no(`"${c.email}" is not an e-mail address (name@domain).`);
  if (!ADDRESS.test(msg.to.trim())) return no(`"${msg.to}" is not an e-mail address (name@domain).`);
  const allowed = (x: Device) => x.services!.mail!.users.some((y) => same(y.name, c.user) && y.password === c.password);
  const s = connect(topo, devId, c.outgoing, 25, steps, (x) => smtp({ from: c.email.trim(), to: msg.to.trim(), subject: msg.subject }, allowed(x)));
  if (!s.dev || !s.mail) return no(s.reason!);
  const u = s.mail.users.find((x) => same(x.name, c.user));
  if (!u || u.password !== c.password) return no(`535 ${s.dev.name}: wrong user name or password for "${c.user}"`);
  const m: MailMsg = { from: c.email.trim(), to: msg.to.trim(), subject: msg.subject, body: msg.body };
  const via: string[] = [];
  const err = deliver(topo, s.dev, m, steps, via);
  if (err) return { ok: false, reason: err, steps, via };
  c.sent.push(m);
  topo.rev++;
  return { ok: true, steps, via };
}

export function fetchMail(topo: Topology, devId: string): MailResult {
  const c = topo.devices[devId]?.mail;
  const steps: SimStep[] = [];
  const no = (reason: string): MailResult => ({ ok: false, reason, steps });
  if (!c?.incoming || !c.user) return no('Set up the account first: user name, password and the incoming (POP3) server.');
  const s = connect(topo, devId, c.incoming, 110, steps, (x) => {
    const u = x.services!.mail!.users.find((y) => same(y.name, c.user));
    return pop3(c.user, u && u.password === c.password ? (x.services!.mail!.boxes[u.name] ?? []).length : undefined);
  });
  if (!s.dev || !s.mail) return no(s.reason!);
  const u = s.mail.users.find((x) => same(x.name, c.user));
  if (!u || u.password !== c.password) return no(`-ERR ${s.dev.name}: wrong user name or password for "${c.user}"`);
  const box = s.mail.boxes[u.name] || [];
  c.inbox.push(...box);
  delete s.mail.boxes[u.name];
  topo.rev++;
  return { ok: true, count: box.length, steps };
}
