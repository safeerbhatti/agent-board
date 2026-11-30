import { describe, it, expect } from 'vitest';
import { routeNotify, macArgs } from '../server/notify';

const th = (o: Partial<{ notify_need: number; notify_done: number; sound: number }> = {}) => ({ notify_need: 1, notify_done: 1, sound: 0, ...o });

describe('routeNotify', () => {
  it('respects the per-chat Done switch', () => {
    expect(routeNotify({ kind: 'done' }, th({ notify_done: 0 }), 1)).toBe('none');
  });
  it('goes to the browser when a board tab is open, else to macOS', () => {
    expect(routeNotify({ kind: 'need' }, th(), 1)).toBe('browser');
    expect(routeNotify({ kind: 'need' }, th(), 0)).toBe('mac');
  });
  it('defaults to on when the task has no thread yet', () => {
    expect(routeNotify({ kind: 'need' }, undefined, 0)).toBe('mac');
  });
  it('passes the text as an argument, never as script source', () => {
    const evil = 'x" & (do shell script "touch /tmp/pwned") & "“';
    const args = macArgs(evil, false);
    expect(args.at(-1)).toBe(evil);
    expect(args.slice(0, -1).join(' ')).not.toContain('pwned');
    expect(args.join(' ')).toContain('item 1 of argv');
    expect(macArgs('x', true).join(' ')).toContain('sound name "Glass"');
  });
});
