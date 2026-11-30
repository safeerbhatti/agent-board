import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { query as sdkQuery, SDKUserMessage, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import type { DB } from './db';
import { getTask, moveTask, setNeed, type Task } from './tasks';
import { getAgent, type Agent } from './agents';
import { eventsFromObject, sessionMeta } from './transcript';
import { encodeProjectDir } from './importer';
import type { ChatItem } from '../shared/chat';

export type ThreadRow = {
  takeover_pending?: number;
  id: number; task_id: number; session_id: string | null; origin: 'board' | 'warp';
  state: 'idle' | 'working' | 'needs_you' | 'done' | 'in_warp'; notify_need: number; notify_done: number; sound: number; warp_live: number; updated_at: string;
};
export type BoardEvent =
  | { type: 'task'; task: Task }
  | { type: 'thread'; thread: ThreadRow }
  | { type: 'chat'; taskId: number; item: ChatItem }
  | { type: 'approval'; taskId: number; approvalId: string; tool: string; summary: string; detail: string; alwaysRules: string[] }
  | { type: 'approval-done'; taskId: number; approvalId: string }
  | { type: 'notify'; kind: 'need' | 'done'; taskId: number; text: string }
  | { type: 'toast'; text: string }
  | { type: 'refresh' };

type Deps = { query: typeof sdkQuery; emit: (ev: BoardEvent) => void; claudePath: string; projectsDir: string; idleMs?: number; liveElsewhere?: (sessionId: string) => boolean; mcpPollMs?: number; mcpWaitMs?: number };

/** Refusal when another process (Warp) owns the session: never two writers on one session. */
export class InWarpError extends Error { statusCode = 409; constructor() { super('still active in Warp'); } }

const BOARD_INSTRUCTIONS = `
## Agent Board
You are working on one card of the user's Agent Board. Report through the \`board\` command (no id needed, BOARD_TASK_ID is set):
- \`board done "<one-line result>"\` when the task is finished.
- \`board wait <YYYY-MM-DD> "<reason>"\` when it is blocked on a person.
- \`board need "<reason>"\` whenever you stop to ask the user a question or need a decision.
- When finishing, add 1-2 lines of lasting learnings for your agent with \`board brief "<text>"\`.`;

/** Async-iterable inbox feeding user messages into a streaming-input query. */
class Inbox implements AsyncIterable<SDKUserMessage> {
  private queue: SDKUserMessage[] = [];
  private wake?: () => void;
  private ended = false;
  /** Nothing is delivered until this settles (used to wait for MCP servers). */
  gate?: Promise<void>;
  push(text: string, sessionId: string) {
    this.queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: sessionId });
    this.wake?.();
  }
  end() { this.ended = true; this.wake?.(); }
  async *[Symbol.asyncIterator]() {
    if (this.gate) await this.gate;
    while (true) {
      if (this.queue.length) { yield this.queue.shift()!; continue; }
      if (this.ended) return;
      await new Promise<void>((r) => (this.wake = r));
      this.wake = undefined;
    }
  }
}

/** True for a claude.ai connector (Gmail, Drive, ...) as Claude Code names it. */
const isConnector = (name: string) => name.startsWith('claude.ai ');

/**
 * Resolves once the session's MCP servers (plugins, your config, claude.ai connectors) have stopped connecting:
 * two quiet status checks in a row, or maxMs at most. With expectConnectors it also waits for the claude.ai
 * connector list, which arrives after the local servers. Without this the first message goes out before any
 * server connects and the agent can't see Gmail, Drive and the rest on that turn (11-30).
 * Returns whether connectors were seen and whether it gave up at the time limit; null if status is unavailable.
 */
