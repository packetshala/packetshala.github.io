import { useEffect, useRef, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Info, Menu, XCircle, Pin, PinOff, Search } from 'lucide-react';
import { useApp } from './lib/store';
import { api } from './lib/api';
import { VERSION, WEB } from './lib/version';
import { onlyMemory } from './lib/webdb';
import { cx } from './components/ui';
import { SimulatorPage } from './pages/Simulator';
import { DashboardPage } from './pages/Dashboard';
import { DevicesPage } from './pages/Devices';
import { OpenPage } from './pages/Open';
import { LabsPage, LabDetail } from './pages/Labs';
import { LabMaker, MyLabsPage } from './pages/MyLabs';
import { LearnPage, TopicPage } from './pages/Learn';
import { SubnettingPage } from './pages/Subnetting';
import { TroublePage } from './pages/Trouble';
import { QuizPage } from './pages/Quiz';
import { OfficePage, OfficeDetail } from './pages/Office';
import { CommandsPage } from './pages/Commands';
import { NotesPage } from './pages/Notes';
import { ProgressPage } from './pages/Progress';
import { SettingsPage } from './pages/Settings';
import { AssistantButton, AssistantPanel } from './components/Assistant';
import { CommandPalette } from './components/CommandPalette';
import { SelectionMenu } from './components/SelectionMenu';
import { usePalette } from './components/paletteStore';
import { useMenu } from './components/menuStore';
import { NAV_GROUPS, SETTINGS_NAV, type NavItem } from './components/nav';
import { usePhone } from './lib/usePhone';
import { useTr } from './lib/i18n';

const SIDEBAR_KEY = 'netlab.sidebar';

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <rect width="32" height="32" rx="6" className="fill-accent" />
      <circle cx="9" cy="10" r="3" fill="white" /><circle cx="23" cy="10" r="3" fill="white" /><circle cx="16" cy="23" r="3" fill="white" />
      <path d="M9 10 L23 10 L16 23 Z" stroke="white" strokeWidth="1.8" fill="none" />
    </svg>
  );
}

function SideLink({ n, open, onPick }: { n: NavItem; open: boolean; onPick: () => void }) {
  const Icon = n.icon;
  const tr = useTr();
  return (
    <NavLink
      to={n.to}
      end={n.to === '/'}
      title={open ? undefined : n.label}
      onClick={onPick}
      className={({ isActive }) =>
        cx(
          'relative mx-2 flex items-center gap-2.5 rounded-md px-[11px] py-[7px] text-sm whitespace-nowrap transition-colors',
          isActive ? 'bg-accent/12 font-medium text-accent before:absolute before:top-1.5 before:bottom-1.5 before:-left-2 before:w-[3px] before:rounded-r before:bg-accent' : 'text-muted hover:bg-panel2 hover:text-fg',
        )
      }
    >
      <Icon size={17} className="shrink-0" />
      <span className={cx(!open && 'invisible')}>{tr(n.label)}</span>
    </NavLink>
  );
}

function NavList({ open, onPick }: { open: boolean; onPick: () => void }) {
  const tr = useTr();
  return (
    <>
      <nav className="flex-1 overflow-x-hidden overflow-y-auto py-1">
        {NAV_GROUPS.map((g, gi) => (
          <div key={g.title} className={cx(gi > 0 && 'mt-1')}>
            {gi > 0 && (
              <div className="relative mx-2 h-6">
                <span className={cx('absolute inset-x-[11px] top-1/2 border-t border-line transition-opacity', open && 'opacity-0')} />
                <span className={cx('absolute top-1.5 left-[11px] text-[10px] font-semibold tracking-wider whitespace-nowrap text-muted uppercase transition-opacity', !open && 'opacity-0')}>{tr(g.title)}</span>
              </div>
            )}
            {g.items.map((n) => (
              <SideLink key={n.to} n={n} open={open} onPick={onPick} />
            ))}
          </div>
        ))}
      </nav>
      <div className="pb-1">
        <SideLink n={SETTINGS_NAV} open={open} onPick={onPick} />
      </div>
    </>
  );
}

