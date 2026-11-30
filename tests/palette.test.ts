import { describe, it, expect } from 'vitest';
import { nextFreeColor, AGENT_COLORS, FREE_PALETTE, NEED_COLOR, PALETTE } from '../server/palette';

describe('palette', () => {
  it('seeds the six agent colours', () => {
    expect(AGENT_COLORS).toEqual(['#d97757', '#2bb3a3', '#6cc25a', '#9b7bf0', '#4a9eff', '#e46a9a']);
  });
  it('offers the six agent colours first, then the extra ones (11-30: board starts with 0 agents)', () => {
    expect(nextFreeColor([])).toBe('#d97757');
    expect(nextFreeColor(['#d97757'])).toBe('#2bb3a3');
    expect(nextFreeColor(AGENT_COLORS)).toBe('#c266d9');
    expect(nextFreeColor([...AGENT_COLORS, '#c266d9'])).toBe('#3fc1d9');
  });
  it('never offers amber', () => {
    expect(FREE_PALETTE).not.toContain(NEED_COLOR);
    expect(nextFreeColor([])).not.toBe('#f0a43a');
  });
  it('returns null when every free colour is taken', () => {
    expect(nextFreeColor([...PALETTE])).toBeNull();
    expect(PALETTE).not.toContain(NEED_COLOR);
  });
});
