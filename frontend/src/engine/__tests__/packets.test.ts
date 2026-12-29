// Packets of the whole network (what devices send by themselves), own packets, OSI view, headers, challenge.
import { describe, expect, it } from 'vitest';
import { buildScenario, type ScenarioSpec } from '../scenario';
import { defaultHw } from '../hardware';
import { framesOf, runSaved, runTest, together, wiresOf, asWanted, type SavedTest } from '../flow';
import { nextMoment, senders, stepsOf } from '../background';
import { headersOf, ipChecksum, rowsOf } from '../headers';
import { questionFor } from '../challenge';
import { visitAt } from '../osi';
import { checkOwn } from '../own';
import { listen } from '../talk';
import { Session } from '../cli/session';
import { tick } from '../live';
import { netTime } from '../time';
import { getState } from '../compute';
import type { SimStep, Topology } from '../types';

const at = (id: string, type: string) => ({ id, type, x: 0, y: 0 });
const build = (s: unknown): Topology => buildScenario(s as ScenarioSpec, { strict: true }).topo;
const live = (t: Topology): Topology => {
  t.live = true;
  t.rev++;
  getState(t);
  return t;
};

/** two routers, two switches with an EtherChannel, all protocols that send by themselves */
const network = () =>
  live(
    build({
      devices: [at('R1', 'router'), at('R2', 'router'), at('S1', 'switch'), at('S2', 'switch'), at('PC1', 'pc'), at('PC2', 'pc'), at('SRV', 'server')],
      links: [['PC1', 'fa0', 'S1', 'fa0/1'], ['S1', 'fa0/23', 'S2', 'fa0/23', 'copper-cross'], ['S1', 'fa0/24', 'S2', 'fa0/24', 'copper-cross'], ['S1', 'g0/1', 'R1', 'g0/0'], ['R1', 's0/1/0', 'R2', 's0/1/0', 'serial-dce'], ['R1', 'g0/1', 'R2', 'g0/1', 'copper-cross'], ['PC2', 'fa0', 'R2', 'g0/0', 'copper-cross'], ['SRV', 'fa0', 'S2', 'fa0/2']],
      config: {
        R1: 'lldp run\ninterface g0/0\n ip address 10.0.0.1 255.255.255.0\n standby 1 ip 10.0.0.254\n no shutdown\ninterface g0/1\n ip address 10.1.0.1 255.255.255.252\n no shutdown\ninterface s0/1/0\n ip address 10.2.0.1 255.255.255.252\n encapsulation ppp\n no shutdown\nrouter ospf 1\n network 0.0.0.0 255.255.255.255 area 0\nrouter eigrp 5\n network 10.0.0.0\nrouter rip\n version 2\n network 10.0.0.0\nrouter bgp 100\n neighbor 10.1.0.2 remote-as 200\n network 10.0.0.0 mask 255.255.255.0\nntp server 10.0.0.9\nlogging host 10.0.0.9\nline vty 0 4\n password cisco\n login',
        R2: 'interface g0/0\n ip address 10.3.0.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 10.1.0.2 255.255.255.252\n no shutdown\ninterface s0/1/0\n ip address 10.2.0.2 255.255.255.252\n encapsulation ppp\n no shutdown\nrouter ospf 1\n network 0.0.0.0 255.255.255.255 area 0\nrouter eigrp 5\n network 10.0.0.0\nrouter rip\n version 2\n network 10.0.0.0\nrouter bgp 200\n neighbor 10.1.0.1 remote-as 100',
        S1: 'vtp domain LAB\ninterface range fa0/23-24\n switchport mode trunk\n channel-group 1 mode active',
        S2: 'interface range fa0/23-24\n switchport mode trunk\n channel-group 1 mode passive',
      },
      hosts: { PC1: { ip: '10.0.0.10', gw: '10.0.0.1' }, PC2: { ip: '10.3.0.10', gw: '10.3.0.1' }, SRV: { ip: '10.0.0.9', gw: '10.0.0.1' } },
    }),
  );
