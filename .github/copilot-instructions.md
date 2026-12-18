# Copilot instructions

Follow [AGENTS.md](../AGENTS.md) at the repository root. In short:

- Never add a paid service, paid API or paid dependency. Rig stays free for everyone, and new
  dependencies must be MIT-compatible open source.
- Never touch other apps, services, global config or the user's real `~/.rigcode` data while
  working on Rig.
- Validate every new command with a Zod schema in `packages/contracts`, keep the server on
  `127.0.0.1`, and never log or leak tokens.
- Run `bun run lint && bun run typecheck && bun run test` before calling a change done.
