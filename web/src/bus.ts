import type { BoardEvent } from './types';

/** Delivers every live event to every listener (a single "last event" state dropped events that arrived together). */
export class Bus {
  private fns = new Set<(ev: BoardEvent) => void>();
  on(fn: (ev: BoardEvent) => void): () => void { this.fns.add(fn); return () => { this.fns.delete(fn); }; }
  emit(ev: BoardEvent) { for (const fn of [...this.fns]) fn(ev); }
}
