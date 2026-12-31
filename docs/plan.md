# protonpass-vault-bridge: plan

Expose a Proton Pass vault through a read-only API compatible with HashiCorp Vault KV v2.

**Scope.** The Vault API is a de facto standard: OpenBao and OVHcloud Secret Manager, among others, offer it too. The bridge therefore targets any client that reads KV v2 with a token. Dokploy is the first use case, and the only one tested. The rest of the Vault API is not covered.

**Progress.** Steps 0 to 3 are done. Step 4: the image passes `task test:image` against a real vault; it still has to be deployed in Dokploy.

Checked against the code of Dokploy v0.32.2 (commit `9c7844a`) and `pass-cli` 2.8.2 (commit `45a4ae3`). Access to Proton was tested with a real account on December 31, 2026 (results under step 0).

## 1. What the code imposes

| Finding | Consequence |
|---|---|
| Proton documents no public HTTP API for reading secrets: the official entry point is `pass-cli`, which also handles decryption. | The real adapter runs `pass-cli`. The fake one imitates the CLI, not a REST API. |
| For autocomplete, Dokploy lists the keys, then reads each secret one by one (at most 200 entries and 4 levels). | Read the vault in a single call, then serve from memory. |
| `pass-cli item list --show-secrets --output json` returns the whole vault, folders included. Refused for "agent" tokens. | A regular personal access token, on a dedicated vault. |
| Dokploy gives up after 15 s. | A 12 s internal deadline, and preloading at startup. |
| A token session lasts 2 h, and the CLI exits with code 1 for all its errors. | Log in again before the 2 h are up, plus a single retry on failure. Always `logout --force`, then `login`. |
| Dokploy only shows the HTTP status, not our error message. | Distinct status codes, with details in the container logs. |
| `dokploy-network` is shared by Dokploy and the applications attached to it. | A dedicated network: having no public domain does not mean "visible to Dokploy only". |

## 2. Proton Pass conventions

One `Dokploy` vault, one item per application, one hidden custom field per variable. Folders become paths.

```
"Dokploy" vault
└── apps/                      folder (optional)
    └── blog                   item
        ├── DB_PASSWORD        hidden field
        └── SESSION_SECRET     hidden field
```

```
DB_PASSWORD=${{vault.proton.apps/blog:DB_PASSWORD}}
```

Domain rules:

- Field names are case-sensitive. Custom fields are exposed, plus a login's `username`, `password` and `email`, and any item's `note`, when they are filled in. In a custom item, a field inside a section is named `Section.FIELD`, as the CLI does.
- Two items at the same path, or two fields with the same name in an item: an explicit error, never "first match wins" as the CLI does.
- A title or folder containing `/` or `}`, or a field containing `:` or `}`, cannot be referenced from Dokploy: it is skipped and reported in the logs, by name only.
- Trashed items and TOTP fields are excluded.

## 3. Hexagonal architecture

```
  Dokploy ──HTTP──▶ app.ts (KV v2)          primary adapter
                       │
                       ▼
        readSecret · listKeys · checkAccess  use cases
                       │
                       ▼
                  SecretSource               secondary port
             ┌─────────┴──────────┐
             ▼                    ▼
     PassCliSecretSource   InMemorySecretSource
             │
             ▼
        CommandRunner                        technical boundary
      ┌──────┴───────┐
      ▼              ▼
 BunCommandRunner  FakePassCli               real process / fake
```

The port is a single method:

```ts
export interface SecretSource {
  /** The whole vault, already decrypted. Rejects with a SourceError. */
  load(signal: AbortSignal): Promise<readonly Secret[]>;
}

export interface Secret {
  path: readonly string[];        // ["apps", "blog"]
  fields: readonly SecretField[]; // { name, value }
}

export type SourceErrorKind = "unauthorized" | "unavailable" | "timeout" | "invalid_response";
```

Fields stay a list, not an object, so that the domain can detect duplicates.

`CachedSecretSource` wraps any source: a short-lived cache and a single load at a time, even if Dokploy sends 50 requests in parallel. It knows nothing about Proton.

### Two levels of fakes

- **`InMemorySecretSource`** replaces Proton entirely. It serves the use cases and the HTTP contract, with no process or network.
- **`FakePassCli`** only replaces command execution. It answers `login`, `logout` and `item list` with recorded, anonymized JSON, and simulates an expired session, a revoked token, slowness and invalid JSON. It is what exercises our real Proton access code.

With the first one alone, JSON parsing and logging in again would never be tested.

### Layout

Bun, Hono, Biome and Taskfile, in a single package: there is only one application.

