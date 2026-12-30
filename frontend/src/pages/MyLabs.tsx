// "My labs": labs that the user makes, or gets as a file from a teacher or a friend.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Copy, Download, FlaskConical, Play, Plus, Trash2, Upload, Wand2, Wrench, XCircle } from 'lucide-react';
import { useApp, useSim } from '../lib/store';
import { api } from '../lib/api';
import { startOwnLab } from '../lib/missions';
import { buildSlot, createLab, exportLab, importLab, labFromSimulator, listLabs, loadLab, updateLab, type SavedLab } from '../lib/ownlabs';
import { solutionText, suggestChecks, testOwnLab, type LabTest, type OwnLab, type Suggestion } from '../engine/ownlab';
import { checkLabel, type Check } from '../engine/checks';
import { isHostType, isIosDevice } from '../engine/devices';
import { isIp } from '../engine/ip';
import { isIp6 } from '../engine/ip6';
import type { Device, Topology } from '../engine/types';
import { Badge, Button, Callout, Card, Empty, Field, Input, Modal, PageHeader, Select, Tabs, Textarea, cx } from '../components/ui';
import { StatusIcon } from './Labs';
import { asksName, isOpen, LabFacts, PasswordCard, ResultsCard, RulesCard, StartDialog } from './LabTeacher';
import { newUid } from '../engine/ownlab';

export function LabTabs({ value }: { value: 'all' | 'my' }) {
  const nav = useNavigate();
  return (
    <div className="mb-4">
      <Tabs
        value={value}
        onChange={(v) => nav(v === 'my' ? '/labs/my' : '/labs')}
        tabs={[
          { id: 'all', label: 'PacketShala labs' },
          { id: 'my', label: 'My labs' },
        ]}
      />
    </div>
  );
}

const size = (t?: Topology) => (t ? `${Object.keys(t.devices).length} devices, ${t.links.length} links` : 'not made yet');

