// Smart things: the window of a thing, the IoT Monitor of a PC or phone (with rules), the IoT
// service of a gateway or server, and the room (temperature, smoke, light).
import { useState } from 'react';
import { Footprints, Hand, LogOut, Plus, Trash2, CloudSun } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { appRequest } from '../../engine/sim';
import { brief, ENV, envOf, IOT_PORT, kindOf, measureThings, newEnv, OPS, roomLight, setThing, thingRegs, thingsAt, touchThing, type Prop } from '../../engine/things';
import { isIp } from '../../engine/ip';
import { newId } from '../../engine/devices';
import type { Device, IotRule, ThingVal } from '../../engine/types';
import { DeviceIcon, iconOf } from '../DeviceIcon';
import { Badge, Button, Callout, Field, Input, Modal, Select, Tabs, Toggle } from '../ui';

function Control({ dev, p, set }: { dev: Device; p: Prop; set: (v: ThingVal) => void }) {
  const v = dev.thing!.v[p.id];
  if (p.read)
    return (
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted">{p.label}</span>
        <b className="font-mono">{p.type === 'switch' ? (v ? 'yes' : 'no') : `${v} ${p.unit ?? ''}`}</b>
      </div>
    );
  if (p.type === 'switch') return <Toggle checked={!!v} onChange={set} label={p.label} />;
  if (p.type === 'choice')
    return (
      <div className="flex items-center gap-1" role="group" aria-label={p.label}>
        {p.options!.map((o) => (
          <Button key={o} size="sm" variant={o === v ? 'primary' : 'default'} onClick={() => set(o)}>
            {o}
          </Button>
        ))}
      </div>
    );
  if (p.type === 'number')
    return (
      <label className="flex items-center gap-2">
        <span className="text-muted">{p.label}</span>
        <input type="range" min={p.min} max={p.max} value={Number(v)} onChange={(e) => set(Number(e.target.value))} className="w-40 accent-[var(--c-accent)]" aria-label={p.label} />
        <b className="font-mono">
          {v} {p.unit}
        </b>
      </label>
    );
  return <div className="rounded bg-[#20331f] p-2 font-mono text-[#b7f5a0]">{String(v) || ' '}</div>;
}
function useSetter() {
  const mutate = useSim((s) => s.mutate);
  const toast = useApp((s) => s.toast);
  return (d: Device, prop: string, v: ThingVal) => {
    let err: string | undefined;
    mutate((t) => {
      err = setThing(t.devices[d.id], prop, v);
      measureThings(t);
    });
    if (err) toast(err, 'error');
  };
}

