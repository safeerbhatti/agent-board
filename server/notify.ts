import { execFile } from 'node:child_process';

type Toggles = { notify_need: number; notify_done: number; sound: number };

/** Where a notification goes: nowhere (switch off), the open board tab, or macOS when no tab is open. */
export function routeNotify(ev: { kind: 'need' | 'done' }, thread: Toggles | undefined, clientsConnected: number): 'browser' | 'mac' | 'none' {
  const on = thread ? (ev.kind === 'need' ? thread.notify_need : thread.notify_done) : 1;
  if (!on) return 'none';
  return clientsConnected > 0 ? 'browser' : 'mac';
}

/** osascript arguments: the script is fixed; the text only ever arrives as argv. */
export function macArgs(text: string, sound: boolean): string[] {
  return ['-e', 'on run argv', '-e', `display notification (item 1 of argv) with title "Agent Board"${sound ? ' sound name "Glass"' : ''}`, '-e', 'end run', text];
}

export function sendMac(text: string, sound: boolean): void {
  execFile('osascript', macArgs(text, sound), () => {});
}
