import type { DB } from './db';
import { PALETTE } from './palette';
import { listAgents } from './agents';

/** First run: one "Main" agent in its own workspace folder (never the whole home folder). Add more from the UI. */
export function seedAgents(db: DB, folder: string): void {
  if (listAgents(db).length) return;
  db.prepare('insert into agents(id,name,folder,color,brief,sort) values(?,?,?,?,?,?)').run('main', 'Main', folder, PALETTE[0], '', 0);
}

export const encodeProjectDir = (cwd: string) => cwd.replace(/[^A-Za-z0-9-]/g, '-');

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The one agent whose name appears in the title; null when none or several do. */
export function guessAgent(title: string, agents: { id: string; name: string }[]): string | null {
  const hits = agents.filter((a) => a.name.trim() && new RegExp(`(^|[^\\w])${esc(a.name.trim())}($|[^\\w])`, 'i').test(title));
  return hits.length === 1 ? hits[0].id : null;
}
