// Two computers, one network: the window with the two codes.
import { useState } from 'react';
import { Copy, Users } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { host, hostAnswer, join, stop, useMulti } from '../../lib/multiuser';
import { Button, Callout, Field, Input, Modal, Textarea, Toggle } from '../ui';

export function MultiuserButton() {
  const m = useMulti();
  const mission = useSim((s) => s.mission);
  const profile = useApp((s) => s.profile);
  const toast = useApp((s) => s.toast);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<'host' | 'join' | null>(null);
  const [name, setName] = useState(profile.name || '');
  const [far, setFar] = useState(false);
  const [text, setText] = useState('');
  if (mission && m.state === 'off') return null;
  const go = (f: Promise<void>) =>
    f
      .then(() => setText(''))
      .catch((e) => {
        useMulti.setState({ busy: false });
        toast((e as Error).message, 'error');
      });
  const back = () => {
    if (m.state !== 'on') stop();
    setSide(null);
    setText('');
  };
  const copy = () =>
    navigator.clipboard
      .writeText(m.code)
      .then(() => toast('Code copied', 'ok'))
      .catch(() => toast('The code could not be copied: select it and press Ctrl+C.', 'error'));
  const mine = (
    <div>
      <Textarea readOnly rows={3} value={m.code} onFocus={(e) => e.target.select()} aria-label="Your code" className="font-mono !text-[11px] break-all" />
      <Button size="sm" className="mt-1" onClick={copy}>
        <Copy size={13} /> Copy code
      </Button>
    </div>
  );
  return (
    <>
      <Button size="sm" variant={m.state === 'on' ? 'primary' : 'default'} onClick={() => setOpen(true)} title="Multiuser: connect your network with the network of a friend on another computer">
        <Users size={14} /> <span className="max-xl:hidden">{m.state === 'on' ? m.peer : 'Multiuser'}</span>
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Multiuser: two computers, one network">
        <div className="space-y-3 text-sm">
          {m.state === 'on' ? (
            <>
              <Callout tone="ok">Connected with {m.peer}.</Callout>
              <p>The network of {m.peer} is the violet cloud on your canvas. Double-click it, then connect a cable from your device to one inside. Ping, routing protocols, web pages, e-mail and Telnet work across it.</p>
              <p className="text-muted">Everybody sets up the own devices. To change a device of the other side use Telnet or SSH, like in real life.</p>
              <div className="flex justify-end">
                <Button variant="danger" onClick={() => (stop(), setSide(null))}>
                  Disconnect
                </Button>
              </div>
            </>
          ) : !side ? (
            <>
              <p>Connect your network with the network of a friend. Both need PacketShala open. You send each other two codes, for example by chat.</p>
              <Field label="Your name (the other user sees it)">
                <Input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Toggle checked={far} onChange={setFar} label="We are not in the same Wi-Fi or LAN" />
              {far && <p className="text-xs text-muted">Then PacketShala asks a public server of Google (STUN) for your Internet address and puts it into the code. It does not work through every router or company network. Both of you must switch this on.</p>}
              <div className="flex gap-2">
                <Button variant="primary" onClick={() => (setSide('host'), go(host(name, far)))}>
                  Start and make a code
                </Button>
                <Button onClick={() => setSide('join')}>I have got a code</Button>
              </div>
              <p className="text-xs text-muted">The two computers talk directly with each other, encrypted. Connect only with people you know: they see your network with its passwords, and can change it.</p>
            </>
          ) : side === 'host' ? (
            <>
              <b>1. Send this code to the other user</b>
              {m.busy ? <p className="text-muted">Making the code…</p> : m.code && mine}
              <b className="block">2. Paste the answer of the other user</b>
              <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-label="Answer code" className="font-mono !text-[11px] break-all" placeholder="PS-B-…" />
              <div className="flex justify-between gap-2">
                <Button onClick={back}>Back</Button>
                <Button variant="primary" disabled={!text.trim() || m.busy || m.state === 'waiting'} onClick={() => go(hostAnswer(text))}>
                  {m.state === 'waiting' ? 'Connecting…' : 'Connect'}
                </Button>
              </div>
            </>
          ) : (
            <>
              <b>1. Paste the code that you have got</b>
              <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-label="Code of the other user" className="font-mono !text-[11px] break-all" placeholder="PS-A-…" disabled={m.state === 'waiting'} />
              {m.state === 'waiting' && !!m.code && (
                <>
                  <b className="block">2. Send this answer back</b>
                  {mine}
                  <p className="text-muted">Waiting until the other user pastes it…</p>
                </>
              )}
              <div className="flex justify-between gap-2">
                <Button onClick={back}>Back</Button>
                {m.state !== 'waiting' && (
                  <Button variant="primary" disabled={!text.trim() || m.busy} onClick={() => go(join(name, text, far))}>
                    {m.busy ? 'Making the answer…' : 'Make the answer'}
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
