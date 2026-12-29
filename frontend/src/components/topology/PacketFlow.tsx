import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, MousePointerClick, Pause, Play, RotateCw, X, Zap } from 'lucide-react';
import { useApp, useSim } from '../../lib/store';
import { useLow, usePhone } from '../../lib/usePhone';
import { usePref } from '../../lib/prefs';
import { canTest, framesOf, groupsOf, protoOf, type FlowTest, type StepGroup, type TestType } from '../../engine/flow';
import type { SimStep } from '../../engine/types';
import { Button, Input, Select, cx } from '../ui';
import { EnvelopeIcon } from './PacketLayer';
import { protoColor, SPEEDS, stepTime } from './flowStyle';
import { Challenge, route, StepDetails, useDetailView, type Names } from './flow/StepDetails';
import { NetFilter, NetList } from './flow/NetList';
import { SavedTests } from './flow/SavedTests';
import { OwnForm } from './flow/OwnForm';

const TESTS: [TestType, string][] = [
  ['ping', 'Ping (ICMP)'],
  ['trace', 'Traceroute'],
  ['http', 'Web page (HTTP)'],
  ['dns', 'DNS lookup'],
  ['ssh', 'SSH (TCP 22)'],
  ['telnet', 'Telnet (TCP 23)'],
  ['nbr', 'Router neighbours'],
  ['own', 'Own packet …'],
];
const TABS = [
  ['test', 'One test'],
  ['net', 'Whole network'],
  ['list', 'Saved tests'],
] as const;
/** up to this many steps every message is open in the list, else only the current one */
const OPEN_ALL = 60;

