// Key chains, distribute lists, policy based routing, IP SLA with track, time ranges, VRF.
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { getState } from '../compute';
import { appRequest, ping } from '../sim';
import { tick } from '../live';
import type { Topology } from '../types';

const at = (id: string, type: ScenarioSpec['devices'][number]['type']) => ({ id, type, x: 0, y: 0 });
const build = (s: ScenarioSpec): Topology => buildScenario(s, { strict: true }).topo;
const open = (t: Topology, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return (...l: string[]) => l.map((x) => s.input(x).text).join('\n');
};
const ifc = (n: string, ip: string, ...l: string[]) => `interface ${n}\n ip address ${ip} 255.255.255.0\n${l.map((x) => ` ${x}\n`).join('')} no shutdown\n`;
const routes = (t: Topology, id: string) => getState(t).routes.get(id)!.filter((r) => r.code !== 'C' && r.code !== 'L').map((r) => `${r.code} ${r.prefix}`).sort();
/** every line of the configuration of one device, entered again, gives the same configuration */
const roundTrip = (t: Topology, id: string) => {
  const text = runningConfig(t.devices[id]);
  const u = build({ devices: [at(id, t.devices[id].type)], links: [] });
  applyConfig(u, id, text.split('\n').filter((l) => !/^(Building|Current|version|end|boot-)/.test(l)).join('\n'));
  // an interface that is up has no line for it
  const lines = (s: string) => s.split('\n').slice(3).filter((l) => l !== ' shutdown');
  expect(lines(runningConfig(u.devices[id]))).toEqual(lines(text));
};

/** R1 - R2 with a network behind R2 */
const two = (r1: string, r2: string, a: string[] = [], b: string[] = []) =>
  build({
    devices: [at('R1', 'router'), at('R2', 'router')],
    links: [['R1', 'g0/0', 'R2', 'g0/0', 'copper-cross']],
    config: { R1: `${ifc('g0/0', '10.0.0.1', ...a)}${r1}`, R2: `${ifc('g0/0', '10.0.0.2', ...b)}interface loopback1\n ip address 10.2.1.1 255.255.255.0\ninterface loopback2\n ip address 10.2.2.1 255.255.255.0\n${r2}` },
  });

describe('authentication with key chains', () => {
  const eigrp = 'router eigrp 1\n network 10.0.0.0\n no auto-summary\n';
  const key = (s: string, id = 1) => `key chain K\n key ${id}\n  key-string ${s}\n exit\n exit\n`;
  const on = ['ip authentication mode eigrp 1 md5', 'ip authentication key-chain eigrp 1 K'];
  it('EIGRP needs the same key and the same key number', () => {
    expect(routes(two(key('abc') + eigrp, key('abc') + eigrp, on, on), 'R1')).toEqual(['D 10.2.1.0', 'D 10.2.2.0']);
    for (const [r2, why, b] of [[key('xyz'), /key-string\) are not the same/, on], [key('abc', 2), /key numbers are not the same/, on], [key('abc'), /only R1 uses authentication/, []]] as [string, RegExp, string[]][]) {
      const t = two(key('abc') + eigrp, r2 + eigrp, on, b);
      expect(routes(t, 'R1')).toEqual([]);
      expect(open(t, 'R1')('show ip eigrp neighbors')).toMatch(why);
    }
    const t = two(key('abc') + eigrp, key('abc') + eigrp, on, on);
    expect(open(t, 'R1')('show key chain')).toMatch(/Key-chain K:\n {4}key 1 -- text "abc"/);
    roundTrip(t, 'R1');
  });
  it('RIP version 2 with plain text and MD5', () => {
    const rip = 'router rip\n version 2\n network 10.0.0.0\n no auto-summary\n';
    const a = ['ip rip authentication key-chain K'];
    // the key number is not sent with plain text
    expect(routes(two(key('abc') + rip, key('abc', 7) + rip, a, a), 'R1')).toEqual(['R 10.2.1.0', 'R 10.2.2.0']);
    const m = [...a, 'ip rip authentication mode md5'];
    const bad = two(key('abc') + rip, key('abc', 7) + rip, m, m);
    expect(routes(bad, 'R1')).toEqual([]);
    expect(routes(two(key('abc') + rip, key('abc') + rip, m, m), 'R1')).toHaveLength(2);
  });
});

