# Loom — Build Plan

> A local-first GUI for orchestrating coding agents (Claude Code first, Codex later).
> Codename: `spark` · Public name: **Loom** · Package/org: `loomcode`

---

## 1. Goals

- **MVP:** chat with a Claude Code agent on a local project, see streaming output, tool calls, and file diffs; threads persist across restarts.
- **v1 (public):** multiple threads in parallel, git worktrees, approvals, terminal, desktop app, second provider (Codex).
- **Non-goals (for now):** cloud sync, multi-user, hosted backend, mobile.

## 2. Tech stack

| Layer           | Choice                                                      | Why                                                        |
| --------------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| Runtime         | **Node 24 LTS** (pinned via `.nvmrc` + `engines`)           | Required by `better-sqlite3@13`; Bun runtime can't load it |
| Package manager | Bun (install + scripts only, **not** as runtime)            | Fast installs; server always runs on Node                  |
| Monorepo        | Bun workspaces + Turborepo                                  | Simple, fast                                               |
| Language        | TypeScript (strict) everywhere; `tsx` for server dev        | Shared types end-to-end                                    |
| Contracts       | **Zod 4** schemas in `packages/contracts`                   | Agent SDK peer-depends on Zod 4                            |
| Server          | **Hono 4** + `@hono/node-server` + `@hono/node-ws`          | `@hono/node-ws` doesn't support Hono 5 yet                 |
| Agent           | `@anthropic-ai/claude-agent-sdk` (**exact version pin**)    | Official API; reuses the user's existing `claude` login    |
| DB              | SQLite (WAL) via `better-sqlite3@13` (raw SQL, small store) | Embedded, zero setup, ships prebuilt binaries              |
| Web UI          | React 19 + Vite 8 + Tailwind 4 (router/shadcn when needed)  | Fast iteration, good defaults                              |
| State           | Zustand store fed by event stream                           | Simple projection of events                                |
| Diffs           | `diff` with a custom line view (Monaco later)               | Readable file changes                                      |
| Terminal        | `node-pty` + `xterm.js` (phase 3)                           | Standard pairing                                           |
| Desktop         | Electron (phase 4)                                          | Bundles server + UI                                        |
| Tests           | Vitest + Playwright                                         | Unit + E2E                                                 |

## 3. Architecture

```
apps/web (React)  ──WebSocket──►  apps/server (Node)  ──SDK──►  Claude Code
                                        │
                                        ├─ Orchestrator (threads, turns, interrupts)
                                        ├─ Provider adapters (claude, codex…)
                                        ├─ Event store (SQLite, append-only)
                                        └─ Git / worktrees / PTY services
apps/desktop (Electron) wraps server + web
packages/contracts  shared Zod schemas (commands, events, entities)
```

**Core idea — event sourcing:**

- UI sends **commands** (`thread.create`, `turn.send`, `turn.interrupt`, `approval.respond`).
- Server emits **events** (`turn.started`, `message.delta`, `tool.called`, `tool.result`, `file.changed`, `turn.completed`, `error`).
- Every event is appended to SQLite with `(thread_id, seq)`; UI state is a projection of events.
- On reconnect, the client sends `lastSeq` → server replays missed events.

**Provider adapter interface:**

```ts
interface ProviderAdapter {
  id: "claude" | "codex";
  startTurn(input: { threadId; cwd; prompt; sessionId? }): AsyncIterable<LoomEvent>;
  interrupt(threadId: string): Promise<void>;
  respondApproval(threadId: string, id: string, decision: "allow" | "deny"): Promise<void>;
}
```

## 4. Repo layout

```
loomcode/
├─ apps/
│  ├─ server/   src/{index,ws,orchestrator,providers/claude,db,git}.ts
│  ├─ web/      src/{routes,components,store,lib/ws}.tsx
│  └─ desktop/  (phase 4)
├─ packages/
│  ├─ contracts/  commands.ts events.ts entities.ts
│  └─ ui/         (optional shared components)
├─ turbo.json  package.json  tsconfig.base.json  biome.json
└─ PLAN.md
```

## 5. Data model (SQLite)

```sql
projects (id, name, path, created_at)
threads  (id, project_id, title, provider, session_id, worktree_path, status, created_at, updated_at)
events   (id, thread_id, seq, type, payload JSON, created_at)   -- UNIQUE(thread_id, seq)
settings (key, value JSON)
```

## 6. Phases & milestones

### Phase 0 — Scaffold (½ day)

- [x] Monorepo with Bun workspaces + Turborepo, TS strict, Biome lint/format
- [x] `.nvmrc` = `24`, `engines.node >=22`; exact pins for Agent SDK, Hono 4, Zod 4
- [x] `packages/contracts` with initial Zod schemas
- [x] `bun dev` runs server (Node via `tsx watch`) + web (Vite) concurrently; UI finds the server via `/__loom/server` (works even if the port changed)
- [x] **Preflight check on boot** (`bun run doctor` + server startup): Node ≥24, `claude` CLI found, auth OK, data dir writable, port free
- [x] **Port handling:** if the port is busy, detect a stale Loom server (PID file) and kill it, otherwise pick the next free port and print it — never crash with `EADDRINUSE`
- [x] Data dir `~/.loomcode/` created on first run; DB + migrations applied automatically
- **Done when:** fresh clone → `nvm use && bun install && bun dev` → browser shows "connected" with zero manual steps.

### Phase 1 — MVP: one thread, one agent (1–3 days)

