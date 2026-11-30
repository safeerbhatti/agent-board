// `board` — lets any Claude agent (board thread or Warp) update the Agent Board.
import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import { colFromName, COL_LABEL } from '../shared/cols';
const USAGE = `board add "<title>" [--agent X] [--col up-next|working|on-hold|done]
board move <id|text> <up-next|working|on-hold|done> ["result"] [--follow-up YYYY-MM-DD]
board done ["result"]            (inside a board thread)
board wait YYYY-MM-DD ["reason"] (inside a board thread)
board need "reason"              (inside a board thread)
board brief "text" [--agent X]
board list [--agent X]
board decision "text"`;

type Deps = { fetch: typeof fetch; env: Record<string, string | undefined>; log: (s: string) => void };
class Down extends Error {}

function parse(argv: string[]) {
  const pos: string[] = []; const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  return { pos, flags };
}

export async function runCli(argv: string[], d: Deps): Promise<number> {
  const base = d.env.BOARD_URL ?? `http://127.0.0.1:${d.env.AGENT_BOARD_PORT ?? 4545}`;
  const call = async (method: string, path: string, body?: unknown) => {
    let r: Response;
    try {
      r = await d.fetch(base + path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    } catch { throw new Down(); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    return j;
  };
  const { pos, flags } = parse(argv);
  const [cmd, ...rest] = pos;
  const here = d.env.BOARD_TASK_ID;
  const needHere = () => { if (!here) { d.log('No task id: run inside a board thread or pass an id'); return false; } return true; };
  try {
    switch (cmd) {
      case 'add': {
        const t = await call('POST', '/api/tasks', { title: rest[0], agent: flags.agent ?? 'main', col: colFromName(flags.col) ?? 'decide' });
        d.log(`added ${t.id}  ${t.title}`); return 0;
      }
      case 'move': {
        const [ref, colName, result] = rest;
        const col = colFromName(colName);
        if (!ref || !col) { d.log(USAGE); return 2; }
        const { tasks } = await call('GET', '/api/state');
        const matches = /^\d+$/.test(ref) ? tasks.filter((t: any) => String(t.id) === ref)
          : tasks.filter((t: any) => t.title.toLowerCase().includes(ref.toLowerCase()));
        if (matches.length !== 1) {
          d.log(matches.length ? 'More than one card matches; use an id:' : `No card matches "${ref}"`);
          for (const t of matches) d.log(`${t.id}  ${t.title}`);
          return 2;
        }
        await call('POST', `/api/tasks/${matches[0].id}/move`, { col, by: 'cli', result, followUp: flags['follow-up'] });
        d.log(`moved ${matches[0].id} to ${COL_LABEL[col]}`); return 0;
      }
      case 'done':
        if (!needHere()) return 2;
        await call('POST', `/api/tasks/${here}/move`, { col: 'done', by: 'agent', result: rest[0] }); d.log('card moved to Done'); return 0;
      case 'wait':
        if (!needHere()) return 2;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rest[0] ?? '')) { d.log('Usage: board wait YYYY-MM-DD ["reason"]'); return 2; }
        await call('POST', `/api/tasks/${here}/move`, { col: 'waiting', by: 'agent', followUp: rest[0], result: undefined, note: rest[1] }); d.log('card moved to On hold'); return 0;
      case 'need':
        if (!needHere()) return 2;
        await call('POST', `/api/tasks/${here}/need`, { reason: rest[0] }); d.log('You will be notified on the board'); return 0;
      case 'brief': {
        let agent = flags.agent;
        if (!agent) {
          if (!needHere()) return 2;
          const { tasks } = await call('GET', '/api/state');
          agent = tasks.find((t: any) => String(t.id) === here)?.agent_id;
        }
        await call('POST', `/api/agents/${encodeURIComponent(agent!)}/brief`, { text: rest[0] }); d.log('brief updated'); return 0;
      }
      case 'list': {
        const { tasks, agents } = await call('GET', '/api/state');
        const name = (id: string) => agents.find((a: any) => a.id === id)?.name ?? id;
        for (const t of tasks.filter((t: any) => !flags.agent || name(t.agent_id).toLowerCase() === flags.agent.toLowerCase() || t.agent_id === flags.agent))
          d.log(`${t.id}  [${t.col}] ${name(t.agent_id)}  ${t.title}${t.follow_up ? `  @${t.follow_up}` : ''}`);
        return 0;
      }
      case 'decision':
        await call('POST', '/api/decision', { text: rest[0] }); d.log('decision logged'); return 0;
      default:
        d.log(USAGE); return cmd ? 2 : 0;
    }
  } catch (e) {
    if (e instanceof Down) { d.log(`Agent Board is not running (${d.env.BOARD_URL ? new URL(base).host : `localhost:${d.env.AGENT_BOARD_PORT ?? 4545}`})`); return 1; }
    d.log(`Error: ${(e as Error).message}`); return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  runCli(process.argv.slice(2), { fetch, env: process.env, log: (s) => console.log(s) }).then((c) => process.exit(c));
}
