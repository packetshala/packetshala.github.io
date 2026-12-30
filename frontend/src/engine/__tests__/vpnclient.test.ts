import { describe, expect, it } from 'vitest';
import { applyConfig, buildScenario, type ScenarioSpec } from '../scenario';
import { appRequest, ping } from '../sim';
import { dhcpRenew } from '../services';
import { runningConfig } from '../cli/runconfig';
import { vpnConnect, vpnDrop } from '../vpnclient';
import type { Device } from '../types';

const at = (id: string, type: Device['type']) => ({ id, type, x: 0, y: 0 });
const M = '255.255.255.0';
const VPN = `aaa new-model
aaa authentication login VPNUSERS local
aaa authorization network VPNGROUP local
username asha password pw1
ip local pool VPOOL 10.99.0.10 10.99.0.12
crypto isakmp policy 10
 encryption aes
 authentication pre-share
 group 2
crypto isakmp client configuration group STAFF
 key g1
 pool VPOOL
crypto ipsec transform-set TS esp-aes esp-sha-hmac
crypto dynamic-map DYN 10
 set transform-set TS
 reverse-route
crypto map M client authentication list VPNUSERS
crypto map M isakmp authorization list VPNGROUP
crypto map M client configuration address respond
crypto map M 10 ipsec-isakmp dynamic DYN
interface g0/0
 crypto map M`;
function net(extra = VPN) {
  const { topo: t, errors } = buildScenario({
    devices: [at('HQ', 'router'), at('SRV', 'server'), at('NET', 'internet'), at('HOME', 'wrouter'), at('PC', 'laptop')],
    links: [['HQ', 'g0/0', 'NET', 'Ethernet0', 'copper-cross'], ['HQ', 'g0/1', 'SRV', 'fa0', 'copper-cross'], ['HOME', 'Internet', 'NET', 'Ethernet1', 'copper-cross'], ['PC', 'fa0', 'HOME', 'Ethernet1']],
    config: { HQ: `interface g0/0\n ip address 203.0.113.2 255.255.255.252\n no shutdown\ninterface g0/1\n ip address 10.1.0.1 ${M}\n no shutdown\nip route 0.0.0.0 0.0.0.0 203.0.113.1\n${extra}` },
    hosts: { SRV: { ip: '10.1.0.5', mask: M, gw: '10.1.0.1' } },
    wrouter: { HOME: { wanIp: '198.51.100.2', wanMask: '255.255.255.252', wanGateway: '198.51.100.1' } },
  } as ScenarioSpec);
  expect(errors).toEqual([]);
  t.devices.PC.host!.dhcp = true;
  expect(dhcpRenew(t, 'PC').ok).toBe(true);
  t.devices.PC.host!.vpn = { on: true, server: '203.0.113.2', group: 'STAFF', key: 'g1', user: 'asha', pw: 'pw1' };
  return t;
}

describe('VPN client', () => {
  it('reaches the office from behind a home router', () => {
    const t = net();
    expect(ping(t, 'PC', '10.1.0.5').ok).toBe(false);
    expect(vpnConnect(t, t.devices.PC)).toBeUndefined();
    expect(t.devices.PC.runtime.vpn!.ip).toBe('10.99.0.10');
    const p = ping(t, 'PC', '10.1.0.5');
    expect(p.ok, p.reason).toBe(true);
    expect(appRequest(t, 'PC', '10.1.0.5', 'tcp', 80, 'HTTP').ok).toBe(true);
    expect(ping(t, 'SRV', '10.99.0.10').ok).toBe(true);
    expect(p.steps.some((s) => s.text.startsWith('VPN client: the packet is encrypted'))).toBe(true);
    // without a split tunnel the Internet goes through the office too, which has no NAT for the clients
    expect(ping(t, 'PC', '8.8.8.8').ok).toBe(false);
    expect(applyConfig(t, 'HQ', 'access-list 120 permit ip 10.1.0.0 0.0.0.255 any\ncrypto isakmp client configuration group STAFF\n acl 120')).toEqual([]);
    vpnConnect(t, t.devices.PC);
    expect(ping(t, 'PC', '8.8.8.8').ok).toBe(true);
    expect(ping(t, 'PC', '10.1.0.5').ok).toBe(true);
    const cfg = runningConfig(t.devices.HQ);
    const t2 = net('');
    expect(applyConfig(t2, 'HQ', cfg.split('\n').filter((l) => !/^(Building|Current|version|!|end)/.test(l)).join('\n').replace(/(interface GigabitEthernet0\/[01]\n)/g, '$1 no shutdown\n'))).toEqual([]);
    expect(runningConfig(t2.devices.HQ)).toBe(cfg);
    vpnDrop(t, t.devices.PC);
    expect(ping(t, 'PC', '10.1.0.5').ok).toBe(false);
  });
  it('tells what is wrong', () => {
    const t = net();
    const v = t.devices.PC.host!.vpn!;
    const tr = (x: Partial<typeof v>) => {
      const old = { ...v };
      Object.assign(v, x);
      const r = vpnConnect(t, t.devices.PC);
      Object.assign(v, old);
      return r;
    };
    expect(tr({ group: 'X' })).toContain('group X');
    expect(tr({ key: 'bad' })).toContain('group password');
    expect(tr({ pw: 'bad' })).toContain('refuses the user');
    expect(tr({ server: '203.0.113.9' })).toContain('does not answer');
    applyConfig(t, 'HQ', 'no ip local pool VPOOL');
    expect(tr({})).toContain('no address pool');
  });
});
