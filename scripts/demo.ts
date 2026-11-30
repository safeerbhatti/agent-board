/** npm run demo: seeds a throwaway board from demo/demo.json and serves it on http://localhost:4546. Never calls Claude. */
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedDemo, type DemoData } from '../server/demo';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.env.AGENT_BOARD_DEMO_DIR || join(tmpdir(), 'agent-board-demo');
const data = JSON.parse(readFileSync(join(root, 'demo/demo.json'), 'utf8')) as DemoData;
const out = seedDemo(dir, data);
Object.assign(process.env, {
  AGENT_BOARD_DEMO: '1', AGENT_BOARD_DATA: out.dataDir, CLAUDE_CONFIG_DIR: out.claudeDir, AGENT_BOARD_NOTES: out.notesDir,
  AGENT_BOARD_PORT: process.env.AGENT_BOARD_PORT || '4546',
});
console.log(`Demo data in ${dir}`);
await import('../server/index');