export function MyLabsPage() {
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const progress = useApp((s) => s.labs);
  const devices = useSim((s) => Object.keys(s.topo.devices).length);
  const [list, setList] = useState<SavedLab[] | null>(null);
  const [err, setErr] = useState('');
  const [share, setShare] = useState<SavedLab | null>(null);
  const [begin, setBegin] = useState<SavedLab | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const refresh = useCallback(() => {
    listLabs()
      .then(setList)
      .catch((e) => setErr(e.message));
  }, []);
  useEffect(refresh, [refresh]);
  const say = (e: unknown) => toast((e as Error).message, 'error');
  const make = () =>
    labFromSimulator()
      .then((id) => nav(`/labs/make/${id}`))
      .catch(say);
  return (
    <div className="mx-auto max-w-6xl p-6">
      <PageHeader
        icon={<FlaskConical size={20} />}
        title="My labs"
        subtitle="Make your own labs from any network. PacketShala checks the work, also for your students and friends."
        actions={
          <>
            <Button onClick={() => file.current?.click()}>
              <Upload size={15} /> Import a lab file
            </Button>
            <Button variant="primary" onClick={make} disabled={!devices} title={devices ? 'The network that is open in the simulator becomes the start of the lab' : 'Build a network in the simulator first'}>
              <Plus size={15} /> Make a lab from the simulator
            </Button>
          </>
        }
      />
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        data-testid="lab-file"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            const r = await importLab(await f.text());
            toast(`Lab "${r.lab.title}" imported`, 'ok');
            refresh();
          } catch (x) {
            say(x);
          }
        }}
      />
      <LabTabs value="my" />
      {err && <Callout tone="bad">{err}</Callout>}
      {list?.length === 0 && (
        <Card title="How it works">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm">
            <li>
              Build the network in the <Link className="text-accent underline" to="/simulator">simulator</Link>, the way the student should get it. For a troubleshooting lab: with the mistake in it.
            </li>
            <li>
              Press <b>Make a lab</b> (also in the bar of the simulator) and write the title and the steps.
            </li>
            <li>Solve the lab once yourself. PacketShala compares both networks and suggests the checks.</li>
            <li>
              Press <b>Share</b> and send the file. The others open it here with <b>Import a lab file</b>, in the Windows app or in the browser.
            </li>
          </ol>
        </Card>
      )}
      <div className="space-y-2">
        {list?.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-panel px-4 py-3" data-testid="own-lab">
            <StatusIcon s={progress[`own-${s.id}`]?.status} />
            <div className="min-w-0 flex-1 basis-60">
              <div className="flex flex-wrap items-center gap-2 font-medium">
                {s.lab.title} <Badge>{s.lab.level}</Badge>
              </div>
              <div className="line-clamp-2 text-xs text-muted">{s.lab.objective || 'No objective yet.'}</div>
              <div className="text-xs text-muted">
                {size(s.lab.start)}, {s.lab.checks.length} checks
              </div>
              <LabFacts lab={s.lab} />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" onClick={() => nav(`/labs/make/${s.id}`)}>
                <Wrench size={13} /> Edit
              </Button>
              <Button size="sm" onClick={() => setShare(s)}>
                <Download size={13} /> Share
              </Button>
              <Button size="sm" title="Copy" aria-label="Copy the lab" onClick={() => createLab({ ...s.lab, title: `${s.lab.title} (copy)`, uid: newUid(), results: undefined }).then(refresh, say)}>
                <Copy size={13} />
              </Button>
              <Button size="sm" variant="danger" title="Delete" aria-label="Delete the lab" onClick={() => confirm(`Delete the lab "${s.lab.title}"?`) && api.deleteProject(s.id).then(refresh, say)}>
                <Trash2 size={13} />
              </Button>
              <Button size="sm" variant="primary" onClick={() => (asksName(s.lab) ? setBegin(s) : startOwnLab(s.id, s.lab) && nav('/simulator'))}>
                <Play size={13} /> Start
              </Button>
            </div>
          </div>
        ))}
      </div>
      <ShareDialog lab={share?.lab ?? null} onClose={() => setShare(null)} />
      {begin && <StartDialog id={begin.id} lab={begin.lab} onClose={() => setBegin(null)} />}
    </div>
  );
}

