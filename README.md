# Agent Board

**One screen for all your Claude Code agents.** Every agent and every chat sits in a sidebar. Anything waiting on you (an approval, a question) is pinned to the top. The chat is full screen, like Claude. The kanban is one keystroke away.

![Agent Board demo](docs/media/demo.gif)

It runs on your Mac, in your browser, against your own Claude Code login. No cloud, no account, nothing leaves your machine except the calls Claude Code already makes.

## Why

Running five agents means five terminal tabs, and the one that's been stuck on "may I run this?" for twenty minutes is always the tab you didn't check. Agent Board puts them in one place:

- **Needs you, first.** Approvals and agent questions jump to the top of the sidebar, ring on the board, and send a Mac notification.
- **Approve from the chat.** Approve, Deny, or "Always allow this" right in the conversation.
- **One agent per folder.** Each agent works in its own project folder, with its own colour and its own permission level.
- **Full-screen chat.** Markdown, tables, collapsible tool steps, a growing message box. Drafts stay with their own chat.
- **A board when you want it.** ⌘B shows every task in Up next / Working / On hold / Done; ⌘K jumps to any chat (see [Keyboard shortcuts](#keyboard-shortcuts)).
- **Your terminal sessions too.** Claude Code sessions you started yourself in Warp show up read-only in the sidebar, with *Take over* when you want to move one onto the board.

## Keyboard shortcuts

| Keys | Where | What it does |
|---|---|---|
| `⌘K` | anywhere | Jump to any chat, or start a new chat with any agent |
| `↑` `↓` then `Enter` | in ⌘K | Pick a result; `Esc` closes |
| `⌘B` | anywhere (not while typing) | Switch between the chat and the Board |
| `Enter` | message box | Send |
| `Shift` + `Enter` | message box | New line |
| Double-click a title | chat header or board card | Rename; `Enter` saves, `Esc` cancels |
| `Enter` / `Esc` | "+ Add task" on the board | Add the card / cancel |

## Try the demo (no Claude calls)

```bash
git clone https://github.com/safeerbhatti/agent-board
cd agent-board
npm install && npm run build
npm run demo        # → http://localhost:4546
```

The demo seeds five made-up agents into a throwaway folder and never calls Claude. Approving or replying does nothing real.

## Install

Requirements: macOS, Node 22+, and [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and logged in (`claude` works in your terminal). Warp is optional.

```bash
./scripts/install.sh   # builds, installs a login service and the `board` command
open http://localhost:4545
```

On first run you get one agent, **Main**, working in `~/agent-board-workspace`. Add more with **＋** in the sidebar: give each a name, a folder and a permission level.

## Permissions

Each agent has one of three levels, changeable at any time (even mid-chat):

| Level | What happens |
|---|---|
| **Ask me** | Every tool use waits for your approval. |
| **Auto** (recommended) | Claude Code's auto mode: safe actions run, risky ones ask. |
| **Full access** | Nothing asks. Use only for folders you trust. |

## The `board` command

Agents report back through a small CLI (it's in their instructions):

```bash
board need "Which plan should I pick?"   # flag the card and ask you
board done "Shipped; tests pass"         # move the card to Done with a result
board wait 2026-12-07 "Waiting on client"
board add "Write the changelog" --agent main --col decide
board list
```

## Configuration

Everything has a sensible default; set these environment variables to change it.

| Variable | Default | What it is |
|---|---|---|
| `AGENT_BOARD_PORT` | `4545` | Port (always bound to 127.0.0.1) |
| `AGENT_BOARD_DATA` | `~/Library/Application Support/AgentBoard/data` | SQLite database |
| `AGENT_BOARD_NOTES` | `<data>/notes` | Goals / Offers / People notes shown in Notes |
| `AGENT_BOARD_WORKSPACE` | `~/agent-board-workspace` | Folder for the first agent |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Where Claude Code keeps sessions |
| `CLAUDE_PATH` | `~/.local/bin/claude` | The Claude Code binary |

## Security

- The server listens on `127.0.0.1` only and checks the Host and Origin of every request.
- Actions that change things (approve, send, settings) need a UI token stored in `~/Library/Application Support/AgentBoard`, next to the database. An agent can't be given a folder that contains it (such as your whole home folder), so it can't approve its own requests.
- **Full access** skips all approvals *and* lets the agent drive Chrome (Claude in Chrome). A web page can try to steer an agent through prompt injection. Keep Full access for folders and tasks you trust.

## How it works

React + Vite front end, Fastify + SQLite back end. Each chat runs through the [Claude Agent SDK](https://docs.claude.com/en/docs/agent-sdk/overview) in the agent's folder, so it's a normal Claude Code session: history is read straight from Claude Code's own session files, and you can resume any of them in a terminal.

```bash
npm test          # vitest
npx tsc -p .      # type check
npm start         # run the server in the foreground
```

## Wanted: other agents (Grok, ChatGPT/Codex, Gemini…)

Agent Board runs Claude Code today. I'd love pull requests that add other agents. Each chat talks to its agent through one small interface, so a new agent is mostly one file:

| Method | What it does |
|---|---|
| `start(taskId, firstText?)` | Start a chat in the agent's folder |
| `send(taskId, text)` | Send your next message |
| `pendingFor(taskId)` | Approvals waiting on you (tool, summary, detail) |
| `answer(taskId, approvalId, 'allow' \| 'deny' \| 'always')` | Your answer to one |
| `stop(taskId)`, `freshStart(taskId)`, `isLive(taskId)` | Stop, restart, is it running |

The Claude version is `server/runner.ts`; `server/demo.ts` is the smallest working example. A new agent also needs a way to read its chat history (Claude's lives in `server/transcript.ts`). Open an issue first if you want to talk the design through.

Also on the list: Linux support (the background service and folder picker are macOS-only today).

## Contributing

Issues and pull requests are welcome. `main` is protected; the maintainer reviews and merges every pull request.

## License

[MIT](LICENSE)
