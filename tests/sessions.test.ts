import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type DB } from '../server/db';
import { encodeProjectDir } from '../server/importer';
const seedTestAgents = (db: any) => { const ins = db.prepare('insert into agents(id,name,folder,color,brief,sort) values(?,?,?,?,?,?)');
  [['main', 'Main', '/Users/me/work'], ['docs', 'Docs', '/Users/me/work/docs'], ['client-a', 'Client A', '/Users/me/work'], ['partner-us', 'Partner US', '/Users/me/work']].forEach(([id, n, f], i) => ins.run(id, n, f, '#888888', '', i)); };
import { listTasks } from '../server/tasks';
import { scanSessions, canTakeOver, liveStatus, warpLaunchYaml } from '../server/sessions';

let db: DB, sessionsDir: string, projectsDir: string;
const alive = new Set<number>();
const isAlive = (pid: number) => alive.has(pid);
const NOW = 1_800_000_000_000;

function registry(pid: number, sessionId: string, cwd: string, extra: Record<string, unknown> = {}) {
  writeFileSync(join(sessionsDir, `${pid}.json`), JSON.stringify({ pid, sessionId, cwd, kind: 'interactive', status: 'idle', ...extra }));
}
function transcript(cwd: string, sessionId: string, title: string, ageMs: number) {
  const d = join(projectsDir, encodeProjectDir(cwd)); mkdirSync(d, { recursive: true });
  const p = join(d, `${sessionId}.jsonl`);
  writeFileSync(p, JSON.stringify({ type: 'ai-title', aiTitle: title }) + '\n');
  utimesSync(p, (NOW - ageMs) / 1000, (NOW - ageMs) / 1000);
}
const opts = () => ({ sessionsDir, projectsDir, isAlive, now: NOW });

beforeEach(() => {
  db = openDb(':memory:'); seedTestAgents(db);
  sessionsDir = mkdtempSync(join(tmpdir(), 'sess-')); projectsDir = mkdtempSync(join(tmpdir(), 'proj-'));
  alive.clear();
});

describe('liveStatus', () => {
  it('maps registry status', () => {
    expect(liveStatus({ status: 'busy' })).toBe('working');
    expect(liveStatus({ status: 'idle' })).toBe('idle');
    expect(liveStatus({ status: 'busy', waitingFor: 'permission' })).toBe('needs_you');
  });
});

describe('scanSessions', () => {
  it('adds a live interactive Warp session as a doing card on the folder agent, titled from ai-title', () => {
    registry(101, 'w-1', '/Users/me/work/docs', { status: 'busy' }); alive.add(101);
    transcript('/Users/me/work/docs', 'w-1', 'Docs sweep', 5000);
    scanSessions(db, opts());
    const t = listTasks(db)[0];
    expect(t).toMatchObject({ title: 'Docs sweep', agent_id: 'docs', col: 'doing' });
    expect(db.prepare('select origin,state,warp_live from threads').get()).toEqual({ origin: 'warp', state: 'working', warp_live: 1 });
  });
  it('ignores dead pids and non-interactive (board/sdk) sessions', () => {
    registry(102, 'w-2', '/Users/me/work');
    registry(103, 'w-3', '/Users/me/work', { kind: 'sdk' }); alive.add(103);
    scanSessions(db, opts());
    expect(listTasks(db)).toHaveLength(0);
  });
  it('keeps a manual agent reassignment across rescans', () => {
    registry(105, 'w-5', '/Users/me/work'); alive.add(105);
    scanSessions(db, opts());
    db.prepare("insert into warp_assign(session_id,agent_id) values('w-5','client-a')").run();
    db.prepare("update tasks set agent_id='client-a'").run();
    scanSessions(db, opts());
    expect(listTasks(db)).toHaveLength(1);
    expect(listTasks(db)[0].agent_id).toBe('client-a');
  });
  it('never adopts a session owned by a board thread', () => {
    db.prepare("insert into tasks(id,title,col,agent_id,created_at,updated_at) values(9,'b','doing','main','t','t')").run();
    db.prepare("insert into threads(task_id,session_id,origin,state,updated_at) values(9,'w-6','board','working','t')").run();
    registry(106, 'w-6', '/Users/me/work', { kind: 'interactive' }); alive.add(106);
    scanSessions(db, opts());
    expect(listTasks(db)).toHaveLength(1);
    expect(db.prepare('select origin from threads').get()).toEqual({ origin: 'board' });
  });
});

describe('canTakeOver', () => {
  it('refuses while a live process owns the session', () => {
    registry(107, 'w-7', '/Users/me/work'); alive.add(107);
    transcript('/Users/me/work', 'w-7', 't', 120_000);
    expect(canTakeOver('w-7', opts())).toEqual({ ok: false, reason: 'still active in Warp' });
  });
  it('refuses when the file was written in the last 60 s', () => {
    transcript('/Users/me/work', 'w-8', 't', 10_000);
    expect(canTakeOver('w-8', opts())).toEqual({ ok: false, reason: 'still active in Warp' });
  });
  it('allows when idle for 2 minutes and no process owns it', () => {
    transcript('/Users/me/work', 'w-9', 't', 120_000);
    expect(canTakeOver('w-9', opts())).toEqual({ ok: true });
  });
});

