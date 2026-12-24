import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { getSession, useSim } from '../lib/store';
import { usePhone } from '../lib/usePhone';
import { usePref } from '../lib/prefs';
import type { Session } from '../engine/cli/session';
import { isIosDevice } from '../engine/devices';
import { PortGuide } from './PortGuide';
import { cx } from './ui';

// Scrollback per session: it survives switching between devices and tabs, and starts empty when another network is opened.
const buffers = new WeakMap<Session, string[]>();
const histPos = new WeakMap<Session, number>();
const shownPrompt = new WeakMap<Session, unknown>();
const MAX_LINES = 3000;

const KEYS = [
  { id: 'tab', label: 'Tab', name: 'Tab: complete', ios: false },
  { id: 'help', label: '?', name: 'Help', ios: true },
  { id: 'up', label: '↑', name: 'Previous command', ios: false },
  { id: 'down', label: '↓', name: 'Next command', ios: false },
  { id: 'end', label: '^Z', name: 'Ctrl+Z: end', ios: true },
  { id: 'stop', label: '^C', name: 'Ctrl+C: stop', ios: false },
] as const;

export function Terminal({ deviceId, className, autoFocus = true }: { deviceId: string; className?: string; autoFocus?: boolean }) {
  const topo = useSim((s) => s.topo);
  const version = useSim((s) => s.version);
  const touch = useSim((s) => s.touch);
  const setSim = useSim((s) => s.setSim);
  const [, force] = useState(0);
  const [value, setValue] = useState('');
  const [guideOn, setGuideOn] = usePref('cli.portguide', true);
  const phone = usePhone();
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const session = getSession(topo, deviceId);

  if (!buffers.has(session)) {
    const start = session.start();
    buffers.set(session, start ? start.split('\n') : []);
  }
  const lines = buffers.get(session)!;

  // print text that precedes an interactive prompt ("User Access Verification") once
  const flushPreamble = () => {
    const s = session.remote ?? session;
    const p = s.pending[s.pending.length - 1];
    if (p && shownPrompt.get(session) !== p) {
      shownPrompt.set(session, p);
      const pre = session.promptPreamble();
      if (pre) lines.push(...pre.split('\n'));
    }
  };
  flushPreamble();

  useEffect(() => {
    scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight);
  });
  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
    setValue('');
  }, [deviceId, autoFocus]);

  const push = (text: string) => {
    if (!text) return;
    lines.push(...text.split('\n'));
    if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  };

  const run = (raw: string, echo: string) => {
    const prompt = session.prompt();
    const rev = topo.rev;
    push(prompt + echo);
    let out;
    try {
      out = session.input(raw);
    } catch (e) {
      out = { text: `% Internal simulator error: ${(e as Error).message}` };
      console.error(e);
    }
    if (out.clear) lines.length = 0;
    else push(out.text);
    const s = session.remote ?? session;
    const sim = s.lastSim ?? session.lastSim;
    if (sim) {
      setSim(sim);
      s.lastSim = null;
      session.lastSim = null;
    }
    if (topo.rev !== rev || sim) touch();
    flushPreamble();
    histPos.set(session, -1);
    setValue(out.refill ?? '');
    force((n) => n + 1);
  };

  const helpOk = () => !session.secretInput && !session.isPc && session.pending.length === 0 && !session.remote?.pending.length;
  /** The special keys; phones have buttons for them. */
  const act = (k: 'help' | 'tab' | 'up' | 'down' | 'end' | 'stop') => {
    if (k === 'help') {
      if (helpOk()) run(value + '?', value + '?');
    } else if (k === 'tab') {
      const c = session.complete(value);
      if (c) setValue(c);
    } else if (k === 'up' || k === 'down') {
      const h = (session.remote ?? session).history;
      if (!h.length) return;
      let p = histPos.get(session) ?? -1;
      if (k === 'up') p = p < 0 ? h.length - 1 : Math.max(0, p - 1);
      else p = p < 0 ? -1 : p + 1 >= h.length ? -1 : p + 1;
      histPos.set(session, p);
      setValue(p < 0 ? '' : h[p]);
    } else if (k === 'end') {
      if (!session.isPc) run('end', '^Z');
    } else {
      push(session.prompt() + value + '^C');
      setValue('');
      force((n) => n + 1);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const secret = session.secretInput;
    if (e.key === 'Enter') {
      e.preventDefault();
      run(value, secret ? '' : value);
    } else if (e.key === '?' && helpOk()) {
      e.preventDefault();
      act('help');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      act('tab');
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      act(e.key === 'ArrowUp' ? 'up' : 'down');
    } else if (e.ctrlKey && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      act('end');
    } else if (e.ctrlKey && (e.key === 'c' || e.key === 'C') && !window.getSelection()?.toString()) {
      e.preventDefault();
      act('stop');
    } else if (e.ctrlKey && (e.key === 'l' || e.key === 'L')) {
      e.preventDefault();
      lines.length = 0;
      force((n) => n + 1);
    }
  };

  // Pasting several lines runs them one by one, like a real terminal (and Packet Tracer):
  // every complete line is executed, a last line without a line break stays on the prompt.
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!/\r?\n/.test(text) || session.secretInput) return;
    e.preventDefault();
    const parts = text.replace(/\t/g, ' ').split(/\r?\n/);
    const last = parts.pop() ?? '';
    parts[0] = value + parts[0];
    for (const line of parts) run(line, session.secretInput ? '' : line);
    setValue(last);
  };

  const secret = session.secretInput;
  void version;
  // the device this terminal is talking to now (Telnet / SSH moves it to another device)
  const here = session.remote ?? session;
  const guide = !here.isPc && !!here.d && isIosDevice(here.d);

  return (
    <div
      className={cx('flex min-h-0 flex-col overflow-hidden rounded-md bg-term font-mono text-[13px] leading-[1.35] text-termfg', className)}
      onMouseUp={() => {
        if (!window.getSelection()?.toString()) inputRef.current?.focus();
      }}
    >
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto px-3 pt-2 pb-1">
        {lines.length > 0 && <pre className="whitespace-pre-wrap [overflow-wrap:anywhere]">{lines.join('\n')}</pre>}
        <div className="flex items-baseline">
          <span className="whitespace-pre">{session.prompt()}</span>
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onKey}
            onPaste={onPaste}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            aria-label="Command line"
            type={secret ? 'password' : 'text'}
            className={cx('min-w-0 flex-1 border-0 bg-transparent p-0 font-mono text-[13px] text-termfg caret-termfg outline-none', secret && 'text-transparent')}
          />
        </div>
      </div>
      {guide && guideOn && <PortGuide topo={topo} deviceId={here.deviceId} mode={here.mode} ifaces={here.ifaces} />}
      {phone && (
        <div className="flex gap-1.5 border-t border-white/10 px-2 py-1.5">
          {KEYS.filter((k) => !session.isPc || !k.ios).map((k) => (
            // keep the focus in the command line, so the keyboard of the phone stays open
            <button key={k.id} type="button" className="flex-1 rounded border border-white/15 bg-white/5 py-1.5 text-[13px] text-white/80 active:bg-white/20" onPointerDown={(e) => e.preventDefault()} onClick={() => act(k.id)} aria-label={k.name}>
              {k.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-x-3 border-t border-white/10 px-3 py-1 text-[11px] text-white/45 max-md:hidden">
        {guide && (
          <button
            type="button"
            className="rounded px-1 -mx-1 text-white/60 underline decoration-white/25 underline-offset-2 hover:bg-white/10 hover:text-white"
            onClick={() => setGuideOn(!guideOn)}
            title="The line above the keys says where each port's cable goes (PacketShala help, not part of IOS)"
          >
            Port guide: {guideOn ? 'on' : 'off'}
          </button>
        )}
        <span>Enter: run</span>
        {!session.isPc && <span>?: help</span>}
        {!session.isPc && <span>Tab: complete</span>}
        <span>↑/↓: history</span>
        {!session.isPc && <span>Ctrl+Z: end</span>}
        <span>Ctrl+L: clear</span>
        {!session.isPc && <span>Paste: runs every line</span>}
      </div>
    </div>
  );
}
