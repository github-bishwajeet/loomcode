# Rig — Build Plan

> A local-first GUI for orchestrating coding agents (Claude Code first, Codex later).
> Codename: `spark` · Public name: **Rig** · Package/org: `rigcode`

---

## 1. Goals

- **MVP:** chat with a Claude Code agent on a local project, see streaming output, tool calls, and file diffs; threads persist across restarts.
- **v1 (public):** multiple threads in parallel, git worktrees, approvals, terminal, desktop app, second provider (Codex).
- **Non-goals (for now):** cloud sync of the database, multi-user Rig cloud backend, hosted agent runtime.
- **Mobile (in progress):** phone as a **remote console** on the same Wi‑Fi. **Account (Clerk):** Google/GitHub sign-in on desktop + mobile; same account auto-discovers the Mac (LAN scan + Clerk JWT). QR/pairing token remains as advanced fallback. Download CTAs on [jeetstack.com/rig](https://jeetstack.com/rig/) (Mac + iPhone + Android); builds ship on the same GitHub release / `latest.json` channel as desktop (`scripts/attach-mobile-release.mjs`). Agents still run on the Mac — not a standalone cloud Rig. Optional relay: configure `~/.rigcode/relay.json` or Tailscale Funnel/Serve (discovery only); a Rig-hosted Connect service is still later.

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
apps/mobile (Expo) pairs to desktop over Wi‑Fi (same WS protocol + pairing token)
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
  startTurn(input: { threadId; cwd; prompt; sessionId? }): AsyncIterable<RigEvent>;
  interrupt(threadId: string): Promise<void>;
  respondApproval(threadId: string, id: string, decision: "allow" | "deny"): Promise<void>;
}
```

## 4. Repo layout

```
rigcode/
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
- [x] `bun dev` runs server (Node via `tsx watch`) + web (Vite) concurrently; UI finds the server via `/__rig/server` (works even if the port changed)
- [x] **Preflight check on boot** (`bun run doctor` + server startup): Node ≥24, `claude` CLI found, auth OK, data dir writable, port free
- [x] **Port handling:** if the port is busy, detect a stale Rig server (PID file) and kill it, otherwise pick the next free port and print it — never crash with `EADDRINUSE`
- [x] Data dir `~/.rigcode/` created on first run; DB + migrations applied automatically
- **Done when:** fresh clone → `nvm use && bun install && bun dev` → browser shows "connected" with zero manual steps.

### Phase 1 — MVP: one thread, one agent (1–3 days)

- [x] SQLite with versioned migrations (`user_version`); projects/threads/events tables
- [x] Claude adapter using Agent SDK (`query()` streaming, `resume` with session id)
- [x] Orchestrator: create thread, send turn, interrupt, persist every event
- [x] Web: project picker (path input), thread list, chat view with streaming text
- [x] Render tool calls (collapsible) and file edits as diffs
- [x] Reconnect + replay by `lastSeq`
- **Done when:** ask Rig to edit a file in a real repo, watch it stream, restart app, history is still there.

### Phase 2 — Daily-driver (1–2 weeks)

- [x] Multiple threads running concurrently
- [x] Permission/approval flow (allow/deny tool use, per-thread modes)
- [x] Git integration: branch status, diff of working tree, commit from UI (section 13)
- [x] Git worktree per thread (optional toggle, section 14)
- [x] Model + settings selection (done in 12), thread rename/archive/search (section 15)
- [x] Markdown + code highlighting (section 15)
- [x] Long-transcript virtualization (`@tanstack/react-virtual` in ThreadView)
- [ ] Error handling: agent crash, auth missing, process cleanup (partial: AgentProcess + boot PID cleanup exist; UX polish owed)
- **Done when:** you use Rig instead of the CLI for a full day.

### Phase 3 — Power features (2–4 weeks)

- [x] Integrated terminal (node-pty + xterm.js) per thread
- [x] Multi-provider: Codex, Gemini, OpenCode, Cursor (see section 12)
- [ ] Rig MCP server injected into agents (e.g. spawn sub-thread, read other thread)
- [x] Attachments (images in prompts on web; mobile/generic files later)
- [x] Keyboard shortcuts + command palette (⌘⇧P); themes already in Settings

