import { useState } from 'react';

const keyOf = (name: string) => `packetshala.ui.${name}`;

export function readPref<T>(name: string, initial: T): T {
  try {
    const raw = localStorage.getItem(keyOf(name));
    return raw === null ? initial : (JSON.parse(raw) as T);
  } catch {
    return initial;
  }
}

export function savePref<T>(name: string, v: T) {
  try {
    localStorage.setItem(keyOf(name), JSON.stringify(v));
  } catch {
    /* storage full or blocked: keep it for this session only */
  }
}

/** A small UI preference kept in localStorage (layout choices that should survive a restart). */
export function usePref<T>(name: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => readPref(name, initial));
  const save = (x: T) => {
    setV(x);
    savePref(name, x);
  };
  return [v, save];
}
