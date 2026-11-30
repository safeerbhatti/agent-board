import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Outside every agent's home folder, so an agent can't read the key without asking the user first. */
export const UI_TOKEN_PATH = join(homedir(), 'Library/Application Support/AgentBoard/ui-token');

/** The UI access key, kept in a private file so an open board tab keeps working after a restart. */
export function loadUiToken(path: string = UI_TOKEN_PATH): string {
  if (existsSync(path)) {
    const t = readFileSync(path, 'utf8').trim();
    if (/^[0-9a-f]{48}$/.test(t)) return t;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  chmodSync(dirname(path), 0o700);
  const t = randomBytes(24).toString('hex');
  writeFileSync(path, t, { mode: 0o600 });
  chmodSync(path, 0o600);
  return t;
}
