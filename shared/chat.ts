export type ChatItem = { kind: 'you'; text: string } | { kind: 'agent'; text: string } | { kind: 'tools'; summary: string; lines: string[] };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function summarizeTools(names: string[]): string {
  const c = { cmd: 0, read: 0, write: 0, other: 0 };
  for (const n of names) {
    if (n === 'Bash') c.cmd++;
    else if (n === 'Read') c.read++;
    else if (n === 'Write' || n === 'Edit' || n === 'NotebookEdit') c.write++;
    else c.other++;
  }
  const parts: string[] = [];
  if (c.cmd) parts.push(`ran ${plural(c.cmd, 'command')}`);
  if (c.read) parts.push(`read ${plural(c.read, 'file')}`);
  if (c.write) parts.push(`wrote ${plural(c.write, 'file')}`);
  if (c.other) parts.push(`used ${plural(c.other, 'tool')}`);
  return parts.join(' · ');
}

/** Recovers the tool name from a rendered tool line ("$ ls" → Bash, "Read /a" → Read). */
export const nameFromLine = (l: string) => (l.startsWith('$ ') ? 'Bash' : /^(Read|Write|Edit|NotebookEdit) /.test(l) ? l.split(' ')[0] : l);

/** Appends a live item, folding consecutive tool items into one group. */
export function appendItem(items: ChatItem[], item: ChatItem): ChatItem[] {
  const last = items.at(-1);
  if (item.kind === 'tools' && last?.kind === 'tools') {
    const lines = [...last.lines, ...item.lines];
    return [...items.slice(0, -1), { kind: 'tools', lines, summary: summarizeTools(lines.map(nameFromLine)) }];
  }
  return [...items, item];
}
