import { describe, expect, it } from 'vitest';
import { createDevice, emptyTopology } from '../devices';
import { autoConnection, makeLink, validateConnection } from '../cables';
import { tick } from '../live';
import { bootThings, brief, envOf, pokeThing, setThing, thingRegs, thingsAt, THINGS } from '../things';
import { boardTick, readPins, sleepBoard, writePin } from '../board';
import { runPython } from '../../py/run';
import { pySsh } from '../pyssh';
import { webRequest } from '../webapi';
import { discover } from '../controller';
import { Session } from '../cli/session';
import { EXAMPLES } from '../../data/pyexamples';
import type { DeviceType, Topology } from '../types';

const add = (t: Topology, type: DeviceType, id: string, model?: string) => {
  const d = (t.devices[id] = createDevice(t, type, { id, model }));
  t.rev++;
  return d;
};
const wire = (t: Topology, a: string, b: string) => {
  const c = autoConnection(t, a, b);
  if ('error' in c) throw new Error(c.error);
  expect(validateConnection(t, a, c.ai, b, c.bi, c.cable)).toBeNull();
  t.links.push(makeLink(`l${t.links.length}`, a, c.ai, b, c.bi, c.cable, t));
  t.rev++;
  return c;
};
const cli = (t: Topology, id: string, lines: string[]) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return lines.map((l) => s.input(l).text).join('\n');
};

describe('smart home', () => {
  const home = () => {
    const t = emptyTopology();
    add(t, 'homegateway', 'GW');
    add(t, 'thing', 'smoke', 'T-smoke');
    add(t, 'thing', 'window', 'T-window');
    add(t, 'thing', 'fire', 'T-fire');
    bootThings(t);
    return t;
  };
  it('things join the Wi-Fi of the gateway by themselves and register', () => {
    const t = home();
    expect(t.devices.GW.type).toBe('wrouter');
    expect(t.devices.smoke.interfaces.find((i) => i.name === 'Wireless0')?.ip).toMatch(/^192\.168\.25\./);
    expect(thingRegs(t).get('smoke')).toMatchObject({ ok: true });
    expect(thingsAt(t, t.devices.GW).length).toBe(3);
    t.devices.smoke.wifi = { ssid: 'Other' };
    t.rev++;
    bootThings(t);
    expect(thingRegs(t).get('smoke')?.why).toMatch(/no network/);
  });
  it('a rule opens the window when there is smoke, and the smoke goes away', () => {
    const t = home();
    t.devices.GW.iot!.rules = [
      { id: 'r1', name: 'open', on: true, if: [{ dev: 'smoke', prop: 'alarm', op: '=', val: true }], then: [{ dev: 'window', prop: 'on', val: true }] },
      { id: 'r2', name: 'close', on: true, if: [{ dev: 'smoke', prop: 'level', op: '<', val: 5 }], then: [{ dev: 'window', prop: 'on', val: false }] },
    ];
    setThing(t.devices.fire, 'on', true);
    tick(t, 9000);
    expect(t.devices.window.thing!.v.on).toBe(false);
    tick(t, 2500);
    expect(t.devices.smoke.thing!.v.alarm).toBe(true);
    expect(t.devices.window.thing!.v.on).toBe(true);
    setThing(t.devices.fire, 'on', false);
    tick(t, 30000);
    expect(envOf(t).smoke).toBeLessThan(5);
    expect(t.devices.window.thing!.v.on).toBe(false);
  });
  it('an IoT server needs a user; a server without the service refuses', () => {
    const t = emptyTopology();
    const s = add(t, 'server', 'S');
    add(t, 'switch', 'SW');
    const d = add(t, 'thing', 'lamp', 'T-lamp');
    d.wifi = undefined;
    wire(t, 'S', 'SW');
    wire(t, 'SW', 'lamp');
    Object.assign(s.interfaces[0], { ip: '10.0.0.10', mask: '255.255.255.0' });
    d.host!.dhcp = false;
    Object.assign(d.interfaces.find((i) => i.name === 'FastEthernet0')!, { ip: '10.0.0.5', mask: '255.255.255.0' });
    d.iotReg = { to: 'server', ip: '10.0.0.10', user: 'admin', pw: 'x' };
    t.rev++;
    expect(thingRegs(t).get('lamp')?.why).toMatch(/no IoT service/);
    s.iot = { on: true, users: [{ name: 'admin', pw: 'admin' }], rules: [] };
    t.rev++;
    expect(thingRegs(t).get('lamp')?.why).toMatch(/refuses the user/);
    d.iotReg.pw = 'admin';
    t.rev++;
    expect(thingRegs(t).get('lamp')?.ok).toBe(true);
  });
  it('values: ranges, choices, a locked door, the state after Alt+click', () => {
    const t = emptyTopology();
    const door = add(t, 'thing', 'door', 'T-door');
    expect(setThing(door, 'lock', true)).toBeUndefined();
    expect(setThing(door, 'on', true)).toMatch(/locked/);
    const lamp = add(t, 'thing', 'lamp', 'T-lamp');
    expect(brief(lamp)).toBe('Off');
    pokeThing(t, lamp);
    expect(brief(lamp)).toBe('Dim');
    expect(setThing(lamp, 'level', 'blue')).toMatch(/can be Off, Dim, On/);
    expect(setThing(add(t, 'thing', 'th', 'T-thermometer'), 'temp', 3)).toMatch(/measured/);
    for (const k of THINGS) {
      const d = add(t, 'thing', `x${k.id}`, `T-${k.id}`);
      expect(d.thing?.kind).toBe(k.id);
      expect(d.interfaces.some((i) => i.name === 'D0')).toBe(true);
      expect(!!d.host).toBe(!k.part);
    }
    tick(t, 5000);
  });
  it('heater and window change the temperature', () => {
    const t = emptyTopology();
    const h = add(t, 'thing', 'heater', 'T-heater');
    const th = add(t, 'thing', 'th', 'T-thermometer');
    setThing(h, 'on', true);
    tick(t, 60000);
    expect(Number(th.thing!.v.temp)).toBeGreaterThan(26.5);
    setThing(h, 'on', false);
    setThing(add(t, 'thing', 'w', 'T-window'), 'on', true);
    tick(t, 300000);
    expect(Number(th.thing!.v.temp)).toBeCloseTo(25, 0);
  });
});