### Phase 4 — Ship it (2–3 weeks)

- [x] Electron app bundling server + web (macOS arm64, ad-hoc signed) — auto-update still to do
- [ ] Code signing (macOS notarization, Windows)
- [ ] Onboarding: detect `claude` CLI/auth, pick first project
- [ ] Telemetry opt-in (none by default), crash reporting (Sentry optional)
- [ ] Docs site, README, license (MIT), landing page at `rigcode.dev`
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

Next: continue **Phase 2**: thread rename/archive/search in the UI, code highlighting, and long-transcript virtualization. Real signed-in smoke tests for Codex, Gemini CLI and Cursor are still owed.

## 12. Multi-provider plan (Claude, Codex, Gemini, OpenCode, Cursor)

### 12.1 Verified spike (2026-12-12)

Installed each CLI into a scratch folder and ran its machine protocol handshake (no accounts needed):

| Agent       | Version tested | Protocol                                      | Handshake | Sessions            | Per-tool approvals                      |
| ----------- | -------------- | --------------------------------------------- | --------- | ------------------- | --------------------------------------- |
| Claude Code | SDK 0.3.341    | Agent SDK `query()` (current adapter)         | ✅ in use | `resume`            | ✅ `canUseTool`                         |
| Codex       | 0.177.3        | `codex app-server`, JSON-RPC over stdio       | ✅        | `thread/resume`     | ✅ command, file change, permissions    |
| Gemini CLI  | 0.73.0         | ACP (`gemini --acp`)                          | ✅        | `loadSession`       | ✅ `session/request_permission`         |
| OpenCode    | 1.19.6         | ACP (`opencode acp`)                          | ✅        | load, resume, fork  | ✅ `session/request_permission`         |
| Cursor      | 2026.01.28     | `cursor-agent -p --output-format stream-json` | n/a (CLI) | `--resume <chatId>` | ❌ only `--force` or read-only `--mode` |

Findings that shape the design:

- **Gemini and OpenCode speak the same protocol (ACP)**, so one generic ACP adapter covers both, and
  any future ACP agent (e.g. Copilot, Qwen, Goose) becomes a config entry, not new code.
- Codex `account/read` returns `requiresOpenaiAuth` when logged out → clean "not signed in" check.
  Gemini/OpenCode return `authMethods` in `initialize`; failure shows up on `session/new`.
- Codex approval decisions include `acceptForSession` and `cancel`; ACP permission requests carry
  their own option list (`allow_once`, `allow_always`, `reject_once`, …). The UI must render the
  options the agent offers, not a hardcoded Allow/Deny.
- Cursor headless mode cannot ask per tool. It gets only two modes: **Read-only** (`--mode ask`)
  and **Auto-approve** (`--force`). The UI must say so instead of pretending Ask-first works.
- Only Claude is signed in on this machine. Codex (ChatGPT or `OPENAI_API_KEY`), Gemini (Google
  login or `GEMINI_API_KEY`), OpenCode (`opencode auth login`) and Cursor (`cursor-agent login`)
  each need an account before real end-to-end tests can run.

### 12.2 Honest goal

"Zero bugs" can't be promised for software that drives five fast-moving third-party CLIs. What we
**can** promise, and will enforce as the definition of done:

1. Every edge case in the matrix below has a written, automated test.
2. Every provider passes the same shared contract test suite against a recorded or fake agent.
3. Every provider passes a real end-to-end smoke run before release.
4. Unknown or newer protocol messages never crash Rig; they degrade to a generic card + a log line.

### 12.3 Design

**Adapter families**

```
ProviderAdapter (existing interface, extended)
├─ ClaudeAdapter     Agent SDK (exists)
├─ CodexAdapter      one shared `codex app-server` process, many threads (JSON-RPC client)
├─ AcpAdapter        generic ACP client, one process per running thread
│   ├─ gemini   → `gemini --acp`
│   └─ opencode → `opencode acp`
└─ CursorAdapter     one `cursor-agent -p` process per turn, stream-json parser
```

**Shared infrastructure (built once, used by every adapter)**

