# Keyboard shortcuts

Canonical list lives in Settings → Keyboard (from `apps/web/src/lib/shortcuts.ts`).
Command palette: **⌘⇧P** / **Ctrl⇧P**.

## High-value thread actions (Wave 6)

| Action          | Shortcut         | Notes                                                                                                                                   |
| --------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Focus composer  | ⌘L / Ctrl+L      | Works in the desktop app. In a normal browser tab the OS/browser often steals ⌘L for the address bar — use the command palette instead. |
| Toggle Changes  | ⌘⇧E / Ctrl⇧E     | Diff, commit, Ship. Avoids ⌘⇧C (DevTools inspect).                                                                                      |
| Ship            | ⌘⇧↩ / Ctrl⇧Enter | Opens Changes if needed, then commit / push / PR (same as the Ship button).                                                             |
| Toggle terminal | ⌘J / Ctrl+J      | Per-thread; also in the command palette.                                                                                                |

## How to verify

1. `bun dev` (or `bun run package:desktop` / `bun dev:desktop` for ⌘L).
2. Open a project thread.
3. **⌘⇧P** → confirm “Focus composer”, “Toggle Changes”, and “Ship” appear with shortcuts.
4. **⌘⇧E** → Changes panel opens/closes; footer button stays in sync.
5. **⌘L** (desktop) → caret jumps to the composer.
6. With a dirty git repo + GitHub remote: **⌘⇧↩** → Ship dialog or push (toast explains why if Ship isn’t available).
7. Settings → Keyboard → new rows for Focus composer / Changes / Ship.

## Already wired elsewhere

| Action                              | Shortcut     | Where                                                  |
| ----------------------------------- | ------------ | ------------------------------------------------------ |
| Search threads                      | ⌘K           | Sidebar                                                |
| Find in thread                      | ⌘F           | ThreadView (`⌘G` / `⌘⇧G` next/prev while find is open) |
| Command palette                     | ⌘⇧P          | `CommandPalette`                                       |
| Sidebar / new thread / stop / views | see Settings | `installShortcuts()`                                   |
