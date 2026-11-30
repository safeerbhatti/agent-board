import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const NOTES = ['Goals', 'Offers', 'People'] as const;
export type NoteName = (typeof NOTES)[number];

function pathOf(hqDir: string, name: string): string {
  if (!(NOTES as readonly string[]).includes(name)) throw new Error('not an editable note');
  return join(hqDir, `${name}.md`);
}

/** Makes the notes folder with empty Goals / Offers / People files if they're missing. */
export function ensureNotes(dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const n of NOTES) if (!existsSync(join(dir, `${n}.md`))) writeFileSync(join(dir, `${n}.md`), n === 'Goals' ? '# Goals\n\n## Decisions log\n' : `# ${n}\n`);
}

export const readNote = (hqDir: string, name: NoteName) => readFileSync(pathOf(hqDir, name), 'utf8');
export const writeNote = (hqDir: string, name: NoteName, md: string) => writeFileSync(pathOf(hqDir, name), md);

/** Appends "- YYYY-MM-DD: text" as the last entry under "## Decisions log" in Goals.md. */
export function addDecision(hqDir: string, text: string, today: string): void {
  const p = pathOf(hqDir, 'Goals');
  const lines = readFileSync(p, 'utf8').split('\n');
  const start = lines.findIndex((l) => /^##\s+Decisions log/i.test(l));
  const entry = `- ${today}: ${text.trim()}`;
  if (start === -1) { writeFileSync(p, `${lines.join('\n').replace(/\n*$/, '')}\n\n## Decisions log\n${entry}\n`); return; }
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end === -1) end = lines.length;
  let last = end - 1;
  while (last > start && lines[last].trim() === '') last--;
  lines.splice(last + 1, 0, entry);
  writeFileSync(p, lines.join('\n'));
}