export function ThingTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  useSim((s) => s.version);
  const set = useSetter();
  const k = kindOf(dev)!;
  const reg = thingRegs(topo).get(dev.id);
  const r = dev.iotReg;
  const [f, setF] = useState({ ip: r?.ip ?? '', user: r?.user ?? '', pw: r?.pw ?? '' });
  return (
    <div className="grid gap-4 text-sm sm:grid-cols-2">
      <div className="space-y-3">
        <div className="flex items-center gap-4">
          <DeviceIcon {...iconOf(dev)} size={76} />
          <div>
            <div className="font-semibold">{k.label}</div>
            <div className="text-lg font-bold" data-testid="thing-state">
              {brief(dev)}
            </div>
          </div>
        </div>
        <p className="text-xs text-muted">{k.about}</p>
        {k.props.map((p) => (
          <Control key={p.id} dev={dev} p={p} set={(v) => set(dev, p.id, v)} />
        ))}
        {k.id === 'motion' && (
          <Button size="sm" onClick={() => mutate((t) => touchThing(t, t.devices[dev.id], 5))}>
            <Footprints size={14} /> Walk by
          </Button>
        )}
        {k.id === 'button' && (
          <Button size="sm" onClick={() => mutate((t) => touchThing(t, t.devices[dev.id], 2))}>
            <Hand size={14} /> Press
          </Button>
        )}
        {k.id === 'webcam' && !!dev.thing!.v.on && (
          <svg viewBox="0 0 200 110" className="w-full rounded" role="img" aria-label="Picture of the room">
            <rect width="200" height="110" fill={roomLight(topo) > 25 ? '#d9e4ee' : '#1c2430'} />
            <rect y="80" width="200" height="30" fill="#9b7653" />
            <rect x="20" y="20" width="45" height="35" fill="#8ecdf5" stroke="#fff" strokeWidth="3" />
            <rect x="110" y="55" width="60" height="28" rx="5" fill="#7b5bd6" />
            {envOf(topo).smoke > 10 && <rect width="200" height="110" fill="#777" opacity={Math.min(0.8, envOf(topo).smoke / 100)} />}
          </svg>
        )}
      </div>
      {!k.part && (
        <div className="space-y-3">
          <Field label="Registers at">
            <Select className="w-full" value={r?.to ?? 'gateway'} onChange={(e) => mutate((t) => void (t.devices[dev.id].iotReg = { ...t.devices[dev.id].iotReg, to: e.target.value as 'gateway' }))}>
              <option value="gateway">Home gateway</option>
              <option value="server">IoT server</option>
            </Select>
          </Field>
          {r?.to === 'server' && (
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2">
                <Field label="Server IP address">
                  <Input value={f.ip} onChange={(e) => setF({ ...f, ip: e.target.value.trim() })} placeholder="192.168.1.10" />
                </Field>
              </div>
              <Field label="User name">
                <Input value={f.user} onChange={(e) => setF({ ...f, user: e.target.value.trim() })} placeholder="admin" />
              </Field>
              <Field label="Password">
                <Input value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} placeholder="admin" />
              </Field>
              <Button size="sm" variant="primary" disabled={!isIp(f.ip)} onClick={() => mutate((t) => void (t.devices[dev.id].iotReg = { to: 'server', ...f }))}>
                Connect
              </Button>
            </div>
          )}
          {reg?.ok ? <Callout tone="ok">Registered at {reg.server!.name}. Open the IoT Monitor of a PC (Tools) or phone to use it.</Callout> : <Callout tone="warn">Not registered: {reg?.why}</Callout>}
        </div>
      )}
      {k.part && <Callout>Connect its pin with an IoT cable to a board (MCU or SBC). The program of the board {k.io === 'out' ? 'switches it' : 'reads it'}.</Callout>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// monitor
// ---------------------------------------------------------------------------
export function IotMonitor({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  const setSim = useSim((s) => s.setSim);
  useSim((s) => s.version);
  const set = useSetter();
  const [f, setF] = useState({ ip: dev.host?.gateway ?? '', user: 'admin', pw: 'admin' });
  const [login, setLogin] = useState<{ server: string; user: string } | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<'things' | 'rules'>('things');
  const server = login ? topo.devices[login.server] : undefined;
  // the connection is tested again whenever the network changes
  const alive = !!server?.iot?.on && appRequest(topo, dev.id, f.ip, 'tcp', IOT_PORT, 'MQTT', { commit: false }).device === server;
  const go = () => {
    let r: ReturnType<typeof appRequest> | undefined;
    mutate((t) => (r = appRequest(t, dev.id, f.ip, 'tcp', IOT_PORT, 'MQTT')));
    setSim({ title: `IoT Monitor ${dev.name} → ${f.ip}`, steps: r!.steps, ok: r!.ok, note: r!.reason });
    if (!r!.ok) return setErr(r!.reason ?? 'no answer');
    if (!r!.device?.iot?.on) return setErr(`${r!.device?.name} has no IoT service`);
    if (!r!.device.iot.users.some((u) => u.name === f.user && u.pw === f.pw)) return setErr('Wrong user name or password.');
    setErr('');
    setLogin({ server: r!.device.id, user: f.user });
  };
  if (!login || !server || !alive)
    return (
      <form className="mx-auto max-w-72 space-y-3 text-sm" onSubmit={(e) => (e.preventDefault(), go())}>
        <Field label="Home gateway or IoT server">
          <Input value={f.ip} onChange={(e) => setF({ ...f, ip: e.target.value.trim() })} placeholder="192.168.25.1" />
        </Field>
        <Field label="User name">
          <Input value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} />
        </Field>
        <Field label="Password">
          <Input type="password" value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} />
        </Field>
        {(err || (login && !alive)) && <Callout tone="bad">{err || 'The connection to the server is lost.'}</Callout>}
        <Button type="submit" variant="primary" disabled={!isIp(f.ip)}>
          Log in
        </Button>
        <p className="text-xs text-muted">At the start: admin / admin.</p>
      </form>
    );
  const list = thingsAt(topo, server, login.user);
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center gap-2">
        <Badge tone="ok">
          {server.name}, {login.user}
        </Badge>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setLogin(null)}>
          <LogOut size={13} /> Log out
        </Button>
      </div>
      <Tabs tabs={[{ id: 'things', label: `Things (${list.length})` }, { id: 'rules', label: `Rules (${server.iot!.rules.length})` }]} value={tab} onChange={setTab} />
      {tab === 'things' && !list.length && <Callout>No thing is registered here. Open a thing: it shows why. A smart thing joins the Wi-Fi &quot;HomeGateway&quot; by itself.</Callout>}
      {tab === 'things' && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {list.map((d) => (
            <li key={d.id} className="flex items-start gap-3 rounded-md border border-line p-2.5" data-testid="monitor-thing">
              <DeviceIcon {...iconOf(d)} size={38} />
              <div className="min-w-0 flex-1 space-y-1.5">
                <b className="block truncate">{d.name}</b>
                {kindOf(d) ? kindOf(d)!.props.map((p) => <Control key={p.id} dev={d} p={p} set={(v) => set(d, p.id, v)} />) : <span className="text-muted">Board</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {tab === 'rules' && <Rules server={server} things={list.filter((d) => d.thing)} />}
    </div>
  );
}

const ruleText = (r: IotRule, name: (id: string) => string) => `if ${r.if.map((c) => `${name(c.dev)} ${c.prop} ${c.op} ${c.val}`).join(r.any ? ' or ' : ' and ')} then ${r.then.map((a) => `${name(a.dev)} ${a.prop} = ${a.val}`).join(', ')}`;
function Rules({ server, things }: { server: Device; things: Device[] }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  const [edit, setEdit] = useState<IotRule | null>(null);
  const name = (id: string) => topo.devices[id]?.name ?? '(deleted)';
  const change = (f: (l: IotRule[]) => void) => mutate((t) => f(t.devices[server.id].iot!.rules));
  const outs = things.filter((d) => kindOf(d)!.props.some((p) => !p.read));
  const fresh = (): IotRule => {
    const a = things.find((d) => kindOf(d)!.props[0].read) ?? things[0];
    const b = outs[0];
    return { id: newId(topo, 'r'), name: `Rule ${server.iot!.rules.length + 1}`, on: true, if: [cond(a)], then: [act(b)] };
  };
  return (
    <div className="space-y-2">
      {server.iot!.rules.map((r) => (
        <div key={r.id} className="flex items-center gap-2 rounded-md border border-line p-2" data-testid="rule">
          <Toggle checked={r.on} onChange={(v) => change((l) => void (l.find((x) => x.id === r.id)!.on = v))} label="" />
          <button className="min-w-0 flex-1 cursor-pointer text-left" onClick={() => setEdit(JSON.parse(JSON.stringify(r)))}>
            <b>{r.name}</b> {r.active && r.on && <Badge tone="ok">active</Badge>}
            <span className="block text-xs text-muted">{ruleText(r, name)}</span>
          </button>
          <Button size="sm" variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => change((l) => void l.splice(l.findIndex((x) => x.id === r.id), 1))}>
            <Trash2 size={13} />
          </Button>
        </div>
      ))}
      <Button size="sm" disabled={!things.length || !outs.length} onClick={() => setEdit(fresh())}>
        <Plus size={13} /> New rule
      </Button>
      {!outs.length && <p className="text-xs text-muted">A rule needs a thing that can be switched, for example a lamp.</p>}
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Rule" wide>
        {edit && (
          <RuleForm
            r={edit}
            set={setEdit}
            things={things}
            outs={outs}
            save={() => {
              change((l) => {
                const i = l.findIndex((x) => x.id === edit.id);
                if (i < 0) l.push(edit);
                else l[i] = edit;
              });
              setEdit(null);
            }}
          />
        )}
      </Modal>
    </div>
  );
}
const first = (p: Prop): ThingVal => (p.type === 'switch' ? true : p.type === 'choice' ? p.options![p.options!.length - 1] : p.type === 'number' ? 30 : '');
const cond = (d: Device) => {
  const p = kindOf(d)!.props[0];
  return { dev: d.id, prop: p.id, op: p.type === 'number' ? '>' : '=', val: first(p) };
};
const act = (d: Device) => {
  const p = kindOf(d)!.props.find((x) => !x.read)!;
  return { dev: d.id, prop: p.id, val: first(p) };
};
function RuleForm({ r, set, things, outs, save }: { r: IotRule; set: (r: IotRule) => void; things: Device[]; outs: Device[]; save: () => void }) {
  const line = (x: { dev: string; prop: string; op?: string; val: ThingVal }, list: Device[], put: (y: typeof x) => void, del?: () => void, isAct?: boolean) => {
    const d = list.find((t) => t.id === x.dev);
    const props = d ? kindOf(d)!.props.filter((p) => !isAct || !p.read) : [];
    const p = props.find((q) => q.id === x.prop);
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Select value={x.dev} aria-label="Thing" onChange={(e) => put({ ...x, ...(isAct ? act(list.find((t) => t.id === e.target.value)!) : cond(list.find((t) => t.id === e.target.value)!)) })}>
          {!d && <option value={x.dev}>(not registered)</option>}
          {list.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
        <Select value={x.prop} aria-label="Value of the thing" onChange={(e) => put({ ...x, prop: e.target.value, val: first(props.find((q) => q.id === e.target.value)!) })}>
          {props.map((q) => (
            <option key={q.id} value={q.id}>
              {q.label}
            </option>
          ))}
        </Select>
        {isAct ? (
          <span>=</span>
        ) : (
          <Select value={x.op} aria-label="Compare" onChange={(e) => put({ ...x, op: e.target.value })}>
            {(p?.type === 'number' ? OPS : OPS.slice(0, 2)).map((o) => (
              <option key={o}>{o}</option>
            ))}
          </Select>
        )}
        {p?.type === 'number' ? (
          <div className="w-24">
            <Input type="number" aria-label="Number" value={String(x.val)} onChange={(e) => put({ ...x, val: Number(e.target.value) })} />
          </div>
        ) : p?.type === 'text' ? (
          <div className="w-40">
            <Input aria-label="Text" value={String(x.val)} onChange={(e) => put({ ...x, val: e.target.value })} />
          </div>
        ) : (
          <Select value={String(x.val)} aria-label="State" onChange={(e) => put({ ...x, val: p?.type === 'choice' ? e.target.value : e.target.value === 'true' })}>
            {(p?.type === 'choice' ? p.options! : ['true', 'false']).map((o) => (
              <option key={o} value={o}>
                {p?.type === 'choice' ? o : o === 'true' ? 'yes' : 'no'}
              </option>
            ))}
          </Select>
        )}
        {del && (
          <Button size="sm" variant="ghost" onClick={del} aria-label="Remove this line">
            <Trash2 size={13} />
          </Button>
        )}
      </div>
    );
  };
  const put = <T,>(l: T[], i: number, x: T) => l.map((y, k) => (k === i ? x : y));
  return (
    <div className="space-y-3 text-sm">
      <Field label="Name">
        <Input value={r.name} onChange={(e) => set({ ...r, name: e.target.value.slice(0, 40) })} />
      </Field>
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 font-semibold">
          If
          <Select value={r.any ? 'any' : 'all'} aria-label="All or one" onChange={(e) => set({ ...r, any: e.target.value === 'any' || undefined })}>
            <option value="all">all of these are true</option>
            <option value="any">one of these is true</option>
          </Select>
        </div>
        {r.if.map((c, i) => (
          <div key={i}>{line(c, things, (x) => set({ ...r, if: put(r.if, i, x as IotRule['if'][0]) }), r.if.length > 1 ? () => set({ ...r, if: r.if.filter((_, k) => k !== i) }) : undefined)}</div>
        ))}
        <Button size="sm" onClick={() => set({ ...r, if: [...r.if, cond(things[0])] })}>
          <Plus size={13} /> Condition
        </Button>
      </div>
      <div className="space-y-1.5">
        <div className="font-semibold">Then</div>
        {r.then.map((c, i) => (
          <div key={i}>{line(c, outs, (x) => set({ ...r, then: put(r.then, i, x as IotRule['then'][0]) }), r.then.length > 1 ? () => set({ ...r, then: r.then.filter((_, k) => k !== i) }) : undefined, true)}</div>
        ))}
        <Button size="sm" onClick={() => set({ ...r, then: [...r.then, act(outs[0])] })}>
          <Plus size={13} /> Action
        </Button>
      </div>
      <p className="text-xs text-muted">The server looks at its rules every second. While the conditions are true, the actions stay in force. To switch something back, make a second rule.</p>
      <Button variant="primary" disabled={!r.name.trim()} onClick={save}>
        Save
      </Button>
    </div>
  );
}

/** the IoT service of a gateway or server: users, and what is registered */
export function IotService({ dev, bump }: { dev: Device; bump: () => void }) {
  const topo = useSim((s) => s.topo);
  const iot = dev.iot!;
  const [f, setF] = useState({ name: '', pw: '' });
  const list = iot.on ? thingsAt(topo, dev) : [];
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">Smart things register here (MQTT, TCP {IOT_PORT}). Users see and switch them in the IoT Monitor of a PC or phone.</p>
      <table className="w-full max-w-md text-xs">
        <tbody>
          {iot.users.map((u, i) => (
            <tr key={u.name} className="border-b border-line">
              <td className="py-1 font-mono">{u.name}</td>
              <td className="py-1">
                <Input value={u.pw} aria-label={`Password of ${u.name}`} onChange={(e) => ((u.pw = e.target.value), bump())} />
              </td>
              <td className="py-1 text-right">
                {iot.users.length > 1 && (
                  <Button size="sm" variant="ghost" aria-label={`Delete ${u.name}`} onClick={() => (iot.users.splice(i, 1), bump())}>
                    <Trash2 size={13} />
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!dev.wrouter && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="User name">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.trim() })} />
          </Field>
          <Field label="Password">
            <Input value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} />
          </Field>
          <Button size="sm" disabled={!f.name || !f.pw || iot.users.some((u) => u.name === f.name)} onClick={() => (iot.users.push(f), setF({ name: '', pw: '' }), bump())}>
            <Plus size={13} /> Add user
          </Button>
        </div>
      )}
      <div>
        <b>Registered things:</b> {list.length ? list.map((d) => d.name).join(', ') : 'none'}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// the room
// ---------------------------------------------------------------------------
export function EnvButton() {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  useSim((s) => s.version);
  const [open, setOpen] = useState(false);
  if (!Object.values(topo.devices).some((d) => d.thing)) return null;
  const e = envOf(topo);
  return (
    <div className="relative">
      <Button size="sm" variant={open ? 'primary' : 'default'} onClick={() => setOpen(!open)} title="The room of the smart things: temperature, smoke, light, water" aria-label="Room" className="h-full">
        <CloudSun size={13} /> <span className="max-xl:hidden">{Math.round(e.temp)} °C</span>
      </Button>
      {open && (
        <div className="absolute top-full right-0 z-20 mt-1 w-72 space-y-2 rounded-md border border-line bg-panel p-3 text-xs shadow-lg" data-testid="room">
          <div className="font-semibold">Room of the smart things</div>
          {ENV.map((x) => (
            <label key={x.id} className="grid grid-cols-[88px_1fr_52px] items-center gap-2">
              <span className="text-muted">{x.label}</span>
              <input
                type="range"
                min={x.min}
                max={x.max}
                value={e[x.id]}
                aria-label={x.label}
                className="accent-[var(--c-accent)]"
                onChange={(ev) =>
                  mutate((t) => {
                    const n = (t.env ??= newEnv(t.time ?? 0));
                    n[x.id] = Number(ev.target.value);
                    if (x.id === 'temp' || x.id === 'humidity') n.out[x.id] = n[x.id];
                    measureThings(t);
                  })
                }
              />
              <b className="text-right font-mono">
                {Math.round(e[x.id] * 10) / 10} {x.unit}
              </b>
            </label>
          ))}
          <p className="text-muted">Temperature and humidity that you set are also the weather outside. Heaters, fans, open windows and fire change the room second by second.</p>
          <Button size="sm" onClick={() => mutate((t) => (void delete t.env, measureThings(t)))}>
            Normal day
          </Button>
        </div>
      )}
    </div>
  );
}
