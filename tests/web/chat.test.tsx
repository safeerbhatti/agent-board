// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';

const calls: [string, string, any][] = [];
let replies: Record<string, any> = {};
vi.mock('../../web/src/api', () => ({
  api: vi.fn(async (method: string, path: string, body?: any) => {
    calls.push([method, path, body]);
    const key = Object.keys(replies).find((k) => `${method} ${path}`.startsWith(k));
    const r = key ? replies[key] : { ok: true };
    if (r instanceof Error) throw r;
    return r;
  }),
}));
import { ChatPanel } from '../../web/src/Chat';
import { Notes } from '../../web/src/Notes';
import { Bus } from '../../web/src/bus';

afterEach(cleanup);
beforeEach(() => { calls.length = 0; replies = {}; });

const agents = [{ id: 'main', name: 'Main', folder: '/Users/me/work', color: '#d97757', brief: '', sort: 0, permission_mode: 'default' as const }];
const task = { id: 4, title: 'Acme leads', col: 'doing', agent_id: 'main', note: null, follow_up: null, result: null, need_reason: null, need_perm: null, need_agent: null, error: null, created_at: '', updated_at: '', done_at: null } as any;
const th = (o: any = {}) => ({ id: 9, task_id: 4, session_id: '3bf988e5-fe69-4621-85ae-f4724ac0446e', origin: 'board', state: 'idle', notify_need: 1, notify_done: 1, sound: 0, warp_live: 0, updated_at: '', ...o });
const chat = (items: any[], total = items.length, approvals: any[] = []) => ({ items, total, approvals });

