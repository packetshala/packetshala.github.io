import { create } from 'zustand';

/** The menu drawer on phones. */
export const useMenu = create<{ open: boolean; setOpen: (v: boolean) => void }>((set) => ({ open: false, setOpen: (open) => set({ open }) }));