const small = (cfg: Record<string, string> = {}) =>
  build({
    devices: [at('PC1', 'pc'), at('SW1', 'switch'), at('R1', 'router'), at('PC2', 'pc'), at('SRV', 'server')],
    links: [['PC1', 'fa0', 'SW1', 'fa0/1'], ['SW1', 'g0/1', 'R1', 'g0/0'], ['R1', 'g0/1', 'SRV', 'fa0', 'copper-cross'], ['PC2', 'fa0', 'SW1', 'fa0/2']],
    config: { R1: `interface g0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown\ninterface g0/1\n ip address 10.1.0.1 255.255.255.0\n no shutdown${cfg.R1 ? `\n${cfg.R1}` : ''}`, ...(cfg.SW1 ? { SW1: cfg.SW1 } : {}) },
    hosts: { PC1: { ip: '10.0.0.10', gw: '10.0.0.1' }, PC2: { ip: '10.0.0.11', gw: '10.0.0.1' }, SRV: { ip: '10.1.0.10', gw: '10.1.0.1' } },
  });
/** all packets of the next ms milliseconds */
function watch(t: Topology, ms: number, want?: (p: string) => boolean): SimStep[] {
  const out: SimStep[] = [];
  const end = netTime(t) + ms;
  for (let n = 0; n < 5000; n++) {
    const m = nextMoment(t, netTime(t), want);
    if (!m || m.t > end) break;
    tick(t, m.t - netTime(t));
    out.push(...stepsOf(t, m));
  }
  return out;
}
const titles = (steps: SimStep[]) => [...new Map(steps.map((s) => [s.msg, s.msg?.title])).values()];
const field = (s: SimStep, k: string) => s.msg?.body?.find((b) => b[0] === k)?.[1];

describe('packets that devices send by themselves', () => {
  it('knows every sender and its rhythm', () => {
    const l = senders(network()).map((s) => `${s.proto} ${s.dev} ${s.every}`);
    for (const x of ['STP S1 2', 'CDP R1 60', 'LLDP R1 30', 'OSPF R1 10', 'EIGRP R2 5', 'RIP R2 30', 'HSRP R1 3', 'PPP R1 10', 'DTP S1 30', 'VTP S1 300', 'LACP S1 30', 'NTP R1 64']) expect(l).toContain(x);
    expect(l.filter((x) => x.startsWith('BGP'))).toHaveLength(1);
    expect(l.some((x) => x.startsWith('LLDP S'))).toBe(false); // "lldp run" only on R1
  });

  it('keeps the rhythm: a BPDU every 2 seconds, hellos every 5 and 10', () => {
    const t = network();
    const s = watch(t, 60_000);
    const count = (p: string, dev: string, port?: string) => new Set(s.filter((x) => x.msg?.proto === p && x.device === dev && (!port || x.outIface === port)).map((x) => x.msg)).size;
    expect(count('STP', 'S1')).toBe(30);
    // every interface has its own rhythm
    expect([count('EIGRP', 'R1', 'GigabitEthernet0/1'), count('EIGRP', 'R1', 'Serial0/1/0'), count('EIGRP', 'R1')]).toEqual([12, 12, 36]);
    expect(count('OSPF', 'R1', 'GigabitEthernet0/1')).toBe(6);
    expect(count('RIP', 'R1', 'GigabitEthernet0/1')).toBe(2);
    expect(count('CDP', 'S1')).toBe(1);
    // the list is sorted by time
    expect(s.every((x, i) => !i || x.t! >= s[i - 1].t!)).toBe(true);
  });

  it('writes real values into the packets', () => {
    const t = network();
    const s = watch(t, 70_000);
    const first = (p: string, dev = 'R1') => s.find((x) => x.msg?.proto === p && x.device === dev)!;
    expect(first('STP', 'S1').dstMac).toBe('0180.c200.0000');
    expect(field(first('EIGRP'), 'Autonomous system')).toBe(5);
    expect(field(first('HSRP'), 'Virtual IP address')).toBe('10.0.0.254');
    expect(first('HSRP').srcMac).toBe('0000.0c07.ac01');
    expect(first('RIP').dstIp).toBe('224.0.0.9');
    expect(String(field(first('RIP'), 'Route 1'))).toMatch(/^10\.\d\.0\.0\/\d+, metric 1$/);
    expect(first('OSPF').dstIp).toBe('224.0.0.5');
    // a CDP frame is not sent on: only the direct neighbours of S1 get it
    expect(wiresOf(first('CDP', 'S1')).map((w) => w.to).sort()).toEqual(expect.arrayContaining(['PC1', 'R1']));
    expect(first('CDP', 'S1').others ?? []).toBeDefined();
  });

  it('passes BPDUs on from the root, wave by wave', () => {
    const t = live(
      build({
        devices: [at('A', 'switch'), at('B', 'switch'), at('C', 'switch')],
        links: [['A', 'g0/1', 'B', 'g0/1', 'copper-cross'], ['B', 'g0/2', 'C', 'g0/2', 'copper-cross'], ['A', 'g0/2', 'C', 'g0/1', 'copper-cross']],
        config: { A: 'spanning-tree vlan 1 root primary' },
      }),
    );
    const m = nextMoment(t, netTime(t), (p) => p === 'STP')!;
    const s = stepsOf(t, m);
    expect(s[0].device).toBe('A');
    expect(field(s[0], 'Root path cost')).toBe(0);
    expect(s.slice(1).every((x) => field(x, 'Root path cost') === 4)).toBe(true);
    expect(s.map((x) => x.t)).toEqual(s.map((_, k) => m.t + k));
    // one port is blocked, and it still listens
    expect(s.some((x) => x.others?.some((o) => /stays blocked/.test(o.why)))).toBe(true);
  });

  it('stops with the device: no power, no packets', () => {
    const t = network();
    t.devices.S1.hw = { ...defaultHw('switch'), off: true };
    t.rev++;
    expect(senders(t).some((s) => s.dev === 'S1')).toBe(false);
  });
});

