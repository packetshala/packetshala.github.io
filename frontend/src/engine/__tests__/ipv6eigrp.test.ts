import { describe, it, expect } from 'vitest';
import { buildScenario } from '../scenario';
import { Session } from '../cli/session';
import { getState } from '../compute';
import { getState6 } from '../compute6';
import { ping6, traceroute6 } from '../sim6';
import { ping } from '../sim';
import { eui64, fmt6, parse6, linkLocalFor } from '../ip6';

const cli = (t: ReturnType<typeof v6Lab>, dev: string, lines: string) => {
  const s = new Session(t, dev);
  s.input('enable');
  s.input('conf t');
  const outs = lines.split('\n').map((l) => s.input(l.trim()).text);
  s.input('end');
  return { s, outs };
};

// PC1 - SW1 - R1 ==(g0/1)== R2 - SW2 - PC2
const v6Lab = () =>
  buildScenario(
    {
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'R2', type: 'router', x: 0, y: 0 },
        { id: 'SW1', type: 'switch', x: 0, y: 0 },
        { id: 'SW2', type: 'switch', x: 0, y: 0 },
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
        { id: 'PC2', type: 'pc', x: 0, y: 0 },
      ],
      links: [
        ['R1', 'g0/0', 'SW1', 'g0/1'],
        ['R1', 'g0/1', 'R2', 'g0/1'],
        ['R2', 'g0/0', 'SW2', 'g0/1'],
        ['PC1', 'fa0', 'SW1', 'fa0/1'],
        ['PC2', 'fa0', 'SW2', 'fa0/1'],
      ],
      config: {
        R1: `hostname R1
interface g0/0
 no shutdown
interface g0/1
 no shutdown`,
        R2: `hostname R2
interface g0/0
 no shutdown
interface g0/1
 no shutdown`,
      },
      hosts: {},
    },
    { strict: true },
  ).topo;

describe('IPv6 helpers', () => {
  it('formats and builds EUI-64 / link-local', () => {
    expect(fmt6(parse6('2001:0db8:0000:0000:0000:0000:0000:0001')!)).toBe('2001:DB8::1');
    expect(fmt6(parse6('2001:db8:0:1:0:0:0:0')!)).toBe('2001:DB8:0:1::');
    // 0050.7966.6800 -> 0250:79FF:FE66:6800
    expect(fmt6(linkLocalFor('0050.7966.6800'))).toBe('FE80::250:79FF:FE66:6800');
    expect(eui64('0050.7966.6800').toString(16)).toBe('25079fffe666800');
  });
});