function ShareDialog({ lab, onClose }: { lab: OwnLab | null; onClose: () => void }) {
  if (!lab) return null;
  const save = (students: boolean) => {
    void exportLab(lab, students);
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={`Share "${lab.title}"`}>
      <p className="mb-3 text-sm">The lab is saved as one file. Send it by mail, chat or your class page. It opens in the Windows app and in the browser: Labs → My labs → Import a lab file.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => save(true)}>
          <Download size={14} /> For students (no solution)
        </Button>
        <Button onClick={() => save(false)} disabled={!isOpen(lab)} title={isOpen(lab) ? undefined : 'Open the lab with Edit first: it needs the password of the teacher'}>
          <Download size={14} /> Complete, with the solution
        </Button>
      </div>
      <p className="mt-3 text-xs text-muted">{lab.pass ? 'With your password the checks are not readable text in the student file.' : 'The student file still holds the checks (PacketShala needs them), so somebody who opens the file with a text editor can read them. A teacher password (rules of the lab) hides them.'}</p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// the editor
// ---------------------------------------------------------------------------
export function LabMaker() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const [lab, setLab] = useState<OwnLab | null>(null);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(true);
  const [suggest, setSuggest] = useState<Suggestion[] | null>(null);
  const [test, setTest] = useState<LabTest | null>(null);
  const [share, setShare] = useState(false);
  const [begin, setBegin] = useState(false);
  const [, again] = useState(0);
  const latest = useRef<OwnLab | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    loadLab(id)
      .then((l) => {
        latest.current = l;
        setLab(l);
      })
      .catch((e) => setErr((e as Error).message));
  }, [id]);
  const flush = useCallback(async () => {
    if (timer.current === undefined) return;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (latest.current) await updateLab(id, latest.current);
    setSaved(true);
  }, [id]);
  useEffect(() => () => void flush().catch(() => undefined), [flush]);
  const change = (p: Partial<OwnLab>) => {
    const n = { ...latest.current!, ...p };
    latest.current = n;
    setLab(n);
    setTest(null);
    setSaved(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush().catch((e) => toast(`Could not save: ${(e as Error).message}`, 'error')), 500);
  };

  if (err) return <div className="p-6">{err}</div>;
  if (!lab) return null;
  if (!isOpen(lab))
    return (
      <div className="mx-auto max-w-xl p-6">
        <Link to="/labs/my" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
          <ArrowLeft size={14} /> My labs
        </Link>
        <PasswordCard lab={lab} onOpen={() => again((n) => n + 1)} />
      </div>
    );
  const go = async (slot: 'start' | 'finish') => {
    const s = useSim.getState();
    if (s.dirty && Object.keys(s.topo.devices).length && !confirm('The simulator has a network with changes that are not saved. Open the lab network anyway?')) return;
    await flush();
    buildSlot(id, latest.current!, slot);
    nav('/simulator');
  };
  const find = () => setSuggest(suggestChecks(lab.start, lab.finish!).filter((s) => !lab.checks.some((c) => same(c, s.check))));
  return (
    <div className="mx-auto max-w-5xl p-6">
      <Link to="/labs/my" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft size={14} /> My labs
      </Link>
      <PageHeader
        icon={<Wrench size={20} />}
        title={lab.title || 'Lab'}
        subtitle={saved ? 'All changes are saved.' : 'Saving…'}
        actions={
          <>
            <Button onClick={() => setTest(testOwnLab(lab))}>
              <CheckCircle2 size={15} /> Test the lab
            </Button>
            <Button onClick={() => flush().then(() => setShare(true))}>
              <Download size={15} /> Share
            </Button>
            <Button variant="primary" onClick={() => flush().then(() => (asksName(latest.current!) ? setBegin(true) : startOwnLab(id, latest.current!) && nav('/simulator')))}>
              <Play size={15} /> Try it as a student
            </Button>
          </>
        }
      />
      {test && <TestResult test={test} />}
      <Card title="1. Networks">
        <div className="grid gap-3 md:grid-cols-2">
          <Slot title="Start network" text="What the student gets. Every device that a check uses must be in it." info={size(lab.start)}>
            <Button size="sm" onClick={() => go('start')}>
              <Wrench size={13} /> Change it in the simulator
            </Button>
          </Slot>
          <Slot title="Finished network" text="The same network, solved by you. It proves that the lab can be solved, and PacketShala finds the checks with it." info={size(lab.finish)}>
            <Button size="sm" variant={lab.finish ? 'default' : 'primary'} onClick={() => go('finish')}>
              <Wrench size={13} /> {lab.finish ? 'Change it in the simulator' : 'Solve the lab in the simulator'}
            </Button>
          </Slot>
        </div>
      </Card>
      <Card title="2. Task" className="mt-4">
        <div className="grid gap-3">
          <div className="grid gap-3 md:grid-cols-[1fr_180px]">
            <Field label="Title">
              <Input value={lab.title} onChange={(e) => change({ title: e.target.value })} data-testid="lab-title" />
            </Field>
            <Field label="Level">
              <Select className="w-full" value={lab.level} onChange={(e) => change({ level: e.target.value as OwnLab['level'] })}>
                {['Beginner', 'Intermediate', 'Advanced'].map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Objective: what should work at the end?">
            <Textarea rows={2} value={lab.objective} onChange={(e) => change({ objective: e.target.value })} placeholder="PC1 and PC2 are in different VLANs and can ping each other." />
          </Field>
          <Lines label="Steps (one per line)" value={lab.steps} onChange={(steps) => change({ steps })} rows={5} placeholder={'Create VLAN 10 and VLAN 20 on SW1\nPut PC1 into VLAN 10 and PC2 into VLAN 20'} />
          <Lines label="Hints (one per line, the student gets them one after the other)" value={lab.hints} onChange={(hints) => change({ hints })} rows={3} placeholder="Look at show vlan brief" />
        </div>
      </Card>
      <Card
        title={`3. Checks (${lab.checks.length}, ${lab.checks.reduce((n, c) => n + (c.pts ?? 1), 0)} points)`}
        className="mt-4"
        actions={
          <Button size="sm" variant="primary" onClick={find} disabled={!lab.finish} title={lab.finish ? 'Compare the two networks' : 'Solve the lab in the simulator first'}>
            <Wand2 size={13} /> Suggest checks
          </Button>
        }
      >
        {!lab.checks.length && <Empty>{lab.finish ? 'Press "Suggest checks", or add your own below.' : 'Solve the lab in the simulator first, then PacketShala can suggest the checks. You can also add your own below.'}</Empty>}
        <ul className="divide-y divide-line">
          {lab.checks.map((c, i) => (
            <li key={i} className="flex items-center gap-2 py-1.5 text-sm">
              <CheckCircle2 size={15} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1 break-words">{checkLabel(lab.start, c)}</span>
              <Input
                type="number"
                min={0}
                max={100}
                value={c.pts ?? 1}
                onChange={(e) => change({ checks: lab.checks.map((x, k) => (k === i ? { ...x, pts: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) } : x)) })}
                className="!w-16 !py-0.5 text-right"
                aria-label="Points"
                title="Points for this check"
              />
              <span className="text-xs text-muted">points</span>
              <Button size="sm" variant="ghost" aria-label="Remove the check" title="Remove" onClick={() => change({ checks: lab.checks.filter((_, k) => k !== i) })}>
                <Trash2 size={13} />
              </Button>
            </li>
          ))}
        </ul>
        <AddCheck topo={lab.finish ?? lab.start} known={lab.start} onAdd={(c) => (lab.checks.some((x) => same(x, c)) ? toast('This check is already in the list', 'info') : change({ checks: [...lab.checks, c] }))} />
      </Card>
      <Card
        title="4. Solution"
        className="mt-4"
        actions={
          <Button size="sm" disabled={!lab.finish} onClick={() => change({ solution: solutionText(lab.start, lab.finish!) })}>
            <Wand2 size={13} /> Write it from the finished network
          </Button>
        }
      >
        <Textarea rows={6} className="font-mono text-xs" value={lab.solution ?? ''} onChange={(e) => change({ solution: e.target.value || undefined })} placeholder="Empty: PacketShala shows the difference between the two networks. Students see it only when you share the lab with the solution." />
      </Card>
      {suggest && (
        <Suggestions
          list={suggest}
          onClose={() => setSuggest(null)}
          onAdd={(cs) => {
            change({ checks: [...lab.checks, ...cs] });
            setSuggest(null);
          }}
        />
      )}
      <RulesCard lab={lab} change={change} />
      <ResultsCard lab={lab} change={change} />
      <ShareDialog lab={share ? lab : null} onClose={() => setShare(false)} />
      {begin && <StartDialog id={id} lab={lab} onClose={() => setBegin(false)} />}
    </div>
  );
}

