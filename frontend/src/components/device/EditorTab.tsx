// Text editor of a PC: the same files that "dir", "type", "ftp" and "scp" use in the command prompt.
import { useState } from 'react';
import { FilePlus2, Save, Trash2 } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { pcFiles } from '../../engine/cli/files';
import type { Device } from '../../engine/types';
import { Button, Field, Input, Textarea, cx } from '../ui';

export function EditorTab({ dev }: { dev: Device }) {
  const touch = useSim((s) => s.touch);
  const toast = useApp((s) => s.toast);
  const files = pcFiles(dev);
  const [name, setName] = useState(files[0]?.name ?? '');
  const [text, setText] = useState(files[0]?.content ?? '');
  const open = (n: string) => {
    setName(n);
    setText(files.find((f) => f.name === n)?.content ?? '');
  };
  const known = files.find((f) => f.name === name);
  const ok = /^[\w.-]{1,40}$/.test(name);
  const save = () => {
    if (known) {
      known.content = text;
      delete known.size;
    } else files.push({ name, content: text });
    touch();
    toast(`${name} saved. See it with "dir" and "type ${name}" in the command prompt`, 'ok');
  };
  return (
    <div className="grid gap-3 text-sm sm:grid-cols-[150px_1fr]">
      <div className="space-y-1">
        {files.map((f) => (
          <button key={f.name} onClick={() => open(f.name)} className={cx('block w-full cursor-pointer truncate rounded border px-2 py-1 text-left font-mono text-xs', f.name === name ? 'border-accent' : 'border-line hover:border-accent/60')}>
            {f.name}
          </button>
        ))}
        <Button size="sm" onClick={() => (setName('new.txt'), setText(''))}>
          <FilePlus2 size={14} /> New file
        </Button>
      </div>
      <div className="space-y-2">
        <Field label="File name">
          <Input value={name} onChange={(e) => setName(e.target.value.trim())} />
        </Field>
        <Textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} className="font-mono text-xs" aria-label="Text of the file" />
        <div className="flex gap-2">
          <Button size="sm" variant="primary" disabled={!ok} onClick={save}>
            <Save size={14} /> Save
          </Button>
          <Button size="sm" variant="ghost" disabled={!known} onClick={() => (files.splice(files.indexOf(known!), 1), open(files[0]?.name ?? 'new.txt'), touch())}>
            <Trash2 size={14} /> Delete
          </Button>
        </div>
      </div>
    </div>
  );
}
