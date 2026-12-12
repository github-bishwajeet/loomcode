<img src="apps/web/public/icon.svg" width="64" height="64" alt="">

# Loom

A local-first desktop app for coding agents. Point it at a project folder, pick an agent, watch it
work in real time, and approve file edits and commands before they run.

> Status: early preview. See [PLAN.md](PLAN.md) for the roadmap.

## Supported agents

Loom drives the agent CLIs you already have, using their own sign-in. The **Agents** page in the app
(and `bun run doctor`) shows what's installed and how to fix anything that isn't ready.

| Agent           | Install                                        | Sign in                                         | Before each action        |
| --------------- | ---------------------------------------------- | ----------------------------------------------- | ------------------------- |
| **Claude Code** | bundled with Loom                              | `claude auth login`, API key, Bedrock or Vertex | Ask first or Auto-approve |
| **Codex**       | `npm install -g @openai/codex`                 | `codex login`                                   | Ask first or Auto-approve |
| **Gemini CLI**  | `npm install -g @google/gemini-cli`            | run `gemini` once, or `GEMINI_API_KEY`          | Ask first or Auto-approve |
| **OpenCode**    | `npm install -g opencode-ai`                   | none needed for free models                     | Ask first or Auto-approve |
| **Cursor**      | `curl https://cursor.com/install -fsS \| bash` | `cursor-agent login`                            | Read-only or Auto-approve |

Cursor's headless mode can't ask before each action, so Loom runs it read-only unless you switch
the thread to Auto-approve.

## Quick start

Requirements: **Node 24** (22.13+ works), **Bun 1.3+**, and at least one agent from the table
above signed in.

```sh
nvm use          # switches to Node 24 (from .nvmrc)
bun install
bun dev          # server + UI with hot reload
```

Open **http://127.0.0.1:5173**, add a project folder, and start chatting.

Something not working? Run:

```sh
bun run doctor            # checks Node, SQLite, data folder, and every agent
bun run doctor -- --live  # also sends one tiny test prompt to Claude
```

## Desktop app

Loom also runs as a native desktop app (macOS for now), like T3 Code: double-click to open, no
terminal needed.

```sh
bun run package:desktop   # builds apps/desktop/release/Loom-darwin-arm64/Loom.app + a .dmg
bun dev:desktop           # desktop window with hot reload while developing
```

Drag `Loom.app` into **Applications** (or open the `.dmg`). The app bundles its own server and the
Claude binary, and reads your login shell's environment, so your agents' logins (including
API key / Bedrock / Vertex settings) and CLIs on your PATH work when launched from the Dock. Logs:
`~/.loomcode/logs/desktop.log`.

The build is ad-hoc signed, not notarized yet, so on first launch macOS says it "could not verify
Loom is free of malware". To open it once:

1. Try to open Loom, then click **Done** on the warning.
2. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to
   the Loom message (it shows for about an hour after the attempt). Confirm with your password.

Or in Terminal: `xattr -dr com.apple.quarantine /Applications/Loom.app`. After that, Loom opens
normally. Notarized builds are planned.

## Commands

| Command                              | What it does                                                            |
| ------------------------------------ | ----------------------------------------------------------------------- |
| `bun dev`                            | Run server + UI in dev mode (hot reload)                                |
| `bun dev:desktop`                    | Same, inside the desktop window                                         |
| `bun run package:desktop`            | Build `Loom.app` and a `.dmg`                                           |
| `bun run start`                      | Build the UI and serve everything from one port (http://127.0.0.1:4580) |
| `bun run doctor`                     | Check your setup                                                        |
| `bun run test`                       | Run tests (uses a fake agent, no tokens spent)                          |
| `bun run typecheck` / `bun run lint` | Type-check / lint everything                                            |

## How it works

```
apps/web (React)  ──WebSocket──►  apps/server (Node)  ──► Claude Code   (Agent SDK)
                                        │                ├► Codex         (codex app-server, JSON-RPC)
                                        │                ├► Gemini CLI    (ACP)
                                        │                ├► OpenCode      (ACP)
                                        │                └► Cursor        (cursor-agent stream-json)
                                        └─ SQLite (built-in node:sqlite) at ~/.loomcode/loom.db
apps/desktop (Electron) runs the same server in the background and shows the UI in a window
```

- The UI sends **commands** (`turn.send`, `approval.respond`, …); the server streams back
  **events**. Every event is stored with a sequence number, so restarts and reconnects replay
  exactly what was missed.
- Shared message types live in `packages/contracts`. Each agent has an adapter in
  `apps/server/src/providers/` that translates its protocol into the same events, and every adapter
  must pass the shared contract tests in `apps/server/test/contract.test.ts`.
- **Worktrees:** a thread can get its own Git worktree on a `loom/…` branch, so agents working in
  parallel never touch each other's files or yours. The Changes panel commits there, merges the
  branch back into the branch it started from (never leaving your checkout half merged), and can
  bring in new commits from that branch. Loom never pushes.
- **Threads** can be renamed, archived, and searched by title or message text (⌘K).
- **Ask first** mode (the default) pauses on every file edit or command for your approval.
  **Auto-approve** lets the agent run them without asking. Approval buttons come from the agent
  (e.g. "Allow for this session").

## Configuration

| Env var                      | Default            | Purpose                                                                            |
| ---------------------------- | ------------------ | ---------------------------------------------------------------------------------- |
| `LOOM_DATA_DIR`              | `~/.loomcode`      | Where the database lives                                                           |
| `LOOM_PORT`                  | `4580`             | Server port (falls back to the next free one if busy)                              |
| `LOOM_PROVIDER`              | `claude`           | Set to `fake` to simulate every agent without spending tokens                      |
| `LOOM_AGENT_IDLE_TIMEOUT_MS` | `1800000` (30 min) | Stop a turn when the agent is silent this long (time waiting on you doesn't count) |
| `LOOM_MAX_RUNNING_TURNS`     | `8`                | Most turns running at once across all threads                                      |

## Security

The server only listens on `127.0.0.1` and rejects WebSocket connections from non-local web
pages. Agents run with your user's permissions inside the project folder, so keep **Ask first**
on for projects you care about. Codex in Ask first mode also runs inside its own workspace sandbox.