```
protonpass-vault-bridge/
├── LICENSE  CLAUDE.md  README.md  Taskfile.yml  biome.json  package.json  tsconfig.json
├── compose.yaml  Dockerfile  .env.example
├── docs/plan.md
├── src/
│   ├── domain/       secret.ts  catalog.ts  errors.ts
│   ├── usecases/     load-catalog.ts  read-secret.ts  list-keys.ts  check-access.ts
│   ├── ports/        secret-source.ts  logger.ts
│   ├── adapters/     pass-cli-secret-source.ts  pass-cli-items.ts  pass-cli-env.ts  command-runner.ts
│   │                 bun-command-runner.ts  cached-secret-source.ts  json-logger.ts
│   ├── config.ts     environment variables
│   ├── app.ts        KV v2 routes, no Bun.* or process.env
│   └── entry.bun.ts  composition root
└── test/
    ├── contract/     secret-source.contract.ts  dokploy.contract.test.ts
    ├── fakes/        in-memory-secret-source.ts  recording-logger.ts  fake-pass-cli.ts
    ├── proton/       tests against a real vault
    ├── fixtures/     anonymized pass-cli responses
    └── vendor/       dokploy/
```

## 4. HTTP contract

Every `/v1` route requires `X-Vault-Token`, compared in constant time.

| Route | Response |
|---|---|
| `GET /v1/auth/token/lookup-self` | 200 if the token is right **and** Proton responds |
| `GET /v1/secret/data/<path>` | `{ "data": { "data": { "FIELD": "value" } } }` |
| `GET /v1/secret/metadata[/<path>]?list=true` | `{ "data": { "keys": ["apps/", "shared"] } }` |
| `GET /healthz` | 200 if the process is running, without calling Proton |

| Situation | Status |
|---|---|
| Invalid path encoding, `metadata` without `list=true` | 400 |
| Missing or wrong token | 403 |
| Unknown path | 404 |
| Method other than `GET` | 405 |
| Duplicate item or field | 409 |
| Unreadable response from Proton | 502 |
| Proton unavailable, Proton token expired or revoked | 503 |
| Deadline exceeded | 504 |

If a field is missing from an existing item, the route returns 200 and Dokploy reports the missing field itself. No route writes.

## 5. Tests

| Suite | What it proves | When |
|---|---|---|
| Domain and use cases, with `InMemorySecretSource` | paths, duplicates, exclusions | `task test` |
| `SecretSource` contract, run against `InMemory` and against `PassCli` + `FakePassCli` | both adapters behave the same | `task test` |
| `PassCliSecretSource` alone | logging in again, single retry, deadline, invalid JSON | `task test` |
| **Dokploy contract**: Dokploy's real `hashicorp.ts` client calls our server | actual compatibility: connection test, reads, autocomplete | `task test` |
| `PassCliSecretSource` against a real Proton test vault, in Docker | our fixtures still match reality | `task test:proton`, manually |
| The final image, started from `compose.yaml` | reads from the real vault, isolation, no root, no token in the logs | `task test:image`, manually |

Dokploy's client is copied into `test/vendor` with its version and its Apache 2.0 notice. `task dokploy:diff` compares it with the latest version, to spot a change before upgrading Dokploy.

## 6. Security and operations

- **Network.** A `dokploy-secrets` overlay network, joined only by Dokploy and the bridge. No published port, no domain.
  ```
  docker network create --driver overlay --attachable dokploy-secrets
  docker service update --network-add dokploy-secrets dokploy
  ```
  The second command restarts the Dokploy UI. The built-in updater changes the service image without touching its networks; after a reinstall it would have to be run again.
- **Proton permissions.** A token with the `viewer` role, limited to the `Dokploy` vault.
- **The initial secrets.** The Proton token and the bridge token live in files on the server, outside Dokploy, readable by root and by the container's group. As variables, they would be in Dokploy's database, in a `.env` file, in its backups and in `docker inspect`. Dokploy still stores its own copy of the bridge token, unencrypted, in its database: useless without access to the `dokploy-secrets` network.
- **What remains on the server.** Dokploy writes the resolved secrets to disk (a `.env` file for a Compose service) at each deployment, and its backups include them. The gain is a single place to manage and revoke secrets, not a server without secrets.
- **Dokploy's own secrets.** Old installations keep a public database password and authentication secret, even after an upgrade ([CVE-2026-24840](https://www.tenable.com/cve/CVE-2026-24840)). They must be migrated first: see the README.
- **Insisting clients.** After a failure, the bridge waits 5 s before calling Proton again, then twice as long each time, up to a minute. Without this, a revoked token would send one login attempt to Proton per request.
- **Expiration.** One year at most. Set a reminder one month ahead: renewing invalidates the old token immediately. The bridge reads the file again at each login, so a new token needs no restart.
- **Container.** Non-root user, code owned by root, read-only filesystem, no capability, `pass-cli` session in `tmpfs`, telemetry off, binary and base images pinned by checksum, size-limited logs.
- **Processes.** The token is passed to `pass-cli login` only, through an environment variable, never as an argument.
- **Logs.** Paths, status codes and durations. Never a value, nor the raw output of `pass-cli`. A test checks this.
- **Proton outage.** The deployment fails with a 503. Running applications are not affected.

