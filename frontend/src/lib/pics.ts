// Pictures inside a network: backgrounds and own device icons. They are kept once, in topo.pics.
import { newId } from '../engine/devices';
import type { Topology } from '../engine/types';

const MAX_CHARS = 700_000; // about 500 KB: the browser storage has only a few MB

/** a file of the user as a small data URL (drawn new, so nothing else of the file stays in it) */
export async function readPicture(f: File, size: number, icon = false): Promise<{ data: string; w: number; h: number }> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error(`${f.name} is not a picture that this program can read (use PNG, JPG, WebP or SVG).`);
    });
    let k = Math.min(1, size / Math.max(img.naturalWidth || size, img.naturalHeight || size));
    for (let n = 0; n < 6; n++) {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((img.naturalWidth || size) * k));
      c.height = Math.max(1, Math.round((img.naturalHeight || size) * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const data = icon ? c.toDataURL('image/png') : c.toDataURL('image/webp', 0.85);
      if (data.length <= MAX_CHARS) return { data, w: c.width, h: c.height };
      k *= 0.7;
    }
    throw new Error('The picture is too big.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function addPic(t: Topology, data: string): string {
  const old = Object.entries(t.pics ?? {}).find(([, d]) => d === data);
  if (old) return old[0];
  const id = newId(t, 'p');
  (t.pics ??= {})[id] = data;
  return id;
}
/** only pictures that are really in use, and only pictures (a file from somebody else could hold an address) */
export function tidyPics(t: Topology) {
  if (!t.pics) return;
  const used = new Set([...(t.shapes ?? []).map((s) => s.pic), ...Object.values(t.devices).map((d) => d.icon), ...(t.phys?.places ?? []).map((p) => p.pic)]);
  t.pics = Object.fromEntries(Object.entries(t.pics).filter(([k, v]) => used.has(k) && typeof v === 'string' && /^data:image\/(png|webp|jpeg);base64,/.test(v)));
  if (!Object.keys(t.pics).length) delete t.pics;
}
