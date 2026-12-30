import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { Session } from '../cli/session';
import { getState } from '../compute';
import { appRequest, ping } from '../sim';
import { dot1xTick } from '../security';
import { runningConfig } from '../cli/runconfig';
import type { Device, Topology } from '../types';

const dev = (t: Topology, n: string): Device => Object.values(t.devices).find((d) => d.name === n)!;
const cli = (t: Topology, n: string, lines: string[]) => {
  const s = new Session(t, dev(t, n).id);
  s.mode = 'priv';
  return lines.map((l) => s.input(l).text).join('\n');
};
const at = (id: string, type: Device['type']) => ({ id, type, x: 0, y: 0 });
const M = '255.255.255.0';
/** PC1 (inside) - R1 - SRV (outside) */
function net(config = '') {
  const { topo, errors } = buildScenario({
    devices: [at('PC1', 'pc'), at('R1', 'router'), at('SRV', 'server')],
    links: [['PC1', 'fa0', 'R1', 'g0/0'], ['SRV', 'fa0', 'R1', 'g0/1']],
    config: { R1: `interface g0/0\n ip address 10.0.0.1 ${M}\n no shutdown\ninterface g0/1\n ip address 20.0.0.1 ${M}\n no shutdown\n${config}` },
    hosts: { PC1: { ip: '10.0.0.2', mask: M, gw: '10.0.0.1' }, SRV: { ip: '20.0.0.2', mask: M, gw: '20.0.0.1' } },
  } as ScenarioSpec);
  expect(errors).toEqual([]);
  return topo;
}
const web = (t: Topology, a: string, b: string) => appRequest(t, dev(t, a).id, b, 'tcp', 80, 'HTTP');
const again = (t: Topology, n: string) => {
  const cfg = runningConfig(dev(t, n));
  const t2 = net();
  const body = cfg.split('\n').filter((l) => !/^(Building|Current|version|!|end)/.test(l)).join('\n').replace(/(interface GigabitEthernet0\/[01]\n)/g, '$1 no shutdown\n');
  expect(applyConfig(t2, dev(t2, n).id, body)).toEqual([]);
  expect(runningConfig(dev(t2, n))).toBe(cfg);
};

describe('zone-based firewall', () => {
  const ZPF = `exit\nzone security IN\nzone security OUT\nclass-map type inspect match-any WEB\n match protocol http\n match protocol icmp\npolicy-map type inspect P\n class type inspect WEB\n  inspect\n class class-default\n  drop log\nzone-pair security IN-OUT source IN destination OUT\n service-policy type inspect P\ninterface g0/0\n zone-member security IN\ninterface g0/1\n zone-member security OUT`;
  it('lets inspected connections out and their answers back, nothing else', () => {
    const t = net(ZPF);
    expect(ping(t, dev(t, 'PC1').id, '20.0.0.2').ok).toBe(true);
    expect(web(t, 'PC1', '20.0.0.2').ok).toBe(true);
    const r = ping(t, dev(t, 'SRV').id, '10.0.0.2');
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('no zone pair');
    const dns = appRequest(t, dev(t, 'PC1').id, '20.0.0.2', 'tcp', 443, 'HTTPS');
    expect(dns.reason).toContain('class-default');
    // the router itself still answers
    expect(ping(t, dev(t, 'SRV').id, '20.0.0.1').ok).toBe(true);
    expect(cli(t, 'R1', ['show policy-map type inspect zone-pair'])).toMatch(/Class-map: WEB\n\s+Inspect\n\s+[1-9]/);
    expect(cli(t, 'R1', ['show zone security'])).toContain('GigabitEthernet0/0');
    again(t, 'R1');
  });
  it('"pass" does not let the answer back, and an interface without a zone is cut off', () => {
    const t = net(ZPF.replace('  inspect\n', '  pass\n'));
    expect(ping(t, dev(t, 'PC1').id, '20.0.0.2').ok).toBe(false);
    const t2 = net(ZPF.replace(' zone-member security OUT', ' description none'));
    expect(ping(t2, dev(t2, 'PC1').id, '20.0.0.2').reason).toContain('in no zone');
  });
  it('protects the router with the zone self', () => {
    const t = net(`${ZPF}\nclass-map type inspect match-any NONE\n match protocol ssh\npolicy-map type inspect SELF\n class type inspect NONE\n  inspect\nzone-pair security OUT-SELF source OUT destination self\n service-policy type inspect SELF`);
    expect(ping(t, dev(t, 'SRV').id, '20.0.0.1').reason).toContain('OUT-SELF');
    expect(ping(t, dev(t, 'PC1').id, '10.0.0.1').ok).toBe(true);
  });
});

it('CBAC opens the outside ACL for answers', () => {
  const acl = 'ip access-list extended BLOCK\n deny ip any any\ninterface g0/1\n ip access-group BLOCK in';
  const t = net(acl);
  expect(web(t, 'PC1', '20.0.0.2').ok).toBe(false);
  expect(applyConfig(t, dev(t, 'R1').id, 'ip inspect name FW tcp\nip inspect name FW icmp\ninterface g0/1\n ip inspect FW out')).toEqual([]);
  expect(web(t, 'PC1', '20.0.0.2').ok).toBe(true);
  expect(ping(t, dev(t, 'PC1').id, '20.0.0.2').ok).toBe(true);
  expect(ping(t, dev(t, 'SRV').id, '10.0.0.2').ok).toBe(false);
  again(t, 'R1');
});