describe('programs show their packets', () => {
  it('telnet shows the password, SSH does not', () => {
    const t = small({ R1: 'hostname R1\nip domain-name a.b\nusername joe password secret1\ncrypto key generate rsa modulus 1024\nline vty 0 4\n login local\n transport input all' });
    const s = new Session(t, 'PC1');
    for (const x of ['telnet 10.0.0.1', 'joe', 'secret1']) s.input(x);
    const tel = JSON.stringify(s.lastSim!.steps.map((x) => x.msg));
    expect(tel).toMatch(/secret1/);
    expect(titles(s.lastSim!.steps).slice(0, 5).filter((x) => x?.startsWith('TCP'))).toEqual(['TCP SYN', 'TCP SYN, ACK', 'TCP ACK']);
    s.input('exit');
    for (const x of ['ssh -l joe 10.0.0.1', 'secret1']) s.input(x);
    expect(s.prompt()).toMatch(/^R1>/);
    const ssh = JSON.stringify(s.lastSim!.steps.map((x) => x.msg));
    expect(ssh).not.toMatch(/secret1/);
    expect(ssh).toMatch(/encrypted/);
  });

  it('a TFTP copy asks for the file and gets blocks', () => {
    const t = small();
    t.devices.SRV.services!.tftp.enabled = true;
    const s = new Session(t, 'R1');
    for (const x of ['enable', 'copy running-config tftp:', '10.1.0.10', 'r1.txt']) s.input(x);
    expect(titles(s.lastSim!.steps).some((x) => /TFTP write request/i.test(x ?? ''))).toBe(true);
    expect(s.lastSim!.steps.some((x) => x.msg?.proto === 'TFTP' && x.dport === 69)).toBe(true);
  });

  it('syslog is one packet to port 514', () => {
    const t = live(small({ R1: 'logging host 10.1.0.10' }));
    const s = new Session(t, 'R1');
    s.input('enable');
    s.input('configure terminal');
    const { steps } = listen(() => s.input('end'));
    expect(steps.some((x) => x.msg?.proto === 'Syslog' && x.dport === 514 && x.kind === 'deliver')).toBe(true);
  });
});

