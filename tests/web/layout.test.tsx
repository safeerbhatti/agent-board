// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
afterEach(cleanup);
import { sidebarGroups, initialChat } from '../../web/src/derive';
import { Sidebar, Avatar } from '../../web/src/Sidebar';
import { Board } from '../../web/src/Board';
import { CommandK, isTypingTarget } from '../../web/src/CommandK';

export const agents3 = [
  { id: 'main', name: 'Main', folder: '/Users/me/work', color: '#d97757', brief: '', sort: 0, permission_mode: 'default' as const },
  { id: 'kivio', name: 'Kivio', folder: '/k', color: '#9b7bf0', brief: '', sort: 1, permission_mode: 'auto' as const },
  { id: 'docs', name: 'Docs', folder: '/b', color: '#2bb3a3', brief: '', sort: 2, permission_mode: 'auto' as const },
];
const T = (o: any) => ({ note: null, follow_up: null, result: null, need_reason: null, need_perm: null, need_agent: null, error: null, created_at: '', updated_at: '', done_at: null, adopted: 0, dismissed: 0, ...o });
export const tasks3 = [
  T({ id: 1, title: 'Needs approval', col: 'doing', agent_id: 'main', need_reason: 'wants to run: ls', updated_at: '2026-11-30T10:00:00Z' }),
  T({ id: 2, title: 'Older open', col: 'decide', agent_id: 'main', updated_at: '2026-11-30T08:00:00Z' }),
  T({ id: 3, title: 'Webhook retries', col: 'doing', agent_id: 'kivio', updated_at: '2026-11-30T09:00:00Z' }),
  T({ id: 4, title: 'Newer open', col: 'waiting', agent_id: 'main', updated_at: '2026-11-30T09:30:00Z' }),
  T({ id: 5, title: 'Finished thing', col: 'done', agent_id: 'main', done_at: '2026-11-30T07:00:00Z' }),
  T({ id: 6, title: 'Cleared thing', col: 'done', agent_id: 'main', dismissed: 1 }),
  T({ id: 7, title: 'Warp session', col: 'doing', agent_id: 'main', adopted: 1 }),
];
export const threads3 = [
  { id: 1, task_id: 1, session_id: 's1', origin: 'board', state: 'needs_you', notify_need: 1, notify_done: 1, sound: 0, warp_live: 0, updated_at: '' },
  { id: 2, task_id: 3, session_id: 's3', origin: 'board', state: 'working', notify_need: 1, notify_done: 1, sound: 0, warp_live: 0, updated_at: '' },
  { id: 3, task_id: 7, session_id: 's7', origin: 'warp', state: 'idle', notify_need: 1, notify_done: 1, sound: 0, warp_live: 1, updated_at: '' },
];

describe('sidebarGroups', () => {
  it('puts needs-you first, groups the rest by agent (newest first), hides dismissed, and keeps Warp separate', () => {
    const g = sidebarGroups(agents3 as any, tasks3 as any, threads3 as any);
    expect(g.need.map((t) => t.id)).toEqual([1]);
    expect(g.agents.map((x) => x.agent.id)).toEqual(['main', 'kivio', 'docs']);
    expect(g.agents[0].open.map((t) => t.id)).toEqual([4, 2]);
    expect(g.agents[0].done.map((t) => t.id)).toEqual([5]);
    expect(g.agents[1].open.map((t) => t.id)).toEqual([3]);
    expect(g.agents[2]).toMatchObject({ open: [], done: [] });
    expect(g.warp.map((t) => t.id)).toEqual([7]);
  });
});

describe('initialChat', () => {
  it('opens what needs you first, else the stored chat if it still shows, else nothing', () => {
    expect(initialChat(tasks3 as any, 3)).toBe(1);
    const calm = tasks3.map((t) => ({ ...t, need_reason: null }));
    expect(initialChat(calm as any, 3)).toBe(3);
    expect(initialChat(calm as any, 99)).toBeNull();
    expect(initialChat(calm as any, 6)).toBeNull();
    expect(initialChat(calm as any, null)).toBeNull();
  });
});

