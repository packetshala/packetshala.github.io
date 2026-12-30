// The website of a server: several pages and pictures.
import { useRef, useState } from 'react';
import { ImagePlus, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../lib/store';
import { isPicture } from '../../engine/services';
import type { Device } from '../../engine/types';
import { Button, Field, Input, Textarea, Toggle, cx } from '../ui';

/** a small copy of a picture: it is saved inside the project */
async function shrink(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 480 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

export function WebFiles({ dev, bump }: { dev: Device; bump: () => void }) {
  const h = dev.services!.http;
  const toast = useApp((s) => s.toast);
  const pick = useRef<HTMLInputElement>(null);
  const [cur, setCur] = useState('index.html');
  const [add, setAdd] = useState('');
  const files = h.files ?? [];
  const f = files.find((x) => x.name === cur);
  const taken = (n: string) => n === 'index.html' || files.some((x) => x.name.toLowerCase() === n.toLowerCase());
  const page = add && !add.includes('.') ? `${add}.html` : add;
  const upload = async (file: File | undefined) => {
    if (!file) return;
    const name = `${file.name.replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '-').slice(0, 30) || 'photo'}.jpg`;
    if (taken(name)) return toast(`There is already a file ${name}`, 'error');
    try {
      const content = await shrink(file);
      h.files = [...files, { name, content }];
      setCur(name);
      bump();
    } catch {
      toast('This file is no picture that the browser can read', 'error');
    }
  };
  return (
    <div className="space-y-3">
      <Toggle checked={h.https} onChange={(v) => ((h.https = v), bump())} label="HTTPS (port 443) also enabled" />
      <div className="flex flex-wrap gap-1.5">
        {['index.html', ...files.map((x) => x.name)].map((n) => (
          <button key={n} onClick={() => setCur(n)} className={cx('cursor-pointer rounded border px-2 py-1 font-mono text-xs', n === cur ? 'border-accent' : 'border-line hover:border-accent/60')}>
            {n}
          </button>
        ))}
      </div>
      {f && isPicture(f.name) ? (
        <img src={f.content.startsWith('data:image/') ? f.content : ''} alt={f.name} className="max-h-52 rounded border border-line bg-white" />
      ) : (
        <Field label={`${cur} (HTML)`}>
          <Textarea rows={9} value={f ? f.content : h.page} onChange={(e) => (f ? (f.content = e.target.value) : (h.page = e.target.value), bump())} className="font-mono text-xs" />
        </Field>
      )}
      {f && (
        <Button size="sm" variant="ghost" onClick={() => ((h.files = files.filter((x) => x !== f)), setCur('index.html'), bump())}>
          <Trash2 size={13} /> Delete {f.name}
        </Button>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="New page">
          <Input value={add} onChange={(e) => setAdd(e.target.value.trim())} placeholder="about.html" />
        </Field>
        <Button size="sm" disabled={!/^[\w-]+\.html?$/i.test(page) || taken(page)} onClick={() => ((h.files = [...files, { name: page, content: `<h1>${page.replace(/\.html?$/i, '')}</h1>\n<p><a href="index.html">Home</a></p>` }]), setCur(page), setAdd(''), bump())}>
          <Plus size={14} /> Add page
        </Button>
        <Button size="sm" onClick={() => pick.current?.click()}>
          <ImagePlus size={14} /> Add picture
        </Button>
        <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => (void upload(e.target.files?.[0]), (e.target.value = ''))} data-testid="web-picture" />
      </div>
      <p className="text-xs text-muted">
        Link: <span className="font-mono">{'<a href="about.html">About</a>'}</span>, picture: <span className="font-mono">{'<img src="photo.jpg">'}</span>. Scripts do not run.
      </p>
    </div>
  );
}
