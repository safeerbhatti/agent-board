import { describe, it, expect, beforeEach } from 'vitest';
import { listAgents } from '../server/agents';
import { mkdtempSync, cpSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type DB } from '../server/db';
import { addTask, getTask } from '../server/tasks';
import { buildApp, LISTEN } from '../server/api';

let db: DB;
let started: number[];
let sent: [number, string][];
const runner: any = {
  start: async (id: number) => { started.push(id); },
  send: async (id: number, t: string) => { sent.push([id, t]); },
  answer: () => {}, stop: () => {}, freshStart: async () => {}, pendingFor: () => [], isLive: () => false,
};
beforeEach(() => {
  started = []; sent = [];
  db = openDb(':memory:');
  db.prepare("insert into agents(id,name,folder,color) values('main','Main',?, '#d97757')").run(mkdtempSync(join(tmpdir(), 'a-')));
});
const TOKEN = 'ui-secret';
const UI = { host: '127.0.0.1:4545', 'x-board-token': TOKEN };
const CLI = { host: '127.0.0.1:4545' };
let projectsDir: string, sessionsDir: string, hqDir: string;
const app = (alive = false) => {
  projectsDir = mkdtempSync(join(tmpdir(), 'p-')); sessionsDir = mkdtempSync(join(tmpdir(), 's-'));
  hqDir = mkdtempSync(join(tmpdir(), 'hq-')); cpSync(join(__dirname, 'fixtures/hq'), hqDir, { recursive: true });
  const a = buildApp({ db, runner, projectsDir, sessionsDir, hqDir, uiToken: TOKEN, isAlive: () => alive });
  const inject = a.inject.bind(a);
  (a as any).inject = (o: any) => inject({ ...o, headers: { ...UI, ...(o.headers ?? {}) } });
  return a;
};

describe('api', () => {
  it('listens on 127.0.0.1:4545 only', () => {
    expect(LISTEN).toEqual({ host: '127.0.0.1', port: 4545 });
  });
  it('a user move into doing starts the runner once', async () => {
    const t = addTask(db, { title: 'x', agentId: 'main' });
    const r = await app().inject({ method: 'POST', url: `/api/tasks/${t.id}/move`, payload: { col: 'doing', by: 'user' } });
    expect(r.statusCode).toBe(200);
    expect(started).toEqual([t.id]);
  });
  it('a cli move into doing does not start it', async () => {
    const t = addTask(db, { title: 'x', agentId: 'main' });
    await app().inject({ method: 'POST', url: `/api/tasks/${t.id}/move`, payload: { col: 'doing', by: 'cli' } });
    expect(started).toEqual([]);
    expect(getTask(db, t.id).col).toBe('doing');
  });
  it('creates a task by agent name and returns state', async () => {
    const a = app();
    const r = await a.inject({ method: 'POST', url: '/api/tasks', payload: { title: 'New', agent: 'main' } });
    expect(r.json()).toMatchObject({ title: 'New', agent_id: 'main', col: 'decide' });
    const s = (await a.inject({ method: 'GET', url: '/api/state' })).json();
    expect(s.tasks).toHaveLength(1);
    expect(s.agents).toHaveLength(1);
  });
  it('need sets an agent reason; brief appends to the agent', async () => {
    const t = addTask(db, { title: 'x', agentId: 'main', col: 'doing' });
    const a = app();
    await a.inject({ method: 'POST', url: `/api/tasks/${t.id}/need`, payload: { reason: 'which list?' } });
    expect(getTask(db, t.id).need_reason).toBe('which list?');
    await a.inject({ method: 'POST', url: '/api/agents/main/brief', payload: { text: 'Acme wants DTC only.' } });
    await a.inject({ method: 'POST', url: '/api/agents/main/brief', payload: { text: 'Second.' } });
    expect((db.prepare("select brief from agents where id='main'").get() as any).brief).toBe('Acme wants DTC only.\nSecond.');
  });
  it('send forwards to the runner', async () => {
    const t = addTask(db, { title: 'x', agentId: 'main' });
    await app().inject({ method: 'POST', url: `/api/tasks/${t.id}/send`, payload: { text: 'hi' } });
    expect(sent).toEqual([[t.id, 'hi']]);
  });
});

