// OSPF areas, redistribution, BGP, GRE, IPsec, port forwarding, IPv6 ACL, DHCPv6, STP guard, VTP
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { getState } from '../compute';
import { ping } from '../sim';
import { ping6 } from '../sim6';
import { httpGet } from '../services';
import { getState6 } from '../compute6';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import type { DeviceType, Topology } from '../types';

const build = (spec: ScenarioSpec) => buildScenario(spec, { strict: true }).topo;
const at = (id: string, type: DeviceType) => ({ id, type, x: 0, y: 0 });
const cli = (t: Topology, id: string, ...lines: string[]) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return lines.map((l) => s.input(l).text).join('\n');
};
const itf = (i: string, ip: string, mask = '255.255.255.0', more = '') => `interface ${i}\n ip address ${ip} ${mask}\n no shutdown\n${more} exit\n`;
const codes = (t: Topology, id: string) => (getState(t).routes.get(id) || []).filter((r) => !['C', 'L'].includes(r.code)).map((r) => `${r.code} ${r.prefix} ${r.metric} ${r.nh.map((n) => n.ip ?? n.iface).join('+')}`);
const ok = (t: Topology, a: string, b: string, opts = {}) => ping(t, a, b, 5, opts).ok;

/** R1 (area 1) - R2 (ABR) - R3 (ABR) - R4 (area 2) */
function areas(x: Partial<Record<'R1' | 'R2' | 'R3' | 'R4', string>> = {}) {
  return build({
    devices: [at('R1', 'router'), at('R2', 'router'), at('R3', 'router'), at('R4', 'router')],
    links: [['R1', 'g0/0', 'R2', 'g0/0'], ['R2', 'g0/1', 'R3', 'g0/0'], ['R3', 'g0/1', 'R4', 'g0/0']],
    config: {
      R1: itf('g0/0', '10.1.12.1') + itf('lo0', '172.16.0.1') + itf('lo1', '172.16.1.1') + `router ospf 1\n router-id 1.1.1.1\n network 10.1.12.0 0.0.0.255 area 1\n network 172.16.0.0 0.0.3.255 area 1\n${x.R1 ?? ''}`,
      R2: itf('g0/0', '10.1.12.2') + itf('g0/1', '10.0.23.2') + `router ospf 1\n router-id 2.2.2.2\n network 10.1.12.0 0.0.0.255 area 1\n network 10.0.23.0 0.0.0.255 area 0\n${x.R2 ?? ''}`,
      R3: itf('g0/0', '10.0.23.3') + itf('g0/1', '10.2.34.3') + `router ospf 1\n router-id 3.3.3.3\n network 10.0.23.0 0.0.0.255 area 0\n network 10.2.34.0 0.0.0.255 area 2\n${x.R3 ?? ''}`,
      R4: itf('g0/0', '10.2.34.4') + itf('lo0', '192.168.4.1') + `router ospf 1\n router-id 4.4.4.4\n network 10.2.34.0 0.0.0.255 area 2\n network 192.168.4.0 0.0.0.255 area 2\n${x.R4 ?? ''}`,
    },
  });
}