/** Phones: the menu opens over the page. */
function MenuDrawer() {
  const { open, setOpen } = useMenu();
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, setOpen]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Menu">
      <aside className="flex w-64 flex-col border-r border-line bg-panel shadow-2xl">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-[15px]">
          <Logo />
          <div className="text-sm font-bold tracking-wide">PacketShala</div>
          <span className="ml-auto text-[11px] text-muted">v{VERSION}</span>
        </div>
        <NavList open onPick={() => setOpen(false)} />
        <div className="border-t border-line p-2" onClick={() => setOpen(false)}>
          <AssistantButton className="w-full justify-center" />
        </div>
      </aside>
      <button className="flex-1 bg-black/50" aria-label="Close menu" onClick={() => setOpen(false)} />
    </div>
  );
}

/** Phones: bar at the top of every page except the simulator, which has its own. */
function PhoneBar() {
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-panel px-2">
      <button className="cursor-pointer rounded-md p-2 text-muted" aria-label="Menu" onClick={() => useMenu.getState().setOpen(true)}>
        <Menu size={20} />
      </button>
      <Logo />
      <span className="flex-1 text-sm font-bold tracking-wide">PacketShala</span>
      <button className="cursor-pointer rounded-md p-2 text-muted" aria-label="Search PacketShala" onClick={() => usePalette.getState().setOpen(true)}>
        <Search size={18} />
      </button>
      <AssistantButton compact iconOnly />
    </div>
  );
}

/**
 * Left navigation. By default it is a narrow strip of icons, so the simulator gets the room;
 * it opens over the page while the mouse is on it. The pin keeps it open all the time.
 */
function Sidebar() {
  const [pinned, setPinned] = useState(() => localStorage.getItem(SIDEBAR_KEY) === 'pinned');
  const [hover, setHover] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const open = pinned || hover;
  const togglePin = () => {
    const v = !pinned;
    setPinned(v);
    setHover(false);
    localStorage.setItem(SIDEBAR_KEY, v ? 'pinned' : 'auto');
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className={cx('relative shrink-0', pinned ? 'w-56' : 'w-14')} data-testid="sidebar">
      <aside
        className={cx(
          'absolute inset-y-0 left-0 z-40 flex flex-col overflow-hidden border-r border-line bg-panel transition-[width] duration-150',
          open ? 'w-56' : 'w-14',
          hover && !pinned && 'shadow-2xl',
        )}
        onMouseEnter={() => {
          clearTimeout(timer.current);
          // a short delay, so passing over the strip on the way to the palette does not open it
          timer.current = setTimeout(() => setHover(true), 250);
        }}
        onMouseLeave={() => {
          clearTimeout(timer.current);
          setHover(false);
        }}
        onFocus={() => setHover(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setHover(false);
        }}
      >
        <div className="flex h-[53px] shrink-0 items-center gap-2 border-b border-line px-[15px]">
          <Logo />
          <div className={cx('min-w-0 flex-1 whitespace-nowrap', !open && 'invisible')}>
            <div className="text-sm leading-tight font-bold tracking-wide">PacketShala</div>
            <div className="text-[10px] leading-tight text-muted">CCNA practice &amp; simulation</div>
          </div>
          <button
            onClick={togglePin}
            className={cx('cursor-pointer rounded p-1 text-muted hover:bg-panel2 hover:text-fg', !open && 'invisible')}
            title={pinned ? 'Unpin: show only icons until the mouse is on the menu' : 'Pin: keep the menu open'}
            aria-label={pinned ? 'Unpin menu' : 'Pin menu open'}
          >
            {pinned ? <PinOff size={15} /> : <Pin size={15} />}
          </button>
        </div>
        <div className="px-2 pt-2">
          <button
            onClick={() => usePalette.getState().setOpen(true)}
            title={open ? undefined : 'Search (Ctrl+K)'}
            aria-label="Search PacketShala (Ctrl+K)"
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-md border border-line bg-panel2/70 px-[10px] py-1.5 text-sm text-muted hover:border-accent/50 hover:text-fg"
          >
            <Search size={16} className="shrink-0" />
            <span className={cx('flex-1 text-left whitespace-nowrap', !open && 'invisible')}>Search…</span>
            <kbd className={cx('rounded border border-line px-1 text-[10px] whitespace-nowrap', !open && 'invisible')}>Ctrl K</kbd>
          </button>
        </div>
        <NavList open={open} onPick={() => !pinned && setHover(false)} />
        <div className="border-t border-line px-2 pt-2">
          <AssistantButton className={cx('w-full justify-center', !open && 'px-0')} iconOnly={!open} />
        </div>
        <div className={cx('px-4 py-2 text-[11px] whitespace-nowrap text-muted', !open && 'invisible')}>
          v{VERSION} · logical simulator, not Cisco IOS
        </div>
      </aside>
    </div>
  );
}