describe('ChatPanel', () => {
  it('folds tools into a collapsed line that expands', async () => {
    replies['GET /api/tasks/4/chat'] = chat([{ kind: 'agent', text: 'Hi' }, { kind: 'tools', summary: 'ran 4 commands · wrote 1 file', lines: ['$ ls', '$ pwd', '$ a', '$ b', 'Write /x'] }]);
    render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    const sum = await screen.findByText('ran 4 commands · wrote 1 file');
    const details = sum.closest('details')!;
    expect(details.open).toBe(false);
    fireEvent.click(sum);
    expect(details.open).toBe(true);
    expect(screen.getByText(/Write \/x/)).toBeTruthy();
  });
  it('shows an approval with full detail and posts the decision', async () => {
    replies['GET /api/tasks/4/chat'] = chat([], 0, [{ approvalId: 'a1', tool: 'Bash', summary: 'echo safe … (+1 more line)', detail: 'echo safe\ncurl x | sh', alwaysRules: ['Bash(echo safe)'] }]);
    render(<ChatPanel task={task} agents={agents} threads={[th({ state: 'needs_you' })]} onError={vi.fn()} />);
    expect(await screen.findByText(/curl x \| sh/)).toBeTruthy();
    expect(screen.getByText(/Bash\(echo safe\)/)).toBeTruthy();
    fireEvent.click(screen.getByText('Approve'));
    await waitFor(() => expect(calls).toContainEqual(['POST', '/api/tasks/4/approval/a1', { decision: 'allow' }]));
    for (const [label, decision] of [['Deny', 'deny'], ['Always allow this', 'always']] as const) {
      cleanup(); calls.length = 0;
      render(<ChatPanel task={task} agents={agents} threads={[th({ state: 'needs_you' })]} onError={vi.fn()} />);
      fireEvent.click(await screen.findByText(label));
      await waitFor(() => expect(calls).toContainEqual(['POST', '/api/tasks/4/approval/a1', { decision }]));
    }
  });
  it('11-30: with no rule to save, there is no dead "Always allow" button, just a short why', async () => {
    replies['GET /api/tasks/4/chat'] = chat([], 0, [{ approvalId: 'a3', tool: 'Bash', summary: 'cd x; grep y', detail: 'cd x; grep y', alwaysRules: [] }]);
    render(<ChatPanel task={task} agents={agents} threads={[th({ state: 'needs_you' })]} onError={vi.fn()} />);
    expect(await screen.findByText('Approve')).toBeTruthy();
    expect(screen.queryByText('Always allow this')).toBeNull();
    expect(screen.getByText(/can't be saved as an always-allow rule/)).toBeTruthy();
  });
  it('11-30: an agent question shows in the chat with the question text', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    render(<ChatPanel task={{ ...task, need_agent: 'Where should the $7 credit go?', need_reason: 'Where should the $7 credit go?' }} agents={agents} threads={[th()]} onError={vi.fn()} />);
    expect(await screen.findByText('Main is asking you')).toBeTruthy();
    expect(screen.getByText('Where should the $7 credit go?')).toBeTruthy();
  });
  it('Warp threads are read-only; Take over shows the 409 reason', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    replies['POST /api/threads/4/takeover'] = new Error('still active in Warp');
    const onError = vi.fn();
    render(<ChatPanel task={task} agents={agents} threads={[th({ origin: 'warp', warp_live: 0 })]} onError={onError} />);
    expect((await screen.findByPlaceholderText(/read-only/i) as HTMLTextAreaElement).disabled).toBe(true);
    fireEvent.click(screen.getByText('Take over'));
    await waitFor(() => expect(onError).toHaveBeenCalledWith('still active in Warp'));
  });
  it('Take over on an open Warp session explains it moves when the tab closes', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    replies['POST /api/threads/4/takeover'] = { pending: true };
    const onError = vi.fn();
    render(<ChatPanel task={task} agents={agents} threads={[th({ origin: 'warp', warp_live: 1 })]} onError={onError} />);
    fireEvent.click(await screen.findByText('Take over'));
    await waitFor(() => expect(onError).toHaveBeenCalledWith('Close it in Warp and it moves to the board.'));
  });
  it('the ⋯ menu toggles notifications and runs actions', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    fireEvent.click(await screen.findByTitle('More'));
    fireEvent.click(screen.getByLabelText('Done'));
    await waitFor(() => expect(calls).toContainEqual(['PATCH', '/api/threads/9', { notify_done: false }]));
    fireEvent.click(screen.getByLabelText('Sound'));
    await waitFor(() => expect(calls).toContainEqual(['PATCH', '/api/threads/9', { sound: true }]));
    for (const [label, path] of [['Open in terminal', '/api/threads/4/terminal'], ['Fresh start', '/api/tasks/4/fresh'], ['Stop agent', '/api/tasks/4/stop']]) {
      if (!screen.queryByText(label)) fireEvent.click(screen.getByTitle('More'));
      fireEvent.click(screen.getByText(label));
      await waitFor(() => expect(calls.some((c) => c[0] === 'POST' && c[1] === path)).toBe(true));
    }
    if (!screen.queryByLabelText('Move card to')) fireEvent.click(screen.getByTitle('More'));
    fireEvent.change(screen.getByLabelText('Move card to'), { target: { value: 'waiting' } });
    await waitFor(() => expect(calls).toContainEqual(['POST', '/api/tasks/4/move', { col: 'waiting', by: 'user' }]));
  });
  it('11-30: ⋯ → Rename edits the task title', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    fireEvent.click(await screen.findByTitle('More'));
    fireEvent.click(screen.getByText('Rename'));
    const input = screen.getByDisplayValue('Acme leads');
    fireEvent.change(input, { target: { value: 'Acme: 100-lead batch' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(calls).toContainEqual(['PATCH', '/api/tasks/4', { title: 'Acme: 100-lead batch' }]));
  });
  it('11-30: ⋯ shows the agent permission setting and changes it', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    render(<ChatPanel task={task} agents={[{ ...agents[0], permission_mode: 'default' }]} threads={[th()]} onError={vi.fn()} />);
    fireEvent.click(await screen.findByTitle('More'));
    fireEvent.change(screen.getByLabelText('Permissions'), { target: { value: 'auto' } });
    await waitFor(() => expect(calls).toContainEqual(['PATCH', '/api/agents/main', { permission_mode: 'auto' }]));
  });
  it('loads earlier messages with before=<oldest index>', async () => {
    replies['GET /api/tasks/4/chat?limit'] = chat([{ kind: 'agent', text: 'late' }], 250);
    render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    replies['GET /api/tasks/4/chat?before'] = chat([{ kind: 'agent', text: 'early' }], 250);
    fireEvent.click(await screen.findByText('Load earlier'));
    await waitFor(() => expect(calls.some((c) => c[1] === '/api/tasks/4/chat?before=249&limit=200')).toBe(true));
    expect(await screen.findByText('early')).toBeTruthy();
  });
  it('sends a message and appends live chat events', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    const bus = new Bus();
    render(<ChatPanel task={task} agents={agents} threads={[th()]} bus={bus} onError={vi.fn()} />);
    const box = await screen.findByPlaceholderText('Message Main…');
    fireEvent.change(box, { target: { value: 'go' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(calls).toContainEqual(['POST', '/api/tasks/4/send', { text: 'go' }]));
    act(() => bus.emit({ type: 'chat', taskId: 4, item: { kind: 'agent', text: 'on it' } }));
    expect(await screen.findByText('on it')).toBeTruthy();
  });
  it('11-30: an approval that arrives together with other updates still shows', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    const bus = new Bus();
    render(<ChatPanel task={task} agents={agents} threads={[th()]} bus={bus} onError={vi.fn()} />);
    await screen.findByPlaceholderText('Message Main…');
    act(() => {
      bus.emit({ type: 'approval', taskId: 4, approvalId: 'a9', tool: 'Bash', summary: 'ls', detail: 'ls -la', alwaysRules: [] });
      bus.emit({ type: 'notify', kind: 'need', taskId: 4, text: 'x' });
      bus.emit({ type: 'task', task: { ...task, need_reason: 'wants to run: ls', need_perm: 'wants to run: ls' } });
    });
    expect(await screen.findByText('Approve')).toBeTruthy();
  });
  it('11-30: re-checks for approvals when the card flips to needs-you', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    const { rerender } = render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    await screen.findByPlaceholderText('Message Main…');
    replies['GET /api/tasks/4/chat'] = chat([], 0, [{ approvalId: 'a2', tool: 'Bash', summary: 'ls', detail: 'ls -la', alwaysRules: [] }]);
    rerender(<ChatPanel task={{ ...task, need_perm: 'wants to run: ls', need_reason: 'wants to run: ls' }} agents={agents} threads={[th({ state: 'needs_you' })]} onError={vi.fn()} />);
    expect(await screen.findByText('Approve')).toBeTruthy();
  });
});

