import { useSyncExternalStore } from 'react';

// Same width as Tailwind's `max-md`: below it the menu is a drawer and device windows fill the screen.
const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 767px)') : null;

export const isPhone = () => q?.matches ?? false;

export function usePhone(): boolean {
  return useSyncExternalStore(
    (cb) => {
      q?.addEventListener('change', cb);
      return () => q?.removeEventListener('change', cb);
    },
    isPhone,
  );
}
