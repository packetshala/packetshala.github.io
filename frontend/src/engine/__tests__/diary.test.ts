import { expect, it } from 'vitest';
import { createDevice, emptyTopology } from '../devices';
import { Session } from '../cli/session';
import { cleanDiary, leftovers, mask, record, snap } from '../diary';
import { plainTopo } from '../ownlab';
import type { Topology } from '../types';

const T0 = 1_700_000_000_000;
const cli = (t: Topology, id: string, lines: string[]) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  for (const l of lines) s.input(l);
};
function net() {
  const t = emptyTopology();
  for (const [id, ty] of [['R1', 'router'], ['PC1', 'pc']] as const) t.devices[id] = createDevice(t, ty, { id, name: id });
  return t;
}
it('writes down commands with their section, without passwords', () => {
  const t = net();
  let s = snap(t);
  cli(t, 'R1', ['configure terminal', 'enable secret Geheim9', 'username asha password Geheim9', 'interface g0/0', 'ip address 10.0.0.1 255.255.255.0', 'no shutdown', 'router ospf 1', 'network 10.0.0.0 0.0.0.255 area 0', 'end']);
  s = record(t, s, T0);
  const e = t.diary!.log[0];
  expect(e.name).toBe('R1');
  expect(e.add).toEqual(expect.arrayContaining(['interface GigabitEthernet0/0 > ip address 10.0.0.1 255.255.255.0', 'router ospf 1 > network 10.0.0.0 0.0.0.255 area 0']));
  expect(e.del).toContain('interface GigabitEthernet0/0 > shutdown');
  expect(JSON.stringify(t.diary)).not.toMatch(/Geheim9/);
  expect(e.add.some((l) => /enable secret \*\*\*\*/.test(l))).toBe(true);
  // nothing changed: nothing written
  s = record(t, s, T0 + 1000);
  expect(t.diary!.log.length).toBe(1);
  // a change and back again leaves no trace, later work is a new entry
  cli(t, 'R1', ['configure terminal', 'ip host x 1.1.1.1', 'end']);
  s = record(t, s, T0 + 2000);
  cli(t, 'R1', ['configure terminal', 'no ip host x', 'end']);
  s = record(t, s, T0 + 3000);
  expect(JSON.stringify(t.diary)).not.toMatch(/ip host/);
  cli(t, 'R1', ['configure terminal', 'ntp server 10.0.0.9', 'end']);
  record(t, s, T0 + 3_600_000);
  expect(t.diary!.log.map((x) => x.at)).toEqual([T0 + 3000, T0 + 3_600_000]);
  expect(t.diary!.log[1].add).toEqual(['ntp server 10.0.0.9']);
});
it('PCs, new and deleted devices', () => {
  const t = net();
  let s = snap(t);
  Object.assign(t.devices.PC1.interfaces[0], { ip: '10.0.0.5', mask: '255.255.255.0' });
  t.devices.PC1.host!.gateway = '10.0.0.1';
  t.devices.R2 = createDevice(t, 'router', { id: 'R2', name: 'R2' });
  s = record(t, s, T0);
  expect(t.diary!.log.map((e) => [e.name, e.add])).toEqual([['PC1', ['IP address 10.0.0.5 255.255.255.0 (FastEthernet0)', 'Default gateway 10.0.0.1']], ['', ['New device R2']]]);
  delete t.devices.R2;
  record(t, s, T0 + 5000);
  expect(t.diary!.log.map((e) => e.name)).toEqual(['PC1', '']);
  expect(plainTopo(t).diary).toBeUndefined();
});
it('hides every kind of key', () => {
  for (const l of ['enable password x9', 'crypto isakmp key x9 address 1.1.1.1', 'ip ospf message-digest-key 1 md5 x9', 'ip ospf authentication-key x9', 'snmp-server community x9 RO', 'neighbor 1.1.1.1 password x9', 'standby 1 authentication x9', 'standby 1 authentication md5 key-string x9', 'username a privilege 15 secret 5 x9', 'ppp chap password 0 x9', 'radius-server host 1.1.1.1 key x9']) expect(mask(l), l).not.toMatch(/x9/);
  for (const l of ['key chain RIP', 'service password-encryption', 'ip ssh version 2']) expect(mask(l)).toBe(l);
});
it('unfinished work, and files with rubbish', () => {
  const t = net();
  cli(t, 'R1', ['configure terminal', 'interface g0/0', 'ip address 10.0.0.1 255.255.255.0', 'end']);
  expect(leftovers(t).map((x) => x.en).join()).toMatch(/Gi0\/0 has an IP address, but is shut down.*not saved/);
  (t as { diary: unknown }).diary = { log: [5, { dev: 'R1', at: 3, add: ['a', 7], del: 'x' }], next: 9 };
  cleanDiary(t);
  expect(t.diary).toEqual({ log: [{ dev: 'R1', name: '', from: 3, at: 3, add: ['a'], del: [] }] });
});
