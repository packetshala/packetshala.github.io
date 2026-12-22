import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSim } from '../lib/store';
import { DEVICE_TEMPLATES } from '../engine/devices';
import { getState } from '../engine/compute';
import { DeviceIcon } from '../components/DeviceIcon';
import { DevicePanel } from '../components/device/DevicePanel';
import { HardwareCatalogue } from '../components/device/PhysicalView';
import type { HwType } from '../engine/hardware';
import { Badge, Button, Card, Empty, PageHeader, cx } from '../components/ui';

/** Device-centric view of the current workspace: pick a device, configure it with GUI or CLI. */
export function DevicesPage() {
  const topo = useSim((s) => s.topo);
  useSim((s) => s.version);
  const nav = useNavigate();
  const devs = Object.values(topo.devices).sort((a, b) => a.name.localeCompare(b.name));
  const [sel, setSel] = useState<string | null>(devs[0]?.id ?? null);
  const st = getState(topo);
  const current = sel && topo.devices[sel] ? sel : devs[0]?.id;
  const [catalogue, setCatalogue] = useState(devs.length === 0);
  const set = useSim((s) => s.set);
  const addDevice = useSim((s) => s.addDevice);
  const newModels = useSim((s) => s.newModels);
  const addModel = (type: HwType, model: string) => {
    set({ newModels: { ...newModels, [type]: model } });
    addDevice(type, 150 + Math.random() * 300, 120 + Math.random() * 200);
    nav('/simulator');
  };

  return (
    <div className="flex h-full min-h-0 flex-col p-6">
      <PageHeader
        title="Device Configuration"
        subtitle="Configure every device of the network that is open in the simulator - with forms (GUI) or the Cisco-style CLI. Changes apply to the same network."
        actions={
          <>
            <Button variant={catalogue ? 'primary' : 'default'} onClick={() => setCatalogue(!catalogue)}>
              {catalogue ? 'My devices' : 'Hardware catalogue'}
            </Button>
            <Button onClick={() => nav('/simulator')}>Back to topology</Button>
          </>
        }
      />
      {catalogue ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Card title="Hardware catalogue - models of every device (old to new), physical drawings with hover zoom, router modules">
            <HardwareCatalogue onAdd={addModel} />
          </Card>
        </div>
      ) : devs.length === 0 ? (
        <div className="space-y-4">
          <Empty>The workspace is empty. Build a topology in the Network Simulator or start a lab, then configure the devices here.</Empty>
          <Card title="Device types available in PacketShala">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {DEVICE_TEMPLATES.map((t) => (
                <div key={t.type} className="flex gap-3 rounded-md border border-line p-3">
                  <DeviceIcon type={t.type} size={36} />
                  <div className="text-sm">
                    <div className="font-semibold">
                      {t.label} {t.ios && <Badge tone="accent">CLI</Badge>}
                    </div>
                    <div className="text-xs text-muted">{t.model}</div>
                    <div className="mt-1 text-xs">{t.description}</div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-4">
          <div className="w-60 shrink-0 overflow-y-auto rounded-lg border border-line bg-panel">
            {devs.map((d) => {
              const up = d.interfaces.filter((i) => st.up.get(`${d.id}|${i.name}`)?.proto).length;
              return (
                <button key={d.id} onClick={() => setSel(d.id)} className={cx('flex w-full cursor-pointer items-center gap-2 border-b border-line px-3 py-2 text-left text-sm', current === d.id ? 'bg-accent/15' : 'hover:bg-panel2')}>
                  <DeviceIcon type={d.type} size={28} />
                  <div className="min-w-0">
                    <div className="truncate font-medium">{d.name}</div>
                    <div className="text-xs text-muted">
                      {DEVICE_TEMPLATES.find((t) => t.type === d.type)?.label} · {up} up
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="min-w-0 flex-1 overflow-hidden rounded-lg border border-line bg-panel">{current && <DevicePanel key={current} deviceId={current} />}</div>
        </div>
      )}
    </div>
  );
}