describe('boards', () => {
  const lab = () => {
    const t = emptyTopology();
    const b = add(t, 'mcu', 'B');
    for (const k of ['led', 'button', 'dial']) add(t, 'thing', k, `T-${k}`);
    return { t, b };
  };
  it('cables go from a board to a thing, sensors to an analog pin', () => {
    const { t } = lab();
    expect(wire(t, 'B', 'led')).toMatchObject({ ai: 'D0', bi: 'D0', cable: 'iot' });
    expect(wire(t, 'dial', 'B')).toMatchObject({ ai: 'D0', bi: 'A0' });
    add(t, 'mcu', 'B2');
    expect(validateConnection(t, 'B', 'D1', 'B2', 'D1', 'iot')).toMatch(/other end a thing/);
    expect(validateConnection(t, 'B', 'D1', 'button', 'D0', 'copper-straight')).toMatch(/IoT cable/);
  });
  it('pins write and read', () => {
    const { t, b } = lab();
    wire(t, 'B', 'led');
    wire(t, 'B', 'button');
    wire(t, 'B', 'dial');
    expect(writePin(t, b, 'D0', 'digital', 1)).toMatch(/pinMode\(0, OUT\) is missing/);
    b.board!.mode = { D0: 'out' };
    expect(writePin(t, b, 'D0', 'digital', 1)).toBeUndefined();
    expect(t.devices.led.thing!.v.on).toBe(true);
    setThing(t.devices.dial, 'value', 700);
    pokeThing(t, t.devices.button);
    expect(readPins(t, b)).toMatchObject({ D1: { d: 1 }, A0: { a: 700, d: 1, c: '700' } });
    tick(t, 3000);
    expect(readPins(t, b).D1.d).toBe(0);
  });
});

