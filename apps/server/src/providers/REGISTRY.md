# ACP registry agents (Wave 2)

Rig drives ACP-speaking CLIs through `createAcpProvider` in `acp.ts`. Gemini, OpenCode, Pi, Kiro,
fx, Grok, Muse, and Antigravity (`agy`) are the reference implementations at the bottom of that
file.

## Add a new binary

1. **Pick an id** — lowercase slug. Use `AcpAgentId` in `@rigcode/contracts`
   until the agent is promoted into the `ProviderId` enum (`PlannedAcpAgentId` is empty now that
   `pi` / `kiro` / `fx` / `grok` / `muse` / `agy` shipped).

2. **Define an `AcpSpec`** next to `geminiSpec` / `opencodeSpec` / `piSpec` / `kiroSpec` /
   `fxSpec` / `grokSpec` / `museSpec` / `agySpec`:

   | Field                 | Meaning                                                                                           |
   | --------------------- | ------------------------------------------------------------------------------------------------- |
   | `id`                  | Must match a `ProviderId` once the adapter ships (until then, keep spec local / feature-flagged). |
   | `name`                | Display name in Manage / Agents.                                                                  |
   | `binaries`            | Names tried with `findBinary` (e.g. `["pi-acp"]`).                                                |
   | `args`                | argv that enables ACP mode (e.g. `["acp"]`, `["--acp"]`, or `[]` when the binary is ACP-only).    |
   | `minVersion`          | Oldest CLI version Rig tests against.                                                             |
   | `install` / `upgrade` | Allowlisted setup strings for doctor / Manage.                                                    |
   | `signInFix`           | Terminal command when `signedIn` is false.                                                        |
   | `detect`              | Optional override when `--version` is missing or detection needs extra binaries.                  |

3. **Export the adapter** — `export const piProvider = createAcpProvider(piSpec);`

4. **Register in `apps/server/src/index.ts`** — add to the `adapters` map keyed by `ProviderId`.

5. **Detection** — add a `ProviderSpec` entry in `registry.ts` `upcomingProviders` (required for
   fake-provider mode; live mode prefers the adapter’s `detect()`).

6. **Tests** — extend `fake-acp.mjs` or add a fixture; cover with `acp.test.ts` / `contract.test.ts`.

No protocol changes are required: one agent process per provider, sessions keyed by Rig `sessionId`.

## Pi (`pi`) — shipped assumptions

