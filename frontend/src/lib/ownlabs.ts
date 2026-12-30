// Labs made by the user: saved with the projects (kind "lab"), shared as a file.
import { api, download } from './api';
import { forStudents, newOwnLab, parseOwnLab, plainTopo, type OwnLab } from '../engine/ownlab';
import { cloneTopology } from '../engine/scenario';
import type { Topology } from '../engine/types';
import { fileTopo, useSim } from './store';

export interface SavedLab {
  id: number;
  lab: OwnLab;
}

const save = (l: OwnLab) => ({ name: l.title.trim() || 'Lab', description: l.objective.slice(0, 500), data: l });

export async function loadLab(id: number): Promise<OwnLab> {
  const p = await api.project(id);
  const l = parseOwnLab(p.data);
  if (!l) throw new Error('This is not a lab.');
  return l;
}

export async function listLabs(): Promise<SavedLab[]> {
  const metas = await api.projects('lab');
  const all = await Promise.all(metas.map(async (m) => ({ id: m.id, lab: await loadLab(m.id).catch(() => null) })));
  return all.filter((x): x is SavedLab => !!x.lab).sort((a, b) => a.id - b.id);
}

export async function createLab(l: OwnLab): Promise<number> {
  return (await api.createProject({ ...save(l), kind: 'lab' })).id;
}

export const updateLab = (id: number, l: OwnLab) => api.updateProject(id, save(l));

/** "Make a lab": the network in the simulator becomes the start network of a new lab */
export async function labFromSimulator(): Promise<number> {
  const s = useSim.getState();
  return createLab(newOwnLab(fileTopo(s.topo), s.projectName && s.projectName !== 'Untitled network' ? s.projectName : 'My lab'));
}

/** write the network from the simulator into the lab */
export async function saveSlot(id: number, slot: 'start' | 'finish', topo: Topology): Promise<void> {
  const l = await loadLab(id);
  l[slot] = plainTopo(topo);
  await updateLab(id, l);
}

/** open one of the two networks in the simulator, to change it there */
export function buildSlot(id: number, l: OwnLab, slot: 'start' | 'finish') {
  const topo = cloneTopology(slot === 'finish' ? (l.finish ?? l.start) : l.start);
  useSim.getState().load(topo, { projectId: null, projectName: l.title, mission: { kind: 'make', id: String(id), title: l.title, startedAt: Date.now(), slot } });
}

const fileName = (l: OwnLab) => `${l.title.replace(/[^\w.-]+/g, '_') || 'lab'}.packetshala-lab.json`;

export function exportLab(l: OwnLab, students: boolean) {
  download(fileName(l), JSON.stringify(students ? forStudents(l) : l));
}

/** a lab file that somebody else made: returns the number of the saved lab */
export async function importLab(text: string): Promise<{ id: number; lab: OwnLab }> {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error('This file is not a PacketShala lab.');
  }
  const lab = parseOwnLab(j);
  if (!lab) throw new Error('This file is not a PacketShala lab.');
  return { id: await createLab(lab), lab };
}
