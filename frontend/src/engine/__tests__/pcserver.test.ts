import { describe, expect, it } from 'vitest';
import { buildScenario } from '../scenario';
import { Session } from '../cli/session';
import { dhcpRenew, dnsQuery, dnsResolve, httpGet } from '../services';
import { getState6, globalsOf } from '../compute6';
import { getState } from '../compute';
import { mkIface } from '../devices';
import { nicsOf, setNics, type NicKind } from '../hardware';
import { ping } from '../sim';
import { bootPhones, phoneRegs, placeCall } from '../telephony';
import type { Device, Topology } from '../types';

const dev = (t: Topology, n: string): Device => Object.values(t.devices).find((d) => d.name === n)!;
const cli = (t: Topology, n: string, lines: string[]) => {
  const s = new Session(t, dev(t, n).id);
  return lines.map((l) => s.input(l).text).join('\n');
};
function lan(config = '') {
  const { topo: t, errors } = buildScenario({
    devices: [
      { id: 'R1', type: 'router', x: 0, y: 0 },
      { id: 'SW', type: 'switch', x: 0, y: 0 },
      { id: 'PC1', type: 'pc', x: 0, y: 0 },
      { id: 'PC2', type: 'pc', x: 0, y: 0 },
      { id: 'S1', type: 'server', x: 0, y: 0 },
    ],
    links: [['R1', 'GigabitEthernet0/0', 'SW', 'GigabitEthernet0/1'], ['PC1', 'FastEthernet0', 'SW', 'FastEthernet0/1'], ['PC2', 'FastEthernet0', 'SW', 'FastEthernet0/2'], ['S1', 'FastEthernet0', 'SW', 'FastEthernet0/3']],
    config: { R1: `interface g0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown\n${config}` },
    hosts: { PC1: { ip: '10.0.0.11', mask: '255.255.255.0', gw: '10.0.0.1', dns: '10.0.0.5' }, PC2: { ip: '10.0.0.12', mask: '255.255.255.0', gw: '10.0.0.1', dns: '10.0.0.5' }, S1: { ip: '10.0.0.5', mask: '255.255.255.0', gw: '10.0.0.1' } },
  });
  expect(errors).toEqual([]);
  return { t, s: dev(t, 'S1'), pc: dev(t, 'PC1') };
}

describe('server', () => {
  it('has several pages, pictures and a 404', () => {
    const { t, s, pc } = lan();
    s.services!.http.files = [{ name: 'about.html', content: '<h1>About</h1><img src="me.jpg">' }, { name: 'me.jpg', content: 'data:image/jpeg;base64,AAAA' }];
    expect(httpGet(t, pc.id, 'http://10.0.0.5/about.html').body).toContain('<img src="data:image/jpeg;base64,AAAA"');
    expect(httpGet(t, pc.id, 'http://10.0.0.5/').page).toBe('index.html');
    expect(httpGet(t, pc.id, 'http://10.0.0.5/nope.html').missing).toBe(true);
  });
  it('DNS: SOA record and the memory of a PC', () => {
    const { t, s, pc } = lan();
    s.services!.dns = { enabled: true, records: [{ name: 'www.x.local', type: 'A', value: '10.0.0.5' }, { name: 'x.local', type: 'SOA', value: 'ns1.x.local admin.x.local 7 3600 600 86400 300' }] };
    expect(dnsQuery(t, pc.id, 'x.local', 'SOA').records[0].value).toContain('ns1');
    expect(cli(t, 'PC1', ['nslookup -type=soa x.local'])).toContain('serial  = 7');
    t.live = true;
    t.time = 1000;
    expect(dnsResolve(t, pc.id, 'www.x.local').steps.length).toBeGreaterThan(0);
    expect(dnsResolve(t, pc.id, 'www.x.local').steps).toHaveLength(0);
    expect(cli(t, 'PC1', ['ipconfig /displaydns'])).toContain('www.x.local');
    cli(t, 'PC1', ['ipconfig /flushdns']);
    expect(dnsResolve(t, pc.id, 'www.x.local').steps.length).toBeGreaterThan(0);
    t.time += 301_000;
    expect(dnsResolve(t, pc.id, 'www.x.local').steps.length).toBeGreaterThan(0);
  });
  it('FTP permissions', () => {
    const { t, s } = lan();
    s.services!.ftp = { enabled: true, users: [{ name: 'u', password: 'p', perm: 'RL' }], files: [{ name: 'a.txt', content: 'x' }] };
    const o = cli(t, 'PC1', ['ftp 10.0.0.5', 'u', 'p', 'dir', 'get a.txt', 'put notes.txt', 'rename a.txt b.txt']);
    expect(o).toContain('a.txt');
    expect(o).toContain('226 Transfer complete');
    expect(o.match(/550 Permission denied/g)).toHaveLength(2);
    const r = cli(t, 'R1', ['enable', 'copy running-config ftp://u:p@10.0.0.5/r1.txt', '']);
    expect(r).toContain('may not write');
    s.services!.ftp.users[0].perm = 'WRDNL';
    expect(cli(t, 'PC1', ['ftp 10.0.0.5', 'u', 'p', 'rename a.txt b.txt'])).toContain('250 Rename');
  });
  it('DHCPv6 service', () => {
    const { t, s, pc } = lan(' ipv6 address 2001:db8:1::1/64\n ipv6 nd managed-config-flag\n ipv6 nd prefix default no-autoconfig\nipv6 unicast-routing');
    pc.host!.ipv6Mode = 'auto';
    s.services!.dhcp6 = { enabled: true, pools: [{ name: 'p', prefix: '2001:db8:1::/64', dns: ['2001:db8:1::53'] }] };
    t.rev++;
    const l = getState6(t).dhcp.get(pc.id);
    expect(l, getState6(t).dhcpFail.get(pc.id)).toBeTruthy();
    expect(l!.server).toBe(s.id);
    expect(globalsOf(getState6(t), pc, 'FastEthernet0').length).toBeGreaterThan(0);
    expect(cli(t, 'PC1', ['ipv6config /all'])).toMatch(/2001:db8:1::53/i);
  });
});