describe('every example program runs', () => {
  const netOf = () => {
    const t = emptyTopology();
    add(t, 'router', 'R1');
    add(t, 'switch', 'SW');
    add(t, 'pc', 'PC');
    add(t, 'server', 'S');
    const c = add(t, 'controller', 'C');
    for (const x of ['R1', 'PC', 'S', 'C']) wire(t, 'SW', x);
    Object.assign(c.interfaces[0], { ip: '192.168.1.50', mask: '255.255.255.0' });
    c.ctl!.creds.push({ id: 1, user: 'admin', pw: 'cisco' });
    Object.assign(t.devices.PC.interfaces[0], { ip: '192.168.1.5', mask: '255.255.255.0' });
    Object.assign(t.devices.S.interfaces[0], { ip: '192.168.1.10', mask: '255.255.255.0' });
    cli(t, 'R1', ['configure terminal', 'hostname R1', 'interface g0/0', 'ip address 192.168.1.1 255.255.255.0', 'no shutdown', 'exit', 'ip domain-name lab.local', 'crypto key generate rsa', '1024', 'username admin privilege 15 secret cisco', 'ip ssh version 2', 'line vty 0 4', 'login local', 'transport input ssh', 'end']);
    cli(t, 'SW', ['configure terminal', 'hostname SW', 'interface vlan 1', 'ip address 192.168.1.3 255.255.255.0', 'no shutdown', 'exit', 'ip domain-name lab.local', 'crypto key generate rsa', '1024', 'username admin privilege 15 secret cisco', 'line vty 0 4', 'login local', 'transport input ssh', 'end']);
    discover(t, c, { name: 'x', type: 'CDP', from: '192.168.1.1', cred: 1 });
    return t;
  };
  const want: Record<string, RegExp> = {
    'show_version.py': /R1# 192\.168\.1\.1[\s\S]*GigabitEthernet0\/0 +192\.168\.1\.1[\s\S]*192\.168\.1\.2 does not answer/,
    'config_backup.py': /R1\(config\)#interface loopback 10[\s\S]*\[OK\][\s\S]*Loopback10 +10\.10\.10\.10/,
    'interfaces.py': /"name": "GigabitEthernet0\/0",\s+"ip": "192\.168\.1\.1",\s+"up": true[\s\S]*down: \['GigabitEthernet0\/1'/,
    'web_check.py': /192\.168\.1\.10 200 OK \d+ characters\nhttp:\/\/192\.168\.1\.99 no connection:/,
    'controller.py': /R1 192\.168\.1\.1 Reachable\nSW 192\.168\.1\.3 Reachable\n[\s\S]*PC0 192\.168\.1\.5 on SW FastEthernet[\s\S]*health: \d+ %/,
    'thermostat.py': /^$/,
    'alarm.py': /FIRE! \d+ % smoke/,
    'blink.py': /^$/,
    'button.py': /lamp on/,
  };
  const parts: Record<string, string[]> = { 'blink.py': ['led'], 'button.py': ['lamp', 'button'], 'thermostat.py': ['fan', 'thermometer', 'servo', 'lcd'], 'alarm.py': ['siren', 'smoke', 'window'] };
  for (const x of EXAMPLES)
    it(x.name, async () => {
      const t = x.board ? emptyTopology() : netOf();
      const id = x.board ? 'B' : 'PC';
      if (x.board) {
        const b = add(t, 'mcu', 'B');
        const plan: Record<string, string> = { led: 'D0', lamp: 'D0', button: 'D1', fan: 'D0', thermometer: 'A0', lcd: 'D2', siren: 'D0', smoke: 'A0', window: 'D1' };
        for (const k of parts[x.name].filter((k) => plan[k])) {
          add(t, 'thing', k, `T-${k}`);
          t.links.push({ id: k, a: { device: 'B', iface: plan[k] }, b: { device: k, iface: 'D0' }, cable: 'iot' });
        }
        t.env = { ...envOf(t), temp: 35, out: { temp: 35, humidity: 50 }, smoke: 90 };
        t.rev++;
        expect(b.flash![0].name).toBe('main.py');
      }
      let out = '';
      let naps = 0;
      const pins = () => (x.board ? readPins(t, t.devices.B) : {});
      let live = pins();
      const err = await runPython(x.name, { [x.name]: x.code }, live, {
        out: (s) => (out += s),
        tell: (n, a) => {
          const v = JSON.parse(a);
          if (n === 'mode') (t.devices.B.board!.mode ??= {})[v[0]] = v[1] ? 'out' : 'in';
          else expect(writePin(t, t.devices.B, v[0], v[1], v[2])).toBeUndefined();
        },
        call: (n, a) => {
          if (n === 'ssh') return Promise.resolve(JSON.stringify(pySsh(t, id, JSON.parse(a))));
          if (n === 'http') return Promise.resolve(JSON.stringify({ ...webRequest(t, id, JSON.parse(a)), steps: undefined }));
          if (++naps > 5) return Promise.reject(new Error('enough'));
          if (x.name === 'button.py' && naps === 2) pokeThing(t, t.devices.button);
          return new Promise((ok) => {
            sleepBoard(t, id, Number(a), () => {
              live = Object.assign(live, pins());
              ok('');
            });
            tick(t, Number(a));
            boardTick(t);
          });
        },
        input: async () => '',
        now: () => 0,
      });
      if (x.board) expect(naps).toBe(6);
      else expect(err).toBeUndefined();
      expect(out).toMatch(want[x.name]);
      if (x.name === 'thermostat.py') expect([t.devices.fan.thing!.v.speed, t.devices.lcd.thing!.v.text]).toEqual(['High', expect.stringMatching(/^Temp: 3[45]\.?\d* C$/)]);
      if (x.name === 'button.py') expect(t.devices.lamp.thing!.v.level).toBe('On');
    });
});
