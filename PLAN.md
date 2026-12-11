# Loom — Build Plan

> A local-first GUI for orchestrating coding agents (Claude Code first, Codex later).
> Codename: `spark` · Public name: **Loom** · Package/org: `loomcode`

---

## 1. Goals

- **MVP:** chat with a Claude Code agent on a local project, see streaming output, tool calls, and file diffs; threads persist across restarts.
- **v1 (public):** multiple threads in parallel, git worktrees, approvals, terminal, desktop app, second provider (Codex).
- **Non-goals (for now):** cloud sync, multi-user, hosted backend, mobile.

## 2. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node 20+ (Bun for scripts/dev) | Agent SDKs target Node; Bun already installed |
| Monorepo | Bun workspaces + Turborepo | Simple, fast |
| Language | TypeScript (strict) everywhere | Shared types end-to-end |
| Contracts | Zod schemas in `packages/contracts` | One source of truth for WS messages |
| Server | Hono + `ws` | Small, typed, easy WebSocket |
| Agent | `@anthropic-ai/claude-agent-sdk` | Official Claude Code programmatic API |
| DB | SQLite (WAL) via `better-sqlite3` + Drizzle | Embedded, zero setup |
| Web UI | React + Vite + TanStack Router/Query + Tailwind + shadcn/ui | Fast iteration, good defaults |
| State | Zustand store fed by event stream | Simple projection of events |
| Diffs | `diff` + `react-diff-view` (or Monaco diff later) | Readable file changes |
| Terminal | `node-pty` + `xterm.js` (phase 3) | Standard pairing |
| Desktop | Electron (phase 4) | Bundles server + UI |
| Tests | Vitest + Playwright | Unit + E2E |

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
- [ ] Monorepo with Bun workspaces + Turborepo, TS strict, Biome lint/format
- [ ] `packages/contracts` with initial Zod schemas
- [ ] `bun dev` runs server + web concurrently
- **Done when:** web app connects to server WS and shows "connected".

### Phase 1 — MVP: one thread, one agent (1–3 days)
- [ ] SQLite + Drizzle migrations; projects/threads/events tables
- [ ] Claude adapter using Agent SDK (`query()` streaming, `resume` with session id)
- [ ] Orchestrator: create thread, send turn, interrupt, persist every event
- [ ] Web: project picker (path input), thread list, chat view with streaming text
- [ ] Render tool calls (collapsible) and file edits as diffs
- [ ] Reconnect + replay by `lastSeq`
- **Done when:** ask Loom to edit a file in a real repo, watch it stream, restart app, history is still there.

### Phase 2 — Daily-driver (1–2 weeks)
- [ ] Multiple threads running concurrently
- [ ] Permission/approval flow (allow/deny tool use, per-thread modes)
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
- [ ] Electron app bundling server + web; auto-update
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

| Risk | Mitigation |
|---|---|
| Agent SDK/CLI protocol changes | Isolate behind adapter; pin versions; fake provider tests |
| Orphaned agent processes | Track PIDs, kill on shutdown/interrupt, cleanup on boot |
| Event volume in long threads | Coalesce `message.delta` into final message on turn end; virtualized list |
| Electron packaging of native modules (`better-sqlite3`, `node-pty`) | `electron-rebuild` in CI early in Phase 4 |
| Security (agent runs commands) | Default to approval mode; server binds to `127.0.0.1` with auth token |

## 9. Immediate next step

Start **Phase 0 + Phase 1**: scaffold monorepo, contracts, server with Claude adapter, and the streaming chat UI.