export async function mcpSettled(q: unknown, o: { pollMs?: number; maxMs?: number; expectConnectors?: boolean } = {}): Promise<{ connectors: boolean; timedOut: boolean } | null> {
  const status = (q as { mcpServerStatus?: () => Promise<{ name: string; status: string }[]> }).mcpServerStatus;
  if (typeof status !== 'function') return null;
  const pollMs = o.pollMs ?? 300, end = Date.now() + (o.maxMs ?? 15000);
  let quiet = 0, connectors = false;
  while (Date.now() < end) {
    let list: { name: string; status: string }[];
    try { list = await status.call(q); } catch { return null; }
    connectors ||= list.some((s) => isConnector(s.name));
    const ready = !list.some((s) => s.status === 'pending') && (connectors || !o.expectConnectors);
    quiet = ready ? quiet + 1 : 0;
    if (quiet >= 2) return { connectors, timedOut: false };
    await new Promise((r) => setTimeout(r, Math.min(pollMs, Math.max(0, end - Date.now()))));
  }
  return { connectors, timedOut: true };
}

type Live = { q: ReturnType<typeof sdkQuery>; inbox: Inbox; sessionId: string; idleTimer?: NodeJS.Timeout };
type Pending = { taskId: number; resolve: (r: PermissionResult) => void; input: Record<string, unknown>; suggestions?: PermissionUpdate[]; tool: string; summary: string };

/** One-line summary that never hides that something was cut. */
function toolSummary(tool: string, input: Record<string, unknown>): string {
  if (tool === 'Bash' && typeof input.command === 'string') {
    const lines = input.command.split('\n');
    const more = lines.length - 1;
    return more ? `${lines[0]} … (+${more} more line${more === 1 ? '' : 's'})` : lines[0];
  }
  if (typeof input.file_path === 'string') return `${tool} ${input.file_path}`;
  const json = JSON.stringify(input);
  if (!json || json === '{}') return tool;
  return `${tool} ${json.length > 140 ? json.slice(0, 140) + ' … (cut)' : json}`;
}

/** Full input shown in the approval box. */
function toolDetail(tool: string, input: Record<string, unknown>): string {
  if (tool === 'Bash' && typeof input.command === 'string') return input.command;
  return JSON.stringify(input, null, 2);
}

/** "Always allow" may only save exact allow rules (a tool plus specific content), keeping the SDK's own destination. */
export function safeAlwaysRules(suggestions: PermissionUpdate[] | undefined): PermissionUpdate[] {
  return (suggestions ?? []).filter((s: any) =>
    s.type === 'addRules' && s.behavior === 'allow' && Array.isArray(s.rules) && s.rules.length > 0 &&
    s.rules.every((r: any) => typeof r.ruleContent === 'string' && r.ruleContent.trim() !== '' && !/^\*+$/.test(r.ruleContent.trim())));
}
const ruleLabel = (s: any) => s.rules.map((r: any) => `${r.toolName}(${r.ruleContent})`);

export class Runner {
  private live = new Map<number, Live>();
  private pending = new Map<string, Pending>();
  constructor(private db: DB, private deps: Deps) {}

  private thread(taskId: number): ThreadRow | undefined {
    return this.db.prepare('select * from threads where task_id=?').get(taskId) as ThreadRow | undefined;
  }
  private setThread(taskId: number, patch: Partial<Pick<ThreadRow, 'session_id' | 'state'>>) {
    const ts = new Date().toISOString();
    if (!this.thread(taskId)) this.db.prepare("insert into threads(task_id,origin,state,updated_at) values(?,'board','idle',?)").run(taskId, ts);
    for (const [k, v] of Object.entries(patch)) this.db.prepare(`update threads set ${k}=?, updated_at=? where task_id=?`).run(v, ts, taskId);
    this.deps.emit({ type: 'thread', thread: this.thread(taskId)! });
  }
  private emitTask(taskId: number) { this.deps.emit({ type: 'task', task: getTask(this.db, taskId) }); }

  isLive(taskId: number) { return this.live.has(taskId); }