describe('IPv6 static routing + SLAAC', () => {
  const build = () => {
    const t = v6Lab();
    const r1 = cli(t, 'R1', `ipv6 unicast-routing
interface g0/0
ipv6 address 2001:db8:1::1/64
interface g0/1
ipv6 address 2001:db8:12::1/64
exit
ipv6 route 2001:db8:2::/64 2001:db8:12::2`);
    cli(t, 'R2', `ipv6 unicast-routing
interface g0/0
ipv6 address 2001:db8:2::1/64
interface g0/1
ipv6 address 2001:db8:12::2/64
exit
ipv6 route ::/0 g0/1 2001:db8:12::1`);
    t.devices.PC1.host!.ipv6Mode = 'auto';
    t.devices.PC2.host!.ipv6Mode = 'static';
    t.devices.PC2.host!.ipv6 = '2001:db8:2::10/64';
    t.devices.PC2.host!.ipv6Gateway = '2001:db8:2::1';
    t.rev++;
    return { t, r1 };
  };

  it('accepts the commands and writes running-config', () => {
    const { t, r1 } = build();
    expect(r1.outs.every((o) => o === '')).toBe(true);
    const rc = r1.s.input('show running-config').text;
    expect(rc).toMatch(/ipv6 unicast-routing/);
    expect(rc).toMatch(/ ipv6 address 2001:DB8:1::1\/64/);
    expect(rc).toMatch(/ipv6 route 2001:DB8:2::\/64 2001:DB8:12::2/);
    const s = new Session(t, 'R1');
    s.input('enable');
    const rt = s.input('show ipv6 route').text;
    expect(rt).toMatch(/C  2001:DB8:1::\/64 \[0\/0\]/);
    expect(rt).toMatch(/L  2001:DB8:1::1\/128/);
    expect(rt).toMatch(/S  2001:DB8:2::\/64 \[1\/0\]/);
    expect(s.input('show ipv6 interface brief').text).toMatch(/FE80::/);
    expect(s.input('show ipv6 interface g0/0').text).toMatch(/link-local address is FE80::/);
  });

  it('SLAAC gives PC1 a /64 address and the router link-local as gateway', () => {
    const { t } = build();
    const s6 = getState6(t);
    const pc = t.devices.PC1;
    const nic = pc.interfaces.find((i) => i.kind !== 'loopback')!;
    const g = s6.addrs.get(`PC1|${nic.name}`)!.find((a) => a.type === 'global')!;
    expect(fmt6(g.addr).startsWith('2001:DB8:1:0:')).toBe(true);
    expect(s6.gw.get('PC1')?.from).toBe('ra');
  });

  it('pings end to end across two routers', () => {
    const { t } = build();
    const r = ping6(t, 'PC1', '2001:db8:2::10', 4);
    expect(r.ok).toBe(true);
    expect(r.steps.some((x) => x.kind === 'ndp')).toBe(true);
    expect(r.steps.some((x) => x.v6 && x.ttl !== undefined)).toBe(true);
    const tr = traceroute6(t, 'PC1', '2001:db8:2::10');
    expect(tr.reached).toBe(true);
    expect(tr.hops.length).toBe(3);
    // IOS ping
    const s = new Session(t, 'R1');
    s.input('enable');
    expect(s.input('ping 2001:db8:2::10').text).toMatch(/Success rate is (80|100) percent/);
  });

  it('fails with a hint when ipv6 unicast-routing is missing', () => {
    const { t } = build();
    cli(t, 'R1', 'no ipv6 unicast-routing');
    const r = ping6(t, 'PC1', '2001:db8:2::10', 2);
    expect(r.ok).toBe(false);
    expect(r.reason ?? '').toMatch(/unicast-routing|router/i);
  });

  it('refuses ipv6 router ospf without unicast-routing', () => {
    const t = v6Lab();
    const { outs } = cli(t, 'R1', 'ipv6 router ospf 1');
    expect(outs[0]).toMatch(/IPv6 routing not enabled/);
  });
});

