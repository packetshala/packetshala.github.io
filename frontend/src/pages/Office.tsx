import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Play, Wrench, Building2 } from 'lucide-react';
import { OFFICES, officeById } from '../data/office';
import { startMission } from '../lib/missions';
import { Badge, Button, Callout, Card, Code, Md, PageHeader } from '../components/ui';

export function OfficePage() {
  const nav = useNavigate();
  return (
    <div className="mx-auto max-w-6xl p-6">
      <PageHeader title="Office Network Labs" subtitle="Realistic company networks. Load the complete design to study it, or take a support ticket that breaks it and fix the problem." />
      <div className="grid gap-4 md:grid-cols-2">
        {OFFICES.map((o) => (
          <Card
            key={o.id}
            title={
              <span className="flex items-center gap-2">
                <Building2 size={16} className="text-accent" /> {o.num}. {o.title}
              </span>
            }
            actions={<Badge>{o.challenges.length} tickets</Badge>}
          >
            <p className="text-sm text-muted">{o.summary}</p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" onClick={() => nav(`/office/${o.id}`)}>
                Design & details
              </Button>
              <Button size="sm" variant="primary" onClick={() => startMission('office', o.id) && nav('/simulator')}>
                <Play size={13} /> Open network
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function OfficeDetail() {
  const { id = '' } = useParams();
  const o = officeById(id);
  const nav = useNavigate();
  if (!o) return <div className="p-6">Scenario not found.</div>;
  return (
    <div className="mx-auto max-w-5xl p-6">
      <Link to="/office" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft size={14} /> All office scenarios
      </Link>
      <PageHeader
        title={`${o.num}. ${o.title}`}
        subtitle={o.summary}
        actions={
          <Button variant="primary" onClick={() => startMission('office', o.id) && nav('/simulator')}>
            <Play size={15} /> Open working network
          </Button>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Requirements">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {o.requirements.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Card>
        <Card title="Network diagram">
          <Code>{o.diagram}</Code>
        </Card>
      </div>
      {o.vlans && (
        <Card title="VLAN plan" className="mt-4">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted uppercase">
              <tr>
                <th className="py-1">VLAN</th>
                <th>Name</th>
                <th>Subnet</th>
                <th>Purpose</th>
              </tr>
            </thead>
            <tbody>
              {o.vlans.map((v) => (
                <tr key={v.id} className="border-t border-line">
                  <td className="py-1 font-mono">{v.id}</td>
                  <td>{v.name}</td>
                  <td className="font-mono">{v.subnet}</td>
                  <td>{v.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Card title="IP plan" className="mt-4">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted uppercase">
            <tr>
              <th className="py-1">Device</th>
              <th>Interface</th>
              <th>IP</th>
              <th>Mask</th>
              <th>Gateway</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody className="font-mono text-[13px]">
            {o.ipPlan.map((r, i) => (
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
      <Card title="Design decisions" className="mt-4">
        <Md text={o.design} />
        {o.limitations && (
          <div className="mt-3">
            <Callout tone="warn" title="Simulation limitation">
              {o.limitations}
            </Callout>
          </div>
        )}
      </Card>
      <Card title="Device configurations" className="mt-4">
        <div className="grid gap-3 md:grid-cols-2">
          {Object.entries(o.spec.config || {}).map(([dev, cfg]) => (
            <div key={dev}>
              <div className="mb-1 text-sm font-semibold">{o.spec.devices.find((d) => d.id === dev)?.name || dev}</div>
              <Code>{cfg}</Code>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Troubleshooting challenges" className="mt-4">
        <div className="space-y-2">
          {o.challenges.map((c, i) => (
            <div key={i} className="flex items-start justify-between gap-3 rounded-md border border-line p-3">
              <div>
                <div className="font-medium">{c.title}</div>
                <p className="text-sm text-muted">{c.ticket}</p>
              </div>
              <Button size="sm" variant="primary" onClick={() => startMission('office', `${o.id}#${i}`) && nav('/simulator')}>
                <Wrench size={13} /> Take ticket
              </Button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