const same = (a: Check, b: Check) => JSON.stringify({ ...a, label: 0, pts: 0 }) === JSON.stringify({ ...b, label: 0, pts: 0 });

function Slot({ title, text, info, children }: { title: string; text: string; info: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-panel2/50 p-3">
      <div className="flex items-center justify-between gap-2 text-sm font-semibold">
        {title} <span className="text-xs font-normal text-muted">{info}</span>
      </div>
      <p className="my-1.5 text-xs text-muted">{text}</p>
      {children}
    </div>
  );
}

function Lines({ label, value, onChange, rows, placeholder }: { label: string; value: string[]; onChange: (v: string[]) => void; rows: number; placeholder: string }) {
  const [text, setText] = useState(value.join('\n'));
  return (
    <Field label={label}>
      <Textarea
        rows={rows}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean));
        }}
      />
    </Field>
  );
}

function TestResult({ test }: { test: LabTest }) {
  const good = !test.problems.length;
  return (
    <div className="mb-4 space-y-2" data-testid="lab-test">
      <Callout tone={good ? 'ok' : 'warn'} title={good ? 'The lab works' : 'Please look at this'}>
        {good ? (
          <>
            The start network passes {test.start.filter((r) => r.pass).length} of {test.start.length} checks, the finished network passes all of them.
          </>
        ) : (
          <ul className="list-disc pl-5">
            {test.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </Callout>
      {test.finish?.some((r) => !r.pass) && (
        <ul className="space-y-1 text-sm">
          {test.finish
            .filter((r) => !r.pass)
            .map((r, i) => (
              <li key={i} className="flex gap-2">
                <XCircle size={15} className="mt-0.5 shrink-0 text-bad" /> {r.label} {r.detail && <span className="text-muted">({r.detail})</span>}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

function Suggestions({ list, onClose, onAdd }: { list: Suggestion[]; onClose: () => void; onAdd: (c: Check[]) => void }) {
  const [on, setOn] = useState(() => new Set(list.flatMap((s, i) => (s.todo && s.group === 'result' ? [i] : []))));
  const part = (group: Suggestion['group'], title: string, text: string) => {
    const rows = list.map((s, i) => ({ s, i })).filter((x) => x.s.group === group);
    if (!rows.length) return null;
    return (
      <section className="mb-4">
        <h4 className="text-sm font-semibold">{title}</h4>
        <p className="mb-1 text-xs text-muted">{text}</p>
        {rows.map(({ s, i }) => (
          <label key={i} className={cx('flex cursor-pointer items-start gap-2 rounded px-1 py-1 text-sm hover:bg-panel2', !s.todo && 'text-muted')}>
            <input
              type="checkbox"
              className="mt-1"
              checked={on.has(i)}
              onChange={() => {
                const n = new Set(on);
                if (!n.delete(i)) n.add(i);
                setOn(n);
              }}
            />
            <span className="min-w-0 break-words">
              {s.label}
              {!s.todo && <span className="text-xs"> (already true at the start: it only makes sure that nothing gets broken)</span>}
            </span>
          </label>
        ))}
      </section>
    );
  };
  return (
    <Modal open onClose={onClose} title="Suggested checks" wide>
      {!list.length && <Empty>There is nothing new to check: the two networks are the same, or all checks are in the list already.</Empty>}
      <div className="max-h-[60vh] overflow-y-auto" data-testid="suggestions">
        {part('result', 'What works', 'The best checks: they look at the result, so every correct way is accepted.')}
        {part('config', 'Commands', 'The student has to type exactly this command. Take only what you want to grade.')}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!on.size} onClick={() => onAdd(list.filter((_, i) => on.has(i)).map((s) => (s.check.label || s.group === 'config' ? { ...s.check, label: s.label } : s.check)))}>
          Add {on.size} check{on.size === 1 ? '' : 's'}
        </Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// a check by hand
// ---------------------------------------------------------------------------
type Kind = 'dev' | 'host' | 'ios' | 'ipphone' | 'mail' | 'iface' | 'place' | 'text' | 'num' | 'ip' | 'expect';
interface FormDef {
  kind: Check['kind'];
  label: string;
  fields: { k: string; label: string; type: Kind; optional?: boolean; hint?: string }[];
}
const D = (type: Kind = 'ios', k = 'device', label = 'Device') => ({ k, label, type });
const FORMS: FormDef[] = [
  { kind: 'ping', label: 'Ping', fields: [D('dev', 'from', 'From'), { k: 'to', label: 'To', type: 'place', hint: 'a device, an IP address or a name' }, { k: 'expect', label: 'Result', type: 'expect' }] },
  { kind: 'http', label: 'Web page', fields: [D('host', 'from', 'From'), { k: 'url', label: 'Address', type: 'text', hint: 'http://www.shop.local' }, { k: 'expect', label: 'Result', type: 'expect' }] },
  { kind: 'dns', label: 'Name (DNS)', fields: [D('dev', 'from', 'From'), { k: 'name', label: 'Name', type: 'text' }, { k: 'ip', label: 'Must give the address', type: 'ip', optional: true }] },
  { kind: 'ssh', label: 'SSH login', fields: [D('dev', 'from', 'From'), { k: 'to', label: 'To (IP address)', type: 'ip' }, { k: 'user', label: 'User', type: 'text' }, { k: 'password', label: 'Password', type: 'text' }] },
  { kind: 'dhcp', label: 'Address from DHCP', fields: [D('host')] },
  { kind: 'hostip', label: 'IP address of a PC', fields: [D('host'), { k: 'ip', label: 'IP address', type: 'ip' }, { k: 'gw', label: 'Gateway', type: 'ip', optional: true }] },
  { kind: 'iface', label: 'Interface address', fields: [D(), { k: 'iface', label: 'Interface', type: 'iface' }, { k: 'ip', label: 'IP address', type: 'ip', optional: true }, { k: 'mask', label: 'Mask', type: 'ip', optional: true }] },
  { kind: 'hostname', label: 'Hostname', fields: [D(), { k: 'name', label: 'Name', type: 'text' }] },
  { kind: 'vlan', label: 'VLAN exists', fields: [D(), { k: 'vlan', label: 'VLAN', type: 'num' }, { k: 'name', label: 'Name', type: 'text', optional: true }] },
  { kind: 'access', label: 'Access port', fields: [D(), { k: 'iface', label: 'Port', type: 'iface' }, { k: 'vlan', label: 'VLAN', type: 'num' }] },
  { kind: 'trunk', label: 'Trunk', fields: [D(), { k: 'iface', label: 'Port', type: 'iface' }, { k: 'native', label: 'Native VLAN', type: 'num', optional: true }] },
  { kind: 'channel', label: 'EtherChannel', fields: [D(), { k: 'po', label: 'Port-channel number', type: 'num' }] },
  { kind: 'stpRoot', label: 'STP root bridge', fields: [D(), { k: 'vlan', label: 'VLAN', type: 'num' }] },
  { kind: 'route', label: 'Route', fields: [D(), { k: 'prefix', label: 'Network', type: 'text', hint: '10.1.0.0/16' }] },
  { kind: 'ospfNbr', label: 'OSPF neighbors', fields: [D(), { k: 'count', label: 'At least', type: 'num' }] },
  { kind: 'eigrpNbr', label: 'EIGRP neighbors', fields: [D(), { k: 'count', label: 'At least', type: 'num' }] },
  { kind: 'bgpNbr', label: 'BGP neighbors', fields: [D(), { k: 'count', label: 'At least', type: 'num' }] },
  { kind: 'phone', label: 'IP phone', fields: [D('ipphone'), { k: 'number', label: 'Number', type: 'text', optional: true }] },
  { kind: 'call', label: 'Telephone call', fields: [D('ipphone', 'from', 'From'), { k: 'number', label: 'Number', type: 'text' }] },
  { kind: 'mail', label: 'E-mail arrives', fields: [D('mail', 'from', 'From'), D('mail', 'to', 'To')] },
  { kind: 'cmd', label: 'Output of a command', fields: [D('dev'), { k: 'run', label: 'Command', type: 'text', hint: 'show ip route' }, { k: 'regex', label: 'Must contain', type: 'text', hint: 'O +10\\.2\\.0\\.0' }] },
  { kind: 'enable', label: 'Enable password', fields: [D(), { k: 'password', label: 'Password', type: 'text' }] },
  { kind: 'cables', label: 'All cables are up', fields: [] },
  { kind: 'saved', label: 'Configuration is saved', fields: [D()] },
];

function AddCheck({ topo, known, onAdd }: { topo: Topology; known: Topology; onAdd: (c: Check) => void }) {
  const [kind, setKind] = useState<Check['kind']>('ping');
  const [v, setV] = useState<Record<string, string>>({});
  const def = FORMS.find((f) => f.kind === kind)!;
  const devs = useMemo(() => Object.values(topo.devices).filter((d) => known.devices[d.id]), [topo, known]);
  const fits = (d: Device, t: Kind) => (t === 'host' ? isHostType(d.type) && d.type !== 'ipphone' : t === 'ios' ? isIosDevice(d.type) : t === 'ipphone' ? d.type === 'ipphone' : t === 'mail' ? !!d.mail?.email : d.type !== 'hub');
  const byName = (s: string) => devs.find((d) => d.name.toLowerCase() === s.trim().toLowerCase());
  const val = (f: FormDef['fields'][number]): string => {
    const s = (v[f.k] ?? '').trim();
    if (s) return s;
    if (['dev', 'host', 'ios', 'ipphone', 'mail'].includes(f.type)) return devs.find((d) => fits(d, f.type))?.id ?? '';
    if (f.type === 'iface') return topo.devices[val(def.fields[0])]?.interfaces[0]?.name ?? '';
    return '';
  };
  const ok = def.fields.every((f) => {
    const s = val(f);
    if (f.type === 'expect') return true;
    if (!s) return !!f.optional;
    if (f.type === 'ip') return isIp(s);
    if (f.type === 'num') return /^\d+$/.test(s);
    if (f.k === 'prefix') return /^[\d.]+\/\d+$/.test(s);
    if (f.type === 'place') return !!byName(s) || isIp(s) || isIp6(s) || /\./.test(s);
    return true;
  });
  const add = () => {
    const c: Record<string, unknown> = { kind };
    for (const f of def.fields) {
      const s = val(f);
      if (f.type === 'expect') {
        if (s === 'fail') c.expect = false;
      } else if (s) c[f.k] = f.type === 'num' ? Number(s) : f.type === 'place' ? (byName(s)?.id ?? s) : s;
    }
    if (kind === 'iface') c.up = true;
    onAdd(c as unknown as Check);
    setV((x) => Object.fromEntries(def.fields.filter((f) => f.type === 'ios' || f.type === 'dev' || f.type === 'host').map((f) => [f.k, x[f.k] ?? ''])));
  };
  return (
    <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-dashed border-line p-3" data-testid="add-check">
      <Field label="Add a check">
        <Select value={kind} onChange={(e) => (setKind(e.target.value as Check['kind']), setV({}))}>
          {FORMS.map((f) => (
            <option key={f.kind} value={f.kind}>
              {f.label}
            </option>
          ))}
        </Select>
      </Field>
      {def.fields.map((f) => {
        const set = (e: { target: { value: string } }) => setV({ ...v, [f.k]: e.target.value });
        const label = f.label + (f.optional ? ' (optional)' : '');
        if (f.type === 'expect')
          return (
            <Field key={f.k} label={label}>
              <Select value={v[f.k] ?? 'ok'} onChange={set}>
                <option value="ok">must work</option>
                <option value="fail">must fail</option>
              </Select>
            </Field>
          );
        if (f.type === 'iface')
          return (
            <Field key={f.k} label={label}>
              <Select value={val(f)} onChange={set}>
                {topo.devices[val(def.fields[0])]?.interfaces.map((i) => (
                  <option key={i.name}>{i.name}</option>
                ))}
              </Select>
            </Field>
          );
        if (['dev', 'host', 'ios', 'ipphone', 'mail'].includes(f.type))
          return (
            <Field key={f.k} label={label}>
              <Select value={val(f)} onChange={set}>
                {devs
                  .filter((d) => fits(d, f.type))
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </Select>
            </Field>
          );
        return (
          <Field key={f.k} label={label}>
            <Input className={f.type === 'num' ? 'max-w-24' : 'max-w-44'} value={v[f.k] ?? ''} onChange={set} placeholder={f.hint} list={f.type === 'place' ? 'lab-places' : undefined} />
          </Field>
        );
      })}
      <datalist id="lab-places">
        {devs.map((d) => (
          <option key={d.id} value={d.name} />
        ))}
      </datalist>
      <Button size="sm" onClick={add} disabled={!ok}>
        <Plus size={13} /> Add
      </Button>
    </div>
  );
}
