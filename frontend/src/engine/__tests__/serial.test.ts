// Serial links like a Packet Tracer lab: 2811 routers with an NM-8A/S in the NM slot,
// DCE ends without "clock rate" (Packet Tracer and IOS 15 use a default 2000000 bps).
import { describe, expect, it } from 'vitest';
import { createDevice, emptyTopology, findIface } from '../devices';
import { makeLink, serialRole, validateConnection } from '../cables';
import { applyConfig } from '../scenario';
import { getState } from '../compute';
import { insertModule, powerOff, powerOn } from '../hwops';
import { hardwarePorts, hwOf } from '../hardware';
import { ping } from '../sim';
import { key } from '../l2';
import { Session } from '../cli/session';
import { runningConfig } from '../cli/runconfig';
import type { CableType, DeviceType, Topology } from '../types';

function ptLab() {
  const t: Topology = emptyTopology();
  const id: Record<string, string> = {};
  const add = (name: string, type: DeviceType, model?: string) => {
    const d = createDevice(t, type, { name, model });
    t.devices[d.id] = d;
    id[name] = d.id;
    return d;
  };
  for (const r of ['R0', 'R1', 'R2']) {
    const d = add(r, 'router', '2811');
    powerOff(t, d);
    expect(insertModule(t, d, '1', 'NM-8A/S')).toBeNull();
    powerOn(t, d);
  }
  for (const s of ['S0', 'S1', 'S2']) add(s, 'switch', '2960-24TT');
  for (let i = 0; i < 6; i++) add(`PC${i}`, 'pc');
  const link = (a: string, ai: string, b: string, bi: string, c: CableType) => {
    expect(validateConnection(t, id[a], ai, id[b], bi, c)).toBeNull();
    t.links.push(makeLink(`L${t.links.length}`, id[a], ai, id[b], bi, c, t));
    t.rev++;
  };
  // same cabling as the Packet Tracer file: the first device clicked (R1) is DCE on both serial links
  link('R1', 'Serial1/1', 'R2', 'Serial1/0', 'serial-dce');
  link('R1', 'Serial1/0', 'R0', 'Serial1/0', 'serial-dce');
  for (let k = 0; k < 3; k++) {
    link(`R${k}`, 'FastEthernet0/0', `S${k}`, 'FastEthernet0/1', 'copper-straight');
    link(`S${k}`, 'FastEthernet0/2', `PC${2 * k}`, 'FastEthernet0', 'copper-straight');
    link(`S${k}`, 'FastEthernet0/3', `PC${2 * k + 1}`, 'FastEthernet0', 'copper-straight');
    for (const p of [2 * k, 2 * k + 1]) {
      const h = t.devices[id[`PC${p}`]];
      const nic = findIface(h, 'FastEthernet0')!;
      nic.ip = `192.168.${k + 1}.${p - 2 * k + 2}`;
      nic.mask = '255.255.255.0';
      h.host!.gateway = `192.168.${k + 1}.1`;
    }
  }
  // the router configs from the file: clock rate typed on R0 and R1 S1/1 only (R0 is the DTE end here)
  applyConfig(t, id.R0, 'interface fa0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown\ninterface s1/0\n ip address 10.0.0.1 255.0.0.0\n clock rate 2000000\n no shutdown');
  applyConfig(t, id.R1, 'interface fa0/0\n ip address 192.168.2.1 255.255.255.0\n no shutdown\ninterface s1/0\n ip address 10.0.0.2 255.0.0.0\n no shutdown\ninterface s1/1\n ip address 20.0.0.1 255.0.0.0\n clock rate 2000000\n no shutdown');
  applyConfig(t, id.R2, 'interface fa0/0\n ip address 192.168.3.1 255.255.255.0\n no shutdown\ninterface s1/0\n ip address 20.0.0.2 255.0.0.0\n no shutdown');
  return { t, id };
}

