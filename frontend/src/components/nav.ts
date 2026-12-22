import {
  LayoutDashboard, Network, Settings2, FlaskConical, GraduationCap, Calculator, Wrench, ListChecks, Building2, BarChart3, Settings, BookText, NotebookPen, type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** extra words the search box should match */
  words?: string;
}

/** The app's pages, grouped as in the sidebar. */
export const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'Home',
    items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard, words: 'home overview start' }],
  },
  {
    title: 'Practice',
    items: [
      { to: '/simulator', label: 'Network Simulator', icon: Network, words: 'topology canvas packet tracer cli' },
      { to: '/devices', label: 'Device Configuration', icon: Settings2, words: 'router switch config gui' },
      { to: '/labs', label: 'Practical Labs', icon: FlaskConical, words: 'lab exercise' },
      { to: '/troubleshooting', label: 'Troubleshooting', icon: Wrench, words: 'ticket fault fix broken' },
      { to: '/office', label: 'Office Network Labs', icon: Building2, words: 'design company scenario' },
    ],
  },
  {
    title: 'Learn',
    items: [
      { to: '/learn', label: 'CCNA Learning', icon: GraduationCap, words: 'lesson topic theory module' },
      { to: '/quiz', label: 'Quiz & Mock Exams', icon: ListChecks, words: 'test exam questions mcq' },
      { to: '/subnetting', label: 'Subnetting Calculator', icon: Calculator, words: 'subnet cidr mask vlsm' },
      { to: '/commands', label: 'Command Reference', icon: BookText, words: 'ios commands syntax' },
    ],
  },
  {
    title: 'Track',
    items: [
      { to: '/notes', label: 'Notes', icon: NotebookPen, words: 'notebook' },
      { to: '/progress', label: 'Progress Reports', icon: BarChart3, words: 'report stats chart' },
    ],
  },
];

export const SETTINGS_NAV: NavItem = { to: '/settings', label: 'Settings', icon: Settings, words: 'theme language backup update ai key' };

export const ALL_NAV: NavItem[] = [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS_NAV];
