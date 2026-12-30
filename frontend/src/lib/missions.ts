// Missions connect content (labs, troubleshooting, office scenarios, practical
// exams) to the simulator: they load a starting network and know how to grade it.
import type { Check } from '../engine/checks';
import { buildScenario } from '../engine/scenario';
import type { Topology } from '../engine/types';
import { labById } from '../data/labs';
import { troubleById, randomTrouble } from '../data/trouble';
import { officeById } from '../data/office';
import { PRACTICAL_EXAMS } from '../data/quiz';
import { labHi, ticketHi } from '../data/hi';
import { fileTopo, useSim, useApp, type Mission } from './store';
import { api } from './api';
import { solutionText, type OwnLab } from '../engine/ownlab';
import { scoreOf, seedOf, varyLab, points, type LabResult } from '../engine/teacher';
import { runChecks } from '../engine/checks';
import { emptyRuntime } from '../engine/devices';
import { cloneTopology } from '../engine/scenario';

export interface MissionInfo {
  title: string;
  brief: string; // markdown shown in the instructions modal
  checks: Check[];
  hints: string[];
  solution?: string; // markdown, shown on request (not in exams) or after solving
  explain?: string; // markdown shown after success
  /** the same in Hinglish */
  hi?: { brief?: string; hints?: string[]; solution?: string; explain?: string };
}

export function missionInfo(m: Mission): MissionInfo | null {
  if (m.kind === 'lab') {
    const l = labById(m.id);
    if (!l) return null;
    const hi = labHi(l);
    return {
      title: `Lab ${l.num}: ${l.title}`,
      brief: `**Objective:** ${l.objective}\n\n${l.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\n**Verify with:** ${l.verify.map((v) => `\`${v}\``).join(', ')}`,
      checks: l.checks,
      hints: l.errors.map((e) => `Common error: ${e}`),
      solution: l.config.map((c) => `**${c.device}**\n\`\`\`\n${c.commands}\n\`\`\``).join('\n\n') + (l.solveHosts ? '\n\nAlso renew DHCP / set the host settings described in the steps.' : ''),
      hi: hi && { brief: `**Lakshya:** ${hi.objective}\n\n${hi.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`, hints: hi.errors.map((e) => `Aam galti: ${e}`) },
    };
  }
  if (m.kind === 'own') {
    const l = m.own;
    if (!l) return null;
    return {
      title: l.title,
      brief: `${l.objective ? `**Objective:** ${l.objective}\n\n` : ''}${l.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
      checks: l.checks,
      hints: l.hints,
      solution: l.test ? undefined : l.solution,
    };
  }
  if (m.kind === 'trouble') {
    const p = troubleById(m.id);
    if (!p) return null;
    const hi = ticketHi(p);
    return {
      title: `Troubleshooting: ${p.title}`,
      brief: `**Ticket:**\n\n${p.symptom}\n\n**Task:** ${p.task}`,
      checks: p.checks,
      hints: p.hints,
      solution: `**What was wrong:** ${p.wrong}\n\n**Fix:** ${p.fix}`,
      explain: `### What was wrong?\n${p.wrong}\n\n### Why did it happen?\n${p.why}\n\n### How did the fix work?\n${p.fix}\n\n### Verify with\n${p.verify.map((v) => `- \`${v}\``).join('\n')}`,
      hi: hi && { brief: `**Ticket:**\n\n${hi.symptom}\n\n**Kaam:** ${hi.task}`, hints: hi.hints, solution: `**Kya galat tha:** ${hi.wrong}\n\n**Theek kaise hua:** ${hi.fix}`, explain: `### Kya galat tha?\n${hi.wrong}\n\n### Kyun hua?\n${hi.why}\n\n### Theek kaise hua?\n${hi.fix}` },
    };
  }
  if (m.kind === 'office') {
    const [oid, idx] = m.id.split('#');
    const o = officeById(oid);
    if (!o) return null;
    if (idx === undefined)
      return { title: `Office: ${o.title}`, brief: `${o.summary}\n\nThis is the complete working design. Explore it, run pings and show commands, then press **Check my work** to verify it.`, checks: o.checks, hints: [] };
    const c = o.challenges[Number(idx)];
    if (!c) return null;
    return {
      title: `${o.title} - ${c.title}`,
      brief: `**Ticket:** ${c.ticket}\n\nFind and fix the problem without breaking the rest of the design.`,
      checks: [...c.checks, ...o.checks],
      hints: [c.hint],
      solution: c.solution,
      explain: c.solution,
    };
  }
  if (m.kind === 'exam') {
    const [pid, src] = m.id.split('|');
    const px = PRACTICAL_EXAMS.find((p) => p.id === pid);
    if (!px) return null;
    const inner: Mission = { ...m, kind: px.source.kind, id: src };
    const i = missionInfo(inner);
    if (!i) return null;
    const lab = px.source.kind === 'lab' ? labById(src) : undefined;
    const brief = lab ? `**Objective:** ${lab.objective}\n\n**IP plan:**\n${lab.ipTable.map((r) => `- ${r.device} ${r.iface}: ${r.ip} ${r.mask}${r.note ? ` (${r.note})` : ''}`).join('\n')}\n\nNo step-by-step help in exam mode. Use the CLI and show commands.` : i.brief;
    return { title: `Practical exam: ${px.title}`, brief, checks: i.checks, hints: [], explain: i.explain, hi: lab ? undefined : { brief: i.hi?.brief, explain: i.hi?.explain } };
  }
  return null;
}

