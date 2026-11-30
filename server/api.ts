import Fastify, { type FastifyInstance } from 'fastify';
import { pickFolder, type PickResult } from './picker';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { canTakeOver, openWarp, pidAlive, liveRegistry } from './sessions';
import { readNote, writeNote, addDecision, type NoteName } from './notes';
import { join } from 'node:path';
import type { DB } from './db';
import { listAgents, createAgent, updateAgent, getAgent, getAgentByName, AgentError, reorderAgents } from './agents';
import { addTask, getTask, listTasks, moveTask, setNeed, type Col } from './tasks';
import { parseTranscript } from './transcript';
import type { Runner, BoardEvent } from './runner';

export const LISTEN = { host: '127.0.0.1', port: Number(process.env.AGENT_BOARD_PORT) || 4545 } as const;

export class Hub {
  clients = new Set<{ send: (s: string) => void }>();
  listeners: ((ev: BoardEvent) => void)[] = [];
  broadcast(ev: BoardEvent) {
    const s = JSON.stringify(ev);
    for (const c of this.clients) try { c.send(s); } catch { this.clients.delete(c); }
    for (const l of this.listeners) l(ev);
  }
}

export function findSessionFile(projectsDir: string, sessionId: string): string | null {
  if (!existsSync(projectsDir)) return null;
  for (const d of readdirSync(projectsDir)) {
    const p = join(projectsDir, d, `${sessionId}.jsonl`);
    if (existsSync(p)) return p;
  }
  return null;
}

type Ctx = { db: DB; runner: Pick<Runner, 'start' | 'send' | 'answer' | 'stop' | 'freshStart' | 'pendingFor' | 'isLive'> & Partial<Pick<Runner, 'applyAgentMode'>>; projectsDir: string; sessionsDir?: string; hqDir?: string; uiToken: string; isAlive?: (pid: number) => boolean; hub?: Hub; webDist?: string; warpDir?: string; pickFolder?: (start: string) => Promise<PickResult> };

const ALLOWED_HOSTS = [`127.0.0.1:${LISTEN.port}`, `localhost:${LISTEN.port}`];
const ALLOWED_ORIGINS = ALLOWED_HOSTS.map((h) => `http://${h}`);

