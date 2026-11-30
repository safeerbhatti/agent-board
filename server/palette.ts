export const NEED_COLOR = '#f0a43a';
/** Six tuned agent colours, handed out first. */
export const AGENT_COLORS = ['#d97757', '#2bb3a3', '#6cc25a', '#9b7bf0', '#4a9eff', '#e46a9a'];
export const FREE_PALETTE = ['#c266d9', '#3fc1d9', '#b5c94a', '#e08a5f', '#8fa3ff', '#d96a6a'];

/** Every colour a new agent can get: the six tuned agent colours first, then the extras. Never amber. */
export const PALETTE = [...AGENT_COLORS, ...FREE_PALETTE];

export function nextFreeColor(taken: string[]): string | null {
  const used = new Set(taken.map((c) => c.toLowerCase()));
  return PALETTE.find((c) => !used.has(c)) ?? null;
}
