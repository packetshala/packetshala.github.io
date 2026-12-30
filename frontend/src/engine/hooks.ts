// A module that is loaded early can call one that is loaded later, without an import circle.
import type { Device, Topology } from './types';

export const hooks: {
  /** the REST API of the controller (controller.ts) */
  api?: (t: Topology, c: Device, q: { method: string; path: string; headers?: Record<string, string>; body?: string | null }) => { status: number; reason: string; text: string };
} = {};