export function buildApp(ctx: Ctx): FastifyInstance {
  const { db, runner } = ctx;
  const hub = ctx.hub ?? new Hub();
  const app = Fastify();
  const scanOpts = () => ({ sessionsDir: ctx.sessionsDir ?? join(homedir(), '.claude/sessions'), projectsDir: ctx.projectsDir, isAlive: ctx.isAlive ?? pidAlive, now: Date.now() });
  const isUi = (req: { headers: Record<string, unknown> }) => req.headers['x-board-token'] === ctx.uiToken;

  app.addHook('onRequest', async (req, reply) => {
    if (!ALLOWED_HOSTS.includes(String(req.headers.host ?? ''))) return reply.code(403).send({ error: 'forbidden host' });
    const origin = req.headers.origin;
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return reply.code(403).send({ error: 'forbidden origin' });
  });
  // Authorization is attached to the matched route (config.uiOnly), never to the raw URL text.
  app.addHook('preHandler', async (req, reply) => {
    for (const k of ['id', 'taskId'] as const) {
      const v = (req.params as any)?.[k];
      if (v !== undefined && !/^\d+$/.test(v)) return reply.code(400).send({ error: `bad ${k}` });
    }
    if ((req.routeOptions.config as any)?.uiOnly && !isUi(req)) return reply.code(403).send({ error: 'board page only' });
  });
  const ui = { config: { uiOnly: true } };
  const threads = () => db.prepare('select * from threads').all();
  const thread = (taskId: number) => db.prepare('select * from threads where task_id=?').get(taskId) as any;
  const pushTask = (id: number) => hub.broadcast({ type: 'task', task: getTask(db, id) });
  const agentId = (ref: string) => (getAgent(db, ref) ?? getAgentByName(db, ref))?.id;

  app.setErrorHandler((err: any, _req, reply) => {
    const code = err instanceof AgentError ? 400 : (err as any).statusCode ?? 500;
    reply.code(code).send({ error: err.message });
  });

  app.get('/api/state', async () => ({ agents: listAgents(db), tasks: listTasks(db), threads: threads() }));

  app.post<{ Body: { title: string; agent?: string; col?: Col; note?: string } }>('/api/tasks', async (req, reply) => {
    const id = agentId(req.body.agent ?? 'main');
    if (!id) return reply.code(400).send({ error: `Unknown agent: ${req.body.agent}` });
    const t = addTask(db, { title: req.body.title, agentId: id, col: req.body.col, note: req.body.note });
    pushTask(t.id);
    return t;
  });

  app.post<{ Params: { id: string }; Body: { col: Col; by: 'user' | 'cli' | 'agent'; result?: string; followUp?: string; note?: string; agent?: string } }>('/api/tasks/:id/move', async (req) => {
    const id = Number(req.params.id);
    if (req.body.note) db.prepare('update tasks set note=? where id=?').run(req.body.note, id);
    const by = isUi(req) ? req.body.by : req.body.by === 'user' ? 'cli' : req.body.by;
    const { task, shouldStart } = moveTask(db, id, req.body.col, { ...req.body, by });
    if (req.body.col === 'done' && thread(id)) db.prepare("update threads set state='done' where task_id=? and origin='board'").run(id);
    hub.broadcast({ type: 'task', task });
    if (shouldStart && thread(id)?.origin !== 'warp') await runner.start(id);
    return getTask(db, id);
  });

  app.patch<{ Params: { id: string }; Body: { title?: string; agent?: string; note?: string } }>('/api/tasks/:id', ui, async (req) => {
    const id = Number(req.params.id);
    if (req.body.title) db.prepare('update tasks set title=? where id=?').run(req.body.title, id);
    if (req.body.note !== undefined) db.prepare('update tasks set note=? where id=?').run(req.body.note, id);
    if (req.body.agent) { const a = agentId(req.body.agent); if (a) db.prepare('update tasks set agent_id=? where id=?').run(a, id); }
    pushTask(id);
    return getTask(db, id);
  });

  /** Never a second writer: Warp-owned cards can't be started, messaged or fresh-started from the board. */
  const inWarp = (id: number, reply: any) => (thread(id)?.origin === 'warp' ? reply.code(409).send({ error: 'still active in Warp' }) : null);
  app.post<{ Params: { id: string } }>('/api/tasks/:id/start', ui, async (req, reply) => {
    const id = Number(req.params.id);
    if (inWarp(id, reply)) return reply;
    if (getTask(db, id).col !== 'doing') hub.broadcast({ type: 'task', task: moveTask(db, id, 'doing', { by: 'user' }).task });
    await runner.start(id);
    return { ok: true };
  });
  app.post<{ Params: { id: string }; Body: { text: string } }>('/api/tasks/:id/send', ui, async (req, reply) => { if (inWarp(Number(req.params.id), reply)) return reply; await runner.send(Number(req.params.id), req.body.text); return { ok: true }; });
  app.post<{ Params: { id: string } }>('/api/tasks/:id/dismiss', ui, async (req, reply) => {
    const id = Number(req.params.id);
    if (getTask(db, id).col !== 'done') return reply.code(400).send({ error: 'only Done cards can be dismissed' });
    db.prepare('update tasks set dismissed=1 where id=?').run(id);
    pushTask(id);
    return { ok: true };
  });
  app.post<{ Body: { agent?: string } }>('/api/done/dismiss', ui, async (req) => {
    const rows = (req.body?.agent
      ? db.prepare("select id from tasks where col='done' and dismissed=0 and agent_id=?").all(req.body.agent)
      : db.prepare("select id from tasks where col='done' and dismissed=0").all()) as { id: number }[];
    for (const r of rows) { db.prepare('update tasks set dismissed=1 where id=?').run(r.id); pushTask(r.id); }
    return { dismissed: rows.length };
  });
  app.post<{ Params: { id: string } }>('/api/tasks/:id/stop', ui, async (req) => { runner.stop(Number(req.params.id)); return { ok: true }; });
  app.post<{ Params: { id: string } }>('/api/tasks/:id/fresh', ui, async (req, reply) => { if (inWarp(Number(req.params.id), reply)) return reply; await runner.freshStart(Number(req.params.id)); return { ok: true }; });
  app.post<{ Params: { id: string; aid: string }; Body: { decision: 'allow' | 'deny' | 'always' } }>('/api/tasks/:id/approval/:aid', ui, async (req) => {
    runner.answer(Number(req.params.id), req.params.aid, req.body.decision);
    return { ok: true };
  });
  app.post<{ Params: { id: string }; Body: { reason: string | null } }>('/api/tasks/:id/need', async (req) => {
    const id = Number(req.params.id);
    const task = setNeed(db, id, req.body.reason || null, 'agent');
    hub.broadcast({ type: 'task', task });
    if (task.need_reason) {
      const name = getAgent(db, task.agent_id)?.name ?? 'Agent';
      hub.broadcast({ type: 'notify', kind: 'need', taskId: id, text: `${name} needs you: ${task.need_reason}` });
    }
    return task;
  });

  app.get<{ Params: { id: string }; Querystring: { before?: string; limit?: string } }>('/api/tasks/:id/chat', async (req) => {
    const id = Number(req.params.id);
    const th = thread(id);
    const approvals = runner.pendingFor(id);
    if (!th?.session_id) return { items: [], total: 0, approvals };
    const file = findSessionFile(ctx.projectsDir, th.session_id);
    if (!file) return { items: [], total: 0, approvals };
    const r = await parseTranscript(file, { limit: Number(req.query.limit ?? 200), before: req.query.before !== undefined ? Number(req.query.before) : undefined });
    return { ...r, approvals };
  });

  app.put<{ Body: { ids: string[] } }>('/api/agents/order', ui, async (req, reply) => {
    if (!Array.isArray(req.body?.ids)) return reply.code(400).send({ error: 'ids required' });
    const agents = reorderAgents(db, req.body.ids.map(String));
    hub.broadcast({ type: 'refresh' });
    return agents;
  });
  app.post<{ Body: { name: string; folder: string; color?: string; brief?: string; permissionMode?: string } }>('/api/agents', ui, async (req) => {
    const a = createAgent(db, req.body);
    hub.broadcast({ type: 'toast', text: `Agent ${a.name} created` });
    return a;
  });
  app.patch<{ Params: { id: string }; Body: { name?: string; folder?: string; color?: string; brief?: string; permission_mode?: any } }>('/api/agents/:agentId', ui, async (req) => {
    const id = (req.params as any).agentId;
    const a = updateAgent(db, id, req.body);
    if (req.body.permission_mode !== undefined) runner.applyAgentMode?.(id);
    hub.broadcast({ type: 'refresh' });
    return a;
  });
  app.post<{ Params: { agentId: string }; Body: { text: string } }>('/api/agents/:agentId/brief', async (req) => {
    const a = getAgent(db, req.params.agentId) ?? getAgentByName(db, req.params.agentId);
    if (!a) throw new AgentError('not found');
    return updateAgent(db, a.id, { brief: a.brief ? `${a.brief}\n${req.body.text}` : req.body.text });
  });
  app.patch<{ Params: { id: string }; Body: { notify_need?: boolean; notify_done?: boolean; sound?: boolean } }>('/api/threads/:id', ui, async (req) => {
    for (const k of ['notify_need', 'notify_done', 'sound'] as const) {
      if (req.body[k] !== undefined) db.prepare(`update threads set ${k}=? where id=?`).run(req.body[k] ? 1 : 0, Number(req.params.id));
    }
    return db.prepare('select * from threads where id=?').get(Number(req.params.id));
  });

  app.post<{ Params: { taskId: string } }>('/api/threads/:taskId/takeover', ui, async (req, reply) => {
    const id = Number(req.params.taskId);
    const th = thread(id);
    if (!th?.session_id) return reply.code(404).send({ error: 'no session' });
    if (liveRegistry(scanOpts()).some((e) => e.sessionId === th.session_id)) {
      // Still open in Warp: queue it; the scan moves it to the board once Warp closes it.
      db.prepare('update threads set takeover_pending=1 where task_id=?').run(id);
      hub.broadcast({ type: 'thread', thread: thread(id) });
      return { pending: true };
    }
    const ok = canTakeOver(th.session_id, scanOpts());
    if (!ok.ok) return reply.code(409).send({ error: ok.reason });
    db.prepare("update threads set origin='board', state='idle', warp_live=0, takeover_pending=0 where task_id=?").run(id);
    db.prepare('update tasks set adopted=0 where id=?').run(id);
    hub.broadcast({ type: 'task', task: getTask(db, id) });
    hub.broadcast({ type: 'thread', thread: thread(id) });
    return thread(id);
  });
  app.post<{ Params: { taskId: string } }>('/api/threads/:taskId/terminal', ui, async (req, reply) => {
    const id = Number(req.params.taskId);
    const th = thread(id);
    if (!th?.session_id) return reply.code(404).send({ error: 'no session yet' });
    if (liveRegistry(scanOpts()).some((e) => e.sessionId === th.session_id)) return reply.code(409).send({ error: 'already open in Warp' });
    runner.stop(id);
    const task = getTask(db, id);
    const agent = getAgent(db, task.agent_id)!;
    db.prepare("update threads set origin='warp', warp_live=1 where task_id=?").run(id);
    hub.broadcast({ type: 'thread', thread: thread(id) });
    const opened = await openWarp(th.session_id, agent.folder, `${agent.name}: ${task.title}`.slice(0, 60), ctx.warpDir ?? join(homedir(), '.warp/launch_configurations'));
    const cmd = `cd ${JSON.stringify(agent.folder)} && claude --resume ${th.session_id}`;
    if (!opened) hub.broadcast({ type: 'toast', text: `Couldn't open Warp. Run: ${cmd}` });
    return { opened, cmd };
  });
  app.patch<{ Params: { sessionId: string }; Body: { agent: string } }>('/api/warp/:sessionId', ui, async (req, reply) => {
    const a = agentId(req.body.agent);
    if (!a) return reply.code(400).send({ error: 'unknown agent' });
    db.prepare('insert into warp_assign(session_id,agent_id) values(?,?) on conflict(session_id) do update set agent_id=excluded.agent_id').run(req.params.sessionId, a);
    const th = db.prepare('select task_id from threads where session_id=?').get(req.params.sessionId) as any;
    if (th) { db.prepare('update tasks set agent_id=? where id=?').run(a, th.task_id); pushTask(th.task_id); }
    return { ok: true };
  });

  const hqDir = ctx.hqDir ?? join(homedir(), '.agent-board/notes');
  const localDate = () => new Date().toLocaleDateString('en-CA');
  app.get<{ Params: { name: string } }>('/api/notes/:name', ui, async (req, reply) => {
    try { return { name: req.params.name, md: readNote(hqDir, req.params.name as NoteName) }; }
    catch (e: any) { return reply.code(400).send({ error: e.message }); }
  });
  app.put<{ Params: { name: string }; Body: { md: string } }>('/api/notes/:name', ui, async (req, reply) => {
    try { writeNote(hqDir, req.params.name as NoteName, req.body.md); return { ok: true }; }
    catch (e: any) { return reply.code(400).send({ error: e.message }); }
  });
  app.post<{ Body: { start?: string } }>('/api/pick-folder', ui, async (req) => (ctx.pickFolder ?? pickFolder)(req.body?.start ?? ''));
  app.post<{ Body: { text: string } }>('/api/decision', async (req) => { addDecision(hqDir, req.body.text, localDate()); return { ok: true }; });

  app.register(websocket);
  app.register(async (f) => {
    f.get('/ws', { websocket: true }, (socket, req) => {
      if ((req.query as any)?.t !== ctx.uiToken) { socket.close(1008, 'token required'); return; }
      const c = { send: (s: string) => socket.send(s) };
      hub.clients.add(c);
      socket.on('close', () => hub.clients.delete(c));
    });
  });
  if (ctx.webDist && existsSync(join(ctx.webDist, 'index.html'))) {
    const dist = ctx.webDist;
    const csp = "default-src 'self'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:${LISTEN.port} ws://localhost:${LISTEN.port}; style-src 'self' 'unsafe-inline'";
    // Speed bump: the token only goes to a real browser page load, not to a script fetching "/".
    app.get('/', async (req, reply) => {
      const doc = req.headers['sec-fetch-dest'] === 'document' && req.headers['sec-fetch-mode'] === 'navigate';
      const raw = readFileSync(join(dist, 'index.html'), 'utf8'); // read per load: a UI rebuild needs no restart
      const page = doc ? raw.replace('</head>', `<meta name="board-token" content="${ctx.uiToken}"></head>`) : raw;
      return reply.type('text/html').header('cache-control', 'no-store').header('content-security-policy', csp).send(page);
    });
    app.register(fastifyStatic, { root: ctx.webDist, index: false });
  }
  (app as any).hub = hub;
  return app;
}
