// AI assistant of the browser version: the page asks Google Gemini directly with the
// user's own key. Same behaviour as backend/app/gemini.py and assistant.py; the text
// that tells the AI how to answer comes from assistant.py when the app is built.
import PROMPT from 'virtual:ai-prompt';
import type { AiChatMsg, AiEvent, AiStatus } from './api';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const LS = 'packetshala.ai';
const WEB_PROMPT = `${PROMPT}

## This user runs the browser version
The user opened PacketShala in the web browser (https://packetshala.github.io/app/). Simulator, labs and lessons are the same as in the Windows app. Differences: projects, notes and progress are kept in this browser (Settings → Export backup saves them to a file, which can be imported in the Windows app), there is nothing to install or to update, and this assistant works with a Gemini key only.`;

interface Cfg {
  gemini_key?: string;
  gemini_model?: string;
}
const load = (): Cfg => {
  try {
    return JSON.parse(localStorage.getItem(LS) || '{}') ?? {};
  } catch {
    return {};
  }
};
const save = (c: Cfg) => localStorage.setItem(LS, JSON.stringify(c));
const mask = (k: string) => (k.length > 14 ? `${k.slice(0, 7)}…${k.slice(-4)}` : '…');

let auto: string | null = null; // the model picked for "Automatic"

export function webAiStatus(): AiStatus {
  const c = load();
  const m = c.gemini_model || 'auto';
  return {
    provider: 'gemini',
    configured: !!c.gemini_key,
    gemini_key: c.gemini_key ? mask(c.gemini_key) : null,
    gemini_model: m,
    active_label: `Gemini · ${m !== 'auto' ? m : (auto ?? 'auto')}`,
    key: null,
    source: null,
    model: '',
    effort: 'medium',
    models: [],
    sdk: '',
  };
}

