// A network as a link: the whole network is packed into the address after "#", which browsers never send to a server.
import { emptyRuntime } from '../engine/devices';
import type { Topology } from '../engine/types';
import { fileTopo } from './store';
import { WEB } from './version';

export const SHARE_BASE = 'https://packetshala.github.io/app/';
const MAX_BYTES = 30_000_000;

async function pipe(b: Uint8Array, s: TransformStream<Uint8Array, Uint8Array>): Promise<Uint8Array> {
  const out: Uint8Array[] = [];
  let n = 0;
  const r = new Blob([b as BlobPart]).stream().pipeThrough(s as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  for (;;) {
    const { value, done } = await r.read();
    if (done) break;
    n += value.length;
    if (n > MAX_BYTES) {
      void r.cancel();
      throw new Error('The network in this link is too big.');
    }
    out.push(value);
  }
  const all = new Uint8Array(n);
  let at = 0;
  for (const x of out) {
    all.set(x, at);
    at += x.length;
  }
  return all;
}
export async function packText(text: string): Promise<string> {
  const z = await pipe(new TextEncoder().encode(text), new CompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>);
  let s = '';
  for (let i = 0; i < z.length; i += 8192) s += String.fromCharCode(...z.subarray(i, i + 8192));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function unpackText(code: string): Promise<string> {
  const raw = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
  const z = await pipe(Uint8Array.from(raw, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>);
  return new TextDecoder().decode(z);
}

/** the network without what the receiver does not need: logs, tables, and pictures if they are left out */
export function lean(topo: Topology, pics: boolean): Topology {
  const t = fileTopo(topo);
  delete t.diary;
  for (const d of Object.values(t.devices)) {
    d.runtime = { ...emptyRuntime(), leases: d.runtime.leases ?? [] };
    if (d.startup && d.ios && JSON.stringify(d.startup.ios) === JSON.stringify(d.ios) && JSON.stringify(d.startup.ifaces) === JSON.stringify(d.interfaces)) d.startup = { same: true } as never;
    if (!pics) delete d.icon;
  }
  if (!pics) {
    delete t.pics;
    if (t.shapes) t.shapes = t.shapes.filter((s) => s.kind !== 'image');
  }
  delete t.mission;
  return t;
}
export async function shareLink(topo: Topology, name: string, pics = false): Promise<string> {
  const code = await packText(JSON.stringify({ v: 1, name, topology: lean(topo, pics) }));
  const base = WEB && /^https:/.test(location.protocol) ? `${location.origin}${location.pathname}` : SHARE_BASE;
  return `${base}#/open/${code}`;
}
export async function readShared(code: string): Promise<{ name: string; topology: Topology }> {
  let j: { name?: unknown; topology?: Topology };
  try {
    j = JSON.parse(await unpackText(code));
  } catch {
    throw new Error('This link is not complete. Some chat programs cut long links: ask for the file (Export) instead.');
  }
  const t = j.topology;
  if (!t || typeof t.devices !== 'object' || !Array.isArray(t.links)) throw new Error('This link does not contain a PacketShala network.');
  for (const d of Object.values(t.devices)) if (d.startup && 'same' in d.startup) d.startup = JSON.parse(JSON.stringify({ name: d.name, ios: d.ios, ifaces: d.interfaces }));
  return { name: typeof j.name === 'string' && j.name ? j.name.slice(0, 80) : 'Shared network', topology: t };
}
