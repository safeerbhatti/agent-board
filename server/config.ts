import { homedir } from 'node:os';
import { join } from 'node:path';

export type Config = { dataDir: string; workspace: string; projectsDir: string; sessionsDir: string; notesDir: string; claudePath: string; warpDir: string; demo: boolean };

/** Every path the server uses, from environment variables with generic defaults. */
export function loadConfig(env: Record<string, string | undefined>, root: string, home = homedir()): Config {
  // Next to the UI token, so the same rule that keeps agents away from the key also keeps them off the database.
  const dataDir = env.AGENT_BOARD_DATA || join(home, 'Library/Application Support/AgentBoard/data');
  const claudeDir = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  return {
    dataDir,
    workspace: env.AGENT_BOARD_WORKSPACE || join(home, 'agent-board-workspace'),
    projectsDir: join(claudeDir, 'projects'),
    sessionsDir: join(claudeDir, 'sessions'),
    notesDir: env.AGENT_BOARD_NOTES || join(dataDir, 'notes'),
    claudePath: env.CLAUDE_PATH || join(home, '.local/bin/claude'),
    warpDir: join(home, '.warp/launch_configurations'),
    demo: env.AGENT_BOARD_DEMO === '1',
  };
}
