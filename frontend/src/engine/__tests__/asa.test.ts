import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { createDevice, emptyTopology } from '../devices';
import { appRequest, ping } from '../sim';
import { dhcpRenew } from '../services';
import { runningConfig } from '../cli/runconfig';
import { compileLine, rangeNets } from '../asa';
import type { Device, Topology } from '../types';

const dev = (t: Topology, n: string): Device => Object.values(t.devices).find((d) => d.name === n)!;
const cli = (t: Topology, n: string, lines: string[]) => {
  const s = new Session(t, dev(t, n).id);
  s.mode = 'priv';
  return lines.map((l) => s.input(l).text).join('\n');
};
const at = (id: string, type: Device['type']) => ({ id, type, x: 0, y: 0 });
const M = '255.255.255.0';
const BASE = `interface g1/1
 nameif outside
 ip address 203.0.113.2 255.255.255.252
 no shutdown
interface g1/2
 nameif inside
 ip address 10.0.0.1 ${M}
 no shutdown
interface g1/3
 nameif dmz
 security-level 50
 ip address 172.16.0.1 ${M}
 no shutdown
route outside 0 0 203.0.113.1`;
/** give a firewall of a scenario the ports and the software of an ASA */
function asa(t: Topology, id: string, model = 'ASA5506-X') {
  const old = t.devices[id];
  const d = createDevice(t, 'firewall', { id, name: old.name, model });
  t.devices[id] = d;
  t.rev++;
}
function net(config = BASE) {
  const { topo: t, errors } = buildScenario({
    devices: [at('FW', 'firewall'), at('PC1', 'pc'), at('WEB', 'server'), at('NET', 'internet'), at('PC9', 'pc')],
    links: [],
    hosts: { PC1: { ip: '10.0.0.10', mask: M, gw: '10.0.0.1', dns: '8.8.8.8' }, WEB: { ip: '172.16.0.10', mask: M, gw: '172.16.0.1' }, PC9: { ip: '198.51.100.2', mask: '255.255.255.252', gw: '198.51.100.1' } },
  } as ScenarioSpec);
  expect(errors).toEqual([]);
  asa(t, 'FW');
  const link = (a: string, ai: string, b: string, bi: string) => t.links.push({ id: `${a}${b}`, a: { device: a, iface: ai }, b: { device: b, iface: bi }, cable: 'copper-cross' });
  link('FW', 'GigabitEthernet1/1', 'NET', 'Ethernet0');
  link('FW', 'GigabitEthernet1/2', 'PC1', 'FastEthernet0');
  link('FW', 'GigabitEthernet1/3', 'WEB', 'FastEthernet0');
  link('PC9', 'FastEthernet0', 'NET', 'Ethernet1');
  expect(applyConfig(t, 'FW', config)).toEqual([]);
  return t;
}
const web = (t: Topology, from: string, ip: string, port = 80) => appRequest(t, from, ip, 'tcp', port, 'HTTP');
const PAT = 'object network IN\n subnet 10.0.0.0 255.255.255.0\n nat (inside,outside) dynamic interface';
const again = (t: Topology) => {
  const cfg = runningConfig(dev(t, 'FW'));
  const t2 = net('hostname FW');
  expect(applyConfig(t2, 'FW', cfg.split('\n').filter((l) => !/^(:|!|ASA)/.test(l)).join('\n').replace(/(interface GigabitEthernet1\/[123]\n)/g, '$1 no shutdown\n'))).toEqual([]);
  expect(runningConfig(dev(t2, 'FW'))).toBe(cfg);
};

