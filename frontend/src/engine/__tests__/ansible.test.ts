import { describe, expect, it } from 'vitest';
import { buildScenario } from '../scenario';
import { makeInventory, matchHosts, parseInventory, parseYaml, PLAYBOOKS, runAdhoc, runPlaybook } from '../ansible';
import { runningConfig } from '../cli/runconfig';
import { Session } from '../cli/session';

const ssh = (name: string, ip: string, port: string, extra = '') =>
  `hostname ${name}\ninterface ${port}\n ip address ${ip} 255.255.255.0\n no shutdown\nexit\nip domain-name lab.local\ncrypto key generate rsa general-keys modulus 1024\nusername admin secret Admin123\nenable secret class\nline vty 0 4\n login local\n transport input ssh\n${extra}`;
const net = () =>
  buildScenario(
    {
      devices: (['R1', 'R2', 'SW1', 'PC1'] as const).map((id) => ({ id, type: id === 'SW1' ? 'switch' : id === 'PC1' ? 'pc' : 'router', x: 0, y: 0 })),
      links: [['R1', 'g0/0', 'SW1', 'g0/1'], ['R2', 'g0/0', 'SW1', 'g0/2'], ['PC1', 'fa0', 'SW1', 'fa0/1']],
      config: { R1: ssh('R1', '192.168.1.1', 'g0/0'), R2: ssh('R2', '192.168.1.2', 'g0/0'), SW1: ssh('SW1', '192.168.1.3', 'vlan 1') },
      hosts: { PC1: { ip: '192.168.1.10', os: 'linux' } },
    },
    { strict: true },
  ).topo;
const recap = (t: string, h: string) => new RegExp(`^${h} +: ok=(\\d+) +changed=(\\d+) +unreachable=(\\d+) +failed=(\\d+) +skipped=(\\d+)`, 'm').exec(t)?.slice(1, 6).join(' ');

describe('YAML and inventory', () => {
  it('reads playbook style YAML', () => {
    expect(
      parseYaml(`---
# a comment
- name: "Play: one"   # why
  hosts: all
  gather_facts: no
  vars:
    vlans:
    - { vlan_id: 10, name: SALES }
    - vlan_id: 20
      name: 'HR'
  tasks:
    - name: Text block
      cisco.ios.ios_config:
        src: |
          interface g0/0
           description A # not a comment? yes it is
          end
      loop: [1, two, "{{ x }}"]
    - debug:
        msg: ntp server 1.1.1.1
`),
    ).toEqual([
      {
        name: 'Play: one',
        hosts: 'all',
        gather_facts: false,
        vars: { vlans: [{ vlan_id: 10, name: 'SALES' }, { vlan_id: 20, name: 'HR' }] },
        tasks: [
          { name: 'Text block', 'cisco.ios.ios_config': { src: 'interface g0/0\n description A # not a comment? yes it is\nend\n' }, loop: [1, 'two', '{{ x }}'] },
          { debug: { msg: 'ntp server 1.1.1.1' } },
        ],
      },
    ]);
  });
  it('reports the line of a mistake', () => {
    const e = (t: string) => {
      try {
        parseYaml(t);
        return '';
      } catch (x) {
        return `${(x as { line: number }).line}: ${(x as Error).message}`;
      }
    };
    expect(e('- hosts: all\n\ttasks:')).toMatch(/^2: .*tabs/);
    expect(e('- hosts: all\n  name:x\n')).toMatch(/^2: .*space after the colon/);
    expect(e('- hosts: all\n    tasks: 1\n')).toMatch(/^2: .*indentation/);
    expect(e('- msg: {{ x }}\n')).toMatch(/^1: .*needs quotes/);
  });
  it('inventory groups, children and variables', () => {
    const inv = parseInventory('[routers]\nR1 ansible_host=10.0.0.1 ntp=1.1.1.1\nR2 ansible_host=10.0.0.2\n[switches]\nSW1\n[site:children]\nrouters\nswitches\n[routers:vars]\nntp=9.9.9.9\n[all:vars]\nansible_user=admin\nntp=8.8.8.8');
    expect(matchHosts(inv, 'site')).toEqual(['R1', 'R2', 'SW1']);
    expect(matchHosts(inv, 'R1,switches')).toEqual(['R1', 'SW1']);
    expect([inv.hosts.R1.ntp, inv.hosts.R2.ntp, inv.hosts.SW1.ntp, inv.hosts.SW1.ansible_user]).toEqual(['1.1.1.1', '9.9.9.9', '8.8.8.8', 'admin']);
  });
});

