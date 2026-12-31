# protonpass-vault-bridge

Passerelle en lecture seule : API compatible HashiCorp Vault KV v2 devant un coffre Proton Pass. Le plan, les décisions et l'avancement sont dans `docs/plan.md` : le lire avant toute évolution.

## Architecture hexagonale

- `src/domain`, `src/usecases`, `src/ports` : TypeScript pur, aucune I/O, aucune dépendance.
- `src/app.ts` : adaptateur primaire HTTP. Pas de `Bun.*` ni de `process.env` hors `src/adapters` et `src/entry.bun.ts`.
- Le cœur ne connaît ni Proton, ni Dokploy, ni la notion d'environnement (prod, staging) : une instance expose un coffre.

## Règles non négociables

1. Jamais une valeur de secret ni un token dans un log, un message d'erreur ou un argument de processus.
2. Une ambiguïté (doublon, dossier introuvable) est une erreur, jamais « le premier trouvé ».
3. Aucune route n'écrit.
4. Dépôt public : fixtures anonymisées, fausses valeurs seulement.

## Tests

`task check` doit passer avant un commit.

- Une suite de contrat par port (`test/contract`), jouée contre chaque adaptateur.
- `test/vendor/dokploy` est copié tel quel : ne pas le modifier. `task dokploy:diff` repère un changement en amont.
