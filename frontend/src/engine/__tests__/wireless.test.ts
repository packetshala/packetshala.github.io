import { describe, expect, it } from 'vitest';
import { buildScenario } from '../scenario';
import { ping, appRequest } from '../sim';
import { dhcpRenew, httpGet } from '../services';
import { wifiLogin, wifiState, wifiSpeed, scan } from '../wifi';
import { joinWlc, option43, setWlcIface, wlcTick, wlcServices } from '../wlc';
import { getState } from '../compute';
import type { Device, Topology } from '../types';

const dev = (t: Topology, n: string): Device => Object.values(t.devices).find((d) => d.name === n)!;

function home() {
  const { topo: t, errors } = buildScenario({
    devices: [
      { id: 'AP1', type: 'ap', x: 0, y: 0 },
      { id: 'L1', type: 'laptop', x: 100, y: 0 },
      { id: 'SW', type: 'switch', x: 0, y: 100 },
      { id: 'S1', type: 'server', x: 200, y: 100 },
    ],
    links: [['AP1', 'GigabitEthernet0', 'SW', 'FastEthernet0/1'], ['S1', 'FastEthernet0', 'SW', 'FastEthernet0/2']],
    hosts: { S1: { ip: '10.0.0.5', mask: '255.255.255.0' } },
  });
  expect(errors).toEqual([]);
  const [ap, l] = [dev(t, 'AP1'), dev(t, 'L1')];
  const nic = l.interfaces.find((i) => i.kind === 'wireless')!;
  Object.assign(nic, { ip: '10.0.0.20', mask: '255.255.255.0' });
  const join = (password: string | undefined, user?: string) => {
    l.wifi = { ssid: ap.ssids![0].ssid, password, user };
    t.rev++;
    return wifiState(t, l);
  };
  return { t, ap, l, nic, join };
}

describe('radio of an access point', () => {
  it('WEP and WPA keys must be right and valid', () => {
    const { t, ap, l, join } = home();
    ap.ssids = [{ ssid: 'A', security: 'wep', password: '0123456789', vlan: 1 }];
    expect(join('0123456789').on).toBeTruthy();
    expect(ping(t, l.id, '10.0.0.5').ok).toBe(true);
    expect(join('1111111111').why).toContain('WEP key is wrong');
    expect(ping(t, l.id, '10.0.0.5').ok).toBe(false);
    ap.ssids = [{ ssid: 'A', security: 'wpa-psk', password: 'short', vlan: 1 }];
    expect(join('short').why).toContain('8 to 63');
  });
  it('MAC filter: deny and permit', () => {
    const { t, ap, l, nic, join } = home();
    const pw = ap.ssids![0].password;
    ap.radio = { filter: { mode: 'deny', macs: [nic.mac.toLowerCase()] } };
    expect(join(pw).why).toContain('blocks');
    ap.radio.filter!.mode = 'permit';
    expect(join(pw).on).toBeTruthy();
    ap.radio.filter!.macs = [];
    t.rev++;
    expect(wifiState(t, l).why).toContain('does not list');
  });
  it('range and channel change the link', () => {
    const { t, ap, l, join } = home();
    ap.radio = { range: 30 };
    const pw = ap.ssids![0].password;
    expect(join(pw).on!.signal).toBeGreaterThan(20);
    const near = wifiSpeed(t, l, ap);
    l.x = 145;
    t.rev++;
    expect(wifiSpeed(t, l, ap)).toBeLessThan(near);
    l.x = 400;
    t.rev++;
    expect(wifiState(t, l).why).toContain('too far');
    expect(scan(t, l)).toHaveLength(0);
  });
  it('WPA2 Enterprise asks the RADIUS server', () => {
    const { t, ap, l, join } = home();
    ap.ssids = [{ ssid: 'Corp', security: 'wpa2-ent', vlan: 1, radius: { ip: '10.0.0.5', key: 'k1' } }];
    Object.assign(ap.interfaces[0], { ip: '10.0.0.2', mask: '255.255.255.0' });
    dev(t, 'S1').services!.aaa = { enabled: true, clients: [{ name: 'AP1', ip: '10.0.0.2', key: 'k1', type: 'radius' }], users: [{ name: 'asha', password: 'pw1' }] };
    expect(join('pw1', 'asha').on).toBeFalsy();
    wifiLogin(t, l.id);
    expect(wifiState(t, l).on).toBeTruthy();
    expect(ping(t, l.id, '10.0.0.5').ok).toBe(true);
    join('bad', 'asha');
    wifiLogin(t, l.id);
    expect(wifiState(t, l).why).toContain('refuses');
    ap.ssids[0].radius!.key = 'other';
    join('pw1', 'asha');
    wifiLogin(t, l.id);
    expect(wifiState(t, l).why).toContain('shared key');
  });
});

