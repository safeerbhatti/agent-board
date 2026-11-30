import { useEffect, useRef, useState } from 'react';
import type { Agent, Task, Thread, Col } from './types';
import { statusOf } from './derive';
import { COL_LABEL } from '../../shared/cols';
import { EditableTitle } from './EditableTitle';
import { visibleDone } from '../../server/tasks';
import { Avatar } from './Sidebar';

const COLS: { id: Col; label: string }[] = [
  { id: 'decide', label: COL_LABEL.decide }, { id: 'doing', label: COL_LABEL.doing }, { id: 'waiting', label: COL_LABEL.waiting }, { id: 'done', label: COL_LABEL.done },
];

type Props = {
  agents: Agent[]; tasks: Task[]; threads: Thread[]; now: Date; search: string; filterAgent: string | null; selectedId: number | null;
  onMove: (id: number, col: Col) => void; onSelect: (id: number) => void; onStart: (id: number) => void; onAdd: (col: Col, title: string, agentId: string) => void;
  onRename?: (id: number, title: string) => void;
  onDismiss?: (id: number) => void; onDismissAll?: () => void;
  onFilter?: (agentId: string | null) => void; onSearch?: (q: string) => void;
};

const shortDate = (iso: string) => iso.slice(5, 10);

function Card({ task, agent, thread, selected, onSelect, onStart, onRename, onDismiss }: { task: Task; agent?: Agent; thread?: Thread; selected: boolean; onSelect: () => void; onStart: () => void; onRename?: (title: string) => void; onDismiss?: () => void }) {
  const [editing, setEditing] = useState(false);
  // Wait a beat before opening the chat, so a double-click can rename instead.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => cancel, []);
  const st = statusOf(task, thread);
  const attn = st === 'need';
  return (
    <div className={`card${attn ? ' attn' : ''}${selected ? ' sel' : ''}`} style={{ ['--c' as any]: agent?.color ?? '#888' }}
      draggable={!editing} onDoubleClick={() => { if (!onRename) return; cancel(); setEditing(true); }} title={onRename ? 'Double-click the title to rename' : undefined} onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(task.id)); e.dataTransfer.effectAllowed = 'move'; }}
      onClick={(e) => { if (editing || e.detail > 1) return; cancel(); if (!onRename) return onSelect(); timer.current = setTimeout(() => { timer.current = null; onSelect(); }, 230); }}>
      {attn && <span className="flag">NEEDS YOU</span>}
      <EditableTitle className="t" title={task.title} editing={editing} onSave={(t) => onRename?.(t)} onDone={() => setEditing(false)} />
      {attn && task.need_reason && <div className="note">● Needs you: {task.need_reason}</div>}
      {task.error && <div className="err">{task.error}</div>}
      {task.col === 'done' && task.result && <div className="note" style={{ color: 'var(--dim)' }}>{task.result}</div>}
      <div className="meta">
        <Avatar agent={agent} size="sm" /><span className="badge">{agent?.name ?? task.agent_id}</span>
        {thread?.origin === 'warp' && <span className={`warp${thread.warp_live ? '' : ' closed'}`}>{thread.warp_live ? 'in Warp' : 'Warp closed'}</span>}
        <span className="due">
          {task.col === 'done' && task.done_at ? shortDate(task.done_at) : task.follow_up ? `follow up ${shortDate(task.follow_up)}` : ''}
        </span>
        {st === 'working' && <span className="st working" />}
        {st === 'idle' && task.col === 'doing' && <span className="st idle" />}
        {st === 'done' && <span className="st done" />}
        {task.col === 'done' && onDismiss && !task.dismissed && (
          <button className="play dismiss" title="Dismiss" onClick={(e) => { e.stopPropagation(); onDismiss(); }}>✕</button>
        )}
        {task.col !== 'doing' && task.col !== 'done' && thread?.origin !== 'warp' && (
          <button className="play" title="Start" onClick={(e) => { e.stopPropagation(); onStart(); }}>▶</button>
        )}
      </div>
    </div>
  );
}

