// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
afterEach(cleanup);
import { Board } from '../../web/src/Board';
import { NewAgentModal } from '../../web/src/NewAgentModal';
import { AgentSettings } from '../../web/src/AgentSettings';
import { needCount, docTitle, chatTaskFor } from '../../web/src/derive';

const NOW = new Date('2026-11-29T12:00:00Z');
const day = 86400000;
const agents = [
  { id: 'main', name: 'Main', folder: '/Users/me/work', color: '#d97757', brief: 'b', sort: 0, permission_mode: 'default' as const },
  { id: 'kivio', name: 'Kivio', folder: '/Users/me/work/kivio', color: '#9b7bf0', brief: '', sort: 1, permission_mode: 'auto' as const },
];
const T = (o: any) => ({ note: null, follow_up: null, result: null, need_reason: null, need_perm: null, need_agent: null, error: null, created_at: '', updated_at: '', done_at: null, ...o });
const tasks = [
  T({ id: 1, title: 'Acme leads', col: 'doing', agent_id: 'main', need_reason: 'wants to run: crm export' }),
  T({ id: 2, title: 'Vendor A vs B', col: 'doing', agent_id: 'kivio', need_reason: 'pick a video' }),
  T({ id: 3, title: 'Status page fix', col: 'doing', agent_id: 'kivio' }),
  T({ id: 4, title: 'Jobs check', col: 'doing', agent_id: 'main' }),
  T({ id: 5, title: 'Agent Board', col: 'doing', agent_id: 'main' }),
  T({ id: 6, title: 'Old done thing', col: 'done', agent_id: 'main', done_at: new Date(NOW.getTime() - 15 * day).toISOString() }),
  T({ id: 7, title: 'Recent done', col: 'done', agent_id: 'main', done_at: new Date(NOW.getTime() - 2 * day).toISOString() }),
  T({ id: 8, title: 'Telnyx number?', col: 'decide', agent_id: 'main' }),
];
const threads = [
  { id: 1, task_id: 1, session_id: 's1', origin: 'board', state: 'needs_you', notify_need: 1, notify_done: 1, sound: 0, warp_live: 0, updated_at: '' },
  { id: 2, task_id: 3, session_id: 's3', origin: 'board', state: 'working', notify_need: 1, notify_done: 1, sound: 0, warp_live: 0, updated_at: '' },
  { id: 3, task_id: 4, session_id: 's4', origin: 'warp', state: 'idle', notify_need: 1, notify_done: 1, sound: 0, warp_live: 1, updated_at: '' },
];
const props = (o: any = {}) => ({ agents, tasks, threads, now: NOW, search: '', filterAgent: null, selectedId: null, onMove: vi.fn(), onSelect: vi.fn(), onStart: vi.fn(), onAdd: vi.fn(), ...o });

