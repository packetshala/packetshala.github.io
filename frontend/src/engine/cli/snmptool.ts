// The SNMP tools of a PC: snmpget, snmpgetnext, snmpwalk, snmpbulkwalk, snmpset, snmptranslate
// (the syntax and the output are the ones of the net-snmp tools).
import type { Session } from './session';
import { dnsResolve } from '../services';
import { isIp } from '../ip';
import { OBJECTS, oidName, parseOid, snmpRequest, valueText, type SnmpAsk, type SnmpOp, type SnmpReply } from '../snmp';

export const SNMP_TOOLS = ['snmpget', 'snmpgetnext', 'snmpwalk', 'snmpbulkwalk', 'snmpbulkget', 'snmpset', 'snmptranslate'];
const USAGE = (t: string) => `USAGE: ${t} [OPTIONS] AGENT ${t === 'snmpset' ? 'OID TYPE VALUE [OID TYPE VALUE]...' : t.includes('walk') ? '[OID]' : 'OID [OID]...'}

  -v 1|2c|3             version of SNMP
  -c COMMUNITY          the community (version 1 and 2c)
  -u USER -l LEVEL      user and level: noAuthNoPriv, authNoPriv, authPriv (version 3)
  -a MD5|SHA -A PASS    authentication
  -x DES|AES -X PASS    encryption${t === 'snmpset' ? '\n  TYPE: i = number, s = text' : ''}
Example: ${t === 'snmpset' ? 'snmpset -v 2c -c private 192.168.1.1 sysLocation.0 s "Room 5"' : `${t} -v 2c -c public 192.168.1.1 ${t.includes('walk') ? 'interfaces' : 'sysName.0'}`}`;

/** the lines of a result: "SNMPv2-MIB::sysName.0 = STRING: R1" */
export function snmpLines(r: SnmpReply, numeric = false): string[] {
  const of = (oid: string) => (numeric ? `.${oid}` : oidName(oid));
  return r.vars.map((v) =>
    v.obj ? `${of(v.oid)} = ${v.obj.value === '' ? '""' : `${v.obj.type}: ${numeric && v.obj.names ? v.obj.value : valueText(v.obj)}`}` : `${of(v.oid)} = ${v.err === 'endOfMibView' ? 'No more variables left in this MIB View (It is past the end of the MIB tree)' : v.err === 'noSuchInstance' ? 'No Such Instance currently exists at this OID' : 'No Such Object available on this agent at this OID'}`,
  );
}

export function runSnmp(s: Session, line: string, out: string[]) {
  // "Room 5" is one word
  const words = (line.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'));
  const tool = words.shift()!.toLowerCase();
  const ask: SnmpAsk = { version: '2c' };
  const rest: string[] = [];
  let version = false;
  let numeric = false;
  const LEVELS = { noauthnopriv: 'noAuthNoPriv', authnopriv: 'authNoPriv', authpriv: 'authPriv' } as const;
  while (words.length) {
    const w = words.shift()!;
    const m = /^-([vculaAxXO])(.*)$/.exec(w);
    if (!m || rest.length > 1) {
      if (w === '-h' || w === '--help') return void out.push(USAGE(tool));
      rest.push(w);
      continue;
    }
    const v = m[2] || words.shift() || '';
    if (m[1] === 'v') {
      if (!['1', '2c', '3'].includes(v)) return void out.push(`Invalid version specified after -v flag: ${v}`, USAGE(tool));
      ask.version = v as '1';
      version = true;
    } else if (m[1] === 'c') ask.community = v;
    else if (m[1] === 'u') ask.user = v;
    else if (m[1] === 'l') {
      ask.level = LEVELS[v.toLowerCase() as 'authpriv'];
      if (!ask.level) return void out.push(`Invalid security level specified after -l flag: ${v}`);
    } else if (m[1] === 'a') ask.auth = v;
    else if (m[1] === 'A') ask.authKey = v;
    else if (m[1] === 'x') ask.priv = v;
    else if (m[1] === 'X') ask.privKey = v;
    else numeric = /n/.test(v);
  }
  if (tool === 'snmptranslate') {
    const oid = parseOid(rest[0] ?? '');
    if (!oid) return void out.push(rest[0] ? `Unknown Object Identifier (Sub-id not found: (top) -> ${rest[0]})` : 'USAGE: snmptranslate [-On] OID');
    return void out.push(numeric ? `.${oid}` : oidName(oid));
  }
  const [host, ...args] = rest;
  if (!host) return void out.push('No hostname specified.', USAGE(tool));
  if (!version && !ask.community && !ask.user) return void out.push(`${tool}: No community name specified.`, USAGE(tool));
  if (ask.version !== '3' && !ask.community) return void out.push(`${tool}: No community name specified.`);
  if (ask.version === '3' && !ask.user) return void out.push(`${tool}: No securityName specified`);
  if (!args.length && !tool.includes('walk')) return void out.push('Missing object name', USAGE(tool));
  let ip = host;
  if (!isIp(host)) {
    const r = dnsResolve(s.topo, s.d.id, host);
    if (!r.ok) return void out.push(`${tool}: Unknown host (${host}) (No such file or directory)`, `! PacketShala hint: ${r.reason}`);
    ip = r.ip!;
  }
  const oids: string[] = [];
  const values: { type: string; value: string }[] = [];
  const list = args.length ? args : ['mib-2'];
  for (let i = 0; i < list.length; i++) {
    const oid = parseOid(list[i]);
    if (!oid) return void out.push(`${list[i]}: Unknown Object Identifier (Sub-id not found: (top) -> ${list[i]})`, '! PacketShala: names that are known: system, interfaces, ifDescr, ifOperStatus, ipRouteTable ... or numbers like 1.3.6.1.2.1.1.5.0');
    oids.push(oid);
    if (tool !== 'snmpset') continue;
    const [type, value] = [list[++i], list[++i]];
    if (value === undefined) return void out.push(`${oidName(oid)}: Needs type and value`, USAGE(tool));
    if (!/^[iusxdnotab=]$/.test(type)) return void out.push(`${oidName(oid)}: Bad variable type (${type})`);
    values.push({ type, value });
  }
  const op: SnmpOp = tool === 'snmpset' ? 'set' : tool === 'snmpgetnext' ? 'next' : tool === 'snmpbulkget' ? 'bulk' : tool.includes('walk') ? 'walk' : 'get';
  if (tool.includes('bulk') && ask.version === '1') return void out.push(`${tool}: Cannot send V2 PDU on V1 session`);
  const r = snmpRequest(s.topo, s.d.id, ip, op, ask, oids, values);
  if (r.error) out.push(...(r.error.startsWith('Error') || r.error.startsWith('Timeout') ? r.error.split('\n') : [`${tool}: ${r.error}`]));
  else out.push(...snmpLines(r, numeric));
  if (r.why) out.push(`! PacketShala hint: ${r.why}`);
  s.lastSim = { title: `${tool} ${args[0] ?? ''} from ${s.d.name} to ${host}`, steps: r.steps, ok: r.ok, note: r.ok ? `${r.vars.length} value${r.vars.length === 1 ? '' : 's'}` : r.why ?? r.error };
}
export { OBJECTS };
