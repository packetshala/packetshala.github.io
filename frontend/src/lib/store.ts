import { makeLink, validateConnection } from '../engine/cables';
import { DEFAULT_MODEL, hasHardware, type HwType } from '../engine/hardware';
import { create } from 'zustand';
import type { CableType, Device, DeviceType, Link, Topology, Shape } from '../engine/types';
import { addressOf, canTest, runTest, type FlowTest, type SimView, type TestType } from '../engine/flow';
import { readPref, savePref } from './prefs';
import type { OwnLab } from '../engine/ownlab';
import { createDevice, emptyTopology, findIface, isIosDevice, newId } from '../engine/devices';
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
  slot?: 'start' | 'finish';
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
  placing: { type: DeviceType | 'note' | Shape['kind']; sticky: boolean } | null;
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
  mutate: (fn: (t: Topology) => void) => void;
  select: (id: string | null) => void;
  selectLink: (id: string | null) => void;
  addDevice: (type: DeviceType, x: number, y: number) => string;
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
      localStorage.setItem('netlab.workspace', JSON.stringify({ topo: s.topo, projectId: s.projectId, projectName: s.projectName, mission: s.mission }));
    } catch {
      /* storage full - ignore */
    }
  }, 500);
}

/** from now on the time of this network runs; it starts with all ports and elections settled */
function begin(t: Topology) {
  t.live = true;
  t.quick = !readPref('live.waits', true);
  for (const d of Object.values(t.devices)) delete d.runtime.startsAt;
  t.rev++;
  watch(t);
}

const initial = loadWorkspace();
begin(initial.topo);
const HISTORY = 60;

