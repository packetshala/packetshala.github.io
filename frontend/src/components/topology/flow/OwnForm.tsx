// The values of an own packet, like "Add complex PDU" in Packet Tracer.
import { APPS, appOf, checkOwn, DSCP, type OwnPacket } from '../../../engine/own';
import { Input, Select } from '../../ui';

export function OwnForm({ v, set }: { v: OwnPacket; set: (v: OwnPacket) => void }) {
  const app = appOf(v.app);
  const icmp = app.proto === 'icmp';
  const num = (k: 'ttl' | 'sport' | 'dport' | 'size' | 'dscp') => ({ value: v[k] ?? '', onChange: (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value.trim() === '' ? undefined : Number(e.target.value) }), inputMode: 'numeric' as const, className: 'py-1 text-xs' });
  const err = checkOwn(v);
  const L = ({ t, children }: { t: string; children: React.ReactNode }) => (
    <label className="block min-w-0">
      <span className="mb-0.5 block text-[11px] text-muted">{t}</span>
      {children}
    </label>
  );
  return (
    <div className="space-y-1.5 rounded-md border border-line bg-panel2/50 p-2" data-testid="own-packet">
      <div className="grid grid-cols-2 gap-1.5">
        {L({
          t: 'Program',
          children: (
            <Select value={v.app} onChange={(e) => set({ ...v, app: e.target.value, dport: undefined })} className="w-full py-1 text-xs">
              {APPS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                  {a.port ? ` (${a.proto.toUpperCase()} ${a.port})` : ''}
                </option>
              ))}
            </Select>
          ),
        })}
        {L({ t: 'Source address', children: <Input value={v.src ?? ''} onChange={(e) => set({ ...v, src: e.target.value.trim() || undefined })} placeholder="own address" className="py-1 text-xs" /> })}
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {L({ t: 'TTL', children: <Input {...num('ttl')} placeholder="128" /> })}
        {L({ t: 'Size', children: <Input {...num('size')} placeholder="bytes" /> })}
        {!icmp && L({ t: 'Src port', children: <Input {...num('sport')} placeholder="any" /> })}
        {!icmp && L({ t: 'Dst port', children: <Input {...num('dport')} placeholder={String(app.port ?? '')} /> })}
      </div>
      <div className="flex items-end gap-2">
        {L({
          t: 'ToS (DSCP)',
          children: (
            <Select value={v.dscp ?? 0} onChange={(e) => set({ ...v, dscp: Number(e.target.value) || undefined })} className="py-1 text-xs">
              {DSCP.map(([n, t]) => (
                <option key={n} value={n}>
                  {n} ({t})
                </option>
              ))}
            </Select>
          ),
        })}
        <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-[11.5px]">
          <input type="checkbox" checked={!!v.df} onChange={(e) => set({ ...v, df: e.target.checked || undefined })} /> do not fragment
        </label>
      </div>
      {err && <p className="text-[11px] text-bad">{err}</p>}
    </div>
  );
}
