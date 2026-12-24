// The browser version answers the same requests as the backend (backend/app/main.py).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore, useStore, webReq } from '../webdb';

const get = (u: string) => webReq('GET', u) as Promise<any>;
const post = (u: string, b?: any) => webReq('POST', u, b) as Promise<any>;
const put = (u: string, b?: any) => webReq('PUT', u, b) as Promise<any>;
const del = (u: string) => webReq('DELETE', u) as Promise<any>;
const topo = { devices: { a: {}, b: {} }, links: [{}] };

beforeEach(() => useStore(new MemoryStore()));

describe('browser data store', () => {
  it('saves, opens, renames, copies and deletes projects', async () => {
    const p = await post('/api/projects', { name: 'My LAN', data: topo, kind: 'topology' });
    expect(p).toMatchObject({ id: 1, name: 'My LAN', devices: 2, links: 1, data: topo });
    expect(await put('/api/projects/1', { name: 'Office' })).toMatchObject({ name: 'Office', data: topo });
    expect(await post('/api/projects/1/duplicate')).toMatchObject({ id: 2, name: 'Office (copy)', devices: 2 });
    const list = await get('/api/projects');
    expect(list.map((x: any) => x.id)).toEqual([2, 1]);
    expect(list[0].data).toBeUndefined();
    expect(await get('/api/projects?kind=other')).toEqual([]);
    await del('/api/projects/1');
    await expect(get('/api/projects/1')).rejects.toThrow('project not found');
    // a deleted number is not used again, like AUTOINCREMENT
    await del('/api/projects/2');
    expect((await post('/api/projects', { name: 'x', data: topo })).id).toBe(3);
  });

  it('keeps lab, topic and ticket progress', async () => {
    await put('/api/progress/lab/lab-01', { status: 'in_progress' });
    const l = await put('/api/progress/lab/lab-01', { status: 'completed' });
    expect(l).toMatchObject({ lab_id: 'lab-01', status: 'completed', attempts: 2 });
    expect(l.completed_at).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    await put('/api/progress/topic/t1', { completed: true });
    expect(await put('/api/progress/topic/t1', { bookmarked: true })).toMatchObject({ completed: 1, bookmarked: 1 });
    expect(await put('/api/progress/topic/t1', { completed: false })).toMatchObject({ completed: 0, completed_at: null, bookmarked: 1 });
    await put('/api/progress/trouble/x', { hints_used: 2, attempt: true });
    expect(await put('/api/progress/trouble/x', { hints_used: 1, solved: true, attempt: true })).toMatchObject({ solved: 1, hints_used: 2, attempts: 2 });
    const p = await get('/api/progress');
    expect([p.labs.length, p.topics.length, p.trouble.length]).toEqual([1, 1, 1]);
  });

  it('keeps quiz attempts, practice time, events and settings', async () => {
    const a = await post('/api/quiz-attempts', { mode: 'quiz', title: 'T', total: 3, correct: 2, duration_sec: 5, details: [{ q: 'a', ok: true }] });
    expect(a).toMatchObject({ id: 1, percent: 66.7, details: [{ q: 'a', ok: true }] });
    expect((await get('/api/quiz-attempts'))[0].details).toEqual([{ q: 'a', ok: true }]);
    await post('/api/activity/heartbeat', { minutes: 1 });
    await post('/api/activity/heartbeat', { minutes: 1 });
    const act = await get('/api/activity?days=7');
    expect(act.total_minutes).toBe(2);
    expect(act.series).toHaveLength(7);
    expect(act.series[6].minutes).toBe(2);
    for (let i = 0; i < 503; i++) await post('/api/events', { type: 'e', label: String(i) });
    expect((await get('/api/events?limit=1000')).length).toBe(500);
    expect((await get('/api/events?limit=2')).map((e: any) => e.label)).toEqual(['502', '501']);
    expect(await put('/api/settings', { theme: 'light', profile: { name: 'A' } })).toEqual({ theme: 'light', profile: { name: 'A' } });
  });

  it('finds notes and refuses empty titles', async () => {
    await post('/api/notes', { title: 'OSPF', content: 'area 0', tags: 'routing' });
    await post('/api/notes', { title: 'VLAN', content: 'trunk', kind: 'command' });
    expect((await get('/api/notes?q=AREA&kind=')).map((n: any) => n.title)).toEqual(['OSPF']);
    expect((await get('/api/notes?q=&kind=command')).map((n: any) => n.title)).toEqual(['VLAN']);
    expect(await put('/api/notes/1', { title: 'OSPF 2' })).toMatchObject({ id: 1, title: 'OSPF 2', content: '' });
    await expect(post('/api/notes', { title: ' ' })).rejects.toThrow('title');
    await expect(put('/api/notes/9', { title: 'x' })).rejects.toThrow('note not found');
  });

  it('backup goes round, and a damaged file changes nothing', async () => {
    await post('/api/projects', { name: 'A', data: topo });
    await post('/api/notes', { title: 'N' });
    await put('/api/progress/lab/lab-01', { status: 'completed' });
    const b = JSON.parse(JSON.stringify(await get('/api/backup')));
    // same shape as the backup of the Windows app: JSON columns are text
    expect(typeof b.tables.projects[0].data).toBe('string');
    expect(b.app).toBe('PacketShala');
    await post('/api/reset', { scope: 'all' });
    expect(await get('/api/projects')).toEqual([]);
    const r = await post('/api/backup/import', b);
    expect(r.imported).toMatchObject({ projects: 1, notes: 1, lab_progress: 1 });
    expect((await get('/api/projects/1')).data).toEqual(topo);
    await expect(post('/api/backup/import', { app: 'other', tables: {} })).rejects.toThrow('not a PacketShala backup');
    await expect(post('/api/backup/import', { ...b, tables: { ...b.tables, projects: [{ id: 1, name: 'x', data: '{broken' }] } })).rejects.toThrow('damaged');
    await expect(post('/api/backup/import', { ...b, tables: { ...b.tables, notes: [{ title: 'no id' }] } })).rejects.toThrow('damaged');
    expect(await get('/api/projects')).toHaveLength(1);
    // reset of the progress keeps projects and notes
    await post('/api/reset', { scope: 'progress' });
    expect((await get('/api/progress')).labs).toEqual([]);
    expect(await get('/api/notes')).toHaveLength(1);
  });

  it('says clearly what does not exist in the browser', async () => {
    await expect(get('/api/ai/status')).rejects.toThrow('Not available in the browser version');
  });
});

