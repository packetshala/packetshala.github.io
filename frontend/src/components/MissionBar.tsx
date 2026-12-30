import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Lightbulb, BookOpen, RotateCcw, X, XCircle, Timer, KeyRound, Download } from 'lucide-react';
import { useSim, useApp } from '../lib/store';
import { missionInfo, restartMission, resultOf } from '../lib/missions';
import { points, scoreOf } from '../engine/teacher';
import { runChecks, type CheckResult } from '../engine/checks';
import { api, download } from '../lib/api';
import { saveSlot } from '../lib/ownlabs';
import { useNavigate } from 'react-router-dom';
import { Badge, Bi, Button, Md, Modal, Callout } from './ui';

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
  const expired = !!mission?.timeLimitSec && !mission.done && (now - mission.startedAt) / 1000 >= mission.timeLimitSec;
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
  const own = mission.kind === 'own' ? mission.own : undefined;
  const isTest = !!own?.test;
  const done = mission.done;
  const hintsUsed = mission.hintsUsed || 0;

  const finishExam = async (res: CheckResult[], reason: string) => {
    const correct = res.filter((r) => r.pass).length;
    await api
      .addAttempt({ mode: 'practical', title: info.title, total: res.length, correct, duration_sec: Math.round(elapsed), details: res.map((r) => ({ q: r.label, topic: 'practical', module: 'practical', ok: r.pass })) })
      .catch(() => toast('Could not save exam result (backend offline)', 'error'));
    toast(`${reason}: ${correct}/${res.length} checks passed`, correct === res.length ? 'ok' : 'info');
  };

  const saveResult = () => {
    const r = done ?? resultOf(mission);
    const who = [r.roll, r.name].filter(Boolean).join('_') || 'result';
    download(`${who}_${r.title}`.replace(/[^\p{L}\p{N}.-]+/gu, '_') + '.packetshala-result.json', JSON.stringify(r));
    toast('Result file saved: send it to your teacher.', 'ok');
  };
  const check = async (final = false) => {
    if (done) return setModal('result');
    if (own && (isTest || final)) {
      if (!final && !confirm('Submit your work? You can do this only once.')) return;
      const r = resultOf(mission, final);
      setResults(r.checks);
      setMission({ ...mission, done: r });
      setModal('result');
      await setLab(mission.id, r.score === r.max ? 'completed' : 'in_progress', info.title);
      toast(final ? 'The time is up. Your work was submitted.' : 'Submitted. Now save the result file for your teacher.', 'info');
      return;
    }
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
    if (ok && !solved && own?.feedback !== 'none') {
      setSolved(true);
      if (mission.kind === 'lab' || mission.kind === 'own') await setLab(mission.id, 'completed', info.title);
      else if (mission.kind === 'trouble') await setTrouble(mission.id, { solved: true, hints_used: hintsUsed });
      else api.event('office', mission.id, info.title);
      toast('All checks passed!', 'ok');
    }
  };

  checkRef.current = check;
  const shown: CheckResult[] | null = done?.checks ?? results;

  const hint = () => {
    setMission({ ...mission, hintsUsed: Math.min(hintsUsed + 1, info.hints.length) });
    setModal('hint');
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-accent/10 px-3 py-1.5 text-sm max-md:gap-1.5 max-md:px-2">
      <ClipboardCheck size={16} className="shrink-0 text-accent max-md:hidden" />
      <span className="font-semibold max-md:min-w-0 max-md:flex-1 max-md:truncate max-md:text-xs">{info.title}</span>
      {solved && <Badge tone="ok">Completed</Badge>}
      {done && <Badge tone="accent">Submitted{own?.feedback === 'none' ? '' : ` ${done.score}/${done.max}`}</Badge>}
      <span className="ml-2 flex items-center gap-1 font-mono text-xs text-muted" title={remaining !== null ? 'Time remaining' : 'Time spent'}>
        <Timer size={13} /> {done ? fmt((done.end - done.start) / 1000) : remaining !== null ? fmt(Math.max(0, remaining)) : fmt(elapsed)}
      </span>
      <div className="ml-auto flex flex-wrap gap-1.5 max-md:w-full">
        <Button size="sm" onClick={() => setModal('brief')} title="Instructions">
          <BookOpen size={14} /> <span className="max-md:hidden">Instructions</span>
        </Button>
        {!isExam && !done && info.hints.length > 0 && (
          <Button size="sm" onClick={hint}>
            <Lightbulb size={14} /> Hint {hintsUsed > 0 && `(${hintsUsed}/${info.hints.length})`}
          </Button>
        )}
        {!isExam && info.solution && (
          <Button size="sm" variant="ghost" onClick={() => setModal('solution')} title="Solution">
            <KeyRound size={14} /> <span className="max-md:hidden">Solution</span>
          </Button>
        )}
        {own && (done || own.ask) && (
          <Button size="sm" onClick={saveResult} title="A file for your teacher: your points and your network">
            <Download size={14} /> Save result file
          </Button>
        )}
        {!done && <Button size="sm" variant="ghost" onClick={() => confirm('Restart from the starting network? Your changes will be lost.') && restartMission()} title="Restart from the starting network">
          <RotateCcw size={14} /> <span className="max-md:hidden">Restart</span>
        </Button>}
        <Button size="sm" variant="primary" onClick={() => check(false)}>
          <CheckCircle2 size={14} /> {isExam ? 'Submit exam' : done ? 'My result' : isTest ? 'Submit' : 'Check my work'}
        </Button>
        <Button size="sm" variant="ghost" title="Leave mission (keeps the network)" onClick={() => (!isExam || confirm('Abandon the exam? It will not be graded.')) && (!isTest || !done || confirm('Have you saved the result file? It cannot be made again after you leave.')) && (!isTest || !!done || confirm('Leave the test without submitting?')) && setMission(null)}>
          <X size={14} />
        </Button>
      </div>

      <Modal open={modal === 'brief'} onClose={() => setModal(null)} title={info.title} wide>
        <Bi en={<Md text={info.brief} />} hi={info.hi?.brief && <Md text={info.hi.brief} />} />
      </Modal>
      <Modal open={modal === 'hint'} onClose={() => setModal(null)} title="Hints">
        <ol className="list-decimal space-y-2 pl-5">
          {info.hints.slice(0, Math.max(1, hintsUsed)).map((h, i) => (
            <li key={i}>
              <Bi en={<Md text={h} />} hi={info.hi?.hints?.[i] && <Md text={info.hi.hints[i]} />} />
            </li>
          ))}
        </ol>
        {hintsUsed < info.hints.length && <p className="mt-3 text-xs text-muted">Press Hint again for the next one.</p>}
      </Modal>
      <Modal open={modal === 'solution'} onClose={() => setModal(null)} title="Solution" wide>
        <Callout tone="warn">Try for yourself first - you learn far more by finding it with show commands.</Callout>
        <div className="mt-3">
          <Bi en={<Md text={info.solution || ''} />} hi={info.hi?.solution && <Md text={info.hi.solution} />} />
        </div>
      </Modal>
      <Modal open={modal === 'result'} onClose={() => setModal(null)} title={done ? 'Submitted' : results?.every((r) => r.pass) && own?.feedback !== 'none' ? 'All checks passed' : 'Check results'} wide>
        {shown && own?.feedback === 'none' && <p className="text-sm">{done ? 'Your work is submitted. Your teacher will tell you the result.' : 'Your teacher will check this lab.'}</p>}
        {shown && own && own.feedback !== 'none' && (
          <p className="mb-2 text-lg font-semibold" data-testid="score">
            {scoreOf(own.checks, shown).score} of {scoreOf(own.checks, shown).max} points
          </p>
        )}
        {done && (
          <div className="my-3">
            <Button variant="primary" onClick={saveResult}>
              <Download size={14} /> Save result file
            </Button>
            <p className="mt-1 text-xs text-muted">The file holds your name, the time, your points and your network. Send it to your teacher.</p>
          </div>
        )}
        {shown && !own?.feedback && (
          <>
            <p className="mb-2 text-sm text-muted">
              {shown.filter((r) => r.pass).length} of {shown.length} checks passed. Checks run on a copy of your network, so nothing is changed.
            </p>
            <ul className="space-y-1.5">
              {shown.map((r, i) => (
                <li key={i} className="flex gap-2 text-sm">
                  {r.pass ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-bad" />}
                  <div>
                    <div>
                      {r.label}
                      {own?.checks[i] && points(own.checks[i]) !== 1 && <span className="text-muted"> ({points(own.checks[i])} points)</span>}
                    </div>
                    {!r.pass && r.detail && <div className="text-xs text-muted">{r.detail}</div>}
                  </div>
                </li>
              ))}
            </ul>
            {shown.every((r) => r.pass) && info.explain && (
              <div className="mt-4 border-t border-line pt-3">
                <Bi en={<Md text={info.explain} />} hi={info.hi?.explain && <Md text={info.hi.explain} />} />
              </div>
            )}
          </>
        )}
      </Modal>
    </div>
  );
}
