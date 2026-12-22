import { it, expect } from 'vitest';
import { parseAddr, vlsm, flsm, rangeToCidrs, explain, randomChallenge, hostBits } from '../subnet';
import { subnetInfo, prefixToMask } from '../../engine/ip';

it('parses inputs', () => {
  expect(parseAddr('192.168.1.10/26', '')).toEqual({ ip: '192.168.1.10', mask: '255.255.255.192', prefix: 26 });
  expect(parseAddr('192.168.1.10', '255.255.255.0')).toMatchObject({ prefix: 24 });
  expect(typeof parseAddr('192.168.1.10', '255.0.255.0')).toBe('string');
});
it('vlsm allocates largest first', () => {
  const r = vlsm('192.168.10.0/24', [{ name: 'A', hosts: 10 }, { name: 'B', hosts: 60 }, { name: 'C', hosts: 2 }, { name: 'D', hosts: 25 }]);
  if (typeof r === 'string') throw new Error(r);
  expect(r.allocs.map((a) => `${a.name} ${a.network}/${a.prefix}`)).toEqual(['B 192.168.10.0/26', 'D 192.168.10.64/27', 'A 192.168.10.96/28', 'C 192.168.10.112/30']);
  expect(typeof vlsm('192.168.10.0/24', [{ name: 'X', hosts: 300 }])).toBe('string');
});
it('flsm', () => {
  const r = flsm('10.0.0.0/24', { subnets: 4 });
  if (typeof r === 'string') throw new Error(r);
  expect(r.prefix).toBe(26);
  expect(r.subnets[3].network).toBe('10.0.0.192');
  expect(hostBits(30)).toBe(5);
});
it('range to cidr', () => {
  expect(rangeToCidrs('192.168.1.0', '192.168.1.255')).toEqual(['192.168.1.0/24']);
  expect(rangeToCidrs('10.0.0.1', '10.0.0.6')).toEqual(['10.0.0.1/32', '10.0.0.2/31', '10.0.0.4/31', '10.0.0.6/32']);
});
it('explain + challenges', () => {
  expect(explain('172.16.45.200', 20).join(' ')).toContain('172.16.32.0');
  for (let i = 0; i < 200; i++) {
    const c = randomChallenge(undefined, 'hard');
    const info = subnetInfo(c.ip, prefixToMask(c.prefix));
    expect([info.network, info.broadcast, String(info.usable), info.mask, info.lastHost]).toContain(c.answer);
  }
});