describe('home router', () => {
  function net() {
    const { topo: t, errors } = buildScenario({
      devices: [
        { id: 'W1', type: 'wrouter', x: 0, y: 0 },
        { id: 'S1', type: 'server', x: 0, y: 0 },
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
        { id: 'ISP', type: 'internet', x: 0, y: 0 },
      ],
      links: [['S1', 'FastEthernet0', 'W1', 'Ethernet1'], ['PC1', 'FastEthernet0', 'W1', 'Ethernet2'], ['W1', 'Internet', 'ISP', 'Ethernet0']],
      hosts: { S1: { ip: '192.168.0.10', mask: '255.255.255.0', gw: '192.168.0.1' }, PC1: { ip: '192.168.0.11', mask: '255.255.255.0', gw: '192.168.0.1', dns: '8.8.8.8' } },
    });
    expect(errors).toEqual([]);
    return { t, w: dev(t, 'W1'), isp: dev(t, 'ISP') };
  }
  it('gets its Internet address with DHCP', () => {
    const { t, w } = net();
    w.wrouter!.wanMode = 'dhcp';
    t.rev++;
    getState(t);
    const r = dhcpRenew(t, w.id, 'Internet');
    expect(r.ok, r.message).toBe(true);
    expect(w.interfaces[0].ip).toBe('203.0.113.2');
    expect(ping(t, dev(t, 'PC1').id, '8.8.8.8').ok).toBe(true);
  });
  it('port forwarding, DMZ and blocked websites', () => {
    const { t, w, isp } = net();
    Object.assign(w.wrouter!, { wanIp: '203.0.113.2', wanMask: '255.255.255.252', wanGateway: '203.0.113.1' });
    t.rev++;
    const web = (port = 80) => appRequest(t, isp.id, '203.0.113.2', 'tcp', port, 'HTTP');
    expect(web().ok).toBe(false);
    w.wrouter!.forwards = [{ name: 'web', proto: 'tcp', ext: 8080, port: 80, ip: '192.168.0.10', on: true }];
    t.rev++;
    expect(web(8080).ok, web(8080).reason).toBe(true);
    expect(web(8080).device!.name).toBe('S1');
    expect(web(80).ok).toBe(false);
    w.wrouter!.dmz = '192.168.0.10';
    t.rev++;
    expect(web(80).ok, web(80).reason).toBe(true);
    const pc = dev(t, 'PC1').id;
    expect(httpGet(t, pc, 'http://www.example.com').ok).toBe(true);
    w.wrouter!.blocked = ['example'];
    t.rev++;
    expect(httpGet(t, pc, 'http://www.example.com').reason).toContain('blocks the website');
    expect(httpGet(t, pc, 'http://www.google.com').ok).toBe(true);
    expect(httpGet(t, pc, 'http://192.168.0.1').router).toBe(w.id);
  });
});

