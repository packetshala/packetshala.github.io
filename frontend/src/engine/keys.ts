// Authentication of EIGRP and RIP: "key chain NAME" and the commands on the interface.
import type { Device } from './types';

export interface AuthSet {
  md5?: boolean;
  chain?: string;
}
type Key = { id: number; key: string };
const keysOf = (d: Device, chain: string | undefined): Key[] => (d.ios?.keyChains?.find((c) => c.name === chain)?.keys ?? []).filter((k): k is { id: number; key: string } => !!k.key).sort((a, b) => a.id - b.id);

/** why the updates of "from" are not accepted by "to"; undefined = they are */
export function authProblem(from: Device, a: AuthSet | undefined, to: Device, b: AuthSet | undefined, needsMd5: boolean): string | undefined {
  const on = (x: AuthSet | undefined) => !!x?.chain && (!needsMd5 || !!x.md5);
  if (!on(a) && !on(b)) return undefined;
  if (on(a) !== on(b)) return `only ${on(a) ? from.name : to.name} uses authentication`;
  if (!!a!.md5 !== !!b!.md5) return 'one side uses MD5 and the other one plain text authentication';
  const send = keysOf(from, a!.chain)[0];
  if (!send) return `${from.name}: the key chain "${a!.chain}" has no key ("key chain ${a!.chain}", "key 1", "key-string ...")`;
  const have = keysOf(to, b!.chain);
  if (!have.length) return `${to.name}: the key chain "${b!.chain}" has no key`;
  // MD5 also sends the number of the key
  if (have.some((k) => k.key === send.key && (!a!.md5 || k.id === send.id))) return undefined;
  return a!.md5 && have.some((k) => k.key === send.key) ? `the key numbers are not the same (${from.name} sends key ${send.id})` : 'the keys (key-string) are not the same';
}
