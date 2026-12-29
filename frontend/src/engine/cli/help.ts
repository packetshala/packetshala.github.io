// The "?" help. A text is looked up with the words before it, from the longest path to the
// word alone; the path starts with the mode ("@exec", "@config", "@if" ...).
import { TEXTS } from './helptext';

const HELP = new Map<string, string>();
for (const l of TEXTS.split('\n')) {
  const k = l.indexOf('=');
  if (k > 0) HELP.set(l.slice(0, k), l.slice(k + 1));
}
/** modes that share their commands: "@subif" uses the texts of "@if" */
const SAME: Record<string, string> = { '@subif': '@if', '@ifrange': '@if', '@extacl': '@stdacl', '@router6': '@router', '@eigrp6': '@eigrp', '@rip6': '@rip' };

function find(path: string[], word: string): string | undefined {
  // "no ip route": the texts of "ip route"
  const p = path.filter((x) => x !== 'no').map((x) => (x === 'undebug' ? 'debug' : x));
  p[0] = SAME[p[0]] ?? p[0];
  for (let k = 0; k <= p.length; k++) {
    const t = HELP.get([...p.slice(k), word].join(' '));
    if (t) return t;
  }
  return undefined;
}
export const helpText = (path: string[], word: string): string | undefined => find(path, word);
export const paramText = (path: string[], name: string): string | undefined => find(path, `<${name}>`);
