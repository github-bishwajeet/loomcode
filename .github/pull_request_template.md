## What changed and why

<!-- One topic per pull request. Link the issue if there is one: "Closes #123". -->

## How I tested it

<!-- Steps you ran, and what you saw. Screenshots for UI changes. -->

## Checklist

- [ ] `bun run lint && bun run typecheck && bun run test` pass
- [ ] Tests added or updated for the change (fake agent and local fakes only, no real accounts)
- [ ] No paid services, paid APIs or paid dependencies; new dependencies are MIT-compatible open source
- [ ] No new hosted service (or the maintainer approved it in an issue)
- [ ] Nothing outside Rig was touched while working on it (other apps, global config, real `~/.rigcode` data)
- [ ] No secrets, tokens or personal data in the code, tests, logs or screenshots
- [ ] If an AI agent helped: I read the whole diff, and it followed [AGENTS.md](../AGENTS.md). Agent used:
