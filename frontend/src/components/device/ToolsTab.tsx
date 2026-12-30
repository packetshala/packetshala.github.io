// The tools of a PC or server for people who run a network.
import { useState, type ReactNode } from 'react';
import { Activity, Braces, Cable, Code2, Lightbulb, FileText, Lock, Phone, PhoneCall, ChartBarBig, ChevronLeft, Radar, Waypoints } from 'lucide-react';
import type { Device } from '../../engine/types';
import { Button } from '../ui';
import { EditorTab } from './EditorTab';
import { FlowTab } from './FlowTab';
import { SoftPhone } from './PhoneTab';
import { PythonTab } from './PythonTab';
import { RestClient } from './ControllerPage';
import { IotMonitor } from './ThingTab';
import { SnifferTab } from './SnifferTab';
import { SnmpTab } from './SnmpTab';
import { TrafficTab } from './TrafficTab';
import { DialTab, PppoeTab, VpnTab } from './WanTabs';

interface Tool {
  id: string;
  label: string;
  what: string;
  icon: ReactNode;
  view: (d: Device) => ReactNode;
}
const TOOLS: Tool[] = [
  { id: 'editor', label: 'Text editor', what: 'Write and change the files of this PC. Send them with ftp, scp or tftp.', icon: <FileText size={22} />, view: (d) => <EditorTab key={d.id} dev={d} /> },
  { id: 'python', label: 'Python', what: 'Write a program: SSH to routers with netmiko, REST APIs with requests, JSON.', icon: <Code2 size={22} />, view: (d) => <PythonTab key={d.id} dev={d} /> },
  { id: 'rest', label: 'REST client', what: 'Send requests to an API and read the JSON, for example of the network controller.', icon: <Braces size={22} />, view: (d) => <RestClient key={d.id} dev={d} /> },
  { id: 'iot', label: 'IoT Monitor', what: 'See and switch the smart things of a home gateway or IoT server, and make rules.', icon: <Lightbulb size={22} />, view: (d) => <IotMonitor key={d.id} dev={d} /> },
  { id: 'phone', label: 'IP Communicator', what: 'A phone as a program: it gets a number from the router like a desk phone.', icon: <Phone size={22} />, view: (d) => <SoftPhone dev={d} /> },
  { id: 'vpn', label: 'VPN client', what: 'From home into the office network, encrypted, over the Internet.', icon: <Lock size={22} />, view: (d) => <VpnTab key={d.id} dev={d} /> },
  { id: 'pppoe', label: 'PPPoE dialer', what: 'Log in at an Internet provider with a user name, for example over DSL.', icon: <Cable size={22} />, view: (d) => <PppoeTab key={d.id} dev={d} /> },
  { id: 'dial', label: 'Dial-up', what: 'The old way: a modem calls the number of a router over the phone line.', icon: <PhoneCall size={22} />, view: (d) => <DialTab key={d.id} dev={d} /> },
  { id: 'traffic', label: 'Traffic generator', what: 'Send voice, video or a flood all the time: fill a line and see what QoS does.', icon: <Activity size={22} />, view: (d) => <TrafficTab dev={d} /> },
  { id: 'sniffer', label: 'Sniffer', what: 'See every frame that reaches this PC, also copies from a switch (SPAN).', icon: <Radar size={22} />, view: (d) => <SnifferTab dev={d} /> },
  { id: 'snmp', label: 'MIB browser', what: 'Read and change values of routers and switches with SNMP, and get their traps.', icon: <Waypoints size={22} />, view: (d) => <SnmpTab dev={d} /> },
  { id: 'netflow', label: 'NetFlow collector', what: 'Who uses the line? Routers send their flows to this PC.', icon: <ChartBarBig size={22} />, view: (d) => <FlowTab dev={d} /> },
];

export function ToolsTab({ dev }: { dev: Device }) {
  const [id, setId] = useState('');
  const t = TOOLS.find((x) => x.id === id);
  if (t)
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setId('')}>
            <ChevronLeft size={15} /> Tools
          </Button>
          <h2 className="text-sm font-semibold">{t.label}</h2>
        </div>
        {t.view(dev)}
      </div>
    );
  return (
    <ul className="grid gap-2.5 sm:grid-cols-2">
      {TOOLS.map((x) => (
        <li key={x.id}>
          <button onClick={() => setId(x.id)} className="flex h-full w-full cursor-pointer items-start gap-3 rounded-md border border-line p-3 text-left hover:border-accent/60 hover:bg-panel2/50">
            <span className="mt-0.5 text-accent2">{x.icon}</span>
            <span>
              <span className="block text-sm font-semibold">{x.label}</span>
              <span className="mt-0.5 block text-xs text-muted">{x.what}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
