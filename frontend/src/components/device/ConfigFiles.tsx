// Config tab of a router, switch or firewall: configurations as .txt files, erase, factory reset.
import { useRef, useState } from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import { getSession, useApp, useSim } from '../../lib/store';
import { download } from '../../lib/api';
import { runningConfig } from '../../engine/cli/runconfig';
import { factoryReset, loadStartup, mergeConfig, startupText } from '../../engine/configfile';
import type { Device } from '../../engine/types';
import { Button, Callout, Modal } from '../ui';

export function ConfigFiles({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  const snapshot = useSim((s) => s.snapshot);
  const toast = useApp((s) => s.toast);
  const locked = useSim((s) => s.mission?.kind === 'exam');
  const file = useRef<HTMLInputElement>(null);
  const how = useRef<'running' | 'startup'>('running');
  const [errs, setErrs] = useState<string[]>([]);
  const [reset, setReset] = useState(false);
  const save = (what: 'running' | 'startup') => {
    const text = what === 'running' ? runningConfig(dev) : startupText(dev);
    if (!text) return toast(`${dev.name} has no startup-config yet: save the configuration first.`, 'info');
    download(`${dev.name}_${what}-config.txt`, text.replace(/\n/g, '\r\n'), 'text/plain');
  };
  const pick = (w: 'running' | 'startup') => {
    how.current = w;
    file.current?.click();
  };
  const load = async (f: File) => {
    if (f.size > 1_000_000) return toast(`${f.name} is too big for a configuration.`, 'error');
    const text = await f.text();
    if (/\u0000/.test(text)) return toast(`${f.name} is not a text file.`, 'error');
    snapshot();
    const e = how.current === 'running' ? mergeConfig(topo, dev, text) : loadStartup(topo, dev, text);
    touch();
    setErrs(e);
    toast(e.length ? `${f.name}: ${e.length === 1 ? 'one line was' : `${e.length} lines were`} rejected, see below` : how.current === 'running' ? `${f.name} added to the running-config` : `${f.name} is now the startup-config of ${dev.name}. It works after the next start (reload).`, e.length ? 'error' : 'ok');
  };
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Configuration files</h4>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => save('running')} title="Save the running-config as a text file">
          <Download size={14} /> Export running-config
        </Button>
        <Button size="sm" onClick={() => save('startup')} title="Save the startup-config as a text file">
          <Download size={14} /> Export startup-config
        </Button>
        {!locked && (
          <>
            <Button size="sm" onClick={() => pick('running')} title="Run every line of a text file, as if you typed it">
              <Upload size={14} /> Merge a file
            </Button>
            <Button size="sm" onClick={() => pick('startup')} title="A text file becomes the startup-config">
              <Upload size={14} /> Load startup-config
            </Button>
            <Button size="sm" variant="danger" onClick={() => setReset(true)}>
              <RotateCcw size={14} /> Factory reset
            </Button>
          </>
        )}
      </div>
      <input
        ref={file}
        type="file"
        accept=".txt,.cfg,.conf,.text,text/plain"
        hidden
        aria-label="Configuration file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void load(f);
        }}
      />
      {errs.length > 0 && (
        <Callout tone="warn" title="Rejected lines">
          <ul className="font-mono text-xs">
            {errs.slice(0, 12).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
            {errs.length > 12 && <li>… and {errs.length - 12} more</li>}
          </ul>
        </Callout>
      )}
      <Modal open={reset} onClose={() => setReset(false)} title={`Factory reset of ${dev.name}`}>
        <p className="text-sm">
          The running-config, the startup-config and the VLANs of {dev.name} are deleted, and it starts again. Cables and modules stay. On a real device: <code>write erase</code>
          {dev.type !== 'router' && dev.type !== 'firewall' ? <>, <code>delete vlan.dat</code></> : ''} and <code>reload</code>. Undo (Ctrl+Z) brings it back.
        </p>
        <div className="mt-3 flex justify-end gap-2">
          <Button onClick={() => setReset(false)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={() => {
              snapshot();
              factoryReset(topo, dev);
              getSession(topo, dev.id);
              touch();
              setErrs([]);
              setReset(false);
              toast(`${dev.name} is as new`, 'ok');
            }}
          >
            Delete everything
          </Button>
        </div>
      </Modal>
    </section>
  );
}
