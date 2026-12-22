import { describe, expect, it } from 'vitest';
import { buildScenario, applyConfig } from '../scenario';
import { getState } from '../compute';
import { ping } from '../sim';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';

// PC1 - R1 - (serial) - R2 - (serial) - R3 - PC3
function chain(lan1 = '192.168.1', lan3 = '192.168.3') {
  return buildScenario(
    {
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'R2', type: 'router', x: 0, y: 0 },
        { id: 'R3', type: 'router', x: 0, y: 0 },
        { id: 'S1', type: 'switch', x: 0, y: 0 },
        { id: 'S3', type: 'switch', x: 0, y: 0 },
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
        { id: 'PC3', type: 'pc', x: 0, y: 0 },
      ],
      links: [
        ['R1', 's0/1/0', 'R2', 's0/1/0'],
        ['R2', 's0/1/1', 'R3', 's0/1/0'],
        ['R1', 'g0/0', 'S1', 'g0/1'],
        ['R3', 'g0/0', 'S3', 'g0/1'],
        ['PC1', 'fa0', 'S1', 'fa0/1'],
        ['PC3', 'fa0', 'S3', 'fa0/1'],
      ],
      config: {
        R1: `interface g0/0\n ip address ${lan1}.1 255.255.255.0\n no shutdown\ninterface s0/1/0\n ip address 10.0.12.1 255.255.255.252\n no shutdown`,
        R2: 'interface s0/1/0\n ip address 10.0.12.2 255.255.255.252\n no shutdown\ninterface s0/1/1\n ip address 10.0.23.1 255.255.255.252\n no shutdown',
        R3: `interface g0/0\n ip address ${lan3}.1 255.255.255.0\n no shutdown\ninterface s0/1/0\n ip address 10.0.23.2 255.255.255.252\n no shutdown`,
      },
      hosts: { PC1: { ip: `${lan1}.10`, gw: `${lan1}.1` }, PC3: { ip: `${lan3}.10`, gw: `${lan3}.1` } },
    },
    { strict: true },
  ).topo;
}
const rip = (nets: string[], extra = '') => `router rip\n version 2\n${nets.map((n) => ` network ${n}`).join('\n')}\n no auto-summary${extra ? '\n' + extra : ''}`;
const routes = (t: ReturnType<typeof chain>, id: string) => getState(t).routes.get(id) || [];
const priv = (t: ReturnType<typeof chain>, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return (l: string) => s.input(l).text;
};

