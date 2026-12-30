// SNMP: the MIB of a device, versions 1, 2c and 3, writing, views, traps, and the tools of a PC.
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { getState } from '../compute';
import { announce } from '../events';
import { listen } from '../talk';
import { cmpOid, mibOf, oidName, parseOid } from '../snmp';
import type { Topology } from '../types';

const at = (id: string, type: ScenarioSpec['devices'][number]['type']) => ({ id, type, x: 0, y: 0 });
const net = (r1: string, sw = '') =>
  buildScenario(
    {
      devices: [at('NMS', 'pc'), at('SW1', 'switch'), at('R1', 'router'), at('PC2', 'pc')],
      links: [['NMS', 'fa0', 'SW1', 'fa0/1'], ['SW1', 'g0/1', 'R1', 'g0/0'], ['R1', 'g0/1', 'PC2', 'fa0', 'copper-cross']],
      config: { R1: `interface g0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 10.0.1.1 255.255.255.0\n description to PC2\n no shutdown\n${r1}`, SW1: `interface vlan 1\n ip address 10.0.0.2 255.255.255.0\n no shutdown\n${sw}` },
      hosts: { NMS: { ip: '10.0.0.100', gw: '10.0.0.1' }, PC2: { ip: '10.0.1.10', gw: '10.0.1.1' } },
    },
    { strict: true },
  ).topo;
const pc = (t: Topology, id = 'NMS') => {
  const s = new Session(t, id);
  return (l: string) => s.input(l).text;
};
const V2 = '-v 2c -c public 10.0.0.1';

describe('OIDs', () => {
  it('names and numbers', () => {
    expect(parseOid('sysName.0')).toBe('1.3.6.1.2.1.1.5.0');
    expect(parseOid('.1.3.6.1.2.1.1.5.0')).toBe('1.3.6.1.2.1.1.5.0');
    expect(parseOid('IF-MIB::ifDescr.2')).toBe('1.3.6.1.2.1.2.2.1.2.2');
    expect(parseOid('nothing')).toBeUndefined();
    expect(oidName('1.3.6.1.2.1.2.2.1.8.1')).toBe('IF-MIB::ifOperStatus.1');
    expect(['1.10', '1.9', '1.2.3', '1.2'].sort(cmpOid)).toEqual(['1.2', '1.2.3', '1.9', '1.10']);
  });
});

