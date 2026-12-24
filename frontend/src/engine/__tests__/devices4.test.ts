// hub, IP phone, smartphone / tablet, e-mail (2.3.0)
import { describe, expect, it } from 'vitest';
import type { ScenarioSpec } from '../scenario';
import { applyConfig, buildScenario } from '../scenario';
import { getState } from '../compute';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import { ping } from '../sim';
import { runChecks } from '../checks';
import { answerCall, bootPhones, dial, endCall, matchPattern, phoneRegs, placeCall, voiceIf } from '../telephony';
import { fetchMail, sendMail } from '../mail';
import { autoConnection, cableProblem } from '../cables';
import { createDevice, emptyTopology } from '../devices';

const build = (s: ScenarioSpec) => buildScenario(s, { strict: true }).topo;
const cli = (t: ReturnType<typeof build>, id: string) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return (l: string) => s.input(l).text;
};
const at = (id: string, type: ScenarioSpec['devices'][number]['type'], x = 0, y = 0) => ({ id, type, x, y });

describe('telnet to a port, "no" with the old value', () => {
  const net = () =>
    build({
      devices: [at('R1', 'router'), at('PC1', 'pc'), at('S1', 'server'), at('SW1', 'switch')],
      links: [
        ['R1', 'Gi0/0', 'SW1', 'Gi0/1'],
        ['PC1', 'Fa0', 'SW1', 'Fa0/1'],
        ['S1', 'Fa0', 'SW1', 'Fa0/2'],
      ],
      config: { R1: 'interface g0/0\nip address 10.0.0.1 255.255.255.0\nno shutdown' },
      hosts: { PC1: { ip: '10.0.0.5' }, S1: { ip: '10.0.0.9' } },
      servers: { S1: { mail: { enabled: true, domain: 'a.com', users: [], boxes: {} } } },
    });
  it('tests one TCP port', () => {
    const t = net();
    expect(cli(t, 'PC1')('telnet 10.0.0.9 25')).toMatch(/220 S1 SMTP server ready/);
    expect(cli(t, 'PC1')('telnet 10.0.0.9 21')).toMatch(/on port 21: Connect failed/);
    expect(cli(t, 'PC1')('telnet 10.0.0.9 99999')).toMatch(/Usage/);
    expect(cli(t, 'R1')('telnet 10.0.0.9 25')).toMatch(/Trying 10\.0\.0\.9, 25 \.\.\. Open/);
    expect(cli(t, 'R1')('telnet 10.0.0.9 5060')).toMatch(/refused/);
    expect(cli(t, 'R1')('telnet 10.0.0.77 80')).toMatch(/timed out/);
    t.devices.PC1.host!.os = 'linux';
    expect(cli(t, 'PC1')('telnet 10.0.0.9 110')).toMatch(/Connected to 10\.0\.0\.9\.\n\+OK/);
  });
  it('takes the old value after "no"', () => {
    const t = net();
    expect(applyConfig(t, 'SW1', 'interface fa0/1\nswitchport voice vlan 20\nno switchport voice vlan 20')).toEqual([]);
    expect(applyConfig(t, 'R1', 'ip dhcp pool V\noption 150 ip 10.0.0.1\nno option 150 ip 10.0.0.1\nexit\ntelephony-service\nmax-dn 5\nmax-ephones 5\nip source-address 10.0.0.1 port 2000\nno ip source-address 10.0.0.1 port 2000\nexit\nephone-dn 1\nnumber 101\nno number 101\nexit\ndial-peer voice 2 voip\ndestination-pattern 2..\nno destination-pattern 2..')).toEqual([]);
    expect(runningConfig(t.devices.R1)).not.toMatch(/option 150|source-address|number 101|destination-pattern/);
  });
});

