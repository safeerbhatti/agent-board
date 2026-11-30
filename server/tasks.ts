import type { DB } from './db';

export type Col = 'decide' | 'doing' | 'waiting' | 'done';
export type Task = {
  id: number; title: string; col: Col; agent_id: string; note: string | null; follow_up: string | null; result: string | null;
  need_reason: string | null; need_perm: string | null; need_agent: string | null; error: string | null;
  created_at: string; updated_at: string; done_at: string | null;
  /** 1 = a Warp session the board found on its own (shown in the In Warp row, not the columns). */
  adopted: number;
  /** 1 = a Done card the user dismissed: off the board, still searchable; un-dismissed if it leaves Done. */
  dismissed: number;
};
export type MoveBy = 'user' | 'cli' | 'agent';

const now = () => new Date().toISOString();

export function getTask(db: DB, id: number): Task {
  const t = db.prepare('select * from tasks where id = ?').get(id) as Task | undefined;
  if (!t) throw new Error(`task ${id} not found`);
  return t;
}
export function listTasks(db: DB): Task[] {
  return db.prepare('select * from tasks order by updated_at desc').all() as Task[];
}

export function addTask(db: DB, input: { title: string; agentId: string; col?: Col; note?: string; followUp?: string; doneAt?: string }): Task {
  const ts = now();
  const r = db.prepare('insert into tasks(title,col,agent_id,note,follow_up,created_at,updated_at,done_at) values(?,?,?,?,?,?,?,?)')
    .run(input.title, input.col ?? 'decide', input.agentId, input.note ?? null, input.followUp ?? null, ts, ts, input.doneAt ?? null);
  return getTask(db, Number(r.lastInsertRowid));
}

export function moveTask(db: DB, id: number, col: Col, opts: { by: MoveBy; result?: string; followUp?: string }): { task: Task; shouldStart: boolean } {
  getTask(db, id); // throws if missing
  const ts = now();
  if (col === 'done') {
    db.prepare('update tasks set col=?, result=coalesce(?, result), done_at=?, need_reason=null, need_perm=null, need_agent=null, updated_at=? where id=?')
      .run(col, opts.result ?? null, ts, ts, id);
  } else if (col === 'waiting') {
    db.prepare('update tasks set col=?, follow_up=coalesce(?, follow_up), dismissed=0, updated_at=? where id=?').run(col, opts.followUp ?? null, ts, id);
  } else {
    db.prepare('update tasks set col=?, dismissed=0, updated_at=? where id=?').run(col, ts, id);
  }
  return { task: getTask(db, id), shouldStart: col === 'doing' && opts.by === 'user' };
}

export function setNeed(db: DB, id: number, reason: string | null, source: 'permission' | 'agent'): Task {
  const field = source === 'permission' ? 'need_perm' : 'need_agent';
  db.prepare(`update tasks set ${field}=?, updated_at=? where id=?`).run(reason, now(), id);
  db.prepare('update tasks set need_reason=coalesce(need_perm, need_agent) where id=?').run(id);
  return getTask(db, id);
}

export function findTasks(db: DB, query: string): Task[] {
  if (/^\d+$/.test(query.trim())) {
    const t = db.prepare('select * from tasks where id = ?').get(Number(query)) as Task | undefined;
    if (t) return [t];
  }
  return db.prepare("select * from tasks where lower(title) like '%' || lower(?) || '%' order by id").all(query.trim()) as Task[];
}

const FOURTEEN_DAYS = 14 * 86400000;
export function visibleDone<T extends { col: string; done_at: string | null }>(tasks: T[], at: Date): T[] {
  return tasks.filter((t) => t.col !== 'done' || !t.done_at || at.getTime() - new Date(t.done_at).getTime() <= FOURTEEN_DAYS);
}
