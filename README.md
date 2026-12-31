# protonpass-vault-bridge

Exposes a [Proton Pass](https://proton.me/pass) vault through a read-only API compatible with HashiCorp Vault KV v2.

Tools that can read their secrets from Vault can then read them from Proton Pass. The project is designed for, and tested with, [Dokploy](https://dokploy.com)'s *Secrets Providers*:

```
DB_PASSWORD=${{vault.proton.apps/n8n:DB_PASSWORD}}
```

> [!WARNING]
> **Work in progress, not usable yet.** The bridge reads Proton Pass and serves the Vault API, but the Docker image is still to come: see the [plan](docs/plan.md).

## Organizing the vault

One item per application, one custom field per variable. Folders become paths.

```
Vault
├── blog                  → blog:DB_PASSWORD
└── apps/
    └── n8n               → apps/n8n:DB_PASSWORD
```

A login's `username`, `password` and `email` are exposed too, as is any item's `note`. In a custom item, a field inside a section is named `Section.FIELD`. TOTP fields are left out.

Duplicates are rejected. A title containing `/` or `}`, or a field containing `:` or `}`, is skipped and reported in the logs.

## API

Only this subset of the Vault API is covered. Every `/v1` route requires the `X-Vault-Token` header.

| Route | Purpose |
|---|---|
| `GET /v1/auth/token/lookup-self` | checks the token and access to the vault |
| `GET /v1/<mount>/data/<path>` | reads a secret |
| `GET /v1/<mount>/metadata[/<path>]?list=true` | lists a folder |
| `GET /healthz` | process health, no token required |

Other Vault clients may call routes that are missing here: only Dokploy is tested.

## Configuration

| Variable | Purpose | Default |
|---|---|---|
| `BRIDGE_TOKEN` | token that clients send, at least 32 characters | required |
| `PROTON_PASS_PERSONAL_ACCESS_TOKEN` | Proton token with the `viewer` role on the vault | required |
| `PROTON_VAULT_NAME` | vault to expose | `Dokploy` |
| `KV_MOUNT` | mount path of the KV engine | `secret` |
| `CACHE_TTL_SECONDS` | how long secrets are kept in memory | `30` |
| `PORT` | listening port | `8200` |

## Development

You need [Bun](https://bun.sh) and [Task](https://taskfile.dev).

```sh
task install
task check
```

No Proton account is needed. The tests have Dokploy's real Vault client call the server.

### Testing against Proton

`task test:proton` runs the adapter against a real vault, in a container. Run it before upgrading `pass-cli`.

Create the test vault once, with [`pass-cli`](https://protonpass.github.io/pass-cli/) logged in to your account:

```sh
pass-cli vault create --name BridgeContract
echo '{"title":"blog","note":"","extra_fields":[{"kind":"hidden","title":"DB_PASSWORD","value":"fake-password"},{"kind":"text","title":"API_URL","value":"https://example.test"}]}' | pass-cli item create note --vault-name BridgeContract --from-template -
echo '{"title":"n8n","note":"","extra_fields":[{"kind":"hidden","title":"DB_PASSWORD","value":"fake-password-2"}]}' | pass-cli item create note --vault-name BridgeContract --folder-id "$(pass-cli folder create --vault-name BridgeContract --name apps)" --from-template -
```

Then create a token limited to that vault, and pass it to the task through the environment:

```sh
pass-cli pat create --name bridge-contract --expiration 1d
pass-cli pat access grant --pat-name bridge-contract --vault-name BridgeContract --role viewer
```

## License

Copyright 2026 Polymanthe. [Apache 2.0](LICENSE).

`test/vendor/dokploy` contains code from Dokploy, under its own [license](test/vendor/dokploy/LICENSE.MD).

Independent project, not affiliated with Proton AG, HashiCorp or Dokploy.
