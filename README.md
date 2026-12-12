<img src="apps/web/public/icon.svg" width="64" height="64" alt="">

# Loom

A local-first app for working with coding agents. Point it at a project folder, chat with Claude,
watch it work in real time, and approve file edits and commands before they run.

> Status: early MVP. See [PLAN.md](PLAN.md) for the roadmap.

## Quick start

Requirements: **Node 24** (22.13+ works), **Bun 1.3+**, and **Claude Code** logged in
(`claude auth login`), or `ANTHROPIC_API_KEY` set.

```sh
nvm use          # switches to Node 24 (from .nvmrc)
bun install
bun dev          # server + UI with hot reload
```

Open **http://127.0.0.1:5173**, add a project folder, and start chatting.

Something not working? Run:

```sh
bun run doctor            # checks Node, SQLite, data folder, Claude login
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
Claude binary, and reads your login shell's environment, so your Claude login (including
API key / Bedrock / Vertex settings) works when launched from the Dock. Logs:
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
apps/web (React)  ──WebSocket──►  apps/server (Node)  ──Agent SDK──►  Claude Code
                                        └─ SQLite (built-in node:sqlite) at ~/.loomcode/loom.db
apps/desktop (Electron) runs the same server in the background and shows the UI in a window
```

- The UI sends **commands** (`turn.send`, `approval.respond`, …); the server streams back
  **events**. Every event is stored with a sequence number, so restarts and reconnects replay
  exactly what was missed.
- Shared message types live in `packages/contracts`.
- **Ask first** mode (the default) pauses on every file edit or command for your approval.
  **Auto-approve** lets Claude run them without asking.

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
pages. Claude runs with your user's permissions inside the project folder, so keep **Ask first**
on for projects you care about.
