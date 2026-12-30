// The packet capture of a PC, SPAN and RSPAN, and NetFlow with a collector.
import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { getState } from '../compute';
import { appRequest, ping } from '../sim';
import { sniffHint } from '../sniff';
import { tick } from '../live';
import type { Topology } from '../types';

const at = (id: string, type: ScenarioSpec['devices'][number]['type']) => ({ id, type, x: 0, y: 0 });
const open = (t: Topology, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return (...l: string[]) => l.map((x) => s.input(x).text).join('\n');
};
/** PC1, PC2 and the sniffer at SW1; SW2 with another sniffer */
const lan = (sw1 = '', sw2 = '') =>
  buildScenario(
    {
      devices: [at('SW1', 'switch'), at('SW2', 'switch'), at('PC1', 'pc'), at('PC2', 'pc'), at('EAR', 'pc'), at('EAR2', 'pc')],
      links: [['PC1', 'fa0', 'SW1', 'fa0/1'], ['PC2', 'fa0', 'SW1', 'fa0/2'], ['EAR', 'fa0', 'SW1', 'fa0/24'], ['SW1', 'g0/1', 'SW2', 'g0/1', 'copper-cross'], ['EAR2', 'fa0', 'SW2', 'fa0/24']],
      config: { SW1: `${sw1}`, SW2: `${sw2}` },
      hosts: { PC1: { ip: '10.0.0.1' }, PC2: { ip: '10.0.0.2' }, EAR: { ip: '10.0.0.3' }, EAR2: { ip: '10.0.0.4' } },
    },
    { strict: true },
  ).topo;
const listen = (t: Topology, id: string) => {
  t.devices[id].runtime.sniff = true;
  t.rev++;
};
const seen = (t: Topology, id: string) => (t.devices[id].runtime.cap ?? []).map((c) => `${c.dir} ${c.step.msg?.title ?? c.step.proto}`);

