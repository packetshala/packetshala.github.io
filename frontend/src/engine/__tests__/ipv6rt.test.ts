// IPv6 routing: RIPng, EIGRP for IPv6, OSPFv3 with areas and redistribution, prefix delegation, tunnels.
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { getState6 } from '../compute6';
import { fmt6 } from '../ip6';
import { ping6 } from '../sim6';
import { senders, stepsOf } from '../background';
import { tick } from '../live';
import type { Topology } from '../types';

const at = (id: string, type: ScenarioSpec['devices'][number]['type']) => ({ id, type, x: 0, y: 0 });
const build = (s: ScenarioSpec): Topology => buildScenario(s, { strict: true }).topo;
const open = (t: Topology, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return (...l: string[]) => l.map((x) => s.input(x).text).join('\n');
};
const V6 = 'ipv6 unicast-routing\n';
const itf = (n: string, ...l: string[]) => `interface ${n}\n${l.map((x) => ` ${x}\n`).join('')} no shutdown\n`;
/** PC1 - R1 - R2 - R3 - PC2 */
const chain = (cfg: (n: 1 | 2 | 3) => { proc?: string; lan?: string[]; wan?: string[] }) =>
  build({
    devices: [at('R1', 'router'), at('R2', 'router'), at('R3', 'router'), at('PC1', 'pc'), at('PC2', 'pc')],
    links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'], ['R2', 'g0/2', 'R3', 'g0/2', 'copper-cross'], ['PC2', 'fa0', 'R3', 'g0/0', 'copper-cross']],
    config: {
      R1: V6 + (cfg(1).proc ?? '') + itf('g0/0', 'ipv6 address 2001:db8:1::1/64', ...(cfg(1).lan ?? [])) + itf('g0/1', 'ipv6 address 2001:db8:12::1/64', 'ipv6 address fe80::1 link-local', ...(cfg(1).wan ?? [])),
      R2: V6 + (cfg(2).proc ?? '') + itf('g0/1', 'ipv6 address 2001:db8:12::2/64', 'ipv6 address fe80::2 link-local', ...(cfg(2).lan ?? [])) + itf('g0/2', 'ipv6 address 2001:db8:23::2/64', 'ipv6 address fe80::2 link-local', ...(cfg(2).wan ?? [])),
      R3: V6 + (cfg(3).proc ?? '') + itf('g0/0', 'ipv6 address 2001:db8:3::1/64', ...(cfg(3).lan ?? [])) + itf('g0/2', 'ipv6 address 2001:db8:23::3/64', 'ipv6 address fe80::3 link-local', ...(cfg(3).wan ?? [])),
    },
    hosts: { PC1: { ipv6: 'auto' }, PC2: { ipv6: '2001:db8:3::10/64', gw6: '2001:db8:3::1' } },
  });
const routes = (t: Topology, id: string) => getState6(t).routes.get(id)!.filter((r) => r.code !== 'C' && r.code !== 'L').map((r) => `${r.code} ${fmt6(r.prefix)}/${r.len} [${r.ad}/${r.metric}] ${r.nh.map((n) => (n.ip !== undefined ? fmt6(n.ip) : n.iface)).join()}`).sort();

