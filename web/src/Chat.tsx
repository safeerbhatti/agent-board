import { useEffect, useRef, useState } from 'react';
import type { Agent, Task, Thread, ChatItem, Col } from './types';
import type { Bus } from './bus';
import { appendItem } from '../../shared/chat';
import { api } from './api';
import { ChatMenu } from './ChatMenu';
import { statusOf } from './derive';
import { safeMarkdown } from './markdown';
import { EditableTitle } from './EditableTitle';
import { Avatar, stClass } from './Sidebar';
import { COL_LABEL } from '../../shared/cols';

type Approval = { approvalId: string; tool: string; summary: string; detail: string; alwaysRules: string[] };
type Props = { task: Task | null; agents: Agent[]; threads: Thread[]; bus?: Bus; onError: (msg: string) => void; newChatAgent?: string | null; onCreated?: (taskId: number) => void };
type ChatReply = { items: ChatItem[]; total: number; approvals: Approval[] };

const tilde = (p: string) => p.replace(/^\/Users\/[^/]+/, '~');

export function ChatPanel({ task, agents, threads, bus, onError, newChatAgent, onCreated }: Props) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [oldest, setOldest] = useState(0);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [text, setText] = useState('');
  // Each chat keeps its own unsent draft, so text typed for one agent never follows you into another chat.
  const drafts = useRef(new Map<string, string>());
  const draftKey = task ? `t${task.id}` : `n${newChatAgent ?? ''}`;
  const lastKey = useRef(draftKey);
  const textRef = useRef(text); textRef.current = text;
  useEffect(() => {
    if (lastKey.current === draftKey) return;
    drafts.current.set(lastKey.current, textRef.current);
    lastKey.current = draftKey;
    setText(drafts.current.get(draftKey) ?? '');
  }, [draftKey]);
  const [renaming, setRenaming] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const thread = task ? threads.find((t) => t.task_id === task.id) : undefined;
  const agent = task ? agents.find((a) => a.id === task.agent_id) : undefined;
  const fail = (e: unknown) => onError((e as Error).message);

  const load = (id: number) => api<ChatReply>('GET', `/api/tasks/${id}/chat?limit=200`).then((r) => {
    setItems(r.items); setOldest(r.total - r.items.length); setApprovals(r.approvals ?? []);
  }).catch(fail);

  useEffect(() => { setItems([]); setApprovals([]); setOldest(0); if (task) load(task.id); }, [task?.id, thread?.session_id]);

  const cur = useRef({ id: task?.id, warp: thread?.origin === 'warp' });
  cur.current = { id: task?.id, warp: thread?.origin === 'warp' };
  useEffect(() => bus?.on((ev) => {
    const id = cur.current.id;
    if (id == null) return;
    if (ev.type === 'chat' && ev.taskId === id) setItems((p) => appendItem(p, ev.item));
    if (ev.type === 'approval' && ev.taskId === id) setApprovals((p) => [...p.filter((a) => a.approvalId !== ev.approvalId), ev]);
    if (ev.type === 'approval-done' && ev.taskId === id) setApprovals((p) => p.filter((a) => a.approvalId !== ev.approvalId));
    if (ev.type === 'refresh' && cur.current.warp) load(id);
  }), [bus]);

  // Belt and braces: whenever the card says an approval is waiting, fetch it.
  useEffect(() => {
    if (task?.need_perm) api<ChatReply>('GET', `/api/tasks/${task.id}/chat?limit=1`).then((r) => setApprovals(r.approvals ?? [])).catch(() => {});
  }, [task?.id, task?.need_perm]);

  useEffect(() => { bottom.current?.scrollIntoView?.({ block: 'end' }); }, [items.length, approvals.length]);

  if (!task) {
    const na = agents.find((a) => a.id === newChatAgent);
    if (!na) return <section className="chat"><div className="empty center">Pick a chat on the left, or press ⌘K.</div></section>;
    const start = () => {
      const t = text.trim();
      if (!t) return;
      setText('');
      api<Task>('POST', '/api/tasks', { title: t.slice(0, 80), agent: na.id, col: 'doing' })
        .then((created) => { onCreated?.(created.id); return api('POST', `/api/tasks/${created.id}/send`, { text: t }); }).catch(fail);
    };
    return (
      <section className="chat" style={{ ['--c' as any]: na.color }}>
        <div className="ch-head">
          <Avatar agent={na} size="lg" />
          <div className="who"><b>{na.name}</b><span className="mono">{tilde(na.folder)}</span></div>
          <div className="title">New chat</div>
        </div>
        <div className="msgs"><div className="col"><div className="empty">Tell {na.name} what to do. Your first message becomes a card in Working.</div></div></div>
        <Composer agentName={na.name} text={text} setText={setText} onSend={start} autoFocus
          hint={`Sending creates a card in Working and starts ${na.name}.`} />
      </section>
    );
  }

  const readOnly = thread?.origin === 'warp';
  const send = () => {
    const t = text.trim();
    if (!t || readOnly) return;
    setText('');
    setItems((p) => appendItem(p, { kind: 'you', text: t }));
    api('POST', `/api/tasks/${task.id}/send`, { text: t }).catch(fail);
  };
  const answer = (a: Approval, decision: 'allow' | 'deny' | 'always') =>
    api('POST', `/api/tasks/${task.id}/approval/${a.approvalId}`, { decision }).then(() => setApprovals((p) => p.filter((x) => x.approvalId !== a.approvalId))).catch(fail);
  const earlier = () => api<ChatReply>('GET', `/api/tasks/${task.id}/chat?before=${oldest}&limit=200`).then((r) => {
    setItems((p) => [...r.items, ...p]); setOldest(Math.max(0, oldest - r.items.length));
  }).catch(fail);
  const move = (col: Col) => api('POST', `/api/tasks/${task.id}/move`, { col, by: 'user' }).catch(fail);
  const st = statusOf(task, thread);
  // Consecutive agent items share one tile (the first of the run shows it).
  const ai = (key: string | number, children: React.ReactNode, cont = false) => (
    <div key={key} className={`ai rise${cont ? ' cont' : ''}`}><Avatar agent={agent} /><div className="body">{children}</div></div>
  );
  const cont = (i: number) => i > 0 && items[i - 1].kind !== 'you';
  const lastAgent = items.length > 0 && items[items.length - 1].kind !== 'you';

  return (
    <section className="chat" style={{ ['--c' as any]: agent?.color }}>
      <div className="ch-head">
        <Avatar agent={agent} size="lg" />
        <div className="who"><b>{agent?.name ?? task.agent_id}</b>
          <span className="mono">{agent ? tilde(agent.folder) : ''}{thread?.session_id ? ` · ${thread.session_id.slice(0, 8)}` : ''}</span></div>
        <div className="title" onDoubleClick={() => setRenaming(true)} title="Double-click to rename">
          {renaming ? (
            <EditableTitle title={task.title} editing onDone={() => setRenaming(false)}
              onSave={(title) => api('PATCH', `/api/tasks/${task.id}`, { title }).catch(fail)} />
          ) : task.title}
        </div>
        <label className="pillbtn colpick" title="Move this card">
          <span className={`st ${stClass(st)}`} />
          <select aria-label="Card column" value={task.col} onChange={(e) => move(e.target.value as Col)}>
            {(Object.keys(COL_LABEL) as Col[]).map((c) => <option key={c} value={c}>{COL_LABEL[c]}</option>)}
          </select>
        </label>
        <ChatMenu task={task} thread={thread} agents={agents} onRename={() => setRenaming(true)}
          onPermission={(permission_mode) => api('PATCH', `/api/agents/${task.agent_id}`, { permission_mode }).catch(fail)}
          onToggle={(k, v) => thread && api('PATCH', `/api/threads/${thread.id}`, { [k]: v }).catch(fail)}
          onAction={(a) => api('POST', a === 'terminal' ? `/api/threads/${task.id}/terminal` : `/api/tasks/${task.id}/${a}`).catch(fail)}
          onMove={move}
          onAssign={(agentId) => (thread?.origin === 'warp' && thread.session_id
            ? api('PATCH', `/api/warp/${thread.session_id}`, { agent: agentId })
            : api('PATCH', `/api/tasks/${task.id}`, { agent: agentId })).catch(fail)} />
      </div>
      <div className="msgs">
        <div className="col">
          {oldest > 0 && <button className="btn ghost" onClick={earlier}>Load earlier</button>}
          {items.length === 0 && !approvals.length && <div className="empty">{thread ? 'No messages yet.' : 'Not started. Press ▶ on the card, or type below.'}</div>}
          {items.map((it, i) =>
            it.kind === 'tools' ? ai(i, <details className="tools"><summary>{it.summary}</summary><pre>{it.lines.join('\n')}</pre></details>, cont(i))
              : it.kind === 'you' ? <div key={i} className="me rise">{it.text}</div>
                : ai(i, <div className="md" dangerouslySetInnerHTML={{ __html: safeMarkdown(it.text) }} />, cont(i)))}
          {st === 'working' && !approvals.length && ai('think', <div className="thinking"><span className="st work" /><span className="breathe">Working…</span></div>, lastAgent)}
          {task.need_agent && !approvals.length && ai('ask', (
            <div className="ask">
              <div className="t"><span className="st need" /><b>{agent?.name ?? 'The agent'} is asking you</b></div>
              <div className="md" dangerouslySetInnerHTML={{ __html: safeMarkdown(task.need_agent) }} />
              <div className="hint">Reply below; your answer clears the flag.</div>
            </div>
          ))}
          {approvals.map((a) => ai(a.approvalId, (
            <div className="ask">
              <div className="t"><span className="st need" /><b>{agent?.name} wants to run this.</b> <span className="tool">{a.tool}</span></div>
              <code className="mono">{a.detail}</code>
              <div className="row">
                <button className="btn pri" onClick={() => answer(a, 'allow')}>Approve</button>
                <button className="btn" onClick={() => answer(a, 'deny')}>Deny</button>
                {a.alwaysRules.length > 0 && <button className="btn" title={`Saves: ${a.alwaysRules.join(', ')}`} onClick={() => answer(a, 'always')}>Always allow this</button>}
              </div>
              <div className="hint">
                {a.alwaysRules.length > 0 ? `Always allow saves: ${a.alwaysRules.join(', ')}` : "This one can't be saved as an always-allow rule (several commands chained together, or it leaves the project folder). Approve runs it once."}
              </div>
            </div>
          )))}
          <div ref={bottom} />
        </div>
      </div>
      {readOnly && !thread?.takeover_pending && (
        <div className="takeover"><button className="btn" onClick={() => api<{ pending?: boolean }>('POST', `/api/threads/${task.id}/takeover`)
          .then((r) => { if (r?.pending) onError('Close it in Warp and it moves to the board.'); }).catch(fail)}>Take over</button></div>
      )}
      <Composer agentName={agent?.name ?? 'agent'} text={text} setText={setText} onSend={send} disabled={readOnly}
        placeholder={readOnly ? (thread?.takeover_pending ? 'Moves to the board when you close it in Warp' : thread?.warp_live ? 'Open in Warp: read-only here' : 'Warp tab closed: read-only until you take over') : undefined}
        hint={readOnly ? 'Take over moves this chat to the board (once the Warp tab is closed).' : 'Enter to send · Shift+Enter for a new line'} />
    </section>
  );
}

function Composer({ agentName, text, setText, onSend, disabled, placeholder, hint, autoFocus }: {
  agentName: string; text: string; setText: (t: string) => void; onSend: () => void; disabled?: boolean; placeholder?: string; hint: string; autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 220)}px`; } }, [text]);
  return (
    <div className="composer">
      <div className={`box${disabled ? ' off' : ''}`}>
        <textarea ref={ref} rows={1} autoFocus={autoFocus} value={text} disabled={disabled} placeholder={placeholder ?? `Message ${agentName}…`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); } }} />
        <div className="row"><span className="hint">{hint}</span><span className="sp" />
          <button className="send" title="Send" disabled={disabled || !text.trim()} onClick={onSend}>↑</button></div>
      </div>
    </div>
  );
}
