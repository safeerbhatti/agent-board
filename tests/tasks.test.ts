import { describe, it, expect, beforeEach } from 'vitest';
import { openDb, type DB } from '../server/db';
import { addTask, moveTask, setNeed, findTasks, visibleDone, getTask } from '../server/tasks';

let db: DB;
beforeEach(() => {
  db = openDb(':memory:');
  db.prepare("insert into agents(id,name,folder,color) values('main','Main','/tmp','#d97757')").run();
});

describe('moveTask', () => {
  it('starts when the user moves a card into doing', () => {
    const t = addTask(db, { title: 'a', agentId: 'main' });
    expect(moveTask(db, t.id, 'doing', { by: 'user' }).shouldStart).toBe(true);
  });
  it('does not start on a cli or agent move into doing', () => {
    const t = addTask(db, { title: 'a', agentId: 'main' });
    expect(moveTask(db, t.id, 'doing', { by: 'cli' }).shouldStart).toBe(false);
    expect(moveTask(db, t.id, 'doing', { by: 'agent' }).shouldStart).toBe(false);
  });
  it('never starts on decide, waiting or done', () => {
    const t = addTask(db, { title: 'a', agentId: 'main' });
    for (const col of ['decide', 'waiting', 'done'] as const) expect(moveTask(db, t.id, col, { by: 'user' }).shouldStart).toBe(false);
  });
  it('done sets done_at and result and clears the need', () => {
    const t = addTask(db, { title: 'a', agentId: 'main', col: 'doing' });
    setNeed(db, t.id, 'pick one', 'agent');
    const { task } = moveTask(db, t.id, 'done', { by: 'agent', result: 'sent' });
    expect(task.done_at).toBeTruthy();
    expect(task.result).toBe('sent');
    expect(task.need_reason).toBeNull();
  });
  it('waiting stores an optional follow-up', () => {
    const t = addTask(db, { title: 'a', agentId: 'main' });
    expect(moveTask(db, t.id, 'waiting', { by: 'agent' }).task.follow_up).toBeNull();
    expect(moveTask(db, t.id, 'waiting', { by: 'agent', followUp: '2026-12-02' }).task.follow_up).toBe('2026-12-02');
  });
});

describe('setNeed', () => {
  it('permission reason wins over agent reason', () => {
    const t = addTask(db, { title: 'a', agentId: 'main' });
    setNeed(db, t.id, 'reveal costs credits', 'permission');
    setNeed(db, t.id, 'which list?', 'agent');
    expect(getTask(db, t.id).need_reason).toBe('reveal costs credits');
  });
  it('clearing the permission falls back to the agent reason', () => {
    const t = addTask(db, { title: 'a', agentId: 'main' });
    setNeed(db, t.id, 'which list?', 'agent');
    setNeed(db, t.id, 'reveal costs credits', 'permission');
    setNeed(db, t.id, null, 'permission');
    expect(getTask(db, t.id).need_reason).toBe('which list?');
  });
});

describe('findTasks and visibleDone', () => {
  it('matches by id or title substring, case-insensitive', () => {
    const t = addTask(db, { title: 'Acme Co 100-lead test batch', agentId: 'main' });
    expect(findTasks(db, 'acme').map((x) => x.id)).toEqual([t.id]);
    expect(findTasks(db, String(t.id)).map((x) => x.id)).toEqual([t.id]);
  });
  it('hides done cards older than 14 days', () => {
    const now = new Date('2026-11-29T12:00:00Z');
    const day = 86400000;
    const tasks = [
      { id: 1, col: 'done', done_at: new Date(now.getTime() - 15 * day).toISOString() },
      { id: 2, col: 'done', done_at: new Date(now.getTime() - 13 * day).toISOString() },
      { id: 3, col: 'doing', done_at: null },
    ] as any[];
    expect(visibleDone(tasks, now).map((t) => t.id)).toEqual([2, 3]);
  });
});

describe('dismiss (11-30)', () => {
  it('a dismissed card comes back if it leaves Done', () => {
    const db = openDb(':memory:');
    const t = addTask(db, { title: 'x', agentId: 'main', col: 'done' });
    db.prepare('update tasks set dismissed=1 where id=?').run(t.id);
    moveTask(db, t.id, 'doing', { by: 'user' });
    expect(getTask(db, t.id).dismissed).toBe(0);
  });
});
