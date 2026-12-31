# protonpass-vault-bridge : plan

Expose un coffre Proton Pass via une API compatible HashiCorp Vault KV v2, en lecture seule.

**Portée.** L'API de Vault sert de standard de fait : OpenBao et OVHcloud Secret Manager, entre autres, la proposent aussi. La passerelle vise donc tout client qui lit du KV v2 avec un token. Dokploy est le premier usage, et le seul testé. Le reste de l'API de Vault n'est pas couvert.

**Avancement.** Étapes 0, 1 et 2 faites. Prochaine : l'étape 3, l'adaptateur `pass-cli`.

Vérifié dans le code de Dokploy v0.32.2 (commit `9c7844a`) et de `pass-cli` 2.8.2 (commit `45a4ae3`). L'accès à Proton a été testé avec un vrai compte le 31 décembre 2026 (résultats à l'étape 0).

## 1. Ce que le code nous impose

| Constat | Conséquence |
|---|---|
| Proton ne documente pas d'API HTTP publique pour lire les secrets : le point d'entrée officiel est `pass-cli`, qui gère aussi le déchiffrement. | L'adaptateur réel lance `pass-cli`. Le faux adaptateur imite la CLI, pas une API REST. |
| Pour l'autocomplétion, Dokploy liste les clés puis relit chaque secret un par un (200 entrées, 4 niveaux au plus). | Lire le coffre en un seul appel, puis servir depuis la mémoire. |
| `pass-cli item list --show-secrets --output json` renvoie tout le coffre, dossiers compris. Refusé aux jetons « agent ». | Un jeton d'accès personnel classique, sur un coffre dédié. |
| Dokploy abandonne après 15 s. | Délai interne de 12 s, et préchargement au démarrage. |
| Une session par jeton dure 2 h, et la CLI sort en code 1 pour toutes ses erreurs. | Reconnexion préventive avant 2 h, plus une seule nouvelle tentative en cas d'échec. Toujours `logout --force` puis `login`. |
| Dokploy n'affiche que le code HTTP, pas notre message d'erreur. | Des codes distincts, et le détail dans les logs du conteneur. |
| `dokploy-network` est partagé par Dokploy et les applications qui y sont rattachées. | Un réseau dédié : sans domaine public ne veut pas dire « visible par Dokploy seul ». |

## 2. Convention côté Proton Pass

Un coffre `Dokploy`, un élément par application, un champ personnalisé masqué par variable. Les dossiers deviennent des chemins.

```
Coffre « Dokploy »
└── apps/                      dossier (facultatif)
    └── blog                élément
        ├── DB_PASSWORD        champ masqué
        └── SESSION_SECRET     champ masqué
```

```
DB_PASSWORD=${{vault.proton.apps/blog:DB_PASSWORD}}
```

Règles du domaine :

- Le nom de champ respecte la casse. Sont exposés les champs personnalisés, plus `username`, `password`, `email` et `note` s'ils sont remplis.
- Deux éléments au même chemin, ou deux champs au même nom dans un élément : erreur explicite, jamais « le premier trouvé » comme le fait la CLI.
- Un titre ou un dossier contenant `/` ou `}`, ou un champ contenant `:` ou `}`, ne peut pas être référencé depuis Dokploy : il est ignoré et signalé dans les logs, par son nom seulement.
- Les éléments à la corbeille et les champs TOTP sont exclus.

## 3. Architecture hexagonale

```
  Dokploy ──HTTP──▶ app.ts (KV v2)          adaptateur primaire
                       │
                       ▼
        readSecret · listKeys · checkAccess  cas d'usage
                       │
                       ▼
                  SecretSource               port secondaire
             ┌─────────┴──────────┐
             ▼                    ▼
     PassCliSecretSource   InMemorySecretSource
             │
             ▼
        CommandRunner                        frontière technique
      ┌──────┴───────┐
      ▼              ▼
 BunCommandRunner  FakePassCli               vrai processus / imitation
```

Le port tient en une méthode :

```ts
export interface SecretSource {
  /** Tout le coffre, déjà déchiffré. Rejette avec une SourceError typée. */
  load(signal: AbortSignal): Promise<readonly Secret[]>;
}

export interface Secret {
  path: readonly string[];        // ["apps", "blog"]
  fields: readonly SecretField[]; // { name, value }
}

export type SourceErrorKind = "unauthorized" | "unavailable" | "timeout" | "invalid_response";
```

Les champs restent une liste, et non un objet, pour que le domaine puisse détecter les doublons.

`CachedSecretSource` enveloppe n'importe quelle source : un cache court et un seul chargement à la fois, même si Dokploy envoie 50 requêtes en parallèle. Il ne connaît pas Proton.

### Deux niveaux d'imitation

