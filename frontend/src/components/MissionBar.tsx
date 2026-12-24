import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Lightbulb, BookOpen, RotateCcw, X, XCircle, Timer, KeyRound } from 'lucide-react';
import { useSim, useApp } from '../lib/store';
import { missionInfo, restartMission } from '../lib/missions';
import { runChecks, type CheckResult } from '../engine/checks';
import { api } from '../lib/api';
import { saveSlot } from '../lib/ownlabs';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Md, Modal, Callout } from './ui';

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function MissionBar() {
  const make = useSim((s) => s.mission?.kind === 'make');
  return make ? <MakeBar /> : <WorkBar />;
}

/** the user is building the start or the finished network of an own lab */
function MakeBar() {
  const mission = useSim((s) => s.mission)!;
  const setMission = useSim((s) => s.setMission);
  const toast = useApp((s) => s.toast);
  const nav = useNavigate();
  const finish = mission.slot === 'finish';
  const save = async (back: boolean) => {
    try {
      await saveSlot(Number(mission.id), mission.slot ?? 'start', useSim.getState().topo);
      toast(finish ? 'Saved as the finished network' : 'Saved as the start network', 'ok');
      useSim.setState({ dirty: false });
      if (back) {
        setMission(null);
        nav(`/labs/make/${mission.id}`);
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-accent/10 px-3 py-1.5 text-sm max-md:gap-1.5 max-md:px-2">
      <ClipboardCheck size={16} className="shrink-0 text-accent max-md:hidden" />
      <span className="min-w-0">
        <b>{mission.title}</b>: {finish ? 'solve the lab here, the way a student should do it' : 'change the start network (what the student sees first)'}
      </span>
      <div className="ml-auto flex flex-wrap gap-1.5">
        <Button size="sm" onClick={() => save(false)}>
          Save
        </Button>
        <Button size="sm" variant="primary" onClick={() => save(true)}>
          <CheckCircle2 size={14} /> Save and go back to the lab
        </Button>
        <Button size="sm" variant="ghost" title="Stop without saving to the lab (keeps the network)" onClick={() => setMission(null)}>
          <X size={14} />
        </Button>
      </div>
    </div>
  );
}

function WorkBar() {
  const mission = useSim((s) => s.mission);
  const topo = useSim((s) => s.topo);
  const setMission = useSim((s) => s.setMission);
  const { setLab, setTrouble, toast } = useApp();
  const [now, setNow] = useState(Date.now());
  const [modal, setModal] = useState<'brief' | 'hint' | 'solution' | 'result' | null>(null);
  const [results, setResults] = useState<CheckResult[] | null>(null);
  const [solved, setSolved] = useState(false);
  const [timeUp, setTimeUp] = useState(false);

  useEffect(() => {
    if (!mission) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [mission]);
  useEffect(() => {
    setSolved(false);
    setResults(null);
    setTimeUp(false);
    // own labs have no page to read first, so the task opens with the lab
    if (mission?.kind === 'own' && Date.now() - mission.startedAt < 3000) setModal('brief');
  }, [mission?.id, mission?.kind, mission?.startedAt]);
  const checkRef = useRef<((final: boolean) => Promise<void>) | null>(null);
  const expired = !!mission?.timeLimitSec && (now - mission.startedAt) / 1000 >= mission.timeLimitSec;
  useEffect(() => {
    if (expired && !timeUp) {
      setTimeUp(true);
      void checkRef.current?.(true);
    }
  }, [expired, timeUp]);

  if (!mission) return null;
  const info = missionInfo(mission);
  if (!info) return null;
  const elapsed = (now - mission.startedAt) / 1000;
  const remaining = mission.timeLimitSec ? mission.timeLimitSec - elapsed : null;
  const isExam = mission.kind === 'exam';
  const hintsUsed = mission.hintsUsed || 0;

  const finishExam = async (res: CheckResult[], reason: string) => {
    const correct = res.filter((r) => r.pass).length;
    await api
      .addAttempt({ mode: 'practical', title: info.title, total: res.length, correct, duration_sec: Math.round(elapsed), details: res.map((r) => ({ q: r.label, topic: 'practical', module: 'practical', ok: r.pass })) })
      .catch(() => toast('Could not save exam result (backend offline)', 'error'));
    toast(`${reason}: ${correct}/${res.length} checks passed`, correct === res.length ? 'ok' : 'info');
  };

  const check = async (final = false) => {
    const res = runChecks(topo, info.checks);
    setResults(res);
    setModal('result');
    const ok = res.every((r) => r.pass);
    if (isExam) {
      if (ok || final) {
        setSolved(ok);
        await finishExam(res, final ? 'Time is up' : 'Exam submitted');
        setMission(null);
      }
      return;
    }
    if (ok && !solved) {
      setSolved(true);
      if (mission.kind === 'lab' || mission.kind === 'own') await setLab(mission.id, 'completed', info.title);
      else if (mission.kind === 'trouble') await setTrouble(mission.id, { solved: true, hints_used: hintsUsed });
      else api.event('office', mission.id, info.title);
      toast('All checks passed!', 'ok');
    }
  };

  checkRef.current = check;

  const hint = () => {
    setMission({ ...mission, hintsUsed: Math.min(hintsUsed + 1, info.hints.length) });
    setModal('hint');
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-accent/10 px-3 py-1.5 text-sm max-md:gap-1.5 max-md:px-2">
      <ClipboardCheck size={16} className="shrink-0 text-accent max-md:hidden" />
      <span className="font-semibold max-md:min-w-0 max-md:flex-1 max-md:truncate max-md:text-xs">{info.title}</span>
      {solved && <Badge tone="ok">Completed</Badge>}
      <span className="ml-2 flex items-center gap-1 font-mono text-xs text-muted" title={remaining !== null ? 'Time remaining' : 'Time spent'}>
        <Timer size={13} /> {remaining !== null ? fmt(Math.max(0, remaining)) : fmt(elapsed)}
      </span>
      <div className="ml-auto flex flex-wrap gap-1.5 max-md:w-full">
        <Button size="sm" onClick={() => setModal('brief')} title="Instructions">
          <BookOpen size={14} /> <span className="max-md:hidden">Instructions</span>
        </Button>
        {!isExam && info.hints.length > 0 && (
          <Button size="sm" onClick={hint}>
            <Lightbulb size={14} /> Hint {hintsUsed > 0 && `(${hintsUsed}/${info.hints.length})`}
          </Button>
        )}
        {!isExam && info.solution && (
          <Button size="sm" variant="ghost" onClick={() => setModal('solution')} title="Solution">
            <KeyRound size={14} /> <span className="max-md:hidden">Solution</span>
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => confirm('Restart from the starting network? Your changes will be lost.') && restartMission()} title="Restart from the starting network">
          <RotateCcw size={14} /> <span className="max-md:hidden">Restart</span>
        </Button>
        <Button size="sm" variant="primary" onClick={() => check(false)}>
          <CheckCircle2 size={14} /> {isExam ? 'Submit exam' : 'Check my work'}
        </Button>
        <Button size="sm" variant="ghost" title="Leave mission (keeps the network)" onClick={() => (!isExam || confirm('Abandon the exam? It will not be graded.')) && setMission(null)}>
          <X size={14} />
        </Button>
      </div>

      <Modal open={modal === 'brief'} onClose={() => setModal(null)} title={info.title} wide>
        <Md text={info.brief} />
      </Modal>
      <Modal open={modal === 'hint'} onClose={() => setModal(null)} title="Hints">
        <ol className="list-decimal space-y-2 pl-5">
          {info.hints.slice(0, Math.max(1, hintsUsed)).map((h, i) => (
            <li key={i}>
              <Md text={h} />
            </li>
          ))}
        </ol>
        {hintsUsed < info.hints.length && <p className="mt-3 text-xs text-muted">Press Hint again for the next one.</p>}
      </Modal>
      <Modal open={modal === 'solution'} onClose={() => setModal(null)} title="Solution" wide>
        <Callout tone="warn">Try for yourself first - you learn far more by finding it with show commands.</Callout>
        <div className="mt-3">
          <Md text={info.solution || ''} />
        </div>
      </Modal>
      <Modal open={modal === 'result'} onClose={() => setModal(null)} title={results?.every((r) => r.pass) ? 'All checks passed' : 'Check results'} wide>
        {results && (
          <>
            <p className="mb-2 text-sm text-muted">
              {results.filter((r) => r.pass).length} of {results.length} checks passed. Checks run on a copy of your network, so nothing is changed.
            </p>
            <ul className="space-y-1.5">
              {results.map((r, i) => (
                <li key={i} className="flex gap-2 text-sm">
                  {r.pass ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-bad" />}
                  <div>
                    <div>{r.label}</div>
                    {!r.pass && r.detail && <div className="text-xs text-muted">{r.detail}</div>}
                  </div>
                </li>
              ))}
            </ul>
            {results.every((r) => r.pass) && info.explain && (
              <div className="mt-4 border-t border-line pt-3">
                <Md text={info.explain} />
              </div>
            )}
          </>
        )}
      </Modal>
    </div>
  );
}
