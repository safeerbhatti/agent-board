/** Demo mode: canned approvals, a seeded throwaway folder, and nothing ever calls Claude. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDb, firstRun } from './db';
import { encodeProjectDir } from './importer';
import { ensureNotes } from './notes';

export type DemoApproval = { approvalId: string; taskId: number; tool: string; summary: string; detail: string; alwaysRules: string[] };

export class DemoRunner {
  constructor(private approvals: DemoApproval[], private onAnswer?: (taskId: number, decision: string) => void) {}
  pendingFor(taskId: number) { return this.approvals.filter((a) => a.taskId === taskId).map(({ taskId: _t, ...a }) => a); }
  answer(taskId: number, approvalId: string, decision: string): void {
    const before = this.approvals.length;
    this.approvals = this.approvals.filter((a) => !(a.taskId === taskId && a.approvalId === approvalId));
    if (this.approvals.length < before) this.onAnswer?.(taskId, decision);
  }
  async start(_taskId: number, _text?: string): Promise<void> {}
  async send(_taskId: number, _text: string): Promise<void> {}
  async freshStart(_taskId: number): Promise<void> {}
  stop(_taskId: number): void {}
  isLive(_taskId: number) { return false; }
}


type Line = ['you' | 'agent', string] | ['tool', string, string];
export type DemoData = {
  agents: { name: string; color: string; permissionMode?: string }[];
  tasks: { agent: string; title: string; col: 'decide' | 'doing' | 'waiting' | 'done'; ago: number; state?: 'idle' | 'working' | 'needs_you';
    need_reason?: string; need_agent?: string; result?: string; follow_up?: string; chat?: Line[];
    approval?: { tool: string; summary: string; detail: string; always?: string[] } }[];
  notes?: Record<string, string>;
};

const toolInput = (tool: string, arg: string) =>
  tool === 'Bash' ? { command: arg } : tool === 'WebSearch' ? { query: arg } : tool === 'WebFetch' ? { url: arg } : { file_path: arg };

/** Builds a self-contained demo (database, fake Claude session files, notes) in `dir`. Wipes `dir` first. */
export function seedDemo(dir: string, data: DemoData, now = new Date()) {
  rmSync(dir, { recursive: true, force: true });
  const projectsDir = join(dir, 'claude/projects');
  for (const d of ['data', 'claude/sessions', 'claude/projects']) mkdirSync(join(dir, d), { recursive: true });
  ensureNotes(join(dir, 'notes'));
  for (const [n, md] of Object.entries(data.notes ?? {})) writeFileSync(join(dir, 'notes', `${n}.md`), md);
  const db = openDb(join(dir, 'data/board.db'));
  firstRun(db); // mark seeded, so the server doesn't add its own Main agent
  const ids: Record<string, { id: string; folder: string }> = {};
  for (const a of data.agents) {
    // Display-only folders (the demo runner never works in them), so the header reads ~/work/<agent>.
    const slug = a.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const folder = `/Users/demo/work/${slug}`;
    db.prepare('insert into agents(id,name,folder,color,brief,sort,permission_mode) values(?,?,?,?,?,?,?)').run(slug, a.name, folder, a.color, '', Object.keys(ids).length, a.permissionMode ?? 'auto');
    ids[a.name] = { id: slug, folder };
  }
  const at = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  const approvals: DemoApproval[] = [];
  data.tasks.forEach((t) => {
    const ts = at(t.ago);
    const id = Number(db.prepare('insert into tasks(title,col,agent_id,need_reason,need_agent,result,follow_up,created_at,updated_at,done_at) values(?,?,?,?,?,?,?,?,?,?)')
      .run(t.title, t.col, ids[t.agent].id, t.need_reason ?? null, t.need_agent ?? null, t.result ?? null, t.follow_up ?? null, at(t.ago + 30), ts, t.col === 'done' ? ts : null).lastInsertRowid);
    if (!t.chat && !t.state) return;
    const sid = randomUUID();
    db.prepare("insert into threads(task_id,session_id,origin,state,updated_at) values(?,?,'board',?,?)").run(id, sid, t.state ?? (t.col === 'done' ? 'done' : 'idle'), ts);
    const cwd = ids[t.agent].folder;
    const rows = (t.chat ?? []).map((l, i) => {
      const base = { sessionId: sid, cwd, uuid: randomUUID(), timestamp: at(t.ago + (t.chat!.length - i)) };
      if (l[0] === 'you') return { ...base, type: 'user', message: { role: 'user', content: l[1] } };
      if (l[0] === 'agent') return { ...base, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: l[1] }] } };
      return { ...base, type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `tu${i}`, name: l[1], input: toolInput(l[1], l[2] as string) }] } };
    });
    const pdir = join(projectsDir, encodeProjectDir(cwd));
    mkdirSync(pdir, { recursive: true });
    writeFileSync(join(pdir, `${sid}.jsonl`), [{ type: 'ai-title', aiTitle: t.title, sessionId: sid }, ...rows].map((r) => JSON.stringify(r)).join('\n') + '\n');
    if (t.approval) approvals.push({ approvalId: `demo-${approvals.length + 1}`, taskId: id, tool: t.approval.tool, summary: t.approval.summary, detail: t.approval.detail, alwaysRules: t.approval.always ?? [] });
  });
  writeFileSync(join(dir, 'data/demo-approvals.json'), JSON.stringify(approvals, null, 2));
  db.close();
  return { dataDir: join(dir, 'data'), claudeDir: join(dir, 'claude'), projectsDir, notesDir: join(dir, 'notes') };
}
