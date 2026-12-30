import { beforeEach, describe, expect, it } from 'vitest';
import { createDevice, emptyTopology } from '../devices';
import { autoConnection, makeLink } from '../cables';
import { Session } from '../cli/session';
import { apiCall, deploy, discover, ENDPOINTS, health, hostsJson, inventory, issues, pathTrace, topologyJson } from '../controller';
import { webRequest } from '../webapi';
import { tick } from '../live';
import type { DeviceType, Topology } from '../types';

let t: Topology;
const add = (type: DeviceType, id: string) => (t.devices[id] = createDevice(t, type, { id, name: id }));
const wire = (a: string, b: string) => {
  const c = autoConnection(t, a, b);
  if ('error' in c) throw new Error(c.error);
  t.links.push(makeLink(`l${t.links.length}`, a, c.ai, b, c.bi, c.cable, t));
  t.rev++;
};
const cli = (id: string, lines: string[]) => {
  const s = new Session(t, id);
  s.mode = 'priv';
  return lines.map((l) => s.input(l).text).join('\n');
};
const ssh = (id: string) => cli(id, ['configure terminal', `hostname ${id}`, 'ip domain-name lab.local', 'crypto key generate rsa', '1024', 'username admin privilege 15 secret cisco', 'line vty 0 4', 'login local', 'transport input ssh', 'end', 'write memory']);
const C = () => t.devices.C;

beforeEach(() => {
  t = emptyTopology();
  add('router', 'R1');
  add('router', 'R2');
  add('switch', 'SW1');
  add('controller', 'C');
  add('pc', 'PC1');
  add('server', 'S2');
  for (const x of ['R1', 'C', 'PC1']) wire('SW1', x);
  wire('R1', 'R2');
  wire('R2', 'S2');
  const ip = (id: string, a: string, gw: string) => (Object.assign(t.devices[id].interfaces[0], { ip: a, mask: '255.255.255.0' }), (t.devices[id].host!.gateway = gw));
  ip('C', '192.168.1.50', '192.168.1.1');
  ip('PC1', '192.168.1.11', '192.168.1.1');
  ip('S2', '192.168.2.10', '192.168.2.1');
  const [a, b] = [t.links[3].a.iface, t.links[3].b.iface];
  cli('R1', ['configure terminal', `interface ${t.links[0].b.iface}`, 'ip address 192.168.1.1 255.255.255.0', 'no shutdown', `interface ${a}`, 'ip address 10.0.0.1 255.255.255.252', 'no shutdown', 'exit', 'ip route 192.168.2.0 255.255.255.0 10.0.0.2', 'end']);
  cli('R2', ['configure terminal', `interface ${b}`, 'ip address 10.0.0.2 255.255.255.252', 'no shutdown', `interface ${t.links[4].a.iface}`, 'ip address 192.168.2.1 255.255.255.0', 'no shutdown', 'exit', 'ip route 192.168.1.0 255.255.255.0 10.0.0.1', 'end']);
  cli('SW1', ['configure terminal', 'interface vlan 1', 'ip address 192.168.1.2 255.255.255.0', 'no shutdown', 'exit', 'ip default-gateway 192.168.1.1', 'end']);
  C().ctl!.creds.push({ id: 1, user: 'admin', pw: 'cisco' });
  C().ctl!.next = 2;
});
const cdp = () => discover(t, C(), { name: 'x', type: 'CDP', from: '192.168.1.1', cred: 1 });

describe('controller', () => {
  it('a device without SSH is not found, and the reason is told', () => {
    expect(cdp()).toBeUndefined();
    const d = C().ctl!.discoveries[0];
    expect([d.status, d.found.length]).toEqual(['Failed', 0]);
    expect(d.notes[0]).toMatch(/192\.168\.1\.1 does not answer with SSH/);
    ssh('R1');
    C().ctl!.creds[0].pw = 'wrong';
    cdp();
    expect(C().ctl!.discoveries[1].notes[0]).toMatch(/refuses the login/);
  });
  it('CDP goes from neighbour to neighbour', () => {
    for (const x of ['R1', 'R2', 'SW1']) ssh(x);
    cdp();
    expect(C().ctl!.discoveries[0].found.sort()).toEqual(['R1', 'R2', 'SW1']);
    expect(inventory(t, C()).every((i) => i.up)).toBe(true);
    expect(hostsJson(t, C()).map((h) => [h.hostName, h.connectedNetworkDeviceName]).sort()).toEqual([['PC1', 'SW1'], ['S2', 'R2']]);
    const g = topologyJson(t, C());
    expect([g.nodes.length, g.links.length]).toEqual([5, 4]);
    expect(health(t, C())).toMatchObject({ healthScore: 100, totalDevices: 3 });
    cli('R1', ['configure terminal', `interface ${t.links[3].a.iface}`, 'shutdown', 'end']);
    expect(inventory(t, C()).filter((i) => !i.up).map((i) => i.d.name)).toEqual(['R2']);
    expect(issues(t, C())[0]).toMatchObject({ priority: 'P1', name: 'R2 is unreachable' });
    expect(health(t, C()).healthScore).toBeLessThan(70);
  });
  it('a range finds only the devices in it', () => {
    for (const x of ['R1', 'R2', 'SW1']) ssh(x);
    expect(discover(t, C(), { name: 'r', type: 'Range', from: '192.168.1.1', to: '192.168.1.20', cred: 1 })).toBeUndefined();
    const d = C().ctl!.discoveries[0];
    expect(d.found.sort()).toEqual(['R1', 'SW1']);
    expect(d.notes.join()).toMatch(/192\.168\.1\.11/); // the PC answers ping, but not SSH
    expect(discover(t, C(), { name: 'r', type: 'Range', from: '192.168.1.20', to: '192.168.1.1', cred: 1 })).toMatch(/must go up/);
  });
  it('path trace and provisioning work on the real devices', () => {
    for (const x of ['R1', 'R2', 'SW1']) ssh(x);
    cdp();
    expect(pathTrace(t, C(), '1.1.1.1', '192.168.2.10')).toMatch(/No known host/);
    pathTrace(t, C(), '192.168.1.11', '192.168.2.10');
    expect(C().ctl!.flows[0]).toMatchObject({ ok: true, path: [{ name: 'PC1' }, { name: 'SW1' }, { name: 'R1' }, { name: 'R2' }, { name: 'S2' }] });
    const ids = C().ctl!.devices.map((d) => d.id);
    const r = deploy(t, C(), ids, ['ntp server 192.168.2.10', 'interface loopback 7', ' description from the controller']);
    expect(r.filter((x) => x.ok).map((x) => x.device).sort()).toContain('R1');
    expect(cli('R1', ['show running-config'])).toMatch(/interface Loopback7\n description from the controller[\s\S]*ntp server 192\.168\.2\.10/);
    expect(deploy(t, C(), [ids[0]], ['foo bar'])[0]).toMatchObject({ ok: false, output: expect.stringMatching(/foo bar[\s\S]*Invalid/) });
    cli('R1', ['configure terminal', 'access-list 100 deny icmp any any', `interface ${t.links[0].b.iface}`, 'ip access-group 100 in', 'end']);
    pathTrace(t, C(), '192.168.1.11', '192.168.2.10');
    expect(C().ctl!.flows[1]).toMatchObject({ ok: false });
    expect(C().ctl!.flows[1].path.map((p) => p.name)).toEqual(['PC1', 'SW1', 'R1']);
  });
});

