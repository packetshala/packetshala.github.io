// Packet flow: every step knows its cable, direction, tag and message (2.4.0)
import { describe, expect, it } from 'vitest';
import type { ScenarioSpec } from '../scenario';
import { buildScenario } from '../scenario';
import type { SimStep, Topology } from '../types';
import { ping, traceroute, appRequest } from '../sim';
import { ping6, traceroute6 } from '../sim6';
import { dhcpRenew, dnsResolve, httpGet } from '../services';
import { Session } from '../cli/session';
import { addressOf, changesAt, devicesOf, groupsOf, marksOf, runTest, wiresOf } from '../flow';

const build = (s: ScenarioSpec) => buildScenario(s, { strict: true }).topo;
const at = (id: string, type: ScenarioSpec['devices'][number]['type']) => ({ id, type, x: 0, y: 0 });
const titles = (steps: SimStep[]) => groupsOf(steps).filter((g) => !g.again).map((g) => g.msg?.title);
/** "PC1>SW1" for every cable, with "#10" for a tag */
const way = (t: Topology, steps: SimStep[]) => steps.map((s) => wiresOf(s).map((w) => `${t.devices[w.from].name}>${t.devices[w.to].name}${w.tag ? `#${w.tag}` : ''}`).join(' ')).filter(Boolean);

/** every cable exists, joins the two devices of the step, and a message never jumps */
function consistent(t: Topology, steps: SimStep[]) {
  const pos = new Map<unknown, string>();
  for (const s of steps) {
    expect(s.msg, s.text).toBeTruthy();
    expect(s.text).not.toMatch(/undefined|NaN| {2}/);
    for (const w of wiresOf(s)) {
      const l = t.links.find((x) => x.id === w.linkId);
      if (l) expect([l.a.device, l.b.device].sort()).toEqual([w.from, w.to].sort());
      expect(w.from).not.toBe(w.to);
    }
    const one = s.linkId && !s.wires && s.l4 !== 'arp' && s.l4 !== 'ndp' && s.app !== 'DHCP';
    if (one && pos.has(s.msg)) expect(s.device, `${s.text}: the packet was at ${pos.get(s.msg)}`).toBe(pos.get(s.msg));
    if (one) pos.set(s.msg, s.to!);
  }
}

/** two VLANs, router on a stick, R1 - R2 over a serial line, a web server behind R2 */
const office = (extra: Partial<ScenarioSpec> = {}): ScenarioSpec => ({
  devices: [at('PC1', 'pc'), at('PC2', 'pc'), at('PC3', 'pc'), at('SW1', 'switch'), at('R1', 'router'), at('R2', 'router'), at('S1', 'server')],
  links: [
    ['PC1', 'Fa0', 'SW1', 'Fa0/1'],
    ['PC2', 'Fa0', 'SW1', 'Fa0/2'],
    ['PC3', 'Fa0', 'SW1', 'Fa0/3'],
    ['R1', 'Gi0/0', 'SW1', 'Gi0/1'],
    ['R1', 'Se0/1/0', 'R2', 'Se0/1/0', 'serial'],
    ['S1', 'Fa0', 'R2', 'Gi0/0'],
  ],
  config: {
    SW1: 'vlan 10\nvlan 20\nexit\ninterface range fa0/1 - 2\nswitchport mode access\nswitchport access vlan 10\ninterface fa0/3\nswitchport mode access\nswitchport access vlan 20\ninterface g0/1\nswitchport mode trunk',
    R1: 'interface g0/0\nno shutdown\ninterface g0/0.10\nencapsulation dot1q 10\nip address 10.0.10.1 255.255.255.0\ninterface g0/0.20\nencapsulation dot1q 20\nip address 10.0.20.1 255.255.255.0\ninterface s0/1/0\nip address 10.0.12.1 255.255.255.252\nno shutdown\nexit\nip route 0.0.0.0 0.0.0.0 10.0.12.2',
    R2: 'interface s0/1/0\nip address 10.0.12.2 255.255.255.252\nno shutdown\ninterface g0/0\nip address 10.0.50.1 255.255.255.0\nno shutdown\nexit\nip route 10.0.0.0 255.255.0.0 10.0.12.1',
  },
  hosts: {
    PC1: { ip: '10.0.10.11', gw: '10.0.10.1', dns: '10.0.50.10' },
    PC2: { ip: '10.0.10.12', gw: '10.0.10.1' },
    PC3: { ip: '10.0.20.13', gw: '10.0.20.1' },
    S1: { ip: '10.0.50.10', gw: '10.0.50.1' },
  },
  servers: { S1: { http: { enabled: true, https: false, html: '<h1>Hi</h1>' }, dns: { enabled: true, records: [{ name: 'www.a.com', type: 'A', value: '10.0.50.10' }] } } } as ScenarioSpec['servers'],
  ...extra,
});

describe('direction, tag and flood', () => {
  it('goes there and back over the trunk', () => {
    const t = build(office());
    const r = ping(t, 'PC1', '10.0.20.13', 2);
    expect(r.ok).toBe(true);
    consistent(t, r.steps);
    expect(titles(r.steps)).toEqual(['ICMP echo request', 'ARP: who has 10.0.10.1?', 'ARP: who has 10.0.20.13?', 'ICMP echo reply']);
    expect(way(t, r.steps)).toEqual([
      // ARP for the gateway: a flood in VLAN 10, the answer comes back
      'PC1>SW1',
      'SW1>PC2 SW1>R1#10',
      'R1>SW1#10',
      'SW1>PC1',
      'PC1>SW1',
      'SW1>R1#10',
      // ARP in VLAN 20
      'R1>SW1#20',
      'SW1>PC3',
      'PC3>SW1',
      'SW1>R1#20',
      'R1>SW1#20',
      'SW1>PC3',
      // the reply
      'PC3>SW1',
      'SW1>R1#20',
      'R1>SW1#10',
      'SW1>PC1',
    ]);
    const flood = r.steps.find((s) => s.wires && s.op === 'request')!;
    expect(flood.others).toEqual([{ device: 'PC2', why: 'not their IP address' }]);
    expect(flood.text).toMatch(/PC2 ignores it: not its IP address/);
    expect(marksOf(r.steps, r.steps.indexOf(flood)).get('PC2')?.mark).toBe('ignore');
    expect(marksOf(r.steps, r.steps.length - 1).get('PC1')?.mark).toBe('done');
    // the second ping needs no ARP
    expect(titles(ping(t, 'PC1', '10.0.20.13', 1).steps)).toEqual(['ICMP echo request', 'ICMP echo reply']);
  });

  it('says what each device changed', () => {
    const t = build(office());
    ping(t, 'PC1', '10.0.20.13', 2);
    const { steps } = ping(t, 'PC1', '10.0.20.13', 1);
    const cable = steps.map((s, i) => ({ s, c: changesAt(steps, i) })).filter((x) => x.s.linkId).slice(0, 4);
    const [first, sw, r1, last] = cable;
    expect(first.c).toEqual({});
    expect(sw.c).toEqual({ tag: { before: undefined } });
    expect(sw.s.tag).toBe(10);
    expect(sw.s.text).toMatch(/802\.1Q tag 10 added/);
    expect(Object.keys(r1.c).sort()).toEqual(['dstMac', 'srcMac', 'tag', 'ttl']);
    expect([r1.c.ttl?.before, r1.s.ttl]).toEqual([128, 127]);
    expect(r1.c.srcMac?.before).toBe(first.s.srcMac);
    expect(last.c).toEqual({ tag: { before: 20 } });
    expect(last.s.text).toMatch(/802\.1Q tag 20 removed/);
  });

  it('knows a serial line has no MAC addresses', () => {
    const t = build(office());
    const r = ping(t, 'PC1', '10.0.50.10', 2);
    consistent(t, r.steps);
    const wan = r.steps.find((s) => s.linkId && s.device === 'R1' && s.to === 'R2')!;
    expect(wan.enc).toBe('hdlc');
    expect(wan.srcMac).toBeUndefined();
    expect(changesAt(r.steps, r.steps.indexOf(wan))).toHaveProperty('enc');
  });

  it('shows blocked ports in a switch triangle, and does not run in circles', () => {
    const t = build({
      devices: [at('SW1', 'switch'), at('SW2', 'switch'), at('SW3', 'switch'), at('PC1', 'pc'), at('PC2', 'pc')],
      links: [
        ['SW1', 'Gi0/1', 'SW2', 'Gi0/1'],
        ['SW2', 'Gi0/2', 'SW3', 'Gi0/2'],
        ['SW3', 'Gi0/1', 'SW1', 'Gi0/2'],
        ['PC1', 'Fa0', 'SW2', 'Fa0/1'],
        ['PC2', 'Fa0', 'SW3', 'Fa0/1'],
      ],
      hosts: { PC1: { ip: '10.0.0.1' }, PC2: { ip: '10.0.0.2' } },
    });
    const r = ping(t, 'PC1', '10.0.0.2', 1);
    consistent(t, r.steps);
    const other = r.steps.flatMap((s) => s.others ?? []);
    expect(other).toHaveLength(1);
    expect(other[0]).toMatchObject({ bad: false });
    expect(other[0].why).toMatch(/STP blocking/);
    const arp = r.steps.filter((s) => s.op === 'request');
    expect(arp.length).toBeLessThan(6);
  });

  it('marks the port security that throws the question away', () => {
    const t = build(office({ config: { ...office().config, SW1: office().config!.SW1 + '\ninterface fa0/1\nswitchport port-security\nswitchport port-security mac-address 0000.1111.2222' } }));
    const r = ping(t, 'PC1', '10.0.10.12', 1);
    expect(r.ok).toBe(false);
    consistent(t, r.steps);
    const s = r.steps.find((x) => x.others)!;
    expect(s.others![0]).toMatchObject({ device: 'SW1', bad: true });
    expect(marksOf(r.steps, r.steps.indexOf(s)).get('SW1')?.mark).toBe('drop');
    expect(r.steps[r.steps.length - 1].status).toBe('drop');
  });

  it('shows a reply that reaches the wrong device', () => {
    const t = build(office({ hosts: { ...office().hosts, PC2: { ip: '10.0.10.11', gw: '10.0.10.1' } } }));
    const all = [ping(t, 'PC1', '10.0.50.10', 2), ping(t, 'PC2', '10.0.50.10', 2)];
    const bad = all.find((r) => !r.ok)!;
    expect(all.filter((r) => r.ok)).toHaveLength(1);
    consistent(t, bad.steps);
    expect(bad.steps[bad.steps.length - 1].text).toMatch(/also has the address 10\.0\.10\.11, but it did not ask/);
  });
});

describe('programs', () => {
  it('opens a TCP connection before the web page', () => {
    const t = build(office());
    const r = httpGet(t, 'PC1', 'http://www.a.com/news.html');
    expect(r.ok).toBe(true);
    consistent(t, r.steps);
    expect(titles(r.steps).filter((x) => !x!.startsWith('ARP'))).toEqual(['DNS request', 'DNS answer', 'TCP SYN', 'TCP SYN, ACK', 'TCP ACK', 'HTTP GET', 'HTTP 200 OK', 'TCP FIN, ACK', 'TCP FIN, ACK', 'TCP ACK']);
    const note = (x: string) => r.steps.find((s) => s.msg?.title === x)?.msg?.note;
    expect(note('DNS request')).toBe('www.a.com (A)?');
    expect(note('DNS answer')).toBe('10.0.50.10');
    expect(note('HTTP GET')).toBe('/news.html');
    // question to the server, answer to the PC
    const get = r.steps.filter((s) => s.msg?.title === 'HTTP GET');
    const page = r.steps.filter((s) => s.msg?.title === 'HTTP 200 OK');
    expect([get[0].device, get[get.length - 1].device, page[0].device, page[page.length - 1].device]).toEqual(['PC1', 'S1', 'S1', 'PC1']);
  });

  it('refuses a closed port with RST (TCP) or ICMP (UDP)', () => {
    const t = build(office());
    const tcp = appRequest(t, 'PC1', '10.0.50.10', 'tcp', 23, 'Telnet');
    expect(tcp.ok).toBe(false);
    consistent(t, tcp.steps);
    expect(titles(tcp.steps).filter((x) => x!.startsWith('TCP'))).toEqual(['TCP SYN', 'TCP RST, ACK']);
    const udp = appRequest(t, 'PC1', '10.0.50.10', 'udp', 69, 'TFTP');
    expect(titles(udp.steps)).toEqual(['TFTP request', 'ICMP port unreachable']);
  });

  it('asks the next name server before it answers', () => {
    const t = build(office({ devices: [...office().devices, at('S2', 'server')], links: [...office().links, ['S2', 'Fa0', 'R2', 'Gi0/1']], config: { ...office().config, R2: office().config!.R2 + '\ninterface g0/1\nip address 10.0.60.1 255.255.255.0\nno shutdown' }, hosts: { ...office().hosts, S1: { ip: '10.0.50.10', gw: '10.0.50.1', dns: '10.0.60.10' }, S2: { ip: '10.0.60.10', gw: '10.0.60.1' } }, servers: { ...office().servers, S2: { dns: { enabled: true, records: [{ name: 'far.b.com', type: 'A', value: '9.9.9.9' }] } } } as ScenarioSpec['servers'] }));
    const r = dnsResolve(t, 'PC1', 'far.b.com');
    expect(r).toMatchObject({ ok: true, ip: '9.9.9.9' });
    consistent(t, r.steps);
    const who = groupsOf(r.steps).filter((g) => !g.again && g.msg?.proto === 'DNS').map((g) => `${g.msg!.from}>${g.msg!.to} ${g.msg!.note}`);
    expect(who).toEqual(['PC1>S1 far.b.com (A)?', 'S1>S2 far.b.com (A)?', 'S2>S1 9.9.9.9', 'S1>PC1 9.9.9.9']);
  });

  it('keeps every probe of a traceroute', () => {
    const t = build(office());
    const r = traceroute(t, 'PC1', '10.0.50.10');
    expect(r.reached).toBe(true);
    consistent(t, r.steps);
    expect(titles(r.steps).filter((x) => !x!.startsWith('ARP'))).toEqual(['Probe with TTL 1', 'ICMP time exceeded', 'Probe with TTL 2', 'ICMP time exceeded', 'Probe with TTL 3', 'ICMP echo reply']);
    expect(r.steps.find((s) => s.status === 'drop')?.text).toMatch(/TTL exceeded at R1/);
  });
});

describe('DHCP: the four messages', () => {
  const lan = (o: { snoop?: string; relay?: boolean } = {}): ScenarioSpec => ({
    devices: [at('PC1', 'pc'), at('PC2', 'pc'), at('SW1', 'switch'), at('R1', 'router'), at('DHCP', 'server')],
    links: [
      ['PC1', 'Fa0', 'SW1', 'Fa0/1'],
      ['PC2', 'Fa0', 'SW1', 'Fa0/2'],
      ['R1', 'Gi0/0', 'SW1', 'Gi0/1'],
      ['DHCP', 'Fa0', 'R1', 'Gi0/1'],
    ],
    config: {
      SW1: `hostname SW1${o.snoop ?? ''}`,
      R1: `interface g0/0\nip address 10.0.0.1 255.255.255.0\nno shutdown\n${o.relay ? 'ip helper-address 10.0.9.10\n' : ''}interface g0/1\nip address 10.0.9.1 255.255.255.0\nno shutdown\nexit${o.relay ? '' : '\nip dhcp pool LAN\nnetwork 10.0.0.0 255.255.255.0\ndefault-router 10.0.0.1'}`,
    },
    hosts: { PC1: { dhcp: true }, PC2: { ip: '10.0.0.77' }, DHCP: { ip: '10.0.9.10', gw: '10.0.9.1' } },
    servers: o.relay ? ({ DHCP: { dhcp: { enabled: true, pools: [{ name: 'LAN', gateway: '10.0.0.1', dns: '', start: '10.0.0.50', mask: '255.255.255.0', max: 20 }] } } } as ScenarioSpec['servers']) : undefined,
  });
  const DORA = ['DHCP DISCOVER', 'DHCP OFFER', 'DHCP REQUEST', 'DHCP ACK'];

  it('router as server', () => {
    const t = build(lan());
    const r = dhcpRenew(t, 'PC1');
    expect(r.ok).toBe(true);
    consistent(t, r.steps);
    expect(titles(r.steps)).toEqual(DORA);
    expect(way(t, r.steps)).toEqual(['PC1>SW1', 'SW1>PC2 SW1>R1', 'R1>SW1', 'SW1>PC1', 'PC1>SW1', 'SW1>PC2 SW1>R1', 'R1>SW1', 'SW1>PC1']);
    expect(r.steps[0]).toMatchObject({ srcIp: '0.0.0.0', dstIp: '255.255.255.255', dstMac: 'ffff.ffff.ffff', sport: 68, dport: 67 });
  });

  it('through a relay agent', () => {
    const t = build(lan({ relay: true }));
    const r = dhcpRenew(t, 'PC1');
    expect(r.message).toMatch(/successful/);
    consistent(t, r.steps);
    expect(titles(r.steps).filter((x) => !x!.startsWith('ARP'))).toEqual([DORA[0], 'DHCP DISCOVER, relayed', 'DHCP OFFER to the relay', DORA[1], DORA[2], 'DHCP REQUEST, relayed', 'DHCP ACK to the relay', DORA[3]]);
  });

  it('stops at a switch with DHCP snooping', () => {
    const t = build(lan({ snoop: '\nip dhcp snooping\nip dhcp snooping vlan 1\nno ip dhcp snooping information option' }));
    const r = dhcpRenew(t, 'PC1');
    expect(r.ok).toBe(false);
    expect(titles(r.steps).slice(0, 2)).toEqual(DORA.slice(0, 2));
    const drop = r.steps.find((s) => s.status === 'drop')!;
    expect([drop.device, drop.op]).toEqual(['SW1', 'OFFER']);
    expect(way(t, r.steps).slice(-1)).toEqual(['R1>SW1']);
  });
});

describe('IPv6', () => {
  const net = () =>
    build({
      devices: [at('PC1', 'pc'), at('PC2', 'pc'), at('SW1', 'switch'), at('R1', 'router'), at('R2', 'router')],
      links: [
        ['PC1', 'Fa0', 'SW1', 'Fa0/1'],
        ['PC2', 'Fa0', 'SW1', 'Fa0/2'],
        ['R1', 'Gi0/0', 'SW1', 'Gi0/1'],
        ['R1', 'Gi0/1', 'R2', 'Gi0/1'],
      ],
      config: {
        R1: 'ipv6 unicast-routing\ninterface g0/0\nipv6 address 2001:db8:1::1/64\nno shutdown\ninterface g0/1\nipv6 address 2001:db8:12::1/64\nno shutdown',
        R2: 'ipv6 unicast-routing\ninterface g0/1\nipv6 address 2001:db8:12::2/64\nno shutdown\nexit\nipv6 route ::/0 2001:db8:12::1',
      },
      hosts: { PC1: { ipv6: '2001:db8:1::11/64', gw6: '2001:db8:1::1' }, PC2: { ipv6: '2001:db8:1::12/64', gw6: '2001:db8:1::1' } },
    });
  it('neighbor discovery and every probe', () => {
    const t = net();
    const r = ping6(t, 'PC1', '2001:db8:12::2', 2);
    expect(r.reason).toBeUndefined();
    consistent(t, r.steps);
    const ns = r.steps.find((s) => s.op === 'request' && s.others)!;
    expect(ns.others![0].device).toBe('PC2');
    expect(way(t, r.steps).slice(0, 4)).toEqual(['PC1>SW1', 'SW1>PC2 SW1>R1', 'R1>SW1', 'SW1>PC1']);
    const tr = traceroute6(t, 'PC1', '2001:db8:12::2');
    consistent(t, tr.steps);
    expect(titles(tr.steps).filter((x) => /Probe|exceeded/.test(x!))).toEqual(['Probe with hop limit 1', 'ICMPv6 time exceeded', 'Probe with hop limit 2']);
    // an address in small letters is not a second name
    expect(runTest(t, { type: 'ping', from: 'PC1', to: '2001:db8:12::2' }).title).toBe('Ping 2001:DB8:12::2 from PC1');
  });
});

describe('a test of the panel', () => {
  it('takes names, near addresses and URLs', () => {
    const t = build(office());
    expect(addressOf(t, t.devices.R1, t.devices.PC3)).toBe('10.0.20.1');
    expect(addressOf(t, t.devices.R1, t.devices.PC1)).toBe('10.0.10.1');
    expect(addressOf(t, t.devices.SW1)).toBeUndefined();
    expect(runTest(t, { type: 'ping', from: 'PC1', to: 'r1' })).toMatchObject({ ok: true, title: 'Ping r1 (10.0.10.1) from PC1', test: { to: 'r1' } });
    const byName = runTest(t, { type: 'ping', from: 'PC1', to: 'www.a.com' });
    expect(byName.ok).toBe(true);
    expect(byName.steps[0].msg?.title ?? '').toMatch(/DNS|ARP/);
    expect(titles(byName.steps)).toContain('DNS answer');
    expect(runTest(t, { type: 'http', from: 'PC1', to: 'S1' })).toMatchObject({ ok: true, title: 'Web page 10.0.50.10 for PC1' });
    expect(runTest(t, { type: 'http', from: 'PC1', to: 'www.a.com' }).ok).toBe(true);
    expect(runTest(t, { type: 'dns', from: 'PC1', to: 'www.a.com' })).toMatchObject({ ok: true, note: 'www.a.com is 10.0.50.10' });
    expect(runTest(t, { type: 'trace', from: 'PC1', to: 'S1' }).note).toMatch(/^3 hops: 10\.0\.10\.1 → 10\.0\.12\.2 → 10\.0\.50\.10/);
    expect(runTest(t, { type: 'ping', from: 'PC1', to: 'SW1' })).toMatchObject({ ok: false, title: 'SW1 has no IP address' });
    expect(runTest(t, { type: 'ping', from: 'PC1', to: 'nowhere.com' })).toMatchObject({ ok: false, title: 'The name nowhere.com is not found' });
    expect(runTest(t, { type: 'ping', from: 'gone', to: 'S1' }).ok).toBe(false);
    expect(devicesOf(runTest(t, { type: 'ping', from: 'PC1', to: 'S1' }).steps)).toEqual(['PC1', 'SW1', 'PC2', 'R1', 'R2', 'S1'].filter((x) => x !== 'PC2'));
  });

  it('gets the same view from a terminal', () => {
    const t = build(office());
    const s = new Session(t, 'PC1');
    s.input('ping www.a.com');
    expect(s.lastSim).toMatchObject({ ok: true, title: 'Ping www.a.com (10.0.50.10) from PC1', test: { type: 'ping', from: 'PC1', to: 'www.a.com' } });
    expect(titles(s.lastSim!.steps)).toContain('DNS request');
    s.input('tracert 10.0.50.10');
    expect(s.lastSim).toMatchObject({ ok: true, test: { type: 'trace', to: '10.0.50.10' } });
  });
});

it('names a routing loop in the result of a traceroute', () => {
  const r = (a: string, b: string, gw: string) => `interface g0/0\nip address ${a} 255.255.255.0\nno shutdown\ninterface g0/1\nip address ${b} 255.255.255.0\nno shutdown\nexit\nip route 0.0.0.0 0.0.0.0 ${gw}`;
  const t = build({
    devices: [at('PC1', 'pc'), at('R1', 'router'), at('R2', 'router')],
    links: [
      ['PC1', 'Fa0', 'R1', 'Gi0/0', 'copper-cross'],
      ['R1', 'Gi0/1', 'R2', 'Gi0/0', 'copper-cross'],
    ],
    hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' } },
    config: { R1: r('192.168.1.1', '10.0.0.1', '10.0.0.2'), R2: r('10.0.0.2', '10.9.9.1', '10.0.0.1') },
  });
  const v = runTest(t, { type: 'trace', from: 'PC1', to: '172.31.0.1' });
  expect(v.ok).toBe(false);
  expect(v.note).toMatch(/^Not reached\. 30 hops: .* this is a routing loop\.$/);
  consistent(t, v.steps);
});

describe('NAT between two routers', () => {
  // PC1 - R1 (NAT) - R2 - R3 - S1
  const net = (nat: string) =>
    build({
      devices: [at('PC1', 'pc'), at('R1', 'router'), at('R2', 'router'), at('R3', 'router'), at('S1', 'server')],
      links: [
        ['PC1', 'Fa0', 'R1', 'Gi0/0', 'copper-cross'],
        ['R1', 'Gi0/1', 'R2', 'Gi0/0', 'copper-cross'],
        ['R2', 'Gi0/1', 'R3', 'Gi0/0', 'copper-cross'],
        ['R3', 'Gi0/1', 'S1', 'Fa0', 'copper-cross'],
      ],
      hosts: { PC1: { ip: '192.168.1.10', gw: '192.168.1.1' }, S1: { ip: '172.16.0.10', gw: '172.16.0.1' } },
      config: {
        R1: `interface g0/0\nip address 192.168.1.1 255.255.255.0\nip nat inside\nno shutdown\ninterface g0/1\nip address 10.0.0.1 255.255.255.0\nip nat outside\nno shutdown\nexit\naccess-list 1 permit 192.168.1.0 0.0.0.255\n${nat}\nip route 0.0.0.0 0.0.0.0 10.0.0.2`,
        R2: 'interface g0/0\nip address 10.0.0.2 255.255.255.0\nno shutdown\ninterface g0/1\nip address 10.0.1.1 255.255.255.0\nno shutdown\nexit\nip route 172.16.0.0 255.255.255.0 10.0.1.2',
        R3: 'interface g0/0\nip address 10.0.1.2 255.255.255.0\nno shutdown\ninterface g0/1\nip address 172.16.0.1 255.255.255.0\nno shutdown\nexit\nip route 10.0.0.0 255.255.255.0 10.0.1.1',
      },
    });
  const rules = {
    PAT: 'ip nat inside source list 1 interface g0/1 overload',
    static: 'ip nat inside source static 192.168.1.10 10.0.0.9',
    pool: 'ip nat pool P 10.0.0.20 10.0.0.22 netmask 255.255.255.0\nip nat inside source list 1 pool P',
  };

  it.each(Object.entries(rules))('%s: ping works, and errors from outside reach the PC', (kind, rule) => {
    const t = net(rule);
    const p = ping(t, 'PC1', '172.16.0.10', 3);
    expect(p.ok, p.reason).toBe(true);
    consistent(t, p.steps);
    // R2 asks for a NAT address: R1 answers although it is not the address of its interface
    const reply = p.steps.find((s) => s.kind === 'arp' && s.text.includes('(its NAT address)'));
    expect(!!reply).toBe(kind !== 'PAT');
    // time exceeded and unreachable come back through NAT
    expect(traceroute(t, 'PC1', '172.16.0.10').hops.map((h) => h.ip)).toEqual(['192.168.1.1', '10.0.0.2', '10.0.1.2', '172.16.0.10']);
    const u = ping(t, 'PC1', '172.99.0.1', 2);
    expect(u.results.join('')).toBe('UU');
    consistent(t, u.steps);
    expect(u.steps.some((s) => s.kind === 'nat' && s.text.includes('destination') && s.dstIp === '192.168.1.10')).toBe(true);
  });

  it('sends the error to the PC when the NAT router itself drops the packet', () => {
    const t = net(`${rules.PAT}\naccess-list 101 deny icmp any host 172.16.0.10\naccess-list 101 permit ip any any\ninterface g0/1\nip access-group 101 out\nexit`);
    const r = ping(t, 'PC1', '172.16.0.10', 2);
    expect(r.results.join('')).toBe('UU');
    consistent(t, r.steps);
    expect(way(t, r.steps).slice(-1)).toEqual(['R1>PC1']);
  });
});
