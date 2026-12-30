// Parts of "My labs" for teachers: name of the student, password, rules, results of a class.
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Download, Eye, KeyRound, Trash2, Upload, XCircle } from 'lucide-react';
import { useApp, useSim } from '../lib/store';
import { passes } from '../engine/devices';
import { download } from '../lib/api';
import { startOwnLab } from '../lib/missions';
import type { OwnLab } from '../engine/ownlab';
import { cloneTopology } from '../engine/scenario';
import { gradeResult, hidePassword, LOCKS, parseResult, resultsCsv, rightPassword, seedOf, varyMap, varyNets, type Graded, type LabResult, type Lock } from '../engine/teacher';
import { Badge, Button, Callout, Card, Field, Input, Modal, Select, Toggle, cx } from '../components/ui';

export const asksName = (l: OwnLab) => !!(l.ask || l.vary?.length);

/** starts a lab; asks for the name first if the lab wants it */
export function StartDialog({ id, lab, onClose }: { id: number; lab: OwnLab; onClose: () => void }) {
  const nav = useNavigate();
  const profile = useApp((s) => s.profile);
  const [name, setName] = useState(profile.name || '');
  const [roll, setRoll] = useState('');
  const go = () => startOwnLab(id, lab, { name: name.trim(), roll: roll.trim() }) && nav('/simulator');
  const ok = name.trim().length > 1;
  return (
    <Modal open onClose={onClose} title={lab.title}>
      <div className="space-y-3">
        <Field label="Your name">
          <Input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Roll number (if you have one)">
          <Input value={roll} maxLength={30} onChange={(e) => setRoll(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok && go()} />
        </Field>
        <p className="text-xs text-muted">
          They go into your result file for the teacher and nowhere else.
          {lab.vary?.length ? ' Your IP addresses depend on them, so write them the way your teacher knows them.' : ''}
        </p>
        <LabFacts lab={lab} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ok} onClick={go}>
            Start
          </Button>
        </div>
      </div>
    </Modal>
  );
}
export function LabFacts({ lab }: { lab: OwnLab }) {
  const max = lab.checks.reduce((n, c) => n + (c.pts ?? 1), 0);
  return (
    <div className="flex flex-wrap gap-1.5 text-xs">
      {!!max && <Badge>{max} points</Badge>}
      {!!lab.minutes && <Badge tone="warn">{lab.minutes} minutes</Badge>}
      {lab.test && <Badge tone="warn">test: one submission</Badge>}
      {!!lab.vary?.length && <Badge>own addresses</Badge>}
      {lab.locks?.map((k) => (
        <Badge key={k}>off: {LOCKS[k].toLowerCase()}</Badge>
      ))}
    </div>
  );
}

/** labs whose password has been typed since the program was started */
const open = new Set<string>();
export const isOpen = (l: OwnLab) => !l.pass || open.has(l.pass);
export function PasswordCard({ lab, onOpen }: { lab: OwnLab; onOpen: () => void }) {
  const [pw, setPw] = useState('');
  const [bad, setBad] = useState(false);
  const go = async () => {
    if (await rightPassword(pw, lab.pass!)) {
      open.add(lab.pass!);
      onOpen();
    } else setBad(true);
  };
  return (
    <Card title={`"${lab.title}" is protected`}>
      <p className="mb-2 text-sm">Type the password of the teacher to change this lab. To do the lab you need no password: go back and press Start.</p>
      <div className="flex gap-2">
        <Input type="password" value={pw} autoFocus aria-label="Password of the teacher" onChange={(e) => (setPw(e.target.value), setBad(false))} onKeyDown={(e) => e.key === 'Enter' && void go()} />
        <Button variant="primary" onClick={() => void go()} disabled={!pw}>
          <KeyRound size={14} /> Open
        </Button>
      </div>
      {bad && <p className="mt-1.5 text-sm text-bad">This password is wrong.</p>}
    </Card>
  );
}

