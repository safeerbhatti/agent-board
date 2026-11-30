import type { BoardEvent, Thread } from './types';
import { routeNotify } from '../../server/notify';

export function askNotifyPermission() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission();
}

/** Shows a Chrome notification if this chat's switch is on; clicking it focuses the board on that chat. */
export function notifyBrowser(ev: Extract<BoardEvent, { type: 'notify' }>, thread: Thread | undefined, open: (taskId: number) => void) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (routeNotify(ev, thread, 1) !== 'browser') return;
  const n = new Notification(ev.kind === 'need' ? 'Needs you' : 'Done', { body: ev.text, silent: !thread?.sound, tag: `${ev.kind}-${ev.taskId}` });
  n.onclick = () => { window.focus(); open(ev.taskId); n.close(); };
}
