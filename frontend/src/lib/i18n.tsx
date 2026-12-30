// Menus and buttons in Hinglish. The components of ui.tsx translate their texts here; a text that is not in
// the list stays English (technical words stay English on purpose, because the exam and the devices use them).
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { create } from 'zustand';
import { readPref, savePref } from './prefs';
import list from '../data/hi/menu.txt?raw';

export type MenuLang = 'en' | 'hi';
export const useMenuLang = create<{ lang: MenuLang; set: (l: MenuLang) => void }>((set) => ({
  lang: readPref<MenuLang>('menu.lang', 'en') === 'hi' ? 'hi' : 'en',
  set: (lang) => {
    savePref('menu.lang', lang);
    set({ lang });
  },
}));
let dict: Map<string, string> | undefined;
export const menuDict = () =>
  (dict ??= new Map(
    list
      .split(/\r?\n/)
      .filter((l) => l.includes('='))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i), l.slice(i + 1)];
      }),
  ));
export function trText(s: string, lang: MenuLang): string {
  if (lang === 'en') return s;
  const core = s.trim();
  const hi = menuDict().get(core);
  return hi ? s.replace(core, () => hi) : s;
}
function trNode(n: ReactNode, lang: MenuLang): ReactNode {
  if (typeof n === 'string') return trText(n, lang);
  if (Array.isArray(n)) return n.map((x) => trNode(x, lang));
  if (isValidElement(n)) {
    const e = n as ReactElement<{ children?: ReactNode }>;
    if (typeof e.type !== 'string' || e.props.children === undefined) return e;
    const c = trNode(e.props.children, lang);
    return Array.isArray(c) ? cloneElement(e, undefined, ...c) : cloneElement(e, undefined, c);
  }
  return n;
}
/** the function that translates what a component is given */
export function useTr(): <T extends ReactNode>(n: T) => T {
  const lang = useMenuLang((s) => s.lang);
  return (n) => (lang === 'en' ? n : (trNode(n, lang) as typeof n));
}
