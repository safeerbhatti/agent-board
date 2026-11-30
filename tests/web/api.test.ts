// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { api } from '../../web/src/api';

describe('api (11-30)', () => {
  it('reloads the page once when its access key is stale', async () => {
    const reload = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...window.location, reload }, configurable: true });
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'board page only' }), { status: 403 })) as any;
    sessionStorage.clear();
    await expect(api('POST', '/api/agents', {})).rejects.toThrow('The board was restarted');
    expect(reload).toHaveBeenCalledTimes(1);
    await expect(api('POST', '/api/agents', {})).rejects.toThrow();
    expect(reload).toHaveBeenCalledTimes(1); // no reload loop
  });
});