describe('running a playbook over SSH', () => {
  it('changes devices once: the second run is ok everywhere (idempotent)', () => {
    const t = net();
    const inv = makeInventory(t, 'PC1');
    const book = PLAYBOOKS.find((p) => p.id === 'config')!.text;
    const dry = runPlaybook(t, 'PC1', inv, book, { check: true });
    expect(recap(dry.text, 'R1')).toBe('2 1 0 0 0');
    expect(runningConfig(t.devices.R1)).not.toMatch(/ntp server/);
    const one = runPlaybook(t, 'PC1', inv, book);
    expect(one.text).toMatch(/^PLAY \[Same settings on all devices\] \*+\n\nTASK \[Time server and log server\] \*+\nchanged: \[R1\]\nchanged: \[R2\]\nchanged: \[SW1\]/);
    expect(one.ok).toBe(true);
    for (const d of ['R1', 'R2', 'SW1']) expect(runningConfig(t.devices[d])).toMatch(/logging host 192\.168\.1\.20[\s\S]*ntp server 192\.168\.1\.20|ntp server 192\.168\.1\.20[\s\S]*logging host/);
    expect(t.devices.R1.startup).toBeTruthy();
    const two = runPlaybook(t, 'PC1', inv, book);
    expect(['R1', 'R2', 'SW1'].map((h) => recap(two.text, h))).toEqual(['2 0 0 0 0', '2 0 0 0 0', '2 0 0 0 0']);
  });
  it('VLAN loop, facts, variables and conditions', () => {
    const t = net();
    const inv = makeInventory(t, 'PC1');
    const r = runPlaybook(t, 'PC1', inv, PLAYBOOKS.find((p) => p.id === 'vlans')!.text);
    expect(r.text).toMatch(/changed: \[SW1\] => \(item=\{"vlan_id":10,"name":"SALES"\}\)/);
    expect(t.devices.SW1.ios!.vlans[30].name).toBe('GUEST');
    const f = runPlaybook(t, 'PC1', inv, PLAYBOOKS.find((p) => p.id === 'iface')!.text.replace('gather_facts: no', "").replace('      cisco.ios.ios_config', "      when: ansible_net_hostname == 'R2'\n      cisco.ios.ios_config"));
    expect(f.text).toMatch(/TASK \[Gathering Facts\] \*+\nok: \[R1\]\nok: \[R2\][\s\S]*skipping: \[R1\]\nchanged: \[R2\]/);
    expect(runningConfig(t.devices.R2)).toMatch(/interface GigabitEthernet0\/0\n description LAN of R2/);
    expect(runningConfig(t.devices.R1)).not.toMatch(/description LAN/);
  });
  it('fails the way SSH and IOS fail', () => {
    const t = net();
    const inv = makeInventory(t, 'PC1');
    const show = PLAYBOOKS[0].text;
    expect(recap(runPlaybook(t, 'PC1', inv.replace('Admin123', 'nope'), show).text, 'R1')).toBe('0 0 1 0 0');
    const gone = runPlaybook(t, 'PC1', inv.replace('192.168.1.2', '192.168.1.99'), show).text;
    expect(gone).toMatch(/fatal: \[R2\]: UNREACHABLE! => \{"changed": false, "msg": "ssh connection failed/);
    expect(recap(gone, 'R1')).toBe('2 0 0 0 0');
    const book = "- hosts: R1\n  gather_facts: no\n  tasks:\n    - cisco.ios.ios_config:\n        lines: [ip adress 1.1.1.1]\n";
    expect(runPlaybook(t, 'PC1', inv, book).text).toMatch(/fatal: \[R1\]: FAILED! => .*Invalid input/);
    expect(runPlaybook(t, 'PC1', inv.replace('ansible_become=yes', ''), PLAYBOOKS[1].text).text).toMatch(/needs privileged mode/);
    expect(runPlaybook(t, 'PC1', inv, '- hosts: all\n  tasks:\n    - ios_foo: {}\n').text).toMatch(/couldn't resolve module\/action 'ios_foo'/);
  });
  it('works in the shell of the Linux PC', () => {
    const t = net();
    const s = new Session(t, 'PC1');
    expect(s.input('ansible-playbook -i hosts.ini site.yml').text).toMatch(/Unable to parse hosts\.ini/);
    t.devices.PC1.flash = [{ name: 'hosts.ini', content: makeInventory(t, 'PC1') }, { name: 'site.yml', content: PLAYBOOKS[0].text }];
    expect(s.input('ansible-playbook -i hosts.ini site.yml').text).toMatch(/GigabitEthernet0\/0 +192\.168\.1\.1[\s\S]*PLAY RECAP/);
    expect(s.input('ansible routers -i hosts.ini -m cisco.ios.ios_command -a "commands=\'show ip route\'"').text).toMatch(/R1 \| SUCCESS => \nCodes:[\s\S]*R2 \| SUCCESS/);
    expect(runAdhoc(t, 'PC1', makeInventory(t, 'PC1'), 'all', 'ios_ping', 'dest=192.168.1.10')).toMatch(/SW1 \| SUCCESS/);
  });
});
