import { describe, it, expect } from 'vitest';
import { openDb, firstRun } from '../server/db';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('openDb', () => {
  it('creates the four tables', () => {
    const db = openDb(':memory:');
    const names = db.prepare("select name from sqlite_master where type='table' order by name").all().map((r: any) => r.name);
    expect(names).toEqual(expect.arrayContaining(['agents', 'tasks', 'threads', 'warp_assign']));
  });
  it('rejects an unknown column value', () => {
    const db = openDb(':memory:');
    expect(() => db.prepare("insert into tasks(title,col,agent_id,created_at,updated_at) values('x','todo','main','t','t')").run()).toThrow();
  });
});

describe('firstRun (11-30)', () => {
  it('is true once on a new board, never again even after everything is deleted', () => {
    const db = openDb(':memory:');
    expect(firstRun(db)).toBe(true);
    expect(firstRun(db)).toBe(false);
    db.exec('delete from agents; delete from tasks;');
    expect(firstRun(db)).toBe(false);
  });
  it('an existing board that already has agents counts as seeded', () => {
    const p = join(mkdtempSync(join(tmpdir(), 'fr-')), 'b.db');
    const a = openDb(p);
    a.exec("insert into agents(id,name,folder,color) values('main','Main','/x','#d97757')");
    a.close();
    const b = openDb(p);
    b.exec('delete from agents');
    expect(firstRun(b)).toBe(false);
  });
});