- `AgentProcess`: spawn in its own process group, line-buffered stdout (handles partial lines,
  huge lines up to a cap, non-JSON noise), stderr ring buffer (last 200 lines), exit tracking,
  graceful stop → SIGTERM → SIGKILL of the whole group after a timeout (kills child shells too).
- `JsonRpcPeer`: request/response with ids and per-request timeouts, notifications, and
  **server-to-client requests** (approvals). Any server request we don't understand gets an
  immediate safe answer (decline/cancel) so the agent never hangs waiting on us.
- `ProviderRegistry`: id, display name, binary lookup (login-shell PATH + known install paths),
  minimum version, auth check, capabilities (`approvals: "per-tool" | "none"`, `resume`, `models`,
  `interrupt`), and install hint text.

**Contract changes (`packages/contracts`)**

- `ProviderId = "claude" | "codex" | "gemini" | "opencode" | "cursor"`.
- `Thread.provider` (column already exists) + new `Thread.model` (nullable = provider default).
- `approval.requested` gains `kind` (`command | file | permission | question | other`), a
  human `title`, and `options: {id, label, kind: allow|deny}[]`. `approval.respond` sends an
  option id. Old Claude events keep working (default options Allow/Deny).
- New events: `notice` (non-fatal info, e.g. "Session could not be resumed, started a new one"),
  `reasoning.text` (collapsed by default), `usage` (tokens/cost when the provider reports it).
- New commands: `providers.list` (installed, version, signed in, models, capabilities),
  `thread.create` gains `provider` and `model`.
- DB migration v2: add `threads.model`. No data loss; existing threads stay `claude`.

**Normalization rules (every adapter maps into the same events)**

| Provider concept                                                                         | Rig event                                                             |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Text deltas (`item/agentMessage/delta`, ACP `agent_message_chunk`, stream-json partials) | `delta`, then one `assistant.text` per message                        |
| Command run (Codex `commandExecution`, ACP `tool_call` kind execute)                     | `tool.call` name `Bash`, `tool.result` with output                    |
| File edit (Codex `fileChange` patch, ACP diff content)                                   | `tool.call` name `Edit` with old/new → existing diff view             |
| Read/search/fetch                                                                        | `tool.call` with the closest name, generic card otherwise             |
| Plan / todo updates                                                                      | `tool.call` name `Plan`, rendered as a checklist                      |
| Reasoning                                                                                | `reasoning.text`                                                      |
| Unknown item type                                                                        | `tool.call` with raw JSON, generic card, warning logged once per type |

### 12.4 Edge-case matrix (each row = at least one automated test)

**Install & auth**

- CLI not installed → provider shown disabled with install command; thread creation blocked.
- CLI older than minimum version → warning with upgrade command; newer than tested → allowed, logged.
- Not signed in / token expired / signed out mid-session → turn ends `error` with "Sign in with …".
- Dock-launched desktop app: binary found via login-shell PATH and known paths (`~/.local/bin`,
  Homebrew, npm global, `~/.bun/bin`).
- API-key env vars present only in shell profile → covered by existing login-shell env loading.

**Process lifecycle**

- Agent exits mid-turn (crash, OOM) → turn `error` with last stderr lines; thread usable again.
- Agent hangs: no output for N minutes while not waiting on an approval → watchdog ends the turn.
- Shared Codex process dies → every running Codex turn ends with error, process restarts lazily,
  threads resume via `thread/resume` on the next message.
- Spawn fails (EACCES, ENOENT, quarantined binary) → clear error, no orphan state.
- Rig quits or crashes → all agent process groups killed; on next boot running threads are marked
  interrupted (exists) and leftover PIDs from `server.json` are cleaned up.
- Many threads at once → configurable max concurrent agent processes; extra turns get a clear error.

**Turns & interrupt**

- Interrupt before session started, during streaming, during a tool run, while an approval is pending.
- Interrupt where the agent ignores cancel → hard kill after timeout, turn `interrupted`.
- Double interrupt, interrupt after completion → no-op, no duplicate events.
- Message sent while a turn is running → rejected (exists); later: queue or steer (Codex `turn/steer`).
- Empty response, response with only tool calls, very long output (truncate tool results at 20k, exists).

**Approvals**