describe('serial links (Packet Tracer style)', () => {
  it('2811 has an NM slot: NM-8A/S gives Serial1/0 - Serial1/7', () => {
    const { t, id } = ptLab();
    const ports = hardwarePorts(hwOf(t.devices[id.R0])!).filter((p) => p.slot === '1');
    expect(ports.map((p) => p.name)).toEqual(Array.from({ length: 8 }, (_, i) => `Serial1/${i}`));
  });

  it('every cabled interface comes up/up, with or without "clock rate" on the DCE end', () => {
    const { t, id } = ptLab();
    const st = getState(t);
    for (const l of t.links)
      for (const end of [l.a, l.b]) {
        const s = st.up.get(key(end.device, end.iface));
        expect({ dev: t.devices[end.device].name, ifn: end.iface, up: s?.line && s?.proto }).toEqual({ dev: t.devices[end.device].name, ifn: end.iface, up: true });
      }
    // R1 S1/0 is the DCE end with no clock rate: it clocks the line with the default
    expect(serialRole(t, id.R1, 'Serial1/0')).toBe('DCE');
    expect(findIface(t.devices[id.R1], 'Serial1/0')?.clockRate).toBeUndefined();
  });

  it('show commands report the serial state', () => {
    const { t, id } = ptLab();
    const s = new Session(t, id.R1);
    s.mode = 'priv';
    expect(s.input('show ip interface brief').text).toMatch(/Serial1\/0\s+10\.0\.0\.2\s+YES\s+manual\s+up\s+up/);
    expect(s.input('show controllers s1/0').text).toMatch(/DCE V\.35, clock rate 2000000 {2}\(default/);
    expect(s.input('show controllers s1/1').text).toMatch(/DCE V\.35, clock rate 2000000$/m);
    const r0 = new Session(t, id.R0);
    r0.mode = 'priv';
    expect(r0.input('show controllers s1/0').text).toMatch(/DTE V\.35[\s\S]*not used/);
  });

  it('routers ping across the serial links; PCs in other LANs need routes', () => {
    const { t, id } = ptLab();
    expect(ping(t, id.R0, '10.0.0.2', 2).ok).toBe(true);
    expect(ping(t, id.R2, '20.0.0.1', 2).ok).toBe(true);
    expect(ping(t, id.PC0, '192.168.1.1', 2).ok).toBe(true);
    // no routing in the file: 192.168.1.0 cannot reach 192.168.3.0 (Packet Tracer behaves the same)
    expect(ping(t, id.PC0, '192.168.3.2', 2).ok).toBe(false);
    applyConfig(t, id.R0, 'ip route 0.0.0.0 0.0.0.0 10.0.0.2');
    applyConfig(t, id.R1, 'ip route 192.168.1.0 255.255.255.0 10.0.0.1\nip route 192.168.3.0 255.255.255.0 20.0.0.2');
    applyConfig(t, id.R2, 'ip route 0.0.0.0 0.0.0.0 20.0.0.1');
    expect(ping(t, id.PC0, '192.168.3.2', 2).ok).toBe(true);
  });

  it('HDLC / PPP must match; PPP CHAP and PAP authentication', () => {
    const { t, id } = ptLab();
    applyConfig(t, id.R0, 'hostname R0');
    applyConfig(t, id.R1, 'hostname R1');
    const up = () => getState(t).up.get(key(id.R0, 'Serial1/0'));
    const r1 = new Session(t, id.R1);
    r1.mode = 'priv';
    r1.input('configure terminal');
    r1.input('interface s1/0');
    // PPP on one end only: encapsulation mismatch, line protocol down on both ends
    expect(r1.input('encapsulation ppp').text).toMatch(/Line protocol on Interface Serial1\/0, changed state to down/);
    expect(up()?.proto).toBe(false);
    expect(up()?.why).toMatch(/encapsulation mismatch/);
    expect(getState(t).up.get(key(id.R1, 'Serial1/0'))?.proto).toBe(false);
    applyConfig(t, id.R0, 'interface s1/0\n encapsulation ppp');
    expect(up()?.proto).toBe(true);
    // CHAP: each router has the other's hostname with the same password
    applyConfig(t, id.R1, 'interface s1/0\n ppp authentication chap');
    expect(up()?.why).toMatch(/CHAP authentication failed.*R1 needs "username R0/);
    applyConfig(t, id.R1, 'username R0 password cisco');
    applyConfig(t, id.R0, 'username R1 password Cisco');
    expect(up()?.why).toMatch(/passwords .* are different/);
    applyConfig(t, id.R0, 'username R1 password cisco');
    expect(up()?.proto).toBe(true);
    const sh = new Session(t, id.R1);
    sh.mode = 'priv';
    expect(sh.input('show interfaces s1/0').text).toMatch(/Encapsulation PPP, LCP Open/);
    expect(runningConfig(t.devices[id.R1])).toMatch(/interface Serial1\/0\n ip address 10\.0\.0\.2 255\.0\.0\.0\n encapsulation ppp\n ppp authentication chap/);
    // PAP: R0 checks what R1 sends
    applyConfig(t, id.R1, 'interface s1/0\n no ppp authentication');
    applyConfig(t, id.R0, 'interface s1/0\n ppp authentication pap');
    expect(up()?.why).toMatch(/PAP authentication failed/);
    applyConfig(t, id.R1, 'interface s1/0\n ppp pap sent-username R1 password cisco');
    expect(up()?.proto).toBe(true);
    // back to HDLC on both ends
    applyConfig(t, id.R0, 'interface s1/0\n encapsulation hdlc');
    expect(up()?.proto).toBe(false);
    applyConfig(t, id.R1, 'interface s1/0\n encapsulation hdlc');
    expect(up()?.proto).toBe(true);
  });
});
