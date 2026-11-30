import Database from 'better-sqlite3';
export type DB = Database.Database;

const SCHEMA = `
create table if not exists agents(
  id text primary key, name text unique not null, folder text not null, color text not null,
  brief text not null default '', sort int not null default 0);
create table if not exists tasks(
  id integer primary key, title text not null,
  col text not null check(col in ('decide','doing','waiting','done')),
  agent_id text not null, note text, follow_up text, result text,
  need_reason text, need_perm text, need_agent text, error text,
  created_at text not null, updated_at text not null, done_at text);
create table if not exists threads(
  id integer primary key, task_id int unique not null, session_id text,
  origin text not null check(origin in ('board','warp')),
  state text not null check(state in ('idle','working','needs_you','done','in_warp')),
  notify_need int not null default 1, notify_done int not null default 1, sound int not null default 0, warp_live int not null default 0,
  updated_at text not null);
create table if not exists warp_assign(session_id text primary key, agent_id text not null);
create table if not exists warp_ignore(session_id text primary key);
create table if not exists meta(key text primary key, value text);
`;

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

const hasCol = (db: DB, table: string, col: string) => (db.prepare(`pragma table_info(${table})`).all() as any[]).some((c) => c.name === col);

/** 11-29: Warp sessions the board found on its own are "adopted" and live in the In Warp row, not the columns. */
function migrate(db: DB) {
  if (!hasCol(db, 'tasks', 'adopted')) {
    db.exec('alter table tasks add column adopted int not null default 0');
    db.exec("update tasks set adopted=1 where id in (select task_id from threads where origin='warp')");
  }
  // 11-30: seeding happens once per board; an emptied board stays empty across restarts.
  if ((db.prepare('select count(*) n from agents').get() as any).n > 0) db.prepare("insert or ignore into meta(key,value) values('seeded','1')").run();
  if (!hasCol(db, 'agents', 'permission_mode')) db.exec("alter table agents add column permission_mode text not null default 'default'"); // 11-30: Ask me / Auto / Full access
  if (!hasCol(db, 'tasks', 'dismissed')) db.exec('alter table tasks add column dismissed int not null default 0'); // Done cards the user cleared
  if (!hasCol(db, 'threads', 'takeover_pending')) db.exec('alter table threads add column takeover_pending int not null default 0');
}

/** True only the first time a board is ever opened (then seed agents and import Tasks.md). */
export function firstRun(db: DB): boolean {
  return db.prepare("insert or ignore into meta(key,value) values('seeded','1')").run().changes === 1;
}