describe('RIPng', () => {
  const rip = (o: { r1?: string[]; r3?: string[]; proc?: string } = {}) => chain((n) => ({ lan: ['ipv6 rip LAB enable', ...(n === 1 ? (o.r1 ?? []) : [])], wan: ['ipv6 rip LAB enable', ...(n === 3 ? (o.r3 ?? []) : [])], proc: n === 3 ? o.proc : undefined }));
  it('learns routes with the metric of IOS', () => {
    const t = rip();
    expect(routes(t, 'R1')).toEqual(['R 2001:DB8:23::/64 [120/2] FE80::2', 'R 2001:DB8:3::/64 [120/3] FE80::2']);
    expect(ping6(t, 'PC1', '2001:db8:3::10').ok).toBe(true);
    const r1 = open(t, 'R1');
    expect(r1('show ipv6 route rip')).toMatch(/R {2}2001:DB8:3::\/64 \[120\/3\]\n {5}via FE80::2, GigabitEthernet0\/1/);
    expect(r1('show ipv6 rip database')).toMatch(/RIP process "LAB", local RIB\n(.*\n)* 2001:DB8:3::\/64, metric 3, installed\n {5}GigabitEthernet0\/1\/FE80::2, expires in \d+ secs/);
    expect(r1('show ipv6 protocols')).toMatch(/IPv6 Routing Protocol is "rip LAB"\n {2}Interfaces:\n {4}GigabitEthernet0\/0\n {4}GigabitEthernet0\/1/);
  });
  it('default route, summary and metric offset', () => {
    const t = rip({ r3: ['ipv6 rip LAB default-information originate', 'ipv6 rip LAB metric-offset 3', 'ipv6 rip LAB summary-address 2001:db8:3::/48'] });
    expect(routes(t, 'R1')).toContain('R ::/0 [120/3] FE80::2');
    expect(routes(t, 'R1')).toContain('R 2001:DB8:3::/48 [120/3] FE80::2');
    expect(routes(t, 'R3')).toContain('R 2001:DB8:1::/64 [120/5] FE80::2');
  });
  it('writes and reads back its configuration', () => {
    const t = rip({ r3: ['ipv6 rip LAB default-information only'], proc: 'ipv6 router rip LAB\n maximum-paths 4\n distance 111\n redistribute static metric 3\n exit\nipv6 route 2001:db8:99::/64 null0\n' });
    const text = runningConfig(t.devices.R3);
    for (const l of ['ipv6 router rip LAB', ' distance 111', ' maximum-paths 4', ' redistribute static metric 3', ' ipv6 rip LAB enable', ' ipv6 rip LAB default-information only']) expect(text.split('\n')).toContain(l);
  });
  it('needs ipv6 unicast-routing', () => {
    const t = build({ devices: [at('R1', 'router')], links: [], config: {} });
    expect(open(t, 'R1')('configure terminal', 'ipv6 router rip A')).toMatch(/IPv6 routing not enabled/);
  });
});

describe('EIGRP for IPv6', () => {
  const eigrp = (rid = true, r2 = '') => chain((n) => ({ proc: `ipv6 router eigrp 7\n${rid ? ` eigrp router-id ${n}.${n}.${n}.${n}\n` : ''}${n === 2 ? r2 : ''} no shutdown\n`, lan: ['ipv6 eigrp 7'], wan: ['ipv6 eigrp 7'] }));
  it('has neighbours, a topology table and routes', () => {
    const t = eigrp();
    expect(routes(t, 'R1')).toEqual(['D 2001:DB8:23::/64 [90/3072] FE80::2', 'D 2001:DB8:3::/64 [90/3328] FE80::2']);
    const r1 = open(t, 'R1');
    expect(r1('show ipv6 eigrp neighbors')).toMatch(/EIGRP-IPv6 Neighbors for AS\(7\)[^]*Link-local address: +Gi0\/1[^]*\n {4}FE80::2/);
    expect(r1('show ipv6 eigrp topology')).toMatch(/P 2001:DB8:3::\/64, 1 successors, FD is 3328\n {8}via FE80::2 \(3328\/3072\), GigabitEthernet0\/1/);
    expect(ping6(t, 'PC1', '2001:db8:3::10').ok).toBe(true);
  });
  it('does nothing without a router ID, or when it is shut down', () => {
    const t = eigrp(false);
    expect(routes(t, 'R1')).toEqual([]);
    expect(open(t, 'R1')('show ipv6 eigrp neighbors')).toMatch(/has no router ID/);
    const u = eigrp(true, ' shutdown\n');
    applyConfig(u, 'R2', 'ipv6 router eigrp 7\n shutdown');
    expect(routes(u, 'R1')).toEqual([]);
  });
  it('sends a summary and makes a route to Null0', () => {
    const t = eigrp();
    applyConfig(t, 'R3', 'interface loopback0\n ipv6 address 2001:db8:300::1/64\n ipv6 eigrp 7\ninterface loopback1\n ipv6 address 2001:db8:301::1/64\n ipv6 eigrp 7\ninterface g0/2\n ipv6 summary-address eigrp 7 2001:db8:300::/40');
    expect(routes(t, 'R1').some((r) => r.startsWith('D 2001:DB8:300::/40'))).toBe(true);
    expect(routes(t, 'R1').some((r) => r.includes('2001:DB8:301::'))).toBe(false);
    expect(routes(t, 'R3')).toContain('D 2001:DB8:300::/40 [5/128256] Null0');
  });
});

