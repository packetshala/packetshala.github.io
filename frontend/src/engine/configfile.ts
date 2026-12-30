// Configurations as text files, like the "Load" and "Export" buttons of Packet Tracer.
import { restoreStartup, saveStartup } from './cli/ios';
import { runningConfig } from './cli/runconfig';
import { defaultIos } from './devices';
import { bootDevice } from './boot';
import { applyConfig, cloneTopology } from './scenario';
import type { Device, Topology } from './types';

/** the lines of a file that are commands: without the first lines of "show running-config" and without prompts */
export const configLines = (text: string): string =>
  text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => !/^(Building configuration|Current configuration|Using \d+ out of|Last configuration change|end\s*$|: |ASA Version|Cryptochecksum)|^\S+[>#]/.test(l))
    .join('\n');
export const startupText = (d: Device): string | undefined => d.startup && runningConfig(d, d.startup.ios, d.startup.ifaces, d.startup.name) || undefined;

/** add the commands of the file to the running configuration; returns rejected lines */
export const mergeConfig = (t: Topology, d: Device, text: string): string[] => applyConfig(t, d.id, configLines(text));

/** the file becomes the startup-config (the device uses it after the next start); returns rejected lines */
export function loadStartup(t: Topology, d: Device, text: string): string[] {
  const c = cloneTopology(t);
  const x = c.devices[d.id];
  restoreStartup(c, x, false, true);
  const errs = applyConfig(c, d.id, configLines(text));
  saveStartup(x);
  d.startup = x.startup;
  t.rev++;
  return errs;
}

/** as new from the box: no configuration, no VLANs, and a new start */
export function factoryReset(t: Topology, d: Device) {
  d.startup = null;
  delete d.confReg;
  delete d.regNow;
  delete d.secured;
  delete d.savedConfig;
  if (d.ios) d.ios.vlans = defaultIos(d.type).vlans;
  bootDevice(t, d, 'power-on');
  t.rev++;
}