export function RulesCard({ lab, change }: { lab: OwnLab; change: (p: Partial<OwnLab>) => void }) {
  const toast = useApp((s) => s.toast);
  const nets = useMemo(() => varyNets(lab), [lab]);
  const [pw, setPw] = useState('');
  const devs = Object.values(lab.start.devices).filter((d) => !passes(d.type));
  const flip = <T,>(l: T[] | undefined, x: T): T[] | undefined => {
    const n = l?.includes(x) ? l.filter((y) => y !== x) : [...(l ?? []), x];
    return n.length ? n : undefined;
  };
  const sample = varyMap({ ...lab, vary: lab.vary }, seedOf('Asha', '12'));
  return (
    <Card title="5. Rules for students" className="mt-4">
      <div className="space-y-4 text-sm" data-testid="lab-rules">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Time limit in minutes (empty: none)" hint="When the time is up, the work is submitted.">
            <Input type="number" min={1} max={600} value={lab.minutes ?? ''} onChange={(e) => change({ minutes: Number(e.target.value) >= 1 ? Math.min(600, Math.round(Number(e.target.value))) : undefined })} />
          </Field>
          <Field label="After a check the student sees">
            <Select className="w-full" value={lab.feedback ?? 'all'} onChange={(e) => change({ feedback: e.target.value === 'all' ? undefined : (e.target.value as 'score') })}>
              <option value="all">every check, right or wrong</option>
              <option value="score">only the points</option>
              <option value="none">nothing</option>
            </Select>
          </Field>
          <div className="space-y-2 pt-5">
            <Toggle checked={!!lab.test} onChange={(v) => change({ test: v || undefined, ...(v ? { ask: true } : {}) })} label="Test: submit only once, no solution" />
            <Toggle checked={!!lab.ask} onChange={(v) => change({ ask: v || undefined })} label="Ask for name and roll number" />
          </div>
        </div>
        <div>
          <b>The student cannot</b>
          <div className="mt-1 grid gap-1.5 md:grid-cols-2">
            {(Object.keys(LOCKS) as Lock[]).map((k) => (
              <Toggle key={k} checked={!!lab.locks?.includes(k)} onChange={() => change({ locks: flip(lab.locks, k) })} label={LOCKS[k]} />
            ))}
          </div>
        </div>
        <div>
          <b>Closed devices</b> <span className="text-muted">(their window does not open)</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {devs.map((d) => (
              <button key={d.id} type="button" aria-pressed={!!lab.closed?.includes(d.id)} onClick={() => change({ closed: flip(lab.closed, d.id) })} className={cx('cursor-pointer rounded-full border px-2.5 py-0.5 text-xs', lab.closed?.includes(d.id) ? 'border-accent bg-accent/15 text-accent' : 'border-line hover:border-accent')}>
                {d.name}
              </button>
            ))}
          </div>
        </div>
        <div>
          <b>Own addresses for every student</b>
          <p className="text-xs text-muted">Choose networks: everybody gets another third number in them, so nobody can copy. It is changed in the network, the task and the checks. Test the lab after that.</p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5">
            {nets.map((n) => (
              <Toggle key={n} checked={!!lab.vary?.includes(n)} onChange={() => change({ vary: flip(lab.vary, n) })} label={`${n}.x${sample[n] ? ` (Asha 12 gets ${sample[n]}.x)` : ''}`} />
            ))}
            {!nets.length && <span className="text-muted">No network with the mask 255.255.255.0 or longer in this lab.</span>}
          </div>
        </div>
        <div>
          <b>Password of the teacher</b> {lab.pass && <Badge tone="ok">set</Badge>}
          <p className="text-xs text-muted">Without it nobody can open this lab in the editor, and the checks are not readable text in the file. It cannot stop an expert who takes the program apart. If you forget it, it cannot be found again.</p>
          <div className="mt-1 flex max-w-md gap-2">
            <Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={lab.pass ? 'New password' : 'Password'} aria-label="New password of the teacher" />
            <Button
              disabled={pw.length < 4}
              title="At least 4 characters"
              onClick={() =>
                void hidePassword(pw).then((pass) => {
                  open.add(pass);
                  change({ pass });
                  setPw('');
                  toast('Password set', 'ok');
                })
              }
            >
              Set
            </Button>
            {lab.pass && (
              <Button variant="ghost" onClick={() => change({ pass: undefined })}>
                Remove
              </Button>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

export function ResultsCard({ lab, change }: { lab: OwnLab; change: (p: Partial<OwnLab>) => void }) {
  const toast = useApp((s) => s.toast);
  const nav = useNavigate();
  const file = useRef<HTMLInputElement>(null);
  const [show, setShow] = useState<{ r: LabResult; g: Graded } | null>(null);
  const rows = useMemo(() => (lab.results ?? []).map((r) => ({ r, g: gradeResult(lab, r) })).sort((a, b) => a.r.roll.localeCompare(b.r.roll, undefined, { numeric: true }) || a.r.name.localeCompare(b.r.name)), [lab]);
  const add = async (fs: File[]) => {
    const all = [...(lab.results ?? [])];
    let n = 0;
    for (const f of fs) {
      try {
        const r = f.size < 20_000_000 ? parseResult(JSON.parse(await f.text())) : null;
        if (!r) throw new Error('is not a result file');
        if (r.uid !== lab.uid) throw new Error(`belongs to another lab ("${r.title}")`);
        const i = all.findIndex((x) => x.name === r.name && x.roll === r.roll);
        // the same student again: the newer file counts
        if (i < 0) all.push(r);
        else if (r.end >= all[i].end) all[i] = r;
        n++;
      } catch (e) {
        toast(`${f.name} ${e instanceof SyntaxError ? 'is not a result file' : (e as Error).message}`, 'error');
      }
    }
    if (n) {
      change({ results: all });
      toast(`${n} result${n === 1 ? '' : 's'} imported`, 'ok');
    }
  };
  const openNet = (r: LabResult) => {
    const s = useSim.getState();
    if (s.dirty && Object.keys(s.topo.devices).length && !confirm('The simulator has a network with changes that are not saved. Open the network of the student anyway?')) return;
    s.load(cloneTopology(r.net), { projectId: null, projectName: `${r.name}: ${lab.title}`, mission: null });
    nav('/simulator');
  };
  const avg = rows.length ? rows.reduce((n, x) => n + (x.g.max ? x.g.score / x.g.max : 0), 0) / rows.length : 0;
  return (
    <Card
      title={`6. Results of the students (${rows.length})`}
      className="mt-4"
      actions={
        <div className="flex gap-1.5">
          {!!rows.length && (
            <Button size="sm" onClick={() => download(`${lab.title.replace(/[^\w.-]+/g, '_')}_results.csv`, `\uFEFF${resultsCsv(rows)}`, 'text/csv')} title="A table for Excel or Google Sheets">
              <Download size={13} /> Table (CSV)
            </Button>
          )}
          <Button size="sm" variant="primary" onClick={() => file.current?.click()}>
            <Upload size={13} /> Import result files
          </Button>
        </div>
      }
    >
      <input
        ref={file}
        type="file"
        multiple
        accept=".json,application/json"
        hidden
        data-testid="result-files"
        onChange={(e) => {
          const f = [...(e.target.files ?? [])];
          e.target.value = '';
          if (f.length) void add(f);
        }}
      />
      {!rows.length ? (
        <p className="text-sm text-muted">The students press "Save result file" and send you the file. Import all files here together. PacketShala checks every network again on your computer, so changed points in a file do not count.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="results">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-1">Roll number</th>
                <th>Name</th>
                <th>Points</th>
                <th>Minutes</th>
                <th>Hints</th>
                <th>Submitted</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={`${x.r.roll}|${x.r.name}`} className="border-t border-line">
                  <td className="py-1.5">{x.r.roll}</td>
                  <td className="font-medium">{x.r.name}</td>
                  <td>
                    <b>{x.g.score}</b> / {x.g.max} {x.g.differs && <Badge tone="bad">the file said {x.r.score}</Badge>} {x.r.late && <Badge tone="warn">time was up</Badge>}
                  </td>
                  <td>{Math.round((x.r.end - x.r.start) / 6000) / 10}</td>
                  <td>{x.r.hints}</td>
                  <td>{new Date(x.r.end).toLocaleString()}</td>
                  <td className="text-right whitespace-nowrap">
                    <Button size="sm" variant="ghost" onClick={() => setShow(x)} aria-label={`Checks of ${x.r.name}`}>
                      <Eye size={13} /> Checks
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openNet(x.r)} aria-label={`Network of ${x.r.name}`}>
                      Network
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={`Delete the result of ${x.r.name}`} onClick={() => confirm(`Delete the result of ${x.r.name}?`) && change({ results: lab.results!.filter((r) => r !== x.r) })}>
                      <Trash2 size={13} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted">Average: {Math.round(avg * 100)} %</p>
        </div>
      )}
      {show && (
        <Modal open onClose={() => setShow(null)} title={`${show.r.name}: ${show.g.score} of ${show.g.max} points`} wide>
          {show.g.differs && <Callout tone="warn">The file said {show.r.score} of {show.r.max}. That happens when you changed the lab after the student did it, or when somebody changed the file.</Callout>}
          <ul className="mt-2 space-y-1.5">
            {show.g.checks.map((c, i) => (
              <li key={i} className="flex gap-2 text-sm">
                {c.pass ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-bad" />}
                <div>
                  {c.label} <span className="text-muted">({c.pts === 1 ? '1 point' : `${c.pts} points`})</span>
                  {!c.pass && c.detail && <div className="text-xs text-muted">{c.detail}</div>}
                </div>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </Card>
  );
}
