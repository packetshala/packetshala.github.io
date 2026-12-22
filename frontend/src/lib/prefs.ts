import { useState } from 'react';

/** A small UI preference kept in localStorage (layout choices that should survive a restart). */
export function usePref<T>(name: string, initial: T): [T, (v: T) => void] {
  const k = `packetshala.ui.${name}`;
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(k);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const save = (x: T) => {
    setV(x);
    try {
      localStorage.setItem(k, JSON.stringify(x));
    } catch {
      /* storage full or blocked: keep it for this session only */
    }
  };
  return [v, save];
}
