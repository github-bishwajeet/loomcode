# Contributing to Loom

Thanks for your interest! Direct pushes to this repository are blocked. All changes go through
issues and pull requests.

## Found a bug or have an idea?

[Open an issue](../../issues/new) describing what happened (or what you'd like), steps to
reproduce, and your OS / Node version. The output of `bun run doctor` helps a lot.

## Want to send a change?

1. Fork the repo and create a branch.
2. `nvm use && bun install && bun dev`
3. Make your change. Before opening the PR, run:

   ```sh
   bun run lint && bun run typecheck && bun run test
   ```
4. Open a pull request against `main` explaining what changed and why.

All PRs are reviewed by the maintainer before merging. For larger changes, please open an issue
first so we can agree on the approach.
