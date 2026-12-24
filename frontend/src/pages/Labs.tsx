import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, Circle, CircleDot, Play, ArrowLeft, Eye, EyeOff, NotebookPen } from 'lucide-react';
import { ALL_LABS, labById } from '../data/labs';
import { topicById } from '../data/learning';
import { useApp } from '../lib/store';
import { startMission } from '../lib/missions';
import { api } from '../lib/api';
import { Badge, Button, Card, Code, Md, PageHeader, Progress, Tabs, Input, Callout } from '../components/ui';
import type { Level } from '../data/types';

const levelTone = (l: Level) => (l === 'Beginner' ? 'ok' : l === 'Intermediate' ? 'warn' : 'bad');

export function StatusIcon({ s }: { s?: string }) {
  if (s === 'completed') return <CheckCircle2 size={17} className="text-ok" />;
  if (s === 'in_progress') return <CircleDot size={17} className="text-warn" />;
  return <Circle size={17} className="text-muted" />;
}

export function LabsPage() {
  const labs = useApp((s) => s.labs);
  const [level, setLevel] = useState<'all' | Level>('all');
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const list = ALL_LABS.filter((l) => (level === 'all' || l.level === level) && (l.title + l.objective).toLowerCase().includes(q.toLowerCase()));
  const done = ALL_LABS.filter((l) => labs[l.id]?.status === 'completed').length;
  return (
    <div className="mx-auto max-w-6xl p-6">
      <PageHeader title="Practical Labs" subtitle={`${done} of ${ALL_LABS.length} completed. Each lab loads a starting network into the simulator and is graded automatically with "Check my work".`} />
      <Progress value={(100 * done) / ALL_LABS.length} className="mb-4" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs
          value={level}
          onChange={setLevel}
          tabs={[
            { id: 'all', label: 'All' },
            ...(['Beginner', 'Intermediate', 'Advanced'] as const).map((lv) => ({
              id: lv,
              label: (
                <span>
                  {lv} <span className="ml-0.5 rounded-full bg-panel2 px-1.5 text-[11px] text-muted tabular-nums">{ALL_LABS.filter((l) => l.level === lv).length}</span>
                </span>
              ),
            })),
          ]}
        />
        <Input placeholder="Search labs…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
      </div>
      <div className="overflow-hidden rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="bg-panel2 text-left text-xs text-muted uppercase">
            <tr>
              <th className="w-10 px-3 py-2"></th>
              <th className="w-14 px-3 py-2 max-md:hidden">#</th>
              <th className="px-3 py-2">Lab</th>
              <th className="px-3 py-2 max-md:hidden">Difficulty</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {list.map((l) => (
              <tr key={l.id} className="border-t border-line bg-panel hover:bg-panel2">
                <td className="px-3 py-2">
                  <StatusIcon s={labs[l.id]?.status} />
                </td>
                <td className="px-3 py-2 font-mono text-muted max-md:hidden">{String(l.num).padStart(2, '0')}</td>
                <td className="px-3 py-2">
                  <Link to={`/labs/${l.id}`} className="font-medium hover:text-accent">
                    <span className="md:hidden">{l.num}. </span>
                    {l.title}
                  </Link>
                  <div className="line-clamp-1 text-xs text-muted">{l.objective}</div>
                </td>
                <td className="px-3 py-2 max-md:hidden">
                  <Badge tone={levelTone(l.level)}>{l.level}</Badge>
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  <Button size="sm" variant="ghost" className="max-md:hidden" onClick={() => nav(`/labs/${l.id}`)}>
                    Details
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => startMission('lab', l.id) && nav('/simulator')}>
                    <Play size={13} /> Start
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function LabDetail() {
  const { id = '' } = useParams();
  const lab = labById(id);
  const nav = useNavigate();
  const { labs, setLab, toast, backendOk } = useApp();
  const [showSol, setShowSol] = useState(false);
  if (!lab) return <div className="p-6">Lab not found.</div>;
  const st = labs[lab.id]?.status;
  const topic = topicById(lab.topic);
  const saveConfigNote = async () => {
    try {
      await api.createNote({ title: `Lab ${lab.num} config - ${lab.title}`, kind: 'config', content: lab.config.map((c) => `! ${c.device}\n${c.commands}`).join('\n\n'), tags: 'lab', topic_id: lab.topic });
      toast('Solution config saved to Notes', 'ok');
    } catch (e) {
      toast(`Could not save: ${(e as Error).message}`, 'error');
    }
  };
  return (
    <div className="mx-auto max-w-5xl p-6">
      <Link to="/labs" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft size={14} /> All labs
      </Link>
      <PageHeader
        title={`Lab ${lab.num}: ${lab.title}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={levelTone(lab.level)}>{lab.level}</Badge>
            <StatusIcon s={st} /> {st === 'completed' ? 'Completed' : st === 'in_progress' ? 'In progress' : 'Not started'}
            {topic && (
              <Link className="text-accent hover:underline" to={`/learn/${topic.id}`}>
                Theory: {topic.title}
              </Link>
            )}
          </span>
        }
        actions={
          <>
            {st === 'completed' ? (
              <Button size="sm" variant="ghost" onClick={() => setLab(lab.id, 'not_started')}>Mark not done</Button>
            ) : (
              <Button size="sm" onClick={() => setLab(lab.id, 'completed', `Lab ${lab.num}: ${lab.title}`)}>Mark completed</Button>
            )}
            <Button variant="primary" onClick={() => startMission('lab', lab.id) && nav('/simulator')}>
              <Play size={15} /> Start lab in simulator
            </Button>
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Objective">
          <p className="text-sm">{lab.objective}</p>
          <div className="mt-3 text-xs font-medium text-muted uppercase">Required devices</div>
          <ul className="mt-1 list-disc pl-5 text-sm">
            {lab.devices.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </Card>
        <Card title="Network topology">
          <Code>{lab.diagram}</Code>
        </Card>
      </div>
      {lab.ipTable.length > 0 && (
        <Card title="IP addressing table" className="mt-4" bodyClass="overflow-x-auto [&_td]:pr-3 [&_th]:pr-3">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted uppercase">
              <tr>
                <th className="py-1">Device</th>
                <th>Interface</th>
                <th>IP address</th>
                <th>Mask</th>
                <th>Gateway</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody className="font-mono text-[13px]">
              {lab.ipTable.map((r, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-1 font-sans font-medium">{r.device}</td>
                  <td>{r.iface}</td>
                  <td>{r.ip}</td>
                  <td>{r.mask}</td>
                  <td>{r.gw || ''}</td>
                  <td className="font-sans text-xs text-muted">{r.note || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Card title="Step-by-step instructions" className="mt-4">
        <ol className="list-decimal space-y-1.5 pl-5 text-sm">
          {lab.steps.map((s, i) => (
            <li key={i}>
              <Md text={s} />
            </li>
          ))}
        </ol>
      </Card>
      <Card
        title="Configuration commands"
        className="mt-4"
        actions={
          <>
            {backendOk && (
              <Button size="sm" variant="ghost" onClick={saveConfigNote}>
                <NotebookPen size={13} /> Save to notes
              </Button>
            )}
            <Button size="sm" onClick={() => setShowSol(!showSol)}>
              {showSol ? <EyeOff size={13} /> : <Eye size={13} />} {showSol ? 'Hide' : 'Show'}
            </Button>
          </>
        }
      >
        {showSol ? (
          <div className="grid gap-3 md:grid-cols-2">
            {lab.config.map((c, i) => (
              <div key={i}>
                <div className="mb-1 text-sm font-semibold">{c.device}</div>
                <Code>{c.commands}</Code>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">Hidden so you can try first. Press Show to reveal the full solution.</p>
        )}
      </Card>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Verification commands">
          <ul className="space-y-1 font-mono text-[13px]">
            {lab.verify.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </ul>
        </Card>
        <Card title="Common errors">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {lab.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Card>
      </div>
      <Card title="Expected output (sample)" className="mt-4">
        <Code>{lab.expected}</Code>
      </Card>
      <Card title="Completion test" className="mt-4">
        <Callout>These checks run when you press "Check my work" in the simulator. When all pass, the lab is marked completed automatically.</Callout>
        <ul className="mt-2 list-disc pl-5 text-sm">
          {lab.checks.map((c, i) => (
            <li key={i}>{c.label || describeCheck(c)}</li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function describeCheck(c: { kind: string } & Record<string, unknown>): string {
  switch (c.kind) {
    case 'ping':
      return `${c.expect === false ? 'Ping must fail' : 'Ping succeeds'}: ${c.from} → ${c.to}`;
    case 'iface':
      return `${c.device} ${c.iface}${c.ip ? ' has ' + c.ip : ''}${c.up !== undefined ? (c.up ? ' is up' : ' is down') : ''}`;
    case 'hostname':
      return `Hostname is ${c.name}`;
    case 'vlan':
      return `${c.device} has VLAN ${c.vlan}${c.name ? ' named ' + c.name : ''}`;
    case 'access':
      return `${c.device} ${c.iface} is an access port in VLAN ${c.vlan}`;
    case 'trunk':
      return `${c.device} ${c.iface} is trunking${c.native ? ', native VLAN ' + c.native : ''}`;
    case 'route':
      return `${c.device} ${c.expect === false ? 'must not have' : 'has'} a route to ${c.prefix}${c.code ? ' (' + c.code + ')' : ''}`;
    case 'bgpNbr':
      return `${c.device} has ${c.count} BGP neighbor(s)`;
    case 'vpn':
      return `${c.from} → ${c.to} goes through the ${c.proto === 'ESP' ? 'IPsec VPN' : 'GRE tunnel'}`;
    case 'ospfNbr':
      return `${c.device} has ${c.count} OSPF neighbor(s)`;
    case 'dhcp':
      return `${c.device} gets an address from DHCP`;
    case 'dns':
      return `${c.from} resolves ${c.name}`;
    case 'http':
      return `${c.from} opens ${c.url}`;
    case 'ssh':
      return `${c.from} can SSH to ${c.to}`;
    case 'saved':
      return `${c.device} configuration saved`;
    case 'stpRoot':
      return `${c.device} is STP root for VLAN ${c.vlan}`;
    case 'channel':
      return `${c.device} Port-channel${c.po} is up`;
    case 'mac':
      return `${c.device} has learned at least ${c.min} MAC addresses`;
    case 'arp':
      return `${c.device} has an ARP entry for ${c.ip}`;
    case 'hostip':
      return `${c.device} IP settings${c.ip ? ' ' + c.ip : ''}`;
    case 'config':
      return `${c.device} running-config ${c.not ? 'does not contain' : 'contains'} the required setting`;
  }
  return c.kind;
}
