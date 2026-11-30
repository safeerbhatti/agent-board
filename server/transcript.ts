import { createReadStream, openSync, readSync, closeSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';

import { summarizeTools, type ChatItem } from '../shared/chat';
export { summarizeTools, type ChatItem };

function toolLine(b: any): string {
  const i = b.input ?? {};
  if (b.name === 'Bash') return `$ ${String(i.command ?? '').split('\n')[0]}`;
  if (i.file_path && ['Read', 'Write', 'Edit', 'NotebookEdit'].includes(b.name)) return `${b.name} ${i.file_path}`;
  return b.name;
}

const cleanUserText = (s: string) => s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();

/** Turns one JSONL line into zero or more "events" the grouper understands. */
const MSG_LINE = /"type":\s*"(user|assistant)"/;
export type Ev = { t: 'you' | 'agent'; text: string } | { t: 'tool'; name: string; line: string };
function eventsOf(line: string): Ev[] {
  if (!MSG_LINE.test(line)) return [];
  let d: any;
  try { d = JSON.parse(line); } catch { return []; }
  return eventsFromObject(d);
}

/** Works on a JSONL line object or a live SDK message: both carry {type, message}. */
export function eventsFromObject(d: any): Ev[] {
  if (!d || typeof d !== 'object') return [];
  if ((d.type !== 'user' && d.type !== 'assistant') || d.isMeta || d.isSidechain) return [];
  const content = d.message?.content;
  const out: Ev[] = [];
  if (d.type === 'user') {
    if (typeof content === 'string') {
      const t = cleanUserText(content);
      if (t && !t.startsWith('<')) out.push({ t: 'you', text: t });
    } else if (Array.isArray(content)) {
      const t = cleanUserText(content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n'));
      if (t && !t.startsWith('<')) out.push({ t: 'you', text: t });
    }
    return out;
  }
  for (const b of Array.isArray(content) ? content : []) {
    if (b.type === 'text' && b.text?.trim()) out.push({ t: 'agent', text: b.text.trim() });
    if (b.type === 'tool_use') out.push({ t: 'tool', name: b.name, line: toolLine(b) });
  }
  return out;
}

export async function parseTranscript(path: string, opts: { limit: number; before?: number }): Promise<{ items: ChatItem[]; total: number }> {
  const { limit, before } = opts;
  const window: { idx: number; item: ChatItem }[] = [];
  let idx = 0;
  let open: { names: string[]; lines: string[] } | null = null;
  const push = (item: ChatItem) => {
    const i = idx++;
    if (before === undefined) { window.push({ idx: i, item }); if (window.length > limit) window.shift(); }
    else if (i >= before - limit && i < before) window.push({ idx: i, item });
  };
  const flush = () => { if (open) { push({ kind: 'tools', summary: summarizeTools(open.names), lines: open.lines }); open = null; } };
  const rl = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    for (const ev of eventsOf(line)) {
      if (ev.t === 'tool') { open ??= { names: [], lines: [] }; open.names.push(ev.name); open.lines.push(ev.line); }
      else { flush(); push({ kind: ev.t, text: ev.text }); }
    }
  }
  flush();
  return { items: window.map((w) => w.item), total: idx };
}

export type SessionMeta = { title?: string; permissionMode?: string; cwd?: string; lastWriteMs: number; pendingToolUse: boolean };

/** Reads only the last 512 KB: titles and modes are re-recorded often, so the tail has them. */
export function sessionMeta(path: string): SessionMeta {
  const st = statSync(path);
  const size = Math.min(st.size, 512 * 1024);
  const buf = Buffer.alloc(size);
  const fd = openSync(path, 'r');
  try { readSync(fd, buf, 0, size, st.size - size); } finally { closeSync(fd); }
  const meta: SessionMeta = { lastWriteMs: st.mtimeMs, pendingToolUse: false };
  for (const line of buf.toString('utf8').split('\n')) {
    let d: any;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.type === 'ai-title') meta.title = d.aiTitle;
    else if (d.type === 'permission-mode') meta.permissionMode = d.permissionMode;
    if (d.cwd) meta.cwd = d.cwd;
    if ((d.type === 'user' || d.type === 'assistant') && !d.isSidechain) {
      const c = d.message?.content;
      meta.pendingToolUse = d.type === 'assistant' && Array.isArray(c) && c.some((b: any) => b.type === 'tool_use');
    }
  }
  return meta;
}
