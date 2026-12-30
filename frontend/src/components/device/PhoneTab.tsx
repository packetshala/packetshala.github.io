// Screen and keypad of an IP phone: registration, number, calls.
import { useState } from 'react';
import { Delete, Phone, PhoneCall, PhoneOff, RotateCw } from 'lucide-react';
import { useSim } from '../../lib/store';
import { getState } from '../../engine/compute';
import { answerCall, bootPhones, dialAnalog, endCall, lineOf, phoneRegs, placeCall, voiceIf } from '../../engine/telephony';
import type { Device } from '../../engine/types';
import { loadsOf } from '../../engine/load';
import { voiceQuality } from './TrafficTab';
import { isIp } from '../../engine/ip';
import { Badge, Button, Callout, Field, Input, cx } from '../ui';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

/** phone program of a PC */
export function SoftPhone({ dev }: { dev: Device }) {
  const mutate = useSim((s) => s.mutate);
  const [ip, setIp] = useState(dev.host?.soft?.tftp ?? '');
  const on = !!dev.host?.soft?.on;
  const set = (v: { on: boolean; tftp?: string }) =>
    mutate((t) => {
      endCall(t, dev.id);
      t.devices[dev.id].host!.soft = v;
      t.rev++;
      bootPhones(t);
    });
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Call manager (TFTP server)" hint={dev.host?.tftp ? `Empty: ${dev.host.tftp} from DHCP option 150` : 'The address of the router with telephony-service'}>
          <Input value={ip} onChange={(e) => setIp(e.target.value.trim())} placeholder={dev.host?.tftp ?? '192.168.1.1'} />
        </Field>
        <Button size="sm" variant="primary" disabled={!!ip && !isIp(ip)} onClick={() => set({ on: true, tftp: ip || undefined })}>
          {on ? 'Register again' : 'Start'}
        </Button>
        {on && (
          <Button size="sm" onClick={() => set({ on: false, tftp: ip || undefined })}>
            Close program
          </Button>
        )}
      </div>
      {on && <PhoneTab dev={dev} />}
    </div>
  );
}