describe('snmpget, snmpwalk, snmpset', () => {
  it('reads the real values of the device', () => {
    const t = net('snmp-server community public ro\nsnmp-server location Room 5\n');
    const run = pc(t);
    expect(run(`snmpget ${V2} sysName.0 sysLocation.0`)).toBe('SNMPv2-MIB::sysName.0 = STRING: R1\nSNMPv2-MIB::sysLocation.0 = STRING: Room 5');
    expect(run(`snmpwalk ${V2} ifOperStatus`)).toMatch(/^IF-MIB::ifOperStatus\.1 = INTEGER: up\(1\)\nIF-MIB::ifOperStatus\.2 = INTEGER: up\(1\)\nIF-MIB::ifOperStatus\.3 = INTEGER: down\(2\)/);
    applyConfig(t, 'R1', 'interface g0/1\n shutdown');
    expect(run(`snmpget ${V2} ifAdminStatus.2 ifOperStatus.2 ifAlias.2`)).toBe('IF-MIB::ifAdminStatus.2 = INTEGER: down(2)\nIF-MIB::ifOperStatus.2 = INTEGER: down(2)\nIF-MIB::ifAlias.2 = STRING: to PC2');
    expect(run(`snmpwalk ${V2} ipRouteTable`)).toMatch(/RFC1213-MIB::ipRouteDest\.10\.0\.0\.0 = IpAddress: 10\.0\.0\.0/);
    expect(run(`snmpwalk ${V2} system`).split('\n')).toHaveLength(7);
    expect(run(`snmpwalk ${V2} sysName.0`)).toBe('SNMPv2-MIB::sysName.0 = STRING: R1');
    expect(run(`snmpgetnext ${V2} sysName.0`)).toBe('SNMPv2-MIB::sysLocation.0 = STRING: Room 5');
    expect(run(`snmpget -On ${V2} sysName.0`)).toBe('.1.3.6.1.2.1.1.5.0 = STRING: R1');
    expect(run(`snmpget ${V2} sysName`)).toMatch(/No Such Instance|No Such Object/);
    expect(run('snmpget -v 1 -c public 10.0.0.1 sysName')).toMatch(/\(noSuchName\) There is no such variable name in this MIB\.\nFailed object: SNMPv2-MIB::sysName/);
    // the whole tree comes in the right order
    const all = mibOf(t, t.devices.R1).map((o) => o.oid);
    expect([...all].sort(cmpOid)).toEqual(all);
    expect(run(`snmpbulkwalk ${V2} mib-2`).split('\n').length).toBeGreaterThan(60);
  });

  it('counters grow with the traffic', () => {
    const t = net('snmp-server community public ro\n');
    const run = pc(t);
    const n = () => Number(/Counter32: (\d+)/.exec(run(`snmpget ${V2} ifOutOctets.2`))![1]);
    const a = n();
    run('ping 10.0.1.10');
    expect(n() - a).toBeGreaterThanOrEqual(4 * 60);
  });

  it('no answer without the right community, and an access list', () => {
    const t = net('snmp-server community public ro\nsnmp-server community secret ro 10\naccess-list 10 permit host 10.0.0.99\n');
    const run = pc(t);
    expect(run('snmpget -v 2c -c wrong 10.0.0.1 sysName.0')).toMatch(/^Timeout: No Response from 10\.0\.0\.1\n! PacketShala hint: R1 does not know the community "wrong"/);
    expect(run('snmpget -v 2c -c secret 10.0.0.1 sysName.0')).toMatch(/access list 10 of the community does not permit 10\.0\.0\.100/);
    expect(run('snmpget -v 2c -c public 10.0.0.2 sysName.0')).toMatch(/Timeout: No Response from 10\.0\.0\.2/);
    const r1 = new Session(t, 'R1');
    r1.mode = 'priv';
    expect(r1.input('show snmp').text).toMatch(/1 Unknown community name/);
  });

  it('writes with a read-write community: the network changes', () => {
    const t = net('snmp-server community public ro\nsnmp-server community private rw\n');
    const run = pc(t);
    expect(run(`snmpset ${V2} ifAdminStatus.2 i 2`)).toMatch(/Reason: noAccess[^]*this community may only read/);
    expect(run('snmpset -v 2c -c private 10.0.0.1 ifAdminStatus.2 i 2')).toBe('IF-MIB::ifAdminStatus.2 = INTEGER: down(2)');
    expect(t.devices.R1.interfaces[1].shutdown).toBe(true);
    expect(getState(t).up.get('R1|GigabitEthernet0/1')?.proto).toBe(false);
    expect(run('snmpset -v 2c -c private 10.0.0.1 sysLocation.0 s "Room 7" sysContact.0 s admin')).toMatch(/Room 7[^]*admin/);
    expect(runningConfig(t.devices.R1)).toMatch(/snmp-server location Room 7\nsnmp-server contact admin/);
    expect(run('snmpset -v 2c -c private 10.0.0.1 sysDescr.0 s x')).toMatch(/notWritable/);
    expect(run('snmpset -v 2c -c private 10.0.0.1 ifAdminStatus.2 s up')).toMatch(/wrongType/);
  });

  it('views hide parts of the tree', () => {
    const t = net('snmp-server view SYS system included\nsnmp-server view SYS sysLocation excluded\nsnmp-server community public view SYS ro\n');
    const o = pc(t)(`snmpwalk ${V2} mib-2`);
    expect(o).toMatch(/sysName/);
    expect(o).not.toMatch(/sysLocation|ifDescr/);
    expect(runningConfig(t.devices.R1)).toMatch(/snmp-server community public view SYS RO/);
  });

  it('version 3: user, password and encryption', () => {
    const t = net('snmp-server group ADMINS v3 priv\nsnmp-server user tina ADMINS v3 auth sha Auth1234 priv aes 128 Priv1234\n');
    const run = pc(t);
    const u = '-v 3 -u tina';
    expect(run(`snmpget ${u} -l authPriv -a SHA -A Auth1234 -x AES -X Priv1234 10.0.0.1 sysName.0`)).toBe('SNMPv2-MIB::sysName.0 = STRING: R1');
    expect(run(`snmpget ${u} -l authPriv -a SHA -A wrong -x AES -X Priv1234 10.0.0.1 sysName.0`)).toMatch(/Authentication failure \(incorrect password, community or key\)/);
    expect(run(`snmpget ${u} -l authPriv -a SHA -A Auth1234 -x DES -X Priv1234 10.0.0.1 sysName.0`)).toMatch(/Decryption error/);
    expect(run(`snmpget ${u} -l authNoPriv -a SHA -A Auth1234 10.0.0.1 sysName.0`)).toMatch(/authorizationError[^]*asks for the level authPriv/);
    expect(run('snmpget -v 3 -u bob -l noAuthNoPriv 10.0.0.1 sysName.0')).toMatch(/Unknown user name/);
    expect(run(`snmpset ${u} -l authPriv -a SHA -A Auth1234 -x AES -X Priv1234 10.0.0.1 sysLocation.0 s x`)).toMatch(/noAccess/);
  });

  it('the packets show the community, and hide everything with authPriv', () => {
    const t = net('snmp-server community public ro\nsnmp-server group G v3 priv\nsnmp-server user u G v3 auth md5 aaaaaaaa priv des bbbbbbbb\n');
    const s = new Session(t, 'NMS');
    s.input(`snmpget ${V2} sysName.0`);
    const msgs = () => [...new Set(s.lastSim!.steps.map((x) => x.msg))].filter((m) => m?.proto === 'SNMP');
    expect(msgs().map((m) => m!.title)).toEqual(['SNMP GetRequest', 'SNMP GetResponse']);
    expect(JSON.stringify(msgs()[0]!.body)).toMatch(/public \(everybody can read it\)/);
    s.input('snmpget -v 3 -u u -l authPriv -a MD5 -A aaaaaaaa -x DES -X bbbbbbbb 10.0.0.1 sysName.0');
    expect(JSON.stringify(msgs().map((m) => m!.body))).not.toMatch(/sysName|R1"/);
    // a long walk shows three questions only
    s.input(`snmpwalk ${V2} mib-2`);
    expect(msgs().filter((m) => m!.title === 'SNMP GetNextRequest')).toHaveLength(3);
    expect(s.lastSim!.steps.some((x) => /\d+ more questions and answers/.test(x.text))).toBe(true);
  });

  it('the MAC table of a switch, also of another VLAN', () => {
    const t = net('', 'vlan 10\n name SALES\n exit\nsnmp-server community public ro\n');
    const run = pc(t);
    run('ping 10.0.0.1');
    expect(run('snmpwalk -v 2c -c public 10.0.0.2 dot1dTpFdbPort')).toMatch(/BRIDGE-MIB::dot1dTpFdbPort\.[\d.]+ = INTEGER: 1/);
    expect(run('snmpwalk -v 2c -c public@10 10.0.0.2 dot1dTpFdbPort')).toMatch(/No Such/);
    expect(run('snmpwalk -v 2c -c public 10.0.0.2 vtpVlanName')).toMatch(/vtpVlanName\.1\.10 = STRING: SALES/);
  });
});

describe('traps', () => {
  const cfg = 'snmp-server community public ro\nsnmp-server enable traps\nsnmp-server host 10.0.0.100 version 2c public\n';
  it('a link goes down: the station gets a trap', () => {
    const t = net(cfg);
    getState(t);
    announce(t);
    applyConfig(t, 'R1', 'interface g0/1\n shutdown');
    const { steps } = listen(() => announce(t));
    const got = t.devices.NMS.runtime.traps!;
    expect(got.map((x) => x.name)).toEqual(['IF-MIB::linkDown']);
    expect(got[0]).toMatchObject({ from: '10.0.0.1', dev: 'R1', community: 'public' });
    expect(got[0].vars.join('\n')).toMatch(/snmpTrapOID\.0 = OID: IF-MIB::linkDown\n[^]*ifDescr\.2 = STRING: GigabitEthernet0\/1/);
    expect(steps.some((s) => s.msg?.title === 'SNMP Trap')).toBe(true);
  });
  it('a wrong community, only chosen kinds, informs', () => {
    const t = net('snmp-server community public ro\nsnmp-server enable traps snmp authentication\nsnmp-server host 10.0.0.100 informs version 2c public\n');
    announce(t);
    applyConfig(t, 'R1', 'interface g0/1\n shutdown');
    announce(t);
    expect(t.devices.NMS.runtime.traps).toBeUndefined();
    pc(t, 'PC2');
    applyConfig(t, 'R1', 'interface g0/1\n no shutdown');
    announce(t);
    pc(t, 'PC2')('snmpget -v 2c -c x 10.0.0.1 sysName.0');
    expect(t.devices.NMS.runtime.traps!.map((x) => [x.name, x.inform, x.vars[2]])).toEqual([['SNMPv2-MIB::authenticationFailure', true, 'authAddr = IpAddress: 10.0.1.10']]);
  });
});
