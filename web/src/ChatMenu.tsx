import { useState } from 'react';
import type { Agent, Task, Thread, Col } from './types';
import { COL_LABEL } from '../../shared/cols';
import { PERM_MODES, type PermMode } from '../../shared/perm';

type Props = {
  task: Task; thread?: Thread; agents: Agent[];
  onToggle: (k: 'notify_need' | 'notify_done' | 'sound', v: boolean) => void;
  onAction: (a: 'terminal' | 'fresh' | 'stop') => void;
  onMove: (col: Col) => void;
  onAssign: (agentId: string) => void;
  onRename?: () => void;
  onPermission?: (mode: PermMode) => void;
};

export function ChatMenu({ task, thread, agents, onToggle, onAction, onMove, onAssign, onRename, onPermission }: Props) {
  const [open, setOpen] = useState(false);
  const sw = (k: 'notify_need' | 'notify_done' | 'sound', label: string, def: number) => {
    const on = !!(thread ? thread[k] : def);
    return (
      <label className="tg" key={k}>
        <span>{label}</span>
        <input type="checkbox" aria-label={label} checked={on} disabled={!thread} onChange={() => onToggle(k, !on)} style={{ display: 'none' }} />
        <i className={`sw2${on ? ' on' : ''}`} />
      </label>
    );
  };
  const act = (a: 'terminal' | 'fresh' | 'stop') => () => { setOpen(false); onAction(a); };
  return (
    <div className="menu" style={{ position: 'relative' }}>
      <button className="btn" title="More" onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <div className="pop">
          <div className="grp">Notify me for this chat</div>
          {sw('notify_need', 'Needs you', 1)}
          {sw('notify_done', 'Done', 1)}
          {sw('sound', 'Sound', 0)}
          <hr />
          {onRename && <div className="it" onClick={() => { setOpen(false); onRename(); }}>Rename</div>}
          {thread?.session_id && <div className="it" onClick={act('terminal')}>Open in terminal</div>}
          {thread?.origin !== 'warp' && <div className="it" title="New chat, same agent and task" onClick={act('fresh')}>Fresh start</div>}
          <label className="it" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Move card to</span>
            <select aria-label="Move card to" value="" onChange={(e) => { setOpen(false); onMove(e.target.value as Col); }}>
              <option value="" disabled>…</option>
              {(['decide', 'doing', 'waiting', 'done'] as Col[]).filter((c) => c !== task.col).map((c) => <option key={c} value={c}>{COL_LABEL[c]}</option>)}
            </select>
          </label>
          <label className="it" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Agent</span>
            <select aria-label="Assign to agent" value={task.agent_id} onChange={(e) => { setOpen(false); onAssign(e.target.value); }}>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          {onPermission && (
            <label className="it" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }} title="Applies to every chat of this agent">
              <span>Permissions</span>
              <select aria-label="Permissions" value={agents.find((a) => a.id === task.agent_id)?.permission_mode ?? 'default'} onChange={(e) => { setOpen(false); onPermission(e.target.value as PermMode); }}>
                {PERM_MODES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
          )}
          <div className="it dim" onClick={act('stop')}>Stop agent</div>
        </div>
      )}
    </div>
  );
}