describe('a sniffer', () => {
  it('without SPAN it sees only broadcasts and its own packets', () => {
    const t = lan();
    listen(t, 'EAR');
    ping(t, 'PC1', '10.0.0.2', 2);
    expect(seen(t, 'EAR')).toEqual(['in ARP: who has 10.0.0.2?']);
    expect(sniffHint(t, getState(t), t.devices.EAR)).toMatch(/SW1 needs SPAN[^]*destination interface FastEthernet0\/24/);
    ping(t, 'EAR', '10.0.0.1', 1);
    expect(seen(t, 'EAR').slice(1)).toEqual(['out ARP: who has 10.0.0.1?', 'in ARP: 10.0.0.1 is at …'.replace('…', t.devices.PC1.interfaces[0].mac), 'out ICMP echo request', 'in ICMP echo reply'].map((x) => expect.stringContaining(x.split(':')[0])));
  });
  it('with SPAN it sees the talk of the others, in both directions, one way, or a VLAN', () => {
    const t = lan('monitor session 1 source interface fa0/1\nmonitor session 1 destination interface fa0/24\n');
    ping(t, 'PC1', '10.0.0.2', 1);
    listen(t, 'EAR');
    const r = ping(t, 'PC1', '10.0.0.2', 2);
    expect(seen(t, 'EAR')).toEqual(['copy ICMP echo request', 'copy ICMP echo reply', 'copy ICMP echo request', 'copy ICMP echo reply']);
    expect(t.devices.EAR.runtime.cap![0]).toMatchObject({ span: 'SW1 session 1', step: { srcIp: '10.0.0.1', dstIp: '10.0.0.2' } });
    expect(r.steps.some((s) => s.text === 'SPAN: SW1 sends a copy of this frame out of Fa0/24 to EAR (monitor session 1)')).toBe(true);
    // the port of the sniffer has no connection of its own
    expect(ping(t, 'EAR', '10.0.0.1', 1).reason).toMatch(/Fa0\/24 is a SPAN destination port/);
    expect(open(t, 'SW1')('show interfaces status')).toMatch(/Fa0\/24 +monitoring/);
    expect(open(t, 'SW1')('show interfaces fa0/24')).toMatch(/line protocol is down \(monitoring\)/);
    const again = (cfg: string) => {
      applyConfig(t, 'SW1', cfg);
      t.devices.EAR.runtime.cap = [];
      ping(t, 'PC1', '10.0.0.2', 1);
      return seen(t, 'EAR');
    };
    expect(again('monitor session 1 source interface fa0/1 rx')).toEqual(['copy ICMP echo request']);
    expect(again('monitor session 1 source interface fa0/1 tx')).toEqual(['copy ICMP echo reply']);
    expect(again('no monitor session 1\nmonitor session 1 source vlan 1\nmonitor session 1 destination interface fa0/24')).toEqual(['copy ICMP echo request', 'copy ICMP echo reply']);
    expect(again('no monitor session 1')).toEqual([]);
    expect(ping(t, 'EAR', '10.0.0.1', 2).ok).toBe(true);
  });
  it('RSPAN brings the copies to another switch', () => {
    const v = 'vlan 99\n remote-span\n exit\ninterface g0/1\n switchport mode trunk\n exit\n';
    const t = lan(`${v}monitor session 1 source interface fa0/1\nmonitor session 1 destination remote vlan 99\n`, `${v}monitor session 2 source remote vlan 99\nmonitor session 2 destination interface fa0/24\n`);
    ping(t, 'PC1', '10.0.0.2', 1);
    listen(t, 'EAR2');
    ping(t, 'PC1', '10.0.0.2', 1);
    expect(seen(t, 'EAR2')).toEqual(['copy ICMP echo request', 'copy ICMP echo reply']);
    expect(open(t, 'SW1')('show monitor session 1')).toMatch(/Type +: Remote Source Session\nSource Ports +:\n +Both +: Fa0\/1\nDest RSPAN VLAN +: 99\n! PacketShala: the copies reach SW2\./);
    expect(open(t, 'SW2')('show monitor session remote')).toMatch(/Session 2[^]*Remote Destination Session\nSource RSPAN VLAN +: 99\nDestination Ports +: Fa0\/24/);
    applyConfig(t, 'SW2', 'vlan 99\n no remote-span');
    t.devices.EAR2.runtime.cap = [];
    ping(t, 'PC1', '10.0.0.2', 1);
    expect(seen(t, 'EAR2')).toEqual([]);
    expect(open(t, 'SW1')('show monitor session 1')).toMatch(/no switch receives the copies/);
  });
  it('sees what the devices send by themselves', () => {
    const t = lan();
    t.live = true;
    listen(t, 'EAR');
    getState(t);
    tick(t, 5000);
    expect(seen(t, 'EAR').filter((x) => /BPDU of VLAN 1/.test(x)).length).toBeGreaterThan(1);
  });
  it('the commands check their values, and come back from the configuration', () => {
    const t = lan();
    const sw = open(t, 'SW1');
    sw('configure terminal', 'monitor session 1 source interface fa0/1 - 3 , fa0/7 rx', 'monitor session 1 destination interface g0/2');
    expect(sw('do show monitor session 1')).toMatch(/RX Only +: Fa0\/1,Fa0\/2,Fa0\/3,Fa0\/7[^]*Destination Ports +: Gi0\/2/);
    expect(sw('monitor session 1 source vlan 5')).toMatch(/not both/);
    expect(sw('monitor session 2 source interface g0/2')).toMatch(/already the destination/);
    expect(sw('monitor session 2 destination interface fa0/1')).toMatch(/already a source port/);
    sw('no monitor session 1 source interface fa0/2 - 3');
    const text = runningConfig(t.devices.SW1);
    expect(text).toMatch(/monitor session 1 source interface FastEthernet0\/1 rx\nmonitor session 1 source interface FastEthernet0\/7 rx\nmonitor session 1 destination interface GigabitEthernet0\/2/);
    sw('no monitor session all');
    expect(sw('do show monitor')).toBe('No SPAN configuration is present in the system.');
  });
});

