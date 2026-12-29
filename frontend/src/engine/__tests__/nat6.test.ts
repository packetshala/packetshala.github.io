// "ip nat outside source", and NAT between IPv6 and IPv4 (NAT-PT).
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { appRequest, ping } from '../sim';
import { appRequest6, ping6 } from '../sim6';
import type { Topology } from '../types';

const at = (id: string, type: ScenarioSpec['devices'][number]['type']) => ({ id, type, x: 0, y: 0 });
const build = (s: ScenarioSpec): Topology => buildScenario(s, { strict: true }).topo;
const open = (t: Topology, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return (...l: string[]) => l.map((x) => s.input(x).text).join('\n');
};

describe('ip nat outside source', () => {
  // two companies use the same network 192.168.1.0/24
  const net = (r1: string) =>
    build({
      devices: [at('R1', 'router'), at('R2', 'router'), at('PC1', 'pc'), at('PC2', 'pc')],
      links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'], ['PC2', 'fa0', 'R2', 'g0/0', 'copper-cross']],
      config: {
        R1: `interface g0/0\n ip address 192.168.1.1 255.255.255.0\n ip nat inside\n no shutdown\ninterface g0/1\n ip address 10.0.0.1 255.255.255.252\n ip nat outside\n no shutdown\n${r1}`,
        R2: 'interface g0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 10.0.0.2 255.255.255.252\n no shutdown\nip route 172.16.1.0 255.255.255.0 10.0.0.1',
      },
      hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, PC2: { ip: '192.168.1.20', gw: '192.168.1.1' } },
    });
  it('translates the destination on the way out and the source on the way in', () => {
    const t = net('ip nat inside source static 192.168.1.10 172.16.1.10\nip nat outside source static 192.168.1.20 172.16.2.20\nip route 172.16.2.0 255.255.255.0 10.0.0.2');
    const r = ping(t, 'PC1', '172.16.2.20');
    expect(r.ok, r.reason).toBe(true);
    const say = r.steps.filter((s) => s.kind === 'nat').map((s) => s.text);
    expect(say).toContain('NAT (inside->outside): destination 172.16.2.20 translated to 192.168.1.20 (ip nat outside source)');
    expect(say).toContain('NAT (outside->inside): source 192.168.1.20 translated to 172.16.2.20 (ip nat outside source)');
    expect(ping(t, 'PC2', '172.16.1.10').ok).toBe(true);
    expect(open(t, 'R1')('show ip nat translations')).toMatch(/--- {2}--- +--- +172\.16\.2\.20 +192\.168\.1\.20/);
    expect(runningConfig(t.devices.R1)).toMatch(/^ip nat outside source static 192\.168\.1\.20 172\.16\.2\.20$/m);
  });
  it('add-route makes the route by itself', () => {
    const t = net('ip nat inside source static 192.168.1.10 172.16.1.10\nip nat outside source static 192.168.1.20 172.16.2.20 add-route\nip route 192.168.1.20 255.255.255.255 10.0.0.2');
    expect(open(t, 'R1')('show ip route')).toMatch(/S +172\.16\.2\.20\/?(32)? \[1\/0\] via 192\.168\.1\.20|172\.16\.2\.20/);
    expect(ping(t, 'PC1', '172.16.2.20').ok).toBe(true);
  });
  it('a pool gives every outside host its own address', () => {
    const t = net('ip nat inside source static 192.168.1.10 172.16.1.10\naccess-list 7 permit 192.168.1.0 0.0.0.255\nip nat pool FAR 172.16.2.1 172.16.2.9 netmask 255.255.255.0\nip nat outside source list 7 pool FAR\nip route 172.16.2.0 255.255.255.0 10.0.0.2');
    const r = ping(t, 'PC2', '172.16.1.10');
    expect(r.ok, r.reason).toBe(true);
    expect(open(t, 'R1')('show ip nat translations')).toMatch(/172\.16\.2\.1 +192\.168\.1\.20/);
  });
});

