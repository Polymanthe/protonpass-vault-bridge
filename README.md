# protonpass-vault-bridge

Exposes a [Proton Pass](https://proton.me/pass) vault through a read-only API compatible with HashiCorp Vault KV v2.

Tools that can read their secrets from Vault can then read them from Proton Pass. The project is designed for, and tested with, [Dokploy](https://dokploy.com)'s *Secrets Providers*:

```
DB_PASSWORD=${{vault.proton.apps/n8n:DB_PASSWORD}}
```

> [!WARNING]
> **Young project.** It works against a real Proton vault, but has not been used in production yet: see the [plan](docs/plan.md).

## Deploying with Dokploy

The bridge must run on the same server as Dokploy.

> [!IMPORTANT]
> **Check Dokploy first.** Installations that predate 0.29.3 may still use a database password and an authentication secret that are public, even after an upgrade. Any application on `dokploy-network` could then read Dokploy's database, including the token it uses for the bridge. This prints variable names only:
>
> ```sh
> docker service inspect dokploy --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | cut -d= -f1
> ```
>
> If `POSTGRES_PASSWORD_FILE` or `BETTER_AUTH_SECRET_FILE` is missing, back up and run Dokploy's migration scripts, in this order: [0.26.6](https://dokploy.com/security/0.26.6.sh), then [0.29.3](https://dokploy.com/security/0.29.3.sh).

1. **Proton.** Create a dedicated vault, then a token that can only read it:

   ```sh
   pass-cli vault create --name Dokploy
   pass-cli pat create --name dokploy --expiration 1y
   pass-cli pat access grant --pat-name dokploy --vault-name Dokploy --role viewer
   ```

2. **Network.** On the Dokploy server, create a network reserved for Dokploy and the bridge. `dokploy-network` would let your applications reach the bridge too. The second command restarts the Dokploy UI.

   ```sh
   docker network create --driver overlay --attachable dokploy-secrets
   docker service update --network-add dokploy-secrets dokploy
   ```

3. **Tokens.** Still on the server, as root, store both tokens in files that only root and the container's group (1000) can read. As variables, they would end up in Dokploy's database and backups.

   ```sh
   install -d -o root -g 1000 -m 750 /etc/protonpass-vault-bridge
   openssl rand -hex 32 | install -o root -g 1000 -m 440 /dev/stdin /etc/protonpass-vault-bridge/bridge-token
   ```

   Then run this line alone, paste the Proton token, which is not displayed, and press Enter:

   ```sh
   read -rs TOKEN
   ```

   ```sh
   printf '%s\n' "$TOKEN" | install -o root -g 1000 -m 440 /dev/stdin /etc/protonpass-vault-bridge/proton-token; unset TOKEN
   ```

4. **Bridge.** In Dokploy, create a *Docker Compose* service from this repository, with `compose.yaml` as its compose path, and deploy it. Turn automatic deployment off: a push should not update what reads your secrets. Do not add a domain: Dokploy would attach the bridge to `dokploy-network`.

5. **Provider.** In *Settings → Secrets*, add a *HashiCorp Vault / OpenBao* provider:

   | Field | Value |
   |---|---|
   | Name | `proton` |
   | Vault URL | `http://protonpass-vault-bridge:8200` |
   | Token | the content of `/etc/protonpass-vault-bridge/bridge-token` |
   | KV Mount | `secret` |

   *Test Connection* succeeds only if the bridge can read the vault. On failure, the reason is in the bridge's logs.

6. **Isolation.** Check that your applications cannot reach the bridge. This must fail:

   ```sh
   docker run --rm --network dokploy-network protonpass-vault-bridge bun -e 'await fetch("http://protonpass-vault-bridge:8200/healthz", { signal: AbortSignal.timeout(5000) })'
   ```

The Proton token expires after a year at most. Renewing it (`pass-cli pat renew`) keeps its access but invalidates the old value at once: store the new one as in step 3. The bridge picks it up without a restart, within a minute.

To separate environments, deploy one bridge per vault. Each needs its own tokens, in its own `SECRETS_DIR`, and its own network alias in `compose.yaml`.

## Security

What the bridge does:

- it only reads, and only the vault its Proton token was granted;
- it runs without root or any Linux capability, on a read-only filesystem, and cannot change its own code or tokens;
- it never logs a secret or a token;
- when Proton refuses the token, it waits longer and longer between attempts, up to a minute.

What it does not protect against:

- **Dokploy writes the resolved secrets to the server.** For a Compose service, they go in clear text to a `.env` file at each deployment, which Dokploy's backups include. The bridge gives you one place to manage and revoke secrets, not a server without secrets.
- **Anyone who can deploy on Dokploy can join `dokploy-secrets`.** The bridge token is then the only barrier.
- **The bridge token opens the whole vault.** Keep only deployment secrets in it.
- **Root on the server can read everything.** That includes any Dokploy administrator: use two-factor authentication.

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
| `BRIDGE_TOKEN_FILE`, `PROTON_PASS_PERSONAL_ACCESS_TOKEN_FILE` | file to read the token from, instead of the variable | |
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

Two tasks use a real vault, in containers. Run them before upgrading `pass-cli`:

- `task test:proton` checks the `pass-cli` adapter;
- `task test:image` starts the final image from `compose.yaml` and checks it, isolation included.

Create the test vault once, with [`pass-cli`](https://protonpass.github.io/pass-cli/) logged in to your account:

```sh
pass-cli vault create --name BridgeContract
echo '{"title":"blog","note":"","extra_fields":[{"kind":"hidden","title":"DB_PASSWORD","value":"fake-password"},{"kind":"text","title":"API_URL","value":"https://example.test"}]}' | pass-cli item create note --vault-name BridgeContract --from-template -
echo '{"title":"n8n","note":"","extra_fields":[{"kind":"hidden","title":"DB_PASSWORD","value":"fake-password-2"}]}' | pass-cli item create note --vault-name BridgeContract --folder-id "$(pass-cli folder create --vault-name BridgeContract --name apps)" --from-template -
```

Then create a token limited to that vault:

```sh
pass-cli pat create --name bridge-contract --expiration 1d
pass-cli pat access grant --pat-name bridge-contract --vault-name BridgeContract --role viewer
```

Pass it to the task through the environment. This renews it on the way, so that it is never displayed:

```sh
PROTON_PASS_PERSONAL_ACCESS_TOKEN="$(pass-cli pat renew --pat-name bridge-contract --expiration 1d | grep -oE 'pst_\S+')" task test:proton
```

## License

Copyright 2026 Polymanthe. [Apache 2.0](LICENSE).

`test/vendor/dokploy` contains code from Dokploy, under its own [license](test/vendor/dokploy/LICENSE.MD).

Independent project, not affiliated with Proton AG, HashiCorp or Dokploy.
