// Pages of the PacketShala project outside the app (they open in the web browser).
const REPO = 'https://github.com/packetshala/packetshala.github.io';

export const PRIVACY_URL = `${REPO}/blob/main/PRIVACY.md`;
export const ISSUES_URL = `${REPO}/issues`;

/** GitHub refuses very long addresses, so the text is shortened until the whole address fits. */
const MAX_URL = 7000;

/** A new report on GitHub with title and text filled in; the user reads it there and presses the button to send it. */
export function reportUrl(title: string, text: string): string {
  const make = (body: string) => `${ISSUES_URL}/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
  const chars = Array.from(text).filter((c) => !/^[\ud800-\udfff]$/.test(c)); // whole characters only: half an emoji cannot be put in an address
  let n = chars.length;
  let url = make(chars.join(''));
  while (url.length > MAX_URL && n > 0) {
    n = Math.floor(n * 0.9);
    url = make(`${chars.slice(0, n).join('')}\n(shortened)`);
  }
  return url;
}