describe('NAT-PT: IPv6 and IPv4 talk to each other', () => {
  const net = (nat: string) =>
    build({
      devices: [at('R1', 'router'), at('PC6', 'pc'), at('SRV', 'server')],
      links: [['PC6', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['R1', 'g0/1', 'SRV', 'fa0', 'copper-cross']],
      config: { R1: `ipv6 unicast-routing\ninterface g0/0\n ipv6 address 2001:db8:1::1/64\n ipv6 nat\n no shutdown\ninterface g0/1\n ip address 192.168.30.9 255.255.255.0\n ipv6 nat\n no shutdown\n exit\nipv6 nat prefix 2001:db8:0:0:0:1::/96\n${nat}` },
      hosts: { PC6: { ipv6: '2001:db8:1::10/64', gw6: '2001:db8:1::1' }, SRV: { ip: '192.168.30.1', gw: '192.168.30.9' } },
    });
  it('static in both directions', () => {
    const t = net('ipv6 nat v4v6 source 192.168.30.1 2001:db8::1:0:1\nipv6 nat v6v4 source 2001:db8:1::10 192.168.30.66');
    const r = ping6(t, 'PC6', '2001:db8::1:0:1');
    expect(r.ok, r.reason).toBe(true);
    expect(r.steps.filter((s) => s.kind === 'nat').map((s) => s.text)[0]).toMatch(/NAT-PT: the IPv6 packet becomes an IPv4 packet: 2001:DB8:1::10 -> 192\.168\.30\.66/);
    const back = ping(t, 'SRV', '192.168.30.66');
    expect(back.ok, back.reason).toBe(true);
    const web = appRequest6(t, 'PC6', '2001:db8::1:0:1', 'tcp', 80, 'HTTP');
    expect(web.ok, web.reason).toBe(true);
    expect(web.srcSeen).toBe('192.168.30.66');
    const r1 = open(t, 'R1');
    expect(r1('show ipv6 nat translations')).toMatch(/192\.168\.30\.1 +2001:DB8::1:0:1[^]*192\.168\.30\.66 +2001:DB8:1::10/);
    expect(runningConfig(t.devices.R1)).toMatch(/^ipv6 nat v6v4 source 2001:DB8:1::10 192\.168\.30\.66$/m);
  });
  it('a pool for the IPv6 hosts and v4-mapped addresses', () => {
    const t = net('ipv6 access-list SIX\n permit ipv6 2001:db8:1::/64 any\n exit\nipv6 nat v6v4 source list SIX pool FOUR\nipv6 nat v6v4 pool FOUR 192.168.30.100 192.168.30.110 prefix-length 24\ninterface g0/0\n ipv6 nat prefix 2001:db8:0:0:0:1::/96 v4-mapped');
    // 192.168.30.1 = c0a8:1e01
    const r = ping6(t, 'PC6', '2001:db8:0:0:0:1:c0a8:1e01');
    expect(r.ok, r.reason).toBe(true);
    const r1 = open(t, 'R1');
    expect(r1('show ipv6 nat translations')).toMatch(/icmp +192\.168\.30\.100 +2001:DB8:1::10/);
    expect(r1('show ipv6 nat statistics')).toMatch(/Total active translations: 1 \(0 static, 1 dynamic; 0 extended\)[^]*Misses: 1/);
    // nobody from the IPv4 side can begin
    expect(ping(t, 'SRV', '192.168.30.105').ok).toBe(false);
  });
  it('says what is missing', () => {
    const t = net('ipv6 nat v4v6 source 192.168.30.1 2001:db8::1:0:1');
    expect(ping6(t, 'PC6', '2001:db8::1:0:1').reason).toMatch(/NAT-PT has no IPv4 address for the sender/);
    expect(ping6(t, 'PC6', '2001:db8::1:0:9').reason).toMatch(/NAT-PT has no IPv4 address for 2001:DB8::1:0:9/);
    applyConfig(t, 'R1', 'interface g0/1\n no ipv6 nat');
    expect(appRequest(t, 'SRV', '192.168.30.66', 'tcp', 80, 'HTTP').ok).toBe(false);
  });
});
