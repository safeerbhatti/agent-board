import { describe, it, expect } from 'vitest';
import { runCli } from '../cli/board';

type Req = { method: string; path: string; body?: any };
function fakeFetch(tasks: any[], reqs: Req[], down = false) {
  return async (url: string, init?: any) => {
    if (down) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    const path = new URL(url).pathname + new URL(url).search;
    reqs.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(init.body) : undefined });
    if (path.startsWith('/api/state')) return new Response(JSON.stringify({ tasks, agents: [{ id: 'main', name: 'Main' }], threads: [] }));
    return new Response(JSON.stringify({ ok: true }));
  };
}
const io = () => { const out: string[] = []; return { out, log: (s: string) => out.push(s) }; };

describe('board cli', () => {
  it('moves the single matching card', async () => {
    const reqs: Req[] = []; const { log } = io();
    const code = await runCli(['move', 'acme', 'done', 'sent'], { fetch: fakeFetch([{ id: 4, title: 'Acme Co leads', col: 'doing' }], reqs) as any, env: {}, log });
    expect(code).toBe(0);
    expect(reqs.at(-1)).toEqual({ method: 'POST', path: '/api/tasks/4/move', body: { col: 'done', by: 'cli', result: 'sent' } });
  });
  it('11-30: accepts the new column names (up-next, working, on-hold)', async () => {
    for (const [name, col] of [['on-hold', 'waiting'], ['working', 'doing'], ['up-next', 'decide'], ['waiting', 'waiting']]) {
      const reqs: Req[] = []; const { log } = io();
      expect(await runCli(['move', '4', name], { fetch: fakeFetch([{ id: 4, title: 'x', col: 'doing' }], reqs) as any, env: {}, log })).toBe(0);
      expect(reqs.at(-1)!.body.col).toBe(col);
    }
    const reqs: Req[] = []; const { log } = io();
    await runCli(['add', 'x', '--col', 'on-hold'], { fetch: fakeFetch([], reqs) as any, env: {}, log });
    expect(reqs.at(-1)!.body.col).toBe('waiting');
  });
  it('lists matches and changes nothing when ambiguous', async () => {
    const reqs: Req[] = []; const { out, log } = io();
    const code = await runCli(['move', 'follow', 'done'], { fetch: fakeFetch([{ id: 1, title: 'WeUno follow up' }, { id: 2, title: 'Derby follow up' }], reqs) as any, env: {}, log });
    expect(code).toBe(2);
    expect(out.join('\n')).toContain('1  WeUno follow up');
    expect(out.join('\n')).toContain('2  Derby follow up');
    expect(reqs.filter((r) => r.method === 'POST')).toHaveLength(0);
  });
  it('done without a task id explains itself', async () => {
    const { out, log } = io();
    const code = await runCli(['done', 'x'], { fetch: fakeFetch([], []) as any, env: {}, log });
    expect(code).toBe(2);
    expect(out.join('')).toBe('No task id: run inside a board thread or pass an id');
  });
  it('done inside a thread uses BOARD_TASK_ID', async () => {
    const reqs: Req[] = []; const { log } = io();
    await runCli(['done', 'all sent'], { fetch: fakeFetch([], reqs) as any, env: { BOARD_TASK_ID: '7' }, log });
    expect(reqs.at(-1)).toEqual({ method: 'POST', path: '/api/tasks/7/move', body: { col: 'done', by: 'agent', result: 'all sent' } });
  });
  it('wait with a date', async () => {
    const reqs: Req[] = []; const { log } = io();
    await runCli(['wait', '2026-12-02', 'waiting on Jahan'], { fetch: fakeFetch([], reqs) as any, env: { BOARD_TASK_ID: '7' }, log });
    expect(reqs.at(-1)!.body).toEqual({ col: 'waiting', by: 'agent', followUp: '2026-12-02', result: undefined, note: 'waiting on Jahan' });
  });
  it('prints one clean line when the server is down', async () => {
    const { out, log } = io();
    const code = await runCli(['list'], { fetch: fakeFetch([], [], true) as any, env: {}, log });
    expect(code).toBe(1);
    expect(out).toEqual(['Agent Board is not running (localhost:4545)']);
  });
});

describe('bin/board end to end', () => {
  it('runs from a path with spaces and reports the server is down', async () => {
    const { execFile } = await import('node:child_process');
    const { join } = await import('node:path');
    const res = await new Promise<{ code: number; out: string }>((resolve) => {
      execFile(join(__dirname, '../bin/board'), ['list'], { env: { ...process.env, BOARD_URL: 'http://127.0.0.1:4599' } }, (err: any, stdout) =>
        resolve({ code: err?.code ?? 0, out: stdout.trim() }));
    });
    expect(res.out).toBe('Agent Board is not running (127.0.0.1:4599)');
    expect(res.code).toBe(1);
  }, 20000);
});