Pi itself (`@earendil-works/pi-coding-agent`, binary `pi`) does **not** speak ACP. It exposes RPC
(`pi --mode rpc`). The community bridge [`pi-acp`](https://www.npmjs.com/package/pi-acp) speaks ACP
over stdio and spawns `pi` in RPC mode (same path Zed’s ACP registry uses).

| Choice        | Value                                                   | Notes                                                                                               |
| ------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| ACP binary    | `pi-acp`                                                | Empty argv — the process _is_ the ACP server.                                                       |
| Companion CLI | `pi`                                                    | Must be on PATH; `pi-acp` fails without it.                                                         |
| Install       | `npm install -g @earendil-works/pi-coding-agent pi-acp` | Both packages. Official installer `curl -fsSL https://pi.dev/install.sh \| sh` also works for `pi`. |
| Min `pi-acp`  | `0.0.36`                                                | Current published line; no `--version` flag — Rig reads nearby `package.json`.                      |
| Min `pi`      | ≥ 0.99.0 (1.x today)                                    | Per `pi-acp` README; Rig does not pin `pi`’s version string separately.                             |
| Auth          | `~/.pi/agent/auth.json` or API-key env vars             | Sign-in: run `pi` and `/login` (or set e.g. `ANTHROPIC_API_KEY`).                                   |
| Logout        | Interactive `/logout` in `pi`                           | No shell one-liner (same as Gemini).                                                                |

If upstream adds native `pi --acp` / `pi acp`, prefer that binary and retire the `pi-acp` dependency.

## Kiro (`kiro`) — shipped assumptions

Kiro CLI (AWS) **does** speak ACP natively: `kiro-cli acp`. Rig drives that process directly
(same pattern as Gemini/OpenCode). The community [`kiro-acp-bridge`](https://www.npmjs.com/package/kiro-acp-bridge)
exists for Zed (translates `session/set_config_option` ↔ Kiro’s older `session/set_model`); Rig’s
`applyModel` already supports both APIs, so the bridge is not required.

| Choice               | Value                                                                                                                                    | Notes                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| ACP binary           | `kiro-cli`                                                                                                                               | Args `["acp"]`. Optional `--agent-engine v2\|v3` (v2 is Kiro’s default). |
| Install              | `curl -fsSL https://cli.kiro.dev/install \| bash`                                                                                        | Official installer; often lands in `~/.local/bin` or macOS app bundle.   |
| Min version          | `2.28.0`                                                                                                                                 | Verified ACP surface (2.21+ had ACP; Rig pins the bridge-verified line). |
| Auth                 | `kiro-cli login`                                                                                                                         | Builder ID / Google / GitHub / IdC.                                      |
| Credential heuristic | `~/Library/Application Support/kiro-cli/data.sqlite3` (macOS) or Linux/Windows equivalents; also `~/.aws/sso/cache/kiro-auth-token.json` | Presence ⇒ signed in; absence ⇒ not signed in. Not a live token check.   |
| Logout               | `kiro-cli logout`                                                                                                                        | Shell one-liner (Manage → Sign out).                                     |
| Override             | `KIRO_CLI_PATH`                                                                                                                          | Absolute path when Dock PATH hides the binary.                           |

If Kiro ships a dedicated ACP-only binary or retires `kiro-cli acp`, update `kiroSpec.binaries` /
`args` and this table. Prefer native ACP over reintroducing `kiro-acp-bridge`.

## fx (`fx`) — shipped assumptions

**What “fx” means here:** [Vercel Labs’ fx](https://fx.sh) coding agent (`vercel-labs/fx`), **not**
Factory Droid (`factory-droid` / `droid` in the ACP registry) and **not** Anton Medvedev’s JSON
CLI also named `fx` on npm.

fx **does** speak ACP natively: `fx acp` over stdio
([docs](https://fx.sh/docs/using-fx/acp)). Rig drives that process directly (same pattern as
Kiro/OpenCode).

| Choice               | Value                                                                                                                  | Notes                                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| ACP binary           | `fx`                                                                                                                   | Args `["acp"]`. Optional `--permission-mode`, `--provider`, `--model`, etc.                                      |
| Install              | `curl -fsSL https://fx.sh/setup.sh \| bash`                                                                            | Official installer; lands in `~/.local/bin` (macOS/Linux).                                                       |
| Upgrade              | `fx upgrade`                                                                                                           | Auto-upgrade exists; Rig sets `FX_AUTO_UPGRADE=0` on the ACP process.                                            |
| Min version          | `0.0.6`                                                                                                                | Community ACP SDKs target this; docs line verified at ≥ 0.0.20.                                                  |
| Auth                 | `fx login`                                                                                                             | Providers: vercel / google / codex / grok, or env `AI_GATEWAY_API_KEY` / `GEMINI_API_KEY` / `VERCEL_OIDC_TOKEN`. |
| Credential heuristic | `~/.fx/{auth.json,api-key,google-auth.json,gemini-api-key,chatgpt-auth.json,grok-auth.json}` (or `$FX_HOME`); env keys | On macOS, Vercel/Google often live in Keychain only → heuristic returns unknown (`null`) if no files/env.        |
| Logout               | `fx logout`                                                                                                            | Shell one-liner (Manage → Sign out).                                                                             |
| Override             | `FX_CLI_PATH`                                                                                                          | Absolute path when Dock PATH hides `~/.local/bin/fx`.                                                            |

**PATH collision:** if Anton Medvedev’s JSON `fx` appears first on `PATH`, `--version` / ACP spawn
will fail oddly — install Vercel’s fx and ensure `~/.local/bin` precedes that binary, or set
`FX_CLI_PATH`.

## Grok (`grok`) — shipped assumptions

**What “Grok” means here:** [xAI Grok Build](https://x.ai/cli) (`xai-org/grok-build`), the
terminal coding agent — **not** the chat API alone and **not** Cursor’s Grok Build cloud product
wrapping. Official CLI speaks ACP natively: `grok agent stdio`
([docs](https://docs.x.ai/build/overview)).

| Choice      | Value                                            | Notes                                                        |
| ----------- | ------------------------------------------------ | ------------------------------------------------------------ |
| ACP binary  | `grok`                                           | Args `["agent", "stdio"]`.                                   |
| Install     | `curl -fsSL https://x.ai/cli/install.sh \| bash` | Official installer.                                          |
| Upgrade     | `grok update`                                    |                                                              |
| Min version | `1.0.0`                                          | ACP is first-class; community adapters verify ≥ 1.0.100.     |
| Auth        | `grok login`                                     | `~/.grok/auth.json` (or `$GROK_HOME`); or env `XAI_API_KEY`. |
| Logout      | `grok logout`                                    | Shell one-liner (Manage → Sign out).                         |
| Override    | `GROK_CLI_PATH` / `GROK_BUILD_PATH`              | Absolute path when Dock PATH hides the binary.               |

## Muse (`muse`) — shipped assumptions

Muse Code itself (`muse`, Meta) speaks **MSP** (`muse serve`), not ACP. The community bridge
[`@brokkai/muse-acp`](https://www.npmjs.com/package/@brokkai/muse-acp) speaks ACP over stdio and
spawns `muse serve` (same path Zed / JetBrains use). Do **not** confuse with the thinner
`muse-acp@0.1.0` package or with driving Muse via HTTP API only.

| Choice         | Value                                                                                 | Notes                                                                        |
| -------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| ACP binary     | `muse-acp`                                                                            | Empty argv — the process _is_ the ACP server.                                |
| Companion CLI  | `muse`                                                                                | Must be on PATH (or `MUSE_BIN`); `muse-acp` fails without it.                |
| Install        | `curl -fsSL https://dev.meta.ai/install.sh \| sh && npm install -g @brokkai/muse-acp` | Muse + bridge.                                                               |
| Min `muse-acp` | `0.29.0`                                                                              | `@brokkai/muse-acp` line; version from `--version` or nearby `package.json`. |
| Auth           | `~/.config/muse/auth.json`                                                            | Sign-in: run `muse` interactively.                                           |
| Logout         | Interactive in `muse`                                                                 | No shell one-liner (same as Gemini / Pi).                                    |
| Override       | `MUSE_ACP_PATH` / `MUSE_BIN`                                                          | Absolute paths when Dock PATH hides binaries.                                |

If Meta ships native `muse --acp` / `muse acp`, prefer that binary and retire the bridge.

## Antigravity (`agy`) — shipped assumptions

Google Antigravity CLI **does** speak ACP natively: `agy acp`. Rig drives that process directly
(same pattern as Kiro/fx). Prefer native ACP over community `antigravity-acp` / `agy-acp`
bridges.

| Choice      | Value                                                          | Notes                                                        |
| ----------- | -------------------------------------------------------------- | ------------------------------------------------------------ |
| ACP binary  | `agy`                                                          | Args `["acp"]`. Display name in Rig: **Antigravity**.        |
| Install     | `curl -fsSL https://antigravity.google/cli/install.sh \| bash` | Official installer.                                          |
| Min version | `1.5.10`                                                       | ACP surface used by OpenCode’s agy plugin.                   |
| Auth        | First `agy` launch / keyring; or `GEMINI_API_KEY` / ADC        | Heuristic: env keys or `~/.gemini/…`; else unknown (`null`). |
| Logout      | Interactive `/logout` in `agy`                                 | No shell one-liner.                                          |
| Override    | `AGY_CLI_PATH` / `AGY_BIN`                                     | Absolute path when Dock PATH hides the binary.               |

**ToS (honest):** Google’s Antigravity terms warn about third-party products accessing the service
with a personal Antigravity OAuth login. Rig only spawns the official `agy` binary; credentials
stay inside agy. Users who want to avoid that risk should authenticate with an API key / Vertex
ADC instead of Antigravity OAuth.
