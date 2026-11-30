import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import type { DB } from './db';
import { listAgents, getAgent } from './agents';
import { addTask } from './tasks';
import { sessionMeta } from './transcript';
import { encodeProjectDir, guessAgent } from './importer';

export type RegistryEntry = { pid: number; sessionId: string; cwd: string; kind?: string; status?: string; waitingFor?: string; name?: string; entrypoint?: string };
export type ScanOpts = { sessionsDir: string; projectsDir: string; isAlive: (pid: number) => boolean; now: number; boardLive?: (taskId: number) => boolean };

export const pidAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e.code === 'EPERM'; } };

/** Live interactive Claude sessions from ~/.claude/sessions/<pid>.json. */
export function liveRegistry(o: Pick<ScanOpts, 'sessionsDir' | 'isAlive'>): RegistryEntry[] {
  if (!existsSync(o.sessionsDir)) return [];
  const out: RegistryEntry[] = [];
  for (const f of readdirSync(o.sessionsDir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const e = JSON.parse(readFileSync(join(o.sessionsDir, f), 'utf8')) as RegistryEntry;
      if (e.sessionId && e.kind === 'interactive' && o.isAlive(e.pid)) out.push(e);
    } catch { /* half-written file: skip this round */ }
  }
  return out;
}

export function liveStatus(e: Pick<RegistryEntry, 'status' | 'waitingFor'>): 'working' | 'needs_you' | 'idle' {
  if (typeof e.waitingFor === 'string' && e.waitingFor) return 'needs_you';
  return e.status === 'busy' ? 'working' : 'idle';
}

function sessionFile(projectsDir: string, cwd: string, sessionId: string) {
  return join(projectsDir, encodeProjectDir(cwd), `${sessionId}.jsonl`);
}

/** Adopts live Warp sessions as view-only cards and keeps their status current. */
export function scanSessions(db: DB, o: ScanOpts): void {
  const agents = listAgents(db);
  const live = liveRegistry(o);
  const liveIds = new Set(live.map((e) => e.sessionId));
  const ts = new Date(o.now).toISOString();
  const ignored = db.prepare('select 1 from warp_ignore where session_id=?');
  for (const e of live) {
    if (e.entrypoint?.startsWith('sdk')) continue; // started by the board (Agent SDK), never a Warp tab
    if (ignored.get(e.sessionId)) continue; // hidden by the user
    const th = db.prepare('select * from threads where session_id=?').get(e.sessionId) as any;
    const state = liveStatus(e);
    if (th?.origin === 'board') {
      // Reopened in Warp while the board isn't running it: Warp owns it now (view-only until Take over).
      if (!o.boardLive || o.boardLive(th.task_id)) continue;
      db.prepare("update threads set origin='warp', state=?, warp_live=1, updated_at=? where id=?").run(state, ts, th.id);
      continue;
    }
    if (th) {
      db.prepare('update threads set state=?, warp_live=1, updated_at=? where id=?').run(state, ts, th.id);
      continue;
    }
    const assigned = (db.prepare('select agent_id from warp_assign where session_id=?').get(e.sessionId) as any)?.agent_id;
    const file = sessionFile(o.projectsDir, e.cwd, e.sessionId);
    const title = (existsSync(file) && sessionMeta(file).title) || e.name || `Session ${e.sessionId.slice(0, 8)}`;
    const sameFolder = agents.filter((a) => a.folder === e.cwd);
    const guessed = sameFolder.length > 1 ? guessAgent(title, sameFolder) : null;
    const agent = (assigned && getAgent(db, assigned)) || (guessed && getAgent(db, guessed)) || sameFolder.find((a) => a.id === 'main') || sameFolder[0]
      || agents.find((a) => a.id === 'main') || agents[0];
    if (!agent) continue;
    const task = addTask(db, { title, agentId: agent.id, col: 'doing' });
    db.prepare('update tasks set adopted=1 where id=?').run(task.id);
    db.prepare("insert into threads(task_id,session_id,origin,state,warp_live,updated_at) values(?,?,'warp',?,1,?)").run(task.id, e.sessionId, state, ts);
  }
  for (const th of db.prepare("select th.*, t.adopted from threads th join tasks t on t.id=th.task_id where th.origin='warp' and (th.warp_live=1 or t.adopted=1)").all() as any[]) {
    if (liveIds.has(th.session_id)) continue;
    if (th.takeover_pending) {
      // The user pressed Take over while it was open: now that Warp let go, it becomes a normal board card.
      db.prepare("update threads set origin='board', state='idle', warp_live=0, takeover_pending=0, updated_at=? where id=?").run(ts, th.id);
      db.prepare('update tasks set adopted=0 where id=?').run(th.task_id);
    } else if (th.adopted) {
      // Found on its own and now closed: drop it so closed tabs don't pile up.
      db.prepare('delete from threads where id=?').run(th.id);
      db.prepare('delete from tasks where id=?').run(th.task_id);
    } else {
      db.prepare("update threads set warp_live=0, state='idle', updated_at=? where id=?").run(ts, th.id);
    }
  }
}

/** A session can be taken over only when no live process owns it and its file has been quiet for 60 s. */
export function canTakeOver(sessionId: string, o: ScanOpts): { ok: boolean; reason?: string } {
  if (liveRegistry(o).some((e) => e.sessionId === sessionId)) return { ok: false, reason: 'still active in Warp' };
  if (existsSync(o.projectsDir)) {
    for (const d of readdirSync(o.projectsDir)) {
      const p = join(o.projectsDir, d, `${sessionId}.jsonl`);
      if (existsSync(p) && o.now - statSync(p).mtimeMs < 60_000) return { ok: false, reason: 'still active in Warp' };
    }
  }
  return { ok: true };
}

export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Every value is JSON-quoted (valid YAML); ids must be UUIDs and folders free of control characters. */
export function warpLaunchYaml(sessionId: string, cwd: string, title: string): string {
  if (!SESSION_ID.test(sessionId)) throw new Error('bad session id');
  if (CONTROL.test(cwd) || !cwd.startsWith('/')) throw new Error('bad folder');
  const q = (s: string) => JSON.stringify(s);
  return `---\nname: ${q(`agent-board-${sessionId}`)}\nwindows:\n  - tabs:\n      - title: ${q(title.replace(CONTROL, ' '))}\n        layout:\n          cwd: ${q(cwd)}\n          commands:\n            - exec: ${q(`claude --resume ${sessionId}`)}\n`;
}

/** Writes a Warp launch config for the session and opens it. Resolves false if Warp could not be opened. */
export function openWarp(sessionId: string, cwd: string, title: string, warpDir: string): Promise<boolean> {
  warpLaunchYaml(sessionId, cwd, title); // validates before touching disk
  mkdirSync(warpDir, { recursive: true });
  const file = `agent-board-${sessionId}.yaml`;
  writeFileSync(join(warpDir, file), warpLaunchYaml(sessionId, cwd, title));
  return new Promise((resolve) => execFile('open', [`warp://launch/${file}`], (err) => resolve(!err)));
}