describe('wireless LAN controller', () => {
  function office() {
    const { topo: t, errors } = buildScenario({
      devices: [
        { id: 'R1', type: 'router', x: 0, y: 0 },
        { id: 'SW', type: 'switch', x: 0, y: 100 },
        { id: 'WLC', type: 'wlc', x: 300, y: 100 },
        { id: 'AP1', type: 'ap', x: 0, y: 300 },
        { id: 'AP2', type: 'ap', x: 300, y: 300 },
        { id: 'L1', type: 'laptop', x: 0, y: 350 },
        { id: 'L2', type: 'laptop', x: 320, y: 350 },
        { id: 'S1', type: 'server', x: 500, y: 100 },
      ],
      links: [
        ['R1', 'GigabitEthernet0/0', 'SW', 'GigabitEthernet0/1'],
        ['WLC', 'GigabitEthernet1', 'SW', 'GigabitEthernet0/2'],
        ['AP1', 'GigabitEthernet0', 'SW', 'FastEthernet0/1'],
        ['AP2', 'GigabitEthernet0', 'SW', 'FastEthernet0/2'],
        ['S1', 'FastEthernet0', 'SW', 'FastEthernet0/3'],
      ],
      config: {
        SW: 'vlan 10\nvlan 30\nvlan 50\ninterface g0/1\n switchport mode trunk\ninterface g0/2\n switchport mode trunk\ninterface range f0/1 - 2\n switchport mode access\n switchport access vlan 50\ninterface f0/3\n switchport mode access\n switchport access vlan 10',
        R1: 'interface g0/0\n no shutdown\ninterface g0/0.10\n encapsulation dot1q 10\n ip address 10.10.0.1 255.255.255.0\ninterface g0/0.30\n encapsulation dot1q 30\n ip address 10.30.0.1 255.255.255.0\ninterface g0/0.50\n encapsulation dot1q 50\n ip address 10.50.0.1 255.255.255.0\ninterface g0/0.99\n encapsulation dot1q 1 native\n ip address 10.99.0.1 255.255.255.0\nip dhcp excluded-address 10.30.0.1 10.30.0.9\nip dhcp pool APS\n network 10.50.0.0 255.255.255.0\n default-router 10.50.0.1\n option 43 hex f104.0a63.0005\nip dhcp pool V30\n network 10.30.0.0 255.255.255.0\n default-router 10.30.0.1',
      },
      hosts: { S1: { ip: '10.10.0.5', mask: '255.255.255.0', gw: '10.10.0.1' } },
    });
    expect(errors).toEqual([]);
    const w = dev(t, 'WLC');
    expect(setWlcIface(t, w, 'management', { vlan: 0, ip: '10.99.0.5', mask: '255.255.255.0', gw: '10.99.0.1' })).toBeUndefined();
    expect(setWlcIface(t, w, 'guest', { vlan: 30, ip: '10.30.0.2', mask: '255.255.255.0', gw: '10.30.0.1' })).toBeUndefined();
    for (const n of ['AP1', 'AP2']) {
      dev(t, n).lwap = { dhcp: true };
      t.rev++;
      const r = dhcpRenew(t, dev(t, n).id, 'GigabitEthernet0');
      expect(r.ok, r.message).toBe(true);
    }
    w.wlc!.wlans.push({ id: 1, profile: 'Guest', ssid: 'Guest', on: true, iface: 'guest', security: 'wpa2-psk', password: 'guest12345' });
    t.rev++;
    return { t, w, ap: dev(t, 'AP1'), ap2: dev(t, 'AP2'), l: dev(t, 'L1'), l2: dev(t, 'L2') };
  }
  it('reads option 43', () => expect(option43('f108.0a63.0005.c0a8.0101')).toEqual(['10.99.0.5', '192.168.1.1']));
  it('access points join through a router and serve clients in the VLAN of the WLAN', () => {
    const { t, w, ap, ap2, l, l2 } = office();
    expect(ping(t, w.id, '10.50.0.1').ok).toBe(true);
    wlcTick(t, true);
    expect(ap.runtime.capwap?.why).toBeUndefined();
    expect(ap.runtime.capwap?.wlc).toBe(w.id);
    expect(ap.runtime.capwap?.how).toContain('option 43');
    expect(ap.radio!.channel).not.toBe(ap2.radio!.channel);
    for (const x of [l, l2]) {
      x.wifi = { ssid: 'Guest', password: 'guest12345' };
      t.rev++;
      const r = dhcpRenew(t, x.id);
      expect(r.ok, r.message).toBe(true);
      expect(r.ip).toMatch(/^10\.30\.0\./);
    }
    const p = ping(t, l.id, '10.10.0.5');
    expect(p.ok, p.reason).toBe(true);
    expect(p.steps.some((s) => s.text.includes('CAPWAP'))).toBe(true);
    // both laptops, different access points: through the controller
    const ip2 = l2.interfaces.find((i) => i.kind === 'wireless')!.ip!;
    expect(ping(t, l.id, ip2).ok).toBe(true);
    // the access points have no clients any more when the controller is away
    w.hw!.off = true;
    t.rev++;
    wlcTick(t, true);
    expect(ap.runtime.capwap?.wlc).toBeUndefined();
    expect(wifiState(t, l).on).toBeUndefined();
  });
  it('tells why an access point does not join', () => {
    const { t, ap } = office();
    dev(t, 'R1').ios!.dhcpPools[0].options = undefined;
    t.rev++;
    dhcpRenew(t, ap.id, 'GigabitEthernet0');
    expect(joinWlc(t, ap)).toContain('finds no controller');
    ap.lwap!.primary = '10.99.0.77';
    expect(joinWlc(t, ap)).toContain('10.99.0.77');
    ap.lwap!.primary = '10.99.0.5';
    expect(joinWlc(t, ap)).toBeUndefined();
  });
  it('FlexConnect with local switching puts clients into the network of the access point', () => {
    const { t, w, ap, l } = office();
    wlcTick(t, true);
    w.wlc!.aps[ap.id].flex = true;
    Object.assign(w.wlc!.wlans[0], { local: true, localVlan: 1 });
    l.wifi = { ssid: 'Guest', password: 'guest12345' };
    t.rev++;
    expect(dhcpRenew(t, l.id).ip).toMatch(/^10\.50\.0\./);
  });
  it('the DHCP server of the controller serves a WLAN', () => {
    const { t, w, l } = office();
    wlcTick(t, true);
    dev(t, 'R1').ios!.dhcpPools.pop();
    w.services = wlcServices();
    w.services.dhcp = { enabled: true, pools: [{ name: 'g', start: '10.30.0.100', mask: '255.255.255.0', gateway: '10.30.0.1', dns: '8.8.8.8', max: 20 }] };
    l.wifi = { ssid: 'Guest', password: 'guest12345' };
    t.rev++;
    const r = dhcpRenew(t, l.id);
    expect(r.ip, r.message).toBe('10.30.0.100');
  });
});