describe('RIP', () => {
  it('RIPv2 learns every LAN; PCs ping end to end; hop counts as metric', () => {
    const t = chain();
    expect(ping(t, 'PC1', '192.168.3.10', 2).ok).toBe(false);
    expect(applyConfig(t, 'R1', rip(['192.168.1.0', '10.0.0.0'], ' passive-interface g0/0'))).toEqual([]);
    expect(applyConfig(t, 'R2', rip(['10.0.0.0']))).toEqual([]);
    expect(applyConfig(t, 'R3', rip(['192.168.3.0', '10.0.0.0']))).toEqual([]);
    const r1 = routes(t, 'R1');
    expect(r1.find((r) => r.prefix === '192.168.3.0')).toMatchObject({ code: 'R', ad: 120, metric: 2 });
    expect(r1.find((r) => r.prefix === '10.0.23.0')).toMatchObject({ code: 'R', metric: 1 });
    expect(routes(t, 'R3').find((r) => r.prefix === '192.168.1.0')).toMatchObject({ code: 'R', metric: 2 }); // passive LAN is still advertised
    expect(ping(t, 'PC1', '192.168.3.10', 2).ok).toBe(true);
    const sh = priv(t, 'R1');
    expect(sh('show ip route')).toMatch(/R\s+192\.168\.3\.0\/24 \[120\/2\] via 10\.0\.12\.2/);
    expect(sh('show ip route rip')).not.toMatch(/C\s+192\.168\.1\.0/);
    expect(sh('show ip protocols')).toMatch(/Routing Protocol is "rip"[\s\S]*send version 2, receive version 2[\s\S]*Passive Interface\(s\):\s+GigabitEthernet0\/0[\s\S]*10\.0\.12\.2\s+120/);
    expect(sh('show ip rip database')).toMatch(/192\.168\.3\.0\/24\n\s+\[2\] via 10\.0\.12\.2/);
    // running-config round trip
    expect(runningConfig(t.devices.R1)).toMatch(/router rip\n version 2\n passive-interface GigabitEthernet0\/0\n network 192\.168\.1\.0\n network 10\.0\.0\.0\n no auto-summary/);
  });

  it('network statements are classful', () => {
    const t = chain();
    applyConfig(t, 'R1', 'router rip\n network 10.0.12.1');
    expect(t.devices.R1.ios!.rip!.networks).toEqual(['10.0.0.0']);
  });

  it('version mismatch: a v2-only router ignores RIPv1 updates, the default version accepts both', () => {
    const t = chain();
    applyConfig(t, 'R1', 'router rip\n network 192.168.1.0\n network 10.0.0.0'); // no version: sends v1, receives v1+v2
    applyConfig(t, 'R2', rip(['10.0.0.0']));
    applyConfig(t, 'R3', rip(['192.168.3.0', '10.0.0.0']));
    expect(routes(t, 'R1').some((r) => r.prefix === '192.168.3.0')).toBe(true);
    expect(routes(t, 'R2').some((r) => r.prefix === '192.168.1.0')).toBe(false);
    expect(priv(t, 'R2')('show ip rip database')).toMatch(/ignored RIPv1 update from 10\.0\.12\.1/);
    applyConfig(t, 'R1', 'router rip\n version 2');
    expect(routes(t, 'R2').some((r) => r.prefix === '192.168.1.0')).toBe(true);
  });

  it('auto-summary with discontiguous networks gives the classic equal-cost summary', () => {
    const t = chain('172.16.1', '172.16.2');
    applyConfig(t, 'R1', 'router rip\n version 2\n network 172.16.0.0\n network 10.0.0.0');
    applyConfig(t, 'R2', 'router rip\n version 2\n network 10.0.0.0');
    applyConfig(t, 'R3', 'router rip\n version 2\n network 172.16.0.0\n network 10.0.0.0');
    const sum = routes(t, 'R2').find((r) => r.prefix === '172.16.0.0');
    expect(sum).toMatchObject({ code: 'R', mask: '255.255.0.0', metric: 1 });
    expect(sum!.nh.map((n) => n.ip).sort()).toEqual(['10.0.12.1', '10.0.23.2']);
    expect(routes(t, 'R1').some((r) => r.prefix.startsWith('172.16.2'))).toBe(false);
    expect(ping(t, 'PC1', '172.16.2.10', 2).ok).toBe(false);
    // the fix: no auto-summary everywhere
    for (const r of ['R1', 'R2', 'R3']) applyConfig(t, r, 'router rip\n no auto-summary');
    expect(routes(t, 'R2').find((r) => r.prefix === '172.16.2.0')).toMatchObject({ metric: 1 });
    expect(ping(t, 'PC1', '172.16.2.10', 2).ok).toBe(true);
  });

  it('RIPv1 summarises at the major network boundary', () => {
    const t = chain();
    applyConfig(t, 'R1', 'router rip\n version 1\n network 192.168.1.0\n network 10.0.0.0');
    applyConfig(t, 'R2', 'router rip\n version 1\n network 10.0.0.0');
    applyConfig(t, 'R3', 'router rip\n version 1\n network 192.168.3.0\n network 10.0.0.0');
    // 10.0.23.0/30 has the same mask as R2's links: sent as a subnet inside 10.0.0.0
    expect(routes(t, 'R1').find((r) => r.prefix === '10.0.23.0')).toMatchObject({ mask: '255.255.255.252', metric: 1 });
    expect(routes(t, 'R1').find((r) => r.prefix === '192.168.3.0')).toMatchObject({ mask: '255.255.255.0', metric: 2 });
    expect(ping(t, 'PC1', '192.168.3.10', 2).ok).toBe(true);
  });

  it('default-information originate sends a default route', () => {
    const t = chain();
    applyConfig(t, 'R1', 'interface g0/1\n ip address 203.0.113.2 255.255.255.252\n no shutdown\nip route 0.0.0.0 0.0.0.0 203.0.113.1');
    applyConfig(t, 'R1', rip(['192.168.1.0', '10.0.0.0'], ' default-information originate'));
    applyConfig(t, 'R2', rip(['10.0.0.0']));
    applyConfig(t, 'R3', rip(['192.168.3.0', '10.0.0.0']));
    expect(routes(t, 'R3').find((r) => r.prefix === '0.0.0.0')).toMatchObject({ code: 'R*', metric: 2 });
    expect(priv(t, 'R3')('show ip route')).toMatch(/Gateway of last resort is 10\.0\.23\.1 to network 0\.0\.0\.0/);
  });

  it('OSPF (AD 110) wins over RIP (AD 120) for the same prefix', () => {
    const t = chain();
    for (const r of ['R1', 'R2', 'R3']) applyConfig(t, r, rip(r === 'R2' ? ['10.0.0.0'] : [r === 'R1' ? '192.168.1.0' : '192.168.3.0', '10.0.0.0']));
    applyConfig(t, 'R1', 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0');
    applyConfig(t, 'R2', 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0');
    applyConfig(t, 'R3', 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0');
    expect(routes(t, 'R1').find((r) => r.prefix === '192.168.3.0')?.code).toBe('O');
  });
});