describe('OSPF areas', () => {
  it('area border routers pass the areas on as O IA', () => {
    const t = areas();
    expect(codes(t, 'R4')).toEqual(expect.arrayContaining(['O IA 172.16.0.1 4 10.2.34.3', 'O IA 10.1.12.0 3 10.2.34.3']));
    expect(ok(t, 'R4', '172.16.1.1')).toBe(true);
    expect(cli(t, 'R3', 'show ip ospf')).toMatch(/It is an area border router[\s\S]*2 normal 0 stub 0 nssa/);
    expect(cli(t, 'R3', 'show ip ospf database')).toMatch(/Summary Net Link States \(Area 0\)[\s\S]*192\.168\.4\.1/);
  });
  it('area range sends one summary and keeps a Null0 route', () => {
    const t = areas({ R2: ' area 1 range 172.16.0.0 255.255.252.0\n' });
    const r = codes(t, 'R4');
    expect(r).toContain('O IA 172.16.0.0 4 10.2.34.3');
    expect(r.some((x) => x.includes('172.16.1.1'))).toBe(false);
    expect(cli(t, 'R2', 'show ip route ospf')).toMatch(/O\s+172\.16\.0\.0\/22 is a summary, .*Null0/);
    expect(ok(t, 'R4', '172.16.1.1')).toBe(true);
    expect(ok(t, 'R4', '172.16.3.9')).toBe(false);
  });
  it('totally stubby area: only a default route', () => {
    const t = areas({ R3: ' area 2 stub no-summary\n', R4: ' area 2 stub\n' });
    expect(codes(t, 'R4')).toEqual(['O*IA 0.0.0.0 2 10.2.34.3']);
    expect(ok(t, 'R4', '172.16.0.1')).toBe(true);
    // the stub flag must be the same on all routers of the area
    const u = areas({ R3: ' area 2 stub\n' });
    expect(getState(u).ospf.get('R4')!.nbrs).toHaveLength(0);
    expect(getState(u).ospf.get('R4')!.problems.join()).toMatch(/normal area on R4 and a stub area on R3/);
  });
  it('NSSA: external routes as N2 inside, E2 outside', () => {
    const t = areas({ R3: ' area 2 nssa\n', R4: ' area 2 nssa\n redistribute static subnets metric 50\n exit\nip route 203.0.113.0 255.255.255.0 Null0\n' });
    expect(codes(t, 'R3')).toContain('O N2 203.0.113.0 50 10.2.34.4');
    expect(codes(t, 'R1')).toContain('O E2 203.0.113.0 50 10.1.12.2');
  });
  it('a virtual link connects an area that does not touch area 0', () => {
    const vl = (a: string, b: string) =>
      build({
        devices: [at('R1', 'router'), at('R2', 'router'), at('R3', 'router')],
        links: [['R1', 'g0/0', 'R2', 'g0/0'], ['R2', 'g0/1', 'R3', 'g0/0']],
        config: {
          R1: itf('g0/0', '10.0.12.1') + itf('lo0', '1.1.1.1', '255.255.255.255') + 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0\n',
          R2: itf('g0/0', '10.0.12.2') + itf('g0/1', '10.1.23.2') + `router ospf 1\n router-id 2.2.2.2\n network 10.0.12.0 0.0.0.255 area 0\n network 10.1.23.0 0.0.0.255 area 1\n${a}`,
          R3: itf('g0/0', '10.1.23.3') + itf('lo0', '3.3.3.3', '255.255.255.255') + `router ospf 1\n router-id 3.3.3.3\n network 10.1.23.0 0.0.0.255 area 1\n network 3.3.3.3 0.0.0.0 area 2\n${b}`,
        },
      });
    expect(codes(vl('', ''), 'R1').some((x) => x.includes('3.3.3.3'))).toBe(false);
    expect(cli(vl(' area 1 virtual-link 3.3.3.3\n', ''), 'R2', 'show ip ospf virtual-links')).toMatch(/is down[\s\S]*R3 has no "area 1 virtual-link 2\.2\.2\.2"/);
    const t = vl(' area 1 virtual-link 3.3.3.3\n', ' area 1 virtual-link 2.2.2.2\n');
    expect(cli(t, 'R2', 'show ip ospf virtual-links')).toMatch(/OSPF_VL0 to router 3\.3\.3\.3 is up/);
    expect(codes(t, 'R1')).toContain('O IA 3.3.3.3 3 10.0.12.2');
    expect(ok(t, 'R1', '3.3.3.3')).toBe(true);
  });
  it('authentication: the same key is needed on both ends', () => {
    const md5 = (k: string) => `interface g0/0\n ip ospf authentication message-digest\n ip ospf message-digest-key 1 md5 ${k}\n`;
    const good = areas({ R1: ` exit\n${md5('Cisco1')}`, R2: ` exit\n${md5('Cisco1')}` });
    expect(getState(good).ospf.get('R1')!.nbrs).toHaveLength(1);
    expect(cli(good, 'R1', 'show ip ospf interface g0/0')).toMatch(/Cryptographic authentication enabled\s+Youngest key id is 1/);
    const bad = areas({ R1: ` exit\n${md5('Cisco1')}`, R2: ` exit\n${md5('Other')}` });
    expect(getState(bad).ospf.get('R1')!.nbrs).toHaveLength(0);
    expect(getState(bad).ospf.get('R1')!.problems.join()).toMatch(/key/i);
    const one = areas({ R1: ` exit\n${md5('Cisco1')}` });
    expect(getState(one).ospf.get('R1')!.nbrs).toHaveLength(0);
  });
});

/** R1 (OSPF) - R2 (both) - R3 (EIGRP) */
function twoProtocols(ospf: string, eigrp: string, r2 = '') {
  return build({
    devices: [at('R1', 'router'), at('R2', 'router'), at('R3', 'router')],
    links: [['R1', 'g0/0', 'R2', 'g0/0'], ['R2', 'g0/1', 'R3', 'g0/0']],
    config: {
      R1: itf('g0/0', '10.0.12.1') + itf('lo0', '172.16.1.1') + 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0\n',
      R2: itf('g0/0', '10.0.12.2') + itf('g0/1', '10.0.23.2') + `${r2}router ospf 1\n network 10.0.12.0 0.0.0.255 area 0\n${ospf}router eigrp 100\n no auto-summary\n network 10.0.23.0 0.0.0.255\n${eigrp}`,
      R3: itf('g0/0', '10.0.23.3') + itf('lo0', '192.168.3.1') + itf('lo1', '192.168.4.1') + 'router eigrp 100\n no auto-summary\n network 10.0.0.0\n network 192.168.3.0\n network 192.168.4.0\n',
    },
  });
}

