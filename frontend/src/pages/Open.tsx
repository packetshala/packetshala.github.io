// A network that somebody has shared as a link.
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useSim } from '../lib/store';
import { readShared } from '../lib/share';
import type { Topology } from '../engine/types';
import { Button, Callout, Card } from '../components/ui';

export function OpenPage() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const [net, setNet] = useState<{ name: string; topology: Topology } | null>(null);
  const [err, setErr] = useState('');
  const mine = useSim((s) => Object.keys(s.topo.devices).length);
  const name = useSim((s) => s.projectName);
  const load = useSim((s) => s.load);
  useEffect(() => {
    setNet(null);
    setErr('');
    readShared(code)
      .then(setNet)
      .catch((e) => setErr((e as Error).message));
  }, [code]);
  return (
    <div className="mx-auto max-w-xl p-6">
      <Card title="Shared network">
        {err && <Callout tone="bad">{err}</Callout>}
        {!err && !net && <p className="text-sm text-muted">Reading the link…</p>}
        {net && (
          <div className="space-y-3 text-sm">
            <p>
              <b>{net.name}</b>: {Object.keys(net.topology.devices).length} devices, {net.topology.links.length} cables.
            </p>
            {mine > 0 && (
              <Callout tone="warn">
                Your network "{name}" ({mine} devices) is open in the simulator. It will be replaced. Save it first if you still need it.
              </Callout>
            )}
            <div className="flex gap-2">
              <Button
                variant="primary"
                onClick={() => {
                  load(net.topology, { projectId: null, projectName: net.name, mission: null });
                  nav('/simulator', { replace: true });
                }}
              >
                Open this network
              </Button>
              <Button onClick={() => nav('/simulator')}>{mine > 0 ? 'Go to my network' : 'Not now'}</Button>
            </div>
          </div>
        )}
        {err && (
          <Button className="mt-3" onClick={() => nav('/simulator')}>
            Go to the simulator
          </Button>
        )}
      </Card>
    </div>
  );
}