it('IPS: signature 2004 finds and stops pings', () => {
  const t = net('ip ips config location flash:ipsdir\nip ips name IOSIPS\nip ips notify log\nip ips signature-category\n category all\n  retired true\n  exit\n category ios_ips basic\n  retired false\n  exit\n exit\ninterface g0/1\n ip ips IOSIPS in');
  expect(ping(t, dev(t, 'SRV').id, '10.0.0.2').ok).toBe(true);
  expect(applyConfig(t, dev(t, 'R1').id, 'ip ips signature-definition\n signature 2004 0\n  status\n   retired false\n   enabled true\n   exit\n  engine\n   event-action produce-alert\n   event-action deny-packet-inline\n   exit\n  exit\n exit')).toEqual([]);
  const p = ping(t, dev(t, 'SRV').id, '10.0.0.2');
  expect(p.reason).toContain('2004');
  expect(dev(t, 'R1').runtime.log.join('\n')).toContain('%IPS-4-SIGNATURE: Sig:2004');
  expect(ping(t, dev(t, 'PC1').id, '20.0.0.2').ok).toBe(true);
  expect(cli(t, 'R1', ['show ip ips all'])).toContain('Total Active Signatures: 1');
  again(t, 'R1');
});

describe('switch ports', () => {
  function lan(sw: string) {
    const { topo, errors } = buildScenario({
      devices: [at('PC1', 'pc'), at('PC2', 'pc'), at('SW1', 'switch'), at('RAD', 'server')],
      links: [['PC1', 'fa0', 'SW1', 'f0/1'], ['PC2', 'fa0', 'SW1', 'f0/2'], ['RAD', 'fa0', 'SW1', 'f0/3']],
      config: { SW1: `interface vlan 1\n ip address 10.0.0.250 ${M}\n no shutdown\n${sw}` },
      hosts: { PC1: { ip: '10.0.0.1', mask: M }, PC2: { ip: '10.0.0.2', mask: M }, RAD: { ip: '10.0.0.100', mask: M } },
    } as ScenarioSpec);
    expect(errors).toEqual([]);
    dev(topo, 'RAD').services!.aaa = { enabled: true, clients: [{ name: 'SW1', ip: '10.0.0.250', key: 'k', type: 'radius' }], users: [{ name: 'asha', password: 'p' }] };
    return topo;
  }
  it('port ACL', () => {
    const t = lan('ip access-list extended NOWEB\n deny tcp any host 10.0.0.100 eq 80\n permit ip any any\ninterface f0/1\n ip access-group NOWEB in');
    expect(web(t, 'PC1', '10.0.0.100').reason).toContain('port ACL NOWEB');
    expect(web(t, 'PC2', '10.0.0.100').ok).toBe(true);
    expect(ping(t, dev(t, 'PC1').id, '10.0.0.100').ok).toBe(true);
  });
  it('802.1X: login with RADIUS, wrong password, guest VLAN', () => {
    const t = lan('vlan 50\naaa new-model\nradius server R\n address ipv4 10.0.0.100 auth-port 1812 acct-port 1813\n key k\naaa authentication dot1x default group radius\ndot1x system-auth-control\ninterface f0/1\n switchport mode access\n authentication port-control auto\n dot1x pae authenticator');
    const pc = dev(t, 'PC1');
    const tick = () => dot1xTick(t, getState(t));
    const go = () => ping(t, pc.id, '10.0.0.2');
    tick();
    expect(go().ok).toBe(false);
    expect(cli(t, 'SW1', ['show dot1x interface f0/1'])).toContain('UNAUTHORIZED');
    pc.host!.dot1x = { on: true, user: 'asha', pw: 'x' };
    t.rev++;
    tick();
    expect(cli(t, 'SW1', ['show dot1x interface f0/1'])).toContain('refuses "asha"');
    pc.host!.dot1x.pw = 'p';
    t.rev++;
    tick();
    expect(go().ok, go().reason).toBe(true);
    expect(cli(t, 'SW1', ['show authentication sessions'])).toContain('Authz Success');
    pc.host!.dot1x.on = false;
    expect(applyConfig(t, dev(t, 'SW1').id, 'interface f0/1\n authentication event no-response action authorize vlan 50')).toEqual([]);
    tick();
    expect(getState(t).oper.get(`${dev(t, 'SW1').id}|FastEthernet0/1`)!.access).toBe(50);
    expect(go().ok).toBe(false);
  });
  it('show ip ips works on a router without IPS', () => {
    const o = cli(net(), 'R1', ['show ip ips signatures', 'show ip ips all']);
    expect(o).toContain('2004:0');
    expect(o).not.toContain('Internal simulator error');
  });
});
