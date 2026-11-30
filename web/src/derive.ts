import type { Agent, Task, Thread } from './types';

export const needCount = (tasks: Task[]) => tasks.filter((t) => t.need_reason && t.col !== 'done').length;
export const docTitle = (n: number) => (n ? `(${n}) Agent Board` : 'Agent Board');
export const runningCount = (threads: Thread[]) => threads.filter((t) => t.origin === 'board' && (t.state === 'working' || t.state === 'needs_you')).length;

export type Status = 'need' | 'working' | 'idle' | 'done' | null;
export function statusOf(task: Task, thread?: Thread): Status {
  if (task.need_reason && task.col !== 'done') return 'need';
  if (thread?.state === 'needs_you') return 'need';
  if (thread?.state === 'working') return 'working';
  if (task.col === 'done') return 'done';
  return thread ? 'idle' : null;
}

export function agentStatus(agent: Agent, tasks: Task[], threads: Thread[]): Status {
  const mine = tasks.filter((t) => t.agent_id === agent.id && t.col !== 'done');
  const st = mine.map((t) => statusOf(t, threads.find((th) => th.task_id === t.id)));
  if (st.includes('need')) return 'need';
  if (st.includes('working')) return 'working';
  return 'idle';
}

/** The chat to open when an agent is clicked: its card that needs you, else its latest open card, else none (new chat). */
export function chatTaskFor(agentId: string, tasks: Task[]): number | null {
  const open = tasks.filter((t) => t.agent_id === agentId && t.col !== 'done' && !t.adopted);
  if (!open.length) return null;
  const need = open.find((t) => t.need_reason);
  if (need) return need.id;
  return [...open].sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? '') || b.id - a.id)[0].id;
}

const newest = (a: Task, b: Task) => (b.updated_at ?? '').localeCompare(a.updated_at ?? '') || b.id - a.id;

/** What the sidebar lists: needs-you on top, then every agent with its open and (undismissed) done chats, then live Warp sessions. */
export function sidebarGroups(agents: Agent[], tasks: Task[], threads: Thread[]) {
  const th = (id: number) => threads.find((x) => x.task_id === id);
  const real = tasks.filter((t) => !t.adopted);
  const need = real.filter((t) => statusOf(t, th(t.id)) === 'need').sort(newest);
  const needIds = new Set(need.map((t) => t.id));
  return {
    need,
    agents: agents.map((agent) => ({
      agent,
      open: real.filter((t) => t.agent_id === agent.id && t.col !== 'done' && !needIds.has(t.id)).sort(newest),
      done: real.filter((t) => t.agent_id === agent.id && t.col === 'done' && !t.dismissed && !needIds.has(t.id))
        .sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? '')),
    })),
    warp: tasks.filter((t) => t.adopted && th(t.id)?.origin === 'warp' && th(t.id)?.warp_live),
  };
}

/** The chat to open when the board loads: what needs you, else the last one opened if it still shows. */
export function initialChat(tasks: Task[], stored: number | null): number | null {
  const need = tasks.find((t) => t.need_reason && t.col !== 'done' && !t.adopted);
  if (need) return need.id;
  const t = stored == null ? undefined : tasks.find((x) => x.id === stored);
  return t && !t.dismissed ? t.id : null;
}