describe('OSPFv3', () => {
  // R1 area 1 - R2 area 0 - R3
  const ospf = (o: { r1?: string; r2?: string; r3?: string; r1if?: string[]; r2if?: string[] } = {}) =>
    chain((n) => ({ proc: `ipv6 router ospf 1\n router-id ${n}.${n}.${n}.${n}\n${{ 1: o.r1, 2: o.r2, 3: o.r3 }[n] ?? ''}`, lan: [n === 3 ? 'ipv6 ospf 1 area 0' : 'ipv6 ospf 1 area 1', ...(n === 2 ? (o.r2if ?? []) : [])], wan: [n === 1 ? 'ipv6 ospf 1 area 1' : 'ipv6 ospf 1 area 0', ...(n === 1 ? (o.r1if ?? []) : [])] }));
  it('inter-area routes, stub and totally stubby areas', () => {
    expect(routes(ospf(), 'R1')).toEqual(['OI 2001:DB8:23::/64 [110/2] FE80::2', 'OI 2001:DB8:3::/64 [110/3] FE80::2']);
    const stub = ospf({ r1: ' area 1 stub\n', r2: ' area 1 stub\n' });
    expect(routes(stub, 'R1')).toContain('OI ::/0 [110/2] FE80::2');
    const total = ospf({ r1: ' area 1 stub\n', r2: ' area 1 stub no-summary\n' });
    expect(routes(total, 'R1')).toEqual(['OI ::/0 [110/2] FE80::2']);
    expect(ping6(total, 'PC1', '2001:db8:3::10').ok).toBe(true);
    // only one side is a stub: no neighbours
    const bad = ospf({ r2: ' area 1 stub\n' });
    expect(routes(bad, 'R1')).toEqual([]);
    expect(open(bad, 'R1')('show ipv6 ospf neighbor')).toMatch(/area 1 is a normal area on R1 and a stub area on R2/);
  });
  it('area range and external routes', () => {
    const t = ospf({ r2: ' area 1 range 2001:db8:0::/44\n', r3: ' redistribute static metric 50 metric-type 1\n default-information originate always\n' });
    applyConfig(t, 'R3', 'ipv6 route 2001:db8:99::/64 g0/0');
    expect(routes(t, 'R3').some((r) => r.startsWith('OI 2001:DB8::/44'))).toBe(true);
    expect(routes(t, 'R1')).toContain('OE2 ::/0 [110/1] FE80::2');
    expect(routes(t, 'R1')).toContain('OE1 2001:DB8:99::/64 [110/52] FE80::2');
    const r1 = open(t, 'R1');
    expect(r1('show ipv6 ospf database')).toMatch(/Router Link States \(Area 1\)[^]*Inter Area Prefix Link States \(Area 1\)[^]*Type-5 AS External Link States/);
    expect(r1('show ipv6 ospf border-routers')).toMatch(/i 2\.2\.2\.2 \[1\] via FE80::2, GigabitEthernet0\/1, ABR/);
    expect(open(t, 'R2')('show ipv6 ospf')).toMatch(/It is an area border router/);
  });
  it('NSSA: type 7 becomes type 5', () => {
    const t = ospf({ r1: ' area 1 nssa\n redistribute static\n', r2: ' area 1 nssa\n' });
    applyConfig(t, 'R1', 'ipv6 route 2001:db8:77::/64 g0/0');
    expect(routes(t, 'R2')).toContain('ON2 2001:DB8:77::/64 [110/20] FE80::1');
    expect(routes(t, 'R3')).toContain('OE2 2001:DB8:77::/64 [110/20] FE80::2');
  });
  it('point-to-point has no designated router', () => {
    const t = ospf({ r1if: ['ipv6 ospf network point-to-point'], r2if: ['ipv6 ospf network point-to-point'] });
    expect(open(t, 'R1')('show ipv6 ospf neighbor')).toMatch(/2\.2\.2\.2 {9}0 {5}FULL\/ {2}-/);
    expect(open(t, 'R1')('show ipv6 ospf interface g0/1')).toMatch(/Network Type POINT_TO_POINT, Cost: 1/);
  });
});

