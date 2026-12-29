// What the programs say to each other after the first packet: the messages of Telnet, SSH,
// TFTP, FTP, SMTP, POP3, RADIUS, TACACS+, NTP, HTTP ... with their fields.
import type { SimMsg, SimStep } from './types';

export type Body = [string, string | number][];
/** one message in an open connection. by: c = the side that has started it, s = the other side */
export interface Line {
  by: 'c' | 's';
  title: string;
  proto?: string;
  note?: string;
  body?: Body;
  flags?: string;
  done?: string; // text of the last step, at the receiver
}
const c = (title: string, x: Omit<Line, 'by' | 'title'> = {}): Line => ({ by: 'c', title, ...x });
const s = (title: string, x: Omit<Line, 'by' | 'title'> = {}): Line => ({ by: 's', title, ...x });

// ---------------------------------------------------------------------------
// packets nobody has asked for in a terminal (Syslog, RADIUS, automatic DHCP): who listens gets them
// ---------------------------------------------------------------------------
let box: SimStep[] | undefined;
export const record = (steps: SimStep[]) => void box?.push(...steps);
export const recording = (): boolean => !!box;
export function listen<T>(f: () => T): { result: T; steps: SimStep[] } {
  const old = box;
  const mine: SimStep[] = (box = []);
  try {
    return { result: f(), steps: mine };
  } finally {
    box = old;
  }
}

/** give a message its real name and fields */
export function name(m: SimMsg | undefined, title: string, x: { proto?: string; note?: string; body?: Body } = {}) {
  if (!m) return;
  m.title = title;
  if (x.proto) m.proto = x.proto;
  if (x.note !== undefined) m.note = x.note;
  if (x.body) m.body = x.body;
}
/** the server gets the request but gives no answer */
export function silence(r: { steps: SimStep[]; answer?: SimMsg }, at: { id: string; name: string }, why: string) {
  const k = r.steps.findIndex((x) => x.msg === r.answer);
  const last = r.steps[k - 1];
  if (k > 0) r.steps.splice(k);
  r.steps.push({ ...last, kind: 'drop', status: 'drop', device: at.id, deviceName: at.name, linkId: undefined, to: undefined, wires: undefined, text: `DROPPED: ${why}` });
}

// ---------------------------------------------------------------------------
// end of a TCP connection
// ---------------------------------------------------------------------------
export const CLOSE: Line[] = [c('TCP FIN, ACK', { proto: 'TCP', flags: 'FIN, ACK', note: 'I am done' }), s('TCP FIN, ACK', { proto: 'TCP', flags: 'FIN, ACK', note: 'me too' }), c('TCP ACK', { proto: 'TCP', flags: 'ACK', note: 'the connection is closed' })];

// ---------------------------------------------------------------------------
// remote login
// ---------------------------------------------------------------------------
export interface Login {
  user?: string; // undefined: the line asks only for a password
  pw: string;
  host: string;
  ok: boolean;
}
export const telnetAsk = (l: Login): Line[] => [
  s('Telnet: options', { note: 'echo, terminal type', body: [['IAC WILL', 'Echo (1)'], ['IAC WILL', 'Suppress Go Ahead (3)'], ['IAC DO', 'Terminal Type (24)']] }),
  ...(l.user !== undefined ? [s('Telnet: "Username:"', { body: [['Data', 'User Access Verification / Username:']] }), c('Telnet: the user name', { note: `"${l.user}" in clear text`, body: [['Data', l.user]] })] : []),
  s('Telnet: "Password:"', { body: [['Data', 'Password:']] }),
  c('Telnet: the password', { note: `"${l.pw}" in clear text!`, body: [['Data', l.pw], ['Attention', 'everybody on the way can read it: use SSH']] }),
];
export const telnetEnd = (l: Login): Line[] => [s(l.ok ? 'Telnet: the prompt' : 'Telnet: login failed', { note: l.ok ? `${l.host}>` : '% Login invalid', body: [['Data', l.ok ? `${l.host}>` : '% Login invalid']] })];
export const telnetOpen = (host: string): Line[] => [s('Telnet: options', { note: 'echo, terminal type' }), s('Telnet: the prompt', { note: `${host}> (no login is asked for)` })];

