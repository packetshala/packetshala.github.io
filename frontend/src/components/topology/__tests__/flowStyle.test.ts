import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildScenario } from '../../../engine/scenario';
import { groupsOf, protoOf, runTest, tagsOf, wiresOf } from '../../../engine/flow';
import { protoColor, shortLabel, stepTime, wayOn } from '../flowStyle';
import { useSim } from '../../../lib/store';

// the store sets the theme of the page when it is loaded
vi.hoisted(() => vi.stubGlobal('document', { documentElement: { classList: { toggle: () => {} } } }));

const net = () =>
  buildScenario(
    {
      devices: [
        { id: 'PC1', type: 'pc', x: 0, y: 0 },
        { id: 'PC2', type: 'pc', x: 0, y: 100 },
        { id: 'SW1', type: 'switch', x: 200, y: 0 },
        { id: 'R1', type: 'router', x: 400, y: 0 },
        { id: 'AP1', type: 'ap', x: 200, y: 200 },
      ],
      links: [
        ['PC1', 'Fa0', 'SW1', 'Fa0/1'],
        ['PC2', 'Fa0', 'SW1', 'Fa0/2'],
        ['R1', 'Gi0/0', 'SW1', 'Gi0/1'],
      ],
      config: {
        SW1: 'vlan 10\nexit\ninterface range fa0/1 - 2\nswitchport mode access\nswitchport access vlan 10\ninterface g0/1\nswitchport mode trunk',
        R1: 'interface g0/0\nno shutdown\ninterface g0/0.10\nencapsulation dot1q 10\nip address 10.0.10.1 255.255.255.0',
      },
      hosts: { PC1: { ip: '10.0.10.11', gw: '10.0.10.1' }, PC2: { ip: '10.0.10.12', gw: '10.0.10.1' } },
    },
    { strict: true },
  ).topo;

/** contrast of white text on a colour (WCAG) */
const contrast = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
};

describe('packet flow on the canvas', () => {
  it('knows the direction on a cable, whichever end was connected first', () => {
    const t = net();
    const v = runTest(t, { type: 'ping', from: 'PC1', to: 'R1' });
    expect(v.ok).toBe(true);
    const [pc, , r1] = t.links; // PC1 - SW1, PC2 - SW1, R1 - SW1 (from the router to the switch)
    const ask = v.steps.findIndex((s) => s.kind === 'arp');
    expect(wayOn(v.steps[ask], pc)).toBe(1);
    expect(wayOn(v.steps[ask], r1)).toBe(0);
    const flood = v.steps[ask + 1];
    expect(wiresOf(flood)).toHaveLength(2);
    expect(wayOn(flood, r1)).toBe(-1); // from the switch to the router: against the order of the cable
    expect(tagsOf(flood, (id) => id)).toBe('VLAN 10 to R1; no tag to PC2');
    const reply = v.steps[ask + 2];
    expect([reply.op, wayOn(reply, r1)]).toEqual(['reply', 1]);
  });

  it('labels envelopes with a few words, and gives them time to arrive', () => {
    const v = runTest(net(), { type: 'ping', from: 'PC1', to: '10.0.10.1' });
    expect(groupsOf(v.steps).filter((g) => !g.again).map((g) => shortLabel(v.steps[g.from]))).toEqual(['ICMP request', 'ARP request', 'ICMP reply']);
    for (const s of v.steps) expect(stepTime(s)).toBe(wiresOf(s).length ? 1600 : 1200);
  });

  it('uses colours on which white text is easy to read', () => {
    for (const p of ['ICMP', 'ARP', 'NDP', 'DHCP', 'DNS', 'TCP', 'HTTP', 'SMTP', 'GRE', 'ESP', 'RTP', 'SCCP', 'something else']) expect(contrast(protoColor(p)), p).toBeGreaterThanOrEqual(4.5);
  });
});

describe('sending a packet by clicking two devices', () => {
  beforeEach(() => {
    useSim.getState().load(net());
    useSim.setState({ flowOpen: false, flowAuto: true, flowType: 'ping', pduPick: null });
  });
  const click = (id: string) => useSim.getState().pickPdu(id);

  it('takes the sender, then the receiver, and shows the test', () => {
    useSim.getState().set({ pduPick: {} });
    click('SW1'); // no address: refused, still asking for the sender
    expect(useSim.getState().pduPick).toEqual({});
    click('AP1'); // cannot send
    expect(useSim.getState().pduPick).toEqual({});
    click('PC1');
    click('PC1'); // the same device again changes nothing
    expect(useSim.getState().pduPick).toEqual({ from: 'PC1' });
    click('R1');
    const s = useSim.getState();
    expect(s.pduPick).toBeNull();
    expect(s.flowOpen).toBe(true);
    expect(s.flowPlaying).toBe(true);
    expect(s.sim?.title).toBe('Ping R1 (10.0.10.1) from PC1');
    expect(s.sim?.test).toEqual({ type: 'ping', from: 'PC1', to: 'R1' });
    expect(protoOf(s.sim?.steps[0])).toBe('ICMP');
  });

  it('ends when another tool is taken', () => {
    useSim.getState().set({ pduPick: { from: 'PC1' } });
    useSim.getState().set({ placing: { type: 'router', sticky: false } });
    expect(useSim.getState().pduPick).toBeNull();
    useSim.getState().set({ placing: null, pduPick: {} });
    useSim.getState().set({ pendingConnect: { a: '', b: '' } });
    expect(useSim.getState().pduPick).toBeNull();
  });

  it('opens the panel after a test in a terminal only if that is switched on', () => {
    const v = runTest(useSim.getState().topo, { type: 'ping', from: 'PC1', to: 'R1' });
    useSim.getState().setFlow({ auto: false });
    useSim.getState().setSim(v);
    expect(useSim.getState().flowOpen).toBe(false);
    useSim.getState().setFlow({ auto: true });
    useSim.getState().setSim(v);
    expect([useSim.getState().flowOpen, useSim.getState().flowPlaying]).toEqual([true, false]);
  });
});
