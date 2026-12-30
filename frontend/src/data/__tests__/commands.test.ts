import { it, expect } from 'vitest';
import { COMMAND_REF } from '../commands';
import { Session } from '../../engine/cli/session';
import { emptyTopology, createDevice } from '../../engine/devices';

const ERR = /^% ?(Invalid|Incomplete|Ambiguous|Unknown|Unrecognized)/;
const switchCats = ['Switching', 'STP & EtherChannel'];
const switchCmds = /switchport|cable-diagnostics|counters errors|port-security|dhcp snooping|arp inspection|show interfaces status|spanning|channel|^vtp|monitor session|arp access-list|^permit ip mac|mac address-table|dtp|vlan database|vlan id|ip source binding|port-channel|errdisable|remote-span/;

it('every reference example runs in PacketShala', () => {
  const bad: string[] = [];
  for (const r of COMMAND_REF) {
    const sw = switchCats.includes(r.category) || switchCmds.test(r.cmd) || /switchport/.test(r.purpose + r.syntax);
    const l3 = /ip routing|no switchport|trunk encapsulation|power inline/.test(r.cmd);
    const asa = r.category === 'ASA firewall';
    const type = asa ? 'firewall' : l3 ? 'l3switch' : sw ? 'switch' : 'router';
    const topo = emptyTopology();
    const d = createDevice(topo, type, asa ? { model: 'ASA5506-X' } : {});
    topo.devices[d.id] = d;
    const s = new Session(topo, d.id);
    const pre: Record<string, string[]> = {
      user: [],
      priv: ['enable'],
      config: ['enable', 'configure terminal'],
      if: ['enable', 'configure terminal', type === 'router' ? 'interface g0/0' : type === 'switch' ? 'interface fa0/1' : 'interface g1/0/1'],
      line: ['enable', 'configure terminal', 'line vty 0 4'],
      router: ['enable', 'configure terminal', 'router ospf 1'],
      vlan: ['enable', 'configure terminal', 'vlan 10'],
      dhcp: ['enable', 'configure terminal', 'ip dhcp pool T'],
      acl: ['enable', 'configure terminal', 'ip access-list extended T'],
      router6: ['enable', 'configure terminal', 'ipv6 unicast-routing', 'ipv6 router ospf 1'],
      eigrp: ['enable', 'configure terminal', 'router eigrp 1'],
      rip: ['enable', 'configure terminal', 'router rip'],
      radius: ['enable', 'configure terminal', 'radius server T'],
      tacacs: ['enable', 'configure terminal', 'tacacs server T'],
      aaagroup: ['enable', 'configure terminal', 'aaa new-model', 'aaa group server radius T'],
      raguard: ['enable', 'configure terminal', 'ipv6 nd raguard policy T'],
      bgp: ['enable', 'configure terminal', 'interface lo0', 'router bgp 65001'],
      routemap: ['enable', 'configure terminal', 'route-map T permit 10'],
      tunnel: ['enable', 'configure terminal', 'interface tunnel0'],
      isakmp: ['enable', 'configure terminal', 'crypto isakmp policy 10'],
      cryptomap: ['enable', 'configure terminal', 'crypto map CMAP 10 ipsec-isakmp'],
      acl6: ['enable', 'configure terminal', 'ipv6 access-list T'],
      dhcp6: ['enable', 'configure terminal', 'ipv6 dhcp pool T'],
      telephony: ['enable', 'configure terminal', 'telephony-service'],
      ephonedn: ['enable', 'configure terminal', 'telephony-service', 'max-dn 5', 'ephone-dn 1'],
      ephone: ['enable', 'configure terminal', 'telephony-service', 'max-dn 5', 'max-ephones 5', 'ephone-dn 1', 'number 101', 'ephone 1'],
      dialpeer: ['enable', 'configure terminal', 'dial-peer voice 2 voip'],
      view: ['enable', 'configure terminal', 'aaa new-model', 'parser view T'],
      archive: ['enable', 'configure terminal', 'archive'],
      arpacl: ['enable', 'configure terminal', 'arp access-list T'],
      rip6: ['enable', 'configure terminal', 'ipv6 unicast-routing', 'ipv6 router rip T'],
      eigrp6: ['enable', 'configure terminal', 'ipv6 unicast-routing', 'ipv6 router eigrp 1'],
      keychain: ['enable', 'configure terminal', 'key chain T'],
      keyid: ['enable', 'configure terminal', 'key chain T', 'key 1'],
      sla: ['enable', 'configure terminal', 'ip sla 1'],
      track: ['enable', 'configure terminal', 'track 1 list boolean and'],
      timerange: ['enable', 'configure terminal', 'time-range T'],
      vrf: ['enable', 'configure terminal', 'ip vrf T'],
      mst: ['enable', 'configure terminal', 'spanning-tree mst configuration'],
      cmap: ['enable', 'configure terminal', 'class-map match-any T'],
      pmap: ['enable', 'configure terminal', 'policy-map T'],
      pclass: ['enable', 'configure terminal', 'class-map T', 'match any', 'exit', 'policy-map T', 'class T'],
    };
    if (r.cmd === 'clock rate' || r.cmd === 'encapsulation ppp') pre.if = ['enable', 'configure terminal', 'interface s0/1/0'];
    if (r.cmd === 'ppp authentication') pre.if = ['enable', 'configure terminal', 'interface s0/1/0', 'encapsulation ppp'];
    if (r.cmd === 'ip dhcp snooping trust' || r.cmd === 'encapsulation dot1Q') pre.if = ['enable', 'configure terminal', type === 'router' ? 'interface g0/0.10' : 'interface fa0/1'];
    for (const line of [...pre[r.modeKey], ...r.example.split('\n')]) {
      const o = s.input(line);
      let g = 0;
      while (s.pending.length && g++ < 5) s.input('');
      if (o.text && o.text.split('\n').some((l) => ERR.test(l.trim()))) bad.push(`${r.cmd} [${type}/${r.modeKey}] "${line}" -> ${o.text.split('\n')[0]}`);
    }
  }
  expect(bad).toEqual([]);
});
