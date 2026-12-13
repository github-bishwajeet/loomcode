<img src="apps/web/public/icon.svg" width="64" height="64" alt="">

# Rig

A local-first desktop app for coding agents. Point it at a project folder, pick an agent, watch it
work in real time, and approve file edits and commands before they run.

> Status: early preview. See [PLAN.md](PLAN.md) for the roadmap.

## Supported agents

Rig drives the agent CLIs you already have, using their own sign-in. The **Agents** page in the app
(and `bun run doctor`) shows what's installed and how to fix anything that isn't ready.

| Agent           | Install                                        | Sign in                                         | Before each action        |
| --------------- | ---------------------------------------------- | ----------------------------------------------- | ------------------------- |
| **Claude Code** | downloaded by Rig                              | `claude auth login`, API key, Bedrock or Vertex | Ask first or Auto-approve |
| **Codex**       | `npm install -g @openai/codex`                 | `codex login`                                   | Ask first or Auto-approve |
| **Gemini CLI**  | `npm install -g @google/gemini-cli`            | run `gemini` once, or `GEMINI_API_KEY`          | Ask first or Auto-approve |
| **OpenCode**    | `npm install -g opencode-ai`                   | none needed for free models                     | Ask first or Auto-approve |
| **Cursor**      | `curl https://cursor.com/install -fsS \| bash` | `cursor-agent login`                            | Read-only or Auto-approve |

Cursor's headless mode can't ask before each action, so Rig runs it read-only unless you switch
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

Rig also runs as a native desktop app (macOS for now), like T3 Code: double-click to open, no
terminal needed.

```sh
bun run package:desktop   # builds apps/desktop/release/Rig-darwin-arm64/Rig.app + a .dmg
bun dev:desktop           # desktop window with hot reload while developing
```

Drag `Rig.app` into **Applications** (or open the `.dmg`). The app bundles its own server and reads your login shell's environment, so your agents' logins (including
API key / Bedrock / Vertex settings) and CLIs on your PATH work when launched from the Dock. Logs:
`~/.rigcode/logs/desktop.log`.

### Mobile (preview)

The Expo app in `apps/mobile` is a **remote console** for the desktop server — not a separate cloud
Rig. Agents still run on your Mac. Download links live next to Mac on
[jeetstack.com/rig](https://jeetstack.com/rig/) (`Rig-android.apk` / `Rig-ios.ipa` on each GitHub
release). The phone checks the same `latest.json` feed as Mac and prompts when a newer build ships.

**Preferred:** same **Rig account** (Google / GitHub via Clerk) on desktop and phone.

