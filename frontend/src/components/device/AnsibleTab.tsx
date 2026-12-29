// Ansible control node: two files (inventory and playbook) and the output of a run.
import { useEffect, useRef, useState } from 'react';
import { FlaskConical, Play, RefreshCw } from 'lucide-react';
import { useSim } from '../../lib/store';
import { dryRun, makeInventory, PLAYBOOKS, runPlaybook } from '../../engine/ansible';
import { pcFiles, putFile } from '../../engine/cli/files';
import type { Device } from '../../engine/types';
import { Button, Callout, Field, Select, Textarea } from '../ui';

const INV = 'hosts.ini';
const BOOK = 'site.yml';

export function AnsibleTab({ dev }: { dev: Device }) {
  const topo = useSim((s) => s.topo);
  const touch = useSim((s) => s.touch);
  const mutate = useSim((s) => s.mutate);
  useSim((s) => s.version);
  const [res, setRes] = useState<{ text: string; ok: boolean; dry: boolean } | null>(null);
  const outRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    outRef.current?.scrollIntoView({ block: 'start' }); // the two files above are long: show the result
  }, [res]);
  const read = (n: string) => pcFiles(dev).find((f) => f.name === n)?.content;
  const inv = read(INV) ?? makeInventory(topo, dev.id);
  const book = read(BOOK) ?? PLAYBOOKS[0].text;
  const save = (n: string, text: string) => {
    putFile(pcFiles(dev), n, text);
    touch();
  };
  const run = (dry: boolean) => {
    save(INV, inv);
    save(BOOK, book);
    if (dry) return setRes({ ...dryRun(topo, dev.id, inv, book), dry });
    let r = { text: '', ok: false };
    mutate((t) => {
      r = runPlaybook(t, dev.id, inv, book);
      t.rev++;
    });
    setRes({ ...r, dry });
  };
  if (dev.host?.os !== 'linux' && dev.host?.os !== 'macos')
    return (
      <Callout title="Ansible control node">
        Ansible runs on Linux or macOS, not directly on Windows. Choose Linux in the Config tab of this PC (Operating system), then open this tab again.
      </Callout>
    );
  return (
    <div className="space-y-3 text-sm">
      <Callout tone="info">
        Ansible needs no agent on the devices: it logs in with <b>SSH</b> and types the commands. So every router and switch needs an IP address, <span className="font-mono">ip domain-name</span>, an RSA key, a user and <span className="font-mono">transport input ssh</span>. PacketShala runs a small part of Ansible on the simulated devices.
      </Callout>
      <Field label={`Inventory (${INV}): which devices, and how to log in`}>
        <Textarea rows={11} spellCheck={false} value={inv} onChange={(e) => save(INV, e.target.value)} className="font-mono text-xs" />
      </Field>
      <Button size="sm" onClick={() => save(INV, makeInventory(topo, dev.id))} title="Write the inventory again from the devices on the canvas">
        <RefreshCw size={13} /> Fill from this network
      </Button>
      <Field label={`Playbook (${BOOK}): what to do`}>
        <Textarea
          rows={16}
          spellCheck={false}
          value={book}
          onChange={(e) => save(BOOK, e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Tab' || e.shiftKey) return;
            e.preventDefault(); // YAML does not allow tabs
            const t = e.currentTarget;
            const at = t.selectionStart;
            save(BOOK, `${book.slice(0, at)}  ${book.slice(t.selectionEnd)}`);
            requestAnimationFrame(() => t.setSelectionRange(at + 2, at + 2));
          }}
          className="font-mono text-xs"
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" onClick={() => run(false)}>
          <Play size={13} /> Run playbook
        </Button>
        <Button size="sm" onClick={() => run(true)} title="ansible-playbook --check: shows what would change and changes nothing">
          <FlaskConical size={13} /> Check only
        </Button>
        <Select value="" onChange={(e) => save(BOOK, PLAYBOOKS.find((p) => p.id === e.target.value)!.text)} aria-label="Example playbooks">
          <option value="" disabled>
            Load an example...
          </option>
          {PLAYBOOKS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </Select>
      </div>
      {res && (
        <div ref={outRef}>
          <div className="mb-1 text-xs text-muted">
            <span className="font-mono">
              ansible-playbook -i {INV} {BOOK}
              {res.dry ? ' --check' : ''}
            </span>{' '}
            · {res.dry ? 'nothing was changed' : res.ok ? 'finished' : 'finished with errors'}
          </div>
          <pre tabIndex={0} className="max-h-96 overflow-auto rounded bg-term p-2 font-mono text-xs whitespace-pre-wrap text-termfg">{res.text}</pre>
        </div>
      )}
      <p className="text-xs text-muted">Modules here: ios_command, ios_config (lines, parents, src, save_when), ios_vlans, ios_hostname, ios_facts, ios_ping and debug. Also vars, loop, when, register, and {'{{ variables }}'}. In the terminal: ansible-playbook -i {INV} {BOOK}</p>
    </div>
  );
}
