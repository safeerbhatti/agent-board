import { useCallback, useEffect, useRef, useState } from 'react';
import type { Agent, Task, Thread, Col } from './types';
import { api, connect } from './api';
import { Board } from './Board';
import { Sidebar } from './Sidebar';
import { NewAgentModal } from './NewAgentModal';
import { AgentSettings } from './AgentSettings';
import { needCount, docTitle, runningCount, initialChat } from './derive';
import { ChatPanel } from './Chat';
import { Notes } from './Notes';
import { CommandK, isTypingTarget } from './CommandK';
import { notifyBrowser, askNotifyPermission } from './notifications';
import { Bus } from './bus';

type State = { agents: Agent[]; tasks: Task[]; threads: Thread[] };
type View = 'chat' | 'board' | 'notes';
const upsert = <T extends { id: number }>(list: T[], item: T) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);
const STORE = 'board.chat';
const stored = () => { const v = Number(localStorage.getItem(STORE)); return Number.isFinite(v) && v > 0 ? v : null; };

export function App() {
  const [s, setS] = useState<State>({ agents: [], tasks: [], threads: [] });
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<View>('chat');
  const [selected, setSelected] = useState<number | null>(null);
  const [filterAgent, setFilterAgent] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [newAgent, setNewAgent] = useState(false);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [palette, setPalette] = useState(false);
  const [toast, setToast] = useState('');
  const [bus] = useState(() => new Bus());
  const [newChatAgent, setNewChatAgent] = useState<string | null>(null);
  const [booted, setBooted] = useState(false); // no crossfade for the first view

  const reload = useCallback(() => api<State>('GET', '/api/state').then((st) => { setS(st); setLoaded(true); }).catch((e) => setToast(e.message)), []);
  const flash = (text: string) => { setToast(text); setTimeout(() => setToast(''), 6000); };

  const openChat = (id: number) => { setSelected(id); setNewChatAgent(null); setView('chat'); localStorage.setItem(STORE, String(id)); };
  const newChat = (agentId: string) => { setSelected(null); setNewChatAgent(agentId); setView('chat'); };
  const openRef = useRef(openChat);
  openRef.current = openChat;

  useEffect(() => {
    askNotifyPermission();
    return connect((ev) => {
      bus.emit(ev);
      if (ev.type === 'task') setS((p) => ({ ...p, tasks: upsert(p.tasks, ev.task) }));
      else if (ev.type === 'thread') setS((p) => ({ ...p, threads: upsert(p.threads, ev.thread) }));
      else if (ev.type === 'refresh') reload();
      else if (ev.type === 'toast') flash(ev.text);
      else if (ev.type === 'notify') setS((p) => { notifyBrowser(ev, p.threads.find((t) => t.task_id === ev.taskId), (id) => openRef.current(id)); return p; });
    }, reload);
  }, [reload]);

  // First load: open what needs you, else the last chat, else the board.
  const started = useRef(false);
  useEffect(() => {
    if (!loaded || started.current) return;
    started.current = true;
    const id = initialChat(s.tasks, stored());
    if (id) setSelected(id); else setView('board');
    requestAnimationFrame(() => requestAnimationFrame(() => setBooted(true)));
  }, [loaded]);

  useEffect(() => { document.title = docTitle(needCount(s.tasks)); }, [s.tasks]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'k') { e.preventDefault(); setPalette((x) => !x); }
      else if (k === 'b' && !isTypingTarget(document.activeElement)) { e.preventDefault(); setView((v) => (v === 'board' ? 'chat' : 'board')); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const run = (p: Promise<unknown>) => p.catch((e) => flash(e.message));
  const onMove = (id: number, col: Col) => run(api('POST', `/api/tasks/${id}/move`, { col, by: 'user' }));
  const onStart = (id: number) => { openChat(id); run(api('POST', `/api/tasks/${id}/start`)); };
  const onAdd = (col: Col, title: string, agentId: string) => run(api('POST', '/api/tasks', { title, agent: agentId, col }).then((t: Task) => { if (col === 'doing') onStart(t.id); }));
  const pickFolder = (start: string) => api<{ path?: string; error?: string }>('POST', '/api/pick-folder', { start })
    .then((r) => { if (r.error) flash(r.error); return r.path ?? null; }).catch((e) => { flash(e.message); return null; });
  const selectedTask = s.tasks.find((t) => t.id === selected) ?? null;
  const running = runningCount(s.threads);

  return (
    <div className="app">
      <Sidebar agents={s.agents} tasks={s.tasks} threads={s.threads} selectedId={selected} view={view} running={running}
        onOpen={openChat} onNewChat={newChat} onNewAgent={() => setNewAgent(true)} onSettings={setSettingsFor} onPalette={() => setPalette(true)}
        onView={(v) => setView((cur) => (cur === v ? 'chat' : v))}
        onReorder={(ids) => { setS((p) => ({ ...p, agents: ids.map((id) => p.agents.find((a) => a.id === id)!).filter(Boolean) })); run(api('PUT', '/api/agents/order', { ids })); }} />
      <main className={`main${booted ? '' : ' boot'}`}>
        <section className={`view${view === 'chat' ? ' on' : ''}`}>
          <ChatPanel task={selectedTask} agents={s.agents} threads={s.threads} bus={bus} onError={flash} newChatAgent={newChatAgent}
            onCreated={(id) => openChat(id)} />
        </section>
        <section className={`view${view === 'board' ? ' on' : ''}`}>
          <Board agents={s.agents} tasks={s.tasks} threads={s.threads} now={new Date()} search={search} filterAgent={filterAgent}
            selectedId={selected} onMove={onMove} onSelect={openChat} onStart={onStart} onAdd={onAdd}
            onFilter={setFilterAgent} onSearch={setSearch}
            onRename={(id, title) => run(api('PATCH', `/api/tasks/${id}`, { title }))}
            onDismiss={(id) => run(api('POST', `/api/tasks/${id}/dismiss`))}
            onDismissAll={() => run(api('POST', '/api/done/dismiss', filterAgent ? { agent: filterAgent } : {}))} />
        </section>
        <section className={`view${view === 'notes' ? ' on' : ''}`}>
          {view === 'notes' && <Notes onError={flash} />}
        </section>
      </main>
      {palette && <CommandK agents={s.agents} tasks={s.tasks} onOpen={openChat} onNewChat={newChat} onClose={() => setPalette(false)} />}
      {newAgent && <NewAgentModal onPickFolder={pickFolder} agents={s.agents} onClose={() => setNewAgent(false)} onCreate={async (a) => {
        const agent = await api<Agent>('POST', '/api/agents', { name: a.name, folder: a.folder, color: a.color, permissionMode: a.permissionMode });
        await reload();
        if (a.firstMessage) {
          const t = await api<Task>('POST', '/api/tasks', { title: a.firstMessage.slice(0, 80), agent: agent.id, col: 'decide' });
          openChat(t.id);
          await api('POST', `/api/tasks/${t.id}/send`, { text: a.firstMessage });
        } else newChat(agent.id);
      }} />}
      {settingsFor && <AgentSettings onPickFolder={pickFolder} agent={s.agents.find((a) => a.id === settingsFor)!} agents={s.agents} onClose={() => setSettingsFor(null)}
        onSave={async (id, patch) => { await api('PATCH', `/api/agents/${id}`, patch); await reload(); }} />}
      {toast && <div className="toast" onClick={() => setToast('')}>{toast}</div>}
    </div>
  );
}