describe('security', () => {
  it('rejects a foreign Host header (DNS rebinding)', async () => {
    const r = await app().inject({ method: 'GET', url: '/api/state', headers: { host: 'evil.example:4545' } });
    expect(r.statusCode).toBe(403);
  });
  it('rejects a foreign Origin', async () => {
    const r = await app().inject({ method: 'GET', url: '/api/state', headers: { origin: 'https://evil.example' } });
    expect(r.statusCode).toBe(403);
  });
  it('approvals, send and agent creation need the UI token', async () => {
    const t = addTask(db, { title: 'x', agentId: 'main', col: 'doing' });
    const a = app();
    for (const [url, payload] of [[`/api/tasks/${t.id}/approval/abc`, { decision: 'allow' }], [`/api/tasks/${t.id}/send`, { text: 'hi' }], ['/api/agents', { name: 'Z', folder: '/tmp' }]] as const) {
      const r = await a.inject({ method: 'POST', url, payload, headers: { 'x-board-token': '' } });
      expect(r.statusCode).toBe(403);
    }
    expect(sent).toEqual([]);
  });
  it('without the UI token a move into doing cannot start an agent', async () => {
    const t = addTask(db, { title: 'x', agentId: 'main' });
    await app().inject({ method: 'POST', url: `/api/tasks/${t.id}/move`, payload: { col: 'doing', by: 'user' }, headers: { 'x-board-token': '' } });
    expect(getTask(db, t.id).col).toBe('doing');
    expect(started).toEqual([]);
  });
  it('the CLI routes work without the token', async () => {
    const r = await app().inject({ method: 'POST', url: '/api/tasks', payload: { title: 'from cli' }, headers: { 'x-board-token': '' } });
    expect(r.statusCode).toBe(200);
  });
});

describe('warp routes', () => {
  it('take over while the session is live in Warp queues it (no second writer)', async () => {
    const a = app(true);
    const t = addTask(db, { title: 'w', agentId: 'main', col: 'doing' });
    db.prepare("insert into threads(task_id,session_id,origin,state,warp_live,updated_at) values(?,?,'warp','idle',1,'t')").run(t.id, 'live-1');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(sessionsDir, '1.json'), JSON.stringify({ pid: 1, sessionId: 'live-1', cwd: '/x', kind: 'interactive' }));
    const r = await a.inject({ method: 'POST', url: `/api/threads/${t.id}/takeover` });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ pending: true });
    expect(db.prepare('select origin,takeover_pending from threads where task_id=?').get(t.id)).toEqual({ origin: 'warp', takeover_pending: 1 });
  });
  it('take over switches the thread to the board when nothing owns it', async () => {
    const a = app();
    const t = addTask(db, { title: 'w', agentId: 'main', col: 'doing' });
    db.prepare("insert into threads(task_id,session_id,origin,state,warp_live,updated_at) values(?,?,'warp','idle',0,'t')").run(t.id, 'gone-1');
    const r = await a.inject({ method: 'POST', url: `/api/threads/${t.id}/takeover` });
    expect(r.statusCode).toBe(200);
    expect(db.prepare('select origin from threads where task_id=?').get(t.id)).toEqual({ origin: 'board' });
    expect(db.prepare('select adopted from tasks where id=?').get(t.id)).toEqual({ adopted: 0 });
  });
  it('reassigning a warp session remembers the agent', async () => {
    db.prepare("insert into agents(id,name,folder,color) values('client-a','Client A','/tmp','#4a9eff')").run();
    const t = addTask(db, { title: 'w', agentId: 'main', col: 'doing' });
    db.prepare("insert into threads(task_id,session_id,origin,state,updated_at) values(?,?,'warp','idle','t')").run(t.id, 'w-1');
    await app().inject({ method: 'PATCH', url: '/api/warp/w-1', payload: { agent: 'client-a' } });
    expect(db.prepare("select agent_id from warp_assign where session_id='w-1'").get()).toEqual({ agent_id: 'client-a' });
    expect(getTask(db, t.id).agent_id).toBe('client-a');
  });
});