describe('ASA', () => {
  it('security levels, PAT, and no ping answers without inspect icmp', () => {
    const t = net(`${BASE}\n${PAT}`);
    expect(web(t, 'PC1', '93.184.216.34').ok, web(t, 'PC1', '93.184.216.34').reason).toBe(true);
    expect(web(t, 'PC1', '172.16.0.10').ok).toBe(true);
    const p = ping(t, 'PC1', '8.8.8.8');
    expect(p.ok).toBe(false);
    expect(p.reason).toContain('inspect icmp');
    expect(applyConfig(t, 'FW', 'policy-map global_policy\n class inspection_default\n  inspect icmp')).toEqual([]);
    expect(ping(t, 'PC1', '8.8.8.8').ok).toBe(true);
    expect(web(t, 'WEB', '10.0.0.10').reason).toContain('higher level');
    expect(cli(t, 'FW', ['show xlate'])).toContain('PAT from 10.0.0.10');
    expect(cli(t, 'FW', ['show nameif'])).toMatch(/GigabitEthernet1\/2\s+inside\s+100/);
    expect(cli(t, 'FW', ['show route'])).toContain('via 203.0.113.1, outside');
    again(t);
  });
  it('a DMZ server for the Internet: static PAT and an access list with the real address', () => {
    const t = net(`${BASE}\n${PAT}\nobject network WEB\n host 172.16.0.10\n nat (dmz,outside) static interface service tcp 80 8080`);
    expect(web(t, 'PC9', '203.0.113.2', 8080).ok).toBe(false);
    expect(applyConfig(t, 'FW', 'object-group service PORTS tcp\n port-object eq www\n port-object eq https\naccess-list OUT extended permit tcp any object WEB object-group PORTS\naccess-group OUT in interface outside')).toEqual([]);
    const r = web(t, 'PC9', '203.0.113.2', 8080);
    expect(r.ok, r.reason).toBe(true);
    expect(r.device!.name).toBe('WEB');
    const o = cli(t, 'FW', ['show access-list', 'show nat', 'show running-config object']);
    expect(o).toMatch(/line 1 extended permit tcp any object WEB object-group PORTS \(hitcnt=[1-9]/);
    expect(o).toContain('host 172.16.0.10 eq www');
    expect(o).toContain('Auto NAT Policies');
    again(t);
  });
  it('objects cannot be deleted while they are used, masks are subnet masks', () => {
    const t = net(`${BASE}\nobject network A\n host 1.1.1.1\naccess-list X extended permit ip object A any`);
    expect(cli(t, 'FW', ['configure terminal', 'no object network A'])).toContain('object is being used');
    expect(cli(t, 'FW', ['configure terminal', 'access-list X extended permit ip 10.0.0.0 0.0.0.255 any'])).toContain('subnet masks');
    expect(cli(t, 'FW', ['configure terminal', 'ip route 0.0.0.0 0.0.0.0 1.1.1.1'])).toContain('Invalid input');
    expect(rangeNets('10.0.0.5', '10.0.0.8').map((x) => x.ip)).toEqual(['10.0.0.5', '10.0.0.6', '10.0.0.8']);
    expect(compileLine(dev(t, 'FW'), 'extended permit tcp any host 1.1.1.1 range 20 25')).toHaveLength(1);
  });
  it('DHCP server, and SSH only from listed networks', () => {
    const t = net(`${BASE}\ndhcpd address 10.0.0.20-10.0.0.40 inside\ndhcpd dns 8.8.8.8\ndhcpd enable inside\nusername admin password secret privilege 15\naaa authentication ssh console LOCAL\ncrypto key generate rsa modulus 1024`);
    dev(t, 'PC1').host!.dhcp = true;
    expect(dhcpRenew(t, 'PC1').ip).toBe('10.0.0.20');
    expect(appRequest(t, 'PC1', '10.0.0.1', 'tcp', 22, 'SSH').reason).toContain('may not manage');
    applyConfig(t, 'FW', 'ssh 10.0.0.0 255.255.255.0 inside');
    const s = new Session(t, 'PC1');
    s.input('ssh -l admin 10.0.0.1');
    s.input('secret');
    expect(s.prompt()).toContain('FW');
    expect(ping(t, 'PC1', '203.0.113.2').reason).toContain('answers only on the interface');
    again(t);
  });
  it('site-to-site VPN with a router', () => {
    const { topo: t } = buildScenario({
      devices: [at('FW', 'firewall'), at('PC1', 'pc'), at('R2', 'router'), at('PC2', 'pc')],
      links: [['R2', 'g0/1', 'PC2', 'fa0', 'copper-cross']],
      hosts: { PC1: { ip: '10.0.0.10', mask: M, gw: '10.0.0.1' }, PC2: { ip: '10.2.0.10', mask: M, gw: '10.2.0.1' } },
      config: { R2: `crypto isakmp policy 10\n encryption aes\n hash sha\n authentication pre-share\n group 2\ncrypto isakmp key K1 address 203.0.113.2\ncrypto ipsec transform-set TS esp-aes esp-sha-hmac\naccess-list 110 permit ip 10.2.0.0 0.0.0.255 10.0.0.0 0.0.0.255\ncrypto map M 10 ipsec-isakmp\n set peer 203.0.113.2\n set transform-set TS\n match address 110\ninterface g0/0\n ip address 203.0.113.1 255.255.255.252\n crypto map M\n no shutdown\ninterface g0/1\n ip address 10.2.0.1 ${M}\n no shutdown\nip route 0.0.0.0 0.0.0.0 203.0.113.2` },
    } as ScenarioSpec);
    asa(t, 'FW');
    t.links.push({ id: 'a', a: { device: 'FW', iface: 'GigabitEthernet1/1' }, b: { device: 'R2', iface: 'GigabitEthernet0/0' }, cable: 'copper-cross' }, { id: 'b', a: { device: 'FW', iface: 'GigabitEthernet1/2' }, b: { device: 'PC1', iface: 'FastEthernet0' }, cable: 'copper-cross' });
    expect(applyConfig(t, 'FW', `${BASE}\n${PAT}\nobject network FAR\n subnet 10.2.0.0 ${M}\naccess-list VPN extended permit ip object IN object FAR\nnat (inside,outside) source static IN IN destination static FAR FAR\ncrypto ikev1 policy 10\n encryption aes\n authentication pre-share\n group 2\ncrypto ipsec ikev1 transform-set TS esp-aes esp-sha-hmac\ncrypto map CM 10 match address VPN\ncrypto map CM 10 set peer 203.0.113.1\ncrypto map CM 10 set ikev1 transform-set TS\ncrypto map CM interface outside\ntunnel-group 203.0.113.1 type ipsec-l2l\ntunnel-group 203.0.113.1 ipsec-attributes\n ikev1 pre-shared-key K1`)).toEqual([]);
    expect(web(t, 'PC1', '10.2.0.10').reason).toContain('crypto ikev1 enable outside');
    applyConfig(t, 'FW', 'crypto ikev1 enable outside');
    const p = appRequest(t, 'PC2', '10.0.0.10', 'udp', 162, 'SNMP');
    expect(p.ok, p.reason).toBe(true);
    expect(p.steps.some((s) => /IPsec|encrypt/i.test(s.text))).toBe(true);
    // the other direction: the answer to a ping needs no inspection inside a tunnel
    const q = ping(t, 'PC1', '10.2.0.10');
    expect(q.ok, q.reason).toBe(true);
    again(t);
  });
  it('an ASA 5505 works with its factory settings', () => {
    const t = emptyTopology();
    const fw = createDevice(t, 'firewall', { id: 'FW', name: 'FW', model: 'ASA5505' });
    const pc = createDevice(t, 'pc', { id: 'PC1', name: 'PC1' });
    const pc2 = createDevice(t, 'pc', { id: 'PC2', name: 'PC2' });
    const isp = createDevice(t, 'internet', { id: 'NET', name: 'NET' });
    for (const d of [fw, pc, pc2, isp]) t.devices[d.id] = d;
    const link = (a: string, ai: string, b: string, bi: string) => t.links.push({ id: `${a}${ai}`, a: { device: a, iface: ai }, b: { device: b, iface: bi }, cable: 'copper-straight' });
    link('PC1', 'FastEthernet0', 'FW', 'Ethernet0/1');
    link('PC2', 'FastEthernet0', 'FW', 'Ethernet0/2');
    link('NET', 'Ethernet0', 'FW', 'Ethernet0/0');
    t.rev++;
    expect(dhcpRenew(t, 'FW', 'Vlan2').ok).toBe(true);
    for (const p of [pc, pc2]) {
      p.host!.dhcp = true;
      expect(dhcpRenew(t, p.id).ok).toBe(true);
    }
    expect(ping(t, 'PC1', pc2.interfaces[0].ip!).ok).toBe(true);
    expect(applyConfig(t, 'FW', 'object network IN\n subnet 192.168.1.0 255.255.255.0\n nat (inside,outside) dynamic interface')).toEqual([]);
    const w = web(t, 'PC1', '93.184.216.34');
    expect(w.ok, w.reason).toBe(true);
    expect(cli(t, 'FW', ['show switch vlan'])).toContain('outside');
  });
  it('a saved configuration is accepted again, with its comment lines', () => {
    const t = net(`${BASE}\nntp server 10.0.0.9\nwebvpn\n enable outside`);
    expect(dev(t, 'FW').ios!.ntpServers).toEqual(['10.0.0.9']);
    const cfg = runningConfig(dev(t, 'FW'));
    expect(cfg).toContain('webvpn\n enable outside');
    const t2 = net('hostname FW');
    expect(cli(t2, 'FW', ['configure terminal', ...cfg.split('\n')])).not.toMatch(/Invalid|Incomplete|does not exist/);
  });
  it('comment lines of a pasted configuration are ignored on a router too', () => {
    const t = emptyTopology();
    t.devices.R1 = createDevice(t, 'router', { id: 'R1', name: 'R1' });
    expect(cli(t, 'R1', ['configure terminal', '!', '! LAN', 'interface g0/0', ' !', 'description A']).split('\n').filter((l) => /Invalid/.test(l))).toEqual([]);
    expect(t.devices.R1.interfaces.find((i) => i.name === 'GigabitEthernet0/0')!.description).toBe('A');
  });
});
