# protonpass-vault-bridge

Exposes a [Proton Pass](https://proton.me/pass) vault through a read-only API compatible with HashiCorp Vault KV v2.

Tools that can read their secrets from Vault can then read them from Proton Pass. The project is designed for, and tested with, [Dokploy](https://dokploy.com)'s *Secrets Providers*:

```
DB_PASSWORD=${{vault.proton.apps/n8n:DB_PASSWORD}}
```

> [!WARNING]
> **Work in progress, not usable yet.** The domain and the Vault API are done and tested. Access to Proton Pass and the Docker image are still to come: see the [plan](docs/plan.md).

## Organizing the vault

One item per application, one custom field per variable. Folders become paths.

```
Vault
├── blog                  → blog:DB_PASSWORD
└── apps/
    └── n8n               → apps/n8n:DB_PASSWORD
```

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

## Development

You need [Bun](https://bun.sh) and [Task](https://taskfile.dev).

```sh
task install
task check
```

No Proton account is needed. The tests have Dokploy's real Vault client call the server.

## License

Copyright 2026 Polymanthe. [Apache 2.0](LICENSE).

`test/vendor/dokploy` contains code from Dokploy, under its own [license](test/vendor/dokploy/LICENSE.MD).

Independent project, not affiliated with Proton AG, HashiCorp or Dokploy.