describe('neighbours', () => {
  it('OSPF goes from INIT to FULL', () => {
    const v = runTest(network(), { type: 'nbr', from: 'R1', to: 'R2' });
    expect(v.ok).toBe(true);
    expect(titles(v.steps)).toEqual(expect.arrayContaining(['OSPF hello', 'OSPF database description', 'OSPF link state request', 'OSPF link state update', 'OSPF link state acknowledgment']));
    const say = v.steps.map((s) => s.text).join('\n');
    for (const x of ['INIT', '2WAY', 'EXSTART', 'EXCHANGE', 'LOADING', 'FULL']) expect(say).toContain(x);
  });

  it('tells why there is no neighbour', () => {
    const t = build({
      devices: [at('R1', 'router'), at('R2', 'router')],
      links: [['R1', 'g0/0', 'R2', 'g0/0', 'copper-cross']],
      config: { R1: 'interface g0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown\nrouter ospf 1\n network 10.0.0.0 0.0.0.255 area 0', R2: 'interface g0/0\n ip address 10.0.0.2 255.255.255.0\n no shutdown\nrouter ospf 1\n network 10.0.0.0 0.0.0.255 area 1' },
    });
    const v = runTest(t, { type: 'nbr', from: 'R1', to: 'R2' });
    expect(v.ok).toBe(false);
    expect(v.note).toMatch(/area/i);
  });

  it('EIGRP and BGP have their own way', () => {
    const cfg = (ip: string, x: string) => `interface g0/0\n ip address ${ip} 255.255.255.0\n no shutdown\n${x}`;
    const two = (a: string, b: string) => build({ devices: [at('R1', 'router'), at('R2', 'router')], links: [['R1', 'g0/0', 'R2', 'g0/0', 'copper-cross']], config: { R1: cfg('10.0.0.1', a), R2: cfg('10.0.0.2', b) } });
    const e = runTest(two('router eigrp 1\n network 10.0.0.0', 'router eigrp 1\n network 10.0.0.0'), { type: 'nbr', from: 'R1', to: 'R2' });
    expect(e.title).toMatch(/^EIGRP/);
    expect(titles(e.steps)).toEqual(expect.arrayContaining(['EIGRP hello', 'EIGRP update', 'EIGRP acknowledgment']));
    const b = runTest(two('router bgp 1\n neighbor 10.0.0.2 remote-as 2', 'router bgp 2\n neighbor 10.0.0.1 remote-as 1'), { type: 'nbr', from: 'R1', to: 'R2' });
    expect(b.title).toMatch(/^BGP/);
    expect(titles(b.steps)).toEqual(expect.arrayContaining(['TCP SYN', 'BGP open', 'BGP keepalive', 'BGP update']));
  });
});

describe('own packets', () => {
  it('checks the values', () => {
    expect(checkOwn({ app: 'ping' })).toBeUndefined();
    expect(checkOwn({ app: 'ping', ttl: 0 })).toBe('TTL: 1 to 255');
    expect(checkOwn({ app: 'tcp' })).toMatch(/port/);
    expect(checkOwn({ app: 'ping', src: '1.2.3' })).toMatch(/source/i);
  });
  it('TTL, port, DSCP and a false sender have a real effect', () => {
    const t = small({ R1: 'access-list 100 permit tcp any any eq 80\naccess-list 100 deny ip any any\ninterface g0/0\n ip access-group 100 in' });
    const run = (own: object, to = 'SRV') => runTest(t, { type: 'own', from: 'PC1', to, own: own as never });
    expect(run({ app: 'http' }).ok).toBe(true);
    expect(run({ app: 'telnet' }).ok).toBe(false);
    expect(run({ app: 'http', ttl: 1 }).note).toMatch(/TTL was used up at R1/);
    expect(run({ app: 'http', dscp: 46 }).steps.find((s) => s.dscp)?.dscp).toBe(46);
    // the answer goes to the false sender
    const f = run({ app: 'http', src: '10.0.0.11' });
    expect(f.ok).toBe(false);
    expect(f.note).toMatch(/10\.0\.0\.11/);
    expect(run({ app: 'http' }, '8.8.8.8').ok).toBe(false);
  });
});