describe('Board', () => {
  it('rings needs-you cards with a tag and their reason', () => {
    render(<Board {...props()} />);
    const card = screen.getByText('Acme leads').closest('.card')!;
    expect(card.className).toContain('attn');
    expect(within(card as HTMLElement).getByText('NEEDS YOU')).toBeTruthy();
    expect(within(card as HTMLElement).getByText(/crm export/)).toBeTruthy();
  });
  it('shows a spinner on working cards and an "in Warp" tag on live Warp cards', () => {
    render(<Board {...props()} />);
    expect(screen.getByText('Status page fix').closest('.card')!.querySelector('.st.working')).toBeTruthy();
    expect(within(screen.getByText('Jobs check').closest('.card') as HTMLElement).getByText('in Warp')).toBeTruthy();
  });
  it('counts needs-you in the Doing header', () => {
    render(<Board {...props()} />);
    expect(screen.getByTestId('col-doing-count').textContent).toBe('2 need you · 5');
  });
  it('hides done cards older than 14 days unless searched for', () => {
    const { rerender } = render(<Board {...props()} />);
    expect(screen.queryByText('Old done thing')).toBeNull();
    expect(screen.getByText('Recent done')).toBeTruthy();
    rerender(<Board {...props({ search: 'old done' })} />);
    expect(screen.getByText('Old done thing')).toBeTruthy();
  });
  it('filters to one agent', () => {
    render(<Board {...props({ filterAgent: 'kivio' })} />);
    expect(screen.queryByText('Acme leads')).toBeNull();
    expect(screen.getByText('Status page fix')).toBeTruthy();
  });
  it('dropping a card on a column moves it as the user', () => {
    const onMove = vi.fn();
    render(<Board {...props({ onMove })} />);
    const card = screen.getByText('Telnyx number?').closest('.card')!;
    const data: Record<string, string> = {};
    const dataTransfer = { setData: (k: string, v: string) => (data[k] = v), getData: (k: string) => data[k], effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.drop(screen.getByTestId('col-doing'), { dataTransfer });
    expect(onMove).toHaveBeenCalledWith(8, 'doing');
  });
  it('has a start button on cards outside Doing', () => {
    const onStart = vi.fn();
    render(<Board {...props({ onStart })} />);
    fireEvent.click(within(screen.getByText('Telnyx number?').closest('.card') as HTMLElement).getByTitle('Start'));
    expect(onStart).toHaveBeenCalledWith(8);
  });
});

describe('In Warp row', () => {
  const wt = [...tasks, T({ id: 20, title: 'Vendor pricing', col: 'doing', agent_id: 'kivio', adopted: 1 }), T({ id: 21, title: 'Duskford rebrand', col: 'doing', agent_id: 'main', adopted: 1 })];
  const wth = [...threads,
    { id: 20, task_id: 20, session_id: 'a', origin: 'warp', state: 'idle', notify_need: 1, notify_done: 1, sound: 0, warp_live: 1, updated_at: '' },
    { id: 21, task_id: 21, session_id: 'b', origin: 'warp', state: 'needs_you', notify_need: 1, notify_done: 1, sound: 0, warp_live: 1, updated_at: '' }] as any[];
  it('keeps adopted Warp sessions out of the columns', () => {
    render(<Board {...props({ tasks: wt, threads: wth })} />);
    expect(screen.queryByText('Vendor pricing')).toBeNull();
    expect(screen.getByTestId('col-doing-count').textContent).toBe('2 need you · 5');
  });


});

describe('folder picker', () => {
  it('Choose… fills "Lives in" from the Mac folder window', async () => {
    const onPickFolder = vi.fn(async () => '/Users/me/work/docs');
    render(<NewAgentModal agents={agents} onCreate={vi.fn()} onClose={vi.fn()} onPickFolder={onPickFolder} />);
    fireEvent.click(screen.getByText('Choose…'));
    expect(onPickFolder).toHaveBeenCalledWith('/Users/me/work/');
    await vi.waitFor(() => expect((screen.getByLabelText('Lives in (folder)') as HTMLInputElement).value).toBe('/Users/me/work/docs'));
  });
  it('a cancelled pick leaves the folder as it was', async () => {
    render(<NewAgentModal agents={agents} onCreate={vi.fn()} onClose={vi.fn()} onPickFolder={vi.fn(async () => null)} />);
    fireEvent.click(screen.getByText('Choose…'));
    await new Promise((r) => setTimeout(r, 0));
    expect((screen.getByLabelText('Lives in (folder)') as HTMLInputElement).value).toBe('/Users/me/work/');
  });
});

describe('column names (11-30)', () => {
  it('reads Up next / Working / On hold / Done', () => {
    render(<Board {...props()} />);
    const heads = ['decide', 'doing', 'waiting', 'done'].map((c) => screen.getByTestId(`col-${c}`).querySelector('h2')!.textContent);
    expect(heads.map((h) => h!.replace(/\s*[\d·].*$/, '').replace(/\d+$/, '').trim())).toEqual(['Up next', 'Working', 'On hold', 'Done']);
  });
});

describe('rename (11-30)', () => {
  it('double-click a card title to rename it; Enter saves, Escape cancels', () => {
    const onRename = vi.fn();
    render(<Board {...props({ onRename })} />);
    fireEvent.doubleClick(screen.getByText('Telnyx number?'));
    const input = screen.getByDisplayValue('Telnyx number?');
    fireEvent.change(input, { target: { value: 'Telnyx: buy the $1 number' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRename).toHaveBeenCalledWith(8, 'Telnyx: buy the $1 number');
    fireEvent.doubleClick(screen.getByText('Jobs check'));
    fireEvent.keyDown(screen.getByDisplayValue('Jobs check'), { key: 'Escape' });
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Jobs check')).toBeTruthy();
  });
});

describe('dismiss (11-30)', () => {
  it('Done cards have a dismiss button and the column a Clear button; dismissed cards hide unless searched', () => {
    const onDismiss = vi.fn(); const onDismissAll = vi.fn();
    const withGone = [...tasks, T({ id: 30, title: 'Old dismissed win', col: 'done', agent_id: 'main', done_at: NOW.toISOString(), dismissed: 1 })];
    const { rerender } = render(<Board {...props({ tasks: withGone, onDismiss, onDismissAll })} />);
    expect(screen.queryByText('Old dismissed win')).toBeNull();
    fireEvent.click(within(screen.getByText('Recent done').closest('.card') as HTMLElement).getByTitle('Dismiss'));
    expect(onDismiss).toHaveBeenCalledWith(7);
    fireEvent.click(within(screen.getByTestId('col-done')).getByText('Clear'));
    expect(onDismissAll).toHaveBeenCalled();
    expect(within(screen.getByText('Telnyx number?').closest('.card') as HTMLElement).queryByTitle('Dismiss')).toBeNull();
    rerender(<Board {...props({ tasks: withGone, onDismiss, onDismissAll, search: 'dismissed win' })} />);
    expect(screen.getByText('Old dismissed win')).toBeTruthy();
  });
});

describe('permissions in New agent (11-30)', () => {
  it('offers Ask me / Auto / Full access, Auto preselected, and sends the choice', async () => {
    const onCreate = vi.fn();
    render(<NewAgentModal agents={agents} onCreate={onCreate} onClose={vi.fn()} />);
    expect((screen.getByLabelText(/^Auto/) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByLabelText(/^Full access/));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ops' } });
    fireEvent.click(screen.getByText('Create agent'));
    await vi.waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Ops', permissionMode: 'bypassPermissions' })));
  });
});

describe('empty board', () => {
  it('asks for an agent before a task can be added', () => {
    render(<Board {...props({ agents: [], tasks: [], threads: [] })} />);
    expect(screen.queryByText('+ Add task')).toBeNull();
    expect(screen.getAllByText('Create an agent first (+ New agent)').length).toBeGreaterThan(0);
  });
});

describe('warp cards', () => {
  it('C1: a Warp card outside Doing has no Start button', () => {
    const th2 = [...threads, { id: 9, task_id: 8, session_id: 'w', origin: 'warp', state: 'idle', notify_need: 1, notify_done: 1, sound: 0, warp_live: 1, updated_at: '' }];
    render(<Board {...props({ threads: th2 })} />);
    expect(within(screen.getByText('Telnyx number?').closest('.card') as HTMLElement).queryByTitle('Start')).toBeNull();
  });
});

describe('derive', () => {
  it('counts needs and builds the tab title', () => {
    expect(needCount(tasks as any)).toBe(2);
    expect(docTitle(2)).toBe('(2) Agent Board');
    expect(docTitle(0)).toBe('Agent Board');
  });
});

describe('chatTaskFor (11-30: clicking an agent opens its chat)', () => {
  it('picks the agent card that needs you, else its latest open card, else none', () => {
    expect(chatTaskFor('kivio', tasks as any)).toBe(2);
    expect(chatTaskFor('main', tasks.filter((t: any) => t.id !== 1) as any)).toBe(8);
    expect(chatTaskFor('nobody', tasks as any)).toBeNull();
  });
});

describe('NewAgentModal', () => {
  it('fades taken colours, never offers amber, and preselects the first free one', () => {
    render(<NewAgentModal agents={agents} onCreate={vi.fn()} onClose={vi.fn()} />);
    const sw = screen.getAllByTestId('swatch');
    expect(sw.find((s) => s.dataset.color === '#d97757')!.className).toContain('taken');
    expect(sw.some((s) => s.dataset.color === '#f0a43a')).toBe(false);
    expect(sw.find((s) => s.className.includes('on'))!.dataset.color).toBe('#2bb3a3');
  });
});

describe('AgentSettings', () => {
  it('saves edited brief', () => {
    const onSave = vi.fn();
    render(<AgentSettings agent={agents[0]} agents={agents} onSave={onSave} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Brief'), { target: { value: 'new brief' } });
    fireEvent.click(screen.getByText('Save'));
    expect(onSave).toHaveBeenCalledWith('main', expect.objectContaining({ brief: 'new brief' }));
  });
});
