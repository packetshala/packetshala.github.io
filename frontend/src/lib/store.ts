import { makeLink, validateConnection } from '../engine/cables';
import { DEFAULT_MODEL, hasHardware, type HwType } from '../engine/hardware';
import { create } from 'zustand';
import type { CableType, Device, DeviceType, Link, Topology, Shape } from '../engine/types';
import { addressOf, canTest, runSaved, runTest, together, type FlowTest, type SavedTest, type Scenario, type SimView, type TestType } from '../engine/flow';
import { nextMoment, stepsOf } from '../engine/background';
import { listen, record } from '../engine/talk';
import { nextJob } from '../engine/cli/session';
import type { OwnPacket } from '../engine/own';
import { netTime } from '../engine/time';
import { readPref, savePref } from './prefs';
import { addPic, tidyPics } from './pics';
import { fromTemplate, useTemplates } from './templates';
import { tidyClusters } from '../engine/clusters';
import { cleanDiary, record as record_, snap, type Snap } from '../engine/diary';
import { ownPart, withRemote } from '../engine/multi';
import { measure } from '../engine/places';
import type { OwnLab } from '../engine/ownlab';
import { LOCKS, type LabResult, type Lock } from '../engine/teacher';
import { createDevice, emptyTopology, findIface, isIosDevice, newId, mkIface } from '../engine/devices';
import { bootThings } from '../engine/things';
import { bootPhones } from '../engine/telephony';
import { announce, watch } from '../engine/events';
import { powerCycleAll, tick } from '../engine/live';
import { saveStartup } from '../engine/cli/ios';
import { Session } from '../engine/cli/session';
import { isCalm, isPhone } from './usePhone';
import { api, type LabProg, type TopicProg, type TroubleProg } from './api';

// ---------------------------------------------------------------------------
// App-wide state: settings, progress, notifications
// ---------------------------------------------------------------------------
export type Lang = 'en' | 'hi' | 'both';
export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'ok' | 'error';
}

interface AppState {
  theme: 'dark' | 'light';
  lang: Lang;
  profile: { name: string; goal: string; examDate: string };
  backendOk: boolean | null;
  labs: Record<string, LabProg>;
  topics: Record<string, TopicProg>;
  trouble: Record<string, TroubleProg>;
  toasts: Toast[];
  init: () => Promise<void>;
  refreshProgress: () => Promise<void>;
  setTheme: (t: 'dark' | 'light') => void;
  setLang: (l: Lang) => void;
  setProfile: (p: Partial<AppState['profile']>) => void;
  toast: (text: string, kind?: Toast['kind']) => void;
  setLab: (id: string, status: LabProg['status'], label?: string) => Promise<void>;
  setTopic: (id: string, s: { completed?: boolean; bookmarked?: boolean }, label?: string) => Promise<void>;
  setTrouble: (id: string, s: { solved?: boolean; hints_used?: number; attempt?: boolean }) => Promise<void>;
}

const localSettings = (() => {
  try {
    return JSON.parse(localStorage.getItem('netlab.settings') || '{}');
  } catch {
    return {};
  }
})();

function applyTheme(t: 'dark' | 'light') {
  document.documentElement.classList.toggle('dark', t === 'dark');
}
applyTheme(localSettings.theme || 'dark');

let toastId = 0;