function AddTask({ col, agents, defaultAgent, onAdd }: { col: Col; agents: Agent[]; defaultAgent: string; onAdd: Props['onAdd'] }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [agentId, setAgentId] = useState(defaultAgent);
  if (!agents.length) return <div className="add" style={{ cursor: 'default' }}>Create an agent first (+ New agent)</div>;
  if (!open) return <div className="add" role="button" onClick={() => setOpen(true)}>+ Add task</div>;
  const submit = () => { if (title.trim()) onAdd(col, title.trim(), agentId); setTitle(''); setOpen(false); };
  return (
    <div className="addrow">
      <input autoFocus placeholder="Task title" value={title} onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setOpen(false); }} />
      <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
        {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </div>
  );
}

export function Board(p: Props) {
  const [over, setOver] = useState<Col | null>(null);
  const q = p.search.trim().toLowerCase();
  const real = p.tasks.filter((t) => !t.adopted); // Warp sessions live in the In Warp row
  let shown = q ? real.filter((t) => t.title.toLowerCase().includes(q)) : visibleDone(real.filter((t) => !t.dismissed), p.now);
  if (p.filterAgent) shown = shown.filter((t) => t.agent_id === p.filterAgent);
  const threadOf = (id: number) => p.threads.find((th) => th.task_id === id);
  const agentOf = (id: string) => p.agents.find((a) => a.id === id);
  const chips = p.onFilter && (
    <div className="bd-head">
      <h1>Board</h1>
      <div className="chips">
        <span className={`chip all${p.filterAgent ? '' : ' on'}`} onClick={() => p.onFilter!(null)}><span>All agents</span></span>
        {p.agents.map((a) => (
          <span key={a.id} className={`chip${p.filterAgent === a.id ? ' on' : ''}`} onClick={() => p.onFilter!(p.filterAgent === a.id ? null : a.id)}>
            <Avatar agent={a} size="sm" /><span>{a.name}</span>
          </span>
        ))}
      </div>
      <span className="sp" />
      {p.onSearch && <input className="search" placeholder="Search cards…" value={p.search} onChange={(e) => p.onSearch!(e.target.value)} />}
    </div>
  );
  return (
    <div className="boardwrap">
    {chips}
    <section className="board">
      {COLS.map((c) => {
        const cards = shown.filter((t) => t.col === c.id).sort((a, b) =>
          Number(!!b.need_reason) - Number(!!a.need_reason) || (c.id === 'done' ? (b.done_at ?? '').localeCompare(a.done_at ?? '') : b.id - a.id));
        const needs = cards.filter((t) => statusOf(t, threadOf(t.id)) === 'need').length;
        return (
          <div key={c.id} className={`col${c.id === 'done' ? ' done' : ''}${over === c.id ? ' drop' : ''}`} data-testid={`col-${c.id}`}
            onDragOver={(e) => { e.preventDefault(); setOver(c.id); }} onDragLeave={() => setOver(null)}
            onDrop={(e) => { e.preventDefault(); setOver(null); const id = Number(e.dataTransfer.getData('text/plain')); if (id) p.onMove(id, c.id); }}>
            <h2>{c.label} {c.id === 'done' && p.onDismissAll && cards.some((t) => !t.dismissed) && <button className="clear" title="Dismiss all Done cards" onClick={p.onDismissAll}>Clear</button>}<span data-testid={`col-${c.id}-count`}>{needs ? <><span className="n-need">{needs} need you</span> · {cards.length}</> : cards.length}</span></h2>
            <div className="cards">
              {cards.map((t) => (
                <Card key={t.id} task={t} agent={agentOf(t.agent_id)} thread={threadOf(t.id)} selected={p.selectedId === t.id}
                  onSelect={() => p.onSelect(t.id)} onStart={() => p.onStart(t.id)} onRename={p.onRename && ((title) => p.onRename!(t.id, title))} onDismiss={p.onDismiss && (() => p.onDismiss!(t.id))} />
              ))}
              {c.id !== 'done' && <AddTask col={c.id} agents={p.agents} defaultAgent={p.filterAgent ?? p.agents[0]?.id ?? 'main'} onAdd={p.onAdd} />}
            </div>
          </div>
        );
      })}
    </section>
    </div>
  );
}