/** Packet flow: run a test, watch the packet on the canvas, and read every step */
export function PacketFlow({ onClose }: { onClose: () => void }) {
  const topo = useSim((s) => s.topo);
  useSim((s) => s.version);
  const sim = useSim((s) => s.sim);
  const no = useSim((s) => s.simNo);
  const step = useSim((s) => s.simStep);
  const setStep = useSim((s) => s.setSimStep);
  const setSim = useSim((s) => s.setSim);
  const playing = useSim((s) => s.flowPlaying);
  const speed = useSim((s) => s.flowSpeed);
  const auto = useSim((s) => s.flowAuto);
  const setFlow = useSim((s) => s.setFlow);
  const type = useSim((s) => s.flowType);
  const picking = useSim((s) => !!s.pduPick);
  const runFlow = useSim((s) => s.runFlow);
  const set = useSim((s) => s.set);
  const own = useSim((s) => s.flowOwn);
  const view = useSim((s) => s.flowTab);
  const setView = useSim((s) => s.setFlowTab);
  const simulation = useSim((s) => s.simulation);
  const setSimulation = useSim((s) => s.setSimulation);
  const captureNext = useSim((s) => s.captureNext);
  const toast = useApp((s) => s.toast);
  const phone = usePhone();
  const low = useLow();
  const [src, setSrc] = useState('');
  const [dst, setDst] = useState('');
  const [form, setForm] = useState(false); // small screens: the form is folded away once a test is shown
  const [tab, setTab] = useState<'steps' | 'packet'>('steps');
  const [hidden, setHidden] = usePref<string[]>('flow.hidden', []);
  const [quiz, setQuiz] = useState(false); // challenge: a question before every step
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const net = view === 'net';
  const setPlaying = useCallback((v: boolean) => set({ flowPlaying: v }), [set]);

  // the form takes over the test that is shown (also one from a terminal), so "Run" runs it again
  useEffect(() => {
    const t = sim?.test;
    setForm(false);
    if (!t) return;
    setSrc(t.from);
    setDst(t.to);
    set({ flowType: t.type, ...(t.own ? { flowOwn: t.own } : {}) });
  }, [sim, set]);
  // a new test: the questions start again
  const title = sim?.title;
  useEffect(() => setAnswers({}), [no, title]);

  const steps = useMemo(() => sim?.steps ?? [], [sim]);
  const groups = useMemo(() => groupsOf(steps), [steps]);
  const protos = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of steps) m.set(protoOf(s), (m.get(protoOf(s)) ?? 0) + 1);
    return [...m];
  }, [steps]);
  // hidden protocols are skipped (not when nothing would be left)
  const visible = useMemo(() => {
    const some = net ? [] : steps.map((_, i) => i).filter((i) => !hidden.includes(protoOf(steps[i])));
    return some.length ? some : steps.map((_, i) => i);
  }, [steps, hidden, net]);
  // steps of the same moment count as one: the first of them stands for all
  const shown = useMemo(() => {
    const first = new Set(framesOf(steps).map((f) => visible.find((i) => i >= f.from && i <= f.to)));
    return visible.filter((i) => first.has(i));
  }, [steps, visible]);
  const at = shown.reduce((n, i, k) => (i <= step ? k : n), shown.length && shown[0] > step ? -1 : 0);
  useEffect(() => {
    if (shown.length && !visible.includes(step)) setStep(shown.find((i) => i > step) ?? shown[shown.length - 1]);
  }, [shown, visible, step, setStep]);
  const go = useCallback((n: number) => shown.length && setStep(shown[Math.max(0, Math.min(shown.length - 1, n))]), [shown, setStep]);
  const cur = steps[step];
  const last = at >= shown.length - 1;

  // play: every step stays as long as the envelope needs, then the next one
  useEffect(() => {
    if (!playing) return;
    // in the simulation the time goes on to the next packet
    if (last && !(net && simulation)) return setPlaying(false);
    const t = setTimeout(() => (last ? captureNext() || setPlaying(false) : go(at + 1)), cur ? stepTime(cur) / speed : 0);
    return () => clearTimeout(t);
  }, [playing, last, at, cur, speed, go, setPlaying, net, simulation, captureNext, no]);
  useEffect(() => () => set({ flowPlaying: false }), [set]);
  const capture = () => {
    setPlaying(false);
    if (!simulation) setSimulation(true);
    if (!last) return go(at + 1);
    if (!captureNext(false)) toast('Nobody sends anything by itself. Check the filter, or connect two switches or routers.', 'info');
  };
  const play = () => {
    if (playing) return setPlaying(false);
    if (net) {
      if (!simulation) setSimulation(true);
      if (last && !captureNext()) return toast('Nobody sends anything by itself. Check the filter, or connect two switches or routers.', 'info');
    } else if (last) go(0);
    setPlaying(true);
  };
  const hold = (n: number) => {
    setPlaying(false);
    go(n);
  };

  const keys = (e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'preventDefault'>, el: HTMLElement | null) => {
    if (e.ctrlKey || e.metaKey || e.altKey || quiz || !shown.length || el?.closest?.('input, select, textarea, [contenteditable="true"], .xterm')) return;
    if (e.key === ' ' && el?.closest?.('button, a')) return;
    const act = { ArrowRight: () => (net ? capture() : hold(at + 1)), ArrowDown: () => hold(at + 1), ArrowLeft: () => hold(at - 1), ArrowUp: () => hold(at - 1), Home: () => hold(0), End: () => hold(shown.length - 1), ' ': play }[e.key];
    if (!act) return;
    e.preventDefault();
    act();
  };
  // the arrow keys also work while nothing has the focus (after a click on the empty canvas)
  const keysRef = useRef(keys);
  keysRef.current = keys;
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if (e.target === document.body && !document.querySelector('[aria-modal="true"]')) keysRef.current(e, null);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const devs = Object.values(topo.devices).filter(canTest);
  const run = () => {
    if (src && dst.trim()) runFlow({ type, from: src, to: dst, ...(type === 'own' ? { own } : {}) });
  };
  const small = (phone || low) && !!sim;
  const showForm = !small || form;
  const autoOpen = (
    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] whitespace-nowrap text-muted" title="Open this panel after every ping, web page, DHCP request ... also from a terminal">
      <input type="checkbox" checked={auto} onChange={(e) => setFlow({ auto: e.target.checked })} className="accent-[var(--c-accent)]" />
      Open after each test
    </label>
  );
  const names = (id: string) => topo.devices[id]?.name ?? '?';
  const challenge = (on: boolean) => {
    setQuiz(on);
    setAnswers({});
    if (on) hold(0);
  };
  const wide = useDetailView()[0] !== 'packet' && !quiz; // OSI layers and headers need more room than the list
  /** a saved test goes into the form */
  const edit = (t: FlowTest) => {
    setView('test');
    setSrc(t.from);
    setDst(t.to);
    setForm(true);
    set({ flowType: t.type, ...(t.own ? { flowOwn: t.own } : {}) });
  };
  const speedBox = (
    <select value={speed} onChange={(e) => setFlow({ speed: +e.target.value })} aria-label="Speed" title="Speed" className="shrink-0 cursor-pointer rounded border border-line bg-panel2 px-0.5 py-1 text-xs">
      {SPEEDS.map((x) => (
        <option key={x} value={x}>
          {x}x
        </option>
      ))}
    </select>
  );

  return (
    <div className="flex h-full min-h-0 flex-col text-sm" onKeyDown={(e) => keys(e, e.target as HTMLElement)} data-testid="packet-flow">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-1.5">
        <h3 className="flex items-center gap-1.5 font-semibold whitespace-nowrap">
          <Zap size={15} className="text-accent" /> Packet flow
        </h3>
        <div className="ml-auto">
          {small && view === 'test' ? (
            <Button size="sm" variant={form ? 'primary' : 'default'} onClick={() => setForm(!form)} aria-expanded={form}>
              New test
            </Button>
          ) : (
            autoOpen
          )}
        </div>
        <Button size="sm" variant="ghost" onClick={onClose} aria-label="Close packet flow" className="-mr-1.5">
          <X size={16} />
        </Button>
      </div>
      <div className="flex shrink-0 border-b border-line px-1.5" role="tablist" aria-label="Packet flow">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} className={cx('-mb-px cursor-pointer border-b-2 px-2 py-1.5 text-xs font-medium', view === id ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-fg')}>
            {label}
          </button>
        ))}
      </div>
      {view === 'list' && <SavedTests onEdit={edit} />}
      {net && (
        <>
          <div className="shrink-0 space-y-1.5 border-b border-line px-2.5 py-2">
            <div className="flex items-center gap-1">
              <Button size="sm" variant={simulation ? 'primary' : 'default'} onClick={() => setSimulation(!simulation)} aria-pressed={simulation} title="Simulation: the time stands still and goes on from packet to packet. Realtime: it runs by itself">
                {simulation ? 'Simulation' : 'Realtime'}
              </Button>
              <Button size="sm" onClick={() => hold(at - 1)} disabled={at <= 0} aria-label="Previous packet" className="px-1.5">
                <ChevronLeft size={14} />
              </Button>
              <Button size="sm" variant="primary" onClick={play} aria-label={playing ? 'Pause' : 'Play'} title="Let the packets go on by themselves (Space)">
                {playing ? <Pause size={14} /> : <Play size={14} />}
              </Button>
              <Button size="sm" onClick={capture} title="On to the next packet (arrow right)">
                Next packet <ChevronRight size={14} />
              </Button>
              <span className="ml-auto" />
              {speedBox}
            </div>
            <p className="text-[11px] leading-snug text-muted">{simulation ? 'The time stands still. Next packet moves it to the next moment in which somebody sends something. Pings and other tests join the list.' : 'Press Play or Next packet: the time stops, and you see what the devices send by themselves: BPDUs, CDP, hellos, updates.'}</p>
          </div>
          <NetFilter />
          {steps.length > 0 ? <NetList {...{ steps, step, names }} pick={(i) => { setPlaying(false); setStep(i); }} /> : <p className="flex-1 p-4 text-[13px] text-muted">The list is empty.</p>}
          {cur && (
            <div className={cx('min-h-0 overflow-auto border-t border-line bg-panel2 p-2.5', wide ? 'flex-[2.6]' : 'flex-[1.6]')}>
              <StepDetails {...{ steps, step, names }} count={`${step + 1} of ${steps.length}`} />
            </div>
          )}
        </>
      )}
      {view === 'test' && showForm && (
        <div className="shrink-0 space-y-1.5 border-b border-line p-2.5">
          <div className="grid grid-cols-2 gap-1.5">
            <Select value={src} onChange={(e) => setSrc(e.target.value)} aria-label="Source device">
              <option value="">Source device…</option>
              {devs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <Select value={type} onChange={(e) => set({ flowType: e.target.value as TestType })} aria-label="Test type">
              {TESTS.map(([t, label]) => (
                <option key={t} value={t}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex gap-1.5">
            <Input value={dst} onChange={(e) => setDst(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()} placeholder={type === 'dns' ? 'Name, e.g. www.example.com' : 'To: device, IP address or name'} aria-label="Destination" list="pf-devs" />
            <Button variant="primary" onClick={run} disabled={!src || !dst.trim()}>
              Run
            </Button>
            <Button variant={picking ? 'primary' : 'default'} onClick={() => set({ pduPick: picking ? null : {}, placing: null, pendingConnect: null })} title="Click the sender and then the receiver on the canvas (P)" aria-label="Click two devices" aria-pressed={picking} className="px-2">
              <MousePointerClick size={16} />
            </Button>
            <datalist id="pf-devs">
              {Object.values(topo.devices).map((d) => (
                <option key={d.id} value={d.name} />
              ))}
            </datalist>
          </div>
          {type === 'own' && <OwnForm v={own} set={(v) => set({ flowOwn: v })} />}
          {small && autoOpen}
        </div>
      )}
      {view !== 'test' ? null : !sim ? (
        <div className="space-y-2 overflow-auto p-4 text-[13px] text-muted">
          <p>
            Choose who sends and where to, then press <b className="text-fg">Run</b>. Or press <MousePointerClick size={13} className="inline" /> and click two devices on the canvas. Tests from a terminal appear here too.
          </p>
          <p>The packet then moves from device to device. For every step you see the cable, the direction, MAC and IP addresses, the VLAN tag, NAT, ACL and firewall decisions, and why a packet is thrown away.</p>
          <p>
            <b className="text-fg">Whole network</b> shows what devices send by themselves: BPDUs, CDP, OSPF hellos, RIP updates. <b className="text-fg">Saved tests</b> keeps your tests with the project.
          </p>
        </div>
      ) : (
        <>
          <div className="shrink-0 border-b border-line px-2.5 py-2">
            <div className="flex items-start gap-1">
              <div className="min-w-0 flex-1">
                <div className={cx('leading-snug font-medium', phone && 'truncate', sim.ok ? 'text-ok' : 'text-bad')} title={sim.title}>
                  {sim.ok ? '✔ ' : '✖ '}
                  {sim.title}
                </div>
                {sim.note && (
                  <div className={cx('text-[11.5px] leading-snug text-muted', phone && 'line-clamp-2')} title={sim.note}>
                    {sim.note}
                  </div>
                )}
              </div>
              {sim.test && topo.devices[sim.test.from] && (
                <Button size="sm" variant="ghost" onClick={() => runFlow(sim.test!)} title="Run this test again" aria-label="Run again">
                  <RotateCw size={14} />
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setSim(null)}>
                Clear
              </Button>
            </div>
            {steps.length > 0 && !quiz && (
              <>
                <div className="mt-1.5 flex items-center gap-1">
                  <Button size="sm" onClick={() => hold(0)} disabled={at <= 0} aria-label="First step" className="px-1.5">
                    <ChevronsLeft size={14} />
                  </Button>
                  <Button size="sm" onClick={() => hold(at - 1)} disabled={at <= 0} aria-label="Previous step" className="px-1.5">
                    <ChevronLeft size={14} />
                  </Button>
                  <Button size="sm" variant="primary" onClick={play} aria-label={playing ? 'Pause' : 'Play'} title="Play or pause (Space)">
                    {playing ? <Pause size={14} /> : <Play size={14} />}
                  </Button>
                  <Button size="sm" onClick={() => hold(at + 1)} disabled={last} aria-label="Next step" className="px-1.5">
                    <ChevronRight size={14} />
                  </Button>
                  <Button size="sm" onClick={() => hold(shown.length - 1)} disabled={last} aria-label="Last step" className="px-1.5">
                    <ChevronsRight size={14} />
                  </Button>
                  <input type="range" min={0} max={shown.length - 1} value={Math.max(0, at)} onChange={(e) => hold(+e.target.value)} aria-label="Step" className="min-w-0 flex-1 cursor-pointer accent-[var(--c-accent)]" />
                  <span className="shrink-0 text-xs text-muted tabular-nums">
                    {at + 1} / {shown.length}
                  </span>
                  {speedBox}
                </div>
                {protos.length > 1 && (
                  <div className="mt-1.5 flex flex-wrap gap-1" aria-label="Show or hide protocols" role="group">
                    {protos.map(([p, n]) => {
                      const off = hidden.includes(p);
                      return (
                        <button
                          key={p}
                          onClick={() => setHidden(off ? hidden.filter((x) => x !== p) : [...hidden, p])}
                          aria-pressed={!off}
                          title={off ? `Show the ${p} steps` : `Hide the ${p} steps`}
                          className={cx('flex cursor-pointer items-center gap-1 rounded-full border border-line px-1.5 py-px text-[11px]', off ? 'text-muted line-through opacity-60' : 'bg-panel2')}
                        >
                          <EnvelopeIcon color={protoColor(p)} size={13} /> {p} <span className="text-muted">{n}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
          {steps.length > 0 && phone && (
            <div className="flex shrink-0 gap-1 border-b border-line px-2.5 py-1" role="tablist">
              {(['steps', 'packet'] as const).map((t) => (
                <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('cursor-pointer rounded px-2 py-0.5 text-xs font-medium', tab === t ? 'bg-accent/15 text-accent' : 'text-muted')}>
                  {t === 'steps' ? 'All steps' : 'This step'}
                </button>
              ))}
            </div>
          )}
          {steps.length > 0 && (!phone || tab === 'steps' || quiz) && steps[0].t !== undefined && !quiz && <NetList {...{ steps, step, names }} pick={(i) => { setPlaying(false); setStep(i); }} />}
          {steps.length > 0 && (!phone || tab === 'steps' || quiz) && (steps[0].t === undefined || quiz) && <StepList key={no} {...{ steps, groups, step, names }} shown={quiz ? visible.filter((i) => i < step || answers[i] !== undefined) : visible} pick={(i) => (quiz ? undefined : hold(shown.reduce((n, x, k) => (x <= i ? k : n), 0)))} />}
          {cur && (!phone || tab === 'packet' || quiz) && (
            <div className={cx('min-h-0 overflow-auto bg-panel2 p-2.5', phone ? 'flex-1' : wide ? 'flex-[2.6] border-t border-line' : 'flex-[1.15] border-t border-line')}>
              {quiz ? <Challenge {...{ steps, step, answers, last }} onAnswer={(i, k) => setAnswers({ ...answers, [i]: k })} onNext={() => go(at + 1)} onEnd={() => challenge(false)} count={`step ${at + 1} of ${shown.length}`} /> : <StepDetails {...{ steps, step, names }} onQuiz={steps.length > 1 ? () => challenge(true) : undefined} count={`step ${at + 1} of ${shown.length}`} />}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function StepList({ steps, groups, shown, step, pick, names }: { steps: SimStep[]; groups: StepGroup[]; shown: number[]; step: number; pick: (i: number) => void; names: Names }) {
  const box = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState<Record<number, boolean>>({});
  const visible = useMemo(() => new Set(shown), [shown]);
  const now = groups.findIndex((g) => step >= g.from && step <= g.to);
  // keep the current step in sight (only this list scrolls, never the page)
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('[data-now]');
    if (!box.current || !el) return;
    const r = el.getBoundingClientRect();
    const b = box.current.getBoundingClientRect();
    if (r.top < b.top + 30) box.current.scrollTop -= b.top + 30 - r.top;
    else if (r.bottom > b.bottom - 26) box.current.scrollTop += r.bottom - b.bottom + 26;
  }, [step, folded]);
  return (
    <div ref={box} className="min-h-0 flex-1 overflow-auto pb-1 text-xs" data-testid="step-list">
      {groups.map((g, gi) => {
        const rows = [];
        for (let i = g.from; i <= g.to; i++) if (visible.has(i)) rows.push(i);
        if (!rows.length) return null;
        const open = folded[gi] === undefined ? steps.length <= OPEN_ALL || gi === now : !folded[gi];
        const m = g.msg;
        const color = protoColor(protoOf(steps[g.from]));
        return (
          <section key={gi}>
            <button
              onClick={() => setFolded({ ...folded, [gi]: open })}
              aria-expanded={open}
              className="sticky top-0 z-[1] flex w-full cursor-pointer items-center gap-1.5 border-b border-line bg-panel px-2 py-1 text-left hover:bg-panel2"
              title={m ? `${m.title}: ${m.from} → ${m.to}${m.note ? ` (${m.note})` : ''}` : undefined}
              data-now={!open && gi === now ? '' : undefined}
            >
              <EnvelopeIcon color={color} size={15} className="shrink-0" />
              <span className={cx('shrink-0 truncate font-semibold', !open && gi === now && 'text-accent')} style={{ maxWidth: '62%' }}>
                {m?.title ?? 'Test'}
              </span>
              <span className="min-w-0 truncate text-muted">
                {g.again ? 'goes on' : m ? `${m.from} → ${m.to}` : ''}
                {!g.again && m?.note ? ` · ${m.note}` : ''}
              </span>
              <ChevronDown size={13} className={cx('ml-auto shrink-0 text-muted transition-transform', !open && '-rotate-90')} />
            </button>
            {open && (
              <ol>
                {rows.map((i) => {
                  const s = steps[i];
                  return (
                    <li key={i}>
                      <button
                        onClick={() => pick(i)}
                        data-now={i === step ? '' : undefined}
                        aria-current={i === step ? 'step' : undefined}
                        title={s.text}
                        className={cx('flex w-full cursor-pointer gap-2 border-l-[3px] py-[3px] pr-2 pl-1.5 text-left', i === step ? 'bg-accent/15' : 'hover:bg-panel2')}
                        style={{ borderLeftColor: i === step ? color : 'transparent' }}
                      >
                        <span className="shrink-0 text-right text-muted tabular-nums" style={{ minWidth: `${Math.max(2, String(steps.length).length)}ch` }}>
                          {i + 1}
                        </span>
                        <span className={cx('max-w-[46%] shrink-0 truncate font-medium', s.status === 'drop' ? 'text-bad' : s.kind === 'deliver' && 'text-ok')}>
                          {s.status === 'drop' ? '✖ ' : s.kind === 'deliver' ? '✔ ' : ''}
                          {route(s, names)}
                        </span>
                        <span className={cx('min-w-0 flex-1 truncate', s.status === 'drop' ? 'text-bad' : 'text-muted')}>{s.text}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}
