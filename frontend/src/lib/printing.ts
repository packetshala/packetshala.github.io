// Print the network: picture, addresses, cables and configurations on paper (or as a PDF).
import { runningConfig } from '../engine/cli/runconfig';
import { isIosDevice, shortIfName } from '../engine/devices';
import type { Topology } from '../engine/types';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export interface PrintParts {
  picture?: string; // data URL
  tables: boolean;
  configs: boolean;
}
export function printHtml(t: Topology, name: string, p: PrintParts): string {
  const devs = Object.values(t.devices).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const row = (c: string[]) => `<tr>${c.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`;
  const addr = devs.flatMap((d) => d.interfaces.filter((i) => i.ip).map((i) => row([d.name, i.name, i.ip!, i.mask ?? '', d.host?.gateway ?? d.ios?.defaultGateway ?? ''])));
  const cables = t.links.filter((l) => t.devices[l.a.device] && t.devices[l.b.device]).map((l) => row([t.devices[l.a.device].name, shortIfName(l.a.iface), t.devices[l.b.device].name, shortIfName(l.b.iface), l.cable]));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(name)}</title><style>
body{font:12px/1.4 system-ui,sans-serif;color:#000;margin:0}h1{font-size:18px;margin:0 0 8px}h2{font-size:14px;margin:18px 0 6px;break-after:avoid}
img{max-width:100%;max-height:230mm}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:2px 6px;text-align:left}th{background:#eee}
pre{font:10px/1.3 ui-monospace,Consolas,monospace;white-space:pre-wrap;margin:0}.cfg{break-before:page}@page{margin:14mm}</style></head><body>
<h1>${esc(name)}</h1>${p.picture ? `<img src="${p.picture}" alt="">` : ''}
${p.tables ? `<h2>IP addresses</h2><table><tr><th>Device</th><th>Interface</th><th>IP address</th><th>Mask</th><th>Gateway</th></tr>${addr.join('')}</table><h2>Cables</h2><table><tr><th>Device</th><th>Port</th><th>Device</th><th>Port</th><th>Cable</th></tr>${cables.join('')}</table>` : ''}
${p.configs ? devs.filter((d) => isIosDevice(d) && d.ios).map((d) => `<div class="cfg"><h2>${esc(d.name)}: running-config</h2><pre>${esc(runningConfig(d))}</pre></div>`).join('') : ''}
</body></html>`;
}
/** opens the print window of the browser or of Windows */
export async function printPage(html: string): Promise<void> {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
  f.setAttribute('aria-hidden', 'true');
  const loaded = new Promise((r) => (f.onload = r));
  f.srcdoc = html;
  document.body.append(f);
  await loaded;
  await Promise.all([...f.contentDocument!.images].map((i) => i.decode().catch(() => undefined)));
  const w = f.contentWindow!;
  w.addEventListener('afterprint', () => setTimeout(() => f.remove(), 500));
  w.focus();
  w.print();
}