export function webAiConfig(c: { gemini_key?: string; gemini_model?: string }): AiStatus {
  const cfg = load();
  if (c.gemini_key !== undefined) {
    const k = c.gemini_key.trim().replace(/^["']|["']$/g, '').trim();
    if (k && (!/^[\x21-\x7e]{20,300}$/.test(k) || k.startsWith('sk-ant-'))) throw new Error('That does not look like a Gemini API key (copy the whole key from aistudio.google.com; it starts with AQ. or AIza).');
    if (k) cfg.gemini_key = k;
    else delete cfg.gemini_key;
    auto = null;
  }
  if (c.gemini_model !== undefined) cfg.gemini_model = c.gemini_model || 'auto';
  save(cfg);
  return webAiStatus();
}

// ---------------------------------------------------------------------------
// requests and errors
// ---------------------------------------------------------------------------
export class GeminiError extends Error {
  code: number;
  /** Another model may still answer: the limit of this one is used up, or it is overloaded. */
  tryOther: boolean;
  constructor(code: number, msg: string, tryOther = false) {
    super(msg);
    this.code = code;
    this.tryOther = tryOther;
  }
}

/** Turn Google's error answer into words a student understands. */
export function geminiError(status: number, body: any): GeminiError {
  const e = body?.error ?? {};
  const msg = String(e.message ?? '');
  const details: any[] = Array.isArray(e.details) ? e.details : [];
  const reasons = details.map((d) => d?.reason ?? '').join(' ');
  if (reasons.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') && !msg.includes('API key not valid')) return new GeminiError(401, 'Google did not accept this kind of key. Copy the key again from aistudio.google.com (Get API key); if it keeps failing, create a new key there.');
  if (reasons.includes('API_KEY_INVALID') || msg.includes('API key not valid') || (reasons.includes('API_KEY') && (status === 400 || status === 401))) return new GeminiError(401, 'The Gemini API key was rejected. Create a new key at aistudio.google.com (Get API key) and save it in Settings → AI assistant.');
  if (status === 429) {
    const ids = details.flatMap((d) => (d?.violations ?? []).map((v: any) => String(v?.quotaId ?? ''))).join(' ');
    const wait = Math.ceil(Number(String(details.find((d) => d?.retryDelay)?.retryDelay ?? '').replace(/s$/, '')) || 0);
    if (/PerDay/i.test(ids)) return new GeminiError(429, "Today's free Gemini questions are used up. The limit starts again at midnight Pacific time (about 1 pm in India).", true);
    return new GeminiError(429, `Too many questions in a short time for the free tier of Gemini. Wait ${wait && wait < 600 ? `${wait} seconds` : 'a minute'} and ask again.`, true);
  }
  if (status === 403) return new GeminiError(403, `Google refused this key: ${msg || 'permission denied'}. Make the key again at aistudio.google.com.`);
  if (status === 404) return new GeminiError(404, 'This Gemini model is no longer available.');
  if (status >= 500) return new GeminiError(503, 'Gemini is busy or having a problem. Try again in a minute.', true);
  return new GeminiError(400, `Gemini rejected the request: ${msg || status}`);
}

async function send(path: string, key: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(`${BASE}/${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-goog-api-key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new GeminiError(503, 'Cannot reach Gemini. Check your internet connection.');
  }
  if (!r.ok) throw geminiError(r.status, await r.json().catch(() => ({})));
  return r;
}

// ---------------------------------------------------------------------------
// models
// ---------------------------------------------------------------------------
type Model = { id: string; label: string };
const SKIP = ['embedding', 'image', 'tts', 'live', 'audio', 'aqa', 'robotics', 'computer-use', 'veo', 'imagen', 'learnlm', 'vision'];
const version = (id: string) => {
  const m = /gemini-(\d+)(?:\.(\d+))?/.exec(id);
  return m ? Number(m[1]) * 1000 + Number(m[2] ?? 0) : 0;
};
const best = (ids: string[]) => ids.reduce<string | null>((a, i) => (a === null || version(i) > version(a) ? i : a), null);

async function listModels(key: string): Promise<Model[]> {
  const out: Model[] = [];
  let token = '';
  for (let i = 0; i < 10; i++) {
    const j = await (await send(`models?pageSize=1000${token ? `&pageToken=${token}` : ''}`, key)).json();
    for (const m of j.models ?? []) {
      const id = String(m.name ?? '').replace(/^models\//, '');
      if (id.startsWith('gemini') && (m.supportedGenerationMethods ?? []).includes('generateContent') && !SKIP.some((s) => id.includes(s))) out.push({ id, label: m.displayName || id });
    }
    token = j.nextPageToken ?? '';
    if (!token) break;
  }
  const rank = (m: Model) => version(m.id) * 2 + (m.id.includes('preview') ? 0 : 1);
  return out.sort((a, b) => rank(b) - rank(a) || (a.id < b.id ? 1 : -1));
}
/** Newest stable Flash (best choice for the free tier), then Flash-Lite, then anything. */
export function pickDefault(models: Model[]): string | null {
  const ids = models.map((m) => m.id);
  const stable = ids.filter((i) => !/preview|exp|latest/.test(i));
  for (const pool of [stable, ids]) {
    const got = best(pool.filter((i) => i.includes('flash') && !i.includes('lite'))) ?? best(pool.filter((i) => i.includes('flash')));
    if (got) return got;
  }
  return ids[0] ?? null;
}
/** Newest stable Flash-Lite: it has its own free limit. */
export function pickLite(models: Model[], not: string): string | null {
  return best(models.map((m) => m.id).filter((i) => i.includes('flash-lite') && i !== not && !/preview|exp|latest/.test(i)));
}

function theKey(): string {
  const k = load().gemini_key;
  if (!k) throw new Error('No Gemini API key is set. Open Settings → AI assistant and add your free key from aistudio.google.com.');
  return k;
}

/** Run fn(model). A retired model is replaced by the newest one; with "Automatic", a used-up or overloaded model by Flash-Lite. */
async function call<T>(fn: (model: string) => Promise<T>): Promise<{ model: string; other: boolean; value: T }> {
  const key = theKey();
  const chosen = load().gemini_model || 'auto';
  const isAuto = chosen === 'auto';
  let model = isAuto ? (auto ??= pickDefault(await listModels(key))) : chosen;
  if (!model) throw new GeminiError(404, 'No Gemini text model is available for this key.');
  try {
    return { model, other: false, value: await fn(model) };
  } catch (e) {
    if (!(e instanceof GeminiError) || !(e.code === 404 || (isAuto && e.tryOther))) throw e;
    const models = await listModels(key);
    if (e.code === 404) {
      model = pickDefault(models.filter((m) => m.id !== model));
      if (!model) throw e;
      auto = model;
      if (!isAuto) save({ ...load(), gemini_model: 'auto' });
      return { model, other: false, value: await fn(model) };
    }
    const lite = pickLite(models, model);
    if (!lite) throw e;
    try {
      return { model: lite, other: true, value: await fn(lite) };
    } catch (e2) {
      throw e2 instanceof GeminiError && e2.tryOther ? e : e2;
    }
  }
}

export async function webGeminiModels() {
  const models = await listModels(theKey());
  return { models, auto: pickDefault(models) };
}

const bodyFor = (system: string, msgs: { role: string; content: string }[]) => ({
  systemInstruction: { parts: [{ text: system }] },
  contents: msgs.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
});

export async function webAiTest() {
  const key = theKey();
  const r = await call((m) => send(`models/${m}:generateContent`, key, bodyFor('You are a connection test. Reply with just OK.', [{ role: 'user', content: 'Reply with just the word: OK' }])));
  return { ok: true, model: `Gemini · ${r.model}` };
}

// ---------------------------------------------------------------------------
// chat
// ---------------------------------------------------------------------------
const MAX_CHARS = 400_000; // keep long chats bounded: the oldest turns are dropped first

/** Alternating user/assistant turns, newest last. */
export function turns(msgs: AiChatMsg[]): { role: string; content: string }[] {
  const out: { role: string; content: string }[] = [];
  for (const m of msgs) {
    const text = (m.role === 'user' && m.context ? `<packetshala_snapshot>\n${m.context}\n</packetshala_snapshot>\n\n${m.content}` : m.content).trim() || '(empty)';
    if (out.length && out[out.length - 1].role === m.role) out[out.length - 1].content += `\n\n${text}`;
    else out.push({ role: m.role, content: text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  let total = out.reduce((a, m) => a + m.content.length, 0);
  while (out.length > 2 && total > MAX_CHARS) total -= out.shift()!.content.length + out.shift()!.content.length;
  if (out[out.length - 1]?.role !== 'user') throw new Error('The last message must be a question');
  return out;
}

const REFUSED = ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'];

export async function webAiChat(messages: AiChatMsg[], onEvent: (e: AiEvent) => void, signal?: AbortSignal): Promise<void> {
  const key = theKey();
  const body = bodyFor(WEB_PROMPT, turns(messages));
  const { model, other, value: r } = await call((m) => send(`models/${m}:streamGenerateContent?alt=sse`, key, body, signal));
  const reader = r.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let stop = 'end_turn';
  let usage: Record<string, number> = {};
  let name = model;
  const line = (raw: string) => {
    if (!raw.startsWith('data:')) return;
    let j: any;
    try {
      j = JSON.parse(raw.slice(5));
    } catch {
      return;
    }
    if (j.error) throw new Error(`Gemini error: ${j.error.message ?? 'unknown'}`);
    if (j.promptFeedback?.blockReason) stop = 'refusal';
    const c = j.candidates?.[0];
    for (const p of c?.content?.parts ?? []) if (p.text && !p.thought) onEvent({ t: p.text });
    if (c?.finishReason) stop = c.finishReason === 'MAX_TOKENS' ? 'max_tokens' : REFUSED.includes(c.finishReason) ? 'refusal' : 'end_turn';
    usage = j.usageMetadata ?? usage;
    name = j.modelVersion ?? name;
  };
  for (;;) {
    let got: ReadableStreamReadResult<Uint8Array>;
    try {
      got = await reader.read();
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new Error('The connection to Gemini was lost. Ask again.');
    }
    if (got.value) buf += dec.decode(got.value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      line(buf.slice(0, nl).trim());
      buf = buf.slice(nl + 1);
    }
    if (got.done) break;
  }
  line(buf.trim());
  onEvent({ done: true, stop, model: `Gemini · ${name}`, fallback: other, usage: { input: usage.promptTokenCount ?? 0, output: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0), cache_read: 0, cache_write: 0 } });
}