/** put an undo/redo snapshot in place without resetting terminals (sessions re-attach in getSession) */
function restore(t: Topology) {
  const st = useSim.getState();
  for (const id of [...sessions.keys()]) if (!t.devices[id]) sessions.delete(id);
  begin(t);
  useSim.setState({
    topo: t,
    version: st.version + 1,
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
  mission: initial.mission,
  sim: null,
  simStep: 0,
  simNo: 0,
  flowOpen: false,
  flowPlaying: false,
  flowSpeed: readPref('flow.speed', 1),
  flowAuto: readPref('flow.autoopen', true),
  flowType: 'ping',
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
  newModels: { ...DEFAULT_MODEL },
  load: (t, meta = {}) => {
    resetSessions();
    begin(t);
    set({
      topo: t,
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
    });
    autosave(get());
  },
  touch: () => {
    const t = get().topo;
    bootPhones(t);
    // links, neighbours and spanning tree may have changed: the devices write their messages
    announce(t);
    set({ version: get().version + 1, dirty: true });
    autosave(get());
  },
  pulse: () => {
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
  addDevice: (type, x, y) => {
    get().snapshot();
    const t = get().topo;
    const d = createDevice(t, type, { x, y, model: hasHardware(type) ? get().newModels[type] : undefined });
    t.devices[d.id] = d;
    t.rev++;
    get().touch();
    // on a phone the device window fills the screen, so it opens only on a tap
    if (!isPhone()) set({ selected: d.id });
    return d.id;
  },
  removeDevice: (id) => {
    get().snapshot();
    const t = get().topo;
    delete t.devices[id];
    t.links = t.links.filter((l) => l.a.device !== id && l.b.device !== id);
    sessions.delete(id);
    t.rev++;
    set({ selected: null });
    get().touch();
  },
  duplicateDevice: (id) => {
    const t = get().topo;
    const src = t.devices[id];
    if (!src) return;
    get().snapshot();
    const copy = JSON.parse(JSON.stringify(src));
    const fresh = createDevice(t, src.type, { x: src.x + 60, y: src.y + 60 });
    copy.id = fresh.id;
    copy.name = fresh.name;
    copy.x = fresh.x;
    copy.y = fresh.y;
    copy.interfaces.forEach((i: { mac: string; ip?: string }, k: number) => {
      i.mac = fresh.interfaces[k]?.mac ?? i.mac;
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
    const err = validateConnection(t, a, ai, b, bi, cable);
    if (err) return err;
    get().snapshot();
    t.links.push(makeLink(newId(t, 'L'), a, ai, b, bi, cable, t));
    t.rev++;
    get().touch();
    return null;
  },
  removeLink: (id) => {
    const t = get().topo;
    if (t.links.some((l) => l.id === id)) get().snapshot();
    t.links = t.links.filter((l) => l.id !== id);
    t.rev++;
    set({ selectedLink: null });
    get().touch();
  },
  snapshot: () => {
    const past = [...get().past, JSON.stringify(get().topo)];
    if (past.length > HISTORY) past.shift();
    set({ past, future: [] });
  },
  undo: () => {
    const { past, future, topo } = get();
    if (!past.length) return false;
    const prev = JSON.parse(past[past.length - 1]) as Topology;
    set({ past: past.slice(0, -1), future: [...future, JSON.stringify(topo)] });
    restore(prev);
    return true;
  },
  redo: () => {
    const { past, future, topo } = get();
    if (!future.length) return false;
    const next = JSON.parse(future[future.length - 1]) as Topology;
    set({ future: future.slice(0, -1), past: [...past, JSON.stringify(topo)] });
    restore(next);
    return true;
  },
  copyDevices: (ids) => {
    const t = get().topo;
    const devs = ids.map((i) => t.devices[i]).filter(Boolean);
    if (!devs.length) return 0;
    const inSet = new Set(devs.map((d) => d.id));
    const links = t.links.filter((l) => !l.derived && inSet.has(l.a.device) && inSet.has(l.b.device));
    set({ clipboard: JSON.stringify({ devices: devs, links }) });
    return devs.length;
  },
  pasteDevices: (at) => {
    const clip = get().clipboard;
    if (!clip) return [];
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
        i.mac = fresh.interfaces[k]?.mac ?? i.mac;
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
    const dev = new Set(deviceIds.filter((i) => t.devices[i]));
    const lnk = new Set(linkIds);
    const nts = new Set(noteIds);
    const hits = dev.size + t.links.filter((l) => lnk.has(l.id)).length + (t.notes || []).filter((n) => nts.has(n.id)).length;
    if (!hits && !(t.shapes || []).some((x) => nts.has(x.id))) return;
    get().snapshot();
    for (const i of dev) {
      delete t.devices[i];
      sessions.delete(i);
    }
    t.links = t.links.filter((l) => !lnk.has(l.id) && !dev.has(l.a.device) && !dev.has(l.b.device));
    t.notes = (t.notes || []).filter((n) => !nts.has(n.id));
    if (t.shapes) t.shapes = t.shapes.filter((x) => !nts.has(x.id));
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
    if (!/^[A-Za-z][\w-]{0,62}$/.test(n)) return 'Name must start with a letter and contain only letters, digits, - and _';
    if (Object.values(t.devices).some((d) => d.id !== id && d.name.toLowerCase() === n.toLowerCase())) return 'Another device already has this name';
    get().snapshot();
    dev.name = n;
    t.rev++;
    get().touch();
    return null;
  },
  setSim: (s, play = false) => set({ sim: s, simStep: 0, simNo: get().simNo + 1, flowPlaying: !!s && play && s.steps.length > 1 && !isCalm(), flowOpen: get().flowOpen || (!!s && (play || get().flowAuto)) }),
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
    get().runFlow({ type: flowType === 'dns' ? 'ping' : flowType, from: p.from, to: named === d ? d.name : to });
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
  set: (p) => set(p.placing || p.pendingConnect ? { pduPick: null, ...p } : p),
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
  if (Object.keys(s.topo.devices).length && tick(s.topo, Math.min(sec, 120) * 1000)) s.pulse();
}
setInterval(heartbeat, 1000);