- Approval arrives after the user interrupted → auto-declined, never shown.
- Duplicate or stale `approval.respond` (wrong id, already resolved) → ack error, no state change.
- Agent offers "allow for session/always" → shown as an option; Rig records it as an event.
- Auto mode → Rig answers allow without showing a card (Codex/ACP), `--force` for Cursor.
- Provider without per-tool approvals → mode toggle shows Read-only / Auto only.
- Rig restarted with approvals pending → resolved as denied on recovery (exists for Claude; extend).
- Questions to the user (Codex `requestUserInput`, MCP elicitation) → v1: declined with a notice; later: a form card.

**Sessions**

- Resume id no longer valid (agent data deleted, CLI upgraded) → start a new session, emit `notice`.
- Provider can't change after a thread's first turn (sessions aren't portable); offer "new thread".
- Model removed or unavailable → turn error lists available models; picker refreshes.

**Protocol robustness**

- Malformed JSON line, unknown method, missing fields → logged and skipped, never crash.
- Out-of-order notifications (delta after item completed) → ignored safely.
- Zod-validate every inbound message we act on; unknown extra fields allowed.

**Desktop packaging**

- Only Claude's binary stays bundled (others are detected, not shipped, to keep size sane).
- Paths with spaces/unicode, symlinked project folders (realpath, exists).

### 12.5 Testing strategy

- **Fake agents**: `test/fixtures/fake-codex.mjs` (JSON-RPC app-server) and `fake-acp.mjs`
  (ACP agent) and `fake-cursor.mjs` (stream-json) that script every edge case above: crash, hang,
  garbage lines, approval, slow cancel, invalid resume, unknown item types.
- **Shared contract suite**: one test file run against every adapter (fake + recorded): order and
  seq, streaming, approval allow/deny, interrupt in each state, crash, resume, recovery.
- **Recorded sessions**: capture real protocol transcripts (JSONL) once per provider/version, replay
  them in CI. Re-record when bumping a CLI version.
- **Real smoke tests** (`bun run doctor --live --provider <id>`): one tiny prompt per signed-in
  provider; run locally before every release.
- **CI**: GitHub Actions with lint, typecheck, unit + contract suites (fakes only, no accounts).

### 12.6 Build order

| Step | Work                                                                                                                                                   | Done when                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| A    | Contracts v2, DB migration, `ProviderRegistry`, `AgentProcess`, `JsonRpcPeer`, fake agents, shared contract suite against Claude + fake                | Claude passes suite, no behaviour change        |
| B    | UI: provider + model picker on new thread, provider badge, options-based approval card, capability-aware mode toggle, Settings → Providers status page | all fakes drivable from the UI                  |
| C    | Codex adapter                                                                                                                                          | contract suite + real smoke run                 |
| D    | ACP adapter, Gemini + OpenCode entries                                                                                                                 | contract suite + real smoke run for both        |
| E    | Cursor adapter (read-only / auto modes)                                                                                                                | contract suite + real smoke run                 |
| F    | Doctor per provider, README/docs, portfolio page update, release 0.2.0                                                                                 | fresh-Mac first run is smooth for each provider |

**Blocking input from you:** an account for each provider to run real smoke tests (Codex: ChatGPT
login or OpenAI API key; Gemini: Google login or Gemini API key; OpenCode: any provider it
supports; Cursor: Cursor account). Steps A, B and every fake/contract test can proceed without them.

### 12.7 Progress

**Step A done (2026-12-12).**

- Contracts v2:
  - `ProviderId`, `Thread.model`, approval `kind`/`title`/`options`, `optionId` on responses;
  - `notice` and `reasoning.text` events;
  - `providers.list` and `thread.setModel` commands; `providers` in the snapshot.
- DB migration v2 (`threads.model`), tested against a Rig 0.1 database.
- `agents/process.ts` (`AgentProcess`):
  - process group per agent, SIGTERM then SIGKILL (child shells too);
  - line splitter that handles partial, CRLF and oversized lines;
  - stderr tail, plus PIDs persisted to `agents.json` so a crashed server's agents are killed on next boot.
- `agents/json-rpc.ts`:
  - requests both ways, timeouts, close semantics;
  - unknown agent requests are declined so they never hang.
- `providers/registry.ts`: detection for all five agents (binary, version, sign-in), shown by `bun run doctor`.
- Orchestrator:
  - per-thread provider and model;
  - option-based approvals, validated, with auto mode picking the first allow option;
  - approvals that arrive after Stop are declined silently;
  - idle watchdog (`RIG_AGENT_IDLE_TIMEOUT_MS`, default 30 min, paused while waiting on the user);
  - concurrent turn cap (`RIG_MAX_RUNNING_TURNS`, default 8).
- UI:
  - renders agent-provided approval options, notices and reasoning;
  - agent name in place of hard-coded "Claude";
  - Read-only label for agents without per-tool approvals.
- Tests: 39 (was 10), including a real child-process fake agent (`test/fixtures/fake-agent.mjs`).
- Verified with real Claude: Write approval through the new options path.

**Carried into step C:** the shared contract suite gets parameterized over adapters once a second real adapter (Codex) exists. Today it runs against the fake adapter.

**Step B done (2026-12-12).**

- Thread header:
  - agent picker, changeable until the first message (`thread.setProvider`, enforced on the server);
  - model field with suggestions; blank means the default.
- New threads use the last agent you picked, if it's still ready.
- Each thread in the sidebar has an agent badge.
- New **Agents** page:
  - ready, needs setup, or coming soon, with version and reason;
  - a copyable fix command and a "Check again" button;
  - the sidebar shows a dot when an agent needs attention.
- Claude model suggestions: `opus`, `sonnet`, `haiku` aliases. Verified on Bedrock (`haiku` resolved to Claude Haiku 4.5).
- `RIG_PROVIDER=fake` simulates all five agents, so the whole UI can be driven offline.
- Tests: 41.

**Step C done, except a real signed-in smoke test (2026-12-12).**

- `providers/codex.ts`: one shared `codex app-server` (started lazily, restarted after a crash), with turns routed by Codex thread id.
- Sessions: `thread/start` and `thread/resume`. A resume that fails (e.g. after the app-server lost its state) starts a new thread and shows a notice.
- Modes:
  - Ask first → `approvalPolicy: on-request` + `sandbox: workspace-write`;
  - Auto-approve → `never` + `danger-full-access`.
- Approvals:
  - command and file change: Allow / Allow for this session / Deny;
  - permissions: allow for this turn or session; deny grants nothing;
  - MCP forms and user questions are declined with a notice, never left hanging.
- Items:
  - `commandExecution` → Bash card with output and exit code;
  - `fileChange` → new Patch card (unified diff);
  - MCP and dynamic tools, web search, reasoning, plan;
  - unknown item types are logged once and skipped.
- Sign-in uses `account/read` from the app server, which also works for custom model providers that need no OpenAI login. The check runs before each turn, because a signed-out Codex otherwise retries for about 15 s before failing. 401 errors are rewritten to "run `codex login`".
- Stop: `turn/interrupt`, with a 5 s fallback. A Stop before the turn began means it is never started (a race found by the contract suite).
- `test/contract.test.ts`: the shared contract suite (8 scenarios) runs against the in-process fake and against the Codex adapter driving `test/fixtures/fake-codex.mjs`. Tests: 75.
- Verified against the real codex-cli 0.177.3 while signed out:
  - doctor shows "Not signed in → codex login";
  - thread creation is refused with that fix.
- **Still to do:** one real signed-in Codex turn (needs `codex login`).

**Step D done (2026-12-12).**

- `providers/acp.ts`: a generic ACP v1 client with one shared process per agent and sessions routed by id.
- Gemini CLI (`gemini --acp`) and OpenCode (`opencode acp`) are config entries on top of it.
- Sessions:
  - `session/resume` when the agent supports it, otherwise `session/load` with the history replay suppressed;
  - a failure starts a new session with a notice.
- Model: chosen through `session/set_config_option` (config id `model`), with `session/set_model` as a fallback. A rejected model leaves a notice and the default is used.
- Tool cards appear only once the input is known (agents send an empty `rawInput` first). They map to Bash, Edit or Write (from ACP diffs or raw input), Read, Grep and WebFetch.
- Approvals use the agent's own options (Allow once / Always allow / Reject). A request arriving after Stop is answered `cancelled`.
- Stop: `session/cancel`, with a 5 s fallback for agents that never answer.
- OpenCode doesn't ask before edits by default. Rig sets `permission.edit/bash/webfetch = ask` through `OPENCODE_CONFIG_CONTENT`, merged with any inline config the user already has.
- Sign-in:
  - Gemini is signed in if an API key or Vertex env var is set, or OAuth credentials exist in `~/.gemini`. Its auth errors explain what to run;
  - OpenCode works without an account using its free models, and `opencode models` feeds the model picker.
- Tests: 97, including `test/fixtures/fake-acp.mjs` in the shared contract suite plus ACP-specific cases (replay suppression, model switching, crash recovery, an agent that ignores cancel, signed-out Gemini).
- **Verified for real with OpenCode 1.19.6** (free `opencode/big-pickle` model, no account):
  - read a file, asked before editing with OpenCode's own options, and applied the edit after approval;
  - the follow-up message resumed the session with context;
  - no processes were left behind.
- Gemini was verified signed out: doctor shows "Not signed in → gemini".

**Step E done, except a real signed-in smoke test (2026-12-12).**

- `providers/cursor.ts`: one `cursor-agent -p --output-format stream-json` process per turn.
- Modes:
  - Ask first runs **read-only** (`--mode ask`), because headless Cursor can't ask per action and plain `-p` would write without asking;
  - Auto-approve runs with `--force`.
- Sessions: `--resume <chatId>`. A missing chat is retried once in a new chat, with a notice.
- Output:
  - both tool-call shapes are handled (`{shellToolCall:{…}}` and `{tool:{case,value}}`);
  - shell, read, write, edit, delete, grep, glob, ls, semantic search, web search, fetch and MCP each map to a Rig card;
  - thinking → reasoning.
- Stop kills the process group. Sign-in errors explain `cursor-agent login`.
- Found while writing it, fixed for all adapters: `AgentProcess` now waits for stdout to drain before reporting exit, and flushes a final line that has no newline. Otherwise the last `result` line could be lost.
- The contract suite runs against `test/fixtures/fake-cursor.mjs`, skipping its 3 approval scenarios. Tests: 112 (3 skipped).
- Verified for real on cursor-agent 2026.01.28 while signed out: doctor shows "Not signed in → cursor-agent login".

All five agents now run through Rig. Real signed-in runs are still owed for Codex, Gemini and Cursor (they need accounts). Claude and OpenCode are verified end to end.

## 13. Git integration (2026-12-12)

- `apps/server/src/git.ts`:
  - status comes from `git status --porcelain=v2 --branch -z --untracked-files=all`;
  - diff for each file, against HEAD or, in a repo with no commits yet, against the empty tree;
  - commit of the selected files.
- Safety:
  - Rig only ever touches paths that `git status` reported, and escaping paths are rejected;
  - `GIT_OPTIONAL_LOCKS=0` for reads, so Rig doesn't fight the agent for `index.lock`;
  - no push and no history rewrites;
  - commits are blocked while an agent works in the project, and while merge conflicts exist.
- Commit stages exactly the chosen paths, then runs `git commit -- <paths>`, so other staged work is left alone. Renames include the old path; deletions and new files work.
- Errors are made readable: missing Git identity (with the config command), failing hooks (their output), index.lock contention, and Git not installed.
- UI: a **Changes** panel next to the thread shows:
  - the branch, how far it is ahead of or behind its remote, and a detached HEAD;
  - a file list with status letters and checkboxes;
  - inline diffs, with notices for binary and truncated files;
  - a commit message box (⌘↩ commits).

  It refreshes when it opens, when the agent finishes, and when the window gets focus. Open diffs reload on every refresh.
- Found during end-to-end testing and fixed: the server acked invalid commands with id "unknown", which left the client waiting forever. Acks now always carry the request id, and errors name the invalid field. `test/http.test.ts` covers the real WebSocket server (invalid commands, snapshot, origin check).
- Tests: 126, plus 3 skipped. Git cases run against real temporary repos, isolated from the user's Git config.

## 14. Worktree per thread (2026-12-12)

- Opt-in per thread, before the first message: `thread.setWorktree`.
  - Rig runs `git worktree add -b rig/<project>-<id> ~/.rigcode/worktrees/<project>-<id> HEAD`. The folder sits outside the project, so other agents and tools don't see it nested.
  - It needs a repo with at least one commit, and gives a clear message otherwise.
  - DB migration v3 adds `threads.worktree_path`, `worktree_branch` and `worktree_base`.
- Agent turns run with the worktree as `cwd`.
- Git commands (`git.status`, `git.diff` and `git.commit` with `threadId`) run in the thread's folder. A commit is only blocked by agents working in that same folder, so parallel worktree threads don't block each other.
- If the worktree folder was deleted, it's recreated from the branch before the next turn, with a notice. If the branch is gone too, the turn fails with a clear explanation.
- Deleting a thread:
  - removes a clean worktree folder;
  - keeps a dirty one and tells the user why;
  - **never deletes the branch**, so committed work is safe.
- UI:
  - a "Worktree" toggle on new threads; once on, a branch chip (click it to undo, before the first message);
  - a branch icon in the sidebar and the worktree path in the header;
  - the Changes panel follows the thread's folder;
  - the header wraps when space is tight.
- Tests: 6 new worktree cases against real repos (isolation, commits on the branch only, delete clean or dirty, restore, missing branch, preconditions). Total 135, plus 3 skipped.
- Merging back: see section 15.

## 15. Merge back, thread organization, code highlighting (2026-12-12)

**Merging a worktree thread back** (Changes panel, worktree threads only). `git.status` with a worktree thread also reports `worktree {branch, base, ahead, behind}`.

- `git.mergeIntoBase` runs `git merge --no-ff` of `rig/…` into the base branch in the project folder. It refuses, with the reason, when:
  - the thread has uncommitted changes, or a merge in progress;
  - the project folder is on another branch, detached, or has uncommitted tracked changes (untracked files are fine);
  - there is nothing to merge;
  - an agent is working in the thread or in the project folder.
    On conflicts it runs `git merge --abort`, so the user's own checkout is never left half merged.
- `git.updateFromBase` merges the base branch into the thread's branch inside the worktree. Conflicts are left there (the worktree is isolated), so the agent can fix them.
- Finishing a merge: while `MERGE_HEAD` exists, `git.commit` commits every file together (Git can't commit part of a merge) and refuses while conflict markers remain. `git.abortMerge` cancels.
- Git writes on one repository (commit, merge, update, abort, worktree creation) run one at a time.
- Fixed while testing: pressing Stop while the worktree was being prepared no longer starts the agent.

**Threads**

- Rename: double-click in the sidebar or click the header title. It doesn't reorder the list. Titles are 1 to 200 characters and not blank.
- Archive: migration v4 adds `threads.archived_at`. Archived threads move to a per-project "Archived (n)" list. Running threads can't be archived, and sending a message unarchives.
- Search (⌘K): titles match instantly; `thread.search` matches message text (SQL `LIKE` with `%` and `_` escaped, one hit per thread, with a snippet). Picking a hit opens the thread at that message.

**Code**: Markdown code blocks with a language are highlighted (rehype-highlight with the highlight.js common set, no guessing). They have a copy button. Files written by the agent are colored by extension.

Tests: 11 new (merge, update, conflicts, abort, locking, rename, archive, search). Total 146, plus 3 skipped.

## 16. T3 Code parity campaign (2026-12-15)

**Goal:** close the gap with T3 Code without leaving major surfaces behind. Waves run in
**parallel tracks** once Wave 0 foundations land enough to keep quality.

**Definition of done (not “zero bugs forever”):**

1. Contract + fake-provider tests for every new edge case.
2. Shared adapter contract suite green; real smoke before each release.
3. Unknown protocol → generic card + log; never crash the server/UI.
4. No known P0/P1 open when a wave ships.

| Wave               | Track                                                                                       | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0 Foundation**   | Process cleanup audit, long-thread virtualization, CI, crash/auth UX                        | mostly done (lifecycle tests + error toast/CTA; virtualization + CI shipped)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **1 Core loop**    | 4 permission modes, one-click commit→push→PR, terminal polish, attachments, command palette | done for modes/Ship/palette (terminal polish ongoing)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **2 Agents**       | ACP registry agents, Grok/Muse/Antigravity, mid-thread handoff, subagents                   | `pi` + `kiro` + `fx` + **`grok`** (`grok agent stdio`) + **`muse`** (`muse-acp` + `muse`) + **`agy`** (`agy acp` / Antigravity) live as ProviderId; **handoff + subagents.list live**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **3 Remote**       | Always-on host, Tailscale, Connect-style relay, multi-env, mobile push                      | host.service + Tailscale + **LAN peer scan** (`/__rig/discover`, budgeted /24 + `lan-peers.json`) + host/env push events live; **mobile push device registry** (`push.status` / `register` / `unregister` / `test` — SQLite local tokens only, no APNs/FCM); **relay discovery live** (`relay.status` / `register` + `environment.list` `kind: "relay"`) via `~/.rigcode/relay.json` `{ url, token? }` and/or Tailscale Funnel/Serve URL detection — **not** a Rig-hosted Connect; `implemented: true` only when an endpoint exists; **LaunchAgent path live** (`host.daemon` status + `host.daemon.generate` plist preview + `host.daemon.install` with `confirm: true` only — never silent system install); systemd/Windows Service + APNs/FCM + public Connect still TODO |
| **4 Workspace OS** | Browser preview, devices, workflows, dictation, thread groups / pop-out                     | thread groups live (SQLite + create/list/update/delete); **`browser.preview` live** (in-memory sessions + soft-fail system-browser open, Changes Preview button); **`devices.list` live** (iOS `simctl` + Android `adb`, soft-fail empty when tools missing); **`workflows.list` live** (built-in catalog / optional `workflows.json`, no runner); **`dictation.status` live** (honest `unavailable`/`idle`, never fake listening); **thread pop-out live** (`thread.popOut` + group `poppedOut`, desktop IPC → detached BrowserWindow with `?threadId=` / `?groupId=`, soft-fail toast in browser)                                                                                                                                                                          |
| **5 Git universe** | Multi-forge + Linear/Jira, PR stacks, watch, multi-repo                                     | Nearly complete: `forge.list` live; `issues.list` priority GitHub (`gh` when origin works) → Linear GraphQL (`LINEAR_API_KEY` / `RIG_LINEAR_API_KEY`) → thin Jira stub (`JIRA_API_TOKEN`+`JIRA_BASE_URL`+`JIRA_EMAIL`) → empty `tracker: none`; heuristic `prStack.list` (open PR base→head chains); `repos.list` from Store projects (“Rig projects” workspace). Soft-fail never throws; missing keys skip silently                                                                                                                                                                                                                                                                                                                                                         |
| **6 Polish**       | Perf under heavy parallel load, keyboard-first UX, docs, Windows                            | started — keyboard + verify docs; Windows still blocked (below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

**How to verify Waves 0–5:** [docs/parity.md](docs/parity.md). **Keyboard:** [docs/KEYBOARD.md](docs/KEYBOARD.md).

**Wave 6 slice (2026-12-15):** wired Focus composer (⌘L), Toggle Changes (⌘⇧E), Ship (⌘⇧↩) into
`installShortcuts` + Command Palette; Settings list updated. Thread list already virtualized
(`ThreadView` + `@tanstack/react-virtual`) — no memo spam. No fake Windows build.

### Windows desktop (honest status)

`apps/desktop` packaging exists and `electron-packager` will emit a folder for whatever
`process.platform` you run on, but **shipping Windows is blocked**:

- [ ] No Windows CI job or `package:desktop` artifact (only macOS arm64 DMG + packs are released today)
- [ ] Native modules (`node-pty`, `better-sqlite3`) need win32 rebuild / prebuilds verified
- [ ] No `.exe` / Squirrel / MSI installer, code signing, or SmartScreen story
- [ ] First-launch / PATH / Claude runtime download paths are macOS-oriented
- [ ] Auto-update feed (`latest.json`) only advertises `Rig-macOS-*.dmg`

Until those land, README stays “macOS for now.” Do not claim a Windows build.

**Beat, don’t only match:** faster Mac Claude/Codex path, honest Cursor modes, local-first
(core works without cloud account), keep T3/Claude history import lead.
