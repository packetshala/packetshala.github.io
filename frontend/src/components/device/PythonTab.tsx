// Python on a board, a PC or a server: files, editor, Run, and the output.
import { useEffect, useRef, useState } from 'react';
import { FilePlus2, Play, Save, Square, Trash2 } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { pcFiles } from '../../engine/cli/files';
import { answerInput, clearConsole, runPythonOn, stopPython, useConsole } from '../../lib/python';
import { EXAMPLES } from '../../data/pyexamples';
import type { Device } from '../../engine/types';
import { Button, Input, Select } from '../ui';

export function PythonTab({ dev }: { dev: Device }) {
  const touch = useSim((s) => s.touch);
  useSim((s) => s.version);
  const toast = useApp((s) => s.toast);
  const con = useConsole((s) => s.by[dev.id]);
  const files = pcFiles(dev);
  const py = files.filter((f) => f.name.endsWith('.py'));
  const [name, setName] = useState(dev.board?.run ?? py[0]?.name ?? 'main.py');
  const [text, setText] = useState(files.find((f) => f.name === name)?.content ?? '');
  const [answer, setAnswer] = useState('');
  const out = useRef<HTMLPreElement>(null);
  const known = files.find((f) => f.name === name);
  const dirty = text !== (known?.content ?? '');
  useEffect(() => {
    if (out.current) out.current.scrollTop = out.current.scrollHeight;
  }, [con?.text]);
  const open = (n: string) => (setName(n), setText(files.find((f) => f.name === n)?.content ?? ''));
  const okName = /^[A-Za-z_][\w-]{0,30}\.py$/.test(name);
  const save = () => {
    if (known) (known.content = text), delete known.size;
    else files.push({ name, content: text });
    touch();
  };
  const examples = EXAMPLES.filter((x) => (dev.board ? x.board : !x.board) && (!x.net || !dev.board || dev.board.net));
  return (
    <div className="flex h-full min-h-[360px] flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-1.5">
        {con?.running ? (
          <Button size="sm" variant="danger" onClick={() => stopPython(dev.id, '\n(stopped)\n')}>
            <Square size={13} /> Stop
          </Button>
        ) : (
          <Button size="sm" variant="ok" disabled={!okName || !text.trim()} onClick={() => (save(), clearConsole(dev.id), runPythonOn(dev.id, name))}>
            <Play size={13} /> Run
          </Button>
        )}
        <Select value={py.some((f) => f.name === name) ? name : ''} aria-label="File" onChange={(e) => e.target.value && open(e.target.value)}>
          {!py.some((f) => f.name === name) && <option value="">{name} (new)</option>}
          {py.map((f) => (
            <option key={f.name}>{f.name}</option>
          ))}
        </Select>
        <div className="w-32">
          <Input value={name} onChange={(e) => setName(e.target.value.trim())} className="font-mono" aria-label="File name" />
        </div>
        <Button size="sm" disabled={!okName || !dirty} onClick={() => (save(), toast(`${name} saved`, 'ok'))}>
          <Save size={13} /> Save
        </Button>
        <Button
          size="sm"
          onClick={() => {
            let n = 1;
            while (files.some((f) => f.name === `program${n}.py`)) n++;
            setName(`program${n}.py`);
            setText('');
          }}
        >
          <FilePlus2 size={13} /> New
        </Button>
        <Button size="sm" variant="ghost" disabled={!known} aria-label="Delete the file" onClick={() => (files.splice(files.indexOf(known!), 1), open(files.find((f) => f.name.endsWith('.py'))?.name ?? 'main.py'), touch())}>
          <Trash2 size={13} />
        </Button>
        <Select
          value=""
          aria-label="Examples"
          onChange={(e) => {
            const x = EXAMPLES.find((y) => y.name === e.target.value);
            if (x) setName(x.name), setText(x.code);
          }}
        >
          <option value="">Examples ...</option>
          {examples.map((x) => (
            <option key={x.name} value={x.name}>
              {x.title}
            </option>
          ))}
        </Select>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        aria-label="Python program"
        className="min-h-[170px] flex-1 resize-y rounded-md border border-line bg-panel2 p-2 font-mono text-[12.5px] leading-snug whitespace-pre outline-none focus:border-accent"
        onKeyDown={(e) => {
          // Tab writes four spaces; Enter keeps the indent, one more after ":"
          const t = e.currentTarget;
          const [a, b] = [t.selectionStart, t.selectionEnd];
          const put = (x: string) => {
            e.preventDefault();
            t.setRangeText(x, a, b, 'end');
            setText(t.value);
          };
          if (e.key === 'Tab' && !e.shiftKey) put('    ');
          else if (e.key === 'Enter' && !e.ctrlKey) {
            const line = t.value.slice(t.value.lastIndexOf('\n', a - 1) + 1, a);
            put(`\n${/^ */.exec(line)![0]}${/:\s*(#.*)?$/.test(line) ? '    ' : ''}`);
          }
        }}
      />
      <pre ref={out} tabIndex={0} className="h-36 shrink-0 overflow-auto rounded-md bg-term p-2 font-mono text-xs whitespace-pre-wrap text-termfg" data-testid="py-out" aria-label="Output">
        {con?.text || (con?.running ? '' : 'The output comes here.')}
      </pre>
      {con?.ask && (
        <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), answerInput(dev.id, answer), setAnswer(''))}>
          <Input autoFocus value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder={con.ask.prompt || 'input()'} aria-label="Input for the program" />
          <Button type="submit" size="sm">
            Enter
          </Button>
        </form>
      )}
      <p className="text-xs text-muted">{dev.board ? 'Modules: gpio, time, json, math, random' : 'Modules: netmiko, requests, json, re, time, math, random'}{dev.board?.net ? ', requests, netmiko' : ''}. Python 3 language without pip. sleep() follows the clock of the network, so Fast forward works. (Python by Skulpt, MIT licence.)</p>
    </div>
  );
}