function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2 max-md:top-14 max-md:right-2 max-md:bottom-auto max-md:left-2">
      {toasts.map((t) => (
        <div key={t.id} role="status" className="nl-toast pointer-events-auto flex max-w-sm items-start gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-sm shadow-[var(--c-shadow-lg)]">
          {t.kind === 'ok' ? <CheckCircle2 size={16} className="mt-0.5 text-ok" /> : t.kind === 'error' ? <XCircle size={16} className="mt-0.5 text-bad" /> : <Info size={16} className="mt-0.5 text-accent" />}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const init = useApp((s) => s.init);
  const backendOk = useApp((s) => s.backendOk);
  const loc = useLocation();
  useEffect(() => {
    init();
  }, [init]);
  const [noStorage, setNoStorage] = useState(false);
  useEffect(() => {
    if (WEB) onlyMemory().then(setNoStorage);
  }, []);
  // practice-time tracking: one heartbeat per active minute
  useEffect(() => {
    if (!backendOk) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') api.heartbeat(1).catch(() => undefined);
    }, 60000);
    return () => clearInterval(t);
  }, [backendOk]);
  const full = loc.pathname.startsWith('/simulator');
  const phone = usePhone();
  return (
    <div className="flex h-dvh bg-bg text-fg">
      {phone ? <MenuDrawer /> : <Sidebar />}
      <main className="flex min-w-0 flex-1 flex-col">
        {phone && !full && <PhoneBar />}
        {WEB && noStorage && (
          <div className="flex items-center gap-2 border-b border-warn/40 bg-warn/15 px-4 py-1.5 text-sm">
            <AlertTriangle size={15} className="shrink-0 text-warn" />
            This browser window keeps no data (private window?). Everything is lost when you close it: use Export to save your work.
          </div>
        )}
        {backendOk === false && (
          <div className="flex items-center gap-2 border-b border-warn/40 bg-warn/15 px-4 py-1.5 text-sm">
            <AlertTriangle size={15} className="text-warn" />
            Backend not reachable - progress, projects and notes cannot be saved. Close PacketShala and start it again. The simulator still works (workspace is kept in the browser).
          </div>
        )}
        <div key={full ? 'sim' : loc.pathname + loc.search} className={cx('min-h-0 flex-1', full ? 'overflow-hidden' : 'nl-glow nl-page overflow-y-auto')}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/simulator" element={<SimulatorPage />} />
            <Route path="/open/:code" element={<OpenPage />} />
            <Route path="/devices" element={<DevicesPage />} />
            <Route path="/labs" element={<LabsPage />} />
            <Route path="/labs/my" element={<MyLabsPage />} />
            <Route path="/labs/make/:id" element={<LabMaker />} />
            <Route path="/labs/:id" element={<LabDetail />} />
            <Route path="/learn" element={<LearnPage />} />
            <Route path="/learn/:id" element={<TopicPage />} />
            <Route path="/subnetting" element={<SubnettingPage />} />
            <Route path="/troubleshooting" element={<TroublePage />} />
            <Route path="/quiz" element={<QuizPage />} />
            <Route path="/office" element={<OfficePage />} />
            <Route path="/office/:id" element={<OfficeDetail />} />
            <Route path="/commands" element={<CommandsPage />} />
            <Route path="/notes" element={<NotesPage />} />
            <Route path="/progress" element={<ProgressPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<DashboardPage />} />
          </Routes>
        </div>
      </main>
      <AssistantPanel />
      <CommandPalette />
      <SelectionMenu />
      <Toasts />
    </div>
  );
}
