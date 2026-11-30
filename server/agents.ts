import { existsSync, statSync } from 'node:fs';
import { relative, resolve, isAbsolute } from 'node:path';
import { UI_TOKEN_PATH } from './token';
import { isPermMode, type PermMode } from '../shared/perm';
import type { DB } from './db';
import { nextFreeColor, NEED_COLOR } from './palette';

/** An agent may not work in a folder that holds the board's approval key (it could approve itself). */
function checkFolderScope(folder: string): void {
  const rel = relative(resolve(folder), UI_TOKEN_PATH);
  if (rel && !rel.startsWith('..') && !isAbsolute(rel)) throw new AgentError('folder too broad: pick a project folder, not one that contains the Agent Board key');
}

export type Agent = { id: string; name: string; folder: string; color: string; brief: string; sort: number; permission_mode: PermMode };
export class AgentError extends Error {}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function listAgents(db: DB): Agent[] {
  return db.prepare('select * from agents order by sort, rowid').all() as Agent[];
}
export function getAgent(db: DB, id: string): Agent | undefined {
  return db.prepare('select * from agents where id = ?').get(id) as Agent | undefined;
}
export function getAgentByName(db: DB, name: string): Agent | undefined {
  return db.prepare('select * from agents where lower(name) = lower(?)').get(name) as Agent | undefined;
}

function checkColor(db: DB, color: string, exceptId?: string) {
  const taken = listAgents(db).filter((a) => a.id !== exceptId).map((a) => a.color.toLowerCase());
  if (color.toLowerCase() === NEED_COLOR || taken.includes(color.toLowerCase())) throw new AgentError('colour taken');
}

export function createAgent(db: DB, input: { name: string; folder: string; color?: string; brief?: string; permissionMode?: string }): Agent {
  const mode = input.permissionMode ?? 'auto';
  if (!isPermMode(mode)) throw new AgentError('bad permission mode');
  if (!existsSync(input.folder) || !statSync(input.folder).isDirectory()) throw new AgentError('folder not found');
  checkFolderScope(input.folder);
  if (getAgentByName(db, input.name)) throw new AgentError('name taken');
  const color = input.color ?? nextFreeColor(listAgents(db).map((a) => a.color));
  if (!color) throw new AgentError('no free colour');
  checkColor(db, color);
  const id = slug(input.name);
  const sort = listAgents(db).length;
  db.prepare('insert into agents(id,name,folder,color,brief,sort,permission_mode) values(?,?,?,?,?,?,?)').run(id, input.name, input.folder, color, input.brief ?? '', sort, mode);
  return getAgent(db, id)!;
}

export function updateAgent(db: DB, id: string, patch: Partial<Pick<Agent, 'name' | 'folder' | 'color' | 'brief' | 'permission_mode'>>): Agent {
  const a = getAgent(db, id);
  if (!a) throw new AgentError('not found');
  if (patch.name !== undefined && !patch.name.trim()) throw new AgentError('name required');
  if (patch.folder && !existsSync(patch.folder)) throw new AgentError('folder not found');
  if (patch.folder) checkFolderScope(patch.folder);
  if (patch.color) checkColor(db, patch.color, id);
  if (patch.permission_mode !== undefined && !isPermMode(patch.permission_mode)) throw new AgentError('bad permission mode');
  const next = { ...a, ...patch };
  db.prepare('update agents set name=?, folder=?, color=?, brief=?, permission_mode=? where id=?').run(next.name, next.folder, next.color, next.brief, next.permission_mode, id);
  return getAgent(db, id)!;
}

/** Saves the agents strip order: ids in the given order first (unknown ids ignored), the rest keep their order after. */
export function reorderAgents(db: DB, ids: string[]): Agent[] {
  const all = listAgents(db);
  const known = ids.filter((id, i) => ids.indexOf(id) === i && all.some((a) => a.id === id));
  const order = [...known, ...all.map((a) => a.id).filter((id) => !known.includes(id))];
  const set = db.prepare('update agents set sort=? where id=?');
  db.transaction(() => order.forEach((id, i) => set.run(i, id)))();
  return listAgents(db);
}