export const sshStart = (server: string): Line[] => [
  s('SSH: version', { note: 'SSH-2.0-Cisco-1.25', body: [['Protocol', 'SSH-2.0-Cisco-1.25']] }),
  c('SSH: version', { note: 'SSH-2.0-PacketShala', body: [['Protocol', 'SSH-2.0-PacketShala']] }),
  c('SSH: key exchange init', { note: 'which methods do you know?', body: [['Key exchange', 'diffie-hellman-group14-sha1'], ['Host key', 'ssh-rsa'], ['Encryption', 'aes128-ctr, aes256-ctr'], ['Integrity', 'hmac-sha2-256']] }),
  s('SSH: key exchange init', { note: 'these I know too' }),
  c('SSH: Diffie-Hellman, my half', { note: 'the secret itself is never sent' }),
  s('SSH: Diffie-Hellman, my half and host key', { note: `the RSA key proves: I am ${server}` }),
  c('SSH: new keys', { note: 'from now on everything is encrypted' }),
];
export const sshAsk = (): Line[] => [c('SSH: user name and password', { note: 'encrypted, nobody on the way can read them', body: [['Encrypted packet', 'the login cannot be read here']] })];
export const sshEnd = (ok: boolean): Line[] => [s(ok ? 'SSH: login accepted' : 'SSH: login refused', { note: 'encrypted', body: [['Encrypted packet', ok ? 'the prompt of the device' : 'permission denied']] })];

// ---------------------------------------------------------------------------
// files
// ---------------------------------------------------------------------------
export interface Transfer {
  file: string;
  size: number;
  up: boolean; // the client sends the file
  user?: string;
  pw?: string;
  ok?: boolean; // the login was accepted
}
/** TFTP: blocks of 512 bytes, every block is acknowledged; the first two messages exist already */
export function tftp(r: { ask?: SimMsg; answer?: SimMsg; say?: (l: Line[]) => void }, t: Transfer) {
  const n = Math.floor(t.size / 512) + 1;
  const end = t.size % 512;
  const data = (k: number): Pick<Line, 'title' | 'note' | 'body'> => ({ title: `TFTP data, block ${k}`, note: k === n ? `${end} bytes: less than 512, so this is the last one` : '512 bytes', body: [['Opcode', 'Data (3)'], ['Block', k], ['Data', `${k === n ? end : 512} bytes`]] });
  const ack = (k: number): Pick<Line, 'title' | 'body'> => ({ title: `TFTP acknowledgment ${k}`, body: [['Opcode', 'Acknowledgment (4)'], ['Block', k]] });
  name(r.ask, t.up ? 'TFTP write request' : 'TFTP read request', { note: t.file, body: [['Opcode', t.up ? 'Write Request (2)' : 'Read Request (1)'], ['File', t.file], ['Mode', 'octet']] });
  const [me, you] = t.up ? (['c', 's'] as const) : (['s', 'c'] as const);
  const l: Line[] = [];
  if (t.up) {
    name(r.answer, 'TFTP acknowledgment 0', { note: 'go ahead', body: ack(0).body });
    l.push({ by: me, ...data(1) }, { by: you, ...ack(1) });
  } else {
    const d = data(1);
    name(r.answer, d.title, { note: d.note, body: d.body });
    l.push({ by: you, ...ack(1) });
  }
  if (n > 1) l.push({ by: me, ...data(n), note: `${n > 2 ? `blocks 2 to ${n - 1} go the same way. ` : ''}${data(n).note}` }, { by: you, ...ack(n) });
  r.say?.(l);
}
/** a file the TFTP server does not have */
export const tftpError = (r: { ask?: SimMsg; answer?: SimMsg }, file: string) => {
  name(r.ask, 'TFTP read request', { note: file, body: [['Opcode', 'Read Request (1)'], ['File', file], ['Mode', 'octet']] });
  name(r.answer, 'TFTP error 1', { note: 'File not found', body: [['Opcode', 'Error (5)'], ['Code', '1 (File not found)']] });
};

