import { describe, expect, it } from 'vitest';
import { buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { getState } from '../compute';
import { cloudOf } from '../wan';
import { ping, appRequest } from '../sim';
import { dhcpRenew, httpGet } from '../services';
import { insertModule } from '../hwops';
import { mkIface } from '../devices';
import { validateConnection, makeLink } from '../cables';
import { setMobileData } from '../wifi';
import { runningConfig } from '../cli/runconfig';
import { applyConfig } from '../scenario';
import type { Device, Topology } from '../types';

const dev = (t: Topology, n: string): Device => Object.values(t.devices).find((d) => d.name === n)!;
const cli = (t: Topology, n: string, lines: string[]) => {
  const s = new Session(t, dev(t, n).id);
  s.mode = 'priv';
  return lines.map((l) => s.input(l).text).join('\n');
};
const build = (s: Partial<ScenarioSpec>) => {
  const r = buildScenario({ devices: [], links: [], ...s } as ScenarioSpec);
  expect(r.errors).toEqual([]);
  return r.topo;
};
const at = (id: string, type: Device['type']) => ({ id, type, x: 0, y: 0 });

describe('Frame Relay', () => {
  const S = 'Serial0/1/0';
  function star(config: Record<string, string>, pvcs: [number, number, number, number][] = [[0, 102, 1, 201], [0, 103, 2, 301]]) {
    const t = build({ devices: [at('R1', 'router'), at('R2', 'router'), at('R3', 'router'), at('FR', 'cloud')], links: ['R1', 'R2', 'R3'].map((r, k) => [r, S, 'FR', `Serial${k}`, 'serial']) });
    cloudOf(dev(t, 'FR')).pvcs = pvcs.map(([a, x, b, y]) => ({ a: { port: `Serial${a}`, dlci: x }, b: { port: `Serial${b}`, dlci: y } }));
    for (const [r, c] of Object.entries(config)) expect(applyConfig(t, dev(t, r).id, c)).toEqual([]);
    t.rev++;
    return t;
  }
  const main = (ip: string, more = '') => `interface ${S}\n encapsulation frame-relay\n ip address ${ip} 255.255.255.0\n${more} no shutdown\n`;
  it('inverse ARP maps the neighbours; spokes need a static map to reach each other', () => {
    const t = star({ R1: main('10.0.0.1'), R2: main('10.0.0.2'), R3: main('10.0.0.3') });
    expect(ping(t, dev(t, 'R1').id, '10.0.0.2').ok).toBe(true);
    expect(ping(t, dev(t, 'R1').id, '10.0.0.3').ok).toBe(true);
    const no = ping(t, dev(t, 'R2').id, '10.0.0.3');
    expect(no.ok).toBe(false);
    expect(no.reason).toContain('no Frame Relay map');
    const o = cli(t, 'R1', ['show frame-relay map', 'show frame-relay pvc', 'show frame-relay lmi', 'show interfaces s0/1/0']);
    expect(o).toContain('ip 10.0.0.2 dlci 102(0x66,0x1860), dynamic');
    expect(o).toContain('DLCI = 103, DLCI USAGE = LOCAL, PVC STATUS = ACTIVE');
    expect(o).toContain('Encapsulation FRAME-RELAY');
    // the hub passes the packets on
    applyConfig(t, dev(t, 'R2').id, `interface ${S}\n frame-relay map ip 10.0.0.3 201 broadcast\n frame-relay map ip 10.0.0.1 201 broadcast`);
    applyConfig(t, dev(t, 'R3').id, `interface ${S}\n frame-relay map ip 10.0.0.2 301 broadcast\n frame-relay map ip 10.0.0.1 301 broadcast`);
    const p = ping(t, dev(t, 'R2').id, '10.0.0.3');
    expect(p.ok, p.reason).toBe(true);
  });
  it('point-to-point sub-interfaces with OSPF', () => {
    const lo = (n: number) => `interface loopback0\n ip address ${n}.${n}.${n}.${n} 255.255.255.255\n`;
    const ospf = 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0\n';
    const phys = `interface ${S}\n encapsulation frame-relay\n no shutdown\n`;
    const t = star({
      R1: `${phys}interface ${S}.102 point-to-point\n ip address 10.12.0.1 255.255.255.252\n frame-relay interface-dlci 102\ninterface ${S}.103 point-to-point\n ip address 10.13.0.1 255.255.255.252\n frame-relay interface-dlci 103\n${lo(1)}${ospf}`,
      R2: `${phys}interface ${S}.201 point-to-point\n ip address 10.12.0.2 255.255.255.252\n frame-relay interface-dlci 201\n${lo(2)}${ospf}`,
      R3: `${phys}interface ${S}.301 point-to-point\n ip address 10.13.0.2 255.255.255.252\n frame-relay interface-dlci 301\n${lo(3)}${ospf}`,
    });
    expect(getState(t).ospf.get(dev(t, 'R1').id)!.nbrs).toHaveLength(2);
    const p = ping(t, dev(t, 'R2').id, '3.3.3.3');
    expect(p.ok, p.reason).toBe(true);
    expect(cli(t, 'R1', ['show frame-relay map'])).toContain('point-to-point dlci, dlci 102');
    // the running-config can be read again
    const cfg = runningConfig(dev(t, 'R1'));
    expect(cfg).toContain(`interface ${S}.102 point-to-point`);
    const t2 = star({});
    expect(applyConfig(t2, dev(t2, 'R1').id, cfg.split('\n').filter((l) => !/^(Building|Current|version|!|end)/.test(l)).join('\n').replace(' encapsulation frame-relay', ' encapsulation frame-relay\n no shutdown'))).toEqual([]);
    const body = (x: string) => x.replace(/Current configuration.*/, '');
    expect(body(runningConfig(dev(t2, 'R1')))).toBe(body(cfg));
  });
  it('OSPF on the main interface is non-broadcast and needs neighbor commands', () => {
    const ospf = 'router ospf 1\n network 0.0.0.0 255.255.255.255 area 0\n';
    const t = star({ R1: main('10.0.0.1') + ospf, R2: main('10.0.0.2') + ospf });
    const od = () => getState(t).ospf.get(dev(t, 'R1').id)!;
    expect(od().nbrs).toHaveLength(0);
    expect(od().problems.join()).toContain('NON_BROADCAST');
    applyConfig(t, dev(t, 'R1').id, 'router ospf 1\n neighbor 10.0.0.2');
    expect(od().nbrs).toHaveLength(1);
    expect(cli(t, 'R1', ['show ip ospf interface'])).toContain('NON_BROADCAST');
  });
  it('EIGRP split horizon hides the spokes until it is switched off', () => {
    const e = (n: number) => `interface loopback0\n ip address ${n}.${n}.${n}.${n} 255.255.255.255\nrouter eigrp 1\n network 0.0.0.0 255.255.255.255\n no auto-summary\n`;
    const t = star({ R1: main('10.0.0.1') + e(1), R2: main('10.0.0.2') + e(2), R3: main('10.0.0.3') + e(3) });
    const knows = () => getState(t).routes.get(dev(t, 'R2').id)!.some((r) => r.prefix === '3.3.3.3');
    expect(getState(t).routes.get(dev(t, 'R2').id)!.some((r) => r.prefix === '1.1.1.1')).toBe(true);
    expect(knows()).toBe(false);
    applyConfig(t, dev(t, 'R1').id, `interface ${S}\n no ip split-horizon eigrp 1`);
    expect(knows()).toBe(true);
  });
  it('tells what is wrong', () => {
    const t = star({ R1: main('10.0.0.1', ' frame-relay lmi-type ansi\n'), R2: `interface ${S}\n ip address 10.0.0.2 255.255.255.0\n no shutdown` });
    expect(getState(t).up.get(`${dev(t, 'R1').id}|${S}`)!.why).toContain('LMI type');
    expect(getState(t).up.get(`${dev(t, 'R2').id}|${S}`)!.why).toContain('encapsulation frame-relay');
    applyConfig(t, dev(t, 'R1').id, `interface ${S}\n frame-relay lmi-type cisco\n frame-relay map ip 10.0.0.9 999 broadcast`);
    expect(cli(t, 'R1', ['show frame-relay pvc 999'])).toContain('DELETED');
    expect(cli(t, 'R1', ['show frame-relay pvc 102'])).toContain('INACTIVE');
  });
});

describe('PPPoE', () => {
  const SERVER = `username home password secret1\nip local pool P 100.64.0.10 100.64.0.20\nbba-group pppoe G\n virtual-template 1\ninterface loopback0\n ip address 100.64.0.1 255.255.255.255\ninterface virtual-template 1\n ip unnumbered loopback0\n peer default ip address pool P\n ppp authentication chap\ninterface g0/0\n pppoe enable group G\n no shutdown\n`;
  const CLIENT = `interface g0/0\n pppoe enable\n pppoe-client dial-pool-number 1\n no shutdown\ninterface dialer1\n encapsulation ppp\n ip address negotiated\n ip mtu 1492\n dialer pool 1\n ppp chap hostname home\n ppp chap password secret1\nip route 0.0.0.0 0.0.0.0 dialer1\n`;
  it('a router logs in over a DSL modem and a cloud', () => {
    const t = build({
      devices: [at('ISP', 'router'), at('C1', 'cloud'), at('DSL', 'dslmodem'), at('R1', 'router')],
      links: [['ISP', 'g0/0', 'C1', 'Ethernet0'], ['C1', 'Modem0', 'DSL', 'Phone0', 'phone'], ['DSL', 'Ethernet0', 'R1', 'g0/0']],
      config: { ISP: SERVER, R1: CLIENT },
    });
    const r1 = dev(t, 'R1');
    expect(getState(t).wan.get(`${r1.id}|Dialer1`)!.why).toContain('no PPPoE server');
    cloudOf(dev(t, 'C1')).lines = [{ port: 'Modem0', eth: 'Ethernet0' }];
    t.rev++;
    expect(getState(t).wan.get(`${r1.id}|Dialer1`)!.why).toBeUndefined();
    const p = ping(t, r1.id, '100.64.0.1');
    expect(p.ok, p.reason).toBe(true);
    expect(r1.interfaces.find((i) => i.name === 'Dialer1')!.ip).toBe('100.64.0.10');
    expect(ping(t, dev(t, 'ISP').id, '100.64.0.10').ok).toBe(true);
    expect(cli(t, 'ISP', ['show pppoe session'])).toContain('1 session in LOCALLY_TERMINATED');
    expect(cli(t, 'R1', ['show pppoe session'])).toContain('UP');
    applyConfig(t, r1.id, 'interface dialer1\n ppp chap password wrong');
    expect(getState(t).wan.get(`${r1.id}|Dialer1`)!.why).toContain('refuses the login');
    expect(ping(t, r1.id, '100.64.0.1').ok).toBe(false);
  });
  it('a PC, and a home router at the Internet cloud', () => {
    const t = build({ devices: [at('W1', 'wrouter'), at('ISP', 'internet'), at('PC1', 'pc'), at('PC2', 'pc')], links: [['W1', 'Internet', 'ISP', 'Ethernet0'], ['PC1', 'fa0', 'W1', 'Ethernet1'], ['PC2', 'fa0', 'ISP', 'Ethernet1']] });
    dev(t, 'ISP').isp = { pppoe: { user: 'u', pw: 'p' } };
    Object.assign(dev(t, 'W1').wrouter!, { wanMode: 'pppoe', pppUser: 'u', pppPw: 'p' });
    t.rev++;
    getState(t);
    expect(dhcpRenew(t, dev(t, 'PC1').id).ok).toBe(true);
    const h = httpGet(t, dev(t, 'PC1').id, 'http://www.example.com');
    expect(h.ok, h.reason).toBe(true);
    const pc = dev(t, 'PC2');
    pc.interfaces.push(mkIface(t, 'PPP0', 'dialer', 1000));
    pc.host!.pppoe = { on: true, user: 'u', pw: 'x' };
    t.rev++;
    expect(ping(t, pc.id, '8.8.8.8').ok).toBe(false);
    pc.host!.pppoe.pw = 'p';
    t.rev++;
    const p = ping(t, pc.id, '8.8.8.8');
    expect(p.ok, p.reason).toBe(true);
  });
});

describe('cable modem, dial-up, 4G', () => {
  it('a cable modem brings the PC to the provider', () => {
    const t = build({ devices: [at('ISP', 'internet'), at('C1', 'cloud'), at('CM', 'cablemodem'), at('PC1', 'pc'), at('PC9', 'pc')], links: [['ISP', 'Ethernet0', 'C1', 'Ethernet3'], ['C1', 'Coaxial0', 'CM', 'Coaxial0', 'coax'], ['CM', 'Ethernet0', 'PC1', 'fa0'], ['PC9', 'fa0', 'C1', 'Ethernet4']] });
    cloudOf(dev(t, 'C1')).lines = [{ port: 'Coaxial0', eth: 'Ethernet3' }];
    t.rev++;
    expect(dhcpRenew(t, dev(t, 'PC1').id).ok).toBe(true);
    expect(ping(t, dev(t, 'PC1').id, '8.8.8.8').ok).toBe(true);
    // the port of the cable line belongs to nobody else
    expect(dhcpRenew(t, dev(t, 'PC9').id).ok).toBe(false);
  });
  it('a PC dials in with a modem', () => {
    const t = build({ devices: [at('R1', 'router'), at('C1', 'cloud'), at('PC1', 'pc')] });
    const [r, pc, c] = [dev(t, 'R1'), dev(t, 'PC1'), dev(t, 'C1')];
    r.hw!.off = true;
    expect(insertModule(t, r, '0/0', 'WIC-1AM')).toBeNull();
    r.hw!.off = false;
    pc.interfaces.push(mkIface(t, 'Modem0', 'modem', 56));
    for (const [a, ai, b, bi] of [[r, 'Modem0/0/0', c, 'Modem0'], [pc, 'Modem0', c, 'Modem1']] as const) {
      expect(validateConnection(t, a.id, ai, b.id, bi, 'copper-straight')).toContain('phone');
      expect(validateConnection(t, a.id, ai, b.id, bi, 'phone')).toBeNull();
      t.links.push(makeLink(ai, a.id, ai, b.id, bi, 'phone', t));
    }
    cloudOf(c).phones = { Modem0: '100' };
    expect(applyConfig(t, r.id, 'username pc password p1\ninterface Modem0/0/0\n ip address 10.9.0.1 255.255.255.0\n encapsulation ppp\n ppp authentication pap\n peer default ip address 10.9.0.2\n no shutdown')).toEqual([]);
    const why = () => getState(t).wan.get(`${pc.id}|Modem0`)!.why;
    pc.host!.dial = { on: true, number: '999', user: 'pc', pw: 'p1' };
    t.rev++;
    expect(why()).toContain('not in service');
    pc.host!.dial.number = '100';
    t.rev++;
    expect(why()).toBeUndefined();
    const p = ping(t, pc.id, '10.9.0.1');
    expect(p.ok, p.reason).toBe(true);
    pc.host!.dial.pw = 'x';
    t.rev++;
    expect(why()).toContain('refuses');
  });
  it('phone and router over a cell tower', () => {
    const t = build({ devices: [at('T1', 'celltower'), at('ISP', 'internet'), at('M1', 'smartphone'), at('R1', 'router')], links: [['T1', 'Internet', 'ISP', 'Ethernet0']] });
    expect(dhcpRenew(t, dev(t, 'T1').id, 'Internet').ok).toBe(true);
    const m = dev(t, 'M1');
    setMobileData(t, m, true);
    expect(dhcpRenew(t, m.id).ok).toBe(true);
    expect(ping(t, m.id, '8.8.8.8').ok).toBe(true);
    const r = dev(t, 'R1');
    r.hw!.off = true;
    expect(insertModule(t, r, '0/0', 'HWIC-4G-LTE')).toBeNull();
    r.hw!.off = false;
    expect(applyConfig(t, r.id, 'interface cellular 0/0/0\n ip address negotiated\n no shutdown')).toEqual([]);
    expect(dhcpRenew(t, r.id, 'Cellular0/0/0').ok).toBe(true);
    expect(ping(t, r.id, '8.8.8.8').ok).toBe(true);
    dev(t, 'T1').radio = { range: 10 };
    m.x = 900;
    t.rev++;
    expect(ping(t, m.id, '8.8.8.8').ok).toBe(false);
  });
});

describe('router cards', () => {
  it('HWIC-4ESW: VLANs and a gateway in the router', () => {
    const t = build({ devices: [at('R1', 'router'), at('PC1', 'pc'), at('PC2', 'pc'), at('PC3', 'pc')], hosts: { PC1: { ip: '10.1.0.2', mask: '255.255.255.0', gw: '10.1.0.1' }, PC2: { ip: '10.1.0.3', mask: '255.255.255.0', gw: '10.1.0.1' }, PC3: { ip: '10.2.0.2', mask: '255.255.255.0', gw: '10.2.0.1' } } });
    const r = dev(t, 'R1');
    r.hw!.off = true;
    expect(insertModule(t, r, '0/0', 'HWIC-4ESW')).toBeNull();
    r.hw!.off = false;
    ['PC1', 'PC2', 'PC3'].forEach((n, k) => t.links.push(makeLink(`L${k}`, dev(t, n).id, 'FastEthernet0', r.id, `FastEthernet0/0/${k}`, 'copper-straight', t)));
    expect(applyConfig(t, r.id, 'vlan 10\nvlan 20\ninterface range f0/0/0 - 1\n switchport mode access\n switchport access vlan 10\n no shutdown\ninterface f0/0/2\n switchport mode access\n switchport access vlan 20\n no shutdown\ninterface vlan 10\n ip address 10.1.0.1 255.255.255.0\n no shutdown\ninterface vlan 20\n ip address 10.2.0.1 255.255.255.0\n no shutdown')).toEqual([]);
    expect(ping(t, dev(t, 'PC1').id, '10.1.0.3').ok).toBe(true);
    const p = ping(t, dev(t, 'PC1').id, '10.2.0.2');
    expect(p.ok, p.reason).toBe(true);
    expect(cli(t, 'R1', ['show vlan brief'])).toContain('Fa0/0/2');
  });
  it('HWIC-8A: consoles over a terminal server', () => {
    const t = build({ devices: [at('TS', 'router'), at('SW1', 'switch'), at('PC1', 'pc')], links: [['PC1', 'fa0', 'TS', 'g0/0']], config: { TS: 'interface g0/0\n ip address 10.0.0.1 255.255.255.0\n no shutdown' }, hosts: { PC1: { ip: '10.0.0.2', mask: '255.255.255.0', gw: '10.0.0.1' } } });
    const [ts, sw] = [dev(t, 'TS'), dev(t, 'SW1')];
    ts.hw!.off = true;
    expect(insertModule(t, ts, '0/0', 'HWIC-8A')).toBeNull();
    ts.hw!.off = false;
    expect(validateConnection(t, sw.id, 'Console', ts.id, 'Async0/0/0', 'octal')).toBeNull();
    t.links.push(makeLink('o', sw.id, 'Console', ts.id, 'Async0/0/0', 'octal', t));
    t.rev++;
    const s = new Session(t, dev(t, 'PC1').id);
    expect(s.input('telnet 10.0.0.1 2003').text).toContain('SW1 con0');
    s.input('');
    s.input('enable');
    expect(s.input('show version').text).toMatch(/2960/);
    expect(s.prompt()).toBe('SW1#');
    expect(appRequest(t, dev(t, 'PC1').id, '10.0.0.1', 'tcp', 2050, 'x').ok).toBe(false);
    expect(cli(t, 'TS', ['show line'])).toContain('SW1');
  });
});