describe('distribute-list', () => {
  it('with an access list, a prefix list, in and out, in every protocol', () => {
    const acl = 'access-list 5 deny 10.2.1.0 0.0.0.255\naccess-list 5 permit any\n';
    const e = 'router eigrp 1\n network 10.0.0.0\n no auto-summary\n';
    expect(routes(two(`${acl}${e} distribute-list 5 in g0/0\n`, e), 'R1')).toEqual(['D 10.2.2.0']);
    expect(routes(two(e, `${acl}${e} distribute-list 5 out\n`), 'R1')).toEqual(['D 10.2.2.0']);
    const p = 'ip prefix-list ONE seq 5 permit 10.2.1.0/24\n';
    const r = 'router rip\n version 2\n network 10.0.0.0\n no auto-summary\n';
    expect(routes(two(`${p}${r} distribute-list prefix ONE in\n`, r), 'R1')).toEqual(['R 10.2.1.0']);
    const o = 'router ospf 1\n network 10.0.0.0 0.255.255.255 area 0\n';
    const t = two(`access-list 6 deny 10.2.1.1\naccess-list 6 permit any\n${o} distribute-list 6 in\n`, o);
    expect(routes(t, 'R1')).toEqual(['O 10.2.2.1']);
    // the database still has everything
    expect(open(t, 'R1')('show ip ospf database router')).toMatch(/10\.2\.1\.1/);
    expect(open(t, 'R1')('configure terminal', 'router ospf 1', 'distribute-list 6 out')).toMatch(/only for redistributed routes/);
    roundTrip(t, 'R1');
  });
});

describe('policy based routing', () => {
  // PC1 - R1 = two ways to R2 - SRV
  const net = (cfg: string, more = '') =>
    build({
      devices: [at('R1', 'router'), at('R2', 'router'), at('PC1', 'pc'), at('SRV', 'server')],
      links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'], ['R1', 'g0/2', 'R2', 'g0/2', 'copper-cross'], ['R2', 'g0/0', 'SRV', 'fa0', 'copper-cross']],
      config: { R1: `${cfg}${ifc('g0/0', '10.1.1.1', 'ip policy route-map WEB')}${ifc('g0/1', '10.0.1.1')}${ifc('g0/2', '10.0.2.1')}ip route 10.1.2.0 255.255.255.0 10.0.1.2\n${more}`, R2: `${ifc('g0/0', '10.1.2.1')}${ifc('g0/1', '10.0.1.2')}${ifc('g0/2', '10.0.2.2')}ip route 10.1.1.0 255.255.255.0 10.0.1.1\n` },
      hosts: { PC1: { ip: '10.1.1.10', gw: '10.1.1.1' }, SRV: { ip: '10.1.2.10', gw: '10.1.2.1' } },
    });
  const out = (steps: { device: string; outIface?: string; kind: string; icmpType?: string; flags?: string }[]) => steps.find((s) => s.device === 'R1' && s.kind === 'l2')?.outIface;
  const web = 'access-list 101 permit tcp any any eq 80\nroute-map WEB permit 10\n match ip address 101\n set ip next-hop 10.0.2.2\n exit\n';
  it('sends web traffic another way, everything else by the routing table', () => {
    const t = net(web);
    const r = appRequest(t, 'PC1', '10.1.2.10', 'tcp', 80, 'HTTP');
    expect(r.ok, r.reason).toBe(true);
    expect(out(r.steps.filter((s) => s.msg?.title === 'TCP SYN'))).toBe('GigabitEthernet0/2');
    expect(r.steps.some((s) => s.text === 'Policy routing: route-map WEB, permit, sequence 10: next hop 10.0.2.2')).toBe(true);
    expect(out(ping(t, 'PC1', '10.1.2.10', 1).steps)).toBe('GigabitEthernet0/1');
    const r1 = open(t, 'R1');
    expect(r1('show route-map')).toMatch(/ip next-hop 10\.0\.2\.2\n {2}Policy routing matches: \d+ packets, \d+ bytes/);
    expect(r1('show ip policy')).toMatch(/Gi0\/0 +WEB/);
    roundTrip(t, 'R1');
    // the next hop is gone: the routing table decides
    applyConfig(t, 'R1', 'interface g0/2\n shutdown');
    expect(out(appRequest(t, 'PC1', '10.1.2.10', 'tcp', 80, 'HTTP').steps.filter((s) => s.msg?.title === 'TCP SYN'))).toBe('GigabitEthernet0/1');
  });
  it('marks packets and uses a default next hop', () => {
    const t = net('route-map WEB permit 10\n set ip dscp ef\n set ip default next-hop 10.0.2.2\n exit\n');
    const s = ping(t, 'PC1', '10.1.2.10', 1).steps;
    expect(s.find((x) => x.device === 'R2' && x.dscp !== undefined)?.dscp).toBe(46);
    expect(out(s)).toBe('GigabitEthernet0/1');
    expect(ping(t, 'PC1', '99.9.9.9', 1).steps.some((x) => /default next hop 10\.0\.2\.2/.test(x.text))).toBe(true);
  });
});

