import { describe, it, expect } from 'vitest';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db';
import { listAgents } from '../server/agents';
import { loadConfig } from '../server/config';
import { seedAgents, guessAgent, encodeProjectDir } from '../server/importer';
import { ensureNotes } from '../server/notes';
import { DemoRunner } from '../server/demo';

describe('config (public setup)', () => {
  it('uses generic defaults under the app folder and ~/.claude', () => {
    const c = loadConfig({}, '/app', '/home/u');
    expect(c).toMatchObject({ dataDir: '/home/u/Library/Application Support/AgentBoard/data', workspace: '/home/u/agent-board-workspace', projectsDir: '/home/u/.claude/projects', sessionsDir: '/home/u/.claude/sessions',
      notesDir: '/home/u/Library/Application Support/AgentBoard/data/notes', claudePath: '/home/u/.local/bin/claude', demo: false });
  });
  it('lets environment variables override every path', () => {
    const c = loadConfig({ AGENT_BOARD_DATA: '/d', CLAUDE_CONFIG_DIR: '/c', AGENT_BOARD_NOTES: '/n', CLAUDE_PATH: '/bin/claude', AGENT_BOARD_DEMO: '1' }, '/app', '/home/u');
    expect(c).toMatchObject({ dataDir: '/d', projectsDir: '/c/projects', sessionsDir: '/c/sessions', notesDir: '/n', claudePath: '/bin/claude', demo: true });
  });
});

describe('first run', () => {
  it('seeds one Main agent in the home folder, once', () => {
    const db = openDb(':memory:');
    seedAgents(db, '/home/u'); seedAgents(db, '/home/u');
    expect(listAgents(db).map((a) => [a.name, a.folder])).toEqual([['Main', '/home/u']]);
  });
  it('creates empty Goals, Offers and People notes when missing', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ab-')), 'notes');
    ensureNotes(dir);
    expect(['Goals', 'Offers', 'People'].every((n) => existsSync(join(dir, `${n}.md`)))).toBe(true);
    expect(readFileSync(join(dir, 'Goals.md'), 'utf8')).toContain('# Goals');
  });
});

describe('guessAgent (by agent name)', () => {
  const agents = [{ id: 'main', name: 'Main' }, { id: 'site', name: 'Site fixes' }, { id: 'kiv', name: 'Kivio.io' }];
  it('picks the one agent whose name is in the title', () => {
    expect(guessAgent('Site fixes: mobile menu', agents)).toBe('site');
    expect(guessAgent('reply on kivio.io ticket', agents)).toBe('kiv');
  });
  it('returns null for no match or more than one', () => {
    expect(guessAgent('random chat', agents)).toBeNull();
    expect(guessAgent('Main and Site fixes', agents)).toBeNull();
  });
  it('encodes project dirs like Claude does', () => {
    expect(encodeProjectDir('/Users/me/My Work')).toBe('-Users-me-My-Work');
  });
});

describe('DemoRunner', () => {
  it('serves canned approvals and drops one once answered; never goes live', async () => {
    const r = new DemoRunner([{ approvalId: 'a1', taskId: 3, tool: 'Bash', summary: 'npm run deploy', detail: 'npm run deploy', alwaysRules: [] }]);
    expect(r.pendingFor(3)).toEqual([{ approvalId: 'a1', tool: 'Bash', summary: 'npm run deploy', detail: 'npm run deploy', alwaysRules: [] }]);
    expect(r.pendingFor(4)).toEqual([]);
    r.answer(3, 'a1', 'allow');
    expect(r.pendingFor(3)).toEqual([]);
    await r.send(3, 'hi'); await r.start(3);
    expect(r.isLive(3)).toBe(false);
  });
});

describe('DemoRunner answers', () => {
  it('tells the server an approval was answered, so the card can leave Needs you', () => {
    const seen: any[] = [];
    const r = new DemoRunner([{ approvalId: 'a1', taskId: 3, tool: 'Bash', summary: 's', detail: 'd', alwaysRules: [] }], (id, d) => seen.push([id, d]));
    r.answer(3, 'nope', 'allow'); r.answer(3, 'a1', 'allow');
    expect(seen).toEqual([[3, 'allow']]);
  });
});

describe('demo seed', () => {
  it('builds agents, cards, readable chats, approvals and notes in a throwaway folder', async () => {
    const { seedDemo } = await import('../server/demo');
    const { findSessionFile } = await import('../server/api');
    const { parseTranscript } = await import('../server/transcript');
    const dir = mkdtempSync(join(tmpdir(), 'ab-demo-'));
    const data = {
      agents: [{ name: 'Site', color: '#d97757' }, { name: 'Inbox', color: '#2bb3a3' }],
      tasks: [
        { agent: 'Site', title: 'Fix menu', col: 'doing', ago: 5, state: 'needs_you', need_reason: 'wants to run: npm run deploy',
          chat: [['you', 'Fix the menu'], ['tool', 'Bash', 'npm test'], ['agent', 'Fixed. Deploy?']],
          approval: { tool: 'Bash', summary: 'npm run deploy', detail: 'npm run deploy' } },
        { agent: 'Inbox', title: 'Old thing', col: 'done', ago: 90, result: 'Sent' },
      ],
      notes: { Goals: '# Goals\n\n- Ship it\n' },
    };
    const out = seedDemo(dir, data as any, new Date('2026-11-30T12:00:00Z'));
    const db = openDb(join(dir, 'data/board.db'));
    expect(listAgents(db).map((a) => a.name)).toEqual(['Site', 'Inbox']);
    const t = db.prepare("select * from tasks where title='Fix menu'").get() as any;
    expect(t).toMatchObject({ col: 'doing', agent_id: 'site', need_reason: 'wants to run: npm run deploy', updated_at: '2026-11-30T11:55:00.000Z' });
    const th = db.prepare('select * from threads where task_id=?').get(t.id) as any;
    expect(th).toMatchObject({ origin: 'board', state: 'needs_you' });
    const r = await parseTranscript(findSessionFile(out.projectsDir, th.session_id)!, { limit: 50 });
    expect(r.items.map((i: any) => i.kind)).toEqual(['you', 'tools', 'agent']);
    const ap = JSON.parse(readFileSync(join(dir, 'data/demo-approvals.json'), 'utf8'));
    expect(ap).toEqual([{ approvalId: 'demo-1', taskId: t.id, tool: 'Bash', summary: 'npm run deploy', detail: 'npm run deploy', alwaysRules: [] }]);
    expect(readFileSync(join(dir, 'notes/Goals.md'), 'utf8')).toContain('Ship it');
    expect(db.prepare("select done_at from tasks where title='Old thing'").get()).toEqual({ done_at: '2026-11-30T10:30:00.000Z' });
  });
});