- **`InMemorySecretSource`** remplace Proton en entier. Il sert aux cas d'usage et au contrat HTTP, sans processus ni réseau.
- **`FakePassCli`** remplace seulement l'exécution de la commande. Il répond à `login`, `logout` et `item list` avec des JSON enregistrés puis anonymisés, et simule session expirée, jeton révoqué, lenteur et JSON invalide. C'est lui qui teste notre vrai code d'accès à Proton.

Avec le premier seul, l'analyse du JSON et la reconnexion ne seraient jamais testées.

### Arborescence

Bun, Hono, Biome et Taskfile, en un seul paquet : il n'y a qu'une application.

```
protonpass-vault-bridge/
├── LICENSE  CLAUDE.md  README.md  Taskfile.yml  biome.json  package.json  tsconfig.json
├── compose.yaml  Dockerfile  .env.example
├── docs/plan.md
├── src/
│   ├── domain/       secret.ts  catalog.ts  errors.ts
│   ├── usecases/     load-catalog.ts  read-secret.ts  list-keys.ts  check-access.ts
│   ├── ports/        secret-source.ts  logger.ts
│   ├── adapters/     pass-cli-secret-source.ts  bun-command-runner.ts  cached-secret-source.ts
│   ├── app.ts        routes KV v2, sans Bun.* ni process.env
│   └── entry.bun.ts  point de composition
└── test/
    ├── contract/     secret-source.contract.ts  dokploy.contract.test.ts
    ├── fakes/        in-memory-secret-source.ts  recording-logger.ts  fake-pass-cli.ts
    ├── fixtures/     réponses pass-cli anonymisées
    └── vendor/       dokploy/
```

## 4. Contrat HTTP

Toutes les routes `/v1` exigent `X-Vault-Token`, comparé en temps constant.

| Route | Réponse |
|---|---|
| `GET /v1/auth/token/lookup-self` | 200 si le token est bon **et** si Proton répond |
| `GET /v1/secret/data/<chemin>` | `{ "data": { "data": { "CHAMP": "valeur" } } }` |
| `GET /v1/secret/metadata[/<chemin>]?list=true` | `{ "data": { "keys": ["apps/", "partage"] } }` |
| `GET /healthz` | 200 si le processus tourne, sans appeler Proton |

| Situation | Code |
|---|---|
| Encodage du chemin invalide, `metadata` sans `list=true` | 400 |
| Token absent ou faux | 403 |
| Chemin inconnu | 404 |
| Méthode autre que `GET` | 405 |
| Élément ou champ en double | 409 |
| Réponse de Proton illisible | 502 |
| Proton indisponible, jeton Proton expiré ou révoqué | 503 |
| Délai dépassé | 504 |

Si un champ manque dans un élément existant, la route répond 200 et Dokploy signale lui-même le champ absent. Aucune route n'écrit.

## 5. Tests

| Suite | Ce qu'elle prouve | Quand |
|---|---|---|
| Domaine et cas d'usage, avec `InMemorySecretSource` | chemins, doublons, exclusions | `task test` |
| Contrat `SecretSource`, joué sur `InMemory` et sur `PassCli` + `FakePassCli` | les deux adaptateurs se comportent pareil | `task test` |
| `PassCliSecretSource` seul | reconnexion, une seule nouvelle tentative, délai, JSON invalide | `task test` |
| **Contrat Dokploy** : le vrai client `hashicorp.ts` de Dokploy appelle notre serveur | compatibilité réelle : test de connexion, lecture, autocomplétion | `task test` |
| Contrat `SecretSource` sur un vrai coffre Proton de test | nos fixtures ressemblent encore à la réalité | `task test:proton`, à la main |

Le client de Dokploy est copié dans `test/vendor` avec sa version et sa mention de licence Apache 2.0. `task dokploy:diff` le comparera à la dernière version, pour repérer un changement avant de mettre Dokploy à jour.

## 6. Sécurité et exploitation

- **Réseau.** Un réseau overlay `dokploy-secrets`, rejoint seulement par Dokploy et la passerelle. Aucun port publié, aucun domaine.
  ```
  docker network create --driver overlay --attachable dokploy-secrets
  docker service update --network-add dokploy-secrets dokploy
  ```
  La seconde commande redémarre l'interface Dokploy. La mise à jour intégrée change l'image du service sans toucher à ses réseaux ; une réinstallation demanderait de la relancer.
- **Droits Proton.** Un jeton en rôle `viewer`, limité au coffre `Dokploy`.
- **Le secret de départ.** Le jeton Proton et le token de la passerelle doivent bien vivre quelque part : dans les variables du service, donc dans Dokploy. Un administrateur du serveur peut les lire. Le gain est de n'avoir plus qu'un accès, en lecture seule et révocable, au lieu de tous les secrets.
- **Expiration.** Un an au plus. Prévoir un rappel un mois avant : le renouvellement invalide aussitôt l'ancien jeton.
- **Conteneur.** Utilisateur non root, système de fichiers en lecture seule, session `pass-cli` en `tmpfs`, télémétrie coupée, binaire à version fixe avec empreinte vérifiée.
- **Processus.** Le jeton passe par variable d'environnement, jamais en argument.
- **Logs.** Chemins, codes et durées. Jamais une valeur, ni la sortie brute de `pass-cli`. Un test le vérifie.
- **Panne de Proton.** Le déploiement échoue avec une 503. Les applications déjà lancées ne sont pas touchées.