export const useApp = create<AppState>((set, get) => ({
  theme: localSettings.theme || 'dark',
  lang: localSettings.lang || 'both',
  profile: localSettings.profile || { name: '', goal: 'Pass CCNA 200-301', examDate: '' },
  backendOk: null,
  labs: {},
  topics: {},
  trouble: {},
  toasts: [],
  init: async () => {
    try {
      await api.health();
      set({ backendOk: true });
      const s = await api.settings();
      const patch: Partial<AppState> = {};
      if (s.theme === 'dark' || s.theme === 'light') patch.theme = s.theme;
      if (s.lang) patch.lang = s.lang as Lang;
      if (s.profile) patch.profile = { ...get().profile, ...(s.profile as object) };
      set(patch);
      applyTheme(get().theme);
      await get().refreshProgress();
    } catch {
      set({ backendOk: false });
    }
  },
  refreshProgress: async () => {
    const p = await api.progress();
    set({
      labs: Object.fromEntries(p.labs.map((x) => [x.lab_id, x])),
      topics: Object.fromEntries(p.topics.map((x) => [x.topic_id, x])),
      trouble: Object.fromEntries(p.trouble.map((x) => [x.problem_id, x])),
    });
  },
  setTheme: (theme) => {
    set({ theme });
    applyTheme(theme);
    persistSettings(get());
  },
  setLang: (lang) => {
    set({ lang });
    persistSettings(get());
  },
  setProfile: (p) => {
    set({ profile: { ...get().profile, ...p } });
    persistSettings(get());
  },
  toast: (text, kind = 'info') => {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, text, kind }] });
    // long messages stay longer so they can be read (about 60 ms per character, 4 to 15 seconds)
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), Math.min(15000, Math.max(4000, text.length * 60)));
  },
  setLab: async (id, status, label) => {
    try {
      const r = await api.setLab(id, status);
      set({ labs: { ...get().labs, [id]: r } });
      if (label) api.event(status === 'completed' ? 'lab_completed' : 'lab', id, label);
    } catch (e) {
      get().toast(`Could not save progress: ${(e as Error).message}`, 'error');
    }
  },
  setTopic: async (id, s, label) => {
    try {
      const r = await api.setTopic(id, s);
      set({ topics: { ...get().topics, [id]: r } });
      if (label && s.completed) api.event('topic_completed', id, label);
    } catch (e) {
      get().toast(`Could not save progress: ${(e as Error).message}`, 'error');
    }
  },
  setTrouble: async (id, s) => {
    try {
      const r = await api.setTrouble(id, s);
      set({ trouble: { ...get().trouble, [id]: r } });
    } catch (e) {
      get().toast(`Could not save progress: ${(e as Error).message}`, 'error');
    }
  },
}));

