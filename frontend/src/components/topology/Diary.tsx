// The work diary: what was configured, where the user stopped, what looks unfinished, and a note for the next time.
import { useEffect, useState } from 'react';
import { ArrowRight, NotebookPen, Save, X } from 'lucide-react';
import { useApp, useSim, writeDiary } from '../../lib/store';
import { useMenuLang } from '../../lib/i18n';
import { api } from '../../lib/api';
import { diaryText, leftovers } from '../../engine/diary';
import type { DiaryEntry } from '../../engine/types';
import { DeviceIcon, iconOf } from '../DeviceIcon';
import { Button, Callout, Modal, Select, Textarea } from '../ui';

const useT = () => {
  const hi = useMenuLang((s) => s.lang) === 'hi';
  return (en: string, h: string) => (hi ? h : en);
};
/** "today 18:40", "yesterday 9:05", "Mon 12 Jan 18:40" */
export function when(ms: number, hi: boolean): string {
  const d = new Date(ms);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(new Date()) - day(d)) / 86_400_000);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${ago === 0 ? (hi ? 'aaj' : 'today') : ago === 1 ? (hi ? 'kal' : 'yesterday') : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: ago > 300 ? 'numeric' : undefined })} ${time}`;
}
const lastOf = (log: DiaryEntry[] | undefined) => log?.[log.length - 1];
/** the last line of an entry in short */
const lastLine = (e: DiaryEntry) => e.add[e.add.length - 1] ?? (e.del.length ? `- ${e.del[e.del.length - 1]}` : '');

export function DiaryButton() {
  const topo = useSim((s) => s.topo);
  const opened = useSim((s) => s.opened);
  const mission = useSim((s) => !!s.mission);
  useSim((s) => s.version);
  const set = useSim((s) => s.set);
  const toast = useApp((s) => s.toast);
  const t = useT();
  const hi = useMenuLang((s) => s.lang) === 'hi';
  const [open, setOpen] = useState(false);
  const [dev, setDev] = useState('');
  const [hidden, setHidden] = useState(0);
  const [next, setNext] = useState('');
  const last = lastOf(topo.diary?.log);
  // only when this network was left some time ago; the first own change ends it
  const back = hidden !== opened && last && opened - last.at > 60_000 ? last : undefined;
  const show = () => {
    writeDiary();
    setNext(topo.diary?.next ?? '');
    setDev('');
    setOpen(true);
  };
  useEffect(() => setOpen(false), [opened]);
  const saveNext = () => {
    if ((topo.diary?.next ?? '') === next.trim()) return;
    topo.diary = { log: topo.diary?.log ?? [], ...(next.trim() ? { next: next.trim().slice(0, 2000) } : {}) };
    useSim.getState().touch();
  };
  const go = (id: string) => (saveNext(), setOpen(false), set({ selected: id, selectedLink: null }));
  const toNotes = async () => {
    try {
      saveNext();
      await api.createNote({ title: `${t('Work diary', 'Kaam ki diary')}: ${useSim.getState().projectName}`, kind: 'note', content: diaryText(topo, (ms) => when(ms, hi)), tags: 'diary' });
      toast(t('Saved to Notes', 'Notes mein save ho gaya'), 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const log = [...(topo.diary?.log ?? [])].reverse();
  const names = [...new Map(log.map((e) => [e.dev, topo.devices[e.dev]?.name ?? e.name])).entries()].filter(([id]) => id);
  const shown = dev ? log.filter((e) => e.dev === dev) : log;
  const left = open ? leftovers(topo) : [];
  const line = (e: DiaryEntry) => `${when(e.at, hi)}, ${topo.devices[e.dev]?.name ?? (e.name || t('network', 'network'))}: ${lastLine(e)}`;
  return (
    <>
      <Button size="sm" onClick={show} title={t('What you have configured, and where you stopped', 'Kya config kiya, aur kahan chhoda')} aria-label="Work diary">
        <NotebookPen size={13} /> <span className="max-xl:hidden">{t('Diary', 'Diary')}</span>
      </Button>
      {back && !open && (
        <div className="absolute top-10 left-0 z-10 flex w-[min(560px,80vw)] items-start gap-2 rounded-md border border-accent bg-panel p-2.5 text-sm shadow-lg" data-testid="last-time">
          <NotebookPen size={16} className="mt-0.5 shrink-0 text-accent" />
          <div className="min-w-0 flex-1">
            <b>{t('Last time', 'Pichli baar')}:</b> <span className="break-words">{line(back)}</span>
            {topo.diary?.next && (
              <div className="mt-0.5 break-words">
                <b>{t('Next', 'Ab karna hai')}:</b> {topo.diary.next}
              </div>
            )}
            <button className="mt-1 cursor-pointer text-xs text-accent underline" onClick={() => (setHidden(opened), show())}>
              {t('Open the diary', 'Diary kholo')}
            </button>
          </div>
          <button className="cursor-pointer text-muted hover:text-fg" aria-label="Close the reminder" onClick={() => setHidden(opened)}>
            <X size={15} />
          </button>
        </div>
      )}
      <Modal open={open} onClose={() => (saveNext(), setOpen(false))} title={t('Work diary', 'Kaam ki diary')} wide>
        <div className="space-y-4 text-sm">
          <section>
            <h3 className="mb-1 font-semibold">{t('Next time I want to do this', 'Agli baar yeh karna hai')}</h3>
            <Textarea rows={2} value={next} onChange={(e) => setNext(e.target.value)} onBlur={saveNext} aria-label="Note for the next time" placeholder={t('For example: OSPF on R3 is missing', 'Jaise: R3 par OSPF baaki hai')} />
          </section>
          {!mission && (
            <section>
              <h3 className="mb-1 font-semibold">{t('Looks unfinished', 'Yeh adhoora lagta hai')} {left.length > 0 && `(${left.length})`}</h3>
              {!left.length && <p className="text-muted">{t('Nothing found.', 'Kuch nahi mila.')}</p>}
              <ul className="max-h-40 space-y-1 overflow-auto">
                {left.map((x, i) => (
                  <li key={i}>
                    <button className="flex w-full cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 text-left hover:bg-panel2" onClick={() => go(x.dev)}>
                      <b className="shrink-0">{x.name}</b> <span className="min-w-0 flex-1">{hi ? x.hi : x.en}</span> <ArrowRight size={13} className="shrink-0 text-muted" />
                    </button>
                  </li>
                ))}
              </ul>
              {left.length > 0 && <p className="mt-1 text-xs text-muted">{t('Only a guess of the program. It does not know your plan.', 'Yeh sirf app ka andaza hai. Aapka plan use pata nahi.')}</p>}
            </section>
          )}
          <section>
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <h3 className="font-semibold">{t('What was done', 'Kya-kya kiya')}</h3>
              {names.length > 1 && (
                <Select value={dev} onChange={(e) => setDev(e.target.value)} aria-label="Device">
                  <option value="">{t('all devices', 'sab devices')}</option>
                  {names.map(([id, n]) => (
                    <option key={id} value={id}>
                      {n}
                    </option>
                  ))}
                </Select>
              )}
              <Button size="sm" className="ml-auto" disabled={!log.length} onClick={() => void toNotes()}>
                <Save size={13} /> {t('Save to Notes', 'Notes mein save karo')}
              </Button>
            </div>
            {!log.length && <Callout>{t('Nothing yet. From now on every configuration is written down here by itself, with commands or with forms.', 'Abhi khaali hai. Ab se har config yahan khud likhi jayegi, chahe command se karo ya form se.')}</Callout>}
            <ol className="max-h-[45vh] space-y-2 overflow-auto">
              {shown.map((e) => {
                const d = topo.devices[e.dev];
                return (
                  <li key={`${e.dev}${e.at}`} className="rounded-md border border-line p-2" data-testid="diary-entry">
                    <div className="flex items-center gap-2">
                      {d && <DeviceIcon {...iconOf(d)} size={20} />}
                      <b>{d?.name ?? (e.name || t('Network', 'Network'))}</b>
                      <span className="text-xs text-muted">{when(e.at, hi)}</span>
                      {d && (
                        <button className="ml-auto cursor-pointer text-xs text-accent underline" onClick={() => go(e.dev)}>
                          {t('Open', 'Kholo')}
                        </button>
                      )}
                    </div>
                    <pre className="mt-1 max-h-44 overflow-auto font-mono text-xs whitespace-pre-wrap">
                      {e.add.map((l, i) => (
                        <span key={i} className="block text-ok">
                          + {l}
                        </span>
                      ))}
                      {e.del.map((l, i) => (
                        <span key={`d${i}`} className="block text-bad">
                          - {l}
                        </span>
                      ))}
                    </pre>
                  </li>
                );
              })}
            </ol>
          </section>
          <p className="text-xs text-muted">{t('The diary is saved with the project and exported files. Passwords are hidden. It never goes into share links, lab files or results.', 'Diary project ke saath aur export ki file mein save hoti hai. Password chhupe rehte hain. Share link, lab file aur result mein yeh kabhi nahi jaati.')}</p>
        </div>
      </Modal>
    </>
  );
}
