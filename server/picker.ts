import { execFile as nodeExecFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Built by scripts/install.sh from native/pick-folder.swift; opens in well under a second. */
export const HELPER = join(dirname(fileURLToPath(import.meta.url)), '../bin/pick-folder');

type Exec = (file: string, args: string[], cb: (err: any, stdout: string, stderr: string) => void) => unknown;
export type PickResult = { path: string } | { cancelled: true } | { error: string };

const SCRIPT = [
  'on run argv',
  'activate',
  'set f to choose folder with prompt "Where does this agent live?" default location (POSIX file (item 1 of argv))',
  'return POSIX path of f',
  'end run',
];

/** Opens the native macOS "Choose folder" window (the board runs on this Mac). The start folder goes in as argv, never into the script. */
export function pickFolder(start: string, exec: Exec = nodeExecFile as unknown as Exec, helper: string = HELPER): Promise<PickResult> {
  const from = start.startsWith('/') && existsSync(start) ? start : homedir();
  if (existsSync(helper)) {
    return new Promise((resolve) => exec(helper, [from], (err, stdout, stderr) => {
      const p = String(stdout ?? '').trim().replace(/\/+$/, '');
      if (p) return resolve({ path: p });
      resolve(err && String(stderr ?? '').trim() ? { error: String(stderr).trim() } : { cancelled: true });
    }));
  }
  // Fallback when the helper isn't built: AppleScript (slow, ~2 s just to come to the front).
  const args = [...SCRIPT.flatMap((l) => ['-e', l]), from];
  return new Promise((resolve) => exec('osascript', args, (err, stdout, stderr) => {
    if (err) return resolve(/-128/.test(String(stderr)) ? { cancelled: true } : { error: String(stderr).trim() || 'Could not open the folder window' });
    const p = String(stdout).trim().replace(/\/+$/, '');
    resolve(p ? { path: p } : { cancelled: true });
  }));
}