| Variable | Rôle | Défaut |
|---|---|---|
| `BRIDGE_TOKEN` | token saisi dans Dokploy, 32 caractères minimum | obligatoire |
| `PROTON_PASS_PERSONAL_ACCESS_TOKEN` | jeton Proton | obligatoire |
| `PROTON_VAULT_NAME` | coffre à exposer | `Dokploy` |
| `KV_MOUNT` | « KV Mount » dans Dokploy | `secret` |
| `CACHE_TTL_SECONDS` | fraîcheur des secrets | `30` |

## 7. Étapes

**0. Lever les inconnues.** Faite le 31 décembre 2026, avec `pass-cli` 2.8.2, dans un conteneur `debian:bookworm-slim`.

| Question | Résultat |
|---|---|
| L'abonnement donne-t-il accès à la CLI et aux jetons ? | Oui. |
| Connexion par jeton, sans navigateur ? | Oui, en 1,2 s. |
| Le jeton est-il cloisonné ? | Oui, il ne voit que le coffre accordé. |
| Lecture du coffre en un appel avec un jeton `viewer` ? | Oui, en 1,9 s, dossiers compris. |
| Se reconnecter par-dessus une session ? | Non : `login` répond « Already authenticated », même si la session n'existe plus côté Proton (`non-existent session`). |
| `logout --force` puis `login` ? | Fonctionne, en 0,6 s. |

À retenir :
- L'identifiant du coffre (`share_id`) diffère entre le compte et le jeton. La passerelle désigne donc le coffre par son nom.
- Un premier `pat access grant` par nom de coffre a été refusé (`NotAllowed`), puis accepté avec un nouveau jeton et l'identifiant du coffre. Cause inconnue.

- D'après le code de la CLI, si la lecture des dossiers échoue, `folders` est simplement absent du JSON, sans erreur. Un élément dont le `folder_id` est introuvable doit donc donner `invalid_response`, jamais un chemin à la racine.

Fixture anonymisée : `test/fixtures/item-list.json`.

**1. Domaine et cas d'usage** (fait), avec `InMemorySecretSource`. *Fini quand* les règles de la section 2 ont chacune leur test.

**2. API Vault** (fait), validée par le client de Dokploy. *Fini quand* le contrat Dokploy passe sans Proton.

**3. Adaptateur `pass-cli`**, avec `FakePassCli`, cache et reconnexion. *Fini quand* le contrat `SecretSource` passe sur les deux adaptateurs, puis sur le vrai coffre.

**4. Conteneur** : Dockerfile, `compose.yaml`, réseau dédié. Si l'image est publiée, elle embarquera `pass-cli`, sous GPL v3 : joindre sa licence et le lien vers les sources de la version exacte. *Fini quand* le bouton de test est vert dans Dokploy, et qu'un conteneur de `dokploy-network` ne joint pas la passerelle.

**5. Bascule** d'une application peu critique, puis des autres une par une. *Fini quand* un déploiement réel a lu ses secrets dans Proton Pass, et qu'un déploiement avec un jeton révoqué échoue clairement.

## 8. Hors périmètre de la V1

Écriture vers Proton, plusieurs coffres par passerelle, historique des versions de secrets, codes TOTP, interface web, fournisseur externe proposé à Dokploy.

## 9. Décisions

1. **La passerelle ne connaît pas la notion d'environnement.** Une instance expose un coffre, et un dossier n'est qu'un morceau de chemin. Séparer prod et staging relève de la configuration : une seconde instance avec un autre `PROTON_VAULT_NAME`, un autre jeton et un autre `BRIDGE_TOKEN`, puis l'affectation des fournisseurs aux environnements dans Dokploy. Aucun code à changer.
2. **Cache de 30 s**, retenu pour l'instant et réglable par `CACHE_TTL_SECONDS`. Un secret modifié dans Proton peut être servi dans son ancienne version pendant ce délai.
3. **Licence Apache 2.0**, dépôt public. `pass-cli` (GPL v3) reste un programme séparé, lancé et non lié.

## 10. Projets voisins

Aucun projet trouvé au 31 décembre 2026 n'expose Proton Pass derrière l'API de Vault. Les plus proches, tous autour de `pass-cli` :

| Projet | Différence |
|---|---|
| [proton-relay](https://github.com/stianmjo/proton-relay) | pour External Secrets Operator, sur Kubernetes |
| [eso-proton-pass](https://github.com/sapn95/eso-proton-pass) | API propre au projet, pour External Secrets Operator |
| [docker-pass-cli](https://github.com/traktuner/docker-pass-cli) | API propre au projet, sur socket Unix |