1. Copy `.env.example` → `.env` / `apps/web/.env` / `apps/mobile/.env` and set Clerk keys (enable Google + GitHub SSO in the [Clerk](https://dashboard.clerk.com) dashboard).
2. Mac: **Settings → Account** → sign in; **Settings → Mobile → Allow mobile on this Wi‑Fi**, restart Rig.
3. Phone (same Wi‑Fi): install Rig Mobile, sign in with the same account — Rig scans the LAN and connects.

**Advanced:** QR / pairing code still works without Clerk (`~/.rigcode/pairing.json`). Treat the code like a password.

```sh
cd apps/mobile
bun install
bun start          # or: bun run dev:mobile from the repo root (Expo Go / dev client)
```

**Release builds** (what the download buttons serve):

```sh
cd apps/mobile
eas build --platform android --profile production   # APK
eas build --platform ios --profile production        # IPA (needs Apple creds)
# then, with the downloaded artifacts:
node ../../scripts/attach-mobile-release.mjs --android ./Rig.apk --ios ./Rig.ipa
```

Dev with Expo Go still works for SDK 58. Production installs use the native builds above.

The disk image is about 95 MB. The Claude binary (about 95 MB more) isn't in it: Rig downloads it
the first time it opens, while the intro light circles the window with the progress, into
`~/.rigcode/runtime/`. It checks the binary's SHA-256 before using it, and falls back to
Anthropic's npm package if GitHub is unreachable. Other agents work while it downloads.

The easiest way to install the latest release is this command in Terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/github-bishwajeet/rigcode/main/scripts/install-mac.sh | sh
```

It downloads the `.dmg` from GitHub Releases, copies `Rig.app` into Applications and opens it.

Rig is ad-hoc signed, not notarized yet. If you download the `.dmg` in a browser instead, macOS
says it "could not verify Rig is free of malware" the first time, before Rig itself gets to run.
To open it once:

1. Try to open Rig, then click **Done** on the warning.
2. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to
   the Rig message (it shows for about an hour after the attempt). Confirm with your password.

Or in Terminal: `xattr -dr com.apple.quarantine /Applications/Rig.app`. After that, Rig opens
normally. Notarized builds are planned.

Rig keeps itself up to date. It checks GitHub for a new release a few seconds after it opens and
every few hours after that, downloads it in the background, and installs it the next time you
quit (or right away from **Restart to update** in the sidebar). Updates are small: the app is split
into packs (Electron and Rig itself), and only packs that changed are downloaded, usually a
megabyte or two. When a new version needs a newer Claude binary, that's downloaded before the
update is offered. It falls back to the full disk image if anything goes wrong.

To publish a release: `bun run package:desktop` (writes the DMG, the packs and `latest.json` to
`apps/desktop/release/`), push the `vX.Y.Z` tag, then `node scripts/release.mjs --notes notes.md`.
Packs that an earlier release already published are reused from there instead of uploaded again.
The Claude binary goes into its own `claude-<version>` release (never marked latest), created the
first time a Rig release uses that version.

Once Rig is open, it walks you through the rest: a setup guide checks Git and every agent, runs
install and sign-in commands in Terminal for you, and turns each step green as soon as it's done.
If macOS blocks a project folder (Desktop, Documents, Downloads, external drives), Rig opens the
right System Settings pane and adds the folder by itself once access is on.

## Commands

| Command                              | What it does                                                            |
| ------------------------------------ | ----------------------------------------------------------------------- |
| `bun dev`                            | Run server + UI in dev mode (hot reload)                                |
| `bun dev:desktop`                    | Same, inside the desktop window                                         |
| `bun run package:desktop`            | Build `Rig.app` and a `.dmg`                                            |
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
                                        └─ SQLite (built-in node:sqlite) at ~/.rigcode/rig.db
apps/desktop (Electron) runs the same server in the background and shows the UI in a window
```

- The UI sends **commands** (`turn.send`, `approval.respond`, …); the server streams back
  **events**. Every event is stored with a sequence number, so restarts and reconnects replay
  exactly what was missed.
- Shared message types live in `packages/contracts`. Each agent has an adapter in
  `apps/server/src/providers/` that translates its protocol into the same events, and every adapter
  must pass the shared contract tests in `apps/server/test/contract.test.ts`.
- **Worktrees:** a thread can get its own Git worktree on a `rig/…` branch, so agents working in
  parallel never touch each other's files or yours. The Changes panel commits there, merges the
  branch back into the branch it started from (never leaving your checkout half merged), and can
  bring in new commits from that branch. Rig never pushes.
- **Threads** can be renamed, archived, and searched by title or message text (⌘K).
- **Ask first** mode (the default) pauses on every file edit or command for your approval.
  **Auto-approve** lets the agent run them without asking. Approval buttons come from the agent
  (e.g. "Allow for this session").

## Configuration

| Env var                     | Default            | Purpose                                                                            |
| --------------------------- | ------------------ | ---------------------------------------------------------------------------------- |
| `RIG_DATA_DIR`              | `~/.rigcode`       | Where the database lives                                                           |
| `RIG_PORT`                  | `4580`             | Server port (falls back to the next free one if busy)                              |
| `RIG_PROVIDER`              | `claude`           | Set to `fake` to simulate every agent without spending tokens                      |
| `RIG_AGENT_IDLE_TIMEOUT_MS` | `1800000` (30 min) | Stop a turn when the agent is silent this long (time waiting on you doesn't count) |
| `RIG_MAX_RUNNING_TURNS`     | `8`                | Most turns running at once across all threads                                      |

## Security

The server only listens on `127.0.0.1` and rejects WebSocket connections from non-local web
pages. Agents run with your user's permissions inside the project folder, so keep **Ask first**
on for projects you care about. Codex in Ask first mode also runs inside its own workspace sandbox.
