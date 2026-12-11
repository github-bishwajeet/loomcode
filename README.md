<img src="apps/web/public/icon.svg" width="64" height="64" alt="">

# Loom

A local-first app for working with coding agents. Point it at a project folder, chat with Claude,
watch it work in real time, and approve file edits and commands before they run.

> Status: early MVP. See [PLAN.md](PLAN.md) for the roadmap.

## Quick start

Requirements: **Node 24** (22+ works), **Bun 1.3+**, and **Claude Code** logged in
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

## Commands

| Command                              | What it does                                                            |
| ------------------------------------ | ----------------------------------------------------------------------- |
| `bun dev`                            | Run server + UI in dev mode (hot reload)                                |
| `bun run start`                      | Build the UI and serve everything from one port (http://127.0.0.1:4580) |
| `bun run doctor`                     | Check your setup                                                        |
| `bun run test`                       | Run tests (uses a fake agent, no tokens spent)                          |
| `bun run typecheck` / `bun run lint` | Type-check / lint everything                                            |

## How it works

```
apps/web (React)  ──WebSocket──►  apps/server (Node)  ──Agent SDK──►  Claude Code
                                        └─ SQLite at ~/.loomcode/loom.db
```

- The UI sends **commands** (`turn.send`, `approval.respond`, …); the server streams back
  **events**. Every event is stored with a sequence number, so restarts and reconnects replay
  exactly what was missed.
- Shared message types live in `packages/contracts`.
- **Ask first** mode (the default) pauses on every file edit or command for your approval.
  **Auto-approve** lets Claude run them without asking.

## Configuration

| Env var         | Default       | Purpose                                               |
| --------------- | ------------- | ----------------------------------------------------- |
| `LOOM_DATA_DIR` | `~/.loomcode` | Where the database lives                              |
| `LOOM_PORT`     | `4580`        | Server port (falls back to the next free one if busy) |
| `LOOM_PROVIDER` | `claude`      | Set to `fake` to try the UI without spending tokens   |

## Security

The server only listens on `127.0.0.1` and rejects WebSocket connections from non-local web
pages. Claude runs with your user's permissions inside the project folder, so keep **Ask first**
on for projects you care about.