describe('notes routes', () => {
  it('the CLI can log a decision without the token', async () => {
    const r = await app().inject({ method: 'POST', url: '/api/decision', payload: { text: 'Ship it.' }, headers: { 'x-board-token': '' } });
    expect(r.statusCode).toBe(200);
    expect(readFileSync(join(hqDir, 'Goals.md'), 'utf8')).toMatch(/- \d{4}-\d{2}-\d{2}: Ship it\./);
  });
  it('editing a note needs the token; reading works with it', async () => {
    const a = app();
    expect((await a.inject({ method: 'PUT', url: '/api/notes/Offers', payload: { md: 'x' }, headers: { 'x-board-token': '' } })).statusCode).toBe(403);
    expect((await a.inject({ method: 'PUT', url: '/api/notes/Offers', payload: { md: '# O\n' } })).statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/api/notes/Offers' })).json()).toEqual({ name: 'Offers', md: '# O\n' });
    expect((await a.inject({ method: 'GET', url: '/api/notes/Tasks' })).statusCode).toBe(400);
  });
});

describe('route-level authorization', () => {
  it('a disguised URL that still reaches a board-only route is refused', async () => {
    const t = addTask(db, { title: 'x', agentId: 'main', col: 'doing' });
    const a = app();
    for (const url of [`/api/tasks/${t.id}/sen%64`, `/api/tasks/0${t.id}/send`, `/api/tasks/${t.id}/send?`]) {
      const r = await a.inject({ method: 'POST', url, payload: { text: 'hi' }, headers: { 'x-board-token': '' } });
      expect([403, 404]).toContain(r.statusCode);
    }
    expect(sent).toEqual([]);
  });
  it('rejects non-numeric task ids', async () => {
    const r = await app().inject({ method: 'POST', url: '/api/tasks/1abc/move', payload: { col: 'done', by: 'cli' } });
    expect(r.statusCode).toBe(400);
  });
});

describe('final review fixes (api)', () => {
  it('C1: /start on a Warp card returns 409 and does not start', async () => {
    const t = addTask(db, { title: 'w', agentId: 'main', col: 'waiting' });
    db.prepare("insert into threads(task_id,session_id,origin,state,warp_live,updated_at) values(?,?,'warp','idle',1,'t')").run(t.id, 'w-1');
    const r = await app().inject({ method: 'POST', url: `/api/tasks/${t.id}/start` });
    expect(r.statusCode).toBe(409);
    expect(started).toEqual([]);
  });
  it('I1: Open in terminal refuses a session that is already live in Warp', async () => {
    const a = app(true);
    const t = addTask(db, { title: 'w', agentId: 'main', col: 'doing' });
    db.prepare("insert into threads(task_id,session_id,origin,state,warp_live,updated_at) values(?,?,'warp','idle',1,'t')").run(t.id, '3bf988e5-fe69-4621-85ae-f4724ac0446e');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(sessionsDir, '7.json'), JSON.stringify({ pid: 7, sessionId: '3bf988e5-fe69-4621-85ae-f4724ac0446e', cwd: '/x', kind: 'interactive' }));
    const r = await a.inject({ method: 'POST', url: `/api/threads/${t.id}/terminal` });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('already open in Warp');
  });
  it('I4: the page only carries the UI token for a real browser document load', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const dist = mkdtempSync(join(tmpdir(), 'dist-')); writeFileSync(join(dist, 'index.html'), '<html><head></head><body></body></html>');
    const a = buildApp({ db, runner, projectsDir: mkdtempSync(join(tmpdir(), 'p-')), uiToken: TOKEN, webDist: dist });
    const plain = await a.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4545' } });
    expect(plain.body).not.toContain(TOKEN);
    const doc = await a.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4545', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' } });
    expect(doc.body).toContain(TOKEN);
    expect(doc.headers['content-security-policy']).toContain("default-src 'self'");
  });
  it('minor: editing a card needs the UI token', async () => {
    const t = addTask(db, { title: 'w', agentId: 'main' });
    const r = await app().inject({ method: 'PATCH', url: `/api/tasks/${t.id}`, payload: { title: 'hacked' }, headers: { 'x-board-token': '' } });
    expect(r.statusCode).toBe(403);
  });
});

