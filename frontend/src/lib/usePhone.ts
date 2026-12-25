import { useSyncExternalStore } from 'react';

function watch(query: string) {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query) : null;
  const get = () => q?.matches ?? false;
  const subscribe = (cb: () => void) => {
    q?.addEventListener('change', cb);
    return () => q?.removeEventListener('change', cb);
  };
  return { get, subscribe };
}

// Same width as Tailwind's `max-md`: below it the menu is a drawer and device windows fill the screen.
const phone = watch('(max-width: 767px)');
export const isPhone = phone.get;
export const usePhone = () => useSyncExternalStore(phone.subscribe, phone.get);

/** little height: a small laptop, or a browser window with bars */
const low = watch('(max-height: 700px)');
export const useLow = () => useSyncExternalStore(low.subscribe, low.get);

/** the system asks for less movement ("animation effects" off in Windows): nothing starts to move by itself */
export const isCalm = watch('(prefers-reduced-motion: reduce)').get;
