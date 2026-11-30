import { describe, it, expect } from 'vitest';
import { pickFolder } from '../server/picker';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const W = process.cwd(); // a folder that exists on any machine
const NO_HELPER = '/nonexistent/pick-folder';

const fakeExec = (out: { err?: { code?: number }; stdout?: string; stderr?: string }, seen: any[] = []) =>
  ((file: string, args: string[], cb: (e: any, so: string, se: string) => void) => { seen.push([file, args]); cb(out.err ?? null, out.stdout ?? '', out.stderr ?? ''); }) as any;

describe('pickFolder (11-30: native macOS folder chooser)', () => {
  it('opens the Mac "choose folder" window starting at the given folder and returns the path without a trailing slash', async () => {
    const seen: any[] = [];
    const r = await pickFolder(W, fakeExec({ stdout: `${W}/docs/\n` }, seen), NO_HELPER);
    expect(r).toEqual({ path: `${W}/docs` });
    expect(seen[0][0]).toBe('osascript');
    expect(seen[0][1].at(-1)).toBe(W); // passed as argv, never pasted into the script
    expect(seen[0][1].join(' ')).toContain('choose folder');
  });
  it('reports a cancel as cancelled, not an error', async () => {
    expect(await pickFolder('/x', fakeExec({ err: { code: 1 }, stderr: 'execution error: User canceled. (-128)' }), NO_HELPER)).toEqual({ cancelled: true });
  });
  it('falls back to the home folder when the start folder is not an absolute path', async () => {
    const seen: any[] = [];
    await pickFolder('relative/path', fakeExec({ stdout: '/Users/me/\n' }, seen), NO_HELPER);
    expect(seen[0][1].at(-1)).toMatch(/^\/Users\//);
  });
  it('uses the fast native helper when it is built (11-30: AppleScript took ~5 s)', async () => {
    const helper = join(mkdtempSync(join(tmpdir(), 'h-')), 'pick-folder'); writeFileSync(helper, '');
    const seen: any[] = [];
    expect(await pickFolder(W, fakeExec({ stdout: `${W}/docs\n` }, seen), helper)).toEqual({ path: `${W}/docs` });
    expect(seen[0]).toEqual([helper, [W]]);
    expect(await pickFolder(W, fakeExec({ err: { code: 1 } }), helper)).toEqual({ cancelled: true });
  });
});
