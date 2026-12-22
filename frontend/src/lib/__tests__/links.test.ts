import { describe, expect, it } from 'vitest';
import { reportUrl } from '../links';

describe('report page', () => {
  it('fills in the title and the text', () => {
    const u = new URL(reportUrl('AI answer', 'wrong & rude?\nline 2'));
    expect(u.origin + u.pathname).toBe('https://github.com/packetshala/packetshala.github.io/issues/new');
    expect(u.searchParams.get('title')).toBe('AI answer');
    expect(u.searchParams.get('body')).toBe('wrong & rude?\nline 2');
  });
  it('shortens long text (Hindi letters take nine characters each) without breaking a character', () => {
    const u = reportUrl('AI answer', 'नमस्ते 😀 '.repeat(800));
    expect(u.length).toBeLessThanOrEqual(7000);
    const body = new URL(u).searchParams.get('body')!;
    expect(body.startsWith('नमस्ते 😀')).toBe(true);
    expect(body.endsWith('(shortened)')).toBe(true);
    expect(body).not.toContain('\ufffd'); // no broken character
  });
  it('survives half an emoji in the input', () => {
    expect(new URL(reportUrl('t', 'abc\ud83d')).searchParams.get('body')).toBe('abc');
  });
});