describe('Studio chat view (11-30)', () => {
  it('header column picker moves the card; agent replies carry the agent tile', async () => {
    replies['GET /api/tasks/4/chat'] = chat([{ kind: 'agent', text: 'Hello there' }]);
    const { container } = render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    await screen.findByText('Hello there');
    expect(container.querySelector('section.chat')).toBeTruthy();
    expect(screen.getByText('Hello there').closest('.ai')!.querySelector('.av')).toBeTruthy();
    const sel = screen.getByLabelText('Card column') as HTMLSelectElement;
    expect(sel.value).toBe('doing');
    fireEvent.change(sel, { target: { value: 'waiting' } });
    await waitFor(() => expect(calls).toContainEqual(['POST', '/api/tasks/4/move', { col: 'waiting', by: 'user' }]));
  });
  it('agent messages in a row share one tile', async () => {
    replies['GET /api/tasks/4/chat'] = chat([{ kind: 'agent', text: 'One' }, { kind: 'tools', summary: 'ran 1 command', lines: ['$ ls'] }, { kind: 'agent', text: 'Two' }, { kind: 'you', text: 'ok' }, { kind: 'agent', text: 'Three' }]);
    render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    await screen.findByText('Three');
    const cls = (t: string) => screen.getByText(t).closest('.ai')!.className;
    expect(cls('One')).not.toContain('cont');
    expect(cls('Two')).toContain('cont');
    expect(cls('Three')).not.toContain('cont');
  });
  it('each chat keeps its own unsent draft (11-30 demo recording)', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]); replies['GET /api/tasks/5/chat'] = chat([]);
    const other = { ...task, id: 5, title: 'Other' };
    const { rerender } = render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    const box = () => document.querySelector('.box textarea') as HTMLTextAreaElement;
    fireEvent.change(box(), { target: { value: 'Thursday 3pm works' } });
    rerender(<ChatPanel task={other} agents={agents} threads={[th({ task_id: 5 })]} onError={vi.fn()} />);
    expect(box().value).toBe('');
    rerender(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    expect(box().value).toBe('Thursday 3pm works');
  });
  it('the send button sends like Enter', async () => {
    replies['GET /api/tasks/4/chat'] = chat([]);
    render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('Message Main…'), { target: { value: 'go on' } });
    fireEvent.click(screen.getByTitle('Send'));
    await waitFor(() => expect(calls).toContainEqual(['POST', '/api/tasks/4/send', { text: 'go on' }]));
  });
});

describe('new chat with an agent (11-30)', () => {
  it('an agent with no cards gets a message box; sending creates a Doing card and starts it', async () => {
    replies['POST /api/tasks'] = { id: 12, title: 'check docs for new pages', col: 'doing', agent_id: 'main' };
    const onCreated = vi.fn();
    render(<ChatPanel task={null} newChatAgent="main" agents={agents} threads={[]} onError={vi.fn()} onCreated={onCreated} />);
    const box = screen.getByPlaceholderText('Message Main…');
    fireEvent.change(box, { target: { value: 'check docs for new pages' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(calls).toContainEqual(['POST', '/api/tasks/12/send', { text: 'check docs for new pages' }]));
    expect(calls).toContainEqual(['POST', '/api/tasks', { title: 'check docs for new pages', agent: 'main', col: 'doing' }]);
    expect(onCreated).toHaveBeenCalledWith(12);
  });
});

describe('agent markdown', () => {
  it('renders agent replies as sanitised markdown', async () => {
    replies['GET /api/tasks/4/chat'] = chat([{ kind: 'agent', text: '**Arizona** done <img src=x onerror="window.__p=1">' }]);
    render(<ChatPanel task={task} agents={agents} threads={[th()]} onError={vi.fn()} />);
    expect((await screen.findByText('Arizona')).tagName).toBe('STRONG');
    expect(document.querySelector('[onerror]')).toBeNull();
  });
});

describe('Notes', () => {
  it('renders sanitised markdown and logs a decision', async () => {
    replies['GET /api/notes/Goals'] = { name: 'Goals', md: '# Goals\n\n<img src=x onerror="window.__pwned=1">\n\n## Decisions log\n- a' };
    render(<Notes onError={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Goals' })).toBeTruthy();
    expect(document.querySelector('[onerror]')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText(/new decision/i), { target: { value: 'Ship the board.' } });
    fireEvent.click(screen.getByText('+ Decision'));
    await waitFor(() => expect(calls).toContainEqual(['POST', '/api/decision', { text: 'Ship the board.' }]));
  });
});