describe('pick folder route (11-30)', () => {
  it('is board-page only and returns the picked path', async () => {
    const a = buildApp({ db, runner, projectsDir: mkdtempSync(join(tmpdir(), 'p-')), uiToken: TOKEN, pickFolder: async (start: string) => ({ path: `${start}/docs` }) } as any);
    expect((await a.inject({ method: 'POST', url: '/api/pick-folder', payload: { start: '/Users/me/work' }, headers: { host: '127.0.0.1:4545' } })).statusCode).toBe(403);
    const r = await a.inject({ method: 'POST', url: '/api/pick-folder', payload: { start: '/Users/me/work' }, headers: UI });
    expect(r.json()).toEqual({ path: '/Users/me/work/docs' });
  });
});

describe('page reload after a UI rebuild (11-30)', () => {
  it('serves the current index.html without a server restart', async () => {
    const { writeFileSync } = await import('node:fs');
    const dist = mkdtempSync(join(tmpdir(), 'dist-')); writeFileSync(join(dist, 'index.html'), '<html><head></head><body>v1</body></html>');
    const a = buildApp({ db, runner, projectsDir: mkdtempSync(join(tmpdir(), 'p-')), uiToken: TOKEN, webDist: dist });
    writeFileSync(join(dist, 'index.html'), '<html><head></head><body>v2</body></html>');
    const doc = await a.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4545', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' } });
    expect(doc.body).toContain('v2');
    expect(doc.body).toContain(TOKEN);
  });
});

describe('dismiss done cards (11-30)', () => {
  it('dismisses one Done card, refuses cards that are not done, and is board-page only', async () => {
    const a = app();
    const d = addTask(db, { title: 'done one', agentId: 'main', col: 'done' });
    const w = addTask(db, { title: 'working one', agentId: 'main', col: 'doing' });
    expect((await a.inject({ method: 'POST', url: `/api/tasks/${d.id}/dismiss`, headers: { 'x-board-token': '' } })).statusCode).toBe(403);
    expect((await a.inject({ method: 'POST', url: `/api/tasks/${d.id}/dismiss`, headers: UI })).statusCode).toBe(200);
    expect(getTask(db, d.id).dismissed).toBe(1);
    expect((await a.inject({ method: 'POST', url: `/api/tasks/${w.id}/dismiss`, headers: UI })).statusCode).toBe(400);
  });
  it('Clear dismisses every Done card, or only one agent cards', async () => {
    const a = app();
    const m = addTask(db, { title: 'm', agentId: 'main', col: 'done' });
    const k = addTask(db, { title: 'k', agentId: 'kivio', col: 'done' });
    await a.inject({ method: 'POST', url: '/api/done/dismiss', payload: { agent: 'kivio' }, headers: UI });
    expect([getTask(db, m.id).dismissed, getTask(db, k.id).dismissed]).toEqual([0, 1]);
    await a.inject({ method: 'POST', url: '/api/done/dismiss', payload: {}, headers: UI });
    expect(getTask(db, m.id).dismissed).toBe(1);
  });
});

describe('agent order route (11-30)', () => {
  it('PUT /api/agents/order is board-page only and saves the order', async () => {
    const a = app();
    db.prepare("insert or ignore into agents(id,name,folder,color,sort) values('kivio','Kivio','/k','#9b7bf0',9)").run();
    expect((await a.inject({ method: 'PUT', url: '/api/agents/order', payload: { ids: ['kivio', 'main'] }, headers: { 'x-board-token': '' } })).statusCode).toBe(403);
    const r = await a.inject({ method: 'PUT', url: '/api/agents/order', payload: { ids: ['kivio', 'main'] } });
    expect(r.statusCode).toBe(200);
    expect(listAgents(db).slice(0, 2).map((x) => x.id)).toEqual(['kivio', 'main']);
  });
});