function persistSettings(s: AppState) {
  const v = { theme: s.theme, lang: s.lang, profile: s.profile };
  localStorage.setItem('netlab.settings', JSON.stringify(v));
  if (s.backendOk) api.saveSettings(v).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Simulator workspace state
// ---------------------------------------------------------------------------
export interface Mission {
  /** own = a lab made by the user; make = the user is building the networks of an own lab */
  kind: 'lab' | 'trouble' | 'office' | 'exam' | 'own' | 'make';
  id: string;
  title: string;
  startedAt: number;
  timeLimitSec?: number;
  hintsUsed?: number;
  /** own labs carry their content along, so they survive a restart (and a deleted lab) */
  own?: OwnLab;
  student?: { name: string; roll: string };
  /** the work has been submitted (test) */
  done?: LabResult;
  slot?: 'start' | 'finish';
}

/** has the teacher (or the exam) closed this? */
export const isLocked = (m: Mission | null | undefined, k: Lock): boolean => (m?.kind === 'exam' ? k === 'devices' || k === 'physical' || k === 'ai' : m?.kind === 'own' && !!m.own?.locks?.includes(k));
export const useLocked = (k: Lock) => useSim((s) => isLocked(s.mission, k));
/** says so, too */
function refuse(m: Mission | null, k: Lock): boolean {
  if (m?.kind !== 'own' || !isLocked(m, k)) return false;
  useApp.getState().toast(`Your teacher has switched this off: ${LOCKS[k].toLowerCase()}.`, 'info');
  return true;
}

interface SimState {
  topo: Topology;
  version: number;
  selected: string | null;
  selectedLink: string | null;
  projectId: number | null;
  projectName: string;
  dirty: boolean;
  mission: Mission | null;
  /** packet flow: the test that is shown, its current step, and how it is shown */
  sim: SimView | null;
  simStep: number;
  simNo: number; // counts the tests: a new one starts its movement again
  flowOpen: boolean;
  flowPlaying: boolean;
  flowSpeed: number;
  /** open the panel after every ping, DHCP request, web page ... (also from a terminal) */
  flowAuto: boolean;
  flowType: TestType;
  /** values of the own packet */
  flowOwn: OwnPacket;
  /** what the panel shows: one test, the packets of the whole network, the list of saved tests */
  flowTab: 'test' | 'net' | 'list';
  setFlowTab: (t: 'test' | 'net' | 'list') => void;
  /** details of a step: packet, osi or headers */
  flowView: string;
  setFlowView: (v: string) => void;
  /** the last test, while another tab is open */
  lastTest: SimView | null;
  /** simulation: the time stands still and goes on from packet to packet */
  simulation: boolean;
  setSimulation: (on: boolean) => void;
  capture: SimView;
  /** let the time run until somebody sends the next packet */
  captureNext: (play?: boolean) => boolean;
  captureClear: () => void;
  /** protocols that are not listed */
  netHidden: string[];
  setNetHidden: (l: string[]) => void;
  /** saved tests */
  editTests: (fn: (s: Scenario[]) => void) => void;
  runList: (tests: SavedTest[], how: 'each' | 'together') => void;
  /** "click two devices": the sender is chosen first, then the receiver */
  pduPick: { from?: string } | null;
  /** a picture of the canvas is being made: no packet on it */
  clean: boolean;
  showIps: boolean;
  showPorts: boolean;
  /** real waiting times: amber lights for 30 seconds ... */
  waits: boolean;
  setWaits: (on: boolean) => void;
  /** something has changed by itself (the time runs): draw it, but the project is not "changed" */
  pulse: () => void;
  forward: (ms: number) => void;
  powerCycle: (save: boolean) => void;
  cable: CableType | 'auto';
  pendingConnect: { a: string; b: string; sticky?: boolean } | null;
  /** palette tool: click the canvas to place this device (sticky = Ctrl+click, keeps placing) */
  placing: { type: DeviceType | 'note' | Shape['kind']; sticky: boolean; tpl?: string; model?: string } | null;
  /** canvas-level undo / redo (JSON snapshots of the topology) */
  past: string[];
  future: string[];
  clipboard: string | null;
  snapshot: () => void;
  undo: () => boolean;
  redo: () => boolean;
  copyDevices: (ids: string[]) => number;
  pasteDevices: (at?: { x: number; y: number }) => string[];
  removeMany: (deviceIds: string[], linkIds: string[], noteIds?: string[]) => void;
  addNote: (x: number, y: number, text?: string) => string;
  addShape: (kind: Shape['kind'], x: number, y: number) => string;
  /** returns an error message, or null when renamed */
  renameDevice: (id: string, name: string) => string | null;
  newModels: Record<HwType, string>; // hardware model used for newly added routers / switches
  load: (t: Topology, meta?: { projectId?: number | null; projectName?: string; mission?: Mission | null }) => void;
  touch: () => void;
  /** changes made by the user on this computer */
  touches: number;
  /** when this network was opened */
  opened: number;
  mutate: (fn: (t: Topology) => void) => void;
  /** in the simulation: packets that are sent because of f (syslog, new neighbours) join the list */
  during: <T>(f: () => T) => T;
  select: (id: string | null) => void;
  selectLink: (id: string | null) => void;
  addDevice: (type: DeviceType, x: number, y: number, tpl?: string, model?: string) => string;
  removeDevice: (id: string) => void;
  duplicateDevice: (id: string) => void;
  connect: (a: string, ai: string, b: string, bi: string, cable: CableType) => string | null;
  removeLink: (id: string) => void;
  /** show a test in the packet flow; play = the packet starts to move by itself */
  setSim: (s: SimView | null, play?: boolean) => void;
  setSimStep: (n: number) => void;
  setFlow: (p: { speed?: number; auto?: boolean }) => void;
  runFlow: (t: FlowTest) => void;
  /** a device was clicked while "click two devices" is on */
  pickPdu: (id: string) => void;
  setProject: (id: number | null, name: string) => void;
  setMission: (m: Mission | null) => void;
  set: (p: Partial<SimState>) => void;
}

const sessions = new Map<string, Session>();
export function getSession(topo: Topology, deviceId: string): Session {
  let s = sessions.get(deviceId);
  if (!s || s.topo !== topo) {
    if (s && s.topo !== topo) s.setTopology(topo);
    if (!s) {
      s = new Session(topo, deviceId, { window: true });
      sessions.set(deviceId, s);
    }
  }
  return s;
}
export function hasSession(deviceId: string) {
  return sessions.has(deviceId);
}
export function resetSessions() {
  sessions.clear();
}

function loadWorkspace(): { topo: Topology; projectId: number | null; projectName: string; mission: Mission | null } {
  try {
    const w = JSON.parse(localStorage.getItem('netlab.workspace') || 'null');
    if (w && w.topo && w.topo.devices) return w;
  } catch {
    /* ignore */
  }
  return { topo: emptyTopology(), projectId: null, projectName: 'Untitled network', mission: null };
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function autosave(s: SimState) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      writeDiary(s);
      localStorage.setItem('netlab.workspace', JSON.stringify({ topo: fileTopo(s.topo), projectId: s.projectId, projectName: s.projectName, mission: s.mission }));
    } catch {
      /* storage full - ignore */
    }
  }, 500);
}

let diaryAt: { snap: Snap; touches: number } | undefined;
/** compare with the last look and write the difference into the work diary */
export function writeDiary(s: { topo: Topology; touches: number } = useSim.getState()): void {
  if (diaryAt && diaryAt.touches === s.touches) return;
  diaryAt = { snap: diaryAt ? record_(s.topo, diaryAt.snap) : snap(s.topo), touches: s.touches };
}
/** another network is open: its configuration now is the start */
const startDiary = (t: Topology, touches: number) => (cleanDiary(t), (diaryAt = { snap: snap(t), touches }));