describe('REST API over the network', () => {
  const ask = (method: string, path: string, body?: unknown, token?: string) => {
    const r = webRequest(t, 'PC1', { method, url: `http://192.168.1.50${path}`, headers: token ? { 'x-auth-token': token } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
    if ('error' in r) throw new Error(r.error);
    return { status: r.status, json: JSON.parse(r.text) };
  };
  it('ticket, errors, and every documented resource', () => {
    for (const x of ['R1', 'R2', 'SW1']) ssh(x);
    expect(ask('GET', '/api/v1/network-device').status).toBe(401);
    expect(ask('POST', '/api/v1/ticket', { username: 'admin', password: 'no' }).json.response.errorCode).toBe('INVALID_CREDENTIALS');
    expect(ask('POST', '/api/v1/ticket', { user: 1 }).status).toBe(400);
    const l = ask('POST', '/api/v1/ticket', { username: 'admin', password: 'Cisco123' });
    expect(l.status).toBe(201);
    const k = l.json.response.serviceTicket as string;
    expect(ask('POST', '/api/v1/global-credential/cli', { username: 'x', password: 'y' }, k).status).toBe(201);
    expect(ask('POST', '/api/v1/discovery', { name: 'Office', discoveryType: 'CDP', ipAddressList: '192.168.1.1', credentialId: 1 }, k).json.response).toMatchObject({ status: 'Completed', deviceCount: 3 });
    const list = ask('GET', '/api/v1/network-device', undefined, k).json.response;
    expect(list.map((d: { hostname: string }) => d.hostname).sort()).toEqual(['R1', 'R2', 'SW1']);
    const id = list[0].id;
    const flow = ask('POST', '/api/v1/flow-analysis', { sourceIP: '192.168.1.11', destIP: '192.168.2.10' }, k).json.response.flowAnalysisId;
    for (const e of ENDPOINTS.filter((x) => x.method === 'GET')) {
      const path = e.path.replace('{ip}', '192.168.1.1').replace('{id}', e.path.includes('flow') ? flow : id);
      const r = ask('GET', path, undefined, k);
      expect(r.status, path).toBe(200);
      expect(r.json.response, path).toBeDefined();
      expect(ask('PUT', path, {}, k).status, path).toBe(405);
    }
    expect(ask('GET', `/api/v1/network-device/${id}/config`, undefined, k).json.response).toMatch(/hostname /);
    expect(ask('POST', `/api/v1/network-device/${id}/config`, { commands: ['banner motd #hi#'] }, k).status).toBe(202);
    expect(ask('POST', `/api/v1/network-device/${id}/config`, { commands: 'x' }, k).status).toBe(400);
    expect(ask('GET', '/api/v1/nothing', undefined, k).status).toBe(404);
    expect(ask('GET', '/api/v1/network-device/123', undefined, k).status).toBe(404);
    expect(ask('DELETE', `/api/v1/network-device/${id}`, undefined, k).status).toBe(200);
    expect(ask('GET', '/api/v1/network-device/count', undefined, k).json.response).toBe(2);
    tick(t, 3_700_000);
    expect(ask('GET', '/api/v1/host', undefined, k).status).toBe(401);
  });
  it('the way of Catalyst Center: Basic login and /dna/intent', () => {
    const r = apiCall(t, C(), { method: 'POST', path: '/dna/system/api/v1/auth/token', headers: { Authorization: `Basic ${btoa('admin:Cisco123')}` } });
    expect(r.status).toBe(200);
    expect(apiCall(t, C(), { method: 'GET', path: '/dna/intent/api/v1/network-device/count', headers: { 'X-Auth-Token': JSON.parse(r.text).Token } }).text).toMatch(/"response": 0/);
    expect(apiCall(t, C(), { method: 'POST', path: '/dna/system/api/v1/auth/token', headers: { Authorization: 'Basic x:y' } }).status).toBe(401);
  });
});