| Variable | Purpose | Default |
|---|---|---|
| `BRIDGE_TOKEN` or `BRIDGE_TOKEN_FILE` | token entered in Dokploy, random, at least 32 characters | required |
| `PROTON_PASS_PERSONAL_ACCESS_TOKEN` or `…_FILE` | Proton token | required |
| `PROTON_VAULT_NAME` | vault to expose | `Dokploy` |
| `KV_MOUNT` | "KV Mount" in Dokploy | `secret` |
| `CACHE_TTL_SECONDS` | freshness of the secrets | `30` |
| `PORT` | listening port | `8200` |

## 7. Steps

**0. Clear the unknowns.** Done on December 31, 2026, with `pass-cli` 2.8.2 in a `debian:bookworm-slim` container.

| Question | Result |
|---|---|
| Does the subscription include the CLI and tokens? | Yes. |
| Token login without a browser? | Yes, in 1.2 s. |
| Is the token scoped? | Yes, it only sees the vault it was granted. |
| Reading the vault in one call with a `viewer` token? | Yes, in 1.9 s, folders included. |
| Logging in over an existing session? | No: `login` answers "Already authenticated", even if the session no longer exists on Proton's side (`non-existent session`). |
| `logout --force`, then `login`? | Works, in 0.6 s. |

Takeaways:

- The vault identifier (`share_id`) differs between the account and the token. The bridge therefore refers to the vault by name.
- A first `pat access grant` by vault name was refused (`NotAllowed`), then accepted with a new token and the vault identifier. Cause unknown.
- According to the CLI's code, if reading the folders fails, `folders` is simply missing from the JSON, without an error. An item whose `folder_id` cannot be found must therefore yield `invalid_response`, never a path at the root.
- The CLI's `stderr` tells a refused token (`This personal access token is invalid, expired or has been deleted.`) from a network failure (`failed to connect to host`). Any other login failure counts as `unavailable`.

Anonymized fixture: `test/fixtures/item-list.json`.

**1. Domain and use cases** (done), with `InMemorySecretSource`. *Done when* every rule in section 2 that belongs to the domain has its test.

**2. Vault API** (done), validated by Dokploy's client. *Done when* the Dokploy contract passes without Proton.

**3. `pass-cli` adapter** (done), with `FakePassCli`, caching and logging in again. *Done when* the `SecretSource` contract passes against both adapters, then against the real vault.

**4. Container** (tested, not deployed yet): Dockerfile, `compose.yaml`, dedicated network. If the image is published, it will bundle `pass-cli`, which is under GPL v3: include its license and a link to the sources of the exact version. *Done when* the test button is green in Dokploy, and a container on `dokploy-network` cannot reach the bridge.

**5. Migration** of a low-stakes application, then of the others one by one. *Done when* a real deployment has read its secrets from Proton Pass, and a deployment with a revoked token fails clearly.

## 8. Out of scope for V1

Writing to Proton, several vaults per bridge, secret version history, TOTP codes, a web UI, contributing an external provider to Dokploy.

## 9. Decisions

1. **The bridge has no notion of environment.** One instance exposes one vault, and a folder is just part of a path. Separating prod from staging is a matter of configuration: a second instance with another `PROTON_VAULT_NAME`, another Proton token and another `BRIDGE_TOKEN`, then assigning the providers to environments in Dokploy. No code to change.
2. **30 s cache**, kept for now and configurable with `CACHE_TTL_SECONDS`. A secret changed in Proton may be served in its previous version during that time.
3. **Apache 2.0 license**, public repository. `pass-cli` (GPL v3) remains a separate program, executed rather than linked.

## 10. Related projects

As of December 31, 2026, no project was found that exposes Proton Pass behind the Vault API. The closest ones, all built around `pass-cli`:

| Project | Difference |
|---|---|
| [proton-relay](https://github.com/stianmjo/proton-relay) | for External Secrets Operator, on Kubernetes |
| [eso-proton-pass](https://github.com/sapn95/eso-proton-pass) | its own API, for External Secrets Operator |
| [docker-pass-cli](https://github.com/traktuner/docker-pass-cli) | its own API, over a Unix socket |