- [x] SQLite with versioned migrations (`user_version`); projects/threads/events tables
- [x] Claude adapter using Agent SDK (`query()` streaming, `resume` with session id)
- [x] Orchestrator: create thread, send turn, interrupt, persist every event
- [x] Web: project picker (path input), thread list, chat view with streaming text
- [x] Render tool calls (collapsible) and file edits as diffs
- [x] Reconnect + replay by `lastSeq`
- **Done when:** ask Loom to edit a file in a real repo, watch it stream, restart app, history is still there.

### Phase 2 — Daily-driver (1–2 weeks)

- [x] Multiple threads running concurrently
- [x] Permission/approval flow (allow/deny tool use, per-thread modes)
- [ ] Git integration: branch status, diff of working tree, commit from UI
- [ ] Git worktree per thread (optional toggle)
- [ ] Model + settings selection, thread rename/archive/search
- [ ] Markdown + code highlighting, long-transcript virtualization
- [ ] Error handling: agent crash, auth missing, process cleanup
- **Done when:** you use Loom instead of the CLI for a full day.

### Phase 3 — Power features (2–4 weeks)

- [ ] Integrated terminal (node-pty + xterm.js) per thread
- [ ] Codex provider adapter (`codex app-server` JSON-RPC)
- [ ] Loom MCP server injected into agents (e.g. spawn sub-thread, read other thread)
- [ ] Attachments (images/files) in prompts
- [ ] Keyboard shortcuts, command palette, themes

### Phase 4 — Ship it (2–3 weeks)

- [x] Electron app bundling server + web (macOS arm64, ad-hoc signed) — auto-update still to do
- [ ] Code signing (macOS notarization, Windows)
- [ ] Onboarding: detect `claude` CLI/auth, pick first project
- [ ] Telemetry opt-in (none by default), crash reporting (Sentry optional)
- [ ] Docs site, README, license (MIT), landing page at `loomcode.dev`
- [ ] Pre-launch: domain, GitHub org, trademark check

## 7. Quality & process

- Contracts first: any new message → add Zod schema → both sides typed.
- Vitest for orchestrator/adapters (with a **fake provider** for deterministic tests).
- Playwright E2E for: create thread → send prompt → see response (using fake provider).
- CI: GitHub Actions running lint, typecheck, tests.
- Commit per milestone item; small PRs.

## 8. Risks

| Risk                                                                | Mitigation                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Agent SDK/CLI protocol changes                                      | Isolate behind adapter; pin versions; fake provider tests                 |
| Orphaned agent processes                                            | Track PIDs, kill on shutdown/interrupt, cleanup on boot                   |
| Event volume in long threads                                        | Coalesce `message.delta` into final message on turn end; virtualized list |
| Electron packaging of native modules (`better-sqlite3`, `node-pty`) | `electron-rebuild` in CI early in Phase 4                                 |
| Security (agent runs commands)                                      | Default to approval mode; server binds to `127.0.0.1` with auth token     |

## 9. Verified spike (2026-12-11)

Ran a throwaway end-to-end test on this machine (macOS arm64, Node 24.24, Bun 1.3.5, Claude Code 2.1.331):

| Check                                                                | Result                                      |
| -------------------------------------------------------------------- | ------------------------------------------- |
| `better-sqlite3@13` loads on Node 24, WAL mode                       | ✅ (prebuilt binary, no compile)            |
| Hono 4 + `@hono/node-ws` WebSocket server                            | ✅                                          |
| Agent SDK `query()` with `cwd`, `canUseTool` approval → wrote a file | ✅                                          |
| `resume: sessionId` keeps conversation context across turns          | ✅                                          |
| Every SDK message appended to SQLite `events`                        | ✅ (types: system, assistant, user, result) |
| Vite + React TS + Tailwind 4 + Zustand production build              | ✅                                          |

**Issues found and fixed in this plan:**

1. Node 20 too old → Node 24 LTS required (installed via nvm).
2. Hono 5 incompatible with `@hono/node-ws` → pin Hono 4.
3. Leftover server caused `EADDRINUSE` crash → port/stale-process handling in Phase 0.
4. No `timeout` on macOS → don't rely on GNU coreutils in scripts.

## 10. MVP status (2026-12-11)

Phase 0 + Phase 1 are done, plus approvals and concurrent threads from Phase 2. Verified with real
Claude: streaming, Write approval, file written, session resumed on turn 2, 13 contiguous events
replayed. Also verified: busy-port fallback, stale-server replacement, clear error on Node 20,
production mode (`bun run start`), 10 unit tests with the fake provider.

Bug found during E2E and fixed: `turn.completed` was broadcast before the thread went idle, so an
immediate follow-up message was rejected. Turborepo's strict env mode would also have hidden auth
env vars (`ANTHROPIC_API_KEY`, AWS/Bedrock) from the server, so `envMode` is now `loose`.

## 10b. Desktop app (2026-12-12)

- `apps/desktop`: Electron 45 main process forks the bundled server with Electron's own Node
  (`ELECTRON_RUN_AS_NODE`), waits for an IPC `ready` message, then loads the UI from it.
- Switched SQLite from `better-sqlite3` to built-in `node:sqlite` → **no native modules**, nothing
  to rebuild for Electron.
- Login shell env is loaded at startup so Dock launches see PATH and auth env vars.
- Native folder picker, macOS hidden-inset title bar with drag regions, single-instance lock,
  external links open in the browser, crash dialog with restart, server stops on quit.
- Verified: packaged app launched via `open` (Dock-like env) → server ready in <1s, no warnings,
  real Claude turn with Write approval succeeded, quit stops the server and cleans up.
- Size: ~560 MB app / ~275 MB DMG (Claude binary is ~300 MB of that).

## 11. Immediate next step

Continue **Phase 2**: git status/diff panel, worktree per thread, model picker, thread rename in UI, code highlighting, and long-transcript virtualization.
