# T3 Code parity — how to verify (Waves 0–5)

Companion to [PLAN.md §16](../PLAN.md). This is a **smoke checklist**, not a guarantee of zero bugs.

## Quick CI / unit gate

```sh
bun test                 # server + contracts (fakes)
# or from apps/server: bun test
```

CI: `.github/workflows/ci.yml` (lint, typecheck, tests).

## Wave 0 — Foundation

| Piece                       | How to verify                                                                                                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Process lifecycle / cleanup | `bun test apps/server/test/lifecycle.test.ts` (and boot with a stale PID file → cleaned)                                                                                                  |
| Long-thread virtualization  | Open a thread with a long history: scroll stays smooth; find (⌘F) still jumps to hits. Implemented with `@tanstack/react-virtual` in `ThreadView` — no extra memo pass needed for Wave 6. |
| Crash / auth UX             | Kill an agent mid-turn or remove auth → toast / CTA, UI does not white-screen                                                                                                             |
| CI                          | Push or open a PR → Actions green                                                                                                                                                         |

## Wave 1 — Core loop

| Piece                     | How to verify                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| Permission modes          | `bun test apps/server/test/approval-modes.test.ts`; UI Mode toggle cycles ask / auto-edits / auto / full |
| Ship (commit → push → PR) | Dirty branch + `gh` ready → Changes → **Ship** or **⌘⇧↩**; dialog for message/PR when needed             |
| Command palette           | **⌘⇧P** → actions run (sidebar, terminal, Changes, Ship, views)                                          |
| Attachments               | Paste / drop image into composer → appears in bubble                                                     |
| Terminal                  | **⌘J** opens xterm in the thread folder                                                                  |

## Wave 2 — Agents

| Piece                          | How to verify                                                                                                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Registry / ACP scaffold        | Providers list includes registry agents; see `apps/server/src/providers/REGISTRY.md`                                                                                                                                                       |
| First registry agent (`pi`)    | Pick `pi` on a new thread when installed; fake/contract coverage via ACP tests                                                                                                                                                             |
| Registry agents (`kiro`, `fx`) | Pick `kiro` / `fx` when installed; `fx` = Vercel Labs `fx acp` (not Factory Droid)                                                                                                                                                         |
| Grok / Muse / Antigravity      | Pick `grok` (`grok agent stdio`), `muse` (`muse-acp` + `muse`), or `agy` (`agy acp`) when installed; see REGISTRY.md                                                                                                                       |
| Mid-thread handoff / subagents | `thread.handoff` creates a child thread on `toProvider` (optional summary seed); `subagents.list` returns children via `parent_thread_id`. Agent picker shows **handoff** when mid-thread. `bun test apps/server/test/wave-agents.test.ts` |

## Wave 3 — Remote

| Piece                                  | How to verify                                                                                                                                                                                                                                                                                      |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host service + Tailscale + push events | Settings / env for always-on host; `apps/server/test/remote.test.ts`                                                                                                                                                                                                                               |
| Mobile push device registry            | `push.status` / `push.register` / `push.unregister` / `push.test` — local SQLite tokens only (no APNs/FCM); `apps/server/test/push.test.ts`                                                                                                                                                        |
| Mobile remote console                  | Same Clerk account on Mac + phone on LAN; see README Mobile section                                                                                                                                                                                                                                |
| Connect-style relay                    | `relay.status` / `relay.register` + `environment.list` `kind: "relay"` — honors `~/.rigcode/relay.json` `{ "url", "token"? }` and detects Tailscale Funnel/Serve HTTPS URLs; `implemented: true` only when an endpoint exists; no Rig-hosted public Connect yet. `apps/server/test/remote.test.ts` |
| Always-on LaunchAgent daemon           | `host.daemon` probes `~/Library/LaunchAgents/com.rigcode.host.plist` + launchctl; `host.daemon.generate` returns plist/unit preview; `host.daemon.install` writes + `launchctl load` **only** with `confirm: true` (never silent). Linux/Windows soft-fail TODO. `apps/server/test/remote.test.ts` |

## Wave 4 — Workspace OS

| Piece           | How to verify                                                                                                                                                                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thread groups   | Create / list / rename / delete groups in UI; persisted in SQLite                                                                                                                                                                                    |
| Thread pop-out  | Desktop: thread menu / header / group → **Pop out** opens a detached BrowserWindow (`?popout=1&threadId=` / `groupId=`); `thread.popOut` sets group `poppedOut`; browser soft-fails with toast “Desktop only”. Re-click focuses the existing window. |
| Browser preview | `browser.preview` — tracks sessions in memory, soft-fail OS open (`opened`), default `http://127.0.0.1:3000`; Changes → Preview; `apps/server/test/wave-workspace.test.ts`                                                                           |
| Devices         | `devices.list` — iOS Simulator via `xcrun simctl list devices available -j` (macOS); Android via `adb devices -l` when on PATH; missing tools → empty + `implemented: true`; `apps/server/test/wave-workspace.test.ts`                               |
| Workflows       | `workflows.list` — built-in documentation stubs (Ship PR, Handoff, …) or `~/.rigcode/workflows.json`; catalog only, no runner                                                                                                                        |
| Dictation       | `dictation.status` — `unavailable` on server (no mic) or `idle` if desktop Speech env detected; never fakes `listening`                                                                                                                              |

## Wave 5 — Git universe

| Piece                    | How to verify                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forge remotes            | `forge.list` — classifies origin + remotes (github/gitlab/bitbucket/other)                                                                                                                                                                                                                                                                                                                                           |
| Issues                   | `issues.list` — prefer GitHub (`gh issue list`) when origin is GitHub and `gh` works; else Linear GraphQL `issues` when `LINEAR_API_KEY` / `RIG_LINEAR_API_KEY` set (optional `query` → title filter); else thin Jira search when `JIRA_API_TOKEN`+`JIRA_BASE_URL`+`JIRA_EMAIL` set; else empty + `tracker: none`. Soft-fail never throws; no key → skip silently. Tests: `wave-git.test.ts` (mocked `gh` / `fetch`) |
| PR stacks                | `prStack.list` — open GitHub PRs via `gh pr list`, grouped into stacks by base→head chains (length ≥ 2); empty + `implemented: true` if gh/non-GitHub                                                                                                                                                                                                                                                                |
| Multi-repo               | `repos.list` → one “Rig projects” workspace from Store open projects (empty + `implemented: true` when none)                                                                                                                                                                                                                                                                                                         |
| Worktree merge / Changes | Worktree thread → Changes → merge/update into base (see PLAN §15)                                                                                                                                                                                                                                                                                                                                                    |

## Wave 6 — Polish (in progress)

| Piece           | How to verify                                                     |
| --------------- | ----------------------------------------------------------------- |
| Keyboard        | [docs/KEYBOARD.md](./KEYBOARD.md)                                 |
| Perf            | Virtualized thread list (Wave 0); no useMemo spam added           |
| Windows desktop | See [PLAN.md](../PLAN.md) §16 Windows note — **not packaged yet** |