describe('Gemini from the browser', () => {
  const mem: Record<string, string> = {};
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => void (mem[k] = v), removeItem: (k: string) => void delete mem[k] });
  const models = ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-4-flash-preview', 'gemini-3.6-flash-image'].map((n) => ({ name: `models/${n}`, displayName: n, supportedGenerationMethods: ['generateContent'] }));
  const limit = (id: string) => ({ error: { code: 429, message: 'quota', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: id }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '34.2s' }] } });
  const sse = (t: string) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: t }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 }, modelVersion: 'm' })}\n\n`);

  it('saves the key, picks Flash, and changes to Flash-Lite when the free limit is used up', async () => {
    const ai = await import('../webai');
    expect(() => ai.webAiConfig({ gemini_key: 'sk-ant-xxxxxxxxxxxxxxxxxxxxxxx' })).toThrow('Gemini API key');
    expect(ai.webAiConfig({ gemini_key: ' "AIzaSyTest-1234567890abcdef" ' })).toMatchObject({ configured: true, gemini_key: 'AIzaSyT…cdef' });
    const asked: string[] = [];
    let flash: Response | null = null;
    vi.stubGlobal('fetch', async (u: string, o: any) => {
      expect(o.headers['x-goog-api-key']).toBe('AIzaSyTest-1234567890abcdef');
      if (u.includes('/models?')) return Response.json({ models });
      asked.push(/models\/([^:]+):/.exec(u)![1]);
      return u.includes('flash-lite') || !flash ? sse('Hello') : flash.clone();
    });
    const chat = async () => {
      const ev: any[] = [];
      await ai.webAiChat([{ role: 'user', content: 'hi', context: 'NET' }], (e) => ev.push(e));
      return ev;
    };
    expect(await chat()).toEqual([{ t: 'Hello' }, expect.objectContaining({ done: true, stop: 'end_turn', model: 'Gemini · m', fallback: false })]);
    expect(asked).toEqual(['gemini-3.6-flash']);
    flash = Response.json(limit('GenerateRequestsPerDayPerProjectPerModel-FreeTier'), { status: 429 });
    expect((await chat()).at(-1)).toMatchObject({ done: true, fallback: true });
    expect(asked.at(-1)).toBe('gemini-3.5-flash-lite');
    // a model the user chose is not changed: the message says which limit it was
    ai.webAiConfig({ gemini_model: 'gemini-3.6-flash' });
    await expect(chat()).rejects.toThrow("Today's free Gemini questions are used up");
    flash = Response.json(limit('GenerateRequestsPerMinutePerProjectPerModel-FreeTier'), { status: 429 });
    await expect(chat()).rejects.toThrow('Wait 35 seconds');
    ai.webAiConfig({ gemini_key: '' });
    await expect(chat()).rejects.toThrow('No Gemini API key is set');
  });
});
