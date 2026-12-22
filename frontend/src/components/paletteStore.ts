import { create } from 'zustand';

/** Open state of the search box (Ctrl+K), shared by the sidebar button and the shortcut. */
export const usePalette = create<{ open: boolean; setOpen: (v: boolean) => void }>((set) => ({ open: false, setOpen: (open) => set({ open }) }));
