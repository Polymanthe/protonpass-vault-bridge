# protonpass-vault-bridge

Expose un coffre [Proton Pass](https://proton.me/pass) via une API compatible HashiCorp Vault KV v2, en lecture seule.

Un outil qui sait lire ses secrets dans Vault peut ainsi les lire dans Proton Pass. Le projet est conçu et testé pour les _Secrets Providers_ de [Dokploy](https://dokploy.com) :

```
DB_PASSWORD=${{vault.proton.apps/n8n:DB_PASSWORD}}
```

> [!WARNING]
> **En développement, pas encore utilisable.** Le domaine et l'API Vault sont prêts et testés. L'accès à Proton Pass et l'image Docker restent à écrire : voir le [plan](docs/plan.md).

## Organisation du coffre

Un élément par application, un champ personnalisé par variable. Les dossiers deviennent des chemins.

```
Coffre
├── blog                  → blog:DB_PASSWORD
└── apps/
    └── n8n               → apps/n8n:DB_PASSWORD
```

Les doublons sont refusés. Un titre contenant `/` ou `}`, ou un champ contenant `:` ou `}`, est ignoré et signalé dans les logs.

## API

Seul ce sous-ensemble de l'API de Vault est couvert. Toutes les routes `/v1` exigent l'en-tête `X-Vault-Token`.

| Route                                           | Rôle                                  |
| ----------------------------------------------- | ------------------------------------- |
| `GET /v1/auth/token/lookup-self`                | vérifie le token et l'accès au coffre |
| `GET /v1/<mount>/data/<chemin>`                 | lit un secret                         |
| `GET /v1/<mount>/metadata[/<chemin>]?list=true` | liste un dossier                      |
| `GET /healthz`                                  | état du processus, sans token         |

Un autre client Vault peut appeler des routes absentes ici : seul Dokploy est testé.

## Développement

Il faut [Bun](https://bun.sh) et [Task](https://taskfile.dev).

```sh
task install
task check
```

Aucun compte Proton n'est nécessaire. Les tests font appeler le serveur par le vrai client Vault de Dokploy.

## Licence

Copyright 2026 Polymanthe. [Apache 2.0](LICENSE).

`test/vendor/dokploy` contient du code de Dokploy, sous sa propre [licence](test/vendor/dokploy/LICENSE.MD).

Projet indépendant, sans lien avec Proton AG, HashiCorp ou Dokploy.
