import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { openDb, firstRun } from './db';
import { loadUiToken } from './token';
import { Runner } from './runner';
import { buildApp, Hub, LISTEN } from './api';
import { seedAgents } from './importer';
import { loadConfig } from './config';
import { ensureNotes } from './notes';
import { DemoRunner, type DemoApproval } from './demo';
import { scanSessions, pidAlive, liveRegistry } from './sessions';
import { routeNotify, sendMac } from './notify';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = loadConfig(process.env, root);
const { projectsDir, sessionsDir } = cfg;
mkdirSync(cfg.dataDir, { recursive: true });
ensureNotes(cfg.notesDir);
const db = openDb(join(cfg.dataDir, 'board.db'));
if (firstRun(db)) { mkdirSync(cfg.workspace, { recursive: true }); seedAgents(db, cfg.workspace); }

const hub = new Hub();
// Demo mode (npm run demo): canned approvals, never calls Claude.
const demoFile = join(cfg.dataDir, 'demo-approvals.json');
const runner = cfg.demo
  ? (new DemoRunner(existsSync(demoFile) ? (JSON.parse(readFileSync(demoFile, 'utf8')) as DemoApproval[]) : [], (taskId, decision) => {
      // Looks like the real thing: the flag clears and the agent carries on working (or stops, if denied).
      db.prepare('update tasks set need_reason=null, need_perm=null, updated_at=? where id=?').run(new Date().toISOString(), taskId);
      db.prepare('update threads set state=? where task_id=?').run(decision === 'deny' ? 'idle' : 'working', taskId);
      hub.broadcast({ type: 'refresh' });
    }) as unknown as Runner)
  : new Runner(db, { query, emit: (ev) => hub.broadcast(ev), claudePath: cfg.claudePath, projectsDir,
    liveElsewhere: (sid) => liveRegistry({ sessionsDir, isAlive: pidAlive }).some((e) => e.sessionId === sid) });
if (!cfg.demo) {
  runner.recoverOnBoot();
  // Service restart/stop: stop agents first so none is left running half-attached.
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { try { runner.stopAll(); } finally { setTimeout(() => process.exit(0), 300); } });
}
const uiToken = loadUiToken();
export const app = buildApp({ db, runner, projectsDir, sessionsDir, hub, uiToken, hqDir: cfg.notesDir, warpDir: cfg.warpDir, webDist: join(root, 'web/dist') });
export const ctx = { db, runner, hub, projectsDir, app };

hub.listeners.push((ev) => {
  if (ev.type !== 'notify') return;
  const th = db.prepare('select * from threads where task_id=?').get(ev.taskId) as any;
  if (!cfg.demo && routeNotify(ev, th, hub.clients.size) === 'mac') sendMac(ev.text, !!th?.sound);
});

const warpSnapshot = () => JSON.stringify(db.prepare("select task_id,state,warp_live,origin from threads where origin='warp' order by id").all());
const scan = () => {
  const before = warpSnapshot();
  const n = (db.prepare('select count(*) n from tasks').get() as any).n;
  try { scanSessions(db, { sessionsDir, projectsDir, isAlive: pidAlive, now: Date.now(), boardLive: (id) => runner.isLive(id) }); } catch (e) { console.error('scan failed', e); }
  if (warpSnapshot() !== before || (db.prepare('select count(*) n from tasks').get() as any).n !== n) hub.broadcast({ type: 'refresh' });
};
scan();
setInterval(scan, 10_000);

app.listen(LISTEN).then(() => console.log(`Agent Board on http://${LISTEN.host}:${LISTEN.port}`));
