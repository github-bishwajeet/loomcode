---
name: run-rig-locally
description: Start a throwaway Rig server with the fake agent and a temporary data folder to try a change in the real UI, without spending tokens or touching the user's installed Rig, data or other apps. Use when asked to run, test, preview or screenshot Rig.
---

# Run Rig locally, safely

Use a throwaway server, never the user's own Rig. Nothing here spends tokens or touches
`~/.rigcode`, `/Applications/Rig.app` or other running apps.

## 1. Build the UI and start a server

```sh
nvm use
bun install
bun run --cwd apps/web build             # the server serves apps/web/dist

DATA=$(mktemp -d)                         # fresh, empty data folder
cd apps/server
RIG_DATA_DIR="$DATA" RIG_SERVE_WEB=1 RIG_PORT=4932 RIG_PROVIDER=fake \
  node_modules/.bin/tsx src/index.ts > "$DATA/server.log" 2>&1 &
echo $! > "$DATA/server.pid"
```

- `RIG_PROVIDER=fake` simulates every agent. Never run tests against real agents.
- Pick a port nothing else uses (check first with `lsof -i tcp:4932`). Never stop whatever is
  already on a port; choose another one.
- Open `http://127.0.0.1:4932`.

## 2. Add a project to try things on

Use a scratch folder, not the user's real projects, unless they asked:

```sh
PROJ=$(mktemp -d) && git -C "$PROJ" init -q
node -e '
const ws = new WebSocket("ws://127.0.0.1:4932/ws");
ws.onopen = () => ws.send(JSON.stringify({ id: "1", command: { type: "project.add", path: process.argv[1] } }));
ws.onmessage = (e) => { console.log(String(e.data).slice(0, 200)); process.exit(0); };
' "$PROJ"
```

## 3. Integrations

Point integrations at local fakes instead of real accounts: `RIG_SLACK_API`, `RIG_LINEAR_API` and
similar env vars take a base URL. Only use the user's real accounts when they asked for that, read
only, and never post, create, close or merge anything.

## 4. Clean up

Stop only what you started, by PID, then delete the temp folders:

```sh
kill "$(cat "$DATA/server.pid")"
rm -rf "$DATA" "$PROJ"
```

Never use `pkill -f`, `killall` or a broad pattern: the user's installed Rig runs the same server
code and would be killed too.

## Packaged desktop builds

To try a packaged `Rig.app` from `apps/desktop/release`, copy it to a temp folder, create
`no-move-prompt` in a temp `RIG_DATA_DIR`, and launch it with its own `--user-data-dir`.
Otherwise it can offer to replace the installed app.
