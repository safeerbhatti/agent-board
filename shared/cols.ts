/** Column ids stay decide/doing/waiting/done; these are the names shown in the UI. */
export const COL_LABEL = { decide: 'Up next', doing: 'Working', waiting: 'On hold', done: 'Done' } as const;
export type ColId = keyof typeof COL_LABEL;

const ALIASES: Record<string, ColId> = {
  decide: 'decide', 'up-next': 'decide', upnext: 'decide', next: 'decide',
  doing: 'doing', working: 'doing',
  waiting: 'waiting', 'on-hold': 'waiting', onhold: 'waiting', hold: 'waiting',
  done: 'done',
};
/** Old or new column name (any case, spaces or dashes) → column id, or null. */
export const colFromName = (name: string | undefined): ColId | null =>
  name ? ALIASES[name.trim().toLowerCase().replace(/\s+/g, '-')] ?? null : null;
