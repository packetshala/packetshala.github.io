// The list of saved tests: run one, run all one after the other, or all in the same moment.
import { useState } from 'react';
import { Check, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import { useApp, useSim } from '../../../lib/store';
import { asWanted, type FlowTest, type SavedTest, type Scenario } from '../../../engine/flow';
import { appOf } from '../../../engine/own';
import { Button, Input, Select, cx } from '../../ui';

const LABEL: Record<FlowTest['type'], string> = { ping: 'Ping', trace: 'Traceroute', http: 'Web page', dns: 'DNS', ssh: 'SSH', telnet: 'Telnet', own: 'Own packet', nbr: 'Neighbours' };
export const testText = (t: FlowTest, names: (id: string) => string) => `${t.type === 'own' ? appOf(t.own?.app ?? 'ping').label.split(' (')[0] : LABEL[t.type]}: ${names(t.from)} → ${t.to}`;

export function SavedTests({ onEdit }: { onEdit: (t: FlowTest) => void }) {
  const topo = useSim((s) => s.topo);
  useSim((s) => s.version);
  const edit = useSim((s) => s.editTests);
  const run = useSim((s) => s.runList);
  const sim = useSim((s) => s.lastTest);
  const toast = useApp((s) => s.toast);
  const list = topo.scenarios?.length ? topo.scenarios : [{ id: 'sc1', name: 'Scenario 1', tests: [] } as Scenario];
  const [at, setAt] = useState(list[0].id);
  const cur = list.find((x) => x.id === at) ?? list[0];
  const names = (id: string) => topo.devices[id]?.name ?? '?';
  const change = (fn: (s: Scenario) => void) => edit((all) => fn(all.find((x) => x.id === cur.id) ?? all[0]));
  const states = cur.tests.map(asWanted);
  const good = states.filter((x) => x).length;
  const add = (t: FlowTest) => {
    change((s) => void s.tests.push({ id: `t${Date.now().toString(36)}`, test: JSON.parse(JSON.stringify(t)) as FlowTest }));
    toast('Test saved in the list', 'ok');
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="saved-tests">
      <div className="shrink-0 space-y-1.5 border-b border-line p-2.5">
        <div className="flex gap-1.5">
          <Select value={cur.id} onChange={(e) => setAt(e.target.value)} aria-label="Scenario" className="min-w-0 flex-1">
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
          <Button size="sm" onClick={() => edit((all) => { const id = `sc${Date.now().toString(36)}`; all.push({ id, name: `Scenario ${all.length + 1}`, tests: [] }); setAt(id); })} title="Another list of tests">
            <Plus size={13} /> New list
          </Button>
          <Button size="sm" variant="ghost" onClick={() => edit((all) => { const k = all.findIndex((x) => x.id === cur.id); if (k >= 0) all.splice(k, 1); })} disabled={list.length < 2 && !cur.tests.length} aria-label="Delete this list" title="Delete this list">
            <Trash2 size={13} />
          </Button>
        </div>
        <Input value={cur.name} onChange={(e) => change((s) => void (s.name = e.target.value))} aria-label="Name of the list" className="py-1 text-xs" />
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="primary" disabled={!cur.tests.length} onClick={() => run(cur.tests, 'each')}>
            <Play size={13} /> Run all
          </Button>
          <Button size="sm" disabled={cur.tests.length < 2} onClick={() => run(cur.tests, 'together')} title="All packets start in the same moment, and you see them together">
            All at the same time
          </Button>
          <Button size="sm" disabled={!sim?.test} onClick={() => sim?.test && add(sim.test)} title="Put the last test into this list">
            <Plus size={13} /> Last test
          </Button>
        </div>
      </div>
      {!cur.tests.length ? (
        <p className="p-4 text-[13px] leading-snug text-muted">Keep the tests you need again and again. Run a test, then press <b className="text-fg">Last test</b> here. The list is saved with the project, so your students can use it too.</p>
      ) : (
        <>
          <p className="shrink-0 px-2.5 pt-2 text-xs text-muted" aria-live="polite">
            {states.some((x) => x !== undefined) ? (
              <>
                <b className={good === cur.tests.length ? 'text-ok' : 'text-fg'}>{good} of {cur.tests.length}</b> as expected
              </>
            ) : (
              'Not run yet'
            )}
          </p>
          <ul className="min-h-0 flex-1 divide-y divide-line overflow-auto px-2.5 pb-2 text-xs">
            {cur.tests.map((x, i) => (
              <Row key={x.id} x={x} n={i + 1} text={testText(x.test, names)} gone={!topo.devices[x.test.from]} onRun={() => run([x], 'each')} onEdit={() => onEdit(x.test)} onDelete={() => change((s) => void (s.tests = s.tests.filter((y) => y.id !== x.id)))} set={(p) => change((s) => void Object.assign(s.tests.find((y) => y.id === x.id)!, p))} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Row({ x, n, text, gone, onRun, onEdit, onDelete, set }: { x: SavedTest; n: number; text: string; gone: boolean; onRun: () => void; onEdit: () => void; onDelete: () => void; set: (p: Partial<SavedTest>) => void }) {
  const ok = asWanted(x);
  const icon = 'cursor-pointer rounded p-1 text-muted hover:bg-panel2 hover:text-fg';
  return (
    <li className="py-1.5">
      <div className="flex items-center gap-1.5">
        <span className={cx('grid h-5 w-5 shrink-0 place-items-center rounded-full', ok === undefined ? 'bg-panel2 text-muted' : ok ? 'bg-ok/15 text-ok' : 'bg-bad/15 text-bad')} title={ok === undefined ? 'Not run yet' : ok ? 'As expected' : 'Not as expected'}>
          {ok === undefined ? n : ok ? <Check size={13} strokeWidth={3} /> : <X size={13} strokeWidth={3} />}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium" title={text}>
          {text}
        </span>
        <button type="button" className={icon} onClick={onRun} disabled={gone} aria-label={`Run: ${text}`} title="Run">
          <Play size={13} />
        </button>
        <button type="button" className={icon} onClick={onEdit} aria-label={`Change: ${text}`} title="Open in the form">
          <Pencil size={13} />
        </button>
        <button type="button" className={icon} onClick={onDelete} aria-label={`Delete: ${text}`} title="Delete">
          <Trash2 size={13} />
        </button>
      </div>
      <div className="mt-0.5 flex items-center gap-2 pl-[26px] text-[11px]">
        <span className={cx('font-medium', !x.last ? 'text-muted' : x.last.ok ? 'text-ok' : 'text-bad')}>{gone ? 'The sender is gone' : !x.last ? '-' : x.last.ok ? 'Successful' : 'Failed'}</span>
        <label className="ml-auto flex cursor-pointer items-center gap-1 text-muted" title="For example a guest network that must not reach the server">
          <input type="checkbox" checked={!!x.fail} onChange={(e) => set({ fail: e.target.checked || undefined })} /> must fail
        </label>
        <label className="flex items-center gap-1 text-muted" title="Run this test again and again while the time runs">
          every
          <select value={x.every ?? 0} onChange={(e) => set({ every: Number(e.target.value) || undefined })} className="rounded border border-line bg-panel2 text-[11px]" aria-label="Repeat">
            <option value={0}>-</option>
            {[5, 10, 30, 60].map((s) => (
              <option key={s} value={s}>
                {s} s
              </option>
            ))}
          </select>
        </label>
      </div>
      {x.last && !x.last.ok && x.last.note && <p className="mt-0.5 line-clamp-2 pl-[26px] text-[11px] leading-snug text-muted" title={x.last.note}>{x.last.note}</p>}
    </li>
  );
}