describe('hub', () => {
  const base = (extra: Partial<ScenarioSpec> = {}): ScenarioSpec => ({
    devices: [at('HUB', 'hub'), at('PC1', 'pc'), at('PC2', 'pc'), at('PC3', 'pc'), at('SW1', 'switch')],
    links: [
      ['PC1', 'Fa0', 'HUB', 'Port1'],
      ['PC2', 'Fa0', 'HUB', 'Port2'],
      ['SW1', 'Fa0/1', 'HUB', 'Port3'],
      ['PC3', 'Fa0', 'SW1', 'Fa0/2'],
    ],
    hosts: { PC1: { ip: '10.0.0.1' }, PC2: { ip: '10.0.0.2' }, PC3: { ip: '10.0.0.3' } },
    ...extra,
  });
  it('repeats frames and works with half duplex', () => {
    const t = build(base());
    expect(ping(t, 'PC1', '10.0.0.2').ok).toBe(true);
    const r = ping(t, 'PC1', '10.0.0.3');
    expect(r.ok).toBe(true);
    expect(r.steps.some((s) => s.deviceName === 'HUB' && /ALL other ports \(PC2 can see it too\)/.test(s.text))).toBe(true);
    const phy = getState(t).phy;
    expect(phy.get('SW1|FastEthernet0/1')).toMatchObject({ duplex: 'half', speed: 100 });
    expect(cli(t, 'SW1')('show interfaces fa0/1')).toMatch(/Half-duplex, 100Mb\/s/);
  });
  it('a full duplex port on a hub is a duplex mismatch', () => {
    const t = build(base({ config: { SW1: 'interface fa0/1\nspeed 100\nduplex full' } }));
    expect(getState(t).phy.get('SW1|FastEthernet0/1')?.issue).toBe('duplex');
  });
  it('all devices behind the hub use one switch port: port security sees two MAC addresses', () => {
    const t = build(base({ config: { SW1: 'interface fa0/1\nswitchport mode access\nswitchport port-security\nswitchport port-security maximum 1\nswitchport port-security violation shutdown' } }));
    expect(ping(t, 'PC1', '10.0.0.3').ok).toBe(true);
    expect(ping(t, 'PC2', '10.0.0.3').ok).toBe(false);
    expect(cli(t, 'SW1')('show interfaces status')).toMatch(/err-disabled/);
  });
  it('needs power', () => {
    const t = build(base());
    t.devices.HUB.hw!.off = true;
    t.rev++;
    expect(ping(t, 'PC1', '10.0.0.2').ok).toBe(false);
  });
  it('spanning tree works through a hub: alternate and backup ports', () => {
    const t = build({
      devices: [at('HUB', 'hub'), at('SW1', 'switch'), at('SW2', 'switch'), at('PC1', 'pc'), at('PC2', 'pc')],
      links: [
        ['SW1', 'Fa0/1', 'HUB', 'Port1'],
        ['SW1', 'Fa0/2', 'HUB', 'Port2'],
        ['SW2', 'Fa0/1', 'HUB', 'Port3'],
        ['SW2', 'Fa0/2', 'HUB', 'Port4'],
        ['PC1', 'Fa0', 'SW1', 'Fa0/10'],
        ['PC2', 'Fa0', 'SW2', 'Fa0/10'],
      ],
      config: { SW1: 'spanning-tree vlan 1 priority 4096' },
      hosts: { PC1: { ip: '10.0.0.1' }, PC2: { ip: '10.0.0.2' } },
    });
    const b = getState(t).stp.get(1)!.bridges;
    const role = (d: string, p: string) => {
      const x = getState(t).stp.get(1)!;
      void x;
      return cli(t, d)('show spanning-tree vlan 1').split('\n').find((l) => l.startsWith(p));
    };
    expect(b.get('SW2')?.rootDev).toBe('SW1');
    expect(role('SW1', 'Fa0/1')).toMatch(/Desg FWD/);
    expect(role('SW1', 'Fa0/2')).toMatch(/Back BLK/);
    expect(role('SW2', 'Fa0/1')).toMatch(/Root FWD/);
    expect(role('SW2', 'Fa0/2')).toMatch(/Altn BLK/);
    expect(ping(t, 'PC1', '10.0.0.2').ok).toBe(true);
    // two hubs with two cables are a loop nobody can stop
    expect(getState(t).warnings.some((w) => /Loop between hubs/.test(w))).toBe(false);
  });
  it('BPDU guard and CDP see switches behind the hub', () => {
    const t = build({
      devices: [at('HUB', 'hub'), at('SW1', 'switch'), at('SW2', 'switch'), at('R1', 'router')],
      links: [
        ['SW1', 'Fa0/1', 'HUB', 'Port1'],
        ['SW2', 'Fa0/1', 'HUB', 'Port2'],
        ['R1', 'Gi0/0', 'HUB', 'Port3'],
      ],
      config: { R1: 'interface gi0/0\nno shutdown' },
    });
    const nb = cli(t, 'SW1')('show cdp neighbors');
    expect(nb).toMatch(/SW2/);
    expect(nb).toMatch(/R1/);
    applyConfig(t, 'SW1', 'interface fa0/1\nspanning-tree portfast\nspanning-tree bpduguard enable');
    expect(cli(t, 'SW1')('show interfaces status')).toMatch(/err-disabled/);
  });
  it('two cables between two hubs are reported', () => {
    const t = build({ devices: [at('H1', 'hub'), at('H2', 'hub')], links: [['H1', 'Port1', 'H2', 'Port1', 'copper-cross'], ['H1', 'Port2', 'H2', 'Port2', 'copper-cross']] });
    expect(getState(t).warnings.some((w) => /Loop between hubs/.test(w))).toBe(true);
  });
  it('cables: PC straight, switch crossover (a hub has no Auto-MDIX)', () => {
    const t = build(base());
    t.devices.PC9 = createDevice(t, 'pc', { id: 'PC9' });
    expect(autoConnection(t, 'PC9', 'HUB')).toMatchObject({ cable: 'copper-straight' });
    expect(t.links.map((l) => cableProblem(t, l))).toEqual([null, null, null, null]); // the 2960 end has Auto-MDIX
  });
});

