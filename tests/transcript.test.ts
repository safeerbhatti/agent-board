import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseTranscript, sessionMeta, summarizeTools } from '../server/transcript';

const fx = join(__dirname, 'fixtures/session.jsonl');

describe('parseTranscript', () => {
  it('turns the fixture into you/agent/tools items', async () => {
    const { items, total } = await parseTranscript(fx, { limit: 200 });
    expect(items).toEqual([
      { kind: 'you', text: 'Start the Acme batch.' },
      { kind: 'agent', text: 'Reading his brief first.' },
      { kind: 'tools', summary: 'ran 2 commands · read 1 file · wrote 1 file', lines: ['Read /a/brief.md', '$ python3 filter.py', '$ ls', 'Write /a/leads.csv'] },
      { kind: 'agent', text: 'Saved 100 leads.' },
      { kind: 'you', text: 'Great, reveal them.' },
      { kind: 'tools', summary: 'used 1 tool', lines: ['mcp__crm__match'] },
    ]);
    expect(total).toBe(6);
  });
  it('pages with limit and before', async () => {
    expect((await parseTranscript(fx, { limit: 2 })).items.map((i) => i.kind)).toEqual(['you', 'tools']);
    expect((await parseTranscript(fx, { limit: 2, before: 4 })).items.map((i) => i.kind)).toEqual(['tools', 'agent']);
  });
  it('handles a 60k-line file fast, returning only the window', async () => {
    const d = mkdtempSync(join(tmpdir(), 'tr-'));
    const p = join(d, 'big.jsonl');
    const lines: string[] = [];
    for (let i = 0; i < 30000; i++) {
      lines.push(JSON.stringify({ type: 'user', message: { role: 'user', content: `q${i}` } }));
      lines.push(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `a${i}` }] } }));
    }
    writeFileSync(p, lines.join('\n'));
    const t0 = Date.now();
    const r = await parseTranscript(p, { limit: 200 });
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(r.items).toHaveLength(200);
    expect(r.total).toBe(60000);
    expect(r.items.at(-1)).toEqual({ kind: 'agent', text: 'a29999' });
  });
});

describe('summarizeTools', () => {
  it('pluralises and orders commands, reads, writes, others', () => {
    expect(summarizeTools(['Bash'])).toBe('ran 1 command');
    expect(summarizeTools(['Edit', 'Edit', 'Grep'])).toBe('wrote 2 files · used 1 tool');
  });
});

describe('sessionMeta', () => {
  it('returns the last title, permission mode, cwd and a pending tool_use flag', () => {
    const m = sessionMeta(fx);
    expect(m).toMatchObject({ title: 'Acme Co leads', permissionMode: 'default', cwd: '/Users/me/work', pendingToolUse: true });
    expect(m.lastWriteMs).toBeGreaterThan(0);
  });
});