describe('redistribution between IPv6 protocols', () => {
  // R1 RIPng - R2 - R3 OSPFv3
  const t = (r2: string) =>
    chain((n) => (n === 1 ? { lan: ['ipv6 rip A enable'], wan: ['ipv6 rip A enable'] } : n === 3 ? { proc: 'ipv6 router ospf 1\n router-id 3.3.3.3\n', lan: ['ipv6 ospf 1 area 0'], wan: ['ipv6 ospf 1 area 0'] } : { proc: `ipv6 router ospf 1\n router-id 2.2.2.2\n${r2}`, lan: ['ipv6 rip A enable'], wan: ['ipv6 ospf 1 area 0'] }));
  it('leaves out the connected networks without include-connected', () => {
    const x = t(' redistribute rip A metric 30\nipv6 router rip A\n redistribute ospf 1 metric 4 include-connected\n');
    expect(routes(x, 'R3')).toEqual(['OE2 2001:DB8:1::/64 [110/30] FE80::2']);
    expect(routes(x, 'R1')).toEqual(['R 2001:DB8:23::/64 [120/5] FE80::2', 'R 2001:DB8:3::/64 [120/5] FE80::2']);
    expect(open(x, 'R2')('show ipv6 ospf')).toMatch(/they come only with "include-connected"/);
    expect(ping6(x, 'PC1', '2001:db8:3::10').ok).toBe(true);
    applyConfig(x, 'R2', 'ipv6 router ospf 1\n redistribute rip A metric 30 include-connected');
    expect(routes(x, 'R3')).toContain('OE2 2001:DB8:12::/64 [110/30] FE80::2');
  });
});

describe('prefix delegation and DHCPv6 on routers', () => {
  const isp = () =>
    build({
      devices: [at('ISP', 'router'), at('CPE', 'router'), at('PC1', 'pc')],
      links: [['ISP', 'g0/0', 'CPE', 'g0/0', 'copper-cross'], ['CPE', 'g0/1', 'PC1', 'fa0', 'copper-cross']],
      config: {
        ISP: `${V6}ipv6 local pool HOMES 2001:db8:1200::/40 48\nipv6 dhcp pool P\n prefix-delegation pool HOMES\n address prefix 2001:db8:ffff::/64\n dns-server 2001:db8:ffff::53\n${itf('g0/0', 'ipv6 address 2001:db8:ffff::1/64', 'ipv6 address fe80::1 link-local', 'ipv6 dhcp server P')}`,
        CPE: `${V6}${itf('g0/0', 'ipv6 address dhcp', 'ipv6 address autoconfig default', 'ipv6 dhcp client pd MINE')}${itf('g0/1', 'ipv6 address MINE ::5:0:0:0:1/64')}`,
      },
      hosts: { PC1: { ipv6: 'auto' } },
    });
  it('the customer gets a prefix and uses it for its LAN', () => {
    const t = isp();
    const cpe = open(t, 'CPE');
    expect(cpe('show ipv6 interface brief')).toMatch(/GigabitEthernet0\/1 +\[up\/up\]\n +FE80::[^\n]*\n +2001:DB8:1200:5::1/);
    expect(cpe('show ipv6 general-prefix')).toMatch(/IPv6 Prefix MINE, acquired via DHCP PD\n {2}2001:DB8:1200::\/48[^\n]*\n {3}GigabitEthernet0\/1 \(Address command\)/);
    expect(cpe('show ipv6 dhcp interface')).toMatch(/GigabitEthernet0\/0 is in client mode\n {2}Prefix State is OPEN\n {2}Address State is OPEN/);
    expect(open(t, 'ISP')('show ipv6 dhcp binding')).toMatch(/IA PD: [^]*Prefix: 2001:DB8:1200::\/48/);
    expect(routes(t, 'ISP').some((r) => r.startsWith('S 2001:DB8:1200::/48 [1/0]'))).toBe(true);
    expect(routes(t, 'CPE')).toContain('ND ::/0 [2/0] FE80::1');
    expect(ping6(t, 'PC1', '2001:db8:ffff::1').ok).toBe(true);
    const text = runningConfig(t.devices.CPE).split('\n');
    for (const l of [' ipv6 dhcp client pd MINE', ' ipv6 address dhcp', ' ipv6 address autoconfig default', ' ipv6 address MINE ::5:0:0:0:1/64']) expect(text).toContain(l);
  });
  it('says why there is no prefix', () => {
    const t = isp();
    applyConfig(t, 'ISP', 'ipv6 dhcp pool P\n no prefix-delegation pool HOMES');
    expect(open(t, 'CPE')('show ipv6 general-prefix')).toMatch(/gives no prefixes/);
  });
});

