/** Per-agent permission setting (11-30). Values are the Agent SDK's permission modes. */
export const PERM_MODES = [
  { id: 'default', label: 'Ask me', hint: 'asks before running commands or changing files' },
  { id: 'auto', label: 'Auto', hint: 'a safety check approves normal actions, blocks risky ones, asks only when unsure' },
  { id: 'bypassPermissions', label: 'Full access', hint: 'never asks: can run any command, edit or delete any file. With Chrome, a web page could steer it' },
] as const;
export type PermMode = (typeof PERM_MODES)[number]['id'];
export const isPermMode = (m: unknown): m is PermMode => PERM_MODES.some((p) => p.id === m);