describe('ip sla and track', () => {
  // R1 has two providers; the probe goes to 8.8.8.8 behind ISP1
  const net = (r1: string) =>
    build({
      devices: [at('R1', 'router'), at('ISP1', 'router'), at('ISP2', 'router'), at('FAR', 'router')],
      links: [['R1', 'g0/1', 'ISP1', 'g0/1', 'copper-cross'], ['R1', 'g0/2', 'ISP2', 'g0/1', 'copper-cross'], ['ISP1', 'g0/2', 'FAR', 'g0/1', 'copper-cross'], ['ISP2', 'g0/2', 'FAR', 'g0/2', 'copper-cross']],
      config: {
        R1: `${ifc('g0/1', '10.0.1.1')}${ifc('g0/2', '10.0.2.1')}${r1}`,
        ISP1: `${ifc('g0/1', '10.0.1.2')}${ifc('g0/2', '10.0.3.1')}ip route 0.0.0.0 0.0.0.0 10.0.3.2\n`,
        ISP2: `${ifc('g0/1', '10.0.2.2')}${ifc('g0/2', '10.0.4.1')}ip route 0.0.0.0 0.0.0.0 10.0.4.2\n`,
        FAR: `${ifc('g0/1', '10.0.3.2')}${ifc('g0/2', '10.0.4.2')}interface loopback0\n ip address 8.8.8.8 255.255.255.255\nip route 10.0.1.0 255.255.255.0 10.0.3.1\nip route 10.0.2.0 255.255.255.0 10.0.4.1\n`,
      },
    });
  const failover = 'ip route 8.8.8.8 255.255.255.255 10.0.1.2\nip sla 1\n icmp-echo 8.8.8.8 source-interface g0/1\n  frequency 5\n exit\nip sla schedule 1 life forever start-time now\ntrack 1 ip sla 1 reachability\n exit\nip route 0.0.0.0 0.0.0.0 10.0.1.2 track 1\nip route 0.0.0.0 0.0.0.0 10.0.2.2 10\n';
  const gw = (t: Topology) => getState(t).routes.get('R1')!.find((r) => r.mask === '0.0.0.0')?.nh[0].ip;
  it('the default route changes when the probe fails, although the cable is fine', () => {
    const t = net(failover);
    expect(gw(t)).toBe('10.0.1.2');
    roundTrip(t, 'R1');
    applyConfig(t, 'ISP1', 'interface g0/2\n shutdown');
    expect(gw(t)).toBe('10.0.2.2');
    const r1 = open(t, 'R1');
    expect(r1('show track 1')).toMatch(/Track 1\n {2}IP SLA 1 reachability\n {2}Reachability is Down[^]*Tracked by:\n {4}Static IP Routing 0/);
    expect(r1('show ip sla statistics 1')).toMatch(/Latest operation return code: Timeout/);
    applyConfig(t, 'ISP1', 'interface g0/2\n no shutdown');
    expect(gw(t)).toBe('10.0.1.2');
  });
  it('in the running network it takes one period', () => {
    const t = net(failover);
    t.live = true;
    t.rev++;
    getState(t);
    tick(t, 6000);
    expect(gw(t)).toBe('10.0.1.2');
    const n = t.devices.R1.runtime.sla![1].n;
    tick(t, 30_000);
    expect(t.devices.R1.runtime.sla![1].n - n).toBe(6);
    applyConfig(t, 'ISP1', 'interface g0/2\n shutdown');
    expect(gw(t)).toBe('10.0.1.2');
    tick(t, 6000);
    expect(gw(t)).toBe('10.0.2.2');
    expect(open(t, 'R1')('show ip sla summary')).toMatch(/\*1 +icmp-echo +8\.8\.8\.8 +- +Timeout +\d+ seconds ago/);
  });
  it('a list of objects, and a route as an object', () => {
    const t = net('track 2 interface g0/1 line-protocol\ntrack 3 interface g0/2 line-protocol\ntrack 4 list boolean and\n object 2\n object 3\n exit\ntrack 5 ip route 10.0.1.0 255.255.255.0 reachability\n');
    const r1 = open(t, 'R1');
    expect(r1('show track brief')).toMatch(/4 +list +boolean +Up[^]*5 +ip route 10\.0\.1\.0\/24 +reachability +Up/);
    applyConfig(t, 'R1', 'interface g0/1\n shutdown');
    expect(r1('show track 4')).toMatch(/State is Down\n {4}object 2 Down\n {4}object 3 Up/);
    expect(r1('show track 5')).toMatch(/Reachability is Down/);
    roundTrip(t, 'R1');
  });
});