describe('NetFlow', () => {
  const net = (r1: string) =>
    buildScenario(
      {
        devices: [at('R1', 'router'), at('PC1', 'pc'), at('SRV', 'server')],
        links: [['PC1', 'fa0', 'R1', 'g0/0', 'copper-cross'], ['R1', 'g0/1', 'SRV', 'fa0', 'copper-cross']],
        config: { R1: `interface g0/0\n ip address 10.0.1.1 255.255.255.0\n ip flow ingress\n no shutdown\ninterface g0/1\n ip address 10.0.2.1 255.255.255.0\n no shutdown\n${r1}` },
        hosts: { PC1: { ip: '10.0.1.10', gw: '10.0.1.1' }, SRV: { ip: '10.0.2.10', gw: '10.0.2.1' } },
      },
      { strict: true },
    ).topo;
  it('the cache: who talks to whom, with ports in hex', () => {
    const t = net('');
    ping(t, 'PC1', '10.0.2.10', 4);
    appRequest(t, 'PC1', '10.0.2.10', 'tcp', 80, 'HTTP');
    const o = open(t, 'R1')('show ip cache flow');
    expect(o).toMatch(/IP Flow Switching Cache, 278528 bytes\n {2}2 active, 4094 inactive, 2 added/);
    expect(o).toMatch(/Gi0\/0 +10\.0\.1\.10 +Gi0\/1 +10\.0\.2\.10 +01 0000 0800 +4\n/);
    expect(o).toMatch(/Gi0\/0 +10\.0\.1\.10 +Gi0\/1 +10\.0\.2\.10 +06 [0-9A-F]{4} 0050 +5/);
    // only what comes in at g0/0: not the answers
    expect(o).not.toMatch(/10\.0\.2\.10 +Gi0\/0/);
    applyConfig(t, 'R1', 'interface g0/0\n ip flow egress');
    ping(t, 'PC1', '10.0.2.10', 2);
    expect(open(t, 'R1')('show ip cache flow')).toMatch(/Gi0\/1 +10\.0\.2\.10 +Gi0\/0\* +10\.0\.1\.10 +01 0000 0000/);
  });
  it('counts all packets of a web page', () => {
    const t = net('');
    ping(t, 'PC1', '10.0.2.10', 1);
    const before = t.devices.R1.runtime.ctr!.GigabitEthernet0 ?? t.devices.R1.runtime.ctr!['GigabitEthernet0/0'];
    const n = before.in;
    expect(appRequest(t, 'PC1', '10.0.2.10', 'tcp', 80, 'HTTP').ok).toBe(true);
    const f = Object.values(t.devices.R1.runtime.flows!).find((x) => x.dport === 80)!;
    // SYN, ACK, GET, FIN, ACK
    expect(f.pkts).toBe(5);
    expect(f.bytes).toBeGreaterThan(400);
    expect(before.in - n).toBe(5);
  });
  it('what an access list drops goes to Null, what is for the router to Local', () => {
    const t = net('access-list 101 deny tcp any any eq 23\naccess-list 101 permit ip any any\ninterface g0/0\n ip access-group 101 in\n');
    ping(t, 'PC1', '10.0.2.10', 1);
    appRequest(t, 'PC1', '10.0.2.10', 'tcp', 23, 'Telnet');
    ping(t, 'PC1', '10.0.1.1', 1);
    const o = open(t, 'R1')('show ip cache flow');
    expect(o).toMatch(/Null +10\.0\.2\.10 +06 [0-9A-F]{4} 0017/);
    expect(o).toMatch(/Local +10\.0\.1\.1 +01 0000 0800/);
  });
  it('finished flows go to the collector', () => {
    const t = net('ip flow-export destination 10.0.2.10 9996\nip flow-export version 5\nip flow-export source g0/1\nip flow-cache timeout inactive 10\nip flow-top-talkers\n top 5\n sort-by bytes\n');
    t.live = true;
    t.rev++;
    getState(t);
    tick(t, 40_000);
    ping(t, 'PC1', '10.0.2.10', 4);
    expect(open(t, 'R1')('show ip flow top-talkers')).toMatch(/01 0000 0800 +\d+\n1 of 5 top talkers shown\. 1 flows processed\./);
    tick(t, 9000);
    expect(t.devices.SRV.runtime.netflow).toBeUndefined();
    tick(t, 2000);
    expect(t.devices.SRV.runtime.netflow).toMatchObject([{ dev: 'R1', from: '10.0.2.1', version: 5, src: '10.0.1.10', dst: '10.0.2.10', proto: 1, pkts: 4 }]);
    const r1 = open(t, 'R1');
    expect(r1('show ip flow export')).toMatch(/Flow export v5 is enabled[^]*Source\(1\) +10\.0\.2\.1 \(GigabitEthernet0\/1\)\n +Destination\(1\) +10\.0\.2\.10 \(9996\)[^]*1 flows exported in 1 udp datagrams/);
    expect(r1('show ip cache flow')).toMatch(/ICMP +1 +0\.0 +4 +\d+ /);
    // the running traffic of a generator is counted too
    t.traffic = [{ id: 'x', from: 'PC1', to: '10.0.2.10', proto: 'udp', dport: 9000, kbps: 800, size: 1000, on: true }];
    t.rev++;
    tick(t, 10_000);
    expect(r1('show ip cache flow')).toMatch(/11 [0-9A-F]{4} 2328 +1000/);
  });
  it('comes back from the configuration', () => {
    const t = net('ip flow-export destination 10.0.2.10 9996\nip flow-export version 9\nip flow-cache timeout active 1\nip flow-top-talkers\n top 5\n');
    const text = runningConfig(t.devices.R1);
    expect(text).toMatch(/ ip flow ingress\n/);
    expect(text).toMatch(/ip flow-cache timeout active 1\nip flow-export version 9\nip flow-export destination 10\.0\.2\.10 9996\nip flow-top-talkers\n top 5\n/);
  });
});