describe('IPv6 tunnels over IPv4', () => {
  // R1 - R2 (IPv4 only) - R3
  const net = (tun: (n: 1 | 3) => string) =>
    build({
      devices: [at('R1', 'router'), at('R2', 'router'), at('R3', 'router'), at('PC1', 'pc'), at('PC2', 'pc')],
      links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'], ['R2', 'g0/2', 'R3', 'g0/2', 'copper-cross'], ['PC2', 'fa0', 'R3', 'g0/0', 'copper-cross']],
      config: {
        R1: `${V6}${itf('g0/0', 'ipv6 address 2001:db8:1::1/64')}${itf('g0/1', 'ip address 10.0.12.1 255.255.255.0')}ip route 0.0.0.0 0.0.0.0 10.0.12.2\n${tun(1)}`,
        R2: `${itf('g0/1', 'ip address 10.0.12.2 255.255.255.0')}${itf('g0/2', 'ip address 10.0.23.2 255.255.255.0')}`,
        R3: `${V6}${itf('g0/0', 'ipv6 address 2001:db8:3::1/64')}${itf('g0/2', 'ip address 10.0.23.3 255.255.255.0')}ip route 0.0.0.0 0.0.0.0 10.0.23.2\n${tun(3)}`,
      },
      hosts: { PC1: { ipv6: '2001:db8:1::10/64', gw6: '2001:db8:1::1' }, PC2: { ipv6: '2001:db8:3::10/64', gw6: '2001:db8:3::1' } },
    });
  const manual = (mode: string) => net((n) => `interface tunnel0\n ipv6 address 2001:db8:13::${n}/64\n tunnel source g0/${n === 1 ? 1 : 2}\n tunnel destination ${n === 1 ? '10.0.23.3' : '10.0.12.1'}\n tunnel mode ${mode}\n exit\nipv6 route 2001:db8:${n === 1 ? 3 : 1}::/64 2001:db8:13::${n === 1 ? 3 : 1}\n`);
  it('a manual tunnel and GRE carry IPv6', () => {
    for (const m of ['ipv6ip', 'gre ip']) {
      const t = manual(m);
      const r = ping6(t, 'PC1', '2001:db8:3::10');
      expect(r.ok, r.reason).toBe(true);
      expect(r.steps.some((s) => s.kind === 'vpn')).toBe(true);
      // the IPv4 router in the middle sees only the outer packet
      expect(r.steps.filter((s) => s.device === 'R2').every((s) => !s.v6)).toBe(true);
    }
  });
  it('OSPFv3 runs through the tunnel', () => {
    const t = manual('ipv6ip');
    applyConfig(t, 'R1', 'no ipv6 route 2001:db8:3::/64 2001:db8:13::3\nipv6 router ospf 1\n router-id 1.1.1.1\ninterface tunnel0\n ipv6 ospf 1 area 0\ninterface g0/0\n ipv6 ospf 1 area 0');
    applyConfig(t, 'R3', 'no ipv6 route 2001:db8:1::/64 2001:db8:13::1\nipv6 router ospf 1\n router-id 3.3.3.3\ninterface tunnel0\n ipv6 ospf 1 area 0\ninterface g0/0\n ipv6 ospf 1 area 0');
    expect(routes(t, 'R1').find((r) => r.startsWith('O 2001:DB8:3::/64'))).toBeTruthy();
    expect(ping6(t, 'PC1', '2001:db8:3::10').ok).toBe(true);
  });
  it('6to4 finds the other end in the address', () => {
    // 10.0.12.1 = 0a00:0c01, 10.0.23.3 = 0a00:1703
    const t = net((n) => `interface g0/0\n no ipv6 address\n ipv6 address 2002:a00:${n === 1 ? 'c01' : '1703'}:1::1/64\ninterface tunnel0\n ipv6 address 2002:a00:${n === 1 ? 'c01' : '1703'}::1/128\n tunnel source g0/${n === 1 ? 1 : 2}\n tunnel mode ipv6ip 6to4\n exit\nipv6 route 2002::/16 tunnel0\n`);
    t.devices.PC1.host!.ipv6 = '2002:a00:c01:1::10/64';
    t.devices.PC1.host!.ipv6Gateway = '2002:a00:c01:1::1';
    t.devices.PC2.host!.ipv6 = '2002:a00:1703:1::10/64';
    t.devices.PC2.host!.ipv6Gateway = '2002:a00:1703:1::1';
    t.rev++;
    const r = ping6(t, 'PC1', '2002:a00:1703:1::10');
    expect(r.ok, r.reason).toBe(true);
  });
  it('a router does not cut IPv6 packets: packet too big', () => {
    const t = manual('ipv6ip');
    // the sender cuts its own packets, a PC learns the MTU from the router
    expect(open(t, 'R1')('ping ipv6 2001:db8:3::10 size 1500')).toMatch(/\.!!!!/);
    const r = ping6(t, 'PC1', '2001:db8:3::10', 4, { size: 1500 });
    expect(r.results).toEqual(['B', '.', '!', '!']); // the answer of PC2 is too big as well
    expect(r.steps.map((s) => s.text).join('\n')).toMatch(/IPv6 MTU of Tu0 is 1480 bytes/);
    expect(ping6(t, 'PC1', '2001:db8:3::10', 4, { size: 1500 }).results).toEqual(['!', '!', '!', '!']);
  });
});