const voice = (over: Partial<ScenarioSpec> = {}, r1 = '', sw1 = ''): ScenarioSpec => ({
  devices: [at('R1', 'router'), at('SW1', 'switch'), at('PH1', 'ipphone'), at('PH2', 'ipphone'), at('PC1', 'pc'), at('PC2', 'pc')],
  links: [
    ['R1', 'Gi0/0', 'SW1', 'Gi0/1'],
    ['PH1', 'Switch', 'SW1', 'Fa0/1'],
    ['PH2', 'Switch', 'SW1', 'Fa0/2'],
    ['PC1', 'Fa0', 'PH1', 'PC'],
    ['PC2', 'Fa0', 'SW1', 'Fa0/3'],
  ],
  config: {
    SW1: `vlan 10\nvlan 150\ninterface range fa0/1-3\nswitchport mode access\nswitchport access vlan 10\nswitchport voice vlan 150\ninterface gi0/1\nswitchport mode trunk\n${sw1}`,
    R1: `interface gi0/0\nno shutdown\ninterface gi0/0.10\nencapsulation dot1q 10\nip address 192.168.10.1 255.255.255.0\ninterface gi0/0.150\nencapsulation dot1q 150\nip address 192.168.150.1 255.255.255.0
ip dhcp pool DATA\nnetwork 192.168.10.0 255.255.255.0\ndefault-router 192.168.10.1
ip dhcp pool VOICE\nnetwork 192.168.150.0 255.255.255.0\ndefault-router 192.168.150.1\noption 150 ip 192.168.150.1
telephony-service\nmax-ephones 5\nmax-dn 5\nip source-address 192.168.150.1 port 2000\nauto assign 1 to 5\nexit
ephone-dn 1\nnumber 1001\nephone-dn 2\nnumber 1002\nname Office\n${r1}`,
  },
  hosts: { PC1: { dhcp: true }, PC2: { dhcp: true } },
  dhcp: ['PC1', 'PC2'],
  ...over,
});

