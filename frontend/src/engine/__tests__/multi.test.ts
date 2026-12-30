import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario } from '../scenario';
import { Session } from '../cli/session';
import { getState } from '../compute';
import { appRequest, ping } from '../sim';
import { crossMsg, dropRemote, editsOf, netMsg, ownPart, takeCross, takeEdit, takeNet } from '../multi';
import { makeLink } from '../cables';
import type { Topology } from '../types';

const M = '255.255.255.0';
/** both users have a router R1 and a PC1, with the same ids */
const net = (n: number) => {
  const r = buildScenario({
    devices: [{ id: 'R1', type: 'router', x: 0, y: 0 }, { id: 'PC1', type: 'pc', x: 0, y: 200 }],
    links: [['R1', 'g0/0', 'PC1', 'fa0', 'copper-cross']],
    config: { R1: `hostname R${n}\ninterface g0/0\n ip address 10.${n}.0.1 ${M}\n no shutdown\ninterface g0/1\n ip address 10.99.0.${n} ${M}\n no shutdown\nrouter ospf 1\n network 10.0.0.0 0.255.255.255 area 0\nusername admin privilege 15 secret pw\nip domain-name x.y\ncrypto key generate rsa modulus 1024\nline vty 0 4\n login local\n transport input ssh` },
    hosts: { PC1: { ip: `10.${n}.0.10`, mask: M, gw: `10.${n}.0.1` } },
  } as never);
  expect(r.errors).toEqual([]);
  return { t: r.topo, seen: new Map<string, string>(), name: `user${n}` };
};
type Side = ReturnType<typeof net>;
/** what the connection does: send the changes of one side to the other */
const wire = <T,>(m: T): T => JSON.parse(JSON.stringify(m)) as T;
const sync = (from: Side, to: Side) => {
  for (const e of editsOf(from.t, from.seen)) takeEdit(to.t, wire(e));
  takeNet(to.t, wire(netMsg(from.t, from.name)), to.seen);
  takeCross(to.t, wire(crossMsg(from.t)));
};
const cable = (t: Topology) => t.links.push(makeLink('L99', 'R1', 'GigabitEthernet0/1', 'r:R1', 'GigabitEthernet0/1', 'copper-cross', t));

describe('multiuser', () => {
  it('two networks work as one on both computers', () => {
    const [a, b] = [net(1), net(2)];
    sync(a, b);
    sync(b, a);
    expect(Object.keys(a.t.devices)).toEqual(['R1', 'PC1', 'r:R1', 'r:PC1']);
    expect(a.t.clusters).toMatchObject([{ name: 'user2', remote: true, ids: ['r:R1', 'r:PC1'] }]);
    cable(a.t);
    a.t.rev++;
    sync(a, b);
    for (const s of [a, b]) {
      expect(getState(s.t).routes.get('R1')!.some((r) => r.code === 'O')).toBe(true);
      const p = ping(s.t, 'PC1', s === a ? '10.2.0.10' : '10.1.0.10');
      expect(p.ok, p.reason).toBe(true);
    }
    // a new address on the other side
    applyConfig(b.t, 'R1', 'interface loopback 5\n ip address 5.5.5.5 255.255.255.255');
    sync(b, a);
    expect(ping(a.t, 'R1', '5.5.5.5').ok).toBe(false); // no OSPF for it yet
    applyConfig(b.t, 'R1', 'router ospf 1\n network 5.5.5.5 0.0.0.0 area 0');
    sync(b, a);
    expect(ping(a.t, 'PC1', '5.5.5.5').ok).toBe(true);
    // the other side pulls the cable out
    b.t.links = b.t.links.filter((l) => !l.id.startsWith('x:'));
    b.t.rev++;
    sync(b, a);
    expect(ping(a.t, 'PC1', '10.2.0.10').ok).toBe(false);
  });
  it('a change by SSH reaches the owner, and nothing goes back and forth', () => {
    const [a, b] = [net(1), net(2)];
    sync(a, b);
    sync(b, a);
    cable(a.t);
    a.t.rev++;
    sync(a, b);
    const s = new Session(a.t, 'PC1');
    s.input('ssh -l admin 10.99.0.2');
    s.input('pw');
    for (const l of ['configure terminal', 'interface g0/2', 'description by user1', 'ip address 10.55.0.1 255.255.255.0', 'no shutdown']) s.input(l);
    sync(a, b);
    expect(b.t.devices.R1.interfaces.find((i) => i.name === 'GigabitEthernet0/2')).toMatchObject({ description: 'by user1', ip: '10.55.0.1' });
    const [x, y] = [JSON.stringify(netMsg(a.t, 'user1')), JSON.stringify(netMsg(b.t, 'user2'))];
    sync(b, a);
    expect(editsOf(a.t, a.seen)).toEqual([]);
    sync(a, b);
    expect([JSON.stringify(netMsg(a.t, 'user1')), JSON.stringify(netMsg(b.t, 'user2'))]).toEqual([x, y]);
    expect(appRequest(a.t, 'PC1', '10.99.0.2', 'tcp', 22, 'SSH').ok).toBe(true);
  });
  it('own part, end of the connection, deleted devices', () => {
    const [a, b] = [net(1), net(2)];
    sync(b, a);
    cable(a.t);
    expect(Object.keys(ownPart(a.t).devices)).toEqual(['R1', 'PC1']);
    expect(ownPart(a.t).links).toHaveLength(1);
    delete b.t.devices.PC1;
    b.t.links = [];
    sync(b, a);
    expect(a.t.devices['r:PC1']).toBeUndefined();
    dropRemote(a.t);
    expect(Object.keys(a.t.devices)).toEqual(['R1', 'PC1']);
    expect(a.t.clusters).toBeUndefined();
    expect(a.t.links).toHaveLength(1);
    // a broken message changes nothing
    expect(() => takeEdit(a.t, { t: 'edit', id: 'R1', d: '{"type":1}' })).toThrow();
    expect(a.t.devices.R1.name).toBeDefined();
  });
});
