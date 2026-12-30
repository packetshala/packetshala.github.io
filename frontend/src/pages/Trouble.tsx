import { useNavigate } from 'react-router-dom';
import { Play, Shuffle, CheckCircle2, Circle } from 'lucide-react';
import { TROUBLE, BRANCH_DIAGRAM, FAULTS, FAULTS6, OFFICE_DIAGRAM, TROUBLE_HELP, V6_DIAGRAM } from '../data/trouble';
import { useApp } from '../lib/store';
import { startMission } from '../lib/missions';
import { ticketHi } from '../data/hi';
import { Badge, Bi, Button, Card, Code, Md, PageHeader } from '../components/ui';

export function TroublePage() {
  const trouble = useApp((s) => s.trouble);
  const nav = useNavigate();
  const go = (id: string) => startMission('trouble', id) && nav('/simulator');
  const solved = TROUBLE.filter((p) => trouble[p.id]?.solved).length;
  return (
    <div className="mx-auto max-w-6xl p-6">
      <PageHeader
        title="Troubleshooting"
        subtitle={`${solved} of ${TROUBLE.length} problems solved. Each ticket loads a broken network. Investigate with show commands, ping/tracert and the Packet Flow, fix it, then press "Check my work".`}
        actions={
          <Button variant="primary" onClick={() => go('random')}>
            <Shuffle size={15} /> Random ticket (2 faults)
          </Button>
        }
      />
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="min-w-0 space-y-2 lg:col-span-3">
          {TROUBLE.map((p) => {
            const st = trouble[p.id];
            return (
              <div key={p.id} className="flex items-start gap-3 rounded-lg border border-line bg-panel p-3">
                {st?.solved ? <CheckCircle2 size={18} className="mt-0.5 text-ok" /> : <Circle size={18} className="mt-0.5 text-muted" />}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {p.num}. {p.title}
                    </span>
                    <Badge>{p.category}</Badge>
                    <Badge tone={p.level === 'Beginner' ? 'ok' : p.level === 'Intermediate' ? 'warn' : 'bad'}>{p.level}</Badge>
                  </div>
                  <Bi className="mt-1 text-sm text-muted" en={p.symptom} hi={ticketHi(p)?.symptom} />
                  {st && (
                    <p className="mt-1 text-xs text-muted">
                      {st.attempts} attempt(s){st.solved ? ` · solved with ${st.hints_used} hint(s)` : ''}
                    </p>
                  )}
                </div>
                <Button size="sm" variant={st?.solved ? 'default' : 'primary'} onClick={() => go(p.id)}>
                  <Play size={13} /> {st?.solved ? 'Again' : 'Start'}
                </Button>
              </div>
            );
          })}
        </div>
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Card title="How to troubleshoot">
            <Md text={TROUBLE_HELP} />
          </Card>
          <Card title={`The branch network (tickets 1 to ${FAULTS.length})`}>
            <Code>{BRANCH_DIAGRAM}</Code>
            <p className="mt-2 text-xs text-muted">The working design: VLAN 10/20 with router-on-a-stick and DHCP on R1, OSPF to R2, server LAN, PAT to the Internet. Each ticket breaks something different.</p>
          </Card>
          <Card title={`The IPv6 network (tickets ${FAULTS.length + 1} to ${FAULTS.length + FAULTS6.length})`}>
            <Code>{V6_DIAGRAM}</Code>
            <p className="mt-2 text-xs text-muted">The working design: IPv6 only, SLAAC on LAN 1 and one static route on each router.</p>
          </Card>
          <Card title={`The office network (tickets ${FAULTS.length + FAULTS6.length + 1} to ${TROUBLE.length})`}>
            <Code>{OFFICE_DIAGRAM}</Code>
            <p className="mt-2 text-xs text-muted">The working design: PCs behind IP phones, R1 as call manager, two companies with an e-mail server each, and an old hub.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