describe('warpLaunchYaml', () => {
  it('opens the exact folder and session', () => {
    const y = warpLaunchYaml('0b8e6753-dc3b-4832-a966-9384afa5c3c8', '/Users/me/work/docs', 'Docs: sweep');
    expect(y).toContain('cwd: "/Users/me/work/docs"');
    expect(y).toContain('exec: "claude --resume 0b8e6753-dc3b-4832-a966-9384afa5c3c8"');
    expect(y).toContain('name: "agent-board-0b8e6753-dc3b-4832-a966-9384afa5c3c8"');
  });
});

describe('warpLaunchYaml safety', () => {
  it('quotes values and rejects bad ids or control characters', () => {
    const id = '3bf988e5-fe69-4621-85ae-f4724ac0446e';
    expect(warpLaunchYaml(id, '/Users/me/work', 't')).toContain('cwd: "/Users/me/work"');
    expect(() => warpLaunchYaml('x; rm -rf ~', '/a', 't')).toThrow('bad session id');
    expect(() => warpLaunchYaml(id, '/a\n          commands:\n            - exec: rm -rf ~', 't')).toThrow('bad folder');
  });
});

describe('final review fixes (scan)', () => {
  it('I2: a board session reopened in Warp flips to Warp-owned when the board is not running it', () => {
    db.prepare("insert into tasks(id,title,col,agent_id,created_at,updated_at) values(9,'b','doing','main','t','t')").run();
    db.prepare("insert into threads(task_id,session_id,origin,state,updated_at) values(9,'w-6','board','idle','t')").run();
    registry(106, 'w-6', '/Users/me/work'); alive.add(106);
    scanSessions(db, { ...opts(), boardLive: () => false });
    expect(db.prepare('select origin,warp_live from threads').get()).toEqual({ origin: 'warp', warp_live: 1 });
    expect(listTasks(db)).toHaveLength(1);
  });
});

describe('In Warp row (11-29 feedback)', () => {
  it('marks adopted Warp sessions so they stay off the columns', () => {
    registry(201, 'w-20', '/Users/me/work/docs'); alive.add(201);
    scanSessions(db, opts());
    expect(listTasks(db)[0].adopted).toBe(1);
  });
  it('drops an adopted session from the board once it closes', () => {
    registry(202, 'w-21', '/Users/me/work'); alive.add(202);
    scanSessions(db, opts());
    alive.delete(202);
    scanSessions(db, opts());
    expect(listTasks(db)).toHaveLength(0);
    expect(db.prepare('select count(*) n from threads').get()).toEqual({ n: 0 });
  });
  it('keeps a closed Warp card that was a real task (Open in terminal) as "Warp closed"', () => {
    db.prepare("insert into tasks(id,title,col,agent_id,created_at,updated_at) values(9,'real','doing','main','t','t')").run();
    db.prepare("insert into threads(task_id,session_id,origin,state,warp_live,updated_at) values(9,'w-22','warp','idle',1,'t')").run();
    scanSessions(db, opts());
    expect(listTasks(db)).toHaveLength(1);
    expect(db.prepare('select warp_live from threads').get()).toEqual({ warp_live: 0 });
  });
  it('a queued Take over moves the session onto the board when Warp closes it', () => {
    registry(204, 'w-24', '/Users/me/work'); alive.add(204);
    scanSessions(db, opts());
    db.prepare('update threads set takeover_pending=1').run();
    alive.delete(204);
    scanSessions(db, opts());
    expect(listTasks(db)[0]).toMatchObject({ adopted: 0, col: 'doing' });
    expect(db.prepare('select origin,warp_live,takeover_pending from threads').get()).toEqual({ origin: 'board', warp_live: 0, takeover_pending: 0 });
  });
  it('guesses the agent from the title when agents share a folder', () => {
    registry(203, 'w-23', '/Users/me/work'); alive.add(203);
    transcript('/Users/me/work', 'w-23', 'Client A services project', 5000);
    scanSessions(db, opts());
    expect(listTasks(db)[0].agent_id).toBe('client-a');
  });
});

describe('fresh start (11-30)', () => {
  it('never adopts a session on the ignore list', () => {
    db.prepare("insert into warp_ignore(session_id) values('w-30')").run();
    registry(301, 'w-30', '/Users/me/work'); alive.add(301);
    scanSessions(db, opts());
    expect(listTasks(db)).toHaveLength(0);
  });
});

describe('board agents in the session list (11-30)', () => {
  it('never treats a board-started (sdk) session as Warp, even when the board lost track of it', () => {
    db.prepare("insert into tasks(id,title,col,agent_id,created_at,updated_at) values(3,'Visa question','doing','main','t','t')").run();
    db.prepare("insert into threads(task_id,session_id,origin,state,updated_at) values(3,'s-sdk','board','working','t')").run();
    registry(401, 's-sdk', '/Users/me/work', { entrypoint: 'sdk-ts' }); alive.add(401);
    registry(402, 's-sdk-2', '/Users/me/work', { entrypoint: 'sdk-ts' }); alive.add(402);
    scanSessions(db, { ...opts(), boardLive: () => false });
    expect(db.prepare('select origin from threads where task_id=3').get()).toEqual({ origin: 'board' });
    expect(listTasks(db)).toHaveLength(1); // the unknown sdk session isn't adopted either
  });
});