export function PhoneTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  const setSim = useSim((s) => s.setSim);
  useSim((s) => s.version);
  const [num, setNum] = useState('');
  const [err, setErr] = useState('');
  const reg = phoneRegs(topo).get(dev.id);
  const st = getState(topo);
  const v = voiceIf(dev);
  const call = dev.runtime.call;
  const off = st.off.has(dev.id);
  const vlan = st.voice.get(dev.id);
  const dial = () => {
    if (!num) return;
    let r: ReturnType<typeof placeCall> | undefined;
    mutate((t) => (r = placeCall(t, dev.id, num)));
    if (!r) return;
    setErr(r.ok ? '' : r.reason!);
    setSim({ title: `Call ${dev.name} → ${num}`, steps: r.steps, ok: r.ok && !r.audio, note: r.audio ?? r.reason });
  };
  const hangUp = () => {
    mutate((t) => endCall(t, dev.id));
    setErr('');
    setNum('');
  };
  const restart = () => {
    setErr('');
    mutate((t) => {
      endCall(t, dev.id);
      const d = t.devices[dev.id];
      if (d.type !== 'ipphone' && d.type !== 'homevoip') {
        t.rev++;
        return void bootPhones(t);
      }
      Object.assign(voiceIf(d), { ip: undefined, mask: undefined });
      d.host!.tftp = undefined;
      t.rev++;
      bootPhones(t);
    });
  };
  const line = off
    ? ''
    : call
      ? call.state === 'ringing'
        ? `Call from ${call.name ? `${call.name} (${call.num})` : call.num}`
        : call.state === 'calling'
          ? `Calling ${call.num} …`
          : `Connected with ${call.num}`
      : num || (reg?.registered ? (topo.devices[reg.router!.id].ios?.tel?.msg ?? 'Your current options') : v.ip ? 'Registering …' : 'Configuring IP …');
  // the voice that comes from the other phone
  const load = call?.state === 'talking' ? loadsOf(topo).flows.get(`call|${call.with}`) : undefined;
  const sound = load && voiceQuality(load);
  return (
    <div className="grid gap-4 text-sm md:grid-cols-[250px_1fr]">
      <div className="mx-auto w-[240px] rounded-2xl border border-line bg-[#2b333d] p-3 text-white shadow-md">
        <div className={cx('h-[104px] rounded-md p-2 font-mono text-[12px]', off ? 'bg-[#10151b]' : 'bg-[#cfe6ff] text-[#0b2440]')} data-testid="phone-screen">
          {!off && (
            <>
              <div className="flex justify-between font-semibold">
                <span className="truncate">{reg?.name ?? dev.name}</span>
                <span data-testid="phone-number">{reg?.number ?? '—'}</span>
              </div>
              <div className="mt-3 truncate text-[13px]">{line}</div>
              {call?.audio && call.state === 'talking' && <div className="text-[#a3131a]">no sound (see below)</div>}
              <div className="mt-2 text-[10px] opacity-70">{reg?.registered ? 'registered' : 'not registered'}</div>
            </>
          )}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {KEYS.map((k) => (
            <button key={k} disabled={off || !!call} onClick={() => setNum(num + k)} className="cursor-pointer rounded-md bg-[#4a5665] py-1.5 font-semibold hover:bg-[#5b6979] disabled:opacity-50" aria-label={`Key ${k}`}>
              {k}
            </button>
          ))}
        </div>
        <div className="mt-3 flex justify-between gap-2">
          {call?.state === 'ringing' ? (
            <Button size="sm" variant="ok" onClick={() => mutate((t) => answerCall(t, dev.id))}>
              <PhoneCall size={14} /> Answer
            </Button>
          ) : (
            <Button size="sm" variant="ok" disabled={off || !num || !!call} onClick={dial}>
              <Phone size={14} /> Call
            </Button>
          )}
          {!call && num && (
            <Button size="sm" onClick={() => (setNum(num.slice(0, -1)), setErr(''))} aria-label="Delete one digit">
              <Delete size={14} />
            </Button>
          )}
          <Button size="sm" variant="danger" disabled={!call} onClick={hangUp}>
            <PhoneOff size={14} /> End
          </Button>
        </div>
      </div>
      <div className="min-w-0 space-y-2">
        <table className="w-full text-xs">
          <tbody>
            {(
              [
                ['Status', reg?.registered ? <Badge tone="ok">registered</Badge> : <Badge tone="warn">not registered</Badge>],
                ['Number', reg?.number ?? '—'],
                ['IP address', v.ip ? `${v.ip} ${v.mask}` : 'none (DHCP)'],
                ['VLAN', dev.type === 'homevoip' ? 'the VLAN of the port' : dev.type !== 'ipphone' ? 'the data VLAN of the PC' : vlan ? `voice VLAN ${vlan} (tagged, learned from the switch with CDP)` : 'untagged (access VLAN of the port)'],
                ['Call manager', dev.host?.soft?.tftp ? dev.host.soft.tftp : dev.host?.tftp ? `${dev.host.tftp} (DHCP option 150)` : 'unknown'],
                ['MAC address', v.mac],
                ...(load && sound ? [['Voice', <span key="q" data-testid="voice-quality"><Badge tone={sound.tone}>{sound.text}</Badge> loss {(load.loss * 100).toFixed(load.loss < 0.0005 ? 0 : 1)} %, delay {load.delay < 1 ? 'under 1' : Math.round(load.delay)} ms, jitter {load.jitter < 1 ? 'under 1' : Math.round(load.jitter)} ms</span>] as const] : []),
              ] as const
            ).map(([a, b]) => (
              <tr key={a} className="border-b border-line">
                <td className="py-1 pr-3 text-muted">{a}</td>
                <td className="py-1 font-mono">{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {err && <Callout tone="bad">{err}</Callout>}
        {call?.audio && <Callout tone="warn">The call is set up, but the voice packets (RTP, UDP 16384 and higher) are lost: {call.audio}</Callout>}
        {reg?.reason && (
          <Callout tone="warn">
            <p>{reg.reason}</p>
            {reg.hint && <p className="mt-1 font-mono text-xs">{reg.hint}</p>}
          </Callout>
        )}
        <Button size="sm" onClick={restart} disabled={off}>
          <RotateCw size={13} /> Restart phone
        </Button>
        <p className="text-xs text-muted">Click the keys and Call, then open the other phone and click Answer. PacketShala simulates registration, numbers and the way of the voice packets, not the sound.</p>
      </div>
    </div>
  );
}

/** The old phone: on a Home VoIP adapter it is the handset of the adapter, on the phone network it has the number of its line. */
export function AnalogPhone({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const mutate = useSim((s) => s.mutate);
  useSim((s) => s.version);
  const [num, setNum] = useState('');
  const [err, setErr] = useState('');
  const line = lineOf(topo, dev);
  if (line?.dev.type === 'homevoip')
    return (
      <div className="space-y-3">
        <p className="text-xs text-muted">This phone hangs on {line.dev.name}, which speaks IP for it.</p>
        <PhoneTab key={line.dev.id} dev={line.dev} />
      </div>
    );
  const call = dev.runtime.call;
  return (
    <div className="mx-auto w-[240px] space-y-3 text-sm">
      <div className="rounded-2xl border border-line bg-[#5a3420] p-3 text-white shadow-md">
        <div className="mb-3 min-h-10 rounded bg-black/30 p-2 text-center font-mono text-xs" data-testid="analog-line">
          {!line ? 'no dial tone' : call ? (call.state === 'ringing' ? `it rings: ${call.num}` : call.state === 'calling' ? `calling ${call.num} …` : `talking to ${call.num}`) : num || 'dial tone'}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {KEYS.map((k) => (
            <button key={k} disabled={!line || !!call} onClick={() => setNum(num + k)} className="cursor-pointer rounded-full bg-[#ffe9d6] py-1.5 font-semibold text-[#5a3420] disabled:opacity-50" aria-label={`Key ${k}`}>
              {k}
            </button>
          ))}
        </div>
        <div className="mt-3 flex justify-between gap-2">
          {call?.state === 'ringing' ? (
            <Button size="sm" variant="ok" onClick={() => mutate((t) => answerCall(t, dev.id))}>
              <PhoneCall size={14} /> Answer
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ok"
              disabled={!num || !!call}
              onClick={() => {
                let r: ReturnType<typeof dialAnalog> | undefined;
                mutate((t) => (r = dialAnalog(t, dev.id, num)));
                setErr(r?.reason ?? '');
              }}
            >
              <Phone size={14} /> Call
            </Button>
          )}
          <Button size="sm" variant="danger" disabled={!call && !num} onClick={() => (setNum(''), setErr(''), mutate((t) => endCall(t, dev.id)))}>
            <PhoneOff size={14} /> End
          </Button>
        </div>
      </div>
      {line && <p className="text-xs text-muted">Number of this line: <b className="font-mono">{line.number ?? 'none'}</b> ({line.dev.name} {line.port})</p>}
      {!line && <Callout>Connect the phone line: to a Home VoIP adapter, or to Modem0 or Modem1 of a WAN cloud.</Callout>}
      {err && <Callout tone="bad">{err}</Callout>}
    </div>
  );
}
