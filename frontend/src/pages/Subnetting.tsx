import { useMemo, useState } from 'react';
import { Plus, Trash2, Shuffle, CheckCircle2, XCircle } from 'lucide-react';
import { parseAddr, subnetInfo, toBinary, prefixToMask, maskToPrefix, isValidMask, isIp, vlsm, flsm, rangeToCidrs, explain, randomChallenge, sameAnswer, type Challenge, type ChallengeKind } from '../lib/subnet';
import { api } from '../lib/api';
import { Button, Card, Field, Input, Md, PageHeader, Select, Tabs, Callout, Badge, cx } from '../components/ui';

type Tab = 'calc' | 'convert' | 'vlsm' | 'flsm' | 'range' | 'quiz';

export function SubnettingPage() {
  const [tab, setTab] = useState<Tab>('calc');
  return (
    <div className="mx-auto max-w-6xl p-6">
      <PageHeader title="Subnetting Calculator" subtitle="Calculate, check your work step by step, and practice until it becomes automatic." />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'calc', label: 'IPv4 calculator' },
          { id: 'convert', label: 'CIDR ↔ Mask' },
          { id: 'vlsm', label: 'VLSM' },
          { id: 'flsm', label: 'FLSM practice' },
          { id: 'range', label: 'Range calculator' },
          { id: 'quiz', label: 'Quiz & challenges' },
        ]}
      />
      {tab === 'calc' && <Calc />}
      {tab === 'convert' && <Convert />}
      {tab === 'vlsm' && <Vlsm />}
      {tab === 'flsm' && <Flsm />}
      {tab === 'range' && <Range />}
      {tab === 'quiz' && <SubnetQuiz />}
    </div>
  );
}

function Row({ k, v, mono = true }: { k: string; v: string | number; mono?: boolean }) {
  return (
    <tr className="border-t border-line first:border-0">
      <td className="py-1.5 pr-4 text-muted">{k}</td>
      <td className={cx('py-1.5 font-medium', mono && 'font-mono')}>{v}</td>
    </tr>
  );
}

