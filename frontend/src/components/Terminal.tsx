import { useEffect, useRef, useState, type CSSProperties, type ClipboardEvent, type KeyboardEvent } from 'react';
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
/** the rest of a long output, behind "--More--" */
const rest = new WeakMap<Session, string[]>();
/** a message of the device came in between: the prompt is gone until the next RETURN ("logging synchronous" writes it again) */
const bare = new WeakMap<Session, boolean>();
const MAX_LINES = 3000;
/** pause between two pieces of the text of a starting device */
const BOOT_MS = 450;

/** colours of the command line; all readable (contrast 7:1 or more) */
const LOOKS: Record<string, { name: string; bg: string; fg: string }> = {
  green: { name: 'Green on black', bg: '#000000', fg: '#3dff6e' },
  amber: { name: 'Amber on black', bg: '#120a00', fg: '#ffb429' },
  white: { name: 'White on black', bg: '#000000', fg: '#ffffff' },
  blue: { name: 'White on blue', bg: '#0b2a5b', fg: '#ffffff' },
};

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
  const during = useSim((s) => s.during);
  const [, force] = useState(0);
  const [value, setValue] = useState('');
  const [guideOn, setGuideOn] = usePref('cli.portguide', true);
  const [pages, setPages] = usePref('cli.more', true);
  const [size, setSize] = usePref('cli.size', 13);
  const [look, setLook] = usePref('cli.look', 'normal');
  const leave = useRef(false); // Ctrl+Shift+6 was pressed: the next key is x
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
  // messages the device prints by itself (links, neighbours, debug), also those from while the window was closed
  useEffect(() => {
    if (session.booting || rest.get(session)) return;
    const text = session.poll();
    if (!text) return;
    if (!session.active.isPc && !session.booting) {
      const line = session.active.syncLog;
      if (!line && value) push(session.prompt() + value);
      bare.set(session, !line);
    }
    push(text);
    flushPreamble();
    force((n) => n + 1);
  }, [version, session]);
  // "ping -t" writes a line every second
  const running = !!session.active.job;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      const text = session.poll();
      if (!text) return;
      push(text);
      force((n) => n + 1);
    }, 500);
    return () => clearInterval(t);
  }, [running, session]);
  // a starting device prints its text piece by piece
  const booting = !!session.booting;
  useEffect(() => {
    if (!booting) return;
    const t = setInterval(() => {
      const text = session.bootStep();
      if (text) push(text);
      flushPreamble();
      force((n) => n + 1);
    }, BOOT_MS);
    return () => clearInterval(t);
  }, [booting, session]);
  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
    setValue('');
  }, [deviceId, autoFocus]);

  const push = (text: string) => {
    if (!text) return;
    lines.push(...text.split('\n'));
    if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  };

  /** output of a command: a long one stops after each page, like the terminal of a router */
  const show = (text: string, paged: boolean) => {
    const l = text ? text.split('\n') : [];
    const el = scrollRef.current;
    const s = session.active;
    const own = s.termLen !== 24 ? s.termLen : Math.max(12, Math.floor((el?.clientHeight ?? 400) / (size * 1.35)) - 1);
    if (!paged || !pages || s.isPc || !own || l.length <= own) return push(text);
    push(l.slice(0, own - 1).join('\n'));
    rest.set(session, l.slice(own - 1));
  };
  /** the next page or the next line of a long output, or its end */
  const more = (k: 'page' | 'line' | 'stop') => {
    const l = rest.get(session);
    if (!l) return;
    const n = k === 'page' ? Math.max(10, Math.floor((scrollRef.current?.clientHeight ?? 400) / (size * 1.35)) - 2) : 1;
    if (k !== 'stop') push(l.splice(0, n).join('\n'));
    if (k === 'stop' || !l.length) rest.delete(session);
    force((x) => x + 1);
  };

  const run = (raw: string, echo: string, paged = true) => {
    const prompt = bare.get(session) ? '' : session.prompt();
    const rev = topo.rev;
    bare.delete(session);
    push(prompt + echo);
    let out;
    try {
      out = during(() => session.input(raw));
    } catch (e) {
      out = { text: `% Internal simulator error: ${(e as Error).message}` };
      console.error(e);
    }
    if (out.clear) lines.length = 0;
    else show(out.text, paged);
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
    if (rest.get(session)) return more(k === 'down' ? 'line' : 'stop');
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
      if (!session.active.job) push(session.prompt() + value + '^C');
      setValue('');
      const text = session.interrupt();
      if (text) push(text);
      force((n) => n + 1);
    }
  };
  /** Ctrl+Shift+6, then x: back to the first device, the Telnet or SSH connection stays open */
  const suspend = () => {
    const from = session.remote;
    if (!session.suspend()) return;
    push(`${from ? from.prompt() : ''}${value}`);
    setValue('');
    force((n) => n + 1);
  };

  const caret = (n: number) => requestAnimationFrame(() => inputRef.current?.setSelectionRange(n, n));
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const secret = session.secretInput;
    if (leave.current && e.key.length === 1) {
      leave.current = false;
      e.preventDefault();
      if (e.key.toLowerCase() === 'x') suspend();
      return;
    }
    if (e.ctrlKey && e.shiftKey && (e.code === 'Digit6' || e.key === '^')) {
      e.preventDefault();
      leave.current = !!session.remote;
      return;
    }
    if (rest.get(session)) {
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || (e.ctrlKey && e.key.toLowerCase() === 'c' && window.getSelection()?.toString())) return;
      e.preventDefault();
      more(e.key === ' ' ? 'page' : e.key === 'Enter' ? 'line' : 'stop');
      return;
    }
    if (session.active.job && !(e.ctrlKey && e.key.toLowerCase() === 'c')) return; // only Ctrl+C ends it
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
    } else if (e.ctrlKey && !e.altKey && !e.metaKey && !session.active.isPc) {
      // the editing keys of IOS
      const at = inputRef.current?.selectionStart ?? value.length;
      const k = e.key.toLowerCase();
      if (!'aebfupnkd'.includes(k) || k.length > 1 || (k === 'a' && !value)) return;
      e.preventDefault();
      if (k === 'a') caret(0);
      else if (k === 'e') caret(value.length);
      else if (k === 'b') caret(Math.max(0, at - 1));
      else if (k === 'f') caret(at + 1);
      else if (k === 'p') act('up');
      else if (k === 'n') act('down');
      else if (k === 'u') {
        setValue(value.slice(at));
        caret(0);
      } else if (k === 'k') setValue(value.slice(0, at));
      else {
        setValue(value.slice(0, at) + value.slice(at + 1));
        caret(at);
      }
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
    for (const line of parts) run(line, session.secretInput ? '' : line, false);
    setValue(last);
  };

  const secret = session.secretInput;
  const waiting = !!rest.get(session);
  // the device this terminal is talking to now (Telnet / SSH moves it to another device)
  const here = session.remote ?? session;
  const guide = !here.isPc && !!here.d && isIosDevice(here.d);

  return (
    <div
      className={cx('flex min-h-0 flex-col overflow-hidden rounded-md bg-term font-mono leading-[1.35] text-termfg', className)}
      style={{ fontSize: size, ...(LOOKS[look] ? ({ '--color-term': LOOKS[look].bg, '--color-termfg': LOOKS[look].fg } as CSSProperties) : {}) }}
      onMouseUp={() => {
        if (!window.getSelection()?.toString()) inputRef.current?.focus();
      }}
    >
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto px-3 pt-2 pb-1">
        {lines.length > 0 && <pre className="whitespace-pre-wrap [overflow-wrap:anywhere]">{lines.join('\n')}</pre>}
        <div className="flex items-baseline">
          <span className="whitespace-pre">{waiting ? <button type="button" className="bg-white/15 px-1 text-termfg" onClick={() => more('page')}>--More--</button> : bare.get(session) ? '' : session.prompt()}</span>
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
            className={cx('min-w-0 flex-1 border-0 bg-transparent p-0 font-mono text-[length:inherit] text-termfg caret-termfg outline-none', (secret || waiting) && 'text-transparent')}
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
      <div className="flex flex-wrap gap-x-3 border-t border-white/10 px-3 py-1 text-[11px] text-white/60 max-md:hidden">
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
        {!session.isPc && (
          <button
            type="button"
            className="rounded px-1 -mx-1 text-white/60 underline decoration-white/25 underline-offset-2 hover:bg-white/10 hover:text-white"
            onClick={() => {
              setPages(!pages);
              if (pages && rest.get(session)) {
                push(rest.get(session)!.join('\n'));
                rest.delete(session);
              }
            }}
            title="Long outputs stop after every page. Space: next page, Enter: next line, another key: stop. IOS command: terminal length 0"
          >
            --More--: {pages ? 'on' : 'off'}
          </button>
        )}
        <span className="flex items-center gap-1" title="Size of the letters">
          <button type="button" className="rounded px-1 text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-30" disabled={size <= 10} onClick={() => setSize(size - 1)} aria-label="Smaller letters">
            A-
          </button>
          <button type="button" className="rounded px-1 text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-30" disabled={size >= 26} onClick={() => setSize(size + 1)} aria-label="Bigger letters">
            A+
          </button>
        </span>
        <select value={LOOKS[look] ? look : 'normal'} onChange={(e) => setLook(e.target.value)} aria-label="Colours of the command line" className="cursor-pointer rounded bg-transparent text-white/60 hover:text-white">
          <option value="normal" className="bg-black text-white">Colours: normal</option>
          {Object.entries(LOOKS).map(([k, v]) => (
            <option key={k} value={k} className="bg-black text-white">
              {v.name}
            </option>
          ))}
        </select>
        <span>Enter: run</span>
        {!session.isPc && <span>?: help</span>}
        {!session.isPc && <span>Tab: complete</span>}
        <span>↑/↓: history</span>
        {!session.isPc && <span>Ctrl+Z: end</span>}
        {session.remote && !session.remote.isPc && <span>Ctrl+Shift+6, x: leave the connection open</span>}
        <span>Ctrl+L: clear</span>
        {!session.isPc && <span>Paste: runs every line</span>}
      </div>
    </div>
  );
}