function startTopo(m: Mission): Topology | null {
  let spec;
  if (m.kind === 'own' || m.kind === 'make') return m.own ? cloneTopology(m.own.start) : null;
  if (m.kind === 'lab') spec = labById(m.id)?.start;
  else if (m.kind === 'trouble') spec = troubleById(m.id)?.spec;
  else if (m.kind === 'office') {
    const [oid, idx] = m.id.split('#');
    const o = officeById(oid);
    if (!o) return null;
    const { topo } = buildScenario(o.spec);
    if (idx !== undefined) o.challenges[Number(idx)]?.break(topo);
    return topo;
  } else if (m.kind === 'exam') {
    const [, src] = m.id.split('|');
    const px = PRACTICAL_EXAMS.find((p) => m.id.startsWith(p.id + '|'));
    return startTopo({ ...m, kind: px!.source.kind, id: src });
  }
  if (!spec) return null;
  return buildScenario(spec).topo;
}

/** Load a mission into the simulator. Returns false if the id is unknown. */
export function startMission(kind: Mission['kind'], id: string, opts: { timeLimitSec?: number } = {}): boolean {
  if (kind === 'exam' && !id.includes('|')) {
    const px = PRACTICAL_EXAMS.find((p) => p.id === id);
    if (!px) return false;
    const src = px.source.kind === 'trouble' && px.source.id === 'random' ? randomTrouble(2).id : px.source.id;
    id = `${px.id}|${src}`;
    opts.timeLimitSec = px.minutes * 60;
  }
  if (kind === 'trouble' && id === 'random') id = randomTrouble(2).id;
  const m: Mission = { kind, id, title: '', startedAt: Date.now(), timeLimitSec: opts.timeLimitSec, hintsUsed: 0 };
  const info = missionInfo(m);
  const topo = startTopo(m);
  if (!info || !topo) return false;
  topo.mission = true;
  m.title = info.title;
  useSim.getState().load(topo, { projectId: null, projectName: info.title, mission: m });
  const app = useApp.getState();
  if (kind === 'lab') {
    if (app.labs[id]?.status !== 'completed') app.setLab(id, 'in_progress', info.title);
  } else if (kind === 'trouble') app.setTrouble(id, { attempt: true });
  api.event('start', `${kind}:${id}`, info.title);
  return true;
}

/** Start a lab that the user made (or got as a file). id = number of the saved lab. */
export function startOwnLab(id: number | string, lab: OwnLab, student?: { name: string; roll: string }): boolean {
  const l = student ? varyLab(lab, seedOf(student.name, student.roll)) : lab;
  const own: OwnLab = { ...l, results: undefined, solution: l.solution || (l.finish ? solutionText(l.start, l.finish) : undefined), finish: undefined };
  const topo = cloneTopology(l.start);
  topo.mission = true;
  const m: Mission = { kind: 'own', id: `own-${id}`, title: l.title, startedAt: Date.now(), hintsUsed: 0, own, ...(student ? { student } : {}), ...(l.minutes ? { timeLimitSec: l.minutes * 60 } : {}) };
  useSim.getState().load(topo, { projectId: null, projectName: l.title, mission: m });
  const app = useApp.getState();
  if (app.labs[m.id]?.status !== 'completed') void app.setLab(m.id, 'in_progress', l.title);
  api.event('start', `own:${id}`, l.title);
  return true;
}

export function restartMission() {
  const m = useSim.getState().mission;
  if (!m) return;
  const topo = startTopo(m);
  if (topo) topo.mission = true;
  if (topo) useSim.getState().load(topo, { mission: { ...m, startedAt: m.kind === 'exam' || m.own?.test ? m.startedAt : Date.now() } });
}

/** the result of an own lab as it is now: for the file that the student sends to the teacher */
export function resultOf(m: Mission, late = false): LabResult {
  const own = m.own!;
  const net = fileTopo(useSim.getState().topo);
  delete net.diary;
  delete net.pics;
  const res = runChecks(net, own.checks);
  for (const d of Object.values(net.devices)) d.runtime = { ...emptyRuntime(), leases: d.runtime.leases ?? [] };
  return {
    packetshalaResult: 1,
    uid: own.uid ?? '',
    title: own.title,
    name: m.student?.name ?? '',
    roll: m.student?.roll ?? '',
    start: m.startedAt,
    end: Date.now(),
    hints: m.hintsUsed ?? 0,
    ...(late ? { late } : {}),
    ...scoreOf(own.checks, res),
    checks: res.map((r, i) => ({ label: r.label, pass: r.pass, pts: points(own.checks[i]) })),
    net,
  };
}
