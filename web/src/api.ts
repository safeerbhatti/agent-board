import type { BoardEvent } from './types';

const token = () => document.querySelector<HTMLMetaElement>('meta[name="board-token"]')?.content ?? '';

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: { 'x-board-token': token(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 403 && j.error === 'board page only') {
    // Stale page (board restarted with a new key): reload once to pick up the current one.
    if (!sessionStorage.getItem('board-reloaded')) { sessionStorage.setItem('board-reloaded', '1'); location.reload(); }
    throw new Error('The board was restarted. Reloading the page…');
  }
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  sessionStorage.removeItem('board-reloaded');
  return j as T;
}

/** Live events; reconnects every 2 s if the server restarts. */
export function connect(onEvent: (ev: BoardEvent) => void, onOpen: () => void): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  const open = () => {
    ws = new WebSocket(`ws://${location.host}/ws?t=${encodeURIComponent(token())}`);
    ws.onopen = onOpen;
    ws.onmessage = (m) => onEvent(JSON.parse(m.data));
    ws.onclose = () => { if (!stopped) setTimeout(open, 2000); };
  };
  open();
  return () => { stopped = true; ws?.close(); };
}
