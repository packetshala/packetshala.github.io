// Hardware operations: change model, insert / remove modules, power on / off.
import { newIot } from './thingkinds';
import type { Device, Topology } from './types';
import { ifaceMaker, isIosDevice } from './devices';
import { hwModel, hwModule, hwOf, moduleFits, reconcileInterfaces } from './hardware';
import { bootDevice } from './boot';

export function powerOff(topo: Topology, d: Device) {
  const hw = hwOf(d);
  if (!hw) return;
  if (hwModel(hw.model)?.power === 'none') return; // logical objects (cloud, Internet) have no power
  d.hw = { ...hw, off: true };
  d.runtime.arp = [];
  d.runtime.mac = [];
  d.runtime.nat = [];
  topo.rev++;
}

/** Power on = boot: the running-config is replaced by the startup-config (unsaved changes are lost). */
export function powerOn(topo: Topology, d: Device) {
  const hw = hwOf(d);
  if (!hw) return;
  d.hw = { ...hw, off: false };
  if (d.ios && isIosDevice(d)) bootDevice(topo, d, 'power-on');
  topo.rev++;
}

/** Replace the hardware model. Returns the removed port names. */
export function changeModel(topo: Topology, d: Device, modelId: string): string[] {
  const m = hwModel(modelId);
  const hw = hwOf(d);
  if (!m || !hw || m.type !== d.type || d.thing) return []; // another thing is another device
  d.hw = { model: m.id, modules: { ...(m.defaultModules || {}) }, off: hw.off };
  if (d.type === 'wrouter') {
    if (m.id === 'HOME-GATEWAY') d.iot ??= newIot(true);
    else delete d.iot;
  }
  const removed = reconcileInterfaces(topo, d, ifaceMaker(topo, d.type));
  topo.rev++;
  return removed;
}

export function insertModule(topo: Topology, d: Device, slotId: string, moduleId: string): string | null {
  const hw = hwOf(d);
  const m = hw && hwModel(hw.model);
  if (!hw || !m) return 'This device has no module slots';
  if (!hw.off) return 'Turn the power off first: modules are not hot-swappable.';
  const slot = m.slots.find((s) => s.id === slotId);
  const mod = hwModule(moduleId);
  if (!slot || !mod) return 'Unknown slot or module';
  if (hw.modules[slotId]) return `Slot ${slot.label} already has a ${hw.modules[slotId]}. Remove it first.`;
  if (!moduleFits(slot, mod)) return `${mod.name} does not fit a ${slot.family.toUpperCase()} slot.`;
  d.hw = { ...hw, modules: { ...hw.modules, [slotId]: moduleId } };
  reconcileInterfaces(topo, d, ifaceMaker(topo, d.type));
  topo.rev++;
  return null;
}

export function removeModule(topo: Topology, d: Device, slotId: string): string | null {
  const hw = hwOf(d);
  if (!hw) return 'This device has no module slots';
  if (!hw.off) return 'Turn the power off first: modules are not hot-swappable.';
  if (!hw.modules[slotId]) return 'The slot is empty';
  const modules = { ...hw.modules };
  delete modules[slotId];
  d.hw = { ...hw, modules };
  reconcileInterfaces(topo, d, ifaceMaker(topo, d.type));
  topo.rev++;
  return null;
}