const sideProps = (o: any = {}) => ({ agents: agents3, tasks: tasks3, threads: threads3, selectedId: null, view: 'chat', running: 1, now: new Date('2026-11-30T10:30:00Z'),
  onOpen: vi.fn(), onNewChat: vi.fn(), onNewAgent: vi.fn(), onSettings: vi.fn(), onReorder: vi.fn(), onView: vi.fn(), onPalette: vi.fn(), ...o }) as any;

describe('Sidebar', () => {
  it('lists needs-you on top and opens a chat on click', () => {
    const p = sideProps();
    render(<Sidebar {...p} />);
    expect(screen.getByText('Needs you')).toBeTruthy();
    fireEvent.click(screen.getByText('Needs approval'));
    expect(p.onOpen).toHaveBeenCalledWith(1);
    expect(screen.getAllByText('Needs approval')).toHaveLength(1);
  });
  it('shows every agent, even with no chats, with new chat and settings buttons', () => {
    const p = sideProps();
    render(<Sidebar {...p} />);
    expect(screen.getByText('Docs')).toBeTruthy();
    fireEvent.click(screen.getByTitle('New chat with Docs'));
    expect(p.onNewChat).toHaveBeenCalledWith('docs');
    fireEvent.click(screen.getAllByTitle('Agent settings')[1]);
    expect(p.onSettings).toHaveBeenCalledWith('kivio');
  });
  it('folds done chats until opened', () => {
    render(<Sidebar {...sideProps()} />);
    expect(screen.queryByText('Finished thing')).toBeNull();
    fireEvent.click(screen.getByText('▸ 1 done'));
    expect(screen.getByText('Finished thing')).toBeTruthy();
    expect(screen.queryByText('Cleared thing')).toBeNull();
  });
  it('lists live Warp sessions in their own group', () => {
    const p = sideProps();
    render(<Sidebar {...p} />);
    expect(screen.getByText('In Warp')).toBeTruthy();
    fireEvent.click(screen.getByText('Warp session'));
    expect(p.onOpen).toHaveBeenCalledWith(7);
  });
  it('has no In Warp group when no Warp session is open', () => {
    render(<Sidebar {...sideProps({ tasks: tasks3.filter((t) => !t.adopted) })} />);
    expect(screen.queryByText('In Warp')).toBeNull();
  });
  it('drag an agent onto another to put it in that spot', () => {
    const p = sideProps();
    render(<Sidebar {...p} />);
    const store: Record<string, string> = {};
    const dt = { setData: (k: string, v: string) => { store[k] = v; }, getData: (k: string) => store[k], effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(screen.getByText('Docs').closest('.gh')!, { dataTransfer: dt });
    fireEvent.drop(screen.getByText('Main').closest('.gh')!, { dataTransfer: dt });
    expect(p.onReorder).toHaveBeenCalledWith(['docs', 'main', 'kivio']);
  });
  it('switches views, adds agents, and marks the open chat', () => {
    const p = sideProps({ selectedId: 3 });
    render(<Sidebar {...p} />);
    fireEvent.click(screen.getByText('▦ Board'));
    expect(p.onView).toHaveBeenCalledWith('board');
    fireEvent.click(screen.getByText('Notes'));
    expect(p.onView).toHaveBeenCalledWith('notes');
    fireEvent.click(screen.getByTitle('New agent'));
    expect(p.onNewAgent).toHaveBeenCalled();
    fireEvent.click(screen.getByText('＋ New chat'));
    expect(p.onPalette).toHaveBeenCalled();
    expect(screen.getByText('Webhook retries').closest('.item')!.className).toContain('sel');
    expect(screen.getByText('1 agent running')).toBeTruthy();
  });
});

describe('Board view header (11-30)', () => {
  const bp = (o: any = {}) => ({ agents: agents3, tasks: tasks3, threads: threads3, now: new Date('2026-11-30T12:00:00Z'), search: '', filterAgent: null, selectedId: null,
    onMove: vi.fn(), onSelect: vi.fn(), onStart: vi.fn(), onAdd: vi.fn(), onFilter: vi.fn(), onSearch: vi.fn(), ...o }) as any;
  it('"All agents" is on when nothing is filtered; an agent chip filters to it', () => {
    const p = bp();
    render(<Board {...p} />);
    expect(screen.getByText('All agents').closest('.chip')!.className).toContain('on');
    fireEvent.click(screen.getByText('Kivio', { selector: '.chip span' }));
    expect(p.onFilter).toHaveBeenCalledWith('kivio');
  });
  it('clicking the chip of the filtered agent goes back to all; the search box filters', () => {
    const p = bp({ filterAgent: 'kivio' });
    render(<Board {...p} />);
    fireEvent.click(screen.getByText('Kivio', { selector: '.chip span' }));
    expect(p.onFilter).toHaveBeenCalledWith(null);
    fireEvent.change(screen.getByPlaceholderText('Search cards…'), { target: { value: 'web' } });
    expect(p.onSearch).toHaveBeenCalledWith('web');
  });
  it('cards carry the agent tile', () => {
    render(<Board {...bp()} />);
    expect(screen.getByText('Webhook retries').closest('.card')!.querySelector('.av')).toBeTruthy();
  });
});

describe('CommandK (11-30)', () => {
  const kp = (o: any = {}) => ({ agents: agents3, tasks: tasks3, onOpen: vi.fn(), onNewChat: vi.fn(), onClose: vi.fn(), ...o }) as any;
  it('finds a chat by title; Enter opens it', () => {
    const p = kp();
    render(<CommandK {...p} />);
    const input = screen.getByPlaceholderText('Jump to a chat or agent…');
    fireEvent.change(input, { target: { value: 'webhook' } });
    expect(screen.getByText('Webhook retries')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(p.onOpen).toHaveBeenCalledWith(3);
    expect(p.onClose).toHaveBeenCalled();
  });
  it('an agent name offers a new chat with it; arrows move the choice; Esc closes', () => {
    const p = kp();
    render(<CommandK {...p} />);
    const input = screen.getByPlaceholderText('Jump to a chat or agent…');
    fireEvent.change(input, { target: { value: 'kivio' } });
    expect(screen.getByText('New chat with Kivio')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(p.onNewChat).toHaveBeenCalledWith('kivio');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(p.onClose).toHaveBeenCalled();
  });
  it('never lists Warp sessions or dismissed cards', () => {
    render(<CommandK {...kp()} />);
    fireEvent.change(screen.getByPlaceholderText('Jump to a chat or agent…'), { target: { value: 'thing' } });
    expect(screen.getByText('Finished thing')).toBeTruthy();
    expect(screen.queryByText('Cleared thing')).toBeNull();
  });
  it('knows when you are typing', () => {
    expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
    expect(isTypingTarget(document.createElement('input'))).toBe(true);
    expect(isTypingTarget(document.createElement('div'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe('review fixes 11-30', () => {
  const bprops = (o: any = {}) => ({ agents: agents3, tasks: tasks3, threads: threads3, now: new Date('2026-11-30T12:00:00Z'), search: '', filterAgent: null, selectedId: null,
    onMove: vi.fn(), onSelect: vi.fn(), onStart: vi.fn(), onAdd: vi.fn(), onFilter: vi.fn(), onSearch: vi.fn(), ...o }) as any;
  it('an agent with an empty name gets a ? tile instead of crashing', () => {
    const { container } = render(<Avatar agent={{ ...agents3[0], name: '' }} />);
    expect(container.textContent).toBe('?');
  });
  it('double-clicking a board card title renames it instead of opening the chat', () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    render(<Board {...bprops({ onSelect, onRename: vi.fn() })} />);
    const title = screen.getAllByText(tasks3[0].title)[0];
    fireEvent.click(title); fireEvent.click(title); fireEvent.doubleClick(title);
    vi.advanceTimersByTime(500);
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.querySelector('input.rename')).not.toBeNull();
    vi.useRealTimers();
  });
  it('a single click on a board card still opens its chat', () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    render(<Board {...bprops({ onSelect })} />);
    fireEvent.click(screen.getAllByText(tasks3[0].title)[0]);
    vi.advanceTimersByTime(500);
    expect(onSelect).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