describe('time-range', () => {
  it('an access list entry counts only at its time', () => {
    const t = build({
      devices: [at('R1', 'router'), at('PC1', 'pc'), at('PC2', 'pc')],
      links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['PC2', 'fa0', 'R1', 'g0/1', 'copper-cross']],
      config: { R1: `time-range WORK\n periodic weekdays 8:00 to 17:00\n exit\nip access-list extended A\n permit icmp any any time-range WORK\n deny ip any any\n exit\n${ifc('g0/0', '10.0.1.1', 'ip access-group A in')}${ifc('g0/1', '10.0.2.1')}` },
      hosts: { PC1: { ip: '10.0.1.10', gw: '10.0.1.1' }, PC2: { ip: '10.0.2.10', gw: '10.0.2.1' } },
    });
    const r1 = open(t, 'R1');
    const ok = () => ping(t, 'PC1', '10.0.2.10', 2).ok;
    r1('clock set 10:00:00 3 June 2026'); // a Wednesday
    expect(ok()).toBe(true);
    expect(r1('show time-range')).toMatch(/time-range entry: WORK \(active\)\n {3}periodic weekdays 8:00 to 17:00/);
    r1('clock set 18:00:00 3 June 2026');
    expect(ok()).toBe(false);
    r1('clock set 10:00:00 6 June 2026'); // Saturday
    expect(ok()).toBe(false);
    // the time runs into the range
    r1('clock set 7:59:30 5 June 2026');
    t.live = true;
    t.rev++;
    expect(ok()).toBe(false);
    tick(t, 60_000);
    expect(ok()).toBe(true);
    roundTrip(t, 'R1');
  });
  it('absolute, and over several days', () => {
    const t = build({ devices: [at('R1', 'router')], links: [], config: { R1: 'time-range T\n absolute start 8:00 1 June 2026 end 17:00 30 June 2026\n exit\ntime-range W\n periodic friday 18:00 to monday 6:00\n' } });
    const r1 = open(t, 'R1');
    const state = (n: string) => /\((\w+)\)/.exec(r1(`show time-range ${n}`))![1];
    r1('clock set 10:00:00 7 June 2026'); // Sunday
    expect([state('T'), state('W')]).toEqual(['active', 'active']);
    r1('clock set 10:00:00 1 July 2026');
    expect([state('T'), state('W')]).toEqual(['inactive', 'inactive']);
  });
});

describe('VRF', () => {
  // two customers with the same addresses on one router
  const net = () =>
    build({
      devices: [at('PE', 'router'), at('A1', 'pc'), at('B1', 'pc'), at('A2', 'router')],
      links: [['A1', 'fa0', 'PE', 'g0/0', 'copper-cross'], ['B1', 'fa0', 'PE', 'g0/1', 'copper-cross'], ['PE', 'g0/2', 'A2', 'g0/0', 'copper-cross']],
      config: {
        PE: `ip vrf RED\n rd 65000:1\nip vrf BLUE\n rd 65000:2\ninterface g0/0\n ip vrf forwarding RED\n ip address 192.168.1.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip vrf forwarding BLUE\n ip address 192.168.1.1 255.255.255.0\n no shutdown\ninterface g0/2\n ip vrf forwarding RED\n ip address 10.0.0.1 255.255.255.0\n no shutdown\nip route vrf RED 172.16.0.0 255.255.0.0 10.0.0.2\n`,
        A2: `${ifc('g0/0', '10.0.0.2')}interface loopback0\n ip address 172.16.1.1 255.255.255.0\nip route 0.0.0.0 0.0.0.0 10.0.0.1\n`,
      },
      hosts: { A1: { ip: '192.168.1.10', gw: '192.168.1.1' }, B1: { ip: '192.168.1.10', gw: '192.168.1.1' } },
    });
  it('every customer has its own routing table', () => {
    const t = net();
    expect(ping(t, 'A1', '172.16.1.1', 2).ok).toBe(true);
    const b = ping(t, 'B1', '172.16.1.1', 2);
    expect(b.ok).toBe(false);
    expect(b.reason).toMatch(/no route to 172\.16\.1\.1 in the routing table of the VRF BLUE/);
    const pe = open(t, 'PE');
    expect(pe('show ip route vrf RED')).toMatch(/Routing Table: RED[^]*S +172\.16\.0\.0(\/16)? \[1\/0\] via 10\.0\.0\.2/);
    expect(pe('show ip route')).not.toMatch(/192\.168\.1\.0/);
    expect(pe('ping vrf RED 172.16.1.1')).toMatch(/!!!!/);
    expect(pe('ping 172.16.1.1')).toMatch(/Success rate is 0/);
    expect(pe('show ip vrf')).toMatch(/RED +65000:1 +Gi0\/0\n +Gi0\/2/);
    roundTrip(t, 'PE');
  });
  it('an interface loses its address when it joins', () => {
    const t = net();
    expect(open(t, 'PE')('configure terminal', 'interface g0/2', 'ip vrf forwarding BLUE')).toMatch(/IPv4 disabled and address\(es\) removed due to enabling VRF BLUE/);
    expect(t.devices.PE.interfaces.find((i) => i.name.endsWith('0/2'))!.ip).toBeUndefined();
  });
});