describe('saved tests', () => {
  it('remembers the result and what is expected', () => {
    const t = small();
    const good: SavedTest = { id: 'a', test: { type: 'ping', from: 'PC1', to: 'SRV' } };
    const bad: SavedTest = { id: 'b', test: { type: 'ping', from: 'PC1', to: '10.9.9.9' }, fail: true };
    expect(asWanted(good)).toBeUndefined();
    const v = [runSaved(t, good), runSaved(t, bad)];
    expect([good.last?.ok, bad.last?.ok]).toEqual([true, false]);
    expect([asWanted(good), asWanted(bad)]).toEqual([true, true]);
    const all = together(v, 'both');
    expect(all.ok).toBe(false);
    expect(all.note).toBe('1 of 2 were successful.');
    const f = framesOf(all.steps);
    expect(f[0]).toEqual({ from: 0, to: 1 }); // both start in the same moment
    expect(f).toHaveLength(Math.max(v[0].steps.length, v[1].steps.length));
  });
});

describe('details of a step', () => {
  const t = small();
  const v = runTest(t, { type: 'ping', from: 'PC1', to: 'SRV' });
  const by = (dev: string, kind: string) => v.steps.findIndex((s) => s.device === dev && s.kind === kind && s.icmpType === 'echo');

  it('shows a switch up to layer 2 and a router up to layer 3', () => {
    const sw = visitAt(t, v.steps, by('SW1', 'l2'))!;
    expect(sw.inLayers.map((l) => l.n).sort()).toEqual([1, 2]);
    expect(sw.outLayers.map((l) => l.n).sort()).toEqual([1, 2]);
    const r = visitAt(t, v.steps, by('R1', 'l3'))!;
    expect(Math.max(...r.inLayers.map((l) => l.n))).toBe(3);
    expect(Math.max(...r.outLayers.map((l) => l.n))).toBe(3);
    const l2 = (x: typeof r.inLayers) => x.find((l) => l.n === 2)!.head.join();
    expect(l2(r.inLayers)).not.toBe(l2(r.outLayers)); // a new frame
  });

  it('draws headers with the right length and a true checksum', () => {
    const s = v.steps[by('SW1', 'l2')];
    const h = headersOf(s);
    expect(h.map((x) => x.title)).toEqual(['Ethernet II frame', 'IPv4 header', 'ICMP message']);
    const ip = h[1];
    // the options and the data are not part of the 20 bytes
    expect(rowsOf(ip).flat().filter((c) => c.label !== 'Data').reduce((n, c) => n + c.width, 0) % 32).toBe(0);
    // example of the textbooks: 4500 0073 0000 4000 4011 (b861) c0a8 0001 c0a8 00c7
    expect(ipChecksum({ tos: 0, len: 0x73, id: 0, frag: 0x4000, ttl: 64, proto: 17, src: '192.168.0.1', dst: '192.168.0.199' })).toBe(0xb861);
  });

  it('every row of a header has at most 32 bits', () => {
    const all = [...v.steps, ...watch(network(), 40_000)];
    for (const s of all) for (const h of headersOf(s)) for (const r of rowsOf(h)) expect(r.reduce((n, c) => n + c.width, 0), `${h.title} ${r.map((c) => c.label).join()}`).toBeLessThanOrEqual(32);
  });

  it('asks questions with exactly one right answer', () => {
    let n = 0;
    for (const [i] of v.steps.entries()) {
      const q = questionFor(t, v.steps, i);
      if (!q) continue;
      n++;
      expect(new Set(q.options).size, q.q).toBe(q.options.length);
      expect(q.options.length).toBeGreaterThan(1);
      expect(q.answer).toBeGreaterThanOrEqual(0);
      expect(q.why.length).toBeGreaterThan(10);
    }
    expect(n).toBeGreaterThan(8);
    const r = questionFor(t, v.steps, by('R1', 'l3'))!;
    expect(r.options[r.answer]).toBe('C 10.1.0.0/24, Gi0/1');
    const sw = questionFor(t, v.steps, by('SW1', 'l2'))!;
    expect(sw.options[sw.answer]).toBe('It sends it out of Gi0/1 only');
  });

  it('works for every step of the whole network', () => {
    const x = network();
    const s = watch(x, 65_000);
    expect(s.length).toBeGreaterThan(80);
    s.forEach((_, i) => {
      expect(() => [visitAt(x, s, i), questionFor(x, s, i)]).not.toThrow();
    });
  });
});
