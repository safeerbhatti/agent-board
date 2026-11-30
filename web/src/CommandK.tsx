import { useState } from 'react';
import type { Agent, Task } from './types';
import { Avatar } from './Sidebar';
import { COL_LABEL } from '../../shared/cols';

type Props = { agents: Agent[]; tasks: Task[]; onOpen: (id: number) => void; onNewChat: (agentId: string) => void; onClose: () => void };
type Row = { key: string; label: string; sub: string; agent?: Agent; run: () => void };

export const isTypingTarget = (el: Element | null): boolean =>
  !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable === true);

/** ⌘K: jump to any chat, or start a new chat with an agent. */
export function CommandK({ agents, tasks, onOpen, onNewChat, onClose }: Props) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const needle = q.trim().toLowerCase();
  const agentOf = (id: string) => agents.find((a) => a.id === id);
  const chats: Row[] = tasks
    .filter((t) => !t.adopted && !t.dismissed)
    .filter((t) => !needle || t.title.toLowerCase().includes(needle) || (agentOf(t.agent_id)?.name ?? '').toLowerCase().includes(needle))
    .sort((a, b) => Number(a.col === 'done') - Number(b.col === 'done') || (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
    .slice(0, 8)
    .map((t) => ({ key: `t${t.id}`, label: t.title, sub: `${agentOf(t.agent_id)?.name ?? t.agent_id} · ${COL_LABEL[t.col]}`, agent: agentOf(t.agent_id), run: () => onOpen(t.id) }));
  const fresh: Row[] = agents
    .filter((a) => !needle || a.name.toLowerCase().includes(needle))
    .map((a) => ({ key: `a${a.id}`, label: `New chat with ${a.name}`, sub: 'Start a new task', agent: a, run: () => onNewChat(a.id) }));
  const rows = needle ? [...chats, ...fresh] : [...fresh, ...chats];
  const pick = (r?: Row) => { if (!r) return; r.run(); onClose(); };

  return (
    <div className="palette-bg" onClick={onClose}>
      <div className="palette" onClick={(e) => e.stopPropagation()}>
        <input autoFocus placeholder="Jump to a chat or agent…" value={q}
          onChange={(e) => { setQ(e.target.value); setI(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(rows.length - 1, x + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); pick(rows[i]); }
            else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
          }} />
        <div className="prows">
          {rows.length === 0 && <div className="empty">Nothing matches.</div>}
          {rows.map((r, n) => (
            <div key={r.key} className={`prow${n === i ? ' on' : ''}`} onMouseEnter={() => setI(n)} onClick={() => pick(r)}>
              <Avatar agent={r.agent} size="sm" /><span className="pl">{r.label}</span><span className="ps">{r.sub}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