describe('OSPFv3', () => {
  it('forms an adjacency and learns the remote LAN', () => {
    const t = v6Lab();
    const r1 = cli(t, 'R1', `ipv6 unicast-routing
ipv6 router ospf 1
router-id 1.1.1.1
exit
interface g0/0
ipv6 address 2001:db8:1::1/64
ipv6 ospf 1 area 0
interface g0/1
ipv6 address 2001:db8:12::1/64
ipv6 ospf 1 area 0`);
    expect(r1.outs.every((o) => o === '')).toBe(true);
    cli(t, 'R2', `ipv6 unicast-routing
ipv6 router ospf 1
router-id 2.2.2.2
exit
interface g0/0
ipv6 address 2001:db8:2::1/64
ipv6 ospf 1 area 0
interface g0/1
ipv6 address 2001:db8:12::2/64
ipv6 ospf 1 area 0`);
    const s = new Session(t, 'R1');
    s.input('enable');
    expect(s.input('show ipv6 ospf neighbor').text).toMatch(/2\.2\.2\.2\s+1\s+FULL\//);
    expect(s.input('show ipv6 route ospf').text).toMatch(/O  2001:DB8:2::\/64 \[110\/2\]\s+via FE80::/);
    expect(s.input('show running-config').text).toMatch(/ipv6 router ospf 1\n router-id 1\.1\.1\.1/);
    t.devices.PC1.host!.ipv6Mode = 'auto';
    t.devices.PC2.host!.ipv6Mode = 'auto';
    t.rev++;
    const pc2 = getState6(t).addrs.get(`PC2|${t.devices.PC2.interfaces[0].name}`)!.find((a) => a.type === 'global')!;
    expect(ping6(t, 'PC1', fmt6(pc2.addr), 3).ok).toBe(true);
    // area mismatch is reported
    cli(t, 'R2', 'interface g0/1\nipv6 ospf 1 area 1');
    expect(new Session(t, 'R1').input('show ipv6 ospf neighbor').text).toMatch(/area mismatch/);
  });
});

describe('EIGRP', () => {
  const lab = () => {
    const t = v6Lab();
    cli(t, 'R1', `interface g0/0
ip address 192.168.1.1 255.255.255.0
interface g0/1
ip address 10.0.12.1 255.255.255.252
exit
router eigrp 100
network 192.168.1.0
network 10.0.12.0 0.0.0.3
no auto-summary`);
    cli(t, 'R2', `interface g0/0
ip address 192.168.2.1 255.255.255.0
interface g0/1
ip address 10.0.12.2 255.255.255.252
exit
router eigrp 100
network 192.168.2.0 0.0.0.255
network 10.0.0.0`);
    Object.assign(t.devices.PC1.interfaces[0], { ip: '192.168.1.10', mask: '255.255.255.0' });
    t.devices.PC1.host!.gateway = '192.168.1.1';
    Object.assign(t.devices.PC2.interfaces[0], { ip: '192.168.2.10', mask: '255.255.255.0' });
    t.devices.PC2.host!.gateway = '192.168.2.1';
    t.rev++;
    return t;
  };

  it('forms neighbours and installs D routes with the classic metric', () => {
    const t = lab();
    const st = getState(t);
    expect(st.eigrp!.get('R1')!.nbrs.length).toBe(1);
    const r = st.routes.get('R1')!.find((x) => x.prefix === '192.168.2.0')!;
    expect(r.code).toBe('D');
    expect(r.ad).toBe(90);
    // GigE: 256 * (10^7/1000000 + (10+10)/10) = 256 * (10 + 2) = 3072
    expect(r.metric).toBe(3072);
    const s = new Session(t, 'R1');
    s.input('enable');
    expect(s.input('show ip route eigrp').text).toMatch(/D\s+192\.168\.2\.0\/24 \[90\/3072\] via 10\.0\.12\.2/);
    expect(s.input('show ip eigrp neighbors').text).toMatch(/10\.0\.12\.2/);
    expect(s.input('show ip eigrp topology').text).toMatch(/FD is 3072/);
    expect(s.input('show ip protocols').text).toMatch(/Routing Protocol is "eigrp 100"/);
    expect(s.input('show running-config').text).toMatch(/router eigrp 100\n network 192\.168\.1\.0\n network 10\.0\.12\.0 0\.0\.0\.3\n no auto-summary/);
    expect(ping(t, 'PC1', '192.168.2.10', 4).ok).toBe(true);
  });

  it('reports an AS mismatch and no route', () => {
    const t = lab();
    cli(t, 'R2', 'no router eigrp 100\nrouter eigrp 200\nnetwork 10.0.0.0\nnetwork 192.168.2.0');
    const st = getState(t);
    expect(st.eigrp!.get('R1')!.nbrs.length).toBe(0);
    expect(st.eigrp!.get('R1')!.problems.join()).toMatch(/AS number mismatch/);
    expect(st.routes.get('R1')!.some((x) => x.code === 'D')).toBe(false);
  });

  it('passive interface stops the adjacency', () => {
    const t = lab();
    cli(t, 'R1', 'router eigrp 100\npassive-interface g0/1');
    expect(getState(t).eigrp!.get('R1')!.nbrs.length).toBe(0);
  });
});