function Calc() {
  const [ip, setIp] = useState('192.168.10.77');
  const [m, setM] = useState('26');
  const p = parseAddr(ip, m);
  const info = typeof p === 'string' ? null : subnetInfo(p.ip, p.mask);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Input">
        <div className="grid grid-cols-2 gap-3">
          <Field label="IPv4 address (or a.b.c.d/nn)">
            <Input value={ip} onChange={(e) => setIp(e.target.value)} />
          </Field>
          <Field label="CIDR prefix or subnet mask">
            <Input value={m} onChange={(e) => setM(e.target.value)} placeholder="26 or 255.255.255.192" />
          </Field>
        </div>
        {typeof p === 'string' && <Callout tone="bad">{p}</Callout>}
        {info && (
          <table className="mt-2 w-full text-sm">
            <tbody>
              <Row k="Network ID" v={`${info.network}/${info.prefix}`} />
              <Row k="Broadcast address" v={info.broadcast} />
              <Row k="First usable IP" v={info.firstHost} />
              <Row k="Last usable IP" v={info.lastHost} />
              <Row k="Total IP addresses" v={info.total.toLocaleString()} />
              <Row k="Usable hosts" v={info.usable.toLocaleString()} />
              <Row k="Subnet mask" v={info.mask} />
              <Row k="Wildcard mask" v={info.wildcard} />
              <Row k="Class / type" v={`Class ${info.cls} · ${info.isPrivate ? 'private (RFC 1918)' : 'public'}`} mono={false} />
            </tbody>
          </table>
        )}
      </Card>
      {info && (
        <div className="space-y-4">
          <Card title="Binary representation">
            <table className="w-full font-mono text-[12.5px]">
              <tbody>
                {[
                  ['IP', info.ip],
                  ['Mask', info.mask],
                  ['Network', info.network],
                  ['Broadcast', info.broadcast],
                ].map(([k, v]) => {
                  const bits = toBinary(v);
                  let n = 0;
                  return (
                    <tr key={k}>
                      <td className="pr-3 font-sans text-muted">{k}</td>
                      <td>
                        {bits.split('').map((ch, i) => {
                          if (ch === '.') return <span key={i}>.</span>;
                          const isNet = n++ < info.prefix;
                          return (
                            <span key={i} className={isNet ? 'text-accent' : 'text-warn'}>
                              {ch}
                            </span>
                          );
                        })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">
              <span className="text-accent">Network bits</span> · <span className="text-warn">host bits</span>
            </p>
          </Card>
          <Card title="Step-by-step solution">
            <Md text={explain(info.ip, info.prefix).join('\n\n')} />
          </Card>
        </div>
      )}
    </div>
  );
}

function Convert() {
  const [cidr, setCidr] = useState('22');
  const [mask, setMask] = useState('255.255.248.0');
  const c = Number(cidr.replace('/', ''));
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card title="CIDR → subnet mask">
        <Field label="Prefix length">
          <Input value={cidr} onChange={(e) => setCidr(e.target.value)} />
        </Field>
        {c >= 0 && c <= 32 && cidr !== '' ? (
          <div className="mt-2 font-mono">
            /{c} = <b>{prefixToMask(c)}</b>
            <div className="text-xs text-muted">{toBinary(prefixToMask(c))}</div>
            <div className="mt-1 text-sm">
              {2 ** (32 - c)} addresses, {c >= 31 ? (c === 31 ? 2 : 1) : 2 ** (32 - c) - 2} usable
            </div>
          </div>
        ) : (
          <Callout tone="bad">Prefix must be 0-32</Callout>
        )}
      </Card>
      <Card title="Subnet mask → CIDR">
        <Field label="Subnet mask">
          <Input value={mask} onChange={(e) => setMask(e.target.value)} />
        </Field>
        {isIp(mask) && isValidMask(mask) ? (
          <div className="mt-2 font-mono">
            {mask} = <b>/{maskToPrefix(mask)}</b>
            <div className="text-xs text-muted">{toBinary(mask)}</div>
          </div>
        ) : (
          <Callout tone="bad">Not a valid mask - the 1 bits must be contiguous from the left.</Callout>
        )}
      </Card>
      <Card title="Reference table" className="md:col-span-2">
        <div className="grid grid-cols-2 gap-x-8 font-mono text-[12.5px] sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 17 }, (_, i) => i + 16).map((p) => (
            <div key={p} className="flex justify-between border-b border-line py-1">
              <span>/{p}</span>
              <span>{prefixToMask(p)}</span>
              <span className="text-muted">{p >= 31 ? '-' : 2 ** (32 - p) - 2}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function AllocTable({ rows, showReq }: { rows: { name: string; hosts: number; prefix: number; network: string; mask: string; first: string; last: string; broadcast: string; usable: number; wasted: number }[]; showReq?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted uppercase">
          <tr>
            <th className="py-1">Name</th>
            {showReq && <th>Needed</th>}
            <th>Network</th>
            <th>Mask</th>
            <th>First host</th>
            <th>Last host</th>
            <th>Broadcast</th>
            <th>Usable</th>
            {showReq && <th>Unused</th>}
          </tr>
        </thead>
        <tbody className="font-mono text-[12.5px]">
          {rows.map((r) => (
            <tr key={r.name + r.network} className="border-t border-line">
              <td className="py-1 font-sans font-medium">{r.name}</td>
              {showReq && <td>{r.hosts}</td>}
              <td>
                {r.network}/{r.prefix}
              </td>
              <td>{r.mask}</td>
              <td>{r.first}</td>
              <td>{r.last}</td>
              <td>{r.broadcast}</td>
              <td>{r.usable}</td>
              {showReq && <td>{r.wasted}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Vlsm() {
  const [base, setBase] = useState('192.168.10.0/24');
  const [reqs, setReqs] = useState([
    { name: 'Staff', hosts: 60 },
    { name: 'Managers', hosts: 28 },
    { name: 'Printers', hosts: 12 },
    { name: 'WAN link', hosts: 2 },
  ]);
  const r = vlsm(base, reqs);
  return (
    <div className="space-y-4">
      <Card title="Requirements">
        <Field label="Address block to divide">
          <Input value={base} onChange={(e) => setBase(e.target.value)} className="max-w-xs" />
        </Field>
        <div className="mt-2 space-y-2">
          {reqs.map((q, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input value={q.name} onChange={(e) => setReqs(reqs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="max-w-48" />
              <Input type="number" min={1} value={q.hosts} onChange={(e) => setReqs(reqs.map((x, j) => (j === i ? { ...x, hosts: Number(e.target.value) } : x)))} className="w-28" />
              <span className="text-xs text-muted">hosts</span>
              <Button size="sm" variant="ghost" onClick={() => setReqs(reqs.filter((_, j) => j !== i))}>
                <Trash2 size={13} />
              </Button>
            </div>
          ))}
          <Button size="sm" onClick={() => setReqs([...reqs, { name: `Subnet ${reqs.length + 1}`, hosts: 10 }])}>
            <Plus size={13} /> Add subnet
          </Button>
        </div>
      </Card>
      <Card title="VLSM result">
        {typeof r === 'string' ? (
          <Callout tone="bad">{r}</Callout>
        ) : (
          <>
            <AllocTable rows={r.allocs} showReq />
            <p className="mt-2 text-sm text-muted">{r.free}</p>
            <Callout>
              Method: sort requirements from largest to smallest, give each the smallest block where 2<sup>host bits</sup> - 2 ≥ hosts, and place it on the next boundary that is a multiple of its block size.
            </Callout>
          </>
        )}
      </Card>
    </div>
  );
}

function Flsm() {
  const [base, setBase] = useState('172.16.0.0/16');
  const [mode, setMode] = useState<'subnets' | 'hosts'>('subnets');
  const [n, setN] = useState(8);
  const r = flsm(base, mode === 'subnets' ? { subnets: n } : { hosts: n });
  const [guess, setGuess] = useState('');
  return (
    <div className="space-y-4">
      <Card title="Fixed-length subnetting">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Block">
            <Input value={base} onChange={(e) => setBase(e.target.value)} />
          </Field>
          <Field label="Split by">
            <Select value={mode} onChange={(e) => setMode(e.target.value as 'subnets' | 'hosts')}>
              <option value="subnets">number of subnets</option>
              <option value="hosts">hosts per subnet</option>
            </Select>
          </Field>
          <Field label={mode === 'subnets' ? 'Subnets needed' : 'Hosts per subnet'}>
            <Input type="number" min={1} value={n} onChange={(e) => setN(Number(e.target.value))} className="w-32" />
          </Field>
          <Field label="Practice: your answer for the new prefix">
            <Input value={guess} onChange={(e) => setGuess(e.target.value)} placeholder="/nn" className="w-24" />
          </Field>
          {guess && typeof r !== 'string' && (sameAnswer(guess, String(r.prefix)) ? <Badge tone="ok">Correct</Badge> : <Badge tone="bad">Try again</Badge>)}
        </div>
      </Card>
      <Card title="Result">
        {typeof r === 'string' ? (
          <Callout tone="bad">{r}</Callout>
        ) : (
          <>
            <p className="mb-2 text-sm">
              New prefix <b>/{r.prefix}</b> ({prefixToMask(r.prefix)}) → <b>{r.count.toLocaleString()}</b> subnets of {r.subnets[0].usable.toLocaleString()} usable hosts each.
              {r.count > 256 && ' Showing the first 256.'}
            </p>
            <AllocTable rows={r.subnets} />
          </>
        )}
      </Card>
    </div>
  );
}

function Range() {
  const [a, setA] = useState('10.0.0.0');
  const [b, setB] = useState('10.0.3.255');
  const r = rangeToCidrs(a, b);
  return (
    <Card title="Network range → CIDR blocks">
      <div className="flex flex-wrap gap-3">
        <Field label="Start address">
          <Input value={a} onChange={(e) => setA(e.target.value)} />
        </Field>
        <Field label="End address">
          <Input value={b} onChange={(e) => setB(e.target.value)} />
        </Field>
      </div>
      {typeof r === 'string' ? (
        <Callout tone="bad">{r}</Callout>
      ) : (
        <div className="mt-3">
          <p className="mb-2 text-sm text-muted">The smallest set of prefixes that covers exactly this range ({r.length} block{r.length > 1 ? 's' : ''}) - useful for summarization and ACLs.</p>
          <ul className="space-y-1 font-mono text-sm">
            {r.map((c) => {
              const [ip, p] = c.split('/');
              const info = subnetInfo(ip, prefixToMask(Number(p)));
              return (
                <li key={c}>
                  {c} <span className="text-muted">
                    ({info.network} - {info.broadcast}, mask {info.mask}, wildcard {info.wildcard})
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Card>
  );
}

function SubnetQuiz() {
  const [kind, setKind] = useState<ChallengeKind | 'mixed'>('mixed');
  const [level, setLevel] = useState<'easy' | 'hard'>('easy');
  const [ch, setCh] = useState<Challenge>(() => randomChallenge());
  const [ans, setAns] = useState('');
  const [checked, setChecked] = useState<boolean | null>(null);
  const [score, setScore] = useState({ ok: 0, total: 0 });
  const [showSteps, setShowSteps] = useState(false);
  const next = () => {
    setCh(randomChallenge(kind === 'mixed' ? undefined : kind, level));
    setAns('');
    setChecked(null);
    setShowSteps(false);
  };
  const batch = useMemo(() => ({ ok: 0, total: 0 }), []);
  const check = () => {
    const ok = sameAnswer(ans, ch.answer);
    setChecked(ok);
    setScore({ ok: score.ok + (ok ? 1 : 0), total: score.total + 1 });
    batch.total++;
    if (ok) batch.ok++;
    if (batch.total === 10) {
      api.addAttempt({ mode: 'subnetting', title: `Subnetting practice (${level})`, total: 10, correct: batch.ok, duration_sec: 0, details: [] }).catch(() => undefined);
      batch.ok = 0;
      batch.total = 0;
    }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Random challenge" className="lg:col-span-2">
        <div className="mb-3 flex flex-wrap gap-2">
          <Select value={kind} onChange={(e) => setKind(e.target.value as ChallengeKind | 'mixed')}>
            <option value="mixed">Mixed questions</option>
            <option value="network">Network address</option>
            <option value="broadcast">Broadcast address</option>
            <option value="range">Last usable host</option>
            <option value="hosts">Usable hosts</option>
            <option value="mask">Prefix → mask</option>
          </Select>
          <Select value={level} onChange={(e) => setLevel(e.target.value as 'easy' | 'hard')}>
            <option value="easy">Easy (/24 - /30)</option>
            <option value="hard">Hard (/16 - /30)</option>
          </Select>
          <Button size="sm" onClick={next}>
            <Shuffle size={13} /> New question
          </Button>
        </div>
        <p className="text-lg font-medium">{ch.question}</p>
        <div className="mt-3 flex gap-2">
          <Input value={ans} onChange={(e) => setAns(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (checked === null ? check() : next())} placeholder="Your answer" className="max-w-xs font-mono" autoFocus />
          {checked === null ? (
            <Button variant="primary" disabled={!ans.trim()} onClick={check}>
              Check
            </Button>
          ) : (
            <Button variant="primary" onClick={next}>
              Next
            </Button>
          )}
        </div>
        {checked !== null && (
          <div className={cx('mt-3 flex items-center gap-2 text-sm', checked ? 'text-ok' : 'text-bad')}>
            {checked ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
            {checked ? 'Correct!' : `Not quite - the answer is ${ch.answer}.`}
            <button className="ml-2 cursor-pointer text-accent underline" onClick={() => setShowSteps(!showSteps)}>
              {showSteps ? 'hide' : 'show'} steps
            </button>
          </div>
        )}
        {showSteps && (
          <div className="mt-3 rounded-md border border-line p-3">
            <Md text={explain(ch.ip, ch.prefix).join('\n\n')} />
          </div>
        )}
      </Card>
      <Card title="Session score">
        <div className="text-3xl font-bold tabular-nums">
          {score.ok}/{score.total}
        </div>
        <p className="mt-1 text-sm text-muted">{score.total ? Math.round((100 * score.ok) / score.total) : 0}% correct. Every 10 answers are saved to your quiz history.</p>
        <Button size="sm" variant="ghost" className="mt-3" onClick={() => setScore({ ok: 0, total: 0 })}>
          Reset
        </Button>
      </Card>
    </div>
  );
}