/** from now on the time of this network runs; it starts with all ports and elections settled */
function begin(t: Topology) {
  tidyPics(t);
  tidyClusters(t);
  t.live = true;
  t.quick = !readPref('live.waits', true);
  for (const d of Object.values(t.devices)) delete d.runtime.startsAt;
  t.rev++;
  watch(t);
}

/** a copy of the network for a file, a project or the workspace */
export function fileTopo(t: Topology): Topology {
  const c = JSON.parse(JSON.stringify(ownPart(t))) as Topology;
  tidyClusters(c);
  tidyPics(c);
  return c;
}
/** undo steps hold the network without its pictures: those are big, and never change */
const pack = (t: Topology) => JSON.stringify({ ...ownPart(t), pics: undefined, diary: undefined });
const unpack = (s: string, now: Topology): Topology => withRemote({ ...(JSON.parse(s) as Topology), ...(now.pics ? { pics: now.pics } : {}), ...(now.diary ? { diary: now.diary } : {}) }, now);

const initial = loadWorkspace();
begin(initial.topo);
startDiary(initial.topo, 0);
const HISTORY = 60;
const saved = (t: Topology): SavedTest[] => t.scenarios?.flatMap((s) => s.tests) ?? [];
const EMPTY_CAPTURE: SimView = { title: 'Packets of the whole network', steps: [], ok: true };
/** the list of the whole network keeps so many steps */
const KEEP = 1500;

/** put an undo/redo snapshot in place without resetting terminals (sessions re-attach in getSession) */
function restore(t: Topology) {
  const st = useSim.getState();
  for (const id of [...sessions.keys()]) if (!t.devices[id]) sessions.delete(id);
  begin(t);
  useSim.setState({
    topo: t,
    version: st.version + 1,
    touches: st.touches + 1,
    selected: st.selected && t.devices[st.selected] ? st.selected : null,
    selectedLink: null,
    sim: null,
    flowPlaying: false,
    pduPick: null,
    pendingConnect: null,
    dirty: true,
  });
  autosave(useSim.getState());
}