describe('redistribution', () => {
  it('OSPF and EIGRP learn each other as E2 and EX', () => {
    const t = twoProtocols(' redistribute eigrp 100 subnets\n', ' redistribute ospf 1 metric 10000 100 255 1 1500\n');
    expect(codes(t, 'R1')).toEqual(expect.arrayContaining(['O E2 192.168.3.0 20 10.0.12.2', 'O E2 10.0.23.0 20 10.0.12.2']));
    expect(codes(t, 'R3').find((x) => x.includes('172.16.1.1'))).toMatch(/^D EX/);
    expect(cli(t, 'R3', 'show ip route')).toMatch(/D EX\s+172\.16\.1\.1\/32 \[170\//);
    expect(ok(t, 'R1', '192.168.3.1', { source: '172.16.1.1' })).toBe(true);
    expect(cli(t, 'R2', 'show ip ospf')).toMatch(/autonomous system boundary router/);
  });
  it('missing "subnets" and missing metric are explained', () => {
    const t = twoProtocols(' redistribute eigrp 100\n', ' redistribute ospf 1\n');
    expect(codes(t, 'R1').some((x) => x.includes('10.0.23.0'))).toBe(false);
    expect(codes(t, 'R1')).toContain('O E2 192.168.3.0 20 10.0.12.2'); // classful network
    expect(codes(t, 'R3').some((x) => x.includes('172.16'))).toBe(false);
    expect(getState(t).ospf.get('R2')!.problems.join()).toMatch(/no "subnets" keyword/);
    expect(getState(t).eigrp!.get('R2')!.problems.join()).toMatch(/has no metric/);
  });
  it('a route-map lets only the chosen networks through', () => {
    const t = twoProtocols(' redistribute eigrp 100 subnets route-map ONLY3\n', '', 'access-list 10 permit 192.168.3.0 0.0.0.255\nroute-map ONLY3 permit 10\n match ip address 10\n set metric 77\n exit\n');
    expect(codes(t, 'R1')).toEqual(['O E2 192.168.3.0 77 10.0.12.2']);
    expect(cli(t, 'R2', 'show route-map')).toMatch(/route-map ONLY3, permit, sequence 10[\s\S]*ip address[\s\S]*10[\s\S]*metric 77/);
  });
});

function bgpNet(x: { R1?: string; ISP?: string; R2?: string } = {}) {
  return build({
    devices: [at('R1', 'router'), at('ISP', 'router'), at('R2', 'router')],
    links: [['R1', 'g0/0', 'ISP', 'g0/0'], ['ISP', 'g0/1', 'R2', 'g0/0']],
    config: {
      R1: itf('g0/0', '203.0.113.2', '255.255.255.252') + itf('lo0', '198.51.100.1') + `router bgp 65001\n neighbor 203.0.113.1 remote-as 100\n network 198.51.100.0 mask 255.255.255.0\n${x.R1 ?? ''}`,
      ISP: itf('g0/0', '203.0.113.1', '255.255.255.252') + itf('g0/1', '203.0.113.5', '255.255.255.252') + `router bgp 100\n neighbor 203.0.113.2 remote-as 65001\n neighbor 203.0.113.6 remote-as 65002\n${x.ISP ?? ''}`,
      R2: itf('g0/0', '203.0.113.6', '255.255.255.252') + itf('lo0', '192.0.2.1') + `router bgp 65002\n neighbor 203.0.113.5 remote-as 100\n network 192.0.2.0\n${x.R2 ?? ''}`,
    },
  });
}

describe('BGP', () => {
  it('two companies reach each other through the provider', () => {
    const t = bgpNet();
    expect(codes(t, 'R1')).toEqual(['B 192.0.2.0 0 203.0.113.1']);
    expect(cli(t, 'R1', 'show ip route bgp')).toMatch(/B\s+192\.0\.2\.0\/24 \[20\/0\] via 203\.0\.113\.1/);
    expect(cli(t, 'R1', 'show ip bgp')).toMatch(/\*>\s+192\.0\.2\.0\s+203\.0\.113\.1\s+0 100 65002 i/);
    expect(cli(t, 'R1', 'show ip bgp summary')).toMatch(/203\.0\.113\.1\s+4\s+100 .*\s1$/m);
    expect(ok(t, 'R1', '192.0.2.1', { source: '198.51.100.1' })).toBe(true);
  });
  it('a wrong AS number keeps the neighbour Active, a wrong mask is not advertised', () => {
    const t = bgpNet({ R2: ' no neighbor 203.0.113.5\n neighbor 203.0.113.5 remote-as 101\n' });
    expect(cli(t, 'R2', 'show ip bgp summary')).toMatch(/Active[\s\S]*wrong AS number/);
    const u = bgpNet({ R2: ' no network 192.0.2.0\n network 192.0.2.0 mask 255.255.255.128\n' });
    expect(codes(u, 'R1')).toEqual([]);
    expect(cli(u, 'R2', 'show ip bgp')).toMatch(/is not advertised/);
  });
});

describe('iBGP and summaries', () => {
  // ISP (AS 100) - R1 - R2 - R3 (all AS 65001, OSPF inside)
  const inside = (r1: string, r2: string, r3: string) =>
    build({
      devices: [at('ISP', 'router'), at('R1', 'router'), at('R2', 'router'), at('R3', 'router')],
      links: [['ISP', 'g0/0', 'R1', 'g0/0'], ['R1', 'g0/1', 'R2', 'g0/0'], ['R2', 'g0/1', 'R3', 'g0/0']],
      config: {
        ISP: itf('g0/0', '203.0.113.1', '255.255.255.252') + itf('lo0', '192.0.2.1') + 'router bgp 100\n neighbor 203.0.113.2 remote-as 65001\n network 192.0.2.0\n',
        R1: itf('g0/0', '203.0.113.2', '255.255.255.252') + itf('g0/1', '10.0.12.1') + `router ospf 1\n network 10.0.0.0 0.255.255.255 area 0\nrouter bgp 65001\n neighbor 203.0.113.1 remote-as 100\n network 10.0.12.0 mask 255.255.255.0\n network 10.0.23.0 mask 255.255.255.0\n${r1}`,
        R2: itf('g0/0', '10.0.12.2') + itf('g0/1', '10.0.23.2') + `router ospf 1\n network 10.0.0.0 0.255.255.255 area 0\nrouter bgp 65001\n neighbor 10.0.12.1 remote-as 65001\n${r2}`,
        R3: itf('g0/0', '10.0.23.3') + `router ospf 1\n network 10.0.0.0 0.255.255.255 area 0\nrouter bgp 65001\n${r3}`,
      },
    });
  it('next-hop-self and the iBGP split horizon', () => {
    // without next-hop-self the next hop 203.0.113.1 is unknown inside
    const a = inside(' neighbor 10.0.12.2 remote-as 65001\n', '', '');
    expect(codes(a, 'R2').some((x) => x.startsWith('B'))).toBe(false);
    expect(cli(a, 'R2', 'show ip bgp 192.0.2.0')).toMatch(/inaccessible/);
    const nhs = ' neighbor 10.0.12.2 remote-as 65001\n neighbor 10.0.12.2 next-hop-self\n';
    const b = inside(nhs, ' neighbor 10.0.23.3 remote-as 65001\n', ' neighbor 10.0.23.2 remote-as 65001\n');
    expect(cli(b, 'R2', 'show ip route bgp')).toMatch(/192\.0\.2\.0\/24 \[200\/0\] via 10\.0\.12\.1/);
    expect(ok(b, 'R2', '192.0.2.1')).toBe(true);
    // R2 does not pass an iBGP route on to another iBGP neighbour, except as a route reflector
    expect(codes(b, 'R3').some((x) => x.startsWith('B'))).toBe(false);
    const c = inside(nhs, ' neighbor 10.0.23.3 remote-as 65001\n neighbor 10.0.23.3 route-reflector-client\n', ' neighbor 10.0.23.2 remote-as 65001\n');
    expect(codes(c, 'R3').some((x) => x.startsWith('B 192.0.2.0'))).toBe(true);
    expect(ok(c, 'R3', '192.0.2.1')).toBe(true);
  });
  it('EIGRP sends one summary out of a port', () => {
    const t = build({
      devices: [at('R1', 'router'), at('R2', 'router')],
      links: [['R1', 'g0/0', 'R2', 'g0/0']],
      config: {
        R1: itf('lo0', '192.168.0.1') + itf('lo1', '192.168.1.1') + itf('g0/0', '10.0.0.1') + 'interface g0/0\n ip summary-address eigrp 1 192.168.0.0 255.255.252.0\nrouter eigrp 1\n network 0.0.0.0 255.255.255.255\n',
        R2: itf('g0/0', '10.0.0.2') + 'router eigrp 1\n network 10.0.0.0\n',
      },
    });
    expect(codes(t, 'R2').map((x) => x.split(' ')[1])).toEqual(['192.168.0.0']);
    expect(cli(t, 'R2', 'show ip route eigrp')).toMatch(/192\.168\.0\.0\/22 \[90\//);
    expect(cli(t, 'R1', 'show ip route eigrp')).toMatch(/192\.168\.0\.0\/22 is a summary, .*Null0/);
    expect(ok(t, 'R2', '192.168.1.1')).toBe(true);
  });
});

/** PC1 - R1 - ISP - R2 - PC2 with default routes to the provider */
function wan(r1: string, r2: string, isp = '') {
  return build({
    devices: [at('R1', 'router'), at('ISP', 'router'), at('R2', 'router'), at('PC1', 'pc'), at('PC2', 'pc')],
    links: [['R1', 'g0/0', 'ISP', 'g0/0'], ['ISP', 'g0/1', 'R2', 'g0/0'], ['PC1', 'fa0', 'R1', 'g0/1'], ['PC2', 'fa0', 'R2', 'g0/1']],
    config: {
      ISP: itf('g0/0', '203.0.113.1', '255.255.255.252') + itf('g0/1', '203.0.113.5', '255.255.255.252') + isp,
      R1: itf('g0/0', '203.0.113.2', '255.255.255.252') + itf('g0/1', '192.168.1.1') + `ip route 0.0.0.0 0.0.0.0 203.0.113.1\n${r1}`,
      R2: itf('g0/0', '203.0.113.6', '255.255.255.252') + itf('g0/1', '192.168.2.1') + `ip route 0.0.0.0 0.0.0.0 203.0.113.5\n${r2}`,
    },
    hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.2.10', gw: '192.168.2.1' } },
  });
}
const gre = (n: number, dst: string, more = '') => `interface tunnel0\n ip address 10.0.0.${n} 255.255.255.252\n tunnel source g0/0\n tunnel destination ${dst}\n${more} exit\n`;
const ospf = (lan: string) => `router ospf 1\n network 10.0.0.0 0.0.0.3 area 0\n network ${lan} 0.0.0.255 area 0\n`;

describe('GRE tunnel', () => {
  it('carries OSPF and the LANs over the provider network', () => {
    expect(ok(wan('', ''), 'PC1', '192.168.2.10')).toBe(false);
    const t = wan(gre(1, '203.0.113.6') + ospf('192.168.1.0'), gre(2, '203.0.113.2') + ospf('192.168.2.0'));
    const r = ping(t, 'PC1', '192.168.2.10', 5);
    expect(r.ok).toBe(true);
    expect(r.steps.filter((s) => s.kind === 'vpn').length).toBeGreaterThanOrEqual(4);
    expect(codes(t, 'R1')).toContain('O 192.168.2.0 1001 10.0.0.2');
    expect(cli(t, 'R1', 'show interfaces tunnel0')).toMatch(/Tunnel0 is up, line protocol is up[\s\S]*Tunnel source 203\.0\.113\.2 \(GigabitEthernet0\/0\), destination 203\.0\.113\.6[\s\S]*GRE\/IP/);
  });
  it('recursive routing takes the tunnel down', () => {
    const all = 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0\n';
    const t = wan(gre(1, '203.0.113.6') + all, gre(2, '203.0.113.2') + all);
    expect(getState(t).warnings.join()).toMatch(/TUN-5-RECURDOWN/);
    expect(cli(t, 'R1', 'show interfaces tunnel0')).toMatch(/line protocol is down[\s\S]*recursive routing/);
  });
  it('a tunnel without destination is down', () => {
    const t = wan('interface tunnel0\n ip address 10.0.0.1 255.255.255.252\n tunnel source g0/0\n', '');
    expect(cli(t, 'R1', 'show ip interface brief')).toMatch(/Tunnel0\s+10\.0\.0\.1\s+YES manual up\s+down/);
  });
});

const vpn = (peer: string, lan: string, far: string, x: { key?: string; set?: string; group?: number; nat?: string } = {}) => `crypto isakmp policy 10
 encryption aes 256
 authentication pre-share
 group ${x.group ?? 5}
 exit
crypto isakmp key ${x.key ?? 'cisco123'} address ${peer}
crypto ipsec transform-set TS ${x.set ?? 'esp-aes 256 esp-sha-hmac'}
 exit
access-list 110 permit ip ${lan} 0.0.0.255 ${far} 0.0.0.255
crypto map VPN 10 ipsec-isakmp
 set peer ${peer}
 set transform-set TS
 match address 110
 exit
interface g0/0
 crypto map VPN
 exit
${x.nat ?? ''}`;
const [A, B, P1, P2] = ['192.168.1.0', '192.168.2.0', '203.0.113.2', '203.0.113.6'];
const natCfg = 'interface g0/0\n ip nat outside\n exit\ninterface g0/1\n ip nat inside\n exit\n';

describe('IPsec site-to-site VPN', () => {
  it('encrypts LAN to LAN traffic and counts it', () => {
    const t = wan(vpn(P2, A, B), vpn(P1, B, A));
    expect(cli(t, 'R1', 'show crypto isakmp sa')).toMatch(/no SA yet/);
    expect(ok(t, 'PC1', '192.168.2.10')).toBe(true);
    expect(cli(t, 'R1', 'show crypto isakmp sa')).toMatch(/203\.0\.113\.6\s+203\.0\.113\.2\s+QM_IDLE/);
    expect(cli(t, 'R1', 'show crypto ipsec sa')).toMatch(/#pkts encaps: 5[\s\S]*#pkts decaps: 5/);
    // the ping to the router itself is not in the ACL: it goes out in clear text
    expect(ping(t, 'R1', '203.0.113.6', 2).steps.some((s) => s.kind === 'vpn')).toBe(false);
  });
  it.each([
    ['pre-shared key', { key: 'wrong' }, /pre-shared keys are not the same/],
    ['transform set', { set: 'esp-3des esp-md5-hmac' }, /transform sets are different/],
    ['policy', { group: 2 }, /no equal ISAKMP policy/],
  ])('says what is different: %s', (_n, x, re) => {
    const t = wan(vpn(P2, A, B, x), vpn(P1, B, A));
    const r = ping(t, 'PC1', '192.168.2.10', 3);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(re);
    expect(cli(t, 'R1', 'show crypto isakmp sa')).toMatch(re);
  });
  it('NAT must leave the VPN traffic alone', () => {
    const pat = `access-list 1 permit ${A} 0.0.0.255\nip nat inside source list 1 interface g0/0 overload\n${natCfg}`;
    const t = wan(vpn(P2, A, B, { nat: pat }), vpn(P1, B, A));
    expect(ok(t, 'PC1', '192.168.2.10')).toBe(false);
    expect(cli(t, 'R1', 'show crypto isakmp sa')).toMatch(/NAT exemption/);
    const ex = `access-list 120 deny ip ${A} 0.0.0.255 ${B} 0.0.0.255\naccess-list 120 permit ip ${A} 0.0.0.255 any\nip nat inside source list 120 interface g0/0 overload\n${natCfg}`;
    expect(ok(wan(vpn(P2, A, B, { nat: ex }), vpn(P1, B, A)), 'PC1', '192.168.2.10')).toBe(true);
  });
  it('GRE with tunnel protection is encrypted, a wrong key stops OSPF', () => {
    const prof = (peer: string, k = 'cisco123') => `crypto isakmp policy 10\n encryption aes\n authentication pre-share\n group 14\n exit\ncrypto isakmp key ${k} address ${peer}\ncrypto ipsec transform-set TS esp-aes esp-sha-hmac\n mode transport\n exit\ncrypto ipsec profile P\n set transform-set TS\n exit\n`;
    const side = (n: number, peer: string, lan: string, k?: string) => prof(peer, k) + gre(n, peer, ' tunnel protection ipsec profile P\n') + ospf(lan);
    const t = wan(side(1, P2, A), side(2, P1, B));
    expect(ok(t, 'PC1', '192.168.2.10')).toBe(true);
    expect(cli(t, 'R1', 'show crypto ipsec sa')).toMatch(/interface: Tunnel0[\s\S]*#pkts encaps: 5/);
    const u = wan(side(1, P2, A, 'bad'), side(2, P1, B));
    expect(getState(u).ospf.get('R1')!.nbrs).toHaveLength(0);
  });
});

describe('port forwarding', () => {
  const pf = (r1: string) =>
    build({
      devices: [at('R1', 'router'), at('ISP', 'router'), at('WEB', 'server'), at('PC1', 'pc')],
      links: [['WEB', 'fa0', 'R1', 'g0/1'], ['R1', 'g0/0', 'ISP', 'g0/0'], ['PC1', 'fa0', 'ISP', 'g0/1']],
      config: {
        R1: itf('g0/0', '203.0.113.2', '255.255.255.252') + itf('g0/1', '192.168.1.1') + `ip route 0.0.0.0 0.0.0.0 203.0.113.1\naccess-list 1 permit 192.168.1.0 0.0.0.255\nip nat inside source list 1 interface g0/0 overload\n${natCfg}${r1}`,
        ISP: itf('g0/0', '203.0.113.1', '255.255.255.252') + itf('g0/1', '198.51.100.1'),
      },
      hosts: { WEB: { ip: '192.168.1.20', gw: '192.168.1.1' }, PC1: { ip: '198.51.100.10', gw: '198.51.100.1' } },
      servers: { WEB: { http: { enabled: true, page: '<h1>Shop</h1>' } } },
    });
  it('publishes one port of an inside server', () => {
    expect(httpGet(pf(''), 'PC1', 'http://203.0.113.2').ok).toBe(false);
    const t = pf('ip nat inside source static tcp 192.168.1.20 80 interface g0/0 80\nip nat inside source static tcp 192.168.1.20 80 203.0.113.2 8080\n');
    expect(httpGet(t, 'PC1', 'http://203.0.113.2').body).toBe('<h1>Shop</h1>');
    expect(httpGet(t, 'PC1', 'http://203.0.113.2:8080').body).toBe('<h1>Shop</h1>');
    expect(httpGet(t, 'PC1', 'http://203.0.113.2:81').ok).toBe(false);
    expect(ok(t, 'WEB', '198.51.100.10')).toBe(true); // PAT still works for the server
    expect(cli(t, 'R1', 'show ip nat translations')).toMatch(/tcp\s+203\.0\.113\.2:80\s+192\.168\.1\.20:80/);
    cli(t, 'R1', 'configure terminal', 'no ip nat inside source static tcp 192.168.1.20 80 interface g0/0 80');
    expect(httpGet(t, 'PC1', 'http://203.0.113.2').ok).toBe(false);
  });
});

/** PC1 (automatic) and PC2 (static) - SW1 - R1 - S1, IPv6 only */
function six(r1: string) {
  return build({
    devices: [at('R1', 'router'), at('SW1', 'switch'), at('PC1', 'pc'), at('PC2', 'pc'), at('S1', 'server')],
    links: [['PC1', 'fa0', 'SW1', 'fa0/1'], ['PC2', 'fa0', 'SW1', 'fa0/2'], ['SW1', 'g0/1', 'R1', 'g0/0'], ['S1', 'fa0', 'R1', 'g0/1']],
    config: { R1: `ipv6 unicast-routing\ninterface g0/1\n ipv6 address 2001:db8:2::1/64\n no shutdown\ninterface g0/0\n ipv6 address 2001:db8:1::1/64\n no shutdown\n${r1}` },
    hosts: { PC1: { ipv6: 'auto' }, PC2: { ipv6: '2001:db8:1::20/64', gw6: '2001:db8:1::1' }, S1: { ipv6: '2001:db8:2::30/64', gw6: '2001:db8:2::1' } },
    servers: { S1: { http: { enabled: true, page: '<h1>v6</h1>' }, dns: { enabled: true, records: [{ name: 'web.office.local', type: 'AAAA', value: '2001:db8:2::30' }] } } },
  });
}
const pc = (t: Topology, id: string, line: string) => new Session(t, id).input(line).text;

describe('IPv6 access lists', () => {
  it('permits the web, blocks the rest; Neighbor Discovery stays allowed', () => {
    const t = six(' ipv6 traffic-filter WEB in\n exit\nipv6 access-list WEB\n permit tcp any host 2001:db8:2::30 eq 80\n');
    expect(httpGet(t, 'PC2', 'http://[2001:db8:2::30]/').body).toBe('<h1>v6</h1>');
    const r = ping6(t, 'PC2', '2001:db8:2::30', 3);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/inbound IPv6 ACL WEB on R1 Gi0\/0/);
    expect(cli(t, 'R1', 'show ipv6 access-list')).toMatch(/permit tcp any host 2001:DB8:2::30 eq www \(\d+ match(es)?\) sequence 10/);
  });
  it('an explicit "deny ipv6 any any" also stops Neighbor Discovery', () => {
    const t = six(' ipv6 traffic-filter X in\n exit\nipv6 access-list X\n permit icmp any any echo-request\n deny ipv6 any any\n');
    expect(ping6(t, 'PC2', '2001:db8:2::30', 3).reason).toMatch(/also blocks Neighbor Discovery/);
    const u = six(' ipv6 traffic-filter X in\n exit\nipv6 access-list X\n permit icmp any any nd-na\n permit icmp any any nd-ns\n permit icmp any any echo-request\n deny ipv6 any any\n');
    expect(ping6(u, 'PC2', '2001:db8:2::30', 3).ok).toBe(true);
  });
});

describe('SSH over IPv6', () => {
  it('works, and ipv6 access-class limits it', () => {
    const ssh = 'ip domain-name lab.local\ncrypto key generate rsa general-keys modulus 2048\nusername admin privilege 15 secret Admin123\nline vty 0 4\n login local\n transport input ssh\n';
    const login = (t: Topology) => {
      const s = new Session(t, 'PC2');
      const text = s.input('ssh -l admin 2001:db8:1::1').text;
      if (!s.pending.length) return text;
      s.input('Admin123');
      return s.prompt();
    };
    const ok = six(` exit\nhostname GW\n${ssh}`);
    expect(login(ok)).toBe('GW#');
    const no = six(` exit\nhostname GW\nipv6 access-list ADMIN\n permit ipv6 host 2001:db8:1::99 any\n exit\n${ssh} ipv6 access-class ADMIN in\n`);
    expect(login(no)).toMatch(/refused[\s\S]*ipv6 access-class ADMIN/);
    expect(runningConfig(no.devices.R1)).toMatch(/ ipv6 access-class ADMIN in/);
  });
});

describe('DHCPv6', () => {
  it('stateful: address and DNS from the pool', () => {
    const t = six(' ipv6 nd managed-config-flag\n ipv6 nd prefix default no-autoconfig\n ipv6 dhcp server LAN\n exit\nipv6 dhcp pool LAN\n address prefix 2001:db8:1::/64\n dns-server 2001:db8:2::30\n domain-name office.local\n');
    const g = getState6(t).addrs.get('PC1|FastEthernet0')!.filter((a) => a.type === 'global');
    expect(g.map((a) => a.origin)).toEqual(['dhcp']);
    expect(pc(t, 'PC1', 'ipconfig /all')).toMatch(/\(DHCPv6\)[\s\S]*DNS Servers.*2001:DB8:2::30/i);
    expect(httpGet(t, 'PC1', 'http://web.office.local').body).toBe('<h1>v6</h1>');
    expect(pc(t, 'PC1', 'nslookup web.office.local')).toMatch(/2001:db8:2::30/i);
    expect(cli(t, 'R1', 'show ipv6 dhcp binding')).toMatch(/Client: FE80::[\s\S]*Address: 2001:DB8:1:/);
  });
  it('stateless: SLAAC address, only DNS from the server', () => {
    const t = six(' ipv6 nd other-config-flag\n ipv6 dhcp server LAN\n exit\nipv6 dhcp pool LAN\n dns-server 2001:db8:2::30\n');
    expect(getState6(t).addrs.get('PC1|FastEthernet0')!.filter((a) => a.type === 'global').map((a) => a.origin)).toEqual(['slaac']);
    expect(httpGet(t, 'PC1', 'http://web.office.local').ok).toBe(true);
    expect(cli(t, 'R1', 'show ipv6 interface g0/0')).toMatch(/stateless autoconfig[\s\S]*DHCP to obtain other configuration/);
  });
  it('a relay agent asks a server in another network', () => {
    const relay = (more: string) =>
      build({
        devices: [at('R1', 'router'), at('R2', 'router'), at('PC1', 'pc')],
        links: [['PC1', 'fa0', 'R1', 'g0/0'], ['R1', 'g0/1', 'R2', 'g0/0']],
        config: {
          R1: `ipv6 unicast-routing\ninterface g0/0\n ipv6 address 2001:db8:1::1/64\n ipv6 nd managed-config-flag\n ipv6 nd prefix default no-autoconfig\n ipv6 dhcp relay destination 2001:db8:12::2\n no shutdown\ninterface g0/1\n ipv6 address 2001:db8:12::1/64\n no shutdown\n`,
          R2: `ipv6 unicast-routing\nipv6 dhcp pool LAN1\n address prefix 2001:db8:1::/64\n exit\ninterface g0/0\n ipv6 address 2001:db8:12::2/64\n no shutdown\n${more}`,
        },
        hosts: { PC1: { ipv6: 'auto' } },
      });
    const t = relay(' ipv6 dhcp server LAN1\n');
    expect(getState6(t).dhcp.get('PC1')).toMatchObject({ server: 'R2', relay: 'R1', pool: 'LAN1' });
    expect(getState6(relay('')).dhcpFail.get('PC1')).toMatch(/"ipv6 dhcp server" is not configured there/);
  });
});

describe('STP guard and VTP', () => {
  const three = (sw3: string, sw1 = '') =>
    build({
      devices: [at('SW1', 'switch'), at('SW2', 'switch'), at('SW3', 'switch')],
      links: [['SW1', 'g0/1', 'SW2', 'g0/1'], ['SW1', 'fa0/24', 'SW3', 'fa0/24']],
      config: { SW1: `spanning-tree vlan 1 root primary\n${sw1}`, SW3: sw3 },
    });
  it('root guard blocks a port with a better BPDU', () => {
    const better = 'spanning-tree vlan 1 priority 0\n';
    expect(getState(three(better)).stp.get(1)!.bridges.get('SW2')!.rootDev).toBe('SW3');
    const t = three(better, 'interface fa0/24\n spanning-tree guard root\n');
    expect(getState(t).stp.get(1)!.bridges.get('SW2')!.rootDev).toBe('SW1');
    expect(cli(t, 'SW1', 'show spanning-tree inconsistentports')).toMatch(/VLAN0001\s+FastEthernet0\/24\s+Root Inconsistent/);
    expect(cli(t, 'SW1', 'show spanning-tree')).toMatch(/Fa0\/24\s+Desg BLK.*\*ROOT_Inc/);
  });
  it('BPDU filter hides the other switch, loop guard then keeps the port closed', () => {
    const ring = (sw3: string) =>
      build({
        devices: [at('SW1', 'switch'), at('SW2', 'switch'), at('SW3', 'switch')],
        links: [['SW1', 'g0/1', 'SW2', 'g0/1'], ['SW1', 'fa0/1', 'SW3', 'fa0/1'], ['SW2', 'fa0/2', 'SW3', 'fa0/2']],
        config: { SW1: 'spanning-tree vlan 1 root primary\n', SW2: 'spanning-tree vlan 1 root secondary\ninterface fa0/2\n spanning-tree bpdufilter enable\n', SW3: sw3 },
      });
    const port = (t: Topology) => getState(t).stp.get(1)!.bridges.get('SW3')!.ports.find((p) => p.port === 'FastEthernet0/2')!;
    expect(port(ring('')).state).toBe('FWD'); // a loop
    const t = ring('interface fa0/2\n spanning-tree guard loop\n');
    expect(port(t)).toMatchObject({ state: 'BLK', why: 'LOOP_Inc' });
    expect(cli(t, 'SW3', 'show spanning-tree inconsistentports')).toMatch(/Loop Inconsistent/);
  });
  const trunk = (p: string) => `interface ${p}\n switchport mode trunk\n exit\n`;
  const vtp = (sw2: string) =>
    build({
      devices: [at('SW1', 'switch'), at('SW2', 'switch'), at('SW3', 'switch')],
      links: [['SW1', 'g0/1', 'SW2', 'g0/1'], ['SW2', 'g0/2', 'SW3', 'g0/1']],
      config: { SW1: trunk('g0/1') + 'vtp domain SHALA\nvtp password abc\n', SW2: trunk('g0/1') + trunk('g0/2') + sw2, SW3: trunk('g0/1') + 'vtp mode client\nvtp domain SHALA\nvtp password abc\n' },
    });
  const names = (t: Topology, id: string) => {
    getState(t);
    return Object.keys(t.devices[id].ios!.vlans).filter((v) => Number(v) < 1002);
  };
  it('VTP: clients take the VLANs of the server, a transparent switch passes them on', () => {
    const t = vtp('vtp mode transparent\n');
    applyConfig(t, 'SW1', 'vlan 10\n name SALES\nvlan 20');
    expect(names(t, 'SW3')).toEqual(['1', '10', '20']);
    expect(t.devices.SW3.ios!.vlans[10].name).toBe('SALES');
    expect(names(t, 'SW2')).toEqual(['1']);
    expect(cli(t, 'SW3', 'configure terminal', 'vlan 30')).toMatch(/not allowed when device is in CLIENT mode/);
    applyConfig(t, 'SW1', 'no vlan 20');
    expect(names(t, 'SW3')).toEqual(['1', '10']);
    expect(cli(t, 'SW3', 'show vtp status')).toMatch(/VTP Domain Name\s+: SHALA[\s\S]*Client[\s\S]*Configuration Revision\s+: [1-9]/);
  });
  it('VTP: a different password stops the update', () => {
    const t = vtp('vtp mode client\nvtp domain SHALA\nvtp password other\n');
    applyConfig(t, 'SW1', 'vlan 10');
    expect(names(t, 'SW2')).toEqual(['1']);
    expect(cli(t, 'SW2', 'show vtp status')).toMatch(/VTP password of SW1 is different/);
  });
});

describe('speed', () => {
  it('60 routers with OSPF in three areas are ready in a moment', () => {
    const n = 60;
    const spec: ScenarioSpec = { devices: [], links: [], config: {} };
    const area = (i: number) => (i < 20 ? 1 : i < 40 ? 0 : 2);
    for (let i = 0; i < n; i++) {
      spec.devices.push(at(`R${i}`, 'router'));
      if (i) spec.links.push([`R${i - 1}`, 'g0/1', `R${i}`, 'g0/0']);
      spec.config![`R${i}`] = `${i ? itf('g0/0', `10.0.${i - 1}.2`) : ''}${itf('g0/1', `10.0.${i}.1`)}${itf('lo0', `172.16.${i}.1`)}router ospf 1\n${i ? ` network 10.0.${i - 1}.0 0.0.0.255 area ${area(i - 1)}\n` : ''} network 10.0.${i}.0 0.0.0.255 area ${area(i)}\n network 172.16.${i}.0 0.0.0.255 area ${area(i)}\n`;
    }
    const t = build(spec);
    const t0 = performance.now();
    t.rev++;
    expect(codes(t, 'R0').length).toBeGreaterThan(100);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(ok(t, 'R0', `172.16.${n - 1}.1`)).toBe(true);
  });
});

describe('running-config', () => {
  it('everything new is printed so that it can be pasted back', () => {
    const cfg = {
      R1: `interface lo0
 ip address 5.5.5.5 255.255.255.255
 exit
${gre(1, P2, ' tunnel key 7\n keepalive 5 4\n ip ospf cost 5\n')}${vpn(P2, A, B, { nat: natCfg })}ip nat inside source static tcp 192.168.1.10 80 interface g0/0 80
ip nat inside source static udp 192.168.1.10 53 203.0.113.9 53
router ospf 1
 router-id 1.1.1.1
 area 1 stub no-summary
 area 1 default-cost 7
 area 2 nssa default-information-originate
 area 3 range 10.3.0.0 255.255.0.0
 area 4 virtual-link 9.9.9.9
 area 0 authentication message-digest
 redistribute eigrp 100 subnets metric 30 metric-type 1 route-map RM
 redistribute static subnets
 summary-address 10.9.0.0 255.255.0.0
 default-metric 25
 distance ospf external 200
 maximum-paths 2
 default-information originate always metric 5 metric-type 1
 network 10.0.0.0 0.0.0.3 area 0
router eigrp 100
 redistribute ospf 1 metric 10000 100 255 1 1500
 default-metric 1000 10 255 1 1500
 distance eigrp 80 160
 network 192.168.1.0
router rip
 version 2
 redistribute ospf 1 metric 4
 default-metric 3
 network 192.168.1.0
router bgp 65001
 bgp router-id 5.5.5.5
 neighbor 203.0.113.1 remote-as 100
 neighbor 203.0.113.1 description ISP
 neighbor 2.2.2.2 remote-as 65001
 neighbor 2.2.2.2 update-source lo0
 neighbor 2.2.2.2 next-hop-self
 network 192.168.1.0
 redistribute connected
ip prefix-list PL seq 5 permit 10.0.0.0/8 le 24
route-map RM permit 10
 match ip address prefix-list PL
 set metric 50
route-map RM deny 20
interface g0/1
 ip ospf network point-to-point
 ip ospf authentication message-digest
 ip ospf message-digest-key 1 md5 SECRET
 ip summary-address eigrp 100 192.168.0.0 255.255.0.0
 ipv6 traffic-filter F6 in
 ipv6 dhcp server P6
 ipv6 nd other-config-flag
ipv6 access-list F6
 permit tcp any any eq 443
 remark all others
 deny icmp any host 2001:db8::1 echo-request log
ipv6 dhcp pool P6
 address prefix 2001:db8:1::/64
 dns-server 2001:db8:2::30
`,
    };
    const t = wan(cfg.R1, '');
    const text = runningConfig(t.devices.R1);
    const u = wan('', '');
    const lines = text.split('\n').filter((l) => l && !/^(Building|Current|version|end|!|hostname)/.test(l));
    expect(applyConfig(u, 'R1', lines.join('\n'))).toEqual([]);
    expect(runningConfig(u.devices.R1).split('\n').filter((l) => !l.startsWith('Current'))).toEqual(text.split('\n').filter((l) => !l.startsWith('Current')));
  });
});