  /** Starts (or resumes) the task's thread. `firstText` replaces the default kickoff message. */
  private assertOwned(taskId: number, checkResume: boolean) {
    const th = this.thread(taskId);
    if (th?.origin === 'warp') throw new InWarpError();
    if (checkResume && th?.session_id && this.deps.liveElsewhere?.(th.session_id)) throw new InWarpError();
  }

  async start(taskId: number, firstText?: string, opts: { fresh?: boolean } = {}): Promise<void> {
    if (!this.live.has(taskId)) this.assertOwned(taskId, !opts.fresh);
    if (this.live.has(taskId)) { if (firstText) this.live.get(taskId)!.inbox.push(firstText, this.live.get(taskId)!.sessionId); return; }
    const task = getTask(this.db, taskId);
    const agent = getAgent(this.db, task.agent_id) as Agent;
    if (!agent || !existsSync(agent.folder)) {
      this.db.prepare('update tasks set error=? where id=?').run(`Folder not found: ${agent?.folder ?? task.agent_id}`, taskId);
      this.emitTask(taskId);
      return;
    }
    if (task.error) { this.db.prepare('update tasks set error=null where id=?').run(taskId); }
    const existing = opts.fresh ? null : this.thread(taskId)?.session_id ?? null;
    const env = { ...process.env, BOARD_TASK_ID: String(taskId) } as Record<string, string>;
    delete env.ANTHROPIC_API_KEY;
    let permissionMode: string | undefined;
    if (existing) {
      const file = join(this.deps.projectsDir, encodeProjectDir(agent.folder), `${existing}.jsonl`);
      if (existsSync(file)) permissionMode = sessionMeta(file).permissionMode;
    }
    const inbox = new Inbox();
    const options: Record<string, unknown> = {
      cwd: agent.folder,
      pathToClaudeCodeExecutable: this.deps.claudePath,
      settingSources: ['user', 'project', 'local'],
      extraArgs: { chrome: null }, // Claude in Chrome, as in Warp (11-30)
      systemPrompt: { type: 'preset', preset: 'claude_code', append: `${agent.brief ? `## Your agent brief (${agent.name})\n${agent.brief}\n` : ''}${BOARD_INSTRUCTIONS}` },
      env,
      canUseTool: (tool: string, input: Record<string, unknown>, o: { signal: AbortSignal; suggestions?: PermissionUpdate[] }) => this.ask(taskId, tool, input, o),
    };
    if (existing) options.resume = existing;
    // The agent's setting wins (Ask me / Auto / Full access); otherwise keep what the session last used.
    if (agent.permission_mode) permissionMode = agent.permission_mode;
    if (permissionMode) options.permissionMode = permissionMode;
    // Lets the user switch a running chat to Full access from the board (the mode itself stays what they picked).
    // Full access keeps Claude in Chrome (a deliberate choice; see the README's Security section).
    options.allowDangerouslySkipPermissions = true;
    // The gate exists before the SDK reads the inbox (it starts reading at once); opened once servers are ready.
    let openGate!: () => void;
    inbox.gate = new Promise<void>((r) => (openGate = r));
    const q = this.deps.query({ prompt: inbox, options: options as any });
    void this.serversReady(q).catch(() => {}).finally(openGate);
    const live: Live = { q, inbox, sessionId: existing ?? '' };
    this.live.set(taskId, live);
    this.setThread(taskId, { state: 'working', ...(opts.fresh ? { session_id: null } : {}) });
    inbox.push(firstText ?? this.kickoff(task, !!existing), live.sessionId);
    void this.pump(taskId, live);
  }

  /** Waits for MCP servers before the first message, remembering whether this machine has claude.ai connectors. */
  private async serversReady(q: unknown): Promise<void> {
    const get = (k: string) => (this.db.prepare('select value from meta where key=?').get(k) as { value: string } | undefined)?.value;
    const set = (k: string, v: string) => this.db.prepare('insert into meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value').run(k, v);
    const checked = Date.parse(get('connectors_checked') ?? '');
    // 'none' is trusted for a day, then checked again in case connectors were added on claude.ai.
    const knownNone = get('has_connectors') === '0' && Date.now() - checked < 24 * 3600e3;
    const r = await mcpSettled(q, { pollMs: this.deps.mcpPollMs, maxMs: this.deps.mcpWaitMs, expectConnectors: !knownNone });
    if (!r) return;
    if (r.connectors) set('has_connectors', '1');
    else if (r.timedOut && !knownNone) { set('has_connectors', '0'); set('connectors_checked', new Date().toISOString()); }
  }

  private kickoff(task: Task, resumed: boolean): string {
    if (resumed) return `This card is back in Working: "${task.title}". Continue where you left off.`;
    return `Task: ${task.title}${task.note ? `\nNote: ${task.note}` : ''}${task.follow_up ? `\nFollow-up date: ${task.follow_up}` : ''}`;
  }

  private async pump(taskId: number, live: Live) {
    try {
      for await (const m of live.q as AsyncIterable<any>) {
        if (this.live.get(taskId) !== live) continue; // stopped or replaced: late output must not touch the new thread
        if (m.type === 'system' && m.subtype === 'init' && m.session_id) {
          live.sessionId = m.session_id;
          this.setThread(taskId, { session_id: m.session_id });
        } else if (m.type === 'assistant') {
          for (const ev of eventsFromObject(m)) {
            const item: ChatItem = ev.t === 'tool' ? { kind: 'tools', summary: '', lines: [ev.line] } : { kind: ev.t, text: ev.text };
            this.deps.emit({ type: 'chat', taskId, item });
          }
        } else if (m.type === 'result') {
          const t = getTask(this.db, taskId);
          this.setThread(taskId, { state: t.col === 'done' ? 'done' : 'idle' });
          this.deps.emit({ type: 'notify', kind: 'done', taskId, text: `${getAgent(this.db, t.agent_id)?.name ?? 'Agent'} finished: ${t.title}` });
          this.armIdle(taskId, live);
        }
      }
    } catch (e) {
      this.deps.emit({ type: 'toast', text: `Agent stopped with an error: ${(e as Error).message}` });
    } finally {
      if (this.live.get(taskId) === live) {
        this.live.delete(taskId);
        const th = this.thread(taskId);
        if (th && (th.state === 'working' || th.state === 'needs_you')) this.setThread(taskId, { state: 'idle' });
      }
    }
  }

  private armIdle(taskId: number, live: Live) {
    clearTimeout(live.idleTimer);
    live.idleTimer = setTimeout(() => { if (this.live.get(taskId) === live) { this.live.delete(taskId); live.inbox.end(); } }, this.deps.idleMs ?? 10 * 60_000);
    live.idleTimer.unref?.();
  }

  private ask(taskId: number, tool: string, input: Record<string, unknown>, o: { signal: AbortSignal; suggestions?: PermissionUpdate[] }): Promise<PermissionResult> {
    const approvalId = randomUUID();
    const summary = toolSummary(tool, input);
    return new Promise<PermissionResult>((resolve) => {
      this.pending.set(approvalId, { taskId, resolve, input, suggestions: o.suggestions, tool, summary });
      o.signal?.addEventListener('abort', () => this.clearApproval(approvalId, { behavior: 'deny', message: 'aborted' }));
      setNeed(this.db, taskId, `wants to run: ${summary}`, 'permission');
      this.setThread(taskId, { state: 'needs_you' });
      this.emitTask(taskId);
      const t = getTask(this.db, taskId);
      this.deps.emit({ type: 'approval', taskId, approvalId, tool, summary, detail: toolDetail(tool, input), alwaysRules: safeAlwaysRules(o.suggestions).flatMap(ruleLabel) });
      this.deps.emit({ type: 'notify', kind: 'need', taskId, text: `${getAgent(this.db, t.agent_id)?.name ?? 'Agent'} needs you: ${summary}` });
    });
  }

  private clearApproval(approvalId: string, result: PermissionResult) {
    const p = this.pending.get(approvalId);
    if (!p) return;
    this.pending.delete(approvalId);
    if (![...this.pending.values()].some((x) => x.taskId === p.taskId)) {
      setNeed(this.db, p.taskId, null, 'permission');
      if (this.live.has(p.taskId)) this.setThread(p.taskId, { state: 'working' });
      this.emitTask(p.taskId);
    }
    this.deps.emit({ type: 'approval-done', taskId: p.taskId, approvalId });
    p.resolve(result);
  }

  pendingFor(taskId: number) {
    return [...this.pending.entries()].filter(([, p]) => p.taskId === taskId).map(([approvalId, p]) => ({
      approvalId, tool: p.tool, summary: p.summary, detail: toolDetail(p.tool, p.input), alwaysRules: safeAlwaysRules(p.suggestions).flatMap(ruleLabel),
    }));
  }

  answer(taskId: number, approvalId: string, decision: 'allow' | 'deny' | 'always'): void {
    const p = this.pending.get(approvalId);
    if (!p || p.taskId !== taskId) return;
    if (decision === 'deny') return this.clearApproval(approvalId, { behavior: 'deny', message: 'The user denied this on the Agent Board.' });
    this.clearApproval(approvalId, {
      behavior: 'allow', updatedInput: p.input,
      ...(decision === 'always' && safeAlwaysRules(p.suggestions).length ? { updatedPermissions: safeAlwaysRules(p.suggestions) } : {}),
    });
  }

  /** A chat message: counts as pressing ▶ (moves the card to Doing) and runs the thread. */
  async send(taskId: number, text: string): Promise<void> {
    if (!this.live.has(taskId)) this.assertOwned(taskId, true);
    // The user replied: the agent's question (board need) is answered.
    if (getTask(this.db, taskId).need_agent) { setNeed(this.db, taskId, null, 'agent'); this.emitTask(taskId); }
    if (getTask(this.db, taskId).col !== 'doing') { moveTask(this.db, taskId, 'doing', { by: 'user' }); this.emitTask(taskId); }
    const live = this.live.get(taskId);
    if (live) { clearTimeout(live.idleTimer); this.setThread(taskId, { state: 'working' }); live.inbox.push(text, live.sessionId); return; }
    await this.start(taskId, text);
  }

  stop(taskId: number): void {
    for (const [id, p] of this.pending) if (p.taskId === taskId) this.clearApproval(id, { behavior: 'deny', message: 'Stopped on the Agent Board.', interrupt: true });
    const live = this.live.get(taskId);
    if (live) { this.live.delete(taskId); clearTimeout(live.idleTimer); live.inbox.end(); void live.q.interrupt?.().catch(() => {}); }
    if (this.thread(taskId)) this.setThread(taskId, { state: 'idle' });
  }

  /** The agent's permission setting changed: apply it to its running chats now (new chats read it on start). */
  applyAgentMode(agentId: string): void {
    const mode = getAgent(this.db, agentId)?.permission_mode;
    if (!mode) return;
    for (const [taskId, live] of [...this.live]) {
      if (getTask(this.db, taskId).agent_id !== agentId) continue;
      void (live.q as any).setPermissionMode?.(mode)?.catch?.(() => {});
    }
  }

  /** Board shutting down: stop every agent so none keeps running unattended. */
  stopAll(): void { for (const id of [...this.live.keys()]) this.stop(id); }

  async freshStart(taskId: number): Promise<void> {
    this.assertOwned(taskId, false);
    this.stop(taskId);
    await this.start(taskId, undefined, { fresh: true });
  }

  recoverOnBoot(): void {
    this.db.prepare("update threads set state='idle' where state in ('working','needs_you')").run();
    this.db.prepare('update tasks set need_perm=null, need_reason=need_agent where need_perm is not null').run();
  }
}