export const useSim = create<SimState>((set, get) => ({
  topo: initial.topo,
  version: 0,
  selected: null,
  selectedLink: null,
  projectId: initial.projectId,
  projectName: initial.projectName,
  dirty: false,
  touches: 0,
  mission: initial.mission,
  sim: null,
  simStep: 0,
  simNo: 0,
  flowOpen: false,
  flowPlaying: false,
  flowSpeed: readPref('flow.speed', 1),
  flowAuto: readPref('flow.autoopen', true),
  flowType: 'ping',
  flowOwn: { app: 'ping' },
  flowView: readPref('flow.view', 'packet'),
  setFlowView: (v) => {
    savePref('flow.view', v);
    set({ flowView: v });
  },
  flowTab: 'test',
  lastTest: null,
  simulation: false,
  capture: EMPTY_CAPTURE,
  netHidden: readPref('flow.netHidden', []),
  pduPick: null,
  clean: false,
  showIps: true,
  showPorts: true,
  waits: readPref('live.waits', true),
  cable: 'auto',
  pendingConnect: null,
  placing: null,
  past: [],
  future: [],
  clipboard: null,
  newModels: { ...DEFAULT_MODEL, firewall: 'ASA5506-X' }, // the labs use the simple model
  load: (t, meta = {}) => {
    resetSessions();
    begin(t);
    startDiary(t, get().touches);
    set({
      topo: t,
      opened: Date.now(),
      version: get().version + 1,
      selected: null,
      selectedLink: null,
      dirty: false,
      sim: null,
      flowPlaying: false,
      pduPick: null,
      past: [],
      future: [],
      placing: null,
      pendingConnect: null,
      projectId: meta.projectId !== undefined ? meta.projectId : get().projectId,
      projectName: meta.projectName ?? get().projectName,
      mission: meta.mission !== undefined ? meta.mission : get().mission,
      capture: EMPTY_CAPTURE,
      lastTest: null,
      flowTab: 'test',
    });
    autosave(get());
  },
  opened: Date.now(),
  touch: () => {
    const t = get().topo;
    if (t.phys?.count) measure(t);
    bootThings(t);
    bootPhones(t);
    // links, neighbours and spanning tree may have changed: the devices write their messages
    get().during(() => announce(t));
    set({ version: get().version + 1, dirty: true, touches: get().touches + 1 });
    autosave(get());
  },
  during: (f) => {
    if (!get().simulation) return f();
    const { result, steps } = listen(f);
    const add = steps.filter((s) => !get().netHidden.includes(s.msg?.proto ?? ''));
    if (add.length) {
      const { capture, topo, simNo } = get();
      const t = netTime(topo);
      const old = capture.steps.slice(-KEEP);
      const next = { ...capture, steps: [...old, ...add.map((x, k) => ({ ...x, t: t + k + 1 }))] };
      set({ capture: next, ...(get().flowTab === 'net' ? { sim: next, simStep: old.length, simNo: simNo + 1 } : {}) });
    }
    return result;
  },
  pulse: () => {
    bootThings(get().topo);
    bootPhones(get().topo);
    announce(get().topo);
    set({ version: get().version + 1 });
    autosave(get());
  },
  forward: (ms) => {
    tick(get().topo, ms);
    get().pulse();
  },
  powerCycle: (save) => {
    const t = get().topo;
    if (save) for (const d of Object.values(t.devices)) if (d.ios && isIosDevice(d)) saveStartup(d);
    powerCycleAll(t);
    get().touch();
  },
  setWaits: (on) => {
    savePref('live.waits', on);
    const t = get().topo;
    t.quick = !on;
    if (!on) for (const d of Object.values(t.devices)) delete d.runtime.startsAt;
    t.rev++;
    set({ waits: on });
    get().pulse();
  },
  mutate: (fn) => {
    fn(get().topo);
    get().topo.rev++;
    get().touch();
  },
  select: (id) => set({ selected: id, selectedLink: null }),
  selectLink: (id) => set({ selectedLink: id, selected: null }),
  addDevice: (type, x, y, tpl, model) => {
    if (refuse(get().mission, 'devices')) return '';
    get().snapshot();
    const t = get().topo;
    const own = tpl ? useTemplates.getState().list.find((k) => k.id === tpl) : undefined;
    const d = own ? fromTemplate(t, own, x, y) : createDevice(t, type, { x, y, model: model ?? (hasHardware(type) ? get().newModels[type] : undefined) });
    if (own?.pic) d.icon = addPic(t, own.pic);
    t.devices[d.id] = d;
    t.rev++;
    get().touch();
    // on a phone the device window fills the screen, so it opens only on a tap
    if (!isPhone()) set({ selected: d.id });
    return d.id;
  },
  removeDevice: (id) => {
    if (get().topo.devices[id]?.remote || refuse(get().mission, 'devices')) return;
    get().snapshot();
    const t = get().topo;
    delete t.devices[id];
    t.links = t.links.filter((l) => l.a.device !== id && l.b.device !== id);
    if (t.traffic) t.traffic = t.traffic.filter((f) => f.from !== id);
    tidyClusters(t);
    sessions.delete(id);
    t.rev++;
    set({ selected: null });
    get().touch();
  },
  duplicateDevice: (id) => {
    const t = get().topo;
    const src = t.devices[id];
    if (!src || src.remote || refuse(get().mission, 'devices')) return;
    get().snapshot();
    const copy = JSON.parse(JSON.stringify(src));
    const fresh = createDevice(t, src.type, { x: src.x + 60, y: src.y + 60 });
    copy.id = fresh.id;
    copy.name = fresh.name;
    copy.x = fresh.x;
    copy.y = fresh.y;
    copy.interfaces.forEach((i: { mac: string; ip?: string }, k: number) => {
      i.mac = (fresh.interfaces[k] ?? mkIface(t, 'x', 'eth', 1)).mac;
      if (src.type !== 'switch') i.ip = undefined;
    });
    copy.runtime = fresh.runtime;
    copy.startup = null;
    t.devices[copy.id] = copy;
    t.rev++;
    set({ selected: copy.id });
    get().touch();
  },
  connect: (a, ai, b, bi, cable) => {
    const t = get().topo;
    if (isLocked(get().mission, 'cables')) return 'Your teacher has switched this off: add or remove cables.';
    const err = validateConnection(t, a, ai, b, bi, cable);
    if (err) return err;
    get().snapshot();
    t.links.push(makeLink(newId(t, 'L'), a, ai, b, bi, cable, t));
    t.rev++;
    get().touch();
    return null;
  },
  removeLink: (id) => {
    if (id.startsWith('r:') || refuse(get().mission, 'cables')) return; // r: = a cable of the other user
    const t = get().topo;
    if (t.links.some((l) => l.id === id)) get().snapshot();
    t.links = t.links.filter((l) => l.id !== id);
    t.rev++;
    set({ selectedLink: null });
    get().touch();
  },
  snapshot: () => {
    const past = [...get().past, pack(get().topo)];
    if (past.length > HISTORY) past.shift();
    set({ past, future: [] });
  },
  undo: () => {
    const { past, future, topo } = get();
    if (!past.length) return false;
    const prev = unpack(past[past.length - 1], topo);
    set({ past: past.slice(0, -1), future: [...future, pack(topo)] });
    restore(prev);
    return true;
  },
  redo: () => {
    const { past, future, topo } = get();
    if (!future.length) return false;
    const next = unpack(future[future.length - 1], topo);
    set({ future: future.slice(0, -1), past: [...past, pack(topo)] });
    restore(next);
    return true;
  },
  copyDevices: (ids) => {
    const t = get().topo;
    const devs = ids.map((i) => t.devices[i]).filter((d) => d && !d.remote);
    if (!devs.length) return 0;
    const inSet = new Set(devs.map((d) => d.id));
    const links = t.links.filter((l) => !l.derived && inSet.has(l.a.device) && inSet.has(l.b.device));
    set({ clipboard: JSON.stringify({ devices: devs, links }) });
    return devs.length;
  },
  pasteDevices: (at) => {
    const clip = get().clipboard;
    if (!clip || refuse(get().mission, 'devices')) return [];
    const { devices, links } = JSON.parse(clip) as { devices: Device[]; links: Link[] };
    if (!devices.length) return [];
    get().snapshot();
    const t = get().topo;
    const minX = Math.min(...devices.map((d) => d.x));
    const minY = Math.min(...devices.map((d) => d.y));
    // paste at the cursor, or 60 px down-right of the original (further if that spot is taken)
    let dx = at ? at.x - minX : 60;
    let dy = at ? at.y - minY : 60;
    if (!at) {
      const occupied = (x: number, y: number) => Object.values(t.devices).some((d) => Math.abs(d.x - x) < 30 && Math.abs(d.y - y) < 30);
      while (devices.some((d) => occupied(d.x + dx, d.y + dy)) && dx < 1200) (dx += 40), (dy += 40);
    }
    const idMap = new Map<string, string>();
    const ids: string[] = [];
    for (const src of devices) {
      const fresh = createDevice(t, src.type, { x: src.x + dx, y: src.y + dy });
      const copy = JSON.parse(JSON.stringify(src)) as Device;
      copy.id = fresh.id;
      copy.name = fresh.name;
      copy.x = Math.round(fresh.x);
      copy.y = Math.round(fresh.y);
      copy.interfaces.forEach((i, k) => {
        i.mac = (fresh.interfaces[k] ?? mkIface(t, 'x', 'eth', 1)).mac;
        if (src.type !== 'switch') i.ip = undefined; // avoid duplicate IP addresses
      });
      copy.runtime = fresh.runtime;
      copy.startup = null;
      t.devices[copy.id] = copy;
      idMap.set(src.id, copy.id);
      ids.push(copy.id);
    }
    for (const l of links) {
      const a = idMap.get(l.a.device);
      const b = idMap.get(l.b.device);
      if (!a || !b) continue;
      const nl: Link = { ...l, id: newId(t, 'L'), a: { device: a, iface: l.a.iface }, b: { device: b, iface: l.b.iface } };
      if (l.dce) nl.dce = idMap.get(l.dce);
      t.links.push(nl);
    }
    t.rev++;
    set({ selected: ids.length === 1 ? ids[0] : null, selectedLink: null });
    get().touch();
    return ids;
  },
  removeMany: (deviceIds, linkIds, noteIds = []) => {
    const t = get().topo;
    // a closed cluster stands for its devices
    const dev = new Set([...deviceIds, ...(t.clusters ?? []).filter((c) => noteIds.includes(c.id) && !c.open).flatMap((c) => c.ids)].filter((i) => t.devices[i] && !t.devices[i].remote));
    const lnk = new Set(linkIds);
    const nts = new Set(noteIds);
    const hits = dev.size + t.links.filter((l) => lnk.has(l.id)).length + (t.notes || []).filter((n) => nts.has(n.id)).length;
    if (!hits && !(t.shapes || []).some((x) => nts.has(x.id))) return;
    if ((dev.size && refuse(get().mission, 'devices')) || (t.links.some((l) => lnk.has(l.id)) && refuse(get().mission, 'cables'))) return;
    get().snapshot();
    for (const i of dev) {
      delete t.devices[i];
      sessions.delete(i);
    }
    t.links = t.links.filter((l) => !lnk.has(l.id) && !dev.has(l.a.device) && !dev.has(l.b.device));
    t.notes = (t.notes || []).filter((n) => !nts.has(n.id));
    if (t.shapes) t.shapes = t.shapes.filter((x) => !nts.has(x.id));
    tidyClusters(t);
    t.rev++;
    set({ selected: null, selectedLink: null });
    get().touch();
  },
  addNote: (x, y, text = 'Note') => {
    get().snapshot();
    const t = get().topo;
    if (!t.notes) t.notes = [];
    const id = newId(t, 'n');
    t.notes.push({ id, x: Math.round(x), y: Math.round(y), text });
    t.rev++;
    get().touch();
    return id;
  },
  addShape: (kind, x, y) => {
    get().snapshot();
    const t = get().topo;
    const id = newId(t, 's');
    const [w, h] = kind === 'line' ? [200, 6] : kind === 'ellipse' ? [240, 180] : [300, 200];
    (t.shapes = t.shapes || []).push({ id, kind, x: Math.round(x - w / 2), y: Math.round(y - h / 2), w, h, color: '#2f7fd6', ...(kind === 'line' ? {} : { fill: true }) });
    t.rev++;
    get().touch();
    return id;
  },
  renameDevice: (id, name) => {
    const t = get().topo;
    const dev = t.devices[id];
    const n = name.trim();
    if (!dev || !n || n === dev.name) return null;
    if (dev.remote) return `This device belongs to ${dev.remote}.`;
    if (!/^[A-Za-z][\w-]{0,62}$/.test(n)) return 'Name must start with a letter and contain only letters, digits, - and _';
    if (Object.values(t.devices).some((d) => d.id !== id && d.name.toLowerCase() === n.toLowerCase())) return 'Another device already has this name';
    get().snapshot();
    dev.name = n;
    t.rev++;
    get().touch();
    return null;
  },
  setSim: (s, play = false) => {
    if (isLocked(get().mission, 'flow')) return;
    const { simulation, simNo, flowOpen, flowAuto, topo, capture } = get();
    // in the simulation every packet joins the list of the whole network
    if (simulation && s) {
      const t = netTime(topo);
      const add = s.steps.map((x, k) => ({ ...x, t: t + k + 1 }));
      const old = capture.steps.slice(-KEEP);
      const next = { ...capture, steps: [...old, ...add], note: s.note, ok: true };
      return set({ capture: next, sim: next, lastTest: s, flowTab: 'net', simStep: add.length ? old.length : Math.max(0, old.length - 1), simNo: simNo + 1, flowPlaying: play && add.length > 1 && !isCalm(), flowOpen: true });
    }
    set({ sim: s, lastTest: s, flowTab: 'test', simStep: 0, simNo: simNo + 1, flowPlaying: !!s && play && s.steps.length > 1 && !isCalm(), flowOpen: flowOpen || (!!s && (play || flowAuto)) });
  },
  setFlowTab: (t) => {
    const { flowTab, sim, lastTest, capture, simNo } = get();
    if (t === flowTab) return;
    const keep = flowTab === 'test' ? sim : lastTest;
    const show = t === 'net' ? capture : t === 'test' ? keep : null;
    set({ flowTab: t, lastTest: keep, sim: show, simStep: t === 'net' ? Math.max(0, capture.steps.length - 1) : 0, simNo: simNo + 1, flowPlaying: false });
  },
  setSimulation: (on) => {
    if (on && refuse(get().mission, 'flow')) return;
    set({ simulation: on, flowPlaying: false });
    if (on) {
      set({ flowOpen: true });
      get().setFlowTab('net');
    }
  },
  captureNext: (play = true) => {
    const { topo, capture, netHidden, simNo } = get();
    const now = netTime(topo);
    const m = nextMoment(topo, now, (p) => !netHidden.includes(p));
    // running commands (ping -t) and repeated tests send too
    const again = saved(topo).filter((x) => x.every);
    const turn = (x: SavedTest) => (Math.floor(now / 1000 / x.every!) + 1) * x.every! * 1000;
    const job = nextJob(topo);
    const t = Math.min(m?.t ?? Infinity, ...again.map(turn), job === undefined ? Infinity : Math.max(job, now + 1000));
    if (t === Infinity) return false;
    const { steps: extra } = listen(() => {
      tick(topo, t - now);
      for (const x of again) if (turn(x) === t) record(runSaved(topo, x).steps);
    });
    const add = [...(m?.t === t ? stepsOf(topo, m) : []), ...extra.map((s, k) => ({ ...s, t: t + k }))].filter((s) => !netHidden.includes(s.msg?.proto ?? '')).sort((a, b) => a.t! - b.t!);
    // only hidden packets at this moment: nothing to show, the time has gone on
    if (!add.length) {
      get().pulse();
      return true;
    }
    const old = capture.steps.slice(-KEEP);
    const next = { ...capture, steps: [...old, ...add], note: undefined };
    set({ capture: next, sim: next, simStep: old.length, simNo: simNo + 1, flowPlaying: play && !isCalm() });
    get().pulse();
    return true;
  },
  captureClear: () => set({ capture: EMPTY_CAPTURE, ...(get().flowTab === 'net' ? { sim: EMPTY_CAPTURE, simStep: 0, flowPlaying: false } : {}) }),
  setNetHidden: (l) => {
    savePref('flow.netHidden', l);
    set({ netHidden: l });
  },
  editTests: (fn) => {
    const t = get().topo;
    fn((t.scenarios = t.scenarios?.length ? t.scenarios : [{ id: 'sc1', name: 'Scenario 1', tests: [] }]));
    get().touch();
  },
  runList: (tests, how) => {
    const { topo } = get();
    const views = tests.map((x) => runSaved(topo, x));
    if (how === 'together' && views.length) {
      get().setSim(together(views, `${views.length} tests at the same time`), true);
    } else if (views.length === 1) get().setSim(views[0], true);
    get().touch();
  },
  setSimStep: (n) => set({ simStep: n }),
  setFlow: ({ speed, auto }) => {
    if (speed !== undefined) savePref('flow.speed', speed);
    if (auto !== undefined) savePref('flow.autoopen', auto);
    set({ flowSpeed: speed ?? get().flowSpeed, flowAuto: auto ?? get().flowAuto });
  },
  runFlow: (t) => {
    get().setSim(runTest(get().topo, t), true);
    set({ flowType: t.type, pduPick: null });
    get().touch();
  },
  pickPdu: (id) => {
    const { pduPick: p, topo, flowType } = get();
    const d = topo.devices[id];
    if (!p || !d) return;
    const say = (text: string) => useApp.getState().toast(text, 'error');
    if (!p.from) {
      if (!canTest(d)) return say(`${d.name} cannot send a test packet. Click a PC, server, router or switch.`);
      if (!addressOf(topo, d)) return say(`${d.name} has no IP address yet, so it cannot send anything. Give it one first, or click another device.`);
      return set({ pduPick: { from: id } });
    }
    if (p.from === id) return;
    const to = addressOf(topo, d, topo.devices[p.from]);
    if (!to) return say(`${d.name} has no IP address yet. Give it one first, or click another device.`);
    // the name reads better than the address, as long as it means this device
    const named = Object.values(topo.devices).find((x) => x.name.toLowerCase() === d.name.toLowerCase());
    get().runFlow({ type: flowType === 'dns' ? 'ping' : flowType, from: p.from, to: named === d ? d.name : to, ...(flowType === 'own' ? { own: get().flowOwn } : {}) });
  },
  setProject: (id, name) => {
    set({ projectId: id, projectName: name, dirty: false });
    autosave(get());
  },
  setMission: (m) => {
    if (!m) delete get().topo.mission; // the network stays open as a normal project
    set({ mission: m });
    autosave(get());
  },
  // one tool at a time: placing a device or a cable ends "click two devices"
  set: (p) => {
    if ((p.pduPick || p.flowOpen) && refuse(get().mission, 'flow')) return;
    set(p.placing || p.pendingConnect ? { pduPick: null, ...p } : p);
  },
}));

// ---------------------------------------------------------------------------
// the clock of the network
// ---------------------------------------------------------------------------
let beat = Date.now();
/** once a second; when the window was in the background, the lost time is made up (two minutes at most) */
function heartbeat() {
  const now = Date.now();
  const sec = Math.floor((now - beat) / 1000);
  if (sec < 1) return;
  beat = sec > 120 ? now : beat + sec * 1000;
  const s = useSim.getState();
  if (s.simulation || !Object.keys(s.topo.devices).length) return;
  const from = netTime(s.topo);
  let seen = tick(s.topo, Math.min(sec, 120) * 1000);
  // saved tests that run again and again
  for (const x of saved(s.topo)) {
    if (!x.every || Math.floor(from / 1000 / x.every) === Math.floor(netTime(s.topo) / 1000 / x.every)) continue;
    runSaved(s.topo, x);
    seen = true;
  }
  if (seen) s.pulse();
}
setInterval(heartbeat, 1000);
