import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db';
import { reorderAgents, createAgent, listAgents, updateAgent, AgentError } from '../server/agents';

const dir = () => mkdtempSync(join(tmpdir(), 'ab-'));

describe('agents', () => {
  it('creates an agent with the next free colour and a slug id', () => {
    const db = openDb(':memory:');
    const a = createAgent(db, { name: 'Garden Site', folder: dir() });
    expect(a.id).toBe('garden-site');
    expect(a.color).toBe('#d97757'); // 11-30: first agent gets the first tuned colour
    expect(listAgents(db).map((x) => x.name)).toEqual(['Garden Site']);
  });
  it('rejects a missing folder', () => {
    const db = openDb(':memory:');
    expect(() => createAgent(db, { name: 'X', folder: '/nope/not/here' })).toThrowError(new AgentError('folder not found'));
  });
  it('rejects a taken name', () => {
    const db = openDb(':memory:');
    const f = dir();
    createAgent(db, { name: 'Main', folder: f });
    expect(() => createAgent(db, { name: 'main', folder: f })).toThrowError(new AgentError('name taken'));
  });
  it('rejects a taken colour and amber', () => {
    const db = openDb(':memory:');
    const f = dir();
    createAgent(db, { name: 'A', folder: f, color: '#d97757' });
    expect(() => createAgent(db, { name: 'B', folder: f, color: '#d97757' })).toThrowError(new AgentError('colour taken'));
    expect(() => createAgent(db, { name: 'C', folder: f, color: '#f0a43a' })).toThrowError(new AgentError('colour taken'));
  });
  it('updates the brief', () => {
    const db = openDb(':memory:');
    const a = createAgent(db, { name: 'A', folder: dir() });
    expect(updateAgent(db, a.id, { brief: 'hello' }).brief).toBe('hello');
  });
});

describe('reorderAgents (11-30)', () => {
  it('saves the new order; unknown ids are ignored and missing ones keep their place at the end', () => {
    const db = openDb(':memory:');
    for (const n of ['Docs', 'Garden', 'Kivio']) createAgent(db, { name: n, folder: dir() });
    reorderAgents(db, ['kivio', 'nope', 'docs']);
    expect(listAgents(db).map((a) => a.id)).toEqual(['kivio', 'docs', 'garden']);
  });
});

describe('permission mode (11-30)', () => {
  it('new agents default to Auto; only Ask / Auto / Full access are accepted', () => {
    const db = openDb(':memory:');
    const a = createAgent(db, { name: 'A', folder: dir() });
    expect(a.permission_mode).toBe('auto');
    expect(createAgent(db, { name: 'B', folder: dir(), permissionMode: 'default' }).permission_mode).toBe('default');
    expect(updateAgent(db, a.id, { permission_mode: 'bypassPermissions' }).permission_mode).toBe('bypassPermissions');
    expect(() => updateAgent(db, a.id, { permission_mode: 'plan' as any })).toThrow('bad permission mode');
  });
  it('agents that existed before keep asking (no silent change)', () => {
    const db = openDb(':memory:');
    db.exec("insert into agents(id,name,folder,color) values('old','Old','/x','#d97757')");
    expect(listAgents(db)[0].permission_mode).toBe('default');
  });
  it('rejects an empty agent name (review 11-30)', () => {
    const db = openDb(join(mkdtempSync(join(tmpdir(), 'ab-')), 'b.db'));
    const a = createAgent(db, { name: 'Main', folder: tmpdir() });
    expect(() => updateAgent(db, a.id, { name: '   ' })).toThrow('name required');
  });
  it('refuses a folder that contains the UI token (e.g. the whole home folder)', async () => {
    const { homedir } = await import('node:os');
    const db = openDb(join(mkdtempSync(join(tmpdir(), 'ab-')), 'b.db'));
    expect(() => createAgent(db, { name: 'Home', folder: homedir() })).toThrow('folder too broad');
    const a = createAgent(db, { name: 'Ok', folder: tmpdir() });
    expect(() => updateAgent(db, a.id, { folder: homedir() })).toThrow('folder too broad');
  });
});
