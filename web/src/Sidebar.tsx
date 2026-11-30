import { useLayoutEffect, useRef, useState } from 'react';
import type { Agent, Task, Thread } from './types';
import { sidebarGroups, statusOf } from './derive';

type View = 'chat' | 'board' | 'notes';
type Props = {
  agents: Agent[]; tasks: Task[]; threads: Thread[]; selectedId: number | null; view: View; running: number; now?: Date;
  onOpen: (id: number) => void; onNewChat: (agentId: string) => void; onNewAgent: () => void; onSettings: (agentId: string) => void;
  onReorder: (ids: string[]) => void; onView: (v: 'board' | 'notes') => void; onPalette?: () => void;
};

export const Avatar = ({ agent, size }: { agent?: Agent; size?: 'lg' | 'sm' }) => (
  <span className={`av${size ? ` ${size}` : ''}`} style={{ ['--c' as any]: agent?.color ?? '#888' }} aria-hidden>{(agent?.name?.trim() || '?').charAt(0).toUpperCase()}</span>
);

export const stClass = (s: ReturnType<typeof statusOf>) => (s === 'need' ? 'need' : s === 'working' ? 'work' : s === 'done' ? 'done' : 'idle');

export function ago(iso: string | null | undefined, now: Date): string {
  if (!iso) return '';
  const m = Math.floor((now.getTime() - new Date(iso).getTime()) / 60000);
  if (Number.isNaN(m)) return '';
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

export function Sidebar(p: Props) {
  const now = p.now ?? new Date();
  const g = sidebarGroups(p.agents, p.tasks, p.threads);
  const [openDone, setOpenDone] = useState<Record<string, boolean>>({});
  const nav = useRef<HTMLElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const th = (id: number) => p.threads.find((x) => x.task_id === id);

  // The highlight slides to the selected row.
  useLayoutEffect(() => {
    const el = nav.current?.querySelector<HTMLElement>('.item.sel');
    if (!pill.current) return;
    pill.current.style.opacity = el ? '1' : '0';
    if (el && nav.current) {
      const top = el.getBoundingClientRect().top - nav.current.getBoundingClientRect().top + nav.current.scrollTop;
      pill.current.style.top = `${top}px`; pill.current.style.height = `${el.offsetHeight}px`;
    }
  });

  const dropOn = (targetId: string, dragged: string) => {
    if (!dragged || dragged === targetId) return;
    const ids = p.agents.map((a) => a.id).filter((id) => id !== dragged);
    ids.splice(ids.indexOf(targetId), 0, dragged);
    p.onReorder(ids);
  };

  const item = (t: Task) => (
    <div key={t.id} className={`item${p.view === 'chat' && p.selectedId === t.id ? ' sel' : ''}`} onClick={() => p.onOpen(t.id)} title={t.title}>
      <span className={`st ${stClass(statusOf(t, th(t.id)))}`} />
      <span className="tx">{t.title}</span>
      <span className="ago">{ago(t.col === 'done' ? t.done_at : t.updated_at, now)}</span>
    </div>
  );

  return (
    <aside className="side">
      <div className="brand"><span className="logo" />Agent Board<span className="sp" />
        <button className="icon" title="New agent" onClick={p.onNewAgent}>＋</button>
      </div>
      <div className="actions">
        <button onClick={p.onPalette} title="Pick an agent or jump to a chat (⌘K)">＋ New chat</button>
        <button className={p.view === 'board' ? 'on' : ''} onClick={() => p.onView('board')} title="⌘B">▦ Board</button>
      </div>
      <nav className="nav" ref={nav}>
        <div className="selpill" ref={pill} />
        {g.need.length > 0 && (
          <div className="grp needbox">
            <div className="gh need">Needs you<span className="sp" /><span className="cnt">{g.need.length}</span></div>
            {g.need.map(item)}
          </div>
        )}
        {g.agents.map(({ agent, open, done }) => (
          <div className="grp" key={agent.id}>
            <div className="gh" draggable
              onDragStart={(e) => { e.dataTransfer.setData('text/agent', agent.id); e.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); dropOn(agent.id, e.dataTransfer.getData('text/agent')); }}
              title="Drag to reorder">
              <Avatar agent={agent} /><span className="nm">{agent.name}</span><span className="sp" />
              <button className="plus" title={`New chat with ${agent.name}`} onClick={() => p.onNewChat(agent.id)}>＋</button>
              <button className="plus" title="Agent settings" onClick={() => p.onSettings(agent.id)}>⚙</button>
            </div>
            {open.map(item)}
            {done.length > 0 && (
              <>
                <div className="fold" onClick={() => setOpenDone((s) => ({ ...s, [agent.id]: !s[agent.id] }))}>
                  {openDone[agent.id] ? '▾' : '▸'} {done.length} done
                </div>
                {openDone[agent.id] && done.map(item)}
              </>
            )}
          </div>
        ))}
        {g.warp.length > 0 && (
          <div className="grp">
            <div className="gh"><span className="warpico">⌁</span><span className="nm">In Warp</span><span className="sp" /><span className="cnt">{g.warp.length}</span></div>
            {g.warp.map(item)}
          </div>
        )}
      </nav>
      <div className="foot">
        <span className={`live${p.running ? ' on' : ''}`} />{p.running} agent{p.running === 1 ? '' : 's'} running
        <span className="sp" />
        <button className={p.view === 'notes' ? 'on' : ''} onClick={() => p.onView('notes')}>Notes</button>
      </div>
    </aside>
  );
}
