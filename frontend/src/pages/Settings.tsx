import { useEffect, useRef, useState } from 'react';
import { Download, Upload, RotateCcw, Moon, Sun, RefreshCw, CloudDownload, ExternalLink, MessageSquareWarning, ShieldCheck } from 'lucide-react';
import { useApp } from '../lib/store';
import { readPref, savePref } from '../lib/prefs';
import { useMenuLang, type MenuLang } from '../lib/i18n';
import { api, download, type AiStatus, type UpdateCheck } from '../lib/api';
import { PRIVACY_URL, ISSUES_URL } from '../lib/links';
import { useAssistant } from '../components/Assistant';
import { Button, Card, Field, Input, PageHeader, Select, Callout, Badge, Progress, Md } from '../components/ui';
import { VERSION, WEB } from '../lib/version';

const LINK_BUTTON = 'inline-flex items-center gap-1.5 rounded-md border border-line bg-panel2 px-3 py-1.5 text-sm hover:border-accent';

export function SettingsPage() {
  const { theme, setTheme, lang, setLang, profile, setProfile, toast, backendOk, refreshProgress } = useApp();
  const [health, setHealth] = useState<{ version: string; db: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const menu = useMenuLang();
  useEffect(() => {
    if (backendOk) api.health().then(setHealth).catch(() => undefined);
  }, [backendOk]);

  const exportBackup = async () => {
    try {
      const b = (await api.backup()) as Record<string, unknown>;
      b.workspace = JSON.parse(localStorage.getItem('netlab.workspace') || 'null');
      b.templates = readPref('templates', []);
      download(`packetshala-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(b, null, 2));
      toast('Backup downloaded', 'ok');
    } catch (e) {
      toast(`Backup failed: ${(e as Error).message}`, 'error');
    }
  };
  const importBackup = async (f: File) => {
    try {
      const b = JSON.parse(await f.text());
      if (!confirm('Importing replaces your current progress, projects, notes and history with the backup. Continue?')) return;
      const r = await api.importBackup(b);
      if (Array.isArray(b.templates)) savePref('templates', b.templates);
      if (b.workspace) localStorage.setItem('netlab.workspace', JSON.stringify(b.workspace));
      await refreshProgress();
      toast(`Backup imported (${Object.entries(r.imported).map(([k, v]) => `${v} ${k}`).join(', ')}). Reloading…`, 'ok');
      setTimeout(() => location.reload(), 1200);
    } catch (e) {
      toast(`Import failed: ${(e as Error).message}`, 'error');
    }
  };
  const reset = async (scope: 'progress' | 'all') => {
    const msg = scope === 'progress' ? 'Reset ALL progress (labs, topics, troubleshooting, quiz history, practice time)? Projects and notes are kept.' : 'Delete EVERYTHING (progress, projects, notes, settings, AI chat and the saved AI key)? This cannot be undone. Export a backup first!';
    if (!confirm(msg)) return;
    try {
      await api.reset(scope);
      if (scope === 'all') {
        localStorage.clear(); // workspace, AI chat, profile and layout choices
        location.reload();
        return;
      }
      await refreshProgress();
      toast('Reset done', 'ok');
    } catch (e) {
      toast(`Reset failed: ${(e as Error).message}`, 'error');
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <PageHeader title="Settings" />
      <Card title="Appearance & language">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <div className="mb-1 text-xs font-medium text-muted">Theme</div>
            <div className="flex gap-2">
              <Button variant={theme === 'dark' ? 'primary' : 'default'} onClick={() => setTheme('dark')}>
                <Moon size={14} /> Dark
              </Button>
              <Button variant={theme === 'light' ? 'primary' : 'default'} onClick={() => setTheme('light')}>
                <Sun size={14} /> Light
              </Button>
            </div>
          </div>
          <Field label="Menu language" hint="Buttons and titles. Technical words stay English, because the devices and the exam use them.">
            <Select value={menu.lang} onChange={(e) => menu.set(e.target.value as MenuLang)}>
              <option value="en">English</option>
              <option value="hi">Hinglish</option>
            </Select>
          </Field>
          <Field label="Learning language" hint="Lessons, labs, tickets and the help in the quiz (Hindi is written in Roman script, Hinglish). Mock exams stay English, like the real exam.">
            <Select value={lang} onChange={(e) => setLang(e.target.value as 'en' | 'hi' | 'both')}>
              <option value="both">English + Hindi</option>
              <option value="en">English only</option>
              <option value="hi">Hindi only</option>
            </Select>
          </Field>
        </div>
      </Card>
      <Card title="Profile">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Name">
            <Input value={profile.name} onChange={(e) => setProfile({ name: e.target.value })} />
          </Field>
          <Field label="Goal">
            <Input value={profile.goal} onChange={(e) => setProfile({ goal: e.target.value })} />
          </Field>
          <Field label="Planned exam date">
            <Input type="date" value={profile.examDate} onChange={(e) => setProfile({ examDate: e.target.value })} />
          </Field>
        </div>
        {profile.examDate && <p className="mt-2 text-sm text-muted">{Math.max(0, Math.ceil((new Date(profile.examDate).getTime() - Date.now()) / 86400000))} days until your exam.</p>}
        <p className="mt-2 text-xs text-muted">No account or login - everything stays {WEB ? 'in this browser' : 'on this computer'}.</p>
      </Card>
      {WEB ? (
        <Card title="Your data & backup">
          <div className="space-y-3 text-sm">
            <p>
              Your progress, projects, notes and quiz history are kept <b>only in this browser on this device</b>. PacketShala has no server and no account, so nobody else can see them, and another browser or phone starts empty.
            </p>
            <Callout tone="warn">
              Clearing the browser data (cookies and site data) deletes everything. Safari also removes it when you do not open the page for a week. Export a backup from time to time.
            </Callout>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!backendOk} onClick={exportBackup}>
                <Download size={14} /> Export backup (JSON)
              </Button>
              <Button disabled={!backendOk} onClick={() => file.current?.click()}>
                <Upload size={14} /> Import backup
              </Button>
              <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importBackup(e.target.files[0])} />
            </div>
            <p className="text-xs text-muted">The same file works in the Windows app and here, so you can move from one to the other. The AI key is not part of a backup.</p>
          </div>
        </Card>
      ) : (
      <Card title="Local database & backup">
        {backendOk === false && <Callout tone="warn">The backend is not running, so backup/restore is unavailable. Close PacketShala and start it again.</Callout>}
        <div className="space-y-3 text-sm">
          <p>
            Database: <code className="font-mono">{health?.db ?? 'backend/data/packetshala.db'}</code> (SQLite). The simulator workspace is also auto-saved in the browser.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!backendOk} onClick={exportBackup}>
              <Download size={14} /> Export backup (JSON)
            </Button>
            <Button disabled={!backendOk} onClick={() => file.current?.click()}>
              <Upload size={14} /> Import backup
            </Button>
            <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importBackup(e.target.files[0])} />
          </div>
          <p className="text-xs text-muted">The backup contains progress, quiz history, practice time, saved projects, notes, settings and the current workspace. You can also simply copy the packetshala.db file shown above while PacketShala is closed.</p>
        </div>
      </Card>
      )}
      <Card title="Reset">
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" disabled={!backendOk} onClick={() => reset('progress')}>
            <RotateCcw size={14} /> Reset progress
          </Button>
          <Button variant="danger" disabled={!backendOk} onClick={() => reset('all')}>
            Delete all data
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              if (confirm('Clear the simulator workspace stored in this browser?')) {
                localStorage.removeItem('netlab.workspace');
                location.reload();
              }
            }}
          >
            Clear browser workspace
          </Button>
        </div>
      </Card>
      <AiCard />
      {WEB ? <WebCard /> : <UpdateCard />}
      <Card title="About">
        <div className="space-y-1 text-sm">
          <p>
            <b>PacketShala</b> - CCNA Networking Practice & Simulation Platform <Badge>v{VERSION}</Badge> {!WEB && health && <Badge tone="ok">backend {health.version}</Badge>}
          </p>
          <p className="text-muted">
            PacketShala contains its own <b>logical network simulator</b>. It models interfaces, ARP, switching, VLANs, trunks, STP, routing, OSPF, DHCP, DNS, NAT/PAT, ACLs and more, and its CLI imitates Cisco IOS syntax. It is <b>not</b> Cisco IOS and does not run real router images, so timing, protocol packets and rare commands differ from real equipment. Practice questions are original and are not real exam questions. Cisco, IOS and CCNA are trademarks of Cisco Systems, Inc.; PacketShala is not affiliated with Cisco.
          </p>
          <p className="flex flex-wrap gap-2 pt-2">
            <a href={PRIVACY_URL} target="_blank" rel="noreferrer" className={LINK_BUTTON}>
              <ShieldCheck size={14} /> Privacy policy
            </a>
            <a href={ISSUES_URL} target="_blank" rel="noreferrer" className={LINK_BUTTON}>
              <MessageSquareWarning size={14} /> Report a problem
            </a>
          </p>
        </div>
      </Card>
    </div>
  );
}

function AiCard() {
  const toast = useApp((s) => s.toast);
  const [st, setSt] = useState<AiStatus | null>(null);
  const [err, setErr] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<string | null>(null);
  const [gModels, setGModels] = useState<{ list: { id: string; label: string }[]; auto: string | null; error?: string } | null>(null);
  const load = () => api.aiStatus().then(setSt, (e) => setErr((e as Error).message));
  useEffect(() => {
    load();
  }, []);
  const gemini = st?.provider === 'gemini';
  const loadGemini = () =>
    api.aiGeminiModels().then(
      (r) => setGModels({ list: r.models, auto: r.auto }),
      (e) => setGModels({ list: [], auto: null, error: (e as Error).message }),
    );
  useEffect(() => {
    if (gemini && st?.gemini_key) loadGemini();
  }, [gemini, st?.gemini_key]);
  const save = async (c: Parameters<typeof api.aiConfig>[0]) => {
    setBusy(true);
    setTest(null);
    try {
      setSt(await api.aiConfig(c));
      useAssistant.getState().refresh();
      if (c.api_key !== undefined || c.gemini_key !== undefined) {
        setKey('');
        toast(c.api_key || c.gemini_key ? `API key saved ${WEB ? 'in this browser' : 'on this computer'}` : 'API key removed', 'ok');
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const runTest = async () => {
    setBusy(true);
    setTest('Testing…');
    try {
      const r = await api.aiTest();
      setTest(`Working. The AI answered using ${r.model}.`);
      useAssistant.getState().refresh();
    } catch (e) {
      setTest(`Failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const savedKey = gemini ? st?.gemini_key : st?.key;
  return (
    <Card title="AI assistant">
      {err && !st && <Callout tone="warn">The backend is not reachable: {err}</Callout>}
      {st && (
        <div className="space-y-3 text-sm">
          <p className="text-muted">
            The AI assistant (button at the bottom of the sidebar, and <b>Ask AI</b> in the simulator) answers CCNA and how-to questions and can look at your current network. It works over the internet with an AI service and your own key. Nothing is sent until you ask a question.
          </p>
          {WEB ? (
            <p className="text-muted">In the browser the assistant uses Google Gemini (free tier with daily limits). Claude can be used in the Windows app only.</p>
          ) : (
            <Field label="AI service">
              <Select value={st.provider} onChange={(e) => save({ provider: e.target.value as 'claude' | 'gemini' })} disabled={busy}>
                <option value="gemini">Google Gemini (free tier with daily limits)</option>
                <option value="claude">Claude by Anthropic (paid per question)</option>
              </Select>
            </Field>
          )}
          <div className="flex flex-wrap items-center gap-2">
            Status:{' '}
            {st.configured ? (
              <Badge tone="ok">{savedKey ? `key saved (${savedKey})` : 'using ANTHROPIC_API_KEY / ant sign-in'}</Badge>
            ) : (
              <Badge tone="warn">no {gemini ? 'Gemini' : 'Anthropic'} API key yet</Badge>
            )}
          </div>
          <Field label={savedKey ? 'Replace API key' : gemini ? 'Gemini API key' : 'Anthropic API key'} hint={WEB ? 'Stored only in this browser and sent only to Google. It is not included in backups. Do not save it on a shared computer.' : 'Stored only on this computer, in the file ai.json next to your data file. It is never shown again in full and is not included in backups.'}>
            <div className="flex gap-2">
              <Input type="password" placeholder={gemini ? 'AQ... or AIza...' : 'sk-ant-...'} value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} />
              <Button variant="primary" disabled={!key.trim() || busy} onClick={() => save(gemini ? { gemini_key: key.trim() } : { api_key: key.trim() })}>
                Save key
              </Button>
              {savedKey && (
                <Button variant="danger" disabled={busy} onClick={() => save(gemini ? { gemini_key: '' } : { api_key: '' })}>
                  Remove
                </Button>
              )}
            </div>
          </Field>
          {gemini ? (
            <Field label="Gemini model" hint="Automatic picks the newest Flash model (best for the free tier) and switches by itself when Google retires a model.">
              <Select value={st.gemini_model} onChange={(e) => save({ gemini_model: e.target.value })} disabled={busy || !st.gemini_key}>
                <option value="auto">Automatic{gModels?.auto ? ` (now ${gModels.auto})` : ''}</option>
                {gModels?.list.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} ({m.id})
                  </option>
                ))}
                {st.gemini_model !== 'auto' && !gModels?.list.some((m) => m.id === st.gemini_model) && <option value={st.gemini_model}>{st.gemini_model}</option>}
              </Select>
              {gModels?.error && <span className="mt-1 block text-xs text-bad">Could not load the model list: {gModels.error}</span>}
            </Field>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Model">
                <Select value={st.model} onChange={(e) => save({ model: e.target.value })} disabled={busy}>
                  {st.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Answer depth" hint="Deeper = more careful thinking, slower and costs more">
                <Select value={st.effort} onChange={(e) => save({ effort: e.target.value })} disabled={busy}>
                  <option value="low">Quick</option>
                  <option value="medium">Normal (recommended)</option>
                  <option value="high">Deep</option>
                </Select>
              </Field>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={runTest} disabled={busy || !st.configured}>
              Test connection
            </Button>
            {test && <span className={test.startsWith('Failed') ? 'text-bad' : test.startsWith('Working') ? 'text-ok' : 'text-muted'}>{test}</span>}
          </div>
          {gemini ? (
            <Callout tone="info" title="How to get a free Gemini API key">
              <ol className="list-decimal space-y-0.5 pl-5">
                <li>
                  Open <b>aistudio.google.com</b> and sign in with your Google account.
                </li>
                <li>
                  <b>Get API key</b> → <b>Create API key</b> → copy it (starts with <code>AQ.</code>, older keys with <code>AIza</code>) and paste it above. No card is needed for the free tier.
                </li>
              </ol>
              <p className="mt-1.5">
                Google allows only people aged 18 or older to use a key. The free tier allows only a limited number of questions per minute and per day; Google sets and changes the numbers (see your limits in AI Studio). When the limit of the Flash model is used up, PacketShala asks a Flash-Lite model by itself (it has a limit of its own); when that is used up too, it tells you how long to wait. On the free tier Google may use what you send to improve its products, so do not type personal information.
              </p>
            </Callout>
          ) : (
            <Callout tone="info" title="How to get an Anthropic API key">
              <ol className="list-decimal space-y-0.5 pl-5">
                <li>
                  Open <b>platform.claude.com</b> and sign in. The Claude Console is a separate account from claude.ai, and API use is billed separately.
                </li>
                <li>Add credit under Billing (a small amount lasts a long time for study questions).</li>
                <li>API keys → Create key → copy it and paste it above.</li>
              </ol>
              <p className="mt-1.5">
                Rough cost per question: Opus 5.5 a few US cents, Sonnet 5.5 about half of that, Haiku 5.5 well under one cent (longer chats and big networks cost more). Each answer shows the tokens it used.
              </p>
              <p className="mt-1.5">
                Developers can skip the key: PacketShala also uses an <code>ANTHROPIC_API_KEY</code> environment variable or an <code>ant auth login</code> sign-in.
              </p>
            </Callout>
          )}
          <p className="text-xs text-muted">
            What is sent: your question, the chat so far, and (when "Include my network" is ticked) a text snapshot of your devices, IP addresses, cables and running-configs, including lab passwords typed into them. Practical exams switch the assistant off. Answers can be wrong: verify with show commands and ping.
          </p>
        </div>
      )}
    </Card>
  );
}

const DOWNLOAD_URL = 'https://packetshala.github.io/';

/** Browser version: nothing to update, but it can be installed like an app. */
function WebCard() {
  return (
    <Card title="Browser version">
      <div className="space-y-2 text-sm">
        <p>
          Version <Badge>v{VERSION}</Badge> <Badge tone="ok">always the newest</Badge> There is nothing to update: open the page again and you have the latest version.
        </p>
        <p>
          <b>Keep it like an app:</b> in Chrome or Edge use the install button at the right end of the address bar (on Android: menu ⋮ → Add to Home screen, on iPhone and iPad: Share → Add to Home Screen). After the first visit PacketShala also opens without internet.
        </p>
        <p>
          <b>Windows app:</b> it keeps the data in a file on the computer, and its AI assistant can also use Claude. To move there, use Export backup here and Import backup in the app.
        </p>
        <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer" className={LINK_BUTTON}>
          <Download size={14} /> Get the Windows app
        </a>
      </div>
    </Card>
  );
}

function UpdateCard() {
  const { toast, backendOk } = useApp();
  const [info, setInfo] = useState<{ version: string; desktop: boolean; store: boolean; db: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [checkErr, setCheckErr] = useState('');
  const [checking, setChecking] = useState(false);
  const [dl, setDl] = useState<{ done: number; total: number } | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (backendOk) api.appInfo().then(setInfo).catch(() => setInfo(null));
  }, [backendOk]);

  const restart = async () => {
    setBusy('Installing… PacketShala will close and open again in a few seconds.');
    await api.applyUpdate();
  };

  const install = async (f: File) => {
    setBusy('Checking the file…');
    try {
      const r = await api.uploadUpdate(f);
      const q = r.newer
        ? `Install PacketShala ${r.new}? (you have ${r.current})\n\nPacketShala will close and start again. Your progress, notes and labs are kept.`
        : `This file is PacketShala ${r.new} and you already have ${r.current}. Install it anyway?`;
      if (!confirm(q)) {
        setBusy('');
        return;
      }
      await restart();
    } catch (e) {
      setBusy('');
      toast(`Update failed: ${(e as Error).message}`, 'error');
    }
  };

  const doCheck = async () => {
    setChecking(true);
    setCheckErr('');
    try {
      setCheck(await api.checkUpdate());
    } catch (e) {
      setCheck(null);
      setCheckErr((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const updateNow = async () => {
    if (!check) return;
    if (!confirm(`Download and install PacketShala ${check.latest.version}?\n\nPacketShala will close and start again. Your progress, notes and labs are kept.`)) return;
    try {
      let st = await api.downloadUpdate();
      setBusy(`Downloading PacketShala ${check.latest.version}…`);
      while (st.state === 'downloading' || st.state === 'checking') {
        setDl({ done: st.done, total: st.total });
        await new Promise((r) => setTimeout(r, 400));
        st = await api.updateStatus();
      }
      setDl(null);
      if (st.state === 'error' || !st.result) throw new Error(st.error || 'download failed');
      await restart();
    } catch (e) {
      setDl(null);
      setBusy('');
      toast(`Update failed: ${(e as Error).message}`, 'error');
    }
  };

  const mb = (n: number) => (n / 1048576).toFixed(1);
  if (info?.store)
    return (
      <Card title="App & updates">
        <div className="space-y-2 text-sm">
          <p>
            Installed version <Badge>v{info.version}</Badge> <Badge tone="ok">Microsoft Store</Badge>
          </p>
          <p className="text-xs text-muted">
            Data file: <span className="font-mono">{info.db}</span>
          </p>
          <p>The Microsoft Store installs updates by itself. You can also look for one now:</p>
          <a href="ms-windows-store://downloadsandupdates" target="_blank" rel="noreferrer" className={LINK_BUTTON}>
            <ExternalLink size={14} /> Open Microsoft Store updates
          </a>
          <Callout tone="warn">
            Uninstalling PacketShala also deletes its data. To keep your progress, notes and labs, use <b>Export backup</b> (above) first.
          </Callout>
          <p className="text-xs text-muted">
            Moving from the PacketShala downloaded from GitHub? Use <b>Export backup</b> there and <b>Import backup</b> here. The AI key is not part of a backup, so enter it again.
          </p>
        </div>
      </Card>
    );
  return (
    <Card title="App & updates">
      <div className="space-y-2 text-sm">
        <p>
          Installed version <Badge>v{info?.version ?? VERSION}</Badge> {info?.desktop ? <Badge tone="ok">desktop app</Badge> : <Badge>browser / START.bat</Badge>}
        </p>
        {info && <p className="text-xs text-muted">Data file: <span className="font-mono">{info.db}</span></p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={!!busy || checking || !backendOk} onClick={doCheck}>
            <RefreshCw size={14} className={checking ? 'animate-spin' : undefined} /> {checking ? 'Checking…' : 'Check for updates'}
          </Button>
          {info?.desktop && (
            <>
              <Button disabled={!!busy} onClick={() => pick.current?.click()}>
                <Upload size={14} /> Install update from file…
              </Button>
              <input ref={pick} type="file" accept=".exe,.zip" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) install(f); }} />
            </>
          )}
        </div>
        {checkErr && <Callout tone="bad">Could not check for updates: {checkErr}</Callout>}
        {check && !check.newer && !busy && <Callout tone="ok">You have the latest version (v{check.current}).</Callout>}
        {check && check.newer && !busy && (
          <Callout tone="info" title={`PacketShala ${check.latest.version} is available (you have ${check.current})`}>
            {check.latest.notes && (
              <div className="mb-2 max-h-48 overflow-auto rounded border border-line bg-panel p-2 text-xs">
                <Md text={check.latest.notes} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {info?.desktop && check.latest.asset ? (
                <Button variant="primary" onClick={updateNow}>
                  <CloudDownload size={14} /> Update now ({mb(check.latest.asset.size)} MB)
                </Button>
              ) : (
                <a href={check.latest.page} target="_blank" rel="noreferrer" className={LINK_BUTTON}>
                  <ExternalLink size={14} /> Open the download page
                </a>
              )}
            </div>
          </Callout>
        )}
        {busy && (
          <Callout tone="info">
            {busy}
            {dl && dl.total > 0 && (
              <div className="mt-2">
                <Progress value={(dl.done / dl.total) * 100} />
                <div className="mt-1 text-xs text-muted">
                  {mb(dl.done)} / {mb(dl.total)} MB
                </div>
              </div>
            )}
          </Callout>
        )}
        <p className="text-xs text-muted">
          <b>Check for updates</b> asks GitHub (github.com/{check?.repo ?? 'packetshala/packetshala.github.io'}) for the newest release; PacketShala contacts the internet only when you press it. <b>Update now</b> downloads it, checks that it is a real PacketShala update, replaces PacketShala.exe and restarts. Without internet, use <b>Install update from file</b> with a downloaded PacketShala-Windows.zip. Your progress, notes and saved labs stay in the PacketShala-data folder.
          {!info?.desktop && ' With START.bat, replace the program files with the new version and keep backend/data/packetshala.db.'}
        </p>
      </div>
    </Card>
  );
}
