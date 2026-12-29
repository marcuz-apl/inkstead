# Working on Inkstead

A small blog: Node.js, Markdown files and SQLite, with few dependencies. Keep it small and neat. See README.md for the layout.

## Commits and versions

Every commit message starts with the version, then the type: `0.1.1 fix: keep the header on one line`.

The version is `m.n.p`, starting at 0.1.0. `n` and `p` are single digits (0-9), and the last digit counts up first.

- `feat` or `fix`: raise `p` by one. After 9, `p` goes back to 0 and `n` goes up: 0.1.9 becomes 0.2.0. After 0.9.9 comes 1.0.0.
- Anything else (`docs`, `test`, `refactor`, `style`, `chore`): keep the current version in the message.

For a `feat` or `fix`, change the version in the same commit: `npm version <new version> --no-git-tag-version`.

## Before a commit

- `npm test` passes.
- Nothing from `data/` or `content/` is included. The repository is public.