export const ftpLogin = (t: Pick<Transfer, 'user' | 'pw' | 'ok'>): Line[] => [
  s('FTP: 220 ready', { note: 'control connection, port 21' }),
  c('FTP: USER', { note: t.user, body: [['Command', `USER ${t.user ?? 'anonymous'}`]] }),
  s('FTP: 331 password required'),
  c('FTP: PASS', { note: `"${t.pw ?? ''}" in clear text!`, body: [['Command', `PASS ${t.pw ?? ''}`], ['Attention', 'FTP does not encrypt anything']] }),
  s(t.ok === false ? 'FTP: 530 login incorrect' : 'FTP: 230 logged in'),
];
export const ftpFile = (t: Transfer): Line[] => [
  c('FTP: PASV', { note: 'which port for the data?' }),
  s('FTP: 227 passive mode', { note: 'a second connection carries the data' }),
  c(`FTP: ${t.up ? 'STOR' : 'RETR'}`, { note: t.file, body: [['Command', `${t.up ? 'STOR' : 'RETR'} ${t.file}`]] }),
  { by: t.up ? 'c' : 's', title: 'FTP data', note: `${t.file}, ${t.size} bytes`, body: [['Data', `${t.size} bytes, in clear text`]] },
  s('FTP: 226 transfer complete'),
];
export const sshFile = (t: Transfer): Line[] => [{ by: t.up ? 'c' : 's', title: 'SSH: the file', note: `${t.size} bytes, encrypted`, body: [['Encrypted packets', `${t.file}, ${t.size} bytes`]] }, { by: t.up ? 's' : 'c', title: 'SSH: received', note: 'encrypted' }];

// ---------------------------------------------------------------------------
// mail
// ---------------------------------------------------------------------------
export const smtp = (m: { from: string; to: string; subject: string }, ok = true): Line[] => [
  s('SMTP: 220 ready'),
  c('SMTP: HELO', { body: [['Command', 'HELO']] }),
  c('SMTP: MAIL FROM', { note: m.from, body: [['Command', `MAIL FROM:<${m.from}>`]] }),
  c('SMTP: RCPT TO', { note: m.to, body: [['Command', `RCPT TO:<${m.to}>`]] }),
  ...(ok ? [c('SMTP: DATA, the e-mail', { note: m.subject, body: [['From', m.from], ['To', m.to], ['Subject', m.subject]] as Body }), s('SMTP: 250 OK')] : [s('SMTP: 550 refused')]),
];
export const pop3 = (user: string, count: number | undefined): Line[] => [
  s('POP3: +OK ready'),
  c('POP3: USER and PASS', { note: `${user}, in clear text` }),
  ...(count === undefined ? [s('POP3: -ERR login failed')] : [s('POP3: +OK'), c('POP3: LIST and RETR'), s('POP3: the messages', { note: `${count} ${count === 1 ? 'message' : 'messages'}` }), c('POP3: QUIT')]),
];

// ---------------------------------------------------------------------------
// login servers
// ---------------------------------------------------------------------------
export const radiusBody = (user: string, nas: string): Body => [['Code', 'Access-Request (1)'], ['User-Name', user], ['User-Password', 'hidden with the shared key (MD5)'], ['NAS-IP-Address', nas], ['NAS-Port-Type', 'Virtual (5)'], ['Service-Type', 'Login (1)']];
export const tacacs = (user: string, ok: boolean): Line[] => [
  c('TACACS+: authentication START', { note: user, body: [['Version', '0xc0'], ['Type', 'Authentication (1)'], ['Action', 'Login'], ['User', `${user} (the whole body is encrypted)`]] }),
  s('TACACS+: REPLY, get password', { body: [['Status', 'GETPASS (5)']] }),
  c('TACACS+: CONTINUE, the password', { note: 'encrypted', body: [['Password', 'encrypted with the shared key']] }),
  s(ok ? 'TACACS+: REPLY, PASS' : 'TACACS+: REPLY, FAIL', { body: [['Status', ok ? 'PASS (1)' : 'FAIL (2)']] }),
];
