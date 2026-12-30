import type { ScenarioSpec } from '../engine/scenario';
import type { Check } from '../engine/checks';
import type { Topology } from '../engine/types';

/** Multiple-choice question. `a` = index of the correct option, or several indexes for "choose two". */
export interface QuizQ {
  q: string;
  o: string[];
  a: number | number[];
  e: string; // explanation
  /** output of a command that belongs to the question */
  out?: string;
  /** drag and drop: the boxes. o = the things to drag, a = the box of each of them (-1 = belongs nowhere) */
  slots?: string[];
}

export interface Topic {
  id: string;
  title: string;
  en: string; // markdown, simple English
  hi: string; // markdown, simple Hindi (Hinglish, Roman script)
  example: string; // markdown
  diagram?: string; // ASCII diagram
  commands?: [string, string][];
  mistakes: string[];
  quiz: QuizQ[];
  exercise: string; // markdown
  labs?: string[]; // related lab ids
}

export interface Module {
  id: string;
  num: number;
  title: string;
  weight: string; // exam weight
  intro: string;
  topics: Topic[];
}

export type Level = 'Beginner' | 'Intermediate' | 'Advanced';

export interface IpRow {
  device: string;
  iface: string;
  ip: string;
  mask: string;
  gw?: string;
  note?: string;
}

export interface Lab {
  id: string; // lab-01
  num: number;
  title: string;
  level: Level;
  topic: string; // learning topic id
  objective: string;
  devices: string[];
  diagram: string; // ASCII topology
  ipTable: IpRow[];
  steps: string[]; // markdown each
  config: { device: string; commands: string }[]; // solution commands (shown on demand)
  verify: string[];
  expected: string; // expected output sample
  errors: string[];
  start: ScenarioSpec; // starter topology loaded into the simulator
  /** apply host-side solution steps (GUI settings) that are not IOS commands */
  solveHosts?: (t: Topology) => void;
  checks: Check[];
}

export interface TroubleProblem {
  id: string;
  num: number;
  title: string;
  category: string;
  level: Level;
  symptom: string; // what the user sees / ticket text
  task: string;
  spec: ScenarioSpec; // faulty network
  checks: Check[];
  hints: string[];
  wrong: string;
  why: string;
  fix: string; // explanation + commands
  verify: string[];
  diagram?: string; // when it is not the branch network
  ips?: IpRow[];
}

export interface OfficeChallenge {
  title: string;
  ticket: string;
  break: (t: Topology) => void; // inject the fault into the working design
  checks: Check[];
  hint: string;
  solution: string; // explanation shown after solving / on request
  fix: { device: string; commands: string }[]; // reference fix (also used by automated tests)
  fixHosts?: (t: Topology) => void;
}

export interface OfficeScenario {
  id: string;
  num: number;
  title: string;
  summary: string;
  requirements: string[];
  diagram: string;
  ipPlan: IpRow[];
  vlans?: { id: number; name: string; subnet: string; purpose: string }[];
  design: string; // markdown explanation of design decisions
  spec: ScenarioSpec; // complete working network
  checks: Check[]; // verification that the design works
  challenges: OfficeChallenge[];
  limitations?: string;
}

export interface CommandRef {
  cmd: string;
  category: string;
  purpose: string;
  syntax: string;
  mode: string;
  example: string;
  output?: string;
  related: string[];
  approx?: boolean;
}