describe('IP phone', () => {
  it('gets its address in the voice VLAN, the PC behind it in the data VLAN', () => {
    const t = build(voice());
    expect(voiceIf(t.devices.PH1).ip).toMatch(/^192\.168\.150\./);
    expect(t.devices.PC1.interfaces[0].ip).toMatch(/^192\.168\.10\./);
    expect(ping(t, 'PC1', t.devices.PC2.interfaces[0].ip!).ok).toBe(true);
    const r = ping(t, 'PC1', voiceIf(t.devices.PH1).ip!); // routed: two VLANs on one cable
    expect(r.ok).toBe(true);
    expect(r.steps.some((s) => s.deviceName === 'PH1' && /PC to the switch/.test(s.text))).toBe(true);
    const nb = cli(t, 'SW1')('show cdp neighbors');
    expect(nb).toMatch(/SEP[0-9A-F]{12}\s+Fas 0\/1\s+\d+\s+H P\s+IP Phone\s+Port 1/);
    expect(cli(t, 'SW1')('show vlan brief')).toMatch(/150\s+VLAN0150\s+active\s+Fa0\/1, Fa0\/2, Fa0\/3/);
    // the PC does not understand tagged frames: it is not in the voice VLAN
    expect(getState(t).voice.get('PH1')).toBe(150);
  });
  it('registers and gets a number; the router writes the ephone into its configuration', () => {
    const t = build(voice());
    const regs = phoneRegs(t);
    expect(regs.get('PH1')).toMatchObject({ registered: true, number: '1001', ephone: 1 });
    expect(regs.get('PH2')).toMatchObject({ registered: true, number: '1002', name: 'Office' });
    const rc = runningConfig(t.devices.R1);
    expect(rc).toMatch(/telephony-service\n max-ephones 5\n max-dn 5\n ip source-address 192\.168\.150\.1 port 2000\n auto assign 1 to 5/);
    expect(rc).toMatch(/ephone 1\n device-security-mode none\n mac-address [0-9A-F.]+\n type 7960\n button 1:1/);
    expect(rc).toMatch(/option 150 ip 192\.168\.150\.1/);
    const r = cli(t, 'R1');
    expect(r('show ephone')).toMatch(/ephone-1\[0\] Mac:[0-9A-F.]+ .*REGISTERED in SCCP/);
    expect(r('show ephone')).toMatch(/button 1: dn 1 number 1001 CH1 IDLE/);
    expect(r('show telephony-service')).toMatch(/registered phones: 2/);
    expect(r('show ephone-dn')).toMatch(/2\s+1002\s+Office\s+up\s+2/);
    // the configuration can be pasted into a new router
    const again = build({ devices: [at('R2', 'router')], links: [], config: { R2: rc.slice(rc.indexOf('telephony-service')).split('\n').filter((l) => !/^(line|end| login)/.test(l)).join('\n') } });
    expect(runningConfig(again.devices.R2)).toContain('button 1:1');
  });
  it('calls: ring, answer, hang up, busy', () => {
    const t = build(voice());
    const c = placeCall(t, 'PH1', '1002');
    expect(c).toMatchObject({ ok: true, audio: undefined });
    expect(t.devices.PH2.runtime.call).toMatchObject({ state: 'ringing', num: '1001', with: 'PH1' });
    expect(cli(t, 'R1')('show ephone')).toMatch(/dn 2 number 1002 CH1 RINGING/);
    answerCall(t, 'PH2');
    expect(t.devices.PH1.runtime.call?.state).toBe('talking');
    endCall(t, 'PH1');
    expect(t.devices.PH2.runtime.call).toBeUndefined();
    expect(dial(t, 'PH1', '1009').reason).toMatch(/no ephone-dn and no dial-peer/);
    expect(c.steps.some((s) => s.app === 'RTP')).toBe(true);
    expect(runChecks(t, [{ kind: 'phone', device: 'PH1', number: '1001' }, { kind: 'call', from: 'PH1', number: '1002' }]).every((x) => x.pass)).toBe(true);
  });
  it('explains what is missing', () => {
    const why = (s: ScenarioSpec) => phoneRegs(build(s)).get('PH1');
    const cfg = voice().config!;
    const no = (re: RegExp, by = '') => voice({ config: { ...cfg, R1: cfg.R1.replace(re, by) } });
    expect(why(no(/option 150 ip 192.168.150.1\n/))?.reason).toMatch(/no address of a call manager/);
    expect(why(no(/ip source-address 192.168.150.1 port 2000\n/))?.reason).toMatch(/does not say at which address/);
    expect(why(no(/max-ephones 5\n/))?.reason).toMatch(/accepts only 0 phones/);
    expect(why(no(/auto assign 1 to 5\n/))).toMatchObject({ registered: true, reason: expect.stringMatching(/does not know which number/) });
    expect(why(no(/telephony-service[\s\S]*exit\n/, 'telephony-service\nmax-dn 5\nno telephony-service\ntelephony-service\nmax-dn 5\nno telephony-service\n').config ? voice({ config: { ...cfg, R1: cfg.R1.slice(0, cfg.R1.indexOf('telephony-service')) } }) : voice())?.reason).toMatch(/does not answer \(TFTP\)/);
    expect(why(voice({ config: { ...cfg, SW1: cfg.SW1.replace('vlan 150\n', '').replace('switchport voice vlan 150', 'switchport voice vlan 151') } }))?.reason).toMatch(/no IP address from DHCP in voice VLAN 151/);
    expect(why(voice({ poe: ['PH1'] }))?.reason).toMatch(/no power/); // the 2960-24TT has no PoE
  });
  it('without CDP and LLDP the phone stays in the access VLAN', () => {
    const t = build(voice({}, '', 'no cdp run'));
    expect(voiceIf(t.devices.PH1).ip).toMatch(/^192\.168\.10\./);
  });
  it('an ephone with the MAC address decides the number; a new voice VLAN moves the phone', () => {
    const t = build(voice());
    const mac = voiceIf(t.devices.PH1).mac;
    applyConfig(t, 'R1', `no ephone 1\nno ephone 2\nephone 1\nmac-address ${mac}\ntype 7960\nbutton 1:2`);
    bootPhones(t);
    expect(phoneRegs(t).get('PH1')?.number).toBe('1002');
    expect(phoneRegs(t).get('PH2')?.number).toBe('1001');
    applyConfig(t, 'SW1', 'interface fa0/1\nno switchport voice vlan');
    bootPhones(t);
    expect(voiceIf(t.devices.PH1).ip).toMatch(/^192\.168\.10\./);
  });
  it('dial peers connect the numbers of two routers', () => {
    const one = (n: number) => [at(`R${n}`, 'router'), at(`SW${n}`, 'switch'), at(`PH${n}`, 'ipphone')];
    const cfg = (n: number) => `interface gi0/0\nip address 192.168.${n}.1 255.255.255.0\nno shutdown\ninterface gi0/1\nip address 10.0.0.${n} 255.255.255.252\nno shutdown\nip route 192.168.${3 - n}.0 255.255.255.0 10.0.0.${3 - n}
ip dhcp pool V\nnetwork 192.168.${n}.0 255.255.255.0\ndefault-router 192.168.${n}.1\noption 150 ip 192.168.${n}.1\ntelephony-service\nmax-ephones 2\nmax-dn 2\nip source-address 192.168.${n}.1 port 2000\nauto assign 1 to 2\nexit\nephone-dn 1\nnumber ${n}001`;
    const t = build({
      devices: [...one(1), ...one(2)],
      links: [['R1', 'Gi0/1', 'R2', 'Gi0/1'], ['R1', 'Gi0/0', 'SW1', 'Gi0/1'], ['R2', 'Gi0/0', 'SW2', 'Gi0/1'], ['PH1', 'Switch', 'SW1', 'Fa0/1'], ['PH2', 'Switch', 'SW2', 'Fa0/1']],
      config: { R1: cfg(1), R2: cfg(2) },
    });
    expect(dial(t, 'PH1', '2001').ok).toBe(false);
    applyConfig(t, 'R1', 'dial-peer voice 1 voip\ndestination-pattern 2...\nsession target ipv4:10.0.0.2');
    expect(dial(t, 'PH1', '2001')).toMatchObject({ ok: true, audio: undefined });
    expect(dial(t, 'PH2', '1001').ok).toBe(false); // each direction needs its own dial-peer
    expect(cli(t, 'R1')('show dial-peer voice summary')).toMatch(/1\s+voip\s+up\s+up\s+2\.\.\.\s+0\s+ipv4:10\.0\.0\.2/);
    // the call is set up between the routers, but an ACL stops the voice packets
    applyConfig(t, 'R2', 'access-list 100 deny udp any any range 16384 32767\naccess-list 100 permit ip any any\ninterface gi0/1\nip access-group 100 in');
    expect(dial(t, 'PH1', '2001').audio).toBeTruthy();
  });
  it('patterns', () => {
    expect(matchPattern('2...', '2001')).toBe(true);
    expect(matchPattern('2...', '20011')).toBe(false);
    expect(matchPattern('9T', '912345')).toBe(true);
    expect(matchPattern('[1-3]..', '199')).toBe(true);
    expect(matchPattern('(', '1')).toBe(false);
  });
  it('a PoE switch powers the phone', () => {
    const t = emptyTopology();
    const sw = createDevice(t, 'switch', { id: 'SW', model: '2960-24PC' });
    const ph = createDevice(t, 'ipphone', { id: 'PH' });
    t.devices = { SW: sw, PH: ph };
    ph.poePowered = true;
    const c = autoConnection(t, 'SW', 'PH');
    expect(c).toMatchObject({ bi: 'Switch', cable: 'copper-straight' });
    if ('error' in c) throw new Error(c.error);
    t.links.push({ id: 'L1', a: { device: 'SW', iface: c.ai }, b: { device: 'PH', iface: c.bi }, cable: c.cable });
    t.rev++;
    expect(getState(t).off.has('PH')).toBe(false);
    expect(cli(t, 'SW')('show power inline')).toMatch(/IP Phone 7960/);
    const pc = createDevice(t, 'pc', { id: 'PC' });
    t.devices.PC = pc;
    expect(autoConnection(t, 'PC', 'PH')).toMatchObject({ bi: 'PC', cable: 'copper-straight' });
  });
});