describe('PC', () => {
  it('ipv6config and delete', () => {
    const { t } = lan();
    const o = cli(t, 'PC1', ['ipv6config 2001:db8:5::9/64 2001:db8:5::1', 'ipv6config', 'delete notes.txt', 'dir']);
    expect(o).toMatch(/2001:db8:5::9/i);
    expect(o).toContain('0 File(s)');
  });
  it('network cards: a second one, and fibre', () => {
    const { t, s, pc } = lan();
    const put = (d: Device, l: NicKind[]) => setNics(t, d, l, (n, k, bw) => mkIface(t, n, k, bw));
    expect(nicsOf(s)).toEqual(['fe']);
    expect(put(s, ['fe', 'ge'])).toEqual([]);
    expect(s.interfaces.map((i) => i.name)).toEqual(['FastEthernet0', 'GigabitEthernet1']);
    expect(ping(t, pc.id, '10.0.0.5').ok).toBe(true);
    // a second network on the second card
    const p2 = dev(t, 'PC2');
    t.links = t.links.filter((l) => l.a.device !== p2.id && l.b.device !== p2.id);
    t.links.push({ id: 'X', a: { device: p2.id, iface: 'FastEthernet0' }, b: { device: s.id, iface: 'GigabitEthernet1' }, cable: 'copper-cross' });
    Object.assign(s.interfaces[1], { ip: '172.16.0.5', mask: '255.255.255.0' });
    Object.assign(p2.interfaces[0], { ip: '172.16.0.9', mask: '255.255.255.0' });
    t.rev++;
    expect(ping(t, p2.id, '172.16.0.5').ok).toBe(true);
    expect(ping(t, pc.id, '10.0.0.5').ok).toBe(true);
    expect(put(s, ['fibre', 'ge'])).toEqual(['FastEthernet0']);
    expect(s.interfaces[0].ip).toBe('10.0.0.5');
    getState(t);
    expect(ping(t, pc.id, '10.0.0.5').ok).toBe(false);
  });
  it('the phone program gets a number and calls', () => {
    const { t } = lan('telephony-service\n max-ephones 4\n max-dn 4\n ip source-address 10.0.0.1 port 2000\n auto assign 1 to 4\nephone-dn 1\n number 1001\nephone-dn 2\n number 1002');
    for (const n of ['PC1', 'PC2']) dev(t, n).host!.soft = { on: true, tftp: '10.0.0.1' };
    t.rev++;
    bootPhones(t);
    const r = [...phoneRegs(t).values()];
    expect(r.map((x) => x.reason)).toEqual([undefined, undefined]);
    expect(r.map((x) => x.number).sort()).toEqual(['1001', '1002']);
    const c = placeCall(t, dev(t, 'PC1').id, phoneRegs(t).get(dev(t, 'PC2').id)!.number!);
    expect(c.ok, c.reason).toBe(true);
    expect(c.audio).toBeUndefined();
    expect(cli(t, 'R1', ['enable', 'show ephone'])).toContain('CIPC');
  });
  it('DHCP still works on a PC with option 150', () => {
    const { t, pc } = lan('ip dhcp pool L\n network 10.0.0.0 255.255.255.0\n default-router 10.0.0.1\n option 150 ip 10.0.0.1');
    pc.host!.dhcp = true;
    expect(dhcpRenew(t, pc.id).ok).toBe(true);
    expect(pc.host!.tftp).toBe('10.0.0.1');
  });
});
