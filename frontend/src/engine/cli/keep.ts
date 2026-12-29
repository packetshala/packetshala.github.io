// Lines that are only stored and shown again in the running-config.
/** replace the stored line that starts with prefix (without a line: remove it) */
export const keep = (i: { extra?: string[] }, prefix: string, line?: string) => {
  i.extra = (i.extra ?? []).filter((x) => !x.startsWith(prefix));
  if (line) i.extra.push(line);
  if (!i.extra.length) delete i.extra;
};
