// Own device templates: a finished device (modules, configuration, services) to place again and again.
import { create } from 'zustand';
import { createDevice, emptyRuntime, genMac } from '../engine/devices';
import type { Device, Topology } from '../engine/types';
import { readPref, savePref } from './prefs';

export interface Template {
  id: string;
  name: string;
  dev: Device;
  pic?: string; // its own icon
}
const valid = (x: unknown): x is Template => !!x && typeof x === 'object' && typeof (x as Template).name === 'string' && !!(x as Template).dev?.type && Array.isArray((x as Template).dev.interfaces);
export const useTemplates = create<{ list: Template[]; save: (l: Template[]) => void }>((set) => ({
  list: readPref<unknown[]>('templates', []).filter(valid),
  save: (l) => {
    savePref('templates', l);
    set({ list: l });
  },
}));
/** same name: the old template is replaced */
export function saveTemplate(t: Topology, d: Device, name: string) {
  const { list, save } = useTemplates.getState();
  const dev = JSON.parse(JSON.stringify(d)) as Device;
  dev.runtime = emptyRuntime();
  delete dev.icon;
  save([...list.filter((x) => x.name !== name), { id: `t${Date.now().toString(36)}`, name, dev, ...(d.icon && t.pics?.[d.icon] ? { pic: t.pics[d.icon] } : {}) }]);
}
/** a new device made from a template: own name and MAC addresses, the rest like the template */
export function fromTemplate(t: Topology, tpl: Template, x: number, y: number): Device {
  const fresh = createDevice(t, tpl.dev.type, { x, y, ...(tpl.dev.hw ? { model: tpl.dev.hw.model } : {}) });
  const d = JSON.parse(JSON.stringify(tpl.dev)) as Device;
  Object.assign(d, { id: fresh.id, name: fresh.name, x, y, runtime: fresh.runtime });
  const macs = new Map<string, string>();
  for (const i of d.interfaces) {
    const m = macs.get(i.mac) ?? genMac(t);
    macs.set(i.mac, m);
    i.mac = m;
  }
  if (d.startup) {
    d.startup.name = d.name;
    for (const i of d.startup.ifaces) i.mac = macs.get(i.mac) ?? i.mac;
  }
  return d;
}
