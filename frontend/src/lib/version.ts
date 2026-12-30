export const VERSION = '2.22.0';

/** True in the browser version (https://packetshala.github.io/app/): there is no backend, the data stays in the browser. */
export const WEB = import.meta.env.MODE === 'web';