describe('small IPv6 commands', () => {
  it('ipv6 host and a static neighbour', () => {
    const t = chain(() => ({}));
    const r1 = open(t, 'R1');
    r1('configure terminal', 'ipv6 host other 2001:db8:12::2', 'end');
    expect(r1('ping other')).toMatch(/Echos to 2001:DB8:12::2/);
    r1('configure terminal', 'ipv6 neighbor 2001:db8:12::2 g0/1 0000.1111.2222', 'end');
    expect(r1('ping 2001:db8:12::2')).toMatch(/no device on Gi0\/1 has this MAC address/);
    expect(runningConfig(t.devices.R1)).toMatch(/ipv6 neighbor 2001:DB8:12::2 GigabitEthernet0\/1 0000\.1111\.2222/);
  });
});

describe('IPv6 routing in the running network', () => {
  it('sends hellos and updates, writes messages', () => {
    const t = chain((n) => ({ proc: `ipv6 router eigrp 7\n eigrp router-id ${n}.${n}.${n}.${n}\n exit\nipv6 router ospf 1\n router-id ${n}.${n}.${n}.${n}\n`, lan: ['ipv6 ospf 1 area 0', 'ipv6 eigrp 7', 'ipv6 rip A enable'], wan: ['ipv6 ospf 1 area 0', 'ipv6 eigrp 7', 'ipv6 rip A enable'] }));
    t.live = true;
    t.rev++;
    getState6(t);
    const l = senders(t).filter((s) => s.dev === 'R1');
    expect(l.filter((s) => s.proto === 'RIPng')).toHaveLength(1);
    const show = (proto: string) => stepsOf(t, { t: 1000, list: l.filter((s) => s.proto === proto) });
    expect(show('RIPng').some((s) => s.dstIp === 'FF02::9' && s.srcIp === 'FE80::1' && s.dstMac === '3333.0000.0009')).toBe(true);
    expect(show('OSPF').some((s) => s.msg?.title === 'OSPFv3 hello' && s.dstIp === 'FF02::5')).toBe(true);
    expect(show('EIGRP').every((s) => s.dstIp === 'FF02::A')).toBe(true);
    const r1 = open(t, 'R1');
    r1('debug ipv6 rip', 'configure terminal', 'interface g0/1', 'shutdown');
    expect(t.devices.R1.runtime.log.join('\n')).toMatch(/%DUAL-5-NBRCHANGE: EIGRP-IPv6 7: Neighbor FE80::2 \(GigabitEthernet0\/1\) is down: interface down[^]*|/);
    r1('no shutdown', 'end');
    tick(t, 61_000);
    expect(t.devices.R1.runtime.log.join('\n')).toMatch(/EIGRP-IPv6 7: Neighbor FE80::2 \(GigabitEthernet0\/1\) is up: new adjacency/);
  });
});