describe('smartphone and tablet', () => {
  it('join the Wi-Fi of an access point and reach the network', () => {
    const t = build({
      devices: [at('AP1', 'ap'), at('SW1', 'switch'), at('PC1', 'pc'), at('M1', 'smartphone'), at('T1', 'tablet')],
      links: [['AP1', 'GigabitEthernet0', 'SW1', 'Gi0/1'], ['PC1', 'Fa0', 'SW1', 'Fa0/1']],
      ssids: { AP1: [{ ssid: 'Cafe', security: 'wpa2-psk', password: 'coffee123', vlan: 1 }] },
      hosts: { PC1: { ip: '10.0.0.1' }, M1: { ip: '10.0.0.2', ssid: 'Cafe', wpw: 'coffee123' }, T1: { ip: '10.0.0.3', ssid: 'Cafe', wpw: 'wrong' } },
    });
    expect(ping(t, 'M1', '10.0.0.1').ok).toBe(true);
    expect(ping(t, 'T1', '10.0.0.1').ok).toBe(false);
  });
});

describe('e-mail', () => {
  const spec = (mx = '10 mail.b.com'): ScenarioSpec => ({
    devices: [at('S1', 'server'), at('S2', 'server'), at('SW1', 'switch'), at('PC1', 'pc'), at('PC2', 'pc'), at('PC3', 'laptop')],
    links: [['S1', 'Fa0', 'SW1', 'Fa0/1'], ['S2', 'Fa0', 'SW1', 'Fa0/2'], ['PC1', 'Fa0', 'SW1', 'Fa0/3'], ['PC2', 'Fa0', 'SW1', 'Fa0/4'], ['PC3', 'Fa0', 'SW1', 'Fa0/5']],
    hosts: { S1: { ip: '10.0.0.1', dns: '10.0.0.1' }, S2: { ip: '10.0.0.2', dns: '10.0.0.1' }, PC1: { ip: '10.0.0.11', dns: '10.0.0.1' }, PC2: { ip: '10.0.0.12', dns: '10.0.0.1' }, PC3: { ip: '10.0.0.13', dns: '10.0.0.1' } },
    servers: {
      S1: {
        dns: { enabled: true, records: [{ name: 'mail.a.com', type: 'A', value: '10.0.0.1' }, { name: 'mail.b.com', type: 'A', value: '10.0.0.2' }, ...(mx ? [{ name: 'b.com', type: 'MX' as const, value: mx }] : [])] },
        mail: { enabled: true, domain: 'a.com', users: [{ name: 'asha', password: 'x' }, { name: 'ravi', password: 'y' }], boxes: {} },
      },
      S2: { mail: { enabled: true, domain: 'b.com', users: [{ name: 'sam', password: 'z' }], boxes: {} } },
    },
    mail: {
      PC1: { name: 'Asha', email: 'asha@a.com', incoming: 'mail.a.com', outgoing: 'mail.a.com', user: 'asha', password: 'x' },
      PC2: { name: 'Ravi', email: 'ravi@a.com', incoming: '10.0.0.1', outgoing: '10.0.0.1', user: 'ravi', password: 'y' },
      PC3: { name: 'Sam', email: 'sam@b.com', incoming: 'mail.b.com', outgoing: 'mail.b.com', user: 'sam', password: 'z' },
    },
  });
  it('sends and receives inside one domain', () => {
    const t = build(spec());
    const s = sendMail(t, 'PC1', { to: 'ravi@a.com', subject: 'Hi', body: 'Test' });
    expect(s).toMatchObject({ ok: true, via: ['S1'] });
    expect(s.steps.some((x) => x.app === 'SMTP')).toBe(true);
    expect(fetchMail(t, 'PC2')).toMatchObject({ ok: true, count: 1 });
    expect(t.devices.PC2.mail!.inbox[0]).toMatchObject({ from: 'asha@a.com', subject: 'Hi' });
    expect(fetchMail(t, 'PC2').count).toBe(0);
  });
  it('finds the server of another domain with the MX record', () => {
    const t = build(spec());
    expect(sendMail(t, 'PC1', { to: 'sam@b.com', subject: 'x', body: '' })).toMatchObject({ ok: true, via: ['S1', 'S2'] });
    expect(runChecks(t, [{ kind: 'mail', from: 'PC1', to: 'PC3' }])[0].pass).toBe(true);
    expect(sendMail(build(spec('')), 'PC1', { to: 'sam@b.com', subject: 'x', body: '' }).reason).toMatch(/no MX record/);
    expect(sendMail(build(spec('10 mail.a.com')), 'PC1', { to: 'sam@b.com', subject: 'x', body: '' }).reason).toMatch(/MX record points to the wrong server/);
    // no way back: b.com has an MX record, a.com has none
    expect(sendMail(t, 'PC3', { to: 'asha@a.com', subject: 'x', body: '' }).reason).toMatch(/finds no mail server for a\.com/);
  });
  it('explains errors', () => {
    const t = build(spec());
    expect(sendMail(t, 'PC1', { to: 'nobody@a.com', subject: '', body: '' }).reason).toMatch(/550 .*nobody/);
    t.devices.PC2.mail!.password = 'no';
    expect(fetchMail(t, 'PC2').reason).toMatch(/-ERR/);
    expect(sendMail(t, 'PC2', { to: 'asha@a.com', subject: '', body: '' }).reason).toMatch(/^535/);
    t.devices.S1.services!.mail!.enabled = false;
    expect(sendMail(t, 'PC1', { to: 'ravi@a.com', subject: '', body: '' }).reason).toMatch(/No SMTP connection/);
  });
});
