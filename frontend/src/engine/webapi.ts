// HTTP requests of programs (Python "requests", and the REST client): any method, headers and a body.
import type { SimStep, Topology } from './types';
import { httpGet } from './services';

export interface WebReq {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string | null;
}
export type WebRes = { status: number; reason: string; text: string; headers: Record<string, string>; steps: SimStep[] } | { error: string; steps?: SimStep[] };

export function webRequest(topo: Topology, from: string, q: WebReq): WebRes {
  const r = httpGet(topo, from, q.url);
  if (!r.ok) return { error: r.reason ?? 'connection failed', steps: r.steps };
  const page = r.missing ? 404 : 200;
  const status = page === 200 && q.method !== 'GET' && q.method !== 'HEAD' ? 405 : page;
  return { status, reason: status === 200 ? 'OK' : status === 404 ? 'Not Found' : 'Method Not Allowed', text: status === 405 ? '' : (r.body ?? ''), headers: { 'Content-Type': 'text/html' }, steps: r.steps };
}
