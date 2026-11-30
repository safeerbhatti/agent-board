import { describe, it, expect } from 'vitest';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadUiToken, UI_TOKEN_PATH } from '../server/token';

describe('loadUiToken (11-30: open tabs survive a restart)', () => {
  it('creates a private token once and returns the same one after a restart', () => {
    const p = join(mkdtempSync(join(tmpdir(), 'tok-')), 'ui-token');
    const a = loadUiToken(p);
    expect(a).toMatch(/^[0-9a-f]{48}$/);
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(loadUiToken(p)).toBe(a);
  });
  it('creates its folder private (0700) when missing', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'tok-')), 'AgentBoard');
    loadUiToken(join(dir, 'ui-token'));
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });
  it('lives outside every agent folder by default (not inside an agent folder)', () => {
    expect(UI_TOKEN_PATH).toContain('/Library/Application Support/AgentBoard/');
    expect(UI_TOKEN_PATH).not.toContain('/work/');
  });
});
