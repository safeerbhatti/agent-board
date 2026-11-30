import { describe, it, expect } from 'vitest';
import { mkdtempSync, cpSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readNote, writeNote, addDecision } from '../server/notes';

const hq = () => { const d = mkdtempSync(join(tmpdir(), 'hq-')); cpSync(join(__dirname, 'fixtures/hq'), d, { recursive: true }); return d; };

describe('notes', () => {
  it('adds a decision as the last line of the log, before the next heading', () => {
    const d = hq();
    addDecision(d, 'Build Agent Board.', '2026-11-29');
    const md = readFileSync(join(d, 'Goals.md'), 'utf8');
    expect(md).toContain('- 2026-11-28: Try bigger problems.\n- 2026-11-29: Build Agent Board.\n\n## Later');
  });
  it('reads and writes only Goals, Offers and People', () => {
    const d = hq();
    expect(readNote(d, 'Goals')).toContain('## Mission');
    writeNote(d, 'Offers', '# Offers\n');
    expect(readNote(d, 'Offers')).toBe('# Offers\n');
    expect(() => writeNote(d, 'Tasks' as any, 'x')).toThrow('not an editable note');
    expect(() => readNote(d, '../secrets' as any)).toThrow('not an editable note');
  });
});
