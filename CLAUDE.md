# protonpass-vault-bridge

Read-only bridge: an API compatible with HashiCorp Vault KV v2 in front of a Proton Pass vault. The plan, decisions and progress live in `docs/plan.md`: read it before making any change.

The repository is written in English: code, comments, tests, docs and commit messages.

## Hexagonal architecture

- `src/domain`, `src/usecases`, `src/ports`: pure TypeScript, no I/O, no dependencies.
- `src/app.ts`: HTTP primary adapter. No `Bun.*` or `process.env` outside `src/adapters` and `src/entry.bun.ts`.
- The core knows nothing about Proton, Dokploy or environments (prod, staging): one instance exposes one vault.

## Non-negotiable rules

1. Never put a secret value or a token in a log, an error message or a process argument.
2. Ambiguity (duplicate, unknown folder) is an error, never "first match wins".
3. No route writes.
4. Public repository: anonymized fixtures and fake values only.

## Tests

`task check` must pass before a commit.

- One contract suite per port (`test/contract`), run against every adapter.
- `test/vendor/dokploy` is copied as is: do not edit it. `task dokploy:diff` detects upstream changes.
