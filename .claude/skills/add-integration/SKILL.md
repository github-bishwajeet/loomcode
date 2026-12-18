---
name: add-integration
description: Add or change a Rig integration (GitHub, GitLab, Bitbucket, Slack, Linear, Jira, status pages, news feeds and similar) the Rig way: free APIs only, the user's own token, contracts first, a local fake for tests. Use before adding any feature that calls an outside service.
---

# Add an integration

Read `AGENTS.md` first. These steps apply its rules to features that talk to another service.

## Before writing code

1. **It must be free.** The API has to work on the service's free plan with the user's own
   account or token, with no card on file. No paid tiers, no metered APIs, no Rig-owned keys. If
   it isn't free, don't build it; open an issue instead.
2. **Prefer the user's own token** stored locally, or a CLI they already signed in to (like `gh`).
   Rig never runs a server-side proxy for an integration.
3. **Ask for the fewest scopes.** Read-only unless the feature needs writes, and say why in the
   setup text.
4. A new hosted service (anything Rig itself would run or depend on) needs the maintainer's
   approval in an issue first.

## Building it

1. **Contracts first.** Add the command schema to the `Command` union and the result types in
   `packages/contracts/src/index.ts`. Bound every string and array (`.max()`).
2. **Server module** in `apps/server/src/<name>.ts`:
   - Read the base URL from an env var (`RIG_<NAME>_API`) so tests can use a local fake.
   - Keep the token in `RIG_DATA_DIR`, file mode `600`, and send it only to that service's own
     hosts. Check the host before sending it.
   - Turn the service's errors into short, plain messages that say what to do next. Never put the
     token in an error, log or URL.
   - Cache read results briefly to stay well inside the service's rate limits.
3. **Wire it** in `apps/server/src/orchestrator.ts`.
4. **UI** in `apps/web/src/components`, using `request()` from `lib/connection`. Show a clear
   empty state, a loading state and the error text.
5. **Settings**: connection and disconnection live in Settings → Integrations, with a link to the
   service's own page for creating the token.

## Testing

- Add tests in `apps/server/test` that run the module against a small local fake server (see
  `slack-news.test.ts` and `tracker-board.test.ts`). No network, no real accounts.
- Try it in the UI with the `run-rig-locally` skill. Use a real account only if the user asked, read
  only, and never post or change anything there.
- Run `bun run lint && bun run typecheck && bun run test`.
