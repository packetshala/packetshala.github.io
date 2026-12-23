import { describe, expect, it } from 'vitest';
import { buildScenario } from '../scenario';
import { Session } from '../cli/session';

const R = Array.from({ length: 18 }, (_, i) => `R${i + 1}`);

// R1 - R2 - ... - R18 in one line: networks 10.0.0.0 - 26.0.0.0 (OSPF) and 2001:db8:1::/64 - 2001:db8:17::/64 (static routes)
const chain = () =>
  buildScenario(
    {
      devices: R.map((id) => ({ id, type: 'router' as const, x: 0, y: 0 })),
      links: R.slice(1).map((id, i): [string, string, string, string] => [R[i], 's0/1/1', id, 's0/1/0']),
      config: Object.fromEntries(
        R.map((id, i) => {
          const k = i + 1; // cable k goes from Rk to R(k+1)
          return [
            id,
            [
              'ipv6 unicast-routing',
              ...(k > 1 ? ['interface s0/1/0', ` ip address ${k + 8}.0.0.2 255.0.0.0`, ` ipv6 address 2001:db8:${k - 1}::2/64`, ' no shutdown'] : []),
              ...(k < 18 ? ['interface s0/1/1', ` ip address ${k + 9}.0.0.1 255.0.0.0`, ` ipv6 address 2001:db8:${k}::1/64`, ' no shutdown'] : []),
              'router ospf 1',
              ' network 0.0.0.0 255.255.255.255 area 0',
              ...(k < 17 ? [`ipv6 route ::/0 2001:db8:${k}::2`] : []),
              ...(k > 2 ? [`ipv6 route 2001:db8:1::/64 2001:db8:${k - 1}::1`] : []),
            ].join('\n'),
          ];
        }),
      ),
    },
    { strict: true },
  ).topo;

const run = (t: ReturnType<typeof chain>, dev: string, line: string) => {
  const s = new Session(t, dev);
  s.mode = 'priv';
  return s.input(line).text.split('\n').filter((l) => /^\s*\d+ /.test(l));
};

describe('traceroute on a long path', () => {
  it('shows all 17 hops through 18 routers', () => {
    const lines = run(chain(), 'R1', 'traceroute 26.0.0.2');
    expect(lines).toHaveLength(17);
    lines.forEach((l, i) => expect(l).toBe(`${String(i + 1).padStart(3)} ${i + 10}.0.0.2 0 msec 1 msec 0 msec`));
  });

  it('does the same for IPv6', () => {
    const lines = run(chain(), 'R1', 'traceroute 2001:db8:17::2');
    expect(lines).toHaveLength(17);
    expect(lines[0]).toMatch(/^ {2}1 2001:DB8:1::2 /);
    expect(lines[16]).toMatch(/^ 17 2001:DB8:17::2 /);
  });

  it('stops after 30 hops in a routing loop', () => {
    const { topo } = buildScenario(
      {
        devices: [
          { id: 'R1', type: 'router', x: 0, y: 0 },
          { id: 'R2', type: 'router', x: 0, y: 0 },
        ],
        links: [['R1', 's0/1/0', 'R2', 's0/1/0']],
        config: {
          R1: 'interface s0/1/0\n ip address 10.0.0.1 255.0.0.0\n no shutdown\nip route 0.0.0.0 0.0.0.0 10.0.0.2',
          R2: 'interface s0/1/0\n ip address 10.0.0.2 255.0.0.0\n no shutdown\nip route 0.0.0.0 0.0.0.0 10.0.0.1',
        },
      },
      { strict: true },
    );
    const lines = run(topo, 'R1', 'traceroute 99.0.0.1');
    expect(lines).toHaveLength(30);
    expect(lines.slice(0, 3).map((l) => l.trim().split(' ')[1])).toEqual(['10.0.0.2', '10.0.0.1', '10.0.0.2']);
  });
});
